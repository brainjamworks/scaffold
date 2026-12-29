import { EmbeddedDataIdSchema, EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { createPresentationPlaybackPosition } from "@/presentation/model";

import type { CompiledInternalClockSurfaceTimeline } from "./compiled-presentation-program";
import type {
  PresentationCueExecutionOutcome,
  PresentationFeatureStateReconstructor,
} from "./presentation-cue-executor";
import { createRepositionerWithMalformedCue } from "./malformed-playback-cases.mjs";
import { createPresentationSurfaceRepositioner } from "./presentation-surface-repositioner";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const OWNER_A = EmbeddedNodeIdSchema.parse("owner0000001");
const OWNER_B = EmbeddedNodeIdSchema.parse("owner0000002");
const OWNER_C = EmbeddedNodeIdSchema.parse("owner0000003");
const TARGET_A = EmbeddedNodeIdSchema.parse("target000001");
const TARGET_B = EmbeddedNodeIdSchema.parse("target000002");
const TARGET_C = EmbeddedNodeIdSchema.parse("target000003");

describe("createPresentationSurfaceRepositioner", () => {
  it("restores every reconstructable owner before replaying only due state cues in stable order", async () => {
    const calls: string[] = [];
    const replaceForOwners = vi.fn((ownerIds: readonly string[]) => {
      calls.push(`baseline:${ownerIds.join(",")}`);
    });
    const featureStateReconstructor: PresentationFeatureStateReconstructor = {
      async reconstruct({ command, atMs }) {
        calls.push(`execute:${command.type}@${atMs}`);
        return { kind: "succeeded" };
      },
    };
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
        cue("action000002", 150, OWNER_A, TARGET_A, "play-audio", "consume"),
        cue("action000003", 200, OWNER_B, TARGET_B, "select-b", "reconstruct-state"),
        cue("action000004", 200, OWNER_A, TARGET_A, "select-a-again", "reconstruct-state"),
        cue("action000005", 800, OWNER_C, TARGET_C, "select-c", "reconstruct-state"),
      ]),
      featureViewBaseline: { replaceForOwners },
      featureStateReconstructor,
    });

    const report = await repositioner.reposition(position(250));

    expect(calls).toEqual([
      `baseline:${OWNER_A},${OWNER_B},${OWNER_C}`,
      "execute:select-a@100",
      "execute:select-b@200",
      "execute:select-a-again@200",
    ]);
    expect(report).toMatchObject({
      kind: "applied",
      position: { timeMs: 250, side: "after-actions" },
      cueReports: [
        { cueId: "action000001", outcome: { kind: "succeeded" } },
        { cueId: "action000003", outcome: { kind: "succeeded" } },
        { cueId: "action000004", outcome: { kind: "succeeded" } },
      ],
    });
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.cueReports)).toBe(true);
    expect(Object.isFrozen(report.cueReports[0]?.outcome)).toBe(true);
  });

  it("retains independent expected command refusals", async () => {
    const outcomes: PresentationCueExecutionOutcome[] = [
      { kind: "succeeded" },
      {
        kind: "target-not-reached",
        result: { kind: "missing-target", requestedId: TARGET_B },
      },
      {
        kind: "control-command-error",
        error: { reason: "playback-not-allowed" },
      },
    ];
    const reconstruct = vi.fn(async () => requirePresent(outcomes.shift()));
    const featureStateReconstructor: PresentationFeatureStateReconstructor = { reconstruct };
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "first", "reconstruct-state"),
        cue("action000002", 200, OWNER_B, TARGET_B, "second", "reconstruct-state"),
        cue("action000003", 300, OWNER_C, TARGET_C, "third", "reconstruct-state"),
      ]),
      featureViewBaseline: { replaceForOwners: vi.fn() },
      featureStateReconstructor,
    });

    const report = await repositioner.reposition(position(300));

    expect(report.cueReports.map(({ outcome }) => outcome)).toEqual([
      { kind: "succeeded" },
      {
        kind: "target-not-reached",
        result: { kind: "missing-target", requestedId: TARGET_B },
      },
      {
        kind: "control-command-error",
        error: { reason: "playback-not-allowed" },
      },
    ]);
    expect(reconstruct).toHaveBeenCalledTimes(3);
  });

  it("aborts an older asynchronous request before applying the newer baseline", async () => {
    let featureState = "initial";
    let finishFirst: ((outcome: PresentationCueExecutionOutcome) => void) | undefined;
    let firstSignal: AbortSignal | undefined;
    const featureStateReconstructor: PresentationFeatureStateReconstructor = {
      reconstruct: vi.fn(
        ({ command, signal }) =>
          new Promise<PresentationCueExecutionOutcome>((resolve) => {
            firstSignal = signal;
            finishFirst = (outcome) => {
              if (!signal.aborted) featureState = command.type;
              resolve(outcome);
            };
          }),
      ),
    };
    const replaceForOwners = vi.fn(() => {
      featureState = "baseline";
    });
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
      ]),
      featureViewBaseline: { replaceForOwners },
      featureStateReconstructor,
    });

    const first = repositioner.reposition(position(100));
    await Promise.resolve();
    const second = await repositioner.reposition(position(0));

    expect(firstSignal?.aborted).toBe(true);
    finishFirst?.({ kind: "succeeded" });

    await expect(first).resolves.toMatchObject({
      kind: "superseded",
      position: { timeMs: 100, side: "after-actions" },
    });
    expect(second).toMatchObject({
      kind: "applied",
      position: { timeMs: 0, side: "after-actions" },
      cueReports: [],
    });
    expect(featureState).toBe("baseline");
    expect(replaceForOwners).toHaveBeenCalledTimes(2);
  });

  it("aborts in-flight reconstruction when disposed and prevents a stale commit", async () => {
    let featureState = "initial";
    let finishExecution: ((outcome: PresentationCueExecutionOutcome) => void) | undefined;
    let executionSignal: AbortSignal | undefined;
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
      ]),
      featureViewBaseline: {
        replaceForOwners: vi.fn(() => {
          featureState = "baseline";
        }),
      },
      featureStateReconstructor: {
        reconstruct: vi.fn(
          ({ command, signal }) =>
            new Promise<PresentationCueExecutionOutcome>((resolve) => {
              executionSignal = signal;
              finishExecution = (outcome) => {
                if (!signal.aborted) featureState = command.type;
                resolve(outcome);
              };
            }),
        ),
      },
    });

    const pending = repositioner.reposition(position(100));
    await Promise.resolve();
    repositioner.dispose();

    expect(executionSignal?.aborted).toBe(true);
    finishExecution?.({ kind: "succeeded" });
    await expect(pending).resolves.toMatchObject({
      kind: "superseded",
      position: { timeMs: 100, side: "after-actions" },
    });
    expect(featureState).toBe("baseline");
  });

  it("leaves programming defects observable", async () => {
    const defect = new Error("broken binding identity");
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
      ]),
      featureViewBaseline: { replaceForOwners: vi.fn() },
      featureStateReconstructor: {
        reconstruct: vi.fn(async () => Promise.reject(defect)),
      },
    });

    await expect(repositioner.reposition(position(100))).rejects.toBe(defect);
  });

  it("excludes exact before-actions state and reconstructs it only on the after-actions side", async () => {
    let featureState = "initial";
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
      ]),
      featureViewBaseline: {
        replaceForOwners: vi.fn(() => {
          featureState = "baseline";
        }),
      },
      featureStateReconstructor: {
        reconstruct: vi.fn(async ({ command }) => {
          featureState = command.type;
          return { kind: "succeeded" as const };
        }),
      },
    });

    await repositioner.reposition(position(100, "before-actions"));
    expect(featureState).toBe("baseline");

    await repositioner.reposition(position(100));
    expect(featureState).toBe("select-a");

    await repositioner.reposition(position(100, "before-actions"));
    expect(featureState).toBe("baseline");
  });

  it("never reconstructs or navigates for consume navigate-surface cues", async () => {
    const destinationSurfaceId = EmbeddedNodeIdSchema.parse("surface00002");
    const calls: string[] = [];
    const replaceForOwners = vi.fn((ownerIds: readonly string[]) => {
      calls.push(`baseline:${ownerIds.join(",")}`);
    });
    const reconstruct = vi.fn(async ({ command }) => {
      calls.push(`reconstruct:${command.type}`);
      return { kind: "succeeded" as const };
    });
    const repositioner = createPresentationSurfaceRepositioner({
      timeline: timeline([
        cue("action000001", 100, OWNER_A, TARGET_A, "select-a", "reconstruct-state"),
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("action000002"),
          atMs: 200,
          command: Object.freeze({
            kind: "navigate-surface" as const,
            surfaceId: destinationSurfaceId,
          }),
          seekBehavior: "consume" as const,
        }),
        cue("action000003", 300, OWNER_B, TARGET_B, "select-b", "reconstruct-state"),
      ]),
      featureViewBaseline: { replaceForOwners },
      featureStateReconstructor: { reconstruct },
    });

    const atNavigation = await repositioner.reposition(position(200));
    const afterNavigation = await repositioner.reposition(position(500));

    expect(calls).toEqual([
      `baseline:${OWNER_A},${OWNER_B}`,
      "reconstruct:select-a",
      `baseline:${OWNER_A},${OWNER_B}`,
      "reconstruct:select-a",
      "reconstruct:select-b",
    ]);
    expect(atNavigation.cueReports.map(({ cueId }) => cueId)).toEqual(["action000001"]);
    expect(afterNavigation.cueReports.map(({ cueId }) => cueId)).toEqual([
      "action000001",
      "action000003",
    ]);
  });

  it("rejects a malformed timeline that marks navigate-surface as reconstruct-state", () => {
    const replaceForOwners = vi.fn();
    const reconstruct = vi.fn();
    expect(() =>
      createRepositionerWithMalformedCue(
        {
          timeline: timeline([]),
          featureViewBaseline: { replaceForOwners },
          featureStateReconstructor: { reconstruct },
        },
        {
          id: EmbeddedDataIdSchema.parse("action000009"),
          atMs: 200,
          command: {
            kind: "navigate-surface",
            surfaceId: EmbeddedNodeIdSchema.parse("surface00002"),
          },
          seekBehavior: "reconstruct-state",
        },
      ),
    ).toThrow(/cannot reconstruct non-target cue/i);
    expect(replaceForOwners).not.toHaveBeenCalled();
    expect(reconstruct).not.toHaveBeenCalled();
  });
});

function position(timeMs: number, side: "before-actions" | "after-actions" = "after-actions") {
  return createPresentationPlaybackPosition(timeMs, side);
}

function timeline(
  cues: CompiledInternalClockSurfaceTimeline["cues"],
): CompiledInternalClockSurfaceTimeline {
  return Object.freeze({
    surfaceId: SURFACE_ID,
    durationMs: 1_000,
    cues: Object.freeze(cues),
    waits: Object.freeze([]),
  });
}

function cue(
  id: string,
  atMs: number,
  ownerId: typeof OWNER_A,
  targetId: typeof TARGET_A,
  type: string,
  seekBehavior: "reconstruct-state" | "consume",
): CompiledInternalClockSurfaceTimeline["cues"][number] {
  return Object.freeze({
    id: EmbeddedDataIdSchema.parse(id),
    atMs,
    command: { kind: "target-command" as const, ownerId, targetId, type },
    seekBehavior,
  });
}

function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
