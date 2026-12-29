// @vitest-environment happy-dom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSONContent } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldDocumentContent } from "@scaffold/core/format";
import { ScaffoldLearnerApp, createCoreScaffoldRuntimeComposition } from "@scaffold/core/runtime";

import { createLocalAssessmentPortFromProjection } from "./createLocalAssessmentPort";
import { LOCAL_ARTIFACT_ID } from "./local-artifact-id";
import { quizAssessmentProjection } from "./localAssessmentProjection.test-fixture";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

class ResizeObserverStub implements ResizeObserver {
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Playground local assessment runtime composition", () => {
  it("runs an authored Quiz through the public scoped Core runtime", async () => {
    const user = userEvent.setup();
    const learnerContent = quizDocument();
    const assessmentProjection = quizAssessmentProjection({ passingScore: 1 }, [
      { id: "target_00001", correctOptionId: "option_00001" },
    ]);
    const assessment = createLocalAssessmentPortFromProjection(() => assessmentProjection);
    if (!assessment.quiz) throw new Error("Expected local assessment quiz commands.");
    const finishAttempt = vi.spyOn(assessment.quiz, "finishAttempt");

    expect(JSON.stringify(learnerContent)).not.toContain("correctOptionId");

    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={{
          artifactId: LOCAL_ARTIFACT_ID,
          title: "Local quiz",
          mode: "page",
          publication: { status: "supported", learnerContent },
        }}
        services={{
          assessment,
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Start quiz" }));

    await waitFor(() => {
      const quiz = screen.getByTestId("quiz-stage-viewport").closest("[data-quiz-view-id]");
      expect(quiz?.getAttribute("data-quiz-status")).toBe("in_progress");
    });

    await user.click(screen.getByRole("radio", { name: "Alpha" }));
    const submit = screen.getByRole("button", { name: "Submit quiz" });
    if (!(submit instanceof HTMLButtonElement)) throw new Error("Expected a quiz submit button.");
    await waitFor(() => expect(submit.disabled).toBe(false));
    await user.click(submit);

    expect(await screen.findByText("Quiz complete")).toBeInTheDocument();
    expect(screen.getByTestId("quiz-completion-summary").textContent).toContain("1 / 1");
    expect(finishAttempt).toHaveBeenCalledOnce();
    await expect(finishAttempt.mock.results[0]?.value).resolves.toMatchObject({
      quizAttempt: {
        status: "completed",
        score: { scaled: 1, raw: 1, min: 0, max: 1 },
        successStatus: "passed",
      },
    });
  });
});

function quizDocument(): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "surface-quiz" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("local quiz document is missing its surface");

  surface.content = [
    {
      type: "quiz",
      attrs: {
        id: "quiz__000001",
        settings: {
          allowBacktracking: true,
          reviewTiming: "after_quiz",
          reviewDetail: "result_only",
          attemptsPerQuestion: 1,
          isGraded: true,
          passingScore: 1,
          timer: { enabled: false, durationSeconds: 0 },
        },
      },
      content: [mcqBlock()],
    },
  ];
  assignMissingNodeIds(document);
  return document;
}

function mcqBlock(): JSONContent {
  return {
    type: "mcq",
    attrs: {
      id: "target_00001",
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        legend: "Choose one answer",
        points: 1,
        maxAttempts: null,
      },
    },
    content: [
      { type: "assessment_title", content: [{ type: "paragraph" }] },
      { type: "assessment_instructions", content: [{ type: "paragraph" }] },
      { type: "assessment_prompt", content: [{ type: "paragraph" }] },
      {
        type: "assessment_choices_group",
        content: [
          selectableChoice("option_00001", "Alpha"),
          selectableChoice("option_00002", "Beta"),
        ],
      },
      {
        type: "assessment_actions_group",
        content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
      },
    ],
  };
}

function selectableChoice(id: string, text: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [
      {
        type: "selectable_choice_body",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      },
    ],
  };
}

function assignMissingNodeIds(document: JSONContent): void {
  let nextId = 1;
  const stack = [document];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type !== "doc" && node.type !== "text" && node.attrs?.["id"] == null) {
      node.attrs = { ...node.attrs, id: `playnode${String(nextId).padStart(4, "0")}` };
      nextId += 1;
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}
