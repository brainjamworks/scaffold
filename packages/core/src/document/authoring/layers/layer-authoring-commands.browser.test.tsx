import "@/styles/globals.css";

import {
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import type { Editor, JSONContent } from "@tiptap/core";
import { undoDepth } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { render as renderBrowserReact } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import {
  CourseDocumentEditor,
  type CourseDocumentAuthoringFailure,
} from "@/document/authoring/CourseDocumentEditor";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { prepareCourseDocumentAuthoringMount } from "@/document/authoring/prepared-authoring-mount";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { authorizeExplicitLayerStructuralSteps } from "@/document/model/layers/layer-editing-policy";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";

import {
  addLayer,
  clearLayer,
  deleteLayer,
  duplicateLayer,
  renameLayer,
  reorderLayer,
} from "./layer-authoring-commands";

const IDS = Object.freeze({
  courseSection: EmbeddedNodeIdSchema.parse("csectb000001"),
  surface1: EmbeddedNodeIdSchema.parse("surfb0000001"),
  surface2: EmbeddedNodeIdSchema.parse("surfb0000002"),
  region1: EmbeddedNodeIdSchema.parse("regb00000001"),
  region2: EmbeddedNodeIdSchema.parse("regb00000002"),
  layer1: EmbeddedNodeIdSchema.parse("layb00000001"),
  layer2: EmbeddedNodeIdSchema.parse("layb00000002"),
  layer3: EmbeddedNodeIdSchema.parse("layb00000003"),
  otherLayer: EmbeddedNodeIdSchema.parse("layb00000099"),
  para1: EmbeddedNodeIdSchema.parse("parab0000001"),
  para2: EmbeddedNodeIdSchema.parse("parab0000002"),
  para3: EmbeddedNodeIdSchema.parse("parab0000003"),
  otherPara: EmbeddedNodeIdSchema.parse("parab0000099"),
  unavailableBlock: EmbeddedNodeIdSchema.parse("unavblkb0001"),
});

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (disposers.length > 0) {
    await requirePresent(disposers.pop())();
  }
  document.body.replaceChildren();
  window.scrollTo(0, 0);
  vi.restoreAllMocks();
});

