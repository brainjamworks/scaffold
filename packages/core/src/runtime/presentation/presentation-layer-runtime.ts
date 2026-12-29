import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";

import type { DocumentTreeItem, DocumentTreeSnapshot } from "@/document/model/document-tree";
import type {
  SemanticActivationRegistryPort,
  SemanticActivationRequest,
  SemanticActivationOutcome,
} from "@/document/semantic-target-interaction";
import {
  BOUNDED_SCROLL_VIEWPORT_SELECTOR,
  syncBoundedScrollAffordance,
} from "@/editor/bounded-containers/view/bounded-scroll";
import type { PresentationVisualScene } from "@/presentation/model";

import {
  createPresentationLayerReadingState,
  diffEffectiveActiveLayers,
  resolveEffectiveActiveLayers,
  type PresentationLayerFocusHandoffOutcome,
  type PresentationLayerOwnerEntry,
  type PresentationLayerReadingState,
  type PresentationLayerScrollBounds,
  type PresentationLayerVisibilityDescriptor,
} from "./presentation-layer-reading-state";

type RuntimeLayerOwnerKind = Extract<
  SemanticActivationRequest["relationship"]["ownerKind"],
  "region" | "section" | "cell"
>;

interface RegisteredRuntimeLayerOwner {
  readonly ownerKind: RuntimeLayerOwnerKind;
  readonly unregister: () => void;
}

export const PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE = "data-layer-owner-id";
export const PRESENTATION_LAYER_STATE_ATTRIBUTE = "data-layer-state";

export type PresentationLayerRepositionMode = "seek" | "restart";

export interface PresentationLayerRepositionOutcome {
  readonly applied: boolean;
  readonly mode: PresentationLayerRepositionMode;
}

export interface CreatePresentationLayerApplicationPortOptions {
  readonly getPresentationFocusFallback?: () => HTMLElement | null;
}

export interface PresentationLayerApplicationPort {
  applySelection(
    scene: Pick<PresentationVisualScene, "surfaceId" | "selectedLayerByOwnerId">,
  ): void;
  beginReposition?(mode: PresentationLayerRepositionMode): symbol;
  endReposition?(token: symbol, outcome: PresentationLayerRepositionOutcome): void;
  resetReadingState?(): void;
  clear(): void;
  dispose(): void;
}

export interface PresentationLayerRuntime {
  getSelectedLayerId(
    surfaceId: EmbeddedNodeId,
    ownerId: EmbeddedNodeId,
  ): EmbeddedNodeId | undefined;
  subscribe(listener: () => void): () => void;
  createApplicationPort(
    surfaceRoot: HTMLElement,
    options?: CreatePresentationLayerApplicationPortOptions,
  ): PresentationLayerApplicationPort;
  reconcileSemanticOwners(): void;
  dispose(): void;
}

export interface CreatePresentationLayerRuntimeInput {
  readonly activationRegistry: Pick<SemanticActivationRegistryPort, "register">;
  readonly getSemantics: () => DocumentTreeSnapshot;
  readonly getInitialLayerId: (
    surfaceId: EmbeddedNodeId,
    ownerId: EmbeddedNodeId,
  ) => EmbeddedNodeId | undefined;
}

interface MountedLayer {
  readonly element: HTMLElement;
  readonly layerId: EmbeddedNodeId;
  readonly ownerId: EmbeddedNodeId;
  readonly depth: number;
}

interface SurfaceLayerTopology {
  readonly mounted: readonly MountedLayer[];
  readonly mountedByLayerId: ReadonlyMap<EmbeddedNodeId, MountedLayer>;
  readonly featureAncestors: ReadonlySet<HTMLElement>;
  readonly ancestorInlineDisplay: Map<HTMLElement, string>;
  readonly layersByScrollElement: ReadonlyMap<HTMLElement, readonly MountedLayer[]>;
  readonly scrollElementByLayerId: ReadonlyMap<EmbeddedNodeId, HTMLElement>;
}

/**
 * Editor-owned projection state for Layer choices. It never derives time or a
 * schedule: the visual scene remains the sole source of playback selection.
 */
