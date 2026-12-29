import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";

import { fieldContainerSpec } from "@/document/model/content-model/content-groups";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import { useLearnerActivityRuntime } from "@/runtime/learner-activity";
import { CourseCompletionCheckbox } from "@/ui/components/course/CourseInputs/CourseInputs";

import { CHECKLIST_ITEM_NODE, CHECKLIST_NODE } from "./content";
import { publishChecklistLearnerCommits } from "./checklist-learner-commits";
import {
  CHECKLIST_INITIAL_ACTIVITY,
  readChecklistActivityData,
  readNodeId,
} from "./runtime-shared";

export function ChecklistItemRuntimeNodeView(props: NodeViewProps) {
  const itemId = readNodeId(props.node);
  const label = props.node.textBetween(0, props.node.content.size, " ", " ").trim();
  const blockId = readParentBlockId(props);
  const siblingIds = readSiblingIds(props);

  const activity = useLearnerActivityRuntime({
    activityKind: "checklist",
    blockId,
    initial: CHECKLIST_INITIAL_ACTIVITY,
  });
  const checkedMap = readChecklistActivityData(activity.activity?.data).checked;
  const checked = itemId ? Boolean(checkedMap[itemId]) : false;

  const handleToggle = () => {
    if (!blockId || !itemId) return;
    const nextChecked = {
      ...checkedMap,
      [itemId]: !checked,
    };
    const completed = siblingIds.length > 0 && siblingIds.every((id) => nextChecked[id]);
    const completedCount = siblingIds.filter((id) => nextChecked[id]).length;
    const completedBefore = activity.activity?.completed ?? false;
    const committed = activity.updateActivity({
      data: { checked: nextChecked, total: siblingIds.length },
      completed,
      learningEvent: {
        kind: "checklist-item-toggled",
        itemId,
        checked: !checked,
        completedCount,
        total: siblingIds.length,
      },
    });
    if (committed) {
      publishChecklistLearnerCommits(props.editor, blockId, [
        { type: !checked ? "checked" : "unchecked", targetId: itemId },
        ...(!completedBefore && completed ? [{ type: "completed" as const }] : []),
      ]);
    }
  };

  return (
    <NodeViewWrapper
      data-node="checklist-item"
      data-checked={checked ? "true" : "false"}
      role="listitem"
      className="sc-course-checklist__item"
    >
      <div className="sc-course-checklist__item-shell">
        <span className="sc-course-checklist__control-slot">
          <CourseCompletionCheckbox
            checked={checked}
            state={checked ? "completed" : undefined}
            contentEditable={false}
            onCheckedChange={handleToggle}
            onMouseDown={(event) => event.preventDefault()}
            className="sc-course-checklist__checkbox"
            aria-label={label || "Checklist item"}
          />
        </span>
        <div className="sc-course-checklist__item-text">
          <NodeViewContent />
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export const ChecklistItemRuntimeNode = Node.create({
  name: CHECKLIST_ITEM_NODE,
  ...fieldContainerSpec(),

  parseHTML() {
    return [{ tag: 'li[data-node="checklist-item"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "li",
      mergeAttributes(HTMLAttributes, {
        "data-node": "checklist-item",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ChecklistItemRuntimeNodeView);
  },
});

function readNodePos(props: NodeViewProps): number | undefined {
  return safeGetPos(props.getPos);
}

function readParentBlockId(props: NodeViewProps): string | null {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return null;
  const $pos = props.editor.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const parent = $pos.node(depth);
    if (parent.type.name !== CHECKLIST_NODE) continue;
    const id = parent.attrs["id"];
    return typeof id === "string" && id.length > 0 ? id : null;
  }
  return null;
}

function readSiblingIds(props: NodeViewProps): string[] {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return [];
  const $pos = props.editor.state.doc.resolve(pos);
  const ids: string[] = [];
  $pos.parent.forEach((child) => {
    if (child.type.name !== CHECKLIST_ITEM_NODE) return;
    const id = child.attrs["id"];
    if (typeof id === "string" && id.length > 0) ids.push(id);
  });
  return ids;
}
