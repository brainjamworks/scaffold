import { CREATIVE_SCENE_PACK_ID } from "@/editor/blocks/creative/creative-scene/content";
import { CreativeSceneAuthoringExtension } from "@/editor/blocks/creative/creative-scene/creative-scene-authoring-extension";
import { creativeSceneIdentityRewrites } from "@/editor/blocks/creative/creative-scene/creative-scene-copy-identity";
import { creativeSceneBlockDefinition } from "@/editor/blocks/creative/creative-scene/creative-scene-definition";
import { CreativeSceneRuntimeExtension } from "@/editor/blocks/creative/creative-scene/creative-scene-runtime-extension";

import {
  defineScaffoldExtensionPack,
  type ScaffoldExtensionPack,
} from "./create-scaffold-application";

/**
 * Free first-party Creative Scene extension pack composed through Scaffold's
 * public extension API without modifying Core built-in block registries.
 */
export const creativeSceneExtensionPack: ScaffoldExtensionPack = defineScaffoldExtensionPack({
  id: CREATIVE_SCENE_PACK_ID,
  blocks: [
    {
      definition: creativeSceneBlockDefinition,
      identityRewrites: creativeSceneIdentityRewrites,
      authoringExtension: CreativeSceneAuthoringExtension,
      runtimeExtension: CreativeSceneRuntimeExtension,
    },
  ],
});