export function createPresentationLayerRuntime({
  activationRegistry,
  getSemantics,
  getInitialLayerId,
}: CreatePresentationLayerRuntimeInput): PresentationLayerRuntime {
  const selectedBySurfaceId = new Map<
    EmbeddedNodeId,
    ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>
  >();
  const activeApplicationBySurfaceId = new Map<EmbeddedNodeId, symbol>();
  const listeners = new Set<() => void>();
  const registeredByOwnerId = new Map<EmbeddedNodeId, RegisteredRuntimeLayerOwner>();
  let disposed = false;

  const notifyListeners = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const activateOwnedLayer = async (
    registeredOwnerId: EmbeddedNodeId,
    expectedOwnerKind: RuntimeLayerOwnerKind,
    request: SemanticActivationRequest,
  ): Promise<SemanticActivationOutcome> => {
    const { relationship } = request;
    if (relationship.ownerId !== registeredOwnerId) {
      throw new Error(
        `Runtime Layer binding for "${registeredOwnerId}" received owner "${relationship.ownerId}".`,
      );
    }
    if (relationship.ownerKind !== expectedOwnerKind) {
      throw new Error(
        `Runtime ${ownerKindLabel(expectedOwnerKind)} Layer binding for "${registeredOwnerId}" received owner kind "${relationship.ownerKind}".`,
      );
    }
    if (request.signal.aborted || disposed) {
      return activationOutcome("interrupted", relationship);
    }

    const semantics = getSemantics();
    const owner = semantics.itemById.get(registeredOwnerId);
    if (!owner) return unavailableOutcome("owner-unmounted", relationship);
    if (runtimeLayerOwnerKind(owner.kind) !== expectedOwnerKind) {
      throw new Error(
        `Runtime ${ownerKindLabel(expectedOwnerKind)} Layer owner "${registeredOwnerId}" changed kind to "${owner.kind}".`,
      );
    }
    const child = owner.children.find(({ id }) => id === relationship.childId);
    if (!child || child.kind !== "layer") {
      return unavailableOutcome("child-missing", relationship);
    }
    const surfaceId = semantics.locationById.get(registeredOwnerId)?.surfaceId;
    if (!surfaceId) {
      throw new Error(
        `Runtime ${ownerKindLabel(expectedOwnerKind)} Layer owner "${registeredOwnerId}" has no Surface ownership.`,
      );
    }

    const declaredLayerId = request.selectedLayerByOwnerId?.get(registeredOwnerId);
    if (
      declaredLayerId !== undefined &&
      !owner.children.some(({ id, kind }) => id === declaredLayerId && kind === "layer")
    ) {
      throw new Error(
        `Runtime ${ownerKindLabel(expectedOwnerKind)} Layer owner "${registeredOwnerId}" does not own declared Layer "${declaredLayerId}".`,
      );
    }

    const selectedLayerId =
      declaredLayerId ??
      selectedBySurfaceId.get(surfaceId)?.get(registeredOwnerId) ??
      getInitialLayerId(surfaceId, registeredOwnerId);
    return selectedLayerId === relationship.childId
      ? activationOutcome("already-visible", relationship)
      : refusedHiddenLayerOutcome(relationship);
  };

  const reconcileSemanticOwners = (): void => {
    assertNotDisposed(disposed);
    const semantics = getSemantics();
    const nextOwners = new Map<EmbeddedNodeId, RuntimeLayerOwnerKind>();
    for (const item of semantics.itemById.values()) {
      const ownerKind = runtimeLayerOwnerKind(item.kind);
      if (ownerKind && item.children.some((child) => child.kind === "layer")) {
        nextOwners.set(item.id, ownerKind);
      }
    }

    for (const [ownerId, ownerKind] of nextOwners) {
      const existing = registeredByOwnerId.get(ownerId);
      if (existing && existing.ownerKind !== ownerKind) {
        throw new Error(
          `Runtime Layer owner "${ownerId}" changed kind from "${existing.ownerKind}" to "${ownerKind}".`,
        );
      }
    }

    for (const [ownerId, registered] of registeredByOwnerId) {
      if (nextOwners.has(ownerId)) continue;
      registered.unregister();
      registeredByOwnerId.delete(ownerId);
    }
    for (const [ownerId, ownerKind] of nextOwners) {
      if (registeredByOwnerId.has(ownerId)) continue;
      registeredByOwnerId.set(
        ownerId,
        Object.freeze({
          ownerKind,
          unregister: activationRegistry.register({
            ownerId,
            activate: (request) => activateOwnedLayer(ownerId, ownerKind, request),
          }),
        }),
      );
    }
  };

  reconcileSemanticOwners();

  return Object.freeze({
    getSelectedLayerId(surfaceId: EmbeddedNodeId, ownerId: EmbeddedNodeId) {
      assertNotDisposed(disposed);
      return selectedBySurfaceId.get(surfaceId)?.get(ownerId);
    },
    subscribe(listener: () => void) {
      assertNotDisposed(disposed);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    createApplicationPort(
      surfaceRoot: HTMLElement,
      options?: CreatePresentationLayerApplicationPortOptions,
    ): PresentationLayerApplicationPort {
      assertNotDisposed(disposed);
      const applicationToken = Symbol("presentation-layer-application");
      let portDisposed = false;
      let appliedSurfaceId: EmbeddedNodeId | null = null;
      let appliedSelection: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | null = null;
      let appliedElements: readonly HTMLElement[] | null = null;
      let cachedTopology: SurfaceLayerTopology | null = null;
      let readingState: PresentationLayerReadingState | null = null;
      let effectivelyActiveByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> = new Map();
      let pendingRunReset = false;
      let pendingVisibilityReconcile = false;
      let activeRepositionToken: symbol | null = null;
      let isProjectingLayers = false;
      const programmaticTabIndexBaselines = new Map<HTMLElement, string | null>();

      const getTopology = (): SurfaceLayerTopology => {
        if (cachedTopology === null) {
          cachedTopology = buildSurfaceLayerTopology(surfaceRoot);
        }
        return cachedTopology;
      };

      const invalidateTopology = ({
        clearAppliedElements = true,
      }: { readonly clearAppliedElements?: boolean } = {}): void => {
        cachedTopology = null;
        if (clearAppliedElements) appliedElements = null;
      };

      const rememberProgrammaticTabIndex = (element: HTMLElement): void => {
        if (!programmaticTabIndexBaselines.has(element)) {
          programmaticTabIndexBaselines.set(element, element.getAttribute("tabindex"));
        }
      };

      const restoreProgrammaticTabIndexes = (): void => {
        for (const [element, baseline] of programmaticTabIndexBaselines) {
          if (baseline === null) element.removeAttribute("tabindex");
          else element.setAttribute("tabindex", baseline);
        }
        programmaticTabIndexBaselines.clear();
      };

      const captureLiveReadingPositions = (
        topology: SurfaceLayerTopology,
        entries: readonly PresentationLayerOwnerEntry[],
        state: PresentationLayerReadingState,
      ): void => {
        if (entries.length === 0) return;
        for (const entry of entries) {
          const layer = topology.mountedByLayerId.get(entry.layerId);
          const effectivelyVisible =
            layer !== undefined && !isHiddenInSurface(layer.element, surfaceRoot);
          const scrollElement =
            effectivelyVisible && layer
              ? (topology.scrollElementByLayerId.get(layer.layerId) ?? null)
              : null;
          state.captureVisible({
            ownerId: entry.ownerId,
            layerId: entry.layerId,
            effectivelyVisible,
            position: scrollElement
              ? { scrollTop: scrollElement.scrollTop, scrollLeft: scrollElement.scrollLeft }
              : null,
          });
        }
      };

      const reconcileEffectiveVisibility = (): void => {
        if (
          disposed ||
          portDisposed ||
          !readingState ||
          activeRepositionToken !== null ||
          isProjectingLayers
        ) {
          return;
        }
        syncPendingMutations({ allowReconcile: false });
        pendingVisibilityReconcile = false;
        const topology = getTopology();
        const descriptors = buildVisibilityDescriptors(topology.mounted, surfaceRoot);
        const nextEffective = resolveEffectiveActiveLayers(
          descriptors,
          appliedSelection ?? undefined,
        );
        const previousEffective = pendingRunReset
          ? new Map<EmbeddedNodeId, EmbeddedNodeId>()
          : effectivelyActiveByOwnerId;
        pendingRunReset = false;
        const transition = diffEffectiveActiveLayers(previousEffective, nextEffective);
        if (transition.leaving.length === 0 && transition.entering.length === 0) return;

        for (const leaving of transition.leaving) {
          const layer = topology.mountedByLayerId.get(leaving.layerId);
          if (layer && !isHiddenInSurface(layer.element, surfaceRoot)) {
            const scrollElement = topology.scrollElementByLayerId.get(layer.layerId) ?? null;
            readingState.captureVisible({
              ownerId: leaving.ownerId,
              layerId: leaving.layerId,
              effectivelyVisible: true,
              position: scrollElement
                ? { scrollTop: scrollElement.scrollTop, scrollLeft: scrollElement.scrollLeft }
                : null,
            });
          } else if (!readingState.has(leaving.ownerId, leaving.layerId)) {
            // Preserve a zero-position memory when a previously visible Layer was hidden by a
            // feature change before any scroll event occurred, without overwriting scrolled memory.
            readingState.capture(leaving.ownerId, leaving.layerId, {
              scrollTop: 0,
              scrollLeft: 0,
            });
          }
        }

        effectivelyActiveByOwnerId = nextEffective;
        applyEnteringReadingPositions(topology, transition.entering, readingState, surfaceRoot);
      };

      const processMutationRecords = (
        records: readonly MutationRecord[],
        { allowReconcile }: { readonly allowReconcile: boolean },
      ): void => {
        if (records.length === 0) return;

        let topologyInvalidated = false;
        let hasLayerChildMutation = false;

        for (const record of records) {
          if (record.type !== "childList") continue;
          for (const node of record.addedNodes) {
            if (containsLayerOrScrollElement(node)) {
              topologyInvalidated = true;
              if (containsLayerElement(node)) hasLayerChildMutation = true;
            }
          }
          for (const node of record.removedNodes) {
            if (containsLayerOrScrollElement(node)) {
              topologyInvalidated = true;
              if (containsLayerElement(node)) hasLayerChildMutation = true;
            }
          }
        }

        const previousAncestorInlineDisplay = cachedTopology?.ancestorInlineDisplay ?? null;
        if (topologyInvalidated) {
          invalidateTopology({ clearAppliedElements: hasLayerChildMutation });
        }

        if (!readingState || disposed || portDisposed || isProjectingLayers) {
          return;
        }

        let visibilityRelevant = hasLayerChildMutation;

        if (!visibilityRelevant) {
          const topology = getTopology();
          for (const record of records) {
            if (record.type !== "attributes") continue;
            const target = record.target;
            if (!(target instanceof HTMLElement)) continue;
            if (!topology.featureAncestors.has(target)) continue;

            if (record.attributeName === "hidden" || record.attributeName === "data-state") {
              visibilityRelevant = true;
            } else if (record.attributeName === "style") {
              const nextDisplay = target.style.display;
              const previousDisplay = previousAncestorInlineDisplay?.get(target);
              if (nextDisplay !== previousDisplay) {
                topology.ancestorInlineDisplay.set(target, nextDisplay);
                visibilityRelevant = true;
              }
            }
          }
        }

        if (!visibilityRelevant) return;
        if (allowReconcile) {
          reconcileEffectiveVisibility();
        } else {
          pendingVisibilityReconcile = true;
        }
      };

      const featureVisibilityObserver =
        typeof MutationObserver === "undefined"
          ? null
          : new MutationObserver((records) => {
              processMutationRecords(records, { allowReconcile: true });
            });

      const syncPendingMutations = ({
        allowReconcile,
      }: {
        readonly allowReconcile: boolean;
      }): void => {
        if (!featureVisibilityObserver) return;
        const pending = featureVisibilityObserver.takeRecords();
        if (pending.length > 0) {
          processMutationRecords(pending, { allowReconcile });
        }
        if (allowReconcile && pendingVisibilityReconcile) {
          reconcileEffectiveVisibility();
        }
      };

      const handleSurfaceScroll = (event: Event): void => {
        if (
          disposed ||
          portDisposed ||
          !readingState ||
          activeRepositionToken !== null ||
          isProjectingLayers
        ) {
          return;
        }
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches(BOUNDED_SCROLL_VIEWPORT_SELECTOR)) {
          return;
        }
        syncPendingMutations({ allowReconcile: true });
        const ownedLayers = getTopology().layersByScrollElement.get(target);
        if (!ownedLayers || ownedLayers.length === 0) return;

        for (const layer of ownedLayers) {
          if (effectivelyActiveByOwnerId.get(layer.ownerId) !== layer.layerId) continue;
          readingState.captureVisible({
            ownerId: layer.ownerId,
            layerId: layer.layerId,
            effectivelyVisible: true,
            position: { scrollTop: target.scrollTop, scrollLeft: target.scrollLeft },
          });
          break;
        }
      };

      surfaceRoot.addEventListener("scroll", handleSurfaceScroll, {
        capture: true,
        passive: true,
      });

      featureVisibilityObserver?.observe(surfaceRoot, {
        attributes: true,
        attributeFilter: ["hidden", "data-state", "style"],
        childList: true,
        subtree: true,
      });

      const clearTransientReadingAndFocusState = (): void => {
        activeRepositionToken = null;
        pendingRunReset = false;
        pendingVisibilityReconcile = false;
        effectivelyActiveByOwnerId = new Map();
        readingState?.dispose();
        readingState = null;
        restoreProgrammaticTabIndexes();
      };

      const clearAppliedSurface = (): void => {
        if (appliedSurfaceId === null) {
          invalidateTopology();
          clearTransientReadingAndFocusState();
          return;
        }
        const ownedSurfaceId = appliedSurfaceId;
        const previousSelection = appliedSelection;
        appliedSurfaceId = null;
        appliedSelection = null;
        invalidateTopology();

        if (disposed || activeApplicationBySurfaceId.get(ownedSurfaceId) !== applicationToken) {
          clearTransientReadingAndFocusState();
          return;
        }

        activeApplicationBySurfaceId.delete(ownedSurfaceId);
        const storedSelection = selectedBySurfaceId.get(ownedSurfaceId);
        selectedBySurfaceId.delete(ownedSurfaceId);
        clearTransientReadingAndFocusState();

        const affectedSelection = storedSelection ?? previousSelection;
        if (!affectedSelection || affectedSelection.size === 0) return;

        try {
          const mounted = resolveMountedLayers(surfaceRoot);
          const restoredSelection = new Map<EmbeddedNodeId, EmbeddedNodeId | undefined>();
          for (const ownerId of affectedSelection.keys()) {
            restoredSelection.set(ownerId, getInitialLayerId(ownedSurfaceId, ownerId));
          }
          isProjectingLayers = true;
          try {
            projectMountedLayers(mounted, restoredSelection);
          } finally {
            isProjectingLayers = false;
          }
        } finally {
          notifyListeners();
        }
      };

      return Object.freeze({
        applySelection(
          scene: Pick<PresentationVisualScene, "surfaceId" | "selectedLayerByOwnerId">,
        ) {
          assertNotDisposed(disposed);
          assertApplicationPortNotDisposed(portDisposed);
          if (appliedSurfaceId !== null && appliedSurfaceId !== scene.surfaceId) {
            throw new Error("Presentation Layer application port cannot change Surface identity.");
          }

          syncPendingMutations({ allowReconcile: false });

          const selected = new Map(scene.selectedLayerByOwnerId);
          const prior = selectedBySurfaceId.get(scene.surfaceId);
          const ownsSurface =
            activeApplicationBySurfaceId.get(scene.surfaceId) === applicationToken;
          if (
            ownsSurface &&
            !pendingRunReset &&
            !pendingVisibilityReconcile &&
            sameSelection(prior, selected) &&
            sameSelection(appliedSelection ?? undefined, selected) &&
            (featureVisibilityObserver !== null
              ? cachedTopology !== null && appliedElements !== null
              : mountedElementsUnchanged(surfaceRoot, appliedElements))
          ) {
            return;
          }

          const topology = getTopology();
          const mounted = topology.mounted;
          assertMountedSelectionOwnership(mounted, selected);

          readingState ??= createPresentationLayerReadingState(scene.surfaceId);
          if (readingState.surfaceId !== scene.surfaceId) {
            throw new Error("Presentation Layer reading state cannot change Surface identity.");
          }

          const isResettingRun = pendingRunReset;
          pendingRunReset = false;
          pendingVisibilityReconcile = false;

          const descriptors = buildVisibilityDescriptors(mounted, surfaceRoot);
          const nextEffective = resolveEffectiveActiveLayers(descriptors, selected);
          const previousEffective = isResettingRun
            ? new Map<EmbeddedNodeId, EmbeddedNodeId>()
            : effectivelyActiveByOwnerId;
          const transition = diffEffectiveActiveLayers(previousEffective, nextEffective);

          if (!isResettingRun && activeRepositionToken === null) {
            captureLiveReadingPositions(topology, transition.leaving, readingState);
          }

          const outgoingFocusOwner = detectOutgoingFocusOwner(mounted, selected, surfaceRoot);

          const selectionChanged = hasEffectiveSelectionChange(prior, selected);
          selectedBySurfaceId.set(scene.surfaceId, selected);
          activeApplicationBySurfaceId.set(scene.surfaceId, applicationToken);
          appliedSurfaceId = scene.surfaceId;
          appliedSelection = selected;
          appliedElements = mounted.map(({ element }) => element);

          isProjectingLayers = true;
          try {
            projectMountedLayers(mounted, selected);
          } finally {
            isProjectingLayers = false;
          }

          effectivelyActiveByOwnerId = nextEffective;
          applyEnteringReadingPositions(topology, transition.entering, readingState, surfaceRoot);

          if (outgoingFocusOwner !== null) {
            handoffFocusAfterOutgoingDeactivation({
              outgoingFocusOwner,
              surfaceRoot,
              getPresentationFocusFallback: options?.getPresentationFocusFallback,
              rememberProgrammaticTabIndex,
            });
          }

          if (selectionChanged) notifyListeners();
        },
        beginReposition(mode: PresentationLayerRepositionMode): symbol {
          assertNotDisposed(disposed);
          assertApplicationPortNotDisposed(portDisposed);
          if (activeRepositionToken === null && readingState) {
            syncPendingMutations({ allowReconcile: false });
            const topology = getTopology();
            const activeEntries: PresentationLayerOwnerEntry[] = [];
            for (const [ownerId, layerId] of effectivelyActiveByOwnerId) {
              activeEntries.push(Object.freeze({ ownerId, layerId }));
            }
            captureLiveReadingPositions(topology, activeEntries, readingState);
          }
          const token = Symbol(`presentation-layer-reposition:${mode}`);
          activeRepositionToken = token;
          return token;
        },
        endReposition(token: symbol, _outcome: PresentationLayerRepositionOutcome): void {
          if (disposed || portDisposed || activeRepositionToken !== token) return;
          activeRepositionToken = null;
          reconcileEffectiveVisibility();
        },
        resetReadingState(): void {
          assertNotDisposed(disposed);
          assertApplicationPortNotDisposed(portDisposed);
          readingState?.resetRun();
          effectivelyActiveByOwnerId = new Map();
          pendingRunReset = true;
        },
        clear() {
          clearAppliedSurface();
        },
        dispose() {
          if (portDisposed) return;
          portDisposed = true;
          featureVisibilityObserver?.disconnect();
          surfaceRoot.removeEventListener("scroll", handleSurfaceScroll, { capture: true });
          clearAppliedSurface();
        },
      });
    },
    reconcileSemanticOwners,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const registered of registeredByOwnerId.values()) registered.unregister();
      registeredByOwnerId.clear();
      activeApplicationBySurfaceId.clear();
      selectedBySurfaceId.clear();
      listeners.clear();
    },
  });
}

