// @vitest-environment happy-dom

import { readFixtureRecord } from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { singleClientRect } from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { requireAssessmentElement } from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { CircleIcon } from "@phosphor-icons/react";
import { Editor, Node, type AnyExtension, type JSONContent } from "@tiptap/core";
import { Schema as ProseMirrorSchema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import UniqueID from "@tiptap/extension-unique-id";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { StrictMode, useLayoutEffect, type ReactNode } from "react";

import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
  type BlockCapability,
} from "@/composition/application/create-scaffold-application";
import { createScaffoldAuthoringCataloguesStorageExtension } from "@/composition/extensions/scaffold-authoring-catalogues-storage";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  AUTHORING_FRAME_ATTR,
  AuthoringFrameKind,
  resolveAuthoringFrameElement,
} from "@/editor/interactions/dom/authoring-frame";
import {
  AUTHORING_CHROME_ATTR,
  AuthoringChromeKind,
} from "@/editor/interactions/dom/authoring-chrome";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { createInteractionOwnerCommandPorts as createInteractionOwnerCommandPortsWithLookup } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-command-ports";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { publishInteractionOwnerSnapshot as publishInteractionOwnerSnapshotWithLookup } from "@/editor/interactions/targets/prosemirror/facade/interaction-owner-snapshot-publisher";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { resolveBlockChromeTargetDescriptor as resolveBlockChromeTargetDescriptorWithLookup } from "@/editor/interactions/targets/prosemirror/projection/block-chrome-target-projection";
import { interactionOwnerPluginKey } from "@/editor/interactions/targets/prosemirror/state/interaction-owner-plugin-state";
import { builtInBlockAuthoringBindings } from "@/editor/blocks/authoring-block-extensions";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { defineAssessmentCapability, defineBlock } from "@/editor/blocks/block-definition";
import { createBlockRegistry } from "@/editor/blocks/block-registry";
import { createAssessmentConfiguration } from "@/editor/configuration/assessment-configuration";
import { createBlockInsertActions } from "@/editor/insertion/block-insert-action";
import { createInsertCatalog } from "@/editor/insertion/insert-catalog";
import { projectAssessmentDocument } from "@/authoring/publication/document-projection";
import { applySettingsSheetSettings } from "@/editor/shell/settings/sheets/ConfigurationSettingsSheet";
import { createAuthoringNodeTarget } from "@/editor/prosemirror/authoring-target";
import { InteractionSettingsSheetHost } from "@/editor/shell/settings/sheets/InteractionSettingsSheetHost";
import { builtInSurfaceAuthoringChromeResolver } from "@/editor/surfaces/authoring/surface-authoring-views";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createDisposableEditor, describeBlockContract } from "@/editor/testing";
import {
  QuizAttemptStateSchema,
  ScoreSchema,
  type QuizSettings,
  AssessmentProblemSnapshotSchema,
  AssessmentResultSchema,
  AssessmentTargetContractSchema,
  EmbeddedNodeIdSchema,
  type AssessmentProblemSnapshot,
  type AssessmentResult,
  type QuizAttemptState,
} from "@scaffold/contracts";

import { QuizQuestionNotDispatchedError, type AssessmentPort } from "@/host/ports";
import { z } from "zod";

