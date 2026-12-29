import { useLayoutEffect, useRef } from "react";

import { AttemptCounter } from "./AttemptCounter";
import {
  areActionKeysEqual,
  AssessmentSubmissionControl,
} from "@/ui/components/course/AssessmentSubmissionControl/AssessmentSubmissionControl";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";
import type { AssessmentRequestState } from "@/runtime/assessment/types";
import {
  assessmentResultStatusText,
  missingResponseDescriptionForInteraction,
  standaloneAssessmentRequestFeedbackText,
} from "./action-accessibility";
import type { ProblemScope } from "@/editor/assessment/shared/runtime/use-assessment-runtime";

import "./assessment-controls.css";

interface AssessmentControlsProps {
  /** Author mode (true) or runtime (false). */
  isEditable: boolean;
  /** Live scope. null in author or before registration. */
  problem: ProblemScope | null;
  /** Settings.maxAttempts — passed for the counter. null = unlimited. */
  maxAttempts: number | null;
}

/**
 * Submission-zone adapter for standalone assessment blocks. Renders
 * the Course submission control in the right state plus its adjacent AttemptCounter.
 *
 * Author: a disabled "Submit" so the layout matches what students see.
 * Runtime:
 *   - pre-submit -> Submit (enabled iff the block has a response, exhausted
 *     variant if max attempts hit)
 *   - submitted + can retry -> Try Again
 *   - submitted + correct -> noninteractive Correct status
 *   - submitted + exhausted -> noninteractive Submitted status
 * Returns `null` when the parent's feedbackMode is immediate (no
 * commit step in that mode).
 */
export function AssessmentControls({ isEditable, problem, maxAttempts }: AssessmentControlsProps) {
  if (isEditable) {
    return (
      <AuthoringAssessmentControls feedbackMode={problem?.state.feedbackMode ?? "on_submit"} />
    );
  }

  return <RuntimeAssessmentControls problem={problem} maxAttempts={maxAttempts} />;
}

interface AuthoringAssessmentControlsProps {
  /** Mirrors runtime's immediate-feedback visibility without exposing response state. */
  feedbackMode: "immediate" | "on_submit";
}

export function AuthoringAssessmentControls({ feedbackMode }: AuthoringAssessmentControlsProps) {
  if (feedbackMode === "immediate") return null;

  return <AssessmentSubmissionControl state="submit" disabled onAction={() => {}} />;
}

interface RuntimeAssessmentControlsProps {
  /** Live scope. null before registration. */
  problem: ProblemScope | null;
  /** Settings.maxAttempts — passed for the counter. null = unlimited. */
  maxAttempts: number | null;
}

function StandaloneRequestFeedback({
  request,
  retryCheck,
}: {
  request: AssessmentRequestState | null;
  retryCheck?: (() => void) | undefined;
}) {
  const message = standaloneAssessmentRequestFeedbackText(request);
  if (!request || !message) return null;
  const isError = request.status === "error";

  return (
    <div
      className="sc-course-assessment-request-feedback"
      data-course-state={isError ? "error" : "info"}
      data-assessment-request-status={request.status}
      data-assessment-request-operation={request.operation}
      contentEditable={false}
    >
      <p
        className="sc-course-assessment-request-feedback__message"
        role={isError ? "alert" : "status"}
        aria-live={isError ? undefined : "polite"}
        aria-atomic="true"
      >
        {message}
      </p>
      {isError && retryCheck ? (
        <CourseButton
          type="button"
          emphasis="outlined"
          onClick={retryCheck}
          className="sc-course-assessment-request-feedback__retry"
        >
          Try again
        </CourseButton>
      ) : null}
    </div>
  );
}

function invokeGuardedAction(
  tokenRef: { current: symbol | null },
  action: () => Promise<unknown> | void,
): Promise<void> | void {
  if (tokenRef.current !== null) return;
  const token = Symbol("assessment-control-action");
  tokenRef.current = token;
  const release = () => {
    if (tokenRef.current === token) {
      tokenRef.current = null;
    }
  };

  let outcome: Promise<unknown> | void;
  try {
    outcome = action();
  } catch (error) {
    release();
    throw error;
  }

  if (outcome && typeof outcome.then === "function") {
    return Promise.resolve(outcome).then(
      () => {
        release();
      },
      (error) => {
        release();
        throw error;
      },
    );
  }
  queueMicrotask(release);
}

