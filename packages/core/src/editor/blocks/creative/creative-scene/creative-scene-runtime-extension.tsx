import { Extension } from "@tiptap/core";

import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";

import { creativeSceneBlockDefinition } from "./creative-scene-definition";
import { CreativeSceneRuntimeView } from "./CreativeSceneRuntimeView";
import { createCreativeSceneNode } from "./node";

import "./CreativeScene.css";

const CreativeSceneRuntimeRootNode = createCreativeSceneNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-course-creative-scene",
      definition: creativeSceneBlockDefinition,
      view: { component: CreativeSceneRuntimeView },
    }),
});

export const CreativeSceneRuntimeExtension = Extension.create({
  name: "creative_scene_runtime_bundle",

  addExtensions() {
    return [CreativeSceneRuntimeRootNode];
  },
});
