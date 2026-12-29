import {
  assign,
  createActor,
  enqueueActions,
  fromCallback,
  fromPromise,
  sendTo,
  setup,
} from "xstate";

import {
  comparePresentationPlaybackPositions,
  createPresentationPlaybackPosition,
  presentationActionStartPosition,
  type PresentationPlaybackPosition,
} from "@/presentation/model";

import type {
  CompiledInternalClockSurfaceTimeline,
  CompiledPresentationCue,
  CompiledPresentationWait,
  PresentationWaitId,
} from "./compiled-presentation-program";
import type {
  PresentationCueExecutionOutcome,
  PresentationCueExecutor,
  PresentationCueOutcome,
  PresentationCueReport,
} from "./presentation-cue-executor";
import type { PresentationPlaybackClockSource } from "./presentation-monotonic-clock";
import type { PresentationGatePort } from "./presentation-progression-gate";

type PresentationPlaybackMachinePhase =
  | "awaiting-start"
  | "playing"
  | "paused"
  | "held"
  | "completed"
  | "stopped";

export type PresentationAdvancementLifecycle = "advancing" | "suspended" | "awaiting-media-start";

type PresentationPlaybackMachineHold =
  | {
      readonly kind: "manual";
      readonly waitId: PresentationWaitId;
    }
  | {
      readonly kind: "learner";
      readonly waitId: PresentationWaitId;
      readonly status: "waiting" | "ready";
    };

type PresentationCueInterruptionReason = "pause" | "seek" | "restart" | "stop";
export type PresentationRepositionInterruptionReason = Extract<
  PresentationCueInterruptionReason,
  "seek" | "restart"
>;

interface PresentationPlaybackMachineContext {
  readonly surfaceId: string;
  readonly durationMs: number;
  readonly clockSource: PresentationPlaybackClockSource;
  readonly cueExecutor: PresentationCueExecutor;
  readonly gatePort: PresentationGatePort;
  readonly autoAdvance: boolean;
  readonly publishCueReport: (report: PresentationCueReport) => void;
  readonly cues: readonly CompiledPresentationCue[];
  readonly waits: readonly CompiledPresentationWait[];
  runNumber: number;
  position: PresentationPlaybackPosition;
  anchorClockTimeMs: number;
  anchorPresentationTimeMs: number;
  consumedCueIds: ReadonlySet<string>;
  passedWaitIds: ReadonlySet<PresentationWaitId>;
  pendingWait: CompiledPresentationWait | null;
  outstandingLearnerWaitId: PresentationWaitId | null;
  mediaStartPending: boolean;
}

type PresentationPlaybackMachineEvent =
  | { readonly type: "play"; readonly anchorClockTimeMs: number }
  | { readonly type: "pause" }
  | { readonly type: "advance"; readonly anchorClockTimeMs: number }
  | {
      readonly type: "seek";
      readonly position: PresentationPlaybackPosition;
      readonly anchorClockTimeMs: number;
    }
  | { readonly type: "restart" }
  | {
      readonly type: "reposition-started";
      readonly reason: PresentationRepositionInterruptionReason;
    }
  | { readonly type: "stop" }
  | { readonly type: "clock-tick"; readonly projectedTimeMs: number }
  | { readonly type: "media-start-confirmed"; readonly projectedTimeMs: number }
  | { readonly type: "cue-worker-drained"; readonly runNumber: number }
  | { readonly type: "cue-worker-defect"; readonly error: unknown }
  | { readonly type: "surface-navigation-committed"; readonly runNumber: number }
  | { readonly type: "boundary-release-published"; readonly runNumber: number }
  | { readonly type: "media-start-requested" }
  | { readonly type: "media-start-cancelled" };

interface PresentationPlaybackMachineInput {
  readonly timeline: CompiledInternalClockSurfaceTimeline;
  readonly clockSource: PresentationPlaybackClockSource;
  readonly cueExecutor: PresentationCueExecutor;
  readonly gatePort: PresentationGatePort;
  readonly autoAdvance: boolean;
  readonly publishCueReport: (report: PresentationCueReport) => void;
}

interface PresentationClockActorInput {
  readonly clockSource: PresentationPlaybackClockSource;
  readonly anchorClockTimeMs: number;
  readonly anchorPresentationTimeMs: number;
  readonly durationMs: number;
}

interface PresentationGateActorInput {
  readonly gatePort: PresentationGatePort;
  readonly requirement: Extract<
    CompiledPresentationWait,
    { readonly kind: "learner-wait" }
  >["requirement"];
}

interface QueuedPresentationCue {
  readonly cue: CompiledPresentationCue;
  readonly runNumber: number;
  readonly surfaceId: string;
}

type PresentationCueWorkerEvent =
  | {
      readonly type: "enqueue-cues";
      readonly cues: readonly CompiledPresentationCue[];
      readonly runNumber: number;
      readonly surfaceId: string;
    }
  | {
      readonly type: "interrupt-cues";
      readonly runNumber: number;
      readonly reason: PresentationCueInterruptionReason;
    };

interface PresentationCueWorkerInput {
  readonly cueExecutor: PresentationCueExecutor;
  readonly publishCueReport: (report: PresentationCueReport) => void;
}

interface PresentationPlaybackMachineSnapshot {
  readonly phase: PresentationPlaybackMachinePhase;
  readonly hold?: PresentationPlaybackMachineHold;
  readonly runNumber: number;
  readonly surfaceId: string;
  readonly position: PresentationPlaybackPosition;
  readonly advancement: PresentationAdvancementLifecycle;
  readonly boundaryReleasePending: boolean;
  readonly durationMs: number;
  readonly outstandingLearnerWaitId: PresentationWaitId | null;
}

