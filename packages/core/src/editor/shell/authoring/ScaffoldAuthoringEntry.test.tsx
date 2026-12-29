// @vitest-environment happy-dom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import { Result } from "better-result";

import type {
  ArtifactPersistenceFailure,
  ArtifactSavePayload,
  ArtifactSaveResult,
  LearnerPublicationPort,
} from "@/host/ports";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";

const mocks = vi.hoisted(() => ({
  creationFormatModuleReads: 0,
  creationPublicationModuleReads: 0,
  creationArtifactInputs: [] as Array<Record<string, unknown>>,
  readyModuleReads: 0,
  readyApplications: [] as unknown[],
  readyArtifacts: [] as Array<{ id: string; mode: string; title: string }>,
  readyInitialSavedRevisions: [] as Array<string | null>,
}));

vi.mock("./ScaffoldAuthoringApp", async () => {
  const { createElement } = await import("react");
  const { createCourseDocumentAuthoringEnvironment } =
    await import("@/composition/authoring/create-authoring-composition");
  const { useUiLocale } = await import("@/host/providers/UiLocaleProvider");
  mocks.readyModuleReads += 1;
  return {
    createScaffoldAuthoringAppEnvironment: (application: {
      authoring: Parameters<typeof createCourseDocumentAuthoringEnvironment>[0]["composition"];
    }) => createCourseDocumentAuthoringEnvironment({ composition: application.authoring }),
    ScaffoldAuthoringAppForEntry: ({
      application,
      artifact,
      initialSavedArtifactRevision,
    }: {
      application: unknown;
      artifact: { id: string; mode: string; title: string };
      initialSavedArtifactRevision: string | null;
    }) => {
      mocks.readyApplications.push(application);
      mocks.readyArtifacts.push({
        id: artifact.id,
        mode: artifact.mode,
        title: artifact.title,
      });
      mocks.readyInitialSavedRevisions.push(initialSavedArtifactRevision);
      return createElement(
        "section",
        { "data-testid": "ready-authoring-app", "data-ui-locale": useUiLocale() },
        artifact.title,
      );
    },
  };
});

vi.mock("@/format/artifact", () => {
  mocks.creationFormatModuleReads += 1;
  return {
    createScaffoldArtifact: ({
      id,
      mode,
      overflowMode,
      surfaceSize,
      title,
    }: {
      id: string;
      mode: "page" | "slideshow";
      overflowMode?: string;
      surfaceSize?: string;
      title: string;
    }) => {
      mocks.creationArtifactInputs.push({
        id,
        mode,
        overflowMode,
        surfaceSize,
        title,
      });
      return {
        id,
        mode,
        title,
        content: { type: "doc", content: [] },
      };
    },
  };
});

vi.mock("@/document/authoring/prepare-scaffold-artifact-for-authoring", () => ({
  prepareScaffoldArtifactForAuthoring: (artifact: unknown, _environment: unknown) => {
    return {
      status: "supported",
      artifact,
      unavailableContent: [],
      source: "stored",
    };
  },
}));

vi.mock("@/authoring/publication/artifact-save-bundle", () => {
  mocks.creationPublicationModuleReads += 1;
  return {
    createArtifactSavePayload: ({ artifact }: { artifact: unknown }) => ({ artifact }),
  };
});

import { ScaffoldAuthoringEntry } from "./ScaffoldAuthoringEntry";
import type { ScaffoldAuthoringEntryProps } from "./ScaffoldAuthoringEntry";

type EntryProps = Parameters<typeof ScaffoldAuthoringEntry>[0];
const testApplication = createScaffoldApplication();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.readyApplications.length = 0;
  mocks.readyArtifacts.length = 0;
  mocks.readyInitialSavedRevisions.length = 0;
  mocks.creationArtifactInputs.length = 0;
});

function createDeferred<T>() {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return {
    promise,
    resolve(value: T) {
      if (!resolvePromise) throw new Error("deferred promise was not initialized");
      resolvePromise(value);
    },
    reject(reason?: unknown) {
      if (!rejectPromise) throw new Error("deferred promise was not initialized");
      rejectPromise(reason);
    },
  };
}

