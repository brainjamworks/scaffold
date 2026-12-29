import { createXBlockMediaPort } from "./media-port";
import { describe, expect, it, vi } from "vite-plus/test";

import { QuizQuestionNotDispatchedError, type LearningEvent } from "@scaffold/core/ports";
import {
  createXBlockBridgeSuccessResponse,
  type XBlockBridgeRequestType,
} from "../bridge/protocol";
import type { XBlockBridgeMessageListener } from "../outer/xblock-outer-bridge";
import { createXBlockRuntimePorts } from "./ports";
import {
  createXBlockInnerBridge,
  XBlockBridgeNotDispatchedError,
  XBlockBridgeRequestError,
  XBlockBridgeTimeoutError,
  type XBlockInnerBridge,
} from "./xblock-inner-bridge";

const result = {
  isCorrect: true,
  score: { scaled: 1, raw: 1, min: 0, max: 1 },
  feedback: null,
  items: {},
};

const problem = {
  response: { kind: "single-select" as const, optionId: "option_00001" },
  attemptNumber: 1,
  hintsShown: 0,
  checkResult: null,
  submitted: true as const,
  submissionResult: result,
};

const quizAttempt = {
  attemptId: "attempt-1",
  groupId: "artifact:usage-v1/group:quiz__000001",
  status: "in_progress" as const,
  currentTargetId: "target_00001",
  submittedTargetIds: [],
  startedAt: "2026-07-18T07:00:00Z",
  finishedAt: null,
  expiresAt: null,
  score: null,
  successStatus: null,
  resultsByTargetId: {},
  answerReviewAuthorized: false,
};

class AssessmentBridge implements XBlockInnerBridge {
  constructor(private readonly responses: Record<string, unknown>) {}

  readonly requests: Array<{ type: XBlockBridgeRequestType; payload: unknown }> = [];

  destroy(): void {}
  requestHostScroll(): void {}
  sendReady(): void {}
  reportHeight(): void {}
  reportDirty(): void {}
  reportFatalError(): void {}

  request(type: XBlockBridgeRequestType, payload: unknown): Promise<unknown> {
    this.requests.push({ type, payload });
    return Promise.resolve(this.responses[type]);
  }
}

