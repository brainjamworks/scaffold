// @vitest-environment jsdom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { DocumentItemLocation } from "@/document/model/document-tree";
import { DocumentTreeSnapshotBuildError } from "@/document/model/document-tree/document-tree-snapshot-builder";
import { projectAuthoringCourseStructure } from "@/document/authoring/course-structure/project-authoring-course-structure";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import {
  APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES,
  DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE,
  DOCUMENT_TREE_LIFECYCLE_COURSE_DOCUMENT_ID,
  createCompleteDocumentTreeLifecycleDocument,
  createDocumentTreeLifecycleDocument,
  documentTreeLifecycleLayerIdForOwner,
  documentTreeLifecycleRegionIdForOwner,
  requireDocumentTreeLifecycleNodeById,
} from "@/composition/application/testing/document-tree-lifecycle-fixtures";
import { authorizeExplicitLayerStructuralSteps } from "@/document/model/layers/layer-editing-policy";

import { getDocumentTreeForEditor } from "./document-tree";
import { getEditorNavigationForEditor } from "./editor-navigation";
import { projectEditorSelection } from "./editor-navigation/editor-selection-projection";
import { authoringLayerNodeViewProjection } from "./layers/authoring-layer-node-view-projection";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { ACTIVATING_BLOCK_MEMBER_OWNER_TYPES } from "@/document/authoring/testing/activating-member-owners";

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("document authoring lifecycle", () => {
  it("interrupts pending mounted activation on editor teardown without stale authoring follow-up", async () => {
    const editor = createLifecycleEditor(createCompleteDocumentTreeLifecycleDocument());
    const controller = getEditorNavigationForEditor(editor);
    const family = APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES.find(
      (candidate) => candidate.ownerNodeType === "flashcard",
    );
    if (!family) throw new Error("Expected activating Flashcard lifecycle family");
    const started = deferred<void>();
    const completion = deferred<void>();
    const dispatch = vi.fn();
    const focus = vi.fn();
    const createActivationTransaction = vi.fn((location: DocumentItemLocation) =>
      transactionForLocation(editor, location),
    );
    const bringIntoView = vi.fn(async () => undefined);
    controller.setEditor({ dispatch, focus });
    controller.setEnvironment({
      presentSurface: async () => undefined,
      createActivationTransaction,
      bringIntoView,
    });
    expect(
      getSemanticTargetInteractionEnvironmentForEditor(editor).registry.resolve(family.ownerId)
        .kind,
    ).toBe("unavailable");
    getSemanticTargetInteractionEnvironmentForEditor(editor).registry.register({
      ownerId: family.ownerId,
      async activate({ relationship }) {
        started.resolve(undefined);
        await completion.promise;
        return {
          kind: "revealed" as const,
          ownerId: family.ownerId,
          childId: relationship.childId,
        };
      },
    });

    const activation = controller.showTarget(family.memberIds.second, {
      origin: "document-outline",
      focusEditor: true,
    });
    await started.promise;
    editor.destroy();
    completion.resolve(undefined);

    await expect(activation).resolves.toEqual({
      kind: "interrupted",
      id: family.memberIds.second,
    });
    expect(createActivationTransaction).not.toHaveBeenCalled();
    expect(bringIntoView).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("atomically replaces the complete family matrix with current locations and selection", async () => {
    const editor = createLifecycleEditor(createCompleteDocumentTreeLifecycleDocument());
    const controller = getEditorNavigationForEditor(editor);
    const baseline = getDocumentTreeForEditor(editor).getSnapshot();
    const baselineNodes = new Map(
      APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES.map((family) => [
        family.memberIds.first,
        requireDocumentTreeLifecycleNodeById(editor.state.doc, family.memberIds.first).node,
      ]),
    );
    const baselineLocations = new Map(
      APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES.map((family) => [
        family.memberIds.first,
        baseline.locationById.get(family.memberIds.first),
      ]),
    );
    const movedFamily = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[0]);
    const survivingId = movedFamily.memberIds.first;
    const deletedFamily = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[2]);
    const deletedId = deletedFamily.memberIds.second;
    controller.reportComponentSelection(survivingId);
    const semanticsBeforeReplacement = getDocumentTreeForEditor(editor).getSnapshot();
    let publications = 0;
    const unsubscribe = getDocumentTreeForEditor(editor).subscribe(() => {
      publications += 1;
    });

    dispatchReplacement(editor, createReplacementDocument());

    const current = getDocumentTreeForEditor(editor).getSnapshot();
    expect(publications).toBe(1);
    expect(current).not.toBe(semanticsBeforeReplacement);
    expect(current.revision).toBe(1);
    expect(Object.isFrozen(current)).toBe(true);
    expect(controller.getSelectionSnapshot()).toMatchObject({
      selectedId: survivingId,
      selectionOrigin: "component",
    });
    expect(current.itemById.has(deletedId)).toBe(false);
    expect(current.parentById.has(deletedId)).toBe(false);
    expect(current.locationById.has(deletedId)).toBe(false);

    for (const family of APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES) {
      const memberId = family.memberIds.first;
      const currentNode = requireDocumentTreeLifecycleNodeById(editor.state.doc, memberId);
      const currentLocation = current.locationById.get(memberId);
      expect(current.itemById.get(memberId)).toMatchObject({
        id: memberId,
        nodeType: family.memberNodeType,
      });
      expect(current.parentById.get(memberId)).toBe(family.ownerId);
      expect(currentLocation).toMatchObject({
        id: memberId,
        from: currentNode.pos,
        to: currentNode.pos + currentNode.node.nodeSize,
        authoringAnchorId: family.ownerId,
      });
      expect(currentLocation?.from).not.toBe(baselineLocations.get(memberId)?.from);
      expect(currentLocation).not.toBe(baselineLocations.get(memberId));
      expect(currentNode.node).not.toBe(baselineNodes.get(memberId));
      expect(currentLocation?.activationPath).not.toBe(
        baselineLocations.get(memberId)?.activationPath,
      );
      if (ACTIVATING_BLOCK_MEMBER_OWNER_TYPES.has(family.ownerNodeType)) {
        expect(currentLocation?.activationPath).toEqual([
          {
            ownerId: documentTreeLifecycleRegionIdForOwner(family.ownerId),
            childId: documentTreeLifecycleLayerIdForOwner(family.ownerId),
            ownerKind: "region",
          },
          { ownerId: family.ownerId, childId: memberId, ownerKind: "block" },
        ]);
      } else {
        expect(currentLocation?.activationPath).toEqual([
          {
            ownerId: documentTreeLifecycleRegionIdForOwner(family.ownerId),
            childId: documentTreeLifecycleLayerIdForOwner(family.ownerId),
            ownerKind: "region",
          },
        ]);
      }
    }
    const reorderedFamily = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[1]);
    expect(current.itemById.get(reorderedFamily.ownerId)?.children.map(({ id }) => id)).toEqual([
      reorderedFamily.memberIds.second,
      reorderedFamily.memberIds.first,
    ]);

    const currentMovedOwnerLocation = current.locationById.get(movedFamily.ownerId);
    const bringIntoView = vi.fn(async () => undefined);
    const createActivationTransaction = vi.fn((location: DocumentItemLocation) =>
      transactionForLocation(editor, location),
    );
    const focus = vi.fn();
    controller.setEditor({
      dispatch: (transaction) => editor.view.dispatch(transaction),
      focus,
    });
    controller.setEnvironment({
      presentSurface: async () => undefined,
      bringIntoView,
      createActivationTransaction,
    });

    // Contract update: 062fb1ab gave the Annotated Figure — the family at index 0,
    // and so this test's moved family — an interactive control binding, making its
    // annotations reachable only through a mounted owner. With no activation
    // binding registered here, navigation resolves to the owner, which is exactly
    // what the bringIntoView assertions below already expect.
    await expect(
      controller.showTarget(survivingId, { origin: "document-outline" }),
    ).resolves.toEqual({
      kind: "reached-owner",
      requestedId: survivingId,
      ownerId: movedFamily.ownerId,
      reason: "owner-unmounted",
    });
    expect(bringIntoView).toHaveBeenCalledWith(currentMovedOwnerLocation, "smooth");
    expect(bringIntoView).not.toHaveBeenCalledWith(
      baseline.locationById.get(movedFamily.ownerId),
      "smooth",
    );
    expect(createActivationTransaction).toHaveBeenCalledTimes(2);
    expect(controller.getSelectionSnapshot()).toMatchObject({
      selectedId: survivingId,
      selectionOrigin: "document-outline",
    });
    expect(getDocumentTreeForEditor(editor).getSnapshot()).toBe(current);
    expect(focus).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("falls back on deletion and reconstructs fresh addressability through undo and redo", () => {
    const editor = createLifecycleEditor(createCompleteDocumentTreeLifecycleDocument());
    const controller = getEditorNavigationForEditor(editor);
    const deletedFamily = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[2]);
    const deletedId = deletedFamily.memberIds.second;
    const baseline = getDocumentTreeForEditor(editor).getSnapshot();
    const baselineLocation = baseline.locationById.get(deletedId);
    controller.reportComponentSelection(deletedId);
    let publications = 0;
    const unsubscribe = getDocumentTreeForEditor(editor).subscribe(() => {
      publications += 1;
    });

    dispatchReplacement(editor, createReplacementDocument());
    const replaced = getDocumentTreeForEditor(editor).getSnapshot();
    expect(publications).toBe(1);
    expect(replaced.revision).toBe(1);
    expect(controller.getSelectionSnapshot().selectedId).toBe(deletedFamily.ownerId);
    expect(replaced.itemById.has(deletedId)).toBe(false);

    expect(editor.commands.undo()).toBe(true);
    const undone = getDocumentTreeForEditor(editor).getSnapshot();
    const restoredNode = requireDocumentTreeLifecycleNodeById(editor.state.doc, deletedId);
    expect(publications).toBe(2);
    expect(undone.revision).toBe(2);
    expect(undone).not.toBe(baseline);
    expect(undone).not.toBe(replaced);
    expect(undone.itemById.has(deletedId)).toBe(true);
    expect(undone.parentById.get(deletedId)).toBe(deletedFamily.ownerId);
    expect(undone.locationById.get(deletedId)).toMatchObject({
      from: restoredNode.pos,
      to: restoredNode.pos + restoredNode.node.nodeSize,
    });
    expect(undone.locationById.get(deletedId)).not.toBe(baselineLocation);
    const undoneSelection = controller.getSelectionSnapshot().selectedId;
    expect(undoneSelection).not.toBeNull();
    expect(undone.itemById.has(requirePresent(undoneSelection))).toBe(true);

    expect(editor.commands.redo()).toBe(true);
    const redone = getDocumentTreeForEditor(editor).getSnapshot();
    expect(publications).toBe(3);
    expect(redone.revision).toBe(3);
    expect(redone).not.toBe(replaced);
    expect(redone).not.toBe(undone);
    expect(redone.itemById.has(deletedId)).toBe(false);
    expect(redone.parentById.has(deletedId)).toBe(false);
    expect(redone.locationById.has(deletedId)).toBe(false);
    const redoneSelection = controller.getSelectionSnapshot().selectedId;
    expect(redoneSelection).not.toBeNull();
    expect(redone.itemById.has(requirePresent(redoneSelection))).toBe(true);
    unsubscribe();
  });

  it("reuses the document tree snapshot for selection and presentation/activity-only work", () => {
    const editor = createLifecycleEditor(createCompleteDocumentTreeLifecycleDocument());
    const semantics = getDocumentTreeForEditor(editor).getSnapshot();
    const catalogue = getControlCapabilityCatalogueForEditor(editor);
    let replacements = 0;
    let previousSemantics = semantics;
    const unsubscribe = getDocumentTreeForEditor(editor).subscribe(() => {
      const current = getDocumentTreeForEditor(editor).getSnapshot();
      if (current === previousSemantics) return;
      previousSemantics = current;
      replacements += 1;
    });
    const targetId = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[1]).memberIds.first;
    const targetLocation = semantics.locationById.get(targetId);
    if (!targetLocation) throw new Error(`Expected lifecycle target ${targetId}.`);

    editor.view.dispatch(transactionForLocation(editor, targetLocation));
    expect(getDocumentTreeForEditor(editor).getSnapshot()).toBe(semantics);
    expect(getControlCapabilityCatalogueForEditor(editor)).toBe(catalogue);
    expect(replacements).toBe(0);

    editor.view.dispatch(editor.state.tr.setMeta("presentation-activity", { active: true }));
    expect(getDocumentTreeForEditor(editor).getSnapshot()).toBe(semantics);
    expect(getControlCapabilityCatalogueForEditor(editor)).toBe(catalogue);
    expect(replacements).toBe(0);
    unsubscribe();
  });

  it("replaces the current catalogue with a document tree revision and drops deleted targets", () => {
    const editor = createLifecycleEditor(createCompleteDocumentTreeLifecycleDocument());
    const deletedTarget = requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[2]).memberIds
      .second;
    const initial = getControlCapabilityCatalogueForEditor(editor);
    const initialResolution = initial.resolve(deletedTarget);
    // Contract update: 062fb1ab gave interactive Blocks control bindings, so a
    // Gallery item is no longer a passive target with no declared capabilities —
    // it resolves against its owning Gallery. The point of this test is that the
    // target is live *before* the replacement and dropped after it.
    expect(initialResolution.isOk()).toBe(true);
    if (initialResolution.isErr()) throw new Error("Expected a resolvable target.");
    expect(initialResolution.value).toMatchObject({
      targetId: deletedTarget,
      ownerId: requirePresent(APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES[2]).ownerId,
    });

    dispatchReplacement(editor, createReplacementDocument());

    const replaced = getControlCapabilityCatalogueForEditor(editor);
    const replacedResolution = replaced.resolve(deletedTarget);
    expect(replaced).not.toBe(initial);
    expect(replacedResolution.isErr()).toBe(true);
    if (replacedResolution.isOk()) throw new Error("Expected a deleted target resolution.");
    expect(replacedResolution.error).toEqual({
      reason: "target-not-public",
      targetId: deletedTarget,
    });
    expect(getControlCapabilityCatalogueForEditor(editor)).toBe(replaced);
  });

  it("publishes one synchronous consistent update across split, empty split, join and undo/redo", () => {
    const surfaceId = lifecycleId("s", "split");
    const proseId = lifecycleId("p", "prose");
    const emptyId = lifecycleId("p", "empty");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: proseId, semanticLabel: "Lead prose" },
          content: [{ type: "text", text: "Split this prose" }],
        },
        { type: "paragraph", attrs: { id: emptyId } },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const observed: Array<{
      readonly revision: number;
      readonly stateParagraphIds: readonly string[];
      readonly treeChildIds: readonly EmbeddedNodeId[];
      readonly selectedId: EmbeddedNodeId | null;
      readonly projectedSelectionId: EmbeddedNodeId | null;
    }> = [];
    const unsubscribeTree = tree.subscribe(() => {
      const snapshot = tree.getSnapshot();
      observed.push({
        revision: snapshot.revision,
        stateParagraphIds: collectParagraphs(editor.state.doc).map(({ id }) => String(id)),
        treeChildIds: (snapshot.itemById.get(surfaceId)?.children ?? []).map(({ id }) => id),
        selectedId: navigation.getSelectionSnapshot().selectedId,
        projectedSelectionId: projectEditorSelection(editor.state.selection, snapshot.itemById),
      });
    });

    // Mid-paragraph split
    const prosePos = findNodePosById(editor.state.doc, proseId);
    expect(editor.commands.setTextSelection(prosePos + 6)).toBe(true);
    expect(observed).toHaveLength(0);
    expect(editor.commands.splitBlock()).toBe(true);

    expect(observed).toHaveLength(1);
    const afterMidSplit = collectParagraphs(editor.state.doc);
    expect(afterMidSplit).toHaveLength(3);
    const [firstHalf, secondHalf, trailingEmpty] = afterMidSplit;
    expect(firstHalf).toMatchObject({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(EmbeddedNodeIdSchema.safeParse(secondHalf?.id).success).toBe(true);
    expect(secondHalf?.id).not.toBe(proseId);
    expect(secondHalf?.text).toBe(" this prose");
    expect(secondHalf?.semanticLabel).toBeNull();
    expect(trailingEmpty?.id).toBe(emptyId);
    expect(tree.getSnapshot().diagnostics).toEqual([]);
    expect(observed[0]).toEqual({
      revision: 1,
      stateParagraphIds: [proseId, requirePresent(secondHalf).id, emptyId],
      treeChildIds: [proseId, requirePresent(secondHalf).id, emptyId],
      selectedId: requirePresent(secondHalf).id,
      projectedSelectionId: requirePresent(secondHalf).id,
    });

    // Undo / redo mid-paragraph split
    expect(editor.commands.undo()).toBe(true);
    expect(observed).toHaveLength(2);
    expect(collectParagraphs(editor.state.doc)).toEqual([
      { id: proseId, text: "Split this prose", semanticLabel: "Lead prose" },
      { id: emptyId, text: "", semanticLabel: null },
    ]);
    expect(observed[1]).toMatchObject({
      revision: 2,
      treeChildIds: [proseId, emptyId],
      selectedId: proseId,
      projectedSelectionId: proseId,
    });

    expect(editor.commands.redo()).toBe(true);
    expect(observed).toHaveLength(3);
    expect(collectParagraphs(editor.state.doc).map(({ id }) => id)).toEqual([
      proseId,
      requirePresent(secondHalf).id,
      emptyId,
    ]);
    expect(observed[2]).toMatchObject({
      revision: 3,
      treeChildIds: [proseId, requirePresent(secondHalf).id, emptyId],
      selectedId: requirePresent(secondHalf).id,
      projectedSelectionId: requirePresent(secondHalf).id,
    });

    // Split at start of paragraph preserves stable ID on the moved text
    const startPos = findNodePosById(editor.state.doc, proseId) + 1;
    expect(editor.commands.setTextSelection(startPos)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);
    expect(observed).toHaveLength(4);
    const afterStartSplit = collectParagraphs(editor.state.doc);
    expect(afterStartSplit).toHaveLength(4);
    expect(afterStartSplit[0]?.text).toBe("");
    expect(EmbeddedNodeIdSchema.safeParse(afterStartSplit[0]?.id).success).toBe(true);
    expect(afterStartSplit[0]?.id).not.toBe(proseId);
    expect(afterStartSplit[1]).toMatchObject({ id: proseId, text: "Split" });
    expect(new Set(afterStartSplit.map(({ id }) => id)).size).toBe(4);
    expect(observed[3]).toMatchObject({
      revision: 4,
      selectedId: observed[3]?.projectedSelectionId,
    });

    // Split on an empty paragraph creates two distinct stable IDs and joins cleanly
    editor.view.dispatch(closeHistory(editor.state.tr));
    const emptyPos = findNodePosById(editor.state.doc, emptyId) + 1;
    expect(editor.commands.setTextSelection(emptyPos)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);
    expect(observed).toHaveLength(5);
    const afterEmptySplit = collectParagraphs(editor.state.doc);
    expect(afterEmptySplit).toHaveLength(5);
    expect(new Set(afterEmptySplit.map(({ id }) => id)).size).toBe(5);
    for (const paragraph of afterEmptySplit) {
      expect(EmbeddedNodeIdSchema.safeParse(paragraph.id).success).toBe(true);
    }
    expect(observed[4]?.selectedId).toBe(observed[4]?.projectedSelectionId);

    editor.view.dispatch(closeHistory(editor.state.tr));
    expect(editor.commands.joinBackward()).toBe(true);
    expect(observed).toHaveLength(6);
    const afterEmptyJoin = collectParagraphs(editor.state.doc);
    expect(afterEmptyJoin).toHaveLength(4);
    expect(new Set(afterEmptyJoin.map(({ id }) => id)).size).toBe(4);
    expect(observed[5]?.selectedId).toBe(observed[5]?.projectedSelectionId);

    // Undo / redo empty join and empty split
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toHaveLength(5);
    expect(collectParagraphs(editor.state.doc).map(({ id }) => id)).toEqual(
      afterEmptySplit.map(({ id }) => id),
    );
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toHaveLength(4);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toHaveLength(5);
    expect(collectParagraphs(editor.state.doc).map(({ id }) => id)).toEqual(
      afterEmptySplit.map(({ id }) => id),
    );
    expect(tree.getSnapshot().diagnostics).toEqual([]);
    unsubscribeTree();
  });

  it("handles split and join inside an active Layer under Layer editing boundaries", () => {
    const surfaceId = lifecycleId("s", "layer");
    const regionId = lifecycleId("r", "layer");
    const layerId = lifecycleId("l", "layer");
    const proseId = lifecycleId("p", "layer");
    const editor = createJsonLifecycleEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: { id: lifecycleId("c", "layer"), mode: "page" },
          content: [
            {
              type: "surface",
              attrs: { id: surfaceId, variant: "page-default" },
              content: [
                {
                  type: "region",
                  attrs: { id: regionId, role: "main" },
                  content: [
                    {
                      type: "layer",
                      attrs: { id: layerId },
                      content: [
                        {
                          type: "paragraph",
                          attrs: { id: proseId },
                          content: [{ type: "text", text: "Layer prose split" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    let publications = 0;
    const unsubscribe = tree.subscribe(() => {
      publications += 1;
    });

    const prosePos = findNodePosById(editor.state.doc, proseId);
    expect(editor.commands.setTextSelection(prosePos + 6)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);

    const paragraphs = collectParagraphs(editor.state.doc);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.id).toBe(proseId);
    expect(paragraphs[1]?.id).not.toBe(proseId);
    expect(EmbeddedNodeIdSchema.safeParse(paragraphs[1]?.id).success).toBe(true);
    expect(publications).toBe(1);
    expect(
      tree
        .getSnapshot()
        .itemById.get(layerId)
        ?.children.map(({ id }) => id),
    ).toEqual(paragraphs.map(({ id }) => id));
    expect(navigation.getSelectionSnapshot().selectedId).toBe(paragraphs[1]?.id);

    expect(editor.commands.joinBackward()).toBe(true);
    expect(publications).toBe(2);
    expect(
      tree
        .getSnapshot()
        .itemById.get(layerId)
        ?.children.map(({ id }) => id),
    ).toEqual([proseId]);
    expect(navigation.getSelectionSnapshot().selectedId).toBe(proseId);
    unsubscribe();
  });

  it("repairs ordinary pasted HTML node IDs before publishing the strict document tree and preserves undo/redo", () => {
    const surfaceId = lifecycleId("s", "paste");
    const firstId = lifecycleId("p", "first");
    const secondId = lifecycleId("p", "second");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId },
          content: [{ type: "text", text: "Hello world" }],
        },
        {
          type: "paragraph",
          attrs: { id: secondId },
          content: [{ type: "text", text: "Trailing" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    let publications = 0;
    const unsubscribe = tree.subscribe(() => {
      publications += 1;
      const snapshot = tree.getSnapshot();
      expect(navigation.getSelectionSnapshot().selectedId).toBe(
        projectEditorSelection(editor.state.selection, snapshot.itemById),
      );
    });

    const firstPos = findNodePosById(editor.state.doc, firstId);
    expect(editor.commands.setTextSelection(firstPos + 7)).toBe(true);
    dispatchHtmlPaste(
      editor,
      `<p data-id="${firstId}">Alpha</p><p data-id="${secondId}">Beta</p>`,
      "Alpha\nBeta",
    );

    expect(publications).toBe(1);
    const afterPaste = collectParagraphs(editor.state.doc);
    expect(afterPaste).toHaveLength(3);
    const ids = afterPaste.map(({ id }) => id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(EmbeddedNodeIdSchema.safeParse(id).success).toBe(true);
    expect(ids[0]).toBe(firstId);
    expect(ids[1]).not.toBe(firstId);
    expect(ids[1]).not.toBe(secondId);
    expect(ids[2]).toBe(secondId);
    expect(
      tree
        .getSnapshot()
        .itemById.get(surfaceId)
        ?.children.map(({ id }) => id),
    ).toEqual(ids);
    expect(tree.getSnapshot().diagnostics).toEqual([]);

    expect(editor.commands.undo()).toBe(true);
    expect(publications).toBe(2);
    expect(collectParagraphs(editor.state.doc).map(({ id }) => id)).toEqual([firstId, secondId]);

    expect(editor.commands.redo()).toBe(true);
    expect(publications).toBe(3);
    expect(collectParagraphs(editor.state.doc).map(({ id }) => id)).toEqual(ids);
    unsubscribe();
  });

  it("preserves the strict duplicate-item-id invariant on final published trees without corrupting editor state", () => {
    const surfaceId = lifecycleId("s", "dupinv");
    const firstId = lifecycleId("p", "orig01");
    const secondId = lifecycleId("p", "orig02");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId },
          content: [{ type: "text", text: "Original" }],
        },
        {
          type: "paragraph",
          attrs: { id: secondId },
          content: [{ type: "text", text: "Sibling" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const baselineSnapshot = tree.getSnapshot();
    const baselineSelection = navigation.getSelectionSnapshot();
    const baselineDoc = editor.state.doc;
    let treeUpdates = 0;
    let selectionUpdates = 0;
    const unsubscribeTree = tree.subscribe(() => {
      treeUpdates += 1;
    });
    const unsubscribeSelection = navigation.subscribeSelection(() => {
      selectionUpdates += 1;
    });

    const secondPos = findNodePosById(editor.state.doc, secondId);
    const secondNode = requirePresent(editor.state.doc.nodeAt(secondPos));
    const duplicateParagraph = editor.schema.nodeFromJSON({
      type: "paragraph",
      attrs: { id: firstId },
      content: [{ type: "text", text: "Illegal duplicate" }],
    });

    let caughtError: unknown = null;
    try {
      editor.view.dispatch(
        editor.state.tr.insert(secondPos + secondNode.nodeSize, duplicateParagraph),
      );
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(DocumentTreeSnapshotBuildError);
    expect(caughtError).toMatchObject({
      code: "duplicate-item-id",
      itemId: firstId,
    });

    expect(editor.state.doc).toBe(baselineDoc);
    expect(tree.getSnapshot()).toBe(baselineSnapshot);
    expect(navigation.getSelectionSnapshot()).toBe(baselineSelection);
    expect(treeUpdates).toBe(0);
    expect(selectionUpdates).toBe(0);

    // Subsequent valid edits continue cleanly from the uncorrupted state
    const firstPos = findNodePosById(editor.state.doc, firstId);
    editor.view.dispatch(editor.state.tr.insertText("Updated ", firstPos + 1));
    expect(treeUpdates).toBe(1);
    expect(tree.getSnapshot().revision).toBe(1);
    unsubscribeTree();
    unsubscribeSelection();
  });

  it("ignores speculative state.apply transactions that are never dispatched", () => {
    const surfaceId = lifecycleId("s", "spec");
    const proseId = lifecycleId("p", "spec01");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: proseId },
          content: [{ type: "text", text: "Baseline" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    let publications = 0;
    const unsubscribe = tree.subscribe(() => {
      publications += 1;
    });
    const prosePos = findNodePosById(editor.state.doc, proseId);

    const speculative = editor.state.apply(editor.state.tr.insertText("Draft ", prosePos + 1));
    expect(speculative.doc.textContent).toContain("Draft Baseline");
    expect(publications).toBe(0);
    expect(tree.getSnapshot().revision).toBe(0);

    editor.view.dispatch(editor.state.tr.insertText("Real ", prosePos + 1));
    expect(publications).toBe(1);
    expect(tree.getSnapshot().revision).toBe(1);
    unsubscribe();
  });

  it("defers and coalesces Layer notifications until view.update on simultaneous remove L2 + select non-fallback L3 without transient L1 or false orphan resolveOwner", () => {
    const surfaceId = lifecycleId("s", "lcoal");
    const regionId = lifecycleId("r", "lcoal");
    const layer1Id = lifecycleId("l", "lcoal1");
    const layer2Id = lifecycleId("l", "lcoal2");
    const layer3Id = lifecycleId("l", "lcoal3");
    const para1Id = lifecycleId("p", "lcoal1");
    const para2Id = lifecycleId("p", "lcoal2");
    const para3Id = lifecycleId("p", "lcoal3");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "First" },
        { id: layer2Id, paraId: para2Id, text: "Second" },
        { id: layer3Id, paraId: para3Id, text: "Third" },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;

    // Open L2 and put caret inside L2.
    layers.openAncestorsForTarget(tree.getSnapshot(), layer2Id);
    const para2Pos = findNodePosById(editor.state.doc, para2Id);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, para2Pos + 1)),
    );
    expect(layers.getOpenLayerId(regionId)).toBe(layer2Id);

    const layerObservations: Array<{
      readonly openLayerId: EmbeddedNodeId | null;
      readonly stateHasLayer2: boolean;
      readonly treeHasLayer2: boolean;
      readonly selectedId: EmbeddedNodeId | null;
      readonly projectedSelectionId: EmbeddedNodeId | null;
      readonly removedOwnerResolution: unknown;
    }> = [];
    const unsubscribeLayers = layers.subscribe(() => {
      const snapshot = tree.getSnapshot();
      layerObservations.push({
        openLayerId: layers.getOpenLayerId(regionId),
        stateHasLayer2: hasNodeWithId(editor.state.doc, layer2Id),
        treeHasLayer2: snapshot.itemById.has(layer2Id),
        selectedId: navigation.getSelectionSnapshot().selectedId,
        projectedSelectionId: projectEditorSelection(editor.state.selection, snapshot.itemById),
        removedOwnerResolution: requirePresent(authoringLayerNodeViewProjection.resolveOwner)(
          editor,
          layer2Id,
          {
            previouslyOwned: true,
          },
        ),
      });
    });

    // Simultaneously delete active L2 (whose fallback would be L1) AND move selection to non-fallback L3.
    const layer2Pos = findNodePosById(editor.state.doc, layer2Id);
    const layer2Node = requirePresent(editor.state.doc.nodeAt(layer2Pos));
    const tr = editor.state.tr.delete(layer2Pos, layer2Pos + layer2Node.nodeSize);
    authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [regionId] });
    const para3PosAfterDelete = findNodePosById(tr.doc, para3Id);
    tr.setSelection(TextSelection.create(tr.doc, para3PosAfterDelete + 1));

    editor.view.dispatch(tr);

    // Must publish ONCE with final L3 (never transient L1), after editor.state/tree/navigation commit,
    // and removed previously-owned Layer must resolve as removed rather than throwing false orphan error.
    expect(layerObservations).toEqual([
      {
        openLayerId: layer3Id,
        stateHasLayer2: false,
        treeHasLayer2: false,
        selectedId: para3Id,
        projectedSelectionId: para3Id,
        removedOwnerResolution: { status: "removed" },
      },
    ]);
    unsubscribeLayers();
  });

  it("keeps editor.state, tree, layers and selection coherent and observable when a Layer subscriber throws", () => {
    const surfaceId = lifecycleId("s", "lthrw");
    const regionId = lifecycleId("r", "lthrw");
    const layer1Id = lifecycleId("l", "lthrw1");
    const layer2Id = lifecycleId("l", "lthrw2");
    const layer3Id = lifecycleId("l", "lthrw3");
    const para1Id = lifecycleId("p", "lthrw1");
    const para2Id = lifecycleId("p", "lthrw2");
    const para3Id = lifecycleId("p", "lthrw3");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "First" },
        { id: layer2Id, paraId: para2Id, text: "Second" },
        { id: layer3Id, paraId: para3Id, text: "Third" },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;

    layers.openAncestorsForTarget(tree.getSnapshot(), layer2Id);
    const para2Pos = findNodePosById(editor.state.doc, para2Id);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, para2Pos + 1)),
    );
    expect(layers.getOpenLayerId(regionId)).toBe(layer2Id);

    const healthyLayerOpenIds: Array<EmbeddedNodeId | null> = [];
    const selectionObservations: Array<EmbeddedNodeId | null> = [];
    const unsubscribeBroken = layers.subscribe(() => {
      throw new Error("broken layer subscriber");
    });
    const unsubscribeHealthy = layers.subscribe(() => {
      healthyLayerOpenIds.push(layers.getOpenLayerId(regionId));
    });
    const unsubscribeSelection = navigation.subscribeSelection(() => {
      selectionObservations.push(navigation.getSelectionSnapshot().selectedId);
    });

    const layer2Pos = findNodePosById(editor.state.doc, layer2Id);
    const layer2Node = requirePresent(editor.state.doc.nodeAt(layer2Pos));
    const tr = editor.state.tr.delete(layer2Pos, layer2Pos + layer2Node.nodeSize);
    authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [regionId] });
    const para3PosAfterDelete = findNodePosById(tr.doc, para3Id);
    tr.setSelection(TextSelection.create(tr.doc, para3PosAfterDelete + 1));

    expect(() => editor.view.dispatch(tr)).toThrow("broken layer subscriber");

    // No split state: editor.state, tree, layers, and selection are all committed coherently.
    expect(hasNodeWithId(editor.state.doc, layer2Id)).toBe(false);
    expect(tree.getSnapshot().itemById.has(layer2Id)).toBe(false);
    expect(layers.getOpenLayerId(regionId)).toBe(layer3Id);
    expect(navigation.getSelectionSnapshot().selectedId).toBe(para3Id);
    expect(projectEditorSelection(editor.state.selection, tree.getSnapshot().itemById)).toBe(
      para3Id,
    );
    expect(healthyLayerOpenIds).toEqual([layer3Id]);
    expect(selectionObservations).toEqual([para3Id]);

    // After removing the broken subscriber, subsequent edits continue cleanly.
    unsubscribeBroken();
    const para3PosNow = findNodePosById(editor.state.doc, para3Id);
    editor.view.dispatch(editor.state.tr.insertText("Recovered ", para3PosNow + 1));
    expect(layers.getOpenLayerId(regionId)).toBe(layer3Id);
    expect(navigation.getSelectionSnapshot().selectedId).toBe(para3Id);
    expect(editor.state.doc.nodeAt(para3PosNow)?.textContent).toBe("Recovered Third");
    unsubscribeHealthy();
    unsubscribeSelection();
  });

  it("defers pending Layer activation reconciliation until view.update commit", async () => {
    const surfaceId = lifecycleId("s", "lpend");
    const regionId = lifecycleId("r", "lpend");
    const layer1Id = lifecycleId("l", "lpend1");
    const layer2Id = lifecycleId("l", "lpend2");
    const layer3Id = lifecycleId("l", "lpend3");
    const para1Id = lifecycleId("p", "lpend1");
    const para2Id = lifecycleId("p", "lpend2");
    const para3Id = lifecycleId("p", "lpend3");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "First" },
        { id: layer2Id, paraId: para2Id, text: "Second" },
        { id: layer3Id, paraId: para3Id, text: "Third" },
      ]),
    );
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;
    const viewRoot = document.createElement("div");
    document.body.append(viewRoot);
    const unsubscribeMounted = layers.subscribeMountedView(viewRoot, () => undefined);

    const resolution =
      getSemanticTargetInteractionEnvironmentForEditor(editor).registry.resolve(regionId);
    if (resolution.kind !== "resolved") throw new Error("Expected Region activation binding.");
    let settled = false;
    const pendingActivation = resolution.binding
      .activate({
        requestedId: layer2Id,
        relationship: { ownerId: regionId, childId: layer2Id, ownerKind: "region" },
        origin: "document-outline",
        causationId: "test-pending",
        signal: new AbortController().signal,
      })
      .then((outcome) => {
        settled = true;
        return outcome;
      });
    await Promise.resolve();
    expect(layers.getOpenLayerId(regionId)).toBe(layer2Id);
    expect(settled).toBe(false);

    // 1. If a later beforeTransaction listener throws, pending activation must NOT be settled prematurely.
    const abortBeforeTx = () => {
      throw new Error("abort before commit");
    };
    editor.on("beforeTransaction", abortBeforeTx);
    const layer2Pos = findNodePosById(editor.state.doc, layer2Id);
    const layer2Node = requirePresent(editor.state.doc.nodeAt(layer2Pos));
    const abortedTr = editor.state.tr.delete(layer2Pos, layer2Pos + layer2Node.nodeSize);
    authorizeExplicitLayerStructuralSteps(abortedTr, { fromStep: 0, rootIds: [regionId] });
    const para3PosInAborted = findNodePosById(abortedTr.doc, para3Id);
    abortedTr.setSelection(TextSelection.create(abortedTr.doc, para3PosInAborted + 1));
    expect(() => editor.view.dispatch(abortedTr)).toThrow("abort before commit");
    editor.off("beforeTransaction", abortBeforeTx);
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);

    // 2. When the transaction actually commits, pending activation settles cleanly on view.update.
    const tr = editor.state.tr.delete(layer2Pos, layer2Pos + layer2Node.nodeSize);
    authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [regionId] });
    const para3PosAfterDelete = findNodePosById(tr.doc, para3Id);
    tr.setSelection(TextSelection.create(tr.doc, para3PosAfterDelete + 1));

    editor.view.dispatch(tr);

    await expect(pendingActivation).resolves.toEqual({
      kind: "unavailable",
      ownerId: regionId,
      childId: layer2Id,
      reason: "child-missing",
    });
    unsubscribeMounted();
    viewRoot.remove();
  });

  it("delivers synchronous store notifications while unmounted (editor.unmount()) without replaying stale closures on remount", () => {
    const surfaceId = lifecycleId("s", "unmnt");
    const firstId = lifecycleId("p", "unmnt1");
    const secondId = lifecycleId("p", "unmnt2");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId },
          content: [{ type: "text", text: "One" }],
        },
        {
          type: "paragraph",
          attrs: { id: secondId },
          content: [{ type: "text", text: "Two" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const treeRevisions: number[] = [];
    const selectedIds: Array<EmbeddedNodeId | null> = [];
    const unsubscribeTree = tree.subscribe(() => {
      treeRevisions.push(tree.getSnapshot().revision);
    });
    const unsubscribeSelection = navigation.subscribeSelection(() => {
      selectedIds.push(navigation.getSelectionSnapshot().selectedId);
    });

    editor.unmount();

    const firstPos = findNodePosById(editor.state.doc, firstId);
    editor.view.dispatch(editor.state.tr.insertText("A ", firstPos + 1));
    expect(treeRevisions).toEqual([1]);
    expect(tree.getSnapshot().revision).toBe(1);

    const secondPos = findNodePosById(editor.state.doc, secondId);
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, secondPos + 1)),
    );
    expect(selectedIds).toEqual([secondId]);

    editor.view.dispatch(editor.state.tr.insertText("B ", secondPos + 1));
    expect(treeRevisions).toEqual([1, 2]);

    // Invalid duplicate ID while unmounted must still be rejected before mutating editor.state.
    const docBeforeIllegal = editor.state.doc;
    const secondNode = requirePresent(editor.state.doc.nodeAt(secondPos));
    const illegalDuplicate = editor.schema.nodeFromJSON({
      type: "paragraph",
      attrs: { id: firstId },
      content: [{ type: "text", text: "Dup" }],
    });
    expect(() =>
      editor.view.dispatch(
        editor.state.tr.insert(secondPos + secondNode.nodeSize, illegalDuplicate),
      ),
    ).toThrow(DocumentTreeSnapshotBuildError);
    expect(editor.state.doc).toBe(docBeforeIllegal);
    expect(treeRevisions).toEqual([1, 2]);

    // Remounting MUST NOT replay any stale notifications.
    const remountEl = document.createElement("div");
    editor.mount(remountEl);
    expect(treeRevisions).toEqual([1, 2]);
    expect(selectedIds).toEqual([secondId]);

    // Subsequent mounted dispatch works normally.
    const firstPosRemounted = findNodePosById(editor.state.doc, firstId);
    editor.view.dispatch(editor.state.tr.insertText("C ", firstPosRemounted + 1));
    expect(treeRevisions).toEqual([1, 2, 3]);

    unsubscribeTree();
    unsubscribeSelection();
  });

  it("stages tree/layers before docView.update and rejects duplicate IDs before mutating view.state on direct editor.view.updateState", () => {
    const surfaceId = lifecycleId("s", "dirup");
    const regionId = lifecycleId("r", "dirup");
    const layer1Id = lifecycleId("l", "dirup1");
    const layer2Id = lifecycleId("l", "dirup2");
    const para1Id = lifecycleId("p", "dirup1");
    const para2Id = lifecycleId("p", "dirup2");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "First" },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const layers = getEditorNavigationForEditor(editor).authoringLayers;

    // 1. Direct view.updateState introducing a duplicate published ID must reject BEFORE mutating view.state/DOM.
    const docBeforeIllegal = editor.state.doc;
    const treeBeforeIllegal = tree.getSnapshot();
    const para1Pos = findNodePosById(editor.state.doc, para1Id);
    const para1Node = requirePresent(editor.state.doc.nodeAt(para1Pos));
    const illegalDuplicate = editor.schema.nodeFromJSON({
      type: "paragraph",
      attrs: { id: para1Id },
      content: [{ type: "text", text: "Illegal duplicate" }],
    });
    const illegalState = editor.state.apply(
      editor.state.tr.insert(para1Pos + para1Node.nodeSize, illegalDuplicate),
    );
    expect(() => editor.view.updateState(illegalState)).toThrow(DocumentTreeSnapshotBuildError);
    expect(editor.state.doc).toBe(docBeforeIllegal);
    expect(tree.getSnapshot()).toBe(treeBeforeIllegal);

    // 2. Direct view.updateState inserting a new Layer must stage tree + layers BEFORE NodeViews render.
    let resolvedOwnerDuringNodeViewMount: unknown = null;
    const layerNodeViewSpy = vi.fn(() => {
      resolvedOwnerDuringNodeViewMount = requirePresent(
        authoringLayerNodeViewProjection.resolveOwner,
      )(editor, layer2Id, { previouslyOwned: false });
      const dom = document.createElement("div");
      const contentDOM = document.createElement("div");
      dom.append(contentDOM);
      return { dom, contentDOM };
    });
    editor.view.setProps({
      nodeViews: {
        ...editor.view.props.nodeViews,
        layer: (node) => {
          if (node.attrs["id"] === layer2Id) return layerNodeViewSpy();
          const dom = document.createElement("div");
          const contentDOM = document.createElement("div");
          dom.append(contentDOM);
          return { dom, contentDOM };
        },
      },
    });

    const regionPos = findNodePosById(editor.state.doc, regionId);
    const regionNode = requirePresent(editor.state.doc.nodeAt(regionPos));
    const newLayer = editor.schema.nodeFromJSON({
      type: "layer",
      attrs: { id: layer2Id },
      content: [
        { type: "paragraph", attrs: { id: para2Id }, content: [{ type: "text", text: "Two" }] },
      ],
    });
    const insertTr = editor.state.tr.insert(regionPos + regionNode.nodeSize - 1, newLayer);
    authorizeExplicitLayerStructuralSteps(insertTr, { fromStep: 0, rootIds: [regionId] });
    const nextState = editor.state.apply(insertTr);

    editor.view.updateState(nextState);

    expect(layerNodeViewSpy).toHaveBeenCalledTimes(1);
    expect(resolvedOwnerDuringNodeViewMount).toEqual({ status: "owned", ownerId: regionId });
    expect(tree.getSnapshot().parentById.get(layer2Id)).toBe(regionId);
    expect(layers.getOpenLayerId(regionId)).toBe(layer1Id);
  });

  it("keeps live stores synchronized and leaks no pending flush if a later beforeTransaction listener throws", () => {
    const surfaceId = lifecycleId("s", "bftx");
    const firstId = lifecycleId("p", "bftx01");
    const editor = createJsonLifecycleEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId },
          content: [{ type: "text", text: "Baseline" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const baselineDoc = editor.state.doc;
    const baselineTree = tree.getSnapshot();
    const baselineSelection = navigation.getSelectionSnapshot();
    const observedRevisions: number[] = [];
    const unsubscribeTree = tree.subscribe(() => {
      observedRevisions.push(tree.getSnapshot().revision);
    });

    let shouldThrow = true;
    const throwingBeforeTx = () => {
      if (shouldThrow) throw new Error("later beforeTransaction listener failed");
    };
    editor.on("beforeTransaction", throwingBeforeTx);

    const firstPos = findNodePosById(editor.state.doc, firstId);
    expect(() =>
      editor.view.dispatch(editor.state.tr.insertText("Aborted ", firstPos + 1)),
    ).toThrow("later beforeTransaction listener failed");

    // Editor state and all stores must remain untouched on the baseline!
    expect(editor.state.doc).toBe(baselineDoc);
    expect(tree.getSnapshot()).toBe(baselineTree);
    expect(navigation.getSelectionSnapshot()).toBe(baselineSelection);
    expect(observedRevisions).toEqual([]);

    // Next valid transaction must advance by 1 revision and fire ONCE (no leaked flush!).
    shouldThrow = false;
    editor.off("beforeTransaction", throwingBeforeTx);
    editor.view.dispatch(editor.state.tr.insertText("Committed ", firstPos + 1));
    expect(tree.getSnapshot().revision).toBe(baselineTree.revision + 1);
    expect(observedRevisions).toEqual([baselineTree.revision + 1]);
    unsubscribeTree();
  });

  it("keeps real tree, layer and selection listeners coherent across split, HTML paste and undo/redo inside an active Layer without spurious Layer notifications", () => {
    const surfaceId = lifecycleId("s", "lspst");
    const regionId = lifecycleId("r", "lspst");
    const layer1Id = lifecycleId("l", "lspst1");
    const layer2Id = lifecycleId("l", "lspst2");
    const para1Id = lifecycleId("p", "lspst1");
    const para2Id = lifecycleId("p", "lspst2");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "Hello Layer" },
        { id: layer2Id, paraId: para2Id, text: "Hidden Layer" },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;

    const inconsistencies: string[] = [];
    let treeCalls = 0;
    let layerCalls = 0;
    let selectionCalls = 0;
    const checkCoherent = (source: string): void => {
      const snapshot = tree.getSnapshot();
      const stateParagraphIds = collectParagraphs(editor.state.doc)
        .filter(({ id }) => id !== para2Id)
        .map(({ id }) => String(id));
      const layer1TreeIds = (snapshot.itemById.get(layer1Id)?.children ?? []).map(({ id }) => id);
      if (JSON.stringify(stateParagraphIds) !== JSON.stringify(layer1TreeIds)) {
        inconsistencies.push(
          `${source}: state=${JSON.stringify(stateParagraphIds)} tree=${JSON.stringify(layer1TreeIds)}`,
        );
      }
      if (layers.getOpenLayerId(regionId) !== layer1Id) {
        inconsistencies.push(`${source}: expected layer1 open`);
      }
      const selectedId = navigation.getSelectionSnapshot().selectedId;
      const projected = projectEditorSelection(editor.state.selection, snapshot.itemById);
      if (selectedId !== projected) {
        inconsistencies.push(`${source}: selected=${selectedId} projected=${projected}`);
      }
    };

    const unsubTree = tree.subscribe(() => {
      treeCalls += 1;
      checkCoherent("tree");
    });
    const unsubLayers = layers.subscribe(() => {
      layerCalls += 1;
      checkCoherent("layers");
    });
    const unsubSelection = navigation.subscribeSelection(() => {
      selectionCalls += 1;
      checkCoherent("selection");
    });

    // Split inside active layer1
    const para1Pos = findNodePosById(editor.state.doc, para1Id);
    expect(editor.commands.setTextSelection(para1Pos + 6)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);
    expect(treeCalls).toBe(1);
    expect(layerCalls).toBe(0);
    expect(selectionCalls).toBeGreaterThanOrEqual(1);

    // Paste HTML carrying duplicate paragraph IDs inside active layer1
    dispatchHtmlPaste(
      editor,
      `<p data-id="${para1Id}">Pasted A</p><p data-id="${para2Id}">Pasted B</p>`,
      "Pasted A\nPasted B",
    );
    expect(treeCalls).toBe(2);
    expect(layerCalls).toBe(0);
    expect(tree.getSnapshot().diagnostics).toEqual([]);

    // Undo / redo paste and split
    expect(editor.commands.undo()).toBe(true);
    expect(editor.commands.redo()).toBe(true);
    expect(layerCalls).toBe(0);
    expect(inconsistencies).toEqual([]);

    unsubTree();
    unsubLayers();
    unsubSelection();
  });

  it("leaves documentTree and editor.state untouched if Layer preparation throws during prepareTransactions", () => {
    const surfaceId = lifecycleId("s", "atomp");
    const regionId = lifecycleId("r", "atomp");
    const layer1Id = lifecycleId("l", "atomp1");
    const para1Id = lifecycleId("p", "atomp1");

    const editor = createJsonLifecycleEditor(
      multiLayerPageDocument(surfaceId, regionId, [
        { id: layer1Id, paraId: para1Id, text: "Initial" },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const baselineDoc = editor.state.doc;
    const baselineTree = tree.getSnapshot();
    const baselineSelection = navigation.getSelectionSnapshot();
    let treeNotified = 0;
    const unsubTree = tree.subscribe(() => {
      treeNotified += 1;
    });

    const prepareSpy = vi
      .spyOn(navigation.authoringLayers, "prepareUpdate")
      .mockImplementationOnce(() => {
        throw new Error("simulated Layer prepare invariant failure");
      });

    const para1Pos = findNodePosById(editor.state.doc, para1Id);
    expect(() => editor.view.dispatch(editor.state.tr.insertText("Boom ", para1Pos + 1))).toThrow(
      "simulated Layer prepare invariant failure",
    );

    // Atomic prepare: neither editor.state nor documentTree was mutated!
    expect(editor.state.doc).toBe(baselineDoc);
    expect(tree.getSnapshot()).toBe(baselineTree);
    expect(navigation.getSelectionSnapshot()).toBe(baselineSelection);
    expect(treeNotified).toBe(0);

    prepareSpy.mockRestore();
    editor.view.dispatch(editor.state.tr.insertText("Clean ", para1Pos + 1));
    expect(tree.getSnapshot().revision).toBe(baselineTree.revision + 1);
    expect(treeNotified).toBe(1);
    unsubTree();
  });
});

function multiLayerPageDocument(
  surfaceId: EmbeddedNodeId,
  regionId: EmbeddedNodeId,
  layers: readonly {
    readonly id: EmbeddedNodeId;
    readonly paraId: EmbeddedNodeId;
    readonly text: string;
  }[],
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: lifecycleId("c", surfaceId.slice(1)), mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: surfaceId, variant: "page-default" },
            content: [
              {
                type: "region",
                attrs: { id: regionId, role: "main" },
                content: layers.map((layer) => ({
                  type: "layer",
                  attrs: { id: layer.id },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: layer.paraId },
                      content: [{ type: "text", text: layer.text }],
                    },
                  ],
                })),
              },
            ],
          },
        ],
      },
    ],
  };
}

