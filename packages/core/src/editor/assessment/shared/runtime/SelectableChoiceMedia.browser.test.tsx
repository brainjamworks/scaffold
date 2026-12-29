import { requirePresent } from "../../testing/require-present.test-helper";
import type { JSONContent } from "@tiptap/core";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import {
  McqSettingsSchema,
  SingleSelectAssessmentSchema,
  SingleSelectResponseSchema,
  type AssessmentTargetContract,
  type ImageBlockAttrs,
} from "@scaffold/contracts";

import { projectLearnerPublication } from "@/authoring/publication/document-projection";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { AssessmentPort, MediaPort } from "@/host/ports";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";

import "@/styles/globals.css";
import "@/theme/app/AppThemeProvider.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";

const runtimeComposition = createCoreScaffoldRuntimeComposition();
const cleanups: Array<() => Promise<void> | void> = [];

const SVG_READY =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%2310b981'/%3E%3C/svg%3E";

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createBrowserAssessmentPort(targets: AssessmentTargetContract[]): AssessmentPort {
  const byId = new Map(targets.map((target) => [target.targetId, target]));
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
            correct: option.id === response.optionId && isCorrect,
            expected: option.id === assessment.correctOptionId,
            given: option.id === response.optionId,
          },
        ]),
      );
      return {
        problem: {
          response,
          submitted: true,
          attemptNumber: 1,
          hintsShown: 0,
          checkResult: null,
          submissionResult: {
            isCorrect,
            score: { scaled: isCorrect ? 1 : 0, raw: isCorrect ? 1 : 0, min: 0, max: 1 },
            feedback: null,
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

interface BrowserChoiceSpec {
  readonly id: string;
  readonly text?: string;
  readonly media?: ImageBlockAttrs | null;
}

function buildMcqDoc(
  choices: readonly BrowserChoiceSpec[],
  options: { choiceLayout?: "list" | "visual-cards"; correctOptionId: string },
): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId: "surf631brw01" });
  const courseDoc = doc.content?.[0];
  if (!courseDoc?.attrs) throw new Error("Missing courseDocument attrs");
  courseDoc.attrs["theme"] = {
    schemaVersion: 1,
    design: { id: "scaffold-flow", revision: "1" },
    colourSystem: { id: "scaffold-indigo", revision: "1" },
    overrides: {},
  };
  const surface = courseDoc.content?.[0];
  if (!surface) throw new Error("Missing surface");
  surface.content = [
    {
      type: "mcq",
      attrs: {
        id: "mcq___brw631",
        settings: McqSettingsSchema.parse({
          choiceLayout: options.choiceLayout ?? "visual-cards",
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          points: 1,
          maxAttempts: 2,
        }),
        assessment: {
          correctOptionId: options.correctOptionId,
          feedbackByOptionId: {},
          summaryFeedback: null,
        },
      },
      content: [
        {
          type: "assessment_title",
          attrs: { id: "title_brw631" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "tpara_brw631" },
              content: [{ type: "text", text: "Visual choice resilience" }],
            },
          ],
        },
        {
          type: "assessment_instructions",
          attrs: { id: "instr_brw631" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "ipara_brw631" },
              content: [{ type: "text", text: "Choose one option" }],
            },
          ],
        },
        {
          type: "assessment_prompt",
          attrs: { id: "prmpt_brw631" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "ppara_brw631" },
              content: [{ type: "text", text: "Select the matching circuit." }],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: "group_brw631" },
          content: choices.map((choice, idx) => ({
            type: "selectable_choice",
            attrs: {
              id: choice.id,
              ...(choice.media !== undefined ? { media: choice.media } : {}),
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: `cbody_brw63${idx + 1}` },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: `cpara_brw63${idx + 1}` },
                    ...(choice.text !== undefined
                      ? { content: [{ type: "text", text: choice.text }] }
                      : {}),
                  },
                ],
              },
            ],
          })),
        },
        {
          type: "assessment_actions_group",
          attrs: { id: "actns_brw631" },
          content: [
            { type: "assessment_hints_group", attrs: { id: "hints_brw631" } },
            { type: "assessment_summary_feedback", attrs: { id: "sfbck_brw631" } },
          ],
        },
      ],
    },
  ];
  return doc;
}

