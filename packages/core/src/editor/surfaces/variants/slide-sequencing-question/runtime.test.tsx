// @vitest-environment happy-dom

import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import {
  EmbeddedNodeIdSchema,
  QuizAttemptStateSchema,
  QuizSettingsSchema,
} from "@scaffold/contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlBindingRegistryForEditor } from "@/document/control-binding";
import { projectSequencingLearnerNode } from "@/editor/assessment/sequencing/assessment";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { slideSequencingQuestionSurfaceDefinition } from "@/editor/surfaces/model/templates/assessment/slide-sequencing-question";
import {
  assessmentProblemOutcome,
  assessmentQuizOutcome,
  createAssessmentRuntimeTestRoot,
  hasAssessmentRegistration,
  localAssessmentResponse,
  setAssessmentResponseField,
} from "@/runtime/assessment/test-utils";
import type { AssessmentStoreApi } from "@/runtime/assessment/types";
import type { AssessmentPort } from "@/host/ports";

const assessmentTargetId = "target000001";
const problemId = `artifact:artifact-1/block:${assessmentTargetId}`;

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe("SlideSequencingQuestionSurfaceRuntimeView", () => {
  it("registers the private question target and renders one full-slide interaction", async () => {
    const editor = createRuntimeEditor();
    let assessmentStore: AssessmentStoreApi | null = null;

    try {
      render(
        createAssessmentRuntimeTestRoot({
          children: createElement(EditorContent, { editor }),
          onStore: (store) => {
            assessmentStore = store;
          },
        }),
      );

      await waitFor(() => {
        expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
      });
      await waitFor(() =>
        expect(
          getControlBindingRegistryForEditor(editor).get(
            EmbeddedNodeIdSchema.parse("surface00001"),
          ),
        ).toBeDefined(),
      );

      const interactions = document.querySelectorAll("[data-sequencing-presentation]");
      expect(interactions).toHaveLength(1);
      expect(interactions[0]).toHaveAttribute("data-sequencing-presentation", "full-slide");
      expect(document.querySelector('[data-sequencing-presentation="inline"]')).toBeNull();
      expect(
        document.querySelector(
          '[data-full-slide-question-stage][data-full-slide-question-family="sequencing"] > [data-assessment-interaction-content]',
        ),
      ).not.toBeNull();
      expect(document.querySelectorAll(".sc-course-sequencing__position")).toHaveLength(3);
      expect(document.querySelector("[data-sequencing-presentation]")).toHaveAttribute(
        "data-sequencing-density",
        "comfortable",
      );
      expect(document.querySelector("[data-bounded-scroll-frame]")).toBeNull();
      const firstAuthoredStep = screen.getByRole("listitem", { name: "Sequence step 1" });
      expect(firstAuthoredStep).toBeInTheDocument();
      expect(
        within(firstAuthoredStep).getByRole("button", {
          name: /^Reorder Sequence step 1, position [1-3] of 3$/,
        }),
      ).toBeInTheDocument();
      expect(
        document.querySelector(
          ".sc-assessment-slide-surface-runtime-view [data-assessment-interaction-content]",
        ),
      ).not.toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("submits, retries, and reveals the full-slide presenter response", async () => {
    const editor = createRuntimeEditor();
    let assessmentStore: AssessmentStoreApi | null = null;
    const submit = vi.fn<AssessmentPort["submit"]>(async (request) =>
      assessmentProblemOutcome(
        {
          feedback: null,
          isCorrect: false,
          score: { scaled: 0 },
          items:
            request.response.kind === "sequence"
              ? Object.fromEntries(
                  request.response.orderedItemIds.map((itemId, index) => [
                    itemId,
                    { correct: index === 0, expected: index + 1, given: index + 1 },
                  ]),
                )
              : {},
        },
        { response: request.response },
      ),
    );
    const revealAnswer = vi.fn<NonNullable<AssessmentPort["revealAnswer"]>>(async () => ({
      answerKey: {
        kind: "sequence",
        correctOrder: ["seqitm_00001", "seqitm_00002", "seqitm_00003"],
        feedbackByItemId: {},
      },
    }));

    try {
      render(
        createAssessmentRuntimeTestRoot({
          assessment: { type: "runtime", submit, revealAnswer },
          children: createElement(EditorContent, { editor }),
          onStore: (store) => {
            assessmentStore = store;
          },
        }),
      );

      await waitFor(() => {
        expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
      });
      expect(
        setAssessmentResponseField(assessmentStore, problemId, "order", [
          "seqitm_00003",
          "seqitm_00001",
          "seqitm_00002",
        ]),
      ).toBe(true);
      await waitFor(() => {
        expect(localAssessmentResponse(assessmentStore, problemId)?.["order"]).toEqual([
          "seqitm_00003",
          "seqitm_00001",
          "seqitm_00002",
        ]);
        expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
      });

      expect(screen.queryByText("Correct position")).toBeNull();
      const firstItem = screen.getByRole("listitem", { name: "Sequence step 3" });
      const moveUp = within(firstItem).getByRole("button", {
        name: "Move Sequence step 3 up, position 1 of 3",
      });
      const moveDown = within(firstItem).getByRole("button", {
        name: "Move Sequence step 3 down, position 1 of 3",
      });
      expect(moveUp).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(moveUp);
      expect(localAssessmentResponse(assessmentStore, problemId)?.["order"]).toEqual([
        "seqitm_00003",
        "seqitm_00001",
        "seqitm_00002",
      ]);

      moveDown.focus();
      fireEvent.click(moveDown);
      expect(
        screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label")),
      ).toEqual(["Sequence step 1", "Sequence step 3", "Sequence step 2"]);
      expect(moveDown).toHaveFocus();
      expect(screen.getByText("Sequence step 3 moved to position 2 of 3.")).toHaveAttribute(
        "role",
        "status",
      );

      fireEvent.click(screen.getByRole("button", { name: "Submit" }));

      await waitFor(() => expect(submit).toHaveBeenCalledOnce());
      expect(submit).toHaveBeenCalledWith(
        expect.objectContaining({
          problemId,
          response: {
            kind: "sequence",
            orderedItemIds: ["seqitm_00001", "seqitm_00003", "seqitm_00002"],
          },
        }),
      );
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Show answer" })).toBeInTheDocument();
        expect(
          within(screen.getByRole("listitem", { name: "Sequence step 1" })).getByText(
            "Correct position",
          ),
        ).toBeVisible();
        expect(within(firstItem).getByText("Incorrect position")).toBeVisible();
        expect(firstItem).toHaveAccessibleDescription(/Submitted position, incorrect/);
        expect(screen.queryByRole("button", { name: /^Move Sequence step/ })).toBeNull();
        expect(document.querySelector('[data-course-state="incorrect"]')).not.toBeNull();
      });

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
        expect(screen.getAllByRole("button", { name: /^Move Sequence step/ })).toHaveLength(6);
        expect(screen.queryByText("Incorrect position")).toBeNull();
      });
      fireEvent.click(screen.getByRole("button", { name: "Submit" }));
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));

      await waitFor(() => expect(revealAnswer).toHaveBeenCalledOnce());
      expect(screen.getByRole("button", { name: "Show answer" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.queryByText("Incorrect position")).toBeNull();
      expect(screen.queryByRole("button", { name: /^Move Sequence step/ })).toBeNull();
    } finally {
      editor.destroy();
    }
  });
});

