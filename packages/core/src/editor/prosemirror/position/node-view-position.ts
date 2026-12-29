import type { Editor } from "@tiptap/core";

import { isValidEditorDocPos } from "./document-position";

type NodeViewPositionResult =
  | { status: "resolved"; pos: number }
  | { status: "unavailable" }
  | { status: "getter-failed"; cause: unknown };

export function readNodeViewPosition(getPos: () => number | undefined): NodeViewPositionResult {
  try {
    const pos = getPos();
    return pos === undefined ? { status: "unavailable" } : { status: "resolved", pos };
  } catch (cause) {
    return { status: "getter-failed", cause };
  }
}

export function safeGetPos(getPos: () => number | undefined): number | undefined {
  const result = readNodeViewPosition(getPos);
  return result.status === "resolved" ? result.pos : undefined;
}

export function currentNodeViewPos(
  editor: Editor,
  getPos: () => number | undefined,
  typeName: string,
): number | null {
  const pos = safeGetPos(getPos);
  if (!isValidEditorDocPos(editor, pos)) return null;
  const node = editor.state.doc.nodeAt(pos);
  return node?.type.name === typeName ? pos : null;
}
