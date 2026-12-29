import { useEffect, type RefObject } from "react";

export const BOUNDED_SCROLL_VIEWPORT_SELECTOR = "[data-bounded-scroll]";
export const BOUNDED_SCROLL_OVERFLOW_ATTR = "data-bounded-scroll-overflow";
export const BOUNDED_SCROLL_END_ATTR = "data-bounded-scroll-end";
const BOUNDED_SCROLL_TOLERANCE_PX = 2;

interface BoundedScrollMetrics {
  availableHeight?: number | undefined;
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
}

export function resolveBoundedScrollAffordanceState({
  availableHeight,
  clientHeight,
  scrollHeight,
  scrollTop,
}: BoundedScrollMetrics): { atEnd: boolean; overflowing: boolean } {
  const measuredAvailableHeight = availableHeight ?? clientHeight;
  const overflowing = scrollHeight - measuredAvailableHeight > BOUNDED_SCROLL_TOLERANCE_PX;
  const atEnd =
    !overflowing || scrollTop + clientHeight >= scrollHeight - BOUNDED_SCROLL_TOLERANCE_PX;

  return { atEnd, overflowing };
}

export function syncBoundedScrollAffordance(viewport: HTMLElement): {
  atEnd: boolean;
  overflowing: boolean;
} {
  const ownerWindow = viewport.ownerDocument.defaultView;
  const overflowY = ownerWindow ? ownerWindow.getComputedStyle(viewport).overflowY : "";
  const scrollingSuppressed = overflowY === "hidden" || overflowY === "clip";
  const frame = viewport.closest<HTMLElement>("[data-bounded-scroll-frame]");
  const state = scrollingSuppressed
    ? { atEnd: true, overflowing: false }
    : resolveBoundedScrollAffordanceState({
        availableHeight: frame?.clientHeight,
        clientHeight: viewport.clientHeight,
        scrollHeight: viewport.scrollHeight,
        scrollTop: viewport.scrollTop,
      });

  viewport.toggleAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR, state.overflowing);
  viewport.toggleAttribute(BOUNDED_SCROLL_END_ATTR, state.atEnd);
  return state;
}

export function useBoundedScrollAffordance(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => mountBoundedScrollAffordance(rootRef.current), [rootRef]);
}

