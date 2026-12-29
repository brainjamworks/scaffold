import { createTestCapabilities, requireFixture, knownSurfaceDefinition } from "./test-fixtures";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vite-plus/test";

import {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
} from "@/composition/application/create-scaffold-application";
import {
  HOST_EXTENSION_PACK_IDS,
  createHostBlockCapability,
  createTestHostExtensionPack,
} from "@/composition/application/fixtures/host-extension-pack-fixture";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  documentCapabilityLookupsFromCapabilities,
  type DocumentCapabilityLookups,
} from "./document-capability-lookups";
import { canonicalizeAuthoringDocument } from "./canonicalize-authoring-document";
import { establishAuthoringDocument } from "./establish-authoring-document";
import { checkLearnerProjectionReadiness } from "./learner-projection-readiness";

import {
  checkNullDestination,
  checkUnknownDestinationStatus,
  checkDestinationWithoutLookups,
  readNullDestinationCapabilities,
} from "./malformed-projection-destination.mjs";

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
      content: "(known_block | unavailable_block)+",
    },
    known_block: { attrs: { id: { default: null }, data: { default: null } } },
    unavailable_block: {
      attrs: { id: { default: null }, capabilityId: {}, original: {} },
      atom: true,
    },
    text: {},
  },
});
const capabilities = createTestCapabilities();

