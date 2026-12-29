import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import {
  FLOW_REVEAL_ITEM_ATTR,
  FLOW_REVEAL_MAX_STAGGER_INDEX,
  isFlowRevealAppearance,
  type FlowAppearance,
  type FlowRevealPreviewState,
} from "../shared/model/flow-appearance";

const PREVIEW_BASE_DURATION_MS = 420;
const PREVIEW_STAGGER_STEP_MS = 75;
const REDUCED_MOTION_PREVIEW_NOTICE =
  "Reduced motion is enabled — reveal animation is skipped and content stays immediately visible.";

// An editor can be mounted alongside another copy of the same document.
// Route the preview only within its own editor, even when the layout IDs match.
export function triggerFlowAppearancePreview(root: HTMLElement, layoutId: string): void {
  root.dispatchEvent(new CustomEvent("scaffold:preview-appearance", { detail: layoutId }));
}

export interface UseFlowAppearancePreviewInput {
  editorRoot: HTMLElement;
  appearance: FlowAppearance;
  containerRef: RefObject<HTMLElement | null>;
  layoutId: string | null;
}

export interface UseFlowAppearancePreviewResult {
  isPreviewing: boolean;
  prefersReducedMotion: boolean;
  previewState: FlowRevealPreviewState | null;
  reducedMotionNotice: string | null;
  triggerPreview: () => void;
}

export function useFlowAppearancePreview({
  editorRoot,
  appearance,
  containerRef,
  layoutId,
}: UseFlowAppearancePreviewInput): UseFlowAppearancePreviewResult {
  const [previewState, setPreviewState] = useState<FlowRevealPreviewState | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    isReducedMotionPreferred(editorRoot.ownerDocument.defaultView),
  );
  const [reducedMotionNotice, setReducedMotionNotice] = useState<string | null>(null);
  const canPreview = isFlowRevealAppearance(appearance);
  const [couldPreview, setCouldPreview] = useState(canPreview);
  if (couldPreview !== canPreview) {
    setCouldPreview(canPreview);
    if (!canPreview) {
      setPreviewState(null);
      setReducedMotionNotice(null);
    }
  }
  const frameIdsRef = useRef<number[]>([]);
  const timeoutIdRef = useRef<number | null>(null);
  const activeWindowRef = useRef<Window | null>(null);

  const clearScheduled = useCallback(() => {
    const ownerWindow = activeWindowRef.current;
    for (const id of frameIdsRef.current.splice(0)) {
      if (ownerWindow && typeof ownerWindow.cancelAnimationFrame === "function") {
        ownerWindow.cancelAnimationFrame(id);
      } else {
        cancelAnimationFrame(id);
      }
    }
    if (timeoutIdRef.current !== null) {
      if (ownerWindow) {
        ownerWindow.clearTimeout(timeoutIdRef.current);
      } else {
        clearTimeout(timeoutIdRef.current);
      }
      timeoutIdRef.current = null;
    }
  }, []);

  const triggerPreview = useCallback(() => {
    clearScheduled();
    if (!isFlowRevealAppearance(appearance)) {
      setPreviewState(null);
      setReducedMotionNotice(null);
      return;
    }

    const container = containerRef.current;
    const ownerWindow =
      container?.ownerDocument.defaultView ?? editorRoot.ownerDocument.defaultView ?? null;
    activeWindowRef.current = ownerWindow;

    if (isReducedMotionPreferred(ownerWindow)) {
      setPrefersReducedMotion(true);
      setPreviewState(null);
      setReducedMotionNotice(REDUCED_MOTION_PREVIEW_NOTICE);
      return;
    }

    setPrefersReducedMotion(false);
    setReducedMotionNotice(null);

    const itemCount = assignStaggerIndices(container);
    const totalDurationMs =
      appearance === "stagger"
        ? PREVIEW_BASE_DURATION_MS +
          Math.min(Math.max(itemCount - 1, 0), FLOW_REVEAL_MAX_STAGGER_INDEX) *
            PREVIEW_STAGGER_STEP_MS
        : PREVIEW_BASE_DURATION_MS;

    setPreviewState("arming");

    const scheduleFrame = (callback: FrameRequestCallback): number => {
      if (ownerWindow && typeof ownerWindow.requestAnimationFrame === "function") {
        return ownerWindow.requestAnimationFrame(callback);
      }
      return requestAnimationFrame(callback);
    };

    const scheduleTimeout = (callback: () => void, delayMs: number): number => {
      if (ownerWindow) {
        return ownerWindow.setTimeout(callback, delayMs);
      }
      return window.setTimeout(callback, delayMs);
    };

    const firstFrame = scheduleFrame(() => {
      const secondFrame = scheduleFrame(() => {
        setPreviewState("playing");
        timeoutIdRef.current = scheduleTimeout(() => {
          timeoutIdRef.current = null;
          setPreviewState(null);
        }, totalDurationMs);
      });
      frameIdsRef.current.push(secondFrame);
    });
    frameIdsRef.current.push(firstFrame);
  }, [appearance, clearScheduled, containerRef, editorRoot]);

  useEffect(() => {
    const ownerWindow =
      containerRef.current?.ownerDocument.defaultView ?? editorRoot.ownerDocument.defaultView;
    if (!ownerWindow || typeof ownerWindow.matchMedia !== "function") return;
    const query = ownerWindow.matchMedia("(prefers-reduced-motion: reduce)");
    const syncReducedMotion = () => {
      const reduced = query.matches;
      setPrefersReducedMotion(reduced);
      if (!reduced) {
        setReducedMotionNotice(null);
      }
    };
    syncReducedMotion();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", syncReducedMotion);
      return () => query.removeEventListener("change", syncReducedMotion);
    }
    if (typeof query.addListener === "function") {
      query.addListener(syncReducedMotion);
      return () => query.removeListener(syncReducedMotion);
    }
    return undefined;
  }, [containerRef, editorRoot]);

  useEffect(() => {
    if (!canPreview) clearScheduled();
  }, [canPreview, clearScheduled]);

  useEffect(() => {
    if (!layoutId) return;
    const onPreview = (event: Event) => {
      if ("detail" in event && event.detail === layoutId) triggerPreview();
    };
    editorRoot.addEventListener("scaffold:preview-appearance", onPreview);
    return () => editorRoot.removeEventListener("scaffold:preview-appearance", onPreview);
  }, [editorRoot, layoutId, triggerPreview]);

  useEffect(() => {
    return () => {
      clearScheduled();
    };
  }, [clearScheduled]);

  return {
    isPreviewing: previewState !== null,
    prefersReducedMotion,
    previewState,
    reducedMotionNotice,
    triggerPreview,
  };
}

function assignStaggerIndices(container: HTMLElement | null): number {
  if (!container) return 0;
  const items = container.querySelectorAll<HTMLElement>(`[${FLOW_REVEAL_ITEM_ATTR}]`);
  items.forEach((item, index) => {
    item.style.setProperty(
      "--sc-flow-reveal-index",
      String(Math.min(index, FLOW_REVEAL_MAX_STAGGER_INDEX)),
    );
  });
  return items.length;
}

function isReducedMotionPreferred(ownerWindow: Window | null): boolean {
  if (!ownerWindow || typeof ownerWindow.matchMedia !== "function") return false;
  return ownerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
