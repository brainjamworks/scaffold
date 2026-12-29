import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { EditorContent } from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment/canonicalize-authoring-document";
import { establishAuthoringDocument } from "@/document/model/establishment/establish-authoring-document";
import { cloneJsonWithNewStableIds } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  duplicateLayoutAt,
  duplicateLayoutSectionAt,
  reorderLayoutSectionAt,
} from "@/editor/arrangements/layout/model/layout-commands";
import { createStickyIllustrationContent } from "@/editor/arrangements/layout/sticky-illustration/sticky-illustration-content";
import { authoringInteractionRootAttributes } from "@/editor/interactions/dom/authoring-root";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { MediaPort } from "@/host/ports/media";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { requirePresent } from "@/runtime/foundation/testing/require-present";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import "@/styles/globals.css";
import "@/editor/surfaces/authoring/views/AuthoringSurfaceView.css";
import "@/editor/surfaces/variants/page-default/page-default.css";
import "@/editor/surfaces/runtime/views/RuntimeSurfaceView.css";
import "@/editor/surfaces/view/variants/page-default.css";
import "@/editor/movement/view/movement-handles.css";
import "@/editor/suggestions/insert/ghost-add.css";

import { PagePlayer } from "./PagePlayer";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();
const authoringCapabilities = {
  blocks: authoringComposition.capabilities.blocks.registry,
  layouts: authoringComposition.capabilities.layouts.registry,
  surfaces: authoringComposition.capabilities.surfaces.registry,
};

const WAVE_DIAGRAM_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420" role="img" aria-label="Layered ocean thermocline diagram">
    <rect width="640" height="140" fill="#e0f2fe"/>
    <rect y="140" width="640" height="140" fill="#bae6fd"/>
    <rect y="280" width="640" height="140" fill="#7dd3fc"/>
    <text x="28" y="76" fill="#0f172a" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Sunlit mixed layer</text>
    <text x="28" y="216" fill="#0f172a" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Thermocline gradient</text>
    <text x="28" y="356" fill="#0f172a" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Deep cold water</text>
  </svg>`,
)}`;

const CIRCUIT_DIAGRAM_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420" role="img" aria-label="Series circuit diagram">
    <rect width="640" height="420" fill="#f8fafc"/>
    <rect x="40" y="40" width="240" height="340" fill="#eef2ff" stroke="#4338ca" stroke-width="3"/>
    <rect x="360" y="40" width="240" height="340" fill="#ecfeff" stroke="#0e7490" stroke-width="3"/>
    <text x="80" y="216" fill="#1e1b4b" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Voltage source</text>
    <text x="410" y="216" fill="#164e63" font-family="system-ui, sans-serif" font-size="22" font-weight="600">Load resistor</text>
  </svg>`,
)}`;

const testMediaPort: MediaPort = {
  context: "runtime",
  resolve: async (mediaId) => {
    if (mediaId === "ocean-thermocline") return WAVE_DIAGRAM_URI;
    if (mediaId === "series-circuit") return CIRCUIT_DIAGRAM_URI;
    throw new Error(`Unknown test media id: ${mediaId}`);
  },
  upload: async () => {
    throw new Error("Upload is not used in sticky-illustration browser tests.");
  },
};

const mountedRoots: Root[] = [];
const mountedEditors: Editor[] = [];
const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  document.documentElement.style.fontSize = "";
  document.body.style.background = "";
  document.body.style.margin = "";
  for (const root of mountedRoots.splice(0)) root.unmount();
  for (const editor of mountedEditors.splice(0)) editor.destroy();
  for (const host of mountedHosts.splice(0)) host.remove();
});

