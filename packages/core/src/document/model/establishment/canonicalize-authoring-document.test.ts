import type { JSONContent } from "@tiptap/core";
import { createTestCapabilities, requireFixture } from "./test-fixtures";
import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vite-plus/test";

import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { canonicalizeAuthoringDocument } from "./canonicalize-authoring-document";
import { establishAuthoringDocument } from "./establish-authoring-document";

const schema = testSchema();
const capabilities = createTestCapabilities();

describe("canonicalizeAuthoringDocument", () => {
  it.each([plusBlock(), plusLayout(), plusSurface()])(
    "round-trips an untouched unavailable $type root structurally",
    (unavailableRoot) => {
      const canonical = documentWith(unavailableRoot);
      const established = establishAuthoringDocument({
        canonicalDocument: canonical,
        capabilities,
        authoringSchema: schema,
      });
      expect(established.status).toBe("unavailable");
      if (established.status !== "unavailable") return;

      const result = canonicalizeAuthoringDocument({
        workingDocument: established.workingDocument,
        capabilities,
        authoringSchema: schema,
      });

      expect(result).toEqual({
        status: "ready",
        canonicalDocument: canonical,
        unavailableContent: established.unavailableContent,
      });
      if (result.status === "ready") expect(result.canonicalDocument).not.toBe(canonical);
    },
  );

  it("preserves moves and treats deletion as deletion without resurrection", () => {
    const canonical = documentWithTwoBlocks(plusBlock(), knownBlock("block0000002"));
    const established = establishAuthoringDocument({
      canonicalDocument: canonical,
      capabilities,
      authoringSchema: schema,
    });
    if (established.status !== "unavailable") throw new Error("fixture did not establish");
    const surface = activitySurface(established.workingDocument);
    requireFixture(surface.content).reverse();

    const moved = canonicalizeAuthoringDocument({
      workingDocument: established.workingDocument,
      capabilities,
      authoringSchema: schema,
    });
    expect(moved.status).toBe("ready");
    if (moved.status !== "ready") throw new Error("Moved content did not canonicalize.");
    expect(
      requireFixture(activitySurface(moved.canonicalDocument).content).map((node) => node.type),
    ).toEqual(["known_block", "plus_block"]);

    surface.content = requireFixture(surface.content).filter(
      (node) => node.type !== "unavailable_block",
    );
    const deleted = canonicalizeAuthoringDocument({
      workingDocument: established.workingDocument,
      capabilities,
      authoringSchema: schema,
    });
    expect(deleted.status).toBe("ready");
    if (deleted.status !== "ready") throw new Error("Edited content did not canonicalize.");
    expect(
      requireFixture(activitySurface(deleted.canonicalDocument).content).map((node) => node.type),
    ).toEqual(["known_block"]);
    expect(deleted.unavailableContent).toEqual([]);
  });

  it("rejects wrapper metadata that disagrees with the owned original", () => {
    const established = establishAuthoringDocument({
      canonicalDocument: documentWith(plusBlock()),
      capabilities,
      authoringSchema: schema,
    });
    if (established.status !== "unavailable") throw new Error("fixture did not establish");
    const wrapper = requireFixture(activitySurface(established.workingDocument).content?.[0]);
    requireFixture(wrapper.attrs)["capabilityId"] = "different_plus_block";

    expect(
      canonicalizeAuthoringDocument({
        workingDocument: established.workingDocument,
        capabilities,
        authoringSchema: schema,
      }),
    ).toEqual({
      status: "invalid",
      issues: [expect.objectContaining({ code: "invalid_compatibility_item" })],
    });
  });

  it("rejects removed legacy flags and historical v5 working documents", () => {
    for (const legacyFlag of [false, true]) {
      const legacyFlagged = documentWith(knownBlock());
      requireFixture(requireFixture(requireFixture(legacyFlagged.content)[0]).attrs)[
        "requiresScaffoldPlus"
      ] = legacyFlag;
      expect(
        canonicalizeAuthoringDocument({
          workingDocument: legacyFlagged,
          capabilities,
          authoringSchema: schema,
        }),
      ).toEqual({
        status: "invalid",
        issues: [expect.objectContaining({ code: "invalid_course_document_attrs" })],
      });

      const historicalV5 = documentWith(knownBlock());
      requireFixture(requireFixture(requireFixture(historicalV5.content)[0]).attrs)[
        "schemaVersion"
      ] = 5;
      requireFixture(requireFixture(requireFixture(historicalV5.content)[0]).attrs)[
        "requiresScaffoldPlus"
      ] = legacyFlag;
      expect(
        canonicalizeAuthoringDocument({
          workingDocument: historicalV5,
          capabilities,
          authoringSchema: schema,
        }),
      ).toMatchObject({
        status: "unsupported-core-format",
        documentVersion: 5,
        supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
      });
    }
  });

  it("omits ProseMirror null sentinels for absent orchestration values", () => {
    const working = documentWith(knownBlock());
    const workingAttrs = requireFixture(requireFixture(requireFixture(working.content)[0]).attrs);
    workingAttrs["branching"] = null;
    workingAttrs["learnerInteractions"] = null;
    workingAttrs["presentation"] = null;

    const result = canonicalizeAuthoringDocument({
      workingDocument: working,
      capabilities,
      authoringSchema: schema,
    });

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    const canonicalAttrs = requireFixture(
      requireFixture(result.canonicalDocument.content?.[0]).attrs,
    );
    expect(canonicalAttrs).not.toHaveProperty("branching");
    expect(canonicalAttrs).not.toHaveProperty("learnerInteractions");
    expect(canonicalAttrs).not.toHaveProperty("presentation");
    expect(workingAttrs["learnerInteractions"]).toBeNull();
  });

  it("preserves the unsupported Core format result for real future-version input", () => {
    const future = documentWith(knownBlock());
    requireFixture(requireFixture(requireFixture(future.content)[0]).attrs).schemaVersion =
      SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1;

    expect(
      canonicalizeAuthoringDocument({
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
});

function testSchema(): Schema {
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
        attrs: { id, variant: { default: null } },
        content: "(known_block | unavailable_block)+",
      },
      known_block: { attrs: { id, data: { default: null } } },
      unavailable_block: { attrs: { id, capabilityId: {}, original: {} }, atom: true },
      unavailable_layout: { attrs: { id, capabilityId: {}, original: {} }, atom: true },
      unavailable_surface: { attrs: { id, capabilityId: {}, original: {} }, atom: true },
      text: {},
    },
  });
}

function documentWith(root: NodeJson): NodeJson {
  return root.type === "surface"
    ? documentWithSurface(root)
    : documentWithSurface(knownSurface([root]));
}
function documentWithTwoBlocks(...blocks: NodeJson[]): NodeJson {
  return documentWithSurface(knownSurface(blocks));
}
function documentWithSurface(surface: NodeJson): NodeJson {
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
function knownSurface(content: NodeJson[]): NodeJson {
  return {
    type: "surface",
    attrs: { id: "surface00001", variant: "known-surface", settings: {} },
    content,
  };
}
function knownBlock(id = "block0000001"): NodeJson {
  return { type: "known_block", attrs: { id, data: { count: 1 } } };
}
function plusBlock(): NodeJson {
  return { type: "plus_block", attrs: { id: "plusblock001", private: "secret" } };
}
function plusLayout(): NodeJson {
  return {
    type: "layout",
    attrs: { id: "pluslayout01", variant: "plus-layout" },
    content: [plusBlock()],
  };
}
function plusSurface(): NodeJson {
  return {
    type: "surface",
    attrs: { id: "plussurface1", variant: "plus-surface" },
    content: [plusBlock()],
  };
}
interface NodeJson {
  type: string;
  attrs?: Record<string, unknown>;
  content?: NodeJson[];
}

function activitySurface(doc: JSONContent): JSONContent {
  return requireFixture(doc.content?.[0]?.content?.[0]);
}
