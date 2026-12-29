import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";
import { Result, type Result as ResultType } from "better-result";
import { type DocumentCapabilityLookups } from "@/document/model/establishment";
import { isLayerCompositionFillOccupant } from "@/document/model/layers/layer-composition-policy";
import {
  resolveExplicitLayerEditingTarget,
  resolveLayerEditingTarget,
  resolveLayerTargetAtPosition,
  validateImplicitLayerEditRange,
  type LayerEditingBoundaryError,
  type LayerEditingTarget,
  type LayerMutationAccess,
} from "@/document/model/layers/layer-editing-policy";
import { LAYER_NODE_TYPE, SURFACE_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import { allowsBoundedContainerRootInsertionAtPosition } from "@/editor/bounded-containers/model/bounded-container-placement";
import { isNodeSelection, isTextSelection } from "@/editor/selection/selection-facts";
import {
  allowsSurfaceRootInsertion,
  allowsSurfaceRootInsertionAtPosition,
} from "@/editor/surfaces/model/policies/surface-root-insertion-policy";
import { type CheckedMutationIssue } from "./checked-transactions";
import type {
  CopyActivityDestination,
  CopyActivityDiagnostic,
  CopyActivityCapabilities,
} from "./activity-copy-types";

interface ResolvedCopyPlacement {
  readonly from: number;
  readonly to: number;
}

export function resolveCopyActivityDestination(input: {
  readonly doc: ProseMirrorNode;
  readonly destination: CopyActivityDestination;
  readonly sourceNodes: readonly ProseMirrorNode[];
  readonly capabilities: CopyActivityCapabilities;
  readonly layerAccess: LayerMutationAccess;
}): ResultType<ResolvedCopyPlacement, CopyActivityDiagnostic> {
  const { capabilities, destination, doc, layerAccess, sourceNodes } = input;

  if (destination.kind === "flow-surface") {
    return resolveFlowSurfaceDestination(doc, destination, sourceNodes, capabilities);
  }
  if (destination.kind === "layer-slot") {
    return resolveLayerSlotDestination(doc, destination, sourceNodes, capabilities, layerAccess);
  }
  return resolveSelectionDestination(
    doc,
    destination.selection,
    sourceNodes,
    capabilities,
    layerAccess,
  );
}

function resolveFlowSurfaceDestination(
  doc: ProseMirrorNode,
  destination: Extract<CopyActivityDestination, { kind: "flow-surface" }>,
  sourceNodes: readonly ProseMirrorNode[],
  capabilities: DocumentCapabilityLookups,
): ResultType<ResolvedCopyPlacement, CopyActivityDiagnostic> {
  const surfaceMatch = findNodeById(doc, destination.surfaceId);
  if (!surfaceMatch || surfaceMatch.node.type.name !== SURFACE_NODE_TYPE) {
    return Result.err(
      Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-surface" as const,
        surfaceId: destination.surfaceId,
        message: `Destination Surface "${destination.surfaceId}" does not exist.`,
      }),
    );
  }

  if (!allowsSurfaceRootInsertion(surfaceMatch.node, capabilities.surfaces)) {
    return Result.err(
      Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "surface-root-insertion-refused" as const,
        message: `Surface "${destination.surfaceId}" does not allow direct root insertion.`,
      }),
    );
  }

  const contentStart = surfaceMatch.pos + 1;
  const contentEnd = contentStart + surfaceMatch.node.content.size;
  let from = contentEnd;
  let to = contentEnd;
  let indexFrom = surfaceMatch.node.childCount;
  let indexTo = surfaceMatch.node.childCount;

  const insert = destination.insert ?? "end";
  if (insert === "end") {
    if (isSingleEmptyParagraph(surfaceMatch.node)) {
      from = contentStart;
      to = contentEnd;
      indexFrom = 0;
      indexTo = 1;
    }
  } else if ("afterNodeId" in insert) {
    const childMatch = findDirectChildById(surfaceMatch.node, contentStart, insert.afterNodeId);
    if (!childMatch) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-node" as const,
          targetId: insert.afterNodeId,
          containerId: destination.surfaceId,
          message: `Anchor node "${insert.afterNodeId}" does not exist in Surface "${destination.surfaceId}".`,
        }),
      );
    }
    from = childMatch.to;
    to = childMatch.to;
    indexFrom = childMatch.index + 1;
    indexTo = childMatch.index + 1;
  } else {
    const childMatch = findDirectChildById(surfaceMatch.node, contentStart, insert.replaceNodeId);
    if (!childMatch) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-node" as const,
          targetId: insert.replaceNodeId,
          containerId: destination.surfaceId,
          message: `Replacement target "${insert.replaceNodeId}" does not exist in Surface "${destination.surfaceId}".`,
        }),
      );
    }
    from = childMatch.from;
    to = childMatch.to;
    indexFrom = childMatch.index;
    indexTo = childMatch.index + 1;
  }

  const schemaCheck = checkParentAcceptsNodes(surfaceMatch.node, indexFrom, indexTo, sourceNodes);
  if (schemaCheck) return Result.err(schemaCheck);

  return Result.ok(Object.freeze({ from, to }));
}

