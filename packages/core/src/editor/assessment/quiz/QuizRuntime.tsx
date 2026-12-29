import {
  CaretLeftIcon as CaretLeft,
  CaretRightIcon as CaretRight,
  CheckCircleIcon as CheckCircle,
  HourglassIcon as Hourglass,
  TimerIcon as Timer,
} from "@phosphor-icons/react";
import type { Score } from "@scaffold/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { AssessmentRequestState } from "@/runtime/assessment/types";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";
import {
  formatQuizCountdown,
  formatQuizQuestionPosition,
  formatQuizRatio,
  formatQuizResultPercent,
  formatQuizTimeAnnouncement,
  type QuizStartSummary,
} from "@/editor/assessment/quiz/quiz-presentation";
import { useUiLocale } from "@/host/providers/UiLocaleProvider";

/**
 * Learner-facing runtime surfaces of a quiz attempt. Five small shapes,
 * one file because they all live downstream of the same `runtimeStatus`
 * branching and share visual treatment (primary buttons, ghost nav,
 * mono timer pill).
 *
 *   QuizRuntimeIncomplete      — quiz has no questions at runtime
 *   QuizRuntimeStart           — intro slide before attempt starts
 *   QuizReviewableControls     — after-quiz draft navigation + final submit
 *   QuizLockedControls         — per-question answer submission
 *   QuizReviewPauseControls    — after-each-answer review pause navigation
 *   QuizAnswerReviewContext    — active question context after completion
 *   QuizAnswerReviewControls   — read-only review after completion
 *   QuizTimer                  — mono pill with urgency thresholds
 *   QuizCompletion             — score summary
 */

export function QuizRuntimeIncomplete() {
  return (
    <div
      className="sc-course-quiz__runtime-incomplete"
      contentEditable={false}
      data-testid="quiz-runtime-incomplete"
    >
      This quiz is incomplete.
    </div>
  );
}

export function QuizRuntimeStart({
  canStart,
  summary,
  onStart,
}: {
  canStart: boolean;
  summary: QuizStartSummary;
  onStart: () => void;
}) {
  const commitmentFacts = [summary.timeLimit, summary.passingRequirement].filter(Boolean);

  return (
    <div
      className="sc-course-quiz__runtime-card"
      contentEditable={false}
      data-testid="quiz-runtime-start"
    >
      <div className="sc-course-quiz__runtime-start-copy">
        <h3 className="sc-course-quiz__runtime-title">Ready to begin?</h3>
        {commitmentFacts.length > 0 ? (
          <p className="sc-course-quiz__runtime-meta">{commitmentFacts.join(" · ")}</p>
        ) : null}
        <p className="sc-course-quiz__runtime-meta">{summary.submissionCadence}</p>
      </div>
      <div className="sc-course-quiz__runtime-start-actions">
        <CourseButton
          type="button"
          size="large"
          emphasis="strong"
          className="sc-course-quiz__primary-action"
          disabled={!canStart}
          onClick={onStart}
        >
          Start quiz
        </CourseButton>
      </div>
    </div>
  );
}

export function QuizReviewableControls({
  activeIndex,
  canNext,
  canPrevious,
  canSubmitQuiz,
  showPrevious,
  total,
  onNext,
  onPrevious,
  onSubmitQuiz,
}: {
  activeIndex: number;
  canNext: boolean;
  canPrevious: boolean;
  canSubmitQuiz: boolean;
  showPrevious: boolean;
  total: number;
  onNext: () => void;
  onPrevious: () => void;
  onSubmitQuiz: () => void;
}) {
  const isFinalStage = activeIndex >= 0 && activeIndex === total - 1;

  return (
    <div
      className="sc-course-quiz__runtime-controls"
      contentEditable={false}
      data-testid="quiz-reviewable-controls"
    >
      <div className="sc-course-quiz__runtime-nav">
        {showPrevious ? (
          <CourseButton
            type="button"
            size="large"
            emphasis="outlined"
            className="sc-course-quiz__secondary-action"
            aria-label="Previous question"
            data-quiz-question-navigation=""
            disabled={!canPrevious}
            onClick={onPrevious}
          >
            <CaretLeft size={12} weight="bold" aria-hidden />
            Previous
          </CourseButton>
        ) : null}
        {!isFinalStage ? (
          <CourseButton
            type="button"
            size="large"
            emphasis="outlined"
            className="sc-course-quiz__secondary-action"
            aria-label="Next question"
            data-quiz-question-navigation=""
            disabled={!canNext}
            onClick={onNext}
          >
            Next
            <CaretRight size={12} weight="bold" aria-hidden />
          </CourseButton>
        ) : null}
      </div>
      {isFinalStage ? (
        <CourseButton
          type="button"
          size="large"
          emphasis="strong"
          className="sc-course-quiz__primary-action"
          disabled={!canSubmitQuiz}
          onClick={onSubmitQuiz}
        >
          Submit quiz
        </CourseButton>
      ) : null}
    </div>
  );
}

