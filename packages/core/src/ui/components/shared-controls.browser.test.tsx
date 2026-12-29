import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";

import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { requirePresent } from "@/ui/testing/require-present";

import { Button } from "./Button/Button";
import { IconButton } from "./IconButton/IconButton";
import { Field, FieldError, HelpText, Input, Label } from "./Input/Input";
import {
  AppNotificationsProvider,
  useAppNotifications,
} from "./app/AppNotifications/AppNotifications";
import { AppShellState } from "./app/AppShellState/AppShellState";
import { EmptyState } from "./app/EmptyState/EmptyState";
import { CourseButton } from "./course/CourseActions/CourseActions";
import { CourseAuthoringTextField } from "./course/CourseInputs/CourseInputs";

function PinAction() {
  const [pinned, setPinned] = useState(false);
  return (
    <IconButton aria-label="Pin inspector" aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
      <span aria-hidden>◆</span>
    </IconButton>
  );
}

describe("shared controls in Chromium", () => {
  it.each(["light", "dark"] as const)(
    "renders usable App action states in %s",
    async (appearance) => {
      const unavailable = vi.fn();
      let completeSave!: () => void;
      const completion = new Promise<void>((resolve) => {
        completeSave = resolve;
      });
      const save = vi.fn(() => completion);

      await render(
        <AppThemeProvider appearance={appearance}>
          <div>
            <Button disabled onClick={unavailable}>
              Unavailable
            </Button>
            <PinAction />
            <AppNotificationsProvider appearance={appearance}>
              <SaveAction save={save} />
            </AppNotificationsProvider>
            <Button aria-pressed="true">Show grid</Button>
          </div>
        </AppThemeProvider>,
      );

      const disabled = page.getByRole("button", { name: "Unavailable" }).element();
      expect(disabled).toBeDisabled();
      expect(getComputedStyle(disabled).pointerEvents).toBe("none");
      const pin = page.getByRole("button", { name: "Pin inspector" }).element();
      const restBackground = getComputedStyle(pin).backgroundColor;
      await userEvent.hover(pin);
      await expect.poll(() => getComputedStyle(pin).backgroundColor).not.toBe(restBackground);
      await userEvent.unhover(pin);

      await userEvent.tab();
      expect(pin).toHaveFocus();
      expect(pin.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(pin).outlineStyle).toBe("solid");
      expect(getComputedStyle(pin).outlineWidth).toBe("2px");
      expect(pin).toHaveAttribute("aria-pressed", "false");
      await userEvent.keyboard(" ");
      expect(pin).toHaveAttribute("aria-pressed", "true");
      const grid = page.getByRole("button", { name: "Show grid" }).element();
      for (const toggle of [pin, grid]) {
        expect(getComputedStyle(toggle).boxShadow).toContain("inset");
      }
      expect(getComputedStyle(pin).outlineStyle).toBe("solid");
      await userEvent.click(pin);
      expect(getComputedStyle(pin).boxShadow).toBe("none");
      expect(pin).toHaveAttribute("aria-pressed", "false");

      await userEvent.tab();
      const saveButton = page.getByRole("button", { name: "Save changes" }).element();
      expect(saveButton).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(page.getByRole("button", { name: "Saving settings" }).element()).toBe(saveButton);
      expect(saveButton).toHaveAttribute("aria-busy", "true");
      expect(saveButton).toHaveAttribute("aria-disabled", "true");
      await userEvent.keyboard("{Enter} ");
      expect(save).toHaveBeenCalledTimes(1);
      expect(saveButton).toHaveFocus();

      completeSave();
      await expect.element(page.getByRole("button", { name: "Save changes" })).toHaveFocus();
      expect(saveButton).not.toHaveAttribute("aria-busy", "true");
      const success = page.getByRole("status").filter({ hasText: "Settings saved" });
      await expect.element(success).toHaveAttribute("aria-live", "polite");
      expect(unavailable).not.toHaveBeenCalled();
    },
  );

  it("updates an invalid App field's description and visual state while retaining focus", async () => {
    await render(
      <AppThemeProvider appearance="light">
        <div>
          <TitleField />
        </div>
      </AppThemeProvider>,
    );

    const title = page.getByRole("textbox", { name: "Title" }).element();
    expect(title).toHaveAccessibleDescription("Shown in the outline.");
    await userEvent.tab();
    expect(title).toHaveFocus();
    const validBorder = getComputedStyle(title).getPropertyValue("--color-primary").trim();
    const invalidBorder = getComputedStyle(title).getPropertyValue("--color-error").trim();
    await userEvent.keyboard("{End}{Backspace}");
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(title).toHaveAccessibleDescription("Shown in the outline. Enter a title.");
    expect(page.getByRole("alert").element()).toHaveTextContent("Enter a title.");
    await expect.poll(() => getComputedStyle(title).borderTopColor).toBe(invalidBorder);

    await userEvent.keyboard("A");
    expect(title).toHaveFocus();
    expect(title).not.toHaveAttribute("aria-invalid");
    expect(title).toHaveAccessibleDescription("Shown in the outline.");
    expect(page.getByRole("alert").query()).toBeNull();
    await expect.poll(() => getComputedStyle(title).borderTopColor).toBe(validBorder);
  });

  it("makes the empty-state action reachable when a labeled shell wait completes", async () => {
    const add = vi.fn();
    const view = await render(<AppShellState kind="loading" title="Loading configurations" />);
    const loading = page.getByRole("status", { name: "Loading configurations" }).element();
    expect(loading).toHaveAttribute("aria-busy", "true");

    await view.rerender(
      <EmptyState
        title="No configurations yet"
        action={<Button onClick={add}>Add configuration</Button>}
      />,
    );
    expect(page.getByRole("status").query()).toBeNull();
    expect(page.getByText("No configurations yet").element()).toBeVisible();
    await userEvent.tab();
    expect(page.getByRole("button", { name: "Add configuration" }).element()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("keeps mounted App and Course controls on their own theme tokens", async () => {
    const view = await render(<ThemedControls courseAppearance="light" />);
    const appAction = page.getByRole("button", { name: "Save settings" }).element();
    const appField = page.getByRole("textbox", { name: "App title" }).element();
    const courseAction = page.getByRole("button", { name: "Continue lesson" }).element();
    const courseField = page.getByRole("textbox", { name: "Course title" }).element();
    const appBackground = getComputedStyle(appAction).backgroundColor;
    const appFieldBackground = getComputedStyle(appField).backgroundColor;
    const courseFieldSurface = requirePresent(
      courseField.closest(".sc-course-authoring-text-field"),
    );
    const courseFieldStyles = () => getComputedStyle(courseFieldSurface);
    const courseFieldShadow = courseFieldStyles().boxShadow;
    expect(courseFieldShadow).not.toBe("none");

    const courseScope = requirePresent(courseAction.closest(".sc-course"));
    expect(courseScope).toContainElement(courseField);
    expect(courseScope).not.toContainElement(appAction);
    expect(courseScope).not.toContainElement(appField);

    await view.rerender(<ThemedControls courseAppearance="dark" />);
    expect(courseFieldStyles().boxShadow).not.toBe(courseFieldShadow);
    expect(getComputedStyle(appField).backgroundColor).toBe(appFieldBackground);
    expect(getComputedStyle(appAction).backgroundColor).toBe(appBackground);
  });
});

function TitleField() {
  const [title, setTitle] = useState("A");
  const invalid = title.length === 0;
  return (
    <Field>
      <Label htmlFor="settings-title">Title</Label>
      <Input
        id="settings-title"
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
        invalid={invalid}
        aria-describedby={invalid ? "title-help title-error" : "title-help"}
      />
      <HelpText id="title-help">Shown in the outline.</HelpText>
      {invalid && <FieldError id="title-error">Enter a title.</FieldError>}
    </Field>
  );
}

function ThemedControls({ courseAppearance }: { readonly courseAppearance: "light" | "dark" }) {
  return (
    <AppThemeProvider appearance="light">
      <div>
        <Button>Save settings</Button>
        <Input aria-label="App title" />
        <CourseThemeProvider
          appearance={courseAppearance}
          theme={createDefaultPersistedCourseTheme()}
        >
          <CourseButton type="button">Continue lesson</CourseButton>
          <CourseAuthoringTextField aria-label="Course title" />
        </CourseThemeProvider>
      </div>
    </AppThemeProvider>
  );
}

function SaveAction({ save }: { readonly save: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const notifications = useAppNotifications();

  async function saveSettings() {
    if (busy) return;
    setBusy(true);
    await save();
    setBusy(false);
    notifications.notify("success", "Settings saved");
  }

  return (
    <Button
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={() => void saveSettings()}
    >
      {busy ? "Saving settings" : "Save changes"}
    </Button>
  );
}