function resolveLayerSlotDestination(
  doc: ProseMirrorNode,
  destination: Extract<CopyActivityDestination, { kind: "layer-slot" }>,
  sourceNodes: readonly ProseMirrorNode[],
  capabilities: CopyActivityCapabilities,
  layerAccess: LayerMutationAccess,
): ResultType<ResolvedCopyPlacement, CopyActivityDiagnostic> {
  let targetResult;
  if (destination.layerId) {
    targetResult = resolveExplicitLayerEditingTarget({
      doc,
      ownerId: destination.ownerId,
      layerId: destination.layerId,
      ...(destination.capturedSlotId ? { capturedSlotId: destination.capturedSlotId } : {}),
      layoutDefinitions: capabilities.layouts,
    });
  } else if (layerAccess.kind === "implicit-authoring") {
    const openLayerId = layerAccess.context.openLayerByOwnerId.get(destination.ownerId);
    if (!openLayerId) {
      // Fall back to explicit owner resolution so missing / unsupported owners return dangling-target.
      targetResult = resolveExplicitLayerEditingTarget({
        doc,
        ownerId: destination.ownerId,
        layerId: destination.ownerId,
        ...(destination.capturedSlotId ? { capturedSlotId: destination.capturedSlotId } : {}),
        layoutDefinitions: capabilities.layouts,
      });
    } else {
      targetResult = resolveLayerEditingTarget({
        doc,
        ownerId: destination.ownerId,
        ...(destination.capturedSlotId ? { capturedSlotId: destination.capturedSlotId } : {}),
        layoutDefinitions: capabilities.layouts,
        openLayerByOwnerId: layerAccess.context.openLayerByOwnerId,
      });
    }
  } else if (layerAccess.kind === "explicit-layer") {
    targetResult = resolveExplicitLayerEditingTarget({
      doc,
      ownerId: destination.ownerId,
      layerId: layerAccess.destination.layerId,
      ...(destination.capturedSlotId ? { capturedSlotId: destination.capturedSlotId } : {}),
      layoutDefinitions: capabilities.layouts,
    });
  } else {
    targetResult = resolveExplicitLayerEditingTarget({
      doc,
      ownerId: destination.ownerId,
      layerId: destination.ownerId,
      ...(destination.capturedSlotId ? { capturedSlotId: destination.capturedSlotId } : {}),
      layoutDefinitions: capabilities.layouts,
    });
  }

  if (targetResult.status === "error") {
    return Result.err(
      translateLayerBoundaryError(targetResult.error, firstSourceNodeType(sourceNodes)),
    );
  }

  const target = targetResult.value;
  if (layerAccess.kind === "implicit-authoring") {
    const openLayerId = layerAccess.context.openLayerByOwnerId.get(
      target.ownerSlot.logicalOwner.id,
    );
    if (openLayerId && openLayerId !== target.layerId) {
      return Result.err(
        Object.freeze({
          reason: "incompatible-slot" as const,
          detail: "inactive-layer-target" as const,
          message: `Layer "${target.layerId}" is not the currently open Layer for slot "${target.ownerSlot.logicalOwner.id}".`,
        }),
      );
    }
  }

  let from = target.contentTo;
  let to = target.contentTo;
  let indexFrom = target.layer.childCount;
  let indexTo = target.layer.childCount;
  const insert = destination.insert ?? "end";

  if (insert === "replace") {
    from = target.contentFrom;
    to = target.contentTo;
    indexFrom = 0;
    indexTo = target.layer.childCount;
  } else if (insert === "end") {
    if (isSingleEmptyParagraph(target.layer)) {
      from = target.contentFrom;
      to = target.contentTo;
      indexFrom = 0;
      indexTo = 1;
    }
  } else if ("afterNodeId" in insert) {
    const childMatch = findDirectChildById(target.layer, target.contentFrom, insert.afterNodeId);
    if (!childMatch) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-node" as const,
          targetId: insert.afterNodeId,
          containerId: target.layerId,
          message: `Anchor node "${insert.afterNodeId}" does not exist in Layer "${target.layerId}".`,
        }),
      );
    }
    from = childMatch.to;
    to = childMatch.to;
    indexFrom = childMatch.index + 1;
    indexTo = childMatch.index + 1;
  } else {
    const childMatch = findDirectChildById(target.layer, target.contentFrom, insert.replaceNodeId);
    if (!childMatch) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-node" as const,
          targetId: insert.replaceNodeId,
          containerId: target.layerId,
          message: `Replacement target "${insert.replaceNodeId}" does not exist in Layer "${target.layerId}".`,
        }),
      );
    }
    from = childMatch.from;
    to = childMatch.to;
    indexFrom = childMatch.index;
    indexTo = childMatch.index + 1;
  }

  const fillCheck = validateLayerSlotFillCompatibility({
    target,
    from,
    to,
    sourceNodes,
    capabilities,
  });
  if (fillCheck) return Result.err(fillCheck);

  const schemaCheck = checkParentAcceptsNodes(target.layer, indexFrom, indexTo, sourceNodes);
  if (schemaCheck) return Result.err(schemaCheck);

  return Result.ok(Object.freeze({ from, to }));
}