describe("Sequencing in Page and Quiz contexts", () => {
  it("updates the inline Page response via the move buttons", async () => {
    const editor = createRuntimeEditor(sequencingContextDocument("page"));
    let store: AssessmentStoreApi | null = null;
    try {
      render(
        createAssessmentRuntimeTestRoot({
          children: createElement(EditorContent, { editor }),
          onStore: (value) => {
            store = value;
          },
        }),
      );
      const expected = await moveFirstItemDown();
      expect(localAssessmentResponse(store, problemId)?.["order"]).toEqual(expected);
      expect(document.querySelector("[data-sequencing-presentation]")).toHaveAttribute(
        "data-sequencing-presentation",
        "inline",
      );
    } finally {
      editor.destroy();
    }
  });

  it.each([
    ["page-quiz", "result_only", true],
    ["slide-quiz", "result_only", true],
    ["page-quiz", "full_review", true],
    ["slide-quiz", "full_review", true],
    ["page-quiz", "full_review", false],
    ["slide-quiz", "full_review", false],
  ] as const)(
    "submits %s with %s feedback policy and authorization %s",
    async (context, reviewDetail, answerReviewAuthorized) => {
      const editor = createRuntimeEditor(sequencingContextDocument(context, reviewDetail));
      const submitQuestion = vi.fn<NonNullable<AssessmentPort["quiz"]>["submitQuestion"]>(
        async ({ groupId, response }) => {
          if (response.kind !== "sequence") throw new Error("Expected sequence response.");
          const result = {
            feedback: null,
            isCorrect: false,
            score: { scaled: 0 },
            items: Object.fromEntries(
              response.orderedItemIds.map((id, index) => [
                id,
                { correct: index === 0, expected: index, given: index },
              ]),
            ),
          };
          return assessmentQuizOutcome(
            QuizAttemptStateSchema.parse({
              ...activeQuizAttempt(groupId),
              submittedTargetIds: [assessmentTargetId],
              resultsByTargetId: { [assessmentTargetId]: result },
              answerReviewAuthorized,
            }),
            { [assessmentTargetId]: assessmentProblemOutcome(result, { response }).problem },
          );
        },
      );
      try {
        render(
          createAssessmentRuntimeTestRoot({
            assessment: {
              type: "runtime",
              submit: vi.fn(),
              quiz: {
                startAttempt: async ({ groupId }) =>
                  assessmentQuizOutcome(activeQuizAttempt(groupId)),
                submitQuestion,
                finishAttempt: vi.fn(),
              },
            },
            children: createElement(EditorContent, { editor }),
          }),
        );

        fireEvent.click(await screen.findByRole("button", { name: /^Start/ }));
        const expected = await moveFirstItemDown();
        fireEvent.click(await screen.findByRole("button", { name: "Submit answer" }));
        await waitFor(() =>
          expect(submitQuestion).toHaveBeenCalledWith(
            expect.objectContaining({
              response: { kind: "sequence", orderedItemIds: expected },
            }),
          ),
        );
        await waitFor(() => {
          expect(screen.getAllByRole("listitem")).toHaveLength(3);
          expect(screen.queryByRole("button", { name: /^Move Sequence step/ })).toBeNull();
        });
        expect(screen.queryAllByText("Incorrect position")).toHaveLength(
          reviewDetail === "full_review" && answerReviewAuthorized ? 2 : 0,
        );
        expect(screen.queryAllByText("Correct position")).toHaveLength(
          reviewDetail === "full_review" && answerReviewAuthorized ? 1 : 0,
        );
      } finally {
        editor.destroy();
      }
    },
  );
});

