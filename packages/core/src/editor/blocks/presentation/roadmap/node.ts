import { RoadmapDataSchema, type RoadmapData } from "@scaffold/contracts";
import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";

import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";

import { ROADMAP_MILESTONE_NODE, ROADMAP_NODE, emptyRoadmapData } from "./content";

export interface RoadmapNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function createRoadmapNode(options: RoadmapNodeOptions = {}) {
  const { addNodeView } = options;
  return Node.create({
    name: ROADMAP_NODE,
    group: `block ${COURSE_BLOCK_CONTENT}`,
    content: `${ROADMAP_MILESTONE_NODE}+`,
    defining: true,
    draggable: false,
    selectable: true,

    addAttributes() {
      return {
        data: {
          default: emptyRoadmapData(),
          parseHTML: (el: HTMLElement) => {
            const raw = el.getAttribute("data-roadmap");
            if (!raw) return emptyRoadmapData();
            try {
              const parsed = RoadmapDataSchema.safeParse(JSON.parse(raw));
              return parsed.success ? parsed.data : emptyRoadmapData();
            } catch {
              return emptyRoadmapData();
            }
          },
          renderHTML: (attrs: { data: RoadmapData }) => ({
            "data-roadmap": JSON.stringify(attrs.data),
          }),
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'section[data-node="roadmap"]',
          contentElement: (element: HTMLElement) =>
            element.querySelector<HTMLElement>(":scope > ol") ?? element,
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        "section",
        mergeAttributes(HTMLAttributes, {
          "aria-label": "Roadmap",
          "data-node": "roadmap",
        }),
        ["ol", { "aria-label": "Roadmap milestones" }, 0],
      ];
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

export const RoadmapNode = createRoadmapNode();
