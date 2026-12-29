import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transform } from "@tiptap/pm/transform";
import { Result, type Result as ResultType } from "better-result";
import { assertParsedMountedNodeIdentity } from "@/document/model/establishment/mounted-node-identity";
import { cloneJsonWithIdentityMap } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { validateLayerContext } from "@/document/model/layers/layer-validation";
import { replaceRangeWithNodesChecked } from "./checked-transactions";
import type {
  CopyActivityDestination,
  CopyActivityDiagnostic,
  CopyActivityIntoSlotInput,
  CopyActivitySource,
  CopyActivitySuccess,
} from "./activity-copy-types";
import { validateCopyActivityAssets } from "./activity-copy-media";
import {
  resolveAndValidateActivitySource,
  validateActivityInternalReferences,
} from "./activity-copy-source";
import {
  resolveCopyActivityDestination,
  translateCheckedMutationIssue,
} from "./activity-copy-destination";

export type * from "./activity-copy-types";
export { collectManagedMediaReferences, validateCopyActivityAssets } from "./activity-copy-media";

export interface PreflightedCopyActivity {
  readonly doc: ProseMirrorNode;
  readonly sourceJsonNodes: readonly JSONContent[];
  readonly sourceParsedNodes: readonly ProseMirrorNode[];
  readonly placement: Readonly<{ from: number; to: number }>;
  readonly managedMediaIds: readonly string[];
}

export interface PreflightCopyActivityInput {
  readonly doc: ProseMirrorNode;
  readonly source: CopyActivitySource;
  readonly destination: CopyActivityDestination;
  readonly capabilities: CopyActivityIntoSlotInput["capabilities"];
  readonly layerAccess: CopyActivityIntoSlotInput["layerAccess"];
  readonly assets?: CopyActivityIntoSlotInput["assets"];
}

export interface CommitPreflightedCopyActivityInput<TTransform extends Transform> {
  readonly tr: TTransform;
  readonly preflight: PreflightedCopyActivity;
  readonly capabilities: CopyActivityIntoSlotInput<TTransform>["capabilities"];
  readonly identityRewrites: CopyActivityIntoSlotInput<TTransform>["identityRewrites"];
  readonly layerAccess: CopyActivityIntoSlotInput<TTransform>["layerAccess"];
  readonly createId?: CopyActivityIntoSlotInput<TTransform>["createId"];
  readonly createDataId?: CopyActivityIntoSlotInput<TTransform>["createDataId"];
}

/**
 * Validates the source activity, internal assessment references, managed media
 * assets, and destination slot placement without cloning, running identity
 * rewrites, or mutating any transaction.
 */
export function preflightCopyActivityIntoSlot(
  input: PreflightCopyActivityInput,
): ResultType<PreflightedCopyActivity, CopyActivityDiagnostic> {
  const { capabilities, doc, layerAccess } = input;
  const schema = doc.type.schema;

  // 1. Establish and validate the local activity source without touching any transaction.
  const resolvedSource = resolveAndValidateActivitySource({
    source: input.source,
    schema,
    capabilities,
  });
  if (resolvedSource.isErr()) return Result.err(resolvedSource.error);

  const { sourceJsonNodes, sourceParsedNodes } = resolvedSource.value;

  // 2. Validate internal assessment references before any cloning or mutation.
  const referenceCheck = validateActivityInternalReferences(sourceJsonNodes, capabilities);
  if (referenceCheck.isErr()) return Result.err(referenceCheck.error);

  // 3. Validate managed media asset availability before any mutation.
  const assetCheck = validateCopyActivityAssets(sourceJsonNodes, input.assets);
  if (assetCheck.isErr()) return Result.err(assetCheck.error);

  // 4. Resolve and validate the destination slot before cloning or mutating.
  const resolvedDestination = resolveCopyActivityDestination({
    doc,
    destination: input.destination,
    sourceNodes: sourceParsedNodes,
    capabilities,
    layerAccess,
  });
  if (resolvedDestination.isErr()) return Result.err(resolvedDestination.error);

  return Result.ok(
    Object.freeze({
      doc,
      sourceJsonNodes,
      sourceParsedNodes,
      placement: resolvedDestination.value,
      managedMediaIds: assetCheck.value,
    }),
  );
}

/**
 * Remaps all IDs and internal references once via `cloneJsonWithIdentityMap`
 * and applies a preflighted activity copy in one atomic checked step.
 */
