import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import {
  McqSettingsSchema,
  SingleSelectAssessmentSchema,
  SingleSelectResponseSchema,
  type AssessmentTargetContract,
} from "@scaffold/contracts";

import { projectLearnerPublication } from "@/authoring/publication/document-projection";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { AssessmentPort, MediaPort } from "@/host/ports";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { authoringInteractionRootAttributes } from "@/editor/interactions/dom/authoring-root";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";

import "@/styles/globals.css";
import "@/theme/app/AppThemeProvider.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";
import "@/theme/course/designs/pocket-atlas/v1/theme.css";
import "@/editor/movement/view/movement-handles.css";

import { AssessmentActionsGroupNode } from "../shared/nodes/assessment-actions-group";
import { AssessmentChoicesGroupNode } from "../shared/nodes/assessment-choices-group";
import { AssessmentHintNode } from "../shared/nodes/assessment-hint";
import { AssessmentHintsGroupNode } from "../shared/nodes/assessment-hints-group";
import { AssessmentInstructionsNode } from "../shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "../shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "../shared/nodes/assessment-summary-feedback";
import { AssessmentTitleNode } from "../shared/nodes/assessment-title";
import { SelectableChoiceBodyNode } from "../shared/nodes/selectable-choice";
import { SelectableChoiceAuthoringNode } from "../shared/nodes/selectable-choice-authoring";

import { McqAuthoringExtension } from "./mcq-authoring-extension";
import { mcqBlockDefinition } from "./mcq-definition";

const SVG_CARD_A =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%232563eb'/%3E%3C/svg%3E";
const SVG_CARD_B =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%2310b981'/%3E%3C/svg%3E";
const SVG_CARD_C =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%23f59e0b'/%3E%3C/svg%3E";

const BROWSER_MEDIA_URLS: Record<string, string> = {
  "card-blue": SVG_CARD_A,
  "card-green": SVG_CARD_B,
  "card-amber": SVG_CARD_C,
};

function createBrowserMediaPort(): MediaPort {
  return {
    async upload() {
      throw new Error("Unexpected upload in browser test");
    },
    async list() {
      return [];
    },
    async resolve(mediaId: string) {
      const url = BROWSER_MEDIA_URLS[mediaId];
      if (!url) throw new Error(`Unknown test media ${mediaId}`);
      return url;
    },
  };
}

const app = createScaffoldApplication();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

function visualCardMcqBlock(): JSONContent {
  return {
    type: "mcq",
    attrs: {
      id: "mcq___brw001",
      settings: McqSettingsSchema.parse({
        choiceLayout: "visual-cards",
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: 2,
      }),
      assessment: {
        correctOptionId: "choice_brw02",
        feedbackByOptionId: {
          choice_brw01: {
            kind: "rich-text",
            document: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Blue card is not the target." }],
                },
              ],
            },
          },
          choice_brw02: {
            kind: "rich-text",
            document: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Green card matches the prompt." }],
                },
              ],
            },
          },
        },
        summaryFeedback: null,
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: "title_brw001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "tpara_brw001" },
            content: [{ type: "text", text: "Visual single choice" }],
          },
        ],
      },
      {
        type: "assessment_instructions",
        attrs: { id: "instr_brw001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ipara_brw001" },
            content: [{ type: "text", text: "Choose one" }],
          },
        ],
      },
      {
        type: "assessment_prompt",
        attrs: { id: "prmpt_brw001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ppara_brw001" },
            content: [{ type: "text", text: "Select the green card." }],
          },
        ],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: "group_brw001" },
        content: [
          {
            type: "selectable_choice",
            attrs: {
              id: "choice_brw01",
              media: { mode: "managed", mediaId: "card-blue", alt: "Blue reference card" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_brw001" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "cpara_brw001" },
                    content: [{ type: "text", text: "Blue card" }],
                  },
                ],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: {
              id: "choice_brw02",
              media: { mode: "managed", mediaId: "card-green", alt: "Green reference card" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_brw002" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "cpara_brw002" },
                    content: [{ type: "text", text: "Green card" }],
                  },
                ],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: {
              id: "choice_brw03",
              media: { mode: "managed", mediaId: "card-amber", alt: "Amber reference card" },
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: "cbody_brw003" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "cpara_brw003" },
                    content: [{ type: "text", text: "Amber card" }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "assessment_actions_group",
        attrs: { id: "actns_brw001" },
        content: [
          { type: "assessment_hints_group", attrs: { id: "hints_brw001" } },
          { type: "assessment_summary_feedback", attrs: { id: "sfbck_brw001" } },
        ],
      },
    ],
  };
}