interface PresentationPlaybackMachine {
  getSnapshot(): PresentationPlaybackMachineSnapshot;
  subscribe(listener: (snapshot: PresentationPlaybackMachineSnapshot) => void): () => void;
  play(): void;
  pause(): void;
  advance(): void;
  confirmBoundaryReleasePublished(runNumber: number): void;
  beginMediaStart(): void;
  confirmMediaStart(): void;
  cancelMediaStart(): void;
  seek(position: PresentationPlaybackPosition): void;
  beginReposition(reason: PresentationRepositionInterruptionReason): void;
  restart(): void;
  stop(): void;
  dispose(): void;
}

const playbackClockActor = fromCallback<
  PresentationPlaybackMachineEvent,
  PresentationClockActorInput
>(({ input, sendBack }) => {
  let confirmedTimeMs = input.anchorPresentationTimeMs;
  return input.clockSource.subscribe(() => {
    const projectedTimeMs = projectedClockTime({
      anchorClockTimeMs: input.anchorClockTimeMs,
      anchorPresentationTimeMs: input.anchorPresentationTimeMs,
      confirmedTimeMs,
      durationMs: input.durationMs,
      nowMs: input.clockSource.nowMs(),
    });
    confirmedTimeMs = projectedTimeMs;
    sendBack({ type: "clock-tick", projectedTimeMs });
  });
});

const presentationGateActor = fromPromise<void, PresentationGateActorInput>(({ input, signal }) =>
  input.gatePort.waitUntilSatisfied(input.requirement, { signal }),
);

function freezeCueReport(
  item: QueuedPresentationCue,
  outcome: PresentationCueOutcome,
): PresentationCueReport {
  const frozenOutcome: PresentationCueOutcome = Object.freeze({ ...outcome });
  return Object.freeze({
    runNumber: item.runNumber,
    surfaceId: item.surfaceId,
    cueId: item.cue.id,
    scheduledAtMs: item.cue.atMs,
    outcome: frozenOutcome,
  });
}

const presentationCueWorker = fromCallback<PresentationCueWorkerEvent, PresentationCueWorkerInput>(
  ({ input, receive, sendBack }) => {
    let queue: QueuedPresentationCue[] = [];
    let current:
      | {
          readonly item: QueuedPresentationCue;
          readonly controller: AbortController;
          readonly operationNumber: number;
        }
      | undefined;
    let nextOperationNumber = 1;
    let disposed = false;

    const notifyIfDrained = (runNumber: number): void => {
      if (current || queue.length > 0) return;
      sendBack({ type: "cue-worker-drained", runNumber });
    };

    const startNext = (): void => {
      if (disposed || current) return;
      const item = queue.shift();
      if (!item) return;

      const controller = new AbortController();
      const operationNumber = nextOperationNumber;
      nextOperationNumber += 1;
      current = { item, controller, operationNumber };

      let execution: Promise<PresentationCueExecutionOutcome>;
      try {
        execution = input.cueExecutor.execute({
          command: item.cue.command,
          atMs: item.cue.atMs,
          signal: controller.signal,
        });
      } catch (error) {
        sendBack({ type: "cue-worker-defect", error });
        return;
      }

      execution.then(
        (outcome) => {
          if (disposed || current?.operationNumber !== operationNumber) return;
          current = undefined;
          input.publishCueReport(freezeCueReport(item, outcome));
          if (disposed) return;
          if (
            item.cue.command.kind === "navigate-surface" &&
            item.cue.command.surfaceId !== item.surfaceId &&
            outcome.kind === "succeeded"
          ) {
            sendBack({ type: "surface-navigation-committed", runNumber: item.runNumber });
            return;
          }
          startNext();
          notifyIfDrained(item.runNumber);
        },
        (error: unknown) => {
          if (disposed || current?.operationNumber !== operationNumber) return;
          sendBack({ type: "cue-worker-defect", error });
        },
      );
    };

    receive((event) => {
      if (event.type === "enqueue-cues") {
        queue.push(
          ...event.cues.map((cue) => ({
            cue,
            runNumber: event.runNumber,
            surfaceId: event.surfaceId,
          })),
        );
        startNext();
        notifyIfDrained(event.runNumber);
        return;
      }

      const unsettled = [...(current ? [current.item] : []), ...queue];
      current?.controller.abort();
      current = undefined;
      queue = [];
      for (const item of unsettled) {
        input.publishCueReport(
          freezeCueReport(item, { kind: "session-interrupted", reason: event.reason }),
        );
      }
    });

    return () => {
      disposed = true;
      current?.controller.abort();
      current = undefined;
      queue = [];
    };
  },
);

function seekPositionFrom(event: PresentationPlaybackMachineEvent): PresentationPlaybackPosition {
  if (event.type !== "seek") {
    throw new Error(`Presentation Seek action received unexpected event "${event.type}".`);
  }
  return event.position;
}

function anchorClockTimeFrom(event: PresentationPlaybackMachineEvent): number {
  if (event.type !== "play" && event.type !== "seek" && event.type !== "advance") {
    throw new Error(`Presentation anchor action received unexpected event "${event.type}".`);
  }
  return event.anchorClockTimeMs;
}

function projectedTimeFrom(event: PresentationPlaybackMachineEvent): number {
  if (event.type !== "clock-tick" && event.type !== "media-start-confirmed") {
    throw new Error(`Presentation clock action received unexpected event "${event.type}".`);
  }
  return event.projectedTimeMs;
}

function finiteClockReadingFrom(clock: PresentationPlaybackClockSource): number {
  const nowMs = clock.nowMs();
  if (!Number.isFinite(nowMs)) {
    throw new Error("Presentation playback clock returned a non-finite reading.");
  }
  return nowMs;
}

