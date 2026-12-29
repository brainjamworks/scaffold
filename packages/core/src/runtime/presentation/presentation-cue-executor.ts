import { EmbeddedDataIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Result as ResultType } from "better-result";

import type {
  ControlBindingRegistry,
  ControlCommandError,
} from "@/document/control-binding/control-binding";
import type { ControlValue } from "@/document/control-binding/control-definition";
import type {
  SemanticTargetInteractionCoordinator,
  SemanticTargetInteractionResult,
} from "@/document/semantic-target-interaction/semantic-target-interaction-coordinator";
import type { SemanticInteractionOrigin } from "@/document/semantic-target-interaction/semantic-target-interaction";

import {
  presentationActionStartPosition,
  selectedLayersAt,
  type CompiledOwnerLayerTrack,
} from "@/presentation/model";

import {
  isValidSurfaceExitBlocker,
  type PresentationLearnerWaitSurfaceExitBlocker,
  type SurfaceExitBlocker,
  type SurfaceChangeRefused,
} from "@/runtime/foundation/surface-exit";

export interface PresentationTargetCommand {
  readonly kind: "target-command";
  readonly ownerId: EmbeddedNodeId;
  readonly targetId: EmbeddedNodeId;
  readonly type: string;
  readonly input?: ControlValue;
}

export interface PresentationNavigateSurfaceCommand {
  readonly kind: "navigate-surface";
  readonly surfaceId: EmbeddedNodeId;
}

export type PresentationCueCommand = PresentationTargetCommand | PresentationNavigateSurfaceCommand;

export type PresentationSurfaceNavigationRefusal =
  | { readonly reason: "cancelled"; readonly targetSurfaceId: EmbeddedNodeId }
  | SurfaceChangeRefused;

export type PresentationSurfaceChangeResult = ResultType<
  void,
  PresentationSurfaceNavigationRefusal
>;

export type PresentationSurfaceChangePort = (
  targetSurfaceId: EmbeddedNodeId,
) => PresentationSurfaceChangeResult | Promise<PresentationSurfaceChangeResult>;

export type PresentationCueExecutionOutcome =
  | { readonly kind: "succeeded" }
  | {
      readonly kind: "target-not-reached";
      readonly result: Exclude<SemanticTargetInteractionResult, { readonly kind: "reached" }>;
    }
  | {
      readonly kind: "control-command-error";
      readonly error: ControlCommandError;
    }
  | {
      readonly kind: "surface-navigation-refused";
      readonly error: PresentationSurfaceNavigationRefusal;
    };

export type PresentationCueOutcome =
  | PresentationCueExecutionOutcome
  | {
      readonly kind: "session-interrupted";
      readonly reason: "pause" | "seek" | "restart" | "stop";
    };

export interface PresentationCueReport {
  readonly runNumber: number;
  readonly surfaceId: string;
  readonly cueId: string;
  readonly scheduledAtMs: number;
  readonly outcome: PresentationCueOutcome;
}

export interface PresentationCueExecutor {
  execute(input: {
    readonly command: PresentationCueCommand;
    readonly signal: AbortSignal;
    readonly atMs?: number;
  }): Promise<PresentationCueExecutionOutcome>;
}

export interface PresentationFeatureStateReconstructor {
  reconstruct(input: {
    readonly command: PresentationTargetCommand;
    readonly signal: AbortSignal;
    readonly atMs?: number;
  }): Promise<PresentationCueExecutionOutcome>;
}

export type PresentationCueExecutionOwner = PresentationCueExecutor &
  PresentationFeatureStateReconstructor;

