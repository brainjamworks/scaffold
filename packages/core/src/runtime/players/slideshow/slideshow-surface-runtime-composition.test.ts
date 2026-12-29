// @vitest-environment happy-dom

import { requestSurfaceChangeWithUnknownRefusal } from "./malformed-slideshow-cases.mjs";

import { Result } from "better-result";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
} from "@scaffold/contracts";

import type {
  ControlCommandRequest,
  ControlCommandResult,
  ControlEvent,
  ControlEventListener,
  EventSource,
} from "@/document/control-binding/control-binding";
import type { SurfaceId } from "@/document/model/course-structure";
import { createSemanticActivationRegistry } from "@/document/semantic-target-interaction";
import type { CompiledSurfacePresentationTimeline } from "@/presentation/model";
import type { CompiledSurfaceLearnerInteractionProgram } from "@/learner-interaction/model";
import { createLearnerInteractionEventKey } from "@/learner-interaction/model";
import {
  createPresentationLayerRuntime,
  PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE,
} from "@/runtime/presentation/presentation-layer-runtime";
import type { SurfaceChangeRefused, SurfaceChangeResult } from "./slideshow-surface-change";
import { createRequestSurfaceChange } from "./slideshow-surface-change";

import type {
  SlideshowSurfaceRuntimeProgram,
  SlideshowSurfaceRuntimeProgramSource,
} from "@/composition/model/slideshow-surface-program";
import {
  createSlideshowSurfaceRuntimeComposition,
  type SlideshowPresentationControls,
  type SlideshowSurfaceRuntimeComposition,
} from "./slideshow-surface-runtime-composition";
import { fixtureDataId, fixtureNodeId, requirePresent } from "./slideshow-test-fixtures";

const SURFACE_ID = fixtureNodeId("surface00001");
const OTHER_SURFACE_ID = fixtureNodeId("surface00002");
const OWNER_ID = fixtureNodeId("controlown001");
const TARGET_ID = fixtureNodeId("controltgt001");

