// @vitest-environment happy-dom
import { requirePresent } from "../../testing/require-present.test-helper";

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  AssessmentInteractionContract,
  AssessmentInteractionKind,
  AssessmentResponseValue,
  AssessmentResult,
} from "@scaffold/contracts";

import { categoriseResponseCodec } from "@/editor/assessment/categorise/assessment";
import { fillBlanksResponseCodec } from "@/editor/assessment/fill-blanks/assessment";
import { matchingResponseCodec } from "@/editor/assessment/matching/assessment";
import { mcqResponseCodec } from "@/editor/assessment/mcq/assessment";
import { multiselectResponseCodec } from "@/editor/assessment/multiselect/assessment";
import { sequencingResponseCodec } from "@/editor/assessment/sequencing/assessment";
import { RuntimeAssessmentControls } from "@/editor/blocks/assessment/shared/chrome/AssessmentControls";
import type { AssessmentCapabilityResponseDefinition } from "@/editor/blocks/block-definition";
import type { AssessmentPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  AssessmentRuntimeProvider,
  useAssessmentStoreApi,
} from "@/runtime/assessment/AssessmentRuntimeProvider";
import { assessmentProblemOutcome } from "@/runtime/assessment/test-utils";
import type { AssessmentStoreApi } from "@/runtime/assessment/types";

import {
  useAssessmentRuntimeForTarget,
  type AssessmentRuntimeController,
  type AssessmentRuntimeProblemConfig,
} from "./use-assessment-runtime";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type CheckReturn = Awaited<ReturnType<NonNullable<AssessmentPort["check"]>>>;

function checkOutcome(
  response: AssessmentResponseValue,
  isCorrect: boolean,
  attemptNumber = 1,
): CheckReturn {
  const result: AssessmentResult = {
    isCorrect,
    score: { scaled: isCorrect ? 1 : 0 },
    feedback: null,
    items: {},
  };
  return assessmentProblemOutcome(result, {
    response,
    attemptNumber,
    checkResult: result,
    submitted: false,
    submissionResult: null,
  });
}

function bindCodec(
  codec: AssessmentCapabilityResponseDefinition,
  interaction: AssessmentInteractionContract,
): AssessmentCapabilityResponseDefinition {
  return {
    schema: codec.schema,
    toContractResponse: (response) => codec.toContractResponse(response, interaction),
    fromContractResponse: (response) => codec.fromContractResponse(response, interaction),
    hasResponse: (response) => codec.hasResponse(response, interaction),
  };
}

function makeProblemConfig({
  targetId,
  interaction,
  codec,
  feedbackMode = "immediate",
  maxAttempts = 3,
  maxSelect = null,
}: {
  targetId: string;
  interaction: AssessmentInteractionContract;
  codec: AssessmentCapabilityResponseDefinition;
  feedbackMode?: "immediate" | "on_submit";
  maxAttempts?: number | null;
  maxSelect?: number | null;
}): AssessmentRuntimeProblemConfig {
  const kind = interaction.kind;
  return {
    kind,
    targetId,
    interactionKind: kind,
    learningEventDefinition: { interaction },
    choiceMode: kind === "single-select" ? "single" : kind === "multi-select" ? "multiple" : null,
    feedbackMode,
    maxAttempts,
    maxSelect,
    currentOptionIds:
      interaction.kind === "single-select" || interaction.kind === "multi-select"
        ? interaction.options.map((option) => option.id)
        : [],
    responseName: `resp-${targetId}`,
    legend: "Question",
    placeholder: "Answer",
    showAnswerEnabled: true,
    experience: {
      submit: true,
      attempts: true,
      hints: false,
      showAnswer: true,
      summaryFeedback: true,
      perItemFeedback: false,
    },
    hintsTotal: 0,
    points: 1,
    isGraded: true,
    responseCodec: bindCodec(codec, interaction),
  };
}

function runtimeHasKind<K extends AssessmentInteractionKind>(
  runtime: AssessmentRuntimeController,
  kind: K,
): runtime is AssessmentRuntimeController<K> {
  return runtime.interaction.kind === kind;
}

