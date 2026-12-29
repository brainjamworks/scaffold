import { useEffect } from "react";

import {
  FLOW_APPEARANCE_ATTR,
  FLOW_REVEAL_ITEM_ATTR,
  FLOW_REVEAL_MAX_STAGGER_INDEX,
  FLOW_REVEAL_STATE_ATTR,
  FLOW_REVEAL_TARGET_ATTR,
  isFlowRevealAppearance,
  readFlowAppearance,
} from "@/editor/arrangements/layout/shared/model/flow-appearance";

const REVEAL_INTERSECTION_THRESHOLD = 0.01;
const REVEAL_EDGE_TOLERANCE_PX = 1;
const SCROLLABLE_OVERFLOW_VALUES = new Set(["auto", "scroll", "overlay"]);

/**
 * Observes Flow reveal targets inside a PagePlayer against the actual scroll
 * container (nested overflow container, iframe viewport, or document viewport).
 *
 * Guarantees:
 * - Content remains visible by default before observer startup.
 * - Single-fire reveal: once revealed, scrolling away or back never re-hides
 *   content or resets nested interactive/assessment state.
 * - Reduced motion, missing IntersectionObserver, keyboard focus, or deep-link
 *   hashes reveal content immediately.
 * - Clean teardown for StrictMode double-effects and remounts with zero stale
 *   observers or listeners.
 */
export function usePageFlowReveal(playerElement: HTMLElement | null): void {
  useEffect(() => {
    if (!playerElement) return;
    return attachPageFlowReveal(playerElement);
  }, [playerElement]);
}