function projectedClockTime(input: {
  readonly anchorClockTimeMs: number;
  readonly anchorPresentationTimeMs: number;
  readonly confirmedTimeMs: number;
  readonly durationMs: number;
  readonly nowMs: number;
}): number {
  const { anchorClockTimeMs, anchorPresentationTimeMs, confirmedTimeMs, durationMs, nowMs } = input;
  if (!Number.isFinite(nowMs)) {
    throw new Error("Presentation monotonic clock returned a non-finite reading.");
  }
  if (nowMs < anchorClockTimeMs) {
    throw new Error("Presentation monotonic clock moved behind its playback anchor.");
  }

  const elapsedMs = nowMs - anchorClockTimeMs;
  const projectedTimeMs = Math.min(durationMs, Math.floor(anchorPresentationTimeMs + elapsedMs));
  if (projectedTimeMs < confirmedTimeMs) {
    throw new Error("Presentation clock projection moved behind the last confirmed playhead.");
  }
  return projectedTimeMs;
}

function waitPosition(wait: CompiledPresentationWait): PresentationPlaybackPosition {
  return createPresentationPlaybackPosition(wait.atMs, wait.boundary);
}

function unconsumedCuesThrough(
  context: PresentationPlaybackMachineContext,
  position: PresentationPlaybackPosition,
): readonly CompiledPresentationCue[] {
  return context.cues.filter(
    (cue) =>
      comparePresentationPlaybackPositions(presentationActionStartPosition(cue.atMs), position) <=
        0 && !context.consumedCueIds.has(cue.id),
  );
}

function consumedCueIdsWith(
  context: PresentationPlaybackMachineContext,
  cues: readonly CompiledPresentationCue[],
): ReadonlySet<string> {
  return new Set([...context.consumedCueIds, ...cues.map((cue) => cue.id)]);
}

function consumedCueIdsAfterSeek(
  context: PresentationPlaybackMachineContext,
  position: PresentationPlaybackPosition,
): ReadonlySet<string> {
  const movedForward = comparePresentationPlaybackPositions(position, context.position) > 0;
  return new Set(
    context.cues
      .filter((cue) =>
        cue.seekBehavior === "reconstruct-state"
          ? comparePresentationPlaybackPositions(
              presentationActionStartPosition(cue.atMs),
              position,
            ) <= 0
          : context.consumedCueIds.has(cue.id) ||
            (movedForward &&
              comparePresentationPlaybackPositions(
                presentationActionStartPosition(cue.atMs),
                position,
              ) <= 0),
      )
      .map((cue) => cue.id),
  );
}

type CompiledManualPresentationWait = Extract<
  CompiledPresentationWait,
  { readonly kind: "manual-wait" }
>;
type CompiledLearnerPresentationWait = Extract<
  CompiledPresentationWait,
  { readonly kind: "learner-wait" }
>;

function waitAtPlayBoundary(
  context: PresentationPlaybackMachineContext,
): CompiledPresentationWait | undefined {
  return context.waits.find(
    (wait) =>
      wait.atMs === context.position.timeMs &&
      comparePresentationPlaybackPositions(waitPosition(wait), context.position) >= 0 &&
      !context.passedWaitIds.has(wait.id),
  );
}

function crossedWait(
  context: PresentationPlaybackMachineContext,
  projectedTimeMs: number,
): CompiledPresentationWait | undefined {
  return context.waits.find(
    (wait) =>
      comparePresentationPlaybackPositions(waitPosition(wait), context.position) > 0 &&
      comparePresentationPlaybackPositions(
        waitPosition(wait),
        createPresentationPlaybackPosition(projectedTimeMs, "after-actions"),
      ) <= 0 &&
      !context.passedWaitIds.has(wait.id),
  );
}

function pendingManualWait(
  context: PresentationPlaybackMachineContext,
): CompiledManualPresentationWait {
  if (context.pendingWait?.kind !== "manual-wait") {
    throw new Error("Presentation manual hold has no matching pending Wait.");
  }
  return context.pendingWait;
}

function pendingLearnerWait(
  context: PresentationPlaybackMachineContext,
): CompiledLearnerPresentationWait {
  if (context.pendingWait?.kind !== "learner-wait") {
    throw new Error("Presentation learner hold has no matching pending Wait.");
  }
  return context.pendingWait;
}

function firstOutstandingLearnerWaitId(
  waits: readonly CompiledPresentationWait[],
): PresentationWaitId | null {
  return waits.find((wait) => wait.kind === "learner-wait")?.id ?? null;
}

function nextOutstandingLearnerWaitId(
  context: PresentationPlaybackMachineContext,
): PresentationWaitId | null {
  const currentWait = pendingLearnerWait(context);
  const currentIndex = context.waits.findIndex((wait) => wait.id === currentWait.id);
  if (currentIndex === -1) {
    throw new Error(`Presentation pending Wait "${currentWait.id}" is absent from its Timeline.`);
  }
  return (
    context.waits.slice(currentIndex + 1).find((wait) => wait.kind === "learner-wait")?.id ?? null
  );
}

function outstandingLearnerWaitIdAfterSeek(
  context: PresentationPlaybackMachineContext,
  position: PresentationPlaybackPosition,
): PresentationWaitId | null {
  const rearmedWait = context.waits.find(
    (wait) =>
      wait.kind === "learner-wait" &&
      comparePresentationPlaybackPositions(waitPosition(wait), position) >= 0,
  );
  if (!rearmedWait) return context.outstandingLearnerWaitId;
  if (!context.outstandingLearnerWaitId) return rearmedWait.id;

  const currentIndex = context.waits.findIndex(
    (wait) => wait.id === context.outstandingLearnerWaitId,
  );
  const rearmedIndex = context.waits.findIndex((wait) => wait.id === rearmedWait.id);
  if (currentIndex === -1 || rearmedIndex === -1) {
    throw new Error("Presentation learner Wait projection is absent from its Timeline.");
  }
  return rearmedIndex < currentIndex ? rearmedWait.id : context.outstandingLearnerWaitId;
}

const playbackMachineTypes: {
  context?: PresentationPlaybackMachineContext;
  events?: PresentationPlaybackMachineEvent;
  input?: PresentationPlaybackMachineInput;
} = {};

