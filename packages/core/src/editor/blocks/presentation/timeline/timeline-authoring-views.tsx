import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { TrashIcon as Trash } from "@phosphor-icons/react";
import type { TimelineAlignment } from "@scaffold/contracts";
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import { useCallback, useId, useMemo, useState } from "react";

import { BlockAddGhost } from "@/editor/suggestions/insert/BlockAddGhost";
import { containedMovementTargetAttributes } from "@/editor/movement/view/movement-dom";
import { ContainedMovementHandle } from "@/editor/movement/view/ContainedMovementHandle";
import {
  authoringMovementSilhouetteSurfaceAttributes,
  authoringMovementSnapshotChromeAttributes,
} from "@/editor/movement/view/authoring-movement-presentation";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import type { MovementTargetAxis } from "@/editor/movement/model/movement-target";

import { TIMELINE_ITEM_NODE, TIMELINE_NODE, createTimelineItem } from "./content";
import { TimelineView } from "./Timeline";
import { parseTimelineData } from "./TimelineModel";
import {
  TimelineEventCard,
  readRequiredTimelineNodeId,
  type TimelineOptions,
} from "./timeline-components";
import { createTimelineAuthoringReorderProjection } from "./timeline-authoring-reorder-projection";

export function TimelineAuthoringView(props: NodeViewProps) {
  const data = parseTimelineData(props.node.attrs["data"]);
  const addGhost = (
    <TimelineAddGhost
      editor={props.editor}
      getPos={props.getPos}
      options={data}
      itemCount={props.node.childCount}
    />
  );

  return <TimelineView props={props} footer={addGhost} />;
}

export function TimelineItemAuthoringView(props: NodeViewProps) {
  const [presentationElement, setPresentationElement] = useState<HTMLDivElement | null>(null);
  const getPresentationElement = useCallback(() => presentationElement, [presentationElement]);
  const itemId = readRequiredTimelineNodeId(props.node.attrs["id"], "timeline item");
  const itemIndex = useEditorState({
    editor: props.editor,
    selector: () => resolveTimelineItemIndex(props),
  });
  const itemCount = useEditorState({
    editor: props.editor,
    selector: () => resolveTimelineItemCount(props),
  });
  const movementAxis = useEditorState({
    editor: props.editor,
    selector: () => resolveTimelineMovementAxis(props),
  });
  const reorderProjection = useMemo(
    () => createTimelineAuthoringReorderProjection(getPresentationElement, movementAxis),
    [getPresentationElement, movementAxis],
  );
  const side = itemIndex % 2 === 0 ? "left" : "right";
  const itemPos = readNodePos(props);
  const sourcePos = typeof itemPos === "number" && Number.isFinite(itemPos) ? itemPos : null;
  const canDelete = itemCount > 1;
  const deleteExplanationId = useId();

  const deleteItem = () => {
    const pos = readNodePos(props);
    if (!canDelete || !isValidEditorDocPos(props.editor, pos)) return;
    const node = props.editor.state.doc.nodeAt(pos);
    if (!node || node.type.name !== TIMELINE_ITEM_NODE) return;
    props.editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .run();
  };

  return (
    <NodeViewWrapper
      role="listitem"
      ref={setPresentationElement}
      data-node="timeline-item"
      data-timeline-side={side}
      data-timeline-event=""
      {...containedMovementTargetAttributes(movementAxis)}
      className={`sc-course-timeline__event sc-course-timeline__event--${side}`}
    >
      <TimelineEventCard
        cardProps={authoringMovementSilhouetteSurfaceAttributes()}
        chrome={
          <>
            <ContainedMovementHandle
              axis={movementAxis}
              getPresentationElement={getPresentationElement}
              label="timeline event"
              projection={reorderProjection}
              sourcePos={sourcePos}
              getSourcePos={() => readNodePos(props) ?? null}
              sourceKey={itemId}
            />
            <button
              {...authoringMovementSnapshotChromeAttributes()}
              type="button"
              contentEditable={false}
              aria-disabled={!canDelete || undefined}
              aria-describedby={!canDelete ? deleteExplanationId : undefined}
              aria-label={`Delete timeline event ${itemIndex + 1}`}
              onClick={deleteItem}
              className="sc-app-timeline-delete"
            >
              <Trash size={14} aria-hidden />
              {!canDelete ? (
                <span id={deleteExplanationId} className="sc-app-timeline-delete__explanation">
                  A timeline must contain at least one event.
                </span>
              ) : null}
            </button>
          </>
        }
      >
        <NodeViewContent />
      </TimelineEventCard>
    </NodeViewWrapper>
  );
}

function TimelineAddGhost({
  editor,
  getPos,
  itemCount,
  options,
}: {
  editor: NodeViewProps["editor"];
  getPos: NodeViewProps["getPos"];
  itemCount: number;
  options: TimelineOptions;
}) {
  const side = resolveGhostSide(itemCount, options.alignment);
  const addItem = () => {
    const pos = readNodeViewPos(getPos);
    if (!isValidEditorDocPos(editor, pos)) return;
    const node = editor.state.doc.nodeAt(pos);
    if (!node || node.type.name !== TIMELINE_NODE) return;

    editor
      .chain()
      .focus()
      .insertContentAt(pos + node.nodeSize - 1, {
        ...createTimelineItem(itemCount),
        attrs: { id: createEmbeddedNodeId() },
      })
      .run();
  };

  return (
    <div className="sc-app-timeline-add-row" data-timeline-side={side}>
      <span aria-hidden className="sc-app-timeline-add-dot" />
      <BlockAddGhost
        label="Add event"
        presentation="tile"
        contentEditable={false}
        onClick={addItem}
        className="sc-app-timeline-add"
      />
    </div>
  );
}

function resolveGhostSide(childCount: number, alignment: TimelineAlignment): "left" | "right" {
  if (alignment === "left") return "left";
  if (alignment === "right") return "right";
  return childCount % 2 === 0 ? "left" : "right";
}

function readNodeViewPos(getPos: NodeViewProps["getPos"]): number | undefined {
  if (typeof getPos !== "function") return undefined;

  const pos = safeGetPos(getPos);
  return typeof pos === "number" && Number.isFinite(pos) ? pos : undefined;
}

function readNodePos(props: NodeViewProps): number | undefined {
  return readNodeViewPos(props.getPos);
}

function resolveTimelineItemIndex(props: NodeViewProps): number {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return 0;
  const $pos = props.editor.state.doc.resolve(pos);
  return $pos.index();
}

function resolveTimelineItemCount(props: NodeViewProps): number {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return 1;
  const $pos = props.editor.state.doc.resolve(pos);
  return Math.max($pos.parent.childCount, 1);
}

function resolveTimelineMovementAxis(props: NodeViewProps): MovementTargetAxis {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return "vertical";
  const parent = props.editor.state.doc.resolve(pos).parent;
  return parseTimelineData(parent.attrs["data"]).presentation === "carousel"
    ? "horizontal"
    : "vertical";
}