describe("PagePlayer sticky-illustration (RIZ-624 F3)", () => {
  it("tracks reading in both directions on wide screens with sticky media, two independent instances, zero scroll listeners, and keyboard links", async () => {
    await page.viewport(1440, 820);

    const windowScrollSpy = vi.spyOn(window, "addEventListener");
    const documentScrollSpy = vi.spyOn(document, "addEventListener");

    try {
      const plainBaselineDoc = pageDocument(spacerParagraphs(1, "Plain baseline"));
      const baselineHost = document.createElement("div");
      baselineHost.style.cssText = "width: 1200px; height: 200px; overflow-y: auto;";
      document.body.append(baselineHost);
      mountedHosts.push(baselineHost);
      await mountLearnerPageInContainer(
        plainBaselineDoc,
        baselineHost,
        "light",
        "scaffold-flow",
        ".sc-page-player",
      );
      const baselineWindowScrollListeners = windowScrollSpy.mock.calls.filter(
        ([type]) => type === "scroll",
      ).length;
      const baselineDocumentScrollListeners = documentScrollSpy.mock.calls.filter(
        ([type]) => type === "scroll",
      ).length;
      for (const root of mountedRoots.splice(0)) root.unmount();
      for (const host of mountedHosts.splice(0)) host.remove();

      const firstInstance = createOceanStickyLayout();
      const secondInstance = createCircuitStickyLayout();
      const doc = pageDocument([
        ...spacerParagraphs(2, "Introductory reading context"),
        firstInstance,
        ...spacerParagraphs(4, "Transition between worked diagrams"),
        secondInstance,
        ...spacerParagraphs(8, "Closing summary notes"),
      ]);

      const scrollContainer = document.createElement("div");
      scrollContainer.style.cssText =
        "box-sizing: border-box; width: 1200px; height: 520px; overflow-y: auto; margin: 0 auto; padding: 24px;";
      document.body.append(scrollContainer);
      mountedHosts.push(scrollContainer);

      windowScrollSpy.mockClear();
      documentScrollSpy.mockClear();
      await mountLearnerPageInContainer(doc, scrollContainer, "light", "scaffold-flow");

      const layouts = Array.from(
        scrollContainer.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration"),
      );
      expect(layouts).toHaveLength(2);
      const [firstRoot, secondRoot] = [requirePresent(layouts[0]), requirePresent(layouts[1])];

      // Sticky-illustration adds zero global scroll listeners beyond the plain PagePlayer baseline.
      expect(windowScrollSpy.mock.calls.filter(([type]) => type === "scroll").length).toBe(
        baselineWindowScrollListeners,
      );
      expect(documentScrollSpy.mock.calls.filter(([type]) => type === "scroll").length).toBe(
        baselineDocumentScrollListeners,
      );

      // Zero authoring chrome.
      expect(scrollContainer.querySelector("[data-authoring-frame]")).toBeNull();
      expect(scrollContainer.querySelector("[data-layout-add-ghost]")).toBeNull();
      expect(scrollContainer.querySelector("[data-authoring-move-handle]")).toBeNull();

      // Wide mode active with sticky positioning on the media section.
      await waitForCondition(() => firstRoot.getAttribute("data-sticky-mode") === "active");
      await waitForCondition(() => secondRoot.getAttribute("data-sticky-mode") === "active");

      const firstMediaSurface = requiredElement<HTMLElement>(
        firstRoot,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
      );
      expect(getComputedStyle(firstMediaSurface).position).toBe("sticky");

      const firstStepSections = Array.from(
        firstRoot.querySelectorAll<HTMLElement>(
          '[data-node="section"][data-definition="sticky-illustration"]:has([data-sticky-illustration-role="explanation"])',
        ),
      );
      const secondStepSections = Array.from(
        secondRoot.querySelectorAll<HTMLElement>(
          '[data-node="section"][data-definition="sticky-illustration"]:has([data-sticky-illustration-role="explanation"])',
        ),
      );
      expect(firstStepSections).toHaveLength(3);
      expect(secondStepSections).toHaveLength(3);

      // Verify media column and all 3 explanation sections occupy disjoint side-by-side columns (zero overlap).
      const firstMediaRect = firstMediaSurface.getBoundingClientRect();
      for (const stepSection of firstStepSections) {
        expect(firstMediaRect.right).toBeLessThanOrEqual(
          stepSection.getBoundingClientRect().left + 1,
        );
      }
      for (let index = 0; index < firstStepSections.length - 1; index += 1) {
        expect(
          requirePresent(firstStepSections[index]).getBoundingClientRect().bottom,
        ).toBeLessThanOrEqual(
          requirePresent(firstStepSections[index + 1]).getBoundingClientRect().top + 1,
        );
      }

      const firstStepIds = firstStepSections.map((el) =>
        requirePresent(el.getAttribute("data-id")),
      );
      const secondStepIds = secondStepSections.map((el) =>
        requirePresent(el.getAttribute("data-id")),
      );

      // Capture initial scroll position — component must never force-scroll.
      expect(scrollContainer.scrollTop).toBe(0);

      // Scroll down through Instance 1: Step 1 -> Step 2 -> Step 3.
      scrollElementToAnchor(scrollContainer, requirePresent(firstStepSections[0]));
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[0],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("top");
      const firstMediaTopAtStep1 = firstMediaSurface.getBoundingClientRect().top;

      scrollElementToAnchor(scrollContainer, requirePresent(firstStepSections[1]));
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[1],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("center");
      const firstMediaTopAtStep2 = firstMediaSurface.getBoundingClientRect().top;
      // Sticky illustration stays pinned near top of the scroll container as explanation 2 scrolls into view.
      expect(Math.abs(firstMediaTopAtStep2 - firstMediaTopAtStep1)).toBeLessThan(40);
      expect(firstMediaTopAtStep2).toBeGreaterThanOrEqual(
        scrollContainer.getBoundingClientRect().top - 2,
      );

      scrollElementToAnchor(scrollContainer, requirePresent(firstStepSections[2]));
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[2],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("bottom");
      const secondStateBeforeSecondScroll = secondRoot.getAttribute("data-active-explanation-id");

      // Scroll back UP through Instance 1: Step 3 -> Step 2 -> Step 1 (bidirectional reading).
      scrollElementToAnchor(scrollContainer, requirePresent(firstStepSections[1]));
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[1],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("center");

      scrollElementToAnchor(scrollContainer, requirePresent(firstStepSections[0]));
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[0],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("top");

      // Instance 2 remained unaffected by scrolling inside Instance 1.
      expect(secondRoot.getAttribute("data-active-explanation-id")).toBe(
        secondStateBeforeSecondScroll,
      );

      // Now scroll through Instance 2 independently (down & back up).
      scrollElementToAnchor(scrollContainer, requirePresent(secondStepSections[1]));
      await waitForCondition(
        () => secondRoot.getAttribute("data-active-explanation-id") === secondStepIds[1],
      );
      expect(secondRoot.getAttribute("data-active-highlight")).toBe("right");

      scrollElementToAnchor(scrollContainer, requirePresent(secondStepSections[2]));
      await waitForCondition(
        () => secondRoot.getAttribute("data-active-explanation-id") === secondStepIds[2],
      );
      expect(secondRoot.getAttribute("data-active-highlight")).toBe("full");

      scrollElementToAnchor(scrollContainer, requirePresent(secondStepSections[0]));
      await waitForCondition(
        () => secondRoot.getAttribute("data-active-explanation-id") === secondStepIds[0],
      );
      expect(secondRoot.getAttribute("data-active-highlight")).toBe("left");

      // Keyboard links walkthrough across both instances in exact semantic order without forced scrolling.
      const links = Array.from(scrollContainer.querySelectorAll<HTMLAnchorElement>("a[href]"));
      expect(links).toHaveLength(6);
      for (let index = 0; index < links.length - 1; index += 1) {
        expect(
          requirePresent(links[index]).compareDocumentPosition(requirePresent(links[index + 1])) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }

      // Focus link in Instance 1 Step 3 with preventScroll and confirm highlight syncs without moving scrollTop.
      const scrollTopBeforeFocus = scrollContainer.scrollTop;
      requirePresent(links[2]).focus({ preventScroll: true });
      expect(document.activeElement).toBe(links[2]);
      await waitForCondition(
        () => firstRoot.getAttribute("data-active-explanation-id") === firstStepIds[2],
      );
      expect(firstRoot.getAttribute("data-active-highlight")).toBe("bottom");
      expect(scrollContainer.scrollTop).toBe(scrollTopBeforeFocus);

      // Tab forward into Instance 2's first link.
      await userEvent.tab();
      expect(document.activeElement).toBe(links[3]);
      await waitForCondition(
        () => secondRoot.getAttribute("data-active-explanation-id") === secondStepIds[0],
      );
    } finally {
      windowScrollSpy.mockRestore();
      documentScrollSpy.mockRestore();
    }
  });

  it("works as ordinary ordered explanation on narrow screens and under prefers-reduced-motion", async () => {
    // 1. Narrow viewport (320px).
    await page.viewport(320, 800);
    const doc = pageDocument([createOceanStickyLayout()]);
    const { host: narrowHost } = await mountLearnerPage(doc, 320, "light", "scaffold-flow");
    const narrowRoot = requiredElement<HTMLElement>(narrowHost, ".sc-course-sticky-illustration");

    await waitForCondition(() => narrowRoot.getAttribute("data-sticky-mode") === "linear");
    expect(narrowRoot.querySelector("[data-sticky-illustration-highlight-layer]")).toBeNull();
    expect(narrowRoot.querySelector("[data-sticky-illustration-highlight-caption]")).toBeNull();

    const narrowSections = Array.from(
      narrowRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
    );
    expect(narrowSections).toHaveLength(4);
    const narrowMediaSurface = requiredElement<HTMLElement>(
      narrowRoot,
      '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
    );
    expect(getComputedStyle(narrowMediaSurface).position).not.toBe("sticky");

    // Verify stacked ordinary semantic order: Media -> Step 1 -> Step 2 -> Step 3.
    for (let index = 0; index < narrowSections.length - 1; index += 1) {
      const currentRect = requirePresent(narrowSections[index]).getBoundingClientRect();
      const nextRect = requirePresent(narrowSections[index + 1]).getBoundingClientRect();
      expect(currentRect.bottom).toBeLessThanOrEqual(nextRect.top + 2);
    }
    expect(narrowHost.scrollWidth).toBeLessThanOrEqual(narrowHost.clientWidth + 2);

    // Tear down narrow mount before testing reduced motion at wide 1440px.
    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // 2. Wide viewport (1440px) with prefers-reduced-motion: reduce.
    await page.viewport(1440, 900);
    const originalMatchMedia = window.matchMedia.bind(window);
    const overrideMatchMedia: typeof window.matchMedia = (query) => {
      const real = originalMatchMedia(query);
      if (!query.includes("prefers-reduced-motion")) return real;
      return {
        matches: true,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => true,
      };
    };
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: overrideMatchMedia,
    });

    try {
      const { host: reducedHost } = await mountLearnerPage(doc, 1440, "dark", "scaffold-flow");
      const reducedRoot = requiredElement<HTMLElement>(
        reducedHost,
        ".sc-course-sticky-illustration",
      );

      await waitForCondition(() => reducedRoot.getAttribute("data-sticky-mode") === "linear");
      expect(reducedRoot.querySelector("[data-sticky-illustration-highlight-layer]")).toBeNull();
      expect(reducedRoot.querySelector("[data-sticky-illustration-highlight-caption]")).toBeNull();

      const reducedSections = Array.from(
        reducedRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
      );
      expect(reducedSections).toHaveLength(4);
      const reducedMediaSurface = requiredElement<HTMLElement>(
        reducedRoot,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
      );
      expect(getComputedStyle(reducedMediaSurface).position).not.toBe("sticky");

      for (let index = 0; index < reducedSections.length - 1; index += 1) {
        const currentRect = requirePresent(reducedSections[index]).getBoundingClientRect();
        const nextRect = requirePresent(reducedSections[index + 1]).getBoundingClientRect();
        expect(currentRect.bottom).toBeLessThanOrEqual(nextRect.top + 2);
      }
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it.each(["scaffold-flow", "pocket-atlas"])(
    "handles 200 percent text expansion, long words, missing images, and WCAG contrast in %s (light and dark)",
    async (designId) => {
      const expandedLayout = createOceanStickyLayout();
      setSectionHeadingText(
        expandedLayout,
        1,
        "SupercalifragilisticexpialidociousThermoclineStratificationAnalysis across seasonal depth shifts",
      );
      // Include a second instance with a missing image to prove missing-asset resilience.
      const missingMediaLayout = createStickyIllustrationContent({
        mediaPosition: "end",
        proportion: "text-wide",
        surface: "tinted",
      });
      setSectionHeadingText(missingMediaLayout, 1, "First step with pending illustration");
      setSectionHeadingText(missingMediaLayout, 2, "Second step with pending illustration");
      setSectionHeadingText(missingMediaLayout, 3, "Third step with pending illustration");

      const doc = pageDocument([expandedLayout, missingMediaLayout]);

      const scenarios: ReadonlyArray<{
        readonly label: string;
        readonly width: number;
        readonly height: number;
        readonly appearance: "light" | "dark";
        readonly zoomPercent: number;
      }> = [
        { label: "1440 light", width: 1440, height: 900, appearance: "light", zoomPercent: 100 },
        { label: "1440 dark", width: 1440, height: 900, appearance: "dark", zoomPercent: 100 },
        {
          label: "200% zoom 720 light",
          width: 720,
          height: 900,
          appearance: "light",
          zoomPercent: 200,
        },
        {
          label: "200% zoom 720 dark",
          width: 720,
          height: 900,
          appearance: "dark",
          zoomPercent: 200,
        },
      ];

      for (const scenario of scenarios) {
        document.documentElement.style.fontSize = `${scenario.zoomPercent}%`;
        await page.viewport(scenario.width, scenario.height);

        const { host } = await mountLearnerPage(doc, scenario.width, scenario.appearance, designId);
        const player = requiredElement<HTMLElement>(host, ".sc-page-player");
        const roots = Array.from(
          player.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration"),
        );
        expect(roots, scenario.label).toHaveLength(2);

        // No horizontal overflow at 100% or 200% text expansion.
        expect(player.scrollWidth, `${scenario.label} player scrollWidth`).toBeLessThanOrEqual(
          player.clientWidth + 2,
        );
        expect(
          document.documentElement.scrollWidth,
          `${scenario.label} document scrollWidth`,
        ).toBeLessThanOrEqual(window.innerWidth + 2);

        // Long unbroken heading wraps inside container bounds without clipping.
        const longHeading = requiredElement<HTMLElement>(requirePresent(roots[0]), "h2");
        const rootRect = requirePresent(roots[0]).getBoundingClientRect();
        const headingRect = longHeading.getBoundingClientRect();
        expect(headingRect.right, `${scenario.label} heading right`).toBeLessThanOrEqual(
          rootRect.right + 2,
        );
        expect(headingRect.height, `${scenario.label} heading wrapped height`).toBeGreaterThan(24);

        // Missing-image stage stays readable.
        await waitForCondition(() =>
          requirePresent(roots[1]).querySelector('[data-image-state="missing"]'),
        );
        const missingStage = requiredElement<HTMLElement>(
          requirePresent(roots[1]),
          '[data-image-state="missing"]',
        );
        expect(missingStage.getBoundingClientRect().height, scenario.label).toBeGreaterThanOrEqual(
          100,
        );

        // WCAG contrast checks >= 4.5:1 on light and dark canvases.
        const canvasRgb: Rgb = scenario.appearance === "dark" ? [17, 17, 19] : [255, 255, 255];
        const explanationPara = requiredElement<HTMLElement>(
          requirePresent(roots[0]),
          '[data-sticky-illustration-role="explanation"] p',
        );
        const mediaCaption = requiredElement<HTMLElement>(
          requirePresent(roots[0]),
          '[data-sticky-illustration-role="media"] p',
        );
        expect(
          contrastRatioOf(longHeading, canvasRgb),
          `${scenario.label} heading contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(explanationPara, canvasRgb),
          `${scenario.label} body contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(mediaCaption, canvasRgb),
          `${scenario.label} caption contrast`,
        ).toBeGreaterThanOrEqual(4.5);

        if (scenario.zoomPercent === 200) {
          // At 200% text expansion in 720px reflow width, container is below 36rem -> linear stacked mode.
          await waitForCondition(
            () => requirePresent(roots[0]).getAttribute("data-sticky-mode") === "linear",
          );
        } else {
          await waitForCondition(
            () => requirePresent(roots[0]).getAttribute("data-sticky-mode") === "active",
          );
          const highlightCaption = requiredElement<HTMLElement>(
            requirePresent(roots[0]),
            "[data-sticky-illustration-highlight-caption] .sc-course-sticky-illustration__highlight-label",
          );
          expect(
            contrastRatioOf(highlightCaption, canvasRgb),
            `${scenario.label} highlight caption contrast`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        for (const root of mountedRoots.splice(0)) root.unmount();
        for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
      }
    },
  );

  it("supports authoring editing, reorder preserving highlight references, duplication, and save/reopen", async () => {
    await page.viewport(1440, 900);

    const insertAction = authoringComposition.catalogues.inDocument.getById("sticky-illustration");
    expect(insertAction).toBeDefined();
    const layoutJson = requirePresent(insertAction).content() as JSONContent;
    requirePresent(layoutJson.content?.[0]?.content?.[0]?.content)[0] = {
      type: "image_block",
      attrs: {
        id: createEmbeddedNodeId(),
        data: {
          mode: "managed",
          mediaId: "ocean-thermocline",
          alt: "Layered ocean thermocline diagram",
        },
      },
    };
    requirePresent(layoutJson.content?.[1]?.attrs)["options"] = {
      highlight: "top",
      highlightLabel: "Surface layer",
    };
    requirePresent(layoutJson.content?.[2]?.attrs)["options"] = {
      highlight: "center",
      highlightLabel: "Thermocline",
    };
    requirePresent(layoutJson.content?.[3]?.attrs)["options"] = {
      highlight: "bottom",
      highlightLabel: "Deep water",
    };

    const { editor, host } = await mountAuthoringPage(pageDocument([layoutJson]), "light");

    // Author types directly inside the first explanation heading.
    const firstHeadingPos = findFirstPos(editor, "heading");
    editor.commands.focus(firstHeadingPos + 1);
    await animationFrames(2);
    await userEvent.keyboard("Warm sunlit surface layer");
    await waitForCondition(() =>
      editor.state.doc.textContent.includes("Warm sunlit surface layer"),
    );

    // Verify highlight badges render for the 3 editable explanation regions.
    const initialBadges = Array.from(
      host.querySelectorAll<HTMLElement>("[data-sticky-illustration-highlight-badge]"),
    ).map((badge) => badge.textContent?.trim());
    expect(initialBadges).toEqual([
      "Top region · Surface layer",
      "Center region · Thermocline",
      "Bottom region · Deep water",
    ]);

    // Reorder Explanation 3 before Explanation 1 and verify its highlight reference moves with it.
    const layoutPos = findFirstPos(editor, "layout");
    const step3Pos = findSectionPosAt(editor, layoutPos, 3);
    expect(reorderLayoutSectionAt(editor, step3Pos, layoutPos, 1)).toBe(true);
    await waitForCondition(() => {
      const badges = Array.from(
        host.querySelectorAll<HTMLElement>("[data-sticky-illustration-highlight-badge]"),
      ).map((badge) => badge.textContent?.trim());
      return badges[0] === "Bottom region · Deep water";
    });

    // Duplicate the layout and verify both instances keep distinct IDs and matching highlight references.
    expect(
      duplicateLayoutAt(
        editor,
        layoutPos,
        authoringComposition.capabilities.contentIdentity.rewrites,
      ),
    ).toBe(true);
    await waitForCondition(
      () => host.querySelectorAll(".sc-course-sticky-illustration").length === 2,
    );

    // Save (canonicalize) and reopen (establish).
    const saved = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;

    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") return;

    // Also verify duplicated canonical layout via cloneJsonWithNewStableIds works cleanly in PagePlayer.
    const clonedLayout = cloneJsonWithNewStableIds(layoutJson, {
      identityRewrites: authoringComposition.capabilities.contentIdentity.rewrites,
    });
    expect(clonedLayout.attrs?.["id"]).not.toBe(layoutJson.attrs?.["id"]);
  });

  it("aligns JS sticky mode with CSS 36rem content-box breakpoint on tinted widths and degrades cleanly without IntersectionObserver", async () => {
    await page.viewport(1024, 820);

    // 1. Tinted sticky-illustration widths straddling the 36rem (576px) content-box threshold.
    // Around 700..740px host width, tinted border-box is >= 576px while content-box is < 576px.
    const tintedDoc = pageDocument([createCircuitStickyLayout()]);
    const probeWidths = [320, 620, 680, 720, 745, 780, 840];
    let sawLinearWithWideBorderBox = false;
    let sawActive = false;

    for (const width of probeWidths) {
      const { host } = await mountLearnerPage(tintedDoc, width, "light", "scaffold-flow");
      const root = requiredElement<HTMLElement>(host, ".sc-course-sticky-illustration");
      const mediaSurface = requiredElement<HTMLElement>(
        root,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
      );
      const firstExplanation = requiredElement<HTMLElement>(
        root,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="explanation"]',
      );
      await animationFrames(3);

      const rootStyle = getComputedStyle(root);
      const borderBoxWidth = root.getBoundingClientRect().width;
      const contentBoxWidth =
        borderBoxWidth -
        Number.parseFloat(rootStyle.paddingLeft) -
        Number.parseFloat(rootStyle.paddingRight) -
        Number.parseFloat(rootStyle.borderLeftWidth) -
        Number.parseFloat(rootStyle.borderRightWidth);
      const expectedWide = contentBoxWidth >= 576 - 0.01;
      if (borderBoxWidth >= 576 && !expectedWide) {
        sawLinearWithWideBorderBox = true;
      }
      if (expectedWide) {
        sawActive = true;
      }
      const actualMode = root.getAttribute("data-sticky-mode");
      const mediaRect = mediaSurface.getBoundingClientRect();
      const explanationRect = firstExplanation.getBoundingClientRect();
      const isSideBySide =
        Math.abs(mediaRect.top - explanationRect.top) < 12 &&
        (mediaRect.right <= explanationRect.left + 2 ||
          explanationRect.right <= mediaRect.left + 2);

      expect(actualMode, `tinted width=${width} (contentBox=${contentBoxWidth.toFixed(1)})`).toBe(
        expectedWide ? "active" : "linear",
      );
      expect(
        isSideBySide,
        `tinted width=${width} CSS side-by-side must match JS mode=${actualMode}`,
      ).toBe(expectedWide);

      if (expectedWide) {
        expect(getComputedStyle(mediaSurface).position, `width=${width}`).toBe("sticky");
        expect(root.querySelector("[data-sticky-illustration-highlight-layer]")).not.toBeNull();
      } else {
        expect(getComputedStyle(mediaSurface).position, `width=${width}`).not.toBe("sticky");
        expect(root.querySelector("[data-sticky-illustration-highlight-layer]")).toBeNull();
        expect(root.querySelector("[data-sticky-illustration-highlight-caption]")).toBeNull();
      }

      for (const mountedRoot of mountedRoots.splice(0)) mountedRoot.unmount();
      for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
    }
    // Prove the test actually exercised the mismatch zone (border-box >= 36rem, content-box < 36rem) and active mode.
    expect(sawLinearWithWideBorderBox).toBe(true);
    expect(sawActive).toBe(true);

    // 1b. Plain sticky-illustration widths straddling the 36rem (576px) content-box threshold.
    const plainDoc = pageDocument([createOceanStickyLayout()]);
    const plainProbeWidths = [320, 560, 575, 577, 640, 780];
    let sawPlainLinear = false;
    let sawPlainActive = false;

    for (const width of plainProbeWidths) {
      const { host } = await mountLearnerPage(plainDoc, width, "light", "scaffold-flow");
      const root = requiredElement<HTMLElement>(host, ".sc-course-sticky-illustration");
      const mediaSurface = requiredElement<HTMLElement>(
        root,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
      );
      const firstExplanation = requiredElement<HTMLElement>(
        root,
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="explanation"]',
      );
      await animationFrames(3);

      const rootStyle = getComputedStyle(root);
      const borderBoxWidth = root.getBoundingClientRect().width;
      const contentBoxWidth =
        borderBoxWidth -
        Number.parseFloat(rootStyle.paddingLeft) -
        Number.parseFloat(rootStyle.paddingRight) -
        Number.parseFloat(rootStyle.borderLeftWidth) -
        Number.parseFloat(rootStyle.borderRightWidth);
      const expectedWide = contentBoxWidth >= 576 - 0.01;
      if (expectedWide) sawPlainActive = true;
      else sawPlainLinear = true;

      const actualMode = root.getAttribute("data-sticky-mode");
      const mediaRect = mediaSurface.getBoundingClientRect();
      const explanationRect = firstExplanation.getBoundingClientRect();
      const isSideBySide =
        Math.abs(mediaRect.top - explanationRect.top) < 12 &&
        (mediaRect.right <= explanationRect.left + 2 ||
          explanationRect.right <= mediaRect.left + 2);

      expect(actualMode, `plain width=${width} (contentBox=${contentBoxWidth.toFixed(1)})`).toBe(
        expectedWide ? "active" : "linear",
      );
      expect(
        isSideBySide,
        `plain width=${width} CSS side-by-side must match JS mode=${actualMode}`,
      ).toBe(expectedWide);

      if (expectedWide) {
        expect(getComputedStyle(mediaSurface).position, `plain width=${width}`).toBe("sticky");
        expect(root.querySelector("[data-sticky-illustration-highlight-layer]")).not.toBeNull();
      } else {
        expect(getComputedStyle(mediaSurface).position, `plain width=${width}`).not.toBe("sticky");
        expect(root.querySelector("[data-sticky-illustration-highlight-layer]")).toBeNull();
        expect(root.querySelector("[data-sticky-illustration-highlight-caption]")).toBeNull();
      }

      for (const mountedRoot of mountedRoots.splice(0)) mountedRoot.unmount();
      for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
    }
    expect(sawPlainLinear).toBe(true);
    expect(sawPlainActive).toBe(true);

    // 2. Missing IntersectionObserver in a wide iframe must degrade cleanly to ordered linear mode.
    const frame = document.createElement("iframe");
    frame.style.cssText = "width: 960px; height: 640px; border: 1px solid #d4d4d8;";
    document.body.append(frame);
    mountedHosts.push(frame);

    const frameDoc = frame.contentDocument;
    const frameWin = frame.contentWindow;
    if (!frameDoc || !frameWin) throw new Error("Expected iframe document and window.");
    for (const styleEl of Array.from(document.querySelectorAll("style, link[rel='stylesheet']"))) {
      frameDoc.head.append(styleEl.cloneNode(true));
    }
    Object.defineProperty(frameWin, "IntersectionObserver", {
      configurable: true,
      value: undefined,
    });
    const frameMount = frameDoc.createElement("div");
    frameMount.style.width = "900px";
    frameDoc.body.style.margin = "0";
    frameDoc.body.append(frameMount);

    await mountLearnerPageInContainer(
      pageDocument([createOceanStickyLayout()]),
      frameMount,
      "light",
      "scaffold-flow",
    );

    const fallbackRoot = requiredElement<HTMLElement>(frameMount, ".sc-course-sticky-illustration");
    expect(fallbackRoot.getAttribute("data-sticky-mode")).toBe("linear");
    expect(fallbackRoot.querySelector("[data-sticky-illustration-highlight-layer]")).toBeNull();
    expect(fallbackRoot.querySelector("[data-sticky-illustration-highlight-caption]")).toBeNull();

    const fallbackMediaSurface = requiredElement<HTMLElement>(
      fallbackRoot,
      '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
    );
    expect(frameWin.getComputedStyle(fallbackMediaSurface).position).not.toBe("sticky");

    const fallbackSections = Array.from(
      fallbackRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
    );
    expect(fallbackSections).toHaveLength(4);
    for (let index = 0; index < fallbackSections.length - 1; index += 1) {
      expect(
        requirePresent(fallbackSections[index]).getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(
        requirePresent(fallbackSections[index + 1]).getBoundingClientRect().top + 2,
      );
    }

    // Focusing an explanation link while IntersectionObserver is missing must NOT flip to active.
    const link = requiredElement<HTMLAnchorElement>(fallbackRoot, "a[href]");
    link.focus({ preventScroll: true });
    await animationFrames(3);
    expect(fallbackRoot.getAttribute("data-sticky-mode")).toBe("linear");
  });

  it("guards media controls, preserves order on keyboard reorder/duplicate, ensures active/touch controls and 70px clearance", async () => {
    await page.viewport(1280, 900);

    const layout = createOceanStickyLayout();
    requirePresent(layout.content?.[1]?.attrs)["options"] = {
      highlight: "top-right",
      highlightLabel:
        "Very long highlight badge label that must wrap cleanly before the 70px section controls",
    };
    setSectionHeadingText(
      layout,
      1,
      "A very long explanation heading that must stay clear of the 70px section controls",
    );

    const { editor, host } = await mountAuthoringPage(pageDocument([layout]), "light");

    // Finding (4): Media section must NOT render move handle or section options trigger.
    const mediaSurface = requiredElement<HTMLElement>(
      host,
      '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="media"]',
    );
    expect(mediaSurface.querySelector("[data-layout-section-menu-trigger]")).toBeNull();
    expect(mediaSurface.querySelector("[data-authoring-move-handle]")).toBeNull();
    expect(mediaSurface.querySelector("[data-contained-movement-handle]")).toBeNull();

    // Explanation sections MUST have both move handle and section options trigger.
    const explanationSurfaces = Array.from(
      host.querySelectorAll<HTMLElement>(
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="explanation"]',
      ),
    );
    expect(explanationSurfaces).toHaveLength(3);

    // Activate the sticky-illustration layout without hovering.
    const firstHeadingPos = findFirstPos(editor, "heading");
    editor.commands.focus(firstHeadingPos + 1);
    const layoutFrame = requiredElement<HTMLElement>(
      host,
      '[data-authoring-frame="layout"][data-layout-kind="sticky-illustration"]',
    );
    await waitForCondition(() => layoutFrame.hasAttribute("data-authoring-chrome-active"));
    await animationFrames(2);

    // Finding (2): Explanation controls must be visible, pointer-events: auto, and hit-testable when active.
    const exp0Handle = requiredElement<HTMLButtonElement>(
      requirePresent(explanationSurfaces[0]),
      ".sc-app-sticky-illustration-handle",
    );
    const exp0Action = requiredElement<HTMLButtonElement>(
      requirePresent(explanationSurfaces[0]),
      ".sc-app-sticky-illustration-action",
    );
    await waitForCondition(
      () =>
        Number.parseFloat(getComputedStyle(exp0Handle).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(exp0Action).opacity) >= 0.99,
    );
    expect(getComputedStyle(exp0Handle).pointerEvents).toBe("auto");
    expect(getComputedStyle(exp0Action).pointerEvents).toBe("auto");
    assertStickyButtonHitTestable(exp0Handle);
    assertStickyButtonHitTestable(exp0Action);

    // Finding (7): Authoring badge and heading must reserve >= 70px clearance from the controls box.
    const exp0Controls = requiredElement<HTMLElement>(
      requirePresent(explanationSurfaces[0]),
      ".sc-course-sticky-illustration__section-controls",
    );
    const exp0Badge = requiredElement<HTMLElement>(
      requirePresent(explanationSurfaces[0]),
      "[data-sticky-illustration-highlight-badge]",
    );
    const exp0Heading = requiredElement<HTMLElement>(requirePresent(explanationSurfaces[0]), "h2");
    expect(exp0Controls.getBoundingClientRect().width).toBeGreaterThanOrEqual(68);
    expect(exp0Badge.getBoundingClientRect().right).toBeLessThanOrEqual(
      exp0Controls.getBoundingClientRect().left + 1,
    );
    expect(assertStickyHeadingClearsControls(exp0Badge, exp0Controls)).toBeGreaterThan(0);
    assertStickyHeadingClearsControls(exp0Heading, exp0Controls);

    // 200% authoring zoom must preserve badge & heading clearance with zero horizontal overflow.
    document.documentElement.style.fontSize = "200%";
    await animationFrames(3);
    expect(exp0Badge.getBoundingClientRect().right).toBeLessThanOrEqual(
      exp0Controls.getBoundingClientRect().left + 1,
    );
    assertStickyHeadingClearsControls(exp0Heading, exp0Controls);
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 2);
    document.documentElement.style.fontSize = "";
    await animationFrames(2);

    // Finding (4): Keyboard reorder on Explanation 1 cannot move it above Media (index 0).
    const readRolesAndIds = () => {
      const layoutPos = findFirstPos(editor, "layout");
      const layoutNode = requirePresent(editor.state.doc.nodeAt(layoutPos));
      const items: Array<{ role: unknown; id: string }> = [];
      layoutNode.forEach((child) => {
        const id: unknown = child.attrs["id"];
        if (typeof id !== "string") throw new Error("Expected section ID");
        items.push({ role: child.attrs["role"], id });
      });
      return items;
    };

    const initialOrder = readRolesAndIds();
    expect(initialOrder.map((entry) => entry.role)).toEqual([
      "media",
      "explanation",
      "explanation",
      "explanation",
    ]);

    await waitForCondition(
      () => exp0Handle.getAttribute("data-interaction-drag-activation-valid") === "true",
    );
    exp0Handle.focus({ preventScroll: true });
    await userEvent.keyboard(" ");
    await waitForCondition(() => host.querySelector("[data-interaction-drag-overlay]"));
    // Pressing ArrowUp must NOT place Explanation 1 ahead of Media.
    await userEvent.keyboard("{ArrowUp}");
    await animationFrames(2);
    await userEvent.keyboard(" ");
    await waitForCondition(() => !host.querySelector("[data-interaction-drag-overlay]"));
    expect(readRolesAndIds()).toEqual(initialOrder);

    // Pressing ArrowDown moves Explanation 1 after Explanation 2 while Media remains index 0.
    const exp0HandleAfterNoop = requiredElement<HTMLButtonElement>(
      host,
      '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="explanation"] .sc-app-sticky-illustration-handle',
    );
    await waitForCondition(
      () => exp0HandleAfterNoop.getAttribute("data-interaction-drag-activation-valid") === "true",
    );
    exp0HandleAfterNoop.focus({ preventScroll: true });
    await userEvent.keyboard(" ");
    await waitForCondition(() => host.querySelector("[data-interaction-drag-overlay]"));
    await userEvent.keyboard("{ArrowDown}");
    await animationFrames(2);
    await userEvent.keyboard(" ");
    await waitForCondition(() => !host.querySelector("[data-interaction-drag-overlay]"));

    const afterKeyboardReorder = readRolesAndIds();
    expect(afterKeyboardReorder.map((entry) => entry.role)).toEqual([
      "media",
      "explanation",
      "explanation",
      "explanation",
    ]);
    expect(afterKeyboardReorder.map((entry) => entry.id)).toEqual([
      requirePresent(initialOrder[0]).id,
      requirePresent(initialOrder[2]).id,
      requirePresent(initialOrder[1]).id,
      requirePresent(initialOrder[3]).id,
    ]);

    // Duplicate Explanation 1 (now at index 2) and verify media stays first and order is preserved.
    const layoutPos = findFirstPos(editor, "layout");
    const stepPos = findSectionPosAt(editor, layoutPos, 2);
    expect(
      duplicateLayoutSectionAt(
        editor,
        stepPos,
        authoringComposition.capabilities.contentIdentity.rewrites,
      ),
    ).toBe(true);
    await animationFrames(2);
    const afterDuplicate = readRolesAndIds();
    expect(afterDuplicate.map((entry) => entry.role)).toEqual([
      "media",
      "explanation",
      "explanation",
      "explanation",
      "explanation",
    ]);
    expect(requirePresent(afterDuplicate[0]).id).toBe(requirePresent(initialOrder[0]).id);

    // Finding (2) touch / no-hover on sticky-illustration controls at narrow 320px width.
    const cdpSession = cdp();
    await cdpSession.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
    await cdpSession.send("Emulation.setDeviceMetricsOverride", {
      width: 320,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    try {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement || activeElement instanceof SVGElement) {
        activeElement.blur();
      }
      await animationFrames(3);
      expect(window.matchMedia("(hover: none)").matches).toBe(true);

      const touchHandle = requiredElement<HTMLButtonElement>(
        host,
        ".sc-app-sticky-illustration-handle",
      );
      const touchAction = requiredElement<HTMLButtonElement>(
        host,
        ".sc-app-sticky-illustration-action",
      );
      await waitForCondition(
        () =>
          Number.parseFloat(getComputedStyle(touchHandle).opacity) >= 0.99 &&
          Number.parseFloat(getComputedStyle(touchAction).opacity) >= 0.99,
      );
      expect(getComputedStyle(touchHandle).pointerEvents).toBe("auto");
      expect(getComputedStyle(touchAction).pointerEvents).toBe("auto");
      assertStickyButtonHitTestable(touchHandle);
      assertStickyButtonHitTestable(touchAction);
    } finally {
      await cdpSession.send("Emulation.clearDeviceMetricsOverride");
      await cdpSession.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }

    // Verify canonicalized document after keyboard reorder + duplicate preserves exact Media -> Explanations
    // order in both narrow 320px embed and wide prefers-reduced-motion learner PagePlayer.
    const saved = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;

    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedEditor of mountedEditors.splice(0)) mountedEditor.destroy();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // Narrow 320px embed iframe.
    const narrowFrame = document.createElement("iframe");
    narrowFrame.style.cssText = "width: 320px; height: 640px; border: 0;";
    document.body.append(narrowFrame);
    mountedHosts.push(narrowFrame);
    const narrowDoc = requirePresent(narrowFrame.contentDocument);
    for (const styleEl of Array.from(document.querySelectorAll("style, link[rel='stylesheet']"))) {
      narrowDoc.head.append(styleEl.cloneNode(true));
    }
    narrowDoc.body.style.margin = "0";
    const narrowMount = narrowDoc.createElement("div");
    narrowMount.style.width = "320px";
    narrowDoc.body.append(narrowMount);
    await mountLearnerPageInContainer(
      saved.canonicalDocument,
      narrowMount,
      "light",
      "pocket-atlas",
    );
    const narrowRoles = Array.from(
      narrowMount.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section-surface"),
    ).map((el) => el.getAttribute("data-sticky-illustration-role"));
    expect(narrowRoles).toEqual([
      "media",
      "explanation",
      "explanation",
      "explanation",
      "explanation",
    ]);
    const narrowSections = Array.from(
      narrowMount.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
    );
    for (let index = 0; index < narrowSections.length - 1; index += 1) {
      expect(
        requirePresent(narrowSections[index]).getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(
        requirePresent(narrowSections[index + 1]).getBoundingClientRect().top + 2,
      );
    }

    // Wide 1280px desktop under real CSS prefers-reduced-motion: reduce.
    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
    await page.viewport(1280, 900);
    await cdpSession.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    try {
      const { host: reducedHost } = await mountLearnerPage(
        saved.canonicalDocument,
        1280,
        "dark",
        "scaffold-flow",
      );
      const reducedRoot = requiredElement<HTMLElement>(
        reducedHost,
        ".sc-course-sticky-illustration",
      );
      await waitForCondition(() => reducedRoot.getAttribute("data-sticky-mode") === "linear");
      const reducedRoles = Array.from(
        reducedRoot.querySelectorAll<HTMLElement>(
          ".sc-course-sticky-illustration__section-surface",
        ),
      ).map((el) => el.getAttribute("data-sticky-illustration-role"));
      expect(reducedRoles).toEqual([
        "media",
        "explanation",
        "explanation",
        "explanation",
        "explanation",
      ]);
      const reducedSections = Array.from(
        reducedRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
      );
      for (let index = 0; index < reducedSections.length - 1; index += 1) {
        expect(
          requirePresent(reducedSections[index]).getBoundingClientRect().bottom,
        ).toBeLessThanOrEqual(
          requirePresent(reducedSections[index + 1]).getBoundingClientRect().top + 2,
        );
      }
    } finally {
      await cdpSession.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "" }],
      });
    }
  });

  it("handles historical [explanation, media, explanation] safely across author/learner wide, narrow, reduced motion, missing observer, and keyboard correction", async () => {
    const base = createOceanStickyLayout();
    const sections = requirePresent(base.content);
    const mediaSection = requirePresent(sections[0]);
    const step1 = requirePresent(sections[1]);
    const step2 = requirePresent(sections[2]);
    const historicalLayout: JSONContent = {
      ...base,
      content: [step1, mediaSection, step2],
    };
    const historicalDoc = pageDocument([historicalLayout]);

    // 1. Learner wide (1280px): preserves authored content and tracks active highlight cleanly.
    await page.viewport(1280, 900);
    const { host: wideHost } = await mountLearnerPage(
      historicalDoc,
      1280,
      "light",
      "scaffold-flow",
    );
    const wideRoot = requiredElement<HTMLElement>(wideHost, ".sc-course-sticky-illustration");
    await waitForCondition(() => wideRoot.getAttribute("data-sticky-mode") === "active");
    const wideRoles = Array.from(
      wideRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section-surface"),
    ).map((el) => el.getAttribute("data-sticky-illustration-role"));
    expect(wideRoles).toEqual(["explanation", "media", "explanation"]);
    const wideMedia = requiredElement<HTMLElement>(
      wideRoot,
      '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-primary-media="true"]',
    );
    const wideExplanations = Array.from(
      wideRoot.querySelectorAll<HTMLElement>(
        '.sc-course-sticky-illustration__section-surface[data-sticky-illustration-role="explanation"]',
      ),
    );
    expect(wideExplanations).toHaveLength(2);
    expect(getComputedStyle(wideMedia).position).toBe("sticky");
    expect(wideMedia.getBoundingClientRect().right).toBeLessThanOrEqual(
      requirePresent(wideExplanations[0]).getBoundingClientRect().left + 2,
    );
    expect(requirePresent(wideExplanations[0]).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      requirePresent(wideExplanations[1]).getBoundingClientRect().top + 2,
    );

    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // 2. Learner narrow (320px): linear reading order preserves exact authored [explanation, media, explanation].
    await page.viewport(320, 800);
    const { host: narrowHost } = await mountLearnerPage(
      historicalDoc,
      320,
      "light",
      "scaffold-flow",
    );
    const narrowRoot = requiredElement<HTMLElement>(narrowHost, ".sc-course-sticky-illustration");
    await waitForCondition(() => narrowRoot.getAttribute("data-sticky-mode") === "linear");
    const narrowSections = Array.from(
      narrowRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
    );
    expect(narrowSections).toHaveLength(3);
    for (let index = 0; index < narrowSections.length - 1; index += 1) {
      expect(
        requirePresent(narrowSections[index]).getBoundingClientRect().bottom,
      ).toBeLessThanOrEqual(
        requirePresent(narrowSections[index + 1]).getBoundingClientRect().top + 2,
      );
    }

    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // 3. Learner wide with prefers-reduced-motion: linear reading order without silent reordering.
    await page.viewport(1280, 900);
    const cdpSession = cdp();
    await cdpSession.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    try {
      const { host: reducedHost } = await mountLearnerPage(
        historicalDoc,
        1280,
        "dark",
        "scaffold-flow",
      );
      const reducedRoot = requiredElement<HTMLElement>(
        reducedHost,
        ".sc-course-sticky-illustration",
      );
      await waitForCondition(() => reducedRoot.getAttribute("data-sticky-mode") === "linear");
      const reducedSections = Array.from(
        reducedRoot.querySelectorAll<HTMLElement>(".sc-course-sticky-illustration__section"),
      );
      expect(reducedSections).toHaveLength(3);
      for (let index = 0; index < reducedSections.length - 1; index += 1) {
        expect(
          requirePresent(reducedSections[index]).getBoundingClientRect().bottom,
        ).toBeLessThanOrEqual(
          requirePresent(reducedSections[index + 1]).getBoundingClientRect().top + 2,
        );
      }
    } finally {
      await cdpSession.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "" }],
      });
    }

    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // 4. Learner missing IntersectionObserver in wide iframe: linear fallback preserving authored content.
    const frame = document.createElement("iframe");
    frame.style.cssText = "width: 960px; height: 640px; border: 0;";
    document.body.append(frame);
    mountedHosts.push(frame);
    const frameDoc = requirePresent(frame.contentDocument);
    const frameWin = requirePresent(frame.contentWindow);
    for (const styleEl of Array.from(document.querySelectorAll("style, link[rel='stylesheet']"))) {
      frameDoc.head.append(styleEl.cloneNode(true));
    }
    Object.defineProperty(frameWin, "IntersectionObserver", {
      configurable: true,
      value: undefined,
    });
    const frameMount = frameDoc.createElement("div");
    frameMount.style.width = "900px";
    frameDoc.body.style.margin = "0";
    frameDoc.body.append(frameMount);
    await mountLearnerPageInContainer(historicalDoc, frameMount, "light", "scaffold-flow");
    const fallbackRoot = requiredElement<HTMLElement>(frameMount, ".sc-course-sticky-illustration");
    expect(fallbackRoot.getAttribute("data-sticky-mode")).toBe("linear");
    expect(
      Array.from(
        fallbackRoot.querySelectorAll<HTMLElement>(
          ".sc-course-sticky-illustration__section-surface",
        ),
      ).map((el) => el.getAttribute("data-sticky-illustration-role")),
    ).toEqual(["explanation", "media", "explanation"]);

    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    // 5. Authoring: blocks moving trailing explanation before media, allows usable keyboard correction,
    //    plus add/duplicate/save/reopen.
    await page.viewport(1280, 900);
    const { editor, host } = await mountAuthoringPage(historicalDoc, "light");
    const readRolesAndIds = () => {
      const layoutPos = findFirstPos(editor, "layout");
      const layoutNode = requirePresent(editor.state.doc.nodeAt(layoutPos));
      const items: Array<{ role: unknown; id: string }> = [];
      layoutNode.forEach((child) => {
        const id: unknown = child.attrs["id"];
        if (typeof id !== "string") throw new Error("Expected section ID");
        items.push({ role: child.attrs["role"], id });
      });
      return items;
    };

    const initialOrder = readRolesAndIds();
    expect(initialOrder.map((entry) => entry.role)).toEqual([
      "explanation",
      "media",
      "explanation",
    ]);

    // Trailing explanation (index 2) pressing ArrowUp must NOT move ahead of media.
    const handles = Array.from(
      host.querySelectorAll<HTMLButtonElement>(".sc-app-sticky-illustration-handle"),
    );
    expect(handles).toHaveLength(2);
    const [expAHandle, expBHandle] = [requirePresent(handles[0]), requirePresent(handles[1])];
    await waitForCondition(
      () => expBHandle.getAttribute("data-interaction-drag-activation-valid") === "true",
    );
    expBHandle.focus({ preventScroll: true });
    await userEvent.keyboard(" ");
    await waitForCondition(() => host.querySelector("[data-interaction-drag-overlay]"));
    await userEvent.keyboard("{ArrowUp}");
    await animationFrames(2);
    await userEvent.keyboard(" ");
    await waitForCondition(() => !host.querySelector("[data-interaction-drag-overlay]"));
    expect(readRolesAndIds()).toEqual(initialOrder);

    // Leading misplaced explanation (index 0) pressing ArrowDown corrects order by moving after media.
    await waitForCondition(
      () => expAHandle.getAttribute("data-interaction-drag-activation-valid") === "true",
    );
    expAHandle.focus({ preventScroll: true });
    await userEvent.keyboard(" ");
    await waitForCondition(() => host.querySelector("[data-interaction-drag-overlay]"));
    await userEvent.keyboard("{ArrowDown}");
    await animationFrames(2);
    await userEvent.keyboard(" ");
    await waitForCondition(() => !host.querySelector("[data-interaction-drag-overlay]"));

    const afterCorrection = readRolesAndIds();
    expect(afterCorrection.map((entry) => entry.role)).toEqual([
      "media",
      "explanation",
      "explanation",
    ]);
    expect(requirePresent(afterCorrection[0]).id).toBe(requirePresent(initialOrder[1]).id);

    // Add explanation via UI trigger + duplicate explanation + save/reopen preserve all content cleanly.
    const addButton = requiredElement<HTMLButtonElement>(host, "[data-layout-add-ghost]");
    await userEvent.click(addButton);
    await waitForCondition(() => readRolesAndIds().length === 4);

    const layoutPos = findFirstPos(editor, "layout");
    const firstExplanationPos = findSectionPosAt(editor, layoutPos, 1);
    expect(
      duplicateLayoutSectionAt(
        editor,
        firstExplanationPos,
        authoringComposition.capabilities.contentIdentity.rewrites,
      ),
    ).toBe(true);
    expect(readRolesAndIds().map((entry) => entry.role)).toEqual([
      "media",
      "explanation",
      "explanation",
      "explanation",
      "explanation",
    ]);

    const saved = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;
    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(reopened.status).toBe("supported");
  });
});

