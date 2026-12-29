// @vitest-environment happy-dom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Component, StrictMode, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import type {
  ScaffoldAuthoringEntryProps,
  ScaffoldLearnerPreviewContent,
} from "@scaffold/core/authoring";
import type { ScaffoldApplication } from "@scaffold/core/extensions";
import type { ScaffoldArtifactCreationMetadata } from "@scaffold/core/ports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createScaffoldDocumentContent } from "@scaffold/core/format";
import {
  artifactSaveFailed,
  artifactSaveSucceeded,
  type ArtifactPersistencePort,
} from "@scaffold/core/ports";
import type { StoredArtifact } from "./ports/browserStorageDb";

type MountedArtifact =
  | ScaffoldAuthoringEntryProps["artifact"]
  | (ScaffoldArtifactCreationMetadata & { content?: never; mode: "page" | "slideshow" });

let learnerPreviewContent: ScaffoldLearnerPreviewContent;

const mocks = vi.hoisted(() => {
  return {
    authoringAppProps: [] as Array<
      Omit<ScaffoldAuthoringEntryProps, "artifact"> & { artifact: MountedArtifact }
    >,
    assessmentModuleReads: 0,
    loadArtifact: vi.fn(async (): Promise<StoredArtifact | null> => null),
    scaffoldApplications: [] as ScaffoldApplication[],
    previewProjectionReaders: [] as Array<() => unknown>,
    previewAssessmentPorts: [] as Array<{ type: string; projectionIndex: number }>,
    requestPersistentStorage: vi.fn(async () => false),
    saveArtifact: vi.fn<ArtifactPersistencePort["saveArtifact"]>(),
    learnerPublicationPort: {
      getStatus: vi.fn(),
      publish: vi.fn(),
    },
  };
});

vi.mock("@scaffold/core/extensions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scaffold/core/extensions")>();

  return {
    ...actual,
    createScaffoldApplication: (
      options?: Parameters<typeof actual.createScaffoldApplication>[0],
    ) => {
      const application = actual.createScaffoldApplication(options);
      mocks.scaffoldApplications.push(application);
      return application;
    },
  };
});

vi.mock("@scaffold/core/authoring", async () => {
  const React = await import("react");
  const { createElement, useState } = React;

  return {
    ScaffoldAuthoringEntry: (props: ScaffoldAuthoringEntryProps) => {
      const [preview, setPreview] = useState(false);
      const [createdArtifact, setCreatedArtifact] = useState<MountedArtifact>(null);
      const artifact = createdArtifact ?? props.artifact;
      mocks.authoringAppProps.push({ ...props, artifact });

      async function createArtifact(mode: "page" | "slideshow") {
        const metadata = await props.services.artifactCreation.createArtifactMetadata({ mode });
        setCreatedArtifact({ ...metadata, mode });
      }

      if (!artifact) {
        return createElement(
          "section",
          { "data-testid": "document-creation-gate" },
          createElement(
            "button",
            {
              type: "button",
              "aria-label": "Create Flow",
              onClick: () => createArtifact("page"),
            },
            "Flow",
          ),
          createElement(
            "button",
            {
              type: "button",
              "aria-label": "Create Slides (beta)",
              onClick: () => createArtifact("slideshow"),
            },
            "Slides",
          ),
        );
      }

      async function togglePreview() {
        const nextPreview = !preview;
        if (nextPreview && typeof props.createPreviewServices === "function") {
          await props.createPreviewServices(learnerPreviewContent);
        }
        setPreview(nextPreview);
      }

      const title = artifact.title ?? "";
      const hostActionSlots =
        typeof props.hostHeaderActions === "function"
          ? props.hostHeaderActions({
              preview,
              saveNow: async () => {
                throw new Error("unused test Save action");
              },
              saveState: "idle",
              title,
            })
          : null;

      return createElement(
        "div",
        { "data-testid": "scaffold-authoring-app" },
        createElement(
          "header",
          null,
          createElement("h1", null, title),
          hostActionSlots?.utility,
          hostActionSlots?.beforePublish,
          createElement("button", { type: "button" }, "Core Publish"),
          hostActionSlots?.afterPublish,
          !preview
            ? createElement(
                "button",
                {
                  type: "button",
                  "aria-label": props.agentOpen ? "Hide Scaffold Agent" : "Show Scaffold Agent",
                  onClick: () => {
                    if (typeof props.onAgentOpenChange === "function") {
                      props.onAgentOpenChange(!props.agentOpen);
                    }
                  },
                },
                "Agent",
              )
            : null,
          createElement(
            "button",
            {
              type: "button",
              "aria-label": preview ? "Switch to editing" : "Switch to preview",
              onClick: togglePreview,
            },
            preview ? "Edit" : "Preview",
          ),
        ),
        preview
          ? createElement("section", {
              "data-testid": "scaffold-runtime-host",
            })
          : createElement(
              "section",
              { "data-testid": "content-author-workspace" },
              createElement("div", { "data-testid": "toolbar" }),
              createElement("div", { "data-testid": "course-document-editor" }),
              createElement("div", { "data-testid": "block-strip" }),
              props.agentOpen
                ? createElement("div", {
                    "data-testid": "authoring-agent-dock",
                  })
                : null,
            ),
      );
    },
  };
});

