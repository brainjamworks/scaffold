import importlib
import json
import subprocess
import sys
import tomllib
import types
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from adapters.xblock.tests.artifact_test_support import copied_artifact_workspace


ADAPTER_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = ADAPTER_ROOT.parents[1]
PACKAGE_ROOT = ADAPTER_ROOT / "scaffold_xblock"
SOURCE_SCHEMA = (
    REPOSITORY_ROOT
    / "packages"
    / "contracts"
    / "generated"
    / "learner-activity.schema.json"
)
CONFORMANCE_FIXTURES = (
    REPOSITORY_ROOT
    / "packages"
    / "contracts"
    / "fixtures"
    / "learner-activity-conformance.json"
)
VENDORED_SCHEMA = (
    PACKAGE_ROOT / "validation" / "schemas" / "learner-activity.schema.json"
)

RECORD = {
    "activityKind": "checklist",
    "data": {"checked": {"item-1": True}, "total": 1},
    "completed": False,
    "updatedAt": "2026-07-17T10:15:30+00:00",
}

SNAPSHOT = {
    "snapshotVersion": 1,
    "artifactId": "artifact-1",
    "activities": {"block_000001": RECORD},
}

PORTABLE_UPDATED_AT_VALUES = [
    "0001-01-01T00:00:00Z",
    "9999-12-31T23:59:59.123456Z",
    "2024-02-29T23:59:59+23:59",
    "2026-07-16T00:00:00-00:00",
]

NON_PORTABLE_UPDATED_AT_VALUES = [
    "0000-01-01T00:00:00Z",
    "10000-01-01T00:00:00Z",
    "2026-01-01t00:00:00Z",
    "2026-01-01 00:00:00Z",
    "2026-01-01T00:00:00z",
    "2026-01-01T23:59:60Z",
    "2026-01-01T00:00:00+2400",
    "2026-01-01T00:00:00+24:00",
    "2026-01-01T00:00:00+00:60",
    "2025-02-29T00:00:00Z",
    "2026-04-31T00:00:00Z",
]


def load_validation_module(module_name):
    package = types.ModuleType("scaffold_xblock")
    package.__path__ = [str(PACKAGE_ROOT)]
    sys.modules.setdefault("scaffold_xblock", package)
    if str(ADAPTER_ROOT) not in sys.path:
        sys.path.insert(0, str(ADAPTER_ROOT))
    return importlib.import_module("scaffold_xblock.validation.%s" % module_name)


class LearnerActivityArtifactSyncTest(unittest.TestCase):
    def test_vendored_schema_is_byte_identical_to_contracts(self):
        self.assertEqual(VENDORED_SCHEMA.read_bytes(), SOURCE_SCHEMA.read_bytes())

    def test_adapter_exposes_dedicated_sync_and_check_commands(self):
        package_json = json.loads((ADAPTER_ROOT / "package.json").read_text())

        self.assertEqual(
            package_json["scripts"]["sync:learner-activity-artifact"],
            "node scripts/sync-learner-activity-artifact.mjs",
        )
        self.assertEqual(
            package_json["scripts"]["check:learner-activity-artifact"],
            "node scripts/sync-learner-activity-artifact.mjs --check",
        )

    def test_check_detects_divergent_vendor_bytes(self):
        with copied_artifact_workspace() as adapter:
            vendor_path = adapter / VENDORED_SCHEMA.relative_to(ADAPTER_ROOT)
            vendor_path.write_bytes(vendor_path.read_bytes() + b" ")
            result = subprocess.run(
                ["node", "scripts/sync-learner-activity-artifact.mjs", "--check"],
                cwd=adapter,
                capture_output=True,
                check=False,
                text=True,
            )

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("has drifted", result.stderr)