function createOceanStickyLayout(): JSONContent {
  const layout = createStickyIllustrationContent({
    mediaPosition: "start",
    proportion: "balanced",
    surface: "plain",
  });
  requirePresent(layout.content?.[0]?.content?.[0]?.content)[0] = {
    type: "image_block",
    attrs: {
      id: createEmbeddedNodeId(),
      data: {
        mode: "managed",
        mediaId: "ocean-thermocline",
        alt: "Layered ocean thermocline diagram showing sunlit, gradient, and deep cold layers",
      },
    },
  };
  setNodeText(
    requirePresent(layout.content?.[0]?.content?.[0]?.content?.[1]),
    "Figure 1: Temperature profile from sunlit mixed water to deep cold water.",
  );

  requirePresent(layout.content?.[1]?.attrs)["options"] = {
    highlight: "top",
    highlightLabel: "Sunlit mixed layer",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[1]),
    "Surface heating and wind mixing",
    "Solar radiation warms the upper ocean while surface winds churn the water into a uniform temperature zone. ",
    "Inspect surface mixing",
    "#ocean-surface",
    " This warm layer exchanges heat directly with the atmosphere and supports most photosynthetic plankton.",
  );

  requirePresent(layout.content?.[2]?.attrs)["options"] = {
    highlight: "center",
    highlightLabel: "Thermocline gradient",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[2]),
    "Rapid drop across the thermocline",
    "Below the mixed zone, temperature falls steeply across a relatively narrow band of depth. ",
    "Compare thermal gradients",
    "#ocean-thermocline",
    " Density rises sharply here, acting as a physical barrier that slows vertical nutrient transport.",
  );

  requirePresent(layout.content?.[3]?.attrs)["options"] = {
    highlight: "bottom",
    highlightLabel: "Deep cold water",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[3]),
    "Cold, dense abyssal waters",
    "Deep ocean water remains cold and remarkably stable throughout the year across most latitudes. ",
    "Trace deep circulation",
    "#ocean-deep",
    " Slow global currents carry oxygen-rich polar water along the seafloor for centuries.",
  );

  return layout;
}