import {
  ASSESSMENT_QUESTION_CONTENT,
  COURSE_BLOCK_CONTENT,
} from "@/document/model/content-model/content-groups";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { LayerNode } from "@/document/model/layers/layer-node";
import { CellNode, GridNode } from "@/editor/arrangements/grid/model/grid-nodes";
import {
  AccordionSectionPanelNode,
  AccordionSectionTitleNode,
} from "@/editor/arrangements/layout/accordion/accordion-section-nodes";
import { LayoutNode, SectionNode } from "@/editor/arrangements/layout/model/layout-nodes";
import { AssessmentActionsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group";
import { AssessmentActionsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group-runtime";
import { mcqResponseCodec } from "@/editor/assessment/mcq/assessment";
import { AssessmentChoicesGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-choices-group";
import { AssessmentChoicesGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-choices-group-runtime";
import { AssessmentHintNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint";
import { AssessmentHintRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint-runtime";
import { AssessmentHintsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group";
import { AssessmentHintsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group-runtime";
import { AssessmentInstructionsNode } from "@/editor/blocks/assessment/shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "@/editor/blocks/assessment/shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback";
import { AssessmentSummaryFeedbackRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback-runtime";
import { AssessmentTitleNode } from "@/editor/blocks/assessment/shared/nodes/assessment-title";
import { SelectableChoiceBodyNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice";
import { SelectableChoiceAuthoringNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice-authoring";
import { SelectableChoiceRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice-runtime";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import {
  AssessmentRuntimeProvider,
  useAssessmentStoreApi,
} from "@/runtime/assessment/AssessmentRuntimeProvider";
import {
  scopeAssessmentGroupId,
  scopeAssessmentProblemId,
} from "@/runtime/assessment/assessment-store";
import { useAssessmentProblemFacade } from "@/runtime/assessment/runtime-facade";
import { assessmentProblemOutcome, assessmentQuizOutcome } from "@/runtime/assessment/test-utils";
import type { AssessmentRegistrationInput, AssessmentStoreApi } from "@/runtime/assessment/types";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import { pageAssessmentExperience } from "@/editor/assessment/shared/model/assessment-capability";
import { CalloutAuthoringExtension } from "@/editor/blocks/presentation/callout";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { McqAuthoringExtension, McqRuntimeExtension } from "../mcq";
import { DropdownAuthoringExtension } from "../dropdown/dropdown-authoring-extension";
import { DropdownRuntimeExtension } from "../dropdown/dropdown-runtime-extension";
import { FillBlanksAuthoringExtension } from "../fill-blanks/fill-blanks-authoring-extension";
import { FillBlanksRuntimeExtension } from "../fill-blanks/fill-blanks-runtime-extension";
import { DragDropAuthoringExtension } from "../drag-drop";
import { QuizNode } from "./node";
import { QuizAuthoringExtension, QuizRuntimeExtension } from "./index";
import { getQuizChildBlock } from "@/editor/assessment/quiz/quiz-authoring";
import { quizBlockDefinition } from "./quiz-definition";
import { UiLocaleProvider } from "@/host/providers/UiLocaleProvider";
import { QuizTimer } from "@/editor/assessment/quiz/QuizRuntime";
import { useQuizAuthoringController } from "./use-quiz-authoring-controller";

const blockInsertCatalog = createInsertCatalog(createBlockInsertActions([quizBlockDefinition]));

import "@/editor/blocks/presentation/callout/callout-definition";
import "../mcq/mcq-definition";
import "./quiz-definition";

vi.mock("@/editor/movement/view/ContainedMovementHandle", () => ({
  ContainedMovementHandle: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

beforeEach(() => {
  resetScopedAssessmentTestState();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({
      height: 32,
      width: 96,
      x: 48,
      y: 48,
    }),
  );
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function mockClientRects(
    this: Element,
  ) {
    return singleClientRect(this.getBoundingClientRect());
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function clientWidth(
    this: HTMLElement,
  ) {
    return this === document.documentElement || this === document.body ? 1024 : 96;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function clientHeight(
    this: HTMLElement,
  ) {
    return this === document.documentElement || this === document.body ? 768 : 32;
  });
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function scrollWidth(
    this: HTMLElement,
  ) {
    return this.clientWidth;
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function scrollHeight(
    this: HTMLElement,
  ) {
    return this.clientHeight;
  });
});

const canonicalAssessmentResult = { feedback: null, items: {} };
const STABLE_ID_PATTERN = /^[0-9A-Z_a-z-]{12}$/;

interface ProblemSeed {
  [field: string]: unknown;
}

interface QuizSeed {
  [field: string]: unknown;
}

interface ScopedAssessmentSeed {
  problems?: Record<string, ProblemSeed>;
  quizzes?: Record<string, QuizSeed>;
}

let scopedAssessmentStore: AssessmentStoreApi | null = null;
let pendingProblems: Record<string, AssessmentProblemSnapshot> = {};
let pendingQuizzes: Record<string, QuizAttemptState> = {};
let pendingRegistrations: Record<string, AssessmentRegistrationInput> = {};

function resetScopedAssessmentTestState() {
  scopedAssessmentStore = null;
  pendingProblems = {};
  pendingQuizzes = {};
  pendingRegistrations = {};
}

function seedAssessmentStore(seed: ScopedAssessmentSeed) {
  for (const [problemId, raw] of Object.entries(seed.problems ?? {})) {
    const scopedId = scopedProblemId(problemId);
    const current = pendingProblems[scopedId];
    const response = recordValue(raw["response"]);
    const submitted = booleanValue(raw["submitted"], current?.submitted ?? false);
    const seededSubmissionResult = assessmentResultOrNull(raw["submissionResult"], null);
    pendingProblems[scopedId] = AssessmentProblemSnapshotSchema.parse({
      response:
        typeof response["choices"] === "string"
          ? { kind: "single-select", optionId: response["choices"] }
          : Array.isArray(response["blanks"])
            ? { kind: "fill-blanks", blanks: response["blanks"] }
            : (current?.response ?? null),
      submitted,
      attemptNumber: numberValue(raw["attemptNumber"], current?.attemptNumber ?? 0),
      hintsShown: numberValue(raw["hintsShown"], current?.hintsShown ?? 0),
      checkResult: assessmentResultOrNull(
        raw["checkResult"],
        submitted
          ? (current?.checkResult ?? null)
          : (seededSubmissionResult ?? current?.checkResult ?? null),
      ),
      submissionResult: submitted
        ? (seededSubmissionResult ?? current?.submissionResult ?? assessmentResult({}))
        : null,
    });
  }

  for (const [authoredGroupId, raw] of Object.entries(seed.quizzes ?? {})) {
    if (raw["status"] === "not_started" || raw["attemptId"] === null) continue;
    const groupId = scopeAssessmentGroupId("artifact-1", authoredGroupId);
    const current = pendingQuizzes[groupId];
    const status = quizStatus(raw["status"], current?.status ?? "in_progress");
    const terminal = status !== "in_progress";
    const score = terminal
      ? ScoreSchema.parse(raw["score"] ?? current?.score ?? { scaled: 0 })
      : null;
    const successStatus =
      terminal && (raw["successStatus"] === "passed" || raw["successStatus"] === "failed")
        ? raw["successStatus"]
        : null;
    const rawResults = recordValue(raw["resultsByTargetId"]);
    const resultsByTargetId = Object.fromEntries(
      Object.entries(rawResults).map(([targetId, result]) => [targetId, assessmentResult(result)]),
    );
    pendingQuizzes[groupId] = QuizAttemptStateSchema.parse({
      attemptId: stringValue(raw["attemptId"], current?.attemptId ?? `attempt-${authoredGroupId}`),
      groupId,
      status,
      currentTargetId:
        raw["currentTargetId"] === null
          ? null
          : stringValue(raw["currentTargetId"], current?.currentTargetId ?? null),
      submittedTargetIds: stringArrayValue(
        raw["submittedTargetIds"],
        current?.submittedTargetIds ?? [],
      ),
      startedAt: nullableStringValue(raw["startedAt"], current?.startedAt ?? null),
      finishedAt: nullableStringValue(raw["finishedAt"], current?.finishedAt ?? null),
      expiresAt: nullableStringValue(raw["expiresAt"], current?.expiresAt ?? null),
      score,
      successStatus,
      resultsByTargetId: {
        ...(current?.resultsByTargetId ?? {}),
        ...resultsByTargetId,
      },
      answerReviewAuthorized: booleanValue(
        raw["answerReviewAuthorized"],
        current?.answerReviewAuthorized ?? false,
      ),
    });
  }
}

function ScopedAssessmentHarness() {
  const store = useAssessmentStoreApi();
  useLayoutEffect(() => {
    scopedAssessmentStore = store;
    store?.setState({
      durable: { problems: pendingProblems, quizzes: pendingQuizzes },
      targetBindings: {},
    });
    return () => {
      if (scopedAssessmentStore === store) scopedAssessmentStore = null;
    };
  }, [store]);
  return (
    <>
      {Object.values(pendingRegistrations).map((registration) => (
        <ScopedProblemRegistration key={registration.authoredBlockId} registration={registration} />
      ))}
    </>
  );
}

function ScopedProblemRegistration({
  registration,
}: {
  registration: AssessmentRegistrationInput;
}) {
  useAssessmentProblemFacade(registration);
  return null;
}

function scopedProblemId(problemId: string) {
  return problemId.startsWith("artifact:")
    ? problemId
    : scopeAssessmentProblemId("artifact-1", problemId);
}

function recordValue(value: unknown): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).catch({}).parse(value);
}

function assessmentResultOrNull(value: unknown, fallback: AssessmentResult | null) {
  return value === null || value === undefined ? fallback : assessmentResult(value);
}

function assessmentResult(value: unknown): AssessmentResult {
  const raw = recordValue(value);
  const rawItems = recordValue(raw["items"]);
  return AssessmentResultSchema.parse({
    isCorrect: booleanValue(raw["isCorrect"], false),
    score: ScoreSchema.parse(raw["score"] ?? { scaled: 0 }),
    feedback: null,
    items: Object.fromEntries(
      Object.entries(rawItems).map(([itemId, itemValue]) => {
        const item = recordValue(itemValue);
        return [
          itemId,
          {
            correct: booleanValue(item["correct"], false),
            ...(item["expected"] === undefined ? {} : { expected: item["expected"] }),
            ...(item["given"] === undefined ? {} : { given: item["given"] }),
            ...(item["feedback"] === undefined ? {} : { feedback: item["feedback"] }),
          },
        ];
      }),
    ),
  });
}

function booleanValue(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function numberValue(value: unknown, fallback: number) {
  return typeof value === "number" ? value : fallback;
}

function stringValue(value: unknown, fallback: string | null): string {
  return typeof value === "string" ? value : (fallback ?? "");
}

function nullableStringValue(value: unknown, fallback: string | null) {
  return value === null ? null : typeof value === "string" ? value : fallback;
}

function stringArrayValue(value: unknown, fallback: readonly string[]): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [...fallback];
}

function quizStatus(value: unknown, fallback: QuizAttemptState["status"]) {
  return value === "in_progress" || value === "completed" || value === "expired" ? value : fallback;
}

const TestAssessmentQuestionNode = Node.create({
  name: "test_assessment_question",
  group: ASSESSMENT_QUESTION_CONTENT,
  addAttributes() {
    return {
      id: { default: null },
      sourceRef: { default: null },
      settings: {
        default: {
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          points: 1,
          maxAttempts: null,
          legend: "Question response",
        },
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-test-assessment-question": "" }];
  },
});

const TestRegionNode = Node.create({
  name: "region",
  group: "block",
  content: "(block | arrangement | section_arrangement)+",
  renderHTML() {
    return ["section", { "data-node": "region" }, 0];
  },
});

const testAssessmentQuestionSettingsSchema = z.object({
  feedbackMode: z.literal("on_submit").default("on_submit"),
  isGraded: z.boolean().default(true),
  showAnswer: z.boolean().default(true),
  points: z.number().default(1),
  maxAttempts: z.number().nullable().default(null),
  legend: z.string().default("Question response"),
});

const testAssessmentCapability = defineAssessmentCapability({
  interactionKind: "single-select",
  experience: {
    submit: true,
    attempts: true,
    hints: false,
    showAnswer: true,
    summaryFeedback: false,
    perItemFeedback: false,
  },
  response: mcqResponseCodec,
  projection: {
    projectInteraction: () => ({
      kind: "single-select",
      options: [{ id: "choice_00001", label: "A" }],
    }),
    projectAssessment: () => ({
      kind: "single-select",
      correctOptionId: "choice_00001",
      feedbackByOptionId: {},
    }),
    projectLearnerNode: (node) => node,
  },
});

const testAssessmentQuestionIdentityRewrite: NonNullable<
  BlockCapability["identityRewrites"]
>[number]["rewrite"] = ({ content, nodeIdChanges }) => {
  const sourceRef = EmbeddedNodeIdSchema.safeParse(content.attrs?.["sourceRef"]);
  return {
    ...content,
    attrs: {
      ...content.attrs,
      sourceRef: sourceRef.success
        ? (nodeIdChanges.get(sourceRef.data) ?? sourceRef.data)
        : content.attrs?.["sourceRef"],
    },
  };
};

const testAssessmentQuestionDefinition = defineBlock({
  nodeType: "test_assessment_question",
  title: "Test assessment question",
  configuration: createAssessmentConfiguration({
    schema: testAssessmentQuestionSettingsSchema,
    title: "Test quiz assessment question settings",
    defaultOpenSections: ["behaviour", "scoring"],
    sections: [{ id: "scoring", title: "Scoring" }],
    controls: [
      {
        kind: "number",
        name: "maxAttempts",
        label: "Max attempts",
        min: 1,
        step: 1,
        integer: true,
        emptyValue: null,
        placement: { sheet: { section: "behaviour" } },
      },
      {
        kind: "text",
        name: "legend",
        label: "Accessible response label",
        placement: { sheet: { section: "scoring" } },
      },
      {
        kind: "number",
        name: "points",
        label: "Points",
        min: 0,
        step: 1,
        placement: { sheet: { section: "scoring" } },
      },
    ],
  }),
  capabilities: { assessment: testAssessmentCapability },
});

const testAssessmentQuestionCapability = blockCapability(
  testAssessmentQuestionDefinition,
  TestAssessmentQuestionNode,
  testAssessmentQuestionIdentityRewrite,
);
const quizFixturePack = defineScaffoldExtensionPack({
  id: "quiz-test-fixture",
  blocks: [testAssessmentQuestionCapability],
});
const quizTestApplication = createScaffoldApplication({ packs: [quizFixturePack] });
const quizTestBlockRegistry = quizTestApplication.capabilities.blocks.registry;

describeBlockContract({
  blockDefinitions: builtInBlockRegistry,
  nodeType: "quiz",
  actionId: "quiz",
  extensions: [
    createScaffoldCapabilitiesStorageExtension(quizTestApplication.capabilities),
    createScaffoldAuthoringCataloguesStorageExtension(quizTestApplication.authoring.catalogues),
  ],
  expectsConfiguration: true,
  expectsFrame: true,
  expectsAuthoringFrame: true,
});

const PLUS_ASSESSMENT_NODE_TYPE = "plus_quiz_assessment";
const PLUS_NON_ASSESSMENT_NODE_TYPE = "plus_quiz_non_assessment";
const PLUS_SCHEMA_INCOMPATIBLE_NODE_TYPE = "plus_quiz_schema_incompatible";
const PlusAssessmentQuestionNode = quizFixtureNode(
  PLUS_ASSESSMENT_NODE_TYPE,
  ASSESSMENT_QUESTION_CONTENT,
);
const PlusNonAssessmentQuestionNode = quizFixtureNode(
  PLUS_NON_ASSESSMENT_NODE_TYPE,
  ASSESSMENT_QUESTION_CONTENT,
);
const PlusSchemaIncompatibleQuestionNode = quizFixtureNode(
  PLUS_SCHEMA_INCOMPATIBLE_NODE_TYPE,
  "block",
);
let plusQuizQuickActionTargetId: string | null = null;

const plusAssessmentQuestionDefinition = defineBlock({
  nodeType: PLUS_ASSESSMENT_NODE_TYPE,
  title: "Plus assessment question",
  authoringControls: {
    controls: ({ targetId }) => [
      {
        kind: "action",
        id: "plus-quiz-assessment:run-action",
        label: "Run Plus question action",
        icon: CircleIcon,
        run: () => {
          plusQuizQuickActionTargetId = targetId ?? null;
        },
      },
      {
        kind: "boolean",
        name: "settings.fixtureToggle",
        label: "Plus question path setting",
        icon: CircleIcon,
      },
    ],
  },
  capabilities: { assessment: testAssessmentCapability },
  insert: {
    id: "plus-quiz-assessment",
    title: "Plus assessment question",
    description: "A private assessment question installed for this editor",
    icon: CircleIcon,
    category: "assessment",
    content: () => ({
      type: PLUS_ASSESSMENT_NODE_TYPE,
      attrs: { id: createEmbeddedNodeId() },
    }),
  },
});

const plusNonAssessmentQuestionDefinition = defineBlock({
  nodeType: PLUS_NON_ASSESSMENT_NODE_TYPE,
  title: "Plus non-assessment question",
  insert: {
    id: "plus-quiz-non-assessment",
    title: "Plus non-assessment question",
    description: "Schema-compatible content without assessment capability",
    icon: CircleIcon,
    category: "assessment",
    content: () => ({ type: PLUS_NON_ASSESSMENT_NODE_TYPE }),
  },
});

const plusSchemaIncompatibleQuestionDefinition = defineBlock({
  nodeType: PLUS_SCHEMA_INCOMPATIBLE_NODE_TYPE,
  title: "Plus schema-incompatible question",
  capabilities: { assessment: testAssessmentCapability },
  insert: {
    id: "plus-quiz-schema-incompatible",
    title: "Plus schema-incompatible question",
    description: "Assessment content outside the quiz question schema group",
    icon: CircleIcon,
    category: "assessment",
    content: () => ({ type: PLUS_SCHEMA_INCOMPATIBLE_NODE_TYPE }),
  },
});

const plusQuizBlockExtensions = [
  TestAssessmentQuestionNode,
  PlusAssessmentQuestionNode,
  PlusNonAssessmentQuestionNode,
  PlusSchemaIncompatibleQuestionNode,
] as const;
const plusQuizApplication = createScaffoldApplication({
  packs: [
    quizFixturePack,
    defineScaffoldExtensionPack({
      id: "plus-quiz-fixtures",
      blocks: [
        blockCapability(plusAssessmentQuestionDefinition, PlusAssessmentQuestionNode),
        blockCapability(plusNonAssessmentQuestionDefinition, PlusNonAssessmentQuestionNode),
        blockCapability(
          plusSchemaIncompatibleQuestionDefinition,
          PlusSchemaIncompatibleQuestionNode,
        ),
      ],
    }),
  ],
});

const publishInteractionOwnerSnapshot = (
  state: Parameters<typeof publishInteractionOwnerSnapshotWithLookup>[0],
  facade: Parameters<typeof publishInteractionOwnerSnapshotWithLookup>[1],
) =>
  publishInteractionOwnerSnapshotWithLookup(state, facade, {
    blockDefinitions: quizTestBlockRegistry,
  });

const resolveBlockChromeTargetDescriptor = (
  state: Parameters<typeof resolveBlockChromeTargetDescriptorWithLookup>[0],
  target: Parameters<typeof resolveBlockChromeTargetDescriptorWithLookup>[1],
) => resolveBlockChromeTargetDescriptorWithLookup(state, target, quizTestBlockRegistry);

const createInteractionOwnerCommandPorts = (
  view: Parameters<typeof createInteractionOwnerCommandPortsWithLookup>[0],
) => createInteractionOwnerCommandPortsWithLookup(view, quizTestBlockRegistry);

describe("quiz block skeleton", () => {
  it("declares a course block that contains assessment question children", () => {
    expect(QuizNode.config.group).toBe(`block ${COURSE_BLOCK_CONTENT}`);
    expect(QuizNode.config.content).toBe(`${ASSESSMENT_QUESTION_CONTENT}*`);
  });

  it("registers the quiz authoring bundle", () => {
    expect(builtInBlockAuthoringBindings.map(({ extension }) => extension.name)).toContain(
      "quiz_authoring_bundle",
    );
  });

  it("registers quiz as a staged fill host for assessment questions", () => {
    expect(builtInBlockRegistry.getByNodeType("quiz")).toMatchObject({
      boundedPlacement: "fill",
      stagedBoundedHost: {
        childGroup: ASSESSMENT_QUESTION_CONTENT,
      },
    });
  });

  it("resolves portable quiz child definitions from an explicit registry", () => {
    const nodeType = "isolated_portable_quiz_child";
    const registry = createBlockRegistry([
      defineBlock({ nodeType, title: "Isolated portable quiz child" }),
    ]);
    const schema = new ProseMirrorSchema({
      nodes: {
        doc: { content: "quiz" },
        quiz: { content: `${nodeType}+` },
        [nodeType]: { atom: true },
        text: { group: "inline" },
      },
    });
    const quiz = schema.node("quiz", null, [schema.node(nodeType)]);
    expect(
      getQuizChildBlock({
        blockDefinitions: registry,
        getPos: () => 0,
        index: 0,
        node: quiz,
      }),
    ).toMatchObject({
      definition: registry.getByNodeType(nodeType),
      nodeType,
      pos: 1,
    });
  });

  it.each([
    ["region", "region"],
    ["fill grid cell", "grid"],
    ["fill tabs section", "tabs"],
  ] as const)(
    "fills Quiz and its question stage inside a bounded %s",
    async (_label, placement) => {
      const editor = createQuizEditor({
        editable: true,
        content: quizMcqDocument("quiz-bounded", {
          placement,
          questionIds: ["questn_00001", "questn_00002"],
        }),
      });

      renderEditor(editor);
      await screen.findByTestId("quiz-stage-viewport");

      const quizFrame = findBlockFrame("quiz-bounded", true);
      const firstQuestionFrame = findBlockFrame("questn_00001", true);
      const secondQuestionFrame = findBlockFrame("questn_00002", true);

      expect(quizFrame?.getAttribute("data-bounded-placement")).toBe("fill");
      expect(firstQuestionFrame?.getAttribute("data-bounded-placement")).toBe("fill");
      expect(secondQuestionFrame?.getAttribute("data-bounded-placement")).toBe("fill");
      expect(
        screen
          .getByTestId("quiz-stage-viewport")
          .closest("[data-quiz-view-id]")
          ?.getAttribute("data-active-question-id"),
      ).toBe("questn_00001");

      editor.destroy();
    },
  );

  it("keeps Quiz and its question stage at natural height in flow placement", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: quizMcqDocument("quiz-flow", {
        placement: "flow",
        questionIds: ["questn_00001"],
      }),
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-viewport");

    expect(findBlockFrame("quiz-flow", true)?.hasAttribute("data-bounded-placement")).toBe(false);
    expect(findBlockFrame("questn_00001", true)?.hasAttribute("data-bounded-placement")).toBe(
      false,
    );

    editor.destroy();
  });

  it("uses the active assessment response lane as the only bounded scroll owner", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: quizMcqDocument("quiz-scroll-owner", {
        placement: "region",
        questionIds: ["questn_00001"],
      }),
    });

    renderEditor(editor);
    const stage = await screen.findByTestId("quiz-stage-viewport");
    const quizFrame = findBlockFrame("quiz-scroll-owner", true);
    const questionFrame = findBlockFrame("questn_00001", true);
    const shell = questionFrame?.querySelector<HTMLElement>("[data-assessment-shell]");
    const lanes = questionFrame?.querySelectorAll<HTMLElement>("[data-bounded-scroll]");

    expect(quizFrame?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(stage.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(shell?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(shell?.getAttribute("data-assessment-container")).toBe("quiz");
    expect(lanes).toHaveLength(1);

    editor.destroy();
  });

  it("renders bounded review in required order with one question response lane", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-bounded-review": {
          attemptId: "attempt-bounded-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
          answerReviewAuthorized: true,
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: quizMcqDocument("quiz-bounded-review", {
        placement: "region",
        questionIds: ["questn_00001", "questn_00002"],
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor);

    const context = await screen.findByTestId("quiz-answer-review-context");
    const completion = screen.getByTestId("quiz-completion-summary");
    const stage = screen.getByTestId("quiz-stage-viewport");
    const controls = screen.getByTestId("quiz-answer-review-controls");
    const container = context.parentElement;
    const quizFrame = findBlockFrame("quiz-bounded-review", false);
    const activeQuestionFrame = findBlockFrame("questn_00001", false);
    const children = [...(container?.children ?? [])];

    expect(quizFrame?.getAttribute("data-bounded-placement")).toBe("fill");
    expect(activeQuestionFrame?.getAttribute("data-bounded-placement")).toBe("fill");
    expect(children.indexOf(completion)).toBeLessThan(children.indexOf(context));
    expect(children.indexOf(context)).toBeLessThan(children.indexOf(stage));
    expect(children.indexOf(stage)).toBeLessThan(children.indexOf(controls));
    expect(activeQuestionFrame?.querySelectorAll("[data-bounded-scroll]")).toHaveLength(1);
    expect(stage.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(controls.hasAttribute("data-bounded-scroll")).toBe(false);

    editor.destroy();
  });

  it("keeps completed review in document order outside bounded placement", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-flow-review": {
          attemptId: "attempt-flow-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
          answerReviewAuthorized: true,
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: quizMcqDocument("quiz-flow-review", {
        placement: "flow",
        questionIds: ["questn_00001", "questn_00002"],
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor);

    const context = await screen.findByTestId("quiz-answer-review-context");
    const completion = screen.getByTestId("quiz-completion-summary");
    const stage = screen.getByTestId("quiz-stage-viewport");
    const controls = screen.getByTestId("quiz-answer-review-controls");
    const container = context.parentElement;
    const children = [...(container?.children ?? [])];

    expect(findBlockFrame("quiz-flow-review", false)?.hasAttribute("data-bounded-placement")).toBe(
      false,
    );
    expect(children.indexOf(completion)).toBeLessThan(children.indexOf(context));
    expect(children.indexOf(context)).toBeLessThan(children.indexOf(stage));
    expect(children.indexOf(stage)).toBeLessThan(children.indexOf(controls));

    editor.destroy();
  });

  it.each([
    ["bounded", "region", true],
    ["flow", "flow", false],
  ] as const)(
    "keeps the first-question picker local to Quiz in %s placement",
    async (_, placement, bounded) => {
      const quizId = `quiz-empty-${placement}`;
      const editor = createQuizEditor({
        editable: true,
        content: quizMcqDocument(quizId, {
          placement,
          questionIds: [],
        }),
      });

      renderEditor(editor);

      const picker = await screen.findByTestId("quiz-add-question-stage");
      const stage = screen.getByTestId("quiz-stage-viewport");
      expect(findBlockFrame(quizId, true)?.hasAttribute("data-bounded-placement")).toBe(bounded);
      expect(picker.parentElement).toBe(stage.parentElement);
      expect(picker.hasAttribute("data-bounded-scroll")).toBe(false);
      expect(stage.hasAttribute("data-bounded-scroll")).toBe(false);

      editor.destroy();
    },
  );

  it("creates empty quiz insert catalog content", () => {
    const quiz = blockInsertCatalog.actions.find((item) => item.nodeType === "quiz");

    expect(quiz).toBeDefined();
    expect(quiz?.category).toBe("assessment");
    expect(quiz?.content()).toMatchObject({
      type: "quiz",
      attrs: {
        settings: {
          allowBacktracking: true,
          reviewTiming: "after_quiz",
          reviewDetail: "result_only",
          attemptsPerQuestion: 1,
          isGraded: true,
          timer: {
            enabled: false,
            durationSeconds: 0,
          },
        },
      },
    });
    expect(quiz?.content().content).toBeUndefined();
  });

  it("renders an inert node view shell without crashing", () => {
    const editor = new Editor({
      editable: true,
      content: {
        type: "doc",
        content: [{ type: "quiz" }],
      },
      extensions: [StarterKit.configure({ undoRedo: false }), TestAssessmentQuestionNode, QuizNode],
    });

    expect(editor.state.doc.firstChild?.type.name).toBe("quiz");

    editor.destroy();
  });

  it("renders an empty authoring add-question stage without inserting child content", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [{ type: "quiz" }],
      },
    });

    renderEditor(editor);

    expect(
      (await screen.findByTestId("quiz-add-question-stage")).getAttribute("contenteditable"),
    ).toBe("false");
    const pickerTitle = screen.getByText("Pick a question type");
    expect(pickerTitle.tagName).toBe("P");
    expect(screen.queryByRole("heading", { name: "Pick a question type" })).toBeNull();
    expect(screen.getByRole("group", { name: "Pick a question type" })).toContainElement(
      screen.getByRole("button", { name: /Dropdown/i }),
    );
    expect(editor.getJSON()).toMatchObject({
      type: "doc",
      content: [{ type: "quiz" }],
    });

    editor.destroy();
  });

  it("keeps the shared Quiz shell Course-owned while authoring controls use App ownership", async () => {
    const user = userEvent.setup();
    const editor = createQuizEditor({
      editable: true,
      content: runtimeQuizDocument("quiz-course-ownership"),
    });

    renderEditor(editor);

    const stage = await screen.findByTestId("quiz-stage-viewport");
    const quiz = stage.closest("[data-quiz-view-id]");
    expect(quiz).toHaveClass("sc-course-quiz");
    expect(screen.getByTestId("quiz-stage-selector")).toHaveClass("sc-app-quiz__strip");
    expect(screen.getByTestId("quiz-stage-meta")).toHaveClass("sc-app-quiz__stage-meta");
    expect(screen.getByRole("button", { name: "Question settings" })).toHaveClass(
      "sc-icon-button",
      "sc-app-quiz__stage-action",
    );
    expect(screen.getByRole("button", { name: "Duplicate question" })).toHaveClass(
      "sc-icon-button",
      "sc-app-quiz__stage-action",
    );
    expect(screen.getByRole("button", { name: "Delete question" })).toHaveClass(
      "sc-icon-button",
      "sc-app-quiz__stage-action",
    );
    const addQuestion = screen.getByRole("button", { name: "Add question" });
    expect(addQuestion).toHaveClass("sc-app-block-add", "sc-app-quiz__strip-add");

    await user.click(addQuestion);
    const picker = await screen.findByRole("dialog");
    expect(picker).toHaveClass("sc-app-quiz__add-popover");
    expect(picker).toHaveAttribute("data-authoring-chrome", "popover");
    expect(picker).not.toHaveClass("sc-course", "sc-course-theme-scaffold-flow-v1");

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Question 1 options" }));
    const questionMenu = await screen.findByRole("menu");
    expect(questionMenu).toHaveClass("sc-app-quiz__strip-menu");
    expect(questionMenu).toHaveAttribute("data-authoring-chrome", "menu");
    expect(questionMenu).not.toHaveClass("sc-course", "sc-course-theme-scaffold-flow-v1");

    editor.destroy();
  });

  it("renders an empty runtime quiz as incomplete without crashing", async () => {
    const editor = createQuizEditor({
      editable: false,
      content: {
        type: "doc",
        content: [{ type: "quiz" }],
      },
    });

    renderEditor(editor);

    expect(
      (await screen.findByTestId("quiz-runtime-incomplete")).getAttribute("contenteditable"),
    ).toBe("false");
    expect(screen.getByText("This quiz is incomplete.")).toBeInTheDocument();

    editor.destroy();
  });

  it("shows a start state for a valid runtime quiz before the attempt starts", async () => {
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-start", {
        passingScore: 0.75,
        reviewTiming: "after_each_answer",
        timer: { enabled: true, durationSeconds: 120 },
      }),
    });

    renderWithRuntime(editor);

    const start = await screen.findByTestId("quiz-runtime-start");
    expect(within(start).getByRole("button", { name: "Start quiz" })).toBeInTheDocument();
    expect(screen.getByText("2 points")).toBeInTheDocument();
    expect(start.querySelector(".sc-course-quiz__runtime-start-copy")).not.toBeNull();
    expect(start.querySelector(".sc-course-quiz__runtime-start-actions")).not.toBeNull();
    expect(start).toHaveTextContent("2-minute time limit");
    expect(start).toHaveTextContent("Pass mark 75%");
    expect(start).toHaveTextContent("Submit each answer before continuing.");
    expect(screen.queryByTestId("quiz-runtime-incomplete")).toBeNull();
    const quizShell = screen
      .getByTestId("quiz-stage-viewport")
      .closest("[data-quiz-view-id]") as HTMLElement | null;
    expect(quizShell?.getAttribute("data-quiz-status")).toBe("not_started");
    expect(quizShell?.getAttribute("data-active-question-id")).toBeNull();

    editor.destroy();
  });

  it.each([
    { locale: undefined, progress: "Question 1 of 2", points: "2 points" },
    { locale: "ar-EG", progress: "Question ١ of ٢", points: "٢ points" },
  ])(
    "starts a runtime quiz attempt and shows progress with locale $locale",
    async ({ locale, progress, points }) => {
      const editor = createQuizEditor({
        editable: false,
        content: runtimeQuizDocument("quiz-start-action"),
      });
      const port = quizPort({
        startAttempt: async (args) =>
          canonicalQuizOutcome(
            attemptState({
              attemptId: "attempt-started",
              groupId: args.groupId,
              currentTargetId: "questn_00001",
            }),
          ),
      });

      render(
        <UiLocaleProvider uiLocale={locale}>{runtimeQuizTree(editor, port)}</UiLocaleProvider>,
      );
      expect(await screen.findByText(points)).toBeInTheDocument();

      const start = await screen.findByRole("button", { name: "Start quiz" });
      start.focus();
      fireEvent.click(start);

      await waitFor(() => {
        const quizShell = screen
          .getByTestId("quiz-stage-viewport")
          .closest("[data-quiz-view-id]") as HTMLElement | null;
        expect(quizShell?.getAttribute("data-quiz-status")).toBe("in_progress");
        expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00001");
      });
      expect(screen.getByTestId("quiz-question-announcement")).toHaveTextContent(progress);
      expect(document.activeElement).toBe(screen.getByTestId("quiz-stage-viewport"));
      editor.destroy();
    },
  );

  it("disables a pending Quiz operation and reports concise request progress", async () => {
    let releaseStart: (() => void) | null = null;
    const pendingStart = new Promise<ReturnType<typeof canonicalQuizOutcome>>((resolve) => {
      releaseStart = () =>
        resolve(
          canonicalQuizOutcome(
            attemptState({
              attemptId: "attempt-started",
              groupId: "artifact:artifact-1/group:quiz-start-pending",
              currentTargetId: "questn_00001",
            }),
          ),
        );
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-start-pending"),
    });
    const port = quizPort({ startAttempt: async () => pendingStart });

    render(
      <>
        <button type="button">Outside Quiz</button>
        {runtimeQuizTree(editor, port)}
      </>,
    );

    const start = await screen.findByRole("button", { name: "Start quiz" });
    start.focus();
    fireEvent.click(start);
    await waitFor(() => expect(start).toBeDisabled());
    expect(screen.getByRole("status")).toHaveTextContent("Starting quiz…");

    const outside = screen.getByRole("button", { name: "Outside Quiz" });
    outside.focus();
    act(() => releaseStart?.());
    await waitFor(() => expect(screen.queryByText("Starting quiz…")).toBeNull());

    expect(outside).toHaveFocus();
    editor.destroy();
  });

  it("restores the relevant Quiz operation after concise request failure feedback", async () => {
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-start-error"),
    });
    let failStart: (error: Error) => void = () => {
      throw new Error("Expected a pending start");
    };
    const port = quizPort({
      startAttempt: () =>
        new Promise((_, reject) => {
          failStart = reject;
        }),
    });

    renderWithRuntime(editor, port);

    const start = await screen.findByRole("button", { name: "Start quiz" });
    start.focus();
    fireEvent.click(start);
    expect(start).toBeDisabled();
    await act(async () => failStart(new Error("private host detail")));
    expect(await screen.findByText("Couldn’t start the quiz. Try again.")).toHaveAttribute(
      "data-course-state",
      "error",
    );
    expect(start).not.toBeDisabled();
    expect(start).toHaveFocus();
    expect(screen.queryByText("private host detail")).toBeNull();

    editor.destroy();
  });

  it("lets Quiz policy override an immediate, single-attempt MCQ child", async () => {
    seedAssessmentStore({
      problems: {
        questn_00001: {
          attemptNumber: 1,
          submitted: false,
        },
      },
      quizzes: {
        "quiz-child-policy": {
          attemptId: "attempt-child-policy",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    const check = vi.fn(async () =>
      assessmentProblemOutcome({
        ...canonicalAssessmentResult,
        isCorrect: false,
        score: { scaled: 0 },
      }),
    );
    const content = runtimeQuizMcqDocument("quiz-child-policy", {
      attemptsPerQuestion: 2,
      reviewTiming: "after_each_answer",
    });
    const mcq = content.content?.[0]?.content?.[0];
    if (!mcq?.attrs) throw new Error("Expected quiz MCQ fixture");
    mcq.attrs["settings"] = {
      ...mcq.attrs["settings"],
      feedbackMode: "immediate",
      maxAttempts: 1,
    };
    const editor = createQuizEditor({ editable: false, content });

    renderWithRuntime(editor, { ...quizPort(), check });

    const alpha = await screen.findByRole("radio", { name: "Alpha" });
    await waitFor(() => {
      expect(alpha).not.toBeDisabled();
      expect(alpha).toHaveAttribute("name", "assessment-questn_00001");
    });
    fireEvent.click(alpha);

    await waitFor(() =>
      expect(requireAssessmentElement(alpha, HTMLInputElement).checked).toBe(true),
    );
    expect(alpha).not.toBeDisabled();
    expect(check).not.toHaveBeenCalled();
    expect(
      alpha.closest("[data-assessment-shell]")?.getAttribute("data-assessment-container"),
    ).toBe("quiz");

    editor.destroy();
  });

  it("lets Quiz policy override an immediate, single-attempt Dropdown child", async () => {
    seedAssessmentStore({
      problems: {
        questn_00001: {
          attemptNumber: 1,
          submitted: false,
        },
      },
      quizzes: {
        "quiz-dropdown-child-policy": {
          attemptId: "attempt-dropdown-child-policy",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    const check = vi.fn(async () =>
      assessmentProblemOutcome({
        ...canonicalAssessmentResult,
        isCorrect: false,
        score: { scaled: 0 },
      }),
    );
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDropdownDocument("quiz-dropdown-child-policy", {
        attemptsPerQuestion: 2,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor, { ...quizPort(), check });

    const user = userEvent.setup();
    const trigger = await screen.findByRole("combobox", { name: "Question response" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Alpha" }));

    await waitFor(() => expect(trigger).toHaveTextContent("Alpha"));
    expect(trigger).not.toHaveAttribute("data-locked");
    expect(check).not.toHaveBeenCalled();
    expect(
      trigger.closest("[data-assessment-shell]")?.getAttribute("data-assessment-container"),
    ).toBe("quiz");

    editor.destroy();
  });

  it("resumes an in-progress runtime quiz at the stored current question", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-resume": {
          attemptId: "attempt-resume",
          status: "in_progress",
          currentTargetId: "questn_00002",
          submittedTargetIds: ["questn_00001"],
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-resume"),
    });

    renderWithRuntime(editor);

    await waitFor(() => {
      const quizShell = screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]") as HTMLElement | null;
      expect(quizShell?.getAttribute("data-quiz-status")).toBe("in_progress");
      expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00002");
    });
    expect(screen.queryByRole("button", { name: "Start quiz" })).toBeNull();

    editor.destroy();
  });

  it("enables after-quiz next only after the current question has a response", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-reviewable-nav": {
          attemptId: "attempt-reviewable",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-reviewable-nav"),
    });

    renderWithRuntime(editor);

    await waitFor(() => {
      const quizShell = screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]") as HTMLElement | null;
      expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00001");
    });
    expect(screen.getByTestId("quiz-question-announcement")).toHaveTextContent("Question 1 of 2");
    expect(screen.getByTestId("quiz-question-announcement")).toHaveAttribute("aria-live", "polite");

    const next = screen.getByRole("button", { name: "Next question" });
    expect(requireAssessmentElement(next, HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Submit quiz" })).toBeNull();

    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(next, HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(next);
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");
    expect(screen.getByTestId("quiz-question-announcement")).toHaveTextContent("Question 2 of 2");

    fireEvent.click(screen.getByRole("button", { name: "Previous question" }));
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00001");

    editor.destroy();
  });

  it("resets the newly active question response lane to the top", async () => {
    const user = userEvent.setup();
    seedAssessmentStore({
      quizzes: {
        "quiz-scroll-reset": {
          attemptId: "attempt-scroll-reset",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: quizMcqDocument("quiz-scroll-reset", {
        placement: "region",
        questionIds: ["questn_00001", "questn_00002"],
      }),
    });

    renderWithRuntime(editor);
    const next = await screen.findByRole("button", { name: "Next question" });
    const firstQuestionFrame = findBlockFrame("questn_00001", false);
    const secondQuestionFrame = findBlockFrame("questn_00002", false);
    const firstLane = firstQuestionFrame?.querySelector<HTMLElement>("[data-bounded-scroll]");
    const secondLane = secondQuestionFrame?.querySelector<HTMLElement>("[data-bounded-scroll]");

    expect(firstQuestionFrame?.getAttribute("data-bounded-placement")).toBe("fill");
    expect(secondQuestionFrame?.getAttribute("data-bounded-placement")).toBe("fill");
    expect(firstLane).not.toBeNull();
    expect(secondLane).not.toBeNull();
    if (!firstLane || !secondLane) throw new Error("Expected both question response lanes");
    firstLane.scrollTop = 48;
    secondLane.scrollTop = 96;

    act(() => {
      setAssessmentResponse("artifact:artifact-1/block:questn_00001", "choice_10001");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(next, HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(next);

    await waitFor(() => {
      expect(
        screen
          .getByTestId("quiz-stage-viewport")
          .closest("[data-quiz-view-id]")
          ?.getAttribute("data-active-question-id"),
      ).toBe("questn_00002");
      expect(firstLane.scrollTop).toBe(48);
      expect(secondLane.scrollTop).toBe(0);
    });

    editor.destroy();
  });

  it("leaves response lane scroll untouched when Quiz is in natural flow", async () => {
    const user = userEvent.setup();
    seedAssessmentStore({
      quizzes: {
        "quiz-flow-scroll": {
          attemptId: "attempt-flow-scroll",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: quizMcqDocument("quiz-flow-scroll", {
        placement: "flow",
        questionIds: ["questn_00001", "questn_00002"],
      }),
    });

    renderWithRuntime(editor);
    const next = await screen.findByRole("button", { name: "Next question" });
    const secondQuestionFrame = findBlockFrame("questn_00002", false);
    const secondLane = secondQuestionFrame?.querySelector<HTMLElement>("[data-bounded-scroll]");

    expect(secondQuestionFrame?.hasAttribute("data-bounded-placement")).toBe(false);
    expect(secondLane).not.toBeNull();
    if (!secondLane) throw new Error("Expected the second question response lane");
    secondLane.scrollTop = 96;

    act(() => {
      setAssessmentResponse("artifact:artifact-1/block:questn_00001", "choice_10001");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(next, HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(next);

    await waitFor(() => {
      expect(
        screen
          .getByTestId("quiz-stage-viewport")
          .closest("[data-quiz-view-id]")
          ?.getAttribute("data-active-question-id"),
      ).toBe("questn_00002");
      expect(secondLane.scrollTop).toBe(96);
    });

    editor.destroy();
  });

  it("hides after-quiz previous navigation when backtracking is disabled", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-no-backtracking": {
          attemptId: "attempt-after-quiz",
          status: "in_progress",
          currentTargetId: "questn_00002",
        },
      },
    });
    registerQuizQuestionProblem("problem-b", "questn_00002");
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-no-backtracking", {
        allowBacktracking: false,
      }),
    });

    renderWithRuntime(editor);

    await screen.findByRole("button", { name: "Submit quiz" });
    expect(screen.queryByRole("button", { name: "Previous question" })).toBeNull();

    editor.destroy();
  });

  it("blocks after-quiz submission until every question has a response", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-reviewable-finish": {
          attemptId: "attempt-reviewable",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    registerQuizQuestionProblem("problem-b", "questn_00002");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    let received: unknown = null;
    const port = quizPort({
      finishAttempt: async (args) => {
        received = args;
        return canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            status: "completed",
            currentTargetId: null,
            submittedTargetIds: ["questn_00001", "questn_00002"],
            resultsByTargetId: {
              questn_00001: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
              questn_00002: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
            },
          }),
        );
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-reviewable-finish"),
    });

    renderWithRuntime(editor, port);

    expect(screen.queryByRole("button", { name: "Submit quiz" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Next question" }));
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");

    const finish = await screen.findByRole("button", { name: "Submit quiz" });
    expect(requireAssessmentElement(finish, HTMLButtonElement).disabled).toBe(true);

    act(() => {
      setAssessmentResponse("problem-b", "choice_00002");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(finish, HTMLButtonElement).disabled).toBe(false),
    );
    finish.focus();
    fireEvent.click(finish);

    await waitFor(() => {
      expect(received).toMatchObject({
        attemptId: "attempt-reviewable",
        groupId: "artifact:artifact-1/group:quiz-reviewable-finish",
        responsesByTargetId: {
          questn_00001: { kind: "single-select", optionId: "choice_00001" },
          questn_00002: { kind: "single-select", optionId: "choice_00002" },
        },
      });
    });
    expect(screen.queryByRole("button", { name: "Submit quiz" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Quiz complete" })).toHaveFocus();
    expect(assessmentProblem("problem-a")?.submitted).toBe(true);
    expect(assessmentProblem("problem-b")?.submitted).toBe(true);

    editor.destroy();
  });

  it("disables locked question submit until the current required response exists", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-locked-disabled": {
          attemptId: "attempt-locked",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-locked-disabled", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor);

    const submit = await screen.findByRole("button", { name: "Submit answer" });
    expect(requireAssessmentElement(submit, HTMLButtonElement).disabled).toBe(true);

    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(submit, HTMLButtonElement).disabled).toBe(false),
    );

    editor.destroy();
  });

  it("requires a response before after-each-answer submission", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-after-each-disabled": {
          attemptId: "attempt-after-each",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-after-each-disabled", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor);

    const submit = await screen.findByRole("button", { name: "Submit answer" });
    expect(requireAssessmentElement(submit, HTMLButtonElement).disabled).toBe(true);

    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    await waitFor(() =>
      expect(requireAssessmentElement(submit, HTMLButtonElement).disabled).toBe(false),
    );

    editor.destroy();
  });

  it("submits a locked question and pauses before the next port target", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-locked-advance": {
          attemptId: "attempt-locked",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    let received: unknown = null;
    const port = quizPort({
      submitQuestion: async (args) => {
        received = args;
        return canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            currentTargetId: "questn_00002",
            submittedTargetIds: ["questn_00001"],
            resultsByTargetId: {
              questn_00001: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
            },
          }),
        );
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-locked-advance", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor, port);

    const submitAnswer = await screen.findByRole("button", { name: "Submit answer" });
    await waitFor(() =>
      expect(requireAssessmentElement(submitAnswer, HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(submitAnswer);

    await waitFor(() => {
      expect(received).toMatchObject({
        attemptId: "attempt-locked",
        groupId: "artifact:artifact-1/group:quiz-locked-advance",
        targetId: "questn_00001",
        response: { kind: "single-select", optionId: "choice_00001" },
      });
      const quizShell = screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]") as HTMLElement | null;
      expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00001");
    });
    expect(screen.queryByRole("button", { name: "Submit answer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");

    editor.destroy();
  });

  it("keeps after-each-answer learners on the submitted question for review before next", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-after-each-review-pause": {
          attemptId: "attempt-after-each",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    const port = quizPort({
      submitQuestion: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            currentTargetId: "questn_00002",
            submittedTargetIds: ["questn_00001"],
            resultsByTargetId: {
              questn_00001: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
            },
            answerReviewAuthorized: true,
          }),
        ),
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-after-each-review-pause", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor, port);

    const submit = await screen.findByRole("button", { name: "Submit answer" });
    submit.focus();
    fireEvent.click(submit);

    await waitFor(() => {
      expect(
        screen
          .getByTestId("quiz-stage-viewport")
          .closest("[data-quiz-view-id]")
          ?.getAttribute("data-active-question-id"),
      ).toBe("questn_00001");
    });
    expect(screen.queryByRole("button", { name: "Submit answer" })).toBeNull();
    expect(screen.getByTestId("quiz-stage-viewport")).toHaveFocus();
    const next = screen.getByRole("button", { name: "Next question" });
    next.focus();
    fireEvent.click(next);
    expect(screen.getByTestId("quiz-stage-viewport")).toHaveFocus();
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");

    editor.destroy();
  });

  it("does not allow response edits after after-each-answer review appears", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-after-each-readonly": {
          attemptId: "attempt-after-each",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    const port = quizPort({
      submitQuestion: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            currentTargetId: "questn_00002",
            submittedTargetIds: ["questn_00001"],
            resultsByTargetId: {
              questn_00001: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
            },
            answerReviewAuthorized: true,
          }),
        ),
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-after-each-readonly", {
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor, port);

    fireEvent.click(await screen.findByRole("button", { name: "Submit answer" }));
    await screen.findByRole("button", { name: "Next question" });
    act(() => {
      setAssessmentResponse("problem-a", "choice_00002");
    });

    expect(assessmentProblem("problem-a")?.response).toEqual({
      choices: "choice_00001",
    });

    editor.destroy();
  });

  it("allows a retry when an incorrect per-question answer has attempts remaining", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-after-each-retry": {
          attemptId: "attempt-after-each",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    const submittedResponses: unknown[] = [];
    const port = quizPort({
      submitQuestion: async (args) => {
        submittedResponses.push(args.response);
        return canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            currentTargetId: submittedResponses.length === 1 ? "questn_00001" : "questn_00002",
            submittedTargetIds: ["questn_00001"],
            resultsByTargetId: {
              questn_00001:
                submittedResponses.length === 1
                  ? { ...canonicalAssessmentResult, isCorrect: false, score: { scaled: 0 } }
                  : { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
            },
            answerReviewAuthorized: true,
          }),
        );
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-after-each-retry", {
        reviewTiming: "after_each_answer",
        attemptsPerQuestion: 2,
      }),
    });

    renderWithRuntime(editor, port);

    expect(
      scopedAssessmentStore?.getState().transient.responseReady[
        scopeAssessmentProblemId("artifact-1", "problem-a")
      ],
    ).toBe(true);

    const retrySubmit = await screen.findByRole("button", { name: "Submit answer" });
    await waitFor(
      () => expect(requireAssessmentElement(retrySubmit, HTMLButtonElement).disabled).toBe(false),
      {
        timeout: 500,
      },
    );
    fireEvent.click(retrySubmit);

    await waitFor(() => expect(submittedResponses).toHaveLength(1), { timeout: 500 });
    expect(assessmentProblem("problem-a")).toMatchObject({
      attemptNumber: 1,
      submitted: false,
      response: { choices: "choice_00001" },
      checkResult: { isCorrect: false, score: { scaled: 0 } },
      submissionResult: null,
    });

    const retry = await screen.findByRole("button", { name: "Try again" }, { timeout: 500 });
    expect(requireAssessmentElement(retry, HTMLButtonElement).disabled).toBe(true);

    act(() => {
      setAssessmentResponse("problem-a", "choice_00002");
    });

    expect(assessmentProblem("problem-a")).toMatchObject({
      attemptNumber: 1,
      submitted: false,
      response: { choices: "choice_00002" },
      submissionResult: null,
    });
    await waitFor(
      () => expect(requireAssessmentElement(retry, HTMLButtonElement).disabled).toBe(false),
      {
        timeout: 500,
      },
    );

    fireEvent.click(retry);

    await waitFor(
      () => {
        expect(submittedResponses).toEqual([
          { kind: "single-select", optionId: "choice_00001" },
          { kind: "single-select", optionId: "choice_00002" },
        ]);
        expect(screen.getByRole("button", { name: "Next question" })).toBeInTheDocument();
      },
      { timeout: 500 },
    );
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00001");
    fireEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");

    editor.destroy();
  });

  it("keeps locked learners on the current question when submit fails", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-locked-failure": {
          attemptId: "attempt-locked",
          status: "in_progress",
          currentTargetId: "questn_00001",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => {
      setAssessmentResponse("problem-a", "choice_00001");
    });
    const port = quizPort({
      submitQuestion: async () => {
        throw new Error("locked");
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-locked-failure", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor, port);

    fireEvent.click(await screen.findByRole("button", { name: "Submit answer" }));

    await waitFor(() => {
      const quizShell = screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]") as HTMLElement | null;
      expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00001");
    });

    editor.destroy();
  });

  it("does not expose direct previous or next navigation in locked progression", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-locked-nav": {
          attemptId: "attempt-locked",
          status: "in_progress",
          currentTargetId: "questn_00002",
          submittedTargetIds: ["questn_00001"],
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-locked-nav", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByRole("button", { name: "Submit answer" });
    expect(screen.queryByRole("button", { name: "Previous question" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next question" })).toBeNull();
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe("questn_00002");

    editor.destroy();
  });

  it("shows aggregate score for completed quizzes when results are visible", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-results-visible": {
          attemptId: "attempt-results",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-results-visible"),
    });

    renderWithRuntime(editor);

    await screen.findByText("1 / 2");

    editor.destroy();
  });

  it("rounds repeating aggregate scores for learner-facing display", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-rounded-score": {
          attemptId: "attempt-rounded-score",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 1 / 3 },
          maxScore: 1,
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-rounded-score"),
    });

    renderWithRuntime(editor);

    await screen.findByText("33%");
    expect(screen.queryByText("33.33333333333333%")).toBeNull();

    editor.destroy();
  });

  it("suppresses aggregate score for completed quizzes when results are hidden", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-results-hidden": {
          attemptId: "attempt-results",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-results-hidden", {
        reviewDetail: "none",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByText("Quiz complete");
    expect(screen.queryByText("1 / 2")).toBeNull();

    editor.destroy();
  });

  it("allows staged read-only answer review after completion when answers are visible", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-answer-review": {
          attemptId: "attempt-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 1, raw: 2, min: 0, max: 2 },
          answerReviewAuthorized: true,
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-answer-review", {
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor);

    const controls = await screen.findByTestId("quiz-answer-review-controls");
    const reviewContext = await screen.findByTestId("quiz-answer-review-context");
    const completion = screen.getByTestId("quiz-completion-summary");
    const stage = screen.getByTestId("quiz-stage-viewport");
    const containerChildren = [...(reviewContext.parentElement?.children ?? [])];

    expect(reviewContext.textContent).toBe("Reviewing answersQuestion 1 of 2");
    expect(controls.textContent).not.toContain("Reviewing");
    expect(containerChildren.indexOf(completion)).toBeLessThan(
      containerChildren.indexOf(reviewContext),
    );
    expect(containerChildren.indexOf(reviewContext)).toBeLessThan(containerChildren.indexOf(stage));
    expect(stage.closest("[data-quiz-view-id]")?.getAttribute("data-active-question-id")).toBe(
      "questn_00001",
    );

    fireEvent.click(screen.getByRole("button", { name: "Next question" }));
    expect(reviewContext.textContent).toBe("Reviewing answersQuestion 2 of 2");
    expect(stage.closest("[data-quiz-view-id]")?.getAttribute("data-active-question-id")).toBe(
      "questn_00002",
    );

    editor.destroy();
  });

  it("requests host-authorized quiz answer reveal for completed answer review", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-host-reveal": {
          attemptId: "attempt-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 1, raw: 2, min: 0, max: 2 },
        },
      },
    });
    let received: unknown = null;
    const port = quizPort({
      revealAnswers: async (args) => {
        received = args;
        return canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            status: "completed",
            currentTargetId: null,
            score: { scaled: 1, raw: 2, min: 0, max: 2 },
            answerReviewAuthorized: true,
          }),
        );
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-host-reveal", {
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor, port);

    await waitFor(() => {
      expect(received).toEqual({
        attemptId: "attempt-review",
        groupId: "artifact:artifact-1/group:quiz-host-reveal",
      });
    });
    await screen.findByTestId("quiz-answer-review-controls");
    expect(assessmentQuiz("quiz-host-reveal")?.answerReviewAuthorized).toBe(true);

    editor.destroy();
  });

  it("keeps result-only completion on the summary without answer-review controls", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-result-only-review": {
          attemptId: "attempt-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 1, raw: 2, min: 0, max: 2 },
          answerReviewAuthorized: true,
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-result-only-review", {
        reviewDetail: "result_only",
      }),
    });

    renderWithRuntime(editor);

    expect(await screen.findByTestId("quiz-completion-summary")).toHaveTextContent("2 / 2");
    expect(screen.queryByTestId("quiz-answer-review-context")).toBeNull();
    expect(screen.queryByTestId("quiz-answer-review-controls")).toBeNull();
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBeNull();

    editor.destroy();
  });

  it("does not enter child answer review for a result-only quiz", async () => {
    hydrateCompletedQuizMcqReview("quiz-result-only-child-review", {
      answerReviewAuthorized: true,
      reviewDetail: "result_only",
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizMcqDocument("quiz-result-only-child-review", {
        reviewDetail: "result_only",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByText("Quiz complete");
    expect(screen.queryByTestId("quiz-answer-review-controls")).toBeNull();
    expect(answerRevealButtonLabel()).toBeNull();
    expect(choiceDescription("choice_00002")).toBeNull();

    editor.destroy();
  });

  it("does not expose child answer reveal controls when quiz review is hidden", async () => {
    hydrateCompletedQuizMcqReview("quiz-hidden-child-review", {
      answerReviewAuthorized: false,
      reviewDetail: "none",
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizMcqDocument("quiz-hidden-child-review", {
        reviewDetail: "none",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByText("Quiz complete");
    expect(answerRevealButtonLabel()).toBeNull();
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBeNull();

    editor.destroy();
  });

  it("toggles between the submitted and correct answer in full quiz review", async () => {
    hydrateCompletedQuizMcqReview("quiz-full-child-review", {
      answerReviewAuthorized: true,
      reviewDetail: "full_review",
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizMcqDocument("quiz-full-child-review", {
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor);

    const reviewControls = await screen.findByTestId("quiz-answer-review-controls");
    const showAnswer = within(reviewControls).getByRole("button", { name: "Show answer" });
    expect(showAnswer).toHaveAttribute("aria-pressed", "false");
    expect(showAnswer).toHaveTextContent("Show answer");
    expect(choiceDescription("choice_00001")).toBe("Submitted answer, incorrect");
    expect(choiceDescription("choice_00002")).toBeNull();

    fireEvent.click(showAnswer);

    await waitFor(() => expect(showAnswer).toHaveAttribute("aria-pressed", "true"));
    expect(showAnswer).toHaveTextContent("Answer revealed");
    expect(choiceDescription("choice_00001")).toBeNull();
    expect(choiceDescription("choice_00002")).toBe("Selected answer, correct");

    fireEvent.click(showAnswer);

    await waitFor(() => expect(showAnswer).toHaveAttribute("aria-pressed", "false"));
    expect(showAnswer).toHaveTextContent("Show answer");
    expect(choiceDescription("choice_00001")).toBe("Submitted answer, incorrect");
    expect(choiceDescription("choice_00002")).toBeNull();

    editor.destroy();
  });

  it("keeps the given Fill response durable while visually substituting authorized detail in full review", async () => {
    hydrateCompletedQuizFillReview("quiz-full-fill-review", {
      answerReviewAuthorized: true,
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizFillBlanksDocument("quiz-full-fill-review", {
        reviewDetail: "full_review",
      }),
    });

    renderWithRuntime(editor);

    const reviewControls = await screen.findByTestId("quiz-answer-review-controls");
    const input = screen.getByRole("textbox", { name: "Blank 1 of 1, city" });
    const showAnswer = within(reviewControls).getByRole("button", { name: "Show answer" });
    expect(showAnswer).toHaveAttribute("aria-pressed", "false");
    expect(input).toHaveValue("London");
    expect(input).toHaveAttribute("readonly");
    expect(screen.queryByText("Correct answer: Paris")).toBeNull();

    fireEvent.click(showAnswer);

    await waitFor(() => expect(showAnswer).toHaveAttribute("aria-pressed", "true"));
    expect(input).toHaveValue("Paris");
    expect(assessmentProblem("artifact:artifact-1/block:fillquest001")?.response).toEqual({
      kind: "fill-blanks",
      blanks: [{ blankId: "blank_000001", value: "London" }],
    });
    expect(screen.queryByText("Private authored answer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show feedback for blank 1 of 1" }));
    expect(await screen.findByText("Authorized host feedback")).toBeInTheDocument();

    fireEvent.click(showAnswer);

    await waitFor(() => expect(input).toHaveValue("London"));

    editor.destroy();
  });

  it("renders the in-canvas Fill quick action through the App control", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: runtimeQuizFillBlanksDocument("quiz-fill-authoring"),
    });

    renderEditor(editor);

    const action = await screen.findByRole("button", { name: "Create blank" });
    expect(action).toHaveClass("sc-icon-button", "sc-app-quiz__quick-action");
    expect(action).not.toHaveClass("sc-menu-icon-button");

    editor.destroy();
  });

  it("keeps Fill details out of result-only completion", async () => {
    hydrateCompletedQuizFillReview("quiz-result-only-fill-review", {
      answerReviewAuthorized: true,
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizFillBlanksDocument("quiz-result-only-fill-review", {
        reviewDetail: "result_only",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByText("Quiz complete");
    expect(screen.queryByTestId("quiz-answer-review-controls")).toBeNull();
    expect(screen.queryByText("Correct answer: Paris")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show feedback" })).toBeNull();
    expect(screen.queryByText("Private authored answer")).toBeNull();

    editor.destroy();
  });

  it("suppresses staged answer review when results are hidden even if answers are visible", async () => {
    seedAssessmentStore({
      quizzes: {
        "quiz-results-hidden-answer-visible": {
          attemptId: "attempt-review",
          status: "completed",
          currentTargetId: null,
          score: { scaled: 1, raw: 2, min: 0, max: 2 },
        },
      },
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-results-hidden-answer-visible", {
        reviewDetail: "none",
      }),
    });

    renderWithRuntime(editor);

    await screen.findByText("Quiz complete");
    expect(screen.queryByText("2 / 2")).toBeNull();
    expect(screen.queryByTestId("quiz-answer-review-controls")).toBeNull();
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBeNull();

    editor.destroy();
  });

  it("shows the locked timer only after a timed locked attempt starts", async () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date("2026-06-18T08:00:00.000Z").getTime());
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-timer-start", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
        timer: { enabled: true, durationSeconds: 2 },
      }),
    });
    const port = quizPort({
      startAttempt: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: "attempt-timer",
            groupId: args.groupId,
            currentTargetId: "questn_00001",
            expiresAt: "2026-06-18T08:00:02.000Z",
          }),
        ),
    });

    renderWithRuntime(editor, port);

    expect(screen.queryByTestId("quiz-timer")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Start quiz" }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("quiz-timer").textContent).toBe("00:02");

    editor.destroy();
  });

  it("keeps the visible timer quiet while announcing only meaningful thresholds", async () => {
    const view = render(<QuizTimer remainingSeconds={30} />);
    const timer = screen.getByRole("timer");
    const announcement = screen.getByTestId("quiz-timer-announcement");

    expect(timer).not.toHaveAttribute("aria-live", "assertive");
    expect(timer).toHaveAttribute("data-course-state", "warning");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveTextContent("30 seconds remaining.");

    view.rerender(<QuizTimer remainingSeconds={29} />);
    expect(announcement).toHaveTextContent("30 seconds remaining.");
    view.rerender(<QuizTimer remainingSeconds={10} />);
    expect(timer).toHaveAttribute("data-course-state", "error");
    expect(announcement).toHaveTextContent("10 seconds remaining.");
    view.rerender(<QuizTimer remainingSeconds={9} />);
    expect(announcement).toHaveTextContent("10 seconds remaining.");
  });

  it("formats the timer name and delayed threshold announcement with the mounted locale", () => {
    const view = render(
      <UiLocaleProvider uiLocale="ar-EG">
        <QuizTimer remainingSeconds={31} />
      </UiLocaleProvider>,
    );
    const announcement = screen.getByTestId("quiz-timer-announcement");
    expect(announcement).toBeEmptyDOMElement();

    view.rerender(
      <UiLocaleProvider uiLocale="ar-EG">
        <QuizTimer remainingSeconds={1} />
      </UiLocaleProvider>,
    );
    expect(screen.getByRole("timer", { name: "Time remaining ٠٠:٠١" })).toBeInTheDocument();
    expect(announcement).toHaveTextContent("١ second remaining.");
  });

  it("announces the actual remaining seconds when delayed ticks skip thresholds", () => {
    const view = render(<QuizTimer remainingSeconds={31} />);
    const announcement = screen.getByTestId("quiz-timer-announcement");
    expect(announcement).toBeEmptyDOMElement();

    view.rerender(<QuizTimer remainingSeconds={29} />);
    expect(screen.getByRole("timer")).toHaveTextContent("00:29");
    expect(announcement).toHaveTextContent("29 seconds remaining.");
    view.rerender(<QuizTimer remainingSeconds={28} />);
    expect(announcement).toHaveTextContent("29 seconds remaining.");

    view.rerender(<QuizTimer remainingSeconds={11} />);
    view.rerender(<QuizTimer remainingSeconds={9} />);
    expect(screen.getByRole("timer")).toHaveTextContent("00:09");
    expect(announcement).toHaveTextContent("9 seconds remaining.");
    view.rerender(<QuizTimer remainingSeconds={10} />);
    view.rerender(<QuizTimer remainingSeconds={8} />);
    expect(announcement).toHaveTextContent("9 seconds remaining.");

    view.rerender(<QuizTimer remainingSeconds={0} />);
    expect(announcement).toBeEmptyDOMElement();
  });

  it("uses only the most urgent threshold when a tick crosses both", () => {
    const view = render(<QuizTimer remainingSeconds={31} />);
    const announcement = screen.getByTestId("quiz-timer-announcement");

    view.rerender(<QuizTimer remainingSeconds={1} />);
    expect(announcement).toHaveTextContent("1 second remaining.");
    view.rerender(<QuizTimer remainingSeconds={30} />);
    expect(announcement).toHaveTextContent("1 second remaining.");
  });

  it("keeps off-threshold mounts and ticks that jump directly to expiry quiet", () => {
    const view = render(<QuizTimer key="first" remainingSeconds={31} />);
    const announcement = screen.getByTestId("quiz-timer-announcement");
    view.rerender(<QuizTimer key="first" remainingSeconds={0} />);
    expect(announcement).toBeEmptyDOMElement();

    view.rerender(<QuizTimer key="second" remainingSeconds={9} />);
    expect(screen.getByTestId("quiz-timer-announcement")).toBeEmptyDOMElement();
    view.rerender(<QuizTimer key="third" remainingSeconds={10} />);
    expect(screen.getByTestId("quiz-timer-announcement")).toHaveTextContent(
      "10 seconds remaining.",
    );
  });

  it("continues a started timer while an enclosing tab panel is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-18T08:00:00.000Z"));
    seedAssessmentStore({
      quizzes: {
        "quiz-hidden-timer": {
          attemptId: "attempt-hidden-timer",
          status: "in_progress",
          currentTargetId: "questn_00001",
          expiresAt: "2026-06-18T08:00:05.000Z",
        },
      },
    });
    const port = quizPort();
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-hidden-timer", {
        timer: { enabled: true, durationSeconds: 5 },
      }),
    });
    const view = renderWithRuntime(editor, port);

    expect((await screen.findByTestId("quiz-timer")).textContent).toBe("00:05");
    view.rerender(runtimeQuizTree(editor, port, true));

    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });

    expect(screen.getByTestId("quiz-timer").textContent).toBe("00:04");

    editor.destroy();
  });

  it.each(["dismissal", "replacement", "unmount"])(
    "keeps the Quiz Block deadline overlay through terminal state until %s",
    async (end) => {
      vi.useFakeTimers();
      const schedule = vi.spyOn(window, "setTimeout");
      const cancel = vi.spyOn(window, "clearTimeout");
      vi.setSystemTime(new Date("2026-06-18T08:00:00.000Z"));
      seedAssessmentStore({
        quizzes: {
          "quiz-timer-submit": {
            attemptId: "attempt-timer",
            status: "in_progress",
            currentTargetId: "questn_00001",
            expiresAt: "2026-06-18T08:00:01.000Z",
          },
        },
      });
      registerQuizQuestionProblem("problem-a", "questn_00001");
      act(() => {
        setAssessmentResponse("problem-a", "choice_00001");
      });
      const submitted: string[] = [];
      const expired = (args: { attemptId: string; groupId: string }) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            status: "expired",
            currentTargetId: null,
            finishedAt: "2026-06-18T08:00:01.000Z",
            submittedTargetIds: ["questn_00001"],
          }),
        );
      const port = quizPort({
        submitQuestion: async (args) => {
          submitted.push(args.targetId);
          return expired(args);
        },
        finishAttempt: async (args) => expired(args),
      });
      const editor = createQuizEditor({
        editable: false,
        content: runtimeQuizDocument("quiz-timer-submit", {
          allowBacktracking: false,
          reviewTiming: "after_each_answer",
          timer: { enabled: true, durationSeconds: 1 },
        }),
      });

      try {
        const view = render(<StrictMode>{runtimeQuizTree(editor, port)}</StrictMode>);
        await act(async () => vi.advanceTimersByTimeAsync(0));
        expect(screen.getByTestId("quiz-timer")).toHaveTextContent("00:01");

        await act(async () => {
          vi.advanceTimersByTime(1000);
          await Promise.resolve();
        });

        const terminal = assessmentQuiz("quiz-timer-submit");
        const store = scopedAssessmentStore;
        if (!terminal || !store) throw new Error("Expected a mounted quiz attempt");
        expect(terminal.status).toBe("expired");
        expect(screen.getByTestId("quiz-times-up")).toBeInTheDocument();
        expect(submitted).toEqual(["questn_00001"]);
        const overlayTimers = () => schedule.mock.calls.filter(([, delay]) => delay === 1400);
        expect(overlayTimers()).toHaveLength(1);
        const timeout =
          schedule.mock.results[schedule.mock.calls.findIndex(([, delay]) => delay === 1400)]
            ?.value;

        const publishAttempt = (attempt: QuizAttemptState) =>
          act(() => {
            const { durable } = store.getState();
            store.setState({
              durable: { ...durable, quizzes: { ...durable.quizzes, [attempt.groupId]: attempt } },
            });
          });
        await act(async () => vi.advanceTimersByTime(700));
        publishAttempt({ ...terminal, answerReviewAuthorized: true });
        expect(screen.getByTestId("quiz-times-up")).toBeInTheDocument();
        expect(overlayTimers()).toHaveLength(1);

        if (end === "replacement") {
          publishAttempt({ ...terminal, attemptId: "replacement-attempt" });
          expect(screen.queryByTestId("quiz-times-up")).not.toBeInTheDocument();
          expect(cancel).toHaveBeenCalledWith(timeout);
          publishAttempt(terminal);
          expect(screen.queryByTestId("quiz-times-up")).not.toBeInTheDocument();
        } else if (end === "unmount") {
          view.unmount();
          expect(cancel).toHaveBeenCalledWith(timeout);
        } else {
          await act(async () => vi.advanceTimersByTime(699));
          expect(screen.getByTestId("quiz-times-up")).toBeInTheDocument();
          await act(async () => vi.advanceTimersByTime(1));
          expect(screen.queryByTestId("quiz-times-up")).not.toBeInTheDocument();
          expect(screen.getByTestId("quiz-expired-summary")).toBeInTheDocument();
        }
        await act(async () => vi.advanceTimersByTime(1400));
        expect(submitted).toEqual(["questn_00001"]);
        expect(overlayTimers()).toHaveLength(1);
      } finally {
        editor.destroy();
      }
    },
  );

  it("expires a locked timed quiz without submitting an empty current response", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-18T08:00:00.000Z"));
    seedAssessmentStore({
      quizzes: {
        "quiz-timer-empty": {
          attemptId: "attempt-timer",
          status: "in_progress",
          currentTargetId: "questn_00001",
          expiresAt: "2026-06-18T08:00:01.000Z",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    const submitted: string[] = [];
    const port = quizPort({
      submitQuestion: async (args) => {
        submitted.push(args.targetId);
        return canonicalQuizOutcome(attemptState({ status: "expired" }));
      },
      finishAttempt: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            status: "expired",
            currentTargetId: null,
          }),
        ),
    });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-timer-empty", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
        timer: { enabled: true, durationSeconds: 1 },
      }),
    });

    renderWithRuntime(editor, port);
    expect((await screen.findByTestId("quiz-timer")).textContent).toBe("00:01");

    screen.getByTestId("quiz-stage-viewport").focus();
    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });

    expect(submitted).toEqual([]);
    expect(assessmentQuiz("quiz-timer-empty")?.status).toBe("expired");
    expect(screen.getByTestId("quiz-times-up")).toHaveFocus();
    await act(async () => vi.advanceTimersByTimeAsync(1400));
    expect(screen.getByRole("heading", { name: "Time's up" })).toHaveFocus();

    editor.destroy();
  });

  it.each([true, false])(
    "locks a timed answer after a lost reply (status lookup available: %s)",
    async (available) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-06-18T08:00:00.000Z"));
      const quizId = "quiz-timer-status";
      const expiresAt = "2026-06-18T08:05:00.000Z";
      seedAssessmentStore({
        quizzes: {
          [quizId]: {
            attemptId: "attempt-timer",
            status: "in_progress",
            currentTargetId: "questn_00001",
            expiresAt,
          },
        },
      });
      registerQuizQuestionProblem("problem-a", "questn_00001");
      act(() => setAssessmentResponse("problem-a", "choice_00001"));
      type QuizPort = NonNullable<AssessmentPort["quiz"]>;
      const submitQuestion = vi
        .fn<QuizPort["submitQuestion"]>()
        .mockRejectedValue(new Error("Reply lost"));
      const finishAttempt = vi.fn<QuizPort["finishAttempt"]>();
      const readAttempt = vi
        .fn<NonNullable<QuizPort["readAttempt"]>>()
        .mockImplementation(async (args) =>
          canonicalQuizOutcome(
            attemptState({
              ...args,
              startedAt: assessmentQuiz(quizId)?.startedAt ?? null,
              expiresAt,
              status: "completed",
              currentTargetId: null,
              submittedTargetIds: ["questn_00001"],
              finishedAt: "2026-06-18T08:00:01.000Z",
              score: { scaled: 1 },
              resultsByTargetId: {
                questn_00001: {
                  ...canonicalAssessmentResult,
                  isCorrect: true,
                  score: { scaled: 1 },
                },
              },
            }),
          ),
        );
      const editor = createQuizEditor({
        editable: false,
        content: runtimeQuizDocument(quizId, {
          allowBacktracking: false,
          reviewTiming: "after_each_answer",
          timer: { enabled: true, durationSeconds: 300 },
        }),
      });

      try {
        renderWithRuntime(
          editor,
          quizPort({ submitQuestion, finishAttempt, ...(available ? { readAttempt } : {}) }),
        );
        fireEvent.click(await screen.findByRole("button", { name: "Submit answer" }));
        await screen.findByText(/Couldn’t confirm whether your timed answer was received/);
        expect(screen.queryByRole("button", { name: "Submit answer" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
        if (available) {
          fireEvent.click(screen.getByRole("button", { name: "Check submission status" }));
          expect(await screen.findByTestId("quiz-completion-summary")).toBeInTheDocument();
          expect(readAttempt).toHaveBeenCalledOnce();
        } else {
          expect(screen.getByText(/Contact course support/)).toBeInTheDocument();
          expect(
            screen.queryByRole("button", { name: "Check submission status" }),
          ).not.toBeInTheDocument();
          await act(async () => vi.advanceTimersByTime(301_000));
          expect(screen.getByText(/Contact course support/)).toBeInTheDocument();
        }
        expect(submitQuestion).toHaveBeenCalledOnce();
        expect(finishAttempt).not.toHaveBeenCalled();
      } finally {
        editor.destroy();
      }
    },
  );

  it("retries a frozen timed answer after the host confirms it was never sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-06-18T08:00:00.000Z"));
    seedAssessmentStore({
      quizzes: {
        "quiz-timer-retry": {
          attemptId: "attempt-timer",
          status: "in_progress",
          currentTargetId: "questn_00001",
          expiresAt: "2026-06-18T08:00:01.000Z",
        },
      },
    });
    registerQuizQuestionProblem("problem-a", "questn_00001");
    act(() => setAssessmentResponse("problem-a", "choice_00001"));
    type QuizPort = NonNullable<AssessmentPort["quiz"]>;
    const completed = (args: { attemptId: string; groupId: string }) =>
      canonicalQuizOutcome(
        attemptState({
          attemptId: args.attemptId,
          groupId: args.groupId,
          status: "completed",
          currentTargetId: null,
          submittedTargetIds: ["questn_00001"],
          finishedAt: "2026-06-18T08:00:01.000Z",
          score: { scaled: 1 },
          resultsByTargetId: {
            questn_00001: { ...canonicalAssessmentResult, isCorrect: true, score: { scaled: 1 } },
          },
        }),
      );
    const submitQuestion = vi
      .fn<QuizPort["submitQuestion"]>()
      .mockRejectedValueOnce(new QuizQuestionNotDispatchedError("Grade delivery is unconfirmed"))
      .mockImplementation(async (args) => completed(args));
    const finishAttempt = vi
      .fn<QuizPort["finishAttempt"]>()
      .mockImplementation(async (args) => completed(args));
    const port = quizPort({ submitQuestion, finishAttempt });
    const editor = createQuizEditor({
      editable: false,
      content: runtimeQuizDocument("quiz-timer-retry", {
        allowBacktracking: false,
        reviewTiming: "after_each_answer",
        timer: { enabled: true, durationSeconds: 1 },
      }),
    });

    renderWithRuntime(editor, port);
    expect((await screen.findByTestId("quiz-timer")).textContent).toBe("00:01");

    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });

    expect(screen.getByText("Couldn’t finish the timed attempt.")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(3000));
    expect(finishAttempt).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Submit answer" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("quiz-expired-summary")).not.toBeInTheDocument();

    const retry = screen.getByRole("button", { name: "Retry ending timed attempt" });
    await act(async () => {
      retry.click();
      retry.click();
    });
    expect(submitQuestion).toHaveBeenCalledTimes(2);
    expect(submitQuestion.mock.calls[1]).toEqual(submitQuestion.mock.calls[0]);
    expect(finishAttempt).toHaveBeenCalledOnce();
    expect(assessmentQuiz("quiz-timer-retry")?.status).toBe("completed");

    editor.destroy();
  });

  it("lists only assessment question catalog entries in an empty quiz", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [{ type: "quiz" }],
      },
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-add-question-stage");

    expect(screen.queryByRole("button", { name: /Multiple choice/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quiz" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Callout" })).toBeNull();

    editor.destroy();
  });

  it("discovers and inserts Drag and Drop through its ordinary assessment capability", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: { type: "doc", content: [{ type: "quiz" }] },
      blockExtensions: [TestAssessmentQuestionNode, DragDropAuthoringExtension],
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-add-question-stage");

    const addDragDrop = screen.getByRole("button", { name: /Drag and Drop/ });
    fireEvent.click(addDragDrop);

    const question = editor.getJSON().content?.[0]?.content?.[0];
    expect(question?.type).toBe("drag_drop");
    expect(builtInBlockRegistry.assessmentNodeTypes).toContain("drag_drop");
    expect(builtInBlockRegistry.getByNodeType("drag_drop")?.capabilities?.assessment).toBeDefined();

    editor.destroy();
  });

  it("keeps Plus assessment discovery isolated across two simultaneous editors", async () => {
    const coreEditor = createQuizEditor({
      editable: true,
      content: { type: "doc", content: [{ type: "quiz" }] },
    });
    const plusEditor = createQuizEditor({
      editable: true,
      content: { type: "doc", content: [{ type: "quiz" }] },
      application: plusQuizApplication,
      blockExtensions: plusQuizBlockExtensions,
    });

    render(
      assessmentRuntimeTree(
        <>
          <div data-testid="core-quiz-editor">
            <EditorContent editor={coreEditor} />
          </div>
          <div data-testid="plus-quiz-editor">
            <EditorContent editor={plusEditor} />
          </div>
        </>,
        null,
      ),
    );

    const core = within(screen.getByTestId("core-quiz-editor"));
    const plus = within(screen.getByTestId("plus-quiz-editor"));
    await core.findByTestId("quiz-add-question-stage");
    await plus.findByTestId("quiz-add-question-stage");

    expect(core.queryByRole("button", { name: /Plus assessment question/ })).toBeNull();
    expect(plus.queryByRole("button", { name: /Plus assessment question/ })).toBeInTheDocument();
    expect(plus.queryByRole("button", { name: /Plus non-assessment question/ })).toBeNull();
    expect(plus.queryByRole("button", { name: /Plus schema-incompatible question/ })).toBeNull();

    coreEditor.destroy();
    plusEditor.destroy();
  });

  it("inserts a Plus assessment with a stable ID and exposes only its declared action control", async () => {
    plusQuizQuickActionTargetId = null;
    const editor = createQuizEditor({
      editable: true,
      content: { type: "doc", content: [{ type: "quiz" }] },
      application: plusQuizApplication,
      blockExtensions: plusQuizBlockExtensions,
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-add-question-stage");
    fireEvent.click(screen.getByRole("button", { name: /Plus assessment question/ }));

    const child = editor.getJSON().content?.[0]?.content?.[0];
    const insertedId = child && "attrs" in child ? child.attrs?.["id"] : undefined;
    expect(child?.type).toBe(PLUS_ASSESSMENT_NODE_TYPE);
    expect(insertedId).toEqual(expect.stringMatching(STABLE_ID_PATTERN));

    const quickAction = await screen.findByRole("button", {
      name: "Run Plus question action",
    });
    expect(screen.queryByRole("button", { name: "Plus question path setting" })).toBeNull();
    fireEvent.click(quickAction);
    expect(plusQuizQuickActionTargetId).toBe(insertedId);

    editor.destroy();
  });

  it("inserts an MCQ catalog item as a direct quiz child", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [{ type: "quiz" }],
      },
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-add-question-stage");

    const mcqButton = screen.queryByRole("button", { name: /Multiple choice/ });
    expect(mcqButton).toBeInTheDocument();
    if (!mcqButton) throw new Error("Multiple choice add option did not render");

    fireEvent.click(mcqButton);

    const quiz = editor.getJSON().content?.[0];
    const child = quiz?.content?.[0];
    expect(child?.type).toBe("mcq");
    const childAttrs = child && "attrs" in child ? child.attrs : undefined;
    expect(typeof childAttrs?.["id"]).toBe("string");
    expect(childAttrs?.["frame"]).toMatchObject({ align: "start" });
    expect(quiz?.content).toHaveLength(1);

    editor.destroy();
  });

  it("inherits alignment from an existing sibling when adding a quiz question", async () => {
    const content = quizMcqDocument("quiz-aligned-question", {
      placement: "flow",
      questionIds: ["questn_00001"],
    });
    const firstQuestion = content.content?.[0]?.content?.[0];
    if (!firstQuestion) throw new Error("Expected an existing quiz question");
    firstQuestion.attrs = {
      ...firstQuestion.attrs,
      frame: { align: "end", widthMode: "fill", widthPercent: 100 },
    };
    const editor = createQuizEditor({ editable: true, content });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");
    fireEvent.click(screen.getByTestId("quiz-strip-add"));

    const mcqButton = screen.queryByRole("button", { name: /Multiple choice/ });
    expect(mcqButton).toBeInTheDocument();
    if (!mcqButton) throw new Error("Multiple choice add option did not render");
    fireEvent.click(mcqButton);

    const inserted = editor.getJSON().content?.[0]?.content?.[1];
    const insertedAttrs = inserted && "attrs" in inserted ? inserted.attrs : undefined;
    expect(insertedAttrs?.["frame"]).toMatchObject({ align: "end" });
    const insertedId = insertedAttrs?.["id"];
    expect(
      screen
        .getByTestId("quiz-stage-viewport")
        .closest("[data-quiz-view-id]")
        ?.getAttribute("data-active-question-id"),
    ).toBe(insertedId);

    editor.destroy();
  });

  it("undoes an aligned quiz question insertion as one authored change", async () => {
    const content = quizMcqDocument("quiz-undo-question", {
      placement: "flow",
      questionIds: ["questn_00001"],
    });
    const editor = createQuizEditor({ editable: true, content, undoRedo: true });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");
    const beforeQuiz = editor.getJSON().content?.[0];
    fireEvent.click(screen.getByTestId("quiz-strip-add"));

    const mcqButton = screen.queryByRole("button", { name: /Multiple choice/ });
    expect(mcqButton).toBeInTheDocument();
    if (!mcqButton) throw new Error("Multiple choice add option did not render");
    fireEvent.click(mcqButton);

    expect(editor.getJSON().content?.[0]?.content).toHaveLength(2);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON().content?.[0]).toEqual(beforeQuiz);
    expect(editor.commands.undo()).toBe(false);

    editor.destroy();
  });

  it("marks the strip add-question popover as editor floating authoring chrome", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            content: [{ type: "test_assessment_question", attrs: { id: "questn_00001" } }],
          },
        ],
      },
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");

    fireEvent.click(screen.getByTestId("quiz-strip-add"));

    const title = await screen.findByText("Pick a question type");
    const popover = title.closest(`[${AUTHORING_CHROME_ATTR}]`);
    expect(popover?.getAttribute(AUTHORING_CHROME_ATTR)).toBe(AuthoringChromeKind.Popover);

    const mcqButton = screen.queryByRole("button", { name: /Multiple choice/ });
    expect(mcqButton).toBeInTheDocument();
    if (!mcqButton) throw new Error("Multiple choice add option did not render");

    fireEvent.click(mcqButton);

    const quiz = editor.getJSON().content?.[0];
    expect(quiz?.content).toHaveLength(2);
    expect(quiz?.content?.[1]?.type).toBe("mcq");

    editor.destroy();
  });

  it("keeps one active child stage selectable without changing document order", async () => {
    const user = userEvent.setup();
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            content: [
              { type: "test_assessment_question", attrs: { id: "questn_00001" } },
              { type: "test_assessment_question", attrs: { id: "questn_00002" } },
            ],
          },
        ],
      },
    });

    renderEditor(editor);
    await waitFor(
      () => {
        if (!screen.queryByTestId("quiz-stage-selector")) {
          throw new Error("quiz stage selector did not render");
        }
      },
      { timeout: 1000 },
    );

    const viewport = screen.queryByTestId("quiz-stage-viewport");
    expect(viewport).toBeInTheDocument();
    if (!viewport) return;
    const quizShell = viewport.closest("[data-quiz-view-id]") as HTMLElement | null;
    expect(quizShell).toBeInTheDocument();
    if (!quizShell) return;
    expect(screen.getByRole("button", { name: "Question 1" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(quizShell.getAttribute("data-active-question-index")).toBe("0");

    await user.click(screen.getByRole("button", { name: "Question 2" }));

    expect(screen.getByRole("button", { name: "Question 2" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(quizShell.getAttribute("data-active-question-index")).toBe("1");
    expect(editor.getJSON().content?.[0]?.content?.map((child) => child.type)).toEqual([
      "test_assessment_question",
      "test_assessment_question",
    ]);

    editor.destroy();
  });

  it("reorders questions from the strip and preserves projected target order", async () => {
    const content = quizMcqDocument("quiz-reorder", {
      placement: "flow",
      questionIds: ["questn_00001", "questn_00002"],
    });
    const firstQuestion = content.content?.[0]?.content?.[0];
    const secondQuestion = content.content?.[0]?.content?.[1];
    if (!firstQuestion || !secondQuestion) throw new Error("Expected two quiz questions");
    firstQuestion.attrs = {
      ...firstQuestion.attrs,
      frame: { align: "end", widthMode: "fill" },
    };
    secondQuestion.attrs = {
      ...secondQuestion.attrs,
      frame: { align: "center", widthMode: "fill" },
    };
    const editor = createQuizEditor({
      editable: true,
      content,
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");

    const options = screen.getByRole("button", { name: "Question 2 options" });
    fireEvent.pointerDown(options);
    fireEvent.mouseDown(options);
    fireEvent.click(options);
    const moveEarlier = await screen.findByText("Move earlier", {}, { timeout: 1000 });
    fireEvent.click(moveEarlier);

    const quiz = editor.getJSON().content?.[0];
    expect(
      quiz?.content?.map((child) => ("attrs" in child ? child.attrs?.["id"] : undefined)),
    ).toEqual(["questn_00002", "questn_00001"]);
    const quizShell = screen
      .getByTestId("quiz-stage-viewport")
      .closest("[data-quiz-view-id]") as HTMLElement | null;
    expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00002");
    expect(
      projectAssessmentDocument(
        { status: "supported", canonicalDocument: editor.getJSON() },
        builtInBlockRegistry,
        builtInSurfaceVariantRegistry,
      ).groups[0]?.targetIds,
    ).toEqual(["questn_00002", "questn_00001"]);
    expect(
      quiz?.content?.map((child) => ("attrs" in child ? child.attrs?.["frame"] : undefined)),
    ).toEqual([
      expect.objectContaining({ align: "center" }),
      expect.objectContaining({ align: "end" }),
    ]);

    editor.destroy();
  });

  it("does not infer Quiz membership from a nearby Surface-owned target", () => {
    const canonicalDocument = quizMcqDocument("quiz-nearby1", {
      placement: "flow",
      questionIds: ["questn_00001"],
    });
    requirePresent(canonicalDocument.content).push({
      type: "surface",
      attrs: { id: "surface00017", variant: "nearby-assessment-surface" },
    });
    const surfaceTarget = AssessmentTargetContractSchema.parse({
      schemaVersion: 2,
      targetId: "surfaceQ0001",
      blockId: "surfaceQ0001",
      blockType: "test-surface-assessment",
      interaction: {
        kind: "single-select",
        options: [{ id: "option000003", label: "Surface option" }],
      },
      assessment: {
        kind: "single-select",
        correctOptionId: "option000003",
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
      },
    });
    const ordinarySurface = builtInSurfaceVariantRegistry.get("page-default");
    if (!ordinarySurface) throw new Error("Expected the ordinary test Surface variant");
    const nearbySurfaceVariants = {
      get(variantId: string) {
        if (variantId !== "nearby-assessment-surface") {
          return builtInSurfaceVariantRegistry.get(variantId);
        }
        return {
          ...ordinarySurface,
          id: "nearby-assessment-surface",
          assessmentTargets: {
            projectTargets: () => [surfaceTarget],
            projectLearnerSurface: (surface: JSONContent) => surface,
          },
        };
      },
    };

    const projection = projectAssessmentDocument(
      { status: "supported", canonicalDocument },
      builtInBlockRegistry,
      nearbySurfaceVariants,
    );

    expect(projection.targets.map((target) => target.targetId)).toEqual([
      "questn_00001",
      "surfaceQ0001",
    ]);
    expect(projection.groups).toEqual([expect.objectContaining({ targetIds: ["questn_00001"] })]);
  });

  it("reorders differently sized questions non-adjacently with one dispatch and one undo", () => {
    const editor = createQuizEditor({
      editable: true,
      undoRedo: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-atomic-reorder" },
            content: [
              mcqQuestion("questn_00001"),
              { type: "test_assessment_question", attrs: { id: "questn_00002" } },
              mcqQuestion("questn_00003"),
            ],
          },
        ],
      },
    });
    const quizNode = editor.state.doc.child(0);
    expect(quizNode.child(0).nodeSize).not.toBe(quizNode.child(1).nodeSize);
    let reorderQuestion: ((sourceKey: string, targetKey: string) => void) | null = null;
    render(
      <QuizReorderControllerHarness
        editor={editor}
        node={quizNode}
        onReady={(action) => {
          reorderQuestion = action;
        }}
      />,
    );
    const dispatch = vi.spyOn(editor.view, "dispatch");

    act(() => reorderQuestion?.("questn_00001", "questn_00003"));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(quizQuestionIds(editor)).toEqual(["questn_00002", "questn_00003", "questn_00001"]);
    expect(editor.commands.undo()).toBe(true);
    expect(quizQuestionIds(editor)).toEqual(["questn_00001", "questn_00002", "questn_00003"]);
    expect(editor.commands.undo()).toBe(false);
    editor.destroy();
  });

  it("opens active question settings from Quiz chrome while Quiz remains selected", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-question-settings" },
            content: [
              { type: "test_assessment_question", attrs: { id: "questn_00001" } },
              { type: "test_assessment_question", attrs: { id: "questn_00002" } },
            ],
          },
        ],
      },
    });
    const childPos = findNodePosition(editor, "test_assessment_question", "questn_00001");

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");

    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, childPos)),
    );
    const selectionOwnerBefore = publishInteractionOwnerSnapshot(editor.state, null).owners
      .selectionOwner.target;
    const quizDescriptorBefore = resolveBlockChromeTargetDescriptor(
      editor.state,
      selectionOwnerBefore,
    );
    expect(quizDescriptorBefore?.nodeType).toBe("quiz");
    expect(quizDescriptorBefore?.blockId).toBe("quiz-question-settings");
    const quizSurface = resolveAuthoringFrameElement(document.body, {
      frameKind: AuthoringFrameKind.Block,
      id: "quiz-question-settings",
    });
    expect(quizSurface?.getAttribute(AUTHORING_FRAME_ATTR)).toBe("block");
    expect(quizSurface?.getAttribute("data-node")).toBe("quiz");
    expect(quizSurface?.getAttribute("data-id")).toBe("quiz-question-settings");

    const settingsButton = screen.queryByRole("button", {
      name: "Question settings",
    });
    expect(Boolean(settingsButton)).toBe(true);
    if (!settingsButton) return;

    fireEvent.click(settingsButton);

    const settingsOwner = interactionOwnerPluginKey.getState(editor.state)?.settingsOwner;
    expect(settingsOwner).toMatchObject({
      id: "questn_00001",
      kind: InteractionTargetKind.Block,
      pos: childPos,
    });
    const questionDescriptor = resolveBlockChromeTargetDescriptor(editor.state, settingsOwner);
    expect(questionDescriptor?.nodeType).toBe("test_assessment_question");

    const selectionOwnerAfter = publishInteractionOwnerSnapshot(editor.state, null).owners
      .selectionOwner.target;
    const quizDescriptorAfter = resolveBlockChromeTargetDescriptor(
      editor.state,
      selectionOwnerAfter,
    );
    expect(quizDescriptorAfter?.nodeType).toBe("quiz");
    expect(quizDescriptorAfter?.blockId).toBe("quiz-question-settings");

    editor.destroy();
  });

  it("duplicates only the active question from Quiz chrome", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-duplicate-question" },
            content: [
              {
                type: "test_assessment_question",
                attrs: { id: "questn_00001", sourceRef: "questn_00001" },
              },
              { type: "test_assessment_question", attrs: { id: "questn_00002" } },
            ],
          },
        ],
      },
    });

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");

    const duplicateButton = screen.queryByRole("button", {
      name: "Duplicate question",
    });
    expect(Boolean(duplicateButton)).toBe(true);
    if (!duplicateButton) return;

    fireEvent.click(duplicateButton);

    const quiz = editor.getJSON().content?.[0];
    const questions = quiz?.content as JSONContent[] | undefined;
    const childIds = questions?.map((child) => child.attrs?.["id"]);
    expect(quiz?.type).toBe("quiz");
    expect(childIds).toHaveLength(3);
    expect(childIds?.[0]).toBe("questn_00001");
    expect(childIds?.[1]).not.toBe("questn_00001");
    expect(childIds?.[2]).toBe("questn_00002");
    expect(questions?.[0]?.attrs?.["sourceRef"]).toBe("questn_00001");
    expect(questions?.[1]?.attrs?.["sourceRef"]).toBe(childIds?.[1]);

    editor.destroy();
  });

  it("deletes only the active question from Quiz chrome against a disposable editor fixture", async () => {
    const fixture = createDisposableQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-delete-question" },
            content: [
              { type: "test_assessment_question", attrs: { id: "questn_00001" } },
              { type: "test_assessment_question", attrs: { id: "questn_00002" } },
            ],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "Keep after quiz" }],
          },
        ],
      },
    });
    const { editor } = fixture;

    renderEditor(editor);
    await screen.findByTestId("quiz-stage-selector");
    fireEvent.click(screen.getByRole("button", { name: "Question 2" }));

    const deleteButton = screen.queryByRole("button", {
      name: "Delete question",
    });
    expect(Boolean(deleteButton)).toBe(true);
    if (!deleteButton) return;

    fireEvent.click(deleteButton);

    const quiz = editor.getJSON().content?.[0];
    expect(fixture.topLevelNodeTypes()).toEqual(["quiz", "paragraph"]);
    expect(editor.state.doc.textContent).toContain("Keep after quiz");
    expect(quiz?.type).toBe("quiz");
    expect(
      quiz?.content?.map((child) => ("attrs" in child ? child.attrs?.["id"] : undefined)),
    ).toEqual(["questn_00001"]);
    const quizShell = screen
      .getByTestId("quiz-stage-viewport")
      .closest("[data-quiz-view-id]") as HTMLElement | null;
    expect(quizShell?.getAttribute("data-active-question-id")).toBe("questn_00001");

    fixture.destroy();
  });

  it("opens active question settings from Quiz chrome with managed fields disabled", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-child-settings-flow" },
            content: [
              {
                type: "test_assessment_question",
                attrs: {
                  id: "questn_00001",
                  settings: {
                    feedbackMode: "on_submit",
                    isGraded: true,
                    showAnswer: true,
                    points: 1,
                    maxAttempts: 2,
                    legend: "Question response",
                  },
                },
              },
            ],
          },
        ],
      },
    });

    render(
      <>
        <EditorContent editor={editor} />
        <InteractionProvider store={getQuizEditorFacadeStore(editor)}>
          <InteractionSettingsSheetHost
            blockDefinitions={quizTestBlockRegistry}
            editor={editor}
            surfaceAuthoringChrome={builtInSurfaceAuthoringChromeResolver}
          />
        </InteractionProvider>
      </>,
    );
    await screen.findByTestId("quiz-stage-selector");

    fireEvent.click(screen.getByRole("button", { name: "Question settings" }));

    expect(screen.getByText("Test quiz assessment question settings")).toBeInTheDocument();
    expect(screen.queryAllByText("Managed by quiz").length).toBeGreaterThan(0);
    const feedbackMode = screen.queryByLabelText("Feedback mode") as HTMLSelectElement | null;
    const maxAttempts = screen.queryByLabelText("Max attempts") as HTMLInputElement | null;
    const showAnswer = screen.queryByRole("checkbox", {
      name: "Show answer",
    }) as HTMLButtonElement | null;
    const graded = screen.queryByRole("checkbox", {
      name: "Graded",
    }) as HTMLButtonElement | null;
    const points = screen.queryByLabelText("Points") as HTMLInputElement | null;
    const legend = screen.queryByLabelText("Accessible response label") as HTMLInputElement | null;

    expect(feedbackMode?.disabled).toBe(true);
    expect(maxAttempts?.disabled).toBe(true);
    expect(showAnswer?.disabled).toBe(true);
    expect(graded?.disabled).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Required" })).toBeNull();
    expect(points?.disabled).toBe(false);
    expect(legend?.disabled).toBe(false);

    const childSheet = quizTestBlockRegistry.getByNodeType(
      "test_assessment_question",
    )?.settingsSheet;
    expect(childSheet).toBeDefined();
    if (!childSheet) return;
    expect(
      applySettingsSheetSettings({
        schema: childSheet.schema,
        attr: childSheet.attr,
        target: createAuthoringNodeTarget(editor, {
          id: "questn_00001",
          nodeType: "test_assessment_question",
        }),
        values: {
          ...firstQuizChildSettings(editor),
          points: 4,
          legend: "Updated response label",
        },
      }),
    ).toEqual({ ok: true });

    const settings = firstQuizChildSettings(editor);
    expect(settings).toMatchObject({
      feedbackMode: "on_submit",
      isGraded: true,
      showAnswer: true,
      points: 4,
      maxAttempts: 2,
      legend: "Updated response label",
    });
    expect(Object.hasOwn(settings, "inQuiz")).toBe(false);
    expect(Object.hasOwn(settings, "disabledByQuiz")).toBe(false);

    editor.destroy();
  });

  it("keeps Quiz settings targeted to Quiz instead of the active question", async () => {
    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: { id: "quiz-settings-target" },
            content: [{ type: "test_assessment_question", attrs: { id: "questn_00001" } }],
          },
        ],
      },
    });
    const childPos = findNodePosition(editor, "test_assessment_question", "questn_00001");

    render(
      <>
        <EditorContent editor={editor} />
        <InteractionProvider store={getQuizEditorFacadeStore(editor)}>
          <InteractionSettingsSheetHost
            blockDefinitions={quizTestBlockRegistry}
            editor={editor}
            surfaceAuthoringChrome={builtInSurfaceAuthoringChromeResolver}
          />
        </InteractionProvider>
      </>,
    );
    await screen.findByTestId("quiz-stage-selector");

    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, childPos)),
    );
    const quizOwnerTarget = publishInteractionOwnerSnapshot(editor.state, null).owners
      .selectionOwner.target;
    expect(quizOwnerTarget).toMatchObject({
      id: "quiz-settings-target",
      kind: InteractionTargetKind.Block,
    });
    if (!quizOwnerTarget) return;

    createInteractionOwnerCommandPorts(editor.view).openSettings(quizOwnerTarget);

    await waitFor(() => {
      expect(Boolean(screen.queryByText("Quiz settings"))).toBe(true);
    });
    const settingsOwner = interactionOwnerPluginKey.getState(editor.state)?.settingsOwner;
    expect(settingsOwner?.id).toBe("quiz-settings-target");
    expect(resolveBlockChromeTargetDescriptor(editor.state, settingsOwner)?.nodeType).toBe("quiz");

    editor.destroy();
  });

  it("registers quiz settings controls through the configuration sheet pipeline", () => {
    const sheet = builtInBlockRegistry.getByNodeType("quiz")?.settingsSheet;

    expect(sheet).toMatchObject({
      attr: "settings",
      title: "Quiz settings",
      defaultOpenSections: ["behaviour"],
    });
    expect(
      sheet?.sections.flatMap((section) =>
        section.items.flatMap((item) =>
          item.kind === "directChildCollection"
            ? []
            : [
                {
                  section: section.id,
                  kind: item.kind,
                  name: item.name,
                  label: item.label,
                  visibleWhen: item.visibleWhen,
                },
              ],
        ),
      ),
    ).toMatchObject([
      {
        section: "behaviour",
        kind: "boolean",
        name: "allowBacktracking",
        label: "Allow backtracking",
      },
      {
        section: "behaviour",
        kind: "select",
        name: "reviewTiming",
        label: "Review timing",
      },
      {
        section: "behaviour",
        kind: "select",
        name: "reviewDetail",
        label: "Review detail",
      },
      {
        section: "behaviour",
        kind: "number",
        name: "attemptsPerQuestion",
        label: "Attempts per question",
        visibleWhen: { name: "reviewTiming", equals: "after_each_answer" },
      },
      {
        section: "scoring",
        kind: "boolean",
        name: "isGraded",
        label: "Graded",
      },
      {
        section: "scoring",
        kind: "number",
        name: "passingScore",
        label: "Passing score",
      },
      {
        section: "timer",
        kind: "boolean",
        name: "timer.enabled",
        label: "Time limit",
      },
      {
        section: "timer",
        kind: "number",
        name: "timer.durationSeconds",
        label: "Duration",
      },
    ]);
    const passingScore = sheet?.sections
      .flatMap((section) => section.items)
      .find((item) => item.kind !== "directChildCollection" && item.name === "passingScore");
    expect(passingScore).toMatchObject({
      kind: "number",
      label: "Passing score",
      description: "Set a normalized score from 0 to 1, or leave empty for no pass criterion.",
      min: 0,
      max: 1,
      step: 0.01,
      emptyValue: null,
    });
  });

  it("saves dependent quiz settings through checked configuration writes", () => {
    const sheet = builtInBlockRegistry.getByNodeType("quiz")?.settingsSheet;
    expect(sheet).toBeDefined();
    if (!sheet) return;

    const editor = createQuizEditor({
      editable: true,
      content: {
        type: "doc",
        content: [
          {
            type: "quiz",
            attrs: {
              id: "quiz-settings",
              settings: {
                allowBacktracking: false,
                reviewTiming: "after_each_answer",
                reviewDetail: "result_only",
                attemptsPerQuestion: 1,
                isGraded: true,
                passingScore: null,
                timer: { enabled: true, durationSeconds: 90 },
              },
            },
          },
        ],
      },
    });

    const result = applySettingsSheetSettings({
      schema: sheet.schema,
      attr: sheet.attr,
      target: createAuthoringNodeTarget(editor, {
        id: "quiz-settings",
        nodeType: "quiz",
      }),
      values: {
        allowBacktracking: true,
        reviewTiming: "after_quiz",
        reviewDetail: "none",
        attemptsPerQuestion: 1,
        isGraded: false,
        passingScore: 0.8,
        timer: { enabled: true, durationSeconds: 90 },
      },
    });

    expect(result).toEqual({ ok: true });
    expect(editor.getJSON().content?.[0]?.attrs?.["settings"]).toMatchObject({
      allowBacktracking: true,
      reviewTiming: "after_quiz",
      reviewDetail: "none",
      attemptsPerQuestion: 1,
      isGraded: false,
      passingScore: 0.8,
      timer: { enabled: true, durationSeconds: 90 },
    });

    editor.destroy();
  });
});

