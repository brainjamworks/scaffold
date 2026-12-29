import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { DotsSixVerticalIcon as DotsSixVertical } from "@phosphor-icons/react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Result } from "better-result";

import type { SurfaceDestination, SurfaceId } from "@/document/model/course-structure";
import type {
  DragKeyboardDirection,
  InteractionDragEvent,
} from "@/editor/interactions/drag/model/interaction-drag-event";
import { InteractionDragActivationArea } from "@/editor/interactions/drag/react/InteractionDragActivationArea";
import {
  InteractionDragSession,
  type InteractionFeatureCollisionInput,
} from "@/editor/interactions/drag/react/InteractionDragSession";
import { useInteractionDropTarget } from "@/editor/interactions/drag/react/use-interaction-drop-target";
import { iconXs } from "@/ui/tokens/icon-sizes";

import type {
  CourseOutlineStructureAuthoringPort,
  CourseOutlineStructureResult,
} from "./course-outline-structure-authoring";

export interface CourseOutlineSurfaceDragData {
  readonly dragKind: "outline-surface";
  readonly surfaceId: SurfaceId;
  readonly label: string;
}

interface SurfaceDropData {
  readonly dragKind: "outline-destination";
  readonly destination: SurfaceDestination;
  readonly label: string;
}

function isCourseOutlineSurfaceDragData(value: unknown): value is CourseOutlineSurfaceDragData {
  return (
    value !== null &&
    typeof value === "object" &&
    "dragKind" in value &&
    value.dragKind === "outline-surface" &&
    "surfaceId" in value &&
    EmbeddedNodeIdSchema.safeParse(value.surfaceId).success &&
    "label" in value &&
    typeof value.label === "string"
  );
}

function isSurfaceDropData(value: unknown): value is SurfaceDropData {
  return (
    value !== null &&
    typeof value === "object" &&
    "dragKind" in value &&
    value.dragKind === "outline-destination" &&
    "destination" in value &&
    isSurfaceDestination(value.destination) &&
    "label" in value &&
    typeof value.label === "string"
  );
}

function isSurfaceDestination(value: unknown): value is SurfaceDestination {
  if (value === null || typeof value !== "object") return false;
  if ("beforeSurfaceId" in value)
    return EmbeddedNodeIdSchema.safeParse(value.beforeSurfaceId).success;
  if ("afterSurfaceId" in value)
    return EmbeddedNodeIdSchema.safeParse(value.afterSurfaceId).success;
  return (
    "intoCourseSectionId" in value &&
    EmbeddedNodeIdSchema.safeParse(value.intoCourseSectionId).success &&
    "edge" in value &&
    (value.edge === "start" || value.edge === "end")
  );
}

export interface CourseOutlineSurfaceDragProjection {
  readonly destination: SurfaceDestination | null;
  readonly label: string;
  readonly sourceSize: Readonly<{ height: number; width: number }> | null;
  readonly surfaceId: SurfaceId;
}

interface RegisteredSurfaceDropTarget {
  readonly id: string;
  readonly destination: SurfaceDestination;
  readonly element: HTMLElement;
}

interface CourseOutlineDropTargetRegistry {
  readonly register: (id: string, target: RegisteredSurfaceDropTarget | null) => void;
}

const CourseOutlineDropTargetRegistryContext =
  createContext<CourseOutlineDropTargetRegistry | null>(null);

