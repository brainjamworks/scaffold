import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import { PortableSceneV1Schema, type PortableSceneV1 } from "@scaffold/contracts";

import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";

import { CREATIVE_SCENE_NODE, createStarterCreativeScene } from "./content";

export interface CreativeSceneNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function createCreativeSceneNode(options: CreativeSceneNodeOptions = {}) {
  const { addNodeView } = options;
  return Node.create({
    name: CREATIVE_SCENE_NODE,
    group: `block ${COURSE_BLOCK_CONTENT}`,
    atom: true,
    defining: true,
    draggable: false,
    selectable: true,

    addAttributes() {
      return {
        data: {
          default: null,
          parseHTML: (element: HTMLElement): PortableSceneV1 | null => {
            const raw = element.getAttribute("data-creative-scene");
            if (!raw) return null;
            try {
              const parsed = PortableSceneV1Schema.safeParse(JSON.parse(raw));
              return parsed.success ? parsed.data : null;
            } catch {
              return null;
            }
          },
          renderHTML: (attrs: { data?: PortableSceneV1 | null }) => {
            if (!attrs.data) return {};
            const parsed = PortableSceneV1Schema.safeParse(attrs.data);
            return parsed.success ? { "data-creative-scene": JSON.stringify(parsed.data) } : {};
          },
        },
      };
    },

    parseHTML() {
      return [{ tag: `figure[data-node="${CREATIVE_SCENE_NODE}"]` }];
    },

    renderHTML({ HTMLAttributes }) {
      return ["figure", mergeAttributes(HTMLAttributes, { "data-node": CREATIVE_SCENE_NODE })];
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

export const CreativeSceneNode = createCreativeSceneNode();

export function createDefaultCreativeSceneData(): PortableSceneV1 {
  return createStarterCreativeScene();
}
