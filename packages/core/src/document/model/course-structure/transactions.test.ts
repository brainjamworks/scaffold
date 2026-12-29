// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  LearnerInteractionConfigurationV1Schema,
  PresentationConfigurationV1Schema,
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
  type LearnerInteractionConfigurationV1,
  type LearnerInteractionRuleV1,
  type PresentationConfigurationV1,
  type SurfacePresentationTimelineV1,
} from "@scaffold/contracts";
import { Editor, Extension, Node, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import StarterKit from "@tiptap/starter-kit";
import { Plugin, type Transaction } from "@tiptap/pm/state";
import { z } from "zod";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  resolveScaffoldCapabilities,
  type ResolvableBlockCapability,
} from "@/composition/model/resolved-scaffold-capabilities";
import { createCourseStructureCommandsExtension } from "@/document/authoring/course-structure-commands";
import { allowsLayerEditingTransaction } from "@/document/model/layers/layer-editing-policy";
import {
  authoringCourseDocumentContentExpression,
  createUnavailableContentAuthoringExtensions,
} from "@/document/authoring/unavailable-content";
import { ARRANGEMENT_CONTENT } from "@/document/model/content-model/content-groups";
import { LayerNode } from "@/document/model/layers/layer-node";
import { CourseDocumentNode, DocumentNode, createCourseSectionNode } from "@/document/model/nodes";
import { defineBlock } from "@/editor/blocks/block-definition";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { isNodeSelection } from "@/editor/selection/selection-facts";
import { RegionNode } from "@/editor/surfaces/model/nodes/region-node";
import { SurfaceNode } from "@/editor/surfaces/model/nodes/surface-node";
import { createSurfaceVariantRegistry } from "@/editor/surfaces/model/surface-variant-registry";
import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { checkCourseSectionDeletion } from "./course-section-deletion";
import type { CourseStructureCommand } from "./index";
import { renameSectionWithMalformedIdentity } from "./malformed-section-command.mjs";

const COURSE_ID = EmbeddedNodeIdSchema.parse("course000001");
const SURFACE_1 = EmbeddedNodeIdSchema.parse("surface00001");
const SURFACE_2 = EmbeddedNodeIdSchema.parse("surface00002");
const SURFACE_3 = EmbeddedNodeIdSchema.parse("surface00003");
const SURFACE_4 = EmbeddedNodeIdSchema.parse("surface00004");
const UNAVAILABLE_SURFACE = EmbeddedNodeIdSchema.parse("unavail00001");
const SECTION_1 = EmbeddedNodeIdSchema.parse("section00001");
const SECTION_2 = EmbeddedNodeIdSchema.parse("section00002");
const SECTION_3 = EmbeddedNodeIdSchema.parse("section00003");
const BLOCK_1 = EmbeddedNodeIdSchema.parse("copyblock001");
const ACTION_1 = EmbeddedDataIdSchema.parse("action000001");
const RULE_1 = EmbeddedDataIdSchema.parse("rule00000001");
const RULE_2 = EmbeddedDataIdSchema.parse("rule00000002");

