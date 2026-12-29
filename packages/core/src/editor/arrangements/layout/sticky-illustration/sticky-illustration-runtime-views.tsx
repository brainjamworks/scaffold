import { NodeViewContent } from "@tiptap/react";
import { useEffect, useMemo, useRef } from "react";

import type {
  LayoutRuntimeViewProps,
  SectionRuntimeFrameOptions,
  SectionRuntimeViewProps,
} from "../runtime/layout-view-definition";
import { isFlowRevealAppearance } from "../shared/model/flow-appearance";
import {
  StickyIllustrationSectionSurface,
  StickyIllustrationShell,
  type StickyIllustrationActiveHighlight,
} from "./sticky-illustration-components";
import {
  findPrimaryMediaSectionId,
  readStickyIllustrationOptions,
  readStickyIllustrationSectionOptions,
  readStickyIllustrationSectionRole,
  readStickyIllustrationSteps,
  type StickyIllustrationStepSummary,
} from "./sticky-illustration-options";
import {
  buildStickyIllustrationObservation,
  clearStickyIllustrationInstanceState,
  selectActiveStickyExplanation,
  setStickyIllustrationInstanceState,
  STICKY_ILLUSTRATION_WIDE_BREAKPOINT_REM,
  useStickyIllustrationInstanceState,
  type StickyIllustrationObservation,
} from "./sticky-illustration-state";

import "./sticky-illustration.css";

const FULL_ROOT_THRESHOLDS: readonly number[] = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
const READING_BAND_ROOT_MARGIN = "-35% 0px -64% 0px";
const READING_BAND_THRESHOLDS: readonly number[] = [0];
const SCROLLABLE_OVERFLOW_VALUES = new Set(["auto", "scroll", "overlay"]);
const SCROLL_CONTAINER_EDGE_TOLERANCE_PX = 1;