function runtimeLayerOwnerKind(kind: DocumentTreeItem["kind"]): RuntimeLayerOwnerKind | null {
  if (kind === "region") return "region";
  if (kind === "layout-section") return "section";
  if (kind === "cell") return "cell";
  return null;
}

function ownerKindLabel(kind: RuntimeLayerOwnerKind): "Region" | "Section" | "Cell" {
  if (kind === "region") return "Region";
  if (kind === "section") return "Section";
  return "Cell";
}

function activationOutcome(
  kind: "already-visible" | "interrupted",
  relationship: SemanticActivationRequest["relationship"],
): SemanticActivationOutcome {
  return Object.freeze({
    kind,
    ownerId: relationship.ownerId,
    childId: relationship.childId,
  });
}

function unavailableOutcome(
  reason: "owner-unmounted" | "child-missing",
  relationship: SemanticActivationRequest["relationship"],
): SemanticActivationOutcome {
  return Object.freeze({
    kind: "unavailable",
    ownerId: relationship.ownerId,
    childId: relationship.childId,
    reason,
  });
}

function refusedHiddenLayerOutcome(
  relationship: SemanticActivationRequest["relationship"],
): SemanticActivationOutcome {
  return Object.freeze({
    kind: "refused",
    ownerId: relationship.ownerId,
    childId: relationship.childId,
    reason: "hidden-layer-ancestor",
  });
}

