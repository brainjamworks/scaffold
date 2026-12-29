import type { EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { PluginKey, type EditorState, type Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { requireLayerMutationAccessForState } from "@/document/authoring/layers/layer-editing-boundaries";

export interface StructuralClipboardRevisionState {
  readonly docRevision: number;
  readonly selectionRevision: number;
}

export const STRUCTURAL_CLIPBOARD_REVISION_KEY = new PluginKey<StructuralClipboardRevisionState>(
  "scaffoldStructuralClipboardRevision",
);

export interface PasteDestinationAnchor {
  readonly doc: ProseMirrorNode;
  readonly selection: Selection;
  readonly revision: StructuralClipboardRevisionState | null;
  readonly openLayers: readonly (readonly [EmbeddedNodeId, EmbeddedNodeId])[] | null;
}

const activePasteAttemptByEditor = new WeakMap<Editor, number>();

export function beginEditorPasteAttempt(editor: Editor): number {
  const next = (activePasteAttemptByEditor.get(editor) ?? 0) + 1;
  activePasteAttemptByEditor.set(editor, next);
  return next;
}

export function isCurrentEditorPasteAttempt(editor: Editor, attemptId: number): boolean {
  return activePasteAttemptByEditor.get(editor) === attemptId;
}

export function checkEditorMutationAvailability(
  editor: Editor,
  view?: EditorView,
): "ready" | "editor-destroyed" | "editor-readonly" {
  const activeView = view ?? readEditorViewSafely(editor);
  if (editor.isDestroyed || !activeView || activeView.isDestroyed) {
    return "editor-destroyed";
  }
  if (!editor.isEditable || !activeView.editable) {
    return "editor-readonly";
  }
  return "ready";
}

export function capturePasteDestinationAnchor(state: EditorState): PasteDestinationAnchor {
  return Object.freeze({
    doc: state.doc,
    selection: state.selection,
    revision: STRUCTURAL_CLIPBOARD_REVISION_KEY.getState(state) ?? null,
    openLayers: captureOpenLayerEntries(state),
  });
}

export function isPasteDestinationAnchorStillValid(
  state: EditorState,
  anchor: PasteDestinationAnchor,
): boolean {
  if (state.doc !== anchor.doc) return false;
  if (!state.selection.eq(anchor.selection)) return false;

  const currentRevision = STRUCTURAL_CLIPBOARD_REVISION_KEY.getState(state) ?? null;
  if (anchor.revision && currentRevision) {
    if (currentRevision.docRevision !== anchor.revision.docRevision) return false;
    if (currentRevision.selectionRevision !== anchor.revision.selectionRevision) return false;
  } else if (anchor.revision !== currentRevision) {
    return false;
  }

  return sameOpenLayerEntries(anchor.openLayers, captureOpenLayerEntries(state));
}

function readEditorViewSafely(editor: Editor): EditorView | null {
  try {
    return editor.view;
  } catch {
    return null;
  }
}

function captureOpenLayerEntries(
  state: EditorState,
): readonly (readonly [EmbeddedNodeId, EmbeddedNodeId])[] | null {
  try {
    const access = requireLayerMutationAccessForState(state);
    if (access.kind !== "implicit-authoring") return null;
    return Object.freeze(
      [...access.context.openLayerByOwnerId.entries()].sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    );
  } catch {
    return null;
  }
}

function sameOpenLayerEntries(
  left: readonly (readonly [EmbeddedNodeId, EmbeddedNodeId])[] | null,
  right: readonly (readonly [EmbeddedNodeId, EmbeddedNodeId])[] | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.length !== right.length) return false;
  return left.every(([owner, layer], index) => {
    const peer = right[index];
    return peer !== undefined && owner === peer[0] && layer === peer[1];
  });
}
