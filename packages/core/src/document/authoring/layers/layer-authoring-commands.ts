import {
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type OwnerLayerTrackV1,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { Selection, Transaction } from "@tiptap/pm/state";
import { Result, type Result as ResultType } from "better-result";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { projectAuthoringCourseStructure } from "@/document/authoring/course-structure/project-authoring-course-structure";
import { documentAuthoringPluginKey } from "@/document/authoring/document-authoring-storage";
import type { DocumentAuthoringLifecycle } from "@/document/authoring/document-authoring-lifecycle";
import type {
  EditorNavigationOptions,
  EditorNavigationResult,
} from "@/document/authoring/editor-navigation/editor-navigation";
import { preserveComponentSelectionInTransaction } from "@/document/authoring/editor-navigation/editor-navigation-controller";
import { setEditorSelectionTransactionMeta } from "@/document/authoring/editor-navigation/editor-selection-origin";
import { serializeDocumentNode } from "@/document/model/commands/serialize-document-node";
import {
  MAX_SEMANTIC_LABEL_LENGTH,
  normalizeAuthoredSemanticLabel,
} from "@/document/model/document-tree/semantic-labels";
import { readUnavailableContentCompatibilityRoot } from "@/document/model/establishment/unavailable-content-compatibility-root";
import { cloneJsonWithNewStableIds } from "@/document/model/identity/clone-with-new-ids";
import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createBlankLayer } from "@/document/model/layers/layer-construction";
import {
  authorizeExplicitLayerStructuralSteps,
  resolveExplicitLayerEditingTarget,
  type LayerEditingTarget,
} from "@/document/model/layers/layer-editing-policy";
import {
  createLayerOwnerSlotIndex,
  resolveLayerOwnerSlot,
  type LayerLogicalOwnerType,
  type LayerOwnerSlot,
  type LayerOwnerSlotIndex,
} from "@/document/model/layers/layer-owner-slot";
import { validateLayerContext } from "@/document/model/layers/layer-validation";
import {
  CELL_NODE_TYPE,
  LAYER_NODE_TYPE,
  REGION_NODE_TYPE,
  SECTION_NODE_TYPE,
  SURFACE_NODE_TYPE,
} from "@/document/model/nodes/structural-node-types";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import { isNestedEditorFocusOwnedBy } from "@/editor/interactions/dom/nested-editor-focus";
import { isNodeSelection } from "@/editor/selection/selection-facts";
import {
  setNodeSelectionInTransaction,
  setTextSelectionInTransaction,
} from "@/editor/selection/selection-transactions";
import {
  preparePresentationConfiguration,
  type PresentationSurfaceCoverageError,
} from "@/presentation/model";

import {
  findFirstOpenLayerSelectableNodePos,
  findFirstOpenLayerTextPos,
} from "./authoring-layer-state";

const COURSE_DOCUMENT_NODE_TYPE = "courseDocument" as const;

export interface LayerOwnerDestination {
  readonly ownerId: EmbeddedNodeId;
  readonly capturedSlotId: EmbeddedNodeId;
  readonly ownerType?: LayerLogicalOwnerType;
}

export interface LayerDestination extends LayerOwnerDestination {
  readonly layerId: EmbeddedNodeId;
}

export interface CapturedLayerAuthoringDestination extends LayerDestination {
  readonly ownerType: LayerLogicalOwnerType;
  readonly resolution: "explicit-owner" | "nearest-ancestor";
}

export type LayerAuthoringNavigationOrigin = EditorNavigationOptions["origin"];

export type LayerAuthoringCaptureError =
  | { readonly reason: "editor-destroyed" }
  | {
      readonly reason: "target-missing";
      readonly requestedTargetId: EmbeddedNodeId;
    }
  | {
      readonly reason: "no-eligible-layer-owner";
      readonly selectedId: EmbeddedNodeId | null;
      readonly selectedNodeType: string;
    };

export type LayerDestinationRevalidationError =
  | { readonly reason: "editor-destroyed" }
  | { readonly reason: "editor-read-only" }
  | {
      readonly reason: "owner-missing";
      readonly requestedOwnerId: EmbeddedNodeId;
    }
  | {
      readonly reason: "unsupported-owner";
      readonly targetId: EmbeddedNodeId;
      readonly actualNodeType: string;
    }
  | {
      readonly reason: "owner-type-changed";
      readonly ownerId: EmbeddedNodeId;
      readonly expectedOwnerType: LayerLogicalOwnerType;
      readonly actualOwnerType: LayerLogicalOwnerType;
    }
  | {
      readonly reason: "captured-slot-changed";
      readonly ownerId: EmbeddedNodeId;
      readonly capturedSlotId: EmbeddedNodeId;
      readonly currentSlotId: EmbeddedNodeId;
    }
  | {
      readonly reason: "layer-missing";
      readonly requestedLayerId: EmbeddedNodeId;
    }
  | {
      readonly reason: "layer-owner-mismatch";
      readonly layerId: EmbeddedNodeId;
      readonly expectedOwnerId: EmbeddedNodeId;
      readonly actualOwnerId: EmbeddedNodeId;
    };

export type AddLayerCommandError =
  | Exclude<
      LayerDestinationRevalidationError,
      { readonly reason: "layer-missing" | "layer-owner-mismatch" }
    >
  | PresentationSurfaceCoverageError;

export type RenameLayerCommandError =
  | LayerDestinationRevalidationError
  | {
      readonly reason: "rename-transaction-rejected";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly label: string | null;
    }
  | {
      readonly reason: "label-too-long";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly maxLength: number;
      readonly actualLength: number;
    };

export type ReorderLayerCommandError =
  | LayerDestinationRevalidationError
  | {
      readonly reason: "invalid-layer-order-index";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly targetIndex: number;
      readonly layerCount: number;
    }
  | {
      readonly reason: "layer-reorder-boundary";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly direction: "earlier" | "later";
      readonly currentIndex: number;
      readonly layerCount: number;
    };

export type DeleteLayerCommandError =
  | LayerDestinationRevalidationError
  | {
      readonly reason: "last-layer-cannot-be-deleted";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
    };

export type ClearLayerCommandError = LayerDestinationRevalidationError;

export type UnavailableLayerContentNodeType = "unavailable_block" | "unavailable_layout";

export type DuplicateLayerCommandError =
  | LayerDestinationRevalidationError
  | PresentationSurfaceCoverageError
  | {
      readonly reason: "layer-contains-unavailable-content";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly nodeId: EmbeddedNodeId;
      readonly nodeType: UnavailableLayerContentNodeType;
      readonly capabilityKind: "block" | "layout";
      readonly capabilityId: string;
    };

export type LayerAuthoringCommandError =
  | LayerAuthoringCaptureError
  | AddLayerCommandError
  | RenameLayerCommandError
  | ReorderLayerCommandError
  | DeleteLayerCommandError
  | ClearLayerCommandError
  | DuplicateLayerCommandError;

