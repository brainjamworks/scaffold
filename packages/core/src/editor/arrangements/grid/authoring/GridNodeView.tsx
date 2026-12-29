import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import { useEffect, useState, type CSSProperties } from "react";

import { tryGetScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import {
  mayHaveBoundedContainerParentForNodeView,
  resolveActiveBoundedPlacementForNodeView,
} from "@/editor/bounded-containers/model/bounded-container-placement";
import {
  boundedPlacementAttributes,
  type BoundedPlacement,
} from "@/editor/frame/model/bounded-placement";
import {
  authoringChromeActiveAttributes,
  structuralAuthoringFrameAttributes,
} from "@/editor/interactions/dom/authoring-frame";
import { shouldRenderAuthoringChrome } from "@/editor/interactions/dom/authoring-chrome";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { cn } from "@/lib/cn";

import { GridColumnControls } from "./GridColumnControls";
import { resolveGridChromeState } from "./grid-chrome-state";
import { resizeGridColumnsAt } from "../model/grid-commands";
import { normalizeColumnWidths } from "../model/grid-model";

import "../view/grid.css";
import "./grid-authoring.css";

interface GridNodeViewProps extends NodeViewProps {
  blockDefinitions: BlockDefinitionLookup;
  node: NodeViewProps["node"];
}

export function GridNodeView(props: GridNodeViewProps) {
  const [selectionActive, setSelectionActive] = useState(() => props.editor.view.hasFocus());
  const editorEditable = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => editor.isEditable,
  });
  const editable = editorEditable || props.editor.isEditable;
  const chromeState = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => {
      const pos = typeof props.getPos === "function" ? (safeGetPos(props.getPos) ?? null) : null;
      return resolveGridChromeState(editor.state, pos, props.blockDefinitions, {
        selectionActive,
      });
    },
  });
  const showGridOutline =
    editable && shouldRenderAuthoringChrome(props.editor.view.dom, chromeState.outlineActive);
  const columnWidths = normalizeColumnWidths(
    parseColumnWidths(props.node.attrs.columnWidths),
    props.node.childCount,
  );
  const controlledColumnIds = Array.from({ length: props.node.childCount }, (_, index) =>
    gridCellDomId(props.node.child(index).attrs.id),
  );
  const boundedPlacement = resolveAuthoringGridBoundedPlacement(props);
  const style: CSSProperties | undefined = columnWidths.length
    ? {
        gridTemplateColumns: columnWidths.map((width) => `minmax(0, ${width}fr)`).join(" "),
      }
    : undefined;

  useEffect(() => {
    const updateSelectionActive = () => {
      setSelectionActive(props.editor.view.hasFocus());
    };

    props.editor.on("focus", updateSelectionActive);
    props.editor.on("blur", updateSelectionActive);
    document.addEventListener("focusin", updateSelectionActive, true);
    document.addEventListener("focusout", updateSelectionActive, true);

    return () => {
      props.editor.off("focus", updateSelectionActive);
      props.editor.off("blur", updateSelectionActive);
      document.removeEventListener("focusin", updateSelectionActive, true);
      document.removeEventListener("focusout", updateSelectionActive, true);
    };
  }, [props.editor]);

  return (
    <NodeViewWrapper
      {...structuralAuthoringFrameAttributes({
        id: props.node.attrs.id,
        nodeType: "grid",
        frameKind: "grid",
      })}
      {...boundedPlacementAttributes(boundedPlacement)}
      {...authoringChromeActiveAttributes(showGridOutline)}
      className={cn(
        "sc-grid",
        "sc-app-grid-authoring",
        editable && "sc-app-grid-authoring--editable",
      )}
      style={style}
    >
      <GridColumnControls
        key={typeof props.node.attrs.id === "string" ? props.node.attrs.id : undefined}
        columnWidths={columnWidths}
        controlledColumnIds={controlledColumnIds}
        editable={editable}
        onCommitResize={(leftColumnIndex, delta) => {
          const pos =
            typeof props.getPos === "function" ? (safeGetPos(props.getPos) ?? null) : null;
          if (pos === null || !props.editor.isEditable) return false;
          // Editor transactions can change the grid before React updates the controls.
          const grid = props.editor.state.doc.nodeAt(pos);
          if (!grid?.sameMarkup(props.node) || grid.childCount !== controlledColumnIds.length) {
            return false;
          }
          if (
            controlledColumnIds.some(
              (id, index) => gridCellDomId(grid.child(index).attrs.id) !== id,
            )
          ) {
            return false;
          }
          return resizeGridColumnsAt(props.editor, pos, leftColumnIndex, delta);
        }}
      />
      <NodeViewContent data-grid-column-content="" className="sc-grid__content" />
    </NodeViewWrapper>
  );
}

function resolveAuthoringGridBoundedPlacement(
  props: GridNodeViewProps,
): BoundedPlacement | undefined {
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

function gridCellDomId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? `sc-grid-cell-${value}` : undefined;
}
