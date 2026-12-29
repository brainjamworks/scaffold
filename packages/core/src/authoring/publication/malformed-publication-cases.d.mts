import type { BlockAssessmentCapabilityDefinition } from "@/editor/blocks/block-definition";
import type { resolveLearnerPublicationDestination } from "./prepare-learner-content";

type Capability = BlockAssessmentCapabilityDefinition;

export function defineAssessmentWithoutProjection(
  capability: Omit<Capability, "projection">,
): Capability;

export function defineAssessmentWithUnknownInteraction(
  capability: Omit<Capability, "projection"> & {
    projection: Omit<Capability["projection"], "projectInteraction">;
  },
): Capability;

export function resolveMalformedPublicationDestination(
  destination: null | { status: "known"; composition: null },
  composition: Parameters<typeof resolveLearnerPublicationDestination>[1],
): ReturnType<typeof resolveLearnerPublicationDestination>;
