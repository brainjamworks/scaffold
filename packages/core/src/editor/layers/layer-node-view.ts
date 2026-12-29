import type { EmbeddedNodeId } from "@scaffold/contracts";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { createElement, useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { isLayerCompositionFillOccupant } from "@/document/model/layers/layer-composition-policy";
import { LayerNode } from "@/document/model/layers/layer-node";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";

import "./layer.css";

export type LayerNodeViewOwnerResolution =
  | { readonly status: "owned"; readonly ownerId: EmbeddedNodeId }
  | { readonly status: "removed" };

export interface LayerNodeViewProjection {
  readonly ownerId: (editor: Editor, layerId: EmbeddedNodeId) => EmbeddedNodeId;
  readonly resolveOwner?: (
    editor: Editor,
    layerId: EmbeddedNodeId,
    options: { readonly previouslyOwned: boolean },
  ) => LayerNodeViewOwnerResolution;
  readonly isActive: (editor: Editor, layerId: EmbeddedNodeId) => boolean;
  readonly subscribe: (editor: Editor, listener: () => void) => () => void;
}

export interface CreateLayerNodeViewInput {
  readonly blockDefinitions: BlockDefinitionLookup;
  readonly layoutDefinitions: LayoutRegistry;
  readonly projection: LayerNodeViewProjection;
}

const noopSubscribe = () => () => undefined;

/**
 * Shared authoring/runtime geometry adapter. Selection remains owned by the
 * supplied projection; this view only projects it into one real composition.
 */
export function createLayerNodeView(input: CreateLayerNodeViewInput) {
  const LayerNodeView = createLayerNodeViewComponent(input);
  return LayerNode.extend({
    addNodeView() {
      return ReactNodeViewRenderer(LayerNodeView);
    },
  });
}

export function createLayerNodeViewComponent({
  blockDefinitions,
  layoutDefinitions,
  projection,
}: CreateLayerNodeViewInput) {
  return function LayerNodeView(props: Pick<NodeViewProps, "editor" | "node">) {
    const layerId = requireLayerId(props.node);
    const committedOwnerRef = useRef<{
      readonly editor: Editor;
      readonly layerId: EmbeddedNodeId;
      readonly ownerId: EmbeddedNodeId;
    } | null>(null);
    const wrapperRef = useRef<HTMLDivElement | null>(null);

    const committedOwner = committedOwnerRef.current;
    const previouslyOwned =
      committedOwner !== null &&
      committedOwner.editor === props.editor &&
      committedOwner.layerId === layerId;
    const ownerResolution: LayerNodeViewOwnerResolution = projection.resolveOwner
      ? projection.resolveOwner(props.editor, layerId, { previouslyOwned })
      : { status: "owned", ownerId: projection.ownerId(props.editor, layerId) };

    const detaching = ownerResolution.status === "removed";
    const ownerId =
      ownerResolution.status === "owned"
        ? ownerResolution.ownerId
        : previouslyOwned
          ? committedOwner.ownerId
          : undefined;
    if (ownerId === undefined) {
      throw new Error(`Layer "${layerId}" cannot detach without a committed logical owner.`);
    }
    useLayoutEffect(() => {
      if (detaching) return;
      committedOwnerRef.current = { editor: props.editor, layerId, ownerId };
    }, [props.editor, layerId, detaching, ownerId]);

    const subscribe = useCallback(
      (listener: () => void) =>
        detaching ? noopSubscribe() : projection.subscribe(props.editor, listener),
      [detaching, props.editor],
    );
    const getSnapshot = useCallback(
      () => (detaching ? false : projection.isActive(props.editor, layerId)),
      [detaching, props.editor, layerId],
    );
    const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const composition = resolveCompositionGeometry(props.node, blockDefinitions, layoutDefinitions);

    useLayoutEffect(() => {
      if (active) return;
      const wrapper = wrapperRef.current;
      const activeElement = wrapper?.ownerDocument.activeElement;
      const htmlElementCtor = wrapper?.ownerDocument.defaultView?.HTMLElement;
      if (
        wrapper &&
        activeElement &&
        htmlElementCtor &&
        activeElement instanceof htmlElementCtor &&
        wrapper.contains(activeElement)
      ) {
        activeElement.blur();
      }
    }, [active]);

    return createElement(
      NodeViewWrapper,
      {
        ref: wrapperRef,
        "aria-hidden": active ? undefined : true,
        "data-layer-active": active ? "" : undefined,
        "data-layer-composition": composition,
        "data-layer-id": layerId,
        "data-layer-owner-id": ownerId,
        "data-layer-state": active ? "active" : "inactive",
        "data-node": "layer",
        hidden: !active,
        inert: !active,
        className: "sc-layer",
      },
      createElement(NodeViewContent, { className: "sc-layer__content" }),
    );
  };
}

function requireLayerId(node: ProseMirrorNode): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(node.attrs["id"]);
}

function resolveCompositionGeometry(
  layer: ProseMirrorNode,
  blockDefinitions: BlockDefinitionLookup,
  layoutDefinitions: LayoutRegistry,
): "fill" | "flow" {
  let fillOccupants = 0;
  layer.forEach((child) => {
    if (isLayerCompositionFillOccupant(child, blockDefinitions, layoutDefinitions)) {
      fillOccupants += 1;
    }
  });
  if (fillOccupants === 0) return "flow";
  if (fillOccupants !== 1 || layer.childCount !== 1) {
    throw new Error(`Layer "${String(layer.attrs["id"])}" has a non-exclusive fill composition.`);
  }
  return "fill";
}
