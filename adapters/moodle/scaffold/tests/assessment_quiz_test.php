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

use mod_scaffold\local\assessment_public_projection;
use mod_scaffold\local\assessment_quiz;
use mod_scaffold\local\assessment_result_projection;
use mod_scaffold\local\grader;
use mod_scaffold\local\json_schema_validator;

/**
 * Tests caller-owned quiz state transitions and learner projections.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 *
 * @covers \mod_scaffold\local\assessment_public_projection
 * @covers \mod_scaffold\local\assessment_quiz
 * @covers \mod_scaffold\local\assessment_result_projection
 */
final class assessment_quiz_test extends \basic_testcase {
    /**
     * Tests dependency guard detects public projection reference.
     *
     * @param string $source Source.
     * @dataProvider public_projection_reference_provider
     */
    public function test_dependency_guard_detects_public_projection_reference(
        string $source,
    ): void {
        $this->assertNotSame([], self::public_projection_tokens($source));
    }

    /**
     * Provides public projection reference cases.
     *
     * @return array
     */
    public static function public_projection_reference_provider(): array {
        return [
            'require' => ["<?php require_once(__DIR__ . '/assessment_public_projection.php');"],
            'import' => ["<?php use mod_scaffold\\local\\assessment_public_projection;"],
            'name' => ["<?php \$projection = assessment_public_projection::class;"],
            'call' => ["<?php assessment_public_projection::snapshot(\$snapshot, []);"],
        ];
    }

    public function test_dependency_guard_ignores_comments(): void {
        $this->assertSame(
            [],
            self::public_projection_tokens("<?php // assessment_public_projection\n"),
        );
    }

    public function test_quiz_does_not_depend_on_public_projection(): void {
        $source = file_get_contents(__DIR__ . '/../classes/local/assessment_quiz.php');

        $this->assertIsString($source);
        $this->assertSame([], self::public_projection_tokens($source));
    }

    public function test_external_service_registry_exposes_quiz_lifecycle(): void {
        $source = file_get_contents(__DIR__ . '/../db/services.php');
        $this->assertIsString($source);

        foreach (
            [
            'mod_scaffold_start_quiz_attempt',
            'mod_scaffold_submit_quiz_question',
            'mod_scaffold_finish_quiz_attempt',
            'mod_scaffold_reveal_quiz_answers',
            ] as $operation
        ) {
            $this->assertStringContainsString($operation, $source);
        }
    }

    public function test_result_only_projection_redacts_reconstructable_outcomes(): void {
        $result = (object) [
            'isCorrect' => false,
            'score' => ['scaled' => 0.0, 'raw' => 0, 'min' => 0, 'max' => 1],
            'feedback' => $this->feedback('Binary summary feedback'),
            'items' => (object) [
                'multi-select-option' => (object) [
                    'correct' => false,
                    'expected' => true,
                    'given' => false,
                ],
                'hotspot-region' => (object) [
                    'correct' => true,
                    'expected' => true,
                    'given' => true,
                ],
            ],
        ];

        $this->assert_no_item_outcomes(assessment_result_projection::result($result));
        $this->assertNull(assessment_result_projection::result($result)->feedback);
        $this->assertSame(
            $result->feedback,
            assessment_result_projection::result($result, true)->feedback,
        );
    }

    public function test_quiz_exposes_only_caller_owned_state_transitions(): void {
        $quiz = new assessment_quiz();

        foreach (['start', 'submit_question', 'finish', 'reveal'] as $method) {
            $this->assertFalse(method_exists($quiz, $method));
        }
    }

    public function test_after_each_answer_state_transitions_are_idempotent(): void {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group()];
        $snapshot = $this->snapshot();
        $times = [
            '2026-07-17T10:00:00.000000Z',
            '2026-07-17T10:00:01.000000Z',
            '2026-07-17T10:00:02.000000Z',
            '2026-07-17T10:00:03.000000Z',
        ];
        $gradecalls = 0;
        $quiz = new assessment_quiz(
            static function () use (&$times): string {
                return array_shift($times) ?? '2026-07-17T10:00:04.000000Z';
            },
            static fn(string $groupid): string => 'attempt-1',
            static function (array $target, array $response) use (&$gradecalls): array {
                $gradecalls++;
                return grader::grade_assessment($target, $response);
            },
        );

