import { Node, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";

import { fieldContainerSpec } from "@/document/model/content-model/content-groups";

import { REVEAL_REFLECT_PROMPT_NODE, REVEAL_REFLECT_REVEAL_NODE } from "./content";

function RevealReflectPromptView() {
  return (
    <NodeViewWrapper data-slot="reveal-reflect-prompt" className="sc-course-reveal-reflect__prompt">
      <div contentEditable={false} className="sc-course-reveal-reflect__section-label">
        Prompt
      </div>
      <div className="sc-course-reveal-reflect__prompt-body sc-field-content">
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

export const RevealReflectPromptNode = Node.create({
  name: REVEAL_REFLECT_PROMPT_NODE,
  ...fieldContainerSpec(),

  parseHTML() {
    return [{ tag: 'div[data-slot="reveal-reflect-prompt"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-slot": "reveal-reflect-prompt",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RevealReflectPromptView);
  },
});

export interface RevealReflectRevealNodeOptions {
  addNodeView?: () => NodeViewRenderer;
}

export function createRevealReflectRevealNode(options: RevealReflectRevealNodeOptions = {}) {
  const { addNodeView } = options;
  return Node.create({
    name: REVEAL_REFLECT_REVEAL_NODE,
    ...fieldContainerSpec(),

    parseHTML() {
      return [{ tag: 'div[data-slot="reveal-reflect-reveal"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        "div",
        mergeAttributes(HTMLAttributes, {
          "data-slot": "reveal-reflect-reveal",
        }),
        0,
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

export const RevealReflectRevealNode = createRevealReflectRevealNode();