function renderHarness<K extends AssessmentInteractionKind>({
  artifactId,
  config,
  kind,
  check,
  revealAnswer,
}: {
  artifactId: string;
  config: AssessmentRuntimeProblemConfig;
  kind: K;
  check: NonNullable<AssessmentPort["check"]>;
  revealAnswer?: AssessmentPort["revealAnswer"];
}) {
  let latestRuntime: AssessmentRuntimeController | null = null;
  let latestStore: AssessmentStoreApi | null = null;

  function Probe() {
    latestStore = useAssessmentStoreApi();
    const runtime = useAssessmentRuntimeForTarget({
      assessmentTargetId: config.targetId,
      config,
    });
    latestRuntime = runtime;

    return (
      <div>
        <output data-testid="check-result">
          {runtime.problem?.feedbackResult
            ? runtime.problem.feedbackResult.isCorrect
              ? "correct"
              : "incorrect"
            : "none"}
        </output>
        <output data-testid="attempts">{String(runtime.problem?.state.attemptNumber ?? 0)}</output>
        <output data-testid="request-status">{runtime.problem?.request?.status ?? "idle"}</output>
        <RuntimeAssessmentControls problem={runtime.problem} maxAttempts={config.maxAttempts} />
      </div>
    );
  }

  const port: AssessmentPort = {
    type: "runtime",
    check,
    submit: vi.fn(async ({ response }) =>
      assessmentProblemOutcome(
        { isCorrect: true, score: { scaled: 1 }, feedback: null, items: {} },
        { response, attemptNumber: 1 },
      ),
    ),
    ...(revealAnswer ? { revealAnswer } : {}),
  };

  render(
    <ScaffoldServicesProvider ports={{ assessment: port }}>
      <ScaffoldArtifactIdentityProvider artifactId={artifactId}>
        <AssessmentRuntimeProvider>
          <Probe />
        </AssessmentRuntimeProvider>
      </ScaffoldArtifactIdentityProvider>
    </ScaffoldServicesProvider>,
  );

  return {
    getRuntime: () => {
      if (!latestRuntime) throw new Error("Expected runtime controller to be mounted.");
      if (!runtimeHasKind(latestRuntime, kind)) {
        throw new Error(`Expected runtime interaction "${kind}".`);
      }
      return latestRuntime;
    },
    getStore: () => {
      if (!latestStore) throw new Error("Expected assessment store to be mounted.");
      return latestStore;
    },
  };
}