function hasNodeWithId(doc: ProseMirrorNode, id: EmbeddedNodeId): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.attrs["id"] === id) {
      found = true;
      return false;
    }
    return !found;
  });
  return found;
}

function createJsonLifecycleEditor(content: JSONContent): Editor {
  const editor = new Editor({
    editable: true,
    extensions: DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE.extensions,
    content,
  });
  editors.push(editor);
  return editor;
}

function simplePageDocument(
  surfaceId: EmbeddedNodeId,
  content: readonly JSONContent[],
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: lifecycleId("c", surfaceId.slice(1)), mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: surfaceId, variant: "page-default" },
            content: [...content],
          },
        ],
      },
    ],
  };
}

function collectParagraphs(doc: ProseMirrorNode): Array<{
  readonly id: unknown;
  readonly text: string;
  readonly semanticLabel: unknown;
}> {
  const paragraphs: Array<{
    readonly id: unknown;
    readonly text: string;
    readonly semanticLabel: unknown;
  }> = [];
  doc.descendants((node) => {
    if (node.type.name !== "paragraph") return true;
    paragraphs.push({
      id: node.attrs["id"],
      text: node.textContent,
      semanticLabel: node.attrs["semanticLabel"] ?? null,
    });
    return false;
  });
  return paragraphs;
}

