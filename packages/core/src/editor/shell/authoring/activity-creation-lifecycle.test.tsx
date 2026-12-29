// @vitest-environment happy-dom
import { requirePresent } from "@/document/authoring/testing/require-present";

import {
  EmbeddedNodeIdSchema,
  ScaffoldArtifactSchema,
  ScaffoldDocumentContentSchema,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Result } from "better-result";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createArtifactSavePayload } from "@/authoring/publication/artifact-save-bundle";
import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { getCourseDocumentAuthoringEnvironmentState } from "@/composition/authoring/create-authoring-composition";
import { prepareScaffoldArtifactForAuthoring } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import type { ArtifactSavePayload, ScaffoldArtifactCreationInput } from "@/host/ports";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { ContentRuntimeHost } from "@/runtime/app/ContentRuntimeHost";

import { prepareAuthorPreview } from "./author-preview-preparation";
import { createAndPersistAuthoringArtifact } from "./createAndPersistAuthoringArtifact";
import { createScaffoldAuthoringAppEnvironment } from "./ScaffoldAuthoringApp";
import { ScaffoldAuthoringEntry } from "./ScaffoldAuthoringEntry";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Activity creation lifecycle", () => {
  it("starts an editable Activity in one click with no slide chrome", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const savedPayloads: ArtifactSavePayload[] = [];
    const createArtifactMetadata = vi.fn(async (_input: ScaffoldArtifactCreationInput) => ({
      id: "activity-one-click",
      title: "Flashcards Practice",
    }));
    const saveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      savedPayloads.push(payload);
      return Result.ok({ artifactRevision: "rev-activity-1" });
    });

    const { container } = render(
      <ScaffoldAuthoringEntry
        application={application}
        artifact={null}
        creationCapabilities={{ activityCreation: true }}
        services={{
          artifactCreation: { createArtifactMetadata },
          artifactPersistence: { saveArtifact },
          learnerPublication: {
            getStatus: vi.fn(async () =>
              Result.ok({
                currentArtifactRevision: "rev-activity-1",
                publishedArtifactRevision: null,
                publishedAt: null,
              }),
            ),
            publish: vi.fn(),
          },
          media: null,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Create Flashcards activity" }));

    await waitFor(() => {
      expect(container.querySelector('[data-surface-variant="page-activity"]')).not.toBeNull();
    });

    const surface = container.querySelector<HTMLElement>('[data-surface-variant="page-activity"]');
    const editableRoot = container.querySelector<HTMLElement>(
      '.ProseMirror[contenteditable="true"]',
    );
    expect(surface).not.toBeNull();
    expect(editableRoot).not.toBeNull();
    expect(container.querySelector(".sc-course-flashcard-block")).not.toBeNull();

    // No slide chrome in Activity authoring.
    expect(container.querySelector(".sc-slideshow-authoring-surface-stage")).toBeNull();
    expect(container.querySelector('[data-course-mode="slideshow"]')).toBeNull();
    expect(container.querySelector('[data-node="course-section"]')).toBeNull();
    expect(screen.queryByTestId("slideshow-controls")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add slide/i })).toBeNull();

    expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" });
    expect(savedPayloads).toHaveLength(1);
    expect(savedPayloads[0]?.artifact.content.content?.[0]?.content?.[0]?.attrs).toMatchObject({
      variant: PAGE_ACTIVITY_SURFACE_VARIANT,
    });
  });

  it("preserves IDs, Layer placement, and media across save and reload", async () => {
    const application = createScaffoldApplication();
    const authoringEnvironment = createScaffoldAuthoringAppEnvironment(application);
    const savedPayloads: ArtifactSavePayload[] = [];

    const created = await createAndPersistAuthoringArtifact({
      intent: "activity",
      blockActionIds: ["flashcard", "mcq"],
      capabilities: { activityCreation: true },
      services: {
        artifactCreation: {
          createArtifactMetadata: async () => ({
            id: "activity-roundtrip",
            title: "Roundtrip Activity",
          }),
        },
        artifactPersistence: {
          saveArtifact: async (payload) => {
            savedPayloads.push(payload);
            return Result.ok({ artifactRevision: "rev-roundtrip-1" });
          },
        },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment,
    });
    if (created.isErr()) throw new Error("Expected two-block Activity creation to succeed.");

    // Add a Layer-bearing Grid (cell -> layer -> paragraph) and a media Image block to the Activity.
    const editedArtifact = structuredClone(created.value.artifact);
    const editedSurface = editedArtifact.content.content?.[0]?.content?.[0];
    if (!editedSurface || !editedSurface.content) {
      throw new Error("Expected page-activity surface in created artifact.");
    }

    const gridAction = application.authoring.catalogues.inDocument.getById("grid");
    if (!gridAction) throw new Error("Expected mounted grid catalogue action.");
    const grid = gridAction.content() as JSONContent;
    const mediaImageId = createEmbeddedNodeId();
    const mediaBlock: JSONContent = {
      type: "image_block",
      attrs: {
        id: mediaImageId,
        data: {
          mode: "external",
          src: "https://example.com/diagram.png",
          alt: "Activity reference diagram",
        },
      },
    };
    assignMissingIds(grid);
    editedSurface.content.push(grid, mediaBlock);

    const preparedBeforeSave = prepareScaffoldArtifactForAuthoring(
      editedArtifact,
      authoringEnvironment,
    );
    if (preparedBeforeSave.status !== "supported") {
      throw new Error(
        `Expected edited Activity to prepare cleanly, got ${preparedBeforeSave.status}.`,
      );
    }

    const savePayload = createArtifactSavePayload({ artifact: preparedBeforeSave.artifact });
    const serialized = JSON.stringify(savePayload);
    const reloadedPayload: unknown = JSON.parse(serialized);
    if (
      !reloadedPayload ||
      typeof reloadedPayload !== "object" ||
      !("artifact" in reloadedPayload)
    ) {
      throw new Error("Expected a reloaded artifact save payload.");
    }
    const reloadedArtifact = ScaffoldArtifactSchema.parse(reloadedPayload.artifact);

    const preparedAfterReload = prepareScaffoldArtifactForAuthoring(
      reloadedArtifact,
      authoringEnvironment,
    );
    if (preparedAfterReload.status !== "supported") {
      throw new Error(
        `Expected reloaded Activity to establish cleanly, got ${preparedAfterReload.status}.`,
      );
    }

    const beforeContent = preparedBeforeSave.artifact.content;
    const afterContent = preparedAfterReload.artifact.content;
    expect(afterContent).toEqual(beforeContent);

    const beforeIds = collectNodeIdsByType(beforeContent);
    const afterIds = collectNodeIdsByType(afterContent);
    expect(afterIds).toEqual(beforeIds);

    const reloadedSurface = afterContent.content?.[0]?.content?.[0];
    expect(reloadedSurface?.attrs).toMatchObject({ variant: PAGE_ACTIVITY_SURFACE_VARIANT });
    expect(reloadedSurface?.content?.map((child) => child.type)).toEqual([
      "flashcard",
      "mcq",
      "grid",
      "image_block",
    ]);

    // Verify Layer placement inside Grid cells survived save/reload verbatim.
    const reloadedGrid = reloadedSurface?.content?.[2];
    const cellLayers = (reloadedGrid?.content ?? []).map((cell) => ({
      cellId: cell.attrs?.["id"],
      layerTypes: (cell.content ?? []).map((child) => child.type),
      layerIds: (cell.content ?? []).map((child) => child.attrs?.["id"]),
    }));
    expect(cellLayers).toHaveLength(2);
    for (const cell of cellLayers) {
      expect(cell.layerTypes).toEqual(["layer"]);
      expect(EmbeddedNodeIdSchema.safeParse(cell.cellId).success).toBe(true);
      expect(EmbeddedNodeIdSchema.safeParse(cell.layerIds[0]).success).toBe(true);
    }

    // Verify media block ID and attributes survived save/reload verbatim.
    const reloadedImage = reloadedSurface?.content?.[3];
    expect(reloadedImage).toMatchObject({
      type: "image_block",
      attrs: {
        id: mediaImageId,
        data: {
          mode: "external",
          src: "https://example.com/diagram.png",
          alt: "Activity reference diagram",
        },
      },
    });
  });

  it("proves Author Preview and saved learner output match for a two-block Activity", async () => {
    const application = createScaffoldApplication();
    const authoringEnvironment = createScaffoldAuthoringAppEnvironment(application);
    const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "rev-parity-1" }),
    );

    const created = await createAndPersistAuthoringArtifact({
      intent: "activity",
      blockActionIds: ["flashcard", "mcq"],
      capabilities: { activityCreation: true },
      services: {
        artifactCreation: {
          createArtifactMetadata: async () => ({
            id: "activity-preview-parity",
            title: "Preview Parity Activity",
          }),
        },
        artifactPersistence: { saveArtifact },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment,
    });
    if (created.isErr()) {
      throw new Error("Expected two-block Activity creation to persist.");
    }

    const canonicalDoc = ScaffoldDocumentContentSchema.parse(created.value.artifact.content);
    const savedPayload = requirePresent(saveArtifact.mock.calls[0]?.[0]);
    const savedReloadedDoc = ScaffoldDocumentContentSchema.parse(
      JSON.parse(JSON.stringify(savedPayload.artifact.content)),
    );
    const surfaceId = EmbeddedNodeIdSchema.parse(
      created.value.artifact.content.content?.[0]?.content?.[0]?.attrs?.["id"],
    );

    const preparationContext = {
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    };

    const previewResult = await prepareAuthorPreview(
      {
        document: canonicalDoc,
        revision: 1,
        surfaceId,
      },
      {
        prepareLearnerContent: (doc) => prepareLearnerContent(doc, preparationContext),
        buildCompilationSnapshot: (doc, revision) =>
          buildCompilationSnapshot(
            doc,
            revision,
            envState.schema,
            application.capabilities.documentTree,
          ),
        fallbackServices: { media: null },
        loadRuntimeModule: async () => ({
          createSlideshowRuntimeProgramSource: () => {
            throw new Error("Activity preview must not build a slideshow runtime program.");
          },
        }),
      },
      null,
    );
    if (previewResult.isErr()) {
      throw new Error(
        `Expected Activity Author Preview to succeed, got ${previewResult.error.reason}.`,
      );
    }

    const savedLearnerResult = prepareLearnerContent(savedReloadedDoc, preparationContext);
    if (savedLearnerResult.isErr()) {
      throw new Error(
        `Expected saved Activity learner projection to succeed, got ${savedLearnerResult.error.reason}.`,
      );
    }

    // Preview content and saved/published learner content match deeply.
    expect(previewResult.value.program).toBeNull();
    expect(previewResult.value.content.learnerContent).toEqual(
      savedLearnerResult.value.learnerContent,
    );
    expect(previewResult.value.content.assessmentTargets).toEqual(
      savedLearnerResult.value.assessmentTargets,
    );
    expect(previewResult.value.content.assessmentGroups).toEqual(
      savedLearnerResult.value.assessmentGroups,
    );

    // Mount both preview and saved outputs through ContentRuntimeHost -> PagePlayer and verify identical DOM contracts.
    const previewView = render(
      createAssessmentRuntimeTestRoot({
        children: (
          <ContentRuntimeHost
            artifactId="activity-preview-parity"
            composition={application.runtime}
            publication={{
              status: "supported",
              learnerContent: previewResult.value.content.learnerContent,
            }}
          />
        ),
      }),
    );
    await waitFor(() =>
      expect(
        previewView.container.querySelector('[data-surface-variant="page-activity"]'),
      ).not.toBeNull(),
    );
    const previewSnapshot = snapshotRuntimePlayer(previewView.container);
    previewView.unmount();

    const savedView = render(
      createAssessmentRuntimeTestRoot({
        children: (
          <ContentRuntimeHost
            artifactId="activity-preview-parity"
            composition={application.runtime}
            publication={{
              status: "supported",
              learnerContent: savedLearnerResult.value.learnerContent,
            }}
          />
        ),
      }),
    );
    await waitFor(() =>
      expect(
        savedView.container.querySelector('[data-surface-variant="page-activity"]'),
      ).not.toBeNull(),
    );
    const savedSnapshot = snapshotRuntimePlayer(savedView.container);

    expect(previewSnapshot).toEqual(savedSnapshot);
    expect(previewSnapshot).toEqual({
      player: "page",
      pagePresentation: "compact",
      surfaceVariant: PAGE_ACTIVITY_SURFACE_VARIANT,
      hasFlashcard: true,
      hasMcq: true,
      hasSlideshowChrome: false,
    });
  });
});

function snapshotRuntimePlayer(container: HTMLElement) {
  const player = container.querySelector<HTMLElement>('[data-testid="page-player"]');
  const surface = container.querySelector<HTMLElement>("[data-surface]");
  return {
    player: player?.getAttribute("data-runtime-player") ?? null,
    pagePresentation: player?.getAttribute("data-page-presentation") ?? null,
    surfaceVariant: surface?.getAttribute("data-surface-variant") ?? null,
    hasFlashcard: container.querySelector(".sc-course-flashcard-block") !== null,
    hasMcq: container.querySelector('[data-node="mcq"], .sc-course-assessment-shell') !== null,
    hasSlideshowChrome:
      container.querySelector('[data-testid="slideshow-controls"], .sc-slideshow-player') !== null,
  };
}

function assignMissingIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function collectNodeIdsByType(root: JSONContent): Array<{ type: string; id: string }> {
  const entries: Array<{ type: string; id: string }> = [];
  const visit = (node: JSONContent) => {
    if (node.type && node.type !== "doc" && node.type !== "text") {
      entries.push({ type: node.type, id: String(node.attrs?.["id"] ?? "") });
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(root);
  return entries;
}
