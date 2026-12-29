import { requireFixture, requireFixtureRecord } from "./test-fixtures";
import { serializeDocumentNode } from "./serialize-document-node";
import {
  EmbeddedNodeIdSchema,
  McqPrivateAssessmentSchema,
  type EmbeddedNodeId,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  createLayerOwnerSlotIndex,
  resolveLayerOwnerSlot,
} from "@/document/model/layers/layer-owner-slot";
import type { LayerMutationAccess } from "@/document/model/layers/layer-editing-policy";
import {
  CELL_NODE_TYPE,
  LAYER_NODE_TYPE,
  REGION_NODE_TYPE,
  SECTION_NODE_TYPE,
} from "@/document/model/nodes/structural-node-types";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import type { ContentIdentityRewriteLookup } from "@/document/model/identity/clone-with-new-ids";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { createScaffoldDocumentContent } from "@/format/artifact";

import {
  collectManagedMediaReferences,
  commitPreflightedCopyActivity,
  copyActivityIntoSlotChecked,
  preflightCopyActivityIntoSlot,
  type CopyActivityDiagnostic,
} from "./copy-activity";

const application = createScaffoldApplication();
const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
  composition: application.authoring,
});
const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
const fullCapabilities = {
  blocks: envState.composition.capabilities.blocks.registry,
  layouts: envState.composition.capabilities.layouts.registry,
  surfaces: envState.composition.capabilities.surfaces.registry,
};

function richFeedback(text: string) {
  return {
    kind: "rich-text" as const,
    document: {
      type: "doc" as const,
      content: [{ type: "paragraph" as const, content: [{ type: "text" as const, text }] }],
    },
  };
}

function createRichActivityDocument(options?: {
  blockActionIds?: readonly [string, ...string[]];
  managedMediaId?: string;
  includeFeedback?: boolean;
}) {
  const created = createActivityDocumentContent({
    authoringEnvironment,
    blockActionIds: options?.blockActionIds ?? ["flashcard", "mcq"],
  });
  if (created.isErr()) {
    throw new Error(`Failed to create activity fixture: ${created.error.reason}`);
  }

  const doc = structuredClone(created.value);
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface || !surface.content) throw new Error("Missing page-activity surface.");

  if (options?.includeFeedback !== false) {
    const mcq = surface.content.find((child) => child.type === "mcq");
    if (mcq) {
      const choices =
        mcq.content?.find((child) => child.type === "assessment_choices_group")?.content ?? [];
      const firstChoiceId = String(choices[0]?.attrs?.["id"] ?? "");
      const secondChoiceId = String(choices[1]?.attrs?.["id"] ?? "");
      mcq.attrs = {
        ...mcq.attrs,
        assessment: McqPrivateAssessmentSchema.parse({
          correctOptionId: firstChoiceId,
          feedbackByOptionId: {
            [firstChoiceId]: richFeedback("Correct choice explanation."),
            [secondChoiceId]: richFeedback("Distractor explanation."),
          },
          summaryFeedback: richFeedback("Overall authored summary."),
        }),
      };
    }
  }

  if (options?.managedMediaId !== undefined) {
    surface.content.push({
      type: "image_block",
      attrs: {
        id: createEmbeddedNodeId(),
        data: {
          mode: "managed",
          mediaId: options.managedMediaId,
          alt: "Activity diagram",
        },
      },
    });
  }

  return doc;
}

function createFlowDoc(surfaceId: EmbeddedNodeId, blocks?: JSONContent[]) {
  const json = createScaffoldDocumentContent({ mode: "page", surfaceId });
  const surface = json.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Missing Flow surface.");
  if (blocks) surface.content = blocks;
  assignMissingIds(json);
  const doc = envState.schema.nodeFromJSON(json);
  doc.check();
  return doc;
}

function createSlideTwoColumnsDoc(surfaceId: EmbeddedNodeId) {
  const slideDef = envState.capabilities.surfaces.get("slide-two-columns");
  if (!slideDef) throw new Error("Missing slide-two-columns definition.");
  const base = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Section 1",
  });
  const courseDoc = base.content?.[0];
  if (!courseDoc || !courseDoc.content) throw new Error("Missing courseDocument.");
  courseDoc.content[1] = slideDef.createSurface({ surfaceId });
  assignMissingIds(base);
  const doc = envState.schema.nodeFromJSON(base);
  doc.check();
  return doc;
}

function layerAccessForDoc(
  doc: ReturnType<typeof envState.schema.nodeFromJSON>,
): LayerMutationAccess {
  let hasLayer = false;
  doc.descendants((node) => {
    if (node.type.name === LAYER_NODE_TYPE) {
      hasLayer = true;
      return false;
    }
    return true;
  });
  if (!hasLayer) {
    return {
      kind: "layer-capable-document",
      blockDefinitions: fullCapabilities.blocks,
      layoutDefinitions: fullCapabilities.layouts,
    };
  }
  const index = createLayerOwnerSlotIndex(doc);
  const openLayerByOwnerId = new Map<EmbeddedNodeId, EmbeddedNodeId>();
  for (const [ownerId, entry] of index.nodeById) {
    if (
      entry.node.type.name !== REGION_NODE_TYPE &&
      entry.node.type.name !== CELL_NODE_TYPE &&
      entry.node.type.name !== SECTION_NODE_TYPE
    ) {
      continue;
    }
    const slot = resolveLayerOwnerSlot({
      doc,
      ownerId,
      layoutDefinitions: fullCapabilities.layouts,
      index,
    });
    if (slot.status === "ready" && slot.value.orderedLayerIds[0]) {
      openLayerByOwnerId.set(ownerId, slot.value.orderedLayerIds[0]);
    }
  }
  return {
    kind: "implicit-authoring",
    context: {
      blockDefinitions: fullCapabilities.blocks,
      layoutDefinitions: fullCapabilities.layouts,
      openLayerByOwnerId,
    },
  };
}

function findRegionIds(doc: ReturnType<typeof envState.schema.nodeFromJSON>): EmbeddedNodeId[] {
  const ids: EmbeddedNodeId[] = [];
  doc.descendants((node) => {
    if (node.type.name === REGION_NODE_TYPE) {
      ids.push(EmbeddedNodeIdSchema.parse(node.attrs["id"]));
    }
    return true;
  });
  return ids;
}

