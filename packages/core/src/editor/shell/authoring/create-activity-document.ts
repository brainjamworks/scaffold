import { serializeDocumentNode } from "@/document/model/commands/serialize-document-node";
import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { Result, type Result as ResultType } from "better-result";

import {
  getCourseDocumentAuthoringEnvironmentState,
  type CourseDocumentAuthoringEnvironment,
} from "@/composition/authoring/create-authoring-composition";
import {
  insertNodeChecked,
  type CheckedMutationIssue,
} from "@/document/model/commands/checked-transactions";
import { getCourseDocumentDefaultsForMode } from "@/document/model/course-document-defaults";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import type { LayerMutationAccess } from "@/document/model/layers/layer-editing-policy";
import {
  createLayerOwnerSlotIndex,
  resolveLayerOwnerSlot,
} from "@/document/model/layers/layer-owner-slot";
import {
  CELL_NODE_TYPE,
  LAYER_NODE_TYPE,
  REGION_NODE_TYPE,
  SECTION_NODE_TYPE,
} from "@/document/model/nodes/structural-node-types";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import {
  createCatalogNodeChecked,
  replaceRangeWithCatalogNodeChecked,
} from "@/editor/insertion/checked-insertion";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import {
  CourseDocumentAttrsSchema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
} from "@/schemas/course-document";

export type CreateActivityDocumentFailure =
  | {
      readonly reason: "activity-surface-unavailable";
      readonly surfaceVariant: typeof PAGE_ACTIVITY_SURFACE_VARIANT;
    }
  | {
      readonly reason: "activity-blocks-unavailable";
      readonly missingActionIds: readonly string[];
    }
  | {
      readonly reason: "activity-insertion-failed";
      readonly actionId: string;
      readonly issue: CheckedMutationIssue;
    };

export interface CreateActivityDocumentContentInput {
  readonly authoringEnvironment: CourseDocumentAuthoringEnvironment;
  readonly blockActionIds: readonly [string, ...string[]];
  readonly surfaceId?: string;
}

export function validateActivityDocumentSupport(
  authoringEnvironment: CourseDocumentAuthoringEnvironment,
  blockActionIds: readonly [string, ...string[]],
): ResultType<
  void,
  Extract<
    CreateActivityDocumentFailure,
    { reason: "activity-surface-unavailable" | "activity-blocks-unavailable" }
  >
> {
  const state = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
  const surfaceDefinition = state.capabilities.surfaces.get(PAGE_ACTIVITY_SURFACE_VARIANT);
  if (!surfaceDefinition || !surfaceDefinition.modes.includes("page")) {
    return Result.err(
      Object.freeze({
        reason: "activity-surface-unavailable" as const,
        surfaceVariant: PAGE_ACTIVITY_SURFACE_VARIANT,
      }),
    );
  }

  const catalog = state.composition.catalogues.inDocument;
  const missingActionIds = blockActionIds.filter((actionId) => !catalog.getById(actionId));
  if (missingActionIds.length > 0) {
    return Result.err(
      Object.freeze({
        reason: "activity-blocks-unavailable" as const,
        missingActionIds: Object.freeze([...new Set(missingActionIds)]),
      }),
    );
  }

  return Result.ok(undefined);
}

/**
 * Creates one fluid `page-activity` Surface document and inserts the requested
 * ordered block group through the mounted in-document catalogue and checked
 * insertion primitives.
 */
