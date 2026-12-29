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

use mod_scaffold\completion\custom_completion;
use mod_scaffold\local\activity_access;
use mod_scaffold\local\assessment_service;
use mod_scaffold\local\content_service;
use mod_scaffold\local\learner_activity_service;
use mod_scaffold\local\media_service;

/**
 * Tests RIZ-627 A3 page-activity (Flashcards + MCQ) lifecycle in Moodle.
 *
 * Covers authoring save/reopen/publish, learner payload answer-key withholding,
 * independent server-side grading, Flashcards persistence/resume, completion,
 * cross-learner isolation, missing media, and persistence failure.
 *
 * @package    mod_scaffold
 * @copyright  2026 Rizvan Ali
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 *
 * @covers \mod_scaffold\local\content_service
 * @covers \mod_scaffold\local\learner_activity_service
 * @covers \mod_scaffold\local\assessment_service
 * @covers \mod_scaffold\completion\custom_completion
 * @covers \mod_scaffold\local\media_service
 */
final class page_activity_lifecycle_test extends \advanced_testcase {
    /** @var string Stable surface node ID matching the RIZ-625 activity fixture. */
    private const SURFACE_ID = 'actvsurf0001';
    /** @var string Stable Flashcards block ID matching the RIZ-625 activity fixture. */
    private const FLASHCARD_ID = 'actvflsh0001';
    /** @var string Stable MCQ block ID matching the RIZ-625 activity fixture. */
    private const MCQ_ID = 'actvmcqb0001';
    /** @var string Stable correct MCQ option ID. */
    private const CORRECT_OPTION_ID = 'actvopt00001';
    /** @var string Stable incorrect MCQ option ID. */
    private const WRONG_OPTION_ID = 'actvopt00002';
    /** @var string Secret authored feedback string that must never leak to learners. */
    private const SECRET_FEEDBACK = 'SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK';