function collectAllNodeIds(json: JSONContent): string[] {
  const ids: string[] = [];
  const visit = (node: JSONContent) => {
    if (typeof node.attrs?.["id"] === "string") ids.push(node.attrs["id"]);
    for (const child of node.content ?? []) visit(child);
  };
  visit(json);
  return ids;
}

function assignMissingIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requireFixture(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

describe("copyActivityIntoSlotChecked", () => {
  it("establishes a page-activity document and copies Flashcards, MCQ, and managed media into Flow in one transaction with remapped IDs and preserved authored feedback", () => {
    const activityDoc = createRichActivityDocument({
      blockActionIds: ["flashcard", "mcq"],
      managedMediaId: "media-diagram-1",
    });
    const sourceSurface = requireFixture(
      requireFixture(requireFixture(requireFixture(activityDoc.content)[0]).content)[0],
    );
    const sourceIds = new Set(collectAllNodeIds(sourceSurface));
    const sourceMcq = requireFixture(
      requireFixture(sourceSurface.content).find((node) => node.type === "mcq"),
    );
    const sourceCorrectOptionId = McqPrivateAssessmentSchema.parse(
      sourceMcq.attrs?.["assessment"],
    ).correctOptionId;

    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowsurf0001");
    const destinationDoc = createFlowDoc(flowSurfaceId);
    const tr = new Transform(destinationDoc);

    const result = copyActivityIntoSlotChecked({
      tr,
      source: {
        kind: "activity-document",
        document: activityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(destinationDoc),
      assets: { availableMediaIds: new Set(["media-diagram-1"]) },
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) throw new Error(result.error.message);

    // Single atomic transaction step.
    expect(tr.steps).toHaveLength(1);
    expect(result.value.insertedNodes.map((node) => node.type.name)).toEqual([
      "flashcard",
      "mcq",
      "image_block",
    ]);
    expect(result.value.managedMediaIds).toEqual(["media-diagram-1"]);

    // Every copied ID is fresh and disjoint from source.
    const copiedSurfaceJson = serializeDocumentNode(tr.doc.child(0).child(0));
    const copiedBlockIds = requireFixture(copiedSurfaceJson.content).flatMap((child) =>
      collectAllNodeIds(child),
    );
    expect(new Set(copiedBlockIds).size).toBe(copiedBlockIds.length);
    for (const copiedId of copiedBlockIds) {
      expect(sourceIds.has(copiedId)).toBe(false);
    }

    // Internal MCQ references were remapped and authored feedback preserved without learner responses.
    const copiedMcq = requireFixture(
      requireFixture(copiedSurfaceJson.content).find((node) => node.type === "mcq"),
    );
    const copiedChoices =
      copiedMcq.content?.find((node) => node.type === "assessment_choices_group")?.content ?? [];
    const copiedFirstChoiceId = String(copiedChoices[0]?.attrs?.["id"]);
    const copiedSecondChoiceId = String(copiedChoices[1]?.attrs?.["id"]);
    const copiedAssessment = requireFixtureRecord(copiedMcq.attrs?.["assessment"]);
    expect(result.value.nodeIdMap.get(EmbeddedNodeIdSchema.parse(sourceCorrectOptionId))).toBe(
      copiedFirstChoiceId,
    );
    expect(result.value.nodeIdMap).not.toHaveProperty("set");
    expect(copiedAssessment["correctOptionId"]).toBe(copiedFirstChoiceId);
    expect(copiedAssessment["correctOptionId"]).not.toBe(sourceCorrectOptionId);
    expect(copiedAssessment["feedbackByOptionId"]).toEqual({
      [copiedFirstChoiceId]: richFeedback("Correct choice explanation."),
      [copiedSecondChoiceId]: richFeedback("Distractor explanation."),
    });
    expect(copiedAssessment["summaryFeedback"]).toEqual(richFeedback("Overall authored summary."));
    expect(Object.keys(copiedMcq.attrs ?? {})).not.toContain("response");
  });

  it("copies single Flashcards and MCQ activities into compatible Slide region slots in one transaction each", () => {
    const flashcardDoc = createRichActivityDocument({
      blockActionIds: ["flashcard"],
      includeFeedback: false,
    });
    const mcqDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });

    const slideSurfaceId = EmbeddedNodeIdSchema.parse("slidsurf0001");
    const slideDoc = createSlideTwoColumnsDoc(slideSurfaceId);
    const [primaryRegionId, secondaryRegionId] = findRegionIds(slideDoc);
    if (!primaryRegionId || !secondaryRegionId) throw new Error("Missing slide regions.");

    const tr1 = new Transform(slideDoc);
    const first = copyActivityIntoSlotChecked({
      tr: tr1,
      source: {
        kind: "activity-document",
        document: flashcardDoc,
      },
      destination: { kind: "layer-slot", ownerId: primaryRegionId },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(slideDoc),
    });
    expect(first.isOk()).toBe(true);
    if (first.isErr()) throw new Error(first.error.message);
    expect(tr1.steps).toHaveLength(1);
    expect(first.value.insertedNodes.map((n) => n.type.name)).toEqual(["flashcard"]);

    const tr2 = new Transform(tr1.doc);
    const second = copyActivityIntoSlotChecked({
      tr: tr2,
      source: {
        kind: "activity-document",
        document: mcqDoc,
      },
      destination: { kind: "layer-slot", ownerId: secondaryRegionId },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(tr1.doc),
    });
    expect(second.isOk()).toBe(true);
    if (second.isErr()) throw new Error(second.error.message);
    expect(tr2.steps).toHaveLength(1);
    expect(second.value.insertedNodes.map((n) => n.type.name)).toEqual(["mcq"]);
  });

  it("allocates distinct IDs when copying the same duplicate activity source twice and across documents", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["flashcard", "mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowdup00001");
    const initialDoc = createFlowDoc(flowSurfaceId);

    const tr1 = new Transform(initialDoc);
    const copy1 = copyActivityIntoSlotChecked({
      tr: tr1,
      source: {
        kind: "activity-document",
        document: activityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    if (copy1.isErr()) throw new Error(copy1.error.message);

    const tr2 = new Transform(tr1.doc);
    const copy2 = copyActivityIntoSlotChecked({
      tr: tr2,
      source: {
        kind: "activity-document",
        document: activityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(tr1.doc),
    });
    if (copy2.isErr()) throw new Error(copy2.error.message);

    const ids1 = copy1.value.insertedNodes.flatMap((node) => collectAllNodeIds(node.toJSON()));
    const ids2 = copy2.value.insertedNodes.flatMap((node) => collectAllNodeIds(node.toJSON()));
    expect(new Set([...ids1, ...ids2]).size).toBe(ids1.length + ids2.length);
  });

  describe("separate typed diagnostics without partial edits", () => {
    it("reports incompatible-fill when copying a fill activity into an occupied Slide slot or multi-block activity into one Slide slot", () => {
      const twoBlockActivity = createRichActivityDocument({ blockActionIds: ["flashcard", "mcq"] });
      const mcqActivity = createRichActivityDocument({ blockActionIds: ["mcq"] });
      const slideSurfaceId = EmbeddedNodeIdSchema.parse("slidfill0001");
      const slideDoc = createSlideTwoColumnsDoc(slideSurfaceId);
      const [primaryRegionId] = findRegionIds(slideDoc);
      if (!primaryRegionId) throw new Error("Missing slide region.");

      // Case 1: 2-block [flashcard, mcq] into one Slide Layer -> incompatible-fill.
      const trMulti = new Transform(slideDoc);
      const multiResult = copyActivityIntoSlotChecked({
        tr: trMulti,
        source: {
          kind: "activity-document",
          document: twoBlockActivity,
        },
        destination: { kind: "layer-slot", ownerId: primaryRegionId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(slideDoc),
      });
      expect(multiResult.isErr()).toBe(true);
      if (multiResult.isOk()) throw new Error("Expected incompatible-fill refusal.");
      expect(multiResult.error).toMatchObject({
        reason: "incompatible-fill",
        rule: "fill-occupant-must-be-exclusive",
        ownerId: primaryRegionId,
      });
      expect(trMulti.steps).toHaveLength(0);
      expect(trMulti.doc.eq(slideDoc)).toBe(true);

      // Place one MCQ into the primary region, then attempt to copy another MCQ into the same region.
      const trFirst = new Transform(slideDoc);
      const placed = copyActivityIntoSlotChecked({
        tr: trFirst,
        source: {
          kind: "activity-document",
          document: mcqActivity,
        },
        destination: { kind: "layer-slot", ownerId: primaryRegionId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(slideDoc),
      });
      if (placed.isErr()) throw new Error(placed.error.message);

      const occupiedDoc = trFirst.doc;
      const trSecond = new Transform(occupiedDoc);
      const occupiedResult = copyActivityIntoSlotChecked({
        tr: trSecond,
        source: {
          kind: "activity-document",
          document: mcqActivity,
        },
        destination: { kind: "layer-slot", ownerId: primaryRegionId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(occupiedDoc),
      });
      expect(occupiedResult.isErr()).toBe(true);
      if (occupiedResult.isOk()) throw new Error("Expected incompatible-fill refusal.");
      expect(occupiedResult.error).toMatchObject({
        reason: "incompatible-fill",
        rule: "fill-occupant-must-be-exclusive",
        ownerId: primaryRegionId,
      });
      expect(trSecond.steps).toHaveLength(0);
      expect(trSecond.doc.eq(occupiedDoc)).toBe(true);
    });

    it("reports incompatible-fill with grid-not-allowed-in-cell when copying a Grid into a Grid cell Layer", () => {
      const gridAction = application.authoring.catalogues.inDocument.getById("grid");
      if (!gridAction) throw new Error("Missing grid catalogue action.");
      const destinationGrid = structuredClone(gridAction.content()) as JSONContent;
      const sourceGrid = structuredClone(gridAction.content()) as JSONContent;
      assignMissingIds(destinationGrid);
      assignMissingIds(sourceGrid);

      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowgrid0001");
      const docWithGrid = createFlowDoc(flowSurfaceId, [destinationGrid]);
      let cellId: EmbeddedNodeId | null = null;
      docWithGrid.descendants((node) => {
        if (!cellId && node.type.name === CELL_NODE_TYPE) {
          cellId = EmbeddedNodeIdSchema.parse(node.attrs["id"]);
          return false;
        }
        return true;
      });
      if (!cellId) throw new Error("Missing grid cell.");

      const tr = new Transform(docWithGrid);
      const result = copyActivityIntoSlotChecked({
        tr,
        source: { kind: "selected-activity", node: sourceGrid },
        destination: { kind: "layer-slot", ownerId: cellId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(docWithGrid),
      });
      expect(result.isErr()).toBe(true);
      if (result.isOk()) throw new Error("Expected grid-not-allowed-in-cell refusal.");
      expect(result.error).toMatchObject({
        reason: "incompatible-fill",
        rule: "grid-not-allowed-in-cell",
        ownerId: cellId,
        contentType: "grid",
      });
      expect(tr.steps).toHaveLength(0);
      expect(tr.doc.eq(docWithGrid)).toBe(true);
    });

    it("reports missing-asset for unavailable managed media and blank managed mediaId without partial edits", () => {
      const activityWithManagedMedia = createRichActivityDocument({
        blockActionIds: ["flashcard", "mcq"],
        managedMediaId: "missing-asset-99",
      });
      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowasst0001");
      const destinationDoc = createFlowDoc(flowSurfaceId);
      const trMissing = new Transform(destinationDoc);

      const missingResult = copyActivityIntoSlotChecked({
        tr: trMissing,
        source: {
          kind: "activity-document",
          document: activityWithManagedMedia,
        },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
        assets: { availableMediaIds: new Set(["different-media-1"]) },
      });
      expect(missingResult.isErr()).toBe(true);
      if (missingResult.isOk()) throw new Error("Expected missing-asset refusal.");
      expect(missingResult.error.reason).toBe("missing-asset");
      if (missingResult.error.reason === "missing-asset") {
        expect(missingResult.error.missingMediaIds).toEqual(["missing-asset-99"]);
        expect(missingResult.error.references).toHaveLength(1);
        expect(missingResult.error.references[0]?.nodeType).toBe("image_block");
      }
      expect(trMissing.steps).toHaveLength(0);
      expect(trMissing.doc.eq(destinationDoc)).toBe(true);

      // Blank managed mediaId is always refused as missing-asset even without an external asset map.
      const activityWithBlankMedia = createRichActivityDocument({
        blockActionIds: ["mcq"],
        managedMediaId: "   ",
      });
      const trBlank = new Transform(destinationDoc);
      const blankResult = copyActivityIntoSlotChecked({
        tr: trBlank,
        source: {
          kind: "activity-document",
          document: activityWithBlankMedia,
        },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });
      expect(blankResult.isErr()).toBe(true);
      if (blankResult.isOk()) throw new Error("Expected blank mediaId missing-asset refusal.");
      expect(blankResult.error.reason).toBe("missing-asset");
      expect(trBlank.steps).toHaveLength(0);
      expect(trBlank.doc.eq(destinationDoc)).toBe(true);

      // Verify collector finds media icons too.
      const iconRefs = collectManagedMediaReferences([
        {
          type: "sidebar",
          attrs: { id: "sidebar00001", data: { icon: { kind: "media", mediaId: "icon-media-7" } } },
        },
      ]);
      expect(iconRefs).toMatchObject([{ kind: "media-icon", mediaId: "icon-media-7" }]);
    });

    it("reports dangling-target separately for missing destination surface, missing slot, missing layer, stale selection, and dangling internal assessment references without partial edits", () => {
      const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowdang0001");
      const destinationDoc = createFlowDoc(flowSurfaceId);
      const slideSurfaceId = EmbeddedNodeIdSchema.parse("sliddang0001");
      const slideDoc = createSlideTwoColumnsDoc(slideSurfaceId);
      const [primaryRegionId] = findRegionIds(slideDoc);
      if (!primaryRegionId) throw new Error("Missing slide region.");

      // 1. Missing destination Flow surface.
      const tr1 = new Transform(destinationDoc);
      const r1 = copyActivityIntoSlotChecked({
        tr: tr1,
        source: {
          kind: "activity-document",
          document: activityDoc,
        },
        destination: {
          kind: "flow-surface",
          surfaceId: EmbeddedNodeIdSchema.parse("missing00001"),
        },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });
      expect(r1.isErr() && r1.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-surface",
        surfaceId: "missing00001",
      });
      expect(tr1.steps).toHaveLength(0);

      // 2. Missing destination Slide slot owner.
      const tr2 = new Transform(slideDoc);
      const r2 = copyActivityIntoSlotChecked({
        tr: tr2,
        source: {
          kind: "activity-document",
          document: activityDoc,
        },
        destination: { kind: "layer-slot", ownerId: EmbeddedNodeIdSchema.parse("missing00002") },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(slideDoc),
      });
      expect(r2.isErr() && r2.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-slot",
        ownerId: "missing00002",
      });
      expect(tr2.steps).toHaveLength(0);

      // 3. Missing destination Layer ID inside existing Slide slot.
      const tr3 = new Transform(slideDoc);
      const r3 = copyActivityIntoSlotChecked({
        tr: tr3,
        source: {
          kind: "activity-document",
          document: activityDoc,
        },
        destination: {
          kind: "layer-slot",
          ownerId: primaryRegionId,
          layerId: EmbeddedNodeIdSchema.parse("missinglay01"),
        },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(slideDoc),
      });
      expect(r3.isErr() && r3.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-layer",
        layerId: "missinglay01",
        detail: "layer-missing",
      });
      expect(tr3.steps).toHaveLength(0);

      // 4. Stale selection from another document snapshot.
      const otherDoc = createFlowDoc(EmbeddedNodeIdSchema.parse("otherfl00001"));
      const staleSelection = TextSelection.create(otherDoc, 3);
      const tr4 = new Transform(destinationDoc);
      const r4 = copyActivityIntoSlotChecked({
        tr: tr4,
        source: {
          kind: "activity-document",
          document: activityDoc,
        },
        destination: { kind: "selection", selection: staleSelection },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });
      expect(r4.isErr() && r4.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-selection",
        detail: "stale-selection",
      });
      expect(tr4.steps).toHaveLength(0);

      // 5. Dangling internal reference inside source MCQ (correctOptionId points to nonexistent choice).
      const brokenActivity = structuredClone(activityDoc);
      const brokenMcq = requireFixture(
        requireFixture(
          requireFixture(
            requireFixture(requireFixture(requireFixture(brokenActivity.content)[0]).content)[0],
          ).content,
        ).find((node) => node.type === "mcq"),
      );
      brokenMcq.attrs = {
        ...brokenMcq.attrs,
        assessment: McqPrivateAssessmentSchema.parse({
          correctOptionId: "dangling0099",
          feedbackByOptionId: {},
        }),
      };
      const tr5 = new Transform(destinationDoc);
      const r5 = copyActivityIntoSlotChecked({
        tr: tr5,
        source: {
          kind: "activity-document",
          document: brokenActivity,
        },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });
      expect(r5.isErr() && r5.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "internal-reference",
        nodeType: "mcq",
      });
      expect(tr5.steps).toHaveLength(0);
      expect(tr5.doc.eq(destinationDoc)).toBe(true);

      // Ensure all three diagnostic categories are strictly distinct reason variants.
      const reasons = new Set<CopyActivityDiagnostic["reason"]>([
        "incompatible-fill",
        "missing-asset",
        "dangling-target",
      ]);
      expect(reasons.size).toBe(3);
    });

    it.each([
      {
        label: "matching orphan feedbackByItemId",
        actionId: "matching",
        nodeType: "matching",
        mutate: (node: JSONContent) => {
          node.attrs = {
            ...node.attrs,
            assessment: {
              ...requireFixtureRecord(node.attrs?.["assessment"]),
              feedbackByItemId: { orphan000001: richFeedback("Orphan matching feedback") },
            },
          };
        },
        expectedPathSuffix: ["attrs", "assessment", "feedbackByItemId", "orphan000001"],
      },
      {
        label: "categorise orphan feedbackByItemId",
        actionId: "categorise",
        nodeType: "categorise",
        mutate: (node: JSONContent) => {
          node.attrs = {
            ...node.attrs,
            assessment: {
              ...requireFixtureRecord(node.attrs?.["assessment"]),
              feedbackByItemId: { orphan000002: richFeedback("Orphan categorise feedback") },
            },
          };
        },
        expectedPathSuffix: ["attrs", "assessment", "feedbackByItemId", "orphan000002"],
      },
      {
        label: "sequencing orphan feedbackByItemId",
        actionId: "sequencing",
        nodeType: "sequencing",
        mutate: (node: JSONContent) => {
          node.attrs = {
            ...node.attrs,
            assessment: {
              ...requireFixtureRecord(node.attrs?.["assessment"]),
              feedbackByItemId: { orphan000003: richFeedback("Orphan sequencing feedback") },
            },
          };
        },
        expectedPathSuffix: ["attrs", "assessment", "feedbackByItemId", "orphan000003"],
      },
      {
        label: "fill_blanks orphan blanksById",
        actionId: "fill-blanks",
        nodeType: "fill_blanks",
        mutate: (node: JSONContent) => {
          const existing = requireFixtureRecord(node.attrs?.["assessment"] ?? {});
          const existingBlanks = requireFixtureRecord(existing["blanksById"] ?? {});
          node.attrs = {
            ...node.attrs,
            assessment: {
              ...existing,
              blanksById: {
                ...existingBlanks,
                orphan000004: {
                  acceptedAnswers: ["ghost"],
                  caseSensitive: false,
                  trimWhitespace: true,
                },
              },
            },
          };
        },
        expectedPathSuffix: ["attrs", "assessment", "blanksById", "orphan000004"],
      },
    ])(
      "returns typed dangling-target facts before cloning for $label instead of throwing in rewrite",
      ({ actionId, expectedPathSuffix, mutate, nodeType }) => {
        const activityDoc = createRichActivityDocument({
          blockActionIds: [actionId],
          includeFeedback: false,
        });
        const surface = requireFixture(
          requireFixture(requireFixture(requireFixture(activityDoc.content)[0]).content)[0],
        );
        const targetNode = requireFixture(
          requireFixture(surface.content).find((node) => node.type === nodeType),
        );
        const targetNodeId = String(requireFixture(targetNode.attrs)["id"]);
        mutate(targetNode);

        const flowSurfaceId = EmbeddedNodeIdSchema.parse("floworph0001");
        const destinationDoc = createFlowDoc(flowSurfaceId);
        const tr = new Transform(destinationDoc);

        const result = copyActivityIntoSlotChecked({
          tr,
          source: { kind: "activity-document", document: activityDoc },
          destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
          capabilities: fullCapabilities,
          identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
          layerAccess: layerAccessForDoc(destinationDoc),
        });

        expect(result.isErr()).toBe(true);
        if (result.isOk()) throw new Error(`Expected dangling-target refusal for ${nodeType}.`);
        expect(result.error).toMatchObject({
          reason: "dangling-target",
          targetKind: "internal-reference",
          nodeType,
          nodeId: targetNodeId,
        });
        if (
          result.error.reason === "dangling-target" &&
          result.error.targetKind === "internal-reference"
        ) {
          expect(result.error.referencePath.slice(-expectedPathSuffix.length)).toEqual(
            expectedPathSuffix,
          );
        }
        expect(tr.steps).toHaveLength(0);
        expect(tr.doc.eq(destinationDoc)).toBe(true);
      },
    );

    it("copies a draft drag_drop without requiring learner readiness and refuses dangling drag_drop marker references", () => {
      const draftDoc = createRichActivityDocument({
        blockActionIds: ["drag-drop"],
        includeFeedback: false,
      });
      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowdrft0001");
      const destinationDoc = createFlowDoc(flowSurfaceId);
      const trDraft = new Transform(destinationDoc);

      const draftResult = copyActivityIntoSlotChecked({
        tr: trDraft,
        source: { kind: "activity-document", document: draftDoc },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });

      expect(draftResult.isOk()).toBe(true);
      if (draftResult.isErr()) throw new Error(draftResult.error.message);
      expect(draftResult.value.insertedNodes.map((n) => n.type.name)).toEqual(["drag_drop"]);
      expect(trDraft.steps).toHaveLength(1);

      const danglingDoc = structuredClone(draftDoc);
      const dragDropNode = requireFixture(
        requireFixture(
          requireFixture(
            requireFixture(requireFixture(requireFixture(danglingDoc.content)[0]).content)[0],
          ).content,
        ).find((node) => node.type === "drag_drop"),
      );
      const dragDropId = String(requireFixture(dragDropNode.attrs)["id"]);
      dragDropNode.attrs = {
        ...dragDropNode.attrs,
        assessment: {
          correctPlacements: [],
          feedbackByMarkerId: {
            orphanmrk001: richFeedback("Orphan marker feedback"),
          },
          summaryFeedback: null,
        },
      };
      const trDangling = new Transform(destinationDoc);
      const danglingResult = copyActivityIntoSlotChecked({
        tr: trDangling,
        source: { kind: "activity-document", document: danglingDoc },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });
      expect(danglingResult.isErr()).toBe(true);
      if (danglingResult.isOk()) throw new Error("Expected dangling drag_drop refusal.");
      expect(danglingResult.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "internal-reference",
        nodeType: "drag_drop",
        nodeId: dragDropId,
      });
      expect(trDangling.steps).toHaveLength(0);
    });

    it("keeps programming defects in identity rewrites observable instead of flattening them into Result.err", () => {
      const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowbug00001");
      const destinationDoc = createFlowDoc(flowSurfaceId);
      const tr = new Transform(destinationDoc);

      expect(() =>
        copyActivityIntoSlotChecked({
          tr,
          source: {
            kind: "activity-document",
            document: activityDoc,
          },
          destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
          capabilities: fullCapabilities,
          identityRewrites: {
            getByNodeType: (nodeType) =>
              nodeType === "mcq"
                ? () => {
                    throw new Error("Simulated rewrite invariant bug");
                  }
                : undefined,
            hasNodeType: (nodeType) => nodeType === "mcq",
          },
          layerAccess: layerAccessForDoc(destinationDoc),
        }),
      ).toThrow("Simulated rewrite invariant bug");
      expect(tr.steps).toHaveLength(0);
      expect(tr.doc.eq(destinationDoc)).toBe(true);
    });

    it.each([
      ["mcq", "mcq"],
      ["multiselect", "multiselect"],
      ["dropdown", "dropdown"],
      ["fill-blanks", "fill_blanks"],
      ["sequencing", "sequencing"],
      ["matching", "matching"],
      ["categorise", "categorise"],
      ["image-hotspot", "image_hotspot"],
      ["drag-drop", "drag_drop"],
    ] as const)(
      "refuses crafted selected-activity %s with omitted attrs.assessment before clone without partial edits",
      (actionId, nodeType) => {
        const activityDoc = createRichActivityDocument({
          blockActionIds: [actionId],
          includeFeedback: false,
        });
        const validDraftNode = structuredClone(
          requireFixture(
            requireFixture(
              requireFixture(
                requireFixture(requireFixture(requireFixture(activityDoc.content)[0]).content)[0],
              ).content,
            ).find((node) => node.type === nodeType),
          ),
        );

        // First verify the valid editor draft copies cleanly.
        const draftFlowSurfaceId = EmbeddedNodeIdSchema.parse("flowval00001");
        const draftDestinationDoc = createFlowDoc(draftFlowSurfaceId);
        const draftTr = new Transform(draftDestinationDoc);
        const draftResult = copyActivityIntoSlotChecked({
          tr: draftTr,
          source: { kind: "selected-activity", node: validDraftNode },
          destination: { kind: "flow-surface", surfaceId: draftFlowSurfaceId },
          capabilities: fullCapabilities,
          identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
          layerAccess: layerAccessForDoc(draftDestinationDoc),
        });
        expect(draftResult.isOk()).toBe(true);

        // Now omit attrs.assessment from the crafted selected-activity node.
        const craftedNode = structuredClone(validDraftNode);
        if (craftedNode.attrs) delete craftedNode.attrs["assessment"];

        const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowomit0001");
        const destinationDoc = createFlowDoc(flowSurfaceId);
        const tr = new Transform(destinationDoc);

        const result = copyActivityIntoSlotChecked({
          tr,
          source: { kind: "selected-activity", node: craftedNode },
          destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
          capabilities: fullCapabilities,
          identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
          layerAccess: layerAccessForDoc(destinationDoc),
        });

        expect(result.isErr()).toBe(true);
        if (result.isOk()) {
          throw new Error(`Expected invalid-source refusal for omitted ${nodeType} assessment.`);
        }
        expect(result.error).toMatchObject({
          reason: "invalid-source",
        });
        if (result.error.reason === "invalid-source") {
          expect(result.error.issues[0]).toMatchObject({
            code: "invalid_assessment_contract",
            path: [0, "attrs", "assessment"],
          });
        }
        expect(tr.steps).toHaveLength(0);
        expect(tr.doc.eq(destinationDoc)).toBe(true);
      },
    );

    it("refuses crafted selected-activity image_hotspot with omitted canvas data before clone", () => {
      const activityDoc = createRichActivityDocument({
        blockActionIds: ["image-hotspot"],
        includeFeedback: false,
      });
      const craftedNode = structuredClone(
        requireFixture(
          requireFixture(
            requireFixture(
              requireFixture(requireFixture(requireFixture(activityDoc.content)[0]).content)[0],
            ).content,
          ).find((node) => node.type === "image_hotspot"),
        ),
      );
      const canvas = craftedNode.content?.find((child) => child.type === "image_hotspot_canvas");
      if (!canvas?.attrs) throw new Error("Expected image_hotspot_canvas attrs.");
      delete canvas.attrs["data"];

      const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowihs00001");
      const destinationDoc = createFlowDoc(flowSurfaceId);
      const tr = new Transform(destinationDoc);

      const result = copyActivityIntoSlotChecked({
        tr,
        source: { kind: "selected-activity", node: craftedNode },
        destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
        capabilities: fullCapabilities,
        identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
        layerAccess: layerAccessForDoc(destinationDoc),
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk())
        throw new Error("Expected invalid-source refusal for omitted canvas data.");
      expect(result.error).toMatchObject({ reason: "invalid-source" });
      expect(tr.steps).toHaveLength(0);
      expect(tr.doc.eq(destinationDoc)).toBe(true);
    });
  });

  it("supports NodeSelection adjacent placement inside a Flow document", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const existingMcq = structuredClone(
      requireFixture(
        requireFixture(
          requireFixture(
            requireFixture(requireFixture(requireFixture(activityDoc.content)[0]).content)[0],
          ).content,
        )[0],
      ),
    ) as JSONContent;
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowsel00001");
    const destinationDoc = createFlowDoc(flowSurfaceId, [existingMcq]);
    let existingMcqPos = -1;
    destinationDoc.descendants((node, pos) => {
      if (existingMcqPos === -1 && node.type.name === "mcq") {
        existingMcqPos = pos;
        return false;
      }
      return true;
    });
    expect(existingMcqPos).toBeGreaterThan(0);

    const tr = new Transform(destinationDoc);
    const result = copyActivityIntoSlotChecked({
      tr,
      source: {
        kind: "selected-activity",
        node: existingMcq,
      },
      destination: {
        kind: "selection",
        selection: NodeSelection.create(destinationDoc, existingMcqPos),
      },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: layerAccessForDoc(destinationDoc),
    });

    expect(result.isOk()).toBe(true);
    expect(tr.steps).toHaveLength(1);
    const surface = requireFixture(requireFixture(tr.doc.firstChild).firstChild);
    expect(surface.childCount).toBe(2);
    expect(surface.child(0).attrs["id"]).not.toBe(surface.child(1).attrs["id"]);
  });
});

function deepFreezeJson<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreezeJson(child);
    }
  }
  return value;
}

