import { defineAssessmentCapability } from "@/editor/blocks/block-definition";
import { resolveLearnerPublicationDestination } from "./prepare-learner-content";

// Exercise projection and destination validation as an untyped JavaScript host.
export function defineAssessmentWithoutProjection(capability) {
  return defineAssessmentCapability({ ...capability, projection: undefined });
}

export function defineAssessmentWithUnknownInteraction(capability) {
  return defineAssessmentCapability({
    ...capability,
    projection: {
      ...capability.projection,
      projectInteraction: () => ({ kind: "not-a-real-kind" }),
    },
  });
}

export function resolveMalformedPublicationDestination(destination, composition) {
  return resolveLearnerPublicationDestination(destination, composition);
}
