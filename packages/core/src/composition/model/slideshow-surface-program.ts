import type { SurfaceId } from "@/document/model/course-structure";
import type { CompiledSurfaceLearnerInteractionProgram } from "@/learner-interaction/model";
import type { CompiledSurfacePresentationTimeline } from "@/presentation/model";

export interface SlideshowSurfaceRuntimeProgram {
  readonly presentation?: {
    readonly timeline: CompiledSurfacePresentationTimeline;
    readonly autoAdvance: boolean;
  };
  readonly learnerInteractions?: CompiledSurfaceLearnerInteractionProgram;
}

export type SlideshowSurfaceRuntimeProgramSource = (
  surfaceId: SurfaceId,
) => SlideshowSurfaceRuntimeProgram | undefined;
