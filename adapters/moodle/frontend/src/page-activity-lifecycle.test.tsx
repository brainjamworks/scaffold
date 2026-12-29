// @vitest-environment happy-dom

import { requirePresent } from "./test-support/require-present";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AssessmentTargetContractSchema,
  LearnerActivityRecordSchema,
  SingleSelectResponseSchema,
  type AssessmentLearnerSnapshot,
  type SingleSelectResponse,
  type LearnerActivityRecord,
  type LearnerActivitySnapshot,
} from "@scaffold/contracts";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import {
  ScaffoldArtifactSchema,
  ScaffoldDocumentContentSchema,
  type ScaffoldDocumentContent,
} from "@scaffold/core/format";
import type {
  LearnerPublicationPayload,
  LearnerPublicationStatus,
  ScaffoldAuthoringArtifact,
} from "@scaffold/core/ports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { MoodleServiceError } from "./api";
import { createMoodleAuthoringHostServices } from "./authoring-ports";
import { createMoodleBridgeLifecycleMessage, isRecord } from "./bridge/protocol";
import { MoodleApp } from "./MoodleApp";
import { MoodleLearnerApp } from "./MoodleLearnerApp";
import { MoodleLearnerRoot } from "./MoodleLearnerRoot";
import { createIsolatedScaffoldFrame } from "./outer/create-isolated-scaffold-frame";
import {
  ACTIVITY_FIXTURE_IDS,
  ACTIVITY_FIXTURE_MISSING_MEDIA_ID,
  ACTIVITY_FIXTURE_SECRET_FEEDBACK,
  ACTIVITY_FIXTURE_SURFACE_VARIANT,
  createActivityFixtureContent,
  createMultiCopyActivityFixtureContent,
} from "./test-support/activity-fixture";
import type { MoodleOuterBootstrapConfig } from "./types";

const CMID = 42;
const ARTIFACT_ID = `moodle-cm-${CMID}`;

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
  readonly response: SingleSelectResponse;
  readonly expectedAttemptNumber: number;
}

interface DeferredAssessmentSubmitGate {
  readonly called: Promise<DeferredAssessmentSubmitRequest>;
  commit(): void;
  reject(error: Error): void;
}