function resolveMountedLayers(surfaceRoot: HTMLElement): readonly MountedLayer[] {
  const mounted: MountedLayer[] = [];
  const seenLayerIds = new Set<EmbeddedNodeId>();
  for (const element of surfaceRoot.querySelectorAll<HTMLElement>('[data-node="layer"]')) {
    const layerId = EmbeddedNodeIdSchema.parse(element.getAttribute("data-layer-id"));
    const ownerId = EmbeddedNodeIdSchema.parse(
      element.getAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE),
    );
    if (seenLayerIds.has(layerId)) {
      throw new Error(`Runtime Surface contains duplicate mounted Layer "${layerId}".`);
    }
    seenLayerIds.add(layerId);
    mounted.push(Object.freeze({ element, layerId, ownerId, depth: elementDepth(element) }));
  }
  return mounted;
}

function assertMountedSelectionOwnership(
  mounted: readonly MountedLayer[],
  selected: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): void {
  const layersByOwnerId = new Map<EmbeddedNodeId, Set<EmbeddedNodeId>>();
  for (const { layerId, ownerId } of mounted) {
    const layers = layersByOwnerId.get(ownerId) ?? new Set<EmbeddedNodeId>();
    layers.add(layerId);
    layersByOwnerId.set(ownerId, layers);
  }
  for (const [ownerId, layerId] of selected) {
    const mountedLayers = layersByOwnerId.get(ownerId);
    // Feature-owned content may legitimately be unmounted. If any of an
    // owner's Layers are mounted, however, its selected Layer must be among them.
    if (mountedLayers && !mountedLayers.has(layerId)) {
      throw new Error(
        `Projected Layer "${layerId}" is not mounted beneath runtime owner "${ownerId}".`,
      );
    }
  }
}