describe("checkLearnerProjectionReadiness", () => {
  it("returns canonical content only when every surviving root is supported", () => {
    const canonical = documentWith({
      type: "known_block",
      attrs: { id: "block0000001", data: { count: 1 } },
    });

    expect(
      checkLearnerProjectionReadiness({
        workingDocument: canonical,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "supported",
      canonicalDocument: canonical,
    });
  });

  it("uses only the consumed facts from structural destination registries", () => {
    const canonical = documentWith({
      type: "known_block",
      attrs: { id: "block0000001", data: { count: 1 } },
    });
    const getForNode = () => {
      throw new Error("Projection readiness must use the persisted layout ID.");
    };
    const surfaceRegistry = {
      variantId: "known-surface",
      get(id: string) {
        return id === this.variantId ? { modes: ["page"] } : undefined;
      },
    };
    const destinationCapabilities = documentCapabilityLookupsFromCapabilities({
      blocks: { registry: { getByNodeType: () => ({}) } },
      layouts: { registry: { getById: () => undefined, getForNode } },
      surfaces: { registry: surfaceRegistry },
    });
    expect(
      checkLearnerProjectionReadiness({
        workingDocument: canonical,
        capabilities,
        authoringSchema: schema,
        destination: { status: "known", capabilities: destinationCapabilities },
      }),
    ).toEqual({ status: "supported", canonicalDocument: canonical });
  });

  it.each([
    [
      "false block definition",
      { blocks: { getByNodeType: () => false } },
      "Registered block capability must be an object.",
    ],
    [
      "zero block definition",
      { blocks: { getByNodeType: () => 0 } },
      "Registered block capability must be an object.",
    ],
    [
      "empty block definition",
      { blocks: { getByNodeType: () => "" } },
      "Registered block capability must be an object.",
    ],
    [
      "null block definition",
      { blocks: { getByNodeType: () => null } },
      "Registered block capability must be an object.",
    ],
    [
      "string modes",
      { surfaces: { get: () => ({ modes: "page" }) } },
      "Registered surface capability has invalid modes.",
    ],
    [
      "invalid mode entry",
      { surfaces: { get: () => ({ modes: ["page", "other"] }) } },
      "Registered surface capability has invalid modes.",
    ],
    [
      "null attrSchemas",
      { blocks: { getByNodeType: () => ({ attrSchemas: null }) } },
      "Registered block capability has invalid attribute validators.",
    ],
    [
      "false block schema",
      { blocks: { getByNodeType: () => ({ attrSchemas: { data: false } }) } },
      "Registered capability has an invalid schema validator.",
    ],
    [
      "zero settings schema",
      { surfaces: { get: () => ({ settingsSchema: 0 }) } },
      "Registered capability has an invalid schema validator.",
    ],
    [
      "malformed configuration result",
      {
        surfaces: {
          get: () => ({
            configuration: { attr: "settings", schema: { safeParse: () => ({ success: "true" }) } },
          }),
        },
      },
      "Registered capability schema validator returned an invalid result.",
    ],
  ])("throws on %s returned by the destination registry", (_name, overrides, error) => {
    expect(() =>
      checkLearnerProjectionReadiness({
        workingDocument: documentWith({
          type: "known_block",
          attrs: { id: "block0000001", data: { count: 1 } },
        }),
        capabilities,
        authoringSchema: schema,
        destination: { status: "known", capabilities: { ...capabilities, ...overrides } },
      }),
    ).toThrow(error);
  });

  it("throws when a destination attribute validator returns an invalid result", () => {
    const canonical = documentWith({
      type: "known_block",
      attrs: { id: "block0000001", data: { count: 1 } },
    });
    expect(() =>
      checkLearnerProjectionReadiness({
        workingDocument: canonical,
        capabilities,
        authoringSchema: schema,
        destination: {
          status: "known",
          capabilities: {
            ...capabilities,
            blocks: {
              getByNodeType: () => ({ attrSchemas: { data: { safeParse: () => ({}) } } }),
            },
          },
        },
      }),
    ).toThrow("Registered capability schema validator returned an invalid result.");
  });

  it("withholds canonical JSON when unavailable content survives", () => {
    const established = establishAuthoringDocument({
      canonicalDocument: documentWith({ type: "plus_block", attrs: { id: "plusblock001" } }),
      capabilities,
      authoringSchema: schema,
    });
    if (established.status !== "unavailable") throw new Error("fixture did not establish");

    const readiness = checkLearnerProjectionReadiness({
      workingDocument: established.workingDocument,
      capabilities,
      authoringSchema: schema,
    });

    expect(readiness).toEqual({
      status: "unavailable-content",
      unavailableContent: established.unavailableContent,
    });
    expect(readiness).not.toHaveProperty("canonicalDocument");
  });

  it("preserves invalid working-content failures", () => {
    const malformed = documentWith({
      type: "known_block",
      attrs: { id: "block0000001", data: { count: "bad" } },
    });
    expect(
      checkLearnerProjectionReadiness({
        workingDocument: malformed,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_capability_attrs" })],
    });
  });

  it("rejects historical v5 and legacy-flagged v6 documents before destination projection", () => {
    const projectionMustNotRun: DocumentCapabilityLookups = {
      blocks: {
        getByNodeType: () => {
          throw new Error("learner projection must not run");
        },
      },
      layouts: { getById: () => undefined, getForNode: () => undefined },
      surfaces: { get: () => undefined },
    };

    for (const legacyFlag of [false, true]) {
      const legacyV6 = documentWith({
        type: "known_block",
        attrs: { id: "block0000001", data: { count: 1 } },
      });
      requireFixture(requireFixture(legacyV6.content?.[0]).attrs)["requiresScaffoldPlus"] =
        legacyFlag;
      expect(
        checkLearnerProjectionReadiness({
          workingDocument: legacyV6,
          capabilities: projectionMustNotRun,
          authoringSchema: schema,
        }),
      ).toEqual({
        status: "invalid",
        issues: [expect.objectContaining({ code: "invalid_course_document_attrs" })],
      });

      const legacyV5 = documentWith({
        type: "known_block",
        attrs: { id: "block0000001", data: { count: 1 } },
      });
      requireFixture(requireFixture(legacyV5.content?.[0]).attrs)["schemaVersion"] = 5;
      requireFixture(requireFixture(legacyV5.content?.[0]).attrs)["requiresScaffoldPlus"] =
        legacyFlag;
      expect(
        checkLearnerProjectionReadiness({
          workingDocument: legacyV5,
          capabilities: projectionMustNotRun,
          authoringSchema: schema,
        }),
      ).toMatchObject({
        status: "unsupported-core-format",
        documentVersion: 5,
        supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
      });
    }
  });

  it("preserves the unsupported Core format result from real future-version input", () => {
    const future = documentWith({
      type: "known_block",
      attrs: { id: "block0000001", data: { count: 1 } },
    });
    requireFixture(future.content?.[0]).attrs = {
      id: "course000001",
      schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1,
    };

    expect(
      checkLearnerProjectionReadiness({
        workingDocument: future,
        capabilities,
        authoringSchema: schema,
      }),
    ).toMatchObject({
      status: "unsupported-core-format",
      documentVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1,
      supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
    });
  });

  describe("destination composition readiness", () => {
    const hostApp = createScaffoldApplication({ packs: [createTestHostExtensionPack()] });
    const coreApp = createScaffoldApplication();
    const hostState = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
    );
    const coreState = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: coreApp.authoring }),
    );

    it.each([false, 0, ""])(
      "throws on a malformed destination layout lookup result (%j)",
      (definition) => {
        const { document } = createHostPackTwoFeatureDocument();

        expect(() =>
          checkLearnerProjectionReadiness({
            workingDocument: document,
            capabilities: hostState.capabilities,
            authoringSchema: hostState.schema,
            destination: {
              status: "known",
              capabilities: {
                ...hostState.capabilities,
                layouts: {
                  getById: () => definition,
                  getForNode: () => {
                    throw new Error("Projection readiness must use the persisted layout ID.");
                  },
                },
              },
            },
          }),
        ).toThrow("Registered capability must be an object.");
      },
    );

    it("allows a Core-only document authored in a pack-equipped app to publish to a Core destination", () => {
      const coreDocument = createScaffoldDocumentContent({
        mode: "slideshow",
        surfaceId: EmbeddedNodeIdSchema.parse("coreonly0001"),
        initialCourseSectionTitle: "Introduction",
      });
      const before = structuredClone(coreDocument);

      const readiness = checkLearnerProjectionReadiness({
        workingDocument: coreDocument,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
          destinationId: "core-runtime",
        },
      });

      expect(readiness).toEqual({
        status: "supported",
        canonicalDocument: coreDocument,
      });
      expect(coreDocument).toEqual(before);
    });

    it("allows a host-pack document to publish to a matching destination without hosted Agent", () => {
      const { document } = createHostPackTwoFeatureDocument();

      const readiness = checkLearnerProjectionReadiness({
        workingDocument: document,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(hostApp.runtime.capabilities),
          destinationId: "host-runtime",
        },
      });

      expect(readiness).toEqual({
        status: "supported",
        canonicalDocument: document,
      });
    });

    it("reports both unavailable features with stable IDs and exact locations without mutating input", () => {
      const { document, blockId, layoutId } = createHostPackTwoFeatureDocument();
      const before = structuredClone(document);

      const readiness = checkLearnerProjectionReadiness({
        workingDocument: document,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
          destinationId: "core-runtime",
        },
      });

      expect(readiness).toEqual({
        status: "unavailable-content",
        unavailableContent: [
          {
            kind: "block",
            capabilityId: HOST_EXTENSION_PACK_IDS.blockNodeType,
            stableId: blockId,
            path: ["content", 0, "content", 1, "content", 1, "content", 0, "content", 1],
          },
          {
            kind: "layout",
            capabilityId: HOST_EXTENSION_PACK_IDS.layoutId,
            stableId: layoutId,
            path: ["content", 0, "content", 1, "content", 1, "content", 0, "content", 2],
          },
        ],
      });
      expect(readiness).not.toHaveProperty("canonicalDocument");
      expect(document).toEqual(before);
    });

    it("reports both an unavailable Surface variant and an unavailable Block nested inside it", () => {
      const { document, slideId, nestedBlockId } = createHostSlideWithNestedHostBlockDocument();
      const before = structuredClone(document);

      const readiness = checkLearnerProjectionReadiness({
        workingDocument: document,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
          destinationId: "core-runtime",
        },
      });

      expect(readiness).toEqual({
        status: "unavailable-content",
        unavailableContent: [
          {
            kind: "surface",
            capabilityId: HOST_EXTENSION_PACK_IDS.slideVariantId,
            stableId: slideId,
            path: ["content", 0, "content", 1],
          },
          {
            kind: "block",
            capabilityId: HOST_EXTENSION_PACK_IDS.blockNodeType,
            stableId: nestedBlockId,
            path: ["content", 0, "content", 1, "content", 0, "content", 0, "content", 1],
          },
        ],
      });
      expect(document).toEqual(before);
    });

    it("reports both authoring-unavailable and destination-unavailable features in document order", () => {
      const packA = defineScaffoldExtensionPack({
        id: "pack-a",
        blocks: [
          createHostBlockCapability({
            nodeType: "pack_a_badge",
            insertId: "pack-a-badge",
            title: "Pack A Badge",
          }),
        ],
      });
      const packB = defineScaffoldExtensionPack({
        id: "pack-b",
        blocks: [
          createHostBlockCapability({
            nodeType: "pack_b_badge",
            insertId: "pack-b-badge",
            title: "Pack B Badge",
          }),
        ],
      });
      const packBApp = createScaffoldApplication({ packs: [packB] });
      const packBState = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: packBApp.authoring }),
      );
      const packABlockId = EmbeddedNodeIdSchema.parse("packablk0001");
      const packBBlockId = EmbeddedNodeIdSchema.parse("packbblk0001");
      const canonical = createTwoBlockSlideDocument(
        {
          type: "pack_a_badge",
          attrs: { id: packABlockId, data: { label: "From A" } },
        },
        {
          type: "pack_b_badge",
          attrs: { id: packBBlockId, data: { label: "From B" } },
        },
      );

      // Opened in packBApp: pack_a_badge becomes unavailable_block, pack_b_badge stays live.
      const established = establishAuthoringDocument({
        canonicalDocument: canonical,
        capabilities: packBState.capabilities,
        authoringSchema: packBState.schema,
      });
      expect(established.status).toBe("unavailable");
      if (established.status !== "unavailable")
        throw new Error("expected partial pack availability");

      // Publishing from packBApp to coreApp reports BOTH pack_a_badge and pack_b_badge.
      const readiness = checkLearnerProjectionReadiness({
        workingDocument: established.workingDocument,
        capabilities: packBState.capabilities,
        authoringSchema: packBState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
        },
      });

      expect(readiness).toEqual({
        status: "unavailable-content",
        unavailableContent: [
          {
            kind: "block",
            capabilityId: "pack_a_badge",
            stableId: packABlockId,
            path: ["content", 0, "content", 1, "content", 1, "content", 0, "content", 1],
          },
          {
            kind: "block",
            capabilityId: "pack_b_badge",
            stableId: packBBlockId,
            path: ["content", 0, "content", 1, "content", 1, "content", 0, "content", 2],
          },
        ],
      });
      expect(packA.id).toBe("pack-a");
    });

    it("distinguishes unknown destination from unsupported variant", () => {
      const coreDocument = createScaffoldDocumentContent({
        mode: "page",
        surfaceId: EmbeddedNodeIdSchema.parse("unknowndst01"),
      });

      const unknownNamed = checkLearnerProjectionReadiness({
        workingDocument: coreDocument,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: { status: "unknown", destinationId: "external-lms" },
      });
      expect(unknownNamed).toEqual({
        status: "unknown-destination",
        destinationId: "external-lms",
      });

      const unknownUnnamed = checkLearnerProjectionReadiness({
        workingDocument: coreDocument,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: { status: "unknown" },
      });
      expect(unknownUnnamed).toEqual({
        status: "unknown-destination",
        destinationId: null,
      });

      const { document, slideId } = createHostSlideWithNestedHostBlockDocument();
      const unsupportedVariant = checkLearnerProjectionReadiness({
        workingDocument: document,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
        },
      });
      expect(unsupportedVariant.status).toBe("unavailable-content");
      if (unsupportedVariant.status !== "unavailable-content") return;
      expect(unsupportedVariant.unavailableContent[0]).toMatchObject({
        kind: "surface",
        capabilityId: HOST_EXTENSION_PACK_IDS.slideVariantId,
        stableId: slideId,
      });
    });

    it("reports a surface variant whose destination modes do not support the document mode", () => {
      const canonical = documentWith({
        type: "known_block",
        attrs: { id: "block0000001", data: { count: 1 } },
      });
      const destinationCapabilities: DocumentCapabilityLookups = {
        blocks: capabilities.blocks,
        layouts: capabilities.layouts,
        surfaces: {
          get: (id) => (id === "known-surface" ? knownSurfaceDefinition("slideshow") : undefined),
        },
      };

      expect(
        checkLearnerProjectionReadiness({
          workingDocument: canonical,
          capabilities,
          authoringSchema: schema,
          destination: { status: "known", capabilities: destinationCapabilities },
        }),
      ).toEqual({
        status: "unavailable-content",
        unavailableContent: [
          {
            kind: "surface",
            capabilityId: "known-surface",
            stableId: "surface00001",
            path: ["content", 0, "content", 0],
          },
        ],
      });
    });

    it("preserves missing-pack round-trip fidelity and blocks unsafe projection until restored", () => {
      const { document, blockId, layoutId } = createHostPackTwoFeatureDocument();

      const establishedInCore = establishAuthoringDocument({
        canonicalDocument: document,
        capabilities: coreState.capabilities,
        authoringSchema: coreState.schema,
      });
      expect(establishedInCore.status).toBe("unavailable");
      if (establishedInCore.status !== "unavailable")
        throw new Error("expected unavailable in core");

      const coreSaved = canonicalizeAuthoringDocument({
        workingDocument: establishedInCore.workingDocument,
        capabilities: coreState.capabilities,
        authoringSchema: coreState.schema,
      });
      expect(coreSaved.status).toBe("ready");
      if (coreSaved.status !== "ready") throw new Error("expected lossless canonical save");
      expect(coreSaved.canonicalDocument).toEqual(document);

      const coreReadiness = checkLearnerProjectionReadiness({
        workingDocument: establishedInCore.workingDocument,
        capabilities: coreState.capabilities,
        authoringSchema: coreState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(coreApp.runtime.capabilities),
        },
      });
      expect(coreReadiness).toEqual({
        status: "unavailable-content",
        unavailableContent: [
          expect.objectContaining({
            kind: "block",
            capabilityId: HOST_EXTENSION_PACK_IDS.blockNodeType,
            stableId: blockId,
          }),
          expect.objectContaining({
            kind: "layout",
            capabilityId: HOST_EXTENSION_PACK_IDS.layoutId,
            stableId: layoutId,
          }),
        ],
      });

      const restoredReadiness = checkLearnerProjectionReadiness({
        workingDocument: coreSaved.canonicalDocument,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          capabilities: documentCapabilityLookupsFromCapabilities(hostApp.runtime.capabilities),
        },
      });
      expect(restoredReadiness).toEqual({
        status: "supported",
        canonicalDocument: document,
      });
    });

    it("throws on destination invariant defects instead of converting them to typed refusals", () => {
      const canonical = documentWith({
        type: "known_block",
        attrs: { id: "block0000001", data: { count: 1 } },
      });

      expect(() =>
        checkNullDestination({ workingDocument: canonical, capabilities, authoringSchema: schema }),
      ).toThrow("Learner projection destination must be an object when supplied.");

      expect(() =>
        checkUnknownDestinationStatus({
          workingDocument: canonical,
          capabilities,
          authoringSchema: schema,
        }),
      ).toThrow('Learner projection destination has unsupported status "bogus".');

      expect(() =>
        checkLearnerProjectionReadiness({
          workingDocument: canonical,
          capabilities,
          authoringSchema: schema,
          destination: { status: "unknown", destinationId: "   " },
        }),
      ).toThrow("Learner projection destinationId must be a non-empty string when supplied.");

      expect(() =>
        checkDestinationWithoutLookups({
          workingDocument: canonical,
          capabilities,
          authoringSchema: schema,
        }),
      ).toThrow(
        "Known learner projection destination must provide block, layout, and surface capability lookups.",
      );

      expect(readNullDestinationCapabilities).toThrow(
        "Destination composition must provide resolved block, layout, and surface registries.",
      );
    });
  });
});

