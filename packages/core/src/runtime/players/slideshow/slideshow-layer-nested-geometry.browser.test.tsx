import type { EmbeddedNodeId, PresentationConfigurationV1 } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { validateLayerContext } from "@/document/model/layers/layer-validation";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import {
  CHECKLIST_ITEM_NODE,
  CHECKLIST_NODE,
  checklistItemContent,
  emptyChecklistData,
} from "@/editor/blocks/structured-content/checklist/content";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  compilePresentation,
  type CompiledSurfacePresentationTimeline,
} from "@/presentation/model";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { getRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { createPresentationCueExecutor } from "@/runtime/presentation/presentation-cue-executor";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import { SlideshowPlayer } from "./SlideshowPlayer";
import type { SlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";
import { requirePresent, requirePresentationControls } from "./slideshow-test-fixtures";

const compositionProbe = vi.hoisted(() => ({
  current: null as SlideshowSurfaceRuntimeComposition | null,
}));

vi.mock("./slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./slideshow-surface-runtime-composition")>();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition(
      input: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>[0],
    ) {
      const composition = actual.createSlideshowSurfaceRuntimeComposition(input);
      compositionProbe.current = composition;
      return composition;
    },
  };
});

const runtimeComposition = createCoreScaffoldRuntimeComposition();

const INLINE_SVG_16X9 =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">' +
      '<rect width="640" height="360" fill="#1d4ed8"/>' +
      '<text x="320" y="185" text-anchor="middle" fill="#ffffff" font-size="32">Responsive Media</text>' +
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
});