export interface AddLayerInput {
  readonly editor: Editor;
  readonly destination: LayerOwnerDestination;
  readonly navigationOrigin?: LayerAuthoringNavigationOrigin;
  readonly focusEditor?: boolean;
  readonly signal?: AbortSignal;
  /** @internal Deterministic node ID generator for tests. */
  readonly createId?: () => EmbeddedNodeId;
}

export interface AddLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly paragraphId: EmbeddedNodeId;
  readonly orderedLayerIds: readonly EmbeddedNodeId[];
  readonly presentationUpdated: boolean;
  readonly navigation: EditorNavigationResult;
}

export interface RenameLayerInput {
  readonly editor: Editor;
  readonly destination: LayerDestination;
  readonly label: string;
}

export interface RenameLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly label: string | null;
  readonly changed: boolean;
}

export type ReorderLayerTarget =
  | { readonly kind: "index"; readonly index: number }
  | { readonly kind: "direction"; readonly direction: "earlier" | "later" };

export interface ReorderLayerInput {
  readonly editor: Editor;
  readonly destination: LayerDestination;
  readonly target: ReorderLayerTarget;
}

export interface ReorderLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly previousIndex: number;
  readonly index: number;
  readonly orderedLayerIds: readonly EmbeddedNodeId[];
  readonly changed: boolean;
}

export interface DeleteLayerInput {
  readonly editor: Editor;
  readonly destination: LayerDestination;
}

export interface DeleteLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly deletedLayerId: EmbeddedNodeId;
  readonly deletedIndex: number;
  readonly openLayerId: EmbeddedNodeId;
  readonly orderedLayerIds: readonly EmbeddedNodeId[];
}

export interface ClearLayerInput {
  readonly editor: Editor;
  readonly destination: LayerDestination;
  /** @internal Deterministic node ID generator for tests. */
  readonly createId?: () => EmbeddedNodeId;
}

export interface ClearLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly paragraphId: EmbeddedNodeId;
}

export interface DuplicateLayerInput {
  readonly editor: Editor;
  readonly destination: LayerDestination;
  readonly navigationOrigin?: LayerAuthoringNavigationOrigin;
  readonly focusEditor?: boolean;
  readonly signal?: AbortSignal;
  /** @internal Deterministic node ID generator for tests. */
  readonly createId?: () => EmbeddedNodeId;
  /** @internal Deterministic private Data ID generator for tests. */
  readonly createDataId?: () => EmbeddedDataId;
}

export interface DuplicateLayerSuccess {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerType: LayerLogicalOwnerType;
  readonly slotId: EmbeddedNodeId;
  readonly sourceLayerId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly orderedLayerIds: readonly EmbeddedNodeId[];
  readonly presentationUpdated: boolean;
  readonly navigation: EditorNavigationResult;
}

interface RevalidatedOwnerContext {
  readonly ownerSlot: LayerOwnerSlot;
  readonly ownerIndex: LayerOwnerSlotIndex;
  readonly lifecycle: DocumentAuthoringLifecycle;
  readonly capabilities: ReturnType<typeof getScaffoldCapabilitiesForEditor>;
}

interface RevalidatedLayerContext extends RevalidatedOwnerContext {
  readonly target: LayerEditingTarget;
}

interface CapturedLayerSelection {
  readonly layerId: EmbeddedNodeId;
  readonly kind: "node" | "text";
  readonly anchorOffset: number;
  readonly headOffset: number;
}

/**
 * Captures the contextual Layer authoring destination as stable identities so
 * subsequent focus transfers do not retarget the command.
 *
 * An explicitly selected eligible owner (`region`, `cell`, or `section`) wins;
 * otherwise the nearest eligible owner ancestor is resolved.
 */
export function captureLayerAuthoringDestination(
  editor: Editor,
  options?: { readonly targetId?: EmbeddedNodeId },
): ResultType<CapturedLayerAuthoringDestination, LayerAuthoringCaptureError> {
  if (editor.isDestroyed) {
    return Result.err(Object.freeze({ reason: "editor-destroyed" }));
  }

  const capabilities = getScaffoldCapabilitiesForEditor(editor);
  const lifecycle = requireDocumentAuthoringLifecycle(editor);
  const doc = editor.state.doc;
  const ownerIndex = createLayerOwnerSlotIndex(doc);
  const layoutDefinitions = capabilities.layouts.registry;

  if (options?.targetId !== undefined) {
    const requestedTargetId = options.targetId;
    if (ownerIndex.duplicateIds.has(requestedTargetId)) {
      throw new Error(`Duplicate document identity "${requestedTargetId}".`);
    }
    const entry = ownerIndex.nodeById.get(requestedTargetId);
    if (!entry) {
      return Result.err(Object.freeze({ reason: "target-missing", requestedTargetId }));
    }
    return resolveCapturedNodeDestination({
      doc,
      node: entry.node,
      pos: entry.pos,
      selectedId: requestedTargetId,
      ownerIndex,
      layoutDefinitions,
      lifecycle,
    });
  }

  const selectionSnapshot = lifecycle.editorNavigation.getSelectionSnapshot();
  if (selectionSnapshot.selectedId !== null && selectionSnapshot.selectionOrigin !== "editor") {
    if (ownerIndex.duplicateIds.has(selectionSnapshot.selectedId)) {
      throw new Error(`Duplicate document identity "${selectionSnapshot.selectedId}".`);
    }
    const entry = ownerIndex.nodeById.get(selectionSnapshot.selectedId);
    if (!entry) {
      throw new Error(
        `Editor navigation selection "${selectionSnapshot.selectedId}" is missing from the document.`,
      );
    }
    return resolveCapturedNodeDestination({
      doc,
      node: entry.node,
      pos: entry.pos,
      selectedId: selectionSnapshot.selectedId,
      ownerIndex,
      layoutDefinitions,
      lifecycle,
    });
  }

  const selection = editor.state.selection;
  if (isNodeSelection(selection)) {
    const nodeId = readStableNodeId(selection.node);
    return resolveCapturedNodeDestination({
      doc,
      node: selection.node,
      pos: selection.from,
      selectedId: nodeId,
      ownerIndex,
      layoutDefinitions,
      lifecycle,
    });
  }

  const $from = selection.$from;
  let enclosingLayerId: EmbeddedNodeId | null = null;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const ancestor = $from.node(depth);
    if (ancestor.type.name === LAYER_NODE_TYPE && enclosingLayerId === null) {
      enclosingLayerId = requireStableNodeId(ancestor, "Layer");
      continue;
    }
    if (!isLayerLogicalOwnerType(ancestor.type.name)) continue;
    const ownerId = requireStableNodeId(ancestor, "Layer owner");
    return buildCapturedDestination({
      doc,
      ownerId,
      enclosingLayerId,
      resolution: "nearest-ancestor",
      ownerIndex,
      layoutDefinitions,
      lifecycle,
    });
  }

  return Result.err(
    Object.freeze({
      reason: "no-eligible-layer-owner",
      selectedId: selectionSnapshot.selectedId,
      selectedNodeType: $from.parent.type.name,
    }),
  );
}

