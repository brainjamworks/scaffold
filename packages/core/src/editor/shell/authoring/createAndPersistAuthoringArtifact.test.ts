import { describe, expect, it, vi } from "vite-plus/test";
import { Result } from "better-result";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import type { ArtifactSavePayload, ScaffoldArtifactCreationInput } from "@/host/ports";

import { createScaffoldAuthoringAppEnvironment } from "./ScaffoldAuthoringApp";
import { createAndPersistAuthoringArtifact } from "./createAndPersistAuthoringArtifact";

describe("createAndPersistAuthoringArtifact", () => {
  it("maps Flow creation intent to page/fluid persistence and host-normalized metadata", async () => {
    const createArtifactMetadata = vi.fn(async (_input: ScaffoldArtifactCreationInput) => ({
      id: "artifact-created",
      title: "Local title",
    }));
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({
        artifactRevision: "revision-created",
        artifact: { title: "Host-normalized title" },
      }),
    );
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "flow",
      services: {
        artifactCreation: { createArtifactMetadata },
        artifactPersistence: { saveArtifact },
        learnerPublication: {
          getStatus: vi.fn(),
          publish: vi.fn(),
        },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" });
    expect(result).toMatchObject({
      value: {
        artifact: {
          id: "artifact-created",
          mode: "page",
          title: "Host-normalized title",
        },
        artifactRevision: "revision-created",
      },
    });
    const savedArtifact = saveArtifact.mock.calls[0]?.[0].artifact;
    expect(savedArtifact?.title).toBe("Local title");
    expect(savedArtifact?.mode).toBe("page");
    expect(savedArtifact?.content.content?.[0]?.attrs).toMatchObject({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
    });
    expect(savedArtifact?.content.content?.[0]?.content?.[0]).toMatchObject({
      type: "surface",
      attrs: { variant: "page-default" },
    });
  });

  it("maps Slides creation intent to slideshow/16x9 persistence with the default initial Course Section", async () => {
    const createArtifactMetadata = vi.fn(async (_input: ScaffoldArtifactCreationInput) => ({
      id: "artifact-created",
      title: "Different artifact title",
    }));
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({
        artifactRevision: "revision-created",
      }),
    );
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "slides",
      services: {
        artifactCreation: { createArtifactMetadata },
        artifactPersistence: { saveArtifact },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "slideshow" });
    expect(result.isOk()).toBe(true);
    const savedArtifact = saveArtifact.mock.calls[0]?.[0].artifact;
    expect(savedArtifact?.mode).toBe("slideshow");
    expect(savedArtifact?.content.content?.[0]?.attrs).toMatchObject({
      mode: "slideshow",
      surfaceSize: "16x9",
      overflowMode: "clip",
    });
    expect(savedArtifact?.content.content?.[0]?.content?.[0]).toMatchObject({
      type: "courseSection",
      attrs: { title: "Section 1" },
    });
    expect(savedArtifact?.content.content?.[0]?.content?.[1]).toMatchObject({
      type: "surface",
      attrs: { variant: "slide-cover" },
    });
  });

  it("creates Flashcards and MCQ Activities on one fluid page-activity Surface using mounted catalogue and checked insertion", async () => {
    const application = createScaffoldApplication();
    const authoringEnvironment = createScaffoldAuthoringAppEnvironment(application);

    for (const [presetId, expectedBlockType] of [
      ["flashcards", "flashcard"],
      ["mcq", "mcq"],
    ] as const) {
      const createArtifactMetadata = vi.fn(async (_input: ScaffoldArtifactCreationInput) => ({
        id: `artifact-${presetId}`,
        title: `Activity ${presetId}`,
      }));
      const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
        Result.ok({ artifactRevision: `rev-${presetId}` }),
      );

      const result = await createAndPersistAuthoringArtifact({
        intent: "activity",
        presetId,
        capabilities: { activityCreation: true },
        services: {
          artifactCreation: { createArtifactMetadata },
          artifactPersistence: { saveArtifact },
          learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
          media: null,
        },
        authoringEnvironment,
      });

      expect(createArtifactMetadata).toHaveBeenCalledWith({ mode: "page" });
      expect(result.isOk()).toBe(true);
      if (result.isErr()) throw new Error(`Expected ${presetId} Activity creation to succeed.`);

      const savedArtifact = saveArtifact.mock.calls[0]?.[0].artifact;
      expect(savedArtifact?.mode).toBe("page");
      expect(savedArtifact?.content.content?.[0]?.attrs).toMatchObject({
        mode: "page",
        surfaceSize: "fluid",
        overflowMode: "grow",
      });
      const surface = savedArtifact?.content.content?.[0]?.content?.[0];
      expect(surface).toMatchObject({
        type: "surface",
        attrs: { variant: "page-activity" },
      });
      expect(surface?.content?.map((child) => child.type)).toEqual([expectedBlockType]);
    }
  });

  it("creates a small ordered group of existing blocks on one fluid page-activity Surface", async () => {
    const createArtifactMetadata = vi.fn(async (_input: ScaffoldArtifactCreationInput) => ({
      id: "artifact-two-block-activity",
      title: "Two-block Activity",
    }));
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "rev-two-block" }),
    );
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "activity",
      blockActionIds: ["flashcard", "mcq"],
      capabilities: { activityCreation: true },
      services: {
        artifactCreation: { createArtifactMetadata },
        artifactPersistence: { saveArtifact },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) throw new Error("Expected two-block Activity creation to succeed.");

    const surface = result.value.artifact.content.content?.[0]?.content?.[0];
    expect(surface?.attrs).toMatchObject({ variant: "page-activity" });
    expect(surface?.content?.map((block) => block.type)).toEqual(["flashcard", "mcq"]);
  });

  it("returns an explicit unavailable failure for Activity when host support is absent before calling host ports", async () => {
    const createArtifactMetadata = vi.fn();
    const saveArtifact = vi.fn();
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "activity",
      presetId: "flashcards",
      services: {
        artifactCreation: { createArtifactMetadata },
        artifactPersistence: { saveArtifact },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("Expected activity-creation-unavailable failure.");
    expect(result.error).toEqual({
      reason: "activity-creation-unavailable",
      requiredCapability: "activityCreation",
    });
    expect(createArtifactMetadata).not.toHaveBeenCalled();
    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("returns an explicit unavailable failure when a requested Activity block is missing from the mounted catalogue", async () => {
    const createArtifactMetadata = vi.fn();
    const saveArtifact = vi.fn();
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "activity",
      blockActionIds: ["flashcard", "missing-activity-block"],
      capabilities: { activityCreation: true },
      services: {
        artifactCreation: { createArtifactMetadata },
        artifactPersistence: { saveArtifact },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("Expected activity-blocks-unavailable failure.");
    expect(result.error).toEqual({
      reason: "activity-blocks-unavailable",
      missingActionIds: ["missing-activity-block"],
    });
    expect(createArtifactMetadata).not.toHaveBeenCalled();
    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("returns an expected persistence failure without flattening its facts", async () => {
    const cause = new DOMException("full", "QuotaExceededError");
    const failure = {
      reason: "quota-exceeded" as const,
      artifactId: "artifact-created",
      cause,
    };
    const application = createScaffoldApplication();

    const result = await createAndPersistAuthoringArtifact({
      intent: "flow",
      services: {
        artifactCreation: {
          createArtifactMetadata: async () => ({
            id: "artifact-created",
          }),
        },
        artifactPersistence: { saveArtifact: async () => Result.err(failure) },
        learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
        media: null,
      },
      authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected creation persistence failure");
    expect(result.error).toBe(failure);
  });

  it("keeps host metadata failures observable and skips persistence", async () => {
    const hostError = new Error("host metadata unavailable");
    const saveArtifact = vi.fn();
    const application = createScaffoldApplication();

    await expect(
      createAndPersistAuthoringArtifact({
        intent: "flow",
        services: {
          artifactCreation: {
            createArtifactMetadata: async () => {
              throw hostError;
            },
          },
          artifactPersistence: { saveArtifact },
          learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
          media: null,
        },
        authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
      }),
    ).rejects.toBe(hostError);

    expect(saveArtifact).not.toHaveBeenCalled();
  });

  it("stops before persistence when cancelled via AbortSignal while metadata is in flight (including Activity)", async () => {
    for (const request of [
      { intent: "flow" as const },
      {
        intent: "activity" as const,
        presetId: "mcq" as const,
        capabilities: { activityCreation: true },
      },
    ]) {
      const controller = new AbortController();
      const saveArtifact = vi.fn();
      const application = createScaffoldApplication();

      const result = await createAndPersistAuthoringArtifact({
        ...request,
        services: {
          artifactCreation: {
            createArtifactMetadata: async () => {
              controller.abort();
              return {
                id: "artifact-created",
              };
            },
          },
          artifactPersistence: { saveArtifact },
          learnerPublication: { getStatus: vi.fn(), publish: vi.fn() },
          media: null,
        },
        authoringEnvironment: createScaffoldAuthoringAppEnvironment(application),
        signal: controller.signal,
      });

      expect(result.isErr()).toBe(true);
      if (result.isOk()) throw new Error("expected cancelled creation outcome");
      expect(result.error).toEqual({ reason: "cancelled" });
      expect(saveArtifact).not.toHaveBeenCalled();
    }
  });
});
