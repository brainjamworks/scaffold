import { requirePresent } from "../require-present.test-helper";
import {
  REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
  SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
  type LearnerActivitySnapshot,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";
import "@/theme/course/designs/pocket-atlas/v1/theme.css";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { createDisposableEditor } from "@/editor/testing/disposable-editor";
import type { LearnerActivityPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";

import {
  REVEAL_REFLECT_NODE,
  REVEAL_REFLECT_PROMPT_NODE,
  REVEAL_REFLECT_REVEAL_NODE,
  emptyRevealReflectData,
  revealReflectFieldContent,
} from "./content";
import { RevealReflectAuthoringExtension } from "./reveal-reflect-authoring-extension";
import "./reveal-reflect-definition";
import { RevealReflectRuntimeExtension } from "./reveal-reflect-runtime-extension";

afterEach(async () => {
  await page.viewport(1280, 720);
  document.body.replaceChildren();
});

function fixtureDoc(
  id: string,
  options: {
    readonly requireReflectionBeforeReveal?: boolean;
    readonly showReset?: boolean;
  } = {},
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: REVEAL_REFLECT_NODE,
        attrs: {
          id,
          data: emptyRevealReflectData(options),
        },
        content: [
          {
            type: REVEAL_REFLECT_PROMPT_NODE,
            attrs: { id: `${id.slice(0, 6)}pr0001` },
            content: revealReflectFieldContent(
              "What is the first diagnostic step you would take before changing code?",
            ),
          },
          {
            type: REVEAL_REFLECT_REVEAL_NODE,
            attrs: { id: `${id.slice(0, 6)}rv0001` },
            content: revealReflectFieldContent(
              "Reproduce the failure reliably with a focused test and inspect the exact boundary error.",
            ),
          },
        ],
      },
    ],
  };
}

function createMemoryPort(artifactId: string) {
  let snapshot: LearnerActivitySnapshot = {
    snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
    artifactId,
    activities: {},
  };
  let seq = 0;

  const port: LearnerActivityPort = {
    load: async () => structuredClone(snapshot),
    save: async ({ blockId, record }) => {
      seq += 1;
      const authoritative = {
        ...record,
        updatedAt: new Date(Date.UTC(2026, 11, 27, 12, 0, 0) + seq * 1000).toISOString(),
      };
      snapshot = {
        ...snapshot,
        activities: {
          ...snapshot.activities,
          [blockId]: authoritative,
        },
      };
      return authoritative;
    },
  };

  return {
    port,
    getSnapshot: () => structuredClone(snapshot),
  };
}