const editors: Editor[] = [];
const EMPTY_BLOCK_CAPABILITIES: readonly ResolvableBlockCapability[] = [];
const TestArrangementNode = Node.create({
  name: "testArrangement",
  group: ARRANGEMENT_CONTENT,
  content: "paragraph*",
});
const TestAssessmentQuestionNode = Node.create({
  name: "testAssessmentQuestion",
  group: "assessment_question",
  atom: true,
});
const CopyFixtureNode = Node.create({
  name: "copy_fixture",
  group: "block",
  atom: true,
  addAttributes() {
    return { id: { default: null }, data: { default: {} } };
  },
  renderHTML() {
    return ["div", { "data-copy-fixture": "" }];
  },
});
const TestCourseDocumentNode = CourseDocumentNode.extend({
  content: authoringCourseDocumentContentExpression(),
});
const surfaceVariants = createSurfaceVariantRegistry([
  {
    id: "test-flex-slide",
    modes: ["slideshow"],
    title: "Flexible test slide",
    description: "Course Structure identity rewrite fixture.",
    settingsSchema: z.object({}).strict(),
    createSurface: ({ surfaceId }) => surface(surfaceId, undefined, "test-flex-slide"),
  },
  {
    id: "test-slide",
    modes: ["slideshow"],
    defaultForModes: ["slideshow"],
    title: "Test slide",
    description: "Course Structure command fixture.",
    settingsSchema: z.object({}).strict(),
    createSurface: ({ surfaceId }) => surface(surfaceId),
  },
]);

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("Course Structure Tiptap commands", () => {
  it("renames with one local Tiptap transaction", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1, paragraph("Alpha"))],
      "slideshow",
      [],
    );
    let dispatched: Transaction | undefined;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) dispatched = transaction;
    });

    const handled = editor
      .chain()
      .setTextSelection(4)
      .applyCourseStructureCommand({
        type: "course-section.rename",
        courseSectionId: SECTION_1,
        title: "  Introduction  ",
      })
      .run();

    expect(handled).toBe(true);
    expect(courseChildren(editor)[0]?.attrs?.["title"]).toBe("Introduction");
    expect(dispatched?.steps.map((step) => step.toJSON())).toEqual([
      expect.objectContaining({ stepType: "attr", pos: 1, attr: "title" }),
    ]);
    expect(editor.state.selection.anchor).toBe(4);
  });

  it.each([
    ["a malformed ID", "malformed!", undefined],
    ["the Course Document ID", COURSE_ID, `Duplicate document identity "${COURSE_ID}".`],
    ["a nested Region ID", "region000001", 'Duplicate document identity "region000001".'],
  ])("keeps an existing chain intact when Section creation allocates %s", (_, id, error) => {
    const editor = makeLayeredEditor(
      [
        section(SECTION_1, "One"),
        layeredSurface(SURFACE_1, "region000001", "layer0000001", "Alpha"),
      ],
      [id, SECTION_2],
    );
    const before = editor.getJSON();
    const chain = editor.chain().applyCourseStructureCommand({
      type: "course-section.rename",
      courseSectionId: SECTION_1,
      title: "Renamed",
    });
    function observeChain() {
      let observed: Transaction | undefined;
      chain.command(({ tr }) => {
        observed = tr;
        return true;
      });
      if (!observed) throw new Error("Expected a chain transaction.");
      return observed;
    }
    const tr = observeChain();
    tr.setMeta("test-chain", "kept");
    const doc = tr.doc;
    const selection = tr.selection;
    const steps = [...tr.steps];
    const authorization = tr.getMeta("sc-layer-editing-operation") as unknown;
    const create = { type: "course-section.create", placement: "end" } as const;

    expect(() => chain.applyCourseStructureCommand(create)).toThrow(error);

    expect(tr.doc).toBe(doc);
    expect(tr.selection).toBe(selection);
    expect(tr.steps).toEqual(steps);
    expect(tr.getMeta("test-chain")).toBe("kept");
    expect(tr.getMeta("sc-layer-editing-operation")).toBe(authorization);
    expect(chain.applyCourseStructureCommand(create).run()).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, SECTION_2]);
    expect(courseChildren(editor)[0]?.attrs?.["title"]).toBe("Renamed");
    expect(tr.getMeta("sc-layer-editing-operation")).toEqual([
      { kind: "explicit-structural-steps", fromStep: 0, toStep: 1, rootIds: [SECTION_1] },
      { kind: "explicit-structural-steps", fromStep: 1, toStep: 2, rootIds: [SECTION_2] },
    ]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON()).toEqual(before);
  });

  it.each([
    "source identity",
    "inserted identity",
    "affected identity",
    "presentation configuration",
    "learner interaction configuration",
    "authorization metadata",
  ] as const)("keeps failed %s validation out of the caller transaction", (failure) => {
    const malformedId = "malformed!";
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1, paragraph("Alpha")),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [SECTION_3],
      [],
      failure === "presentation configuration"
        ? { schemaVersion: -1 }
        : presentation([timeline(SURFACE_1, 1_000), timeline(SURFACE_2, 2_000)]),
      failure === "learner interaction configuration" ? { schemaVersion: -1 } : null,
    );

    const chain = editor.chain();
    let caller: Transaction | undefined;
    chain.command(({ tr }) => {
      caller = tr;
      return true;
    });
    if (!caller) throw new Error("Expected a chain transaction.");
    const tr = caller;
    const sectionPos = directChildPosition(editor, "courseSection", SECTION_1);
    if (failure === "source identity" || failure === "affected identity") {
      tr.setNodeAttribute(sectionPos, "id", malformedId);
    }
    if (failure === "authorization metadata") {
      tr.setMeta("sc-layer-editing-operation", "invalid");
    }
    const deleteSurface: CourseStructureCommand = { type: "surface.delete", surfaceId: SURFACE_2 };
    let command: CourseStructureCommand = deleteSurface;
    if (failure === "inserted identity") {
      command = {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON({
          ...surface(SURFACE_3),
          attrs: { ...surface(SURFACE_3).attrs, id: malformedId },
        }),
        destination: { afterSurfaceId: SURFACE_2 },
      };
    }

    const doc = tr.doc;
    const steps = [...tr.steps];
    const selection = tr.selection;
    const authorization = tr.getMeta("sc-layer-editing-operation") as unknown;
    expect(() => {
      if (failure === "source identity") {
        renameSectionWithMalformedIdentity(chain, malformedId);
      } else {
        chain.applyCourseStructureCommand(command);
      }
    }).toThrow();
    expect(tr.doc).toBe(doc);
    expect(tr.steps).toEqual(steps);
    expect(tr.selection).toBe(selection);
    expect(tr.getMeta("sc-layer-editing-operation")).toBe(authorization);
  });

  it("appends a genuinely empty Course Section with the next default title", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", [
      "newsect_0001",
    ]);
    expect(
      runCommand(editor, {
        type: "course-section.create",
        placement: "end",
      }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, "newsect_0001"]);
    expect(courseChildren(editor).at(-1)?.attrs?.["title"]).toBe("Section 2");
  });

  it("deletes exactly the confirmed populated Section membership", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [],
    );

    const before = editor.getJSON();
    const expectedFrom = directChildPosition(editor, "courseSection", SECTION_1);
    const expectedTo = directChildPosition(editor, "courseSection", SECTION_2);
    let dispatched: Transaction | undefined;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) dispatched = transaction;
    });
    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_2],
      }),
    ).toBe(false);
    expect(editor.getJSON()).toEqual(before);
    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1],
      }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_2, SURFACE_2]);
    expect(dispatched?.steps.map((step) => step.toJSON())).toEqual([
      { stepType: "replace", from: expectedFrom, to: expectedTo },
    ]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON()).toEqual(before);
    expect(editor.commands.redo()).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_2, SURFACE_2]);
  });

  it("deletes an empty Course Section with one local replacement step", () => {
    const editor = makeEditor(
      [section(SECTION_1, "Empty"), section(SECTION_2, "Two"), surface(SURFACE_2)],
      "slideshow",
      [],
    );
    const before = editor.getJSON();
    const expectedFrom = directChildPosition(editor, "courseSection", SECTION_1);
    const expectedTo = directChildPosition(editor, "courseSection", SECTION_2);
    let dispatched: Transaction | undefined;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) dispatched = transaction;
    });

    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [],
      }),
    ).toBe(true);

    expect(childIdentity(editor)).toEqual([SECTION_2, SURFACE_2]);
    expect(dispatched?.steps.map((step) => step.toJSON())).toEqual([
      { stepType: "replace", from: expectedFrom, to: expectedTo },
    ]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON()).toEqual(before);
    expect(editor.commands.redo()).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_2, SURFACE_2]);
  });

  it("rejects deletion of the final Course Section", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);
    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1],
      }),
    ).toBe(false);
  });

  it("reports current ordered membership when a confirmed Section deletion is stale", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      [],
    );

    const result = checkCourseSectionDeletion(editor.state.doc, {
      courseSectionId: SECTION_1,
      expectedSurfaceIds: [SURFACE_1],
    });

    expect(result.status).toBe("error");
    if (result.isOk()) return;
    expect(result.error).toEqual({
      code: "course_section_membership_changed",
      courseSectionId: SECTION_1,
      expectedSurfaceIds: [SURFACE_1],
      actualSurfaceIds: [SURFACE_1, SURFACE_2],
    });
  });

  it("distinguishes final Section deletion from stale membership", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);

    const result = checkCourseSectionDeletion(editor.state.doc, {
      courseSectionId: SECTION_1,
      expectedSurfaceIds: [],
    });

    expect(result.status).toBe("error");
    if (result.isOk()) return;
    expect(result.error).toEqual({
      code: "cannot_delete_final_course_section",
      courseSectionId: SECTION_1,
    });
  });

  it("reports when Course Section deletion is unavailable outside a Slideshow", () => {
    const editor = makeEditor([surface(SURFACE_1)], "page", []);

    const result = checkCourseSectionDeletion(editor.state.doc, {
      courseSectionId: SECTION_1,
      expectedSurfaceIds: [],
    });

    expect(result.status).toBe("error");
    if (result.isOk()) return;
    expect(result.error).toEqual({
      code: "course_structure_unavailable",
      courseSectionId: SECTION_1,
    });
  });

  it("reports when the requested Course Section no longer exists", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), section(SECTION_2, "Two")],
      "slideshow",
      [],
    );

    const result = checkCourseSectionDeletion(editor.state.doc, {
      courseSectionId: SECTION_3,
      expectedSurfaceIds: [],
    });

    expect(result.status).toBe("error");
    if (result.isOk()) return;
    expect(result.error).toEqual({
      code: "course_section_not_found",
      courseSectionId: SECTION_3,
    });
  });

  it("duplicates a complete section with coordinated fresh identities", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      ["copysect0001", "copysurf0001", "copysurf0002"],
    );

    expect(
      runCommand(editor, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([
      SECTION_1,
      SURFACE_1,
      SURFACE_2,
      "copysect0001",
      "copysurf0001",
      "copysurf0002",
      SECTION_2,
      SURFACE_3,
    ]);
  });

  it("authorizes actual Course Section rename, delete, and duplicate commands through the Layer filter", () => {
    const rename = makeLayeredEditor(
      [
        section(SECTION_1, "One"),
        layeredSurface(SURFACE_1, "region000001", "layer0000001", "Alpha"),
        section(SECTION_2, "Two"),
        layeredSurface(SURFACE_2, "region000002", "layer0000002", "Beta"),
      ],
      [],
    );
    expect(
      runCommand(rename, {
        type: "course-section.rename",
        courseSectionId: SECTION_1,
        title: "Renamed",
      }),
    ).toBe(true);
    expect(courseChildren(rename)[0]?.attrs?.["title"]).toBe("Renamed");

    const remove = makeLayeredEditor(
      [
        section(SECTION_1, "One"),
        layeredSurface(SURFACE_1, "region000001", "layer0000001", "Alpha"),
        section(SECTION_2, "Two"),
        layeredSurface(SURFACE_2, "region000002", "layer0000002", "Beta"),
      ],
      [],
    );
    expect(
      runCommand(remove, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1],
      }),
    ).toBe(true);
    expect(childIdentity(remove)).toEqual([SECTION_2, SURFACE_2]);

    const duplicate = makeLayeredEditor(
      [
        section(SECTION_1, "One"),
        layeredSurface(SURFACE_1, "region000001", "layer0000001", "Alpha"),
        section(SECTION_2, "Two"),
        layeredSurface(SURFACE_2, "region000002", "layer0000002", "Beta"),
      ],
      ["copysect0001", "copysurf0001", "copyregn0001", "copylayer001"],
    );
    expect(
      runCommand(duplicate, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(true);
    expect(childIdentity(duplicate)).toEqual([
      SECTION_1,
      SURFACE_1,
      "copysect0001",
      "copysurf0001",
      SECTION_2,
      SURFACE_2,
    ]);
  });

  it("inserts, duplicates, moves, and deletes Surfaces locally", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      ["dupesurf0001"],
    );
    const insertedNode = editor.schema.nodeFromJSON(surface(SURFACE_3));

    expect(
      runCommand(editor, {
        type: "surface.insert",
        surface: insertedNode,
        destination: { beforeSurfaceId: SURFACE_2 },
      }),
    ).toBe(true);
    expect(runCommand(editor, { type: "surface.duplicate", surfaceId: SURFACE_1 })).toBe(true);
    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: SURFACE_1,
        destination: { afterSurfaceId: SURFACE_3 },
      }),
    ).toBe(true);
    expect(runCommand(editor, { type: "surface.delete", surfaceId: SURFACE_2 })).toBe(true);
    expect(childIdentity(editor)).toEqual([
      SECTION_1,
      "dupesurf0001",
      SECTION_2,
      SURFACE_3,
      SURFACE_1,
    ]);
  });

  it("moves a final Surface into an empty Course Section and retains the source boundary", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), section(SECTION_2, "Empty")],
      "slideshow",
      [],
    );

    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: SURFACE_1,
        destination: { intoCourseSectionId: SECTION_2, edge: "end" },
      }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_1, SECTION_2, SURFACE_1]);
  });

  it("moves an unavailable Surface opaquely and resolves it as a destination", () => {
    const unavailable = unavailableSurface(UNAVAILABLE_SURFACE);
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        unavailable,
        surface(SURFACE_1),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [],
    );
    editor.commands.setNodeSelection(
      directChildPosition(editor, "unavailable_surface", UNAVAILABLE_SURFACE),
    );

    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: UNAVAILABLE_SURFACE,
        destination: { intoCourseSectionId: SECTION_2, edge: "end" },
      }),
    ).toBe(true);
    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: SURFACE_1,
        destination: { beforeSurfaceId: UNAVAILABLE_SURFACE },
      }),
    ).toBe(true);

    expect(childIdentity(editor)).toEqual([
      SECTION_1,
      SECTION_2,
      SURFACE_2,
      SURFACE_1,
      UNAVAILABLE_SURFACE,
    ]);
    expect(courseChildren(editor).at(-1)).toEqual(unavailable);
    expect(isNodeSelection(editor.state.selection)).toBe(true);
    expect(editor.state.selection.$from.nodeAfter?.attrs["id"]).toBe(UNAVAILABLE_SURFACE);
  });

  it("deletes and restores an unavailable Surface without changing its payload", () => {
    const unavailable = unavailableSurface(UNAVAILABLE_SURFACE);
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        unavailable,
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [],
    );
    const before = editor.getJSON();

    expect(runCommand(editor, { type: "surface.delete", surfaceId: UNAVAILABLE_SURFACE })).toBe(
      true,
    );
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, SECTION_2, SURFACE_2]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON()).toEqual(before);
    expect(courseChildren(editor)[2]).toEqual(unavailable);
  });

  it("requires unavailable Surfaces in confirmed Section deletion membership", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        unavailableSurface(UNAVAILABLE_SURFACE),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [],
    );
    const before = editor.getJSON();

    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1],
      }),
    ).toBe(false);
    expect(editor.getJSON()).toEqual(before);
    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1, UNAVAILABLE_SURFACE],
      }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_2, SURFACE_2]);
  });

  it("continues to refuse unavailable Surface and owning Section duplication", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        unavailableSurface(UNAVAILABLE_SURFACE),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      ["unusedid0001"],
    );
    const before = editor.getJSON();

    expect(runCommand(editor, { type: "surface.duplicate", surfaceId: UNAVAILABLE_SURFACE })).toBe(
      false,
    );
    expect(
      runCommand(editor, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(false);
    expect(editor.getJSON()).toEqual(before);
  });

  it("duplicates an empty Course Section as empty with fresh identity", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), section(SECTION_2, "Empty")],
      "slideshow",
      ["copysect0001"],
    );

    expect(
      runCommand(editor, { type: "course-section.duplicate", courseSectionId: SECTION_2 }),
    ).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, SECTION_2, "copysect0001"]);
  });

  it("retains the boundary vacated by a singleton Surface", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
        section(SECTION_3, "Three"),
        surface(SURFACE_3),
      ],
      "slideshow",
      [],
    );

    expect(runCommand(editor, { type: "surface.delete", surfaceId: SURFACE_2 })).toBe(true);
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, SECTION_2, SECTION_3, SURFACE_3]);
    expect(selectedSurfaceId(editor)).toBe(SURFACE_3);
  });

  it("returns false for inapplicable operations without dispatching", () => {
    const one = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);
    expect(runCommand(one, { type: "surface.delete", surfaceId: SURFACE_1 })).toBe(false);
    expect(childIdentity(one)).toEqual([SECTION_1, SURFACE_1]);

    const two = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
    );
    expect(runCommand(two, { type: "surface.delete", surfaceId: SURFACE_4 })).toBe(false);
    expect(
      runCommand(two, {
        type: "surface.move",
        surfaceId: SURFACE_1,
        destination: { beforeSurfaceId: SURFACE_2 },
      }),
    ).toBe(false);

    const page = makeEditor([surface(SURFACE_1)], "page", []);
    const transactions = vi.fn();
    page.on("transaction", transactions);
    expect(runCommand(page, { type: "surface.delete", surfaceId: SURFACE_1 })).toBe(false);
    expect(transactions).not.toHaveBeenCalled();
  });

  it("refuses Course Structure commands without dispatching while the editor is read-only", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);
    const before = editor.getJSON();
    editor.setEditable(false, false);
    const transactions = vi.fn();
    const updates = vi.fn();
    editor.on("transaction", transactions);
    editor.on("update", updates);

    expect(
      runCommand(editor, {
        type: "course-section.rename",
        courseSectionId: SECTION_1,
        title: "Renamed",
      }),
    ).toBe(false);
    expect(editor.getJSON()).toEqual(before);
    expect(transactions).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
  });

  it("keeps identity allocation defects observable instead of flattening them into refusal", () => {
    const editor = makeEditor([section(SECTION_1, "One")], "slideshow", []);

    expect(() =>
      runCommand(editor, {
        type: "course-section.create",
        placement: "end",
      }),
    ).toThrow("unexpected identity allocation");
  });

  it("lets a mounted Block rewrite private identity during Surface duplication", () => {
    const rewrite = vi.fn(({ content, nodeIdChanges }) => {
      const data = content.attrs?.["data"];
      const referenceId =
        data && typeof data === "object" && "referenceId" in data ? data.referenceId : undefined;
      const replacement =
        typeof referenceId === "string"
          ? nodeIdChanges.get(EmbeddedNodeIdSchema.parse(referenceId))
          : undefined;
      return replacement
        ? { ...content, attrs: { ...content.attrs, data: { ...data, referenceId: replacement } } }
        : content;
    });
    const definition = defineBlock({ nodeType: "copy_fixture", title: "Copy fixture" });
    const mountedBlocks = [
      {
        definition,
        identityRewrites: [{ nodeType: definition.nodeType, rewrite }],
      },
    ];
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(
          SURFACE_1,
          [{ type: "copy_fixture", attrs: { id: BLOCK_1, data: { referenceId: BLOCK_1 } } }],
          "test-flex-slide",
        ),
      ],
      "slideshow",
      ["copysurf0001", "copyblock002"],
      mountedBlocks,
    );

    expect(runCommand(editor, { type: "surface.duplicate", surfaceId: SURFACE_1 })).toBe(true);
    expect(courseChildren(editor)[2]?.content?.[0]).toMatchObject({
      type: "copy_fixture",
      attrs: { id: "copyblock002", data: { referenceId: "copyblock002" } },
    });
    expect(rewrite).toHaveBeenCalledOnce();
  });

  it("lets a mounted Block repair private identity during Course Section duplication", () => {
    const rewrite = vi.fn(({ content, nodeIdChanges }) => {
      const data = content.attrs?.["data"];
      const referenceId =
        data && typeof data === "object" && "referenceId" in data ? data.referenceId : undefined;
      const replacement =
        typeof referenceId === "string"
          ? nodeIdChanges.get(EmbeddedNodeIdSchema.parse(referenceId))
          : undefined;
      return replacement
        ? { ...content, attrs: { ...content.attrs, data: { ...data, referenceId: replacement } } }
        : content;
    });
    const definition = defineBlock({ nodeType: "copy_fixture", title: "Copy fixture" });
    const mountedBlocks = [
      {
        definition,
        identityRewrites: [{ nodeType: definition.nodeType, rewrite }],
      },
    ];
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(
          SURFACE_1,
          [{ type: "copy_fixture", attrs: { id: BLOCK_1, data: { referenceId: BLOCK_1 } } }],
          "test-flex-slide",
        ),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      ["copysect0001", "copysurf0001", "copyblock002"],
      mountedBlocks,
    );

    expect(
      runCommand(editor, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(true);
    expect(courseChildren(editor)[3]?.content?.[0]).toMatchObject({
      type: "copy_fixture",
      attrs: { id: "copyblock002", data: { referenceId: "copyblock002" } },
    });
    expect(rewrite).toHaveBeenCalledOnce();
  });
});