function createTrackedIdentityRewrites(): {
  readonly rewrites: ContentIdentityRewriteLookup;
  readonly getByNodeType: ReturnType<typeof vi.fn>;
  readonly hasNodeType: ReturnType<typeof vi.fn>;
  readonly rewriteCalls: string[];
} {
  const base = envState.composition.capabilities.contentIdentity.rewrites;
  const rewriteCalls: string[] = [];
  const getByNodeType = vi.fn((nodeType: string) => {
    const rewrite = base.getByNodeType(nodeType);
    if (!rewrite) return undefined;
    return (input: Parameters<typeof rewrite>[0]) => {
      rewriteCalls.push(nodeType);
      return rewrite(input);
    };
  });
  const hasNodeType = vi.fn((nodeType: string) => base.hasNodeType(nodeType));

  return {
    rewrites: Object.freeze({ getByNodeType, hasNodeType }),
    getByNodeType,
    hasNodeType,
    rewriteCalls,
  };
}

describe("preflightCopyActivityIntoSlot and commitPreflightedCopyActivity", () => {
  it("refuses commit after an intervening edit where numeric offsets remain valid, preserving latest doc, existing steps, and running zero allocations or rewrites", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowstl00001");
    const initialDoc = createFlowDoc(flowSurfaceId);

    const preflight = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    expect(preflight.isOk()).toBe(true);
    if (preflight.isErr()) throw new Error(preflight.error.message);
    expect(preflight.value.doc).toBe(initialDoc);
    expect(Object.isFrozen(preflight.value)).toBe(true);

    // Intervening edit: the empty Flow paragraph gains authored text, while the
    // preflighted numeric offsets (from..to) remain within the new doc bounds.
    const tr = new Transform(initialDoc);
    tr.insert(3, envState.schema.text("Important authored paragraph"));
    const latestDoc = tr.doc;
    const existingStep = tr.steps[0];
    expect(preflight.value.placement.to).toBeLessThanOrEqual(latestDoc.content.size);
    expect(tr.steps).toHaveLength(1);

    const trackedRewrites = createTrackedIdentityRewrites();
    const createId = vi.fn(() => createEmbeddedNodeId());
    const createDataId = vi.fn(() => createEmbeddedDataId());

    const committed = commitPreflightedCopyActivity({
      tr,
      preflight: preflight.value,
      capabilities: fullCapabilities,
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: layerAccessForDoc(latestDoc),
      createId,
      createDataId,
    });

    expect(committed.isErr()).toBe(true);
    if (committed.isOk()) {
      throw new Error(
        `Expected stale-selection refusal after intervening Flow paragraph edit, but commit succeeded: steps=${tr.steps.length}, rewrites=${trackedRewrites.rewriteCalls.length}, text=${JSON.stringify(tr.doc.textContent)}`,
      );
    }
    expect(committed.error).toEqual({
      reason: "dangling-target",
      targetKind: "destination-selection",
      detail: "stale-selection",
      message: expect.any(String),
    });
    expect(committed.error.message.length).toBeGreaterThan(0);
    expect(Object.isFrozen(committed.error)).toBe(true);

    // Zero identity allocation or rewrite execution on refusal.
    expect(createId).not.toHaveBeenCalled();
    expect(createDataId).not.toHaveBeenCalled();
    expect(trackedRewrites.getByNodeType).not.toHaveBeenCalled();
    expect(trackedRewrites.hasNodeType).not.toHaveBeenCalled();
    expect(trackedRewrites.rewriteCalls).toEqual([]);

    // Latest document and existing transaction steps are preserved intact.
    expect(tr.doc).toBe(latestDoc);
    expect(tr.doc.textContent).toBe("Important authored paragraph");
    expect(tr.steps).toHaveLength(1);
    expect(tr.steps[0]).toBe(existingStep);

    // A fresh Transform starting from the edited doc is also refused without steps or rewrites.
    const freshEditedTr = new Transform(latestDoc);
    const freshCommitted = commitPreflightedCopyActivity({
      tr: freshEditedTr,
      preflight: preflight.value,
      capabilities: fullCapabilities,
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: layerAccessForDoc(latestDoc),
      createId,
      createDataId,
    });
    expect(freshCommitted.isErr()).toBe(true);
    if (freshCommitted.isErr()) {
      expect(freshCommitted.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-selection",
        detail: "stale-selection",
      });
    }
    expect(freshEditedTr.doc).toBe(latestDoc);
    expect(freshEditedTr.steps).toHaveLength(0);
    expect(createId).not.toHaveBeenCalled();
    expect(trackedRewrites.rewriteCalls).toEqual([]);
  });

  it("refuses commit against a structurally equal but distinct ProseMirrorNode instance with zero rewrites", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("floweqd00001");
    const initialDoc = createFlowDoc(flowSurfaceId);
    const distinctEqualDoc = envState.schema.nodeFromJSON(initialDoc.toJSON());
    distinctEqualDoc.check();

    expect(distinctEqualDoc.eq(initialDoc)).toBe(true);
    expect(distinctEqualDoc).not.toBe(initialDoc);

    const preflight = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    if (preflight.isErr()) throw new Error(preflight.error.message);

    const tr = new Transform(distinctEqualDoc);
    const trackedRewrites = createTrackedIdentityRewrites();
    const createId = vi.fn(() => createEmbeddedNodeId());

    const committed = commitPreflightedCopyActivity({
      tr,
      preflight: preflight.value,
      capabilities: fullCapabilities,
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: layerAccessForDoc(distinctEqualDoc),
      createId,
    });

    expect(committed.isErr()).toBe(true);
    if (committed.isOk()) {
      throw new Error("Expected stale-selection refusal for distinct equal doc instance.");
    }
    expect(committed.error).toMatchObject({
      reason: "dangling-target",
      targetKind: "destination-selection",
      detail: "stale-selection",
    });
    expect(committed.error.message.length).toBeGreaterThan(0);
    expect(createId).not.toHaveBeenCalled();
    expect(trackedRewrites.getByNodeType).not.toHaveBeenCalled();
    expect(trackedRewrites.rewriteCalls).toEqual([]);
    expect(tr.steps).toHaveLength(0);
    expect(tr.doc).toBe(distinctEqualDoc);
  });

  it("commits once against the same doc reference with meta-only transaction changes and runs rewrites exactly once", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowmta00001");
    const initialDoc = createFlowDoc(flowSurfaceId);

    const preflight = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    if (preflight.isErr()) throw new Error(preflight.error.message);
    expect(preflight.value.doc).toBe(initialDoc);

    const state = EditorState.create({ doc: initialDoc });
    const tr = state.tr.setMeta("copyActivityOrigin", "direct-preflight");
    expect(tr.doc).toBe(initialDoc);
    expect(tr.steps).toHaveLength(0);

    const trackedRewrites = createTrackedIdentityRewrites();
    const createId = vi.fn(() => createEmbeddedNodeId());

    const committed = commitPreflightedCopyActivity({
      tr,
      preflight: preflight.value,
      capabilities: fullCapabilities,
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: layerAccessForDoc(initialDoc),
      createId,
    });

    expect(committed.isOk()).toBe(true);
    if (committed.isErr()) throw new Error(committed.error.message);
    expect(committed.value.tr).toBe(tr);
    expect(committed.value.tr.getMeta("copyActivityOrigin")).toBe("direct-preflight");
    expect(tr.steps).toHaveLength(1);
    expect(committed.value.insertedNodes.map((n) => n.type.name)).toEqual(["mcq"]);
    expect(createId).toHaveBeenCalled();
    expect(trackedRewrites.rewriteCalls).toEqual(["mcq"]);
  });

  it("accepts deeply frozen preflight and commit inputs without mutating them", () => {
    const frozenActivityDoc = deepFreezeJson(
      createRichActivityDocument({ blockActionIds: ["mcq"], managedMediaId: "media-frozen-1" }),
    );
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowfrz00001");
    const initialDoc = createFlowDoc(flowSurfaceId);

    const frozenPreflightInput = Object.freeze({
      doc: initialDoc,
      source: Object.freeze({
        kind: "activity-document" as const,
        document: frozenActivityDoc,
      }),
      destination: Object.freeze({
        kind: "flow-surface" as const,
        surfaceId: flowSurfaceId,
      }),
      capabilities: Object.freeze({ ...fullCapabilities }),
      layerAccess: Object.freeze(layerAccessForDoc(initialDoc)),
      assets: Object.freeze({ availableMediaIds: new Set(["media-frozen-1"]) }),
    });

    const preflight = preflightCopyActivityIntoSlot(frozenPreflightInput);
    expect(preflight.isOk()).toBe(true);
    if (preflight.isErr()) throw new Error(preflight.error.message);
    expect(Object.isFrozen(preflight.value)).toBe(true);
    expect(Object.isFrozen(preflight.value.placement)).toBe(true);
    expect(Object.isFrozen(preflight.value.sourceJsonNodes)).toBe(true);
    expect(Object.isFrozen(preflight.value.sourceParsedNodes)).toBe(true);
    expect(Object.isFrozen(preflight.value.managedMediaIds)).toBe(true);
    expect(preflight.value.doc).toBe(initialDoc);

    const tr = new Transform(initialDoc);
    const trackedRewrites = createTrackedIdentityRewrites();
    const frozenCommitInput = Object.freeze({
      tr,
      preflight: preflight.value,
      capabilities: Object.freeze({ ...fullCapabilities }),
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: Object.freeze(layerAccessForDoc(initialDoc)),
    });

    const committed = commitPreflightedCopyActivity(frozenCommitInput);
    expect(committed.isOk()).toBe(true);
    if (committed.isErr()) throw new Error(committed.error.message);
    expect(tr.steps).toHaveLength(1);
    expect(trackedRewrites.rewriteCalls).toEqual(["mcq"]);

    // Reusing the same frozen preflight against the now-mutated tr.doc refuses with zero extra rewrites.
    const staleCommitInput = Object.freeze({
      tr,
      preflight: preflight.value,
      capabilities: Object.freeze({ ...fullCapabilities }),
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: Object.freeze(layerAccessForDoc(tr.doc)),
    });
    const secondCommit = commitPreflightedCopyActivity(staleCommitInput);
    expect(secondCommit.isErr()).toBe(true);
    if (secondCommit.isErr()) {
      expect(secondCommit.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-selection",
        detail: "stale-selection",
      });
    }
    expect(tr.steps).toHaveLength(1);
    expect(trackedRewrites.rewriteCalls).toEqual(["mcq"]);
  });

  it("refuses invalid destinations during preflight and runs zero rewrites in checked copy", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowinv00001");
    const initialDoc = createFlowDoc(flowSurfaceId, [
      {
        type: "paragraph",
        attrs: { id: createEmbeddedNodeId() },
        content: [{ type: "text", text: "Select part of this paragraph" }],
      },
    ]);

    // Missing destination surface in direct preflight.
    const missingSurface = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: {
        kind: "flow-surface",
        surfaceId: EmbeddedNodeIdSchema.parse("missing00099"),
      },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    expect(missingSurface.isErr()).toBe(true);
    if (missingSurface.isErr()) {
      expect(missingSurface.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-surface",
        surfaceId: "missing00099",
      });
    }

    // Non-empty text range selection is an invalid selection destination.
    const nonEmptySelection = TextSelection.create(initialDoc, 3, 9);
    const invalidSelection = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "selection", selection: nonEmptySelection },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    expect(invalidSelection.isErr()).toBe(true);
    if (invalidSelection.isErr()) {
      expect(invalidSelection.error).toMatchObject({
        reason: "dangling-target",
        targetKind: "destination-selection",
        detail: "invalid-selection",
      });
    }

    // End-to-end copyActivityIntoSlotChecked runs zero rewrites or ID allocations on invalid destination.
    const tr = new Transform(initialDoc);
    const trackedRewrites = createTrackedIdentityRewrites();
    const createId = vi.fn(() => createEmbeddedNodeId());
    const refused = copyActivityIntoSlotChecked({
      tr,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "selection", selection: nonEmptySelection },
      capabilities: fullCapabilities,
      identityRewrites: trackedRewrites.rewrites,
      layerAccess: layerAccessForDoc(initialDoc),
      createId,
    });
    expect(refused.isErr()).toBe(true);
    expect(createId).not.toHaveBeenCalled();
    expect(trackedRewrites.getByNodeType).not.toHaveBeenCalled();
    expect(trackedRewrites.rewriteCalls).toEqual([]);
    expect(tr.steps).toHaveLength(0);
    expect(tr.doc).toBe(initialDoc);
  });

  it("keeps programming defects observable as thrown errors during direct commitPreflightedCopyActivity", () => {
    const activityDoc = createRichActivityDocument({ blockActionIds: ["mcq"] });
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowdef00001");
    const initialDoc = createFlowDoc(flowSurfaceId);

    const preflight = preflightCopyActivityIntoSlot({
      doc: initialDoc,
      source: { kind: "activity-document", document: activityDoc },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      capabilities: fullCapabilities,
      layerAccess: layerAccessForDoc(initialDoc),
    });
    if (preflight.isErr()) throw new Error(preflight.error.message);

    const tr = new Transform(initialDoc);
    expect(() =>
      commitPreflightedCopyActivity({
        tr,
        preflight: preflight.value,
        capabilities: fullCapabilities,
        identityRewrites: {
          getByNodeType: (nodeType) =>
            nodeType === "mcq"
              ? () => {
                  throw new Error("Simulated direct commit rewrite defect");
                }
              : undefined,
          hasNodeType: (nodeType) => nodeType === "mcq",
        },
        layerAccess: layerAccessForDoc(initialDoc),
      }),
    ).toThrow("Simulated direct commit rewrite defect");
    expect(tr.steps).toHaveLength(0);
    expect(tr.doc).toBe(initialDoc);
  });
});
