// @vitest-environment jsdom

import type { AssessmentLearnerSnapshot, LearnerActivitySnapshot } from "@scaffold/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createXBlockBridgeFailureResponse, createXBlockBridgeRequest } from "./bridge/protocol";
import { readSupportedInitPayload } from "./inner/read-supported-init-payload";
import type { CreateIsolatedScaffoldFrameOptions } from "./outer/create-isolated-scaffold-frame";
import {
  createXBlockOuterBridge,
  type XBlockBridgeMessageListener,
  type XBlockOuterBridge,
} from "./outer/xblock-outer-bridge";
import { renderBlock as renderStudentBlock } from "./student-entry";
import { renderBlock as renderStudioBlock } from "./studio-entry";
import type { XBlockRuntime } from "./api";
import type { ScaffoldXBlockInnerInitPayload, ScaffoldXBlockOuterData } from "./types";

const frameHarness = vi.hoisted(() => {
  const state: {
    options: CreateIsolatedScaffoldFrameOptions<ScaffoldXBlockInnerInitPayload> | null;
    create: ReturnType<typeof vi.fn>;
  } = {
    options: null,
    create: vi.fn((options: CreateIsolatedScaffoldFrameOptions<ScaffoldXBlockInnerInitPayload>) => {
      state.options = options;
      return {
        iframe: document.createElement("iframe"),
        destroy: vi.fn(),
        isActive: () => true,
      };
    }),
  };
  return state;
});

vi.mock("./outer/create-isolated-scaffold-frame", () => ({
  createIsolatedScaffoldFrame: frameHarness.create,
}));

const data: ScaffoldXBlockOuterData = {
  innerUrl: "http://local.openedx.io/static/scaffold/student-inner.html",
  artifactAccess: {
    status: "supported",
    artifact: {
      id: "block-v1:course+run+type@scaffold+block@abc",
      title: "Scaffold",
      mode: "page",
    },
  },
  artifact: {
    id: "block-v1:course+run+type@scaffold+block@abc",
    title: "Scaffold",
    mode: "page",
    content: { type: "doc", content: [] },
  },
  learnerPublication: {
    status: "supported",
    learnerContent: { type: "doc", content: [] },
  },
  publicationStatus: {
    currentArtifactRevision: "revision-1",
    publishedArtifactRevision: "revision-1",
    publishedAt: "2026-08-09T10:00:00Z",
  },
};

const assessmentSnapshot: AssessmentLearnerSnapshot = {
  snapshotVersion: 2,
  artifactId: data.artifactAccess.artifact.id,
  problems: {
    "hotspot-target": {
      response: {
        kind: "spatial-hotspot",
        selections: [{ hotspotId: "hotspot-a", x: 24, y: 36 }],
      },
      attemptNumber: 2,
      hintsShown: 1,
      checkResult: null,
      submitted: false,
      submissionResult: null,
    },
  },
  quizzes: {
    "quiz-1": {
      attemptId: "attempt-1",
      status: "in_progress",
      currentTargetId: "hotspot-target",
      submittedTargetIds: [],
      startedAt: "2026-06-27T10:00:00Z",
      finishedAt: null,
      expiresAt: "2026-06-27T10:05:00Z",
      score: null,
      successStatus: null,
      resultsByTargetId: {},
      answerReviewAuthorized: false,
    },
  },
};

const learnerData: ScaffoldXBlockOuterData = {
  ...data,
  protocolVersion: 1,
  mediaContext: "runtime",
  resolvedMedia: {
    "media-1": "http://local.openedx.io/media/media-1.png",
  },
  assessmentSnapshot,
  learnerActivitySnapshot: {
    snapshotVersion: 1,
    artifactId: data.artifactAccess.artifact.id,
    activities: {
      "activity-1": {
        activityKind: "checklist",
        data: { checked: { "item-1": true } },
        completed: true,
        updatedAt: "2026-07-17T12:30:45Z",
      },
    },
  } satisfies LearnerActivitySnapshot,
};

beforeEach(() => {
  // Student mounts retry grade delivery even when the test only reads iframe options.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, deliveryStatus: null }),
    })),
  );
});

