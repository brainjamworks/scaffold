// @vitest-environment jsdom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  McqPrivateAssessmentSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { Editor, Node as TiptapNode, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { undoDepth } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createDocumentTreeDefinitionLookup } from "@/composition/model/document-tree-definition-lookup";
import { projectAuthoringCourseStructure } from "@/document/authoring/course-structure/project-authoring-course-structure";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import {
  getEditorNavigationForEditor,
  type EditorNavigationEnvironment,
} from "@/document/authoring/editor-navigation";
import { createAuthoringEditorNavigationEnvironment } from "@/document/authoring/editor-navigation/authoring-editor-navigation-environment";
import { projectEditorSelection } from "@/document/authoring/editor-navigation/editor-selection-projection";
import { authoringLayerNodeViewProjection } from "./authoring-layer-node-view-projection";
import { MAX_SEMANTIC_LABEL_LENGTH } from "@/document/model/document-tree/semantic-labels";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { authorizeExplicitLayerStructuralSteps } from "@/document/model/layers/layer-editing-policy";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { builtInLayoutDefinitions } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import type { LayoutDefinition } from "@/editor/arrangements/layout/model/layout-definition";
import { createLayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { chartBlockDefinition } from "@/editor/blocks/media/chart/chart-definition";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { ChartBlockDataSchema } from "@/schemas/shared";
import { compilePresentation } from "@/presentation/model";

import {
  addLayer,
  captureLayerAuthoringDestination,
  clearLayer,
  deleteLayer,
  duplicateLayer,
  renameLayer,
  reorderLayer,
  type AddLayerCommandError,
  type DeleteLayerCommandError,
  type DuplicateLayerCommandError,
  type LayerDestination,
  type RenameLayerCommandError,
} from "./layer-authoring-commands";

const IDS = Object.freeze({
  courseSection: EmbeddedNodeIdSchema.parse("csect0000001"),
  surface1: EmbeddedNodeIdSchema.parse("surface00001"),
  surface2: EmbeddedNodeIdSchema.parse("surface00002"),
  region1: EmbeddedNodeIdSchema.parse("region000001"),
  region2: EmbeddedNodeIdSchema.parse("region000002"),
  layer1: EmbeddedNodeIdSchema.parse("layer0000001"),
  layer2: EmbeddedNodeIdSchema.parse("layer0000002"),
  layer3: EmbeddedNodeIdSchema.parse("layer0000003"),
  otherLayer: EmbeddedNodeIdSchema.parse("layer0000099"),
  para1: EmbeddedNodeIdSchema.parse("paragraph001"),
  para2: EmbeddedNodeIdSchema.parse("paragraph002"),
  para3: EmbeddedNodeIdSchema.parse("paragraph003"),
  otherPara: EmbeddedNodeIdSchema.parse("paragraph099"),
  grid1: EmbeddedNodeIdSchema.parse("grid00000001"),
  cell1: EmbeddedNodeIdSchema.parse("cell00000001"),
  cell2: EmbeddedNodeIdSchema.parse("cell00000002"),
  cellLayer1: EmbeddedNodeIdSchema.parse("celllayer001"),
  cellLayer2: EmbeddedNodeIdSchema.parse("celllayer002"),
  cellPara1: EmbeddedNodeIdSchema.parse("cellpara0001"),
  cellPara2: EmbeddedNodeIdSchema.parse("cellpara0002"),
  tabsLayout: EmbeddedNodeIdSchema.parse("tabs00000001"),
  tabsSection: EmbeddedNodeIdSchema.parse("tabsec000001"),
  tabsLayer1: EmbeddedNodeIdSchema.parse("tabslayer001"),
  tabsPara1: EmbeddedNodeIdSchema.parse("tabspara0001"),
  accordionLayout: EmbeddedNodeIdSchema.parse("accord000001"),
  accordionSection: EmbeddedNodeIdSchema.parse("accsec000001"),
  accordionTitle: EmbeddedNodeIdSchema.parse("acctitle0001"),
  accordionTitlePara: EmbeddedNodeIdSchema.parse("acctitlp0001"),
  accordionPanel: EmbeddedNodeIdSchema.parse("accpanel0001"),
  accordionPanelReplacement: EmbeddedNodeIdSchema.parse("accpanel0002"),
  accordionLayer1: EmbeddedNodeIdSchema.parse("acclayer0001"),
  accordionPara1: EmbeddedNodeIdSchema.parse("accpara00001"),
  missingId: EmbeddedNodeIdSchema.parse("missing00001"),
  switch1: EmbeddedDataIdSchema.parse("switch000001"),
  action1: EmbeddedDataIdSchema.parse("action000001"),
});

interface TestSession {
  readonly editor: Editor;
  readonly presentSurface: ReturnType<typeof vi.fn>;
  readonly bringIntoView: ReturnType<typeof vi.fn>;
  readonly changedTransactions: () => number;
}

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
});

