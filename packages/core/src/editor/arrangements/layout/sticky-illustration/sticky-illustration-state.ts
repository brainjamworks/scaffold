import type { Editor } from "@tiptap/core";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

export const STICKY_ILLUSTRATION_WIDE_BREAKPOINT_REM = 36;
export const STICKY_ILLUSTRATION_ANCHOR_RATIO = 0.35;

export type StickyIllustrationMode = "active" | "linear";

export interface StickyIllustrationInstanceState {
  readonly mode: StickyIllustrationMode;
  readonly activeSectionId: string | null;
}

export interface StickyIllustrationObservation {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly isIntersecting: boolean;
  readonly intersectionRatio: number;
  readonly elementHeight: number;
  readonly visibleHeight: number;
  readonly visibleTop: number;
  readonly visibleBottom: number;
  readonly visibleCenterY: number;
  readonly topY: number;
  readonly bottomY: number;
}

export interface SelectActiveStickyExplanationOptions {
  readonly rootHeight: number;
  readonly anchorRatio?: number;
  readonly fallbackSectionId?: string | null;
}

const DEFAULT_INSTANCE_STATE: StickyIllustrationInstanceState = Object.freeze({
  mode: "linear",
  activeSectionId: null,
});

interface StickyIllustrationStoreState {
  readonly byLayoutId: Readonly<Record<string, StickyIllustrationInstanceState>>;
  setInstanceState: (layoutId: string, next: StickyIllustrationInstanceState) => void;
  clearInstanceState: (layoutId: string) => void;
}

type StickyIllustrationStore = StoreApi<StickyIllustrationStoreState>;

const storesByEditor = new WeakMap<Editor, StickyIllustrationStore>();

function createStickyIllustrationStore(): StickyIllustrationStore {
  return createStore<StickyIllustrationStoreState>((set) => ({
    byLayoutId: {},
    setInstanceState: (layoutId, next) => {
      set((state) => {
        const previous = state.byLayoutId[layoutId];
        if (
          previous &&
          previous.mode === next.mode &&
          previous.activeSectionId === next.activeSectionId
        ) {
          return state;
        }
        return {
          byLayoutId: {
            ...state.byLayoutId,
            [layoutId]: Object.freeze({
              mode: next.mode,
              activeSectionId: next.activeSectionId,
            }),
          },
        };
      });
    },
    clearInstanceState: (layoutId) => {
      set((state) => {
        if (!Object.hasOwn(state.byLayoutId, layoutId)) return state;
        const { [layoutId]: _removed, ...rest } = state.byLayoutId;
        return { byLayoutId: rest };
      });
    },
  }));
}

function getStickyIllustrationStore(editor: Editor): StickyIllustrationStore {
  const existing = storesByEditor.get(editor);
  if (existing) return existing;
  const created = createStickyIllustrationStore();
  storesByEditor.set(editor, created);
  return created;
}

export function setStickyIllustrationInstanceState(
  editor: Editor,
  layoutId: string,
  next: StickyIllustrationInstanceState,
): void {
  getStickyIllustrationStore(editor).getState().setInstanceState(layoutId, next);
}

export function clearStickyIllustrationInstanceState(editor: Editor, layoutId: string): void {
  getStickyIllustrationStore(editor).getState().clearInstanceState(layoutId);
}

export function getStickyIllustrationInstanceState(
  editor: Editor,
  layoutId: string | null,
): StickyIllustrationInstanceState {
  if (!layoutId) return DEFAULT_INSTANCE_STATE;
  return (
    getStickyIllustrationStore(editor).getState().byLayoutId[layoutId] ?? DEFAULT_INSTANCE_STATE
  );
}

export function useStickyIllustrationInstanceState(
  editor: Editor,
  layoutId: string | null,
): StickyIllustrationInstanceState {
  return useStore(getStickyIllustrationStore(editor), (state) =>
    layoutId ? (state.byLayoutId[layoutId] ?? DEFAULT_INSTANCE_STATE) : DEFAULT_INSTANCE_STATE,
  );
}

