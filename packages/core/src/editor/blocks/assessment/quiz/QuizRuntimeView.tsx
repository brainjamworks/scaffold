import { NodeViewContent, type NodeViewProps } from "@tiptap/react";

import { cn } from "@/lib/cn";
import { ShowAnswerButton } from "../shared/chrome/ShowAnswerButton";
import {
  shouldShowAnswerToggle,
  useAssessmentRuntimeById,
} from "@/editor/assessment/shared/runtime/use-assessment-runtime";

import { QuizHeader } from "./QuizHeader";
import {
  QuizActiveStageStyle,
  QuizAnswerReviewContext,
  QuizAnswerReviewControls,
  QuizCompletion,
  QuizExpired,
  QuizExpiryRetryButton,
  QuizLockedControls,
  QuizRetryControls,
  QuizReviewPauseControls,
  QuizReviewableControls,
  QuizRequestFeedback,
  QuizSubmissionStatusButton,
  QuizRuntimeIncomplete,
  QuizRuntimeStart,
  QuizTimer,
  QuizTimesUpOverlay,
} from "@/editor/assessment/quiz/QuizRuntime";
import { useActiveQuestionScrollReset } from "@/editor/assessment/quiz/use-active-question-scroll-reset";
import { useQuizRuntimeFocus } from "@/editor/assessment/quiz/use-quiz-runtime-focus";
import { useQuizRuntimeController } from "@/editor/assessment/quiz/use-quiz-runtime-controller";
import {
  formatQuizQuestionPosition,
  getQuizStartSummary,
} from "@/editor/assessment/quiz/quiz-presentation";
import { useUiLocale } from "@/host/providers/UiLocaleProvider";

import "./Quiz.css";