describe("checked Layer authoring commands (RIZ-416 4.1)", () => {
  describe("contextual destination capture", () => {
    it("prefers an explicitly selected eligible owner over a nested descendant caret and resolves nearest ancestor otherwise", () => {
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [
            gridJson(IDS.grid1, [
              cellJson(IDS.cell1, [
                layerJson(IDS.cellLayer1, [paragraphJson(IDS.cellPara1, "Cell text")]),
              ]),
              cellJson(IDS.cell2, [
                layerJson(IDS.cellLayer2, [paragraphJson(IDS.cellPara2, "Sibling cell")]),
              ]),
            ]),
          ]),
        ],
      });

      // Caret inside nested Cell paragraph -> nearest eligible ancestor is Cell.
      placeCaretInNode(editor, IDS.cellPara1);
      const fromCellCaret = captureLayerAuthoringDestination(editor);
      expect(fromCellCaret.isOk() && fromCellCaret.value).toEqual({
        ownerId: IDS.cell1,
        ownerType: "cell",
        capturedSlotId: IDS.cell1,
        layerId: IDS.cellLayer1,
        resolution: "nearest-ancestor",
      });

      // Explicitly selecting outer Region via component/outline wins even while caret stays in Cell.
      getEditorNavigationForEditor(editor).reportComponentSelection(IDS.region1);
      const fromExplicitRegion = captureLayerAuthoringDestination(editor);
      expect(fromExplicitRegion.isOk() && fromExplicitRegion.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
        resolution: "explicit-owner",
      });

      // Explicitly selecting Grid (not an eligible owner) resolves to nearest eligible owner ancestor (Region).
      getEditorNavigationForEditor(editor).reportComponentSelection(IDS.grid1);
      const fromGrid = captureLayerAuthoringDestination(editor);
      expect(fromGrid.isOk() && fromGrid.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
        resolution: "nearest-ancestor",
      });

      // Explicitly targeting a specific Layer resolves its logical owner and that exact Layer ID.
      const fromLayerTarget = captureLayerAuthoringDestination(editor, {
        targetId: IDS.cellLayer1,
      });
      expect(fromLayerTarget.isOk() && fromLayerTarget.value).toEqual({
        ownerId: IDS.cell1,
        ownerType: "cell",
        capturedSlotId: IDS.cell1,
        layerId: IDS.cellLayer1,
        resolution: "nearest-ancestor",
      });
    });

    it("captures direct-slot Tabs sections and child-slot Accordion sections with their real physical slot IDs", () => {
      const { editor } = createSlideshowSession({
        region1Layers: [layerJson(IDS.layer1, [tabsJson(), accordionJson()])],
      });

      placeCaretInNode(editor, IDS.tabsPara1);
      const tabsCapture = captureLayerAuthoringDestination(editor);
      expect(tabsCapture.isOk() && tabsCapture.value).toEqual({
        ownerId: IDS.tabsSection,
        ownerType: "section",
        capturedSlotId: IDS.tabsSection,
        layerId: IDS.tabsLayer1,
        resolution: "nearest-ancestor",
      });

      placeCaretInNode(editor, IDS.accordionPara1);
      const accordionCapture = captureLayerAuthoringDestination(editor);
      expect(accordionCapture.isOk() && accordionCapture.value).toEqual({
        ownerId: IDS.accordionSection,
        ownerType: "section",
        capturedSlotId: IDS.accordionPanel,
        layerId: IDS.accordionLayer1,
        resolution: "nearest-ancestor",
      });

      // Caret inside Accordion section title (outside panel/layer) still resolves Section + physical panel slot.
      placeCaretInNode(editor, IDS.accordionTitlePara);
      const accordionTitleCapture = captureLayerAuthoringDestination(editor);
      expect(accordionTitleCapture.isOk() && accordionTitleCapture.value).toEqual({
        ownerId: IDS.accordionSection,
        ownerType: "section",
        capturedSlotId: IDS.accordionPanel,
        layerId: IDS.accordionLayer1,
        resolution: "nearest-ancestor",
      });
    });

    it("returns typed refusals when no eligible owner exists, target is missing, or editor is destroyed", () => {
      const { editor } = createSlideshowSession();

      // Caret inside Surface slide_title (outside any Region/Cell/Section) has no eligible owner.
      let slideTitlePos = -1;
      let slideTitleId: EmbeddedNodeId | null = null;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "slide_title") {
          slideTitlePos = pos;
          slideTitleId = EmbeddedNodeIdSchema.parse(node.attrs["id"]);
          return false;
        }
        return true;
      });
      expect(slideTitlePos).toBeGreaterThan(0);
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, slideTitlePos + 1)),
      );
      const fromSlideTitle = captureLayerAuthoringDestination(editor);
      expect(fromSlideTitle.isErr() && fromSlideTitle.error).toEqual({
        reason: "no-eligible-layer-owner",
        selectedId: slideTitleId,
        selectedNodeType: "slide_title",
      });

      // Surface itself has no eligible Layer owner.
      getEditorNavigationForEditor(editor).reportComponentSelection(IDS.surface1);
      const noOwner = captureLayerAuthoringDestination(editor);
      expect(noOwner.isErr() && noOwner.error).toEqual({
        reason: "no-eligible-layer-owner",
        selectedId: IDS.surface1,
        selectedNodeType: "surface",
      });

      const missingTarget = captureLayerAuthoringDestination(editor, {
        targetId: IDS.missingId,
      });
      expect(missingTarget.isErr() && missingTarget.error).toEqual({
        reason: "target-missing",
        requestedTargetId: IDS.missingId,
      });

      editor.destroy();
      const destroyed = captureLayerAuthoringDestination(editor);
      expect(destroyed.isErr() && destroyed.error).toEqual({ reason: "editor-destroyed" });
    });
  });

  describe("revalidation after focus transfer and typed refusals with zero mutation", () => {
    it("applies to the captured destination after selection/focus moves elsewhere", async () => {
      const { editor, changedTransactions } = createSlideshowSession();
      placeCaretInNode(editor, IDS.para1);
      const captured = captureLayerAuthoringDestination(editor);
      expect(captured.isOk()).toBe(true);
      if (captured.isErr()) return;

      // Simulate focus transfer and selection moving to Surface 2's Region.
      placeCaretInNode(editor, IDS.otherPara);
      expect(getEditorNavigationForEditor(editor).getSelectionSnapshot().selectedId).toBe(
        IDS.otherPara,
      );

      const added = await addLayer({ editor, destination: captured.value });
      expect(added.isOk()).toBe(true);
      if (added.isErr()) return;
      expect(changedTransactions()).toBe(1);
      expect(added.value.ownerId).toBe(IDS.region1);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, added.value.layerId]);
      expect(orderedLayerIds(editor, IDS.region2)).toEqual([IDS.otherLayer]);
    });

    it("refuses read-only, destroyed, missing owner, unsupported owner, owner-type mismatch, changed physical slot, missing Layer, and owner-mismatch Layer with zero mutation", async () => {
      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [accordionJson()]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Second")]),
        ],
      });

      // 1. Unsupported owner
      const unsupported = await addLayer({
        editor,
        destination: { ownerId: IDS.surface1, capturedSlotId: IDS.surface1 },
      });
      expect(unsupported.isErr() && unsupported.error).toEqual({
        reason: "unsupported-owner",
        targetId: IDS.surface1,
        actualNodeType: "surface",
      });

      // 2. Owner missing
      const ownerMissing = await addLayer({
        editor,
        destination: { ownerId: IDS.missingId, capturedSlotId: IDS.missingId },
      });
      expect(ownerMissing.isErr() && ownerMissing.error).toEqual({
        reason: "owner-missing",
        requestedOwnerId: IDS.missingId,
      });

      // 3. Owner type changed
      const ownerTypeChanged = renameLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          ownerType: "cell",
          capturedSlotId: IDS.region1,
          layerId: IDS.layer1,
        },
        label: "Renamed",
      });
      expect(ownerTypeChanged.isErr() && ownerTypeChanged.error).toEqual({
        reason: "owner-type-changed",
        ownerId: IDS.region1,
        expectedOwnerType: "cell",
        actualOwnerType: "region",
      });

      // 4. Captured physical slot changed after a real document edit replaces the Accordion panel slot ID
      const staleSlotCapture = captureLayerAuthoringDestination(editor, {
        targetId: IDS.accordionSection,
      });
      expect(staleSlotCapture.isOk()).toBe(true);
      if (staleSlotCapture.isErr()) return;
      expect(staleSlotCapture.value.capturedSlotId).toBe(IDS.accordionPanel);

      const panelBefore = findNodeById(editor.state.doc, IDS.accordionPanel);
      const replacePanelTr = editor.state.tr.replaceWith(
        panelBefore.pos,
        panelBefore.pos + panelBefore.node.nodeSize,
        editor.state.schema.nodeFromJSON({
          type: "accordion_section_panel",
          attrs: { id: IDS.accordionPanelReplacement },
          content: [
            layerJson(IDS.accordionLayer1, [paragraphJson(IDS.accordionPara1, "Replaced panel")]),
          ],
        }),
      );
      authorizeExplicitLayerStructuralSteps(replacePanelTr, {
        fromStep: 0,
        rootIds: [IDS.accordionSection],
      });
      editor.view.dispatch(replacePanelTr);
      const afterPanelReplace = editor.getJSON();
      const txCountAfterPanelReplace = changedTransactions();

      const staleSlotResult = await addLayer({
        editor,
        destination: staleSlotCapture.value,
      });
      expect(staleSlotResult.isErr() && staleSlotResult.error).toEqual({
        reason: "captured-slot-changed",
        ownerId: IDS.accordionSection,
        capturedSlotId: IDS.accordionPanel,
        currentSlotId: IDS.accordionPanelReplacement,
      });
      expect(
        renameLayer({ editor, destination: staleSlotCapture.value, label: "Stale" }),
      ).toMatchObject({
        error: {
          reason: "captured-slot-changed",
          ownerId: IDS.accordionSection,
          capturedSlotId: IDS.accordionPanel,
          currentSlotId: IDS.accordionPanelReplacement,
        },
      });
      expect(changedTransactions()).toBe(txCountAfterPanelReplace);
      expect(editor.getJSON()).toEqual(afterPanelReplace);

      // 5. Layer missing
      const layerMissing = deleteLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: IDS.missingId,
        },
      });
      expect(layerMissing.isErr() && layerMissing.error).toEqual({
        reason: "layer-missing",
        requestedLayerId: IDS.missingId,
      });

      // 6. Layer belongs to another owner
      const ownerMismatch = clearLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: IDS.otherLayer,
        },
      });
      expect(ownerMismatch.isErr() && ownerMismatch.error).toEqual({
        reason: "layer-owner-mismatch",
        layerId: IDS.otherLayer,
        expectedOwnerId: IDS.region1,
        actualOwnerId: IDS.region2,
      });

      // 7. Read-only editor across every mutating command
      editor.setEditable(false);
      const validLayerDest: LayerDestination = {
        ownerId: IDS.region1,
        ownerType: "region",
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
      };
      expect((await addLayer({ editor, destination: validLayerDest })).isErr()).toBe(true);
      expect(renameLayer({ editor, destination: validLayerDest, label: "New" })).toMatchObject({
        error: { reason: "editor-read-only" },
      });
      expect(
        reorderLayer({
          editor,
          destination: validLayerDest,
          target: { kind: "direction", direction: "later" },
        }),
      ).toMatchObject({ error: { reason: "editor-read-only" } });
      expect(deleteLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-read-only" },
      });
      expect(clearLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-read-only" },
      });
      expect(await duplicateLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-read-only" },
      });

      expect(changedTransactions()).toBe(txCountAfterPanelReplace);
      expect(editor.getJSON()).toEqual(afterPanelReplace);

      // 8. Destroyed editor across every mutating command
      editor.destroy();
      expect(await addLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-destroyed" },
      });
      expect(renameLayer({ editor, destination: validLayerDest, label: "New" })).toMatchObject({
        error: { reason: "editor-destroyed" },
      });
      expect(
        reorderLayer({
          editor,
          destination: validLayerDest,
          target: { kind: "index", index: 1 },
        }),
      ).toMatchObject({ error: { reason: "editor-destroyed" } });
      expect(deleteLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-destroyed" },
      });
      expect(clearLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-destroyed" },
      });
      expect(await duplicateLayer({ editor, destination: validLayerDest })).toMatchObject({
        error: { reason: "editor-destroyed" },
      });
    });

    it("enforces discriminated error variants at the type level", () => {
      expectTypeOf<AddLayerCommandError>().toMatchTypeOf<{ readonly reason: string }>();
      expectTypeOf<RenameLayerCommandError>().toMatchTypeOf<{ readonly reason: string }>();
      expectTypeOf<DeleteLayerCommandError>().toMatchTypeOf<{ readonly reason: string }>();

      // @ts-expect-error required facts cannot be omitted on last-layer-cannot-be-deleted
      const badDeleteError: DeleteLayerCommandError = {
        reason: "last-layer-cannot-be-deleted",
        ownerId: IDS.region1,
      };
      expect(badDeleteError).toBeDefined();
    });
  });

  describe("addLayer", () => {
    it("appends a blank Layer with empty paragraph, atomically prepares Slideshow Presentation config for the 2nd Layer with original initial choice, opens via navigation, and undoes/redoes in one history entry", async () => {
      const { editor, changedTransactions } = createSlideshowSession({
        presentation: null,
      });
      const initialLayerBefore = findNodeById(editor.state.doc, IDS.layer1).node.toJSON();
      expect(readPresentation(editor)).toBeNull();

      const newLayerId = EmbeddedNodeIdSchema.parse("newlayer0001");
      const newParagraphId = EmbeddedNodeIdSchema.parse("newpara00001");
      const generated = [newLayerId, newParagraphId];

      const result = await addLayer({
        editor,
        destination: { ownerId: IDS.region1, ownerType: "region", capturedSlotId: IDS.region1 },
        createId: () => generated.shift() ?? createEmbeddedNodeId(),
      });

      expect(result.isOk()).toBe(true);
      if (result.isErr()) return;
      expect(changedTransactions()).toBe(1);
      expect(result.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        layerId: newLayerId,
        paragraphId: newParagraphId,
        orderedLayerIds: [IDS.layer1, newLayerId],
        presentationUpdated: true,
        navigation: { kind: "reached", id: newLayerId },
      });

      // Original Layer IDs and content preserved verbatim.
      expect(findNodeById(editor.state.doc, IDS.layer1).node.toJSON()).toEqual(initialLayerBefore);
      // Appended Layer is a blank Layer with one valid empty paragraph.
      const addedLayerNode = findNodeById(editor.state.doc, newLayerId).node;
      expect(addedLayerNode.childCount).toBe(1);
      expect(addedLayerNode.firstChild?.type.name).toBe("paragraph");
      expect(addedLayerNode.firstChild?.attrs["id"]).toBe(newParagraphId);
      expect(addedLayerNode.firstChild?.textContent).toBe("");

      // Presentation config established atomically with all-Surface coverage, defaults, original initial choice, zero switches/duration change.
      expect(readPresentation(editor)).toEqual({
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 0,
            layerTracks: [{ ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] }],
            actions: [],
          },
          {
            surfaceId: IDS.surface2,
            durationMs: 0,
            layerTracks: [],
            actions: [],
          },
        ],
      });

      // Explicitly opened via navigation.
      const navigation = getEditorNavigationForEditor(editor);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(newLayerId);
      expect(navigation.getSelectionSnapshot().selectedId).toBe(newLayerId);

      // Adding a 3rd Layer does not alter Presentation config.
      const thirdResult = await addLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(thirdResult.isOk()).toBe(true);
      if (thirdResult.isErr()) return;
      expect(thirdResult.value.presentationUpdated).toBe(false);
      expect(changedTransactions()).toBe(2);

      // Undo 3rd Layer.
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, newLayerId]);

      // Undo 2nd Layer in ONE canonical history step (removes both Layer AND prepared Presentation config).
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
      expect(readPresentation(editor)).toBeNull();
      expect(findNodeById(editor.state.doc, IDS.layer1).node.toJSON()).toEqual(initialLayerBefore);

      // Redo restores exact original generated IDs AND Presentation config.
      expect(editor.commands.redo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, newLayerId]);
      expect(findNodeById(editor.state.doc, newLayerId).node.firstChild?.attrs["id"]).toBe(
        newParagraphId,
      );
      expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
        { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
      ]);
    });

    it("preserves existing Presentation durations, actions, and tracks when adding a 2nd Layer to another owner, and refuses stale Surface coverage with zero mutation", async () => {
      const existingPresentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: true,
        allowPrevious: false,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 4_000,
            layerTracks: [],
            actions: [
              {
                kind: "manual-wait",
                id: IDS.action1,
                atMs: 1_000,
                isEnabled: true,
                boundary: "before-actions",
              },
            ],
          },
          {
            surfaceId: IDS.surface2,
            durationMs: 2_500,
            layerTracks: [],
            actions: [],
          },
        ],
      };
      const { editor } = createSlideshowSession({ presentation: existingPresentation });

      const added = await addLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(added.isOk()).toBe(true);
      expect(readPresentation(editor)).toEqual({
        ...existingPresentation,
        surfaces: [
          {
            ...requirePresent(existingPresentation.surfaces[0]),
            layerTracks: [{ ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] }],
          },
          requirePresent(existingPresentation.surfaces[1]),
        ],
      });

      // Stale surface coverage refusal (missing surface2 in presentation config).
      const staleSession = createSlideshowSession({
        presentation: {
          schemaVersion: 1,
          autoAdvance: false,
          allowPrevious: true,
          surfaces: [{ surfaceId: IDS.surface1, durationMs: 1_000, layerTracks: [], actions: [] }],
        },
      });
      const beforeStale = staleSession.editor.getJSON();
      const staleResult = await addLayer({
        editor: staleSession.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(staleResult.isErr() && staleResult.error).toEqual({
        reason: "surface-coverage-stale",
        configuredSurfaceIds: [IDS.surface1],
        currentSurfaceIds: [IDS.surface1, IDS.surface2],
      });
      expect(staleSession.changedTransactions()).toBe(0);
      expect(staleSession.editor.getJSON()).toEqual(beforeStale);
    });

    it("succeeds across real Grid Cell, direct-slot Tabs Section, and child-slot Accordion Section owners and leaves Page mode presentation null", async () => {
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [
            gridJson(IDS.grid1, [
              cellJson(IDS.cell1, [
                layerJson(IDS.cellLayer1, [paragraphJson(IDS.cellPara1, "Cell")]),
              ]),
            ]),
          ]),
          layerJson(IDS.layer2, [tabsJson()]),
          layerJson(IDS.layer3, [accordionJson()]),
        ],
        presentation: {
          schemaVersion: 1,
          autoAdvance: false,
          allowPrevious: true,
          surfaces: [
            {
              surfaceId: IDS.surface1,
              durationMs: 0,
              layerTracks: [{ ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] }],
              actions: [],
            },
            { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
          ],
        },
      });

      const cellAdd = await addLayer({
        editor,
        destination: { ownerId: IDS.cell1, ownerType: "cell", capturedSlotId: IDS.cell1 },
      });
      const tabsAdd = await addLayer({
        editor,
        destination: {
          ownerId: IDS.tabsSection,
          ownerType: "section",
          capturedSlotId: IDS.tabsSection,
        },
      });
      const accordionAdd = await addLayer({
        editor,
        destination: {
          ownerId: IDS.accordionSection,
          ownerType: "section",
          capturedSlotId: IDS.accordionPanel,
        },
      });

      expect(cellAdd.isOk() && tabsAdd.isOk() && accordionAdd.isOk()).toBe(true);
      if (cellAdd.isErr() || tabsAdd.isErr() || accordionAdd.isErr()) return;

      expect(orderedLayerIds(editor, IDS.cell1)).toEqual([IDS.cellLayer1, cellAdd.value.layerId]);
      expect(orderedLayerIds(editor, IDS.tabsSection)).toEqual([
        IDS.tabsLayer1,
        tabsAdd.value.layerId,
      ]);
      expect(orderedLayerIds(editor, IDS.accordionPanel)).toEqual([
        IDS.accordionLayer1,
        accordionAdd.value.layerId,
      ]);

      // All three logical owners registered cleanly on Surface 1's layerTracks (Accordion uses logical Section ID, NOT panel ID!).
      expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
        { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
        { ownerId: IDS.cell1, initialLayerId: IDS.cellLayer1, switches: [] },
        { ownerId: IDS.tabsSection, initialLayerId: IDS.tabsLayer1, switches: [] },
        { ownerId: IDS.accordionSection, initialLayerId: IDS.accordionLayer1, switches: [] },
      ]);

      // Page mode never writes Slideshow presentation config.
      const pageSession = createPageSession();
      const pageAdd = await addLayer({
        editor: pageSession.editor,
        destination: { ownerId: IDS.region1, ownerType: "region", capturedSlotId: IDS.region1 },
      });
      expect(pageAdd.isOk()).toBe(true);
      if (pageAdd.isOk()) expect(pageAdd.value.presentationUpdated).toBe(false);
      expect(readPresentation(pageSession.editor)).toBeNull();
    });

    it("keeps a committed Layer addition independent of subsequent interrupted navigation", async () => {
      let resolveBringIntoView = (): void => undefined;
      const bringIntoViewPending = new Promise<void>((resolve) => {
        resolveBringIntoView = resolve;
      });
      const session = createSlideshowSession({
        bringIntoViewImpl: async () => {
          await bringIntoViewPending;
        },
      });

      const addPromise = addLayer({
        editor: session.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });

      // Mutation is already committed before async scroll settles; interrupt navigation mid-flight!
      getEditorNavigationForEditor(session.editor).reportComponentSelection(IDS.otherPara);
      resolveBringIntoView();

      const result = await addPromise;
      expect(result.isOk()).toBe(true);
      if (result.isErr()) return;
      expect(result.value.navigation).toEqual({
        kind: "interrupted",
        id: result.value.layerId,
      });
      expect(orderedLayerIds(session.editor, IDS.region1)).toEqual([
        IDS.layer1,
        result.value.layerId,
      ]);
      expect(readPresentation(session.editor)?.surfaces[0]?.layerTracks).toEqual([
        { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
      ]);

      // Already-aborted signal also interrupts navigation without reverting the committed Layer.
      const aborted = new AbortController();
      aborted.abort();
      const second = await addLayer({
        editor: session.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
        signal: aborted.signal,
      });
      expect(second.isOk()).toBe(true);
      if (second.isErr()) return;
      expect(second.value.navigation).toEqual({
        kind: "interrupted",
        id: second.value.layerId,
      });
      expect(orderedLayerIds(session.editor, IDS.region1)).toHaveLength(3);
    });
  });

  describe("renameLayer", () => {
    it("returns a typed refusal even when a filtered rename triggers an unrelated update", () => {
      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")])],
      });
      const destination = {
        ownerId: IDS.region1,
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
      };
      const before = editor.state.doc;
      const historyBefore = undoDepth(editor.state);
      editor.registerPlugin(
        new Plugin({
          filterTransaction: (tr) => !tr.docChanged || tr.getMeta("unrelatedUpdate") === true,
        }),
      );
      expect(renameLayer({ editor, destination, label: "  Refused  " })).toMatchObject({
        error: {
          reason: "rename-transaction-rejected",
          ownerId: IDS.region1,
          layerId: IDS.layer1,
          label: "Refused",
        },
      });
      expect(editor.state.doc).toBe(before);
      expect(changedTransactions()).toBe(0);
      expect(undoDepth(editor.state)).toBe(historyBefore);

      editor.on("beforeTransaction", ({ transaction }: { transaction: Transaction }) => {
        if (!transaction.docChanged) return;
        if (transaction.getMeta("unrelatedUpdate") === true) return;
        const { pos } = findNodeById(editor.state.doc, IDS.para1);
        editor.view.dispatch(
          editor.state.tr
            .insertText("!", pos + 1)
            .setMeta("unrelatedUpdate", true)
            .setMeta("addToHistory", false),
        );
      });
      expect(renameLayer({ editor, destination, label: "Refused again" }).isErr()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("!First");
      expect(findNodeById(editor.state.doc, IDS.layer1).node.attrs["semanticLabel"]).toBeNull();
      expect(undoDepth(editor.state)).toBe(historyBefore);
    });

    it("propagates an unexpected transaction filter exception", () => {
      const { editor } = createSlideshowSession({
        region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")])],
      });
      const destination = {
        ownerId: IDS.region1,
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
      };
      const defect = new Error("Unexpected filter defect");
      editor.registerPlugin(
        new Plugin({
          filterTransaction: (tr) => {
            if (tr.docChanged) throw defect;
            return true;
          },
        }),
      );
      const on = vi.spyOn(editor, "on");
      const off = vi.spyOn(editor, "off");
      const rename = vi.fn(() => renameLayer({ editor, destination, label: "New label" }));
      expect(rename).toThrow(defect);
      expect(rename.mock.results[0]?.value).toBe(defect);
      expect(on).toHaveBeenCalledWith("transaction", expect.any(Function));
      expect(off).toHaveBeenCalledWith("transaction", on.mock.calls[0]?.[1]);
    });

    it("throws if an appended transaction replaces the requested label", () => {
      const { editor } = createSlideshowSession({
        region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")])],
      });
      const destination = {
        ownerId: IDS.region1,
        capturedSlotId: IDS.region1,
        layerId: IDS.layer1,
      };
      editor.registerPlugin(
        new Plugin({
          appendTransaction: (transactions, _before, state) => {
            if (!transactions.some((tr) => tr.docChanged)) return null;
            const { pos } = findNodeById(state.doc, IDS.layer1);
            const tr = state.tr.setNodeAttribute(pos, "semanticLabel", "Replacement");
            authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [IDS.layer1] });
            return tr;
          },
        }),
      );
      expect(() => renameLayer({ editor, destination, label: "Requested" })).toThrow(
        /did not retain the requested label/,
      );
      expect(findNodeById(editor.state.doc, IDS.layer1).node.attrs["semanticLabel"]).toBe(
        "Replacement",
      );
    });

    it("updates only semanticLabel (including on hidden Layers), clears blank labels, refuses overlong labels, and undoes/redoes cleanly", () => {
      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Hidden second")]),
        ],
      });
      const navigation = getEditorNavigationForEditor(editor);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);

      const hiddenDest: LayerDestination = {
        ownerId: IDS.region1,
        capturedSlotId: IDS.region1,
        layerId: IDS.layer2,
      };

      // Rename hidden Layer 2 without changing open Layer or content.
      const renamed = renameLayer({
        editor,
        destination: hiddenDest,
        label: "  Reveal   answer  ",
      });
      expect(renamed.isOk() && renamed.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        layerId: IDS.layer2,
        label: "Reveal answer",
        changed: true,
      });
      expect(changedTransactions()).toBe(1);
      expect(findNodeById(editor.state.doc, IDS.layer2).node.attrs["semanticLabel"]).toBe(
        "Reveal answer",
      );
      expect(findNodeById(editor.state.doc, IDS.para2).node.textContent).toBe("Hidden second");
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
      expect(getDocumentTreeForEditor(editor).getSnapshot().itemById.get(IDS.layer2)?.label).toBe(
        "Reveal answer",
      );

      // No-op when normalized label matches.
      const noop = renameLayer({ editor, destination: hiddenDest, label: "Reveal answer" });
      expect(noop.isOk() && noop.value.changed).toBe(false);
      expect(changedTransactions()).toBe(1);

      // Overlong label refused with required facts and zero mutation.
      const overlongLabel = "A".repeat(MAX_SEMANTIC_LABEL_LENGTH + 3);
      const tooLong = renameLayer({ editor, destination: hiddenDest, label: overlongLabel });
      expect(tooLong.isErr() && tooLong.error).toEqual({
        reason: "label-too-long",
        ownerId: IDS.region1,
        layerId: IDS.layer2,
        maxLength: MAX_SEMANTIC_LABEL_LENGTH,
        actualLength: MAX_SEMANTIC_LABEL_LENGTH + 3,
      });
      expect(changedTransactions()).toBe(1);

      // Blank label clears override back to null (default Layer 2 label in Document Tree).
      const cleared = renameLayer({ editor, destination: hiddenDest, label: "   \n  " });
      expect(cleared.isOk() && cleared.value).toMatchObject({ label: null, changed: true });
      expect(findNodeById(editor.state.doc, IDS.layer2).node.attrs["semanticLabel"]).toBeNull();
      expect(getDocumentTreeForEditor(editor).getSnapshot().itemById.get(IDS.layer2)?.label).toBe(
        "Layer 2",
      );

      // Undo/redo restores label history cleanly.
      expect(editor.commands.undo()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.layer2).node.attrs["semanticLabel"]).toBe(
        "Reveal answer",
      );
      expect(editor.commands.undo()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.layer2).node.attrs["semanticLabel"]).toBeNull();
      expect(editor.commands.redo()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.layer2).node.attrs["semanticLabel"]).toBe(
        "Reveal answer",
      );
    });
  });

  describe("reorderLayer", () => {
    it("throws for a filtered reorder even when an unrelated write lands, then allows retry", () => {
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Second")]),
        ],
      });
      const reorder = () =>
        reorderLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
          target: { kind: "index", index: 0 },
        });
      const filterKey = new PluginKey("reject-layer-reorder");
      const filter = new Plugin({
        key: filterKey,
        filterTransaction: (tr) => !tr.docChanged || tr.getMeta("unrelatedUpdate") === true,
      });
      editor.registerPlugin(filter);
      const writeUnrelatedText = ({ transaction }: { transaction: Transaction }) => {
        if (!transaction.docChanged || transaction.getMeta("unrelatedUpdate") === true) return;
        const { pos } = findNodeById(editor.state.doc, IDS.para1);
        editor.view.dispatch(
          editor.state.tr
            .insertText("!", pos + 1)
            .setMeta("unrelatedUpdate", true)
            .setMeta("addToHistory", false),
        );
      };
      editor.on("beforeTransaction", writeUnrelatedText);
      const on = vi.spyOn(editor, "on");
      const off = vi.spyOn(editor, "off");
      const historyBefore = undoDepth(editor.state);

      expect(reorder).toThrow(
        "Authorized Layer authoring transaction was unexpectedly filtered out.",
      );
      expect(on).toHaveBeenCalledWith("transaction", expect.any(Function));
      expect(off).toHaveBeenCalledWith("transaction", on.mock.calls[0]?.[1]);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2]);
      expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("!First");
      expect(undoDepth(editor.state)).toBe(historyBefore);

      editor.off("beforeTransaction", writeUnrelatedText);
      editor.unregisterPlugin(filterKey);
      expect(reorder().isOk()).toBe(true);
      expect(on).toHaveBeenCalledTimes(2);
      expect(off).toHaveBeenCalledWith("transaction", on.mock.calls[1]?.[1]);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1]);
      expect(undoDepth(editor.state)).toBe(historyBefore + 1);
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2]);
      expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("!First");
    });

    it("reorders Layers by index or direction while preserving Presentation initialLayerId, open Layer, selection, and IDs", () => {
      const presentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 3_000,
            layerTracks: [
              {
                ownerId: IDS.region1,
                initialLayerId: IDS.layer1,
                switches: [{ id: IDS.switch1, atMs: 1_000, layerId: IDS.layer2 }],
              },
            ],
            actions: [],
          },
          { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
        ],
      };
      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "One")], "First"),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Two")], "Second"),
          layerJson(IDS.layer3, [paragraphJson(IDS.para3, "Three")], "Third"),
        ],
        presentation,
      });

      // Open Layer 2 and place caret inside it before moving it to index 0.
      const navigation = getEditorNavigationForEditor(editor);
      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        IDS.layer2,
      );
      placeCaretInNode(editor, IDS.para2);

      const moveToStart = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
        target: { kind: "index", index: 0 },
      });
      expect(moveToStart.isOk() && moveToStart.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        layerId: IDS.layer2,
        previousIndex: 1,
        index: 0,
        orderedLayerIds: [IDS.layer2, IDS.layer1, IDS.layer3],
        changed: true,
      });
      expect(changedTransactions()).toBe(1);
      // Initial Layer choice in Presentation is preserved untouched!
      expect(readPresentation(editor)).toEqual(presentation);
      // Open Layer and caret stay on Layer 2.
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer2);
      expect(findNodeById(editor.state.doc, IDS.para2).node.textContent).toBe("Two");

      // Move later via direction.
      const moveLater = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
        target: { kind: "direction", direction: "later" },
      });
      expect(moveLater.isOk() && moveLater.value).toMatchObject({
        previousIndex: 0,
        index: 1,
        orderedLayerIds: [IDS.layer1, IDS.layer2, IDS.layer3],
      });

      // Boundary and out-of-range refusals.
      const atStartBoundary = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        target: { kind: "direction", direction: "earlier" },
      });
      expect(atStartBoundary.isErr() && atStartBoundary.error).toEqual({
        reason: "layer-reorder-boundary",
        ownerId: IDS.region1,
        layerId: IDS.layer1,
        direction: "earlier",
        currentIndex: 0,
        layerCount: 3,
      });

      const invalidIndex = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        target: { kind: "index", index: 5 },
      });
      expect(invalidIndex.isErr() && invalidIndex.error).toEqual({
        reason: "invalid-layer-order-index",
        ownerId: IDS.region1,
        layerId: IDS.layer1,
        targetIndex: 5,
        layerCount: 3,
      });

      // Same index is a no-op with zero transactions.
      const sameIndex = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
        target: { kind: "index", index: 1 },
      });
      expect(sameIndex.isOk() && sameIndex.value.changed).toBe(false);
      expect(changedTransactions()).toBe(2);

      // Undo/redo restores order and original IDs in one step each.
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1, IDS.layer3]);
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2, IDS.layer3]);
      expect(editor.commands.redo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1, IDS.layer3]);
    });
  });

  describe("deleteLayer", () => {
    it("refuses deleting the last Layer with required facts and zero mutation", () => {
      const { editor, changedTransactions } = createSlideshowSession();
      const before = editor.getJSON();

      const result = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });

      expect(result.isErr() && result.error).toEqual({
        reason: "last-layer-cannot-be-deleted",
        ownerId: IDS.region1,
        layerId: IDS.layer1,
      });
      expect(changedTransactions()).toBe(0);
      expect(editor.getJSON()).toEqual(before);
    });

    it("falls back to preceding Layer when deleting an open non-first Layer, else following Layer when deleting open first Layer, and retains broken Presentation references for diagnostics", () => {
      const presentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 3_000,
            layerTracks: [
              {
                ownerId: IDS.region1,
                initialLayerId: IDS.layer1,
                switches: [{ id: IDS.switch1, atMs: 1_000, layerId: IDS.layer2 }],
              },
            ],
            actions: [
              {
                kind: "animate",
                id: IDS.action1,
                targetId: IDS.para2,
                atMs: 500,
                isEnabled: true,
                visual: { kind: "reveal", transition: { kind: "instant" } },
              },
            ],
          },
          { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
        ],
      };
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Second")]),
          layerJson(IDS.layer3, [paragraphJson(IDS.para3, "Third")]),
        ],
        presentation,
      });
      const navigation = getEditorNavigationForEditor(editor);

      // Open middle Layer 2 with caret inside it; deleting open Layer 2 MUST fall back to preceding Layer 1 (NOT Layer 3!).
      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        IDS.layer2,
      );
      placeCaretInNode(editor, IDS.para2);

      const deletedMiddle = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(deletedMiddle.isOk() && deletedMiddle.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        deletedLayerId: IDS.layer2,
        deletedIndex: 1,
        openLayerId: IDS.layer1,
        orderedLayerIds: [IDS.layer1, IDS.layer3],
      });
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);

      // Broken switch and action references to Layer 2 / para2 are RETAINED without silent retarget!
      expect(readPresentation(editor)).toEqual(presentation);

      // Now open first Layer 1 (initialLayerId!) with caret inside it; deleting it MUST fall back to following Layer 3.
      placeCaretInNode(editor, IDS.para1);
      const deletedFirst = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });
      expect(deletedFirst.isOk() && deletedFirst.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        deletedLayerId: IDS.layer1,
        deletedIndex: 0,
        openLayerId: IDS.layer3,
        orderedLayerIds: [IDS.layer3],
      });
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer3);

      // Broken initialLayerId, switch, AND action references all remain retained and surfaced by Presentation compiler!
      expect(readPresentation(editor)).toEqual(presentation);
      const compiled = compilePresentation({
        configuration: readPresentation(editor),
        courseStructure: requireSlideshowCourseStructure(editor),
        semanticSnapshot: getDocumentTreeForEditor(editor).getSnapshot(),
        controlCapabilities: getDocumentTreeForEditor(editor).getControlCapabilities(),
      });
      expect(compiled.isOk()).toBe(true);
      if (compiled.isOk()) {
        expect(compiled.value.diagnostics).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              reason: "initial-layer-not-owned",
              ownerId: IDS.region1,
              layerId: IDS.layer1,
            }),
            expect.objectContaining({
              reason: "switch-layer-not-owned",
              ownerId: IDS.region1,
              switchId: IDS.switch1,
              layerId: IDS.layer2,
            }),
            expect.objectContaining({
              reason: "referenced-target-missing",
              targetId: IDS.para2,
            }),
          ]),
        );
      }

      // Undo both deletes restores original Layers with original IDs, healing compilation!
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer3]);
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2, IDS.layer3]);
      const healed = compilePresentation({
        configuration: readPresentation(editor),
        courseStructure: requireSlideshowCourseStructure(editor),
        semanticSnapshot: getDocumentTreeForEditor(editor).getSnapshot(),
        controlCapabilities: getDocumentTreeForEditor(editor).getControlCapabilities(),
      });
      expect(healed.isOk() && healed.value.diagnostics).toEqual([]);
    });
  });

  describe("clearLayer", () => {
    it("explicitly replaces Layer body with a valid empty paragraph while retaining Layer identity, label, and external references", () => {
      const presentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 2_000,
            layerTracks: [],
            actions: [
              {
                kind: "animate",
                id: IDS.action1,
                targetId: IDS.para1,
                atMs: 500,
                isEnabled: true,
                visual: { kind: "reveal", transition: { kind: "instant" } },
              },
            ],
          },
          { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
        ],
      };
      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [
          layerJson(
            IDS.layer1,
            [
              paragraphJson(IDS.para1, "Original paragraph"),
              paragraphJson(IDS.para2, "Second paragraph"),
            ],
            "Primary body",
          ),
        ],
        presentation,
      });
      placeCaretInNode(editor, IDS.para1);

      const clearedParagraphId = EmbeddedNodeIdSchema.parse("clearedp0001");
      const cleared = clearLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        createId: () => clearedParagraphId,
      });

      expect(cleared.isOk() && cleared.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        layerId: IDS.layer1,
        paragraphId: clearedParagraphId,
      });
      expect(changedTransactions()).toBe(1);

      const layerNode = findNodeById(editor.state.doc, IDS.layer1).node;
      expect(layerNode.attrs["id"]).toBe(IDS.layer1);
      expect(layerNode.attrs["semanticLabel"]).toBe("Primary body");
      expect(layerNode.childCount).toBe(1);
      expect(layerNode.firstChild?.type.name).toBe("paragraph");
      expect(layerNode.firstChild?.attrs["id"]).toBe(clearedParagraphId);
      expect(layerNode.firstChild?.textContent).toBe("");
      // External reference to deleted inner paragraph is retained for diagnostics.
      expect(readPresentation(editor)).toEqual(presentation);

      // Undo restores original multi-paragraph body with original IDs; Redo re-clears with exact same paragraph ID.
      expect(editor.commands.undo()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.layer1).node.childCount).toBe(2);
      expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Original paragraph");
      expect(editor.commands.redo()).toBe(true);
      expect(findNodeById(editor.state.doc, IDS.layer1).node.firstChild?.attrs["id"]).toBe(
        clearedParagraphId,
      );
    });
  });

  describe("duplicateLayer", () => {
    it("regenerates Layer, descendant, and registered owner private Data identities via existing rewrite without copying timing, opens via navigation, and undoes/redoes in one history entry", async () => {
      const mcq: JSONContent = requirePresent(mcqBlockDefinition.insert).content();
      assignMissingNodeIds(mcq);
      const mcqId = EmbeddedNodeIdSchema.parse(mcq.attrs?.["id"]);
      const origAssessment = McqPrivateAssessmentSchema.parse(mcq.attrs?.["assessment"]);
      const origCorrectOptionId = EmbeddedNodeIdSchema.parse(origAssessment["correctOptionId"]);

      const presentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 4_000,
            layerTracks: [
              {
                ownerId: IDS.region1,
                initialLayerId: IDS.layer1,
                switches: [{ id: IDS.switch1, atMs: 1_500, layerId: IDS.layer2 }],
              },
            ],
            actions: [
              {
                kind: "animate",
                id: IDS.action1,
                targetId: IDS.para1,
                atMs: 2_000,
                isEnabled: true,
                visual: { kind: "reveal", transition: { kind: "instant" } },
              },
            ],
          },
          { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
        ],
      };

      const { editor, changedTransactions } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")]),
          layerJson(IDS.layer2, [mcq], "Quiz layer"),
        ],
        presentation,
      });

      const duplicated = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });

      expect(duplicated.isOk()).toBe(true);
      if (duplicated.isErr()) return;
      expect(changedTransactions()).toBe(1);
      const dupLayerId = duplicated.value.layerId;
      expect(dupLayerId).not.toBe(IDS.layer2);
      expect(duplicated.value).toEqual({
        ownerId: IDS.region1,
        ownerType: "region",
        slotId: IDS.region1,
        sourceLayerId: IDS.layer2,
        layerId: dupLayerId,
        orderedLayerIds: [IDS.layer1, IDS.layer2, dupLayerId],
        presentationUpdated: false,
        navigation: { kind: "reached", id: dupLayerId },
      });

      // All node IDs and MCQ private problemId/correctOptionId are regenerated and internally consistent.
      const originalIds = collectNodeIds(findNodeById(editor.state.doc, IDS.layer2).node);
      const duplicateLayerNode = findNodeById(editor.state.doc, dupLayerId).node;
      const duplicateIds = collectNodeIds(duplicateLayerNode);
      expect(duplicateIds.size).toBe(originalIds.size);
      for (const id of originalIds) expect(duplicateIds.has(id)).toBe(false);

      const originalMcq = findNodeById(editor.state.doc, mcqId).node;
      const duplicatedMcq = duplicateLayerNode.child(0);
      expect(duplicatedMcq.type.name).toBe("mcq");
      expect(duplicatedMcq.attrs["id"]).not.toBe(originalMcq.attrs["id"]);
      const dupAssessment = McqPrivateAssessmentSchema.parse(duplicatedMcq.attrs["assessment"]);
      expect(dupAssessment["correctOptionId"]).not.toBe(origCorrectOptionId);
      expect(duplicateIds.has(EmbeddedNodeIdSchema.parse(dupAssessment.correctOptionId))).toBe(
        true,
      );
      expect(originalIds.has(EmbeddedNodeIdSchema.parse(dupAssessment.correctOptionId))).toBe(
        false,
      );

      // No implicit timing copy: Presentation track, switch, and action are completely untouched.
      expect(readPresentation(editor)).toEqual(presentation);

      // Explicitly opened via navigation.
      const navigation = getEditorNavigationForEditor(editor);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(dupLayerId);

      // Undo/redo in one canonical history entry preserves exact regenerated IDs.
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2]);
      expect(editor.commands.redo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2, dupLayerId]);
      expect(collectNodeIds(findNodeById(editor.state.doc, dupLayerId).node)).toEqual(duplicateIds);
    });

    it("atomically prepares Presentation config when duplicating the sole Layer of a Slideshow owner and tolerates interrupted navigation", async () => {
      const { editor, changedTransactions } = createSlideshowSession({ presentation: null });
      const aborted = new AbortController();
      aborted.abort();

      const duplicated = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        signal: aborted.signal,
      });

      expect(duplicated.isOk()).toBe(true);
      if (duplicated.isErr()) return;
      expect(changedTransactions()).toBe(1);
      expect(duplicated.value.presentationUpdated).toBe(true);
      expect(duplicated.value.navigation).toEqual({
        kind: "interrupted",
        id: duplicated.value.layerId,
      });
      expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
        { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
      ]);

      // One undo removes both duplicated Layer AND prepared Presentation config.
      expect(editor.commands.undo()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
      expect(readPresentation(editor)).toBeNull();
    });

    it("regenerates private Data IDs for a real Chart block and establishes switch-free default tracks for duplicated nested multi-Layer owners without copying timing", async () => {
      const chart: JSONContent = requirePresent(chartBlockDefinition.insert).content();
      assignMissingNodeIds(chart);
      const originalChartData = ChartBlockDataSchema.parse(chart.attrs?.["data"]);
      const origColIds = originalChartData.data.columns.map(({ id }) => id);
      const origRowIds = originalChartData.data.rows.map(({ id }) => id);

      const nestedSwitchId = EmbeddedDataIdSchema.parse("nestsw000001");
      const presentation: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId: IDS.surface1,
            durationMs: 4_000,
            layerTracks: [
              { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
              {
                ownerId: IDS.cell1,
                initialLayerId: IDS.cellLayer2,
                switches: [{ id: nestedSwitchId, atMs: 1_500, layerId: IDS.cellLayer1 }],
              },
            ],
            actions: [],
          },
          { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
        ],
      };

      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [chart]),
          layerJson(IDS.layer2, [
            gridJson(IDS.grid1, [
              cellJson(IDS.cell1, [
                layerJson(IDS.cellLayer1, [paragraphJson(IDS.cellPara1, "Cell A")]),
                layerJson(IDS.cellLayer2, [paragraphJson(IDS.cellPara2, "Cell B")]),
              ]),
            ]),
          ]),
        ],
        presentation,
      });

      // Duplicate Chart Layer -> private Data IDs regenerated cleanly.
      const dupChartResult = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });
      expect(dupChartResult.isOk()).toBe(true);
      if (dupChartResult.isErr()) return;
      const dupChartNode = findNodeById(editor.state.doc, dupChartResult.value.layerId).node.child(
        0,
      );
      const dupChartData = ChartBlockDataSchema.parse(dupChartNode.attrs["data"]);
      const dupColIds = dupChartData.data.columns.map(({ id }) => id);
      const dupRowIds = dupChartData.data.rows.map(({ id }) => id);
      for (const colId of origColIds) expect(dupColIds).not.toContain(colId);
      for (const rowId of origRowIds) expect(dupRowIds).not.toContain(rowId);
      if (!("x" in dupChartData.encoding)) throw new Error("Expected a Chart x encoding.");
      expect(dupColIds).toContain(dupChartData.encoding.x.columnId);

      // Duplicate Layer containing nested 2-Layer Cell -> original Cell track untouched, cloned Cell gets default track with zero switches copied.
      const dupNestedResult = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(dupNestedResult.isOk()).toBe(true);
      if (dupNestedResult.isErr()) return;
      const dupGrid = findNodeById(editor.state.doc, dupNestedResult.value.layerId).node.child(0);
      const clonedCell = dupGrid.child(0);
      const clonedCellId = EmbeddedNodeIdSchema.parse(clonedCell.attrs["id"]);
      const clonedFirstLayerId = EmbeddedNodeIdSchema.parse(clonedCell.child(0).attrs["id"]);

      const tracks = readPresentation(editor)?.surfaces[0]?.layerTracks ?? [];
      expect(tracks).toContainEqual({
        ownerId: IDS.cell1,
        initialLayerId: IDS.cellLayer2,
        switches: [{ id: nestedSwitchId, atMs: 1_500, layerId: IDS.cellLayer1 }],
      });
      expect(tracks).toContainEqual({
        ownerId: clonedCellId,
        initialLayerId: clonedFirstLayerId,
        switches: [],
      });
    });

    it("supports full hidden-Layer clear/reorder/delete and child-slot Accordion Section management without disturbing open Layers", async () => {
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [accordionJson()]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Hidden two")]),
          layerJson(IDS.layer3, [paragraphJson(IDS.para3, "Hidden three")]),
        ],
        presentation: {
          schemaVersion: 1,
          autoAdvance: false,
          allowPrevious: true,
          surfaces: [
            {
              surfaceId: IDS.surface1,
              durationMs: 0,
              layerTracks: [{ ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] }],
              actions: [],
            },
            { surfaceId: IDS.surface2, durationMs: 0, layerTracks: [], actions: [] },
          ],
        },
      });
      const navigation = getEditorNavigationForEditor(editor);
      placeCaretInNode(editor, IDS.accordionPara1);

      // Clear hidden Layer 2 without changing open Layer 1 or caret.
      const clearedHidden = clearLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(clearedHidden.isOk()).toBe(true);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);

      // Reorder hidden Layer 3 before open Layer 1 without changing open Layer 1.
      const reorderedHidden = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer3 },
        target: { kind: "index", index: 0 },
      });
      expect(reorderedHidden.isOk()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer3, IDS.layer1, IDS.layer2]);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);

      // Delete hidden Layer 2 without changing open Layer 1.
      const deletedHidden = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(deletedHidden.isOk() && deletedHidden.value.openLayerId).toBe(IDS.layer1);

      // Manage Layers inside child-slot Accordion Section (add, rename, reorder, duplicate, clear, delete).
      const accDest: LayerDestination = {
        ownerId: IDS.accordionSection,
        ownerType: "section",
        capturedSlotId: IDS.accordionPanel,
        layerId: IDS.accordionLayer1,
      };
      const accAdded = await addLayer({ editor, destination: accDest });
      expect(accAdded.isOk()).toBe(true);
      if (accAdded.isErr()) return;
      const accSecondDest: LayerDestination = { ...accDest, layerId: accAdded.value.layerId };
      expect(renameLayer({ editor, destination: accSecondDest, label: "Alt panel" }).isOk()).toBe(
        true,
      );
      expect(
        reorderLayer({
          editor,
          destination: accSecondDest,
          target: { kind: "direction", direction: "earlier" },
        }).isOk(),
      ).toBe(true);
      expect(orderedLayerIds(editor, IDS.accordionPanel)).toEqual([
        accAdded.value.layerId,
        IDS.accordionLayer1,
      ]);
      expect(clearLayer({ editor, destination: accSecondDest }).isOk()).toBe(true);
      const accDeleted = deleteLayer({ editor, destination: accSecondDest });
      expect(accDeleted.isOk() && accDeleted.value.openLayerId).toBe(IDS.accordionLayer1);
    });
  });

  describe("observable programming defects", () => {
    it("throws rather than converting a duplicate generated identity into an expected Result.err", async () => {
      const { editor, changedTransactions } = createSlideshowSession();

      await expect(
        addLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
          createId: () => IDS.layer1,
        }),
      ).rejects.toThrow(`Duplicate generated document identity "${IDS.layer1}".`);
      expect(changedTransactions()).toBe(0);
    });

    it("throws when a mounted ContentIdentityRewrite violates duplication invariants", async () => {
      const composition = createCoreScaffoldAuthoringComposition();
      const failingRewrites = Object.freeze({
        getByNodeType: (nodeType: string) =>
          nodeType === "paragraph"
            ? () => {
                throw new Error("Simulated broken rewrite defect");
              }
            : composition.capabilities.contentIdentity.rewrites.getByNodeType(nodeType),
        hasNodeType: (nodeType: string) =>
          nodeType === "paragraph" ||
          composition.capabilities.contentIdentity.rewrites.hasNodeType(nodeType),
      });
      const brokenComposition = Object.freeze({
        ...composition,
        capabilities: Object.freeze({
          ...composition.capabilities,
          contentIdentity: Object.freeze({ rewrites: failingRewrites }),
        }),
      });
      const { editor, changedTransactions } = createSlideshowSession({
        composition: brokenComposition,
      });

      await expect(
        duplicateLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        }),
      ).rejects.toThrow("Simulated broken rewrite defect");
      expect(changedTransactions()).toBe(0);
    });
  });

  describe("RIZ-416 4.1 review findings regression coverage", () => {
    it("(1) seals subsequent history without extra doc mutations for immediate insertText before and after all six commands", async () => {
      // 1. addLayer: typing before & immediate insertText inside new Layer after
      {
        const { editor, changedTransactions } = createSlideshowSession({ presentation: null });
        placeCaretInNode(editor, IDS.para1);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const addedLayerId = EmbeddedNodeIdSchema.parse("histaddl0001");
        const addedParaId = EmbeddedNodeIdSchema.parse("histaddp0001");
        const gen = [addedLayerId, addedParaId];
        const added = await addLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
          createId: () => gen.shift() ?? createEmbeddedNodeId(),
        });
        expect(added.isOk()).toBe(true);
        if (added.isErr()) return;
        // Exactly one doc mutation for addLayer (history sealing adds zero doc mutations).
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        // Immediately insertText into the newly added Layer (same tick, adjacent range!).
        const addedPara = findNodeById(editor.state.doc, addedParaId);
        editor.view.dispatch(editor.state.tr.insertText("After add", addedPara.pos + 1));
        expect(findNodeById(editor.state.doc, addedParaId).node.textContent).toBe("After add");

        // Undo 1: reverts ONLY post-command typing, keeping added Layer & atomic Presentation config.
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, addedLayerId]);
        expect(findNodeById(editor.state.doc, addedParaId).node.textContent).toBe("");
        expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
          { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
        ]);

        // Undo 2: reverts ONLY addLayer (and its atomic Presentation config), keeping pre-command typing.
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
        expect(readPresentation(editor)).toBeNull();
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");

        // Undo 3: reverts pre-command typing.
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Slide 1");

        // Redo restores pre-type, exact added IDs + Presentation config, and post-type separately.
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");
        expect(editor.commands.redo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, addedLayerId]);
        expect(findNodeById(editor.state.doc, addedLayerId).node.firstChild?.attrs["id"]).toBe(
          addedParaId,
        );
        expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
          { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
        ]);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, addedParaId).node.textContent).toBe("After add");
      }

      // 2. clearLayer: typing before & immediate insertText inside cleared empty paragraph after
      {
        const { editor, changedTransactions } = createSlideshowSession();
        placeCaretInNode(editor, IDS.para1);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const clearedParaId = EmbeddedNodeIdSchema.parse("histclrp0001");
        const cleared = clearLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
          createId: () => clearedParaId,
        });
        expect(cleared.isOk()).toBe(true);
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        // Immediately insertText at the cleared paragraph caret.
        editor.view.dispatch(editor.state.tr.insertText("After clear"));
        expect(findNodeById(editor.state.doc, clearedParaId).node.textContent).toBe("After clear");

        // Undo 1: removes ONLY "After clear", keeping cleared Layer with empty clearedParaId.
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, clearedParaId).node.textContent).toBe("");
        // Undo 2: restores pre-clear body with "Before Slide 1".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");
        // Undo 3: reverts "Before ".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Slide 1");
        // Redo restores all three steps with exact clearedParaId.
        expect(editor.commands.redo()).toBe(true);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.layer1).node.firstChild?.attrs["id"]).toBe(
          clearedParaId,
        );
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, clearedParaId).node.textContent).toBe("After clear");
      }

      // 3. duplicateLayer: typing before & immediate insertText inside duplicated Layer after
      {
        const { editor, changedTransactions } = createSlideshowSession({ presentation: null });
        placeCaretInNode(editor, IDS.para1);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const duplicated = await duplicateLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        });
        expect(duplicated.isOk()).toBe(true);
        if (duplicated.isErr()) return;
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        const dupLayerId = duplicated.value.layerId;
        const dupParaId = EmbeddedNodeIdSchema.parse(
          findNodeById(editor.state.doc, dupLayerId).node.firstChild?.attrs["id"],
        );
        const dupParaPos = findNodeById(editor.state.doc, dupParaId).pos;
        editor.view.dispatch(editor.state.tr.insertText("Edited ", dupParaPos + 1));
        expect(findNodeById(editor.state.doc, dupParaId).node.textContent).toBe(
          "Edited Before Slide 1",
        );

        // Undo 1: reverts ONLY "Edited ", keeping duplicated Layer & Presentation config.
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId]);
        expect(findNodeById(editor.state.doc, dupParaId).node.textContent).toBe("Before Slide 1");
        expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
          { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
        ]);

        // Undo 2: reverts ONLY duplicateLayer & Presentation config.
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
        expect(readPresentation(editor)).toBeNull();
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");

        // Undo 3: reverts pre-command typing.
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Slide 1");

        // Redo restores exact regenerated IDs, Presentation config, and post-type separately.
        expect(editor.commands.redo()).toBe(true);
        expect(editor.commands.redo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, dupLayerId]);
        expect(findNodeById(editor.state.doc, dupLayerId).node.firstChild?.attrs["id"]).toBe(
          dupParaId,
        );
        expect(readPresentation(editor)?.surfaces[0]?.layerTracks).toEqual([
          { ownerId: IDS.region1, initialLayerId: IDS.layer1, switches: [] },
        ]);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, dupParaId).node.textContent).toBe(
          "Edited Before Slide 1",
        );
      }

      // 4. reorderLayer: typing before & immediate insertText inside reordered Layer after
      {
        const { editor, changedTransactions } = createSlideshowSession({
          region1Layers: [
            layerJson(IDS.layer1, [paragraphJson(IDS.para1, "One")]),
            layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Two")]),
          ],
        });
        placeCaretInNode(editor, IDS.para1);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const reordered = reorderLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
          target: { kind: "index", index: 1 },
        });
        expect(reordered.isOk()).toBe(true);
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        // Immediately type at the restored caret inside moved Layer 1.
        editor.view.dispatch(editor.state.tr.insertText("After "));
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before After One");

        // Undo 1: reverts ONLY "After ", keeping reordered [layer2, layer1].
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1]);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before One");
        // Undo 2: reverts ONLY reorder back to [layer1, layer2].
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2]);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before One");
        // Undo 3: reverts "Before ".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("One");
        // Redo restores all three cleanly.
        expect(editor.commands.redo()).toBe(true);
        expect(editor.commands.redo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1]);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before After One");
      }

      // 5. renameLayer: typing before & immediate insertText inside renamed Layer after
      {
        const { editor, changedTransactions } = createSlideshowSession();
        placeCaretInNode(editor, IDS.para1);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const renamed = renameLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
          label: "Intro",
        });
        expect(renamed.isOk()).toBe(true);
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        editor.view.dispatch(editor.state.tr.insertText("After "));
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe(
          "Before After Slide 1",
        );

        // Undo 1: reverts ONLY "After ", keeping semanticLabel "Intro".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.layer1).node.attrs["semanticLabel"]).toBe(
          "Intro",
        );
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");
        // Undo 2: reverts ONLY rename back to null.
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.layer1).node.attrs["semanticLabel"]).toBeNull();
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Before Slide 1");
        // Undo 3: reverts "Before ".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Slide 1");
        // Redo restores all three cleanly.
        expect(editor.commands.redo()).toBe(true);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.layer1).node.attrs["semanticLabel"]).toBe(
          "Intro",
        );
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe(
          "Before After Slide 1",
        );
      }

      // 6. deleteLayer: typing before & immediate insertText inside fallback Layer after
      {
        const { editor, changedTransactions } = createSlideshowSession({
          region1Layers: [
            layerJson(IDS.layer1, [paragraphJson(IDS.para1, "First")]),
            layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Second")]),
          ],
        });
        const navigation = getEditorNavigationForEditor(editor);
        navigation.authoringLayers.openAncestorsForTarget(
          getDocumentTreeForEditor(editor).getSnapshot(),
          IDS.layer2,
        );
        placeCaretInNode(editor, IDS.para2);
        editor.view.dispatch(editor.state.tr.insertText("Before "));
        const txAfterPreType = changedTransactions();

        const deleted = deleteLayer({
          editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
        });
        expect(deleted.isOk()).toBe(true);
        expect(changedTransactions()).toBe(txAfterPreType + 1);

        // Immediately type at the fallback caret in Layer 1.
        editor.view.dispatch(editor.state.tr.insertText("Fallback "));
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Fallback First");

        // Undo 1: reverts ONLY "Fallback ", keeping Layer 2 deleted.
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("First");
        // Undo 2: restores deleted Layer 2 with "Before Second".
        expect(editor.commands.undo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2]);
        expect(findNodeById(editor.state.doc, IDS.para2).node.textContent).toBe("Before Second");
        // Undo 3: reverts "Before ".
        expect(editor.commands.undo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para2).node.textContent).toBe("Second");
        // Redo restores all three cleanly.
        expect(editor.commands.redo()).toBe(true);
        expect(editor.commands.redo()).toBe(true);
        expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1]);
        expect(editor.commands.redo()).toBe(true);
        expect(findNodeById(editor.state.doc, IDS.para1).node.textContent).toBe("Fallback First");
      }
    });

    it("(2) returns successful mutation with typed interrupted navigation when headless or after clearEnvironment(), while keeping mounted unexpected defects thrown", async () => {
      // A. Headless editor (navigation environment never mounted).
      const headless = createSlideshowSession({ presentation: null, headless: true });
      const headlessAdd = await addLayer({
        editor: headless.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(headlessAdd.isOk()).toBe(true);
      if (headlessAdd.isErr()) return;
      expect(headlessAdd.value.navigation).toEqual({
        kind: "interrupted",
        id: headlessAdd.value.layerId,
      });
      expect(headlessAdd.value.presentationUpdated).toBe(true);
      expect(orderedLayerIds(headless.editor, IDS.region1)).toEqual([
        IDS.layer1,
        headlessAdd.value.layerId,
      ]);

      const headlessDup = await duplicateLayer({
        editor: headless.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });
      expect(headlessDup.isOk()).toBe(true);
      if (headlessDup.isErr()) return;
      expect(headlessDup.value.navigation).toEqual({
        kind: "interrupted",
        id: headlessDup.value.layerId,
      });
      expect(orderedLayerIds(headless.editor, IDS.region1)).toEqual([
        IDS.layer1,
        headlessDup.value.layerId,
        headlessAdd.value.layerId,
      ]);

      // B. Mounted editor after navigation.clearEnvironment().
      const cleared = createSlideshowSession({ presentation: null });
      getEditorNavigationForEditor(cleared.editor).clearEnvironment();

      const clearedAdd = await addLayer({
        editor: cleared.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(clearedAdd.isOk()).toBe(true);
      if (clearedAdd.isErr()) return;
      expect(clearedAdd.value.navigation).toEqual({
        kind: "interrupted",
        id: clearedAdd.value.layerId,
      });
      expect(orderedLayerIds(cleared.editor, IDS.region1)).toEqual([
        IDS.layer1,
        clearedAdd.value.layerId,
      ]);

      const clearedDup = await duplicateLayer({
        editor: cleared.editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });
      expect(clearedDup.isOk()).toBe(true);
      if (clearedDup.isErr()) return;
      expect(clearedDup.value.navigation).toEqual({
        kind: "interrupted",
        id: clearedDup.value.layerId,
      });
      expect(orderedLayerIds(cleared.editor, IDS.region1)).toEqual([
        IDS.layer1,
        clearedDup.value.layerId,
        clearedAdd.value.layerId,
      ]);

      // C. Mounted editor with an unexpected presentSurface defect MUST STILL THROW.
      const mountedDefect = createSlideshowSession();
      mountedDefect.presentSurface.mockRejectedValueOnce(
        new Error("Mounted surface presentation defect"),
      );
      await expect(
        addLayer({
          editor: mountedDefect.editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
        }),
      ).rejects.toThrow("Mounted surface presentation defect");

      mountedDefect.presentSurface.mockRejectedValueOnce(
        new Error("Mounted duplicate surface defect"),
      );
      await expect(
        duplicateLayer({
          editor: mountedDefect.editor,
          destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        }),
      ).rejects.toThrow("Mounted duplicate surface defect");
    });

    it("(3) refuses duplicating Layers containing direct or nested unavailable_block or unavailable_layout with required facts, zero writes/history, and canonical validity", async () => {
      const composition = createCoreScaffoldAuthoringComposition();
      const unavailableBlockId = EmbeddedNodeIdSchema.parse("unavblk00001");
      const unavailableLayoutId = EmbeddedNodeIdSchema.parse("unavlay00001");
      const nestedUnavailableBlockId = EmbeddedNodeIdSchema.parse("unavnblk0001");
      const nestedUnavailableLayoutId = EmbeddedNodeIdSchema.parse("unavnlay0001");

      const directUnavailableBlockNode: JSONContent = {
        type: "unavailable_block",
        attrs: {
          id: unavailableBlockId,
          capabilityId: "plus_callout_block",
          original: {
            type: "plus_callout_block",
            attrs: { id: unavailableBlockId, tone: "info" },
          },
        },
      };
      const directUnavailableLayoutNode: JSONContent = {
        type: "unavailable_layout",
        attrs: {
          id: unavailableLayoutId,
          capabilityId: "plus_carousel_layout",
          original: {
            type: "layout",
            attrs: { id: unavailableLayoutId, variant: "plus_carousel_layout" },
          },
        },
      };
      const nestedUnavailableBlockNode: JSONContent = {
        type: "unavailable_block",
        attrs: {
          id: nestedUnavailableBlockId,
          capabilityId: "plus_nested_widget",
          original: {
            type: "plus_nested_widget",
            attrs: { id: nestedUnavailableBlockId },
          },
        },
      };
      const nestedUnavailableLayoutNode: JSONContent = {
        type: "unavailable_layout",
        attrs: {
          id: nestedUnavailableLayoutId,
          capabilityId: "plus_nested_layout",
          original: {
            type: "layout",
            attrs: { id: nestedUnavailableLayoutId, variant: "plus_nested_layout" },
          },
        },
      };

      const layerWithUnavailableBlock = EmbeddedNodeIdSchema.parse("layerub00001");
      const layerWithUnavailableLayout = EmbeddedNodeIdSchema.parse("layerul00001");
      const layerWithNestedBlock = EmbeddedNodeIdSchema.parse("layernb00001");
      const layerWithNestedLayout = EmbeddedNodeIdSchema.parse("layernl00001");
      const cleanLayer = EmbeddedNodeIdSchema.parse("layercln0001");
      const cleanPara = EmbeddedNodeIdSchema.parse("paracln00001");

      const { editor, changedTransactions } = createSlideshowSession({
        composition,
        region1Layers: [
          layerJson(layerWithUnavailableBlock, [directUnavailableBlockNode]),
          layerJson(layerWithUnavailableLayout, [directUnavailableLayoutNode]),
          layerJson(layerWithNestedBlock, [
            gridJson(IDS.grid1, [
              cellJson(IDS.cell1, [layerJson(IDS.cellLayer1, [nestedUnavailableBlockNode])]),
            ]),
          ]),
          layerJson(layerWithNestedLayout, [
            {
              ...accordionJson(),
              content: [
                {
                  type: "section",
                  attrs: {
                    id: IDS.accordionSection,
                    role: "accordion-panel",
                    options: { defaultOpen: true },
                  },
                  content: [
                    {
                      type: "accordion_section_title",
                      attrs: { id: IDS.accordionTitle },
                      content: [paragraphJson(IDS.accordionTitlePara, "Heading")],
                    },
                    {
                      type: "accordion_section_panel",
                      attrs: { id: IDS.accordionPanel },
                      content: [layerJson(IDS.accordionLayer1, [nestedUnavailableLayoutNode])],
                    },
                  ],
                },
              ],
            },
          ]),
          layerJson(cleanLayer, [paragraphJson(cleanPara, "Clean sibling")]),
        ],
      });

      const docBefore = editor.getJSON();
      expect(undoDepth(editor.state)).toBe(0);

      // Direct unavailable_block
      const blockRefusal = await duplicateLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: layerWithUnavailableBlock,
        },
      });
      expect(blockRefusal.isErr() && blockRefusal.error).toEqual({
        reason: "layer-contains-unavailable-content",
        ownerId: IDS.region1,
        layerId: layerWithUnavailableBlock,
        nodeId: unavailableBlockId,
        nodeType: "unavailable_block",
        capabilityKind: "block",
        capabilityId: "plus_callout_block",
      });

      // Direct unavailable_layout
      const layoutRefusal = await duplicateLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: layerWithUnavailableLayout,
        },
      });
      expect(layoutRefusal.isErr() && layoutRefusal.error).toEqual({
        reason: "layer-contains-unavailable-content",
        ownerId: IDS.region1,
        layerId: layerWithUnavailableLayout,
        nodeId: unavailableLayoutId,
        nodeType: "unavailable_layout",
        capabilityKind: "layout",
        capabilityId: "plus_carousel_layout",
      });

      // Nested unavailable_block inside Grid Cell Layer
      const nestedBlockRefusal = await duplicateLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: layerWithNestedBlock,
        },
      });
      expect(nestedBlockRefusal.isErr() && nestedBlockRefusal.error).toEqual({
        reason: "layer-contains-unavailable-content",
        ownerId: IDS.region1,
        layerId: layerWithNestedBlock,
        nodeId: nestedUnavailableBlockId,
        nodeType: "unavailable_block",
        capabilityKind: "block",
        capabilityId: "plus_nested_widget",
      });

      // Nested unavailable_layout inside Accordion Section Panel Layer
      const nestedLayoutRefusal = await duplicateLayer({
        editor,
        destination: {
          ownerId: IDS.region1,
          capturedSlotId: IDS.region1,
          layerId: layerWithNestedLayout,
        },
      });
      expect(nestedLayoutRefusal.isErr() && nestedLayoutRefusal.error).toEqual({
        reason: "layer-contains-unavailable-content",
        ownerId: IDS.region1,
        layerId: layerWithNestedLayout,
        nodeId: nestedUnavailableLayoutId,
        nodeType: "unavailable_layout",
        capabilityKind: "layout",
        capabilityId: "plus_nested_layout",
      });

      // Zero writes, zero history entries, document unchanged, canonicalization stays valid.
      expect(changedTransactions()).toBe(0);
      expect(undoDepth(editor.state)).toBe(0);
      expect(editor.commands.undo()).toBe(false);
      expect(editor.getJSON()).toEqual(docBefore);

      const capabilityLookups = {
        blocks: composition.capabilities.blocks.registry,
        layouts: composition.capabilities.layouts.registry,
        surfaces: composition.capabilities.surfaces.registry,
      };
      const canonical = canonicalizeAuthoringDocument({
        workingDocument: editor.getJSON(),
        capabilities: capabilityLookups,
        authoringSchema: editor.schema,
      });
      expect(canonical.status).toBe("ready");

      // Clean sibling Layer still duplicates cleanly and canonicalizes cleanly.
      const cleanDup = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: cleanLayer },
      });
      expect(cleanDup.isOk()).toBe(true);
      const canonicalAfterClean = canonicalizeAuthoringDocument({
        workingDocument: editor.getJSON(),
        capabilities: capabilityLookups,
        authoringSchema: editor.schema,
      });
      expect(canonicalAfterClean.status).toBe("ready");

      // Type-level check: required facts cannot be omitted on layer-contains-unavailable-content.
      // @ts-expect-error capabilityId and node facts are required
      const badUnavailableError: DuplicateLayerCommandError = {
        reason: "layer-contains-unavailable-content",
        ownerId: IDS.region1,
        layerId: layerWithUnavailableBlock,
      };
      expect(badUnavailableError).toBeDefined();
    });

    it("(4) preserves explicit component and Outline selection origin plus mapped caret when reordering a hidden sibling while caret is in open Layer", async () => {
      const { editor } = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Hello world")]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Hidden two")]),
          layerJson(IDS.layer3, [paragraphJson(IDS.para3, "Hidden three")]),
        ],
      });
      const navigation = getEditorNavigationForEditor(editor);

      // Place caret at text offset 5 ("Hello| world") inside open Layer 1.
      const para1Before = findNodeById(editor.state.doc, IDS.para1);
      editor.view.dispatch(
        editor.state.tr.setSelection(
          TextSelection.create(editor.state.doc, para1Before.pos + 1 + 5),
        ),
      );

      // Explicit component selection (e.g., Region selected in chrome while caret stays in open Layer 1).
      navigation.reportComponentSelection(IDS.region1);
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.region1,
        selectionOrigin: "component",
      });

      // Reorder hidden sibling Layer 3 BEFORE open Layer 1 (index 2 -> 0).
      const moveHiddenBefore = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer3 },
        target: { kind: "index", index: 0 },
      });
      expect(moveHiddenBefore.isOk()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer3, IDS.layer1, IDS.layer2]);

      // Explicit component selection and origin MUST NOT be overwritten to "editor" / para1!
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.region1,
        selectionOrigin: "component",
      });
      // Open Layer stays Layer 1, and caret is mapped to exact offset 5 inside moved para1!
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
      const para1AfterFirst = findNodeById(editor.state.doc, IDS.para1);
      expect(editor.state.selection.from).toBe(para1AfterFirst.pos + 1 + 5);
      expect(editor.state.selection.to).toBe(para1AfterFirst.pos + 1 + 5);

      // Now establish an explicit Document Outline selection while caret stays in open Layer 1.
      const navResult = await navigation.showTarget(IDS.layer1, { origin: "document-outline" });
      expect(navResult).toEqual({ kind: "reached", id: IDS.layer1 });
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.layer1,
        selectionOrigin: "document-outline",
      });
      const caretOffsetBeforeOutlineReorder =
        editor.state.selection.from - findNodeById(editor.state.doc, IDS.para1).pos;

      // Reorder hidden sibling Layer 2 before open Layer 1 (index 2 -> 0).
      const moveHiddenWithOutline = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
        target: { kind: "index", index: 0 },
      });
      expect(moveHiddenWithOutline.isOk()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer3, IDS.layer1]);
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.layer1,
        selectionOrigin: "document-outline",
      });
      expect(editor.state.selection.from).toBe(
        findNodeById(editor.state.doc, IDS.para1).pos + caretOffsetBeforeOutlineReorder,
      );

      // Reordering the open Layer ITSELF (which contains the caret) while Outline selection is active
      // MUST restore the caret inside the moved Layer AND preserve the Outline selection origin!
      const moveOpenWithOutline = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        target: { kind: "index", index: 0 },
      });
      expect(moveOpenWithOutline.isOk()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer1, IDS.layer2, IDS.layer3]);
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.layer1,
        selectionOrigin: "document-outline",
      });
      expect(editor.state.selection.from).toBe(
        findNodeById(editor.state.doc, IDS.para1).pos + caretOffsetBeforeOutlineReorder,
      );
    });

    it("(5) respects logical owner open Layer state for child-slot Sections when deleteLayer places fallback selection", () => {
      const TestSectionPanelNode = TiptapNode.create({
        name: "test_section_panel",
        group: "block",
        content: "layer+",
        defining: true,
        isolating: true,
        selectable: false,
        addAttributes() {
          return { id: { default: null } };
        },
        renderHTML({ HTMLAttributes }) {
          return ["div", HTMLAttributes, 0];
        },
      });
      const childSlotLayoutDef = {
        id: "test-child-slot-layout",
        title: "Test Child Slot Layout",
        description: "Test layout with panel-only child composition slot",
        icon: accordionLayoutDefinition.icon,
        section: {
          label: "Panel Section",
          addLabel: "Add Panel Section",
          compositionSlot: { kind: "child", nodeType: "test_section_panel" },
          structure: { kind: "ordered-children", nodeTypes: ["test_section_panel"] },
          create: () => ({ type: "section" }),
        },
        createContent: () => ({
          type: "layout",
          attrs: { variant: "test-child-slot-layout" },
        }),
      } satisfies LayoutDefinition;

      const baseComposition = createCoreScaffoldAuthoringComposition();
      const layoutRegistry = createLayoutRegistry([
        ...builtInLayoutDefinitions,
        childSlotLayoutDef,
      ]);
      const customComposition = Object.freeze({
        ...baseComposition,
        documentTree: createDocumentTreeDefinitionLookup({
          blocks: baseComposition.capabilities.blocks.registry,
          layouts: layoutRegistry,
          surfaces: baseComposition.capabilities.surfaces.registry,
        }),
        capabilities: Object.freeze({
          ...baseComposition.capabilities,
          layouts: Object.freeze({
            ...baseComposition.capabilities.layouts,
            registry: layoutRegistry,
          }),
        }),
      });

      const baseExtensions = createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: customComposition,
      }).map((ext) => {
        if (ext.name !== "section") return ext;
        if (!(ext instanceof TiptapNode)) throw new Error("Expected a Section node extension.");
        return ext.extend({
          content:
            "layer+ | (accordion_section_title accordion_section_panel) | test_section_panel",
        });
      });

      const childLayoutId = EmbeddedNodeIdSchema.parse("chlay0000001");
      const childSectionId = EmbeddedNodeIdSchema.parse("chsec0000001");
      const childPanelId = EmbeddedNodeIdSchema.parse("chpan0000001");
      const panelLayer1Id = EmbeddedNodeIdSchema.parse("chpanl000001");
      const panelLayer2Id = EmbeddedNodeIdSchema.parse("chpanl000002");
      const panelPara1Id = EmbeddedNodeIdSchema.parse("chpanp000001");
      const panelPara2Id = EmbeddedNodeIdSchema.parse("chpanp000002");

      const surface1 = makeSlideSurface(IDS.surface1, IDS.region1, [
        layerJson(IDS.layer1, [
          {
            type: "layout",
            attrs: { id: childLayoutId, variant: "test-child-slot-layout" },
            content: [
              {
                type: "section",
                attrs: { id: childSectionId },
                content: [
                  {
                    type: "test_section_panel",
                    attrs: { id: childPanelId },
                    content: [
                      layerJson(panelLayer1Id, [paragraphJson(panelPara1Id, "Hidden panel layer")]),
                      layerJson(panelLayer2Id, [paragraphJson(panelPara2Id, "Open panel layer")]),
                    ],
                  },
                ],
              },
            ],
          },
        ]),
        layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Layer to delete")]),
      ]);
      const surface2 = makeSlideSurface(IDS.surface2, IDS.region2, [
        layerJson(IDS.otherLayer, [paragraphJson(IDS.otherPara, "Slide 2")]),
      ]);

      const editor = new Editor({
        editable: true,
        extensions: [...baseExtensions, TestSectionPanelNode, UndoRedo],
        content: {
          type: "doc",
          content: [
            {
              type: "courseDocument",
              attrs: {
                id: createEmbeddedNodeId(),
                mode: "slideshow",
                surfaceSize: "16x9",
                overflowMode: "fit",
                presentation: null,
              },
              content: [
                { type: "courseSection", attrs: { id: IDS.courseSection, title: "Section 1" } },
                surface1,
                surface2,
              ],
            },
          ],
        },
      });
      editor.state.doc.check();
      editors.push(editor);
      attachNavigationEnvironment(editor);

      const navigation = getEditorNavigationForEditor(editor);
      // Open the SECOND Layer inside the child-slot Section (keyed by logical owner childSectionId, NOT childPanelId!).
      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        panelLayer2Id,
      );
      expect(navigation.authoringLayers.getOpenLayerId(childSectionId)).toBe(panelLayer2Id);

      // Open outer Layer 2 and place caret inside it.
      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        IDS.layer2,
      );
      placeCaretInNode(editor, IDS.para2);

      // Delete outer Layer 2 -> falls back to Layer 1 -> selection MUST land in open panelLayer2Id, NOT hidden panelLayer1Id!
      const deleted = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(deleted.isOk()).toBe(true);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
      expect(navigation.authoringLayers.getOpenLayerId(childSectionId)).toBe(panelLayer2Id);

      const $from = editor.state.selection.$from;
      let enclosingPanelLayerId: string | null = null;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const ancestor = $from.node(depth);
        if (ancestor.type.name === "layer") {
          enclosingPanelLayerId = String(ancestor.attrs["id"] ?? "");
          break;
        }
      }
      expect(enclosingPanelLayerId).toBe(panelLayer2Id);

      // Also verify real createAuthoringEditorNavigationEnvironment structural activation
      // resolves the LayoutRegistry automatically from state and selects open panelLayer2Id!
      const navEnv = createAuthoringEditorNavigationEnvironment({
        blockDefinitions: customComposition.capabilities.blocks.registry,
        getDocumentTree: getDocumentTreeForEditor(editor).getSnapshot,
        root: editor.view.dom,
        view: editor.view,
      });
      const sectionLocation = getDocumentTreeForEditor(editor)
        .getSnapshot()
        .locationById.get(childSectionId);
      expect(sectionLocation).toBeDefined();
      const navTr = navEnv.createActivationTransaction(requirePresent(sectionLocation));
      expect(navTr).not.toBeNull();
      let navEnclosingLayerId: string | null = null;
      for (let depth = requirePresent(navTr).selection.$from.depth; depth > 0; depth -= 1) {
        const ancestor = requirePresent(navTr).selection.$from.node(depth);
        if (ancestor.type.name === "layer") {
          navEnclosingLayerId = String(ancestor.attrs["id"] ?? "");
          break;
        }
      }
      expect(navEnclosingLayerId).toBe(panelLayer2Id);
    });

    it("publishes coherent committed editor.state, tree, layers and selection to real listeners on deleteLayer and undo/redo of addLayer, duplicateLayer and deleteLayer", async () => {
      const session = createSlideshowSession({
        region1Layers: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Base Layer 1")])],
      });
      const { editor } = session;
      const tree = getDocumentTreeForEditor(editor);
      const navigation = getEditorNavigationForEditor(editor);
      const layers = navigation.authoringLayers;

      placeCaretInNode(editor, IDS.para1);

      const trackedRemovedLayerIds = new Set<EmbeddedNodeId>();
      const inconsistencies: string[] = [];
      const layerNotifications: Array<EmbeddedNodeId | null> = [];

      const assertCoherent = (source: string): void => {
        const snapshot = tree.getSnapshot();
        const openLayer = layers.getOpenLayerId(IDS.region1);
        const docLayerIds = orderedLayerIds(editor, IDS.region1);
        const treeLayerIds = (snapshot.itemById.get(IDS.region1)?.children ?? []).map(
          ({ id }) => id,
        );
        if (JSON.stringify(docLayerIds) !== JSON.stringify(treeLayerIds)) {
          inconsistencies.push(
            `${source}: doc layers ${JSON.stringify(docLayerIds)} !== tree layers ${JSON.stringify(treeLayerIds)}`,
          );
        }
        if (openLayer && !docLayerIds.includes(openLayer)) {
          inconsistencies.push(
            `${source}: open layer "${openLayer}" missing from editor.state.doc`,
          );
        }
        const selectedId = navigation.getSelectionSnapshot().selectedId;
        if (selectedId && !snapshot.itemById.has(selectedId)) {
          inconsistencies.push(`${source}: selectedId "${selectedId}" missing from tree`);
        }
        const selectionOrigin = navigation.getSelectionSnapshot().selectionOrigin;
        if (selectionOrigin === "editor") {
          const projected = projectEditorSelection(editor.state.selection, snapshot.itemById);
          if (selectedId !== projected) {
            inconsistencies.push(
              `${source}: selectedId "${selectedId}" !== projected "${projected}"`,
            );
          }
        }
        for (const removedId of trackedRemovedLayerIds) {
          if (treeLayerIds.includes(removedId)) continue;
          try {
            const resolved = authoringLayerNodeViewProjection.resolveOwner(editor, removedId, {
              previouslyOwned: true,
            });
            if (resolved.status !== "removed") {
              inconsistencies.push(`${source}: expected removed for "${removedId}"`);
            }
          } catch (error) {
            inconsistencies.push(
              `${source}: resolveOwner threw for removed "${removedId}": ${String(error)}`,
            );
          }
        }
      };

      const unsubTree = tree.subscribe(() => assertCoherent("tree"));
      const unsubLayers = layers.subscribe(() => {
        layerNotifications.push(layers.getOpenLayerId(IDS.region1));
        assertCoherent("layers");
      });
      const unsubSelection = navigation.subscribeSelection(() => assertCoherent("selection"));

      // 1. addLayer -> undo -> redo
      const added = await addLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1 },
      });
      expect(added.isOk()).toBe(true);
      if (added.isErr()) return;
      const addedLayerId = added.value.layerId;
      trackedRemovedLayerIds.add(addedLayerId);

      layerNotifications.length = 0;
      expect(editor.commands.undo()).toBe(true);
      expect(layerNotifications).toEqual([IDS.layer1]);

      layerNotifications.length = 0;
      expect(editor.commands.redo()).toBe(true);
      expect(layerNotifications).toEqual([addedLayerId]);

      // 2. duplicateLayer -> undo -> redo
      const duplicated = await duplicateLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
      });
      expect(duplicated.isOk()).toBe(true);
      if (duplicated.isErr()) return;
      const dupLayerId = duplicated.value.layerId;
      trackedRemovedLayerIds.add(dupLayerId);

      layerNotifications.length = 0;
      expect(editor.commands.undo()).toBe(true);
      expect(layerNotifications).toEqual([addedLayerId]);

      layerNotifications.length = 0;
      expect(editor.commands.redo()).toBe(true);
      expect(layerNotifications).toEqual([dupLayerId]);

      // 3. deleteLayer (active dupLayerId -> fallback layer1) -> undo -> redo
      layerNotifications.length = 0;
      const deleted = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: dupLayerId },
      });
      expect(deleted.isOk()).toBe(true);
      expect(layerNotifications).toEqual([IDS.layer1]);

      layerNotifications.length = 0;
      expect(editor.commands.undo()).toBe(true);
      expect(layerNotifications).toEqual([dupLayerId]);

      layerNotifications.length = 0;
      expect(editor.commands.redo()).toBe(true);
      expect(layerNotifications).toEqual([IDS.layer1]);

      expect(inconsistencies).toEqual([]);
      unsubTree();
      unsubLayers();
      unsubSelection();
    });

    it("preserves component-origin selection with zero transient editor selection notifications on self-reorder", () => {
      const session = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Active layer")]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Hidden layer")]),
        ],
      });
      const { editor } = session;
      const navigation = getEditorNavigationForEditor(editor);

      // Put caret inside layer1, then establish component-origin selection on hidden layer2.
      const para1Before = findNodeById(editor.state.doc, IDS.para1);
      editor.view.dispatch(
        editor.state.tr.setSelection(
          TextSelection.create(editor.state.doc, para1Before.pos + 1 + 4),
        ),
      );
      navigation.reportComponentSelection(IDS.layer2);
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.layer2,
        selectionOrigin: "component",
      });
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);

      const observedSelections: Array<ReturnType<typeof navigation.getSelectionSnapshot>> = [];
      const observedLayers: Array<EmbeddedNodeId | null> = [];
      const unsubSelection = navigation.subscribeSelection(() => {
        observedSelections.push(navigation.getSelectionSnapshot());
      });
      const unsubLayers = navigation.authoringLayers.subscribe(() => {
        observedLayers.push(navigation.authoringLayers.getOpenLayerId(IDS.region1));
      });

      // Self-reorder layer1 (containing the ProseMirror caret) to index 1.
      const reordered = reorderLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer1 },
        target: { kind: "index", index: 1 },
      });
      expect(reordered.isOk()).toBe(true);
      expect(orderedLayerIds(editor, IDS.region1)).toEqual([IDS.layer2, IDS.layer1]);

      // Zero transient "editor" publications, component selection intact, hidden layer2 NOT opened.
      expect(observedSelections).toEqual([]);
      expect(observedLayers).toEqual([]);
      expect(navigation.getSelectionSnapshot()).toEqual({
        selectedId: IDS.layer2,
        selectionOrigin: "component",
      });
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
      expect(editor.state.selection.from).toBe(
        findNodeById(editor.state.doc, IDS.para1).pos + 1 + 4,
      );

      unsubSelection();
      unsubLayers();
    });

    it("falls back into a nested atom-only open Layer without jumping into a hidden sibling Layer's text", () => {
      const gridId = EmbeddedNodeIdSchema.parse("atomgrid0001");
      const cellId = EmbeddedNodeIdSchema.parse("atomcell0001");
      const cellLayer1Id = EmbeddedNodeIdSchema.parse("atomclay0001");
      const cellLayer2Id = EmbeddedNodeIdSchema.parse("atomclay0002");
      const hiddenParaId = EmbeddedNodeIdSchema.parse("atompara0001");
      const atomImageId = EmbeddedNodeIdSchema.parse("atomimg00001");

      const session = createSlideshowSession({
        region1Layers: [
          layerJson(IDS.layer1, [
            gridJson(gridId, [
              cellJson(cellId, [
                layerJson(cellLayer1Id, [paragraphJson(hiddenParaId, "Hidden nested text")]),
                layerJson(cellLayer2Id, [
                  {
                    type: "image_block",
                    attrs: {
                      id: atomImageId,
                    },
                  },
                ]),
              ]),
            ]),
          ]),
          layerJson(IDS.layer2, [paragraphJson(IDS.para2, "Active outer layer to delete")]),
        ],
      });
      const { editor } = session;
      const navigation = getEditorNavigationForEditor(editor);

      // Open atom-only cellLayer2Id inside the nested Cell, then open outer layer2 with caret inside it.
      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        cellLayer2Id,
      );
      expect(navigation.authoringLayers.getOpenLayerId(cellId)).toBe(cellLayer2Id);

      navigation.authoringLayers.openAncestorsForTarget(
        getDocumentTreeForEditor(editor).getSnapshot(),
        IDS.layer2,
      );
      placeCaretInNode(editor, IDS.para2);

      // Delete active outer layer2 -> falls back to layer1 -> must select atomImageId in open cellLayer2Id,
      // NOT jump into hidden cellLayer1Id's paragraph or flip cellId's open Layer!
      const deleted = deleteLayer({
        editor,
        destination: { ownerId: IDS.region1, capturedSlotId: IDS.region1, layerId: IDS.layer2 },
      });
      expect(deleted.isOk()).toBe(true);
      expect(navigation.authoringLayers.getOpenLayerId(IDS.region1)).toBe(IDS.layer1);
      expect(navigation.authoringLayers.getOpenLayerId(cellId)).toBe(cellLayer2Id);
      expect(editor.state.selection).toBeInstanceOf(NodeSelection);
      const restoredSelection = editor.state.selection;
      if (!(restoredSelection instanceof NodeSelection))
        throw new Error("Expected a node selection.");
      expect(restoredSelection.node.attrs["id"]).toBe(atomImageId);
    });
  });
});