describe("Course Structure Presentation lifecycle", () => {
  it("adds an empty Timeline for an inserted Surface in the same transaction", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        section(SECTION_2, "Two"),
        surface(SURFACE_2),
      ],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000, true), timeline(SURFACE_2, 2_000)]),
    );
    const changedTransactions: Transaction[] = [];
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changedTransactions.push(transaction);
    });

    expect(
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_3)),
        destination: { beforeSurfaceId: SURFACE_2 },
      }),
    ).toBe(true);

    expect(changedTransactions).toHaveLength(1);
    expect(readPresentation(editor)?.surfaces).toEqual([
      timeline(SURFACE_1, 1_000, true),
      timeline(SURFACE_3, 0),
      timeline(SURFACE_2, 2_000),
    ]);
  });

  it("gives a duplicated Surface a new empty Timeline without copying actions", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      ["copysurf0001"],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000, true), timeline(SURFACE_2, 2_000)]),
    );

    expect(runCommand(editor, { type: "surface.duplicate", surfaceId: SURFACE_1 })).toBe(true);

    expect(readPresentation(editor)?.surfaces).toEqual([
      timeline(SURFACE_1, 1_000, true),
      timeline(EmbeddedNodeIdSchema.parse("copysurf0001"), 0),
      timeline(SURFACE_2, 2_000),
    ]);
  });

  it("drops only a deleted Surface Timeline", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000, true), timeline(SURFACE_2, 2_000)]),
    );

    expect(runCommand(editor, { type: "surface.delete", surfaceId: SURFACE_1 })).toBe(true);

    expect(readPresentation(editor)?.surfaces).toEqual([timeline(SURFACE_2, 2_000)]);
  });

  it("preserves Timeline values while reordering moved Surfaces", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000, true), timeline(SURFACE_2, 2_000)]),
    );

    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: SURFACE_2,
        destination: { beforeSurfaceId: SURFACE_1 },
      }),
    ).toBe(true);

    expect(readPresentation(editor)?.surfaces).toEqual([
      timeline(SURFACE_2, 2_000),
      timeline(SURFACE_1, 1_000, true),
    ]);
  });

  it("adds empty Timelines for every Surface introduced by Course Section duplication", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      ["copysect0001", "copysurf0001", "copysurf0002"],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([
        timeline(SURFACE_1, 1_000, true),
        timeline(SURFACE_2, 2_000),
        timeline(SURFACE_3, 3_000),
      ]),
    );

    expect(
      runCommand(editor, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(true);

    expect(readPresentation(editor)?.surfaces).toEqual([
      timeline(SURFACE_1, 1_000, true),
      timeline(SURFACE_2, 2_000),
      timeline(EmbeddedNodeIdSchema.parse("copysurf0001"), 0),
      timeline(EmbeddedNodeIdSchema.parse("copysurf0002"), 0),
      timeline(SURFACE_3, 3_000),
    ]);
  });

  it("drops every Timeline removed by Course Section deletion", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([
        timeline(SURFACE_1, 1_000, true),
        timeline(SURFACE_2, 2_000),
        timeline(SURFACE_3, 3_000),
      ]),
    );

    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1, SURFACE_2],
      }),
    ).toBe(true);

    expect(readPresentation(editor)?.surfaces).toEqual([timeline(SURFACE_3, 3_000)]);
  });

  it("leaves Presentation absent when a Surface is introduced", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);

    expect(
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toBe(true);

    expect(readPresentation(editor)).toBeNull();
  });

  it("keeps malformed Presentation observable as a thrown invariant defect", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      { schemaVersion: 2 },
    );

    expect(() =>
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toThrow();
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1]);
  });

  it("keeps malformed Course Document identity observable as a thrown invariant defect", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000)]),
    );
    editor.view.dispatch(editor.state.tr.setNodeAttribute(0, "id", "invalid"));

    expect(() =>
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toThrow();
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1]);
  });

  it("keeps malformed Surface identity observable as a thrown invariant defect", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface("invalid")],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      presentation([timeline(SURFACE_1, 1_000)]),
    );

    expect(() =>
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toThrow();
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1, "invalid"]);
  });
});

