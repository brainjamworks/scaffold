import type { Transaction } from "@tiptap/pm/state";
import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  ImageBlockAttrsSchema,
  McqPrivateAssessmentSchema,
  McqSettingsSchema,
  MultiselectPrivateAssessmentSchema,
  type AssessmentFeedbackContent,
  type ImageBlockAttrs,
  type McqChoiceLayout,
  type McqPrivateAssessment,
  type MultiselectPrivateAssessment,
} from "@scaffold/contracts";
import { SelectableChoiceAttrsSchema } from "@/schemas/shared";

import {
  fieldContainerSpec,
  textContentExpression,
} from "@/document/model/content-model/content-groups";
import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";

const SELECTABLE_CHOICE_BODY_CONTENT = textContentExpression();

export type ChoiceAssessmentParent =
  | {
      typeName: "mcq";
      pos: number;
      node: ProseMirrorNode;
    }
  | {
      typeName: "surface_multiple_choice_question";
      pos: number;
      node: ProseMirrorNode;
    }
  | {
      typeName: "multiselect";
      pos: number;
      node: ProseMirrorNode;
    }
  | {
      typeName: "surface_multiselect_question";
      pos: number;
      node: ProseMirrorNode;
    };

export interface PrivateChoiceState {
  isCorrect: boolean;
  feedback: AssessmentFeedbackContent | null;
}

export const emptyPrivateChoiceState: PrivateChoiceState = {
  isCorrect: false,
  feedback: null,
};

export interface SelectableChoiceNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function resolveChoiceAssessmentParent(
  editor: Editor,
  choicePos: number,
): ChoiceAssessmentParent | null {
  if (!isValidEditorDocPos(editor, choicePos)) return null;
  const $pos = editor.state.doc.resolve(choicePos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (
      node.type.name !== "mcq" &&
      node.type.name !== "surface_multiple_choice_question" &&
      node.type.name !== "multiselect" &&
      node.type.name !== "surface_multiselect_question"
    ) {
      continue;
    }
    return {
      typeName: node.type.name,
      pos: $pos.before(depth),
      node,
    };
  }
  return null;
}

export function setParentAssessment(
  editor: Editor,
  parent: ChoiceAssessmentParent,
  assessment: McqPrivateAssessment | MultiselectPrivateAssessment,
  dispatch: (transaction: Transaction) => void = (transaction) => editor.view.dispatch(transaction),
) {
  dispatch(
    editor.state.tr.setNodeMarkup(parent.pos, null, {
      ...parent.node.attrs,
      assessment,
    }),
  );
}

export function readPrivateChoiceState(
  editor: Editor,
  choicePos: number,
  choiceId: string,
): PrivateChoiceState {
  if (!choiceId) return emptyPrivateChoiceState;
  const parent = resolveChoiceAssessmentParent(editor, choicePos);
  if (!parent) return emptyPrivateChoiceState;

  if (isSingleSelectChoiceParent(parent)) {
    const assessment = McqPrivateAssessmentSchema.parse(parent.node.attrs["assessment"] ?? {});
    return {
      isCorrect: assessment.correctOptionId === choiceId,
      feedback: assessment.feedbackByOptionId[choiceId] ?? null,
    };
  }

  const assessment = MultiselectPrivateAssessmentSchema.parse(
    parent.node.attrs["assessment"] ?? {},
  );
  return {
    isCorrect: assessment.correctOptionIds.includes(choiceId),
    feedback: assessment.feedbackByOptionId[choiceId] ?? null,
  };
}

export function setPrivateChoiceFeedback(
  editor: Editor,
  choicePos: number,
  choiceId: string,
  feedback: AssessmentFeedbackContent | null,
  dispatch: (transaction: Transaction) => void = (transaction) => editor.view.dispatch(transaction),
) {
  if (!choiceId) return;
  const parent = resolveChoiceAssessmentParent(editor, choicePos);
  if (!parent) return;

  if (isSingleSelectChoiceParent(parent)) {
    const assessment = McqPrivateAssessmentSchema.parse(parent.node.attrs["assessment"] ?? {});
    setParentAssessment(
      editor,
      parent,
      {
        ...assessment,
        feedbackByOptionId: nextFeedbackByOptionId(
          assessment.feedbackByOptionId,
          choiceId,
          feedback,
        ),
      },
      dispatch,
    );
    return;
  }

  const assessment = MultiselectPrivateAssessmentSchema.parse(
    parent.node.attrs["assessment"] ?? {},
  );
  setParentAssessment(
    editor,
    parent,
    {
      ...assessment,
      feedbackByOptionId: nextFeedbackByOptionId(assessment.feedbackByOptionId, choiceId, feedback),
    },
    dispatch,
  );
}

