import {
  ListBulletsIcon as ListBullets,
  RadioButtonIcon as RadioButton,
  SquaresFourIcon as SquaresFour,
} from "@phosphor-icons/react";
import {
  McqPrivateAssessmentSchema,
  McqSettingsSchema,
  type McqChoiceLayout,
} from "@scaffold/contracts";

import {
  assessmentShellPlaceholders,
  selectableChoicePlaceholders,
} from "@/editor/blocks/assessment/shared/nodes/assessment-placeholders";
import { pageAssessmentExperience } from "@/editor/assessment/shared/model/assessment-capability";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createAssessmentConfiguration } from "@/editor/configuration/assessment-configuration";
import type { ConfigurationControlDescriptor } from "@/editor/configuration/definition";
import { defineAssessmentCapability, defineBlock } from "@/editor/blocks/block-definition";
import { assessmentControlDefinition } from "@/editor/assessment/shared/model/assessment-control-definition";
import {
  mcqResponseCodec,
  projectMcqAssessment,
  projectMcqInteraction,
  projectMcqLearnerNode,
  projectMcqSettings,
} from "@/editor/assessment/mcq/assessment";

export const MCQ_BLOCK_ID = "mcq";
export const VISUAL_SINGLE_CHOICE_VARIANT_ID = "visual-single-choice";

function createMcqInsertContent(options: { choiceLayout: McqChoiceLayout; title: string }) {
  const firstChoiceId = createEmbeddedNodeId();
  const secondChoiceId = createEmbeddedNodeId();

  return {
    type: "mcq",
    attrs: {
      id: createEmbeddedNodeId(),
      settings: McqSettingsSchema.parse({ choiceLayout: options.choiceLayout }),
      assessment: McqPrivateAssessmentSchema.parse({
        correctOptionId: firstChoiceId,
      }),
    },
    content: [
      {
        type: "assessment_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: options.title }] }],
      },
      {
        type: "assessment_instructions",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Choose one" }] }],
      },
      { type: "assessment_prompt", content: [{ type: "paragraph" }] },
      {
        type: "assessment_choices_group",
        content: [
          {
            type: "selectable_choice",
            attrs: { id: firstChoiceId },
            content: [
              {
                type: "selectable_choice_body",
                content: [{ type: "paragraph" }],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: { id: secondChoiceId },
            content: [
              {
                type: "selectable_choice_body",
                content: [{ type: "paragraph" }],
              },
            ],
          },
        ],
      },
      {
        type: "assessment_actions_group",
        content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
      },
    ],
  };
}

export const mcqConfiguration = createAssessmentConfiguration({
  schema: McqSettingsSchema,
  title: "Multiple choice settings",
  defaultOpenSections: ["scoring"],
  sections: [
    { id: "scoring", title: "Scoring" },
    { id: "attempts", title: "Attempts" },
    { id: "presentation", title: "Presentation" },
  ],
  controls: [
    {
      kind: "number",
      name: "points",
      label: "Points",
      description: "Set the score value for this question.",
      min: 0,
      step: 1,
      integer: true,
      placement: { sheet: { section: "scoring" } },
    },
    {
      kind: "number",
      name: "maxAttempts",
      label: "Max attempts",
      description: "Leave blank to allow unlimited attempts.",
      min: 1,
      step: 1,
      integer: true,
      emptyValue: null,
      placement: { sheet: { section: "attempts" } },
    },
    {
      kind: "select",
      name: "choiceLayout",
      label: "Choice layout",
      description: "Present choices as a stacked list or responsive visual cards.",
      options: [
        { value: "list", label: "List", icon: ListBullets },
        { value: "visual-cards", label: "Visual cards", icon: SquaresFour },
      ],
      placement: { sheet: { section: "presentation" } },
    },
    {
      kind: "text",
      name: "legend",
      label: "Accessible response label",
      description:
        "Used as the answer area label for assistive technology. Leave blank when the prompt already describes the expected response.",
      placement: { sheet: { section: "presentation" } },
    },
  ] satisfies ConfigurationControlDescriptor[],
});

export const mcqBlockDefinition = defineBlock({
  nodeType: "mcq",
  title: "Multiple choice",
  control: assessmentControlDefinition,
  boundedPlacement: "fill",
  configuration: mcqConfiguration,
  placeholders: {
    ...assessmentShellPlaceholders,
    ...selectableChoicePlaceholders,
  },
  capabilities: {
    assessment: defineAssessmentCapability({
      interactionKind: "single-select",
      experience: pageAssessmentExperience,
      response: mcqResponseCodec,
      projection: {
        projectInteraction: projectMcqInteraction,
        projectAssessment: projectMcqAssessment,
        projectSettings: projectMcqSettings,
        projectLearnerNode: projectMcqLearnerNode,
      },
    }),
  },
  frame: {
    preserveAspectRatio: false,
    resizable: true,
    resizeMode: "responsive",
  },
  insert: {
    id: MCQ_BLOCK_ID,
    category: "assessment",
    title: "Multiple choice",
    description: "A question with one correct answer",
    icon: RadioButton,
    keywords: ["quiz", "question", "radio"],
    content: () =>
      createMcqInsertContent({
        choiceLayout: "list",
        title: "Multiple choice",
      }),
    variants: [
      {
        id: VISUAL_SINGLE_CHOICE_VARIANT_ID,
        title: "Visual single choice",
        description: "A single-choice question with visual option cards",
        keywords: ["visual", "cards", "image", "picture", "choice", "mcq", "quiz", "question"],
        content: () =>
          createMcqInsertContent({
            choiceLayout: "visual-cards",
            title: "Visual single choice",
          }),
      },
    ],
  },
});
