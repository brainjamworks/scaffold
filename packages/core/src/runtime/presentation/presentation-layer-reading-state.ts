import { Result, type Result as ResultType } from "better-result";
import type { EmbeddedNodeId } from "@scaffold/contracts";

export interface PresentationLayerReadingPosition {
  readonly scrollTop: number;
  readonly scrollLeft: number;
}

export interface PresentationLayerScrollBounds {
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

export type PresentationLayerReadingRestoreOutcome =
  | {
      readonly kind: "first-entry";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly position: PresentationLayerReadingPosition;
    }
  | {
      readonly kind: "restored";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly requested: PresentationLayerReadingPosition;
      readonly applied: PresentationLayerReadingPosition;
      readonly clamped: boolean;
    };

export type PresentationLayerReadingCaptureError = {
  readonly reason: "layer-not-effectively-visible" | "scroll-container-unavailable";
  readonly ownerId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
};

export type PresentationLayerReadingCaptureResult = ResultType<
  PresentationLayerReadingPosition,
  PresentationLayerReadingCaptureError
>;

export interface PresentationLayerVisibilityDescriptor {
  readonly ownerId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
  readonly ancestorLayerIds: readonly EmbeddedNodeId[];
  readonly ancestorFeatureHidden: boolean;
  readonly domActive: boolean;
}

export interface PresentationLayerOwnerEntry {
  readonly ownerId: EmbeddedNodeId;
  readonly layerId: EmbeddedNodeId;
}

export interface PresentationLayerVisibilityTransition {
  readonly effectivelyActiveByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>;
  readonly leaving: readonly PresentationLayerOwnerEntry[];
  readonly entering: readonly PresentationLayerOwnerEntry[];
  readonly unchanged: readonly PresentationLayerOwnerEntry[];
}

export type PresentationLayerFocusHandoffOutcome =
  | { readonly kind: "preserved-unrelated-focus" }
  | { readonly kind: "handed-off-to-owner"; readonly ownerId: EmbeddedNodeId }
  | { readonly kind: "handed-off-to-presentation" }
  | { readonly kind: "no-focus-target-available"; readonly ownerId: EmbeddedNodeId };

export interface PresentationLayerReadingState {
  readonly surfaceId: EmbeddedNodeId;
  getRunGeneration(): number;
  get(
    ownerId: EmbeddedNodeId,
    layerId: EmbeddedNodeId,
  ): PresentationLayerReadingPosition | undefined;
  has(ownerId: EmbeddedNodeId, layerId: EmbeddedNodeId): boolean;
  capture(
    ownerId: EmbeddedNodeId,
    layerId: EmbeddedNodeId,
    position: PresentationLayerReadingPosition,
  ): PresentationLayerReadingPosition;
  captureVisible(input: {
    readonly ownerId: EmbeddedNodeId;
    readonly layerId: EmbeddedNodeId;
    readonly effectivelyVisible: boolean;
    readonly position: PresentationLayerReadingPosition | null;
  }): PresentationLayerReadingCaptureResult;
  resolveEntry(
    ownerId: EmbeddedNodeId,
    layerId: EmbeddedNodeId,
    bounds: PresentationLayerScrollBounds,
  ): PresentationLayerReadingRestoreOutcome;
  resetRun(): void;
  dispose(): void;
}

export const BEGINNING_READING_POSITION: PresentationLayerReadingPosition = Object.freeze({
  scrollTop: 0,
  scrollLeft: 0,
});

/**
 * Pure transient reading-position memory for one active Surface Presentation run.
 * It never chooses Layers and never persists into portable document state.
 */
export function createPresentationLayerReadingState(
  surfaceId: EmbeddedNodeId,
): PresentationLayerReadingState {
  const positionsByOwnerId = new Map<
    EmbeddedNodeId,
    Map<EmbeddedNodeId, PresentationLayerReadingPosition>
  >();
  let runGeneration = 1;
  let disposed = false;

  const assertActive = (operation: string): void => {
    if (disposed) {
      throw new Error(`Cannot ${operation} a disposed Presentation Layer reading state.`);
    }
  };

  const storePosition = (
    ownerId: EmbeddedNodeId,
    layerId: EmbeddedNodeId,
    position: PresentationLayerReadingPosition,
  ): PresentationLayerReadingPosition => {
    const frozen = freezeReadingPosition(position);
    let byLayer = positionsByOwnerId.get(ownerId);
    if (!byLayer) {
      byLayer = new Map();
      positionsByOwnerId.set(ownerId, byLayer);
    }
    byLayer.set(layerId, frozen);
    return frozen;
  };

  return Object.freeze({
    surfaceId,
    getRunGeneration(): number {
      assertActive("read run generation from");
      return runGeneration;
    },
    get(
      ownerId: EmbeddedNodeId,
      layerId: EmbeddedNodeId,
    ): PresentationLayerReadingPosition | undefined {
      assertActive("read");
      return positionsByOwnerId.get(ownerId)?.get(layerId);
    },
    has(ownerId: EmbeddedNodeId, layerId: EmbeddedNodeId): boolean {
      assertActive("query");
      return positionsByOwnerId.get(ownerId)?.has(layerId) ?? false;
    },
    capture(
      ownerId: EmbeddedNodeId,
      layerId: EmbeddedNodeId,
      position: PresentationLayerReadingPosition,
    ): PresentationLayerReadingPosition {
      assertActive("capture reading position in");
      return storePosition(ownerId, layerId, position);
    },
    captureVisible({
      ownerId,
      layerId,
      effectivelyVisible,
      position,
    }: {
      readonly ownerId: EmbeddedNodeId;
      readonly layerId: EmbeddedNodeId;
      readonly effectivelyVisible: boolean;
      readonly position: PresentationLayerReadingPosition | null;
    }): PresentationLayerReadingCaptureResult {
      assertActive("capture visible reading position in");
      if (!effectivelyVisible) {
        return Result.err(
          Object.freeze({
            reason: "layer-not-effectively-visible" as const,
            ownerId,
            layerId,
          }),
        );
      }
      if (position === null) {
        return Result.err(
          Object.freeze({
            reason: "scroll-container-unavailable" as const,
            ownerId,
            layerId,
          }),
        );
      }
      return Result.ok(storePosition(ownerId, layerId, position));
    },
    resolveEntry(
      ownerId: EmbeddedNodeId,
      layerId: EmbeddedNodeId,
      bounds: PresentationLayerScrollBounds,
    ): PresentationLayerReadingRestoreOutcome {
      assertActive("resolve entry reading position in");
      assertValidScrollBounds(bounds);
      const saved = positionsByOwnerId.get(ownerId)?.get(layerId);
      if (!saved) {
        return Object.freeze({
          kind: "first-entry",
          ownerId,
          layerId,
          position: BEGINNING_READING_POSITION,
        });
      }
      const { applied, clamped } = clampPresentationLayerReadingPosition(saved, bounds);
      return Object.freeze({
        kind: "restored",
        ownerId,
        layerId,
        requested: saved,
        applied,
        clamped,
      });
    },
    resetRun(): void {
      assertActive("reset");
      positionsByOwnerId.clear();
      runGeneration += 1;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      positionsByOwnerId.clear();
    },
  });
}

export function clampPresentationLayerReadingPosition(
  position: PresentationLayerReadingPosition,
  bounds: PresentationLayerScrollBounds,
): {
  readonly applied: PresentationLayerReadingPosition;
  readonly clamped: boolean;
} {
  assertValidReadingPosition(position);
  assertValidScrollBounds(bounds);
  const maxScrollTop = Math.max(0, bounds.scrollHeight - bounds.clientHeight);
  const maxScrollLeft = Math.max(0, bounds.scrollWidth - bounds.clientWidth);
  const scrollTop = Math.min(position.scrollTop, maxScrollTop);
  const scrollLeft = Math.min(position.scrollLeft, maxScrollLeft);
  const clamped = scrollTop !== position.scrollTop || scrollLeft !== position.scrollLeft;
  return Object.freeze({
    applied: Object.freeze({ scrollTop, scrollLeft }),
    clamped,
  });
}

/**
 * Evaluates which owner/Layer pairs are effectively active once both ancestor
 * Layer selection and ancestor feature-container visibility are considered.
 * Entries are returned in ascending nesting depth (outermost owners first).
 */
export function resolveEffectiveActiveLayers(
  descriptors: readonly PresentationLayerVisibilityDescriptor[],
  selected?: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId | undefined>,
): ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> {
  const byLayerId = new Map<EmbeddedNodeId, PresentationLayerVisibilityDescriptor>();
  for (const descriptor of descriptors) {
    if (byLayerId.has(descriptor.layerId)) {
      throw new Error(
        `Presentation Layer visibility contains duplicate Layer "${descriptor.layerId}".`,
      );
    }
    byLayerId.set(descriptor.layerId, descriptor);
  }

  for (const descriptor of descriptors) {
    const seenAncestors = new Set<EmbeddedNodeId>();
    for (const ancestorId of descriptor.ancestorLayerIds) {
      if (ancestorId === descriptor.layerId || seenAncestors.has(ancestorId)) {
        throw new Error(
          `Presentation Layer "${descriptor.layerId}" has cyclic or duplicate ancestor "${ancestorId}".`,
        );
      }
      if (!byLayerId.has(ancestorId)) {
        throw new Error(
          `Presentation Layer "${descriptor.layerId}" references missing ancestor Layer "${ancestorId}".`,
        );
      }
      seenAncestors.add(ancestorId);
    }
  }

  const isLayerSelected = (descriptor: PresentationLayerVisibilityDescriptor): boolean => {
    if (selected && selected.has(descriptor.ownerId)) {
      return selected.get(descriptor.ownerId) === descriptor.layerId;
    }
    return descriptor.domActive;
  };

  const ordered = [...descriptors].sort(
    (left, right) => left.ancestorLayerIds.length - right.ancestorLayerIds.length,
  );
  const effectivelyActiveByOwnerId = new Map<EmbeddedNodeId, EmbeddedNodeId>();

  for (const descriptor of ordered) {
    if (descriptor.ancestorFeatureHidden || !isLayerSelected(descriptor)) continue;
    const allAncestorsEffectivelyActive = descriptor.ancestorLayerIds.every((ancestorId) => {
      const ancestor = byLayerId.get(ancestorId);
      if (!ancestor) throw new Error(`Missing ancestor Layer "${ancestorId}".`);
      return !ancestor.ancestorFeatureHidden && isLayerSelected(ancestor);
    });
    if (!allAncestorsEffectivelyActive) continue;

    const existing = effectivelyActiveByOwnerId.get(descriptor.ownerId);
    if (existing !== undefined && existing !== descriptor.layerId) {
      throw new Error(
        `Presentation Layer owner "${descriptor.ownerId}" has multiple effectively active Layers ("${existing}" and "${descriptor.layerId}").`,
      );
    }
    effectivelyActiveByOwnerId.set(descriptor.ownerId, descriptor.layerId);
  }

  return effectivelyActiveByOwnerId;
}

export function diffEffectiveActiveLayers(
  previous: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
  next: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): PresentationLayerVisibilityTransition {
  const leaving: PresentationLayerOwnerEntry[] = [];
  const entering: PresentationLayerOwnerEntry[] = [];
  const unchanged: PresentationLayerOwnerEntry[] = [];

  for (const [ownerId, previousLayerId] of previous) {
    if (next.get(ownerId) !== previousLayerId) {
      leaving.push(Object.freeze({ ownerId, layerId: previousLayerId }));
    }
  }

  for (const [ownerId, nextLayerId] of next) {
    if (previous.get(ownerId) === nextLayerId) {
      unchanged.push(Object.freeze({ ownerId, layerId: nextLayerId }));
    } else {
      entering.push(Object.freeze({ ownerId, layerId: nextLayerId }));
    }
  }

  return Object.freeze({
    effectivelyActiveByOwnerId: new Map(next),
    leaving: Object.freeze(leaving),
    entering: Object.freeze(entering),
    unchanged: Object.freeze(unchanged),
  });
}

function freezeReadingPosition(
  position: PresentationLayerReadingPosition,
): PresentationLayerReadingPosition {
  assertValidReadingPosition(position);
  return Object.freeze({
    scrollTop: position.scrollTop,
    scrollLeft: position.scrollLeft,
  });
}

function assertValidReadingPosition(position: PresentationLayerReadingPosition): void {
  if (
    !Number.isFinite(position.scrollTop) ||
    position.scrollTop < 0 ||
    !Number.isFinite(position.scrollLeft) ||
    position.scrollLeft < 0
  ) {
    throw new Error(
      `Presentation Layer reading position must be finite and non-negative (received top=${String(position.scrollTop)}, left=${String(position.scrollLeft)}).`,
    );
  }
}

function assertValidScrollBounds(bounds: PresentationLayerScrollBounds): void {
  if (
    !Number.isFinite(bounds.scrollHeight) ||
    bounds.scrollHeight < 0 ||
    !Number.isFinite(bounds.clientHeight) ||
    bounds.clientHeight < 0 ||
    !Number.isFinite(bounds.scrollWidth) ||
    bounds.scrollWidth < 0 ||
    !Number.isFinite(bounds.clientWidth) ||
    bounds.clientWidth < 0
  ) {
    throw new Error(
      `Presentation Layer scroll bounds must be finite and non-negative (received ${JSON.stringify(bounds)}).`,
    );
  }
}