function createQuizEditor({
  editable,
  content,
  undoRedo = false,
  application = quizTestApplication,
  blockExtensions = [TestAssessmentQuestionNode],
}: {
  editable: boolean;
  content: JSONContent;
  undoRedo?: boolean;
  application?: ReturnType<typeof createScaffoldApplication>;
  blockExtensions?: readonly AnyExtension[];
}) {
  return createDisposableQuizEditor({
    editable,
    content,
    undoRedo,
    application,
    blockExtensions,
  }).editor;
}

function QuizReorderControllerHarness({
  editor,
  node,
  onReady,
}: {
  editor: Editor;
  node: ProseMirrorNode;
  onReady: (action: (sourceKey: string, targetKey: string) => void) => void;
}) {
  const quiz = useQuizAuthoringController({ editor, getPos: () => 0, node });
  useLayoutEffect(
    () => onReady(quiz.actions.reorderQuestion),
    [onReady, quiz.actions.reorderQuestion],
  );
  return null;
}

function quizQuestionIds(editor: Editor): string[] {
  const quiz = editor.state.doc.child(0);
  const ids: string[] = [];
  quiz.forEach((child) => {
    const id = child.attrs["id"];
    if (typeof id === "string") ids.push(id);
  });
  return ids;
}

function getQuizEditorFacadeStore(editor: Editor) {
  return getInteractionFacadeStoreForEditor(editor);
}