describe("createSlideshowSurfaceRuntimeComposition", () => {
  it("reconstructs feature view before the private Session publishes the visual scene", async () => {
    const order: string[] = [];
    const surfaceRoot = document.createElement("section");
    const target = document.createElement("div");
    target.setAttribute("data-presentation-target-id", TARGET_ID);
    const surfaceAnchor = document.createElement("div");
    surfaceAnchor.setAttribute("data-presentation-target-id", SURFACE_ID);
    surfaceAnchor.append(target);
    surfaceRoot.append(surfaceAnchor);
    document.body.append(surfaceRoot);
    const visualTimeline = Object.freeze({
      surfaceId: SURFACE_ID,
      durationMs: 1_000,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("select000001"),
          atMs: 500,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
      waits: Object.freeze([]),
      visualProgram: Object.freeze({
        surfaceId: SURFACE_ID,
        durationMs: 1_000,
        targetById: new Map([
          [
            TARGET_ID,
            Object.freeze({
              targetId: TARGET_ID,
              initialVisibility: "withheld" as const,
            }),
          ],
        ]),
        segments: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("reveal000001"),
            targetId: TARGET_ID,
            startMs: 500,
            endMs: 1_000,
            visual: Object.freeze({
              kind: "reveal" as const,
              transition: Object.freeze({
                kind: "fade" as const,
                durationMs: 500,
                easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
              }),
            }),
          }),
        ]),
      }),
    }) satisfies CompiledSurfacePresentationTimeline;

    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      surfaceRoot,
      program: { presentation: { timeline: visualTimeline, autoAdvance: false } },
      controlBindings: {
        get: vi.fn(() => ({
          ownerId: OWNER_ID,
          commandExecutor: {
            execute: vi.fn(async () => {
              order.push("execute");
              return Result.ok();
            }),
          },
        })),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => {
          order.push("activate");
          return { kind: "reached" as const, requestedId };
        }),
      },
      featureViewBaseline: {
        replaceForOwners(ownerIds) {
          order.push(`baseline:${ownerIds.join(",")}`);
        },
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    composition.presentationControls?.subscribe(() => order.push("session"));

    expect(composition.presentationVisualRuntime).toBeDefined();
    expect(target).toHaveAttribute("data-presentation-availability", "withheld");
    expect(target).toHaveAttribute("aria-hidden", "true");
    expect(target).toHaveAttribute("inert");

    expect(composition).not.toHaveProperty("presentationSession");
    expect(composition.presentationControls).not.toHaveProperty("seek");
    const seek = await composition.seek?.(1_000);
    expect(seek?.isOk()).toBe(true);
    expect(order).toEqual([`baseline:${OWNER_ID}`, "activate", "execute", "session"]);
    expect(target).toHaveAttribute("data-presentation-availability", "available");
    expect(target).not.toHaveAttribute("aria-hidden");
    expect(target).not.toHaveAttribute("inert");
    expect(target.style.opacity).toBe("1");

    composition.dispose();
    expect(target).not.toHaveAttribute("data-presentation-availability");
    expect(target.style.opacity).toBe("");
    surfaceRoot.remove();
  });

  it("returns a typed range refusal without pausing or reconstructing", async () => {
    const featureViewBaseline = { replaceForOwners: vi.fn() };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: timeline(SURFACE_ID), autoAdvance: false } },
      controlBindings: { get: vi.fn() },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline,
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });

    const result = await composition.seek?.(1_001);

    expect(result?.isErr()).toBe(true);
    if (!result || result.isOk()) throw new Error("Expected the range refusal.");
    expect(result.error).toEqual({
      reason: "seek-out-of-range",
      requestedTimeMs: 1_001,
      durationMs: 1_000,
    });
    expect(Object.isFrozen(result.error)).toBe(true);
    expect(featureViewBaseline.replaceForOwners).not.toHaveBeenCalled();
    expect(composition.presentationControls?.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      position: { timeMs: 0 },
    });
    composition.dispose();
  });

  it("lets only the latest asynchronous seek move the Session", async () => {
    const pendingCommand = deferred<ControlCommandResult>();
    let featureState = "initial";
    let commandSignal: AbortSignal | undefined;
    const featureViewBaseline = {
      replaceForOwners: vi.fn(() => {
        featureState = "baseline";
      }),
    };
    const reconstructableTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("latestcue001"),
          atMs: 100,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: reconstructableTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({
          ownerId: OWNER_ID,
          commandExecutor: {
            execute: vi.fn(({ signal }: ControlCommandRequest) => {
              commandSignal = signal;
              return pendingCommand.promise.then((result) => {
                if (!signal.aborted) featureState = "selected";
                return result;
              });
            }),
          },
        }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline,
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });

    const first = composition.seek?.(100);
    await flushPromises();
    const second = await composition.seek?.(0);
    expect(commandSignal?.aborted).toBe(true);
    pendingCommand.resolve(Result.ok());

    expect(second?.isOk()).toBe(true);
    await expect(first).resolves.toMatchObject({
      value: { kind: "superseded", position: { timeMs: 100, side: "after-actions" } },
    });
    expect(composition.presentationControls?.getSnapshot()).toMatchObject({
      position: { timeMs: 0 },
    });
    expect(featureState).toBe("baseline");
    expect(featureViewBaseline.replaceForOwners).toHaveBeenCalledTimes(2);
    composition.dispose();
  });

  it.each([
    {
      operation: "Pause",
      interrupt: (controls: SlideshowPresentationControls) => controls.pause(),
      phase: "awaiting-start",
    },
    {
      operation: "Stop",
      interrupt: (controls: SlideshowPresentationControls) => controls.stop(),
      phase: "stopped",
    },
  ] as const)(
    "$operation cancels pending baseline reconstruction before feature commands dispatch",
    async ({ interrupt, phase }) => {
      const baseline = deferred<void>();
      const execute = vi.fn(async () => Result.ok());
      let featureState = "initial";
      const reconstructableTimeline = Object.freeze({
        ...timeline(SURFACE_ID),
        cues: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("cancelcue001"),
            atMs: 100,
            command: Object.freeze({
              kind: "target-command" as const,
              ownerId: OWNER_ID,
              targetId: TARGET_ID,
              type: "select",
            }),
            seekBehavior: "reconstruct-state" as const,
          }),
        ]),
      });
      const composition = createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        program: { presentation: { timeline: reconstructableTimeline, autoAdvance: false } },
        controlBindings: {
          get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
        },
        semanticTargets: {
          activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
            kind: "reached" as const,
            requestedId,
          })),
        },
        featureViewBaseline: {
          replaceForOwners: vi.fn(() => {
            featureState = "baseline";
            return baseline.promise;
          }),
        },
        requestSurfaceChange: vi.fn(() => Result.ok()),
      });
      const controls = composition.presentationControls;
      if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

      const pendingSeek = composition.seek(100);
      await flushPromises();
      interrupt(controls);
      baseline.resolve();

      await expect(pendingSeek).resolves.toMatchObject({
        value: { kind: "superseded", position: { timeMs: 100, side: "after-actions" } },
      });
      expect(featureState).toBe("baseline");
      expect(execute).not.toHaveBeenCalled();
      expect(controls.getSnapshot()).toMatchObject({
        phase,
        position: { timeMs: 0, side: "before-actions" },
      });
      composition.dispose();
    },
  );

  it("resumes an accepted Wait after Pause cancels a seek during cue settlement", async () => {
    const cueExecution = deferred<ControlCommandResult>();
    const baseline = deferred<void>();
    const execute = vi.fn(async () => cueExecution.promise);
    const settlementTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 300),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("settlecue001"),
          atMs: 0,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "show",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
      waits: Object.freeze([
        Object.freeze({
          kind: "manual-wait" as const,
          id: fixtureDataId("settle-wait"),
          atMs: 0,
          boundary: "after-actions" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: settlementTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: { replaceForOwners: () => baseline.promise },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

    await controls.play();
    await flushPromises();
    expect(execute).toHaveBeenCalledOnce();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "playing",
      advancement: "suspended",
      position: { timeMs: 0, side: "after-actions" },
    });

    const pendingSeek = composition.seek(200);
    await flushPromises();
    controls.pause();
    baseline.resolve();
    await expect(pendingSeek).resolves.toMatchObject({ value: { kind: "superseded" } });
    cueExecution.resolve(Result.ok());
    await flushPromises();

    await controls.play();
    await flushPromises();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      advancement: "suspended",
      position: { timeMs: 0, side: "after-actions" },
      hold: { kind: "manual", waitId: fixtureDataId("settle-wait") },
    });
    expect(execute).toHaveBeenCalledOnce();
    composition.dispose();
  });

  it("reconstructs time zero before Restart publishes its single Session update", async () => {
    let featureState = "initial";
    const reconstructableTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("restartcue01"),
          atMs: 100,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: reconstructableTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({
          ownerId: OWNER_ID,
          commandExecutor: {
            execute: vi.fn(async () => {
              featureState = "selected";
              return Result.ok();
            }),
          },
        }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: {
        replaceForOwners: vi.fn(() => {
          featureState = "baseline";
        }),
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

    await composition.seek(100);
    expect(featureState).toBe("selected");
    const sessionUpdates = vi.fn();
    controls.subscribe(sessionUpdates);

    const restart = await controls.restart();

    expect(restart).toMatchObject({
      value: { kind: "applied", position: { timeMs: 0, side: "before-actions" } },
    });
    expect(featureState).toBe("baseline");
    expect(controls.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      position: { timeMs: 0 },
    });
    expect(sessionUpdates).toHaveBeenCalledOnce();
    composition.dispose();
  });

  it("aborts reconstruction on disposal without moving the disposed Session", async () => {
    const pendingCommand = deferred<ControlCommandResult>();
    let featureState = "initial";
    let commandSignal: AbortSignal | undefined;
    const reconstructableTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("disposecue01"),
          atMs: 100,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: reconstructableTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({
          ownerId: OWNER_ID,
          commandExecutor: {
            execute: vi.fn(({ signal }: ControlCommandRequest) => {
              commandSignal = signal;
              return pendingCommand.promise.then((result) => {
                if (!signal.aborted) featureState = "selected";
                return result;
              });
            }),
          },
        }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: {
        replaceForOwners: vi.fn(() => {
          featureState = "baseline";
        }),
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const sessionUpdates = vi.fn();
    composition.presentationControls?.subscribe(sessionUpdates);

    const pendingSeek = composition.seek?.(100);
    await flushPromises();
    expect(commandSignal).toBeInstanceOf(AbortSignal);
    sessionUpdates.mockClear();
    composition.dispose();

    expect(commandSignal?.aborted).toBe(true);
    pendingCommand.resolve(Result.ok());
    await expect(pendingSeek).resolves.toMatchObject({
      value: { kind: "superseded", position: { timeMs: 100, side: "after-actions" } },
    });
    expect(featureState).toBe("baseline");
    expect(sessionUpdates).not.toHaveBeenCalled();
  });

  it("constructs an awaiting-start Presentation over one empty learner runtime", () => {
    const timeline = emptyPresentationTimeline(SURFACE_ID, 1_000);
    const program: SlideshowSurfaceRuntimeProgram = Object.freeze({
      presentation: Object.freeze({ timeline, autoAdvance: false }),
    });
    const programSource: SlideshowSurfaceRuntimeProgramSource = vi.fn((surfaceId) =>
      surfaceId === SURFACE_ID ? program : undefined,
    );
    const selectedProgram = programSource(SURFACE_ID);
    if (!selectedProgram) throw new Error("Expected the configured Surface program.");
    const getControlBinding = vi.fn();
    const activateSemanticTarget = vi.fn();
    const requestSurfaceChange = vi.fn(() => Result.ok());

    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: selectedProgram,
      controlBindings: { get: getControlBinding },
      semanticTargets: { activate: activateSemanticTarget },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange,
    });

    expect(Object.isFrozen(composition)).toBe(true);
    expect(composition.surfaceId).toBe(SURFACE_ID);
    expect(Object.isFrozen(composition.learnerRuntime)).toBe(true);
    expect(composition.presentationControls?.getSnapshot()).toMatchObject({
      surfaceId: SURFACE_ID,
      phase: "awaiting-start",
      position: { timeMs: 0 },
    });
    expect(getControlBinding).not.toHaveBeenCalled();
    expect(activateSemanticTarget).not.toHaveBeenCalled();
    expect(requestSurfaceChange).not.toHaveBeenCalled();

    composition.dispose();
  });

  it("waits for confirmed narration play before advancing the Presentation Session", async () => {
    const media = createTestNarrationAudio();
    const narrationTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 10_000),
      narration: Object.freeze({
        source: Object.freeze({
          mode: "external" as const,
          src: "https://media.example.test/narration.mp3",
        }),
      }),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: narrationTimeline, autoAdvance: false } },
      controlBindings: { get: vi.fn() },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      advancement: "awaiting-media-start",
    });
    media.confirmPlay();

    expect((await playing).isOk()).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "playing",
      advancement: "advancing",
    });
    expect(controls.getNarrationSnapshot()).toMatchObject({
      status: "playing",
      usingInternalClock: false,
      error: null,
    });
    composition.dispose();
  });

  it("pauses and reconciles narration immediately while a crossed checkpoint cue settles", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createCoordinatedNarrationMedia({ automaticallyConfirmSeek: false });
    const cue = deferred<ControlCommandResult>();
    const execute = vi.fn(() => cue.promise);
    const checkpointTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 5_000),
      narration: narrationConfiguration(),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("aligncue0001"),
          atMs: 1_000,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
      waits: Object.freeze([
        Object.freeze({
          kind: "manual-wait" as const,
          id: fixtureDataId("align-wait"),
          atMs: 1_000,
          boundary: "after-actions" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: checkpointTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(5);
      const starting = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      await starting;

      media.elapse(1_200);
      heartbeat.step(1_200);

      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "suspended",
        position: { timeMs: 1_000, side: "after-actions" },
      });
      expect(media.native.paused).toBe(true);
      await vi.waitFor(() => expect(media.audio.currentTime).toBe(1));
      media.elapse(600);
      expect(media.audio.currentTime).toBe(1);

      cue.resolve(Result.ok());
      await vi.waitFor(() => expect(controls.getSnapshot().phase).toBe("held"));
      expect(media.audio.currentTime).toBe(1);

      media.confirmSeek(1);
      const advancing = controls.advance();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(2));
      media.confirmPlay();
      expect((await advancing).isOk()).toBe(true);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 1_000, side: "after-actions" },
      });
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("settles released boundary work while paused and preserves successful startup elapsed time", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createCoordinatedNarrationMedia();
    const cue = deferred<ControlCommandResult>();
    const execute = vi.fn(() => cue.promise);
    const checkpointTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 5_000),
      narration: narrationConfiguration(),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("releasecue01"),
          atMs: 1_000,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
      waits: Object.freeze([
        Object.freeze({
          kind: "manual-wait" as const,
          id: fixtureDataId("release-wait"),
          atMs: 1_000,
          boundary: "before-actions" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: checkpointTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(5);
      const starting = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      await starting;
      media.elapse(1_000);
      heartbeat.step(1_000);
      await vi.waitFor(() => expect(controls.getSnapshot().phase).toBe("held"));

      const advancing = controls.advance();
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
      expect(media.play).toHaveBeenCalledOnce();
      expect(media.native.paused).toBe(true);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "suspended",
        position: { timeMs: 1_000, side: "after-actions" },
      });

      cue.resolve(Result.ok());
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(2));
      media.elapse(16);
      media.confirmPlay();
      expect((await advancing).isOk()).toBe(true);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 1_016, side: "after-actions" },
      });
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("keeps a zero-time learner hold silent and refuses ineligible Continue before play", async () => {
    const media = createCoordinatedNarrationMedia();
    const events = createTestEventSource();
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
    const checkpointTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 5_000),
      narration: narrationConfiguration(),
      waits: Object.freeze([
        Object.freeze({
          kind: "learner-wait" as const,
          id: fixtureDataId("zero-learner"),
          atMs: 0,
          boundary: "before-actions" as const,
          requirement: Object.freeze({
            kind: "event" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "selected",
          }),
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: checkpointTimeline, autoAdvance: false } },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(5);
    expect((await controls.play()).isOk()).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting", waitId: fixtureDataId("zero-learner") },
    });
    expect(media.play).not.toHaveBeenCalled();

    const refused = await controls.advance();
    expect(refused).toMatchObject({
      error: { reason: "learner-requirement-pending", waitId: fixtureDataId("zero-learner") },
    });
    expect(media.play).not.toHaveBeenCalled();

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "ready", waitId: fixtureDataId("zero-learner") },
    });
    expect(media.play).not.toHaveBeenCalled();
    composition.dispose();
  });

  it("auto-advances a ready narrated hold through the same paused release handshake", async () => {
    const media = createCoordinatedNarrationMedia();
    const events = createTestEventSource();
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
    const checkpointTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 5_000),
      narration: narrationConfiguration(),
      waits: Object.freeze([
        Object.freeze({
          kind: "learner-wait" as const,
          id: fixtureDataId("auto-learner"),
          atMs: 0,
          boundary: "before-actions" as const,
          requirement: Object.freeze({
            kind: "event" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "selected",
          }),
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: checkpointTimeline, autoAdvance: true } },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(5);
    await controls.play();
    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    expect(media.native.paused).toBe(false);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "playing",
      advancement: "awaiting-media-start",
      position: { timeMs: 0, side: "after-actions" },
    });
    media.confirmPlay();
    await vi.waitFor(() =>
      expect(controls.getSnapshot()).toMatchObject({ advancement: "advancing" }),
    );
    composition.dispose();
  });

  it("retries a refused released-boundary start without replaying its command", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createCoordinatedNarrationMedia();
    const execute = vi.fn(async () => Result.ok());
    const checkpointTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 5_000),
      narration: narrationConfiguration(),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("retrycue0001"),
          atMs: 1_000,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
      waits: Object.freeze([
        Object.freeze({
          kind: "manual-wait" as const,
          id: fixtureDataId("retry-wait"),
          atMs: 1_000,
          boundary: "before-actions" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: checkpointTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(5);
      const starting = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      await starting;
      media.elapse(1_000);
      heartbeat.step(1_000);
      await vi.waitFor(() => expect(controls.getSnapshot().phase).toBe("held"));

      const blocked = new DOMException("gesture required", "NotAllowedError");
      media.play.mockRejectedValueOnce(blocked);
      const refused = await controls.advance();
      expect(refused).toMatchObject({
        error: { reason: "playback-not-allowed", surfaceId: SURFACE_ID, cause: blocked },
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(controls.getSnapshot()).toMatchObject({
        phase: "paused",
        position: { timeMs: 1_000, side: "after-actions" },
      });

      const retry = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(3));
      media.confirmPlay();
      expect((await retry).isOk()).toBe(true);
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("returns typed cancellation without touching narration after disposal", async () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    composition.dispose();
    const pauseCallsAfterDispose = media.pause.mock.calls.length;
    media.confirmPlay();

    await expect(playing).resolves.toMatchObject({
      error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
    });
    await Promise.resolve();
    expect(media.pause).toHaveBeenCalledTimes(pauseCallsAfterDispose);
  });

  it("does not resume a pending media start superseded by Seek", async () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    const seeking = await composition.seek(500);

    expect(seeking).toMatchObject({
      value: { kind: "applied", position: { timeMs: 500, side: "after-actions" } },
    });
    await expect(playing).resolves.toMatchObject({
      error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
    });
    media.confirmPlay();
    await Promise.resolve();
    expect(media.native.paused).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "paused",
      advancement: "suspended",
      position: { timeMs: 500 },
    });
    composition.dispose();
  });

  it("keeps Stop authoritative over a late pending media confirmation", async () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    controls.stop();
    await expect(playing).resolves.toMatchObject({
      error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
    });
    media.confirmPlay();
    await Promise.resolve();
    expect(media.native.paused).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "stopped",
      advancement: "suspended",
      position: { timeMs: 0 },
    });
    composition.dispose();
  });

  it("keeps Restart authoritative over a late pending media confirmation", async () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    const restarted = await controls.restart();
    expect(restarted).toMatchObject({
      value: { kind: "applied", position: { timeMs: 0, side: "before-actions" } },
    });
    await expect(playing).resolves.toMatchObject({
      error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
    });
    media.confirmPlay();
    await Promise.resolve();
    expect(media.native.paused).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      advancement: "suspended",
      position: { timeMs: 0, side: "before-actions" },
    });
    composition.dispose();
  });

  it("keeps native narration paused when Pause cancels a pending media start", async () => {
    const media = createTestNarrationAudio();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    controls.pause();
    media.confirmPlay();

    const result = await playing;
    if (result.isOk()) throw new Error("Expected pending narration play to be cancelled.");
    expect(result.error).toEqual({
      reason: "cancelled",
      surfaceId: SURFACE_ID,
      operation: "play",
    });
    expect(controls.getSnapshot().advancement).toBe("suspended");
    expect(media.native.paused).toBe(true);
    composition.dispose();
  });

  it.each([
    {
      interruption: "Pause",
      interrupt: (
        _composition: SlideshowSurfaceRuntimeComposition,
        controls: SlideshowPresentationControls,
      ) => controls.pause(),
    },
    {
      interruption: "disposal",
      interrupt: (composition: SlideshowSurfaceRuntimeComposition) => composition.dispose(),
    },
  ])(
    "$interruption queued at startup readiness prevents stale native play",
    async ({ interruption, interrupt }) => {
      const media = createCoordinatedNarrationMedia();
      const composition = createNarratedComposition(media.audio);
      const controls = composition.presentationControls;
      if (!controls) throw new Error("Expected Presentation controls.");
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(10);
      let interruptionQueued = false;
      controls.subscribe(() => {
        const snapshot = controls.getSnapshot();
        if (
          !interruptionQueued &&
          snapshot.phase === "playing" &&
          snapshot.advancement === "awaiting-media-start"
        ) {
          interruptionQueued = true;
          queueMicrotask(() => interrupt(composition, controls));
        }
      });

      try {
        const starting = controls.play();
        await flushPromises();
        if (media.play.mock.calls.length > 0) media.confirmPlay();

        await expect(starting).resolves.toMatchObject({
          error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
        });
        expect(media.play).not.toHaveBeenCalled();
        expect(media.native.paused).toBe(true);
        if (interruption === "Pause") {
          expect(controls.getSnapshot()).toMatchObject({
            phase: "paused",
            advancement: "suspended",
            position: { timeMs: 0 },
          });
        }
      } finally {
        composition.dispose();
      }
    },
  );

  it("keeps execution invalidation authoritative over a late pending media confirmation", async () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const playing = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    composition.setExecutionEnabled(false);
    await expect(playing).resolves.toMatchObject({
      error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
    });
    media.confirmPlay();
    await Promise.resolve();

    expect(media.native.paused).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "paused",
      advancement: "suspended",
      position: { timeMs: 0 },
    });
    composition.dispose();
  });

  it("freezes for narrated seek and resumes only after media seek and play confirmation", async () => {
    const media = createTestNarrationAudio();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);
    const firstPlay = controls.play();
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
    media.confirmPlay();
    await firstPlay;
    expect(controls.getSnapshot().phase).toBe("playing");

    const seeking = composition.seek(4_000);
    expect(controls.getSnapshot().phase).toBe("paused");
    await vi.waitFor(() =>
      expect(controls.getNarrationSnapshot()).toMatchObject({ status: "seeking" }),
    );
    expect(media.pause).toHaveBeenCalled();
    expect(media.native.paused).toBe(true);
    await vi.waitFor(() => expect(media.native.currentTime).toBe(4));
    media.confirmSeek(4);
    expect(media.native.paused).toBe(true);
    await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(2));
    expect(controls.getSnapshot()).toMatchObject({
      phase: "playing",
      advancement: "awaiting-media-start",
      position: { timeMs: 4_000 },
    });
    media.confirmPlay();

    expect(await seeking).toMatchObject({
      value: { kind: "applied", position: { timeMs: 4_000, side: "after-actions" } },
    });
    expect(controls.getSnapshot()).toMatchObject({
      phase: "playing",
      position: { timeMs: 4_000 },
    });
    composition.dispose();
  });

  it("preserves blocked-play facts and explicitly continues without narration", async () => {
    const media = createTestNarrationAudio();
    const blocked = new DOMException("gesture required", "NotAllowedError");
    media.play.mockRejectedValueOnce(blocked);
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    const result = await controls.play();

    if (result.isOk()) throw new Error("Expected narration play to be blocked.");
    expect(result.error).toEqual({
      reason: "playback-not-allowed",
      surfaceId: SURFACE_ID,
      cause: blocked,
    });
    expect(controls.getSnapshot()).toMatchObject({
      phase: "paused",
      position: { timeMs: 0 },
      advancement: "suspended",
    });
    expect(controls.getNarrationSnapshot()).toMatchObject({
      status: "paused",
      error: result.error,
      usingInternalClock: false,
    });

    controls.continueWithoutNarration();

    expect(controls.getNarrationSnapshot()).toMatchObject({
      usingInternalClock: true,
      error: null,
    });
    expect(controls.getSnapshot().phase).toBe("playing");
    composition.dispose();
  });

  it("continues on the internal clock when narration fallback cancels pending startup", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(10);
      const starting = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());

      controls.continueWithoutNarration();
      await expect(starting).resolves.toMatchObject({
        error: { reason: "cancelled", surfaceId: SURFACE_ID, operation: "play" },
      });
      heartbeat.step(500);

      expect(media.native.paused).toBe(true);
      expect(controls.getNarrationSnapshot()).toMatchObject({ usingInternalClock: true });
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 500 },
      });
      expect(heartbeat.pendingCount()).toBe(1);
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("continues an authored silent tail from natural narration end without duplicating cues or heartbeats", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createTestNarrationAudio();
    const execute = vi.fn(async () => Result.ok());
    const narratedTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 10_000),
      narration: Object.freeze({
        source: Object.freeze({
          mode: "external" as const,
          src: "https://media.example.test/narration.mp3",
        }),
      }),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("narratecue01"),
          atMs: 3_000,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: narratedTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(4);
      const playing = controls.play();
      media.confirmPlay();
      await playing;
      expect(heartbeat.pendingCount()).toBe(1);

      media.confirmEnd(4);
      await flushPromises();

      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "ended",
        currentTimeMs: 4_000,
        usingInternalClock: true,
        error: null,
      });
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        position: { timeMs: 4_000 },
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(heartbeat.pendingCount()).toBe(1);

      heartbeat.step(5_000);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        position: { timeMs: 9_000 },
      });
      heartbeat.step(6_000);
      await flushPromises();

      expect(controls.getSnapshot()).toMatchObject({
        phase: "completed",
        position: { timeMs: 10_000 },
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(media.native.paused).toBe(true);
      expect(heartbeat.pendingCount()).toBe(0);
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("initializes awaiting-start time-zero baseline without running time-zero cues or waiting on narration metadata", async () => {
    const surfaceRoot = document.createElement("section");
    const target = document.createElement("div");
    target.setAttribute("data-presentation-target-id", TARGET_ID);
    const surfaceAnchor = document.createElement("div");
    surfaceAnchor.setAttribute("data-presentation-target-id", SURFACE_ID);
    surfaceAnchor.append(target);
    surfaceRoot.append(surfaceAnchor);
    document.body.append(surfaceRoot);

    const media = createTestNarrationAudio();
    const execute = vi.fn(async () => Result.ok());
    const replaceForOwners = vi.fn();
    const timeZeroTimeline = Object.freeze({
      surfaceId: SURFACE_ID,
      durationMs: 2_000,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      narration: Object.freeze({
        source: Object.freeze({
          mode: "external" as const,
          src: "https://media.example.test/slow-narration.mp3",
        }),
      }),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("initrecon001"),
          atMs: 0,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("initcons0001"),
          atMs: 0,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "show",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
      waits: Object.freeze([]),
      visualProgram: Object.freeze({
        surfaceId: SURFACE_ID,
        durationMs: 2_000,
        targetById: new Map([
          [
            TARGET_ID,
            Object.freeze({
              targetId: TARGET_ID,
              initialVisibility: "withheld" as const,
            }),
          ],
        ]),
        segments: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("initrev00001"),
            targetId: TARGET_ID,
            startMs: 0,
            endMs: 500,
            visual: Object.freeze({
              kind: "reveal" as const,
              transition: Object.freeze({
                kind: "fade" as const,
                durationMs: 500,
                easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
              }),
            }),
          }),
        ]),
      }),
    }) satisfies CompiledSurfacePresentationTimeline;

    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      surfaceRoot,
      program: { presentation: { timeline: timeZeroTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: { replaceForOwners },
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls || !composition.initialize) {
      throw new Error("Expected Presentation controls and distinct initialization.");
    }
    const initialSnapshot = controls.getSnapshot();

    try {
      expect(controls).not.toHaveProperty("initialize");
      const initialized = await composition.initialize();
      expect(initialized).toEqual({
        kind: "applied",
        position: { timeMs: 0, side: "before-actions" },
        cueReports: [],
      });
      expect(replaceForOwners).toHaveBeenCalledOnce();
      expect(replaceForOwners).toHaveBeenCalledWith([OWNER_ID], {
        signal: expect.any(AbortSignal),
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "loading",
        usingInternalClock: false,
        error: null,
      });
      expect(controls.getSnapshot()).toBe(initialSnapshot);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "awaiting-start",
        advancement: "suspended",
        position: { timeMs: 0, side: "before-actions" },
      });
      expect(execute).not.toHaveBeenCalled();
      expect(target).toHaveAttribute("data-presentation-availability", "withheld");
      expect(target).toHaveAttribute("aria-hidden", "true");
      expect(target).toHaveAttribute("inert");

      await vi.waitFor(() => expect(media.audio.src).toContain("slow-narration.mp3"));
      media.confirmMetadata(2);
      const playing = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      expect((await playing).isOk()).toBe(true);
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      expect(target).toHaveAttribute("data-presentation-availability", "available");
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 0, side: "after-actions" },
      });

      await expect(composition.initialize()).rejects.toThrow(
        "Cannot initialize Slideshow Presentation outside awaiting-start time zero.",
      );
    } finally {
      composition.dispose();
      surfaceRoot.remove();
    }
  });

  it("recovers narration on one clock when seeking back or restarting after natural short-media end", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createTestNarrationAudio();
    const execute = vi.fn(async () => Result.ok());
    const narratedTimeline = Object.freeze({
      ...emptyPresentationTimeline(SURFACE_ID, 10_000),
      narration: Object.freeze({
        source: Object.freeze({
          mode: "external" as const,
          src: "https://media.example.test/narration.mp3",
        }),
      }),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("shorttail001"),
          atMs: 3_000,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "consume" as const,
        }),
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: narratedTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(4);
      const firstPlay = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      await firstPlay;

      media.confirmEnd(4);
      await flushPromises();
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "ended",
        currentTimeMs: 4_000,
        usingInternalClock: true,
        error: null,
      });
      heartbeat.step(2_000);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 6_000 },
      });
      expect(heartbeat.pendingCount()).toBe(1);

      const seekingBack = composition.seek(1_500);
      await vi.waitFor(() => expect(media.native.currentTime).toBe(1.5));
      media.confirmSeek(1.5);
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(2));
      media.confirmPlay();
      expect(await seekingBack).toMatchObject({
        value: { kind: "applied", position: { timeMs: 1_500, side: "after-actions" } },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "playing",
        currentTimeMs: 1_500,
        usingInternalClock: false,
        error: null,
      });
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 1_500 },
      });
      expect(heartbeat.pendingCount()).toBe(1);

      media.native.currentTime = 2.5;
      heartbeat.step(3_000);
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        position: { timeMs: 2_500 },
      });

      media.confirmEnd(4);
      await flushPromises();
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "ended",
        currentTimeMs: 4_000,
        usingInternalClock: true,
        error: null,
      });
      expect(heartbeat.pendingCount()).toBe(1);
      heartbeat.step(9_000);
      await flushPromises();
      expect(controls.getSnapshot()).toMatchObject({
        phase: "completed",
        position: { timeMs: 10_000 },
      });

      const restarting = controls.restart();
      await vi.waitFor(() => expect(media.native.currentTime).toBe(0));
      media.confirmSeek(0);
      expect(await restarting).toMatchObject({
        value: { kind: "applied", position: { timeMs: 0, side: "before-actions" } },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "paused",
        currentTimeMs: 0,
        usingInternalClock: false,
        error: null,
      });

      const replay = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(3));
      media.confirmPlay();
      expect((await replay).isOk()).toBe(true);
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "playing",
        usingInternalClock: false,
        error: null,
      });
      expect(heartbeat.pendingCount()).toBe(1);
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("handles seeks into an authored silent tail without breaking explicit fallback", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createTestNarrationAudio();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(4);
      const firstPlay = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      await firstPlay;

      const tailSeek = await composition.seek(6_000);
      expect(tailSeek).toMatchObject({
        value: { kind: "applied", position: { timeMs: 6_000, side: "after-actions" } },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        usingInternalClock: true,
        error: null,
      });
      expect(controls.getSnapshot()).toMatchObject({
        phase: "playing",
        advancement: "advancing",
        position: { timeMs: 6_000 },
      });
      expect(media.native.paused).toBe(true);
      expect(heartbeat.pendingCount()).toBe(1);

      const backToNarration = composition.seek(1_000);
      await vi.waitFor(() => expect(media.native.currentTime).toBe(1));
      media.confirmSeek(1);
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledTimes(2));
      media.confirmPlay();
      expect(await backToNarration).toMatchObject({
        value: { kind: "applied", position: { timeMs: 1_000, side: "after-actions" } },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "playing",
        usingInternalClock: false,
        error: null,
      });

      controls.continueWithoutNarration();
      expect(controls.getNarrationSnapshot()).toMatchObject({
        usingInternalClock: true,
        error: null,
      });

      const seekAfterFallback = await composition.seek(500);
      expect(seekAfterFallback).toMatchObject({
        value: { kind: "applied", position: { timeMs: 500, side: "after-actions" } },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        usingInternalClock: true,
        error: null,
      });
      expect(media.play).toHaveBeenCalledTimes(2);
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("completes normally when narration naturally ends at the Timeline endpoint", async () => {
    const heartbeat = createAnimationFrameHarness();
    const media = createTestNarrationAudio();
    const composition = createNarratedComposition(media.audio);
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(10);
      const playing = controls.play();
      media.confirmPlay();
      await playing;

      media.confirmEnd(10);
      heartbeat.step(0);

      expect(controls.getSnapshot()).toMatchObject({
        phase: "completed",
        position: { timeMs: 10_000 },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({
        status: "ended",
        usingInternalClock: false,
        error: null,
      });
      expect(heartbeat.pendingCount()).toBe(0);
    } finally {
      composition.dispose();
      heartbeat.restore();
    }
  });

  it("disposes narration media before the active Surface runtime", async () => {
    const order: string[] = [];
    const media = createTestNarrationAudio(() => order.push("narration"));
    const composition = createNarratedComposition(media.audio, () => order.push("learner"));
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);

    composition.dispose();

    expect(order).toEqual(["narration", "learner"]);
    expect(media.audio.getAttribute("src")).toBeNull();
  });

  it.each([
    {
      name: "learner program",
      program: {
        learnerInteractions: learnerProgram(OTHER_SURFACE_ID),
      } satisfies SlideshowSurfaceRuntimeProgram,
      expected:
        'Slideshow learner program Surface "surface00002" does not match active Surface "surface00001".',
    },
    {
      name: "Presentation Timeline",
      program: {
        learnerInteractions: learnerProgram(SURFACE_ID),
        presentation: {
          timeline: timeline(OTHER_SURFACE_ID),
          autoAdvance: false,
        },
      } satisfies SlideshowSurfaceRuntimeProgram,
      expected:
        'Slideshow Presentation Timeline Surface "surface00002" does not match active Surface "surface00001".',
    },
  ])("rejects a mismatched $name before subscribing", ({ program, expected }) => {
    const subscribe = vi.fn(() => vi.fn());
    const get = vi.fn(() => ({ ownerId: OWNER_ID, eventSource: { subscribe } }));

    expect(() =>
      createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        program: program as SlideshowSurfaceRuntimeProgram,
        controlBindings: { get },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: emptyFeatureViewBaseline(),
        requestSurfaceChange: vi.fn(() => Result.ok()),
      }),
    ).toThrow(expected);
    expect(get).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("uses one learner runtime for rule turns and the Presentation gate", async () => {
    const events = createTestEventSource();
    const execute = vi.fn(async (_request: ControlCommandRequest): Promise<ControlCommandResult> =>
      Result.ok(),
    );
    const activate = vi.fn(async (requestedId: EmbeddedNodeId) => ({
      kind: "reached" as const,
      requestedId,
    }));
    const binding = {
      ownerId: OWNER_ID,
      eventSource: events.eventSource,
      commandExecutor: { execute },
    };
    const when = { ownerId: OWNER_ID, targetId: TARGET_ID, type: "selected" } as const;
    const interactions = Object.freeze<CompiledSurfaceLearnerInteractionProgram>({
      surfaceId: SURFACE_ID,
      rulesByEvent: new Map([
        [
          createLearnerInteractionEventKey(when),
          [
            {
              id: fixtureDataId("rule-command"),
              when,
              conditions: [],
              commands: [
                {
                  kind: "target-command",
                  ownerId: OWNER_ID,
                  targetId: TARGET_ID,
                  type: "rule-command",
                },
                { kind: "navigate-surface", surfaceId: OTHER_SURFACE_ID },
              ],
            },
          ],
        ],
      ]),
    });
    const presentationTimeline = Object.freeze<CompiledSurfacePresentationTimeline>({
      surfaceId: SURFACE_ID,
      durationMs: 100,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      visualProgram: emptyVisualProgram(SURFACE_ID, 100),
      cues: [
        {
          id: EmbeddedDataIdSchema.parse("action000001"),
          atMs: 0,
          command: {
            kind: "target-command",
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "presentation-command",
          },
          seekBehavior: "consume",
        },
      ],
      waits: [
        {
          kind: "learner-wait",
          id: fixtureDataId("learner-wait"),
          atMs: 0,
          boundary: "before-actions",
          requirement: { kind: "event", ...when },
        },
      ],
    });
    const refusal: SurfaceChangeRefused = Object.freeze({
      reason: "surface-exit-blocked",
      activeSurfaceId: SURFACE_ID,
      targetSurfaceId: OTHER_SURFACE_ID,
      blockers: Object.freeze([
        Object.freeze({
          reason: "quiz-not-complete" as const,
          ownerId: "quiz-one",
          surfaceId: SURFACE_ID,
          attemptStatus: "in_progress" as const,
        }),
      ] as const),
    });
    const requestSurfaceChange = vi.fn((): SurfaceChangeResult => Result.err(refusal));
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        learnerInteractions: interactions,
        presentation: { timeline: presentationTimeline, autoAdvance: false },
      },
      controlBindings: {
        get: () => binding,
      },
      semanticTargets: { activate },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange,
    });
    const report = vi.fn();
    composition.learnerRuntime.subscribeReports(report);
    const session = composition.presentationControls;
    if (!session) throw new Error("Expected a Presentation Session.");

    expect(session.getSnapshot().phase).toBe("awaiting-start");
    expect(events.subscriptionsStarted).toBe(1);
    expect(execute).not.toHaveBeenCalled();
    void session.play();
    await flushPromises();
    expect(session.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting" },
    });
    expect(activate).not.toHaveBeenCalled();

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();
    expect(session.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "ready" },
      position: { timeMs: 0, side: "before-actions" },
    });
    expect((await session.advance()).isOk()).toBe(true);
    await flushPromises();

    expect(activate).toHaveBeenCalledOnce();
    expect(activate).toHaveBeenCalledWith(TARGET_ID, {
      origin: "configured-presentation",
      signal: expect.any(AbortSignal),
      commandOwnerId: OWNER_ID,
    });

    expect(report).toHaveBeenCalledOnce();
    expect(execute.mock.calls.map(([request]) => request.type)).toEqual([
      "rule-command",
      "presentation-command",
    ]);
    expect(requestSurfaceChange).toHaveBeenCalledWith(OTHER_SURFACE_ID, {
      kind: "satisfied-learner-rule-branch",
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        commandExecutions: expect.arrayContaining([
          expect.objectContaining({ outcome: { kind: "navigation-cancelled" } }),
        ]),
        end: "completed",
      }),
    );
    expect(events.listenerCount).toBe(1);
    expect(session.getSnapshot()).toMatchObject({
      phase: "playing",
      position: { timeMs: 0, side: "after-actions" },
    });
    composition.dispose();
  });

  it("returns a skipped event requirement to its authored side and observes only a new event", async () => {
    const events = createTestEventSource();
    const when = { ownerId: OWNER_ID, targetId: TARGET_ID, type: "selected" } as const;
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        presentation: {
          timeline: Object.freeze({
            ...emptyPresentationTimeline(SURFACE_ID, 300),
            waits: Object.freeze([
              Object.freeze({
                kind: "learner-wait" as const,
                id: fixtureDataId("return-event"),
                atMs: 100,
                boundary: "before-actions" as const,
                requirement: Object.freeze({ kind: "event" as const, ...when }),
              }),
            ]),
          }),
          autoAdvance: false,
        },
      },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    const guard = composition.presentationSurfaceExitGuard;
    if (!controls || !composition.seek || !guard) {
      throw new Error("Expected Presentation controls and exit guard.");
    }

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await composition.seek(200);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "paused",
      position: { timeMs: 200, side: "after-actions" },
      outstandingLearnerWait: {
        waitId: fixtureDataId("return-event"),
        position: { timeMs: 100, side: "before-actions" },
      },
    });
    expect(guard.getSnapshot()).toMatchObject({ status: "blocked" });

    const returned = await controls.returnToOutstandingCheckpoint();
    expect(returned).toMatchObject({
      value: {
        kind: "applied",
        position: { timeMs: 100, side: "before-actions" },
      },
    });
    await flushPromises();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting" },
    });

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "ready" },
      outstandingLearnerWait: null,
    });
    expect(guard.getSnapshot()).toEqual({ status: "allowed" });
    composition.dispose();
  });

  it("interrupts the outgoing event observation before asynchronous seek reconstruction", async () => {
    const events = createTestEventSource();
    const baseline = deferred<void>();
    let blockBaseline = false;
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        presentation: {
          timeline: Object.freeze({
            ...emptyPresentationTimeline(SURFACE_ID, 300),
            waits: Object.freeze([
              Object.freeze({
                kind: "learner-wait" as const,
                id: fixtureDataId("return-event"),
                atMs: 100,
                boundary: "before-actions" as const,
                requirement: Object.freeze({
                  kind: "event" as const,
                  ownerId: OWNER_ID,
                  targetId: TARGET_ID,
                  type: "selected",
                }),
              }),
            ]),
          }),
          autoAdvance: false,
        },
      },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: {
        replaceForOwners: () => (blockBaseline ? baseline.promise : undefined),
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    const guard = composition.presentationSurfaceExitGuard;
    if (!controls || !composition.seek || !guard) {
      throw new Error("Expected Presentation controls and exit guard.");
    }

    await composition.seek(100);
    await controls.play();
    await flushPromises();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting" },
    });
    controls.pause();
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting" },
    });

    blockBaseline = true;
    const pendingSeek = composition.seek(200);
    await flushPromises();
    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();

    expect(controls.getSnapshot()).toMatchObject({
      outstandingLearnerWait: { waitId: fixtureDataId("return-event") },
    });
    expect(guard.getSnapshot()).toMatchObject({ status: "blocked" });
    baseline.resolve();
    await pendingSeek;
    expect(controls.getSnapshot()).toMatchObject({
      phase: "paused",
      position: { timeMs: 200, side: "after-actions" },
      outstandingLearnerWait: { waitId: fixtureDataId("return-event") },
    });
    expect(guard.getSnapshot()).toMatchObject({ status: "blocked" });
    composition.dispose();
  });

  it("re-reads feature-owned state when returning to a skipped state requirement", async () => {
    const events = createTestEventSource();
    let complete = false;
    const binding = {
      ownerId: OWNER_ID,
      eventSource: events.eventSource,
      stateReader: {
        read: vi.fn(() => complete),
      },
    };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        presentation: {
          timeline: Object.freeze({
            ...emptyPresentationTimeline(SURFACE_ID, 300),
            waits: Object.freeze([
              Object.freeze({
                kind: "learner-wait" as const,
                id: fixtureDataId("return-state"),
                atMs: 100,
                boundary: "after-actions" as const,
                requirement: Object.freeze({
                  kind: "state" as const,
                  ownerId: OWNER_ID,
                  targetId: TARGET_ID,
                  key: "complete",
                  equals: true,
                }),
              }),
            ]),
          }),
          autoAdvance: false,
        },
      },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    if (!controls || !composition.seek) throw new Error("Expected Presentation controls.");

    await composition.seek(200);
    complete = true;
    await controls.returnToOutstandingCheckpoint();
    await flushPromises();

    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "ready" },
      position: { timeMs: 100, side: "after-actions" },
      outstandingLearnerWait: null,
    });
    composition.dispose();
  });

  it("returns a typed refusal when there is no outstanding learner checkpoint", async () => {
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: timeline(SURFACE_ID), autoAdvance: false } },
      controlBindings: { get: vi.fn() },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected Presentation controls.");

    const returned = await controls.returnToOutstandingCheckpoint();

    expect(returned.isErr() && returned.error).toEqual({
      reason: "no-outstanding-learner-wait",
      surfaceId: SURFACE_ID,
    });
    expect(returned.isErr() && Object.isFrozen(returned.error)).toBe(true);
    composition.dispose();
  });

  it("terminates a successful satisfying learner branch without releasing its outgoing gate", async () => {
    const events = createTestEventSource();
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
    const when = { ownerId: OWNER_ID, targetId: TARGET_ID, type: "selected" } as const;
    const requestSurfaceChange = vi.fn(() => Result.ok());
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        learnerInteractions: learnerProgram(SURFACE_ID),
        presentation: {
          timeline: {
            surfaceId: SURFACE_ID,
            durationMs: 100,
            transition: null,
            layerTracks: [],
            layerTrackByOwnerId: new Map(),
            visualProgram: emptyVisualProgram(SURFACE_ID, 100),
            cues: [],
            waits: [
              {
                kind: "learner-wait",
                id: fixtureDataId("branch-wait1"),
                atMs: 0,
                boundary: "before-actions",
                requirement: { kind: "event", ...when },
              },
            ],
          },
          autoAdvance: false,
        },
      },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange,
    });
    const report = vi.fn();
    composition.learnerRuntime.subscribeReports(report);
    const session = composition.presentationControls;
    if (!session) throw new Error("Expected a Presentation Session.");
    void session.play();
    await flushPromises();

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();

    expect(requestSurfaceChange).toHaveBeenCalledWith(OTHER_SURFACE_ID, {
      kind: "satisfied-learner-rule-branch",
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ end: "surface-navigation-committed" }),
    );
    expect(events.listenerCount).toBe(0);
    expect(session.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "learner", status: "waiting" },
    });
    composition.dispose();
  });

  it("rolls back the learner runtime when Presentation construction throws", () => {
    const events = createTestEventSource();
    const constructionDefect = new Error("invalid Presentation policy");
    const throwingPresentation = {
      timeline: timeline(SURFACE_ID),
      get autoAdvance(): boolean {
        throw constructionDefect;
      },
    };
    const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };

    expect(() =>
      createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        program: {
          learnerInteractions: learnerProgram(SURFACE_ID),
          presentation: throwingPresentation,
        },
        controlBindings: { get: () => binding },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: emptyFeatureViewBaseline(),
        requestSurfaceChange: vi.fn(() => Result.ok()),
      }),
    ).toThrow(constructionDefect);
    expect(events.subscriptionsStarted).toBe(1);
    expect(events.unsubscriptionsCompleted).toBe(1);
    expect(events.listenerCount).toBe(0);
  });

  it("maps blocked learner navigation to the typed cancelled outcome", async () => {
    const events = createTestEventSource();
    const refusal: SurfaceChangeRefused = Object.freeze({
      reason: "surface-exit-blocked",
      activeSurfaceId: SURFACE_ID,
      targetSurfaceId: OTHER_SURFACE_ID,
      blockers: Object.freeze([
        Object.freeze({
          reason: "quiz-not-complete" as const,
          ownerId: "quiz-one",
          surfaceId: SURFACE_ID,
          attemptStatus: "in_progress" as const,
        }),
      ] as const),
    });
    const requestSurfaceChange = vi.fn((): SurfaceChangeResult => Result.err(refusal));
    const composition = createLearnerOnlyComposition(events, requestSurfaceChange);
    const report = vi.fn();
    composition.learnerRuntime.subscribeReports(report);

    await events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();

    expect(composition.presentationControls).toBeUndefined();
    expect(requestSurfaceChange).toHaveBeenCalledWith(OTHER_SURFACE_ID);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        commandExecutions: [
          {
            address: { ruleId: fixtureDataId("rule-1"), commandIndex: 0 },
            outcome: { kind: "navigation-cancelled" },
          },
        ],
        end: "completed",
      }),
    );
    expect(events.listenerCount).toBe(1);
    composition.dispose();
  });

  it("preserves a thrown navigation lifecycle defect", async () => {
    const defect = new Error("active Surface lifecycle changed");
    const events = createTestEventSource();
    const requestSurfaceChange = vi.fn((): SurfaceChangeResult => {
      throw defect;
    });
    const composition = createLearnerOnlyComposition(events, requestSurfaceChange);

    await expect(events.emit({ targetId: TARGET_ID, type: "selected" })).rejects.toBe(defect);

    expect(requestSurfaceChange).toHaveBeenCalledWith(OTHER_SURFACE_ID);
    expect(events.listenerCount).toBe(0);
    composition.dispose();
  });

  it("keeps an unknown learner-rule destination observable through requestSurfaceChange", async () => {
    const events = createTestEventSource();
    const requestSurfaceChange = vi.fn(
      createRequestSurfaceChange({
        environment: {
          evaluateSnapshot() {
            throw new Error("Unknown identity must fail before Surface Exit evaluation.");
          },
        },
        getActiveSurfaceId: () => SURFACE_ID,
        isKnownSurfaceId: (surfaceId) => surfaceId === SURFACE_ID,
        commitSurfaceChange: vi.fn(),
      }),
    );
    const composition = createLearnerOnlyComposition(events, requestSurfaceChange);

    await expect(events.emit({ targetId: TARGET_ID, type: "selected" })).rejects.toThrow(
      `Cannot request unknown Slideshow Surface "${OTHER_SURFACE_ID}".`,
    );

    expect(requestSurfaceChange).toHaveBeenCalledWith(OTHER_SURFACE_ID);
    expect(events.listenerCount).toBe(0);
    composition.dispose();
  });

  it("rejects an undeclared Surface-change error instead of converting it to cancellation", async () => {
    const events = createTestEventSource();
    const requestSurfaceChange = vi.fn(requestSurfaceChangeWithUnknownRefusal);
    const composition = createLearnerOnlyComposition(events, requestSurfaceChange);

    let observedDefect: unknown;
    try {
      await events.emit({ targetId: TARGET_ID, type: "selected" });
    } catch (error) {
      observedDefect = error;
    } finally {
      composition.dispose();
    }

    expect(observedDefect).toEqual(
      new Error('Unexpected Slideshow Surface change error "unexpected".'),
    );
    expect(events.listenerCount).toBe(0);
  });

  it.each([
    {
      autoAdvance: false,
      expected: { phase: "held", hold: { kind: "learner", status: "ready" } },
    },
    { autoAdvance: true, expected: { phase: "completed" } },
  ] as const)(
    "uses an empty learner program as the Presentation gate with autoAdvance=$autoAdvance",
    async ({ autoAdvance, expected }) => {
      const events = createTestEventSource();
      const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
      const gateTimeline = Object.freeze<CompiledSurfacePresentationTimeline>({
        surfaceId: SURFACE_ID,
        durationMs: 0,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(SURFACE_ID, 0),
        cues: Object.freeze([]),
        waits: Object.freeze([
          {
            kind: "learner-wait",
            id: fixtureDataId("empty-program-wait"),
            atMs: 0,
            boundary: "before-actions",
            requirement: {
              kind: "event",
              ownerId: OWNER_ID,
              targetId: TARGET_ID,
              type: "selected",
            },
          },
        ]),
      });
      const composition = createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        program: { presentation: { timeline: gateTimeline, autoAdvance } },
        controlBindings: { get: () => binding },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: emptyFeatureViewBaseline(),
        requestSurfaceChange: vi.fn(() => Result.ok()),
      });
      const session = composition.presentationControls;
      if (!session) throw new Error("Expected a Presentation Session.");
      expect(events.subscriptionsStarted).toBe(0);

      void session.play();
      await flushPromises();
      expect(events.subscriptionsStarted).toBe(1);
      expect(session.getSnapshot()).toMatchObject({
        phase: "held",
        hold: { kind: "learner", status: "waiting" },
      });

      await events.emit({ targetId: TARGET_ID, type: "selected" });
      await flushPromises();
      expect(session.getSnapshot()).toMatchObject(expected);
      composition.dispose();
      expect(events.listenerCount).toBe(0);
    },
  );

  it("keeps an auto-advancing manual Wait behind explicit advance", async () => {
    const manualTimeline = Object.freeze<CompiledSurfacePresentationTimeline>({
      surfaceId: SURFACE_ID,
      durationMs: 0,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      visualProgram: emptyVisualProgram(SURFACE_ID, 0),
      cues: Object.freeze([]),
      waits: Object.freeze([
        {
          kind: "manual-wait",
          id: fixtureDataId("manual-auto-wait"),
          atMs: 0,
          boundary: "before-actions",
        },
      ]),
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: manualTimeline, autoAdvance: true } },
      controlBindings: { get: () => undefined },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected a Presentation Session.");

    expect((await controls.play()).isOk()).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      hold: { kind: "manual", waitId: fixtureDataId("manual-auto-wait") },
    });

    expect((await controls.advance()).isOk()).toBe(true);
    expect(controls.getSnapshot()).toMatchObject({ phase: "completed" });
    composition.dispose();
  });

  it("disposes Presentation before learner subscriptions without stale reports", async () => {
    const disposalOrder: string[] = [];
    const events = createTestEventSource(() => disposalOrder.push("learner"));
    const pendingCommand = deferred<ControlCommandResult>();
    let commandSignal: AbortSignal | undefined;
    const execute = vi.fn(({ signal }: { readonly signal: AbortSignal }) => {
      commandSignal = signal;
      signal.addEventListener("abort", () => disposalOrder.push("presentation"), { once: true });
      return pendingCommand.promise;
    });
    const binding = {
      ownerId: OWNER_ID,
      eventSource: events.eventSource,
      commandExecutor: { execute },
    };
    const disposalTimeline = Object.freeze<CompiledSurfacePresentationTimeline>({
      surfaceId: SURFACE_ID,
      durationMs: 100,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      visualProgram: emptyVisualProgram(SURFACE_ID, 100),
      cues: [
        {
          id: EmbeddedDataIdSchema.parse("action000002"),
          atMs: 0,
          command: {
            kind: "target-command",
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "pending-command",
          },
          seekBehavior: "consume",
        },
      ],
      waits: [
        {
          kind: "manual-wait",
          id: fixtureDataId("manual-wait"),
          atMs: 0,
          boundary: "after-actions",
        },
      ],
    });
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: {
        learnerInteractions: learnerProgram(SURFACE_ID),
        presentation: { timeline: disposalTimeline, autoAdvance: false },
      },
      controlBindings: { get: () => binding },
      semanticTargets: {
        activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
          kind: "reached" as const,
          requestedId,
        })),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });
    const learnerReport = vi.fn();
    const cueReport = vi.fn();
    composition.learnerRuntime.subscribeReports(learnerReport);
    const session = composition.presentationControls;
    if (!session) throw new Error("Expected a Presentation Session.");
    session.subscribeCueReports(cueReport);
    void session.play();
    await flushPromises();
    expect(execute).toHaveBeenCalledOnce();

    composition.dispose();
    composition.dispose();

    expect(commandSignal?.aborted).toBe(true);
    expect(disposalOrder).toEqual(["presentation", "learner"]);
    expect(events.unsubscriptionsCompleted).toBe(1);
    expect(events.listenerCount).toBe(0);
    pendingCommand.resolve(Result.ok());
    await flushPromises();
    expect(learnerReport).not.toHaveBeenCalled();
    expect(cueReport).not.toHaveBeenCalled();
    expect(() => session.getSnapshot()).toThrow(
      "Cannot read a disposed Presentation Playback Session.",
    );
  });

  it("checks cancellation before committing learner Surface navigation", async () => {
    const events = createTestEventSource();
    const pendingCommand = deferred<ControlCommandResult>();
    let commandSignal: AbortSignal | undefined;
    const execute = vi.fn(({ signal }: { readonly signal: AbortSignal }) => {
      commandSignal = signal;
      return pendingCommand.promise;
    });
    const binding = {
      ownerId: OWNER_ID,
      eventSource: events.eventSource,
      commandExecutor: { execute },
    };
    const requestSurfaceChange = vi.fn(() => Result.ok());
    const report = vi.fn();
    const when = { ownerId: OWNER_ID, targetId: TARGET_ID, type: "selected" } as const;
    const interactions: CompiledSurfaceLearnerInteractionProgram = {
      surfaceId: SURFACE_ID,
      rulesByEvent: new Map([
        [
          createLearnerInteractionEventKey(when),
          [
            {
              id: fixtureDataId("cancel-before-navigation"),
              when,
              conditions: [],
              commands: [
                {
                  kind: "target-command",
                  ownerId: OWNER_ID,
                  targetId: TARGET_ID,
                  type: "pending-command",
                },
                { kind: "navigate-surface", surfaceId: OTHER_SURFACE_ID },
              ],
            },
          ],
        ],
      ]),
    };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { learnerInteractions: interactions },
      controlBindings: { get: () => binding },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange,
    });
    composition.learnerRuntime.subscribeReports(report);

    const turn = events.emit({ targetId: TARGET_ID, type: "selected" });
    await flushPromises();
    expect(execute).toHaveBeenCalledOnce();
    composition.dispose();
    pendingCommand.resolve(Result.ok());
    await turn;
    await flushPromises();

    expect(commandSignal?.aborted).toBe(true);
    expect(requestSurfaceChange).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(events.listenerCount).toBe(0);
  });

  it("samples narration transcript cues from the shared playback clock across play, pause, seek, and restart", async () => {
    const media = createCoordinatedNarrationMedia();
    const source = { mode: "external" as const, src: "https://media.example.test/narration.mp3" };
    const timeline: CompiledSurfacePresentationTimeline = Object.freeze({
      surfaceId: SURFACE_ID,
      durationMs: 10_000,
      transition: null,
      layerTracks: Object.freeze([]),
      layerTrackByOwnerId: new Map(),
      narration: {
        source,
        transcript: {
          source,
          language: "en-US",
          cues: [
            {
              id: EmbeddedDataIdSchema.parse("cue000000001"),
              startMs: 0,
              endMs: 2_000,
              text: "Opening cue.",
            },
            {
              id: EmbeddedDataIdSchema.parse("cue000000002"),
              startMs: 3_000,
              endMs: 6_000,
              text: "Middle cue.",
            },
          ],
        },
      },
      cues: Object.freeze([]),
      waits: Object.freeze([]),
      visualProgram: Object.freeze({
        surfaceId: SURFACE_ID,
        durationMs: 10_000,
        targetById: new Map(),
        segments: Object.freeze([]),
      }),
    });

    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline, autoAdvance: false } },
      controlBindings: { get: () => undefined },
      semanticTargets: { activate: async (requestedId) => ({ kind: "reached", requestedId }) },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: () => Result.ok(),
      createNarrationAudioElement: () => media.audio,
    });
    const controls = requirePresent(composition.presentationControls);
    await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
    media.confirmMetadata(10);
    await flushPromises();

    try {
      // At time 0, opening cue is active.
      expect(controls.getTranscriptState()).toMatchObject({
        language: "en-US",
        isStale: false,
        activeCue: { text: "Opening cue." },
      });

      // Seek into the silent gap between cues (2_500 ms).
      const gapSeek = await requirePresent(composition.seek)(2_500);
      expect(gapSeek.isOk()).toBe(true);
      expect(controls.getSnapshot().position.timeMs).toBe(2_500);
      expect(controls.getTranscriptState()?.activeCue).toBeNull();

      // Seek into the middle cue (4_000 ms), start playing, then pause — cue freezes at clock time.
      const middleSeek = await requirePresent(composition.seek)(4_000);
      expect(middleSeek.isOk()).toBe(true);
      expect(controls.getTranscriptState()?.activeCue?.text).toBe("Middle cue.");

      const starting = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      expect((await starting).isOk()).toBe(true);

      controls.pause();
      expect(controls.getSnapshot().phase).toBe("paused");
      expect(controls.getTranscriptState()?.activeCue?.text).toBe("Middle cue.");

      // Restart returns clock and active cue to 0 ms.
      const restarted = await controls.restart();
      expect(restarted.isOk()).toBe(true);
      expect(controls.getSnapshot().position.timeMs).toBe(0);
      expect(controls.getTranscriptState()?.activeCue?.text).toBe("Opening cue.");
    } finally {
      composition.dispose();
    }
  });

  it("returns null transcript state for slides without cues", () => {
    const media = createCoordinatedNarrationMedia();
    const composition = createNarratedComposition(media.audio);
    try {
      expect(composition.presentationControls?.getTranscriptState()).toBeNull();
    } finally {
      composition.dispose();
    }
  });

  it("reconstructs each due cue against layerTracks at its scheduled position without transiently switching Layers", async () => {
    const regionId = EmbeddedNodeIdSchema.parse("region000001");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000001");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000002");
    const ownerA = EmbeddedNodeIdSchema.parse("ownerA000001");
    const targetA = EmbeddedNodeIdSchema.parse("targetA00001");
    const ownerB = EmbeddedNodeIdSchema.parse("ownerB000001");
    const targetB = EmbeddedNodeIdSchema.parse("targetB00001");
    const layerTracks = Object.freeze([
      Object.freeze({
        ownerId: regionId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("layersw00001"),
            atMs: 500,
            layerId: layerBId,
          }),
        ]),
      }),
    ]);
    const timelineWithLayers: CompiledSurfacePresentationTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      durationMs: 1_000,
      layerTracks,
      layerTrackByOwnerId: new Map([[regionId, requirePresent(layerTracks[0])]]),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("cueLayerA001"),
          atMs: 300,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: ownerA,
            targetId: targetA,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("cueLayerB001"),
          atMs: 400,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: ownerB,
            targetId: targetB,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });

    const seenSelections: Array<{
      readonly requestedId: EmbeddedNodeId;
      readonly declaredLayerId: EmbeddedNodeId | undefined;
    }> = [];
    const executed: string[] = [];
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      program: { presentation: { timeline: timelineWithLayers, autoAdvance: false } },
      controlBindings: {
        get: (ownerId) => ({
          ownerId,
          commandExecutor: {
            execute: async ({ targetId, type }) => {
              executed.push(`${ownerId}:${targetId}:${type}`);
              return Result.ok();
            },
          },
        }),
      },
      semanticTargets: {
        activate: vi.fn(async (requestedId, options) => {
          const declaredLayerId = options.selectedLayerByOwnerId?.get(regionId);
          seenSelections.push({ requestedId, declaredLayerId });
          const expectedLayerId = requestedId === targetA ? layerAId : layerBId;
          return declaredLayerId === expectedLayerId
            ? { kind: "reached" as const, requestedId }
            : {
                kind: "refused" as const,
                requestedId,
                ownerId: regionId,
                childId: expectedLayerId,
                nearestReachableOwnerId: regionId,
                reason: "hidden-layer-ancestor" as const,
              };
        }),
      },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });

    try {
      // Destination is 800ms (Layer B active), yet 300ms cue in Layer A succeeds and 400ms cue in Layer B refuses!
      const result = await composition.seek?.(800);
      expect(result?.isOk()).toBe(true);
      if (!result || result.isErr()) throw new Error("Expected applied seek result.");
      expect(seenSelections).toEqual([
        { requestedId: targetA, declaredLayerId: layerAId },
        { requestedId: targetB, declaredLayerId: layerAId },
      ]);
      expect(result.value.cueReports.map(({ cueId, outcome }) => ({ cueId, outcome }))).toEqual([
        { cueId: "cueLayerA001", outcome: { kind: "succeeded" } },
        {
          cueId: "cueLayerB001",
          outcome: {
            kind: "target-not-reached",
            result: {
              kind: "refused",
              requestedId: targetB,
              ownerId: regionId,
              childId: layerBId,
              nearestReachableOwnerId: regionId,
              reason: "hidden-layer-ancestor",
            },
          },
        },
      ]);
      expect(executed).toEqual([`${ownerA}:${targetA}:select`]);
    } finally {
      composition.dispose();
    }
  });

  it("injects presentation focus fallback without data-testid queries and avoids focus steal on Layer cuts", async () => {
    const regionId = EmbeddedNodeIdSchema.parse("region000011");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000011");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000012");

    const playerHost = document.createElement("div");
    playerHost.dataset["runtimePlayer"] = "slideshow";
    const decoyTestIdControls = document.createElement("div");
    decoyTestIdControls.dataset["testid"] = "slideshow-controls";
    decoyTestIdControls.tabIndex = -1;
    const injectedControls = document.createElement("div");
    injectedControls.setAttribute("role", "group");
    injectedControls.setAttribute("aria-label", "Injected player controls");
    injectedControls.tabIndex = -1;
    const unrelatedChromeButton = document.createElement("button");
    unrelatedChromeButton.textContent = "Chrome button";

    const canvas = document.createElement("div");
    const surfaceRoot = document.createElement("section");
    const region = document.createElement("section");
    region.dataset["node"] = "region";
    region.dataset["id"] = regionId;
    const scroll = document.createElement("div");
    scroll.setAttribute("data-bounded-scroll", "");
    const layerA = document.createElement("div");
    layerA.dataset["node"] = "layer";
    layerA.dataset["layerId"] = layerAId;
    layerA.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
    layerA.dataset["layerState"] = "active";
    const layerAButton = document.createElement("button");
    layerAButton.textContent = "Layer A button";
    layerA.append(layerAButton);
    const layerB = document.createElement("div");
    layerB.dataset["node"] = "layer";
    layerB.dataset["layerId"] = layerBId;
    layerB.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
    layerB.dataset["layerState"] = "inactive";
    layerB.hidden = true;
    layerB.setAttribute("inert", "");
    layerB.setAttribute("aria-hidden", "true");
    scroll.append(layerA, layerB);
    region.append(scroll);
    surfaceRoot.append(region);
    canvas.append(surfaceRoot);
    playerHost.append(canvas, decoyTestIdControls, injectedControls, unrelatedChromeButton);
    document.body.append(playerHost);

    const layerTracks = Object.freeze([
      Object.freeze({
        ownerId: regionId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("focusSw00001"),
            atMs: 500,
            layerId: layerBId,
          }),
        ]),
      }),
    ]);
    const layerTimeline: CompiledSurfacePresentationTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      durationMs: 1_000,
      layerTracks,
      layerTrackByOwnerId: new Map([[regionId, requirePresent(layerTracks[0])]]),
    });

    const activationRegistry = createSemanticActivationRegistry();
    const emptySemantics = Object.freeze({
      revision: 0,
      mode: "slideshow" as const,
      roots: Object.freeze([]),
      itemById: new Map(),
      parentById: new Map(),
      locationById: new Map(),
      diagnostics: Object.freeze([]),
    });
    const presentationLayers = createPresentationLayerRuntime({
      activationRegistry,
      getSemantics: () => emptySemantics,
      getInitialLayerId: () => layerAId,
    });
    const getPresentationFocusFallback = vi.fn(() => injectedControls);

    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      surfaceRoot,
      presentationLayers,
      getPresentationFocusFallback,
      program: { presentation: { timeline: layerTimeline, autoAdvance: false } },
      controlBindings: { get: vi.fn() },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: emptyFeatureViewBaseline(),
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });

    try {
      // 1. Outgoing Layer A owns focus while owner & surfaceRoot are unavailable (canvas inert) -> lands on injected fallback.
      layerAButton.focus();
      expect(document.activeElement).toBe(layerAButton);
      canvas.setAttribute("inert", "");
      const seekToB = await requirePresent(composition.seek)(700);
      expect(seekToB.isOk()).toBe(true);
      expect(getPresentationFocusFallback).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(injectedControls);
      expect(document.activeElement).not.toBe(decoyTestIdControls);

      // 2. Unrelated focus on chrome button -> preserved untouched, fallback not called.
      getPresentationFocusFallback.mockClear();
      unrelatedChromeButton.focus();
      expect(document.activeElement).toBe(unrelatedChromeButton);
      const seekToA = await requirePresent(composition.seek)(200);
      expect(seekToA.isOk()).toBe(true);
      expect(getPresentationFocusFallback).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(unrelatedChromeButton);
    } finally {
      composition.dispose();
      presentationLayers.dispose();
      activationRegistry.dispose();
      playerHost.remove();
    }
  });

  it("preserves live Layer reading position across superseded restart->seek and seek->seek, cleans up tokens, and clears only applied restart while retaining learner DOM state", async () => {
    const regionId = EmbeddedNodeIdSchema.parse("region000021");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000021");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000022");
    const layerCId = EmbeddedNodeIdSchema.parse("layer0000023");

    const surfaceRoot = document.createElement("section");
    const region = document.createElement("section");
    region.dataset["node"] = "region";
    region.dataset["id"] = regionId;
    const frame = document.createElement("div");
    frame.setAttribute("data-bounded-scroll-frame", "");
    const scroll = document.createElement("div");
    scroll.setAttribute("data-bounded-scroll", "");
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 800 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollWidth: { configurable: true, get: () => 400 },
      clientWidth: { configurable: true, get: () => 400 },
    });

    const layerA = document.createElement("div");
    layerA.dataset["node"] = "layer";
    layerA.dataset["layerId"] = layerAId;
    layerA.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
    layerA.dataset["layerState"] = "active";
    const learnerCheckbox = document.createElement("input");
    learnerCheckbox.type = "checkbox";
    learnerCheckbox.checked = true;
    layerA.append(learnerCheckbox);

    const makeHiddenLayer = (id: EmbeddedNodeId) => {
      const el = document.createElement("div");
      el.dataset["node"] = "layer";
      el.dataset["layerId"] = id;
      el.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
      el.dataset["layerState"] = "inactive";
      el.hidden = true;
      el.setAttribute("inert", "");
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    const layerB = makeHiddenLayer(layerBId);
    const layerC = makeHiddenLayer(layerCId);
    scroll.append(layerA, layerB, layerC);
    frame.append(scroll);
    region.append(frame);
    surfaceRoot.append(region);
    document.body.append(surfaceRoot);

    const layerTracks = Object.freeze([
      Object.freeze({
        ownerId: regionId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("supSw0000001"),
            atMs: 400,
            layerId: layerBId,
          }),
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("supSw0000002"),
            atMs: 800,
            layerId: layerCId,
          }),
        ]),
      }),
    ]);
    const layerTimeline: CompiledSurfacePresentationTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      durationMs: 1_000,
      layerTracks,
      layerTrackByOwnerId: new Map([[regionId, requirePresent(layerTracks[0])]]),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("supCue000001"),
          atMs: 100,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });

    const activationRegistry = createSemanticActivationRegistry();
    const emptySemantics = Object.freeze({
      revision: 0,
      mode: "slideshow" as const,
      roots: Object.freeze([]),
      itemById: new Map(),
      parentById: new Map(),
      locationById: new Map(),
      diagnostics: Object.freeze([]),
    });
    const presentationLayers = createPresentationLayerRuntime({
      activationRegistry,
      getSemantics: () => emptySemantics,
      getInitialLayerId: () => layerAId,
    });

    const pendingBaselines: Array<{
      readonly signal: AbortSignal;
      readonly resolve: () => void;
    }> = [];
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      surfaceRoot,
      presentationLayers,
      program: { presentation: { timeline: layerTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({
          ownerId: OWNER_ID,
          commandExecutor: { execute: async () => Result.ok() },
        }),
      },
      semanticTargets: {
        activate: async (requestedId) => ({ kind: "reached" as const, requestedId }),
      },
      featureViewBaseline: {
        replaceForOwners(_ownerIds, { signal }) {
          // Simulate transient feature reconstruction resetting DOM scroll to 0 before completion.
          scroll.scrollTop = 0;
          return new Promise<void>((resolve) => {
            const settle = () => resolve();
            signal.addEventListener("abort", settle, { once: true });
            pendingBaselines.push({ signal, resolve: settle });
          });
        },
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
    });

    const flushNextBaseline = () => {
      const next = pendingBaselines.shift();
      if (!next) throw new Error("Expected a pending baseline replacement.");
      next.resolve();
    };

    try {
      // 1. Superseded restart -> seek BEFORE any scroll event fires:
      //    live scrollTop=185 must be captured on restart and preserved when seek supersedes restart!
      scroll.scrollTop = 185;
      const supersededRestart = requirePresent(composition.presentationControls).restart();
      await flushPromises();
      expect(pendingBaselines).toHaveLength(1);
      // Baseline reconstruction transiently reset DOM scrollTop to 0!
      expect(scroll.scrollTop).toBe(0);

      const supersedingSeek = requirePresent(composition.seek)(600);
      await flushPromises();
      expect(requirePresent(pendingBaselines[0]).signal.aborted).toBe(true);
      flushNextBaseline();
      flushNextBaseline();

      const restartResult = await supersededRestart;
      const seekResult = await supersedingSeek;
      expect(restartResult.isOk() && restartResult.value.kind).toBe("superseded");
      expect(seekResult.isOk() && seekResult.value.kind).toBe("applied");
      expect(layerB.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(0);

      // Revisit Layer A: restores live 185 (NOT dropped by superseded restart)!
      const revisitA = requirePresent(composition.seek)(200);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitA).isOk()).toBe(true);
      expect(layerA.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(185);

      // 2. Superseded seek -> seek BEFORE any scroll event fires:
      scroll.scrollTop = 275;
      const firstSeek = requirePresent(composition.seek)(600);
      await flushPromises();
      expect(scroll.scrollTop).toBe(0);

      const secondSeek = requirePresent(composition.seek)(900);
      await flushPromises();
      flushNextBaseline();
      flushNextBaseline();

      const firstSeekResult = await firstSeek;
      const secondSeekResult = await secondSeek;
      expect(firstSeekResult.isOk() && firstSeekResult.value.kind).toBe("superseded");
      expect(secondSeekResult.isOk() && secondSeekResult.value.kind).toBe("applied");
      expect(layerC.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(0);

      // Token cleanup proof: subsequent scroll event on Layer C is captured normally!
      scroll.scrollTop = 140;
      scroll.dispatchEvent(new Event("scroll"));

      // Revisit Layer A: restores live 275 captured before first superseded seek!
      const revisitAAgain = requirePresent(composition.seek)(200);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitAAgain).isOk()).toBe(true);
      expect(scroll.scrollTop).toBe(275);

      // 3. Applied restart clears ALL reading memory (Layer A and Layer C start at 0) while retaining learner DOM answer!
      const appliedRestart = requirePresent(composition.presentationControls).restart();
      await flushPromises();
      flushNextBaseline();
      const appliedRestartResult = await appliedRestart;
      expect(appliedRestartResult.isOk() && appliedRestartResult.value.kind).toBe("applied");
      expect(scroll.scrollTop).toBe(0);
      expect(learnerCheckbox.checked).toBe(true);

      const revisitCAfterRestart = requirePresent(composition.seek)(900);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitCAfterRestart).isOk()).toBe(true);
      expect(scroll.scrollTop).toBe(0);
    } finally {
      while (pendingBaselines.length > 0) requirePresent(pendingBaselines.shift()).resolve();
      composition.dispose();
      presentationLayers.dispose();
      activationRegistry.dispose();
      surfaceRoot.remove();
    }
  });

  it("preserves live Layer reading position across narrated restart->seek and seek->seek with deferred baseline and narration without stale capture or deadlock", async () => {
    const regionId = EmbeddedNodeIdSchema.parse("region000031");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000031");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000032");
    const layerCId = EmbeddedNodeIdSchema.parse("layer0000033");

    const surfaceRoot = document.createElement("section");
    const region = document.createElement("section");
    region.dataset["node"] = "region";
    region.dataset["id"] = regionId;
    const frame = document.createElement("div");
    frame.setAttribute("data-bounded-scroll-frame", "");
    const scroll = document.createElement("div");
    scroll.setAttribute("data-bounded-scroll", "");
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 800 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollWidth: { configurable: true, get: () => 400 },
      clientWidth: { configurable: true, get: () => 400 },
    });

    const layerA = document.createElement("div");
    layerA.dataset["node"] = "layer";
    layerA.dataset["layerId"] = layerAId;
    layerA.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
    layerA.dataset["layerState"] = "active";
    const learnerCheckbox = document.createElement("input");
    learnerCheckbox.type = "checkbox";
    learnerCheckbox.checked = true;
    layerA.append(learnerCheckbox);

    const makeHiddenLayer = (id: EmbeddedNodeId) => {
      const el = document.createElement("div");
      el.dataset["node"] = "layer";
      el.dataset["layerId"] = id;
      el.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
      el.dataset["layerState"] = "inactive";
      el.hidden = true;
      el.setAttribute("inert", "");
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    const layerB = makeHiddenLayer(layerBId);
    const layerC = makeHiddenLayer(layerCId);
    scroll.append(layerA, layerB, layerC);
    frame.append(scroll);
    region.append(frame);
    surfaceRoot.append(region);
    document.body.append(surfaceRoot);

    const media = createCoordinatedNarrationMedia({ automaticallyConfirmSeek: false });
    const layerTracks = Object.freeze([
      Object.freeze({
        ownerId: regionId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("narSw0000001"),
            atMs: 400,
            layerId: layerBId,
          }),
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("narSw0000002"),
            atMs: 800,
            layerId: layerCId,
          }),
        ]),
      }),
    ]);
    const layerTimeline: CompiledSurfacePresentationTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      durationMs: 1_000,
      narration: narrationConfiguration(),
      layerTracks,
      layerTrackByOwnerId: new Map([[regionId, requirePresent(layerTracks[0])]]),
      cues: Object.freeze([
        Object.freeze({
          id: EmbeddedDataIdSchema.parse("narCue000001"),
          atMs: 100,
          command: Object.freeze({
            kind: "target-command" as const,
            ownerId: OWNER_ID,
            targetId: TARGET_ID,
            type: "select",
          }),
          seekBehavior: "reconstruct-state" as const,
        }),
      ]),
    });

    const activationRegistry = createSemanticActivationRegistry();
    const emptySemantics = Object.freeze({
      revision: 0,
      mode: "slideshow" as const,
      roots: Object.freeze([]),
      itemById: new Map(),
      parentById: new Map(),
      locationById: new Map(),
      diagnostics: Object.freeze([]),
    });
    const presentationLayers = createPresentationLayerRuntime({
      activationRegistry,
      getSemantics: () => emptySemantics,
      getInitialLayerId: () => layerAId,
    });

    const pendingBaselines: Array<{
      readonly signal: AbortSignal;
      readonly resolve: () => void;
    }> = [];
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ID,
      surfaceRoot,
      presentationLayers,
      program: { presentation: { timeline: layerTimeline, autoAdvance: false } },
      controlBindings: {
        get: () => ({
          ownerId: OWNER_ID,
          commandExecutor: { execute: async () => Result.ok() },
        }),
      },
      semanticTargets: {
        activate: async (requestedId) => ({ kind: "reached" as const, requestedId }),
      },
      featureViewBaseline: {
        replaceForOwners(_ownerIds, { signal }) {
          scroll.scrollTop = 0;
          return new Promise<void>((resolve) => {
            const settle = () => resolve();
            signal.addEventListener("abort", settle, { once: true });
            pendingBaselines.push({ signal, resolve: settle });
          });
        },
      },
      requestSurfaceChange: vi.fn(() => Result.ok()),
      createNarrationAudioElement: () => media.audio,
    });

    const flushNextBaseline = () => {
      const next = pendingBaselines.shift();
      if (!next) throw new Error("Expected a pending baseline replacement.");
      next.resolve();
    };

    try {
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(5);
      await flushPromises();

      // 1. Narrated restart -> seek BEFORE any scroll event fires:
      //    restart enters deferred baseline (transiently resetting DOM scrollTop to 0),
      //    then narrated seek(600) cancels restart while narration.seek(600) is still pending.
      //    Old finally finishes BEFORE new seek finishes narration.seek -> original 185 must survive!
      scroll.scrollTop = 185;
      const supersededRestart = requirePresent(composition.presentationControls).restart();
      await flushPromises();
      expect(pendingBaselines).toHaveLength(1);
      expect(scroll.scrollTop).toBe(0);

      const supersedingSeek = requirePresent(composition.seek)(600);
      await flushPromises();
      expect(requirePresent(pendingBaselines[0]).signal.aborted).toBe(true);
      flushNextBaseline();
      const restartResult = await supersededRestart;
      expect(restartResult.isOk() && restartResult.value.kind).toBe("superseded");
      // Superseding narrated seek is still awaiting media seek confirmation;
      // a spurious scroll=0 event during the narration await must not overwrite captured 185.
      expect(pendingBaselines).toHaveLength(0);
      scroll.scrollTop = 0;
      scroll.dispatchEvent(new Event("scroll"));

      media.confirmSeek(0.6);
      await flushPromises();
      expect(pendingBaselines).toHaveLength(1);
      flushNextBaseline();
      const seekResult = await supersedingSeek;
      expect(seekResult.isOk() && seekResult.value.kind).toBe("applied");
      expect(layerB.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(0);

      // Revisit Layer A: restores original live 185!
      const revisitA = requirePresent(composition.seek)(200);
      await flushPromises();
      media.confirmSeek(0.2);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitA).isOk()).toBe(true);
      expect(layerA.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(185);

      // 2. Narrated seek -> seek BEFORE any scroll event fires:
      scroll.scrollTop = 275;
      const firstSeek = requirePresent(composition.seek)(600);
      await flushPromises();
      media.confirmSeek(0.6);
      await flushPromises();
      expect(pendingBaselines).toHaveLength(1);
      expect(scroll.scrollTop).toBe(0);

      const secondSeek = requirePresent(composition.seek)(900);
      await flushPromises();
      expect(requirePresent(pendingBaselines[0]).signal.aborted).toBe(true);
      flushNextBaseline();
      const firstSeekResult = await firstSeek;
      expect(firstSeekResult.isOk() && firstSeekResult.value.kind).toBe("superseded");
      expect(pendingBaselines).toHaveLength(0);

      media.confirmSeek(0.9);
      await flushPromises();
      expect(pendingBaselines).toHaveLength(1);
      flushNextBaseline();
      const secondSeekResult = await secondSeek;
      expect(secondSeekResult.isOk() && secondSeekResult.value.kind).toBe("applied");
      expect(layerC.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(0);

      // No deadlock: subsequent scroll capture on Layer C works normally.
      scroll.scrollTop = 140;
      scroll.dispatchEvent(new Event("scroll"));

      // Revisit Layer A: restores live 275 captured before first superseded narrated seek!
      const revisitAAgain = requirePresent(composition.seek)(200);
      await flushPromises();
      media.confirmSeek(0.2);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitAAgain).isOk()).toBe(true);
      expect(scroll.scrollTop).toBe(275);

      // Revisit Layer C: restores 140 captured after secondSeek finished!
      const revisitC = requirePresent(composition.seek)(900);
      await flushPromises();
      media.confirmSeek(0.9);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitC).isOk()).toBe(true);
      expect(scroll.scrollTop).toBe(140);

      // 3. Applied narrated restart resets reading state to 0 while keeping learner DOM state.
      const appliedRestart = requirePresent(composition.presentationControls).restart();
      await flushPromises();
      media.confirmSeek(0);
      await flushPromises();
      flushNextBaseline();
      const appliedRestartResult = await appliedRestart;
      expect(appliedRestartResult.isOk() && appliedRestartResult.value.kind).toBe("applied");
      expect(layerA.dataset["layerState"]).toBe("active");
      expect(scroll.scrollTop).toBe(0);
      expect(learnerCheckbox.checked).toBe(true);

      const revisitCAfterRestart = requirePresent(composition.seek)(900);
      await flushPromises();
      media.confirmSeek(0.9);
      await flushPromises();
      flushNextBaseline();
      expect((await revisitCAfterRestart).isOk()).toBe(true);
      expect(scroll.scrollTop).toBe(0);
    } finally {
      while (pendingBaselines.length > 0) requirePresent(pendingBaselines.shift()).resolve();
      composition.dispose();
      presentationLayers.dispose();
      activationRegistry.dispose();
      surfaceRoot.remove();
    }
  });

  it("releases reposition token across narrated early cancellation, narration failure, and disposal without deadlock or resetting reading state", async () => {
    const regionId = EmbeddedNodeIdSchema.parse("region000032");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000034");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000035");

    const buildDom = () => {
      const surfaceRoot = document.createElement("section");
      const region = document.createElement("section");
      region.dataset["node"] = "region";
      region.dataset["id"] = regionId;
      const frame = document.createElement("div");
      frame.setAttribute("data-bounded-scroll-frame", "");
      const scroll = document.createElement("div");
      scroll.setAttribute("data-bounded-scroll", "");
      Object.defineProperties(scroll, {
        scrollHeight: { configurable: true, get: () => 800 },
        clientHeight: { configurable: true, get: () => 200 },
        scrollWidth: { configurable: true, get: () => 400 },
        clientWidth: { configurable: true, get: () => 400 },
      });
      const layerA = document.createElement("div");
      layerA.dataset["node"] = "layer";
      layerA.dataset["layerId"] = layerAId;
      layerA.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
      layerA.dataset["layerState"] = "active";
      const layerB = document.createElement("div");
      layerB.dataset["node"] = "layer";
      layerB.dataset["layerId"] = layerBId;
      layerB.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, regionId);
      layerB.dataset["layerState"] = "inactive";
      layerB.hidden = true;
      layerB.setAttribute("inert", "");
      layerB.setAttribute("aria-hidden", "true");
      scroll.append(layerA, layerB);
      frame.append(scroll);
      region.append(frame);
      surfaceRoot.append(region);
      document.body.append(surfaceRoot);
      return { surfaceRoot, scroll, layerA, layerB };
    };

    const layerTracks = Object.freeze([
      Object.freeze({
        ownerId: regionId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("narErrSw0001"),
            atMs: 500,
            layerId: layerBId,
          }),
        ]),
      }),
    ]);
    const layerTimeline: CompiledSurfacePresentationTimeline = Object.freeze({
      ...timeline(SURFACE_ID),
      durationMs: 1_000,
      narration: narrationConfiguration(),
      layerTracks,
      layerTrackByOwnerId: new Map([[regionId, requirePresent(layerTracks[0])]]),
    });

    const emptySemantics = Object.freeze({
      revision: 0,
      mode: "slideshow" as const,
      roots: Object.freeze([]),
      itemById: new Map(),
      parentById: new Map(),
      locationById: new Map(),
      diagnostics: Object.freeze([]),
    });

    // Part A & B: cancellation while awaiting deferred narration load, then narration seek error.
    {
      const { surfaceRoot, scroll } = buildDom();
      const media = createCoordinatedNarrationMedia({ automaticallyConfirmSeek: false });
      const activationRegistry = createSemanticActivationRegistry();
      const presentationLayers = createPresentationLayerRuntime({
        activationRegistry,
        getSemantics: () => emptySemantics,
        getInitialLayerId: () => layerAId,
      });
      const composition = createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        surfaceRoot,
        presentationLayers,
        program: { presentation: { timeline: layerTimeline, autoAdvance: false } },
        controlBindings: { get: vi.fn() },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: emptyFeatureViewBaseline(),
        requestSurfaceChange: vi.fn(() => Result.ok()),
        createNarrationAudioElement: () => media.audio,
      });

      try {
        await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));

        // A. Cancel restart via pause() BEFORE narration metadata resolves:
        //    token must release immediately without deadlocking scroll capture or resetting reading memory!
        scroll.scrollTop = 185;
        const cancelledRestart = requirePresent(composition.presentationControls).restart();
        requirePresent(composition.presentationControls).pause();
        scroll.scrollTop = 215;
        scroll.dispatchEvent(new Event("scroll"));

        media.confirmMetadata(5);
        const cancelledRestartResult = await cancelledRestart;
        expect(cancelledRestartResult.isOk() && cancelledRestartResult.value.kind).toBe(
          "superseded",
        );

        // B. Failed narration.seek releases token cleanly (no deadlock) and preserves reading memory!
        const failingSeek = requirePresent(composition.seek)(600);
        await flushPromises();
        media.audio.dispatchEvent(new Event("error"));
        const failingSeekResult = await failingSeek;
        expect(failingSeekResult.isErr()).toBe(true);

        // Subsequent scroll capture still works (token was released in finally).
        scroll.scrollTop = 235;
        scroll.dispatchEvent(new Event("scroll"));

        // Continue without narration and seek to Layer B then back to Layer A -> restores 235!
        requirePresent(composition.presentationControls).continueWithoutNarration();
        expect((await requirePresent(composition.seek)(600)).isOk()).toBe(true);
        expect(scroll.scrollTop).toBe(0);
        expect((await requirePresent(composition.seek)(200)).isOk()).toBe(true);
        expect(scroll.scrollTop).toBe(235);
      } finally {
        composition.dispose();
        presentationLayers.dispose();
        activationRegistry.dispose();
        surfaceRoot.remove();
      }
    }

    // Part C: disposal while narrated restart is awaiting deferred narration load settles cleanly.
    {
      const { surfaceRoot, scroll } = buildDom();
      const media = createCoordinatedNarrationMedia({ automaticallyConfirmSeek: false });
      const activationRegistry = createSemanticActivationRegistry();
      const presentationLayers = createPresentationLayerRuntime({
        activationRegistry,
        getSemantics: () => emptySemantics,
        getInitialLayerId: () => layerAId,
      });
      const composition = createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ID,
        surfaceRoot,
        presentationLayers,
        program: { presentation: { timeline: layerTimeline, autoAdvance: false } },
        controlBindings: { get: vi.fn() },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: emptyFeatureViewBaseline(),
        requestSurfaceChange: vi.fn(() => Result.ok()),
        createNarrationAudioElement: () => media.audio,
      });

      try {
        await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
        scroll.scrollTop = 185;
        const disposedRestart = requirePresent(composition.presentationControls).restart();
        composition.dispose();
        const disposedResult = await disposedRestart;
        expect(disposedResult.isOk() && disposedResult.value.kind).toBe("superseded");
      } finally {
        composition.dispose();
        presentationLayers.dispose();
        activationRegistry.dispose();
        surfaceRoot.remove();
      }
    }
  });
});

