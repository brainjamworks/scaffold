import type { EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { documentAuthoringPluginKey } from "@/document/authoring/document-authoring-storage";
import { LAYER_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import type {
  LayerNodeViewOwnerResolution,
  LayerNodeViewProjection,
} from "@/editor/layers/layer-node-view";

type LayerOwnerEditor = Pick<Editor, "state" | "isDestroyed">;

/** Adapts the authoring editor lifecycle to the shared Layer NodeView. */
export const authoringLayerNodeViewProjection = Object.freeze({
  ownerId(editor: LayerOwnerEditor, layerId: EmbeddedNodeId) {
    const ownerId = requireAuthoringLifecycle(editor)
      .documentTree.getSnapshot()
      .parentById.get(layerId);
    if (!ownerId) throw new Error(`Authoring Layer "${layerId}" has no logical owner.`);
    return ownerId;
  },
  resolveOwner(
    editor: LayerOwnerEditor,
    layerId: EmbeddedNodeId,
    options: { readonly previouslyOwned: boolean },
  ): LayerNodeViewOwnerResolution {
    const lifecycle = requireAuthoringLifecycle(editor);
    const tree = lifecycle.documentTree.getSnapshot();
    const ownerId = tree.parentById.get(layerId);
    if (ownerId) return { status: "owned", ownerId };

    // Initial mounts without a logical owner and Layers still present in the
    // Document Tree without an owner are real orphan invariant violations.
    if (!options.previouslyOwned || tree.itemById.has(layerId)) {
      throw new Error(`Authoring Layer "${layerId}" has no logical owner.`);
    }

    // Outside an active AuthoringLayerState reconcile, a Layer that still exists
    // in the live ProseMirror document yet disappeared from the Document Tree is
    // also an orphan invariant violation rather than a pending NodeView teardown.
    if (
      !editor.isDestroyed &&
      !lifecycle.editorNavigation.authoringLayers.isReconciling() &&
      containsLayerNode(editor.state.doc, layerId)
    ) {
      throw new Error(`Authoring Layer "${layerId}" has no logical owner.`);
    }

    return { status: "removed" };
  },
  isActive(editor: Editor, layerId: EmbeddedNodeId) {
    const layers = requireAuthoringLayers(editor);
    for (const openLayerId of layers.getSnapshot().openLayerByOwnerId.values()) {
      if (openLayerId === layerId) return true;
    }
    return false;
  },
  subscribe(editor: Editor, listener: () => void) {
    const layers = requireAuthoringLayers(editor);
    const viewRoot = mountedEditorDom(editor);
    return viewRoot ? layers.subscribeMountedView(viewRoot, listener) : layers.subscribe(listener);
  },
} satisfies LayerNodeViewProjection);

function containsLayerNode(doc: ProseMirrorNode, layerId: EmbeddedNodeId): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.type.name === LAYER_NODE_TYPE && node.attrs["id"] === layerId) {
      found = true;
      return false;
    }
    return !found;
  });
  return found;
}

function mountedEditorDom(editor: Editor): HTMLElement | null {
  if (editor.isDestroyed) return null;
  try {
    return editor.view.dom ?? null;
  } catch {
    return null;
  }
}

function requireAuthoringLayers(editor: Editor) {
  return requireAuthoringLifecycle(editor).editorNavigation.authoringLayers;
}

function requireAuthoringLifecycle(editor: Pick<Editor, "state">) {
  const lifecycle = documentAuthoringPluginKey.getState(editor.state);
  if (!lifecycle) {
    throw new Error("Layer authoring NodeView requires the Document authoring extension.");
  }
  return lifecycle;
}
