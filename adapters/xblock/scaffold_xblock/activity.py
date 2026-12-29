from datetime import datetime, timezone

from .validation.json_schema import JsonSchemaValidationError
from .validation.learner_activity import (
    installed_learner_activity_node_types,
    is_installed_learner_activity_kind,
    validate_learner_activity_definition,
)

LEARNER_ACTIVITY_ERROR_STALE_ARTIFACT = "stale_artifact"
LEARNER_ACTIVITY_ERROR_UNKNOWN_KIND = "unknown_kind"
LEARNER_ACTIVITY_ERROR_WRONG_BLOCK = "wrong_block"
LEARNER_ACTIVITY_ERROR_MALFORMED_STATE = "malformed_state"


class LearnerActivityOperationValidationError(ValueError):
    def __init__(self, message, *, code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE):
        super().__init__(message)
        self.code = code


def extract_authorized_learner_activities(content):
    node_types = installed_learner_activity_node_types()
    activities = {}

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
            return
        if not isinstance(value, dict):
            return

        node_type = value.get("type")
        if node_type in node_types:
            activity_kind = node_types[node_type]
            attrs = value.get("attrs")
            block_id = attrs.get("id") if isinstance(attrs, dict) else None
            if not isinstance(block_id, str) or not block_id.strip():
                raise LearnerActivityOperationValidationError(
                    "stored learner activity blockId must be non-blank",
                    code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
                )
            if block_id in activities and activities[block_id] != activity_kind:
                raise LearnerActivityOperationValidationError(
                    "stored learner activity blockId has conflicting activity kinds",
                    code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
                )
            activities[block_id] = activity_kind

        visit(value.get("content"))

    visit(content)
    return activities


def load_learner_activity_snapshot(
    snapshot,
    data,
    artifact_id,
    authorized_activities=None,
):
    if not isinstance(data, dict) or set(data) != {"artifactId"}:
        raise LearnerActivityOperationValidationError(
            "learner activity load request must contain only artifactId",
            code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
        )
    if data["artifactId"] != artifact_id:
        raise LearnerActivityOperationValidationError(
            "artifactId does not match XBlock artifact",
            code=LEARNER_ACTIVITY_ERROR_STALE_ARTIFACT,
        )
    _validate_snapshot(snapshot, artifact_id)
    if authorized_activities is None:
        return snapshot

    authorized_map = _normalize_authorized_activities(authorized_activities)
    active = {
        block_id: record
        for block_id, record in snapshot["activities"].items()
        if block_id in authorized_map
        and isinstance(record, dict)
        and record.get("activityKind") == authorized_map[block_id]
    }
    filtered = {
        **snapshot,
        "activities": active,
    }
    _validate_snapshot(filtered, artifact_id)
    return filtered


def save_learner_activity_snapshot(
    snapshot,
    data,
    artifact_id,
    authorized_activities,
    clock=None,
):
    if not isinstance(data, dict) or set(data) != {
        "artifactId",
        "blockId",
        "record",
    }:
        raise LearnerActivityOperationValidationError(
            "learner activity save request has an invalid shape",
            code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
        )
    if data["artifactId"] != artifact_id:
        raise LearnerActivityOperationValidationError(
            "artifactId does not match XBlock artifact",
            code=LEARNER_ACTIVITY_ERROR_STALE_ARTIFACT,
        )

    _validate_snapshot(snapshot, artifact_id)

    block_id = data["blockId"]
    if not isinstance(block_id, str) or not block_id.strip():
        raise LearnerActivityOperationValidationError(
            "blockId must be a non-blank string",
            code=LEARNER_ACTIVITY_ERROR_WRONG_BLOCK,
        )

    requested_record = data["record"]
    if not isinstance(requested_record, dict) or set(requested_record) != {
        "activityKind",
        "data",
        "completed",
    }:
        raise LearnerActivityOperationValidationError(
            "learner activity save record has an invalid shape",
            code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
        )

    activity_kind = requested_record["activityKind"]
    if not isinstance(activity_kind, str) or not activity_kind.strip():
        raise LearnerActivityOperationValidationError(
            "activityKind must be an installed learner activity kind",
            code=LEARNER_ACTIVITY_ERROR_UNKNOWN_KIND,
        )
    if not is_installed_learner_activity_kind(activity_kind):
        raise LearnerActivityOperationValidationError(
            "activityKind is not an installed learner activity kind: %s"
            % activity_kind,
            code=LEARNER_ACTIVITY_ERROR_UNKNOWN_KIND,
        )

    authorized_map = _normalize_authorized_activities(authorized_activities)
    if block_id not in authorized_map:
        raise LearnerActivityOperationValidationError(
            "blockId is not authorized for this artifact",
            code=LEARNER_ACTIVITY_ERROR_WRONG_BLOCK,
        )
    expected_kind = authorized_map[block_id]
    if expected_kind is not None and expected_kind != activity_kind:
        raise LearnerActivityOperationValidationError(
            "activityKind does not match the authorized block",
            code=LEARNER_ACTIVITY_ERROR_WRONG_BLOCK,
        )

    authoritative_now = (clock or (lambda: datetime.now(timezone.utc)))()
    authoritative_record = {
        **requested_record,
        "updatedAt": authoritative_now.astimezone(timezone.utc).isoformat(),
    }
    _validate_record(authoritative_record)

    updated_snapshot = {
        **snapshot,
        "activities": {
            **snapshot["activities"],
            block_id: authoritative_record,
        },
    }
    _validate_snapshot(updated_snapshot, artifact_id)
    return authoritative_record, updated_snapshot


def _normalize_authorized_activities(authorized_activities):
    if isinstance(authorized_activities, dict):
        return authorized_activities
    raise LearnerActivityOperationValidationError(
        "authorized learner activities must map blockId to activityKind",
        code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
    )


def _validate_snapshot(snapshot, artifact_id):
    try:
        validate_learner_activity_definition(
            "LearnerActivitySnapshot",
            snapshot,
            "learnerActivitySnapshot",
        )
    except JsonSchemaValidationError as exc:
        raise LearnerActivityOperationValidationError(
            str(exc),
            code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
        ) from exc

    if snapshot["artifactId"] != artifact_id:
        raise LearnerActivityOperationValidationError(
            "learnerActivitySnapshot.artifactId does not match XBlock artifact",
            code=LEARNER_ACTIVITY_ERROR_STALE_ARTIFACT,
        )


def _validate_record(record):
    try:
        validate_learner_activity_definition(
            "LearnerActivityRecord",
            record,
            "learnerActivityRecord",
        )
    except JsonSchemaValidationError as exc:
        raise LearnerActivityOperationValidationError(
            str(exc),
            code=LEARNER_ACTIVITY_ERROR_MALFORMED_STATE,
        ) from exc
