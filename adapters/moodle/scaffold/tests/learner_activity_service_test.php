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
use mod_scaffold\local\learner_activity_repository;
use mod_scaffold\local\learner_activity_service;


/**
 * Tests the learner-activity service against Moodle authorization and DML.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 *
 * @covers \mod_scaffold\local\learner_activity_service
 * @covers \mod_scaffold\local\learner_activity_repository
 */
final class learner_activity_service_test extends \advanced_testcase {
    public function test_load_and_save_require_view_scope(): void {
        $this->resetAfterTest();

        [$course, $activity] = $this->create_activity();
        $author = $this->getDataGenerator()->create_user();
        $this->enrol_as($author, $course, 'editingteacher');
        $this->setUser($author);
        $editscope = activity_access::require($activity->cmid, 'mod/scaffold:editcontent');
        $service = new learner_activity_service();

        $this->assert_invalid_parameter(static fn(): array => $service->load($editscope));
        $this->assert_invalid_parameter(static fn(): array => $service->save(
            $editscope,
            'moodle-cm-' . $activity->cmid,
            'chklblk00001',
            self::record_json('checklist'),
        ));
    }

    public function test_save_rejects_wrong_artifact_block_and_kind(): void {
        global $DB;

        $this->resetAfterTest();

        [$course, $activity] = $this->create_activity();
        $scope = $this->learner_scope($course, $activity->cmid);
        $service = new learner_activity_service();
        $artifactid = 'moodle-cm-' . $activity->cmid;

        // Distinct failure: stale artifact.
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                'moodle-cm-999',
                'chklblk00001',
                self::record_json('checklist'),
            ),
            'artifactId does not match activity',
        );
        // Distinct failure: unknown kind.
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'chklblk00001',
                self::record_json('custom_quiz'),
            ),
            'Learner activity kind is not supported',
        );
        // Distinct failure: unauthorized block.
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'missblk00001',
                self::record_json('checklist'),
            ),
            'Learner activity blockId is not authorized for this activity',
        );
        // Distinct failure: wrong block kind mismatch.
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'chklblk00001',
                self::record_json('flashcard'),
            ),
            'Learner activity kind does not match the authorized activity',
        );
        // Distinct failure: malformed data / score injection / over-length reflection & keys.
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'rvrfblk00001',
                self::record_json(
                    'reveal_reflect',
                    (object) ['reflection' => 'Attempted score injection', 'revealed' => true, 'score' => 1],
                    true,
                ),
            ),
            'is not allowed',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'chklblk00001',
                self::record_json(
                    'checklist',
                    (object) ['checked' => (object) ['item-1' => true], 'score' => 1],
                    true,
                ),
            ),
            'is not allowed',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'rvrfblk00001',
                self::record_json(
                    'reveal_reflect',
                    (object) ['reflection' => str_repeat('x', 4001), 'revealed' => false],
                    false,
                ),
            ),
            'exceeds maxLength',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'rvrfblk00001',
                self::record_json(
                    'reveal_reflect',
                    (object) ['reflection' => str_repeat('a', 4000) . '😀', 'revealed' => false],
                    false,
                ),
            ),
            'exceeds maxLength',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $service->save(
                $scope,
                $artifactid,
                'chklblk00001',
                self::record_json(
                    'checklist',
                    (object) ['checked' => (object) [(str_repeat('a', 64) . '😀') => true]],
                    false,
                ),
            ),
            'exceeds maxLength',
        );

        // Repository save_record enforces kind/block authorization before per-kind validation and surfaces precise diagnostics.
        $repository = new learner_activity_repository();
        $authorized = learner_activity_service::activity_map($scope->instance);
        $this->assert_invalid_parameter(
            static fn(): array => $repository->save_record(
                (int) $activity->id,
                $scope->actorid,
                $artifactid,
                'chklblk00001',
                ['activityKind' => 'custom_quiz', 'data' => (object) [], 'completed' => false],
                $authorized,
            ),
            'Learner activity kind is not supported',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $repository->save_record(
                (int) $activity->id,
                $scope->actorid,
                $artifactid,
                'missblk00001',
                ['activityKind' => 'reveal_reflect', 'data' => (object) ['score' => 1], 'completed' => false],
                $authorized,
            ),
            'Learner activity blockId is not authorized for this activity',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $repository->save_record(
                (int) $activity->id,
                $scope->actorid,
                $artifactid,
                'chklblk00001',
                ['activityKind' => 'reveal_reflect', 'data' => (object) ['score' => 1], 'completed' => false],
                $authorized,
            ),
            'Learner activity kind does not match the authorized activity',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $repository->save_record(
                (int) $activity->id,
                $scope->actorid,
                $artifactid,
                'rvrfblk00001',
                [
                    'activityKind' => 'reveal_reflect',
                    'data' => (object) ['reflection' => 'Injected', 'revealed' => true, 'score' => 1],
                    'completed' => true,
                ],
                $authorized,
            ),
            'is not allowed',
        );
        $this->assert_invalid_parameter(
            static fn(): array => $repository->save_record(
                (int) $activity->id,
                $scope->actorid,
                $artifactid,
                'rvrfblk00001',
                [
                    'activityKind' => 'reveal_reflect',
                    'data' => (object) ['reflection' => str_repeat('😀', 4001), 'revealed' => false],
                    'completed' => false,
                ],
                $authorized,
            ),
            'exceeds maxLength',
        );
        $this->assertSame(0, $DB->count_records('scaffold_learner_activity'));
    }

    public function test_save_lifecycle_uses_real_dml_and_releases_moodle_lock(): void {
        global $DB;

        $this->resetAfterTest();
        [$course, $activity] = $this->create_activity();
        $scope = $this->learner_scope($course, $activity->cmid);
        $service = new learner_activity_service();
        $artifactid = 'moodle-cm-' . $activity->cmid;
        $empty = $service->load($scope);

        $this->assertSame(1, $empty['snapshotVersion']);
        $this->assertSame($artifactid, $empty['artifactId']);
        $this->assertSame([], get_object_vars($empty['activities']));
        $this->assertSame(0, $DB->count_records('scaffold_learner_activity'));

        $checklist = $service->save(
            $scope,
            $artifactid,
            'chklblk00001',
            self::lossless_record_json(),
        );
        $this->assertMatchesRegularExpression(
            '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000000Z$/',
            $checklist['updatedAt'],
        );
        $this->assertInstanceOf(\stdClass::class, $checklist['data']);
        $this->assertInstanceOf(\stdClass::class, $checklist['data']->checked);
        $this->assertTrue($checklist['data']->checked->{'0'});
        $this->assertFalse($checklist['data']->checked->{'1'});
        $this->assertSame(2, $checklist['data']->total);
        $firstrow = $DB->get_record('scaffold_learner_activity', [
            'scaffoldid' => $activity->id,
            'userid' => $scope->actorid,
        ], '*', MUST_EXIST);

        $flashcard = $service->save(
            $scope,
            $artifactid,
            'flshblk00001',
            self::record_json(
                'flashcard',
                (object) [
                    'currentCardId' => 'card-2',
                    'flipped' => (object) ['0' => true, '1' => false],
                    'mastery' => (object) [],
                    'order' => ['card-1', 'card-2'],
                    'total' => 2,
                ],
                true,
            ),
        );
        $this->assertInstanceOf(\stdClass::class, $flashcard['data']->mastery);
        $this->assertIsArray($flashcard['data']->order);
        $reflect = $service->save(
            $scope,
            $artifactid,
            'rvrfblk00001',
            self::record_json(
                'reveal_reflect',
                (object) [
                    'reflection' => str_repeat('a', 3999) . '😀',
                    'revealed' => true,
                ],
                true,
            ),
        );
        $this->assertSame('reveal_reflect', $reflect['activityKind']);
        $this->assertTrue($reflect['completed']);
        $this->assertTrue($reflect['data']->revealed);
        $this->assertSame(str_repeat('a', 3999) . '😀', $reflect['data']->reflection);
        $loaded = $service->load($scope);
        $this->assertSame(
            ['chklblk00001', 'flshblk00001', 'rvrfblk00001'],
            array_keys(get_object_vars($loaded['activities'])),
        );
        $this->assertEquals(
            $checklist['data'],
            $loaded['activities']->{'chklblk00001'}->data,
        );
        $this->assertSame(
            $flashcard['updatedAt'],
            $loaded['activities']->{'flshblk00001'}->updatedAt,
        );
        $this->assertSame(1, $DB->count_records('scaffold_learner_activity', [
            'scaffoldid' => $activity->id,
            'userid' => $scope->actorid,
        ]));

        $updated = $service->save(
            $scope,
            $artifactid,
            'chklblk00001',
            self::record_json('checklist', (object) ['checked' => (object) ['item-1' => true], 'total' => 2], true),
        );
        $updatedrow = $DB->get_record('scaffold_learner_activity', [
            'id' => $firstrow->id,
        ], '*', MUST_EXIST);
        $this->assertTrue($updated['completed']);
        $this->assertSame((int) $firstrow->timecreated, (int) $updatedrow->timecreated);
        $this->assertGreaterThan((int) $firstrow->timemodified, (int) $updatedrow->timemodified);

        $dbman = $DB->get_manager();
        $table = new \xmldb_table('scaffold_learner_activity');
        $this->assertTrue($dbman->index_exists(
            $table,
            new \xmldb_index('scaffolduser', XMLDB_INDEX_UNIQUE, ['scaffoldid', 'userid']),
        ));
        $factory = \core\lock\lock_config::get_lock_factory('mod_scaffold_learner_activity');
        $lock = $factory->get_lock(
            'activity:' . $activity->id . ':learner:' . $scope->actorid,
            0,
        );
        $this->assertNotFalse($lock);
        $lock->release();
    }

    public function test_user_and_activity_rows_are_isolated(): void {
        global $DB;

        $this->resetAfterTest();
        [$firstcourse, $firstactivity] = $this->create_activity();
        [$secondcourse, $secondactivity] = $this->create_activity();
        $firstuser = $this->getDataGenerator()->create_user();
        $seconduser = $this->getDataGenerator()->create_user();
        $firstscope = $this->learner_scope($firstcourse, $firstactivity->cmid, $firstuser);
        $service = new learner_activity_service();
        $service->save(
            $firstscope,
            'moodle-cm-' . $firstactivity->cmid,
            'chklblk00001',
            self::record_json('checklist'),
        );

        $secondscope = $this->learner_scope($firstcourse, $firstactivity->cmid, $seconduser);
        $this->assertSame([], get_object_vars($service->load($secondscope)['activities']));
        $service->save(
            $secondscope,
            'moodle-cm-' . $firstactivity->cmid,
            'chklblk00001',
            self::record_json('checklist'),
        );

        $otheractivityscope = $this->learner_scope($secondcourse, $secondactivity->cmid, $firstuser);
        $otherempty = $service->load($otheractivityscope);
        $this->assertSame('moodle-cm-' . $secondactivity->cmid, $otherempty['artifactId']);
        $this->assertSame([], get_object_vars($otherempty['activities']));
        $service->save(
            $otheractivityscope,
            'moodle-cm-' . $secondactivity->cmid,
            'flshblk00001',
            self::record_json('flashcard'),
        );

        $this->assertSame(3, $DB->count_records('scaffold_learner_activity'));
        $this->assertSame(2, $DB->count_records('scaffold_learner_activity', [
            'scaffoldid' => $firstactivity->id,
        ]));
        $this->assertSame(1, $DB->count_records('scaffold_learner_activity', [
            'scaffoldid' => $secondactivity->id,
        ]));
    }

    public function test_invalid_stored_snapshots_reject_load_and_save_without_rewrite(): void {
        global $DB;

        $this->resetAfterTest(true);
        $this->preventResetByRollback();
        [$course, $activity] = $this->create_activity();
        $scope = $this->learner_scope($course, $activity->cmid);
        $service = new learner_activity_service();
        $artifactid = 'moodle-cm-' . $activity->cmid;
        $service->save(
            $scope,
            $artifactid,
            'chklblk00001',
            self::record_json('checklist'),
        );
        $rowid = $DB->get_field('scaffold_learner_activity', 'id', [
            'scaffoldid' => $activity->id,
            'userid' => $scope->actorid,
        ], MUST_EXIST);
        $cases = [
            '{bad json',
            '[]',
            json_encode([
                'snapshotVersion' => 2,
                'artifactId' => $artifactid,
                'activities' => (object) [],
            ], JSON_THROW_ON_ERROR),
            json_encode([
                'snapshotVersion' => 1,
                'artifactId' => 'moodle-cm-999',
                'activities' => (object) [],
            ], JSON_THROW_ON_ERROR),
        ];
        foreach ($cases as $snapshotjson) {
            $DB->set_field('scaffold_learner_activity', 'snapshotjson', $snapshotjson, ['id' => $rowid]);
            $this->assert_invalid_parameter(static fn(): array => $service->load($scope));
            $this->assert_invalid_parameter(static fn(): array => $service->save(
                $scope,
                $artifactid,
                'chklblk00001',
                self::record_json('checklist'),
            ));
            $this->assertSame(
                $snapshotjson,
                $DB->get_field('scaffold_learner_activity', 'snapshotjson', ['id' => $rowid]),
            );
        }

        // Stored malformed per-kind records surface precise diagnostics instead of union anyOf masking.
        $preciseinvalidcases = [
            [
                json_encode([
                    'snapshotVersion' => 1,
                    'artifactId' => $artifactid,
                    'activities' => (object) [
                        'rvrfblk00001' => (object) [
                            'activityKind' => 'reveal_reflect',
                            'data' => (object) ['reflection' => 'ok', 'revealed' => true, 'score' => 1],
                            'completed' => true,
                            'updatedAt' => null,
                        ],
                    ],
                ], JSON_THROW_ON_ERROR),
                'learnerActivitySnapshot.activities.rvrfblk00001.data.score is not allowed',
            ],
            [
                json_encode([
                    'snapshotVersion' => 1,
                    'artifactId' => $artifactid,
                    'activities' => (object) [
                        'rvrfblk00001' => (object) [
                            'activityKind' => 'reveal_reflect',
                            'data' => (object) ['reflection' => str_repeat('a', 4000) . '😀', 'revealed' => false],
                            'completed' => false,
                            'updatedAt' => null,
                        ],
                    ],
                ], JSON_THROW_ON_ERROR),
                'learnerActivitySnapshot.activities.rvrfblk00001.data.reflection exceeds maxLength',
            ],
        ];
        foreach ($preciseinvalidcases as [$snapshotjson, $expectedsubstring]) {
            $DB->set_field('scaffold_learner_activity', 'snapshotjson', $snapshotjson, ['id' => $rowid]);
            $this->assert_invalid_parameter(static fn(): array => $service->load($scope), $expectedsubstring);
            $this->assert_invalid_parameter(
                static fn(): array => $service->save(
                    $scope,
                    $artifactid,
                    'chklblk00001',
                    self::record_json('checklist'),
                ),
                $expectedsubstring,
            );
            $this->assertSame(
                $snapshotjson,
                $DB->get_field('scaffold_learner_activity', 'snapshotjson', ['id' => $rowid]),
            );
        }

        $factory = \core\lock\lock_config::get_lock_factory('mod_scaffold_learner_activity');
        $lock = $factory->get_lock(
            'activity:' . $activity->id . ':learner:' . $scope->actorid,
            0,
        );
        $this->assertNotFalse($lock);
        $lock->release();
    }

    public function test_activity_map_rejects_blank_and_conflicting_stored_ids(): void {
        global $DB;

        $this->resetAfterTest();
        [$course, $activity] = $this->create_activity();
        $learner = $this->getDataGenerator()->create_user();
        $this->enrol_as($learner, $course, 'student');
        $this->setUser($learner);
        $cases = [
            [
                'type' => 'doc',
                'content' => [['type' => 'checklist', 'attrs' => ['id' => '   ']]],
            ],
            [
                'type' => 'doc',
                'content' => [
                    ['type' => 'checklist', 'attrs' => ['id' => 'sharedblk001']],
                    ['type' => 'flashcard', 'attrs' => ['id' => 'sharedblk001']],
                ],
            ],
        ];

        foreach ($cases as $content) {
            $DB->set_field(
                'scaffold',
                'learnercontentjson',
                json_encode(self::publication($activity->cmid, $content), JSON_THROW_ON_ERROR),
                ['id' => $activity->id],
            );
            $scope = activity_access::require($activity->cmid, 'mod/scaffold:view');
            $this->assert_invalid_parameter(
                static fn(): array => (new learner_activity_service())->load($scope),
            );
        }
        $this->assertSame(0, $DB->count_records('scaffold_learner_activity'));
    }

    public function test_load_omits_orphan_records_without_deleting_persisted_state(): void {
        global $DB;

        $this->resetAfterTest();
        [$course, $activity] = $this->create_activity();
        $scope = $this->learner_scope($course, $activity->cmid);
        $service = new learner_activity_service();
        $artifactid = 'moodle-cm-' . $activity->cmid;
        $service->save($scope, $artifactid, 'chklblk00001', self::record_json('checklist'));
        $service->save($scope, $artifactid, 'flshblk00001', self::record_json('flashcard'));

        $DB->set_field(
            'scaffold',
            'learnercontentjson',
            json_encode(
                self::publication($activity->cmid, self::learner_content(false)),
                JSON_THROW_ON_ERROR,
            ),
            ['id' => $activity->id],
        );
        $scope = activity_access::require($activity->cmid, 'mod/scaffold:view');
        $active = $service->load($scope);
        $persisted = (new learner_activity_repository())->load_or_empty(
            $activity->id,
            $scope->actorid,
            $artifactid,
        );

        $this->assertSame(['chklblk00001'], array_keys(get_object_vars($active['activities'])));
        $this->assertSame(
            ['chklblk00001', 'flshblk00001'],
            array_keys(get_object_vars($persisted['activities'])),
        );
    }

    public function test_save_does_not_touch_assessment_grading_or_completion(): void {
        global $DB;

        $this->resetAfterTest();
        [$course, $activity] = $this->create_activity();
        $scope = $this->learner_scope($course, $activity->cmid);
        $assessmentbefore = $DB->count_records('scaffold_assessment_state', ['scaffoldid' => $activity->id]);
        $publicationsbefore = $DB->count_records('scaffold_grade_publications', [
            'scaffoldid' => $activity->id,
        ]);
        $gradesbefore = $DB->get_records('grade_items', [
            'itemmodule' => 'scaffold',
            'iteminstance' => $activity->id,
        ]);
        $completionbefore = $DB->count_records('course_modules_completion', [
            'coursemoduleid' => $activity->cmid,
            'userid' => $scope->actorid,
        ]);

        (new learner_activity_service())->save(
            $scope,
            'moodle-cm-' . $activity->cmid,
            'chklblk00001',
            self::record_json('checklist'),
        );
        (new learner_activity_service())->save(
            $scope,
            'moodle-cm-' . $activity->cmid,
            'rvrfblk00001',
            self::record_json(
                'reveal_reflect',
                (object) ['reflection' => 'Ungraded reflection', 'revealed' => true],
                true,
            ),
        );

        $this->assertSame(
            $assessmentbefore,
            $DB->count_records('scaffold_assessment_state', ['scaffoldid' => $activity->id]),
        );
        $this->assertEquals(
            $gradesbefore,
            $DB->get_records('grade_items', [
                'itemmodule' => 'scaffold',
                'iteminstance' => $activity->id,
            ]),
        );
        $this->assertSame(
            $publicationsbefore,
            $DB->count_records('scaffold_grade_publications', [
                'scaffoldid' => $activity->id,
            ]),
        );
        $this->assertSame(
            $completionbefore,
            $DB->count_records('course_modules_completion', [
                'coursemoduleid' => $activity->cmid,
                'userid' => $scope->actorid,
            ]),
        );
    }

    /**
     * Tests that learner activity traversal authorizes checklist and flashcard blocks inside active and inactive Layers.
     */
    public function test_activity_map_and_save_authorize_blocks_nested_inside_inactive_layers(): void {
        global $DB;

        $this->resetAfterTest();
        [$course, $activity] = $this->create_activity();
        $v5layeredcontent = [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => [
                    'mode' => 'slideshow',
                    'schemaVersion' => 6,
                ],
                'content' => [[
                    'type' => 'surface',
                    'attrs' => ['id' => 'v5surface001', 'variant' => 'slide-two-columns'],
                    'content' => [[
                        'type' => 'region',
                        'attrs' => ['id' => 'v5regionpr01', 'role' => 'primary'],
                        'content' => [
                            [
                                'type' => 'layer',
                                'attrs' => ['id' => 'v5layeract01'],
                                'content' => [[
                                    'type' => 'checklist',
                                    'attrs' => ['id' => 'v5chkact0001'],
                                ]],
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
                                                'type' => 'flashcard',
                                                'attrs' => ['id' => 'v5flshid0001'],
                                            ]],
                                        ]],
                                    ]],
                                ]],
                            ],
                        ],
                    ]],
                ]],
            ]],
        ];
        $DB->set_field(
            'scaffold',
            'learnercontentjson',
            json_encode(self::publication($activity->cmid, $v5layeredcontent), JSON_THROW_ON_ERROR),
            ['id' => $activity->id],
        );
        $scope = $this->learner_scope($course, $activity->cmid);
        $artifactid = 'moodle-cm-' . $activity->cmid;

        $this->assertSame(
            [
                'v5chkact0001' => 'checklist',
                'v5flshid0001' => 'flashcard',
            ],
            learner_activity_service::activity_map($scope->instance),
        );

        $saved = (new learner_activity_service())->save(
            $scope,
            $artifactid,
            'v5flshid0001',
            self::record_json('flashcard', (object) ['mastery' => (object) ['card-1' => 'gotIt']], true),
        );
        $this->assertSame('flashcard', $saved['activityKind']);
        $this->assertTrue($saved['completed']);
    }

    /**
     * Creates activity.
     *
     * @return array
     */
    private function create_activity(): array {
        global $CFG, $DB;

        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/mod/scaffold/lib.php');

        $course = $this->getDataGenerator()->create_course();
        $activityid = scaffold_add_instance((object) [
            'course' => $course->id,
            'name' => 'Learner activity service test',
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
        $DB->set_field(
            'scaffold',
            'learnercontentjson',
            json_encode(self::publication($cmid, self::learner_content(true)), JSON_THROW_ON_ERROR),
            ['id' => $activityid],
        );

        $activity = $DB->get_record('scaffold', ['id' => $activityid], '*', MUST_EXIST);
        $activity->cmid = $cmid;
        return [$course, $activity];
    }

    /**
     * Returns learner scope.
     *
     * @param \stdClass $course Moodle course record.
     * @param int $cmid Course module ID.
     * @param \stdClass|null $learner Learner.
     * @return \mod_scaffold\local\activity_scope
     */
    private function learner_scope(
        \stdClass $course,
        int $cmid,
        ?\stdClass $learner = null,
    ): \mod_scaffold\local\activity_scope {
        $learner ??= $this->getDataGenerator()->create_user();
        $this->enrol_as($learner, $course, 'student');
        $this->setUser($learner);
        return activity_access::require($cmid, 'mod/scaffold:view');
    }

    /**
     * Returns enrol as.
     *
     * @param \stdClass $user User.
     * @param \stdClass $course Moodle course record.
     * @param string $roleshortname Roleshortname.
     */
    private function enrol_as(\stdClass $user, \stdClass $course, string $roleshortname): void {
        global $DB;

        $roleid = $DB->get_field('role', 'id', ['shortname' => $roleshortname], MUST_EXIST);
        $this->getDataGenerator()->enrol_user($user->id, $course->id, $roleid);
    }

    /**
     * Asserts invalid parameter.
     *
     * @param callable $operation Operation.
     * @param string|null $expectedsubstring Expected debuginfo diagnostic substring.
     */
    private function assert_invalid_parameter(callable $operation, ?string $expectedsubstring = null): void {
        try {
            $operation();
            $this->fail('Expected invalid_parameter_exception');
        } catch (\invalid_parameter_exception $exception) {
            if ($expectedsubstring !== null) {
                $diagnostic = $exception->debuginfo;
                $this->assertIsString($diagnostic);
                $this->assertStringNotContainsString(
                    ' does not match any allowed schema',
                    $diagnostic,
                );
                $this->assertStringContainsString($expectedsubstring, $diagnostic);
            } else {
                $this->addToAssertionCount(1);
            }
        }
    }

    /**
     * Records json.
     *
     * @param string $kind Kind.
     * @param mixed $data Data.
     * @param bool $completed Completed.
     * @return string
     */
    private static function record_json(
        string $kind,
        mixed $data = null,
        bool $completed = false,
    ): string {
        $defaultdata = match ($kind) {
            'checklist' => (object) ['checked' => (object) [], 'total' => 1],
            'flashcard' => (object) ['currentCardId' => null, 'flipped' => (object) [], 'mastery' => (object) []],
            'reveal_reflect' => (object) ['reflection' => '', 'revealed' => false],
            default => (object) [],
        };
        return json_encode([
            'activityKind' => $kind,
            'data' => $data ?? $defaultdata,
            'completed' => $completed,
        ], JSON_THROW_ON_ERROR);
    }

    /**
     * Returns lossless record json.
     *
     * @return string
     */
    private static function lossless_record_json(): string {
        return '{"activityKind":"checklist","data":{'
            . '"checked":{"0":true,"1":false},"total":2},'
            . '"completed":false}';
    }

    /**
     * Returns learner content.
     *
     * @param bool $withflashcard Withflashcard.
     * @return array
     */
    private static function learner_content(bool $withflashcard): array {
        $content = [[
            'type' => 'checklist',
            'attrs' => ['id' => 'chklblk00001'],
        ]];
        if ($withflashcard) {
            $content[] = [
                'type' => 'flashcard',
                'attrs' => ['id' => 'flshblk00001'],
            ];
            $content[] = [
                'type' => 'reveal_reflect',
                'attrs' => ['id' => 'rvrfblk00001'],
            ];
        }

        return [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => ['mode' => 'page'],
                'content' => [[
                    'type' => 'surface',
                    'content' => $content,
                ]],
            ]],
        ];
    }

    /**
     * Wraps learner content in an active publication envelope.
     *
     * @param int $cmid Course module ID.
     * @param array $content Learner content.
     * @return array
     */
    private static function publication(int $cmid, array $content): array {
        return [
            'publicationVersion' => 2,
            'sourceArtifactRevision' => 'published-revision',
            'publishedAt' => '2026-08-09T10:00:00Z',
            'artifact' => [
                'id' => 'moodle-cm-' . $cmid,
                'title' => 'Learner activity fixture',
                'mode' => 'page',
            ],
            'learnerContent' => $content,
        ];
    }
}
