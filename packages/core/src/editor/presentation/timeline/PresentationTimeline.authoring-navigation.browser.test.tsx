import { requirePresent } from "@/document/authoring/testing/require-present";
import "@/styles/globals.css";

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
} from "@scaffold/contracts";
import type { Editor, JSONContent } from "@tiptap/core";
import { fireEvent } from "@testing-library/react";
import { Result } from "better-result";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createCourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { createAuthoringEditorNavigationEnvironment } from "@/document/authoring/editor-navigation/authoring-editor-navigation-environment";
import { prepareCourseDocumentAuthoringMount } from "@/document/authoring/prepared-authoring-mount";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { authorizeExplicitLayerStructuralSteps } from "@/document/model/layers/layer-editing-policy";
import type {
  AuthorPreviewReports,
  AuthorPreviewTransport,
} from "@/editor/shell/authoring/author-preview-session-controller";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import { DocumentOutlineHost } from "@/editor/shell/outline/DocumentOutlineHost";
import { SurfaceWorkspacesPanel } from "@/editor/shell/workspaces/SurfaceWorkspacesPanel";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import type {
  ArtifactSavePayload,
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
} from "@/entrypoints/ports";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import type { LearnerInteractionPreviewSnapshot } from "@/learner-interaction/model";
import type { PresentationPreviewSnapshot } from "@/presentation/model";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";

const IDS = {
  courseSection: nodeId("navsect00001"),
  slide1Surface: nodeId("navslide0001"),
  slide1Region: nodeId("navreg000001"),
  slide1Layer: nodeId("navlay000001"),
  slide1Paragraph: nodeId("navpara00001"),
  slide2Surface: nodeId("navslide0002"),
  slide2Region: nodeId("navreg000002"),
  outerVisibleLayer: nodeId("navouter0001"),
  outerVisibleParagraph: nodeId("navoutp00001"),
  outerHiddenLayer: nodeId("navouter0002"),
  outerThirdLayer: nodeId("navouter0003"),
  outerThirdParagraph: nodeId("navoutp00003"),
  nestedGrid: nodeId("navgrid00001"),
  nestedCell: nodeId("navcell00001"),
  innerVisibleLayer: nodeId("navinner0001"),
  innerVisibleParagraph: nodeId("navinnp00001"),
  innerHiddenLayer: nodeId("navinner0002"),
  offscreenTargetParagraph: nodeId("navtarg00001"),
  targetAction: dataId("navact000001"),
  thirdTargetAction: dataId("navact000002"),
} as const;

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (disposers.length > 0) {
    await requirePresent(disposers.pop())();
  }
  document.documentElement.style.overflow = "";
  document.documentElement.style.height = "";
  document.body.style.overflow = "";
  document.body.style.height = "";
  document.body.replaceChildren();
  window.scrollTo(0, 0);
  vi.restoreAllMocks();
  await page.viewport(1280, 900);
});

