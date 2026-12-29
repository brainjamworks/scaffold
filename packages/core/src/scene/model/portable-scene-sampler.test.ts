import { describe, expect, it } from "vite-plus/test";

import {
  createPresentationPlaybackPosition,
  type PresentationPlaybackPosition,
} from "@/presentation/model";

import {
  compilePortableScene,
  createInitialPortableSceneState,
  dispatchPortableSceneEvent,
  evaluateMotionEasing,
  projectPortableSceneAt,
  samplePortableSceneMotion,
} from "./index";
import {
  createRichPortableSceneFixture,
  dataId,
  SCENE_IDS,
} from "./__tests__/portable-scene-fixtures";

function mustCompile(scene: ReturnType<typeof createRichPortableSceneFixture>) {
  const result = compilePortableScene(scene);
  if (result.isErr()) {
    throw new Error(`Unexpected compilation failure: ${JSON.stringify(result.error)}`);
  }
  expect(result.value.diagnostics).toEqual([]);
  return result.value.program;
}

describe("portable-scene-sampler", () => {
  it("composes simultaneous scale, position, and opacity locally and across group ancestors", () => {
    const program = mustCompile(
      createRichPortableSceneFixture({
        motionTracks: [
          {
            id: SCENE_IDS.trkPos,
            targetObjectId: SCENE_IDS.objCard,
            property: "position",
            keyframes: [
              { atMs: 0, value: { x: 0, y: 0 }, easing: "linear" },
              { atMs: 1000, value: { x: 100, y: -40 } },
            ],
          },
          {
            id: SCENE_IDS.trkScale,
            targetObjectId: SCENE_IDS.objCard,
            property: "scale",
            keyframes: [
              { atMs: 0, value: 0.5, easing: "ease-in" },
              { atMs: 1000, value: 1.5 },
            ],
          },
          {
            id: SCENE_IDS.trkOpacity,
            targetObjectId: SCENE_IDS.objCard,
            property: "opacity",
            keyframes: [
              { atMs: 0, value: 0, easing: "ease-out" },
              { atMs: 1000, value: 1 },
            ],
          },
          {
            id: SCENE_IDS.trkGroupPos,
            targetObjectId: SCENE_IDS.objGroup,
            property: "position",
            keyframes: [
              { atMs: 0, value: { x: 20, y: 10 }, easing: "linear" },
              { atMs: 1000, value: { x: 20, y: 10 } },
            ],
          },
          {
            id: SCENE_IDS.trkGroupScale,
            targetObjectId: SCENE_IDS.objGroup,
            property: "scale",
            keyframes: [{ atMs: 0, value: 2 }],
          },
          {
            id: SCENE_IDS.trkGroupOpacity,
            targetObjectId: SCENE_IDS.objGroup,
            property: "opacity",
            keyframes: [{ atMs: 0, value: 0.5 }],
          },
        ],
      }),
    );

    const mid = samplePortableSceneMotion(
      program,
      createPresentationPlaybackPosition(500, "after-actions"),
    );

    const cardLocal = requireFixture(mid.localTransformByObjectId.get(SCENE_IDS.objCard));
    expect(cardLocal.position).toEqual({ x: 50, y: -20 });
    expect(cardLocal.scale).toBeCloseTo(0.5 + evaluateMotionEasing("ease-in", 0.5), 10);
    expect(cardLocal.opacity).toBeCloseTo(evaluateMotionEasing("ease-out", 0.5), 10);

    const cardComposed = requireFixture(mid.composedTransformByObjectId.get(SCENE_IDS.objCard));
    expect(cardComposed.position).toEqual({ x: 20 + 50 * 2, y: 10 + -20 * 2 });
    expect(cardComposed.scale).toBeCloseTo(2 * cardLocal.scale, 10);
    expect(cardComposed.opacity).toBeCloseTo(0.5 * cardLocal.opacity, 10);

    // Reduced-motion mode snaps deterministically to the segment target
    const reducedMid = samplePortableSceneMotion(
      program,
      createPresentationPlaybackPosition(500, "after-actions"),
      "reduced-motion",
    );
    expect(reducedMid.localTransformByObjectId.get(SCENE_IDS.objCard)).toEqual({
      position: { x: 100, y: -40 },
      scale: 1.5,
      opacity: 1,
    });
  });

  it("matches direct seek with sequential playback across cue boundaries, restart, and out-of-order events without repeating completion or side effects", () => {
    const secondOpacityTrackId = dataId("trkOpcCue201");
    const program = mustCompile(
      createRichPortableSceneFixture({
        motionTracks: [
          {
            id: SCENE_IDS.trkPos,
            targetObjectId: SCENE_IDS.objCard,
            property: "position",
            keyframes: [
              { atMs: 200, value: { x: 0, y: 0 }, easing: "linear" },
              { atMs: 600, value: { x: 80, y: 40 }, easing: "ease-in-out" },
              { atMs: 1000, value: { x: 120, y: 0 } },
            ],
          },
          {
            id: SCENE_IDS.trkScale,
            targetObjectId: SCENE_IDS.objCard,
            property: "scale",
            // Instant cue step at 500ms
            keyframes: [{ atMs: 500, value: 1.25 }],
          },
          {
            id: SCENE_IDS.trkOpacity,
            targetObjectId: SCENE_IDS.objCard,
            property: "opacity",
            keyframes: [
              { atMs: 200, value: 0.2, easing: "linear" },
              { atMs: 500, value: 0.8 },
            ],
          },
          {
            id: secondOpacityTrackId,
            targetObjectId: SCENE_IDS.objCard,
            property: "opacity",
            keyframes: [
              { atMs: 800, value: 0.4, easing: "linear" },
              { atMs: 1200, value: 1 },
            ],
          },
        ],
      }),
    );

    const cueCheckpoints: readonly PresentationPlaybackPosition[] = [
      createPresentationPlaybackPosition(0, "before-actions"),
      createPresentationPlaybackPosition(0, "after-actions"),
      createPresentationPlaybackPosition(200, "before-actions"),
      createPresentationPlaybackPosition(200, "after-actions"),
      createPresentationPlaybackPosition(350, "after-actions"),
      createPresentationPlaybackPosition(500, "before-actions"),
      createPresentationPlaybackPosition(500, "after-actions"),
      createPresentationPlaybackPosition(600, "before-actions"),
      createPresentationPlaybackPosition(600, "after-actions"),
      createPresentationPlaybackPosition(800, "before-actions"),
      createPresentationPlaybackPosition(800, "after-actions"),
      createPresentationPlaybackPosition(1000, "after-actions"),
      createPresentationPlaybackPosition(1200, "after-actions"),
      createPresentationPlaybackPosition(1500, "after-actions"),
    ];

    // Step 1: Out-of-order learner events interleaved with seeks
    let state = createInitialPortableSceneState(program);
    let completionEventCount = 0;
    const emittedAnnouncements: string[] = [];

    const recordTurn = (event: {
      kind: "activate" | "inspect" | "focus";
      sourceObjectId: typeof SCENE_IDS.objHotspotA;
    }) => {
      const turn = dispatchPortableSceneEvent(program, state, event);
      state = turn.state;
      if (turn.report.completionChanged) completionEventCount += 1;
      for (const item of turn.report.announcements) {
        emittedAnnouncements.push(`${item.source}:${item.message}`);
      }
    };

    // Out-of-order: activate B before A (does not match A-guarded trigger)
    recordTurn({ kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB });
    expect(state.completed).toBe(false);
    expect(completionEventCount).toBe(0);

    // Seek forward before activating A -> pure read, no side effects
    const midSeekBeforeA = projectPortableSceneAt(
      program,
      state,
      requireFixture(cueCheckpoints[6]),
    );
    expect(midSeekBeforeA.completed).toBe(false);
    expect(midSeekBeforeA.objectsById.get(SCENE_IDS.objCard)?.effectiveVisibility).toBe("hidden");

    // Activate A, seek backward, then activate B -> completion fires ONCE
    recordTurn({ kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA });
    const backSeekAfterA = projectPortableSceneAt(
      program,
      state,
      requireFixture(cueCheckpoints[0]),
    );
    expect(backSeekAfterA.objectsById.get(SCENE_IDS.objCard)?.effectiveVisibility).toBe("visible");
    recordTurn({ kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB });

    expect(state.completed).toBe(true);
    expect(completionEventCount).toBe(1);
    expect(emittedAnnouncements).toEqual([
      "trigger:Node A inspected.",
      "trigger:Node B inspected.",
      "completion:All circuit nodes explored.",
    ]);

    const frozenStateSnapshot = JSON.stringify(state);

    // Step 2: Sequential playback across every cue boundary
    const playbackSnapshots = cueCheckpoints.map((pos) =>
      projectPortableSceneAt(program, state, pos),
    );

    // Verify exact cue boundary transitions: scale steps at 500ms after-actions, opacity steps at 800ms after-actions
    expect(
      requireFixture(playbackSnapshots[5]).objectsById.get(SCENE_IDS.objCard)?.localTransform.scale,
    ).toBe(1);
    expect(
      requireFixture(playbackSnapshots[6]).objectsById.get(SCENE_IDS.objCard)?.localTransform.scale,
    ).toBe(1.25);
    expect(
      requireFixture(playbackSnapshots[9]).objectsById.get(SCENE_IDS.objCard)?.localTransform
        .opacity,
    ).toBe(0.8);
    expect(
      requireFixture(playbackSnapshots[10]).objectsById.get(SCENE_IDS.objCard)?.localTransform
        .opacity,
    ).toBe(0.4);

    // Step 3: Direct random-order seeks + backward seeks + restart to 0 + replay
    const directSeekOrder = [12, 5, 10, 0, 13, 6, 2, 3, 9, 1, 7, 4, 8, 11];
    for (const index of directSeekOrder) {
      const direct = projectPortableSceneAt(program, state, requireFixture(cueCheckpoints[index]));
      expect(direct).toEqual(playbackSnapshots[index]);
    }

    // Restart playback from t=0 and replay through every checkpoint
    const afterRestart = cueCheckpoints.map((pos) => projectPortableSceneAt(program, state, pos));
    expect(afterRestart).toEqual(playbackSnapshots);

    // Seeking and restarting NEVER mutated durable learner state or repeated side effects
    expect(JSON.stringify(state)).toBe(frozenStateSnapshot);
    expect(completionEventCount).toBe(1);
    expect(emittedAnnouncements).toHaveLength(3);
  });

  it("propagates hidden parent group visibility into descendant effectiveVisibility", () => {
    const base = createRichPortableSceneFixture();
    const withHiddenGroup = {
      ...base,
      objects: base.objects.map((obj) =>
        obj.id === SCENE_IDS.objGroup ? { ...obj, initialVisibility: "hidden" as const } : obj,
      ),
    };
    const program = mustCompile(withHiddenGroup);
    let state = createInitialPortableSceneState(program);
    // Activate A makes objCard own visibility "visible", but parent objGroup is still "hidden"
    state = dispatchPortableSceneEvent(program, state, {
      kind: "activate",
      sourceObjectId: SCENE_IDS.objHotspotA,
    }).state;

    const snapshot = projectPortableSceneAt(
      program,
      state,
      createPresentationPlaybackPosition(0, "after-actions"),
    );
    expect(snapshot.objectsById.get(SCENE_IDS.objCard)?.visibility).toBe("visible");
    expect(snapshot.objectsById.get(SCENE_IDS.objCard)?.effectiveVisibility).toBe("hidden");
  });

  it("throws observable invariant errors on invalid time or mismatched learner state", () => {
    const program = mustCompile(createRichPortableSceneFixture());
    const state = createInitialPortableSceneState(program);

    expect(() => samplePortableSceneMotion(program, { timeMs: -1, side: "after-actions" })).toThrow(
      /non-negative safe integer/i,
    );

    expect(() =>
      projectPortableSceneAt(
        program,
        { ...state, sceneId: dataId("scnOther0001") },
        createPresentationPlaybackPosition(0, "after-actions"),
      ),
    ).toThrow(/does not match compiled scene/i);
  });
});

function requireFixture<Value>(value: Value | null | undefined): Value {
  if (value === undefined || value === null) throw new Error("Expected fixture value.");
  return value;
}
