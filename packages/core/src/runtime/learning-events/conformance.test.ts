import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import {
  AssessmentProblemSnapshotSchema,
  QuizAttemptStateSchema,
  type AssessmentProblemSnapshot,
  type AssessmentResult,
  type LearnerActivityRecord,
  type QuizAssessmentSettings,
  type QuizAttemptState,
} from "@scaffold/contracts";
import {
  LearningEventSchema,
  type LearningEvent,
  type LearningEventPort,
} from "../../host/ports/learning-events";
import type { AssessmentPort } from "../../host/ports/assessment";
import type { LearnerActivityPort } from "../../host/ports/learner-activity";
import { createAssessmentStore, scopeAssessmentProblemId } from "../assessment/assessment-store";
import type {
  AssessmentRegistrationIdentity,
  AssessmentRegistrationInput,
} from "../assessment/types";
import { createLearnerActivityStore } from "../learner-activity/store";
import type { LearningEventSession } from "./session";
import {
  LEARNING_EVENT_ACTIVITY_TYPES,
  LEARNING_EVENT_EXTENSIONS,
  LEARNING_EVENT_VERBS,
  createAssessmentActivityId,
  createHintActivityId,
  createLearnerActivityId,
  createQuizActivityId,
} from "./catalogue";
import { LEARNING_EVENT_SESSION_MAX_PENDING_EVENTS, createLearningEventSession } from "./session";

const ROOT_ACTIVITY_ID = "https://lms.example.test/courses/course-one";
const EVENT_START = "2026-07-25T10:00:00.000Z";
const ARTIFACT_ID = "course-one";
const LEARNER_ACTIVITY_BLOCK_ID = "checklist001";
const STANDALONE_PROBLEM_ID = "standalone01";
const STANDALONE_TARGET_ID = "target000001";
const HINT_PROBLEM_ID = "hintblock001";
const HINT_TARGET_ID = "target000002";
const QUIZ_PROBLEM_ID = "quizblock001";
const QUIZ_TARGET_ID = "target000003";
const QUIZ_ID = "quiz00000001";
const QUIZ_ATTEMPT_ID = "quiz-attempt-one";
const LOCAL_RESPONSE_ID = "option000001";
const AUTHORITATIVE_RESPONSE_ID = "option000002";

const PRIVATE_VALUES = Object.freeze([
  "PRIVATE_ITEM_RESPONSE",
  "PRIVATE_ANSWER",
  "PRIVATE_FEEDBACK",
  "PRIVATE_ITEM_FEEDBACK",
  "PRIVATE_HINT_TEXT",
  "PRIVATE_LEARNER_DATA",
  "PRIVATE_ACTOR",
  "PRIVATE_CREDENTIAL",
  "PRIVATE_ENDPOINT",
]);

const PROHIBITED_KEYS = new Set([
  "actor",
  "answerKey",
  "attachments",
  "authority",
  "correct",
  "credential",
  "data",
  "endpoint",
  "expected",
  "feedback",
  "given",
  "hintText",
  "items",
  "platform",
  "registration",
  "stored",
  "version",
]);

const ALLOWED_TEMPLATE_KEYS = new Set([
  "verb",
  "object",
  "result",
  "context",
  "id",
  "timestamp",
  "display",
  "en",
  "objectType",
  "definition",
  "name",
  "type",
  "interactionType",
  "choices",
  "extensions",
  "score",
  "scaled",
  "raw",
  "min",
  "max",
  "success",
  "completion",
  "response",
  "duration",
  "contextActivities",
  "parent",
  ...Object.values(LEARNING_EVENT_EXTENSIONS),
]);

const APPROVED_VERB_IDS = new Set(Object.values(LEARNING_EVENT_VERBS).map((verb) => verb.id));
const APPROVED_ACTIVITY_TYPES: ReadonlySet<string> = new Set(
  Object.values(LEARNING_EVENT_ACTIVITY_TYPES),
);
const APPROVED_EXTENSION_IDS: ReadonlySet<string> = new Set(
  Object.values(LEARNING_EVENT_EXTENSIONS),
);

function assessmentResult(overrides: Partial<AssessmentResult> = {}): AssessmentResult {
  return {
    isCorrect: true,
    score: { scaled: 1 },
    feedback: {
      kind: "rich-text",
      document: {
        type: "doc",
        content: [{ type: "text", text: "PRIVATE_FEEDBACK" }],
      },
    },
    items: {
      "private-item": {
        correct: true,
        expected: "PRIVATE_ANSWER",
        given: "PRIVATE_ITEM_RESPONSE",
        feedback: {
          kind: "rich-text",
          document: {
            type: "doc",
            content: [{ type: "text", text: "PRIVATE_ITEM_FEEDBACK" }],
          },
        },
      },
    },
    ...overrides,
  };
}

