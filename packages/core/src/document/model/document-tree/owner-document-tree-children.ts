import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import type {
  DocumentTreeDefinition,
  ExposedDocumentChild,
  DocumentItemActivation,
  DocumentTreeItemDescription,
} from "./definition";
import type { DocumentTreeDefinitionLookup } from "./definition-lookup";
import { createDocumentTreeBuildHelpers } from "./document-tree-build-helpers";
import type {
  DocumentTreeBuildNodeIndex,
  DocumentTreeBuildNodeRecord,
} from "./document-tree-build-node-index";
import type { DocumentTreeSnapshotBuilder } from "./document-tree-snapshot-builder";

export interface DocumentTreeOwnerContext {
  readonly node: ProseMirrorNode;
  readonly id: EmbeddedNodeId;
  readonly nodeType: string;
  readonly definitionId: string;
  readonly absolutePos: number;
  readonly documentTree: DocumentTreeDefinition;
}

export interface ResolvedExposedDocumentChild {
  readonly candidate: ExposedDocumentChild;
  readonly node: ProseMirrorNode;
  readonly id: EmbeddedNodeId;
  readonly relativePos: number;
  readonly absolutePos: number;
  readonly parentNodeType: string;
  readonly authoringAnchorId: EmbeddedNodeId | null;
  readonly activationPath: readonly DocumentItemActivation[];
}

export function evaluateOwnerDescription(
  owner: DocumentTreeOwnerContext,
  definitions: DocumentTreeDefinitionLookup,
  builder: DocumentTreeSnapshotBuilder,
): DocumentTreeItemDescription | null {
  const describe = owner.documentTree.describe;
  if (!describe) return null;
  const helpers = createDocumentTreeBuildHelpers(owner.node, definitions);

  try {
    const description = describe({
      owner: owner.node,
      ownerId: owner.id,
      definitionId: owner.definitionId,
      helpers,
    });
    if (!isValidDescription(description)) {
      addDiagnostic(builder, "invalid-definition-description", owner);
      return null;
    }
    return description;
  } catch {
    addDiagnostic(builder, "definition-callback-failed", owner);
    return null;
  }
}

export function buildOwnerDocumentTreeChildren(
  owner: DocumentTreeOwnerContext,
  definitions: DocumentTreeDefinitionLookup,
  nodeIndex: DocumentTreeBuildNodeIndex,
  builder: DocumentTreeSnapshotBuilder,
): readonly ResolvedExposedDocumentChild[] {
  const projectChildren = owner.documentTree.projectChildren;
  if (!projectChildren) return [];
  const helpers = createDocumentTreeBuildHelpers(owner.node, definitions);

  let candidates: readonly ExposedDocumentChild[];
  try {
    candidates = projectChildren({
      owner: owner.node,
      ownerId: owner.id,
      definitionId: owner.definitionId,
      helpers,
    });
    if (!Array.isArray(candidates)) throw new TypeError("Invalid semantic child candidates.");
  } catch {
    addDiagnostic(builder, "definition-callback-failed", owner);
    return [];
  }

  const ownerRecord = nodeIndex.getByAbsolutePos(owner.absolutePos);
  if (!ownerRecord || ownerRecord.node !== owner.node || ownerRecord.id !== owner.id) {
    addDiagnostic(builder, "invalid-published-candidate", owner);
    return [];
  }

  const seenPositions = new Set<number>();
  const resolved: ResolvedExposedDocumentChild[] = [];
  for (const candidate of candidates) {
    const record = resolveCandidateRecord(candidate, ownerRecord, nodeIndex);
    if (!record?.id) {
      addDiagnostic(builder, "invalid-published-candidate", owner, record ?? null);
      continue;
    }
    if (seenPositions.has(record.from)) {
      addDiagnostic(builder, "duplicate-published-candidate", owner, record);
      continue;
    }
    seenPositions.add(record.from);

    if (nodeIndex.crossesMountedBlockBoundary(ownerRecord, record)) {
      addDiagnostic(builder, "invalid-published-candidate", owner, record);
      continue;
    }

    const authoringAnchorId = validateAuthoringAnchor(candidate, owner);
    if (authoringAnchorId === undefined) {
      addDiagnostic(builder, "invalid-published-candidate", owner, record);
      continue;
    }

    const activationPath = validateActivationPath(
      candidate.activation ?? [],
      record,
      ownerRecord,
      nodeIndex,
      definitions,
    );
    if (!activationPath) {
      addDiagnostic(builder, "invalid-activation-relationship", owner, record);
      continue;
    }

    resolved.push(
      Object.freeze({
        candidate,
        node: record.node,
        id: record.id,
        relativePos: candidate.relativePos,
        absolutePos: record.from,
        parentNodeType: record.parentNodeType,
        authoringAnchorId,
        activationPath,
      }),
    );
  }

  return Object.freeze(resolved.sort((left, right) => left.relativePos - right.relativePos));
}

