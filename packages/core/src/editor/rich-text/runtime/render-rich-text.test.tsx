// @vitest-environment happy-dom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { renderRuntimeRichTextNode } from "./render-rich-text";

describe("renderRuntimeRichTextNode", () => {
  it("renders empty documents without placeholder markup", () => {
    const { container } = render(<div>{renderRuntimeRichTextNode({ type: "doc" })}</div>);
    expect(container.textContent).toBe("");
  });

  it("renders paragraphs, lists, headings, and supported text marks", () => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "doc",
          content: [
            {
              type: "heading",
              content: [{ type: "text", text: "Heading", marks: [{ type: "bold" }] }],
            },
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    {
                      type: "paragraph",
                      content: [
                        { type: "text", text: "Marked", marks: [{ type: "italic" }] },
                        { type: "text", text: "Struck", marks: [{ type: "strike" }] },
                        { type: "text", text: "Coded", marks: [{ type: "code" }] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })}
      </div>,
    );

    expect(screen.getByText("Heading").tagName).toBe("STRONG");
    expect(screen.getByText("Marked").tagName).toBe("EM");
    expect(screen.getByText("Struck").tagName).toBe("S");
    expect(screen.getByText("Coded").tagName).toBe("CODE");
    expect(screen.getByRole("list")).toBeInTheDocument();
  });

  it.each([1, 2, 3, 4, 5, 6])("renders an authored level %i as a native heading", (level) => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "heading",
          attrs: { level },
          content: [{ type: "text", text: "Authored heading" }],
        })}
      </div>,
    );

    expect(screen.getByRole("heading", { name: "Authored heading", level }).tagName).toBe(
      `H${level}`,
    );
  });

  it.each([undefined, null, "2", 0, 7, 2.5])(
    "keeps a styled paragraph when the authored level is %s",
    (level) => {
      render(
        <div>
          {renderRuntimeRichTextNode(
            {
              ...richTextNode("heading", "heading0001", "Unlevelled text"),
              attrs: level === undefined ? { id: "heading0001" } : { id: "heading0001", level },
            },
            "root",
            { markPresentationTargets: true },
          )}
        </div>,
      );

      expect(screen.queryByRole("heading")).toBeNull();
      expect(screen.getByRole("paragraph")).toHaveClass("sc-runtime-rich-text-heading");
      expect(screen.getByRole("paragraph")).toHaveAttribute(
        "data-presentation-target-id",
        "heading0001",
      );
    },
  );

  it("does not emit presentation target markers by default for private rich-text renderers", () => {
    const { container } = render(
      <div>
        {renderRuntimeRichTextNode({
          type: "doc",
          attrs: { id: "document0001" },
          content: [
            richTextNode("heading", "heading0001", "Feedback heading"),
            richTextNode("paragraph", "paragraph01", "Private feedback detail"),
            {
              type: "bulletList",
              attrs: { id: "bulletlist01" },
              content: [
                {
                  type: "listItem",
                  attrs: { id: "listitem001" },
                  content: [richTextNode("paragraph", "leadingpara1", "Feedback list item")],
                },
              ],
            },
          ],
        })}
      </div>,
    );

    expect(container.querySelectorAll("[data-presentation-target-id]")).toHaveLength(0);
    expect(container.textContent).toContain("Private feedback detail");
  });

  it("marks each published rich-text target exactly once when explicitly opted in", () => {
    const { container } = render(
      <div>
        {renderRuntimeRichTextNode(
          {
            type: "doc",
            attrs: { id: "document0001" },
            content: [
              {
                ...richTextNode("heading", "heading0001", "Heading"),
                attrs: { id: "heading0001", level: 2 },
              },
              richTextNode("paragraph", "paragraph01", "Paragraph"),
              {
                type: "bulletList",
                attrs: { id: "bulletlist01" },
                content: [
                  {
                    type: "listItem",
                    attrs: { id: "listitem001" },
                    content: [richTextNode("paragraph", "leadingpara1", "List item")],
                  },
                ],
              },
              {
                type: "orderedList",
                attrs: { id: "orderedlist1" },
                content: [],
              },
              {
                type: "blockquote",
                attrs: { id: "blockquote1" },
                content: [richTextNode("paragraph", "quotepara01", "Quotation")],
              },
              richTextNode("codeBlock", "codeblock001", "const ready = true;"),
              {
                type: "private-rich-text-node",
                attrs: { id: "private00001" },
                content: [{ type: "text", text: "Private" }],
              },
            ],
          },
          "root",
          { markPresentationTargets: true },
        )}
      </div>,
    );

    expect(screen.getByRole("heading", { name: "Heading", level: 2 })).toHaveAttribute(
      "data-presentation-target-id",
      "heading0001",
    );
    expect(screen.getByText("Paragraph").tagName).toBe("P");
    expect(screen.getByText("Paragraph")).toHaveAttribute(
      "data-presentation-target-id",
      "paragraph01",
    );

    for (const targetId of [
      "heading0001",
      "paragraph01",
      "bulletlist01",
      "listitem001",
      "orderedlist1",
      "blockquote1",
      "quotepara01",
      "codeblock001",
    ]) {
      expect(
        container.querySelectorAll(`[data-presentation-target-id="${targetId}"]`),
      ).toHaveLength(1);
    }
    expect(container.querySelector('[data-presentation-target-id="leadingpara1"]')).toBeNull();
    expect(container.querySelector('[data-presentation-target-id="document0001"]')).toBeNull();
    expect(container.querySelector('[data-presentation-target-id="private00001"]')).toBeNull();
  });

  it("preserves every caption text mark and hard break", () => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "paragraph",
          content: [
            { type: "text", text: "Underlined", marks: [{ type: "underline" }] },
            { type: "hardBreak" },
            {
              type: "text",
              text: "Highlighted",
              marks: [{ type: "highlight", attrs: { color: "#FBF3DB" } }],
            },
            { type: "text", text: "Subscript", marks: [{ type: "subscript" }] },
            { type: "text", text: "Superscript", marks: [{ type: "superscript" }] },
            {
              type: "text",
              text: "Styled",
              marks: [{ type: "textStyle", attrs: { color: "#161D77", fontSize: "24px" } }],
            },
          ],
        })}
      </div>,
    );

    expect(screen.getByText("Underlined").tagName).toBe("U");
    expect(screen.getByText("Underlined").parentElement?.querySelector("br")).not.toBeNull();
    expect(screen.getByText("Highlighted").tagName).toBe("MARK");
    expect(screen.getByText("Highlighted")).toHaveStyle({ backgroundColor: "#FBF3DB" });
    expect(screen.getByText("Subscript").tagName).toBe("SUB");
    expect(screen.getByText("Superscript").tagName).toBe("SUP");
    expect(screen.getByText("Styled")).toHaveStyle({ color: "#161D77", fontSize: "24px" });
  });

  it("renders inline math as safe mathematical markup", () => {
    const { container } = render(
      <div>
        {renderRuntimeRichTextNode({
          type: "paragraph",
          content: [{ type: "inlineMath", attrs: { latex: "x^2" } }],
        })}
      </div>,
    );

    const math = container.querySelector('[data-type="inline-math"]');
    expect(math?.getAttribute("data-latex")).toBe("x^2");
    expect(math?.querySelector("math")).not.toBeNull();
    expect(math?.querySelector("script")).toBeNull();
  });

  it("renders every inline icon value with its accessible label and size", () => {
    const { container } = render(
      <div>
        {renderRuntimeRichTextNode({
          type: "paragraph",
          content: [
            {
              type: "inlineIcon",
              attrs: { value: { kind: "catalog", name: "lightbulb" }, size: "sm" },
            },
            {
              type: "inlineIcon",
              attrs: { value: { kind: "emoji", value: "💡" }, size: "md" },
            },
            {
              type: "inlineIcon",
              attrs: {
                value: { kind: "media", mediaId: "icon-1", alt: "Compass diagram" },
                size: "lg",
              },
            },
          ],
        })}
      </div>,
    );

    expect(screen.getByRole("img", { name: "Lightbulb" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "💡" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Compass diagram" })).toBeInTheDocument();
    expect(
      [...container.querySelectorAll('[data-type="inline-icon"]')].map((icon) =>
        icon.getAttribute("data-icon-size"),
      ),
    ).toEqual(["sm", "md", "lg"]);
  });

  it("preserves vocabulary terms and their definitions", () => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "paragraph",
          content: [
            {
              type: "vocabTerm",
              attrs: {
                term: " schema ",
                definition: " A structural contract for content. ",
              },
            },
          ],
        })}
      </div>,
    );

    const term = screen.getByText("schema");
    expect(term.getAttribute("data-vocab-term")).toBe("schema");
    expect(term.getAttribute("data-vocab-definition")).toBe("A structural contract for content.");
    expect(term.getAttribute("title")).toBe("A structural contract for content.");
  });

  it("links only safe relative, fragment, HTTP, and HTTPS targets", () => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "doc",
          content: [
            paragraphLink("Relative", "/lesson"),
            paragraphLink("Fragment", "#part"),
            paragraphLink("Http", "http://example.test"),
            paragraphLink("Secure", "https://example.test"),
            paragraphLink("Unsafe script", "javascript:alert(1)"),
            paragraphLink("Unsafe data", "data:text/html,<script>alert(1)</script>"),
            paragraphLink("Malformed", "not a runtime URL"),
          ],
        })}
      </div>,
    );

    expect(screen.getByRole("link", { name: "Relative" }).getAttribute("href")).toBe("/lesson");
    expect(screen.getByRole("link", { name: "Fragment" }).getAttribute("href")).toBe("#part");
    expect(screen.getByRole("link", { name: "Http" }).getAttribute("href")).toBe(
      "http://example.test",
    );
    expect(screen.getByRole("link", { name: "Secure" }).getAttribute("rel")).toBe("noreferrer");
    expect(screen.queryByRole("link", { name: "Unsafe script" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Unsafe data" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Malformed" })).toBeNull();
    expect(screen.getByText("Unsafe script")).toBeInTheDocument();
    expect(screen.getByText("Unsafe data")).toBeInTheDocument();
    expect(screen.getByText("Malformed")).toBeInTheDocument();
  });

  it("falls back to rendered children for unknown nodes without executing markup", () => {
    render(
      <div>
        {renderRuntimeRichTextNode({
          type: "unknown-node",
          content: [{ type: "text", text: "<script>alert(1)</script>" }],
        })}
      </div>,
    );

    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
  });
});

function paragraphLink(text: string, href: string) {
  return {
    type: "paragraph",
    content: [{ type: "text", text, marks: [{ type: "link", attrs: { href } }] }],
  };
}

function richTextNode(type: string, id: string, text: string) {
  return {
    type,
    attrs: { id },
    content: [{ type: "text", text }],
  };
}
