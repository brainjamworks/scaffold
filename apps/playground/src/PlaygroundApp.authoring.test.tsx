// @vitest-environment happy-dom

import { createScaffoldDocumentContent } from "@scaffold/core/format";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  type ArtifactPersistencePort,
  type LearnerPublicationPort,
} from "@scaffold/core/ports";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { PlaygroundApp } from "./PlaygroundApp";
import type { StoredArtifact } from "./ports/browserStorageDb";

const host = vi.hoisted(() => ({
  loadArtifact: vi.fn<(id: string) => Promise<StoredArtifact | null>>(),
  saveArtifact: vi.fn<ArtifactPersistencePort["saveArtifact"]>(),
  getStatus: vi.fn<LearnerPublicationPort["getStatus"]>(),
  publish: vi.fn<LearnerPublicationPort["publish"]>(),
  requestPersistentStorage: vi.fn(async () => false),
  createAssessment:
    vi.fn<
      typeof import("./ports/createLocalAssessmentPort").createLocalAssessmentPortFromProjection
    >(),
}));

vi.mock("./ports/browserPersistencePort", () => ({
  browserPersistencePort: { loadArtifact: host.loadArtifact, saveArtifact: host.saveArtifact },
}));

vi.mock("./ports/browserStorageDb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ports/browserStorageDb")>()),
  requestPersistentStorage: host.requestPersistentStorage,
}));

vi.mock("./ports/createBrowserLearnerPublicationPort", () => ({
  createBrowserLearnerPublicationPort: () => ({ getStatus: host.getStatus, publish: host.publish }),
}));

vi.mock("./ports/createLocalAssessmentPort", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ports/createLocalAssessmentPort")>();
  host.createAssessment.mockImplementation(actual.createLocalAssessmentPortFromProjection);
  return { ...actual, createLocalAssessmentPortFromProjection: host.createAssessment };
});

const artifactId = "stored-flow";
const paragraphText = "A stored paragraph crosses into learner Preview.";
const revision = "revision-1";

beforeEach(() => {
  host.getStatus.mockResolvedValue(
    learnerPublicationStatusSucceeded({
      currentArtifactRevision: revision,
      publishedArtifactRevision: null,
      publishedAt: null,
    }),
  );
  host.saveArtifact.mockResolvedValue(artifactSaveSucceeded({ artifactRevision: revision }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function storedFlow(text: string, historical = false): StoredArtifact {
  const content = createScaffoldDocumentContent({ mode: "page" });
  const course = content.content?.[0];
  const surface = course?.content?.[0];
  if (!course?.attrs || !surface) throw new Error("Expected a default Flow surface.");
  if (historical) course.attrs["schemaVersion"] = 5;
  surface.content = [
    { type: "paragraph", attrs: { id: "storedpara01" }, content: [{ type: "text", text }] },
  ];
  return {
    artifact: { id: artifactId, title: "Stored Flow", mode: "page", content },
    artifactRevision: revision,
    savedAt: "2026-06-27T12:00:00.000Z",
  };
}

it("renders the stored Flow in learner Preview and returns to editing without saving or publishing", async () => {
  const user = userEvent.setup();
  host.loadArtifact.mockResolvedValueOnce(storedFlow(paragraphText));
  render(<PlaygroundApp artifactId={artifactId} />);

  const editor = await screen.findByTestId("course-document-editor");
  expect(within(editor).getByText(paragraphText, { selector: "p" })).toBeInTheDocument();
  expect(await screen.findByRole("toolbar", { name: "Editor formatting" })).toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Insert block" })).toBeInTheDocument();
  expect(host.createAssessment).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Show Scaffold Agent" }));
  expect(await screen.findByTestId("authoring-agent-dock")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Switch to preview" }));

  const runtime = await screen.findByTestId("scaffold-runtime-host");
  expect(await within(runtime).findByText(paragraphText, { selector: "p" })).toBeInTheDocument();
  expect(screen.queryByTestId("course-document-editor")).toBeNull();
  expect(screen.getByTestId("content-author-workspace")).toContainElement(runtime);
  expect(screen.queryByTestId("authoring-agent-dock")).toBeNull();
  expect(screen.queryByRole("button", { name: /Scaffold Agent/ })).toBeNull();
  expect(host.createAssessment).toHaveBeenCalledOnce();

  await user.click(screen.getByRole("button", { name: "Switch to editing" }));

  const returnedEditor = await screen.findByTestId("course-document-editor");
  expect(within(returnedEditor).getByText(paragraphText, { selector: "p" })).toBeInTheDocument();
  expect(within(returnedEditor).getByRole("textbox")).toHaveAttribute("contenteditable", "true");
  expect(screen.getByRole("textbox", { name: "Document title" })).toHaveValue("Stored Flow");
  expect(screen.getByTestId("content-author-workspace")).toBeInTheDocument();
  expect(screen.queryByTestId("scaffold-runtime-host")).toBeNull();
  expect(host.loadArtifact.mock.calls).toEqual([[artifactId]]);
  expect(host.requestPersistentStorage).toHaveBeenCalledOnce();
  expect(host.saveArtifact).not.toHaveBeenCalled();
  expect(host.publish).not.toHaveBeenCalled();
});

it("refuses a stored historical v5 Flow before authoring or Preview without writing it", async () => {
  const historicalText = "Historical v5 paragraph";
  host.loadArtifact.mockResolvedValueOnce(storedFlow(historicalText, true));
  render(<PlaygroundApp artifactId={artifactId} />);

  expect(await screen.findByTestId("scaffold-authoring-unavailable")).toHaveTextContent(
    "This document uses a Scaffold format this editor does not support.",
  );
  expect(screen.queryByText(historicalText)).toBeNull();
  expect(screen.queryByTestId("content-author-workspace")).toBeNull();
  expect(screen.queryByTestId("scaffold-runtime-host")).toBeNull();
  expect(screen.queryByRole("button", { name: "Switch to preview" })).toBeNull();
  expect(host.createAssessment).not.toHaveBeenCalled();
  expect(host.loadArtifact.mock.calls).toEqual([[artifactId]]);
  expect(host.saveArtifact).not.toHaveBeenCalled();
  expect(host.publish).not.toHaveBeenCalled();
});
