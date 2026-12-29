import type {
  AssessmentAnswerKey,
  AssessmentInteractionKind,
  AssessmentResult,
} from "@scaffold/contracts";
import type { AssessmentAnswerView, AssessmentRequestState } from "@/runtime/assessment/types";

import type { ProblemResponse } from "../model/assessment-response";
import type { AssessmentBlockSetupConfig } from "./use-assessment-block-setup";

export type ChoiceMode = "single" | "multiple";

export interface AnswerReveal {
  answers: AssessmentAnswerKey;
}

export interface ProblemState extends AssessmentBlockSetupConfig {
  kind: AssessmentInteractionKind;
  choiceMode: ChoiceMode | null;
  maxSelect: number | null;
  responseName: string;
  legend: string;
  placeholder: string;
  response: ProblemResponse;
  submitted: boolean;
  attemptNumber: number;
  hintsShown: number;
  checkResult: AssessmentResult | null;
  submissionResult: AssessmentResult | null;
  revealedAnswer: AnswerReveal | null;
}

export interface ProblemScope {
  state: ProblemState;
  context: "standalone" | "quiz";
  request: AssessmentRequestState | null;
  /**
   * Stable revision identity derived from durable `problem.response` when backed by the
   * assessment facade. Unchanged across non-response updates; advances on real response
   * writes including same-batch A -> B -> A edits.
   */
  responseRevision?: number | string | symbol;
  exhausted: boolean;
  /**
   * One interaction lock contract for both behavior and native control state.
   * Review keeps feedback actions reachable while response controls leave the tab order.
   */
  interactionLocked: boolean;
  canRetry: boolean;
  hasMoreHints: boolean;
  hasResponse: boolean;
  answerKeyVisible: boolean;
  answerView: AssessmentAnswerView;
  canRevealAnswer: boolean;
  feedbackResult: AssessmentResult | null;
  officialResult: AssessmentResult | null;
  check: () => Promise<AssessmentResult | null>;
  submit: () => Promise<AssessmentResult | null>;
  reset: () => void;
  revealHint: () => void;
  revealAnswer: () => Promise<AnswerReveal | null>;
  toggleAnswerView: () => Promise<boolean>;
}
