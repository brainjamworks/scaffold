// @vitest-environment happy-dom

import { parseAssessmentFixtureDocument } from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { ScaffoldDocumentContentSchema, McqPrivateAssessmentSchema } from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  AssessmentTargetContractSchema,
  McqSettingsSchema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
  SingleSelectAssessmentSchema,
  SingleSelectResponseSchema,
  type AssessmentResult,
  type AssessmentTargetContract,
} from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { projectLearnerPublication } from "@/authoring/publication/document-projection";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import {
  canonicalizeAuthoringDocument,
  documentCapabilityLookupsFromCapabilities,
} from "@/document/model/establishment";
import { cloneJsonWithNewStableIds } from "@/document/model/identity/clone-with-new-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { AssessmentPort, MediaPort } from "@/host/ports";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { createBlockInsertActions } from "@/editor/insertion/block-insert-action";
import { MoveContainedAfterTarget } from "@/editor/movement/model/movement-intents";
import { resolveMovementNodeContext } from "@/editor/movement/model/movement-policy";
import { ContainedMovementTarget } from "@/editor/movement/model/movement-target";
import { applyContainedMovementIntent } from "@/editor/movement/prosemirror/commands";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";

import { AssessmentActionsGroupNode } from "../shared/nodes/assessment-actions-group";
import { AssessmentChoicesGroupNode } from "../shared/nodes/assessment-choices-group";
import { AssessmentHintNode } from "../shared/nodes/assessment-hint";
import { AssessmentHintsGroupNode } from "../shared/nodes/assessment-hints-group";
import { AssessmentInstructionsNode } from "../shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "../shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "../shared/nodes/assessment-summary-feedback";
import { AssessmentTitleNode } from "../shared/nodes/assessment-title";
import {
  SelectableChoiceBodyNode,
  setSelectableChoiceMedia,
} from "../shared/nodes/selectable-choice";
import { SelectableChoiceAuthoringNode } from "../shared/nodes/selectable-choice-authoring";

import { McqAuthoringExtension } from "./mcq-authoring-extension";
import {
  MCQ_BLOCK_ID,
  VISUAL_SINGLE_CHOICE_VARIANT_ID,
  mcqBlockDefinition,
} from "./mcq-definition";

const TEST_IMAGE_A = "https://images.example.test/parallel-circuit.png";
const TEST_IMAGE_B = "https://images.example.test/series-circuit.png";
const TEST_IMAGE_C = "https://images.example.test/open-switch.png";
const ARTIFACT_ID = "artifact-visual-mcq";