function resolveSelectionDestination(
  doc: ProseMirrorNode,
  selection: Selection,
  sourceNodes: readonly ProseMirrorNode[],
  capabilities: CopyActivityCapabilities,
  layerAccess: LayerMutationAccess,
): ResultType<ResolvedCopyPlacement, CopyActivityDiagnostic> {
  if (selection.$from.doc !== doc) {
    return Result.err(
      Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "stale-selection" as const,
        message: "Destination selection belongs to a stale document snapshot.",
      }),
    );
  }

  let range: {
    readonly from: number;
    readonly to: number;
    readonly indexFrom: number;
    readonly indexTo: number;
    readonly parent: ProseMirrorNode;
    readonly parentPos: number;
  } | null = null;

  if (isNodeSelection(selection)) {
    if (!EmbeddedNodeIdSchema.safeParse(selection.node.attrs["id"]).success) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-selection" as const,
          detail: "invalid-selection" as const,
          message: "Selected destination node does not carry a valid stable identity.",
        }),
      );
    }
    const mountedBlock = capabilities.blocks.getByNodeType(selection.node.type.name);
    const mountedLayout = capabilities.layouts.getForNode(selection.node);
    if (!mountedBlock && !mountedLayout) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-selection" as const,
          detail: "unavailable-destination" as const,
          message: `Selected destination node "${selection.node.type.name}" is not a mounted copy target.`,
        }),
      );
    }
    const insertPos = selection.to;
    const $insert = doc.resolve(insertPos);
    const parentDepth =
      $insert.parent.isTextblock && $insert.depth > 0 ? $insert.depth - 1 : $insert.depth;
    const index = $insert.index(parentDepth);
    range = {
      from: insertPos,
      to: insertPos,
      indexFrom: index,
      indexTo: index,
      parent: $insert.node(parentDepth),
      parentPos: parentDepth > 0 ? $insert.before(parentDepth) : 0,
    };
  } else if (isTextSelection(selection) && selection.empty) {
    range = resolveSelectionTextCaretRange(selection, sourceNodes);
    if (!range) {
      return Result.err(
        Object.freeze({
          reason: "dangling-target" as const,
          targetKind: "destination-selection" as const,
          detail: "invalid-selection" as const,
          message: "Current text selection cannot host a copied activity.",
        }),
      );
    }
  } else {
    return Result.err(
      Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "invalid-selection" as const,
        message: "Destination requires an empty caret or a selected structural block.",
      }),
    );
  }

  if (!allowsSurfaceRootInsertionAtPosition(doc, range.from, capabilities.surfaces)) {
    return Result.err(
      Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "surface-root-insertion-refused" as const,
        message: "Destination Surface does not allow direct root insertion.",
      }),
    );
  }

  let layerTarget: LayerEditingTarget | null = null;
  if (layerAccess.kind === "implicit-authoring") {
    const boundary = validateImplicitLayerEditRange({
      ...layerAccess.context,
      doc,
      from: range.from,
      to: range.to,
    });
    if (boundary.status === "error") {
      return Result.err(
        translateLayerBoundaryError(boundary.error, firstSourceNodeType(sourceNodes)),
      );
    }
    layerTarget = boundary.value.at(-1) ?? null;
  } else if (layerAccess.kind === "explicit-layer") {
    const targetResult = resolveExplicitLayerEditingTarget({
      doc,
      ...layerAccess.destination,
      layoutDefinitions: capabilities.layouts,
    });
    if (targetResult.status === "error") {
      return Result.err(
        translateLayerBoundaryError(targetResult.error, firstSourceNodeType(sourceNodes)),
      );
    }
    layerTarget = targetResult.value;
  } else {
    layerTarget = resolveLayerTargetAtPosition({
      doc,
      pos: range.parentPos,
      layoutDefinitions: capabilities.layouts,
    });
  }

  if (layerTarget && doc.resolve(range.from).parent === layerTarget.layer) {
    const fillCheck = validateLayerSlotFillCompatibility({
      target: layerTarget,
      from: range.from,
      to: range.to,
      sourceNodes,
      capabilities,
    });
    if (fillCheck) return Result.err(fillCheck);
  } else if (
    !allowsBoundedContainerRootInsertionAtPosition({
      blockDefinitions: capabilities.blocks,
      doc,
      layoutDefinitions: capabilities.layouts,
      pos: range.parentPos,
    })
  ) {
    return Result.err(
      Object.freeze({
        reason: "incompatible-fill" as const,
        rule: "bounded-container-occupied" as const,
        ownerId: null,
        layerId: null,
        contentType: firstSourceNodeType(sourceNodes),
        message: "Destination slot already contains an exclusive fill occupant.",
      }),
    );
  }

  const schemaCheck = checkParentAcceptsNodes(
    range.parent,
    range.indexFrom,
    range.indexTo,
    sourceNodes,
  );
  if (schemaCheck) return Result.err(schemaCheck);

  return Result.ok(Object.freeze({ from: range.from, to: range.to }));
}

