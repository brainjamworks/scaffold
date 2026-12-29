import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import type { EmbeddedDataId, PortableSceneStageV1 } from "@scaffold/contracts";

import {
  createScaledCanvasCoordinateSpace,
  type DOMInteractionCoordinateSpace,
} from "@/editor/interactions/drag/dom/dom-coordinate-space";
import {
  createClientPoint,
  type ClientPoint,
  type LocalPoint,
} from "@/editor/interactions/drag/model/coordinate-space";

import {
  clampMovedStageBounds,
  clampResizedStageBounds,
  type CreativeSceneStageBounds,
} from "./creative-scene-authoring-commands";

const POINTER_ACTIVATION_DISTANCE_PX = 3;
export const CREATIVE_SCENE_MIN_RESIZE_TARGET_CSS_PX = 26;
const PIN_HOTSPOT_MIN_LAYOUT_PX = 28;

export interface StageHandleMetrics {
  readonly layoutWidth: number;
  readonly layoutHeight: number;
  readonly transformScaleX: number;
  readonly transformScaleY: number;
}

export interface AdaptiveResizeHandleLayout {
  readonly left?: string | undefined;
  readonly right?: string | undefined;
  readonly top?: string | undefined;
  readonly bottom?: string | undefined;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly placement: "inset" | "outset";
  readonly knobSizePx: number;
}

