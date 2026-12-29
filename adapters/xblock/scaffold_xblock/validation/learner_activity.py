from .json_schema import (
    LEARNER_ACTIVITIES_METADATA_KEYWORD,
    _audit_learner_activities_metadata,
    load_schema_bundle,
    validate_schema_definition,
)


def load_learner_activity_schema():
    return load_schema_bundle("learner-activity.schema.json")


def installed_learner_activities():
    bundle = load_learner_activity_schema()
    audited = _audit_learner_activities_metadata(bundle)
    if not audited or LEARNER_ACTIVITIES_METADATA_KEYWORD not in bundle:
        raise ValueError("learner-activity.schema.json is missing installed activity metadata")
    return audited


def installed_learner_activity_node_types():
    return {
        descriptor["nodeType"]: kind
        for kind, descriptor in installed_learner_activities().items()
    }


def is_installed_learner_activity_kind(activity_kind):
    return (
        isinstance(activity_kind, str)
        and activity_kind in installed_learner_activities()
    )


def validate_learner_activity_definition(definition_name, value, path="$"):
    return validate_schema_definition(
        load_learner_activity_schema(),
        definition_name,
        value,
        path,
        definition_kind="learner activity",
    )