    public function test_publish_reopen_grade_complete_resume_and_isolate_learners(): void {
        global $DB;

        $this->resetAfterTest(true);

        [$course, $activity, $cm] = $this->create_tracked_activity('Activity fixture');
        $artifactid = 'moodle-cm-' . $activity->cmid;

        $teacher = $this->getDataGenerator()->create_user();
        $learnera = $this->getDataGenerator()->create_user();
        $learnerb = $this->getDataGenerator()->create_user();
        $this->enrol_as($teacher, $course, 'editingteacher');
        $this->enrol_as($learnera, $course, 'student');
        $this->enrol_as($learnerb, $course, 'student');

        $contentservice = new content_service();
        $activityservice = new learner_activity_service();
        $assessmentservice = new assessment_service();

        // Author saves and publishes the Flashcards + MCQ page-activity fixture.
        $this->setUser($teacher);
        $authorscope = activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent');
        $saved = $contentservice->save(
            $authorscope,
            json_encode(self::canonical_artifact($artifactid), JSON_THROW_ON_ERROR),
        );
        $published = $contentservice->publish(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            $saved['artifactRevision'],
            json_encode([
                'id' => $artifactid,
                'title' => 'Activity fixture',
                'mode' => 'page',
            ], JSON_THROW_ON_ERROR),
            json_encode(self::learner_content(), JSON_THROW_ON_ERROR),
            json_encode(self::assessment_targets(), JSON_THROW_ON_ERROR),
            '[]',
        );
        $this->assertSame($saved['artifactRevision'], $published['status']['publishedArtifactRevision']);
        $this->assertSame(content_service::GRADE_ITEM_PUBLICATION_PUBLISHED, $published['gradeItemPublication']);
        $gradeitem = $this->grade_item($activity);
        $this->assertInstanceOf(\grade_item::class, $gradeitem);

        // Authoring reopens the published page-activity cleanly.
        $reopenedauthor = $contentservice->payload(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            'authoring',
        );
        $reopenedartifact = json_decode($reopenedauthor['artifactJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(
            'page-activity',
            $reopenedartifact['content']['content'][0]['content'][0]['attrs']['variant'],
        );

        // Learner A opens the published activity: no canonical artifact or answer keys leak.
        $this->setUser($learnera);
        $scopea = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $payloada = $contentservice->payload($scopea, 'learner');
        $this->assertSame('null', $payloada['artifactJson']);
        $this->assertStringNotContainsString('correctOptionId', $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString(self::SECRET_FEEDBACK, $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('correctOptionId', $payloada['assessmentSnapshotJson']);
        $this->assertStringNotContainsString(self::SECRET_FEEDBACK, $payloada['assessmentSnapshotJson']);

        $completiona = new custom_completion($cm, (int) $learnera->id);
        $completionb = new custom_completion($cm, (int) $learnerb->id);
        $this->assertSame(COMPLETION_INCOMPLETE, $completiona->get_state('completionactivitystatus'));
        $this->assertSame(COMPLETION_INCOMPLETE, $completionb->get_state('completionactivitystatus'));

        // Learner A completes Flashcards; Moodle completion remains incomplete until assessment submission.
        $flashcardrecorda = $activityservice->save(
            $scopea,
            $artifactid,
            self::FLASHCARD_ID,
            json_encode([
                'activityKind' => 'flashcard',
                'data' => [
                    'currentCardId' => 'actvcrd00003',
                    'flipped' => [
                        'actvcrd00001' => true,
                        'actvcrd00002' => true,
                        'actvcrd00003' => true,
                    ],
                    'mastery' => [
                        'actvcrd00001' => 'gotIt',
                        'actvcrd00002' => 'gotIt',
                        'actvcrd00003' => 'gotIt',
                    ],
                    'total' => 3,
                ],
                'completed' => true,
            ], JSON_THROW_ON_ERROR),
        );
        $this->assertTrue($flashcardrecorda['completed']);
        $this->assertSame(COMPLETION_INCOMPLETE, $completiona->get_state('completionactivitystatus'));

        // Learner A submits the correct MCQ answer server-side; real gradebook and completion services update.
        $submitscopea = activity_access::require((int) $activity->cmid, 'mod/scaffold:submit');
        $submita = $assessmentservice->submit(
            $submitscopea,
            sprintf('artifact:%s/block:%s', $artifactid, self::MCQ_ID),
            self::MCQ_ID,
            'single-select',
            ['kind' => 'single-select', 'optionId' => self::CORRECT_OPTION_ID],
            0,
        );
        $this->assertTrue($submita['outcome']->problem->submitted);
        $this->assertTrue($submita['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame(1.0, (float) $submita['outcome']->problem->submissionResult->score->scaled);
        $this->assertNull($submita['outcome']->problem->submissionResult->feedback);
        $this->assertSame('published', $submita['gradePublication']->status);
        $serializedsubmita = json_encode($submita, JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('correctOptionId', $serializedsubmita);
        $this->assertStringNotContainsString(self::SECRET_FEEDBACK, $serializedsubmita);
        $this->assertSame(COMPLETION_COMPLETE, $completiona->get_state('completionactivitystatus'));
        $this->assertSame(COMPLETION_INCOMPLETE, $completionb->get_state('completionactivitystatus'));
        $this->assertSame(
            COMPLETION_COMPLETE,
            (int) $DB->get_field(
                'course_modules_completion',
                'completionstate',
                ['coursemoduleid' => $cm->id, 'userid' => $learnera->id],
                MUST_EXIST,
            ),
        );
        $this->assertFalse($DB->record_exists('course_modules_completion', [
            'coursemoduleid' => $cm->id,
            'userid' => $learnerb->id,
            'completionstate' => COMPLETION_COMPLETE,
        ]));
        $gradea = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnera->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradea);
        $this->assertEqualsWithDelta(100.0, (float) $gradea->rawgrade, 0.00001);
        $this->assertFalse(\grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnerb->id]));

        // Reopen Learner A payload: both Flashcards completion and MCQ score resume without leaking feedback.
        $resumeda = $contentservice->payload(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:view'),
            'learner',
        );
        $this->assertStringNotContainsString('correctOptionId', $resumeda['assessmentSnapshotJson']);
        $this->assertStringNotContainsString(self::SECRET_FEEDBACK, $resumeda['assessmentSnapshotJson']);
        $resumedactivitya = json_decode($resumeda['learnerActivitySnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $resumedassessmenta = json_decode($resumeda['assessmentSnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertTrue($resumedactivitya['activities'][self::FLASHCARD_ID]['completed']);
        $this->assertTrue($resumedassessmenta['problems'][self::MCQ_ID]['submissionResult']['isCorrect']);
        $this->assertNull($resumedassessmenta['problems'][self::MCQ_ID]['submissionResult']['feedback']);

        // Cross-learner isolation: Learner B starts clean and grades independently.
        $this->setUser($learnerb);
        $scopeb = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $payloadb = $contentservice->payload($scopeb, 'learner');
        $activityb = json_decode($payloadb['learnerActivitySnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $assessmentb = json_decode($payloadb['assessmentSnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame([], $activityb['activities']);
        $this->assertSame([], $assessmentb['problems']);

        $submitscopeb = activity_access::require((int) $activity->cmid, 'mod/scaffold:submit');
        $submitb = $assessmentservice->submit(
            $submitscopeb,
            sprintf('artifact:%s/block:%s', $artifactid, self::MCQ_ID),
            self::MCQ_ID,
            'single-select',
            ['kind' => 'single-select', 'optionId' => self::WRONG_OPTION_ID],
            0,
        );
        $this->assertTrue($submitb['outcome']->problem->submitted);
        $this->assertFalse($submitb['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame(0.0, (float) $submitb['outcome']->problem->submissionResult->score->scaled);
        $this->assertNull($submitb['outcome']->problem->submissionResult->feedback);
        $this->assertSame('published', $submitb['gradePublication']->status);
        $serializedsubmitb = json_encode($submitb, JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('correctOptionId', $serializedsubmitb);
        $this->assertStringNotContainsString(self::SECRET_FEEDBACK, $serializedsubmitb);
        $gradeb = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnerb->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradeb);
        $this->assertEqualsWithDelta(0.0, (float) $gradeb->rawgrade, 0.00001);
        // Submitting all standalone targets completes activitystatus under Moodle's host rule even on a 0 score.
        $this->assertSame(COMPLETION_COMPLETE, $completionb->get_state('completionactivitystatus'));
        $this->assertSame(
            COMPLETION_COMPLETE,
            (int) $DB->get_field(
                'course_modules_completion',
                'completionstate',
                ['coursemoduleid' => $cm->id, 'userid' => $learnerb->id],
                MUST_EXIST,
            ),
        );
        $gradeaafter = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnera->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradeaafter);
        $this->assertEqualsWithDelta(100.0, (float) $gradeaafter->rawgrade, 0.00001);
        $this->assertSame(2, $DB->count_records('scaffold_assessment_state', ['scaffoldid' => $activity->id]));
        $this->assertSame(1, $DB->count_records('scaffold_learner_activity', ['scaffoldid' => $activity->id]));
        $this->assertSame(2, $DB->count_records('scaffold_grade_publications', [
            'scaffoldid' => $activity->id,
            'status' => 'published',
        ]));
    }

    public function test_multi_copy_isolates_two_copies_and_two_learners(): void {
        global $DB;

        $this->resetAfterTest(true);

        [$course, $activity, $cm] = $this->create_tracked_activity('Multi-copy activity fixture');
        $artifactid = 'moodle-cm-' . $activity->cmid;

        $teacher = $this->getDataGenerator()->create_user();
        $learnera = $this->getDataGenerator()->create_user();
        $learnerb = $this->getDataGenerator()->create_user();
        $this->enrol_as($teacher, $course, 'editingteacher');
        $this->enrol_as($learnera, $course, 'student');
        $this->enrol_as($learnerb, $course, 'student');

        $contentservice = new content_service();
        $activityservice = new learner_activity_service();
        $assessmentservice = new assessment_service();

        $flashcard1 = 'mcpyflsh0001';
        $flashcard2 = 'mcpyflsh0002';
        $card1 = 'mcpycrd10001';
        $card2 = 'mcpycrd20001';
        $mcq1 = 'mcpymcqb0001';
        $mcq2 = 'mcpymcqb0002';
        $opt1right = 'mcpyopt10001';
        $opt1wrong = 'mcpyopt10002';
        $opt2right = 'mcpyopt20001';
        $opt2wrong = 'mcpyopt20002';

        $secretfeedback1 = self::SECRET_FEEDBACK . '_COPY_1';
        $secretfeedback2 = self::SECRET_FEEDBACK . '_COPY_2';

        $mcqsettings = [
            'feedbackMode' => 'on_submit',
            'isGraded' => true,
            'showAnswer' => false,
            'points' => 1,
            'maxAttempts' => 2,
        ];
        $learnercontent = [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => [
                    'id' => 'mcpydoc00001',
                    'schemaVersion' => 6,
                    'mode' => 'page',
                    'surfaceSize' => 'fluid',
                    'overflowMode' => 'grow',
                ],
                'content' => [[
                    'type' => 'surface',
                    'attrs' => ['id' => 'mcpysurf0001', 'variant' => 'page-activity'],
                    'content' => [
                        [
                            'type' => 'flashcard',
                            'attrs' => ['id' => $flashcard1, 'data' => ['type' => 'flashcard', 'shuffle' => false]],
                            'content' => [
                                self::flashcard_card($card1, 'mcpyfrt10001', 'mcpybck10001', 'Copy 1 front', 'Copy 1 back'),
                            ],
                        ],
                        ['type' => 'mcq', 'attrs' => ['id' => $mcq1, 'settings' => $mcqsettings], 'content' => []],
                        [
                            'type' => 'flashcard',
                            'attrs' => ['id' => $flashcard2, 'data' => ['type' => 'flashcard', 'shuffle' => false]],
                            'content' => [
                                self::flashcard_card($card2, 'mcpyfrt20001', 'mcpybck20001', 'Copy 2 front', 'Copy 2 back'),
                            ],
                        ],
                        ['type' => 'mcq', 'attrs' => ['id' => $mcq2, 'settings' => $mcqsettings], 'content' => []],
                    ],
                ]],
            ]],
        ];

        $canonicalcontent = $learnercontent;
        $canonicalcontent['content'][0]['content'][0]['content'][1]['attrs']['assessment'] = [
            'correctOptionId' => $opt1right,
            'feedbackByOptionId' => [
                $opt1right => self::rich_feedback($secretfeedback1 . '_OPTION'),
            ],
            'summaryFeedback' => self::rich_feedback($secretfeedback1),
        ];
        $canonicalcontent['content'][0]['content'][0]['content'][3]['attrs']['assessment'] = [
            'correctOptionId' => $opt2right,
            'feedbackByOptionId' => [
                $opt2right => self::rich_feedback($secretfeedback2 . '_OPTION'),
            ],
            'summaryFeedback' => self::rich_feedback($secretfeedback2),
        ];

        $targets = [
            [
                'schemaVersion' => 2,
                'targetId' => $mcq1,
                'blockId' => $mcq1,
                'blockType' => 'mcq',
                'interaction' => ['kind' => 'single-select', 'options' => [['id' => $opt1right], ['id' => $opt1wrong]]],
                'assessment' => [
                    'kind' => 'single-select',
                    'correctOptionId' => $opt1right,
                    'feedbackByOptionId' => [
                        $opt1right => self::rich_feedback($secretfeedback1 . '_OPTION'),
                    ],
                    'summaryFeedback' => self::rich_feedback($secretfeedback1),
                ],
                'settings' => $mcqsettings,
            ],
            [
                'schemaVersion' => 2,
                'targetId' => $mcq2,
                'blockId' => $mcq2,
                'blockType' => 'mcq',
                'interaction' => ['kind' => 'single-select', 'options' => [['id' => $opt2right], ['id' => $opt2wrong]]],
                'assessment' => [
                    'kind' => 'single-select',
                    'correctOptionId' => $opt2right,
                    'feedbackByOptionId' => [
                        $opt2right => self::rich_feedback($secretfeedback2 . '_OPTION'),
                    ],
                    'summaryFeedback' => self::rich_feedback($secretfeedback2),
                ],
                'settings' => $mcqsettings,
            ],
        ];

        $this->setUser($teacher);
        $saved = $contentservice->save(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            json_encode([
                'id' => $artifactid,
                'title' => 'Multi-copy activity',
                'mode' => 'page',
                'content' => $canonicalcontent,
            ], JSON_THROW_ON_ERROR),
        );
        $published = $contentservice->publish(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            $saved['artifactRevision'],
            json_encode(['id' => $artifactid, 'title' => 'Multi-copy activity', 'mode' => 'page'], JSON_THROW_ON_ERROR),
            json_encode($learnercontent, JSON_THROW_ON_ERROR),
            json_encode($targets, JSON_THROW_ON_ERROR),
            '[]',
        );
        $this->assertSame(content_service::GRADE_ITEM_PUBLICATION_PUBLISHED, $published['gradeItemPublication']);
        $gradeitem = $this->grade_item($activity);
        $this->assertInstanceOf(\grade_item::class, $gradeitem);

        // Authoring payload retains canonical private keys and both distinct secrets.
        $authorpayload = $contentservice->payload(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            'authoring',
        );
        $this->assertStringContainsString('correctOptionId', $authorpayload['artifactJson']);
        $this->assertStringContainsString($secretfeedback1, $authorpayload['artifactJson']);
        $this->assertStringContainsString($secretfeedback2, $authorpayload['artifactJson']);

        $completiona = new custom_completion($cm, (int) $learnera->id);
        $completionb = new custom_completion($cm, (int) $learnerb->id);
        $this->assertSame(COMPLETION_INCOMPLETE, $completiona->get_state('completionactivitystatus'));
        $this->assertSame(COMPLETION_INCOMPLETE, $completionb->get_state('completionactivitystatus'));

        // Learner A opens published payload: canonical artifact, answer keys, and both secrets are withheld.
        $this->setUser($learnera);
        $scopea = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $payloada = $contentservice->payload($scopea, 'learner');
        $this->assertSame('null', $payloada['artifactJson']);
        $this->assertStringContainsString($flashcard1, $payloada['learnerPublicationJson']);
        $this->assertStringContainsString($flashcard2, $payloada['learnerPublicationJson']);
        $this->assertStringContainsString($mcq1, $payloada['learnerPublicationJson']);
        $this->assertStringContainsString($mcq2, $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('correctOptionId', $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('feedbackByOptionId', $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('summaryFeedback', $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback1, $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback2, $payloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('correctOptionId', $payloada['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback1, $payloada['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback2, $payloada['assessmentSnapshotJson']);

        // Learner A: Copy 1 Flashcards complete, Copy 2 Flashcards in-progress; MCQ 1 right, MCQ 2 wrong.
        $submita = activity_access::require((int) $activity->cmid, 'mod/scaffold:submit');
        $activityservice->save(
            $scopea,
            $artifactid,
            $flashcard1,
            json_encode([
                'activityKind' => 'flashcard',
                'data' => [
                    'currentCardId' => $card1,
                    'flipped' => [$card1 => true],
                    'mastery' => [$card1 => 'gotIt'],
                    'total' => 1,
                ],
                'completed' => true,
            ], JSON_THROW_ON_ERROR),
        );
        $activityservice->save(
            $scopea,
            $artifactid,
            $flashcard2,
            json_encode([
                'activityKind' => 'flashcard',
                'data' => [
                    'currentCardId' => $card2,
                    'flipped' => [$card2 => true],
                    'mastery' => (object) [],
                    'total' => 1,
                ],
                'completed' => false,
            ], JSON_THROW_ON_ERROR),
        );
        $resa1 = $assessmentservice->submit(
            $submita,
            sprintf('artifact:%s/block:%s', $artifactid, $mcq1),
            $mcq1,
            'single-select',
            ['kind' => 'single-select', 'optionId' => $opt1right],
            0,
        );
        $this->assertTrue($resa1['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame('published', $resa1['gradePublication']->status);
        // After 1 of 2 standalone targets, grade is 50/100 and completion remains incomplete.
        $gradeapartial = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnera->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradeapartial);
        $this->assertEqualsWithDelta(50.0, (float) $gradeapartial->rawgrade, 0.00001);
        $this->assertSame(COMPLETION_INCOMPLETE, $completiona->get_state('completionactivitystatus'));
        $this->assertFalse($DB->record_exists('course_modules_completion', [
            'coursemoduleid' => $cm->id,
            'userid' => $learnera->id,
            'completionstate' => COMPLETION_COMPLETE,
        ]));

        $resa2 = $assessmentservice->submit(
            $submita,
            sprintf('artifact:%s/block:%s', $artifactid, $mcq2),
            $mcq2,
            'single-select',
            ['kind' => 'single-select', 'optionId' => $opt2wrong],
            0,
        );
        $this->assertFalse($resa2['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame('published', $resa2['gradePublication']->status);
        $this->assertStringNotContainsString('correctOptionId', json_encode($resa1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback1, json_encode($resa1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback2, json_encode($resa1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('correctOptionId', json_encode($resa2, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback1, json_encode($resa2, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback2, json_encode($resa2, JSON_THROW_ON_ERROR));
        // After both targets (1/2 right), expected half grade is 50/100 and Moodle completion becomes complete.
        $gradea = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnera->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradea);
        $this->assertEqualsWithDelta(50.0, (float) $gradea->rawgrade, 0.00001);
        $this->assertSame(COMPLETION_COMPLETE, $completiona->get_state('completionactivitystatus'));
        $this->assertSame(
            COMPLETION_COMPLETE,
            (int) $DB->get_field(
                'course_modules_completion',
                'completionstate',
                ['coursemoduleid' => $cm->id, 'userid' => $learnera->id],
                MUST_EXIST,
            ),
        );
        $this->assertSame(COMPLETION_INCOMPLETE, $completionb->get_state('completionactivitystatus'));
        $this->assertFalse(\grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnerb->id]));

        // Learner B starts clean with withheld keys/secrets, then records opposite states across both copies.
        $this->setUser($learnerb);
        $scopeb = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $payloadb = $contentservice->payload($scopeb, 'learner');
        $this->assertSame('null', $payloadb['artifactJson']);
        $this->assertStringNotContainsString('correctOptionId', $payloadb['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback1, $payloadb['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback2, $payloadb['learnerPublicationJson']);
        $initialactivityb = json_decode($payloadb['learnerActivitySnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $initialassessmentb = json_decode($payloadb['assessmentSnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame([], $initialactivityb['activities']);
        $this->assertSame([], $initialassessmentb['problems']);

        $submitb = activity_access::require((int) $activity->cmid, 'mod/scaffold:submit');
        $activityservice->save(
            $scopeb,
            $artifactid,
            $flashcard1,
            json_encode([
                'activityKind' => 'flashcard',
                'data' => [
                    'currentCardId' => $card1,
                    'flipped' => [$card1 => true],
                    'mastery' => (object) [],
                    'total' => 1,
                ],
                'completed' => false,
            ], JSON_THROW_ON_ERROR),
        );
        $activityservice->save(
            $scopeb,
            $artifactid,
            $flashcard2,
            json_encode([
                'activityKind' => 'flashcard',
                'data' => [
                    'currentCardId' => $card2,
                    'flipped' => [$card2 => true],
                    'mastery' => [$card2 => 'gotIt'],
                    'total' => 1,
                ],
                'completed' => true,
            ], JSON_THROW_ON_ERROR),
        );
        $resb1 = $assessmentservice->submit(
            $submitb,
            sprintf('artifact:%s/block:%s', $artifactid, $mcq1),
            $mcq1,
            'single-select',
            ['kind' => 'single-select', 'optionId' => $opt1wrong],
            0,
        );
        $this->assertFalse($resb1['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame('published', $resb1['gradePublication']->status);
        $gradebpartial = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnerb->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradebpartial);
        $this->assertEqualsWithDelta(0.0, (float) $gradebpartial->rawgrade, 0.00001);
        $this->assertSame(COMPLETION_INCOMPLETE, $completionb->get_state('completionactivitystatus'));
        $this->assertFalse($DB->record_exists('course_modules_completion', [
            'coursemoduleid' => $cm->id,
            'userid' => $learnerb->id,
            'completionstate' => COMPLETION_COMPLETE,
        ]));

        $resb2 = $assessmentservice->submit(
            $submitb,
            sprintf('artifact:%s/block:%s', $artifactid, $mcq2),
            $mcq2,
            'single-select',
            ['kind' => 'single-select', 'optionId' => $opt2right],
            0,
        );
        $this->assertTrue($resb2['outcome']->problem->submissionResult->isCorrect);
        $this->assertSame('published', $resb2['gradePublication']->status);
        $this->assertStringNotContainsString('correctOptionId', json_encode($resb1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback1, json_encode($resb1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback2, json_encode($resb1, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('correctOptionId', json_encode($resb2, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback1, json_encode($resb2, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString($secretfeedback2, json_encode($resb2, JSON_THROW_ON_ERROR));
        $gradeb = \grade_grade::fetch(['itemid' => $gradeitem->id, 'userid' => $learnerb->id]);
        $this->assertInstanceOf(\grade_grade::class, $gradeb);
        $this->assertEqualsWithDelta(50.0, (float) $gradeb->rawgrade, 0.00001);
        $this->assertSame(COMPLETION_COMPLETE, $completionb->get_state('completionactivitystatus'));
        $this->assertSame(
            COMPLETION_COMPLETE,
            (int) $DB->get_field(
                'course_modules_completion',
                'completionstate',
                ['coursemoduleid' => $cm->id, 'userid' => $learnerb->id],
                MUST_EXIST,
            ),
        );

        // 2 rows in scaffold_assessment_state (one per learner per scaffold per UNIQUE(scaffoldid, userid)),
        // 2 rows in scaffold_learner_activity, and 2 published gradebook rows.
        $this->assertSame(2, $DB->count_records('scaffold_assessment_state', ['scaffoldid' => $activity->id]));
        $this->assertSame(2, $DB->count_records('scaffold_learner_activity', ['scaffoldid' => $activity->id]));
        $this->assertSame(2, $DB->count_records('scaffold_grade_publications', [
            'scaffoldid' => $activity->id,
            'status' => 'published',
        ]));

        // Reload Learner A via real services and verify both MCQ results and both Flashcard states resumed independently.
        $this->setUser($learnera);
        $reloadscopea = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $reloadedpayloada = $contentservice->payload($reloadscopea, 'learner');
        $this->assertSame('null', $reloadedpayloada['artifactJson']);
        $this->assertStringNotContainsString('correctOptionId', $reloadedpayloada['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback1, $reloadedpayloada['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback2, $reloadedpayloada['learnerPublicationJson']);
        $this->assertStringNotContainsString('correctOptionId', $reloadedpayloada['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback1, $reloadedpayloada['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback2, $reloadedpayloada['assessmentSnapshotJson']);

        $resumedassessmenta = json_decode($reloadedpayloada['assessmentSnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertTrue($resumedassessmenta['problems'][$mcq1]['submitted']);
        $this->assertTrue($resumedassessmenta['problems'][$mcq1]['submissionResult']['isCorrect']);
        $this->assertSame($opt1right, $resumedassessmenta['problems'][$mcq1]['response']['optionId']);
        $this->assertTrue($resumedassessmenta['problems'][$mcq2]['submitted']);
        $this->assertFalse($resumedassessmenta['problems'][$mcq2]['submissionResult']['isCorrect']);
        $this->assertSame($opt2wrong, $resumedassessmenta['problems'][$mcq2]['response']['optionId']);

        $resumedactivitya = json_decode($reloadedpayloada['learnerActivitySnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertTrue($resumedactivitya['activities'][$flashcard1]['completed']);
        $this->assertTrue($resumedactivitya['activities'][$flashcard1]['data']['flipped'][$card1]);
        $this->assertFalse($resumedactivitya['activities'][$flashcard2]['completed']);
        $this->assertTrue($resumedactivitya['activities'][$flashcard2]['data']['flipped'][$card2]);
        $loadedactivitya = $activityservice->load($reloadscopea);
        $this->assertTrue($loadedactivitya['activities']->{$flashcard1}->completed);
        $this->assertTrue($loadedactivitya['activities']->{$flashcard1}->data->flipped->{$card1});
        $this->assertFalse($loadedactivitya['activities']->{$flashcard2}->completed);
        $this->assertTrue($loadedactivitya['activities']->{$flashcard2}->data->flipped->{$card2});

        // Reload Learner B via real services and verify both MCQ results and both Flashcard states resumed independently.
        $this->setUser($learnerb);
        $reloadscopeb = activity_access::require((int) $activity->cmid, 'mod/scaffold:view');
        $reloadedpayloadb = $contentservice->payload($reloadscopeb, 'learner');
        $this->assertSame('null', $reloadedpayloadb['artifactJson']);
        $this->assertStringNotContainsString('correctOptionId', $reloadedpayloadb['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback1, $reloadedpayloadb['learnerPublicationJson']);
        $this->assertStringNotContainsString($secretfeedback2, $reloadedpayloadb['learnerPublicationJson']);
        $this->assertStringNotContainsString('correctOptionId', $reloadedpayloadb['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback1, $reloadedpayloadb['assessmentSnapshotJson']);
        $this->assertStringNotContainsString($secretfeedback2, $reloadedpayloadb['assessmentSnapshotJson']);

        $resumedassessmentb = json_decode($reloadedpayloadb['assessmentSnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertTrue($resumedassessmentb['problems'][$mcq1]['submitted']);
        $this->assertFalse($resumedassessmentb['problems'][$mcq1]['submissionResult']['isCorrect']);
        $this->assertSame($opt1wrong, $resumedassessmentb['problems'][$mcq1]['response']['optionId']);
        $this->assertTrue($resumedassessmentb['problems'][$mcq2]['submitted']);
        $this->assertTrue($resumedassessmentb['problems'][$mcq2]['submissionResult']['isCorrect']);
        $this->assertSame($opt2right, $resumedassessmentb['problems'][$mcq2]['response']['optionId']);

        $resumedactivityb = json_decode($reloadedpayloadb['learnerActivitySnapshotJson'], true, 512, JSON_THROW_ON_ERROR);
        $this->assertFalse($resumedactivityb['activities'][$flashcard1]['completed']);
        $this->assertTrue($resumedactivityb['activities'][$flashcard1]['data']['flipped'][$card1]);
        $this->assertTrue($resumedactivityb['activities'][$flashcard2]['completed']);
        $this->assertTrue($resumedactivityb['activities'][$flashcard2]['data']['flipped'][$card2]);
        $loadedactivityb = $activityservice->load($reloadscopeb);
        $this->assertFalse($loadedactivityb['activities']->{$flashcard1}->completed);
        $this->assertTrue($loadedactivityb['activities']->{$flashcard1}->data->flipped->{$card1});
        $this->assertTrue($loadedactivityb['activities']->{$flashcard2}->completed);
        $this->assertTrue($loadedactivityb['activities']->{$flashcard2}->data->flipped->{$card2});
    }

    public function test_missing_media_and_persistence_failures_reject_cleanly(): void {
        global $DB;

        $this->resetAfterTest(true);

        $course = $this->getDataGenerator()->create_course();
        $activity = $this->getDataGenerator()->create_module('scaffold', [
            'course' => $course->id,
            'name' => 'Activity failure test',
            'grade' => 100,
        ]);
        $context = \context_module::instance((int) $activity->cmid);
        $artifactid = 'moodle-cm-' . $activity->cmid;
        $record = (object) ['id' => (int) $activity->id];

        // Missing media throws Moodle's explicit medianotfound exception.
        try {
            media_service::resolve_media($record, $context, 'missing-activity-diagram.png');
            $this->fail('Expected medianotfound exception for missing managed media.');
        } catch (\moodle_exception $exception) {
            $this->assertSame('medianotfound', $exception->errorcode);
        }

        // Publish an initial active version, save a newer draft revision, then refuse a stale publish without mutating active data.
        $teacher = $this->getDataGenerator()->create_user();
        $learner = $this->getDataGenerator()->create_user();
        $this->enrol_as($teacher, $course, 'editingteacher');
        $this->enrol_as($learner, $course, 'student');
        $this->setUser($teacher);
        $contentservice = new content_service();

        $saved1 = $contentservice->save(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            json_encode(self::canonical_artifact($artifactid), JSON_THROW_ON_ERROR),
        );
        $published1 = $contentservice->publish(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            $saved1['artifactRevision'],
            json_encode([
                'id' => $artifactid,
                'title' => 'Activity fixture',
                'mode' => 'page',
            ], JSON_THROW_ON_ERROR),
            json_encode(self::learner_content(), JSON_THROW_ON_ERROR),
            json_encode(self::assessment_targets(), JSON_THROW_ON_ERROR),
            '[]',
        );
        $this->assertSame($saved1['artifactRevision'], $published1['status']['publishedArtifactRevision']);
        $prioractive = $DB->get_record(
            'scaffold',
            ['id' => $activity->id],
            'name, learnercontentjson, assessmenttargetsjson, assessmentgroupsjson, assessmentdefinitionversion',
            MUST_EXIST,
        );

        $updatedartifact = self::canonical_artifact($artifactid);
        $updatedartifact['title'] = 'Activity fixture draft v2';
        $saved2 = $contentservice->save(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
            json_encode($updatedartifact, JSON_THROW_ON_ERROR),
        );
        $this->assertNotSame($saved1['artifactRevision'], $saved2['artifactRevision']);

        $stalelearnercontent = self::learner_content();
        $stalelearnercontent['content'][0]['content'][0]['content'] = [];
        try {
            $contentservice->publish(
                activity_access::require((int) $activity->cmid, 'mod/scaffold:editcontent'),
                $saved1['artifactRevision'],
                json_encode([
                    'id' => $artifactid,
                    'title' => 'Stale overwrite attempt',
                    'mode' => 'page',
                ], JSON_THROW_ON_ERROR),
                json_encode($stalelearnercontent, JSON_THROW_ON_ERROR),
                '[]',
                '[]',
            );
            $this->fail('Expected stale publication revision failure.');
        } catch (\moodle_exception $exception) {
            $this->assertSame('publicationstaleartifactrevision', $exception->errorcode);
        }

        $afterstale = $DB->get_record(
            'scaffold',
            ['id' => $activity->id],
            'name, learnercontentjson, assessmenttargetsjson, assessmentgroupsjson, assessmentdefinitionversion',
            MUST_EXIST,
        );
        $this->assertSame($prioractive->name, $afterstale->name);
        $this->assertSame($prioractive->learnercontentjson, $afterstale->learnercontentjson);
        $this->assertSame($prioractive->assessmenttargetsjson, $afterstale->assessmenttargetsjson);
        $this->assertSame($prioractive->assessmentgroupsjson, $afterstale->assessmentgroupsjson);
        $this->assertSame(
            (int) $prioractive->assessmentdefinitionversion,
            (int) $afterstale->assessmentdefinitionversion,
        );

        $this->setUser($learner);
        $learnerpayload = $contentservice->payload(
            activity_access::require((int) $activity->cmid, 'mod/scaffold:view'),
            'learner',
        );
        $this->assertStringContainsString(self::FLASHCARD_ID, $learnerpayload['learnerPublicationJson']);
        $this->assertStringContainsString(self::MCQ_ID, $learnerpayload['learnerPublicationJson']);
    }

    /**
     * Creates a Scaffold activity with automatic completion tracking and verifies the active custom rule.
     *
     * @param string $name Activity name.
     * @return array{\stdClass, \stdClass, \cm_info}
     */
    private function create_tracked_activity(string $name): array {
        global $CFG;

        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/mod/scaffold/lib.php');
        require_once($CFG->libdir . '/completionlib.php');
        require_once($CFG->libdir . '/gradelib.php');

        $course = $this->getDataGenerator()->create_course(['enablecompletion' => 1]);
        $activity = $this->getDataGenerator()->create_module(
            'scaffold',
            [
                'course' => $course->id,
                'name' => $name,
                'grade' => 100,
                'completionactivitystatus' => 1,
            ],
            [
                'completion' => COMPLETION_TRACKING_AUTOMATIC,
            ],
        );
        rebuild_course_cache((int) $course->id, true);
        $cm = get_fast_modinfo($course)->get_cm((int) $activity->cmid);
        $this->assertSame(COMPLETION_TRACKING_AUTOMATIC, (int) $cm->completion);
        $this->assertSame(
            1,
            (int) ($cm->customdata['customcompletionrules']['completionactivitystatus'] ?? 0),
        );
        $this->assertSame(
            [get_string('completiondetail:activitystatus', 'scaffold')],
            mod_scaffold_get_completion_active_rule_descriptions($cm),
        );
        $this->assertSame(
            COMPLETION_TRACKING_AUTOMATIC,
            (int) (new \completion_info($course))->is_enabled($cm),
        );

        return [$course, $activity, $cm];
    }

    /**
     * Fetches the Moodle grade item for a Scaffold activity.
     *
     * @param \stdClass $activity Activity record.
     * @return \grade_item|false
     */
    private function grade_item(\stdClass $activity): \grade_item|false {
        $items = \grade_item::fetch_all([
            'courseid' => $activity->course,
            'itemtype' => 'mod',
            'itemmodule' => 'scaffold',
            'iteminstance' => $activity->id,
            'itemnumber' => 0,
        ]);
        return $items ? reset($items) : false;
    }

    /**
     * Builds a single flashcard card node with front and back content.
     *
     * @param string $cardid Card node ID.
     * @param string $frontid Front node ID.
     * @param string $backid Back node ID.
     * @param string $fronttext Front prompt text.
     * @param string $backtext Back answer text.
     * @return array
     */
    private static function flashcard_card(
        string $cardid,
        string $frontid,
        string $backid,
        string $fronttext,
        string $backtext,
    ): array {
        return [
            'type' => 'flashcard_card',
            'attrs' => ['id' => $cardid],
            'content' => [
                [
                    'type' => 'flashcard_card_front',
                    'attrs' => ['id' => $frontid],
                    'content' => [[
                        'type' => 'paragraph',
                        'attrs' => ['id' => 'p' . substr($frontid, 1)],
                        'content' => [['type' => 'text', 'text' => $fronttext]],
                    ]],
                ],
                [
                    'type' => 'flashcard_card_back',
                    'attrs' => ['id' => $backid],
                    'content' => [[
                        'type' => 'paragraph',
                        'attrs' => ['id' => 'p' . substr($backid, 1)],
                        'content' => [['type' => 'text', 'text' => $backtext]],
                    ]],
                ],
            ],
        ];
    }

    /**
     * Enrols a test user into the course with the given role shortname.
     *
     * @param \stdClass $user User record.
     * @param \stdClass $course Course record.
     * @param string $role Role shortname.
     */
    private function enrol_as(\stdClass $user, \stdClass $course, string $role): void {
        global $DB;

        $roleid = (int) $DB->get_field('role', 'id', ['shortname' => $role], MUST_EXIST);
        $this->getDataGenerator()->enrol_user((int) $user->id, (int) $course->id, $roleid);
    }

    /**
     * Builds a rich-text authored feedback payload for tests.
     *
     * @param string $text Feedback text.
     * @return array
     */
    private static function rich_feedback(string $text): array {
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
     * Builds the canonical Flashcards + MCQ page-activity artifact.
     *
     * @param string $artifactid Artifact ID.
     * @return array
     */
    private static function canonical_artifact(string $artifactid): array {
        $content = self::learner_content();
        $content['content'][0]['content'][0]['content'][1]['attrs']['assessment'] = [
            'correctOptionId' => self::CORRECT_OPTION_ID,
            'feedbackByOptionId' => [
                self::CORRECT_OPTION_ID => [
                    'kind' => 'rich-text',
                    'document' => [
                        'type' => 'doc',
                        'content' => [[
                            'type' => 'paragraph',
                            'content' => [['type' => 'text', 'text' => self::SECRET_FEEDBACK . '_OPTION']],
                        ]],
                    ],
                ],
            ],
            'summaryFeedback' => [
                'kind' => 'rich-text',
                'document' => [
                    'type' => 'doc',
                    'content' => [[
                        'type' => 'paragraph',
                        'content' => [['type' => 'text', 'text' => self::SECRET_FEEDBACK]],
                    ]],
                ],
            ],
        ];

        return [
            'id' => $artifactid,
            'title' => 'Activity fixture',
            'mode' => 'page',
            'content' => $content,
        ];
    }

    /**
     * Builds the published learner-safe Flashcards + MCQ page-activity content.
     *
     * @return array
     */
    private static function learner_content(): array {
        return [
            'type' => 'doc',
            'content' => [[
                'type' => 'courseDocument',
                'attrs' => [
                    'id' => 'actvdoc00001',
                    'schemaVersion' => 6,
                    'mode' => 'page',
                    'surfaceSize' => 'fluid',
                    'overflowMode' => 'grow',
                ],
                'content' => [[
                    'type' => 'surface',
                    'attrs' => [
                        'id' => self::SURFACE_ID,
                        'variant' => 'page-activity',
                    ],
                    'content' => [
                        [
                            'type' => 'flashcard',
                            'attrs' => [
                                'id' => self::FLASHCARD_ID,
                                'data' => ['type' => 'flashcard', 'shuffle' => false],
                            ],
                            'content' => [
                                self::flashcard_card(
                                    'actvcrd00001',
                                    'actvfrt00001',
                                    'actvbck00001',
                                    'What is photosynthesis?',
                                    'Light to chemical energy.',
                                ),
                                self::flashcard_card(
                                    'actvcrd00002',
                                    'actvfrt00002',
                                    'actvbck00002',
                                    'Where does photosynthesis occur?',
                                    'In the chloroplast.',
                                ),
                                self::flashcard_card(
                                    'actvcrd00003',
                                    'actvfrt00003',
                                    'actvbck00003',
                                    'What gas is released?',
                                    'Oxygen.',
                                ),
                            ],
                        ],
                        [
                            'type' => 'mcq',
                            'attrs' => [
                                'id' => self::MCQ_ID,
                                'settings' => [
                                    'feedbackMode' => 'on_submit',
                                    'isGraded' => true,
                                    'showAnswer' => false,
                                    'points' => 1,
                                    'maxAttempts' => 2,
                                ],
                            ],
                            'content' => [],
                        ],
                    ],
                ]],
            ]],
        ];
    }

    /**
     * Builds the server-side private assessment target for the fixture MCQ.
     *
     * @return array
     */
    private static function assessment_targets(): array {
        return [[
            'schemaVersion' => 2,
            'targetId' => self::MCQ_ID,
            'blockId' => self::MCQ_ID,
            'blockType' => 'mcq',
            'interaction' => [
                'kind' => 'single-select',
                'options' => [
                    ['id' => self::CORRECT_OPTION_ID],
                    ['id' => self::WRONG_OPTION_ID],
                ],
            ],
            'assessment' => [
                'kind' => 'single-select',
                'correctOptionId' => self::CORRECT_OPTION_ID,
                'feedbackByOptionId' => [
                    self::CORRECT_OPTION_ID => self::rich_feedback(self::SECRET_FEEDBACK . '_OPTION'),
                ],
                'summaryFeedback' => self::rich_feedback(self::SECRET_FEEDBACK),
            ],
            'settings' => [
                'feedbackMode' => 'on_submit',
                'isGraded' => true,
                'showAnswer' => false,
                'points' => 1,
                'maxAttempts' => 2,
            ],
        ]];
    }
}
