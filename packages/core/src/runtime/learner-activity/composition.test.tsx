// @vitest-environment happy-dom

import { cleanup, render, waitFor } from "@testing-library/react";
import type { JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { AssessmentPort, LearnerActivityPort } from "@/host/ports";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";

import { ContentRuntimeHost } from "../app/ContentRuntimeHost";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { scopeAssessmentProblemId } from "../assessment/assessment-store";
import type { AssessmentStoreApi } from "../assessment/types";
import type { LearnerActivityStoreApi } from "./types";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

const capturedStores = vi.hoisted(() => ({
  assessment: new Map<string, AssessmentStoreApi | null>(),
  learnerActivity: new Map<string, LearnerActivityStoreApi | null>(),
}));

vi.mock("../players/page/PagePlayer", async () => {
  const { useEffect } = await import("react");
  const { useAssessmentStoreApi } = await import("../assessment/AssessmentRuntimeProvider");
  const { useScopedLearnerActivityApi } = await import("./LearnerActivityRuntimeProvider");

  return {
    PagePlayer({ surfaceId }: { surfaceId: string }) {
      const assessmentStore = useAssessmentStoreApi();
      const learnerActivityStore = useScopedLearnerActivityApi();

      useEffect(() => {
        capturedStores.assessment.set(surfaceId, assessmentStore);
        capturedStores.learnerActivity.set(surfaceId, learnerActivityStore);
      }, [assessmentStore, learnerActivityStore, surfaceId]);

      return <div data-testid={`composition-player-${surfaceId}`} />;
    },
  };
});

afterEach(() => {
  cleanup();
  capturedStores.assessment.clear();
  capturedStores.learnerActivity.clear();
  vi.restoreAllMocks();
});

function runtimeContent(surfaceId: string): JSONContent {
  return createScaffoldDocumentContent({ mode: "page", surfaceId });
}

function runtimePublication(surfaceId: string) {
  return { status: "supported" as const, learnerContent: runtimeContent(surfaceId) };
}

function storesFor(surfaceId: string) {
  const assessment = capturedStores.assessment.get(surfaceId);
  const learnerActivity = capturedStores.learnerActivity.get(surfaceId);

  if (!assessment || !learnerActivity) {
    throw new Error(`runtime stores were not captured for ${surfaceId}`);
  }

  return { assessment, learnerActivity };
}

function registerAssessment(store: AssessmentStoreApi, problemId: string) {
  const identity = {
    authoredBlockId: problemId,
    targetId: problemId.replace(/^problem/, "target0"),
    interactionKind: "single-select" as const,
  };

  store.getState().register({
    ...identity,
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
        hints: false,
        showAnswer: false,
        summaryFeedback: true,
        perItemFeedback: true,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: false,
        points: 1,
        maxAttempts: null,
      },
      hintsTotal: 0,
      learningEventDefinition: {
        interaction: { kind: "single-select", options: [] },
      },
    },
  });

  return identity;
}

function ensureChecklist(store: LearnerActivityStoreApi, blockId: string) {
  store.getState().ensureActivity({
    blockId,
    activityKind: "checklist",
    initial: { data: { checked: { "item-1": false } }, completed: false },
  });
}

