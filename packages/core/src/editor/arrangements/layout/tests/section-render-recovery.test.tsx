// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, Node, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewContent, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, it } from "vite-plus/test";

import { createHostLayoutCapability } from "@/composition/application/fixtures/host-extension-pack-fixture";
import { LayerNode } from "@/document/model/layers/layer-node";
import { createBlockRegistry } from "@/editor/blocks/block-registry";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";

import {
  AccordionSectionPanelNode,
  AccordionSectionTitleNode,
} from "../accordion/accordion-section-nodes";
import { createSectionAuthoringNodeView } from "../authoring/layout-node-views";
import { createLayoutAuthoringViewRegistry } from "../authoring/layout-view-registry";
import { createSectionNode, LayoutNode } from "../model/layout-nodes";
import { createLayoutRegistry } from "../model/layout-registry";
import { createSectionRuntimeNodeView } from "../runtime/layout-node-views";
import { createLayoutRuntimeViewRegistry } from "../runtime/layout-view-registry";

afterEach(cleanup);

it.each(["authoring", "runtime"] as const)(
  "contains a host Section frame failure and retries locally in %s",
  async (lane) => {
    const user = userEvent.setup();
    const defect = new Error("Private host Section frame error");
    const caught: unknown[] = [];
    let broken = true;
    const hostLayout = createHostLayoutCapability();
    const definitions = createLayoutRegistry([hostLayout.definition]);

    function sectionFrame({ node }: Pick<NodeViewProps, "node">) {
      if (broken && node.textContent === "Section child") throw defect;
      return { className: "host-section-frame" };
    }

    function HostSection() {
      return <NodeViewContent className="host-section-slot" />;
    }

    const sectionNodeView =
      lane === "authoring"
        ? createSectionAuthoringNodeView(
            definitions,
            createLayoutAuthoringViewRegistry(definitions, [
              { ...hostLayout.authoringView, sectionFrame, section: HostSection },
            ]),
            createBlockRegistry([]),
          )
        : createSectionRuntimeNodeView(
            definitions,
            createLayoutRuntimeViewRegistry(definitions, [
              { ...hostLayout.runtimeView, sectionFrame, sectionComponent: HostSection },
            ]),
          );

    const editor = new Editor({
      editable: lane === "authoring",
      extensions: [
        StarterKit.configure({ document: false, paragraph: false, trailingNode: false }),
        Node.create({ name: "doc", topNode: true, content: "(block | arrangement)+" }),
        ExtendedParagraph,
        LayoutNode,
        LayerNode,
        AccordionSectionTitleNode,
        AccordionSectionPanelNode,
        createSectionNode({ addNodeView: () => sectionNodeView }),
      ],
      content: {
        type: "doc",
        content: [
          paragraph("Document sibling"),
          {
            type: "layout",
            attrs: { variant: hostLayout.definition.id },
            content: ["Section child", "Section sibling"].map((text) => ({
              type: "section",
              content: [{ type: "layer", content: [paragraph(text)] }],
            })),
          },
        ],
      },
    });

    try {
      const originalDocument = editor.state.doc;
      originalDocument.check();
      render(<EditorContent editor={editor} />, {
        onCaughtError: (error) => caught.push(error),
      });

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("This section could not be displayed.");
      expect(caught).toHaveLength(1);
      expect(caught[0]).toBe(defect);
      const fallback = alert.closest<HTMLElement>(`.sc-layout-section-${lane}`);
      if (!fallback) throw new Error("Expected a default Section frame");
      expect(fallback).not.toHaveClass("host-section-frame");
      expect(fallback).toHaveAttribute("data-layout-kind", hostLayout.definition.id);
      const child = within(fallback).getByText("Section child");
      expect(child.closest("[data-node-view-content]")).toBeInTheDocument();
      const sectionSibling = screen.getByText("Section sibling");
      expect(sectionSibling.closest(".host-section-frame")).toBeInTheDocument();
      const documentSibling = screen.getByText("Document sibling");
      expect(editor.state.doc).toBe(originalDocument);

      broken = false;
      await user.click(within(fallback).getByRole("button", { name: "Retry" }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(child.closest(".host-section-slot")).toBeInTheDocument();
      expect(child.closest(".host-section-frame")).toBeInTheDocument();
      expect(screen.getByText("Section child")).toBe(child);
      expect(screen.getByText("Section sibling")).toBe(sectionSibling);
      expect(screen.getByText("Document sibling")).toBe(documentSibling);
      expect(editor.state.doc).toBe(originalDocument);
    } finally {
      editor.destroy();
    }
  },
);

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}