function createLearnerOnlyComposition(
  events: ReturnType<typeof createTestEventSource>,
  requestSurfaceChange: (surfaceId: SurfaceId) => SurfaceChangeResult,
) {
  const binding = { ownerId: OWNER_ID, eventSource: events.eventSource };
  return createSlideshowSurfaceRuntimeComposition({
    surfaceId: SURFACE_ID,
    program: { learnerInteractions: learnerProgram(SURFACE_ID) },
    controlBindings: { get: () => binding },
    semanticTargets: { activate: vi.fn() },
    featureViewBaseline: emptyFeatureViewBaseline(),
    requestSurfaceChange,
  });
}

function createNarratedComposition(audio: HTMLAudioElement, onLearnerDispose?: () => void) {
  const events = createTestEventSource(onLearnerDispose);
  return createSlideshowSurfaceRuntimeComposition({
    surfaceId: SURFACE_ID,
    program: {
      presentation: {
        timeline: Object.freeze({
          ...emptyPresentationTimeline(SURFACE_ID, 10_000),
          narration: Object.freeze({
            source: Object.freeze({
              mode: "external" as const,
              src: "https://media.example.test/narration.mp3",
            }),
          }),
        }),
        autoAdvance: false,
      },
      ...(onLearnerDispose ? { learnerInteractions: learnerProgram(SURFACE_ID) } : {}),
    },
    controlBindings: {
      get: () => ({ ownerId: OWNER_ID, eventSource: events.eventSource }),
    },
    semanticTargets: { activate: vi.fn() },
    featureViewBaseline: emptyFeatureViewBaseline(),
    requestSurfaceChange: vi.fn(() => Result.ok()),
    createNarrationAudioElement: () => audio,
  });
}