describe("Course Structure Learner Interaction lifecycle", () => {
  it("does not create rule groups when inserting or duplicating Surfaces", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1)],
      "slideshow",
      ["copysurf0001"],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([{ surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] }]),
    );
    const changedTransactions: Transaction[] = [];
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changedTransactions.push(transaction);
    });

    expect(
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toBe(true);
    expect(runCommand(editor, { type: "surface.duplicate", surfaceId: SURFACE_1 })).toBe(true);

    expect(changedTransactions).toHaveLength(2);
    expect(readLearnerInteractions(editor)?.surfaces).toEqual([
      { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
    ]);
  });

  it("preserves rules and orders sparse groups by moved Surface order", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([
        { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
        { surfaceId: SURFACE_2, rules: [rule(RULE_2, SURFACE_2)] },
      ]),
    );

    expect(
      runCommand(editor, {
        type: "surface.move",
        surfaceId: SURFACE_2,
        destination: { beforeSurfaceId: SURFACE_1 },
      }),
    ).toBe(true);

    expect(readLearnerInteractions(editor)?.surfaces).toEqual([
      { surfaceId: SURFACE_2, rules: [rule(RULE_2, SURFACE_2)] },
      { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
    ]);
  });

  it("removes an owning Surface group but preserves surviving external references", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([
        { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
        { surfaceId: SURFACE_2, rules: [rule(RULE_2, SURFACE_1)] },
      ]),
    );

    expect(runCommand(editor, { type: "surface.delete", surfaceId: SURFACE_1 })).toBe(true);

    expect(readLearnerInteractions(editor)?.surfaces).toEqual([
      { surfaceId: SURFACE_2, rules: [rule(RULE_2, SURFACE_1)] },
    ]);
  });

  it("sets the sparse root to null when its final owning Surface is deleted", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1), surface(SURFACE_2)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([{ surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] }]),
    );

    expect(runCommand(editor, { type: "surface.delete", surfaceId: SURFACE_1 })).toBe(true);

    expect(readLearnerInteractions(editor)).toBeNull();
  });

  it("does not copy groups when duplicating a Course Section", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      ["copysect0001", "copysurf0001", "copysurf0002"],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([
        { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
        { surfaceId: SURFACE_3, rules: [rule(RULE_2, SURFACE_3)] },
      ]),
    );

    expect(
      runCommand(editor, {
        type: "course-section.duplicate",
        courseSectionId: SECTION_1,
      }),
    ).toBe(true);

    expect(readLearnerInteractions(editor)?.surfaces).toEqual([
      { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
      { surfaceId: SURFACE_3, rules: [rule(RULE_2, SURFACE_3)] },
    ]);
  });

  it("removes every group owned by a deleted Course Section", () => {
    const editor = makeEditor(
      [
        section(SECTION_1, "One"),
        surface(SURFACE_1),
        surface(SURFACE_2),
        section(SECTION_2, "Two"),
        surface(SURFACE_3),
      ],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      learnerInteractions([
        { surfaceId: SURFACE_1, rules: [rule(RULE_1, SURFACE_1)] },
        { surfaceId: SURFACE_3, rules: [rule(RULE_2, SURFACE_3)] },
      ]),
    );

    expect(
      runCommand(editor, {
        type: "course-section.delete",
        courseSectionId: SECTION_1,
        expectedSurfaceIds: [SURFACE_1, SURFACE_2],
      }),
    ).toBe(true);

    expect(readLearnerInteractions(editor)?.surfaces).toEqual([
      { surfaceId: SURFACE_3, rules: [rule(RULE_2, SURFACE_3)] },
    ]);
  });

  it("leaves the root absent on ordinary documents", () => {
    const editor = makeEditor([section(SECTION_1, "One"), surface(SURFACE_1)], "slideshow", []);

    expect(
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toBe(true);

    expect(readLearnerInteractions(editor)).toBeNull();
  });

  it("keeps malformed roots observable as thrown invariant defects", () => {
    const editor = makeEditor(
      [section(SECTION_1, "One"), surface(SURFACE_1)],
      "slideshow",
      [],
      EMPTY_BLOCK_CAPABILITIES,
      null,
      { schemaVersion: 2 },
    );

    expect(() =>
      runCommand(editor, {
        type: "surface.insert",
        surface: editor.schema.nodeFromJSON(surface(SURFACE_2)),
        destination: { afterSurfaceId: SURFACE_1 },
      }),
    ).toThrow();
    expect(childIdentity(editor)).toEqual([SECTION_1, SURFACE_1]);
  });
});