describe("mounted CourseDocumentEditor Layer authoring commands regression (RIZ-416 4.1)", () => {
  it("seals typing before/after addLayer, reveals the added Layer in real DOM, and preserves explicit selection + mapped caret on hidden sibling reorder", async () => {
    await page.viewport(1280, 760);
    const onDocumentError = vi.fn<(failure: CourseDocumentAuthoringFailure) => void>();
    const onUpdate = vi.fn();
    const mounted = await mountSlideshowCourseDocumentEditor({
      region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Hello world")])],
      onDocumentError,
      onUpdate,
    });

    const { editor } = mounted;
    const navigation = getEditorNavigationForEditor(editor);

    // Pre-type inside Layer 1.
    const para1Pos = findNodePos(editor, IDS.para1);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, para1Pos + 1)),
    );
    editor.view.dispatch(editor.state.tr.insertText("Before "));
    expect(undoDepth(editor.state)).toBe(1);

    // Add Layer 2 -> commits atomic Presentation config + reveals new Layer in real DOM.
    const addedLayerId = EmbeddedNodeIdSchema.parse("brwaddl00001");
    const addedParaId = EmbeddedNodeIdSchema.parse("brwaddp00001");
    const ids = [addedLayerId, addedParaId];
    const added = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      createId: () => ids.shift() ?? createEmbeddedNodeId(),
    });
    expect(added.isOk()).toBe(true);
    if (added.isErr()) return;
    expect(added.value.navigation).toEqual({ kind: "reached", id: addedLayerId });
    expect(undoDepth(editor.state)).toBe(2);

    const addedLayerEl = await waitForElement<HTMLElement>(
      `[data-node="layer"][data-layer-id="${addedLayerId}"]`,
    );
    expect(addedLayerEl.hidden).toBe(false);
    expect(addedLayerEl.getAttribute("data-layer-state")).toBe("active");

    // Immediately insert text inside the newly added Layer (same tick).
    const addedParaPos = findNodePos(editor, addedParaId);
    editor.view.dispatch(editor.state.tr.insertText("Typed after", addedParaPos + 1));
    expect(undoDepth(editor.state)).toBe(3);

    // Undo 1: reverts ONLY post-command typing, keeping added Layer & Presentation config intact.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, addedLayerId]);
    expect(findNodeText(editor, addedParaId)).toBe("");
    expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
      { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
    ]);

    // Redo restores post-command typing cleanly.
    expect(editor.commands.redo()).toBe(true);
    expect(findNodeText(editor, addedParaId)).toBe("Typed after");

    // clearLayer + immediate typing seals cleanly and undoes/redoes in separate steps.
    const clearedParaId = EmbeddedNodeIdSchema.parse("brwclrp00001");
    const cleared = clearLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: addedLayerId },
      createId: () => clearedParaId,
    });
    expect(cleared.isOk()).toBe(true);
    const clearedPos = findNodePos(editor, clearedParaId);
    editor.view.dispatch(editor.state.tr.insertText("After clear", clearedPos + 1));
    expect(editor.commands.undo()).toBe(true);
    expect(findNodeText(editor, clearedParaId)).toBe("");
    expect(editor.commands.undo()).toBe(true);
    expect(findNodeText(editor, addedParaId)).toBe("Typed after");
    expect(editor.commands.redo()).toBe(true);
    expect(findNodePos(editor, clearedParaId)).toBeGreaterThan(0);

    // renameLayer + immediate typing seals cleanly.
    const renamed = renameLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: addedLayerId },
      label: "Mounted Layer 2",
    });
    expect(renamed.isOk()).toBe(true);
    editor.view.dispatch(
      editor.state.tr.insertText("Post rename", findNodePos(editor, clearedParaId) + 1),
    );
    expect(editor.commands.undo()).toBe(true);
    expect(findNodeText(editor, clearedParaId)).toBe("");
    expect(editor.state.doc.nodeAt(findNodePos(editor, addedLayerId))?.attrs["semanticLabel"]).toBe(
      "Mounted Layer 2",
    );

    // Add a 3rd Layer, return to Layer 1 with caret at offset 6, establish component & Outline selections,
    // then reorder hidden Layer 3 before open Layer 1.
    const third = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
    });
    expect(third.isOk()).toBe(true);
    if (third.isErr()) return;
    const thirdLayerId = third.value.layerId;

    await expect(
      navigation.showTarget(IDS.layer1, { origin: "document-outline" }),
    ).resolves.toEqual({ kind: "reached", id: IDS.layer1 });
    const para1PosNow = findNodePos(editor, IDS.para1);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, para1PosNow + 1 + 6)),
    );
    navigation.reportComponentSelection(IDS.region1);
    expect(navigation.getSelectionSnapshot()).toEqual({
      selectedId: IDS.region1,
      selectionOrigin: "component",
    });

    const reordered = reorderLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: thirdLayerId },
      target: { kind: "index", index: 0 },
    });
    expect(reordered.isOk()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([thirdLayerId, IDS.layer1, addedLayerId]);
    expect(navigation.getSelectionSnapshot()).toEqual({
      selectedId: IDS.region1,
      selectionOrigin: "component",
    });
    expect(editor.state.selection.from).toBe(findNodePos(editor, IDS.para1) + 1 + 6);

    // Also verify Document Outline selection + mapped caret preserved on hidden sibling reorder.
    await expect(
      navigation.showTarget(IDS.region1, { origin: "document-outline" }),
    ).resolves.toEqual({ kind: "reached", id: IDS.region1 });
    expect(navigation.getSelectionSnapshot()).toEqual({
      selectedId: IDS.region1,
      selectionOrigin: "document-outline",
    });
    const caretOffsetBeforeOutlineReorder =
      editor.state.selection.from - findNodePos(editor, IDS.para1);
    const reorderedWithOutline = reorderLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: addedLayerId },
      target: { kind: "index", index: 0 },
    });
    expect(reorderedWithOutline.isOk()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([addedLayerId, thirdLayerId, IDS.layer1]);
    expect(navigation.getSelectionSnapshot()).toEqual({
      selectedId: IDS.region1,
      selectionOrigin: "document-outline",
    });
    expect(editor.state.selection.from).toBe(
      findNodePos(editor, IDS.para1) + caretOffsetBeforeOutlineReorder,
    );
    expect(onDocumentError).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalled();
  });

  it("handles suspended CourseDocumentEditor (clearEnvironment) cleanly on addLayer/duplicateLayer and refuses duplicating unavailable_block without canonicalization errors", async () => {
    await page.viewport(1280, 760);
    const onDocumentError = vi.fn<(failure: CourseDocumentAuthoringFailure) => void>();
    const onUpdate = vi.fn();
    const mounted = await mountSlideshowCourseDocumentEditor({
      region1Layers: [
        layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Clean layer")]),
        layerJson(IDS.layer2, [
          {
            type: "plus_callout_block",
            attrs: { id: IDS.unavailableBlock, tone: "info" },
          },
        ]),
      ],
      onDocumentError,
      onUpdate,
    });

    const { editor } = mounted;
    const updatesBeforeRefusal = onUpdate.mock.calls.length;
    expect(undoDepth(editor.state)).toBe(0);

    // 1. Refuses duplicating the Layer containing the mounted unavailable_block compatibility node.
    const refusal = await duplicateLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
    });
    expect(refusal.isErr() && refusal.error).toEqual({
      reason: "layer-contains-unavailable-content",
      ownerId: IDS.region1,
      layerId: IDS.layer2,
      nodeId: IDS.unavailableBlock,
      nodeType: "unavailable_block",
      capabilityKind: "block",
      capabilityId: "plus_callout_block",
    });
    expect(undoDepth(editor.state)).toBe(0);
    expect(onUpdate.mock.calls.length).toBe(updatesBeforeRefusal);
    expect(onDocumentError).not.toHaveBeenCalled();

    // 2. Suspend CourseDocumentEditor -> triggers real navigation.clearEnvironment() cleanup.
    await mounted.setSuspended(true);
    expect(document.querySelector('[data-testid="course-document-editor"]')).toBeNull();

    const suspendedAdd = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
    });
    expect(suspendedAdd.isOk()).toBe(true);
    if (suspendedAdd.isErr()) return;
    expect(suspendedAdd.value.navigation).toEqual({
      kind: "interrupted",
      id: suspendedAdd.value.layerId,
    });

    const suspendedDup = await duplicateLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
    });
    expect(suspendedDup.isOk()).toBe(true);
    if (suspendedDup.isErr()) return;
    expect(suspendedDup.value.navigation).toEqual({
      kind: "interrupted",
      id: suspendedDup.value.layerId,
    });

    // 3. Unsuspend CourseDocumentEditor -> navigation environment remounts and reaches newly added Layer.
    await mounted.setSuspended(false);
    await waitForElement<HTMLElement>('[data-testid="course-document-editor"]');
    const resumedAdd = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
    });
    expect(resumedAdd.isOk()).toBe(true);
    if (resumedAdd.isErr()) return;
    expect(resumedAdd.value.navigation).toEqual({
      kind: "reached",
      id: resumedAdd.value.layerId,
    });
    expect(onDocumentError).not.toHaveBeenCalled();
  });

  it("handles active addLayer, duplicateLayer, and deleteLayer fallback undo/redo with exact identities, config, usable selection, no stale focus, and no uncaught errors", async () => {
    await page.viewport(1280, 760);
    const uncaughtErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      uncaughtErrors.push(event.error ?? event.message);
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      uncaughtErrors.push(event.reason);
    };
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    disposers.push(() => {
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    });

    const onDocumentError = vi.fn<(failure: CourseDocumentAuthoringFailure) => void>();
    const onUpdate = vi.fn();
    const mounted = await mountSlideshowCourseDocumentEditor({
      region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Layer 1 body")])],
      onDocumentError,
      onUpdate,
    });

    const { editor } = mounted;
    const navigation = getEditorNavigationForEditor(editor);

    // Put initial caret inside Layer 1 so undo restores selection there.
    const para1StartPos = findNodePos(editor, IDS.para1);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, para1StartPos + 1)),
    );

    // --- 1. Active addLayer -> undo -> redo (1 -> 2 -> 1 -> 2 Layers, atomic Presentation config) ---
    const addedLayerId = EmbeddedNodeIdSchema.parse("uraddl000001");
    const addedParaId = EmbeddedNodeIdSchema.parse("uraddp000001");
    const addIds = [addedLayerId, addedParaId];
    const added = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      createId: () => addIds.shift() ?? createEmbeddedNodeId(),
    });
    expect(added.isOk()).toBe(true);
    if (added.isErr()) return;
    expect(added.value.navigation).toEqual({ kind: "reached", id: addedLayerId });
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(addedLayerId);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, addedLayerId]);
    expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
      { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
    ]);

    const addedLayerEl = await waitForElement<HTMLElement>(
      `[data-node="layer"][data-layer-id="${addedLayerId}"]`,
    );
    expect(addedLayerEl.hidden).toBe(false);
    expect(addedLayerEl.getAttribute("data-layer-state")).toBe("active");

    // Place a focusable descendant inside the active Layer to prove undo leaves no stale focus.
    const staleFocusable = document.createElement("button");
    staleFocusable.type = "button";
    staleFocusable.textContent = "Stale control";
    addedLayerEl.append(staleFocusable);
    staleFocusable.focus();
    expect(document.activeElement).toBe(staleFocusable);

    // Undo addLayer while the newly added Layer is active.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
    expect(readPresentation(editor)).toBeNull();
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${addedLayerId}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);
    expect(document.activeElement).not.toBe(staleFocusable);
    expect(enclosingLayerIdAtSelection(editor)).toBe(IDS.layer1);

    // Redo addLayer restores exact Layer/Paragraph IDs, Presentation config, and re-opens addedLayerId.
    expect(editor.commands.redo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, addedLayerId]);
    expect(findNodePos(editor, addedParaId)).toBeGreaterThan(0);
    expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
      { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
    ]);
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(addedLayerId);
    await expect.poll(() => isActiveLayerInDom(addedLayerId)).toBe(true);
    expect(isInactiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(addedLayerId);

    // Verify selection is usable after redo by inserting text at current selection, then undoing typing.
    editor.view.dispatch(editor.state.tr.insertText("Edited in redone layer"));
    expect(findNodeText(editor, addedParaId)).toBe("Edited in redone layer");
    expect(editor.commands.undo()).toBe(true);
    expect(findNodeText(editor, addedParaId)).toBe("");

    // Undo addLayer back to 1 Layer while addedLayerId is active again.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
    expect(readPresentation(editor)).toBeNull();
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${addedLayerId}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);

    // --- 2. Active duplicateLayer -> undo -> redo (1 -> 2 -> 1 -> 2 Layers, exact IDs & config) ---
    const dupLayerId = EmbeddedNodeIdSchema.parse("urdupl000001");
    const dupParaId = EmbeddedNodeIdSchema.parse("urdupp000001");
    const dupIds = [dupLayerId, dupParaId];
    const duplicated = await duplicateLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      createId: () => dupIds.shift() ?? createEmbeddedNodeId(),
    });
    expect(duplicated.isOk()).toBe(true);
    if (duplicated.isErr()) return;
    expect(duplicated.value.navigation).toEqual({ kind: "reached", id: dupLayerId });
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(dupLayerId);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId]);
    expect(findNodeText(editor, dupParaId)).toBe("Layer 1 body");
    expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
      { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
    ]);
    await expect.poll(() => isActiveLayerInDom(dupLayerId)).toBe(true);
    expect(isInactiveLayerInDom(IDS.layer1)).toBe(true);

    // Undo active duplicateLayer -> removes duplicate & reverts Presentation config without errors.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
    expect(readPresentation(editor)).toBeNull();
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${dupLayerId}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(IDS.layer1);

    // Redo duplicateLayer -> restores exact duplicate IDs, Presentation config, and re-opens dupLayerId.
    expect(editor.commands.redo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId]);
    expect(findNodeText(editor, dupParaId)).toBe("Layer 1 body");
    expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
      { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
    ]);
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(dupLayerId);
    await expect.poll(() => isActiveLayerInDom(dupLayerId)).toBe(true);
    expect(isInactiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(dupLayerId);

    // --- 3. Active deleteLayer (non-first -> preceding sibling fallback) + undo + redo ---
    const thirdLayerId = EmbeddedNodeIdSchema.parse("urthrdl00001");
    const thirdParaId = EmbeddedNodeIdSchema.parse("urthrdp00001");
    const thirdIds = [thirdLayerId, thirdParaId];
    const thirdAdded = await addLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      createId: () => thirdIds.shift() ?? createEmbeddedNodeId(),
    });
    expect(thirdAdded.isOk()).toBe(true);
    if (thirdAdded.isErr()) return;
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId, thirdLayerId]);

    // Navigate to middle Layer (dupLayerId), place caret inside it, then delete it while active.
    await expect(
      navigation.showTarget(dupLayerId, { origin: "document-outline", focusEditor: true }),
    ).resolves.toEqual({ kind: "reached", id: dupLayerId });
    await expect.poll(() => isActiveLayerInDom(dupLayerId)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(dupLayerId);

    const deletedMiddle = deleteLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: dupLayerId },
    });
    expect(deletedMiddle.isOk()).toBe(true);
    if (deletedMiddle.isErr()) return;
    expect(deletedMiddle.value).toMatchObject({
      ownerId: IDS.region1,
      deletedLayerId: dupLayerId,
      deletedIndex: 1,
      openLayerId: IDS.layer1,
      orderedLayerIds: [IDS.layer1, thirdLayerId],
    });
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${dupLayerId}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);
    expect(isInactiveLayerInDom(thirdLayerId)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(IDS.layer1);

    // Undo active deleteLayer -> restores dupLayerId at index 1 and re-opens it via restored caret.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId, thirdLayerId]);
    expect(findNodeText(editor, dupParaId)).toBe("Layer 1 body");
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(dupLayerId);
    await expect.poll(() => isActiveLayerInDom(dupLayerId)).toBe(true);
    expect(isInactiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(dupLayerId);

    // Redo active deleteLayer -> deletes dupLayerId again and falls back to layer1 with usable caret.
    expect(editor.commands.redo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, thirdLayerId]);
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${dupLayerId}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(IDS.layer1);

    // --- 4. Active deleteLayer (first Layer -> following sibling fallback) + undo + redo ---
    const deletedFirst = deleteLayer({
      editor,
      destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
    });
    expect(deletedFirst.isOk()).toBe(true);
    if (deletedFirst.isErr()) return;
    expect(deletedFirst.value).toMatchObject({
      deletedLayerId: IDS.layer1,
      deletedIndex: 0,
      openLayerId: thirdLayerId,
      orderedLayerIds: [thirdLayerId],
    });
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(thirdLayerId);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${IDS.layer1}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(thirdLayerId)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(thirdLayerId);

    // Confirm caret inside fallback Layer is immediately usable for editing.
    editor.view.dispatch(editor.state.tr.insertText("Fallback typed"));
    expect(findNodeText(editor, thirdParaId)).toBe("Fallback typed");
    expect(editor.commands.undo()).toBe(true);
    expect(findNodeText(editor, thirdParaId)).toBe("");

    // Undo deleting first Layer -> restores layer1 and opens it again.
    expect(editor.commands.undo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, thirdLayerId]);
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
    await expect.poll(() => isActiveLayerInDom(IDS.layer1)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(IDS.layer1);

    // Redo deleting first Layer -> removes layer1 and falls back to thirdLayerId again.
    expect(editor.commands.redo()).toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([thirdLayerId]);
    expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(thirdLayerId);
    await expect
      .poll(() => document.querySelector(`[data-node="layer"][data-layer-id="${IDS.layer1}"]`))
      .toBeNull();
    await expect.poll(() => isActiveLayerInDom(thirdLayerId)).toBe(true);
    expect(enclosingLayerIdAtSelection(editor)).toBe(thirdLayerId);

    expect(uncaughtErrors).toEqual([]);
    expect(onDocumentError).not.toHaveBeenCalled();
  });

  it("publishes one coherent post-commit Layer update in mounted CourseDocumentEditor when removing active L2 and selecting non-fallback L3, and across direct view.updateState", async () => {
    await page.viewport(1280, 760);
    const uncaughtErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      uncaughtErrors.push(event.error ?? event.message);
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      uncaughtErrors.push(event.reason);
    };
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    disposers.push(() => {
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    });

    const onDocumentError = vi.fn<(failure: CourseDocumentAuthoringFailure) => void>();
    const onUpdate = vi.fn();
    const mounted = await mountSlideshowCourseDocumentEditor({
      region1Layers: [
        layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Layer 1")]),
        layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Layer 2")]),
        layerJson(IDS.layer3, [paragraphJson(IDS.para3, "Layer 3")]),
      ],
      onDocumentError,
      onUpdate,
    });

    const { editor } = mounted;
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;

    // Activate Layer 2 in real mounted DOM.
    await expect(
      navigation.showTarget(IDS.layer2, { origin: "document-outline", focusEditor: true }),
    ).resolves.toEqual({ kind: "reached", id: IDS.layer2 });
    await expect.poll(() => isActiveLayerInDom(IDS.layer2)).toBe(true);

    const observations: Array<{
      readonly openLayerId: EmbeddedNodeId | null;
      readonly stateLayers: readonly EmbeddedNodeId[];
      readonly treeLayers: readonly EmbeddedNodeId[];
      readonly selectedId: EmbeddedNodeId | null;
      readonly domHasLayer2: boolean;
    }> = [];
    const unsubLayers = layers.subscribe(() => {
      observations.push({
        openLayerId: layers.getOpenLayerId(IDS.region1),
        stateLayers: orderedLayerIds(editor, IDS.region1),
        treeLayers: (tree.getSnapshot().itemById.get(IDS.region1)?.children ?? []).map(
          ({ id }) => id,
        ),
        selectedId: navigation.getSelectionSnapshot().selectedId,
        domHasLayer2:
          document.querySelector(`[data-node="layer"][data-layer-id="${IDS.layer2}"]`) !== null,
      });
    });

    // Simultaneously remove active Layer 2 (fallback would be Layer 1) and move selection into Layer 3.
    const layer2Pos = findNodePos(editor, IDS.layer2);
    const layer2Node = requirePresent(editor.state.doc.nodeAt(layer2Pos));
    const tr = editor.state.tr.delete(layer2Pos, layer2Pos + layer2Node.nodeSize);
    authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [IDS.region1] });
    let para3PosAfterDelete = -1;
    tr.doc.descendants((node, pos) => {
      if (node.attrs["id"] === IDS.para3) {
        para3PosAfterDelete = pos;
        return false;
      }
      return true;
    });
    expect(para3PosAfterDelete).toBeGreaterThan(0);
    tr.setSelection(TextSelection.create(tr.doc, para3PosAfterDelete + 1));

    editor.view.dispatch(tr);

    // Must publish ONCE with final Layer 3 (never transient Layer 1) after editor.state, tree,
    // navigation, and DOM commit (removed Layer 2 DOM already unmounted by ProseMirror!).
    expect(observations).toEqual([
      {
        openLayerId: IDS.layer3,
        stateLayers: [IDS.layer1, IDS.layer3],
        treeLayers: [IDS.layer1, IDS.layer3],
        selectedId: IDS.para3,
        domHasLayer2: false,
      },
    ]);
    await expect.poll(() => isActiveLayerInDom(IDS.layer3)).toBe(true);
    expect(isInactiveLayerInDom(IDS.layer1)).toBe(true);

    // Direct editor.view.updateState inserting a brand-new Layer mounts its real React LayerNodeView cleanly.
    const directLayerId = EmbeddedNodeIdSchema.parse("dirlayb00001");
    const directParaId = EmbeddedNodeIdSchema.parse("dirparb00001");
    const regionPos = findNodePos(editor, IDS.region1);
    const regionNode = requirePresent(editor.state.doc.nodeAt(regionPos));
    const insertedLayer = editor.schema.nodeFromJSON(
      layerJson(directLayerId, [paragraphJson(directParaId, "Direct updateState layer")]),
    );
    const directTr = editor.state.tr.insert(regionPos + regionNode.nodeSize - 1, insertedLayer);
    authorizeExplicitLayerStructuralSteps(directTr, { fromStep: 0, rootIds: [IDS.region1] });
    const directState = editor.state.apply(directTr);
    editor.view.updateState(directState);

    await expect
      .poll(
        () =>
          document.querySelector(`[data-node="layer"][data-layer-id="${directLayerId}"]`) !== null,
      )
      .toBe(true);
    expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer3, directLayerId]);
    expect(isInactiveLayerInDom(directLayerId)).toBe(true);

    unsubLayers();
    expect(uncaughtErrors).toEqual([]);
    expect(onDocumentError).not.toHaveBeenCalled();
  });
});