function problemSnapshot(
  overrides: Partial<AssessmentProblemSnapshot> = {},
): AssessmentProblemSnapshot {
  return AssessmentProblemSnapshotSchema.parse({
    response: null,
    attemptNumber: 0,
    hintsShown: 0,
    checkResult: null,
    submitted: false,
    submissionResult: null,
    ...overrides,
  });
}

function quizAttempt(groupId: string, overrides: Partial<QuizAttemptState> = {}): QuizAttemptState {
  return QuizAttemptStateSchema.parse({
    attemptId: QUIZ_ATTEMPT_ID,
    groupId,
    status: "in_progress",
    currentTargetId: QUIZ_TARGET_ID,
    submittedTargetIds: [],
    startedAt: "2026-07-25T09:55:00.000Z",
    finishedAt: null,
    expiresAt: null,
    score: null,
    successStatus: null,
    resultsByTargetId: {},
    answerReviewAuthorized: false,
    ...overrides,
  });
}

function registration(authoredBlockId: string, targetId: string): AssessmentRegistrationInput {
  return {
    authoredBlockId,
    targetId,
    interactionKind: "single-select",
    response: {
      schema: z.object({ choice: z.string().nullable() }),
      toContractResponse: (response) => ({
        kind: "single-select",
        optionId:
          typeof response === "object" &&
          response !== null &&
          "choice" in response &&
          typeof response.choice === "string"
            ? response.choice
            : null,
      }),
      fromContractResponse: (response) => ({
        choice: response.kind === "single-select" ? response.optionId : null,
      }),
      hasResponse: (response) =>
        typeof response === "object" &&
        response !== null &&
        "choice" in response &&
        typeof response.choice === "string",
    },
    config: {
      experience: {
        submit: true,
        attempts: true,
        hints: true,
        showAnswer: true,
        summaryFeedback: true,
        perItemFeedback: true,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
      },
      hintsTotal: 2,
      learningEventDefinition: {
        interaction: { kind: "single-select", options: [] },
      },
    },
  };
}

function identity(authoredBlockId: string, targetId: string): AssessmentRegistrationIdentity {
  return {
    authoredBlockId,
    targetId,
    interactionKind: "single-select",
  };
}

const quizSettings: QuizAssessmentSettings = {
  allowBacktracking: false,
  reviewTiming: "after_each_answer",
  reviewDetail: "result_only",
  attemptsPerQuestion: 2,
  isGraded: true,
  passingScore: 0.5,
  timer: { enabled: true, durationSeconds: 300 },
};

function createAssessmentPort(successStatus: "passed" | "failed"): AssessmentPort {
  const standaloneResult = assessmentResult({
    isCorrect: false,
    score: { scaled: 0.25 },
  });
  const quizResult = assessmentResult({
    isCorrect: successStatus === "passed",
    score: { scaled: successStatus === "passed" ? 1 : 0.25 },
  });

  return {
    type: "runtime",
    submit: async () => ({
      problem: problemSnapshot({
        response: { kind: "single-select", optionId: AUTHORITATIVE_RESPONSE_ID },
        attemptNumber: 3,
        submitted: true,
        submissionResult: standaloneResult,
      }),
    }),
    revealHint: async () => {
      const outcome = {
        problem: problemSnapshot({ hintsShown: 1 }),
        hintText: "PRIVATE_HINT_TEXT",
      };
      return outcome;
    },
    quiz: {
      startAttempt: async ({ groupId }) => ({
        quizAttempt: quizAttempt(groupId),
        problemsByTargetId: {},
      }),
      submitQuestion: async ({ groupId }) => ({
        quizAttempt: quizAttempt(groupId, {
          status: "completed",
          currentTargetId: null,
          submittedTargetIds: [QUIZ_TARGET_ID],
          finishedAt: "2026-07-25T10:00:30.000Z",
          score: { scaled: successStatus === "passed" ? 1 : 0.25 },
          successStatus,
          resultsByTargetId: { [QUIZ_TARGET_ID]: quizResult },
        }),
        problemsByTargetId: {
          [QUIZ_TARGET_ID]: problemSnapshot({
            response: { kind: "single-select", optionId: AUTHORITATIVE_RESPONSE_ID },
            attemptNumber: 1,
            submitted: true,
            submissionResult: quizResult,
          }),
        },
      }),
      finishAttempt: async ({ groupId }) => ({
        quizAttempt: quizAttempt(groupId),
        problemsByTargetId: {},
      }),
    },
  };
}

