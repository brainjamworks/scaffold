import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  AssessmentFeedbackContentSchema,
  type AssessmentFeedbackContent,
} from "@scaffold/contracts";

import {
  ScaffoldRichTextDocumentSchema,
  createAssessmentFeedbackContent,
  isScaffoldRichTextDocumentEmpty,
} from "@/schemas/rich-text";
import { findAncestorNode } from "@/editor/prosemirror/position/document-position";

export const ASSESSMENT_ATTR_NODE_TYPES = [
  "mcq",
  "surface_multiple_choice_question",
  "multiselect",
  "surface_multiselect_question",
  "dropdown",
  "surface_dropdown_question",
  "fill_blanks",
  "surface_fill_blanks_question",
  "sequencing",
  "surface_sequencing_question",
  "matching",
  "surface_matching_question",
  "categorise",
  "surface_categorise_question",
  "image_hotspot",
  "surface_image_hotspot_question",
] as const;

export type AssessmentAttrNodeType = (typeof ASSESSMENT_ATTR_NODE_TYPES)[number];

export interface AssessmentAttrParent {
  typeName: AssessmentAttrNodeType;
  pos: number;
  node: ProseMirrorNode;
}

const assessmentAttrNodeTypesByName = new Map<string, AssessmentAttrNodeType>(
  ASSESSMENT_ATTR_NODE_TYPES.map((type) => [type, type]),
);

export function resolveAssessmentAttrParent(
  editor: Editor,
  childPos: number,
  allowedTypes: readonly AssessmentAttrNodeType[] = ASSESSMENT_ATTR_NODE_TYPES,
): AssessmentAttrParent | null {
  const allowed = new Set<string>(allowedTypes);
  const parent = findAncestorNode(
    editor.state.doc,
    childPos,
    (node) => assessmentAttrNodeTypesByName.has(node.type.name) && allowed.has(node.type.name),
  );
  const typeName = parent && assessmentAttrNodeTypesByName.get(parent.node.type.name);
  return parent && typeName ? { ...parent, typeName } : null;
}

export function setAssessmentAttr(
  editor: Editor,
  parent: AssessmentAttrParent,
  assessment: unknown,
  dispatch: (transaction: Transaction) => void = (transaction) => editor.view.dispatch(transaction),
): void {
  dispatch(
    editor.state.tr.setNodeMarkup(parent.pos, null, {
      ...parent.node.attrs,
      assessment,
    }),
  );
}

export function readAssessmentFeedbackContent(value: unknown): AssessmentFeedbackContent | null {
  const parsed = AssessmentFeedbackContentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function richTextDocumentToAssessmentFeedback(
  document: unknown,
): AssessmentFeedbackContent | null {
  const parsed = ScaffoldRichTextDocumentSchema.safeParse(document);
  if (!parsed.success) return null;
  return isScaffoldRichTextDocumentEmpty(parsed.data)
    ? null
    : createAssessmentFeedbackContent(parsed.data);
}

export function nextAssessmentFeedbackRecord(
  current: Record<string, AssessmentFeedbackContent>,
  id: string,
  feedback: AssessmentFeedbackContent | null,
): Record<string, AssessmentFeedbackContent> {
  const next = { ...current };
  if (feedback) next[id] = feedback;
  else delete next[id];
  return next;
}