function nextFeedbackByOptionId(
  current: Record<string, AssessmentFeedbackContent>,
  choiceId: string,
  feedback: AssessmentFeedbackContent | null,
): Record<string, AssessmentFeedbackContent> {
  const next = { ...current };
  if (feedback) next[choiceId] = feedback;
  else delete next[choiceId];
  return next;
}

/**
 * Author-side correctness toggle for a selectable_choice. Correctness is
 * stored on the ancestor assessment block's private `attrs.assessment`
 * payload, while the choice node remains visible document content only.
 */
export function toggleChoiceCorrect(editor: Editor, choicePos: number): boolean {
  if (!isValidEditorDocPos(editor, choicePos)) return false;
  const node = editor.state.doc.nodeAt(choicePos);
  if (!node || node.type.name !== "selectable_choice") return false;
  const attrs = SelectableChoiceAttrsSchema.safeParse(node.attrs);
  if (!attrs.success || !attrs.data.id) return false;

  const parent = resolveChoiceAssessmentParent(editor, choicePos);
  if (!parent) return false;

  if (isSingleSelectChoiceParent(parent)) {
    const assessment = McqPrivateAssessmentSchema.parse(parent.node.attrs["assessment"] ?? {});
    if (assessment.correctOptionId === attrs.data.id) return false;
    setParentAssessment(editor, parent, {
      ...assessment,
      correctOptionId: attrs.data.id,
    });
    return true;
  }

  const assessment = MultiselectPrivateAssessmentSchema.parse(
    parent.node.attrs["assessment"] ?? {},
  );
  const correctIds = new Set(assessment.correctOptionIds);
  const isCurrentlyCorrect = correctIds.has(attrs.data.id);
  if (isCurrentlyCorrect && correctIds.size <= 1) return false;
  if (!isCurrentlyCorrect && correctIds.size >= readMultiselectMaxSelections(parent.node)) {
    return false;
  }
  if (isCurrentlyCorrect) correctIds.delete(attrs.data.id);
  else correctIds.add(attrs.data.id);

  setParentAssessment(editor, parent, {
    ...assessment,
    correctOptionIds: [...correctIds],
  });
  return true;
}

export function choiceCorrectnessUnavailableReason(
  editor: Editor,
  choicePos: number,
): string | undefined {
  if (!isValidEditorDocPos(editor, choicePos)) return undefined;
  const node = editor.state.doc.nodeAt(choicePos);
  if (!node || node.type.name !== "selectable_choice") return undefined;
  const attrs = SelectableChoiceAttrsSchema.safeParse(node.attrs);
  if (!attrs.success || !attrs.data.id) return undefined;

  const parent = resolveChoiceAssessmentParent(editor, choicePos);
  if (!parent) return undefined;
  if (isSingleSelectChoiceParent(parent)) {
    const assessment = McqPrivateAssessmentSchema.parse(parent.node.attrs["assessment"] ?? {});
    return assessment.correctOptionId === attrs.data.id
      ? "A multiple-choice assessment must have one correct answer. Select another choice instead."
      : undefined;
  }
  const assessment = MultiselectPrivateAssessmentSchema.parse(
    parent.node.attrs["assessment"] ?? {},
  );
  const correctIds = new Set(assessment.correctOptionIds);
  if (correctIds.has(attrs.data.id)) {
    return correctIds.size <= 1
      ? "A multi-select assessment must contain at least one correct answer."
      : undefined;
  }
  return correctIds.size >= readMultiselectMaxSelections(parent.node)
    ? "Increase max selections or unmark another correct answer."
    : undefined;
}

function isSingleSelectChoiceParent(
  parent: ChoiceAssessmentParent,
): parent is Extract<
  ChoiceAssessmentParent,
  { typeName: "mcq" | "surface_multiple_choice_question" }
> {
  return parent.typeName === "mcq" || parent.typeName === "surface_multiple_choice_question";
}

function readMultiselectMaxSelections(node: ProseMirrorNode): number {
  const settings: unknown = node.attrs["settings"];
  if (!settings || typeof settings !== "object" || !("maxSelect" in settings)) {
    return Number.POSITIVE_INFINITY;
  }
  const maxSelect = settings.maxSelect;
  return typeof maxSelect === "number" && Number.isInteger(maxSelect) && maxSelect > 0
    ? maxSelect
    : Number.POSITIVE_INFINITY;
}

