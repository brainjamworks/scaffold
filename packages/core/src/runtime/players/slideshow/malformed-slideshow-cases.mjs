import { Result } from "better-result";

export function requestSurfaceChangeWithUnknownRefusal() {
  return Result.err({ reason: "unexpected" });
}

export function registerGuardWithInvalidQuizStatus(environment, surfaceId) {
  return environment.registerGuard({
    ownerId: "quiz-one",
    surfaceId,
    getSnapshot: () => ({
      status: "blocked",
      blocker: {
        reason: "quiz-not-complete",
        ownerId: "quiz-one",
        surfaceId,
        attemptStatus: "complete",
      },
    }),
    subscribe: () => () => undefined,
  });
}

export function registerGuardWithInvalidWaitId(environment, surfaceId) {
  return environment.registerGuard({
    ownerId: "presentation-one",
    surfaceId,
    getSnapshot: () => ({
      status: "blocked",
      blocker: {
        reason: "presentation-learner-wait",
        ownerId: "presentation-one",
        surfaceId,
        waitId: "invalid",
      },
    }),
    subscribe: () => () => undefined,
  });
}

export function registerGuardWithUnknownBlocker(environment, surfaceId) {
  return environment.registerGuard({
    ownerId: "unknown-one",
    surfaceId,
    getSnapshot: () => ({
      status: "blocked",
      blocker: {
        reason: "unknown",
        ownerId: "unknown-one",
        surfaceId,
      },
    }),
    subscribe: () => () => undefined,
  });
}