async function moveFirstItemDown() {
  const moveDown = await screen.findByRole("button", { name: /^Move .+ down, position 1 of 3$/ });
  const ids = screen.getAllByRole("listitem").map((item) => item.getAttribute("data-id"));
  expect(ids).toHaveLength(3);
  const expected = [ids[1], ids[0], ids[2]];
  fireEvent.click(moveDown);
  expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("data-id"))).toEqual(
    expected,
  );
  return expected;
}

function activeQuizAttempt(groupId: string) {
  return QuizAttemptStateSchema.parse({
    attemptId: "attempt-1",
    groupId,
    status: "in_progress",
    currentTargetId: assessmentTargetId,
    submittedTargetIds: [],
    startedAt: "2026-08-29T12:00:00.000Z",
    finishedAt: null,
    expiresAt: null,
    score: null,
    successStatus: null,
    resultsByTargetId: {},
    answerReviewAuthorized: false,
  });
}

function sequencingContextDocument(
  context: "page" | "page-quiz" | "slide-quiz",
  reviewDetail: "result_only" | "full_review" = "result_only",
) {
  const question = sequencingQuestionDocument().content?.[0]?.content?.[1]?.content?.[0];
  if (!question) throw new Error("Expected a Sequencing question fixture.");
  const surfaceId = EmbeddedNodeIdSchema.parse("surface00001");
  const document = createScaffoldDocumentContent(
    context === "slide-quiz"
      ? { mode: "slideshow", surfaceId, initialCourseSectionTitle: "Assessment" }
      : { mode: "page", surfaceId },
  );
  const course = document.content?.[0];
  const surface = course?.content?.at(-1);
  if (!course || !surface) throw new Error("Expected a Course Surface fixture.");

  const settings = QuizSettingsSchema.parse({
    allowBacktracking: false,
    reviewTiming: "after_each_answer",
    reviewDetail,
  });
  if (context === "slide-quiz") {
    const quizSurface = builtInSurfaceVariantRegistry
      .get("slide-quiz")
      ?.createSurface({ surfaceId });
    const quiz = quizSurface?.content?.[0];
    const section = course.content?.[0];
    if (!quizSurface || !quiz || !section) throw new Error("Expected a Slide Quiz fixture.");
    quiz.attrs = { ...quiz.attrs, id: "quiz00000001", settings };
    quiz.content = [question];
    course.content = [section, quizSurface];
  } else {
    const inline = { ...question, type: "sequencing" };
    surface.content =
      context === "page"
        ? [inline]
        : [
            {
              type: "quiz",
              attrs: { id: "quiz00000001", settings },
              content: [inline],
            },
          ];
  }
  return document;
}

function createRuntimeEditor(content = sequencingQuestionDocument()) {
  return new Editor({
    editable: false,
    extensions: createCourseDocumentRuntimeExtensions({
      composition: createCoreScaffoldRuntimeComposition(),
    }),
    content,
  });
}

function sequencingQuestionDocument(): JSONContent {
  const surface = slideSequencingQuestionSurfaceDefinition.createSurface({
    surfaceId: EmbeddedNodeIdSchema.parse("surface00001"),
  });
  const question = surface.content?.[0];
  if (!question) throw new Error("Expected Sequencing Question Surface content.");
  const questionContent = question.content ?? [];
  const group = questionContent.find((child) => child.type === "sequencing_items_group");
  const sourceItems: JSONContent[] = group?.content ?? [];
  const labelledItems = sourceItems.map((item, index) => ({
    ...item,
    attrs: { ...item.attrs, id: `seqitm_${String(index + 1).padStart(5, "0")}` },
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: `Sequence step ${index + 1}` }],
      },
    ],
  }));
  const labelledQuestion: JSONContent = {
    ...question,
    attrs: { ...question.attrs, id: assessmentTargetId },
    content: questionContent.map((child) =>
      child.type === "sequencing_items_group" ? { ...child, content: labelledItems } : child,
    ),
  };

  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { mode: "slideshow" },
        content: [
          {
            type: "courseSection",
            attrs: {
              id: EmbeddedNodeIdSchema.parse("section00001"),
              title: "Assessment",
            },
          },
          {
            ...surface,
            content: [projectSequencingLearnerNode(labelledQuestion)],
          },
        ],
      },
    ],
  };
}