describe("PresentationTimeline & RIZ-415 authoring navigation regression", () => {
  it("navigates via mounted production PresentationTimeline controls in ScaffoldAuthoringEntry to an offscreen target inside nested hidden Layers", async () => {
    await page.viewport(1280, 620);
    const application = createScaffoldApplication();
    const artifact = createNestedHiddenLayersSlideshowArtifact();
    const services = createAuthoringEntryServices();

    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={application}
        artifact={artifact}
        services={services}
        scrollModel="page"
      />,
    );
    disposers.push(() => rendered.unmount());

    const slide1Surface = await waitForElement<HTMLElement>(
      `[data-authoring-frame="surface"][data-id="${IDS.slide1Surface}"]`,
    );
    const slide2Surface = await waitForElement<HTMLElement>(
      `[data-authoring-frame="surface"][data-id="${IDS.slide2Surface}"]`,
    );
    const outerHiddenLayer = await waitForElement<HTMLElement>(
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerHiddenLayer = await waitForElement<HTMLElement>(
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const innerSiblingLayer = await waitForElement<HTMLElement>(
      `[data-node="layer"][data-layer-id="${IDS.innerVisibleLayer}"]`,
    );
    const targetParagraph = await waitForElement<HTMLElement>(
      `[data-id="${IDS.offscreenTargetParagraph}"]`,
    );

    // Preconditions: both nested Layers start hidden with collapsed 0x0 geometry.
    expect(outerHiddenLayer.hidden).toBe(true);
    expect(innerHiddenLayer.hidden).toBe(true);
    expect(targetParagraph.getBoundingClientRect().height).toBe(0);

    // Open the real Timeline workspace via actual user clicks on visible Slide 1 Surface chrome.
    fireEvent.mouseDown(slide1Surface);
    const surfaceOptions = page.getByRole("button", { name: "Surface options" });
    await expect.element(surfaceOptions).toBeVisible();
    await userEvent.click(surfaceOptions);
    await userEvent.click(page.getByRole("button", { name: "Open timeline" }));
    await expect
      .element(page.getByRole("tab", { name: "Timeline" }))
      .toHaveAttribute("aria-selected", "true");

    const slidePicker = requiredElement<HTMLSelectElement>(
      document,
      'select[aria-label="Workspace slide"]',
    );
    fireEvent.change(slidePicker, { target: { value: IDS.slide2Surface } });
    await expect.poll(() => slidePicker.value).toBe(IDS.slide2Surface);

    // Ensure Slide 2 is offscreen below the fold before clicking the Timeline control.
    window.scrollTo(0, 0);
    await nextLayout();
    expect(slide2Surface.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight * 0.5);

    const outerCommit = holdHiddenCommit(outerHiddenLayer);
    const innerCommit = holdHiddenCommit(innerHiddenLayer);
    disposers.push(() => {
      outerCommit.restoreWithoutRemoving();
      innerCommit.restoreWithoutRemoving();
    });
    const geometryAtScrollStart: Array<{
      readonly outerHidden: HTMLElement["hidden"];
      readonly outerState: string | null;
      readonly innerHidden: HTMLElement["hidden"];
      readonly innerState: string | null;
      readonly siblingHidden: HTMLElement["hidden"];
      readonly targetWidth: number;
      readonly targetHeight: number;
    }> = [];
    const originalWindowScrollBy = window.scrollBy.bind(window);
    vi.spyOn(window, "scrollBy").mockImplementation((...args: Parameters<Window["scrollBy"]>) => {
      const rect = targetParagraph.getBoundingClientRect();
      geometryAtScrollStart.push({
        outerHidden: outerHiddenLayer.hidden,
        outerState: outerHiddenLayer.getAttribute("data-layer-state"),
        innerHidden: innerHiddenLayer.hidden,
        innerState: innerHiddenLayer.getAttribute("data-layer-state"),
        siblingHidden: innerSiblingLayer.hidden,
        targetWidth: rect.width,
        targetHeight: rect.height,
      });
      return originalWindowScrollBy(...args);
    });

    // Click the actual mounted PresentationTimeline row button for the nested hidden target.
    const timelineTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const selectTargetButton = requiredElement<HTMLButtonElement>(
      timelineTargetRow,
      "button.sc-presentation-timeline-target",
    );
    await userEvent.click(selectTargetButton);

    // Both outer and inner Layer commits must be awaited before scroll starts.
    await expect.poll(() => outerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    outerCommit.release();

    await expect.poll(() => innerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    innerCommit.release();

    // Verify nested hidden Layers are revealed before nonzero measurement & scroll,
    // and target is scrolled into view with Timeline selection reflected.
    await expect.poll(() => outerHiddenLayer.hidden, { timeout: 2_000 }).toBe(false);
    expect(outerHiddenLayer.getAttribute("data-layer-state")).toBe("active");
    await expect.poll(() => innerHiddenLayer.hidden, { timeout: 2_000 }).toBe(false);
    expect(innerHiddenLayer.getAttribute("data-layer-state")).toBe("active");

    await expect
      .poll(() => geometryAtScrollStart.length, { timeout: 2_000 })
      .toBeGreaterThanOrEqual(1);
    expect(geometryAtScrollStart[0]).toMatchObject({
      outerHidden: false,
      outerState: "active",
      innerHidden: false,
      innerState: "active",
      siblingHidden: true,
    });
    expect(requirePresent(geometryAtScrollStart[0]).targetWidth).toBeGreaterThan(0);
    expect(requirePresent(geometryAtScrollStart[0]).targetHeight).toBeGreaterThan(0);

    await expect
      .poll(
        () => {
          const rect = targetParagraph.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
        },
        { timeout: 2_000 },
      )
      .toBe(true);
    const finalTargetRect = targetParagraph.getBoundingClientRect();
    expect(finalTargetRect.width).toBeGreaterThan(0);
    expect(finalTargetRect.height).toBeGreaterThan(0);
    expect(finalTargetRect.top).toBeGreaterThanOrEqual(0);
    expect(finalTargetRect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
    expect(selectTargetButton.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(selectTargetButton);
  });

  it("commits nested hidden Layers before nonzero measurement, scrolling and selection/focus from mounted PresentationTimeline user input into CourseDocumentEditor", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const outerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const innerSiblingLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerVisibleLayer}"]`,
    );
    const targetParagraph = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-id="${IDS.offscreenTargetParagraph}"]`,
    );

    const outerCommit = holdHiddenCommit(outerLayer);
    const innerCommit = holdHiddenCommit(innerLayer);
    disposers.push(() => {
      outerCommit.restoreWithoutRemoving();
      innerCommit.restoreWithoutRemoving();
    });

    const geometryAtScrollStart: Array<{
      readonly outerHidden: HTMLElement["hidden"];
      readonly outerState: string | null;
      readonly innerHidden: HTMLElement["hidden"];
      readonly innerState: string | null;
      readonly siblingHidden: HTMLElement["hidden"];
      readonly targetWidth: number;
      readonly targetHeight: number;
    }> = [];
    const originalScrollBy = mounted.shell.scrollBy.bind(mounted.shell);
    vi.spyOn(mounted.shell, "scrollBy").mockImplementation(
      (...args: Parameters<Element["scrollBy"]>) => {
        const rect = targetParagraph.getBoundingClientRect();
        geometryAtScrollStart.push({
          outerHidden: outerLayer.hidden,
          outerState: outerLayer.getAttribute("data-layer-state"),
          innerHidden: innerLayer.hidden,
          innerState: innerLayer.getAttribute("data-layer-state"),
          siblingHidden: innerSiblingLayer.hidden,
          targetWidth: rect.width,
          targetHeight: rect.height,
        });
        return originalScrollBy(...args);
      },
    );

    expect(outerLayer.hidden).toBe(true);
    expect(innerLayer.hidden).toBe(true);
    expect(targetParagraph.getBoundingClientRect().height).toBe(0);
    expect(mounted.shell.scrollTop).toBe(0);

    const timelineTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const selectTargetButton = requiredElement<HTMLButtonElement>(
      timelineTargetRow,
      "button.sc-presentation-timeline-target",
    );
    await userEvent.click(selectTargetButton);

    await expect.poll(() => outerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    expect(mounted.shell.scrollTop).toBe(0);
    outerCommit.release();

    await expect.poll(() => innerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    expect(mounted.shell.scrollTop).toBe(0);
    innerCommit.release();

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.offscreenTargetParagraph,
        selectionOrigin: "presentation-timeline",
      });

    expect(geometryAtScrollStart.length).toBeGreaterThanOrEqual(1);
    expect(geometryAtScrollStart[0]).toMatchObject({
      outerHidden: false,
      outerState: "active",
      innerHidden: false,
      innerState: "active",
      siblingHidden: true,
    });
    expect(requirePresent(geometryAtScrollStart[0]).targetWidth).toBeGreaterThan(0);
    expect(requirePresent(geometryAtScrollStart[0]).targetHeight).toBeGreaterThan(0);

    expect(mounted.shell.scrollTop).toBeGreaterThan(300);
    const shellRect = mounted.shell.getBoundingClientRect();
    const targetRect = targetParagraph.getBoundingClientRect();
    expect(targetRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
    expect(targetRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
    expect(selectTargetButton.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(selectTargetButton);

    const selectionAnchorLayerId = findAncestorLayerIdAtPos(
      mounted.editor,
      mounted.editor.state.selection.from,
    );
    expect(selectionAnchorLayerId).toBe(IDS.innerHiddenLayer);
  });

  it("cancels and supersedes pending nested hidden Layer navigation from mounted PresentationTimeline user input", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const outerThirdLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerThirdLayer}"]`,
    );
    const heldFirst = holdHiddenCommit(outerHiddenLayer);
    disposers.push(() => heldFirst.restoreWithoutRemoving());

    const nestedTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const thirdTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.outerThirdParagraph}"]`,
    );
    const nestedTargetButton = requiredElement<HTMLButtonElement>(
      nestedTargetRow,
      "button.sc-presentation-timeline-target",
    );
    const thirdTargetButton = requiredElement<HTMLButtonElement>(
      thirdTargetRow,
      "button.sc-presentation-timeline-target",
    );

    await userEvent.click(nestedTargetButton);
    await expect.poll(() => heldFirst.requested(), { timeout: 2_000 }).toBe(true);
    expect(mounted.shell.scrollTop).toBe(0);

    // Supersede the pending nested-Layer Timeline click with a click on a sibling Layer target.
    await userEvent.click(thirdTargetButton);
    heldFirst.restoreWithoutRemoving();

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.outerThirdParagraph,
        selectionOrigin: "presentation-timeline",
      });
    expect(outerThirdLayer.hidden).toBe(false);
    expect(outerThirdLayer.getAttribute("data-layer-state")).toBe("active");
    expect(outerHiddenLayer.hidden).toBe(true);
    expect(outerHiddenLayer.getAttribute("data-layer-state")).toBe("inactive");
    expect(mounted.shell.scrollTop).toBeGreaterThan(300);
    expect(thirdTargetButton.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(thirdTargetButton);
    expect(findAncestorLayerIdAtPos(mounted.editor, mounted.editor.state.selection.from)).toBe(
      IDS.outerThirdLayer,
    );
  });

  it("commits nested hidden Layers before scrolling in real CourseDocumentEditor via DocumentOutlineHost and lands ProseMirror selection inside the revealed Layer", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      withOutline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const outerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const innerSiblingLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerVisibleLayer}"]`,
    );
    const targetParagraph = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-id="${IDS.offscreenTargetParagraph}"]`,
    );

    const outerCommit = holdHiddenCommit(outerLayer);
    const innerCommit = holdHiddenCommit(innerLayer);
    disposers.push(() => {
      outerCommit.restoreWithoutRemoving();
      innerCommit.restoreWithoutRemoving();
    });

    // Spy on shell.scrollBy to verify DOM visibility and real geometry BEFORE scroll starts.
    const geometryAtScrollStart: Array<{
      readonly outerHidden: HTMLElement["hidden"];
      readonly innerHidden: HTMLElement["hidden"];
      readonly siblingHidden: HTMLElement["hidden"];
      readonly targetWidth: number;
      readonly targetHeight: number;
    }> = [];
    const originalScrollBy = mounted.shell.scrollBy.bind(mounted.shell);
    vi.spyOn(mounted.shell, "scrollBy").mockImplementation(
      (...args: Parameters<Element["scrollBy"]>) => {
        const rect = targetParagraph.getBoundingClientRect();
        geometryAtScrollStart.push({
          outerHidden: outerLayer.hidden,
          innerHidden: innerLayer.hidden,
          siblingHidden: innerSiblingLayer.hidden,
          targetWidth: rect.width,
          targetHeight: rect.height,
        });
        return originalScrollBy(...args);
      },
    );

    expect(outerLayer.hidden).toBe(true);
    expect(innerLayer.hidden).toBe(true);
    expect(targetParagraph.getBoundingClientRect().height).toBe(0);
    expect(mounted.shell.scrollTop).toBe(0);

    // Navigate via real DocumentOutlineHost user input (second slide's structure button).
    await expect
      .poll(
        () =>
          document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Show structure for "]')
            .length,
      )
      .toBeGreaterThanOrEqual(2);
    const structureButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Show structure for "]'),
    );
    await userEvent.click(requirePresent(structureButtons[1]));
    await expect.element(page.getByRole("tree", { name: /structure$/ })).toBeVisible();

    await expandOutlineAncestorsByUserClick(mounted.editor, IDS.offscreenTargetParagraph);
    const targetLabel = getDocumentTreeForEditor(mounted.editor)
      .getSnapshot()
      .itemById.get(IDS.offscreenTargetParagraph)?.label;
    if (!targetLabel) throw new Error("Expected offscreen target label in Document Tree.");
    const targetRow = treeItemByAriaLabel(targetLabel);
    await userEvent.click(targetRow);

    // Outer Layer commit must be awaited before scroll starts.
    await expect.poll(() => outerCommit.requested()).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    outerCommit.release();

    // Inner Layer commit must also be awaited before scroll starts.
    await expect.poll(() => innerCommit.requested()).toBe(true);
    expect(geometryAtScrollStart).toEqual([]);
    innerCommit.release();

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot().selectedId)
      .toBe(IDS.offscreenTargetParagraph);

    expect(geometryAtScrollStart.length).toBeGreaterThanOrEqual(1);
    expect(geometryAtScrollStart[0]).toMatchObject({
      outerHidden: false,
      innerHidden: false,
      siblingHidden: true,
    });
    expect(requirePresent(geometryAtScrollStart[0]).targetWidth).toBeGreaterThan(0);
    expect(requirePresent(geometryAtScrollStart[0]).targetHeight).toBeGreaterThan(0);

    expect(mounted.shell.scrollTop).toBeGreaterThan(300);
    const shellRect = mounted.shell.getBoundingClientRect();
    const targetRect = targetParagraph.getBoundingClientRect();
    expect(targetRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
    expect(targetRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
    expect(document.activeElement).toBe(targetRow);

    // Verify ProseMirror selection actually landed inside the revealed target paragraph's Layer,
    // NOT inside the hidden sibling Layer!
    const selectionAnchorLayerId = findAncestorLayerIdAtPos(
      mounted.editor,
      mounted.editor.state.selection.from,
    );
    expect(selectionAnchorLayerId).toBe(IDS.innerHiddenLayer);
  });

  it("scroll settlement: settles at scroll limits and when no scroll motion occurs in Chromium", async () => {
    await page.viewport(1280, 620);

    // Case A: Contained scroll container already at max scroll limit -> must settle promptly.
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 600,
    });
    const slide2Location = requirePresent(
      getDocumentTreeForEditor(mounted.editor).getSnapshot().locationById.get(IDS.slide2Surface),
    );
    mounted.shell.scrollTop = mounted.shell.scrollHeight - mounted.shell.clientHeight;
    await nextLayout();

    const env = createAuthoringEditorNavigationEnvironment({
      blockDefinitions: mounted.blockDefinitions,
      getDocumentTree: getDocumentTreeForEditor(mounted.editor).getSnapshot,
      root: mounted.editorRoot,
      view: mounted.editor.view,
    });

    const atLimitOutcome = await raceWithTimeout(
      env.bringIntoView(slide2Location, "smooth").then(() => "settled" as const),
      1_500,
      "HUNG_AT_LIMIT",
    );
    expect(atLimitOutcome).toBe("settled");

    // Case B: Scrollable contained shell (overflow: auto, native onscrollend present in Chromium)
    // where expectedScrollPosition is > 1px away from current scrollTop yet scrollBy produces no
    // motion (no scroll or scrollend event fires) — e.g. fractional/clamped limit or blocked smooth scroll.
    mounted.shell.scrollTop = 0;
    await nextLayout();
    const blockedScrollSpy = vi
      .spyOn(mounted.shell, "scrollBy")
      .mockImplementation(() => undefined);
    const noMotionOutcome = await raceWithTimeout(
      env.bringIntoView(slide2Location, "smooth").then(() => "settled" as const),
      1_500,
      "HUNG_NO_MOTION",
    );
    env.cancelPendingScroll?.();
    blockedScrollSpy.mockRestore();
    expect(noMotionOutcome).toBe("settled");
  });

  it("same-owner Layer supersession settles cleanly without stale activation", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 680,
    });

    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const outerThirdLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerThirdLayer}"]`,
    );
    const heldFirst = holdHiddenCommit(outerHiddenLayer);

    const firstNav = mounted.navigation.showTarget(IDS.offscreenTargetParagraph, {
      origin: "document-outline",
      focusEditor: false,
    });
    await expect.poll(() => heldFirst.requested()).toBe(true);

    const secondNav = mounted.navigation.showTarget(IDS.outerThirdParagraph, {
      origin: "document-outline",
      focusEditor: true,
    });
    await expect(firstNav).resolves.toEqual({
      kind: "interrupted",
      id: IDS.offscreenTargetParagraph,
    });
    heldFirst.restoreWithoutRemoving();

    await expect(secondNav).resolves.toEqual({
      kind: "reached",
      id: IDS.outerThirdParagraph,
    });
    expect(outerThirdLayer.hidden).toBe(false);
    expect(outerHiddenLayer.hidden).toBe(true);
    expect(mounted.navigation.getSelectionSnapshot()).toEqual({
      selectedId: IDS.outerThirdParagraph,
      selectionOrigin: "document-outline",
    });
  });

  it("same-tick bringIntoView supersession does not clobber the replacement activeScrollCancel handle", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 680,
    });
    mounted.shell.scrollTop = 0;
    await nextLayout();

    const env = createAuthoringEditorNavigationEnvironment({
      blockDefinitions: mounted.blockDefinitions,
      getDocumentTree: getDocumentTreeForEditor(mounted.editor).getSnapshot,
      root: mounted.editorRoot,
      view: mounted.editor.view,
    });
    const slide2Location = requirePresent(
      getDocumentTreeForEditor(mounted.editor).getSnapshot().locationById.get(IDS.slide2Surface),
    );

    // Keep smooth scroll in-flight so both calls register a settlement waiter.
    const scrollBySpy = vi.spyOn(mounted.shell, "scrollBy").mockImplementation(() => undefined);

    const callA = env.bringIntoView(slide2Location, "smooth");
    const callB = env.bringIntoView(slide2Location, "smooth");
    await callA; // Call A's finally block has now executed.

    // Cancel Call B via cancelPendingScroll(). If Call A's finally clobbered activeScrollCancel,
    // Call B's waiter is orphaned and hangs indefinitely.
    env.cancelPendingScroll?.();
    const cancelOutcome = await raceWithTimeout(
      callB.then(() => "cancelled" as const),
      1_500,
      "CALL_B_CANCEL_CLOBBERED",
    );
    scrollBySpy.mockRestore();
    expect(cancelOutcome).toBe("cancelled");
  });

  it("aborted smooth scroll resolves interrupted without stale selection or focus", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 800,
    });
    const abortController = new AbortController();
    const originalScrollBy = mounted.shell.scrollBy.bind(mounted.shell);
    vi.spyOn(mounted.shell, "scrollBy").mockImplementation(
      (...args: Parameters<Element["scrollBy"]>) => {
        const result = originalScrollBy(...args);
        abortController.abort();
        return result;
      },
    );

    const interrupted = await raceWithTimeout(
      mounted.navigation.showTarget(IDS.offscreenTargetParagraph, {
        origin: "document-outline",
        focusEditor: true,
        signal: abortController.signal,
      }),
      3_000,
      "HUNG_ABORT_SCROLL" as const,
    );
    expect(interrupted).toEqual({
      kind: "interrupted",
      id: IDS.offscreenTargetParagraph,
    });
    expect(mounted.navigation.getSelectionSnapshot().selectedId).not.toBe(
      IDS.offscreenTargetParagraph,
    );
    expect(mounted.editor.view.dom.contains(document.activeElement)).toBe(false);
  });

  it("externally interrupted smooth scroll settles without hanging", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 800,
    });
    const env = createAuthoringEditorNavigationEnvironment({
      blockDefinitions: mounted.blockDefinitions,
      getDocumentTree: getDocumentTreeForEditor(mounted.editor).getSnapshot,
      root: mounted.editorRoot,
      view: mounted.editor.view,
    });
    const slide2Location = requirePresent(
      getDocumentTreeForEditor(mounted.editor).getSnapshot().locationById.get(IDS.slide2Surface),
    );
    mounted.shell.addEventListener(
      "scroll",
      () => {
        mounted.shell.scrollTo({ top: 10, behavior: "instant" });
      },
      { once: true },
    );

    const outcome = await raceWithTimeout(
      env.bringIntoView(slide2Location, "smooth").then(() => "settled" as const),
      2_000,
      "HUNG_ON_INTERRUPTED_SCROLL",
    );
    expect(outcome).toBe("settled");
  });

  it("target Layer removal during pending commit settles missing without scrolling", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 680,
    });
    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const heldCommit = holdHiddenCommit(outerHiddenLayer);
    const request = mounted.navigation.showTarget(IDS.offscreenTargetParagraph, {
      origin: "document-outline",
      focusEditor: true,
    });
    await expect.poll(() => heldCommit.requested()).toBe(true);

    const pos = findNodePosition(mounted.editor, IDS.outerHiddenLayer);
    const node = mounted.editor.state.doc.nodeAt(pos);
    if (!node) throw new Error("Expected outerHiddenLayer ProseMirror node.");
    const deleteTr = mounted.editor.state.tr.delete(pos, pos + node.nodeSize);
    authorizeExplicitLayerStructuralSteps(deleteTr, {
      fromStep: 0,
      rootIds: [IDS.slide2Region],
    });
    mounted.editor.view.dispatch(deleteTr);
    expect(
      getDocumentTreeForEditor(mounted.editor).getSnapshot().itemById.has(IDS.outerHiddenLayer),
    ).toBe(false);

    const outcome = await raceWithTimeout(request, 2_000, "HUNG_ON_REMOVAL" as const);
    heldCommit.restoreWithoutRemoving();
    expect(outcome).toEqual({
      kind: "missing",
      id: IDS.offscreenTargetParagraph,
    });
    expect(mounted.shell.scrollTop).toBe(0);
  });

  it("editor unmount during pending Layer commit settles interrupted without scrolling or focusing", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 680,
    });
    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const heldCommit = holdHiddenCommit(outerHiddenLayer);
    const request = mounted.navigation.showTarget(IDS.offscreenTargetParagraph, {
      origin: "document-outline",
      focusEditor: true,
    });
    await expect.poll(() => heldCommit.requested()).toBe(true);

    await mounted.rendered.unmount();
    const outcome = await raceWithTimeout(request, 2_000, "HUNG_ON_UNMOUNT" as const);
    expect(outcome).toEqual({
      kind: "interrupted",
      id: IDS.offscreenTargetParagraph,
    });
    expect(mounted.shell.scrollTop).toBe(0);
    expect(mounted.editor.view.dom.contains(document.activeElement)).toBe(false);
  });

  it("rejects stale hidden-Layer geometry before scrolling when target is inside an inactive nested Layer", async () => {
    await page.viewport(1280, 620);
    const mounted = await mountRealCourseDocumentEditor({
      containedScrollHeight: 240,
      topSpacerHeight: 680,
    });
    const env = createAuthoringEditorNavigationEnvironment({
      blockDefinitions: mounted.blockDefinitions,
      getDocumentTree: getDocumentTreeForEditor(mounted.editor).getSnapshot,
      root: mounted.editorRoot,
      view: mounted.editor.view,
    });
    const targetLocation = requirePresent(
      getDocumentTreeForEditor(mounted.editor)
        .getSnapshot()
        .locationById.get(IDS.offscreenTargetParagraph),
    );
    const scrollSpy = vi.spyOn(mounted.shell, "scrollBy");

    // Case 1: Both outer and inner Layers hidden -> Grid frame is inside inactive outer Layer.
    await expect(env.bringIntoView(targetLocation, "smooth")).resolves.toEqual({
      kind: "layer-hidden",
      id: targetLocation.id,
    });
    expect(scrollSpy).not.toHaveBeenCalled();

    // Case 2: Outer Layer opened & committed, but INNER Cell Layer is STILL hidden!
    mounted.navigation.authoringLayers.openAncestorsForTarget(
      getDocumentTreeForEditor(mounted.editor).getSnapshot(),
      IDS.nestedGrid,
    );
    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    await expect.poll(() => outerHiddenLayer.hidden).toBe(false);
    expect(innerHiddenLayer.hidden).toBe(true);

    // Target paragraph is STILL hidden inside innerHiddenLayer — bringIntoView must NOT scroll
    // on stale Grid geometry while target's own Layer is inactive!
    await expect(env.bringIntoView(targetLocation, "smooth")).resolves.toEqual({
      kind: "layer-hidden",
      id: targetLocation.id,
    });
    expect(scrollSpy).not.toHaveBeenCalled();
    expect(mounted.shell.scrollTop).toBe(0);
  });

  it("activates nested hidden Layers and preserves focus on Timeline action click without document writes", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    let docWrites = 0;
    mounted.editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) docWrites += 1;
    });

    const outerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const targetParagraph = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-id="${IDS.offscreenTargetParagraph}"]`,
    );

    const outerCommit = holdHiddenCommit(outerLayer);
    const innerCommit = holdHiddenCommit(innerLayer);
    disposers.push(() => {
      outerCommit.restoreWithoutRemoving();
      innerCommit.restoreWithoutRemoving();
    });

    const actionButton = await waitForElement<HTMLButtonElement>(
      'button.sc-presentation-timeline-action[aria-label*="Offscreen nested hidden layer target"]',
    );
    await userEvent.click(actionButton);

    await expect.poll(() => outerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(mounted.shell.scrollTop).toBe(0);
    outerCommit.release();

    await expect.poll(() => innerCommit.requested(), { timeout: 2_000 }).toBe(true);
    expect(mounted.shell.scrollTop).toBe(0);
    innerCommit.release();

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.offscreenTargetParagraph,
        selectionOrigin: "presentation-timeline",
      });

    expect(outerLayer.hidden).toBe(false);
    expect(innerLayer.hidden).toBe(false);
    expect(mounted.shell.scrollTop).toBeGreaterThan(300);
    const shellRect = mounted.shell.getBoundingClientRect();
    const targetRect = targetParagraph.getBoundingClientRect();
    expect(targetRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
    expect(targetRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
    expect(actionButton.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(actionButton);
    expect(findAncestorLayerIdAtPos(mounted.editor, mounted.editor.state.selection.from)).toBe(
      IDS.innerHiddenLayer,
    );
    expect(docWrites).toBe(0);
  });

  it("activates nested hidden Layers via Add effect to dropdown without stealing Timeline focus or writing document content", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    let docWrites = 0;
    mounted.editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) docWrites += 1;
    });

    const outerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const targetParagraph = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-id="${IDS.offscreenTargetParagraph}"]`,
    );

    const addEffectSelect = await waitForElement<HTMLSelectElement>(
      'select[aria-label="Add effect to"]',
    );
    addEffectSelect.focus();
    fireEvent.change(addEffectSelect, { target: { value: IDS.offscreenTargetParagraph } });

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.offscreenTargetParagraph,
        selectionOrigin: "presentation-timeline",
      });

    expect(outerLayer.hidden).toBe(false);
    expect(innerLayer.hidden).toBe(false);
    expect(mounted.shell.scrollTop).toBeGreaterThan(300);
    const shellRect = mounted.shell.getBoundingClientRect();
    const targetRect = targetParagraph.getBoundingClientRect();
    expect(targetRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
    expect(targetRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
    expect(document.activeElement).toBe(addEffectSelect);
    expect(mounted.editor.view.dom.contains(document.activeElement)).toBe(false);
    expect(findAncestorLayerIdAtPos(mounted.editor, mounted.editor.state.selection.from)).toBe(
      IDS.innerHiddenLayer,
    );
    expect(docWrites).toBe(0);
  });

  it("activates nested hidden Layers via keyboard Enter and Space on Timeline target and action buttons", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const outerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const innerLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.innerHiddenLayer}"]`,
    );
    const outerThirdLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerThirdLayer}"]`,
    );

    const nestedTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const nestedTargetButton = requiredElement<HTMLButtonElement>(
      nestedTargetRow,
      "button.sc-presentation-timeline-target",
    );
    nestedTargetButton.focus();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.offscreenTargetParagraph,
        selectionOrigin: "presentation-timeline",
      });
    expect(outerLayer.hidden).toBe(false);
    expect(innerLayer.hidden).toBe(false);
    expect(document.activeElement).toBe(nestedTargetButton);
    expect(findAncestorLayerIdAtPos(mounted.editor, mounted.editor.state.selection.from)).toBe(
      IDS.innerHiddenLayer,
    );

    const thirdActionButton = await waitForElement<HTMLButtonElement>(
      'button.sc-presentation-timeline-action[aria-label*="Third outer layer target"]',
    );
    thirdActionButton.focus();
    await userEvent.keyboard(" ");

    await expect
      .poll(() => mounted.navigation.getSelectionSnapshot(), { timeout: 2_000 })
      .toEqual({
        selectedId: IDS.outerThirdParagraph,
        selectionOrigin: "presentation-timeline",
      });
    expect(outerThirdLayer.hidden).toBe(false);
    expect(outerLayer.hidden).toBe(true);
    expect(document.activeElement).toBe(thirdActionButton);
    expect(findAncestorLayerIdAtPos(mounted.editor, mounted.editor.state.selection.from)).toBe(
      IDS.outerThirdLayer,
    );
  });

  it("aborts in-flight Timeline navigation when SurfaceWorkspacesPanel unmounts during a pending Layer commit", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );
    const heldCommit = holdHiddenCommit(outerHiddenLayer);
    disposers.push(() => heldCommit.restoreWithoutRemoving());

    const nestedTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const nestedTargetButton = requiredElement<HTMLButtonElement>(
      nestedTargetRow,
      "button.sc-presentation-timeline-target",
    );

    await userEvent.click(nestedTargetButton);
    await expect.poll(() => heldCommit.requested(), { timeout: 2_000 }).toBe(true);

    // Unmount Timeline workspace while Layer commit is pending.
    await mounted.unmountTimeline?.();
    heldCommit.release();
    await nextLayout();

    expect(mounted.shell.scrollTop).toBe(0);
    expect(mounted.navigation.getSelectionSnapshot().selectedId).not.toBe(
      IDS.offscreenTargetParagraph,
    );
    expect(mounted.editor.view.dom.contains(document.activeElement)).toBe(false);
  });

  it("ignores non-document Timeline controls and keeps Preview mode target clicks local without activating hidden Layers", async () => {
    await page.viewport(1280, 760);
    const mounted = await mountRealCourseDocumentEditor({
      withTimeline: true,
      timelinePreviewActive: true,
      containedScrollHeight: 260,
      topSpacerHeight: 680,
    });

    const showTargetSpy = vi.spyOn(mounted.navigation, "showTarget");
    const outerHiddenLayer = requiredElement<HTMLElement>(
      mounted.editor.view.dom,
      `[data-node="layer"][data-layer-id="${IDS.outerHiddenLayer}"]`,
    );

    const playhead = await waitForElement<HTMLElement>(
      '[role="slider"][aria-label="Timeline playhead"]',
    );
    fireEvent.keyDown(playhead, { key: "ArrowRight" });

    const nestedTargetRow = await waitForElement<HTMLElement>(
      `[data-target-id="${IDS.offscreenTargetParagraph}"]`,
    );
    const nestedTargetButton = requiredElement<HTMLButtonElement>(
      nestedTargetRow,
      "button.sc-presentation-timeline-target",
    );
    await userEvent.click(nestedTargetButton);
    await nextLayout();

    expect(nestedTargetButton.getAttribute("aria-pressed")).toBe("true");
    expect(showTargetSpy).not.toHaveBeenCalled();
    expect(outerHiddenLayer.hidden).toBe(true);
    expect(mounted.shell.scrollTop).toBe(0);
  });
});

