import { createLayoutAuthoringNodeView, createSectionAuthoringNodeView } from "./layout-node-views";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import { createLayoutNode, createSectionNode } from "../model/layout-nodes";
import type { LayoutRegistry } from "../model/layout-registry";

import type { LayoutAuthoringViewRegistry } from "./layout-view-registry";

export function createLayoutAuthoringNodes({
  registry,
  authoringViews,
  blockDefinitions,
}: {
  registry: LayoutRegistry;
  authoringViews: LayoutAuthoringViewRegistry;
  blockDefinitions: BlockDefinitionLookup;
}) {
  return {
    layoutNode: createLayoutNode({
      addNodeView: () => createLayoutAuthoringNodeView(registry, authoringViews, blockDefinitions),
    }),
    sectionNode: createSectionNode({
      addNodeView: () => createSectionAuthoringNodeView(registry, authoringViews, blockDefinitions),
    }),
  };
}