function createInMemoryLearningEventPort(
  accept: LearningEventPort["accept"] = async () => undefined,
): {
  readonly port: LearningEventPort;
  readonly accepted: LearningEvent[];
} {
  const accepted: LearningEvent[] = [];
  return {
    port: {
      rootActivityId: ROOT_ACTIVITY_ID,
      accept: async (event) => {
        await accept(event);
        accepted.push(event);
      },
    },
    accepted,
  };
}

function createDeterministicLearningEventSession(port: LearningEventPort) {
  let uuidSequence = 0;
  let eventSequence = 0;
  let monotonicTime = 1_000;
  const session = createLearningEventSession({
    port,
    contentTitle: "Course One",
    createUuid: () => {
      uuidSequence += 1;
      return `00000000-0000-4000-8000-${uuidSequence.toString(16).padStart(12, "0")}`;
    },
    now: () => {
      const timestamp = new Date(Date.parse(EVENT_START) + eventSequence * 1_000);
      eventSequence += 1;
      return timestamp;
    },
    monotonicNow: () => monotonicTime,
  });

  return {
    session,
    setMonotonicTime: (value: number) => {
      monotonicTime = value;
    },
  };
}

function learnerActivityRecord(
  data: LearnerActivityRecord["data"],
  overrides: Partial<LearnerActivityRecord> = {},
): LearnerActivityRecord {
  return {
    activityKind: "checklist",
    data,
    completed: false,
    updatedAt: "2026-07-25T09:50:00.000Z",
    ...overrides,
  };
}

async function recordLearnerActivitySequence(
  getLearningEventSession: () => LearningEventSession | null,
): Promise<void> {
  const store = createConformanceLearnerActivityStore(getLearningEventSession);
  await recordLearnerActivityProgress(store);
  await recordLearnerActivityCompletion(store);
}

function createConformanceLearnerActivityStore(
  getLearningEventSession?: () => LearningEventSession | null,
): ReturnType<typeof createLearnerActivityStore> {
  const learnerActivityPort: LearnerActivityPort = {
    load: async () => null,
    save: async ({ record }) =>
      learnerActivityRecord(record.data, {
        activityKind: record.activityKind,
        completed: record.completed,
        updatedAt: "2026-07-25T10:00:30.000Z",
      }),
  };
  const store = createLearnerActivityStore({
    artifactId: ARTIFACT_ID,
    learnerActivityPort,
    ...(getLearningEventSession ? { getLearningEventSession: getLearningEventSession } : {}),
  });
  store.setState({
    activities: {
      [LEARNER_ACTIVITY_BLOCK_ID]: learnerActivityRecord({ checked: {}, total: 1 }),
    },
    hydration: { status: "ready", error: null },
  });
  return store;
}

async function recordLearnerActivityProgress(
  store: ReturnType<typeof createLearnerActivityStore>,
): Promise<void> {
  expect(
    store.getState().setData(LEARNER_ACTIVITY_BLOCK_ID, {
      checked: { PRIVATE_LEARNER_DATA: true },
      total: 1,
    }),
  ).toBe(true);
  await vi.waitFor(() =>
    expect(store.getState().saves[LEARNER_ACTIVITY_BLOCK_ID]?.status).toBe("idle"),
  );
}

async function recordLearnerActivityCompletion(
  store: ReturnType<typeof createLearnerActivityStore>,
): Promise<void> {
  expect(store.getState().setCompleted(LEARNER_ACTIVITY_BLOCK_ID, true)).toBe(true);
  await vi.waitFor(() =>
    expect(store.getState().saves[LEARNER_ACTIVITY_BLOCK_ID]?.status).toBe("idle"),
  );
}

function createConformanceAssessmentStore(
  getLearningEventSession: (() => LearningEventSession | null) | undefined,
  successStatus: "passed" | "failed",
): ReturnType<typeof createAssessmentStore> {
  return createAssessmentStore({
    artifactId: ARTIFACT_ID,
    assessmentPort: createAssessmentPort(successStatus),
    ...(getLearningEventSession ? { getLearningEventSession: getLearningEventSession } : {}),
  });
}

async function recordStandaloneAndHint(
  store: ReturnType<typeof createAssessmentStore>,
): Promise<void> {
  await recordStandalone(store);
  await recordPersistedHint(store);
}