interface MountedRealEditor {
  readonly blockDefinitions: ReturnType<
    typeof createCoreScaffoldAuthoringComposition
  >["capabilities"]["blocks"]["registry"];
  readonly editor: Editor;
  readonly editorRoot: HTMLElement;
  readonly navigation: ReturnType<typeof getEditorNavigationForEditor>;
  readonly rendered: RenderResult;
  readonly shell: HTMLElement;
  readonly unmountTimeline?: () => Promise<void>;
}

async function mountRealCourseDocumentEditor(options: {
  readonly withOutline?: boolean;
  readonly withTimeline?: boolean;
  readonly timelinePreviewActive?: boolean;
  readonly containedScrollHeight: number | null;
  readonly topSpacerHeight: number;
}): Promise<MountedRealEditor> {
  const composition = createCoreScaffoldAuthoringComposition();
  const environment = createCourseDocumentAuthoringEnvironment({ composition, editable: true });
  const content = createNestedHiddenLayersSlideshowContent();
  const prepared = prepareCourseDocumentAuthoringMount(content, environment);
  if (prepared.status !== "supported") {
    throw new Error(
      `Expected supported authoring mount, received ${prepared.status}: ${JSON.stringify(prepared)}.`,
    );
  }

  let readyEditor: Editor | null = null;
  const rendered = await renderBrowserReact(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%" }}>
      <div style={{ display: "flex", width: "100%" }}>
        <div
          className="sc-editor-shell"
          data-scroll-model={options.containedScrollHeight !== null ? "contained" : "page"}
          style={
            options.containedScrollHeight !== null
              ? {
                  height: `${options.containedScrollHeight}px`,
                  width: "820px",
                  overflowY: "auto",
                  overflowX: "auto",
                }
              : { width: "820px" }
          }
        >
          <div style={{ width: "100%" }}>
            <div style={{ height: `${options.topSpacerHeight}px` }} />
            <CourseDocumentEditor
              mount={prepared.mount}
              onReady={(editor) => {
                readyEditor = editor;
              }}
            />
          </div>
        </div>
        <div data-testid="outline-slot" />
      </div>
      <div
        data-testid="timeline-slot"
        style={
          options.withTimeline
            ? { display: "flex", flexDirection: "column", width: "100%", height: "540px" }
            : undefined
        }
      />
    </div>,
  );

  await expect.poll(() => readyEditor !== null).toBe(true);
  const editor = requirePresent(readyEditor);
  const editorRoot = await waitForElement<HTMLElement>('[data-testid="course-document-editor"]');
  const shell = requiredElement<HTMLElement>(document, ".sc-editor-shell");

  let outlineRendered: RenderResult | null = null;
  if (options.withOutline) {
    const slot = requiredElement<HTMLElement>(document, '[data-testid="outline-slot"]');
    outlineRendered = await renderBrowserReact(
      <OverlayBoundary container={document.body} kind="viewport">
        <DocumentOutlineHost editor={editor} onClose={() => undefined} />
      </OverlayBoundary>,
      { container: slot },
    );
  }

  let timelineRendered: RenderResult | null = null;
  if (options.withTimeline) {
    const slot = requiredElement<HTMLElement>(document, '[data-testid="timeline-slot"]');
    timelineRendered = await renderBrowserReact(
      <AppThemeProvider appearance="light">
        <OverlayBoundary container={document.body} kind="viewport">
          <ScaffoldServicesProvider ports={{ media: null }}>
            <SurfaceWorkspacesPanel
              editor={editor}
              previewTransport={createIdlePreviewTransport()}
              previewReports={createIdlePreviewReports()}
              previewActive={options.timelinePreviewActive ?? false}
              request={{ workspace: "timeline", surfaceId: IDS.slide2Surface, nonce: 1 }}
              onClose={() => undefined}
            />
          </ScaffoldServicesProvider>
        </OverlayBoundary>
      </AppThemeProvider>,
      { container: slot },
    );
  }

  let timelineUnmounted = false;
  const unmountTimeline = async () => {
    if (!timelineRendered || timelineUnmounted) return;
    timelineUnmounted = true;
    await timelineRendered.unmount();
  };

  disposers.push(async () => {
    await unmountTimeline();
    if (outlineRendered) await outlineRendered.unmount();
    await rendered.unmount();
  });

  await nextLayout();
  return {
    blockDefinitions: composition.capabilities.blocks.registry,
    editor,
    editorRoot,
    navigation: getEditorNavigationForEditor(editor),
    rendered,
    shell,
    ...(timelineRendered ? { unmountTimeline } : {}),
  };
}