export function CourseOutlineSurfaceDragSession({
  children,
  port,
  onResult,
  onProjectionChange,
}: {
  readonly children: ReactNode;
  readonly port: CourseOutlineStructureAuthoringPort;
  readonly onResult: (result: CourseOutlineStructureResult, message: string) => void;
  readonly onProjectionChange: (projection: CourseOutlineSurfaceDragProjection | null) => void;
}) {
  const id = useId();
  const projectionKeyRef = useRef("");
  const sourceSizeRef = useRef<CourseOutlineSurfaceDragProjection["sourceSize"]>(null);
  const targetEligibilityRef = useRef(new Map<string, boolean>());
  const registeredTargetsRef = useRef(new Map<string, RegisteredSurfaceDropTarget>());
  const pointerOriginRef = useRef<{
    readonly activation: Readonly<{ x: number; y: number }>;
    readonly sourceRect: Readonly<{ left: number; top: number; width: number; height: number }>;
  } | null>(null);
  const keyboardSessionRef = useRef<{
    readonly surfaceId: SurfaceId;
    targetId: string | null;
  } | null>(null);

  const targetRegistry = useMemo<CourseOutlineDropTargetRegistry>(
    () => ({
      register(targetId, target) {
        if (target) registeredTargetsRef.current.set(targetId, target);
        else registeredTargetsRef.current.delete(targetId);
      },
    }),
    [],
  );

  const canDropDestination = useCallback(
    (surfaceId: SurfaceId, destination: SurfaceDestination): boolean => {
      const key = `${surfaceId}:${destinationKey(destination)}`;
      const cached = targetEligibilityRef.current.get(key);
      if (cached !== undefined) return cached;
      const eligible = port.canMoveSurface(surfaceId, destination);
      targetEligibilityRef.current.set(key, eligible);
      return eligible;
    },
    [port],
  );

  const publishProjection = (projection: CourseOutlineSurfaceDragProjection | null) => {
    const key = projection
      ? `${projection.surfaceId}:${destinationKey(projection.destination)}`
      : "";
    if (key === projectionKeyRef.current) return;
    projectionKeyRef.current = key;
    onProjectionChange(projection);
  };

  const resetSessionState = () => {
    publishProjection(null);
    sourceSizeRef.current = null;
    pointerOriginRef.current = null;
    keyboardSessionRef.current = null;
    targetEligibilityRef.current.clear();
  };

  const stepKeyboardDestination = (
    surfaceId: SurfaceId,
    direction: DragKeyboardDirection,
  ): void => {
    if (direction !== "down" && direction !== "up") return;
    const keyboardSession = keyboardSessionRef.current;
    if (!keyboardSession || keyboardSession.surfaceId !== surfaceId) return;
    const orderedTargets = collectOrderedEligibleKeyboardTargets(
      registeredTargetsRef.current.values(),
      surfaceId,
      (destination) => canDropDestination(surfaceId, destination),
    );
    if (orderedTargets.length === 0) return;

    const currentIndex = keyboardSession.targetId
      ? orderedTargets.findIndex((target) => target.id === keyboardSession.targetId)
      : -1;
    let nextIndex: number;
    if (currentIndex >= 0) {
      nextIndex = Math.max(
        0,
        Math.min(orderedTargets.length - 1, currentIndex + (direction === "down" ? 1 : -1)),
      );
    } else {
      const ownerDocument = orderedTargets[0]?.element.ownerDocument ?? globalThis.document;
      const sourceElement = ownerDocument.querySelector<HTMLElement>(
        `[data-document-navigator-surface-card-id="${surfaceId}"]`,
      );
      if (sourceElement) {
        if (direction === "down") {
          const followingIndex = orderedTargets.findIndex(
            (target) => compareDomOrder(sourceElement, target.element) < 0,
          );
          nextIndex = followingIndex >= 0 ? followingIndex : 0;
        } else {
          let precedingIndex = -1;
          for (let index = orderedTargets.length - 1; index >= 0; index -= 1) {
            const target = orderedTargets[index];
            if (target && compareDomOrder(target.element, sourceElement) < 0) {
              precedingIndex = index;
              break;
            }
          }
          nextIndex = precedingIndex >= 0 ? precedingIndex : orderedTargets.length - 1;
        }
      } else {
        nextIndex = direction === "down" ? 0 : orderedTargets.length - 1;
      }
    }

    const nextTarget = orderedTargets[nextIndex];
    if (!nextTarget) return;
    keyboardSession.targetId = nextTarget.id;
    scrollOutlineTargetIntoView(nextTarget.element);
  };

  const resolveCollision = useCallback(
    ({
      active,
      clientPoint,
      candidates,
    }: InteractionFeatureCollisionInput<CourseOutlineSurfaceDragData, SurfaceDropData>):
      | string
      | null => {
      if (clientPoint === null) {
        return keyboardSessionRef.current?.targetId ?? null;
      }
      return resolvePointerSurfaceCollision(
        clientPoint,
        pointerOriginRef.current,
        candidates,
        registeredTargetsRef.current.values(),
        (destination) => canDropDestination(active.data.surfaceId, destination),
      );
    },
    [canDropDestination],
  );

  const end = (event: InteractionDragEvent<CourseOutlineSurfaceDragData, SurfaceDropData>) => {
    resetSessionState();
    const destination = event.over?.data.destination;
    if (!destination) {
      onResult(Result.err({ code: "surface_move_cancelled", reason: null }), "");
      return;
    }
    const result = port.moveSurface({ surfaceId: event.active.data.surfaceId, destination });
    onResult(result, result.isOk() ? `Moved ${event.active.data.label}.` : "");
    if (result.isOk()) {
      restoreSurfaceHandleFocus(event.active.data.surfaceId);
    }
  };

  return (
    <CourseOutlineDropTargetRegistryContext value={targetRegistry}>
      <InteractionDragSession<CourseOutlineSurfaceDragData, SurfaceDropData>
        accessibilityMode="draggable"
        canDrop={(active, over) => canDropDestination(active.surfaceId, over.destination)}
        collisionPolicy="feature-resolver"
        labels={{
          draggable: "Surface",
          instructions: "Use the up and down arrow keys to choose a destination, then press Enter.",
        }}
        onCancel={(reason) => {
          resetSessionState();
          onResult(Result.err({ code: "surface_move_cancelled", reason }), "");
        }}
        onEnd={end}
        onMove={(event) => {
          if (event.input === "keyboard" && event.keyboardDirection) {
            stepKeyboardDestination(event.active.data.surfaceId, event.keyboardDirection);
            return;
          }
          const destination = event.over?.data.destination;
          publishProjection({
            destination: destination ?? null,
            label: event.active.data.label,
            sourceSize: sourceSizeRef.current,
            surfaceId: event.active.data.surfaceId,
          });
        }}
        onStart={(event) => {
          targetEligibilityRef.current.clear();
          const sourceRect = measureSurfaceCardRect(event.active.data.surfaceId);
          sourceSizeRef.current = sourceRect
            ? Object.freeze({ height: sourceRect.height, width: sourceRect.width })
            : null;
          pointerOriginRef.current =
            event.input === "pointer" && event.clientPoint && sourceRect
              ? Object.freeze({
                  activation: Object.freeze({ x: event.clientPoint.x, y: event.clientPoint.y }),
                  sourceRect: Object.freeze({
                    left: sourceRect.left,
                    top: sourceRect.top,
                    width: sourceRect.width,
                    height: sourceRect.height,
                  }),
                })
              : null;
          keyboardSessionRef.current =
            event.input === "keyboard"
              ? { surfaceId: event.active.data.surfaceId, targetId: null }
              : null;
          publishProjection({
            destination: null,
            label: event.active.data.label,
            sourceSize: sourceSizeRef.current,
            surfaceId: event.active.data.surfaceId,
          });
        }}
        profile="pointer-keyboard"
        renderPreview={(active) => (
          <CourseOutlineSurfaceGhost label={active.label} variant="overlay" />
        )}
        resolveCollision={resolveCollision}
        resolvePreviewSize={(active, sourceSize) =>
          measureSurfacePreview(active.surfaceId) ?? sourceSize
        }
        sessionId={`course-outline-surface-${id}`}
        getActiveDataIdentity={(data) => data.surfaceId}
        validateActiveData={isCourseOutlineSurfaceDragData}
        validateOverData={isSurfaceDropData}
      >
        {children}
      </InteractionDragSession>
    </CourseOutlineDropTargetRegistryContext>
  );
}