describe("XBlock runtime assessment port", () => {
  it("passes expected sequence values and parses canonical problem and quiz outcomes", async () => {
    const bridge = new AssessmentBridge({
      "assessment.submit": { success: true, problem },
      "assessment.quiz.submitQuestion": {
        success: true,
        quizAttempt,
        problemsByTargetId: { target_00001: problem },
      },
    });
    const assessment = createXBlockRuntimePorts(bridge).assessment;
    if (!assessment?.quiz) throw new Error("expected XBlock quiz port");

    const submission = {
      problemId: "artifact:usage-v1/block:block_000001",
      targetId: "target_00001",
      interactionKind: "single-select" as const,
      response: { kind: "single-select" as const, optionId: "option_00001" },
      expectedAttemptNumber: 0,
    };
    const question = {
      attemptId: "attempt-1",
      groupId: "artifact:usage-v1/group:quiz__000001",
      targetId: "target_00001",
      response: { kind: "single-select" as const, optionId: "option_00001" },
      expectedAttemptNumber: 0,
    };

    await expect(assessment.submit(submission)).resolves.toEqual({ problem });
    await expect(assessment.quiz.submitQuestion(question)).resolves.toEqual({
      quizAttempt,
      problemsByTargetId: { target_00001: problem },
    });
    expect(bridge.requests).toEqual([
      { type: "assessment.submit", payload: submission },
      { type: "assessment.quiz.submitQuestion", payload: question },
    ]);
  });

  it("marks the grade-confirmation guard as pre-dispatch and preserves ambiguous failures", async () => {
    const bridge = new AssessmentBridge({});
    const guard = new XBlockBridgeRequestError({
      code: "grade_delivery_unconfirmed",
      message: "Open edX grade delivery could not be confirmed. Please try again.",
    });
    const ambiguous = new XBlockBridgeRequestError({
      code: "invalid_response",
      message: "XBlock handler returned an invalid response",
    });
    vi.spyOn(bridge, "request").mockRejectedValueOnce(guard).mockRejectedValueOnce(ambiguous);
    const assessment = createXBlockRuntimePorts(bridge).assessment;
    if (!assessment?.quiz) throw new Error("expected XBlock quiz port");
    const question = {
      attemptId: quizAttempt.attemptId,
      groupId: quizAttempt.groupId,
      targetId: "target_00001",
      response: problem.response,
      expectedAttemptNumber: 0,
    };

    await expect(assessment.quiz.submitQuestion(question)).rejects.toBeInstanceOf(
      QuizQuestionNotDispatchedError,
    );
    await expect(assessment.quiz.submitQuestion(question)).rejects.toBe(ambiguous);
  });

  it("bounds lost quiz replies and ignores late responses during status recovery", async () => {
    vi.useFakeTimers();
    const source = {};
    const origin = "https://openedx.example";
    const sessionId = "session-1";
    let listener: XBlockBridgeMessageListener | undefined;
    const postMessage = vi.fn();
    const bridge = createXBlockInnerBridge({
      sessionId,
      expectedParentOrigin: origin,
      parentWindow: { postMessage },
      parentSource: source,
      messageHost: {
        addMessageListener: (callback) => {
          listener = callback;
        },
        removeMessageListener: () => {
          listener = undefined;
        },
      },
      onInit: vi.fn(),
    });
    const { attemptId, groupId } = quizAttempt;
    const identity = { attemptId, groupId };
    const outcome = {
      quizAttempt: { ...quizAttempt, submittedTargetIds: ["target_00001"] },
      problemsByTargetId: { target_00001: problem },
    };
    const respond = (index: number) => {
      listener?.({
        origin,
        source,
        data: createXBlockBridgeSuccessResponse({
          requestId: postMessage.mock.calls[index]?.[0].requestId,
          sessionId,
          result: { success: true, ...outcome },
        }),
      });
    };

    try {
      const quiz = createXBlockRuntimePorts(bridge).assessment?.quiz;
      if (!quiz?.readAttempt) throw new Error("expected XBlock Quiz status port");

      const lost = quiz.submitQuestion({
        ...identity,
        targetId: "target_00001",
        response: problem.response,
        expectedAttemptNumber: 0,
      });
      const timeout = expect(lost).rejects.toBeInstanceOf(XBlockBridgeTimeoutError);
      await vi.advanceTimersByTimeAsync(15_000);
      await timeout;

      const read = quiz.readAttempt(identity);
      expect(postMessage.mock.calls[1]?.[0]).toMatchObject({
        messageType: "assessment.quiz.readAttempt",
        payload: identity,
      });
      respond(0);
      expect(vi.getTimerCount()).toBe(1);
      respond(1);
      await expect(read).resolves.toEqual(outcome);
      expect(vi.getTimerCount()).toBe(0);

      const lostRead = expect(quiz.readAttempt(identity)).rejects.toBeInstanceOf(
        XBlockBridgeTimeoutError,
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await lostRead;

      postMessage.mockImplementationOnce(() => {
        throw new Error("send failed");
      });
      await expect(quiz.readAttempt(identity)).rejects.toBeInstanceOf(
        XBlockBridgeNotDispatchedError,
      );
      expect(vi.getTimerCount()).toBe(0);

      const destroyedRead = expect(quiz.readAttempt(identity)).rejects.toThrow("destroyed");
      bridge.destroy();
      await destroyedRead;
      expect(vi.getTimerCount()).toBe(0);
      expect(listener).toBeUndefined();
    } finally {
      bridge.destroy();
      vi.useRealTimers();
    }
  });

  it("rejects a successful handler response that omits canonical state", async () => {
    const bridge = new AssessmentBridge({
      "assessment.submit": { success: true, ...result },
    });
    const assessment = createXBlockRuntimePorts(bridge).assessment;

    await expect(
      assessment?.submit({
        problemId: "artifact:usage-v1/block:block_000001",
        targetId: "target_00001",
        interactionKind: "single-select",
        response: { kind: "single-select", optionId: "option_00001" },
        expectedAttemptNumber: 0,
      }),
    ).rejects.toThrow();
  });
});

describe("XBlock runtime learning event port", () => {
  it("accepts the exact canonical event once when the host root Activity IRI is supplied", async () => {
    const bridge = new AssessmentBridge({
      "learningEvents.accept": { success: true },
    });
    const learningEvents = createXBlockRuntimePorts(bridge, {
      rootActivityId: "https://scaffold.ac/xapi/activities/openedx/usage-v1",
    }).learningEvents;
    const event: LearningEvent = {
      id: "00000000-0000-4000-8000-000000000001",
      timestamp: "2026-07-27T12:00:00.000Z",
      verb: {
        id: "http://adlnet.gov/expapi/verbs/initialized",
        display: { en: "initialized" },
      },
      object: {
        objectType: "Activity",
        id: "https://scaffold.ac/xapi/activities/openedx/usage-v1",
      },
    };

    expect(learningEvents?.rootActivityId).toBe(
      "https://scaffold.ac/xapi/activities/openedx/usage-v1",
    );
    await expect(learningEvents?.accept(event)).resolves.toBeUndefined();
    expect(bridge.requests).toEqual([
      {
        type: "learningEvents.accept",
        payload: { event },
      },
    ]);
  });

  it("propagates rejected host acceptance", async () => {
    const bridge = new AssessmentBridge({
      "learningEvents.accept": { success: false, error: "learning event rejected" },
    });
    const learningEvents = createXBlockRuntimePorts(bridge, {
      rootActivityId: "https://scaffold.ac/xapi/activities/openedx/usage-v1",
    }).learningEvents;

    await expect(
      learningEvents?.accept({
        id: "00000000-0000-4000-8000-000000000001",
        timestamp: "2026-07-27T12:00:00.000Z",
        verb: {
          id: "http://adlnet.gov/expapi/verbs/initialized",
          display: { en: "initialized" },
        },
        object: {
          objectType: "Activity",
          id: "https://scaffold.ac/xapi/activities/openedx/usage-v1",
        },
      }),
    ).rejects.toThrow("learning event rejected");
  });

  it("omits learning events when no host root Activity IRI is supplied", () => {
    const bridge = new AssessmentBridge({});

    expect(createXBlockRuntimePorts(bridge).learningEvents).toBeUndefined();
  });
});

describe("XBlock media listing", () => {
  it("keeps valid rows alongside null, incomplete and unsupported media rows", async () => {
    const valid = { id: "diagram", url: "https://media.test/diagram", mediaType: "image" };
    const bridge = {
      request: vi.fn(async () => ({
        success: true,
        items: [null, { ...valid, mediaType: "invented" }, { id: "incomplete" }, valid],
      })),
      destroy() {},
      sendReady() {},
      reportHeight() {},
      requestHostScroll() {},
      reportDirty() {},
      reportFatalError() {},
    } satisfies XBlockInnerBridge;

    const media = createXBlockMediaPort(bridge);
    if (!media.list) throw new Error("Expected the XBlock media list port");
    await expect(media.list()).resolves.toEqual([
      { ...valid, fileName: "", mimeType: "", size: 0 },
    ]);
  });
});