function createIdlePreviewTransport(): AuthorPreviewTransport {
  const snapshot: PresentationPreviewSnapshot = Object.freeze({ status: "idle" });
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    play: () => Result.err({ reason: "preview-not-ready", operation: "play", status: "idle" }),
    pause: () => Result.err({ reason: "preview-not-ready", operation: "pause", status: "idle" }),
    seek: async () =>
      Result.err({ reason: "preview-not-ready", operation: "seek", status: "idle" }),
  };
}

function createIdlePreviewReports(): AuthorPreviewReports {
  const snapshot: LearnerInteractionPreviewSnapshot = Object.freeze({
    status: "idle",
    latestReport: null,
  });
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    subscribeReports: () => () => undefined,
  };
}

function createNestedHiddenLayersSlideshowArtifact(): ScaffoldAuthoringArtifact {
  return {
    id: "riz415-timeline-navigation-artifact",
    title: "RIZ-415 Timeline Navigation",
    mode: "slideshow",
    content: createNestedHiddenLayersSlideshowContent(),
  };
}

function createNestedHiddenLayersSlideshowContent(): JSONContent {
  const base = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 1",
    surfaceId: IDS.slide1Surface,
  });
  const courseDocument = base.content?.[0];
  if (courseDocument?.type !== "courseDocument") {
    throw new Error("Expected slideshow courseDocument root.");
  }

  const slide1 = slideContentSurfaceDefinition.createSurface({ surfaceId: IDS.slide1Surface });
  requirePresent(slide1.content)[0] = {
    ...requirePresent(slide1.content)[0],
    content: [{ type: "text", text: "Slide 1" }],
  };
  requirePresent(slide1.content)[1] = {
    type: "region",
    attrs: { id: IDS.slide1Region, role: "main" },
    content: [layer(IDS.slide1Layer, [paragraph(IDS.slide1Paragraph, "Slide 1 opening prose")])],
  };

  const slide2 = slideContentSurfaceDefinition.createSurface({ surfaceId: IDS.slide2Surface });
  requirePresent(slide2.content)[0] = {
    ...requirePresent(slide2.content)[0],
    content: [{ type: "text", text: "Slide 2" }],
  };
  requirePresent(slide2.content)[1] = {
    type: "region",
    attrs: { id: IDS.slide2Region, role: "main" },
    content: [
      layer(
        IDS.outerVisibleLayer,
        [paragraph(IDS.outerVisibleParagraph, "Initially visible outer layer")],
        "Outer Visible Layer",
      ),
      layer(
        IDS.outerHiddenLayer,
        [
          {
            type: "grid",
            attrs: { id: IDS.nestedGrid },
            content: [
              {
                type: "cell",
                attrs: { id: IDS.nestedCell },
                content: [
                  layer(
                    IDS.innerVisibleLayer,
                    [paragraph(IDS.innerVisibleParagraph, "Initially visible inner layer")],
                    "Inner Visible Layer",
                  ),
                  layer(
                    IDS.innerHiddenLayer,
                    [
                      paragraph(
                        IDS.offscreenTargetParagraph,
                        "Offscreen nested hidden layer target",
                      ),
                    ],
                    "Inner Hidden Layer",
                  ),
                ],
              },
            ],
          },
        ],
        "Outer Hidden Layer",
      ),
      layer(
        IDS.outerThirdLayer,
        [paragraph(IDS.outerThirdParagraph, "Third outer layer target")],
        "Outer Third Layer",
      ),
    ],
  };

  const doc: JSONContent = {
    type: "doc",
    content: [
      {
        ...courseDocument,
        attrs: {
          ...courseDocument.attrs,
          presentation: PresentationConfigurationV1Schema.parse({
            schemaVersion: 1,
            autoAdvance: false,
            allowPrevious: true,
            surfaces: [
              {
                surfaceId: IDS.slide1Surface,
                durationMs: 5_000,
                layerTracks: [],
                actions: [],
              },
              {
                surfaceId: IDS.slide2Surface,
                durationMs: 6_000,
                layerTracks: [],
                actions: [
                  {
                    kind: "animate",
                    id: IDS.targetAction,
                    targetId: IDS.offscreenTargetParagraph,
                    isEnabled: true,
                    atMs: 1_000,
                    visual: {
                      kind: "emphasize",
                      durationMs: 600,
                      easing: { kind: "preset", preset: "ease-out" },
                      effect: "pulse",
                    },
                  },
                  {
                    kind: "animate",
                    id: IDS.thirdTargetAction,
                    targetId: IDS.outerThirdParagraph,
                    isEnabled: true,
                    atMs: 2_000,
                    visual: {
                      kind: "emphasize",
                      durationMs: 600,
                      easing: { kind: "preset", preset: "ease-out" },
                      effect: "pulse",
                    },
                  },
                ],
              },
            ],
          }),
        },
        content: [
          { type: "courseSection", attrs: { id: IDS.courseSection, title: "Section 1" } },
          slide1,
          slide2,
        ],
      },
    ],
  };
  assignMissingNodeIds(doc);
  return doc;
}

function assignMissingNodeIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function createAuthoringEntryServices(): ScaffoldAuthoringEntryHostServices {
  return {
    artifactCreation: {
      createArtifactMetadata: vi.fn(async () => ({ id: "unused-created-artifact" })),
    },
    artifactPersistence: {
      saveArtifact: vi.fn(async (_payload: ArtifactSavePayload) =>
        Result.ok({ artifactRevision: "rev-1" }),
      ),
    },
    learnerPublication: {
      getStatus: vi.fn(async () =>
        Result.ok({
          currentArtifactRevision: "rev-0",
          publishedArtifactRevision: null,
          publishedAt: null,
        }),
      ),
      publish: vi.fn(async (payload) =>
        Result.ok({
          currentArtifactRevision: payload.sourceArtifactRevision,
          publishedArtifactRevision: payload.sourceArtifactRevision,
          publishedAt: "2026-12-27T18:00:00.000Z",
        }),
      ),
    },
    media: null,
  };
}

async function expandOutlineAncestorsByUserClick(
  editor: Editor,
  targetId: EmbeddedNodeId,
): Promise<void> {
  const snapshot = getDocumentTreeForEditor(editor).getSnapshot();
  const ancestors: EmbeddedNodeId[] = [];
  let parentId = snapshot.parentById.get(targetId) ?? null;
  while (parentId) {
    ancestors.unshift(parentId);
    parentId = snapshot.parentById.get(parentId) ?? null;
  }
  for (const id of ancestors) {
    const item = snapshot.itemById.get(id);
    if (!item || item.children.length === 0) continue;
    if (item.kind === "course-section" || item.kind === "surface") continue;
    const row = treeItemByAriaLabel(item.label);
    if (row.getAttribute("aria-expanded") === "false") {
      const toggle = row.querySelector<HTMLButtonElement>("button");
      if (toggle) await userEvent.click(toggle);
      else await userEvent.click(row);
      await expect.poll(() => row.getAttribute("aria-expanded")).toBe("true");
    }
  }
}