export function buildStickyIllustrationObservation({
  sectionId,
  orderIndex,
  elementRect,
  rootTop,
  rootBottom,
}: {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly elementRect: Pick<DOMRectReadOnly, "top" | "bottom" | "height">;
  readonly rootTop: number;
  readonly rootBottom: number;
}): StickyIllustrationObservation {
  const rootHeight = Math.max(0, rootBottom - rootTop);
  const topY = elementRect.top - rootTop;
  const bottomY = elementRect.bottom - rootTop;
  const elementHeight = Math.max(0, elementRect.height);
  const visibleTop = Math.max(0, Math.min(rootHeight, topY));
  const visibleBottom = Math.max(0, Math.min(rootHeight, bottomY));
  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  const isIntersecting = visibleHeight > 0 && rootHeight > 0;
  const intersectionRatio =
    isIntersecting && elementHeight > 0 ? Math.min(1, visibleHeight / elementHeight) : 0;
  const visibleCenterY = isIntersecting ? (visibleTop + visibleBottom) / 2 : (topY + bottomY) / 2;

  return {
    sectionId,
    orderIndex,
    isIntersecting,
    intersectionRatio,
    elementHeight,
    visibleHeight,
    visibleTop,
    visibleBottom,
    visibleCenterY,
    topY,
    bottomY,
  };
}

/**
 * Pure, permutation-invariant selection of the active explanation section.
 *
 * Total deterministic ranking for visible explanation sections:
 * 1. Covers the reading anchor line (`rootHeight * anchorRatio`, default 35%).
 * 2. Higher effective visibility ratio (`visibleHeight / min(elementHeight, rootHeight)`),
 *    rounded to 3 decimal places.
 * 3. Smaller vertical distance from the visible band to the reading anchor (rounded to 1px).
 * 4. Smaller vertical distance from the visible center to the reading anchor (rounded to 1px).
 * 5. Lowest semantic `orderIndex` (earliest in document order).
 *
 * When no explanation is currently intersecting:
 * - If all explanations sit above the viewport (`bottomY <= 0`), keeps the last
 *   explanation in semantic order active.
 * - Otherwise keeps the first explanation in semantic order active.
 */
export function selectActiveStickyExplanation(
  observations: readonly StickyIllustrationObservation[],
  options: SelectActiveStickyExplanationOptions,
): string | null {
  if (observations.length === 0) {
    return options.fallbackSectionId ?? null;
  }

  const orderedByDocument = [...observations].sort((a, b) => a.orderIndex - b.orderIndex);
  const rootHeight = Math.max(1, options.rootHeight);
  const anchorY = rootHeight * (options.anchorRatio ?? STICKY_ILLUSTRATION_ANCHOR_RATIO);

  const visible = orderedByDocument.filter(
    (entry) => entry.isIntersecting && entry.visibleHeight > 0,
  );

  if (visible.length === 0) {
    const allAbove = orderedByDocument.every((entry) => entry.bottomY <= 0);
    if (allAbove) {
      return orderedByDocument[orderedByDocument.length - 1]?.sectionId ?? null;
    }
    return orderedByDocument[0]?.sectionId ?? options.fallbackSectionId ?? null;
  }

  const ranked = [...visible].sort((left, right) => {
    const leftCoversAnchor = left.visibleTop <= anchorY && left.visibleBottom >= anchorY;
    const rightCoversAnchor = right.visibleTop <= anchorY && right.visibleBottom >= anchorY;
    if (leftCoversAnchor !== rightCoversAnchor) {
      return leftCoversAnchor ? -1 : 1;
    }

    const leftRatio = effectiveVisibilityScore(left, rootHeight);
    const rightRatio = effectiveVisibilityScore(right, rootHeight);
    if (leftRatio !== rightRatio) {
      return rightRatio - leftRatio;
    }

    const leftAnchorDistance = Math.round(
      distanceToInterval(anchorY, left.visibleTop, left.visibleBottom),
    );
    const rightAnchorDistance = Math.round(
      distanceToInterval(anchorY, right.visibleTop, right.visibleBottom),
    );
    if (leftAnchorDistance !== rightAnchorDistance) {
      return leftAnchorDistance - rightAnchorDistance;
    }

    const leftCenterDistance = Math.round(Math.abs(left.visibleCenterY - anchorY));
    const rightCenterDistance = Math.round(Math.abs(right.visibleCenterY - anchorY));
    if (leftCenterDistance !== rightCenterDistance) {
      return leftCenterDistance - rightCenterDistance;
    }

    return left.orderIndex - right.orderIndex;
  });

  return ranked[0]?.sectionId ?? options.fallbackSectionId ?? null;
}

function effectiveVisibilityScore(
  observation: StickyIllustrationObservation,
  rootHeight: number,
): number {
  const referenceHeight = Math.max(1, Math.min(observation.elementHeight, rootHeight));
  const effectiveRatio = Math.min(1, observation.visibleHeight / referenceHeight);
  return Math.round(effectiveRatio * 1000);
}

function distanceToInterval(value: number, start: number, end: number): number {
  if (value < start) return start - value;
  if (value > end) return value - end;
  return 0;
}
