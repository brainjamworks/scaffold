// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import type { InsertAction } from "@/editor/insertion/insert-action";
import {
  AUTHORING_CHROME_ATTR,
  AuthoringChromeKind,
} from "@/editor/interactions/dom/authoring-chrome";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";

import { BlockStrip } from "./BlockStrip";

const coreAuthoringComposition = createCoreScaffoldAuthoringComposition();
const coreCapabilities = coreAuthoringComposition.capabilities;
const coreInsertCatalog = coreAuthoringComposition.catalogues.inDocument;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({
      height: 32,
      width: 96,
      x: 48,
      y: 48,
    }),
  );
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function mockClientRects(
    this: Element,
  ) {
    const rect = this.getBoundingClientRect();
    return Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) });
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function clientWidth(
    this: HTMLElement,
  ) {
    return this === document.documentElement || this === document.body ? 1024 : 96;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function clientHeight(
    this: HTMLElement,
  ) {
    return this === document.documentElement || this === document.body ? 768 : 32;
  });
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function scrollWidth(
    this: HTMLElement,
  ) {
    return this.clientWidth;
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function scrollHeight(
    this: HTMLElement,
  ) {
    return this.clientHeight;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

function makeEditor(content: JSONContent = createScaffoldDocumentContent({ mode: "page" })) {
  return new Editor({
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        composition: coreAuthoringComposition,
        editable: true,
      }),
    ],
    content,
  });
}

