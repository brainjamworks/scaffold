import json
import re
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch


def _install_xblock_stubs():
    if "xblock" in sys.modules:
        return

    class Field:
        def __init__(self, *args, **kwargs):
            pass

    class Scope:
        content = "content"
        settings = "settings"
        user_state = "user_state"

    class XBlock:
        @classmethod
        def needs(cls, *_services):
            return lambda target: target

        @classmethod
        def wants(cls, *_services):
            return lambda target: target

        @staticmethod
        def json_handler(fn):
            return fn

    class ScorableXBlockMixin:
        pass

    class Score:
        def __init__(self, raw_earned, raw_possible):
            self.raw_earned = raw_earned
            self.raw_possible = raw_possible

    class Fragment:
        def __init__(self, content=""):
            self.content = content
            self.css = []
            self.js = []
            self.initialized = []

        def add_css(self, css):
            self.css.append(css)

        def add_javascript(self, js):
            self.js.append(js)

        def initialize_js(self, name, payload=None):
            self.initialized.append((name, payload))

    xblock_mod = types.ModuleType("xblock")
    core_mod = types.ModuleType("xblock.core")
    core_mod.XBlock = XBlock
    fields_mod = types.ModuleType("xblock.fields")
    fields_mod.Float = Field
    fields_mod.Integer = Field
    fields_mod.Scope = Scope
    fields_mod.String = Field
    scorable_mod = types.ModuleType("xblock.scorable")
    scorable_mod.ScorableXBlockMixin = ScorableXBlockMixin
    scorable_mod.Score = Score
    fragment_mod = types.ModuleType("xblock.fragment")
    fragment_mod.Fragment = Fragment

    sys.modules["xblock"] = xblock_mod
    sys.modules["xblock.core"] = core_mod
    sys.modules["xblock.fields"] = fields_mod
    sys.modules["xblock.scorable"] = scorable_mod
    sys.modules["xblock.fragment"] = fragment_mod


_install_xblock_stubs()

from scaffold_xblock import media_store, scaffold, views  # noqa: E402
from scaffold_xblock.state import artifact_revision  # noqa: E402
from scaffold_xblock.validation import content_save, course_requirement, publication  # noqa: E402


REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_COURSE_DOCUMENT = REPO_ROOT / "packages/contracts/src/course-document.ts"

ACTIVE_MCQ_ID = "v5mcqact0001"
INACTIVE_MCQ_ID = "v5mcqhid0001"
ACTIVE_CHECKLIST_ID = "v5chkact0001"
INACTIVE_CHECKLIST_ID = "v5chkhid0001"
INACTIVE_FLASHCARD_ID = "v5flshid0001"

NARRATION_MEDIA_ID = "v5-narration-audio.mp3"
ACTIVE_LAYER_MEDIA_ID = "v5-active-layer-image.png"
INACTIVE_LAYER_MEDIA_ID = "v5-inactive-layer-image.png"


class _FragmentRecorder:
    def __init__(self, content=""):
        self.content = content
        self.css = []
        self.js = []
        self.initialized = []

    def add_css(self, css):
        self.css.append(css)

    def add_javascript(self, js):
        self.js.append(js)

    def initialize_js(self, name, payload=None):
        self.initialized.append((name, payload))


class _FakeRuntime:
    def __init__(self):
        self.course_id = "course-v1:Test+V5+2026"
        self.published_events = []

    def local_resource_url(self, _block, path):
        return "/resource/" + path

    def service(self, _block, name):
        if name == "studio_user_permissions":
            return types.SimpleNamespace(can_write=lambda _course_key: True)
        return None

    def publish(self, _block, event_type, event):
        self.published_events.append((event_type, event))


