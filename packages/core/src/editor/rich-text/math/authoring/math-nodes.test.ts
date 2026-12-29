// @vitest-environment happy-dom

import { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vite-plus/test";

import { TEXT_CONTENT } from "@/document/model/content-model/content-groups";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { createTestNodeIdentityExtension } from "@/editor/testing/node-identity";

import { MathBlockNode } from "../model/MathBlock";
import { MathInlineNode } from "./MathInlineNodeView";

function makeEditor() {
  return new Editor({
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      createTestNodeIdentityExtension(),
      ExtendedParagraph,
      MathBlockNode,
      MathInlineNode,
    ],
  });
}

describe("math nodes", () => {
  it("marks block math as text content", () => {
    const editor = makeEditor();

    expect(editor.schema.nodes["blockMath"]?.spec.group).toBe(`block ${TEXT_CONTENT}`);

    editor.destroy();
  });

  it("blockMath round-trips latex attr", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "blockMath",
          attrs: { id: "mathblock001", latex: "a^2 + b^2 = c^2" },
        },
      ],
    });
    const top = editor.getJSON().content?.[0] as JSONContent | undefined;
    expect(top?.attrs?.["id"]).toBe("mathblock001");
    expect(top?.attrs?.["latex"]).toBe("a^2 + b^2 = c^2");
    editor.destroy();
  });

  it("round-trips inline TeX through HTML inside a paragraph", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "when " },
            { type: "inlineMath", attrs: { latex: "\\frac{x}{2}>0" } },
            { type: "text", text: " the function..." },
          ],
        },
      ],
    });
    const html = editor.getHTML();
    expect(html).toContain('data-type="inline-math"');
    editor.commands.setContent(html);
    const para = editor.getJSON().content?.[0] as JSONContent | undefined;
    expect(para?.type).toBe("paragraph");
    expect(para?.content?.find((child) => child.type === "inlineMath")?.attrs?.["latex"]).toBe(
      "\\frac{x}{2}>0",
    );
    editor.destroy();
  });
});