function findNodePosById(doc: ProseMirrorNode, id: EmbeddedNodeId): number {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (node.attrs["id"] !== id) return true;
    found = pos;
    return false;
  });
  if (found === null) throw new Error(`Expected node "${id}".`);
  return found;
}

function dispatchHtmlPaste(editor: Editor, html: string, plainText: string): void {
  const clipboardData = {
    types: ["text/html", "text/plain"],
    getData: (mime: string) => {
      if (mime === "text/html") return html;
      if (mime === "text/plain") return plainText;
      return "";
    },
  };
  editor.view.dom.dispatchEvent(
    Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData }),
  );
}

function lifecycleId(kind: "c" | "l" | "p" | "r" | "s", value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(`${kind}${value}`.padEnd(12, "0").slice(0, 12));
}

function createLifecycleEditor(doc: ProseMirrorNode): Editor {
  const editor = new Editor({
    editable: true,
    extensions: DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE.extensions,
    content: doc.toJSON(),
  });
  editors.push(editor);
  return editor;
}

function createReplacementDocument(): ProseMirrorNode {
  const [moved, ...remaining] = APPROVED_DOCUMENT_TREE_MEMBER_FAMILY_CASES;
  if (!moved) throw new Error("Expected the approved lifecycle family matrix.");
  return createDocumentTreeLifecycleDocument([
    ...remaining.map((family) => {
      if (family.key === "flashcard-cards") return family.createOwner(["second", "first"]);
      if (family.key === "gallery-items") return family.createOwner(["first"]);
      return family.createOwner();
    }),
    moved.createOwner(),
  ]);
}

