import { requireSurfaceFixtureRecord } from "../testing/surface-fixture-values";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vite-plus/test";

import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  applyConfigurationDraft,
  readConfigurationDraft,
} from "@/editor/configuration/configuration-access";
import { SurfaceSettingsSchema } from "@/schemas/course-document";

import { slideCategoriseQuestionSurfaceDefinition } from "../model/templates/assessment/slide-categorise-question";
import { slideDragDropQuestionSurfaceDefinition } from "../model/templates/assessment/slide-drag-drop-question";
import { slideDropdownQuestionSurfaceDefinition } from "../model/templates/assessment/slide-dropdown-question";
import { slideFillBlanksQuestionSurfaceDefinition } from "../model/templates/assessment/slide-fill-blanks-question";
import { slideImageHotspotQuestionSurfaceDefinition } from "../model/templates/assessment/slide-image-hotspot-question";
import { slideMatchingQuestionSurfaceDefinition } from "../model/templates/assessment/slide-matching-question";
import { slideMultipleChoiceQuestionSurfaceDefinition } from "../model/templates/assessment/slide-multiple-choice-question";
import { slideMultiselectQuestionSurfaceDefinition } from "../model/templates/assessment/slide-multiselect-question";
import { slideQuizSurfaceDefinition } from "../model/templates/assessment/slide-quiz";
import { slideSequencingQuestionSurfaceDefinition } from "../model/templates/assessment/slide-sequencing-question";
import { slideCoverSurfaceDefinition } from "../model/templates/slide-cover";
import { slideCategoriseQuestionSurfaceConfiguration } from "../variants/slide-categorise-question/binding";
import { slideDragDropQuestionSurfaceConfiguration } from "../variants/slide-drag-drop-question/binding";
import { slideDropdownQuestionSurfaceConfiguration } from "../variants/slide-dropdown-question/binding";
import { slideFillBlanksQuestionSurfaceConfiguration } from "../variants/slide-fill-blanks-question/binding";
import { slideImageHotspotQuestionSurfaceConfiguration } from "../variants/slide-image-hotspot-question/binding";
import { slideMatchingQuestionSurfaceConfiguration } from "../variants/slide-matching-question/binding";
import { slideMultipleChoiceQuestionSurfaceConfiguration } from "../variants/slide-multiple-choice-question/binding";
import { slideMultiselectQuestionSurfaceConfiguration } from "../variants/slide-multiselect-question/binding";
import { slideQuizSurfaceConfiguration } from "../variants/slide-quiz/binding";
import { slideSequencingQuestionSurfaceConfiguration } from "../variants/slide-sequencing-question/binding";
import { requireFixedQuestionDefinition } from "./assessment-surface-draft";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const QUESTION_ID = EmbeddedNodeIdSchema.parse("target000001");

const { schema } = getCourseDocumentAuthoringEnvironmentState(
  createCourseDocumentAuthoringEnvironment({
    composition: createCoreScaffoldAuthoringComposition(),
  }),
);

const ASSESSMENT_SURFACE_BINDINGS = [
  {
    definition: slideCategoriseQuestionSurfaceDefinition,
    configuration: slideCategoriseQuestionSurfaceConfiguration,
  },
  {
    definition: slideDragDropQuestionSurfaceDefinition,
    configuration: slideDragDropQuestionSurfaceConfiguration,
  },
  {
    definition: slideDropdownQuestionSurfaceDefinition,
    configuration: slideDropdownQuestionSurfaceConfiguration,
  },
  {
    definition: slideFillBlanksQuestionSurfaceDefinition,
    configuration: slideFillBlanksQuestionSurfaceConfiguration,
  },
  {
    definition: slideImageHotspotQuestionSurfaceDefinition,
    configuration: slideImageHotspotQuestionSurfaceConfiguration,
  },
  {
    definition: slideMatchingQuestionSurfaceDefinition,
    configuration: slideMatchingQuestionSurfaceConfiguration,
  },
  {
    definition: slideMultipleChoiceQuestionSurfaceDefinition,
    configuration: slideMultipleChoiceQuestionSurfaceConfiguration,
  },
  {
    definition: slideMultiselectQuestionSurfaceDefinition,
    configuration: slideMultiselectQuestionSurfaceConfiguration,
  },
  {
    definition: slideQuizSurfaceDefinition,
    configuration: slideQuizSurfaceConfiguration,
  },
  {
    definition: slideSequencingQuestionSurfaceDefinition,
    configuration: slideSequencingQuestionSurfaceConfiguration,
  },
] as const;