def _make_block():
    block = scaffold.ScaffoldXBlock()
    block.runtime = _FakeRuntime()
    block.scope_ids = types.SimpleNamespace(usage_id="usage-v5")
    block.location = types.SimpleNamespace(course_key="course-v1:Test+V5+2026")
    block.display_name = "V5 Layer Lesson"
    block.artifact_json = ""
    block.learner_content_json = ""
    block.assessment_targets_json = "[]"
    block.assessment_groups_json = "[]"
    block.assessment_snapshot_json = ""
    block.assessment_grade_changed_at = ""
    block.assessment_grade_delivery_json = ""
    block.learner_activity_snapshot_json = ""
    block.attempts_count = 0
    block.current_score = 0.0
    block.weight = 1.0
    return block


def _rich_feedback(text):
    return {
        "kind": "rich-text",
        "document": {
            "type": "doc",
            "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}],
        },
    }


def _mcq_node(block_id, choice_a, choice_b, correct_choice, secret_feedback, include_private=True):
    attrs = {
        "id": block_id,
        "settings": {
            "feedbackMode": "on_submit",
            "isGraded": True,
            "showAnswer": True,
            "points": 2,
            "maxAttempts": 2,
        },
    }
    if include_private:
        attrs["assessment"] = {
            "correctOptionId": correct_choice,
            "feedbackByOptionId": {
                correct_choice: _rich_feedback(secret_feedback + "_OPTION"),
            },
            "summaryFeedback": _rich_feedback(secret_feedback),
        }
    return {
        "type": "mcq",
        "attrs": attrs,
        "content": [
            {
                "type": "assessment_prompt",
                "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Prompt"}]}],
            },
            {
                "type": "assessment_choices_group",
                "content": [
                    {"type": "selectable_choice", "attrs": {"id": choice_a}},
                    {"type": "selectable_choice", "attrs": {"id": choice_b}},
                ],
            },
            {
                "type": "assessment_actions_group",
                "content": [
                    {
                        "type": "assessment_hints_group",
                        "content": [
                            {
                                "type": "assessment_hint",
                                "content": [
                                    {
                                        "type": "paragraph",
                                        "content": [{"type": "text", "text": "Hint 1"}],
                                    },
                                ],
                            },
                        ],
                    },
                    {"type": "assessment_summary_feedback"},
                ],
            },
        ],
    }