function resolveSelectionTextCaretRange(
  selection: Selection,
  sourceNodes: readonly ProseMirrorNode[],
): {
  readonly from: number;
  readonly to: number;
  readonly indexFrom: number;
  readonly indexTo: number;
  readonly parent: ProseMirrorNode;
  readonly parentPos: number;
} | null {
  if (selection.$from.parent.type.name !== "paragraph") return null;

  const { $from } = selection;
  for (let depth = $from.depth - 1; depth >= 0; depth -= 1) {
    const parent = $from.node(depth);
    const directChildDepth = depth + 1;
    const replaceEmptyTextblock =
      directChildDepth === $from.depth && $from.parent.content.size === 0;
    const indexFrom = replaceEmptyTextblock ? $from.index(depth) : $from.indexAfter(depth);
    const indexTo = replaceEmptyTextblock ? indexFrom + 1 : indexFrom;

    const allAccepted = sourceNodes.every((node) =>
      parent.canReplaceWith(indexFrom, indexTo, node.type),
    );
    if (!allAccepted) {
      if (parent.type.name === LAYER_NODE_TYPE) return null;
      continue;
    }

    const from = replaceEmptyTextblock ? $from.before($from.depth) : $from.after(directChildDepth);
    return {
      from,
      to: replaceEmptyTextblock ? $from.after($from.depth) : from,
      indexFrom,
      indexTo,
      parent,
      parentPos: depth > 0 ? $from.before(depth) : 0,
    };
  }

  return null;
}

