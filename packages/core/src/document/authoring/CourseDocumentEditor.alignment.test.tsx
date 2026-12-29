// @vitest-environment happy-dom

import { requirePresent } from "./testing/require-present";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Editor, JSONContent } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";

import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createAlignmentTargetPort } from "@/editor/interactions/alignment/alignment-target";
import { collectOwnedHorizontalParticipants } from "@/editor/interactions/alignment/owned-content-alignment";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { resolveBlockChromeTargetDescriptor } from "@/editor/interactions/targets/prosemirror/projection/block-chrome-target-projection";
import { resolveStructuralChromeTargetDescriptor } from "@/editor/interactions/targets/prosemirror/projection/structural-chrome-target-projection";
import { AlignmentControls } from "@/editor/shell/bubbles/interaction/AlignmentControls";
import { insertCatalogItemChecked } from "@/document/authoring/layers/insert-catalog-item";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideCoverSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-cover";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";

import { CourseDocumentEditor } from "./CourseDocumentEditor.test-harness";

const coreAuthoringComposition = createCoreScaffoldAuthoringComposition();
const coreRuntimeComposition = createCoreScaffoldRuntimeComposition();
const coreInsertCatalog = coreAuthoringComposition.catalogues.inDocument;
const COVER_SURFACE_ID = createEmbeddedNodeId();
const alignmentTargetPort = createAlignmentTargetPort({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: coreAuthoringComposition.capabilities.layouts.registry,
  surfaceVariants: builtInSurfaceVariantRegistry,
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CourseDocumentEditor unified alignment", () => {
  it("discovers common axes across real block and structural owners", async () => {
    const editor = await mountEditor(
      pageDocument([
        paragraph("Surface text", "left"),
        callout("surface-block", "end"),
        region("region-a", "bottom", [
          paragraph("Region text", "left"),
          callout("region-block", "end"),
        ]),
        grid("grid-a", [
          cell("cell-a", "top", [paragraph("Cell A", "left")]),
          cell("cell-b", "bottom", [paragraph("Cell B", "right")]),
        ]),
        layout("layout-tabs", "tabs", [
          section("tab-a", "tab-panel", [paragraph("Tab content", "center")]),
        ]),
        layout("layout-accordion", "accordion", [
          section("accordion-a", "accordion-item", [paragraph("Panel content", "left")]),
        ]),
      ]),
    );

    expect(snapshot(editor, InteractionTargetKind.Block, "surface-block")).toMatchObject({
      horizontal: { kind: "value", value: "right" },
      vertical: { kind: "unavailable" },
    });
    expect(snapshot(editor, InteractionTargetKind.Surface, "surface-page")).toMatchObject({
      horizontal: { kind: "indeterminate", reason: "mixed" },
      vertical: { kind: "unavailable" },
    });
    expect(snapshot(editor, InteractionTargetKind.Region, "region-a")).toMatchObject({
      horizontal: { kind: "indeterminate", reason: "mixed" },
      vertical: { kind: "value", value: "bottom" },
    });
    expect(snapshot(editor, InteractionTargetKind.Cell, "cell-a")).toMatchObject({
      horizontal: { kind: "value", value: "left" },
      vertical: { kind: "value", value: "top" },
    });
    expect(snapshot(editor, InteractionTargetKind.Grid, "grid-a")).toMatchObject({
      horizontal: { kind: "unavailable" },
      vertical: { kind: "indeterminate", reason: "mixed" },
    });
    expect(snapshot(editor, InteractionTargetKind.Layout, "layout-tabs")).toMatchObject({
      horizontal: { kind: "unavailable" },
      vertical: { kind: "unavailable" },
    });
    expect(snapshot(editor, InteractionTargetKind.Section, "tab-a")).toMatchObject({
      horizontal: { kind: "value", value: "center" },
      vertical: { kind: "unavailable" },
    });
    expect(snapshot(editor, InteractionTargetKind.Section, "accordion-a")).toMatchObject({
      horizontal: { kind: "value", value: "left" },
      vertical: { kind: "unavailable" },
    });
  });

  it("gates vertical controls to capable Surfaces and bounded Sections", async () => {
    const editor = await mountEditor(slideshowAlignmentDocument());

    expect(snapshot(editor, InteractionTargetKind.Surface, COVER_SURFACE_ID)).toMatchObject({
      horizontal: { kind: "indeterminate", reason: "mixed" },
      vertical: { kind: "value", value: "bottom" },
    });
    expect(snapshot(editor, InteractionTargetKind.Section, "bounded-tab")).toMatchObject({
      horizontal: { kind: "value", value: "left" },
      vertical: { kind: "value", value: "top" },
    });
  });

  it("projects mixed and Justify-only states into the common accessible control", async () => {
    const editor = await mountEditor(
      pageDocument([
        region("mixed-region", "top", [paragraph("Left", "left"), paragraph("Right", "right")]),
        region("justify-region", "top", [paragraph("Justified", "justify")]),
      ]),
    );
    const callbacks = {
      onHorizontalChange: vi.fn(),
      onVerticalChange: vi.fn(),
    };

    const mixed = render(
      <AlignmentControls
        snapshot={snapshot(editor, InteractionTargetKind.Region, "mixed-region")}
        {...callbacks}
      />,
    );

    expect(
      screen.getByRole("radiogroup", { name: "Horizontal alignment (mixed)" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Mixed" })).toBeNull();
    mixed.unmount();

    render(
      <AlignmentControls
        snapshot={snapshot(editor, InteractionTargetKind.Region, "justify-region")}
        {...callbacks}
      />,
    );

    expect(
      screen.getByRole("radiogroup", {
        name: "Horizontal alignment (outside available options)",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Justify" })).toBeNull();
  });

  it("applies one undoable bulk change without crossing nested or sibling owners", async () => {
    const editor = await mountEditor(
      pageDocument([
        grid("owner-grid", [
          cell("target-cell", "top", [
            paragraph("Owned text", "left"),
            callout("owned-block", "end"),
            layout("nested-layout", "tabs", [
              section("nested-section", "tab-panel", [paragraph("Nested A", "right")]),
            ]),
          ]),
          cell("sibling-cell", "top", [paragraph("Sibling text", "right")]),
        ]),
      ]),
    );
    const descriptor = structuralDescriptor(editor, InteractionTargetKind.Cell, "target-cell");
    const dispatch = vi.spyOn(editor.view, "dispatch");

    expect(alignmentTargetPort.setHorizontal(editor, descriptor.target, "center")).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(
      collectOwnedHorizontalParticipants(editor.state.doc, descriptor.pos, builtInBlockRegistry),
    ).toEqual([
      expect.objectContaining({ kind: "textblock", value: "center" }),
      expect.objectContaining({ kind: "frame", value: "center" }),
    ]);
    expect(nodeById(editor, "owned-block").attrs["frame"]).toMatchObject({
      align: "center",
      widthMode: "fill",
    });
    expect(textAlignment(editor, "Nested A")).toBe("right");
    expect(textAlignment(editor, "Sibling text")).toBe("right");

    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(
      collectOwnedHorizontalParticipants(editor.state.doc, descriptor.pos, builtInBlockRegistry),
    ).toEqual([
      expect.objectContaining({ kind: "textblock", value: "left" }),
      expect.objectContaining({ kind: "frame", value: "right" }),
    ]);
  });

  it("inherits alignment through the checked direct-insertion path", async () => {
    const editor = await mountEditor(pageDocument([paragraph("Replace me", "right")]));
    const item = coreInsertCatalog.getById("callout");
    if (!item) throw new Error("Callout catalog item is not registered");
    const range = textRange(editor, "Replace me");

    expect(
      insertCatalogItemChecked(
        editor,
        item,
        coreAuthoringComposition.capabilities.blocks.registry,
        coreAuthoringComposition.capabilities.layouts.registry,
        coreAuthoringComposition.capabilities.surfaces.registry,
        range,
      ),
    ).toBe(true);

    const inserted = firstNodeOfType(editor, "callout");
    expect(inserted.attrs["frame"]).toMatchObject({ align: "end" });
  });

  it("projects the same persisted alignment in authoring and runtime", async () => {
    const content = pageDocument([
      region("parity-region", "bottom", [
        paragraph("Parity text", "right"),
        callout("parity-callout", "center"),
      ]),
    ]);
    const onAuthoringReady = vi.fn();
    const onRuntimeReady = vi.fn();

    const view = render(
      <div>
        <div data-testid="parity-authoring">
          <CourseDocumentEditor
            composition={coreAuthoringComposition}
            source={{ mode: "document", content }}
            onReady={onAuthoringReady}
          />
        </div>
        <div data-testid="parity-runtime">
          <CourseDocumentRuntimeRenderer
            artifactId="artifact-parity"
            composition={coreRuntimeComposition}
            initialContent={content}
            onReady={onRuntimeReady}
          />
        </div>
      </div>,
    );

    await waitFor(() => {
      expect(onAuthoringReady).toHaveBeenCalledTimes(1);
      expect(onRuntimeReady).toHaveBeenCalledTimes(1);
    });

    const authoring = view.getByTestId("parity-authoring");
    const runtime = view.getByTestId("parity-runtime");
    const authoringRegion = requiredElement(authoring, '[data-vertical-content-position="bottom"]');
    const runtimeRegion = requiredElement(runtime, '[data-vertical-content-position="bottom"]');
    const authoringText = requiredElement(authoring, '[data-text-align="right"]');
    const runtimeText = requiredElement(runtime, '[data-text-align="right"]');
    const authoringFrame = requiredElement(
      authoring,
      `[data-authoring-frame="block"][data-id="${fixtureId("parity-callout")}"]`,
    );
    const runtimeFrame = requiredElement(
      runtime,
      `[data-runtime-frame="block"][data-id="${fixtureId("parity-callout")}"]`,
    );
    const authoringGeometry = authoringFrame.closest("[data-authoring-frame-wrapper]");
    if (!(authoringGeometry instanceof HTMLElement)) {
      throw new Error("Missing authoring frame geometry wrapper");
    }

    expect(runtimeRegion.getAttribute("data-vertical-content-position")).toBe(
      authoringRegion.getAttribute("data-vertical-content-position"),
    );
    expect(runtimeText.getAttribute("data-text-align")).toBe(
      authoringText.getAttribute("data-text-align"),
    );
    expect(runtimeFrame.style.width).toBe(authoringGeometry.style.width);
    expect(runtimeFrame.style.marginLeft).toBe(authoringGeometry.style.marginLeft);
    expect(runtimeFrame.style.marginRight).toBe(authoringGeometry.style.marginRight);
  });
});

async function mountEditor(content: JSONContent): Promise<Editor> {
  const onReady = vi.fn();
  const onDocumentError = vi.fn();
  render(
    createElement(CourseDocumentEditor, {
      composition: coreAuthoringComposition,
      source: { mode: "document", content },
      onDocumentError,
      onReady,
    }),
  );

  await waitFor(() => {
    const failure = onDocumentError.mock.calls[0]?.[0];
    if (failure) throw new Error(JSON.stringify(failure));
    expect(onReady).toHaveBeenCalledTimes(1);
  });
  const editor = onReady.mock.calls[0]?.[0];
  if (!editor) throw new Error("CourseDocumentEditor did not provide an editor");
  await waitFor(() => expect(editor.getJSON().content?.[0]?.type).toBe("courseDocument"));
  return editor;
}

function snapshot(
  editor: Editor,
  kind: Parameters<typeof structuralDescriptor>[1] | typeof InteractionTargetKind.Block,
  id: string,
) {
  const targetId = fixtureId(id);
  const descriptor =
    kind === InteractionTargetKind.Block
      ? resolveBlockChromeTargetDescriptor(
          editor.state,
          { id: targetId, kind },
          builtInBlockRegistry,
        )
      : structuralDescriptor(editor, kind, id);
  if (!descriptor) throw new Error(`Missing ${kind} descriptor for ${id}`);
  return alignmentTargetPort.snapshot(editor.state, descriptor);
}

function structuralDescriptor(
  editor: Editor,
  kind:
    | typeof InteractionTargetKind.Surface
    | typeof InteractionTargetKind.Region
    | typeof InteractionTargetKind.Cell
    | typeof InteractionTargetKind.Grid
    | typeof InteractionTargetKind.Layout
    | typeof InteractionTargetKind.Section,
  id: string,
) {
  const descriptor = resolveStructuralChromeTargetDescriptor(editor.state, {
    id: fixtureId(id),
    kind,
  });
  if (!descriptor) throw new Error(`Missing ${kind} descriptor for ${id}`);
  return descriptor;
}

function pageDocument(content: JSONContent[]): JSONContent {
  return assignMissingFixtureIds(
    fixtureCourseDocument({
      mode: "page",
      surfaces: [
        {
          type: "surface",
          attrs: { id: "surface-page", variant: "page-default" },
          content,
        },
      ],
    }),
  );
}

function slideshowAlignmentDocument(): JSONContent {
  const cover = slideCoverSurfaceDefinition.createSurface({ surfaceId: COVER_SURFACE_ID });
  const coverTitle = cover.content?.[0] as JSONContent | undefined;
  const coverSubtitle = cover.content?.[1]?.content?.[0] as JSONContent | undefined;
  if (!coverTitle || !coverSubtitle) throw new Error("Expected slide cover fields");
  cover.attrs = {
    ...cover.attrs,
    settings: { ...cover.attrs?.["settings"], verticalPosition: "bottom" },
  };
  coverTitle.attrs = { ...coverTitle.attrs, textAlign: "right" };
  coverTitle.content = [{ type: "text", text: "Cover title" }];
  coverSubtitle.attrs = { ...coverSubtitle.attrs, textAlign: "left" };
  coverSubtitle.content = [{ type: "text", text: "Cover subtitle" }];

  const contentSurface = slideContentSurfaceDefinition.createSurface({
    surfaceId: createEmbeddedNodeId(),
  });
  const mainRegion = contentSurface.content?.[1];
  if (!mainRegion) throw new Error("Expected slide content Region");
  mainRegion.attrs = {
    ...mainRegion.attrs,
    id: fixtureId("bounded-region"),
    verticalPosition: "top",
  };
  mainRegion.content = [
    createLayerWithContent([
      layout("bounded-layout", "tabs", [
        section("bounded-tab", "tab-panel", [paragraph("Bounded tab", "left")]),
      ]),
    ]),
  ];

  return assignMissingFixtureIds(
    fixtureCourseDocument({
      mode: "slideshow",
      surfaces: [cover, contentSurface],
      courseSectionId: fixtureId("alignment-section"),
    }),
  );
}

function paragraph(text: string, textAlign: "left" | "center" | "right" | "justify"): JSONContent {
  return {
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId(), textAlign },
    content: [{ type: "text", text }],
  };
}

function callout(id: string, align: "start" | "center" | "end"): JSONContent {
  const item = coreInsertCatalog.getById("callout");
  if (!item) throw new Error("Callout catalog item is not registered");
  const content = item.content() as JSONContent;
  return {
    ...content,
    attrs: {
      ...content.attrs,
      id: fixtureId(id),
      frame: { align, widthMode: "fill", widthPercent: 100 },
    },
  };
}

function region(id: string, verticalPosition: "top" | "middle" | "bottom", content: JSONContent[]) {
  return {
    type: "region",
    attrs: { id: fixtureId(id), verticalPosition },
    content: [createLayerWithContent(content)],
  } satisfies JSONContent;
}

function grid(id: string, content: JSONContent[]) {
  return { type: "grid", attrs: { id: fixtureId(id) }, content } satisfies JSONContent;
}

function cell(id: string, verticalPosition: "top" | "middle" | "bottom", content: JSONContent[]) {
  const ordinary = content.filter((node) => node.type !== "layout" && node.type !== "grid");
  const fill = content.filter((node) => node.type === "layout" || node.type === "grid");
  return {
    type: "cell",
    attrs: { id: fixtureId(id), verticalPosition },
    content: [
      ...(ordinary.length > 0 ? [createLayerWithContent(ordinary)] : []),
      ...fill.map((node) => createLayerWithContent([node])),
    ],
  } satisfies JSONContent;
}

function layout(id: string, variant: "tabs" | "accordion", content: JSONContent[]) {
  return {
    type: "layout",
    attrs: {
      id: fixtureId(id),
      variant,
      options:
        variant === "tabs"
          ? { label: "Tabs", variant: "default" }
          : { allowMultiple: false, label: "Accordion", variant: "default" },
    },
    content,
  } satisfies JSONContent;
}

function section(id: string, role: "tab-panel" | "accordion-item", content: JSONContent[]) {
  const layer = createLayerWithContent(content);
  return {
    type: "section",
    attrs: {
      id: fixtureId(id),
      role,
      verticalPosition: "top",
      options: role === "tab-panel" ? { label: "Tab" } : { defaultOpen: false },
    },
    content:
      role === "tab-panel"
        ? [layer]
        : [
            {
              type: "accordion_section_title",
              attrs: { id: createEmbeddedNodeId() },
              content: [paragraph("Accordion item", "left")],
            },
            {
              type: "accordion_section_panel",
              attrs: { id: createEmbeddedNodeId() },
              content: [layer],
            },
          ],
  } satisfies JSONContent;
}

function nodeById(editor: Editor, id: string) {
  const expectedId = fixtureId(id);
  let resultPos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs["id"] === expectedId) {
      resultPos = pos;
      return false;
    }
    return resultPos < 0;
  });
  const result = resultPos < 0 ? null : editor.state.doc.nodeAt(resultPos);
  if (!result) throw new Error(`Missing node ${id}`);
  return result;
}

function fixtureId(value: string) {
  return EmbeddedNodeIdSchema.parse(`${value}____________`.slice(0, 12));
}

function assignMissingFixtureIds(document: JSONContent): JSONContent {
  const stack = [document];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text" && node.attrs?.["id"] == null) {
      node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
    }
    for (const child of node.content ?? []) stack.push(child);
  }
  return document;
}

function firstNodeOfType(editor: Editor, type: string) {
  let resultPos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === type) {
      resultPos = pos;
      return false;
    }
    return resultPos < 0;
  });
  const result = resultPos < 0 ? null : editor.state.doc.nodeAt(resultPos);
  if (!result) throw new Error(`Missing ${type} node`);
  return result;
}

function textAlignment(editor: Editor, text: string): unknown {
  let result: unknown = null;
  editor.state.doc.descendants((node) => {
    if (node.isTextblock && node.textContent === text) {
      result = node.attrs["textAlign"];
      return false;
    }
    return result === null;
  });
  return result;
}

function textRange(editor: Editor, text: string): { from: number; to: number } {
  let range: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (range || !node.isText || node.text !== text) return range === null;
    range = { from: pos, to: pos + text.length };
    return false;
  });
  if (!range) throw new Error(`Missing text ${text}`);
  return range;
}

function requiredElement(root: HTMLElement, selector: string): HTMLElement {
  const element = root.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing element ${selector}`);
  return element;
}