export function StickyIllustrationLayoutRuntimeView(props: LayoutRuntimeViewProps) {
  const layoutId = readNonEmptyId(props.node.attrs["id"]);
  const options = readStickyIllustrationOptions(props.node.attrs["options"]);
  const steps = useMemo(() => readStickyIllustrationSteps(props.node), [props.node]);
  const stepIdsKey = steps.map((step) => step.sectionId).join("|");
  const shellRef = useRef<HTMLDivElement | null>(null);
  const instanceState = useStickyIllustrationInstanceState(props.editor, layoutId);
  const activeHighlight = resolveActiveHighlight(
    steps,
    instanceState.mode === "active" ? instanceState.activeSectionId : null,
  );

  useEffect(() => {
    const shellElement = shellRef.current;
    if (!shellElement || !layoutId) return;

    const ownerDocument = shellElement.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow) return;

    const stepIds = stepIdsKey.length > 0 ? stepIdsKey.split("|") : [];
    const stepOrderById = new Map<string, number>(stepIds.map((id, index) => [id, index]));

    let disposed = false;
    let activeScrollRoot: HTMLElement | null = null;
    let fullObserver: IntersectionObserver | null = null;
    let bandObserver: IntersectionObserver | null = null;
    let scrollRootResizeObserver: ResizeObserver | null = null;
    let observedElements: HTMLElement[] = [];
    let scheduledSyncFrame: number | null = null;

    const scheduleLifecycleSync = (): void => {
      if (disposed || scheduledSyncFrame !== null) return;
      if (typeof ownerWindow.requestAnimationFrame === "function") {
        scheduledSyncFrame = ownerWindow.requestAnimationFrame(() => {
          scheduledSyncFrame = null;
          syncObservationLifecycle();
        });
      } else {
        syncObservationLifecycle();
      }
    };

    const reducedMotionQuery =
      typeof ownerWindow.matchMedia === "function"
        ? ownerWindow.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const isReducedMotion = (): boolean => Boolean(reducedMotionQuery?.matches);
    const hasIntersectionObserver = (): boolean =>
      typeof ownerWindow.IntersectionObserver === "function";

    // CSS `@container (min-width: 36rem)` measures the container's content-box inline size,
    // NOT its border-box width. Subtract padding and border so tinted surfaces agree with CSS.
    const isWideLayout = (): boolean => {
      if (stepIds.length === 0) return false;
      const rootFontSize = readRootFontSizePx(ownerDocument, ownerWindow);
      const breakpointPx = STICKY_ILLUSTRATION_WIDE_BREAKPOINT_REM * rootFontSize;
      const contentWidth = readContentBoxInlineSize(shellElement, ownerWindow);
      return contentWidth >= breakpointPx - 0.01;
    };

    const disconnectIntersectionObservers = (): void => {
      fullObserver?.disconnect();
      fullObserver = null;
      bandObserver?.disconnect();
      bandObserver = null;
      scrollRootResizeObserver?.disconnect();
      scrollRootResizeObserver = null;
      activeScrollRoot = null;
      observedElements = [];
    };

    const queryOwnedExplanationElements = (): Array<{
      readonly element: HTMLElement;
      readonly sectionId: string;
      readonly orderIndex: number;
    }> => {
      const elements: Array<{
        readonly element: HTMLElement;
        readonly sectionId: string;
        readonly orderIndex: number;
      }> = [];
      const candidates = shellElement.querySelectorAll<HTMLElement>(
        '[data-node="section"][data-definition="sticky-illustration"][data-id]',
      );
      for (const candidate of candidates) {
        const sectionId = candidate.getAttribute("data-id");
        if (!sectionId) continue;
        const orderIndex = stepOrderById.get(sectionId);
        if (orderIndex === undefined) continue;
        elements.push({ element: candidate, sectionId, orderIndex });
      }
      elements.sort((left, right) => left.orderIndex - right.orderIndex);
      return elements;
    };

    const evaluateActiveFromGeometry = (scrollRoot: HTMLElement | null): void => {
      if (disposed) return;
      const owned = queryOwnedExplanationElements();
      const fallbackSectionId = stepIds[0] ?? null;
      if (owned.length === 0) {
        setStickyIllustrationInstanceState(props.editor, layoutId, {
          mode: "active",
          activeSectionId: fallbackSectionId,
        });
        return;
      }

      const rootBounds = resolveRootBounds(scrollRoot, ownerWindow);
      const observations: StickyIllustrationObservation[] = owned.map(
        ({ element, sectionId, orderIndex }) =>
          buildStickyIllustrationObservation({
            sectionId,
            orderIndex,
            elementRect: element.getBoundingClientRect(),
            rootTop: rootBounds.top,
            rootBottom: rootBounds.bottom,
          }),
      );

      const nextSectionId = selectActiveStickyExplanation(observations, {
        rootHeight: Math.max(1, rootBounds.bottom - rootBounds.top),
        fallbackSectionId,
      });

      setStickyIllustrationInstanceState(props.editor, layoutId, {
        mode: "active",
        activeSectionId: nextSectionId,
      });
    };

    const syncObservationLifecycle = (): void => {
      if (disposed) return;
      if (isReducedMotion() || !isWideLayout() || !hasIntersectionObserver()) {
        disconnectIntersectionObservers();
        setStickyIllustrationInstanceState(props.editor, layoutId, {
          mode: "linear",
          activeSectionId: null,
        });
        return;
      }

      const scrollRoot = resolveScrollContainer(shellElement, ownerWindow);
      const owned = queryOwnedExplanationElements();
      const nextElements = owned.map((entry) => entry.element);
      const sameObservedSet =
        fullObserver !== null &&
        activeScrollRoot === scrollRoot &&
        observedElements.length === nextElements.length &&
        observedElements.every((element, index) => element === nextElements[index]);

      if (sameObservedSet) {
        evaluateActiveFromGeometry(scrollRoot);
        return;
      }

      disconnectIntersectionObservers();
      activeScrollRoot = scrollRoot;
      observedElements = nextElements;

      const ObserverCtor = ownerWindow.IntersectionObserver;

      if (typeof ObserverCtor === "function" && owned.length > 0) {
        const handleIntersections = (): void => {
          evaluateActiveFromGeometry(activeScrollRoot);
        };

        fullObserver = new ObserverCtor(handleIntersections, {
          root: scrollRoot,
          threshold: [...FULL_ROOT_THRESHOLDS],
        });
        bandObserver = new ObserverCtor(handleIntersections, {
          root: scrollRoot,
          rootMargin: READING_BAND_ROOT_MARGIN,
          threshold: [...READING_BAND_THRESHOLDS],
        });

        for (const { element } of owned) {
          fullObserver.observe(element);
          bandObserver.observe(element);
        }
      }

      if (scrollRoot && typeof ownerWindow.ResizeObserver === "function") {
        scrollRootResizeObserver = new ownerWindow.ResizeObserver(() => {
          scheduleLifecycleSync();
        });
        scrollRootResizeObserver.observe(scrollRoot);
      }

      evaluateActiveFromGeometry(scrollRoot);
    };

    const handleFocusIn = (event: FocusEvent): void => {
      if (disposed || isReducedMotion() || !isWideLayout() || !hasIntersectionObserver()) return;
      const ElementCtor = ownerWindow.Element;
      if (!ElementCtor || !(event.target instanceof ElementCtor)) return;
      const sectionElement = event.target.closest<HTMLElement>(
        '[data-node="section"][data-definition="sticky-illustration"][data-id]',
      );
      if (!sectionElement || !shellElement.contains(sectionElement)) return;
      const sectionId = sectionElement.getAttribute("data-id");
      if (!sectionId || !stepOrderById.has(sectionId)) return;

      setStickyIllustrationInstanceState(props.editor, layoutId, {
        mode: "active",
        activeSectionId: sectionId,
      });
    };

    const handleReducedMotionChange = (): void => {
      syncObservationLifecycle();
    };

    const shellResizeObserver =
      typeof ownerWindow.ResizeObserver === "function"
        ? new ownerWindow.ResizeObserver(() => {
            scheduleLifecycleSync();
          })
        : null;
    shellResizeObserver?.observe(shellElement);

    const MutationObserverCtor = ownerWindow.MutationObserver ?? MutationObserver;
    const mutationObserver =
      typeof MutationObserverCtor === "function"
        ? new MutationObserverCtor(() => {
            if (disposed || isReducedMotion() || !isWideLayout() || !hasIntersectionObserver()) {
              return;
            }
            const current = queryOwnedExplanationElements().map((entry) => entry.element);
            const changed =
              current.length !== observedElements.length ||
              current.some((element, index) => element !== observedElements[index]);
            if (changed) {
              scheduleLifecycleSync();
            }
          })
        : null;
    mutationObserver?.observe(shellElement, {
      childList: true,
      subtree: true,
    });

    shellElement.addEventListener("focusin", handleFocusIn);

    if (reducedMotionQuery) {
      if (typeof reducedMotionQuery.addEventListener === "function") {
        reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
      } else if (typeof reducedMotionQuery.addListener === "function") {
        reducedMotionQuery.addListener(handleReducedMotionChange);
      }
    }

    syncObservationLifecycle();

    return () => {
      disposed = true;
      if (scheduledSyncFrame !== null && typeof ownerWindow.cancelAnimationFrame === "function") {
        ownerWindow.cancelAnimationFrame(scheduledSyncFrame);
        scheduledSyncFrame = null;
      }
      disconnectIntersectionObservers();
      shellResizeObserver?.disconnect();
      mutationObserver?.disconnect();
      shellElement.removeEventListener("focusin", handleFocusIn);
      if (reducedMotionQuery) {
        if (typeof reducedMotionQuery.removeEventListener === "function") {
          reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
        } else if (typeof reducedMotionQuery.removeListener === "function") {
          reducedMotionQuery.removeListener(handleReducedMotionChange);
        }
      }
      clearStickyIllustrationInstanceState(props.editor, layoutId);
    };
  }, [layoutId, props.editor, stepIdsKey]);

  return (
    <StickyIllustrationShell
      shellRef={shellRef}
      activeHighlight={activeHighlight}
      className="sc-course-sticky-illustration--runtime"
      explanationCount={steps.length}
      options={options}
      revealTarget={isFlowRevealAppearance(options.appearance)}
      sectionCount={props.node.childCount}
      stickyMode={instanceState.mode}
    >
      <NodeViewContent className="sc-course-sticky-illustration__sections" />
    </StickyIllustrationShell>
  );
}