interface StoredMoodleHostState {
  authorArtifact: ScaffoldAuthoringArtifact | null;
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

function createMoodleHostHarness(
  initialArtifact: ScaffoldAuthoringArtifact | null,
  options: {
    readonly failMissingMedia?: boolean;
    readonly resolveMedia?: (mediaId: string) => Promise<string>;
  } = {},
) {
  let activeLearnerId = "learner-a";
  const state: StoredMoodleHostState = {
    authorArtifact: initialArtifact ? structuredClone(initialArtifact) : null,
    currentRevision: "rev-activity-1",
    publishedRevision: null,
    publishedAt: null,
    publishedLearnerContent: null,
    assessmentTargets: [],
    learnerActivityByUser: new Map(),
    assessmentByUser: new Map(),
    nextTimestampIndex: 0,
    failMissingMedia: options.failMissingMedia ?? false,
  };

  const calls: Array<{ methodName: string; args: Record<string, unknown> }> = [];
  const activitySaveQueue: Array<{
    readonly notifyCalled: (request: DeferredActivitySaveRequest) => void;
    readonly settlement: DeferredSettlement<void>;
  }> = [];
  const assessmentSubmitQueue: Array<{
    readonly notifyCalled: (request: DeferredAssessmentSubmitRequest) => void;
    readonly settlement: DeferredSettlement<void>;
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

  const ajaxBridge = {
    async call(methodName: string, args: Record<string, unknown>): Promise<unknown> {
      calls.push({ methodName, args: structuredClone(args) });

      if (methodName === "mod_scaffold_get_payload") {
        if (args["purpose"] === "authoring") {
          const artifact = state.authorArtifact ?? {
            id: ARTIFACT_ID,
            title: "Activity fixture",
            mode: "page" as const,
            content: null,
          };
          return {
            success: true,
            artifactAccessJson: JSON.stringify({
              status: "supported",
              artifact: {
                id: artifact.id,
                title: artifact.title,
                mode: artifact.mode,
              },
            }),
            artifactJson: JSON.stringify(artifact),
            assessmentSnapshotJson: "null",
            publicationStatusJson: JSON.stringify(publicationStatus()),
          };
        }

        if (!state.publishedLearnerContent) {
          return {
            success: true,
            artifactAccessJson: JSON.stringify({
              status: "not-published",
              artifact: { id: ARTIFACT_ID, title: "Scaffold", mode: "page" },
            }),
            artifactJson: "null",
            assessmentSnapshotJson: "null",
            learnerPublicationJson: JSON.stringify({ status: "not-published" }),
          };
        }

        return {
          success: true,
          artifactAccessJson: JSON.stringify({
            status: "supported",
            artifact: {
              id: ARTIFACT_ID,
              title: state.authorArtifact?.title ?? "Activity fixture",
              mode: "page",
            },
          }),
          artifactJson: "null",
          assessmentSnapshotJson: JSON.stringify(getAssessmentSnapshot(activeLearnerId)),
          learnerActivitySnapshotJson: JSON.stringify(getLearnerActivity(activeLearnerId)),
          learnerPublicationJson: JSON.stringify({
            status: "supported",
            learnerContent: structuredClone(state.publishedLearnerContent),
          }),
        };
      }

      if (methodName === "mod_scaffold_save_content") {
        const artifact = ScaffoldArtifactSchema.parse(JSON.parse(String(args["artifactjson"])));
        if (!artifact.content) throw new Error("Expected a saved authoring document.");
        state.authorArtifact = structuredClone({ ...artifact, content: artifact.content });
        state.currentRevision = `rev-activity-${calls.length + 1}`;
        return {
          success: true,
          artifactRevision: state.currentRevision,
        };
      }

      if (methodName === "mod_scaffold_publish_content") {
        const sourceRevision = String(args["sourceartifactrevision"]);
        if (sourceRevision !== state.currentRevision) {
          throw new MoodleServiceError("Stale revision", {
            errorCode: "publicationstaleartifactrevision",
            debugInfo: null,
            exceptionName: "moodle_exception",
          });
        }
        const learnerContent = ScaffoldDocumentContentSchema.parse(
          JSON.parse(String(args["learnercontentjson"])),
        );
        const assessmentTargets = AssessmentTargetContractSchema.array().parse(
          JSON.parse(String(args["assessmenttargetsjson"])),
        );
        state.publishedLearnerContent = learnerContent;
        state.assessmentTargets = assessmentTargets;
        state.publishedRevision = sourceRevision;
        state.publishedAt = "2026-12-27T08:00:00Z";
        return {
          success: true,
          publicationStatusJson: JSON.stringify(publicationStatus()),
        };
      }

      if (methodName === "mod_scaffold_save_learner_activity") {
        const blockId = String(args["blockid"]);
        const rawRecord: unknown = JSON.parse(String(args["recordjson"]));
        if (!isRecord(rawRecord) || "updatedAt" in rawRecord) {
          throw new Error("Expected learner activity save data without a host timestamp.");
        }
        const { updatedAt: _fixtureTimestamp, ...requested } = LearnerActivityRecordSchema.parse({
          ...rawRecord,
          updatedAt: "2026-12-27T08:01:00Z",
        });
        const gate = activitySaveQueue.shift();
        if (gate) {
          gate.notifyCalled({ blockId, record: structuredClone(requested) });
          await gate.settlement.promise;
        }
        const timestamp = `2026-12-27T08:01:${String(state.nextTimestampIndex).padStart(2, "0")}Z`;
        state.nextTimestampIndex += 1;
        const authoritativeRecord: LearnerActivityRecord = {
          ...requested,
          updatedAt: timestamp,
        };
        const snapshot = getLearnerActivity(activeLearnerId);
        snapshot.activities[blockId] = authoritativeRecord;
        state.learnerActivityByUser.set(activeLearnerId, snapshot);
        return {
          success: true,
          recordJson: JSON.stringify(authoritativeRecord),
        };
      }

      if (methodName === "mod_scaffold_load_learner_activity") {
        return {
          success: true,
          snapshotJson: JSON.stringify(getLearnerActivity(activeLearnerId)),
        };
      }

      if (methodName === "mod_scaffold_submit_assessment") {
        const targetId = String(args["targetid"]);
        const response = SingleSelectResponseSchema.parse(JSON.parse(String(args["responsejson"])));
        const expectedAttemptNumber = Number(args["expectedattemptnumber"] ?? 0);
        const gate = assessmentSubmitQueue.shift();
        if (gate) {
          gate.notifyCalled({
            targetId,
            response: structuredClone(response),
            expectedAttemptNumber,
          });
          await gate.settlement.promise;
        }
        const target = state.assessmentTargets.find((item) => item.targetId === targetId);
        if (!target || target.assessment.kind !== "single-select") {
          throw new MoodleServiceError("Target not found", {
            errorCode: "invalidparameter",
            debugInfo: null,
            exceptionName: "invalid_parameter_exception",
          });
        }
        // Server-side grading using stored private assessment target and real showAnswer projection policy.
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
          response,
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
        return {
          success: true,
          outcomeJson: JSON.stringify({ problem }),
        };
      }

      if (methodName === "mod_scaffold_resolve_media") {
        const mediaId = typeof args["mediaid"] === "string" ? args["mediaid"] : "";
        if (options.resolveMedia) {
          const url = await options.resolveMedia(mediaId);
          return {
            success: true,
            mediaId,
            url,
          };
        }
        if (state.failMissingMedia && mediaId === ACTIVITY_FIXTURE_MISSING_MEDIA_ID) {
          throw new MoodleServiceError("Requested media file was not found.", {
            errorCode: "medianotfound",
            debugInfo: null,
            exceptionName: "moodle_exception",
          });
        }
        return {
          success: true,
          mediaId,
          url: `https://moodle.example/pluginfile.php/100/mod_scaffold/media/7/${mediaId}`,
        };
      }

      if (methodName === "mod_scaffold_accept_learning_event") {
        return { success: true };
      }

      throw new Error(`Unexpected Moodle AJAX method: ${methodName}`);
    },
  };

  return {
    state,
    calls,
    ajaxBridge,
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
      const settlement = createDeferred<void>();
      assessmentSubmitQueue.push({ notifyCalled: called.resolve, settlement });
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
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  delete window.ScaffoldMoodleAjax;
  vi.unstubAllGlobals();
});

describe("Moodle RIZ-627 A3 page-activity (Flashcards + MCQ) integration", () => {
  it("enables Activity creation on a blank Moodle activity and publishes/reopens the Flashcards + MCQ fixture without leaking answer keys", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application);
    const blankHarness = createMoodleHostHarness(null);
    window.ScaffoldMoodleAjax = blankHarness.ajaxBridge;

    const blankView = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Create Flashcards activity" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create Multiple choice activity" }),
    ).toBeInTheDocument();
    blankView.unmount();

    const harness = createMoodleHostHarness({
      id: ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
      content: fixture.content,
    });
    window.ScaffoldMoodleAjax = harness.ajaxBridge;

