import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { tryGetScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import type {
  DocumentItemPresentation,
  DocumentTreeItem,
  DocumentTreeItemKind,
  DocumentTreeSnapshot,
} from "@/document/model/document-tree";
import type { RegisteredLayoutDefinition } from "@/editor/arrangements/layout/model/layout-definition";
import type { BlockDefinition } from "@/editor/blocks/block-definition";
import type { RegisteredSurfaceVariantDefinition } from "@/editor/surfaces/model/surface-variant-definition";
import { tryGetRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";

import { presentationVisualTargetAttributes } from "./presentation-visual-target-attributes";

export type PresentationTargetMarkerFilter = boolean | ReadonlySet<string>;

const EMPTY_ELIGIBLE_TARGET_IDS: ReadonlySet<string> = new Set();

export function matchesPresentationTargetMarkerFilter(
  filter: PresentationTargetMarkerFilter,
  targetId: string | undefined,
): boolean {
  if (!targetId) return false;
  return typeof filter === "boolean" ? filter : filter.has(targetId);
}

export function isDocumentTreeItemVisualPresentationEligible(
  item: DocumentTreeItem | undefined,
): boolean {
  return (
    item !== undefined &&
    item.presentation.disabledReason === null &&
    item.presentation.actionIds.length > 0
  );
}

export function isPresentationDefinitionVisualEligible(
  presentation: DocumentItemPresentation | undefined,
): boolean {
  if (!presentation) return true;
  return (
    (presentation.disabledReason === undefined || presentation.disabledReason === null) &&
    presentation.actionIds.length > 0
  );
}

export function blockDefinitionSupportsVisualPresentationTargets(
  definition: BlockDefinition | undefined,
): boolean {
  if (!definition) return false;
  if (definition.capabilities?.assessment !== undefined || definition.nodeType === "quiz") {
    return false;
  }
  return isPresentationDefinitionVisualEligible(definition.documentTree?.presentation);
}

export function surfaceDefinitionSupportsVisualPresentationTargets(
  definition: RegisteredSurfaceVariantDefinition | undefined,
): boolean {
  if (!definition) return false;
  if (definition.assessmentTargets !== undefined) return false;
  return isPresentationDefinitionVisualEligible(definition.documentTree?.presentation);
}

export function layoutDefinitionSupportsVisualPresentationTargets(
  definition: RegisteredLayoutDefinition | undefined,
): boolean {
  if (!definition) return false;
  return isPresentationDefinitionVisualEligible(definition.documentTree?.presentation);
}

export function layoutSectionDefinitionSupportsVisualPresentationTargets(
  layoutDefinition: RegisteredLayoutDefinition | undefined,
): boolean {
  if (!layoutDefinition) return false;
  return isPresentationDefinitionVisualEligible(
    layoutDefinition.section?.documentTree?.presentation,
  );
}

export function isRuntimeBlockVisualPresentationEligible({
  definition,
  editor,
  getPos,
  node,
  nodeType = node.type.name,
}: {
  readonly definition?: BlockDefinition | undefined;
  readonly editor: Editor;
  readonly getPos?: (() => number | undefined) | undefined;
  readonly node: ProseMirrorNode;
  readonly nodeType?: string | undefined;
}): boolean {
  const semanticSource = tryGetRuntimeSemanticDocumentSourceForEditor(editor);
  if (semanticSource) {
    return isMountedNodeSemanticVisualEligible({
      editor,
      getPos,
      kind: "block",
      node,
      nodeType,
      semantics: semanticSource.semantics,
    });
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(editor);
  const effectiveDefinition = capabilities
    ? capabilities.blocks.registry.getByNodeType(nodeType)
    : definition;
  return blockDefinitionSupportsVisualPresentationTargets(effectiveDefinition);
}

export function isRuntimeSurfaceVisualPresentationEligible({
  definition,
  editor,
  getPos,
  node,
}: {
  readonly definition: RegisteredSurfaceVariantDefinition | undefined;
  readonly editor: Editor;
  readonly getPos?: (() => number | undefined) | undefined;
  readonly node: ProseMirrorNode;
}): boolean {
  const semanticSource = tryGetRuntimeSemanticDocumentSourceForEditor(editor);
  if (semanticSource) {
    return isMountedNodeSemanticVisualEligible({
      editor,
      getPos,
      kind: "surface",
      node,
      nodeType: "surface",
      semantics: semanticSource.semantics,
    });
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(editor);
  const variant = typeof node.attrs["variant"] === "string" ? node.attrs["variant"] : undefined;
  const effectiveDefinition = capabilities
    ? variant
      ? capabilities.surfaces.registry.get(variant)
      : undefined
    : definition;
  return surfaceDefinitionSupportsVisualPresentationTargets(effectiveDefinition);
}

export function isRuntimeLayoutVisualPresentationEligible({
  definition,
  editor,
  getPos,
  node,
}: {
  readonly definition: RegisteredLayoutDefinition | null | undefined;
  readonly editor: Editor;
  readonly getPos?: (() => number | undefined) | undefined;
  readonly node: ProseMirrorNode;
}): boolean {
  const semanticSource = tryGetRuntimeSemanticDocumentSourceForEditor(editor);
  if (semanticSource) {
    return isMountedNodeSemanticVisualEligible({
      editor,
      getPos,
      kind: "layout",
      node,
      nodeType: "layout",
      semantics: semanticSource.semantics,
    });
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(editor);
  const effectiveDefinition = capabilities
    ? (capabilities.layouts.registry.getForNode(node) ?? undefined)
    : (definition ?? undefined);
  return layoutDefinitionSupportsVisualPresentationTargets(effectiveDefinition);
}

export function isRuntimeLayoutSectionVisualPresentationEligible({
  editor,
  getPos,
  layoutDefinition,
  node,
}: {
  readonly editor: Editor;
  readonly getPos?: (() => number | undefined) | undefined;
  readonly layoutDefinition: RegisteredLayoutDefinition | null | undefined;
  readonly node: ProseMirrorNode;
}): boolean {
  const semanticSource = tryGetRuntimeSemanticDocumentSourceForEditor(editor);
  if (semanticSource) {
    return isMountedNodeSemanticVisualEligible({
      editor,
      getPos,
      kind: "layout-section",
      node,
      nodeType: "section",
      semantics: semanticSource.semantics,
    });
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(editor);
  const effectiveLayoutDefinition =
    capabilities && layoutDefinition
      ? capabilities.layouts.registry.getById(layoutDefinition.id)
      : (layoutDefinition ?? undefined);
  return layoutSectionDefinitionSupportsVisualPresentationTargets(effectiveLayoutDefinition);
}

export function resolveRuntimeExposedChildVisualTargetIds({
  childIds,
  childNodeType,
  editor,
  getOwnerPos,
  ownerDefinition,
  ownerNode,
  ownerNodeType = ownerNode?.type.name,
}: {
  readonly childIds: readonly string[];
  readonly childNodeType: string;
  readonly editor: Editor;
  readonly getOwnerPos?: (() => number | undefined) | undefined;
  readonly ownerDefinition?: BlockDefinition | undefined;
  readonly ownerNode: ProseMirrorNode | null | undefined;
  readonly ownerNodeType?: string | undefined;
}): ReadonlySet<string> {
  if (!ownerNode || childIds.length === 0) return EMPTY_ELIGIBLE_TARGET_IDS;

  const semanticSource = tryGetRuntimeSemanticDocumentSourceForEditor(editor);
  if (semanticSource) {
    const { semantics } = semanticSource;
    const parsedOwnerId = EmbeddedNodeIdSchema.safeParse(ownerNode.attrs["id"]);
    if (!parsedOwnerId.success) return EMPTY_ELIGIBLE_TARGET_IDS;

    const ownerId = parsedOwnerId.data;
    const ownerLocation = semantics.locationById.get(ownerId);
    if (!ownerLocation) return EMPTY_ELIGIBLE_TARGET_IDS;

    const ownerPos = readSafeNodePos(getOwnerPos);
    if (ownerPos !== undefined && ownerPos >= 0 && ownerPos < editor.state.doc.content.size) {
      const docNode = editor.state.doc.nodeAt(ownerPos);
      if (docNode === ownerNode && ownerLocation.from !== ownerPos) {
        return EMPTY_ELIGIBLE_TARGET_IDS;
      }
    }

    const eligible = new Set<string>();
    for (const childId of childIds) {
      const parsedChildId = EmbeddedNodeIdSchema.safeParse(childId);
      if (!parsedChildId.success) continue;

      const item = semantics.itemById.get(parsedChildId.data);
      if (!item || !isDocumentTreeItemVisualPresentationEligible(item)) continue;
      if (item.kind !== "exposed-child" || item.nodeType !== childNodeType) continue;
      if (semantics.parentById.get(parsedChildId.data) !== ownerId) continue;

      const childLocation = semantics.locationById.get(parsedChildId.data);
      if (
        !childLocation ||
        childLocation.from <= ownerLocation.from ||
        childLocation.to >= ownerLocation.to
      ) {
        continue;
      }

      eligible.add(childId);
    }
    return eligible.size === 0 ? EMPTY_ELIGIBLE_TARGET_IDS : eligible;
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(editor);
  const effectiveDefinition =
    capabilities && ownerNodeType
      ? capabilities.blocks.registry.getByNodeType(ownerNodeType)
      : ownerDefinition;
  if (
    !effectiveDefinition ||
    effectiveDefinition.capabilities?.assessment !== undefined ||
    effectiveDefinition.nodeType === "quiz" ||
    !effectiveDefinition.documentTree?.projectChildren
  ) {
    return EMPTY_ELIGIBLE_TARGET_IDS;
  }

  return new Set(childIds);
}

export function createSemanticPresentationTargetDecorations({
  doc,
  match,
  semantics,
  targetKindLabel,
}: {
  readonly doc: ProseMirrorNode;
  readonly match: (item: DocumentTreeItem) => boolean;
  readonly semantics: DocumentTreeSnapshot;
  readonly targetKindLabel: string;
}): DecorationSet {
  const decorations: Decoration[] = [];

  for (const item of semantics.itemById.values()) {
    if (!match(item) || !isDocumentTreeItemVisualPresentationEligible(item)) continue;

    const location = semantics.locationById.get(item.id);
    if (!location) {
      throw new Error(
        `Runtime ${targetKindLabel} Presentation target "${item.id}" is missing its document location.`,
      );
    }

    const node = doc.nodeAt(location.from);
    if (!node || location.to !== location.from + node.nodeSize || node.attrs["id"] !== item.id) {
      throw new Error(
        `Runtime ${targetKindLabel} Presentation target "${item.id}" does not match mounted node at [${location.from}, ${location.to}].`,
      );
    }

    const attrs = presentationVisualTargetAttributes(item.id);
    if (Object.keys(attrs).length === 0) continue;

    decorations.push(Decoration.node(location.from, location.to, { ...attrs }));
  }

  return decorations.length === 0 ? DecorationSet.empty : DecorationSet.create(doc, decorations);
}

function isMountedNodeSemanticVisualEligible({
  editor,
  getPos,
  kind,
  node,
  nodeType,
  semantics,
}: {
  readonly editor: Editor;
  readonly getPos?: (() => number | undefined) | undefined;
  readonly kind: DocumentTreeItemKind;
  readonly node: ProseMirrorNode;
  readonly nodeType: string;
  readonly semantics: DocumentTreeSnapshot;
}): boolean {
  const parsedId = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
  if (!parsedId.success) return false;
  const item = semantics.itemById.get(parsedId.data);
  if (!item || !isDocumentTreeItemVisualPresentationEligible(item)) return false;
  if (item.kind !== kind || item.nodeType !== nodeType) return false;

  const pos = readSafeNodePos(getPos);
  if (pos !== undefined && pos >= 0 && pos < editor.state.doc.content.size) {
    const docNode = editor.state.doc.nodeAt(pos);
    if (docNode === node) {
      const location = semantics.locationById.get(parsedId.data);
      if (!location || location.from !== pos) return false;
    }
  }

  return true;
}

function readSafeNodePos(getPos?: () => number | undefined): number | undefined {
  if (!getPos) return undefined;
  // Tiptap NodeViews already return undefined while their position is unavailable.
  const pos = getPos();
  return typeof pos === "number" && Number.isInteger(pos) && pos >= 0 ? pos : undefined;
}
