import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import type { CSSProperties } from "react";

import { tryGetScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  mayHaveBoundedContainerParentForNodeView,
  resolveActiveBoundedPlacementForNodeView,
} from "@/editor/bounded-containers/model/bounded-container-placement";
import { BoundedScrollHint } from "@/editor/bounded-containers/view/bounded-scroll";
import {
  boundedPlacementAttributes,
  type BoundedPlacement,
} from "@/editor/frame/model/bounded-placement";
import { runtimeFrameAttributes } from "@/editor/frame/runtime/frame-projection";

import "@/editor/bounded-containers/view/bounded-container.css";
import "@/editor/frame/view/bounded-placement.css";
import "../view/grid.css";

import {
  isGridCellEmpty,
  isGridCellVerticalPosition,
  normalizeColumnWidths,
  type GridCellVerticalPosition,
} from "../model/grid-model";

export function GridRuntimeNodeView(props: NodeViewProps) {
  const columnWidths = normalizeColumnWidths(
    parseColumnWidths(props.node.attrs.columnWidths),
    props.node.childCount,
  );
  const boundedPlacement = resolveGridBoundedPlacement(props);
  const style: CSSProperties | undefined = columnWidths.length
    ? {
        gridTemplateColumns: columnWidths.map((width) => `minmax(0, ${width}fr)`).join(" "),
      }
    : undefined;

  return (
    <NodeViewWrapper
      data-node="grid"
      data-definition="grid"
      {...boundedPlacementAttributes(boundedPlacement)}
      {...runtimeFrameAttributes("grid")}
      data-id={props.node.attrs.id || undefined}
      className="sc-grid"
      style={style}
    >
      <NodeViewContent data-grid-column-content="" className="sc-grid__content" />
    </NodeViewWrapper>
  );
}

export function CellRuntimeNodeView(props: NodeViewProps) {
  const isEmpty = isGridCellEmpty(props.node);
  const verticalPosition = normalizeCellVerticalPosition(props.node.attrs.verticalPosition);

  return (
    <NodeViewWrapper
      data-node="cell"
      data-definition="cell"
      {...runtimeFrameAttributes("cell")}
      data-id={props.node.attrs.id || undefined}
      data-empty={isEmpty ? "true" : undefined}
      data-vertical-content-position={verticalPosition}
      className="sc-grid-cell"
    >
      <div data-bounded-scroll-frame="">
        <NodeViewContent data-bounded-scroll="" className="sc-grid-cell__content" />
        <BoundedScrollHint />
      </div>
    </NodeViewWrapper>
  );
}

function resolveGridBoundedPlacement(props: NodeViewProps): BoundedPlacement | undefined {
  if (
    !mayHaveBoundedContainerParentForNodeView({
      doc: props.editor.state.doc,
      getPos: props.getPos,
    })
  ) {
    return "fill";
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(props.editor);
  if (!capabilities) return "fill";

  return resolveActiveBoundedPlacementForNodeView({
    blockDefinitions: capabilities.blocks.registry,
    capability: "fill",
    doc: props.editor.state.doc,
    getPos: props.getPos,
    layoutDefinitions: capabilities.layouts.registry,
  });
}

function parseColumnWidths(value: unknown): number[] {
  return Array.isArray(value) && value.every((width) => typeof width === "number") ? value : [];
}

function normalizeCellVerticalPosition(value: unknown): GridCellVerticalPosition {
  return isGridCellVerticalPosition(value) ? value : "top";
}
