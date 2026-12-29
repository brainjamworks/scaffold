import type { Editor } from "@tiptap/core";

const owners = new WeakMap<Element, Editor>();

export function registerNestedEditorFocusOwner(field: Element, owner: Editor): () => void {
  owners.set(field, owner);
  return () => owners.delete(field);
}

export function isNestedEditorFocusOwnedBy(owner: Editor, focused: Element): boolean {
  return owners.get(focused) === owner;
}
