import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import { StatHighlightDataSchema, type StatHighlightData } from "@scaffold/contracts";

import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";

import { emptyStatHighlightData } from "./content";

export interface StatHighlightNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function createStatHighlightNode(options: StatHighlightNodeOptions = {}) {
  const { addNodeView } = options;
  return Node.create({
    name: "stat_highlight",
    group: `block ${COURSE_BLOCK_CONTENT}`,
    content: "stat_highlight_value stat_highlight_label stat_highlight_context",
    defining: true,
    draggable: false,
    selectable: true,

    addAttributes() {
      return {
        data: {
          default: emptyStatHighlightData(),
          parseHTML: (el: HTMLElement) => {
            const raw = el.getAttribute("data-stat-highlight");
            if (!raw) return emptyStatHighlightData();
            try {
              const parsed = StatHighlightDataSchema.safeParse(JSON.parse(raw));
              return parsed.success ? parsed.data : emptyStatHighlightData();
            } catch {
              return emptyStatHighlightData();
            }
          },
          renderHTML: (attrs: { data: StatHighlightData }) => ({
            "data-stat-highlight": JSON.stringify(attrs.data),
          }),
        },
      };
    },

    parseHTML() {
      return [{ tag: 'div[data-node="stat_highlight"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return ["div", mergeAttributes(HTMLAttributes, { "data-node": "stat_highlight" }), 0];
    },

    ...(addNodeView
      ? {
          addNodeView() {
            return addNodeView();
          },
        }
      : {}),
  });
}

export const StatHighlightNode = createStatHighlightNode();