function makeEditor(
  children: JSONContent[],
  mode: "page" | "slideshow",
  ids: string[],
  blockCapabilities: readonly ResolvableBlockCapability[] = [],
  presentationConfiguration: { readonly schemaVersion: number } | null = null,
  learnerInteractionConfiguration: { readonly schemaVersion: number } | null = null,
  layerBoundary?: Readonly<{
    openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>;
  }>,
): Editor {
  const remainingIds = [...ids];
  const capabilities = resolveScaffoldCapabilities({
    blockCapabilities,
    layoutDefinitions: [],
    surfaceDefinitions: surfaceVariants.definitions,
  });
  const editor = new Editor({
    extensions: [
      createScaffoldCapabilitiesStorageExtension(capabilities),
      DocumentNode,
      StarterKit.configure({ document: false, paragraph: false }),
      ExtendedParagraph,
      TestCourseDocumentNode,
      createCourseSectionNode(),
      SurfaceNode,
      RegionNode,
      LayerNode,
      TestArrangementNode,
      TestAssessmentQuestionNode,
      CopyFixtureNode,
      ...createUnavailableContentAuthoringExtensions(),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      createCourseStructureCommandsExtension({
        createId: () => {
          const id = remainingIds.shift();
          if (!id) throw new Error("unexpected identity allocation");
          return id;
        },
      }),
      ...(layerBoundary
        ? [
            Extension.create({
              name: "testLayerEditingBoundary",
              addProseMirrorPlugins() {
                return [
                  new Plugin({
                    filterTransaction: (transaction, state) =>
                      allowsLayerEditingTransaction({
                        blockDefinitions: capabilities.blocks.registry,
                        layoutDefinitions: capabilities.layouts.registry,
                        openLayerByOwnerId: layerBoundary.openLayerByOwnerId,
                        transaction,
                        documentBefore: state.doc,
                      }),
                  }),
                ];
              },
            }),
          ]
        : []),
    ],
    content: document(mode, children, presentationConfiguration, learnerInteractionConfiguration),
  });
  editors.push(editor);
  return editor;
}