export function createActivityDocumentContent(
  input: CreateActivityDocumentContentInput,
): ResultType<JSONContent, CreateActivityDocumentFailure> {
  const support = validateActivityDocumentSupport(input.authoringEnvironment, input.blockActionIds);
  if (support.isErr()) return Result.err(support.error);

  const state = getCourseDocumentAuthoringEnvironmentState(input.authoringEnvironment);
  const surfaceDefinition = state.capabilities.surfaces.get(PAGE_ACTIVITY_SURFACE_VARIANT);
  if (!surfaceDefinition) {
    throw new Error(`Validated surface variant "${PAGE_ACTIVITY_SURFACE_VARIANT}" disappeared.`);
  }

  const defaults = getCourseDocumentDefaultsForMode("page");
  const surfaceId =
    input.surfaceId === undefined
      ? createEmbeddedNodeId()
      : EmbeddedNodeIdSchema.parse(input.surfaceId);
  const attrs = CourseDocumentAttrsSchema.parse({
    schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
    mode: "page",
    surfaceSize: "fluid",
    overflowMode: "grow",
    theme: defaults.theme,
  });

  const surfaceJson = surfaceDefinition.createSurface({ surfaceId });
  assignMissingNodeIds(surfaceJson);

  const courseDocumentId = createEmbeddedNodeId();
  const baseContent: JSONContent = {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: courseDocumentId, ...attrs },
        content: [surfaceJson],
      },
    ],
  };

  const baseDoc = state.schema.nodeFromJSON(baseContent);
  baseDoc.check();

  const tr = new Transform(baseDoc);
  const catalog = state.composition.catalogues.inDocument;
  const blockDefinitions = state.composition.capabilities.blocks.registry;
  const layoutDefinitions = state.composition.capabilities.layouts.registry;

  const surfacePos = 1;
  const initialSurface = tr.doc.child(0).child(0);
  const surfaceContentStart = surfacePos + 1;
  const surfaceContentEnd = surfaceContentStart + initialSurface.content.size;

  const [firstActionId, ...remainingActionIds] = input.blockActionIds;
  const firstResult = replaceRangeWithCatalogNodeChecked({
    catalog,
    tr,
    schema: state.schema,
    actionId: firstActionId,
    from: surfaceContentStart,
    to: surfaceContentEnd,
    layerAccess: resolveLayerAccessForDoc(tr.doc, blockDefinitions, layoutDefinitions),
  });
  if (!firstResult.ok) {
    return Result.err(
      Object.freeze({
        reason: "activity-insertion-failed" as const,
        actionId: firstActionId,
        issue: firstResult.issue,
      }),
    );
  }

  for (const actionId of remainingActionIds) {
    const nodeResult = createCatalogNodeChecked({
      catalog,
      schema: state.schema,
      actionId,
    });
    if (!nodeResult.ok) {
      return Result.err(
        Object.freeze({
          reason: "activity-insertion-failed" as const,
          actionId,
          issue: nodeResult.issue,
        }),
      );
    }

    const currentSurface = tr.doc.child(0).child(0);
    const insertPos = surfacePos + 1 + currentSurface.content.size;
    const insertResult = insertNodeChecked({
      tr,
      pos: insertPos,
      node: nodeResult.node,
      layerAccess: resolveLayerAccessForDoc(tr.doc, blockDefinitions, layoutDefinitions),
    });
    if (!insertResult.ok) {
      return Result.err(
        Object.freeze({
          reason: "activity-insertion-failed" as const,
          actionId,
          issue: insertResult.issue,
        }),
      );
    }
  }

  const createdContent = serializeDocumentNode(tr.doc);
  const createdCourseDocument = createdContent.content?.[0];
  if (createdCourseDocument?.type === "courseDocument") {
    createdCourseDocument.attrs = { id: courseDocumentId, ...attrs };
  }
  assignMissingNodeIds(createdContent);
  return Result.ok(createdContent);
}

function resolveLayerAccessForDoc(
  doc: ProseMirrorNode,
  blockDefinitions: BlockDefinitionLookup,
  layoutDefinitions: LayoutRegistry,
): LayerMutationAccess {
  if (!documentContainsLayer(doc)) {
    return {
      kind: "layer-capable-document",
      blockDefinitions,
      layoutDefinitions,
    };
  }

  const index = createLayerOwnerSlotIndex(doc);
  const openLayerByOwnerId = new Map<EmbeddedNodeId, EmbeddedNodeId>();
  for (const [ownerId, entry] of index.nodeById) {
    const typeName = entry.node.type.name;
    if (
      typeName !== REGION_NODE_TYPE &&
      typeName !== CELL_NODE_TYPE &&
      typeName !== SECTION_NODE_TYPE
    ) {
      continue;
    }
    const resolved = resolveLayerOwnerSlot({
      doc,
      ownerId,
      layoutDefinitions,
      index,
    });
    if (resolved.status === "ready" && resolved.value.orderedLayerIds[0]) {
      openLayerByOwnerId.set(ownerId, resolved.value.orderedLayerIds[0]);
    }
  }

  return {
    kind: "implicit-authoring",
    context: {
      blockDefinitions,
      layoutDefinitions,
      openLayerByOwnerId,
    },
  };
}

function documentContainsLayer(doc: ProseMirrorNode): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.type.name !== LAYER_NODE_TYPE) return true;
    found = true;
    return false;
  });
  return found;
}

function assignMissingNodeIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) throw new Error("Expected an Activity node on the stack.");
    if (node.type !== "doc" && node.type !== "text") {
      const existingId = node.attrs?.["id"];
      if (!EmbeddedNodeIdSchema.safeParse(existingId).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}