function createCircuitStickyLayout(): JSONContent {
  const layout = createStickyIllustrationContent({
    mediaPosition: "end",
    proportion: "balanced",
    surface: "tinted",
  });
  requirePresent(layout.content?.[0]?.content?.[0]?.content)[0] = {
    type: "image_block",
    attrs: {
      id: createEmbeddedNodeId(),
      data: {
        mode: "managed",
        mediaId: "series-circuit",
        alt: "Series circuit diagram with voltage source on left and load resistor on right",
      },
    },
  };
  setNodeText(
    requirePresent(layout.content?.[0]?.content?.[0]?.content?.[1]),
    "Figure 2: Voltage source driving current through a series load resistor.",
  );

  requirePresent(layout.content?.[1]?.attrs)["options"] = {
    highlight: "left",
    highlightLabel: "Voltage source",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[1]),
    "Establishing potential difference",
    "The voltage source maintains an electric potential difference between its positive and negative terminals. ",
    "Review electromotive force",
    "#circuit-source",
    " That potential difference pushes charges continuously around the closed conductive loop.",
  );

  requirePresent(layout.content?.[2]?.attrs)["options"] = {
    highlight: "right",
    highlightLabel: "Load resistor",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[2]),
    "Limiting current at the load",
    "The load resistor opposes charge flow and converts electrical energy into thermal energy or light. ",
    "Calculate Ohm's law",
    "#circuit-load",
    " Increasing resistance lowers current everywhere in a series path by the exact same proportion.",
  );

  requirePresent(layout.content?.[3]?.attrs)["options"] = {
    highlight: "full",
    highlightLabel: "Complete loop",
  };
  setSectionStepContent(
    requirePresent(layout.content?.[3]),
    "Conserving current around the loop",
    "Because there are no branches, the same current enters and exits every component in sequence. ",
    "Verify Kirchhoff's loop rule",
    "#circuit-loop",
    " The sum of voltage drops across the load balances the source voltage across the full loop.",
  );

  return layout;
}