export function CourseOutlineSurfaceDragHandle({
  handleRef,
  isDragging,
  label,
  surfaceId,
}: {
  readonly handleRef: (element: Element | null) => void;
  readonly isDragging: boolean;
  readonly label: string;
  readonly surfaceId: SurfaceId;
}) {
  return (
    <InteractionDragActivationArea
      ref={handleRef}
      aria-label={`Move Surface ${label}`}
      className="sc-document-outline-drag-handle"
      data-course-outline-surface-drag-id={surfaceId}
      data-dragging={isDragging ? "true" : undefined}
      safeLocalHeight={44}
      safeLocalWidth={44}
      type="button"
      onClick={(event) => event.stopPropagation()}
    >
      <DotsSixVertical aria-hidden size={iconXs} weight="bold" />
    </InteractionDragActivationArea>
  );
}

export function CourseOutlineSurfaceGhost({
  label,
  sourceSize,
  surfaceId,
  variant,
}: {
  readonly label: string;
  readonly sourceSize?: CourseOutlineSurfaceDragProjection["sourceSize"];
  readonly surfaceId?: SurfaceId;
  readonly variant: "overlay" | "projection";
}) {
  return (
    <article
      aria-hidden="true"
      className={`sc-course-outline-slide-ghost sc-course-outline-slide-ghost--${variant}`}
      data-course-outline-surface-projection={variant === "projection" ? surfaceId : undefined}
      style={
        variant === "projection" && sourceSize
          ? { height: sourceSize.height, width: sourceSize.width }
          : undefined
      }
    >
      <span className="sc-course-outline-slide-ghost__visual">
        <span className="sc-course-outline-slide-ghost__canvas" />
        <span className="sc-course-outline-slide-ghost__label">{label}</span>
      </span>
    </article>
  );
}

