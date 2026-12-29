import { Editor, type AnyExtension, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "vite-plus/test/browser/context";
import { createElement } from "react";
import { afterEach, expect, it } from "vite-plus/test";

import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { resolveScaffoldCapabilities } from "@/composition/model/resolved-scaffold-capabilities";
import { createDocumentAuthoringExtension } from "@/document/authoring/document-authoring-extension";
import {
  validateLayerContext,
  validateLayerIdentities,
} from "@/document/model/layers/layer-validation";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { CourseDocumentNode, createCourseSectionNode, DocumentNode } from "@/document/model/nodes";
import { LayerNode } from "@/document/model/layers/layer-node";
import {
  CellAuthoringNode,
  GridAuthoringNode,
} from "@/editor/arrangements/grid/authoring/grid-nodes";
import { CellRuntimeNode, GridRuntimeNode } from "@/editor/arrangements/grid/runtime/grid-nodes";
import {
  AccordionSectionPanelNode,
  AccordionSectionTitleNode,
} from "@/editor/arrangements/layout/accordion/accordion-section-nodes";
import { createBuiltInLayoutAuthoringTestNodes } from "@/editor/arrangements/layout/tests/authoring-fixtures";
import { createBuiltInLayoutRuntimeTestNodes } from "@/editor/arrangements/layout/tests/runtime-fixtures";
import { builtInLayoutRegistry } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import { createEmptyInsertionRowExtension } from "@/editor/suggestions/empty-row/EmptyInsertionRowExtension";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createScaffoldTextAlignExtension } from "@/editor/rich-text/model/text-alignment";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { RegionNode } from "@/editor/surfaces/model/nodes/region-node";
import { SurfaceNode } from "@/editor/surfaces/model/nodes/surface-node";
import { surfaceAssessmentQuestionSchemaExtensions } from "@/editor/testing/surface-assessment-schema-extensions";
import { createTestNodeIdentityExtension } from "@/editor/testing";

const { layoutNode: LayoutRuntimeNode, sectionNode: SectionRuntimeNode } =
  createBuiltInLayoutRuntimeTestNodes();

const { layoutNode: LayoutAuthoringNode, sectionNode: SectionAuthoringNode } =
  createBuiltInLayoutAuthoringTestNodes();

const editors: Editor[] = [];
const coreCapabilities = resolveScaffoldCapabilities({
  blockCapabilities: builtInBlockRegistry.definitions.map((definition) => ({ definition })),
  layoutDefinitions: builtInLayoutRegistry.definitions,
  surfaceDefinitions: builtInSurfaceVariantRegistry.definitions,
});
function makeEditor({ editable, layout }: { editable: boolean; layout: JSONContent }): Editor {
  const arrangementExtensions: AnyExtension[] = editable
    ? [
        createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
        GridAuthoringNode,
        CellAuthoringNode,
        LayoutAuthoringNode,
        SectionAuthoringNode,
        createEmptyInsertionRowExtension({
          blockDefinitions: builtInBlockRegistry,
          layoutDefinitions: builtInLayoutRegistry,
          surfaceVariants: builtInSurfaceVariantRegistry,
        }),
      ]
    : [GridRuntimeNode, CellRuntimeNode, LayoutRuntimeNode, SectionRuntimeNode];
  const editor = new Editor({
    editable,
    extensions: [
      createTestNodeIdentityExtension(),
      createScaffoldCapabilitiesStorageExtension(coreCapabilities),
      ...(editable ? [createDocumentAuthoringExtension(coreCapabilities.documentTree)] : []),
      DocumentNode,
      StarterKit.configure({
        document: false,
        paragraph: false,
        undoRedo: false,
      }),
      ExtendedParagraph,
      createScaffoldTextAlignExtension(["paragraph"]),
      CourseDocumentNode,
      createCourseSectionNode(),
      SurfaceNode,
      ...surfaceAssessmentQuestionSchemaExtensions,
      RegionNode,
      LayerNode,
      AccordionSectionTitleNode,
      AccordionSectionPanelNode,
      ...arrangementExtensions,
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: { id: "courseTab001", mode: "page" },
          content: [
            {
              type: "surface",
              attrs: {
                id: "surfaceTab01",
                variant: "page-default",
              },
              content: [layout],
            },
          ],
        },
      ],
    },
  });
  editor.state.doc.check();
  expect(validateLayerIdentities(editor.state.doc)).toEqual([]);
  expect(
    validateLayerContext({
      document: editor.state.doc,
      blockDefinitions: coreCapabilities.blocks.registry,
      layoutDefinitions: coreCapabilities.layouts.registry,
    }),
  ).toEqual([]);
  editors.push(editor);
  return editor;
}

afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
});
const mixed = [
  "مرحبا بالعالم (API-42) שלום",
  "שלום (API-42) مرحبا بالعالم",
  "API-42 (مرحبا بالعالم) שלום",
];
const expanded = "⟦Àñ éẋþàñðéð çöñţŕöļ ļàƀéļ — àðð àñöţĥéŕ ļéššöñ šéçţîöñ⟧";
const layout = {
  type: "layout",
  attrs: { id: "layoutTab001", variant: "tabs", options: { label: "Lesson sections" } },
  content: mixed.map((label, i) => ({
    type: "section",
    attrs: { id: "tab00000000" + (i + 1), role: "tab-panel", options: { label } },
    content: [
      {
        type: "layer",
        attrs: { id: "layerTab000" + (i + 2) },
        content: [
          ...mixed.map((text, j) => ({
            type: "paragraph",
            attrs: { id: "paraTab00" + i + "0" + j },
            content: [{ type: "text", text }],
          })),
        ],
      },
    ],
  })),
};

function requireElement<T>(element: T | undefined | null): T {
  if (element == null) throw new Error("Missing element in Tabs fixture");
  return element;
}

function expectFullyInStrip(control: HTMLElement, strip: Element) {
  const controlRect = control.getBoundingClientRect();
  const stripRect = strip.getBoundingClientRect();
  expect(controlRect.left).toBeGreaterThanOrEqual(stripRect.left - 1);
  expect(controlRect.right).toBeLessThanOrEqual(stripRect.right + 1);
  expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth + 1);
}

