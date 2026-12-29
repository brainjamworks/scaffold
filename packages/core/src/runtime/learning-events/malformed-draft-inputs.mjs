import {
  buildLearnerActivityInteractedLearningEventDraft,
  buildQuizSuccessLearningEventDraft,
} from "./catalogue";

export function buildMalformedLearnerActivityDraft(input) {
  buildLearnerActivityInteractedLearningEventDraft(input);
}

export function buildMalformedQuizSuccessDraft(input) {
  buildQuizSuccessLearningEventDraft(input);
}