export function QuizLockedControls({
  canSubmit,
  onSubmit,
}: {
  canSubmit: boolean;
  onSubmit: () => void;
}) {
  return (
    <div
      className="sc-course-quiz__runtime-controls"
      contentEditable={false}
      data-testid="quiz-locked-controls"
    >
      <span className="sc-course-quiz__runtime-meta">Submit this answer to review it.</span>
      <CourseButton
        type="button"
        size="large"
        emphasis="strong"
        className="sc-course-quiz__primary-action"
        disabled={!canSubmit}
        onClick={onSubmit}
      >
        Submit answer
      </CourseButton>
    </div>
  );
}

export function QuizRetryControls({
  canRetry,
  onRetry,
}: {
  canRetry: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      className="sc-course-quiz__runtime-controls"
      contentEditable={false}
      data-testid="quiz-retry-controls"
    >
      <span className="sc-course-quiz__runtime-meta">Change your answer, then try again.</span>
      <CourseButton
        type="button"
        size="large"
        emphasis="strong"
        className="sc-course-quiz__primary-action"
        disabled={!canRetry}
        onClick={onRetry}
      >
        Try again
      </CourseButton>
    </div>
  );
}

export function QuizReviewPauseControls({
  canContinue,
  onContinue,
}: {
  canContinue: boolean;
  onContinue: () => void;
}) {
  return (
    <div
      className="sc-course-quiz__runtime-controls"
      contentEditable={false}
      data-testid="quiz-review-pause-controls"
    >
      <span className="sc-course-quiz__runtime-meta">Review this answer, then continue.</span>
      <CourseButton
        type="button"
        size="large"
        emphasis="strong"
        className="sc-course-quiz__primary-action"
        disabled={!canContinue}
        onClick={onContinue}
      >
        Next question
        <CaretRight size={12} weight="bold" aria-hidden />
      </CourseButton>
    </div>
  );
}

export function QuizAnswerReviewContext({
  activeIndex,
  total,
}: {
  activeIndex: number;
  total: number;
}) {
  const locale = useUiLocale();
  return (
    <div
      className="sc-course-quiz__review-context"
      contentEditable={false}
      data-testid="quiz-answer-review-context"
    >
      <span className="sc-course-quiz__review-context-label">Reviewing answers</span>
      <span
        className="sc-course-quiz__review-context-position"
        aria-live="polite"
        aria-atomic="true"
      >
        {formatQuizQuestionPosition(activeIndex + 1, total, locale)}
      </span>
    </div>
  );
}

export function QuizAnswerReviewControls({
  activeIndex,
  support,
  total,
  onNavigate,
}: {
  activeIndex: number;
  support?: ReactNode;
  total: number;
  onNavigate: (index: number) => void;
}) {
  const canPrev = activeIndex > 0;
  const canNext = activeIndex >= 0 && activeIndex < total - 1;

  return (
    <div
      className="sc-course-quiz__runtime-controls"
      contentEditable={false}
      data-testid="quiz-answer-review-controls"
    >
      {support}
      <div className="sc-course-quiz__runtime-nav">
        <CourseButton
          type="button"
          size="large"
          emphasis="outlined"
          className="sc-course-quiz__secondary-action"
          aria-label="Previous question"
          data-quiz-question-navigation=""
          disabled={!canPrev}
          onClick={() => onNavigate(activeIndex - 1)}
        >
          <CaretLeft size={12} weight="bold" aria-hidden />
          Previous
        </CourseButton>
        <CourseButton
          type="button"
          size="large"
          emphasis="outlined"
          className="sc-course-quiz__secondary-action"
          aria-label="Next question"
          data-quiz-question-navigation=""
          disabled={!canNext}
          onClick={() => onNavigate(activeIndex + 1)}
        >
          Next
          <CaretRight size={12} weight="bold" aria-hidden />
        </CourseButton>
      </div>
    </div>
  );
}

