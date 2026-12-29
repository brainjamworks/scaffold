import { mergeAttributes, Node, type NodeViewRenderer } from "@tiptap/core";

import { isFieldContentEmpty } from "@/document/model/content-model/is-field-content-empty";
import { REGION_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import {
  VerticalContentPositionSchema,
  type VerticalContentPosition,
} from "@/schemas/course-document";

const DEFAULT_REGION_ROLE = "main";

export { REGION_NODE_TYPE };

export interface RegionNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

function parseRegionRole(value: string | null): string {
  return value && value.trim().length > 0 ? value : DEFAULT_REGION_ROLE;
}

export function createRegionNode(options: RegionNodeOptions = {}) {
  return Node.create({
    name: REGION_NODE_TYPE,
    content: "layer+",
    selectable: false,
    draggable: false,
    isolating: true,
    defining: false,

    addAttributes() {
      return {
        role: {
          default: DEFAULT_REGION_ROLE,
          parseHTML: (element: HTMLElement) =>
            parseRegionRole(element.getAttribute("data-region-role")),
          renderHTML: (attrs: { role?: unknown }) => ({
            "data-region-role":
              typeof attrs.role === "string" ? parseRegionRole(attrs.role) : DEFAULT_REGION_ROLE,
          }),
        },
        verticalPosition: {
          default: "top",
          parseHTML: (element: HTMLElement) =>
            parseVerticalPosition(element.getAttribute("data-vertical-content-position")),
          renderHTML: (attrs: { verticalPosition?: unknown }) => ({
            "data-vertical-content-position": parseVerticalPosition(attrs.verticalPosition),
          }),
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'section[data-node="region"]',
          contentElement: "[data-bounded-scroll]",
        },
      ];
    },

    renderHTML({ node, HTMLAttributes }) {
      return [
        "section",
        mergeAttributes({ class: "sc-region" }, HTMLAttributes, {
          "data-node": "region",
          ...(isFieldContentEmpty(node) ? { "data-empty": "true" } : {}),
        }),
        [
          "div",
          { "data-bounded-scroll-frame": "" },
          [
            "div",
            {
              "data-bounded-scroll": "",
              class: "sc-region__content",
            },
            0,
          ],
          [
            "div",
            {
              "data-bounded-scroll-hint": "",
              "aria-hidden": "true",
            },
            "Scroll for more ↓",
          ],
        ],
      ];
    },

    ...(options.addNodeView
      ? {
          addNodeView() {
            const addNodeView = options.addNodeView;
            if (!addNodeView) throw new Error("Expected a Surface node view factory");
            return addNodeView.call(options);
          },
        }
      : {}),
  });
}

function parseVerticalPosition(value: unknown): VerticalContentPosition {
  const parsed = VerticalContentPositionSchema.safeParse(value);
  return parsed.success ? parsed.data : "top";
}

export const RegionNode = createRegionNode();