async function recordStandalone(
  store: ReturnType<typeof createAssessmentStore>,
): Promise<AssessmentResult> {
  const standaloneIdentity = identity(STANDALONE_PROBLEM_ID, STANDALONE_TARGET_ID);

  expect(store.getState().register(registration(STANDALONE_PROBLEM_ID, STANDALONE_TARGET_ID))).toBe(
    true,
  );
  expect(store.getState().setLocalResponse(standaloneIdentity, { choice: LOCAL_RESPONSE_ID })).toBe(
    true,
  );
  const result = await store.getState().submit(standaloneIdentity);
  expect(result).toMatchObject({
    isCorrect: false,
    score: { scaled: 0.25 },
  });
  if (result === null) {
    throw new Error("Expected the authoritative standalone result");
  }
  return result;
}

async function recordPersistedHint(store: ReturnType<typeof createAssessmentStore>): Promise<void> {
  const hintIdentity = identity(HINT_PROBLEM_ID, HINT_TARGET_ID);
  expect(store.getState().register(registration(HINT_PROBLEM_ID, HINT_TARGET_ID))).toBe(true);
  await expect(store.getState().revealHint(hintIdentity)).resolves.toBe(true);
}

async function recordTerminalQuiz(
  store: ReturnType<typeof createAssessmentStore>,
  successStatus: "passed" | "failed",
): Promise<void> {
  const quizIdentity = identity(QUIZ_PROBLEM_ID, QUIZ_TARGET_ID);

  expect(store.getState().register(registration(QUIZ_PROBLEM_ID, QUIZ_TARGET_ID))).toBe(true);
  expect(
    store.getState().registerQuiz({
      groupId: QUIZ_ID,
      targetIds: [QUIZ_TARGET_ID],
      settings: quizSettings,
    }),
  ).toBe(true);
  await expect(store.getState().startQuizAttempt({ groupId: QUIZ_ID })).resolves.toMatchObject({
    attemptId: QUIZ_ATTEMPT_ID,
    status: "in_progress",
  });
  expect(store.getState().setLocalResponse(quizIdentity, { choice: LOCAL_RESPONSE_ID })).toBe(true);
  await expect(
    store.getState().submitQuizQuestion({ groupId: QUIZ_ID }, quizIdentity),
  ).resolves.toMatchObject({
    status: "completed",
    successStatus,
  });
}

interface OperationalStores {
  readonly learnerActivity: ReturnType<typeof createLearnerActivityStore>;
  readonly assessment: ReturnType<typeof createAssessmentStore>;
}

interface OperationalResult {
  readonly learnerActivity: LearnerActivityRecord;
  readonly assessmentResult: AssessmentResult;
  readonly assessmentProblem: AssessmentProblemSnapshot;
}

function createOperationalStores(
  getLearningEventSession?: () => LearningEventSession | null,
): OperationalStores {
  return {
    learnerActivity: createConformanceLearnerActivityStore(getLearningEventSession),
    assessment: createConformanceAssessmentStore(getLearningEventSession, "passed"),
  };
}

function operationalResult(
  stores: OperationalStores,
  assessmentResultValue: AssessmentResult,
): OperationalResult {
  const learnerActivity = stores.learnerActivity.getState().activities[LEARNER_ACTIVITY_BLOCK_ID];
  const assessmentProblem =
    stores.assessment.getState().durable.problems[
      scopeAssessmentProblemId(ARTIFACT_ID, STANDALONE_PROBLEM_ID)
    ];
  expect(learnerActivity).toBeDefined();
  expect(assessmentProblem).toBeDefined();
  if (learnerActivity === undefined || assessmentProblem === undefined) {
    throw new Error("Expected both authoritative operational records");
  }
  return {
    learnerActivity,
    assessmentResult: assessmentResultValue,
    assessmentProblem,
  };
}

async function recordOperationalScenario(
  getLearningEventSession?: () => LearningEventSession | null,
  afterLearnerActivity?: () => Promise<void>,
): Promise<OperationalResult> {
  const stores = createOperationalStores(getLearningEventSession);
  await recordLearnerActivityProgress(stores.learnerActivity);
  await afterLearnerActivity?.();
  const result = await recordStandalone(stores.assessment);
  return operationalResult(stores, result);
}

