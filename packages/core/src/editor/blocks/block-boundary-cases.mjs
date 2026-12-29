import { defineBlock } from "./block-definition";
import { createBlockRegistry } from "./block-registry";

export function defineBlockWithUndefinedControl(definition) {
  return defineBlock({ ...definition, control: undefined });
}

export function defineBlockWithUnsupportedLearnerActivityKind(learnerActivity) {
  defineBlock({
    nodeType: "invalid_activity",
    title: "Invalid activity",
    capabilities: { learnerActivity: { ...learnerActivity, activityKind: "unknown_kind" } },
  });
}

export function createRegistryWithMissingBlockTitle({ nodeType, insert }) {
  createBlockRegistry([{ nodeType, insert }]);
}