export function StickyIllustrationSectionRuntimeView(props: SectionRuntimeViewProps) {
  const layoutId = readNonEmptyId(props.layoutNode?.attrs["id"]);
  const sectionId = readNonEmptyId(props.node.attrs["id"]);
  const role = readStickyIllustrationSectionRole(props.node.attrs["role"]);
  const sectionOptions = readStickyIllustrationSectionOptions(props.node.attrs["options"]);
  const steps = useMemo(() => readStickyIllustrationSteps(props.layoutNode), [props.layoutNode]);
  const primaryMediaSectionId = findPrimaryMediaSectionId(props.layoutNode);
  const isPrimaryMedia =
    role === "media" && sectionId !== null && sectionId === primaryMediaSectionId;
  const instanceState = useStickyIllustrationInstanceState(props.editor, layoutId);
  const activeHighlight = resolveActiveHighlight(
    steps,
    instanceState.mode === "active" ? instanceState.activeSectionId : null,
  );
  const isActive =
    role === "explanation" &&
    instanceState.mode === "active" &&
    sectionId !== null &&
    activeHighlight?.sectionId === sectionId;

  const mediaFrameRef = useRef<HTMLDivElement | null>(null);
  const highlightLayerRef = useRef<HTMLDivElement | null>(null);
  const showHighlightOverlay =
    role === "media" &&
    isPrimaryMedia &&
    instanceState.mode === "active" &&
    activeHighlight !== null;

  useEffect(() => {
    if (!showHighlightOverlay) return;
    const mediaFrame = mediaFrameRef.current;
    const highlightLayer = highlightLayerRef.current;
    if (!mediaFrame || !highlightLayer) return;

    const ownerWindow = mediaFrame.ownerDocument.defaultView;
    const syncStageMetrics = (): void => {
      const stage = mediaFrame.querySelector<HTMLElement>(".sc-course-image-block__stage");
      if (!stage) {
        highlightLayer.style.removeProperty("--sc-sticky-highlight-stage-top");
        highlightLayer.style.removeProperty("--sc-sticky-highlight-stage-height");
        return;
      }
      const frameRect = mediaFrame.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      if (stageRect.height <= 0) return;
      highlightLayer.style.setProperty(
        "--sc-sticky-highlight-stage-top",
        `${Math.max(0, stageRect.top - frameRect.top)}px`,
      );
      highlightLayer.style.setProperty(
        "--sc-sticky-highlight-stage-height",
        `${stageRect.height}px`,
      );
    };

    let rafId: number | null = null;
    const scheduleStageMetrics = (): void => {
      if (!ownerWindow || typeof ownerWindow.requestAnimationFrame !== "function") {
        syncStageMetrics();
        return;
      }
      if (rafId !== null) return;
      rafId = ownerWindow.requestAnimationFrame(() => {
        rafId = null;
        syncStageMetrics();
      });
    };

    syncStageMetrics();

    if (!ownerWindow || typeof ownerWindow.ResizeObserver !== "function") return;
    const resizeObserver = new ownerWindow.ResizeObserver(scheduleStageMetrics);
    resizeObserver.observe(mediaFrame);
    const stage = mediaFrame.querySelector<HTMLElement>(".sc-course-image-block__stage");
    if (stage) resizeObserver.observe(stage);

    return () => {
      if (rafId !== null && typeof ownerWindow.cancelAnimationFrame === "function") {
        ownerWindow.cancelAnimationFrame(rafId);
      }
      resizeObserver.disconnect();
    };
  }, [showHighlightOverlay, activeHighlight?.sectionId]);

  return (
    <StickyIllustrationSectionSurface
      activeHighlight={activeHighlight}
      highlight={role === "explanation" ? sectionOptions.highlight : null}
      highlightLayerRef={highlightLayerRef}
      isActive={isActive}
      isPrimaryMedia={isPrimaryMedia}
      mediaFrameRef={mediaFrameRef}
      role={role}
      stickyMode={instanceState.mode}
    >
      <NodeViewContent className="sc-layout-section__content sc-course-sticky-illustration__section-content" />
    </StickyIllustrationSectionSurface>
  );
}