function validateLayerSlotFillCompatibility(input: {
  readonly target: LayerEditingTarget;
  readonly from: number;
  readonly to: number;
  readonly sourceNodes: readonly ProseMirrorNode[];
  readonly capabilities: DocumentCapabilityLookups;
}): Extract<CopyActivityDiagnostic, { reason: "incompatible-fill" }> | null {
  const { capabilities, from, sourceNodes, target, to } = input;
  const ownerId = target.ownerSlot.logicalOwner.id;
  const layerId = target.layerId;

  if (target.ownerSlot.policy.directGrid === "forbidden") {
    const forbiddenGrid = sourceNodes.find((node) => node.type.name === "grid");
    if (forbiddenGrid) {
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: "grid-not-allowed-in-cell" as const,
        ownerId,
        layerId,
        contentType: forbiddenGrid.type.name,
        message: `Grid blocks cannot be placed directly inside cell slot "${ownerId}".`,
      });
    }
  }

  let remainingChildren = 0;
  let remainingFillOccupant = false;
  let offset = 0;
  target.layer.forEach((child) => {
    const childFrom = target.contentFrom + offset;
    const childTo = childFrom + child.nodeSize;
    offset += child.nodeSize;
    if (from <= childFrom && to >= childTo) return;
    remainingChildren += 1;
    if (isLayerCompositionFillOccupant(child, capabilities.blocks, capabilities.layouts)) {
      remainingFillOccupant = true;
    }
  });

  const copiedFillNode = sourceNodes.find((node) =>
    isLayerCompositionFillOccupant(node, capabilities.blocks, capabilities.layouts),
  );

  if (remainingFillOccupant) {
    return Object.freeze({
      reason: "incompatible-fill" as const,
      rule: "fill-occupant-must-be-exclusive" as const,
      ownerId,
      layerId,
      contentType: firstSourceNodeType(sourceNodes),
      message: `Slot "${ownerId}" already contains an exclusive fill occupant.`,
    });
  }

  if (copiedFillNode && remainingChildren + sourceNodes.length > 1) {
    return Object.freeze({
      reason: "incompatible-fill" as const,
      rule: "fill-occupant-must-be-exclusive" as const,
      ownerId,
      layerId,
      contentType: copiedFillNode.type.name,
      message: `Fill activity "${copiedFillNode.type.name}" must be the sole occupant of slot "${ownerId}".`,
    });
  }

  return null;
}

function checkParentAcceptsNodes(
  parent: ProseMirrorNode,
  indexFrom: number,
  indexTo: number,
  sourceNodes: readonly ProseMirrorNode[],
): Extract<CopyActivityDiagnostic, { reason: "incompatible-slot" }> | null {
  let match = parent.contentMatchAt(indexFrom);
  for (const node of sourceNodes) {
    const next = match.matchType(node.type);
    if (!next) {
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "schema-insertion-refused" as const,
        message: `Slot "${parent.type.name}" cannot contain "${node.type.name}".`,
      });
    }
    match = next;
  }
  const trailing = parent.content.cut(offsetOfChild(parent, indexTo));
  if (!match.matchFragment(trailing)?.validEnd) {
    return Object.freeze({
      reason: "incompatible-slot" as const,
      detail: "schema-insertion-refused" as const,
      message: `Slot "${parent.type.name}" rejected the copied activity nodes.`,
    });
  }
  return null;
}

function offsetOfChild(parent: ProseMirrorNode, childIndex: number): number {
  let offset = 0;
  for (let index = 0; index < childIndex && index < parent.childCount; index += 1) {
    offset += parent.child(index).nodeSize;
  }
  return offset;
}

