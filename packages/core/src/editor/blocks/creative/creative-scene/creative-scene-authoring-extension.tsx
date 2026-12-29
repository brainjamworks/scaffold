import { Extension } from "@tiptap/core";

import { createBlockAuthoringNodeView } from "@/editor/frame/authoring/create-block-authoring-node-view";

import { creativeSceneBlockDefinition } from "./creative-scene-definition";
import { CreativeSceneAuthoringView } from "./CreativeSceneAuthoringView";
import { createCreativeSceneNode } from "./node";

import "./CreativeScene.css";
import "./CreativeSceneAuthoring.css";

const CreativeSceneAuthoringRootNode = createCreativeSceneNode({
  addNodeView: () =>
    createBlockAuthoringNodeView({
      className: "sc-course-creative-scene",
      definition: creativeSceneBlockDefinition,
      view: { component: CreativeSceneAuthoringView },
    }),
});

export const CreativeSceneAuthoringExtension = Extension.create({
  name: "creative_scene_authoring_bundle",

  addExtensions() {
    return [CreativeSceneAuthoringRootNode];
  },
});
