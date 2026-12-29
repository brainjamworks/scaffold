import { Editor, getSchema } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { DecorationSet } from "@tiptap/pm/view";
import type { NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

import { createControlBindingRegistryStorageExtension } from "@/document/control-binding/control-binding-storage";
import type { ControlBindingRegistry } from "@/document/control-binding/control-binding";

import { createPdfEmbedNode } from "./node";

const PdfExtension = createPdfEmbedNode().extend({
  addAttributes() {
    return { ...this.parent?.(), id: { default: null } };
  },
});
const extensions = [StarterKit.configure({ undoRedo: false }), PdfExtension];
const schema = getSchema(extensions);

export function createPdfTestNode(attrs: Record<string, unknown>): Node {
  return schema.node(PdfExtension.name, attrs);
}

export function createPdfTestEditor(initialNode: Node, registry: ControlBindingRegistry) {
  const editor = new Editor({
    element: document.createElement("div"),
    content: { type: "doc", content: [initialNode.toJSON()] },
    extensions: [
      ...extensions,
      createControlBindingRegistryStorageExtension({ getRegistry: () => registry }),
    ],
  });
  return editor;
}

export function pdfTestNodeViewProps(editor: Editor): NodeViewProps {
  const node = editor.state.doc.firstChild;
  if (!node) throw new Error("Expected a mounted Pdf block");
  return {
    editor,
    node,
    extension: PdfExtension,
    view: editor.view,
    getPos: () => 0,
    decorations: [],
    innerDecorations: DecorationSet.empty,
    selected: false,
    HTMLAttributes: {},
    updateAttributes: (attrs) => {
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(0, undefined, { ...node.attrs, ...attrs }),
      );
    },
    deleteNode: () => {
      editor.view.dispatch(editor.state.tr.delete(0, node.nodeSize));
    },
  };
}
