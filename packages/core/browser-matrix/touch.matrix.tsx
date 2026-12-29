import { EditorContent } from "@tiptap/react";
import { createSequencingRuntimeEditor } from "@/editor/surfaces/testing/fixtures/sequencing-runtime-editor";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vite-plus/test";
import { commands, page } from "vite-plus/test/browser/context";

import "@/styles/globals.css";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { Switch } from "@/ui/components/Switch/Switch";

function requireTouchCommand(
  value: object,
): asserts value is { tapSwitch(): Promise<void>; tapMoveUp(): Promise<void> } {
  if (
    !("tapSwitch" in value) ||
    typeof value.tapSwitch !== "function" ||
    !("tapMoveUp" in value) ||
    typeof value.tapMoveUp !== "function"
  ) {
    throw new Error("Run this fixture with the browser matrix configuration.");
  }
}

it("delivers one touch change per tap to the labelled preference at 320px", async () => {
  const browser = commands;
  requireTouchCommand(browser);
  await page.viewport(320, 480);
  const onChange = vi.fn();
  const pointers: string[] = [];
  render(
    <AppThemeProvider appearance="dark">
      <div>
        <label htmlFor="labels">Show labels</label>
        <Switch
          id="labels"
          onCheckedChange={onChange}
          onPointerDown={(event) => pointers.push(event.pointerType)}
        />
      </div>
    </AppThemeProvider>,
  );

  const toggle = screen.getByRole("switch", { name: "Show labels" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
  await browser.tapSwitch();
  expect(toggle).toHaveAttribute("aria-checked", "true");
  await browser.tapSwitch();
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(pointers).toEqual(["touch", "touch"]);
  expect(onChange.mock.calls).toEqual([[true], [false]]);
});

it("moves the second Sequencing item up one position with a single tap", async () => {
  const browser = commands;
  requireTouchCommand(browser);
  await page.viewport(320, 576);
  const editor = createSequencingRuntimeEditor();
  const view = render(
    createAssessmentRuntimeTestRoot({
      children: (
        <div style={{ width: "320px", height: "576px", containerType: "inline-size" }}>
          <EditorContent editor={editor} />
        </div>
      ),
    }),
  );
  try {
    const button = await screen.findByRole("button", { name: /^Move .+ up, position 2 of 3$/ });
    const row = button.closest("li");
    if (!row) throw new Error("Missing Sequencing item");
    const label = row.getAttribute("aria-label");
    const pointers: string[] = [];
    button.addEventListener("pointerdown", (event) => pointers.push(event.pointerType));
    await browser.tapMoveUp();
    await expect.poll(() => row.parentElement?.firstElementChild === row).toBe(true);
    expect(pointers).toEqual(["touch"]);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(view.container).toHaveTextContent(`${label} moved to position 1 of 3.`);
  } finally {
    view.unmount();
    editor.destroy();
  }
});