/**
 * Appends a blank Layer containing one valid empty paragraph to the captured
 * owner. Adding a second Layer in a Slideshow document atomically establishes
 * Presentation configuration via pure preparation while preserving learner start,
 * then explicitly opens the appended Layer via navigation.
 */
export async function addLayer(
  input: AddLayerInput,
): Promise<ResultType<AddLayerSuccess, AddLayerCommandError>> {
  const revalidated = revalidateOwnerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, lifecycle, capabilities } = revalidated.value;
  const docBefore = input.editor.state.doc;

  const createId = createCheckedNodeIdGenerator(docBefore, input.createId);
  const blankLayerJson = createBlankLayer({ createId });
  const newLayerId = EmbeddedNodeIdSchema.parse(blankLayerJson.attrs?.["id"]);
  const newParagraphId = EmbeddedNodeIdSchema.parse(blankLayerJson.content?.[0]?.attrs?.["id"]);
  const newLayerNode = input.editor.state.schema.nodeFromJSON(blankLayerJson);
  newLayerNode.check();

  const preparedPresentation = prepareAtomicPresentationForAddedLayers({
    doc: docBefore,
    ownerSlot,
    insertedLayerNode: null,
    layoutDefinitions: capabilities.layouts.registry,
  });
  if (preparedPresentation.isErr()) return Result.err(preparedPresentation.error);
  const nextPresentation = preparedPresentation.value;

  const tr = input.editor.state.tr;
  const insertPos = ownerSlot.physicalSlot.pos + ownerSlot.physicalSlot.node.nodeSize - 1;
  const slotFromStep = tr.steps.length;
  tr.insert(insertPos, newLayerNode);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep: slotFromStep,
    rootIds: [ownerSlot.physicalSlot.id],
  });

  if (nextPresentation !== null) {
    applyPresentationAttributeStep(tr, nextPresentation);
  }

  validateAndDispatchLayerTransaction({
    editor: input.editor,
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  const orderedLayerIds = Object.freeze([...ownerSlot.orderedLayerIds, newLayerId]);
  const navigation = await lifecycle.editorNavigation.showTarget(newLayerId, {
    origin: input.navigationOrigin ?? "document-outline",
    focusEditor: input.focusEditor ?? false,
    missingEnvironmentPolicy: "interrupt",
    ...(input.signal ? { signal: input.signal } : {}),
  });

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      layerId: newLayerId,
      paragraphId: newParagraphId,
      orderedLayerIds,
      presentationUpdated: nextPresentation !== null,
      navigation,
    }),
  );
}

/**
 * Renames a Layer by updating only its author-only `semanticLabel` attribute.
 */
export function renameLayer(
  input: RenameLayerInput,
): ResultType<RenameLayerSuccess, RenameLayerCommandError> {
  const revalidated = revalidateLayerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, target, capabilities } = revalidated.value;

  const normalized = normalizeAuthoredSemanticLabel(input.label);
  if (normalized && normalized.length > MAX_SEMANTIC_LABEL_LENGTH) {
    return Result.err(
      Object.freeze({
        reason: "label-too-long",
        ownerId: ownerSlot.logicalOwner.id,
        layerId: target.layerId,
        maxLength: MAX_SEMANTIC_LABEL_LENGTH,
        actualLength: normalized.length,
      }),
    );
  }

  if (!target.layer.type.spec.attrs?.["semanticLabel"]) {
    throw new Error(`Layer node "${target.layerId}" has no semanticLabel attribute.`);
  }

  const currentLabel =
    typeof target.layer.attrs["semanticLabel"] === "string"
      ? target.layer.attrs["semanticLabel"]
      : null;
  if (currentLabel === normalized) {
    return Result.ok(
      Object.freeze({
        ownerId: ownerSlot.logicalOwner.id,
        ownerType: ownerSlot.logicalOwner.nodeType,
        slotId: ownerSlot.physicalSlot.id,
        layerId: target.layerId,
        label: normalized,
        changed: false,
      }),
    );
  }

  const { editor } = input;
  const tr = editor.state.tr;
  const fromStep = tr.steps.length;
  tr.setNodeAttribute(target.pos, "semanticLabel", normalized);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep,
    rootIds: [target.layerId],
  });

  validateLayerTransaction({
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  if (!dispatchLayerTransaction(editor, tr)) {
    return Result.err(
      Object.freeze({
        reason: "rename-transaction-rejected",
        ownerId: ownerSlot.logicalOwner.id,
        layerId: target.layerId,
        label: normalized,
      }),
    );
  }

  sealLayerTransactionHistory(editor);
  const stored = resolveStableNode(editor.state.doc, {
    id: target.layerId,
    nodeType: LAYER_NODE_TYPE,
  });
  if (stored.status !== "ready" || stored.node.attrs["semanticLabel"] !== normalized) {
    throw new Error(`Layer rename did not retain the requested label on "${target.layerId}".`);
  }

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      layerId: target.layerId,
      label: normalized,
      changed: true,
    }),
  );
}

/**
 * Reorders a Layer within its owner slot without altering Presentation
 * `initialLayerId`, switches, or Layer identities.
 */
