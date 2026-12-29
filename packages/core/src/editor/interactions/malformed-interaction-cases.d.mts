import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import type { AlignmentTargetPort } from "./alignment/alignment-target";
import type { InteractionTargetRef } from "./targets/model/interaction-owner-state";
import type { projectInteractionTargetRefFromAuthoringFrame } from "./targets/prosemirror/projection/dom-target-ref-projection";

export function setInvalidHorizontalAlignment(
  port: AlignmentTargetPort,
  editor: Editor,
  target: InteractionTargetRef,
): boolean;

export function projectInvalidAuthoringFrame(
  project: typeof projectInteractionTargetRefFromAuthoringFrame,
  state: EditorState,
): InteractionTargetRef | null;
