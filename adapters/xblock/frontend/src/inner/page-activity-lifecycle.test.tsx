// @vitest-environment jsdom

import { requirePresent } from "../test-support/require-present";
import {
  AssessmentTargetContractSchema,
  LearnerActivityRecordSchema,
  ScaffoldArtifactSchema,
  ScaffoldDocumentContentSchema,
  type AssessmentLearnerSnapshot,
  type LearnerActivityRecord,
  type LearnerActivitySnapshot,
} from "@scaffold/contracts";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import type { ScaffoldArtifact, ScaffoldDocumentContent } from "@scaffold/core/format";
import type { LearnerPublicationPayload, LearnerPublicationStatus } from "@scaffold/core/ports";
import { createElement, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createXBlockBridgeLifecycleMessage,
  isRecord,
  type XBlockBridgeRequestType,
} from "../bridge/protocol";
import { createIsolatedScaffoldFrame } from "../outer/create-isolated-scaffold-frame";
import {
  ACTIVITY_FIXTURE_IDS,
  ACTIVITY_FIXTURE_MISSING_MEDIA_ID,
  ACTIVITY_FIXTURE_SECRET_FEEDBACK,
  ACTIVITY_FIXTURE_SURFACE_VARIANT,
  createActivityFixtureContent,
  createMultiCopyActivityFixtureContent,
} from "../test-support/activity-fixture";
import type { ScaffoldXBlockInnerInitPayload } from "../types";
import { createXBlockAuthoringHostServices } from "./authoring-ports";
import { createXBlockMediaPort } from "./media-port";
import { installWheelScrollForwarding } from "./mount-inner-lifecycle";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";
import { XBlockStudentApp } from "./XBlockStudentApp";
import { XBlockStudioApp } from "./XBlockStudioApp";

const ARTIFACT_ID = "block-v1:TestOrg+CS101+2026+type@scaffold+block@act1";

const mountedRoots: Root[] = [];

