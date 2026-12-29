import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { builtInLayoutAuthoringViews } from "../authoring/built-in-layout-views";
import { createLayoutAuthoringNodes } from "../authoring/layout-nodes";
import { createLayoutAuthoringViewRegistry } from "../authoring/layout-view-registry";

export function createBuiltInLayoutAuthoringTestRegistry() {
  return createLayoutAuthoringViewRegistry(builtInLayoutRegistry, builtInLayoutAuthoringViews);
}

export function createBuiltInLayoutAuthoringTestNodes() {
  return createLayoutAuthoringNodes({
    registry: builtInLayoutRegistry,
    authoringViews: createBuiltInLayoutAuthoringTestRegistry(),
    blockDefinitions: builtInBlockRegistry,
  });
}