export function QuizTimer({ remainingSeconds }: { remainingSeconds: number }) {
  const locale = useUiLocale();
  const [announcedSeconds, setAnnouncedSeconds] = useState<number | null>(null);
  const previousRemainingSeconds = useRef(remainingSeconds);
  const lastAnnouncedThreshold = useRef(Infinity);
  const display = formatQuizCountdown(remainingSeconds, locale);
  const courseState = remainingSeconds <= 10 ? "error" : remainingSeconds <= 30 ? "warning" : null;

  useEffect(() => {
    const previous = previousRemainingSeconds.current;
    previousRemainingSeconds.current = remainingSeconds;
    if (remainingSeconds <= 0) return;

    const threshold = [10, 30].find(
      (value) => remainingSeconds === value || (previous > value && remainingSeconds < value),
    );
    if (threshold === undefined || threshold >= lastAnnouncedThreshold.current) return;
    lastAnnouncedThreshold.current = threshold;
    setAnnouncedSeconds(remainingSeconds);
  }, [remainingSeconds]);

  return (
    <>
      <span
        className="sc-course-quiz__timer"
        data-course-state={courseState ?? undefined}
        data-testid="quiz-timer"
        role="timer"
        aria-label={`Time remaining ${display}`}
      >
        <Hourglass size={12} weight="regular" aria-hidden />
        {display}
      </span>
      <span
        className="sc-course-quiz__timer-announcement sc-sr-only"
        data-testid="quiz-timer-announcement"
        aria-live="polite"
        aria-atomic="true"
      >
        {remainingSeconds > 0 && announcedSeconds !== null
          ? formatQuizTimeAnnouncement(announcedSeconds, locale)
          : ""}
      </span>
    </>
  );
}

export function QuizRequestFeedback({
  request,
  canReadAttempt,
}: {
  request: AssessmentRequestState | null;
  canReadAttempt: boolean;
}) {
  if (!request) return null;
  const feedback = quizRequestFeedback(request, canReadAttempt);
  return (
    <div
      className="sc-course-quiz__request-feedback"
      data-course-state={request.status === "error" ? "error" : "info"}
      data-quiz-request-operation={request.operation}
      data-quiz-focus={request.status === "error" ? "request-error" : undefined}
      tabIndex={request.status === "error" ? -1 : undefined}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      contentEditable={false}
    >
      {feedback}
    </div>
  );
}

export function QuizSubmissionStatusButton({ onCheck }: { onCheck: () => void }) {
  return (
    <CourseButton
      type="button"
      size="large"
      emphasis="strong"
      className="sc-course-quiz__primary-action"
      data-quiz-focus="recovery"
      onClick={onCheck}
    >
      Check submission status
    </CourseButton>
  );
}

export function QuizExpiryRetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <CourseButton
      type="button"
      size="large"
      emphasis="strong"
      className="sc-course-quiz__primary-action"
      data-quiz-focus="recovery"
      onClick={onRetry}
    >
      Retry ending timed attempt
    </CourseButton>
  );
}

export function QuizTimesUpOverlay() {
  return (
    <div
      className="sc-course-quiz__timesup"
      contentEditable={false}
      data-testid="quiz-times-up"
      data-quiz-focus="times-up"
      tabIndex={-1}
      data-course-state="warning"
      role="status"
      aria-live="assertive"
    >
      <span className="sc-course-quiz__timesup-mark" aria-hidden>
        <Timer size={20} weight="regular" />
      </span>
      <span className="sc-course-quiz__timesup-label">Time's up</span>
    </div>
  );
}

