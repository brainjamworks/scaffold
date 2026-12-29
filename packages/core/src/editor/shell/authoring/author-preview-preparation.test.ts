import { requirePresent } from "@/document/authoring/testing/require-present";
import {
  EmbeddedNodeIdSchema,
  ScaffoldDocumentContentSchema,
  type ScaffoldDocumentContent,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import { describe, expect, it, vi } from "vite-plus/test";

import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import {
  prepareLearnerContent,
  resolveLearnerPublicationDestination,
} from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  HOST_EXTENSION_PACK_IDS,
  createTestHostExtensionPack,
} from "@/composition/application/fixtures/host-extension-pack-fixture";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { establishAuthoringDocument } from "@/document/model/establishment";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { prepareAuthorPreview } from "./author-preview-preparation";

const application = createScaffoldApplication();
const authoring = getCourseDocumentAuthoringEnvironmentState(
  createCourseDocumentAuthoringEnvironment({ composition: application.authoring }),
);

describe("prepareAuthorPreview", () => {
  it("builds Preview from the shared checked capture and never reads a publication capability", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("previewsurf1");
    const capturedInput = document("oldcapture01");
    const checkedCanonical = document(surfaceId);
    const build = vi.fn((input: ScaffoldDocumentContent, revision: number) =>
      buildCompilationSnapshot(
        input,
        revision,
        authoring.schema,
        application.authoring.documentTree,
      ),
    );
    const loadRuntimeModule = vi.fn(async () => ({
      createSlideshowRuntimeProgramSource: vi.fn(),
    }));
    const services = { media: null };
    const createServices = vi.fn(() => services);
    const dependencies = Object.defineProperty(
      {
        prepareLearnerContent: vi.fn(() =>
          Result.ok({
            canonicalDocument: checkedCanonical,
            learnerContent: checkedCanonical,
            assessmentTargets: [],
            assessmentGroups: [],
          }),
        ),
        buildCompilationSnapshot: build,
        createServices,
        fallbackServices: { media: null },
        loadRuntimeModule,
      },
      "publication",
      {
        get: () => {
          throw new Error("Preview must not publish");
        },
      },
    );

    const result = await prepareAuthorPreview(
      { document: capturedInput, revision: 23, surfaceId },
      dependencies,
      null,
    );

    expect(result.isOk()).toBe(true);
    if (result.isErr()) throw new Error("expected Preview preparation to succeed");
    expect(dependencies.prepareLearnerContent).toHaveBeenCalledWith(capturedInput);
    expect(build).toHaveBeenCalledWith(checkedCanonical, 23);
    expect(result.value.content.learnerContent).toBe(checkedCanonical);
    expect(result.value.services).toStrictEqual(services);
    expect(createServices).toHaveBeenCalledOnce();
    expect(loadRuntimeModule).toHaveBeenCalledOnce();
  });

  it("short-circuits shared preparation diagnostics without compiling or creating services", async () => {
    const build = vi.fn();
    const createServices = vi.fn();
    const loadRuntimeModule = vi.fn();
    const surfaceId = EmbeddedNodeIdSchema.parse("previewsurf1");

    const result = await prepareAuthorPreview(
      { document: document(surfaceId), revision: 4, surfaceId },
      {
        prepareLearnerContent: () =>
          Result.err({
            reason: "projection-warning",
            warnings: [
              {
                code: "missing-block-id",
                blockType: "mcq",
                blockId: null,
                surfaceId,
                message: "Missing id",
              },
            ],
          }),
        buildCompilationSnapshot: build,
        createServices,
        fallbackServices: { media: null },
        loadRuntimeModule,
      },
      null,
    );

    expect(result).toMatchObject({
      error: { reason: "preview-projection-warning", warnings: [{ code: "missing-block-id" }] },
    });
    expect(build).not.toHaveBeenCalled();
    expect(createServices).not.toHaveBeenCalled();
    expect(loadRuntimeModule).not.toHaveBeenCalled();
  });

  it("returns a typed failure for slideshow configuration in a Page document", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("previewsurf1");
    const checked = document(surfaceId);
    const courseDocument = (checked as JSONContent).content?.[0];
    if (!courseDocument) throw new Error("expected a checked Course Document");
    courseDocument.attrs = {
      ...courseDocument.attrs,
      presentation: {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [{ surfaceId, durationMs: 1_000, layerTracks: [], actions: [] }],
      },
    };
    const loadRuntimeModule = vi.fn();
    const createServices = vi.fn();

    const result = await prepareAuthorPreview(
      { document: checked, revision: 5, surfaceId },
      {
        prepareLearnerContent: () =>
          Result.ok({
            canonicalDocument: checked,
            learnerContent: checked,
            assessmentTargets: [],
            assessmentGroups: [],
          }),
        buildCompilationSnapshot: (input, revision) =>
          buildCompilationSnapshot(
            input,
            revision,
            authoring.schema,
            application.authoring.documentTree,
          ),
        createServices,
        fallbackServices: { media: null },
        loadRuntimeModule,
      },
      null,
    );

    expect(result).toMatchObject({ error: { reason: "preview-not-slideshow", mode: "page" } });
    expect(loadRuntimeModule).not.toHaveBeenCalled();
    expect(createServices).not.toHaveBeenCalled();
  });

  it("retains the exact entry services while rebuilding prepared content", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("previewsurf1");
    const checked = document(surfaceId);
    const retainedServices = { media: null };
    const createServices = vi.fn();

    const result = await prepareAuthorPreview(
      { document: checked, revision: 6, surfaceId },
      {
        prepareLearnerContent: () =>
          Result.ok({
            canonicalDocument: checked,
            learnerContent: checked,
            assessmentTargets: [],
            assessmentGroups: [],
          }),
        buildCompilationSnapshot: (input, revision) =>
          buildCompilationSnapshot(
            input,
            revision,
            authoring.schema,
            application.authoring.documentTree,
          ),
        createServices,
        fallbackServices: { media: null },
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource: vi.fn() }),
      },
      retainedServices,
    );

    expect(result.isOk()).toBe(true);
    if (result.isErr()) throw new Error("expected retained Preview services");
    expect(result.value.services).toBe(retainedServices);
    expect(createServices).not.toHaveBeenCalled();
  });

  it("refuses Author Preview on a missing-pack round-trip document with both unavailable features and succeeds in pack-equipped Preview without hosted Agent", async () => {
    const hostApp = createScaffoldApplication({ packs: [createTestHostExtensionPack()] });
    const coreApp = createScaffoldApplication();
    const hostAuthoring = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
    );
    const coreAuthoring = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: coreApp.authoring }),
    );

    const surfaceId = EmbeddedNodeIdSchema.parse("prevsurf0001");
    const blockId = EmbeddedNodeIdSchema.parse("prevblck0001");
    const layoutId = EmbeddedNodeIdSchema.parse("prevlyot0001");
    const hostContent = createScaffoldDocumentContent({ mode: "page", surfaceId });
    requirePresent(
      requirePresent(requirePresent(requirePresent(hostContent.content)[0]).content)[0],
    ).content = [
      {
        type: HOST_EXTENSION_PACK_IDS.blockNodeType,
        attrs: { id: blockId, data: { label: HOST_EXTENSION_PACK_IDS.blockDefaultLabel } },
      },
      {
        type: "layout",
        attrs: { id: layoutId, variant: HOST_EXTENSION_PACK_IDS.layoutId, options: {} },
        content: [
          {
            type: "section",
            attrs: {
              id: EmbeddedNodeIdSchema.parse("prevsect0001"),
              role: "host-panel",
              label: "Panel 1",
              options: {},
            },
            content: [
              {
                type: "layer",
                attrs: { id: EmbeddedNodeIdSchema.parse("prevlayr0001") },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: EmbeddedNodeIdSchema.parse("prevpara0001") },
                    content: [{ type: "text", text: HOST_EXTENSION_PACK_IDS.layoutDefaultText }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];

    // Establish in missing-pack Core authoring environment -> working doc holds both unavailable wrappers.
    const establishedInCore = establishAuthoringDocument({
      canonicalDocument: hostContent,
      capabilities: coreAuthoring.capabilities,
      authoringSchema: coreAuthoring.schema,
    });
    expect(establishedInCore.status).toBe("unavailable");
    if (establishedInCore.status !== "unavailable") throw new Error("expected unavailable in core");

    const coreLoadRuntime = vi.fn();
    const coreCreateServices = vi.fn();
    const corePreviewResult = await prepareAuthorPreview(
      {
        document: ScaffoldDocumentContentSchema.parse(establishedInCore.workingDocument),
        revision: 1,
        surfaceId,
      },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: coreAuthoring.capabilities,
            authoringSchema: coreAuthoring.schema,
            destination: resolveLearnerPublicationDestination(undefined, coreApp.runtime),
          }),
        buildCompilationSnapshot: (input, revision) =>
          buildCompilationSnapshot(
            input,
            revision,
            coreAuthoring.schema,
            coreApp.authoring.documentTree,
          ),
        createServices: coreCreateServices,
        fallbackServices: {},
        loadRuntimeModule: coreLoadRuntime,
      },
      null,
    );

    expect(corePreviewResult.isErr()).toBe(true);
    if (corePreviewResult.isOk()) throw new Error("expected missing-pack preview refusal");
    expect(corePreviewResult.error).toEqual({
      reason: "preview-unavailable-content",
      unavailableContent: [
        {
          kind: "block",
          capabilityId: HOST_EXTENSION_PACK_IDS.blockNodeType,
          stableId: blockId,
          path: ["content", 0, "content", 0, "content", 0],
        },
        {
          kind: "layout",
          capabilityId: HOST_EXTENSION_PACK_IDS.layoutId,
          stableId: layoutId,
          path: ["content", 0, "content", 0, "content", 1],
        },
      ],
    });
    expect(coreLoadRuntime).not.toHaveBeenCalled();
    expect(coreCreateServices).not.toHaveBeenCalled();

    // In pack-equipped hostApp (with NO hosted Agent service configured), Author Preview succeeds.
    const hostPreviewResult = await prepareAuthorPreview(
      {
        document: ScaffoldDocumentContentSchema.parse(hostContent),
        revision: 2,
        surfaceId,
      },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: hostAuthoring.capabilities,
            authoringSchema: hostAuthoring.schema,
            destination: resolveLearnerPublicationDestination(undefined, hostApp.runtime),
          }),
        buildCompilationSnapshot: (input, revision) =>
          buildCompilationSnapshot(
            input,
            revision,
            hostAuthoring.schema,
            hostApp.authoring.documentTree,
          ),
        fallbackServices: {},
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource: vi.fn() }),
      },
      null,
    );

    expect(hostPreviewResult.isOk()).toBe(true);
    if (hostPreviewResult.isErr()) throw new Error("expected host-pack preview to succeed");
    expect(hostPreviewResult.value.content.learnerContent).toEqual(hostContent);
  });

  it("maps unknown-destination preparation refusal into preview-unknown-destination", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("previewsurf1");
    const loadRuntimeModule = vi.fn();

    const result = await prepareAuthorPreview(
      { document: document(surfaceId), revision: 7, surfaceId },
      {
        prepareLearnerContent: () =>
          Result.err({ reason: "unknown-destination", destinationId: "unverified-runtime" }),
        buildCompilationSnapshot: vi.fn(),
        fallbackServices: {},
        loadRuntimeModule,
      },
      null,
    );

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected preview-unknown-destination refusal");
    expect(result.error).toEqual({
      reason: "preview-unknown-destination",
      destinationId: "unverified-runtime",
    });
    expect(loadRuntimeModule).not.toHaveBeenCalled();
  });
});

function document(surfaceId: string): ScaffoldDocumentContent {
  return ScaffoldDocumentContentSchema.parse(
    createScaffoldDocumentContent({ mode: "page", surfaceId }),
  );
}