function boundedRegionDocument(): JSONContent {
  const courseDocumentAttrs = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Introduction",
  }).content?.[0]?.attrs;
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: courseDocumentAttrs,
        content: [
          {
            type: "courseSection",
            attrs: { id: "courseSect01", title: "Introduction" },
          },
          {
            type: "surface",
            attrs: {
              id: "surface00001",
              variant: "slide-content",
              settings: { slideTitle: { enabled: false } },
            },
            content: [
              { type: "slide_title", attrs: { id: "slidetitle01" } },
              {
                type: "region",
                attrs: { id: "region000001", role: "main" },
                content: [
                  createLayerWithContent([
                    { type: "paragraph", attrs: { id: "paragraph001" } },
                    {
                      type: "paragraph",
                      attrs: { id: "paragraph002" },
                      content: [{ type: "text", text: "Existing region content" }],
                    },
                  ]),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function authoredBoundedRegionDocument(): JSONContent {
  const document = boundedRegionDocument();
  const surface = document.content?.[0]?.content?.find((node) => node.type === "surface");
  const region = surface?.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected a bounded region.");
  region.content = [
    createLayerWithContent([
      {
        type: "paragraph",
        attrs: { id: "paragraph003" },
        content: [{ type: "text", text: "Authored region content" }],
      },
    ]),
  ];
  return document;
}

function emptyBoundedRegionDocument(): JSONContent {
  const document = boundedRegionDocument();
  const surface = document.content?.[0]?.content?.find((node) => node.type === "surface");
  const region = surface?.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected a bounded region.");
  region.content = [createLayerWithContent([{ type: "paragraph", attrs: { id: "paragraph004" } }])];
  return document;
}

function setCursorInFirstEmptyParagraph(editor: Editor): void {
  let position: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (position !== null || node.type.name !== "paragraph" || node.content.size !== 0) {
      return true;
    }
    position = pos + 1;
    return false;
  });
  if (position === null) throw new Error("Expected an empty paragraph.");
  editor.commands.setTextSelection(position);
}

function selectText(editor: Editor, text: string): void {
  let from: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (from !== null || !node.isText || node.text !== text) return true;
    from = pos;
    return false;
  });
  if (from === null) throw new Error(`Expected text: ${text}`);
  editor.commands.setTextSelection({ from, to: from + text.length });
}

function catalogItem(id: string): InsertAction {
  const item = coreInsertCatalog.getById(id);
  if (!item) throw new Error(`Insert action "${id}" is not built in`);
  return item;
}

function renderBuiltInBlockStrip(editor: Editor) {
  return render(
    <BlockStrip
      blockDefinitions={coreCapabilities.blocks.registry}
      editor={editor}
      items={coreInsertCatalog.actions}
      layoutDefinitions={coreCapabilities.layouts.registry}
      surfaceVariants={coreCapabilities.surfaces.registry}
    />,
  );
}

describe("BlockStrip", () => {
  it("exposes category popovers as labelled insert panels", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    expect(screen.getByRole("complementary", { name: "Insert block" })).toBeInTheDocument();

    const contentTrigger = screen.getByRole("button", { name: "Content" });
    expect(contentTrigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(contentTrigger.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(contentTrigger);

    expect(contentTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Content blocks" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Content blocks" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    expect(contentTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog", { name: "Content blocks" })).toBeNull();
    expect(document.activeElement).toBe(contentTrigger);

    editor.destroy();
  });

  it("marks category and variant popovers as editor floating authoring chrome", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Content" }));

    const contentDialog = screen.getByRole("dialog", { name: "Content blocks" });
    expect(contentDialog.getAttribute(AUTHORING_CHROME_ATTR)).toBe(AuthoringChromeKind.Popover);

    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Data" }));

    const dataDialog = screen.getByRole("dialog", { name: "Data blocks" });
    expect(dataDialog.getAttribute(AUTHORING_CHROME_ATTR)).toBe(AuthoringChromeKind.Popover);

    const chartTrigger = screen.getByRole("button", {
      name: "Chart, opens variants",
    });
    chartTrigger.focus();
    await userEvent.keyboard("{ArrowRight}");

    const variantDialog = await waitFor(() =>
      screen.getByRole("dialog", { name: "Chart variants" }),
    );
    expect(variantDialog.getAttribute(AUTHORING_CHROME_ATTR)).toBe(AuthoringChromeKind.Popover);

    editor.destroy();
  });

  it("renders only supplied categories and variants", async () => {
    const editor = makeEditor();
    const chart = catalogItem("chart");
    const chartVariants = coreInsertCatalog.actions.filter((item) => item.variantOf === chart.id);
    const includedVariant = chartVariants[0];
    const excludedVariant = chartVariants[1];
    if (!includedVariant || !excludedVariant) {
      throw new Error("Chart catalog needs at least two variants for this test");
    }

    render(
      <BlockStrip
        blockDefinitions={coreCapabilities.blocks.registry}
        editor={editor}
        items={[chart, includedVariant]}
        layoutDefinitions={coreCapabilities.layouts.registry}
        surfaceVariants={coreCapabilities.surfaces.registry}
      />,
    );

    expect(screen.queryByRole("button", { name: "Content" })).toBeNull();
    expect(screen.getByRole("button", { name: "Data" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Data" }));
    const dataDialog = screen.getByRole("dialog", { name: "Data blocks" });
    expect(screen.getByRole("button", { name: "Chart, opens variants" })).toBeInTheDocument();
    expect(dataDialog.querySelector(".sc-block-strip-header-count")?.textContent).toBe("2");
    expect(dataDialog.textContent).not.toContain(excludedVariant.title);

    editor.destroy();
  });

  it("inserts a supplied catalog item through the checked insertion path", async () => {
    const editor = makeEditor();
    document.body.append(editor.view.dom);
    const callout = catalogItem("callout");

    render(
      <BlockStrip
        blockDefinitions={coreCapabilities.blocks.registry}
        editor={editor}
        items={[callout]}
        layoutDefinitions={coreCapabilities.layouts.registry}
        surfaceVariants={coreCapabilities.surfaces.registry}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Content" }));
    await userEvent.click(screen.getByRole("button", { name: "Callout" }));

    await waitFor(() => {
      let hasCallout = false;
      editor.state.doc.descendants((node) => {
        if (node.type.name === callout.nodeType) hasCallout = true;
      });
      expect(hasCallout).toBe(true);
    });

    editor.view.dom.remove();
    editor.destroy();
  });

  it("disables Grid when bounded sibling content makes fill insertion invalid", async () => {
    const editor = makeEditor(boundedRegionDocument());
    setCursorInFirstEmptyParagraph(editor);

    renderBuiltInBlockStrip(editor);
    await userEvent.click(screen.getByRole("button", { name: "Containers" }));

    expect(screen.getByRole("button", { name: "Grid" })).toBeDisabled();

    editor.destroy();
  });

  it("does not offer Grid over a fully selected authored paragraph", async () => {
    const editor = makeEditor(authoredBoundedRegionDocument());
    selectText(editor, "Authored region content");
    const before = editor.getJSON();

    renderBuiltInBlockStrip(editor);
    await userEvent.click(screen.getByRole("button", { name: "Containers" }));

    const grid = screen.getByRole("button", { name: "Grid" });
    expect(grid).toBeDisabled();
    fireEvent.click(grid);
    expect(editor.getJSON()).toEqual(before);

    editor.destroy();
  });

  it("inserts Grid into an empty bounded container and removes only its empty paragraph", async () => {
    const editor = makeEditor(emptyBoundedRegionDocument());
    setCursorInFirstEmptyParagraph(editor);

    renderBuiltInBlockStrip(editor);
    await userEvent.click(screen.getByRole("button", { name: "Containers" }));

    const grid = screen.getByRole("button", { name: "Grid" });
    expect(grid).toBeEnabled();
    await userEvent.click(grid);

    await waitFor(() => {
      let regionChildTypes: string[] | undefined;
      let destinationLayerChildTypes: string[] | undefined;
      let gridCellCount: number | undefined;
      editor.state.doc.descendants((node) => {
        if (node.type.name !== "region") return true;
        regionChildTypes = [];
        node.forEach((child) => {
          regionChildTypes?.push(child.type.name);
          if (child.type.name !== "layer") return;
          destinationLayerChildTypes = [];
          child.forEach((layerChild) => {
            destinationLayerChildTypes?.push(layerChild.type.name);
            if (layerChild.type.name === "grid") gridCellCount = layerChild.childCount;
          });
        });
        return false;
      });
      expect(regionChildTypes).toEqual(["layer"]);
      expect(destinationLayerChildTypes).toEqual(["grid"]);
      expect(gridCellCount).toBe(2);
    });

    editor.destroy();
  });

  it("connects an enabled Gallery row to its description in an empty bounded region", async () => {
    const editor = makeEditor(emptyBoundedRegionDocument());
    setCursorInFirstEmptyParagraph(editor);

    renderBuiltInBlockStrip(editor);
    await userEvent.click(screen.getByRole("button", { name: "Media" }));

    const gallery = screen.getByRole("button", { name: "Gallery" });
    expect(gallery).toBeEnabled();
    expect(gallery.getAttribute("aria-describedby")?.split(/\s+/)).toContain(
      "block-strip-item-gallery-description",
    );
    expect(document.getElementById("block-strip-item-gallery-description")?.textContent).toBe(
      "Multi-image carousel or grid with fullscreen viewer",
    );
    expect(gallery).toHaveAccessibleDescription(
      "Multi-image carousel or grid with fullscreen viewer",
    );

    editor.destroy();
  });

  it("describes why Gallery is disabled in a bounded region with sibling content", async () => {
    const editor = makeEditor(boundedRegionDocument());
    setCursorInFirstEmptyParagraph(editor);

    renderBuiltInBlockStrip(editor);
    await userEvent.click(screen.getByRole("button", { name: "Media" }));

    const gallery = screen.getByRole("button", { name: "Gallery" });
    expect(gallery).toBeDisabled();
    expect(gallery.getAttribute("aria-describedby")?.split(/\s+/)).toContain(
      "block-strip-item-gallery-disabled-reason",
    );
    expect(document.getElementById("block-strip-item-gallery-disabled-reason")?.textContent).toBe(
      "Cannot insert this block here.",
    );
    expect(gallery).toHaveAccessibleDescription(
      "Multi-image carousel or grid with fullscreen viewer Cannot insert this block here.",
    );

    editor.destroy();
  });

  it("moves focus through category triggers with arrow, home, and end keys", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    const categories = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("data-block-strip-category-trigger"));
    expect(categories.length).toBeGreaterThan(1);

    categories[0]?.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(categories[1]);

    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(categories.at(-1));

    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(categories[0]);

    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(categories.at(-1));

    editor.destroy();
  });

  it("moves focus through open block rows with arrow, home, and end keys", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Media" }));

    const mediaButtons = screen
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-describedby")?.startsWith("block-strip-item-"));
    expect(mediaButtons.length).toBeGreaterThan(1);

    mediaButtons[0]?.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(mediaButtons[1]);

    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(mediaButtons.at(-1));

    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(mediaButtons[0]);

    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(mediaButtons.at(-1));

    editor.destroy();
  });

  it("returns focus to the editor after inserting a block", async () => {
    const editor = makeEditor();
    document.body.append(editor.view.dom);

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Content" }));

    const contentDialog = screen.getByRole("dialog", {
      name: "Content blocks",
    });
    const insertButton = contentDialog.querySelector<HTMLButtonElement>("button:not(:disabled)");
    if (!insertButton) {
      throw new Error("No enabled content block insert row rendered");
    }

    await userEvent.click(insertButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Content blocks" })).toBeNull();
      expect(editor.isFocused).toBe(true);
    });

    editor.view.dom.remove();
    editor.destroy();
  });

  it("exposes variant drill-ins as dialog popovers, not menu popups", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Data" }));

    const chartTrigger = screen
      .getAllByRole("button")
      .find((button) => button.textContent?.includes("Chart"));
    if (!chartTrigger) {
      throw new Error("Chart insert row did not render");
    }
    expect(chartTrigger.getAttribute("aria-label")).toBe("Chart, opens variants");
    expect(chartTrigger.getAttribute("aria-haspopup")).toBe("dialog");

    chartTrigger.focus();
    await userEvent.keyboard("{ArrowRight}");

    await waitFor(() => {
      const variantDialog = document.querySelector('[role="dialog"][aria-label="Chart variants"]');
      const variantList = document.querySelector('[role="list"][aria-label="Chart variants"]');
      if (!variantDialog || !variantList) {
        throw new Error("Chart variants popup did not expose dialog and list labels");
      }
    });

    editor.destroy();
  });

  it("moves focus through variant rows with arrow, home, and end keys", async () => {
    const editor = makeEditor();

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Data" }));

    const chartTrigger = screen.getByRole("button", {
      name: "Chart, opens variants",
    });
    chartTrigger.focus();
    await userEvent.keyboard("{ArrowRight}");

    const variantList = await waitFor(() => screen.getByRole("list", { name: "Chart variants" }));
    const variantButtons = Array.from(
      variantList.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    expect(variantButtons.length).toBeGreaterThan(1);

    variantButtons[0]?.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(variantButtons[1]);

    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(variantButtons.at(-1));

    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(variantButtons[0]);

    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(variantButtons.at(-1));

    editor.destroy();
  });

  it("returns focus to the editor after inserting a variant block", async () => {
    const editor = makeEditor();
    document.body.append(editor.view.dom);

    renderBuiltInBlockStrip(editor);

    await userEvent.click(screen.getByRole("button", { name: "Data" }));

    const chartTrigger = screen.getByRole("button", {
      name: "Chart, opens variants",
    });
    chartTrigger.focus();
    await userEvent.keyboard("{ArrowRight}");

    const variantList = await waitFor(() => screen.getByRole("list", { name: "Chart variants" }));
    const variantButton = variantList.querySelector<HTMLButtonElement>("button:not(:disabled)");
    if (!variantButton) {
      throw new Error("No enabled chart variant row rendered");
    }

    await userEvent.click(variantButton);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Data blocks" })).toBeNull();
      expect(screen.queryByRole("dialog", { name: "Chart variants" })).toBeNull();
      expect(editor.isFocused).toBe(true);
    });

    editor.view.dom.remove();
    editor.destroy();
  });
});
