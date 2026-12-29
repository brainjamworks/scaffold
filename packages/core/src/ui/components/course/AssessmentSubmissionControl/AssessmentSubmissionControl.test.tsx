// @vitest-environment happy-dom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { requirePresent } from "@/ui/testing/require-present";

import { AssessmentSubmissionControl } from "./AssessmentSubmissionControl";

describe("AssessmentSubmissionControl", () => {
  it("renders a disabled submit action with an independently announced reason", () => {
    render(
      <AssessmentSubmissionControl
        state="submit"
        disabled
        disabledReason="Choose an answer before submitting."
        onAction={vi.fn()}
      />,
    );

    const submit = screen.getByRole("button", { name: "Submit" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveClass("sc-course-assessment-submission-control__button");
    expect(screen.getByRole("status")).toHaveTextContent("Choose an answer before submitting.");
  });

  it("renders retry as the mutually exclusive primary action", () => {
    const onAction = vi.fn(() => Promise.resolve());
    render(<AssessmentSubmissionControl state="retry" onAction={onAction} />);

    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it.each([
    ["correct", "Correct"],
    ["submitted", "Submitted"],
  ] as const)("renders %s as a noninteractive terminal status", (state, label) => {
    render(<AssessmentSubmissionControl state={state} />);

    const status = screen.getByRole("status", { name: label });
    expect(status).toHaveAttribute("data-assessment-submission-status", state);
    expect(status).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("restores focus to Submit when a focused button drops focus to body while disabled and re-enables", () => {
    const onAction = vi.fn();
    const { rerender } = render(
      <AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />,
    );

    const submit = screen.getByRole("button", { name: "Submit" });
    submit.focus();
    expect(document.activeElement).toBe(submit);

    rerender(<AssessmentSubmissionControl state="submit" disabled onAction={onAction} />);
    expect(submit).toBeDisabled();

    // Simulate Chromium dropping focus from a newly disabled button onto document.body.
    document.body.tabIndex = -1;
    try {
      document.body.focus();
      expect(document.activeElement).toBe(document.body);

      rerender(<AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />);
      expect(submit).toBeEnabled();
      expect(document.activeElement).toBe(submit);
    } finally {
      document.body.removeAttribute("tabindex");
    }
  });

  it("does not steal focus if the learner moved focus to another control while Submit was disabled", () => {
    const onAction = vi.fn();
    const { rerender } = render(
      <div>
        <button type="button">Other control</button>
        <AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />
      </div>,
    );

    const otherControl = screen.getByRole("button", { name: "Other control" });
    const submit = screen.getByRole("button", { name: "Submit" });
    submit.focus();
    expect(document.activeElement).toBe(submit);

    rerender(
      <div>
        <button type="button">Other control</button>
        <AssessmentSubmissionControl state="submit" disabled onAction={onAction} />
      </div>,
    );
    expect(submit).toBeDisabled();

    otherControl.focus();
    expect(document.activeElement).toBe(otherControl);

    rerender(
      <div>
        <button type="button">Other control</button>
        <AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />
      </div>,
    );
    expect(submit).toBeEnabled();
    expect(document.activeElement).toBe(otherControl);
  });

  it("does not steal focus when an initially disabled Submit becomes enabled", () => {
    const onAction = vi.fn();
    const { rerender } = render(
      <div>
        <button type="button">Choice control</button>
        <AssessmentSubmissionControl state="submit" disabled onAction={onAction} />
      </div>,
    );

    const choiceControl = screen.getByRole("button", { name: "Choice control" });
    choiceControl.focus();

    rerender(
      <div>
        <button type="button">Choice control</button>
        <AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />
      </div>,
    );
    expect(document.activeElement).toBe(choiceControl);
  });

  it("prevents duplicate same-tick invocations until the in-flight action settles or re-enables", async () => {
    const resolvers: Array<() => void> = [];
    const onAction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    render(<AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />);
    const submit = screen.getByRole("button", { name: "Submit" });

    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(1);

    requirePresent(resolvers[0])();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it("does not re-focus Submit when transitioning from retry to disabled submit on reset", () => {
    const onAction = vi.fn();
    const { rerender } = render(<AssessmentSubmissionControl state="retry" onAction={onAction} />);

    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    expect(document.activeElement).toBe(retry);

    rerender(<AssessmentSubmissionControl state="submit" disabled onAction={onAction} />);
    document.body.tabIndex = -1;
    try {
      document.body.focus();
      expect(document.activeElement).toBe(document.body);

      rerender(<AssessmentSubmissionControl state="submit" disabled={false} onAction={onAction} />);
      expect(document.activeElement).toBe(document.body);
    } finally {
      document.body.removeAttribute("tabindex");
    }
  });

  it("releases a superseded in-flight token when actionKey changes without stealing focus or allowing stale settlement to unlock the newer action", async () => {
    const resolvers: Array<() => void> = [];
    const onAction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const { rerender } = render(
      <div>
        <button type="button">Choice B</button>
        <AssessmentSubmissionControl
          state="submit"
          disabled={false}
          actionKey="response-a"
          onAction={onAction}
        />
      </div>,
    );

    const choiceB = screen.getByRole("button", { name: "Choice B" });
    const submit = screen.getByRole("button", { name: "Submit" });

    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(1);

    // Caller switches payload (actionKey) while disabled stayed false and focus moved to Choice B.
    choiceB.focus();
    rerender(
      <div>
        <button type="button">Choice B</button>
        <AssessmentSubmissionControl
          state="submit"
          disabled={false}
          actionKey="response-b"
          onAction={onAction}
        />
      </div>,
    );

    // Focus must not be stolen back to Submit.
    expect(document.activeElement).toBe(choiceB);

    // New actionKey submits once immediately before the superseded promise settles,
    // while same-tick duplicate clicks remain blocked.
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(2);

    // Late settlement of superseded promise #1 must NOT release promise #2's in-flight lock.
    requirePresent(resolvers[0])();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(2);

    // Once promise #2 settles, a subsequent retry invocation is allowed.
    requirePresent(resolvers[1])();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(3);
  });

  it("keeps the in-flight guard intact across fresh equivalent object actionKey rerenders before disabled commits and releases on real changes", async () => {
    const resolvers: Array<() => void> = [];
    const onAction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const { rerender } = render(
      <AssessmentSubmissionControl
        state="submit"
        disabled={false}
        actionKey={{ selectedOptionId: "option-a", nested: { order: ["1", "2"] } }}
        onAction={onAction}
      />,
    );

    const submit = screen.getByRole("button", { name: "Submit" });
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(1);

    // Equivalent fresh object reference (not same test variable) must NOT reset the guard.
    rerender(
      <AssessmentSubmissionControl
        state="submit"
        disabled={false}
        actionKey={{ nested: { order: ["1", "2"] }, selectedOptionId: "option-a" }}
        onAction={onAction}
      />,
    );
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(1);

    // Distinct payload clears the superseded guard while blocking same-tick duplicates for the new action.
    rerender(
      <AssessmentSubmissionControl
        state="submit"
        disabled={false}
        actionKey={{ selectedOptionId: "option-b", nested: { order: ["1", "2"] } }}
        onAction={onAction}
      />,
    );
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(2);

    // Stale settlement of promise #1 must NOT release promise #2's token.
    requirePresent(resolvers[0])();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(2);

    // Settling promise #2 unlocks retry.
    requirePresent(resolvers[1])();
    await Promise.resolve();
    await Promise.resolve();

    fireEvent.click(submit);
    expect(onAction).toHaveBeenCalledTimes(3);
  });

  it("releases in-flight tokens on synchronous throws and rejected promises while keeping unexpected errors observable", async () => {
    const syncError = new Error("Unexpected synchronous submit failure");
    let throwSync = true;
    const syncAction = vi.fn(() => {
      if (throwSync) {
        throwSync = false;
        throw syncError;
      }
    });

    const syncRender = render(
      <AssessmentSubmissionControl state="submit" disabled={false} onAction={syncAction} />,
    );
    const syncButton = screen.getByRole("button", { name: "Submit" });

    const caughtErrors: unknown[] = [];
    const onWindowError = (event: ErrorEvent) => {
      event.preventDefault();
      caughtErrors.push(event.error);
    };
    window.addEventListener("error", onWindowError);
    try {
      syncButton.click();
    } finally {
      window.removeEventListener("error", onWindowError);
    }

    expect(syncAction).toHaveBeenCalledTimes(1);
    expect(caughtErrors).toContain(syncError);

    // Token was released on throw so the learner can retry immediately.
    fireEvent.click(syncButton);
    expect(syncAction).toHaveBeenCalledTimes(2);
    syncRender.unmount();

    const asyncErrors = [
      new Error("Unexpected async submit rejection"),
      new Error("Stale superseded async rejection"),
    ];
    const rejectors: Array<(reason?: unknown) => void> = [];
    const asyncAction = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectors.push(reject);
        }),
    );

    const { rerender } = render(
      <AssessmentSubmissionControl
        state="submit"
        disabled={false}
        actionKey={1}
        onAction={asyncAction}
      />,
    );
    const asyncButton = screen.getByRole("button", { name: "Submit" });

    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);
    try {
      fireEvent.click(asyncButton);
      expect(asyncAction).toHaveBeenCalledTimes(1);

      requirePresent(rejectors[0])(asyncErrors[0]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandledRejections).toContain(asyncErrors[0]);

      // Token released after rejection -> retry succeeds.
      fireEvent.click(asyncButton);
      expect(asyncAction).toHaveBeenCalledTimes(2);

      // Supersede in-flight #2 with actionKey change -> #3 starts.
      rerender(
        <AssessmentSubmissionControl
          state="submit"
          disabled={false}
          actionKey={2}
          onAction={asyncAction}
        />,
      );
      fireEvent.click(asyncButton);
      expect(asyncAction).toHaveBeenCalledTimes(3);

      // Late rejection of superseded #2 stays observable and must NOT unlock #3.
      requirePresent(rejectors[1])(asyncErrors[1]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandledRejections).toContain(asyncErrors[1]);
      fireEvent.click(asyncButton);
      expect(asyncAction).toHaveBeenCalledTimes(3);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});