interface LocalRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function roundPx(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function rectOverlapArea(a: LocalRect, b: LocalRect): number {
  const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return overlapX * overlapY;
}

function pointInsideRect(px: number, py: number, rect: LocalRect): boolean {
  return (
    px >= rect.left - 0.5 &&
    px <= rect.right + 0.5 &&
    py >= rect.top - 0.5 &&
    py <= rect.bottom + 0.5
  );
}

/**
 * Computes an adaptive CSS layout position and size for a stage object's corner
 * resize handle (in the object wrapper's local CSS layout coordinate space).
 *
 * Guarantees:
 * - Effective visual target is >= 24 CSS px even under scaled slides (e.g. 0.5x).
 * - Medium/large objects (including overlapping cards) use a tight inset corner handle
 *   with zero protrusion outside the object's box and clear center move area.
 * - Small objects (small images/labels, 100x60 rect/polygon at 0.5x or 320px, pins)
 *   adapt position outside/adjacent to the object so both move and resize remain
 *   reachable without overflowing above the object, clipping past stage edges, or
 *   hitting adjacent siblings.
 */
export function computeAdaptiveResizeHandleLayout(input: {
  readonly objectBounds: CreativeSceneStageBounds;
  readonly isPinHotspot: boolean;
  readonly stage: PortableSceneStageV1;
  readonly metrics: StageHandleMetrics;
  readonly siblingBounds: readonly CreativeSceneStageBounds[];
}): AdaptiveResizeHandleLayout {
  const { objectBounds, isPinHotspot, stage, metrics, siblingBounds } = input;
  const stageW = Math.max(1, metrics.layoutWidth);
  const stageH = Math.max(1, metrics.layoutHeight);
  const scaleX = Math.max(0.2, Math.min(4, metrics.transformScaleX));
  const scaleY = Math.max(0.2, Math.min(4, metrics.transformScaleY));

  const rawObjW = (objectBounds.width / stage.width) * stageW;
  const rawObjH = (objectBounds.height / stage.height) * stageH;
  const objW = isPinHotspot ? Math.max(rawObjW, PIN_HOTSPOT_MIN_LAYOUT_PX) : rawObjW;
  const objH = isPinHotspot ? Math.max(rawObjH, PIN_HOTSPOT_MIN_LAYOUT_PX) : rawObjH;
  const objX = isPinHotspot
    ? ((objectBounds.x + objectBounds.width / 2) / stage.width) * stageW - objW / 2
    : (objectBounds.x / stage.width) * stageW;
  const objY = isPinHotspot
    ? ((objectBounds.y + objectBounds.height / 2) / stage.height) * stageH - objH / 2
    : (objectBounds.y / stage.height) * stageH;

  const handleW = Math.min(stageW, Math.ceil(CREATIVE_SCENE_MIN_RESIZE_TARGET_CSS_PX / scaleX));
  const handleH = Math.min(stageH, Math.ceil(CREATIVE_SCENE_MIN_RESIZE_TARGET_CSS_PX / scaleY));
  const knobSizePx = Math.round(Math.min(22, Math.max(14, 14 / Math.min(scaleX, scaleY))));

  // Prefer purely inset bottom-right when it fits inside the object on both axes
  // AND leaves the object center + >= 24px visual move zone completely clear.
  const insetFitsInside = objW >= handleW && objH >= handleH;
  const insetLeavesMoveRoom = objW >= handleW * 2 + 4 || objH >= handleH * 2 + 4;
  if (insetFitsInside && insetLeavesMoveRoom) {
    return {
      right: "0px",
      bottom: "0px",
      widthPx: handleW,
      heightPx: handleH,
      placement: "inset",
      knobSizePx,
    };
  }

  const stageMinX = -objX;
  const stageMinY = -objY;
  const stageMaxX = stageW - objX;
  const stageMaxY = stageH - objY;
  const objRect: LocalRect = { left: 0, top: 0, right: objW, bottom: objH };

  const siblings: LocalRect[] = [];
  for (const sib of siblingBounds) {
    const sLeft = (sib.x / stage.width) * stageW - objX;
    const sTop = (sib.y / stage.height) * stageH - objY;
    const sRight = sLeft + (sib.width / stage.width) * stageW;
    const sBottom = sTop + (sib.height / stage.height) * stageH;
    // Exclude backdrop/enclosing objects (such as a full-stage background image).
    const enclosesObject =
      sLeft <= objRect.left + 1 &&
      sTop <= objRect.top + 1 &&
      sRight >= objRect.right - 1 &&
      sBottom >= objRect.bottom - 1;
    if (!enclosesObject) {
      siblings.push({ left: sLeft, top: sTop, right: sRight, bottom: sBottom });
    }
  }

  const clampedRightAlignX = Math.max(stageMinX, Math.min(objW - handleW, stageMaxX - handleW));
  const clampedLeftAlignX = Math.max(stageMinX, Math.min(0, stageMaxX - handleW));
  const clampedBottomAlignY = Math.max(stageMinY, Math.min(objH - handleH, stageMaxY - handleH));
  const clampedTopAlignY = Math.max(stageMinY, Math.min(0, stageMaxY - handleH));
  const cornerOutsetX = Math.max(objW / 2 + 4, objW - handleW);

  const candidates: Array<{ readonly left: number; readonly top: number; readonly order: number }> =
    [
      // Minimal corner right-outset when object height accommodates handleH
      ...(objH >= handleH ? [{ left: cornerOutsetX, top: objH - handleH, order: 0 }] : []),
      // Flush outside right, top-aligned (hy >= 0, zero overflow above)
      { left: objW, top: Math.max(0, objH - handleH), order: 1 },
      // Flush outside below, right-aligned (zero overflow above, avoids right siblings & right edge)
      { left: clampedRightAlignX, top: objH, order: 2 },
      // Flush outside below, left-aligned
      { left: clampedLeftAlignX, top: objH, order: 3 },
      // Diagonal bottom-right outside
      { left: objW, top: objH, order: 4 },
      // Flush outside right, bottom-aligned (bottom stage edge when objH < handleH)
      { left: objW, top: clampedBottomAlignY, order: 5 },
      // Flush outside left, top-aligned
      { left: -handleW, top: Math.max(0, objH - handleH), order: 6 },
      // Flush outside left, bottom-aligned (bottom-right stage corner when objH < handleH)
      { left: -handleW, top: clampedBottomAlignY, order: 7 },
      // Flush outside above, right-aligned (fallback when right, below, and left are blocked)
      { left: clampedRightAlignX, top: -handleH, order: 8 },
      // Flush outside above, left-aligned
      { left: clampedLeftAlignX, top: -handleH, order: 9 },
      // Flush outside left, clamped top-aligned
      { left: -handleW, top: clampedTopAlignY, order: 10 },
    ];

  const handleArea = Math.max(1, handleW * handleH);
  const objArea = Math.max(1, objW * objH);

  let best: { readonly left: number; readonly top: number; readonly score: number } | null = null;
  for (const candidate of candidates) {
    if (
      candidate.left < stageMinX - 0.5 ||
      candidate.left + handleW > stageMaxX + 0.5 ||
      candidate.top < stageMinY - 0.5 ||
      candidate.top + handleH > stageMaxY + 0.5
    ) {
      continue;
    }
    const left = Math.max(stageMinX, Math.min(candidate.left, stageMaxX - handleW));
    const top = Math.max(stageMinY, Math.min(candidate.top, stageMaxY - handleH));
    const handleRect: LocalRect = {
      left,
      top,
      right: left + handleW,
      bottom: top + handleH,
    };

    // Never cover the object's center move target
    if (pointInsideRect(objW / 2, objH / 2, handleRect)) {
      continue;
    }

    let score = candidate.order * 5;

    for (const sib of siblings) {
      const overlap = rectOverlapArea(handleRect, sib);
      if (overlap > 0) {
        const sibArea = Math.max(1, (sib.right - sib.left) * (sib.bottom - sib.top));
        score += (overlap / Math.min(handleArea, sibArea)) * 2000;
        const sibCenterX = (sib.left + sib.right) / 2;
        const sibCenterY = (sib.top + sib.bottom) / 2;
        if (pointInsideRect(sibCenterX, sibCenterY, handleRect)) {
          score += 10000;
        }
      }
    }

    if (top < -0.5) {
      score += 500 + Math.abs(top) * 10;
    }

    const selfOverlap = rectOverlapArea(handleRect, objRect);
    if (selfOverlap > 0) {
      score += (selfOverlap / objArea) * 200;
    }

    if (best === null || score < best.score) {
      best = { left, top, score };
    }
  }

  const chosenLeft = best
    ? best.left
    : Math.max(stageMinX, Math.min(objW - handleW, stageMaxX - handleW));
  const chosenTop = best
    ? best.top
    : Math.max(stageMinY, Math.min(objH - handleH, stageMaxY - handleH));

  // Anchor to the wrapper's edges whenever flush so live container/viewport resizes
  // never drift the handle over the object center before ResizeObserver settles.
  const horizAnchor: { readonly left?: string; readonly right?: string } =
    Math.abs(chosenLeft - objW) < 0.5
      ? { left: "100%" }
      : Math.abs(chosenLeft + handleW) < 0.5
        ? { right: "100%" }
        : Math.abs(chosenLeft - (objW - handleW)) < 0.5
          ? { right: "0px" }
          : { left: `${roundPx(chosenLeft)}px` };

  const vertAnchor: { readonly top?: string; readonly bottom?: string } =
    Math.abs(chosenTop - objH) < 0.5
      ? { top: "100%" }
      : Math.abs(chosenTop + handleH) < 0.5
        ? { bottom: "100%" }
        : Math.abs(chosenTop - (objH - handleH)) < 0.5
          ? { bottom: "0px" }
          : { top: `${roundPx(chosenTop)}px` };

  return {
    ...horizAnchor,
    ...vertAnchor,
    widthPx: handleW,
    heightPx: handleH,
    placement: "outset",
    knobSizePx,
  };
}

export type CreativeSceneDragMode = "move" | "resize";

export interface CreativeSceneGeometryDraft {
  readonly mode: CreativeSceneDragMode;
  readonly objectId: EmbeddedDataId;
  readonly origin: "pointer" | "keyboard";
  readonly initialBounds: CreativeSceneStageBounds;
  readonly bounds: CreativeSceneStageBounds;
}

interface ActivePointerSession {
  activated: boolean;
  readonly capture: Readonly<{ status: "captured" }> | Readonly<{ status: "unavailable" }>;
  readonly coordinateSpace: DOMInteractionCoordinateSpace;
  currentBounds: CreativeSceneStageBounds;
  readonly handle: HTMLElement;
  readonly initialBounds: CreativeSceneStageBounds;
  readonly mode: CreativeSceneDragMode;
  readonly objectId: EmbeddedDataId;
  readonly ownerDocument: Document;
  readonly ownerWindow: Window;
  readonly pointerId: number;
  readonly stage: PortableSceneStageV1;
  readonly startClientPoint: ClientPoint;
  readonly startLocalPoint: LocalPoint;
  stopListeners: (() => void) | null;
  unsubscribeSpace: (() => void) | null;
}

function boundsDiffer(a: CreativeSceneStageBounds, b: CreativeSceneStageBounds): boolean {
  return a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height;
}

function latestClientPoint(event: PointerEvent): ClientPoint | null {
  const coalesced = event.getCoalescedEvents?.() ?? [];
  const latest = coalesced.at(-1) ?? event;
  return createClientPoint(latest.clientX, latest.clientY);
}

function requestPointerCapture(
  handle: HTMLElement,
  pointerId: number,
): ActivePointerSession["capture"] {
  try {
    handle.setPointerCapture(pointerId);
    return { status: "captured" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") {
      return { status: "unavailable" };
    }
    throw error;
  }
}

function suppressNextClick(stage: HTMLElement, ownerWindow: Window): () => void {
  const ownerDocument = stage.ownerDocument;
  let timeoutId = 0;
  const stop = () => {
    ownerDocument.removeEventListener("click", suppress, true);
    ownerWindow.clearTimeout(timeoutId);
  };
  const suppress = (event: MouseEvent) => {
    if (event.target instanceof Node && stage.contains(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
    }
  };
  ownerDocument.addEventListener("click", suppress, true);
  timeoutId = ownerWindow.setTimeout(stop, 0);
  return stop;
}

export interface CreativeScenePointerDragController {
  readonly draft: CreativeSceneGeometryDraft | null;
  readonly getActiveDraft: () => CreativeSceneGeometryDraft | null;
  readonly startPointerDrag: (input: {
    readonly mode: CreativeSceneDragMode;
    readonly objectId: EmbeddedDataId;
    readonly initialBounds: CreativeSceneStageBounds;
    readonly event: ReactPointerEvent<HTMLElement>;
  }) => void;
  readonly startKeyboardDraft: (input: {
    readonly mode: CreativeSceneDragMode;
    readonly objectId: EmbeddedDataId;
    readonly initialBounds: CreativeSceneStageBounds;
  }) => void;
  readonly updateKeyboardDraft: (delta: { readonly x: number; readonly y: number }) => void;
  readonly commitKeyboardDraft: () => boolean;
  readonly cancelActiveDraft: (options?: {
    readonly restoreFocus?: boolean | undefined;
    readonly suppressClick?: boolean | undefined;
    readonly silent?: boolean | undefined;
  }) => void;
  readonly clearClickSuppression: () => void;
  readonly reconcileTargetExists: (exists: (objectId: EmbeddedDataId) => boolean) => void;
}

export function useCreativeSceneGeometryInteraction(input: {
  readonly stageRef: RefObject<HTMLDivElement | null>;
  readonly stage: PortableSceneStageV1;
  readonly onCommit: (
    mode: CreativeSceneDragMode,
    objectId: EmbeddedDataId,
    bounds: CreativeSceneStageBounds,
  ) => void;
  readonly onCancel?: ((mode: CreativeSceneDragMode, objectId: EmbeddedDataId) => void) | undefined;
}): CreativeScenePointerDragController {
  const { stageRef, stage, onCommit, onCancel } = input;
  const [draft, setDraft] = useState<CreativeSceneGeometryDraft | null>(null);
  const draftRef = useRef<CreativeSceneGeometryDraft | null>(null);

  const updateDraft = useCallback((next: CreativeSceneGeometryDraft | null) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const getActiveDraft = useCallback(() => draftRef.current, []);

  const stopClickSuppression = useRef<(() => void) | null>(null);
  const clearClickSuppression = useCallback(() => {
    stopClickSuppression.current?.();
    stopClickSuppression.current = null;
  }, []);
  const sessionRef = useRef<ActivePointerSession | null>(null);
  const stageSizeRef = useRef(stage);

  const callbacksRef = useRef({ onCommit, onCancel });
  useLayoutEffect(() => {
    stageSizeRef.current = stage;
    callbacksRef.current = { onCommit, onCancel };
  }, [stage, onCommit, onCancel]);

  const stopPointerSession = useCallback(
    (terminal: "commit" | "cancel" | "silent", restoreFocus: boolean, suppressClick = true) => {
      const session = sessionRef.current;
      if (!session) return;
      sessionRef.current = null;
      session.stopListeners?.();
      session.stopListeners = null;
      session.unsubscribeSpace?.();
      session.unsubscribeSpace = null;

      if (
        session.capture.status === "captured" &&
        session.handle.isConnected &&
        session.handle.hasPointerCapture(session.pointerId)
      ) {
        session.handle.releasePointerCapture(session.pointerId);
      }

      const wasActivated = session.activated;
      if (wasActivated || draftRef.current?.origin === "pointer") {
        updateDraft(null);
      }

      if (terminal === "silent") return;

      if (wasActivated && suppressClick) {
        clearClickSuppression();
        const stage = stageRef.current;
        if (stage) stopClickSuppression.current = suppressNextClick(stage, session.ownerWindow);
      }

      if (
        terminal === "commit" &&
        wasActivated &&
        boundsDiffer(session.initialBounds, session.currentBounds)
      ) {
        callbacksRef.current.onCommit(session.mode, session.objectId, session.currentBounds);
      } else if (terminal === "cancel" && wasActivated) {
        callbacksRef.current.onCancel?.(session.mode, session.objectId);
      }

      if (restoreFocus && session.handle.isConnected) {
        session.handle.focus({ preventScroll: true });
      }
    },
    [clearClickSuppression, stageRef, updateDraft],
  );

  const computeNextBounds = useCallback(
    (session: ActivePointerSession, clientPoint: ClientPoint): CreativeSceneStageBounds | null => {
      const snapshot = session.coordinateSpace.measure();
      if (!snapshot) return null;
      const currentLocal = snapshot.clientPointToLocal(clientPoint);
      const localDeltaX = currentLocal.x - session.startLocalPoint.x;
      const localDeltaY = currentLocal.y - session.startLocalPoint.y;

      if (session.mode === "move") {
        return clampMovedStageBounds(
          session.initialBounds,
          localDeltaX,
          localDeltaY,
          session.stage,
        );
      }
      return clampResizedStageBounds(
        session.initialBounds,
        localDeltaX,
        localDeltaY,
        session.stage,
      );
    },
    [],
  );

  const startPointerDrag = useCallback(
    ({
      mode,
      objectId,
      initialBounds,
      event,
    }: {
      readonly mode: CreativeSceneDragMode;
      readonly objectId: EmbeddedDataId;
      readonly initialBounds: CreativeSceneStageBounds;
      readonly event: ReactPointerEvent<HTMLElement>;
    }) => {
      if (!event.isPrimary || event.button !== 0) return;
      if (sessionRef.current) return;
      clearClickSuppression();

      const stageEl = stageRef.current;
      if (!stageEl || !stageEl.isConnected) return;
      const ownerDocument = stageEl.ownerDocument;
      const ownerWindow = ownerDocument.defaultView;
      if (!ownerWindow) return;

      const startClientPoint = createClientPoint(event.clientX, event.clientY);
      if (!startClientPoint) return;

      const activeStage = stageSizeRef.current;
      const coordinateSpace = createScaledCanvasCoordinateSpace({
        getRoot: () => stageRef.current,
        ownerDocument,
        localSize: { width: activeStage.width, height: activeStage.height },
      });
      const unsubscribeSpace = coordinateSpace.subscribe(() => {
        // Subscription keeps the coordinate space invalidated on scroll/resize/transform.
      });
      const initialSnapshot = coordinateSpace.measure();
      if (!initialSnapshot) {
        unsubscribeSpace();
        return;
      }

      const startLocalPoint = initialSnapshot.clientPointToLocal(startClientPoint);
      const handle = event.currentTarget;

      // Clear any active keyboard draft before beginning a pointer drag.
      if (draftRef.current?.origin === "keyboard") {
        updateDraft(null);
      }

      const session: ActivePointerSession = {
        activated: false,
        capture: requestPointerCapture(handle, event.pointerId),
        coordinateSpace,
        currentBounds: initialBounds,
        handle,
        initialBounds,
        mode,
        objectId,
        ownerDocument,
        ownerWindow,
        pointerId: event.pointerId,
        stage: activeStage,
        startClientPoint,
        startLocalPoint,
        stopListeners: null,
        unsubscribeSpace,
      };
      sessionRef.current = session;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== session.pointerId || sessionRef.current !== session) return;
        const point = latestClientPoint(moveEvent);
        if (!point) return;

        if (!session.activated) {
          const distance = Math.hypot(
            point.x - session.startClientPoint.x,
            point.y - session.startClientPoint.y,
          );
          if (distance < POINTER_ACTIVATION_DISTANCE_PX) return;
          session.activated = true;
        }

        moveEvent.preventDefault();
        const nextBounds = computeNextBounds(session, point);
        if (!nextBounds) {
          stopPointerSession("cancel", true);
          return;
        }

        session.currentBounds = nextBounds;
        updateDraft({
          mode: session.mode,
          objectId: session.objectId,
          origin: "pointer",
          initialBounds: session.initialBounds,
          bounds: nextBounds,
        });
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== session.pointerId || sessionRef.current !== session) return;
        const point = latestClientPoint(upEvent);
        if (session.activated && point) {
          upEvent.preventDefault();
          const finalBounds = computeNextBounds(session, point);
          if (finalBounds) {
            session.currentBounds = finalBounds;
          }
        }
        stopPointerSession(session.activated ? "commit" : "silent", session.activated);
      };

      const handlePointerCancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId !== session.pointerId || sessionRef.current !== session) return;
        stopPointerSession(session.activated ? "cancel" : "silent", session.activated);
      };

      const handleLostCapture = (lostEvent: PointerEvent) => {
        if (lostEvent.pointerId !== session.pointerId || sessionRef.current !== session) return;
        // Do not cancel on lostpointercapture if document listeners are still tracking an active
        // drag ending outside the stage; pointerup/pointercancel on document will finalize cleanly.
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== "Escape" || sessionRef.current !== session) return;
        if (session.activated) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
        }
        stopPointerSession(session.activated ? "cancel" : "silent", true);
      };

      const handleWindowBlur = () => {
        if (sessionRef.current === session) {
          stopPointerSession(session.activated ? "cancel" : "silent", false);
        }
      };

      const handleSelectStart = (selectEvent: Event) => {
        if (session.activated) selectEvent.preventDefault();
      };

      session.stopListeners = () => {
        ownerDocument.removeEventListener("pointermove", handlePointerMove, true);
        ownerDocument.removeEventListener("pointerup", handlePointerUp, true);
        ownerDocument.removeEventListener("pointercancel", handlePointerCancel, true);
        ownerDocument.removeEventListener("keydown", handleKeyDown, true);
        ownerDocument.removeEventListener("selectstart", handleSelectStart, true);
        handle.removeEventListener("lostpointercapture", handleLostCapture);
        ownerWindow.removeEventListener("blur", handleWindowBlur);
      };

      ownerDocument.addEventListener("pointermove", handlePointerMove, true);
      ownerDocument.addEventListener("pointerup", handlePointerUp, true);
      ownerDocument.addEventListener("pointercancel", handlePointerCancel, true);
      ownerDocument.addEventListener("keydown", handleKeyDown, true);
      ownerDocument.addEventListener("selectstart", handleSelectStart, true);
      handle.addEventListener("lostpointercapture", handleLostCapture);
      ownerWindow.addEventListener("blur", handleWindowBlur);
    },
    [clearClickSuppression, computeNextBounds, stageRef, stopPointerSession, updateDraft],
  );

  const startKeyboardDraft = useCallback(
    ({
      mode,
      objectId,
      initialBounds,
    }: {
      readonly mode: CreativeSceneDragMode;
      readonly objectId: EmbeddedDataId;
      readonly initialBounds: CreativeSceneStageBounds;
    }) => {
      if (sessionRef.current) {
        stopPointerSession("silent", false, false);
      }
      updateDraft({
        mode,
        objectId,
        origin: "keyboard",
        initialBounds,
        bounds: initialBounds,
      });
    },
    [stopPointerSession, updateDraft],
  );

  const updateKeyboardDraft = useCallback(
    (delta: { readonly x: number; readonly y: number }) => {
      const previous = draftRef.current;
      if (!previous || previous.origin !== "keyboard") return;
      const activeStage = stageSizeRef.current;
      const nextBounds =
        previous.mode === "move"
          ? clampMovedStageBounds(previous.bounds, delta.x, delta.y, activeStage)
          : clampResizedStageBounds(previous.bounds, delta.x, delta.y, activeStage);
      updateDraft({
        ...previous,
        bounds: nextBounds,
      });
    },
    [updateDraft],
  );

  const commitKeyboardDraft = useCallback((): boolean => {
    const current = draftRef.current;
    if (!current || current.origin !== "keyboard") return false;
    updateDraft(null);
    if (boundsDiffer(current.initialBounds, current.bounds)) {
      callbacksRef.current.onCommit(current.mode, current.objectId, current.bounds);
      return true;
    }
    return false;
  }, [updateDraft]);

  const cancelActiveDraft = useCallback(
    (options?: {
      readonly restoreFocus?: boolean | undefined;
      readonly suppressClick?: boolean | undefined;
      readonly silent?: boolean | undefined;
    }) => {
      const restoreFocus = options?.restoreFocus ?? true;
      const suppressClick = options?.suppressClick ?? true;
      const silent = options?.silent ?? false;
      if (sessionRef.current) {
        stopPointerSession(
          silent ? "silent" : sessionRef.current.activated ? "cancel" : "silent",
          restoreFocus,
          suppressClick,
        );
        return;
      }
      const current = draftRef.current;
      if (current) {
        updateDraft(null);
        if (!silent) {
          callbacksRef.current.onCancel?.(current.mode, current.objectId);
        }
      }
    },
    [stopPointerSession, updateDraft],
  );

  const reconcileTargetExists = useCallback(
    (exists: (objectId: EmbeddedDataId) => boolean) => {
      const session = sessionRef.current;
      if (session && !exists(session.objectId)) {
        stopPointerSession(session.activated ? "cancel" : "silent", false, false);
      }
      const current = draftRef.current;
      if (current && !exists(current.objectId)) {
        updateDraft(null);
        callbacksRef.current.onCancel?.(current.mode, current.objectId);
      }
    },
    [stopPointerSession, updateDraft],
  );

  useLayoutEffect(
    () => () => {
      stopPointerSession("silent", false, false);
      clearClickSuppression();
    },
    [clearClickSuppression, stopPointerSession],
  );

  return useMemo(
    () => ({
      draft,
      getActiveDraft,
      startPointerDrag,
      startKeyboardDraft,
      updateKeyboardDraft,
      commitKeyboardDraft,
      cancelActiveDraft,
      clearClickSuppression,
      reconcileTargetExists,
    }),
    [
      draft,
      getActiveDraft,
      startPointerDrag,
      startKeyboardDraft,
      updateKeyboardDraft,
      commitKeyboardDraft,
      cancelActiveDraft,
      clearClickSuppression,
      reconcileTargetExists,
    ],
  );
}