function dispatchReplacement(editor: Editor, replacement: ProseMirrorNode): void {
  const compatibleReplacement = editor.schema.nodeFromJSON(replacement.toJSON());
  const transaction = editor.state.tr.replaceWith(
    0,
    editor.state.doc.content.size,
    compatibleReplacement.content,
  );
  authorizeExplicitLayerStructuralSteps(transaction, {
    fromStep: 0,
    rootIds: [DOCUMENT_TREE_LIFECYCLE_COURSE_DOCUMENT_ID],
  });
  if (!projectAuthoringCourseStructure(transaction.doc)) {
    throw new Error(`Invalid replacement transaction: ${JSON.stringify(transaction.doc.toJSON())}`);
  }
  editor.view.dispatch(transaction);
}

function transactionForLocation(editor: Editor, location: DocumentItemLocation) {
  const transaction = editor.state.tr;
  switch (location.selectionTarget.kind) {
    case "node":
      return transaction.setSelection(
        NodeSelection.create(transaction.doc, location.selectionTarget.pos),
      );
    case "text":
      return transaction.setSelection(
        TextSelection.create(
          transaction.doc,
          location.selectionTarget.from,
          location.selectionTarget.to,
        ),
      );
    case "near":
      return transaction.setSelection(
        TextSelection.near(transaction.doc.resolve(location.selectionTarget.pos)),
      );
  }
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a fixture value.");
  return value;
}
