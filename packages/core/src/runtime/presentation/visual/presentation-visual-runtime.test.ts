// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
} from "@scaffold/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { createSemanticActivationRegistry } from "@/document/semantic-target-interaction";
import type {
  CompiledOwnerLayerTrack,
  CompiledSurfacePresentationVisualProgram,
  PresentationMotionMode,
  PresentationVisualScene,
} from "@/presentation/model";
import {
  createPresentationLayerRuntime,
  PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE,
} from "@/runtime/presentation/presentation-layer-runtime";
import type { PresentationPlaybackSnapshot } from "@/runtime/presentation/presentation-playback-session";

import {
  createPresentationVisualStateRenderer,
  type PresentationVisualStateRenderer,
  type VisualSceneApplicationReport,
} from "./presentation-visual-state-renderer";
import { createPresentationVisualRuntime } from "./presentation-visual-runtime";
import { createVisualTargetResolver } from "./visual-target-resolver";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const TARGET_ID = EmbeddedNodeIdSchema.parse("target000001");

describe("createPresentationVisualRuntime", () => {
  it("projects the initial and every confirmed Session snapshot without invoking transport", () => {
    const source = createSnapshotSource(0);
    const applied: PresentationVisualScene[] = [];
    let motionMode: PresentationMotionMode = "normal";
    const renderer = rendererSpy(applied);

    const runtime = createPresentationVisualRuntime({
      visualProgram: revealProgram(),
      layerTracks: [],
      session: source.session,
      renderer,
      getMotionMode: () => motionMode,
    });

    expect(applied).toHaveLength(1);
    expect(applied[0]?.position.timeMs).toBe(0);
    expect(applied[0]?.targetStates.get(TARGET_ID)).toMatchObject({
      availability: "withheld",
      paint: { kind: "none" },
    });

    source.publish(750);
    expect(applied.at(-1)?.targetStates.get(TARGET_ID)).toMatchObject({
      availability: "available",
      paint: { kind: "transition", progress: 0.5 },
    });

    motionMode = "reduced-motion";
    source.publish(800);
    expect(applied.at(-1)?.targetStates.get(TARGET_ID)).toMatchObject({
      availability: "available",
      paint: { kind: "settled" },
    });
    expect(source.transportCalls).toEqual([]);

    runtime.dispose();
    runtime.dispose();
    expect(source.unsubscribe).toHaveBeenCalledOnce();
    expect(renderer.dispose).toHaveBeenCalledOnce();

    source.publish(900);
    expect(applied.at(-1)?.position.timeMs).toBe(800);
  });

  it("keeps invariant defects observable and tears down a failed initial application", () => {
    const source = createSnapshotSource(0, EmbeddedNodeIdSchema.parse("surface00002"));
    const renderer = rendererSpy([]);

    expect(() =>
      createPresentationVisualRuntime({
        visualProgram: revealProgram(),
        layerTracks: [],
        session: source.session,
        renderer,
        getMotionMode: () => "normal",
      }),
    ).toThrow(/Surface/);
    expect(renderer.dispose).toHaveBeenCalledOnce();
    expect(source.subscribe).not.toHaveBeenCalled();
  });

  it("retains independent target-resolution outcomes for the owning Slideshow runtime", () => {
    const source = createSnapshotSource(0);
    const unavailableTarget = Object.freeze({
      targetId: TARGET_ID,
      reason: "target-unmounted" as const,
    });
    const renderer = rendererSpy([], (scene) =>
      Object.freeze({
        surfaceId: scene.surfaceId,
        timeMs: scene.position.timeMs,
        unavailableTargets: Object.freeze([unavailableTarget]),
      }),
    );
    const runtime = createPresentationVisualRuntime({
      visualProgram: revealProgram(),
      layerTracks: [],
      session: source.session,
      renderer,
      getMotionMode: () => "normal",
    });

    expect(runtime.getLatestApplicationReport()).toEqual({
      surfaceId: SURFACE_ID,
      timeMs: 0,
      unavailableTargets: [unavailableTarget],
    });
    source.publish(750);
    expect(runtime.getLatestApplicationReport()).toMatchObject({
      timeMs: 750,
      unavailableTargets: [unavailableTarget],
    });
    runtime.dispose();
  });

  it("clears editor-scoped Layer selection on disposal, restores initial selection on revisit and ignores stale disposal", () => {
    const ownerId = EmbeddedNodeIdSchema.parse("region000001");
    const layerAId = EmbeddedNodeIdSchema.parse("layer0000001");
    const layerBId = EmbeddedNodeIdSchema.parse("layer0000002");
    const layerTracks: readonly CompiledOwnerLayerTrack[] = Object.freeze([
      Object.freeze({
        ownerId,
        initialLayerId: layerAId,
        switches: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("switch000001"),
            atMs: 500,
            layerId: layerBId,
          }),
        ]),
      }),
    ]);
    const registry = createSemanticActivationRegistry();
    const layerRuntime = createPresentationLayerRuntime({
      activationRegistry: registry,
      getSemantics: () =>
        Object.freeze({
          revision: 0,
          mode: "slideshow" as const,
          roots: Object.freeze([]),
          itemById: new Map(),
          parentById: new Map(),
          locationById: new Map(),
          diagnostics: Object.freeze([]),
        }),
      getInitialLayerId: () => layerAId,
    });
    const mountSurfaceDom = (activeLayerId: EmbeddedNodeId) => {
      const root = document.createElement("section");
      const layerA = document.createElement("div");
      layerA.dataset["node"] = "layer";
      layerA.dataset["layerId"] = layerAId;
      layerA.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, ownerId);
      const layerB = document.createElement("div");
      layerB.dataset["node"] = "layer";
      layerB.dataset["layerId"] = layerBId;
      layerB.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, ownerId);
      for (const [el, id] of [
        [layerA, layerAId],
        [layerB, layerBId],
      ] as const) {
        const active = id === activeLayerId;
        el.toggleAttribute("data-layer-active", active);
        el.dataset["layerState"] = active ? "active" : "inactive";
        el.hidden = !active;
        el.toggleAttribute("inert", !active);
        if (!active) el.setAttribute("aria-hidden", "true");
      }
      root.append(layerA, layerB);
      document.body.append(root);
      return { root, layerA, layerB };
    };
    const noopDriver = { create: () => ({ seek: vi.fn(), cancel: vi.fn() }) };

    const firstDom = mountSurfaceDom(layerAId);
    const firstSource = createSnapshotSource(0);
    const firstVisual = createPresentationVisualRuntime({
      visualProgram: revealProgram(),
      layerTracks,
      session: firstSource.session,
      renderer: createPresentationVisualStateRenderer({
        resolver: createVisualTargetResolver(firstDom.root),
        driver: noopDriver,
        layerApplication: layerRuntime.createApplicationPort(firstDom.root),
      }),
      getMotionMode: () => "normal",
    });
    firstSource.publish(700);
    expect(layerRuntime.getSelectedLayerId(SURFACE_ID, ownerId)).toBe(layerBId);
    expect(firstDom.layerA.dataset["layerState"]).toBe("inactive");
    expect(firstDom.layerB.dataset["layerState"]).toBe("active");

    // Per-Surface visual disposal clears the editor-scoped selection and restores initial DOM.
    firstVisual.dispose();
    expect(layerRuntime.getSelectedLayerId(SURFACE_ID, ownerId)).toBeUndefined();
    expect(firstDom.layerA.dataset["layerState"]).toBe("active");
    expect(firstDom.layerB.dataset["layerState"]).toBe("inactive");

    // Revisit on a remounted root restores initial selection at t=0.
    const secondDom = mountSurfaceDom(layerBId);
    const secondSource = createSnapshotSource(0);
    const secondVisual = createPresentationVisualRuntime({
      visualProgram: revealProgram(),
      layerTracks,
      session: secondSource.session,
      renderer: createPresentationVisualStateRenderer({
        resolver: createVisualTargetResolver(secondDom.root),
        driver: noopDriver,
        layerApplication: layerRuntime.createApplicationPort(secondDom.root),
      }),
      getMotionMode: () => "normal",
    });
    expect(layerRuntime.getSelectedLayerId(SURFACE_ID, ownerId)).toBe(layerAId);
    expect(secondDom.layerA.dataset["layerState"]).toBe("active");
    expect(secondDom.layerB.dataset["layerState"]).toBe("inactive");

    // Overlapping third mount takes ownership; stale secondVisual disposal cannot clear it.
    const thirdDom = mountSurfaceDom(layerBId);
    const thirdSource = createSnapshotSource(0);
    const thirdVisual = createPresentationVisualRuntime({
      visualProgram: revealProgram(),
      layerTracks,
      session: thirdSource.session,
      renderer: createPresentationVisualStateRenderer({
        resolver: createVisualTargetResolver(thirdDom.root),
        driver: noopDriver,
        layerApplication: layerRuntime.createApplicationPort(thirdDom.root),
      }),
      getMotionMode: () => "normal",
    });
    expect(thirdDom.layerA.dataset["layerState"]).toBe("active");
    expect(thirdDom.layerB.dataset["layerState"]).toBe("inactive");

    secondVisual.dispose();
    expect(layerRuntime.getSelectedLayerId(SURFACE_ID, ownerId)).toBe(layerAId);
    expect(thirdDom.layerA.dataset["layerState"]).toBe("active");
    expect(thirdDom.layerB.dataset["layerState"]).toBe("inactive");

    thirdVisual.dispose();
    expect(layerRuntime.getSelectedLayerId(SURFACE_ID, ownerId)).toBeUndefined();
    firstDom.root.remove();
    secondDom.root.remove();
    thirdDom.root.remove();
    layerRuntime.dispose();
    registry.dispose();
  });
});

