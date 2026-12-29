import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";

import { inertOthers } from "@/ui/overlays/inert-others";
import { cn } from "@/lib/cn";

import { EditorRailViewport } from "./EditorRailViewport";
import {
  computeEditorShellDockLayout,
  defaultLeftDockInlineWidth,
  defaultRightDockInlineWidth,
  measurePreferredDockInlineWidth,
  type EditorShellDockLayoutResult,
  type EditorShellDockSide,
} from "./editor-shell-dock-layout";
import "./editor-shell.css";

export type EditorShellScrollModel = "page" | "contained";
export type {
  EditorShellDockLayoutResult,
  EditorShellDockPresentation,
  EditorShellDockSide,
} from "./editor-shell-dock-layout";

export interface EditorShellProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Primary work surface — the document editor or any future stage mode. */
  stage: ReactNode;
  /** Optional ref for overlay geometry that must use the unscaled editor stage. */
  stageRef?: Ref<HTMLDivElement>;
  /** Optional shell-local workspace below the Surface viewport. */
  bottomWorkspace?: ReactNode;
  /**
   * Optional vertical left-rail tool surface (rich-text formatting pill,
   * etc.). Vertically centered in the viewport.
   */
  leftRail?: ReactNode;
  /** Reserve the left-rail column before its content is ready. */
  reserveLeftRail?: boolean;
  /**
   * Optional vertical right-rail tool surface (block insert pill, etc.).
   * Vertically centered in the viewport. Sits between the stage and the
   * dock when both are present.
   */
  rightRail?: ReactNode;
  /** Reserve the right-rail column before its content is ready. */
  reserveRightRail?: boolean;
  /** Optional wide left navigator surface — Document Outline, hierarchy browser, etc. */
  leftNavigatorDock?: ReactNode;
  /** Optional wide right-side dock surface — agent panel, review, etc. */
  dock?: ReactNode;
  /** Called when an overlaid left navigator dock is dismissed via Escape or backdrop click. */
  onLeftNavigatorDockDismiss?: () => void;
  /** Called when an overlaid right dock is dismissed via Escape or backdrop click. */
  onDockDismiss?: () => void;
  /** Optional hint for which dock takes precedence when both are mounted in overlay space. */
  activeOverlayDock?: EditorShellDockSide;
  /** Optional observer for responsive inline/overlay dock layout state. */
  onDockLayoutChange?: (layout: EditorShellDockLayoutResult) => void;
  /**
   * How the editor content scrolls.
   *
   * `page`: the document/window scrolls, so rails sit below the sticky
   * app header.
   * `contained`: the editor body owns the scrollport below the app header,
   * so rails stick to the top of that scrollport.
   */
  scrollModel?: EditorShellScrollModel;
}

const NESTED_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  "[data-radix-popper-content-wrapper]",
  ".sc-app-sheet-content",
].join(", ");

const OPEN_MODAL_SELECTOR = [
  '.sc-app-sheet-content[data-state="open"]',
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
].join(", ");

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function findTopLevelOverlayHosts(root: HTMLElement): HTMLElement[] {
  const hosts = Array.from(root.querySelectorAll<HTMLElement>("[data-scaffold-overlay-host]"));
  if (hosts.length <= 1) return hosts;
  return hosts.filter((host) => !hosts.some((other) => other !== host && other.contains(host)));
}

function collectInertSiblings(root: HTMLElement, keepTargets: readonly HTMLElement[]): Element[] {
  const keep = new Set<Node>();
  const stop = new Set<Node>(keepTargets);
  for (const target of keepTargets) {
    let current: Node | null = target;
    while (current && current !== root) {
      keep.add(current);
      current = current.parentNode;
    }
  }
  const siblings: Element[] = [];
  const walk = (parent: Element) => {
    if (stop.has(parent)) return;
    for (const child of Array.from(parent.children)) {
      if (keep.has(child)) {
        walk(child);
      } else {
        siblings.push(child);
      }
    }
  };
  walk(root);
  return siblings;
}