afterEach(() => {
  while (mountedRoots.length > 0) {
    mountedRoots.pop()?.unmount();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

type PublishedAssessmentTarget = LearnerPublicationPayload["assessmentTargets"][number];

interface DeferredSettlement<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): DeferredSettlement<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface DeferredActivitySaveRequest {
  readonly blockId: string;
  readonly record: Omit<LearnerActivityRecord, "updatedAt">;
}

interface DeferredActivitySaveGate {
  readonly called: Promise<DeferredActivitySaveRequest>;
  commit(): void;
  reject(error: Error): void;
}

interface DeferredAssessmentSubmitRequest {
  readonly targetId: string;
  readonly response: { readonly kind: "single-select"; readonly optionId: string };
  readonly expectedAttemptNumber: number;
}

type DeferredAssessmentSubmitResolution =
  | { readonly kind: "commit" }
  | { readonly kind: "handler-error"; readonly error: string };

interface DeferredAssessmentSubmitGate {
  readonly called: Promise<DeferredAssessmentSubmitRequest>;
  commit(): void;
  failWithHandlerError(error: string): void;
  reject(error: Error): void;
}

interface StoredXBlockHostState {
  authorArtifact: ScaffoldArtifact | null;
  currentRevision: string;
  publishedRevision: string | null;
  publishedAt: string | null;
  publishedLearnerContent: ScaffoldDocumentContent | null;
  assessmentTargets: PublishedAssessmentTarget[];
  learnerActivityByUser: Map<string, LearnerActivitySnapshot>;
  assessmentByUser: Map<string, AssessmentLearnerSnapshot>;
  nextTimestampIndex: number;
  failMissingMedia: boolean;
}

function createXBlockHostHarness(
  initialArtifact: ScaffoldArtifact | null,
  options: {
    readonly failMissingMedia?: boolean;
    readonly resolveMedia?: (mediaId: string) => Promise<string>;
  } = {},
) {
  let activeLearnerId = "learner-a";
  const state: StoredXBlockHostState = {
    authorArtifact: initialArtifact ? structuredClone(initialArtifact) : null,
    currentRevision: "rev-xblock-1",
    publishedRevision: null,
    publishedAt: null,
    publishedLearnerContent: null,
    assessmentTargets: [],
    learnerActivityByUser: new Map(),
    assessmentByUser: new Map(),
    nextTimestampIndex: 0,
    failMissingMedia: options.failMissingMedia ?? false,
  };

  const requests: Array<{ type: XBlockBridgeRequestType; payload: unknown }> = [];
  const activitySaveQueue: Array<{
    readonly notifyCalled: (request: DeferredActivitySaveRequest) => void;
    readonly settlement: DeferredSettlement<void>;
  }> = [];
  const assessmentSubmitQueue: Array<{
    readonly notifyCalled: (request: DeferredAssessmentSubmitRequest) => void;
    readonly settlement: DeferredSettlement<DeferredAssessmentSubmitResolution>;
  }> = [];

  const getLearnerActivity = (userId: string): LearnerActivitySnapshot => {
    const existing = state.learnerActivityByUser.get(userId);
    if (existing) return structuredClone(existing);
    const empty: LearnerActivitySnapshot = {
      snapshotVersion: 1,
      artifactId: ARTIFACT_ID,
      activities: {},
    };
    state.learnerActivityByUser.set(userId, empty);
    return structuredClone(empty);
  };

  const getAssessmentSnapshot = (userId: string): AssessmentLearnerSnapshot => {
    const existing = state.assessmentByUser.get(userId);
    if (existing) return structuredClone(existing);
    const empty: AssessmentLearnerSnapshot = {
      snapshotVersion: 2,
      artifactId: ARTIFACT_ID,
      problems: {},
      quizzes: {},
    };
    state.assessmentByUser.set(userId, empty);
    return structuredClone(empty);
  };

  const publicationStatus = (): LearnerPublicationStatus => ({
    currentArtifactRevision: state.currentRevision,
    publishedArtifactRevision: state.publishedRevision,
    publishedAt: state.publishedAt,
  });

  const bridge: XBlockInnerBridge = {
    destroy() {},
    sendReady() {},
    reportHeight() {},
    requestHostScroll() {},
    reportDirty() {},
    reportFatalError() {},
    async request(type: XBlockBridgeRequestType, payload: unknown): Promise<unknown> {
      requests.push({ type, payload: structuredClone(payload) });

      if (type === "persistence.createArtifact") {
        return {
          success: true,
          artifact: { id: ARTIFACT_ID, title: "Activity fixture" },
        };
      }

      if (type === "persistence.saveArtifact") {
        if (!isRecord(payload)) throw new Error("Expected an artifact save request");
        state.authorArtifact = ScaffoldArtifactSchema.parse(payload.artifact);
        state.currentRevision = `rev-xblock-${requests.length + 1}`;
        return {
          success: true,
          artifactRevision: state.currentRevision,
        };
      }

      if (type === "publication.publish") {
        if (
          !isRecord(payload) ||
          typeof payload.sourceArtifactRevision !== "string" ||
          !Array.isArray(payload.assessmentTargets)
        ) {
          throw new Error("Expected a publication request");
        }
        if (payload.sourceArtifactRevision !== state.currentRevision) {
          return { success: false, error: "stale-artifact-revision" };
        }
        state.publishedLearnerContent = ScaffoldDocumentContentSchema.parse(payload.learnerContent);
        state.assessmentTargets = payload.assessmentTargets.map((target: unknown) =>
          AssessmentTargetContractSchema.parse(target),
        );
        state.publishedRevision = payload.sourceArtifactRevision;
        state.publishedAt = "2026-12-27T08:00:00Z";
        return {
          success: true,
          publicationStatus: publicationStatus(),
        };
      }

      if (type === "learnerActivity.load") {
        return getLearnerActivity(activeLearnerId);
      }

      if (type === "learnerActivity.save") {
        if (
          !isRecord(payload) ||
          payload.artifactId !== ARTIFACT_ID ||
          typeof payload.blockId !== "string" ||
          !isRecord(payload.record)
        ) {
          throw new Error("Expected a learner activity save request");
        }
        const record = LearnerActivityRecordSchema.parse({ ...payload.record, updatedAt: null });
        const { blockId } = payload;
        const gate = activitySaveQueue.shift();
        if (gate) {
          gate.notifyCalled({ blockId, record: structuredClone(record) });
          await gate.settlement.promise;
        }
        const timestamp = `2026-12-27T08:02:${String(state.nextTimestampIndex).padStart(2, "0")}Z`;
        state.nextTimestampIndex += 1;
        const authoritativeRecord: LearnerActivityRecord = {
          ...record,
          updatedAt: timestamp,
        };
        const snapshot = getLearnerActivity(activeLearnerId);
        snapshot.activities[blockId] = authoritativeRecord;
        state.learnerActivityByUser.set(activeLearnerId, snapshot);
        return authoritativeRecord;
      }

      if (type === "assessment.submit") {
        if (
          !isRecord(payload) ||
          typeof payload.targetId !== "string" ||
          typeof payload.expectedAttemptNumber !== "number" ||
          !isRecord(payload.response) ||
          payload.response.kind !== "single-select" ||
          typeof payload.response.optionId !== "string"
        ) {
          throw new Error("Expected a single-select assessment request");
        }
        const { targetId, expectedAttemptNumber } = payload;
        const response = { kind: "single-select", optionId: payload.response.optionId } as const;
        const gate = assessmentSubmitQueue.shift();
        if (gate) {
          gate.notifyCalled({
            targetId,
            response: structuredClone(response),
            expectedAttemptNumber,
          });
          const resolution = await gate.settlement.promise;
          if (resolution.kind === "handler-error") {
            return { success: false, error: resolution.error };
          }
        }
        const target = state.assessmentTargets.find((item) => item.targetId === targetId);
        if (!target || target.assessment.kind !== "single-select") {
          return { success: false, error: "problem not found" };
        }
        const isCorrect = response.optionId === target.assessment.correctOptionId;
        const maxPoints = target.settings.points ?? 1;
        const rawScore = isCorrect ? maxPoints : 0;
        const includeAuthoredFeedback = target.settings.showAnswer === true;
        const feedback = includeAuthoredFeedback
          ? (target.assessment.summaryFeedback ?? null)
          : null;
        const snapshot = getAssessmentSnapshot(activeLearnerId);
        const previous = snapshot.problems[targetId];
        const attemptNumber = (previous?.attemptNumber ?? 0) + 1;
        const problem = {
          response: response,
          attemptNumber,
          hintsShown: previous?.hintsShown ?? 0,
          checkResult: previous?.checkResult ?? null,
          submitted: true as const,
          submissionResult: {
            isCorrect,
            score: {
              scaled: isCorrect ? 1 : 0,
              raw: rawScore,
              min: 0,
              max: maxPoints,
            },
            feedback,
            items: {},
          },
        };
        snapshot.problems[targetId] = problem;
        state.assessmentByUser.set(activeLearnerId, snapshot);
        return { success: true, problem };
      }

      if (type === "media.resolve") {
        if (!isRecord(payload) || typeof payload.mediaId !== "string")
          throw new Error("Expected a media resolve request");
        const { mediaId } = payload;
        if (options.resolveMedia) {
          const url = await options.resolveMedia(mediaId);
          return {
            success: true,
            mediaId: mediaId,
            url,
          };
        }
        if (state.failMissingMedia && mediaId === ACTIVITY_FIXTURE_MISSING_MEDIA_ID) {
          return { success: false, error: "media could not be resolved" };
        }
        return {
          success: true,
          mediaId: mediaId,
          url: `https://lms.example/asset-v1:TestOrg+CS101+2026+type@asset+block@${mediaId}`,
        };
      }

      if (type === "learningEvents.accept") {
        return { success: true };
      }

      throw new Error(`Unexpected XBlock bridge request: ${type}`);
    },
  };

  const studioPayload = (): ScaffoldXBlockInnerInitPayload => ({
    view: "studio",
    artifactAccess: {
      status: "supported",
      artifact: {
        id: ARTIFACT_ID,
        title: state.authorArtifact?.title ?? "Activity fixture",
        mode: "page",
      },
    },
    artifact: state.authorArtifact
      ? structuredClone(state.authorArtifact)
      : { id: ARTIFACT_ID, title: "Activity fixture", mode: "page", content: null },
    initialLearnerState: {},
    learnerPublication: {
      status: "invalid",
      issues: [{ code: "studio", message: "Not a learner view.", path: [] }],
    },
    publicationStatus: publicationStatus(),
  });

  const studentPayload = (): ScaffoldXBlockInnerInitPayload => {
    if (!state.publishedLearnerContent) {
      throw new Error("Expected published learner content before mounting student view.");
    }
    return {
      view: "student",
      artifactAccess: {
        status: "supported",
        artifact: {
          id: ARTIFACT_ID,
          title: state.authorArtifact?.title ?? "Activity fixture",
          mode: "page",
        },
      },
      artifact: {
        id: ARTIFACT_ID,
        title: state.authorArtifact?.title ?? "Activity fixture",
        mode: "page",
        content: null,
      },
      initialLearnerState: {
        assessmentSnapshot: getAssessmentSnapshot(activeLearnerId),
        learnerActivitySnapshot: getLearnerActivity(activeLearnerId),
      },
      learnerPublication: {
        status: "supported",
        learnerContent: structuredClone(state.publishedLearnerContent),
      },
      mediaContext: "runtime",
      resolvedMedia: {},
    };
  };

  return {
    state,
    requests,
    bridge,
    studioPayload,
    studentPayload,
    setActiveLearner(userId: string) {
      activeLearnerId = userId;
    },
    deferNextActivitySave(): DeferredActivitySaveGate {
      const called = createDeferred<DeferredActivitySaveRequest>();
      const settlement = createDeferred<void>();
      activitySaveQueue.push({ notifyCalled: called.resolve, settlement });
      return {
        called: called.promise,
        commit() {
          settlement.resolve(undefined);
        },
        reject(error: Error) {
          settlement.reject(error);
        },
      };
    },
    deferNextAssessmentSubmit(): DeferredAssessmentSubmitGate {
      const called = createDeferred<DeferredAssessmentSubmitRequest>();
      const settlement = createDeferred<DeferredAssessmentSubmitResolution>();
      assessmentSubmitQueue.push({ notifyCalled: called.resolve, settlement });
      return {
        called: called.promise,
        commit() {
          settlement.resolve({ kind: "commit" });
        },
        failWithHandlerError(error: string) {
          settlement.resolve({ kind: "handler-error", error });
        },
        reject(error: Error) {
          settlement.reject(error);
        },
      };
    },
  };
}

function mountElement(node: ReactElement): {
  container: HTMLDivElement;
  unmount: () => void;
} {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mountedRoots.push(root);
  flushSync(() => root.render(node));
  return {
    container,
    unmount() {
      root.unmount();
      container.remove();
    },
  };
}

function findButton(container: ParentNode, pattern: RegExp): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => {
      const label = button.getAttribute("aria-label") ?? button.textContent ?? "";
      return pattern.test(label.trim());
    }) ?? null
  );
}

