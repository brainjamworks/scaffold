import { Editor, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { useState } from "react";
import { render } from "vitest-browser-react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { z } from "zod";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import type { NodeSettingsSheetDefinition } from "@/editor/configuration/settings-sheet";
import { createTestNodeIdentityExtension } from "@/editor/testing/node-identity";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import "@/styles/globals.css";

import { ConfigurationSettingsSheet } from "./ConfigurationSettingsSheet";

const targetId = "config000001";
const targetNode = Node.create({
  name: "settings_fixture",
  group: "block",
  atom: true,
  addAttributes: () => ({ id: { default: null }, settings: { default: {} } }),
  renderHTML: () => ["div"],
});
const layoutError = "Choose an available layout. " + "UnrecognizedLayout".repeat(8);
const entry: NodeSettingsSheetDefinition = {
  nodeType: targetNode.name,
  title: "Example settings",
  attr: "settings",
  schema: z.object({
    layout: z.string().refine((value) => value === "standard", layoutError),
    title: z.string().min(1, "Enter a title."),
    color: z.string(),
  }),
  sections: [
    {
      id: "display",
      title: "Display",
      items: [
        {
          kind: "select",
          name: "layout",
          label: "Layout",
          description: "Choose the layout for this item.",
          options: [
            { value: "standard", label: "Standard" },
            { value: "unavailable", label: "Unavailable" },
          ],
        },
        { kind: "text", name: "title", label: "Title" },
        {
          kind: "color",
          name: "color",
          label: "Accent colour",
          fallbackColor: "#161d77",
          palette: [{ value: "#161d77", label: "Navy" }],
        },
      ],
    },
  ],
};

describe("Configuration settings sheet keyboard and reflow", () => {
  it("cycles through fields and footer in both directions and dismisses nested controls one at a time", async () => {
    await page.viewport(900, 700);
    const mounted = await mountSettings();
    try {
      const opener = page.getByRole("button", { name: "Open settings" });
      const openerElement = opener.element();
      await opener.click();

      const close = page.getByRole("button", { name: "Close settings" });
      const section = page.getByRole("button", { name: "Display" });
      const layout = page.getByRole("combobox", { name: "Layout" });
      const title = page.getByRole("textbox", { name: "Title" });
      const color = page.getByRole("button", { name: /Edit Accent colour/ });
      const cancel = page.getByRole("button", { name: "Cancel" });
      const save = page.getByRole("button", { name: "Save" });

      await expect.element(close).toHaveFocus();
      for (const control of [section, layout, title, color, cancel, save, close]) {
        await userEvent.keyboard("{Tab}");
        await expect.element(control).toHaveFocus();
      }
      for (const control of [save, cancel, color, title, layout, section, close]) {
        await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
        await expect.element(control).toHaveFocus();
      }

      for (const [trigger, popup] of [
        [layout, page.getByRole("listbox")],
        [color, page.getByRole("dialog", { name: "Accent colour picker" })],
      ] as const) {
        await userEvent.keyboard("{Tab}{Tab}");
        await expect.element(trigger).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        await expect.element(popup).toBeVisible();

        await userEvent.keyboard("{Escape}");
        await expect.element(popup).not.toBeInTheDocument();
        await expect.element(trigger).toHaveFocus();
      }

      await userEvent.keyboard("{Escape}");
      await expect.element(close).not.toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(openerElement);
    } finally {
      await mounted.unmount();
    }
  });

  it("restores the settings opener after closing Layout and the sheet, including on reopen", async () => {
    await page.viewport(900, 700);
    const mounted = await mountSettings();
    try {
      const opener = page.getByRole("button", { name: "Open settings" });
      const openerElement = opener.element();
      const dialog = page.getByRole("dialog", { name: entry.title });
      const layout = dialog.getByRole("combobox", { name: "Layout" });
      const options = page.getByRole("listbox");

      for (const _ of [1, 2]) {
        await opener.click();
        await layout.click();
        await expect.element(options).toBeVisible();
        await userEvent.keyboard("{Escape}");
        await expect.element(options).not.toBeInTheDocument();
        await expect.element(layout).toHaveFocus();

        await userEvent.keyboard("{Escape}");
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.poll(() => document.activeElement).toBe(openerElement);
        await expect.element(opener).toHaveFocus();
      }
    } finally {
      await mounted.unmount();
    }
  });

  it.each([
    { width: 320, textSize: "100%" },
    { width: 900, textSize: "200%" },
    { width: 320, textSize: "200%" },
  ])(
    "exposes invalid fields, error copy and footer at $width CSS px and $textSize root text",
    async ({ width, textSize }) => {
      await page.viewport(width, 640);
      const root = document.documentElement;
      const originalFontSize = root.style.fontSize;
      root.style.fontSize = textSize;
      const mounted = await mountSettings();
      try {
        expect(window.innerWidth).toBe(width);
        expect(getComputedStyle(root).fontSize).toBe(textSize === "200%" ? "32px" : "16px");
        await page.getByRole("button", { name: "Open settings" }).click();
        const dialog = page.getByRole("dialog", { name: entry.title });
        const save = dialog.getByRole("button", { name: "Save" });
        const cancel = dialog.getByRole("button", { name: "Cancel" });
        const layout = dialog.getByRole("combobox", { name: "Layout" });
        const title = dialog.getByRole("textbox", { name: "Title" });
        await layout.click();
        await page.getByRole("option", { name: "Unavailable" }).click();
        await userEvent.clear(title);
        await save.click();

        await expect
          .element(layout)
          .toHaveAccessibleDescription("Choose the layout for this item. " + layoutError);
        await expect.element(layout).toHaveAttribute("aria-invalid", "true");
        await expect.element(title).toHaveAccessibleDescription("Enter a title.");
        await expect.element(title).toHaveAttribute("aria-invalid", "true");

        const summary = dialog.getByText("title: Enter a title.");
        const fieldError = dialog.getByText(layoutError, { exact: true });
        await expect.element(summary).toHaveAttribute("role", "alert");
        const scrollBody = summary.element().closest(".sc-app-sheet-body");
        if (!scrollBody) throw new Error("Expected a scrollable settings body");
        expect(scrollBody.scrollWidth).toBe(scrollBody.clientWidth);
        await expect.element(layout).toHaveFocus();
        const errorElement = fieldError.element();
        errorElement.scrollIntoView({ block: "center" });
        const errorText = document.createRange();
        errorText.selectNodeContents(errorElement);
        const errorBounds = errorText.getBoundingClientRect();
        const fieldBodyBounds = scrollBody.getBoundingClientRect();
        expect(errorBounds.left).toBeGreaterThanOrEqual(fieldBodyBounds.left - 1);
        expect(errorBounds.right).toBeLessThanOrEqual(fieldBodyBounds.right + 1);

        summary.element().scrollIntoView({ block: "end" });
        const errorRect = summary.element().getBoundingClientRect();
        const bodyRect = scrollBody.getBoundingClientRect();
        expect(errorRect.top).toBeGreaterThanOrEqual(bodyRect.top - 1);
        expect(errorRect.bottom).toBeLessThanOrEqual(bodyRect.bottom + 1);
        for (const button of [cancel, save]) {
          const element = button.element();
          const rect = element.getBoundingClientRect();
          expect(rect.left).toBeGreaterThanOrEqual(0);
          expect(rect.right).toBeLessThanOrEqual(width);
          expect(
            element.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            ),
          ).toBe(true);
        }

        await cancel.click();
        await expect.element(dialog).not.toBeInTheDocument();
      } finally {
        await mounted.unmount();
        root.style.fontSize = originalFontSize;
      }
    },
  );
});

async function mountSettings() {
  const editor = new Editor({
    extensions: [
      StarterKit,
      targetNode,
      createScaffoldCapabilitiesStorageExtension(createScaffoldApplication().capabilities),
      createTestNodeIdentityExtension(),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: targetNode.name,
          attrs: {
            id: targetId,
            settings: { layout: "standard", title: "Example", color: "#161d77" },
          },
        },
      ],
    },
  });
  const mounted = await render(<SettingsHarness editor={editor} />);
  return {
    async unmount() {
      await mounted.unmount();
      editor.destroy();
    },
  };
}

function SettingsHarness({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setContainer} className="sc-app radix-themes light">
      <OverlayBoundary container={container} kind="viewport">
        <button type="button" onClick={() => setOpen(true)}>
          Open settings
        </button>
        {open ? (
          <ConfigurationSettingsSheet
            editor={editor}
            entry={entry}
            nodeType={targetNode.name}
            pos={0}
            targetId={targetId}
            open={open}
            onOpenChange={setOpen}
          />
        ) : null}
      </OverlayBoundary>
    </div>
  );
}