function createBrowserAssessmentPort(targets: AssessmentTargetContract[]): AssessmentPort {
  const byId = new Map(targets.map((target) => [target.targetId, target]));
  const attemptsByTarget = new Map<string, number>();
  return {
    type: "runtime",
    async submit(request) {
      const target = byId.get(request.targetId);
      if (
        !target ||
        target.interaction.kind !== "single-select" ||
        target.assessment.kind !== "single-select"
      ) {
        throw new Error("Expected single-select target");
      }
      const response = SingleSelectResponseSchema.parse(request.response);
      const assessment = target.assessment;
      const isCorrect = response.optionId === assessment.correctOptionId;
      const items = Object.fromEntries(
        target.interaction.options.map((option) => [
          option.id,
          {
            correct: option.id === response.optionId && option.id === assessment.correctOptionId,
            expected: option.id === assessment.correctOptionId,
            given: option.id === response.optionId,
            ...(assessment.feedbackByOptionId[option.id]
              ? { feedback: assessment.feedbackByOptionId[option.id] }
              : {}),
          },
        ]),
      );
      const attemptNumber = (attemptsByTarget.get(request.targetId) ?? 0) + 1;
      attemptsByTarget.set(request.targetId, attemptNumber);
      return {
        problem: {
          response,
          submitted: true,
          attemptNumber,
          hintsShown: 0,
          checkResult: null,
          submissionResult: {
            isCorrect,
            score: { scaled: isCorrect ? 1 : 0, raw: isCorrect ? 1 : 0, min: 0, max: 1 },
            feedback: target.assessment.summaryFeedback ?? null,
            items,
          },
        },
      };
    },
    async revealAnswer(request) {
      const target = byId.get(request.targetId);
      if (!target) throw new Error("Missing target");
      return { answerKey: SingleSelectAssessmentSchema.parse(target.assessment) };
    },
  };
}