vi.mock("./ports/browserPersistencePort", () => ({
  browserPersistencePort: {
    loadArtifact: mocks.loadArtifact,
    saveArtifact: mocks.saveArtifact,
  },
}));

vi.mock("./ports/browserMediaPort", () => ({
  browserMediaPort: { resolve: vi.fn() },
}));

vi.mock("./ports/createBrowserLearnerPublicationPort", () => ({
  createBrowserLearnerPublicationPort: vi.fn(() => mocks.learnerPublicationPort),
}));

vi.mock("./ports/createLocalAssessmentPort", () => {
  mocks.assessmentModuleReads += 1;
  return {
    createLocalAssessmentPortFromProjection: vi.fn((readProjection) => {
      mocks.previewProjectionReaders.push(readProjection);
      const port = {
        type: "preview",
        projectionIndex: mocks.previewAssessmentPorts.length,
      };
      mocks.previewAssessmentPorts.push(port);
      return port;
    }),
  };
});

vi.mock("./ports/local-artifact-id", () => ({
  LOCAL_ARTIFACT_ID: "local-artifact",
}));

vi.mock("./ports/browserStorageDb", () => ({
  requestPersistentStorage: mocks.requestPersistentStorage,
}));

import { ACTIVITY_FIXTURE_ARTIFACT_ID, ACTIVITY_FIXTURE_SURFACE_VARIANT } from "./activityFixture";
import { PlaygroundApp } from "./PlaygroundApp";

beforeEach(() => {
  mocks.saveArtifact.mockResolvedValue(artifactSaveSucceeded({ artifactRevision: "revision-1" }));
  learnerPreviewContent = createLearnerPreviewContent();
});

afterEach(() => {
  cleanup();
  mocks.authoringAppProps.length = 0;
  mocks.previewAssessmentPorts.length = 0;
  mocks.previewProjectionReaders.length = 0;
  vi.clearAllMocks();
});

function storedArtifact(id = "shell-doc", title = "Stored draft"): StoredArtifact {
  return {
    artifact: {
      id,
      title,
      mode: "page",
      content: learnerPreviewContent.learnerContent,
    },
    artifactRevision: "revision-1",
    savedAt: "2026-06-27T12:00:00.000Z",
  };
}

function deferredArtifact<T = StoredArtifact>() {
  let resolveArtifact: (artifact: T) => void = () => {
    throw new Error("Expected the deferred artifact resolver to be initialized.");
  };
  let rejectArtifact: (cause: unknown) => void = (cause) => {
    throw cause;
  };
  const promise = new Promise<T>((resolve, reject) => {
    resolveArtifact = resolve;
    rejectArtifact = reject;
  });
  return { promise, resolve: resolveArtifact, reject: rejectArtifact };
}

function createLearnerPreviewContent(): ScaffoldLearnerPreviewContent {
  return {
    learnerContent: pageDocumentWithParagraph("surface_0001", "Learner draft"),
    assessmentGroups: [],
    assessmentTargets: [],
  };
}

function pageDocumentWithParagraph(surfaceId: string, text: string): JSONContent {
  const document = createScaffoldDocumentContent({
    mode: "page",
    surfaceId,
  });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) {
    throw new Error("expected default page surface");
  }
  surface.content = [
    {
      type: "paragraph",
      content: [{ type: "text", text }],
    },
  ];
  return document;
}

