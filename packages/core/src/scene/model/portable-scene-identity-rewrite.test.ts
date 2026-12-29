import { validatePortableScene } from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createPresentationPlaybackPosition } from "@/presentation/model";

import {
  collectPortableSceneIds,
  compilePortableScene,
  createInitialPortableSceneState,
  dispatchPortableSceneEvents,
  projectPortableSceneAt,
  rewritePortableSceneIdentity,
} from "./index";
import {
  createRichPortableSceneFixture,
  dataId,
  SCENE_IDS,
} from "./__tests__/portable-scene-fixtures";

describe("rewritePortableSceneIdentity", () => {
  it("rewrites every declared ID and reference so two copied scenes share no mutable IDs", () => {
    const original = createRichPortableSceneFixture({
      motionTracks: [
        {
          id: SCENE_IDS.trkPos,
          targetObjectId: SCENE_IDS.objCard,
          property: "position",
          keyframes: [
            { atMs: 0, value: { x: 0, y: 0 }, easing: "linear" },
            { atMs: 500, value: { x: 50, y: 25 } },
          ],
        },
        {
          id: SCENE_IDS.trkScale,
          targetObjectId: SCENE_IDS.objCard,
          property: "scale",
          keyframes: [{ atMs: 500, value: 1.2 }],
        },
        {
          id: SCENE_IDS.trkOpacity,
          targetObjectId: SCENE_IDS.objCard,
          property: "opacity",
          keyframes: [
            { atMs: 0, value: 0.2 },
            { atMs: 500, value: 1 },
          ],
        },
      ],
      completion: {
        rule: {
          kind: "at-least-count",
          count: 2,
          rules: [
            { kind: "state-equals", variableId: SCENE_IDS.varStepA, value: true },
            {
              kind: "any-of",
              rules: [
                { kind: "state-at-least", variableId: SCENE_IDS.varCounter, value: 2 },
                { kind: "object-visible", targetObjectId: SCENE_IDS.objCard },
              ],
            },
            { kind: "none" },
          ],
        },
        announcement: "Scene completed.",
      },
    });

    const originalSnapshot = JSON.stringify(original);
    const originalIds = collectPortableSceneIds(original);

    const copy1 = rewritePortableSceneIdentity(original);
    const copy2 = rewritePortableSceneIdentity(original);

    // Pure: original scene is completely untouched
    expect(JSON.stringify(original)).toBe(originalSnapshot);

    // Both copies are valid PortableSceneV1 documents
    expect(validatePortableScene(copy1.scene).ok).toBe(true);
    expect(validatePortableScene(copy2.scene).ok).toBe(true);

    const copy1Ids = collectPortableSceneIds(copy1.scene);
    const copy2Ids = collectPortableSceneIds(copy2.scene);

    // Zero overlap between original and copy1, original and copy2, and copy1 and copy2
    for (const id of copy1Ids.allIds) {
      expect(originalIds.allIds.has(id)).toBe(false);
      expect(copy2Ids.allIds.has(id)).toBe(false);
    }
    for (const id of copy2Ids.allIds) {
      expect(originalIds.allIds.has(id)).toBe(false);
    }

    // Verify all reference classes were rewritten using the returned maps
    const mappedGroup = requireFixture(copy1.scene.objects.find((obj) => obj.kind === "group"));
    expect(mappedGroup.kind === "group" && mappedGroup.childIds).toEqual([
      copy1.dataIdMap.get(SCENE_IDS.objPath),
      copy1.dataIdMap.get(SCENE_IDS.objCard),
    ]);

    const mappedImage = requireFixture(
      copy1.scene.objects.find((obj) => obj.kind === "media" && obj.mediaType === "image"),
    );
    expect(
      mappedImage.kind === "media" &&
        mappedImage.mediaType === "image" &&
        mappedImage.longDescriptionContentNodeId,
    ).toBe(copy1.nodeIdMap.get(SCENE_IDS.contentDescNode));
    // External managed media asset reference stays intact so copied scene still displays the asset
    expect(mappedImage.kind === "media" && mappedImage.source).toEqual({
      mode: "managed",
      mediaId: "media-circuit-diagram-1",
    });

    const mappedAudio = requireFixture(
      copy1.scene.objects.find((obj) => obj.kind === "media" && obj.mediaType === "audio"),
    );
    expect(
      mappedAudio.kind === "media" &&
        mappedAudio.mediaType === "audio" &&
        mappedAudio.transcriptContentNodeId,
    ).toBe(copy1.nodeIdMap.get(SCENE_IDS.contentAudioNode));

    const mappedCard = requireFixture(copy1.scene.objects.find((obj) => obj.kind === "content"));
    expect(mappedCard.kind === "content" && mappedCard.contentNodeId).toBe(
      copy1.nodeIdMap.get(SCENE_IDS.contentCardNode),
    );

    expect(copy1.scene.motionTracks?.map((track) => track.targetObjectId)).toEqual([
      copy1.dataIdMap.get(SCENE_IDS.objCard),
      copy1.dataIdMap.get(SCENE_IDS.objCard),
      copy1.dataIdMap.get(SCENE_IDS.objCard),
    ]);

    // Verify behavioral equivalence on compiled copy1
    const compiledOriginal = compilePortableScene(original);
    const compiledCopy1 = compilePortableScene(copy1.scene);
    expect(compiledOriginal.isOk() && compiledCopy1.isOk()).toBe(true);
    if (compiledOriginal.isErr() || compiledCopy1.isErr()) {
      throw new Error("Expected both scenes to compile cleanly");
    }

    const origEvents = dispatchPortableSceneEvents(
      compiledOriginal.value.program,
      createInitialPortableSceneState(compiledOriginal.value.program),
      [
        { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
        { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB },
      ],
    );
    const copyEvents = dispatchPortableSceneEvents(
      compiledCopy1.value.program,
      createInitialPortableSceneState(compiledCopy1.value.program),
      [
        {
          kind: "activate",
          sourceObjectId: requireFixture(copy1.dataIdMap.get(SCENE_IDS.objHotspotA)),
        },
        {
          kind: "activate",
          sourceObjectId: requireFixture(copy1.dataIdMap.get(SCENE_IDS.objHotspotB)),
        },
      ],
    );

    expect(copyEvents.state.completed).toBe(origEvents.state.completed);
    expect(copyEvents.state.sceneId).not.toBe(origEvents.state.sceneId);
    expect(
      projectPortableSceneAt(
        compiledCopy1.value.program,
        copyEvents.state,
        createPresentationPlaybackPosition(250, "after-actions"),
      ).objectsById.get(requireFixture(copy1.dataIdMap.get(SCENE_IDS.objCard)))?.localTransform,
    ).toEqual(
      projectPortableSceneAt(
        compiledOriginal.value.program,
        origEvents.state,
        createPresentationPlaybackPosition(250, "after-actions"),
      ).objectsById.get(SCENE_IDS.objCard)?.localTransform,
    );
  });

  it("throws observable invariant errors when custom generators collide or input scene is invalid", () => {
    const original = createRichPortableSceneFixture();

    expect(() =>
      rewritePortableSceneIdentity(original, {
        createDataId: () => SCENE_IDS.scene,
      }),
    ).toThrow(/Duplicate or colliding generated PortableScene data ID/i);

    expect(() =>
      rewritePortableSceneIdentity(original, {
        createDataId: () => dataId("dupGen000001"),
      }),
    ).toThrow(/Duplicate or colliding generated PortableScene data ID/i);

    expect(() => rewritePortableSceneIdentity({ ...original, readingOrder: [] })).toThrow(
      /Invalid PortableSceneV1 invariant/i,
    );
  });
});

function requireFixture<Value>(value: Value | null | undefined): Value {
  if (value === undefined || value === null) throw new Error("Expected fixture value.");
  return value;
}