function createSlideshowSession(options?: {
  readonly region1Layers?: readonly JSONContent[];
  readonly presentation?: PresentationConfigurationV1 | null;
  readonly bringIntoViewImpl?: EditorNavigationEnvironment["bringIntoView"];
  readonly composition?: ReturnType<typeof createCoreScaffoldAuthoringComposition>;
  readonly headless?: boolean;
}): TestSession {
  const composition = options?.composition ?? createCoreScaffoldAuthoringComposition();
  const extensions = [
    ...createCourseDocumentAuthoringExtensions({ editable: true, composition }),
    UndoRedo,
  ];
  const surface1 = makeSlideSurface(
    IDS.surface1,
    IDS.region1,
    options?.region1Layers ?? [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Slide 1")])],
  );
  const surface2 = makeSlideSurface(IDS.surface2, IDS.region2, [
    layerJson(IDS.otherLayer, [paragraphJson(IDS.otherPara, "Slide 2")]),
  ]);

  const editor = new Editor({
    editable: true,
    extensions,
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: {
            id: createEmbeddedNodeId(),
            mode: "slideshow",
            surfaceSize: "16x9",
            overflowMode: "fit",
            presentation: options?.presentation ?? null,
          },
          content: [
            { type: "courseSection", attrs: { id: IDS.courseSection, title: "Section 1" } },
            surface1,
            surface2,
          ],
        },
      ],
    },
  });
  editor.state.doc.check();
  editors.push(editor);

  if (options?.headless) {
    let changed = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changed += 1;
    });
    return {
      editor,
      presentSurface: vi.fn(async () => undefined),
      bringIntoView: vi.fn(async () => undefined),
      changedTransactions: () => changed,
    };
  }

  return attachNavigationEnvironment(editor, options?.bringIntoViewImpl);
}