describe("Slideshow Grid Cell Layer playback and nested geometry", () => {
  it("runs Region -> Layer -> Grid -> Cells -> Layers with independent effects, simultaneous cuts, before/after holds, reverse seek, semantic guards and preserved ratios/heights/scroll lanes", async () => {
    const fixture = createGridCellsFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.leftLayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;

    const gridEl = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="grid"][data-id="${fixture.gridId}"]`,
    );
    const leftCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${fixture.leftCellId}"]`,
    );
    const rightCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${fixture.rightCellId}"]`,
    );
    const leftScroll = requiredElement<HTMLElement>(leftCell, "[data-bounded-scroll]");
    const rightScroll = requiredElement<HTMLElement>(rightCell, "[data-bounded-scroll]");
    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );

    const leftLayerA = requiredLayer(fixture.leftLayerAId);
    const leftLayerB = requiredLayer(fixture.leftLayerBId);
    const rightLayerC = requiredLayer(fixture.rightLayerCId);
    const rightLayerD = requiredLayer(fixture.rightLayerDId);
    const leftACallout = requiredTarget(fixture.leftACalloutId);
    const leftBCallout = requiredTarget(fixture.leftBCalloutId);
    const rightCCallout = requiredTarget(fixture.rightCCalloutId);
    const rightDCallout = requiredTarget(fixture.rightDCalloutId);

    // Grid owns columns/ratios, Cell owns viewport and logical Layer ownership.
    expect(gridEl).toHaveAttribute("data-bounded-placement", "fill");
    expect(leftLayerA.getAttribute("data-layer-owner-id")).toBe(fixture.leftCellId);
    expect(leftLayerB.getAttribute("data-layer-owner-id")).toBe(fixture.leftCellId);
    expect(rightLayerC.getAttribute("data-layer-owner-id")).toBe(fixture.rightCellId);
    expect(rightLayerD.getAttribute("data-layer-owner-id")).toBe(fixture.rightCellId);

    const initialLeftRect = leftCell.getBoundingClientRect();
    const initialRightRect = rightCell.getBoundingClientRect();
    const regionRect = regionScroll.getBoundingClientRect();
    expect(initialRightRect.width / initialLeftRect.width).toBeCloseTo(2, 1);
    expect(initialLeftRect.height).toBeCloseTo(regionRect.height, 0);
    expect(initialRightRect.height).toBeCloseTo(regionRect.height, 0);

    // Independent scroll lanes on overflowing flow Cells.
    expect(getComputedStyle(regionScroll).overflowY).toBe("hidden");
    expect(getComputedStyle(leftScroll).overflowY).toBe("auto");
    expect(getComputedStyle(rightScroll).overflowY).toBe("auto");
    expect(leftScroll.scrollHeight).toBeGreaterThan(leftScroll.clientHeight);
    expect(rightScroll.scrollHeight).toBeGreaterThan(rightScroll.clientHeight);

    leftScroll.scrollTop = 120;
    await nextFrame();
    expect(leftScroll.scrollTop).toBeGreaterThan(0);
    expect(rightScroll.scrollTop).toBe(0);
    leftScroll.scrollTop = 0;

    expectExclusiveLayer(leftLayerA, leftLayerB);
    expectExclusiveLayer(rightLayerC, rightLayerD);
    expect(leftACallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(rightCCallout).toHaveAttribute("data-presentation-availability", "withheld");

    // Origin-aware semantic Layer binding for Grid Cells: active Layer reached; hidden Cell Layer refused without opening.
    await expect(
      coordinator.activate(fixture.leftACalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({ kind: "reached", requestedId: fixture.leftACalloutId });

    for (const origin of ["configured-presentation", "learner-interaction-rule"] as const) {
      await expect(coordinator.activate(fixture.leftBCalloutId, { origin })).resolves.toEqual({
        kind: "refused",
        requestedId: fixture.leftBCalloutId,
        ownerId: fixture.leftCellId,
        childId: fixture.leftLayerBId,
        nearestReachableOwnerId: fixture.leftCellId,
        reason: "hidden-layer-ancestor",
      });
    }
    expectExclusiveLayer(leftLayerA, leftLayerB);

    const hiddenCellExecute = vi.fn(async () => Result.ok());
    const cueExecutor = createPresentationCueExecutor({
      semanticTargets: coordinator,
      controlBindings: {
        get: () => ({
          ownerId: fixture.rightCellId,
          commandExecutor: { execute: hiddenCellExecute },
        }),
      },
      origin: "configured-presentation",
    });
    await expect(
      cueExecutor.execute({
        command: {
          kind: "target-command",
          ownerId: fixture.rightCellId,
          targetId: fixture.rightDCalloutId,
          type: "probe",
        },
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({
      kind: "target-not-reached",
      result: {
        kind: "refused",
        ownerId: fixture.rightCellId,
        childId: fixture.rightLayerDId,
        reason: "hidden-layer-ancestor",
      },
    });
    expect(hiddenCellExecute).not.toHaveBeenCalled();

    let simultaneousActiveObserved = false;
    const exclusivityObserver = new MutationObserver(() => {
      if (isDomActive(leftLayerA) && isDomActive(leftLayerB)) simultaneousActiveObserved = true;
      if (isDomActive(rightLayerC) && isDomActive(rightLayerD)) simultaneousActiveObserved = true;
    });
    exclusivityObserver.observe(requirePresent(host), { attributes: true, subtree: true });

    try {
      // Independent left/right effects before simultaneous cut:
      // Left callout reveals at 150..350ms, Right callout reveals later at 450..650ms.
      await expectAppliedSeek(composition, 400);
      expect(leftACallout).toHaveAttribute("data-presentation-availability", "available");
      expect(leftACallout.style.opacity).toBe("1");
      expect(rightCCallout).toHaveAttribute("data-presentation-availability", "withheld");
      expect(rightCCallout.style.opacity).toBe("0");

      // Play to 1_000ms before-actions manual Wait at simultaneous Left+Right Cell cut.
      const started = await controls.play();
      if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
      });
      expect(controls.getSnapshot().position).toEqual({
        timeMs: 1_000,
        side: "before-actions",
      });
      expectExclusiveLayer(leftLayerA, leftLayerB);
      expectExclusiveLayer(rightLayerC, rightLayerD);
      expect(rightCCallout).toHaveAttribute("data-presentation-availability", "available");

      // Record learner Checklist answer inside Left Cell Layer A while held (content interaction enabled).
      const checkbox = () => requiredElement<HTMLElement>(leftLayerA, '[role="checkbox"]');
      expect(checkbox()).toHaveAttribute("aria-checked", "false");
      await userEvent.click(checkbox());
      expect(checkbox()).toHaveAttribute("aria-checked", "true");

      // Release Continue -> simultaneous cut Left A->B & Right C->D at 1_000ms, then hold at 1_600ms after-actions (Left B->A).
      const releasedFirst = await controls.advance();
      if (releasedFirst.isErr()) {
        throw new Error(`Expected first Continue to succeed: ${releasedFirst.error.reason}`);
      }
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_600;
      });
      expect(controls.getSnapshot().position).toEqual({
        timeMs: 1_600,
        side: "after-actions",
      });
      // Exact after-actions hold at 1_600ms: Left cut back to A while Right remains on D BEFORE Continue.
      expectExclusiveLayer(leftLayerA, leftLayerB);
      expectExclusiveLayer(rightLayerD, rightLayerC);
      expect(rightDCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(leftLayerB.getClientRects()).toHaveLength(0);
      expect(rightLayerC.getClientRects()).toHaveLength(0);

      // Column ratios and Cell heights stay unchanged across Cell Layer cuts.
      const postCutLeftRect = leftCell.getBoundingClientRect();
      const postCutRightRect = rightCell.getBoundingClientRect();
      expect(postCutLeftRect.width).toBeCloseTo(initialLeftRect.width, 0);
      expect(postCutRightRect.width).toBeCloseTo(initialRightRect.width, 0);
      expect(postCutLeftRect.height).toBeCloseTo(initialLeftRect.height, 0);
      expect(postCutRightRect.height).toBeCloseTo(initialRightRect.height, 0);

      // Release 1_600ms after-actions hold to completion.
      const releasedSecond = await controls.advance();
      if (releasedSecond.isErr()) {
        throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
      }
      await waitForCondition(() => controls.getSnapshot().phase === "completed");

      // Reverse seek to 1_300ms (after 1_000ms simultaneous cut, before 1_600ms Left cut back): Left=B, Right=D.
      controls.pause();
      await expectAppliedSeek(composition, 1_300);
      expectExclusiveLayer(leftLayerB, leftLayerA);
      expectExclusiveLayer(rightLayerD, rightLayerC);
      expect(leftBCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(rightDCallout).toHaveAttribute("data-presentation-availability", "available");

      await expect(
        coordinator.activate(fixture.leftBCalloutId, { origin: "configured-presentation" }),
      ).resolves.toEqual({ kind: "reached", requestedId: fixture.leftBCalloutId });
      await expect(
        coordinator.activate(fixture.leftACalloutId, { origin: "configured-presentation" }),
      ).resolves.toEqual({
        kind: "refused",
        requestedId: fixture.leftACalloutId,
        ownerId: fixture.leftCellId,
        childId: fixture.leftLayerAId,
        nearestReachableOwnerId: fixture.leftCellId,
        reason: "hidden-layer-ancestor",
      });

      // Reverse seek to 700ms: restores Left=A, Right=C and preserves learner Checklist answer.
      await expectAppliedSeek(composition, 700);
      expectExclusiveLayer(leftLayerA, leftLayerB);
      expectExclusiveLayer(rightLayerC, rightLayerD);
      expect(leftACallout).toHaveAttribute("data-presentation-availability", "available");
      expect(rightCCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(checkbox()).toHaveAttribute("aria-checked", "true");
      expect(simultaneousActiveObserved).toBe(false);

      console.info(
        "GRID_CELL_LAYER_MEASUREMENTS",
        JSON.stringify({
          regionHeight: Math.round(regionRect.height),
          leftCellWidth: Number(initialLeftRect.width.toFixed(2)),
          rightCellWidth: Number(initialRightRect.width.toFixed(2)),
          widthRatio: Number((initialRightRect.width / initialLeftRect.width).toFixed(3)),
          leftCellHeight: Math.round(initialLeftRect.height),
          rightCellHeight: Math.round(initialRightRect.height),
          leftScrollHeight: leftScroll.scrollHeight,
          leftClientHeight: leftScroll.clientHeight,
          rightScrollHeight: rightScroll.scrollHeight,
          rightClientHeight: rightScroll.clientHeight,
        }),
      );
    } finally {
      exclusivityObserver.disconnect();
    }
  });

  it("hosts whole Layout in Layer and Grid inside Tab Layer, atomically masks descendants on simultaneous parent+child cuts, and prevents hidden Grid/Layout from stealing ordinary text fill/scroll", async () => {
    const fixture = createNestedLayoutAndHiddenFillFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.regionLayerFlowId,
    );
    const composition = requiredPresentationComposition();
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const regionLayerFlow = requiredLayer(fixture.regionLayerFlowId);
    const regionLayerTabs = requiredLayer(fixture.regionLayerTabsId);
    const tab1LayerFlow = requiredLayer(fixture.tab1LayerFlowId);
    const tab1LayerGrid = requiredLayer(fixture.tab1LayerGridId);
    const cellLayerA = requiredLayer(fixture.cellLayerAId);
    const cellLayerB = requiredLayer(fixture.cellLayerBId);

    // At t=0: Region Layer 1 (ordinary long text) is active; Region Layer 2 (Tabs + Grid) is hidden but mounted.
    expectExclusiveLayer(regionLayerFlow, regionLayerTabs);
    expect(regionLayerTabs.querySelector('[data-node="layout"]')).not.toBeNull();
    expect(regionLayerTabs.querySelector('[data-node="grid"]')).not.toBeNull();
    expect(regionLayerTabs.getClientRects()).toHaveLength(0);
    // Hidden Layout/Grid cannot steal visible ordinary text fill/scroll on Region.
    const measuredRegionFlowScrollHeight = regionScroll.scrollHeight;
    expect(getComputedStyle(regionScroll).overflowY).toBe("auto");
    expect(measuredRegionFlowScrollHeight).toBeGreaterThan(regionScroll.clientHeight);
    regionScroll.scrollTop = 100;
    await nextFrame();
    expect(regionScroll.scrollTop).toBeGreaterThan(0);

    // Seek to 500ms: Region switches to regionLayerTabs; Tab 1 is on tab1LayerFlow (ordinary long text),
    // while hidden sibling tab1LayerGrid (whole Grid!) remains mounted.
    await expectAppliedSeek(composition, 500);
    expectExclusiveLayer(regionLayerTabs, regionLayerFlow);
    expectExclusiveLayer(tab1LayerFlow, tab1LayerGrid);
    expect(getComputedStyle(regionScroll).overflowY).toBe("hidden");

    const tab1Panel = requiredElement<HTMLElement>(
      regionLayerTabs,
      '.sc-course-tabs__panel[data-state="active"]',
    );
    const tab1Scroll = requiredElement<HTMLElement>(tab1Panel, "[data-bounded-scroll]");
    expect(tab1LayerGrid.querySelector('[data-node="grid"]')).not.toBeNull();
    expect(tab1LayerGrid.getClientRects()).toHaveLength(0);
    // Hidden Grid inside Tab Layer cannot steal visible ordinary text fill/scroll on Tab 1!
    const measuredTab1FlowScrollHeight = tab1Scroll.scrollHeight;
    expect(getComputedStyle(tab1Scroll).overflowY).toBe("auto");
    expect(measuredTab1FlowScrollHeight).toBeGreaterThan(tab1Scroll.clientHeight);
    tab1Scroll.scrollTop = 80;
    await nextFrame();
    expect(tab1Scroll.scrollTop).toBeGreaterThan(0);

    // Seek to 900ms: Tab 1 cuts to tab1LayerGrid (whole Grid inside Tab Layer, active fill!).
    await expectAppliedSeek(composition, 900);
    expectExclusiveLayer(tab1LayerGrid, tab1LayerFlow);
    expectExclusiveLayer(cellLayerA, cellLayerB);
    expect(getComputedStyle(tab1Scroll).overflowY).toBe("hidden");

    const nestedGrid = requiredElement<HTMLElement>(tab1LayerGrid, '[data-node="grid"]');
    const nestedCells = Array.from(nestedGrid.querySelectorAll<HTMLElement>('[data-node="cell"]'));
    expect(nestedGrid).toHaveAttribute("data-bounded-placement", "fill");
    expect(nestedCells).toHaveLength(2);
    const tabScrollRect = tab1Scroll.getBoundingClientRect();
    const nestedGridRect = nestedGrid.getBoundingClientRect();
    const nestedLeftRect = requirePresent(nestedCells[0]).getBoundingClientRect();
    const nestedRightRect = requirePresent(nestedCells[1]).getBoundingClientRect();
    expect(nestedRightRect.width / nestedLeftRect.width).toBeCloseTo(2, 1);
    expect(nestedGridRect.bottom).toBeLessThanOrEqual(tabScrollRect.bottom + 1);
    expect(nestedLeftRect.height).toBeCloseTo(nestedGridRect.height, 0);

    const rightCellScroll = requiredElement<HTMLElement>(
      requirePresent(nestedCells[1]),
      "[data-bounded-scroll]",
    );
    const rightCellFlowLayer = requiredLayer(fixture.rightCellLayerId);
    const rightCellHiddenLayer = requiredLayer(fixture.rightCellHiddenLayoutLayerId);
    expect(rightCellHiddenLayer.querySelector('[data-node="layout"]')).not.toBeNull();
    expect(rightCellHiddenLayer.getClientRects()).toHaveLength(0);
    // Hidden Layout inside Right Cell Layer cannot steal Right Cell's visible ordinary text scroll!
    expect(getComputedStyle(rightCellScroll).overflowY).toBe("auto");
    const measuredRightCellFlowScrollHeight = rightCellScroll.scrollHeight;
    const measuredRightCellClientHeight = rightCellScroll.clientHeight;
    expect(measuredRightCellFlowScrollHeight).toBeGreaterThan(measuredRightCellClientHeight);

    // Target inside active Cell Layer A is reachable and available.
    const cellACallout = requiredTarget(fixture.cellACalloutId);
    expect(cellACallout).toHaveAttribute("data-presentation-availability", "available");
    await expect(
      coordinator.activate(fixture.cellACalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({ kind: "reached", requestedId: fixture.cellACalloutId });

    // Seek to 1_100ms: activate Right Cell's previously hidden Tabs Layout Layer and verify
    // the active nested Tabs Layout actually fits the Right Cell's finite height.
    await expectAppliedSeek(composition, 1_100);
    expectExclusiveLayer(rightCellHiddenLayer, rightCellFlowLayer);
    expect(getComputedStyle(rightCellScroll).overflowY).toBe("hidden");
    const rightCellTabsFrame = requiredElement<HTMLElement>(
      rightCellHiddenLayer,
      `[data-node="layout"][data-id="${fixture.rightCellTabsId}"]`,
    );
    const rightCellTabsRoot = requiredElement<HTMLElement>(rightCellTabsFrame, ".sc-course-tabs");
    const rightCellInnerTabScroll = requiredElement<HTMLElement>(
      rightCellTabsRoot,
      '.sc-course-tabs__panel[data-state="active"] [data-bounded-scroll]',
    );
    const rightCellScrollRect = rightCellScroll.getBoundingClientRect();
    const rightCellTabsFrameRect = rightCellTabsFrame.getBoundingClientRect();
    const rightCellTabsRootRect = rightCellTabsRoot.getBoundingClientRect();

    expect(rightCellTabsFrame).toHaveAttribute("data-bounded-placement", "fill");
    expect(rightCellTabsFrameRect.height).toBeCloseTo(rightCellScrollRect.height, 0);
    expect(rightCellTabsRootRect.height).toBeCloseTo(rightCellScrollRect.height, 0);
    expect(rightCellTabsRootRect.bottom).toBeLessThanOrEqual(rightCellScrollRect.bottom + 1);
    expect(getComputedStyle(rightCellInnerTabScroll).overflowY).toBe("auto");
    const measuredRightCellActiveTabsScrollHeight = rightCellInnerTabScroll.scrollHeight;
    const measuredRightCellActiveTabsClientHeight = rightCellInnerTabScroll.clientHeight;
    expect(measuredRightCellActiveTabsScrollHeight).toBeGreaterThan(
      measuredRightCellActiveTabsClientHeight,
    );
    rightCellInnerTabScroll.scrollTop = 60;
    await nextFrame();
    expect(rightCellInnerTabScroll.scrollTop).toBeGreaterThan(0);

    // Simultaneous parent (Region tabs -> flow) AND child (Cell A -> B) cut at 1_200ms!
    // Record mutation order to prove outgoing parent is withheld BEFORE incoming child becomes active.
    const stateMutations: Array<{ readonly id: string; readonly state: string | null }> = [];
    const orderObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state" && record.target instanceof Element) {
          const el = record.target;
          stateMutations.push({
            id: el.getAttribute("data-layer-id") ?? "",
            state: el.getAttribute("data-layer-state"),
          });
        }
      }
    });
    orderObserver.observe(requirePresent(host), { attributes: true, subtree: true });

    try {
      await expectAppliedSeek(composition, 1_250);
    } finally {
      orderObserver.disconnect();
    }

    const parentDeactivatedIndex = stateMutations.findIndex(
      (entry) => entry.id === fixture.regionLayerTabsId && entry.state === "inactive",
    );
    const childActivatedIndex = stateMutations.findIndex(
      (entry) => entry.id === fixture.cellLayerBId && entry.state === "active",
    );
    expect(parentDeactivatedIndex).toBeGreaterThanOrEqual(0);
    expect(childActivatedIndex).toBeGreaterThan(parentDeactivatedIndex);

    // Descendants inside newly hidden regionLayerTabs (including newly selected cellLayerB) are atomically masked.
    expectExclusiveLayer(regionLayerFlow, regionLayerTabs);
    expect(cellLayerB.getClientRects()).toHaveLength(0);
    expect(requiredTarget(fixture.cellBCalloutId).closest('[data-layer-state="inactive"]')).toBe(
      regionLayerTabs,
    );
    expect(
      composition.presentationVisualRuntime?.getLatestApplicationReport().unavailableTargets,
    ).toContainEqual({ targetId: fixture.cellBCalloutId, reason: "owner-view-inactive" });
    await expect(
      coordinator.activate(fixture.cellBCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.cellBCalloutId,
      ownerId: fixture.regionId,
      childId: fixture.regionLayerTabsId,
      nearestReachableOwnerId: fixture.regionId,
      reason: "hidden-layer-ancestor",
    });

    // Region ordinary text scroll is cleanly restored after cutting away from Tabs.
    expect(getComputedStyle(regionScroll).overflowY).toBe("auto");
    expect(regionScroll.scrollHeight).toBeGreaterThan(regionScroll.clientHeight);

    // Reverse seek back to 950ms restores Tabs -> Grid -> Cell Layer A & Right Cell flow Layer.
    await expectAppliedSeek(composition, 950);
    expectExclusiveLayer(regionLayerTabs, regionLayerFlow);
    expectExclusiveLayer(tab1LayerGrid, tab1LayerFlow);
    expectExclusiveLayer(cellLayerA, cellLayerB);
    expectExclusiveLayer(rightCellFlowLayer, rightCellHiddenLayer);
    expect(nestedGrid.getBoundingClientRect().height).toBeCloseTo(nestedGridRect.height, 0);

    // Activate existing Tab 2 ("Details") and verify Tab 2 Inner Accordion actually fits Tab 2's height.
    await expect(
      coordinator.activate(fixture.tab2Id, { origin: "configured-presentation" }),
    ).resolves.toEqual({ kind: "reached", requestedId: fixture.tab2Id });
    await nextFrame();
    await nextFrame();

    const tab2Trigger = Array.from(
      regionLayerTabs.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((button) => button.textContent?.includes("Details"));
    if (!tab2Trigger) throw new Error('Missing Tab 2 trigger "Details".');
    expect(tab2Trigger).toHaveAttribute("aria-selected", "true");

    const tab2Panel = requiredElement<HTMLElement>(
      regionLayerTabs,
      `[data-node="section"][data-id="${fixture.tab2Id}"] > .sc-course-tabs__panel[data-state="active"]`,
    );
    const tab2Scroll = requiredElement<HTMLElement>(tab2Panel, "[data-bounded-scroll]");
    const tab2ActiveLayer = requiredElement<HTMLElement>(
      tab2Scroll,
      '.sc-layer[data-layer-state="active"]',
    );
    const tab2AccordionFrame = requiredElement<HTMLElement>(
      tab2ActiveLayer,
      `[data-node="layout"][data-id="${fixture.tab2InnerAccordionId}"]`,
    );
    const tab2AccordionRoot = requiredElement<HTMLElement>(
      tab2AccordionFrame,
      ".sc-course-accordion",
    );
    const tab2AccordionPanelScroll = requiredElement<HTMLElement>(
      tab2AccordionRoot,
      "[data-scaffold-accordion-panel] [data-bounded-scroll]",
    );
    const tab2ScrollRect = tab2Scroll.getBoundingClientRect();
    const tab2LayerRect = tab2ActiveLayer.getBoundingClientRect();
    const tab2AccordionFrameRect = tab2AccordionFrame.getBoundingClientRect();
    const tab2AccordionRootRect = tab2AccordionRoot.getBoundingClientRect();

    expect(tab2AccordionFrame).toHaveAttribute("data-bounded-placement", "fill");
    expect(getComputedStyle(tab2Scroll).overflowY).toBe("hidden");
    expect(tab2AccordionFrameRect.height).toBeCloseTo(tab2LayerRect.height, 0);
    expect(tab2AccordionRootRect.height).toBeCloseTo(tab2LayerRect.height, 0);
    expect(tab2AccordionRootRect.bottom).toBeLessThanOrEqual(tab2ScrollRect.bottom + 1);
    expect(tab2AccordionRootRect.height).toBeLessThan(regionScroll.getBoundingClientRect().height);
    expect(getComputedStyle(tab2AccordionPanelScroll).overflowY).toBe("auto");
    expect(tab2AccordionPanelScroll.scrollHeight).toBeGreaterThan(
      tab2AccordionPanelScroll.clientHeight,
    );
    tab2AccordionPanelScroll.scrollTop = 60;
    await nextFrame();
    expect(tab2AccordionPanelScroll.scrollTop).toBeGreaterThan(0);

    console.info(
      "NESTED_LAYOUT_HIDDEN_FILL_MEASUREMENTS",
      JSON.stringify({
        regionFlowScrollHeight: measuredRegionFlowScrollHeight,
        regionClientHeight: regionScroll.clientHeight,
        tab1FlowScrollHeight: measuredTab1FlowScrollHeight,
        tab1ScrollBoxHeight: Math.round(tabScrollRect.height),
        nestedGridHeight: Math.round(nestedGridRect.height),
        nestedCellRatio: Number((nestedRightRect.width / nestedLeftRect.width).toFixed(3)),
        rightCellFlowScrollHeight: measuredRightCellFlowScrollHeight,
        rightCellClientHeight: measuredRightCellClientHeight,
        rightCellActiveTabsHeight: Math.round(rightCellTabsRootRect.height),
        rightCellActiveTabsScrollHeight: measuredRightCellActiveTabsScrollHeight,
        rightCellActiveTabsClientHeight: measuredRightCellActiveTabsClientHeight,
        tab2ContentHeight: Math.round(tab2LayerRect.height),
        tab2InnerAccordionHeight: Math.round(tab2AccordionRootRect.height),
        tab2InnerAccordionPanelScrollHeight: tab2AccordionPanelScroll.scrollHeight,
        tab2InnerAccordionPanelClientHeight: tab2AccordionPanelScroll.clientHeight,
        parentDeactivatedIndex,
        childActivatedIndex,
      }),
    );
  });

  it("enforces bounded Accordion terminal scroll with multiple open panels, closed panel replacement, and a fill-capable Grid inside a panel Layer", async () => {
    const fixture = createBoundedAccordionTerminalFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const regionRect = regionScroll.getBoundingClientRect();
    const accordionRoot = requiredElement<HTMLElement>(
      requirePresent(host),
      ".sc-course-accordion",
    );
    const panels = Array.from(
      requirePresent(host).querySelectorAll<HTMLElement>("[data-scaffold-accordion-panel]"),
    );
    expect(panels).toHaveLength(3);

    const panel1 = requirePresent(panels[0]);
    const panel2 = requirePresent(panels[1]);
    const panel3 = requirePresent(panels[2]);
    const panel1Scroll = requiredElement<HTMLElement>(panel1, "[data-bounded-scroll]");
    const panel2Scroll = requiredElement<HTMLElement>(panel2, "[data-bounded-scroll]");
    const panel3Scroll = requiredElement<HTMLElement>(panel3, "[data-bounded-scroll]");

    // Section logical owner vs physical panel slot preserved.
    const s1Layer = requiredLayer(fixture.section1LayerAId);
    const s2Layer = requiredLayer(fixture.section2LayerAId);
    const s3LayerA = requiredLayer(fixture.section3LayerAId);
    const s3LayerB = requiredLayer(fixture.section3LayerBId);
    expect(s1Layer.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expect(s1Layer.closest('[data-slot="accordion-section-panel"]')).toBe(panel1);
    expect(s2Layer.getAttribute("data-layer-owner-id")).toBe(fixture.section2Id);
    expect(s2Layer.closest('[data-slot="accordion-section-panel"]')).toBe(panel2);
    expect(s3LayerA.getAttribute("data-layer-owner-id")).toBe(fixture.section3Id);
    expect(s3LayerB.getAttribute("data-layer-owner-id")).toBe(fixture.section3Id);

    // Multiple open panels (Section 1 & Section 2 open, Section 3 closed) stay within bounded Region height.
    expect(panel1.hidden).toBe(false);
    expect(panel2.hidden).toBe(false);
    expect(panel3.hidden).toBe(true);
    expect(accordionRoot.getBoundingClientRect().height).toBeCloseTo(regionRect.height, 0);
    expect(panel1.getBoundingClientRect().height).toBeGreaterThan(60);
    expect(panel2.getBoundingClientRect().height).toBeGreaterThan(60);

    // Panel 1 (long text, even with verticalPosition="bottom" on section) stays top-aligned and scrollable.
    const panel1FirstP = requiredElement<HTMLElement>(panel1Scroll, "p");
    const panel1ScrollRect = panel1Scroll.getBoundingClientRect();
    const panel1FirstOffset = panel1FirstP.getBoundingClientRect().top - panel1ScrollRect.top;
    const panel1OverflowY = getComputedStyle(panel1Scroll).overflowY;

    // Panel 2 contains a fill-capable Grid inside its Layer:
    // Terminal scroll rules MUST keep Panel 2 scrollable (overflowY="auto") and Grid NOT data-bounded-placement="fill".
    const gridInAccordion = requiredElement<HTMLElement>(panel2Scroll, '[data-node="grid"]');
    const gridInAccordionCell = requiredElement<HTMLElement>(gridInAccordion, '[data-node="cell"]');
    const panel2OverflowY = getComputedStyle(panel2Scroll).overflowY;
    const gridBoundedPlacement = gridInAccordion.getAttribute("data-bounded-placement");
    const cellContainerType = getComputedStyle(gridInAccordionCell).containerType;

    console.info(
      "BOUNDED_ACCORDION_TERMINAL_MEASUREMENTS",
      JSON.stringify({
        regionHeight: Math.round(regionRect.height),
        accordionHeight: Math.round(accordionRoot.getBoundingClientRect().height),
        panel1Height: Math.round(panel1.getBoundingClientRect().height),
        panel1OverflowY,
        panel1FirstOffset: Math.round(panel1FirstOffset),
        panel1ScrollHeight: panel1Scroll.scrollHeight,
        panel1ClientHeight: panel1Scroll.clientHeight,
        panel2Height: Math.round(panel2.getBoundingClientRect().height),
        panel2OverflowY,
        panel2ScrollHeight: panel2Scroll.scrollHeight,
        panel2ClientHeight: panel2Scroll.clientHeight,
        gridBoundedPlacement,
        gridHeight: Math.round(gridInAccordion.getBoundingClientRect().height),
        cellContainerType,
      }),
    );

    expect(panel1OverflowY).toBe("auto");
    expect(panel1Scroll.scrollHeight).toBeGreaterThan(panel1Scroll.clientHeight);
    expect(panel1FirstOffset).toBeGreaterThanOrEqual(0);
    expect(panel1FirstOffset).toBeLessThanOrEqual(24);

    expect(panel2OverflowY).toBe("auto");
    expect(gridBoundedPlacement).toBeNull();
    expect(cellContainerType).toBe("normal");
    expect(panel2Scroll.scrollHeight).toBeGreaterThan(panel2Scroll.clientHeight);

    panel2Scroll.scrollTop = 90;
    await nextFrame();
    expect(panel2Scroll.scrollTop).toBeGreaterThan(0);

    // Closed panel replacement: play past 600ms to the 800ms manual hold while Section 3 is closed ->
    // replaces 3A -> 3B without opening Section 3 and enables learner interaction at the hold.
    const thirdTrigger = requiredAccordionTrigger("Section Three");
    expect(thirdTrigger).toHaveAttribute("aria-expanded", "false");
    expectExclusiveLayer(s3LayerA, s3LayerB);

    const started = await composition.presentationControls.play();
    if (started.isErr())
      throw new Error(`Expected Accordion playback to start: ${started.error.reason}`);
    await waitForCondition(() => {
      const snapshot = composition.presentationControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 800;
    });
    expect(thirdTrigger).toHaveAttribute("aria-expanded", "false");
    expect(panel3.hidden).toBe(true);
    expectExclusiveLayer(s3LayerB, s3LayerA);
    // Open panels 1 and 2 stayed open and unaffected.
    expect(panel1.hidden).toBe(false);
    expect(panel2.hidden).toBe(false);

    // Opening Section 3 via real trigger reveals replaced Layer 3B while keeping Sections 1 & 2 open (allowMultiple=true).
    await userEvent.click(thirdTrigger);
    await waitForCondition(() => thirdTrigger.getAttribute("aria-expanded") === "true");
    expect(panel1.hidden).toBe(false);
    expect(panel2.hidden).toBe(false);
    expect(panel3.hidden).toBe(false);
    expectExclusiveLayer(s3LayerB, s3LayerA);
    expect(s3LayerB.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(getComputedStyle(panel3Scroll).overflowY).toBe("auto");
    expect(accordionRoot.getBoundingClientRect().height).toBeCloseTo(regionRect.height, 0);
  });

  it("keeps populated nested Tabs, Accordion, and Paginated layouts inside bounded Accordion terminal-scroll panel Layers intrinsic without fill takeover", async () => {
    const fixture = createBoundedAccordionNestedLayoutsFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.tabsPanelLayerId,
    );
    const composition = requiredPresentationComposition();
    const started = await composition.presentationControls.play();
    if (started.isErr()) {
      throw new Error(`Expected nested Accordion playback to start: ${started.error.reason}`);
    }
    await waitForCondition(() => composition.presentationControls.getSnapshot().phase === "held");
    await nextFrame();

    const regionScroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const regionRect = regionScroll.getBoundingClientRect();
    const outerAccordionFrame = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="layout"][data-id="${fixture.outerAccordionId}"]`,
    );
    expect(outerAccordionFrame).toHaveAttribute("data-bounded-placement", "fill");

    const cases = [
      {
        name: "tabs",
        sectionId: fixture.tabsSectionId,
        layoutId: fixture.nestedTabsId,
        rootSelector: ".sc-course-tabs",
        panelScrollSelector: '.sc-course-tabs__panel[data-state="active"] [data-bounded-scroll]',
        shortTriggerSelector: '[role="tab"]:nth-of-type(2)',
        shortSwitchControl: (frame: HTMLElement) =>
          Array.from(frame.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((btn) =>
            btn.textContent?.includes("Short Tab"),
          ) ?? null,
      },
      {
        name: "accordion",
        sectionId: fixture.accordionSectionId,
        layoutId: fixture.nestedAccordionId,
        rootSelector: ".sc-course-accordion",
        panelScrollSelector: "[data-scaffold-accordion-panel]:not([hidden]) [data-bounded-scroll]",
        shortSwitchControl: (frame: HTMLElement) =>
          Array.from(
            frame.querySelectorAll<HTMLButtonElement>("[data-scaffold-accordion-trigger]"),
          ).find((btn) => btn.getAttribute("aria-label") === "Inner Tall Item") ?? null,
      },
      {
        name: "paginated",
        sectionId: fixture.paginatedSectionId,
        layoutId: fixture.nestedPaginatedId,
        rootSelector: ".sc-course-paginated",
        panelScrollSelector:
          '.sc-course-paginated__panel[data-state="active"] [data-bounded-scroll]',
        shortSwitchControl: (frame: HTMLElement) =>
          frame.querySelectorAll<HTMLButtonElement>(".sc-course-paginated__page")[1] ?? null,
      },
    ] as const;

    const measurements: Record<string, unknown> = {
      regionHeight: Math.round(regionRect.height),
    };

    for (const testCase of cases) {
      const outerSection = requiredElement<HTMLElement>(
        outerAccordionFrame,
        `[data-node="section"][data-id="${testCase.sectionId}"]`,
      );
      const outerPanelScroll = requiredElement<HTMLElement>(
        outerSection,
        '[data-scaffold-accordion-panel] > [data-bounded-scroll-frame] > [data-bounded-scroll="terminal"]',
      );
      const nestedFrame = requiredElement<HTMLElement>(
        outerPanelScroll,
        `[data-node="layout"][data-id="${testCase.layoutId}"]`,
      );
      const nestedRoot = requiredElement<HTMLElement>(nestedFrame, testCase.rootSelector);
      const innerPanelScroll = requiredElement<HTMLElement>(
        nestedRoot,
        testCase.panelScrollSelector,
      );

      const boundedPlacement = nestedFrame.getAttribute("data-bounded-placement");
      const nestedRootStyle = getComputedStyle(nestedRoot);
      const nestedRootHeight = nestedRoot.getBoundingClientRect().height;
      const outerPanelOverflowY = getComputedStyle(outerPanelScroll).overflowY;
      const outerPanelScrollHeight = outerPanelScroll.scrollHeight;
      const outerPanelClientHeight = outerPanelScroll.clientHeight;
      const innerScrollHeight = innerPanelScroll.scrollHeight;
      const innerClientHeight = innerPanelScroll.clientHeight;

      measurements[testCase.name] = {
        boundedPlacement,
        nestedRootOverflowY: nestedRootStyle.overflowY,
        nestedRootHeight: Math.round(nestedRootHeight),
        outerPanelOverflowY,
        outerPanelScrollHeight,
        outerPanelClientHeight,
        innerScrollHeight,
        innerClientHeight,
      };
    }

    console.info("BOUNDED_ACCORDION_NESTED_LAYOUTS_MEASUREMENTS", JSON.stringify(measurements));

    for (const testCase of cases) {
      const outerSection = requiredElement<HTMLElement>(
        outerAccordionFrame,
        `[data-node="section"][data-id="${testCase.sectionId}"]`,
      );
      const outerPanelScroll = requiredElement<HTMLElement>(
        outerSection,
        '[data-scaffold-accordion-panel] > [data-bounded-scroll-frame] > [data-bounded-scroll="terminal"]',
      );
      const nestedFrame = requiredElement<HTMLElement>(
        outerPanelScroll,
        `[data-node="layout"][data-id="${testCase.layoutId}"]`,
      );
      const nestedRoot = requiredElement<HTMLElement>(nestedFrame, testCase.rootSelector);
      const innerPanelScroll = requiredElement<HTMLElement>(
        nestedRoot,
        testCase.panelScrollSelector,
      );

      // Fill placement MUST be omitted inside bounded Accordion terminal-scroll panel Layers.
      expect(nestedFrame.getAttribute("data-bounded-placement")).toBeNull();
      // Nested layout MUST NOT take 100cqh / overflow:hidden; it sizes intrinsically to its full content.
      expect(getComputedStyle(nestedRoot).overflowY).not.toBe("hidden");
      expect(nestedRoot.getBoundingClientRect().height).toBeGreaterThan(regionRect.height + 100);
      expect(innerPanelScroll.scrollHeight).toBeLessThanOrEqual(innerPanelScroll.clientHeight + 2);

      // Outer Accordion panel owns terminal scrolling across the full intrinsic nested layout.
      expect(getComputedStyle(outerPanelScroll).overflowY).toBe("auto");
      expect(outerPanelScroll.scrollHeight).toBeGreaterThan(regionRect.height + 100);
      expect(outerPanelScroll.scrollHeight).toBeGreaterThan(outerPanelScroll.clientHeight + 300);

      outerPanelScroll.scrollTop = outerPanelScroll.scrollHeight - outerPanelScroll.clientHeight;
      await nextFrame();
      expect(outerPanelScroll.scrollTop).toBeGreaterThan(300);
      const paragraphs = nestedRoot.querySelectorAll<HTMLElement>("p");
      const lastParagraph = paragraphs[paragraphs.length - 1];
      if (!lastParagraph) throw new Error(`Missing paragraphs inside nested ${testCase.name}.`);
      expect(lastParagraph.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        outerPanelScroll.getBoundingClientRect().bottom + 2,
      );
      outerPanelScroll.scrollTop = 0;
      await nextFrame();

      // Switching to a short section/collapsing shrinks intrinsically well below Region height (not stuck at 100cqh).
      const switchControl = testCase.shortSwitchControl(nestedFrame);
      if (!switchControl) throw new Error(`Missing short switch control for ${testCase.name}.`);
      await userEvent.click(switchControl);
      await nextFrame();
      await nextFrame();
      expect(nestedRoot.getBoundingClientRect().height).toBeLessThan(regionRect.height - 150);
    }
  });

  it("validates no direct Grid-in-Cell and no mixed Grid/paragraph root siblings against the runtime schema", async () => {
    const valid = createGridCellsFixture();
    const { editor } = await mountSlideshow(
      valid.content,
      valid.surfaceId,
      valid.configuration,
      valid.leftLayerAId,
    );
    const schema = editor.schema;
    const blockDefinitions = runtimeComposition.capabilities.blocks.registry;
    const layoutDefinitions = runtimeComposition.capabilities.layouts.registry;

    const gridInCellDoc = schema.nodeFromJSON(createInvalidGridInCellDoc().gridInCell);
    const gridInCellDiagnostics = validateLayerContext({
      document: gridInCellDoc,
      blockDefinitions,
      layoutDefinitions,
    });
    expect(gridInCellDiagnostics).toContainEqual(
      expect.objectContaining({
        reason: "layer-content-incompatible",
        contentType: "grid",
        rule: "grid-not-allowed-in-cell",
      }),
    );

    const mixedDoc = schema.nodeFromJSON(createInvalidMixedGridParagraphDoc().mixedSibling);
    const mixedDiagnostics = validateLayerContext({
      document: mixedDoc,
      blockDefinitions,
      layoutDefinitions,
    });
    expect(mixedDiagnostics).toContainEqual(
      expect.objectContaining({
        reason: "layer-content-incompatible",
        contentType: "grid",
        rule: "fill-occupant-must-be-exclusive",
      }),
    );
  });

  it("reserves geometry for withheld rich text and media while remaining genuinely responsive across narrow and wide resizes", async () => {
    const fixture = createResponsiveMediaFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.leftLayerId,
    );
    const composition = requiredPresentationComposition();

    const canvas = requiredElement<HTMLElement>(
      requirePresent(host),
      ".sc-slideshow-player__canvas",
    );
    const leftCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${fixture.leftCellId}"]`,
    );
    const rightCell = requiredElement<HTMLElement>(
      requirePresent(host),
      `[data-node="cell"][data-id="${fixture.rightCellId}"]`,
    );
    const leftScroll = requiredElement<HTMLElement>(leftCell, "[data-bounded-scroll]");
    const rightScroll = requiredElement<HTMLElement>(rightCell, "[data-bounded-scroll]");
    const withheldCallout = requiredTarget(fixture.leftCalloutId);
    const leftAnchorParagraph = requiredElement<HTMLElement>(
      leftCell,
      `[data-id="${fixture.leftAnchorId}"]`,
    );
    const withheldImageBlock = requiredTarget(fixture.rightImageId);
    const rightAnchorParagraph = requiredElement<HTMLElement>(
      rightCell,
      `[data-id="${fixture.rightAnchorId}"]`,
    );

    await waitForCondition(() => {
      const img = withheldImageBlock.querySelector<HTMLImageElement>("img");
      return img !== null && img.complete && img.naturalWidth === 640;
    });
    const rightImageEl = requiredElement<HTMLImageElement>(withheldImageBlock, "img");
    await nextFrame();

    // Helper to measure genuine layout metrics at a given stage/host width.
    const measureAtWidth = async (widthPx: number, heightPx: number) => {
      requirePresent(host).style.width = `${widthPx}px`;
      requirePresent(host).style.height = `${heightPx}px`;
      canvas.style.width = `${widthPx}px`;
      canvas.style.height = `${heightPx}px`;
      await nextFrame();
      await nextFrame();
      const leftScrollRect = leftScroll.getBoundingClientRect();
      const rightScrollRect = rightScroll.getBoundingClientRect();
      return {
        leftCellWidth: leftCell.getBoundingClientRect().width,
        rightCellWidth: rightCell.getBoundingClientRect().width,
        calloutHeight: withheldCallout.getBoundingClientRect().height,
        leftAnchorOffset: leftAnchorParagraph.getBoundingClientRect().top - leftScrollRect.top,
        imageWidth: rightImageEl.getBoundingClientRect().width,
        imageHeight: rightImageEl.getBoundingClientRect().height,
        rightAnchorOffset: rightAnchorParagraph.getBoundingClientRect().top - rightScrollRect.top,
      };
    };

    // 1. Wide (1024x576) while withheld (t=0): withheld callout & media reserve real non-zero geometry.
    expect(withheldCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(withheldImageBlock).toHaveAttribute("data-presentation-availability", "withheld");
    const wideWithheld = await measureAtWidth(1024, 576);
    expect(wideWithheld.calloutHeight).toBeGreaterThan(40);
    expect(wideWithheld.imageWidth).toBeGreaterThan(400);
    expect(wideWithheld.imageHeight).toBeGreaterThan(200);
    expect(wideWithheld.imageWidth / wideWithheld.imageHeight).toBeCloseTo(16 / 9, 1);

    // 2. Narrow (560x576) while STILL withheld: genuine layout resize shrinks cell widths, wraps text taller, and shrinks media proportionally!
    const narrowWithheld = await measureAtWidth(560, 576);
    expect(narrowWithheld.leftCellWidth).toBeLessThan(wideWithheld.leftCellWidth * 0.65);
    expect(narrowWithheld.rightCellWidth).toBeLessThan(wideWithheld.rightCellWidth * 0.65);
    expect(narrowWithheld.calloutHeight).toBeGreaterThan(wideWithheld.calloutHeight + 10);
    expect(narrowWithheld.imageWidth).toBeLessThan(wideWithheld.imageWidth * 0.65);
    expect(narrowWithheld.imageHeight).toBeLessThan(wideWithheld.imageHeight * 0.65);
    expect(narrowWithheld.imageWidth / narrowWithheld.imageHeight).toBeCloseTo(16 / 9, 1);

    // 3. Reveal at narrow width (seek to 800ms): ZERO layout jump vs narrowWithheld!
    await expectAppliedSeek(composition, 800);
    expect(withheldCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(withheldImageBlock).toHaveAttribute("data-presentation-availability", "available");
    const narrowRevealed = await measureAtWidth(560, 576);
    expect(narrowRevealed.calloutHeight).toBeCloseTo(narrowWithheld.calloutHeight, 0);
    expect(narrowRevealed.leftAnchorOffset).toBeCloseTo(narrowWithheld.leftAnchorOffset, 0);
    expect(narrowRevealed.imageWidth).toBeCloseTo(narrowWithheld.imageWidth, 0);
    expect(narrowRevealed.imageHeight).toBeCloseTo(narrowWithheld.imageHeight, 0);
    expect(narrowRevealed.rightAnchorOffset).toBeCloseTo(narrowWithheld.rightAnchorOffset, 0);

    // 4. Resize back to wide (1024x576) while revealed: returns cleanly to wide responsive geometry!
    const wideRevealed = await measureAtWidth(1024, 576);
    expect(wideRevealed.calloutHeight).toBeCloseTo(wideWithheld.calloutHeight, 0);
    expect(wideRevealed.leftAnchorOffset).toBeCloseTo(wideWithheld.leftAnchorOffset, 0);
    expect(wideRevealed.imageWidth).toBeCloseTo(wideWithheld.imageWidth, 0);
    expect(wideRevealed.imageHeight).toBeCloseTo(wideWithheld.imageHeight, 0);
    expect(wideRevealed.rightAnchorOffset).toBeCloseTo(wideWithheld.rightAnchorOffset, 0);

    console.info(
      "RESPONSIVE_RESIZE_MEASUREMENTS",
      JSON.stringify({
        wideWithheld: roundMetrics(wideWithheld),
        narrowWithheld: roundMetrics(narrowWithheld),
        narrowRevealed: roundMetrics(narrowRevealed),
        wideRevealed: roundMetrics(wideRevealed),
      }),
    );
  });

  it("compiles and plays a published Grid Cell Layer slideshow end-to-end through ScaffoldLearnerApp", async () => {
    const fixture = createGridCellsFixture();
    host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
    document.body.append(host);
    root = createRoot(host);

    root.render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "published-grid-cell-layers",
          title: "Published Grid Cell Layers",
          mode: "slideshow",
          publication: { status: "supported", learnerContent: fixture.content },
        }}
        composition={runtimeComposition}
        services={{}}
        slideshowSizing="contained"
      />,
    );

    const playButton = () =>
      requirePresent(host).querySelector<HTMLButtonElement>(
        'button[aria-label="Play presentation"]',
      );
    const continueButton = () =>
      Array.from(requirePresent(host).querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent?.includes("Continue presentation"),
      );

    await waitForCondition(() => playButton()?.disabled === false);
    const leftLayerA = requiredLayer(fixture.leftLayerAId);
    const leftLayerB = requiredLayer(fixture.leftLayerBId);
    const rightLayerC = requiredLayer(fixture.rightLayerCId);
    const rightLayerD = requiredLayer(fixture.rightLayerDId);

    expectExclusiveLayer(leftLayerA, leftLayerB);
    expectExclusiveLayer(rightLayerC, rightLayerD);

    requirePresent(playButton()).focus();
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => continueButton());

    const composition = requiredPresentationComposition();
    expect(composition.presentationControls.getSnapshot()).toMatchObject({
      phase: "held",
      position: { timeMs: 1_000, side: "before-actions" },
    });
    expectExclusiveLayer(leftLayerA, leftLayerB);
    expectExclusiveLayer(rightLayerC, rightLayerD);

    await userEvent.click(requirePresent(continueButton()));
    await waitForCondition(() => {
      const snapshot = composition.presentationControls.getSnapshot();
      return (
        snapshot.phase === "held" && snapshot.position.timeMs === 1_600 && Boolean(continueButton())
      );
    });
    expect(composition.presentationControls.getSnapshot().position).toEqual({
      timeMs: 1_600,
      side: "after-actions",
    });
    expectExclusiveLayer(leftLayerA, leftLayerB);
    expectExclusiveLayer(rightLayerD, rightLayerC);

    await userEvent.click(requirePresent(continueButton()));
    await waitForCondition(
      () => composition.presentationControls.getSnapshot().phase === "completed",
    );
  });
});

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

function createGridCellsFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const leftCellId = createEmbeddedNodeId();
  const rightCellId = createEmbeddedNodeId();
  const leftLayerAId = createEmbeddedNodeId();
  const leftLayerBId = createEmbeddedNodeId();
  const rightLayerCId = createEmbeddedNodeId();
  const rightLayerDId = createEmbeddedNodeId();
  const leftACalloutId = createEmbeddedNodeId();
  const leftAChecklistId = createEmbeddedNodeId();
  const leftBCalloutId = createEmbeddedNodeId();
  const rightCCalloutId = createEmbeddedNodeId();
  const rightDCalloutId = createEmbeddedNodeId();

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 2_000,
        layerTracks: [
          {
            ownerId: leftCellId,
            initialLayerId: leftLayerAId,
            switches: [
              { id: createEmbeddedDataId(), atMs: 1_000, layerId: leftLayerBId },
              { id: createEmbeddedDataId(), atMs: 1_600, layerId: leftLayerAId },
            ],
          },
          {
            ownerId: rightCellId,
            initialLayerId: rightLayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: rightLayerDId }],
          },
        ],
        actions: [
          revealAction(leftACalloutId, 150, 200),
          revealAction(rightCCalloutId, 450, 200),
          waitAction(1_000, "before-actions"),
          revealAction(leftBCalloutId, 1_100, 150),
          revealAction(rightDCalloutId, 1_150, 150),
          waitAction(1_600, "after-actions"),
        ],
      },
    ],
  };

  const gridNode: JSONContent = {
    type: "grid",
    attrs: { id: gridId, columnWidths: [1, 2] },
    content: [
      {
        type: "cell",
        attrs: { id: leftCellId, verticalPosition: "top" },
        content: [
          createLayerWithContent(
            [
              callout(leftACalloutId, "Left A Callout", "Independent left reveal."),
              checklist(leftAChecklistId, "Left A check item"),
              ...overflowParagraphs("Left Cell Layer A", 12),
            ],
            { createId: () => leftLayerAId },
          ),
          createLayerWithContent(
            [
              callout(leftBCalloutId, "Left B Callout", "Replaced left Layer B."),
              ...overflowParagraphs("Left Cell Layer B", 6),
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
              callout(rightCCalloutId, "Right C Callout", "Independent right reveal."),
              ...overflowParagraphs("Right Cell Layer C", 16),
            ],
            { createId: () => rightLayerCId },
          ),
          createLayerWithContent(
            [
              callout(rightDCalloutId, "Right D Callout", "Replaced right Layer D."),
              ...overflowParagraphs("Right Cell Layer D", 8),
            ],
            { createId: () => rightLayerDId },
          ),
        ],
      },
    ],
  };

  const content = buildSlideshowDocument({
    surfaceId,
    title: "Grid Cell Layers",
    regionId,
    regionLayers: [createLayerWithContent([gridNode], { createId: () => regionLayerId })],
    configuration,
  });

  return {
    surfaceId,
    regionId,
    regionLayerId,
    gridId,
    leftCellId,
    rightCellId,
    leftLayerAId,
    leftLayerBId,
    rightLayerCId,
    rightLayerDId,
    leftACalloutId,
    leftAChecklistId,
    leftBCalloutId,
    rightCCalloutId,
    rightDCalloutId,
    configuration,
    content,
  };
}

function createNestedLayoutAndHiddenFillFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerFlowId = createEmbeddedNodeId();
  const regionLayerTabsId = createEmbeddedNodeId();
  const tabsId = createEmbeddedNodeId();
  const tab1Id = createEmbeddedNodeId();
  const tab2Id = createEmbeddedNodeId();
  const tab1LayerFlowId = createEmbeddedNodeId();
  const tab1LayerGridId = createEmbeddedNodeId();
  const tab2LayerId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const leftCellId = createEmbeddedNodeId();
  const rightCellId = createEmbeddedNodeId();
  const cellLayerAId = createEmbeddedNodeId();
  const cellLayerBId = createEmbeddedNodeId();
  const rightCellLayerId = createEmbeddedNodeId();
  const rightCellHiddenLayoutLayerId = createEmbeddedNodeId();
  const rightCellTabsId = createEmbeddedNodeId();
  const tab2InnerAccordionId = createEmbeddedNodeId();
  const cellACalloutId = createEmbeddedNodeId();
  const cellBCalloutId = createEmbeddedNodeId();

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
              { id: createEmbeddedDataId(), atMs: 400, layerId: regionLayerTabsId },
              { id: createEmbeddedDataId(), atMs: 1_200, layerId: regionLayerFlowId },
            ],
          },
          {
            ownerId: tab1Id,
            initialLayerId: tab1LayerFlowId,
            switches: [{ id: createEmbeddedDataId(), atMs: 800, layerId: tab1LayerGridId }],
          },
          {
            ownerId: leftCellId,
            initialLayerId: cellLayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_200, layerId: cellLayerBId }],
          },
          {
            ownerId: rightCellId,
            initialLayerId: rightCellLayerId,
            switches: [
              { id: createEmbeddedDataId(), atMs: 1_050, layerId: rightCellHiddenLayoutLayerId },
            ],
          },
        ],
        actions: [revealAction(cellACalloutId, 820, 50), revealAction(cellBCalloutId, 1_210, 50)],
      },
    ],
  };

  const nestedGrid: JSONContent = {
    type: "grid",
    attrs: { id: gridId, columnWidths: [1, 2] },
    content: [
      {
        type: "cell",
        attrs: { id: leftCellId, verticalPosition: "top" },
        content: [
          createLayerWithContent(
            [callout(cellACalloutId, "Nested Cell A", "Visible inside Tab 1 Grid.")],
            { createId: () => cellLayerAId },
          ),
          createLayerWithContent(
            [callout(cellBCalloutId, "Nested Cell B", "Switched simultaneously with parent hide.")],
            { createId: () => cellLayerBId },
          ),
        ],
      },
      {
        type: "cell",
        attrs: { id: rightCellId, verticalPosition: "top" },
        content: [
          createLayerWithContent(overflowParagraphs("Nested Grid Right Cell", 14), {
            createId: () => rightCellLayerId,
          }),
          createLayerWithContent(
            [
              {
                type: "layout",
                attrs: {
                  id: rightCellTabsId,
                  variant: "tabs",
                  options: { variant: "default", label: "Hidden Cell Tabs" },
                },
                content: [
                  {
                    type: "section",
                    attrs: {
                      id: createEmbeddedNodeId(),
                      role: "tab-panel",
                      options: { label: "Hidden Inner Tab" },
                    },
                    content: [
                      createLayerWithContent(overflowParagraphs("Hidden Cell Tabs Body", 12)),
                    ],
                  },
                ],
              },
            ],
            { createId: () => rightCellHiddenLayoutLayerId },
          ),
        ],
      },
    ],
  };

  const tabsLayout: JSONContent = {
    type: "layout",
    attrs: {
      id: tabsId,
      variant: "tabs",
      options: { variant: "default", label: "Nested Tabs" },
    },
    content: [
      {
        type: "section",
        attrs: { id: tab1Id, role: "tab-panel", options: { label: "Overview" } },
        content: [
          createLayerWithContent(overflowParagraphs("Tab 1 ordinary scrollable flow", 20), {
            createId: () => tab1LayerFlowId,
          }),
          createLayerWithContent([nestedGrid], { createId: () => tab1LayerGridId }),
        ],
      },
      {
        type: "section",
        attrs: { id: tab2Id, role: "tab-panel", options: { label: "Details" } },
        content: [
          createLayerWithContent(
            [
              {
                type: "layout",
                attrs: {
                  id: tab2InnerAccordionId,
                  variant: accordionLayoutDefinition.id,
                  options: {
                    variant: "default",
                    label: "Tab 2 Inner Accordion",
                    allowMultiple: false,
                  },
                },
                content: [
                  accordionSection(createEmbeddedNodeId(), "Nested Accordion Item", true, [
                    createLayerWithContent(overflowParagraphs("Whole Layout inside Tab Layer", 14)),
                  ]),
                ],
              },
            ],
            { createId: () => tab2LayerId },
          ),
        ],
      },
    ],
  };

  const content = buildSlideshowDocument({
    surfaceId,
    title: "Nested Layout and Hidden Fill",
    regionId,
    regionLayers: [
      createLayerWithContent(overflowParagraphs("Region ordinary scrollable text", 24), {
        createId: () => regionLayerFlowId,
      }),
      createLayerWithContent([tabsLayout], { createId: () => regionLayerTabsId }),
    ],
    configuration,
  });

  return {
    surfaceId,
    regionId,
    regionLayerFlowId,
    regionLayerTabsId,
    tabsId,
    tab1Id,
    tab2Id,
    tab1LayerFlowId,
    tab1LayerGridId,
    gridId,
    leftCellId,
    rightCellId,
    cellLayerAId,
    cellLayerBId,
    rightCellLayerId,
    rightCellHiddenLayoutLayerId,
    rightCellTabsId,
    tab2InnerAccordionId,
    cellACalloutId,
    cellBCalloutId,
    configuration,
    content,
  };
}

function createBoundedAccordionTerminalFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const layoutId = createEmbeddedNodeId();
  const section1Id = createEmbeddedNodeId();
  const section2Id = createEmbeddedNodeId();
  const section3Id = createEmbeddedNodeId();
  const section1LayerAId = createEmbeddedNodeId();
  const section2LayerAId = createEmbeddedNodeId();
  const section3LayerAId = createEmbeddedNodeId();
  const section3LayerBId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const cell1Id = createEmbeddedNodeId();
  const cell2Id = createEmbeddedNodeId();

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_200,
        layerTracks: [
          {
            ownerId: section3Id,
            initialLayerId: section3LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 600, layerId: section3LayerBId }],
          },
        ],
        actions: [waitAction(800, "after-actions")],
      },
    ],
  };

  const gridInsideAccordion: JSONContent = {
    type: "grid",
    attrs: { id: gridId, columnWidths: [1, 1] },
    content: [
      {
        type: "cell",
        attrs: { id: cell1Id, verticalPosition: "top" },
        content: [createLayerWithContent(overflowParagraphs("Accordion Grid Left Column", 10))],
      },
      {
        type: "cell",
        attrs: { id: cell2Id, verticalPosition: "top" },
        content: [createLayerWithContent(overflowParagraphs("Accordion Grid Right Column", 10))],
      },
    ],
  };

  const accordion: JSONContent = {
    type: "layout",
    attrs: {
      id: layoutId,
      variant: accordionLayoutDefinition.id,
      options: { variant: "default", label: "Bounded Accordion", allowMultiple: true },
    },
    content: [
      accordionSection(
        section1Id,
        "Section One",
        true,
        [
          createLayerWithContent(overflowParagraphs("Accordion Panel One Long Flow", 16), {
            createId: () => section1LayerAId,
          }),
        ],
        "bottom",
      ),
      accordionSection(section2Id, "Section Two", true, [
        createLayerWithContent([gridInsideAccordion], { createId: () => section2LayerAId }),
      ]),
      accordionSection(section3Id, "Section Three", false, [
        createLayerWithContent([paragraph("Closed panel initial Layer 3A")], {
          createId: () => section3LayerAId,
        }),
        createLayerWithContent(overflowParagraphs("Closed panel replaced Layer 3B", 12), {
          createId: () => section3LayerBId,
        }),
      ]),
    ],
  };

  const content = buildSlideshowDocument({
    surfaceId,
    title: "Bounded Accordion Terminal Scroll",
    regionId,
    regionLayers: [createLayerWithContent([accordion], { createId: () => regionLayerId })],
    configuration,
  });

  return {
    surfaceId,
    regionId,
    layoutId,
    section1Id,
    section2Id,
    section3Id,
    section1LayerAId,
    section2LayerAId,
    section3LayerAId,
    section3LayerBId,
    gridId,
    configuration,
    content,
  };
}

function createBoundedAccordionNestedLayoutsFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const outerAccordionId = createEmbeddedNodeId();
  const tabsSectionId = createEmbeddedNodeId();
  const accordionSectionId = createEmbeddedNodeId();
  const paginatedSectionId = createEmbeddedNodeId();
  const tabsPanelLayerId = createEmbeddedNodeId();
  const accordionPanelLayerId = createEmbeddedNodeId();
  const paginatedPanelLayerId = createEmbeddedNodeId();
  const nestedTabsId = createEmbeddedNodeId();
  const nestedAccordionId = createEmbeddedNodeId();
  const nestedPaginatedId = createEmbeddedNodeId();

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 100,
        layerTracks: [],
        actions: [waitAction(0, "after-actions")],
      },
    ],
  };

  const nestedTabs: JSONContent = {
    type: "layout",
    attrs: {
      id: nestedTabsId,
      variant: "tabs",
      options: { variant: "default", label: "Nested Accordion Tabs" },
    },
    content: [
      {
        type: "section",
        attrs: {
          id: createEmbeddedNodeId(),
          role: "tab-panel",
          verticalPosition: "top",
          options: { label: "Tall Tab" },
        },
        content: [createLayerWithContent(overflowParagraphs("Nested Tabs in Accordion", 14))],
      },
      {
        type: "section",
        attrs: {
          id: createEmbeddedNodeId(),
          role: "tab-panel",
          verticalPosition: "top",
          options: { label: "Short Tab" },
        },
        content: [createLayerWithContent([paragraph("Short nested tab body.")])],
      },
    ],
  };

  const nestedAccordion: JSONContent = {
    type: "layout",
    attrs: {
      id: nestedAccordionId,
      variant: accordionLayoutDefinition.id,
      options: { variant: "default", label: "Nested Inner Accordion", allowMultiple: true },
    },
    content: [
      accordionSection(createEmbeddedNodeId(), "Inner Tall Item", true, [
        createLayerWithContent(overflowParagraphs("Nested Accordion in Accordion", 14)),
      ]),
      accordionSection(createEmbeddedNodeId(), "Inner Closed Item", false, [
        createLayerWithContent([paragraph("Short inner accordion body.")]),
      ]),
    ],
  };

  const nestedPaginated: JSONContent = {
    type: "layout",
    attrs: {
      id: nestedPaginatedId,
      variant: "paginated",
    },
    content: [
      {
        type: "section",
        attrs: {
          id: createEmbeddedNodeId(),
          role: "page",
          verticalPosition: "top",
          options: { label: "Tall Page" },
        },
        content: [createLayerWithContent(overflowParagraphs("Nested Paginated in Accordion", 14))],
      },
      {
        type: "section",
        attrs: {
          id: createEmbeddedNodeId(),
          role: "page",
          verticalPosition: "top",
          options: { label: "Short Page" },
        },
        content: [createLayerWithContent([paragraph("Short nested page body.")])],
      },
    ],
  };

  const outerAccordion: JSONContent = {
    type: "layout",
    attrs: {
      id: outerAccordionId,
      variant: accordionLayoutDefinition.id,
      options: {
        variant: "default",
        label: "Outer Bounded Accordion With Nested Layouts",
        allowMultiple: true,
      },
    },
    content: [
      accordionSection(tabsSectionId, "Nested Tabs Panel", true, [
        createLayerWithContent([nestedTabs], { createId: () => tabsPanelLayerId }),
      ]),
      accordionSection(accordionSectionId, "Nested Accordion Panel", true, [
        createLayerWithContent([nestedAccordion], { createId: () => accordionPanelLayerId }),
      ]),
      accordionSection(paginatedSectionId, "Nested Paginated Panel", true, [
        createLayerWithContent([nestedPaginated], { createId: () => paginatedPanelLayerId }),
      ]),
    ],
  };

  const content = buildSlideshowDocument({
    surfaceId,
    title: "Bounded Accordion Nested Fill-Capable Layouts",
    regionId,
    regionLayers: [createLayerWithContent([outerAccordion], { createId: () => regionLayerId })],
    configuration,
  });

  return {
    surfaceId,
    regionId,
    outerAccordionId,
    tabsSectionId,
    accordionSectionId,
    paginatedSectionId,
    tabsPanelLayerId,
    accordionPanelLayerId,
    paginatedPanelLayerId,
    nestedTabsId,
    nestedAccordionId,
    nestedPaginatedId,
    configuration,
    content,
  };
}

function createResponsiveMediaFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayerId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const leftCellId = createEmbeddedNodeId();
  const rightCellId = createEmbeddedNodeId();
  const leftLayerId = createEmbeddedNodeId();
  const rightLayerId = createEmbeddedNodeId();
  const leftCalloutId = createEmbeddedNodeId();
  const leftAnchorId = createEmbeddedNodeId();
  const rightImageId = createEmbeddedNodeId();
  const rightAnchorId = createEmbeddedNodeId();

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 1_200,
        layerTracks: [],
        actions: [revealAction(leftCalloutId, 500, 200), revealAction(rightImageId, 500, 200)],
      },
    ],
  };

  const gridNode: JSONContent = {
    type: "grid",
    attrs: { id: gridId, columnWidths: [1, 2] },
    content: [
      {
        type: "cell",
        attrs: { id: leftCellId, verticalPosition: "top" },
        content: [
          createLayerWithContent(
            [
              callout(
                leftCalloutId,
                "Long responsive callout heading",
                "Long rich text content that wraps cleanly onto additional lines when the container narrows and unwraps when the container widens again, while reserving exact geometry during Presentation withholding.",
              ),
              {
                type: "paragraph",
                attrs: { id: leftAnchorId },
                content: [{ type: "text", text: "Anchor paragraph beneath withheld callout." }],
              },
            ],
            { createId: () => leftLayerId },
          ),
        ],
      },
      {
        type: "cell",
        attrs: { id: rightCellId, verticalPosition: "top" },
        content: [
          createLayerWithContent(
            [
              {
                type: "image_block",
                attrs: {
                  id: rightImageId,
                  data: {
                    mode: "managed",
                    mediaId: "responsive-diagram-16x9",
                    alt: "Responsive 16 by 9 diagram",
                  },
                },
              },
              {
                type: "paragraph",
                attrs: { id: rightAnchorId },
                content: [{ type: "text", text: "Anchor paragraph beneath withheld media." }],
              },
            ],
            { createId: () => rightLayerId },
          ),
        ],
      },
    ],
  };

  const content = buildSlideshowDocument({
    surfaceId,
    title: "Responsive Rich Text and Media",
    regionId,
    regionLayers: [createLayerWithContent([gridNode], { createId: () => regionLayerId })],
    configuration,
  });

  return {
    surfaceId,
    regionId,
    gridId,
    leftCellId,
    rightCellId,
    leftLayerId,
    rightLayerId,
    leftCalloutId,
    leftAnchorId,
    rightImageId,
    rightAnchorId,
    configuration,
    content,
  };
}

