import { describe, expect, it, vi } from "vite-plus/test";

import {
  createXBlockAuthoringHostServices,
  createXBlockPreviewLearnerServices,
} from "./authoring-ports";
import { createXBlockLearnerHostServices, createXBlockRuntimePorts } from "./ports";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";
import { createXBlockArtifactPersistence } from "./artifact-persistence-port";
import type { XBlockBridgeRequestType } from "../bridge/protocol";

class RecordingBridge implements XBlockInnerBridge {
  constructor(
    private readonly revealHintResponse: unknown = {
      success: true,
      problem: {
        response: null,
        attemptNumber: 0,
        hintsShown: 1,
        checkResult: null,
        submitted: false,
        submissionResult: null,
      },
    },
  ) {}

  readonly requests: Array<{
    type: XBlockBridgeRequestType;
    payload: unknown;
  }> = [];

  destroy(): void {}
  requestHostScroll(): void {}

  request(type: XBlockBridgeRequestType, payload: unknown): Promise<unknown> {
    this.requests.push({ type, payload });
    if (type === "assessment.revealHint") {
      return Promise.resolve(this.revealHintResponse);
    }
    if (type === "assessment.revealAnswer") {
      return Promise.resolve({
        success: true,
        answerKey: {
          kind: "single-select",
          correctOptionId: "option_00001",
          feedbackByOptionId: {},
        },
      });
    }
    if (type === "persistence.createArtifact") {
      return Promise.resolve({
        success: true,
        artifact: {
          id: "usage-v1",
          title: "Scaffold",
        },
      });
    }
    if (type === "persistence.saveArtifact") {
      return Promise.resolve({
        success: true,
        artifactRevision: "revision-2",
      });
    }
    if (type === "publication.publish") {
      return Promise.resolve({
        success: true,
        publicationStatus: {
          currentArtifactRevision: "revision-2",
          publishedArtifactRevision: "revision-2",
          publishedAt: "2026-08-10T10:00:00Z",
        },
      });
    }
    if (type === "media.resolve") {
      return Promise.resolve({
        success: true,
        mediaId: "media-from-handler",
        url: "https://cdn.example/media-from-handler.png",
      });
    }
    if (type === "media.list") {
      return Promise.resolve({
        success: true,
        items: [],
      });
    }
    if (type === "media.upload") {
      return Promise.resolve({
        success: true,
        mediaId: "media-uploaded",
        url: "https://cdn.example/media-uploaded.png",
      });
    }
    if (type.startsWith("assessment.quiz.")) {
      return Promise.resolve({
        success: true,
        quizAttempt: {
          attemptId: "attempt-1",
          groupId: "artifact:usage-v1/group:quiz__000001",
          status: "in_progress",
          currentTargetId: "target_00001",
          submittedTargetIds: [],
          startedAt: "2026-06-27T10:00:00Z",
          finishedAt: null,
          expiresAt: null,
          score: null,
          successStatus: null,
          resultsByTargetId: {},
          answerReviewAuthorized: false,
        },
        problemsByTargetId: {},
      });
    }
    if (type.startsWith("assessment.")) {
      return Promise.resolve({
        success: true,
        problem: {
          response: { kind: "single-select", optionId: "option_00001" },
          attemptNumber: 1,
          hintsShown: 0,
          checkResult: null,
          submitted: true,
          submissionResult: {
            isCorrect: true,
            score: { scaled: 1, raw: 1, min: 0, max: 1 },
            feedback: null,
            items: {},
          },
        },
      });
    }
    if (type === "learnerActivity.load") {
      return Promise.resolve({
        snapshotVersion: 1,
        artifactId: "artifact-1",
        activities: {
          block_000001: {
            activityKind: "flashcard",
            data: { currentCardId: "card-1" },
            completed: false,
            updatedAt: "2026-06-25T18:00:00Z",
          },
        },
      });
    }
    if (type === "learnerActivity.save") {
      return Promise.resolve({
        activityKind: "flashcard",
        data: { currentCardId: "card-2" },
        completed: true,
        updatedAt: "2026-06-25T18:10:00Z",
      });
    }
    return Promise.resolve({});
  }

  sendReady(): void {}
  reportHeight(): void {}
  reportDirty(): void {}
  reportFatalError(): void {}
}

const assessmentArgs = {
  problemId: "artifact:usage-v1/block:block_000001",
  targetId: "target_00001",
  interactionKind: "single-select" as const,
  response: { kind: "single-select" as const, optionId: "option_00001" },
  expectedAttemptNumber: 0,
};
const publicationStatus = {
  currentArtifactRevision: "revision-1",
  publishedArtifactRevision: null,
  publishedAt: null,
};
const authoringOptions = { publicationStatus };

