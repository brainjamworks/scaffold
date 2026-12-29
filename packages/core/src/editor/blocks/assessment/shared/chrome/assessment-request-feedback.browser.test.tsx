import { requirePresent } from "@/document/authoring/testing/require-present";
import type { JSONContent } from "@tiptap/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { AssessmentPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { AssessmentRuntimeProvider } from "@/runtime/assessment/AssessmentRuntimeProvider";
import { assessmentProblemOutcome } from "@/runtime/assessment/test-utils";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

const coreRuntimeComposition = createCoreScaffoldRuntimeComposition();
const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function findFirstNode(node: JSONContent | undefined, type: string): JSONContent | null {
  if (!node) return null;
  if (node.type === type) return node;
  for (const child of node.content ?? []) {
    const found = findFirstNode(child, type);
    if (found) return found;
  }
  return null;
}

function createMcqPageDocument(
  blockId = "mcq000000001",
  feedbackMode: "on_submit" | "immediate" = "on_submit",
): JSONContent {
  const surfaceId = createEmbeddedNodeId();
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId,
  });
  const surface = findFirstNode(content, "surface");
  if (!surface) throw new Error("Page fixture is missing its surface.");
  surface.content = [
    {
      type: "mcq",
      attrs: {
        id: blockId,
        settings: {
          feedbackMode,
          isGraded: true,
          showAnswer: false,
          points: 1,
          maxAttempts: 2,
        },
      },
      content: [
        {
          type: "assessment_title",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            {
              type: "paragraph",
              attrs: { id: createEmbeddedNodeId() },
              content: [{ type: "text", text: "Quick check" }],
            },
          ],
        },
        {
          type: "assessment_instructions",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            {
              type: "paragraph",
              attrs: { id: createEmbeddedNodeId() },
              content: [{ type: "text", text: "Select one answer." }],
            },
          ],
        },
        {
          type: "assessment_prompt",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            {
              type: "paragraph",
              attrs: { id: createEmbeddedNodeId() },
              content: [{ type: "text", text: "Which option is correct?" }],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            {
              type: "selectable_choice",
              attrs: { id: "option000001" },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [{ type: "text", text: "Option A" }],
                    },
                  ],
                },
              ],
            },
            {
              type: "selectable_choice",
              attrs: { id: "option000002" },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [{ type: "text", text: "Option B" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "assessment_actions_group",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            { type: "assessment_hints_group", attrs: { id: createEmbeddedNodeId() } },
            { type: "assessment_summary_feedback", attrs: { id: createEmbeddedNodeId() } },
          ],
        },
      ],
    },
  ];
  return content;
}

async function mountMcqPage({
  artifactId,
  assessmentPort,
  blockId = "mcq000000001",
  feedbackMode = "on_submit",
  widthPx = 320,
}: {
  artifactId: string;
  assessmentPort: AssessmentPort | null;
  blockId?: string;
  feedbackMode?: "on_submit" | "immediate";
  widthPx?: number;
}) {
  const host = document.createElement("div");
  host.style.width = `${widthPx}px`;
  host.style.maxWidth = "100%";
  host.style.boxSizing = "border-box";
  host.style.padding = "8px";
  document.body.append(host);

  const root: Root = createRoot(host);
  const initialContent = createMcqPageDocument(blockId, feedbackMode);
  root.render(
    <CourseThemeProvider appearance="light" theme={createDefaultPersistedCourseTheme()}>
      <ScaffoldServicesProvider ports={{ assessment: assessmentPort }}>
        <ScaffoldArtifactIdentityProvider artifactId={artifactId}>
          <AssessmentRuntimeProvider>
            <CourseDocumentRuntimeRenderer
              composition={coreRuntimeComposition}
              artifactId={artifactId}
              initialContent={initialContent}
            />
          </AssessmentRuntimeProvider>
        </ScaffoldArtifactIdentityProvider>
      </ScaffoldServicesProvider>
    </CourseThemeProvider>,
  );

  disposers.push(() => {
    root.unmount();
    host.remove();
  });

  await waitForCondition(() => host.querySelector('input[type="radio"]') !== null);
  return host;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for browser condition.");
    }
    await new Promise((resolve) => window.setTimeout(resolve, 16));
  }
}