def _v6_layer_document(schema_version=6, extra_course_attrs=None, include_private=True):
    course_attrs = {
        "id": "v5course0001",
        "schemaVersion": schema_version,
        "mode": "slideshow",
        "surfaceSize": "16x9",
        "overflowMode": "clip",
        "theme": {
            "schemaVersion": 1,
            "design": {"id": "editorial", "revision": "1"},
            "colourSystem": {"id": "studio", "revision": "1"},
            "overrides": {},
        },
        "presentation": {
            "schemaVersion": 1,
            "autoAdvance": False,
            "allowPrevious": True,
            "surfaces": [
                {
                    "surfaceId": "v5surface001",
                    "durationMs": 6000,
                    "narration": {
                        "source": {
                            "mode": "managed",
                            "mediaId": NARRATION_MEDIA_ID,
                        },
                    },
                    "layerTracks": [
                        {
                            "ownerId": "v5regionpr01",
                            "initialLayerId": "v5layeract01",
                            "switches": [
                                {
                                    "id": "v5switch0001",
                                    "atMs": 3000,
                                    "layerId": "v5layerhid01",
                                },
                            ],
                        },
                    ],
                    "actions": [],
                },
            ],
        },
    }
    if extra_course_attrs:
        course_attrs.update(extra_course_attrs)
    return {
        "type": "doc",
        "content": [
            {
                "type": "courseDocument",
                "attrs": course_attrs,
                "content": [
                    {
                        "type": "courseSection",
                        "attrs": {"id": "v5section001", "title": "Layers section"},
                    },
                    {
                        "type": "surface",
                        "attrs": {
                            "id": "v5surface001",
                            "variant": "slide-two-columns",
                            "settings": {
                                "verticalPosition": "top",
                                "header": {"enabled": False},
                                "footer": {"enabled": False},
                                "slideTitle": {"enabled": True},
                                "orientation": "default",
                                "proportion": "equal",
                            },
                        },
                        "content": [
                            {
                                "type": "slide_title",
                                "attrs": {"id": "v5slidetit01"},
                                "content": [{"type": "text", "text": "V5 Layer Fixture"}],
                            },
                            {
                                "type": "region",
                                "attrs": {"id": "v5regionpr01", "role": "primary"},
                                "content": [
                                    {
                                        "type": "layer",
                                        "attrs": {"id": "v5layeract01"},
                                        "content": [
                                            {
                                                "type": "image_block",
                                                "attrs": {
                                                    "id": "v5imgact0001",
                                                    "data": {
                                                        "mode": "managed",
                                                        "mediaId": ACTIVE_LAYER_MEDIA_ID,
                                                        "alt": "Active layer image",
                                                    },
                                                },
                                            },
                                            {
                                                "type": "checklist",
                                                "attrs": {
                                                    "id": ACTIVE_CHECKLIST_ID,
                                                    "data": {
                                                        "type": "checklist",
                                                        "showProgress": True,
                                                        "showReset": True,
                                                    },
                                                },
                                            },
                                        ],
                                    },
                                    {
                                        "type": "layer",
                                        "attrs": {"id": "v5layerhid01"},
                                        "content": [
                                            {
                                                "type": "grid",
                                                "attrs": {
                                                    "id": "v5gridhid001",
                                                    "columnWidths": [1, 1],
                                                },
                                                "content": [
                                                    {
                                                        "type": "cell",
                                                        "attrs": {
                                                            "id": "v5cellhid001",
                                                            "verticalPosition": "top",
                                                        },
                                                        "content": [
                                                            {
                                                                "type": "layer",
                                                                "attrs": {"id": "v5laycel0001"},
                                                                "content": [
                                                                    _mcq_node(
                                                                        INACTIVE_MCQ_ID,
                                                                        "v5opthid0001",
                                                                        "v5opthid0002",
                                                                        "v5opthid0002",
                                                                        "SECRET_INACTIVE_FEEDBACK",
                                                                        include_private=include_private,
                                                                    ),
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                    {
                                                        "type": "cell",
                                                        "attrs": {
                                                            "id": "v5cellhid002",
                                                            "verticalPosition": "top",
                                                        },
                                                        "content": [
                                                            {
                                                                "type": "layer",
                                                                "attrs": {"id": "v5laycel0002"},
                                                                "content": [
                                                                    {
                                                                        "type": "image_block",
                                                                        "attrs": {
                                                                            "id": "v5imghid0001",
                                                                            "data": {
                                                                                "mode": "managed",
                                                                                "mediaId": INACTIVE_LAYER_MEDIA_ID,
                                                                                "alt": "Inactive layer image",
                                                                            },
                                                                        },
                                                                    },
                                                                    {
                                                                        "type": "checklist",
                                                                        "attrs": {
                                                                            "id": INACTIVE_CHECKLIST_ID,
                                                                            "data": {
                                                                                "type": "checklist",
                                                                                "showProgress": True,
                                                                                "showReset": True,
                                                                            },
                                                                        },
                                                                    },
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                ],
                                            },
                                        ],
                                    },
                                ],
                            },
                            {
                                "type": "region",
                                "attrs": {"id": "v5regionse01", "role": "secondary"},
                                "content": [
                                    {
                                        "type": "layer",
                                        "attrs": {"id": "v5layersec01"},
                                        "content": [
                                            _mcq_node(
                                                ACTIVE_MCQ_ID,
                                                "v5optact0001",
                                                "v5optact0002",
                                                "v5optact0001",
                                                "SECRET_ACTIVE_FEEDBACK",
                                                include_private=include_private,
                                            ),
                                        ],
                                    },
                                    {
                                        "type": "layer",
                                        "attrs": {"id": "v5layersec02"},
                                        "content": [
                                            {
                                                "type": "flashcard",
                                                "attrs": {
                                                    "id": INACTIVE_FLASHCARD_ID,
                                                    "data": {
                                                        "type": "flashcard",
                                                        "shuffle": False,
                                                    },
                                                },
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    }


def _target_for(target_id, choice_a, choice_b, correct_choice, secret_feedback):
    return {
        "schemaVersion": 2,
        "targetId": target_id,
        "blockId": target_id,
        "blockType": "mcq",
        "interaction": {
            "kind": "single-select",
            "options": [{"id": choice_a}, {"id": choice_b}],
        },
        "assessment": {
            "kind": "single-select",
            "correctOptionId": correct_choice,
            "feedbackByOptionId": {
                correct_choice: _rich_feedback(secret_feedback + "_OPTION"),
            },
            "summaryFeedback": _rich_feedback(secret_feedback),
        },
        "settings": {
            "feedbackMode": "on_submit",
            "isGraded": True,
            "showAnswer": True,
            "points": 2,
            "maxAttempts": 2,
        },
    }


class XBlockDocumentFormatV5Test(unittest.TestCase):
    def test_contracts_document_format_version_parity(self):
        if not CONTRACTS_COURSE_DOCUMENT.is_file():
            self.skipTest("Monorepo contracts source not present in isolated package")
        source = CONTRACTS_COURSE_DOCUMENT.read_text(encoding="utf8")
        match = re.search(
            r"export const SCAFFOLD_DOCUMENT_FORMAT_VERSION = (\d+);",
            source,
        )
        self.assertIsNotNone(match)
        contracts_version = int(match.group(1))
        self.assertEqual(
            course_requirement.SCAFFOLD_DOCUMENT_FORMAT_VERSION,
            contracts_version,
        )
        empty_doc = scaffold._create_empty_course_document("slideshow")
        self.assertEqual(
            empty_doc["content"][0]["attrs"]["schemaVersion"],
            contracts_version,
        )

    def test_alpha_format_classification_matrix(self):
        base_artifact = {
            "id": "usage-v5",
            "title": "V6 Layer Lesson",
            "mode": "slideshow",
        }

        for older_version in (1, 3, 4, 5):
            for legacy_attrs in (
                None,
                {"requiresScaffoldPlus": False},
                {"requiresScaffoldPlus": True},
            ):
                doc = _v6_layer_document(
                    schema_version=older_version,
                    extra_course_attrs=legacy_attrs,
                )
                access = course_requirement.classify_artifact_access({**base_artifact, "content": doc})
                self.assertEqual(access["status"], "unsupported-core-format")
                self.assertEqual(access["documentVersion"], older_version)
                self.assertEqual(access["supportedVersion"], 6)
                refusal = course_requirement.learner_publication_for_artifact_refusal(access)
                self.assertEqual(
                    refusal,
                    {
                        "status": "unsupported-core-format",
                        "documentVersion": older_version,
                        "supportedVersion": 6,
                        "message": (
                            "Scaffold document format v%d is older than this runtime supports."
                            % older_version
                        ),
                    },
                )

        current_doc = course_requirement.classify_artifact_access(
            {**base_artifact, "content": _v6_layer_document(schema_version=6)},
        )
        self.assertEqual(current_doc["status"], "supported")

        # v6 drafts carrying removed legacy flags (false or true) are strictly invalid.
        for legacy_flag in (False, True):
            legacy_flagged = course_requirement.classify_artifact_access(
                {
                    **base_artifact,
                    "content": _v6_layer_document(
                        schema_version=6,
                        extra_course_attrs={"requiresScaffoldPlus": legacy_flag},
                    ),
                },
            )
            self.assertEqual(legacy_flagged["status"], "invalid")

        future = course_requirement.classify_artifact_access(
            {
                **base_artifact,
                "content": _v6_layer_document(schema_version=7),
            },
        )
        self.assertEqual(future["status"], "unsupported-core-format")
        self.assertEqual(future["documentVersion"], 7)
        self.assertEqual(future["supportedVersion"], 6)
        self.assertEqual(
            course_requirement.learner_publication_for_artifact_refusal(future)["message"],
            "Scaffold document format v7 is newer than this runtime supports.",
        )

        malformed_cases = [
            {"type": "not-doc", "content": []},
            {"type": "doc", "content": []},
            {"type": "doc", "content": [{"type": "courseDocument", "attrs": {}}]},
            {
                "type": "doc",
                "content": [{"type": "courseDocument", "attrs": {"schemaVersion": True}}],
            },
            {
                "type": "doc",
                "content": [{"type": "courseDocument", "attrs": {"schemaVersion": 0}}],
            },
            {
                "type": "doc",
                "content": [{"type": "courseDocument", "attrs": {"schemaVersion": -1}}],
            },
            {
                "type": "doc",
                "content": [{"type": "courseDocument", "attrs": {"schemaVersion": "6"}}],
            },
            {
                "type": "doc",
                "content": [
                    {
                        "type": "courseDocument",
                        "attrs": {"schemaVersion": 6, "mode": "page"},
                    },
                ],
            },
        ]
        for malformed in malformed_cases:
            access = course_requirement.classify_artifact_access(
                {**base_artifact, "content": malformed},
            )
            self.assertEqual(access["status"], "invalid", msg=repr(malformed))

    def test_v6_layer_fixture_traversal_media_publication_grading_and_activity(self):
        block = _make_block()
        canonical_doc = _v6_layer_document(include_private=True)
        learner_doc = _v6_layer_document(include_private=False)

        # Older (including v5) and future (v7) formats are refused on save_content.
        for bad_version in (4, 5, 7):
            bad_save = block.save_content(
                {
                    "artifact": {
                        "id": "usage-v5",
                        "title": "V6 Layer Lesson",
                        "mode": "slideshow",
                        "content": _v6_layer_document(schema_version=bad_version),
                    },
                },
            )
            self.assertFalse(bad_save["success"])
            self.assertIn("not supported", bad_save["error"])

        # Legacy flags on v6 drafts are refused on save_content.
        for legacy_flag in (False, True):
            legacy_save = block.save_content(
                {
                    "artifact": {
                        "id": "usage-v5",
                        "title": "V6 Layer Lesson",
                        "mode": "slideshow",
                        "content": _v6_layer_document(
                            schema_version=6,
                            extra_course_attrs={"requiresScaffoldPlus": legacy_flag},
                        ),
                    },
                },
            )
            self.assertFalse(legacy_save["success"])

        # Current v6 Layer-bearing canonical draft saves cleanly.
        saved = block.save_content(
            {
                "artifact": {
                    "id": "usage-v5",
                    "title": "V6 Layer Lesson",
                    "mode": "slideshow",
                    "content": canonical_doc,
                },
            },
        )
        self.assertTrue(saved["success"])
        revision = saved["artifactRevision"]

        # Media traversal extracts active Layer, inactive Layer, AND presentation narration media.
        self.assertEqual(
            media_store.media_ids_from_content(canonical_doc),
            sorted([NARRATION_MEDIA_ID, ACTIVE_LAYER_MEDIA_ID, INACTIVE_LAYER_MEDIA_ID]),
        )
        self.assertEqual(
            media_store.media_ids_from_content(learner_doc),
            sorted([NARRATION_MEDIA_ID, ACTIVE_LAYER_MEDIA_ID, INACTIVE_LAYER_MEDIA_ID]),
        )

        targets = [
            _target_for(
                ACTIVE_MCQ_ID,
                "v5optact0001",
                "v5optact0002",
                "v5optact0001",
                "SECRET_ACTIVE_FEEDBACK",
            ),
            _target_for(
                INACTIVE_MCQ_ID,
                "v5opthid0001",
                "v5opthid0002",
                "v5opthid0002",
                "SECRET_INACTIVE_FEEDBACK",
            ),
        ]

        # Publication rejects older v5 learnerContent and legacy publication artifact flags.
        bad_pub = block.publish_content(
            {
                "sourceArtifactRevision": revision,
                "artifact": {
                    "id": "usage-v5",
                    "title": "V6 Layer Lesson",
                    "mode": "slideshow",
                },
                "learnerContent": _v6_layer_document(schema_version=5, include_private=False),
                "assessmentTargets": targets,
                "assessmentGroups": [],
            },
        )
        self.assertFalse(bad_pub["success"])
        self.assertTrue(bad_pub["error"].startswith("invalid-publication: "))

        for legacy_flag in (False, True):
            legacy_meta_pub = block.publish_content(
                {
                    "sourceArtifactRevision": revision,
                    "artifact": {
                        "id": "usage-v5",
                        "title": "V6 Layer Lesson",
                        "mode": "slideshow",
                        "requiresScaffoldPlus": legacy_flag,
                    },
                    "learnerContent": learner_doc,
                    "assessmentTargets": targets,
                    "assessmentGroups": [],
                },
            )
            self.assertFalse(legacy_meta_pub["success"])
            self.assertTrue(legacy_meta_pub["error"].startswith("invalid-publication: "))

        # Valid v6 Layer-bearing publication activates cleanly.
        published = block.publish_content(
            {
                "sourceArtifactRevision": revision,
                "artifact": {
                    "id": "usage-v5",
                    "title": "V6 Layer Lesson",
                    "mode": "slideshow",
                },
                "learnerContent": learner_doc,
                "assessmentTargets": targets,
                "assessmentGroups": [],
            },
        )
        self.assertTrue(published["success"])

        # Views pre-resolve all media IDs across active Layer, inactive Layer, and narration,
        # and student_view never leaks private draft secrets.
        fake_urls = {
            media_id: "https://cdn.example/" + media_id
            for media_id in (NARRATION_MEDIA_ID, ACTIVE_LAYER_MEDIA_ID, INACTIVE_LAYER_MEDIA_ID)
        }
        with patch.object(scaffold, "Fragment", _FragmentRecorder), patch.object(
            views, "resource_string", return_value="bootstrap"
        ), patch.object(
            views,
            "resolved_media_urls_for_content",
            side_effect=lambda content, _resolver: {
                media_id: fake_urls[media_id]
                for media_id in media_store.media_ids_from_content(content)
            },
        ):
            studio_fragment = block.studio_view()
            student_fragment = block.student_view()

        studio_payload = studio_fragment.initialized[0][1]
        student_payload = student_fragment.initialized[0][1]
        self.assertEqual(studio_payload["artifactAccess"]["status"], "supported")
        self.assertEqual(student_payload["artifactAccess"]["status"], "supported")
        self.assertEqual(studio_payload["resolvedMedia"], fake_urls)
        self.assertEqual(student_payload["resolvedMedia"], fake_urls)
        serialized_student = json.dumps(student_payload)
        self.assertNotIn("SECRET_ACTIVE_FEEDBACK", serialized_student)
        self.assertNotIn("SECRET_INACTIVE_FEEDBACK", serialized_student)
        self.assertNotIn("correctOptionId", serialized_student)

        # Grading, hint reveal, and answer reveal work for BOTH active-layer AND nested
        # inactive-layer graded blocks using stable targetId.
        inactive_submit = block.submit_assessment(
            {
                "problemId": "artifact:usage-v5/block:" + INACTIVE_MCQ_ID,
                "targetId": INACTIVE_MCQ_ID,
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "v5opthid0001"},
                "expectedAttemptNumber": 0,
            },
        )
        self.assertTrue(inactive_submit["success"])
        self.assertFalse(inactive_submit["isCorrect"])

        inactive_reveal = block.reveal_answer(
            {
                "problemId": "artifact:usage-v5/block:" + INACTIVE_MCQ_ID,
                "targetId": INACTIVE_MCQ_ID,
                "interactionKind": "single-select",
            },
        )
        self.assertTrue(inactive_reveal["success"])
        self.assertEqual(inactive_reveal["answerKey"]["correctOptionId"], "v5opthid0002")

        inactive_hint = block.reveal_hint(
            {
                "problemId": "artifact:usage-v5/block:" + INACTIVE_MCQ_ID,
                "targetId": INACTIVE_MCQ_ID,
                "interactionKind": "single-select",
                "hintsShown": 1,
            },
        )
        self.assertTrue(inactive_hint["success"])
        self.assertEqual(inactive_hint["hintsShown"], 1)

        active_submit = block.submit_assessment(
            {
                "problemId": "artifact:usage-v5/block:" + ACTIVE_MCQ_ID,
                "targetId": ACTIVE_MCQ_ID,
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "v5optact0001"},
                "expectedAttemptNumber": 0,
            },
        )
        self.assertTrue(active_submit["success"])
        self.assertTrue(active_submit["isCorrect"])
        self.assertGreater(block.current_score, 0.0)

        # Learner activity traversal authorizes checklist & flashcard in BOTH active & inactive Layers.
        self.assertEqual(
            block._learner_activity_block_ids(),
            {ACTIVE_CHECKLIST_ID, INACTIVE_CHECKLIST_ID, INACTIVE_FLASHCARD_ID},
        )
        saved_inactive_checklist = block.save_learner_activity(
            {
                "artifactId": "usage-v5",
                "blockId": INACTIVE_CHECKLIST_ID,
                "record": {
                    "activityKind": "checklist",
                    "data": {"checked": {"v5chkitm0002": True}, "total": 1},
                    "completed": True,
                },
            },
        )
        self.assertEqual(saved_inactive_checklist["activityKind"], "checklist")
        saved_inactive_flashcard = block.save_learner_activity(
            {
                "artifactId": "usage-v5",
                "blockId": INACTIVE_FLASHCARD_ID,
                "record": {
                    "activityKind": "flashcard",
                    "data": {"mastery": {"v5flscrd0001": "gotIt"}, "total": 1},
                    "completed": True,
                },
            },
        )
        self.assertEqual(saved_inactive_flashcard["activityKind"], "flashcard")

    def test_publish_refuses_stale_stored_v5_canonical_draft(self):
        block = _make_block()
        stale_v5_artifact = {
            "id": "usage-v5",
            "title": "Stale v5 Lesson",
            "mode": "slideshow",
            "content": _v6_layer_document(
                schema_version=5,
                extra_course_attrs={"requiresScaffoldPlus": True},
                include_private=True,
            ),
        }
        block.artifact_json = json.dumps(stale_v5_artifact)
        revision = artifact_revision(block._artifact())

        result = block.publish_content(
            {
                "sourceArtifactRevision": revision,
                "artifact": {
                    "id": "usage-v5",
                    "title": "Stale v5 Lesson",
                    "mode": "slideshow",
                },
                "learnerContent": _v6_layer_document(schema_version=6, include_private=False),
                "assessmentTargets": [],
                "assessmentGroups": [],
            },
        )
        self.assertFalse(result["success"])
        self.assertIn("canonical content format is not supported", result["error"])

    def test_views_refuse_stored_v5_and_v7_content_with_accurate_messages(self):
        for version, expected_age in ((5, "older"), (7, "newer")):
            block = _make_block()
            stored_artifact = {
                "id": "usage-v5",
                "title": "Stored Lesson",
                "mode": "slideshow",
                "content": _v6_layer_document(schema_version=version),
            }
            block.artifact_json = json.dumps(stored_artifact)
            block.learner_content_json = json.dumps(
                {
                    "publicationVersion": 2,
                    "sourceArtifactRevision": "rev-stored",
                    "publishedAt": "2026-10-05T12:00:00Z",
                    "artifact": {
                        "id": "usage-v5",
                        "title": "Stored Lesson",
                        "mode": "slideshow",
                    },
                    "learnerContent": _v6_layer_document(
                        schema_version=version,
                        include_private=False,
                    ),
                },
            )

            with patch.object(scaffold, "Fragment", _FragmentRecorder), patch.object(
                views, "resource_string", return_value="bootstrap"
            ):
                studio_payload = block.studio_view().initialized[0][1]
                student_payload = block.student_view().initialized[0][1]

            self.assertEqual(studio_payload["artifactAccess"]["status"], "unsupported-core-format")
            self.assertEqual(studio_payload["artifactAccess"]["documentVersion"], version)
            self.assertEqual(studio_payload["artifactAccess"]["supportedVersion"], 6)
            self.assertIsNone(studio_payload["artifact"])
            self.assertIsNone(studio_payload["publicationStatus"])
            self.assertEqual(studio_payload["resolvedMedia"], {})

            self.assertEqual(student_payload["artifactAccess"]["status"], "unsupported-core-format")
            self.assertEqual(
                student_payload["learnerPublication"],
                {
                    "status": "unsupported-core-format",
                    "documentVersion": version,
                    "supportedVersion": 6,
                    "message": (
                        "Scaffold document format v%d is %s than this runtime supports."
                        % (version, expected_age)
                    ),
                },
            )
            self.assertIsNone(student_payload["artifact"])
            self.assertEqual(student_payload["resolvedMedia"], {})
            self.assertNotIn("assessmentSnapshot", student_payload)
            self.assertNotIn("learnerActivitySnapshot", student_payload)

    def test_student_view_refuses_historical_v1_publication_envelopes(self):
        for legacy_flag in (False, True):
            block = _make_block()
            block.learner_content_json = json.dumps(
                {
                    "publicationVersion": 1,
                    "sourceArtifactRevision": "rev-v1",
                    "publishedAt": "2026-10-05T12:00:00Z",
                    "artifact": {
                        "id": "usage-v5",
                        "title": "Historical v1 Publication",
                        "mode": "slideshow",
                        "requiresScaffoldPlus": legacy_flag,
                    },
                    "learnerContent": _v6_layer_document(
                        schema_version=5,
                        extra_course_attrs={"requiresScaffoldPlus": legacy_flag},
                        include_private=False,
                    ),
                },
            )

            with patch.object(scaffold, "Fragment", _FragmentRecorder), patch.object(
                views, "resource_string", return_value="bootstrap"
            ):
                student_payload = block.student_view().initialized[0][1]

            self.assertEqual(student_payload["artifactAccess"]["status"], "invalid")
            self.assertEqual(student_payload["learnerPublication"]["status"], "invalid")
            self.assertIsNone(student_payload["artifact"])
            self.assertEqual(student_payload["resolvedMedia"], {})
            self.assertNotIn("assessmentSnapshot", student_payload)
            self.assertNotIn("learnerActivitySnapshot", student_payload)

    def test_create_artifact_produces_supported_v6_document(self):
        block = _make_block()
        created = block.create_artifact({"mode": "slideshow"})
        self.assertTrue(created["success"])
        self.assertEqual(
            created["artifact"]["content"]["content"][0]["attrs"]["schemaVersion"],
            course_requirement.SCAFFOLD_DOCUMENT_FORMAT_VERSION,
        )
        self.assertNotIn(
            "requiresScaffoldPlus",
            created["artifact"]["content"]["content"][0]["attrs"],
        )
        self.assertEqual(
            course_requirement.classify_artifact_access(created["artifact"])["status"],
            "supported",
        )


if __name__ == "__main__":
    unittest.main()