const app = createScaffoldApplication();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function richFeedback(text: string) {
  return {
    kind: "rich-text" as const,
    document: {
      type: "doc" as const,
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
  };
}

function createVisualSingleChoiceBlock(
  options: {
    blockId?: string;
    choiceIds?: [string, string, string];
    maxAttempts?: number | null;
    showAnswer?: boolean;
    includeManagedMedia?: boolean;
  } = {},
): JSONContent {
  const [choiceA, choiceB, choiceC] = options.choiceIds ?? [
    "choice_vis01",
    "choice_vis02",
    "choice_vis03",
  ];
  return {
    type: "mcq",
    attrs: {
      id: options.blockId ?? "mcq___vis001",
      settings: McqSettingsSchema.parse({
        choiceLayout: "visual-cards",
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: options.showAnswer ?? true,
        points: 2,
        maxAttempts: options.maxAttempts === undefined ? 2 : options.maxAttempts,
      }),
      assessment: {
        correctOptionId: choiceB,
        feedbackByOptionId: {
          [choiceA]: richFeedback("Series circuits split voltage across lamps."),
          [choiceB]: richFeedback("Parallel branches each receive full source voltage."),
          [choiceC]: richFeedback("An open switch stops current completely."),
        },
        summaryFeedback: richFeedback("Trace the current paths from the battery."),
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: "title_vis001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "tpara_vis001" },
            content: [{ type: "text", text: "Visual single choice" }],
          },
        ],
      },
      {
        type: "assessment_instructions",
        attrs: { id: "instr_vis001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ipara_vis001" },
            content: [{ type: "text", text: "Choose one diagram" }],
          },
        ],
      },
      {
        type: "assessment_prompt",
        attrs: { id: "prmpt_vis001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ppara_vis001" },
            content: [{ type: "text", text: "Which circuit wires both lamps in parallel?" }],
          },
        ],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: "group_vis001" },
        content: [
          {
            type: "selectable_choice",
            attrs: {
              id: choiceA,
              media: { mode: "external", src: TEST_IMAGE_B, alt: "Series circuit diagram" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_vis001" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "cpara_vis001" },
                    content: [{ type: "text", text: "Series circuit" }],
                  },
                ],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: {
              id: choiceB,
              media: options.includeManagedMedia
                ? { mode: "managed", mediaId: "media-parallel-1", alt: "Parallel circuit diagram" }
                : { mode: "external", src: TEST_IMAGE_A, alt: "Parallel circuit diagram" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_vis002" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "cpara_vis002" },
                    content: [{ type: "text", text: "Parallel circuit" }],
                  },
                ],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: {
              id: choiceC,
              media: { mode: "external", src: TEST_IMAGE_C, alt: "Open switch diagram" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_vis003" },
                // Empty prose verifies alt-text fallback in projected labels and accessible names.
                content: [{ type: "paragraph", attrs: { id: "cpara_vis003" } }],
              },
            ],
          },
        ],
      },
      {
        type: "assessment_actions_group",
        attrs: { id: "actns_vis001" },
        content: [
          { type: "assessment_hints_group", attrs: { id: "hints_vis001" } },
          { type: "assessment_summary_feedback", attrs: { id: "sfbck_vis001" } },
        ],
      },
    ],
  };
}

function wrapInPageDocument(blocks: JSONContent[]): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId: "surfaceVis01" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Missing page surface");
  surface.content = blocks;
  return doc;
}

function containedTarget(editor: Editor, pos: number): ContainedMovementTarget {
  const context = resolveMovementNodeContext(editor.state.doc, pos);
  if (!context) throw new Error(`No movement context at ${pos}`);
  return new ContainedMovementTarget(context, {
    bottom: 100,
    height: 80,
    left: 20,
    right: 420,
    top: 20,
    width: 400,
  });
}

function makeAuthoringEditor(content: JSONContent) {
  return new Editor({
    editable: true,
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      createScaffoldCapabilitiesStorageExtension(app.capabilities),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([mcqBlockDefinition.nodeType]),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      AssessmentChoicesGroupNode,
      AssessmentActionsGroupNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      SelectableChoiceBodyNode,
      SelectableChoiceAuthoringNode,
      McqAuthoringExtension,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
    ],
    content,
  });
}

function createSingleSelectTestPort(targets: AssessmentTargetContract[]): {
  port: AssessmentPort;
  submissions: Array<{ targetId: string; optionId: string | null }>;
} {
  const targetsById = new Map(targets.map((target) => [target.targetId, target]));
  const attemptsByTarget = new Map<string, number>();
  const submissions: Array<{ targetId: string; optionId: string | null }> = [];

  const gradeSingleSelect = (
    target: AssessmentTargetContract,
    optionId: string | null,
  ): AssessmentResult => {
    if (target.interaction.kind !== "single-select" || target.assessment.kind !== "single-select") {
      throw new Error("Expected single-select target");
    }
    const correctOptionId = target.assessment.correctOptionId;
    const isCorrect = Boolean(correctOptionId && optionId === correctOptionId);
    const items: AssessmentResult["items"] = {};
    for (const option of target.interaction.options) {
      const expected = option.id === correctOptionId;
      const given = option.id === optionId;
      const feedback = target.assessment.feedbackByOptionId[option.id];
      items[option.id] = {
        correct: given && expected,
        expected,
        given,
        ...(feedback ? { feedback } : {}),
      };
    }
    return {
      isCorrect,
      score: { scaled: isCorrect ? 1 : 0, raw: isCorrect ? 1 : 0, min: 0, max: 1 },
      feedback: target.assessment.summaryFeedback ?? null,
      items,
    };
  };

  const port: AssessmentPort = {
    type: "runtime",
    async submit(request) {
      const target = targetsById.get(request.targetId);
      if (!target) throw new Error(`Unknown target ${request.targetId}`);
      const canonical = SingleSelectResponseSchema.parse(request.response);
      const currentAttempts = attemptsByTarget.get(request.targetId) ?? 0;
      const maxAttempts = target.settings.maxAttempts;
      if (maxAttempts !== null && currentAttempts >= maxAttempts) {
        throw new Error("maximum attempts exceeded");
      }
      const nextAttemptNumber = currentAttempts + 1;
      attemptsByTarget.set(request.targetId, nextAttemptNumber);
      submissions.push({ targetId: request.targetId, optionId: canonical.optionId });
      const submissionResult = gradeSingleSelect(target, canonical.optionId);
      return {
        problem: {
          response: canonical,
          submitted: true,
          attemptNumber: nextAttemptNumber,
          hintsShown: 0,
          checkResult: null,
          submissionResult,
        },
      };
    },
    async revealAnswer(request) {
      const target = targetsById.get(request.targetId);
      if (!target || !target.settings.showAnswer) {
        throw new Error("answer reveal disabled");
      }
      const attempts = attemptsByTarget.get(request.targetId) ?? 0;
      if (attempts < 1) {
        throw new Error("answer reveal unavailable");
      }
      return {
        answerKey: SingleSelectAssessmentSchema.parse(target.assessment),
      };
    },
  };

  return { port, submissions };
}

