import "@/styles/globals.css";

import type { Editor } from "@tiptap/core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import type {
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
} from "@/host/contracts";
import {
  artifactSaveFailed,
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
} from "@/entrypoints/ports";

import { ScaffoldAuthoringEntry } from "./ScaffoldAuthoringEntry";

afterEach(cleanup);

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function mountCreation(
  createArtifactMetadata: ScaffoldAuthoringEntryHostServices["artifactCreation"]["createArtifactMetadata"],
  saveArtifact: ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"] = async () =>
    artifactSaveSucceeded({ artifactRevision: "created" }),
  initialArtifact: ScaffoldAuthoringArtifact | null = null,
) {
  const application = createScaffoldApplication();
  const services: ScaffoldAuthoringEntryHostServices = {
    artifactCreation: { createArtifactMetadata },
    artifactPersistence: { saveArtifact },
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
  };
  const entry = (artifact: ScaffoldAuthoringArtifact | null) => (
    <ScaffoldAuthoringEntry application={application} artifact={artifact} services={services} />
  );
  const { rerender } = render(entry(initialArtifact));
  return { open: (artifact: ScaffoldAuthoringArtifact) => rerender(entry(artifact)) };
}

const flow = page.getByRole("button", { name: "Create Flow" });
const title = page.getByRole("textbox", { name: "Document title" });
const cancel = page.getByRole("button", { name: "Cancel" });

async function startUsingKeyboard() {
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(flow).toHaveFocus();
  await userEvent.keyboard("{Enter}");
}

it("opens the mounted authoring shell after keyboard creation and persistence", async () => {
  const metadata = deferred<{ id: string }>();
  mountCreation(() => metadata.promise);
  await startUsingKeyboard();
  await expect.element(cancel).toHaveFocus();
  metadata.resolve({ id: "keyboard-created" });

  await expect.element(page.getByRole("complementary", { name: "Insert block" })).toBeVisible();
  await expect.element(title).toHaveFocus();
  const editor = document.querySelector<HTMLElement & { editor?: Editor }>(".tiptap")?.editor;
  if (!editor) throw new Error("Expected the mounted content editor");
  const selection = editor.state.selection.toJSON();
  await userEvent.keyboard("{End} revised");
  await expect.element(title).toHaveValue("Untitled revised");
  await userEvent.tab();
  await expect.element(title).not.toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(title).toHaveFocus();
  expect(editor.state.selection.toJSON()).toEqual(selection);
});

it("keeps focus in a sibling root during creation and ordinary artifact opens", async () => {
  const persistence = deferred<ReturnType<typeof artifactSaveSucceeded>>();
  const save = vi.fn<ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"]>(
    () => persistence.promise,
  );
  mountCreation(async () => ({ id: "saved" }), save);
  await startUsingKeyboard();
  await expect.element(page.getByRole("status")).toHaveFocus();
  await expect.element(page.getByRole("status")).toHaveTextContent("Saving document");

  render(<button type="button">Sibling action</button>);
  const sibling = page.getByRole("button", { name: "Sibling action" });
  await sibling.click();
  persistence.resolve(artifactSaveSucceeded({ artifactRevision: "created" }));
  await expect.element(title).toBeVisible();
  await expect.element(sibling).toHaveFocus();

  const saved = save.mock.calls[0]?.[0].artifact;
  if (!saved) throw new Error("Expected a saved artifact");
  cleanup();
  // Mount an independent host control and load an existing artifact while it owns focus.
  render(<button type="button">Sibling action</button>);
  await sibling.click();
  mountCreation(async () => ({ id: "unused" }), undefined, saved);
  await expect.element(title).toBeVisible();
  await expect.element(sibling).toHaveFocus();

  cleanup();
  const supersededSave = deferred<ReturnType<typeof artifactSaveSucceeded>>();
  const newer = mountCreation(
    async () => ({ id: "superseded" }),
    () => supersededSave.promise,
  );
  await startUsingKeyboard();
  await expect.element(page.getByRole("status")).toHaveFocus();
  newer.open({ ...saved, title: "Opened by host" });
  await expect.element(title).toHaveValue("Opened by host");
  await act(async () =>
    supersededSave.resolve(artifactSaveSucceeded({ artifactRevision: "late" })),
  );
  await expect.element(title).toHaveValue("Opened by host");
  await expect.element(title).not.toHaveFocus();
});

it.each([
  ["removed", "success"],
  ["blurred", "failure"],
] as const)(
  "leaves focus alone when a sibling control is %s before save %s",
  async (departure, outcome) => {
    const metadata = deferred<{ id: string }>();
    const persistence =
      deferred<
        Awaited<
          ReturnType<ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"]>
        >
      >();
    const save = vi.fn(() => persistence.promise);
    mountCreation(() => metadata.promise, save);
    await flow.click();
    await expect.element(cancel).toHaveFocus();

    const siblingRoot = render(<button type="button">Temporary sibling</button>);
    const sibling = page.getByRole("button", { name: "Temporary sibling" });
    await sibling.click();
    await expect.element(sibling).toHaveFocus();
    if (departure === "removed") {
      siblingRoot.unmount();
    } else {
      siblingRoot.container.querySelector("button")?.blur();
    }
    expect(document.activeElement).toBe(document.body);

    await act(async () => metadata.resolve({ id: "created" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    await expect.element(page.getByRole("status")).toHaveTextContent("Saving document");
    const focusWhileSaving = document.activeElement;
    await act(async () =>
      persistence.resolve(
        outcome === "success"
          ? artifactSaveSucceeded({ artifactRevision: "created" })
          : artifactSaveFailed({
              reason: "storage-unavailable",
              artifactId: "created",
              cause: null,
            }),
      ),
    );
    await expect.element(outcome === "success" ? title : page.getByRole("alert")).toBeVisible();
    expect(document.activeElement).toBe(document.body);
    expect(focusWhileSaving).toBe(document.body);
  },
);

it("ignores a cancelled completion and hands off focus after a failed save is retried", async () => {
  const cancelled = deferred<{ id: string }>();
  const metadata = vi
    .fn<ScaffoldAuthoringEntryHostServices["artifactCreation"]["createArtifactMetadata"]>()
    .mockReturnValueOnce(cancelled.promise)
    .mockResolvedValue({ id: "retry" });
  const save = vi
    .fn<ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"]>()
    .mockResolvedValueOnce(
      artifactSaveFailed({ reason: "storage-unavailable", artifactId: "retry", cause: null }),
    )
    .mockResolvedValue(artifactSaveSucceeded({ artifactRevision: "created" }));
  mountCreation(metadata, save);

  await startUsingKeyboard();
  await vi.waitFor(() => expect(metadata).toHaveBeenCalledTimes(1));
  await expect.element(cancel).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(flow).toHaveFocus();
  await act(async () => cancelled.resolve({ id: "cancelled" }));
  expect(save).not.toHaveBeenCalled();
  await expect.element(title).not.toBeInTheDocument();

  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(flow).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(title).toHaveFocus();
  expect(save).toHaveBeenCalledTimes(2);
});