function narrationConfiguration() {
  return Object.freeze({
    source: Object.freeze({
      mode: "external" as const,
      src: "https://media.example.test/narration.mp3",
    }),
  });
}

function timeline(surfaceId: SurfaceId): CompiledSurfacePresentationTimeline {
  return emptyPresentationTimeline(surfaceId, 1_000);
}

function emptyPresentationTimeline(
  surfaceId: SurfaceId,
  durationMs: number,
): CompiledSurfacePresentationTimeline {
  return Object.freeze({
    surfaceId,
    durationMs,
    transition: null,
    layerTracks: Object.freeze([]),
    layerTrackByOwnerId: new Map(),
    cues: Object.freeze([]),
    waits: Object.freeze([]),
    visualProgram: emptyVisualProgram(surfaceId, durationMs),
  });
}

function emptyVisualProgram(
  surfaceId: SurfaceId,
  durationMs: number,
): CompiledSurfacePresentationTimeline["visualProgram"] {
  return Object.freeze({
    surfaceId,
    durationMs,
    targetById: new Map(),
    segments: Object.freeze([]),
  });
}

function emptyFeatureViewBaseline() {
  return { replaceForOwners: vi.fn() };
}

function learnerProgram(surfaceId: SurfaceId): CompiledSurfaceLearnerInteractionProgram {
  const when = { ownerId: OWNER_ID, targetId: TARGET_ID, type: "selected" } as const;
  return Object.freeze({
    surfaceId,
    rulesByEvent: new Map([
      [
        createLearnerInteractionEventKey(when),
        Object.freeze([
          Object.freeze({
            id: fixtureDataId("rule-1"),
            when,
            conditions: Object.freeze([]),
            commands: Object.freeze([
              { kind: "navigate-surface" as const, surfaceId: OTHER_SURFACE_ID },
            ]) as readonly [{ readonly kind: "navigate-surface"; readonly surfaceId: SurfaceId }],
          }),
        ]),
      ],
    ]),
  });
}