function projectMountedLayers(
  mounted: readonly MountedLayer[],
  selected: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId | undefined>,
): void {
  const relevant = mounted.filter(({ ownerId }) => selected.has(ownerId));
  // Withhold every outgoing or otherwise non-selected composition before
  // any incoming composition becomes available.
  for (const layer of relevant) {
    if (selected.get(layer.ownerId) !== layer.layerId) setLayerActive(layer.element, false);
  }
  // DOM ancestry depth is the projection order for nested logical owners.
  for (const layer of [...relevant].sort((left, right) => left.depth - right.depth)) {
    if (selected.get(layer.ownerId) === layer.layerId) setLayerActive(layer.element, true);
  }
}

function mountedElementsUnchanged(
  surfaceRoot: HTMLElement,
  previousElements: readonly HTMLElement[] | null,
): boolean {
  if (previousElements === null) return false;
  const current = surfaceRoot.querySelectorAll<HTMLElement>('[data-node="layer"]');
  if (current.length !== previousElements.length) return false;
  for (let index = 0; index < current.length; index += 1) {
    if (current[index] !== previousElements[index]) return false;
  }
  return true;
}

function setLayerActive(element: HTMLElement, active: boolean): void {
  if (isLayerStateSynced(element, active)) return;
  if (!active) {
    const activeElement = element.ownerDocument.activeElement;
    if (activeElement instanceof HTMLElement && element.contains(activeElement)) {
      activeElement.blur();
    }
  }
  element.toggleAttribute("data-layer-active", active);
  element.setAttribute(PRESENTATION_LAYER_STATE_ATTRIBUTE, active ? "active" : "inactive");
  element.hidden = !active;
  element.toggleAttribute("inert", !active);
  if (active) element.removeAttribute("aria-hidden");
  else element.setAttribute("aria-hidden", "true");
}