export function CourseOutlineSurfaceDropTarget({
  destination,
  label,
  level,
  targetId,
  visibleLabel,
}: {
  readonly destination: SurfaceDestination;
  readonly label: string;
  readonly level?: number;
  readonly targetId?: string;
  readonly visibleLabel?: ReactNode;
}) {
  const registry = useContext(CourseOutlineDropTargetRegistryContext);
  const elementRef = useRef<HTMLSpanElement | null>(null);
  const destinationRef = useRef(destination);
  const isSectionDestination = "intoCourseSectionId" in destination;
  const key =
    "beforeSurfaceId" in destination
      ? `before:${destination.beforeSurfaceId}`
      : "afterSurfaceId" in destination
        ? `after:${destination.afterSurfaceId}`
        : `section:${destination.intoCourseSectionId}:${destination.edge}`;
  const id = `course-outline-drop:${targetId ?? key}`;
  const drop = useInteractionDropTarget<SurfaceDropData>({
    data: { destination, dragKind: "outline-destination", label },
    id,
    label,
  });
  const dropTargetRef = drop.targetRef;
  const setTargetRef = useCallback(
    (element: HTMLSpanElement | null) => {
      elementRef.current = element;
      dropTargetRef(element);
      registry?.register(id, element ? { id, destination: destinationRef.current, element } : null);
    },
    [dropTargetRef, id, registry],
  );
  useLayoutEffect(() => {
    destinationRef.current = destination;
    const element = elementRef.current;
    if (element) registry?.register(id, { id, destination, element });
  }, [destination, id, registry]);
  const style: (CSSProperties & { "--sc-document-outline-level": number }) | undefined =
    level === undefined ? undefined : { "--sc-document-outline-level": level };
  const hasVisibleLabel = visibleLabel !== null && visibleLabel !== undefined;
  return (
    <span
      ref={setTargetRef}
      aria-hidden={hasVisibleLabel ? undefined : "true"}
      className={`sc-document-outline-drop-target sc-document-outline-drop-target--${isSectionDestination ? "section" : "insertion"}${hasVisibleLabel ? " sc-document-outline-drop-target--visible" : ""}`}
      data-active={drop.isDropTarget ? "true" : undefined}
      data-destination={key}
      role={hasVisibleLabel ? "listitem" : undefined}
      style={style}
    >
      {visibleLabel}
    </span>
  );
}

