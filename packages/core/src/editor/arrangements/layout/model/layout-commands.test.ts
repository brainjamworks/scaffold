// @vitest-environment happy-dom

import { requireArrangementFixture } from "../../testing/require-arrangement-fixture";
import { Editor, Node, type JSONContent } from "@tiptap/core";
import { TabsIcon as Tabs } from "@phosphor-icons/react";
import UniqueID from "@tiptap/extension-unique-id";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it, vi } from "vite-plus/test";

import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { CourseDocumentNode, createCourseSectionNode, DocumentNode } from "@/document/model/nodes";
import {
  createBlankLayer,
  createLayerWithContent,
} from "@/document/model/layers/layer-construction";
import { LayerNode } from "@/document/model/layers/layer-node";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  CourseSelectionMode,
  resolveCourseSelectionFacts,
} from "@/editor/selection/selection-facts";
import { setNodeSelectionInTransaction } from "@/editor/selection/selection-transactions";
import { SECTION_ARRANGEMENT_CONTENT } from "@/document/model/content-model/content-groups";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";

import { createBuiltInLayoutAuthoringTestNodes } from "@/editor/arrangements/layout/tests/authoring-fixtures";
import {
  AccordionSectionPanelNode,
  AccordionSectionTitleNode,
} from "../accordion/accordion-section-nodes";
import { builtInLayoutDefinitions } from "./built-in-layout-definitions";
import {
  appendLayoutSectionAt,
  canReorderLayoutSectionAt,
  canAppendLayoutSectionAt,
  createLayoutTemplate,
  deleteLayoutAt,
  deleteLayoutSectionAt,
  duplicateLayoutAt,
  duplicateLayoutSectionAt,
  reorderLayoutSectionAt,
  reorderLayoutSectionInTransaction,
  setLayoutSectionVerticalPositionAt,
  setLayoutSectionVerticalPositionInTransaction,
} from "./layout-commands";
import type { LayoutDefinition } from "./layout-definition";
import { createLayoutRegistry } from "./layout-registry";
import { RegionNode } from "@/editor/surfaces/model/nodes/region-node";
import { SurfaceNode } from "@/editor/surfaces/model/nodes/surface-node";

const { layoutNode: LayoutAuthoringNode, sectionNode: SectionAuthoringNode } =
  createBuiltInLayoutAuthoringTestNodes();

const missingIdsLayoutDefinition = {
  id: "test-missing-layout-ids",
  title: "Missing layout ids",
  description: "Invalid layout fixture",
  icon: Tabs,
  createContent: () => ({
    type: "layout",
    attrs: { variant: "test-missing-layout-ids" },
    content: [
      {
        type: "section",
        attrs: { role: "test" },
        content: [createBlankLayer()],
      },
    ],
  }),
  section: {
    label: "Test section",
    addLabel: "Add test section",
    create: () => ({
      type: "section",
      attrs: { role: "test" },
      content: [createBlankLayer()],
    }),
  },
} satisfies LayoutDefinition;

const placeholderLayoutDefinition = {
  id: "test-layout-placeholders",
  title: "Layout placeholders",
  description: "Layout-owned placeholder fixture",
  icon: Tabs,
  placeholders: {
    test_layout_field: "Owned by the layout",
  },
  createContent: () => ({
    type: "layout",
    attrs: { variant: "test-layout-placeholders" },
    content: [{ type: "section", content: [createBlankLayer()] }],
  }),
} satisfies LayoutDefinition;

const testLayoutRegistry = createLayoutRegistry([
  ...builtInLayoutDefinitions,
  missingIdsLayoutDefinition,
  placeholderLayoutDefinition,
]);
const EMPTY_IDENTITY_REWRITES = Object.freeze({
  getByNodeType: () => undefined,
  hasNodeType: (nodeType: string) => nodeType === "test_block",
});

const TestBlockNode = Node.create({
  name: "test_block",
  group: "block assessment_question",
  atom: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-id"),
        renderHTML: (attrs: { id?: unknown }) =>
          typeof attrs.id === "string" ? { "data-id": attrs.id } : {},
      },
      horizontalAlignment: { default: "left" },
      data: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-test-block]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-test-block": "" }];
  },
});

const TestSectionArrangementNode = Node.create({
  name: "test_section_arrangement",
  group: SECTION_ARRANGEMENT_CONTENT,
  content: "paragraph+",

  parseHTML() {
    return [{ tag: "div[data-test-section-arrangement]" }];
  },

  renderHTML() {
    return ["div", { "data-test-section-arrangement": "" }, 0];
  },
});

