import { resolveMalformedPublicationDestination } from "./malformed-publication-cases.mjs";
import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import { mcqResponseCodec } from "@/editor/assessment/mcq/assessment";
import type { BlockDefinition } from "@/editor/blocks/block-definition";
import { findCourseDocument } from "@/document/model/validation/course-document-json";
import { Schema } from "@tiptap/pm/model";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  HOST_EXTENSION_PACK_IDS,
  createTestHostExtensionPack,
} from "@/composition/application/fixtures/host-extension-pack-fixture";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  documentCapabilityLookupsFromCapabilities,
  establishAuthoringDocument,
  type DocumentCapabilityLookups,
} from "@/document/model/establishment";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { ARTIFACT_SAVE_PAYLOAD_LIMITS } from "./artifact-save-bundle";
import {
  prepareLearnerContent,
  resolveLearnerPublicationDestination,
  type LearnerContentPreparationError,
  type LearnerPreparationContext,
} from "./prepare-learner-content";

const schema = new Schema({
  nodes: {
    doc: { content: "courseDocument" },
    courseDocument: {
      attrs: {
        id: { default: null },
        schemaVersion: { default: SCAFFOLD_DOCUMENT_FORMAT_VERSION },
        mode: { default: "page" },
        surfaceSize: { default: "fluid" },
        overflowMode: { default: "grow" },
        theme: { default: null },
      },
      content: "surface+",
    },
    surface: {
      attrs: { id: { default: null }, variant: { default: null }, settings: { default: {} } },
      content: "(known_block | assessment_block | quiz | paragraph | unavailable_block)+",
    },
    known_block: { attrs: { id: { default: null }, data: { default: null } } },
    assessment_block: { attrs: { id: { default: null } } },
    quiz: { attrs: { id: { default: null }, settings: { default: {} } }, content: "known_block+" },
    paragraph: { attrs: { id: { default: null } }, content: "text*" },
    unavailable_block: {
      attrs: { id: { default: null }, capabilityId: {}, original: {} },
      atom: true,
    },
    text: {},
  },
});

const assessmentDefinition: BlockDefinition = {
  nodeType: "assessment_block",
  title: "Assessment",
  capabilities: {
    assessment: {
      interactionKind: "single-select",
      response: mcqResponseCodec,
      experience: {
        submit: true,
        attempts: true,
        hints: false,
        showAnswer: false,
        summaryFeedback: false,
        perItemFeedback: false,
      },
      projection: {
        projectInteraction: () => ({ kind: "single-select", options: [] }),
        projectAssessment: () => ({
          kind: "single-select",
          correctOptionId: null,
          feedbackByOptionId: {},
        }),
        projectLearnerNode: (node) => node,
      },
    },
  },
};

const capabilities: DocumentCapabilityLookups = {
  blocks: {
    getByNodeType: (type) => {
      if (type === "known_block") {
        return {
          nodeType: type,
          title: "Known",
          attrSchemas: { data: z.object({ count: z.number() }) },
        };
      }
      if (type === "quiz") return { nodeType: type, title: "Quiz" };
      return type === "assessment_block" ? assessmentDefinition : undefined;
    },
  },
  layouts: { getById: () => undefined, getForNode: () => undefined },
  surfaces: {
    get: (id) =>
      id === "known-surface"
        ? {
            id,
            nodeType: "surface",
            modes: ["page"],
            title: "Known surface",
            description: "Surface for learner preparation fixtures",
            settingsSchema: z.object({}),
            createSurface: ({ surfaceId }) => ({
              type: "surface",
              attrs: { id: surfaceId, variant: id },
            }),
          }
        : undefined,
  },
};

const context: LearnerPreparationContext = {
  capabilities,
  authoringSchema: schema,
};

afterEach(() => vi.unstubAllGlobals());

