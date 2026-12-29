import "@/styles/globals.css";

import { ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { render as renderBrowserReact } from "vitest-browser-react";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { requirePresent } from "@/runtime/foundation/testing/require-present";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { PagePlayer, type PagePlayerProps } from "./PagePlayer";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots) root.unmount();
  for (const host of hosts) host.remove();
  roots = [];
  hosts = [];
});

describe("PagePlayer presentation", () => {
  it.each([
    { appearance: "light", host: "#ffffff", poorControl: false },
    { appearance: "dark", host: "#111113", poorControl: false },
    { appearance: "dark", host: "#ffffff", poorControl: false },
    { appearance: "light", host: "#ffffff", poorControl: true },
  ] as const)(
    "measures learner text contrast ($appearance on $host, custom Page background: $poorControl)",
    async ({ appearance, host, poorControl }) => {
      const content = pageDocumentWithRuntimeHint("Choose one letter.");
      const surface = requirePresent(content.content?.[0]?.content?.[0]);
      surface.content?.unshift(pageParagraph("Read the question below."));
      if (poorControl) {
        surface.attrs = {
          ...surface.attrs,
          settings: { ...surface.attrs?.settings, background: { color: "#222222" } },
        };
      }

      const learner = await renderBrowserReact(
        <div style={{ backgroundColor: host }}>
          <ScaffoldLearnerApp
            bootstrap={{
              artifactId: "learner-page-contrast",
              title: "Learner page contrast",
              mode: "page",
              publication: { status: "supported", learnerContent: content },
            }}
            composition={runtimeComposition}
            hostColorMode={appearance}
            services={{}}
          />
        </div>,
      );
      const body = learner.getByText("Read the question below.", { exact: true });
      await expect.element(body).toBeVisible();
      expect(body.element().closest(".sc-course")).toHaveClass(appearance);

      const samples = [
        ["Body text", body.element()],
        [
          "Assessment instructions",
          learner.getByText("Choose one letter.", { exact: true }).element(),
        ],
        ["Choice label", learner.getByText("B", { exact: true }).element()],
      ] as const;
      const measurements = samples.map(([label, element]) => ({
        label,
        ...measureSolidTextContrast(element),
      }));
      for (const { label, ratio, background } of measurements) {
        if (label === "Body text" && poorControl) {
          expect(background).toEqual([34, 34, 34]);
          expect(ratio, label).toBeLessThan(4.5);
        } else if (label === "Body text" && appearance === "dark" && host === "#ffffff") {
          // A transparent Page on the white host currently inherits light text in dark mode.
          expect(background).toEqual([255, 255, 255]);
          expect(ratio, label).toBeLessThan(4.5);
        } else {
          expect(ratio, label).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it("applies dark theme-derived colours while preserving an explicit surface colour", async () => {
    const content = pageDocumentWithParagraphs(["Dark learner page"]);
    const courseDocument = content.content?.[0];
    const surface = courseDocument?.content?.[0];
    if (!courseDocument || !surface) throw new Error("Page browser theme fixture is incomplete.");
    const settings: unknown = surface.attrs?.settings;
    surface.attrs = {
      ...surface.attrs,
      settings: {
        ...(typeof settings === "object" && settings !== null ? settings : {}),
        background: { color: "#123456" },
      },
    };
    const mounted = await mountPage(content, 1200, "dark");
    const player = uniqueElement<HTMLElement>(mounted.host, ".sc-page-player");
    const scope = player.closest<HTMLElement>(".sc-course");
    if (!scope) throw new Error("Page player is missing its Course boundary.");
    const runtimeSurface = uniqueElement<HTMLElement>(scope, "[data-surface]");
    const paragraph = uniqueElement<HTMLElement>(runtimeSurface, "p");

    expect(scope).toHaveClass("dark", "sc-course-theme-scaffold-flow-v1");
    expect(getComputedStyle(paragraph).color).toBe(getComputedStyle(scope).color);
    expect(getComputedStyle(runtimeSurface).backgroundColor).toBe("rgb(18, 52, 86)");
  });

  it("presents the runtime Page natively with one responsive content inset", async () => {
    const insets: number[] = [];

    for (const width of [1200, 360]) {
      const mounted = await mountPage(pageDocumentWithParagraphs(["Short learner page"]), width);
      const player = uniqueElement<HTMLElement>(mounted.host, ".sc-page-player");
      const scope = player.closest<HTMLElement>(".sc-course");
      const runtimeView = uniqueElement<HTMLElement>(
        player,
        '.scaffold-runtime-surface-view[data-course-mode="page"]',
      );
      const runtimeSurface = uniqueElement<HTMLElement>(
        runtimeView,
        ".sc-page-default-surface-runtime-view",
      );
      const runtimeContent = uniqueElement<HTMLElement>(runtimeSurface, "[data-surface-content]");
      if (!scope) throw new Error("Page player is missing its Course boundary.");

      const playerStyle = getComputedStyle(player);
      const scopeStyle = getComputedStyle(scope);
      const runtimeViewStyle = getComputedStyle(runtimeView);
      const runtimeSurfaceStyle = getComputedStyle(runtimeSurface);

      expect(scope).toHaveAttribute("data-has-background", "false");
      expect(scopeStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(playerStyle.padding).toBe("0px");
      expect(playerStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(runtimeViewStyle.padding).toBe("0px");
      expect(runtimeViewStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(runtimeSurfaceStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(runtimeSurfaceStyle.borderTopWidth).toBe("0px");
      expect(runtimeSurfaceStyle.borderRadius).toBe("0px");
      expect(runtimeSurfaceStyle.boxShadow).toBe("none");
      expect(runtimeSurfaceStyle.padding).toBe("0px");
      expect(getComputedStyle(runtimeContent).display).toBe("block");
      expect(Number.parseFloat(getComputedStyle(runtimeContent).paddingTop)).toBeGreaterThan(0);
      insets.push(Number.parseFloat(getComputedStyle(runtimeContent).paddingTop));
    }

    expect(insets[0]).toBeGreaterThan(requirePresent(insets[1]));
  });

  it("grows with Page content while retaining the reader measure", async () => {
    const shortPage = await mountPage(pageDocumentWithParagraphs(["Short learner page"]));
    const longPage = await mountPage(
      pageDocumentWithParagraphs(
        Array.from(
          { length: 24 },
          (_, index) =>
            `Long learner page paragraph ${index + 1}. This content proves the player follows its document height.`,
        ),
      ),
    );
    const shortPlayer = uniqueElement<HTMLElement>(shortPage.host, ".sc-page-player");
    const longPlayer = uniqueElement<HTMLElement>(longPage.host, ".sc-page-player");
    const content = uniqueElement<HTMLElement>(shortPlayer, ".sc-page-player__content");
    const shortStyle = getComputedStyle(shortPlayer);

    expect(shortStyle.minHeight).toBe("0px");
    expect(shortPlayer.getBoundingClientRect().height).toBeLessThan(320);
    expect(longPlayer.getBoundingClientRect().height).toBeGreaterThan(
      shortPlayer.getBoundingClientRect().height,
    );
    expect(longPlayer.scrollHeight).toBe(longPlayer.getBoundingClientRect().height);
    expect(shortStyle.getPropertyValue("--sc-page-player-content-max-width").trim()).toBe(
      "calc(72ch + 8rem)",
    );
    expect(content.getBoundingClientRect().width).toBeLessThan(
      shortPlayer.getBoundingClientRect().width,
    );
    expect(longPlayer.textContent).toContain("Long learner page paragraph 24");
  });

  it("keeps oversized runtime overlays out of Page root geometry", async () => {
    for (const width of [1200, 360]) {
      const mounted = await mountPage(pageDocumentWithRuntimeHint(), width);
      const player = uniqueElement<HTMLElement>(mounted.host, ".sc-page-player");
      const trigger = buttonByName(player, "Show a hint");
      const before = player.getBoundingClientRect();

      trigger.click();
      await waitForCondition(() =>
        document.querySelector(".sc-course-assessment-hint-popover--runtime"),
      );

      const host = player.querySelector<HTMLElement>(":scope > [data-scaffold-overlay-host]");
      const popover = uniqueElement<HTMLElement>(
        document,
        ".sc-course-assessment-hint-popover--runtime",
      );

      expect(host).not.toBeNull();
      expect(host?.contains(popover)).toBe(true);
      expect(host?.parentElement).toBe(player);
      expect(getComputedStyle(requirePresent(host)).position).toBe("fixed");

      popover.style.width = `${width + 480}px`;
      popover.style.height = `${before.height + 480}px`;
      popover.style.maxWidth = "none";
      popover.style.maxHeight = "none";
      await nextAnimationFrame();

      const open = player.getBoundingClientRect();
      const playerStyle = getComputedStyle(player);
      expect(open.width).toBeCloseTo(before.width, 3);
      expect(open.height).toBeCloseTo(before.height, 3);
      expect(playerStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(playerStyle.borderTopWidth).toBe("0px");
      expect(playerStyle.boxShadow).toBe("none");
      expect(playerStyle.minHeight).toBe("0px");

      popover.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
      );
      await waitForCondition(
        () => document.querySelector(".sc-course-assessment-hint-popover--runtime") === null,
      );

      const closed = player.getBoundingClientRect();
      expect(closed.width).toBeCloseTo(before.width, 3);
      expect(closed.height).toBeCloseTo(before.height, 3);
    }
  });

  it("renders validated page-activity compactly for single and two-block activities while existing page-default with identical blocks stays standard", async () => {
    const singleBlockActivity = activityDocument(["flashcard"]);
    const twoBlockActivity = activityDocument(["flashcard", "mcq"]);
    const identicalPageDefault = structuredClone(twoBlockActivity);
    const clonedSurface = identicalPageDefault.content?.[0]?.content?.[0];
    if (!clonedSurface) throw new Error("Expected surface in cloned two-block activity.");
    clonedSurface.attrs = { ...clonedSurface.attrs, variant: "page-default" };

    const mountedSingle = await mountPage(singleBlockActivity, 1200);
    const singlePlayer = uniqueElement<HTMLElement>(mountedSingle.host, ".sc-page-player");
    expect(singlePlayer).toHaveAttribute("data-page-presentation", "compact");
    expect(singlePlayer.querySelector(".sc-course-flashcard-block")).not.toBeNull();
    expect(singlePlayer.querySelector('[data-testid="slideshow-controls"]')).toBeNull();

    for (const width of [1200, 360]) {
      const mountedActivity = await mountPage(twoBlockActivity, width);
      const mountedPage = await mountPage(identicalPageDefault, width);

      const activityPlayer = uniqueElement<HTMLElement>(mountedActivity.host, ".sc-page-player");
      const pagePlayer = uniqueElement<HTMLElement>(mountedPage.host, ".sc-page-player");
      const activitySurfaceHost = uniqueElement<HTMLElement>(activityPlayer, "[data-surface]");
      const pageSurfaceHost = uniqueElement<HTMLElement>(pagePlayer, "[data-surface]");
      const activitySurface = uniqueElement<HTMLElement>(
        activitySurfaceHost,
        ".sc-page-activity-surface-runtime-view",
      );
      const pageSurface = uniqueElement<HTMLElement>(
        pageSurfaceHost,
        ".sc-page-default-surface-runtime-view",
      );
      const activityContent = uniqueElement<HTMLElement>(activitySurface, "[data-surface-content]");
      const pageContent = uniqueElement<HTMLElement>(pageSurface, "[data-surface-content]");

      expect(activityPlayer).toHaveAttribute("data-page-presentation", "compact");
      expect(pagePlayer).toHaveAttribute("data-page-presentation", "default");
      expect(activitySurfaceHost).toHaveAttribute(
        "data-surface-variant",
        PAGE_ACTIVITY_SURFACE_VARIANT,
      );
      expect(pageSurfaceHost).toHaveAttribute("data-surface-variant", "page-default");

      const activityInset = Number.parseFloat(getComputedStyle(activityContent).paddingTop);
      const pageInset = Number.parseFloat(getComputedStyle(pageContent).paddingTop);
      expect(activityInset).toBeGreaterThan(0);
      expect(activityInset).toBeLessThan(pageInset);

      expect(
        getComputedStyle(activityPlayer)
          .getPropertyValue("--sc-page-player-content-max-width")
          .trim(),
      ).toBe("44rem");
      expect(
        getComputedStyle(pagePlayer).getPropertyValue("--sc-page-player-content-max-width").trim(),
      ).toBe("calc(72ch + 8rem)");

      // No slide chrome and natural height growth for two-block Activity.
      expect(activityPlayer.querySelector('[data-testid="slideshow-controls"]')).toBeNull();
      expect(getComputedStyle(activityPlayer).minHeight).toBe("0px");
      expect(
        Math.abs(activityPlayer.scrollHeight - activityPlayer.getBoundingClientRect().height),
      ).toBeLessThanOrEqual(1);
      expect(activityPlayer.querySelector(".sc-course-flashcard-block")).not.toBeNull();
      expect(activityPlayer.querySelector(".sc-course-assessment-shell")).not.toBeNull();
    }
  });

  it("supports explicit host compact presentation override on PagePlayer without counting blocks", async () => {
    const pageContent = pageDocumentWithParagraphs(["Host-requested compact page"]);
    const mounted = await mountPage(pageContent, 1200, "light", "compact");
    const player = uniqueElement<HTMLElement>(mounted.host, ".sc-page-player");

    expect(player).toHaveAttribute("data-page-presentation", "compact");
    expect(
      getComputedStyle(player).getPropertyValue("--sc-page-player-content-max-width").trim(),
    ).toBe("44rem");
  });
});

function activityDocument(blockActionIds: readonly [string, ...string[]]): JSONContent {
  const application = createScaffoldApplication();
  const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
    composition: application.authoring,
  });
  const result = createActivityDocumentContent({
    authoringEnvironment,
    blockActionIds,
    surfaceId: "pagebrowse01",
  });
  if (result.isErr()) {
    throw new Error(`Expected Activity browser fixture, got ${result.error.reason}.`);
  }
  const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
  const projected = prepareLearnerContent(ScaffoldDocumentContentSchema.parse(result.value), {
    capabilities: envState.capabilities,
    authoringSchema: envState.schema,
  });
  if (projected.isErr()) {
    throw new Error(`Expected projected Activity browser fixture, got ${projected.error.reason}.`);
  }
  return projected.value.learnerContent;
}

function pageDocumentWithParagraphs(paragraphs: string[]): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: "pagebrowse01",
  });
  const surface = content.content?.[0]?.content?.[0];

  if (!surface) throw new Error("Page browser test document is missing its first surface.");

  surface.content = paragraphs.map(pageParagraph);

  return content;
}

function pageDocumentWithRuntimeHint(instructions?: string): JSONContent {
  const content = pageDocumentWithParagraphs(["Hinted learner page"]);
  const surface = content.content?.[0]?.content?.[0];

  if (!surface) throw new Error("Page browser test document is missing its first surface.");

  surface.content = [
    {
      type: "mcq",
      attrs: {
        id: "mcqpage00001",
        assessment: {
          correctOptionId: "choice000002",
          feedbackByOptionId: {},
          summaryFeedback: null,
        },
        settings: {
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          legend: "Choose a letter",
          points: 1,
          maxAttempts: null,
        },
      },
      content: [
        pageAssessmentField("assessment_title"),
        pageAssessmentField("assessment_instructions", instructions),
        {
          type: "assessment_prompt",
          attrs: { id: createEmbeddedNodeId() },
          content: [pageParagraph("Pick B")],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: createEmbeddedNodeId() },
          content: [selectableChoice("choice000001", "A"), selectableChoice("choice000002", "B")],
        },
        {
          type: "assessment_actions_group",
          attrs: { id: createEmbeddedNodeId() },
          content: [
            {
              type: "assessment_hints_group",
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "assessment_hint",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [pageParagraph("The answer follows A.")],
                },
              ],
            },
            { type: "assessment_summary_feedback", attrs: { id: createEmbeddedNodeId() } },
          ],
        },
      ],
    },
  ];

  return content;
}

