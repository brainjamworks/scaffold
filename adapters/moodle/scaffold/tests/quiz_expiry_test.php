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

use mod_scaffold\local\assessment_state_repository;
use mod_scaffold\local\assessment_service;
use mod_scaffold\local\activity_scope;
use mod_scaffold\local\artifact_identity;
use mod_scaffold\local\content_service;
use mod_scaffold\local\quiz_expiry_reconciler;

/**
 * Verifies server-authoritative Quiz expiry against real Moodle DML and locks.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers \mod_scaffold\local\quiz_expiry_reconciler
 */
final class quiz_expiry_test extends \advanced_testcase {
    public function test_learner_load_reconciles_once_after_commit_while_authoring_load_stays_read_only(): void {
        global $DB;

        $this->resetAfterTest();
        [$scaffold, $cm, $user, $course] = $this->create_fixture();
        $artifactid = artifact_identity::for_course_module((int) $cm->id);
        $scaffold->learnercontentjson = json_encode([
            'publicationVersion' => 2,
            'sourceArtifactRevision' => 'quiz-expiry-fixture',
            'publishedAt' => '2026-07-18T09:00:00Z',
            'artifact' => [
                'id' => $artifactid,
                'title' => $scaffold->name,
                'mode' => 'page',
            ],
            'learnerContent' => [
                'type' => 'doc',
                'content' => [[
                    'type' => 'courseDocument',
                    'attrs' => ['mode' => 'page', 'schemaVersion' => 6],
                    'content' => [],
                ]],
            ],
        ], JSON_THROW_ON_ERROR);
        $DB->set_field('scaffold', 'learnercontentjson', $scaffold->learnercontentjson, ['id' => $scaffold->id]);
        $repository = self::tracking_repository();
        $repository->mutate_state(
            (int) $scaffold->id,
            (int) $user->id,
            $artifactid,
            static function (\stdClass $snapshot): \stdClass {
                $snapshot->quizzes->{'quiz-graded0'} = self::attempt(
                    'attempt-lazy',
                    '2026-07-18T09:59:59.000000Z',
                    'quiz-graded1',
                );
                return $snapshot;
            },
        );
        $gradecalls = [];
        $completioncalls = [];
        $reconciler = new quiz_expiry_reconciler(
            $repository,
            null,
            static fn(): string => '2026-07-18T10:00:00.000000Z',
            static function (
                \stdClass $activity,
                int $userid,
                string $artifactid
            ) use (
                $repository,
                &$gradecalls,
            ): \stdClass {
                $gradecalls[] = [$repository->mutationactive, (int) $activity->id, $userid, $artifactid];
                return (object) ['status' => 'published'];
            },
            static function (
                \stdClass $activity,
                \cm_info $cm,
                int $userid,
            ) use (
                $repository,
                &$completioncalls
            ): void {
                $completioncalls[] = [
                    $repository->mutationactive,
                    (int) $activity->id,
                    (int) $cm->id,
                    $userid,
                ];
            },
        );
        $service = new content_service(null, null, $reconciler);
        $context = \context_module::instance((int) $cm->id);

        $author = $this->getDataGenerator()->create_user();
        $authorscope = new activity_scope(
            $course,
            $cm,
            $context,
            $scaffold,
            (int) $author->id,
            'mod/scaffold:editcontent',
        );
        $service->payload($authorscope, 'authoring');
        $this->assertFalse($DB->record_exists('scaffold_assessment_state', [
            'scaffoldid' => $scaffold->id,
            'userid' => $author->id,
        ]));

        $learnerscope = new activity_scope(
            $course,
            $cm,
            $context,
            $scaffold,
            (int) $user->id,
            'mod/scaffold:view',
        );
        $payload = $service->payload($learnerscope, 'learner');
        $snapshot = json_decode($payload['assessmentSnapshotJson'], false, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('expired', $snapshot->quizzes->{'quiz-graded0'}->status);
        $this->assertSame('passed', $snapshot->quizzes->{'quiz-graded0'}->successStatus);
        $this->assertSame([[false, (int) $scaffold->id, (int) $user->id, $artifactid]], $gradecalls);
        $this->assertSame([
            [false, (int) $scaffold->id, (int) $cm->id, (int) $user->id],
        ], $completioncalls);

        $service->payload($learnerscope, 'learner');
        $this->assertCount(1, $gradecalls);
        $this->assertCount(1, $completioncalls);
    }

    public function test_post_deadline_command_observes_expired_state_before_sequence_policy(): void {
        global $DB;

        $this->resetAfterTest();
        [$scaffold, $cm, $user, $course] = $this->create_fixture();
        $artifactid = artifact_identity::for_course_module((int) $cm->id);
        $repository = new assessment_state_repository();
        $repository->mutate_state(
            (int) $scaffold->id,
            (int) $user->id,
            $artifactid,
            static function (\stdClass $snapshot): \stdClass {
                $snapshot->quizzes->{'quiz-graded0'} = self::attempt(
                    'attempt-command',
                    '2026-07-18T09:59:59.000000Z',
                    'quiz-graded1',
                );
                return $snapshot;
            },
        );
        $gradecalls = 0;
        $completioncalls = 0;
        $reconciler = new quiz_expiry_reconciler(
            $repository,
            null,
            static fn(): string => '2026-07-18T10:00:00.000000Z',
            static function () use (&$gradecalls): \stdClass {
                $gradecalls++;
                return (object) ['status' => 'published'];
            },
            static function () use (&$completioncalls): void {
                $completioncalls++;
            },
        );
        $service = new assessment_service(null, null, null, null, null, $reconciler);
        $scope = new activity_scope(
            $course,
            $cm,
            \context_module::instance((int) $cm->id),
            $scaffold,
            (int) $user->id,
            'mod/scaffold:submit',
        );

        $result = $service->submit_quiz_question(
            $scope,
            'attempt-command',
            'quiz-graded0',
            'quiz-graded1',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );
        $this->assertSame('expired', $result['outcome']->quizAttempt->status);
        $this->assertSame('passed', $result['outcome']->quizAttempt->successStatus);
        $this->assertSame([], get_object_vars($result['outcome']->problemsByTargetId));
        $this->assertSame(1, $gradecalls);
        $this->assertSame(1, $completioncalls);
        $this->assertSame(2, (int) $DB->get_field(
            'scaffold_assessment_state',
            'staterevision',
            ['scaffoldid' => $scaffold->id, 'userid' => $user->id],
            MUST_EXIST,
        ));
    }

    public function test_reconcile_expires_every_due_quiz_in_one_revision_and_preserves_future_work(): void {
        global $DB;

        $this->resetAfterTest();
        [$scaffold, $cm, $user] = $this->create_fixture();
        $artifactid = artifact_identity::for_course_module((int) $cm->id);
        $repository = new assessment_state_repository();
        $repository->mutate_state(
            (int) $scaffold->id,
            (int) $user->id,
            $artifactid,
            static function (\stdClass $snapshot): \stdClass {
                $snapshot->quizzes->{'quiz-graded0'} = self::attempt(
                    'attempt-due-graded',
                    '2026-07-18T09:59:59.000000Z',
                    'quiz-graded1',
                );
                $snapshot->quizzes->{'quiz-ungrad0'} = self::attempt(
                    'attempt-due-ungraded',
                    '2026-07-18T10:00:00.000000Z',
                    'quiz-ungrad1',
                );
                $snapshot->quizzes->{'quiz-future0'} = self::attempt(
                    'attempt-future',
                    '2026-07-18T10:10:00.000000Z',
                    'quiz-future1',
                );
                return $snapshot;
            },
        );

        $reconciler = new quiz_expiry_reconciler(
            $repository,
            null,
            static fn(): string => '2026-07-18T10:00:00.000000Z',
        );
        $outcome = $reconciler->reconcile_user($scaffold, (int) $user->id, $artifactid);

        $this->assertTrue($outcome->changed);
        $this->assertSame(2, $outcome->staterevision);
        $this->assertSame(['quiz-graded0', 'quiz-ungrad0'], $outcome->expiredgroupids);
        $this->assertTrue($outcome->graderequired);
        $this->assertTrue($outcome->completionrequired);
        $row = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scaffold->id,
            'userid' => $user->id,
        ], '*', MUST_EXIST);
        $snapshot = json_decode((string) $row->snapshotjson, false, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('expired', $snapshot->quizzes->{'quiz-graded0'}->status);
        $this->assertSame('expired', $snapshot->quizzes->{'quiz-ungrad0'}->status);
        $this->assertSame('passed', $snapshot->quizzes->{'quiz-graded0'}->successStatus);
        $this->assertSame('failed', $snapshot->quizzes->{'quiz-ungrad0'}->successStatus);
        $this->assertSame('in_progress', $snapshot->quizzes->{'quiz-future0'}->status);
        $this->assertNull($snapshot->quizzes->{'quiz-future0'}->successStatus);
        $this->assertSame(strtotime('2026-07-18T10:10:00.000000Z'), (int) $row->nextquizexpiry);

        $before = serialize($row);
        $repeat = $reconciler->reconcile_user($scaffold, (int) $user->id, $artifactid);
        $this->assertFalse($repeat->changed);
        $this->assertSame([], $repeat->expiredgroupids);
        $this->assertSame($before, serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scaffold->id, 'userid' => $user->id],
            '*',
            MUST_EXIST,
        )));

        $request = $repository->mutate_state(
            (int) $scaffold->id,
            (int) $user->id,
            $artifactid,
            static function (\stdClass $current): \stdClass {
                if ($current->quizzes->{'quiz-graded0'}->status === 'in_progress') {
                    $current->quizzes->{'quiz-graded0'}->currentTargetId = null;
                }
                return $current;
            },
        );
        $this->assertFalse($request->changed, 'serialized request must observe the already-expired state');
        $this->assertSame(2, $request->stateRevision);
    }

    public function test_reconcile_rejects_corrupt_stored_deadline_without_rewriting_state(): void {
        global $DB;

        $this->resetAfterTest();
        [$scaffold, $cm, $user] = $this->create_fixture();
        $artifactid = artifact_identity::for_course_module((int) $cm->id);
        $snapshot = (object) [
            'snapshotVersion' => 2,
            'artifactId' => $artifactid,
            'problems' => (object) [],
            'quizzes' => (object) [
                'quiz-graded0' => self::attempt(
                    'attempt-corrupt',
                    'not-a-deadline',
                    'quiz-graded1',
                ),
            ],
        ];
        $recordid = $DB->insert_record('scaffold_assessment_state', (object) [
            'scaffoldid' => $scaffold->id,
            'userid' => $user->id,
            'snapshotjson' => json_encode($snapshot, JSON_THROW_ON_ERROR),
            'staterevision' => 1,
            'nextquizexpiry' => 1,
            'timecreated' => 1,
            'timemodified' => 1,
        ]);
        $before = serialize($DB->get_record('scaffold_assessment_state', ['id' => $recordid], '*', MUST_EXIST));

        try {
            (new quiz_expiry_reconciler(
                null,
                null,
                static fn(): string => '2026-07-18T10:00:00.000000Z',
            ))->reconcile_user($scaffold, (int) $user->id, $artifactid);
            $this->fail('Expected corrupt stored deadline rejection');
        } catch (\invalid_parameter_exception) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(
            $before,
            serialize($DB->get_record('scaffold_assessment_state', ['id' => $recordid], '*', MUST_EXIST)),
        );
    }

    /**
     * Creates a repository which records whether a mutation is active.
     *
     * @return assessment_state_repository
     */
    private static function tracking_repository(): assessment_state_repository {
        return new class extends assessment_state_repository {
            /** @var bool Whether test mutation tracking is active. */
            public bool $mutationactive = false;

            #[\Override]
            public function mutate_state(
                int $scaffoldid,
                int $userid,
                string $artifactid,
                callable $mutation,
            ): \stdClass {
                $this->mutationactive = true;
                try {
                    return parent::mutate_state($scaffoldid, $userid, $artifactid, $mutation);
                } finally {
                    $this->mutationactive = false;
                }
            }
        };
    }

    /**
     * Creates fixture.
     *
     * @return array
     */
    private function create_fixture(): array {
        global $CFG, $DB;

        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/mod/scaffold/lib.php');

        $course = $this->getDataGenerator()->create_course();
        $scaffoldid = scaffold_add_instance((object) [
            'course' => $course->id,
            'name' => 'Quiz expiry fixture',
            'intro' => '',
            'introformat' => FORMAT_HTML,
            'grade' => 100,
            'completionactivitystatus' => 1,
        ]);
        $moduleid = $DB->get_field('modules', 'id', ['name' => 'scaffold'], MUST_EXIST);
        $cmid = $DB->insert_record('course_modules', (object) [
            'course' => $course->id,
            'module' => $moduleid,
            'instance' => $scaffoldid,
            'section' => 0,
            'idnumber' => '',
            'added' => time(),
            'score' => 0,
            'indent' => 0,
            'visible' => 1,
            'visibleold' => 1,
            'groupmode' => 0,
            'groupingid' => 0,
            'completion' => 0,
            'completiongradeitemnumber' => null,
            'completionview' => 0,
            'completionexpected' => 0,
            'completionpassgrade' => 0,
            'showdescription' => 0,
        ]);
        course_add_cm_to_section($course, $cmid, 0);
        $scaffold = $DB->get_record('scaffold', ['id' => $scaffoldid], '*', MUST_EXIST);
        $targets = [];
        foreach (['quiz-graded0', 'quiz-ungrad0', 'quiz-future0'] as $groupid) {
            $targets[] = self::target(substr($groupid, 0, 11) . '1');
            $targets[] = self::target(substr($groupid, 0, 11) . '2');
        }
        $groups = [
            self::group('quiz-graded0', true, 'after_each_answer', 0.0),
            self::group('quiz-ungrad0', false, 'after_quiz', 0.5),
            self::group('quiz-future0', true, 'after_quiz', null),
        ];
        $DB->set_field('scaffold', 'assessmenttargetsjson', json_encode($targets, JSON_THROW_ON_ERROR), [
            'id' => $scaffoldid,
        ]);
        $DB->set_field('scaffold', 'assessmentgroupsjson', json_encode($groups, JSON_THROW_ON_ERROR), [
            'id' => $scaffoldid,
        ]);
        $scaffold = $DB->get_record('scaffold', ['id' => $scaffoldid], '*', MUST_EXIST);
        $user = $this->getDataGenerator()->create_user();
        return [$scaffold, get_fast_modinfo($course)->get_cm($cmid), $user, $course];
    }

    /**
     * Returns target.
     *
     * @param string $targetid Assessment target ID.
     * @return array
     */
    private static function target(string $targetid): array {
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
                'feedbackByOptionId' => (object) [],
            ],
            'settings' => [
                'feedbackMode' => 'on_submit',
                'isGraded' => true,
                'showAnswer' => true,
                'points' => 1,
                'maxAttempts' => 1,
            ],
        ];
    }

    /**
     * Returns group.
     *
     * @param string $groupid Assessment group ID.
     * @param bool $isgraded Isgraded.
     * @param string $reviewtiming Reviewtiming.
     * @param float|null $passingscore Passing score.
     * @return array
     */
    private static function group(
        string $groupid,
        bool $isgraded,
        string $reviewtiming = 'after_quiz',
        ?float $passingscore = null,
    ): array {
        return [
            'schemaVersion' => 2,
            'kind' => 'quiz',
            'groupId' => $groupid,
            'targetIds' => [substr($groupid, 0, 11) . '1', substr($groupid, 0, 11) . '2'],
            'settings' => [
                'allowBacktracking' => false,
                'reviewTiming' => $reviewtiming,
                'reviewDetail' => 'full_review',
                'attemptsPerQuestion' => 1,
                'isGraded' => $isgraded,
                'passingScore' => $passingscore,
                'timer' => ['enabled' => true, 'durationSeconds' => 60],
            ],
        ];
    }

    /**
     * Returns attempt.
     *
     * @param string $attemptid Quiz attempt ID.
     * @param string $expiresat Expiresat.
     * @param string $currenttargetid Currenttargetid.
     * @return \stdClass
     */
    private static function attempt(string $attemptid, string $expiresat, string $currenttargetid): \stdClass {
        return (object) [
            'attemptId' => $attemptid,
            'status' => 'in_progress',
            'currentTargetId' => $currenttargetid,
            'submittedTargetIds' => [],
            'startedAt' => '2026-07-18T09:00:00.000000Z',
            'finishedAt' => null,
            'expiresAt' => $expiresat,
            'score' => null,
            'resultsByTargetId' => (object) [],
            'answerReviewAuthorized' => false,
            'successStatus' => null,
        ];
    }
}