function makeLayeredEditor(children: JSONContent[], ids: string[]): Editor {
  const openLayerByOwnerId = new Map<EmbeddedNodeId, EmbeddedNodeId>();
  for (const child of children) {
    if (child.type !== "surface") continue;
    const region = child.content?.[0];
    const layer = region?.content?.[0];
    const ownerId = region?.attrs?.["id"];
    const layerId = layer?.attrs?.["id"];
    if (typeof ownerId !== "string" || typeof layerId !== "string") {
      throw new Error("Layered Course Structure fixture requires Region and Layer identities.");
    }
    openLayerByOwnerId.set(
      EmbeddedNodeIdSchema.parse(ownerId),
      EmbeddedNodeIdSchema.parse(layerId),
    );
  }
  return makeEditor(children, "slideshow", ids, [], null, null, { openLayerByOwnerId });
}

function runCommand(editor: Editor, command: CourseStructureCommand): boolean {
  return editor.commands.applyCourseStructureCommand(command);
}

function courseChildren(editor: Editor): JSONContent[] {
  return editor.getJSON().content?.[0]?.content ?? [];
}

function childIdentity(editor: Editor): unknown[] {
  return courseChildren(editor).map((node) => node.attrs?.["id"]);
}

function directChildPosition(
  editor: Editor,
  type: "courseSection" | "surface" | "unavailable_surface",
  id: string,
): number {
  const courseDocument = editor.state.doc.firstChild;
  if (!courseDocument) throw new Error("missing courseDocument");
  let position = 1;
  for (let index = 0; index < courseDocument.childCount; index += 1) {
    const node = courseDocument.child(index);
    if (node.type.name === type && node.attrs["id"] === id) return position;
    position += node.nodeSize;
  }
  throw new Error(`missing ${type} ${id}`);
}

