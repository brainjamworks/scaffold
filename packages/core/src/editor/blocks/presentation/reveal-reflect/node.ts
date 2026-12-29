import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import { RevealReflectDataSchema, type RevealReflectData } from "@scaffold/contracts";

import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";

import {
  REVEAL_REFLECT_NODE,
  REVEAL_REFLECT_PROMPT_NODE,
  REVEAL_REFLECT_REVEAL_NODE,
  emptyRevealReflectData,
} from "./content";

export interface RevealReflectNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function createRevealReflectNode(options: RevealReflectNodeOptions = {}) {
  const { addNodeView } = options;
  return Node.create({
    name: REVEAL_REFLECT_NODE,
    group: `block ${COURSE_BLOCK_CONTENT}`,
    content: `${REVEAL_REFLECT_PROMPT_NODE} ${REVEAL_REFLECT_REVEAL_NODE}`,
    defining: true,
    draggable: false,
    selectable: true,

    addAttributes() {
      return {
        data: {
          default: emptyRevealReflectData(),
          parseHTML: (el: HTMLElement) => {
            const raw = el.getAttribute("data-reveal-reflect");
            if (!raw) return emptyRevealReflectData();
            try {
              const parsed = RevealReflectDataSchema.safeParse(JSON.parse(raw));
              return parsed.success ? parsed.data : emptyRevealReflectData();
            } catch {
              return emptyRevealReflectData();
            }
          },
          renderHTML: (attrs: { data: RevealReflectData }) => ({
            "data-reveal-reflect": JSON.stringify(attrs.data),
          }),
        },
      };
    },

    parseHTML() {
      return [{ tag: 'section[data-node="reveal-reflect"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return ["section", mergeAttributes(HTMLAttributes, { "data-node": "reveal-reflect" }), 0];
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

export const RevealReflectNode = createRevealReflectNode();