/** Mount the shared bounded-scroll behaviour in non-React editor node views. */
export function mountBoundedScrollAffordance(root: HTMLElement | null) {
  if (!root) return undefined;
  const boundedRoot: HTMLElement = root;

  const cleanupByViewport = new Map<HTMLElement, () => void>();
  let resizeObserver: ResizeObserver | null = null;

  const getResizeObserver = () => {
    if (resizeObserver || typeof ResizeObserver === "undefined") return resizeObserver;
    resizeObserver = new ResizeObserver(() => {
      refreshViewports();
    });
    resizeObserver.observe(boundedRoot);
    return resizeObserver;
  };

  const updateViewport = (viewport: HTMLElement) => {
    syncBoundedScrollAffordance(viewport);
  };

  const registerViewport = (viewport: HTMLElement) => {
    if (cleanupByViewport.has(viewport)) {
      updateViewport(viewport);
      return;
    }

    const handleScroll = () => updateViewport(viewport);
    const frame = viewport.closest<HTMLElement>("[data-bounded-scroll-frame]");
    const observedFrame = frame && frame !== boundedRoot && frame !== viewport ? frame : null;
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    getResizeObserver()?.observe(viewport);
    if (observedFrame) getResizeObserver()?.observe(observedFrame);
    cleanupByViewport.set(viewport, () => {
      viewport.removeEventListener("scroll", handleScroll);
      resizeObserver?.unobserve(viewport);
      if (observedFrame) resizeObserver?.unobserve(observedFrame);
    });
    updateViewport(viewport);
  };

  const updateRegisteredViewports = () => {
    for (const viewport of cleanupByViewport.keys()) updateViewport(viewport);
  };

  function refreshViewports() {
    const viewports = new Set(
      Array.from(boundedRoot.querySelectorAll<HTMLElement>(BOUNDED_SCROLL_VIEWPORT_SELECTOR)),
    );

    if (boundedRoot.matches(BOUNDED_SCROLL_VIEWPORT_SELECTOR)) viewports.add(boundedRoot);

    for (const [viewport, cleanup] of cleanupByViewport) {
      if (!viewports.has(viewport)) {
        cleanup();
        cleanupByViewport.delete(viewport);
      }
    }

    for (const viewport of viewports) registerViewport(viewport);
  }

  const handleDescendantMediaLoad = () => {
    refreshViewports();
  };
  boundedRoot.addEventListener("load", handleDescendantMediaLoad, {
    capture: true,
    passive: true,
  });

  const mutationObserver =
    typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver((records) => {
          let needsViewportDiscovery = false;
          let needsRemeasure = false;

          for (const record of records) {
            if (record.type === "childList") {
              needsViewportDiscovery = true;
              needsRemeasure = true;
              break;
            }
            if (record.type === "characterData") {
              needsRemeasure = true;
              continue;
            }
            if (record.type === "attributes") {
              if (record.attributeName === "style") {
                if (
                  record.target instanceof HTMLElement &&
                  hasLayoutAffectingStyleChange(
                    record.oldValue,
                    record.target.getAttribute("style"),
                  )
                ) {
                  needsRemeasure = true;
                }
              } else {
                needsRemeasure = true;
              }
            }
          }

          if (needsViewportDiscovery) {
            refreshViewports();
          } else if (needsRemeasure) {
            updateRegisteredViewports();
          }
        });

  mutationObserver?.observe(boundedRoot, {
    attributeFilter: ["style", "hidden", "data-layer-state", "data-state", "class"],
    attributeOldValue: true,
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  refreshViewports();

  return () => {
    boundedRoot.removeEventListener("load", handleDescendantMediaLoad, { capture: true });
    mutationObserver?.disconnect();
    resizeObserver?.disconnect();
    for (const cleanup of cleanupByViewport.values()) cleanup();
    cleanupByViewport.clear();
  };
}

const PAINT_ONLY_STYLE_PROPERTIES = new Set([
  "opacity",
  "transform",
  "transform-origin",
  "translate",
  "scale",
  "rotate",
  "clip-path",
  "clip",
  "outline",
  "outline-color",
  "outline-style",
  "outline-width",
  "outline-offset",
  "pointer-events",
  "filter",
  "backdrop-filter",
  "box-shadow",
  "text-shadow",
  "color",
  "background-color",
  "border-color",
  "fill",
  "stroke",
  "will-change",
]);

function hasLayoutAffectingStyleChange(
  previousStyle: string | null,
  currentStyle: string | null,
): boolean {
  if (previousStyle === currentStyle) return false;
  return (
    normalizeLayoutAffectingInlineStyle(previousStyle) !==
    normalizeLayoutAffectingInlineStyle(currentStyle)
  );
}

function normalizeLayoutAffectingInlineStyle(styleText: string | null): string {
  if (!styleText) return "";
  const declarations: string[] = [];
  for (const rawDeclaration of splitCssDeclarations(styleText)) {
    const colonIndex = rawDeclaration.indexOf(":");
    if (colonIndex === -1) continue;
    const property = rawDeclaration.slice(0, colonIndex).trim().toLowerCase();
    if (!property || PAINT_ONLY_STYLE_PROPERTIES.has(property)) continue;
    const value = rawDeclaration
      .slice(colonIndex + 1)
      .trim()
      .replace(/\s+/g, " ");
    if (!value) continue;
    declarations.push(`${property}:${value}`);
  }
  declarations.sort();
  return declarations.join(";");
}

function splitCssDeclarations(styleText: string): readonly string[] {
  const declarations: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < styleText.length; index += 1) {
    const char = styleText[index];
    if (quote !== null) {
      if (char === "\\" && index + 1 < styleText.length) {
        index += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") {
      parenDepth += 1;
      continue;
    }
    if (char === ")" && parenDepth > 0) {
      parenDepth -= 1;
      continue;
    }
    if (char === ";" && parenDepth === 0) {
      declarations.push(styleText.slice(start, index));
      start = index + 1;
    }
  }

  if (start < styleText.length) {
    declarations.push(styleText.slice(start));
  }
  return declarations;
}

export function BoundedScrollHint({ editable = false }: { editable?: boolean }) {
  return (
    <div
      data-bounded-scroll-hint=""
      contentEditable={editable ? false : undefined}
      aria-hidden="true"
    >
      Scroll for more ↓
    </div>
  );
}