describe("Visual single-choice in real Chromium", () => {
  it("supports keyboard radio selection, submission, retry, responsive grid/narrow collapse, and theme-aware cards", async () => {
    await page.viewport(1000, 900);

    const buildLearnerDoc = (designId: "scaffold-flow" | "pocket-atlas") => {
      const surfaceId = designId === "scaffold-flow" ? "surfFlow0001" : "surfAtlas001";
      const doc = createScaffoldDocumentContent({ mode: "page", surfaceId });
      const courseDoc = doc.content?.[0];
      if (!courseDoc?.attrs) throw new Error("Missing courseDocument attrs");
      courseDoc.attrs["theme"] = {
        schemaVersion: 1,
        design: { id: designId, revision: "1" },
        colourSystem: { id: "scaffold-indigo", revision: "1" },
        overrides: {},
      };
      const surface = courseDoc.content?.[0];
      if (!surface) throw new Error("Missing surface");
      surface.content = [visualCardMcqBlock()];
      return doc;
    };

    const mountLearner = async (designId: "scaffold-flow" | "pocket-atlas", widthPx: number) => {
      const authorDoc = buildLearnerDoc(designId);
      const publication = projectLearnerPublication(
        { status: "supported", canonicalDocument: authorDoc },
        builtInBlockRegistry,
        builtInSurfaceVariantRegistry,
      );
      if (publication.status !== "supported") throw new Error("Expected supported publication");

      const host = document.createElement("div");
      host.style.cssText = `box-sizing: border-box; width: ${widthPx}px; padding: 16px;`;
      document.body.append(host);

      const rendered: RenderResult = await renderBrowserReact(
        <ScaffoldLearnerApp
          composition={runtimeComposition}
          bootstrap={{
            artifactId: `artifact-${designId}`,
            title: "Visual Single-Choice",
            mode: "page",
            publication: {
              status: "supported",
              learnerContent: publication.learnerContent,
            },
          }}
          services={{
            assessment: createBrowserAssessmentPort(publication.assessmentTargets),
            media: createBrowserMediaPort(),
          }}
        />,
        { container: host },
      );
      cleanups.push(async () => {
        await rendered.unmount();
        host.remove();
      });

      await waitFor(
        () =>
          host.querySelectorAll('.sc-course-assessment-choice input[type="radio"]').length === 3,
      );
      await animationFrames(2);
      return host;
    };

    // 1. Wide scaffold-flow layout + real keyboard navigation in Chromium.
    const wideHost = await mountLearner("scaffold-flow", 760);
    const wideCards = Array.from(
      wideHost.querySelectorAll<HTMLElement>(".sc-course-assessment-choice"),
    );
    expect(wideCards).toHaveLength(3);

    const card0Rect = requirePresent(wideCards[0]).getBoundingClientRect();
    const card1Rect = requirePresent(wideCards[1]).getBoundingClientRect();
    expect(card1Rect.left).toBeGreaterThan(card0Rect.right - 2);
    expect(Math.abs(card0Rect.top - card1Rect.top)).toBeLessThan(4);
    expect(wideHost.scrollWidth).toBeLessThanOrEqual(wideHost.clientWidth + 1);
    expect(parseFloat(getComputedStyle(requirePresent(wideCards[0])).borderRadius)).toBeGreaterThan(
      0,
    );

    // Keyboard: focus first radio, ArrowRight/ArrowDown moves selection to choice 2 (Green card), then submit.
    const radios = Array.from(
      wideHost.querySelectorAll<HTMLInputElement>(
        '.sc-course-assessment-choice input[type="radio"]',
      ),
    );
    requirePresent(radios[0]).focus();
    await userEvent.keyboard("{Space}");
    await waitFor(() => requirePresent(radios[0]).checked);

    const findButtonByText = (label: string) =>
      Array.from(wideHost.querySelectorAll<HTMLButtonElement>("button")).find(
        (btn) => btn.textContent?.trim() === label,
      );

    const submitButton = findButtonByText("Submit");
    expect(submitButton).toBeDefined();
    requirePresent(submitButton).focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(
      () => requirePresent(wideCards[0]).getAttribute("data-course-state") === "incorrect",
    );

    // Retry via keyboard, ArrowDown to Green card, submit -> correct!
    const retryButton = findButtonByText("Try again");
    expect(retryButton).toBeDefined();
    requirePresent(retryButton).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => !requirePresent(radios[0]).disabled);

    requirePresent(radios[0]).focus();
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => requirePresent(radios[1]).checked);

    const submitRetryButton = findButtonByText("Submit");
    expect(submitRetryButton).toBeDefined();
    requirePresent(submitRetryButton).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(
      () => requirePresent(wideCards[1]).getAttribute("data-course-state") === "correct",
    );

    // 2. Narrow container collapses visual cards cleanly to 1 column with zero overflow.
    wideHost.style.width = "300px";
    await animationFrames(2);
    const narrowCard0 = requirePresent(wideCards[0]).getBoundingClientRect();
    const narrowCard1 = requirePresent(wideCards[1]).getBoundingClientRect();
    expect(narrowCard1.top).toBeGreaterThanOrEqual(narrowCard0.bottom - 1);
    expect(wideHost.scrollWidth).toBeLessThanOrEqual(wideHost.clientWidth + 1);

    // 3. Theme-aware layout under Pocket Atlas (0px corners + keyline border).
    const pocketHost = await mountLearner("pocket-atlas", 760);
    const pocketCard = pocketHost.querySelector<HTMLElement>(".sc-course-assessment-choice");
    expect(pocketCard).not.toBeNull();
    expect(getComputedStyle(requirePresent(pocketCard)).borderRadius).toBe("0px");
    expect(getComputedStyle(requirePresent(pocketCard)).boxShadow).not.toBe("none");
  });

  it("reorders visual cards in authoring via keyboard while keeping 44px narrow hit targets and preserving option identity", async () => {
    await page.viewport(1000, 800);

    const host = document.createElement("div");
    host.style.cssText =
      "box-sizing: border-box; min-height: 560px; padding: 16px; position: relative; width: 760px;";
    const ownerRoot = document.createElement("div");
    for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
      ownerRoot.setAttribute(name, value);
    }
    ownerRoot.className = "sc-app sc-course sc-course-theme-scaffold-flow-v1 radix-themes light";
    ownerRoot.style.cssText =
      "box-sizing: border-box; min-height: 520px; overflow: auto; padding: 16px; position: relative; width: 720px;";
    const reactElement = document.createElement("div");
    ownerRoot.append(reactElement);
    host.append(ownerRoot);
    document.body.append(host);

    const editor = new Editor({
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
      content: { type: "doc", content: [visualCardMcqBlock()] },
    });

    const rendered = await renderBrowserReact(
      <ScaffoldServicesProvider ports={{ media: createBrowserMediaPort() }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />, ownerRoot)}
      </ScaffoldServicesProvider>,
      { baseElement: host, container: reactElement },
    );
    cleanups.push(async () => {
      await rendered.unmount();
      editor.destroy();
      host.remove();
    });

    await waitFor(() => ownerRoot.querySelectorAll('[data-node="selectable-choice"]').length === 3);
    await animationFrames(2);

    // Keyboard reorder first visual card down.
    const firstChoice = ownerRoot.querySelector<HTMLElement>(
      '[data-node="selectable-choice"][data-choice-id="choice_brw01"]',
    );
    const firstHandle = firstChoice?.querySelector<HTMLButtonElement>(
      "[data-contained-movement-handle]",
    );
    expect(firstHandle).not.toBeNull();
    requirePresent(firstHandle).focus({ preventScroll: true });
    await userEvent.keyboard("{Space}");
    await waitFor(() => Boolean(host.querySelector("[data-interaction-drag-overlay]")));
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Space}");
    await waitFor(() => !host.querySelector("[data-interaction-drag-overlay]"));

    const idsAfterReorder: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "selectable_choice") idsAfterReorder.push(String(node.attrs["id"]));
      return true;
    });
    expect(idsAfterReorder).toEqual(["choice_brw02", "choice_brw01", "choice_brw03"]);
    expect(editor.getJSON().content?.[0]?.attrs?.["assessment"]).toHaveProperty(
      "correctOptionId",
      "choice_brw02",
    );

    // Verify narrow authoring visual card keeps >= 44px controls and no horizontal overflow.
    ownerRoot.style.width = "260px";
    await animationFrames(2);
    const card = ownerRoot.querySelector<HTMLElement>(
      '.sc-course-assessment-choice--authoring[data-choice-layout="visual-cards"]',
    );
    expect(card).not.toBeNull();
    expect(requirePresent(card).scrollWidth).toBeLessThanOrEqual(
      requirePresent(card).clientWidth + 1,
    );
    const actionButtons = Array.from(
      requirePresent(card).querySelectorAll<HTMLButtonElement>(
        ".sc-app-assessment-choice__authoring-action",
      ),
    );
    expect(actionButtons.length).toBeGreaterThanOrEqual(4);
    for (const button of actionButtons) {
      expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
  });
});

async function waitFor(condition: () => unknown, timeoutMs = 4000): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (condition()) return;
    await new Promise((resolve) => window.setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for browser condition.");
}

async function animationFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  }
}