function renderEntry({
  artifact = null,
  creationCapabilities,
  createArtifactMetadata = vi.fn(),
  saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
    Result.ok({ artifactRevision: "revision-created" }),
  ),
  learnerPublication = createLearnerPublicationPort(),
  application = testApplication,
}: {
  artifact?: EntryProps["artifact"];
  creationCapabilities?: EntryProps["creationCapabilities"];
  createArtifactMetadata?: EntryProps["services"]["artifactCreation"]["createArtifactMetadata"];
  saveArtifact?: EntryProps["services"]["artifactPersistence"]["saveArtifact"];
  learnerPublication?: EntryProps["services"]["learnerPublication"];
  application?: EntryProps["application"];
} = {}) {
  const services = {
    artifactCreation: { createArtifactMetadata },
    artifactPersistence: { saveArtifact },
    learnerPublication,
    media: null,
  };
  const view = render(
    <ScaffoldAuthoringEntry
      artifact={artifact}
      application={application}
      {...(creationCapabilities ? { creationCapabilities } : {})}
      services={services}
    />,
  );
  return {
    ...view,
    rerenderArtifact(nextArtifact: EntryProps["artifact"]) {
      view.rerender(
        <ScaffoldAuthoringEntry
          artifact={nextArtifact}
          application={application}
          {...(creationCapabilities ? { creationCapabilities } : {})}
          services={services}
        />,
      );
    },
  };
}