function createTestEventSource(onUnsubscribe: () => void = () => undefined): {
  readonly eventSource: EventSource;
  readonly subscriptionsStarted: number;
  readonly unsubscriptionsCompleted: number;
  readonly listenerCount: number;
  emit(event: ControlEvent): Promise<void>;
} {
  const listeners = new Set<ControlEventListener>();
  let subscriptionsStarted = 0;
  let unsubscriptionsCompleted = 0;
  return {
    eventSource: {
      subscribe(listener) {
        subscriptionsStarted += 1;
        listeners.add(listener);
        let subscribed = true;
        return () => {
          if (!subscribed) return;
          subscribed = false;
          listeners.delete(listener);
          unsubscriptionsCompleted += 1;
          onUnsubscribe();
        };
      },
    },
    get subscriptionsStarted() {
      return subscriptionsStarted;
    },
    get listenerCount() {
      return listeners.size;
    },
    get unsubscriptionsCompleted() {
      return unsubscriptionsCompleted;
    },
    async emit(event) {
      await Promise.all([...listeners].map((listener) => listener(event)));
    },
  };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createAnimationFrameHarness() {
  let nowMs = 0;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  const now = vi.spyOn(performance, "now").mockImplementation(() => nowMs);
  const request = vi
    .spyOn(globalThis, "requestAnimationFrame")
    .mockImplementation((callback: FrameRequestCallback) => {
      const id = nextId;
      nextId += 1;
      callbacks.set(id, callback);
      return id;
    });
  const cancel = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((id: number) => {
    callbacks.delete(id);
  });

  return {
    pendingCount: () => callbacks.size,
    step(nextNowMs: number) {
      nowMs = nextNowMs;
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const callback of pending) callback(nowMs);
    },
    restore() {
      cancel.mockRestore();
      request.mockRestore();
      now.mockRestore();
    },
  };
}

