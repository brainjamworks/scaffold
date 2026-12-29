import { tabToControl } from "@/editor/testing/tab-to-control";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";

import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { Button } from "@/ui/components/Button/Button";
import * as DropdownMenu from "@/ui/components/DropdownMenu/DropdownMenu";
import * as Popover from "@/ui/components/Popover/Popover";
import { WorkspaceDialog } from "@/ui/components/WorkspaceDialog/WorkspaceDialog";
import { Sheet } from "@/ui/components/app/Sheet/Sheet";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";

type Appearance = "light" | "dark";

function OverlayFixture({
  appearance,
  children,
}: Readonly<{ appearance: Appearance; children: ReactNode }>) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  return (
    <AppThemeProvider appearance={appearance}>
      <div ref={setContainer} style={{ position: "fixed", inset: 0, padding: 8 }}>
        <OverlayBoundary container={container} kind="viewport">
          {children}
        </OverlayBoundary>
      </div>
    </AppThemeProvider>
  );
}

function expectTheme(element: Element, appearance: Appearance) {
  expect(element.closest(".sc-app")).toHaveAttribute("data-scaffold-color-mode", appearance);
  expect(getComputedStyle(element).colorScheme).toBe(appearance);
}

function receivesPointer(element: Element): boolean {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
  return (
    width > 0 &&
    height > 0 &&
    left >= -1 &&
    top >= -1 &&
    right <= window.innerWidth + 1 &&
    bottom <= window.innerHeight + 1 &&
    element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
  );
}

const viewport = { width: 320, height: 540 };
let textSizeOverride: HTMLStyleElement;

beforeEach(async () => {
  await page.viewport(viewport.width, viewport.height);
  textSizeOverride = document.createElement("style");
  textSizeOverride.textContent = "html { font-size: 32px !important; }";
  document.head.append(textSizeOverride);
  await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe("32px");
  expect(window.innerWidth).toBe(viewport.width);
});

afterEach(() => {
  textSizeOverride.remove();
});

describe.each(["light", "dark"] as const)("shared overlays in %s appearance", (appearance) => {
  it.each([
    { name: "Sheet", Modal: Sheet, Footer: Sheet.Footer },
    { name: "WorkspaceDialog", Modal: WorkspaceDialog, Footer: WorkspaceDialog.Actions },
  ])("$name names the dialog and keeps its controls operable", async ({ Modal, Footer }) => {
    const save = vi.fn();
    await render(
      <OverlayFixture appearance={appearance}>
        <Modal.Root>
          <Modal.Trigger asChild>
            <Button>Open settings</Button>
          </Modal.Trigger>
          <Modal.Content>
            <Modal.Header>
              <div>
                <Modal.Title>Settings</Modal.Title>
                <Modal.Description>Choose how this workspace is displayed.</Modal.Description>
              </div>
              {Modal === WorkspaceDialog && <WorkspaceDialog.Close />}
            </Modal.Header>
            <Modal.Body />
            <Footer>
              <Button onClick={save}>Save</Button>
            </Footer>
          </Modal.Content>
        </Modal.Root>
      </OverlayFixture>,
    );

    const launcher = page.getByRole("button", { name: "Open settings" });
    await tabToControl();
    await expect.element(launcher).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await expect
      .element(dialog)
      .toHaveAccessibleDescription("Choose how this workspace is displayed.");
    expectTheme(dialog.element(), appearance);
    const close = dialog.getByRole("button", { name: /^Close/ });
    const saveButton = dialog.getByRole("button", { name: "Save" });
    await expect.element(close).toHaveFocus();
    await tabToControl();
    await expect.element(saveButton).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(close).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(launcher).toHaveFocus();

    await launcher.click();
    await expect.poll(() => receivesPointer(saveButton.element())).toBe(true);
    await saveButton.click();
    expect(save).toHaveBeenCalledTimes(1);
    await expect.poll(() => receivesPointer(close.element())).toBe(true);
    await close.click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("names and describes the popover and returns focus after Escape", async () => {
    await render(
      <OverlayFixture appearance={appearance}>
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button>Show feedback</Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              aria-labelledby="feedback-title"
              aria-describedby="feedback-description"
              collisionPadding={8}
            >
              <h2 id="feedback-title">Feedback</h2>
              <p id="feedback-description">Review your answer.</p>
              <Popover.Close asChild>
                <Button>Close feedback</Button>
              </Popover.Close>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </OverlayFixture>,
    );
    const launcher = page.getByRole("button", { name: "Show feedback" });
    await tabToControl();
    await expect.element(launcher).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    const dialog = page.getByRole("dialog", { name: "Feedback", exact: true });
    await expect.element(dialog).toHaveAccessibleDescription("Review your answer.");
    expectTheme(dialog.element(), appearance);
    const close = dialog.getByRole("button", { name: "Close feedback" });
    await expect.poll(() => receivesPointer(close.element())).toBe(true);
    await tabToControl();
    await expect.element(close).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(launcher).toHaveFocus();

    await launcher.click();
    await expect.poll(() => receivesPointer(close.element())).toBe(true);
    await close.click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("exposes the menu and supports keyboard entry, navigation, dismissal and pointer selection", async () => {
    const rename = vi.fn();
    await render(
      <OverlayFixture appearance={appearance}>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button>Page actions</Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content collisionPadding={8}>
              <DropdownMenu.Item disabled>Archive page</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={rename}>Rename page</DropdownMenu.Item>
              <DropdownMenu.Item>Duplicate page</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </OverlayFixture>,
    );
    const launcher = page.getByRole("button", { name: "Page actions" });
    await tabToControl();
    await expect.element(launcher).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    const menu = page.getByRole("menu", { name: "Page actions" });
    const renameItem = menu.getByRole("menuitem", { name: "Rename page" });
    const duplicateItem = menu.getByRole("menuitem", { name: "Duplicate page" });
    await expect.poll(() => receivesPointer(renameItem.element())).toBe(true);
    expectTheme(menu.element(), appearance);
    await expect.element(renameItem).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(duplicateItem).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    await expect.element(renameItem).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(menu).not.toBeInTheDocument();
    await expect.element(launcher).toHaveFocus();

    await launcher.click();
    await expect.poll(() => receivesPointer(renameItem.element())).toBe(true);
    await renameItem.hover();
    await expect.element(renameItem).toHaveFocus();
    await renameItem.click();
    expect(rename).toHaveBeenCalledTimes(1);
    await expect.element(menu).not.toBeInTheDocument();
  });
});