async function tabUntilFocused(
  matcher: (element: Element | null) => boolean,
  maxSteps = 25,
): Promise<void> {
  for (let step = 0; step < maxSteps; step += 1) {
    if (matcher(document.activeElement)) return;
    await userEvent.tab();
  }
  throw new Error(
    `Did not reach target focus within ${maxSteps} Tab presses (activeElement=${document.activeElement?.tagName ?? "null"}).`,
  );
}

describe("Standalone MCQ submission failure feedback (Chromium)", () => {
  it("shows submission error on narrow 320px viewport without overflow, keeps selection, and recovers via keyboard", async () => {
    await page.viewport(320, 680);
    let shouldFail = true;
    const submit = vi.fn<AssessmentPort["submit"]>(async ({ response }) => {
      if (shouldFail) throw new Error("502 Bad Gateway at /moodle/internal/grade");
      return assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response, attemptNumber: 1 },
      );
    });

    const host = await mountMcqPage({
      artifactId: "browser-mcq-narrow",
      assessmentPort: { type: "runtime", submit },
      widthPx: 320,
    });

    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    requirePresent(radios[1]).focus();
    await userEvent.keyboard(" ");
    await waitForCondition(() => requirePresent(radios[1]).checked);

    const submitButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );
    submitButton.focus();
    await userEvent.keyboard("{Enter}");

    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    const alert = requirePresent(host.querySelector<HTMLElement>('[role="alert"]'));
    const feedbackBox = requirePresent(
      host.querySelector<HTMLElement>(".sc-course-assessment-request-feedback"),
    );
    const shell = requirePresent(host.querySelector<HTMLElement>(".sc-course-assessment-shell"));

    expect(alert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(alert.textContent).not.toMatch(/502|Gateway|moodle/i);
    // Selection stays checked and focus is not stolen onto the alert.
    expect(requirePresent(radios[1]).checked).toBe(true);
    expect(document.activeElement).not.toBe(alert);
    // Narrow viewport geometry: zero horizontal overflow inside shell.
    expect(shell.scrollWidth).toBeLessThanOrEqual(shell.clientWidth + 1);
    expect(feedbackBox.getBoundingClientRect().right).toBeLessThanOrEqual(
      shell.getBoundingClientRect().right + 1,
    );

    // Retry submit via keyboard -> succeeds and clears alert.
    shouldFail = false;
    submitButton.focus();
    await userEvent.keyboard("{Enter}");

    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    await waitForCondition(
      () => host.querySelector('[data-assessment-submission-status="correct"]') !== null,
    );
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("preserves meaningful focus across deferred pending failures and retries via real Tab/Enter without .focus() bypass", async () => {
    await page.viewport(320, 680);
    const pendingRequests: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];

    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pendingRequests.push({ resolve, reject });
        }),
    );

    const host = await mountMcqPage({
      artifactId: "browser-mcq-keyboard-focus-recovery",
      assessmentPort: { type: "runtime", submit },
      widthPx: 320,
    });

    const shell = requirePresent(host.querySelector<HTMLElement>(".sc-course-assessment-shell"));
    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    const submitButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );

    // Tab via real keyboard into the first MCQ radio choice and select it with Space.
    await tabUntilFocused((el) => el === radios[0]);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => requirePresent(radios[0]).checked);
    expect(submitButton.disabled).toBe(false);

    // Tab via real keyboard to the Submit button and activate via Enter.
    await tabUntilFocused((el) => el === submitButton);
    expect(document.activeElement).toBe(submitButton);
    await userEvent.keyboard("{Enter}");

    // Pending state paints with native disabled semantics and polite status.
    await waitForCondition(
      () => submitButton.disabled && /submitting answer/i.test(host.textContent ?? ""),
    );
    expect(submitButton.matches(":disabled")).toBe(true);
    expect(submit).toHaveBeenCalledTimes(1);

    // Real forced pointer click on disabled Submit while pending must not duplicate submit
    // or cancel focus restoration.
    await userEvent.click(submitButton, { force: true });
    expect(submit).toHaveBeenCalledTimes(1);

    // Failure #1 -> alert appears, Submit re-enables, and meaningful focus restores to Submit.
    requirePresent(pendingRequests[0]).reject(new Error("503 upstream timeout /internal/secret"));

    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    await waitForCondition(() => !submitButton.disabled);

    const alert = requirePresent(host.querySelector<HTMLElement>('[role="alert"]'));
    expect(alert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(alert.textContent).not.toMatch(/503|secret|internal/i);
    expect(requirePresent(radios[0]).checked).toBe(true);

    expect(document.activeElement).not.toBe(alert);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBe(document.documentElement);
    expect(shell.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(submitButton);

    // Retry #1 directly via keyboard Enter (no .focus() bypass) -> fails a second time.
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => submit.mock.calls.length === 2 && submitButton.disabled);
    requirePresent(pendingRequests[1]).reject(new Error("502 transient retry failure"));

    await waitForCondition(() => !submitButton.disabled);
    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    expect(document.activeElement).toBe(submitButton);

    // Retry #2 directly via keyboard Enter -> succeeds and clears alert.
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => submit.mock.calls.length === 3);
    requirePresent(pendingRequests[2]).resolve(
      assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
      ),
    );

    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    await waitForCondition(
      () => host.querySelector('[data-assessment-submission-status="correct"]') !== null,
    );
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it("does not steal focus if the learner moves to a sibling block while submit is pending", async () => {
    await page.viewport(760, 720);
    const rejectFirst: { current: ((reason?: unknown) => void) | null } = { current: null };

    const portA: AssessmentPort = {
      type: "runtime",
      submit: vi.fn<AssessmentPort["submit"]>(
        () =>
          new Promise((_, reject) => {
            rejectFirst.current = reject;
          }),
      ),
    };
    const portB: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async ({ response }) =>
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response, attemptNumber: 1 },
        ),
      ),
    };

    const hostA = await mountMcqPage({
      artifactId: "browser-mcq-move-away-a",
      blockId: "mcq000000001",
      assessmentPort: portA,
      widthPx: 340,
    });
    const hostB = await mountMcqPage({
      artifactId: "browser-mcq-move-away-b",
      blockId: "mcq000000002",
      assessmentPort: portB,
      widthPx: 340,
    });

    const radioA = requirePresent(hostA.querySelector<HTMLInputElement>('input[type="radio"]'));
    const submitA = requirePresent(
      hostA.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );
    const radioB = requirePresent(hostB.querySelector<HTMLInputElement>('input[type="radio"]'));

    await tabUntilFocused((el) => el === radioA);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => radioA.checked);

    await tabUntilFocused((el) => el === submitA);
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => submitA.disabled);

    // Learner tabs into sibling block B while block A is still pending.
    await tabUntilFocused((el) => el === radioB);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => radioB.checked);
    expect(document.activeElement).toBe(radioB);

    // Block A fails and re-enables, but must NOT steal focus away from block B.
    requirePresent(rejectFirst.current)(new Error("Network error in block A"));
    await waitForCondition(() => hostA.querySelector('[role="alert"]') !== null);
    await waitForCondition(() => !submitA.disabled);

    expect(document.activeElement).toBe(radioB);
    expect(hostB.querySelector('[role="alert"]')).toBeNull();
  });

  it("prevents duplicate same-tick submits and preserves focus onto Try again after an incorrect attempt", async () => {
    await page.viewport(480, 680);
    const resolveFirst: {
      current: ((value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void) | null;
    } = { current: null };
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve) => {
          resolveFirst.current = resolve;
        }),
    );

    const host = await mountMcqPage({
      artifactId: "browser-mcq-same-tick-and-retry",
      assessmentPort: { type: "runtime", submit },
      widthPx: 420,
    });

    const radio = requirePresent(host.querySelector<HTMLInputElement>('input[type="radio"]'));
    const submitButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );

    await tabUntilFocused((el) => el === radio);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => radio.checked);

    await tabUntilFocused((el) => el === submitButton);
    // Two synchronous clicks in the same tick must only dispatch one submit request.
    submitButton.click();
    submitButton.click();

    await waitForCondition(() => submitButton.disabled);
    expect(submit).toHaveBeenCalledTimes(1);

    // Resolve as incorrect with another attempt allowed -> transitions to Try again button.
    requirePresent(resolveFirst.current)(
      assessmentProblemOutcome(
        { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
        { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
      ),
    );

    await waitForCondition(
      () => host.querySelector('[data-assessment-submission-action="retry"]') !== null,
    );
    const retryButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="retry"]'),
    );
    expect(document.activeElement).toBe(retryButton);
  });

  it("isolates submission failure feedback across two mounted MCQ copies in Chromium", async () => {
    await page.viewport(760, 720);
    const portA: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async () => {
        throw new Error("Copy A submit failed");
      }),
    };
    const portB: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async ({ response }) =>
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response, attemptNumber: 1 },
        ),
      ),
    };

    const hostA = await mountMcqPage({
      artifactId: "browser-mcq-copy-a",
      assessmentPort: portA,
      widthPx: 340,
    });
    const hostB = await mountMcqPage({
      artifactId: "browser-mcq-copy-b",
      assessmentPort: portB,
      widthPx: 340,
    });

    await userEvent.click(
      requirePresent(hostA.querySelector<HTMLInputElement>('input[type="radio"]')),
    );
    await userEvent.click(
      requirePresent(
        hostA.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
      ),
    );

    await waitForCondition(() => hostA.querySelector('[role="alert"]') !== null);
    expect(hostA.querySelector('[role="alert"]')).not.toBeNull();
    expect(hostB.querySelector('[role="alert"]')).toBeNull();
  });

  it("recovers from immediate-mode check failure when changing the answer in Chromium", async () => {
    await page.viewport(480, 680);
    let failFirst = true;
    const check = vi.fn<NonNullable<AssessmentPort["check"]>>(async ({ response }) => {
      if (failFirst) {
        failFirst = false;
        throw new Error("503 check unavailable");
      }
      const result = { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} };
      return assessmentProblemOutcome(result, {
        response,
        attemptNumber: 1,
        checkResult: result,
        submitted: false,
        submissionResult: null,
      });
    });

    const host = await mountMcqPage({
      artifactId: "browser-mcq-immediate",
      feedbackMode: "immediate",
      assessmentPort: {
        type: "runtime",
        check,
        submit: vi.fn(async ({ response }) =>
          assessmentProblemOutcome(
            { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
            { response, attemptNumber: 1 },
          ),
        ),
      },
      widthPx: 420,
    });

    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    await userEvent.click(requirePresent(radios[0]));
    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    expect(host.querySelector(".sc-course-assessment-request-feedback__retry")).not.toBeNull();

    // Changing answer after check failure clears alert and checks the newest answer.
    await userEvent.click(requirePresent(radios[1]));
    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    expect(check).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenLastCalledWith(
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000002" },
      }),
    );
  });

  it("submits updated Choice B before superseded deferred Submit A settles, ignores stale P1, and recovers focus on B retry in Chromium", async () => {
    await page.viewport(480, 680);
    const pendingRequests: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pendingRequests.push({ resolve, reject });
        }),
    );

    const host = await mountMcqPage({
      artifactId: "browser-mcq-same-batch-supersede",
      assessmentPort: { type: "runtime", submit },
      widthPx: 420,
    });

    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    const submitButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );

    // Select Option A via keyboard.
    await tabUntilFocused((el) => el === radios[0]);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => requirePresent(radios[0]).checked);

    // Trigger Submit A then switch to Option B in the same tick before disabled commits.
    submitButton.click();
    requirePresent(radios[1]).focus();
    requirePresent(radios[1]).click();

    await waitForCondition(() => requirePresent(radios[1]).checked);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000001" },
      }),
    );
    expect(submitButton.disabled).toBe(false);
    // Switching to Option B must not steal focus back to Submit.
    expect(document.activeElement).toBe(radios[1]);

    // Tab to Submit and submit Option B while P1 is still unresolved (same-tick duplicate blocked).
    await tabUntilFocused((el) => el === submitButton);
    submitButton.click();
    submitButton.click();

    await waitForCondition(() => submit.mock.calls.length === 2 && submitButton.disabled);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000002" },
      }),
    );

    // Late rejection from superseded P1 must not clear P2 pending state or show a stale alert.
    await act(async () => {
      requirePresent(pendingRequests[0]).reject(new Error("Stale P1 timeout /secret"));
    });
    expect(submitButton.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')).toBeNull();

    // P2 fails -> shows actionable alert without raw error text, re-enables Submit, restores focus to Submit.
    requirePresent(pendingRequests[1]).reject(new Error("503 backend unavailable /internal/grade"));
    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    await waitForCondition(() => !submitButton.disabled);

    const alert = requirePresent(host.querySelector<HTMLElement>('[role="alert"]'));
    expect(alert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(alert.textContent).not.toMatch(/503|internal|grade/i);
    expect(requirePresent(radios[1]).checked).toBe(true);
    expect(document.activeElement).toBe(submitButton);

    // Retry Option B via keyboard Enter (no .focus() bypass) -> succeeds and clears alert.
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => submit.mock.calls.length === 3);
    requirePresent(pendingRequests[2]).resolve(
      assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response: { kind: "single-select", optionId: "option000002" }, attemptNumber: 1 },
      ),
    );

    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    await waitForCondition(
      () => host.querySelector('[data-assessment-submission-status="correct"]') !== null,
    );
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it("submits re-selected Option A after same-batch Submit A -> B -> A while P1 hangs, ignores stale P1, and recovers focus on retry in Chromium", async () => {
    await page.viewport(480, 680);
    const pendingRequests: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pendingRequests.push({ resolve, reject });
        }),
    );

    const host = await mountMcqPage({
      artifactId: "browser-mcq-same-batch-aba",
      assessmentPort: { type: "runtime", submit },
      widthPx: 420,
    });

    const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    const submitButton = requirePresent(
      host.querySelector<HTMLButtonElement>('[data-assessment-submission-action="submit"]'),
    );

    // Select Option A via keyboard.
    await tabUntilFocused((el) => el === radios[0]);
    await userEvent.keyboard("{Space}");
    await waitForCondition(() => requirePresent(radios[0]).checked);

    // Same-batch Submit A -> B -> A while P1 hangs.
    submitButton.click();
    requirePresent(radios[1]).click();
    requirePresent(radios[0]).focus();
    requirePresent(radios[0]).click();

    await waitForCondition(() => requirePresent(radios[0]).checked && !submitButton.disabled);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(radios[0]);

    // Tab to Submit and re-submit Option A while P1 still hangs; same-tick duplicate is blocked.
    await tabUntilFocused((el) => el === submitButton);
    submitButton.click();
    submitButton.click();

    await waitForCondition(() => submit.mock.calls.length === 2 && submitButton.disabled);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000001" },
      }),
    );

    // Stale P1 rejection must not clear P2 pending state or show an alert.
    await act(async () => {
      requirePresent(pendingRequests[0]).reject(new Error("Stale P1 timeout /secret"));
    });
    expect(submitButton.disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')).toBeNull();

    // P2 fails -> alert appears, Submit re-enables with focus restored to Submit.
    requirePresent(pendingRequests[1]).reject(new Error("503 backend unavailable /internal/grade"));
    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    await waitForCondition(() => !submitButton.disabled);
    expect(document.activeElement).toBe(submitButton);

    // Retry via keyboard Enter -> succeeds and clears alert.
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => submit.mock.calls.length === 3);
    requirePresent(pendingRequests[2]).resolve(
      assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
      ),
    );

    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    await waitForCondition(
      () => host.querySelector('[data-assessment-submission-status="correct"]') !== null,
    );
    expect(submit).toHaveBeenCalledTimes(3);
  });
});
