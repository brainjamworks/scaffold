import type { EmbeddedNodeId, PresentationConfigurationV1 } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import {
  CHECKLIST_ITEM_NODE,
  CHECKLIST_NODE,
  checklistItemContent,
  emptyChecklistData,
} from "@/editor/blocks/structured-content/checklist/content";
import {
  BOUNDED_SCROLL_END_ATTR,
  BOUNDED_SCROLL_OVERFLOW_ATTR,
} from "@/editor/bounded-containers/view/bounded-scroll";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import {
  compilePresentation,
  createPresentationPlaybackPosition,
  sceneAt,
  type CompiledSurfacePresentationTimeline,
} from "@/presentation/model";
import {
  getPresentationLayerRuntimeForEditor,
  getRuntimeSemanticDocumentSourceForEditor,
} from "@/runtime/foundation/runtime-semantic-document";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { createAnimeVisualAnimationDriver } from "@/runtime/presentation/visual/anime-visual-animation-driver";
import { createPresentationVisualStateRenderer } from "@/runtime/presentation/visual/presentation-visual-state-renderer";
import { createVisualTargetResolver } from "@/runtime/presentation/visual/visual-target-resolver";
import {
  checkRuntimeDocumentReadiness,
  CourseDocumentRuntimeRenderer,
} from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import { SlideshowPlayer } from "./SlideshowPlayer";
import type { SlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";
import { requirePresent, requirePresentationSeek } from "./slideshow-test-fixtures";

const compositionProbe = vi.hoisted(() => ({
  current: null as SlideshowSurfaceRuntimeComposition | null,
  lastGetPresentationFocusFallback: undefined as (() => HTMLElement | null) | undefined,
  lastSurfaceRoot: undefined as HTMLElement | undefined,
  fallbackCallCount: 0,
}));

vi.mock("./slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./slideshow-surface-runtime-composition")>();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition(
      input: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>[0],
    ) {
      compositionProbe.lastGetPresentationFocusFallback = input.getPresentationFocusFallback;
      compositionProbe.lastSurfaceRoot = input.surfaceRoot;
      const wrappedInput = input.getPresentationFocusFallback
        ? {
            ...input,
            getPresentationFocusFallback: () => {
              compositionProbe.fallbackCallCount += 1;
              return requirePresent(input.getPresentationFocusFallback)();
            },
          }
        : input;
      const composition = actual.createSlideshowSurfaceRuntimeComposition(wrappedInput);
      compositionProbe.current = composition;
      return composition;
    },
  };
});

const runtimeComposition = createCoreScaffoldRuntimeComposition();

const TALL_INLINE_SVG =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="220" viewBox="0 0 480 220">' +
      '<rect width="480" height="220" fill="#0f766e"/>' +
      '<text x="240" y="116" text-anchor="middle" fill="#ffffff" font-size="24">Loaded Media</text>' +
      "</svg>",
  );

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  compositionProbe.current = null;
  compositionProbe.lastGetPresentationFocusFallback = undefined;
  compositionProbe.lastSurfaceRoot = undefined;
  compositionProbe.fallbackCallCount = 0;
});

