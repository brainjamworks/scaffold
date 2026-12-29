import type { CompiledSurfacePresentationTimeline } from "@/presentation/model";

import type {
  PresentationCueExecutionOutcome,
  PresentationFeatureStateReconstructor,
  PresentationSurfaceChangePort,
} from "./presentation-cue-executor";
import type { createPresentationSurfaceRepositioner } from "./presentation-surface-repositioner";

export function malformedSurfaceChangePort(refusal: unknown): PresentationSurfaceChangePort;

export function reconstructMalformedCommand(
  executor: PresentationFeatureStateReconstructor,
  command: unknown,
  signal: AbortSignal,
): Promise<PresentationCueExecutionOutcome>;

export function projectMalformedCue(
  timeline: CompiledSurfacePresentationTimeline,
  cue: unknown,
): void;

export function createRepositionerWithMalformedCue(
  options: Parameters<typeof createPresentationSurfaceRepositioner>[0],
  cue: unknown,
): void;