function createDisposableQuizEditor({
  editable,
  content,
  undoRedo = false,
  application = quizTestApplication,
  blockExtensions = [TestAssessmentQuestionNode],
}: {
  editable: boolean;
  content: JSONContent;
  undoRedo?: boolean;
  application?: ReturnType<typeof createScaffoldApplication>;
  blockExtensions?: readonly AnyExtension[];
}) {
  const blockRegistry = application.capabilities.blocks.registry;
  const fixture = createDisposableEditor({
    editable,
    content,
    extensions: [
      StarterKit.configure({ undoRedo: undoRedo ? {} : false, paragraph: false }),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([
        "quiz",
        "mcq",
        "dropdown",
        "fill_blanks",
        "callout",
      ]),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      editable ? AssessmentHintNode : AssessmentHintRuntimeNode,
      editable ? AssessmentChoicesGroupNode : AssessmentChoicesGroupRuntimeNode,
      editable ? AssessmentHintsGroupNode : AssessmentHintsGroupRuntimeNode,
      editable ? AssessmentSummaryFeedbackNode : AssessmentSummaryFeedbackRuntimeNode,
      editable ? AssessmentActionsGroupNode : AssessmentActionsGroupRuntimeNode,
      SelectableChoiceBodyNode,
      editable ? SelectableChoiceAuthoringNode : SelectableChoiceRuntimeNode,
      createScaffoldCapabilitiesStorageExtension(application.capabilities),
      ...(editable
        ? [createScaffoldAuthoringCataloguesStorageExtension(application.authoring.catalogues)]
        : []),
      createScaffoldInteractionOwnerExtension(blockRegistry),
      TestRegionNode,
      LayerNode,
      AccordionSectionTitleNode,
      AccordionSectionPanelNode,
      GridNode,
      CellNode,
      LayoutNode,
      SectionNode,
      ...blockExtensions,
      CalloutAuthoringExtension,
      editable ? McqAuthoringExtension : McqRuntimeExtension,
      editable ? DropdownAuthoringExtension : DropdownRuntimeExtension,
      editable ? FillBlanksAuthoringExtension : FillBlanksRuntimeExtension,
      editable ? QuizAuthoringExtension : QuizRuntimeExtension,
    ],
  });
  return fixture;
}

