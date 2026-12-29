import { describe, expect, it } from "vite-plus/test";

import { compilePortableScene, createPortableSceneEventKey } from "./index";
import {
  createRichPortableSceneFixture,
  dataId,
  SCENE_IDS,
} from "./__tests__/portable-scene-fixtures";

describe("compilePortableScene", () => {
  it("compiles a valid PortableSceneV1 without motionTracks into immutable objects and event transitions", () => {
    const input = createRichPortableSceneFixture();
    const compiled = compilePortableScene(input);

    expect(compiled.isOk()).toBe(true);
    if (compiled.isErr()) throw new Error("Expected valid compilation");

    const { program, diagnostics } = compiled.value;
    expect(diagnostics).toEqual([]);
    expect(program.sceneId).toBe(SCENE_IDS.scene);
    expect(program.durationMs).toBe(0);
    expect(program.objectTracks).toEqual([]);
    expect(program.cueTimesMs).toEqual([]);

    const card = program.objectById.get(SCENE_IDS.objCard);
    expect(card?.parentGroupId).toBe(SCENE_IDS.objGroup);
    expect(card?.initialVisibility).toBe("hidden");

    const group = program.objectById.get(SCENE_IDS.objGroup);
    expect(group?.childIds).toEqual([SCENE_IDS.objPath, SCENE_IDS.objCard]);

    const activateA = program.transitionsByEvent.get(
      createPortableSceneEventKey(SCENE_IDS.objHotspotA, "activate"),
    );
    expect(activateA).toHaveLength(1);
    expect(activateA?.[0]?.id).toBe(SCENE_IDS.trgActivateA);

    // Deep immutability: mutating original input does not mutate compiled program
    expect(Object.isFrozen(program)).toBe(true);
    expect(Object.isFrozen(program.objects)).toBe(true);
    expect(Object.isFrozen(program.sourceScene.stage)).toBe(true);
    input.stage.width = 42;
    expect(program.stage.width).toBe(1000);
  });

  it("compiles simultaneous position, scale, and opacity tracks on one object with zero conflicts", () => {
    const scene = createRichPortableSceneFixture({
      motionTracks: [
        {
          id: SCENE_IDS.trkPos,
          targetObjectId: SCENE_IDS.objCard,
          property: "position",
          keyframes: [
            { atMs: 1000, value: { x: 80, y: -20 } },
            { atMs: 200, value: { x: 0, y: 0 }, easing: "ease-out" },
          ],
        },
        {
          id: SCENE_IDS.trkScale,
          targetObjectId: SCENE_IDS.objCard,
          property: "scale",
          keyframes: [
            { atMs: 200, value: 0.8, easing: "linear" },
            { atMs: 1000, value: 1.2 },
          ],
        },
        {
          id: SCENE_IDS.trkOpacity,
          targetObjectId: SCENE_IDS.objCard,
          property: "opacity",
          keyframes: [
            { atMs: 200, value: 0, easing: "ease-in" },
            { atMs: 600, value: 0.5, easing: "ease-out" },
            { atMs: 1000, value: 1 },
          ],
        },
      ],
    });

    const compiled = compilePortableScene(scene);
    expect(compiled.isOk()).toBe(true);
    if (compiled.isErr()) throw new Error("Expected valid compilation");

    const { program, diagnostics } = compiled.value;
    expect(diagnostics).toEqual([]);
    expect(program.durationMs).toBe(1000);
    expect(program.cueTimesMs).toEqual([200, 600, 1000]);

    const cardTrack = program.objectTrackByObjectId.get(SCENE_IDS.objCard);
    expect(cardTrack).toBeDefined();
    expect(cardTrack?.position).toHaveLength(1);
    // Out-of-order keyframes are sorted deterministically by atMs
    expect(cardTrack?.position[0]?.keyframes.map((kf) => kf.atMs)).toEqual([200, 1000]);
    expect(cardTrack?.scale).toHaveLength(1);
    expect(cardTrack?.opacity).toHaveLength(1);
    expect(cardTrack?.cueTimesMs).toEqual([200, 600, 1000]);
  });

  it("diagnoses conflicting writes to a single property while preserving independent non-conflicting tracks", () => {
    const overlapTrackId = dataId("trkOpcOv0001");
    const boundaryTrackId = dataId("trkSclBnd001");
    const dupKfTrackId = dataId("trkDupKf0001");
    const disjointLaterTrackId = dataId("trkPosDisj01");

    const scene = createRichPortableSceneFixture({
      motionTracks: [
        // Non-conflicting sequential position tracks: [0..400] and [600..1000]
        {
          id: SCENE_IDS.trkPos,
          targetObjectId: SCENE_IDS.objCard,
          property: "position",
          keyframes: [
            { atMs: 0, value: { x: 0, y: 0 } },
            { atMs: 400, value: { x: 40, y: 0 } },
          ],
        },
        {
          id: disjointLaterTrackId,
          targetObjectId: SCENE_IDS.objCard,
          property: "position",
          keyframes: [
            { atMs: 600, value: { x: 40, y: 0 } },
            { atMs: 1000, value: { x: 100, y: 20 } },
          ],
        },
        // Overlapping opacity tracks: [0..600] and [300..900] -> conflict
        {
          id: SCENE_IDS.trkOpacity,
          targetObjectId: SCENE_IDS.objCard,
          property: "opacity",
          keyframes: [
            { atMs: 0, value: 0 },
            { atMs: 600, value: 1 },
          ],
        },
        {
          id: overlapTrackId,
          targetObjectId: SCENE_IDS.objCard,
          property: "opacity",
          keyframes: [
            { atMs: 300, value: 0.2 },
            { atMs: 900, value: 0.8 },
          ],
        },
        // Shared boundary instant scale tracks: [0..500] and [500..1000] -> conflict at 500ms
        {
          id: SCENE_IDS.trkScale,
          targetObjectId: SCENE_IDS.objCard,
          property: "scale",
          keyframes: [
            { atMs: 0, value: 1 },
            { atMs: 500, value: 1.5 },
          ],
        },
        {
          id: boundaryTrackId,
          targetObjectId: SCENE_IDS.objCard,
          property: "scale",
          keyframes: [
            { atMs: 500, value: 0.5 },
            { atMs: 1000, value: 1 },
          ],
        },
        // Duplicate keyframe timestamp within one track -> duplicate-keyframe-time
        {
          id: dupKfTrackId,
          targetObjectId: SCENE_IDS.objHotspotA,
          property: "opacity",
          keyframes: [
            { atMs: 250, value: 0.3 },
            { atMs: 250, value: 0.9 },
          ],
        },
      ],
    });

    const compiled = compilePortableScene(scene);
    expect(compiled.isOk()).toBe(true);
    if (compiled.isErr()) throw new Error("Expected compiled program with diagnostics");

    const { program, diagnostics } = compiled.value;
    expect(diagnostics).toContainEqual({
      reason: "conflicting-property-write",
      targetObjectId: SCENE_IDS.objCard,
      property: "opacity",
      earlierTrackId: SCENE_IDS.trkOpacity,
      laterTrackId: overlapTrackId,
      overlapStartMs: 300,
      overlapEndMs: 600,
    });
    expect(diagnostics).toContainEqual({
      reason: "conflicting-property-write",
      targetObjectId: SCENE_IDS.objCard,
      property: "scale",
      earlierTrackId: SCENE_IDS.trkScale,
      laterTrackId: boundaryTrackId,
      overlapStartMs: 500,
      overlapEndMs: 500,
    });
    expect(diagnostics).toContainEqual({
      reason: "duplicate-keyframe-time",
      trackId: dupKfTrackId,
      targetObjectId: SCENE_IDS.objHotspotA,
      property: "opacity",
      atMs: 250,
      keyframeIndexes: [0, 1],
    });

    // Independent valid tracks are preserved deterministically
    const cardTrack = program.objectTrackByObjectId.get(SCENE_IDS.objCard);
    expect(cardTrack?.position.map((track) => track.id)).toEqual([
      SCENE_IDS.trkPos,
      disjointLaterTrackId,
    ]);
    expect(cardTrack?.opacity.map((track) => track.id)).toEqual([SCENE_IDS.trkOpacity]);
    expect(cardTrack?.scale.map((track) => track.id)).toEqual([SCENE_IDS.trkScale]);
    expect(program.objectTrackByObjectId.get(SCENE_IDS.objHotspotA)).toBeUndefined();
  });

  it("retains an immutable snapshot of a malformed schema version", () => {
    const part = Symbol("unrecognized");
    const version = { parts: [part] };
    const result = compilePortableScene({
      ...createRichPortableSceneFixture(),
      schemaVersion: version,
    });
    if (result.isOk()) throw new Error("Expected contract validation to fail.");
    const failure = result.error.find((entry) => entry.reason === "contract-validation-failed");
    if (failure?.diagnostic.code !== "unsupported-schema-version") {
      throw new Error("Expected unsupported-schema-version diagnostic.");
    }

    const actual = failure.diagnostic.actualVersion;
    expect(actual).toEqual(version);
    expect(actual).not.toBe(version);
    expect(Object.isFrozen(actual)).toBe(true);
    expect(Object.isFrozen(failure.diagnostic.path)).toBe(true);
    version.parts.pop();
    expect(actual).toEqual({ parts: [part] });
  });

  it("delegates structural and reference validation to validatePortableScene without duplicating parsers", () => {
    const result = compilePortableScene({
      ...createRichPortableSceneFixture(),
      motionTracks: [
        {
          id: SCENE_IDS.trkPos,
          targetObjectId: dataId("objMissing01"),
          property: "position",
          keyframes: [{ atMs: 0, value: { x: 0, y: 0 } }],
        },
      ],
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("Expected validation failure");

    expect(result.error).toContainEqual({
      reason: "contract-validation-failed",
      diagnostic: {
        code: "orphan-target",
        path: ["motionTracks", 0, "targetObjectId"],
        targetKind: "object",
        targetId: "objMissing01",
        referencedBy: `motionTrack:${SCENE_IDS.trkPos}`,
      },
    });
  });
});
