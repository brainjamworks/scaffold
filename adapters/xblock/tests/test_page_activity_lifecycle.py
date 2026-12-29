import importlib.util
import json
import subprocess
import sys
import textwrap
import tomllib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from adapters.xblock.tests.test_scaffold_projection import (
    FragmentRecorder,
    make_xblock,
    media_store,
    scaffold,
    views_module,
)


ADAPTER_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ADAPTER_ROOT.parents[1]

SURFACE_ID = "actvsurf0001"
FLASHCARD_ID = "actvflsh0001"
MCQ_ID = "actvmcqb0001"
CORRECT_OPTION_ID = "actvopt00001"
WRONG_OPTION_ID = "actvopt00002"
SECRET_FEEDBACK = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK"
MISSING_MEDIA_ID = "missing-activity-diagram.png"


def learner_activity_document():
    return {
        "type": "doc",
        "content": [
            {
                "type": "courseDocument",
                "attrs": {
                    "id": "actvdoc00001",
                    "schemaVersion": 6,
                    "mode": "page",
                    "surfaceSize": "fluid",
                    "overflowMode": "grow",
                },
                "content": [
                    {
                        "type": "surface",
                        "attrs": {
                            "id": SURFACE_ID,
                            "variant": "page-activity",
                        },
                        "content": [
                            {
                                "type": "flashcard",
                                "attrs": {
                                    "id": FLASHCARD_ID,
                                    "data": {"type": "flashcard", "shuffle": False},
                                },
                                "content": [
                                    {
                                        "type": "flashcard_card",
                                        "attrs": {"id": "actvcrd00001"},
                                        "content": [
                                            {
                                                "type": "flashcard_card_front",
                                                "attrs": {"id": "actvfrt00001"},
                                                "content": [
                                                    {
                                                        "type": "paragraph",
                                                        "attrs": {"id": "actvprf00001"},
                                                        "content": [
                                                            {
                                                                "type": "text",
                                                                "text": "What is photosynthesis?",
                                                            }
                                                        ],
                                                    }
                                                ],
                                            },
                                            {
                                                "type": "flashcard_card_back",
                                                "attrs": {"id": "actvbck00001"},
                                                "content": [
                                                    {
                                                        "type": "paragraph",
                                                        "attrs": {"id": "actvprb00001"},
                                                        "content": [
                                                            {
                                                                "type": "text",
                                                                "text": "Light to chemical energy.",
                                                            }
                                                        ],
                                                    }
                                                ],
                                            },
                                        ],
                                    }
                                ],
                            },
                            {
                                "type": "mcq",
                                "attrs": {
                                    "id": MCQ_ID,
                                    "settings": {
                                        "feedbackMode": "on_submit",
                                        "isGraded": True,
                                        "showAnswer": False,
                                        "points": 1,
                                        "maxAttempts": 2,
                                    },
                                },
                                "content": [],
                            },
                        ],
                    }
                ],
            }
        ],
    }


def rich_feedback(text):
    return {
        "kind": "rich-text",
        "document": {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": text}],
                }
            ],
        },
    }


def canonical_activity_artifact(artifact_id):
    content = learner_activity_document()
    content["content"][0]["content"][0]["content"][1]["attrs"]["assessment"] = {
        "correctOptionId": CORRECT_OPTION_ID,
        "feedbackByOptionId": {
            CORRECT_OPTION_ID: rich_feedback(SECRET_FEEDBACK + "_OPTION"),
        },
        "summaryFeedback": rich_feedback(SECRET_FEEDBACK),
    }
    return {
        "id": artifact_id,
        "title": "Activity fixture",
        "mode": "page",
        "content": content,
    }


def mcq_assessment_targets():
    return [
        {
            "schemaVersion": 2,
            "targetId": MCQ_ID,
            "blockId": MCQ_ID,
            "blockType": "mcq",
            "interaction": {
                "kind": "single-select",
                "options": [{"id": CORRECT_OPTION_ID}, {"id": WRONG_OPTION_ID}],
            },
            "assessment": {
                "kind": "single-select",
                "correctOptionId": CORRECT_OPTION_ID,
                "feedbackByOptionId": {
                    CORRECT_OPTION_ID: rich_feedback(SECRET_FEEDBACK + "_OPTION"),
                },
                "summaryFeedback": rich_feedback(SECRET_FEEDBACK),
            },
            "settings": {
                "feedbackMode": "on_submit",
                "isGraded": True,
                "showAnswer": False,
                "points": 1,
                "maxAttempts": 2,
            },
        }
    ]


