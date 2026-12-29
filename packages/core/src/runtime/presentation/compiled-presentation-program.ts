import type { EmbeddedDataId } from "@scaffold/contracts";

import type {
  CompiledLearnerRequirement as NeutralCompiledLearnerRequirement,
  CompiledPresentationCue as NeutralCompiledPresentationCue,
  CompiledPresentationWait as NeutralCompiledPresentationWait,
  CompiledSurfacePresentationTimeline,
} from "@/presentation/model";

import type {
  PresentationNavigateSurfaceCommand,
  PresentationTargetCommand,
} from "./presentation-cue-executor";

export type PresentationWaitId = EmbeddedDataId;

export type CompiledLearnerRequirement = NeutralCompiledLearnerRequirement;

export type CompiledPresentationWait = NeutralCompiledPresentationWait;

export interface CompiledTargetPresentationCue {
  readonly id: NeutralCompiledPresentationCue["id"];
  readonly atMs: number;
  readonly command: PresentationTargetCommand;
  readonly seekBehavior: NeutralCompiledPresentationCue["seekBehavior"];
}

export interface CompiledNavigateSurfacePresentationCue {
  readonly id: NeutralCompiledPresentationCue["id"];
  readonly atMs: number;
  readonly command: PresentationNavigateSurfaceCommand;
  readonly seekBehavior: "consume";
}

export type CompiledPresentationCue =
  | CompiledTargetPresentationCue
  | CompiledNavigateSurfacePresentationCue;

export interface CompiledInternalClockSurfaceTimeline {
  readonly surfaceId: string;
  readonly durationMs: number;
  readonly cues: readonly CompiledPresentationCue[];
  readonly waits: readonly CompiledPresentationWait[];
}

export function projectInternalClockSurfaceTimeline(
  program: CompiledSurfacePresentationTimeline,
): CompiledInternalClockSurfaceTimeline {
  const cues = program.cues.map((cue): CompiledPresentationCue => {
    assertSupportedPresentationCue(cue);
    if (cue.command.kind === "target-command") {
      return Object.freeze({
        id: cue.id,
        atMs: cue.atMs,
        command: cue.command,
        seekBehavior: cue.seekBehavior,
      });
    }
    if (cue.seekBehavior !== "consume") {
      throw new Error(
        `Presentation Session navigation cue "${cue.id}" cannot use seek behavior "${cue.seekBehavior}".`,
      );
    }
    return Object.freeze({
      id: cue.id,
      atMs: cue.atMs,
      command: Object.freeze({
        kind: "navigate-surface" as const,
        surfaceId: cue.command.surfaceId,
      }),
      seekBehavior: "consume" as const,
    });
  });
  return Object.freeze({
    surfaceId: program.surfaceId,
    durationMs: program.durationMs,
    cues: Object.freeze(cues),
    waits: program.waits,
  });
}

function assertSupportedPresentationCue(cue: {
  readonly id: string;
  readonly command: { readonly kind?: unknown };
}): void {
  if (cue.command.kind !== "target-command" && cue.command.kind !== "navigate-surface") {
    throw new Error(
      `Presentation Session cue "${cue.id}" uses unsupported command "${String(cue.command.kind)}".`,
    );
  }
}