describe("PlaygroundApp host wiring with a Core entry double", () => {
  it("mounts the exact module-stable Scaffold application", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());
    const view = render(<PlaygroundApp artifactId="shell-doc" />);

    const loading = screen.getByRole("status", { name: "Loading Playground" });
    await screen.findByTestId("content-author-workspace");
    expect(loading.isConnected).toBe(false);
    expect(mocks.scaffoldApplications).toHaveLength(1);
    expect(mocks.authoringAppProps.at(-1)?.["application"]).toBe(mocks.scaffoldApplications[0]);

    const application = mocks.scaffoldApplications[0];
    if (!application) throw new Error("Expected the mounted Scaffold application.");
    expect(application.capabilities.blocks.registry.getByNodeType("creative_scene")).toBeDefined();
    expect(application.authoring.catalogues.inDocument.getById("creative-scene")).toBeDefined();
    expect(application.capabilities.contentIdentity.rewrites.hasNodeType("creative_scene")).toBe(
      true,
    );
    expect(application.capabilities.documentTree.blocks.get("creative_scene")).toBeDefined();

    view.rerender(<PlaygroundApp artifactId="shell-doc" />);
    expect(mocks.scaffoldApplications).toHaveLength(1);
    expect(mocks.authoringAppProps.at(-1)?.["application"]).toBe(mocks.scaffoldApplications[0]);
  });

  it("mounts authoring without any product-access prop", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());
    render(<PlaygroundApp artifactId="shell-doc" />);

    await screen.findByTestId("content-author-workspace");
    expect("productAccess" in (mocks.authoringAppProps.at(-1) ?? {})).toBe(false);
  });

  it("does not evaluate local assessment grading during an ordinary mount", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await screen.findByTestId("content-author-workspace");

    expect(mocks.assessmentModuleReads).toBe(0);
  });

  it("shows the Agent button without an active Agent service", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("button", { name: "Show Scaffold Agent" })).toBeInTheDocument();
    expect(screen.queryByTestId("authoring-agent-dock")).toBeNull();
    const props = mocks.authoringAppProps.at(-1);
    if (!props) throw new Error("Expected mounted authoring props.");
    expect(Object.keys(props.services).sort()).toEqual([
      "artifactCreation",
      "artifactPersistence",
      "learnerPublication",
      "media",
    ]);
  });

  it("mounts the authoring host with rails and opens the unavailable Agent dock", async () => {
    const user = userEvent.setup();
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("content-author-workspace")).toBeInTheDocument();
    expect(screen.getByTestId("course-document-editor")).toBeInTheDocument();
    expect(screen.getByTestId("toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("block-strip")).toBeInTheDocument();
    expect(screen.queryByTestId("authoring-agent-dock")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show Scaffold Agent" }));

    expect(screen.getByTestId("authoring-agent-dock")).toBeInTheDocument();
    expect(screen.queryByTestId("scaffold-runtime-host")).toBeNull();
    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toMatchObject({
      id: "shell-doc",
      title: "Stored draft",
    });
  });

  it.each([
    { languages: ["bad_tag", "fr-ca", "en"], language: "de", expected: "fr-CA" },
    { languages: [], language: "de", expected: "de" },
    { languages: ["zz-ZZ"], language: "bad_tag", expected: "en" },
  ])(
    "resolves browser formatting preferences to $expected",
    async ({ languages, language, expected }) => {
      using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
      using _language = vi.spyOn(navigator, "language", "get").mockReturnValue(language);
      mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());
      render(<PlaygroundApp artifactId="shell-doc" />);
      await screen.findByTestId("content-author-workspace");
      expect(mocks.authoringAppProps.at(-1)?.uiLocale).toBe(expected);
    },
  );

  it("passes stored artifacts through to the authoring entry", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledTimes(1));

    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toMatchObject({
      id: "shell-doc",
      title: "Stored draft",
      mode: "page",
      content: learnerPreviewContent.learnerContent,
    });
  });

  it("shows loading for the requested artifact and ignores a superseded load", async () => {
    const stale = deferredArtifact();
    const current = deferredArtifact();
    mocks.loadArtifact
      .mockResolvedValueOnce(storedArtifact("first-doc", "First draft"))
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(current.promise);

    const view = render(<PlaygroundApp artifactId="first-doc" />);
    expect(await screen.findByRole("heading", { name: "First draft" })).toBeInTheDocument();

    view.rerender(<PlaygroundApp artifactId="stale-doc" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByTestId("content-author-workspace")).toBeNull();

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledWith("stale-doc"));
    view.rerender(<PlaygroundApp artifactId="current-doc" />);
    current.resolve(storedArtifact("current-doc", "Current draft"));
    expect(await screen.findByRole("heading", { name: "Current draft" })).toBeInTheDocument();

    await act(async () => {
      stale.resolve(storedArtifact("stale-doc", "Stale draft"));
      await stale.promise;
    });
    expect(screen.getByRole("heading", { name: "Current draft" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stale draft" })).toBeNull();
  });

  it("supplies header extras in the host utility slot", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(
      <PlaygroundApp
        artifactId="shell-doc"
        headerExtras={<button type="button">Reset playground</button>}
      />,
    );

    await screen.findByTestId("content-author-workspace");
    expect(screen.getByRole("button", { name: "Reset playground" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Core Publish" })).toBeInTheDocument();
    expect(mocks.authoringAppProps.at(-1)).not.toHaveProperty("headerActions");
    const hostHeaderActions = mocks.authoringAppProps.at(-1)?.["hostHeaderActions"];
    if (!hostHeaderActions) throw new Error("Expected the host header actions factory.");
    const slots = hostHeaderActions({
      preview: false,
      saveNow: async () => {
        throw new Error("unused test Save action");
      },
      saveState: "idle",
      title: "Stored draft",
    });
    expect(Object.keys(slots)).toEqual(["utility"]);
    expect(slots["utility"]).toBeDefined();
    expect(slots["beforePublish"]).toBeUndefined();
    expect(slots["afterPublish"]).toBeUndefined();
  });

  it("provides browser-local artifact metadata for Flow and Slides when storage is empty", async () => {
    const user = userEvent.setup();

    const first = render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("document-creation-gate")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create Flow" }));

    expect(screen.getByTestId("content-author-workspace")).toBeInTheDocument();
    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toMatchObject({
      id: "shell-doc",
      mode: "page",
      title: "Untitled",
    });
    expect(mocks.saveArtifact).not.toHaveBeenCalled();

    first.unmount();
    render(<PlaygroundApp artifactId="slides-doc" />);

    await waitFor(() => expect(mocks.loadArtifact).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("document-creation-gate")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create Slides (beta)" }));

    expect(screen.getByTestId("content-author-workspace")).toBeInTheDocument();
    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toMatchObject({
      id: "slides-doc",
      mode: "slideshow",
      title: "Untitled",
    });
  });

  it("reopens stored slideshow/16x9 artifacts without returning to document creation", async () => {
    const slideshowContent = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Section 1",
    });
    mocks.loadArtifact.mockResolvedValueOnce({
      artifact: {
        id: "slides-doc",
        title: "Saved Slides",
        mode: "slideshow",
        content: slideshowContent,
      },
      artifactRevision: "revision-slides-1",
      savedAt: "2026-06-27T12:00:00.000Z",
    });

    render(<PlaygroundApp artifactId="slides-doc" />);

    await screen.findByTestId("content-author-workspace");
    expect(screen.queryByTestId("document-creation-gate")).toBeNull();
    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toMatchObject({
      id: "slides-doc",
      title: "Saved Slides",
      mode: "slideshow",
      content: slideshowContent,
    });
    expect(slideshowContent.content?.[0]?.attrs).toMatchObject({
      mode: "slideshow",
      surfaceSize: "16x9",
      overflowMode: "clip",
    });
  });

  it("supplies the projection from the entry’s Preview callback to local grading", async () => {
    const user = userEvent.setup();
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.authoringAppProps.length).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: "Switch to preview" }));

    expect(screen.getByTestId("scaffold-runtime-host")).toBeInTheDocument();
    expect(screen.queryByTestId("content-author-workspace")).toBeNull();
    expect(screen.queryByTestId("toolbar")).toBeNull();
    expect(screen.queryByTestId("block-strip")).toBeNull();
    expect(screen.queryByTestId("authoring-agent-dock")).toBeNull();
    expect(screen.queryByRole("button", { name: /Scaffold Agent/ })).toBeNull();

    expect(mocks.previewProjectionReaders.at(-1)?.()).toBe(learnerPreviewContent);
  });

  it("keeps the same artifact prop across Preview callbacks from the entry double", async () => {
    const user = userEvent.setup();
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());

    render(<PlaygroundApp artifactId="shell-doc" />);

    await waitFor(() => expect(mocks.authoringAppProps.length).toBeGreaterThan(0));
    const firstArtifact = mocks.authoringAppProps.at(-1)?.["artifact"];

    await user.click(screen.getByRole("button", { name: "Switch to preview" }));
    expect(screen.getByTestId("scaffold-runtime-host")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Switch to editing" }));

    expect(screen.getByTestId("content-author-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("scaffold-runtime-host")).toBeNull();
    expect(mocks.authoringAppProps.at(-1)?.["artifact"]).toBe(firstArtifact);
  });

  it("reuses the grading module while creating a fresh port from each preview", async () => {
    const user = userEvent.setup();
    mocks.loadArtifact.mockResolvedValueOnce(storedArtifact());
    const firstProjection = learnerPreviewContent;

    render(<PlaygroundApp artifactId="shell-doc" />);

    await screen.findByTestId("content-author-workspace");
    await user.click(screen.getByRole("button", { name: "Switch to preview" }));
    await screen.findByTestId("scaffold-runtime-host");
    await user.click(screen.getByRole("button", { name: "Switch to editing" }));

    const secondProjection = createLearnerPreviewContent();
    secondProjection.learnerContent = pageDocumentWithParagraph(
      "surface_0002",
      "Latest learner draft",
    );
    learnerPreviewContent = secondProjection;
    await user.click(screen.getByRole("button", { name: "Switch to preview" }));
    await screen.findByTestId("scaffold-runtime-host");

    expect(mocks.assessmentModuleReads).toBe(1);
    expect(mocks.previewAssessmentPorts).toHaveLength(2);
    expect(mocks.previewAssessmentPorts[0]).not.toBe(mocks.previewAssessmentPorts[1]);
    expect(mocks.previewProjectionReaders[0]?.()).toBe(firstProjection);
    expect(mocks.previewProjectionReaders[1]?.()).toBe(secondProjection);
  });

  it("explicitly opts into Activity creation on ScaffoldAuthoringEntry", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(null);

    render(<PlaygroundApp artifactId="shell-doc" />);

    await screen.findByTestId("document-creation-gate");
    expect(mocks.authoringAppProps.at(-1)?.["creationCapabilities"]).toEqual({
      activityCreation: true,
    });
  });

  it.each(["NotSupportedError", "AbortError"])(
    "blocks fixture writes and creation after a %s read failure until retry",
    async (name) => {
      mocks.loadArtifact.mockRejectedValueOnce(new DOMException("Internal storage detail", name));

      render(<PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />);

      expect(await screen.findByRole("alert")).toHaveTextContent("draft could not be loaded");
      expect(screen.getByRole("alert")).not.toHaveTextContent("Internal storage detail");
      expect(screen.queryByTestId("document-creation-gate")).toBeNull();
      expect(mocks.saveArtifact).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByTestId("content-author-workspace");
      expect(mocks.loadArtifact).toHaveBeenCalledTimes(2);
      expect(mocks.saveArtifact).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps retry focus through loading and respects focus moved to a sibling", async () => {
    const firstRetry = deferredArtifact<StoredArtifact | null>();
    const secondRetry = deferredArtifact<StoredArtifact | null>();
    const failure = new DOMException("Storage read failed", "AbortError");
    mocks.loadArtifact
      .mockRejectedValueOnce(failure)
      .mockReturnValueOnce(firstRetry.promise)
      .mockReturnValueOnce(secondRetry.promise);

    render(
      <>
        <PlaygroundApp />
        <button type="button">Sibling</button>
      </>,
    );

    const user = userEvent.setup();
    (await screen.findByRole("button", { name: "Try again" })).focus();
    await user.keyboard("{Enter}");
    const loadingHost = screen.getByRole("status").parentElement;
    expect(loadingHost).toHaveFocus();
    await act(async () => firstRetry.reject(failure));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).toHaveFocus();
    expect(loadingHost).not.toHaveAttribute("tabindex");

    await user.keyboard("{Enter}");
    const sibling = screen.getByRole("button", { name: "Sibling" });
    sibling.focus();
    await act(async () => secondRetry.reject(failure));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(sibling).toHaveFocus();
  });

  it("reads and seeds once in StrictMode and rereads storage after a real remount", async () => {
    const artifactId = ACTIVITY_FIXTURE_ARTIFACT_ID;
    mocks.loadArtifact
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedArtifact(artifactId, "Updated draft"));
    const view = render(
      <StrictMode>
        <PlaygroundApp artifactId={artifactId} />
      </StrictMode>,
    );
    await screen.findByRole("heading", { name: "Activity fixture" });
    expect(mocks.loadArtifact).toHaveBeenCalledTimes(1);
    expect(mocks.saveArtifact).toHaveBeenCalledTimes(1);

    view.unmount();
    render(
      <StrictMode>
        <PlaygroundApp artifactId={artifactId} />
      </StrictMode>,
    );
    await screen.findByRole("heading", { name: "Updated draft" });
    expect(mocks.loadArtifact).toHaveBeenCalledTimes(2);
    expect(mocks.saveArtifact).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Activity fixture" })).toBeNull();
  });

  it("keeps a draft read defect observable without writing or mounting creation", async () => {
    const cause = new TypeError("Unexpected storage defect");
    const caught = vi.fn();
    mocks.loadArtifact.mockRejectedValueOnce(cause);

    render(
      <LoadErrorBoundary>
        <PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />
      </LoadErrorBoundary>,
      { onCaughtError: caught },
    );

    await screen.findByText("Load error boundary");
    expect(caught.mock.calls[0]?.[0]).toBe(cause);
    expect(mocks.saveArtifact).not.toHaveBeenCalled();
    expect(screen.queryByTestId("document-creation-gate")).toBeNull();
  });

  it("rechecks storage when retrying a fixture seed failure", async () => {
    mocks.saveArtifact.mockResolvedValueOnce(
      artifactSaveFailed({
        reason: "quota-exceeded",
        artifactId: ACTIVITY_FIXTURE_ARTIFACT_ID,
        cause: new DOMException("Internal storage detail", "QuotaExceededError"),
      }),
    );
    mocks.loadArtifact
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedArtifact(ACTIVITY_FIXTURE_ARTIFACT_ID, "Recovered draft"));

    render(<PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("example could not be saved");
    expect(screen.queryByTestId("document-creation-gate")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Recovered draft" });
    expect(mocks.saveArtifact).toHaveBeenCalledTimes(1);
  });

  it("does not seed a superseded fixture after its missing result arrives", async () => {
    const stale = deferredArtifact<StoredArtifact | null>();
    mocks.loadArtifact
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(storedArtifact("current-doc", "Current draft"));

    const view = render(<PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />);
    await waitFor(() =>
      expect(mocks.loadArtifact).toHaveBeenCalledWith(ACTIVITY_FIXTURE_ARTIFACT_ID),
    );
    view.rerender(<PlaygroundApp artifactId="current-doc" />);
    await screen.findByRole("heading", { name: "Current draft" });
    await act(async () => stale.resolve(null));
    expect(mocks.saveArtifact).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("seeds and persists the two-block Flashcards + MCQ Activity fixture when requested", async () => {
    mocks.loadArtifact.mockResolvedValueOnce(null);

    render(<PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />);

    await screen.findByTestId("content-author-workspace");
    expect(mocks.saveArtifact).toHaveBeenCalledTimes(1);
    const saved = mocks.saveArtifact.mock.calls[0]?.[0].artifact;
    expect(saved).toMatchObject({
      id: ACTIVITY_FIXTURE_ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
    });
    const surface = saved?.content?.content?.[0]?.content?.[0];
    expect(surface?.attrs).toMatchObject({ variant: ACTIVITY_FIXTURE_SURFACE_VARIANT });
    expect(surface?.content?.map((block) => block.type)).toEqual(["flashcard", "mcq"]);
  });
});

class LoadErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <p>Load error boundary</p> : this.props.children;
  }
}
