import { resolveScaffoldCapabilities } from "@/composition/model/resolved-scaffold-capabilities";
import { builtInLayoutDefinitions } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import { builtInLayoutRuntimeViews } from "@/editor/arrangements/layout/runtime/built-in-layout-views";
import { builtInBlockCapabilityRegistrations } from "@/editor/blocks/built-in-block-definitions";
import { creativeSceneIdentityRewrites } from "@/editor/blocks/creative/creative-scene/creative-scene-copy-identity";
import { creativeSceneBlockDefinition } from "@/editor/blocks/creative/creative-scene/creative-scene-definition";
import { CreativeSceneRuntimeExtension } from "@/editor/blocks/creative/creative-scene/creative-scene-runtime-extension";
import { builtInBlockRuntimeBindings } from "@/editor/blocks/runtime-block-extensions";
import {
  builtInSurfaceIdentityRewriteRegistrations,
  builtInSurfaceVariantDefinitions,
} from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { validateSurfaceVariantFactories } from "@/editor/surfaces/model/surface-variant-registry";
import { builtInSurfaceRuntimeViewBindings } from "@/editor/surfaces/runtime/surface-runtime-views";

import {
  createScaffoldRuntimeComposition,
  type ScaffoldRuntimeComposition,
} from "./scaffold-runtime-composition";

/**
 * Learner-safe runtime composition including Core capabilities plus the free
 * first-party Creative Scene block without importing any authoring modules.
 */
export function createCreativeSceneScaffoldRuntimeComposition(): ScaffoldRuntimeComposition {
  const capabilities = resolveScaffoldCapabilities({
    blockCapabilities: [
      ...builtInBlockCapabilityRegistrations,
      Object.freeze({
        definition: creativeSceneBlockDefinition,
        identityRewrites: creativeSceneIdentityRewrites,
      }),
    ],
    identityRewriteRegistrations: builtInSurfaceIdentityRewriteRegistrations,
    layoutDefinitions: builtInLayoutDefinitions,
    surfaceDefinitions: builtInSurfaceVariantDefinitions,
  });
  validateSurfaceVariantFactories(capabilities.surfaces.registry);
  return createScaffoldRuntimeComposition(
    capabilities,
    [
      ...builtInBlockRuntimeBindings.map(({ extension }) => extension),
      CreativeSceneRuntimeExtension,
    ],
    builtInLayoutRuntimeViews,
    builtInSurfaceRuntimeViewBindings,
  );
}