it.each([
  [true, undefined],
  [true, "rtl"],
  [true, "ltr"],
  [false, undefined],
  [false, "rtl"],
  [false, "ltr"],
] as const)("preserves mounted Tabs behavior (editable=%s, dir=%s)", async (editable, dir) => {
  const editor = makeEditor({ editable, layout });
  const initial = editor.getJSON();
  const { container } = render(
    createElement(
      "div",
      {
        lang: "ar",
        dir,
        style: { width: "240px" },
      },
      createAuthoringMovementTestRoot(editor, createElement(EditorContent, { editor })),
    ),
  );
  const tabs = await screen.findAllByRole("tab");
  expect(tabs).toHaveLength(3);
  const first = requireElement(tabs[0]);
  const middle = requireElement(tabs[1]);
  const last = requireElement(tabs[2]);
  const strip = requireElement(first.closest("[data-course-tabs-list]"));
  const rtl = dir === "rtl";
  expect(getComputedStyle(strip).direction).toBe(dir ?? "ltr");
  expect(first.getBoundingClientRect().x < middle.getBoundingClientRect().x).toBe(!rtl);
  expect(
    tabs.map((tab) => getComputedStyle(requireElement(tab.firstElementChild)).direction),
  ).toEqual(["rtl", "rtl", "ltr"]);

  const links = () =>
    tabs.map((tab) => {
      const panelId = requireElement(tab.getAttribute("aria-controls"));
      const panel = requireElement(document.getElementById(panelId));
      expect(panel).toHaveAttribute("aria-labelledby", tab.id);
      return [tab.id, panelId];
    });
  const originalLinks = links();
  expect(new Set(originalLinks.flat()).size).toBe(6);

  if (editable) {
    const paragraph = requireElement(container.querySelector('[role="tabpanel"]:not([hidden]) p'));
    const initialDirection = getComputedStyle(paragraph).direction;
    const initialAlignment = getComputedStyle(paragraph).textAlign;
    let position: number | undefined;
    editor.state.doc.descendants((node, pos) => {
      if (node.attrs["id"] === "paraTab00000") position = pos;
    });
    editor.view.focus();
    editor.commands.setTextSelection(requireElement(position) + 3);
    const caret = () => {
      const selection = requireElement(window.getSelection());
      expect(paragraph.contains(selection.focusNode)).toBe(true);
      return selection.focusOffset;
    };
    const start = caret();
    await userEvent.keyboard("{ArrowLeft}");
    expect(caret()).not.toBe(start);
    await userEvent.keyboard("{ArrowRight}");
    expect(caret()).toBe(start);
    // Cross the Latin run inside the mixed paragraph using native visual movement.
    const latin = "API-42";
    const runStart = requireElement(paragraph.textContent).indexOf(latin);
    expect(runStart).toBeGreaterThan(0);
    editor.commands.setTextSelection(requireElement(position) + 1 + runStart + 2);
    const inside = caret();
    expect(inside).toBe(runStart + 2);
    await userEvent.keyboard("{ArrowRight>6/}");
    const outside = caret();
    expect(outside < runStart || outside > runStart + latin.length).toBe(true);
    await userEvent.keyboard("{ArrowLeft>6/}");
    expect(caret()).toBe(inside);
    expect(getComputedStyle(paragraph).direction).toBe(initialDirection);
    expect(getComputedStyle(paragraph).textAlign).toBe(initialAlignment);
  }

  middle.focus();
  for (const [key, target] of [
    ["ArrowLeft", rtl ? last : first],
    ["ArrowLeft", rtl ? first : last],
    ["ArrowRight", rtl ? last : first],
    ["Home", first],
    ["End", last],
  ] as const) {
    await userEvent.keyboard(`{${key}}`);
    await waitFor(() => expect(target).toHaveFocus());
    expect(target).toHaveAttribute("tabindex", "0");
    expect(tabs.filter((tab) => tab.getAttribute("aria-selected") === "true")).toEqual([target]);
    expect(
      document.getElementById(requireElement(target.getAttribute("aria-controls"))),
    ).toBeVisible();
  }

  // Apply a CSS direction override to the strip to distinguish computed direction from host dir.
  requireElement(container.querySelector<HTMLElement>("[data-course-tabs-list]")).style.direction =
    rtl ? "ltr" : "rtl";
  await userEvent.keyboard("{ArrowRight}");
  await waitFor(() => expect(rtl ? first : middle).toHaveFocus());
  expect(tabs.filter((tab) => tab.getAttribute("aria-selected") === "true")).toEqual([
    rtl ? first : middle,
  ]);
  expect(editor.getJSON()).toEqual(initial);
  expect(links()).toEqual(originalLinks);

  // Simulate expanded display copy without editing the course document.
  const label = requireElement(first.querySelector(".sc-course-tabs__trigger-label"));
  label.textContent = expanded;
  last.focus();
  first.focus();
  expect(first).toHaveFocus();
  expect(first).toHaveAccessibleName(expanded);
  expectFullyInStrip(first, strip);
  if (editable) {
    const add = screen.getByRole("button", { name: "Add tab" });
    const copy = requireElement(
      Array.from(add.children).find((child) => child.textContent === "Add tab"),
    );
    copy.textContent = expanded;
    add.setAttribute("aria-label", expanded);
    last.focus();
    add.focus();
    expect(add).toHaveFocus();
    expect(add).toHaveAccessibleName(expanded);
    expect(add).toHaveTextContent(expanded);
    expectFullyInStrip(add, strip);
  }
  expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth);
  expect(container.firstElementChild?.scrollWidth).toBe(240);
  expect(editor.getJSON()).toEqual(initial);
  expect(links()).toEqual(originalLinks);
});
