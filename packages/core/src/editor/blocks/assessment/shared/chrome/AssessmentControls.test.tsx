// @vitest-environment happy-dom

import { requirePresent } from "@/document/authoring/testing/require-present";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { mcqResponseCodec } from "@/editor/assessment/mcq/assessment";
import { pageAssessmentExperience } from "@/editor/assessment/shared/model/assessment-capability";
import type { AssessmentRequestState } from "@/runtime/assessment/types";
import type { ProblemScope } from "@/editor/assessment/shared/runtime/use-assessment-runtime";
import { AuthoringAssessmentControls, RuntimeAssessmentControls } from "./AssessmentControls";

describe("assessment action adapter", () => {
  it("suppresses the authoring submit preview for immediate feedback", () => {
    const { container } = render(<AuthoringAssessmentControls feedbackMode="immediate" />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders a non-interactive announced Correct terminal state", () => {
    render(
      <RuntimeAssessmentControls
        problem={problemScope({ submitted: true, isCorrect: true })}
        maxAttempts={1}
      />,
    );

    const status = screen.getByRole("status", { name: "Correct" });
    expect(status.getAttribute("data-assessment-submission-status")).toBe("correct");
    expect(status).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a non-interactive Submitted terminal state after the final attempt", () => {
    render(
      <RuntimeAssessmentControls
        problem={problemScope({ submitted: true, exhausted: true, isCorrect: false })}
        maxAttempts={1}
      />,
    );

    const status = screen.getByRole("status", { name: "Submitted" });
    expect(status.getAttribute("data-assessment-submission-status")).toBe("submitted");
    expect(status).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("disables Submit and shows polite status while a standalone submit is pending", () => {
    const submit = vi.fn(() => Promise.resolve(null));
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          submit,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "submit:1",
            operation: "submit",
            status: "pending",
            error: null,
          },
        })}
        maxAttempts={2}
      />,
    );

    const button = screen.getByRole("button", { name: "Submit" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Submitting answer…");
  });

  it("shows learner-friendly alert without raw error text and keeps Submit enabled after submit failure", () => {
    const submit = vi.fn(() => Promise.resolve(null));
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          submit,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "submit:1",
            operation: "submit",
            status: "error",
            error: "500 Internal Stack Trace /secret",
            failure: { kind: "unavailable" },
          },
        })}
        maxAttempts={2}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert.textContent?.replace(/\s+/g, " ").trim()).toMatch(/couldn’t submit your answer/i);
    expect(alert.textContent).not.toMatch(/500|Stack Trace|secret/i);

    const button = screen.getByRole("button", { name: "Submit" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledOnce();
  });

  it("suppresses standalone request alerts when rendered in quiz context", () => {
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          context: "quiz",
          submitted: false,
          isCorrect: false,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "submit:1",
            operation: "submit",
            status: "error",
            error: "failed",
            failure: { kind: "unavailable" },
          },
        })}
        maxAttempts={1}
      />,
    );

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders a retryable alert in immediate feedback mode when check fails", () => {
    const check = vi.fn(() => Promise.resolve(null));
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          check,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "check:1",
            operation: "check",
            status: "error",
            error: "network error",
            failure: { kind: "unavailable" },
          },
        })}
        maxAttempts={null}
      />,
    );

    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /couldn’t check your answer/i,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(check).toHaveBeenCalledOnce();
  });

  it("prevents duplicate same-tick submit calls before pending state re-renders and allows retry after settlement", async () => {
    const resolveSubmit: { current: ((value: null) => void) | null } = { current: null };
    const submit = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolveSubmit.current = resolve;
        }),
    );
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          submit,
        })}
        maxAttempts={2}
      />,
    );

    const button = screen.getByRole("button", { name: "Submit" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);

    requirePresent(resolveSubmit.current)(null);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("prevents duplicate same-tick immediate check retries before pending state re-renders", async () => {
    const resolveCheck: { current: ((value: null) => void) | null } = { current: null };
    const check = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolveCheck.current = resolve;
        }),
    );
    render(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          check,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "check:1",
            operation: "check",
            status: "error",
            error: "network error",
            failure: { kind: "unavailable" },
          },
        })}
        maxAttempts={null}
      />,
    );

    const retryButton = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(retryButton);
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(1);

    requirePresent(resolveCheck.current)(null);
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("allows submitting a changed response before a superseded deferred submit settles while keeping equivalent fresh-object rerenders blocked", async () => {
    const resolvers: Array<(value: null) => void> = [];
    const submit = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const { rerender } = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          submit,
        })}
        maxAttempts={2}
      />,
    );

    const button = screen.getByRole("button", { name: "Submit" });
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);

    // Unrelated rerender with a fresh equivalent response object before pending commits still blocks duplicates.
    rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          submit,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);

    // Changing response while disabled never committed clears both parent and child in-flight guards.
    rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-b" },
          submit,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(button);
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(2);

    // Late settlement of superseded responseA submit must not unlock responseB's in-flight guard.
    requirePresent(resolvers[0])(null);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(2);

    // Settling responseB's submit unlocks a retry.
    requirePresent(resolvers[1])(null);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it("invalidates submit and immediate retryCheck guards when responseRevision advances for structurally identical responses (same-batch A -> B -> A)", async () => {
    const submitResolvers: Array<(value: null) => void> = [];
    const submit = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          submitResolvers.push(resolve);
        }),
    );

    const submitView = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          responseRevision: 1,
          submit,
        })}
        maxAttempts={2}
      />,
    );

    const submitButton = screen.getByRole("button", { name: "Submit" });
    fireEvent.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(1);

    // Same responseRevision with a fresh equivalent object keeps the guard locked.
    submitView.rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          responseRevision: 1,
          submit,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(1);

    // Advancing responseRevision with a structurally identical response (A -> B -> A) clears the superseded guard.
    submitView.rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          responseRevision: 2,
          submit,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(submitButton);
    fireEvent.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(2);

    // Stale submit #1 settling must not release submit #2's guard.
    requirePresent(submitResolvers[0])(null);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submitButton);
    expect(submit).toHaveBeenCalledTimes(2);
    submitView.unmount();

    const checkResolvers: Array<(value: null) => void> = [];
    const check = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          checkResolvers.push(resolve);
        }),
    );
    const errorRequest: AssessmentRequestState = {
      ownerId: "artifact:a/block:mcq1",
      requestId: "check:1",
      operation: "check",
      status: "error",
      error: "network error",
      failure: { kind: "unavailable" },
    };

    const checkView = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          responseRevision: 1,
          check,
          request: errorRequest,
        })}
        maxAttempts={null}
      />,
    );

    const retryButton = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(1);

    checkView.rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          responseRevision: 2,
          check,
          request: errorRequest,
        })}
        maxAttempts={null}
      />,
    );
    fireEvent.click(retryButton);
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(2);

    requirePresent(checkResolvers[0])(null);
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("keeps immediate retryCheck guard intact across equivalent fresh-object rerenders before pending commits and releases on real change", async () => {
    const resolvers: Array<(value: null) => void> = [];
    const check = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const errorRequest: AssessmentRequestState = {
      ownerId: "artifact:a/block:mcq1",
      requestId: "check:1",
      operation: "check",
      status: "error",
      error: "network error",
      failure: { kind: "unavailable" },
    };

    const { rerender } = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          check,
          request: errorRequest,
        })}
        maxAttempts={null}
      />,
    );

    const retryButton = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(1);

    // Unrelated rerender with a fresh equivalent response object before pending commits must still block duplicates.
    rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          check,
          request: errorRequest,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(1);

    // Changing response clears the superseded check guard while blocking same-tick duplicates for the new check.
    rerender(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-b" },
          check,
          request: errorRequest,
        })}
        maxAttempts={3}
      />,
    );
    fireEvent.click(retryButton);
    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(2);

    // Late settlement of superseded check #1 must NOT unlock check #2.
    requirePresent(resolvers[0])(null);
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(2);

    // Settling check #2 unlocks retry.
    requirePresent(resolvers[1])(null);
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(retryButton);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("releases submit and immediate retryCheck guards on thrown or rejected actions while keeping errors observable", async () => {
    const syncSubmitError = new Error("Unexpected synchronous submit failure");
    let failSyncSubmit = true;
    const syncSubmit = vi.fn(() => {
      if (failSyncSubmit) {
        failSyncSubmit = false;
        throw syncSubmitError;
      }
      return Promise.resolve(null);
    });

    const syncSubmitView = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          submit: syncSubmit,
        })}
        maxAttempts={2}
      />,
    );
    const submitBtn = screen.getByRole("button", { name: "Submit" });

    const caughtErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      event.preventDefault();
      caughtErrors.push(event.error);
    };
    window.addEventListener("error", onWindowError);
    try {
      submitBtn.click();
    } finally {
      window.removeEventListener("error", onWindowError);
    }

    expect(syncSubmit).toHaveBeenCalledTimes(1);
    expect(caughtErrors).toContain(syncSubmitError);

    // Token released -> next click retries.
    fireEvent.click(submitBtn);
    expect(syncSubmit).toHaveBeenCalledTimes(2);
    syncSubmitView.unmount();

    const syncCheckError = new Error("Unexpected synchronous check failure");
    let failSyncCheck = true;
    const syncCheck = vi.fn(() => {
      if (failSyncCheck) {
        failSyncCheck = false;
        throw syncCheckError;
      }
      return Promise.resolve(null);
    });

    const syncCheckView = render(
      <RuntimeAssessmentControls
        problem={problemScope({
          feedbackMode: "immediate",
          submitted: false,
          isCorrect: false,
          response: { selectedOptionId: "option-a" },
          check: syncCheck,
          request: {
            ownerId: "artifact:a/block:mcq1",
            requestId: "check:1",
            operation: "check",
            status: "error",
            error: "network error",
            failure: { kind: "unavailable" },
          },
        })}
        maxAttempts={null}
      />,
    );
    const retryCheckBtn = screen.getByRole("button", { name: "Try again" });

    caughtErrors.length = 0;
    window.addEventListener("error", onWindowError);
    try {
      retryCheckBtn.click();
    } finally {
      window.removeEventListener("error", onWindowError);
    }

    expect(syncCheck).toHaveBeenCalledTimes(1);
    expect(caughtErrors).toContain(syncCheckError);

    fireEvent.click(retryCheckBtn);
    expect(syncCheck).toHaveBeenCalledTimes(2);
    syncCheckView.unmount();

    const asyncSubmitError = new Error("Unexpected rejected submit");
    const asyncCheckError = new Error("Unexpected rejected check");
    let failAsyncSubmit = true;
    let failAsyncCheck = true;
    const asyncSubmit = vi.fn(() => {
      if (failAsyncSubmit) {
        failAsyncSubmit = false;
        return Promise.reject(asyncSubmitError);
      }
      return Promise.resolve(null);
    });
    const asyncCheck = vi.fn(() => {
      if (failAsyncCheck) {
        failAsyncCheck = false;
        return Promise.reject(asyncCheckError);
      }
      return Promise.resolve(null);
    });

    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);
    try {
      const asyncSubmitView = render(
        <RuntimeAssessmentControls
          problem={problemScope({
            submitted: false,
            isCorrect: false,
            response: { selectedOptionId: "option-a" },
            submit: asyncSubmit,
          })}
          maxAttempts={2}
        />,
      );
      const asyncSubmitBtn = screen.getByRole("button", { name: "Submit" });
      fireEvent.click(asyncSubmitBtn);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(asyncSubmit).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toContain(asyncSubmitError);

      fireEvent.click(asyncSubmitBtn);
      expect(asyncSubmit).toHaveBeenCalledTimes(2);
      asyncSubmitView.unmount();

      const asyncCheckView = render(
        <RuntimeAssessmentControls
          problem={problemScope({
            feedbackMode: "immediate",
            submitted: false,
            isCorrect: false,
            response: { selectedOptionId: "option-a" },
            check: asyncCheck,
            request: {
              ownerId: "artifact:a/block:mcq1",
              requestId: "check:1",
              operation: "check",
              status: "error",
              error: "network error",
              failure: { kind: "unavailable" },
            },
          })}
          maxAttempts={null}
        />,
      );
      const asyncCheckBtn = screen.getByRole("button", { name: "Try again" });
      fireEvent.click(asyncCheckBtn);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(asyncCheck).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toContain(asyncCheckError);

      fireEvent.click(asyncCheckBtn);
      expect(asyncCheck).toHaveBeenCalledTimes(2);
      asyncCheckView.unmount();
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});

