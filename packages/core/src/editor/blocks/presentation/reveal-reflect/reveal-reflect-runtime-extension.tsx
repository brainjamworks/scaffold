import { Extension } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";

import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";

import { createRevealReflectNode } from "./node";
import { revealReflectBlockDefinition } from "./reveal-reflect-definition";
import {
  RevealReflectRevealRuntimeView,
  RevealReflectRuntimeView,
} from "./reveal-reflect-runtime-view";
import { RevealReflectPromptNode, createRevealReflectRevealNode } from "./slots";

const RevealReflectRevealRuntimeNode = createRevealReflectRevealNode({
  addNodeView: () => ReactNodeViewRenderer(RevealReflectRevealRuntimeView),
});

const RevealReflectRuntimeRootNode = createRevealReflectNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-course-reveal-reflect",
      definition: revealReflectBlockDefinition,
      view: { component: RevealReflectRuntimeView },
    }),
});

export const RevealReflectRuntimeExtension = Extension.create({
  name: "reveal_reflect_runtime_bundle",

  addExtensions() {
    return [RevealReflectPromptNode, RevealReflectRevealRuntimeNode, RevealReflectRuntimeRootNode];
  },
});