function createTestNarrationAudio(onDispose?: () => void) {
  const audio = document.createElement("audio");
  const native = {
    currentTime: 0,
    duration: Number.NaN,
    ended: false,
    error: null as MediaError | null,
    paused: true,
  };
  Object.defineProperties(audio, {
    currentTime: {
      configurable: true,
      get: () => native.currentTime,
      set: (value: number) => {
        native.currentTime = value;
      },
    },
    duration: { configurable: true, get: () => native.duration },
    ended: { configurable: true, get: () => native.ended },
    error: { configurable: true, get: () => native.error },
    paused: { configurable: true, get: () => native.paused },
  });
  Object.defineProperty(audio, "load", { configurable: true, value: vi.fn() });
  let confirmPendingPlay: (() => void) | null = null;
  const play = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        confirmPendingPlay = resolve;
      }),
  );
  Object.defineProperty(audio, "play", { configurable: true, value: play });
  const pause = vi.fn(() => {
    native.paused = true;
  });
  Object.defineProperty(audio, "pause", { configurable: true, value: pause });
  const removeAttribute = audio.removeAttribute.bind(audio);
  vi.spyOn(audio, "removeAttribute").mockImplementation((name) => {
    if (name === "src") onDispose?.();
    removeAttribute(name);
  });

  return {
    audio,
    native,
    pause,
    play,
    confirmMetadata(durationSeconds: number) {
      native.duration = durationSeconds;
      audio.dispatchEvent(new Event("loadedmetadata"));
    },
    confirmPlay() {
      native.paused = false;
      native.ended = false;
      audio.dispatchEvent(new Event("play"));
      confirmPendingPlay?.();
      confirmPendingPlay = null;
    },
    confirmEnd(seconds: number) {
      native.currentTime = seconds;
      native.ended = true;
      native.paused = true;
      audio.dispatchEvent(new Event("ended"));
    },
    confirmSeek(seconds: number) {
      native.currentTime = seconds;
      if (Number.isFinite(native.duration) && seconds < native.duration) {
        native.ended = false;
      }
      audio.dispatchEvent(new Event("seeked"));
    },
  };
}

