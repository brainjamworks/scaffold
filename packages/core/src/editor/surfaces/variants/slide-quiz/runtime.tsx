import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useCallback, useState } from "react";

import {
  QuizAnswerReviewContext,
  QuizAnswerReviewControls,
  QuizCompletion,
  QuizExpired,
  QuizExpiryRetryButton,
  QuizLockedControls,
  QuizRequestFeedback,
  QuizSubmissionStatusButton,
  QuizRetryControls,
  QuizReviewPauseControls,
  QuizReviewableControls,
  QuizRuntimeIncomplete,
  QuizTimer,
  QuizTimesUpOverlay,
} from "@/editor/assessment/quiz/QuizRuntime";
import {
  formatQuizNumber,
  formatQuizQuestionCount,
  formatQuizQuestionPosition,
  formatQuizRatio,
  getQuizStartSummary,
} from "@/editor/assessment/quiz/quiz-presentation";
import { useUiLocale } from "@/host/providers/UiLocaleProvider";
import { useActiveQuestionScrollReset } from "@/editor/assessment/quiz/use-active-question-scroll-reset";
import { useQuizRuntimeFocus } from "@/editor/assessment/quiz/use-quiz-runtime-focus";
import { useQuizRuntimeStateController } from "@/editor/assessment/quiz/use-quiz-runtime-controller";
import { useKnownQuizSurfaceExitGuard } from "@/editor/assessment/quiz/use-quiz-surface-exit-guard";
import {
  requireSurfaceQuizChild,
  surfaceQuizQuestionKeysNeedingSetup,
} from "@/editor/surfaces/model/assessment/surface-quiz-node";
import { useAssessmentStoreApi } from "@/runtime/assessment/AssessmentRuntimeProvider";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";

import "./styles.css";
import type { SurfaceRuntimeViewProps } from "../../shared/surface-view-props";
import { AssessmentSlideSurfaceRuntimeFrame } from "../../runtime/views/AssessmentSlideSurfaceRuntimeFrame";
import { SlideQuizActiveQuestionStyle } from "./SlideQuizActiveQuestionStyle";
import { FullSlideQuestionPresenter } from "../../runtime/full-slide-question-presenter";
import { useQuizSurfaceControlBinding } from "../../runtime/quiz-surface-control-binding";