function isLayerStateSynced(element: HTMLElement, active: boolean): boolean {
  return (
    element.hasAttribute("data-layer-active") === active &&
    element.getAttribute(PRESENTATION_LAYER_STATE_ATTRIBUTE) === (active ? "active" : "inactive") &&
    element.hidden === !active &&
    element.hasAttribute("inert") === !active &&
    (active ? !element.hasAttribute("aria-hidden") : element.getAttribute("aria-hidden") === "true")
  );
}

function elementDepth(element: HTMLElement): number {
  let depth = 0;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) depth += 1;
  return depth;
}

function hasEffectiveSelectionChange(
  prior: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | undefined,
  next: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): boolean {
  if ((prior?.size ?? 0) === 0 && next.size === 0) return false;
  return !sameSelection(prior, next);
}

function sameSelection(
  left: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | undefined,
  right: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): boolean {
  if (!left || left.size !== right.size) return false;
  for (const [ownerId, layerId] of right) {
    if (left.get(ownerId) !== layerId) return false;
  }
  return true;
}

function assertNotDisposed(disposed: boolean): void {
  if (disposed) throw new Error("Presentation Layer runtime has been disposed.");
}

function assertApplicationPortNotDisposed(disposed: boolean): void {
  if (disposed) throw new Error("Presentation Layer application port has been disposed.");
}

interface OutgoingFocusOwner {
  readonly ownerId: EmbeddedNodeId;
  readonly layerElement: HTMLElement;
}

const LOGICAL_LAYER_OWNER_SELECTOR =
  '[data-node="region"], [data-node="section"], [data-node="cell"]';
const NATIVELY_FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"]';

function buildVisibilityDescriptors(
  mounted: readonly MountedLayer[],
  surfaceRoot: HTMLElement,
): readonly PresentationLayerVisibilityDescriptor[] {
  const layerIdByElement = new Map<HTMLElement, EmbeddedNodeId>(
    mounted.map((layer) => [layer.element, layer.layerId] as const),
  );
  return mounted.map((layer) => {
    const ancestorLayerIds: EmbeddedNodeId[] = [];
    let ancestorFeatureHidden = false;
    let current = layer.element.parentElement;
    while (current && current !== surfaceRoot) {
      const ancestorLayerId = layerIdByElement.get(current);
      if (ancestorLayerId !== undefined) {
        ancestorLayerIds.push(ancestorLayerId);
      } else if (isElementHiddenByFeature(current)) {
        ancestorFeatureHidden = true;
      }
      current = current.parentElement;
    }
    return Object.freeze({
      ownerId: layer.ownerId,
      layerId: layer.layerId,
      ancestorLayerIds: Object.freeze(ancestorLayerIds),
      ancestorFeatureHidden,
      domActive:
        layer.element.getAttribute(PRESENTATION_LAYER_STATE_ATTRIBUTE) === "active" &&
        !layer.element.hidden,
    });
  });
}

function isElementHiddenByFeature(element: HTMLElement): boolean {
  if (element.hidden || element.style.display === "none") return true;
  const ownerWindow = element.ownerDocument.defaultView;
  if (!ownerWindow) return false;
  return ownerWindow.getComputedStyle(element).display === "none";
}