function validateAuthoringAnchor(
  candidate: ExposedDocumentChild,
  owner: DocumentTreeOwnerContext,
): EmbeddedNodeId | null | undefined {
  if (candidate.authoringAnchorId === undefined) return null;
  if (
    candidate.treeRole !== "exposed-child" ||
    !EmbeddedNodeIdSchema.safeParse(candidate.authoringAnchorId).success ||
    candidate.authoringAnchorId !== owner.id
  ) {
    return undefined;
  }
  return candidate.authoringAnchorId;
}

function resolveCandidateRecord(
  candidate: ExposedDocumentChild,
  owner: DocumentTreeBuildNodeRecord,
  nodeIndex: DocumentTreeBuildNodeIndex,
): DocumentTreeBuildNodeRecord | null {
  if (
    candidate === null ||
    typeof candidate !== "object" ||
    !Number.isSafeInteger(candidate.relativePos) ||
    candidate.relativePos < 0
  ) {
    return null;
  }
  const record = nodeIndex.getByAbsolutePos(owner.from + 1 + candidate.relativePos);
  return record && nodeIndex.isDescendant(owner, record) ? record : null;
}

interface ActivationHopState {
  readonly owner: DocumentTreeBuildNodeRecord;
  readonly child: DocumentTreeBuildNodeRecord;
}

const EMPTY_ACTIVATION_PATH: readonly DocumentItemActivation[] = Object.freeze([]);

function validateActivationPath(
  path: readonly DocumentItemActivation[],
  candidate: DocumentTreeBuildNodeRecord,
  semanticOwner: DocumentTreeBuildNodeRecord,
  nodeIndex: DocumentTreeBuildNodeIndex,
  definitions: DocumentTreeDefinitionLookup,
): readonly DocumentItemActivation[] | null {
  if (!Array.isArray(path)) return null;
  if (path.length === 0) return EMPTY_ACTIVATION_PATH;

  let reachableStates: ActivationHopState[] | null = null;
  let singlePrevious: ActivationHopState | null = null;

  for (const relationship of path) {
    if (!isActivationRelationship(relationship)) return null;

    const ownerRecords = nodeIndex.getAllById(relationship.ownerId);
    const childRecords = nodeIndex.getAllById(relationship.childId);
    if (ownerRecords.length === 0 || childRecords.length === 0) return null;

    if (reachableStates === null && ownerRecords.length === 1 && childRecords.length === 1) {
      const [owner] = ownerRecords;
      const [child] = childRecords;
      if (!owner || !child) throw new Error("The indexed activation owner or child is missing.");
      if (
        !isOwnedOwnerForCandidate(
          owner,
          semanticOwner,
          candidate,
          relationship.ownerKind,
          definitions,
        ) ||
        !isOwnedChildForCandidate(child, semanticOwner, candidate) ||
        !contains(owner, child) ||
        (singlePrevious !== null &&
          !isValidActivationTransition(singlePrevious.owner, singlePrevious.child, owner, child))
      ) {
        return null;
      }
      singlePrevious = { owner, child };
      continue;
    }

    const previousStates: readonly ActivationHopState[] | null =
      reachableStates ?? (singlePrevious ? [singlePrevious] : null);

    const candidateChildren = childRecords.filter((record) =>
      isOwnedChildForCandidate(record, semanticOwner, candidate),
    );
    if (candidateChildren.length === 0) return null;

    const nextStates: ActivationHopState[] = [];
    for (const owner of ownerRecords) {
      if (
        !isOwnedOwnerForCandidate(
          owner,
          semanticOwner,
          candidate,
          relationship.ownerKind,
          definitions,
        )
      ) {
        continue;
      }
      const minChildFrom = resolveMinChildFrom(owner, previousStates);
      if (minChildFrom === null) continue;

      // Records in nodeIndex.getAllById are ordered by strictly increasing `from`.
      // For a fixed owner, the outermost valid child strictly dominates deeper matches
      // for every subsequent transition.
      const matchedChild = candidateChildren.find(
        (child) => child.from > minChildFrom && contains(owner, child),
      );
      if (matchedChild) {
        nextStates.push({ owner, child: matchedChild });
      }
    }

    if (nextStates.length === 0) return null;
    if (nextStates.length === 1) {
      reachableStates = null;
      const [nextState] = nextStates;
      if (!nextState) throw new Error("The resolved activation hop is missing.");
      singlePrevious = nextState;
    } else {
      reachableStates = nextStates;
      singlePrevious = null;
    }
  }

  return Object.freeze(path.map((relationship) => Object.freeze({ ...relationship })));
}