function problemScope({
  context = "standalone",
  feedbackMode = "on_submit",
  submitted,
  exhausted = false,
  isCorrect,
  response,
  responseRevision,
  request = null,
  check = () => Promise.resolve(null),
  submit = () => Promise.resolve(null),
}: {
  context?: "standalone" | "quiz";
  feedbackMode?: "immediate" | "on_submit";
  submitted: boolean;
  exhausted?: boolean;
  isCorrect: boolean;
  response?: Record<string, unknown>;
  responseRevision?: number | string | symbol;
  request?: AssessmentRequestState | null;
  check?: () => Promise<null>;
  submit?: () => Promise<null>;
}): ProblemScope {
  return {
    context,
    request,
    ...(responseRevision === undefined ? {} : { responseRevision }),
    state: {
      targetId: "choice000001",
      kind: "single-select",
      interactionKind: "single-select",
      choiceMode: "single",
      maxSelect: null,
      responseName: "choice",
      legend: "",
      placeholder: "",
      maxAttempts: null,
      showAnswerEnabled: true,
      experience: pageAssessmentExperience,
      hintsTotal: 0,
      points: 1,
      isGraded: true,
      learningEventDefinition: { interaction: { kind: "single-select", options: [] } },
      responseCodec: mcqResponseCodec,
      hintsShown: 0,
      checkResult: null,
      submissionResult: null,
      revealedAnswer: null,
      feedbackMode,
      submitted,
      attemptNumber: submitted ? 1 : 0,
      response: response ?? {},
    },
    exhausted,
    canRetry: submitted && !exhausted && !isCorrect,
    hasResponse: true,
    interactionLocked: false,
    hasMoreHints: false,
    answerKeyVisible: false,
    answerView: "submitted",
    canRevealAnswer: false,
    officialResult: submitted
      ? {
          isCorrect,
          score: { scaled: isCorrect ? 1 : 0 },
          feedback: null,
          items: {},
        }
      : null,
    feedbackResult: null,
    check,
    submit,
    reset: () => {},
    revealHint: () => {},
    revealAnswer: async () => null,
    toggleAnswerView: async () => false,
  };
}
