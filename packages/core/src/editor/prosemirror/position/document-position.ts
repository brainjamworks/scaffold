import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export function isValidDocPos(doc: ProseMirrorNode, pos: number | null | undefined): pos is number {
  return typeof pos === "number" && Number.isInteger(pos) && pos >= 0 && pos <= doc.content.size;
}

export function isValidEditorDocPos(editor: Editor, pos: number | null | undefined): pos is number {
  return isValidDocPos(editor.state.doc, pos);
}

export function findAncestorNode(
  doc: ProseMirrorNode,
  childPos: number | null | undefined,
  matches: (node: ProseMirrorNode) => boolean,
): { node: ProseMirrorNode; pos: number } | null {
  if (!isValidDocPos(doc, childPos)) return null;

  const resolved = doc.resolve(childPos);
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const node = resolved.node(depth);
    if (matches(node)) return { node, pos: resolved.before(depth) };
  }
  return null;
}
