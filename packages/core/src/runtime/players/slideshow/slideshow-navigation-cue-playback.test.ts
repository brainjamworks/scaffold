// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { Result } from "better-result";
import { describe, expect, it, vi } from "vite-plus/test";

import type {
  ControlBinding,
  ControlCommandResult,
} from "@/document/control-binding/control-binding";
import type { ControlCapabilityCatalogue } from "@/document/control-binding";
import type {
  ProjectedSlideshowCourseStructure,
  SurfaceId,
} from "@/document/model/course-structure";
import type { DocumentTreeItem, DocumentTreeSnapshot } from "@/document/model/document-tree";
import {
  compilePresentation,
  type CompiledSurfacePresentationTimeline,
} from "@/presentation/model";
import type { PresentationCueReport } from "@/runtime/presentation/presentation-playback-session";

import { createRequestSurfaceChange } from "./slideshow-surface-change";
import { createSlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";
import { createSurfaceExitEnvironment, type SurfaceExitGuard } from "./surface-exit-environment";

const SURFACE_ONE = EmbeddedNodeIdSchema.parse("surface00001") as SurfaceId;
const SURFACE_TWO = EmbeddedNodeIdSchema.parse("surface00002") as SurfaceId;
const SURFACE_THREE = EmbeddedNodeIdSchema.parse("surface00003") as SurfaceId;
const COURSE_SECTION_ID = EmbeddedNodeIdSchema.parse("section00001");
const OWNER_ID = EmbeddedNodeIdSchema.parse("owner0000001");
const TARGET_ID = EmbeddedNodeIdSchema.parse("target000001");

describe("Slideshow compiled navigate-surface cue playback", () => {
  it("routes a real compiled navigate-surface trigger through requestSurfaceChange and stops queued cues", async () => {
    const timeline = compileNavigationTimeline([
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000001"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
      },
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000002"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "target-command", targetId: TARGET_ID, type: "select-tab" },
      },
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000003"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "navigate-surface", surfaceId: SURFACE_THREE },
      },
    ]);
    const exitOwner = createSurfaceExitEnvironment({
      knownSurfaceIds: [SURFACE_ONE, SURFACE_TWO, SURFACE_THREE],
      activeSurfaceId: SURFACE_ONE,
    });
    let activeSurfaceId: SurfaceId | null = SURFACE_ONE;
    const commitSurfaceChange = vi.fn((nextSurfaceId: SurfaceId) => {
      activeSurfaceId = nextSurfaceId;
      exitOwner.setActiveSurfaceId(nextSurfaceId);
    });
    const requestSurfaceChange = createRequestSurfaceChange({
      environment: exitOwner.environment,
      getActiveSurfaceId: () => activeSurfaceId,
      isKnownSurfaceId: (id) => id === SURFACE_ONE || id === SURFACE_TWO || id === SURFACE_THREE,
      commitSurfaceChange,
    });
    const execute = vi.fn(async (): Promise<ControlCommandResult> => Result.ok());
    const binding: ControlBinding = {
      ownerId: OWNER_ID,
      commandExecutor: { execute },
    };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ONE,
      program: {
        presentation: { timeline, autoAdvance: false },
      },
      controlBindings: { get: () => binding },
      semanticTargets: {
        activate: vi.fn(async (requestedId) => ({ kind: "reached" as const, requestedId })),
      },
      featureViewBaseline: { replaceForOwners: vi.fn() },
      requestSurfaceChange,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected presentation controls.");
    const reports: PresentationCueReport[] = [];
    controls.subscribeCueReports((report) => reports.push(report));

    await controls.play();
    await flushMicrotasks();

    expect(commitSurfaceChange).toHaveBeenCalledOnce();
    expect(commitSurfaceChange).toHaveBeenCalledWith(SURFACE_TWO);
    expect(execute).not.toHaveBeenCalled();
    expect(controls.getSnapshot().phase).toBe("stopped");
    expect(reports.map(({ cueId, outcome }) => [cueId, outcome])).toEqual([
      ["action000001", { kind: "succeeded" }],
      ["action000002", { kind: "session-interrupted", reason: "stop" }],
      ["action000003", { kind: "session-interrupted", reason: "stop" }],
    ]);

    composition.dispose();
    exitOwner.dispose();
  });

  it("publishes typed surface-exit-blocked refusals from requestSurfaceChange and continues playback", async () => {
    const learnerWaitId = EmbeddedDataIdSchema.parse("action000003");
    const timeline = compileNavigationTimeline([
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000001"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
      },
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000002"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "target-command", targetId: TARGET_ID, type: "select-tab" },
      },
      {
        kind: "learner-wait",
        id: learnerWaitId,
        isEnabled: true,
        atMs: 500,
        boundary: "before-actions",
        requirement: { kind: "event", targetId: TARGET_ID, type: "selected" },
      },
    ]);
    const exitOwner = createSurfaceExitEnvironment({
      knownSurfaceIds: [SURFACE_ONE, SURFACE_TWO],
      activeSurfaceId: SURFACE_ONE,
    });
    const quizGuard: SurfaceExitGuard = {
      ownerId: "quiz-owner-1",
      surfaceId: SURFACE_ONE,
      getSnapshot: () => ({
        status: "blocked",
        blocker: {
          reason: "quiz-not-complete",
          ownerId: "quiz-owner-1",
          surfaceId: SURFACE_ONE,
          attemptStatus: "in_progress",
        },
      }),
      subscribe: () => () => undefined,
    };
    const unregisterQuizGuard = exitOwner.environment.registerGuard(quizGuard);
    const commitSurfaceChange = vi.fn();
    const requestSurfaceChange = createRequestSurfaceChange({
      environment: exitOwner.environment,
      getActiveSurfaceId: () => SURFACE_ONE,
      isKnownSurfaceId: (id) => id === SURFACE_ONE || id === SURFACE_TWO,
      commitSurfaceChange,
    });
    const execute = vi.fn(async (): Promise<ControlCommandResult> => Result.ok());
    const binding: ControlBinding = {
      ownerId: OWNER_ID,
      commandExecutor: { execute },
      eventSource: { subscribe: () => () => undefined },
    };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ONE,
      program: {
        presentation: { timeline, autoAdvance: false },
      },
      controlBindings: { get: () => binding },
      semanticTargets: {
        activate: vi.fn(async (requestedId) => ({ kind: "reached" as const, requestedId })),
      },
      featureViewBaseline: { replaceForOwners: vi.fn() },
      requestSurfaceChange,
    });
    const unregisterPresentationGuard = composition.presentationSurfaceExitGuard
      ? exitOwner.environment.registerGuard(composition.presentationSurfaceExitGuard)
      : () => undefined;
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected presentation controls.");
    const reports: PresentationCueReport[] = [];
    controls.subscribeCueReports((report) => reports.push(report));

    await controls.play();
    await flushMicrotasks();

    expect(commitSurfaceChange).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
    expect(controls.getSnapshot().phase).toBe("playing");
    expect(reports.map(({ cueId, outcome }) => [cueId, outcome])).toEqual([
      [
        "action000001",
        {
          kind: "surface-navigation-refused",
          error: {
            reason: "surface-exit-blocked",
            activeSurfaceId: SURFACE_ONE,
            targetSurfaceId: SURFACE_TWO,
            blockers: [
              {
                reason: "quiz-not-complete",
                ownerId: "quiz-owner-1",
                surfaceId: SURFACE_ONE,
                attemptStatus: "in_progress",
              },
              {
                reason: "presentation-learner-wait",
                ownerId: `presentation-wait:${SURFACE_ONE}`,
                surfaceId: SURFACE_ONE,
                waitId: learnerWaitId,
              },
            ],
          },
        },
      ],
      ["action000002", { kind: "succeeded" }],
    ]);

    unregisterPresentationGuard();
    unregisterQuizGuard();
    composition.dispose();
    exitOwner.dispose();
  });

  it("never navigates during seek reconstruction and does not replay a crossed navigation cue", async () => {
    const timeline = compileNavigationTimeline([
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000001"),
        isEnabled: true,
        atMs: 200,
        command: { kind: "target-command", targetId: TARGET_ID, type: "select-tab" },
      },
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000002"),
        isEnabled: true,
        atMs: 400,
        command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
      },
    ]);
    const requestSurfaceChange = vi.fn(() => Result.ok());
    const execute = vi.fn(async (): Promise<ControlCommandResult> => Result.ok());
    const binding: ControlBinding = {
      ownerId: OWNER_ID,
      commandExecutor: { execute },
    };
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ONE,
      program: {
        presentation: { timeline, autoAdvance: false },
      },
      controlBindings: { get: () => binding },
      semanticTargets: {
        activate: vi.fn(async (requestedId) => ({ kind: "reached" as const, requestedId })),
      },
      featureViewBaseline: { replaceForOwners: vi.fn() },
      requestSurfaceChange,
    });
    if (!composition.seek) throw new Error("Expected seek on presentation composition.");

    const forwardSeek = await composition.seek(600);
    expect(forwardSeek.isOk()).toBe(true);
    expect(requestSurfaceChange).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);

    const backwardSeek = await composition.seek(100);
    expect(backwardSeek.isOk()).toBe(true);
    expect(requestSurfaceChange).not.toHaveBeenCalled();

    composition.dispose();
  });

  it("cancels a queued compiled navigate-surface cue on disposal before requestSurfaceChange runs", async () => {
    const timeline = compileNavigationTimeline([
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000001"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "target-command", targetId: TARGET_ID, type: "select-tab" },
      },
      {
        kind: "trigger",
        id: EmbeddedDataIdSchema.parse("action000002"),
        isEnabled: true,
        atMs: 0,
        command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
      },
    ]);
    let resolveTarget!: (result: ControlCommandResult) => void;
    let targetSignal: AbortSignal | undefined;
    const execute = vi.fn(
      ({ signal }: { readonly signal: AbortSignal }) =>
        new Promise<ControlCommandResult>((resolve) => {
          targetSignal = signal;
          resolveTarget = resolve;
        }),
    );
    const requestSurfaceChange = vi.fn(() => Result.ok());
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ONE,
      program: {
        presentation: { timeline, autoAdvance: false },
      },
      controlBindings: { get: () => ({ ownerId: OWNER_ID, commandExecutor: { execute } }) },
      semanticTargets: {
        activate: vi.fn(async (requestedId) => ({ kind: "reached" as const, requestedId })),
      },
      featureViewBaseline: { replaceForOwners: vi.fn() },
      requestSurfaceChange,
    });
    const controls = composition.presentationControls;
    if (!controls) throw new Error("Expected presentation controls.");

    void controls.play();
    await flushMicrotasks();
    expect(execute).toHaveBeenCalledOnce();

    composition.dispose();
    resolveTarget(Result.ok());
    await flushMicrotasks();

    expect(targetSignal?.aborted).toBe(true);
    expect(requestSurfaceChange).not.toHaveBeenCalled();
  });

  it("settles immediate navigation before starting audio on the outgoing slide", async () => {
    const media = createNarrationAudioHarness();
    const timeline = compileNavigationTimeline(
      [
        {
          kind: "trigger",
          id: EmbeddedDataIdSchema.parse("action000001"),
          isEnabled: true,
          atMs: 0,
          command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
        },
      ],
      { source: { mode: "external", src: "https://media.example.test/narration.mp3" } },
    );
    const requestSurfaceChange = vi.fn(() => Result.ok());
    const composition = createSlideshowSurfaceRuntimeComposition({
      surfaceId: SURFACE_ONE,
      program: { presentation: { timeline, autoAdvance: false } },
      controlBindings: { get: () => undefined },
      semanticTargets: { activate: vi.fn() },
      featureViewBaseline: { replaceForOwners: vi.fn() },
      requestSurfaceChange,
      createNarrationAudioElement: () => media.audio,
    });
    try {
      const controls = composition.presentationControls;
      if (!controls) throw new Error("Expected presentation controls.");
      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(2);
      await controls.play();
      expect(requestSurfaceChange).toHaveBeenCalledWith(SURFACE_TWO);
      expect(controls.getSnapshot().phase).toBe("stopped");
      expect(media.play).not.toHaveBeenCalled();
    } finally {
      composition.dispose();
    }
  });

  it("fires a compiled navigate-surface cue from the single narration clock and pauses narration on commit", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        const frameId = nextFrameId;
        nextFrameId += 1;
        callbacks.set(frameId, callback);
        return frameId;
      }),
    );
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn((frameId: number) => {
        callbacks.delete(frameId);
      }),
    );
    const tickFrame = (timestampMs: number) => {
      const pending = [...callbacks.entries()];
      callbacks.clear();
      for (const [, callback] of pending) callback(timestampMs);
    };
    try {
      const media = createNarrationAudioHarness();
      const timeline = compileNavigationTimeline(
        [
          {
            kind: "trigger",
            id: EmbeddedDataIdSchema.parse("action000001"),
            isEnabled: true,
            atMs: 400,
            command: { kind: "navigate-surface", surfaceId: SURFACE_TWO },
          },
        ],
        {
          source: { mode: "external", src: "https://media.example.test/narration.mp3" },
        },
      );
      const requestSurfaceChange = vi.fn(() => Result.ok());
      const composition = createSlideshowSurfaceRuntimeComposition({
        surfaceId: SURFACE_ONE,
        program: {
          presentation: { timeline, autoAdvance: false },
        },
        controlBindings: { get: () => undefined },
        semanticTargets: { activate: vi.fn() },
        featureViewBaseline: { replaceForOwners: vi.fn() },
        requestSurfaceChange,
        createNarrationAudioElement: () => media.audio,
      });
      const controls = composition.presentationControls;
      if (!controls) throw new Error("Expected presentation controls.");

      await vi.waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      media.confirmMetadata(2);
      await flushMicrotasks();
      const playPromise = controls.play();
      await vi.waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      media.confirmPlay();
      const playResult = await playPromise;
      expect(playResult.isOk()).toBe(true);
      expect(requestSurfaceChange).not.toHaveBeenCalled();

      media.advanceToSeconds(0.35);
      tickFrame(350);
      await flushMicrotasks();
      expect(requestSurfaceChange).not.toHaveBeenCalled();

      media.advanceToSeconds(0.4);
      tickFrame(400);
      await flushMicrotasks();

      expect(requestSurfaceChange).toHaveBeenCalledOnce();
      expect(requestSurfaceChange).toHaveBeenCalledWith(SURFACE_TWO);
      expect(controls.getSnapshot().phase).toBe("stopped");
      expect(media.pause).toHaveBeenCalled();

      composition.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function compileNavigationTimeline(
  actions: PresentationConfigurationV1["surfaces"][number]["actions"],
  narration?: PresentationConfigurationV1["surfaces"][number]["narration"],
): CompiledSurfacePresentationTimeline {
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: SURFACE_ONE,
        durationMs: 1_000,
        ...(narration ? { narration } : {}),
        layerTracks: [],
        actions,
      },
      {
        surfaceId: SURFACE_TWO,
        durationMs: 1_000,
        layerTracks: [],
        actions: [],
      },
      {
        surfaceId: SURFACE_THREE,
        durationMs: 1_000,
        layerTracks: [],
        actions: [],
      },
    ],
  };
  const compiled = compilePresentation({
    configuration,
    courseStructure: createCourseStructure(),
    semanticSnapshot: createSemanticSnapshot(),
    controlCapabilities: createControlCapabilities(),
  });
  if (compiled.isErr()) {
    throw new Error(`Expected Presentation to compile: ${JSON.stringify(compiled.error)}`);
  }
  const timeline = compiled.value.program?.surfaceById.get(SURFACE_ONE);
  if (!timeline) throw new Error("Expected compiled timeline for SURFACE_ONE.");
  return timeline;
}

