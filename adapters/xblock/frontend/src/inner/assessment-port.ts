import { AnswerRevealSchema, type AnswerReveal } from "@scaffold/contracts";
import {
  AssessmentProblemCommandOutcomeSchema,
  AssessmentQuizCommandOutcomeSchema,
  QuizQuestionNotDispatchedError,
  type AssessmentProblemCommandOutcome,
  type AssessmentQuizCommandOutcome,
  type AssessmentPort,
} from "@scaffold/core/ports";

import { unwrapXBlockHandlerResponse } from "./handler-response";
import {
  XBlockBridgeNotDispatchedError,
  XBlockBridgeRequestError,
  type XBlockInnerBridge,
} from "./xblock-inner-bridge";

export function createXBlockAssessmentPort(bridge: XBlockInnerBridge): AssessmentPort {
  return {
    type: "runtime",
    check: async (args): Promise<AssessmentProblemCommandOutcome> => {
      const response = await bridge.request("assessment.check", args);
      return AssessmentProblemCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
    },
    submit: async (args): Promise<AssessmentProblemCommandOutcome> => {
      const response = await bridge.request("assessment.submit", args);
      return AssessmentProblemCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
    },
    revealHint: async (args): Promise<AssessmentProblemCommandOutcome> => {
      const response = await bridge.request("assessment.revealHint", args);
      return AssessmentProblemCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
    },
    revealAnswer: async (args): Promise<AnswerReveal> => {
      const response = await bridge.request("assessment.revealAnswer", args);
      return AnswerRevealSchema.parse(unwrapXBlockHandlerResponse(response));
    },
    quiz: {
      readAttempt: async (args): Promise<AssessmentQuizCommandOutcome> => {
        const response = await bridge.request("assessment.quiz.readAttempt", args);
        return AssessmentQuizCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
      },
      startAttempt: async (args): Promise<AssessmentQuizCommandOutcome> => {
        const response = await bridge.request("assessment.quiz.startAttempt", args);
        return AssessmentQuizCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
      },
      submitQuestion: async (args): Promise<AssessmentQuizCommandOutcome> => {
        try {
          const response = await bridge.request("assessment.quiz.submitQuestion", args);
          return AssessmentQuizCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
        } catch (error) {
          if (
            error instanceof XBlockBridgeNotDispatchedError ||
            (error instanceof XBlockBridgeRequestError &&
              error.code === "grade_delivery_unconfirmed")
          ) {
            throw new QuizQuestionNotDispatchedError(error.message, { cause: error });
          }
          throw error;
        }
      },
      finishAttempt: async (args): Promise<AssessmentQuizCommandOutcome> => {
        const response = await bridge.request("assessment.quiz.finishAttempt", args);
        return AssessmentQuizCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
      },
      revealAnswers: async (args): Promise<AssessmentQuizCommandOutcome> => {
        const response = await bridge.request("assessment.quiz.revealAnswers", args);
        return AssessmentQuizCommandOutcomeSchema.parse(unwrapXBlockHandlerResponse(response));
      },
    },
  };
}