function isHiddenInSurface(element: HTMLElement, surfaceRoot: HTMLElement): boolean {
  let current: HTMLElement | null = element;
  while (current) {
    if (
      current.hidden ||
      current.getAttribute(PRESENTATION_LAYER_STATE_ATTRIBUTE) === "inactive" ||
      current.style.display === "none"
    ) {
      return true;
    }
    const ownerWindow = current.ownerDocument.defaultView;
    if (ownerWindow && ownerWindow.getComputedStyle(current).display === "none") {
      return true;
    }
    if (current === surfaceRoot) return false;
    current = current.parentElement;
  }
  return false;
}

/**
 * Resolves the existing Region, Section or Cell scroll container owning a Layer.
 * Never creates a new scrollbox and never crosses past the Layer's logical owner.
 */
function resolveOwnerScrollElement(
  layerElement: HTMLElement,
  surfaceRoot: HTMLElement,
): HTMLElement | null {
  let current = layerElement.parentElement;
  while (current && surfaceRoot.contains(current)) {
    if (current.matches(BOUNDED_SCROLL_VIEWPORT_SELECTOR)) return current;
    if (current.matches('[data-node="layer"]')) return null;
    if (current.matches(LOGICAL_LAYER_OWNER_SELECTOR)) return null;
    if (current === surfaceRoot) return null;
    current = current.parentElement;
  }
  return null;
}

function readScrollBounds(scrollElement: HTMLElement): PresentationLayerScrollBounds {
  return Object.freeze({
    scrollHeight: Math.max(0, scrollElement.scrollHeight),
    clientHeight: Math.max(0, scrollElement.clientHeight),
    scrollWidth: Math.max(0, scrollElement.scrollWidth),
    clientWidth: Math.max(0, scrollElement.clientWidth),
  });
}

function buildSurfaceLayerTopology(surfaceRoot: HTMLElement): SurfaceLayerTopology {
  const mounted = resolveMountedLayers(surfaceRoot);
  const mountedByLayerId = new Map<EmbeddedNodeId, MountedLayer>();
  const layerElements = new Set<HTMLElement>();
  for (const layer of mounted) {
    mountedByLayerId.set(layer.layerId, layer);
    layerElements.add(layer.element);
  }

  const featureAncestors = new Set<HTMLElement>();
  const ancestorInlineDisplay = new Map<HTMLElement, string>();
  const layersByScrollElement = new Map<HTMLElement, MountedLayer[]>();
  const scrollElementByLayerId = new Map<EmbeddedNodeId, HTMLElement>();

  for (const layer of mounted) {
    let current = layer.element.parentElement;
    while (current && current !== surfaceRoot) {
      if (!layerElements.has(current) && !featureAncestors.has(current)) {
        featureAncestors.add(current);
        ancestorInlineDisplay.set(current, current.style.display);
      }
      current = current.parentElement;
    }

    const scrollElement = resolveOwnerScrollElement(layer.element, surfaceRoot);
    if (scrollElement) {
      scrollElementByLayerId.set(layer.layerId, scrollElement);
      let owned = layersByScrollElement.get(scrollElement);
      if (!owned) {
        owned = [];
        layersByScrollElement.set(scrollElement, owned);
      }
      owned.push(layer);
    }
  }

  return Object.freeze({
    mounted,
    mountedByLayerId,
    featureAncestors,
    ancestorInlineDisplay,
    layersByScrollElement,
    scrollElementByLayerId,
  });
}

function containsLayerElement(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (node.matches('[data-node="layer"]')) return true;
  if (node.childElementCount === 0) return false;
  return node.querySelector('[data-node="layer"]') !== null;
}

function containsLayerOrScrollElement(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (node.matches('[data-node="layer"]') || node.matches(BOUNDED_SCROLL_VIEWPORT_SELECTOR)) {
    return true;
  }
  if (node.childElementCount === 0) return false;
  return node.querySelector(`[data-node="layer"], ${BOUNDED_SCROLL_VIEWPORT_SELECTOR}`) !== null;
}

function applyEnteringReadingPositions(
  topology: SurfaceLayerTopology,
  entering: readonly PresentationLayerOwnerEntry[],
  readingState: PresentationLayerReadingState,
  surfaceRoot: HTMLElement,
): void {
  if (entering.length === 0) return;
  for (const entry of entering) {
    const layer = topology.mountedByLayerId.get(entry.layerId);
    if (!layer || isHiddenInSurface(layer.element, surfaceRoot)) continue;
    const scrollElement = topology.scrollElementByLayerId.get(layer.layerId) ?? null;
    if (!scrollElement) continue;
    const outcome = readingState.resolveEntry(
      entry.ownerId,
      entry.layerId,
      readScrollBounds(scrollElement),
    );
    const target = outcome.kind === "first-entry" ? outcome.position : outcome.applied;
    scrollElement.scrollTop = target.scrollTop;
    scrollElement.scrollLeft = target.scrollLeft;
    syncBoundedScrollAffordance(scrollElement);
  }
}