function createCourseStructure(): ProjectedSlideshowCourseStructure {
  const surfaces = [SURFACE_ONE, SURFACE_TWO, SURFACE_THREE].map((id, index) => ({
    id,
    index,
    courseSectionId: COURSE_SECTION_ID,
    courseSectionSurfaceIndex: index,
  }));
  return {
    kind: "slideshow",
    mode: "slideshow",
    surfaces,
    surfaceIds: surfaces.map(({ id }) => id),
    surfaceById: Object.fromEntries(surfaces.map((surface) => [surface.id, surface])),
    courseSections: [
      {
        id: COURSE_SECTION_ID,
        title: "Section 1",
        index: 0,
        surfaceIds: surfaces.map(({ id }) => id),
        firstSurfaceId: SURFACE_ONE,
      },
    ],
    courseSectionById: {
      [COURSE_SECTION_ID]: {
        id: COURSE_SECTION_ID,
        title: "Section 1",
        index: 0,
        surfaceIds: surfaces.map(({ id }) => id),
        firstSurfaceId: SURFACE_ONE,
      },
    },
  };
}

function createSemanticSnapshot(): DocumentTreeSnapshot {
  const targetItem: DocumentTreeItem = {
    id: TARGET_ID,
    kind: "exposed-child",
    nodeType: "exposed-child",
    definitionId: "owner-block",
    label: "Target tab",
    summary: null,
    presentation: {
      actionIds: ["reveal", "hide", "emphasize"],
      reconstructableCommandTypes: ["select-tab"],
      disabledReason: null,
    },
    children: [],
  };
  const ownerItem: DocumentTreeItem = {
    id: OWNER_ID,
    kind: "block",
    nodeType: "block",
    definitionId: "owner-block",
    label: "Owner block",
    summary: null,
    presentation: {
      actionIds: [],
      disabledReason: null,
    },
    children: [targetItem],
  };
  const surfaceItem = (id: SurfaceId, children: readonly DocumentTreeItem[]): DocumentTreeItem => ({
    id,
    kind: "surface",
    nodeType: "surface",
    definitionId: "surface",
    label: id,
    summary: null,
    presentation: {
      actionIds: [],
      disabledReason: null,
    },
    children,
  });
  const s1 = surfaceItem(SURFACE_ONE, [ownerItem]);
  const s2 = surfaceItem(SURFACE_TWO, []);
  const s3 = surfaceItem(SURFACE_THREE, []);
  const items = [s1, ownerItem, targetItem, s2, s3];
  const makeLocation = (
    id: SurfaceId,
    surfaceId: SurfaceId,
    activationPath: readonly {
      ownerId: typeof OWNER_ID;
      childId: typeof TARGET_ID;
      ownerKind: "block";
    }[],
  ) => ({
    id,
    nodeType: "fixture",
    from: 0,
    to: 1,
    selectionTarget: { kind: "node" as const, pos: 0 },
    surfaceId,
    authoringAnchorId: null,
    activationPath,
  });
  return {
    revision: 1,
    mode: "slideshow",
    roots: [s1, s2, s3],
    itemById: new Map(items.map((item) => [item.id, item])),
    parentById: new Map([
      [s1.id, null],
      [s2.id, null],
      [s3.id, null],
      [ownerItem.id, s1.id],
      [targetItem.id, ownerItem.id],
    ]),
    locationById: new Map([
      [s1.id, makeLocation(s1.id, SURFACE_ONE, [])],
      [s2.id, makeLocation(s2.id, SURFACE_TWO, [])],
      [s3.id, makeLocation(s3.id, SURFACE_THREE, [])],
      [ownerItem.id, makeLocation(ownerItem.id, SURFACE_ONE, [])],
      [
        targetItem.id,
        makeLocation(targetItem.id, SURFACE_ONE, [
          { ownerId: OWNER_ID, childId: TARGET_ID, ownerKind: "block" },
        ]),
      ],
    ]),
    diagnostics: [],
  };
}

