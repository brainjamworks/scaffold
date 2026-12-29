import {
  requireSurfaceFixtureRecord,
  requireSurfaceFixtureValue,
} from "../../../testing/surface-fixture-values";
import {
  DragDropCanvasDataSchema,
  ImageHotspotCanvasDataSchema,
  ScaffoldDocumentContentSchema,
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type AssessmentFeedbackContent,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { cloneJsonWithIdentityMap } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { SURFACE_QUIZ_QUESTION_NODE_TYPES } from "@/editor/surfaces/model/assessment/surface-quiz-node";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { Editor } from "@tiptap/core";
import { slideQuizSurfaceDefinition } from "./slide-quiz";

const application = createScaffoldApplication();
const identityRewrites = application.capabilities.contentIdentity.rewrites;
const surfaceRegistry = application.capabilities.surfaces.registry;

function richFeedback(text: string): AssessmentFeedbackContent {
  return {
    kind: "rich-text",
    document: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  };
}

function assignMissingIds(root: JSONContent): void {
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const node = requireSurfaceFixtureValue(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function collectAllNodeIds(root: JSONContent): string[] {
  const ids: string[] = [];
  const visit = (node: JSONContent) => {
    if (typeof node.attrs?.["id"] === "string") ids.push(node.attrs["id"]);
    for (const child of node.content ?? []) visit(child);
  };
  visit(root);
  return ids;
}

function findDescendantsByType(root: JSONContent, type: string): JSONContent[] {
  const out: JSONContent[] = [];
  const visit = (node: JSONContent) => {
    if (node.type === type) out.push(node);
    for (const child of node.content ?? []) visit(child);
  };
  visit(root);
  return out;
}

interface FullSlideAssessmentCase {
  readonly variantId: string;
  readonly questionNodeType: string;
  readonly populate: (surface: JSONContent) => void;
  readonly verifyCopy: (source: JSONContent, copy: JSONContent) => void;
}

const FULL_SLIDE_ASSESSMENT_CASES: readonly FullSlideAssessmentCase[] = [
  {
    variantId: "slide-multiple-choice-question",
    questionNodeType: "surface_multiple_choice_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const choices = findDescendantsByType(q, "selectable_choice");
      const firstId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[0]).attrs)["id"],
      );
      const secondId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[1]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          correctOptionId: firstId,
          feedbackByOptionId: {
            [firstId]: richFeedback("MCQ correct feedback"),
            [secondId]: richFeedback("MCQ distractor feedback"),
          },
          summaryFeedback: richFeedback("MCQ summary"),
        },
      };
    },
    verifyCopy: (source, copy) => {
      const sourceQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(source.content)[0]);
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyChoices = findDescendantsByType(copyQ, "selectable_choice");
      const copyFirst = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[0]).attrs)["id"],
      );
      const copySecond = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[1]).attrs)["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["correctOptionId"]).toBe(copyFirst);
      expect(assessment["correctOptionId"]).not.toBe(
        requireSurfaceFixtureRecord(requireSurfaceFixtureValue(sourceQ.attrs)["assessment"])[
          "correctOptionId"
        ],
      );
      expect(assessment["feedbackByOptionId"]).toEqual({
        [copyFirst]: richFeedback("MCQ correct feedback"),
        [copySecond]: richFeedback("MCQ distractor feedback"),
      });
      expect(assessment["summaryFeedback"]).toEqual(richFeedback("MCQ summary"));
    },
  },
  {
    variantId: "slide-multiselect-question",
    questionNodeType: "surface_multiselect_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const choices = findDescendantsByType(q, "selectable_choice");
      const firstId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[0]).attrs)["id"],
      );
      const secondId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[1]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          correctOptionIds: [firstId, secondId],
          feedbackByOptionId: {
            [firstId]: richFeedback("Multiselect feedback 1"),
            [secondId]: richFeedback("Multiselect feedback 2"),
          },
          summaryFeedback: richFeedback("Multiselect summary"),
        },
      };
    },
    verifyCopy: (source, copy) => {
      const sourceQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(source.content)[0]);
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyChoices = findDescendantsByType(copyQ, "selectable_choice");
      const copyFirst = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[0]).attrs)["id"],
      );
      const copySecond = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[1]).attrs)["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["correctOptionIds"]).toEqual([copyFirst, copySecond]);
      expect(assessment["correctOptionIds"]).not.toEqual(
        requireSurfaceFixtureRecord(requireSurfaceFixtureValue(sourceQ.attrs)["assessment"])[
          "correctOptionIds"
        ],
      );
      expect(assessment["feedbackByOptionId"]).toEqual({
        [copyFirst]: richFeedback("Multiselect feedback 1"),
        [copySecond]: richFeedback("Multiselect feedback 2"),
      });
    },
  },
  {
    variantId: "slide-dropdown-question",
    questionNodeType: "surface_dropdown_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const choices = findDescendantsByType(q, "dropdown_choice");
      const firstId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[0]).attrs)["id"],
      );
      const secondId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(choices[1]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          correctOptionId: secondId,
          feedbackByOptionId: {
            [firstId]: richFeedback("Dropdown wrong"),
            [secondId]: richFeedback("Dropdown right"),
          },
          summaryFeedback: richFeedback("Dropdown summary"),
        },
      };
    },
    verifyCopy: (_source, copy) => {
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyChoices = findDescendantsByType(copyQ, "dropdown_choice");
      const copyFirst = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[0]).attrs)["id"],
      );
      const copySecond = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(copyChoices[1]).attrs)["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["correctOptionId"]).toBe(copySecond);
      expect(assessment["feedbackByOptionId"]).toEqual({
        [copyFirst]: richFeedback("Dropdown wrong"),
        [copySecond]: richFeedback("Dropdown right"),
      });
    },
  },
  {
    variantId: "slide-fill-blanks-question",
    questionNodeType: "surface_fill_blanks_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const blanks = findDescendantsByType(q, "fill_blank");
      const blankId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(blanks[0]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          blanksById: {
            [blankId]: {
              acceptedAnswers: ["Paris"],
              caseSensitive: false,
              trimWhitespace: true,
              feedback: richFeedback("Capital of France"),
            },
          },
          summaryFeedback: richFeedback("Fill blanks summary"),
        },
      };
    },
    verifyCopy: (_source, copy) => {
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyBlankId = String(
        requireSurfaceFixtureValue(
          requireSurfaceFixtureValue(findDescendantsByType(copyQ, "fill_blank")[0]).attrs,
        )["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["blanksById"]).toEqual({
        [copyBlankId]: {
          acceptedAnswers: ["Paris"],
          caseSensitive: false,
          trimWhitespace: true,
          feedback: richFeedback("Capital of France"),
        },
      });
    },
  },
  {
    variantId: "slide-sequencing-question",
    questionNodeType: "surface_sequencing_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const items = findDescendantsByType(q, "sequencing_item");
      const itemIds = items.map((item) => String(requireSurfaceFixtureValue(item.attrs)["id"]));
      q.attrs = {
        ...q.attrs,
        assessment: {
          correctOrder: [...itemIds].reverse(),
          feedbackByItemId: {
            [requireSurfaceFixtureValue(itemIds[0])]: richFeedback("Seq item 1 feedback"),
          },
          summaryFeedback: richFeedback("Seq summary"),
        },
      };
    },
    verifyCopy: (_source, copy) => {
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyItemIds = findDescendantsByType(copyQ, "sequencing_item").map((item) =>
        String(requireSurfaceFixtureValue(item.attrs)["id"]),
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["correctOrder"]).toEqual([...copyItemIds].reverse());
      expect(assessment["feedbackByItemId"]).toEqual({
        [requireSurfaceFixtureValue(copyItemIds[0])]: richFeedback("Seq item 1 feedback"),
      });
    },
  },
  {
    variantId: "slide-matching-question",
    questionNodeType: "surface_matching_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const items = findDescendantsByType(q, "matching_item");
      const firstItemId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(items[0]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          feedbackByItemId: {
            [firstItemId]: richFeedback("Matching item 1 feedback"),
          },
          summaryFeedback: richFeedback("Matching summary"),
        },
      };
    },
    verifyCopy: (_source, copy) => {
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyFirstItemId = String(
        requireSurfaceFixtureValue(
          requireSurfaceFixtureValue(findDescendantsByType(copyQ, "matching_item")[0]).attrs,
        )["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["feedbackByItemId"]).toEqual({
        [copyFirstItemId]: richFeedback("Matching item 1 feedback"),
      });
    },
  },
  {
    variantId: "slide-categorise-question",
    questionNodeType: "surface_categorise_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const items = findDescendantsByType(q, "categorise_item");
      const firstItemId = String(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(items[0]).attrs)["id"],
      );
      q.attrs = {
        ...q.attrs,
        assessment: {
          feedbackByItemId: {
            [firstItemId]: richFeedback("Categorise item 1 feedback"),
          },
          summaryFeedback: richFeedback("Categorise summary"),
        },
      };
    },
    verifyCopy: (_source, copy) => {
      const copyQ = requireSurfaceFixtureValue(requireSurfaceFixtureValue(copy.content)[0]);
      const copyFirstItemId = String(
        requireSurfaceFixtureValue(
          requireSurfaceFixtureValue(findDescendantsByType(copyQ, "categorise_item")[0]).attrs,
        )["id"],
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copyQ.attrs)["assessment"],
      );
      expect(assessment["feedbackByItemId"]).toEqual({
        [copyFirstItemId]: richFeedback("Categorise item 1 feedback"),
      });
    },
  },
  {
    variantId: "slide-image-hotspot-question",
    questionNodeType: "surface_image_hotspot_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const canvas = requireSurfaceFixtureValue(
        findDescendantsByType(q, "image_hotspot_canvas")[0],
      );
      const hs1 = EmbeddedDataIdSchema.parse(createEmbeddedDataId());
      const hs2 = EmbeddedDataIdSchema.parse(createEmbeddedDataId());
      canvas.attrs = {
        ...canvas.attrs,
        data: {
          image: { mode: "managed", mediaId: "hotspot-bg-1", alt: "Anatomy diagram" },
          maxClicks: 1,
          hotspots: [
            { id: hs1, label: "Zone A", centerX: 25, centerY: 40, radius: 10 },
            { id: hs2, label: "Zone B", centerX: 70, centerY: 60, radius: 10 },
          ],
        },
      };
      q.attrs = {
        ...q.attrs,
        assessment: {
          gradingMode: "partial-credit",
          correctHotspotIds: [hs1],
          feedbackByHotspotId: {
            [hs1]: richFeedback("Zone A is right"),
            [hs2]: richFeedback("Zone B is wrong"),
          },
          summaryFeedback: richFeedback("Hotspot summary"),
        },
      };
    },
    verifyCopy: (source, copy) => {
      const sourceCanvas = requireSurfaceFixtureValue(
        findDescendantsByType(source, "image_hotspot_canvas")[0],
      );
      const copyCanvas = requireSurfaceFixtureValue(
        findDescendantsByType(copy, "image_hotspot_canvas")[0],
      );
      const sourceHotspots = ImageHotspotCanvasDataSchema.parse(
        sourceCanvas.attrs?.["data"],
      ).hotspots;
      const copyHotspots = ImageHotspotCanvasDataSchema.parse(copyCanvas.attrs?.["data"]).hotspots;
      expect(copyHotspots).toHaveLength(2);
      expect(requireSurfaceFixtureValue(copyHotspots[0]).id).not.toBe(
        requireSurfaceFixtureValue(sourceHotspots[0]).id,
      );
      expect(requireSurfaceFixtureValue(copyHotspots[1]).id).not.toBe(
        requireSurfaceFixtureValue(sourceHotspots[1]).id,
      );
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copy.content?.[0]).attrs?.["assessment"],
      );
      expect(assessment["correctHotspotIds"]).toEqual([
        requireSurfaceFixtureValue(copyHotspots[0]).id,
      ]);
      expect(assessment["feedbackByHotspotId"]).toEqual({
        [requireSurfaceFixtureValue(copyHotspots[0]).id]: richFeedback("Zone A is right"),
        [requireSurfaceFixtureValue(copyHotspots[1]).id]: richFeedback("Zone B is wrong"),
      });
    },
  },
  {
    variantId: "slide-drag-drop-question",
    questionNodeType: "surface_drag_drop_question",
    populate: (surface) => {
      const q = requireSurfaceFixtureValue(requireSurfaceFixtureValue(surface.content)[0]);
      const canvas = requireSurfaceFixtureValue(findDescendantsByType(q, "drag_drop_canvas")[0]);
      const markerId = EmbeddedDataIdSchema.parse(createEmbeddedDataId());
      canvas.attrs = {
        ...canvas.attrs,
        data: {
          image: { mode: "managed", mediaId: "dragdrop-bg-1", alt: "World map" },
          imageAspectRatio: 1.5,
          defaultMarkerVisual: { kind: "preset", preset: "pin" },
          markers: [{ id: markerId, label: "Paris", visualOverride: null }],
        },
      };
      q.attrs = {
        ...q.attrs,
        assessment: {
          correctPlacements: [
            {
              markerId,
              geometry: { kind: "circle", centerX: 50, centerY: 50, radius: 12 },
            },
          ],
          feedbackByMarkerId: {
            [markerId]: richFeedback("Paris marker feedback"),
          },
          summaryFeedback: richFeedback("Drag drop summary"),
        },
      };
    },
    verifyCopy: (source, copy) => {
      const sourceCanvas = requireSurfaceFixtureValue(
        findDescendantsByType(source, "drag_drop_canvas")[0],
      );
      const copyCanvas = requireSurfaceFixtureValue(
        findDescendantsByType(copy, "drag_drop_canvas")[0],
      );
      const sourceMarkerId = requireSurfaceFixtureValue(
        DragDropCanvasDataSchema.parse(sourceCanvas.attrs?.["data"]).markers[0],
      ).id;
      const copyMarkerId = requireSurfaceFixtureValue(
        DragDropCanvasDataSchema.parse(copyCanvas.attrs?.["data"]).markers[0],
      ).id;
      expect(copyMarkerId).not.toBe(sourceMarkerId);
      const assessment = requireSurfaceFixtureRecord(
        requireSurfaceFixtureValue(copy.content?.[0]).attrs?.["assessment"],
      );
      expect(assessment["correctPlacements"]).toEqual([
        {
          markerId: copyMarkerId,
          geometry: { kind: "circle", centerX: 50, centerY: 50, radius: 12 },
        },
      ]);
      expect(assessment["feedbackByMarkerId"]).toEqual({
        [copyMarkerId]: richFeedback("Paris marker feedback"),
      });
    },
  },
];