function isOwnedOwnerForCandidate(
  record: DocumentTreeBuildNodeRecord,
  semanticOwner: DocumentTreeBuildNodeRecord,
  candidate: DocumentTreeBuildNodeRecord,
  ownerKind: DocumentItemActivation["ownerKind"],
  definitions: DocumentTreeDefinitionLookup,
): boolean {
  return (
    (record === semanticOwner || contains(semanticOwner, record)) &&
    contains(record, candidate) &&
    ownerMatchesKind(record.node, ownerKind, definitions)
  );
}

function isOwnedChildForCandidate(
  record: DocumentTreeBuildNodeRecord,
  semanticOwner: DocumentTreeBuildNodeRecord,
  candidate: DocumentTreeBuildNodeRecord,
): boolean {
  return contains(semanticOwner, record) && (record === candidate || contains(record, candidate));
}

function isValidActivationTransition(
  previousOwner: DocumentTreeBuildNodeRecord,
  previousChild: DocumentTreeBuildNodeRecord,
  owner: DocumentTreeBuildNodeRecord,
  child: DocumentTreeBuildNodeRecord,
): boolean {
  return (
    previousChild === owner ||
    contains(previousChild, owner) ||
    (previousOwner === owner && contains(previousChild, child))
  );
}

function resolveMinChildFrom(
  owner: DocumentTreeBuildNodeRecord,
  previousStates: readonly ActivationHopState[] | null,
): number | null {
  if (previousStates === null) return owner.from;
  let minChildFrom: number | null = null;
  for (const previous of previousStates) {
    if (previous.child === owner || contains(previous.child, owner)) {
      return owner.from;
    }
    if (previous.owner === owner) {
      if (minChildFrom === null || previous.child.from < minChildFrom) {
        minChildFrom = previous.child.from;
      }
    }
  }
  return minChildFrom;
}

function isActivationRelationship(value: unknown): value is DocumentItemActivation {
  if (!value || typeof value !== "object") return false;
  const relationship = value as Partial<DocumentItemActivation>;
  return (
    EmbeddedNodeIdSchema.safeParse(relationship.ownerId).success &&
    EmbeddedNodeIdSchema.safeParse(relationship.childId).success &&
    (relationship.ownerKind === "surface" ||
      relationship.ownerKind === "layout" ||
      relationship.ownerKind === "region" ||
      relationship.ownerKind === "cell" ||
      relationship.ownerKind === "section" ||
      relationship.ownerKind === "block")
  );
}

function ownerMatchesKind(
  node: ProseMirrorNode,
  ownerKind: DocumentItemActivation["ownerKind"],
  definitions: DocumentTreeDefinitionLookup,
): boolean {
  if (ownerKind === "surface") return node.type.name === "surface";
  if (ownerKind === "layout") return node.type.name === "layout";
  if (ownerKind === "region") return node.type.name === "region";
  if (ownerKind === "cell") return node.type.name === "cell";
  if (ownerKind === "section") return node.type.name === "section";
  return definitions.blocks.get(node.type.name) !== undefined;
}

function contains(owner: DocumentTreeBuildNodeRecord, child: DocumentTreeBuildNodeRecord): boolean {
  return owner.from < child.from && owner.to >= child.to;
}

function isValidDescription(value: unknown): value is DocumentTreeItemDescription {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const description = value as DocumentTreeItemDescription;
  return (
    (description.label === undefined || typeof description.label === "string") &&
    (description.summary === undefined || typeof description.summary === "string")
  );
}

function addDiagnostic(
  builder: DocumentTreeSnapshotBuilder,
  code:
    | "definition-callback-failed"
    | "invalid-definition-description"
    | "invalid-published-candidate"
    | "duplicate-published-candidate"
    | "invalid-activation-relationship",
  owner: DocumentTreeOwnerContext,
  candidate: DocumentTreeBuildNodeRecord | null = null,
): void {
  builder.addDiagnostic({
    code,
    ownerId: owner.id,
    candidateId: candidate?.id ?? null,
    ownerNodeType: owner.nodeType,
    candidateNodeType: candidate?.node.type.name ?? null,
  });
}