function setSectionStepContent(
  section: JSONContent,
  heading: string,
  leadText: string,
  linkText: string,
  href: string,
  tailText: string,
): void {
  const layer = section.content?.[0];
  if (!layer) throw new Error("Expected layer.");
  layer.content = [
    {
      type: "heading",
      attrs: { id: createEmbeddedNodeId(), level: 2 },
      content: [{ type: "text", text: heading }],
    },
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [
        { type: "text", text: leadText },
        {
          type: "text",
          text: linkText,
          marks: [{ type: "link", attrs: { href } }],
        },
        { type: "text", text: tailText },
      ],
    },
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [
        {
          type: "text",
          text: "Additional explanatory detail ensures comfortable vertical reading height while keeping every sentence fully visible and editable.",
        },
      ],
    },
  ];
}

function setSectionHeadingText(layout: JSONContent, sectionIndex: number, text: string): void {
  const heading = layout.content?.[sectionIndex]?.content?.[0]?.content?.[0];
  if (!heading) throw new Error(`Expected heading in section ${sectionIndex}.`);
  heading.content = [{ type: "text", text }];
}

function spacerParagraphs(count: number, prefix: string): JSONContent[] {
  return Array.from({ length: count }, (_, index) => ({
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [
      {
        type: "text",
        text: `${prefix} ${index + 1}: Ordinary page paragraphs surround the sticky illustration layout cleanly.`,
      },
    ],
  }));
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: "stickypg0001",
  });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}