function deferredAcceptance(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function operationalActivityIds(): Set<string> {
  return new Set([
    ROOT_ACTIVITY_ID,
    createLearnerActivityId(ROOT_ACTIVITY_ID, LEARNER_ACTIVITY_BLOCK_ID),
    createAssessmentActivityId(ROOT_ACTIVITY_ID, STANDALONE_TARGET_ID),
  ]);
}

function collectTemplateDetails(
  value: unknown,
  keys: Set<string>,
  activityIds: string[],
  activityTypes: string[],
  extensionIds: string[],
): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      collectTemplateDetails(child, keys, activityIds, activityTypes, extensionIds);
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;

  if (
    "objectType" in value &&
    value.objectType === "Activity" &&
    "id" in value &&
    typeof value.id === "string"
  ) {
    activityIds.push(value.id);
    const definition = "definition" in value ? value.definition : undefined;
    if (typeof definition === "object" && definition !== null) {
      const activityType = "type" in definition ? definition.type : undefined;
      if (typeof activityType === "string") {
        activityTypes.push(activityType);
      }
    }
  }

  const entries: ReadonlyArray<readonly [string, unknown]> = Object.entries(value);
  for (const [key, child] of entries) {
    keys.add(key);
    if (key === "extensions" && typeof child === "object" && child !== null) {
      extensionIds.push(...Object.keys(child));
    }
    collectTemplateDetails(child, keys, activityIds, activityTypes, extensionIds);
  }
}

function expectLearningEvents(
  events: readonly LearningEvent[],
  approvedActivityIds: ReadonlySet<string>,
): void {
  expect(events.length).toBeGreaterThan(0);
  expect(new Set(events.map((statement) => statement.id)).size).toBe(events.length);

  for (const event of events) {
    expect(LearningEventSchema.parse(event)).toStrictEqual(event);
    expect(APPROVED_VERB_IDS.has(event.verb.id)).toBe(true);

    const keys = new Set<string>();
    const activityIds: string[] = [];
    const activityTypes: string[] = [];
    const extensionIds: string[] = [];
    collectTemplateDetails(event, keys, activityIds, activityTypes, extensionIds);

    expect([...keys].filter((key) => !ALLOWED_TEMPLATE_KEYS.has(key))).toStrictEqual([]);
    expect([...keys].filter((key) => PROHIBITED_KEYS.has(key))).toStrictEqual([]);
    expect(activityIds.filter((activityId) => !approvedActivityIds.has(activityId))).toStrictEqual(
      [],
    );
    expect(
      activityTypes.filter((activityType) => !APPROVED_ACTIVITY_TYPES.has(activityType)),
    ).toStrictEqual([]);
    expect(
      extensionIds.filter((extensionId) => !APPROVED_EXTENSION_IDS.has(extensionId)),
    ).toStrictEqual([]);

    const serialized = JSON.stringify(event);
    for (const privateValue of PRIVATE_VALUES) {
      expect(serialized).not.toContain(privateValue);
    }
  }
}

function approvedActivityIds(includeLearnerAndStandalone: boolean): Set<string> {
  return new Set([
    ROOT_ACTIVITY_ID,
    createAssessmentActivityId(ROOT_ACTIVITY_ID, QUIZ_TARGET_ID),
    createQuizActivityId(ROOT_ACTIVITY_ID, QUIZ_ID),
    ...(includeLearnerAndStandalone
      ? [
          createLearnerActivityId(ROOT_ACTIVITY_ID, LEARNER_ACTIVITY_BLOCK_ID),
          createAssessmentActivityId(ROOT_ACTIVITY_ID, STANDALONE_TARGET_ID),
          createAssessmentActivityId(ROOT_ACTIVITY_ID, HINT_TARGET_ID),
          createHintActivityId(ROOT_ACTIVITY_ID, HINT_TARGET_ID, 1),
        ]
      : []),
  ]);
}