function createHostPackTwoFeatureDocument(): {
  readonly document: JSONContent;
  readonly blockId: string;
  readonly layoutId: string;
} {
  const blockId = EmbeddedNodeIdSchema.parse("readblck0001");
  const layoutId = EmbeddedNodeIdSchema.parse("readlyot0001");
  const document = createTwoBlockSlideDocument(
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
            id: EmbeddedNodeIdSchema.parse("readlsec0001"),
            role: "host-panel",
            label: "Panel 1",
            options: {},
          },
          content: [
            {
              type: "layer",
              attrs: { id: EmbeddedNodeIdSchema.parse("readlayr0002") },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: EmbeddedNodeIdSchema.parse("readpara0002") },
                  content: [{ type: "text", text: HOST_EXTENSION_PACK_IDS.layoutDefaultText }],
                },
              ],
            },
          ],
        },
      ],
    },
  );
  return { document, blockId, layoutId };
}

function createTwoBlockSlideDocument(firstNode: JSONContent, secondNode: JSONContent): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          id: EmbeddedNodeIdSchema.parse("readcrse0001"),
          schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
          mode: "slideshow",
          surfaceSize: "16x9",
          overflowMode: "clip",
          theme: createDefaultPersistedCourseTheme(),
        },
        content: [
          {
            type: "courseSection",
            attrs: { id: EmbeddedNodeIdSchema.parse("readsect0001"), title: "Section 1" },
          },
          {
            type: "surface",
            attrs: {
              id: EmbeddedNodeIdSchema.parse("readslid0001"),
              variant: "slide-content",
              settings: {
                header: { enabled: false },
                footer: { enabled: false },
                slideTitle: { enabled: true },
              },
            },
            content: [
              {
                type: "slide_title",
                attrs: { id: EmbeddedNodeIdSchema.parse("readtitl0001") },
                content: [{ type: "text", text: "Slide title" }],
              },
              {
                type: "region",
                attrs: { id: EmbeddedNodeIdSchema.parse("readregn0001"), role: "main" },
                content: [
                  {
                    type: "layer",
                    attrs: { id: EmbeddedNodeIdSchema.parse("readlayr0001") },
                    content: [
                      {
                        type: "paragraph",
                        attrs: { id: EmbeddedNodeIdSchema.parse("readpara0001") },
                        content: [{ type: "text", text: "Core intro" }],
                      },
                      firstNode,
                      secondNode,
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function createHostSlideWithNestedHostBlockDocument(): {
  readonly document: JSONContent;
  readonly slideId: string;
  readonly nestedBlockId: string;
} {
  const slideId = EmbeddedNodeIdSchema.parse("nestslid0001");
  const nestedBlockId = EmbeddedNodeIdSchema.parse("nestblck0001");
  const document: JSONContent = {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          id: EmbeddedNodeIdSchema.parse("nestcrse0001"),
          schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
          mode: "slideshow",
          surfaceSize: "16x9",
          overflowMode: "clip",
          theme: createDefaultPersistedCourseTheme(),
        },
        content: [
          {
            type: "courseSection",
            attrs: { id: EmbeddedNodeIdSchema.parse("nestsect0001"), title: "Section 1" },
          },
          {
            type: "surface",
            attrs: {
              id: slideId,
              variant: HOST_EXTENSION_PACK_IDS.slideVariantId,
              settings: { tone: "calm" },
            },
            content: [
              {
                type: "region",
                attrs: { id: EmbeddedNodeIdSchema.parse("nestregn0001"), role: "main" },
                content: [
                  {
                    type: "layer",
                    attrs: { id: EmbeddedNodeIdSchema.parse("nestlayr0001") },
                    content: [
                      {
                        type: "paragraph",
                        attrs: { id: EmbeddedNodeIdSchema.parse("nestpara0001") },
                        content: [{ type: "text", text: HOST_EXTENSION_PACK_IDS.slideDefaultText }],
                      },
                      {
                        type: HOST_EXTENSION_PACK_IDS.blockNodeType,
                        attrs: {
                          id: nestedBlockId,
                          data: { label: HOST_EXTENSION_PACK_IDS.blockDefaultLabel },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  return { document, slideId, nestedBlockId };
}

function documentWith(block: JSONContent): JSONContent {
  return {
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
  };
}