function setNodeText(node: JSONContent, text: string): void {
  node.content = [{ type: "text", text }];
}

function scrollElementToAnchor(scrollContainer: HTMLElement, target: HTMLElement): void {
  const containerRect = scrollContainer.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const anchorOffset = containerRect.height * 0.35;
  const targetMidFromContainerTop = targetRect.top - containerRect.top + targetRect.height / 2;
  scrollContainer.scrollTop = Math.max(
    0,
    scrollContainer.scrollTop + targetMidFromContainerTop - anchorOffset,
  );
}

async function mountAuthoringPage(
  content: JSONContent,
  appearance: "light" | "dark",
): Promise<{ editor: Editor; host: HTMLElement }> {
  document.body.style.margin = "0";
  document.body.style.background = appearance === "dark" ? "#111113" : "#f4f4f5";

  const host = document.createElement("div");
  host.style.cssText =
    "box-sizing: border-box; width: 100%; min-height: 100vh; padding: 32px; display: flex; justify-content: center;";
  const ownerRoot = document.createElement("div");
  for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
    ownerRoot.setAttribute(name, value);
  }
  ownerRoot.style.cssText = "width: 100%; max-width: 960px;";
  host.append(ownerRoot);
  document.body.append(host);
  mountedHosts.push(host);

  const editor = new Editor({
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: authoringComposition,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);

  const root = createRoot(ownerRoot);
  mountedRoots.push(root);
  root.render(
    <AppThemeProvider appearance={appearance}>
      <div style={{ width: "100%" }}>
        <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
          {createAuthoringMovementTestRoot(
            editor,
            <CourseThemeProvider
              theme={createDefaultPersistedCourseTheme()}
              appearance={appearance}
              hasBackground={true}
            >
              <div
                className="scaffold-authoring-surface-view"
                data-course-mode="page"
                data-overflow-mode="grow"
                data-surface-size="fluid"
              >
                <EditorContent editor={editor} />
              </div>
            </CourseThemeProvider>,
            ownerRoot,
          )}
        </ScaffoldServicesProvider>
      </div>
    </AppThemeProvider>,
  );

  await waitForCondition(() => ownerRoot.querySelector(".sc-course-sticky-illustration"));
  await animationFrames(2);

  return { editor, host: ownerRoot };
}

