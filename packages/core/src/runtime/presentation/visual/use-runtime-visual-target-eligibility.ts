import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";

export function useRuntimeVisualTargetEligibility(
  editor: Editor,
  evaluate: (currentEditor: Editor) => boolean,
): boolean {
  return useEditorState({
    editor,
    equalityFn: Object.is,
    selector: ({ editor: currentEditor }) => evaluate(currentEditor),
  });
}

export function useRuntimeExposedChildVisualTargetIds(
  editor: Editor,
  evaluate: (currentEditor: Editor) => ReadonlySet<string>,
): ReadonlySet<string> {
  return useEditorState({
    editor,
    equalityFn: areStringSetsEqual,
    selector: ({ editor: currentEditor }) => evaluate(currentEditor),
  });
}

function areStringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string> | null): boolean {
  if (left === right) return true;
  if (!right || left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}
