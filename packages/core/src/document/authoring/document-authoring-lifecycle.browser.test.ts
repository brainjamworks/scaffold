import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { Editor } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { expect, it, vi } from "vite-plus/test";

import { DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE } from "@/composition/application/testing/document-tree-lifecycle-fixtures";
import { authorizeExplicitLayerStructuralSteps } from "@/document/model/layers/layer-editing-policy";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";

import { getDocumentTreeForEditor } from "./document-tree";
import { getEditorNavigationForEditor } from "./editor-navigation";
import { projectEditorSelection } from "./editor-navigation/editor-selection-projection";

it.each([
  "projection preparation",
  "direct plugin validation",
  "early view application",
  "postacceptance subscriber",
  "early view application and subscriber",
  "subscriber reentrancy",
] as const)("preserves the publication boundary during %s", async (failure) => {
  const regionId = EmbeddedNodeIdSchema.parse("rpublication");
  const removedId = EmbeddedNodeIdSchema.parse("lpublication");
  const remainingId = EmbeddedNodeIdSchema.parse("lremaining00");
  const remainingParagraphId = EmbeddedNodeIdSchema.parse("premaining00");
  const pendingRoot = document.createElement("div");
  const mount = document.createElement("div");
  document.body.append(pendingRoot);

  const update = vi.fn();
  const editor = new Editor({
    element: null,
    editable: true,
    extensions: DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE.extensions,
    onUpdate: update,
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: { id: "cpublication", mode: "page" },
          content: [
            {
              type: "surface",
              attrs: { id: "spublication", variant: "page-default" },
              content: [
                {
                  type: "region",
                  attrs: { id: regionId, role: "main" },
                  content: [
                    {
                      type: "layer",
                      attrs: { id: removedId },
                      content: [
                        {
                          type: "paragraph",
                          attrs: { id: "ppublication" },
                          content: [{ type: "text", text: "Removed" }],
                        },
                      ],
                    },
                    {
                      type: "layer",
                      attrs: { id: remainingId },
                      content: [
                        {
                          type: "paragraph",
                          attrs: { id: remainingParagraphId },
                          content: [{ type: "text", text: "Remaining" }],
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
    },
  });

  try {
    editor.mount(mount);
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const layers = navigation.authoringLayers;
    // Register a view that has yet to materialize the requested Layer.
    layers.subscribeMountedView(pendingRoot, () => undefined);
    const resolution =
      getSemanticTargetInteractionEnvironmentForEditor(editor).registry.resolve(regionId);
    if (resolution.kind !== "resolved") throw new Error("Expected the Region activation binding");
    const activationFinished = vi.fn();
    const activation = resolution.binding
      .activate({
        requestedId: removedId,
        relationship: { ownerId: regionId, childId: removedId, ownerKind: "region" },
        origin: "document-outline",
        causationId: "publication-boundary",
        signal: new AbortController().signal,
      })
      .then(activationFinished);
    document.body.append(mount);
    await Promise.resolve();
    expect(activationFinished).not.toHaveBeenCalled();
    update.mockClear();

    const baselineState = editor.state;
    const baselineTree = tree.getSnapshot();
    const baselineSelection = navigation.getSelectionSnapshot();
    const baselineLayers = layers.getSnapshot();
    const assertCommittedSnapshots = () => {
      expect(tree.getSnapshot().itemById.has(removedId)).toBe(false);
      expect(layers.getOpenLayerId(regionId)).toBe(remainingId);
      expect(navigation.getSelectionSnapshot().selectedId).toBe(remainingParagraphId);
      expect(projectEditorSelection(editor.state.selection, tree.getSnapshot().itemById)).toBe(
        remainingParagraphId,
      );
    };
    const viewError = new Error("decorations failed after state assignment");
    const subscriberError = new Error("Layer subscriber failed");
    const preparationError = new Error("Layer projection preparation failed");
    const viewProbe = vi.fn(() => {
      assertCommittedSnapshots();
      throw viewError;
    });
    let failView = false;
    editor.view.setProps({ decorations: () => (failView ? viewProbe() : null) });
    const brokenSubscriber = vi.fn(() => {
      throw subscriberError;
    });
    const unsubscribeBroken = failure.endsWith("subscriber")
      ? layers.subscribe(brokenSubscriber)
      : undefined;
    const notifyTree = vi.fn(assertCommittedSnapshots);
    const notifyLayer = vi.fn(assertCommittedSnapshots);
    const notifySelection = vi.fn(assertCommittedSnapshots);
    tree.subscribe(notifyTree);
    layers.subscribe(notifyLayer);
    navigation.subscribeSelection(notifySelection);

    const removeLayer = () => {
      const region = editor.state.doc.firstChild?.firstChild?.firstChild;
      const removedLayer = region?.firstChild;
      if (!removedLayer) throw new Error("Expected the Layer to remove");
      const tr = editor.state.tr.delete(3, 3 + removedLayer.nodeSize);
      authorizeExplicitLayerStructuralSteps(tr, { fromStep: 0, rootIds: [regionId] });
      return tr.setSelection(TextSelection.create(tr.doc, 5));
    };

    if (failure === "subscriber reentrancy") {
      const unsubscribe = tree.subscribe(() => {
        unsubscribe();
        expect(mount.textContent).not.toContain("Removed");
        editor.view.dispatch(editor.state.tr.insertText("Nested ", 5));
      });
      editor.view.dispatch(removeLayer());
      assertCommittedSnapshots();
      expect(mount.querySelector(".tiptap p")?.textContent).toBe("Nested Remaining");
      expect(tree.getSnapshot().revision).toBe(baselineTree.revision + 2);
      expect(notifyTree).toHaveBeenCalledTimes(2);
      expect(notifyLayer).toHaveBeenCalledTimes(1);
      expect(notifySelection).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(2);
      await activation;
      expect(activationFinished).toHaveBeenCalledTimes(1);
      return;
    }

    const invalidDirectPlugin = failure === "direct plugin validation";
    const validProps = editor.view.props;
    const stateDescriptor = Object.getOwnPropertyDescriptor(editor.view, "state");
    const candidate = invalidDirectPlugin
      ? baselineState.applyTransaction(removeLayer()).state
      : null;
    const preparationRefused = failure === "projection preparation";
    const refused = preparationRefused || invalidDirectPlugin;
    if (preparationRefused) {
      vi.spyOn(layers, "prepareUpdate").mockImplementationOnce(() => {
        throw preparationError;
      });
    }
    failView = failure.startsWith("early view application");
    if (failure === "early view application and subscriber") {
      expect(() => editor.view.dispatch(removeLayer())).toThrow(
        expect.objectContaining({ name: "AggregateError", errors: [viewError, subscriberError] }),
      );
      expect.soft(brokenSubscriber).toHaveBeenCalledTimes(1);
    } else if (candidate) {
      const statefulPlugin = new Plugin({ state: { init: () => 0, apply: () => 0 } });
      expect(() =>
        editor.view.update({ ...validProps, state: candidate, plugins: [statefulPlugin] }),
      ).toThrow("Plugins passed directly to the view must not have a state component");
      expect(Object.getOwnPropertyDescriptor(editor.view, "state")).toEqual(stateDescriptor);
    } else {
      expect(() => editor.view.dispatch(removeLayer())).toThrow(
        preparationRefused ? preparationError : failView ? viewError : subscriberError,
      );
    }
    if (failView) {
      expect(viewProbe).toHaveBeenCalledTimes(1);
      expect(mount.textContent).toContain("Removed");
    } else {
      expect(mount.textContent?.includes("Removed")).toBe(refused);
    }
    failView = false;
    unsubscribeBroken?.();
    expect(update).not.toHaveBeenCalled();

    if (refused) {
      expect(editor.state).toBe(baselineState);
      expect(tree.getSnapshot()).toBe(baselineTree);
      expect(navigation.getSelectionSnapshot()).toBe(baselineSelection);
      expect(layers.getSnapshot()).toBe(baselineLayers);
      expect(layers.getOpenLayerId(regionId)).toBe(removedId);
      expect(notifyTree).not.toHaveBeenCalled();
      expect(notifyLayer).not.toHaveBeenCalled();
      expect(notifySelection).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(activationFinished).not.toHaveBeenCalled();
      if (candidate) {
        editor.view.update({ ...validProps, state: candidate, plugins: [] });
        expect(editor.state).toBe(candidate);
        expect(Object.getOwnPropertyDescriptor(editor.view, "state")).toEqual({
          ...stateDescriptor,
          value: candidate,
        });
        expect(mount.textContent).not.toContain("Removed");
      } else {
        editor.view.dispatch(removeLayer());
      }
    } else {
      assertCommittedSnapshots();
      expect(tree.getSnapshot().revision).toBe(baselineTree.revision + 1);
      expect.soft(notifyTree).toHaveBeenCalledTimes(1);
      expect.soft(notifyLayer).toHaveBeenCalledTimes(1);
      expect.soft(notifySelection).toHaveBeenCalledTimes(1);
      await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
      expect.soft(activationFinished).toHaveBeenCalledTimes(1);
      editor.view.dispatch(editor.state.tr.insertText("Recovered ", 5));
      expect(mount.querySelector(".tiptap p")?.textContent).toBe("Recovered Remaining");
      expect(mount.textContent).not.toContain("Removed");
    }

    expect(tree.getSnapshot().revision).toBe(baselineTree.revision + (refused ? 1 : 2));
    expect(notifyTree).toHaveBeenCalledTimes(refused ? 1 : 2);
    expect(notifyLayer).toHaveBeenCalledTimes(1);
    expect(notifySelection).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(candidate ? 0 : 1);
    await activation;
    expect(activationFinished).toHaveBeenCalledExactlyOnceWith({
      kind: "unavailable",
      ownerId: regionId,
      childId: removedId,
      reason: "child-missing",
    });
  } finally {
    const mountedView = editor.view;
    editor.destroy();
    pendingRoot.remove();
    mount.remove();
    expect(Object.hasOwn(mountedView, "update")).toBe(false);
    expect(Object.hasOwn(mountedView, "updateState")).toBe(false);
  }
});