function makeEditor() {
  return new Editor({
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      ExtendedParagraph,
      LayoutAuthoringNode,
      SectionAuthoringNode.extend({
        content: "layer+ | (accordion_section_title accordion_section_panel)",
      }),
      AccordionSectionTitleNode,
      AccordionSectionPanelNode.extend({ content: "layer+" }),
      LayerNode,
      TestSectionArrangementNode,
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
    ],
  });
}

function makeCourseEditor(
  content: JSONContent[],
  options: { readonly layeredRegions?: boolean } = {},
) {
  return new Editor({
    extensions: [
      DocumentNode,
      StarterKit.configure({
        document: false,
        paragraph: false,
        undoRedo: false,
      }),
      ExtendedParagraph,
      CourseDocumentNode,
      createCourseSectionNode(),
      SurfaceNode,
      options.layeredRegions ? RegionNode.extend({ content: "layer+" }) : RegionNode,
      LayoutAuthoringNode,
      SectionAuthoringNode.extend({
        content: "layer+ | (accordion_section_title accordion_section_panel)",
      }),
      AccordionSectionTitleNode,
      AccordionSectionPanelNode.extend({ content: "layer+" }),
      LayerNode,
      TestBlockNode,
      TestSectionArrangementNode,
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surface00001", variant: "page-default" },
              content,
            },
          ],
        },
      ],
    },
  });
}

function block(id: string): JSONContent {
  return { type: "test_block", attrs: { id } };
}

function section(id: string, content: JSONContent[]): JSONContent {
  return {
    type: "section",
    attrs: { id, role: "column" },
    content: [createLayerWithContent(content)],
  };
}

function layout(content: JSONContent[], options: Record<string, unknown> = {}) {
  return {
    type: "layout",
    attrs: {
      id: createEmbeddedNodeId(),
      variant: "columns",
      options: { columns: content.length, ...options },
    },
    content,
  };
}

function nodePos(editor: Editor, type: string, id?: string): number {
  let found: number | null = null;

  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name !== type) return true;
    if (id !== undefined && node.attrs["id"] !== id) return true;
    found = pos;
    return false;
  });

  if (found === null) {
    throw new Error(`Could not find ${type}${id ? `:${id}` : ""}`);
  }

  return found;
}

function layoutAt(editor: Editor, layoutIndex = 0): JSONContent {
  const surface = editor.getJSON().content?.[0]?.content?.[0] as JSONContent | undefined;
  const layouts = (surface?.content ?? []).filter((node) => node.type === "layout");
  const layoutNode = layouts[layoutIndex];
  if (!layoutNode) throw new Error(`Could not find layout:${layoutIndex}`);
  return layoutNode;
}

function surfaceChildren(editor: Editor): JSONContent[] {
  const surface = editor.getJSON().content?.[0]?.content?.[0] as JSONContent | undefined;
  return surface?.content ?? [];
}

function sectionIds(layoutNode: JSONContent): string[] {
  return (layoutNode.content ?? [])
    .map((node) => node.attrs?.["id"])
    .filter((id): id is string => typeof id === "string");
}

function sectionBlockIds(sectionNode: JSONContent): string[] {
  return walk(sectionNode)
    .filter((node) => node.type === "test_block")
    .map((node) => node.attrs?.["id"])
    .filter((id): id is string => typeof id === "string");
}

function walk(root: JSONContent): JSONContent[] {
  return [root, ...(root.content?.flatMap(walk) ?? [])];
}

function expectLayoutAndSectionIds(node: JSONContent | null | undefined) {
  expect(node?.attrs?.["id"]).toEqual(expect.stringMatching(/^[0-9A-Z_a-z-]{12}$/));
  for (const child of node?.content ?? []) {
    if (child.type !== "section") continue;
    expect(child.attrs?.["id"]).toEqual(expect.stringMatching(/^[0-9A-Z_a-z-]{12}$/));
  }
}