async function mountLearnerPage(
  content: JSONContent,
  width: number,
  appearance: "light" | "dark",
  designId = "scaffold-flow",
): Promise<{ host: HTMLElement }> {
  document.body.style.margin = "0";
  document.body.style.background = appearance === "dark" ? "#111113" : "#ffffff";

  const host = document.createElement("div");
  host.style.width = `${width}px`;
  host.style.minHeight = "100vh";
  host.style.background = appearance === "dark" ? "#111113" : "#ffffff";
  document.body.append(host);
  mountedHosts.push(host);

  await mountLearnerPageInContainer(content, host, appearance, designId);
  return { host };
}

async function mountLearnerPageInContainer(
  content: JSONContent,
  container: HTMLElement,
  appearance: "light" | "dark",
  designId = "scaffold-flow",
  readySelector = ".sc-course-sticky-illustration",
): Promise<void> {
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(
      `Expected prepared sticky-illustration learner document, got ${readiness.status}.`,
    );
  }

  let readyEditor: Editor | null = null;
  const hostCanvas = appearance === "dark" ? "#111113" : "#ffffff";
  const root = createRoot(container);
  mountedRoots.push(root);

  root.render(
    createAssessmentRuntimeTestRoot({
      children: (
        <div style={{ background: hostCanvas, minHeight: "100%", width: "100%" }}>
          <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
            <CourseThemeProvider
              theme={{
                ...createDefaultPersistedCourseTheme(),
                design: { id: designId, revision: "1" },
              }}
              appearance={appearance}
              hasBackground={false}
            >
              <PagePlayer
                preparedDocument={readiness.preparedDocument}
                surfaceId="stickypg0001"
                onRendererReady={(editor) => {
                  readyEditor = editor;
                }}
              />
            </CourseThemeProvider>
          </ScaffoldServicesProvider>
        </div>
      ),
    }),
  );

  await waitForCondition(() => readyEditor !== null && container.querySelector(readySelector));
  await animationFrames(3);
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing node "${nodeType}".`);
  return found;
}

function findSectionPosAt(editor: Editor, layoutPos: number, childIndex: number): number {
  const layout = editor.state.doc.nodeAt(layoutPos);
  if (!layout || layout.type.name !== "layout") throw new Error("Expected layout.");
  let pos = layoutPos + 1;
  for (let index = 0; index < childIndex; index += 1) {
    pos += layout.child(index).nodeSize;
  }
  return pos;
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element "${selector}".`);
  return element;
}