export function createPresentationCueExecutor({
  semanticTargets,
  controlBindings,
  origin,
  requestSurfaceChange,
  layerTracks,
}: {
  readonly semanticTargets: Pick<SemanticTargetInteractionCoordinator, "activate">;
  readonly controlBindings: Pick<ControlBindingRegistry, "get">;
  readonly origin: SemanticInteractionOrigin;
  readonly requestSurfaceChange?: PresentationSurfaceChangePort;
  readonly layerTracks?: readonly CompiledOwnerLayerTrack[];
}): PresentationCueExecutionOwner {
  const checkTargetAncestors = async (
    command: PresentationTargetCommand,
    signal: AbortSignal,
    atMs: number | undefined,
  ): Promise<Extract<
    PresentationCueExecutionOutcome,
    { readonly kind: "target-not-reached" }
  > | null> => {
    const selectedLayerByOwnerId =
      layerTracks && layerTracks.length > 0 && atMs !== undefined
        ? selectedLayersAt(layerTracks, presentationActionStartPosition(atMs))
        : undefined;
    const targetResult = await semanticTargets.activate(command.targetId, {
      origin,
      signal,
      commandOwnerId: command.ownerId,
      ...(selectedLayerByOwnerId ? { selectedLayerByOwnerId } : {}),
    });
    if (targetResult.kind !== "reached") {
      return { kind: "target-not-reached" as const, result: targetResult };
    }
    if (targetResult.requestedId !== command.targetId) {
      throw new Error(`Presentation reached target identity does not match "${command.targetId}".`);
    }
    return null;
  };
  const executeAgainstBinding = async (
    command: PresentationTargetCommand,
    signal: AbortSignal,
    binding: ReturnType<typeof controlBindings.get>,
  ): Promise<PresentationCueExecutionOutcome> => {
    if (!binding) {
      throw new Error(`Presentation owner "${command.ownerId}" has no current Control Binding.`);
    }
    const commandExecutor = binding.commandExecutor;
    if (!commandExecutor) {
      throw new Error(`Presentation owner "${command.ownerId}" has no Command Executor.`);
    }
    const commandResult = await commandExecutor.execute({
      targetId: command.targetId,
      type: command.type,
      ...(Object.hasOwn(command, "input") ? { input: command.input } : {}),
      signal,
    });
    if (commandResult.isErr()) {
      return { kind: "control-command-error", error: commandResult.error };
    }
    return { kind: "succeeded" };
  };
  const executeSurfaceNavigation = async (
    command: PresentationNavigateSurfaceCommand,
    signal: AbortSignal,
  ): Promise<PresentationCueExecutionOutcome> => {
    if (!requestSurfaceChange) {
      throw new Error(
        `Presentation navigation cue to Surface "${command.surfaceId}" has no Surface change handler.`,
      );
    }
    if (signal.aborted) {
      return Object.freeze({
        kind: "surface-navigation-refused" as const,
        error: Object.freeze({
          reason: "cancelled" as const,
          targetSurfaceId: command.surfaceId,
        }),
      });
    }
    const navigationResult = await requestSurfaceChange(command.surfaceId);
    if (navigationResult.isErr()) {
      return Object.freeze({
        kind: "surface-navigation-refused" as const,
        error: validateAndFreezeSurfaceNavigationRefusal(navigationResult.error, command.surfaceId),
      });
    }
    return Object.freeze({ kind: "succeeded" as const });
  };
  const executor: PresentationCueExecutionOwner = {
    async execute({ command, signal, atMs }) {
      if (command.kind === "navigate-surface") {
        return executeSurfaceNavigation(command, signal);
      }
      if (command.kind !== "target-command") {
        throw new Error(
          `Presentation cue executor received unsupported command "${String((command as { readonly kind?: unknown }).kind)}".`,
        );
      }
      const targetOutcome = await checkTargetAncestors(command, signal, atMs);
      if (targetOutcome) return targetOutcome;
      return executeAgainstBinding(command, signal, controlBindings.get(command.ownerId));
    },
    async reconstruct({ command, signal, atMs }) {
      assertTargetReconstructionCommand(command);
      const targetOutcome = await checkTargetAncestors(command, signal, atMs);
      if (targetOutcome) return targetOutcome;
      return executeAgainstBinding(command, signal, controlBindings.get(command.ownerId));
    },
  };
  return Object.freeze(executor);
}

function validateAndFreezeSurfaceNavigationRefusal(
  error: PresentationSurfaceNavigationRefusal,
  expectedTargetSurfaceId: EmbeddedNodeId,
): PresentationSurfaceNavigationRefusal {
  assertSurfaceNavigationRefusal(error, expectedTargetSurfaceId);
  switch (error.reason) {
    case "cancelled": {
      return Object.freeze({
        reason: "cancelled" as const,
        targetSurfaceId: error.targetSurfaceId,
      });
    }
    case "surface-exit-blocked": {
      const [firstBlocker, ...remainingBlockers] = error.blockers;
      const blockers: SurfaceChangeRefused["blockers"] = Object.freeze([
        Object.freeze({ ...firstBlocker }),
        ...remainingBlockers.map((blocker) => Object.freeze({ ...blocker })),
      ]);
      return Object.freeze({
        reason: "surface-exit-blocked" as const,
        activeSurfaceId: error.activeSurfaceId,
        targetSurfaceId: error.targetSurfaceId,
        blockers,
      });
    }
  }
}

function assertTargetReconstructionCommand(command: { readonly kind?: unknown }): void {
  if (command.kind !== "target-command") {
    throw new Error(
      `Presentation feature reconstruction cannot execute command "${String(command.kind)}".`,
    );
  }
}

function assertSurfaceNavigationRefusal(
  error: {
    readonly reason?: unknown;
    readonly targetSurfaceId?: unknown;
    readonly activeSurfaceId?: unknown;
    readonly blockers?: readonly (
      | Exclude<SurfaceExitBlocker, PresentationLearnerWaitSurfaceExitBlocker>
      | (Omit<PresentationLearnerWaitSurfaceExitBlocker, "waitId"> & { readonly waitId: unknown })
    )[];
  },
  expectedTargetSurfaceId: EmbeddedNodeId,
): void {
  if (error.reason !== "cancelled" && error.reason !== "surface-exit-blocked") {
    throw new Error(
      `Unexpected Presentation Surface navigation refusal "${String(error.reason)}".`,
    );
  }
  if (error.targetSurfaceId !== expectedTargetSurfaceId) {
    throw new Error(
      `Presentation Surface navigation refusal target "${String(error.targetSurfaceId)}" does not match "${expectedTargetSurfaceId}".`,
    );
  }
  if (error.reason === "cancelled") return;
  if (!error.blockers?.length) {
    throw new Error(
      `Presentation Surface navigation refusal for "${expectedTargetSurfaceId}" has no blockers.`,
    );
  }
  for (const blocker of error.blockers) {
    const valid =
      blocker.reason === "presentation-learner-wait"
        ? EmbeddedDataIdSchema.safeParse(blocker.waitId).success
        : isValidSurfaceExitBlocker(blocker);
    if (blocker.surfaceId !== error.activeSurfaceId || !valid) {
      throw new Error("Invalid Surface exit blocker for Presentation navigation.");
    }
  }
}
