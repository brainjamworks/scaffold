import { Extension } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";

import { createBlockAuthoringNodeView } from "@/editor/frame/authoring/create-block-authoring-node-view";

import { RevealReflectAuthoringView, RevealReflectRevealAuthoringView } from "./RevealReflect";
import { createRevealReflectNode } from "./node";
import { revealReflectBlockDefinition } from "./reveal-reflect-definition";
import { RevealReflectPromptNode, createRevealReflectRevealNode } from "./slots";
import "./RevealReflectAuthoringControls.css";

const RevealReflectRevealAuthoringNode = createRevealReflectRevealNode({
  addNodeView: () => ReactNodeViewRenderer(RevealReflectRevealAuthoringView),
});

const RevealReflectAuthoringRootNode = createRevealReflectNode({
  addNodeView: () =>
    createBlockAuthoringNodeView({
      className: "sc-course-reveal-reflect",
      definition: revealReflectBlockDefinition,
      view: { component: RevealReflectAuthoringView },
    }),
});

export const RevealReflectAuthoringExtension = Extension.create({
  name: "reveal_reflect_authoring_bundle",

  addExtensions() {
    return [
      RevealReflectPromptNode,
      RevealReflectRevealAuthoringNode,
      RevealReflectAuthoringRootNode,
    ];
  },
});