function createInvalidGridInCellDoc() {
  const surfaceId = createEmbeddedNodeId();
  const regionId = createEmbeddedNodeId();
  const outerGridId = createEmbeddedNodeId();
  const outerCellId = createEmbeddedNodeId();
  const innerGridId = createEmbeddedNodeId();
  const innerCellId = createEmbeddedNodeId();

  const gridInCell = buildSlideshowDocument({
    surfaceId: surfaceId as SurfaceId,
    title: "Invalid Grid in Cell",
    regionId,
    regionLayers: [
      createLayerWithContent([
        {
          type: "grid",
          attrs: { id: outerGridId, columnWidths: [1] },
          content: [
            {
              type: "cell",
              attrs: { id: outerCellId },
              content: [
                createLayerWithContent([
                  {
                    type: "grid",
                    attrs: { id: innerGridId, columnWidths: [1] },
                    content: [
                      {
                        type: "cell",
                        attrs: { id: innerCellId },
                        content: [createLayerWithContent([paragraph("Illegal nested Grid")])],
                      },
                    ],
                  },
                ]),
              ],
            },
          ],
        },
      ]),
    ],
  });

  return { gridInCell };
}

function createInvalidMixedGridParagraphDoc() {
  const surfaceId = createEmbeddedNodeId();
  const regionId = createEmbeddedNodeId();
  const gridId = createEmbeddedNodeId();
  const cellId = createEmbeddedNodeId();

  const mixedSibling = buildSlideshowDocument({
    surfaceId: surfaceId as SurfaceId,
    title: "Invalid Mixed Grid and Paragraph",
    regionId,
    regionLayers: [
      createLayerWithContent([
        paragraph("Illegal root sibling beside Grid"),
        {
          type: "grid",
          attrs: { id: gridId, columnWidths: [1] },
          content: [
            {
              type: "cell",
              attrs: { id: cellId },
              content: [createLayerWithContent([paragraph("Cell content")])],
            },
          ],
        },
      ]),
    ],
  });

  return { mixedSibling };
}

// ---------------------------------------------------------------------------
// Mount & helper utilities
// ---------------------------------------------------------------------------

async function mountSlideshow(
  content: JSONContent,
  surfaceId: SurfaceId,
  configuration: PresentationConfigurationV1,
  initialActiveLayerId: EmbeddedNodeId,
): Promise<{ readonly editor: TiptapEditor }> {
  const structure = projectCourseStructure(content);
  if (!structure || structure.mode !== "slideshow") {
    throw new Error("Expected a projected Slideshow fixture.");
  }
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected supported runtime document, received ${readiness.status}.`);
  }

  let editor: TiptapEditor | null = null;
  let compiledTimeline: CompiledSurfacePresentationTimeline | undefined;

  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  root = createRoot(host);

  const renderPlayer = () => {
    requirePresent(root).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <ScaffoldServicesProvider
          ports={{
            media: {
              resolve: async () => INLINE_SVG_16X9,
              upload: vi.fn(),
            },
          }}
        >
          <ScaffoldArtifactIdentityProvider artifactId="slideshow-layer-nested-geometry-test">
            <LearnerActivityRuntimeProvider>
              <SlideshowPlayer
                artifactId="slideshow-layer-nested-geometry-test"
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
                onRendererReady={(readyEditor) => {
                  editor = readyEditor;
                  const semanticSource = getRuntimeSemanticDocumentSourceForEditor(readyEditor);
                  if (semanticSource.courseStructure.mode !== "slideshow") {
                    throw new Error("Expected slideshow Course Structure.");
                  }
                  const compilation = compilePresentation({
                    configuration,
                    courseStructure: semanticSource.courseStructure,
                    semanticSnapshot: semanticSource.semantics,
                    controlCapabilities: getControlCapabilityCatalogueForEditor(readyEditor),
                  });
                  if (compilation.isErr()) {
                    throw new Error(`Presentation compilation failed: ${compilation.error.reason}`);
                  }
                  const outcome = compilation.value.surfaces.find((s) => s.surfaceId === surfaceId);
                  if (outcome?.status !== "playable") {
                    throw new Error(
                      `Surface compilation blocked: ${JSON.stringify(outcome?.diagnostics ?? [])}`,
                    );
                  }
                  compiledTimeline = outcome.program;
                  renderPlayer();
                }}
              />
            </LearnerActivityRuntimeProvider>
          </ScaffoldArtifactIdentityProvider>
        </ScaffoldServicesProvider>
      </CourseThemeProvider>,
    );
  };

  renderPlayer();

  await waitForCondition(
    () =>
      editor !== null &&
      compositionProbe.current?.presentationVisualRuntime !== undefined &&
      host?.querySelector<HTMLElement>(`[data-layer-id="${initialActiveLayerId}"]`)?.dataset[
        "layerState"
      ] === "active",
  );
  await nextFrame();
  if (!editor) throw new Error("Expected runtime editor to mount.");
  return { editor };
}

function buildSlideshowDocument({
  surfaceId,
  title,
  regionId,
  regionLayers,
  configuration,
}: {
  readonly surfaceId: SurfaceId;
  readonly title: string;
  readonly regionId: EmbeddedNodeId;
  readonly regionLayers: JSONContent[];
  readonly configuration?: PresentationConfigurationV1;
}): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: title,
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  assignMissingIds(surface);
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = regionLayers;
  assignMissingIds(surface);
  if (configuration) {
    courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  }
  courseDocument.content = [courseSection, surface];
  return content;
}

function accordionSection(
  sectionId: EmbeddedNodeId,
  title: string,
  defaultOpen: boolean,
  layers: JSONContent[],
  verticalPosition: "top" | "middle" | "bottom" = "top",
): JSONContent {
  return {
    type: "section",
    attrs: {
      id: sectionId,
      role: "accordion-panel",
      verticalPosition,
      options: { defaultOpen },
    },
    content: [
      {
        type: "accordion_section_title",
        attrs: { id: createEmbeddedNodeId() },
        content: [paragraph(title)],
      },
      {
        type: "accordion_section_panel",
        attrs: { id: createEmbeddedNodeId() },
        content: layers,
      },
    ],
  };
}

function revealAction(targetId: EmbeddedNodeId, atMs: number, durationMs: number) {
  return {
    kind: "animate" as const,
    id: createEmbeddedDataId(),
    isEnabled: true,
    atMs,
    targetId,
    visual: {
      kind: "reveal" as const,
      transition: {
        kind: "fade" as const,
        durationMs,
        easing: { kind: "preset" as const, preset: "linear" as const },
      },
    },
  };
}

function waitAction(atMs: number, boundary: "before-actions" | "after-actions") {
  return {
    kind: "manual-wait" as const,
    id: createEmbeddedDataId(),
    isEnabled: true,
    atMs,
    boundary,
  };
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
    attrs: {
      id,
      data: emptyChecklistData(),
    },
    content: [
      {
        type: CHECKLIST_ITEM_NODE,
        attrs: { id: createEmbeddedNodeId(), itemId: createEmbeddedDataId() },
        content: checklistItemContent(label),
      },
    ],
  };
}

function paragraph(text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [{ type: "text", text }],
  };
}

function overflowParagraphs(prefix: string, count: number): JSONContent[] {
  return Array.from({ length: count }, (_, index) =>
    paragraph(
      `${prefix} paragraph ${index + 1}: repeated prose to ensure genuine vertical overflow inside bounded scroll lanes without forcing container expansion.`,
    ),
  );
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

function requiredPresentationComposition(): SlideshowSurfaceRuntimeComposition & {
  readonly presentationControls: NonNullable<
    SlideshowSurfaceRuntimeComposition["presentationControls"]
  >;
} {
  const current = compositionProbe.current;
  return requirePresentationControls(
    current,
    "Expected mounted slideshow presentation composition.",
  );
}

async function expectAppliedSeek(
  composition: SlideshowSurfaceRuntimeComposition,
  timeMs: number,
): Promise<void> {
  if (!composition.seek) throw new Error("Expected slideshow composition seek.");
  const result = await composition.seek(timeMs);
  if (result.isErr()) {
    throw new Error(`Expected seek(${timeMs}) to succeed: ${result.error.reason}`);
  }
  expect(result.value.kind).toBe("applied");
  await nextFrame();
}

function requiredLayer(layerId: EmbeddedNodeId): HTMLElement {
  return requiredElement<HTMLElement>(
    requirePresent(host),
    `[data-layer-id="${CSS.escape(layerId)}"]`,
  );
}

function requiredTarget(targetId: EmbeddedNodeId): HTMLElement {
  return requiredElement<HTMLElement>(
    requirePresent(host),
    `[data-presentation-target-id="${CSS.escape(targetId)}"]`,
  );
}

function requiredAccordionTrigger(label: string): HTMLButtonElement {
  const trigger = Array.from(
    requirePresent(host).querySelectorAll<HTMLButtonElement>("[data-scaffold-accordion-trigger]"),
  ).find((button) => button.getAttribute("aria-label") === label);
  if (!trigger) throw new Error(`Missing accordion trigger "${label}".`);
  return trigger;
}

function requiredElement<T extends Element>(rootNode: ParentNode, selector: string): T {
  const element = rootNode.querySelector<T>(selector);
  if (!element) throw new Error(`Missing required element matching "${selector}".`);
  return element;
}

function isDomActive(layer: HTMLElement): boolean {
  return layer.dataset["layerState"] === "active" && !layer.hidden;
}

function expectExclusiveLayer(active: HTMLElement, inactive: HTMLElement): void {
  expect(active.dataset["layerState"]).toBe("active");
  expect(active.hidden).toBe(false);
  expect(active.hasAttribute("inert")).toBe(false);
  expect(active.getAttribute("aria-hidden")).toBeNull();
  expect(inactive.dataset["layerState"]).toBe("inactive");
  expect(inactive.hidden).toBe(true);
  expect(inactive.hasAttribute("inert")).toBe(true);
  expect(inactive.getAttribute("aria-hidden")).toBe("true");
}

function roundMetrics(metrics: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(metrics).map(([key, value]) => [key, Number(value.toFixed(1))]),
  );
}

async function waitForCondition(predicate: () => unknown, timeoutMs = 8_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 16));
  }
  throw new Error("Timed out waiting for slideshow condition.");
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