export function stickyIllustrationRuntimeSectionFrame(
  _props: SectionRuntimeViewProps,
): SectionRuntimeFrameOptions {
  return {
    className: "sc-course-sticky-illustration__section",
  };
}

function resolveActiveHighlight(
  steps: readonly StickyIllustrationStepSummary[],
  activeSectionId: string | null,
): StickyIllustrationActiveHighlight | null {
  if (steps.length === 0) return null;
  const matched =
    (activeSectionId ? steps.find((step) => step.sectionId === activeSectionId) : undefined) ??
    steps[0];
  if (!matched) return null;

  return {
    sectionId: matched.sectionId,
    highlight: matched.highlight,
    label: matched.resolvedLabel,
    stepNumber: matched.orderIndex + 1,
    totalSteps: steps.length,
  };
}

function readNonEmptyId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readRootFontSizePx(ownerDocument: Document, ownerWindow: Window): number {
  const computed = ownerWindow.getComputedStyle(ownerDocument.documentElement).fontSize;
  const parsed = Number.parseFloat(computed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 16;
}

function readContentBoxInlineSize(element: HTMLElement, ownerWindow: Window): number {
  const computed = ownerWindow.getComputedStyle(element);
  const borderBoxWidth = element.getBoundingClientRect().width;
  const paddingLeft = Number.parseFloat(computed.paddingLeft) || 0;
  const paddingRight = Number.parseFloat(computed.paddingRight) || 0;
  const borderLeft = Number.parseFloat(computed.borderLeftWidth) || 0;
  const borderRight = Number.parseFloat(computed.borderRightWidth) || 0;
  return Math.max(0, borderBoxWidth - paddingLeft - paddingRight - borderLeft - borderRight);
}

function resolveRootBounds(
  scrollRoot: HTMLElement | null,
  ownerWindow: Window,
): { readonly top: number; readonly bottom: number } {
  if (scrollRoot) {
    const rect = scrollRoot.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  }
  return { top: 0, bottom: ownerWindow.innerHeight };
}

function resolveScrollContainer(element: HTMLElement, ownerWindow: Window): HTMLElement | null {
  const ownerDocument = element.ownerDocument;
  let current = element.parentElement;

  while (current && current !== ownerDocument.body && current !== ownerDocument.documentElement) {
    const overflowY = ownerWindow.getComputedStyle(current).overflowY;
    if (SCROLLABLE_OVERFLOW_VALUES.has(overflowY)) {
      if (
        overflowY === "scroll" ||
        current.scrollHeight > current.clientHeight + SCROLL_CONTAINER_EDGE_TOLERANCE_PX ||
        (current.clientHeight > 0 &&
          current.clientHeight < ownerWindow.innerHeight - SCROLL_CONTAINER_EDGE_TOLERANCE_PX)
      ) {
        return current;
      }
    }
    current = current.parentElement;
  }

  return null;
}