export function resolveChoiceLayout(editor: Editor, pos: number): McqChoiceLayout {
  const parent = resolveChoiceAssessmentParent(editor, pos);
  if (!parent || !isSingleSelectChoiceParent(parent)) return "list";
  const parsed = McqSettingsSchema.safeParse(parent.node.attrs["settings"] ?? {});
  return parsed.success ? parsed.data.choiceLayout : "list";
}

export interface SetSelectableChoiceMediaOptions {
  readonly expectedChoiceId?: string;
}

function normalizeSelectableChoiceMedia(media: ImageBlockAttrs): ImageBlockAttrs {
  const alt = typeof media.alt === "string" ? media.alt.trim() : "";
  if (media.mode === "managed") {
    return alt
      ? { mode: "managed", mediaId: media.mediaId, alt }
      : { mode: "managed", mediaId: media.mediaId };
  }
  return alt ? { mode: "external", src: media.src, alt } : { mode: "external", src: media.src };
}

export function setSelectableChoiceMedia(
  editor: Editor,
  choicePos: number,
  media: ImageBlockAttrs | null,
  options?: SetSelectableChoiceMediaOptions,
): boolean {
  if (editor.isDestroyed) return false;
  if (!isValidEditorDocPos(editor, choicePos)) return false;
  const node = editor.state.doc.nodeAt(choicePos);
  if (!node || node.type.name !== "selectable_choice") return false;
  const expectedChoiceId = options?.expectedChoiceId;
  if (expectedChoiceId !== undefined) {
    if (!expectedChoiceId || node.attrs["id"] !== expectedChoiceId) return false;
    const resolved = resolveStableNode(editor.state.doc, {
      id: expectedChoiceId,
      nodeType: "selectable_choice",
    });
    if (resolved.status !== "ready" || resolved.pos !== choicePos) return false;
  }
  const nextMedia = media
    ? normalizeSelectableChoiceMedia(ImageBlockAttrsSchema.parse(media))
    : null;
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(choicePos, null, {
      ...node.attrs,
      media: nextMedia,
    }),
  );
  return true;
}

/**
 * Rich author-owned choice body. Kept as a named field container so choice
 * feedback can be a separate rich field without storing prose in attrs.
 */
export const SelectableChoiceBodyNode = Node.create({
  name: "selectable_choice_body",
  ...fieldContainerSpec({ content: SELECTABLE_CHOICE_BODY_CONTENT }),

  parseHTML() {
    return [{ tag: 'div[data-slot="selectable-choice-body"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-slot": "selectable-choice-body",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(SelectableChoiceBodyNodeView);
  },
});

function SelectableChoiceBodyNodeView() {
  return (
    <NodeViewWrapper data-slot="selectable-choice-body">
      <NodeViewContent />
    </NodeViewWrapper>
  );
}

/**
 * Shared assessment child schema: a selectable choice with field-owned visible
 * body content. Used by MCQ and Multiselect. Correctness and gated feedback are
 * owned by the ancestor assessment block's private attrs.
 */
export function createSelectableChoiceNode(options: SelectableChoiceNodeOptions = {}) {
  return Node.create({
    name: "selectable_choice",
    content: "selectable_choice_body",
    defining: true,
    isolating: true,
    selectable: false,
    draggable: false,

    addAttributes() {
      return {
        media: {
          default: null as ImageBlockAttrs | null,
          parseHTML: (el: HTMLElement) => {
            const raw = el.getAttribute("data-choice-media");
            if (!raw) return null;
            try {
              const parsed = ImageBlockAttrsSchema.safeParse(JSON.parse(raw));
              return parsed.success ? parsed.data : null;
            } catch {
              return null;
            }
          },
          renderHTML: (attrs: { media?: ImageBlockAttrs | null }) =>
            attrs.media ? { "data-choice-media": JSON.stringify(attrs.media) } : {},
        },
      };
    },

    parseHTML() {
      return [{ tag: 'div[data-node="selectable-choice"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return ["div", mergeAttributes(HTMLAttributes, { "data-node": "selectable-choice" }), 0];
    },

    ...(options.addNodeView ? { addNodeView: options.addNodeView.bind(options) } : {}),
  });
}

export const SelectableChoiceNode = createSelectableChoiceNode();
