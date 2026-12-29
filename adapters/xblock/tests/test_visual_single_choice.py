import importlib
import sys
import types
import unittest
from pathlib import Path


ADAPTER_ROOT = Path(__file__).resolve().parents[1]
PACKAGE_ROOT = ADAPTER_ROOT / "scaffold_xblock"


def load_scaffold_module(module_name):
    if "scaffold_xblock" not in sys.modules:
        package = types.ModuleType("scaffold_xblock")
        package.__path__ = [str(PACKAGE_ROOT)]
        sys.modules["scaffold_xblock"] = package
    if str(ADAPTER_ROOT) not in sys.path:
        sys.path.insert(0, str(ADAPTER_ROOT))
    return importlib.import_module("scaffold_xblock.%s" % module_name)


def build_v6_visual_mcq_doc(include_private_assessment):
    mcq_attrs = {
        "id": "mcq___vis001",
        "settings": {
            "feedbackMode": "on_submit",
            "isGraded": True,
            "showAnswer": True,
            "choiceLayout": "visual-cards",
            "points": 2,
            "maxAttempts": 2,
        },
    }
    if include_private_assessment:
        mcq_attrs["assessment"] = {
            "correctOptionId": "option_00001",
            "feedbackByOptionId": {
                "option_00001": {
                    "kind": "rich-text",
                    "document": {
                        "type": "doc",
                        "content": [
                            {
                                "type": "paragraph",
                                "content": [
                                    {"type": "text", "text": "Both branches share full voltage."}
                                ],
                            }
                        ],
                    },
                },
                "option_00003": {
                    "kind": "rich-text",
                    "document": {
                        "type": "doc",
                        "content": [
                            {
                                "type": "paragraph",
                                "content": [
                                    {"type": "text", "text": "An open switch breaks current flow."}
                                ],
                            }
                        ],
                    },
                },
            },
            "summaryFeedback": {
                "kind": "rich-text",
                "document": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                {"type": "text", "text": "Compare current paths in each circuit."}
                            ],
                        }
                    ],
                },
            },
        }

    return {
        "type": "doc",
        "content": [
            {
                "type": "courseDocument",
                "attrs": {
                    "id": "doc___vis001",
                    "schemaVersion": 6,
                    "mode": "page",
                    "surfaceSize": "fluid",
                    "overflowMode": "grow",
                    "theme": {
                        "schemaVersion": 1,
                        "design": {"id": "scaffold-flow", "revision": "1"},
                        "colourSystem": {"id": "scaffold-indigo", "revision": "1"},
                        "overrides": {},
                    },
                },
                "content": [
                    {
                        "type": "surface",
                        "attrs": {"id": "surf__vis001", "variant": "page-default"},
                        "content": [
                            {
                                "type": "mcq",
                                "attrs": mcq_attrs,
                                "content": [
                                    {
                                        "type": "assessment_choices_group",
                                        "attrs": {"id": "grp___vis001"},
                                        "content": [
                                            {
                                                "type": "selectable_choice",
                                                "attrs": {
                                                    "id": "option_00003",
                                                    "media": {
                                                        "mode": "external",
                                                        "src": "https://images.example.test/open.png",
                                                        "alt": "Open switch diagram",
                                                    },
                                                },
                                            },
                                            {
                                                "type": "selectable_choice",
                                                "attrs": {
                                                    "id": "option_00001",
                                                    "media": {
                                                        "mode": "managed",
                                                        "mediaId": "media-parallel-1",
                                                        "alt": "Parallel circuit diagram",
                                                    },
                                                },
                                            },
                                        ],
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
        ],
    }


VISUAL_MCQ_TARGET = {
    "schemaVersion": 2,
    "targetId": "mcq___vis001",
    "blockId": "mcq___vis001",
    "blockType": "mcq",
    "interaction": {
        "kind": "single-select",
        "options": [
            {"id": "option_00003", "label": "Open switch diagram"},
            {"id": "option_00001", "label": "Parallel circuit diagram"},
        ],
    },
    "assessment": {
        "kind": "single-select",
        "correctOptionId": "option_00001",
        "feedbackByOptionId": {
            "option_00001": {
                "kind": "rich-text",
                "document": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                {"type": "text", "text": "Both branches share full voltage."}
                            ],
                        }
                    ],
                },
            },
            "option_00003": {
                "kind": "rich-text",
                "document": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                {"type": "text", "text": "An open switch breaks current flow."}
                            ],
                        }
                    ],
                },
            },
        },
        "summaryFeedback": {
            "kind": "rich-text",
            "document": {
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [
                            {"type": "text", "text": "Compare current paths in each circuit."}
                        ],
                    }
                ],
            },
        },
    },
    "settings": {
        "feedbackMode": "on_submit",
        "isGraded": True,
        "showAnswer": True,
        "points": 2,
        "maxAttempts": 2,
    },
}


