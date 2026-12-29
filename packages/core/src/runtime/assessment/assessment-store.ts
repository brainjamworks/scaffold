import { createStore } from "zustand/vanilla";

import {
  AnswerRevealSchema,
  AssessmentResultSchema,
  AssessmentResponseValueSchema,
  QuizAssessmentSettingsSchema,
  QuizAttemptStateSchema,
  type AssessmentProblemSnapshot,
  type AssessmentResponseValue,
  type AssessmentResult,
  type QuizAttemptState,
  type QuizReviewDetail,
} from "@scaffold/contracts";
import {
  AssessmentProblemCommandOutcomeSchema,
  AssessmentQuizCommandOutcomeSchema,
  QuizQuestionNotDispatchedError,
  type QuizSubmitQuestionRequest,
} from "../../host/ports/assessment";
import type { LearningEventSessionAccessor } from "../learning-events/LearningEventRuntimeProvider";
import type {
  AssessmentDurableState,
  AssessmentGroupId,
  AssessmentProblemId,
  AssessmentQuizRegistration,
  AssessmentQuizRegistrationInput,
  AssessmentRegistration,
  AssessmentRegistrationIdentity,
  AssessmentRegistrationInput,
  AssessmentCommittedOperation,
  AssessmentCommittedOperationListener,
  AssessmentRequestOperation,
  AssessmentRequestFailure,
  AssessmentScopedId,
  AssessmentStore,
  AssessmentStoreApi,
  CreateAssessmentStoreOptions,
} from "./types";

function emptyProblem(): AssessmentProblemSnapshot {
  return {
    response: null,
    attemptNumber: 0,
    hintsShown: 0,
    checkResult: null,
    submitted: false,
    submissionResult: null,
  };
}