function blockCapability(
  definition: BlockCapability["definition"],
  extension: AnyExtension,
  identityRewrite?: NonNullable<BlockCapability["identityRewrites"]>[number]["rewrite"],
): BlockCapability {
  return {
    definition,
    authoringExtension: extension,
    runtimeExtension: extension,
    ...(identityRewrite
      ? { identityRewrites: [{ nodeType: definition.nodeType, rewrite: identityRewrite }] }
      : {}),
  };
}

function quizFixtureNode(nodeType: string, group: string): AnyExtension {
  return Node.create({
    name: nodeType,
    group,
    atom: true,
    addAttributes() {
      return { id: { default: null } };
    },
    parseHTML() {
      return [{ tag: `div[data-node="${nodeType}"]` }];
    },
    renderHTML({ HTMLAttributes }) {
      return ["div", { ...HTMLAttributes, "data-node": nodeType }];
    },
  });
}

function renderWithRuntime(editor: Editor, assessment: AssessmentPort = quizPort()) {
  return render(runtimeQuizTree(editor, assessment));
}

function renderEditor(editor: Editor) {
  return render(assessmentRuntimeTree(<EditorContent editor={editor} />, null));
}

function assessmentRuntimeTree(children: ReactNode, assessment: AssessmentPort | null) {
  return (
    <ScaffoldServicesProvider ports={{ assessment }}>
      <ScaffoldArtifactIdentityProvider artifactId="artifact-1">
        <AssessmentRuntimeProvider>
          <ScopedAssessmentHarness />
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            {children}
          </CourseThemeProvider>
        </AssessmentRuntimeProvider>
      </ScaffoldArtifactIdentityProvider>
    </ScaffoldServicesProvider>
  );
}

