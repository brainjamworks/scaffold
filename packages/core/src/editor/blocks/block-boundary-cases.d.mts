import type {
  BlockDefinition,
  BlockDefinitionInput,
  BlockLearnerActivityCapabilityDefinition,
} from "./block-definition";

export function defineBlockWithUndefinedControl(
  definition: Omit<BlockDefinitionInput, "control">,
): BlockDefinition;

export function defineBlockWithUnsupportedLearnerActivityKind(
  learnerActivity: BlockLearnerActivityCapabilityDefinition,
): void;

export function createRegistryWithMissingBlockTitle(definition: BlockDefinition): void;
