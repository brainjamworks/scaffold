import "@/styles/globals.css";
import { Editor } from "@tiptap/react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { EditorShell } from "@/editor/shell/chrome/EditorShell";
import { Toolbar } from "@/editor/shell/chrome/Toolbar";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";

import { RichTextBubbleMenu } from "./RichTextBubbleMenu";

const composition = createCoreScaffoldAuthoringComposition();

function mountEditor() {
  const stage = document.createElement("div");
  const editor = new Editor({
    element: stage,
    content: createScaffoldDocumentContent({ mode: "page" }),
    extensions: createCourseDocumentAuthoringExtensions({ composition, editable: true }),
  });
  let start = 0;
  editor.state.doc.descendants((node, position) => {
    if (start === 0 && node.type.name === "paragraph") start = position + 1;
  });
  expect(start).toBeGreaterThan(0);
  editor.commands.setTextSelection(start);
  expect(editor.commands.insertContent("Sample text")).toBe(true);
  return { editor, stage, start };
}

function expectHittable(element: Element) {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  expect(left).toBeGreaterThanOrEqual(0);
  expect(right).toBeLessThanOrEqual(window.innerWidth);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))).toBe(
    true,
  );
}

it.each([16, 32])(
  "reaches formatting and Link from a live selection at 320px and %spx root text",
  async (rootSize) => {
    await page.viewport(320, 560);
    const previousFontSize = document.documentElement.style.fontSize;
    document.documentElement.style.fontSize = `${rootSize}px`;
    const host = document.body.appendChild(document.createElement("div"));
    host.style.height = "100dvh";
    const { editor, stage, start } = mountEditor();
    const other = mountEditor();
    const root = createRoot(host);

    try {
      flushSync(() =>
        root.render(
          <OverlayBoundary container={host} kind="viewport">
            <EditorShell
              style={{ height: "100%" }}
              scrollModel="contained"
              leftRail={<Toolbar editor={editor} />}
              stage={
                <div ref={(node) => node?.append(stage, other.stage)}>
                  <OverlayBoundary container={host} collisionBoundary={host} kind="contained">
                    <RichTextBubbleMenu editor={editor} pluginKey="format-first" />
                    <RichTextBubbleMenu editor={other.editor} pluginKey="format-second" />
                  </OverlayBoundary>
                  <button type="button">After editors</button>
                </div>
              }
            />
          </OverlayBoundary>,
        ),
      );

      editor.view.focus();
      await userEvent.keyboard("{Tab}");
      const normalTabTarget = document.activeElement;
      editor.view.focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      const normalReverseTabTarget = document.activeElement;
      editor.view.focus();
      editor.commands.setTextSelection({ from: start, to: start + 6 });
      await expect.poll(() => document.getSelection()?.toString()).toBe("Sample");
      await expect
        .poll(() =>
          editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to),
        )
        .toBe("Sample");
      const selection = editor.state.selection;
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(normalTabTarget);
      editor.view.focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement).toBe(normalReverseTabTarget);
      editor.view.focus();

      const bold = page.getByRole("button", { name: "Bold", exact: true });
      const italic = page.getByRole("button", { name: "Italic", exact: true });
      const alignment = page.getByRole("button", { name: "Text alignment", exact: true });
      const link = page.getByRole("button", { name: "Link", exact: true });
      const url = page.getByRole("textbox", { name: "URL" });
      const apply = page.getByRole("button", { name: "Apply link" });
      const shortcut = "{Alt>}{F10}{/Alt}";
      const mod = /Mac/.test(navigator.platform) ? "Meta" : "Control";
      await userEvent.keyboard(`{${mod}>}b{/${mod}}`);
      expect(editor.isActive("bold")).toBe(true);
      expect(document.activeElement).toBe(editor.view.dom);

      expect(editor.view.dom.getAttribute("aria-keyshortcuts")).toContain("Alt+F10");
      await userEvent.keyboard(shortcut);
      await expect.element(bold).toHaveFocus();
      const firstToolbar = bold.element().closest('[role="toolbar"]');
      if (!firstToolbar) throw new Error("Expected the text formatting toolbar");
      expect(firstToolbar.getAttribute("aria-keyshortcuts")).toBe("Alt+F10");
      const hint = page.getByText("Alt+F10", { exact: true });
      await expect.element(hint).toBeVisible();
      expectHittable(hint.element());
      await userEvent.keyboard("{ArrowRight}");
      await expect.element(italic).toHaveFocus();
      await userEvent.keyboard("{End}");
      await expect.element(alignment).toHaveFocus();
      expectHittable(alignment.element());
      await userEvent.keyboard("{Home}");
      await expect.element(bold).toHaveFocus();
      expectHittable(bold.element());
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => document.activeElement).toBe(editor.view.dom);
      await expect.element(bold).not.toBeInTheDocument();
      expect(editor.state.selection.eq(selection)).toBe(true);

      await userEvent.keyboard(shortcut);
      await expect.element(bold).toHaveFocus();
      await userEvent.keyboard("{End}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
      await expect.element(link).toHaveFocus();
      expectHittable(link.element());
      await userEvent.keyboard("{Enter}");
      await expect.element(url).toHaveFocus();
      expectHittable(url.element());
      expectHittable(apply.element());
      await userEvent.keyboard("{Escape}");
      await expect.element(link).toHaveFocus();
      await expect.element(url).not.toBeInTheDocument();
      expect(editor.state.selection.eq(selection)).toBe(true);

      await userEvent.keyboard("{Enter}");
      await expect.element(url).toHaveFocus();
      await userEvent.keyboard("{Tab}");
      await expect.element(apply).toHaveFocus();
      await userEvent.keyboard("{Tab}");
      await expect.element(link).toHaveFocus();
      await expect.element(url).not.toBeInTheDocument();
      await userEvent.keyboard("{Tab}");
      await expect
        .element(page.getByRole("button", { name: "Font size", exact: true }))
        .toHaveFocus();
      await userEvent.keyboard("{ArrowLeft}{Enter}");
      await expect.element(url).toHaveFocus();
      await userEvent.keyboard("example.com");
      await userEvent.keyboard("{Tab}");
      await expect.element(apply).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => document.activeElement).toBe(editor.view.dom);
      expect(editor.getHTML()).toContain('href="https://example.com"');
      expect(other.editor.getHTML()).not.toContain("href=");
      expect(editor.state.selection.eq(selection)).toBe(true);
      expect(document.documentElement.scrollWidth).toBe(320);

      await userEvent.keyboard(shortcut);
      await expect.element(bold).toHaveFocus();
      await userEvent.keyboard("{Home}");
      const more = page.getByRole("button", { name: "Show more actions" });
      expectHittable(more.element());
      const toolbar = page.getByRole("toolbar", { name: "Text formatting" }).element();
      expect(more.element().getAttribute("aria-controls")).toBe(toolbar.id);
      const beforePaging = toolbar.scrollLeft;
      await more.click();
      await expect.poll(() => toolbar.scrollLeft).toBeGreaterThan(beforePaging);
      expect(editor.state.selection.eq(selection)).toBe(true);
      await userEvent.keyboard("{End}");
      await expect.element(alignment).toHaveFocus();
      await userEvent.keyboard("{Tab}{Tab}");
      expect(firstToolbar.parentElement?.contains(document.activeElement)).toBe(false);

      editor.view.focus();
      await userEvent.keyboard(shortcut);
      await expect.element(bold).toHaveFocus();
      await userEvent.keyboard("{End}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
      await link.click();
      await expect.element(url).toHaveFocus();
      const remove = page.getByRole("button", { name: "Remove link" });
      expectHittable(remove.element());
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await expect.element(remove).toHaveFocus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      await expect.element(link).toHaveFocus();
      expect(editor.state.selection.eq(selection)).toBe(true);

      other.editor.view.focus();
      other.editor.commands.setTextSelection({ from: other.start, to: other.start + 2 });
      await expect.poll(() => other.editor.state.selection.empty).toBe(false);
      await userEvent.keyboard(shortcut);
      await expect
        .poll(() => {
          const toolbar = document.activeElement?.closest('[role="toolbar"]');
          return Boolean(toolbar && toolbar !== firstToolbar);
        })
        .toBe(true);
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(other.editor.view.dom);
      other.editor.commands.setTextSelection(other.start);
      await userEvent.keyboard(shortcut);
      expect(document.activeElement).toBe(other.editor.view.dom);
      await userEvent.keyboard("Z");
      expect(other.editor.state.doc.textContent).toContain("Z");
      expect(editor.state.doc.textContent).not.toContain("Z");
    } finally {
      root.unmount();
      editor.destroy();
      other.editor.destroy();
      host.remove();
      document.documentElement.style.fontSize = previousFontSize;
    }
  },
);