export function attachPageFlowReveal(playerElement: HTMLElement): () => void {
  const ownerDocument = playerElement.ownerDocument;
  const ownerWindow = ownerDocument.defaultView;
  if (!ownerWindow) return () => {};

  let disposed = false;
  let activeScrollRoot: HTMLElement | null = null;
  let hasResolvedObserver = false;
  let intersectionObserver: IntersectionObserver | null = null;
  let resizeObserver: ResizeObserver | null = null;
  const observedTargets = new Set<HTMLElement>();
  const revealedTargets = new WeakSet<HTMLElement>();

  const reducedMotionQuery =
    typeof ownerWindow.matchMedia === "function"
      ? ownerWindow.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  const isReducedMotion = (): boolean => Boolean(reducedMotionQuery?.matches);

  const getObserverConstructor = (): typeof IntersectionObserver | null => {
    const candidate = ownerWindow.IntersectionObserver;
    return typeof candidate === "function" ? candidate : null;
  };

  const revealTarget = (target: HTMLElement): void => {
    if (disposed) return;
    revealedTargets.add(target);
    target.setAttribute(FLOW_REVEAL_STATE_ATTR, "revealed");
    if (observedTargets.has(target)) {
      observedTargets.delete(target);
      intersectionObserver?.unobserve(target);
    }
  };

  const revealAllTargets = (): void => {
    for (const target of queryRevealTargets(playerElement)) {
      assignStaggerIndices(target);
      revealTarget(target);
    }
  };

  const disconnectIntersectionObserver = (): void => {
    if (intersectionObserver) {
      intersectionObserver.disconnect();
      intersectionObserver = null;
    }
    observedTargets.clear();
    hasResolvedObserver = false;
  };

  const disconnectResizeObserver = (): void => {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  };

  const resolveRootBottom = (scrollRoot: HTMLElement | null): { top: number; bottom: number } => {
    if (scrollRoot) {
      const rect = scrollRoot.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    }
    return { top: 0, bottom: ownerWindow.innerHeight };
  };

  const ensureIntersectionObserver = (
    scrollRoot: HTMLElement | null,
  ): IntersectionObserver | null => {
    const ObserverCtor = getObserverConstructor();
    if (!ObserverCtor) return null;

    if (hasResolvedObserver && intersectionObserver && activeScrollRoot === scrollRoot) {
      return intersectionObserver;
    }

    disconnectIntersectionObserver();
    disconnectResizeObserver();

    activeScrollRoot = scrollRoot;
    hasResolvedObserver = true;
    intersectionObserver = new ObserverCtor(
      (entries) => {
        if (disposed) return;
        const fallbackBounds = resolveRootBottom(activeScrollRoot);
        for (const entry of entries) {
          const target = entry.target;
          if (!(target instanceof ownerWindow.HTMLElement)) continue;
          if (!playerElement.contains(target)) {
            observedTargets.delete(target);
            intersectionObserver?.unobserve(target);
            continue;
          }
          const rootBottom = entry.rootBounds?.bottom ?? fallbackBounds.bottom;
          if (
            entry.isIntersecting ||
            entry.intersectionRatio > 0 ||
            entry.boundingClientRect.top < rootBottom - REVEAL_EDGE_TOLERANCE_PX
          ) {
            revealTarget(target);
          }
        }
      },
      {
        root: scrollRoot,
        threshold: REVEAL_INTERSECTION_THRESHOLD,
      },
    );

    if (scrollRoot && typeof ownerWindow.ResizeObserver === "function") {
      resizeObserver = new ownerWindow.ResizeObserver(() => {
        if (!disposed) revealNewlyVisiblePendingTargets();
      });
      resizeObserver.observe(scrollRoot);
    }

    return intersectionObserver;
  };

  const revealForElement = (candidate: EventTarget | null): void => {
    if (disposed) return;
    const ElementCtor = ownerWindow.Element;
    if (!ElementCtor || !(candidate instanceof ElementCtor)) return;
    const target = candidate.closest<HTMLElement>(`[${FLOW_REVEAL_TARGET_ATTR}]`);
    if (target && playerElement.contains(target)) {
      revealTarget(target);
    }
  };

  const revealForHash = (rawHash: string): void => {
    if (disposed || !rawHash || rawHash === "#") return;
    const targetNode = resolveHashTargetElement(ownerDocument, playerElement, rawHash);
    if (!targetNode) return;

    for (const target of queryRevealTargets(playerElement)) {
      if (
        target === targetNode ||
        target.contains(targetNode) ||
        targetNode.contains(target) ||
        (target.compareDocumentPosition(targetNode) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      ) {
        revealTarget(target);
      }
    }
  };

  const revealNewlyVisiblePendingTargets = (): void => {
    if (disposed) return;
    const bounds = resolveRootBottom(activeScrollRoot);
    if (bounds.bottom - bounds.top <= 0) {
      revealAllTargets();
      return;
    }
    for (const target of [...observedTargets]) {
      if (!target.isConnected || !playerElement.contains(target)) {
        observedTargets.delete(target);
        intersectionObserver?.unobserve(target);
        continue;
      }
      const rect = target.getBoundingClientRect();
      if (rect.top < bounds.bottom - REVEAL_EDGE_TOLERANCE_PX) {
        revealTarget(target);
      }
    }
  };

  const syncTargets = (): void => {
    if (disposed) return;
    const targets = queryRevealTargets(playerElement);
    const activeTargetSet = new Set(targets);

    // Clean up targets that were removed or switched back to appearance="none".
    for (const observed of [...observedTargets]) {
      if (!activeTargetSet.has(observed)) {
        observedTargets.delete(observed);
        intersectionObserver?.unobserve(observed);
        if (observed.getAttribute(FLOW_REVEAL_STATE_ATTR) === "pending") {
          observed.removeAttribute(FLOW_REVEAL_STATE_ATTR);
        }
      }
    }

    if (targets.length === 0) {
      disconnectIntersectionObserver();
      disconnectResizeObserver();
      return;
    }

    for (const target of targets) {
      assignStaggerIndices(target);
    }

    if (isReducedMotion() || !getObserverConstructor()) {
      disconnectIntersectionObserver();
      disconnectResizeObserver();
      revealAllTargets();
      return;
    }

    const scrollRoot = resolveScrollContainer(playerElement, ownerWindow);
    const observer = ensureIntersectionObserver(scrollRoot);
    if (!observer) {
      revealAllTargets();
      return;
    }

    const bounds = resolveRootBottom(scrollRoot);
    if (bounds.bottom - bounds.top <= 0) {
      revealAllTargets();
      return;
    }

    revealForElement(ownerDocument.activeElement);
    if (ownerWindow.location?.hash) {
      revealForHash(ownerWindow.location.hash);
    }

    for (const target of targets) {
      if (revealedTargets.has(target)) {
        target.setAttribute(FLOW_REVEAL_STATE_ATTR, "revealed");
        continue;
      }

      const rect = target.getBoundingClientRect();
      if (rect.top < bounds.bottom - REVEAL_EDGE_TOLERANCE_PX) {
        revealTarget(target);
      } else {
        target.setAttribute(FLOW_REVEAL_STATE_ATTR, "pending");
        if (!observedTargets.has(target)) {
          observedTargets.add(target);
          observer.observe(target);
        }
      }
    }
  };

  const handleFocusIn = (event: FocusEvent): void => {
    revealForElement(event.target);
  };

  const handleAnchorClick = (event: MouseEvent): void => {
    const ElementCtor = ownerWindow.Element;
    if (!ElementCtor || !(event.target instanceof ElementCtor)) return;
    const anchor = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href) {
      revealForHash(href);
    }
  };

  const handleHashChange = (): void => {
    if (ownerWindow.location?.hash) {
      revealForHash(ownerWindow.location.hash);
    }
  };

  const handleResize = (): void => {
    syncTargets();
  };

  const handleReducedMotionChange = (event?: MediaQueryListEvent): void => {
    if (event?.matches ?? isReducedMotion()) {
      disconnectIntersectionObserver();
      disconnectResizeObserver();
      revealAllTargets();
    }
  };

  playerElement.addEventListener("focusin", handleFocusIn);
  playerElement.addEventListener("click", handleAnchorClick);
  ownerWindow.addEventListener("hashchange", handleHashChange);
  ownerWindow.addEventListener("resize", handleResize);

  if (reducedMotionQuery) {
    if (typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
    } else if (typeof reducedMotionQuery.addListener === "function") {
      reducedMotionQuery.addListener(handleReducedMotionChange);
    }
  }

  const MutationObserverCtor = ownerWindow.MutationObserver ?? MutationObserver;
  const mutationObserver =
    typeof MutationObserverCtor === "function"
      ? new MutationObserverCtor(() => {
          syncTargets();
        })
      : null;

  mutationObserver?.observe(playerElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [FLOW_REVEAL_TARGET_ATTR, FLOW_APPEARANCE_ATTR],
  });

  syncTargets();

  return () => {
    disposed = true;
    mutationObserver?.disconnect();
    disconnectResizeObserver();

    // Reset pending elements so remounts or detached snapshots never remain hidden.
    for (const target of [...observedTargets]) {
      if (target.getAttribute(FLOW_REVEAL_STATE_ATTR) === "pending") {
        target.removeAttribute(FLOW_REVEAL_STATE_ATTR);
      }
    }
    disconnectIntersectionObserver();

    playerElement.removeEventListener("focusin", handleFocusIn);
    playerElement.removeEventListener("click", handleAnchorClick);
    ownerWindow.removeEventListener("hashchange", handleHashChange);
    ownerWindow.removeEventListener("resize", handleResize);

    if (reducedMotionQuery) {
      if (typeof reducedMotionQuery.removeEventListener === "function") {
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
      } else if (typeof reducedMotionQuery.removeListener === "function") {
        reducedMotionQuery.removeListener(handleReducedMotionChange);
      }
    }
  };
}