class LearnerActivityContractResourceTest(unittest.TestCase):
    def test_loads_vendored_schema_and_resolves_stable_definitions(self):
        learner_activity = load_validation_module("learner_activity")

        schema = learner_activity.load_learner_activity_schema()

        self.assertEqual(
            schema["$id"],
            "https://scaffold.ac/schemas/learner-activity.schema.json",
        )
        self.assertIs(
            learner_activity.validate_learner_activity_definition(
                "LearnerActivitySnapshot",
                SNAPSHOT,
                "learnerActivitySnapshot",
            ),
            SNAPSHOT,
        )

    def test_rejects_unsupported_keywords_through_the_generic_traversal(self):
        json_schema = load_validation_module("json_schema")
        learner_activity = load_validation_module("learner_activity")
        schema = deepcopy(learner_activity.load_learner_activity_schema())
        schema["definitions"]["LearnerActivityRecord"]["minProperties"] = 1

        with patch.object(
            learner_activity,
            "load_learner_activity_schema",
            return_value=schema,
        ):
            with self.assertRaisesRegex(
                json_schema.UnsupportedJsonSchemaKeywordError,
                r"definitions\.LearnerActivityRecord\.minProperties",
            ):
                learner_activity.validate_learner_activity_definition(
                    "LearnerActivityRecord",
                    RECORD,
                )

    def test_python_distributions_include_the_schema_resource(self):
        pyproject = tomllib.loads(
            (ADAPTER_ROOT / "pyproject.toml").read_text(encoding="utf8"),
        )
        package_data = pyproject["tool"]["setuptools"]["package-data"]

        self.assertIn(
            "validation/schemas/*.json",
            package_data["scaffold_xblock"],
        )
        self.assertIn(
            "recursive-include scaffold_xblock/validation/schemas *.json",
            (ADAPTER_ROOT / "MANIFEST.in").read_text().splitlines(),
        )