describe("learner activity runtime composition", () => {
  it("keeps no-port learner activity local and independent from assessment", async () => {
    const mounted = render(
      <ScaffoldServicesProvider ports={{}}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-one"
          publication={runtimePublication("noport000001")}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(capturedStores.assessment.size).toBe(1));
    const { assessment, learnerActivity } = storesFor("noport000001");

    ensureChecklist(learnerActivity, "check0000001");
    learnerActivity.getState().setCompleted("check0000001", true);

    expect(learnerActivity.getState().activities["check0000001"]?.completed).toBe(true);
    expect(learnerActivity.getState().saves["check0000001"]).toMatchObject({
      status: "unavailable",
      error: null,
    });
    expect(assessment.getState().durable).toEqual({ problems: {}, quizzes: {} });

    const assessmentIdentity = registerAssessment(assessment, "problem000001");
    assessment.getState().setLocalResponse(assessmentIdentity, { choice: "option000001" });

    expect(assessment.getState().durable.problems).not.toEqual({});
    expect(learnerActivity.getState().activities["check0000001"]?.completed).toBe(true);
    expect(assessment.getState()).not.toHaveProperty("progress");
    expect(learnerActivity.getState()).not.toHaveProperty("progress");

    mounted.unmount();
    expect(assessment.getState().durable.problems).not.toEqual({});
    expect(learnerActivity.getState().activities["check0000001"]?.completed).toBe(true);
  });

  it("contains persistence failures within their owning sibling domain", async () => {
    const learnerActivityPort: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save: vi.fn(async () => Promise.reject(new Error("activity save denied"))),
    };
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async () => Promise.reject(new Error("assessment submit denied"))),
    };

    render(
      <ScaffoldServicesProvider
        ports={{ assessment: assessmentPort, learnerActivity: learnerActivityPort }}
      >
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-one"
          publication={runtimePublication("failure00001")}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(capturedStores.assessment.size).toBe(1));
    const { assessment, learnerActivity } = storesFor("failure00001");

    ensureChecklist(learnerActivity, "check0000001");
    await waitFor(() =>
      expect(learnerActivity.getState().saves["check0000001"]?.status).toBe("error"),
    );
    expect(assessment.getState().durable).toEqual({ problems: {}, quizzes: {} });

    const assessmentIdentity = registerAssessment(assessment, "problem000001");
    assessment.getState().setLocalResponse(assessmentIdentity, { choice: "option000001" });
    await expect(assessment.getState().submit(assessmentIdentity)).resolves.toBeNull();

    const requests = assessment.getState().requests;
    expect(Object.keys(requests)).not.toContain(assessmentIdentity.authoredBlockId);
    expect(Object.values(assessment.getState().requests)[0]).toMatchObject({
      status: "error",
      error: "assessment submit denied",
    });
    expect(learnerActivity.getState().activities["check0000001"]?.data).toEqual({
      checked: { "item-1": false },
    });
    expect(learnerActivity.getState().saves["check0000001"]?.error).toBe("activity save denied");
  });

  it("unmounts one same-artifact root without changing the surviving stores", async () => {
    const first = render(
      <ScaffoldServicesProvider ports={{}}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="shared-artifact"
          publication={runtimePublication("firstsurf001")}
        />
      </ScaffoldServicesProvider>,
    );
    render(
      <ScaffoldServicesProvider ports={{}}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="shared-artifact"
          publication={runtimePublication("secondsurf01")}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(capturedStores.assessment.size).toBe(2));
    const firstStores = storesFor("firstsurf001");
    const secondStores = storesFor("secondsurf01");

    expect(firstStores.assessment).not.toBe(secondStores.assessment);
    expect(firstStores.learnerActivity).not.toBe(secondStores.learnerActivity);

    const blockId = "check0000002";
    const problemId = "problem000002";
    const scopedId = scopeAssessmentProblemId("shared-artifact", problemId);
    ensureChecklist(firstStores.learnerActivity, blockId);
    const firstIdentity = registerAssessment(firstStores.assessment, problemId);
    const expectFirstRoot = () => {
      expect(firstStores.learnerActivity.getState().activities[blockId]).toMatchObject({
        completed: false,
        data: { checked: { "item-1": false } },
      });
      expect(Object.values(firstStores.assessment.getState().registrations)).toMatchObject([
        {
          problemId: scopedId,
          targetId: firstIdentity.targetId,
          interactionKind: firstIdentity.interactionKind,
        },
      ]);
    };
    expectFirstRoot();
    expect(secondStores.learnerActivity.getState().activities).toEqual({});
    expect(secondStores.assessment.getState().registrations).toEqual({});

    first.unmount();
    expectFirstRoot();
    expect(secondStores.learnerActivity.getState().activities).toEqual({});
    expect(secondStores.assessment.getState().registrations).toEqual({});

    ensureChecklist(secondStores.learnerActivity, blockId);
    secondStores.learnerActivity.getState().setCompleted(blockId, true);
    const secondIdentity = registerAssessment(secondStores.assessment, problemId);
    expect(secondStores.learnerActivity.getState().activities[blockId]).toMatchObject({
      completed: true,
      data: { checked: { "item-1": false } },
    });
    expect(Object.values(secondStores.assessment.getState().registrations)).toMatchObject([
      {
        problemId: scopedId,
        targetId: secondIdentity.targetId,
        interactionKind: secondIdentity.interactionKind,
      },
    ]);
    expectFirstRoot();
  });
});
