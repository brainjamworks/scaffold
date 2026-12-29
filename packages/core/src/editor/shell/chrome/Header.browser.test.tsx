import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import "@/styles/globals.css";
import "@/editor/shell/authoring/ScaffoldAuthoringApp.css";

import { Header } from "./Header";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(async () => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
  document.documentElement.style.fontSize = "";
  await page.viewport(1280, 900);
});

describe("Header responsive geometry", () => {
  it("keeps the title editor visible and keyboard-editable alongside icon-only actions in a narrow host", async () => {
    await page.viewport(800, 600);
    const sample = await mountHeader(393);

    expect(sample.header.scrollWidth).toBeLessThanOrEqual(sample.header.clientWidth + 1);
    expect(getComputedStyle(sample.title).display).not.toBe("none");
    const titleRect = sample.title.getBoundingClientRect();
    expect(titleRect.width).toBeGreaterThanOrEqual(96);
    expect(titleRect.height).toBeGreaterThanOrEqual(43.5);
    expect(titleRect.right).toBeLessThanOrEqual(sample.header.getBoundingClientRect().right + 1);

    for (const label of sample.labels) {
      expect(getComputedStyle(label).display).toBe("none");
    }
    for (const action of sample.actions) {
      expect(action.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      expect(action.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }

    await userEvent.click(sample.title);
    await userEvent.clear(sample.title);
    await userEvent.type(sample.title, "Narrow Lesson");
    expect(sample.title.value).toBe("Narrow Lesson");
    expect(document.activeElement).toBe(sample.title);

    // Resizing down to 320px must keep focus and value intact without overflow.
    sample.host.style.width = "320px";
    await nextFrame();
    await nextFrame();
    expect(document.activeElement).toBe(sample.title);
    expect(sample.title.value).toBe("Narrow Lesson");
    expect(getComputedStyle(sample.title).display).not.toBe("none");
    expect(sample.header.scrollWidth).toBeLessThanOrEqual(sample.header.clientWidth + 1);
  });

  it("keeps the title editor visible, focusable with focus indicator, and editable at 1024px under 200% root text resize", async () => {
    document.documentElement.style.fontSize = "200%";
    await page.viewport(1024, 800);
    const sample = await mountHeader(1024);

    expect(sample.header.scrollWidth).toBeLessThanOrEqual(sample.header.clientWidth + 1);
    expect(getComputedStyle(sample.title).display).not.toBe("none");
    expect(sample.title.getBoundingClientRect().width).toBeGreaterThanOrEqual(120);

    // Move keyboard focus via Tab so :focus-visible activates.
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(sample.title);
    expect(sample.title.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(sample.title).outlineStyle).not.toBe("none");

    await userEvent.clear(sample.title);
    await userEvent.type(sample.title, "  Zoomed Title  ");
    await userEvent.keyboard("{Tab}");
    expect(sample.title.value).toBe("Zoomed Title");
  });

  it("keeps action labels visible when the header has room", async () => {
    await page.viewport(1000, 600);
    const sample = await mountHeader(800);

    for (const label of sample.labels) {
      expect(getComputedStyle(label).display).not.toBe("none");
    }
  });

  it("compacts action labels before they crowd a medium-width title", async () => {
    await page.viewport(900, 600);
    const sample = await mountHeader(760);

    expect(getComputedStyle(sample.title).display).not.toBe("none");
    for (const label of sample.labels) {
      expect(getComputedStyle(label).display).toBe("none");
    }
  });
});

function StatefulHeader() {
  const [title, setTitle] = useState("Untitled");
  return (
    <Header
      title={title}
      onTitleChange={setTitle}
      actions={
        <div className="sc-scaffold-authoring-actions">
          {[
            ["Reset playground", "Reset"],
            ["Show Scaffold Agent", "Agent"],
            ["Switch to preview", "Preview"],
          ].map(([accessibleName, label]) => (
            <button
              key={accessibleName}
              type="button"
              aria-label={accessibleName}
              className="sc-scaffold-authoring-action"
              data-compact-label
            >
              <span aria-hidden="true">+</span>
              <span className="sc-scaffold-authoring-action-label">{label}</span>
            </button>
          ))}
        </div>
      }
    />
  );
}

async function mountHeader(width: number) {
  host = document.createElement("div");
  host.style.width = `${width}px`;
  document.body.append(host);

  root = createRoot(host);
  root.render(<StatefulHeader />);

  await waitForCondition(() => host?.querySelector(".sc-editor-header"));

  return {
    actions: Array.from(host.querySelectorAll<HTMLElement>(".sc-scaffold-authoring-action")),
    header: requireElement<HTMLElement>(host, ".sc-editor-header"),
    host,
    labels: Array.from(host.querySelectorAll<HTMLElement>(".sc-scaffold-authoring-action-label")),
    title: requireElement<HTMLInputElement>(host, ".sc-editor-header-title"),
  };
}

function requireElement<T extends Element>(rootElement: ParentNode, selector: string): T {
  const element = rootElement.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element for ${selector}`);
  return element;
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for responsive header");
    await nextFrame();
  }
  await nextFrame();
}
