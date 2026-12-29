// @vitest-environment happy-dom

import { requirePresent } from "@/document/authoring/testing/require-present";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import UniqueID from "@tiptap/extension-unique-id";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { AssessmentActionsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group-runtime";
import { AssessmentChoicesGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-choices-group-runtime";
import { AssessmentHintNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint";
import { AssessmentHintsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group";
import { AssessmentInstructionsNode } from "@/editor/blocks/assessment/shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "@/editor/blocks/assessment/shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback";
import { AssessmentTitleNode } from "@/editor/blocks/assessment/shared/nodes/assessment-title";
import { SelectableChoiceBodyNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice";
import { SelectableChoiceRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice-runtime";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { McqRuntimeExtension } from "@/editor/blocks/assessment/mcq/mcq-runtime-extension";
import { quizBlockDefinition } from "@/editor/blocks/assessment/quiz/quiz-definition";
import { QuizRuntimeExtension } from "@/editor/blocks/assessment/quiz/quiz-runtime-extension";
import type { AssessmentPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { AssessmentRuntimeProvider } from "@/runtime/assessment/AssessmentRuntimeProvider";
import { assessmentProblemOutcome } from "@/runtime/assessment/test-utils";

const testCapabilities = createScaffoldApplication().capabilities;
const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  while (editors.length > 0) editors.pop()?.destroy();
  vi.restoreAllMocks();
});

function makeRuntimeEditor(content: JSONContent) {
  const editor = new Editor({
    editable: false,
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      createScaffoldCapabilitiesStorageExtension(testCapabilities),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([
        mcqBlockDefinition.nodeType,
        quizBlockDefinition.nodeType,
      ]),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      AssessmentChoicesGroupRuntimeNode,
      AssessmentActionsGroupRuntimeNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      SelectableChoiceBodyNode,
      SelectableChoiceRuntimeNode,
      McqRuntimeExtension,
      QuizRuntimeExtension,
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

function mcqNode(
  blockId: string,
  promptText: string,
  options: { feedbackMode?: "on_submit" | "immediate"; optionPrefix?: string } = {},
): JSONContent {
  const prefix = options.optionPrefix ?? "option00000";
  return {
    type: "mcq",
    attrs: {
      id: blockId,
      settings: {
        feedbackMode: options.feedbackMode ?? "on_submit",
        isGraded: true,
        showAnswer: false,
        points: 1,
        maxAttempts: 2,
      },
    },
    content: [
      {
        type: "assessment_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Check" }] }],
      },
      {
        type: "assessment_instructions",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Choose one" }] }],
      },
      {
        type: "assessment_prompt",
        content: [{ type: "paragraph", content: [{ type: "text", text: promptText }] }],
      },
      {
        type: "assessment_choices_group",
        content: [
          {
            type: "selectable_choice",
            attrs: { id: `${prefix}1` },
            content: [
              {
                type: "selectable_choice_body",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Choice A" }] }],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: { id: `${prefix}2` },
            content: [
              {
                type: "selectable_choice_body",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Choice B" }] }],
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

function renderMcqSurface({
  artifactId,
  assessmentPort,
  content,
  testId,
}: {
  artifactId: string;
  assessmentPort: AssessmentPort | null;
  content: JSONContent;
  testId: string;
}) {
  const editor = makeRuntimeEditor(content);
  return (
    <div data-testid={testId}>
      <ScaffoldServicesProvider ports={{ assessment: assessmentPort }}>
        <ScaffoldArtifactIdentityProvider artifactId={artifactId}>
          <AssessmentRuntimeProvider>
            <EditorContent editor={editor} />
          </AssessmentRuntimeProvider>
        </ScaffoldArtifactIdentityProvider>
      </ScaffoldServicesProvider>
    </div>
  );
}

describe("standalone MCQ submission failure feedback", () => {
  it("shows accessible submission error without raw text, prevents duplicate submits, keeps selection, and clears on retry success", async () => {
    const user = userEvent.setup();
    const resolvePending: {
      current: ((value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void) | null;
    } = { current: null };
    const rejectPending: { current: ((reason?: unknown) => void) | null } = { current: null };

    const submit = vi.fn<AssessmentPort["submit"]>(() => {
      return new Promise((resolve, reject) => {
        resolvePending.current = resolve;
        rejectPending.current = reject;
      });
    });

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-1",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Which option is right?")] },
        testId: "mcq-copy",
      }),
    );

    const choiceB = await screen.findByRole("radio", { name: "Choice B" });
    await user.click(choiceB);
    expect(choiceB).toBeChecked();

    const submitButton = screen.getByRole("button", { name: "Submit" });
    expect(submitButton).toBeEnabled();
    await user.click(submitButton);

    // While pending: submit is disabled to prevent duplicate submits and status is shown.
    await waitFor(() => expect(submitButton).toBeDisabled());
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();
    await user.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(1);

    // Reject with raw backend/private details.
    requirePresent(rejectPending.current)(
      new Error("503 upstream failed at /internal/moodle/ws?wstoken=secret999"),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/submit/i);
    expect(alert.textContent).not.toMatch(/503|wstoken|secret999|moodle/i);
    // Selection and attempts are preserved; Submit is re-enabled to retry latest work.
    expect(choiceB).toBeChecked();
    expect(submitButton).toBeEnabled();
    expect(screen.queryByText(/attempt 1/i)).toBeNull();
    // Focus must not be stolen onto the alert.
    expect(document.activeElement).not.toBe(alert);

    // Retry submit via existing Submit action -> succeeds and clears alert.
    await user.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(2);
    requirePresent(resolvePending.current)(
      assessmentProblemOutcome(
        {
          isCorrect: true,
          score: { scaled: 1 },
          feedback: null,
          items: {},
        },
        {
          response: { kind: "single-select", optionId: "option000002" },
          attemptNumber: 1,
        },
      ),
    );

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument();
  });

  it("clears error and drops stale failures when the learner changes their answer and submits the latest choice", async () => {
    const user = userEvent.setup();
    const rejectStale: { current: ((reason?: unknown) => void) | null } = { current: null };
    let call = 0;
    const submit = vi.fn<AssessmentPort["submit"]>(async (args) => {
      call += 1;
      if (call === 1) {
        return new Promise((_, reject) => {
          rejectStale.current = reject;
        });
      }
      return assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response: args.response, attemptNumber: 1 },
      );
    });

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-stale",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Which option is right?")] },
        testId: "mcq-stale",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    const choiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(choiceA);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // Learner changes answer while request 1 is still in flight, then submits latest answer.
    await user.click(choiceB);
    expect(choiceB).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );
    // Late rejection from superseded request 1 must NOT show a stale alert.
    requirePresent(rejectStale.current)(new Error("Stale request 1 failed"));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000002" },
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("isolates submission failure feedback across two mounted copies and sibling blocks", async () => {
    const user = userEvent.setup();
    const portA: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async ({ targetId, response }) => {
        if (targetId === "mcq000000001") throw new Error("Copy A question 1 failure");
        return assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response, attemptNumber: 1 },
        );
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

    render(
      <>
        {renderMcqSurface({
          artifactId: "artifact-mcq-a",
          assessmentPort: portA,
          content: {
            type: "doc",
            content: [
              mcqNode("mcq000000001", "Question A1", { optionPrefix: "optA0000000" }),
              mcqNode("mcq000000002", "Question A2", { optionPrefix: "optB0000000" }),
            ],
          },
          testId: "mcq-copy-a",
        })}
        {renderMcqSurface({
          artifactId: "artifact-mcq-b",
          assessmentPort: portB,
          content: {
            type: "doc",
            content: [mcqNode("mcq000000001", "Question B1", { optionPrefix: "optC0000000" })],
          },
          testId: "mcq-copy-b",
        })}
      </>,
    );

    const copyA = screen.getByTestId("mcq-copy-a");
    const copyB = screen.getByTestId("mcq-copy-b");

    const blocksInA = await waitFor(() => {
      const blocks = copyA.querySelectorAll<HTMLElement>('[data-node="mcq"]');
      expect(blocks).toHaveLength(2);
      return blocks;
    });
    const blockA1 = requirePresent(blocksInA[0]);
    const blockA2 = requirePresent(blocksInA[1]);

    await user.click(await within(blockA1).findByRole("radio", { name: "Choice A" }));
    await user.click(within(blockA1).getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(within(blockA1).getByRole("alert")).toBeInTheDocument());
    expect(within(blockA2).queryByRole("alert")).toBeNull();
    expect(within(copyB).queryByRole("alert")).toBeNull();
  });

  it("preserves no-port behavior without unsolicited alerts and reports clean feedback if submitted", async () => {
    const user = userEvent.setup();

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-noport",
        assessmentPort: null,
        content: { type: "doc", content: [mcqNode("mcq000000001", "Offline question")] },
        testId: "mcq-noport",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    await user.click(choiceA);
    expect(choiceA).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Submit" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/submit/i);
    expect(alert.textContent).not.toMatch(/unavailable/i);
    expect(choiceA).toBeChecked();
  });

  it("does not render duplicate alerts inside a Quiz-wrapped MCQ", async () => {
    const user = userEvent.setup();
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async () => {
        throw new Error("Unexpected standalone submit");
      }),
      quiz: {
        startAttempt: vi.fn(async ({ groupId }) => ({
          quizAttempt: {
            attemptId: "attempt-1",
            groupId,
            status: "in_progress" as const,
            startedAt: "2026-12-27T12:00:00Z",
            finishedAt: null,
            expiresAt: null,
            currentTargetId: "mcq000000001",
            submittedTargetIds: [],
            resultsByTargetId: {},
            score: null,
            successStatus: null,
            answerReviewAuthorized: false,
          },
          problemsByTargetId: {},
        })),
        submitQuestion: vi.fn(async () => {
          throw new Error("Quiz submit failure");
        }),
        finishAttempt: vi.fn(async () => {
          throw new Error("Quiz finish failure");
        }),
      },
    };

    const quizDoc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "quiz",
          attrs: {
            id: "quiz00000001",
            settings: {
              allowBacktracking: false,
              reviewTiming: "after_each_answer",
              reviewDetail: "full_review",
              attemptsPerQuestion: 1,
              isGraded: true,
              passingScore: null,
              timer: { enabled: false, durationSeconds: 0 },
            },
          },
          content: [mcqNode("mcq000000001", "Quiz question 1")],
        },
      ],
    };

    render(
      renderMcqSurface({
        artifactId: "artifact-quiz-1",
        assessmentPort,
        content: quizDoc,
        testId: "quiz-surface",
      }),
    );

    await user.click(await screen.findByRole("button", { name: "Start quiz" }));
    await user.click(await screen.findByRole("radio", { name: "Choice A" }));
    await user.click(screen.getByRole("button", { name: "Submit answer" }));

    await waitFor(() =>
      expect(screen.getByText(/couldn’t submit this answer/i)).toBeInTheDocument(),
    );
    // Standalone RuntimeAssessmentControls must NOT emit any alert inside the Quiz.
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });

  it("prevents duplicate same-tick submit activations before disabled pending state commits", async () => {
    const user = userEvent.setup();
    const resolvePending: {
      current: ((value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void) | null;
    } = { current: null };
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve) => {
          resolvePending.current = resolve;
        }),
    );

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-tick",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Same-tick check")] },
        testId: "mcq-same-tick",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    await user.click(choiceA);

    const submitButton = screen.getByRole("button", { name: "Submit" });
    submitButton.click();
    submitButton.click();

    await waitFor(() => expect(submitButton).toBeDisabled());
    expect(submit).toHaveBeenCalledTimes(1);

    requirePresent(resolvePending.current)(
      assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
      ),
    );

    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("submits updated choice B once after same-batch Submit A + Choice B while P1 hangs, and ignores stale P1 success", async () => {
    const user = userEvent.setup();
    const pending: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-batch-stale-success",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Same-batch change")] },
        testId: "mcq-same-batch-success",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    const choiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(choiceA);
    expect(choiceA).toBeChecked();

    const submitButton = screen.getByRole("button", { name: "Submit" });
    expect(submitButton).toBeEnabled();

    // Submit A and switch to Choice B within the same React batch before disabled commits.
    act(() => {
      submitButton.click();
      choiceB.click();
    });

    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000001" },
      }),
    );
    expect(choiceB).toBeChecked();
    expect(submitButton).toBeEnabled();
    expect(screen.queryByText(/submitting answer/i)).toBeNull();

    // While P1 is still unresolved, clicking Submit for Choice B (twice same-tick) submits B once.
    act(() => {
      submitButton.click();
      submitButton.click();
    });

    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000002" },
      }),
    );
    await waitFor(() => expect(submitButton).toBeDisabled());
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();

    // Stale P1 success must NOT clear B's pending state or commit A's result.
    await act(async () => {
      requirePresent(pending[0]).resolve(
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(submitButton).toBeDisabled();
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    // Resolve P2 for Choice B -> commits Choice B's authoritative result.
    await act(async () => {
      requirePresent(pending[1]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000002" }, attemptNumber: 1 },
        ),
      );
    });

    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );
    expect(submit).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores stale P1 failure while B is pending and ignores stale P1 success after B resolves", async () => {
    const user = userEvent.setup();
    const pending: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );

    const { unmount } = render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-batch-stale-failure",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Same-batch stale failure")] },
        testId: "mcq-same-batch-failure",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    const choiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(choiceA);
    const submitButton = screen.getByRole("button", { name: "Submit" });

    act(() => {
      submitButton.click();
      choiceB.click();
    });
    expect(choiceB).toBeChecked();
    expect(submitButton).toBeEnabled();

    act(() => {
      submitButton.click();
    });
    expect(submit).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(submitButton).toBeDisabled());

    // Stale P1 failure while B is pending must NOT clear B's pending state or show an alert.
    await act(async () => {
      requirePresent(pending[0]).reject(new Error("Stale P1 network timeout"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(submitButton).toBeDisabled();
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    // Resolve P2 for Choice B -> commits Choice B's Correct result.
    await act(async () => {
      requirePresent(pending[1]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000002" }, attemptNumber: 1 },
        ),
      );
    });
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    // Also prove stale P1 success resolving AFTER B already committed cannot overwrite B's result.
    pending.length = 0;
    submit.mockClear();

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-batch-late-p1-after-b",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000002", "Late P1 after B")] },
        testId: "mcq-same-batch-late-p1",
      }),
    );

    const lateChoiceA = await screen.findByRole("radio", { name: "Choice A" });
    const lateChoiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(lateChoiceA);
    const lateSubmitButton = screen.getByRole("button", { name: "Submit" });

    act(() => {
      lateSubmitButton.click();
      lateChoiceB.click();
    });
    act(() => {
      lateSubmitButton.click();
    });
    expect(submit).toHaveBeenCalledTimes(2);

    // Resolve P2 first (Correct for B).
    await act(async () => {
      requirePresent(pending[1]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000002" }, attemptNumber: 1 },
        ),
      );
    });
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );

    // Late stale P1 success (incorrect for A) must NOT overwrite B's committed Correct result.
    await act(async () => {
      requirePresent(pending[0]).resolve(
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("handles B failure and retry after same-batch Submit A + Choice B without focus theft or stale P1 interference", async () => {
    const user = userEvent.setup();
    const pending: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-batch-b-failure-retry",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Same-batch B retry")] },
        testId: "mcq-same-batch-b-retry",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    const choiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(choiceA);
    const submitButton = screen.getByRole("button", { name: "Submit" });

    // Submit A then immediately change to Choice B in the same batch while focus moves to Choice B.
    act(() => {
      submitButton.click();
      choiceB.focus();
      choiceB.click();
    });

    expect(submit).toHaveBeenCalledTimes(1);
    expect(choiceB).toBeChecked();
    expect(submitButton).toBeEnabled();
    expect(document.activeElement).toBe(choiceB);

    // Submit Choice B (P2) while P1 is still unresolved; same-tick duplicate click is blocked.
    act(() => {
      submitButton.click();
      submitButton.click();
    });
    expect(submit).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(submitButton).toBeDisabled());

    // Choice B request fails -> shows learner-friendly alert without raw error text and re-enables Submit.
    await act(async () => {
      requirePresent(pending[1]).reject(new Error("504 upstream timeout /internal/secret-token"));
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(alert.textContent).not.toMatch(/504|secret-token|internal/i);
    expect(choiceB).toBeChecked();
    expect(submitButton).toBeEnabled();
    expect(document.activeElement).not.toBe(alert);

    // Stale P1 resolving after P2 failed must NOT overwrite B's error or commit A's result.
    await act(async () => {
      requirePresent(pending[0]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Correct" })).toBeNull();
    expect(choiceB).toBeChecked();

    // Retry Choice B (P3) -> succeeds, clears alert, commits B's Correct result.
    await user.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(3);
    expect(submit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000002" },
      }),
    );

    await act(async () => {
      requirePresent(pending[2]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000002" }, attemptNumber: 1 },
        ),
      );
    });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument();
  });

  it("submits re-selected Choice A once after same-batch Submit A -> B -> A while P1 hangs, and ignores stale P1", async () => {
    const user = userEvent.setup();
    const pending: Array<{
      resolve: (value: Awaited<ReturnType<AssessmentPort["submit"]>>) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    const submit = vi.fn<AssessmentPort["submit"]>(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );

    render(
      renderMcqSurface({
        artifactId: "artifact-mcq-same-batch-aba",
        assessmentPort: { type: "runtime", submit },
        content: { type: "doc", content: [mcqNode("mcq000000001", "Same-batch A -> B -> A")] },
        testId: "mcq-same-batch-aba",
      }),
    );

    const choiceA = await screen.findByRole("radio", { name: "Choice A" });
    const choiceB = screen.getByRole("radio", { name: "Choice B" });
    await user.click(choiceA);
    expect(choiceA).toBeChecked();

    const submitButton = screen.getByRole("button", { name: "Submit" });
    expect(submitButton).toBeEnabled();

    // Submit A, switch to B, and switch back to A within the same batch while P1 hangs.
    act(() => {
      submitButton.click();
      choiceB.click();
      choiceA.click();
    });

    expect(submit).toHaveBeenCalledTimes(1);
    expect(choiceA).toBeChecked();
    expect(submitButton).toBeEnabled();
    expect(screen.queryByText(/submitting answer/i)).toBeNull();

    // Even though the final response value equals A again, P1 was superseded by real edits:
    // clicking Submit (twice same-tick) must submit the new A once and block the duplicate.
    act(() => {
      submitButton.click();
      submitButton.click();
    });

    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        response: { kind: "single-select", optionId: "option000001" },
      }),
    );
    await waitFor(() => expect(submitButton).toBeDisabled());
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();

    // Stale P1 rejection must NOT clear P2 pending state or show an alert.
    await act(async () => {
      requirePresent(pending[0]).reject(new Error("Stale P1 network timeout"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(submitButton).toBeDisabled();
    expect(screen.getByText(/submitting answer/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    // Resolve P2 -> commits authoritative result.
    await act(async () => {
      requirePresent(pending[1]).resolve(
        assessmentProblemOutcome(
          { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
          { response: { kind: "single-select", optionId: "option000001" }, attemptNumber: 1 },
        ),
      );
    });

    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Correct" })).toBeInTheDocument(),
    );
    expect(submit).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
