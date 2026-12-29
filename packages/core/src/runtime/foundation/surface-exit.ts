import { EmbeddedDataIdSchema, type EmbeddedDataId } from "@scaffold/contracts";
import type { SurfaceId } from "@/document/model/course-structure";

export interface QuizNotCompleteSurfaceExitBlocker {
  readonly reason: "quiz-not-complete";
  readonly ownerId: string;
  readonly surfaceId: SurfaceId;
  readonly attemptStatus: "not_started" | "in_progress";
}

export interface PresentationLearnerWaitSurfaceExitBlocker {
  readonly reason: "presentation-learner-wait";
  readonly ownerId: string;
  readonly surfaceId: SurfaceId;
  readonly waitId: EmbeddedDataId;
}

export type SurfaceExitBlocker =
  | QuizNotCompleteSurfaceExitBlocker
  | PresentationLearnerWaitSurfaceExitBlocker;

export interface SurfaceChangeRefused {
  readonly reason: "surface-exit-blocked";
  readonly activeSurfaceId: SurfaceId;
  readonly targetSurfaceId: SurfaceId;
  readonly blockers: readonly [SurfaceExitBlocker, ...SurfaceExitBlocker[]];
}

export function isValidSurfaceExitBlocker(blocker: SurfaceExitBlocker): boolean {
  switch (blocker.reason) {
    case "quiz-not-complete":
      return blocker.attemptStatus === "not_started" || blocker.attemptStatus === "in_progress";
    case "presentation-learner-wait":
      return EmbeddedDataIdSchema.safeParse(blocker.waitId).success;
    default:
      return false;
  }
}
