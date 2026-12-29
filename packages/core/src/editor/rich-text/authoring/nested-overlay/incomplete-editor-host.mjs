import { createElement } from "react";
import { NestedRichTextBubbleMenuHost } from "./NestedRichTextBubbleMenuHost";

export function incompleteEditorHost(editor, missing) {
  return createElement(NestedRichTextBubbleMenuHost, {
    editor:
      missing === "view"
        ? { isDestroyed: false, schema: editor.schema }
        : { isDestroyed: false, view: editor.view },
    pluginKey: "nested-rich-text-bubble",
    appendTo: () => document.body,
  });
}