function resolvePointerSurfaceCollision(
  clientPoint: Readonly<{ x: number; y: number }>,
  pointerOrigin: {
    readonly activation: Readonly<{ x: number; y: number }>;
    readonly sourceRect: Readonly<{ left: number; top: number; width: number; height: number }>;
  } | null,
  candidates: InteractionFeatureCollisionInput<
    CourseOutlineSurfaceDragData,
    SurfaceDropData
  >["candidates"],
  registeredTargets: Iterable<RegisteredSurfaceDropTarget>,
  canDrop: (destination: SurfaceDestination) => boolean,
): string | null {
  if (candidates.length === 0) return null;
  const draggedRect = pointerOrigin
    ? {
        left: pointerOrigin.sourceRect.left + (clientPoint.x - pointerOrigin.activation.x),
        top: pointerOrigin.sourceRect.top + (clientPoint.y - pointerOrigin.activation.y),
        width: pointerOrigin.sourceRect.width,
        height: pointerOrigin.sourceRect.height,
      }
    : null;
  const draggedCenter = draggedRect
    ? {
        x: draggedRect.left + draggedRect.width / 2,
        y: draggedRect.top + draggedRect.height / 2,
      }
    : clientPoint;
  // The generic session filters ineligible targets before collision resolution.
  // A direct hit on an ineligible gap must stop proximity fallback to a different gap.
  for (const target of registeredTargets) {
    if (!target.element.isConnected) continue;
    const rect = target.element.getBoundingClientRect();
    if (
      (containsPoint(rect, clientPoint) || containsPoint(rect, draggedCenter)) &&
      !canDrop(target.destination)
    ) {
      return null;
    }
  }
  // Activation leaves the card over its original slot. Keep that position neutral
  // unless the pointer or card center actually reaches an eligible destination.
  // Otherwise a proximity match can project a move and shift the gaps under the drag.
  if (
    pointerOrigin &&
    containsPoint(pointerOrigin.sourceRect, draggedCenter) &&
    !candidates.some(
      ({ clientRect }) =>
        containsPoint(clientRect, clientPoint) || containsPoint(clientRect, draggedCenter),
    )
  ) {
    return null;
  }
  const draggedArea = draggedRect ? draggedRect.width * draggedRect.height : 0;

  let bestId: string | null = null;
  let bestTier = 0;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const candidate of candidates) {
    const rect = candidate.clientRect;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const pointerContains = containsPoint(rect, clientPoint);

    let tier: number;
    let score: number;
    if (pointerContains) {
      tier = 3;
      const distance = Math.hypot(centerX - clientPoint.x, centerY - clientPoint.y);
      score = distance === 0 ? Number.POSITIVE_INFINITY : 1 / distance;
    } else if (draggedRect) {
      const overlapWidth = Math.max(
        0,
        Math.min(draggedRect.left + draggedRect.width, rect.left + rect.width) -
          Math.max(draggedRect.left, rect.left),
      );
      const overlapHeight = Math.max(
        0,
        Math.min(draggedRect.top + draggedRect.height, rect.top + rect.height) -
          Math.max(draggedRect.top, rect.top),
      );
      const intersectionArea = overlapWidth * overlapHeight;
      if (intersectionArea > 0) {
        tier = 2;
        const rectArea = rect.width * rect.height;
        const unionArea = draggedArea + rectArea - intersectionArea;
        const intersectionRatio = unionArea > 0 ? intersectionArea / unionArea : 0;
        const distance = Math.hypot(centerX - clientPoint.x, centerY - clientPoint.y);
        score = distance === 0 ? Number.POSITIVE_INFINITY : intersectionRatio / distance;
      } else {
        tier = 1;
        const distance = Math.hypot(centerX - draggedCenter.x, centerY - draggedCenter.y);
        score = distance === 0 ? Number.POSITIVE_INFINITY : 1 / distance;
      }
    } else {
      tier = 1;
      const distance = Math.hypot(centerX - draggedCenter.x, centerY - draggedCenter.y);
      score = distance === 0 ? Number.POSITIVE_INFINITY : 1 / distance;
    }

    if (tier > bestTier || (tier === bestTier && score > bestScore)) {
      bestTier = tier;
      bestScore = score;
      bestId = candidate.id;
    }
  }
  return bestId;
}

function containsPoint(
  rect: Readonly<{ left: number; top: number; width: number; height: number }>,
  point: Readonly<{ x: number; y: number }>,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    point.x >= rect.left &&
    point.x <= rect.left + rect.width &&
    point.y >= rect.top &&
    point.y <= rect.top + rect.height
  );
}

function collectOrderedEligibleKeyboardTargets(
  targets: Iterable<RegisteredSurfaceDropTarget>,
  sourceSurfaceId: SurfaceId,
  canDrop: (destination: SurfaceDestination) => boolean,
): readonly RegisteredSurfaceDropTarget[] {
  const ordered = Array.from(targets)
    .filter((target) => target.element.isConnected && canDrop(target.destination))
    .sort((left, right) => compareDomOrder(left.element, right.element));
  const distinct: RegisteredSurfaceDropTarget[] = [];
  for (const target of ordered) {
    const previous = distinct[distinct.length - 1];
    if (previous && representsSameAdjacentInsertionGap(previous, target, sourceSurfaceId)) {
      continue;
    }
    distinct.push(target);
  }
  return distinct;
}