async function mountLearner(
  choices: readonly BrowserChoiceSpec[],
  media: MediaPort | null,
  options: { choiceLayout?: "list" | "visual-cards"; correctOptionId: string },
): Promise<HTMLElement> {
  const authorDoc = buildMcqDoc(choices, options);
  const publication = projectLearnerPublication(
    { status: "supported", canonicalDocument: authorDoc },
    builtInBlockRegistry,
    builtInSurfaceVariantRegistry,
  );
  if (publication.status !== "supported") throw new Error("Expected supported publication");

  const host = document.createElement("div");
  host.style.cssText = "box-sizing: border-box; width: 760px; padding: 16px;";
  document.body.append(host);

  const rendered: RenderResult = await renderBrowserReact(
    <ScaffoldLearnerApp
      composition={runtimeComposition}
      bootstrap={{
        artifactId: "artifact-riz-631-browser",
        title: "RIZ-631 Browser Runtime",
        mode: "page",
        publication: {
          status: "supported",
          learnerContent: publication.learnerContent,
        },
      }}
      services={{
        assessment: createBrowserAssessmentPort(publication.assessmentTargets),
        media,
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
      host.querySelectorAll('.sc-course-assessment-choice input[type="radio"]').length ===
      choices.length,
  );
  return host;
}

describe("RIZ-631 selectable choice media resilience in real Chromium", () => {
  it("keeps stable accessible names, friendly redacted fallbacks, real 404 onError recovery, and keyboard selection on image-only choices", async () => {
    await page.viewport(1000, 900);

    const pendingResolve = createDeferred<string>();
    const rawHostError = "ECONNREFUSED https://private-bucket.internal/asset?sig=deadbeef";

    const mediaPort: MediaPort = {
      async upload() {
        throw new Error("Upload unused");
      },
      async resolve(mediaId: string) {
        if (mediaId === "pending-then-fail") return pendingResolve.promise;
        if (mediaId === "real-404") return "/__riz631_missing_image_404__.png";
        if (mediaId === "blank-url") return "   ";
        if (mediaId === "ready-svg") return SVG_READY;
        throw new Error(`Unexpected mediaId ${mediaId}`);
      },
    };

    const host = await mountLearner(
      [
        {
          id: "choice_b6311",
          media: { mode: "managed", mediaId: "pending-then-fail", alt: "Open switch diagram" },
        },
        {
          id: "choice_b6312",
          media: { mode: "managed", mediaId: "real-404", alt: "Broken circuit diagram" },
        },
        {
          id: "choice_b6313",
          media: { mode: "managed", mediaId: "   " },
        },
        {
          id: "choice_b6314",
          media: { mode: "managed", mediaId: "blank-url", alt: "Empty URL diagram" },
        },
        {
          id: "choice_b6315",
          media: { mode: "managed", mediaId: "ready-svg", alt: "Working green diagram" },
        },
      ],
      mediaPort,
      { choiceLayout: "visual-cards", correctOptionId: "choice_b6312" },
    );

    // 1. Loading state: image-only radio retains authored alt accessible name, visible useful fallback, and is keyboard selectable while loading.
    const loadingRadio = page.getByRole("radio", { name: "Open switch diagram", exact: true });
    await expect.element(loadingRadio).toBeInTheDocument();
    const loadingOption = requirePresent(
      host.querySelector<HTMLElement>('[data-id="choice_b6311"]'),
    );
    expect(loadingOption.querySelector('[data-choice-media-state="loading"]')).not.toBeNull();
    expect(loadingOption.textContent).toContain("Open switch diagram — Loading image...");

    const radios = Array.from(
      host.querySelectorAll<HTMLInputElement>('.sc-course-assessment-choice input[type="radio"]'),
    );
    requirePresent(radios[0]).focus();
    await userEvent.keyboard("{Space}");
    await waitFor(() => requirePresent(radios[0]).checked);

    // 2. Real Chromium HTTP 404 triggers <img onError> -> transitions to error fallback with authored alt.
    const brokenOption = requirePresent(
      host.querySelector<HTMLElement>('[data-id="choice_b6312"]'),
    );
    await waitFor(
      () => brokenOption.querySelector('[data-choice-media-state="error"]') !== null,
      5000,
    );
    expect(brokenOption.querySelector("img")).toBeNull();
    expect(brokenOption.textContent).toContain("Broken circuit diagram — Image unavailable");
    const brokenRadio = page.getByRole("radio", { name: "Broken circuit diagram", exact: true });
    await expect.element(brokenRadio).toBeInTheDocument();

    // 3. Blank managedId and blank resolved URL enter error state cleanly without hanging in loading.
    const blankIdOption = requirePresent(
      host.querySelector<HTMLElement>('[data-id="choice_b6313"]'),
    );
    expect(blankIdOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    expect(blankIdOption.textContent).toContain("Choice 3 — Image unavailable");
    await expect
      .element(page.getByRole("radio", { name: "Choice 3", exact: true }))
      .toBeInTheDocument();

    const blankUrlOption = requirePresent(
      host.querySelector<HTMLElement>('[data-id="choice_b6314"]'),
    );
    await waitFor(() => blankUrlOption.querySelector('[data-choice-media-state="error"]') !== null);
    expect(blankUrlOption.textContent).toContain("Empty URL diagram — Image unavailable");
    await expect
      .element(page.getByRole("radio", { name: "Empty URL diagram", exact: true }))
      .toBeInTheDocument();

    // 4. Reject pending choice with raw host error -> redacted friendly fallback, authored alt preserved.
    pendingResolve.reject(new Error(rawHostError));
    await waitFor(() => loadingOption.querySelector('[data-choice-media-state="error"]') !== null);
    await expect.element(loadingRadio).toBeInTheDocument();
    expect(loadingOption.textContent).toContain("Open switch diagram — Image unavailable");
    expect(host.textContent).not.toContain("ECONNREFUSED");
    expect(host.textContent).not.toContain("private-bucket.internal");
    expect(host.textContent).not.toContain("deadbeef");

    // 5. Working managed SVG renders cleanly and keeps its authored alt accessible name.
    const readyOption = requirePresent(host.querySelector<HTMLElement>('[data-id="choice_b6315"]'));
    await waitFor(
      () => readyOption.querySelector('[data-choice-media-state="ready"] img') !== null,
    );
    await expect
      .element(page.getByRole("radio", { name: "Working green diagram", exact: true }))
      .toBeInTheDocument();

    // 6. Keyboard selection stays checked across rejection and moves to 404 card via ArrowDown, then submits -> correct!
    expect(requirePresent(radios[0]).checked).toBe(true);
    requirePresent(radios[0]).focus();
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => requirePresent(radios[1]).checked);

    const submitButton = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "Submit",
    );
    expect(submitButton).toBeDefined();
    requirePresent(submitButton).focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(
      () =>
        brokenOption
          .querySelector(".sc-course-assessment-choice")
          ?.getAttribute("data-course-state") === "correct",
    );
  });

  it("keeps ordinary text-only choices natively labelled and keyboard selectable in Chromium", async () => {
    await page.viewport(1000, 900);

    const host = await mountLearner(
      [
        { id: "choice_t6311", text: "Mercury" },
        { id: "choice_t6312", text: "Venus" },
      ],
      null,
      { choiceLayout: "list", correctOptionId: "choice_t6312" },
    );

    const mercury = page.getByRole("radio", { name: "Mercury", exact: true });
    const venus = page.getByRole("radio", { name: "Venus", exact: true });
    await expect.element(mercury).toBeInTheDocument();
    await expect.element(venus).toBeInTheDocument();

    const radios = Array.from(
      host.querySelectorAll<HTMLInputElement>('.sc-course-assessment-choice input[type="radio"]'),
    );
    expect(requirePresent(radios[0]).hasAttribute("aria-label")).toBe(false);
    expect(requirePresent(radios[1]).hasAttribute("aria-label")).toBe(false);

    requirePresent(radios[0]).focus();
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() => requirePresent(radios[1]).checked);

    const submitButton = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "Submit",
    );
    expect(submitButton).toBeDefined();
    requirePresent(submitButton).focus();
    await userEvent.keyboard("{Enter}");

    const venusCard = host.querySelector<HTMLElement>(
      '[data-id="choice_t6312"] .sc-course-assessment-choice',
    );
    await waitFor(() => venusCard?.getAttribute("data-course-state") === "correct");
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