function createCoordinatedNarrationMedia({
  automaticallyConfirmSeek = true,
}: { readonly automaticallyConfirmSeek?: boolean } = {}) {
  const audio = document.createElement("audio");
  const native = {
    currentTime: 0,
    duration: Number.NaN,
    ended: false,
    error: null as MediaError | null,
    paused: true,
  };
  Object.defineProperties(audio, {
    currentTime: {
      configurable: true,
      get: () => native.currentTime,
      set: (value: number) => {
        native.currentTime = value;
        if (automaticallyConfirmSeek) {
          queueMicrotask(() => audio.dispatchEvent(new Event("seeked")));
        }
      },
    },
    duration: { configurable: true, get: () => native.duration },
    ended: { configurable: true, get: () => native.ended },
    error: { configurable: true, get: () => native.error },
    paused: { configurable: true, get: () => native.paused },
  });
  Object.defineProperty(audio, "load", { configurable: true, value: vi.fn() });
  let pendingPlay: ReturnType<typeof deferred<void>> | null = null;
  const play = vi.fn(() => {
    native.paused = false;
    native.ended = false;
    pendingPlay = deferred<void>();
    audio.dispatchEvent(new Event("play"));
    return pendingPlay.promise;
  });
  Object.defineProperty(audio, "play", { configurable: true, value: play });
  const pause = vi.fn(() => {
    native.paused = true;
    audio.dispatchEvent(new Event("pause"));
  });
  Object.defineProperty(audio, "pause", { configurable: true, value: pause });

  return {
    audio,
    native,
    pause,
    play,
    confirmMetadata(durationSeconds: number) {
      native.duration = durationSeconds;
      audio.dispatchEvent(new Event("loadedmetadata"));
    },
    confirmPlay() {
      const pending = pendingPlay;
      if (!pending) throw new Error("No pending narration play confirmation.");
      pendingPlay = null;
      audio.dispatchEvent(new Event("playing"));
      pending.resolve();
    },
    confirmSeek(seconds: number) {
      native.currentTime = seconds;
      if (Number.isFinite(native.duration) && seconds < native.duration) {
        native.ended = false;
      }
      audio.dispatchEvent(new Event("seeked"));
    },
    elapse(timeMs: number) {
      if (!native.paused) native.currentTime += timeMs / 1_000;
    },
  };
}