describe("full-slide assessment question identity rewrite registration", () => {
  it("registers feature-owned identity rewrites for all 9 full-slide assessment question node types", () => {
    expect(FULL_SLIDE_ASSESSMENT_CASES).toHaveLength(SURFACE_QUIZ_QUESTION_NODE_TYPES.length);
    for (const nodeType of SURFACE_QUIZ_QUESTION_NODE_TYPES) {
      expect(identityRewrites.hasNodeType(nodeType), `Missing rewrite for "${nodeType}"`).toBe(
        true,
      );
    }
  });

  it.each(FULL_SLIDE_ASSESSMENT_CASES)(
    "remaps answer keys, feedback references, independent IDs, and target projection when duplicating $variantId",
    ({ populate, questionNodeType, variantId, verifyCopy }) => {
      const definition = surfaceRegistry.get(variantId);
      if (!definition?.assessmentTargets) {
        throw new Error(`Missing assessment surface definition "${variantId}".`);
      }

      const sourceSurface = definition.createSurface({ surfaceId: createEmbeddedNodeId() });
      assignMissingIds(sourceSurface);
      populate(sourceSurface);
      expect(sourceSurface.content?.[0]?.type).toBe(questionNodeType);

      const sourceTargets = definition.assessmentTargets.projectTargets(sourceSurface);
      expect(sourceTargets).toHaveLength(1);

      const { content: copiedSurface } = cloneJsonWithIdentityMap(sourceSurface, {
        identityRewrites,
      });

      const sourceIds = new Set(collectAllNodeIds(sourceSurface));
      const copiedIds = collectAllNodeIds(copiedSurface);
      expect(new Set(copiedIds).size).toBe(copiedIds.length);
      for (const id of copiedIds) {
        expect(sourceIds.has(id)).toBe(false);
      }

      verifyCopy(sourceSurface, copiedSurface);

      const copiedTargets = definition.assessmentTargets.projectTargets(copiedSurface);
      expect(copiedTargets).toHaveLength(1);
      expect(requireSurfaceFixtureValue(copiedTargets[0]).targetId).not.toBe(
        requireSurfaceFixtureValue(sourceTargets[0]).targetId,
      );
      expect(requireSurfaceFixtureValue(copiedTargets[0]).blockId).toBe(
        requireSurfaceFixtureValue(
          requireSurfaceFixtureValue(requireSurfaceFixtureValue(copiedSurface.content)[0]).attrs,
        )["id"],
      );
    },
  );

  it("remaps all embedded full-slide question types inside slide-quiz on duplicate and projects independent targets", () => {
    const quizSurface = slideQuizSurfaceDefinition.createSurface({
      surfaceId: createEmbeddedNodeId(),
    });
    const questions = FULL_SLIDE_ASSESSMENT_CASES.map(({ populate, variantId }) => {
      const def = requireSurfaceFixtureValue(surfaceRegistry.get(variantId));
      const surf = def.createSurface({ surfaceId: createEmbeddedNodeId() });
      assignMissingIds(surf);
      populate(surf);
      return requireSurfaceFixtureValue(requireSurfaceFixtureValue(surf.content)[0]);
    });
    requireSurfaceFixtureValue(requireSurfaceFixtureValue(quizSurface.content)[0]).content =
      questions;
    assignMissingIds(quizSurface);

    const sourceTargets = slideQuizSurfaceDefinition.assessmentTargets.projectTargets(quizSurface);
    expect(sourceTargets).toHaveLength(9);

    const { content: copiedQuizSurface } = cloneJsonWithIdentityMap(quizSurface, {
      identityRewrites,
    });
    const copiedTargets =
      slideQuizSurfaceDefinition.assessmentTargets.projectTargets(copiedQuizSurface);
    expect(copiedTargets).toHaveLength(9);

    const sourceTargetIds = new Set(sourceTargets.map((t) => t.targetId));
    for (const target of copiedTargets) {
      expect(sourceTargetIds.has(target.targetId)).toBe(false);
    }
  });

  it("duplicates full-slide assessment surfaces in a live authoring editor and projects independent learner targets", () => {
    const authoringEnv = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
    });
    const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnv);

    for (const testCase of FULL_SLIDE_ASSESSMENT_CASES) {
      const def = requireSurfaceFixtureValue(surfaceRegistry.get(testCase.variantId));
      const sourceSurfaceId = createEmbeddedNodeId();
      const sourceSurface = def.createSurface({ surfaceId: sourceSurfaceId });
      assignMissingIds(sourceSurface);
      testCase.populate(sourceSurface);

      const slideshowDoc = createScaffoldDocumentContent({
        mode: "slideshow",
        surfaceId: createEmbeddedNodeId(),
        initialCourseSectionTitle: "Section 1",
      });
      requireSurfaceFixtureValue(
        requireSurfaceFixtureValue(requireSurfaceFixtureValue(slideshowDoc.content)[0]).content,
      )[1] = sourceSurface;
      assignMissingIds(slideshowDoc);

      const editor = new Editor({
        extensions: createCourseDocumentAuthoringExtensions({
          editable: true,
          composition: application.authoring,
        }),
        content: slideshowDoc,
      });

      try {
        const duplicated = editor.commands.applyCourseStructureCommand({
          type: "surface.duplicate",
          surfaceId: sourceSurfaceId,
        });
        expect(duplicated, `Expected duplicate to succeed for ${testCase.variantId}`).toBe(true);

        const docJson = editor.getJSON();
        const surfaces = (
          requireSurfaceFixtureValue(requireSurfaceFixtureValue(docJson.content)[0]).content ?? []
        ).filter((node) => node.type === "surface");
        expect(surfaces).toHaveLength(2);
        const [firstSurface, secondSurface] = surfaces;
        testCase.verifyCopy(
          requireSurfaceFixtureValue(firstSurface),
          requireSurfaceFixtureValue(secondSurface),
        );

        const projected = prepareLearnerContent(ScaffoldDocumentContentSchema.parse(docJson), {
          capabilities: envState.capabilities,
          authoringSchema: envState.schema,
        });
        expect(projected.isOk(), `Expected projection to succeed for ${testCase.variantId}`).toBe(
          true,
        );
        if (projected.isOk()) {
          expect(projected.value.assessmentTargets).toHaveLength(2);
          expect(
            requireSurfaceFixtureValue(projected.value.assessmentTargets[0]).targetId,
          ).not.toBe(requireSurfaceFixtureValue(projected.value.assessmentTargets[1]).targetId);
        }
      } finally {
        editor.destroy();
      }
    }
  });
});