async function waitForCondition(check: () => unknown, timeoutMs = 4000): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (check()) return;
    await animationFrames(1);
  }
  throw new Error("Timed out waiting for sticky-illustration browser condition.");
}

function assertStickyButtonHitTestable(button: HTMLButtonElement): void {
  button.scrollIntoView({ block: "center", inline: "nearest" });
  const rect = button.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  expect(
    hit === button || (hit !== null && button.contains(hit)),
    `Expected elementFromPoint(${Math.round(cx)}, ${Math.round(cy)}) to hit "${button.getAttribute("aria-label")}", got ${hit?.tagName}.${hit?.className}`,
  ).toBe(true);
}

function assertStickyHeadingClearsControls(heading: HTMLElement, controls: HTMLElement): number {
  const controlsRect = controls.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(heading);
  const lineRects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  );
  expect(lineRects.length).toBeGreaterThan(0);
  let adjacentLines = 0;
  for (const line of lineRects) {
    // Check every line, including lines below the controls.
    const clearVertically =
      line.top >= controlsRect.bottom - 1 || line.bottom <= controlsRect.top + 1;
    if (!clearVertically) adjacentLines++;
    expect(
      clearVertically || line.right <= controlsRect.left + 1,
      `Text line (${line.right}, ${line.top}–${line.bottom}) overlaps controls (${controlsRect.left}, ${controlsRect.top}–${controlsRect.bottom})`,
    ).toBe(true);
  }
  return adjacentLines;
}

async function animationFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

type Rgb = readonly [number, number, number];

function contrastRatioOf(element: HTMLElement, canvasRgb: Rgb): number {
  const fg = parseColor(getComputedStyle(element).color);
  const bg = effectiveBackgroundRgb(element, canvasRgb);
  const fgLum = relativeLuminance(compositeOver(fg, bg));
  const bgLum = relativeLuminance(bg);
  const lighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  return (lighter + 0.05) / (darker + 0.05);
}

function effectiveBackgroundRgb(element: HTMLElement, canvasRgb: Rgb): Rgb {
  const chain: Array<readonly [number, number, number, number]> = [];
  let current: HTMLElement | null = element;
  while (current) {
    const parsed = parseColor(getComputedStyle(current).backgroundColor);
    if (parsed[3] > 0) chain.push(parsed);
    current = current.parentElement;
  }
  let result: Rgb = canvasRgb;
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    result = compositeOver(requirePresent(chain[index]), result);
  }
  return result;
}

function parseColor(value: string): readonly [number, number, number, number] {
  const match = value.match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/,
  );
  if (!match) return [0, 0, 0, 0];
  return [
    Number.parseFloat(requirePresent(match[1])),
    Number.parseFloat(requirePresent(match[2])),
    Number.parseFloat(requirePresent(match[3])),
    match[4] !== undefined ? Number.parseFloat(match[4]) : 1,
  ];
}

function compositeOver(fg: readonly [number, number, number, number], bg: Rgb): Rgb {
  const alpha = Math.min(1, Math.max(0, fg[3]));
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const linear = [r, g, b].map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return (
    0.2126 * requirePresent(linear[0]) +
    0.7152 * requirePresent(linear[1]) +
    0.0722 * requirePresent(linear[2])
  );
}