function selectableChoice(id: string, text: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [
      {
        type: "selectable_choice_body",
        attrs: { id: createEmbeddedNodeId() },
        content: [pageParagraph(text)],
      },
    ],
  };
}

function pageAssessmentField(
  type: "assessment_title" | "assessment_instructions",
  text?: string,
): JSONContent {
  return {
    type,
    attrs: { id: createEmbeddedNodeId() },
    content: [pageParagraph(text)],
  };
}

function pageParagraph(text?: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    ...(text === undefined ? {} : { content: [{ type: "text", text }] }),
  };
}

function buttonByName(root: ParentNode, name: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll("button")).find(
    (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent?.trim()) === name,
  );

  if (button === undefined) {
    throw new Error(`Expected ${name} button`);
  }

  return button as HTMLButtonElement;
}

async function mountPage(
  initialContent: JSONContent,
  width = 1200,
  appearance: "light" | "dark" = "light",
  presentation?: PagePlayerProps["presentation"],
): Promise<{ host: HTMLElement }> {
  const readiness = checkRuntimeDocumentReadiness(initialContent, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected a prepared Page fixture, received ${readiness.status}.`);
  }
  let editor: TiptapEditor | null = null;
  const host = document.createElement("div");
  host.style.width = `${width}px`;
  document.body.append(host);
  hosts.push(host);

  const root = createRoot(host);
  roots.push(root);
  root.render(
    createAssessmentRuntimeTestRoot({
      children: (
        <LearnerActivityRuntimeProvider>
          <CourseThemeProvider
            theme={createDefaultPersistedCourseTheme()}
            appearance={appearance}
            hasBackground={false}
          >
            <PagePlayer
              preparedDocument={readiness.preparedDocument}
              {...(presentation === undefined ? {} : { presentation })}
              surfaceId="pagebrowse01"
              onRendererReady={(readyEditor) => {
                editor = readyEditor;
              }}
            />
          </CourseThemeProvider>
        </LearnerActivityRuntimeProvider>
      ),
    }),
  );

  await waitForCondition(
    () => editor !== null && host.querySelector(".scaffold-runtime-surface-view"),
  );
  return { host };
}

function uniqueElement<T extends Element>(root: ParentNode, selector: string): T {
  const matches = root.querySelectorAll<T>(selector);
  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`Expected one element for ${selector}, found ${matches.length}.`);
  }
  return matches[0];
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for Page browser state.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  await nextAnimationFrame();
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

// Composite this fixture's solid CSS backgrounds in paint order. The canvas resolves
// computed CSS colours to sRGB and applies alpha before we compare luminances.
function measureSolidTextContrast(element: Element) {
  const backgrounds: string[] = [];
  for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    expect(style.backgroundImage).toBe("none");
    expect(style.opacity).toBe("1");
    backgrounds.unshift(style.backgroundColor);
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = requirePresent(canvas.getContext("2d", { willReadFrequently: true }));
  const paint = (color: string) => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  };
  paint("#fff"); // Chromium's canvas backdrop for this fixture.
  for (const color of backgrounds) paint(color);
  const readPixel = () => Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  const background = readPixel();
  paint(getComputedStyle(element).color);
  const foreground = readPixel();

  const luminance = (rgb: number[]) => {
    const weights = [0.2126, 0.7152, 0.0722];
    return rgb.reduce((total, channel, index) => {
      const srgb = channel / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return total + linear * requirePresent(weights[index]);
    }, 0);
  };
  const levels = [luminance(background), luminance(foreground)];
  return {
    foreground,
    background,
    ratio: (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05),
  };
}