class PageActivityXBlockLifecycleTest(unittest.TestCase):
    def test_publish_reopen_grade_resume_and_withhold_answer_keys(self):
        block = make_xblock()
        artifact_id = block._artifact_id()

        saved = block.save_content({"artifact": canonical_activity_artifact(artifact_id)})
        self.assertTrue(saved["success"])

        published = block.publish_content(
            {
                "sourceArtifactRevision": saved["artifactRevision"],
                "artifact": {
                    "id": artifact_id,
                    "title": "Activity fixture",
                    "mode": "page",
                },
                "learnerContent": learner_activity_document(),
                "assessmentTargets": mcq_assessment_targets(),
                "assessmentGroups": [],
            }
        )
        self.assertTrue(published["success"])
        self.assertEqual(
            published["publicationStatus"]["publishedArtifactRevision"],
            saved["artifactRevision"],
        )

        # Studio reopens the saved page-activity cleanly.
        with (
            patch.object(scaffold, "Fragment", FragmentRecorder),
            patch.object(views_module, "resource_string", return_value="bootstrap"),
        ):
            studio_fragment = block.studio_view()
            student_fragment = block.student_view()
        studio_payload = studio_fragment.initialized[0][1]
        self.assertEqual(studio_payload["artifactAccess"]["status"], "supported")
        self.assertEqual(
            studio_payload["artifact"]["content"]["content"][0]["content"][0]["attrs"]["variant"],
            "page-activity",
        )

        # Student view receives published learnerContent without canonical artifact or answer keys.
        student_payload = student_fragment.initialized[0][1]
        self.assertIsNone(student_payload["artifact"]["content"])
        serialized_student = json.dumps(student_payload)
        self.assertNotIn("correctOptionId", serialized_student)
        self.assertNotIn(SECRET_FEEDBACK, serialized_student)
        self.assertEqual(
            student_payload["learnerPublication"]["learnerContent"]["content"][0]["content"][0][
                "attrs"
            ]["variant"],
            "page-activity",
        )

        # Flashcards progress persists and loads back via learner activity handlers.
        saved_activity = block.save_learner_activity(
            {
                "artifactId": artifact_id,
                "blockId": FLASHCARD_ID,
                "record": {
                    "activityKind": "flashcard",
                    "data": {
                        "currentCardId": "actvcrd00001",
                        "flipped": {"actvcrd00001": True},
                        "mastery": {"actvcrd00001": "gotIt"},
                        "total": 1,
                    },
                    "completed": True,
                },
            }
        )
        self.assertTrue(saved_activity["completed"])
        self.assertIsNotNone(saved_activity["updatedAt"])

        # MCQ grades server-side and publishes Open edX grade event.
        submit_result = block.submit_assessment(
            {
                "problemId": f"artifact:{artifact_id}/block:{MCQ_ID}",
                "targetId": MCQ_ID,
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": CORRECT_OPTION_ID},
                "expectedAttemptNumber": 0,
            }
        )
        self.assertTrue(submit_result["success"])
        self.assertTrue(submit_result["problem"]["submitted"])
        self.assertTrue(submit_result["problem"]["submissionResult"]["isCorrect"])
        self.assertEqual(submit_result["problem"]["submissionResult"]["score"]["scaled"], 1.0)
        self.assertIsNone(submit_result["problem"]["submissionResult"]["feedback"])
        serialized_submit = json.dumps(submit_result)
        self.assertNotIn("correctOptionId", serialized_submit)
        self.assertNotIn(SECRET_FEEDBACK, serialized_submit)
        self.assertTrue(block.has_submitted_answer())
        self.assertEqual(block.get_score().raw_earned, 1.0)
        self.assertTrue(
            any(event_type == "grade" for _, event_type, _ in block.runtime.published)
        )

        # Fresh student_view resumes both Flashcards completion and MCQ submission without leaking feedback.
        with (
            patch.object(scaffold, "Fragment", FragmentRecorder),
            patch.object(views_module, "resource_string", return_value="bootstrap"),
        ):
            resumed_payload = block.student_view().initialized[0][1]
        serialized_resumed = json.dumps(resumed_payload)
        self.assertNotIn("correctOptionId", serialized_resumed)
        self.assertNotIn(SECRET_FEEDBACK, serialized_resumed)
        self.assertTrue(
            resumed_payload["learnerActivitySnapshot"]["activities"][FLASHCARD_ID]["completed"]
        )
        self.assertTrue(
            resumed_payload["assessmentSnapshot"]["problems"][MCQ_ID]["submissionResult"][
                "isCorrect"
            ]
        )
        self.assertIsNone(
            resumed_payload["assessmentSnapshot"]["problems"][MCQ_ID]["submissionResult"][
                "feedback"
            ]
        )

    def test_missing_media_and_persistence_failures_surface_explicit_errors(self):
        block = make_xblock()
        block.runtime.course_id = "course-v1:TestOrg+CS101+2026"
        artifact_id = block._artifact_id()

        # Missing media when Open edX contentstore is unavailable.
        unavailable_media = block.resolve_media({"mediaId": MISSING_MEDIA_ID})
        self.assertFalse(unavailable_media["success"])
        self.assertEqual(unavailable_media["error"], "Open edX contentstore is unavailable")

        # Missing media when contentstore is present but asset does not exist.
        fake_store = Mock()
        fake_store.find.side_effect = KeyError("not found")
        with (
            patch.object(media_store, "HAS_STATIC_CONTENT", True),
            patch.object(
                media_store,
                "asset_key_from_media_id",
                return_value="asset-v1:TestOrg+CS101+2026+type@asset+block@missing",
            ),
            patch.object(media_store, "contentstore", return_value=fake_store),
        ):
            missing_media = block.resolve_media({"mediaId": MISSING_MEDIA_ID})
        self.assertFalse(missing_media["success"])
        self.assertEqual(missing_media["error"], "media could not be resolved")

        # Persistence failure: publish an active version, save a newer draft, then refuse stale publish atomically.
        saved_initial = block.save_content({"artifact": canonical_activity_artifact(artifact_id)})
        self.assertTrue(saved_initial["success"])
        published_initial = block.publish_content(
            {
                "sourceArtifactRevision": saved_initial["artifactRevision"],
                "artifact": {
                    "id": artifact_id,
                    "title": "Activity fixture",
                    "mode": "page",
                },
                "learnerContent": learner_activity_document(),
                "assessmentTargets": mcq_assessment_targets(),
                "assessmentGroups": [],
            }
        )
        self.assertTrue(published_initial["success"])
        prior_display_name = block.display_name
        prior_learner_content = block.learner_content_json
        prior_targets = block.assessment_targets_json
        prior_groups = block.assessment_groups_json
        prior_status = block._publication_status()

        updated_artifact = canonical_activity_artifact(artifact_id)
        updated_artifact["title"] = "Activity fixture draft v2"
        saved_updated = block.save_content({"artifact": updated_artifact})
        self.assertTrue(saved_updated["success"])
        self.assertNotEqual(saved_updated["artifactRevision"], saved_initial["artifactRevision"])

        mutated_learner_doc = learner_activity_document()
        mutated_learner_doc["content"][0]["content"][0]["content"] = []
        stale = block.publish_content(
            {
                "sourceArtifactRevision": saved_initial["artifactRevision"],
                "artifact": {
                    "id": artifact_id,
                    "title": "Stale overwrite attempt",
                    "mode": "page",
                },
                "learnerContent": mutated_learner_doc,
                "assessmentTargets": [],
                "assessmentGroups": [],
            }
        )
        self.assertEqual(stale, {"success": False, "error": "stale-artifact-revision"})
        self.assertEqual(block.display_name, prior_display_name)
        self.assertEqual(block.learner_content_json, prior_learner_content)
        self.assertEqual(block.assessment_targets_json, prior_targets)
        self.assertEqual(block.assessment_groups_json, prior_groups)
        after_status = block._publication_status()
        self.assertEqual(
            after_status["publishedArtifactRevision"],
            saved_initial["artifactRevision"],
        )
        self.assertEqual(after_status["publishedAt"], prior_status["publishedAt"])

        # Unauthorized learner activity block save (unpublished block ID) is refused cleanly.
        unauthorized_save = block.save_learner_activity(
            {
                "artifactId": artifact_id,
                "blockId": "unauthflsh01",
                "record": {
                    "activityKind": "flashcard",
                    "data": {},
                    "completed": False,
                },
            }
        )
        self.assertFalse(unauthorized_save["success"])

    def test_real_xblock_runtime_isolates_user_state_across_learners(self):
        """
        Verifies real XBlock Scope.content vs Scope.user_state isolation across
        two learners sharing the same published page-activity block using the
        installed XBlock runtime (DictKeyValueStore + KvsFieldData + ScopeIds)
        in an isolated subprocess so module stubs in other unit tests stay untouched.
        """
        availability = subprocess.run(
            [sys.executable, "-c", "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('xblock') else 1)"],
            capture_output=True,
            check=False,
        )
        if availability.returncode != 0:
            self.skipTest("XBlock runtime package is not installed in this Python environment.")

        probe = textwrap.dedent(
            """
            import copy
            import json
            from xblock.runtime import DictKeyValueStore, KvsFieldData, MemoryIdManager, Runtime, ScopeIds
            from scaffold_xblock.scaffold import ScaffoldXBlock

            class PermissionsService:
                def can_write(self, _course_key):
                    return True

            class MinimalRuntime(Runtime):
                def __init__(self, field_data):
                    id_manager = MemoryIdManager()
                    super().__init__(
                        id_reader=id_manager,
                        id_generator=id_manager,
                        field_data=field_data,
                        services={"studio_user_permissions": PermissionsService()},
                    )
                    self.course_id = "course-v1:TestOrg+CS101+2026"
                    self.published = []

                def handler_url(self, block, handler_name, suffix="", query="", thirdparty=False):
                    return f"/handler/{handler_name}"

                def local_resource_url(self, block, uri):
                    return f"/resource/{uri}"

                def resource_url(self, resource):
                    return f"/resource/{resource}"

                def publish(self, block, event_type, event_data):
                    self.published.append((block.scope_ids.user_id, event_type, event_data))

            kvs = DictKeyValueStore()
            field_data = KvsFieldData(kvs)
            runtime = MinimalRuntime(field_data)

            def open_for(user_id):
                scope_ids = ScopeIds(
                    user_id=user_id,
                    block_type="scaffold",
                    def_id="def-activity-1",
                    usage_id="block-v1:TestOrg+CS101+2026+type@scaffold+block@act1",
                )
                return ScaffoldXBlock(runtime, field_data=field_data, scope_ids=scope_ids)

            def invoke_json(block, handler_name, payload):
                class Req:
                    method = "POST"
                    body = json.dumps(payload).encode("utf8")
                response = getattr(block, handler_name)(Req())
                block.save()
                return json.loads(response.body.decode("utf8"))

            author = open_for("author-1")
            artifact_id = str(author.scope_ids.usage_id)
            learner_doc = {
                "type": "doc",
                "content": [{
                    "type": "courseDocument",
                    "attrs": {
                        "id": "actvdoc00001",
                        "schemaVersion": 6,
                        "mode": "page",
                        "surfaceSize": "fluid",
                        "overflowMode": "grow",
                    },
                    "content": [{
                        "type": "surface",
                        "attrs": {"id": "actvsurf0001", "variant": "page-activity"},
                        "content": [
                            {
                                "type": "flashcard",
                                "attrs": {"id": "actvflsh0001", "data": {"type": "flashcard", "shuffle": False}},
                                "content": [],
                            },
                            {
                                "type": "mcq",
                                "attrs": {
                                    "id": "actvmcqb0001",
                                    "settings": {
                                        "feedbackMode": "on_submit",
                                        "isGraded": True,
                                        "showAnswer": False,
                                        "points": 1,
                                        "maxAttempts": 2,
                                    },
                                },
                                "content": [],
                            },
                        ],
                    }],
                }],
            }
            secret_feedback = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK"
            def rich_feedback(text):
                return {
                    "kind": "rich-text",
                    "document": {
                        "type": "doc",
                        "content": [{
                            "type": "paragraph",
                            "content": [{"type": "text", "text": text}],
                        }],
                    },
                }

            canonical_doc = copy.deepcopy(learner_doc)
            canonical_doc["content"][0]["content"][0]["content"][1]["attrs"]["assessment"] = {
                "correctOptionId": "actvopt00001",
                "feedbackByOptionId": {
                    "actvopt00001": rich_feedback(secret_feedback + "_OPTION"),
                },
                "summaryFeedback": rich_feedback(secret_feedback),
            }
            saved = invoke_json(author, "save_content", {
                "artifact": {
                    "id": artifact_id,
                    "title": "Activity fixture",
                    "mode": "page",
                    "content": canonical_doc,
                }
            })
            assert saved["success"] is True, saved
            published = invoke_json(author, "publish_content", {
                "sourceArtifactRevision": saved["artifactRevision"],
                "artifact": {
                    "id": artifact_id,
                    "title": "Activity fixture",
                    "mode": "page",
                },
                "learnerContent": learner_doc,
                "assessmentTargets": [{
                    "schemaVersion": 2,
                    "targetId": "actvmcqb0001",
                    "blockId": "actvmcqb0001",
                    "blockType": "mcq",
                    "interaction": {
                        "kind": "single-select",
                        "options": [{"id": "actvopt00001"}, {"id": "actvopt00002"}],
                    },
                    "assessment": {
                        "kind": "single-select",
                        "correctOptionId": "actvopt00001",
                        "feedbackByOptionId": {
                            "actvopt00001": rich_feedback(secret_feedback + "_OPTION"),
                        },
                        "summaryFeedback": rich_feedback(secret_feedback),
                    },
                    "settings": {
                        "feedbackMode": "on_submit",
                        "isGraded": True,
                        "showAnswer": False,
                        "points": 1,
                        "maxAttempts": 2,
                    },
                }],
                "assessmentGroups": [],
            })
            assert published["success"] is True, published

            # Learner A completes flashcards and passes MCQ without leaking private feedback.
            learner_a = open_for("learner-a")
            view_a = learner_a.student_view().json_init_args
            assert secret_feedback not in json.dumps(view_a)
            assert "correctOptionId" not in json.dumps(view_a)
            fa = invoke_json(learner_a, "save_learner_activity", {
                "artifactId": artifact_id,
                "blockId": "actvflsh0001",
                "record": {"activityKind": "flashcard", "data": {"flipped": {"c1": True}}, "completed": True},
            })
            assert fa["completed"] is True, fa
            sa = invoke_json(learner_a, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:actvmcqb0001",
                "targetId": "actvmcqb0001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "actvopt00001"},
                "expectedAttemptNumber": 0,
            })
            assert sa["problem"]["submissionResult"]["isCorrect"] is True, sa
            assert sa["problem"]["submissionResult"]["feedback"] is None, sa
            assert secret_feedback not in json.dumps(sa)
            assert "correctOptionId" not in json.dumps(sa)

            # Learner B sees completely empty user_state and grades independently.
            learner_b = open_for("learner-b")
            lb_act = invoke_json(learner_b, "load_learner_activity", {"artifactId": artifact_id})
            assert lb_act["activities"] == {}, lb_act
            assert learner_b.has_submitted_answer() is False
            sb = invoke_json(learner_b, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:actvmcqb0001",
                "targetId": "actvmcqb0001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "actvopt00002"},
                "expectedAttemptNumber": 0,
            })
            assert sb["problem"]["submissionResult"]["isCorrect"] is False, sb
            assert sb["problem"]["submissionResult"]["feedback"] is None, sb
            assert secret_feedback not in json.dumps(sb)

            # Reopen Learner A from shared KVS -> Learner A state and score stay intact without leaking feedback.
            learner_a_reopened = open_for("learner-a")
            reopened_view_a = learner_a_reopened.student_view().json_init_args
            assert secret_feedback not in json.dumps(reopened_view_a)
            assert "correctOptionId" not in json.dumps(reopened_view_a)
            la_act = invoke_json(learner_a_reopened, "load_learner_activity", {"artifactId": artifact_id})
            assert la_act["activities"]["actvflsh0001"]["completed"] is True, la_act
            assert learner_a_reopened.get_score().raw_earned == 1.0
            assert learner_b.get_score().raw_earned == 0.0
            print("REAL_XBLOCK_ISOLATION_OK")
            """
        )

        result = subprocess.run(
            [sys.executable, "-c", probe],
            cwd=str(ADAPTER_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            result.returncode,
            0,
            msg=f"Real XBlock isolation probe failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}",
        )
        self.assertIn("REAL_XBLOCK_ISOLATION_OK", result.stdout)

    def test_real_xblock_runtime_isolates_two_copies_and_two_learners(self):
        """
        Verifies real XBlock runtime isolates two Flashcards+MCQ copies across
        two learners while retaining independent server-side private grading.
        """
        availability = subprocess.run(
            [
                sys.executable,
                "-c",
                "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('xblock') else 1)",
            ],
            capture_output=True,
            check=False,
        )
        if availability.returncode != 0:
            self.skipTest("XBlock runtime package is not installed in this Python environment.")

        probe = textwrap.dedent(
            """
            import copy
            import json
            from xblock.runtime import DictKeyValueStore, KvsFieldData, MemoryIdManager, Runtime, ScopeIds
            from scaffold_xblock.scaffold import ScaffoldXBlock

            class PermissionsService:
                def can_write(self, _course_key):
                    return True

            class MinimalRuntime(Runtime):
                def __init__(self, field_data):
                    id_manager = MemoryIdManager()
                    super().__init__(
                        id_reader=id_manager,
                        id_generator=id_manager,
                        field_data=field_data,
                        services={"studio_user_permissions": PermissionsService()},
                    )
                    self.course_id = "course-v1:TestOrg+CS101+2026"
                    self.published = []

                def handler_url(self, block, handler_name, suffix="", query="", thirdparty=False):
                    return f"/handler/{handler_name}"

                def local_resource_url(self, block, uri):
                    return f"/resource/{uri}"

                def resource_url(self, resource):
                    return f"/resource/{resource}"

                def publish(self, block, event_type, event_data):
                    self.published.append((block.scope_ids.user_id, event_type, event_data))

            kvs = DictKeyValueStore()
            field_data = KvsFieldData(kvs)
            runtime = MinimalRuntime(field_data)

            def open_for(user_id):
                scope_ids = ScopeIds(
                    user_id=user_id,
                    block_type="scaffold",
                    def_id="def-multicopy-1",
                    usage_id="block-v1:TestOrg+CS101+2026+type@scaffold+block@mcpy1",
                )
                return ScaffoldXBlock(runtime, field_data=field_data, scope_ids=scope_ids)

            def invoke_json(block, handler_name, payload):
                class Req:
                    method = "POST"
                    body = json.dumps(payload).encode("utf8")
                response = getattr(block, handler_name)(Req())
                block.save()
                return json.loads(response.body.decode("utf8"))

            author = open_for("author-1")
            artifact_id = str(author.scope_ids.usage_id)
            learner_doc = {
                "type": "doc",
                "content": [{
                    "type": "courseDocument",
                    "attrs": {
                        "id": "mcpydoc00001",
                        "schemaVersion": 6,
                        "mode": "page",
                        "surfaceSize": "fluid",
                        "overflowMode": "grow",
                    },
                    "content": [{
                        "type": "surface",
                        "attrs": {"id": "mcpysurf0001", "variant": "page-activity"},
                        "content": [
                            {
                                "type": "flashcard",
                                "attrs": {"id": "mcpyflsh0001", "data": {"type": "flashcard", "shuffle": False}},
                                "content": [],
                            },
                            {
                                "type": "mcq",
                                "attrs": {
                                    "id": "mcpymcqb0001",
                                    "settings": {
                                        "feedbackMode": "on_submit",
                                        "isGraded": True,
                                        "showAnswer": False,
                                        "points": 1,
                                        "maxAttempts": 2,
                                    },
                                },
                                "content": [],
                            },
                            {
                                "type": "flashcard",
                                "attrs": {"id": "mcpyflsh0002", "data": {"type": "flashcard", "shuffle": False}},
                                "content": [],
                            },
                            {
                                "type": "mcq",
                                "attrs": {
                                    "id": "mcpymcqb0002",
                                    "settings": {
                                        "feedbackMode": "on_submit",
                                        "isGraded": True,
                                        "showAnswer": False,
                                        "points": 1,
                                        "maxAttempts": 2,
                                    },
                                },
                                "content": [],
                            },
                        ],
                    }],
                }],
            }
            secret_feedback_1 = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK_COPY_1"
            secret_feedback_2 = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK_COPY_2"

            def rich_feedback(text):
                return {
                    "kind": "rich-text",
                    "document": {
                        "type": "doc",
                        "content": [
                            {
                                "type": "paragraph",
                                "content": [{"type": "text", "text": text}],
                            }
                        ],
                    },
                }

            canonical_doc = copy.deepcopy(learner_doc)
            canonical_doc["content"][0]["content"][0]["content"][1]["attrs"]["assessment"] = {
                "correctOptionId": "mcpyopt10001",
                "feedbackByOptionId": {
                    "mcpyopt10001": rich_feedback(secret_feedback_1 + "_OPTION"),
                },
                "summaryFeedback": rich_feedback(secret_feedback_1),
            }
            canonical_doc["content"][0]["content"][0]["content"][3]["attrs"]["assessment"] = {
                "correctOptionId": "mcpyopt20001",
                "feedbackByOptionId": {
                    "mcpyopt20001": rich_feedback(secret_feedback_2 + "_OPTION"),
                },
                "summaryFeedback": rich_feedback(secret_feedback_2),
            }

            saved = invoke_json(author, "save_content", {
                "artifact": {
                    "id": artifact_id,
                    "title": "Multi-copy activity",
                    "mode": "page",
                    "content": canonical_doc,
                }
            })
            assert saved["success"] is True, saved
            published = invoke_json(author, "publish_content", {
                "sourceArtifactRevision": saved["artifactRevision"],
                "artifact": {"id": artifact_id, "title": "Multi-copy activity", "mode": "page"},
                "learnerContent": learner_doc,
                "assessmentTargets": [
                    {
                        "schemaVersion": 2,
                        "targetId": "mcpymcqb0001",
                        "blockId": "mcpymcqb0001",
                        "blockType": "mcq",
                        "interaction": {
                            "kind": "single-select",
                            "options": [{"id": "mcpyopt10001"}, {"id": "mcpyopt10002"}],
                        },
                        "assessment": {
                            "kind": "single-select",
                            "correctOptionId": "mcpyopt10001",
                            "feedbackByOptionId": {
                                "mcpyopt10001": rich_feedback(secret_feedback_1 + "_OPTION"),
                            },
                            "summaryFeedback": rich_feedback(secret_feedback_1),
                        },
                        "settings": {
                            "feedbackMode": "on_submit",
                            "isGraded": True,
                            "showAnswer": False,
                            "points": 1,
                            "maxAttempts": 2,
                        },
                    },
                    {
                        "schemaVersion": 2,
                        "targetId": "mcpymcqb0002",
                        "blockId": "mcpymcqb0002",
                        "blockType": "mcq",
                        "interaction": {
                            "kind": "single-select",
                            "options": [{"id": "mcpyopt20001"}, {"id": "mcpyopt20002"}],
                        },
                        "assessment": {
                            "kind": "single-select",
                            "correctOptionId": "mcpyopt20001",
                            "feedbackByOptionId": {
                                "mcpyopt20001": rich_feedback(secret_feedback_2 + "_OPTION"),
                            },
                            "summaryFeedback": rich_feedback(secret_feedback_2),
                        },
                        "settings": {
                            "feedbackMode": "on_submit",
                            "isGraded": True,
                            "showAnswer": False,
                            "points": 1,
                            "maxAttempts": 2,
                        },
                    },
                ],
                "assessmentGroups": [],
            })
            assert published["success"] is True, published

            # Studio view retains canonical author content with private keys and both distinct secrets.
            studio_payload = author.studio_view().json_init_args
            serialized_studio = json.dumps(studio_payload)
            assert "correctOptionId" in serialized_studio
            assert secret_feedback_1 in serialized_studio
            assert secret_feedback_2 in serialized_studio

            # Learner A: student_view withholds canonical artifact, answer keys, and both secrets.
            learner_a = open_for("learner-a")
            initial_student_a = learner_a.student_view().json_init_args
            assert initial_student_a["artifact"]["content"] is None
            assert initial_student_a["learnerPublication"]["status"] == "supported"
            serialized_initial_a = json.dumps(initial_student_a)
            for block_id in ("mcpyflsh0001", "mcpyflsh0002", "mcpymcqb0001", "mcpymcqb0002"):
                assert block_id in serialized_initial_a, block_id
            for forbidden in ("correctOptionId", "feedbackByOptionId", "summaryFeedback", secret_feedback_1, secret_feedback_2):
                assert forbidden not in serialized_initial_a, forbidden

            # Learner A: completes Copy 1 Flashcards only; Copy 1 MCQ right, Copy 2 MCQ wrong.
            invoke_json(learner_a, "save_learner_activity", {
                "artifactId": artifact_id,
                "blockId": "mcpyflsh0001",
                "record": {"activityKind": "flashcard", "data": {"flipped": {"c1": True}}, "completed": True},
            })
            sa1 = invoke_json(learner_a, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:mcpymcqb0001",
                "targetId": "mcpymcqb0001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "mcpyopt10001"},
                "expectedAttemptNumber": 0,
            })
            sa2 = invoke_json(learner_a, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:mcpymcqb0002",
                "targetId": "mcpymcqb0002",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "mcpyopt20002"},
                "expectedAttemptNumber": 0,
            })
            assert sa1["problem"]["submissionResult"]["isCorrect"] is True, sa1
            assert sa2["problem"]["submissionResult"]["isCorrect"] is False, sa2
            for forbidden in ("correctOptionId", secret_feedback_1, secret_feedback_2):
                assert forbidden not in json.dumps(sa1), forbidden
                assert forbidden not in json.dumps(sa2), forbidden
            assert learner_a.get_score().raw_earned == 0.5
            assert learner_a.get_score().raw_possible == 1.0

            # Learner B: student_view withholds keys/feedback, starts clean, completes Copy 2 Flashcards only; Copy 1 MCQ wrong, Copy 2 MCQ right.
            learner_b = open_for("learner-b")
            initial_student_b = learner_b.student_view().json_init_args
            assert initial_student_b["artifact"]["content"] is None
            serialized_initial_b = json.dumps(initial_student_b)
            for forbidden in ("correctOptionId", "feedbackByOptionId", "summaryFeedback", secret_feedback_1, secret_feedback_2):
                assert forbidden not in serialized_initial_b, forbidden
            assert initial_student_b["learnerActivitySnapshot"]["activities"] == {}
            assert initial_student_b["assessmentSnapshot"]["problems"] == {}
            assert invoke_json(learner_b, "load_learner_activity", {"artifactId": artifact_id})["activities"] == {}
            invoke_json(learner_b, "save_learner_activity", {
                "artifactId": artifact_id,
                "blockId": "mcpyflsh0002",
                "record": {"activityKind": "flashcard", "data": {"flipped": {"c2": True}}, "completed": True},
            })
            sb1 = invoke_json(learner_b, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:mcpymcqb0001",
                "targetId": "mcpymcqb0001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "mcpyopt10002"},
                "expectedAttemptNumber": 0,
            })
            sb2 = invoke_json(learner_b, "submit_assessment", {
                "problemId": f"artifact:{artifact_id}/block:mcpymcqb0002",
                "targetId": "mcpymcqb0002",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "mcpyopt20001"},
                "expectedAttemptNumber": 0,
            })
            assert sb1["problem"]["submissionResult"]["isCorrect"] is False, sb1
            assert sb2["problem"]["submissionResult"]["isCorrect"] is True, sb2
            for forbidden in ("correctOptionId", secret_feedback_1, secret_feedback_2):
                assert forbidden not in json.dumps(sb1), forbidden
                assert forbidden not in json.dumps(sb2), forbidden

            # Reload both learners from shared KVS and prove 2-copy x 2-learner isolation and continued withholding on student_view.
            la_reopened = open_for("learner-a")
            lb_reopened = open_for("learner-b")
            la_view = la_reopened.student_view().json_init_args
            lb_view = lb_reopened.student_view().json_init_args
            for reopened_view in (la_view, lb_view):
                assert reopened_view["artifact"]["content"] is None
                serialized_reopened = json.dumps(reopened_view)
                for forbidden in ("correctOptionId", "feedbackByOptionId", "summaryFeedback", secret_feedback_1, secret_feedback_2):
                    assert forbidden not in serialized_reopened, forbidden
            assert set(la_view["learnerActivitySnapshot"]["activities"].keys()) == {"mcpyflsh0001"}
            assert set(lb_view["learnerActivitySnapshot"]["activities"].keys()) == {"mcpyflsh0002"}
            assert la_view["assessmentSnapshot"]["problems"]["mcpymcqb0001"]["submissionResult"]["isCorrect"] is True
            assert la_view["assessmentSnapshot"]["problems"]["mcpymcqb0002"]["submissionResult"]["isCorrect"] is False
            assert lb_view["assessmentSnapshot"]["problems"]["mcpymcqb0001"]["submissionResult"]["isCorrect"] is False
            assert lb_view["assessmentSnapshot"]["problems"]["mcpymcqb0002"]["submissionResult"]["isCorrect"] is True
            la_acts = invoke_json(la_reopened, "load_learner_activity", {"artifactId": artifact_id})["activities"]
            lb_acts = invoke_json(lb_reopened, "load_learner_activity", {"artifactId": artifact_id})["activities"]
            assert set(la_acts.keys()) == {"mcpyflsh0001"}, la_acts
            assert set(lb_acts.keys()) == {"mcpyflsh0002"}, lb_acts
            la_snap = la_reopened._assessment_snapshot()
            lb_snap = lb_reopened._assessment_snapshot()
            assert la_snap["problems"]["mcpymcqb0001"]["submissionResult"]["isCorrect"] is True
            assert la_snap["problems"]["mcpymcqb0002"]["submissionResult"]["isCorrect"] is False
            assert lb_snap["problems"]["mcpymcqb0001"]["submissionResult"]["isCorrect"] is False
            assert lb_snap["problems"]["mcpymcqb0002"]["submissionResult"]["isCorrect"] is True
            assert la_reopened.get_score().raw_earned == 0.5
            assert lb_reopened.get_score().raw_earned == 0.5
            print("REAL_XBLOCK_MULTI_COPY_ISOLATION_OK")
            """
        )

        result = subprocess.run(
            [sys.executable, "-c", probe],
            cwd=str(ADAPTER_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            result.returncode,
            0,
            msg=f"Real XBlock multi-copy isolation probe failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}",
        )
        self.assertIn("REAL_XBLOCK_MULTI_COPY_ISOLATION_OK", result.stdout)

    def test_enforces_xblock_unit_component_placement_boundary(self):
        pyproject = tomllib.loads((ADAPTER_ROOT / "pyproject.toml").read_text(encoding="utf8"))
        self.assertEqual(
            pyproject["project"]["entry-points"]["xblock.v1"],
            {"scaffold": "scaffold_xblock:ScaffoldXBlock"},
        )
        # XBlock exposes student_view and studio_view for Course Unit component delivery only.
        self.assertTrue(callable(getattr(scaffold.ScaffoldXBlock, "student_view", None)))
        self.assertTrue(callable(getattr(scaffold.ScaffoldXBlock, "studio_view", None)))
        self.assertIsNone(getattr(scaffold.ScaffoldXBlock, "public_view", None))
        self.assertIsNone(getattr(scaffold.ScaffoldXBlock, "embed_view", None))

        studio_app = (
            ADAPTER_ROOT / "frontend" / "src" / "inner" / "XBlockStudioApp.tsx"
        ).read_text(encoding="utf8")
        self.assertIn("activityCreation: true", studio_app)
        self.assertIn("creationCapabilities={xblockCreationCapabilities}", studio_app)


if __name__ == "__main__":
    unittest.main()
