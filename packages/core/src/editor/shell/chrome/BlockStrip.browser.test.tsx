import "@/styles/globals.css";

import { cleanup, render } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { afterEach, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { requirePresent } from "@/document/authoring/testing/require-present";
import type { InsertAction } from "@/editor/insertion/insert-action";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { BlockStrip } from "./BlockStrip";

const composition = createCoreScaffoldAuthoringComposition();
const catalog = composition.catalogues.inDocument;
const chart = requirePresent(catalog.getById("chart"));
const bar = requirePresent(catalog.getById("chart-bar"));
const line = requirePresent(catalog.getById("chart-line"));
const callout = requirePresent(catalog.getById("callout"));
let editor: Editor | undefined;

afterEach(async () => {
  cleanup();
  editor?.view.dom.remove();
  editor?.destroy();
  document.documentElement.style.fontSize = "";
  await page.viewport(1280, 900);
});

function mountStrip(items: InsertAction[]) {
  const { capabilities } = composition;
  const mountedEditor = new Editor({
    content: createScaffoldDocumentContent({ mode: "page" }),
    extensions: [...createCourseDocumentAuthoringExtensions({ composition, editable: true })],
  });
  editor = mountedEditor;
  render(
    <div style={{ position: "absolute", top: 32, right: 8 }}>
      <BlockStrip
        blockDefinitions={capabilities.blocks.registry}
        editor={mountedEditor}
        items={items}
        layoutDefinitions={capabilities.layouts.registry}
        surfaceVariants={capabilities.surfaces.registry}
      />
    </div>,
  );
  document.body.append(mountedEditor.view.dom);
  return mountedEditor;
}

it("dismisses nested panels back to their openers and keeps the editor selection until insert", async () => {
  const mountedEditor = mountStrip([callout, chart, bar, line]);
  const selection = mountedEditor.state.selection.toJSON();
  const content = page.getByRole("button", { name: "Content" });
  const data = page.getByRole("button", { name: "Data" });
  const chartRow = page.getByRole("button", { name: "Chart, opens variants" });
  const barRow = page.getByRole("button", { name: bar.title });
  const variants = page.getByRole("dialog", { name: "Chart variants" });

  await userEvent.tab();
  await expect.element(content).toHaveFocus();
  await userEvent.tab();
  await expect.element(data).toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(content).toHaveFocus();
  await userEvent.keyboard("{ArrowDown} ");
  await expect.element(chartRow).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(barRow).toHaveFocus();
  const lineRow = page.getByRole("button", { name: line.title });
  await userEvent.tab();
  await expect.element(lineRow).toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(barRow).toHaveFocus();
  await userEvent.keyboard("{End}");
  await expect.element(lineRow).toHaveFocus();
  await userEvent.keyboard("{Home}");
  await expect.element(barRow).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(variants).not.toBeInTheDocument();
  await expect.element(chartRow).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(data).toHaveFocus();
  expect(mountedEditor.state.selection.toJSON()).toEqual(selection);

  await userEvent.keyboard("{Enter}");
  await expect.element(chartRow).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(barRow).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(variants).not.toBeInTheDocument();
  await expect.element(page.getByRole("dialog", { name: "Data blocks" })).not.toBeInTheDocument();
  await expect.poll(() => document.activeElement).toBe(mountedEditor.view.dom);
  expect(mountedEditor.state.doc.toString()).toContain(bar.nodeType);
});

it("tabs through ordinary rows and inserts with Space", async () => {
  const second = { ...callout, id: "second-callout", title: "Second callout" };
  const mountedEditor = mountStrip([callout, second]);
  const firstRow = page.getByRole("button", { name: callout.title, exact: true });
  const secondRow = page.getByRole("button", { name: second.title });

  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await expect.element(firstRow).toHaveFocus();
  await userEvent.tab();
  await expect.element(secondRow).toHaveFocus();
  await userEvent.tab({ shift: true });
  await expect.element(firstRow).toHaveFocus();
  await userEvent.keyboard(" ");
  await expect.poll(() => document.activeElement).toBe(mountedEditor.view.dom);
  expect(mountedEditor.state.doc.toString()).toContain(callout.nodeType);
});

it.each([
  [320, 100],
  [768, 200],
  [320, 200],
])(
  "keeps long category and variant rows readable at %ipx and %i percent root text",
  async (width, fontSize) => {
    await page.viewport(width, 600);
    document.documentElement.style.fontSize = `${fontSize}%`;
    const longTitle = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    const longDescription =
      "Extended description that should wrap and stay fully readable. ".repeat(2);
    mountStrip([
      { ...chart, title: longTitle, description: longDescription },
      { ...bar, title: `Variant${longTitle}`, description: longDescription },
    ]);
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const chartRow = page.getByRole("button", { name: `${longTitle}, opens variants` });
    await expect.element(chartRow).toHaveFocus();

    function expectReadable(button: Element) {
      for (const copy of button.querySelectorAll<HTMLElement>(
        ".sc-block-strip-row-title, .sc-block-strip-row-description",
      )) {
        expect(copy.scrollWidth).toBeLessThanOrEqual(copy.clientWidth);
      }
      const { left, right } = button.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(width);
    }
    expectReadable(chartRow.element());
    await userEvent.keyboard("{ArrowRight}");
    const variant = page.getByRole("button", { name: `Variant${longTitle}` });
    await expect.element(variant).toHaveFocus();
    expectReadable(variant.element());
    const dialog = page.getByRole("dialog", { name: `${longTitle} variants` }).element();
    expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(600);
  },
);