async function mountSlideshowCourseDocumentEditor(options: {
  readonly region1Layers: readonly JSONContent[];
  readonly onDocumentError: (failure: CourseDocumentAuthoringFailure) => void;
  readonly onUpdate: (...args: unknown[]) => void;
}) {
  const composition = createCoreScaffoldAuthoringComposition();
  const environment = createCourseDocumentAuthoringEnvironment({ composition, editable: true });
  const surface1 = makeSlideSurface(IDS.surface1, IDS.region1, options.region1Layers);
  const surface2 = makeSlideSurface(IDS.surface2, IDS.region2, [
    layerJson(IDS.otherLayer, [paragraphJson(IDS.otherPara, "Slide 2")]),
  ]);
  const baseDoc = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 1",
  });
  const baseCourseDoc = baseDoc.content?.[0];
  if (!baseCourseDoc) throw new Error("Expected courseDocument in slideshow template.");
  const content: JSONContent = {
    type: "doc",
    content: [
      {
        ...baseCourseDoc,
        attrs: {
          ...baseCourseDoc.attrs,
          id: createEmbeddedNodeId(),
        },
        content: [
          { type: "courseSection", attrs: { id: IDS.courseSection, title: "Section 1" } },
          surface1,
          surface2,
        ],
      },
    ],
  };

  const prepared = prepareCourseDocumentAuthoringMount(content, environment);
  if (prepared.status !== "supported" && prepared.status !== "unavailable") {
    throw new Error(
      `Unexpected authoring mount status: ${prepared.status} (${JSON.stringify(prepared)})`,
    );
  }

  let readyEditor: Editor | null = null;
  const renderEditor = (suspended: boolean) => (
    <div
      className="sc-editor-shell"
      data-scroll-model="contained"
      style={{ height: "600px", overflowY: "auto" }}
    >
      <CourseDocumentEditor
        mount={prepared.mount}
        suspended={suspended}
        onReady={(editor) => {
          readyEditor = editor;
        }}
        onDocumentError={options.onDocumentError}
        onUpdate={options.onUpdate}
      />
    </div>
  );

  const rendered = await renderBrowserReact(renderEditor(false));
  disposers.push(() => rendered.unmount());

  await expect.poll(() => readyEditor !== null).toBe(true);
  await waitForElement<HTMLElement>('[data-testid="course-document-editor"]');

  return {
    editor: requirePresent<Editor | null>(readyEditor),
    setSuspended: async (suspended: boolean) => {
      await rendered.rerender(renderEditor(suspended));
    },
  };
}