describe("XBlock assessment ports", () => {
  it("marks student assessment port as runtime and routes to learner handlers", async () => {
    const bridge = new RecordingBridge();
    const ports = createXBlockRuntimePorts(bridge);
    expect(ports).not.toHaveProperty("persistence");

    await expect(ports.assessment?.submit(assessmentArgs)).resolves.toEqual({
      problem: {
        response: { kind: "single-select", optionId: "option_00001" },
        attemptNumber: 1,
        hintsShown: 0,
        checkResult: null,
        submitted: true,
        submissionResult: {
          isCorrect: true,
          score: { scaled: 1, raw: 1, min: 0, max: 1 },
          feedback: null,
          items: {},
        },
      },
    });

    expect(ports.assessment?.type).toBe("runtime");
    expect(bridge.requests).toEqual([
      {
        type: "assessment.submit",
        payload: assessmentArgs,
      },
    ]);
  });

  it("unwraps and validates the authoritative learner hint count", async () => {
    const bridge = new RecordingBridge();
    const assessment = createXBlockRuntimePorts(bridge).assessment;
    const revealArgs = {
      problemId: "artifact:usage-v1/block:block_000001",
      targetId: "target_00001",
      interactionKind: "single-select" as const,
      hintsShown: 1,
    };

    await expect(assessment?.revealHint?.(revealArgs)).resolves.toMatchObject({
      problem: { hintsShown: 1 },
    });
    expect(bridge.requests).toEqual([
      {
        type: "assessment.revealHint",
        payload: revealArgs,
      },
    ]);
  });

  it("rejects failed and invalid learner hint handler responses", async () => {
    const revealArgs = {
      problemId: "artifact:usage-v1/block:block_000001",
      targetId: "target_00001",
      interactionKind: "single-select" as const,
      hintsShown: 1,
    };
    const failed = createXBlockRuntimePorts(
      new RecordingBridge({ success: false, error: "hint reveal denied" }),
    ).assessment;

    await expect(failed?.revealHint?.(revealArgs)).rejects.toThrow("hint reveal denied");

    for (const invalid of [-1, 1.5, "1", null]) {
      const assessment = createXBlockRuntimePorts(
        new RecordingBridge({
          success: true,
          problem: {
            response: null,
            attemptNumber: 0,
            hintsShown: invalid,
            checkResult: null,
            submitted: false,
            submissionResult: null,
          },
        }),
      ).assessment;
      await expect(assessment?.revealHint?.(revealArgs)).rejects.toThrow();
    }
  });

  it("wires quiz attempt lifecycle through XBlock learner handlers", async () => {
    const bridge = new RecordingBridge();
    const assessment = createXBlockRuntimePorts(bridge).assessment;

    if (!assessment?.quiz) {
      throw new Error("expected XBlock runtime quiz port");
    }

    const startArgs = {
      groupId: "artifact:usage-v1/group:quiz__000001",
    };
    const submitArgs = {
      attemptId: "attempt-1",
      groupId: "artifact:usage-v1/group:quiz__000001",
      targetId: "target_00001",
      response: { kind: "single-select" as const, optionId: "option_00001" },
      expectedAttemptNumber: 0,
    };
    const finishArgs = {
      attemptId: "attempt-1",
      groupId: "artifact:usage-v1/group:quiz__000001",
      responsesByTargetId: {
        target_00001: { kind: "single-select" as const, optionId: "option_00001" },
        target_00002: { kind: "single-select" as const, optionId: "option_00001" },
      },
    };
    const revealArgs = {
      attemptId: "attempt-1",
      groupId: "artifact:usage-v1/group:quiz__000001",
    };

    await assessment.quiz.startAttempt(startArgs);
    await assessment.quiz.submitQuestion(submitArgs);
    await assessment.quiz.finishAttempt(finishArgs);
    await assessment.quiz.revealAnswers?.(revealArgs);

    expect(bridge.requests).toEqual([
      {
        type: "assessment.quiz.startAttempt",
        payload: startArgs,
      },
      {
        type: "assessment.quiz.submitQuestion",
        payload: submitArgs,
      },
      {
        type: "assessment.quiz.finishAttempt",
        payload: finishArgs,
      },
      {
        type: "assessment.quiz.revealAnswers",
        payload: revealArgs,
      },
    ]);
  });

  it("wires the strict learner activity port through XBlock learner services", async () => {
    const bridge = new RecordingBridge();
    const services = createXBlockLearnerHostServices(bridge);

    await expect(services.learnerActivity?.load({ artifactId: "artifact-1" })).resolves.toEqual({
      snapshotVersion: 1,
      artifactId: "artifact-1",
      activities: {
        block_000001: {
          activityKind: "flashcard",
          data: { currentCardId: "card-1" },
          completed: false,
          updatedAt: "2026-06-25T18:00:00Z",
        },
      },
    });
    await expect(
      services.learnerActivity?.save({
        artifactId: "artifact-1",
        blockId: "block_000001",
        record: {
          activityKind: "flashcard",
          data: { currentCardId: "card-2" },
          completed: true,
        },
      }),
    ).resolves.toEqual({
      activityKind: "flashcard",
      data: { currentCardId: "card-2" },
      completed: true,
      updatedAt: "2026-06-25T18:10:00Z",
    });

    expect(bridge.requests).toEqual([
      {
        type: "learnerActivity.load",
        payload: { artifactId: "artifact-1" },
      },
      {
        type: "learnerActivity.save",
        payload: {
          artifactId: "artifact-1",
          blockId: "block_000001",
          record: {
            activityKind: "flashcard",
            data: { currentCardId: "card-2" },
            completed: true,
          },
        },
      },
    ]);
  });

  it("resolves preloaded runtime media before falling back to context-aware handler calls", async () => {
    const bridge = new RecordingBridge();
    const ports = createXBlockRuntimePorts(bridge, {
      mediaContext: "runtime",
      resolvedMedia: {
        "media-preloaded": "https://cdn.example/preloaded.png",
      },
    });

    await expect(ports.media?.resolve("media-preloaded")).resolves.toBe(
      "https://cdn.example/preloaded.png",
    );
    expect(bridge.requests).toEqual([]);

    await expect(ports.media?.resolve("media-missing")).resolves.toBe(
      "https://cdn.example/media-from-handler.png",
    );
    expect(ports.media?.context).toBe("runtime");
    expect(bridge.requests).toEqual([
      {
        type: "media.resolve",
        payload: {
          mediaId: "media-missing",
          context: "runtime",
        },
      },
    ]);
  });

  it("routes Studio media calls with authoring and preview contexts", async () => {
    const authoringBridge = new RecordingBridge();
    const authoringServices = createXBlockAuthoringHostServices(authoringBridge, authoringOptions);

    await expect(authoringServices.media?.resolve("media-authoring")).resolves.toBe(
      "https://cdn.example/media-from-handler.png",
    );
    expect(authoringServices.media?.context).toBe("authoring");
    expect(authoringBridge.requests).toEqual([
      {
        type: "media.resolve",
        payload: {
          mediaId: "media-authoring",
          context: "authoring",
        },
      },
    ]);

    const previewBridge = new RecordingBridge();
    const previewServices = createXBlockPreviewLearnerServices(previewBridge);

    await expect(previewServices.media?.resolve("media-preview")).resolves.toBe(
      "https://cdn.example/media-from-handler.png",
    );
    expect(previewServices.media?.context).toBe("preview");
    expect(previewBridge.requests).toEqual([
      {
        type: "media.resolve",
        payload: {
          mediaId: "media-preview",
          context: "preview",
        },
      },
    ]);
  });

  it("marks Studio assessment port as preview and routes to preview handlers", async () => {
    const bridge = new RecordingBridge();
    const services = createXBlockPreviewLearnerServices(bridge);
    const assessment = services.assessment;

    if (!assessment?.check || !assessment.revealAnswer) {
      throw new Error("expected Studio assessment preview port");
    }

    await assessment.check(assessmentArgs);
    await assessment.submit(assessmentArgs);
    await expect(assessment.revealAnswer(assessmentArgs)).resolves.toEqual({
      answerKey: {
        kind: "single-select",
        correctOptionId: "option_00001",
        feedbackByOptionId: {},
      },
    });

    expect(assessment.type).toBe("preview");
    expect(assessment.revealHint).toBeUndefined();
    expect(bridge.requests).toEqual([
      {
        type: "assessment.previewCheck",
        payload: assessmentArgs,
      },
      {
        type: "assessment.previewSubmit",
        payload: assessmentArgs,
      },
      {
        type: "assessment.revealAnswer",
        payload: assessmentArgs,
      },
    ]);
  });

  it("keeps artifact persistence on authoring host services", async () => {
    const bridge = new RecordingBridge();
    const services = createXBlockAuthoringHostServices(bridge, authoringOptions);
    const bundle = {
      artifact: {
        id: "artifact-1",
        title: "Scaffold",
        mode: "page" as const,
        content: {
          type: "doc",
          content: [
            {
              type: "plus_private_block",
              attrs: { id: "plusblock001", privateAnswer: "canonical-only" },
            },
          ],
        },
      },
    };

    const saved = await services.artifactPersistence.saveArtifact(bundle);
    expect(saved.isOk()).toBe(true);
    if (saved.isErr()) throw new Error("expected XBlock artifact save to succeed");
    expect(saved.value).toEqual({
      artifactRevision: "revision-2",
    });

    expect(bridge.requests).toEqual([
      {
        type: "persistence.saveArtifact",
        payload: { artifact: bundle.artifact },
      },
    ]);
    const loadedPublicationStatus = await services.learnerPublication.getStatus();
    expect(loadedPublicationStatus.isOk()).toBe(true);
    if (loadedPublicationStatus.isErr()) throw new Error("expected publication status to load");
    expect(loadedPublicationStatus.value).toBe(publicationStatus);
  });

  it.each([
    { error: "authoring permission required", reason: "forbidden" },
    { error: "artifact.title is required", reason: "invalid-payload" },
    { error: "artifact is too large to save", reason: "invalid-payload" },
  ])("returns an actionable XBlock Save failure for $error", async ({ error, reason }) => {
    const response = { success: false, error };
    const bridge: XBlockInnerBridge = {
      destroy() {},
      sendReady() {},
      reportHeight() {},
      requestHostScroll() {},
      reportDirty() {},
      reportFatalError() {},
      request: async () => response,
    };
    const result = await createXBlockArtifactPersistence(bridge).saveArtifact({
      artifact: {
        id: "artifact-1",
        title: "Scaffold",
        mode: "page",
        content: { type: "doc", content: [] },
      },
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected XBlock artifact save to fail");
    expect(result.error).toMatchObject({
      reason,
      artifactId: "artifact-1",
      cause: expect.objectContaining({ message: error, cause: response }),
    });
  });

  it.each([
    { success: false, error: "database write failed" },
    { success: false, error: "artifact.title is required by another operation" },
    { success: false },
    { success: true, artifactRevision: " " },
    { artifactRevision: "revision-2" },
    null,
  ])("keeps an unknown or malformed XBlock reply observable", async (response) => {
    const bridge = new RecordingBridge();
    vi.spyOn(bridge, "request").mockResolvedValueOnce(response);

    await expect(
      createXBlockArtifactPersistence(bridge).saveArtifact({
        artifact: {
          id: "artifact-1",
          title: "Scaffold",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    ).rejects.toMatchObject({ cause: response });
  });

  it("keeps unexpected XBlock persistence defects observable", async () => {
    const defect = new Error("broken XBlock bridge invariant");
    const bridge: XBlockInnerBridge = {
      destroy() {},
      sendReady() {},
      reportHeight() {},
      requestHostScroll() {},
      reportDirty() {},
      reportFatalError() {},
      request: async () => Promise.reject(defect),
    };

    await expect(
      createXBlockArtifactPersistence(bridge).saveArtifact({
        artifact: {
          id: "artifact-1",
          title: "Scaffold",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    ).rejects.toBe(defect);
  });

  it("gets authoring artifact metadata through the XBlock creation handler", async () => {
    const bridge = new RecordingBridge();
    const services = createXBlockAuthoringHostServices(bridge, authoringOptions);

    await expect(
      services.artifactCreation.createArtifactMetadata({ mode: "slideshow" }),
    ).resolves.toEqual({
      id: "usage-v1",
      title: "Scaffold",
    });

    expect(bridge.requests).toEqual([
      {
        type: "persistence.createArtifact",
        payload: { mode: "slideshow" },
      },
    ]);
  });

  it("routes blank creation through one Save and immediate Publish with the Save revision", async () => {
    const bridge = new RecordingBridge();
    const services = createXBlockAuthoringHostServices(bridge, authoringOptions);
    const metadata = await services.artifactCreation.createArtifactMetadata({ mode: "page" });
    const artifact = {
      id: metadata.id,
      title: metadata.title ?? "Untitled",
      mode: "page" as const,
      content: { type: "doc", content: [] },
    };

    const saved = await services.artifactPersistence.saveArtifact({ artifact });
    if (saved.isErr()) throw new Error("expected XBlock artifact save to succeed");
    const loadedPublicationStatus = await services.learnerPublication.getStatus();
    expect(loadedPublicationStatus.isOk()).toBe(true);
    if (loadedPublicationStatus.isErr()) throw new Error("expected publication status to load");
    expect(loadedPublicationStatus.value).toBe(publicationStatus);
    await services.learnerPublication.publish({
      sourceArtifactRevision: saved.value.artifactRevision,
      artifact: {
        id: artifact.id,
        title: artifact.title,
        mode: artifact.mode,
      },
      learnerContent: artifact.content,
      assessmentTargets: [],
      assessmentGroups: [],
    });

    expect(bridge.requests).toEqual([
      {
        type: "persistence.createArtifact",
        payload: { mode: "page" },
      },
      {
        type: "persistence.saveArtifact",
        payload: { artifact },
      },
      {
        type: "publication.publish",
        payload: expect.objectContaining({ sourceArtifactRevision: "revision-2" }),
      },
    ]);
  });
});