afterEach(() => {
  document.body.innerHTML = "";
  frameHarness.options = null;
  frameHarness.create.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("XBlock entry handler element routing", () => {
  it.each([
    ["studio", renderStudioEntry, "fR-ca", "de", ["it"], "es", "fr-CA"],
    ["student", renderStudentEntry, "en_US", "de", ["it"], "es", "de"],
    ["student", renderStudentEntry, "en_US", "", ["bad_tag", "it"], "es", "it"],
    ["studio", renderStudioEntry, "en_US", "", [], "es", "es"],
    ["student", renderStudentEntry, "en_US", "", [], "bad_tag", "en"],
  ] as const)(
    "resolves the locale for %s init",
    (view, render, explicit, html, preferences, preferred, expected) => {
      const lang = vi.spyOn(document.documentElement, "lang", "get").mockReturnValue(html);
      const languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(preferences);
      const language = vi.spyOn(navigator, "language", "get").mockReturnValue(preferred);
      try {
        render({ ...data, uiLocale: explicit });
        const payload = { ...capturedFrameOptions().initPayload };

        expect(payload).toMatchObject({
          uiLocaleCandidates: [explicit, html, ...preferences, preferred],
        });
        expect(readSupportedInitPayload(payload, view).uiLocale).toBe(expected);
        expect(
          readSupportedInitPayload({ ...payload, uiLocaleCandidates: { invalid: true } }, view)
            .uiLocale,
        ).toBe("en");
      } finally {
        lang.mockRestore();
        languages.mockRestore();
        language.mockRestore();
      }
    },
  );

  it("lets learner runtime height be driven by Scaffold content", () => {
    renderStudentEntry();

    expect(frameHarness.options).toMatchObject({
      minHeight: 0,
      title: "Scaffold content",
    });
  });

  it("keeps Studio iframe sizing on the modal wrapper", () => {
    renderStudioEntry();

    expect(frameHarness.options).not.toMatchObject({ minHeight: 0 });
    expect(frameHarness.options).toMatchObject({
      title: "Scaffold editor",
    });
  });

  it("passes the canonical learner snapshot unchanged into the student iframe", () => {
    renderStudentEntry(learnerData);

    const payload = capturedFrameOptions().initPayload;
    expect(payload).toMatchObject({
      view: "student",
      artifact: learnerData.artifact,
      protocolVersion: 1,
      mediaContext: "runtime",
      resolvedMedia: learnerData.resolvedMedia,
      initialLearnerState: {
        assessmentSnapshot,
        learnerActivitySnapshot: learnerData.learnerActivitySnapshot,
      },
    });
    expect(payload.initialLearnerState.assessmentSnapshot).toBe(assessmentSnapshot);
    expect(payload.initialLearnerState.learnerActivitySnapshot).toBe(
      learnerData.learnerActivitySnapshot,
    );
    expect("assessmentSnapshot" in payload).toBe(false);
    expect("learnerActivitySnapshot" in payload).toBe(false);
  });

  it("retries adapter grade delivery during learner bootstrap", async () => {
    const handlerUrl = vi.fn((_element: unknown, handlerName: string) => {
      return `http://local.openedx.io/handler/${handlerName}`;
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, deliveryStatus: "delivered" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { handlerElement } = renderEntry(renderStudentBlock, learnerData, { handlerUrl });

    await vi.waitFor(() => {
      expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "retry_assessment_grade_delivery");
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://local.openedx.io/handler/retry_assessment_grade_delivery",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ protocolVersion: 1 }),
      }),
    );
  });

  it("reports a grade retry rejection with its original cause and still serves learner requests", async () => {
    const defect = new Error("Grade delivery route unavailable");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const handlerUrl = vi.fn((_element: unknown, name: string) => `https://openedx.test/${name}`);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.endsWith("retry_assessment_grade_delivery")) throw defect;
          return { ok: true, json: async () => null };
        }),
      );
      renderEntry(renderStudentBlock, learnerData, { handlerUrl });
      const frame = responseBridge();
      capturedFrameOptions().onRequest(
        createXBlockBridgeRequest({
          sessionId: "session-1",
          requestId: "activity-load",
          type: "learnerActivity.load",
          payload: { artifactId: learnerData.artifactAccess.artifact.id },
        }),
        frame,
      );

      await vi.waitFor(() =>
        expect(frame.sendSuccessResponse).toHaveBeenCalledExactlyOnceWith({
          requestId: "activity-load",
          result: null,
        }),
      );
      capturedFrameOptions().onRequest(
        createXBlockBridgeRequest({
          sessionId: "session-1",
          requestId: "grade-submit",
          type: "assessment.submit",
          payload: {},
        }),
        frame,
      );
      await vi.waitFor(() =>
        expect(frame.sendFailureResponse).toHaveBeenCalledExactlyOnceWith({
          requestId: "grade-submit",
          error: expect.objectContaining({ code: "grade_delivery_unconfirmed" }),
        }),
      );
      expect(handlerUrl).not.toHaveBeenCalledWith(expect.anything(), "submit_assessment");
      expect(report).toHaveBeenCalledTimes(2);
      expect(report).toHaveBeenLastCalledWith(
        "Scaffold could not retry Open edX grade delivery",
        expect.objectContaining({ cause: defect }),
      );
    } finally {
      report.mockRestore();
    }
  });

  it.each(["assessment.submit", "assessment.quiz.readAttempt"] as const)(
    "denies %s for a withheld unsupported-format course",
    async (type) => {
      const handlerUrl = vi.fn((_element: unknown, handlerName: string) => {
        return `http://local.openedx.io/handler/${handlerName}`;
      });
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const refusedData: ScaffoldXBlockOuterData = {
        ...learnerData,
        artifactAccess: {
          status: "unsupported-core-format",
          artifact: learnerData.artifactAccess.artifact,
          documentVersion: 5,
          supportedVersion: 6,
        },
        artifact: null,
      };

      renderEntry(renderStudentBlock, refusedData, { handlerUrl });
      const options = capturedFrameOptions();
      const frame = responseBridge();
      options.onRequest(
        createXBlockBridgeRequest({
          requestId: "request-refused",
          sessionId: "session-1",
          type,
          payload: {},
        }),
        frame,
      );

      expect(options.initPayload.artifact).toBeNull();
      expect(options.initPayload.initialLearnerState).toEqual({});
      expect(handlerUrl).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(frame.sendSuccessResponse).not.toHaveBeenCalled();
      expect(frame.sendFailureResponse).toHaveBeenCalledWith({
        requestId: "request-refused",
        error: {
          code: "invalid_request",
          message: "Scaffold content access is unavailable.",
        },
      });
    },
  );

  it("waits for bootstrap grade retry before handling iframe requests", async () => {
    let finishRetry: (() => void) | undefined;
    const retryPending = new Promise<void>((resolve) => {
      finishRetry = resolve;
    });
    const handlerUrl = vi.fn((_element: unknown, handlerName: string) => {
      return `http://local.openedx.io/handler/${handlerName}`;
    });
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith("/retry_assessment_grade_delivery")) {
        return retryPending.then(() => ({
          ok: true,
          json: async () => ({ success: true, deliveryStatus: "delivered" }),
        }));
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ success: true }),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderEntry(renderStudentBlock, learnerData, { handlerUrl });
    const options = capturedFrameOptions();
    options.onRequest(
      createXBlockBridgeRequest({
        requestId: "request-1",
        sessionId: "session-1",
        type: "assessment.submit",
        payload: { response: { kind: "single-select", optionId: "a" } },
      }),
      responseBridge(),
    );

    await Promise.resolve();
    expect(handlerUrl).not.toHaveBeenCalledWith(expect.anything(), "submit_assessment");

    finishRetry?.();
    await vi.waitFor(() => {
      expect(handlerUrl).toHaveBeenCalledWith(expect.anything(), "submit_assessment");
    });
  });

  it.each(["confirmed", "rejected", "pending"] as const)(
    "bounds queued requests and handles a %s retry after the deadline per mount",
    async (settlement) => {
      vi.useFakeTimers();
      const report = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const success = { ok: true, json: async () => ({ success: true, deliveryStatus: null }) };
        let resolveRetry: ((response: typeof success) => void) | undefined;
        let rejectRetry: ((cause: Error) => void) | undefined;
        const retry = new Promise<typeof success>((resolve, reject) => {
          resolveRetry = resolve;
          rejectRetry = reject;
        });
        const handlerUrl = vi.fn(
          (_element: unknown, name: string) => `https://openedx.test/${name}`,
        );
        const retryFetch = vi
          .fn(() => Promise.resolve(success))
          .mockImplementationOnce(() => retry);
        vi.stubGlobal("fetch", (url: string) =>
          url.endsWith("/retry_assessment_grade_delivery")
            ? retryFetch()
            : Promise.resolve(success),
        );
        renderEntry(renderStudentBlock, learnerData, { handlerUrl });
        const firstMount = capturedFrameOptions();
        const frame = responseBridge();
        const gradeCommands = [
          "assessment.check",
          "assessment.submit",
          "assessment.quiz.startAttempt",
          "assessment.quiz.submitQuestion",
          "assessment.quiz.finishAttempt",
        ] as const;
        function request(
          options: ReturnType<typeof capturedFrameOptions>,
          type: (typeof gradeCommands)[number] | "learnerActivity.load",
          requestId: string = type,
        ) {
          options.onRequest(
            createXBlockBridgeRequest({ requestId, sessionId: "session-1", type, payload: {} }),
            frame,
          );
        }

        for (const type of gradeCommands) request(firstMount, type);
        request(firstMount, "learnerActivity.load");
        await vi.advanceTimersByTimeAsync(4_999);
        expect(handlerUrl).toHaveBeenCalledTimes(1);
        expect(frame.sendFailureResponse).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(frame.sendFailureResponse).toHaveBeenCalledTimes(gradeCommands.length);
        for (const type of gradeCommands) {
          expect(frame.sendFailureResponse).toHaveBeenCalledWith({
            requestId: type,
            error: {
              code: "grade_delivery_unconfirmed",
              message: expect.stringContaining("try again"),
            },
          });
        }
        expect(frame.sendSuccessResponse).toHaveBeenCalledExactlyOnceWith({
          requestId: "learnerActivity.load",
          result: await success.json(),
        });
        expect(handlerUrl).toHaveBeenCalledTimes(2);

        renderEntry(renderStudentBlock, learnerData, { handlerUrl });
        request(capturedFrameOptions(), "assessment.submit", "second-mount");
        await vi.advanceTimersByTimeAsync(0);
        expect(frame.sendSuccessResponse).toHaveBeenLastCalledWith({
          requestId: "second-mount",
          result: await success.json(),
        });
        request(firstMount, "assessment.submit", "still-pending");
        await vi.advanceTimersByTimeAsync(0);
        expect(frame.sendFailureResponse).toHaveBeenCalledTimes(gradeCommands.length + 1);

        const defect = new Error("late transport rejection");
        if (settlement === "confirmed") resolveRetry?.(success);
        if (settlement === "rejected") rejectRetry?.(defect);
        await vi.advanceTimersByTimeAsync(0);
        expect(handlerUrl).toHaveBeenCalledTimes(4);
        expect(retryFetch).toHaveBeenCalledTimes(2);

        request(firstMount, "assessment.submit", "fresh-request");
        await vi.advanceTimersByTimeAsync(0);
        if (settlement !== "pending") {
          expect(frame.sendSuccessResponse).toHaveBeenLastCalledWith({
            requestId: "fresh-request",
            result: await success.json(),
          });
          expect(handlerUrl).toHaveBeenCalledTimes(settlement === "rejected" ? 6 : 5);
        } else {
          expect(frame.sendFailureResponse).toHaveBeenCalledTimes(gradeCommands.length + 2);
          expect(handlerUrl).toHaveBeenCalledTimes(4);
        }
        if (settlement === "rejected") {
          expect(report).toHaveBeenCalledExactlyOnceWith(
            "Scaffold could not retry Open edX grade delivery",
            expect.objectContaining({ cause: defect }),
          );
        }
      } finally {
        report.mockRestore();
      }
    },
  );

  it("keeps learner user-state out of the Studio iframe init payload", () => {
    renderStudioEntry(learnerData);

    const payload = capturedFrameOptions().initPayload;
    expect(payload).toMatchObject({
      view: "studio",
      artifact: learnerData.artifact,
      protocolVersion: 1,
      mediaContext: "runtime",
      resolvedMedia: learnerData.resolvedMedia,
      initialLearnerState: {},
    });
    expect(payload.initialLearnerState).toEqual({});
    expect("assessmentSnapshot" in payload.initialLearnerState).toBe(false);
  });

  it("uses the original Open edX element for student handler URLs", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudentBlock, {
      type: "assessment.submit",
      payload: { response: { kind: "single-select", optionId: "a" } },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "submit_assessment");
  });

  it("routes learner hint reveals to the persistent XBlock handler", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudentBlock, {
      type: "assessment.revealHint",
      payload: {
        problemId: "artifact:usage-v1/block:mcq-1",
        targetId: "mcq-1",
        interactionKind: "single-select",
        hintsShown: 1,
      },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "reveal_hint");
  });

  it.each([
    ["assessment.quiz.startAttempt", "start_quiz_attempt"],
    ["assessment.quiz.submitQuestion", "submit_quiz_question"],
    ["assessment.quiz.finishAttempt", "finish_quiz_attempt"],
    ["assessment.quiz.revealAnswers", "reveal_quiz_answers"],
  ] as const)("unscopes %s requests for the XBlock handler", async (type, handlerName) => {
    const scopedGroupId = `artifact:${encodeURIComponent(data.artifactAccess.artifact.id)}/group:quiz-1`;
    const { handlerUrl, handlerElement, fetchMock } = await renderAndRequest(
      renderStudentBlock,
      {
        type,
        payload: { groupId: scopedGroupId },
      },
      {
        success: true,
        quizAttempt: { groupId: "quiz-1" },
      },
    );

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, handlerName);
    expect(fetchMock).toHaveBeenCalledWith(
      `http://local.openedx.io/handler/${handlerName}`,
      expect.objectContaining({
        body: JSON.stringify({ groupId: "quiz-1", protocolVersion: 1 }),
      }),
    );
  });

  it("restores the scoped quiz group id returned to the learner runtime", async () => {
    const scopedGroupId = `artifact:${encodeURIComponent(data.artifactAccess.artifact.id)}/group:quiz-1`;
    const { frame } = await renderAndRequest(
      renderStudentBlock,
      {
        type: "assessment.quiz.startAttempt",
        payload: { groupId: scopedGroupId },
      },
      {
        success: true,
        quizAttempt: { groupId: "quiz-1" },
      },
    );

    expect(frame.sendSuccessResponse).toHaveBeenCalledWith({
      requestId: "request-1",
      result: {
        success: true,
        quizAttempt: { groupId: scopedGroupId },
      },
    });
  });

  it.each(["attempt-1", "other"])("verifies Quiz status identity for %s", async (responseId) => {
    const groupId = `artifact:${encodeURIComponent(data.artifactAccess.artifact.id)}/group:quiz-1`;
    const { handlerUrl, handlerElement, fetchMock, frame } = await renderAndRequest(
      renderStudentBlock,
      { type: "assessment.quiz.readAttempt", payload: { groupId, attemptId: "attempt-1" } },
      { success: true, quizAttempt: { groupId: "quiz-1", attemptId: responseId } },
      responseId === "attempt-1" ? "success" : "failure",
    );
    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "read_quiz_attempt");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://local.openedx.io/handler/read_quiz_attempt",
      expect.objectContaining({
        body: JSON.stringify({ groupId: "quiz-1", attemptId: "attempt-1", protocolVersion: 1 }),
      }),
    );
    if (responseId === "attempt-1") {
      expect(frame.sendSuccessResponse).toHaveBeenCalledWith({
        requestId: "request-1",
        result: { success: true, quizAttempt: { groupId, attemptId: responseId } },
      });
    } else {
      expect(frame.sendFailureResponse).toHaveBeenCalledWith({
        requestId: "request-1",
        error: {
          code: "invalid_request",
          message: "XBlock bridge request failed.",
        },
      });
    }
  });

  it("routes strict learner activity loads to the snapshot handler", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudentBlock, {
      type: "learnerActivity.load",
      payload: { artifactId: data.artifactAccess.artifact.id },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "load_learner_activity");
  });

  it("routes strict learner activity saves to the snapshot handler", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudentBlock, {
      type: "learnerActivity.save",
      payload: {
        artifactId: data.artifactAccess.artifact.id,
        blockId: "flashcard-1",
        record: {
          activityKind: "flashcard",
          data: { currentCardId: "card-2" },
          completed: true,
        },
      },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "save_learner_activity");
  });

  it("uses the original Open edX element for Studio handler URLs", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudioBlock, {
      type: "media.resolve",
      payload: { mediaId: "asset-1", context: "authoring" },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "resolve_media");
  });

  it("renders a withheld Studio artifact when Python supplies no publication status", () => {
    renderStudioEntry({
      ...data,
      artifactAccess: { status: "invalid", artifact: data.artifactAccess.artifact },
      artifact: null,
      publicationStatus: null,
    });
    expect(capturedFrameOptions().initPayload).toMatchObject({
      artifactAccess: { status: "invalid" },
      artifact: null,
    });
  });

  it.each([
    ["persistence.saveArtifact", "authoring permission required"],
    ["publication.publish", "stale-artifact-revision"],
  ] as const)("passes %s refusals through as handler data", async (type, error) => {
    const response = { success: false, error };
    const { frame } = await renderAndRequest(renderStudioBlock, { type, payload: {} }, response);
    expect(frame.sendSuccessResponse).toHaveBeenCalledExactlyOnceWith({
      requestId: "request-1",
      result: response,
    });
  });

  describe.each([
    ["Studio", renderStudioBlock],
    ["learner", renderStudentBlock],
  ] as const)("%s outer bridge failures", (_view, renderBlock) => {
    const privateBody = { error: "private server detail", document: "private document" };
    const parseError = new SyntaxError("Invalid JSON near private document");
    const rejection = new Error("private transport detail");
    it.each([
      {
        kind: "HTTP failure",
        response: async () => ({ ok: false, status: 500, json: async () => privateBody }),
        message: "XBlock handler failed: resolve_media",
        cause: privateBody,
      },
      {
        kind: "JSON rejection",
        response: async () => ({ ok: true, json: async () => Promise.reject(parseError) }),
        message: "XBlock handler returned invalid JSON: resolve_media",
        cause: parseError,
      },
      {
        kind: "fetch rejection",
        response: async () => Promise.reject(rejection),
        message: "XBlock bridge request failed.",
        cause: rejection,
      },
    ])("reports the local $kind and sends a safe failure", async ({ response, message, cause }) => {
      const report = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        vi.stubGlobal(
          "fetch",
          vi.fn(async (url: string) =>
            url.endsWith("retry_assessment_grade_delivery")
              ? { ok: true, json: async () => ({ success: true, deliveryStatus: null }) }
              : response(),
          ),
        );
        renderEntry(renderBlock);
        const options = capturedFrameOptions();
        const postMessage = vi.fn();
        const origin = "https://scaffold.test";
        const source = {};
        const addMessageListener = vi.fn<(listener: XBlockBridgeMessageListener) => void>();
        const frame = createXBlockOuterBridge({
          sessionId: options.sessionId,
          expectedInnerOrigin: origin,
          expectedInnerSource: source,
          innerWindow: { postMessage },
          messageHost: { addMessageListener, removeMessageListener: vi.fn() },
          initPayload: options.initPayload,
          onRequest: (request) => options.onRequest(request, frame),
        });
        const receive = addMessageListener.mock.calls[0]?.[0];
        if (!receive) throw new Error("Expected the outer bridge message listener");
        receive({
          origin,
          source,
          data: createXBlockBridgeRequest({
            requestId: "request-failed",
            sessionId: options.sessionId,
            type: "media.resolve",
            payload: { mediaId: "asset-1" },
          }),
        });

        await vi.waitFor(() =>
          expect(postMessage).toHaveBeenCalledExactlyOnceWith(
            createXBlockBridgeFailureResponse({
              sessionId: options.sessionId,
              requestId: "request-failed",
              error: { code: "invalid_request", message },
            }),
            origin,
          ),
        );
        expect(report).toHaveBeenCalledOnce();
        const reported = report.mock.calls[0]?.[1];
        expect(reported).toBeInstanceOf(Error);
        if (!(reported instanceof Error)) throw new Error("Expected the local handler error");
        expect(reported.message).toBe(message);
        expect(reported.cause).toBe(cause);
        expect(Object.getOwnPropertyDescriptor(reported, "cause")).toMatchObject({
          enumerable: false,
        });
        expect(JSON.stringify(reported)).not.toContain("private");
      } finally {
        report.mockRestore();
      }
    });
  });

  it("routes Studio artifact creation to the XBlock creation handler", async () => {
    const { handlerUrl, handlerElement } = await renderAndRequest(renderStudioBlock, {
      type: "persistence.createArtifact",
      payload: { mode: "page" },
    });

    expect(handlerUrl).toHaveBeenCalledWith(handlerElement, "create_artifact");
  });
});

