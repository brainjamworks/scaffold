import type { PersistedCourseTheme } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import { Result } from "better-result";
import { render as renderBrowserReact } from "vitest-browser-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldDocumentContent } from "@/format/artifact";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import type { ArtifactSavePayload } from "@/host/ports";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

// A missing design hides the course DOM. Observe the real editor through the host.
const host = vi.hoisted(() => ({ editor: null as Editor | null }));
vi.mock("@/editor/shell/authoring/ContentAuthorHost", async (importOriginal) => {
  const { ContentAuthorHost } =
    await importOriginal<typeof import("@/editor/shell/authoring/ContentAuthorHost")>();
  return {
    ContentAuthorHost: (
      props: import("@/editor/shell/authoring/ContentAuthorHost").ContentAuthorHostProps,
    ) => (
      <ContentAuthorHost
        {...props}
        onEditorReady={(editor) => {
          host.editor = editor;
          props.onEditorReady?.(editor);
        }}
      />
    ),
  };
});

const unavailableTheme: PersistedCourseTheme = {
  schemaVersion: 1,
  design: { id: "unavailable-design", revision: "7" },
  colourSystem: { id: "unavailable-colours", revision: "3" },
  overrides: {},
};

describe("course theme panel browser workflow", () => {
  it("selects, resets, undoes, autosaves, and stays independent from dark App chrome", async () => {
    const { ScaffoldAuthoringApp } = await import("@/editor/shell/authoring/ScaffoldAuthoringApp");
    await page.viewport(480, 650);
    let editor: Editor | null = null;
    const savedBundles: ArtifactSavePayload[] = [];
    const content = createScaffoldDocumentContent({
      mode: "page",
      surfaceId: "themepage001",
    });
    const courseDocument = content.content?.[0];
    const surface = courseDocument?.content?.[0];
    if (!courseDocument?.attrs || !surface) {
      throw new Error("Expected a Course document with attributes and a Page surface");
    }
    courseDocument.attrs["theme"] = unavailableTheme;
    surface.content = [
      {
        type: "heading",
        attrs: { id: "themehead001", level: 1 },
        content: [{ type: "text", text: "Theme heading" }],
      },
      {
        type: "paragraph",
        attrs: { id: "themebody001" },
        content: [{ type: "text", text: "Theme body copy" }],
      },
    ];
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "theme-browser-artifact",
          title: "Theme browser",
          mode: "page",
          content,
        }}
        services={{
          artifactPersistence: {
            saveArtifact: async (bundle) => {
              savedBundles.push(bundle);
              return Result.ok({ artifactRevision: "theme-browser-revision" });
            },
          },
          learnerPublication: {
            getStatus: async () =>
              Result.ok({
                currentArtifactRevision: "theme-browser-initial",
                publishedArtifactRevision: null,
                publishedAt: null,
              }),
            publish: vi.fn(),
          },
          media: null,
        }}
      />,
    );

    try {
      await waitForCondition(() => host.editor !== null);
      editor = host.editor;
      const openTheme = await waitForElement<HTMLButtonElement>(
        document,
        'button[aria-label="Open course theme"]',
      );
      openTheme.click();
      let panel = await waitForElement<HTMLElement>(
        document,
        '[role="dialog"].sc-course-theme-panel',
      );

      expect(panel.getBoundingClientRect().width).toBeLessThanOrEqual(480);
      expect(panel.textContent).toContain("Saved design unavailable-design@7 is unavailable.");
      expect(panel.textContent).toContain(
        "Saved colour system unavailable-colours@3 is unavailable.",
      );
      expect(panel.querySelectorAll('.sc-settings-card-select[role="radiogroup"]')).toHaveLength(2);
      expect(panel.querySelectorAll('[role="radio"][data-state="on"]')).toHaveLength(0);
      expect(panel.querySelectorAll(".sc-settings-color-field__trigger")).toHaveLength(0);

      requireElement<HTMLButtonElement>(panel, 'button[aria-label="Reset complete theme"]').click();
      await waitForCondition(() => themesEqual(readEditorTheme(editor), defaultTheme()));
      await waitForCondition(() => savedBundles.length > 0, 1_500);
      expect(readBundleTheme(savedBundles.at(-1))).toEqual(defaultTheme());

      requireElement<HTMLButtonElement>(panel, 'button[aria-label="Close course theme"]').click();
      const undo = await waitForElement<HTMLButtonElement>(
        document,
        'button[aria-label="Undo"]:not(:disabled)',
      );
      undo.click();
      await waitForCondition(() => themesEqual(readEditorTheme(editor), unavailableTheme));

      openTheme.click();
      panel = await waitForElement<HTMLElement>(document, '[role="dialog"].sc-course-theme-panel');
      requireElement<HTMLButtonElement>(
        panel,
        'button[aria-label="Use Scaffold Flow design"]',
      ).click();
      await waitForCondition(() => themesEqual(readEditorTheme(editor), defaultTheme()));
      await waitForCondition(
        () =>
          panel
            .querySelector('[role="radio"][aria-label="Use Scaffold Flow design"]')
            ?.getAttribute("data-state") === "on",
      );

      const bodyFont = requireElement<HTMLButtonElement>(
        panel,
        '[role="combobox"][id$="-defaultFontId"]',
      );
      await userEvent.click(bodyFont);
      const poppins = await waitForElement<HTMLElement>(document, '[role="option"]');
      const poppinsOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (option) => option.textContent?.includes("Poppins"),
      );
      expect(poppins.textContent).not.toBe("");
      if (!poppinsOption) throw new Error("Expected Poppins font option");
      await userEvent.click(poppinsOption);
      await waitForCondition(
        () => readEditorTheme(editor)?.overrides.typography?.defaultFontId === "scaffold-poppins",
      );
      await waitForCondition(
        () =>
          readBundleTheme(savedBundles.at(-1)) !== undefined &&
          JSON.stringify(readBundleTheme(savedBundles.at(-1))) ===
            JSON.stringify(readEditorTheme(editor)),
        1_500,
      );
      expect(panel.textContent).toContain("Custom");
      expect(panel.querySelector('button[aria-label="Apply"]')).toBeNull();
      expect(panel.querySelector('button[aria-label="Save"]')).toBeNull();

      requireElement<HTMLButtonElement>(
        panel,
        'button[aria-label="Use inherited body font"]',
      ).click();
      await waitForCondition(
        () => readEditorTheme(editor)?.overrides.typography?.defaultFontId === undefined,
      );
      expect(bodyFont.textContent).toContain("Satoshi");

      const courseTextSize = requireElement<HTMLButtonElement>(
        panel,
        '[role="combobox"][id$="-courseTextSize"]',
      );
      await userEvent.click(courseTextSize);
      await waitForElement<HTMLElement>(document, '[role="option"]');
      const largerOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (option) => option.textContent?.includes("Larger"),
      );
      if (!largerOption) throw new Error("Expected Larger Course text size option");
      await userEvent.click(largerOption);
      const uppercaseHeadings = requireElement<HTMLElement>(panel, '[role="checkbox"]');
      uppercaseHeadings.click();
      await waitForCondition(
        () =>
          readEditorTheme(editor)?.overrides.typography?.courseTextSize === "larger" &&
          readEditorTheme(editor)?.overrides.typography?.uppercaseHeadings === true,
      );
      await waitForCondition(
        () =>
          JSON.stringify(readBundleTheme(savedBundles.at(-1))) ===
          JSON.stringify(readEditorTheme(editor)),
        1_500,
      );
      expect(requireElement(document, "h1").textContent).toBe("Theme heading");

      const resetTypography = requireElement<HTMLButtonElement>(
        panel,
        'button[aria-label="Reset all typography overrides"]',
      );
      expect(resetTypography.closest(".sc-settings-form__section-actions")).not.toBeNull();
      expect(resetTypography.closest(".sc-app-sheet-footer")).toBeNull();
      resetTypography.click();
      await waitForCondition(() => readEditorTheme(editor)?.overrides.typography === undefined);
      await waitForCondition(
        () =>
          JSON.stringify(readBundleTheme(savedBundles.at(-1))) ===
          JSON.stringify(readEditorTheme(editor)),
        1_500,
      );
      expect(courseTextSize.textContent).toContain("Standard");
      expect(uppercaseHeadings.getAttribute("data-state")).toBe("unchecked");

      await userEvent.click(courseTextSize);
      await waitForElement<HTMLElement>(document, '[role="option"]');
      const retainedLargerOption = [
        ...document.querySelectorAll<HTMLElement>('[role="option"]'),
      ].find((option) => option.textContent?.includes("Larger"));
      if (!retainedLargerOption) throw new Error("Expected retained Larger option");
      await userEvent.click(retainedLargerOption);

      const roundness = requireElement<HTMLButtonElement>(
        panel,
        '[role="combobox"][id$="-roundness"]',
      );
      await userEvent.click(roundness);
      await waitForElement<HTMLElement>(document, '[role="option"]');
      const squareOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (option) => option.textContent?.includes("Square"),
      );
      if (!squareOption) throw new Error("Expected Square roundness option");
      await userEvent.click(squareOption);
      const density = requireElement<HTMLButtonElement>(panel, '[role="combobox"][id$="-density"]');
      await userEvent.click(density);
      await waitForElement<HTMLElement>(document, '[role="option"]');
      const spaciousOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (option) => option.textContent?.includes("Spacious"),
      );
      if (!spaciousOption) throw new Error("Expected Spacious density option");
      await userEvent.click(spaciousOption);
      await waitForCondition(
        () =>
          readEditorTheme(editor)?.overrides.design?.roundness === "square" &&
          readEditorTheme(editor)?.overrides.design?.density === "spacious",
      );

      requireElement<HTMLButtonElement>(
        panel,
        'button[aria-label="Use inherited roundness"]',
      ).click();
      await waitForCondition(
        () => readEditorTheme(editor)?.overrides.design?.roundness === undefined,
      );
      expect(roundness.textContent).toContain("Rounded");

      const resetDesign = requireElement<HTMLButtonElement>(
        panel,
        'button[aria-label="Reset all Design overrides"]',
      );
      expect(resetDesign.textContent).toContain("Reset Design overrides");
      expect(resetDesign.closest(".sc-settings-form__section-actions")).not.toBeNull();
      expect(resetDesign.closest(".sc-app-sheet-footer")).toBeNull();
      resetDesign.click();
      await waitForCondition(
        () =>
          readEditorTheme(editor)?.overrides.design === undefined &&
          readEditorTheme(editor)?.overrides.typography?.courseTextSize === "larger",
      );
      await waitForCondition(
        () =>
          JSON.stringify(readBundleTheme(savedBundles.at(-1))) ===
          JSON.stringify(readEditorTheme(editor)),
        1_500,
      );
      expect(density.textContent).toContain("Comfortable");

      requireElement<HTMLButtonElement>(panel, 'button[aria-label="Close course theme"]').click();
      const themeBeforeAppearanceChange = readEditorTheme(editor);
      requireElement<HTMLButtonElement>(
        document,
        'button[aria-label="Switch authoring application to dark mode"]',
      ).click();
      await waitForCondition(
        () =>
          requireElement<HTMLElement>(document, ".sc-scaffold-authoring-app").dataset[
            "scaffoldColorMode"
          ] === "dark",
      );
      expect(readEditorTheme(editor)).toEqual(themeBeforeAppearanceChange);

      openTheme.click();
      const darkPanel = await waitForElement<HTMLElement>(
        document,
        '[role="dialog"].sc-course-theme-panel',
      );
      expect(getComputedStyle(darkPanel).colorScheme).toBe("dark");
      expect(requireElement(document, "h1").textContent).toBe("Theme heading");
      expect(requireElement(document, "p").textContent).toBe("Theme body copy");
    } finally {
      host.editor = null;
      await rendered.unmount();
    }
  });
});

function defaultTheme(): PersistedCourseTheme {
  return structuredClone(createDefaultPersistedCourseTheme());
}

function readEditorTheme(editor: Editor | null): PersistedCourseTheme | null {
  if (!editor) return null;
  return structuredClone(editor.state.doc.firstChild?.attrs["theme"] ?? null);
}

function readBundleTheme(bundle: ArtifactSavePayload | undefined): unknown {
  return bundle?.artifact.content.content?.[0]?.attrs?.["theme"];
}

function themesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function requireElement<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching ${selector}`);
  return element;
}

async function waitForElement<T extends Element>(
  root: ParentNode,
  selector: string,
  timeout = 2_000,
): Promise<T> {
  let element = root.querySelector<T>(selector);
  const started = performance.now();
  while (!element && performance.now() - started < timeout) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    element = root.querySelector<T>(selector);
  }
  if (!element) throw new Error(`Timed out waiting for ${selector}`);
  return element;
}

async function waitForCondition(condition: () => boolean, timeout = 2_000): Promise<void> {
  const started = performance.now();
  while (!condition() && performance.now() - started < timeout) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  expect(condition()).toBe(true);
}