class VisualSingleChoiceAdapterTest(unittest.TestCase):
    def test_v6_visual_single_choice_publication_and_grading_lifecycle(self):
        publication = load_scaffold_module("validation.publication")
        assessment = load_scaffold_module("assessment")

        artifact_id = "artifact-visual-1"
        canonical_artifact = {
            "id": artifact_id,
            "title": "Visual Single Choice",
            "mode": "page",
            "content": build_v6_visual_mcq_doc(include_private_assessment=True),
        }
        learner_content = build_v6_visual_mcq_doc(include_private_assessment=False)

        validated = publication.validate_publication_payload(
            {
                "sourceArtifactRevision": "rev-visual-1",
                "artifact": {
                    "id": artifact_id,
                    "title": "Visual Single Choice",
                    "mode": "page",
                },
                "learnerContent": learner_content,
                "assessmentTargets": [VISUAL_MCQ_TARGET],
                "assessmentGroups": [],
            },
            canonical_artifact,
            artifact_id,
            {"page", "slideshow", "branching"},
        )
        self.assertEqual(len(validated["assessment_targets"]), 1)

        problem_id = "artifact:%s/block:mcq___vis001" % artifact_id

        # Private answer key cannot be revealed before any submission.
        before_reveal = assessment.reveal_answer(
            {
                "problemId": problem_id,
                "targetId": "mcq___vis001",
                "interactionKind": "single-select",
            },
            validated["assessment_targets"],
            validated["assessment_groups"],
            artifact_id,
            {},
        )
        self.assertFalse(before_reveal["success"])
        self.assertEqual(before_reveal["error"], "answer reveal unavailable")

        # Attempt 1: wrong option on reordered visual cards.
        wrong = assessment.grade_assessment_request(
            {
                "problemId": problem_id,
                "targetId": "mcq___vis001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "option_00003"},
                "expectedAttemptNumber": 0,
            },
            "submit",
            validated["assessment_targets"],
            artifact_id,
            0,
            persist=True,
            assessment_groups=validated["assessment_groups"],
        )
        self.assertTrue(wrong["response"]["success"])
        self.assertFalse(wrong["response"]["isCorrect"])
        self.assertEqual(wrong["response"]["score"]["scaled"], 0)
        self.assertEqual(
            wrong["response"]["items"]["option_00003"]["given"],
            True,
        )

        # Attempt 2: right option on retry.
        right = assessment.grade_assessment_request(
            {
                "problemId": problem_id,
                "targetId": "mcq___vis001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "option_00001"},
                "expectedAttemptNumber": 1,
            },
            "submit",
            validated["assessment_targets"],
            artifact_id,
            1,
            persist=True,
            assessment_groups=validated["assessment_groups"],
        )
        self.assertTrue(right["response"]["success"])
        self.assertTrue(right["response"]["isCorrect"])
        self.assertEqual(right["response"]["score"]["scaled"], 1)

        # Attempt 3: exhausted attempts rejected.
        exhausted = assessment.grade_assessment_request(
            {
                "problemId": problem_id,
                "targetId": "mcq___vis001",
                "interactionKind": "single-select",
                "response": {"kind": "single-select", "optionId": "option_00001"},
                "expectedAttemptNumber": 2,
            },
            "submit",
            validated["assessment_targets"],
            artifact_id,
            2,
            persist=True,
            assessment_groups=validated["assessment_groups"],
        )
        self.assertFalse(exhausted["response"]["success"])
        self.assertEqual(exhausted["response"]["error"], "maximum attempts exceeded")

        # After an incorrect submission, authorized reveal returns the trusted single-select answer key.
        after_reveal = assessment.reveal_answer(
            {
                "problemId": problem_id,
                "targetId": "mcq___vis001",
                "interactionKind": "single-select",
            },
            validated["assessment_targets"],
            validated["assessment_groups"],
            artifact_id,
            {
                "mcq___vis001": {
                    "submitted": True,
                    "attemptNumber": 1,
                    "submissionResult": wrong["submission"]["result"],
                }
            },
        )
        self.assertTrue(after_reveal["success"])
        self.assertEqual(after_reveal["answerKey"]["correctOptionId"], "option_00001")