        $attempt = $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');
        $this->assertSame('in_progress', $attempt->status);
        $this->assertSame('question-001', $attempt->currentTargetId);
        $this->assertNull($attempt->successStatus);
        $this->assertFalse(property_exists($snapshot->quizzes->{'quiz-0000001'}, 'groupId'));

        $wrong = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-1',
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );
        $this->assertSame('question-001', $wrong->currentTargetId);
        $this->assertSame(1, $snapshot->problems->{'question-001'}->attemptNumber);

        $wrongstate = serialize($snapshot);
        $stale = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-1',
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );
        $this->assertSame(
            json_encode($wrong, JSON_THROW_ON_ERROR),
            json_encode($stale, JSON_THROW_ON_ERROR),
        );
        $this->assertSame($wrongstate, serialize($snapshot));
        $this->assertSame(1, $gradecalls);

        try {
            $quiz->submit_question_state(
                $snapshot,
                $targets,
                $groups,
                'attempt-1',
                'quiz-0000001',
                'question-001',
                ['kind' => 'single-select', 'optionId' => 'option-b-001'],
                2,
            );
            $this->fail('Future question sequence was accepted');
        } catch (\invalid_parameter_exception) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(1, $gradecalls);

        $correct = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-1',
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            1,
        );
        $this->assertSame('question-002', $correct->currentTargetId);
        $this->assertSame(['question-001'], $correct->submittedTargetIds);

        $completed = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-1',
            'quiz-0000001',
            'question-002',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );
        $this->assertSame('completed', $completed->status);
        $this->assertEquals((object) ['scaled' => 1.0, 'raw' => 2, 'min' => 0, 'max' => 2], $completed->score);
        $this->assertNull($completed->currentTargetId);
        $this->assertTrue($completed->answerReviewAuthorized);
        $this->assertNull($completed->successStatus);

        $revealed = $quiz->reveal_state($snapshot, $groups, 'attempt-1', 'quiz-0000001');
        $this->assertTrue($revealed->answerReviewAuthorized);
        $this->assertNull($revealed->successStatus);
    }

    /**
     * Tests terminal success against the authored threshold.
     *
     * @param float|null $passingscore Passing score.
     * @param string $firstoption First option.
     * @param string $secondoption Second option.
     * @param float $expectedscore Expected score.
     * @param string|null $expectedsuccess Expected success.
     * @dataProvider terminal_success_provider
     */
    public function test_after_quiz_terminal_success_uses_authored_threshold(
        ?float $passingscore,
        string $firstoption,
        string $secondoption,
        float $expectedscore,
        ?string $expectedsuccess,
    ): void {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group(
            'after_quiz',
            true,
            false,
            'full_review',
            'quiz-0000001',
            ['question-001', 'question-002'],
            $passingscore,
        )];
        $snapshot = $this->snapshot();
        $quiz = new assessment_quiz(
            static fn(): string => '2026-07-17T10:00:00.000000Z',
            static fn(string $groupid): string => 'attempt-threshold',
        );
        $started = $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');

        $finished = $quiz->finish_state(
            $snapshot,
            $targets,
            $groups,
            $started->attemptId,
            'quiz-0000001',
            [
                'question-001' => ['kind' => 'single-select', 'optionId' => $firstoption],
                'question-002' => ['kind' => 'single-select', 'optionId' => $secondoption],
            ],
        );

        $this->assertEquals(
            (object) ['scaled' => $expectedscore / 2, 'raw' => (int) $expectedscore, 'min' => 0, 'max' => 2],
            $finished->score,
        );
        $this->assertSame($expectedsuccess, $finished->successStatus);
    }

    /**
     * Provides terminal success cases.
     *
     * @return array
     */
    public static function terminal_success_provider(): array {
        return [
            'equal threshold passes' => [0.5, 'option-b-001', 'option-a-001', 1.0, 'passed'],
            'below threshold fails' => [0.75, 'option-b-001', 'option-a-001', 1.0, 'failed'],
            'no threshold has no status' => [null, 'option-b-001', 'option-b-001', 2.0, null],
        ];
    }

    public function test_synchronous_expiry_can_preserve_a_passing_result(): void {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group(
            'after_each_answer',
            true,
            true,
            'full_review',
            'quiz-0000001',
            ['question-001', 'question-002'],
            0.5,
        )];
        $snapshot = $this->snapshot();
        $times = [
            '2026-07-17T10:00:00.000000Z',
            '2026-07-17T10:00:30.000000Z',
            '2026-07-17T10:02:00.000000Z',
            '2026-07-17T10:02:00.000000Z',
        ];
        $quiz = new assessment_quiz(
            static function () use (&$times): string {
                return array_shift($times) ?? '2026-07-17T10:02:00.000000Z';
            },
            static fn(string $groupid): string => 'attempt-expiry-pass',
        );
        $started = $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');
        $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            $started->attemptId,
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );

        $expired = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            $started->attemptId,
            'quiz-0000001',
            'question-002',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );

        $this->assertSame('expired', $expired->status);
        $this->assertEquals((object) ['scaled' => 0.5, 'raw' => 1, 'min' => 0, 'max' => 2], $expired->score);
        $this->assertSame('passed', $expired->successStatus);
    }

    public function test_expired_finish_ignores_late_payload_and_is_idempotent(): void {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group(
            'after_quiz',
            true,
            true,
            'full_review',
            'quiz-0000001',
            ['question-001', 'question-002'],
            0.5,
        )];
        $snapshot = $this->snapshot();
        $times = [
            '2026-07-17T10:00:00.000000Z',
            '2026-07-17T10:02:00.000000Z',
            '2026-07-17T10:02:01.000000Z',
        ];
        $gradecalls = 0;
        $quiz = new assessment_quiz(
            static function () use (&$times): string {
                return array_shift($times) ?? '2026-07-17T10:02:02.000000Z';
            },
            static fn(string $groupid): string => 'attempt-expired',
            static function (array $target, array $response) use (&$gradecalls): array {
                $gradecalls++;
                return grader::grade_assessment($target, $response);
            },
        );
        $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');

        $expired = $quiz->finish_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-expired',
            'quiz-0000001',
            ['question-001' => ['kind' => 'single-select', 'optionId' => 'option-b-001']],
        );
        $this->assertSame('expired', $expired->status);
        $this->assertEquals((object) ['scaled' => 0.0, 'raw' => 0, 'min' => 0, 'max' => 2], $expired->score);
        $this->assertSame('failed', $expired->successStatus);
        $this->assertSame(0, $gradecalls);
        $this->assertSame([], get_object_vars($snapshot->quizzes->{'quiz-0000001'}->resultsByTargetId));
        $this->assertFalse(property_exists($snapshot->problems, 'question-001'));

        $expiredstate = serialize($snapshot);
        $duplicate = $quiz->finish_state(
            $snapshot,
            $targets,
            $groups,
            'attempt-expired',
            'quiz-0000001',
            ['unknown-target' => ['not' => 'a response']],
        );
        $this->assertSame(
            json_encode($expired, JSON_THROW_ON_ERROR),
            json_encode($duplicate, JSON_THROW_ON_ERROR),
        );
        $this->assertSame($expiredstate, serialize($snapshot));
        $this->assertSame(0, $gradecalls);
    }

    public function test_public_attempt_preserves_historical_null_success(): void {
        $group = $this->group(
            'after_quiz',
            true,
            false,
            'full_review',
            'quiz-0000001',
            ['question-001', 'question-002'],
            0.5,
        );
        $attempt = $this->expiry_attempt(
            'historical-attempt',
            'question-001',
            '2026-07-17T10:01:00.000000Z',
        );
        $attempt->status = 'completed';
        $attempt->currentTargetId = null;
        $attempt->finishedAt = '2026-07-17T10:00:30.000000Z';
        $attempt->score = (object) ['scaled' => 1.0, 'raw' => 2, 'min' => 0, 'max' => 2];
        $attempt->successStatus = null;

        $public = assessment_quiz::public_attempt($attempt, $group);

        $this->assertNull($public->successStatus);
        $this->assertNull($attempt->successStatus);
    }

    /**
     * Tests in progress review policy never exposes answer material.
     *
     * @param string $reviewdetail Reviewdetail.
     * @param bool $authorized Authorized.
     * @dataProvider review_detail_provider
     */
    public function test_in_progress_review_policy_never_exposes_answer_material(
        string $reviewdetail,
        bool $authorized,
    ): void {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group('after_each_answer', true, false, $reviewdetail)];
        $snapshot = $this->snapshot();
        $quiz = new assessment_quiz(
            static fn(): string => '2026-07-17T11:00:00.000000Z',
            static fn(string $groupid): string => 'attempt-after-each-' . $reviewdetail,
        );
        $attempt = $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');
        $reviewed = $quiz->submit_question_state(
            $snapshot,
            $targets,
            $groups,
            $attempt->attemptId,
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );
        $this->assertSame($authorized, $reviewed->answerReviewAuthorized);

        $publicproblems = assessment_quiz::public_problems_by_target_id(
            $snapshot->problems,
            ['question-001'],
            $groups[0],
            $snapshot->quizzes->{'quiz-0000001'},
        );
        $storedjson = json_encode(
            $snapshot->quizzes->{'quiz-0000001'}->resultsByTargetId,
            JSON_THROW_ON_ERROR,
        );
        $this->assertStringContainsString('"expected"', $storedjson);
        $this->assertStringContainsString('Quiz item feedback sentinel', $storedjson);
        $this->assertStringContainsString('Quiz summary feedback sentinel', $storedjson);

        if ($reviewdetail === 'none') {
            $this->assertSame([], get_object_vars($reviewed->resultsByTargetId));
            $problem = $publicproblems->{'question-001'};
            $this->assertSame(1, $problem->attemptNumber);
            $this->assertFalse($problem->submitted);
            $this->assertNull($problem->checkResult);
            $this->assertNull($problem->submissionResult);
        } else {
            $this->assertTrue(property_exists($reviewed->resultsByTargetId, 'question-001'));
            $this->assertTrue(property_exists($publicproblems, 'question-001'));
        }

        $this->assert_no_answer_material(
            json_encode($reviewed, JSON_THROW_ON_ERROR),
        );
        $this->assert_no_answer_material(
            json_encode($publicproblems, JSON_THROW_ON_ERROR),
        );
    }

    /**
     * Tests terminal review policy exposes only authorized detail.
     *
     * @param string $reviewdetail Reviewdetail.
     * @param bool $authorized Authorized.
     * @dataProvider review_detail_provider
     */
    public function test_terminal_review_policy_exposes_only_authorized_detail(
        string $reviewdetail,
        bool $authorized,
    ): void {
        [$quiz, $snapshot, $groups, $attempt] = $this->completed_after_quiz($reviewdetail);
        $reviewed = assessment_quiz::public_attempt(
            $snapshot->quizzes->{'quiz-0000001'},
            $groups[0],
        );
        $this->assertSame($authorized, $reviewed->answerReviewAuthorized);

        $publicproblems = assessment_quiz::public_problems_by_target_id(
            $snapshot->problems,
            ['question-001', 'question-002'],
            $groups[0],
            $snapshot->quizzes->{'quiz-0000001'},
        );
        $storedjson = json_encode(
            $snapshot->quizzes->{'quiz-0000001'}->resultsByTargetId,
            JSON_THROW_ON_ERROR,
        );
        $this->assertStringContainsString('"expected"', $storedjson);
        $this->assertStringContainsString('Quiz item feedback sentinel', $storedjson);
        $this->assertStringContainsString('Quiz summary feedback sentinel', $storedjson);

        $publicjson = json_encode($reviewed, JSON_THROW_ON_ERROR);
        $problemjson = json_encode($publicproblems, JSON_THROW_ON_ERROR);
        if ($reviewdetail === 'none') {
            $this->assertSame([], get_object_vars($reviewed->resultsByTargetId));
            $problem = $publicproblems->{'question-001'};
            $this->assertFalse($problem->submitted);
            $this->assertNull($problem->checkResult);
            $this->assertNull($problem->submissionResult);
            $this->assert_no_answer_material($publicjson);
            $this->assert_no_answer_material($problemjson);
        } else if ($reviewdetail === 'result_only') {
            $expectedrawscores = ['question-001' => 1, 'question-002' => 0];
            $targetids = array_keys($expectedrawscores);
            $this->assertEqualsCanonicalizing($targetids, array_keys(get_object_vars($reviewed->resultsByTargetId)));
            $this->assertEqualsCanonicalizing($targetids, array_keys(get_object_vars($publicproblems)));

            foreach ($expectedrawscores as $targetid => $rawscore) {
                $problem = $publicproblems->{$targetid};
                $this->assertTrue($problem->submitted, $targetid);
                $expectedscore = (object) ['scaled' => $rawscore, 'raw' => $rawscore, 'min' => 0, 'max' => 1];
                foreach ([$reviewed->resultsByTargetId->{$targetid}, $problem->submissionResult] as $result) {
                    $this->assertInstanceOf(\stdClass::class, $result, $targetid);
                    $this->assertSame($rawscore === 1, $result->isCorrect, $targetid);
                    $this->assertEquals($expectedscore, $result->score, $targetid);
                    $this->assertNull($result->feedback, $targetid);
                    $this->assert_no_item_outcomes($result);
                }
            }
            $this->assert_no_answer_material($publicjson);
            $this->assert_no_answer_material($problemjson);
        } else {
            $this->assert_answer_material($publicjson);
            $this->assert_answer_material($problemjson);
        }

        $state = serialize($snapshot);
        if ($reviewdetail === 'full_review') {
            $revealed = $quiz->reveal_state(
                $snapshot,
                $groups,
                $attempt->attemptId,
                'quiz-0000001',
            );
            $this->assertTrue($revealed->answerReviewAuthorized);
        } else {
            try {
                $quiz->reveal_state(
                    $snapshot,
                    $groups,
                    $attempt->attemptId,
                    'quiz-0000001',
                );
                $this->fail('Unauthorized answer-key review was accepted');
            } catch (\moodle_exception) {
                $this->addToAssertionCount(1);
            }
        }
        $this->assertSame($state, serialize($snapshot));
    }

    /**
     * Provides review detail cases.
     *
     * @return array
     */
    public static function review_detail_provider(): array {
        return [
            'none' => ['none', false],
            'result only' => ['result_only', true],
            'full review' => ['full_review', true],
        ];
    }

    public function test_public_snapshot_is_identity_free_and_matches_contract(): void {
        [, $snapshot, $groups] = $this->completed_after_quiz('full_review');
        $publicsnapshot = assessment_public_projection::snapshot(
            $snapshot,
            [
                'targets' => [$this->target('question-001'), $this->target('question-002')],
                'groups' => $groups,
            ],
        );

        $this->assertFalse(
            property_exists($publicsnapshot->quizzes->{'quiz-0000001'}, 'groupId'),
        );
        json_schema_validator::validate_plugin_definition(
            'AssessmentLearnerSnapshot',
            $publicsnapshot,
            'publicAssessmentSnapshot',
        );
        $this->addToAssertionCount(1);
    }

    public function test_legacy_full_review_reveal_is_state_only(): void {
        [$quiz, $snapshot, $groups, $attempt] = $this->completed_after_quiz('full_review');
        $snapshot->quizzes->{'quiz-0000001'}->answerReviewAuthorized = false;
        $state = serialize($snapshot);

        $revealed = $quiz->reveal_state(
            $snapshot,
            $groups,
            $attempt->attemptId,
            'quiz-0000001',
        );
        $json = json_encode($revealed, JSON_THROW_ON_ERROR);
        $this->assertTrue($revealed->answerReviewAuthorized);
        $this->assertStringContainsString('"expected"', $json);
        $this->assertStringContainsString('Quiz item feedback sentinel', $json);
        $this->assertSame($state, serialize($snapshot));
    }

    public function test_expiry_reconciliation_finalizes_every_due_quiz_idempotently(): void {
        $snapshot = (object) [
            'snapshotVersion' => 2,
            'artifactId' => 'moodle-cm-42',
            'problems' => (object) [],
            'quizzes' => (object) [
                'quiz-due-001' => $this->expiry_attempt(
                    'attempt-due-one',
                    'question-001',
                    '2026-07-17T12:59:59.000000Z',
                ),
                'quiz-due-002' => $this->expiry_attempt(
                    'attempt-due-two',
                    'question-002',
                    '2026-07-17T13:00:00.000000Z',
                ),
                'quiz-future0' => $this->expiry_attempt(
                    'attempt-future',
                    'question-001',
                    '2026-07-17T13:10:00.000000Z',
                ),
            ],
        ];
        $groups = [
            $this->group('after_each_answer', true, true, 'full_review', 'quiz-due-001'),
            $this->group('after_quiz', false, true, 'result_only', 'quiz-due-002'),
            $this->group('after_quiz', true, true, 'none', 'quiz-future0'),
        ];
        $quiz = new assessment_quiz(
            static fn(): string => '2026-07-17T13:00:00.000000Z',
        );

        $expired = $quiz->expire_due_state(
            $snapshot,
            $groups,
            '2026-07-17T13:00:00.000000Z',
        );
        $this->assertSame(['quiz-due-001', 'quiz-due-002'], $expired);
        $this->assertSame('expired', $snapshot->quizzes->{'quiz-due-001'}->status);
        $this->assertSame('expired', $snapshot->quizzes->{'quiz-due-002'}->status);
        $this->assertSame('in_progress', $snapshot->quizzes->{'quiz-future0'}->status);
        $this->assertSame(
            '2026-07-17T13:00:00.000000Z',
            $snapshot->quizzes->{'quiz-due-001'}->finishedAt,
        );
        $this->assertSame(
            [],
            $quiz->expire_due_state(
                $snapshot,
                $groups,
                '2026-07-17T13:00:01.000000Z',
            ),
        );

        $snapshot->quizzes->{'quiz-future0'}->expiresAt = 'not-a-deadline';
        $this->expectException(\invalid_parameter_exception::class);
        $quiz->expire_due_state(
            $snapshot,
            $groups,
            '2026-07-17T13:00:01.000000Z',
        );
    }

    /**
     * Returns completed after quiz.
     *
     * @param string $reviewdetail Reviewdetail.
     * @return array
     */
    private function completed_after_quiz(string $reviewdetail): array {
        $targets = [$this->target('question-001'), $this->target('question-002')];
        $groups = [$this->group('after_quiz', true, false, $reviewdetail)];
        $snapshot = $this->snapshot();
        $quiz = new assessment_quiz(
            static fn(): string => '2026-07-17T12:00:00.000000Z',
            static fn(string $groupid): string => 'attempt-after-quiz-' . $reviewdetail,
        );
        $attempt = $quiz->start_state($snapshot, $targets, $groups, 'quiz-0000001');
        $quiz->finish_state(
            $snapshot,
            $targets,
            $groups,
            $attempt->attemptId,
            'quiz-0000001',
            [
                'question-001' => ['kind' => 'single-select', 'optionId' => 'option-b-001'],
                'question-002' => ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            ],
        );
        return [$quiz, $snapshot, $groups, $attempt];
    }

    /**
     * Asserts no item outcomes.
     *
     * @param \stdClass $result Result.
     */
    private function assert_no_item_outcomes(\stdClass $result): void {
        $this->assertSame([], get_object_vars($result->items ?? (object) []));
    }

    /**
     * Builds the public projection tokens.
     *
     * @param string $source Source.
     * @return array
     */
    private static function public_projection_tokens(string $source): array {
        $references = [];
        foreach (token_get_all($source) as $token) {
            if (
                !is_array($token)
                || in_array($token[0], [T_COMMENT, T_DOC_COMMENT], true)
                || !str_contains(
                    strtolower($token[1]),
                    'assessment_public_projection',
                )
            ) {
                continue;
            }
            $references[] = $token;
        }
        return $references;
    }

    /**
     * Asserts no answer material.
     *
     * @param string $json Json.
     */
    private function assert_no_answer_material(string $json): void {
        $this->assertStringNotContainsString('"expected"', $json);
        $this->assertStringNotContainsString('Quiz item feedback sentinel', $json);
        $this->assertStringNotContainsString('Quiz summary feedback sentinel', $json);
    }

    /**
     * Asserts answer material.
     *
     * @param string $json Json.
     */
    private function assert_answer_material(string $json): void {
        $this->assertStringContainsString('"expected"', $json);
        $this->assertStringContainsString('Quiz item feedback sentinel', $json);
        $this->assertStringContainsString('Quiz summary feedback sentinel', $json);
    }

    /**
     * Returns feedback.
     *
     * @param string $text Text.
     * @return array
     */
    private function feedback(string $text): array {
        return [
            'kind' => 'rich-text',
            'document' => [
                'type' => 'doc',
                'content' => [[
                    'type' => 'paragraph',
                    'content' => [['type' => 'text', 'text' => $text]],
                ]],
            ],
        ];
    }

    /**
     * Returns target.
     *
     * @param string $targetid Assessment target ID.
     * @return array
     */
    private function target(string $targetid): array {
        return [
            'schemaVersion' => 2,
            'targetId' => $targetid,
            'blockId' => $targetid,
            'blockType' => 'mcq',
            'interaction' => [
                'kind' => 'single-select',
                'options' => [['id' => 'option-a-001'], ['id' => 'option-b-001']],
            ],
            'assessment' => [
                'kind' => 'single-select',
                'correctOptionId' => 'option-b-001',
                'feedbackByOptionId' => [
                    'option-a-001' => $this->feedback('Quiz item feedback sentinel'),
                ],
                'summaryFeedback' => $this->feedback('Quiz summary feedback sentinel'),
            ],
            'settings' => [
                'feedbackMode' => 'on_submit',
                'isGraded' => true,
                'showAnswer' => true,
                'points' => 1,
                'maxAttempts' => null,
            ],
        ];
    }

    /**
     * Returns group.
     *
     * @param string $reviewtiming Reviewtiming.
     * @param bool $isgraded Isgraded.
     * @param bool $timerenabled Timerenabled.
     * @param string $reviewdetail Reviewdetail.
     * @param string $groupid Assessment group ID.
     * @param array $targetids Targetids.
     * @param float|null $passingscore Passing score.
     * @return array
     */
    private function group(
        string $reviewtiming = 'after_each_answer',
        bool $isgraded = true,
        bool $timerenabled = false,
        string $reviewdetail = 'full_review',
        string $groupid = 'quiz-0000001',
        array $targetids = ['question-001', 'question-002'],
        ?float $passingscore = null,
    ): array {
        return [
            'schemaVersion' => 2,
            'kind' => 'quiz',
            'groupId' => $groupid,
            'targetIds' => $targetids,
            'settings' => [
                'allowBacktracking' => false,
                'reviewTiming' => $reviewtiming,
                'reviewDetail' => $reviewdetail,
                'attemptsPerQuestion' => 2,
                'isGraded' => $isgraded,
                'passingScore' => $passingscore,
                'timer' => [
                    'enabled' => $timerenabled,
                    'durationSeconds' => $timerenabled ? 60 : 0,
                ],
            ],
        ];
    }

    /**
     * Returns snapshot.
     *
     * @return \stdClass
     */
    private function snapshot(): \stdClass {
        return (object) [
            'snapshotVersion' => 2,
            'artifactId' => 'moodle-cm-42',
            'problems' => (object) [],
            'quizzes' => (object) [],
        ];
    }

    /**
     * Returns expiry attempt.
     *
     * @param string $attemptid Quiz attempt ID.
     * @param string $targetid Assessment target ID.
     * @param string $expiresat Expiresat.
     * @return \stdClass
     */
    private function expiry_attempt(
        string $attemptid,
        string $targetid,
        string $expiresat,
    ): \stdClass {
        return (object) [
            'attemptId' => $attemptid,
            'status' => 'in_progress',
            'currentTargetId' => $targetid,
            'submittedTargetIds' => [],
            'startedAt' => '2026-07-17T12:00:00.000000Z',
            'finishedAt' => null,
            'expiresAt' => $expiresat,
            'score' => null,
            'resultsByTargetId' => (object) [],
            'answerReviewAuthorized' => false,
            'successStatus' => null,
        ];
    }
}