describe("layout command templates", () => {
  it("does not create removed placeholder layout templates", () => {
    const editor = makeEditor();

    expect(createLayoutTemplate(editor.schema, "basic", testLayoutRegistry)).toBeNull();
    expect(createLayoutTemplate(editor.schema, "columns", testLayoutRegistry)).toBeNull();
    expect(createLayoutTemplate(editor.schema, "media", testLayoutRegistry)).toBeNull();
    editor.destroy();
  });

  it("creates a tabs layout with section-backed panels", () => {
    const editor = makeEditor();

    const template = createLayoutTemplate(editor.schema, "tabs", testLayoutRegistry, {
      variant: "pills",
      label: "Lesson sections",
      tabs: 2,
      labels: ["Overview", "Practice"],
    });

    expect(template?.toJSON()).toMatchObject({
      type: "layout",
      attrs: {
        variant: "tabs",
        options: { variant: "pills", label: "Lesson sections" },
      },
      content: [
        {
          type: "section",
          attrs: {
            role: "tab-panel",
            label: "Overview",
            options: { label: "Overview" },
          },
          content: [{ type: "layer", content: [{ type: "paragraph" }] }],
        },
        {
          type: "section",
          attrs: {
            role: "tab-panel",
            label: "Practice",
            options: { label: "Practice" },
          },
        },
      ],
    });
    expectLayoutAndSectionIds(template?.toJSON());
    editor.destroy();
  });

  it("creates an accordion layout with section-backed panels", () => {
    const editor = makeEditor();

    const template = createLayoutTemplate(editor.schema, "accordion", testLayoutRegistry, {
      variant: "borderless",
      allowMultiple: true,
      label: "Topics",
      sections: 2,
      labels: ["Before class", "After class"],
    });

    expect(template?.toJSON()).toMatchObject({
      type: "layout",
      attrs: {
        variant: "accordion",
        options: {
          variant: "borderless",
          allowMultiple: true,
          label: "Topics",
        },
      },
      content: [
        {
          type: "section",
          attrs: {
            role: "accordion-panel",
            options: { defaultOpen: true },
          },
          content: [
            {
              type: "accordion_section_title",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Before class" }],
                },
              ],
            },
            {
              type: "accordion_section_panel",
              content: [{ type: "layer", content: [{ type: "paragraph" }] }],
            },
          ],
        },
        {
          type: "section",
          attrs: {
            role: "accordion-panel",
            options: { defaultOpen: false },
          },
          content: [
            {
              type: "accordion_section_title",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "After class" }],
                },
              ],
            },
            {
              type: "accordion_section_panel",
              content: [{ type: "layer", content: [{ type: "paragraph" }] }],
            },
          ],
        },
      ],
    });
    expectLayoutAndSectionIds(template?.toJSON());
    editor.destroy();
  });

  it("rejects layout templates missing stable layout or section ids", () => {
    const editor = makeEditor();

    expect(
      createLayoutTemplate(editor.schema, "test-missing-layout-ids", testLayoutRegistry),
    ).toBeNull();

    editor.destroy();
  });
});

describe("bounded Section vertical position commands", () => {
  it("updates an active handoff Section while preserving attrs and content", () => {
    const editor = makeCourseEditor(
      [
        {
          type: "region",
          attrs: { id: "region000001" },
          content: [
            createLayerWithContent([
              {
                type: "layout",
                attrs: { id: "layout-tabs1", variant: "tabs" },
                content: [
                  {
                    type: "section",
                    attrs: { id: "section00001", role: "tab-panel", label: "Overview" },
                    content: [
                      createLayerWithContent([
                        {
                          type: "test_block",
                          attrs: { id: "block-a", horizontalAlignment: "right" },
                        },
                      ]),
                    ],
                  },
                ],
              },
            ]),
          ],
        },
      ],
      { layeredRegions: true },
    );
    const sectionPos = nodePos(editor, "section", "section00001");

    expect(
      setLayoutSectionVerticalPositionAt(
        editor,
        sectionPos,
        "middle",
        builtInBlockRegistry,
        testLayoutRegistry,
      ),
    ).toBe(true);
    expect(editor.state.doc.nodeAt(sectionPos)?.attrs).toMatchObject({
      id: "section00001",
      label: "Overview",
      role: "tab-panel",
      verticalPosition: "middle",
    });
    expect(editor.state.doc.nodeAt(sectionPos)?.firstChild?.firstChild?.attrs).toMatchObject({
      horizontalAlignment: "right",
      id: "block-a",
    });

    const tr = setLayoutSectionVerticalPositionInTransaction(
      editor.state.tr,
      sectionPos,
      "bottom",
      builtInBlockRegistry,
      testLayoutRegistry,
    );
    expect(tr?.doc.nodeAt(sectionPos)?.attrs["verticalPosition"]).toBe("bottom");
    expect(editor.state.doc.nodeAt(sectionPos)?.attrs["verticalPosition"]).toBe("middle");

    editor.destroy();
  });

  it("rejects natural-flow, stale, invalid, and no-op Section writes", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: { id: "layout-tabs1", variant: "tabs" },
        content: [section("section-aaaa", [block("block-a")])],
      },
    ]);
    const sectionPos = nodePos(editor, "section", "section-aaaa");

    expect(
      setLayoutSectionVerticalPositionAt(
        editor,
        sectionPos,
        "middle",
        builtInBlockRegistry,
        testLayoutRegistry,
      ),
    ).toBe(false);
    expect(
      setLayoutSectionVerticalPositionAt(
        editor,
        999,
        "middle",
        builtInBlockRegistry,
        testLayoutRegistry,
      ),
    ).toBe(false);
    expect(
      setLayoutSectionVerticalPositionAt(
        editor,
        sectionPos,
        "stretch",
        builtInBlockRegistry,
        testLayoutRegistry,
      ),
    ).toBe(false);

    const boundedEditor = makeCourseEditor([
      {
        type: "region",
        attrs: { id: "region-a" },
        content: [
          {
            type: "layout",
            attrs: { id: "layout-tabs1", variant: "tabs" },
            content: [section("section-bbbb", [block("block-b")])],
          },
        ],
      },
    ]);
    expect(
      setLayoutSectionVerticalPositionAt(
        boundedEditor,
        nodePos(boundedEditor, "section", "section-bbbb"),
        "top",
        builtInBlockRegistry,
        testLayoutRegistry,
      ),
    ).toBe(false);

    editor.destroy();
    boundedEditor.destroy();
  });
});