describe("ScaffoldAuthoringEntry loading boundary", () => {
  it("shows Scaffold identity and the App colour-mode control at document creation", () => {
    const { container } = renderEntry();

    expect(container.querySelector("[data-scaffold-wordmark]")).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: /Switch authoring application to (dark|light) mode/,
      }),
    ).toBeInTheDocument();
  });

  it("leaves ready editor and artifact creation unevaluated for a null artifact", () => {
    renderEntry();

    expect(screen.getByTestId("document-creation-gate")).toBeInTheDocument();
    expect(mocks.readyModuleReads).toBe(0);
    expect(mocks.creationFormatModuleReads).toBe(0);
    expect(mocks.creationPublicationModuleReads).toBe(0);
  });

  it("renders the editor loading state inside the App theme", () => {
    renderEntry({
      artifact: {
        id: "existing-page",
        mode: "page",
        title: "Existing page",
        content: { type: "doc", content: [] },
      },
    });

    const loading = screen.getByRole("status", { name: "Opening editor" });
    expect(loading.closest(".sc-app")).not.toBeNull();
  });

  it("starts both capabilities together and waits for persistence before mounting Flow as page/fluid", async () => {
    const user = userEvent.setup();
    const metadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const persistence = createDeferred<ReturnType<typeof Result.ok<ArtifactSaveResult>>>();
    const createArtifactMetadata = vi.fn(() => metadata.promise);
    const saveArtifact = vi.fn<(_payload: ArtifactSavePayload) => typeof persistence.promise>(
      () => persistence.promise,
    );

    const application = createScaffoldApplication();
    renderEntry({ application, createArtifactMetadata, saveArtifact });
    await user.click(screen.getByRole("button", { name: "Create Flow" }));

    await waitFor(() => {
      expect(mocks.readyModuleReads).toBe(1);
      expect(mocks.creationFormatModuleReads).toBe(1);
      expect(mocks.creationPublicationModuleReads).toBe(1);
      expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" });
    });
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();

    act(() =>
      metadata.resolve({
        id: "created-page",
        title: "Local title",
      }),
    );
    await waitFor(() => expect(saveArtifact).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create Slides (beta)" })).toBeDisabled();
    expect(saveArtifact.mock.calls[0]?.[0]).not.toHaveProperty("learnerContent");
    expect(mocks.creationArtifactInputs).toEqual([
      {
        id: "created-page",
        mode: "page",
        overflowMode: "grow",
        surfaceSize: "fluid",
        title: "Local title",
      },
    ]);
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();

    act(() =>
      persistence.resolve(
        Result.ok({
          artifactRevision: "revision-created",
          artifact: { title: "Host title" },
        }),
      ),
    );

    expect(await screen.findByTestId("ready-authoring-app")).toHaveProperty(
      "textContent",
      "Host title",
    );
    expect(mocks.readyApplications).toEqual([application]);
    expect(mocks.readyInitialSavedRevisions).toEqual(["revision-created"]);
  });

  it("prevents double submit when creation is triggered rapidly", async () => {
    const user = userEvent.setup();
    const metadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const createArtifactMetadata = vi.fn(() => metadata.promise);
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "revision-once" }),
    );

    renderEntry({ createArtifactMetadata, saveArtifact });

    const flowButton = screen.getByRole("button", { name: "Create Flow" });
    const slidesButton = screen.getByRole("button", { name: "Create Slides (beta)" });
    await user.dblClick(flowButton);
    await user.click(slidesButton);

    await waitFor(() => expect(createArtifactMetadata).toHaveBeenCalledTimes(1));
    expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" });

    act(() =>
      metadata.resolve({
        id: "created-once",
        title: "Created once",
      }),
    );

    expect(await screen.findByTestId("ready-authoring-app")).toHaveTextContent("Created once");
    expect(createArtifactMetadata).toHaveBeenCalledTimes(1);
    expect(saveArtifact).toHaveBeenCalledTimes(1);
  });

  it("cancels an in-flight creation, ignores late settlement, and allows starting another format", async () => {
    const user = userEvent.setup();
    const firstMetadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const secondMetadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const createArtifactMetadata = vi
      .fn<EntryProps["services"]["artifactCreation"]["createArtifactMetadata"]>()
      .mockImplementationOnce(() => firstMetadata.promise)
      .mockImplementationOnce(() => secondMetadata.promise);
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "revision-slides" }),
    );

    renderEntry({ createArtifactMetadata, saveArtifact });

    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    await waitFor(() => expect(createArtifactMetadata).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Create Slides (beta)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Create Slides (beta)" }));
    await waitFor(() => expect(createArtifactMetadata).toHaveBeenCalledTimes(2));
    expect(createArtifactMetadata).toHaveBeenLastCalledWith({ mode: "slideshow" });

    act(() =>
      firstMetadata.resolve({
        id: "cancelled-flow",
        title: "Cancelled Flow",
      }),
    );
    await Promise.resolve();
    expect(saveArtifact).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();

    act(() =>
      secondMetadata.resolve({
        id: "created-slides",
        title: "Fresh Slides",
      }),
    );

    expect(await screen.findByTestId("ready-authoring-app")).toHaveTextContent("Fresh Slides");
    expect(saveArtifact).toHaveBeenCalledTimes(1);
    expect(mocks.creationArtifactInputs).toEqual([
      {
        id: "created-slides",
        mode: "slideshow",
        overflowMode: "clip",
        surfaceSize: "16x9",
        title: "Fresh Slides",
      },
    ]);
  });

  it("ignores late settlement when unmounted during creation", async () => {
    const user = userEvent.setup();
    const metadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const createArtifactMetadata = vi.fn(() => metadata.promise);
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "revision-created" }),
    );

    const view = renderEntry({ createArtifactMetadata, saveArtifact });
    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    await waitFor(() => expect(createArtifactMetadata).toHaveBeenCalledTimes(1));

    view.unmount();

    act(() =>
      metadata.resolve({
        id: "late-flow",
        title: "Late Flow",
      }),
    );
    await Promise.resolve();
    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("retries cleanly after host metadata failure and persistence failure", async () => {
    const user = userEvent.setup();
    const persistenceFailure: ArtifactPersistenceFailure = {
      reason: "write-aborted",
      artifactId: "retry-doc",
      cause: new Error("storage refused"),
    };
    const createArtifactMetadata = vi
      .fn<EntryProps["services"]["artifactCreation"]["createArtifactMetadata"]>()
      .mockRejectedValueOnce(new Error("host unreachable"))
      .mockResolvedValueOnce({
        id: "retry-doc",
        title: "Second attempt",
      })
      .mockResolvedValueOnce({
        id: "retry-doc",
        title: "Recovered Slides",
      });
    const saveArtifact = vi
      .fn<EntryProps["services"]["artifactPersistence"]["saveArtifact"]>()
      .mockResolvedValueOnce(Result.err(persistenceFailure))
      .mockResolvedValueOnce(Result.ok({ artifactRevision: "revision-recovered" }));

    renderEntry({ createArtifactMetadata, saveArtifact });

    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Document could not be created. Try again.",
    );
    expect(saveArtifact).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    await waitFor(() => expect(saveArtifact).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Document could not be created. Try again.",
    );
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Create Slides (beta)" }));
    expect(await screen.findByTestId("ready-authoring-app")).toHaveTextContent("Recovered Slides");
    expect(createArtifactMetadata).toHaveBeenNthCalledWith(3, { mode: "slideshow" });
    expect(mocks.readyInitialSavedRevisions).toEqual(["revision-recovered"]);
  });

  it("reopens existing page and slideshow artifacts and resets the gate when artifact returns to null", async () => {
    const user = userEvent.setup();
    const createArtifactMetadata = vi.fn(async () => ({
      id: "created-flow",
      title: "Created Flow",
    }));
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "revision-1" }),
    );

    const view = renderEntry({ createArtifactMetadata, saveArtifact });

    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    expect(await screen.findByTestId("ready-authoring-app")).toHaveTextContent("Created Flow");

    view.rerenderArtifact({
      id: "existing-slides",
      title: "Saved Slides Deck",
      mode: "slideshow",
      content: { type: "doc", content: [] },
    });
    expect(await screen.findByTestId("ready-authoring-app")).toHaveTextContent("Saved Slides Deck");
    expect(mocks.readyArtifacts.at(-1)).toEqual({
      id: "existing-slides",
      mode: "slideshow",
      title: "Saved Slides Deck",
    });

    view.rerenderArtifact(null);
    expect(screen.getByTestId("document-creation-gate")).toBeInTheDocument();
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();
    expect(screen.getByRole("button", { name: "Create Flow" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Create Slides (beta)" })).toBeEnabled();
  });

  it("updates formatting in the mounted authoring app without persisting an artifact", async () => {
    const saveArtifact = vi.fn();
    const props: ScaffoldAuthoringEntryProps = {
      application: testApplication,
      artifact: {
        id: "existing-page",
        title: "Existing page",
        mode: "page",
        content: { type: "doc", content: [] },
      },
      services: {
        artifactCreation: { createArtifactMetadata: vi.fn() },
        artifactPersistence: { saveArtifact },
        learnerPublication: createLearnerPublicationPort(),
        media: null,
      },
    };
    expectTypeOf<ScaffoldAuthoringEntryProps["uiLocale"]>().toEqualTypeOf<string | undefined>();

    const { rerender } = render(<ScaffoldAuthoringEntry {...props} uiLocale="de-de" />);
    const app = await screen.findByTestId("ready-authoring-app");
    expect(app).toHaveAttribute("data-ui-locale", "de-DE");

    rerender(<ScaffoldAuthoringEntry {...props} uiLocale="invalid_locale" />);
    expect(screen.getByTestId("ready-authoring-app")).toBe(app);
    expect(app).toHaveAttribute("data-ui-locale", "en");
    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("accepts only one complete application configuration at the top prop surface", () => {
    expectTypeOf<"composition" extends keyof EntryProps ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<"runtime" extends keyof EntryProps ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<"capabilities" extends keyof EntryProps ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<"productAccess" extends keyof EntryProps ? true : false>().toEqualTypeOf<false>();
  });

  it("loads the ready capability for an existing artifact", async () => {
    renderEntry({
      artifact: {
        id: "existing-page",
        title: "Existing page",
        mode: "page",
        content: { type: "doc", content: [] },
      },
    });

    expect(await screen.findByTestId("ready-authoring-app")).toHaveProperty(
      "textContent",
      "Existing page",
    );
    expect(mocks.readyInitialSavedRevisions).toEqual([null]);
  });

  it("shows explicit unavailable Activity choice when creationCapabilities disables it, and preserves default gate when omitted", () => {
    const first = renderEntry();
    expect(screen.queryByText("Activity")).toBeNull();
    first.unmount();

    const { container } = renderEntry({ creationCapabilities: { activityCreation: false } });
    const unavailable = container.querySelector<HTMLElement>(
      '[data-intent="activity"][data-availability="unavailable"]',
    );
    expect(unavailable).not.toBeNull();
    expect(unavailable).toHaveAttribute("data-unavailable-reason", "host-unsupported");
  });

  it("cancels an in-flight Activity creation before saving without persisting anything", async () => {
    const user = userEvent.setup();
    const metadata = createDeferred<{
      id: string;
      title?: string;
    }>();
    const createArtifactMetadata = vi.fn(() => metadata.promise);
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "revision-activity" }),
    );

    renderEntry({
      creationCapabilities: { activityCreation: true },
      createArtifactMetadata,
      saveArtifact,
    });

    await user.click(screen.getByRole("button", { name: "Create Flashcards activity" }));
    await waitFor(() => expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    act(() =>
      metadata.resolve({
        id: "cancelled-activity",
        title: "Cancelled Activity",
      }),
    );
    await Promise.resolve();

    expect(saveArtifact).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ready-authoring-app")).toBeNull();
    expect(screen.getByRole("button", { name: "Create Multiple choice activity" })).toBeEnabled();
  });
});

function createLearnerPublicationPort(): LearnerPublicationPort {
  return {
    getStatus: vi.fn(async () =>
      Result.ok({
        currentArtifactRevision: "revision-created",
        publishedArtifactRevision: null,
        publishedAt: null,
      }),
    ),
    publish: vi.fn(),
  };
}