describe("Slideshow Layer reading and focus", () => {
  it("preserves Region reading position, hints/masks, reverse seek and restart", async () => {
    const fixture = createRegionReadingFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.layerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const regionHint = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll-hint]',
    );
    const layerA = requiredLayer(fixture.layerAId);
    const layerB = requiredLayer(fixture.layerBId);
    const revealCallout = requiredTarget(fixture.aRevealId);
    const exitCallout = requiredTarget(fixture.aExitId);

    // Existing Region scroll element owns scrolling; Layers create no extra scrollboxes.
    expectExclusiveLayer(layerA, layerB);
    expect(getComputedStyle(regionScroll).overflowY).toBe("auto");
    expect(getComputedStyle(layerA).overflowY).not.toBe("auto");
    expect(getComputedStyle(layerB).overflowY).not.toBe("auto");
    expect(regionScroll.scrollHeight).toBeGreaterThan(regionScroll.clientHeight + 120);
    expect(regionScroll.scrollTop).toBe(0);

    // Initial scroll hint and fade mask reflect overflow not at end.
    await waitForCondition(() => regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR));
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(getComputedStyle(regionHint).visibility).toBe("visible");
    expect(getComputedStyle(regionScroll).maskImage).toContain("linear-gradient");

    // Play to first manual Wait at t=400ms (before reveal/exit and before A->B cut).
    const started = await controls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 400;
    });

    // Wait allows real scrolling and permitted learner interaction.
    const canvas = requiredElement<HTMLElement>(
      requirePresent(host),
      ".sc-slideshow-player__canvas",
    );
    expect(canvas).toHaveAttribute("data-content-interaction", "enabled");
    expect(canvas).not.toHaveAttribute("inert");

    const checkbox = () => requiredElement<HTMLElement>(layerA, '[role="checkbox"]');
    expect(checkbox()).toHaveAttribute("aria-checked", "false");
    await userEvent.click(checkbox());
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    await scrollToAndSettle(regionScroll, 180);
    const savedLayerATop = regionScroll.scrollTop;
    expect(savedLayerATop).toBeGreaterThanOrEqual(170);

    // Release Continue -> runs ticks, simultaneous reveal (500..700ms) and exit (600..800ms),
    // pause & resume mid-flight, then holds at t=1_000ms before-actions cut.
    const releasedFirst = await controls.advance();
    if (releasedFirst.isErr()) {
      throw new Error(`Expected first Continue to succeed: ${releasedFirst.error.reason}`);
    }
    await waitFrames(4);
    controls.pause();
    await nextFrame();
    expect(regionScroll.scrollTop).toBeCloseTo(savedLayerATop, 0);
    const resumed = await controls.play();
    if (resumed.isErr()) throw new Error(`Expected resume to succeed: ${resumed.error.reason}`);
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
    });

    // Ticks, simultaneous reveal/exit, pause, resume and Continue must NEVER reset reading position.
    expect(revealCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(exitCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(regionScroll.scrollTop).toBeCloseTo(savedLayerATop, 0);

    // Release Continue at 1_000ms -> cuts Region A -> B; holds at 1_400ms on Layer B.
    const releasedSecond = await controls.advance();
    if (releasedSecond.isErr()) {
      throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_400;
    });

    // First entry into Layer B starts at beginning (0), NOT Layer A's scrollTop!
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBe(0);
    expect(regionScroll.scrollHeight).toBeGreaterThan(regionScroll.clientHeight + 120);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(getComputedStyle(regionHint).visibility).toBe("visible");

    // Scroll Layer B all the way to the end -> hint hides and mask clears.
    const maxLayerBTop = regionScroll.scrollHeight - regionScroll.clientHeight;
    await scrollToAndSettle(regionScroll, maxLayerBTop);
    await waitForCondition(() => regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR));
    expect(getComputedStyle(regionHint).visibility).toBe("hidden");
    expect(getComputedStyle(regionScroll).maskImage).toBe("none");

    // Reverse seek back to t=850ms (Layer A): restores Layer A's reading position and re-enables hint/mask!
    await expectAppliedSeek(composition, 850);
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);
    expect(regionScroll.scrollTop).toBeCloseTo(savedLayerATop, 0);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(getComputedStyle(regionHint).visibility).toBe("visible");
    expect(getComputedStyle(regionScroll).maskImage).toContain("linear-gradient");

    // Forward seek back to t=1_400ms (Layer B): restores Layer B's bottom reading position and end-of-scroll state!
    await expectAppliedSeek(composition, 1_400);
    await nextFrame();
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBeCloseTo(maxLayerBTop, 1);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);
    expect(getComputedStyle(regionHint).visibility).toBe("hidden");

    // Restart clears all reading memory (both Layer A and Layer B start at 0) while preserving Checklist answer!
    const restarted = await controls.restart();
    if (restarted.isErr())
      throw new Error(`Expected Restart to succeed: ${restarted.error.reason}`);
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);
    expect(regionScroll.scrollTop).toBe(0);
    expect(checkbox()).toHaveAttribute("aria-checked", "true");
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);

    // Seeking to Layer B in the restarted run starts Layer B at 0 (prior run's bottom position was cleared).
    await expectAppliedSeek(composition, 1_400);
    await nextFrame();
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBe(0);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(getComputedStyle(regionHint).visibility).toBe("visible");

    console.info(
      "REGION_READING_MEASUREMENTS",
      JSON.stringify({
        savedLayerATop: Math.round(savedLayerATop),
        maxLayerBTop: Math.round(maxLayerBTop),
        regionClientHeight: regionScroll.clientHeight,
        regionScrollHeight: regionScroll.scrollHeight,
      }),
    );
  });

  it("preserves Grid Cell, Tabs, Accordion resize/clamp and media anchor reading positions", async () => {
    // Part A: Nested Region -> Grid -> Cells effective ancestry & sibling isolation.
    const nestedFixture = createNestedGridReadingFixture();
    await mountSlideshow(
      nestedFixture.content,
      nestedFixture.surfaceId,
      nestedFixture.configuration,
      nestedFixture.regionLayerFlowId,
    );
    const nestedComp = requiredPresentationComposition();

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const regionHint = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll-hint]',
    );
    const leftCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${nestedFixture.leftCellId}"]`,
    );
    const rightCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${nestedFixture.rightCellId}"]`,
    );
    const leftScroll = requiredElement<HTMLElement>(leftCell, "[data-bounded-scroll]");
    const rightScroll = requiredElement<HTMLElement>(rightCell, "[data-bounded-scroll]");

    // At t=0: Region Layer 1 (Flow) is active; scroll to 160 and test media load anchor preservation.
    await scrollToAndSettle(regionScroll, 160);
    expect(regionScroll.scrollTop).toBeCloseTo(160, 0);

    // Load an image ABOVE the visible reading anchor inside the active flow Layer ->
    // browser scroll anchoring + non-resetting Layer runtime keep the anchor paragraph pinned
    // in place without resetting scrollTop to 0!
    const layerFlow = requiredLayer(nestedFixture.regionLayerFlowId);
    const anchorParagraph = Array.from(layerFlow.querySelectorAll<HTMLElement>("p")).find((p) =>
      p.textContent?.includes("Region Flow paragraph 6"),
    );
    if (!anchorParagraph) throw new Error("Expected anchor paragraph in Region Flow Layer.");
    const anchorOffsetBeforeMedia =
      anchorParagraph.getBoundingClientRect().top - regionScroll.getBoundingClientRect().top;
    const loadedImage = document.createElement("img");
    loadedImage.alt = "Loaded test media";
    loadedImage.style.cssText = "display:block;width:480px;height:0px;";
    const imageLoaded = new Promise<void>((resolve) => {
      loadedImage.addEventListener("load", () => resolve(), { once: true });
    });
    const flowContent = requirePresent(layerFlow.querySelector(".sc-layer__content"));
    flowContent.prepend(loadedImage);
    loadedImage.src = TALL_INLINE_SVG;
    await imageLoaded;
    loadedImage.style.height = "120px";
    await nextFrame();
    await nextFrame();
    expect(regionScroll.scrollTop).toBeGreaterThanOrEqual(155);
    expect(
      anchorParagraph.getBoundingClientRect().top - regionScroll.getBoundingClientRect().top,
    ).toBeCloseTo(anchorOffsetBeforeMedia, 1);
    const savedRegionFlowTop = regionScroll.scrollTop;

    // Cut Region Flow -> Grid (Fill) at t=400ms: Region switches to overflow:hidden (hint suppressed),
    // and Left/Right Cells enter effectively for the first time at 0.
    await expectAppliedSeek(nestedComp, 400);
    await nextFrame();
    expect(getComputedStyle(regionScroll).overflowY).toBe("hidden");
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(false);
    expect(getComputedStyle(regionHint).visibility).toBe("hidden");
    expect(leftScroll.scrollTop).toBe(0);
    expect(rightScroll.scrollTop).toBe(0);

    // Scroll both Cells independently.
    await scrollToAndSettle(leftScroll, 150);
    await scrollToAndSettle(rightScroll, 210);
    expect(leftScroll.scrollTop).toBeCloseTo(150, 0);
    expect(rightScroll.scrollTop).toBeCloseTo(210, 0);

    // At t=800ms: ONLY Left Cell cuts LA -> LB; Right Cell stays on RC!
    await expectAppliedSeek(nestedComp, 800);
    await nextFrame();
    expect(leftScroll.scrollTop).toBe(0);
    expect(rightScroll.scrollTop).toBeCloseTo(210, 0);

    // Scroll Left Cell LB to 110.
    await scrollToAndSettle(leftScroll, 110);
    expect(leftScroll.scrollTop).toBeCloseTo(110, 0);

    // At t=1_200ms: Parent Region cuts Grid -> Flow while Right Cell simultaneously cuts RC -> RD under hidden parent!
    await expectAppliedSeek(nestedComp, 1_200);
    await nextFrame();
    expect(getComputedStyle(regionScroll).overflowY).toBe("auto");
    expect(regionScroll.scrollTop).toBeCloseTo(savedRegionFlowTop, 0);
    expect(regionScroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(getComputedStyle(regionHint).visibility).toBe("visible");

    // Reverse seek to t=900ms (Region Grid, Left LB, Right RC): restores BOTH nested Cell positions!
    await expectAppliedSeek(nestedComp, 900);
    await nextFrame();
    expect(leftScroll.scrollTop).toBeCloseTo(110, 0);
    expect(rightScroll.scrollTop).toBeCloseTo(210, 0);

    // Reverse seek to t=500ms (Region Grid, Left LA, Right RC): restores Left LA (150) while Right RC stays 210!
    await expectAppliedSeek(nestedComp, 500);
    await nextFrame();
    expect(leftScroll.scrollTop).toBeCloseTo(150, 0);
    expect(rightScroll.scrollTop).toBeCloseTo(210, 0);

    // Forward seek to t=1_500ms (Region Grid, Left LB, Right RD for the FIRST effective entry!):
    // Left LB restores 110, while Right RD begins at 0 (never previously effectively entered)!
    await expectAppliedSeek(nestedComp, 1_500);
    await nextFrame();
    expect(leftScroll.scrollTop).toBeCloseTo(110, 0);
    expect(rightScroll.scrollTop).toBe(0);

    // Unmount Part A cleanly before mounting Part B.
    unmountMountedHost();

    // Part B: Tabs feature changes + Accordion multi-open resize clamping & live hints/masks.
    const tabsFixture = createTabsReadingFixture();
    await mountSlideshow(
      tabsFixture.content,
      tabsFixture.surfaceId,
      tabsFixture.configuration,
      tabsFixture.section1LayerAId,
    );
    const tabsComp = requiredPresentationComposition();
    const tabsControls = tabsComp.presentationControls;

    // Play to 600ms manual hold (Tab 1 active, Layer 1A active, interactive!).
    const startedTabs = await tabsControls.play();
    if (startedTabs.isErr()) {
      throw new Error(`Expected Tabs playback to start: ${startedTabs.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = tabsControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 600;
    });

    const tab1Scroll = () =>
      requiredElement<HTMLElement>(
        requirePresent(host),
        `[data-node="section"][data-id="${tabsFixture.section1Id}"] [data-bounded-scroll]`,
      );
    const tab2Scroll = () =>
      requiredElement<HTMLElement>(
        requirePresent(host),
        `[data-node="section"][data-id="${tabsFixture.section2Id}"] [data-bounded-scroll]`,
      );

    await scrollToAndSettle(tab1Scroll(), 145);
    expect(tab1Scroll().scrollTop).toBeCloseTo(145, 0);

    // Switch Tab 1 -> Tab 2 via real Tab trigger (feature change, no Layer cut).
    await userEvent.click(requiredTab("Practice"));
    await waitForCondition(() => requiredTab("Practice").getAttribute("aria-selected") === "true");
    await nextFrame();
    expect(tab2Scroll().scrollTop).toBe(0);
    await scrollToAndSettle(tab2Scroll(), 125);
    expect(tab2Scroll().scrollTop).toBeCloseTo(125, 0);

    // Switch back Tab 2 -> Tab 1: Tab 1 restores 145!
    await userEvent.click(requiredTab("Overview"));
    await waitForCondition(() => requiredTab("Overview").getAttribute("aria-selected") === "true");
    await waitForCondition(() => Math.abs(tab1Scroll().scrollTop - 145) <= 2);

    // Switch to Tab 2 again, then advance past Section 1's 1_000ms Layer cut (1A -> 1B while Tab 1 is hidden!)
    // to the 1_200ms manual hold.
    await userEvent.click(requiredTab("Practice"));
    await waitForCondition(() => requiredTab("Practice").getAttribute("aria-selected") === "true");
    await waitForCondition(() => Math.abs(tab2Scroll().scrollTop - 125) <= 2);

    const advancedTabs = await tabsControls.advance();
    if (advancedTabs.isErr()) {
      throw new Error(`Expected Tabs Continue to succeed: ${advancedTabs.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = tabsControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_200;
    });
    // Tab 2 stayed on 2C at 125 untouched while hidden Tab 1 cut 1A -> 1B!
    expect(tab2Scroll().scrollTop).toBeCloseTo(125, 0);

    // Now click Tab 1: Layer 1B is entering effectively for the FIRST time -> starts at 0!
    await userEvent.click(requiredTab("Overview"));
    await waitForCondition(() => requiredTab("Overview").getAttribute("aria-selected") === "true");
    await nextFrame();
    expectExclusiveLayer(
      requiredLayer(tabsFixture.section1LayerBId),
      requiredLayer(tabsFixture.section1LayerAId),
    );
    expect(tab1Scroll().scrollTop).toBe(0);

    // Reverse seek back to t=600ms (Tab 1 Layer 1A): restores Tab 1 Layer 1A's saved 145!
    await expectAppliedSeek(tabsComp, 600);
    await waitForCondition(() => requiredTab("Overview").getAttribute("aria-selected") === "true");
    await waitForCondition(() => Math.abs(tab1Scroll().scrollTop - 145) <= 2);

    // Unmount Tabs before mounting Accordion resize/clamping check.
    unmountMountedHost();

    // Part C: Bounded Accordion multi-open resize, clamping on revisit, and scroll hints/masks.
    const accFixture = createAccordionResizeFixture();
    await mountSlideshow(
      accFixture.content,
      accFixture.surfaceId,
      accFixture.configuration,
      accFixture.section1LayerAId,
    );
    const accComp = requiredPresentationComposition();
    const accControls = accComp.presentationControls;

    const startedAcc = await accControls.play();
    if (startedAcc.isErr()) {
      throw new Error(`Expected Accordion playback to start: ${startedAcc.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = accControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 400;
    });

    const panel1Scroll = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="section"][data-id="${accFixture.section1Id}"] [data-bounded-scroll]`,
    );
    const panel1Hint = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="section"][data-id="${accFixture.section1Id}"] [data-bounded-scroll-hint]`,
    );
    const trigger2 = requiredAccordionTrigger("Panel Two");
    const trigger3 = requiredAccordionTrigger("Panel Three");

    const singleOpenClientHeight = panel1Scroll.clientHeight;
    const singleOpenMaxTop = panel1Scroll.scrollHeight - singleOpenClientHeight;
    expect(singleOpenMaxTop).toBeGreaterThan(80);

    // Open Panel Two & Panel Three -> shrinks Panel One's real clientHeight (real layout resize!),
    // which increases Panel One's maxScrollTop significantly.
    await userEvent.click(trigger2);
    await userEvent.click(trigger3);
    await waitForCondition(
      () =>
        trigger2.getAttribute("aria-expanded") === "true" &&
        trigger3.getAttribute("aria-expanded") === "true",
    );
    await nextFrame();
    await nextFrame();

    const multiOpenClientHeight = panel1Scroll.clientHeight;
    const multiOpenMaxTop = panel1Scroll.scrollHeight - multiOpenClientHeight;
    expect(multiOpenClientHeight).toBeLessThan(singleOpenClientHeight - 80);
    expect(multiOpenMaxTop).toBeGreaterThan(singleOpenMaxTop + 80);

    // Scroll Panel One Layer 1A to its deeper multi-open bottom (exceeds singleOpenMaxTop!).
    await scrollToAndSettle(panel1Scroll, multiOpenMaxTop);
    await waitForCondition(() => panel1Scroll.hasAttribute(BOUNDED_SCROLL_END_ATTR));
    const deeperSavedTop = panel1Scroll.scrollTop;
    expect(deeperSavedTop).toBeGreaterThan(singleOpenMaxTop + 50);
    expect(getComputedStyle(panel1Hint).visibility).toBe("hidden");

    // Cut Section 1 1A -> 1B and enter the 900ms manual Wait (interactive canvas!)
    // so learner can toggle sibling Accordion panels while on 1B.
    const advancedAcc = await accControls.advance();
    if (advancedAcc.isErr()) {
      throw new Error(`Expected Accordion Continue to succeed: ${advancedAcc.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = accControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 900;
    });
    await nextFrame();
    expectExclusiveLayer(
      requiredLayer(accFixture.section1LayerBId),
      requiredLayer(accFixture.section1LayerAId),
    );
    expect(panel1Scroll.scrollTop).toBe(0);
    expect(panel1Scroll.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(panel1Scroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(getComputedStyle(panel1Hint).visibility).toBe("visible");

    // Collapse Panel Two & Panel Three so Panel One regains full height (real resize!).
    // Closing them while on 1B verifies resize updates 1B's scroll affordances AND sets up clamping for 1A!
    await userEvent.click(trigger2);
    await userEvent.click(trigger3);
    await waitForCondition(
      () =>
        trigger2.getAttribute("aria-expanded") === "false" &&
        trigger3.getAttribute("aria-expanded") === "false",
    );
    await nextFrame();
    await nextFrame();
    expect(panel1Scroll.clientHeight).toBeCloseTo(singleOpenClientHeight, 1);

    // Reverse seek back to t=400ms (1A), then enter the 400ms manual hold:
    // saved deeperSavedTop > singleOpenMaxTop -> restores CLAMPED to singleOpenMaxTop,
    // and updates scroll hints/masks cleanly to end-of-scroll!
    await expectAppliedSeek(accComp, 400);
    await nextFrame();
    expectExclusiveLayer(
      requiredLayer(accFixture.section1LayerAId),
      requiredLayer(accFixture.section1LayerBId),
    );
    expect(panel1Scroll.scrollTop).toBeCloseTo(singleOpenMaxTop, 1);
    expect(panel1Scroll.scrollTop).toBeLessThan(deeperSavedTop - 40);
    expect(panel1Scroll.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);
    expect(getComputedStyle(panel1Hint).visibility).toBe("hidden");

    // Re-enter the 400ms interactive hold and re-open Panel Two & Three -> ResizeObserver immediately
    // updates scroll hints/masks so hint reappears (no longer at end) while keeping reading anchor intact!
    const reopenedHold = await accControls.play();
    if (reopenedHold.isErr()) {
      throw new Error(`Expected Accordion play into 400ms hold: ${reopenedHold.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = accControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 400;
    });
    await userEvent.click(trigger2);
    await userEvent.click(trigger3);
    await waitForCondition(() => !panel1Scroll.hasAttribute(BOUNDED_SCROLL_END_ATTR));
    expect(panel1Scroll.scrollTop).toBeCloseTo(singleOpenMaxTop, 1);
    expect(getComputedStyle(panel1Hint).visibility).toBe("visible");
    expect(getComputedStyle(panel1Scroll).maskImage).toContain("linear-gradient");

    console.info(
      "ACCORDION_RESIZE_CLAMP_MEASUREMENTS",
      JSON.stringify({
        singleOpenClientHeight,
        multiOpenClientHeight,
        singleOpenMaxTop: Math.round(singleOpenMaxTop),
        deeperSavedTop: Math.round(deeperSavedTop),
      }),
    );
  });

  it("hands focus to stable owner/presentation only when outgoing content owned focus", async () => {
    // Part A: Live non-inert runtime Surface — proves exact stable owner handoffs
    // (Cell -> [data-node="cell"], Tabs -> .sc-course-tabs__panel, nested parent cut -> [data-node="region"]),
    // unrelated sibling Cell & Tab trigger focus + scroll preservation, and zero hidden-control Tab access.
    const fixture = createFocusHandoffFixture();
    const { editor, timeline, surfaceRoot } = await mountDirectRuntimeSurface(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.regionLayerGridId,
    );
    const layerRuntime = getPresentationLayerRuntimeForEditor(editor);
    const renderer = createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(surfaceRoot),
      driver: createAnimeVisualAnimationDriver(),
      layerApplication: layerRuntime.createApplicationPort(surfaceRoot),
    });

    try {
      const applyAt = (timeMs: number) =>
        renderer.apply(
          sceneAt(
            timeline.visualProgram,
            timeline.layerTracks,
            createPresentationPlaybackPosition(timeMs, "after-actions"),
            "normal",
          ),
        );

      applyAt(400);
      await nextFrame();

      const regionEl = requiredElement<HTMLElement>(
        surfaceRoot,
        `[data-node="region"][data-id="${fixture.regionId}"]`,
      );
      const leftCellEl = requiredElement<HTMLElement>(
        surfaceRoot,
        `[data-node="cell"][data-id="${fixture.leftCellId}"]`,
      );
      const rightCellEl = requiredElement<HTMLElement>(
        surfaceRoot,
        `[data-node="cell"][data-id="${fixture.rightCellId}"]`,
      );
      const rightScroll = requiredElement<HTMLElement>(rightCellEl, "[data-bounded-scroll]");
      const leftLayerA = requiredLayer(fixture.leftLayerAId);
      const leftLayerB = requiredLayer(fixture.leftLayerBId);
      const rightLayerC = requiredLayer(fixture.rightLayerCId);
      const regionLayerGrid = requiredLayer(fixture.regionLayerGridId);
      const regionLayerTabs = requiredLayer(fixture.regionLayerTabsId);

      await scrollToAndSettle(rightScroll, 160);
      expect(rightScroll.scrollTop).toBeCloseTo(160, 0);

      // 1. Outgoing Left Cell Layer A owns focus -> hands off directly to stable Left Cell owner
      //    without disturbing sibling Right Cell's scroll (160) or stealing focus into Layer B controls.
      const leftACheckbox = requiredElement<HTMLElement>(leftLayerA, '[role="checkbox"]');
      leftACheckbox.focus();
      expect(document.activeElement).toBe(leftACheckbox);
      applyAt(700);
      await nextFrame();

      expectExclusiveLayer(leftLayerB, leftLayerA);
      expect(leftLayerA).toHaveAttribute("inert");
      expect(leftLayerA).toHaveAttribute("aria-hidden", "true");
      expect(leftLayerA.hidden).toBe(true);
      expect(leftACheckbox.getClientRects()).toHaveLength(0);
      expect(document.activeElement).toBe(leftCellEl);
      expect(rightScroll.scrollTop).toBeCloseTo(160, 0);

      // 2. Unrelated focus on sibling Right Cell control -> preserved untouched when Left Cell cuts LB -> LA!
      const rightCCheckbox = requiredElement<HTMLElement>(rightLayerC, '[role="checkbox"]');
      rightCCheckbox.focus({ preventScroll: true });
      expect(document.activeElement).toBe(rightCCheckbox);
      applyAt(400);
      await nextFrame();

      expectExclusiveLayer(leftLayerA, leftLayerB);
      expect(document.activeElement).toBe(rightCCheckbox);
      expect(rightScroll.scrollTop).toBeCloseTo(160, 0);

      // 3. Parent Region cut while focus is inside nested Left Cell Layer A -> hands off to stable outer Region!
      leftACheckbox.focus();
      expect(document.activeElement).toBe(leftACheckbox);
      applyAt(1_050);
      await nextFrame();

      expectExclusiveLayer(regionLayerTabs, regionLayerGrid);
      expect(regionLayerGrid.contains(document.activeElement)).toBe(false);
      expect(document.activeElement).toBe(regionEl);

      // 4. Outgoing Tabs Section Layer 1A owns focus -> hands off directly to stable .sc-course-tabs__panel!
      const tab1LayerA = requiredLayer(fixture.tab1LayerAId);
      const tab1LayerB = requiredLayer(fixture.tab1LayerBId);
      const tab1Panel = requiredElement<HTMLElement>(
        surfaceRoot,
        `[data-node="section"][data-id="${fixture.tab1Id}"] > .sc-course-tabs__panel`,
      );
      const tab1Trigger = requiredTab("Focus Tab");
      const tab1ACheckbox = requiredElement<HTMLElement>(tab1LayerA, '[role="checkbox"]');
      tab1ACheckbox.focus();
      expect(document.activeElement).toBe(tab1ACheckbox);
      applyAt(1_200);
      await nextFrame();

      expectExclusiveLayer(tab1LayerB, tab1LayerA);
      expect(tab1LayerA.contains(document.activeElement)).toBe(false);
      expect(document.activeElement).toBe(tab1Panel);

      // 5. Unrelated focus on Tab trigger (outside Section Layers) -> preserved untouched when Tab 1 cuts 1B -> 1A!
      tab1Trigger.focus();
      expect(document.activeElement).toBe(tab1Trigger);
      applyAt(1_050);
      await nextFrame();
      expectExclusiveLayer(tab1LayerA, tab1LayerB);
      expect(document.activeElement).toBe(tab1Trigger);

      // 6. Real keyboard Tab navigation cannot reach any control inside hidden Layers!
      const visitedInHiddenLayer: HTMLElement[] = [];
      for (let step = 0; step < 10; step += 1) {
        await userEvent.tab();
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          (tab1LayerB.contains(active) || regionLayerGrid.contains(active))
        ) {
          visitedInHiddenLayer.push(active);
        }
      }
      expect(visitedInHiddenLayer).toHaveLength(0);
    } finally {
      renderer.dispose();
    }

    // Unmount Part A cleanly before mounting Part B inside full SlideshowPlayer.
    unmountMountedHost();

    // Part B: Full SlideshowPlayer — directly proves the injected controlsRef fallback path
    // when owner/root are unavailable (without relying on data-testid lookups or SlideshowPlayer's
    // inert-transition effect), AND proves unrelated player chrome focus is never stolen.
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.regionLayerGridId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const playerControls = requiredElement<HTMLElement>(
      requirePresent(host),
      '.sc-slideshow-player__controls[role="group"][aria-label="Slideshow controls"]',
    );
    const playBtn = requiredElement<HTMLButtonElement>(
      requirePresent(host),
      'button[aria-label="Play presentation"]',
    );
    const mountedSurfaceRoot = compositionProbe.lastSurfaceRoot;
    if (!mountedSurfaceRoot) throw new Error("Expected SlideshowPlayer to pass surfaceRoot.");
    expect(compositionProbe.lastGetPresentationFocusFallback).toBeTypeOf("function");
    expect(compositionProbe.lastGetPresentationFocusFallback?.()).toBe(playerControls);

    // Unrelated focus on player chrome ("Play presentation") stays untouched across Region cut and never invokes fallback!
    compositionProbe.fallbackCallCount = 0;
    playBtn.focus();
    expect(document.activeElement).toBe(playBtn);
    await expectAppliedSeek(composition, 1_100);
    await nextFrame();
    expectExclusiveLayer(
      requiredLayer(fixture.regionLayerTabsId),
      requiredLayer(fixture.regionLayerGridId),
    );
    expect(document.activeElement).toBe(playBtn);
    expect(compositionProbe.fallbackCallCount).toBe(0);

    // Enter 1_100ms before-actions manual hold (canvas interactive), focus control in outgoing Tab 1 Layer 1A,
    // mark surfaceRoot inert synchronously right before controls.advance() so owner AND surfaceRoot are unavailable
    // at the exact instant presentation-layer-runtime projects 1A -> 1B -> directly exercises injected controlsRef fallback!
    const startedTabsHold = await controls.play();
    if (startedTabsHold.isErr()) {
      throw new Error(`Expected play to 1_100ms hold: ${startedTabsHold.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_100;
    });
    const tab1LayerA = requiredLayer(fixture.tab1LayerAId);
    const tab1LayerB = requiredLayer(fixture.tab1LayerBId);
    const tab1ACheckbox = requiredElement<HTMLElement>(tab1LayerA, '[role="checkbox"]');
    tab1ACheckbox.focus();
    expect(document.activeElement).toBe(tab1ACheckbox);

    compositionProbe.fallbackCallCount = 0;
    mountedSurfaceRoot.setAttribute("inert", "");
    try {
      const releasedTabs = await controls.advance();
      if (releasedTabs.isErr()) {
        throw new Error(`Expected Continue at 1_100ms: ${releasedTabs.error.reason}`);
      }
      // Injected controlsRef fallback ran synchronously during presentation-layer-runtime's Layer cut!
      expect(compositionProbe.fallbackCallCount).toBeGreaterThanOrEqual(1);
      expect(document.activeElement).toBe(playerControls);
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_400;
      });
      expectExclusiveLayer(tab1LayerB, tab1LayerA);
      expect(tab1LayerA.contains(document.activeElement)).toBe(false);
      expect(document.activeElement).toBe(playerControls);
    } finally {
      mountedSurfaceRoot.removeAttribute("inert");
    }
  });

  it("preserves Paginated Section reading positions and hands off Paginated Section focus cleanly in Chromium", async () => {
    const paginatedFixture = createPaginatedReadingAndFocusFixture();

    // Part A: Full SlideshowPlayer — real Paginated Section reading position memory across page switches,
    // hidden-page Layer cuts, first effective entry, scroll hints/masks, and reverse seek.
    await mountSlideshow(
      paginatedFixture.content,
      paginatedFixture.surfaceId,
      paginatedFixture.configuration,
      paginatedFixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;

    const started = await controls.play();
    if (started.isErr()) {
      throw new Error(`Expected Paginated playback to start: ${started.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 600;
    });

    const page1Scroll = () =>
      requiredElement<HTMLElement>(
        requirePresent(host),
        `[data-node="section"][data-id="${paginatedFixture.section1Id}"] [data-bounded-scroll]`,
      );
    const page2Scroll = () =>
      requiredElement<HTMLElement>(
        requirePresent(host),
        `[data-node="section"][data-id="${paginatedFixture.section2Id}"] [data-bounded-scroll]`,
      );

    await waitForCondition(() => page1Scroll().hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR));
    await scrollToAndSettle(page1Scroll(), 145);
    expect(page1Scroll().scrollTop).toBeCloseTo(145, 0);

    // Navigate Page 1 -> Page 2 via the real Paginated "Next page" button.
    await userEvent.click(requiredPaginatedStepButton("Next page"));
    await waitForCondition(
      () => requiredPaginatedPageButton("Page Two").getAttribute("aria-current") === "page",
    );
    await nextFrame();
    expect(page2Scroll().scrollTop).toBe(0);
    await scrollToAndSettle(page2Scroll(), 125);
    expect(page2Scroll().scrollTop).toBeCloseTo(125, 0);

    // Navigate back Page 2 -> Page 1 via the real Paginated page button -> restores 145!
    await userEvent.click(requiredPaginatedPageButton("Page One"));
    await waitForCondition(
      () => requiredPaginatedPageButton("Page One").getAttribute("aria-current") === "page",
    );
    await waitForCondition(() => Math.abs(page1Scroll().scrollTop - 145) <= 2);

    // Switch back to Page 2, then advance past Page 1's 1_000ms Layer cut (1A -> 1B while Page 1 is hidden!).
    await userEvent.click(requiredPaginatedPageButton("Page Two"));
    await waitForCondition(
      () => requiredPaginatedPageButton("Page Two").getAttribute("aria-current") === "page",
    );
    await waitForCondition(() => Math.abs(page2Scroll().scrollTop - 125) <= 2);

    const advanced = await controls.advance();
    if (advanced.isErr()) {
      throw new Error(`Expected Paginated Continue to succeed: ${advanced.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_200;
    });
    expect(page2Scroll().scrollTop).toBeCloseTo(125, 0);

    // Navigate back to Page 1: Layer 1B enters effectively for the FIRST time -> starts at 0!
    await userEvent.click(requiredPaginatedPageButton("Page One"));
    await waitForCondition(
      () => requiredPaginatedPageButton("Page One").getAttribute("aria-current") === "page",
    );
    await nextFrame();
    expectExclusiveLayer(
      requiredLayer(paginatedFixture.section1LayerBId),
      requiredLayer(paginatedFixture.section1LayerAId),
    );
    expect(page1Scroll().scrollTop).toBe(0);

    // Reverse seek back to t=600ms (Page 1 Layer 1A): restores Page 1 Layer 1A's saved 145!
    await expectAppliedSeek(composition, 600);
    await waitForCondition(
      () => requiredPaginatedPageButton("Page One").getAttribute("aria-current") === "page",
    );
    await waitForCondition(() => Math.abs(page1Scroll().scrollTop - 145) <= 2);

    unmountMountedHost();

    // Part B: Direct live runtime Surface — proves Paginated Section focus handoff to .sc-course-paginated__panel,
    // unrelated Paginated nav button preservation, and zero keyboard Tab reach into inactive Paginated Layers.
    const { editor, timeline, surfaceRoot } = await mountDirectRuntimeSurface(
      paginatedFixture.content,
      paginatedFixture.surfaceId,
      paginatedFixture.configuration,
      paginatedFixture.section1LayerAId,
    );
    const layerRuntime = getPresentationLayerRuntimeForEditor(editor);
    const renderer = createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(surfaceRoot),
      driver: createAnimeVisualAnimationDriver(),
      layerApplication: layerRuntime.createApplicationPort(surfaceRoot),
    });

    try {
      const applyAt = (timeMs: number) =>
        renderer.apply(
          sceneAt(
            timeline.visualProgram,
            timeline.layerTracks,
            createPresentationPlaybackPosition(timeMs, "after-actions"),
            "normal",
          ),
        );

      applyAt(600);
      await nextFrame();

      const page1LayerA = requiredLayer(paginatedFixture.section1LayerAId);
      const page1LayerB = requiredLayer(paginatedFixture.section1LayerBId);
      const page1Panel = requiredElement<HTMLElement>(
        surfaceRoot,
        `[data-node="section"][data-id="${paginatedFixture.section1Id}"] > .sc-course-paginated__panel`,
      );
      const page1ACheckbox = requiredElement<HTMLElement>(page1LayerA, '[role="checkbox"]');
      const nextPageBtn = requiredPaginatedStepButton("Next page");

      // 1. Outgoing Paginated Page 1 Layer 1A owns focus -> hands off directly to .sc-course-paginated__panel!
      page1ACheckbox.focus();
      expect(document.activeElement).toBe(page1ACheckbox);
      applyAt(1_200);
      await nextFrame();

      expectExclusiveLayer(page1LayerB, page1LayerA);
      expect(page1LayerA.contains(document.activeElement)).toBe(false);
      expect(document.activeElement).toBe(page1Panel);

      // 2. Unrelated focus on Paginated nav button -> preserved untouched across Layer cut 1B -> 1A!
      nextPageBtn.focus();
      expect(document.activeElement).toBe(nextPageBtn);
      applyAt(600);
      await nextFrame();
      expectExclusiveLayer(page1LayerA, page1LayerB);
      expect(document.activeElement).toBe(nextPageBtn);

      // 3. Real keyboard Tab navigation cannot reach any control inside hidden Paginated Layer 1B!
      const visitedInHiddenLayer: HTMLElement[] = [];
      for (let step = 0; step < 8; step += 1) {
        await userEvent.tab();
        const active = document.activeElement;
        if (active instanceof HTMLElement && page1LayerB.contains(active)) {
          visitedInHiddenLayer.push(active);
        }
      }
      expect(visitedInHiddenLayer).toHaveLength(0);
    } finally {
      renderer.dispose();
    }
  });

  it("avoids animation/unrelated-scroll hot-path work and preserves reading positions across superseded restart->seek and seek->seek with retained answers in Chromium", async () => {
    const fixture = createRegionReadingFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.layerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const mountedSurfaceRoot = compositionProbe.lastSurfaceRoot;
    if (!mountedSurfaceRoot) throw new Error("Expected SlideshowPlayer to pass surfaceRoot.");

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const layerA = requiredLayer(fixture.layerAId);
    const layerB = requiredLayer(fixture.layerBId);

    // 1. Enter 400ms interactive hold and check Checklist answer so answer retention is proven across superseded & applied restarts.
    const started = await controls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 400;
    });
    const checkbox = () => requiredElement<HTMLElement>(layerA, '[role="checkbox"]');
    await userEvent.click(checkbox());
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // 2. Measured work-count regression during real Chromium opacity/transform/clip-path animation ticks and unrelated scrolls.
    const unrelatedScroll = document.createElement("div");
    unrelatedScroll.setAttribute("data-bounded-scroll", "");
    unrelatedScroll.style.cssText = "height:40px;overflow:auto;";
    const unrelatedContent = document.createElement("div");
    unrelatedContent.style.height = "200px";
    unrelatedScroll.append(unrelatedContent);
    mountedSurfaceRoot.append(unrelatedScroll);
    await nextFrame();
    await nextFrame();

    const revealCallout = requiredTarget(fixture.aRevealId);
    const regionEl = requiredElement<HTMLElement>(
      mountedSurfaceRoot,
      `[data-node="region"][data-id="${fixture.regionId}"]`,
    );

    const originalQuerySelectorAll = mountedSurfaceRoot.querySelectorAll.bind(mountedSurfaceRoot);
    const originalGetComputedStyle = window.getComputedStyle.bind(window);
    let layerScanCount = 0;
    let boundedScrollScanCount = 0;
    let surfaceStyleReadCount = 0;
    const querySpy = vi
      .spyOn(mountedSurfaceRoot, "querySelectorAll")
      .mockImplementation((selector: string) => {
        if (selector.includes('[data-node="layer"]')) layerScanCount += 1;
        if (selector.includes("[data-bounded-scroll]")) boundedScrollScanCount += 1;
        return originalQuerySelectorAll(selector);
      });
    const styleSpy = vi
      .spyOn(window, "getComputedStyle")
      .mockImplementation((element: Element, pseudoElt?: string | null) => {
        if (mountedSurfaceRoot.contains(element)) surfaceStyleReadCount += 1;
        return originalGetComputedStyle(element, pseudoElt);
      });

    try {
      // Simulate paint-only animation frames on BOTH a block target inside Layer A AND Layer A's ancestor Region!
      for (let frame = 0; frame < 10; frame += 1) {
        revealCallout.style.opacity = String((frame + 1) / 10);
        revealCallout.style.transform = `translateY(${10 - frame}px)`;
        revealCallout.style.clipPath = `inset(0% 0% ${10 - frame}% 0%)`;
        regionEl.style.opacity = String(0.9 + frame * 0.01);
        regionEl.style.transform = `scale(${1 + frame * 0.001})`;
        await nextFrame();
      }
      expect(layerScanCount).toBe(0);
      expect(boundedScrollScanCount).toBe(0);
      expect(surfaceStyleReadCount).toBe(0);

      // Scroll the unrelated [data-bounded-scroll] container 10 times -> zero layer scans and zero surface style reads!
      for (let step = 1; step <= 10; step += 1) {
        unrelatedScroll.scrollTop = step * 8;
        unrelatedScroll.dispatchEvent(new Event("scroll"));
      }
      await nextFrame();
      expect(layerScanCount).toBe(0);
      expect(surfaceStyleReadCount).toBe(0);
    } finally {
      querySpy.mockRestore();
      styleSpy.mockRestore();
      revealCallout.style.cssText = "";
      regionEl.style.opacity = "";
      regionEl.style.transform = "";
      unrelatedScroll.remove();
    }

    // 3. Superseded restart -> seek BEFORE a scroll event settles:
    //    update regionScroll.scrollTop synchronously right before restart(), immediately supersede with seek(1_400)!
    regionScroll.scrollTop = 185;
    const expectedLiveTopBeforeRestart = regionScroll.scrollTop;
    expect(expectedLiveTopBeforeRestart).toBeGreaterThanOrEqual(175);
    const supersededRestartPromise = controls.restart();
    const supersedingSeekPromise = composition.seek(1_400);
    const [supersededRestart, supersedingSeek] = await Promise.all([
      supersededRestartPromise,
      supersedingSeekPromise,
    ]);
    await nextFrame();

    expect(supersededRestart.isOk() && supersededRestart.value.kind).toBe("superseded");
    expect(supersedingSeek.isOk() && supersedingSeek.value.kind).toBe("applied");
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBe(0);

    // Revisit Layer A: live reading position before superseded restart is PRESERVED, and Checklist answer is RETAINED!
    await expectAppliedSeek(composition, 850);
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);
    expect(regionScroll.scrollTop).toBeCloseTo(expectedLiveTopBeforeRestart, 1);
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // 4. Superseded seek -> seek BEFORE scroll event settles + token cleanup proof:
    regionScroll.scrollTop = 235;
    const expectedLiveTopBeforeSeek = regionScroll.scrollTop;
    const firstSeekPromise = composition.seek(1_350);
    const secondSeekPromise = composition.seek(1_400);
    const [firstSeek, secondSeek] = await Promise.all([firstSeekPromise, secondSeekPromise]);
    await nextFrame();

    expect(firstSeek.isOk() && firstSeek.value.kind).toBe("superseded");
    expect(secondSeek.isOk() && secondSeek.value.kind).toBe("applied");
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBe(0);

    // Token cleanup proof: subsequent scroll on Layer B IS captured normally!
    await scrollToAndSettle(regionScroll, 120);
    const savedLayerBTop = regionScroll.scrollTop;
    expect(savedLayerBTop).toBeGreaterThanOrEqual(115);

    // Revisit Layer A: restores live 235 captured before superseded seek->seek!
    await expectAppliedSeek(composition, 850);
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);
    expect(regionScroll.scrollTop).toBeCloseTo(expectedLiveTopBeforeSeek, 1);

    // Revisit Layer B: confirms token cleanup allowed Layer B scroll capture!
    await expectAppliedSeek(composition, 1_400);
    await nextFrame();
    expect(regionScroll.scrollTop).toBeCloseTo(savedLayerBTop, 1);

    // 5. Applied restart clears ALL reading memory (both Layer A and Layer B reset to 0) while retaining Checklist answer!
    const appliedRestart = await controls.restart();
    if (appliedRestart.isErr()) {
      throw new Error(`Expected applied Restart to succeed: ${appliedRestart.error.reason}`);
    }
    expect(appliedRestart.value.kind).toBe("applied");
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);
    expect(regionScroll.scrollTop).toBe(0);
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    await expectAppliedSeek(composition, 1_400);
    await nextFrame();
    expectExclusiveLayer(layerB, layerA);
    expect(regionScroll.scrollTop).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function createRegionReadingFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const aRevealId = createEmbeddedNodeId();
  const aExitId = createEmbeddedNodeId();
  const checklistId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Region reading",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        checklist(checklistId, "Confirm reading checkpoint"),
        callout(aRevealId, "Revealed callout", "Appears mid-reading without resetting scroll."),
        callout(aExitId, "Exiting callout", "Exits mid-reading without resetting scroll."),
        ...paragraphs("Layer A reading paragraph", 18),
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent([...paragraphs("Layer B reading paragraph", 20)], {
      createId: () => layerBId,
    }),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_800,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: layerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: layerBId }],
          },
        ],
        actions: [
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 400,
            boundary: "after-actions",
          },
          {
            kind: "animate",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 500,
            targetId: aRevealId,
            visual: {
              kind: "reveal",
              transition: {
                kind: "fade",
                durationMs: 200,
                easing: { kind: "preset", preset: "linear" },
              },
            },
          },
          {
            kind: "animate",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 600,
            targetId: aExitId,
            visual: {
              kind: "hide",
              transition: {
                kind: "fade",
                durationMs: 200,
                easing: { kind: "preset", preset: "linear" },
              },
            },
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_000,
            boundary: "before-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_400,
            boundary: "after-actions",
          },
        ],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    regionId,
    layerAId,
    layerBId,
    aRevealId,
    aExitId,
    checklistId,
    configuration,
  };
}

function createNestedGridReadingFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerFlowId = createEmbeddedNodeId();
  const regionLayerGridId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const leftCellId = createEmbeddedNodeId();
  const rightCellId = createEmbeddedNodeId();
  const leftLayerAId = createEmbeddedNodeId();
  const leftLayerBId = createEmbeddedNodeId();
  const rightLayerCId = createEmbeddedNodeId();
  const rightLayerDId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Nested grid reading",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent([...paragraphs("Region Flow paragraph", 22)], {
      createId: () => regionLayerFlowId,
    }),
    createLayerWithContent(
      [
        {
          type: "grid",
          attrs: { id: gridId, columnWidths: [1, 1] },
          content: [
            {
              type: "cell",
              attrs: { id: leftCellId, verticalPosition: "top" },
              content: [
                createLayerWithContent([...paragraphs("Left Cell A paragraph", 22)], {
                  createId: () => leftLayerAId,
                }),
                createLayerWithContent([...paragraphs("Left Cell B paragraph", 22)], {
                  createId: () => leftLayerBId,
                }),
              ],
            },
            {
              type: "cell",
              attrs: { id: rightCellId, verticalPosition: "top" },
              content: [
                createLayerWithContent([...paragraphs("Right Cell C paragraph", 24)], {
                  createId: () => rightLayerCId,
                }),
                createLayerWithContent([...paragraphs("Right Cell D paragraph", 22)], {
                  createId: () => rightLayerDId,
                }),
              ],
            },
          ],
        },
      ],
      { createId: () => regionLayerGridId },
    ),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_800,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: regionLayerFlowId,
            switches: [
              { id: createEmbeddedDataId(), atMs: 300, layerId: regionLayerGridId },
              { id: createEmbeddedDataId(), atMs: 1_200, layerId: regionLayerFlowId },
              { id: createEmbeddedDataId(), atMs: 1_400, layerId: regionLayerGridId },
            ],
          },
          {
            ownerId: leftCellId,
            initialLayerId: leftLayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 700, layerId: leftLayerBId }],
          },
          {
            ownerId: rightCellId,
            initialLayerId: rightLayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_200, layerId: rightLayerDId }],
          },
        ],
        actions: [],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    regionId,
    regionLayerFlowId,
    regionLayerGridId,
    leftCellId,
    rightCellId,
    leftLayerAId,
    leftLayerBId,
    rightLayerCId,
    rightLayerDId,
    configuration,
  };
}

function createTabsReadingFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const layoutId = createEmbeddedNodeId();
  const section1Id = createEmbeddedNodeId();
  const section2Id = createEmbeddedNodeId();
  const section1LayerAId = createEmbeddedNodeId();
  const section1LayerBId = createEmbeddedNodeId();
  const section2LayerCId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Tabs reading",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        {
          type: "layout",
          attrs: {
            id: layoutId,
            variant: "tabs",
            options: { label: "Reading tabs", variant: "default" },
          },
          content: [
            {
              type: "section",
              attrs: { id: section1Id, role: "tab-panel", options: { label: "Overview" } },
              content: [
                createLayerWithContent([...paragraphs("Tab 1 Layer A paragraph", 22)], {
                  createId: () => section1LayerAId,
                }),
                createLayerWithContent([...paragraphs("Tab 1 Layer B paragraph", 22)], {
                  createId: () => section1LayerBId,
                }),
              ],
            },
            {
              type: "section",
              attrs: { id: section2Id, role: "tab-panel", options: { label: "Practice" } },
              content: [
                createLayerWithContent([...paragraphs("Tab 2 Layer C paragraph", 22)], {
                  createId: () => section2LayerCId,
                }),
              ],
            },
          ],
        },
      ],
      { createId: () => regionLayerId },
    ),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_600,
        layerTracks: [
          { ownerId: regionId, initialLayerId: regionLayerId, switches: [] },
          {
            ownerId: section1Id,
            initialLayerId: section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: section1LayerBId }],
          },
          { ownerId: section2Id, initialLayerId: section2LayerCId, switches: [] },
        ],
        actions: [
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 600,
            boundary: "after-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_200,
            boundary: "after-actions",
          },
        ],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    section1Id,
    section2Id,
    section1LayerAId,
    section1LayerBId,
    section2LayerCId,
    configuration,
  };
}

function createPaginatedReadingAndFocusFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const layoutId = createEmbeddedNodeId();
  const section1Id = createEmbeddedNodeId();
  const section2Id = createEmbeddedNodeId();
  const section1LayerAId = createEmbeddedNodeId();
  const section1LayerBId = createEmbeddedNodeId();
  const section2LayerCId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Paginated reading and focus",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        {
          type: "layout",
          attrs: {
            id: layoutId,
            variant: "paginated",
          },
          content: [
            {
              type: "section",
              attrs: { id: section1Id, role: "page", options: { label: "Page One" } },
              content: [
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Paginated 1A control"),
                    ...paragraphs("Paginated Page 1 Layer A paragraph", 22),
                  ],
                  { createId: () => section1LayerAId },
                ),
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Paginated 1B control"),
                    ...paragraphs("Paginated Page 1 Layer B paragraph", 22),
                  ],
                  { createId: () => section1LayerBId },
                ),
              ],
            },
            {
              type: "section",
              attrs: { id: section2Id, role: "page", options: { label: "Page Two" } },
              content: [
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Paginated 2C control"),
                    ...paragraphs("Paginated Page 2 Layer C paragraph", 22),
                  ],
                  { createId: () => section2LayerCId },
                ),
              ],
            },
          ],
        },
      ],
      { createId: () => regionLayerId },
    ),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_600,
        layerTracks: [
          { ownerId: regionId, initialLayerId: regionLayerId, switches: [] },
          {
            ownerId: section1Id,
            initialLayerId: section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: section1LayerBId }],
          },
          { ownerId: section2Id, initialLayerId: section2LayerCId, switches: [] },
        ],
        actions: [
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 600,
            boundary: "after-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_200,
            boundary: "after-actions",
          },
        ],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    section1Id,
    section2Id,
    section1LayerAId,
    section1LayerBId,
    section2LayerCId,
    configuration,
  };
}

function createAccordionResizeFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const accordionId = createEmbeddedNodeId();
  const section1Id = createEmbeddedNodeId();
  const section2Id = createEmbeddedNodeId();
  const section3Id = createEmbeddedNodeId();
  const section1LayerAId = createEmbeddedNodeId();
  const section1LayerBId = createEmbeddedNodeId();
  const section2LayerId = createEmbeddedNodeId();
  const section3LayerId = createEmbeddedNodeId();

  const accordionNode = accordionLayoutDefinition.createContent({
    options: { allowMultiple: true, sections: 3 },
  });
  accordionNode.attrs = {
    ...accordionNode.attrs,
    id: accordionId,
    options: { allowMultiple: true },
  };
  const sections = requirePresent(accordionNode.content);
  configureAccordionSection(requirePresent(sections[0]), section1Id, "Panel One", true, [
    createLayerWithContent([...paragraphs("Accordion 1A paragraph", 20)], {
      createId: () => section1LayerAId,
    }),
    createLayerWithContent([...paragraphs("Accordion 1B paragraph", 20)], {
      createId: () => section1LayerBId,
    }),
  ]);
  configureAccordionSection(requirePresent(sections[1]), section2Id, "Panel Two", false, [
    createLayerWithContent([...paragraphs("Accordion 2 paragraph", 10)], {
      createId: () => section2LayerId,
    }),
  ]);
  configureAccordionSection(requirePresent(sections[2]), section3Id, "Panel Three", false, [
    createLayerWithContent([...paragraphs("Accordion 3 paragraph", 10)], {
      createId: () => section3LayerId,
    }),
  ]);

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Accordion resize reading",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [createLayerWithContent([accordionNode], { createId: () => regionLayerId })];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_400,
        layerTracks: [
          { ownerId: regionId, initialLayerId: regionLayerId, switches: [] },
          {
            ownerId: section1Id,
            initialLayerId: section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 800, layerId: section1LayerBId }],
          },
          { ownerId: section2Id, initialLayerId: section2LayerId, switches: [] },
          { ownerId: section3Id, initialLayerId: section3LayerId, switches: [] },
        ],
        actions: [
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 400,
            boundary: "after-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 900,
            boundary: "after-actions",
          },
        ],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    section1Id,
    section1LayerAId,
    section1LayerBId,
    configuration,
  };
}

function createFocusHandoffFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerGridId = createEmbeddedNodeId();
  const regionLayerTabsId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const leftCellId = createEmbeddedNodeId();
  const rightCellId = createEmbeddedNodeId();
  const leftLayerAId = createEmbeddedNodeId();
  const leftLayerBId = createEmbeddedNodeId();
  const rightLayerCId = createEmbeddedNodeId();
  const tabsId = createEmbeddedNodeId();
  const tab1Id = createEmbeddedNodeId();
  const tab1LayerAId = createEmbeddedNodeId();
  const tab1LayerBId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Focus handoff",
  });
  const courseDoc = requirePresent(requirePresent(content.content)[0]);
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = requirePresent(
    requirePresent(surface.content).find((node) => node.type === "region"),
  );
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        {
          type: "grid",
          attrs: { id: gridId, columnWidths: [1, 1] },
          content: [
            {
              type: "cell",
              attrs: { id: leftCellId, verticalPosition: "top" },
              content: [
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Left Layer A control"),
                    ...paragraphs("Left A body", 14),
                  ],
                  { createId: () => leftLayerAId },
                ),
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Left Layer B control"),
                    ...paragraphs("Left B body", 14),
                  ],
                  { createId: () => leftLayerBId },
                ),
              ],
            },
            {
              type: "cell",
              attrs: { id: rightCellId, verticalPosition: "top" },
              content: [
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Right Sibling control"),
                    ...paragraphs("Right C body", 22),
                  ],
                  { createId: () => rightLayerCId },
                ),
              ],
            },
          ],
        },
      ],
      { createId: () => regionLayerGridId },
    ),
    createLayerWithContent(
      [
        {
          type: "layout",
          attrs: {
            id: tabsId,
            variant: "tabs",
            options: { label: "Focus tabs", variant: "default" },
          },
          content: [
            {
              type: "section",
              attrs: { id: tab1Id, role: "tab-panel", options: { label: "Focus Tab" } },
              content: [
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Tab 1 Layer A control"),
                    ...paragraphs("Tab 1 A body", 14),
                  ],
                  { createId: () => tab1LayerAId },
                ),
                createLayerWithContent(
                  [
                    checklist(createEmbeddedNodeId(), "Tab 1 Layer B control"),
                    ...paragraphs("Tab 1 B body", 14),
                  ],
                  { createId: () => tab1LayerBId },
                ),
              ],
            },
          ],
        },
      ],
      { createId: () => regionLayerTabsId },
    ),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_800,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: regionLayerGridId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: regionLayerTabsId }],
          },
          {
            ownerId: leftCellId,
            initialLayerId: leftLayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 600, layerId: leftLayerBId }],
          },
          { ownerId: rightCellId, initialLayerId: rightLayerCId, switches: [] },
          {
            ownerId: tab1Id,
            initialLayerId: tab1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_100, layerId: tab1LayerBId }],
          },
        ],
        actions: [
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 400,
            boundary: "after-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 700,
            boundary: "after-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_100,
            boundary: "before-actions",
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_400,
            boundary: "after-actions",
          },
        ],
      },
    ],
  };

  courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };
  courseDoc.content = [requirePresent(requirePresent(courseDoc.content)[0]), surface];
  return {
    content,
    surfaceId,
    regionId,
    regionLayerGridId,
    regionLayerTabsId,
    leftCellId,
    rightCellId,
    leftLayerAId,
    leftLayerBId,
    rightLayerCId,
    tab1Id,
    tab1LayerAId,
    tab1LayerBId,
    configuration,
  };
}

// ---------------------------------------------------------------------------
// Harness & DOM helpers
// ---------------------------------------------------------------------------

function unmountMountedHost(): void {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  compositionProbe.current = null;
}

async function mountDirectRuntimeSurface(
  content: JSONContent,
  surfaceId: SurfaceId,
  configuration: PresentationConfigurationV1,
  initialLayerId: EmbeddedNodeId,
): Promise<{
  readonly editor: TiptapEditor;
  readonly timeline: CompiledSurfacePresentationTimeline;
  readonly surfaceRoot: HTMLElement;
}> {
  let runtimeEditor: TiptapEditor | null = null;
  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  root = createRoot(host);
  root.render(
    <ScaffoldArtifactIdentityProvider artifactId="layer-focus-direct-test">
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <LearnerActivityRuntimeProvider>
          <div style={{ width: 1024, height: 576 }}>
            <CourseDocumentRuntimeRenderer
              composition={runtimeComposition}
              initialContent={content}
              visibleSurfaceId={surfaceId}
              onReady={(editor) => {
                runtimeEditor = editor;
              }}
            />
          </div>
        </LearnerActivityRuntimeProvider>
      </CourseThemeProvider>
    </ScaffoldArtifactIdentityProvider>,
  );

  await waitForCondition(
    () =>
      runtimeEditor !== null &&
      requirePresent(host).querySelector<HTMLElement>(
        `[data-node="layer"][data-layer-id="${CSS.escape(initialLayerId)}"]`,
      )?.dataset["layerState"] === "active",
  );
  await nextFrame();

  const editor = requirePresent(runtimeEditor);
  const semantic = getRuntimeSemanticDocumentSourceForEditor(editor);
  if (semantic.courseStructure.mode !== "slideshow") {
    throw new Error("Expected slideshow runtime semantics.");
  }
  const compilation = compilePresentation({
    configuration,
    courseStructure: semantic.courseStructure,
    semanticSnapshot: semantic.semantics,
    controlCapabilities: getControlCapabilityCatalogueForEditor(editor),
  });
  if (compilation.isErr()) {
    throw new Error(`Compilation failed: ${compilation.error.reason}`);
  }
  const outcome = compilation.value.surfaces.find((surface) => surface.surfaceId === surfaceId);
  if (outcome?.status !== "playable") {
    throw new Error(`Expected playable Surface timeline for "${surfaceId}".`);
  }
  const surfaceRoot = requiredElement<HTMLElement>(
    host,
    `[data-node="surface"][data-id="${CSS.escape(surfaceId)}"]`,
  );
  return { editor, timeline: outcome.program, surfaceRoot };
}

