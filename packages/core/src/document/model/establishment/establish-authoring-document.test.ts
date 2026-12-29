import type { JSONContent } from "@tiptap/core";
import { createTestCapabilities, requireFixture } from "./test-fixtures";
import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vite-plus/test";

import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import type { DocumentCapabilityLookups } from "./document-capability-lookups";
import { establishAuthoringDocument } from "./establish-authoring-document";

const schema = createSchema();
const capabilities = createTestCapabilities();

describe("establishAuthoringDocument", () => {
  it.each([
    ["block", plusBlock(), "unavailable_block"],
    ["layout", plusLayout(), "unavailable_layout"],
    ["surface", plusSurface(), "unavailable_surface"],
  ] as const)(
    "projects one unavailable %s root with an owned opaque original",
    (kind, root, type) => {
      const canonical = documentWith(root);
      const result = establishAuthoringDocument({
        canonicalDocument: canonical,
        capabilities,
        authoringSchema: schema,
      });

      expect(result.status).toBe("unavailable");
      if (result.status !== "unavailable") return;
      expect(result.unavailableContent).toEqual([
        expect.objectContaining({
          kind,
          capabilityId: capabilityId(root),
          stableId: requireFixture(root.attrs).id,
        }),
      ]);
      const wrapper = requireFixture(findNode(result.workingDocument, type));
      expect(wrapper.attrs?.["original"]).toEqual(root);
      expect(wrapper.attrs?.["original"]).not.toBe(root);

      requireFixture(root.attrs).private = "mutated after establishment";
      expect(wrapper.attrs?.["original"]).not.toEqual(root);
    },
  );

  it("keeps descendants of an unavailable root opaque", () => {
    const root = plusSurface();
    root.content = [{ type: "malformed_private", attrs: { id: "bad" } }];

    const result = establishAuthoringDocument({
      canonicalDocument: documentWith(root),
      capabilities,
      authoringSchema: schema,
    });

    expect(result.status).toBe("unavailable");
  });

  it("accepts supported content and rejects malformed known capability attrs", () => {
    expect(
      establishAuthoringDocument({
        canonicalDocument: documentWith(knownBlock()),
        capabilities,
        authoringSchema: schema,
      }).status,
    ).toBe("supported");

    const malformed = knownBlock();
    requireFixture(malformed.attrs).data = { count: "wrong" };
    expect(
      establishAuthoringDocument({
        canonicalDocument: documentWith(malformed),
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_capability_attrs" })],
    });
  });

  it("rejects historical v5 and legacy-flagged v6 documents before capability projection", () => {
    const projectionMustNotRun: DocumentCapabilityLookups = {
      blocks: {
        getByNodeType: () => {
          throw new Error("capability projection must not run");
        },
      },
      layouts: {
        getById: () => {
          throw new Error("capability projection must not run");
        },
        getForNode: () => {
          throw new Error("capability projection must not run");
        },
      },
      surfaces: {
        get: () => {
          throw new Error("capability projection must not run");
        },
      },
    };

    for (const legacyFlag of [false, true]) {
      const legacyV5 = documentWith(knownBlock());
      requireFixture(requireFixture(requireFixture(legacyV5.content)[0]).attrs).schemaVersion = 5;
      requireFixture(
        requireFixture(requireFixture(legacyV5.content)[0]).attrs,
      ).requiresScaffoldPlus = legacyFlag;
      expect(
        establishAuthoringDocument({
          canonicalDocument: legacyV5,
          capabilities: projectionMustNotRun,
          authoringSchema: schema,
        }),
      ).toMatchObject({
        status: "unsupported-core-format",
        documentVersion: 5,
        supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
      });

      const legacyV6 = documentWith(knownBlock());
      requireFixture(
        requireFixture(requireFixture(legacyV6.content)[0]).attrs,
      ).requiresScaffoldPlus = legacyFlag;
      expect(
        establishAuthoringDocument({
          canonicalDocument: legacyV6,
          capabilities: projectionMustNotRun,
          authoringSchema: schema,
        }),
      ).toEqual({
        status: "invalid",
        issues: [expect.objectContaining({ code: "invalid_course_document_attrs" })],
      });
    }
  });

  it("preserves future-format and malformed-current results", () => {
    const future = documentWith(knownBlock());
    requireFixture(requireFixture(requireFixture(future.content)[0]).attrs).schemaVersion =
      SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1;
    const malformed = documentWith(knownBlock());
    requireFixture(requireFixture(requireFixture(malformed.content)[0]).attrs).mode = "unsupported";

    expect(
      establishAuthoringDocument({
        canonicalDocument: future,
        capabilities,
        authoringSchema: schema,
      }),
    ).toMatchObject({ status: "unsupported-core-format" });
    expect(
      establishAuthoringDocument({
        canonicalDocument: malformed,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_course_document_attrs" })],
    });
  });

  it("rejects malformed unknown roots and canonical compatibility nodes", () => {
    const malformed = plusBlock();
    requireFixture(malformed.attrs).id = "short";
    expect(
      establishAuthoringDocument({
        canonicalDocument: documentWith(malformed),
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_embedded_node_id" })],
    });

    expect(
      establishAuthoringDocument({
        canonicalDocument: documentWith({
          type: "unavailable_block",
          attrs: { id: "wrapper00001", capabilityId: "plus_block", original: plusBlock() },
        }),
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "canonical_compatibility_node" })],
    });
  });

  it("rejects duplicate understood root IDs while ignoring opaque descendant IDs", () => {
    const duplicate = documentWith(knownBlock());
    requireFixture(
      requireFixture(
        requireFixture(requireFixture(requireFixture(duplicate.content)[0]).content)[0],
      ).content,
    ).push(knownBlock());

    expect(
      establishAuthoringDocument({
        canonicalDocument: duplicate,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "duplicate_embedded_node_id" }),
      ]),
    });
  });

  it("uses the exact schema to reject a kind in an illegal position", () => {
    const nestedSurface = knownSurface();
    nestedSurface.content = [plusSurface()];

    expect(
      establishAuthoringDocument({
        canonicalDocument: documentWithRootSurface(nestedSurface),
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_authoring_schema" })],
    });
  });

  it("rejects invalid Course attributes and Course Structure before mounting", () => {
    const invalidAttrs = documentWith(knownBlock());
    delete invalidAttrs.content?.[0]?.attrs?.theme;
    expect(
      establishAuthoringDocument({
        canonicalDocument: invalidAttrs,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_course_document_attrs" })],
    });

    const invalidStructure = documentWith(knownBlock());
    requireFixture(requireFixture(requireFixture(invalidStructure.content)[0]).content).push(
      knownSurface(),
    );
    expect(
      establishAuthoringDocument({
        canonicalDocument: invalidStructure,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_course_structure" })],
    });
  });
});

function createSchema(): Schema {
  const id = { default: null };
  return new Schema({
    nodes: {
      doc: { content: "courseDocument" },
      courseDocument: {
        attrs: {
          id,
          schemaVersion: { default: SCAFFOLD_DOCUMENT_FORMAT_VERSION },
          mode: { default: "page" },
          surfaceSize: { default: "fluid" },
          overflowMode: { default: "grow" },
          theme: { default: null },
        },
        content: "(surface | unavailable_surface)+",
      },
      surface: {
        attrs: { id, variant: { default: null }, settings: { default: {} } },
        content: "(known_block | unavailable_block | layout | unavailable_layout)+",
      },
      layout: {
        attrs: { id, variant: { default: null }, options: { default: {} } },
        content: "(known_block | unavailable_block)+",
      },
      known_block: { attrs: { id, data: { default: null } }, group: "block" },
      unavailable_block: {
        attrs: { id, capabilityId: {}, original: {} },
        group: "block",
        atom: true,
      },
      unavailable_layout: { attrs: { id, capabilityId: {}, original: {} }, atom: true },
      unavailable_surface: { attrs: { id, capabilityId: {}, original: {} }, atom: true },
      text: {},
    },
  });
}

function documentWith(root: TestNode): TestNode {
  return root.type === "surface"
    ? documentWithRootSurface(root)
    : documentWithRootSurface({ ...knownSurface(), content: [root] });
}

function documentWithRootSurface(surface: TestNode): TestNode {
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
        content: [surface],
      },
    ],
  };
}

function knownSurface(): TestNode {
  return {
    type: "surface",
    attrs: { id: "surface00001", variant: "known-surface", settings: {} },
    content: [knownBlock()],
  };
}

function knownBlock(): TestNode {
  return { type: "known_block", attrs: { id: "block0000001", data: { count: 1 } } };
}

function plusBlock(): TestNode {
  return { type: "plus_block", attrs: { id: "plusblock001", private: "secret" } };
}

function plusLayout(): TestNode {
  return {
    type: "layout",
    attrs: { id: "pluslayout01", variant: "plus-layout" },
    content: [plusBlock()],
  };
}

function plusSurface(): TestNode {
  return {
    type: "surface",
    attrs: { id: "plussurface1", variant: "plus-surface" },
    content: [plusBlock()],
  };
}

function capabilityId(node: TestNode): string {
  return node.type === "layout" || node.type === "surface"
    ? String(requireFixture(node.attrs).variant)
    : node.type;
}

function findNode(root: JSONContent, type: string): JSONContent | undefined {
  const stack = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type === type) return node;
    if (node.content) stack.push(...node.content);
  }
  return undefined;
}

interface TestNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TestNode[];
}