export function reorderLayer(
  input: ReorderLayerInput,
): ResultType<ReorderLayerSuccess, ReorderLayerCommandError> {
  const revalidated = revalidateLayerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, target, capabilities } = revalidated.value;

  const layerCount = ownerSlot.orderedLayerIds.length;
  const currentIndex = ownerSlot.orderedLayerIds.indexOf(target.layerId);
  if (currentIndex < 0) {
    throw new Error(
      `Resolved Layer "${target.layerId}" is missing from owner "${ownerSlot.logicalOwner.id}" order.`,
    );
  }

  let targetIndex: number;
  if (input.target.kind === "direction") {
    const candidate = currentIndex + (input.target.direction === "earlier" ? -1 : 1);
    if (candidate < 0 || candidate >= layerCount) {
      return Result.err(
        Object.freeze({
          reason: "layer-reorder-boundary",
          ownerId: ownerSlot.logicalOwner.id,
          layerId: target.layerId,
          direction: input.target.direction,
          currentIndex,
          layerCount,
        }),
      );
    }
    targetIndex = candidate;
  } else {
    if (
      !Number.isInteger(input.target.index) ||
      input.target.index < 0 ||
      input.target.index >= layerCount
    ) {
      return Result.err(
        Object.freeze({
          reason: "invalid-layer-order-index",
          ownerId: ownerSlot.logicalOwner.id,
          layerId: target.layerId,
          targetIndex: input.target.index,
          layerCount,
        }),
      );
    }
    targetIndex = input.target.index;
  }

  if (targetIndex === currentIndex) {
    return Result.ok(
      Object.freeze({
        ownerId: ownerSlot.logicalOwner.id,
        ownerType: ownerSlot.logicalOwner.nodeType,
        slotId: ownerSlot.physicalSlot.id,
        layerId: target.layerId,
        previousIndex: currentIndex,
        index: targetIndex,
        orderedLayerIds: ownerSlot.orderedLayerIds,
        changed: false,
      }),
    );
  }

  const selectionSnapshot = revalidated.value.lifecycle.editorNavigation.getSelectionSnapshot();
  const capturedSelection = captureSelectionInsideSlot(
    input.editor.state.selection,
    ownerSlot.physicalSlot,
  );
  const tr = input.editor.state.tr;
  const fromStep = tr.steps.length;
  tr.delete(target.pos, target.pos + target.layer.nodeSize);

  const slotAfterDelete = tr.doc.nodeAt(ownerSlot.physicalSlot.pos);
  if (!slotAfterDelete || slotAfterDelete.attrs["id"] !== ownerSlot.physicalSlot.id) {
    throw new Error(`Physical slot "${ownerSlot.physicalSlot.id}" lost identity during reorder.`);
  }
  const insertPos = childInsertPosAtIndex(ownerSlot.physicalSlot.pos, slotAfterDelete, targetIndex);
  tr.insert(insertPos, target.layer);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep,
    rootIds: [ownerSlot.physicalSlot.id],
  });

  const selectionMovedWithTarget = capturedSelection?.layerId === target.layerId;
  const needsSelectionRestore =
    capturedSelection !== null &&
    (selectionMovedWithTarget ||
      !selectionMatchesCapturedInSlot(
        tr.doc,
        tr.selection,
        ownerSlot.physicalSlot.pos,
        capturedSelection,
      ));
  if (needsSelectionRestore) {
    restoreSelectionInsideSlot(tr, ownerSlot.physicalSlot.pos, capturedSelection);
    if (tr.selectionSet && selectionSnapshot.selectedId !== null) {
      if (
        selectionSnapshot.selectionOrigin === "document-outline" ||
        selectionSnapshot.selectionOrigin === "presentation-timeline"
      ) {
        setEditorSelectionTransactionMeta(tr, {
          intendedId: selectionSnapshot.selectedId,
          origin: selectionSnapshot.selectionOrigin,
        });
      } else if (selectionSnapshot.selectionOrigin === "component") {
        preserveComponentSelectionInTransaction(tr, selectionSnapshot.selectedId);
      }
    }
  }

  validateAndDispatchLayerTransaction({
    editor: input.editor,
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  const nextOrdered = [...ownerSlot.orderedLayerIds];
  nextOrdered.splice(currentIndex, 1);
  nextOrdered.splice(targetIndex, 0, target.layerId);

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      layerId: target.layerId,
      previousIndex: currentIndex,
      index: targetIndex,
      orderedLayerIds: Object.freeze(nextOrdered),
      changed: true,
    }),
  );
}

/**
 * Deletes a Layer from an owner with at least two Layers. Deleting the open
 * Layer falls back to the preceding sibling when present, else the following
 * sibling. External references (including deleted initial/scheduled Layers)
 * remain intact for diagnostics and explicit repair.
 */
export function deleteLayer(
  input: DeleteLayerInput,
): ResultType<DeleteLayerSuccess, DeleteLayerCommandError> {
  const revalidated = revalidateLayerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, target, lifecycle, capabilities } = revalidated.value;

  if (ownerSlot.orderedLayerIds.length <= 1) {
    return Result.err(
      Object.freeze({
        reason: "last-layer-cannot-be-deleted",
        ownerId: ownerSlot.logicalOwner.id,
        layerId: target.layerId,
      }),
    );
  }

  const deletedIndex = ownerSlot.orderedLayerIds.indexOf(target.layerId);
  if (deletedIndex < 0) {
    throw new Error(
      `Resolved Layer "${target.layerId}" is missing from owner "${ownerSlot.logicalOwner.id}" order.`,
    );
  }

  const currentOpenLayerId = lifecycle.editorNavigation.authoringLayers.getOpenLayerId(
    ownerSlot.logicalOwner.id,
  );
  const deletedWasOpen = currentOpenLayerId === target.layerId;
  const fallbackLayerId =
    ownerSlot.orderedLayerIds[deletedIndex - 1] ?? ownerSlot.orderedLayerIds[deletedIndex + 1];
  if (!fallbackLayerId) {
    throw new Error(`Owner "${ownerSlot.logicalOwner.id}" has no surviving sibling Layer.`);
  }
  const expectedOpenLayerId = deletedWasOpen
    ? fallbackLayerId
    : (currentOpenLayerId ?? fallbackLayerId);

  const selection = input.editor.state.selection;
  const targetEnd = target.pos + target.layer.nodeSize;
  const selectionIntersectsDeleted = selection.from < targetEnd && selection.to > target.pos;

  const tr = input.editor.state.tr;
  const fromStep = tr.steps.length;
  tr.delete(target.pos, targetEnd);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep,
    rootIds: [ownerSlot.physicalSlot.id],
  });

  if (selectionIntersectsDeleted) {
    const slotAfterDelete = tr.doc.nodeAt(ownerSlot.physicalSlot.pos);
    if (!slotAfterDelete || slotAfterDelete.attrs["id"] !== ownerSlot.physicalSlot.id) {
      throw new Error(`Physical slot "${ownerSlot.physicalSlot.id}" lost identity during delete.`);
    }
    const fallbackMatch = findDirectLayerInSlot(
      ownerSlot.physicalSlot.pos,
      slotAfterDelete,
      expectedOpenLayerId,
    );
    if (!fallbackMatch) {
      throw new Error(
        `Fallback Layer "${expectedOpenLayerId}" is missing after deleting "${target.layerId}".`,
      );
    }
    setSelectionInsideLayer(
      tr,
      fallbackMatch.pos,
      fallbackMatch.node,
      lifecycle.editorNavigation.authoringLayers.getSnapshot().openLayerByOwnerId,
      capabilities.layouts.registry,
    );
  }

  const editorRoot = input.editor.view.dom;
  const focused = editorRoot.ownerDocument.activeElement;
  const restoreFocus =
    deletedWasOpen &&
    selectionIntersectsDeleted &&
    focused &&
    isNestedEditorFocusOwnedBy(input.editor, focused);

  validateAndDispatchLayerTransaction({
    editor: input.editor,
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  if (restoreFocus) {
    // The node-view commit removes the detached field and releases its modal's focus trap.
    queueMicrotask(() => {
      if (
        !input.editor.isDestroyed &&
        input.editor.view.dom === editorRoot &&
        editorRoot.isConnected &&
        !focused.isConnected &&
        editorRoot.ownerDocument.activeElement === editorRoot.ownerDocument.body
      ) {
        input.editor.view.focus();
      }
    });
  }

  const openLayerId = lifecycle.editorNavigation.authoringLayers.getOpenLayerId(
    ownerSlot.logicalOwner.id,
  );
  if (openLayerId !== expectedOpenLayerId) {
    throw new Error(
      `Authoring Layer state reconciled to "${openLayerId}" instead of "${expectedOpenLayerId}".`,
    );
  }

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      deletedLayerId: target.layerId,
      deletedIndex,
      openLayerId,
      orderedLayerIds: Object.freeze(
        ownerSlot.orderedLayerIds.filter((id) => id !== target.layerId),
      ),
    }),
  );
}