describe("XBlock RIZ-627 A3 page-activity (Flashcards + MCQ) integration", () => {
  it("enables Activity creation in Studio and publishes/reopens the Flashcards + MCQ fixture without leaking answer keys", async () => {
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application);

    const blankHarness = createXBlockHostHarness(null);
    const blankView = mountElement(
      createElement(XBlockStudioApp, {
        data: blankHarness.studioPayload(),
        bridge: blankHarness.bridge,
      }),
    );

    await vi.waitFor(() => {
      expect(findButton(blankView.container, /^Create Flashcards activity$/)).not.toBeNull();
      expect(findButton(blankView.container, /^Create Multiple choice activity$/)).not.toBeNull();
    });
    blankView.unmount();

    const harness = createXBlockHostHarness({
      id: ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
      content: fixture.content,
    });
    const studioView = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );

    await vi.waitFor(
      () => {
        const publishBtn = findButton(studioView.container, /^Publish$/i);
        expect(publishBtn).not.toBeNull();
        expect(publishBtn?.disabled).toBe(false);
      },
      { timeout: 3_000 },
    );
    requirePresent(findButton(studioView.container, /^Publish$/i)).click();

    await vi.waitFor(() => {
      expect(harness.state.publishedLearnerContent).not.toBeNull();
    });

    const publishedLearnerJson = JSON.stringify(harness.state.publishedLearnerContent);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_SURFACE_VARIANT);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_IDS.mcq);
    expect(publishedLearnerJson).not.toContain("correctOptionId");
    expect(publishedLearnerJson).not.toContain("feedbackByOptionId");
    expect(publishedLearnerJson).not.toContain("summaryFeedback");
    expect(publishedLearnerJson).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);

    expect(harness.state.assessmentTargets).toHaveLength(1);
    expect(harness.state.assessmentTargets[0]).toMatchObject({
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      settings: {
        showAnswer: false,
      },
      assessment: {
        kind: "single-select",
        correctOptionId: fixture.mcqCorrectOptionId,
      },
    });
    expect(JSON.stringify(harness.state.assessmentTargets[0]?.assessment)).toContain(
      ACTIVITY_FIXTURE_SECRET_FEEDBACK,
    );

    studioView.unmount();

    // Reopen Studio on the published page-activity.
    const reopenedStudio = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      expect(
        reopenedStudio.container.querySelector('[data-surface-variant="page-activity"]'),
      ).not.toBeNull();
    });
    expect(reopenedStudio.container.querySelector('[data-node="flashcard"]')).not.toBeNull();
    expect(reopenedStudio.container.querySelector('[data-node="mcq"]')).not.toBeNull();
    reopenedStudio.unmount();
  });

  it("embeds without extra navigation, preserves focus, grades server-side, completes, resumes, and isolates learners", async () => {
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application);
    const harness = createXBlockHostHarness({
      id: ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
      content: fixture.content,
    });

    // Publish through XBlockStudioApp.
    const studioView = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const btn = findButton(studioView.container, /^Publish$/i);
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(false);
    });
    requirePresent(findButton(studioView.container, /^Publish$/i)).click();
    await vi.waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    studioView.unmount();

    // Learner A mounts XBlockStudentApp.
    harness.setActiveLearner("learner-a");
    const learnerAPayload = harness.studentPayload();
    expect(learnerAPayload.artifact?.content).toBeNull();
    expect(JSON.stringify(learnerAPayload)).not.toContain("correctOptionId");
    expect(JSON.stringify(learnerAPayload)).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);

    const learnerAView = mountElement(
      createElement(XBlockStudentApp, {
        data: learnerAPayload,
        bridge: harness.bridge,
      }),
    );

    await vi.waitFor(() => {
      const player = learnerAView.container.querySelector('[data-testid="page-player"]');
      expect(player).not.toBeNull();
      expect(player?.getAttribute("data-runtime-player")).toBe("page");
      expect(player?.getAttribute("data-page-presentation")).toBe("compact");
      expect(
        learnerAView.container.querySelector(".sc-page-activity-surface-runtime-view"),
      ).not.toBeNull();
    });

    // No extra navigation or Studio controls inside student embed.
    expect(learnerAView.container.querySelector("nav")).toBeNull();
    expect(findButton(learnerAView.container, /^(Save|Done)$/)).toBeNull();
    expect(learnerAView.container.querySelector('[data-testid="slideshow-controls"]')).toBeNull();

    // Focus moves cleanly across Flashcards controls and MCQ options + submit.
    await vi.waitFor(() =>
      expect(findButton(learnerAView.container, /^Flip card/i)).not.toBeNull(),
    );
    const initialFlip = requirePresent(findButton(learnerAView.container, /^Flip card/i));
    initialFlip.focus();
    expect(document.activeElement).toBe(initialFlip);

    // Complete all 3 flashcards via flip + "Got it" mastery rating (rating advances automatically).
    for (let cardIndex = 0; cardIndex < fixture.flashcardCardIds.length; cardIndex += 1) {
      await vi.waitFor(() =>
        expect(findButton(learnerAView.container, /^Flip card/i)).not.toBeNull(),
      );
      requirePresent(findButton(learnerAView.container, /^Flip card/i)).click();
      await vi.waitFor(() =>
        expect(findButton(learnerAView.container, /Mark as got it/i)).not.toBeNull(),
      );
      const gotIt = requirePresent(findButton(learnerAView.container, /Mark as got it/i));
      gotIt.focus();
      expect(document.activeElement).toBe(gotIt);
      gotIt.click();
    }

    await vi.waitFor(() => {
      const savedFlashcard =
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ];
      expect(savedFlashcard?.completed).toBe(true);
    });

    const radios = Array.from(
      learnerAView.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(radios).toHaveLength(2);
    const correctIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqCorrectOptionId);
    const wrongIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqWrongOptionId);

    requirePresent(radios[correctIndex]).focus();
    expect(document.activeElement).toBe(radios[correctIndex]);
    requirePresent(radios[correctIndex]).click();

    await vi.waitFor(() => {
      const submitBtn = findButton(learnerAView.container, /^Submit$/i);
      expect(submitBtn).not.toBeNull();
      expect(submitBtn?.disabled).toBe(false);
    });
    const submitButton = requirePresent(findButton(learnerAView.container, /^Submit$/i));
    submitButton.focus();
    expect(document.activeElement).toBe(submitButton);
    submitButton.click();

    await vi.waitFor(() => {
      const problem =
        harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
      expect(problem?.submitted).toBe(true);
      expect(problem?.submissionResult?.isCorrect).toBe(true);
      expect(problem?.submissionResult?.score.scaled).toBe(1);
      expect(problem?.submissionResult?.feedback).toBeNull();
    });
    expect(learnerAView.container.innerHTML).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);

    // Reopen Learner A on a fresh mount -> Flashcards completion + MCQ graded result resume.
    learnerAView.unmount();
    const learnerAReopened = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );

    await vi.waitFor(() => {
      const reopenedRadios = Array.from(
        learnerAReopened.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      );
      expect(reopenedRadios[correctIndex]?.checked).toBe(true);
      expect(learnerAReopened.container.textContent).toContain("Deck complete");
    });
    learnerAReopened.unmount();

    // Cross-learner isolation: Learner B opens same published unit and grades independently.
    harness.setActiveLearner("learner-b");
    const learnerBView = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );

    await vi.waitFor(() => {
      expect(learnerBView.container.querySelector('[data-testid="page-player"]')).not.toBeNull();
      expect(
        learnerBView.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ).toHaveLength(2);
    });
    expect(learnerBView.container.textContent).not.toContain("Deck complete");
    expect(learnerBView.container.textContent).toContain("Flip to study, rate as you go");

    const learnerBRadios = Array.from(
      learnerBView.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(learnerBRadios[correctIndex]?.checked).toBe(false);
    expect(learnerBRadios[wrongIndex]?.checked).toBe(false);

    requirePresent(learnerBRadios[wrongIndex]).click();
    await vi.waitFor(() => {
      const submitBtn = findButton(learnerBView.container, /^Submit$/i);
      expect(submitBtn).not.toBeNull();
      expect(submitBtn?.disabled).toBe(false);
    });
    requirePresent(findButton(learnerBView.container, /^Submit$/i)).click();

    await vi.waitFor(() => {
      const problem =
        harness.state.assessmentByUser.get("learner-b")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
      expect(problem?.submitted).toBe(true);
      expect(problem?.submissionResult?.isCorrect).toBe(false);
      expect(problem?.submissionResult?.score.scaled).toBe(0);
    });

    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq]
        ?.submissionResult?.isCorrect,
    ).toBe(true);
    const learnerBFlashcard =
      harness.state.learnerActivityByUser.get("learner-b")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ];
    expect(learnerBFlashcard?.completed ?? false).toBe(false);
    expect(learnerBFlashcard?.data?.["mastery"] ?? {}).toEqual({});
    expect(learnerBFlashcard?.data?.["flipped"] ?? {}).toEqual({});
    learnerBView.unmount();
  });

  it("surfaces missing media and persistence failures explicitly without corrupting state", async () => {
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application, { includeMissingMedia: true });
    const harness = createXBlockHostHarness(
      {
        id: ARTIFACT_ID,
        title: "Activity fixture with media",
        mode: "page",
        content: fixture.content,
      },
      { failMissingMedia: true },
    );

    // Verify media-port preserves handler refusal message directly.
    const mediaPort = createXBlockMediaPort(harness.bridge, { mediaContext: "runtime" });
    await expect(mediaPort.resolve(ACTIVITY_FIXTURE_MISSING_MEDIA_ID)).rejects.toThrow(
      "media could not be resolved",
    );

    // Publish fixture with missing media block.
    const studioView = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const btn = findButton(studioView.container, /^Publish$/i);
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(false);
    });
    requirePresent(findButton(studioView.container, /^Publish$/i)).click();
    await vi.waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    studioView.unmount();

    // Student runtime renders explicit unavailable state for missing media while Flashcards + MCQ stay usable.
    const studentView = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const imageStage = studentView.container.querySelector(".sc-course-image-block__stage");
      expect(imageStage?.getAttribute("data-image-state")).toBe("error");
      const imageError = imageStage?.querySelector<HTMLElement>(
        '.sc-course-image-block__error[role="alert"]',
      );
      expect(imageError).not.toBeNull();
      expect(imageError?.textContent).toBe("Image unavailable");
    });

    const countRequests = (type: XBlockBridgeRequestType): number =>
      harness.requests.filter((entry) => entry.type === type).length;
    const findScopedAlerts = (root: ParentNode): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>('[role="alert"]'));
    const expectVisibleElement = (element: HTMLElement | null): HTMLElement => {
      expect(element).not.toBeNull();
      expect(requirePresent(element).isConnected).toBe(true);
      expect(requirePresent(element).hidden).toBe(false);
      expect(getComputedStyle(requirePresent(element)).display).not.toBe("none");
      return requirePresent(element);
    };

    const flashcardBlock = requirePresent(
      studentView.container.querySelector<HTMLElement>(".sc-course-flashcard-block"),
    );
    const mcqBlock = requirePresent(
      studentView.container.querySelector<HTMLElement>(".sc-course-assessment-shell"),
    );
    const imageStage = requirePresent(
      studentView.container.querySelector<HTMLElement>(".sc-course-image-block__stage"),
    );
    expect(flashcardBlock).not.toBeNull();
    expect(mcqBlock).not.toBeNull();
    expect(imageStage).not.toBeNull();

    // Wait for initial Flashcards bootstrap save to settle so deferred gates target learner actions.
    await vi.waitFor(() => {
      expect(
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ]?.updatedAt,
      ).toBeTruthy();
    });
    // Scope alerts away from the deliberate missing image alert before failure injection.
    expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);
    expect(findScopedAlerts(mcqBlock)).toHaveLength(0);
    expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
      "Image unavailable",
    ]);

    expect(imageStage.textContent).not.toContain("media could not be resolved");
    const lookups = countRequests("media.resolve");
    expectVisibleElement(findButton(imageStage, /^Retry loading image$/)).click();
    await vi.waitFor(() => {
      expect(countRequests("media.resolve")).toBe(lookups + 1);
      expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
        "Image unavailable",
      ]);
    });

    const card1Id = requirePresent(fixture.flashcardCardIds[0]);
    const card2Id = requirePresent(fixture.flashcardCardIds[1]);

    // Persistence failure on flashcard save surfaces a scoped role="alert" with redacted host detail,
    // retains local progress, and leaves committed server snapshot uncorrupted.
    const saveRequestsBeforeFailure = countRequests("learnerActivity.save");
    const failedFlipSave = harness.deferNextActivitySave();
    requirePresent(findButton(flashcardBlock, /^Flip card/i)).click();
    const flipSaveRequest = await failedFlipSave.called;
    expect(flipSaveRequest.blockId).toBe(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(flipSaveRequest.record.data["flipped"]).toEqual({ [card1Id]: true });
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeFailure + 1);

    failedFlipSave.reject(
      new Error(
        "XBlock user_state save failed: sqlite3.OperationalError csrfmiddlewaretoken=xblock-secret-save-123",
      ),
    );

    const flashcardAlert = await vi.waitFor(() => {
      const alerts = findScopedAlerts(flashcardBlock);
      expect(alerts).toHaveLength(1);
      return expectVisibleElement(requirePresent(alerts[0]));
    });
    expect(flashcardAlert.textContent).toMatch(/couldn’t save your progress/i);
    expect(flashcardAlert.textContent).not.toMatch(
      /XBlock user_state save failed|sqlite3|OperationalError|csrfmiddlewaretoken|xblock-secret-save-123/i,
    );
    expect(flashcardBlock.textContent).not.toMatch(
      /XBlock user_state save failed|sqlite3|OperationalError|csrfmiddlewaretoken|xblock-secret-save-123/i,
    );
    expect(document.activeElement).not.toBe(flashcardAlert);
    expect(findScopedAlerts(mcqBlock)).toHaveLength(0);
    expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
      "Image unavailable",
    ]);
    // Local progress (flipped card 1) is retained while committed server snapshot stays clean.
    expect(
      flashcardBlock.querySelector('[role="group"][aria-label="Card, back showing"]'),
    ).not.toBeNull();
    const flashcardRecordAfterFlipFailure =
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ];
    expect(flashcardRecordAfterFlipFailure?.data?.["flipped"] ?? {}).toEqual({});
    expect(flashcardRecordAfterFlipFailure?.data?.["mastery"] ?? {}).toEqual({});
    expect(flashcardRecordAfterFlipFailure?.completed ?? false).toBe(false);

    // Additional local progress (rating Card 1 "Got it") while saves continue failing is retained,
    // and Retry save persists the latest state once, clears the alert, and resumes persistence.
    const failedRateSave = harness.deferNextActivitySave();
    requirePresent(findButton(flashcardBlock, /Mark as got it/i)).click();
    const rateSaveRequest = await failedRateSave.called;
    expect(rateSaveRequest.record.data["mastery"]).toEqual({ [card1Id]: "gotIt" });
    await vi.waitFor(() => {
      expect(flashcardBlock.textContent).toMatch(/saving progress/i);
      expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);
    });
    failedRateSave.reject(
      new Error(
        "XBlock user_state save failed: sqlite3.OperationalError csrfmiddlewaretoken=xblock-secret-save-456",
      ),
    );

    const flashcardRetryAlert = await vi.waitFor(() => {
      const alerts = findScopedAlerts(flashcardBlock);
      expect(alerts).toHaveLength(1);
      expect(findButton(flashcardBlock, /^Retry save$/)).not.toBeNull();
      return expectVisibleElement(requirePresent(alerts[0]));
    });
    expect(flashcardRetryAlert.textContent).toMatch(/couldn’t save your progress/i);
    expect(flashcardRetryAlert.textContent).not.toMatch(
      /XBlock user_state save failed|sqlite3|csrfmiddlewaretoken|xblock-secret-save-456/i,
    );
    expect(flashcardBlock.textContent).toContain("1 of 3 mastered");
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ]?.data?.["mastery"] ?? {},
    ).toEqual({});

    const saveRequestsBeforeRetry = countRequests("learnerActivity.save");
    const retrySaveGate = harness.deferNextActivitySave();
    expectVisibleElement(findButton(flashcardBlock, /^Retry save$/)).click();
    const retrySaveRequest = await retrySaveGate.called;
    expect(retrySaveRequest.blockId).toBe(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(retrySaveRequest.record.data["mastery"]).toEqual({ [card1Id]: "gotIt" });
    expect(retrySaveRequest.record.data["currentCardId"]).toBe(card2Id);
    expect(retrySaveRequest.record.completed).toBe(false);
    await vi.waitFor(() => {
      expect(flashcardBlock.textContent).toMatch(/saving progress/i);
      expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);
      expect(findButton(flashcardBlock, /^Retry save$/)).toBeNull();
    });
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeRetry + 1);

    retrySaveGate.commit();
    await vi.waitFor(() => {
      expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);
      expect(flashcardBlock.textContent).not.toMatch(/saving progress/i);
    });
    expect(findButton(flashcardBlock, /^Retry save$/)).toBeNull();
    expect(flashcardBlock.textContent).toContain("1 of 3 mastered");
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeRetry + 1);
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ]?.data?.["mastery"],
    ).toEqual({ [card1Id]: "gotIt" });
    expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
      "Image unavailable",
    ]);

    // Subsequent flashcard progress saves normally after recovery.
    const saveRequestsBeforeResumedFlip = countRequests("learnerActivity.save");
    requirePresent(findButton(flashcardBlock, /^Flip card/i)).click();
    await vi.waitFor(() => {
      const saved =
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ];
      expect(saved?.data?.["flipped"]).toMatchObject({ [card2Id]: true });
    });
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeResumedFlip + 1);
    expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);

    // Standalone MCQ submission: pending disables Submit, rejection surfaces scoped redacted alert,
    // preserves selected answer, re-enables Submit, and retry succeeds exactly once with no extra attempts.
    const correctChoiceIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqCorrectOptionId);
    const radios = Array.from(mcqBlock.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios).toHaveLength(2);
    requirePresent(radios[correctChoiceIndex]).click();
    await vi.waitFor(() => {
      expect(radios[correctChoiceIndex]?.checked).toBe(true);
      const btn = findButton(mcqBlock, /^Submit$/i);
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(false);
    });

    const submitRequestsBeforeFailure = countRequests("assessment.submit");
    expect(submitRequestsBeforeFailure).toBe(0);
    const failedSubmitGate = harness.deferNextAssessmentSubmit();
    requirePresent(findButton(mcqBlock, /^Submit$/i)).click();

    const failedSubmitRequest = await failedSubmitGate.called;
    expect(failedSubmitRequest).toEqual({
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      response: { kind: "single-select", optionId: fixture.mcqCorrectOptionId },
      expectedAttemptNumber: 0,
    });
    await vi.waitFor(() => {
      const pendingSubmitButton = findButton(mcqBlock, /^Submit$/i);
      expect(pendingSubmitButton).not.toBeNull();
      expect(pendingSubmitButton?.disabled).toBe(true);
      expect(mcqBlock.textContent).toMatch(/submitting answer/i);
    });
    expect(findScopedAlerts(mcqBlock)).toHaveLength(0);
    // Clicking disabled Submit while pending must not send a duplicate request.
    requirePresent(findButton(mcqBlock, /^Submit$/i)).click();
    expect(countRequests("assessment.submit")).toBe(submitRequestsBeforeFailure + 1);

    // Reject via real XBlock handler refusal envelope so createXBlockAssessmentPort unwraps the raw host error.
    failedSubmitGate.failWithHandlerError(
      "XBlock assessment persistence failed: mysql://internal-db/edxapp csrfmiddlewaretoken=xblock-secret-mcq-999",
    );

    const mcqAlert = await vi.waitFor(() => {
      const alerts = findScopedAlerts(mcqBlock);
      expect(alerts).toHaveLength(1);
      return expectVisibleElement(requirePresent(alerts[0]));
    });
    expect(mcqAlert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(mcqAlert.textContent).not.toMatch(
      /XBlock assessment persistence failed|mysql:\/\/|edxapp|csrfmiddlewaretoken|xblock-secret-mcq-999/i,
    );
    expect(mcqBlock.textContent).not.toMatch(
      /XBlock assessment persistence failed|mysql:\/\/|edxapp|csrfmiddlewaretoken|xblock-secret-mcq-999/i,
    );
    expect(document.activeElement).not.toBe(mcqAlert);
    expect(radios[correctChoiceIndex]?.checked).toBe(true);
    expect(mcqBlock.textContent).not.toMatch(/submitting answer/i);
    const submitButtonAfterFailure = findButton(mcqBlock, /^Submit$/i);
    expect(submitButtonAfterFailure).not.toBeNull();
    expect(submitButtonAfterFailure?.disabled).toBe(false);
    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq],
    ).toBeUndefined();
    expect(mcqBlock.querySelector("[data-assessment-submission-status]")).toBeNull();
    expect(mcqBlock.querySelector("[data-result-state]")).toBeNull();
    expect(findScopedAlerts(flashcardBlock)).toHaveLength(0);
    expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
      "Image unavailable",
    ]);

    // Retry submit via re-enabled Submit -> succeeds exactly once with attemptNumber === 1.
    const retrySubmitGate = harness.deferNextAssessmentSubmit();
    requirePresent(submitButtonAfterFailure).click();
    const retrySubmitRequest = await retrySubmitGate.called;
    expect(retrySubmitRequest).toEqual({
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      response: { kind: "single-select", optionId: fixture.mcqCorrectOptionId },
      expectedAttemptNumber: 0,
    });
    await vi.waitFor(() => {
      const pendingRetryButton = findButton(mcqBlock, /^Submit$/i);
      expect(pendingRetryButton).not.toBeNull();
      expect(pendingRetryButton?.disabled).toBe(true);
      expect(mcqBlock.textContent).toMatch(/submitting answer/i);
    });
    requirePresent(findButton(mcqBlock, /^Submit$/i)).click();
    expect(countRequests("assessment.submit")).toBe(submitRequestsBeforeFailure + 2);

    retrySubmitGate.commit();
    await vi.waitFor(() => {
      expect(findScopedAlerts(mcqBlock)).toHaveLength(0);
      expect(mcqBlock.textContent).not.toMatch(/submitting answer/i);
      expect(
        mcqBlock.querySelector('[data-assessment-submission-status="correct"]'),
      ).not.toBeNull();
    });
    expect(countRequests("assessment.submit")).toBe(submitRequestsBeforeFailure + 2);
    const submittedProblem =
      harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
    expect(submittedProblem).toMatchObject({
      submitted: true,
      attemptNumber: 1,
      response: { kind: "single-select", optionId: fixture.mcqCorrectOptionId },
      submissionResult: {
        isCorrect: true,
        score: { scaled: 1 },
        feedback: null,
      },
    });
    expect(mcqBlock.innerHTML).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);
    expect(findScopedAlerts(imageStage).map((node) => node.textContent)).toEqual([
      "Image unavailable",
    ]);

    // Remount student view to prove both recovered Flashcard progress and retried MCQ state resume cleanly.
    const saveRequestsBeforeRemount = countRequests("learnerActivity.save");
    const submitRequestsBeforeRemount = countRequests("assessment.submit");
    studentView.unmount();

    const resumedStudent = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const resumedFlashcard = requirePresent(
        resumedStudent.container.querySelector<HTMLElement>(".sc-course-flashcard-block"),
      );
      const resumedMcq = requirePresent(
        resumedStudent.container.querySelector<HTMLElement>(".sc-course-assessment-shell"),
      );
      const resumedImageStage = requirePresent(
        resumedStudent.container.querySelector<HTMLElement>(".sc-course-image-block__stage"),
      );
      expect(resumedFlashcard).not.toBeNull();
      expect(resumedMcq).not.toBeNull();
      expect(resumedImageStage).not.toBeNull();
      expect(resumedFlashcard.textContent).toContain("1 of 3 mastered");
      expect(
        resumedFlashcard.querySelector('[role="group"][aria-label="Card, back showing"]'),
      ).not.toBeNull();
      expect(findScopedAlerts(resumedFlashcard)).toHaveLength(0);
      const resumedRadios = Array.from(
        resumedMcq.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      );
      expect(resumedRadios[correctChoiceIndex]?.checked).toBe(true);
      expect(
        resumedMcq.querySelector('[data-assessment-submission-status="correct"]'),
      ).not.toBeNull();
      expect(findScopedAlerts(resumedMcq)).toHaveLength(0);
      expect(findScopedAlerts(resumedImageStage).map((node) => node.textContent)).toEqual([
        "Image unavailable",
      ]);
    });
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeRemount);
    expect(countRequests("assessment.submit")).toBe(submitRequestsBeforeRemount);
    resumedStudent.unmount();

    // Stale publication refusal preserves prior active publication and surfaces visible Studio UI feedback.
    const priorPublishedContent = structuredClone(harness.state.publishedLearnerContent);
    const priorAssessmentTargets = structuredClone(harness.state.assessmentTargets);
    const priorPublishedRevision = harness.state.publishedRevision;

    const authoringServices = createXBlockAuthoringHostServices(harness.bridge, {
      publicationStatus: {
        currentArtifactRevision: "stale-rev",
        publishedArtifactRevision: priorPublishedRevision,
        publishedAt: harness.state.publishedAt,
      },
    });
    const publishOutcome = await authoringServices.learnerPublication.publish({
      sourceArtifactRevision: "stale-rev",
      artifact: {
        id: ARTIFACT_ID,
        title: "Stale overwrite attempt",
        mode: "page",
      },
      learnerContent: requirePresent(harness.state.publishedLearnerContent),
      assessmentTargets: [],
      assessmentGroups: [],
    });
    expect(publishOutcome.isErr()).toBe(true);
    if (publishOutcome.isErr()) {
      expect(publishOutcome.error.reason).toBe("stale-artifact-revision");
    }

    // Exercise the Studio publish button UI when the server advances revision out-of-band.
    harness.state.currentRevision = "rev-xblock-unpublished-draft";
    const staleStudio = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const btn = findButton(staleStudio.container, /^Publish changes$/i);
      expect(btn).not.toBeNull();
      expect(btn?.getAttribute("aria-disabled")).toBe("false");
    });
    harness.state.currentRevision = "rev-xblock-concurrent-server";
    requirePresent(findButton(staleStudio.container, /^Publish changes$/i)).click();
    await vi.waitFor(() => {
      const actionButton =
        staleStudio.container.querySelector<HTMLButtonElement>(".sc-app-publish-action");
      expect(actionButton?.getAttribute("data-publish-state")).toBe("stale-artifact-revision");
      expect(actionButton?.getAttribute("aria-disabled")).toBe("true");
      expect(staleStudio.container.textContent).toContain(
        "Save the latest revision before publishing.",
      );
    });
    expect(harness.state.publishedLearnerContent).toEqual(priorPublishedContent);
    expect(harness.state.assessmentTargets).toEqual(priorAssessmentTargets);
    expect(harness.state.publishedRevision).toBe(priorPublishedRevision);

    staleStudio.unmount();
  });

  it("supports constrained height containers, compact zero-min resizing, and wheel-scroll forwarding in the XBlock student iframe", () => {
    const hostViewport = document.createElement("div");
    hostViewport.style.maxHeight = "260px";
    hostViewport.style.overflowY = "auto";
    const mountContainer = document.createElement("div");
    hostViewport.append(mountContainer);
    document.body.append(hostViewport);

    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const frame = createIsolatedScaffoldFrame({
      container: mountContainer,
      innerUrl: "https://lms.example/student-inner.html",
      sessionId: "session-activity-compact",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
    });

    expect(frame.iframe.style.minHeight).toBe("0px");
    expect(frame.iframe.style.overflow).toBe("");

    window.dispatchEvent(
      new MessageEvent("message", {
        data: createXBlockBridgeLifecycleMessage({
          sessionId: "session-activity-compact",
          type: "inner.heightChanged",
          payload: { height: 224.3 },
        }),
        origin: "https://lms.example",
        source: frame.iframe.contentWindow,
      }),
    );
    expect(frame.iframe.style.height).toBe("225px");

    window.dispatchEvent(
      new MessageEvent("message", {
        data: createXBlockBridgeLifecycleMessage({
          sessionId: "session-activity-compact",
          type: "inner.heightChanged",
          payload: { height: 492.7 },
        }),
        origin: "https://lms.example",
        source: frame.iframe.contentWindow,
      }),
    );
    expect(frame.iframe.style.height).toBe("493px");

    const cleanupWheel = installWheelScrollForwarding(document, (deltaY) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: createXBlockBridgeLifecycleMessage({
            sessionId: "session-activity-compact",
            type: "inner.scrollRequested",
            payload: { deltaY },
          }),
          origin: "https://lms.example",
          source: frame.iframe.contentWindow,
        }),
      );
    });
    const innerTarget = document.createElement("div");
    document.body.append(innerTarget);
    innerTarget.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 64 }),
    );
    expect(scrollBy).toHaveBeenCalledWith({ top: 64, left: 0, behavior: "auto" });

    cleanupWheel();
    innerTarget.remove();
    frame.destroy();
    hostViewport.remove();
  });

  it("isolates two Flashcards+MCQ copies across two learners, retains private server-side grading, and handles delayed media resolution", async () => {
    const application = createScaffoldApplication();
    const multiFixture = createMultiCopyActivityFixtureContent(application);
    const [copy1, copy2] = multiFixture.copies;

    let releaseDelayedMedia!: (url: string) => void;
    let delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });

    const harness = createXBlockHostHarness(
      {
        id: ARTIFACT_ID,
        title: "Multi-copy activity fixture",
        mode: "page",
        content: multiFixture.content,
      },
      {
        resolveMedia: async (mediaId: string) => {
          if (mediaId === multiFixture.mediaId) return delayedMediaPromise;
          return `https://lms.example/asset-v1:TestOrg+CS101+2026+type@asset+block@${mediaId}`;
        },
      },
    );

    // Publish two-copy Flashcards+MCQ+media document through XBlockStudioApp.
    const studioView = mountElement(
      createElement(XBlockStudioApp, {
        data: harness.studioPayload(),
        bridge: harness.bridge,
      }),
    );
    await vi.waitFor(() => {
      const btn = findButton(studioView.container, /^Publish$/i);
      expect(btn).not.toBeNull();
      expect(btn?.disabled).toBe(false);
    });
    requirePresent(findButton(studioView.container, /^Publish$/i)).click();
    await vi.waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    studioView.unmount();

    // Published learner payload includes all 4 copied blocks and withholds all private answer keys and feedback.
    const publishedJson = JSON.stringify(harness.state.publishedLearnerContent);
    expect(publishedJson).toContain(copy1.flashcardId);
    expect(publishedJson).toContain(copy2.flashcardId);
    expect(publishedJson).toContain(copy1.mcqId);
    expect(publishedJson).toContain(copy2.mcqId);
    expect(publishedJson).not.toContain("correctOptionId");
    expect(publishedJson).not.toContain("feedbackByOptionId");
    expect(publishedJson).not.toContain("summaryFeedback");
    expect(publishedJson).not.toContain(copy1.secretFeedback);
    expect(publishedJson).not.toContain(copy2.secretFeedback);
    expect(harness.state.assessmentTargets.map((t) => t.targetId)).toEqual([
      copy1.mcqId,
      copy2.mcqId,
    ]);
    expect(harness.state.assessmentTargets.every((t) => t.settings.showAnswer === false)).toBe(
      true,
    );
    expect(JSON.stringify(harness.state.assessmentTargets[0]?.assessment)).toContain(
      copy1.secretFeedback,
    );
    expect(JSON.stringify(harness.state.assessmentTargets[1]?.assessment)).toContain(
      copy2.secretFeedback,
    );

    // Learner A mounts while delayed media is still pending.
    harness.setActiveLearner("learner-a");
    const learnerAView = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );

    await vi.waitFor(() => {
      expect(learnerAView.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(2);
      expect(learnerAView.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(
        2,
      );
      expect(learnerAView.container.querySelectorAll(".sc-course-image-block__stage")).toHaveLength(
        2,
      );
    });

    const resolvedDiagramUrl = `https://lms.example/asset-v1:TestOrg+CS101+2026+type@asset+block@${multiFixture.mediaId}`;
    releaseDelayedMedia(resolvedDiagramUrl);
    await vi.waitFor(() => {
      const imgs = Array.from(
        learnerAView.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });

    // Learner A completes ONLY Flashcards Copy 1.
    const decksA = Array.from(
      learnerAView.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    for (let cardIndex = 0; cardIndex < copy1.flashcardCardIds.length; cardIndex += 1) {
      await vi.waitFor(() =>
        expect(findButton(requirePresent(decksA[0]), /^Flip card/i)).not.toBeNull(),
      );
      requirePresent(findButton(requirePresent(decksA[0]), /^Flip card/i)).click();
      await vi.waitFor(() =>
        expect(findButton(requirePresent(decksA[0]), /Mark as got it/i)).not.toBeNull(),
      );
      requirePresent(findButton(requirePresent(decksA[0]), /Mark as got it/i)).click();
    }

    await vi.waitFor(() => {
      expect(
        harness.state.learnerActivityByUser.get("learner-a")?.activities[copy1.flashcardId]
          ?.completed,
      ).toBe(true);
    });
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[copy2.flashcardId]
        ?.completed ?? false,
    ).toBe(false);

    // Learner A submits CORRECT on MCQ Copy 1 and WRONG on MCQ Copy 2.
    const shellsA = Array.from(
      learnerAView.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    const copy1CorrectIdx = copy1.mcqChoiceIds.indexOf(copy1.mcqCorrectOptionId);
    const copy1WrongIdx = copy1.mcqChoiceIds.indexOf(copy1.mcqWrongOptionId);
    const copy2CorrectIdx = copy2.mcqChoiceIds.indexOf(copy2.mcqCorrectOptionId);
    const copy2WrongIdx = copy2.mcqChoiceIds.indexOf(copy2.mcqWrongOptionId);

    requirePresent(
      requirePresent(shellsA[0]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
        copy1CorrectIdx
      ],
    ).click();
    await vi.waitFor(() =>
      expect(findButton(requirePresent(shellsA[0]), /^Submit$/i)?.disabled).toBe(false),
    );
    requirePresent(findButton(requirePresent(shellsA[0]), /^Submit$/i)).click();

    requirePresent(
      requirePresent(shellsA[1]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
        copy2WrongIdx
      ],
    ).click();
    await vi.waitFor(() =>
      expect(findButton(requirePresent(shellsA[1]), /^Submit$/i)?.disabled).toBe(false),
    );
    requirePresent(findButton(requirePresent(shellsA[1]), /^Submit$/i)).click();

    await vi.waitFor(() => {
      const probsA = harness.state.assessmentByUser.get("learner-a")?.problems;
      expect(probsA?.[copy1.mcqId]?.submissionResult?.isCorrect).toBe(true);
      expect(probsA?.[copy2.mcqId]?.submissionResult?.isCorrect).toBe(false);
    });
    learnerAView.unmount();

    // Learner B mounts clean with delayed media, completes Copy 2 Flashcards, and grades opposite on MCQs.
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-b");
    const learnerBView = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );
    releaseDelayedMedia(resolvedDiagramUrl);

    await vi.waitFor(() => {
      expect(learnerBView.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(2);
      expect(learnerBView.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(
        2,
      );
    });
    expect(learnerBView.container.textContent).not.toContain("Deck complete");
    const allRadiosB = Array.from(
      learnerBView.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(allRadiosB).toHaveLength(4);
    expect(allRadiosB.every((radio) => !radio.checked)).toBe(true);

    const decksB = Array.from(
      learnerBView.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    for (let cardIndex = 0; cardIndex < copy2.flashcardCardIds.length; cardIndex += 1) {
      await vi.waitFor(() =>
        expect(findButton(requirePresent(decksB[1]), /^Flip card/i)).not.toBeNull(),
      );
      requirePresent(findButton(requirePresent(decksB[1]), /^Flip card/i)).click();
      await vi.waitFor(() =>
        expect(findButton(requirePresent(decksB[1]), /Mark as got it/i)).not.toBeNull(),
      );
      requirePresent(findButton(requirePresent(decksB[1]), /Mark as got it/i)).click();
    }

    const shellsB = Array.from(
      learnerBView.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    requirePresent(
      requirePresent(shellsB[0]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
        copy1WrongIdx
      ],
    ).click();
    await vi.waitFor(() =>
      expect(findButton(requirePresent(shellsB[0]), /^Submit$/i)?.disabled).toBe(false),
    );
    requirePresent(findButton(requirePresent(shellsB[0]), /^Submit$/i)).click();

    requirePresent(
      requirePresent(shellsB[1]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
        copy2CorrectIdx
      ],
    ).click();
    await vi.waitFor(() =>
      expect(findButton(requirePresent(shellsB[1]), /^Submit$/i)?.disabled).toBe(false),
    );
    requirePresent(findButton(requirePresent(shellsB[1]), /^Submit$/i)).click();

    await vi.waitFor(() => {
      expect(
        harness.state.learnerActivityByUser.get("learner-b")?.activities[copy2.flashcardId]
          ?.completed,
      ).toBe(true);
      const probsB = harness.state.assessmentByUser.get("learner-b")?.problems;
      expect(probsB?.[copy1.mcqId]?.submissionResult?.isCorrect).toBe(false);
      expect(probsB?.[copy2.mcqId]?.submissionResult?.isCorrect).toBe(true);
    });

    // Verify full 2-copy x 2-learner isolation: Learner A remains untouched.
    expect(
      harness.state.learnerActivityByUser.get("learner-b")?.activities[copy1.flashcardId]
        ?.completed ?? false,
    ).toBe(false);
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[copy1.flashcardId]
        ?.completed,
    ).toBe(true);
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[copy2.flashcardId]
        ?.completed ?? false,
    ).toBe(false);
    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[copy1.mcqId]?.submissionResult
        ?.isCorrect,
    ).toBe(true);
    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[copy2.mcqId]?.submissionResult
        ?.isCorrect,
    ).toBe(false);
    learnerBView.unmount();

    const countRequests = (type: XBlockBridgeRequestType): number =>
      harness.requests.filter((entry) => entry.type === type).length;
    const assertTwoCopyResumedUi = async (
      container: HTMLElement,
      expected: {
        readonly copy1FlashcardComplete: boolean;
        readonly copy2FlashcardComplete: boolean;
        readonly copy1CheckedIdx: number;
        readonly copy1Correct: boolean;
        readonly copy2CheckedIdx: number;
        readonly copy2Correct: boolean;
      },
    ) => {
      await vi.waitFor(() => {
        const decks = Array.from(
          container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
        );
        const shells = Array.from(
          container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
        );
        expect(decks).toHaveLength(2);
        expect(shells).toHaveLength(2);

        if (expected.copy1FlashcardComplete) {
          expect(requirePresent(decks[0]).textContent).toContain("Deck complete");
        } else {
          expect(requirePresent(decks[0]).textContent).not.toContain("Deck complete");
          expect(requirePresent(decks[0]).textContent).toContain("Flip to study, rate as you go");
        }
        if (expected.copy2FlashcardComplete) {
          expect(requirePresent(decks[1]).textContent).toContain("Deck complete");
        } else {
          expect(requirePresent(decks[1]).textContent).not.toContain("Deck complete");
          expect(requirePresent(decks[1]).textContent).toContain("Flip to study, rate as you go");
        }

        const copy1Radios = Array.from(
          requirePresent(shells[0]).querySelectorAll<HTMLInputElement>('input[type="radio"]'),
        );
        const copy2Radios = Array.from(
          requirePresent(shells[1]).querySelectorAll<HTMLInputElement>('input[type="radio"]'),
        );
        expect(copy1Radios).toHaveLength(2);
        expect(copy2Radios).toHaveLength(2);
        expect(copy1Radios[expected.copy1CheckedIdx]?.checked).toBe(true);
        expect(copy1Radios[1 - expected.copy1CheckedIdx]?.checked).toBe(false);
        expect(copy2Radios[expected.copy2CheckedIdx]?.checked).toBe(true);
        expect(copy2Radios[1 - expected.copy2CheckedIdx]?.checked).toBe(false);

        if (expected.copy1Correct) {
          expect(
            requirePresent(shells[0]).querySelector(
              '[data-assessment-submission-status="correct"]',
            ),
          ).not.toBeNull();
        } else {
          expect(
            requirePresent(shells[0]).querySelector(
              '[data-assessment-submission-status="correct"]',
            ),
          ).toBeNull();
          expect(
            requirePresent(shells[0]).querySelector('[data-result-state="incorrect"]'),
          ).not.toBeNull();
        }
        if (expected.copy2Correct) {
          expect(
            requirePresent(shells[1]).querySelector(
              '[data-assessment-submission-status="correct"]',
            ),
          ).not.toBeNull();
        } else {
          expect(
            requirePresent(shells[1]).querySelector(
              '[data-assessment-submission-status="correct"]',
            ),
          ).toBeNull();
          expect(
            requirePresent(shells[1]).querySelector('[data-result-state="incorrect"]'),
          ).not.toBeNull();
        }
      });

      expect(container.innerHTML).not.toContain("correctOptionId");
      expect(container.innerHTML).not.toContain(copy1.secretFeedback);
      expect(container.innerHTML).not.toContain(copy2.secretFeedback);
    };

    const saveRequestsBeforeRemounts = countRequests("learnerActivity.save");
    const submitRequestsBeforeRemounts = countRequests("assessment.submit");
    const loadRequestsBeforeRemounts = countRequests("learnerActivity.load");

    // Remount Learner A after both learners interacted (bootstrap snapshot path).
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-a");
    const learnerARemount = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );
    releaseDelayedMedia(resolvedDiagramUrl);
    await assertTwoCopyResumedUi(learnerARemount.container, {
      copy1FlashcardComplete: true,
      copy2FlashcardComplete: false,
      copy1CheckedIdx: copy1CorrectIdx,
      copy1Correct: true,
      copy2CheckedIdx: copy2WrongIdx,
      copy2Correct: false,
    });
    await vi.waitFor(() => {
      const imgs = Array.from(
        learnerARemount.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });
    learnerARemount.unmount();

    // Also remount Learner A without initial learnerActivitySnapshot to prove
    // createXBlockLearnerActivityPort().load resumes both copies via bridge port.
    delayedMediaPromise = Promise.resolve(resolvedDiagramUrl);
    const learnerAPortPayload = harness.studentPayload();
    const learnerAPortRemount = mountElement(
      createElement(XBlockStudentApp, {
        data: {
          ...learnerAPortPayload,
          initialLearnerState: {
            ...(learnerAPortPayload.initialLearnerState.assessmentSnapshot === undefined
              ? {}
              : { assessmentSnapshot: learnerAPortPayload.initialLearnerState.assessmentSnapshot }),
          },
        },
        bridge: harness.bridge,
      }),
    );
    await assertTwoCopyResumedUi(learnerAPortRemount.container, {
      copy1FlashcardComplete: true,
      copy2FlashcardComplete: false,
      copy1CheckedIdx: copy1CorrectIdx,
      copy1Correct: true,
      copy2CheckedIdx: copy2WrongIdx,
      copy2Correct: false,
    });
    learnerAPortRemount.unmount();

    // Remount Learner B after both learners interacted (bootstrap snapshot path).
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-b");
    const learnerBRemount = mountElement(
      createElement(XBlockStudentApp, {
        data: harness.studentPayload(),
        bridge: harness.bridge,
      }),
    );
    releaseDelayedMedia(resolvedDiagramUrl);
    await assertTwoCopyResumedUi(learnerBRemount.container, {
      copy1FlashcardComplete: false,
      copy2FlashcardComplete: true,
      copy1CheckedIdx: copy1WrongIdx,
      copy1Correct: false,
      copy2CheckedIdx: copy2CorrectIdx,
      copy2Correct: true,
    });
    await vi.waitFor(() => {
      const imgs = Array.from(
        learnerBRemount.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });
    learnerBRemount.unmount();

    // Also remount Learner B without initial learnerActivitySnapshot to prove
    // createXBlockLearnerActivityPort().load resumes both copies independently.
    delayedMediaPromise = Promise.resolve(resolvedDiagramUrl);
    const learnerBPortPayload = harness.studentPayload();
    const learnerBPortRemount = mountElement(
      createElement(XBlockStudentApp, {
        data: {
          ...learnerBPortPayload,
          initialLearnerState: {
            ...(learnerBPortPayload.initialLearnerState.assessmentSnapshot === undefined
              ? {}
              : { assessmentSnapshot: learnerBPortPayload.initialLearnerState.assessmentSnapshot }),
          },
        },
        bridge: harness.bridge,
      }),
    );
    await assertTwoCopyResumedUi(learnerBPortRemount.container, {
      copy1FlashcardComplete: false,
      copy2FlashcardComplete: true,
      copy1CheckedIdx: copy1WrongIdx,
      copy1Correct: false,
      copy2CheckedIdx: copy2CorrectIdx,
      copy2Correct: true,
    });
    learnerBPortRemount.unmount();

    // Remounting resumed via ports with zero extra saves or assessment submits.
    expect(countRequests("learnerActivity.load")).toBe(loadRequestsBeforeRemounts + 2);
    expect(countRequests("learnerActivity.save")).toBe(saveRequestsBeforeRemounts);
    expect(countRequests("assessment.submit")).toBe(submitRequestsBeforeRemounts);
  }, 15_000);
});