async function mountSlideshow(
  content: JSONContent,
  surfaceId: SurfaceId,
  configuration: PresentationConfigurationV1,
  initialLayerId: EmbeddedNodeId,
): Promise<{ readonly editor: TiptapEditor }> {
  const structure = projectCourseStructure(content);
  if (!structure || structure.mode !== "slideshow") {
    throw new Error("Expected a projected Slideshow structure.");
  }
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected supported document, received ${readiness.status}.`);
  }

  let runtimeEditor: TiptapEditor | null = null;
  let compiledTimeline: CompiledSurfacePresentationTimeline | null = null;
  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  root = createRoot(host);

  const renderPlayer = () => {
    requirePresent(root).render(
      <ScaffoldArtifactIdentityProvider artifactId="layer-reading-test">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <LearnerActivityRuntimeProvider>
            <SlideshowPlayer
              artifactId="layer-reading-test"
              preparedDocument={readiness.preparedDocument}
              structure={structure}
              sizing="contained"
              autoPlayPresentation={false}
              programPending={!compiledTimeline}
              surfaceRuntimeProgramSource={(requestedSurfaceId) =>
                compiledTimeline && requestedSurfaceId === surfaceId
                  ? { presentation: { timeline: compiledTimeline, autoAdvance: false } }
                  : undefined
              }
              onRendererReady={(editor) => {
                runtimeEditor = editor;
                const semantic = getRuntimeSemanticDocumentSourceForEditor(editor);
                if (semantic.courseStructure.mode !== "slideshow") {
                  throw new Error("Expected slideshow runtime semantics.");
                }
                const compilation = compilePresentation({
                  configuration,
                  courseStructure: semantic.courseStructure,
                  semanticSnapshot: semantic.semantics,
                  controlCapabilities: getControlCapabilityCatalogueForEditor(editor),
                });
                if (compilation.isErr()) {
                  throw new Error(`Compilation failed: ${compilation.error.reason}`);
                }
                const outcome = compilation.value.surfaces.find(
                  (surface) => surface.surfaceId === surfaceId,
                );
                if (outcome?.status !== "playable") {
                  throw new Error(`Expected playable Surface timeline for "${surfaceId}".`);
                }
                compiledTimeline = outcome.program;
                renderPlayer();
              }}
            />
          </LearnerActivityRuntimeProvider>
        </CourseThemeProvider>
      </ScaffoldArtifactIdentityProvider>,
    );
  };

  renderPlayer();
  await waitForCondition(
    () =>
      runtimeEditor !== null &&
      compositionProbe.current?.presentationControls !== undefined &&
      requirePresent(host).querySelector<HTMLElement>(
        `[data-node="layer"][data-layer-id="${CSS.escape(initialLayerId)}"]`,
      )?.dataset["layerState"] === "active",
  );
  await nextFrame();
  return { editor: requirePresent(runtimeEditor) };
}

function requiredPresentationComposition() {
  const composition = compositionProbe.current;
  return requirePresentationSeek(
    composition,
    "Expected Slideshow presentation runtime composition.",
  );
}

async function expectAppliedSeek(
  composition: ReturnType<typeof requiredPresentationComposition>,
  timeMs: number,
): Promise<void> {
  const result = await composition.seek(timeMs);
  if (result.isErr()) {
    throw new Error(`Expected seek(${timeMs}) to succeed: ${result.error.reason}`);
  }
  expect(result.value.kind).toBe("applied");
}

function configureAccordionSection(
  section: JSONContent,
  sectionId: EmbeddedNodeId,
  title: string,
  defaultOpen: boolean,
  layers: readonly JSONContent[],
): void {
  section.attrs = {
    ...section.attrs,
    id: sectionId,
    label: title,
    options: { label: title, defaultOpen },
  };
  const titleNode = section.content?.find((child) => child.type === "accordion_section_title");
  if (titleNode) {
    titleNode.content = [{ type: "paragraph", content: [{ type: "text", text: title }] }];
  }
  const panelNode = section.content?.find((child) => child.type === "accordion_section_panel");
  if (!panelNode) throw new Error("Expected accordion_section_panel.");
  panelNode.content = [...layers];
}

function paragraphs(prefix: string, count: number): JSONContent[] {
  return Array.from({ length: count }, (_, index) => ({
    type: "paragraph",
    content: [
      {
        type: "text",
        text: `${prefix} ${index + 1}: bounded presentation content that creates genuine vertical overflow inside the existing container viewport.`,
      },
    ],
  }));
}

function callout(id: EmbeddedNodeId, title: string, body: string): JSONContent {
  return {
    type: "callout",
    attrs: { id, data: emptyCalloutData() },
    content: [
      {
        type: "callout_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: title }] }],
      },
      {
        type: "callout_prompt",
        content: [{ type: "paragraph", content: [{ type: "text", text: body }] }],
      },
    ],
  };
}

function checklist(id: EmbeddedNodeId, label: string): JSONContent {
  return {
    type: CHECKLIST_NODE,
    attrs: { id, data: emptyChecklistData() },
    content: [
      {
        type: CHECKLIST_ITEM_NODE,
        attrs: { id: createEmbeddedNodeId(), itemId: createEmbeddedDataId() },
        content: checklistItemContent(label),
      },
    ],
  };
}

function assignMissingIds(node: JSONContent): void {
  if (
    node.type &&
    node.type !== "text" &&
    node.type !== "doc" &&
    node.type !== "courseDocument" &&
    (!node.attrs || typeof node.attrs["id"] !== "string" || node.attrs["id"].length === 0)
  ) {
    node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
  }
  for (const child of node.content ?? []) assignMissingIds(child);
}

function requiredLayer(layerId: EmbeddedNodeId): HTMLElement {
  return requiredElement<HTMLElement>(
    requirePresent(host),
    `[data-node="layer"][data-layer-id="${CSS.escape(layerId)}"]`,
  );
}

function requiredTarget(targetId: EmbeddedNodeId): HTMLElement {
  return requiredElement<HTMLElement>(
    requirePresent(host),
    `[data-presentation-target-id="${CSS.escape(targetId)}"]`,
  );
}

function requiredTab(label: string): HTMLButtonElement {
  const button = Array.from(
    requirePresent(host).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ).find((el) => el.textContent?.includes(label));
  if (!button) throw new Error(`Expected Tab "${label}".`);
  return button;
}

function requiredPaginatedPageButton(label: string): HTMLButtonElement {
  const button = requirePresent(host).querySelector<HTMLButtonElement>(
    `button[data-course-paginated-page][aria-label="${CSS.escape(label)}"]`,
  );
  if (!button) throw new Error(`Expected Paginated page button "${label}".`);
  return button;
}

function requiredPaginatedStepButton(label: "Previous page" | "Next page"): HTMLButtonElement {
  const button = requirePresent(host).querySelector<HTMLButtonElement>(
    `[data-course-paginated-nav] button[aria-label="${CSS.escape(label)}"]`,
  );
  if (!button) throw new Error(`Expected Paginated step button "${label}".`);
  return button;
}

function requiredAccordionTrigger(label: string): HTMLButtonElement {
  const button = Array.from(
    requirePresent(host).querySelectorAll<HTMLButtonElement>("[data-scaffold-accordion-trigger]"),
  ).find((el) => el.getAttribute("aria-label") === label);
  if (!button) throw new Error(`Expected Accordion trigger "${label}".`);
  return button;
}

function requiredElement<T extends HTMLElement>(rootNode: ParentNode, selector: string): T {
  const element = rootNode.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching "${selector}".`);
  return element;
}

function expectExclusiveLayer(active: HTMLElement, inactive: HTMLElement): void {
  expect(active.dataset["layerState"]).toBe("active");
  expect(active.hidden).toBe(false);
  expect(active).not.toHaveAttribute("inert");
  expect(active).not.toHaveAttribute("aria-hidden");
  expect(inactive.dataset["layerState"]).toBe("inactive");
  expect(inactive.hidden).toBe(true);
  expect(inactive).toHaveAttribute("inert");
  expect(inactive).toHaveAttribute("aria-hidden", "true");
}

async function scrollToAndSettle(element: HTMLElement, top: number): Promise<void> {
  element.scrollTop = top;
  await nextFrame();
  await nextFrame();
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > 8_000) throw new Error("Timed out waiting for condition.");
    await nextFrame();
  }
}

async function waitFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) await nextFrame();
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