export function QuizRuntimeView(props: NodeViewProps) {
  const locale = useUiLocale();
  const quiz = useQuizRuntimeController({
    editor: props.editor,
    getPos: props.getPos,
    node: props.node,
  });
  const activeProblem = useAssessmentRuntimeById(quiz.activeChildKey)?.problem ?? null;

  const effectiveRuntimeStatus = quiz.runtimeStatus ?? "not_started";
  const showRuntimeIncomplete = quiz.isEmpty;
  const showRuntimeStart = !quiz.isEmpty && effectiveRuntimeStatus === "not_started";
  const showTimesUp = !quiz.isEmpty && quiz.timesUp;
  const showExpired =
    !quiz.isEmpty && !showTimesUp && !quiz.isEndingAttempt && effectiveRuntimeStatus === "expired";
  const showCompletion =
    !quiz.isEmpty &&
    !showTimesUp &&
    !quiz.isEndingAttempt &&
    effectiveRuntimeStatus === "completed";
  const showReviewableControls =
    !quiz.isEmpty &&
    !showTimesUp &&
    !quiz.isEndingAttempt &&
    effectiveRuntimeStatus === "in_progress" &&
    quiz.settings.reviewTiming === "after_quiz";
  const showLockedControls =
    !quiz.isEmpty &&
    !showTimesUp &&
    !quiz.isEndingAttempt &&
    effectiveRuntimeStatus === "in_progress" &&
    quiz.settings.reviewTiming === "after_each_answer" &&
    !quiz.learnerControls.isReviewPause;
  const showReviewPauseControls =
    !quiz.isEmpty &&
    !showTimesUp &&
    !quiz.isEndingAttempt &&
    effectiveRuntimeStatus === "in_progress" &&
    quiz.learnerControls.isReviewPause;
  const showAnswerReview =
    !quiz.isEmpty &&
    quiz.canReviewAnswers &&
    !showTimesUp &&
    effectiveRuntimeStatus === "completed";
  const showQuestionAnnouncement =
    effectiveRuntimeStatus === "in_progress" && !quiz.isEndingAttempt && quiz.activeChildIndex >= 0;

  const hideStage =
    quiz.isEmpty ||
    showTimesUp ||
    quiz.isEndingAttempt ||
    effectiveRuntimeStatus === "not_started" ||
    effectiveRuntimeStatus === "expired" ||
    (effectiveRuntimeStatus === "completed" && !quiz.canReviewAnswers);
  const quizRootRef = useActiveQuestionScrollReset(quiz.activeChildKey, effectiveRuntimeStatus);
  useQuizRuntimeFocus(quizRootRef, quiz.activeChildKey, quiz.pendingOperation !== null);
  const startSummary = getQuizStartSummary({
    childCount: quiz.childCount,
    locale,
    settings: quiz.settings,
    totalPoints: quiz.totalPoints,
  });

  return (
    <section
      ref={quizRootRef}
      data-quiz-view-id={quiz.quizViewId}
      data-quiz-review-timing={quiz.settings.reviewTiming}
      data-quiz-status={quiz.runtimeStatus ?? undefined}
      data-active-question-id={quiz.activeChildKey ?? undefined}
      data-active-question-index={quiz.activeChildIndex >= 0 ? quiz.activeChildIndex : undefined}
      className="sc-course-quiz"
    >
      <section className="sc-course-quiz__container">
        <QuizHeader
          count={quiz.childCount}
          points={quiz.totalPoints}
          timer={
            quiz.timerActive && quiz.timerRemainingSeconds !== null ? (
              <QuizTimer key={quiz.quiz?.attemptId} remainingSeconds={quiz.timerRemainingSeconds} />
            ) : null
          }
        />

        <QuizRequestFeedback request={quiz.request} canReadAttempt={quiz.canReadAttempt} />
        {quiz.canCheckSubmission ? (
          <QuizSubmissionStatusButton onCheck={quiz.actions.checkSubmission} />
        ) : null}
        {quiz.canRetryExpiry ? (
          <div className="sc-course-quiz__runtime-controls" contentEditable={false}>
            <QuizExpiryRetryButton onRetry={quiz.actions.retryExpiry} />
          </div>
        ) : null}

        {showQuestionAnnouncement ? (
          <span
            className="sc-course-quiz__question-announcement sc-sr-only"
            data-testid="quiz-question-announcement"
            aria-live="polite"
            aria-atomic="true"
          >
            {formatQuizQuestionPosition(quiz.activeChildIndex + 1, quiz.childKeys.length, locale)}
          </span>
        ) : null}

        {showRuntimeIncomplete ? <QuizRuntimeIncomplete /> : null}

        {showRuntimeStart ? (
          <QuizRuntimeStart
            canStart={quiz.canStart}
            summary={startSummary}
            onStart={quiz.actions.start}
          />
        ) : null}

        {showTimesUp ? <QuizTimesUpOverlay /> : null}

        {showExpired ? (
          <QuizExpired
            score={quiz.quiz?.score ?? null}
            resultsVisible={quiz.settings.reviewDetail !== "none"}
          />
        ) : null}

        {showCompletion ? (
          <QuizCompletion
            score={quiz.quiz?.score ?? null}
            resultsVisible={quiz.settings.reviewDetail !== "none"}
          />
        ) : null}

        {!quiz.isEmpty ? (
          <QuizActiveStageStyle
            activeChildIndex={quiz.activeChildIndex}
            quizViewId={quiz.quizViewId}
          />
        ) : null}

        {showAnswerReview ? (
          <QuizAnswerReviewContext
            activeIndex={quiz.activeChildIndex}
            total={quiz.childKeys.length}
          />
        ) : null}

        <NodeViewContent
          className={cn("sc-course-quiz__stage", hideStage && "sc-course-quiz__stage--hidden")}
          data-quiz-question-stage=""
          data-slot="quiz-content"
          data-testid="quiz-stage-viewport"
          tabIndex={-1}
        />

        {showReviewableControls ? (
          <QuizReviewableControls
            activeIndex={quiz.activeChildIndex}
            canNext={quiz.learnerControls.canGoNext}
            canPrevious={quiz.learnerControls.canGoPrevious}
            canSubmitQuiz={
              quiz.learnerControls.canSubmitQuiz && quiz.pendingOperation !== "quiz-finish"
            }
            showPrevious={quiz.settings.allowBacktracking}
            total={quiz.childKeys.length}
            onNext={() => quiz.actions.navigateRuntime(quiz.activeChildIndex + 1)}
            onPrevious={() => quiz.actions.navigateRuntime(quiz.activeChildIndex - 1)}
            onSubmitQuiz={quiz.actions.finish}
          />
        ) : null}

        {showLockedControls ? (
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

        {showReviewPauseControls ? (
          <QuizReviewPauseControls
            canContinue={quiz.learnerControls.canContinueReview}
            onContinue={quiz.actions.continueReview}
          />
        ) : null}

        {showAnswerReview ? (
          <QuizAnswerReviewControls
            activeIndex={quiz.activeChildIndex}
            support={
              shouldShowAnswerToggle(activeProblem) ? (
                <ShowAnswerButton
                  pressed={activeProblem?.answerView === "correct"}
                  onClick={() => void activeProblem?.toggleAnswerView()}
                />
              ) : null
            }
            total={quiz.childKeys.length}
            onNavigate={quiz.actions.navigateRuntime}
          />
        ) : null}
      </section>
    </section>
  );
}