describe("assessment interaction runtime immediate-check integration", () => {
  it("match: handles delayed failure, controls retry, changed answers after failure or while pending, stale results, and no-op/invalid writes", async () => {
    const user = userEvent.setup();
    const pendingChecks: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const check = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      pendingChecks.push({ response, deferred });
      return deferred.promise;
    });

    const config = makeProblemConfig({
      targetId: "match0000001",
      codec: matchingResponseCodec,
      interaction: {
        kind: "match",
        items: [{ id: "item00000001" }, { id: "item00000002" }],
        targets: [{ id: "target000001" }, { id: "target000002" }],
      },
      maxAttempts: 5,
    });

    const { getRuntime } = renderHarness({
      kind: "match",
      artifactId: "artifact-match-int",
      config,
      check,
    });

    await waitFor(() => expect(getRuntime().problem).not.toBeNull());

    // Complete first mapping in the same tick -> single immediate check.
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.setMatch("item00000001", "target000001");
      interaction.setMatch("item00000002", "target000002");
    });

    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("request-status")).toHaveTextContent("pending");

    // Delayed failure on check #1 -> alert + Try again rendered by RuntimeAssessmentControls.
    act(() => {
      requirePresent(pendingChecks[0]).deferred.reject(new Error("Gateway timeout"));
    });

    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();

    // No-op write (identical mapping) must NOT wipe error or trigger duplicate check.
    act(() => {
      getRuntime().interaction.setMatch("item00000001", "target000001");
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Invalid write (bad ID failing schema) must NOT trigger check.
    act(() => {
      getRuntime().interaction.setMatch("bad", "target000001");
    });
    expect(check).toHaveBeenCalledTimes(1);

    // Clicking "Try again" twice synchronously in the same tick must only send ONE retry check (#2).
    const retryButton = screen.getByRole("button", { name: "Try again" });
    act(() => {
      retryButton.click();
      retryButton.click();
    });
    expect(check).toHaveBeenCalledTimes(2);

    // While check #2 (mapping A) is PENDING, learner changes answer to mapping B in the same tick.
    // Must immediately start check #3 for mapping B despite prior pending request!
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.removeTargetMatch("target000001");
      interaction.removeTargetMatch("target000002");
      interaction.setMatch("item00000001", "target000002");
      interaction.setMatch("item00000002", "target000001");
    });

    expect(check).toHaveBeenCalledTimes(3);
    expect(requirePresent(pendingChecks[2]).response).toEqual({
      kind: "match",
      pairs: [
        { itemId: "item00000001", targetId: "target000002" },
        { itemId: "item00000002", targetId: "target000001" },
      ],
    });

    // Stale check #2 resolves with a WRONG/stale result while check #3 is still pending -> must be ignored!
    act(() => {
      requirePresent(pendingChecks[1]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[1]).response, false, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("request-status")).toHaveTextContent("pending"));
    expect(screen.getByTestId("check-result")).toHaveTextContent("none");

    // Check #3 fails -> learner directly changes answer back to mapping A while failed!
    act(() => {
      requirePresent(pendingChecks[2]).deferred.reject(new Error("Temporary 503"));
    });
    await screen.findByRole("alert");

    // Change answer after failure in the same tick (even though facade.request in closure is "error") -> check #4 starts!
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.removeTargetMatch("target000002");
      interaction.removeTargetMatch("target000001");
      interaction.setMatch("item00000001", "target000001");
      interaction.setMatch("item00000002", "target000002");
    });

    expect(check).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole("alert")).toBeNull();

    // Check #4 succeeds -> latest outcome commits.
    act(() => {
      requirePresent(pendingChecks[3]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[3]).response, true, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("correct"));
    expect(screen.getByTestId("attempts")).toHaveTextContent("1");

    // Repeating the same match after success must NOT trigger a duplicate check or consume attempt 2.
    act(() => {
      getRuntime().interaction.setMatch("item00000001", "target000001");
    });
    expect(check).toHaveBeenCalledTimes(4);
    expect(user).toBeDefined();
  });

  it("classify: checks changed answer immediately after failure or while prior check is pending and prevents A->B->A stale finally clearing newer state", async () => {
    const pendingChecks: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const check = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      pendingChecks.push({ response, deferred });
      return deferred.promise;
    });

    const config = makeProblemConfig({
      targetId: "class0000001",
      codec: categoriseResponseCodec,
      interaction: {
        kind: "classify",
        categories: [{ id: "cat000000001" }, { id: "cat000000002" }],
        items: [{ id: "item00000001" }, { id: "item00000002" }],
      },
      maxAttempts: 5,
    });

    const { getRuntime } = renderHarness({
      kind: "classify",
      artifactId: "artifact-classify-int",
      config,
      check,
    });

    await waitFor(() => expect(getRuntime().problem).not.toBeNull());

    // Place both items in the same tick -> check #1 starts for A = { item1: cat1, item2: cat1 }.
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.setPlacement("item00000001", "cat000000001");
      interaction.setPlacement("item00000002", "cat000000001");
    });
    expect(check).toHaveBeenCalledTimes(1);

    // While check #1 (A) is pending, change item2 to cat2 (B) -> check #2 MUST start immediately!
    act(() => {
      getRuntime().interaction.setPlacement("item00000002", "cat000000002");
    });
    expect(check).toHaveBeenCalledTimes(2);
    expect(requirePresent(pendingChecks[1]).response).toEqual({
      kind: "classify",
      placements: [
        { itemId: "item00000001", categoryId: "cat000000001" },
        { itemId: "item00000002", categoryId: "cat000000002" },
      ],
    });

    // While check #1 (A) and check #2 (B) are BOTH still pending, change item2 BACK to cat1 (A) -> check #3 MUST start!
    act(() => {
      getRuntime().interaction.setPlacement("item00000002", "cat000000001");
    });
    expect(check).toHaveBeenCalledTimes(3);

    // Stale check #1 (same fingerprint A!) rejects, and stale check #2 (B) resolves -> BOTH must be ignored
    // and check #1's finally MUST NOT clear check #3's pending state!
    act(() => {
      requirePresent(pendingChecks[0]).deferred.reject(new Error("Stale failure 1"));
      requirePresent(pendingChecks[1]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[1]).response, false, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("request-status")).toHaveTextContent("pending"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("check-result")).toHaveTextContent("none");

    // Now check #3 fails -> alert shown.
    act(() => {
      requirePresent(pendingChecks[2]).deferred.reject(new Error("Check 3 failed"));
    });
    await screen.findByRole("alert");

    // Directly change item2 to cat2 in a single setPlacement after failure (stale facade.request was "error") -> check #4 MUST start!
    act(() => {
      getRuntime().interaction.setPlacement("item00000002", "cat000000002");
    });
    expect(check).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole("alert")).toBeNull();

    // Check #4 succeeds -> latest-only outcome committed.
    act(() => {
      requirePresent(pendingChecks[3]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[3]).response, true, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("correct"));

    // No-op write and invalid write must NOT trigger additional checks.
    act(() => {
      getRuntime().interaction.setPlacement("item00000002", "cat000000002");
      getRuntime().interaction.setPlacement("bad", "cat000000002");
    });
    expect(check).toHaveBeenCalledTimes(4);
  });

  it("fill-blanks: supports same-tick edit+commit, changed answer while pending or failed, retry via controls without post-retry duplicate check", async () => {
    const user = userEvent.setup();
    const pendingChecks: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const check = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      pendingChecks.push({ response, deferred });
      return deferred.promise;
    });

    const config = makeProblemConfig({
      targetId: "fill00000001",
      codec: fillBlanksResponseCodec,
      interaction: {
        kind: "fill-blanks",
        blanks: [{ id: "blank0000001" }, { id: "blank0000002" }],
      },
      maxAttempts: 2,
    });

    const { getRuntime } = renderHarness({
      kind: "fill-blanks",
      artifactId: "artifact-fill-int",
      config,
      check,
    });

    await waitFor(() => expect(getRuntime().problem).not.toBeNull());

    // Same-tick edits + commitImmediate + duplicate commitImmediate (Enter + blur) -> exactly ONE check!
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.setBlank("blank0000001", "alpha");
      interaction.setBlank("blank0000002", "wrong");
      interaction.commitImmediate();
      interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(requirePresent(pendingChecks[0]).response).toEqual({
      kind: "fill-blanks",
      blanks: [
        { blankId: "blank0000001", value: "alpha" },
        { blankId: "blank0000002", value: "wrong" },
      ],
    });

    // While check #1 is STILL PENDING, learner edits blank2 to "beta" and commits -> check #2 MUST start!
    act(() => {
      const interaction = getRuntime().interaction;
      interaction.setBlank("blank0000002", "beta");
      interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(2);
    expect(requirePresent(pendingChecks[1]).response).toEqual({
      kind: "fill-blanks",
      blanks: [
        { blankId: "blank0000001", value: "alpha" },
        { blankId: "blank0000002", value: "beta" },
      ],
    });

    // Stale check #1 resolves AND must be dropped (not overwrite pending check #2).
    act(() => {
      requirePresent(pendingChecks[0]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[0]).response, false, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("request-status")).toHaveTextContent("pending"));
    expect(screen.getByTestId("check-result")).toHaveTextContent("none");

    // Check #2 fails -> RuntimeAssessmentControls shows alert + Try again.
    act(() => {
      requirePresent(pendingChecks[1]).deferred.reject(new Error("Upstream 502"));
    });
    await screen.findByRole("alert");

    // Blurring without changing the answer while failed must NOT trigger an unintended check.
    act(() => {
      getRuntime().interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(2);

    // Retry via Controls "Try again" button -> check #3 starts and succeeds (attempt 1, incorrect).
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(check).toHaveBeenCalledTimes(3);
    act(() => {
      requirePresent(pendingChecks[2]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[2]).response, false, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("incorrect"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("attempts")).toHaveTextContent("1");

    // Subsequent blur/Enter or no-op setBlank after Controls retry succeeded must NOT consume attempt 2!
    act(() => {
      getRuntime().interaction.setBlank("blank0000002", "beta");
      getRuntime().interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(3);

    // Invalid blank ID write must not clear checkResult or trigger check.
    act(() => {
      getRuntime().interaction.setBlank("invalid", "gamma");
      getRuntime().interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(3);

    // Changing to a new valid answer after check #3 fails/succeeds reliably checks the newest response (#4).
    act(() => {
      getRuntime().interaction.setBlank("blank0000002", "correct");
      getRuntime().interaction.commitImmediate();
    });
    expect(check).toHaveBeenCalledTimes(4);
    act(() => {
      requirePresent(pendingChecks[3]).deferred.resolve(
        checkOutcome(requirePresent(pendingChecks[3]).response, true, 2),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("correct"));
    expect(screen.getByTestId("attempts")).toHaveTextContent("2");
  });

  it("single-select, multi-select, and sequence require write success before immediate checks and ignore no-op/invalid/locked writes", async () => {
    // 1. Single-select: invalid write, locked (revealedAnswer) write, no-op write, and changed answer while pending.
    const singlePending: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const singleCheck = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      singlePending.push({ response, deferred });
      return deferred.promise;
    });
    const singleReveal = vi.fn<NonNullable<AssessmentPort["revealAnswer"]>>(async () => ({
      answerKey: {
        kind: "single-select",
        correctOptionId: "option000002",
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
    }));

    const singleConfig = makeProblemConfig({
      targetId: "mcq000000001",
      codec: mcqResponseCodec,
      interaction: {
        kind: "single-select",
        options: [{ id: "option000001" }, { id: "option000002" }],
      },
      maxAttempts: 3,
    });

    const single = renderHarness({
      kind: "single-select",
      artifactId: "artifact-single-int",
      config: singleConfig,
      check: singleCheck,
      revealAnswer: singleReveal,
    });

    await waitFor(() => expect(single.getRuntime().problem).not.toBeNull());

    // Select option 1 -> check #1 starts; same-tick duplicate select option 1 is a no-op!
    act(() => {
      single.getRuntime().interaction.select("option000001");
      single.getRuntime().interaction.select("option000001");
    });
    expect(singleCheck).toHaveBeenCalledTimes(1);

    // Invalid option ID (fails EmbeddedNodeIdSchema) -> write fails -> MUST NOT call check!
    act(() => {
      single.getRuntime().interaction.select("bad");
    });
    expect(singleCheck).toHaveBeenCalledTimes(1);

    // Changed answer while check #1 pending -> check #2 starts; stale check #1 failure dropped!
    act(() => {
      single.getRuntime().interaction.select("option000002");
    });
    expect(singleCheck).toHaveBeenCalledTimes(2);
    act(() => {
      requirePresent(singlePending[0]).deferred.reject(new Error("Stale single-select failure"));
    });
    act(() => {
      requirePresent(singlePending[1]).deferred.resolve(
        checkOutcome(requirePresent(singlePending[1]).response, false, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("incorrect"));
    expect(screen.queryByRole("alert")).toBeNull();

    // Reveal answer locks interaction (not submitted, not exhausted!) -> select MUST NOT call check!
    await act(async () => {
      await single.getRuntime().actions.revealAnswer();
    });
    await waitFor(() => expect(single.getRuntime().problem?.interactionLocked).toBe(true));
    act(() => {
      single.getRuntime().interaction.select("option000001");
    });
    expect(singleCheck).toHaveBeenCalledTimes(2);

    cleanup();

    // 2. Multi-select: same-tick toggles, limit/invalid no-op, and locked write suppression.
    const multiPending: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const multiCheck = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      multiPending.push({ response, deferred });
      return deferred.promise;
    });
    const multiReveal = vi.fn<NonNullable<AssessmentPort["revealAnswer"]>>(async () => ({
      answerKey: {
        kind: "multi-select",
        correctOptionIds: ["option000001", "option000002"],
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
    }));

    const multiConfig = makeProblemConfig({
      targetId: "multi0000001",
      codec: multiselectResponseCodec,
      interaction: {
        kind: "multi-select",
        options: [{ id: "option000001" }, { id: "option000002" }, { id: "option000003" }],
        maxSelections: 2,
      },
      maxAttempts: 3,
      maxSelect: 2,
    });

    const multi = renderHarness({
      kind: "multi-select",
      artifactId: "artifact-multi-int",
      config: multiConfig,
      check: multiCheck,
      revealAnswer: multiReveal,
    });

    await waitFor(() => expect(multi.getRuntime().problem).not.toBeNull());

    // Same-tick two toggles preserve BOTH selections; third toggle hits maxSelections limit (no-op).
    act(() => {
      const interaction = multi.getRuntime().interaction;
      interaction.toggle("option000001");
      interaction.toggle("option000002");
      interaction.toggle("option000003");
    });
    expect(multiCheck).toHaveBeenCalledTimes(2);
    expect(requirePresent(multiPending[1]).response).toEqual({
      kind: "multi-select",
      optionIds: ["option000001", "option000002"],
    });

    // Stale check #1 resolves, check #2 resolves -> latest outcome wins.
    act(() => {
      requirePresent(multiPending[0]).deferred.resolve(
        checkOutcome(requirePresent(multiPending[0]).response, false, 1),
      );
      requirePresent(multiPending[1]).deferred.resolve(
        checkOutcome(requirePresent(multiPending[1]).response, true, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("correct"));

    // Lock via revealAnswer -> toggle must NOT check!
    await act(async () => {
      await multi.getRuntime().actions.revealAnswer();
    });
    await waitFor(() => expect(multi.getRuntime().problem?.interactionLocked).toBe(true));
    act(() => {
      multi.getRuntime().interaction.toggle("option000001");
    });
    expect(multiCheck).toHaveBeenCalledTimes(2);

    cleanup();

    // 3. Sequence: invalid order write, duplicate no-op commitOrder, locked write suppression, and changed answer after failure.
    const seqPending: Array<{
      response: AssessmentResponseValue;
      deferred: Deferred<CheckReturn>;
    }> = [];
    const seqCheck = vi.fn<NonNullable<AssessmentPort["check"]>>(({ response }) => {
      const deferred = createDeferred<CheckReturn>();
      seqPending.push({ response, deferred });
      return deferred.promise;
    });
    const seqReveal = vi.fn<NonNullable<AssessmentPort["revealAnswer"]>>(async () => ({
      answerKey: {
        kind: "sequence",
        correctOrder: ["step00000001", "step00000002"],
        feedbackByItemId: {},
        summaryFeedback: null,
      },
    }));

    const seqConfig = makeProblemConfig({
      targetId: "seq000000001",
      codec: sequencingResponseCodec,
      interaction: {
        kind: "sequence",
        items: [{ id: "step00000001" }, { id: "step00000002" }],
      },
      maxAttempts: 3,
    });

    const seq = renderHarness({
      kind: "sequence",
      artifactId: "artifact-seq-int",
      config: seqConfig,
      check: seqCheck,
      revealAnswer: seqReveal,
    });

    await waitFor(() => expect(seq.getRuntime().problem).not.toBeNull());

    // Initial setOrder does not check; committing that valid unchecked order checks once.
    act(() => {
      seq.getRuntime().interaction.setOrder(["step00000002", "step00000001"]);
      seq.getRuntime().interaction.commitOrder(["step00000002", "step00000001"]);
      seq.getRuntime().interaction.commitOrder(["step00000002", "step00000001"]);
    });
    expect(seqCheck).toHaveBeenCalledTimes(1);

    // Invalid writes (bad ID, duplicate ID) must NOT call check!
    act(() => {
      seq.getRuntime().interaction.commitOrder(["bad"]);
      seq.getRuntime().interaction.commitOrder(["step00000001", "step00000001"]);
    });
    expect(seqCheck).toHaveBeenCalledTimes(1);

    // Fail check #1 -> change order -> check #2 runs and succeeds.
    act(() => {
      requirePresent(seqPending[0]).deferred.reject(new Error("Network error"));
    });
    await screen.findByRole("alert");

    act(() => {
      seq.getRuntime().interaction.commitOrder(["step00000001", "step00000002"]);
    });
    expect(seqCheck).toHaveBeenCalledTimes(2);
    act(() => {
      requirePresent(seqPending[1]).deferred.resolve(
        checkOutcome(requirePresent(seqPending[1]).response, true, 1),
      );
    });
    await waitFor(() => expect(screen.getByTestId("check-result")).toHaveTextContent("correct"));

    // Repeating identical commitOrder after success must NOT trigger a new check!
    act(() => {
      seq.getRuntime().interaction.commitOrder(["step00000001", "step00000002"]);
    });
    expect(seqCheck).toHaveBeenCalledTimes(2);

    // Reveal answer locks interaction -> commitOrder must NOT trigger check!
    await act(async () => {
      await seq.getRuntime().actions.revealAnswer();
    });
    await waitFor(() => expect(seq.getRuntime().problem?.interactionLocked).toBe(true));
    act(() => {
      seq.getRuntime().interaction.commitOrder(["step00000002", "step00000001"]);
    });
    expect(seqCheck).toHaveBeenCalledTimes(2);
  });
});