describe("layout definition registry", () => {
  it("keeps placeholder copy on the owning layout definition", () => {
    const editor = makeEditor();
    const { doc } = editor.state;
    expect(
      testLayoutRegistry.resolvePlaceholder("test-layout-placeholders", "test_layout_field", {
        editor,
        node: doc.firstChild ?? doc,
        pos: 0,
        ancestor: doc,
        depth: 0,
        $pos: doc.resolve(0),
      }),
    ).toBe("Owned by the layout");
    editor.destroy();
  });

  it("resolves the built-in layout definitions by id", () => {
    expect(testLayoutRegistry.getById("basic")).toBeUndefined();
    expect(testLayoutRegistry.getById("columns")).toBeUndefined();
    expect(testLayoutRegistry.getById("media")).toBeUndefined();
    expect(testLayoutRegistry.getById("timeline")).toBeUndefined();
    expect(testLayoutRegistry.getById("tabs")).toMatchObject({
      id: "tabs",
      nodeType: "layout",
      title: "Tabs",
      quickMenu: {
        attr: "options",
        controls: [{ kind: "select", name: "variant" }],
      },
      settingsSheet: {
        nodeType: "layout",
        attr: "options",
        title: "Tabs settings",
      },
      section: {
        label: "Tab",
        addLabel: "Add tab",
        settingsSheet: {
          nodeType: "section",
          attr: "options",
          title: "Tab settings",
        },
      },
    });
    expect(testLayoutRegistry.getById("accordion")).toMatchObject({
      id: "accordion",
      nodeType: "layout",
      title: "Accordion",
      quickMenu: {
        attr: "options",
        controls: expect.arrayContaining([
          expect.objectContaining({ kind: "boolean", name: "allowMultiple" }),
        ]),
      },
      settingsSheet: {
        nodeType: "layout",
        attr: "options",
        title: "Accordion settings",
      },
      section: {
        label: "Accordion section",
        addLabel: "Add section",
        settingsSheet: {
          nodeType: "section",
          attr: "options",
          title: "Accordion section settings",
        },
      },
    });
  });
});