/**
 * Explicitly replaces a Layer's body with one valid empty paragraph while
 * retaining the Layer node, its stable ID, and its semantic label.
 */
export function clearLayer(
  input: ClearLayerInput,
): ResultType<ClearLayerSuccess, ClearLayerCommandError> {
  const revalidated = revalidateLayerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, target, capabilities } = revalidated.value;
  const docBefore = input.editor.state.doc;

  const createId = createCheckedNodeIdGenerator(docBefore, input.createId);
  const paragraphId = createId();
  const emptyParagraph = input.editor.state.schema.nodeFromJSON({
    type: "paragraph",
    attrs: { id: paragraphId },
  });
  emptyParagraph.check();

  const selection = input.editor.state.selection;
  const selectionInsideLayer =
    selection.from >= target.contentFrom && selection.to <= target.contentTo;

  const tr = input.editor.state.tr;
  const fromStep = tr.steps.length;
  tr.replaceWith(target.contentFrom, target.contentTo, emptyParagraph);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep,
    rootIds: [ownerSlot.physicalSlot.id],
  });

  if (selectionInsideLayer) {
    setTextSelectionInTransaction(tr, target.contentFrom + 1);
  }

  validateAndDispatchLayerTransaction({
    editor: input.editor,
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      layerId: target.layerId,
      paragraphId,
    }),
  );
}

/**
 * Duplicates a Layer immediately after the source Layer, regenerating all owned
 * document-node and capability-private Data identities through the shared
 * content identity rewrite pipeline without copying timing, then explicitly
 * opens the duplicate via navigation.
 */
export async function duplicateLayer(
  input: DuplicateLayerInput,
): Promise<ResultType<DuplicateLayerSuccess, DuplicateLayerCommandError>> {
  const revalidated = revalidateLayerDestination(input.editor, input.destination);
  if (revalidated.isErr()) return Result.err(revalidated.error);
  const { ownerSlot, target, lifecycle, capabilities } = revalidated.value;
  const unavailableContent = findUnavailableLayerContent(target.layer);
  if (unavailableContent) {
    return Result.err(
      Object.freeze({
        reason: "layer-contains-unavailable-content",
        ownerId: ownerSlot.logicalOwner.id,
        layerId: target.layerId,
        nodeId: unavailableContent.nodeId,
        nodeType: unavailableContent.nodeType,
        capabilityKind: unavailableContent.capabilityKind,
        capabilityId: unavailableContent.capabilityId,
      }),
    );
  }
  const docBefore = input.editor.state.doc;

  const createId = createCheckedNodeIdGenerator(docBefore, input.createId);
  const cloneJson = cloneJsonWithNewStableIds(serializeDocumentNode(target.layer), {
    identityRewrites: capabilities.contentIdentity.rewrites,
    createId,
    createDataId: input.createDataId ?? createEmbeddedDataId,
  });
  const duplicatedLayerNode = input.editor.state.schema.nodeFromJSON(cloneJson);
  duplicatedLayerNode.check();
  const newLayerId = requireStableNodeId(duplicatedLayerNode, "duplicated Layer");

  const preparedPresentation = prepareAtomicPresentationForAddedLayers({
    doc: docBefore,
    ownerSlot,
    insertedLayerNode: duplicatedLayerNode,
    layoutDefinitions: capabilities.layouts.registry,
  });
  if (preparedPresentation.isErr()) return Result.err(preparedPresentation.error);
  const nextPresentation = preparedPresentation.value;

  const tr = input.editor.state.tr;
  const insertPos = target.pos + target.layer.nodeSize;
  const slotFromStep = tr.steps.length;
  tr.insert(insertPos, duplicatedLayerNode);
  authorizeExplicitLayerStructuralSteps(tr, {
    fromStep: slotFromStep,
    rootIds: [ownerSlot.physicalSlot.id],
  });

  if (nextPresentation !== null) {
    applyPresentationAttributeStep(tr, nextPresentation);
  }

  validateAndDispatchLayerTransaction({
    editor: input.editor,
    tr,
    blockDefinitions: capabilities.blocks.registry,
    layoutDefinitions: capabilities.layouts.registry,
  });

  const sourceIndex = ownerSlot.orderedLayerIds.indexOf(target.layerId);
  const orderedLayerIds = [...ownerSlot.orderedLayerIds];
  orderedLayerIds.splice(sourceIndex + 1, 0, newLayerId);

  const navigation = await lifecycle.editorNavigation.showTarget(newLayerId, {
    origin: input.navigationOrigin ?? "document-outline",
    focusEditor: input.focusEditor ?? false,
    missingEnvironmentPolicy: "interrupt",
    ...(input.signal ? { signal: input.signal } : {}),
  });

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      slotId: ownerSlot.physicalSlot.id,
      sourceLayerId: target.layerId,
      layerId: newLayerId,
      orderedLayerIds: Object.freeze(orderedLayerIds),
      presentationUpdated: nextPresentation !== null,
      navigation,
    }),
  );
}

function resolveCapturedNodeDestination(input: {
  readonly doc: ProseMirrorNode;
  readonly node: ProseMirrorNode;
  readonly pos: number;
  readonly selectedId: EmbeddedNodeId | null;
  readonly ownerIndex: LayerOwnerSlotIndex;
  readonly layoutDefinitions: LayoutRegistry;
  readonly lifecycle: DocumentAuthoringLifecycle;
}): ResultType<CapturedLayerAuthoringDestination, LayerAuthoringCaptureError> {
  if (isLayerLogicalOwnerType(input.node.type.name)) {
    const ownerId = requireStableNodeId(input.node, "Layer owner");
    return buildCapturedDestination({
      doc: input.doc,
      ownerId,
      enclosingLayerId: null,
      resolution: "explicit-owner",
      ownerIndex: input.ownerIndex,
      layoutDefinitions: input.layoutDefinitions,
      lifecycle: input.lifecycle,
    });
  }

  let enclosingLayerId: EmbeddedNodeId | null =
    input.node.type.name === LAYER_NODE_TYPE ? requireStableNodeId(input.node, "Layer") : null;
  const $pos = input.doc.resolve(input.pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === LAYER_NODE_TYPE && enclosingLayerId === null) {
      enclosingLayerId = requireStableNodeId(ancestor, "Layer");
      continue;
    }
    if (!isLayerLogicalOwnerType(ancestor.type.name)) continue;
    const ownerId = requireStableNodeId(ancestor, "Layer owner");
    return buildCapturedDestination({
      doc: input.doc,
      ownerId,
      enclosingLayerId,
      resolution: "nearest-ancestor",
      ownerIndex: input.ownerIndex,
      layoutDefinitions: input.layoutDefinitions,
      lifecycle: input.lifecycle,
    });
  }

  return Result.err(
    Object.freeze({
      reason: "no-eligible-layer-owner",
      selectedId: input.selectedId,
      selectedNodeType: input.node.type.name,
    }),
  );
}