function makeSlideSurface(
  surfaceId: EmbeddedNodeId,
  regionId: EmbeddedNodeId,
  layers: readonly JSONContent[],
): JSONContent {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected Region in slide surface fixture.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [...layers];
  assignMissingNodeIds(surface);
  return surface;
}

function assignMissingNodeIds(root: JSONContent): void {
  if (root.type !== "text") {
    root.attrs = { ...root.attrs, id: root.attrs?.["id"] ?? createEmbeddedNodeId() };
  }
  for (const child of root.content ?? []) assignMissingNodeIds(child);
}

function layerJson(id: EmbeddedNodeId, content: readonly JSONContent[]): JSONContent {
  return { type: "layer", attrs: { id }, content: [...content] };
}

function paragraphJson(id: EmbeddedNodeId, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

function findNodePos(editor: Editor, id: EmbeddedNodeId): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs["id"] === id) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Node "${id}" not found.`);
  return found;
}

function findNodeText(editor: Editor, id: EmbeddedNodeId): string {
  const pos = findNodePos(editor, id);
  return editor.state.doc.nodeAt(pos)?.textContent ?? "";
}

function orderedLayerIds(editor: Editor, slotId: EmbeddedNodeId): readonly EmbeddedNodeId[] {
  const pos = findNodePos(editor, slotId);
  const slot = editor.state.doc.nodeAt(pos);
  if (!slot) throw new Error(`Slot "${slotId}" not found.`);
  const ids: EmbeddedNodeId[] = [];
  slot.forEach((child) => {
    if (child.type.name === "layer") ids.push(EmbeddedNodeIdSchema.parse(child.attrs["id"]));
  });
  return ids;
}

function readPresentation(editor: Editor): PresentationConfigurationV1 | null {
  const value = editor.state.doc.firstChild?.attrs["presentation"];
  return value === null || value === undefined
    ? null
    : PresentationConfigurationV1Schema.parse(value);
}

async function waitForElement<T extends Element>(selector: string): Promise<T> {
  await expect.poll(() => document.querySelector(selector) !== null, { timeout: 5_000 }).toBe(true);
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Expected element matching "${selector}".`);
  return found;
}