describe("layout section reorder commands", () => {
  it("rejects appended sections missing stable ids", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: {
          id: "invalid-sect",
          variant: "test-missing-layout-ids",
        },
        content: [
          {
            type: "section",
            attrs: { id: "section-aaaa", role: "test" },
            content: [createBlankLayer()],
          },
        ],
      },
    ]);
    const before = editor.getJSON();

    expect(
      appendLayoutSectionAt(editor, nodePos(editor, "layout", "invalid-sect"), testLayoutRegistry),
    ).toBe(false);
    expect(editor.getJSON()).toEqual(before);

    editor.destroy();
  });

  it("rejects appending sections to layouts without stable ids", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: { variant: "tabs", options: { variant: "default" } },
        content: [
          {
            type: "section",
            attrs: {
              id: "section-aaaa",
              role: "tab-panel",
              options: { label: "Tab 1" },
            },
            content: [createBlankLayer()],
          },
        ],
      },
    ]);
    const layoutPos = nodePos(editor, "layout");
    const before = editor.getJSON();

    expect(canAppendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(false);
    expect(appendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(false);
    expect(editor.getJSON()).toEqual(before);

    editor.destroy();
  });

  it("appends tabs through the tabs layout definition", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: {
          id: "layout-tabs1",
          variant: "tabs",
          options: { variant: "default" },
        },
        content: [
          {
            type: "section",
            attrs: {
              id: "tab-a",
              role: "tab-panel",
              options: { label: "Tab 1" },
            },
            content: [createBlankLayer()],
          },
          {
            type: "section",
            attrs: {
              id: "tab-b",
              role: "tab-panel",
              options: { label: "Tab 2" },
            },
            content: [createBlankLayer()],
          },
        ],
      },
    ]);

    const layoutPos = nodePos(editor, "layout", "layout-tabs1");

    expect(canAppendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(true);
    expect(appendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(true);

    const tabs = layoutAt(editor);
    expect(tabs.content).toHaveLength(3);
    expect(tabs.content?.[2]).toMatchObject({
      type: "section",
      attrs: {
        role: "tab-panel",
        label: "Tab 3",
        options: { label: "Tab 3" },
      },
      content: [{ type: "layer", content: [{ type: "paragraph" }] }],
    });
    expect(tabs.content?.[2]?.attrs?.["id"]).toEqual(expect.stringMatching(/^[0-9A-Z_a-z-]{12}$/));
    expect(resolveCourseSelectionFacts(editor.state.selection).selectionMode).not.toBe(
      CourseSelectionMode.NodeSelection,
    );

    editor.destroy();
  });

  it.each([
    { layoutId: "paginated", options: { pages: 1 }, role: "page" },
    { layoutId: "accordion", options: { sections: 1 }, role: "accordion-panel" },
  ])("appends a fresh Layer through the $layoutId definition", ({ layoutId, options, role }) => {
    const definition = testLayoutRegistry.getById(layoutId);
    if (!definition) throw new Error(`Missing ${layoutId} definition`);
    const initial = definition.createContent({ options });
    const originalIds = new Set(
      walk(initial)
        .map((node) => node.attrs?.["id"])
        .filter((id): id is string => typeof id === "string"),
    );
    const editor = makeCourseEditor([initial]);
    const layoutPos = nodePos(editor, "layout", requireArrangementFixture(readLayoutId(initial)));

    expect(appendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(true);

    const addedSection = layoutAt(editor).content?.[1];
    const physicalSlot =
      layoutId === "accordion"
        ? addedSection?.content?.find((node) => node.type === "accordion_section_panel")
        : addedSection;
    const layer = physicalSlot?.content?.[0];
    const paragraph = layer?.content?.[0];
    expect(addedSection?.attrs?.["role"]).toBe(role);
    expect(layer).toMatchObject({ type: "layer", content: [{ type: "paragraph" }] });

    const addedIds = [
      addedSection?.attrs?.["id"],
      ...(layoutId === "accordion" ? [physicalSlot?.attrs?.["id"]] : []),
      layer?.attrs?.["id"],
      paragraph?.attrs?.["id"],
    ];
    expect(addedIds).toEqual(addedIds.map(() => expect.stringMatching(/^[0-9A-Z_a-z-]{12}$/)));
    expect(addedIds.some((id) => typeof id === "string" && originalIds.has(id))).toBe(false);

    editor.destroy();
  });

  it("does not preserve a stale object selection when appending a tab", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: {
          id: "layout-tabs1",
          variant: "tabs",
          options: { variant: "default" },
        },
        content: [
          {
            type: "section",
            attrs: {
              id: "tab-a",
              role: "tab-panel",
              options: { label: "Tab 1" },
            },
            content: [createBlankLayer()],
          },
        ],
      },
    ]);
    const layoutPos = nodePos(editor, "layout", "layout-tabs1");
    const tr = editor.state.tr;
    expect(setNodeSelectionInTransaction(tr, layoutPos)).toBe(true);
    editor.view.dispatch(tr);

    expect(appendLayoutSectionAt(editor, layoutPos, testLayoutRegistry)).toBe(true);

    const facts = resolveCourseSelectionFacts(editor.state.selection);
    expect(facts.selectionMode).toBe(CourseSelectionMode.TextCaret);
    expect(editor.state.selection.from).toBeGreaterThan(
      nodePos(editor, "section", requireArrangementFixture(sectionIds(layoutAt(editor))[1])),
    );

    editor.destroy();
  });

  it("duplicates a whole layout with fresh layout and section ids", () => {
    const sourceLayer = createLayerWithContent([block("a")]);
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: {
          id: "layout-alpha",
          variant: "tabs",
          options: { variant: "default" },
        },
        content: [
          {
            type: "section",
            attrs: {
              id: "section-aaaa",
              role: "tab-panel",
              options: { label: "Tab 1" },
            },
            content: [sourceLayer],
          },
        ],
      },
    ]);

    expect(
      duplicateLayoutAt(editor, nodePos(editor, "layout", "layout-alpha"), EMPTY_IDENTITY_REWRITES),
    ).toBe(true);

    const children = surfaceChildren(editor);
    expect(children).toHaveLength(2);
    expect(children[0]?.attrs?.["id"]).toBe("layout-alpha");
    expect(children[1]?.type).toBe("layout");
    expect(children[1]?.attrs?.["id"]).not.toBe("layout-alpha");
    expect(children[1]?.attrs).toMatchObject({
      variant: "tabs",
      options: { variant: "default" },
    });
    expect(children[1]?.content?.[0]?.attrs?.["id"]).not.toBe("section-aaaa");
    expect(children[1]?.content?.[0]?.content?.[0]?.attrs?.["id"]).not.toBe(
      sourceLayer.attrs?.["id"],
    );
    expect(children[1]?.content?.[0]?.content?.[0]?.content?.[0]?.attrs?.["id"]).not.toBe("a");

    editor.destroy();
  });

  it("duplicates a section with fresh section and child block ids", () => {
    const editor = makeCourseEditor([
      layout([section("section-aaaa", [block("a")]), section("section-bbbb", [block("b")])]),
    ]);

    expect(
      duplicateLayoutSectionAt(
        editor,
        nodePos(editor, "section", "section-aaaa"),
        EMPTY_IDENTITY_REWRITES,
      ),
    ).toBe(true);

    const sections = layoutAt(editor).content ?? [];
    expect(sections).toHaveLength(3);
    expect(sections[0]?.attrs?.["id"]).toBe("section-aaaa");
    expect(sections[1]?.attrs?.["id"]).not.toBe("section-aaaa");
    expect(sections[2]?.attrs?.["id"]).toBe("section-bbbb");

    editor.destroy();
  });

  it("duplicates a nested Block through the supplied mounted capability operation once", () => {
    const editor = makeCourseEditor([
      layout([
        section("section-aaaa", [
          {
            type: "test_block",
            attrs: { id: "block-a", data: { nodeRef: "block-a" } },
          },
        ]),
      ]),
    ]);
    const rewrite = vi.fn(({ content, nodeIdChanges }) => ({
      ...content,
      attrs: {
        ...content.attrs,
        data: {
          nodeRef: nodeIdChanges.get(content.attrs?.["data"]?.nodeRef),
          repairedBy: "mounted-capability",
        },
      },
    }));
    const identityRewrites = Object.freeze({
      getByNodeType: (nodeType: string) => (nodeType === "test_block" ? rewrite : undefined),
      hasNodeType: (nodeType: string) => nodeType === "test_block",
    });

    expect(duplicateLayoutAt(editor, nodePos(editor, "layout"), identityRewrites)).toBe(true);

    const layouts = surfaceChildren(editor).filter((node) => node.type === "layout");
    const clonedBlock = layouts[1]?.content?.[0]?.content?.[0]?.content?.[0];
    expect(rewrite).toHaveBeenCalledOnce();
    expect(clonedBlock?.attrs?.["id"]).not.toBe("block-a");
    expect(clonedBlock?.attrs?.["data"]).toEqual({
      nodeRef: clonedBlock?.attrs?.["id"],
      repairedBy: "mounted-capability",
    });

    editor.destroy();
  });

  it("duplicates a nested Block through the mounted capability when duplicating one Section", () => {
    const editor = makeCourseEditor([
      layout([
        section("section-aaaa", [
          {
            type: "test_block",
            attrs: { id: "block-a", data: { nodeRef: "block-a" } },
          },
        ]),
        section("section-bbbb", [block("b")]),
      ]),
    ]);
    const rewrite = vi.fn(({ content, nodeIdChanges }) => ({
      ...content,
      attrs: {
        ...content.attrs,
        data: { nodeRef: nodeIdChanges.get(content.attrs?.["data"]?.nodeRef) },
      },
    }));
    const identityRewrites = Object.freeze({
      getByNodeType: (nodeType: string) => (nodeType === "test_block" ? rewrite : undefined),
      hasNodeType: (nodeType: string) => nodeType === "test_block",
    });

    expect(
      duplicateLayoutSectionAt(
        editor,
        nodePos(editor, "section", "section-aaaa"),
        identityRewrites,
      ),
    ).toBe(true);

    const clonedBlock = layoutAt(editor).content?.[1]?.content?.[0]?.content?.[0];
    expect(rewrite).toHaveBeenCalledOnce();
    expect(clonedBlock?.attrs?.["id"]).not.toBe("block-a");
    expect(clonedBlock?.attrs?.["data"]?.nodeRef).toBe(clonedBlock?.attrs?.["id"]);

    editor.destroy();
  });

  it("exposes an identity rewrite invariant without mutating the editor", () => {
    const editor = makeCourseEditor([layout([section("section-aaaa", [block("block-a")])])]);
    const before = editor.getJSON();
    const identityRewrites = Object.freeze({
      getByNodeType: (nodeType: string) =>
        nodeType === "test_block"
          ? ({ content }: { content: JSONContent }) => ({ ...content, type: "paragraph" })
          : undefined,
      hasNodeType: (nodeType: string) => nodeType === "test_block",
    });

    expect(() => duplicateLayoutAt(editor, nodePos(editor, "layout"), identityRewrites)).toThrow(
      /Content identity rewrite for "test_block" changed a node type/,
    );
    expect(editor.getJSON()).toEqual(before);

    editor.destroy();
  });

  it("deletes a whole layout and all contained authored content", () => {
    const editor = makeCourseEditor([
      {
        type: "layout",
        attrs: { id: "layout-alpha", variant: "tabs" },
        content: [section("section-aaaa", [block("a")])],
      },
    ]);

    expect(deleteLayoutAt(editor, nodePos(editor, "layout", "layout-alpha"))).toBe(true);
    expect(surfaceChildren(editor).map((node) => node.type)).toEqual(["paragraph"]);

    editor.destroy();
  });

  it("deletes a section and removes the layout when it was the final section", () => {
    const editor = makeCourseEditor([
      layout([section("section-aaaa", [block("a")]), section("section-bbbb", [block("b")])]),
      {
        type: "layout",
        attrs: { id: "layout-alone", variant: "tabs" },
        content: [section("section-cccc", [block("c")])],
      },
    ]);

    expect(deleteLayoutSectionAt(editor, nodePos(editor, "section", "section-aaaa"))).toBe(true);
    expect(sectionIds(layoutAt(editor))).toEqual(["section-bbbb"]);

    expect(deleteLayoutSectionAt(editor, nodePos(editor, "section", "section-cccc"))).toBe(true);
    expect(surfaceChildren(editor).filter((node) => node.type === "layout")).toHaveLength(1);

    editor.destroy();
  });

  it("refuses a malformed layout ID before reordering or dispatching", () => {
    const columns = layout([
      section("section-aaaa", [block("a")]),
      section("section-bbbb", [block("b")]),
    ]);
    const editor = makeCourseEditor([{ ...columns, attrs: { ...columns.attrs, id: "invalid" } }]);
    const before = editor.state;
    const dispatch = vi.spyOn(editor.view, "dispatch");
    const source = nodePos(editor, "section", "section-aaaa");
    const target = nodePos(editor, "layout", "invalid");
    expect(reorderLayoutSectionAt(editor, source, target, 1)).toBe(false);
    expect(canReorderLayoutSectionAt(editor, source, target, 1)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
    expect(editor.state).toBe(before);
    editor.destroy();
  });

  it("reorders sections inside one layout and preserves ids, content, and attrs", () => {
    const editor = makeCourseEditor([
      layout(
        [
          section("section-aaaa", [block("a")]),
          section("section-bbbb", [block("b")]),
          section("section-cccc", [block("c")]),
        ],
        { gap: "wide" },
      ),
    ]);

    expect(
      reorderLayoutSectionAt(
        editor,
        nodePos(editor, "section", "section-aaaa"),
        nodePos(editor, "layout"),
        2,
      ),
    ).toBe(true);

    const reordered = layoutAt(editor);
    expect(reordered.attrs).toMatchObject({
      variant: "columns",
      options: { columns: 3, gap: "wide" },
    });
    expect(sectionIds(reordered)).toEqual(["section-bbbb", "section-cccc", "section-aaaa"]);
    expect((reordered.content ?? []).map(sectionBlockIds)).toEqual([["b"], ["c"], ["a"]]);

    editor.destroy();
  });

  it("rejects moving a section outside its owning layout", () => {
    const editor = makeCourseEditor([
      layout([section("section-aaaa", [block("a")])]),
      layout([section("section-bbbb", [block("b")])]),
    ]);
    const before = editor.getJSON();
    const sourceSectionPos = nodePos(editor, "section", "section-aaaa");
    const targetLayoutPos = (() => {
      let count = 0;
      let found: number | null = null;

      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "layout") return true;
        count += 1;
        if (count === 2) {
          found = pos;
          return false;
        }
        return true;
      });

      if (found === null) throw new Error("Could not find second layout");
      return found;
    })();

    expect(reorderLayoutSectionAt(editor, sourceSectionPos, targetLayoutPos, 0)).toBe(false);
    expect(editor.getJSON()).toEqual(before);

    editor.destroy();
  });

  it("does not create grid columns while reordering sections", () => {
    const editor = makeCourseEditor([
      layout([section("section-aaaa", [block("a")]), section("section-bbbb", [block("b")])]),
    ]);

    expect(
      reorderLayoutSectionAt(
        editor,
        nodePos(editor, "section", "section-bbbb"),
        nodePos(editor, "layout"),
        0,
      ),
    ).toBe(true);

    expect(JSON.stringify(editor.getJSON())).not.toContain("columnWidths");
    expect(sectionIds(layoutAt(editor))).toEqual(["section-bbbb", "section-aaaa"]);

    editor.destroy();
  });

  it("enforces generic feature-owned section policy on duplicate, delete, and reorder without layout-id dispatch", () => {
    const pinnedFirstLayoutDefinition = {
      id: "test-pinned-first-layout",
      title: "Pinned first layout",
      description: "Custom layout with feature-owned section policy",
      icon: Tabs,
      createContent: () => ({
        type: "layout",
        attrs: { id: "pinnedlayout", variant: "test-pinned-first-layout" },
        content: [
          {
            type: "section",
            attrs: { id: "pinnedanchor", role: "anchor" },
            content: [createLayerWithContent([block("anchor-block")])],
          },
          {
            type: "section",
            attrs: { id: "pinned-item1", role: "item" },
            content: [createLayerWithContent([block("item-block-1")])],
          },
          {
            type: "section",
            attrs: { id: "pinned-item2", role: "item" },
            content: [createLayerWithContent([block("item-block-2")])],
          },
        ],
      }),
      section: {
        label: "Item",
        addLabel: "Add item",
        policy: {
          canDuplicate: ({ section: candidate }) => candidate.attrs["role"] !== "anchor",
          canDelete: ({ section: candidate }) => candidate.attrs["role"] !== "anchor",
          canMove: ({ section: candidate }) => candidate.attrs["role"] !== "anchor",
          canReorder: ({ targetIndex }) => targetIndex > 0,
        },
        create: () => ({
          type: "section",
          attrs: { id: createEmbeddedNodeId(), role: "item" },
          content: [createBlankLayer()],
        }),
      },
    } satisfies LayoutDefinition;

    const customRegistry = createLayoutRegistry([
      ...builtInLayoutDefinitions,
      pinnedFirstLayoutDefinition,
    ]);
    const editor = makeCourseEditor([pinnedFirstLayoutDefinition.createContent()]);
    const layoutPos = nodePos(editor, "layout", "pinnedlayout");
    const anchorPos = nodePos(editor, "section", "pinnedanchor");
    const item1Pos = nodePos(editor, "section", "pinned-item1");
    const item2Pos = nodePos(editor, "section", "pinned-item2");
    const before = editor.getJSON();

    expect(
      duplicateLayoutSectionAt(editor, anchorPos, EMPTY_IDENTITY_REWRITES, customRegistry),
    ).toBe(false);
    expect(deleteLayoutSectionAt(editor, anchorPos, customRegistry)).toBe(false);
    expect(reorderLayoutSectionAt(editor, anchorPos, layoutPos, 2, customRegistry)).toBe(false);
    expect(reorderLayoutSectionAt(editor, item2Pos, layoutPos, 0, customRegistry)).toBe(false);
    expect(
      reorderLayoutSectionInTransaction(editor.state.tr, item2Pos, layoutPos, 0, customRegistry),
    ).toBeNull();
    expect(editor.getJSON()).toEqual(before);

    expect(
      reorderLayoutSectionInTransaction(editor.state.tr, item2Pos, layoutPos, 1, customRegistry),
    ).not.toBeNull();
    expect(reorderLayoutSectionAt(editor, item2Pos, layoutPos, 1, customRegistry)).toBe(true);
    expect(sectionIds(layoutAt(editor))).toEqual(["pinnedanchor", "pinned-item2", "pinned-item1"]);

    expect(
      duplicateLayoutSectionAt(
        editor,
        nodePos(editor, "section", "pinned-item1"),
        EMPTY_IDENTITY_REWRITES,
        customRegistry,
      ),
    ).toBe(true);
    expect(sectionIds(layoutAt(editor))).toHaveLength(4);

    expect(
      deleteLayoutSectionAt(editor, nodePos(editor, "section", "pinned-item2"), customRegistry),
    ).toBe(true);
    expect(sectionIds(layoutAt(editor))).toHaveLength(3);
    expect(sectionIds(layoutAt(editor))[0]).toBe("pinnedanchor");
    expect(item1Pos).toBeGreaterThan(anchorPos);

    editor.destroy();
  });
});

function readLayoutId(node: JSONContent): string | undefined {
  const id: unknown = node.attrs?.["id"];
  return typeof id === "string" ? id : undefined;
}
