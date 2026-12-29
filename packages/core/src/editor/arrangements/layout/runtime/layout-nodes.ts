import { createLayoutNode, createSectionNode } from "../model/layout-nodes";
import type { LayoutRegistry } from "../model/layout-registry";

import { createLayoutRuntimeNodeView, createSectionRuntimeNodeView } from "./layout-node-views";
import type { LayoutRuntimeViewRegistry } from "./layout-view-registry";

export function createLayoutRuntimeNodes({
  registry,
  runtimeViews,
}: {
  registry: LayoutRegistry;
  runtimeViews: LayoutRuntimeViewRegistry;
}) {
  return {
    layoutNode: createLayoutNode({
      addNodeView: () => createLayoutRuntimeNodeView(registry, runtimeViews),
    }),
    sectionNode: createSectionNode({
      addNodeView: () => createSectionRuntimeNodeView(registry, runtimeViews),
    }),
  };
}