function buildCapturedDestination(input: {
  readonly doc: ProseMirrorNode;
  readonly ownerId: EmbeddedNodeId;
  readonly enclosingLayerId: EmbeddedNodeId | null;
  readonly resolution: "explicit-owner" | "nearest-ancestor";
  readonly ownerIndex: LayerOwnerSlotIndex;
  readonly layoutDefinitions: LayoutRegistry;
  readonly lifecycle: DocumentAuthoringLifecycle;
}): ResultType<CapturedLayerAuthoringDestination, LayerAuthoringCaptureError> {
  const resolved = resolveLayerOwnerSlot({
    doc: input.doc,
    ownerId: input.ownerId,
    layoutDefinitions: input.layoutDefinitions,
    index: input.ownerIndex,
  });
  if (resolved.status === "error") {
    throw new Error(
      `Eligible Layer owner "${input.ownerId}" failed slot resolution: ${resolved.error.reason}.`,
    );
  }
  const ownerSlot = resolved.value;
  let layerId: EmbeddedNodeId;
  if (input.enclosingLayerId !== null) {
    if (!ownerSlot.orderedLayerIds.includes(input.enclosingLayerId)) {
      throw new Error(
        `Enclosing Layer "${input.enclosingLayerId}" is not owned by "${ownerSlot.logicalOwner.id}".`,
      );
    }
    layerId = input.enclosingLayerId;
  } else {
    const openLayerId = input.lifecycle.editorNavigation.authoringLayers.getOpenLayerId(
      ownerSlot.logicalOwner.id,
    );
    if (!openLayerId || !ownerSlot.orderedLayerIds.includes(openLayerId)) {
      throw new Error(
        `Authoring Layer state has no valid open Layer for owner "${ownerSlot.logicalOwner.id}".`,
      );
    }
    layerId = openLayerId;
  }

  return Result.ok(
    Object.freeze({
      ownerId: ownerSlot.logicalOwner.id,
      ownerType: ownerSlot.logicalOwner.nodeType,
      capturedSlotId: ownerSlot.physicalSlot.id,
      layerId,
      resolution: input.resolution,
    }),
  );
}

function requireEditableEditor(
  editor: Editor,
): ResultType<
  void,
  { readonly reason: "editor-destroyed" } | { readonly reason: "editor-read-only" }
> {
  if (editor.isDestroyed) {
    return Result.err(Object.freeze({ reason: "editor-destroyed" }));
  }
  if (!editor.isEditable) {
    return Result.err(Object.freeze({ reason: "editor-read-only" }));
  }
  return Result.ok();
}

function revalidateOwnerDestination(
  editor: Editor,
  destination: LayerOwnerDestination,
): ResultType<
  RevalidatedOwnerContext,
  Exclude<
    LayerDestinationRevalidationError,
    { readonly reason: "layer-missing" | "layer-owner-mismatch" }
  >
> {
  const editable = requireEditableEditor(editor);
  if (editable.isErr()) return Result.err(editable.error);

  const capabilities = getScaffoldCapabilitiesForEditor(editor);
  const lifecycle = requireDocumentAuthoringLifecycle(editor);
  const doc = editor.state.doc;
  const ownerIndex = createLayerOwnerSlotIndex(doc);
  const resolved = resolveLayerOwnerSlot({
    doc,
    ownerId: destination.ownerId,
    layoutDefinitions: capabilities.layouts.registry,
    index: ownerIndex,
  });
  if (resolved.status === "error") return Result.err(resolved.error);

  const ownerSlot = resolved.value;
  if (
    destination.ownerType !== undefined &&
    destination.ownerType !== ownerSlot.logicalOwner.nodeType
  ) {
    return Result.err(
      Object.freeze({
        reason: "owner-type-changed",
        ownerId: destination.ownerId,
        expectedOwnerType: destination.ownerType,
        actualOwnerType: ownerSlot.logicalOwner.nodeType,
      }),
    );
  }
  if (destination.capturedSlotId !== ownerSlot.physicalSlot.id) {
    return Result.err(
      Object.freeze({
        reason: "captured-slot-changed",
        ownerId: destination.ownerId,
        capturedSlotId: destination.capturedSlotId,
        currentSlotId: ownerSlot.physicalSlot.id,
      }),
    );
  }

  return Result.ok({ ownerSlot, ownerIndex, lifecycle, capabilities });
}

function revalidateLayerDestination(
  editor: Editor,
  destination: LayerDestination,
): ResultType<RevalidatedLayerContext, LayerDestinationRevalidationError> {
  const ownerCheck = revalidateOwnerDestination(editor, destination);
  if (ownerCheck.isErr()) return Result.err(ownerCheck.error);
  const { capabilities } = ownerCheck.value;

  const targetResolution = resolveExplicitLayerEditingTarget({
    doc: editor.state.doc,
    ownerId: destination.ownerId,
    layerId: destination.layerId,
    capturedSlotId: destination.capturedSlotId,
    layoutDefinitions: capabilities.layouts.registry,
  });
  if (targetResolution.status === "error") {
    const error = targetResolution.error;
    if (error.reason === "layer-missing" || error.reason === "layer-owner-mismatch") {
      return Result.err(error);
    }
    throw new Error(`Unexpected Layer target revalidation error: ${error.reason}.`);
  }

  return Result.ok({
    ...ownerCheck.value,
    target: targetResolution.value,
  });
}