function sameElementList(a: readonly Element[], b: readonly Element[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface ShellMetrics {
  readonly shellWidth: number | null;
  readonly remPx: number;
  readonly leftInlineWidth: number;
  readonly rightInlineWidth: number;
}

/**
 * Layout container for the editor's content row. Owns the canvas
 * background, the gap between Stage and Dock, and the responsive
 * overlay drawer adaptation when available width cannot fit inline
 * docks alongside a usable Stage. Each slot keeps control of its
 * landmark element (`section` vs `aside` vs `div`) and applies its
 * own named surface class.
 *
 * Document mode (page / slideshow / branching) lives inside the Stage
 * slot — the shell is mode-agnostic.
 *
 * Column order (left → right): leftNavigatorDock · leftRail · stage · rightRail · dock.
 * Rails live inside reserved shell columns so their horizontal position is
 * always measured in the same coordinate system as the stage and dock. They
 * use sticky vertical positioning to stay centered while the editor scrolls.
 */
export function EditorShell({
  stage,
  stageRef,
  bottomWorkspace,
  leftRail,
  reserveLeftRail = false,
  rightRail,
  reserveRightRail = false,
  leftNavigatorDock,
  dock,
  onLeftNavigatorDockDismiss,
  onDockDismiss,
  activeOverlayDock,
  onDockLayoutChange,
  scrollModel = "page",
  className,
  ...rest
}: EditorShellProps) {
  const hasLeftDock = Boolean(leftNavigatorDock);
  const hasRightDock = Boolean(dock);
  const hasLeftRail = Boolean(leftRail || reserveLeftRail);
  const hasRightRail = Boolean(rightRail || reserveRightRail);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const remProbeRef = useRef<HTMLSpanElement | null>(null);
  const centreRef = useRef<HTMLDivElement | null>(null);
  const leftDockSlotRef = useRef<HTMLDivElement | null>(null);
  const rightDockSlotRef = useRef<HTMLDivElement | null>(null);
  const cachedLeftWidthRef = useRef<number | null>(null);
  const cachedRightWidthRef = useRef<number | null>(null);

  const [internalSideState, setInternalSideState] = useState<{
    readonly side: EditorShellDockSide;
    readonly prevLeft: boolean;
    readonly prevRight: boolean;
  }>(() => ({
    side: hasRightDock && !hasLeftDock ? "right" : "left",
    prevLeft: hasLeftDock,
    prevRight: hasRightDock,
  }));

  let internalActiveSide = internalSideState.side;
  if (internalSideState.prevLeft !== hasLeftDock || internalSideState.prevRight !== hasRightDock) {
    if (
      hasRightDock &&
      !internalSideState.prevRight &&
      !(hasLeftDock && !internalSideState.prevLeft)
    ) {
      internalActiveSide = "right";
    } else if (hasLeftDock && !internalSideState.prevLeft) {
      internalActiveSide = "left";
    } else if (hasLeftDock && !hasRightDock) {
      internalActiveSide = "left";
    } else if (hasRightDock && !hasLeftDock) {
      internalActiveSide = "right";
    }
    setInternalSideState({
      side: internalActiveSide,
      prevLeft: hasLeftDock,
      prevRight: hasRightDock,
    });
  }

  const [metrics, setMetrics] = useState<ShellMetrics>(() => ({
    shellWidth: null,
    remPx: 16,
    leftInlineWidth: defaultLeftDockInlineWidth(1280, 16),
    rightInlineWidth: defaultRightDockInlineWidth(),
  }));

  useLayoutEffect(() => {
    const shellEl = shellRef.current;
    if (!shellEl) return;

    const measure = () => {
      const nextShellWidth = shellEl.getBoundingClientRect().width;
      const doc = shellEl.ownerDocument;
      const win = doc.defaultView;
      const remFromProbe = remProbeRef.current?.getBoundingClientRect().width ?? 0;
      const nextRemPx =
        remFromProbe > 0
          ? remFromProbe
          : Number.parseFloat(win?.getComputedStyle(doc.documentElement).fontSize ?? "") || 16;
      const viewportWidth = win?.innerWidth || nextShellWidth;
      const defaultLeft = defaultLeftDockInlineWidth(viewportWidth, nextRemPx);
      const defaultRight = defaultRightDockInlineWidth();

      const nextLeftWidth = hasLeftDock
        ? measurePreferredDockInlineWidth(
            leftDockSlotRef.current,
            defaultLeft,
            cachedLeftWidthRef.current,
          )
        : defaultLeft;
      const nextRightWidth = hasRightDock
        ? measurePreferredDockInlineWidth(
            rightDockSlotRef.current,
            defaultRight,
            cachedRightWidthRef.current,
          )
        : defaultRight;

      if (
        hasLeftDock &&
        leftDockSlotRef.current?.dataset["presentation"] !== "overlay" &&
        nextLeftWidth > 0
      ) {
        cachedLeftWidthRef.current = nextLeftWidth;
      }
      if (
        hasRightDock &&
        rightDockSlotRef.current?.dataset["presentation"] !== "overlay" &&
        nextRightWidth > 0
      ) {
        cachedRightWidthRef.current = nextRightWidth;
      }

      setMetrics((current) => {
        if (
          current.shellWidth !== null &&
          Math.abs(current.shellWidth - nextShellWidth) < 0.5 &&
          Math.abs(current.remPx - nextRemPx) < 0.25 &&
          Math.abs(current.leftInlineWidth - nextLeftWidth) < 0.5 &&
          Math.abs(current.rightInlineWidth - nextRightWidth) < 0.5
        ) {
          return current;
        }
        return {
          shellWidth: nextShellWidth,
          remPx: nextRemPx,
          leftInlineWidth: nextLeftWidth,
          rightInlineWidth: nextRightWidth,
        };
      });
    };

    measure();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(shellEl);
    if (remProbeRef.current) observer.observe(remProbeRef.current);
    return () => observer.disconnect();
  }, [hasLeftDock, hasRightDock]);

  const dockLayout = computeEditorShellDockLayout({
    shellWidth: metrics.shellWidth,
    remPx: metrics.remPx,
    hasLeftDock,
    hasRightDock,
    leftDockInlineWidth: metrics.leftInlineWidth,
    rightDockInlineWidth: metrics.rightInlineWidth,
    hasLeftRail,
    hasRightRail,
    activeOverlaySide: activeOverlayDock ?? internalActiveSide,
  });

  const {
    leftPresentation,
    rightPresentation,
    activeOverlaySide,
    hiddenOverlaySide,
    canFitBothInline,
    canFitLeftInline,
    canFitRightInline,
  } = dockLayout;

  useEffect(() => {
    onDockLayoutChange?.({
      leftPresentation,
      rightPresentation,
      activeOverlaySide,
      hiddenOverlaySide,
      canFitBothInline,
      canFitLeftInline,
      canFitRightInline,
    });
  }, [
    activeOverlaySide,
    canFitBothInline,
    canFitLeftInline,
    canFitRightInline,
    hiddenOverlaySide,
    leftPresentation,
    onDockLayoutChange,
    rightPresentation,
  ]);

  const isOverlayActive = activeOverlaySide !== null;
  const syncCentreIsolationRef = useRef<(() => void) | null>(null);

  // Keep the background workspace (rails, editor surface, bottom panel) inert while
  // an overlay dock covers it using one coherent inertOthers mechanism so keyboard/AT
  // isolation preserves original attributes and nested modal ownership, while keeping
  // nested overlay portal hosts (e.g., Surface/Block settings sheets) reachable across
  // late mount, replacement, and removal.
  useLayoutEffect(() => {
    const centreEl = centreRef.current;
    if (!centreEl || !isOverlayActive) {
      syncCentreIsolationRef.current = null;
      return;
    }

    let undoInert: (() => void) | null = null;
    let appliedHosts: HTMLElement[] = [];
    let appliedSiblings: Element[] = [];
    let disposed = false;

    const syncIsolation = () => {
      if (disposed || !centreEl.isConnected) return;
      const nextHosts = findTopLevelOverlayHosts(centreEl);
      const nextSiblings = collectInertSiblings(centreEl, nextHosts);
      if (
        undoInert !== null &&
        sameElementList(appliedHosts, nextHosts) &&
        sameElementList(appliedSiblings, nextSiblings)
      ) {
        return;
      }
      undoInert?.();
      undoInert = inertOthers(nextHosts, centreEl, "data-sc-editor-shell-inert");
      appliedHosts = nextHosts;
      appliedSiblings = nextSiblings;
    };

    syncCentreIsolationRef.current = syncIsolation;
    syncIsolation();

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            syncIsolation();
          })
        : null;
    observer?.observe(centreEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-scaffold-overlay-host"],
    });

    return () => {
      disposed = true;
      if (syncCentreIsolationRef.current === syncIsolation) {
        syncCentreIsolationRef.current = null;
      }
      observer?.disconnect();
      undoInert?.();
      undoInert = null;
    };
  }, [isOverlayActive]);

  useLayoutEffect(() => {
    if (isOverlayActive) {
      syncCentreIsolationRef.current?.();
    }
  });

  const prevFocusStateRef = useRef<{
    left: boolean;
    right: boolean;
    activeOverlaySide: EditorShellDockSide | null;
    hiddenOverlaySide: EditorShellDockSide | null;
  }>({
    left: false,
    right: false,
    activeOverlaySide: null,
    hiddenOverlaySide: null,
  });

  // Move focus into a newly opened or switched overlay dock without stealing focus
  // from header controls (such as the Document title input) during a window resize.
  // Also recover keyboard focus if closing an overlay leaves a remaining dock inline
  // and focus drops to body without a host handler claiming it.
  useEffect(() => {
    const prev = prevFocusStateRef.current;
    prevFocusStateRef.current = {
      left: hasLeftDock,
      right: hasRightDock,
      activeOverlaySide,
      hiddenOverlaySide,
    };

    if (activeOverlaySide === null) {
      const closedOverlayToInlineDock =
        prev.activeOverlaySide !== null &&
        prev.hiddenOverlaySide !== null &&
        ((prev.left && !hasLeftDock && hasRightDock) ||
          (prev.right && !hasRightDock && hasLeftDock));
      if (!closedOverlayToInlineDock) return;

      const remainingSlot =
        prev.hiddenOverlaySide === "left" ? leftDockSlotRef.current : rightDockSlotRef.current;
      if (!remainingSlot) return;

      const ownerDocument = remainingSlot.ownerDocument;
      const frame = requestAnimationFrame(() => {
        if (!remainingSlot.isConnected) return;
        const activeElement = ownerDocument.activeElement;
        if (
          activeElement &&
          activeElement !== ownerDocument.body &&
          activeElement !== ownerDocument.documentElement
        ) {
          return;
        }
        const firstFocusable = remainingSlot.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        if (firstFocusable) {
          firstFocusable.focus({ preventScroll: true });
        }
      });
      return () => cancelAnimationFrame(frame);
    }

    const activeSlot =
      activeOverlaySide === "left" ? leftDockSlotRef.current : rightDockSlotRef.current;
    if (!activeSlot) return;

    const ownerDocument = activeSlot.ownerDocument;
    const activeElement = ownerDocument.activeElement;
    if (activeElement && activeSlot.contains(activeElement)) return;

    const justOpened =
      (activeOverlaySide === "left" && !prev.left) ||
      (activeOverlaySide === "right" && !prev.right);
    const switchedOverlay =
      prev.activeOverlaySide !== null && prev.activeOverlaySide !== activeOverlaySide;
    const focusInsideNestedOverlayHost =
      activeElement instanceof Element &&
      activeElement.closest("[data-scaffold-overlay-host]") !== null;
    const focusLostToInertCentre =
      !activeElement ||
      activeElement === ownerDocument.body ||
      (Boolean(centreRef.current?.contains(activeElement)) && !focusInsideNestedOverlayHost);

    if (!justOpened && !switchedOverlay && !focusLostToInertCentre) return;

    const firstFocusable = activeSlot.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    if (firstFocusable) {
      firstFocusable.focus({ preventScroll: true });
    } else {
      activeSlot.focus({ preventScroll: true });
    }
  }, [activeOverlaySide, hasLeftDock, hasRightDock, hiddenOverlaySide]);

  useEffect(() => {
    if (activeOverlaySide === null) return;
    const shellEl = shellRef.current;
    if (!shellEl) return;
    const ownerDocument = shellEl.ownerDocument;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        (event.target instanceof Element && event.target.closest(NESTED_OVERLAY_SELECTOR)) ||
        ownerDocument.querySelector(OPEN_MODAL_SELECTOR) !== null
      ) {
        return;
      }
      const dismiss = activeOverlaySide === "left" ? onLeftNavigatorDockDismiss : onDockDismiss;
      if (!dismiss) return;
      event.preventDefault();
      dismiss();
    };

    ownerDocument.addEventListener("keydown", handleKeyDown);
    return () => ownerDocument.removeEventListener("keydown", handleKeyDown);
  }, [activeOverlaySide, onDockDismiss, onLeftNavigatorDockDismiss]);

  const hasBottomWorkspace = Boolean(bottomWorkspace);
  useEffect(() => {
    const shell = shellRef.current;
    const centre = centreRef.current;
    const view = shell?.ownerDocument.defaultView;
    if (scrollModel !== "page" || !hasBottomWorkspace || !shell || !centre || !view) return;
    const stage = centre.querySelector(":scope > .sc-editor-centre-row .sc-editor-stage");
    const slot = centre.querySelector(":scope > .sc-editor-bottom-panel-slot");
    if (!stage || !slot) return;

    let frame = 0;
    const revealStageFocus = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".sc-editor-shell") !== shell) return;
      if (target.closest(NESTED_OVERLAY_SELECTOR) || target.closest("[data-scaffold-overlay-host]"))
        return;

      // The editable host's bounds describe the document, while native focus tracks its caret.
      if (target instanceof HTMLElement && target.isContentEditable) return;

      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(() => {
        if (shell.ownerDocument.activeElement !== target) return;
        const panel = slot.querySelector(".sc-editor-bottom-panel");
        if (!panel || view.getComputedStyle(panel).position !== "sticky") return;

        const focus = target.getBoundingClientRect();
        const workspace = panel.getBoundingClientRect();
        if (
          focus.width === 0 ||
          focus.height === 0 ||
          focus.bottom <= workspace.top ||
          focus.top >= view.innerHeight ||
          focus.left < workspace.left ||
          focus.right > workspace.right ||
          focus.top >= workspace.bottom
        ) {
          return;
        }

        // A local scrollport owns sticky positioning in embedded shells.
        for (let ancestor = panel.parentElement; ancestor; ancestor = ancestor.parentElement) {
          if (ancestor === shell.ownerDocument.body) break;
          if (/^(auto|scroll|hidden|overlay)$/.test(view.getComputedStyle(ancestor).overflowY)) {
            return;
          }
        }

        view.scrollBy({ top: focus.bottom - workspace.top + 8, behavior: "instant" });
      });
    };

    stage.addEventListener("focusin", revealStageFocus);
    return () => {
      view.cancelAnimationFrame(frame);
      stage.removeEventListener("focusin", revealStageFocus);
    };
  }, [scrollModel, hasBottomWorkspace]);

  const handleBackdropClick = () => {
    if (activeOverlaySide === "left") {
      onLeftNavigatorDockDismiss?.();
    } else if (activeOverlaySide === "right") {
      onDockDismiss?.();
    }
  };

  return (
    <div
      ref={shellRef}
      className={cn("sc-editor-shell", className)}
      data-dock-overlay={activeOverlaySide ?? undefined}
      data-scroll-model={scrollModel}
      {...rest}
    >
      {leftNavigatorDock ? (
        <div
          ref={leftDockSlotRef}
          className="sc-editor-dock-slot"
          data-side="left"
          data-presentation={leftPresentation}
          data-overlay-hidden={hiddenOverlaySide === "left" ? "true" : undefined}
          tabIndex={leftPresentation === "overlay" && hiddenOverlaySide !== "left" ? -1 : undefined}
        >
          {leftNavigatorDock}
        </div>
      ) : null}
      <div ref={centreRef} className="sc-editor-centre">
        <div className="sc-editor-centre-row">
          <span ref={remProbeRef} className="sc-editor-rem-probe" aria-hidden="true" />
          {leftRail || reserveLeftRail ? (
            <div className="sc-editor-rail-slot" data-side="left">
              {leftRail ? (
                <div className="sc-editor-rail" data-side="left">
                  <EditorRailViewport side="left">{leftRail}</EditorRailViewport>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="sc-editor-stage-column">
            <div ref={stageRef} className="sc-editor-stage">
              {stage}
            </div>
          </div>
          {rightRail || reserveRightRail ? (
            <div className="sc-editor-rail-slot" data-side="right">
              {rightRail ? (
                <div className="sc-editor-rail" data-side="right">
                  <EditorRailViewport side="right">{rightRail}</EditorRailViewport>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        {bottomWorkspace ? (
          <div className="sc-editor-bottom-panel-slot">{bottomWorkspace}</div>
        ) : null}
      </div>
      {dock ? (
        <div
          ref={rightDockSlotRef}
          className="sc-editor-dock-slot"
          data-side="right"
          data-presentation={rightPresentation}
          data-overlay-hidden={hiddenOverlaySide === "right" ? "true" : undefined}
          tabIndex={
            rightPresentation === "overlay" && hiddenOverlaySide !== "right" ? -1 : undefined
          }
        >
          {dock}
        </div>
      ) : null}
      {activeOverlaySide !== null ? (
        <div
          aria-hidden="true"
          className="sc-editor-dock-backdrop"
          data-testid="editor-dock-backdrop"
          onClick={handleBackdropClick}
        />
      ) : null}
    </div>
  );
}