    const authoringView = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );

    const publishButton = await screen.findByRole(
      "button",
      { name: /^Publish$/i },
      { timeout: 3_000 },
    );
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    await user.click(publishButton);

    await waitFor(() => {
      expect(harness.state.publishedLearnerContent).not.toBeNull();
    });

    const publishedLearnerJson = JSON.stringify(harness.state.publishedLearnerContent);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_SURFACE_VARIANT);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(publishedLearnerJson).toContain(ACTIVITY_FIXTURE_IDS.mcq);
    // Answer keys and gated feedback never enter learner publication.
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

    // Reopen authoring on the published page-activity and verify it stays intact.
    authoringView.unmount();
    const reopenedAuthoring = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );

    await waitFor(() => {
      expect(
        reopenedAuthoring.container.querySelector('[data-surface-variant="page-activity"]'),
      ).not.toBeNull();
    });
    expect(reopenedAuthoring.container.querySelector('[data-node="flashcard"]')).not.toBeNull();
    expect(reopenedAuthoring.container.querySelector('[data-node="mcq"]')).not.toBeNull();
  });

  it("embeds without extra navigation, maintains focus, grades server-side, completes, resumes, and isolates learners", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application);
    const harness = createMoodleHostHarness({
      id: ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
      content: fixture.content,
    });
    window.ScaffoldMoodleAjax = harness.ajaxBridge;

    // Publish the exact Flashcards + MCQ fixture through Moodle authoring.
    const authoring = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );
    const publishButton = await screen.findByRole("button", { name: /^Publish$/i });
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    await user.click(publishButton);
    await waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    authoring.unmount();

    // Learner A opens the published Moodle learner route.
    harness.setActiveLearner("learner-a");
    const learnerAConfig = {
      cmid: CMID,
      scaffoldid: 7,
      surface: "learner" as const,
      wwwroot: "https://moodle.example",
      sesskey: "sesskey",
    };
    const learnerAMount = render(<MoodleLearnerRoot config={learnerAConfig} />);

    const player = await screen.findByTestId("page-player");
    expect(player).toHaveAttribute("data-runtime-player", "page");
    expect(player).toHaveAttribute("data-page-presentation", "compact");
    expect(
      learnerAMount.container.querySelector(".sc-page-activity-surface-runtime-view"),
    ).not.toBeNull();
    // No extra navigation or authoring chrome in embedded learner delivery.
    expect(learnerAMount.container.querySelector("nav")).toBeNull();
    expect(screen.queryByRole("link", { name: "Back to activity" })).toBeNull();
    expect(screen.queryByTestId("slideshow-controls")).toBeNull();
    expect(screen.queryByTestId("scaffold-authoring-entry")).toBeNull();

    // Verify rendered DOM and learner payload contain no answer keys or secret feedback.
    expect(learnerAMount.container.innerHTML).not.toContain("correctOptionId");
    expect(learnerAMount.container.innerHTML).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);

    // Focus moves cleanly across Flashcards controls and MCQ options + submit.
    const flipButton = await screen.findByRole("button", { name: /^Flip card/i });
    flipButton.focus();
    expect(document.activeElement).toBe(flipButton);

    // Complete all 3 flashcards via flip + "Got it" mastery rating (rating advances automatically).
    for (let cardIndex = 0; cardIndex < fixture.flashcardCardIds.length; cardIndex += 1) {
      await user.click(await screen.findByRole("button", { name: /^Flip card/i }));
      const gotItButton = await screen.findByRole("button", { name: /Mark as got it/i });
      gotItButton.focus();
      expect(document.activeElement).toBe(gotItButton);
      await user.click(gotItButton);
    }

    await waitFor(() => {
      const savedFlashcard =
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ];
      expect(savedFlashcard?.completed).toBe(true);
    });

    // Learner A focuses and submits the correct MCQ option (graded server-side).
    const choiceRadios = screen.getAllByRole("radio");
    expect(choiceRadios).toHaveLength(2);
    const correctChoiceIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqCorrectOptionId);
    const wrongChoiceIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqWrongOptionId);
    const learnerAChoice = requirePresent(choiceRadios[correctChoiceIndex]);
    learnerAChoice.focus();
    expect(document.activeElement).toBe(learnerAChoice);
    await user.click(learnerAChoice);

    const submitButton = screen.getByRole("button", { name: /^Submit$/i });
    submitButton.focus();
    expect(document.activeElement).toBe(submitButton);
    await user.click(submitButton);

    await waitFor(() => {
      const problem =
        harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
      expect(problem?.submitted).toBe(true);
      expect(problem?.submissionResult?.isCorrect).toBe(true);
      expect(problem?.submissionResult?.score.scaled).toBe(1);
      expect(problem?.submissionResult?.feedback).toBeNull();
    });
    expect(learnerAMount.container.innerHTML).not.toContain(ACTIVITY_FIXTURE_SECRET_FEEDBACK);

    // Unmount and reopen Learner A -> Flashcards completion & MCQ graded result resume cleanly.
    learnerAMount.unmount();
    const learnerAReopened = render(<MoodleLearnerRoot config={learnerAConfig} />);
    await screen.findByTestId("page-player");
    await waitFor(() => {
      const reopenedRadios = screen.getAllByRole("radio");
      expect(reopenedRadios[correctChoiceIndex]).toBeChecked();
      expect(screen.getAllByText(/Deck complete/i).length).toBeGreaterThan(0);
    });
    learnerAReopened.unmount();

    // Cross-learner isolation: Learner B sees clean state and grades independently.
    harness.setActiveLearner("learner-b");
    const learnerBMount = render(<MoodleLearnerRoot config={learnerAConfig} />);
    await screen.findByTestId("page-player");

    expect(screen.queryByText(/Deck complete/i)).toBeNull();
    expect(screen.getAllByText(/Flip to study, rate as you go/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("group", { name: "Card, front showing" })).toBeInTheDocument();
    const learnerBRadios = screen.getAllByRole("radio");
    expect(learnerBRadios[correctChoiceIndex]).not.toBeChecked();
    expect(learnerBRadios[wrongChoiceIndex]).not.toBeChecked();

    await user.click(requirePresent(learnerBRadios[wrongChoiceIndex]));
    await user.click(screen.getByRole("button", { name: /^Submit$/i }));

    await waitFor(() => {
      const learnerBProblem =
        harness.state.assessmentByUser.get("learner-b")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
      expect(learnerBProblem?.submitted).toBe(true);
      expect(learnerBProblem?.submissionResult?.isCorrect).toBe(false);
      expect(learnerBProblem?.submissionResult?.score.scaled).toBe(0);
    });

    // Learner A's stored state remains completely unaffected by Learner B.
    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq]
        ?.submissionResult?.isCorrect,
    ).toBe(true);
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ]?.completed,
    ).toBe(true);
    const learnerBFlashcard =
      harness.state.learnerActivityByUser.get("learner-b")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ];
    expect(learnerBFlashcard?.completed ?? false).toBe(false);
    expect(learnerBFlashcard?.data?.["mastery"] ?? {}).toEqual({});
    expect(learnerBFlashcard?.data?.["flipped"] ?? {}).toEqual({});
    learnerBMount.unmount();
  });

  it("surfaces missing media and persistence failures explicitly without breaking the activity", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const fixture = createActivityFixtureContent(application, { includeMissingMedia: true });
    const harness = createMoodleHostHarness(
      {
        id: ARTIFACT_ID,
        title: "Activity fixture with media",
        mode: "page",
        content: fixture.content,
      },
      { failMissingMedia: true },
    );
    window.ScaffoldMoodleAjax = harness.ajaxBridge;

    // Publish fixture with the missing managed image block.
    const authoring = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );
    const publishButton = await screen.findByRole("button", { name: /^Publish$/i });
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    await user.click(publishButton);
    await waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    authoring.unmount();

    // Learner runtime surfaces missing media explicitly while Flashcards + MCQ stay usable.
    const learnerMount = render(
      <MoodleLearnerRoot
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "learner",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );

    await screen.findByTestId("page-player");
    await waitFor(() => {
      const imageStage = learnerMount.container.querySelector(".sc-course-image-block__stage");
      expect(imageStage).toHaveAttribute("data-image-state", "error");
      const imageError = imageStage?.querySelector<HTMLElement>(
        '.sc-course-image-block__error[role="alert"]',
      );
      expect(imageError).not.toBeNull();
      expect(imageError?.textContent).toBe("Image unavailable");
    });
    expect(
      harness.calls.some(
        (call) =>
          call.methodName === "mod_scaffold_resolve_media" &&
          call.args["mediaid"] === ACTIVITY_FIXTURE_MISSING_MEDIA_ID,
      ),
    ).toBe(true);

    const countCalls = (methodName: string): number =>
      harness.calls.filter((call) => call.methodName === methodName).length;
    const flashcardBlock = requirePresent(
      learnerMount.container.querySelector<HTMLElement>(".sc-course-flashcard-block"),
    );
    const mcqBlock = requirePresent(
      learnerMount.container.querySelector<HTMLElement>(".sc-course-assessment-shell"),
    );
    const imageStage = requirePresent(
      learnerMount.container.querySelector<HTMLElement>(".sc-course-image-block__stage"),
    );
    expect(flashcardBlock).not.toBeNull();
    expect(mcqBlock).not.toBeNull();
    expect(imageStage).not.toBeNull();

    // Wait for initial Flashcards bootstrap save to settle so deferred gates target learner actions.
    await waitFor(() => {
      expect(
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ]?.updatedAt,
      ).toBeTruthy();
    });
    // Scope alerts away from the deliberate missing image alert before failure injection.
    expect(within(flashcardBlock).queryByRole("alert")).toBeNull();
    expect(within(mcqBlock).queryByRole("alert")).toBeNull();
    expect(within(imageStage).getByRole("alert")).toHaveTextContent("Image unavailable");

    expect(imageStage).not.toHaveTextContent("Requested media file was not found.");
    const lookups = countCalls("mod_scaffold_resolve_media");
    await user.click(within(imageStage).getByRole("button", { name: "Retry loading image" }));
    await waitFor(() => {
      expect(countCalls("mod_scaffold_resolve_media")).toBe(lookups + 1);
      expect(within(imageStage).getByRole("alert").textContent).toBe("Image unavailable");
    });

    const card1Id = requirePresent(fixture.flashcardCardIds[0]);
    const card2Id = requirePresent(fixture.flashcardCardIds[1]);

    // Persistence failure on flashcard save surfaces a scoped role="alert" with redacted host detail,
    // retains local progress, and does not overwrite committed server state.
    const saveCallsBeforeFailure = countCalls("mod_scaffold_save_learner_activity");
    const failedFlipSave = harness.deferNextActivitySave();
    await user.click(within(flashcardBlock).getByRole("button", { name: /^Flip card/i }));
    const flipSaveRequest = await failedFlipSave.called;
    expect(flipSaveRequest.blockId).toBe(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(flipSaveRequest.record.data["flipped"]).toEqual({ [card1Id]: true });
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeFailure + 1);

    failedFlipSave.reject(
      new MoodleServiceError(
        "Moodle database write failed: SQLSTATE[HY000] wstoken=moodle-secret-save-123",
        {
          errorCode: "dmlwriteexception",
          debugInfo: "INSERT INTO mdl_scaffold_activity",
          exceptionName: "dml_write_exception",
        },
      ),
    );

    const flashcardAlert = await within(flashcardBlock).findByRole("alert");
    expect(flashcardAlert).toBeVisible();
    expect(flashcardAlert.textContent).toMatch(/couldn’t save your progress/i);
    expect(flashcardAlert.textContent).not.toMatch(
      /Moodle database write failed|SQLSTATE|wstoken|moodle-secret-save-123|dmlwriteexception|dml_write_exception|mdl_scaffold_activity/i,
    );
    expect(flashcardBlock.textContent).not.toMatch(
      /Moodle database write failed|SQLSTATE|wstoken|moodle-secret-save-123|dmlwriteexception|dml_write_exception|mdl_scaffold_activity/i,
    );
    expect(document.activeElement).not.toBe(flashcardAlert);
    expect(within(mcqBlock).queryByRole("alert")).toBeNull();
    expect(within(imageStage).getByRole("alert")).toHaveTextContent("Image unavailable");
    // Local progress (flipped card 1) is retained while committed server snapshot remains untouched.
    expect(
      within(flashcardBlock).getByRole("group", { name: "Card, back showing" }),
    ).toBeInTheDocument();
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
    await user.click(within(flashcardBlock).getByRole("button", { name: /Mark as got it/i }));
    const rateSaveRequest = await failedRateSave.called;
    expect(rateSaveRequest.record.data["mastery"]).toEqual({ [card1Id]: "gotIt" });
    await waitFor(() => {
      expect(within(flashcardBlock).getByText(/saving progress/i)).toBeInTheDocument();
      expect(within(flashcardBlock).queryByRole("alert")).toBeNull();
    });
    failedRateSave.reject(
      new MoodleServiceError(
        "Moodle database write failed: SQLSTATE[HY000] wstoken=moodle-secret-save-456",
        {
          errorCode: "dmlwriteexception",
          debugInfo: "UPDATE mdl_scaffold_activity",
          exceptionName: "dml_write_exception",
        },
      ),
    );

    const flashcardRetryAlert = await within(flashcardBlock).findByRole("alert");
    expect(flashcardRetryAlert).toBeVisible();
    expect(flashcardRetryAlert.textContent).toMatch(/couldn’t save your progress/i);
    expect(flashcardRetryAlert.textContent).not.toMatch(
      /SQLSTATE|wstoken|moodle-secret-save-456|dml_write_exception|mdl_scaffold_activity/i,
    );
    expect(within(flashcardBlock).getByText("1 of 3 mastered")).toBeInTheDocument();
    const retrySaveButton = within(flashcardBlock).getByRole("button", { name: "Retry save" });
    expect(retrySaveButton).toBeVisible();
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ]?.data?.["mastery"] ?? {},
    ).toEqual({});

    const saveCallsBeforeRetry = countCalls("mod_scaffold_save_learner_activity");
    const retrySaveGate = harness.deferNextActivitySave();
    await user.click(retrySaveButton);
    const retrySaveRequest = await retrySaveGate.called;
    expect(retrySaveRequest.blockId).toBe(ACTIVITY_FIXTURE_IDS.flashcard);
    expect(retrySaveRequest.record.data["mastery"]).toEqual({ [card1Id]: "gotIt" });
    expect(retrySaveRequest.record.data["currentCardId"]).toBe(card2Id);
    expect(retrySaveRequest.record.completed).toBe(false);
    await waitFor(() => {
      expect(within(flashcardBlock).getByText(/saving progress/i)).toBeInTheDocument();
      expect(within(flashcardBlock).queryByRole("alert")).toBeNull();
    });
    expect(within(flashcardBlock).queryByRole("button", { name: "Retry save" })).toBeNull();
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeRetry + 1);

    retrySaveGate.commit();
    await waitFor(() => {
      expect(within(flashcardBlock).queryByRole("alert")).toBeNull();
      expect(within(flashcardBlock).queryByText(/saving progress/i)).toBeNull();
    });
    expect(within(flashcardBlock).queryByRole("button", { name: "Retry save" })).toBeNull();
    expect(within(flashcardBlock).getByText("1 of 3 mastered")).toBeInTheDocument();
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeRetry + 1);
    expect(
      harness.state.learnerActivityByUser.get("learner-a")?.activities[
        ACTIVITY_FIXTURE_IDS.flashcard
      ]?.data?.["mastery"],
    ).toEqual({ [card1Id]: "gotIt" });
    expect(within(imageStage).getByRole("alert")).toHaveTextContent("Image unavailable");

    // Subsequent flashcard progress saves normally after recovery.
    const saveCallsBeforeResumedFlip = countCalls("mod_scaffold_save_learner_activity");
    await user.click(within(flashcardBlock).getByRole("button", { name: /^Flip card/i }));
    await waitFor(() => {
      const saved =
        harness.state.learnerActivityByUser.get("learner-a")?.activities[
          ACTIVITY_FIXTURE_IDS.flashcard
        ];
      expect(saved?.data?.["flipped"]).toMatchObject({ [card2Id]: true });
    });
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeResumedFlip + 1);
    expect(within(flashcardBlock).queryByRole("alert")).toBeNull();

    // Standalone MCQ submission: pending disables Submit, rejection surfaces scoped redacted alert,
    // preserves selected answer, re-enables Submit, and retry succeeds exactly once with no extra attempts.
    const correctChoiceIndex = fixture.mcqChoiceIds.indexOf(fixture.mcqCorrectOptionId);
    const radios = within(mcqBlock).getAllByRole("radio");
    const selectedRadio = requirePresent(radios[correctChoiceIndex]);
    await user.click(selectedRadio);
    expect(selectedRadio).toBeChecked();

    const submitCallsBeforeFailure = countCalls("mod_scaffold_submit_assessment");
    expect(submitCallsBeforeFailure).toBe(0);
    const failedSubmitGate = harness.deferNextAssessmentSubmit();
    const submitButton = within(mcqBlock).getByRole("button", { name: /^Submit$/i });
    expect(submitButton).not.toBeDisabled();
    await user.click(submitButton);

    const failedSubmitRequest = await failedSubmitGate.called;
    expect(failedSubmitRequest).toEqual({
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      response: { kind: "single-select", optionId: fixture.mcqCorrectOptionId },
      expectedAttemptNumber: 0,
    });
    await waitFor(() => {
      expect(within(mcqBlock).getByRole("button", { name: /^Submit$/i })).toBeDisabled();
      expect(within(mcqBlock).getByText(/submitting answer/i)).toBeInTheDocument();
    });
    expect(within(mcqBlock).queryByRole("alert")).toBeNull();
    // Clicking disabled Submit while pending must not send a duplicate request.
    await user.click(within(mcqBlock).getByRole("button", { name: /^Submit$/i }));
    expect(countCalls("mod_scaffold_submit_assessment")).toBe(submitCallsBeforeFailure + 1);

    failedSubmitGate.reject(
      new MoodleServiceError(
        "Assessment storage unavailable: SQLSTATE[08006] wstoken=moodle-secret-mcq-999",
        {
          errorCode: "dmlwriteexception",
          debugInfo: "SELECT * FROM mdl_scaffold_assessment",
          exceptionName: "dml_write_exception",
        },
      ),
    );

    const mcqAlert = await within(mcqBlock).findByRole("alert");
    expect(mcqAlert).toBeVisible();
    expect(mcqAlert.textContent).toMatch(/couldn’t submit your answer/i);
    expect(mcqAlert.textContent).not.toMatch(
      /Assessment storage unavailable|SQLSTATE|wstoken|moodle-secret-mcq-999|dmlwriteexception|dml_write_exception|mdl_scaffold_assessment/i,
    );
    expect(mcqBlock.textContent).not.toMatch(
      /Assessment storage unavailable|SQLSTATE|wstoken|moodle-secret-mcq-999|dmlwriteexception|dml_write_exception|mdl_scaffold_assessment/i,
    );
    expect(document.activeElement).not.toBe(mcqAlert);
    expect(selectedRadio).toBeChecked();
    expect(within(mcqBlock).queryByText(/submitting answer/i)).toBeNull();
    const submitButtonAfterFailure = within(mcqBlock).getByRole("button", { name: /^Submit$/i });
    expect(submitButtonAfterFailure).not.toBeDisabled();
    expect(
      harness.state.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq],
    ).toBeUndefined();
    expect(mcqBlock.querySelector("[data-assessment-submission-status]")).toBeNull();
    expect(mcqBlock.querySelector("[data-result-state]")).toBeNull();
    expect(within(flashcardBlock).queryByRole("alert")).toBeNull();
    expect(within(imageStage).getByRole("alert")).toHaveTextContent("Image unavailable");

    // Retry submit via re-enabled Submit -> succeeds exactly once with attemptNumber === 1.
    const retrySubmitGate = harness.deferNextAssessmentSubmit();
    await user.click(submitButtonAfterFailure);
    const retrySubmitRequest = await retrySubmitGate.called;
    expect(retrySubmitRequest).toEqual({
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      response: { kind: "single-select", optionId: fixture.mcqCorrectOptionId },
      expectedAttemptNumber: 0,
    });
    await waitFor(() => {
      expect(within(mcqBlock).getByRole("button", { name: /^Submit$/i })).toBeDisabled();
      expect(within(mcqBlock).getByText(/submitting answer/i)).toBeInTheDocument();
    });
    await user.click(within(mcqBlock).getByRole("button", { name: /^Submit$/i }));
    expect(countCalls("mod_scaffold_submit_assessment")).toBe(submitCallsBeforeFailure + 2);

    retrySubmitGate.commit();
    await waitFor(() => {
      expect(within(mcqBlock).queryByRole("alert")).toBeNull();
      expect(within(mcqBlock).queryByText(/submitting answer/i)).toBeNull();
      expect(
        mcqBlock.querySelector('[data-assessment-submission-status="correct"]'),
      ).not.toBeNull();
    });
    expect(countCalls("mod_scaffold_submit_assessment")).toBe(submitCallsBeforeFailure + 2);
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
    expect(within(imageStage).getByRole("alert")).toHaveTextContent("Image unavailable");

    // Remount learner view to prove both recovered Flashcard progress and retried MCQ state resume cleanly.
    const saveCallsBeforeRemount = countCalls("mod_scaffold_save_learner_activity");
    const submitCallsBeforeRemount = countCalls("mod_scaffold_submit_assessment");
    learnerMount.unmount();

    const resumedMount = render(
      <MoodleLearnerRoot
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "learner",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );
    await screen.findByTestId("page-player");
    await waitFor(() => {
      const resumedFlashcard = requirePresent(
        resumedMount.container.querySelector<HTMLElement>(".sc-course-flashcard-block"),
      );
      const resumedMcq = requirePresent(
        resumedMount.container.querySelector<HTMLElement>(".sc-course-assessment-shell"),
      );
      const resumedImageStage = requirePresent(
        resumedMount.container.querySelector<HTMLElement>(".sc-course-image-block__stage"),
      );
      expect(within(resumedFlashcard).getByText("1 of 3 mastered")).toBeInTheDocument();
      expect(
        within(resumedFlashcard).getByRole("group", { name: "Card, back showing" }),
      ).toBeInTheDocument();
      expect(within(resumedFlashcard).queryByRole("alert")).toBeNull();
      expect(within(resumedMcq).getAllByRole("radio")[correctChoiceIndex]).toBeChecked();
      expect(
        resumedMcq.querySelector('[data-assessment-submission-status="correct"]'),
      ).not.toBeNull();
      expect(within(resumedMcq).queryByRole("alert")).toBeNull();
      expect(within(resumedImageStage).getByRole("alert")).toHaveTextContent("Image unavailable");
    });
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeRemount);
    expect(countCalls("mod_scaffold_submit_assessment")).toBe(submitCallsBeforeRemount);
    resumedMount.unmount();

    // Authoring publication failure (stale revision) preserves active publication and surfaces visible UI feedback.
    const priorPublishedContent = structuredClone(harness.state.publishedLearnerContent);
    const priorAssessmentTargets = structuredClone(harness.state.assessmentTargets);
    const priorPublishedRevision = harness.state.publishedRevision;

    const authoringServices = createMoodleAuthoringHostServices(
      CMID,
      { id: ARTIFACT_ID, title: "Activity fixture with media" },
      {
        currentArtifactRevision: "stale-revision",
        publishedArtifactRevision: priorPublishedRevision,
        publishedAt: harness.state.publishedAt,
      },
    );
    const stalePublishResult = await authoringServices.learnerPublication.publish({
      sourceArtifactRevision: "stale-revision",
      artifact: {
        id: ARTIFACT_ID,
        title: "Stale overwrite attempt",
        mode: "page",
      },
      learnerContent: requirePresent(harness.state.publishedLearnerContent),
      assessmentTargets: [],
      assessmentGroups: [],
    } satisfies LearnerPublicationPayload);
    expect(stalePublishResult.isErr()).toBe(true);
    if (stalePublishResult.isErr()) {
      expect(stalePublishResult.error.reason).toBe("stale-artifact-revision");
    }

    // Exercise the authoring publish button UI when the server advances revision out-of-band.
    harness.state.currentRevision = "rev-activity-unpublished-draft";
    const staleAuthoring = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );
    const publishChangesButton = await screen.findByRole("button", { name: /^Publish changes$/i });
    await waitFor(() => expect(publishChangesButton).toHaveAttribute("aria-disabled", "false"));
    harness.state.currentRevision = "rev-activity-concurrent-server";
    await user.click(publishChangesButton);
    await waitFor(() => {
      const actionButton =
        staleAuthoring.container.querySelector<HTMLButtonElement>(".sc-app-publish-action");
      expect(actionButton).toHaveAttribute("data-publish-state", "stale-artifact-revision");
      expect(actionButton).toHaveAttribute("aria-disabled", "true");
      const message = "Save the latest revision before publishing.";
      expect(actionButton).toHaveAccessibleDescription(message);
      expect(
        within(staleAuthoring.container).getByText(message, { selector: '[role="status"]' }),
      ).toHaveAttribute("aria-live", "polite");
    });
    expect(harness.state.publishedLearnerContent).toEqual(priorPublishedContent);
    expect(harness.state.assessmentTargets).toEqual(priorAssessmentTargets);
    expect(harness.state.publishedRevision).toBe(priorPublishedRevision);

    staleAuthoring.unmount();
  });

  it("supports constrained height containers and compact auto-sizing in the Moodle learner iframe", () => {
    const hostViewport = document.createElement("div");
    hostViewport.style.maxHeight = "280px";
    hostViewport.style.overflowY = "auto";
    const mountContainer = document.createElement("div");
    hostViewport.append(mountContainer);
    document.body.append(hostViewport);

    const learnerConfig: MoodleOuterBootstrapConfig = {
      cmid: CMID,
      scaffoldid: 7,
      surface: "learner",
      bundleUrl: "https://moodle.example/mod/scaffold/public/moodle-ui.js",
      innerUrl: "https://moodle.example/mod/scaffold/public/moodle-learner-inner.html",
      wwwroot: "https://moodle.example",
      sesskey: "sesskey",
    };

    const frame = createIsolatedScaffoldFrame({
      container: mountContainer,
      config: learnerConfig,
      callMoodle: vi.fn(),
    });
    const url = new URL(frame.iframe.src);
    const sessionId = url.searchParams.get("sessionId") ?? "";

    frame.iframe.srcdoc = "<!doctype html><html><body></body></html>";
    const source = frame.iframe.contentWindow;
    if (!source) throw new Error("Expected Moodle learner iframe window");

    // Compact activity shrinks cleanly below the 384px bootstrap placeholder floor.
    window.dispatchEvent(
      new MessageEvent("message", {
        data: createMoodleBridgeLifecycleMessage({
          sessionId,
          messageType: "inner.heightChanged",
          payload: { height: 240.4 },
        }),
        origin: url.origin,
        source,
      }),
    );
    expect(frame.iframe.style.minHeight).toBe("0px");
    expect(frame.iframe.style.height).toBe("241px");
    expect(frame.iframe.style.overflow).toBe("");

    // Expanding content (e.g. MCQ feedback / taller flashcard) updates iframe height inside constrained host scroll viewport.
    window.dispatchEvent(
      new MessageEvent("message", {
        data: createMoodleBridgeLifecycleMessage({
          sessionId,
          messageType: "inner.heightChanged",
          payload: { height: 520.2 },
        }),
        origin: url.origin,
        source,
      }),
    );
    expect(frame.iframe.style.height).toBe("521px");
    expect(hostViewport.style.maxHeight).toBe("280px");
    expect(hostViewport.style.overflowY).toBe("auto");

    frame.destroy();
    hostViewport.remove();
  });

  it("isolates two Flashcards+MCQ copies across two learners, retains private server-side grading, and handles delayed media resolution", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const multiFixture = createMultiCopyActivityFixtureContent(application);
    const [copy1, copy2] = multiFixture.copies;

    let releaseDelayedMedia!: (url: string) => void;
    let delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });

    const harness = createMoodleHostHarness(
      {
        id: ARTIFACT_ID,
        title: "Multi-copy activity fixture",
        mode: "page",
        content: multiFixture.content,
      },
      {
        resolveMedia: async (mediaId: string) => {
          if (mediaId === multiFixture.mediaId) return delayedMediaPromise;
          return `https://moodle.example/pluginfile.php/100/mod_scaffold/media/7/${mediaId}`;
        },
      },
    );
    window.ScaffoldMoodleAjax = harness.ajaxBridge;

    // Publish two-copy Flashcards+MCQ+media document via Moodle authoring.
    const authoring = render(
      <MoodleApp
        config={{
          cmid: CMID,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
          wwwroot: "https://moodle.example",
          sesskey: "sesskey",
        }}
      />,
    );
    const publishButton = await screen.findByRole("button", { name: /^Publish$/i });
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    await user.click(publishButton);
    await waitFor(() => expect(harness.state.publishedLearnerContent).not.toBeNull());
    authoring.unmount();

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

    expect(harness.state.assessmentTargets).toHaveLength(2);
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
    const learnerConfig = {
      cmid: CMID,
      scaffoldid: 7,
      surface: "learner" as const,
      wwwroot: "https://moodle.example",
      sesskey: "sesskey",
    };
    const learnerAMount = render(<MoodleLearnerRoot config={learnerConfig} />);

    await screen.findByTestId("page-player");
    await waitFor(() => {
      expect(learnerAMount.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(
        2,
      );
      expect(learnerAMount.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(
        2,
      );
      expect(
        learnerAMount.container.querySelectorAll(".sc-course-image-block__stage"),
      ).toHaveLength(2);
    });

    // Release delayed media and confirm both copied image blocks resolve cleanly.
    const resolvedDiagramUrl = `https://moodle.example/pluginfile.php/100/mod_scaffold/media/7/${multiFixture.mediaId}`;
    releaseDelayedMedia(resolvedDiagramUrl);
    await waitFor(() => {
      const imgs = Array.from(
        learnerAMount.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });

    // Learner A completes ONLY Flashcards Copy 1 (leaving Copy 2 untouched).
    const flashcardDecksA = Array.from(
      learnerAMount.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    for (let cardIndex = 0; cardIndex < copy1.flashcardCardIds.length; cardIndex += 1) {
      const flip = requirePresent(
        Array.from(requirePresent(flashcardDecksA[0]).querySelectorAll("button")).find((btn) =>
          /^Flip card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
        ),
      );
      await user.click(flip);
      const gotIt = requirePresent(
        Array.from(requirePresent(flashcardDecksA[0]).querySelectorAll("button")).find((btn) =>
          /Mark as got it/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
        ),
      );
      await user.click(gotIt);
    }

    await waitFor(() => {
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
    const mcqShellsA = Array.from(
      learnerAMount.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    const copy1CorrectIdx = copy1.mcqChoiceIds.indexOf(copy1.mcqCorrectOptionId);
    const copy1WrongIdx = copy1.mcqChoiceIds.indexOf(copy1.mcqWrongOptionId);
    const copy2CorrectIdx = copy2.mcqChoiceIds.indexOf(copy2.mcqCorrectOptionId);
    const copy2WrongIdx = copy2.mcqChoiceIds.indexOf(copy2.mcqWrongOptionId);

    await user.click(
      requirePresent(
        requirePresent(mcqShellsA[0]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
          copy1CorrectIdx
        ],
      ),
    );
    await user.click(
      requirePresent(
        Array.from(requirePresent(mcqShellsA[0]).querySelectorAll("button")).find((btn) =>
          /^Submit$/i.test((btn.textContent ?? "").trim()),
        ),
      ),
    );
    await user.click(
      requirePresent(
        requirePresent(mcqShellsA[1]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
          copy2WrongIdx
        ],
      ),
    );
    await user.click(
      requirePresent(
        Array.from(requirePresent(mcqShellsA[1]).querySelectorAll("button")).find((btn) =>
          /^Submit$/i.test((btn.textContent ?? "").trim()),
        ),
      ),
    );

    await waitFor(() => {
      const probsA = harness.state.assessmentByUser.get("learner-a")?.problems;
      expect(probsA?.[copy1.mcqId]?.submissionResult?.isCorrect).toBe(true);
      expect(probsA?.[copy2.mcqId]?.submissionResult?.isCorrect).toBe(false);
    });
    learnerAMount.unmount();

    // Learner B mounts with clean state on BOTH copies and delayed media.
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-b");
    const learnerBMount = render(<MoodleLearnerRoot config={learnerConfig} />);
    await screen.findByTestId("page-player");
    releaseDelayedMedia(resolvedDiagramUrl);

    await waitFor(() => {
      expect(learnerBMount.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(
        2,
      );
      expect(learnerBMount.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(
        2,
      );
    });
    expect(screen.queryByText(/Deck complete/i)).toBeNull();
    const allRadiosB = Array.from(
      learnerBMount.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(allRadiosB).toHaveLength(4);
    expect(allRadiosB.every((radio) => !radio.checked)).toBe(true);

    // Learner B completes ONLY Flashcards Copy 2, and grades opposite on MCQs (Copy 1 wrong, Copy 2 correct).
    const flashcardDecksB = Array.from(
      learnerBMount.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    for (let cardIndex = 0; cardIndex < copy2.flashcardCardIds.length; cardIndex += 1) {
      const flip = requirePresent(
        Array.from(requirePresent(flashcardDecksB[1]).querySelectorAll("button")).find((btn) =>
          /^Flip card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
        ),
      );
      await user.click(flip);
      const gotIt = requirePresent(
        Array.from(requirePresent(flashcardDecksB[1]).querySelectorAll("button")).find((btn) =>
          /Mark as got it/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
        ),
      );
      await user.click(gotIt);
    }

    const mcqShellsB = Array.from(
      learnerBMount.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    await user.click(
      requirePresent(
        requirePresent(mcqShellsB[0]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
          copy1WrongIdx
        ],
      ),
    );
    await user.click(
      requirePresent(
        Array.from(requirePresent(mcqShellsB[0]).querySelectorAll("button")).find((btn) =>
          /^Submit$/i.test((btn.textContent ?? "").trim()),
        ),
      ),
    );
    await user.click(
      requirePresent(
        requirePresent(mcqShellsB[1]).querySelectorAll<HTMLInputElement>('input[type="radio"]')[
          copy2CorrectIdx
        ],
      ),
    );
    await user.click(
      requirePresent(
        Array.from(requirePresent(mcqShellsB[1]).querySelectorAll("button")).find((btn) =>
          /^Submit$/i.test((btn.textContent ?? "").trim()),
        ),
      ),
    );

    await waitFor(() => {
      expect(
        harness.state.learnerActivityByUser.get("learner-b")?.activities[copy2.flashcardId]
          ?.completed,
      ).toBe(true);
      const probsB = harness.state.assessmentByUser.get("learner-b")?.problems;
      expect(probsB?.[copy1.mcqId]?.submissionResult?.isCorrect).toBe(false);
      expect(probsB?.[copy2.mcqId]?.submissionResult?.isCorrect).toBe(true);
    });

    // Verify full 2-copy x 2-learner isolation: Learner A remains completely untouched!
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
    learnerBMount.unmount();

    const countCalls = (methodName: string): number =>
      harness.calls.filter((call) => call.methodName === methodName).length;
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
      await waitFor(() => {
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

    const saveCallsBeforeRemounts = countCalls("mod_scaffold_save_learner_activity");
    const submitCallsBeforeRemounts = countCalls("mod_scaffold_submit_assessment");
    const payloadCallsBeforeRemounts = countCalls("mod_scaffold_get_payload");
    const loadActivityCallsBeforeRemounts = countCalls("mod_scaffold_load_learner_activity");

    // Remount Learner A via MoodleLearnerRoot (payload port) after both learners interacted.
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-a");
    const learnerARemount = render(<MoodleLearnerRoot config={learnerConfig} />);
    await screen.findByTestId("page-player");
    releaseDelayedMedia(resolvedDiagramUrl);
    await assertTwoCopyResumedUi(learnerARemount.container, {
      copy1FlashcardComplete: true,
      copy2FlashcardComplete: false,
      copy1CheckedIdx: copy1CorrectIdx,
      copy1Correct: true,
      copy2CheckedIdx: copy2WrongIdx,
      copy2Correct: false,
    });
    await waitFor(() => {
      const imgs = Array.from(
        learnerARemount.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });
    learnerARemount.unmount();

    // Also remount Learner A through MoodleLearnerApp without initial learnerActivitySnapshot
    // to prove createMoodleLearnerActivityPort().load resumes both copies via AJAX port.
    delayedMediaPromise = Promise.resolve(resolvedDiagramUrl);
    const learnerAPortRemount = render(
      <MoodleLearnerApp
        artifact={{ id: ARTIFACT_ID, title: "Multi-copy activity fixture", mode: "page" }}
        cmid={CMID}
        publication={{
          status: "supported",
          learnerContent: structuredClone(requirePresent(harness.state.publishedLearnerContent)),
        }}
        assessmentSnapshot={structuredClone(
          requirePresent(harness.state.assessmentByUser.get("learner-a")),
        )}
        wwwroot="https://moodle.example"
      />,
    );
    await screen.findByTestId("page-player");
    await assertTwoCopyResumedUi(learnerAPortRemount.container, {
      copy1FlashcardComplete: true,
      copy2FlashcardComplete: false,
      copy1CheckedIdx: copy1CorrectIdx,
      copy1Correct: true,
      copy2CheckedIdx: copy2WrongIdx,
      copy2Correct: false,
    });
    learnerAPortRemount.unmount();

    // Remount Learner B via MoodleLearnerRoot (payload port) after both learners interacted.
    delayedMediaPromise = new Promise<string>((resolve) => {
      releaseDelayedMedia = resolve;
    });
    harness.setActiveLearner("learner-b");
    const learnerBRemount = render(<MoodleLearnerRoot config={learnerConfig} />);
    await screen.findByTestId("page-player");
    releaseDelayedMedia(resolvedDiagramUrl);
    await assertTwoCopyResumedUi(learnerBRemount.container, {
      copy1FlashcardComplete: false,
      copy2FlashcardComplete: true,
      copy1CheckedIdx: copy1WrongIdx,
      copy1Correct: false,
      copy2CheckedIdx: copy2CorrectIdx,
      copy2Correct: true,
    });
    await waitFor(() => {
      const imgs = Array.from(
        learnerBRemount.container.querySelectorAll<HTMLImageElement>(
          ".sc-course-image-block__stage img",
        ),
      );
      expect(imgs).toHaveLength(2);
      expect(imgs.every((img) => img.getAttribute("src") === resolvedDiagramUrl)).toBe(true);
    });
    learnerBRemount.unmount();

    // Also remount Learner B through MoodleLearnerApp without initial learnerActivitySnapshot
    // to prove createMoodleLearnerActivityPort().load resumes both copies independently.
    delayedMediaPromise = Promise.resolve(resolvedDiagramUrl);
    const learnerBPortRemount = render(
      <MoodleLearnerApp
        artifact={{ id: ARTIFACT_ID, title: "Multi-copy activity fixture", mode: "page" }}
        cmid={CMID}
        publication={{
          status: "supported",
          learnerContent: structuredClone(requirePresent(harness.state.publishedLearnerContent)),
        }}
        assessmentSnapshot={structuredClone(
          requirePresent(harness.state.assessmentByUser.get("learner-b")),
        )}
        wwwroot="https://moodle.example"
      />,
    );
    await screen.findByTestId("page-player");
    await assertTwoCopyResumedUi(learnerBPortRemount.container, {
      copy1FlashcardComplete: false,
      copy2FlashcardComplete: true,
      copy1CheckedIdx: copy1WrongIdx,
      copy1Correct: false,
      copy2CheckedIdx: copy2CorrectIdx,
      copy2Correct: true,
    });
    learnerBPortRemount.unmount();

    // Remounting exercised payload + learner-activity load ports with zero extra saves or submits.
    expect(countCalls("mod_scaffold_get_payload")).toBe(payloadCallsBeforeRemounts + 2);
    expect(countCalls("mod_scaffold_load_learner_activity")).toBe(
      loadActivityCallsBeforeRemounts + 2,
    );
    expect(countCalls("mod_scaffold_save_learner_activity")).toBe(saveCallsBeforeRemounts);
    expect(countCalls("mod_scaffold_submit_assessment")).toBe(submitCallsBeforeRemounts);
  }, 15_000);
});