function createControlCapabilities(): ControlCapabilityCatalogue {
  return {
    resolve(targetId) {
      if (targetId !== TARGET_ID) {
        return Result.err({ reason: "target-not-public" as const, targetId });
      }
      return Result.ok({
        targetId,
        ownerId: OWNER_ID,
        capabilities: {
          events: [{ type: "selected", label: "Selected" }],
          states: [{ key: "complete", label: "Complete", valueType: { kind: "boolean" as const } }],
          commands: [{ type: "select-tab", label: "Select tab" }],
        },
      });
    },
    resolveCommand(targetId, type) {
      const target = this.resolve(targetId);
      if (target.isErr()) return target;
      const command = target.value.capabilities.commands?.find(
        (candidate) => candidate.type === type,
      );
      return command
        ? Result.ok({ targetId, ownerId: OWNER_ID, command })
        : Result.err({ reason: "command-not-declared" as const, targetId, type });
    },
    requireOwnerControlDefinition() {
      throw new Error("not used by navigation cue tests");
    },
    requireOwnedTargetCapabilities() {
      throw new Error("not used by navigation cue tests");
    },
  };
}

function createNarrationAudioHarness() {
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
        queueMicrotask(() => audio.dispatchEvent(new Event("seeked")));
      },
    },
    duration: { configurable: true, get: () => native.duration },
    ended: { configurable: true, get: () => native.ended },
    error: { configurable: true, get: () => native.error },
    paused: { configurable: true, get: () => native.paused },
  });
  Object.defineProperty(audio, "load", { configurable: true, value: vi.fn() });
  let resolvePlay: (() => void) | null = null;
  const play = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        native.paused = false;
        native.ended = false;
        resolvePlay = resolve;
        audio.dispatchEvent(new Event("play"));
      }),
  );
  Object.defineProperty(audio, "play", { configurable: true, value: play });
  const pause = vi.fn(() => {
    native.paused = true;
    audio.dispatchEvent(new Event("pause"));
  });
  Object.defineProperty(audio, "pause", { configurable: true, value: pause });

  return {
    audio,
    pause,
    play,
    confirmMetadata(durationSeconds: number) {
      native.duration = durationSeconds;
      audio.dispatchEvent(new Event("loadedmetadata"));
    },
    confirmPlay() {
      const resolve = resolvePlay;
      if (!resolve) throw new Error("Expected pending narration play.");
      resolvePlay = null;
      audio.dispatchEvent(new Event("playing"));
      resolve();
    },
    advanceToSeconds(seconds: number) {
      native.currentTime = seconds;
      audio.dispatchEvent(new Event("timeupdate"));
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}
