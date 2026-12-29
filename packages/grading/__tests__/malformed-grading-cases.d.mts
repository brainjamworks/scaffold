import type { AssessmentTargetContract, EmbeddedDataId, EmbeddedNodeId } from "@scaffold/contracts";

type SpatialTarget = Extract<
  AssessmentTargetContract,
  { assessment: { kind: "spatial-placement" } }
>;

export function registerMalformedGradingCases(fixtures: {
  baseTarget: Omit<AssessmentTargetContract, "interaction" | "assessment">;
  optionA: EmbeddedNodeId;
  optionB: EmbeddedNodeId;
  markerA: EmbeddedDataId;
  spatialTarget: () => SpatialTarget;
  firstPlacement: (
    target: SpatialTarget,
  ) => SpatialTarget["assessment"]["correctPlacements"][number];
}): void;