export function RuntimeAssessmentControls({
  problem,
  maxAttempts,
}: RuntimeAssessmentControlsProps) {
  const feedbackMode = problem?.state.feedbackMode ?? "on_submit";
  const standaloneRequest = problem?.context === "quiz" ? null : (problem?.request ?? null);
  const hasResponse = problem?.hasResponse ?? false;
  const responseKey = problem?.responseRevision ?? problem?.state.response;
  const submitted = problem?.state.submitted ?? false;
  const isCheckPending =
    standaloneRequest?.status === "pending" && standaloneRequest.operation === "check";
  const isSubmitPending =
    standaloneRequest?.status === "pending" && standaloneRequest.operation === "submit";

  const submitInFlightTokenRef = useRef<symbol | null>(null);
  const checkInFlightTokenRef = useRef<symbol | null>(null);
  const previousResponseKeyRef = useRef(responseKey);
  const previousSubmitPendingRef = useRef(isSubmitPending);
  const previousCheckPendingRef = useRef(isCheckPending);

  useLayoutEffect(() => {
    const responseChanged = !areActionKeysEqual(previousResponseKeyRef.current, responseKey);
    const submitSettled = previousSubmitPendingRef.current && !isSubmitPending;
    const checkSettled = previousCheckPendingRef.current && !isCheckPending;

    previousResponseKeyRef.current = responseKey;
    previousSubmitPendingRef.current = isSubmitPending;
    previousCheckPendingRef.current = isCheckPending;

    if (responseChanged || submitSettled || submitted) {
      submitInFlightTokenRef.current = null;
    }
    if (responseChanged || checkSettled) {
      checkInFlightTokenRef.current = null;
    }
  }, [isCheckPending, isSubmitPending, responseKey, submitted]);

  const requestFeedback = (
    <StandaloneRequestFeedback
      request={standaloneRequest}
      retryCheck={
        feedbackMode === "immediate" &&
        standaloneRequest?.status === "error" &&
        standaloneRequest.operation === "check" &&
        hasResponse
          ? () => {
              if (isCheckPending || !problem) return;
              void invokeGuardedAction(checkInFlightTokenRef, () => problem.check());
            }
          : undefined
      }
    />
  );

  if (feedbackMode === "immediate") {
    return standaloneRequest && standaloneAssessmentRequestFeedbackText(standaloneRequest)
      ? requestFeedback
      : null;
  }

  const exhausted = problem?.exhausted ?? false;
  const canRetry = problem?.canRetry ?? false;
  const attempts = problem?.state.attemptNumber ?? 0;
  const isCorrect =
    problem?.officialResult?.isCorrect ?? problem?.feedbackResult?.isCorrect ?? false;
  const resultStatus = assessmentResultStatusText(
    problem?.officialResult?.isCorrect ?? problem?.feedbackResult?.isCorrect,
  );

  const counter = <AttemptCounter attempts={attempts} maxAttempts={maxAttempts} />;
  const status =
    resultStatus && canRetry ? (
      <span role="status" aria-live="polite" aria-atomic="true" className="sc-sr-only">
        {resultStatus}
      </span>
    ) : null;

  if (!submitted) {
    return (
      <>
        {exhausted ? (
          <AssessmentSubmissionControl state="submitted" />
        ) : (
          <AssessmentSubmissionControl
            state="submit"
            disabled={!hasResponse || isSubmitPending}
            disabledReason={
              !hasResponse
                ? missingResponseDescriptionForInteraction(problem?.state.interactionKind)
                : undefined
            }
            actionKey={responseKey}
            onAction={() => {
              if (isSubmitPending || !problem) return;
              return invokeGuardedAction(submitInFlightTokenRef, () => problem.submit());
            }}
          />
        )}
        {counter}
        {status}
        {requestFeedback}
      </>
    );
  }

  if (canRetry) {
    return (
      <>
        <AssessmentSubmissionControl state="retry" onAction={() => problem?.reset()} />
        {counter}
        {status}
        {requestFeedback}
      </>
    );
  }

  return (
    <>
      <AssessmentSubmissionControl state={isCorrect ? "correct" : "submitted"} />
      {counter}
      {status}
      {requestFeedback}
    </>
  );
}