function selectedSurfaceId(editor: Editor): string | null {
  const { $anchor } = editor.state.selection;
  for (let depth = $anchor.depth; depth >= 0; depth -= 1) {
    const node = $anchor.node(depth);
    if (node.type.name === "surface") return EmbeddedNodeIdSchema.parse(node.attrs["id"]);
  }
  return null;
}

function document(
  mode: "page" | "slideshow",
  content: JSONContent[],
  presentationConfiguration: { readonly schemaVersion: number } | null,
  learnerInteractionConfiguration: { readonly schemaVersion: number } | null,
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          id: COURSE_ID,
          schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
          mode,
          surfaceSize: mode === "slideshow" ? "16x9" : "fluid",
          overflowMode: "grow",
          theme: createDefaultPersistedCourseTheme(),
          learnerInteractions: learnerInteractionConfiguration,
          presentation: presentationConfiguration,
        },
        content,
      },
    ],
  };
}

function presentation(
  surfaces: readonly SurfacePresentationTimelineV1[],
): PresentationConfigurationV1 {
  return {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [...surfaces],
  };
}

function timeline(
  surfaceId: SurfacePresentationTimelineV1["surfaceId"],
  durationMs: number,
  withAction = false,
): SurfacePresentationTimelineV1 {
  return {
    surfaceId,
    durationMs,
    layerTracks: [],
    actions: withAction
      ? [
          {
            kind: "manual-wait",
            id: ACTION_1,
            isEnabled: true,
            atMs: 500,
            boundary: "before-actions",
          },
        ]
      : [],
  };
}