describe("Core learning event conformance", () => {
  it("accepts one ordered lifecycle, learner-activity, and assessment sequence", async () => {
    const { port, accepted } = createInMemoryLearningEventPort();
    const { session, setMonotonicTime } = createDeterministicLearningEventSession(port);
    const getLearningEventSession = () => session;
    const assessmentStore = createConformanceAssessmentStore(getLearningEventSession, "passed");

    session.start();
    await recordLearnerActivitySequence(getLearningEventSession);
    await recordStandaloneAndHint(assessmentStore);
    await recordTerminalQuiz(assessmentStore, "passed");
    setMonotonicTime(31_000);
    await session.terminate();

    expect(accepted.map((statement) => statement.verb.id)).toStrictEqual([
      LEARNING_EVENT_VERBS.initialized.id,
      LEARNING_EVENT_VERBS.interacted.id,
      LEARNING_EVENT_VERBS.completed.id,
      LEARNING_EVENT_VERBS.answered.id,
      LEARNING_EVENT_VERBS.interacted.id,
      LEARNING_EVENT_VERBS.attempted.id,
      LEARNING_EVENT_VERBS.answered.id,
      LEARNING_EVENT_VERBS.completed.id,
      LEARNING_EVENT_VERBS.passed.id,
      LEARNING_EVENT_VERBS.terminated.id,
    ]);
    expect(accepted.map((statement) => statement.id)).toStrictEqual(
      Array.from(
        { length: accepted.length },
        (_, index) => `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      ),
    );
    expect(accepted.map((statement) => statement.timestamp)).toStrictEqual(
      Array.from({ length: accepted.length }, (_, index) =>
        new Date(Date.parse(EVENT_START) + index * 1_000).toISOString(),
      ),
    );

    expect(accepted[0]).toMatchObject({
      object: {
        id: ROOT_ACTIVITY_ID,
        definition: { type: LEARNING_EVENT_ACTIVITY_TYPES.content },
      },
    });
    expect(accepted[1]).toMatchObject({
      object: {
        id: createLearnerActivityId(ROOT_ACTIVITY_ID, LEARNER_ACTIVITY_BLOCK_ID),
        definition: {
          extensions: {
            [LEARNING_EVENT_EXTENSIONS.learnerActivityKind]: "checklist",
          },
        },
      },
      context: {
        contextActivities: { parent: [{ id: ROOT_ACTIVITY_ID }] },
      },
    });
    expect(accepted[2]).toMatchObject({
      result: { completion: true },
    });
    expect(accepted[3]).toMatchObject({
      object: {
        id: createAssessmentActivityId(ROOT_ACTIVITY_ID, STANDALONE_TARGET_ID),
        definition: {
          interactionType: "choice",
          extensions: {
            [LEARNING_EVENT_EXTENSIONS.assessmentInteractionKind]: "single-select",
          },
        },
      },
      result: {
        success: false,
        score: { scaled: 0.25 },
        response: AUTHORITATIVE_RESPONSE_ID,
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.assessmentAttemptNumber]: 3,
        },
      },
      context: {
        contextActivities: { parent: [{ id: ROOT_ACTIVITY_ID }] },
      },
    });
    expect(accepted[4]).toMatchObject({
      object: {
        id: createHintActivityId(ROOT_ACTIVITY_ID, HINT_TARGET_ID, 1),
      },
      result: {
        extensions: { [LEARNING_EVENT_EXTENSIONS.hintNumber]: 1 },
      },
      context: {
        contextActivities: {
          parent: [
            {
              id: createAssessmentActivityId(ROOT_ACTIVITY_ID, HINT_TARGET_ID),
            },
          ],
        },
      },
    });
    expect(accepted[5]).toMatchObject({
      object: { id: createQuizActivityId(ROOT_ACTIVITY_ID, QUIZ_ID) },
      context: {
        contextActivities: { parent: [{ id: ROOT_ACTIVITY_ID }] },
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.quizAttemptId]: QUIZ_ATTEMPT_ID,
        },
      },
    });
    expect(accepted[6]).toMatchObject({
      object: {
        id: createAssessmentActivityId(ROOT_ACTIVITY_ID, QUIZ_TARGET_ID),
      },
      result: {
        response: AUTHORITATIVE_RESPONSE_ID,
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.assessmentAttemptNumber]: 1,
        },
      },
      context: {
        contextActivities: {
          parent: [{ id: createQuizActivityId(ROOT_ACTIVITY_ID, QUIZ_ID) }],
        },
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.quizAttemptId]: QUIZ_ATTEMPT_ID,
        },
      },
    });
    expect(accepted[7]).toMatchObject({
      object: { id: createQuizActivityId(ROOT_ACTIVITY_ID, QUIZ_ID) },
      result: { completion: true, duration: "PT330S" },
      context: {
        contextActivities: { parent: [{ id: ROOT_ACTIVITY_ID }] },
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.quizAttemptId]: QUIZ_ATTEMPT_ID,
        },
      },
    });
    expect(accepted[8]).toMatchObject({
      result: {
        success: true,
        score: { scaled: 1 },
      },
    });
    expect(accepted[9]).toMatchObject({
      object: { id: ROOT_ACTIVITY_ID },
      result: { duration: "PT30S" },
    });

    expectLearningEvents(accepted, approvedActivityIds(true));
  });

  it("copies an authoritative failed quiz outcome into conformant learning events", async () => {
    const { port, accepted } = createInMemoryLearningEventPort();
    const { session, setMonotonicTime } = createDeterministicLearningEventSession(port);
    const assessmentStore = createConformanceAssessmentStore(() => session, "failed");

    await recordTerminalQuiz(assessmentStore, "failed");
    setMonotonicTime(31_000);
    await session.terminate();

    expect(accepted.map((statement) => statement.verb.id)).toStrictEqual([
      LEARNING_EVENT_VERBS.initialized.id,
      LEARNING_EVENT_VERBS.attempted.id,
      LEARNING_EVENT_VERBS.answered.id,
      LEARNING_EVENT_VERBS.completed.id,
      LEARNING_EVENT_VERBS.failed.id,
      LEARNING_EVENT_VERBS.terminated.id,
    ]);
    expect(accepted[4]).toMatchObject({
      result: {
        success: false,
        score: { scaled: 0.25 },
      },
    });

    expectLearningEvents(accepted, approvedActivityIds(false));
  });

  it("does not infer root completion from completed child Activities", async () => {
    const { port, accepted } = createInMemoryLearningEventPort();
    const { session } = createDeterministicLearningEventSession(port);

    session.record({
      type: "resource.completed",
      resourceId: "resource-one",
      resourceKind: "video",
    });
    session.record({
      type: "learner-activity.completed",
      blockId: "checklist-one",
      activityKind: "checklist",
    });
    session.record({
      type: "quiz.completed",
      quizId: QUIZ_ID,
      attemptId: "attempt-one",
      startedAt: "2026-08-05T09:55:00.000Z",
      finishedAt: "2026-08-05T10:00:00.000Z",
    });

    await vi.waitFor(() => expect(accepted).toHaveLength(4));
    expect(
      accepted.filter(
        (event) => event.object.id === ROOT_ACTIVITY_ID && event.result?.completion === true,
      ),
    ).toStrictEqual([]);
    expect(accepted.filter((event) => event.result?.completion === true)).toHaveLength(3);

    session.record({ type: "content.completed", completion: true });

    await vi.waitFor(() => expect(accepted).toHaveLength(5));
    expect(
      accepted.filter(
        (event) => event.object.id === ROOT_ACTIVITY_ID && event.result?.completion === true,
      ),
    ).toHaveLength(1);
  });

  it("preserves operational authority across unavailable and failed recording", async () => {
    const acceptingPort = createInMemoryLearningEventPort();
    const acceptingSession = createDeterministicLearningEventSession(acceptingPort.port);
    const baseline = await recordOperationalScenario(() => acceptingSession.session);
    acceptingSession.setMonotonicTime(31_000);
    await acceptingSession.session.terminate();
    expect(acceptingPort.accepted.map((statement) => statement.verb.id)).toStrictEqual([
      LEARNING_EVENT_VERBS.initialized.id,
      LEARNING_EVENT_VERBS.interacted.id,
      LEARNING_EVENT_VERBS.answered.id,
      LEARNING_EVENT_VERBS.terminated.id,
    ]);
    expectLearningEvents(acceptingPort.accepted, operationalActivityIds());

    const absent = await recordOperationalScenario();

    const postAcceptanceProjector = vi.fn((event: LearningEvent) => ({
      eventId: event.id,
      status: "retryable-failure" as const,
      reasonCode: "destination-unavailable",
    }));
    const projectorFailurePort = createInMemoryLearningEventPort(async (event) => {
      postAcceptanceProjector(event);
    });
    const projectorFailureSession = createDeterministicLearningEventSession(
      projectorFailurePort.port,
    );
    const projectorFailed = await recordOperationalScenario(() => projectorFailureSession.session);
    projectorFailureSession.setMonotonicTime(31_000);
    await projectorFailureSession.session.terminate();
    expect(postAcceptanceProjector).toHaveBeenCalledTimes(4);
    expect(projectorFailureSession.session.getState()).toMatchObject({
      status: "terminated",
      acceptance: "accepted",
    });
    expect(projectorFailurePort.accepted).toHaveLength(4);

    let rejectionAttempt = 0;
    const rejectSecondAcceptance = vi.fn<LearningEventPort["accept"]>(async () => {
      rejectionAttempt += 1;
      if (rejectionAttempt === 2) {
        throw new Error("host rejected the learning event");
      }
    });
    const rejectingPort = createInMemoryLearningEventPort(rejectSecondAcceptance);
    const rejectingSession = createDeterministicLearningEventSession(rejectingPort.port);
    const rejected = await recordOperationalScenario(
      () => rejectingSession.session,
      async () => {
        await vi.waitFor(() =>
          expect(rejectingSession.session.getState()).toMatchObject({
            status: "active",
            acceptance: "failed",
          }),
        );
      },
    );
    expect(rejectSecondAcceptance).toHaveBeenCalledTimes(2);
    expect(rejectingPort.accepted.map((statement) => statement.verb.id)).toStrictEqual([
      LEARNING_EVENT_VERBS.initialized.id,
    ]);
    expectLearningEvents(rejectingPort.accepted, new Set([ROOT_ACTIVITY_ID]));
    await rejectingSession.session.terminate();
    expect(rejectingSession.session.getState()).toMatchObject({
      status: "terminated",
      acceptance: "failed",
    });

    const heldOverflowAcceptance = deferredAcceptance();
    const acceptOverflow = vi.fn<LearningEventPort["accept"]>(() => heldOverflowAcceptance.promise);
    const overflowPort = createInMemoryLearningEventPort(acceptOverflow);
    const overflowSession = createDeterministicLearningEventSession(overflowPort.port);
    overflowSession.session.start();
    await vi.waitFor(() => expect(acceptOverflow).toHaveBeenCalledOnce());
    for (let index = 1; index < LEARNING_EVENT_SESSION_MAX_PENDING_EVENTS; index += 1) {
      overflowSession.session.record({
        type: "learner-activity.interacted",
        blockId: `overflow-${index}`,
        activityKind: "checklist",
      });
    }
    overflowSession.session.record({
      type: "learner-activity.interacted",
      blockId: "overflow",
      activityKind: "checklist",
    });
    expect(overflowSession.session.getState()).toMatchObject({
      status: "active",
      acceptance: "failed",
    });
    const overflowed = await recordOperationalScenario(() => overflowSession.session);
    expect(acceptOverflow).toHaveBeenCalledOnce();
    heldOverflowAcceptance.resolve();
    await vi.waitFor(() => expect(overflowPort.accepted).toHaveLength(1));
    expectLearningEvents(overflowPort.accepted, new Set([ROOT_ACTIVITY_ID]));
    await overflowSession.session.terminate();
    expect(overflowSession.session.getState()).toMatchObject({
      status: "terminated",
      acceptance: "failed",
    });

    const heldShutdownAcceptance = deferredAcceptance();
    let shutdownAttempt = 0;
    const acceptShutdown = vi.fn<LearningEventPort["accept"]>(() => {
      shutdownAttempt += 1;
      return shutdownAttempt === 1 ? heldShutdownAcceptance.promise : Promise.resolve();
    });
    const shutdownPort = createInMemoryLearningEventPort(acceptShutdown);
    const shutdownSession = createDeterministicLearningEventSession(shutdownPort.port);
    shutdownSession.session.start();
    await vi.waitFor(() => expect(acceptShutdown).toHaveBeenCalledOnce());
    shutdownSession.setMonotonicTime(31_000);
    const termination = shutdownSession.session.terminate();
    expect(shutdownSession.session.getState()).toMatchObject({
      status: "terminating",
      acceptance: "accepting",
    });
    const shutdownStores = createOperationalStores(() => shutdownSession.session);
    await recordLearnerActivityProgress(shutdownStores.learnerActivity);
    expect(shutdownSession.session.getState()).toMatchObject({
      status: "terminating",
      acceptance: "accepting",
    });
    expect(acceptShutdown).toHaveBeenCalledOnce();
    heldShutdownAcceptance.resolve();
    await termination;
    expect(shutdownSession.session.getState()).toMatchObject({
      status: "terminated",
      acceptance: "accepted",
    });
    const shutdownAssessmentResult = await recordStandalone(shutdownStores.assessment);
    const shutDown = operationalResult(shutdownStores, shutdownAssessmentResult);
    expect(acceptShutdown).toHaveBeenCalledTimes(2);
    expect(shutdownPort.accepted.map((statement) => statement.verb.id)).toStrictEqual([
      LEARNING_EVENT_VERBS.initialized.id,
      LEARNING_EVENT_VERBS.terminated.id,
    ]);
    expectLearningEvents(shutdownPort.accepted, new Set([ROOT_ACTIVITY_ID]));

    for (const [condition, result] of Object.entries({
      absent,
      projectorFailed,
      rejected,
      overflowed,
      shutDown,
    })) {
      expect({ condition, result }).toStrictEqual({
        condition,
        result: baseline,
      });
    }
  });
});