function prepareAtomicPresentationForAddedLayers(input: {
  readonly doc: ProseMirrorNode;
  readonly ownerSlot: LayerOwnerSlot;
  readonly insertedLayerNode: ProseMirrorNode | null;
  readonly layoutDefinitions: LayoutRegistry;
}): ResultType<PresentationConfigurationV1 | null, PresentationSurfaceCoverageError> {
  const courseStructure = projectAuthoringCourseStructure(input.doc);
  if (!courseStructure || courseStructure.kind !== "slideshow") {
    return Result.ok(null);
  }

  const candidateTracks: OwnerLayerTrackV1[] = [];
  if (input.ownerSlot.orderedLayerIds.length === 1) {
    candidateTracks.push({
      ownerId: input.ownerSlot.logicalOwner.id,
      initialLayerId: requireInitialLayerId(input.ownerSlot),
      switches: [],
    });
  }
  if (input.insertedLayerNode) {
    candidateTracks.push(
      ...collectNestedMultiLayerDefaultTracks(input.insertedLayerNode, input.layoutDefinitions),
    );
  }
  if (candidateTracks.length === 0) return Result.ok(null);

  const surfaceId = requireEnclosingSurfaceId(input.doc, input.ownerSlot.logicalOwner.pos);
  if (!courseStructure.surfaceIds.includes(surfaceId)) {
    throw new Error(`Enclosing Surface "${surfaceId}" is not in Slideshow Course Structure.`);
  }

  const courseDocument = input.doc.firstChild;
  if (!courseDocument || courseDocument.type.name !== COURSE_DOCUMENT_NODE_TYPE) {
    throw new Error("The Course Document is missing.");
  }
  const rawPresentation = courseDocument.attrs["presentation"];
  const currentPresentation =
    rawPresentation === null || rawPresentation === undefined
      ? null
      : PresentationConfigurationV1Schema.parse(rawPresentation);

  const prepared = preparePresentationConfiguration(
    currentPresentation,
    courseStructure.surfaceIds,
  );
  if (prepared.isErr()) return Result.err(prepared.error);

  const timeline = prepared.value.surfaces.find((surface) => surface.surfaceId === surfaceId);
  if (!timeline) {
    throw new Error(`Presentation configuration has no Timeline for Surface "${surfaceId}".`);
  }

  const existingOwnerIds = new Set(timeline.layerTracks.map(({ ownerId }) => ownerId));
  const tracksToAppend = candidateTracks.filter(({ ownerId }) => !existingOwnerIds.has(ownerId));
  if (tracksToAppend.length === 0) return Result.ok(null);

  const nextPresentation = PresentationConfigurationV1Schema.parse({
    ...prepared.value,
    surfaces: prepared.value.surfaces.map((surface) =>
      surface.surfaceId === surfaceId
        ? { ...surface, layerTracks: [...surface.layerTracks, ...tracksToAppend] }
        : surface,
    ),
  });
  return Result.ok(nextPresentation);
}

function collectNestedMultiLayerDefaultTracks(
  subtree: ProseMirrorNode,
  layoutDefinitions: LayoutRegistry,
): readonly OwnerLayerTrackV1[] {
  const index = createLayerOwnerSlotIndex(subtree);
  const tracks: OwnerLayerTrackV1[] = [];
  subtree.descendants((node) => {
    if (!isLayerLogicalOwnerType(node.type.name)) return true;
    const ownerId = requireStableNodeId(node, "nested Layer owner");
    const resolved = resolveLayerOwnerSlot({
      doc: subtree,
      ownerId,
      layoutDefinitions,
      index,
    });
    if (resolved.status === "error") {
      throw new Error(
        `Cloned nested Layer owner "${ownerId}" failed slot resolution: ${resolved.error.reason}.`,
      );
    }
    if (resolved.value.orderedLayerIds.length >= 2) {
      tracks.push({
        ownerId,
        initialLayerId: requireInitialLayerId(resolved.value),
        switches: [],
      });
    }
    return true;
  });
  return tracks;
}

function applyPresentationAttributeStep(
  tr: Transaction,
  presentation: PresentationConfigurationV1,
): void {
  const courseDocument = tr.doc.firstChild;
  if (!courseDocument || courseDocument.type.name !== COURSE_DOCUMENT_NODE_TYPE) {
    throw new Error("The Course Document is missing.");
  }
  const courseDocumentId = readStableNodeId(courseDocument);
  const fromStep = tr.steps.length;
  tr.setNodeAttribute(0, "presentation", presentation);
  if (courseDocumentId) {
    authorizeExplicitLayerStructuralSteps(tr, {
      fromStep,
      rootIds: [courseDocumentId],
    });
  }
}

function validateAndDispatchLayerTransaction(
  input: Parameters<typeof validateLayerTransaction>[0] & {
    readonly editor: Editor;
  },
): void {
  validateLayerTransaction(input);
  if (!dispatchLayerTransaction(input.editor, input.tr)) {
    throw new Error("Authorized Layer authoring transaction was unexpectedly filtered out.");
  }
  sealLayerTransactionHistory(input.editor);
}

function dispatchLayerTransaction(editor: Editor, tr: Transaction): boolean {
  // Tiptap emits this event only after applying the root transaction.
  let applied = false;
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (transaction === tr) applied = true;
  };
  editor.on("transaction", onTransaction);
  try {
    editor.view.dispatch(closeHistory(tr));
  } finally {
    editor.off("transaction", onTransaction);
  }
  return applied;
}

function validateLayerTransaction(input: {
  readonly tr: Transaction;
  readonly blockDefinitions: ReturnType<
    typeof getScaffoldCapabilitiesForEditor
  >["blocks"]["registry"];
  readonly layoutDefinitions: LayoutRegistry;
}): void {
  input.tr.doc.check();
  const diagnostics = validateLayerContext({
    document: input.tr.doc,
    blockDefinitions: input.blockDefinitions,
    layoutDefinitions: input.layoutDefinitions,
  });
  const [diagnostic] = diagnostics;
  if (diagnostic) {
    throw new Error(
      `Layer authoring command produced invalid Layer context: ${diagnostic.reason}.`,
    );
  }
}

