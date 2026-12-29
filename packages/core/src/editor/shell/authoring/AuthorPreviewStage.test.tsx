// @vitest-environment happy-dom

import { render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldDocumentContent } from "@/format/artifact";

import type { ActiveAuthorPreview } from "./author-preview-session-controller";
import { AuthorPreviewStage } from "./AuthorPreviewStage";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { requirePresent } from "@/document/authoring/testing/require-present";
import type { ScaffoldAuthorPreviewAppProps } from "@/runtime/app/ScaffoldAuthorPreviewApp";

const composition = createScaffoldApplication().runtime;
const runtimeProps: ScaffoldAuthorPreviewAppProps[] = [];
const mounts: number[] = [];
const unmounts: number[] = [];

vi.mock("@/runtime/app/ScaffoldAuthorPreviewApp", () => ({
  createSlideshowRuntimeProgramSource: vi.fn(),
  ScaffoldAuthorPreviewApp(props: ScaffoldAuthorPreviewAppProps) {
    runtimeProps.push(props);
    const entryId = props.bootstrap.title === "Entry two" ? 2 : 1;
    useEffect(() => {
      mounts.push(entryId);
      return () => {
        unmounts.push(entryId);
      };
    }, [entryId]);
    return <div data-testid="author-preview-runtime" />;
  },
}));

describe("AuthorPreviewStage", () => {
  beforeEach(() => {
    runtimeProps.length = 0;
    mounts.length = 0;
    unmounts.length = 0;
  });

  it("keeps the course attempt mounted across a runtime generation and binds that generation", async () => {
    const connectPresentationPlayback = vi.fn();
    const connectLearnerInteractionReports = vi.fn();
    const session = {
      connectPresentationPlayback,
      connectLearnerInteractionReports,
      showSurface: vi.fn(),
    };
    const first = active(1, 1);
    const rendered = render(
      <AuthorPreviewStage
        active={first}
        executionEnabled
        artifactId="artifact-preview"
        title="Entry one"
        mode="page"
        composition={composition}
        hostColorMode="light"
        session={session}
      />,
    );
    await screen.findByTestId("author-preview-runtime");
    expect(mounts).toEqual([1]);
    const firstMount = requirePresent(runtimeProps.at(-1)?.["authorPreviewRuntimeMount"]);
    expect(firstMount.executionEnabled).toBe(true);
    requirePresent(firstMount.onSurfaceChangeRequest)(EmbeddedNodeIdSchema.parse("surface00002"));
    expect(session.showSurface).toHaveBeenCalledWith("surface00002");
    requirePresent(firstMount.onPresentationPlaybackPortChange)(null);
    expect(connectPresentationPlayback).toHaveBeenLastCalledWith(1, null);

    rendered.rerender(
      <AuthorPreviewStage
        active={active(1, 2)}
        executionEnabled={false}
        artifactId="artifact-preview"
        title="Entry one"
        mode="page"
        composition={composition}
        hostColorMode="light"
        session={session}
      />,
    );
    expect(mounts).toEqual([1]);
    expect(unmounts).toEqual([]);
    const refreshedMount = requirePresent(runtimeProps.at(-1)?.["authorPreviewRuntimeMount"]);
    expect(refreshedMount.executionEnabled).toBe(false);
    requirePresent(refreshedMount.onLearnerInteractionReportsPortChange)(null);
    expect(connectLearnerInteractionReports).toHaveBeenLastCalledWith(2, null);
  });

  it("replaces the course attempt only for a new explicit entry", async () => {
    const session = {
      connectPresentationPlayback: vi.fn(),
      connectLearnerInteractionReports: vi.fn(),
      showSurface: vi.fn(),
    };
    const rendered = render(
      <AuthorPreviewStage
        active={active(1, 1)}
        executionEnabled
        artifactId="artifact-preview"
        title="Entry one"
        mode="page"
        composition={composition}
        hostColorMode="light"
        session={session}
      />,
    );
    await screen.findByTestId("author-preview-runtime");
    rendered.rerender(
      <AuthorPreviewStage
        active={active(2, 2)}
        executionEnabled
        artifactId="artifact-preview"
        title="Entry two"
        mode="page"
        composition={composition}
        hostColorMode="light"
        session={session}
      />,
    );
    expect(mounts).toEqual([1, 2]);
    expect(unmounts).toEqual([1]);
  });
});

function active(entryId: number, runtimeGeneration: number): ActiveAuthorPreview {
  return {
    entryId,
    runtimeGeneration,
    surfaceId: EmbeddedNodeIdSchema.parse("surface00001"),
    content: {
      learnerContent: createScaffoldDocumentContent({ mode: "page", surfaceId: "surface00001" }),
      assessmentGroups: [],
      assessmentTargets: [],
    },
    services: { media: null },
    program: null,
  };
}