function requiredIdentityPart(name: string, value: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${name} must be a non-blank string`);
  }
  return encodeURIComponent(normalized);
}

export function scopeAssessmentProblemId(
  artifactId: string,
  authoredBlockId: string,
): AssessmentProblemId {
  return `artifact:${requiredIdentityPart("artifactId", artifactId)}/block:${requiredIdentityPart(
    "authoredBlockId",
    authoredBlockId,
  )}`;
}

export function scopeAssessmentGroupId(artifactId: string, groupId: string): AssessmentGroupId {
  return `artifact:${requiredIdentityPart("artifactId", artifactId)}/group:${requiredIdentityPart(
    "groupId",
    groupId,
  )}`;
}

function storedRegistration(
  artifactId: string,
  registration: AssessmentRegistrationInput,
): AssessmentRegistration {
  const { authoredBlockId, ...registrationConfig } = registration;
  const targetId = registration.targetId.trim();
  if (!targetId) {
    throw new Error("targetId must be a non-blank string");
  }

  return {
    ...registrationConfig,
    problemId: scopeAssessmentProblemId(artifactId, authoredBlockId),
    targetId,
  };
}

function assertRegistrationIdentity(
  current: AssessmentRegistration,
  next: Pick<AssessmentRegistrationIdentity, "targetId" | "interactionKind">,
): void {
  if (current.targetId !== next.targetId) {
    throw new Error(
      `Assessment registration targetId cannot change from ${current.targetId} to ${next.targetId}`,
    );
  }
  if (current.interactionKind !== next.interactionKind) {
    throw new Error(
      `Assessment registration interactionKind cannot change from ${current.interactionKind} to ${next.interactionKind}`,
    );
  }
}

function validatedHydratedResponseReady(
  problem: AssessmentProblemSnapshot | undefined,
  registration: AssessmentRegistration,
): boolean | undefined {
  if (!problem?.response) return undefined;
  if (problem.response.kind !== registration.interactionKind) {
    throw new Error(
      `Hydrated assessment response kind ${problem.response.kind} does not match registration interactionKind ${registration.interactionKind}`,
    );
  }

  const localResponse = registration.response.fromContractResponse(problem.response);
  const parsedLocalResponse = registration.response.schema.safeParse(localResponse);
  if (!parsedLocalResponse.success) {
    throw new Error(
      "Hydrated assessment response failed registered capability validation: decoded response failed the local response schema",
    );
  }
  return registration.response.hasResponse(parsedLocalResponse.data);
}

class AssessmentTransportFailure {
  constructor(readonly cause: unknown) {}
}

class InvalidAssessmentHostResponse extends Error {}

async function invokeAssessmentHost<Port, Request, Response>(
  port: Port,
  method: (this: Port, request: Request) => Promise<Response>,
  request: Request,
): Promise<Response> {
  try {
    return await method.call(port, request);
  } catch (cause) {
    throw new AssessmentTransportFailure(cause);
  }
}

function validatedHostResponse<T>(
  result: { success: true; data: T } | { success: false; error: Error },
): T {
  if (!result.success) throw new InvalidAssessmentHostResponse(result.error.message);
  return result.data;
}

function expectedHostFailure(
  error: unknown,
): AssessmentTransportFailure | InvalidAssessmentHostResponse {
  if (
    error instanceof AssessmentTransportFailure ||
    error instanceof InvalidAssessmentHostResponse
  ) {
    return error;
  }
  throw error;
}

function validatedProblemOutcome(
  value: unknown,
  registration: AssessmentRegistration,
): { problem: AssessmentProblemSnapshot } {
  const outcome = validatedHostResponse(AssessmentProblemCommandOutcomeSchema.safeParse(value));
  if (
    outcome.problem.response !== null &&
    outcome.problem.response.kind !== registration.interactionKind
  ) {
    throw new InvalidAssessmentHostResponse(
      `Assessment host response kind ${outcome.problem.response.kind} does not match registration interactionKind ${registration.interactionKind}`,
    );
  }
  if (outcome.problem.submitted && outcome.problem.attemptNumber <= 0) {
    throw new InvalidAssessmentHostResponse(
      "Submitted assessment host response attemptNumber must be positive",
    );
  }
  return outcome;
}

function storedQuizRegistration(
  artifactId: string,
  registration: AssessmentQuizRegistrationInput,
): AssessmentQuizRegistration {
  const targetIds = registration.targetIds.map((targetId) => targetId.trim());
  if (targetIds.length === 0 || targetIds.some((targetId) => !targetId)) {
    throw new Error("Quiz targetIds must contain non-blank strings");
  }
  if (new Set(targetIds).size !== targetIds.length) {
    throw new Error("Quiz targetIds must be unique");
  }
  return {
    groupId: scopeAssessmentGroupId(artifactId, registration.groupId),
    authoredGroupId: registration.groupId.trim(),
    targetIds,
    settings: QuizAssessmentSettingsSchema.parse(registration.settings),
  };
}

function effectiveProblemMaxAttempts(
  quizRegistrations: Readonly<Record<string, AssessmentQuizRegistration>>,
  registration: AssessmentRegistration,
): number | null {
  const quiz = Object.values(quizRegistrations).find((candidate) =>
    candidate.targetIds.includes(registration.targetId),
  );
  return quiz?.settings.attemptsPerQuestion ?? registration.config.settings.maxAttempts;
}

function validatedQuizAttempt(
  value: unknown,
  registration: AssessmentQuizRegistration,
  previousAttempt: QuizAttemptState | undefined,
  expectedAttemptId?: string,
): QuizAttemptState {
  const attempt = validatedHostResponse(QuizAttemptStateSchema.safeParse(value));
  if (attempt.groupId !== registration.groupId) {
    throw new InvalidAssessmentHostResponse(
      "Quiz host response groupId does not match the registered group",
    );
  }
  if (expectedAttemptId !== undefined && attempt.attemptId !== expectedAttemptId) {
    throw new InvalidAssessmentHostResponse(
      "Quiz host response attemptId does not match the current attempt",
    );
  }
  const registeredTargets = new Set(registration.targetIds);
  if (attempt.currentTargetId !== null && !registeredTargets.has(attempt.currentTargetId)) {
    throw new InvalidAssessmentHostResponse("Quiz host response currentTargetId is not registered");
  }
  for (const targetId of attempt.submittedTargetIds) {
    if (!registeredTargets.has(targetId)) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response contains an unregistered submitted target",
      );
    }
  }
  for (const targetId of Object.keys(attempt.resultsByTargetId)) {
    if (!registeredTargets.has(targetId)) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response contains an unregistered result target",
      );
    }
  }
  if (attempt.status !== "in_progress") {
    const passingScore = registration.settings.passingScore;
    if (passingScore === null) {
      if (attempt.successStatus !== null) {
        throw new InvalidAssessmentHostResponse(
          "Quiz host response successStatus requires passingScore",
        );
      }
    } else {
      const newlyTerminal =
        previousAttempt?.attemptId === attempt.attemptId &&
        previousAttempt.status === "in_progress";
      if (attempt.successStatus === null) {
        if (newlyTerminal) {
          throw new InvalidAssessmentHostResponse(
            "Quiz host response newly terminal successStatus is required",
          );
        }
      } else {
        const expectedSuccess = attempt.score.scaled >= passingScore ? "passed" : "failed";
        if (attempt.successStatus !== expectedSuccess) {
          throw new InvalidAssessmentHostResponse(
            "Quiz host response successStatus does not match passingScore",
          );
        }
      }
    }
  }
  return attempt;
}

function validatedQuizOutcome(
  value: unknown,
  registration: AssessmentQuizRegistration,
  state: AssessmentStore,
  expectedAttemptId?: string,
  registrations = state.registrations,
): {
  quizAttempt: QuizAttemptState;
  problems: Record<AssessmentProblemId, AssessmentProblemSnapshot>;
} {
  const outcome = validatedHostResponse(AssessmentQuizCommandOutcomeSchema.safeParse(value));
  const quizAttempt = validatedQuizAttempt(
    outcome.quizAttempt,
    registration,
    state.durable.quizzes[registration.groupId],
    expectedAttemptId,
  );
  const problems: Record<AssessmentProblemId, AssessmentProblemSnapshot> = {};
  for (const [targetId, problem] of Object.entries(outcome.problemsByTargetId)) {
    if (!registration.targetIds.includes(targetId)) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response contains an unregistered problem target",
      );
    }
    const problemRegistrations = Object.values(registrations).filter(
      (candidate) => candidate.targetId === targetId,
    );
    if (problemRegistrations.length !== 1) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response problem target does not have one registration",
      );
    }
    const problemRegistration = problemRegistrations[0];
    if (!problemRegistration) {
      throw new Error("Quiz host response problem target does not have one registration");
    }
    if (
      registrations !== state.registrations &&
      Object.values(state.registrations).some(
        (live) =>
          (live.targetId === targetId || live.problemId === problemRegistration.problemId) &&
          (live.problemId !== problemRegistration.problemId ||
            live.targetId !== targetId ||
            live.interactionKind !== problemRegistration.interactionKind),
      )
    ) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response problem conflicts with a remounted registration",
      );
    }
    if (
      problem.response !== null &&
      problem.response.kind !== problemRegistration.interactionKind
    ) {
      throw new InvalidAssessmentHostResponse(
        "Quiz host response problem kind does not match its registration",
      );
    }
    problems[problemRegistration.problemId] = problem;
  }
  return { quizAttempt, problems };
}

function quizResponseMatches(
  actual: AssessmentResponseValue | null,
  expected: AssessmentResponseValue | null,
): boolean {
  const orderedJson = (response: AssessmentResponseValue | null) =>
    JSON.stringify(response, (_key, value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
        : value,
    );
  return orderedJson(actual) === orderedJson(expected);
}

export function redactQuizResult(
  result: AssessmentResult,
  reviewDetail: QuizReviewDetail,
  answerReviewAuthorized: boolean,
): AssessmentResult | null {
  const parsed = AssessmentResultSchema.parse(result);
  if (!answerReviewAuthorized || reviewDetail === "none") return null;
  if (reviewDetail === "full_review") return parsed;

  return AssessmentResultSchema.parse({
    isCorrect: parsed.isCorrect,
    score: parsed.score,
    feedback: null,
    items: {},
  });
}

export function createAssessmentStore({
  artifactId,
  assessmentPort,
  getLearningEventSession,
}: CreateAssessmentStoreOptions): AssessmentStoreApi {
  const normalizedArtifactId = artifactId.trim();
  if (!normalizedArtifactId) {
    throw new Error("artifactId must be a non-blank string");
  }

  const committedOperationListeners = new Set<AssessmentCommittedOperationListener>();
  const publishCommittedOperation = (commit: AssessmentCommittedOperation): void => {
    let firstDefect: unknown;
    for (const listener of [...committedOperationListeners]) {
      try {
        listener(commit);
      } catch (error) {
        firstDefect ??= error;
      }
    }
    if (firstDefect !== undefined) throw firstDefect;
  };

  const readLearningEventSession: LearningEventSessionAccessor = () => {
    try {
      return getLearningEventSession?.() ?? null;
    } catch (error) {
      console.error("Could not access the Learning Event session for assessment.", error);
      return null;
    }
  };

  const store = createStore<AssessmentStore>((set, get, api) => {
    let requestSequence = 0;

    const recordStandaloneAnswer = (
      registration: AssessmentRegistration,
      problem: AssessmentProblemSnapshot,
    ): void => {
      if (!problem.submitted) return;
      try {
        const session = readLearningEventSession();
        if (!session) return;
        session.record({
          type: "assessment.answered",
          targetId: registration.targetId,
          definition: registration.config.learningEventDefinition,
          response: problem.response,
          result: {
            isCorrect: problem.submissionResult.isCorrect,
            score: problem.submissionResult.score,
          },
          attemptNumber: problem.attemptNumber,
        });
      } catch {
        // Learning-record delivery is observational and cannot change assessment authority.
      }
    };

    const recordPersistedHint = (
      registration: AssessmentRegistration,
      previousProblem: AssessmentProblemSnapshot,
      problem: AssessmentProblemSnapshot,
    ): void => {
      if (problem.hintsShown <= previousProblem.hintsShown) return;
      try {
        const session = readLearningEventSession();
        if (!session) return;
        session.record({
          type: "assessment.hint-interacted",
          targetId: registration.targetId,
          definition: registration.config.learningEventDefinition,
          hintNumber: problem.hintsShown,
        });
      } catch {
        // Learning-record delivery is observational and cannot change assessment authority.
      }
    };

    const recordQuizOutcome = (
      operation: AssessmentRequestOperation,
      registration: AssessmentQuizRegistration,
      previousDurable: AssessmentDurableState,
      currentDurable: AssessmentDurableState,
      attempt: QuizAttemptState,
      registrations: AssessmentStore["registrations"],
    ): void => {
      const previousAttempt = previousDurable.quizzes[registration.groupId];
      if (operation === "quiz-start") {
        if (attempt.status !== "in_progress" || previousAttempt?.attemptId === attempt.attemptId) {
          return;
        }
        try {
          const session = readLearningEventSession();
          if (!session) return;
          session.record({
            type: "quiz.attempted",
            quizId: registration.authoredGroupId,
            attemptId: attempt.attemptId,
          });
        } catch {
          // Learning-record failure cannot change an authoritative Quiz start.
        }
        return;
      }

      if (
        operation !== "quiz-submit-question" &&
        operation !== "quiz-read-attempt" &&
        operation !== "quiz-finish" &&
        operation !== "quiz-expire"
      ) {
        return;
      }

      const newlyTerminal =
        previousAttempt?.attemptId === attempt.attemptId &&
        previousAttempt.status === "in_progress" &&
        (attempt.status === "completed" || attempt.status === "expired");
      const answers = registration.targetIds.flatMap((targetId) => {
        const problemRegistrations = Object.values(registrations).filter(
          (candidate) => candidate.targetId === targetId,
        );
        if (problemRegistrations.length !== 1) return [];
        const problemRegistration = problemRegistrations[0];
        if (!problemRegistration) return [];
        const previousProblem = previousDurable.problems[problemRegistration.problemId];
        const problem = currentDurable.problems[problemRegistration.problemId];
        if (
          !problem?.submitted ||
          problem.attemptNumber <= 0 ||
          problem.attemptNumber <= (previousProblem?.attemptNumber ?? 0)
        ) {
          return [];
        }
        return [{ problemRegistration, problem }];
      });
      if (answers.length === 0 && !newlyTerminal) return;

      const session = readLearningEventSession();
      if (!session) return;

      for (const { problemRegistration, problem } of answers) {
        try {
          session.record({
            type: "assessment.answered",
            targetId: problemRegistration.targetId,
            definition: problemRegistration.config.learningEventDefinition,
            response: problem.response,
            result: {
              isCorrect: problem.submissionResult.isCorrect,
              score: problem.submissionResult.score,
            },
            attemptNumber: problem.attemptNumber,
            quiz: {
              quizId: registration.authoredGroupId,
              attemptId: attempt.attemptId,
            },
          });
        } catch {
          // One learning-record failure cannot change authority or suppress later answers.
        }
      }

      if (!newlyTerminal) return;
      try {
        session.record({
          type: "quiz.completed",
          quizId: registration.authoredGroupId,
          attemptId: attempt.attemptId,
          startedAt: attempt.startedAt,
          finishedAt: attempt.finishedAt,
        });
      } catch {
        // Learning-record failure cannot change an authoritative terminal Quiz.
      }

      if (attempt.successStatus === null) return;
      try {
        session.record({
          type: attempt.successStatus === "passed" ? "quiz.passed" : "quiz.failed",
          quizId: registration.authoredGroupId,
          attemptId: attempt.attemptId,
          score: attempt.score,
        });
      } catch {
        // Success recording is observational and independent of completion delivery.
      }
    };

    // Canonical replies can redact the grade while retaining the submitted response.
    type ConfirmedAnswer = Pick<AssessmentProblemSnapshot, "attemptNumber" | "response">;
    const confirmedQuizAnswers = new Map<
      AssessmentGroupId,
      { attemptId: string; answers: Map<string, ConfirmedAnswer> }
    >();
    const quizConfirmations = (groupId: AssessmentGroupId, attempt: QuizAttemptState) => {
      const evidence = confirmedQuizAnswers.get(groupId);
      return evidence?.attemptId === attempt.attemptId ? evidence.answers : undefined;
    };
    const confirmQuizAnswer = (
      groupId: AssessmentGroupId,
      request: QuizSubmitQuestionRequest,
      problem: AssessmentProblemSnapshot,
    ) => {
      const { attemptId, targetId } = request;
      const evidence = confirmedQuizAnswers.get(groupId);
      const answers =
        evidence?.attemptId === attemptId ? evidence.answers : new Map<string, ConfirmedAnswer>();
      answers.set(targetId, { attemptNumber: problem.attemptNumber, response: problem.response });
      confirmedQuizAnswers.set(groupId, { attemptId, answers });
    };
    interface QuizCommandContext {
      attempt: QuizAttemptState;
      registration: AssessmentQuizRegistration;
      problemRegistrations: AssessmentStore["registrations"];
    }
    interface QuizAnswerRecovery extends QuizCommandContext {
      lockedAnswer: QuizSubmitQuestionRequest;
      unmountedDrafts: Map<AssessmentProblemId, AssessmentProblemSnapshot>;
    }
    const uncertainQuizAnswers = new Map<AssessmentGroupId, QuizAnswerRecovery>();
    const quizExpiry = new Map<
      AssessmentGroupId,
      QuizCommandContext & {
        responses: Record<string, AssessmentResponseValue>;
        lockedAnswer: QuizSubmitQuestionRequest | null;
        answerDelivery: "not_dispatched" | "confirmed" | "unconfirmed";
      }
    >();
    const isEndingQuiz = (groupId: AssessmentGroupId): boolean => {
      const { durable, quizRegistrations, requests } = get();
      const attempt = durable.quizzes[groupId];
      const request = requests[groupId];
      if (!attempt) return false;
      return (
        quizExpiry.get(groupId)?.attempt.attemptId === attempt.attemptId ||
        uncertainQuizAnswers.get(groupId)?.attempt.attemptId === attempt.attemptId ||
        (quizRegistrations[groupId]?.settings.timer.enabled === true &&
          request?.operation === "quiz-submit-question" &&
          request.status === "pending" &&
          request.attemptId === attempt.attemptId) ||
        (attempt.status === "in_progress" &&
          quizRegistrations[groupId]?.settings.timer.enabled === true &&
          attempt.expiresAt !== null &&
          Date.parse(attempt.expiresAt) <= Date.now())
      );
    };

    const beginRequest = (
      ownerId: AssessmentScopedId,
      operation: AssessmentRequestOperation,
      attemptId?: string,
    ): string => {
      const requestId = `${operation}:${++requestSequence}`;
      set((state) => ({
        requests: {
          ...state.requests,
          [ownerId]: {
            ownerId,
            requestId,
            operation,
            status: "pending",
            error: null,
            ...(attemptId === undefined ? {} : { attemptId }),
          },
        },
      }));
      return requestId;
    };

    const failCurrentRequest = (
      ownerId: AssessmentScopedId,
      requestId: string,
      error: string | AssessmentTransportFailure | InvalidAssessmentHostResponse,
      answerDeliveryUnconfirmed = false,
      localFailureKind: "unavailable" | "superseded-response" = "unavailable",
    ) => {
      if (get().requests[ownerId]?.requestId !== requestId) return;
      const failure: AssessmentRequestFailure =
        typeof error === "string"
          ? { kind: localFailureKind }
          : error instanceof AssessmentTransportFailure
            ? { kind: "transport", cause: error.cause }
            : { kind: "invalid-response" };
      const detail = error instanceof AssessmentTransportFailure ? error.cause : error;
      const message =
        detail instanceof Error
          ? detail.message
          : typeof detail === "string"
            ? detail
            : "Assessment request failed";
      set((state) => {
        const current = state.requests[ownerId];
        if (!current || current.requestId !== requestId) return state;
        return {
          requests: {
            ...state.requests,
            [ownerId]: {
              ...current,
              status: "error",
              error: message,
              failure,
              ...(answerDeliveryUnconfirmed ? { answerDeliveryUnconfirmed: true } : {}),
            },
          },
        };
      });
    };

    const quizProblemRegistrations = (registration: AssessmentQuizRegistration) =>
      Object.fromEntries(
        Object.entries(get().registrations).filter(([, candidate]) =>
          registration.targetIds.includes(candidate.targetId),
        ),
      );

    const quizResponses = (
      registration: AssessmentQuizRegistration,
      recovery?: QuizAnswerRecovery,
    ): Record<string, AssessmentResponseValue> => {
      const state = get();
      const responses: Record<string, AssessmentResponseValue> = {};
      for (const targetId of registration.targetIds) {
        const problemRegistration = Object.values(state.registrations).find(
          (candidate) => candidate.targetId === targetId,
        );
        if (problemRegistration) {
          const { problemId } = problemRegistration;
          const response = state.durable.problems[problemId]?.response;
          if (response && state.transient.responseReady[problemId]) responses[targetId] = response;
          continue;
        }
        const unmounted = Object.values(recovery?.problemRegistrations ?? {}).find(
          (candidate) => candidate.targetId === targetId,
        );
        if (!unmounted || !recovery) continue;
        const draft = recovery.unmountedDrafts.get(unmounted.problemId);
        if (draft?.response && state.durable.problems[unmounted.problemId] === draft) {
          responses[targetId] = draft.response;
        }
      }
      return responses;
    };

    const commitQuizOutcome = (
      registration: AssessmentQuizRegistration,
      requestId: string,
      outcome: {
        quizAttempt: QuizAttemptState;
        problems: Record<AssessmentProblemId, AssessmentProblemSnapshot>;
      },
      clearRequest: boolean,
      lifecycleBaseline?: QuizAttemptState | null,
      problemRegistrations = get().registrations,
    ): boolean => {
      const groupId = registration.groupId;
      const previousDurable = get().durable;
      const operation = get().requests[groupId]?.operation;
      let committed = false;
      set((state) => {
        if (state.requests[groupId]?.requestId !== requestId) return state;
        committed = true;
        if (
          operation === "quiz-start" ||
          (clearRequest && outcome.quizAttempt.status !== "in_progress")
        ) {
          confirmedQuizAnswers.delete(groupId);
        }
        const problems = { ...state.durable.problems, ...outcome.problems };
        if (
          registration.settings.reviewTiming === "after_each_answer" &&
          (operation === "quiz-read-attempt" || operation === "quiz-expire")
        ) {
          for (const { problemId, targetId } of Object.values(problemRegistrations)) {
            const current = state.durable.problems[problemId];
            const incoming = outcome.problems[problemId];
            if (
              incoming?.response === null &&
              !incoming.submitted &&
              incoming.checkResult === null &&
              incoming.submissionResult === null &&
              current?.response &&
              !current.submitted &&
              current.checkResult === null &&
              current.submissionResult === null &&
              current.attemptNumber === incoming.attemptNumber &&
              !outcome.quizAttempt.submittedTargetIds.includes(targetId)
            ) {
              problems[problemId] = { ...incoming, response: current.response };
            }
          }
        }
        const durable = {
          problems,
          quizzes: { ...state.durable.quizzes, [groupId]: outcome.quizAttempt },
        };
        const answerViews =
          operation === "quiz-start"
            ? Object.fromEntries(
                Object.entries(state.transient.answerViews).filter(
                  ([problemId]) => !Object.hasOwn(outcome.problems, problemId),
                ),
              )
            : state.transient.answerViews;
        const transient =
          operation === "quiz-start" ? { ...state.transient, answerViews } : state.transient;
        if (!clearRequest) return { durable, transient };
        const requests = { ...state.requests };
        delete requests[groupId];
        return { durable, requests, transient };
      });
      if (committed && operation) {
        recordQuizOutcome(
          operation,
          registration,
          previousDurable,
          get().durable,
          outcome.quizAttempt,
          problemRegistrations,
        );
        const previousAttempt =
          lifecycleBaseline === undefined
            ? previousDurable.quizzes[groupId]
            : (lifecycleBaseline ?? undefined);
        const currentAttempt = outcome.quizAttempt;
        const lifecycleCommit: AssessmentCommittedOperation | null =
          operation === "quiz-start" &&
          currentAttempt.status === "in_progress" &&
          previousAttempt?.attemptId !== currentAttempt.attemptId
            ? { operation: "quiz-started", groupId }
            : previousAttempt?.attemptId === currentAttempt.attemptId &&
                previousAttempt.status === "in_progress" &&
                (currentAttempt.status === "completed" || currentAttempt.status === "expired")
              ? { operation: "quiz-finished", groupId }
              : null;
        if (lifecycleCommit) {
          publishCommittedOperation(Object.freeze(lifecycleCommit));
        }
      }
      return committed;
    };

    api.subscribe((state, previous) => {
      if (state.durable.quizzes === previous.durable.quizzes) return;
      for (const [groupId, evidence] of confirmedQuizAnswers) {
        if (state.durable.quizzes[groupId]?.attemptId !== evidence.attemptId) {
          confirmedQuizAnswers.delete(groupId);
        }
      }
    });

    return {
      artifactId: normalizedArtifactId,
      durable: { problems: {}, quizzes: {} },
      targetBindings: {},
      registrations: {},
      quizRegistrations: {},
      requests: {},
      transient: { responseReady: {}, revealedAnswers: {}, answerViews: {} },
      register: (registration) => {
        const next = storedRegistration(normalizedArtifactId, registration);
        const current = get().registrations[next.problemId];
        if (current) assertRegistrationIdentity(current, next);

        const canonicalProblemId = scopeAssessmentProblemId(normalizedArtifactId, next.targetId);
        const runtimeProblem = get().durable.problems[next.problemId];
        const canonicalProblem = get().durable.problems[canonicalProblemId];
        if (
          canonicalProblemId !== next.problemId &&
          runtimeProblem !== undefined &&
          canonicalProblem !== undefined
        ) {
          throw new Error(
            `Assessment registration cannot bind targetId ${next.targetId}; both canonical and runtime durable records exist`,
          );
        }
        const hydratedProblem = runtimeProblem ?? canonicalProblem;
        const responseReady = validatedHydratedResponseReady(hydratedProblem, next);

        set((state) => ({
          durable:
            canonicalProblemId === next.problemId || canonicalProblem === undefined
              ? state.durable
              : {
                  ...state.durable,
                  problems: {
                    ...Object.fromEntries(
                      Object.entries(state.durable.problems).filter(
                        ([problemId]) => problemId !== canonicalProblemId,
                      ),
                    ),
                    [next.problemId]: canonicalProblem,
                  },
                },
          registrations: { ...state.registrations, [next.problemId]: next },
          targetBindings: {
            ...state.targetBindings,
            [next.problemId]: next.targetId,
          },
          transient: {
            ...state.transient,
            responseReady: {
              ...Object.fromEntries(
                Object.entries(state.transient.responseReady).filter(
                  ([problemId]) => problemId !== canonicalProblemId,
                ),
              ),
              ...(responseReady === undefined ? {} : { [next.problemId]: responseReady }),
            },
          },
        }));
        return true;
      },
      update: (registration) => {
        const next = storedRegistration(normalizedArtifactId, registration);
        const current = get().registrations[next.problemId];
        if (!current) return false;
        assertRegistrationIdentity(current, next);
        const responseReady = validatedHydratedResponseReady(
          get().durable.problems[next.problemId],
          next,
        );
        set((state) => {
          const nextResponseReady = { ...state.transient.responseReady };
          if (responseReady === undefined) delete nextResponseReady[next.problemId];
          else nextResponseReady[next.problemId] = responseReady;
          return {
            registrations: { ...state.registrations, [next.problemId]: next },
            transient: {
              ...state.transient,
              responseReady: nextResponseReady,
            },
          };
        });
        return true;
      },
      unregister: (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const current = get().registrations[problemId];
        if (!current) return false;
        assertRegistrationIdentity(current, {
          ...identity,
          targetId: identity.targetId.trim(),
        });
        const { durable, transient } = get();
        for (const [groupId, recovery] of uncertainQuizAnswers) {
          if (
            recovery.registration.settings.reviewTiming !== "after_each_answer" ||
            durable.quizzes[groupId]?.attemptId !== recovery.attempt.attemptId ||
            !recovery.problemRegistrations[problemId]
          ) {
            continue;
          }
          // Unregistering clears readiness. Keep it only for this exact durable snapshot.
          const draft = durable.problems[problemId];
          if (draft?.response && transient.responseReady[problemId]) {
            recovery.unmountedDrafts.set(problemId, draft);
          } else {
            recovery.unmountedDrafts.delete(problemId);
          }
        }
        set((state) => {
          const registrations = { ...state.registrations };
          delete registrations[problemId];
          const requests = { ...state.requests };
          delete requests[problemId];
          const responseReady = { ...state.transient.responseReady };
          delete responseReady[problemId];
          const revealedAnswers = { ...state.transient.revealedAnswers };
          delete revealedAnswers[problemId];
          const answerViews = { ...state.transient.answerViews };
          delete answerViews[problemId];
          return {
            registrations,
            requests,
            transient: { responseReady, revealedAnswers, answerViews },
          };
        });
        return true;
      },
      registerQuiz: (registration) => {
        const next = storedQuizRegistration(normalizedArtifactId, registration);
        set((state) => ({
          quizRegistrations: { ...state.quizRegistrations, [next.groupId]: next },
        }));
        return true;
      },
      updateQuiz: (registration) => {
        const next = storedQuizRegistration(normalizedArtifactId, registration);
        if (!get().quizRegistrations[next.groupId]) return false;
        set((state) => ({
          quizRegistrations: { ...state.quizRegistrations, [next.groupId]: next },
        }));
        return true;
      },
      unregisterQuiz: (identity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        if (!get().quizRegistrations[groupId]) return false;
        set((state) => {
          const quizRegistrations = { ...state.quizRegistrations };
          delete quizRegistrations[groupId];
          const requests = { ...state.requests };
          // Expiry belongs to the attempt and can outlive the question view.
          const operation = requests[groupId]?.operation;
          if (
            operation !== "quiz-expire" &&
            operation !== "quiz-read-attempt" &&
            !(
              operation === "quiz-submit-question" &&
              state.quizRegistrations[groupId]?.settings.timer.enabled
            )
          ) {
            delete requests[groupId];
          }
          return { quizRegistrations, requests };
        });
        return true;
      },
      setLocalResponse: (identity, localResponse) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return false;
        const endingQuiz = Object.values(get().quizRegistrations).some(
          (quiz) =>
            quiz.targetIds.includes(registration.targetId) &&
            (isEndingQuiz(quiz.groupId) ||
              get().durable.quizzes[quiz.groupId]?.status === "expired"),
        );
        if (endingQuiz) return false;
        const normalizedIdentity = { ...identity, targetId: identity.targetId.trim() };
        try {
          assertRegistrationIdentity(registration, normalizedIdentity);
        } catch {
          return false;
        }

        const parsedLocalResponse = registration.response.schema.safeParse(localResponse);
        if (!parsedLocalResponse.success) return false;

        const parsedContractResponse = AssessmentResponseValueSchema.safeParse(
          registration.response.toContractResponse(parsedLocalResponse.data),
        );
        if (
          !parsedContractResponse.success ||
          parsedContractResponse.data.kind !== registration.interactionKind
        ) {
          return false;
        }

        const current = get().durable.problems[problemId] ?? emptyProblem();
        const maxAttempts = effectiveProblemMaxAttempts(get().quizRegistrations, registration);
        const exhausted = maxAttempts !== null && current.attemptNumber >= maxAttempts;
        if (current.submitted || exhausted) return false;

        set((state) => {
          const requests = { ...state.requests };
          delete requests[problemId];
          const revealedAnswers = { ...state.transient.revealedAnswers };
          delete revealedAnswers[problemId];
          const answerViews = { ...state.transient.answerViews };
          delete answerViews[problemId];
          return {
            durable: {
              ...state.durable,
              problems: {
                ...state.durable.problems,
                [problemId]: {
                  ...current,
                  response: parsedContractResponse.data,
                  checkResult: null,
                  submissionResult: null,
                },
              },
            },
            requests,
            transient: {
              ...state.transient,
              responseReady: {
                ...state.transient.responseReady,
                [problemId]: registration.response.hasResponse(parsedLocalResponse.data),
              },
              revealedAnswers,
              answerViews,
            },
          };
        });
        return true;
      },
      check: async (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return null;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return null;
        }

        const problem = get().durable.problems[problemId];
        if (!problem?.response || !get().transient.responseReady[problemId]) return null;
        const consumesAttempt = registration.config.settings.feedbackMode === "immediate";
        const maxAttempts = registration.config.settings.maxAttempts;
        if (consumesAttempt && maxAttempts !== null && problem.attemptNumber >= maxAttempts) {
          return null;
        }

        const requestId = beginRequest(problemId, "check");
        if (!assessmentPort?.check) {
          failCurrentRequest(problemId, requestId, "Assessment check is unavailable");
          return null;
        }

        let committed = false;
        try {
          const response = await invokeAssessmentHost(assessmentPort, assessmentPort.check, {
            problemId,
            targetId: registration.targetId,
            interactionKind: registration.interactionKind,
            response: problem.response,
            expectedAttemptNumber: problem.attemptNumber,
          });
          if (get().requests[problemId]?.requestId !== requestId) return null;
          const outcome = validatedProblemOutcome(response, registration);
          set((state) => {
            if (state.requests[problemId]?.requestId !== requestId) return state;
            committed = true;
            const requests = { ...state.requests };
            delete requests[problemId];
            return {
              durable: {
                ...state.durable,
                problems: {
                  ...state.durable.problems,
                  [problemId]: outcome.problem,
                },
              },
              requests,
            };
          });
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(problemId, requestId, failure);
          return null;
        }
        if (!committed) return null;
        const committedProblem = get().durable.problems[problemId];
        if (!committedProblem) {
          throw new Error("Committed assessment check is missing its authoritative problem.");
        }
        if (committedProblem.checkResult) {
          publishCommittedOperation(Object.freeze({ operation: "check", problemId }));
        }
        return committedProblem.checkResult;
      },
      submit: async (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return null;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return null;
        }

        const problem = get().durable.problems[problemId];
        if (!problem?.response || !get().transient.responseReady[problemId] || problem.submitted) {
          return null;
        }
        const maxAttempts = registration.config.settings.maxAttempts;
        if (maxAttempts !== null && problem.attemptNumber >= maxAttempts) return null;

        const requestId = beginRequest(problemId, "submit");
        if (!assessmentPort) {
          failCurrentRequest(problemId, requestId, "Assessment submission is unavailable");
          return null;
        }

        let committedProblem: AssessmentProblemSnapshot | null = null;
        try {
          const response = await invokeAssessmentHost(assessmentPort, assessmentPort.submit, {
            problemId,
            targetId: registration.targetId,
            interactionKind: registration.interactionKind,
            response: problem.response,
            expectedAttemptNumber: problem.attemptNumber,
          });
          if (get().requests[problemId]?.requestId !== requestId) return null;
          const outcome = validatedProblemOutcome(response, registration);
          let committed = false;
          set((state) => {
            if (state.requests[problemId]?.requestId !== requestId) return state;
            committed = true;
            const requests = { ...state.requests };
            delete requests[problemId];
            return {
              durable: {
                ...state.durable,
                problems: {
                  ...state.durable.problems,
                  [problemId]: outcome.problem,
                },
              },
              requests,
            };
          });
          if (!committed) return null;
          committedProblem = outcome.problem;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(problemId, requestId, failure);
          return null;
        }
        recordStandaloneAnswer(registration, committedProblem);
        if (committedProblem.submitted && committedProblem.submissionResult) {
          publishCommittedOperation(Object.freeze({ operation: "submit", problemId }));
        }
        return committedProblem.submissionResult;
      },
      reset: (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return false;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return false;
        }
        const problem = get().durable.problems[problemId];
        if (!problem) return false;
        const maxAttempts = registration.config.settings.maxAttempts;
        if (maxAttempts !== null && problem.attemptNumber >= maxAttempts) return false;

        set((state) => {
          const requests = { ...state.requests };
          delete requests[problemId];
          const responseReady = { ...state.transient.responseReady };
          delete responseReady[problemId];
          const revealedAnswers = { ...state.transient.revealedAnswers };
          delete revealedAnswers[problemId];
          const answerViews = { ...state.transient.answerViews };
          delete answerViews[problemId];
          return {
            durable: {
              ...state.durable,
              problems: {
                ...state.durable.problems,
                [problemId]: {
                  ...problem,
                  response: null,
                  hintsShown: 0,
                  checkResult: null,
                  submitted: false,
                  submissionResult: null,
                },
              },
            },
            requests,
            transient: { responseReady, revealedAnswers, answerViews },
          };
        });
        return true;
      },
      revealHint: async (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return false;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return false;
        }
        if (!registration.config.experience.hints) return false;
        const problem = get().durable.problems[problemId] ?? emptyProblem();
        if (problem.hintsShown >= registration.config.hintsTotal) return false;

        if (!assessmentPort?.revealHint) {
          set((state) => ({
            durable: {
              ...state.durable,
              problems: {
                ...state.durable.problems,
                [problemId]: { ...problem, hintsShown: problem.hintsShown + 1 },
              },
            },
          }));
          return true;
        }

        const activeRequest = get().requests[problemId];
        if (activeRequest?.status === "pending" && activeRequest.operation === "reveal-hint") {
          return false;
        }

        const requestId = beginRequest(problemId, "reveal-hint");
        try {
          const response = await invokeAssessmentHost(assessmentPort, assessmentPort.revealHint, {
            problemId,
            targetId: registration.targetId,
            interactionKind: registration.interactionKind,
            hintsShown: problem.hintsShown + 1,
          });
          if (get().requests[problemId]?.requestId !== requestId) return false;
          const outcome = validatedProblemOutcome(response, registration);
          let committed = false;
          set((state) => {
            if (state.requests[problemId]?.requestId !== requestId) return state;
            committed = true;
            const requests = { ...state.requests };
            delete requests[problemId];
            return {
              durable: {
                ...state.durable,
                problems: {
                  ...state.durable.problems,
                  [problemId]: outcome.problem,
                },
              },
              requests,
            };
          });
          if (!committed) return false;
          recordPersistedHint(registration, problem, outcome.problem);
          return true;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(problemId, requestId, failure);
          return false;
        }
      },
      revealAnswer: async (identity) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return null;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return null;
        }
        if (
          !registration.config.experience.showAnswer ||
          !registration.config.settings.showAnswer
        ) {
          return null;
        }
        const problem = get().durable.problems[problemId];
        if (!problem?.response) return null;

        const requestId = beginRequest(problemId, "reveal-answer");
        if (!assessmentPort?.revealAnswer) {
          failCurrentRequest(problemId, requestId, "Assessment answer reveal is unavailable");
          return null;
        }
        try {
          const response = await invokeAssessmentHost(assessmentPort, assessmentPort.revealAnswer, {
            problemId,
            targetId: registration.targetId,
            interactionKind: registration.interactionKind,
            response: problem.response,
          });
          if (get().requests[problemId]?.requestId !== requestId) return null;
          const reveal = validatedHostResponse(AnswerRevealSchema.safeParse(response));
          set((state) => {
            if (state.requests[problemId]?.requestId !== requestId) return state;
            const requests = { ...state.requests };
            delete requests[problemId];
            return {
              requests,
              transient: {
                ...state.transient,
                revealedAnswers: {
                  ...state.transient.revealedAnswers,
                  [problemId]: reveal,
                },
              },
            };
          });
          return reveal;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(problemId, requestId, failure);
          return null;
        }
      },
      setAnswerView: (identity, view) => {
        const problemId = scopeAssessmentProblemId(normalizedArtifactId, identity.authoredBlockId);
        const registration = get().registrations[problemId];
        if (!registration) return false;
        try {
          assertRegistrationIdentity(registration, {
            ...identity,
            targetId: identity.targetId.trim(),
          });
        } catch {
          return false;
        }
        set((state) => {
          const answerViews = { ...state.transient.answerViews };
          if (view === "submitted") delete answerViews[problemId];
          else answerViews[problemId] = view;
          return { transient: { ...state.transient, answerViews } };
        });
        return true;
      },
      startQuizAttempt: async (identity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        const registration = get().quizRegistrations[groupId];
        if (!registration || isEndingQuiz(groupId)) return null;
        const requestId = beginRequest(groupId, "quiz-start");
        if (!assessmentPort?.quiz) {
          failCurrentRequest(groupId, requestId, "Quiz start is unavailable");
          return null;
        }
        try {
          const response = await invokeAssessmentHost(
            assessmentPort.quiz,
            assessmentPort.quiz.startAttempt,
            {
              groupId,
            },
          );
          if (get().requests[groupId]?.requestId !== requestId) return null;
          const outcome = validatedQuizOutcome(response, registration, get());
          return commitQuizOutcome(registration, requestId, outcome, true)
            ? outcome.quizAttempt
            : null;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(groupId, requestId, failure);
          return null;
        }
      },
      submitQuizQuestion: async (quizIdentity, problemIdentity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, quizIdentity.groupId);
        const quizRegistration = get().quizRegistrations[groupId];
        const attempt = get().durable.quizzes[groupId];
        if (
          !quizRegistration ||
          !attempt ||
          attempt.status !== "in_progress" ||
          isEndingQuiz(groupId)
        )
          return null;

        const problemId = scopeAssessmentProblemId(
          normalizedArtifactId,
          problemIdentity.authoredBlockId,
        );
        const problemRegistration = get().registrations[problemId];
        if (!problemRegistration) return null;
        try {
          assertRegistrationIdentity(problemRegistration, {
            ...problemIdentity,
            targetId: problemIdentity.targetId.trim(),
          });
        } catch {
          return null;
        }
        if (!quizRegistration.targetIds.includes(problemRegistration.targetId)) return null;
        if (
          !quizRegistration.settings.allowBacktracking &&
          attempt.currentTargetId !== problemRegistration.targetId
        ) {
          return null;
        }
        const problem = get().durable.problems[problemId];
        if (!problem?.response || !get().transient.responseReady[problemId]) return null;

        const problemRegistrations = quizProblemRegistrations(quizRegistration);
        const lockedAnswer = {
          attemptId: attempt.attemptId,
          groupId,
          targetId: problemRegistration.targetId,
          response: problem.response,
          expectedAttemptNumber: problem.attemptNumber,
        };
        const requestId = beginRequest(groupId, "quiz-submit-question", attempt.attemptId);
        const isCurrentSubmission = () =>
          get().requests[groupId]?.requestId === requestId &&
          get().durable.quizzes[groupId]?.attemptId === attempt.attemptId;
        if (!assessmentPort?.quiz) {
          failCurrentRequest(groupId, requestId, "Quiz question submission is unavailable");
          return null;
        }
        const recovery = {
          attempt,
          registration: quizRegistration,
          problemRegistrations,
          lockedAnswer,
          unmountedDrafts: new Map<AssessmentProblemId, AssessmentProblemSnapshot>(),
        };
        if (quizRegistration.settings.timer.enabled) uncertainQuizAnswers.set(groupId, recovery);
        let uncertain = false;
        try {
          const submission = await invokeAssessmentHost(
            assessmentPort.quiz,
            assessmentPort.quiz.submitQuestion,
            lockedAnswer,
          );
          if (!isCurrentSubmission()) return null;
          const outcome = validatedQuizOutcome(
            submission,
            quizRegistration,
            get(),
            attempt.attemptId,
            problemRegistrations,
          );
          const answeredProblem = outcome.problems[problemId];
          if (answeredProblem && answeredProblem.attemptNumber > 0) {
            confirmQuizAnswer(groupId, lockedAnswer, answeredProblem);
          }
          if (uncertainQuizAnswers.get(groupId) === recovery) uncertainQuizAnswers.delete(groupId);
          return commitQuizOutcome(
            quizRegistration,
            requestId,
            outcome,
            true,
            undefined,
            problemRegistrations,
          )
            ? outcome.quizAttempt
            : null;
        } catch (error) {
          const failure = expectedHostFailure(error);
          if (isCurrentSubmission()) {
            uncertain =
              quizRegistration.settings.timer.enabled &&
              !(
                failure instanceof AssessmentTransportFailure &&
                failure.cause instanceof QuizQuestionNotDispatchedError
              );
            if (!uncertain && uncertainQuizAnswers.get(groupId) === recovery) {
              uncertainQuizAnswers.delete(groupId);
            }
            failCurrentRequest(groupId, requestId, failure, uncertain);
          }
          return null;
        } finally {
          if (!uncertain && uncertainQuizAnswers.get(groupId) === recovery) {
            uncertainQuizAnswers.delete(groupId);
          }
        }
      },
      readQuizAttempt: async (identity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        const attempt = get().durable.quizzes[groupId];
        const request = get().requests[groupId];
        const quizPort = assessmentPort?.quiz;
        if (
          !quizPort?.readAttempt ||
          attempt?.status !== "in_progress" ||
          request?.status !== "error" ||
          !request.answerDeliveryUnconfirmed ||
          request.attemptId !== attempt.attemptId
        ) {
          return null;
        }
        const storedExpiry = quizExpiry.get(groupId);
        const expiry =
          storedExpiry?.attempt.attemptId === attempt.attemptId ? storedExpiry : undefined;
        const ordinary = uncertainQuizAnswers.get(groupId);
        const context = ordinary?.attempt.attemptId === attempt.attemptId ? ordinary : expiry;
        if (context?.attempt.attemptId !== attempt.attemptId || !context.lockedAnswer) return null;

        const requestId = beginRequest(groupId, "quiz-read-attempt", attempt.attemptId);
        const isCurrentRead = () =>
          get().requests[groupId]?.requestId === requestId &&
          get().durable.quizzes[groupId] === attempt;
        try {
          const snapshot = await invokeAssessmentHost(quizPort, quizPort.readAttempt, {
            groupId,
            attemptId: attempt.attemptId,
          });
          if (!isCurrentRead()) return null;
          const liveRegistration = get().quizRegistrations[groupId];
          if (
            liveRegistration &&
            (liveRegistration.targetIds.length !== context.registration.targetIds.length ||
              liveRegistration.targetIds.some(
                (targetId, index) => targetId !== context.registration.targetIds[index],
              ))
          ) {
            throw new InvalidAssessmentHostResponse(
              "Quiz status conflicts with the remounted quiz targets",
            );
          }
          const outcome = validatedQuizOutcome(
            snapshot,
            context.registration,
            get(),
            attempt.attemptId,
            context.problemRegistrations,
          );
          const next = outcome.quizAttempt;
          if (
            next.startedAt !== attempt.startedAt ||
            next.expiresAt !== attempt.expiresAt ||
            attempt.submittedTargetIds.some(
              (targetId) => !next.submittedTargetIds.includes(targetId),
            ) ||
            Object.values(context.problemRegistrations).some(({ problemId }) => {
              const currentProblem = get().durable.problems[problemId];
              const nextProblem = outcome.problems[problemId];
              return (
                currentProblem &&
                nextProblem &&
                nextProblem.attemptNumber < currentProblem.attemptNumber
              );
            })
          ) {
            throw new InvalidAssessmentHostResponse(
              "Quiz status is older than the current attempt",
            );
          }

          const confirmations = quizConfirmations(groupId, attempt);
          for (const { problemId, targetId } of Object.values(context.problemRegistrations)) {
            const currentProblem = get().durable.problems[problemId];
            const nextProblem = outcome.problems[problemId];
            const previousAnswer =
              confirmations?.get(targetId) ??
              (currentProblem &&
              (currentProblem.submitted ||
                currentProblem.checkResult !== null ||
                currentProblem.submissionResult !== null)
                ? currentProblem
                : undefined);
            if (
              previousAnswer &&
              nextProblem &&
              (nextProblem.attemptNumber < previousAnswer.attemptNumber ||
                (nextProblem.attemptNumber === previousAnswer.attemptNumber &&
                  !quizResponseMatches(nextProblem.response, previousAnswer.response)))
            ) {
              throw new InvalidAssessmentHostResponse(
                "Quiz status conflicts with a previously confirmed answer",
              );
            }
          }

          const { targetId, expectedAttemptNumber, response } = context.lockedAnswer;
          const problemRegistration = Object.values(context.problemRegistrations).find(
            (candidate) => candidate.targetId === targetId,
          );
          const answer = problemRegistration && outcome.problems[problemRegistration.problemId];
          const confirmed =
            answer !== undefined &&
            answer.attemptNumber === expectedAttemptNumber + 1 &&
            quizResponseMatches(answer.response, response);
          if (
            !confirmed &&
            (next.status !== "expired" || (answer && answer.attemptNumber > expectedAttemptNumber))
          ) {
            throw new InvalidAssessmentHostResponse(
              "Quiz status does not confirm the submitted answer",
            );
          }

          if (confirmed) confirmQuizAnswer(groupId, context.lockedAnswer, answer);
          uncertainQuizAnswers.delete(groupId);
          const deadlineReached =
            attempt.expiresAt !== null && Date.parse(attempt.expiresAt) <= Date.now();
          const needsFinish =
            next.status === "in_progress" && (expiry !== undefined || deadlineReached);
          if (needsFinish) {
            quizExpiry.set(groupId, {
              ...context,
              responses:
                expiry?.responses ??
                (context.registration.settings.reviewTiming === "after_each_answer"
                  ? quizResponses(context.registration, context === ordinary ? ordinary : undefined)
                  : {}),
              answerDelivery: "confirmed",
            });
          } else {
            quizExpiry.delete(groupId);
          }
          if (
            !commitQuizOutcome(
              context.registration,
              requestId,
              outcome,
              true,
              undefined,
              context.problemRegistrations,
            )
          ) {
            return null;
          }
          return needsFinish ? get().expireQuizAttempt(identity) : next;
        } catch (error) {
          const failure = expectedHostFailure(error);
          if (isCurrentRead()) failCurrentRequest(groupId, requestId, failure, true);
          return null;
        } finally {
          const current = get().durable.quizzes[groupId];
          if (current !== attempt && get().requests[groupId]?.requestId === requestId) {
            if (current?.attemptId === attempt.attemptId && current.status === "in_progress") {
              failCurrentRequest(
                groupId,
                requestId,
                "Quiz changed while checking submission status",
                true,
                "superseded-response",
              );
            } else {
              if (uncertainQuizAnswers.get(groupId) === context)
                uncertainQuizAnswers.delete(groupId);
              if (quizExpiry.get(groupId) === context) quizExpiry.delete(groupId);
              set((state) => {
                const requests = { ...state.requests };
                delete requests[groupId];
                return { requests };
              });
            }
          }
        }
      },
      finishQuizAttempt: async (identity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        const registration = get().quizRegistrations[groupId];
        const attempt = get().durable.quizzes[groupId];
        if (!registration || !attempt || attempt.status !== "in_progress" || isEndingQuiz(groupId))
          return null;
        const responsesByTargetId = quizResponses(registration);
        if (Object.keys(responsesByTargetId).length !== registration.targetIds.length) return null;

        const requestId = beginRequest(groupId, "quiz-finish");
        if (!assessmentPort?.quiz) {
          failCurrentRequest(groupId, requestId, "Quiz finish is unavailable");
          return null;
        }
        try {
          const response = await invokeAssessmentHost(
            assessmentPort.quiz,
            assessmentPort.quiz.finishAttempt,
            {
              attemptId: attempt.attemptId,
              groupId,
              responsesByTargetId,
            },
          );
          if (get().requests[groupId]?.requestId !== requestId) return null;
          const outcome = validatedQuizOutcome(response, registration, get(), attempt.attemptId);
          if (outcome.quizAttempt.status === "in_progress") {
            throw new InvalidAssessmentHostResponse("Quiz finish must return a terminal attempt");
          }
          return commitQuizOutcome(registration, requestId, outcome, true)
            ? outcome.quizAttempt
            : null;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(groupId, requestId, failure);
          return null;
        }
      },
      expireQuizAttempt: async (identity, retry) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        const initialAttempt = get().durable.quizzes[groupId];
        if (!initialAttempt) return null;
        const previousExpiry = quizExpiry.get(groupId);
        const resuming = previousExpiry?.attempt.attemptId === initialAttempt.attemptId;
        const registration = get().quizRegistrations[groupId];
        if (
          !registration ||
          uncertainQuizAnswers.get(groupId)?.attempt.attemptId === initialAttempt.attemptId ||
          (resuming && previousExpiry.answerDelivery === "unconfirmed")
        )
          return null;

        const request = get().requests[groupId];
        const expiryRequest =
          request?.operation === "quiz-expire" && request.attemptId === initialAttempt.attemptId
            ? request
            : null;
        if (retry) {
          if (
            retry.attemptId !== initialAttempt.attemptId ||
            expiryRequest?.status !== "error" ||
            expiryRequest.answerDeliveryUnconfirmed ||
            expiryRequest.requestId !== retry.requestId
          )
            return null;
        } else if (
          initialAttempt.status !== "in_progress" ||
          expiryRequest ||
          (request?.status === "pending" &&
            (request.attemptId === undefined || request.attemptId === initialAttempt.attemptId))
        ) {
          return null;
        }

        const { registrations, durable } = get();
        const responses = resuming ? previousExpiry.responses : quizResponses(registration);
        const targetId = initialAttempt.currentTargetId;
        const response = targetId ? responses[targetId] : undefined;
        const problemRegistration = Object.values(registrations).find(
          (candidate) => candidate.targetId === targetId,
        );
        const problem = problemRegistration && durable.problems[problemRegistration.problemId];
        const confirmedAnswer = targetId
          ? quizConfirmations(groupId, initialAttempt)?.get(targetId)
          : undefined;
        const lockedAnswer =
          registration.settings.reviewTiming === "after_each_answer" &&
          targetId &&
          response &&
          problem &&
          (!confirmedAnswer || !quizResponseMatches(response, confirmedAnswer.response)) &&
          !initialAttempt.submittedTargetIds.includes(targetId) &&
          problem.checkResult === null &&
          problem.submissionResult === null
            ? {
                attemptId: initialAttempt.attemptId,
                groupId,
                targetId,
                response,
                expectedAttemptNumber: problem.attemptNumber,
              }
            : null;
        const expiry = resuming
          ? previousExpiry
          : {
              attempt: initialAttempt,
              registration,
              problemRegistrations: quizProblemRegistrations(registration),
              responses,
              lockedAnswer,
              answerDelivery: "not_dispatched" as const,
            };
        quizExpiry.set(groupId, expiry);
        const requestId = beginRequest(groupId, "quiz-expire", initialAttempt.attemptId);
        const isCurrentExpiry = () =>
          get().requests[groupId]?.requestId === requestId &&
          get().durable.quizzes[groupId]?.attemptId === initialAttempt.attemptId;
        if (!assessmentPort?.quiz) {
          failCurrentRequest(groupId, requestId, "Quiz expiry is unavailable");
          return null;
        }
        try {
          if (!isCurrentExpiry()) return null;
          if (expiry.lockedAnswer && expiry.answerDelivery === "not_dispatched") {
            expiry.answerDelivery = "unconfirmed";
            const submission = await invokeAssessmentHost(
              assessmentPort.quiz,
              assessmentPort.quiz.submitQuestion,
              expiry.lockedAnswer,
            );
            if (!isCurrentExpiry()) return null;
            const submittedOutcome = validatedQuizOutcome(
              submission,
              expiry.registration,
              get(),
              initialAttempt.attemptId,
              expiry.problemRegistrations,
            );
            const { targetId: answeredTargetId } = expiry.lockedAnswer;
            const answeredRegistration = Object.values(expiry.problemRegistrations).find(
              (candidate) => candidate.targetId === answeredTargetId,
            );
            const answeredProblem =
              answeredRegistration && submittedOutcome.problems[answeredRegistration.problemId];
            if (answeredProblem && answeredProblem.attemptNumber > 0) {
              confirmQuizAnswer(groupId, expiry.lockedAnswer, answeredProblem);
            }
            expiry.answerDelivery = "confirmed";
            if (
              !commitQuizOutcome(
                expiry.registration,
                requestId,
                submittedOutcome,
                false,
                null,
                expiry.problemRegistrations,
              ) ||
              !isCurrentExpiry()
            )
              return null;
          }

          const currentAttempt = get().durable.quizzes[groupId];
          if (expiry.registration.settings.reviewTiming === "after_each_answer") {
            const confirmedTargets = new Set(currentAttempt?.submittedTargetIds);
            for (const targetId of quizConfirmations(groupId, initialAttempt)?.keys() ?? []) {
              confirmedTargets.add(targetId);
            }
            if (expiry.answerDelivery === "confirmed" && expiry.lockedAnswer) {
              confirmedTargets.add(expiry.lockedAnswer.targetId);
            }
            expiry.responses = Object.fromEntries(
              Object.entries(expiry.responses).filter(
                ([targetId]) => !confirmedTargets.has(targetId),
              ),
            );
          }
          const finalization = await invokeAssessmentHost(
            assessmentPort.quiz,
            assessmentPort.quiz.finishAttempt,
            {
              attemptId: initialAttempt.attemptId,
              groupId,
              responsesByTargetId: expiry.responses,
            },
          );
          if (!isCurrentExpiry()) return null;
          const terminalOutcome = validatedQuizOutcome(
            finalization,
            expiry.registration,
            get(),
            initialAttempt.attemptId,
            expiry.problemRegistrations,
          );
          if (terminalOutcome.quizAttempt.status === "in_progress") {
            throw new InvalidAssessmentHostResponse("Quiz expiry must return a terminal attempt");
          }
          if (
            !commitQuizOutcome(
              expiry.registration,
              requestId,
              terminalOutcome,
              true,
              expiry.attempt,
              expiry.problemRegistrations,
            )
          )
            return null;
          return terminalOutcome.quizAttempt;
        } catch (error) {
          const failure = expectedHostFailure(error);
          if (
            expiry.answerDelivery === "unconfirmed" &&
            failure instanceof AssessmentTransportFailure &&
            failure.cause instanceof QuizQuestionNotDispatchedError
          ) {
            expiry.answerDelivery = "not_dispatched";
          }
          if (isCurrentExpiry()) {
            failCurrentRequest(
              groupId,
              requestId,
              failure,
              expiry.answerDelivery === "unconfirmed",
            );
          }
          return null;
        } finally {
          if (!isCurrentExpiry() && quizExpiry.get(groupId) === expiry) {
            quizExpiry.delete(groupId);
            set((state) => {
              if (state.requests[groupId]?.requestId !== requestId) return state;
              const requests = { ...state.requests };
              delete requests[groupId];
              return { requests };
            });
          }
        }
      },
      revealQuizAnswers: async (identity) => {
        const groupId = scopeAssessmentGroupId(normalizedArtifactId, identity.groupId);
        const registration = get().quizRegistrations[groupId];
        const attempt = get().durable.quizzes[groupId];
        if (
          !registration ||
          !attempt ||
          attempt.status !== "completed" ||
          isEndingQuiz(groupId) ||
          registration.settings.reviewDetail !== "full_review"
        ) {
          return null;
        }
        const requestId = beginRequest(groupId, "quiz-reveal-answers");
        if (!assessmentPort?.quiz?.revealAnswers) {
          failCurrentRequest(groupId, requestId, "Quiz answer reveal is unavailable");
          return null;
        }
        try {
          const response = await invokeAssessmentHost(
            assessmentPort.quiz,
            assessmentPort.quiz.revealAnswers,
            {
              attemptId: attempt.attemptId,
              groupId,
            },
          );
          if (get().requests[groupId]?.requestId !== requestId) return null;
          const outcome = validatedQuizOutcome(response, registration, get(), attempt.attemptId);
          if (
            outcome.quizAttempt.status !== "completed" ||
            !outcome.quizAttempt.answerReviewAuthorized
          ) {
            throw new InvalidAssessmentHostResponse(
              "Quiz answer reveal must return an authorized completed attempt",
            );
          }
          return commitQuizOutcome(registration, requestId, outcome, true)
            ? outcome.quizAttempt
            : null;
        } catch (error) {
          const failure = expectedHostFailure(error);
          failCurrentRequest(groupId, requestId, failure);
          return null;
        }
      },
    };
  });
  return Object.assign(store, {
    subscribeToCommittedOperations(listener: AssessmentCommittedOperationListener) {
      committedOperationListeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        committedOperationListeners.delete(listener);
      };
    },
  });
}