function sealLayerTransactionHistory(editor: Editor): void {
  if (!editor.isDestroyed) {
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
}

interface UnavailableLayerContentFact {
  readonly nodeId: EmbeddedNodeId;
  readonly nodeType: UnavailableLayerContentNodeType;
  readonly capabilityKind: "block" | "layout";
  readonly capabilityId: string;
}

function findUnavailableLayerContent(layer: ProseMirrorNode): UnavailableLayerContentFact | null {
  let match: UnavailableLayerContentFact | null = null;
  layer.descendants((node) => {
    if (node.type.name !== "unavailable_block" && node.type.name !== "unavailable_layout") {
      return true;
    }
    const nodeType: UnavailableLayerContentNodeType = node.type.name;
    const nodeId = requireStableNodeId(node, nodeType);
    const descriptor = readUnavailableContentCompatibilityRoot(nodeType, node.attrs);
    if (
      !descriptor ||
      (descriptor.kind !== "block" && descriptor.kind !== "layout") ||
      !descriptor.capabilityId
    ) {
      throw new Error(`Unavailable content node "${nodeId}" is missing valid capability metadata.`);
    }
    match = Object.freeze({
      nodeId,
      nodeType,
      capabilityKind: descriptor.kind,
      capabilityId: descriptor.capabilityId,
    });
    return false;
  });
  return match;
}

function selectionMatchesCapturedInSlot(
  doc: ProseMirrorNode,
  selection: Selection,
  slotPos: number,
  captured: CapturedLayerSelection,
): boolean {
  const slot = doc.nodeAt(slotPos);
  if (!slot) return false;
  const match = findDirectLayerInSlot(slotPos, slot, captured.layerId);
  if (!match) return false;
  if (captured.kind === "node") {
    return isNodeSelection(selection) && selection.from === match.pos + captured.anchorOffset;
  }
  return (
    !isNodeSelection(selection) &&
    selection.anchor === match.pos + captured.anchorOffset &&
    selection.head === match.pos + captured.headOffset
  );
}

function captureSelectionInsideSlot(
  selection: Selection,
  physicalSlot: LayerOwnerSlot["physicalSlot"],
): CapturedLayerSelection | null {
  const slotFrom = physicalSlot.pos + 1;
  const slotTo = physicalSlot.pos + physicalSlot.node.nodeSize - 1;
  if (selection.from < slotFrom || selection.to > slotTo) return null;

  let offset = 0;
  for (let index = 0; index < physicalSlot.node.childCount; index += 1) {
    const child = physicalSlot.node.child(index);
    const childPos = slotFrom + offset;
    const childEnd = childPos + child.nodeSize;
    offset += child.nodeSize;
    if (
      child.type.name === LAYER_NODE_TYPE &&
      selection.from >= childPos &&
      selection.to <= childEnd
    ) {
      return {
        layerId: requireStableNodeId(child, "Layer"),
        kind: isNodeSelection(selection) ? "node" : "text",
        anchorOffset: selection.anchor - childPos,
        headOffset: selection.head - childPos,
      };
    }
  }
  return null;
}

function restoreSelectionInsideSlot(
  tr: Transaction,
  slotPos: number,
  captured: CapturedLayerSelection,
): void {
  const slot = tr.doc.nodeAt(slotPos);
  if (!slot) return;
  const match = findDirectLayerInSlot(slotPos, slot, captured.layerId);
  if (!match) return;
  if (captured.kind === "node") {
    const nodePos = match.pos + captured.anchorOffset;
    if (nodePos >= match.pos + 1 && nodePos < match.pos + match.node.nodeSize - 1) {
      setNodeSelectionInTransaction(tr, nodePos);
    }
    return;
  }
  const anchor = match.pos + captured.anchorOffset;
  const head = match.pos + captured.headOffset;
  const contentFrom = match.pos + 1;
  const contentTo = match.pos + match.node.nodeSize - 1;
  if (anchor >= contentFrom && anchor <= contentTo && head >= contentFrom && head <= contentTo) {
    setTextSelectionInTransaction(tr, anchor, head);
  }
}

function setSelectionInsideLayer(
  tr: Transaction,
  layerPos: number,
  layerNode: ProseMirrorNode,
  openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
  layoutDefinitions: LayoutRegistry,
): void {
  const textPos = findFirstOpenLayerTextPos({
    doc: tr.doc,
    node: layerNode,
    pos: layerPos,
    openLayerByOwnerId,
    layoutDefinitions,
  });
  if (textPos !== null) {
    setTextSelectionInTransaction(tr, textPos);
    return;
  }
  const selectablePos = findFirstOpenLayerSelectableNodePos({
    doc: tr.doc,
    node: layerNode,
    pos: layerPos,
    openLayerByOwnerId,
    layoutDefinitions,
  });
  if (selectablePos !== null) {
    setNodeSelectionInTransaction(tr, selectablePos);
  }
}

function childInsertPosAtIndex(
  slotPos: number,
  slotNode: ProseMirrorNode,
  targetIndex: number,
): number {
  let offset = 0;
  for (let index = 0; index < targetIndex; index += 1) {
    offset += slotNode.child(index).nodeSize;
  }
  return slotPos + 1 + offset;
}

function findDirectLayerInSlot(
  slotPos: number,
  slotNode: ProseMirrorNode,
  layerId: EmbeddedNodeId,
): { readonly node: ProseMirrorNode; readonly pos: number } | null {
  let offset = 0;
  for (let index = 0; index < slotNode.childCount; index += 1) {
    const child = slotNode.child(index);
    const childPos = slotPos + 1 + offset;
    offset += child.nodeSize;
    if (child.type.name === LAYER_NODE_TYPE && child.attrs["id"] === layerId) {
      return { node: child, pos: childPos };
    }
  }
  return null;
}

function requireEnclosingSurfaceId(doc: ProseMirrorNode, pos: number): EmbeddedNodeId {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === SURFACE_NODE_TYPE) {
      return requireStableNodeId(ancestor, "Surface");
    }
  }
  throw new Error(`Layer owner at position ${pos} has no enclosing Surface.`);
}

function createCheckedNodeIdGenerator(
  doc: ProseMirrorNode,
  customCreateId?: () => EmbeddedNodeId,
): () => EmbeddedNodeId {
  const existingIds = new Set<string>();
  doc.descendants((node) => {
    const id = node.attrs["id"];
    if (typeof id === "string" && id.length > 0) existingIds.add(id);
    return true;
  });
  const generatedIds = new Set<string>();

  if (customCreateId) {
    return () => {
      const id = EmbeddedNodeIdSchema.parse(customCreateId());
      if (existingIds.has(id) || generatedIds.has(id)) {
        throw new Error(`Duplicate generated document identity "${id}".`);
      }
      generatedIds.add(id);
      return id;
    };
  }

  return () => {
    let id = createEmbeddedNodeId();
    while (existingIds.has(id) || generatedIds.has(id)) {
      id = createEmbeddedNodeId();
    }
    generatedIds.add(id);
    return id;
  };
}

function requireDocumentAuthoringLifecycle(editor: Editor): DocumentAuthoringLifecycle {
  const lifecycle = documentAuthoringPluginKey.getState(editor.state);
  if (!lifecycle) {
    throw new Error("Layer authoring commands require the Document authoring extension.");
  }
  return lifecycle;
}

function isLayerLogicalOwnerType(value: string): value is LayerLogicalOwnerType {
  return value === REGION_NODE_TYPE || value === CELL_NODE_TYPE || value === SECTION_NODE_TYPE;
}

function requireInitialLayerId(slot: LayerOwnerSlot): EmbeddedNodeId {
  const [firstLayerId] = slot.orderedLayerIds;
  if (!firstLayerId) throw new Error(`Layer owner "${slot.logicalOwner.id}" has no initial Layer.`);
  return firstLayerId;
}

function readStableNodeId(node: ProseMirrorNode): EmbeddedNodeId | null {
  const parsed = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
  return parsed.success ? parsed.data : null;
}

function requireStableNodeId(node: ProseMirrorNode, label: string): EmbeddedNodeId {
  const parsed = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
  if (!parsed.success) {
    throw new Error(`${label} "${node.type.name}" has no valid stable identity.`);
  }
  return parsed.data;
}