export function resolveScrollContainer(
  element: HTMLElement,
  ownerWindow: Window,
): HTMLElement | null {
  const ownerDocument = element.ownerDocument;
  let current = element.parentElement;

  while (current && current !== ownerDocument.body && current !== ownerDocument.documentElement) {
    const overflowY = ownerWindow.getComputedStyle(current).overflowY;
    if (SCROLLABLE_OVERFLOW_VALUES.has(overflowY)) {
      if (
        overflowY === "scroll" ||
        current.scrollHeight > current.clientHeight + REVEAL_EDGE_TOLERANCE_PX ||
        (current.clientHeight > 0 &&
          current.clientHeight < ownerWindow.innerHeight - REVEAL_EDGE_TOLERANCE_PX)
      ) {
        return current;
      }
    }
    current = current.parentElement;
  }

  return null;
}

function queryRevealTargets(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${FLOW_REVEAL_TARGET_ATTR}]`)).filter(
    (element) =>
      isFlowRevealAppearance(readFlowAppearance(element.getAttribute(FLOW_APPEARANCE_ATTR))),
  );
}

function assignStaggerIndices(target: HTMLElement): void {
  const items = target.querySelectorAll<HTMLElement>(`[${FLOW_REVEAL_ITEM_ATTR}]`);
  items.forEach((item, index) => {
    item.style.setProperty(
      "--sc-flow-reveal-index",
      String(Math.min(index, FLOW_REVEAL_MAX_STAGGER_INDEX)),
    );
  });
}

function resolveHashTargetElement(
  ownerDocument: Document,
  playerElement: HTMLElement,
  rawHash: string,
): Element | null {
  const fragment = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (!fragment) return null;

  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    decoded = fragment;
  }

  const byId = ownerDocument.getElementById(decoded);
  if (byId && playerElement.contains(byId)) return byId;

  const byDataId = Array.from(playerElement.querySelectorAll("[data-id]")).find(
    (candidate) => candidate.getAttribute("data-id") === decoded,
  );
  if (byDataId) return byDataId;

  const byName = Array.from(playerElement.querySelectorAll("[name]")).find(
    (candidate) => candidate.getAttribute("name") === decoded,
  );
  return byName ?? null;
}