class LearnerActivityContractSemanticTest(unittest.TestCase):
    def test_accepts_canonical_snapshot_and_record_values(self):
        learner_activity = load_validation_module("learner_activity")

        self.assertIs(
            learner_activity.validate_learner_activity_definition(
                "LearnerActivityRecord",
                RECORD,
            ),
            RECORD,
        )
        self.assertIs(
            learner_activity.validate_learner_activity_definition(
                "LearnerActivitySnapshot",
                SNAPSHOT,
            ),
            SNAPSHOT,
        )

    def test_timestamp_subset_matches_the_contract_boundary(self):
        json_schema = load_validation_module("json_schema")
        learner_activity = load_validation_module("learner_activity")

        for updated_at in PORTABLE_UPDATED_AT_VALUES:
            with self.subTest(updated_at=updated_at, accepted=True):
                record = {**deepcopy(RECORD), "updatedAt": updated_at}
                self.assertIs(
                    learner_activity.validate_learner_activity_definition(
                        "LearnerActivityRecord",
                        record,
                    ),
                    record,
                )

        for updated_at in NON_PORTABLE_UPDATED_AT_VALUES:
            with self.subTest(updated_at=updated_at, accepted=False):
                with self.assertRaises(json_schema.JsonSchemaValidationError):
                    learner_activity.validate_learner_activity_definition(
                        "LearnerActivityRecord",
                        {**deepcopy(RECORD), "updatedAt": updated_at},
                    )

    def test_rejects_invalid_contract_values_without_sanitizing(self):
        json_schema = load_validation_module("json_schema")
        learner_activity = load_validation_module("learner_activity")
        invalid_values = [
            (
                "LearnerActivityRecord",
                {**deepcopy(RECORD), "updatedAt": "2026-07-17T10:15:30"},
            ),
            ("LearnerActivityRecord", {**deepcopy(RECORD), "score": 1}),
            (
                "LearnerActivitySnapshot",
                {**deepcopy(SNAPSHOT), "snapshotVersion": 2},
            ),
            (
                "LearnerActivitySnapshot",
                {
                    **deepcopy(SNAPSHOT),
                    "activities": {
                        "artifact:artifact-1/block:block_000001": deepcopy(RECORD),
                    },
                },
            ),
            (
                "LearnerActivityRecord",
                {**deepcopy(RECORD), "data": {"value": float("inf")}},
            ),
        ]

        for definition_name, value in invalid_values:
            with self.subTest(definition_name=definition_name, value=value):
                with self.assertRaises(json_schema.JsonSchemaValidationError):
                    learner_activity.validate_learner_activity_definition(
                        definition_name,
                        value,
                    )

    def test_matches_shared_cross_runtime_conformance_fixtures_and_bounds(self):
        json_schema = load_validation_module("json_schema")
        learner_activity = load_validation_module("learner_activity")
        fixtures = json.loads(CONFORMANCE_FIXTURES.read_text(encoding="utf-8"))

        self.assertEqual(
            learner_activity.installed_learner_activities(),
            fixtures["expectedInstalledActivities"],
        )

        for case in fixtures["valid"]:
            with self.subTest(valid=case["name"]):
                value = deepcopy(case["value"])
                self.assertIs(
                    learner_activity.validate_learner_activity_definition(
                        case["definition"],
                        value,
                    ),
                    value,
                )

        for case in fixtures["invalid"]:
            with self.subTest(invalid=case["name"]):
                with self.assertRaises(json_schema.JsonSchemaValidationError):
                    learner_activity.validate_learner_activity_definition(
                        case["definition"],
                        deepcopy(case["value"]),
                    )

        max_entries = {f"item{index:08d}": True for index in range(200)}
        over_max_entries = {**max_entries, "item_overflow": True}
        over_max_order = [f"card{index:08d}" for index in range(201)]

        learner_activity.validate_learner_activity_definition(
            "LearnerActivityRecord",
            {
                "activityKind": "checklist",
                "data": {"checked": max_entries, "total": 200},
                "completed": True,
                "updatedAt": None,
            },
        )
        learner_activity.validate_learner_activity_definition(
            "LearnerActivityRecord",
            {
                "activityKind": "reveal_reflect",
                "data": {"reflection": "x" * 4000, "revealed": True},
                "completed": True,
                "updatedAt": None,
            },
        )
        for unicode_reflection in ("é" * 4000, "a" * 3999 + "😀", "😀" * 4000):
            learner_activity.validate_learner_activity_definition(
                "LearnerActivityRecord",
                {
                    "activityKind": "reveal_reflect",
                    "data": {"reflection": unicode_reflection, "revealed": True},
                    "completed": True,
                    "updatedAt": None,
                },
            )
        for unicode_key in ("é" * 64, "a" * 63 + "😀", "😀" * 64):
            learner_activity.validate_learner_activity_definition(
                "LearnerActivityRecord",
                {
                    "activityKind": "checklist",
                    "data": {"checked": {unicode_key: True}, "total": 1},
                    "completed": True,
                    "updatedAt": None,
                },
            )
            learner_activity.validate_learner_activity_definition(
                "LearnerActivityRecord",
                {
                    "activityKind": "flashcard",
                    "data": {
                        "currentCardId": unicode_key,
                        "flipped": {unicode_key: True},
                        "mastery": {unicode_key: "gotIt"},
                        "order": [unicode_key],
                        "total": 1,
                    },
                    "completed": True,
                    "updatedAt": None,
                },
            )

        for bounded_invalid in (
            {
                "activityKind": "checklist",
                "data": {"checked": over_max_entries},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "checklist",
                "data": {"checked": {"a" * 65: True}},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "checklist",
                "data": {"checked": {"é" * 65: True}},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "checklist",
                "data": {"checked": {"a" * 64 + "😀": True}},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "flashcard",
                "data": {"currentCardId": "😀" * 65},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "flashcard",
                "data": {"flipped": over_max_entries},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "flashcard",
                "data": {"order": over_max_order},
                "completed": False,
                "updatedAt": None,
            },
            {
                "activityKind": "reveal_reflect",
                "data": {"reflection": "x" * 4001, "revealed": True},
                "completed": True,
                "updatedAt": None,
            },
            {
                "activityKind": "reveal_reflect",
                "data": {"reflection": "é" * 4001, "revealed": True},
                "completed": True,
                "updatedAt": None,
            },
            {
                "activityKind": "reveal_reflect",
                "data": {"reflection": "a" * 4000 + "😀", "revealed": True},
                "completed": True,
                "updatedAt": None,
            },
            {
                "activityKind": "reveal_reflect",
                "data": {"reflection": "😀" * 4001, "revealed": True},
                "completed": True,
                "updatedAt": None,
            },
        ):
            with self.subTest(bounded_invalid=bounded_invalid["activityKind"]):
                with self.assertRaises(json_schema.JsonSchemaValidationError):
                    learner_activity.validate_learner_activity_definition(
                        "LearnerActivityRecord",
                        bounded_invalid,
                    )


if __name__ == "__main__":
    unittest.main()
