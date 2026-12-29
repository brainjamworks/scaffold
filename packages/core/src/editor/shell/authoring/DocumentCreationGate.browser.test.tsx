import "@/styles/globals.css";

import { cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { artifactSaveSucceeded, learnerPublicationStatusSucceeded } from "@/entrypoints/ports";

import { DocumentCreationGate, type DocumentCreationState } from "./DocumentCreationGate";
import { ScaffoldAuthoringEntry } from "./ScaffoldAuthoringEntry";

afterEach(async () => {
  cleanup();
  document.documentElement.style.fontSize = "";
  await page.viewport(1280, 900);
});

it("returns keyboard focus to the initiating recipe after cancellation and failure", async () => {
  let changeState: (state: DocumentCreationState) => void = () => {};
  function Gate() {
    const [state, setState] = useState<DocumentCreationState>("idle");
    changeState = setState;
    return (
      <DocumentCreationGate
        state={state}
        onCreate={() => setState("creating")}
        onCancel={() => setState("idle")}
      />
    );
  }
  render(<Gate />);
  const flow = page.getByRole("button", { name: "Create Flow" });
  const slides = page.getByRole("button", { name: "Create Slides (beta)" });
  const cancel = page.getByRole("button", { name: "Cancel" });

  await userEvent.tab();
  await expect.element(flow).toHaveFocus();
  await userEvent.tab();
  await expect.element(slides).toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(flow).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await expect.element(cancel).toHaveFocus();
  await expect.element(page.getByRole("status")).toHaveTextContent("Creating document");
  expect(page.getByRole("status").element().closest('[aria-busy="true"]')).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(flow).toHaveFocus();
  await userEvent.tab();
  await userEvent.keyboard(" ");
  await expect.element(cancel).toHaveFocus();
  changeState("saving");
  await expect.element(page.getByRole("status")).toHaveFocus();
  changeState("error");
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(slides).toHaveFocus();
});

it.each([
  [320, 100],
  [768, 200],
  [320, 200],
])(
  "keeps creation copy and controls reachable at %ipx and %i percent root text",
  async (width, fontSize) => {
    await page.viewport(width, 600);
    document.documentElement.style.fontSize = `${fontSize}%`;
    const capabilities = { activityCreation: true };
    const { rerender } = render(
      <DocumentCreationGate capabilities={capabilities} onCreate={() => {}} state="error" />,
    );

    for (const name of [
      "Create Flow",
      "Create Slides (beta)",
      "Create Flashcards activity",
      "Create Multiple choice activity",
    ]) {
      await userEvent.tab();
      const button = page.getByRole("button", { name });
      await expect.element(button).toHaveFocus();
      const bounds = button.element().getBoundingClientRect();
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(width);
      expect(bounds.bottom).toBeGreaterThan(0);
      expect(bounds.top).toBeLessThan(600);
    }

    for (const node of document.querySelectorAll<HTMLElement>(
      '[class*="__option-copy"], [class*="__starter-copy"], [class*="__starter-button"]',
    )) {
      expect(node.scrollWidth, node.textContent ?? "").toBeLessThanOrEqual(node.clientWidth);
    }
    await expect.element(page.getByRole("alert")).toBeVisible();

    rerender(<DocumentCreationGate state="creating" onCreate={() => {}} onCancel={() => {}} />);
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await expect.element(page.getByRole("status")).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

it("opens the mounted authoring shell after keyboard creation and persistence", async () => {
  let finishMetadata: (value: { id: string }) => void = () => {};
  const metadata = new Promise<{ id: string }>((resolve) => {
    finishMetadata = resolve;
  });
  render(
    <ScaffoldAuthoringEntry
      application={createScaffoldApplication()}
      artifact={null}
      services={{
        artifactCreation: { createArtifactMetadata: () => metadata },
        artifactPersistence: {
          saveArtifact: async () => artifactSaveSucceeded({ artifactRevision: "created" }),
        },
        learnerPublication: {
          getStatus: async () =>
            learnerPublicationStatusSucceeded({
              currentArtifactRevision: "created",
              publishedArtifactRevision: null,
              publishedAt: null,
            }),
          publish: async () => {
            throw new Error("Unexpected publication during creation");
          },
        },
        media: null,
      }}
    />,
  );
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(page.getByRole("button", { name: "Create Flow" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
  finishMetadata({ id: "keyboard-created" });
  await expect.element(page.getByRole("main", { name: "Choose a format" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("complementary", { name: "Insert block" })).toBeVisible();
});