function renderStudentEntry(entryData: ScaffoldXBlockOuterData = data) {
  return renderEntry(renderStudentBlock, entryData);
}

function renderStudioEntry(entryData: ScaffoldXBlockOuterData = data) {
  return renderEntry(renderStudioBlock, entryData);
}

function renderEntry(
  renderBlock: (
    mountElement: Element,
    data: ScaffoldXBlockOuterData,
    runtime: XBlockRuntime,
    handlerElement: unknown,
  ) => void,
  entryData: ScaffoldXBlockOuterData = data,
  runtime: XBlockRuntime = {
    handlerUrl: vi.fn((_element: unknown, handlerName: string) => {
      return `http://local.openedx.io/handler/${handlerName}`;
    }),
  },
) {
  const mountElement = document.createElement("div");
  const handlerElement = { openedxElement: true };
  document.body.append(mountElement);

  renderBlock(mountElement, entryData, runtime, handlerElement);

  return { mountElement, handlerElement, runtime };
}

async function renderAndRequest(
  renderBlock: (
    mountElement: Element,
    data: ScaffoldXBlockOuterData,
    runtime: XBlockRuntime,
    handlerElement: unknown,
  ) => void,
  request: {
    type: Parameters<typeof createXBlockBridgeRequest>[0]["type"];
    payload: unknown;
  },
  response: unknown = { success: true },
  expected: "success" | "failure" = "success",
) {
  const handlerUrl = vi.fn((_element: unknown, handlerName: string) => {
    return `http://local.openedx.io/handler/${handlerName}`;
  });
  const runtime: XBlockRuntime = { handlerUrl };
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url.endsWith("retry_assessment_grade_delivery")
        ? { success: true, deliveryStatus: null }
        : response,
  }));
  vi.stubGlobal("fetch", fetchMock);

  const { mountElement, handlerElement } = renderEntry(renderBlock, data, runtime);

  expect(runtime.element).toBe(handlerElement);
  const options = capturedFrameOptions();
  expect(options.container).toBe(mountElement);

  const frame = responseBridge();
  options.onRequest(
    createXBlockBridgeRequest({
      requestId: "request-1",
      sessionId: "session-1",
      type: request.type,
      payload: request.payload,
    }),
    frame,
  );

  const [reply, unexpectedReply] =
    expected === "success"
      ? [frame.sendSuccessResponse, frame.sendFailureResponse]
      : [frame.sendFailureResponse, frame.sendSuccessResponse];
  await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
  expect(unexpectedReply).not.toHaveBeenCalled();

  return { handlerUrl, handlerElement, fetchMock, frame };
}

function capturedFrameOptions() {
  const options = frameHarness.options;
  if (!options?.onRequest) throw new Error("Expected an XBlock frame with request routing");
  return { ...options, onRequest: options.onRequest };
}

function responseBridge() {
  return {
    destroy: vi.fn(),
    sendRequest: vi.fn(),
    sendSuccessResponse: vi.fn(),
    sendFailureResponse: vi.fn(),
  } satisfies XBlockOuterBridge;
}