function createPageSession(): TestSession {
  const composition = createCoreScaffoldAuthoringComposition();
  const extensions = [
    ...createCourseDocumentAuthoringExtensions({ editable: true, composition }),
    UndoRedo,
  ];
  const editor = new Editor({
    editable: true,
    extensions,
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: {
            id: createEmbeddedNodeId(),
            mode: "page",
            surfaceSize: "fluid",
            overflowMode: "grow",
            presentation: null,
          },
          content: [
            {
              type: "surface",
              attrs: { id: IDS.surface1, variant: "page-content" },
              content: [
                {
                  type: "region",
                  attrs: { id: IDS.region1, role: "main" },
                  content: [layerJson(IDS.layer1, [paragraphJson(IDS.para1, "Page text")])],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  editor.state.doc.check();
  editors.push(editor);
  return attachNavigationEnvironment(editor);
}

function attachNavigationEnvironment(
  editor: Editor,
  bringIntoViewImpl?: EditorNavigationEnvironment["bringIntoView"],
): TestSession {
  let changed = 0;
  editor.on("transaction", ({ transaction }) => {
    if (transaction.docChanged) changed += 1;
  });

  const navigation = getEditorNavigationForEditor(editor);
  const presentSurface = vi.fn(async () => undefined);
  const bringIntoView = vi.fn(bringIntoViewImpl ?? (async () => undefined));
  const environment: EditorNavigationEnvironment = {
    presentSurface,
    bringIntoView,
    createActivationTransaction(location) {
      const pos =
        location.selectionTarget.kind === "text"
          ? location.selectionTarget.from
          : location.selectionTarget.pos + 1;
      const clamped = Math.min(Math.max(pos, 1), editor.state.doc.content.size);
      return editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(clamped), 1));
    },
  };
  navigation.setEditor({
    dispatch: (transaction) => editor.view.dispatch(transaction),
    focus: () => editor.commands.focus(),
  });
  navigation.setEnvironment(environment);

  // Register layout activation bindings for any Tabs/Accordion layouts present so navigation reaches Sections.
  const targetInteractions = getSemanticTargetInteractionEnvironmentForEditor(editor);
  editor.state.doc.descendants((node) => {
    if (node.type.name === "layout" && typeof node.attrs["id"] === "string") {
      const layoutId = EmbeddedNodeIdSchema.parse(node.attrs["id"]);
      targetInteractions.registry.register({
        ownerId: layoutId,
        activate: async ({ relationship }) =>
          Object.freeze({
            kind: "revealed" as const,
            ownerId: relationship.ownerId,
            childId: relationship.childId,
          }),
      });
    }
    return true;
  });

  return {
    editor,
    presentSurface,
    bringIntoView,
    changedTransactions: () => changed,
  };
}

function makeSlideSurface(
  surfaceId: EmbeddedNodeId,
  regionId: EmbeddedNodeId,
  layers: readonly JSONContent[],
): JSONContent {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected Region in slide content fixture.");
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

function layerJson(
  id: EmbeddedNodeId,
  content: readonly JSONContent[],
  semanticLabel: string | null = null,
): JSONContent {
  return {
    type: "layer",
    attrs: { id, ...(semanticLabel ? { semanticLabel } : {}) },
    content: [...content],
  };
}

function paragraphJson(id: EmbeddedNodeId, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id },
    ...(text ? { content: [{ type: "text", text }] } : {}),
  };
}

function gridJson(id: EmbeddedNodeId, cells: readonly JSONContent[]): JSONContent {
  const width = Number((1 / cells.length).toFixed(6));
  return {
    type: "grid",
    attrs: { id, columnWidths: cells.map(() => width) },
    content: [...cells],
  };
}

function cellJson(id: EmbeddedNodeId, layers: readonly JSONContent[]): JSONContent {
  return {
    type: "cell",
    attrs: { id },
    content: [...layers],
  };
}

function tabsJson(): JSONContent {
  const created = tabsLayoutDefinition.createContent({});
  const layout: JSONContent = {
    ...created,
    attrs: { ...created.attrs, id: IDS.tabsLayout },
    content: [
      {
        type: "section",
        attrs: { id: IDS.tabsSection, label: "Tab 1" },
        content: [layerJson(IDS.tabsLayer1, [paragraphJson(IDS.tabsPara1, "Tab body")])],
      },
    ],
  };
  assignMissingNodeIds(layout);
  return layout;
}

function accordionJson(): JSONContent {
  const created = accordionLayoutDefinition.createContent({});
  const layout: JSONContent = {
    ...created,
    attrs: { ...created.attrs, id: IDS.accordionLayout },
    content: [
      {
        type: "section",
        attrs: {
          id: IDS.accordionSection,
          role: "accordion-panel",
          options: { defaultOpen: true },
        },
        content: [
          {
            type: "accordion_section_title",
            attrs: { id: IDS.accordionTitle },
            content: [paragraphJson(IDS.accordionTitlePara, "Accordion heading")],
          },
          {
            type: "accordion_section_panel",
            attrs: { id: IDS.accordionPanel },
            content: [
              layerJson(IDS.accordionLayer1, [paragraphJson(IDS.accordionPara1, "Accordion body")]),
            ],
          },
        ],
      },
    ],
  };
  assignMissingNodeIds(layout);
  return layout;
}

function placeCaretInNode(editor: Editor, nodeId: EmbeddedNodeId): void {
  const { pos } = findNodeById(editor.state.doc, nodeId);
  const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos + 1));
  editor.view.dispatch(tr);
}

function findNodeById(
  doc: ProseMirrorNode,
  id: EmbeddedNodeId,
): { readonly node: ProseMirrorNode; readonly pos: number } {
  let match: { readonly node: ProseMirrorNode; readonly pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (node.attrs["id"] === id) {
      match = { node, pos };
      return false;
    }
    return true;
  });
  if (!match) throw new Error(`Node "${id}" not found in document.`);
  return match;
}

function orderedLayerIds(editor: Editor, slotId: EmbeddedNodeId): readonly EmbeddedNodeId[] {
  const { node } = findNodeById(editor.state.doc, slotId);
  const ids: EmbeddedNodeId[] = [];
  node.forEach((child) => {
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

function collectNodeIds(root: ProseMirrorNode): Set<EmbeddedNodeId> {
  const ids = new Set<EmbeddedNodeId>();
  if (typeof root.attrs["id"] === "string") ids.add(EmbeddedNodeIdSchema.parse(root.attrs["id"]));
  root.descendants((node) => {
    if (typeof node.attrs["id"] === "string") ids.add(EmbeddedNodeIdSchema.parse(node.attrs["id"]));
    return true;
  });
  return ids;
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a fixture value.");
  return value;
}

function requireSlideshowCourseStructure(editor: Editor) {
  const courseStructure = projectAuthoringCourseStructure(editor.state.doc);
  if (courseStructure?.kind !== "slideshow") throw new Error("Expected a Slideshow document.");
  return courseStructure;
}