it("releases the shortcut and pending focus when the bubble unmounts during keyboard entry", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const { editor, stage, start } = mountEditor();
  const next = document.body.appendChild(document.createElement("button"));
  document.body.append(stage);
  const root = createRoot(host);
  const dom = editor.view.dom;
  dom.setAttribute("aria-keyshortcuts", "Control+S");
  const observe = vi.spyOn(ResizeObserver.prototype, "observe");
  const disconnect = vi.spyOn(ResizeObserver.prototype, "disconnect");
  const enter = () =>
    dom.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F10",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  try {
    flushSync(() =>
      root.render(
        <OverlayBoundary container={host} kind="viewport">
          <RichTextBubbleMenu editor={editor} pluginKey="interrupted-entry" />
        </OverlayBoundary>,
      ),
    );
    editor.view.focus();
    editor.commands.setTextSelection({ from: start, to: start + 6 });
    await expect.poll(() => dom.getAttribute("aria-keyshortcuts")).toBe("Control+S Alt+F10");
    const observers = observe.mock.calls.flatMap(([target], index) =>
      target.matches("[data-rich-text-bubble]") ? [observe.mock.contexts[index]] : [],
    );
    expect(observers.length).toBeGreaterThan(0);
    expect(enter()).toBe(false);
    flushSync(() => root.render(null));
    next.focus();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    for (const observer of observers) expect(disconnect.mock.contexts).toContain(observer);
    expect(document.activeElement).toBe(next);
    expect(dom.getAttribute("aria-keyshortcuts")).toBe("Control+S");
    editor.view.focus();
    expect(enter()).toBe(true);
    expect(document.activeElement).toBe(dom);
  } finally {
    observe.mockRestore();
    disconnect.mockRestore();
    root.unmount();
    editor.destroy();
    stage.remove();
    next.remove();
    host.remove();
  }
});
