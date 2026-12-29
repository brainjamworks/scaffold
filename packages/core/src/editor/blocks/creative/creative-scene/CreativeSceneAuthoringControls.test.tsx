// @vitest-environment happy-dom
import { requirePresent, requireElement, requireScene } from "./creative-scene.test-helpers";
import "@testing-library/jest-dom/vitest";

import {
  validatePortableScene,
  type EmbeddedDataId,
  type PortableSceneAudioMediaObjectV1,
  type PortableSceneContentObjectV1,
  type PortableSceneGroupObjectV1,
  type PortableSceneHotspotObjectV1,
  type PortableSceneImageMediaObjectV1,
  type PortableScenePathObjectV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneTriggerV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { establishAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { CreativeSceneAuthoringInspector } from "./CreativeSceneAuthoringInspector";
import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  findCreativeSceneStageImage,
  removeCreativeSceneStageImage,
  setCreativeSceneStageImage,
} from "./content";
import {
  commitCreativeSceneAuthoringEdit,
  createCreativeSceneRevealTrigger,
  getSceneObjectBounds,
  inspectCreativeSceneTriggerReveal,
  moveCreativeSceneObjectBy,
  reorderCreativeSceneObjectLayer,
  reorderCreativeSceneReadingOrder,
  resizeCreativeSceneObjectBy,
  setCreativeSceneObjectBounds,
  updateCreativeSceneHotspotDetails,
  updateCreativeSceneImageFit,
  updateCreativeSceneObjectInitialVisibility,
  updateCreativeSceneTrigger,
} from "./creative-scene-authoring-commands";

function findJsonNode(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    for (const child of [...(current.content ?? [])].reverse()) {
      stack.push(child);
    }
  }
  return undefined;
}

function createFlowDocWithScene(
  scene: PortableSceneV1,
  blockId = createEmbeddedNodeId(),
): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected page surface.");
  surface.content = [
    {
      type: CREATIVE_SCENE_NODE,
      attrs: { id: blockId, data: scene },
    },
  ];
  return doc;
}

function createEditorForScene(scene: PortableSceneV1, blockId = createEmbeddedNodeId()) {
  const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
  const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
  const state = getCourseDocumentAuthoringEnvironmentState(env);
  const established = establishAuthoringDocument({
    canonicalDocument: createFlowDocWithScene(scene, blockId),
    capabilities: state.capabilities,
    authoringSchema: state.schema,
  });
  if (established.status !== "supported") {
    throw new Error(`Expected supported establishment, got ${established.status}`);
  }
  const editor = new Editor({
    editable: true,
    extensions: state.extensions,
    content: established.workingDocument,
  });
  return { editor, state, blockId };
}

function readScene(editor: Editor): PortableSceneV1 {
  const node = findJsonNode(
    editor.getJSON(),
    (candidate) => candidate.type === CREATIVE_SCENE_NODE,
  );
  if (!node?.attrs?.["data"]) throw new Error("Expected creative_scene node.");
  return requireScene(node.attrs["data"]);
}

