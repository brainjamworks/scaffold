// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler, StrictMode, type ProfilerOnRenderCallback } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldArtifact } from "@/format/artifact";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ScaffoldAuthoringHostServices,
} from "@/entrypoints/ports";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { DocumentOutlineRowViewport } from "../outline/document-outline-row-viewport";
import { ScaffoldAuthoringApp } from "./ScaffoldAuthoringApp";

const profile = vi.hoisted(() => ({
  render: vi.fn(),
  commit: vi.fn<ProfilerOnRenderCallback>(),
}));

vi.mock("@/document/authoring/CourseDocumentEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/document/authoring/CourseDocumentEditor")>();
  return {
    ...actual,
    CourseDocumentEditor: (props: Parameters<typeof actual.CourseDocumentEditor>[0]) => {
      profile.render();
      return (
        <Profiler id="course-document" onRender={profile.commit}>
          <actual.CourseDocumentEditor {...props} />
        </Profiler>
      );
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mountAuthoringShell(mode: "page" | "slideshow") {
  const getStatus = vi.fn(async () =>
    learnerPublicationStatusSucceeded({
      currentArtifactRevision: "loaded",
      publishedArtifactRevision: null,
      publishedAt: null,
    }),
  );
  const saveArtifact = vi.fn(async () => artifactSaveSucceeded({ artifactRevision: "saved" }));
  const services: ScaffoldAuthoringHostServices = {
    artifactPersistence: { saveArtifact },
    learnerPublication: {
      getStatus,
      publish: async () =>
        learnerPublishSucceeded({
          currentArtifactRevision: "saved",
          publishedArtifactRevision: "saved",
          publishedAt: "2026-12-28T00:00:00.000Z",
        }),
    },
    media: null,
  };
  const rendered = render(
    <StrictMode>
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={createScaffoldArtifact({
          id: "render-isolation",
          title: "Course",
          ...(mode === "slideshow" ? { mode, initialCourseSectionTitle: "Unit 1" } : { mode }),
        })}
        services={services}
      />
    </StrictMode>,
  );
  return { ...rendered, getStatus, saveArtifact };
}

it("keeps the mounted editor and publication scope stable while toggling shell docks", async () => {
  const user = userEvent.setup();
  const { container, getStatus, saveArtifact } = mountAuthoringShell("page");
  await waitFor(() => expect(container.querySelector(".ProseMirror")).toBeVisible());
  await waitFor(() => expect(getStatus).toHaveBeenCalled());
  const editor = container.querySelector(".ProseMirror");
  const statusReads = getStatus.mock.calls.length;
  profile.render.mockClear();
  profile.commit.mockClear();

  await user.click(screen.getByRole("button", { name: "Show Document Outline" }));
  await user.click(screen.getByRole("button", { name: "Hide Document Outline" }));
  await user.click(screen.getByRole("button", { name: "Show Scaffold Agent" }));
  await user.click(screen.getByRole("button", { name: "Hide Scaffold Agent" }));

  expect(container.querySelector(".ProseMirror")).toBe(editor);
  expect(getStatus).toHaveBeenCalledTimes(statusReads);
  expect(saveArtifact).not.toHaveBeenCalled();
  expect(profile.render).not.toHaveBeenCalled();
  // Descendants can still react to focus changes without remounting the editor.
  expect(profile.commit.mock.calls.map(([, phase]) => phase)).not.toContain("mount");
});

it("can focus a registered outline row after StrictMode replays the dock mount", async () => {
  const register = vi.spyOn(DocumentOutlineRowViewport.prototype, "register");
  const destroy = vi.spyOn(DocumentOutlineRowViewport.prototype, "destroy");
  const user = userEvent.setup();
  mountAuthoringShell("slideshow");

  await user.click(await screen.findByRole("button", { name: "Show Document Outline" }));
  await waitFor(() => expect(register).toHaveBeenCalled());
  const [id, row] = requirePresent(register.mock.lastCall);
  const viewport = register.mock.contexts.at(-1);
  if (!(viewport instanceof DocumentOutlineRowViewport)) {
    throw new Error("Expected a mounted outline row viewport.");
  }
  viewport.focus(id);

  expect(row).toHaveFocus();
  expect(destroy.mock.contexts).not.toContain(viewport);

  await user.click(screen.getByRole("button", { name: "Hide Document Outline" }));
  expect(destroy.mock.contexts.filter((owner) => owner === viewport)).toHaveLength(1);
});