function detectOutgoingFocusOwner(
  mounted: readonly MountedLayer[],
  selected: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
  surfaceRoot: HTMLElement,
): OutgoingFocusOwner | null {
  const activeElement = surfaceRoot.ownerDocument.activeElement;
  if (!(activeElement instanceof HTMLElement) || !surfaceRoot.contains(activeElement)) {
    return null;
  }

  let outermostOutgoing: MountedLayer | null = null;
  for (const layer of mounted) {
    if (!selected.has(layer.ownerId) || selected.get(layer.ownerId) === layer.layerId) continue;
    if (!layer.element.contains(activeElement)) continue;
    if (outermostOutgoing === null || layer.depth < outermostOutgoing.depth) {
      outermostOutgoing = layer;
    }
  }
  if (!outermostOutgoing) return null;
  return Object.freeze({
    ownerId: outermostOutgoing.ownerId,
    layerElement: outermostOutgoing.element,
  });
}

function handoffFocusAfterOutgoingDeactivation({
  outgoingFocusOwner,
  surfaceRoot,
  getPresentationFocusFallback,
  rememberProgrammaticTabIndex,
}: {
  readonly outgoingFocusOwner: OutgoingFocusOwner;
  readonly surfaceRoot: HTMLElement;
  readonly getPresentationFocusFallback?: (() => HTMLElement | null) | undefined;
  readonly rememberProgrammaticTabIndex: (element: HTMLElement) => void;
}): PresentationLayerFocusHandoffOutcome {
  const ownerCandidates = resolveStableOwnerFocusCandidates(outgoingFocusOwner, surfaceRoot);
  for (const candidate of ownerCandidates) {
    if (focusElementWithoutScroll(candidate, rememberProgrammaticTabIndex)) {
      return Object.freeze({
        kind: "handed-off-to-owner" as const,
        ownerId: outgoingFocusOwner.ownerId,
      });
    }
  }

  const presentationCandidates = resolvePresentationFocusCandidates(
    surfaceRoot,
    getPresentationFocusFallback,
  );
  for (const candidate of presentationCandidates) {
    if (focusElementWithoutScroll(candidate, rememberProgrammaticTabIndex)) {
      return Object.freeze({ kind: "handed-off-to-presentation" as const });
    }
  }

  return Object.freeze({
    kind: "no-focus-target-available" as const,
    ownerId: outgoingFocusOwner.ownerId,
  });
}

function resolveStableOwnerFocusCandidates(
  outgoingFocusOwner: OutgoingFocusOwner,
  surfaceRoot: HTMLElement,
): readonly HTMLElement[] {
  const candidates: HTMLElement[] = [];
  const addUnique = (element: HTMLElement | null): void => {
    if (element && !candidates.includes(element)) candidates.push(element);
  };

  let ownerElement: HTMLElement | null = null;
  let current = outgoingFocusOwner.layerElement.parentElement;
  while (current && surfaceRoot.contains(current)) {
    if (current.matches(LOGICAL_LAYER_OWNER_SELECTOR)) {
      ownerElement = current;
      break;
    }
    if (current === surfaceRoot) break;
    current = current.parentElement;
  }

  if (ownerElement?.dataset["node"] === "section") {
    const tabsPanel =
      outgoingFocusOwner.layerElement.closest<HTMLElement>(".sc-course-tabs__panel");
    if (tabsPanel && ownerElement.contains(tabsPanel)) addUnique(tabsPanel);

    const paginatedPanel = outgoingFocusOwner.layerElement.closest<HTMLElement>(
      ".sc-course-paginated__panel",
    );
    if (paginatedPanel && ownerElement.contains(paginatedPanel)) addUnique(paginatedPanel);

    const accordionPanel = outgoingFocusOwner.layerElement.closest<HTMLElement>(
      '[data-slot="accordion-section-panel"]',
    );
    if (accordionPanel && ownerElement.contains(accordionPanel)) addUnique(accordionPanel);

    const accordionTrigger = ownerElement.querySelector<HTMLElement>(
      "[data-scaffold-accordion-trigger]",
    );
    addUnique(accordionTrigger);
  }

  addUnique(ownerElement);
  return candidates;
}

function resolvePresentationFocusCandidates(
  surfaceRoot: HTMLElement,
  getPresentationFocusFallback?: () => HTMLElement | null,
): readonly HTMLElement[] {
  const candidates: HTMLElement[] = [];
  const addUnique = (element: HTMLElement | null): void => {
    if (element && !candidates.includes(element)) candidates.push(element);
  };

  addUnique(surfaceRoot);
  addUnique(getPresentationFocusFallback?.() ?? null);
  return candidates;
}

function focusElementWithoutScroll(
  candidate: HTMLElement,
  rememberProgrammaticTabIndex: (element: HTMLElement) => void,
): boolean {
  if (!candidate.isConnected || isElementHiddenOrInert(candidate)) return false;
  if (!candidate.hasAttribute("tabindex") && !candidate.matches(NATIVELY_FOCUSABLE_SELECTOR)) {
    rememberProgrammaticTabIndex(candidate);
    candidate.setAttribute("tabindex", "-1");
  }
  candidate.focus({ preventScroll: true });
  return candidate.ownerDocument.activeElement === candidate;
}

function isElementHiddenOrInert(element: HTMLElement): boolean {
  let current: HTMLElement | null = element;
  while (current) {
    if (
      current.hidden ||
      current.hasAttribute("inert") ||
      current.getAttribute(PRESENTATION_LAYER_STATE_ATTRIBUTE) === "inactive" ||
      current.style.display === "none"
    ) {
      return true;
    }
    const ownerWindow = current.ownerDocument.defaultView;
    if (ownerWindow) {
      const style = ownerWindow.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden") return true;
    }
    current = current.parentElement;
  }
  return false;
}
