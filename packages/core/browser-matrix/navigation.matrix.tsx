import { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
} from "@/composition/authoring/create-authoring-composition";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { CopyBlock } from "@/editor/shell/bubbles/block/actions/CopyBlock";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { Button } from "@/ui/components/Button/Button";
import { Input } from "@/ui/components/Input/Input";
import * as ToggleGroup from "@/ui/components/ToggleGroup/ToggleGroup";
import * as Tooltip from "@/ui/components/Tooltip/Tooltip";

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  vi.restoreAllMocks();
});

it("moves keyboard focus within the editor's shared toggle group and activates by keyboard and pointer", async () => {
  await render(
    <AppThemeProvider appearance="light">
      <div>
        <Button disabled>Unavailable</Button>
        <ToggleGroup.Root type="single" defaultValue="left" aria-label="Alignment">
          <ToggleGroup.Item value="left">Left</ToggleGroup.Item>
          <ToggleGroup.Item value="center">Center</ToggleGroup.Item>
          <ToggleGroup.Item value="right" disabled>
            Right
          </ToggleGroup.Item>
        </ToggleGroup.Root>
        <Input aria-label="Continue editing" />
      </div>
    </AppThemeProvider>,
  );
  await document.fonts.ready;

  const left = page.getByRole("radio", { name: "Left" });
  const center = page.getByRole("radio", { name: "Center" });
  await userEvent.tab();
  await expect.element(left).toHaveFocus();
  expect(left.element().matches(":focus-visible")).toBe(true);
  await expect.element(left).toBeChecked();

  await userEvent.keyboard("{ArrowRight}");
  await expect.element(center).toHaveFocus();
  await expect.element(left).toBeChecked();
  await userEvent.keyboard(" ");
  await expect.element(center).toBeChecked();

  await userEvent.keyboard("{ArrowRight}");
  await expect.element(left).toHaveFocus();
  await expect.element(center).toBeChecked();
  await userEvent.tab();
  const input = page.getByRole("textbox", { name: "Continue editing" });
  await expect.element(input).toHaveFocus();
  await userEvent.keyboard("Draft");
  await expect.element(input).toHaveValue("Draft");

  await left.click();
  await expect.element(left).toBeChecked();
  await expect.element(center).not.toBeChecked();
});

it("copies a Flashcards block by pointer and inserts a fresh identity through HTML clipboard fallback", async () => {
  const { authoring: composition } = createScaffoldApplication();
  const created = createActivityDocumentContent({
    authoringEnvironment: createCourseDocumentAuthoringEnvironment({ composition }),
    blockActionIds: ["flashcard", "mcq"],
  });
  if (created.isErr()) throw new Error(created.error.reason);

  const source = new Editor({
    extensions: createCourseDocumentAuthoringExtensions({ composition, editable: true }),
    content: created.value,
  });
  editors.push(source);
  const destination = new Editor({
    extensions: createCourseDocumentAuthoringExtensions({ composition, editable: true }),
    content: createScaffoldDocumentContent({ mode: "page", surfaceId: "matrixdest01" }),
    editorProps: { attributes: { role: "textbox", "aria-label": "Paste destination" } },
  });
  editors.push(destination);

  const original = requirePresent(flashcards(source)[0]);
  const sourceBefore = source.getJSON();
  const destinationBefore = destination.getJSON();
  expect(flashcards(destination)).toHaveLength(0);

  await render(
    <AppThemeProvider appearance="light">
      <Tooltip.Provider>
        <div data-testid="clipboard-source" />
        <CopyBlock editor={source} targetId={String(original.attrs["id"])} nodeType="flashcard" />
        <div data-testid="clipboard-destination" />
      </Tooltip.Provider>
    </AppThemeProvider>,
  );
  // Mount the production ProseMirror views without the surrounding authoring shell.
  page.getByTestId("clipboard-source").element().append(source.view.dom);
  page.getByTestId("clipboard-destination").element().append(destination.view.dom);
  await document.fonts.ready;

  const writes = vi.spyOn(DataTransfer.prototype, "setData");
  await page.getByRole("button", { name: "Copy block", exact: true }).click();
  expect(source.view.hasFocus()).toBe(true);
  expect(source.getJSON()).toEqual(sourceBefore);
  expect(destination.getJSON()).toEqual(destinationBefore);
  const plain = requirePresent(writes.mock.calls.find(([type]) => type === "text/plain")?.[1]);
  expect(plain).toBe("Block: Flashcards");
  const html = requirePresent(writes.mock.calls.find(([type]) => type === "text/html")?.[1]);
  expect(html).toContain("data-scaffold-structural-fragment");

  const target = page.getByRole("textbox", { name: "Paste destination" });
  await target.getByRole("paragraph").click();
  expect(destination.view.hasFocus()).toBe(true);

  // The native copy event writes the carrier. Relay only the portable formats
  // through a DOM paste event to avoid OS clipboard permissions and sanitizers.
  const transfer = new DataTransfer();
  transfer.setData("text/plain", plain);
  transfer.setData("text/html", html);
  const paste = new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
  });
  // Firefox does not expose the supplied payload consistently via ClipboardEventInit.
  Object.defineProperty(paste, "clipboardData", { value: transfer });
  target.element().dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);

  const copied = flashcards(destination);
  expect(copied).toHaveLength(1);
  const pasted = requirePresent(copied[0]);
  expect(pasted.attrs["id"]).toEqual(expect.any(String));
  expect(pasted.attrs["id"]).not.toBe(original.attrs["id"]);
  expect(pasted.textContent).toBe(original.textContent);
  expect(source.getJSON()).toEqual(sourceBefore);
});

function flashcards(editor: Editor): ProseMirrorNode[] {
  const cards: ProseMirrorNode[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "flashcard") cards.push(node);
  });
  return cards;
}
