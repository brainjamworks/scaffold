<?php
// This file is part of Scaffold - https://scaffold.ac/
//
// Scaffold is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Scaffold is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace mod_scaffold;

use mod_scaffold\local\json_schema_validator;
use mod_scaffold\local\learner_activity_validator;

/**
 * Tests learner-activity schema boundaries.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 *
 * @covers \mod_scaffold\local\json_schema_validator
 * @covers \mod_scaffold\local\learner_activity_validator
 */
final class learner_activity_contract_test extends \advanced_testcase {
    public function test_valid_record_and_snapshot_are_accepted(): void {
        learner_activity_validator::validate_definition(
            'LearnerActivityRecord',
            $this->record(),
            '$.activities.flshblk00001',
        );
        learner_activity_validator::validate_definition(
            'LearnerActivitySnapshot',
            $this->snapshot(),
        );
        $this->addToAssertionCount(2);
    }

    public function test_installed_activities_metadata_and_bounded_kind_schemas(): void {
        $installed = learner_activity_validator::installed_activities();
        $this->assertSame(['checklist', 'flashcard', 'reveal_reflect'], array_keys($installed));
        $this->assertSame([
            'checklist' => 'checklist',
            'flashcard' => 'flashcard',
            'reveal_reflect' => 'reveal_reflect',
        ], learner_activity_validator::installed_node_types());
        $this->assertTrue(learner_activity_validator::is_installed_kind('reveal_reflect'));
        $this->assertFalse(learner_activity_validator::is_installed_kind('custom_quiz'));
        $this->assertSame(
            'ChecklistLearnerActivityRecord',
            learner_activity_validator::record_definition_for_kind('checklist'),
        );
        $this->assertSame(
            'FlashcardLearnerActivityRecord',
            learner_activity_validator::record_definition_for_kind('flashcard'),
        );
        $this->assertSame(
            'RevealReflectLearnerActivityRecord',
            learner_activity_validator::record_definition_for_kind('reveal_reflect'),
        );

        // Accept maximum bounded reveal_reflect reflection (4000 code points, BMP and astral) and reject 4001.
        foreach (
            [
            str_repeat('x', 4000),
            str_repeat('é', 4000),
            str_repeat('a', 3999) . '😀',
            str_repeat('😀', 4000),
            ] as $validreflection
        ) {
            $maxreflect = $this->decode(json_encode([
                'activityKind' => 'reveal_reflect',
                'data' => ['reflection' => $validreflection, 'revealed' => true],
                'completed' => true,
                'updatedAt' => null,
            ], JSON_THROW_ON_ERROR));
            learner_activity_validator::validate_definition('LearnerActivityRecord', $maxreflect);
            learner_activity_validator::validate_record_for_kind($maxreflect, 'learnerActivityRecord');
            $this->addToAssertionCount(2);
        }

        foreach (
            [
            str_repeat('x', 4001),
            str_repeat('é', 4001),
            str_repeat('a', 4000) . '😀',
            str_repeat('😀', 4001),
            ] as $overreflection
        ) {
            $overreflect = $this->decode(json_encode([
                'activityKind' => 'reveal_reflect',
                'data' => ['reflection' => $overreflection, 'revealed' => true],
                'completed' => true,
                'updatedAt' => null,
            ], JSON_THROW_ON_ERROR));
            $this->assert_learner_activity_rejected('LearnerActivityRecord', $overreflect);
            $this->assert_record_for_kind_rejected($overreflect, 'exceeds maxLength');
        }

        // Reject score injection on record root and inside activity data with precise per-kind diagnostics.
        $scoredata = $this->decode(json_encode([
            'activityKind' => 'reveal_reflect',
            'data' => ['reflection' => 'ok', 'revealed' => true, 'score' => 1],
            'completed' => true,
            'updatedAt' => null,
        ], JSON_THROW_ON_ERROR));
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $scoredata);
        $this->assert_record_for_kind_rejected($scoredata, 'is not allowed');