export function QuizExpired({
  score,
  resultsVisible,
}: {
  score: Score | null;
  resultsVisible: boolean;
}) {
  const locale = useUiLocale();
  return (
    <div
      className="sc-course-quiz__expired"
      contentEditable={false}
      data-testid="quiz-expired-summary"
      data-course-state="warning"
    >
      <span className="sc-course-quiz__expired-mark" aria-hidden>
        <Timer size={20} weight="regular" />
      </span>
      <h3 className="sc-course-quiz__expired-title" data-quiz-focus="summary" tabIndex={-1}>
        Time's up
      </h3>
      <p className="sc-course-quiz__expired-meta">Your attempt ended when the timer ran out.</p>
      {resultsVisible && score !== null ? (
        <>
          {"raw" in score ? (
            <span className="sc-course-quiz__expired-score">
              {formatQuizRatio(score.raw, score.max, locale)}
            </span>
          ) : null}
          <span className="sc-course-quiz__expired-percent">
            {formatQuizResultPercent(score.scaled, locale)}
          </span>
        </>
      ) : null}
    </div>
  );
}

export function QuizCompletion({
  score,
  resultsVisible,
}: {
  score: Score | null;
  resultsVisible: boolean;
}) {
  const locale = useUiLocale();
  return (
    <div
      className="sc-course-quiz__completion"
      contentEditable={false}
      data-testid="quiz-completion-summary"
      data-course-state="completed"
    >
      <span className="sc-course-quiz__completion-mark" aria-hidden>
        <CheckCircle size={20} weight="regular" />
      </span>
      <h3 className="sc-course-quiz__completion-title" data-quiz-focus="summary" tabIndex={-1}>
        Quiz complete
      </h3>
      {resultsVisible && score !== null ? (
        <>
          {"raw" in score ? (
            <span className="sc-course-quiz__completion-score">
              {formatQuizRatio(score.raw, score.max, locale)}
            </span>
          ) : null}
          <span className="sc-course-quiz__completion-meta">
            {formatQuizResultPercent(score.scaled, locale)}
          </span>
        </>
      ) : null}
    </div>
  );
}

function quizRequestFeedback(request: AssessmentRequestState, canReadAttempt: boolean): string {
  if (request.status === "error" && request.answerDeliveryUnconfirmed) {
    return canReadAttempt
      ? "Couldn’t confirm whether your timed answer was received."
      : "Couldn’t confirm whether your timed answer was received. Contact course support to check your attempt.";
  }
  const copy: Partial<
    Record<AssessmentRequestState["operation"], Record<AssessmentRequestState["status"], string>>
  > = {
    "quiz-start": {
      pending: "Starting quiz…",
      error: "Couldn’t start the quiz. Try again.",
    },
    "quiz-submit-question": {
      pending: "Submitting answer…",
      error: "Couldn’t submit this answer. Try again.",
    },
    "quiz-read-attempt": {
      pending: "Checking submission status…",
      error: "Couldn’t check submission status.",
    },
    "quiz-finish": {
      pending: "Submitting quiz…",
      error: "Couldn’t submit the quiz. Try again.",
    },
    "quiz-expire": {
      pending: "Ending timed attempt…",
      error: "Couldn’t finish the timed attempt.",
    },
    "quiz-reveal-answers": {
      pending: "Loading answer review…",
      error: "Couldn’t load answer review.",
    },
  };

  return (
    copy[request.operation]?.[request.status] ??
    (request.status === "pending" ? "Working…" : "Try again.")
  );
}

/**
 * Inline `<style>` tag injected into the quiz block to hide all
 * non-active question stages. Using `nth-child` + the unique
 * `data-quiz-view-id` keeps each quiz isolated (multiple quizzes on
 * the same page each get their own scoped rule). This is the one
 * place we accept inline CSS-via-React: the active index is dynamic
 * and there's no static class we could toggle on each child node.
 */
export function QuizActiveStageStyle({
  activeChildIndex,
  quizViewId,
}: {
  activeChildIndex: number;
  quizViewId: string;
}) {
  if (activeChildIndex < 0) return null;
  const activeNthChild = activeChildIndex + 1;
  return (
    <style contentEditable={false}>
      {`
        [data-quiz-view-id="${cssString(quizViewId)}"] [data-slot="quiz-content"] > [data-node-view-content-react] > * {
          display: none !important;
        }
        [data-quiz-view-id="${cssString(quizViewId)}"] [data-slot="quiz-content"] > [data-node-view-content-react] > :nth-child(${activeNthChild}) {
          display: grid !important;
          grid-template-rows: minmax(0, 1fr);
          min-height: 0;
        }
      `}
    </style>
  );
}

function cssString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