function runtimeQuizTree(editor: Editor, assessment: AssessmentPort, hidden = false) {
  return (
    <div hidden={hidden}>
      {assessmentRuntimeTree(<EditorContent editor={editor} />, assessment)}
    </div>
  );
}

type QuizTestPlacement = "flow" | "region" | "grid" | "tabs";

function quizMcqDocument(
  quizId: string,
  {
    placement,
    questionIds,
    reviewDetail = "result_only",
  }: {
    placement: QuizTestPlacement;
    questionIds: string[];
    reviewDetail?: QuizSettings["reviewDetail"];
  },
): JSONContent {
  const quiz: JSONContent = {
    type: "quiz",
    attrs: {
      id: quizId,
      settings: { ...quizSettings(), reviewDetail },
    },
    content: questionIds.map(mcqQuestion),
  };

  const content =
    placement === "flow"
      ? [quiz]
      : placement === "region"
        ? [region([quiz])]
        : placement === "grid"
          ? [region([{ type: "grid", attrs: { id: "grid-a" }, content: [cell([quiz])] }])]
          : [
              region([
                {
                  type: "layout",
                  attrs: { id: "layout-tabs", variant: "tabs" },
                  content: [
                    {
                      type: "section",
                      attrs: { id: "section-tabs", role: "tab-panel" },
                      content: [quiz],
                    },
                  ],
                },
              ]),
            ];

  return { type: "doc", content };
}