function createPolygonAndRectHotspotScene(): {
  readonly scene: PortableSceneV1;
  readonly rectHotspotId: EmbeddedDataId;
  readonly polygonHotspotId: EmbeddedDataId;
} {
  const base = createStarterCreativeScene();
  const rectHotspotId = createEmbeddedDataId();
  const polygonHotspotId = createEmbeddedDataId();
  const rectHotspot: PortableSceneHotspotObjectV1 = {
    kind: "hotspot",
    id: rectHotspotId,
    accessibleName: "Rect zone",
    geometry: { kind: "rect", bounds: { x: 120, y: 140, width: 100, height: 60 } },
    visualStyle: "highlight",
    tone: "info",
    initialVisibility: "visible",
  };
  const polygonHotspot: PortableSceneHotspotObjectV1 = {
    kind: "hotspot",
    id: polygonHotspotId,
    accessibleName: "Polygon zone",
    geometry: {
      kind: "polygon",
      points: [
        { x: 400, y: 200 },
        { x: 480, y: 200 },
        { x: 440, y: 280 },
      ],
    },
    visualStyle: "hit-area",
    tone: "accent",
    initialVisibility: "visible",
  };
  const next: PortableSceneV1 = {
    ...base,
    objects: [...base.objects, rectHotspot, polygonHotspot],
    readingOrder: [...base.readingOrder, rectHotspotId, polygonHotspotId],
  };
  const validated = validatePortableScene(next);
  if (!validated.ok) throw new Error("Expected valid hotspot geometry fixture.");
  return { scene: validated.value, rectHotspotId, polygonHotspotId };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Creative Scene contextual authoring commands (RIZ-644)", () => {
  it("moves and resizes content, ellipse/rect/polygon hotspots, media, and paths while clamping delta operations and rejecting invalid manual bounds", () => {
    const { scene: base, rectHotspotId, polygonHotspotId } = createPolygonAndRectHotspotScene();
    const withImg = setCreativeSceneStageImage(base, {
      source: { mode: "managed", mediaId: "diagram-asset" },
      alt: "Cell anatomy diagram",
      accessibleName: "Cell figure",
    });
    if (!withImg.ok) throw new Error("Expected valid stage image scene.");
    const scene = withImg.value;

    const card = requirePresent(
      scene.objects.find((obj): obj is PortableSceneContentObjectV1 => obj.kind === "content"),
    );
    const ellipsePin = requirePresent(
      scene.objects.find(
        (obj): obj is PortableSceneHotspotObjectV1 =>
          obj.kind === "hotspot" && obj.geometry.kind === "ellipse",
      ),
    );
    const pathObj = requirePresent(
      scene.objects.find((obj): obj is PortableScenePathObjectV1 => obj.kind === "path"),
    );
    const imageObj = requirePresent(findCreativeSceneStageImage(scene));

    // Move content card and verify clamping outside stage bounds
    const movedOutside = moveCreativeSceneObjectBy(scene, card.id, { x: 9_000, y: 9_000 });
    expect(movedOutside.ok).toBe(true);
    if (!movedOutside.ok) throw new Error("Expected clamped move to validate.");
    const movedCard = requirePresent(movedOutside.value.objects.find((obj) => obj.id === card.id));
    expect(getSceneObjectBounds(movedCard)).toEqual({
      x: scene.stage.width - card.bounds.width,
      y: scene.stage.height - card.bounds.height,
      width: card.bounds.width,
      height: card.bounds.height,
    });

    // Move & resize ellipse, rect, and polygon hotspots
    const movedEllipse = moveCreativeSceneObjectBy(scene, ellipsePin.id, { x: 30, y: -20 });
    expect(movedEllipse.ok).toBe(true);
    if (movedEllipse.ok) {
      const updated = movedEllipse.value.objects.find((o) => o.id === ellipsePin.id);
      if (updated?.kind !== "hotspot") throw new Error("Expected moved ellipse hotspot.");
      expect(updated.geometry).toEqual({
        kind: "ellipse",
        cx: 290,
        cy: 224,
        rx: 28,
        ry: 28,
      });
    }

    const resizedRect = resizeCreativeSceneObjectBy(scene, rectHotspotId, {
      width: 40,
      height: 20,
    });
    expect(resizedRect.ok).toBe(true);
    if (resizedRect.ok) {
      const updated = requirePresent(resizedRect.value.objects.find((o) => o.id === rectHotspotId));
      expect(getSceneObjectBounds(updated)).toEqual({ x: 120, y: 140, width: 140, height: 80 });
    }

    const resizedPoly = resizeCreativeSceneObjectBy(scene, polygonHotspotId, {
      width: 20,
      height: 20,
    });
    expect(resizedPoly.ok).toBe(true);
    if (resizedPoly.ok) {
      const updated = requirePresent(
        resizedPoly.value.objects.find((o) => o.id === polygonHotspotId),
      );
      expect(getSceneObjectBounds(updated)).toEqual({ x: 400, y: 200, width: 100, height: 100 });
    }

    // Move connector path cleanly
    const movedPath = moveCreativeSceneObjectBy(scene, pathObj.id, { x: 10, y: 15 });
    expect(movedPath.ok).toBe(true);
    if (movedPath.ok) {
      const updated = movedPath.value.objects.find((o) => o.id === pathObj.id);
      if (updated?.kind !== "path") throw new Error("Expected moved connector path.");
      expect(updated.commands[0]).toEqual({ kind: "move-to", x: 302, y: 259 });
    }

    // Update image fit without altering distinct alt or accessibleName
    const fitUpdated = updateCreativeSceneImageFit(scene, imageObj.id, "cover");
    expect(fitUpdated.ok).toBe(true);
    if (fitUpdated.ok) {
      const updatedImg = requirePresent(findCreativeSceneStageImage(fitUpdated.value));
      expect(updatedImg.fit).toBe("cover");
      expect(updatedImg.alt).toBe("Cell anatomy diagram");
      expect(updatedImg.accessibleName).toBe("Cell figure");
    }

    // Strict manual bounds reject negative, out-of-stage, zero size, and NaN without mutating
    expect(setCreativeSceneObjectBounds(scene, card.id, { x: -10 }).ok).toBe(false);
    expect(setCreativeSceneObjectBounds(scene, card.id, { x: 5000 }).ok).toBe(false);
    expect(setCreativeSceneObjectBounds(scene, card.id, { width: 0 }).ok).toBe(false);
    expect(setCreativeSceneObjectBounds(scene, card.id, { height: Number.NaN }).ok).toBe(false);

    // Stale target ID returns typed orphan-target diagnostic
    const staleId = createEmbeddedDataId();
    const staleMove = moveCreativeSceneObjectBy(scene, staleId, { x: 10, y: 10 });
    expect(staleMove.ok).toBe(false);
    if (!staleMove.ok) {
      expect(staleMove.diagnostics[0]?.code).toBe("orphan-target");
    }
  });

  it("reorders visual layers and reading order, edits triggers safely, and enforces one undo step per committed action", () => {
    const starter = createStarterCreativeScene();
    const contentObjects = starter.objects.filter(
      (obj): obj is PortableSceneContentObjectV1 => obj.kind === "content",
    );
    const hotspots = starter.objects.filter(
      (obj): obj is PortableSceneHotspotObjectV1 => obj.kind === "hotspot",
    );
    const pin1 = requirePresent(hotspots[0]);
    const card1 = requirePresent(contentObjects[1]);
    const card2 = requirePresent(contentObjects[2]);
    const pin1Trigger = requirePresent(
      starter.triggers.find((t) => t.when.sourceObjectId === pin1.id),
    );

    // Layer ordering
    const card1StartIndex = starter.objects.findIndex((o) => o.id === card1.id);
    const broughtForward = reorderCreativeSceneObjectLayer(starter, card1.id, "forward");
    expect(broughtForward.ok).toBe(true);
    if (!broughtForward.ok) throw new Error("Expected forward reorder.");
    expect(broughtForward.value.objects.findIndex((o) => o.id === card1.id)).toBe(
      card1StartIndex + 1,
    );

    // Reading order
    const card1ReadingStart = starter.readingOrder.indexOf(card1.id);
    const movedEarlier = reorderCreativeSceneReadingOrder(starter, card1.id, "earlier");
    expect(movedEarlier.ok).toBe(true);
    if (!movedEarlier.ok) throw new Error("Expected reading order edit.");
    expect(movedEarlier.value.readingOrder.indexOf(card1.id)).toBe(card1ReadingStart - 1);

    // Decorative path refused in reading order
    const decorativePath = requirePresent(starter.objects.find((o) => o.kind === "path"));
    expect(reorderCreativeSceneReadingOrder(starter, decorativePath.id, "earlier").ok).toBe(false);

    // Trigger editing: change reveal target while keeping "show" retargets paired focus & preserves trigger.id + set-state
    const retargetShow = updateCreativeSceneTrigger(starter, pin1Trigger.id, {
      eventKind: "inspect",
      revealTargetId: card2.id,
      revealMode: "show",
      announceMessage: "Switched to Point 2.",
    });
    expect(retargetShow.ok).toBe(true);
    if (!retargetShow.ok) throw new Error("Expected valid trigger update.");
    const showTrigger = requirePresent(
      retargetShow.value.triggers.find((t) => t.id === pin1Trigger.id),
    );
    expect(showTrigger.id).toBe(pin1Trigger.id);
    expect(inspectCreativeSceneTriggerReveal(showTrigger)).toMatchObject({
      triggerId: pin1Trigger.id,
      eventKind: "inspect",
      revealTargetId: card2.id,
      revealMode: "show",
      announceMessage: "Switched to Point 2.",
    });
    expect(showTrigger.actions.some((a) => a.kind === "set-state")).toBe(true);
    expect(showTrigger.actions.find((a) => a.kind === "focus")).toEqual({
      kind: "focus",
      targetObjectId: card2.id,
    });

    // Switching to toggle or hide strips paired focus targeting the hidden/toggled object while preserving unrelated actions
    const introBanner = requirePresent(contentObjects[0]);
    const sceneWithUnrelatedFocus: PortableSceneV1 = {
      ...starter,
      triggers: starter.triggers.map((t) =>
        t.id === pin1Trigger.id
          ? {
              ...t,
              actions: [...t.actions, { kind: "focus", targetObjectId: introBanner.id }],
            }
          : t,
      ),
    };
    const toggledTriggerResult = updateCreativeSceneTrigger(
      sceneWithUnrelatedFocus,
      pin1Trigger.id,
      {
        revealTargetId: card2.id,
        revealMode: "toggle",
        announceMessage: "",
      },
    );
    expect(toggledTriggerResult.ok).toBe(true);
    if (!toggledTriggerResult.ok) throw new Error("Expected valid toggle update.");
    const toggledTrigger = requirePresent(
      toggledTriggerResult.value.triggers.find((t) => t.id === pin1Trigger.id),
    );
    expect(toggledTrigger.actions.some((a) => a.kind === "set-state")).toBe(true);
    expect(
      toggledTrigger.actions.some(
        (a) =>
          a.kind === "focus" && (a.targetObjectId === card1.id || a.targetObjectId === card2.id),
      ),
    ).toBe(false);
    // Unrelated focus targeting introBanner MUST be preserved, and announce removed cleanly despite earlier focus removal
    expect(toggledTrigger.actions).toContainEqual({
      kind: "focus",
      targetObjectId: introBanner.id,
    });
    expect(toggledTrigger.actions.some((a) => a.kind === "announce")).toBe(false);

    const hiddenTriggerResult = updateCreativeSceneTrigger(starter, pin1Trigger.id, {
      revealMode: "hide",
    });
    expect(hiddenTriggerResult.ok).toBe(true);
    if (hiddenTriggerResult.ok) {
      const hiddenTrigger = requirePresent(
        hiddenTriggerResult.value.triggers.find((t) => t.id === pin1Trigger.id),
      );
      expect(hiddenTrigger.actions.some((a) => a.kind === "focus")).toBe(false);
      expect(hiddenTrigger.actions.some((a) => a.kind === "set-state")).toBe(true);
    }

    // Retargeting to a decorative object strips focus action so C1 accessibility stays valid
    const decorativeRetarget = updateCreativeSceneTrigger(starter, pin1Trigger.id, {
      revealTargetId: decorativePath.id,
    });
    expect(decorativeRetarget.ok).toBe(true);
    if (decorativeRetarget.ok) {
      const decTrigger = requirePresent(
        decorativeRetarget.value.triggers.find((t) => t.id === pin1Trigger.id),
      );
      expect(decTrigger.actions.some((a) => a.kind === "focus")).toBe(false);
    }

    // Stale trigger ID or stale target ID returns orphan-target error
    expect(
      updateCreativeSceneTrigger(starter, createEmbeddedDataId(), { revealMode: "hide" }).ok,
    ).toBe(false);
    expect(
      updateCreativeSceneTrigger(starter, pin1Trigger.id, {
        revealTargetId: createEmbeddedDataId(),
      }).ok,
    ).toBe(false);

    // Non-hotspot trigger creation is gated/refused; hotspot trigger creation succeeds and omits focus for toggle/hide
    const rejectedNonHotspotCreate = createCreativeSceneRevealTrigger(starter, {
      sourceObjectId: card1.id,
      targetObjectId: card2.id,
      revealMode: "toggle",
    });
    expect(rejectedNonHotspotCreate.ok).toBe(false);
    if (!rejectedNonHotspotCreate.ok) {
      expect(rejectedNonHotspotCreate.diagnostics[0]?.code).toBe("invalid-value");
    }

    const createdHotspotToggle = createCreativeSceneRevealTrigger(starter, {
      sourceObjectId: pin1.id,
      targetObjectId: card2.id,
      revealMode: "toggle",
    });
    expect(createdHotspotToggle.ok).toBe(true);
    if (createdHotspotToggle.ok) {
      expect(createdHotspotToggle.value.triggers).toHaveLength(starter.triggers.length + 1);
      const created = requirePresent(createdHotspotToggle.value.triggers.at(-1));
      expect(created.actions.some((a) => a.kind === "focus")).toBe(false);
    }

    // Existing non-hotspot trigger data is rejected for edits in checked commands and preserved intact
    const nonHotspotTriggerId = createEmbeddedDataId();
    const nonHotspotTrigger: PortableSceneTriggerV1 = {
      id: nonHotspotTriggerId,
      when: { kind: "activate", sourceObjectId: card1.id },
      conditions: [],
      actions: [{ kind: "set-visibility", targetObjectId: card2.id, visibility: "visible" }],
    };
    const sceneWithNonHotspotTrigger: PortableSceneV1 = {
      ...starter,
      triggers: [...starter.triggers, nonHotspotTrigger],
    };
    const rejectedNonHotspotUpdate = updateCreativeSceneTrigger(
      sceneWithNonHotspotTrigger,
      nonHotspotTriggerId,
      { revealMode: "hide" },
    );
    expect(rejectedNonHotspotUpdate.ok).toBe(false);
    // Unrelated edits keep existing non-hotspot trigger intact
    const movedWithNonHotspotTrigger = moveCreativeSceneObjectBy(
      sceneWithNonHotspotTrigger,
      card1.id,
      { x: 12, y: 0 },
    );
    expect(movedWithNonHotspotTrigger.ok).toBe(true);
    if (movedWithNonHotspotTrigger.ok) {
      expect(
        movedWithNonHotspotTrigger.value.triggers.find((t) => t.id === nonHotspotTriggerId),
      ).toEqual(nonHotspotTrigger);
    }

    // Back-to-back committed edits through ProseMirror: EACH action is strictly ONE undo step
    const { editor, blockId } = createEditorForScene(starter);
    try {
      const moveCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: moveCreativeSceneObjectBy(readScene(editor), card1.id, { x: 24, y: 16 }),
      });
      expect(moveCommit.ok).toBe(true);

      const visCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: updateCreativeSceneObjectInitialVisibility(readScene(editor), card1.id, "visible"),
      });
      expect(visCommit.ok).toBe(true);

      const triggerCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: updateCreativeSceneTrigger(readScene(editor), pin1Trigger.id, {
          revealTargetId: card2.id,
          revealMode: "toggle",
        }),
      });
      expect(triggerCommit.ok).toBe(true);

      const hotspotCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: updateCreativeSceneHotspotDetails(readScene(editor), pin1.id, {
          accessibleHint: "Updated hint copy",
        }),
      });
      expect(hotspotCommit.ok).toBe(true);

      // Undo 1 -> reverts hotspot hint only
      expect(editor.commands.undo()).toBe(true);
      const revertedHotspot = readScene(editor).objects.find((o) => o.id === pin1.id);
      if (revertedHotspot?.kind !== "hotspot") throw new Error("Expected reverted hotspot.");
      expect(revertedHotspot.accessibleHint).toBe(pin1.accessibleHint);
      expect(
        inspectCreativeSceneTriggerReveal(
          requirePresent(readScene(editor).triggers.find((t) => t.id === pin1Trigger.id)),
        ).revealTargetId,
      ).toBe(card2.id);

      // Undo 2 -> reverts trigger reveal target only
      expect(editor.commands.undo()).toBe(true);
      expect(
        inspectCreativeSceneTriggerReveal(
          requirePresent(readScene(editor).triggers.find((t) => t.id === pin1Trigger.id)),
        ).revealTargetId,
      ).toBe(card1.id);
      expect(readScene(editor).objects.find((o) => o.id === card1.id)?.initialVisibility).toBe(
        "visible",
      );

      // Undo 3 -> reverts visibility only
      expect(editor.commands.undo()).toBe(true);
      expect(readScene(editor).objects.find((o) => o.id === card1.id)?.initialVisibility).toBe(
        "hidden",
      );
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(card1.bounds.x + 24);

      // Undo 4 -> reverts move back to original bounds
      expect(editor.commands.undo()).toBe(true);
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(card1.bounds.x);

      // Redo restores step by step
      expect(editor.commands.redo()).toBe(true);
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(card1.bounds.x + 24);
    } finally {
      editor.destroy();
    }
  });

  it("reopens an existing scene without evicting another scene from a full selection cache", async () => {
    const starter = createStarterCreativeScene();
    const { editor, blockId } = createEditorForScene(starter);
    const object = requirePresent(starter.objects.find((item) => item.kind === "content"));
    const chip = () =>
      requirePresent(document.querySelector(`[data-scene-object-chip="${object.id}"]`));
    let pos = -1;
    editor.state.doc.descendants((node, index) => {
      if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) pos = index;
    });
    const open = (scene: PortableSceneV1) => {
      act(() => {
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "data", scene));
      });
    };
    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: null }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );
      await waitFor(() => expect(chip()).toBeInTheDocument());
      fireEvent.click(chip());
      const second = { ...starter, id: createEmbeddedDataId() };
      open(second);
      fireEvent.click(chip());
      for (let index = 2; index < 64; index++) {
        open({ ...starter, id: createEmbeddedDataId() });
        fireEvent.click(chip());
      }
      open(second);
      expect(chip()).toHaveAttribute("aria-pressed", "true");
      open(starter);
      expect(chip()).toHaveAttribute("aria-pressed", "true");
    } finally {
      editor.destroy();
    }
  });

  it("shows precise inline validation errors, preserves rich C1 content, and reconciles stale selections cleanly in CreativeSceneAuthoringView", async () => {
    const starter = createStarterCreativeScene();
    const contentObjects = starter.objects.filter(
      (obj): obj is PortableSceneContentObjectV1 => obj.kind === "content",
    );
    const richCard = requirePresent(contentObjects[0]);
    const richDoc: PortableSceneRichDocumentV1 = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Cell Overview" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Rich " },
            { type: "text", text: "chloroplast", marks: [{ type: "bold" }] },
            { type: "text", text: " summary." },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Thylakoid" }] }],
            },
          ],
        },
      ],
    };
    const withRich: PortableSceneV1 = {
      ...starter,
      contentNodes: starter.contentNodes.map((node) =>
        node.id === richCard.contentNodeId ? { ...node, document: richDoc } : node,
      ),
    };
    const withImage = setCreativeSceneStageImage(withRich, {
      source: { mode: "managed", mediaId: "unit-stage-img" },
      alt: "Original alt text",
      accessibleName: "Original image figure",
    });
    if (!withImage.ok) throw new Error("Expected valid scene with image.");

    const { editor } = createEditorForScene(withImage.value);
    const mediaPort = createTestMediaPort({ "unit-stage-img": TEST_IMAGE_DATA_URL });

    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: mediaPort }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(
          document.body.querySelector('[data-creative-scene-authoring="ready"]'),
        ).not.toBeNull();
      });

      // Select rich content card via object strip
      const richChip = requirePresent(
        document.body.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${richCard.id}"]`),
      );
      fireEvent.click(richChip);

      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-inspector]")).not.toBeNull();
      });

      // Rich body is protected inside inspector too (no flattening copy input)
      expect(
        document.body.querySelector(
          "[data-creative-scene-inspector] [data-inspector-readonly-body]",
        ),
      ).not.toBeNull();
      expect(screen.queryByLabelText("Selected copy")).toBeNull();

      // Invalid negative Position X -> precise inline error, aria-invalid="true", doc unchanged
      const posXInput = requireElement(screen.getByLabelText("Position X"), HTMLInputElement);
      const originalX = requirePresent(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === richCard.id)),
        ),
      ).x;
      fireEvent.change(posXInput, { target: { value: "-50" } });
      fireEvent.keyDown(posXInput, { key: "Enter" });

      await waitFor(() => {
        expect(posXInput).toHaveAttribute("aria-invalid", "true");
        expect(
          document.body.querySelector("[data-creative-scene-field-error]")?.textContent,
        ).toMatch(/out of bounds/i);
      });
      expect(
        requirePresent(
          getSceneObjectBounds(
            requirePresent(readScene(editor).objects.find((o) => o.id === richCard.id)),
          ),
        ).x,
      ).toBe(originalX);

      // Escape reverts draft & clears inline error
      fireEvent.keyDown(posXInput, { key: "Escape" });
      expect(posXInput.value).toBe(String(originalX));
      expect(posXInput).not.toHaveAttribute("aria-invalid");

      // Invalid non-numeric Width -> precise inline error
      const widthInput = requireElement(screen.getByLabelText("Width"), HTMLInputElement);
      fireEvent.change(widthInput, { target: { value: "not-a-number" } });
      fireEvent.keyDown(widthInput, { key: "Enter" });
      await waitFor(() => {
        expect(widthInput).toHaveAttribute("aria-invalid", "true");
        expect(
          document.body.querySelector("[data-creative-scene-field-error]")?.textContent,
        ).toMatch(/valid number/i);
      });
      fireEvent.keyDown(widthInput, { key: "Escape" });

      // Valid edit to Position X preserves rich C1 content blocks & H2 heading verbatim
      fireEvent.change(posXInput, { target: { value: "64" } });
      fireEvent.keyDown(posXInput, { key: "Enter" });
      await waitFor(() => {
        expect(
          requirePresent(
            getSceneObjectBounds(
              requirePresent(readScene(editor).objects.find((o) => o.id === richCard.id)),
            ),
          ).x,
        ).toBe(64);
      });
      expect(
        requirePresent(readScene(editor).contentNodes.find((n) => n.id === richCard.contentNodeId))
          .document,
      ).toEqual(richDoc);

      // Select stage image -> remove image -> stale selection reconciles cleanly without crashing
      const stageImg = requirePresent(findCreativeSceneStageImage(readScene(editor)));
      const imgChip = requirePresent(
        document.body.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${stageImg.id}"]`),
      );
      fireEvent.click(imgChip);
      await waitFor(() => {
        expect(screen.getByLabelText("Selected image fit")).toBeInTheDocument();
      });

      // Change fit -> preserves distinct alt & accessibleName
      fireEvent.change(screen.getByLabelText("Selected image fit"), {
        target: { value: "cover" },
      });
      await waitFor(() => {
        const updatedImg = requirePresent(findCreativeSceneStageImage(readScene(editor)));
        expect(updatedImg.fit).toBe("cover");
        expect(updatedImg.alt).toBe("Original alt text");
        expect(updatedImg.accessibleName).toBe("Original image figure");
      });

      // Remove selected image -> inspector closes gracefully because object no longer exists
      fireEvent.click(screen.getByRole("button", { name: "Remove selected image" }));
      await waitFor(() => {
        expect(findCreativeSceneStageImage(readScene(editor))).toBeNull();
        expect(document.body.querySelector("[data-creative-scene-inspector]")).toBeNull();
      });
    } finally {
      editor.destroy();
    }
  });

  it("targets the specific image on multi-image replace, rejects stale image IDs, and prevents Enter-then-Blur duplicate undo steps", async () => {
    const starter = createStarterCreativeScene();
    const img1Id = createEmbeddedDataId();
    const img2Id = createEmbeddedDataId();
    const multiImageScene: PortableSceneV1 = {
      ...starter,
      objects: [
        {
          kind: "media",
          mediaType: "image",
          id: img1Id,
          source: { mode: "managed", mediaId: "bg-img-1" },
          bounds: { x: 0, y: 0, width: 960, height: 540 },
          fit: "contain",
          decorative: false,
          accessibleName: "Background image",
          alt: "Background alt",
          initialVisibility: "visible",
        },
        {
          kind: "media",
          mediaType: "image",
          id: img2Id,
          source: { mode: "managed", mediaId: "inset-img-2" },
          bounds: { x: 600, y: 40, width: 280, height: 180 },
          fit: "cover",
          decorative: false,
          accessibleName: "Inset diagram",
          alt: "Inset alt",
          initialVisibility: "visible",
        },
        ...starter.objects,
      ],
      readingOrder: [img1Id, img2Id, ...starter.readingOrder],
    };

    // Targeted replace updates only img2Id while keeping img1Id untouched and preserving img2Id bounds/fit/accessibleName
    const replaced = setCreativeSceneStageImage(multiImageScene, {
      source: { mode: "managed", mediaId: "inset-img-2-v2" },
      alt: "Updated inset alt",
      targetImageId: img2Id,
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) throw new Error("Expected targeted image replace to succeed.");
    const firstImg = replaced.value.objects.find((o) => o.id === img1Id);
    const secondImg = replaced.value.objects.find((o) => o.id === img2Id);
    expect(firstImg?.kind === "media" && firstImg.source).toEqual({
      mode: "managed",
      mediaId: "bg-img-1",
    });
    expect(
      secondImg?.kind === "media" && secondImg.mediaType === "image" && secondImg,
    ).toMatchObject({
      id: img2Id,
      source: { mode: "managed", mediaId: "inset-img-2-v2" },
      bounds: { x: 600, y: 40, width: 280, height: 180 },
      fit: "cover",
      accessibleName: "Inset diagram",
      alt: "Updated inset alt",
    });

    // Stale targetImageId on replace or remove returns typed orphan-target diagnostic
    const staleReplace = setCreativeSceneStageImage(multiImageScene, {
      source: { mode: "managed", mediaId: "other" },
      alt: "Other",
      targetImageId: createEmbeddedDataId(),
    });
    expect(staleReplace.ok).toBe(false);
    if (!staleReplace.ok) expect(staleReplace.diagnostics[0]?.code).toBe("orphan-target");

    const staleRemove = removeCreativeSceneStageImage(multiImageScene, createEmbeddedDataId());
    expect(staleRemove.ok).toBe(false);
    if (!staleRemove.ok) expect(staleRemove.diagnostics[0]?.code).toBe("orphan-target");

    // Enter-then-Blur in inspector commits strictly ONE undo step
    const { editor } = createEditorForScene(starter);
    const pin1 = requirePresent(
      starter.objects.find((o): o is PortableSceneHotspotObjectV1 => o.kind === "hotspot"),
    );
    try {
      render(
        <AppThemeProvider appearance="light">
          <div style={{ width: "100%" }}>
            <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
              <ScaffoldServicesProvider ports={{ media: createTestMediaPort() }}>
                <EditorContent editor={editor} />
              </ScaffoldServicesProvider>
            </CourseThemeProvider>
          </div>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(document.body.querySelector(`[data-scene-object-chip="${pin1.id}"]`)).not.toBeNull();
      });
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${pin1.id}"]`)),
      );
      await waitFor(() => {
        expect(screen.getByLabelText("Selected accessible name")).toBeInTheDocument();
      });

      const nameInput = requireElement(
        screen.getByLabelText("Selected accessible name"),
        HTMLInputElement,
      );
      fireEvent.change(nameInput, { target: { value: "Inspect Nucleus" } });
      fireEvent.keyDown(nameInput, { key: "Enter" });
      fireEvent.blur(nameInput);

      await waitFor(() => {
        expect(readScene(editor).objects.find((o) => o.id === pin1.id)?.accessibleName).toBe(
          "Inspect Nucleus",
        );
      });

      // Single undo must revert back to original accessibleName (no duplicate step from blur)
      expect(editor.commands.undo()).toBe(true);
      expect(readScene(editor).objects.find((o) => o.id === pin1.id)?.accessibleName).toBe(
        pin1.accessibleName,
      );
    } finally {
      editor.destroy();
    }
  });

  it("cancels stale keyboard/pointer drafts on undo, external same-ID edits, invalidation, and source switch (x60->68 Space draft->84 Ctrl-Z Enter stays 60)", async () => {
    const starter = createStarterCreativeScene();
    const card1 = requirePresent(
      starter.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.initialVisibility === "hidden",
      ),
    );
    expect(card1.bounds.x).toBe(60);

    const { editor, blockId } = createEditorForScene(starter);
    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: createTestMediaPort() }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(
          document.body.querySelector(`[data-scene-stage-object="${card1.id}"]`),
        ).not.toBeNull();
      });

      const cardEl = requirePresent(
        document.body.querySelector<HTMLElement>(`[data-scene-stage-object="${card1.id}"]`),
      );
      cardEl.focus();

      // 1. x=60 -> ArrowRight -> committed x=68
      fireEvent.keyDown(cardEl, { key: "ArrowRight" });
      await waitFor(() => {
        expect(
          getSceneObjectBounds(
            requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
          )?.x,
        ).toBe(68);
      });

      // 2. Space enters keyboard move draft -> ArrowRight x2 drafts x=84 (uncommitted)
      fireEvent.keyDown(cardEl, { key: " " });
      fireEvent.keyDown(cardEl, { key: "ArrowRight" });
      fireEvent.keyDown(cardEl, { key: "ArrowRight" });
      await waitFor(() => {
        expect(
          document.body.querySelector("[data-creative-scene-draft-hud]")?.textContent,
        ).toContain("X 84");
      });
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(68);

      // 3. Ctrl-Z undoes 68->60 AND cancels stale draft -> subsequent Enter must keep x at 60!
      fireEvent.keyDown(cardEl, { key: "z", ctrlKey: true });
      fireEvent.keyDown(cardEl, { key: "Enter" });
      await waitFor(() => {
        expect(
          getSceneObjectBounds(
            requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
          )?.x,
        ).toBe(60);
      });
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(60);

      // 4. Same-ID external edit cancels an active keyboard draft synchronously
      fireEvent.keyDown(cardEl, { key: "ArrowRight" }); // draft 68
      fireEvent.keyDown(cardEl, { key: "ArrowRight" }); // draft 76
      const externalEdited = setCreativeSceneObjectBounds(readScene(editor), card1.id, { x: 100 });
      if (!externalEdited.ok) throw new Error("Expected valid external bounds update.");
      const commitExternal = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: externalEdited,
      });
      expect(commitExternal.ok).toBe(true);
      // Enter immediately after external edit must NOT overwrite 100 with stale draft 76
      fireEvent.keyDown(cardEl, { key: "Enter" });
      await waitFor(() => {
        expect(
          getSceneObjectBounds(
            requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
          )?.x,
        ).toBe(100);
      });

      // 5. Invalidation cancels active draft cleanly and shows invalid alert
      fireEvent.keyDown(cardEl, { key: "ArrowRight" });
      let scenePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) {
          scenePos = pos;
          return false;
        }
        return true;
      });
      expect(scenePos).toBeGreaterThanOrEqual(0);
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(scenePos, undefined, {
          id: blockId,
          data: { broken: true },
        }),
      );
      await waitFor(() => {
        expect(
          document.body.querySelector('[data-creative-scene-authoring="invalid"]'),
        ).not.toBeNull();
      });
      expect(document.body.querySelector("[data-creative-scene-draft-hud]")).toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("reads latestSceneRef on blur->click without losing edits, skips identical updates (64.0 vs 64), and keys drafts/errors to sessionKey & targetImageId", async () => {
    const starter = createStarterCreativeScene();
    const img1Id = createEmbeddedDataId();
    const img2Id = createEmbeddedDataId();
    const sceneWithTwoSameAltImages: PortableSceneV1 = {
      ...starter,
      objects: [
        {
          kind: "media",
          mediaType: "image",
          id: img1Id,
          source: { mode: "managed", mediaId: "img-a" },
          bounds: { x: 0, y: 0, width: 960, height: 540 },
          fit: "contain",
          decorative: false,
          accessibleName: "Diagram A",
          alt: "Shared diagram alt",
          initialVisibility: "visible",
        },
        {
          kind: "media",
          mediaType: "image",
          id: img2Id,
          source: { mode: "managed", mediaId: "img-b" },
          bounds: { x: 40, y: 40, width: 200, height: 120 },
          fit: "contain",
          decorative: false,
          accessibleName: "Diagram B",
          alt: "Shared diagram alt",
          initialVisibility: "visible",
        },
        ...starter.objects,
      ],
      readingOrder: [img1Id, img2Id, ...starter.readingOrder],
    };
    const card1 = requirePresent(
      sceneWithTwoSameAltImages.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.initialVisibility === "hidden",
      ),
    );

    const { editor, blockId } = createEditorForScene(sceneWithTwoSameAltImages);
    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider
              ports={{
                media: createTestMediaPort({
                  "img-a": TEST_IMAGE_DATA_URL,
                  "img-b": TEST_IMAGE_DATA_URL,
                }),
              }}
            >
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(
          document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`),
        ).not.toBeNull();
      });

      // Select card1
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`)),
      );
      await waitFor(() => {
        expect(screen.getByLabelText("Position X")).toBeInTheDocument();
      });

      // 1. Identical numeric update (60.0 vs 60) must be skipped with ZERO undo steps
      const posXInput = requireElement(screen.getByLabelText("Position X"), HTMLInputElement);
      expect(posXInput.value).toBe("60");
      fireEvent.change(posXInput, { target: { value: "60.0" } });
      fireEvent.keyDown(posXInput, { key: "Enter" });
      expect(posXInput.value).toBe("60");
      expect(editor.can().undo()).toBe(false);

      // Direct identical commitCreativeSceneAuthoringEdit also skips dispatch (changed: false)
      const noopCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: setCreativeSceneObjectBounds(readScene(editor), card1.id, { x: 60.0 }),
      });
      expect(noopCommit.ok).toBe(true);
      if (noopCommit.ok) expect(noopCommit.changed).toBe(false);
      expect(editor.can().undo()).toBe(false);

      // 2. Synchronous blur -> click sequence must NOT clobber the blur edit!
      const startLayerIndex = readScene(editor).objects.findIndex((o) => o.id === card1.id);
      const bringForwardBtn = screen.getByRole("button", { name: "Bring forward" });
      fireEvent.change(posXInput, { target: { value: "124" } });
      fireEvent.blur(posXInput);
      fireEvent.click(bringForwardBtn);

      await waitFor(() => {
        const current = readScene(editor);
        expect(
          getSceneObjectBounds(requirePresent(current.objects.find((o) => o.id === card1.id)))?.x,
        ).toBe(124);
        expect(current.objects.findIndex((o) => o.id === card1.id)).toBe(startLayerIndex + 1);
      });

      // Strictly 1 undo per commit: undo 1 reverts layer reorder (keeps x=124), undo 2 reverts x=124->60
      expect(editor.commands.undo()).toBe(true);
      expect(readScene(editor).objects.findIndex((o) => o.id === card1.id)).toBe(startLayerIndex);
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(124);
      expect(editor.commands.undo()).toBe(true);
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(60);

      // 3. Lower field error inline with role="alert", aria-invalid, aria-describedby, AND keyed to targetImageId even when value is identical!
      const altInput = requireElement(
        screen.getByLabelText("Stage image alt text"),
        HTMLInputElement,
      );
      expect(altInput.value).toBe("Shared diagram alt");
      fireEvent.change(altInput, { target: { value: "<script>alert(1)</script>" } });
      fireEvent.blur(altInput);

      await waitFor(() => {
        expect(altInput).toHaveAttribute("aria-invalid", "true");
        const describedById = altInput.getAttribute("aria-describedby");
        expect(describedById).toBeTruthy();
        const alertEl = document.getElementById(requirePresent(describedById));
        expect(alertEl).not.toBeNull();
        expect(alertEl).toHaveAttribute("role", "alert");
      });

      // Remove primary image img1 -> img2 becomes stageImage with the IDENTICAL alt ("Shared diagram alt"):
      // Because field is keyed to targetImageId, the stale invalid draft & error MUST reset cleanly!
      fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
      await waitFor(() => {
        const refreshedAlt = requireElement(
          screen.getByLabelText("Stage image alt text"),
          HTMLInputElement,
        );
        expect(refreshedAlt.value).toBe("Shared diagram alt");
        expect(refreshedAlt).not.toHaveAttribute("aria-invalid");
      });

      // 4. Switch to a new scene (new sessionKey) with IDENTICAL scene title -> dirty draft/error resets!
      const titleInput = requireElement(screen.getByLabelText("Scene title"), HTMLInputElement);
      fireEvent.change(titleInput, { target: { value: "<script>bad()</script>" } });
      fireEvent.blur(titleInput);
      await waitFor(() => {
        expect(titleInput).toHaveAttribute("aria-invalid", "true");
      });

      const nextScene = createStarterCreativeScene();
      expect(nextScene.accessibleName).toBe(readScene(editor).accessibleName);
      let scenePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) {
          scenePos = pos;
          return false;
        }
        return true;
      });
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(scenePos, undefined, {
          id: blockId,
          data: nextScene,
        }),
      );
      await waitFor(() => {
        const refreshedTitle = requireElement(
          screen.getByLabelText("Scene title"),
          HTMLInputElement,
        );
        expect(refreshedTitle.value).toBe(nextScene.accessibleName);
        expect(refreshedTitle).not.toHaveAttribute("aria-invalid");
      });
    } finally {
      editor.destroy();
    }
  });

  it("gates non-hotspot triggers in UI, shows group controls, returns focus to chip on audio/group close, surfaces referenced removal diagnostics, secondary image errors, sibling resize handles, and rect/polygon hotspot bounds", async () => {
    const {
      scene: hotspotScene,
      rectHotspotId,
      polygonHotspotId,
    } = createPolygonAndRectHotspotScene();
    const audioId = createEmbeddedDataId();
    const namedGroupId = createEmbeddedDataId();
    const emptyDecGroupId = createEmbeddedDataId();
    const primaryImgId = createEmbeddedDataId();
    const brokenSecondaryImgId = createEmbeddedDataId();
    const card1 = requirePresent(
      hotspotScene.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.initialVisibility === "hidden",
      ),
    );
    const card2 = requirePresent(
      hotspotScene.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.id !== card1.id && o.initialVisibility === "hidden",
      ),
    );
    const legacyCardTriggerId = createEmbeddedDataId();

    const primaryImage: PortableSceneImageMediaObjectV1 = {
      kind: "media",
      mediaType: "image",
      id: primaryImgId,
      source: { mode: "managed", mediaId: "valid-primary-img" },
      bounds: { x: 0, y: 0, width: 960, height: 540 },
      fit: "contain",
      decorative: false,
      accessibleName: "Referenced Backdrop",
      alt: "Primary backdrop alt",
      initialVisibility: "visible",
    };
    const brokenSecondaryImage: PortableSceneImageMediaObjectV1 = {
      kind: "media",
      mediaType: "image",
      id: brokenSecondaryImgId,
      source: { mode: "managed", mediaId: "missing-secondary-img" },
      bounds: { x: 640, y: 160, width: 220, height: 120 },
      fit: "contain",
      decorative: false,
      accessibleName: "Secondary Inset",
      alt: "Secondary inset alt",
      initialVisibility: "visible",
    };
    const audioObj: PortableSceneAudioMediaObjectV1 = {
      kind: "media",
      mediaType: "audio",
      id: audioId,
      source: { mode: "managed", mediaId: "narration-clip" },
      bounds: { x: 40, y: 440, width: 180, height: 48 },
      decorative: false,
      accessibleName: "Narration track",
      transcript: "Spoken walkthrough of the diagram.",
      initialVisibility: "visible",
    };
    const namedGroup: PortableSceneGroupObjectV1 = {
      kind: "group",
      id: namedGroupId,
      decorative: false,
      accessibleName: "Diagram callouts",
      initialVisibility: "visible",
      childIds: [card1.id],
    };
    const emptyDecGroup: PortableSceneGroupObjectV1 = {
      kind: "group",
      id: emptyDecGroupId,
      decorative: true,
      initialVisibility: "visible",
      childIds: [],
    };
    const legacyNonHotspotTrigger: PortableSceneTriggerV1 = {
      id: legacyCardTriggerId,
      when: { kind: "activate", sourceObjectId: card2.id },
      conditions: [],
      actions: [{ kind: "set-visibility", targetObjectId: primaryImgId, visibility: "visible" }],
    };

    const fullScene: PortableSceneV1 = {
      ...hotspotScene,
      objects: [
        primaryImage,
        brokenSecondaryImage,
        ...hotspotScene.objects,
        audioObj,
        namedGroup,
        emptyDecGroup,
      ],
      readingOrder: [
        primaryImgId,
        brokenSecondaryImgId,
        ...hotspotScene.readingOrder,
        audioId,
        namedGroupId,
      ],
      triggers: [...hotspotScene.triggers, legacyNonHotspotTrigger],
    };
    const validated = validatePortableScene(fullScene);
    if (!validated.ok) throw new Error("Expected valid comprehensive authoring fixture.");

    const { editor } = createEditorForScene(validated.value);
    const mediaPort = createTestMediaPort({
      "valid-primary-img": TEST_IMAGE_DATA_URL,
      "missing-secondary-img": new Error("Secondary asset failed to load."),
    });

    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: mediaPort }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      // 1. Secondary image resolution failure surfaces BOTH visual stage fallback and alert
      await waitFor(() => {
        expect(
          document.body.querySelector(`[data-scene-image-error="${brokenSecondaryImgId}"]`),
        ).not.toBeNull();
        expect(
          document.body.querySelector(
            `[data-creative-scene-image-error="${brokenSecondaryImgId}"]`,
          ),
        ).not.toBeNull();
      });

      // 2. Actual rectangle and polygon hotspot bounds are rendered on stage (not collapsed dots)
      const rectHotspotEl = requirePresent(
        document.body.querySelector<HTMLElement>(`[data-scene-stage-object="${rectHotspotId}"]`),
      );
      const polyHotspotEl = requirePresent(
        document.body.querySelector<HTMLElement>(`[data-scene-stage-object="${polygonHotspotId}"]`),
      );
      expect(rectHotspotEl.dataset["sceneHotspotGeometry"]).toBe("rect");
      expect(polyHotspotEl.dataset["sceneHotspotGeometry"]).toBe("polygon");
      expect(polyHotspotEl.querySelector("svg polygon")).not.toBeNull();

      // 3. Sibling resize controls (zero nested interactive buttons inside role="button")
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`)),
      );
      await waitFor(() => {
        expect(
          document.body.querySelector(`[data-scene-resize-handle="${card1.id}"]`),
        ).not.toBeNull();
      });
      const cardStageEl = requirePresent(
        document.body.querySelector<HTMLElement>(`[data-scene-stage-object="${card1.id}"]`),
      );
      const cardResizeHandle = requirePresent(
        document.body.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${card1.id}"]`),
      );
      expect(cardStageEl.contains(cardResizeHandle)).toBe(false);

      // 4. Non-hotspot without owned trigger has NO "Add reveal trigger" button;
      //    non-hotspot WITH existing legacy trigger shows read-only preserved notice (not editable controls)
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${card2.id}"]`)),
      );
      await waitFor(() => {
        expect(
          document.body.querySelector(
            `[data-creative-scene-trigger-readonly="${legacyCardTriggerId}"]`,
          ),
        ).not.toBeNull();
      });
      expect(screen.queryByRole("button", { name: /add reveal trigger/i })).toBeNull();
      expect(screen.queryByLabelText("Trigger event")).toBeNull();

      // Hotspot without trigger DOES allow "Add reveal trigger"
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${rectHotspotId}"]`)),
      );
      await waitFor(() => {
        expect(screen.getByRole("button", { name: /add reveal trigger/i })).toBeInTheDocument();
      });

      // 5. Removing a referenced image reports useful diagnostic naming triggers (NOT "no longer present")
      fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
      await waitFor(() => {
        const alertText =
          document.body.querySelector("[data-creative-scene-validation-error]")?.textContent ?? "";
        expect(alertText).toMatch(/referenced by triggers/i);
        expect(alertText).not.toMatch(/no longer present/i);
      });

      // 6. Group inspector: non-decorative group edits accessibleName & shows member count; decorative empty group shows empty notice; close returns focus to chip
      const groupChip = requirePresent(
        document.body.querySelector<HTMLButtonElement>(
          `[data-scene-object-chip="${namedGroupId}"]`,
        ),
      );
      fireEvent.click(groupChip);
      await waitFor(() => {
        expect(screen.getByLabelText("Selected accessible name")).toHaveValue("Diagram callouts");
      });
      expect(document.body.querySelector("[data-inspector-group-members]")?.textContent).toMatch(
        /1 member item/i,
      );

      const groupNameInput = requireElement(
        screen.getByLabelText("Selected accessible name"),
        HTMLInputElement,
      );
      fireEvent.change(groupNameInput, { target: { value: "Key callouts" } });
      fireEvent.keyDown(groupNameInput, { key: "Enter" });
      await waitFor(() => {
        expect(readScene(editor).objects.find((o) => o.id === namedGroupId)?.accessibleName).toBe(
          "Key callouts",
        );
      });

      // Closing inspector for group returns focus to group chip
      fireEvent.click(screen.getByRole("button", { name: "Close item inspector" }));
      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-inspector]")).toBeNull();
        expect(document.activeElement).toBe(groupChip);
      });

      // Empty decorative group shows decorative notice + empty notice
      fireEvent.click(
        requirePresent(
          document.body.querySelector(`[data-scene-object-chip="${emptyDecGroupId}"]`),
        ),
      );
      await waitFor(() => {
        expect(document.body.querySelector("[data-inspector-group-notice]")?.textContent).toMatch(
          /decorative group/i,
        );
        expect(document.body.querySelector("[data-inspector-group-members]")?.textContent).toMatch(
          /no member items/i,
        );
      });

      // Closing inspector for audio returns focus to audio chip
      const audioChip = requirePresent(
        document.body.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${audioId}"]`),
      );
      fireEvent.click(audioChip);
      await waitFor(() => {
        expect(screen.getByLabelText("Selected accessible name")).toHaveValue("Narration track");
      });
      fireEvent.click(screen.getByRole("button", { name: "Close item inspector" }));
      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-inspector]")).toBeNull();
        expect(document.activeElement).toBe(audioChip);
      });
    } finally {
      editor.destroy();
    }
  });

  it("displays inspector <select> errors inline with role=alert, aria-invalid, and aria-describedby, and cancels open FilePickerModal on external scene change", async () => {
    const starter = createStarterCreativeScene();
    const pin1 = requirePresent(
      starter.objects.find((o): o is PortableSceneHotspotObjectV1 => o.kind === "hotspot"),
    );
    const pin1Index = starter.objects.findIndex((o) => o.id === pin1.id);
    const noopOk = () => ({ ok: true as const, scene: starter });

    // 1. Inspector select errors appear inline with role="alert", aria-invalid="true", aria-describedby
    render(
      <CreativeSceneAuthoringInspector
        sessionKey="node-1:scene-1"
        scene={starter}
        selectedObject={pin1}
        selectedObjectIndex={pin1Index}
        selectedTriggerId={null}
        onSelectTriggerId={() => undefined}
        onSelectObject={() => undefined}
        onClose={() => undefined}
        activeDraftBounds={null}
        renderRichPreview={() => null}
        onOpenImagePicker={() => undefined}
        onRemoveImage={noopOk}
        onUpdateObjectLabel={noopOk}
        onUpdateHotspotDetails={noopOk}
        onUpdateContentText={noopOk}
        onUpdateImageFit={noopOk}
        onUpdateInitialVisibility={() => ({
          ok: false,
          message: "Initial visibility update was rejected.",
        })}
        onSetBounds={noopOk}
        onReorderLayer={noopOk}
        onReorderReadingOrder={noopOk}
        onUpdateTrigger={() => ({
          ok: false,
          message: "Reveal action update was rejected.",
        })}
        onCreateRevealTrigger={noopOk}
      />,
    );

    const visibilitySelect = requireElement(
      screen.getByLabelText("Initial visibility"),
      HTMLSelectElement,
    );
    fireEvent.change(visibilitySelect, { target: { value: "hidden" } });
    expect(visibilitySelect).toHaveAttribute("aria-invalid", "true");
    const visErrorId = visibilitySelect.getAttribute("aria-describedby");
    expect(visErrorId).toBeTruthy();
    const visErrorEl = document.getElementById(requirePresent(visErrorId));
    expect(visErrorEl).toHaveAttribute("role", "alert");
    expect(visErrorEl?.textContent).toBe("Initial visibility update was rejected.");

    // Escape clears the select inline error
    fireEvent.keyDown(visibilitySelect, { key: "Escape" });
    expect(visibilitySelect).not.toHaveAttribute("aria-invalid");
    expect(document.getElementById(requirePresent(visErrorId))).toBeNull();

    const revealActionSelect = requireElement(
      screen.getByLabelText("Reveal action"),
      HTMLSelectElement,
    );
    fireEvent.change(revealActionSelect, { target: { value: "hide" } });
    expect(revealActionSelect).toHaveAttribute("aria-invalid", "true");
    const triggerErrorId = revealActionSelect.getAttribute("aria-describedby");
    expect(triggerErrorId).toBeTruthy();
    const triggerErrorEl = document.getElementById(requirePresent(triggerErrorId));
    expect(triggerErrorEl).toHaveAttribute("role", "alert");
    expect(triggerErrorEl?.textContent).toBe("Reveal action update was rejected.");

    cleanup();

    // 2. Open FilePickerModal is cancelled/closed when the underlying scene changes via external edit or undo
    const withImg = setCreativeSceneStageImage(starter, {
      source: { mode: "managed", mediaId: "initial-img" },
      alt: "Initial alt",
    });
    if (!withImg.ok) throw new Error("Expected valid stage image scene.");
    const { editor, blockId } = createEditorForScene(withImg.value);
    const mediaPort = createTestMediaPort({ "initial-img": TEST_IMAGE_DATA_URL });
    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: mediaPort }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /replace stage image/i })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole("button", { name: /replace stage image/i }));
      await waitFor(() => {
        expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      });

      // External same-ID edit mutates the scene while FilePickerModal is open -> modal closes so stale results cannot commit
      const externalScene = setCreativeSceneStageImage(readScene(editor), {
        source: { mode: "managed", mediaId: "external-img-v2" },
        alt: "External replacement alt",
      });
      if (!externalScene.ok) throw new Error("Expected valid external image scene.");
      commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: externalScene,
      });

      await waitFor(() => {
        expect(document.querySelector('[role="dialog"]')).toBeNull();
      });
      expect(findCreativeSceneStageImage(readScene(editor))?.source).toEqual({
        mode: "managed",
        mediaId: "external-img-v2",
      });
    } finally {
      editor.destroy();
    }
  });

  it("invalidates valid/invalid field drafts, inline select/number/text errors, order/trigger/global errors on same-ID external setNodeMarkup or undo, prevents stale blur overwrite before rerender, and avoids churn on unrelated transactions", async () => {
    const starter = createStarterCreativeScene();
    const withImage = setCreativeSceneStageImage(starter, {
      source: { mode: "managed", mediaId: "img-referenced" },
      alt: "Shared diagram alt",
      accessibleName: "Shared diagram image",
    });
    if (!withImage.ok) throw new Error("Expected valid stage image scene.");
    const primaryImage = requirePresent(findCreativeSceneStageImage(withImage.value));
    const card1 = requirePresent(
      withImage.value.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.initialVisibility === "hidden",
      ),
    );
    const pin1 = requirePresent(
      withImage.value.objects.find((o): o is PortableSceneHotspotObjectV1 => o.kind === "hotspot"),
    );

    // Add a trigger referencing primaryImage so clicking "Remove image" triggers global validationError
    const refTriggerId = createEmbeddedDataId();
    const sceneWithRef: PortableSceneV1 = {
      ...withImage.value,
      triggers: [
        ...withImage.value.triggers,
        {
          id: refTriggerId,
          when: { kind: "activate", sourceObjectId: pin1.id },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: primaryImage.id, visibility: "visible" },
          ],
        },
      ],
    };

    const { editor, blockId } = createEditorForScene(sceneWithRef);
    const mediaPort = createTestMediaPort({ "img-referenced": TEST_IMAGE_DATA_URL });

    const dispatchExternalSameIdEdit = (mutate: (current: PortableSceneV1) => PortableSceneV1) => {
      const current = readScene(editor);
      const next = mutate(current);
      // Verify SAME scene.id and SAME nodeId
      expect(next.id).toBe(current.id);
      let scenePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) {
          scenePos = pos;
          return false;
        }
        return true;
      });
      if (scenePos < 0) throw new Error("Expected creative_scene node in editor.");
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(scenePos, undefined, {
          id: blockId,
          data: next,
        }),
      );
    };

    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: mediaPort }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      // Select card1 so inspector text + number fields are mounted
      await waitFor(() => {
        expect(
          document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`),
        ).not.toBeNull();
      });
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`)),
      );
      await waitFor(() => {
        expect(screen.getByLabelText("Position X")).toBeInTheDocument();
      });

      const titleInput = requireElement(screen.getByLabelText("Scene title"), HTMLInputElement);
      const originalTitle = titleInput.value;
      const selectedNameInput = requireElement(
        screen.getByLabelText("Selected accessible name"),
        HTMLInputElement,
      );
      const originalCardName = selectedNameInput.value;
      const posXInput = requireElement(screen.getByLabelText("Position X"), HTMLInputElement);
      const originalPosX = posXInput.value;

      // 1. Unrelated transactions (selection change + editing a different paragraph) must NOT churn drafts or focus
      titleInput.focus();
      fireEvent.change(titleInput, { target: { value: "In-progress valid title" } });
      expect(document.activeElement).toBe(titleInput);

      // Selection-only transaction (docChanged === false)
      editor.view.dispatch(editor.state.tr.setMeta("unrelated", true));
      expect(titleInput.value).toBe("In-progress valid title");
      expect(document.activeElement).toBe(titleInput);

      // Unrelated document change on another node (insert a trailing paragraph outside creative_scene)
      const insertPos = editor.state.doc.content.size - 1;
      const paraNode = editor.state.schema.nodes["paragraph"]?.create(
        { id: createEmbeddedNodeId() },
        editor.state.schema.text("Unrelated paragraph"),
      );
      if (paraNode) {
        editor.view.dispatch(editor.state.tr.insert(insertPos, paraNode));
      }
      expect(titleInput.value).toBe("In-progress valid title");
      expect(document.activeElement).toBe(titleInput);

      // 2. External setNodeMarkup with SAME nodeId AND SAME scene.id editing a DIFFERENT property
      //    (accessibleDescription) while Scene title has a valid draft, Selected accessible name has
      //    a valid draft, Position X has an invalid draft + aria-invalid, and global validationError is shown!
      fireEvent.change(selectedNameInput, { target: { value: "Stale card name draft" } });
      fireEvent.change(posXInput, { target: { value: "-42" } });
      fireEvent.keyDown(posXInput, { key: "Enter" });
      await waitFor(() => {
        expect(posXInput).toHaveAttribute("aria-invalid", "true");
      });

      // Trigger global validationError by attempting to remove referenced stage image
      fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
      await waitFor(() => {
        expect(
          document.body.querySelector("[data-creative-scene-validation-error]"),
        ).not.toBeNull();
      });

      // Keep focus on titleInput while dispatching external same-ID edit on accessibleDescription
      titleInput.focus();
      expect(document.activeElement).toBe(titleInput);

      dispatchExternalSameIdEdit((current) => ({
        ...current,
        accessibleDescription: "Externally updated description v2",
      }));

      // Even BEFORE React rerenders, firing blur synchronously on titleInput / selectedNameInput / posXInput
      // MUST NOT overwrite the scene with stale drafts!
      fireEvent.blur(titleInput);
      fireEvent.blur(selectedNameInput);
      fireEvent.blur(posXInput);

      await waitFor(() => {
        expect(titleInput.value).toBe(originalTitle);
        expect(selectedNameInput.value).toBe(originalCardName);
        expect(posXInput.value).toBe(originalPosX);
        expect(posXInput).not.toHaveAttribute("aria-invalid");
        expect(document.body.querySelector("[data-creative-scene-field-error]")).toBeNull();
        expect(document.body.querySelector("[data-creative-scene-validation-error]")).toBeNull();
      });
      expect(readScene(editor).accessibleName).toBe(originalTitle);
      expect(readScene(editor).accessibleDescription).toBe("Externally updated description v2");
      expect(readScene(editor).objects.find((o) => o.id === card1.id)?.accessibleName).toBe(
        originalCardName,
      );

      // 3. Focus preservation on same-ID external edit when input stays focused (not blurred)
      const freshTitleInput = requireElement(
        screen.getByLabelText("Scene title"),
        HTMLInputElement,
      );
      freshTitleInput.focus();
      fireEvent.change(freshTitleInput, { target: { value: "Focused stale draft" } });
      dispatchExternalSameIdEdit((current) => ({
        ...current,
        accessibleDescription: "Externally updated description v3",
      }));
      await waitFor(() => {
        expect(freshTitleInput.value).toBe(originalTitle);
      });
      // Must remain the exact same mounted DOM node with focus preserved
      expect(document.activeElement).toBe(freshTitleInput);

      // 4. Undo editing a DIFFERENT property (accessibleDescription) with SAME nodeId + scene.id:
      //    First commit an actual edit to accessibleDescription so undo reverts only accessibleDescription.
      const descInput = requireElement(
        screen.getByLabelText("Accessible description"),
        HTMLInputElement,
      );
      fireEvent.change(descInput, { target: { value: "Committed description for undo test" } });
      fireEvent.keyDown(descInput, { key: "Enter" });
      await waitFor(() => {
        expect(readScene(editor).accessibleDescription).toBe("Committed description for undo test");
      });

      // Now create an invalid draft + aria-invalid on Scene title AND a valid draft on Position X
      fireEvent.change(freshTitleInput, { target: { value: "<script>bad()</script>" } });
      fireEvent.keyDown(freshTitleInput, { key: "Enter" });
      await waitFor(() => {
        expect(freshTitleInput).toHaveAttribute("aria-invalid", "true");
      });
      const freshPosX = requireElement(screen.getByLabelText("Position X"), HTMLInputElement);
      fireEvent.change(freshPosX, { target: { value: "222" } });

      // Trigger undo (reverts accessibleDescription ONLY; Scene title and Position X committed values are unchanged!)
      expect(editor.commands.undo()).toBe(true);
      // Synchronous blur before rerender must NOT commit stale "222" or stale "<script>"!
      fireEvent.blur(freshPosX);
      fireEvent.blur(freshTitleInput);

      await waitFor(() => {
        expect(freshTitleInput.value).toBe(originalTitle);
        expect(freshTitleInput).not.toHaveAttribute("aria-invalid");
        expect(freshPosX.value).toBe(originalPosX);
        expect(document.body.querySelector("[data-creative-scene-field-error]")).toBeNull();
      });
      expect(
        getSceneObjectBounds(
          requirePresent(readScene(editor).objects.find((o) => o.id === card1.id)),
        )?.x,
      ).toBe(Number(originalPosX));

      // 5. Standalone Inspector: same-ID scene version change clears inline <select> error, orderError, and triggerError
      cleanup();
      const pin1Index = sceneWithRef.objects.findIndex((o) => o.id === pin1.id);
      const noopOk = () => ({ ok: true as const, scene: sceneWithRef });
      const renderInspector = (sceneProp: PortableSceneV1, version: number) => (
        <CreativeSceneAuthoringInspector
          sessionKey={`${blockId}:${sceneProp.id}`}
          sceneVersion={version}
          scene={sceneProp}
          selectedObject={pin1}
          selectedObjectIndex={pin1Index}
          selectedTriggerId={null}
          onSelectTriggerId={() => undefined}
          onSelectObject={() => undefined}
          onClose={() => undefined}
          activeDraftBounds={null}
          renderRichPreview={() => null}
          onOpenImagePicker={() => undefined}
          onRemoveImage={noopOk}
          onUpdateObjectLabel={noopOk}
          onUpdateHotspotDetails={noopOk}
          onUpdateContentText={noopOk}
          onUpdateImageFit={noopOk}
          onUpdateInitialVisibility={() => ({
            ok: false,
            message: "Visibility rejected",
          })}
          onSetBounds={noopOk}
          onReorderLayer={() => ({
            ok: false,
            message: "Layer reorder rejected",
          })}
          onReorderReadingOrder={noopOk}
          onUpdateTrigger={() => ({
            ok: false,
            message: "Trigger update rejected",
          })}
          onCreateRevealTrigger={() => ({
            ok: false,
            message: "Trigger create rejected",
          })}
        />
      );

      const { rerender } = render(renderInspector(sceneWithRef, 0));
      const visSelect = requireElement(
        screen.getByLabelText("Initial visibility"),
        HTMLSelectElement,
      );
      fireEvent.change(visSelect, { target: { value: "hidden" } });
      expect(visSelect).toHaveAttribute("aria-invalid", "true");

      fireEvent.click(screen.getByRole("button", { name: "Bring forward" }));
      expect(screen.getByText("Layer reorder rejected")).toBeInTheDocument();

      const revealSelect = requireElement(
        screen.getByLabelText("Reveal action"),
        HTMLSelectElement,
      );
      fireEvent.change(revealSelect, { target: { value: "hide" } });
      expect(revealSelect).toHaveAttribute("aria-invalid", "true");

      // Rerender with SAME sessionKey and SAME pin1/trigger values, but bumped sceneVersion (same-ID external change)
      const sameIdSceneV2: PortableSceneV1 = {
        ...sceneWithRef,
        accessibleDescription: "Different property changed",
      };
      rerender(renderInspector(sameIdSceneV2, 1));

      await waitFor(() => {
        expect(visSelect).not.toHaveAttribute("aria-invalid");
        expect(revealSelect).not.toHaveAttribute("aria-invalid");
        expect(screen.queryByText("Layer reorder rejected")).toBeNull();
        expect(document.body.querySelector("[data-creative-scene-field-error]")).toBeNull();
      });
    } finally {
      editor.destroy();
    }
  });

  it("binds stage ResizeObserver on invalid->valid default 960x540 recovery, avoids churn on unrelated edits, and cleans up on invalidation and unmount", async () => {
    const starter = createStarterCreativeScene();
    expect(starter.stage).toEqual({ width: 960, height: 540 });
    const card1 = requirePresent(
      starter.objects.find(
        (o): o is PortableSceneContentObjectV1 =>
          o.kind === "content" && o.initialVisibility === "hidden",
      ),
    );

    interface TrackedObserver {
      readonly targets: Set<Element>;
      disconnected: boolean;
    }
    const trackedObservers: TrackedObserver[] = [];
    const OriginalResizeObserver = window.ResizeObserver;

    class MockResizeObserver implements ResizeObserver {
      readonly #entry: TrackedObserver = { targets: new Set<Element>(), disconnected: false };
      constructor(_callback: ResizeObserverCallback) {
        trackedObservers.push(this.#entry);
      }
      observe(target: Element): void {
        this.#entry.targets.add(target);
      }
      unobserve(target: Element): void {
        this.#entry.targets.delete(target);
      }
      disconnect(): void {
        this.#entry.disconnected = true;
      }
    }

    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
    const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
    const state = getCourseDocumentAuthoringEnvironmentState(env);
    const blockId = createEmbeddedNodeId();
    const established = establishAuthoringDocument({
      canonicalDocument: createFlowDocWithScene(starter, blockId),
      capabilities: state.capabilities,
      authoringSchema: state.schema,
    });
    if (established.status !== "supported") {
      throw new Error(`Expected supported establishment, got ${established.status}`);
    }
    const invalidWorkingDoc = structuredClone(established.workingDocument);
    const sceneNode = findJsonNode(
      invalidWorkingDoc,
      (candidate) => candidate.type === CREATIVE_SCENE_NODE,
    );
    if (!sceneNode?.attrs) throw new Error("Expected creative_scene node.");
    sceneNode.attrs["data"] = { broken: true };

    const editor = new Editor({
      editable: true,
      extensions: state.extensions,
      content: invalidWorkingDoc,
    });

    const setSceneData = (nextData: unknown) => {
      let scenePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) {
          scenePos = pos;
          return false;
        }
        return true;
      });
      if (scenePos < 0) throw new Error("Expected creative_scene node in editor.");
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(scenePos, undefined, {
          id: blockId,
          data: nextData,
        }),
      );
    };

    const activeObserversFor = (target: Element | null) =>
      target
        ? trackedObservers.filter((entry) => !entry.disconnected && entry.targets.has(target))
        : [];

    try {
      const rendered = render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: createTestMediaPort() }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      // 1. Initially invalid: no stage rendered and no stage ResizeObservers attached.
      await waitFor(() => {
        expect(
          document.body.querySelector('[data-creative-scene-authoring="invalid"]'),
        ).not.toBeNull();
      });
      expect(document.body.querySelector("[data-creative-scene-authoring-stage]")).toBeNull();
      expect(trackedObservers.filter((entry) => !entry.disconnected)).toHaveLength(0);

      // 2. Recover invalid -> valid default 960x540: observers bind cleanly to the mounted stage.
      setSceneData(starter);
      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-authoring-stage]")).not.toBeNull();
      });
      const firstStageEl = requirePresent(
        document.body.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
      );
      await waitFor(() => {
        expect(activeObserversFor(firstStageEl).length).toBeGreaterThan(0);
      });

      const observerCountAfterRecovery = trackedObservers.length;
      const activeCountAfterRecovery = activeObserversFor(firstStageEl).length;

      // 3. Unrelated interactions (selection, label edit, unrelated transaction) cause zero observer churn.
      fireEvent.click(
        requirePresent(document.body.querySelector(`[data-scene-object-chip="${card1.id}"]`)),
      );
      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-inspector]")).not.toBeNull();
      });
      const moveCommit = commitCreativeSceneAuthoringEdit({
        editor,
        nodeId: blockId,
        result: moveCreativeSceneObjectBy(readScene(editor), card1.id, { x: 8, y: 0 }),
      });
      expect(moveCommit.ok).toBe(true);
      await waitFor(() => {
        expect(screen.getByLabelText("Position X")).toHaveValue(String(card1.bounds.x + 8));
      });
      editor.view.dispatch(editor.state.tr.setMeta("unrelated", true));

      expect(trackedObservers.length).toBe(observerCountAfterRecovery);
      expect(activeObserversFor(firstStageEl).length).toBe(activeCountAfterRecovery);

      // 4. Transition valid -> invalid cleans up all stage observers.
      setSceneData({ broken: true });
      await waitFor(() => {
        expect(
          document.body.querySelector('[data-creative-scene-authoring="invalid"]'),
        ).not.toBeNull();
      });
      expect(activeObserversFor(firstStageEl)).toHaveLength(0);

      // 5. Recover invalid -> valid default 960x540 again binds fresh observers to the new stage element.
      setSceneData(starter);
      await waitFor(() => {
        expect(document.body.querySelector("[data-creative-scene-authoring-stage]")).not.toBeNull();
      });
      const secondStageEl = requirePresent(
        document.body.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
      );
      expect(secondStageEl).not.toBe(firstStageEl);
      await waitFor(() => {
        expect(activeObserversFor(secondStageEl).length).toBeGreaterThan(0);
      });

      // 6. Unmount disconnects all active stage observers.
      rendered.unmount();
      expect(activeObserversFor(secondStageEl)).toHaveLength(0);
    } finally {
      editor.destroy();
      vi.stubGlobal("ResizeObserver", OriginalResizeObserver);
    }
  });
});
