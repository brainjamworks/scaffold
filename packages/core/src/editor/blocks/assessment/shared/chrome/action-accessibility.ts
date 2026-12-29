import type { AssessmentInteractionKind } from "@scaffold/contracts";
import type { AssessmentRequestState } from "@/runtime/assessment/types";

export function missingResponseDescriptionForInteraction(
  interactionKind: AssessmentInteractionKind | null | undefined,
): string {
  switch (interactionKind) {
    case "single-select":
      return "Choose an answer before submitting.";
    case "multi-select":
      return "Choose at least one answer before submitting.";
    case "classify":
    case "fill-blanks":
    case "match":
    case "sequence":
    case "spatial-hotspot":
    case "spatial-placement":
    case null:
    case undefined:
      return "Complete the response before submitting.";
  }
}

export function attemptCounterAccessibilityLabel({
  attempts,
  maxAttempts,
}: {
  attempts: number;
  maxAttempts: number | null;
}): string {
  if (maxAttempts === null) return `Attempt ${attempts} used.`;
  if (attempts >= maxAttempts) return "Final attempt used.";
  return `${attempts} of ${maxAttempts} attempts used.`;
}

export function assessmentResultStatusText(isCorrect: boolean | null | undefined): string | null {
  if (isCorrect === true) return "Answer submitted. Correct.";
  if (isCorrect === false) return "Answer submitted. Incorrect.";
  return null;
}

const STANDALONE_ASSESSMENT_REQUEST_COPY = {
  submit: {
    pending: "Submitting answer…",
    error: "Couldn’t submit your answer. Your answer is kept—try submitting again.",
  },
  check: {
    pending: "Checking answer…",
    error: "Couldn’t check your answer. Your answer is kept—try again.",
  },
  "reveal-hint": {
    pending: "Loading hint…",
    error: "Couldn’t load the hint. Try again.",
  },
  "reveal-answer": {
    pending: "Loading correct answer…",
    error: "Couldn’t show the correct answer. Try again.",
  },
} as const;

export function standaloneAssessmentRequestFeedbackText(
  request: AssessmentRequestState | null | undefined,
): string | null {
  if (!request) return null;
  const { operation, status } = request;
  switch (operation) {
    case "submit":
    case "check":
    case "reveal-hint":
    case "reveal-answer":
      return STANDALONE_ASSESSMENT_REQUEST_COPY[operation][status];
    case "quiz-start":
    case "quiz-submit-question":
    case "quiz-read-attempt":
    case "quiz-finish":
    case "quiz-expire":
    case "quiz-reveal-answers":
      return null;
  }
}
