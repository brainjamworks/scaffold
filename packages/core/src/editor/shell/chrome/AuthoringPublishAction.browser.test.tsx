import { requirePresent } from "@/document/authoring/testing/require-present";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import "@/styles/globals.css";
import "@/editor/shell/authoring/ScaffoldAuthoringApp.css";

import { Header } from "./Header";
import type { ScaffoldAuthoringPublishState } from "../authoring/authoring-publication-controller";
import { AuthoringPublishAction } from "./AuthoringPublishAction";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
});

describe("AuthoringPublishAction in the authoring header", () => {
  it("keeps both regions mounted while announcing outcomes after focus leaves Publish", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    host = container;
    const app = createRoot(container);
    root = app;
    const publishOwner = {};
    const onPublish = () => {};
    const update = (
      publishState: ScaffoldAuthoringPublishState,
      saveState: "idle" | "saving" | "error" | "saved",
    ) => {
      flushSync(() =>
        app.render(
          <Header
            actions={
              <AuthoringPublishAction
                onPublish={onPublish}
                publishOwner={publishOwner}
                publishState={publishState}
              />
            }
            onTitleChange={() => {}}
            title="Lesson"
            saveState={saveState}
          />,
        ),
      );
    };

    update("not-published", "idle");
    const regions = Array.from(container.querySelectorAll('[role="status"]'));
    expect(regions).toHaveLength(2);
    expect(regions.every((region) => region.textContent === "")).toBe(true);
    const action = requirePresent(container.querySelector("button"));
    const title = requirePresent(container.querySelector("input"));
    await userEvent.click(action);
    update("publishing", "saving");
    expect(action).toHaveFocus();
    expect(regions.map((region) => region.textContent)).toEqual(["Saving", "Publishing…"]);
    await userEvent.click(title);
    update("error", "error");
    expect(title).toHaveFocus();
    expect(regions.map((region) => region.textContent)).toEqual([
      "Save failed. Try saving again.",
      "Publishing failed. Try again.",
    ]);

    await userEvent.click(action);
    await userEvent.click(title);
    update("publishing", "saving");
    update("published", "saved");
    expect(title).toHaveFocus();
    expect(regions.map((region) => region.textContent)).toEqual([
      "Saved",
      "Publication complete. This version is now live for learners.",
    ]);
    expect(Array.from(container.querySelectorAll('[role="status"]'))).toEqual(regions);

    const observer = new MutationObserver(() => {});
    for (const region of regions) {
      observer.observe(region, { childList: true, characterData: true, subtree: true });
    }
    update("published", "saved");
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it("keeps host slots ordered, the blocked action discoverable, and narrow geometry contained", async () => {
    await page.viewport(800, 600);
    host = document.createElement("div");
    host.style.width = "393px";
    document.body.append(host);

    root = createRoot(host);
    root.render(
      <Header
        actions={
          <div className="sc-scaffold-authoring-actions">
            <button className="sc-scaffold-authoring-action" type="button">
              Save
            </button>
            <AuthoringPublishAction onPublish={() => {}} publishState="forbidden" />
            <button className="sc-scaffold-authoring-action" type="button">
              Done
            </button>
          </div>
        }
        onTitleChange={() => {}}
        title="Untitled"
      />,
    );

    await waitForCondition(() => host?.querySelector(".sc-app-publish-action"));

    const actions = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
    const save = requirePresent(actions.find((action) => action.textContent === "Save"));
    const publish = requirePresent(actions.find((action) => action.textContent === "Publish"));
    const done = requirePresent(actions.find((action) => action.textContent === "Done"));
    const header = requirePresent(host.querySelector<HTMLElement>(".sc-editor-header"));

    expect(save.compareDocumentPosition(publish) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(publish.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(publish).toHaveAttribute("aria-disabled", "true");
    expect(publish).toHaveAccessibleDescription("Publishing is not permitted.");
    expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth + 1);

    const title = requirePresent(host.querySelector<HTMLInputElement>("#scaffold-document-title"));
    expect(getComputedStyle(title).display).not.toBe("none");

    await userEvent.tab();
    expect(title).toHaveFocus();
    await userEvent.tab();
    expect(save).toHaveFocus();
    await userEvent.tab();
    expect(publish).toHaveFocus();
  });
});

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for the publish action");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