function treeItemByAriaLabel(label: string): HTMLElement {
  const row = Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
    (candidate) => candidate.getAttribute("aria-label") === label,
  );
  if (!row) {
    const visible = Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"]'))
      .map((item) => item.getAttribute("aria-label"))
      .join(", ");
    throw new Error(`Expected Outline row "${label}". Visible rows: ${visible}`);
  }
  return row;
}

function findAncestorLayerIdAtPos(editor: Editor, pos: number): string | null {
  const $pos = editor.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === "layer") return String(node.attrs["id"] ?? "");
  }
  return null;
}

function findNodePosition(editor: Editor, id: string): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs["id"] === id) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found === null) throw new Error(`Expected ProseMirror node "${id}".`);
  return found;
}

function holdHiddenCommit(element: HTMLElement): {
  readonly requested: () => boolean;
  readonly release: () => void;
  readonly restoreWithoutRemoving: () => void;
} {
  const removeAttribute = element.removeAttribute.bind(element);
  let requested = false;
  let released = false;
  Object.defineProperty(element, "removeAttribute", {
    configurable: true,
    value(name: string) {
      if (name === "hidden" && !released) {
        requested = true;
        return;
      }
      removeAttribute(name);
    },
  });
  return {
    release() {
      released = true;
      Object.defineProperty(element, "removeAttribute", {
        configurable: true,
        value: removeAttribute,
      });
      removeAttribute("hidden");
    },
    restoreWithoutRemoving() {
      released = true;
      Object.defineProperty(element, "removeAttribute", {
        configurable: true,
        value: removeAttribute,
      });
    },
    requested: () => requested,
  };
}

function layer(
  layerId: EmbeddedNodeId,
  content: readonly JSONContent[],
  semanticLabel?: string,
): JSONContent {
  const created = createLayerWithContent(content, { createId: () => layerId });
  if (semanticLabel) {
    created.attrs = { ...created.attrs, semanticLabel };
  }
  return created;
}

function paragraph(paragraphId: EmbeddedNodeId, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id: paragraphId },
    content: [{ type: "text", text }],
  };
}

async function waitForElement<T extends Element>(selector: string, timeoutMs = 8_000): Promise<T> {
  await expect
    .poll(() => document.querySelector<T>(selector), { timeout: timeoutMs })
    .not.toBeNull();
  return requiredElement<T>(document, selector);
}

function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected ${selector}.`);
  return element;
}

async function nextLayout(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function raceWithTimeout<T, TimeoutValue>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutValue: TimeoutValue,
): Promise<T | TimeoutValue> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<TimeoutValue>((resolve) => {
        timer = setTimeout(() => resolve(timeoutValue), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function nodeId(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}

function dataId(value: string): EmbeddedDataId {
  return EmbeddedDataIdSchema.parse(value);
}
