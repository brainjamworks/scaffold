import {
  RichTextBubbleMenu,
  type RichTextBubbleMenuProps,
} from "@/editor/shell/bubbles/rich-text/RichTextBubbleMenu";

export interface NestedRichTextBubbleMenuHostProps {
  editor: RichTextBubbleMenuProps["editor"] | null | undefined;
  pluginKey: string | null | undefined;
  appendTo?: RichTextBubbleMenuProps["appendTo"];
}

export function NestedRichTextBubbleMenuHost({
  appendTo,
  editor,
  pluginKey,
}: NestedRichTextBubbleMenuHostProps) {
  if (!pluginKey || !editor || !isUsableEditor(editor)) return null;

  return (
    <RichTextBubbleMenu editor={editor} pluginKey={pluginKey} {...(appendTo ? { appendTo } : {})} />
  );
}

function isUsableEditor(
  editor:
    | Partial<Pick<RichTextBubbleMenuProps["editor"], "schema" | "view" | "isDestroyed">>
    | null
    | undefined,
): boolean {
  if (!editor || editor.isDestroyed || !editor.schema) return false;

  try {
    return Boolean(editor.view?.dom);
  } catch {
    return false;
  }
}