        // Reject cross-kind data and >200 map entries.
        $crosskind = $this->decode(json_encode([
            'activityKind' => 'flashcard',
            'data' => ['checked' => ['item00000001' => true]],
            'completed' => false,
            'updatedAt' => null,
        ], JSON_THROW_ON_ERROR));
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $crosskind);
        $this->assert_record_for_kind_rejected($crosskind, 'is not allowed');

        $toomany = [];
        for ($i = 0; $i < 201; $i++) {
            $toomany[sprintf('item%08d', $i)] = true;
        }
        $overflowchecklist = $this->decode(json_encode([
            'activityKind' => 'checklist',
            'data' => ['checked' => $toomany],
            'completed' => false,
            'updatedAt' => null,
        ], JSON_THROW_ON_ERROR));
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $overflowchecklist);
        $this->assert_record_for_kind_rejected($overflowchecklist, 'has too many properties');
    }

    public function test_shared_learner_activity_conformance_corpus_matches_installed_metadata_and_cases(): void {
        $raw = file_get_contents(__DIR__ . '/fixtures/learner-activity-conformance.json');
        $this->assertIsString($raw);
        $fixture = $this->decode($raw);

        $expectedinstalled = json_decode(
            json_encode($fixture->expectedInstalledActivities, JSON_THROW_ON_ERROR),
            true,
            512,
            JSON_THROW_ON_ERROR,
        );
        $this->assertSame($expectedinstalled, learner_activity_validator::installed_activities());

        $this->assertNotEmpty($fixture->valid);
        foreach ($fixture->valid as $case) {
            learner_activity_validator::validate_definition($case->definition, $case->value, 'conformance');
            $this->addToAssertionCount(1);
            if ($case->definition === 'LearnerActivityRecord') {
                learner_activity_validator::validate_record_for_kind($case->value, 'conformance');
                $this->addToAssertionCount(1);
            }
        }

        $this->assertNotEmpty($fixture->invalid);
        foreach ($fixture->invalid as $case) {
            $this->assert_learner_activity_rejected($case->definition, $case->value);
            if (
                $case->definition === 'LearnerActivityRecord'
                && $case->value instanceof \stdClass
                && property_exists($case->value, 'activityKind')
                && learner_activity_validator::is_installed_kind($case->value->activityKind)
            ) {
                $this->assert_record_for_kind_rejected($case->value);
            }
        }
    }

    /**
     * Tests blank artifact identity and activity kind are rejected.
     *
     * @param string $blankidentity Blankidentity.
     * @dataProvider blank_identity_provider
     */
    public function test_blank_artifact_identity_and_activity_kind_are_rejected(
        string $blankidentity,
    ): void {
        $snapshot = $this->snapshot();
        $snapshot->artifactId = $blankidentity;
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $snapshot);

        $record = $this->record();
        $record->activityKind = $blankidentity;
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $record);
    }

    /**
     * Provides blank identity cases.
     *
     * @return array
     */
    public static function blank_identity_provider(): array {
        return [
            'empty' => [''],
            'whitespace' => ['   '],
        ];
    }

    public function test_snapshot_rejects_invalid_identity_and_envelope_shapes(): void {
        $blankblock = $this->snapshot();
        $blankblock->activities = (object) ['' => $this->record()];
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $blankblock);

        $compositekey = $this->snapshot();
        $compositekey->activities = (object) [
            'artifact:scaffold-42/block:flashcards' => $this->record(),
        ];
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $compositekey);

        $futureversion = $this->snapshot();
        $futureversion->snapshotVersion = 2;
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $futureversion);

        $missingenvelope = $this->snapshot();
        unset($missingenvelope->activities);
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $missingenvelope);

        $extrafield = $this->snapshot();
        $extrafield->assessment = (object) [];
        $this->assert_learner_activity_rejected('LearnerActivitySnapshot', $extrafield);
    }

    public function test_record_rejects_assessment_fields_and_invalid_data(): void {
        $assessmentfield = $this->record();
        $assessmentfield->attemptNumber = 1;
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $assessmentfield);

        $listdata = $this->record();
        $listdata->data = [];
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $listdata);

        $nonfinite = $this->record();
        $nonfinite->data->total = INF;
        $this->assert_learner_activity_rejected('LearnerActivityRecord', $nonfinite);
    }

    /**
     * Tests invalid updated at is rejected.
     *
     * @param string $timestamp Timestamp.
     * @dataProvider invalid_timestamp_provider
     */
    public function test_invalid_updated_at_is_rejected(string $timestamp): void {
        $record = $this->record();
        $record->updatedAt = $timestamp;

        $this->assert_learner_activity_rejected('LearnerActivityRecord', $record);
    }

    /**
     * Provides invalid timestamp cases.
     *
     * @return array
     */
    public static function invalid_timestamp_provider(): array {
        return [
            'missing timezone' => ['2026-07-17T12:45:12'],
            'invalid date' => ['2026-02-30T12:45:12Z'],
        ];
    }

    public function test_schema_loader_rejects_unsupported_keywords(): void {
        $path = make_request_directory() . '/learner-activity.schema.json';
        file_put_contents($path, '{"definitions":{"Invalid":{"minProperties":1}}}');

        $this->expectException(\invalid_parameter_exception::class);
        new json_schema_validator($path);
    }

    public function test_assessment_and_learner_activity_validators_are_isolated(): void {
        $assessmentsnapshot = $this->decode(
            '{"snapshotVersion":2,"artifactId":"scaffold-42","problems":{},"quizzes":{}}',
        );
        json_schema_validator::validate_plugin_definition(
            'AssessmentLearnerSnapshot',
            $assessmentsnapshot,
        );
        $this->addToAssertionCount(1);

        $this->assert_learner_activity_rejected(
            'LearnerActivitySnapshot',
            $assessmentsnapshot,
        );
        $this->assert_assessment_rejected('AssessmentLearnerSnapshot', $this->snapshot());
        $this->assert_assessment_rejected('LearnerActivitySnapshot', $this->snapshot());
        $this->assert_learner_activity_rejected(
            'AssessmentLearnerSnapshot',
            $assessmentsnapshot,
        );
    }

    /**
     * Asserts learner activity rejected.
     *
     * @param string $definition Definition.
     * @param mixed $value Value.
     */
    private function assert_learner_activity_rejected(
        string $definition,
        mixed $value,
    ): void {
        try {
            learner_activity_validator::validate_definition($definition, $value);
            $this->fail('Learner activity contract unexpectedly accepted invalid input');
        } catch (\invalid_parameter_exception) {
            $this->addToAssertionCount(1);
        }
    }

    /**
     * Asserts a learner activity record fails per-kind validation without union error masking.
     *
     * @param mixed $value Candidate record.
     * @param string|null $expectedsubstring Optional expected diagnostic substring.
     */
    private function assert_record_for_kind_rejected(
        mixed $value,
        ?string $expectedsubstring = null,
    ): void {
        try {
            learner_activity_validator::validate_record_for_kind($value, 'learnerActivityRecord');
            $this->fail('Per-kind learner activity contract unexpectedly accepted invalid input');
        } catch (\invalid_parameter_exception $exception) {
            $diagnostic = $exception->debuginfo;
            $this->assertIsString($diagnostic);
            $this->assertNotSame(
                'learnerActivityRecord does not match any allowed schema',
                $diagnostic,
            );
            if ($expectedsubstring !== null) {
                $this->assertStringContainsString($expectedsubstring, $diagnostic);
            }
        }
    }

    /**
     * Asserts assessment rejected.
     *
     * @param string $definition Definition.
     * @param mixed $value Value.
     */
    private function assert_assessment_rejected(string $definition, mixed $value): void {
        try {
            json_schema_validator::validate_plugin_definition($definition, $value);
            $this->fail('Assessment contract unexpectedly accepted invalid input');
        } catch (\invalid_parameter_exception) {
            $this->addToAssertionCount(1);
        }
    }

    /**
     * Builds a learner activity record.
     *
     * @return \stdClass
     */
    private function record(): \stdClass {
        return $this->decode(<<<'JSON'
{
  "activityKind": "flashcard",
  "data": {
    "currentCardId": "card-2",
    "flipped": {"card-1": true},
    "mastery": {"card-1": "gotIt"},
    "order": ["card-1", "card-2"],
    "total": 2
  },
  "completed": false,
  "updatedAt": "2026-07-17T13:45:12.345+01:00"
}
JSON);
    }

    /**
     * Returns snapshot.
     *
     * @return \stdClass
     */
    private function snapshot(): \stdClass {
        return $this->decode(<<<'JSON'
{
  "snapshotVersion": 1,
  "artifactId": "scaffold-42",
  "activities": {
    "flshblk00001": {
      "activityKind": "flashcard",
      "data": {
        "currentCardId": "card-2",
        "flipped": {"card-1": true},
        "mastery": {"card-1": "gotIt"},
        "order": ["card-1", "card-2"],
        "total": 2
      },
      "completed": false,
      "updatedAt": "2026-07-17T12:45:12Z"
    },
    "chklblk00001": {
      "activityKind": "checklist",
      "data": {"checked": {}, "total": 0},
      "completed": true,
      "updatedAt": null
    },
    "rvrfblk00001": {
      "activityKind": "reveal_reflect",
      "data": {"reflection": "Active recall improves retention.", "revealed": true},
      "completed": true,
      "updatedAt": "2026-07-17T12:46:00Z"
    }
  }
}
JSON);
    }

    /**
     * Decodes the supplied JSON value.
     *
     * @param string $json Json.
     * @return \stdClass
     */
    private function decode(string $json): \stdClass {
        $value = json_decode($json, false, 512, JSON_THROW_ON_ERROR);
        if (!($value instanceof \stdClass)) {
            throw new \RuntimeException('Expected object fixture');
        }
        return $value;
    }
}