function createSurfaceState(
  surfaceJson: ReturnType<typeof slideQuizSurfaceDefinition.createSurface>,
) {
  const firstChild = surfaceJson.content?.[0];
  const surfaceWithQuestionId = firstChild
    ? {
        ...surfaceJson,
        content: [
          {
            ...firstChild,
            attrs: { ...firstChild.attrs, id: QUESTION_ID },
          },
          ...(surfaceJson.content?.slice(1) ?? []),
        ],
      }
    : surfaceJson;

  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: createEmbeddedNodeId(), mode: "slideshow" },
        content: [surfaceWithQuestionId],
      },
    ],
  });
  return EditorState.create({ doc, schema });
}

describe("assessment slide variant bindings", () => {
  it.each(ASSESSMENT_SURFACE_BINDINGS)(
    "reads and applies question and surface region settings for $definition.id",
    ({ definition, configuration }) => {
      const state = createSurfaceState(definition.createSurface({ surfaceId: SURFACE_ID }));
      const target = resolveStableNode(state.doc, { id: SURFACE_ID, nodeType: "surface" });
      if (target.status !== "ready") {
        throw new Error(`Expected surface "${definition.id}" target.`);
      }

      const initialDraft = requireSurfaceFixtureRecord(
        readConfigurationDraft({ definition: configuration, target }),
      );
      expect(initialDraft["surface"]).toEqual({
        header: { enabled: false },
        footer: { enabled: false },
      });

      const applied = applyConfigurationDraft({
        definition: configuration,
        tr: state.tr,
        target,
        value: {
          question: { ...requireSurfaceFixtureRecord(initialDraft["question"]), isGraded: false },
          surface: {
            header: { enabled: true },
            footer: { enabled: false },
          },
        },
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;

      const updatedTarget = resolveStableNode(applied.tr.doc, {
        id: SURFACE_ID,
        nodeType: "surface",
      });
      if (updatedTarget.status !== "ready") {
        throw new Error(`Expected updated surface "${definition.id}" target.`);
      }
      const updatedDraft = requireSurfaceFixtureRecord(
        readConfigurationDraft({
          definition: configuration,
          target: updatedTarget,
        }),
      );
      expect(requireSurfaceFixtureRecord(updatedDraft["question"])["isGraded"]).toBe(false);
      expect(updatedDraft["surface"]).toEqual({
        header: { enabled: true },
        footer: { enabled: false },
      });
      expect(updatedTarget.node.firstChild?.type.name).toBe("surface_header");
    },
  );

  it("returns a typed invalid draft issue without throwing", () => {
    const state = createSurfaceState(
      slideQuizSurfaceDefinition.createSurface({ surfaceId: SURFACE_ID }),
    );
    const target = resolveStableNode(state.doc, { id: SURFACE_ID, nodeType: "surface" });
    if (target.status !== "ready") throw new Error("Expected slide-quiz target.");

    const result = applyConfigurationDraft({
      definition: slideQuizSurfaceConfiguration,
      tr: state.tr,
      target,
      value: { question: {}, surface: { header: { enabled: "not-a-boolean" } } },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issue.code).toBe("invalid_assessment_surface_configuration");
  });

  it("keeps broken surface-owner and fixed-child invariants observable as throws", () => {
    expect(() =>
      requireFixedQuestionDefinition({
        id: "broken-surface",
        settingsSchema: SurfaceSettingsSchema,
        structurePolicy: { fixedChildren: [] },
      }),
    ).toThrow(
      'Assessment Surface "broken-surface" must register exactly one fixed question child.',
    );

    const coverState = createSurfaceState(
      slideCoverSurfaceDefinition.createSurface({ surfaceId: SURFACE_ID }),
    );
    const coverTarget = resolveStableNode(coverState.doc, { id: SURFACE_ID, nodeType: "surface" });
    if (coverTarget.status !== "ready") throw new Error("Expected slide-cover target.");

    expect(() =>
      readConfigurationDraft({
        definition: slideQuizSurfaceConfiguration,
        target: coverTarget,
      }),
    ).toThrow('Assessment Surface configuration for "slide-quiz" cannot read "slide-cover".');
  });
});