describe("prepareLearnerContent", () => {
  it("returns the checked canonical document and portable learner payload without mutating input", () => {
    const document = documentWith({
      type: "known_block",
      attrs: { id: "knownblock01", data: { count: 1 } },
    });
    const before = structuredClone(document);

    const result = prepareLearnerContent(document, context);

    expect(result.isOk()).toBe(true);
    if (result.isErr()) throw new Error("expected learner preparation to succeed");
    expect(result.value.canonicalDocument).toEqual(document);
    expect(result.value.learnerContent).toEqual(document);
    expect(result.value.assessmentTargets).toEqual([]);
    expect(result.value.assessmentGroups).toEqual([]);
    expect(document).toEqual(before);
  });

  it("retains invalid issue codes, messages, and paths", () => {
    const result = prepareLearnerContent(
      documentWith({
        type: "known_block",
        attrs: { id: "knownblock01", data: { count: "bad" } },
      }),
      context,
    );

    expectFailure(result, "invalid");
    if (result.isOk() || result.error.reason !== "invalid") return;
    expect(result.error.issues[0]).toEqual(
      expect.objectContaining({
        code: "invalid_capability_attrs",
        message: expect.any(String),
        path: expect.any(Array),
      }),
    );
  });

  it("retains legacy-format, legacy-flag, future-format, and unavailable capability facts", () => {
    for (const legacyFlag of [false, true]) {
      const legacyFlagged = documentWith(knownBlock());
      courseAttrs(legacyFlagged).requiresScaffoldPlus = legacyFlag;
      expectFailure(prepareLearnerContent(legacyFlagged, context), "invalid");

      const legacyV5 = documentWith(knownBlock());
      courseAttrs(legacyV5).schemaVersion = 5;
      courseAttrs(legacyV5).requiresScaffoldPlus = legacyFlag;
      expectFailure(prepareLearnerContent(legacyV5, context), "unsupported-core-format");
    }

    const future = documentWith(knownBlock());
    courseAttrs(future).schemaVersion = SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1;
    const futureResult = prepareLearnerContent(future, context);
    expectFailure(futureResult, "unsupported-core-format");
    if (futureResult.isErr() && futureResult.error.reason === "unsupported-core-format") {
      expect(futureResult.error).toEqual({
        reason: "unsupported-core-format",
        documentVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1,
        supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
        message: expect.any(String),
      });
    }

    const established = establishAuthoringDocument({
      canonicalDocument: documentWith({
        type: "missing_block",
        attrs: { id: "missingblk01" },
      }),
      capabilities,
      authoringSchema: schema,
    });
    if (established.status !== "unavailable") {
      throw new Error("expected unavailable preparation fixture");
    }
    const unavailable = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(established.workingDocument),
      context,
    );
    expectFailure(unavailable, "unavailable-content");
    if (unavailable.isErr() && unavailable.error.reason === "unavailable-content") {
      expect(unavailable.error.unavailableContent).toEqual([
        {
          kind: "block",
          capabilityId: "missing_block",
          stableId: "missingblk01",
          path: expect.any(Array),
        },
      ]);
    }
  });

  it("retains the complete projection warning array", () => {
    const result = prepareLearnerContent(
      documentWith({
        type: "quiz",
        attrs: { id: "quiz00000001", settings: {} },
        content: [knownBlock()],
      }),
      context,
    );

    expectFailure(result, "projection-warning");
    if (result.isOk() || result.error.reason !== "projection-warning") return;
    expect(result.error.warnings).toEqual([
      {
        code: "invalid-assessment-group",
        blockType: "quiz",
        blockId: "quiz00000001",
        surfaceId: "surface00001",
        message: expect.any(String),
      },
    ]);
  });

  it("returns the oversized payload part, measured bytes, and current limit", () => {
    const result = prepareLearnerContent(
      documentWith({
        type: "paragraph",
        attrs: { id: "paragraph001" },
        content: [
          { type: "text", text: "x".repeat(ARTIFACT_SAVE_PAYLOAD_LIMITS.learnerContentBytes) },
        ],
      }),
      context,
    );

    expectFailure(result, "payload-too-large");
    if (result.isOk() || result.error.reason !== "payload-too-large") return;
    expect(result.error.part).toBe("learner-content");
    expect(result.error.measuredBytes).toBeGreaterThan(result.error.limitBytes);
    expect(result.error.limitBytes).toBe(ARTIFACT_SAVE_PAYLOAD_LIMITS.learnerContentBytes);
  });

  it("does not read host/editor capabilities and leaves unexpected defects observable", () => {
    const guardedContext = Object.defineProperties(
      { ...context },
      {
        editor: {
          get: () => {
            throw new Error("editor side effect");
          },
        },
        publish: {
          get: () => {
            throw new Error("host write");
          },
        },
        save: {
          get: () => {
            throw new Error("host write");
          },
        },
      },
    ) as LearnerPreparationContext;
    const document = documentWith(knownBlock());
    expect(prepareLearnerContent(document, guardedContext).isOk()).toBe(true);

    const defect = new Error("TextEncoder invariant failed");
    vi.stubGlobal(
      "TextEncoder",
      class {
        constructor() {
          throw defect;
        }
      },
    );
    expect(() => prepareLearnerContent(document, context)).toThrow(defect);
  });

  it("compares reachable requirements against destination composition and distinguishes unknown destinations", () => {
    const hostApp = createScaffoldApplication({ packs: [createTestHostExtensionPack()] });
    const coreApp = createScaffoldApplication();
    const hostState = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
    );
    const blockId = EmbeddedNodeIdSchema.parse("prepblck0001");
    const layoutId = EmbeddedNodeIdSchema.parse("preplyot0001");
    const hostContent = createScaffoldDocumentContent({
      mode: "page",
      surfaceId: EmbeddedNodeIdSchema.parse("prepsurf0001"),
    });
    requirePresent(hostContent.content?.[0]?.content?.[0]).content = [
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
              id: EmbeddedNodeIdSchema.parse("prepsect0001"),
              role: "host-panel",
              label: "Panel 1",
              options: {},
            },
            content: [
              {
                type: "layer",
                attrs: { id: EmbeddedNodeIdSchema.parse("preplayr0001") },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: EmbeddedNodeIdSchema.parse("preppara0001") },
                    content: [{ type: "text", text: HOST_EXTENSION_PACK_IDS.layoutDefaultText }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
    const parsedHostDoc = ScaffoldDocumentContentSchema.parse(hostContent);
    const before = structuredClone(parsedHostDoc);

    const unsupported = prepareLearnerContent(parsedHostDoc, {
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
      destination: {
        status: "known",
        capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
      },
    });
    expectFailure(unsupported, "unavailable-content");
    if (unsupported.isErr() && unsupported.error.reason === "unavailable-content") {
      expect(unsupported.error.unavailableContent).toEqual([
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
      ]);
    }
    expect(parsedHostDoc).toEqual(before);

    const unknown = prepareLearnerContent(parsedHostDoc, {
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
      destination: { status: "unknown", destinationId: "remote-lms" },
    });
    expectFailure(unknown, "unknown-destination");
    if (unknown.isErr() && unknown.error.reason === "unknown-destination") {
      expect(unknown.error).toEqual({
        reason: "unknown-destination",
        destinationId: "remote-lms",
      });
    }

    const supported = prepareLearnerContent(parsedHostDoc, {
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
      destination: resolveLearnerPublicationDestination(undefined, hostApp.runtime),
    });
    expect(supported.isOk()).toBe(true);
  });

  it("throws on malformed publication destinations in resolveLearnerPublicationDestination", () => {
    const coreApp = createScaffoldApplication();
    expect(() => resolveMalformedPublicationDestination(null, coreApp.runtime)).toThrow(
      "Learner publication destination must be an object when provided.",
    );
    expect(() =>
      resolveLearnerPublicationDestination(
        { status: "unknown", destinationId: " " },
        coreApp.runtime,
      ),
    ).toThrow("Learner publication destinationId must be a non-empty string when provided.");
    expect(() =>
      resolveMalformedPublicationDestination(
        { status: "known", composition: null },
        coreApp.runtime,
      ),
    ).toThrow("Known learner publication destination must provide its composition.");
  });
});

function knownBlock() {
  return { type: "known_block", attrs: { id: "knownblock01", data: { count: 1 } } };
}

function documentWith(block: Record<string, unknown>) {
  return ScaffoldDocumentContentSchema.parse({
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          id: "course000001",
          schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
          mode: "page",
          surfaceSize: "fluid",
          overflowMode: "grow",
          theme: createDefaultPersistedCourseTheme(),
        },
        content: [
          {
            type: "surface",
            attrs: { id: "surface00001", variant: "known-surface", settings: {} },
            content: [block],
          },
        ],
      },
    ],
  });
}

function courseAttrs(document: ReturnType<typeof documentWith>): Record<string, unknown> {
  return requirePresent(findCourseDocument(document)?.node.attrs);
}

function expectFailure(
  result: ReturnType<typeof prepareLearnerContent>,
  reason: LearnerContentPreparationError["reason"],
): void {
  expect(result.isErr()).toBe(true);
  if (result.isOk()) throw new Error(`expected ${reason} preparation failure`);
  expect(result.error.reason).toBe(reason);
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