function translateLayerBoundaryError(
  error: LayerEditingBoundaryError,
  fallbackContentType: string,
): CopyActivityDiagnostic {
  switch (error.reason) {
    case "content-incompatible":
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: error.rule,
        ownerId: error.ownerId,
        layerId: error.layerId,
        contentType: error.contentType,
        message:
          error.rule === "grid-not-allowed-in-cell"
            ? `Grid blocks cannot be placed directly inside slot "${error.ownerId}".`
            : `Fill activity "${error.contentType}" must be the sole occupant of slot "${error.ownerId}".`,
      });
    case "owner-missing":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-slot" as const,
        ownerId: error.requestedOwnerId,
        actualNodeType: null,
        message: `Destination slot "${error.requestedOwnerId}" does not exist.`,
      });
    case "unsupported-owner":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-slot" as const,
        ownerId: error.targetId,
        actualNodeType: error.actualNodeType,
        message: `Destination "${error.targetId}" (${error.actualNodeType}) is not a Layer slot.`,
      });
    case "layer-missing":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-layer" as const,
        ownerId: "",
        layerId: error.requestedLayerId,
        detail: "layer-missing" as const,
        message: `Destination Layer "${error.requestedLayerId}" does not exist.`,
      });
    case "layer-owner-mismatch":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-layer" as const,
        ownerId: error.expectedOwnerId,
        layerId: error.layerId,
        detail: "layer-owner-mismatch" as const,
        message: `Layer "${error.layerId}" belongs to "${error.actualOwnerId}", not "${error.expectedOwnerId}".`,
      });
    case "captured-slot-changed":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-layer" as const,
        ownerId: error.ownerId,
        layerId: error.capturedSlotId,
        detail: "captured-slot-changed" as const,
        message: `Slot "${error.ownerId}" changed from "${error.capturedSlotId}" to "${error.currentSlotId}".`,
      });
    case "inactive-layer-target":
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "inactive-layer-target" as const,
        message: `Layer "${error.targetLayerId}" is inactive; open Layer is "${error.currentOpenLayerId}".`,
      });
    case "protected-layer-structure":
    case "edit-crosses-sibling-alternatives":
    case "explicit-layer-destination-mismatch":
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "protected-layer-structure" as const,
        message: `Cannot insert "${fallbackContentType}" across protected Layer boundaries (${error.reason}).`,
      });
  }
}

export function translateCheckedMutationIssue(issue: CheckedMutationIssue): CopyActivityDiagnostic {
  if (issue.kind === "layer") {
    if (issue.code === "layer_editing_refused") {
      return translateLayerBoundaryError(issue.error, "activity");
    }
    if (
      issue.code === "layer_context_refused" &&
      issue.diagnostic.reason === "layer-content-incompatible" &&
      (issue.diagnostic.rule === "fill-occupant-must-be-exclusive" ||
        issue.diagnostic.rule === "grid-not-allowed-in-cell")
    ) {
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: issue.diagnostic.rule,
        ownerId:
          issue.diagnostic.ownerId &&
          EmbeddedNodeIdSchema.safeParse(issue.diagnostic.ownerId).success
            ? EmbeddedNodeIdSchema.parse(issue.diagnostic.ownerId)
            : null,
        layerId:
          issue.diagnostic.layerId &&
          EmbeddedNodeIdSchema.safeParse(issue.diagnostic.layerId).success
            ? EmbeddedNodeIdSchema.parse(issue.diagnostic.layerId)
            : null,
        contentType: issue.diagnostic.contentType,
        message: issue.message,
      });
    }
    return Object.freeze({
      reason: "incompatible-slot" as const,
      detail: "protected-layer-structure" as const,
      message: issue.message,
    });
  }

  return Object.freeze({
    reason: "incompatible-slot" as const,
    detail: "schema-insertion-refused" as const,
    message: issue.message,
  });
}

function findNodeById(
  doc: ProseMirrorNode,
  id: EmbeddedNodeId,
): { readonly node: ProseMirrorNode; readonly pos: number } | null {
  let found: { readonly node: ProseMirrorNode; readonly pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs["id"] === id) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

function findDirectChildById(
  parent: ProseMirrorNode,
  contentStart: number,
  targetId: EmbeddedNodeId,
): { readonly from: number; readonly to: number; readonly index: number } | null {
  let offset = 0;
  for (let index = 0; index < parent.childCount; index += 1) {
    const child = parent.child(index);
    const from = contentStart + offset;
    const to = from + child.nodeSize;
    offset += child.nodeSize;
    if (child.attrs["id"] === targetId) {
      return { from, to, index };
    }
  }
  return null;
}

function isSingleEmptyParagraph(container: ProseMirrorNode): boolean {
  if (container.childCount !== 1) return false;
  const onlyChild = container.firstChild;
  return onlyChild?.type.name === "paragraph" && onlyChild.content.size === 0;
}

function firstSourceNodeType(nodes: readonly ProseMirrorNode[]): string {
  const first = nodes[0];
  if (!first) throw new Error("Activity copy requires a validated source node.");
  return first.type.name;
}