function readPresentation(editor: Editor): PresentationConfigurationV1 | null {
  const value = editor.getJSON().content?.[0]?.attrs?.["presentation"];
  return PresentationConfigurationV1Schema.nullable().parse(value ?? null);
}

function learnerInteractions(
  surfaces: LearnerInteractionConfigurationV1["surfaces"],
): LearnerInteractionConfigurationV1 {
  return { schemaVersion: 1, surfaces };
}

function rule(
  id: LearnerInteractionRuleV1["id"],
  targetId: LearnerInteractionRuleV1["when"]["targetId"],
): LearnerInteractionRuleV1 {
  return {
    id,
    isEnabled: true,
    when: { targetId, type: "activated" },
    conditions: [],
    commands: [{ kind: "reveal-target", targetId }],
  };
}

function readLearnerInteractions(editor: Editor): LearnerInteractionConfigurationV1 | null {
  const value = editor.getJSON().content?.[0]?.attrs?.["learnerInteractions"];
  return LearnerInteractionConfigurationV1Schema.nullable().parse(value ?? null);
}

function section(id: string, title: string): JSONContent {
  return { type: "courseSection", attrs: { id, title } };
}

function surface(
  id: string,
  content: JSONContent[] = [{ type: "paragraph" }],
  variant = "test-slide",
): JSONContent {
  return {
    type: "surface",
    attrs: { id, title: null, variant, settings: {}, notes: null },
    content,
  };
}

function layeredSurface(id: string, regionId: string, layerId: string, text: string): JSONContent {
  return surface(id, [
    {
      type: "region",
      attrs: { id: regionId },
      content: [
        {
          type: "layer",
          attrs: { id: layerId },
          content: paragraph(text),
        },
      ],
    },
  ]);
}

function unavailableSurface(id: string): JSONContent {
  return {
    type: "unavailable_surface",
    attrs: {
      id,
      capabilityId: "plus-interactive-slide",
      original: {
        type: "surface",
        attrs: {
          id,
          variant: "plus-interactive-slide",
          settings: { privateMode: "guided" },
        },
        content: [
          {
            type: "plus_private_content",
            attrs: { referenceId: "private00001" },
          },
        ],
      },
    },
  };
}

function paragraph(text: string): JSONContent[] {
  return [{ type: "paragraph", content: [{ type: "text", text }] }];
}
