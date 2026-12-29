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

use mod_scaffold\local\activity_access;
use mod_scaffold\local\assessment_service;

/**
 * Exercises standalone assessment sequencing through Moodle DML and locking.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 *
 * @covers \mod_scaffold\local\assessment_service
 * @covers \mod_scaffold\local\assessment_state_repository
 */
final class assessment_service_test extends \advanced_testcase {
    public function test_assessment_commit_survives_immediate_publication_failure(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(isgraded: true);
        $service = new assessment_service(
            null,
            static fn(array $target, array $response): array => self::assessment_result(true),
            static function (): never {
                throw new \RuntimeException('simulated publisher failure');
            },
        );

        $result = $service->submit(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );

        $this->assertSame('pending', $result['gradePublication']->status);
        $state = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);
        $this->assertSame(1, (int) $state->staterevision);
        $publication = $DB->get_record('scaffold_grade_publications', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);
        $this->assertSame('pending', $publication->status);
        $this->assertSame(1, (int) $publication->staterevision);
    }

    public function test_equal_attempt_applies_once_and_stale_retry_converges(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(maxattempts: 2, isgraded: true);
        $gradecalls = 0;
        $publicationcalls = 0;
        $service = new assessment_service(
            null,
            static function (array $target, array $response) use (&$gradecalls): array {
                $gradecalls++;
                return self::assessment_result(($response['optionId'] ?? null) === 'option-b-001');
            },
            static function () use (&$publicationcalls): \stdClass {
                $publicationcalls++;
                return (object) ['status' => 'observed'];
            },
        );

        $accepted = $service->submit(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );
        $row = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);
        $acceptedbytes = serialize($row);

        $this->assertSame(1, $accepted['outcome']->problem->attemptNumber);
        $this->assertTrue($accepted['outcome']->problem->submitted);
        $this->assertSame('observed', $accepted['gradePublication']->status);
        $this->assertSame(1, (int) $row->staterevision);
        $publication = $DB->get_record('scaffold_grade_publications', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);
        $this->assertSame('pending', $publication->status);
        $this->assertSame(1, (int) $publication->staterevision);
        $this->assertSame(1, $gradecalls);
        $this->assertSame(1, $publicationcalls);

        $stale = $service->submit(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );

        $this->assertEquals($accepted['outcome']->problem, $stale['outcome']->problem);
        $this->assertNull($stale['gradePublication']);
        $this->assertSame(1, $gradecalls);
        $this->assertSame(1, $publicationcalls);
        $this->assertSame($acceptedbytes, serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            '*',
            MUST_EXIST,
        )));

        $this->expectException(\invalid_parameter_exception::class);
        try {
            $service->submit(
                $scope,
                $this->problem_id($scope),
                'question-001',
                'single-select',
                ['kind' => 'single-select', 'optionId' => 'option-a-001'],
                2,
            );
        } finally {
            $this->assertSame(1, $gradecalls);
            $this->assertSame(1, $publicationcalls);
        }
    }

    public function test_policy_rejection_does_not_consume_an_attempt(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(feedbackmode: 'on_submit', maxattempts: 1, isgraded: false);
        $service = new assessment_service();

        try {
            $service->check(
                $scope,
                $this->problem_id($scope),
                'question-001',
                'single-select',
                ['kind' => 'single-select', 'optionId' => 'option-a-001'],
                0,
            );
            $this->fail('Expected check policy rejection');
        } catch (\moodle_exception) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(0, $DB->count_records('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ]));
    }

    public function test_ungradable_response_does_not_consume_an_attempt(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(maxattempts: 1, isgraded: false);
        $ungradable = new assessment_service(null, static fn(): ?array => null);
        try {
            $ungradable->submit(
                $scope,
                $this->problem_id($scope),
                'question-001',
                'single-select',
                ['kind' => 'single-select', 'optionId' => 'option-a-001'],
                0,
            );
            $this->fail('Expected ungradable response rejection');
        } catch (\moodle_exception) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(0, $DB->count_records('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ]));
    }

    public function test_maximum_attempt_rejection_preserves_the_accepted_state(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(maxattempts: 1, isgraded: false);
        $service = new assessment_service();
        $accepted = $service->submit(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );
        $this->assertSame(1, $accepted['outcome']->problem->attemptNumber);
        try {
            $service->submit(
                $scope,
                $this->problem_id($scope),
                'question-001',
                'single-select',
                ['kind' => 'single-select', 'optionId' => 'option-b-001'],
                1,
            );
            $this->fail('Expected maximum-attempt rejection');
        } catch (\moodle_exception) {
            $this->addToAssertionCount(1);
        }
        $stored = json_decode((string) $DB->get_field(
            'scaffold_assessment_state',
            'snapshotjson',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            MUST_EXIST,
        ));
        $this->assertSame(1, $stored->problems->{'question-001'}->attemptNumber);
    }

    public function test_hint_reveal_advances_sequentially_and_preserves_noops(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(hintcount: 2, isgraded: false);
        $service = new assessment_service();

        $first = $service->reveal_hint(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            1,
        );
        $firstrow = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);
        $this->assertSame(1, $first['outcome']->problem->hintsShown);
        $this->assertSame(1, (int) $firstrow->staterevision);

        $duplicate = $service->reveal_hint(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            1,
        );
        $this->assertSame(1, $duplicate['outcome']->problem->hintsShown);
        $this->assertSame(serialize($firstrow), serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            '*',
            MUST_EXIST,
        )));

        $second = $service->reveal_hint(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            2,
        );
        $this->assertSame(2, $second['outcome']->problem->hintsShown);
        $this->assertSame(2, (int) $DB->get_field(
            'scaffold_assessment_state',
            'staterevision',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            MUST_EXIST,
        ));
        try {
            $service->reveal_hint(
                $scope,
                $this->problem_id($scope),
                'question-001',
                'single-select',
                4,
            );
            $this->fail('Expected skipped hint rejection');
        } catch (\invalid_parameter_exception) {
            $this->addToAssertionCount(1);
        }
    }

    public function test_answer_reveal_requires_submitted_incorrect_canonical_problem(): void {
        global $DB;

        $this->resetAfterTest();
        [$submitscope] = $this->create_scope(maxattempts: 2, isgraded: false);
        $viewscope = activity_access::require((int) $submitscope->cm->id, 'mod/scaffold:view');
        $service = new assessment_service();

        try {
            $service->reveal_answer(
                $viewscope,
                $this->problem_id($viewscope),
                'question-001',
                'single-select',
            );
            $this->fail('Expected pre-attempt answer reveal rejection');
        } catch (\moodle_exception) {
            $this->addToAssertionCount(1);
        }
        $this->assertSame(0, $DB->count_records('scaffold_assessment_state'));

        $submitted = $service->submit(
            $submitscope,
            $this->problem_id($submitscope),
            'question-001',
            'single-select',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );
        $this->assertTrue($submitted['outcome']->problem->submitted);
        $this->assertFalse($submitted['outcome']->problem->submissionResult->isCorrect);

        $answer = $service->reveal_answer(
            $viewscope,
            $this->problem_id($viewscope),
            'question-001',
            'single-select',
        );

        $this->assertSame('single-select', $answer['answerKey']['kind']);
        $this->assertSame('option-b-001', $answer['answerKey']['correctOptionId']);
        $this->assertSame(1, $DB->count_records('scaffold_assessment_state'));
    }

    public function test_standalone_commands_reject_quiz_targets_without_side_effects(): void {
        global $DB;

        $this->resetAfterTest();
        [$submitscope] = $this->create_scope(isgraded: true, quiz: true);
        $viewscope = activity_access::require((int) $submitscope->cm->id, 'mod/scaffold:view');
        $gradecalls = 0;
        $publicationcalls = 0;
        $completioncalls = 0;
        $service = new assessment_service(
            null,
            static function () use (&$gradecalls): array {
                $gradecalls++;
                return self::assessment_result(true);
            },
            static function () use (&$publicationcalls): \stdClass {
                $publicationcalls++;
                return (object) ['status' => 'observed'];
            },
            static function () use (&$completioncalls): void {
                $completioncalls++;
            },
        );
        $response = ['kind' => 'single-select', 'optionId' => 'option-b-001'];
        $operations = [
            'check' => fn(): array => $service->check(
                $submitscope,
                $this->problem_id($submitscope),
                'question-001',
                'single-select',
                $response,
                0,
            ),
            'submit' => fn(): array => $service->submit(
                $submitscope,
                $this->problem_id($submitscope),
                'question-001',
                'single-select',
                $response,
                0,
            ),
            'reveal_hint' => fn(): array => $service->reveal_hint(
                $submitscope,
                $this->problem_id($submitscope),
                'question-001',
                'single-select',
                1,
            ),
            'reveal_answer' => fn(): array => $service->reveal_answer(
                $viewscope,
                $this->problem_id($viewscope),
                'question-001',
                'single-select',
            ),
        ];

        foreach ($operations as $operation => $command) {
            try {
                $command();
                $this->fail('Expected standalone Quiz target rejection for ' . $operation);
            } catch (\moodle_exception $exception) {
                $this->assertSame('quiztargetrequiresquizattempt', $exception->errorcode);
                $this->assertSame('Quiz target requires a Quiz attempt', $exception->getMessage());
            }
            $this->assertSame(0, $DB->count_records('scaffold_assessment_state'));
            $this->assertSame(0, $DB->count_records('scaffold_grade_publications'));
            $this->assertSame(0, $gradecalls);
            $this->assertSame(0, $publicationcalls);
            $this->assertSame(0, $completioncalls);
        }
    }

    public function test_quiz_question_stale_retry_does_not_regrade_or_advance_state(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(isgraded: false, quiz: true);
        $gradecalls = 0;
        $quiz = new \mod_scaffold\local\assessment_quiz(
            static fn(): string => '2026-07-18T10:00:00.000000Z',
            static fn(string $groupid): string => 'attempt-quiz-1',
            static function (array $target, array $response) use (&$gradecalls): array {
                $gradecalls++;
                return self::assessment_result(($response['optionId'] ?? null) === 'option-b-001');
            },
        );
        $service = new assessment_service(null, null, null, null, $quiz);
        $started = $service->start_quiz($scope, 'quiz-0000001');
        $this->assertSame('in_progress', $started['outcome']->quizAttempt->status);
        $this->assertSame([], get_object_vars($started['outcome']->problemsByTargetId));

        $accepted = $service->submit_quiz_question(
            $scope,
            'attempt-quiz-1',
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-a-001'],
            0,
        );
        $this->assertSame(1, $accepted['outcome']->problemsByTargetId->{'question-001'}->attemptNumber);
        $this->assertSame('question-001', $accepted['outcome']->quizAttempt->currentTargetId);
        $this->assertSame(1, $gradecalls);
        $acceptedrow = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);

        $stale = $service->submit_quiz_question(
            $scope,
            'attempt-quiz-1',
            'quiz-0000001',
            'question-001',
            ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            0,
        );
        $this->assertEquals($accepted['outcome'], $stale['outcome']);
        $this->assertSame(1, $gradecalls);
        $this->assertSame(serialize($acceptedrow), serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            '*',
            MUST_EXIST,
        )));

        $this->expectException(\invalid_parameter_exception::class);
        try {
            $service->submit_quiz_question(
                $scope,
                'attempt-quiz-1',
                'quiz-0000001',
                'question-001',
                ['kind' => 'single-select', 'optionId' => 'option-b-001'],
                2,
            );
        } finally {
            $this->assertSame(1, $gradecalls);
        }
    }

    public function test_quiz_finish_and_reveal_return_terminal_state_without_rewriting(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope(isgraded: false, quiz: true, quizreviewtiming: 'after_quiz');
        $quiz = new \mod_scaffold\local\assessment_quiz(
            static fn(): string => '2026-07-18T11:00:00.000000Z',
            static fn(string $groupid): string => 'attempt-finish-1',
        );
        $service = new assessment_service(null, null, null, null, $quiz);
        $service->start_quiz($scope, 'quiz-0000001');
        $responses = [
            'question-001' => ['kind' => 'single-select', 'optionId' => 'option-b-001'],
            'question-002' => ['kind' => 'single-select', 'optionId' => 'option-a-001'],
        ];
        $finished = $service->finish_quiz($scope, 'attempt-finish-1', 'quiz-0000001', $responses);
        $this->assertSame('completed', $finished['outcome']->quizAttempt->status);
        $this->assertSame(['question-001', 'question-002'], array_keys(
            get_object_vars($finished['outcome']->problemsByTargetId),
        ));
        $terminalrow = $DB->get_record('scaffold_assessment_state', [
            'scaffoldid' => $scope->instance->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);

        $duplicate = $service->finish_quiz($scope, 'attempt-finish-1', 'quiz-0000001', $responses);
        $this->assertEquals($finished['outcome'], $duplicate['outcome']);
        $this->assertSame(serialize($terminalrow), serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            '*',
            MUST_EXIST,
        )));
        $revealed = $service->reveal_quiz($scope, 'attempt-finish-1', 'quiz-0000001');
        $this->assertEquals($finished['outcome']->quizAttempt, $revealed['outcome']->quizAttempt);
        $this->assertSame([], get_object_vars($revealed['outcome']->problemsByTargetId));
        $this->assertSame(serialize($terminalrow), serialize($DB->get_record(
            'scaffold_assessment_state',
            ['scaffoldid' => $scope->instance->id, 'userid' => $scope->actorid],
            '*',
            MUST_EXIST,
        )));
    }

    /**
     * Tests that hint reveal finds graded blocks nested inside inactive Layers even when sibling nodes have empty attrs.
     */
    public function test_reveal_hint_traverses_inactive_layers_and_empty_attrs_objects(): void {
        global $DB;

        $this->resetAfterTest();
        [$scope] = $this->create_scope('immediate', 2, false, 2);
        $layeredcontent = [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => [
                    'mode' => 'slideshow',
                    'schemaVersion' => 6,
                ],
                'content' => [[
                    'type' => 'surface',
                    'attrs' => ['id' => 'v5surface001', 'variant' => 'slide-content'],
                    'content' => [
                        ['type' => 'slide_title', 'attrs' => (object) []],
                        [
                            'type' => 'region',
                            'attrs' => ['id' => 'v5regionpr01', 'role' => 'main'],
                            'content' => [
                                [
                                    'type' => 'layer',
                                    'attrs' => ['id' => 'v5layeract01'],
                                    'content' => [['type' => 'paragraph', 'attrs' => (object) []]],
                                ],
                                [
                                    'type' => 'layer',
                                    'attrs' => ['id' => 'v5layerhid01'],
                                    'content' => [[
                                        'type' => 'grid',
                                        'attrs' => ['id' => 'v5gridhid001', 'columnWidths' => [1]],
                                        'content' => [[
                                            'type' => 'cell',
                                            'attrs' => ['id' => 'v5cellhid001', 'verticalPosition' => 'top'],
                                            'content' => [[
                                                'type' => 'layer',
                                                'attrs' => ['id' => 'v5laycel0001'],
                                                'content' => [[
                                                    'type' => 'mcq',
                                                    'attrs' => ['id' => 'question-001'],
                                                    'content' => [
                                                        ['type' => 'assessment_hint'],
                                                        ['type' => 'assessment_hint'],
                                                    ],
                                                ]],
                                            ]],
                                        ]],
                                    ]],
                                ],
                            ],
                        ],
                    ],
                ]],
            ]],
        ];
        $DB->set_field('scaffold', 'learnercontentjson', json_encode([
            'publicationVersion' => 2,
            'sourceArtifactRevision' => 'published-revision-v6',
            'publishedAt' => '2026-10-05T10:00:00Z',
            'artifact' => [
                'id' => 'moodle-cm-' . $scope->cm->id,
                'title' => 'Assessment service fixture',
                'mode' => 'slideshow',
            ],
            'learnerContent' => $layeredcontent,
        ], JSON_THROW_ON_ERROR), ['id' => $scope->instance->id]);
        $scope = activity_access::require($scope->cm->id, 'mod/scaffold:submit');

        $result = (new assessment_service())->reveal_hint(
            $scope,
            $this->problem_id($scope),
            'question-001',
            'single-select',
            1,
        );
        $this->assertSame(1, $result['outcome']->problem->hintsShown);
    }

    /**
     * Creates scope.
     *
     * @param string $feedbackmode Feedbackmode.
     * @param int|null $maxattempts Maxattempts.
     * @param bool $isgraded Isgraded.
     * @param int $hintcount Hintcount.
     * @param bool $quiz Quiz assessment service.
     * @param string $quizreviewtiming Quizreviewtiming.
     * @return array
     */
    private function create_scope(
        string $feedbackmode = 'immediate',
        ?int $maxattempts = 2,
        bool $isgraded = false,
        int $hintcount = 2,
        bool $quiz = false,
        string $quizreviewtiming = 'after_each_answer',
    ): array {
        global $CFG, $DB;

        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/mod/scaffold/lib.php');

        $course = $this->getDataGenerator()->create_course();
        $activityid = scaffold_add_instance((object) [
            'course' => $course->id,
            'name' => 'Assessment service fixture',
            'intro' => '',
            'introformat' => FORMAT_HTML,
            'grade' => 100,
        ]);
        $moduleid = $DB->get_field('modules', 'id', ['name' => 'scaffold'], MUST_EXIST);
        $cmid = $DB->insert_record('course_modules', (object) [
            'course' => $course->id,
            'module' => $moduleid,
            'instance' => $activityid,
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
        \context_module::instance($cmid);
        $targets = [self::target($feedbackmode, $maxattempts, $isgraded)];
        if ($quiz) {
            $targets[] = self::target($feedbackmode, $maxattempts, $isgraded, 'question-002');
        }
        $DB->set_field('scaffold', 'assessmenttargetsjson', json_encode(
            $targets,
            JSON_THROW_ON_ERROR,
        ), ['id' => $activityid]);
        $DB->set_field('scaffold', 'assessmentgroupsjson', json_encode(
            $quiz ? [self::quiz_group($quizreviewtiming, $isgraded)] : [],
            JSON_THROW_ON_ERROR,
        ), ['id' => $activityid]);
        $DB->set_field('scaffold', 'learnercontentjson', json_encode(
            [
                'publicationVersion' => 2,
                'sourceArtifactRevision' => 'published-revision',
                'publishedAt' => '2026-08-09T10:00:00Z',
                'artifact' => [
                    'id' => 'moodle-cm-' . $cmid,
                    'title' => 'Assessment service fixture',
                    'mode' => 'page',
                ],
                'learnerContent' => self::learner_content($hintcount),
            ],
            JSON_THROW_ON_ERROR,
        ), ['id' => $activityid]);

        $learner = $this->getDataGenerator()->create_user();
        $roleid = $DB->get_field('role', 'id', ['shortname' => 'student'], MUST_EXIST);
        $this->getDataGenerator()->enrol_user($learner->id, $course->id, $roleid);
        $this->setUser($learner);

        return [activity_access::require($cmid, 'mod/scaffold:submit')];
    }

    /**
     * Returns problem ID.
     *
     * @param \mod_scaffold\local\activity_scope $scope Scope.
     * @return string
     */
    private function problem_id(\mod_scaffold\local\activity_scope $scope): string {
        return 'artifact:moodle-cm-' . $scope->cm->id . '/block:question-001';
    }

    /**
     * Returns target.
     *
     * @param string $feedbackmode Feedbackmode.
     * @param int|null $maxattempts Maxattempts.
     * @param bool $isgraded Isgraded.
     * @param string $targetid Assessment target ID.
     * @return array
     */
    private static function target(
        string $feedbackmode,
        ?int $maxattempts,
        bool $isgraded,
        string $targetid = 'question-001',
    ): array {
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
                'feedbackMode' => $feedbackmode,
                'isGraded' => $isgraded,
                'showAnswer' => true,
                'points' => 1,
                'maxAttempts' => $maxattempts,
            ],
        ];
    }

    /**
     * Returns quiz group.
     *
     * @param string $reviewtiming Reviewtiming.
     * @param bool $isgraded Isgraded.
     * @return array
     */
    private static function quiz_group(string $reviewtiming, bool $isgraded): array {
        return [
            'schemaVersion' => 2,
            'kind' => 'quiz',
            'groupId' => 'quiz-0000001',
            'targetIds' => ['question-001', 'question-002'],
            'settings' => [
                'allowBacktracking' => false,
                'reviewTiming' => $reviewtiming,
                'reviewDetail' => 'full_review',
                'attemptsPerQuestion' => 2,
                'isGraded' => $isgraded,
                'passingScore' => null,
                'timer' => ['enabled' => false, 'durationSeconds' => 0],
            ],
        ];
    }

    /**
     * Returns learner content.
     *
     * @param int $hintcount Hintcount.
     * @return array
     */
    private static function learner_content(int $hintcount): array {
        return [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => ['mode' => 'page', 'schemaVersion' => 6],
                'content' => [[
                    'type' => 'surface',
                    'content' => [[
                        'type' => 'mcq',
                        'attrs' => ['id' => 'question-001'],
                        'content' => array_fill(0, $hintcount, ['type' => 'assessment_hint']),
                    ]],
                ]],
            ]],
        ];
    }

    /**
     * Returns assessment result.
     *
     * @param bool $correct Correct.
     * @return array
     */
    private static function assessment_result(bool $correct): array {
        return [
            'isCorrect' => $correct,
            'score' => ['scaled' => $correct ? 1 : 0, 'raw' => $correct ? 1 : 0, 'min' => 0, 'max' => 1],
            'feedback' => null,
            'items' => new \stdClass(),
        ];
    }
}