function representsSameAdjacentInsertionGap(
  previous: RegisteredSurfaceDropTarget,
  current: RegisteredSurfaceDropTarget,
  sourceSurfaceId: SurfaceId,
): boolean {
  if (!("afterSurfaceId" in previous.destination) || !("beforeSurfaceId" in current.destination)) {
    return false;
  }
  const previousSlot = previous.element.closest<HTMLElement>("[data-course-outline-surface-slot]");
  const currentSlot = current.element.closest<HTMLElement>("[data-course-outline-surface-slot]");
  if (!previousSlot || !currentSlot || previousSlot.parentElement !== currentSlot.parentElement) {
    return false;
  }
  let sibling = previousSlot.nextElementSibling;
  while (sibling && sibling !== currentSlot) {
    const siblingSurfaceId = sibling.getAttribute("data-course-outline-surface-slot");
    if (siblingSurfaceId && siblingSurfaceId !== sourceSurfaceId) {
      return false;
    }
    sibling = sibling.nextElementSibling;
  }
  return sibling === currentSlot;
}

function compareDomOrder(left: Element, right: Element): number {
  if (left === right) return 0;
  const position = left.compareDocumentPosition(right);
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}

function scrollOutlineTargetIntoView(target: HTMLElement): void {
  const scrollContainer = findOutlineScrollContainer(target);
  if (!scrollContainer) return;
  const containerRect = scrollContainer.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const padding = 24;
  if (targetRect.bottom + padding > containerRect.bottom) {
    scrollContainer.scrollTop += Math.ceil(targetRect.bottom + padding - containerRect.bottom);
  } else if (targetRect.top - padding < containerRect.top) {
    scrollContainer.scrollTop -= Math.ceil(containerRect.top - (targetRect.top - padding));
  }
}

function findOutlineScrollContainer(element: HTMLElement): HTMLElement | null {
  const ownerWindow = element.ownerDocument.defaultView;
  if (!ownerWindow) return null;
  let current = element.parentElement;
  while (
    current &&
    current !== element.ownerDocument.body &&
    current !== element.ownerDocument.documentElement
  ) {
    const overflowY = ownerWindow.getComputedStyle(current).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      current.scrollHeight > current.clientHeight
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function destinationKey(destination: SurfaceDestination | null): string {
  if (!destination) return "none";
  if ("beforeSurfaceId" in destination) return `before:${destination.beforeSurfaceId}`;
  if ("afterSurfaceId" in destination) return `after:${destination.afterSurfaceId}`;
  return `section:${destination.intoCourseSectionId}:${destination.edge}`;
}

function measureSurfaceCardRect(surfaceId: SurfaceId): DOMRect | null {
  const card = globalThis.document.querySelector<HTMLElement>(
    `[data-document-navigator-surface-card-id="${surfaceId}"]`,
  );
  if (!card) return null;
  const rect = card.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

function measureSurfacePreview(
  surfaceId: SurfaceId,
): CourseOutlineSurfaceDragProjection["sourceSize"] {
  const card = globalThis.document.querySelector<HTMLElement>(
    `[data-document-navigator-surface-card-id="${surfaceId}"]`,
  );
  const slide = card?.querySelector<HTMLElement>(".sc-document-navigator-surface-card-selection");
  const subtitle = card?.querySelector<HTMLElement>(".sc-document-navigator-surface-meta");
  if (!slide || !subtitle) return null;
  const slideRect = slide.getBoundingClientRect();
  const subtitleRect = subtitle.getBoundingClientRect();
  const height = subtitleRect.bottom - slideRect.top;
  const width =
    Math.max(slideRect.right, subtitleRect.right) - Math.min(slideRect.left, subtitleRect.left);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return Object.freeze({ height, width });
}

function restoreSurfaceHandleFocus(surfaceId: SurfaceId): void {
  let remainingFrames = 16;
  const restore = () => {
    const handle = globalThis.document.querySelector<HTMLElement>(
      `[data-course-outline-surface-drag-id="${surfaceId}"]`,
    );
    if (handle && handle.ownerDocument.activeElement !== handle) handle.focus();
    remainingFrames -= 1;
    if (remainingFrames > 0) globalThis.requestAnimationFrame(restore);
  };
  globalThis.queueMicrotask(() => globalThis.requestAnimationFrame(restore));
}