const presentationPlaybackMachineSetup = setup({
  types: playbackMachineTypes,
  actors: {
    playbackClock: playbackClockActor,
    cueWorker: presentationCueWorker,
    gateObserver: presentationGateActor,
  },
  guards: {
    atDuration: ({ context }) => context.position.timeMs === context.durationMs,
    hasWaitAtPlayBoundary: ({ context }) => waitAtPlayBoundary(context) !== undefined,
    seekAtWait: ({ context, event }) =>
      context.waits.some(
        (wait) =>
          comparePresentationPlaybackPositions(waitPosition(wait), seekPositionFrom(event)) === 0,
      ),
    seekAtDuration: ({ context, event }) => seekPositionFrom(event).timeMs === context.durationMs,
    seekAtStart: ({ event }) => seekPositionFrom(event).timeMs === 0,
    clockCrossedWait: ({ context, event }) =>
      crossedWait(context, projectedTimeFrom(event)) !== undefined,
    clockReachedDuration: ({ context, event }) => projectedTimeFrom(event) === context.durationMs,
    autoAdvanceEnabled: ({ context }) => context.autoAdvance,
    autoAdvanceAtDuration: ({ context }) =>
      context.autoAdvance && context.position.timeMs === context.durationMs,
    pendingWaitBeforeActions: ({ context }) => context.pendingWait?.boundary === "before-actions",
    pendingWaitBeforeActionsAtDuration: ({ context }) =>
      context.pendingWait?.boundary === "before-actions" &&
      context.position.timeMs === context.durationMs,
    autoAdvanceBeforeActions: ({ context }) =>
      context.autoAdvance && context.pendingWait?.boundary === "before-actions",
    autoAdvanceBeforeActionsAtDuration: ({ context }) =>
      context.autoAdvance &&
      context.pendingWait?.boundary === "before-actions" &&
      context.position.timeMs === context.durationMs,
    drainedCurrentRun: ({ context, event }) =>
      event.type === "cue-worker-drained" && event.runNumber === context.runNumber,
    drainedCurrentRunAtManualWait: ({ context, event }) =>
      event.type === "cue-worker-drained" &&
      event.runNumber === context.runNumber &&
      context.pendingWait?.kind === "manual-wait",
    drainedCurrentRunAtLearnerWait: ({ context, event }) =>
      event.type === "cue-worker-drained" &&
      event.runNumber === context.runNumber &&
      context.pendingWait?.kind === "learner-wait",
    drainedCurrentRunWithMediaStart: ({ context, event }) =>
      event.type === "cue-worker-drained" &&
      event.runNumber === context.runNumber &&
      context.mediaStartPending,
    navigationCommittedForCurrentRun: ({ context, event }) =>
      event.type === "surface-navigation-committed" && event.runNumber === context.runNumber,
    boundaryReleasePublishedForCurrentRun: ({ context, event }) =>
      event.type === "boundary-release-published" && event.runNumber === context.runNumber,
    boundaryReleasePublishedWithMediaStart: ({ context, event }) =>
      event.type === "boundary-release-published" &&
      event.runNumber === context.runNumber &&
      context.mediaStartPending,
    mediaStartPending: ({ context }) => context.mediaStartPending,
    navigationBeforeMediaStart: ({ context }) =>
      context.mediaStartPending &&
      unconsumedCuesThrough(context, presentationActionStartPosition(context.position.timeMs)).some(
        ({ command }) =>
          command.kind === "navigate-surface" && command.surfaceId !== context.surfaceId,
      ),
  },
  actions: {
    anchorPlayback: assign({
      anchorClockTimeMs: ({ event }) => anchorClockTimeFrom(event),
      anchorPresentationTimeMs: ({ context }) => context.position.timeMs,
    }),
    anchorPlaybackNow: assign({
      anchorClockTimeMs: ({ context }) => finiteClockReadingFrom(context.clockSource),
      anchorPresentationTimeMs: ({ context }) => context.position.timeMs,
    }),
    applyClockTick: assign({
      position: ({ event }) =>
        createPresentationPlaybackPosition(projectedTimeFrom(event), "after-actions"),
    }),
    confirmMediaStart: assign({
      position: ({ event }) =>
        createPresentationPlaybackPosition(projectedTimeFrom(event), "after-actions"),
      mediaStartPending: false,
    }),
    applySeek: assign(({ event }) => ({
      position: seekPositionFrom(event),
      mediaStartPending: false,
    })),
    applyPlayingSeek: assign(({ event }) => {
      const position = seekPositionFrom(event);
      return {
        position,
        anchorClockTimeMs: anchorClockTimeFrom(event),
        anchorPresentationTimeMs: position.timeMs,
        mediaStartPending: false,
      };
    }),
    resolveCurrentPositionAfterActions: assign(({ context }) => ({
      position: createPresentationPlaybackPosition(context.position.timeMs, "after-actions"),
    })),
    enqueueCurrentCues: enqueueActions(({ context, enqueue }) => {
      const position = createPresentationPlaybackPosition(context.position.timeMs, "after-actions");
      const cues = unconsumedCuesThrough(context, position);
      if (cues.length === 0) return;
      enqueue.assign({ consumedCueIds: consumedCueIdsWith(context, cues) });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    settleCurrentCues: enqueueActions(({ context, enqueue }) => {
      const position = createPresentationPlaybackPosition(context.position.timeMs, "after-actions");
      const cues = unconsumedCuesThrough(context, position);
      enqueue.assign({ consumedCueIds: consumedCueIdsWith(context, cues) });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    settleAtPlayBoundary: enqueueActions(({ context, enqueue }) => {
      const wait = waitAtPlayBoundary(context);
      if (!wait) {
        throw new Error("Presentation could not select the Play-boundary Wait.");
      }
      const position = waitPosition(wait);
      const cues = unconsumedCuesThrough(context, position);
      enqueue.assign({
        position,
        pendingWait: wait,
        consumedCueIds: consumedCueIdsWith(context, cues),
        mediaStartPending: false,
      });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    settleAtCrossedWait: enqueueActions(({ context, event, enqueue }) => {
      const wait = crossedWait(context, projectedTimeFrom(event));
      if (!wait) {
        throw new Error("Presentation could not select the crossed Wait.");
      }
      const position = waitPosition(wait);
      const cues = unconsumedCuesThrough(context, position);
      enqueue.assign({
        position,
        pendingWait: wait,
        consumedCueIds: consumedCueIdsWith(context, cues),
        mediaStartPending: false,
      });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    resolveBeforeWaitBoundary: assign(({ context }) => {
      if (context.pendingWait?.boundary !== "before-actions") {
        throw new Error("Presentation cannot cross an after-actions Wait as a before boundary.");
      }
      return {
        position: createPresentationPlaybackPosition(context.pendingWait.atMs, "after-actions"),
      };
    }),
    enqueueClockCues: enqueueActions(({ context, event, enqueue }) => {
      const cues = unconsumedCuesThrough(
        context,
        createPresentationPlaybackPosition(projectedTimeFrom(event), "after-actions"),
      );
      if (cues.length === 0) return;
      enqueue.assign({ consumedCueIds: consumedCueIdsWith(context, cues) });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    enqueueEndpointCues: enqueueActions(({ context, event, enqueue }) => {
      const cues = unconsumedCuesThrough(
        context,
        createPresentationPlaybackPosition(projectedTimeFrom(event), "after-actions"),
      );
      enqueue.assign({ consumedCueIds: consumedCueIdsWith(context, cues) });
      enqueue.sendTo("cueWorker", {
        type: "enqueue-cues",
        cues,
        runNumber: context.runNumber,
        surfaceId: context.surfaceId,
      });
    }),
    consumeSeekCues: assign({
      consumedCueIds: ({ context, event }) =>
        consumedCueIdsAfterSeek(context, seekPositionFrom(event)),
    }),
    reconcileWaitPassageForSeek: assign(({ context, event }) => {
      const position = seekPositionFrom(event);
      return {
        passedWaitIds: new Set(
          context.waits
            .filter(
              (wait) => comparePresentationPlaybackPositions(waitPosition(wait), position) < 0,
            )
            .map((wait) => wait.id),
        ),
        outstandingLearnerWaitId: outstandingLearnerWaitIdAfterSeek(context, position),
      };
    }),
    interruptForSeek: sendTo("cueWorker", ({ context }) => ({
      type: "interrupt-cues" as const,
      runNumber: context.runNumber,
      reason: "seek" as const,
    })),
    interruptForRestart: sendTo("cueWorker", ({ context }) => ({
      type: "interrupt-cues" as const,
      runNumber: context.runNumber,
      reason: "restart" as const,
    })),
    interruptForPause: sendTo("cueWorker", ({ context }) => ({
      type: "interrupt-cues" as const,
      runNumber: context.runNumber,
      reason: "pause" as const,
    })),
    interruptForReposition: sendTo("cueWorker", ({ context, event }) => {
      if (event.type !== "reposition-started") {
        throw new Error("Presentation reposition interruption received an unexpected event.");
      }
      return {
        type: "interrupt-cues" as const,
        runNumber: context.runNumber,
        reason: event.reason,
      };
    }),
    interruptForStop: sendTo("cueWorker", ({ context }) => ({
      type: "interrupt-cues" as const,
      runNumber: context.runNumber,
      reason: "stop" as const,
    })),
    restartRun: assign({
      runNumber: ({ context }) => context.runNumber + 1,
      position: () => createPresentationPlaybackPosition(0, "before-actions"),
      anchorClockTimeMs: 0,
      anchorPresentationTimeMs: 0,
      consumedCueIds: () => new Set<string>(),
      passedWaitIds: () => new Set<PresentationWaitId>(),
      pendingWait: null,
      outstandingLearnerWaitId: ({ context }) => firstOutstandingLearnerWaitId(context.waits),
      mediaStartPending: false,
    }),
    markPendingWaitPassed: assign({
      passedWaitIds: ({ context }) => {
        if (!context.pendingWait) {
          throw new Error("Presentation cannot pass a Wait without a pending Wait.");
        }
        return new Set([...context.passedWaitIds, context.pendingWait.id]);
      },
    }),
    clearPendingWait: assign({ pendingWait: null }),
    requestMediaStart: assign(({ event }) => {
      if (event.type !== "media-start-requested") {
        throw new Error("Presentation media-start request received an unexpected event.");
      }
      return { mediaStartPending: true };
    }),
    cancelMediaStart: assign({ mediaStartPending: false }),
    markLearnerWaitSatisfied: assign({
      outstandingLearnerWaitId: ({ context }) =>
        context.outstandingLearnerWaitId === pendingLearnerWait(context).id
          ? nextOutstandingLearnerWaitId(context)
          : context.outstandingLearnerWaitId,
    }),
    throwWorkerDefect: ({ event }) => {
      if (event.type !== "cue-worker-defect") {
        throw new Error("Presentation cue defect action received an unexpected event.");
      }
      throw event.error;
    },
  },
});

const fixedWaitStateSeekTransitions = [
  {
    guard: "seekAtWait",
    target: "paused",
    actions: [
      "interruptForSeek",
      "consumeSeekCues",
      "reconcileWaitPassageForSeek",
      "applySeek",
      "clearPendingWait",
    ],
  },
  {
    guard: "seekAtDuration",
    target: "completed",
    actions: [
      "interruptForSeek",
      "consumeSeekCues",
      "reconcileWaitPassageForSeek",
      "applySeek",
      "clearPendingWait",
    ],
  },
  {
    target: "paused",
    actions: [
      "interruptForSeek",
      "consumeSeekCues",
      "reconcileWaitPassageForSeek",
      "applySeek",
      "clearPendingWait",
    ],
  },
] as const;

const presentationPlaybackMachine = presentationPlaybackMachineSetup.createMachine({
  id: "presentation-playback",
  context: ({ input }) => ({
    surfaceId: input.timeline.surfaceId,
    durationMs: input.timeline.durationMs,
    clockSource: input.clockSource,
    cueExecutor: input.cueExecutor,
    gatePort: input.gatePort,
    autoAdvance: input.autoAdvance,
    publishCueReport: input.publishCueReport,
    cues: input.timeline.cues,
    waits: input.timeline.waits,
    runNumber: 1,
    position: createPresentationPlaybackPosition(0, "before-actions"),
    anchorClockTimeMs: 0,
    anchorPresentationTimeMs: 0,
    consumedCueIds: new Set<string>(),
    passedWaitIds: new Set<PresentationWaitId>(),
    pendingWait: null,
    outstandingLearnerWaitId: firstOutstandingLearnerWaitId(input.timeline.waits),
    mediaStartPending: false,
  }),
  invoke: {
    id: "cueWorker",
    src: "cueWorker",
    input: ({ context }) => ({
      cueExecutor: context.cueExecutor,
      publishCueReport: context.publishCueReport,
    }),
  },
  initial: "awaiting-start",
  on: {
    restart: {
      target: ".awaiting-start",
      actions: ["interruptForRestart", "restartRun"],
    },
    stop: {
      target: ".stopped",
      actions: ["interruptForStop", "cancelMediaStart"],
    },
    "surface-navigation-committed": {
      guard: "navigationCommittedForCurrentRun",
      target: ".stopped",
      actions: ["interruptForStop", "cancelMediaStart"],
    },
    "reposition-started": { actions: "interruptForReposition" },
    "cue-worker-defect": { actions: "throwWorkerDefect" },
    "media-start-requested": { actions: "requestMediaStart" },
    "media-start-cancelled": { actions: "cancelMediaStart" },
  },
  states: {
    "awaiting-start": {
      on: {
        play: [
          {
            guard: "hasWaitAtPlayBoundary",
            target: "settling-wait-cues",
            actions: "settleAtPlayBoundary",
          },
          { guard: "atDuration", target: "completed", actions: "cancelMediaStart" },
          {
            guard: "navigationBeforeMediaStart",
            target: "settling-boundary-cues",
            actions: ["resolveCurrentPositionAfterActions", "settleCurrentCues", "anchorPlayback"],
          },
          {
            guard: "mediaStartPending",
            target: "starting-media",
            actions: ["resolveCurrentPositionAfterActions", "enqueueCurrentCues", "anchorPlayback"],
          },
          {
            target: "playing",
            actions: ["resolveCurrentPositionAfterActions", "enqueueCurrentCues", "anchorPlayback"],
          },
        ],
        seek: [
          {
            guard: "seekAtStart",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtWait",
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtDuration",
            target: "completed",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
        ],
      },
    },
    playing: {
      invoke: {
        src: "playbackClock",
        input: ({ context }) => ({
          clockSource: context.clockSource,
          anchorClockTimeMs: context.anchorClockTimeMs,
          anchorPresentationTimeMs: context.anchorPresentationTimeMs,
          durationMs: context.durationMs,
        }),
      },
      on: {
        "clock-tick": [
          {
            guard: "clockCrossedWait",
            target: "settling-wait-cues",
            actions: "settleAtCrossedWait",
          },
          {
            guard: "clockReachedDuration",
            target: "settling-cues",
            actions: ["enqueueEndpointCues", "applyClockTick"],
          },
          { actions: ["enqueueClockCues", "applyClockTick"] },
        ],
        pause: { target: "paused", actions: "cancelMediaStart" },
        seek: [
          {
            guard: "seekAtWait",
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtDuration",
            target: "completed",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            target: "playing",
            reenter: true,
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applyPlayingSeek",
            ],
          },
        ],
      },
    },
    "starting-media": {
      on: {
        "media-start-confirmed": [
          {
            guard: "clockCrossedWait",
            target: "settling-wait-cues",
            actions: "settleAtCrossedWait",
          },
          {
            guard: "clockReachedDuration",
            target: "settling-cues",
            actions: ["enqueueEndpointCues", "confirmMediaStart"],
          },
          { target: "playing", actions: ["enqueueClockCues", "confirmMediaStart"] },
        ],
        "media-start-cancelled": { target: "paused", actions: "cancelMediaStart" },
        pause: { target: "paused", actions: "cancelMediaStart" },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "settling-cues": {
      on: {
        "cue-worker-drained": { guard: "drainedCurrentRun", target: "completed" },
        pause: {
          target: "paused",
          actions: ["interruptForPause", "clearPendingWait", "cancelMediaStart"],
        },
        "reposition-started": {
          target: "paused",
          actions: ["interruptForReposition", "clearPendingWait", "cancelMediaStart"],
        },
        seek: [
          {
            guard: "seekAtWait",
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtDuration",
            target: "completed",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            target: "playing",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applyPlayingSeek",
            ],
          },
        ],
      },
    },
    "settling-wait-cues": {
      on: {
        "cue-worker-drained": [
          { guard: "drainedCurrentRunAtManualWait", target: "held-manual" },
          { guard: "drainedCurrentRunAtLearnerWait", target: "held-learner-waiting" },
        ],
        pause: {
          target: "paused",
          actions: ["interruptForPause", "clearPendingWait", "cancelMediaStart"],
        },
        "reposition-started": {
          target: "paused",
          actions: ["interruptForReposition", "clearPendingWait", "cancelMediaStart"],
        },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "releasing-before-wait": {
      on: {
        "boundary-release-published": [
          {
            guard: "boundaryReleasePublishedWithMediaStart",
            target: "settling-boundary-cues",
            actions: "settleCurrentCues",
          },
          {
            guard: "boundaryReleasePublishedForCurrentRun",
            target: "playing",
            actions: "enqueueCurrentCues",
          },
        ],
        pause: { target: "paused", actions: "cancelMediaStart" },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "settling-boundary-cues": {
      on: {
        "cue-worker-drained": [
          { guard: "drainedCurrentRunWithMediaStart", target: "starting-media" },
          { guard: "drainedCurrentRun", target: "playing", actions: "anchorPlaybackNow" },
        ],
        pause: {
          target: "paused",
          actions: ["interruptForPause", "cancelMediaStart"],
        },
        "reposition-started": {
          target: "paused",
          actions: ["interruptForReposition", "cancelMediaStart"],
        },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "releasing-before-wait-at-duration": {
      on: {
        "boundary-release-published": {
          guard: "boundaryReleasePublishedForCurrentRun",
          target: "settling-cues",
          actions: "settleCurrentCues",
        },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "held-manual": {
      on: {
        advance: [
          {
            guard: "pendingWaitBeforeActionsAtDuration",
            target: "releasing-before-wait-at-duration",
            actions: [
              "markPendingWaitPassed",
              "resolveBeforeWaitBoundary",
              "clearPendingWait",
              "cancelMediaStart",
            ],
          },
          {
            guard: "pendingWaitBeforeActions",
            target: "releasing-before-wait",
            actions: [
              "markPendingWaitPassed",
              "resolveBeforeWaitBoundary",
              "clearPendingWait",
              "anchorPlayback",
            ],
          },
          {
            guard: "atDuration",
            target: "completed",
            actions: ["markPendingWaitPassed", "clearPendingWait", "cancelMediaStart"],
          },
          {
            guard: "mediaStartPending",
            target: "starting-media",
            actions: ["markPendingWaitPassed", "clearPendingWait", "anchorPlayback"],
          },
          {
            target: "playing",
            actions: ["markPendingWaitPassed", "clearPendingWait", "anchorPlayback"],
          },
        ],
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "held-learner-waiting": {
      invoke: {
        id: "learnerGate",
        src: "gateObserver",
        input: ({ context }) => ({
          gatePort: context.gatePort,
          requirement: pendingLearnerWait(context).requirement,
        }),
        onDone: [
          {
            guard: "autoAdvanceBeforeActionsAtDuration",
            target: "releasing-before-wait-at-duration",
            actions: [
              "markLearnerWaitSatisfied",
              "markPendingWaitPassed",
              "resolveBeforeWaitBoundary",
              "clearPendingWait",
            ],
          },
          {
            guard: "autoAdvanceBeforeActions",
            target: "releasing-before-wait",
            actions: [
              "markLearnerWaitSatisfied",
              "markPendingWaitPassed",
              "resolveBeforeWaitBoundary",
              "clearPendingWait",
              "anchorPlaybackNow",
            ],
          },
          {
            guard: "autoAdvanceAtDuration",
            target: "completed",
            actions: ["markLearnerWaitSatisfied", "markPendingWaitPassed", "clearPendingWait"],
          },
          {
            guard: "autoAdvanceEnabled",
            target: "playing",
            actions: [
              "markLearnerWaitSatisfied",
              "markPendingWaitPassed",
              "clearPendingWait",
              "anchorPlaybackNow",
            ],
          },
          {
            target: "held-learner-ready",
            actions: ["markLearnerWaitSatisfied", "markPendingWaitPassed"],
          },
        ],
      },
      on: {
        "reposition-started": {
          target: "paused",
          actions: ["interruptForReposition", "clearPendingWait", "cancelMediaStart"],
        },
        seek: fixedWaitStateSeekTransitions,
      },
    },
    "held-learner-ready": {
      on: {
        advance: [
          {
            guard: "pendingWaitBeforeActionsAtDuration",
            target: "releasing-before-wait-at-duration",
            actions: ["resolveBeforeWaitBoundary", "clearPendingWait", "cancelMediaStart"],
          },
          {
            guard: "pendingWaitBeforeActions",
            target: "releasing-before-wait",
            actions: ["resolveBeforeWaitBoundary", "clearPendingWait", "anchorPlayback"],
          },
          {
            guard: "atDuration",
            target: "completed",
            actions: ["clearPendingWait", "cancelMediaStart"],
          },
          {
            guard: "mediaStartPending",
            target: "starting-media",
            actions: ["clearPendingWait", "anchorPlayback"],
          },
          {
            target: "playing",
            actions: ["clearPendingWait", "anchorPlayback"],
          },
        ],
        seek: fixedWaitStateSeekTransitions,
      },
    },
    paused: {
      on: {
        play: [
          {
            guard: "hasWaitAtPlayBoundary",
            target: "settling-wait-cues",
            actions: "settleAtPlayBoundary",
          },
          { guard: "atDuration", target: "completed", actions: "cancelMediaStart" },
          {
            guard: "navigationBeforeMediaStart",
            target: "settling-boundary-cues",
            actions: ["resolveCurrentPositionAfterActions", "settleCurrentCues", "anchorPlayback"],
          },
          {
            guard: "mediaStartPending",
            target: "starting-media",
            actions: ["resolveCurrentPositionAfterActions", "enqueueCurrentCues", "anchorPlayback"],
          },
          {
            target: "playing",
            actions: ["resolveCurrentPositionAfterActions", "enqueueCurrentCues", "anchorPlayback"],
          },
        ],
        seek: [
          {
            guard: "seekAtWait",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtDuration",
            target: "completed",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
        ],
      },
    },
    completed: {
      on: {
        seek: [
          {
            guard: "seekAtWait",
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            guard: "seekAtDuration",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
          {
            target: "paused",
            actions: [
              "interruptForSeek",
              "consumeSeekCues",
              "reconcileWaitPassageForSeek",
              "applySeek",
            ],
          },
        ],
      },
    },
    stopped: {},
  },
});

function readMachinePhase(value: unknown): PresentationPlaybackMachinePhase {
  switch (value) {
    case "awaiting-start":
    case "playing":
    case "paused":
    case "completed":
    case "stopped":
      return value;
    case "starting-media":
      return "playing";
    case "settling-cues":
    case "settling-wait-cues":
    case "settling-boundary-cues":
    case "releasing-before-wait":
    case "releasing-before-wait-at-duration":
      return "playing";
    case "held-manual":
    case "held-learner-waiting":
    case "held-learner-ready":
      return "held";
    default:
      throw new Error(`Presentation actor entered impossible state "${String(value)}".`);
  }
}

function readAdvancementLifecycle(
  value: unknown,
  mediaStartPending: boolean,
): PresentationAdvancementLifecycle {
  if (
    value === "settling-cues" ||
    value === "settling-wait-cues" ||
    value === "settling-boundary-cues"
  ) {
    return "suspended";
  }
  if (value === "releasing-before-wait" || value === "releasing-before-wait-at-duration") {
    return mediaStartPending ? "suspended" : "advancing";
  }
  if (value === "starting-media") return "awaiting-media-start";
  if (mediaStartPending) return "awaiting-media-start";
  return value === "playing" ? "advancing" : "suspended";
}

export function createPresentationPlaybackMachine(
  input: PresentationPlaybackMachineInput,
): PresentationPlaybackMachine {
  const actor = createActor(presentationPlaybackMachine, { input });
  actor.start();

  const readSnapshot = (): PresentationPlaybackMachineSnapshot => {
    const snapshot = actor.getSnapshot();
    const phase = readMachinePhase(snapshot.value);
    return {
      phase,
      ...(snapshot.value === "held-manual"
        ? { hold: { kind: "manual" as const, waitId: pendingManualWait(snapshot.context).id } }
        : snapshot.value === "held-learner-waiting"
          ? {
              hold: {
                kind: "learner" as const,
                waitId: pendingLearnerWait(snapshot.context).id,
                status: "waiting" as const,
              },
            }
          : snapshot.value === "held-learner-ready"
            ? {
                hold: {
                  kind: "learner" as const,
                  waitId: pendingLearnerWait(snapshot.context).id,
                  status: "ready" as const,
                },
              }
            : {}),
      runNumber: snapshot.context.runNumber,
      surfaceId: snapshot.context.surfaceId,
      position: snapshot.context.position,
      advancement: readAdvancementLifecycle(snapshot.value, snapshot.context.mediaStartPending),
      boundaryReleasePending:
        snapshot.value === "releasing-before-wait" ||
        snapshot.value === "releasing-before-wait-at-duration",
      durationMs: snapshot.context.durationMs,
      outstandingLearnerWaitId: snapshot.context.outstandingLearnerWaitId,
    };
  };

  return Object.freeze({
    getSnapshot: readSnapshot,
    subscribe(listener: (snapshot: PresentationPlaybackMachineSnapshot) => void) {
      let active = true;
      const subscription = actor.subscribe(() => {
        if (active) listener(readSnapshot());
      });
      return () => {
        if (!active) return;
        active = false;
        subscription.unsubscribe();
      };
    },
    play: () => {
      const snapshot = actor.getSnapshot();
      const phase = readMachinePhase(snapshot.value);
      const needsAnchor =
        (phase === "awaiting-start" || phase === "paused") &&
        snapshot.context.position.timeMs < snapshot.context.durationMs;
      actor.send({
        type: "play",
        anchorClockTimeMs: needsAnchor ? finiteClockReadingFrom(input.clockSource) : 0,
      });
    },
    pause: () => actor.send({ type: "pause" }),
    advance: () => {
      const snapshot = actor.getSnapshot();
      const phase = readMachinePhase(snapshot.value);
      const needsAnchor =
        phase === "held" && snapshot.context.position.timeMs < snapshot.context.durationMs;
      actor.send({
        type: "advance",
        anchorClockTimeMs: needsAnchor ? finiteClockReadingFrom(input.clockSource) : 0,
      });
    },
    confirmBoundaryReleasePublished: (runNumber: number) =>
      actor.send({ type: "boundary-release-published", runNumber }),
    beginMediaStart: () => {
      const phase = readMachinePhase(actor.getSnapshot().value);
      if (phase !== "awaiting-start" && phase !== "paused" && phase !== "held") {
        throw new Error(`Cannot begin Presentation media start while ${phase}.`);
      }
      actor.send({ type: "media-start-requested" });
    },
    confirmMediaStart: () => {
      const snapshot = actor.getSnapshot();
      if (!snapshot.context.mediaStartPending || snapshot.value !== "starting-media") {
        throw new Error("Cannot confirm an inactive Presentation media start.");
      }
      const projectedTimeMs = projectedClockTime({
        anchorClockTimeMs: snapshot.context.anchorClockTimeMs,
        anchorPresentationTimeMs: snapshot.context.anchorPresentationTimeMs,
        confirmedTimeMs: snapshot.context.position.timeMs,
        durationMs: snapshot.context.durationMs,
        nowMs: snapshot.context.clockSource.nowMs(),
      });
      actor.send({ type: "media-start-confirmed", projectedTimeMs });
    },
    cancelMediaStart: () => actor.send({ type: "media-start-cancelled" }),
    seek: (position: PresentationPlaybackPosition) => {
      const snapshot = actor.getSnapshot();
      const needsAnchor =
        readMachinePhase(snapshot.value) === "playing" &&
        position.timeMs < snapshot.context.durationMs;
      actor.send({
        type: "seek",
        position,
        anchorClockTimeMs: needsAnchor ? finiteClockReadingFrom(input.clockSource) : 0,
      });
    },
    beginReposition: (reason: PresentationRepositionInterruptionReason) =>
      actor.send({ type: "reposition-started", reason }),
    restart: () => actor.send({ type: "restart" }),
    stop: () => actor.send({ type: "stop" }),
    dispose: () => actor.stop(),
  });
}