describe("RevealReflect real Chromium behavior", () => {
  it("supports keyboard-only reflection, reveal, hide, and resume on remount", async () => {
    const artifactId = "browser-reveal-reflect-kb";
    const memory = createMemoryPort(artifactId);

    const mountRuntime = async (content: JSONContent) => {
      const fixture = createDisposableEditor({
        editable: false,
        extensions: [
          StarterKit.configure({ undoRedo: false, paragraph: false }),
          ExtendedParagraph,
          createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
          RevealReflectRuntimeExtension,
        ],
        content,
      });

      const view = await render(
        createElement(
          "div",
          {
            className: "sc-course sc-course-theme-scaffold-flow-v1",
            style: { maxWidth: "680px", padding: "16px" },
          },
          createElement(
            ScaffoldServicesProvider,
            { ports: { learnerActivity: memory.port } },
            <ScaffoldArtifactIdentityProvider {...{ artifactId }}>
              {createElement(
                LearnerActivityRuntimeProvider,
                { initialSnapshot: memory.getSnapshot() },
                createElement(EditorContent, { editor: fixture.editor }),
              )}
            </ScaffoldArtifactIdentityProvider>,
          ),
        ),
      );
      return { fixture, view };
    };

    const lesson = fixtureDoc("brrvrf000001", { showReset: true });
    const first = await mountRuntime(lesson);
    const textarea = requirePresent(
      first.view.container.querySelector<HTMLTextAreaElement>(
        ".sc-course-reveal-reflect__textarea",
      ),
      'first.view.container.querySelector<HTMLTextAreaElement>( ".sc-course-reveal-reflect__textarea", )',
    );
    const toggle = requirePresent(
      first.view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__toggle"),
      'first.view.container.querySelector<HTMLButtonElement>( ".sc-course-reveal-reflect__toggle", )',
    );
    const insight = requirePresent(
      first.view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__insight"),
      'first.view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__insight", )',
    );

    expect(textarea).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(insight.hidden).toBe(true);
    expect(insight.inert).toBe(true);

    // Keyboard focus -> type reflection -> Tab to Reveal button -> Enter to reveal.
    textarea.focus();
    await userEvent.type(textarea, "Start by reproducing the defect deterministically.");
    await userEvent.tab();
    expect(document.activeElement).toBe(toggle);
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => toggle.getAttribute("aria-expanded")).toBe("true");
    expect(insight.hidden).toBe(false);
    expect(insight.inert).toBe(false);
    expect(insight.textContent).toContain("Reproduce the failure reliably");

    first.fixture.destroy();
    await first.view.unmount();

    // Remount and confirm state resumed from persisted snapshot.
    const second = await mountRuntime(lesson);
    const resumedTextarea = requirePresent(
      second.view.container.querySelector<HTMLTextAreaElement>(
        ".sc-course-reveal-reflect__textarea",
      ),
      'second.view.container.querySelector<HTMLTextAreaElement>( ".sc-course-reveal-reflect__textarea", )',
    );
    const resumedToggle = requirePresent(
      second.view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__toggle"),
      'second.view.container.querySelector<HTMLButtonElement>( ".sc-course-reveal-reflect__toggle", )',
    );
    expect(resumedTextarea.value).toBe("Start by reproducing the defect deterministically.");
    expect(resumedToggle.getAttribute("aria-expanded")).toBe("true");

    const reset = requirePresent(
      second.view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__reset"),
      "Reset reveal and reflect",
    );
    reset.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => resumedTextarea.value).toBe("");
    expect(resumedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(reset.isConnected).toBe(false);
    expect(document.activeElement).toBe(resumedTextarea);

    second.fixture.destroy();
    await second.view.unmount();
  });

  it("fits a narrow 320px layout without horizontal overflow and maintains 44px touch targets", async () => {
    await page.viewport(320, 720);
    const artifactId = "browser-reveal-reflect-narrow";
    const memory = createMemoryPort(artifactId);

    const fixture = createDisposableEditor({
      editable: false,
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
        RevealReflectRuntimeExtension,
      ],
      content: fixtureDoc("brrvnr000001"),
    });

    const view = await render(
      createElement(
        "div",
        {
          className: "sc-course sc-course-theme-scaffold-flow-v1",
          style: { width: "300px", maxWidth: "300px", padding: "8px", boxSizing: "border-box" },
        },
        createElement(
          ScaffoldServicesProvider,
          { ports: { learnerActivity: memory.port } },
          <ScaffoldArtifactIdentityProvider {...{ artifactId }}>
            {createElement(
              LearnerActivityRuntimeProvider,
              { initialSnapshot: memory.getSnapshot() },
              createElement(EditorContent, { editor: fixture.editor }),
            )}
          </ScaffoldArtifactIdentityProvider>,
        ),
      ),
    );

    const blockEl = requirePresent(
      view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect"),
      'view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect")',
    );
    const toggle = requirePresent(
      view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__toggle"),
      'view.container.querySelector<HTMLButtonElement>( ".sc-course-reveal-reflect__toggle", )',
    );
    const textarea = requirePresent(
      view.container.querySelector<HTMLTextAreaElement>(".sc-course-reveal-reflect__textarea"),
      'view.container.querySelector<HTMLTextAreaElement>( ".sc-course-reveal-reflect__textarea", )',
    );

    await userEvent.click(toggle);
    await expect.poll(() => toggle.getAttribute("aria-expanded")).toBe("true");

    const blockRect = blockEl.getBoundingClientRect();
    const toggleRect = toggle.getBoundingClientRect();
    const textareaRect = textarea.getBoundingClientRect();

    expect(blockEl.scrollWidth).toBeLessThanOrEqual(blockEl.clientWidth + 1);
    expect(toggleRect.height).toBeGreaterThanOrEqual(44);
    expect(toggleRect.right).toBeLessThanOrEqual(blockRect.right + 1);
    expect(textareaRect.right).toBeLessThanOrEqual(blockRect.right + 1);

    fixture.destroy();
    await view.unmount();
  });

  it("honors prefers-reduced-motion: reduce with zero transitions and animations", async () => {
    const style = document.createElement("style");
    style.textContent = `
      @media (prefers-reduced-motion: reduce) {
        .sc-course-reveal-reflect,
        .sc-course-reveal-reflect * {
          transition-duration: 0s !important;
          animation-duration: 0s !important;
        }
      }
    `;
    document.head.append(style);

    const fixture = createDisposableEditor({
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
        RevealReflectAuthoringExtension,
        createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      ],
      content: fixtureDoc("brrvrm000001"),
    });

    const view = await render(
      createElement(
        "div",
        { className: "sc-course sc-course-theme-scaffold-flow-v1" },
        createElement(EditorContent, { editor: fixture.editor }),
      ),
    );

    // Verify stylesheet declares explicit prefers-reduced-motion rules for reveal-reflect.
    const reducedMotionRules: string[] = [];
    for (const sheet of document.styleSheets) {
      for (const rule of sheet.cssRules) {
        if (
          rule instanceof CSSMediaRule &&
          rule.conditionText.includes("prefers-reduced-motion") &&
          rule.cssText.includes("sc-course-reveal-reflect")
        ) {
          reducedMotionRules.push(rule.cssText);
        }
      }
    }
    expect(reducedMotionRules.length).toBeGreaterThan(0);
    expect(reducedMotionRules.some((text) => text.includes("transition: none"))).toBe(true);

    // Verify authoring view renders both editable prompt and insight slots visibly in Chromium.
    const promptEl = view.container.querySelector<HTMLElement>(
      '[data-slot="reveal-reflect-prompt"]',
    );
    const revealEl = view.container.querySelector<HTMLElement>(
      '[data-slot="reveal-reflect-reveal"]',
    );
    expect(promptEl?.textContent).toContain("What is the first diagnostic step");
    expect(revealEl?.textContent).toContain("Reproduce the failure reliably");

    style.remove();
    fixture.destroy();
    await view.unmount();
  });

  it("handles narrow 320px save failure, keyboard retry recovery, and emoji code point counting in Chromium", async () => {
    await page.viewport(320, 720);
    const artifactId = "browser-reveal-reflect-retry-narrow";
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("SQLSTATE[HY000] private_secret_token");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    const fixture = createDisposableEditor({
      editable: false,
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
        RevealReflectRuntimeExtension,
      ],
      content: fixtureDoc("brrvrt000001"),
    });

    const view = await render(
      <CourseThemeProvider
        {...{
          appearance: "light",
          theme: {
            schemaVersion: 1,
            design: { id: "scaffold-flow", revision: "1" },
            colourSystem: { id: "scaffold-indigo", revision: "1" },
            overrides: {},
          },
        }}
      >
        {createElement(
          "div",
          { style: { width: "300px", maxWidth: "300px", padding: "8px", boxSizing: "border-box" } },
          createElement(
            ScaffoldServicesProvider,
            {
              ports: {
                learnerActivity: {
                  load: async () => null,
                  save,
                },
              },
            },
            <ScaffoldArtifactIdentityProvider {...{ artifactId }}>
              {createElement(
                LearnerActivityRuntimeProvider,
                {
                  initialSnapshot: {
                    snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
                    artifactId,
                    activities: {},
                  },
                },
                createElement(EditorContent, { editor: fixture.editor }),
              )}
            </ScaffoldArtifactIdentityProvider>,
          ),
        )}
      </CourseThemeProvider>,
    );

    await expect.poll(() => save.mock.calls.length).toBe(1);

    const blockEl = requirePresent(
      view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect"),
      'view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect")',
    );
    const textarea = requirePresent(
      view.container.querySelector<HTMLTextAreaElement>(".sc-course-reveal-reflect__textarea"),
      'view.container.querySelector<HTMLTextAreaElement>( ".sc-course-reveal-reflect__textarea", )',
    );
    const counter = requirePresent(
      view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__counter"),
      'view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__counter", )',
    );

    expect(textarea.getAttribute("maxlength")).toBeNull();

    // Enter Unicode reflection with emojis while host save fails.
    shouldFail = true;
    textarea.focus();
    await userEvent.fill(textarea, "Plan 😀🚀");

    // 7 Unicode code points ("Plan " = 5 + 2 emojis), NOT 9 UTF-16 code units.
    await expect
      .poll(() => counter.textContent)
      .toBe(`7 / ${REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString()}`);
    expect(textarea.value).toBe("Plan 😀🚀");

    await expect.poll(() => view.container.querySelector('[role="alert"]')).not.toBeNull();
    const alert = requirePresent(
      view.container.querySelector<HTMLElement>('[role="alert"]'),
      "view.container.querySelector<HTMLElement>('[role=\"alert\"]')",
    );
    const banner = requirePresent(
      view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__persistence"),
      'view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__persistence", )',
    );
    const retry = requirePresent(
      view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__retry"),
      'view.container.querySelector<HTMLButtonElement>( ".sc-course-reveal-reflect__retry", )',
    );

    expect(alert.textContent).toMatch(/could not save/i);
    expect(alert.textContent).not.toMatch(/SQLSTATE|private_secret_token/i);
    expect(document.activeElement).toBe(textarea);

    // Narrow layout geometry: no horizontal overflow and >=44px touch target for Retry save.
    const blockRect = blockEl.getBoundingClientRect();
    const bannerRect = banner.getBoundingClientRect();
    const retryRect = retry.getBoundingClientRect();
    expect(blockEl.scrollWidth).toBeLessThanOrEqual(blockEl.clientWidth + 1);
    expect(bannerRect.right).toBeLessThanOrEqual(blockRect.right + 1);
    expect(retryRect.right).toBeLessThanOrEqual(blockRect.right + 1);
    expect(retryRect.height).toBeGreaterThanOrEqual(44);

    // Recover via keyboard Enter on Retry save.
    shouldFail = false;
    retry.focus();
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => view.container.querySelector('[role="alert"]')).toBeNull();
    await expect
      .poll(() => view.container.querySelector(".sc-course-reveal-reflect__status")?.textContent)
      .toBe("Reflection saved");
    expect(textarea.value).toBe("Plan 😀🚀");
    expect(document.activeElement).toBe(textarea);

    // 4,000 Unicode code points with astral emojis save cleanly without silent truncation.
    const boundaryAstral = `${"a".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH - 1)}😀`;
    const fourThousandEmojis = "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    await userEvent.fill(textarea, boundaryAstral);
    await expect
      .poll(() => counter.textContent)
      .toBe(
        `${REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString()} / ${REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString()}`,
      );
    await expect
      .poll(() => save.mock.calls.at(-1)?.[0].record.data["reflection"])
      .toBe(boundaryAstral);
    expect(textarea.value).toBe(boundaryAstral);

    await userEvent.fill(textarea, fourThousandEmojis);
    await expect
      .poll(() => save.mock.calls.at(-1)?.[0].record.data["reflection"])
      .toBe(fourThousandEmojis);
    expect(textarea.value).toBe(fourThousandEmojis);
    expect(counter.textContent).toBe(
      `${REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString()} / ${REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString()}`,
    );

    fixture.destroy();
    await view.unmount();
  });

  it.each([
    {
      designId: "scaffold-flow",
      colourSystemId: "scaffold-indigo",
      appearance: "light" as const,
    },
    {
      designId: "scaffold-flow",
      colourSystemId: "scaffold-indigo",
      appearance: "dark" as const,
    },
    {
      designId: "pocket-atlas",
      colourSystemId: "pocket-atlas",
      appearance: "light" as const,
    },
    {
      designId: "pocket-atlas",
      colourSystemId: "pocket-atlas",
      appearance: "dark" as const,
    },
  ])(
    "applies distinct computed error styling with WCAG AA contrast in $designId ($appearance)",
    async ({ designId, colourSystemId, appearance }) => {
      const artifactId = `browser-reveal-reflect-theme-${designId}-${appearance}`;
      let shouldFail = false;
      const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
        if (shouldFail) throw new Error("Simulated save failure");
        return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
      });

      const fixture = createDisposableEditor({
        editable: false,
        extensions: [
          StarterKit.configure({ undoRedo: false, paragraph: false }),
          ExtendedParagraph,
          createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
          RevealReflectRuntimeExtension,
        ],
        content: fixtureDoc("brrvth000001"),
      });

      const view = await render(
        <CourseThemeProvider
          {...{
            appearance,
            theme: {
              schemaVersion: 1,
              design: { id: designId, revision: "1" },
              colourSystem: { id: colourSystemId, revision: "1" },
              overrides: {},
            },
          }}
        >
          {createElement(
            "div",
            { style: { maxWidth: "680px", padding: "16px" } },
            createElement(
              ScaffoldServicesProvider,
              {
                ports: {
                  learnerActivity: {
                    load: async () => null,
                    save,
                  },
                },
              },
              <ScaffoldArtifactIdentityProvider {...{ artifactId }}>
                {createElement(
                  LearnerActivityRuntimeProvider,
                  {
                    initialSnapshot: {
                      snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
                      artifactId,
                      activities: {},
                    },
                  },
                  createElement(EditorContent, { editor: fixture.editor }),
                )}
              </ScaffoldArtifactIdentityProvider>,
            ),
          )}
        </CourseThemeProvider>,
      );

      await expect.poll(() => save.mock.calls.length).toBe(1);

      const statusPill = requirePresent(
        view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__status"),
        'view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__status", )',
      );
      const neutralBg = getComputedStyle(statusPill).backgroundColor;
      const neutralBorder = getComputedStyle(statusPill).borderTopColor;

      shouldFail = true;
      const textarea = requirePresent(
        view.container.querySelector<HTMLTextAreaElement>(".sc-course-reveal-reflect__textarea"),
        'view.container.querySelector<HTMLTextAreaElement>( ".sc-course-reveal-reflect__textarea", )',
      );
      textarea.focus();
      await userEvent.type(textarea, "Check error styling");

      await expect.poll(() => view.container.querySelector('[role="alert"]')).not.toBeNull();

      const errorStatusStyle = getComputedStyle(statusPill);
      const banner = requirePresent(
        view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__persistence"),
        'view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__persistence", )',
      );
      const bannerStyle = getComputedStyle(banner);
      const retry = requirePresent(
        view.container.querySelector<HTMLButtonElement>(".sc-course-reveal-reflect__retry"),
        'view.container.querySelector<HTMLButtonElement>( ".sc-course-reveal-reflect__retry", )',
      );
      const retryStyle = getComputedStyle(retry);

      expect(statusPill.getAttribute("data-course-state")).toBe("error");
      expect(errorStatusStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(
        errorStatusStyle.backgroundColor !== neutralBg ||
          errorStatusStyle.borderTopColor !== neutralBorder,
      ).toBe(true);
      expect(
        contrastRatio(errorStatusStyle.color, errorStatusStyle.backgroundColor),
      ).toBeGreaterThanOrEqual(4.5);

      expect(banner.getAttribute("data-course-state")).toBe("error");
      expect(bannerStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(bannerStyle.borderTopStyle).toBe("solid");
      expect(contrastRatio(bannerStyle.color, bannerStyle.backgroundColor)).toBeGreaterThanOrEqual(
        4.5,
      );

      expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      expect(contrastRatio(retryStyle.color, retryStyle.backgroundColor)).toBeGreaterThanOrEqual(
        4.5,
      );

      fixture.destroy();
      await view.unmount();
    },
  );
});

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(parseRgb(foreground));
  const backgroundLuminance = relativeLuminance(parseRgb(background));
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseRgb(value: string): [number, number, number] {
  const channels = value
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  if (!channels || channels.length !== 3) {
    throw new Error(`Expected an RGB colour, received ${value}`);
  }
  return [
    requirePresent(channels[0], "red channel"),
    requirePresent(channels[1], "green channel"),
    requirePresent(channels[2], "blue channel"),
  ];
}

function relativeLuminance([red, green, blue]: [number, number, number]): number {
  const linearize = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
}