export function commitPreflightedCopyActivity<TTransform extends Transform>(
  input: CommitPreflightedCopyActivityInput<TTransform>,
): ResultType<CopyActivitySuccess<TTransform>, CopyActivityDiagnostic> {
  const { capabilities, identityRewrites, layerAccess, preflight, tr } = input;
  if (tr.doc !== preflight.doc) {
    return Result.err(
      Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "stale-selection" as const,
        message: "Preflighted destination belongs to a stale document snapshot.",
      }),
    );
  }
  const { managedMediaIds, placement, sourceJsonNodes } = preflight;
  const schema = tr.doc.type.schema;

  // 5. Remap all IDs and internal references in one coherent clone pass.
  const reservedIds = collectExistingDocumentIds(tr.doc);
  for (const sourceNode of sourceJsonNodes) {
    collectJsonNodeIds(sourceNode, reservedIds);
  }

  const baseCreateId = input.createId ?? createEmbeddedNodeId;
  const createFreshUniqueId = (): EmbeddedNodeId => {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const candidate = EmbeddedNodeIdSchema.parse(baseCreateId());
      if (!reservedIds.has(candidate)) {
        reservedIds.add(candidate);
        return candidate;
      }
    }
    throw new Error("Could not allocate a unique embedded node ID for copied activity.");
  };

  // Programming defects inside registered identity rewrites must remain observable.
  const { content: clonedJsonNodes, nodeIdChanges: nodeIdMap } = cloneJsonWithIdentityMap(
    [...sourceJsonNodes],
    {
      identityRewrites,
      createId: createFreshUniqueId,
      ...(input.createDataId ? { createDataId: input.createDataId } : {}),
    },
  );

  // Re-validate cloned nodes against schema, identity, layers, and assessment contracts.
  const remappedParsedNodes: ProseMirrorNode[] = [];
  for (const clonedNode of clonedJsonNodes) {
    // The source was already validated. A rewrite producing invalid structure is a defect.
    const parsed = schema.nodeFromJSON(clonedNode);
    parsed.check();
    const identityIssues = assertParsedMountedNodeIdentity(parsed);
    if (identityIssues.length > 0) {
      throw new Error("Activity rewrite produced invalid node identities.", {
        cause: identityIssues,
      });
    }
    const layerDiagnostics = validateLayerContext({
      document: parsed,
      blockDefinitions: capabilities.blocks,
      layoutDefinitions: capabilities.layouts,
    });
    if (layerDiagnostics.length > 0) {
      throw new Error("Activity rewrite violated Layer placement.", { cause: layerDiagnostics });
    }
    remappedParsedNodes.push(parsed);
  }

  const remappedReferenceCheck = validateActivityInternalReferences(clonedJsonNodes, capabilities);
  if (remappedReferenceCheck.isErr())
    throw new Error("Activity rewrite left invalid assessment references.", {
      cause: remappedReferenceCheck.error,
    });

  // 6. Apply all copied nodes atomically in one single checked step.
  const mutation = replaceRangeWithNodesChecked({
    tr,
    from: placement.from,
    to: placement.to,
    nodes: remappedParsedNodes,
    layerAccess,
  });
  if (!mutation.ok) {
    return Result.err(translateCheckedMutationIssue(mutation.issue));
  }

  const insertedIds = remappedParsedNodes.map((node) =>
    EmbeddedNodeIdSchema.parse(node.attrs["id"]),
  );

  return Result.ok(
    Object.freeze({
      tr: mutation.tr,
      insertedNodes: Object.freeze(remappedParsedNodes),
      insertedIds: Object.freeze(insertedIds),
      nodeIdMap,
      range: Object.freeze({ from: placement.from, to: placement.to }),
      managedMediaIds,
    }),
  );
}

/**
 * Copies a local activity (from an established `page-activity` document,
 * `page-activity` Surface, or selected activity node(s)) into a compatible Flow
 * or Slide slot in one atomic transaction.
 *
 * All IDs and internal references are remapped coherently via
 * `cloneJsonWithIdentityMap`. Incompatible fill, missing asset, and dangling
 * target failures return separate typed diagnostics without mutating `tr`.
 */
export function copyActivityIntoSlotChecked<TTransform extends Transform>(
  input: CopyActivityIntoSlotInput<TTransform>,
): ResultType<CopyActivitySuccess<TTransform>, CopyActivityDiagnostic> {
  const preflight = preflightCopyActivityIntoSlot({
    doc: input.tr.doc,
    source: input.source,
    destination: input.destination,
    capabilities: input.capabilities,
    layerAccess: input.layerAccess,
    ...(input.assets ? { assets: input.assets } : {}),
  });
  if (preflight.isErr()) return Result.err(preflight.error);

  return commitPreflightedCopyActivity({
    tr: input.tr,
    preflight: preflight.value,
    capabilities: input.capabilities,
    identityRewrites: input.identityRewrites,
    layerAccess: input.layerAccess,
    ...(input.createId ? { createId: input.createId } : {}),
    ...(input.createDataId ? { createDataId: input.createDataId } : {}),
  });
}

function collectExistingDocumentIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    const id = node.attrs["id"];
    if (typeof id === "string" && id.length > 0) ids.add(id);
    return true;
  });
  return ids;
}

function collectJsonNodeIds(node: JSONContent, ids: Set<string>): void {
  const id = node.attrs?.["id"];
  if (typeof id === "string" && id.length > 0) ids.add(id);
  for (const child of node.content ?? []) collectJsonNodeIds(child, ids);
}