function createSnapshotSource(timeMs: number, surfaceId = SURFACE_ID) {
  let snapshot = presentationSnapshot(timeMs, surfaceId);
  const listeners = new Set<() => void>();
  const unsubscribe = vi.fn();
  const subscribe = vi.fn((listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      unsubscribe();
    };
  });
  const transportCalls: string[] = [];
  const session = {
    getSnapshot: () => snapshot,
    subscribe,
    play: () => transportCalls.push("play"),
    pause: () => transportCalls.push("pause"),
    seek: () => transportCalls.push("seek"),
    restart: () => transportCalls.push("restart"),
    stop: () => transportCalls.push("stop"),
  };
  return {
    session,
    subscribe,
    unsubscribe,
    transportCalls,
    publish(nextTimeMs: number) {
      snapshot = presentationSnapshot(nextTimeMs, surfaceId);
      for (const listener of [...listeners]) listener();
    },
  };
}

function rendererSpy(
  applied: PresentationVisualScene[],
  report: (scene: PresentationVisualScene) => VisualSceneApplicationReport = (scene) =>
    Object.freeze({
      surfaceId: scene.surfaceId,
      timeMs: scene.position.timeMs,
      unavailableTargets: Object.freeze([]),
    }),
) {
  return {
    apply: vi.fn((scene: PresentationVisualScene): VisualSceneApplicationReport => {
      applied.push(scene);
      return report(scene);
    }),
    clear: vi.fn(),
    dispose: vi.fn(),
  } satisfies PresentationVisualStateRenderer;
}

function presentationSnapshot(
  currentTimeMs: number,
  surfaceId: EmbeddedNodeId,
): PresentationPlaybackSnapshot {
  return Object.freeze({
    phase: "paused",
    advancement: "suspended",
    runNumber: 1,
    surfaceId,
    position: Object.freeze({ timeMs: currentTimeMs, side: "after-actions" }),
    durationMs: 1_000,
    outstandingLearnerWait: null,
  });
}

function revealProgram(): CompiledSurfacePresentationVisualProgram {
  return Object.freeze({
    surfaceId: SURFACE_ID,
    durationMs: 1_000,
    targetById: new Map([
      [TARGET_ID, Object.freeze({ targetId: TARGET_ID, initialVisibility: "withheld" as const })],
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
  });
}