function isActiveLayerInDom(layerId: EmbeddedNodeId): boolean {
  const element = document.querySelector<HTMLElement>(
    `[data-node="layer"][data-layer-id="${layerId}"]`,
  );
  return (
    element !== null &&
    !element.hidden &&
    !element.hasAttribute("hidden") &&
    !element.inert &&
    !element.hasAttribute("inert") &&
    element.getAttribute("data-layer-state") === "active" &&
    element.hasAttribute("data-layer-active")
  );
}

function isInactiveLayerInDom(layerId: EmbeddedNodeId): boolean {
  const element = document.querySelector<HTMLElement>(
    `[data-node="layer"][data-layer-id="${layerId}"]`,
  );
  return (
    element !== null &&
    (element.hidden || element.hasAttribute("hidden")) &&
    element.getAttribute("data-layer-state") === "inactive" &&
    !element.hasAttribute("data-layer-active") &&
    element.getAttribute("aria-hidden") === "true"
  );
}

function enclosingLayerIdAtSelection(editor: Editor): EmbeddedNodeId | null {
  const $from = editor.state.selection.$from;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const ancestor = $from.node(depth);
    if (ancestor.type.name === "layer") {
      return EmbeddedNodeIdSchema.parse(ancestor.attrs["id"]);
    }
  }
  return null;
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a fixture value.");
  return value;
}