function region(content: JSONContent[]): JSONContent {
  return {
    type: "region",
    attrs: { id: "region-a" },
    content,
  };
}

function cell(content: JSONContent[]): JSONContent {
  return {
    type: "cell",
    attrs: { id: "cell-a" },
    content,
  };
}

function mcqQuestion(id: string): JSONContent {
  const questionOrdinal = id.slice(-1);
  const firstChoiceId = `choice_${questionOrdinal}0001`;
  const secondChoiceId = `choice_${questionOrdinal}0002`;

  return {
    type: "mcq",
    attrs: {
      id,
      assessment: {
        correctOptionId: firstChoiceId,
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
        legend: "Question response",
      },
    },
    content: [
      { type: "assessment_title", content: [{ type: "paragraph" }] },
      { type: "assessment_instructions", content: [{ type: "paragraph" }] },
      { type: "assessment_prompt", content: [{ type: "paragraph" }] },
      {
        type: "assessment_choices_group",
        content: [selectableChoice(firstChoiceId), selectableChoice(secondChoiceId)],
      },
      {
        type: "assessment_actions_group",
        content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
      },
    ],
  };
}

function selectableChoice(id: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [
      {
        type: "selectable_choice_body",
        content: [{ type: "paragraph" }],
      },
    ],
  };
}

