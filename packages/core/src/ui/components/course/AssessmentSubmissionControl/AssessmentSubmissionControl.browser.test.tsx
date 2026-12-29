import { Theme } from "@radix-ui/themes";
import { createRoot, type Root } from "react-dom/client";
import { useState, type CSSProperties } from "react";
import { userEvent } from "vite-plus/test/browser/context";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { requirePresent } from "@/ui/testing/require-present";

import "@/styles/globals.css";
import "@/theme/course/designs/pocket-atlas/v1/theme.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";

import { AssessmentSupportButton } from "../AssessmentSupportButton/AssessmentSupportButton";
import { AssessmentSubmissionControl } from "./AssessmentSubmissionControl";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
});

describe("assessment Course control geometry", () => {
  it.each(["correct", "submitted"] as const)(
    "hands dropped Submit focus to the %s result without adding a tab stop",
    async (state) => {
      const container = document.createElement("div");
      host = container;
      document.body.append(container);
      root = createRoot(container);
      let finish!: () => void;
      const response = new Promise<void>((resolve) => {
        finish = resolve;
      });
      function Submission() {
        const [phase, setPhase] = useState<"ready" | "pending" | "done">("ready");
        if (phase === "done") return <AssessmentSubmissionControl state={state} />;
        return (
          <AssessmentSubmissionControl
            state="submit"
            disabled={phase === "pending"}
            onAction={async () => {
              setPhase("pending");
              await response;
              setPhase("done");
            }}
          />
        );
      }
      root.render(<Submission />);
      await waitForCondition(() => container.querySelector("button"));
      const submit = requireElement<HTMLButtonElement>(container, "button");
      submit.focus();
      expect(document.activeElement).toBe(submit);
      await userEvent.keyboard("{Enter}");
      await waitForCondition(() => submit.disabled);
      finish();
      await waitForCondition(() => container.querySelector('[role="status"]'));
      const result = requireElement<HTMLElement>(container, '[role="status"]');
      expect(document.activeElement).toBe(result.parentElement);
      expect(result.parentElement?.tabIndex).toBe(-1);
      expect(result.hasAttribute("tabindex")).toBe(false);
    },
  );

  it("leaves focus alone when a learner leaves a pending submission and the next control disappears", async () => {
    const container = document.createElement("div");
    host = container;
    document.body.append(container);
    root = createRoot(container);
    root.render(
      <AssessmentSubmissionControl state="submit" disabled={false} onAction={() => {}} />,
    );
    await waitForCondition(() => container.querySelector("button"));
    const submit = requireElement<HTMLButtonElement>(container, "button");
    submit.focus();
    root.render(<AssessmentSubmissionControl state="submit" disabled onAction={() => {}} />);
    await waitForCondition(() => submit.disabled);
    const sibling = document.createElement("button");
    container.after(sibling);
    sibling.focus();
    expect(document.activeElement).toBe(sibling);
    sibling.remove();
    root.render(<AssessmentSubmissionControl state="correct" />);
    await waitForCondition(() => container.querySelector('[role="status"]'));
    expect(document.activeElement).toBe(document.body);
  });

  it.each(["sc-course-theme-scaffold-flow-v1", "sc-course-theme-pocket-atlas-v1"] as const)(
    "keeps support controls separate and exactly 44px tall in %s",
    async (themeClass) => {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      root.render(
        <Theme asChild radius="large">
          <section className={`sc-course ${themeClass}`}>
            <AssessmentSupportButton intent="hint">Show a hint</AssessmentSupportButton>
            <AssessmentSupportButton intent="feedback">Show feedback</AssessmentSupportButton>
            <AssessmentSubmissionControl state="submit" disabled onAction={() => {}} />
          </section>
        </Theme>,
      );

      await waitForCondition(() =>
        host?.querySelector(".sc-course-assessment-submission-control__button"),
      );

      const supportControls = Array.from(
        host.querySelectorAll<HTMLElement>(".sc-course-assessment-support-button"),
      );
      expect(supportControls).toHaveLength(2);
      const support = requirePresent(supportControls[0]);
      const adjacentSupport = requirePresent(supportControls[1]);
      const submission = requireElement<HTMLElement>(
        host,
        ".sc-course-assessment-submission-control__button",
      );

      expect(support.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(adjacentSupport.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(submission.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(getComputedStyle(support).boxSizing).toBe("border-box");
      expect(getComputedStyle(support).marginLeft).toBe("0px");
      expect(adjacentSupport.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        support.getBoundingClientRect().right,
      );
    },
  );

  it.each(["sc-course-theme-scaffold-flow-v1", "sc-course-theme-pocket-atlas-v1"] as const)(
    "preserves 44px support and submit targets after slideshow scaling in %s",
    async (themeClass) => {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      const scaledCanvasStyle = {
        "--sc-slideshow-canvas-inverse-scale": 2.56,
        transform: "scale(0.390625)",
        transformOrigin: "top left",
      } as CSSProperties;
      root.render(
        <Theme asChild radius="large">
          <section className={`sc-course ${themeClass}`} style={scaledCanvasStyle}>
            <AssessmentSupportButton intent="hint">Show a hint</AssessmentSupportButton>
            <AssessmentSubmissionControl state="submit" disabled onAction={() => {}} />
          </section>
        </Theme>,
      );

      await waitForCondition(() =>
        host?.querySelector(".sc-course-assessment-submission-control__button"),
      );

      const support = requireElement<HTMLElement>(host, ".sc-course-assessment-support-button");
      const submission = requireElement<HTMLElement>(
        host,
        ".sc-course-assessment-submission-control__button",
      );

      expect(support.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(submission.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    },
  );

  it("keeps the answer toggle and terminal status rounded under a non-full Course radius", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    root.render(
      <Theme asChild radius="large">
        <section className="sc-course sc-course-theme-scaffold-flow-v1">
          <AssessmentSupportButton intent="answer" aria-pressed="true">
            Show answer
          </AssessmentSupportButton>
          <AssessmentSubmissionControl state="correct" />
        </section>
      </Theme>,
    );

    await waitForCondition(() =>
      host?.querySelector(".sc-course-assessment-submission-control__status"),
    );

    const support = requireElement<HTMLElement>(host, ".sc-course-assessment-support-button");
    const submission = requireElement<HTMLElement>(
      host,
      ".sc-course-assessment-submission-control__status",
    );

    expect(Number.parseFloat(getComputedStyle(support).borderTopLeftRadius)).toBeGreaterThanOrEqual(
      support.getBoundingClientRect().height / 2,
    );
    expect(
      Number.parseFloat(getComputedStyle(submission).borderTopLeftRadius),
    ).toBeGreaterThanOrEqual(submission.getBoundingClientRect().height / 2);
  });
});

function requireElement<T extends Element>(rootElement: ParentNode, selector: string): T {
  const element = rootElement.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element for ${selector}`);
  return element;
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for assessment controls");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
