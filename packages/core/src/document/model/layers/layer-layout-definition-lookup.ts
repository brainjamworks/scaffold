import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import type {
  DocumentTreeLayoutSectionCompositionSlot,
  DocumentTreeLayoutSectionStructure,
} from "@/document/model/document-tree/definition-lookup";
import type { BoundedPlacement } from "@/editor/frame/model/bounded-placement";

export interface LayerLayoutDefinitionLookup {
  readonly getForNode: (node: ProseMirrorNode) => LayerLayoutDefinition | undefined;
}

interface LayerLayoutDefinition {
  readonly boundedPlacement?: BoundedPlacement;
  readonly section?: {
    readonly compositionSlot: DocumentTreeLayoutSectionCompositionSlot;
    readonly structure?: DocumentTreeLayoutSectionStructure;
  };
}