function findBlockFrame(id: string, editable: boolean): HTMLElement | null {
  const frameAttribute = editable ? "data-authoring-frame" : "data-runtime-frame";
  return document.body.querySelector<HTMLElement>(`[${frameAttribute}="block"][data-id="${id}"]`);
}

function runtimeQuizDocument(quizId: string, settings: Partial<QuizSettings> = {}): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "quiz",
        attrs: {
          id: quizId,
          settings: {
            ...quizSettings(),
            ...settings,
            timer: {
              ...quizSettings().timer,
              ...settings.timer,
            },
          },
        },
        content: [
          { type: "test_assessment_question", attrs: { id: "questn_00001" } },
          { type: "test_assessment_question", attrs: { id: "questn_00002" } },
        ],
      },
    ],
  };
}

function runtimeQuizMcqDocument(quizId: string, settings: Partial<QuizSettings> = {}): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "quiz",
        attrs: {
          id: quizId,
          settings: {
            ...quizSettings(),
            ...settings,
            timer: {
              ...quizSettings().timer,
              ...settings.timer,
            },
          },
        },
        content: [
          {
            type: "mcq",
            attrs: {
              id: "questn_00001",
              assessment: {
                correctOptionId: "choice_00002",
                feedbackByOptionId: {},
                summaryFeedback: null,
              },
              settings: {
                feedbackMode: "on_submit",
                isGraded: true,
                showAnswer: true,
                points: 1,
                maxAttempts: null,
                legend: "Question response",
              },
            },
            content: [
              { type: "assessment_title", content: [{ type: "paragraph" }] },
              {
                type: "assessment_instructions",
                content: [{ type: "paragraph" }],
              },
              { type: "assessment_prompt", content: [{ type: "paragraph" }] },
              {
                type: "assessment_choices_group",
                content: [
                  {
                    type: "selectable_choice",
                    attrs: { id: "choice_00001" },
                    content: [
                      {
                        type: "selectable_choice_body",
                        content: [
                          {
                            type: "paragraph",
                            content: [{ type: "text", text: "Alpha" }],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: "selectable_choice",
                    attrs: { id: "choice_00002" },
                    content: [
                      {
                        type: "selectable_choice_body",
                        content: [
                          {
                            type: "paragraph",
                            content: [{ type: "text", text: "Beta" }],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              { type: "assessment_hints_group" },
              { type: "assessment_summary_feedback" },
            ],
          },
        ],
      },
    ],
  };
}

function runtimeQuizDropdownDocument(
  quizId: string,
  settings: Partial<QuizSettings> = {},
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "quiz",
        attrs: {
          id: quizId,
          settings: {
            ...quizSettings(),
            ...settings,
            timer: {
              ...quizSettings().timer,
              ...settings.timer,
            },
          },
        },
        content: [
          {
            type: "dropdown",
            attrs: {
              id: "questn_00001",
              assessment: {
                correctOptionId: "choice_00002",
                feedbackByOptionId: {},
                summaryFeedback: null,
              },
              settings: {
                feedbackMode: "immediate",
                isGraded: true,
                showAnswer: true,
                points: 1,
                maxAttempts: 1,
                label: "Question response",
                placeholder: "Choose...",
              },
            },
            content: [
              { type: "assessment_title", content: [{ type: "paragraph" }] },
              { type: "assessment_instructions", content: [{ type: "paragraph" }] },
              {
                type: "assessment_prompt",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Choose a response" }],
                  },
                ],
              },
              {
                type: "dropdown_choices_group",
                content: [
                  dropdownQuizChoice("choice_00001", "Alpha"),
                  dropdownQuizChoice("choice_00002", "Beta"),
                ],
              },
              {
                type: "assessment_actions_group",
                content: [
                  { type: "assessment_hints_group" },
                  { type: "assessment_summary_feedback" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function runtimeQuizFillBlanksDocument(
  quizId: string,
  settings: Partial<QuizSettings> = {},
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "quiz",
        attrs: {
          id: quizId,
          settings: {
            ...quizSettings(),
            ...settings,
            timer: { ...quizSettings().timer, ...settings.timer },
          },
        },
        content: [
          {
            type: "fill_blanks",
            attrs: {
              id: "fillquest001",
              assessment: {
                blanksById: {
                  blank_000001: {
                    acceptedAnswers: ["Private authored answer"],
                    feedback: null,
                    caseSensitive: false,
                    trimWhitespace: true,
                  },
                },
                summaryFeedback: null,
              },
              settings: {
                feedbackMode: "on_submit",
                isGraded: true,
                showAnswer: true,
                points: 1,
                maxAttempts: null,
                legend: "Complete the sentence",
              },
            },
            content: [
              { type: "assessment_title", content: [{ type: "paragraph" }] },
              { type: "assessment_instructions", content: [{ type: "paragraph" }] },
              {
                type: "assessment_prompt",
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "Name the city" }] },
                ],
              },
              {
                type: "fill_blanks_body",
                content: [
                  {
                    type: "paragraph",
                    content: [
                      { type: "text", text: "The city is " },
                      {
                        type: "fill_blank",
                        attrs: { id: "blank_000001", placeholder: "city" },
                      },
                      { type: "text", text: "." },
                    ],
                  },
                ],
              },
              {
                type: "assessment_actions_group",
                content: [
                  { type: "assessment_hints_group" },
                  { type: "assessment_summary_feedback" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function dropdownQuizChoice(id: string, label: string): JSONContent {
  return {
    type: "dropdown_choice",
    attrs: { id },
    content: [
      {
        type: "dropdown_choice_label",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: label }],
          },
        ],
      },
    ],
  };
}

function hydrateCompletedQuizMcqReview(
  quizId: string,
  {
    answerReviewAuthorized,
  }: {
    answerReviewAuthorized: boolean;
    reviewDetail: QuizSettings["reviewDetail"];
  },
) {
  seedAssessmentStore({
    problems: {
      "artifact:artifact-1/block:questn_00001": {
        response: { choices: "choice_00001" },
        submitted: true,
        attemptNumber: 1,
        submissionResult: {
          isCorrect: false,
          score: { scaled: 0 },
          items: {
            choice_00001: { correct: false, expected: false, given: true },
            choice_00002: { correct: true, expected: true, given: false },
          },
        },
      },
    },
    quizzes: {
      [quizId]: {
        attemptId: "attempt-review",
        status: "completed",
        currentTargetId: null,
        submittedTargetIds: ["questn_00001"],
        score: { scaled: 0 },
        answerReviewAuthorized,
        resultsByTargetId: {
          questn_00001: {
            isCorrect: false,
            score: { scaled: 0 },
            items: {
              choice_00001: { correct: false, expected: false, given: true },
              choice_00002: { correct: true, expected: true, given: false },
            },
          },
        },
      },
    },
  });
}

function hydrateCompletedQuizFillReview(
  quizId: string,
  { answerReviewAuthorized }: { answerReviewAuthorized: boolean },
) {
  const feedback = {
    kind: "rich-text" as const,
    document: {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Authorized host feedback" }],
        },
      ],
    },
  };
  const result = {
    isCorrect: false,
    score: { scaled: 0 },
    items: {
      blank_000001: {
        correct: false,
        expected: ["Paris"],
        given: "London",
        feedback,
      },
    },
  };
  seedAssessmentStore({
    problems: {
      "artifact:artifact-1/block:fillquest001": {
        response: { blanks: [{ blankId: "blank_000001", value: "London" }] },
        submitted: true,
        attemptNumber: 1,
        submissionResult: result,
      },
    },
    quizzes: {
      [quizId]: {
        attemptId: "attempt-review",
        status: "completed",
        currentTargetId: null,
        submittedTargetIds: ["fillquest001"],
        score: { scaled: 0, raw: 0, min: 0, max: 1 },
        maxScore: 1,
        answerReviewAuthorized,
        resultsByTargetId: { fillquest001: result },
      },
    },
  });
}

function choiceDescription(choiceId: string): string | null {
  const choice = document.body.querySelector<HTMLInputElement>(`input[value="${choiceId}"]`);
  const describedBy = choice?.getAttribute("aria-describedby");
  if (!describedBy) return null;
  return describedBy
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
}

function answerRevealButtonLabel(): string | null {
  return (
    document.body
      .querySelector<HTMLButtonElement>('button[aria-label="Show answer"]')
      ?.getAttribute("aria-label") ?? null
  );
}

function quizSettings(): QuizSettings {
  return {
    allowBacktracking: true,
    reviewTiming: "after_quiz",
    reviewDetail: "result_only",
    attemptsPerQuestion: 1,
    isGraded: true,
    passingScore: null,
    timer: { enabled: false, durationSeconds: 0 },
  };
}

function attemptState(overrides: Partial<QuizAttemptState> = {}): QuizAttemptState {
  const status = overrides.status ?? "in_progress";
  return QuizAttemptStateSchema.parse({
    attemptId: "attempt-1",
    groupId: "quiz-1",
    status,
    currentTargetId: "questn_00001",
    submittedTargetIds: [],
    startedAt: "2026-06-18T08:00:00.000Z",
    finishedAt: null,
    expiresAt: null,
    score: status === "in_progress" ? null : { scaled: 0 },
    successStatus: null,
    resultsByTargetId: {},
    answerReviewAuthorized: false,
    ...overrides,
  });
}

function quizPort(quiz: Partial<NonNullable<AssessmentPort["quiz"]>> = {}): AssessmentPort {
  return {
    type: "runtime",
    submit: async () =>
      assessmentProblemOutcome({
        ...canonicalAssessmentResult,
        isCorrect: true,
        score: { scaled: 1 },
      }),
    quiz: {
      startAttempt: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            groupId: args.groupId,
            currentTargetId: "mcq-1",
          }),
        ),
      submitQuestion: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            currentTargetId: args.targetId,
            submittedTargetIds: [args.targetId],
          }),
        ),
      finishAttempt: async (args) =>
        canonicalQuizOutcome(
          attemptState({
            attemptId: args.attemptId,
            groupId: args.groupId,
            status: "completed",
            currentTargetId: null,
          }),
        ),
      ...quiz,
    },
  };
}

function canonicalQuizOutcome(quizAttempt: QuizAttemptState) {
  const state = scopedAssessmentStore?.getState();
  const quizRegistration = Object.values(state?.quizRegistrations ?? {}).find(
    (candidate) => candidate.groupId === quizAttempt.groupId,
  );
  const problemsByTargetId: Record<string, AssessmentProblemSnapshot> = {};
  for (const [targetId, result] of Object.entries(quizAttempt.resultsByTargetId)) {
    const problemRegistration = Object.values(state?.registrations ?? {}).find(
      (candidate) => candidate.targetId === targetId,
    );
    if (!problemRegistration) continue;
    const current = state?.durable.problems[problemRegistration.problemId] ?? emptyProblemState();
    const attemptNumber = current.attemptNumber + 1;
    const retryable =
      quizRegistration?.settings.reviewTiming === "after_each_answer" &&
      (quizRegistration?.settings.attemptsPerQuestion ?? 0) > attemptNumber &&
      quizAttempt.status === "in_progress" &&
      quizAttempt.currentTargetId === targetId &&
      !result.isCorrect;
    problemsByTargetId[targetId] = retryable
      ? {
          ...current,
          attemptNumber,
          checkResult: result,
          submitted: false,
          submissionResult: null,
        }
      : {
          ...current,
          attemptNumber,
          checkResult: result,
          submitted: true,
          submissionResult: result,
        };
  }
  return assessmentQuizOutcome(quizAttempt, problemsByTargetId);
}

function emptyProblemState(): AssessmentProblemSnapshot {
  return {
    response: null,
    attemptNumber: 0,
    hintsShown: 0,
    checkResult: null,
    submitted: false,
    submissionResult: null,
  };
}

function registerQuizQuestionProblem(problemId: string, targetId: string) {
  const authoredBlockId = unscopedProblemId(problemId);
  const registration: AssessmentRegistrationInput = {
    authoredBlockId,
    targetId,
    interactionKind: "single-select",
    response: mcqResponseCodec,
    config: {
      experience: pageAssessmentExperience,
      settings: {
        feedbackMode: "on_submit" as const,
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
      },
      hintsTotal: 0,
      learningEventDefinition: {
        interaction: { kind: "single-select", options: [] },
      },
    },
  };
  pendingRegistrations[authoredBlockId] = registration;
  scopedAssessmentStore?.getState().register(registration);
}

function setAssessmentResponse(problemId: string, choiceId: string) {
  const authoredBlockId = unscopedProblemId(problemId);
  const registration =
    scopedAssessmentStore?.getState().registrations[
      scopeAssessmentProblemId("artifact-1", authoredBlockId)
    ];
  if (registration && scopedAssessmentStore) {
    scopedAssessmentStore.getState().setLocalResponse(
      {
        authoredBlockId,
        targetId: registration.targetId,
        interactionKind: registration.interactionKind,
      },
      { choices: choiceId },
    );
    return;
  }
  const scopedId = scopeAssessmentProblemId("artifact-1", authoredBlockId);
  const current = pendingProblems[scopedId];
  pendingProblems[scopedId] = AssessmentProblemSnapshotSchema.parse({
    response: { kind: "single-select", optionId: choiceId },
    submitted: current?.submitted ?? false,
    attemptNumber: current?.attemptNumber ?? 0,
    hintsShown: current?.hintsShown ?? 0,
    checkResult: null,
    submissionResult: null,
  });
}

function assessmentProblem(problemId: string) {
  const snapshot =
    scopedAssessmentStore?.getState().durable.problems[
      scopeAssessmentProblemId("artifact-1", unscopedProblemId(problemId))
    ];
  if (!snapshot) return undefined;
  return {
    ...snapshot,
    response:
      snapshot.response?.kind === "single-select"
        ? { choices: snapshot.response.optionId }
        : snapshot.response,
  };
}

function assessmentQuiz(groupId: string) {
  return scopedAssessmentStore?.getState().durable.quizzes[
    scopeAssessmentGroupId("artifact-1", groupId)
  ];
}

function unscopedProblemId(problemId: string) {
  const prefix = "artifact:artifact-1/block:";
  return problemId.startsWith(prefix)
    ? decodeURIComponent(problemId.slice(prefix.length))
    : problemId;
}

function findNodePosition(editor: Editor, nodeType: string, id?: string): number {
  let found: number | null = null;

  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name !== nodeType) return true;
    if (id !== undefined && node.attrs["id"] !== id) return true;

    found = pos;
    return false;
  });

  if (found === null) throw new Error(`Node not found: ${nodeType}`);
  return found;
}

function firstQuizChildSettings(editor: Editor): Record<string, unknown> {
  const quiz = editor.getJSON().content?.[0];
  const child = quiz?.content?.[0];
  const settings: unknown = child && "attrs" in child ? child.attrs?.["settings"] : undefined;
  return settings === undefined ? {} : readFixtureRecord(settings);
}