describe("Visual Single-Choice case study (MCQ view + template)", () => {
  it("exposes visual-single-choice as a variant of mcq without creating a new assessment kind", () => {
    const actions = createBlockInsertActions(builtInBlockRegistry.definitions);
    const visualVariant = actions.find((action) => action.id === VISUAL_SINGLE_CHOICE_VARIANT_ID);

    expect(visualVariant).toBeDefined();
    expect(visualVariant?.variantOf).toBe(MCQ_BLOCK_ID);
    expect(visualVariant?.nodeType).toBe("mcq");
    expect(visualVariant?.category).toBe("assessment");

    const insertedA = requirePresent(visualVariant).content() as JSONContent;
    const insertedB = requirePresent(visualVariant).content() as JSONContent;

    expect(insertedA.type).toBe("mcq");
    expect(insertedA.attrs?.["settings"]).toMatchObject({
      choiceLayout: "visual-cards",
      feedbackMode: "on_submit",
      isGraded: true,
      showAnswer: true,
    });
    expect(insertedA.attrs?.["id"]).not.toBe(insertedB.attrs?.["id"]);
    expect(mcqBlockDefinition.capabilities?.assessment?.interactionKind).toBe("single-select");
  });

  it("supports editing visual media, switching layout, and round-tripping v6 save/reopen", async () => {
    const editor = makeAuthoringEditor({
      type: "doc",
      content: [createVisualSingleChoiceBlock()],
    });
    const mediaPort: MediaPort = {
      upload: vi.fn(),
      list: vi.fn(async () => []),
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
    };

    render(
      <ScaffoldServicesProvider ports={{ media: mediaPort }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-mcq-choice-layout="visual-cards"]')).not.toBeNull();
      expect(
        document.querySelector(
          '[data-slot="assessment-choices-group"][data-choice-layout="visual-cards"]',
        ),
      ).not.toBeNull();
    });

    // Update choice 1 media via helper (managed media), then remove choice 3 media.
    let choice1Pos = -1;
    let choice3Pos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "selectable_choice" && node.attrs["id"] === "choice_vis01") {
        choice1Pos = pos;
      }
      if (node.type.name === "selectable_choice" && node.attrs["id"] === "choice_vis03") {
        choice3Pos = pos;
      }
      return true;
    });
    expect(choice1Pos).toBeGreaterThan(-1);
    expect(choice3Pos).toBeGreaterThan(-1);

    expect(
      setSelectableChoiceMedia(editor, choice1Pos, {
        mode: "managed",
        mediaId: "managed-updated-1",
        alt: "Updated circuit diagram",
      }),
    ).toBe(true);
    expect(setSelectableChoiceMedia(editor, choice3Pos, null)).toBe(true);

    // Save/reopen round-trip inside a public v6 courseDocument JSON payload.
    const rawAuthorJson = editor.getJSON() as JSONContent;
    const savedDoc = wrapInPageDocument([requirePresent(requirePresent(rawAuthorJson.content)[0])]);
    expect(savedDoc.content?.[0]?.attrs?.["schemaVersion"]).toBe(SCAFFOLD_DOCUMENT_FORMAT_VERSION);
    const serialized = JSON.stringify(savedDoc);
    const reopenedDoc = parseAssessmentFixtureDocument(serialized);
    const reopenedMcq = reopenedDoc.content?.[0]?.content?.[0]?.content?.[0];
    expect(reopenedMcq?.attrs?.["settings"]).toMatchObject({ choiceLayout: "visual-cards" });

    const reopenedEditor = makeAuthoringEditor({
      type: "doc",
      content: [requirePresent(reopenedMcq)],
    });
    const reopenedJson = reopenedEditor.getJSON() as JSONContent;
    const reopenedChoices = reopenedJson.content?.[0]?.content?.[3]?.content ?? [];
    expect(reopenedChoices[0]?.attrs?.["media"]).toEqual({
      mode: "managed",
      mediaId: "managed-updated-1",
      alt: "Updated circuit diagram",
    });
    expect(reopenedChoices[1]?.attrs?.["media"]).toEqual({
      mode: "external",
      src: TEST_IMAGE_A,
      alt: "Parallel circuit diagram",
    });
    expect(reopenedChoices[2]?.attrs?.["media"]).toBeNull();

    reopenedEditor.destroy();
    editor.destroy();
  });

  it("canonicalizes and runs prepareLearnerContent on raw editor.getJSON() without stringify for ordinary MCQ, multiselect, visual cards, and removed images", () => {
    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({
        composition: app.authoring,
      }),
    );
    const ordinaryMcq = requirePresent(mcqBlockDefinition.insert).content() as JSONContent;
    const visualMcq = createVisualSingleChoiceBlock({
      blockId: "mcq___raw001",
      includeManagedMedia: true,
    });
    const multiselectBlock: JSONContent = {
      type: "multiselect",
      attrs: {
        id: "multi_raw001",
        settings: {
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          points: 1,
          maxAttempts: null,
          maxSelect: null,
        },
        assessment: {
          correctOptionIds: ["msOpt_000001"],
          feedbackByOptionId: {},
          summaryFeedback: null,
        },
      },
      content: [
        {
          type: "assessment_title",
          attrs: { id: "msTit_000001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "msTp__000001" },
              content: [{ type: "text", text: "Multiselect" }],
            },
          ],
        },
        {
          type: "assessment_instructions",
          attrs: { id: "msIns_000001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "msIp__000001" },
              content: [{ type: "text", text: "Choose all that apply" }],
            },
          ],
        },
        {
          type: "assessment_prompt",
          attrs: { id: "msPrm_000001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "msPp__000001" },
              content: [{ type: "text", text: "Select all prime numbers" }],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: "msGrp_000001" },
          content: [
            {
              type: "selectable_choice",
              attrs: { id: "msOpt_000001" },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: "msCb__000001" },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: "msCp__000001" },
                      content: [{ type: "text", text: "2" }],
                    },
                  ],
                },
              ],
            },
            {
              type: "selectable_choice",
              attrs: { id: "msOpt_000002" },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: "msCb__000002" },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: "msCp__000002" },
                      content: [{ type: "text", text: "4" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "assessment_actions_group",
          attrs: { id: "msAct_000001" },
          content: [
            { type: "assessment_hints_group", attrs: { id: "msHnt_000001" } },
            { type: "assessment_summary_feedback", attrs: { id: "msSfb_000001" } },
          ],
        },
      ],
    };

    const fullEditor = new Editor({
      editable: true,
      extensions: [...authoringEnv.extensions],
      content: wrapInPageDocument([visualMcq, multiselectBlock]),
    });

    try {
      // Insert ordinary MCQ via a real editor transaction so UniqueID populates every child node id.
      const insertPos = fullEditor.state.doc.content.size - 2;
      expect(fullEditor.commands.insertContentAt(insertPos, ordinaryMcq)).toBe(true);

      // Remove an image on choice_vis03 to prove cleared media stays JSON-safe null (never undefined).
      let choice3Pos = -1;
      fullEditor.state.doc.descendants((node, pos) => {
        if (node.type.name === "selectable_choice" && node.attrs["id"] === "choice_vis03") {
          choice3Pos = pos;
        }
        return true;
      });
      expect(choice3Pos).toBeGreaterThan(-1);
      expect(setSelectableChoiceMedia(fullEditor, choice3Pos, null)).toBe(true);

      // Use raw editor.getJSON() directly (NO JSON.stringify, NO injected status: "supported").
      const rawDoc = fullEditor.getJSON() as JSONContent;
      const lookups = documentCapabilityLookupsFromCapabilities(app.capabilities);

      const canonicalized = canonicalizeAuthoringDocument({
        workingDocument: rawDoc,
        capabilities: lookups,
        authoringSchema: fullEditor.schema,
      });
      if (canonicalized.status !== "ready") {
        throw new Error(
          `Expected canonicalized ready document, got: ${JSON.stringify(canonicalized)}`,
        );
      }

      const prepared = prepareLearnerContent(ScaffoldDocumentContentSchema.parse(rawDoc), {
        capabilities: lookups,
        authoringSchema: fullEditor.schema,
      });
      expect(prepared.isOk()).toBe(true);
      if (prepared.isErr()) {
        throw new Error(`Expected prepareLearnerContent ok, got ${JSON.stringify(prepared.error)}`);
      }
      expect(prepared.value.assessmentTargets).toHaveLength(3);
      const visualTarget = prepared.value.assessmentTargets.find(
        (target) => target.targetId === "mcq___raw001",
      );
      expect(visualTarget?.interaction.kind).toBe("single-select");
      expect(JSON.stringify(prepared.value.learnerContent)).not.toContain("correctOptionId");
      expect(JSON.stringify(prepared.value.learnerContent)).toContain("visual-cards");
    } finally {
      fullEditor.destroy();
    }
  });

  it("preserves option identity, media, correct answer, and private feedback across choice reorder", () => {
    const editor = makeAuthoringEditor({
      type: "doc",
      content: [createVisualSingleChoiceBlock()],
    });

    let choiceAPos = -1;
    let choiceCPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "selectable_choice" && node.attrs["id"] === "choice_vis01") {
        choiceAPos = pos;
      }
      if (node.type.name === "selectable_choice" && node.attrs["id"] === "choice_vis03") {
        choiceCPos = pos;
      }
      return true;
    });

    const moved = applyContainedMovementIntent(
      editor,
      choiceAPos,
      new MoveContainedAfterTarget(containedTarget(editor, choiceCPos)),
    );
    expect(moved).toBe(true);

    const reorderedDoc = editor.getJSON() as JSONContent;
    const reorderedMcq = requirePresent(requirePresent(reorderedDoc.content)[0]);
    const reorderedChoices = reorderedMcq.content?.[3]?.content ?? [];
    expect(reorderedChoices.map((choice: JSONContent) => choice.attrs?.["id"])).toEqual([
      "choice_vis02",
      "choice_vis03",
      "choice_vis01",
    ]);
    expect(reorderedChoices[0]?.attrs?.["media"]).toEqual({
      mode: "external",
      src: TEST_IMAGE_A,
      alt: "Parallel circuit diagram",
    });
    expect(reorderedChoices[2]?.attrs?.["media"]).toEqual({
      mode: "external",
      src: TEST_IMAGE_B,
      alt: "Series circuit diagram",
    });

    const publication = projectLearnerPublication(
      { status: "supported", canonicalDocument: wrapInPageDocument([reorderedMcq]) },
      builtInBlockRegistry,
      builtInSurfaceVariantRegistry,
    );
    expect(publication.status).toBe("supported");
    if (publication.status !== "supported") return;

    const target = requirePresent(publication.assessmentTargets[0]);
    expect(AssessmentTargetContractSchema.parse(target)).toEqual(target);
    expect(target.interaction).toEqual({
      kind: "single-select",
      options: [
        { id: "choice_vis02", label: "Parallel circuit" },
        { id: "choice_vis03", label: "Open switch diagram" },
        { id: "choice_vis01", label: "Series circuit" },
      ],
    });
    expect(target.assessment).toMatchObject({
      kind: "single-select",
      correctOptionId: "choice_vis02",
    });

    editor.destroy();
  });

  it("redacts private answer key and feedback from learner projection while keeping visual cards", () => {
    const authorDoc = wrapInPageDocument([createVisualSingleChoiceBlock()]);
    const publication = projectLearnerPublication(
      { status: "supported", canonicalDocument: authorDoc },
      builtInBlockRegistry,
      builtInSurfaceVariantRegistry,
    );

    expect(publication.status).toBe("supported");
    if (publication.status !== "supported") return;

    const learnerJson = JSON.stringify(publication.learnerContent);
    expect(learnerJson).not.toContain("correctOptionId");
    expect(learnerJson).not.toContain("feedbackByOptionId");
    expect(learnerJson).not.toContain("Parallel branches each receive full source voltage.");
    expect(learnerJson).not.toContain("Series circuits split voltage across lamps.");
    expect(learnerJson).not.toContain("Trace the current paths from the battery.");
    expect(learnerJson).not.toContain("Private author summary prose");

    // Public visual settings and media stay intact in learnerContent.
    expect(learnerJson).toContain("visual-cards");
    expect(learnerJson).toContain(TEST_IMAGE_A);
    expect(learnerJson).toContain("Open switch diagram");

    // Target settings stay canonical (presentation choiceLayout stays out of AssessmentTargetSettings).
    const target = requirePresent(publication.assessmentTargets[0]);
    expect(target.blockType).toBe("mcq");
    expect(target.interaction.kind).toBe("single-select");
    expect(target.settings).not.toHaveProperty("choiceLayout");
    expect(AssessmentTargetContractSchema.parse(target)).toEqual(target);
  });

  it("duplicates visual single-choice placements with independent IDs, media, and answer keys", () => {
    const original = createVisualSingleChoiceBlock({ blockId: "mcq___orig01" });
    const duplicate = cloneJsonWithNewStableIds(original, {
      identityRewrites: app.capabilities.contentIdentity.rewrites,
    });

    expect(duplicate.attrs?.["id"]).not.toBe(original.attrs?.["id"]);
    expect(duplicate.attrs?.["settings"]).toEqual(original.attrs?.["settings"]);

    const origChoiceIds = (original.content?.[3]?.content ?? []).map((c) =>
      String(c.attrs?.["id"]),
    );
    const dupChoiceIds = (duplicate.content?.[3]?.content ?? []).map((c) =>
      String(c.attrs?.["id"]),
    );
    expect(dupChoiceIds).toHaveLength(3);
    for (const id of dupChoiceIds) {
      expect(origChoiceIds).not.toContain(id);
    }
    expect(duplicate.content?.[3]?.content?.[1]?.attrs?.["media"]).toEqual(
      original.content?.[3]?.content?.[1]?.attrs?.["media"],
    );

    const dupAssessment = McqPrivateAssessmentSchema.parse(duplicate.attrs?.["assessment"]);
    expect(dupAssessment.correctOptionId).toBe(dupChoiceIds[1]);
    expect(Object.keys(dupAssessment.feedbackByOptionId).sort()).toEqual([...dupChoiceIds].sort());

    const publication = projectLearnerPublication(
      { status: "supported", canonicalDocument: wrapInPageDocument([original, duplicate]) },
      builtInBlockRegistry,
      builtInSurfaceVariantRegistry,
    );
    expect(publication.status).toBe("supported");
    if (publication.status !== "supported") return;
    expect(publication.assessmentTargets).toHaveLength(2);
    expect(requirePresent(publication.assessmentTargets[0]).targetId).not.toBe(
      requirePresent(publication.assessmentTargets[1]).targetId,
    );
  });

  it("handles wrong answer, retry to right answer, exhausted attempts, private feedback gating, and independent duplicate placements in learner runtime", async () => {
    const user = userEvent.setup();
    const first = createVisualSingleChoiceBlock({
      blockId: "mcq___first1",
      maxAttempts: 2,
      showAnswer: true,
      includeManagedMedia: true,
    });
    const second = cloneJsonWithNewStableIds(
      createVisualSingleChoiceBlock({
        blockId: "mcq___secnd2",
        maxAttempts: 1,
        showAnswer: true,
      }),
      { identityRewrites: app.capabilities.contentIdentity.rewrites },
    );

    const publication = projectLearnerPublication(
      { status: "supported", canonicalDocument: wrapInPageDocument([first, second]) },
      builtInBlockRegistry,
      builtInSurfaceVariantRegistry,
    );
    if (publication.status !== "supported") throw new Error("Expected supported publication");

    const { port, submissions } = createSingleSelectTestPort(publication.assessmentTargets);
    const mediaPort: MediaPort = {
      upload: vi.fn(),
      list: vi.fn(async () => []),
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
    };

    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={{
          artifactId: ARTIFACT_ID,
          title: "Visual Single-Choice Runtime",
          mode: "page",
          publication: {
            status: "supported",
            learnerContent: publication.learnerContent,
          },
        }}
        services={{
          assessment: port,
          media: mediaPort,
        }}
      />,
    );

    const shells = await waitFor(() => {
      const found = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.sc-course-mcq[data-mcq-choice-layout="visual-cards"]',
        ),
      );
      expect(found).toHaveLength(2);
      return found;
    });
    const firstShell = requirePresent(shells[0]);
    const secondShell = requirePresent(shells[1]);

    // Managed media resolves in learner runtime.
    await waitFor(() => {
      const img = firstShell.querySelector<HTMLImageElement>(
        'img[src="https://cdn.example.test/media-parallel-1.png"]',
      );
      expect(img).not.toBeNull();
    });

    // Private feedback is unavailable before submission.
    expect(within(firstShell).queryByRole("button", { name: /Show feedback/i })).toBeNull();
    expect(document.body.textContent).not.toContain(
      "Parallel branches each receive full source voltage.",
    );
    expect(document.body.textContent).not.toContain("Series circuits split voltage across lamps.");

    // First block: submit wrong answer on attempt 1 of 2.
    await user.click(within(firstShell).getByRole("radio", { name: /Series circuit/i }));
    await user.click(within(firstShell).getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      const wrongCard = firstShell.querySelector('[data-course-state="incorrect"]');
      expect(wrongCard).not.toBeNull();
    });
    expect(submissions[0]).toEqual({ targetId: "mcq___first1", optionId: "choice_vis01" });

    // Distractor feedback trigger is now available on the submitted choice, while second placement stays untouched.
    const feedbackTrigger = within(firstShell).getByRole("button", {
      name: /Show feedback for Series circuit/i,
    });
    await user.click(feedbackTrigger);
    expect(
      await screen.findByText("Series circuits split voltage across lamps."),
    ).toBeInTheDocument();
    expect(secondShell.querySelector("[data-course-state]")).toBeNull();

    // Retry on first block and select the right answer on attempt 2.
    await user.click(within(firstShell).getByRole("button", { name: "Try again" }));
    await user.click(within(firstShell).getByRole("radio", { name: /Parallel circuit/i }));
    await user.click(within(firstShell).getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      const correctCard = firstShell.querySelector('[data-course-state="correct"]');
      expect(correctCard).not.toBeNull();
    });
    expect(submissions[1]).toEqual({ targetId: "mcq___first1", optionId: "choice_vis02" });

    // Second block (maxAttempts: 1): submit wrong answer (using image-only alt-text option!) -> exhausted attempts.
    await user.click(within(secondShell).getByRole("radio", { name: /Open switch diagram/i }));
    await user.click(within(secondShell).getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      const radios = within(secondShell).getAllByRole<HTMLInputElement>("radio");
      expect(radios.every((radio) => radio.disabled)).toBe(true);
    });
    expect(within(secondShell).queryByRole("button", { name: "Try again" })).toBeNull();

    // Show answer reveals the correct card only after explicit reveal request.
    const showAnswerButton = within(secondShell).getByRole("button", { name: "Show answer" });
    await user.click(showAnswerButton);
    await waitFor(() => {
      expect(secondShell.querySelector('[data-course-state="correct"]')).not.toBeNull();
    });
  });
});