export function SlideQuizSurfaceRuntimeView(props: SurfaceRuntimeViewProps) {
  const locale = useUiLocale();
  const quizNode = requireSurfaceQuizChild(props.node);
  const questionKeysNeedingSetup = surfaceQuizQuestionKeysNeedingSetup(quizNode);
  const questionsNeedingSetup = questionKeysNeedingSetup.length;
  const quiz = useQuizRuntimeStateController({ node: quizNode });
  const store = useAssessmentStoreApi();
  const surfaceId = EmbeddedNodeIdSchema.parse(props.node.attrs["id"]);
  const quizId = requireStableId(quizNode, "Quiz group");
  const requireMounted = useRequireMountedQuizSurface(
    props.editor,
    props.getPos,
    quizId,
    surfaceId,
  );

  useKnownQuizSurfaceExitGuard({
    enabled: !quiz.isEmpty && questionsNeedingSetup === 0 && quiz.groupId !== null,
    groupId: quiz.groupId,
    requireMounted,
    store,
    surfaceId,
  });
  useQuizSurfaceControlBinding({
    editor: props.editor,
    getPos: props.getPos,
    groupId: quiz.groupId,
    node: props.node,
    quizId,
  });

  const status = quiz.runtimeStatus;
  const [reviewingAttemptId, setReviewingAttemptId] = useState<string | null>(null);
  const isReviewingAnswers =
    status === "completed" && quiz.canReviewAnswers && quiz.quiz?.attemptId === reviewingAttemptId;
  const showQuestion =
    !quiz.isEmpty &&
    !quiz.timesUp &&
    !quiz.isEndingAttempt &&
    (status === "in_progress" || isReviewingAnswers);
  const quizRootRef = useActiveQuestionScrollReset<HTMLDivElement>(quiz.activeChildKey, status);
  useQuizRuntimeFocus(quizRootRef, quiz.activeChildKey, quiz.pendingOperation !== null);
  const startSummary = getQuizStartSummary({
    childCount: quiz.childCount,
    locale,
    settings: quiz.settings,
    totalPoints: quiz.totalPoints,
  });
  return (
    <AssessmentSlideSurfaceRuntimeFrame
      {...props}
      attributes={{
        "data-quiz-view-id": quiz.quizViewId,
        "data-quiz-status": status,
        "data-active-question-id": quiz.activeChildKey ?? undefined,
        "data-active-question-index":
          quiz.activeChildIndex >= 0 ? String(quiz.activeChildIndex) : undefined,
        "data-quiz-stage-visible": showQuestion ? "true" : "false",
        "data-quiz-reviewing-answers": isReviewingAnswers ? "true" : undefined,
        "data-testid": "quiz-stage-viewport",
      }}
      surfaceRef={quizRootRef}
      variantClassName="sc-slide-quiz-surface-view sc-slide-quiz-surface-runtime-view"
    >
      <QuizRequestFeedback request={quiz.request} canReadAttempt={quiz.canReadAttempt} />
      {showQuestion && status === "in_progress" && quiz.activeChildIndex >= 0 ? (
        <span
          className="sc-sr-only"
          data-testid="quiz-question-announcement"
          aria-live="polite"
          aria-atomic="true"
        >
          {formatQuizQuestionPosition(quiz.activeChildIndex + 1, quiz.childCount, locale)}
        </span>
      ) : null}

      {Array.from({ length: quizNode.childCount }, (_, index) => {
        const question = quizNode.child(index);
        return (
          <FullSlideQuestionPresenter
            key={requireStableId(question, "Quiz question")}
            editor={props.editor}
            question={question}
            visible={showQuestion && question.attrs["id"] === quiz.activeChildKey}
          />
        );
      })}

      <SlideQuizActiveQuestionStyle
        activeQuestionId={showQuestion ? quiz.activeChildKey : null}
        quizId={quizId}
      />

      {quiz.isEmpty ? <QuizRuntimeIncomplete /> : null}
      {!quiz.isEmpty && status === "not_started" ? (
        <section className="sc-course-slide-quiz__state" contentEditable={false}>
          <h2 className="sc-course-slide-quiz__state-title">Ready to begin?</h2>
          <p className="sc-course-slide-quiz__state-copy">
            {questionsNeedingSetup > 0
              ? questionsNeedingSetup === 1
                ? `${formatQuizNumber(questionsNeedingSetup, locale)} question needs an image before this quiz can begin.`
                : `${formatQuizNumber(questionsNeedingSetup, locale)} questions need an image before this quiz can begin.`
              : [
                  startSummary.questionCount,
                  startSummary.totalPoints,
                  startSummary.timeLimit,
                  startSummary.passingRequirement,
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
          {questionsNeedingSetup === 0 ? (
            <p className="sc-course-slide-quiz__state-copy">{startSummary.submissionCadence}</p>
          ) : null}
        </section>
      ) : null}
      {!quiz.isEmpty && quiz.timesUp ? <QuizTimesUpOverlay /> : null}
      {!quiz.isEmpty && !quiz.timesUp && !quiz.isEndingAttempt && status === "expired" ? (
        <QuizExpired
          score={quiz.quiz?.score ?? null}
          resultsVisible={quiz.settings.reviewDetail !== "none"}
        />
      ) : null}
      {!quiz.isEmpty &&
      !quiz.timesUp &&
      !quiz.isEndingAttempt &&
      status === "completed" &&
      !isReviewingAnswers ? (
        <QuizCompletion
          score={quiz.quiz?.score ?? null}
          resultsVisible={quiz.settings.reviewDetail !== "none"}
        />
      ) : null}
      {isReviewingAnswers ? (
        <QuizAnswerReviewContext activeIndex={quiz.activeChildIndex} total={quiz.childCount} />
      ) : null}

      {!quiz.isEmpty ? (
        <SlideQuizActionDock
          isReviewingAnswers={isReviewingAnswers}
          quiz={quiz}
          questionsNeedingSetup={questionsNeedingSetup}
          showQuestion={showQuestion}
          onReviewAnswers={() => {
            if (!quiz.quiz?.attemptId) return;
            quiz.actions.navigateRuntime(0);
            setReviewingAttemptId(quiz.quiz.attemptId);
          }}
          onShowSummary={() => setReviewingAttemptId(null)}
        />
      ) : null}
    </AssessmentSlideSurfaceRuntimeFrame>
  );
}

function SlideQuizActionDock({
  isReviewingAnswers,
  quiz,
  questionsNeedingSetup,
  showQuestion,
  onReviewAnswers,
  onShowSummary,
}: {
  isReviewingAnswers: boolean;
  quiz: ReturnType<typeof useQuizRuntimeStateController>;
  questionsNeedingSetup: number;
  showQuestion: boolean;
  onReviewAnswers: () => void;
  onShowSummary: () => void;
}) {
  const locale = useUiLocale();
  const status = quiz.runtimeStatus;
  const showReviewable =
    showQuestion && status === "in_progress" && quiz.settings.reviewTiming === "after_quiz";
  const showLocked =
    showQuestion &&
    status === "in_progress" &&
    quiz.settings.reviewTiming === "after_each_answer" &&
    !quiz.learnerControls.isReviewPause;
  const showReviewPause =
    showQuestion && status === "in_progress" && quiz.learnerControls.isReviewPause;
  const showAnswerReview = isReviewingAnswers;
  const showReviewSummary = status === "completed" && quiz.canReviewAnswers && !showAnswerReview;

  return (
    <div className="sc-course-slide-quiz__action-dock" contentEditable={false}>
      {status !== "not_started" && !showAnswerReview ? (
        <div className="sc-course-slide-quiz__progress">
          <span className="sc-course-slide-quiz__progress-label">Quiz</span>
          {showQuestion ? (
            <span className="sc-course-slide-quiz__progress-position">
              {formatQuizRatio(quiz.activeChildIndex + 1, quiz.childCount, locale)}
            </span>
          ) : (
            <span className="sc-course-slide-quiz__progress-position">
              {formatQuizQuestionCount(quiz.childCount, locale)}
            </span>
          )}
          {quiz.timerActive && quiz.timerRemainingSeconds !== null ? (
            <QuizTimer key={quiz.quiz?.attemptId} remainingSeconds={quiz.timerRemainingSeconds} />
          ) : null}
        </div>
      ) : null}

      <div className="sc-course-slide-quiz__actions">
        {quiz.canCheckSubmission ? (
          <QuizSubmissionStatusButton onCheck={quiz.actions.checkSubmission} />
        ) : null}
        {quiz.canRetryExpiry ? <QuizExpiryRetryButton onRetry={quiz.actions.retryExpiry} /> : null}
        {status === "not_started" ? (
          <CourseButton
            type="button"
            size="large"
            emphasis="strong"
            className="sc-course-quiz__primary-action"
            disabled={!quiz.canStart || questionsNeedingSetup > 0}
            onClick={quiz.actions.start}
          >
            Start quiz
          </CourseButton>
        ) : null}
        {showReviewSummary ? (
          <CourseButton
            type="button"
            size="large"
            emphasis="strong"
            className="sc-course-quiz__primary-action"
            aria-label="Review answers"
            onClick={onReviewAnswers}
          >
            Review answers
          </CourseButton>
        ) : null}
        {showReviewable ? (
          <QuizReviewableControls
            activeIndex={quiz.activeChildIndex}
            canNext={quiz.learnerControls.canGoNext}
            canPrevious={quiz.learnerControls.canGoPrevious}
            canSubmitQuiz={
              quiz.learnerControls.canSubmitQuiz && quiz.pendingOperation !== "quiz-finish"
            }
            showPrevious={quiz.settings.allowBacktracking}
            total={quiz.childCount}
            onNext={() => quiz.actions.navigateRuntime(quiz.activeChildIndex + 1)}
            onPrevious={() => quiz.actions.navigateRuntime(quiz.activeChildIndex - 1)}
            onSubmitQuiz={quiz.actions.finish}
          />
        ) : null}
        {showLocked ? (
          quiz.learnerControls.canRetryAnswer ? (
            <QuizRetryControls
              canRetry={quiz.canSubmitLocked}
              onRetry={quiz.actions.submitCurrent}
            />
          ) : (
            <QuizLockedControls
              canSubmit={quiz.canSubmitLocked}
              onSubmit={quiz.actions.submitCurrent}
            />
          )
        ) : null}
        {showReviewPause ? (
          <QuizReviewPauseControls
            canContinue={quiz.learnerControls.canContinueReview}
            onContinue={quiz.actions.continueReview}
          />
        ) : null}
        {showAnswerReview ? (
          <>
            <CourseButton
              type="button"
              size="large"
              emphasis="outlined"
              className="sc-course-quiz__secondary-action"
              aria-label="Quiz summary"
              onClick={onShowSummary}
            >
              Summary
            </CourseButton>
            <QuizAnswerReviewControls
              activeIndex={quiz.activeChildIndex}
              total={quiz.childCount}
              onNavigate={quiz.actions.navigateRuntime}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

function requireStableId(node: ProseMirrorNode, label: string): string {
  const id = node.attrs["id"];
  if (typeof id !== "string" || !id.trim()) throw new Error(`${label} is missing its stable id.`);
  return id;
}

function useRequireMountedQuizSurface(
  editor: SurfaceRuntimeViewProps["editor"],
  getPos: SurfaceRuntimeViewProps["getPos"],
  quizId: string,
  surfaceId: string,
): () => void {
  return useCallback(() => {
    if (typeof getPos !== "function") {
      throw new Error(`Quiz Surface "${surfaceId}" is no longer mounted.`);
    }
    let position: number | undefined;
    try {
      position = getPos();
    } catch {
      throw new Error(`Quiz Surface "${surfaceId}" is no longer mounted.`);
    }
    const current = typeof position === "number" ? editor.state.doc.nodeAt(position) : null;
    const currentQuiz = current?.type.name === "surface" ? requireSurfaceQuizChild(current) : null;
    if (
      current?.type.name !== "surface" ||
      current.attrs["id"] !== surfaceId ||
      current.attrs["variant"] !== "slide-quiz" ||
      currentQuiz?.attrs["id"] !== quizId
    ) {
      throw new Error(`Quiz Surface "${surfaceId}" is no longer mounted.`);
    }
  }, [editor, getPos, quizId, surfaceId]);
}
