import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { builtInLayoutRuntimeViews } from "../runtime/built-in-layout-views";
import { createLayoutRuntimeNodes } from "../runtime/layout-nodes";
import { createLayoutRuntimeViewRegistry } from "../runtime/layout-view-registry";

export function createBuiltInLayoutRuntimeTestRegistry() {
  return createLayoutRuntimeViewRegistry(builtInLayoutRegistry, builtInLayoutRuntimeViews);
}

export function createBuiltInLayoutRuntimeTestNodes() {
  return createLayoutRuntimeNodes({
    registry: builtInLayoutRegistry,
    runtimeViews: createBuiltInLayoutRuntimeTestRegistry(),
  });
}
