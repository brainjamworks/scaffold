import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import type {
  DocumentItemActivation,
  DocumentTreeItem,
  DocumentTreeSnapshot,
} from "@/document/model/document-tree";
import {
  CELL_NODE_TYPE,
  LAYER_NODE_TYPE,
  REGION_NODE_TYPE,
  SECTION_NODE_TYPE,
} from "@/document/model/nodes/structural-node-types";
import type {
  MountedSemanticActivationBinding,
  SemanticActivationOutcome,
  SemanticActivationRequest,
} from "@/document/semantic-target-interaction";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import { isNodeSelectable } from "@/editor/selection/selection-transactions";

type LayerOwnerKind = Extract<DocumentItemActivation["ownerKind"], "region" | "cell" | "section">;

interface LayerOwnerRecord {
  readonly ownerId: EmbeddedNodeId;
  readonly ownerKind: LayerOwnerKind;
  readonly orderedLayerIds: readonly EmbeddedNodeId[];
}

interface PendingLayerActivation {
  readonly childId: EmbeddedNodeId;
  readonly viewRoot: HTMLElement;
  readonly check: () => void;
  readonly finish: (result: SemanticActivationOutcome) => void;
}

export interface AuthoringLayerStateSnapshot {
  readonly openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>;
}

export type OpenAuthoringLayerAncestorsResult =
  | {
      readonly kind: "opened";
      readonly targetId: EmbeddedNodeId;
      readonly openedLayerIds: readonly EmbeddedNodeId[];
    }
  | { readonly kind: "missing-target"; readonly targetId: EmbeddedNodeId };

export interface AuthoringLayerActivationRegistry {
  register(binding: MountedSemanticActivationBinding): () => void;
}

export interface CreateAuthoringLayerStateInput {
  readonly documentTree: DocumentTreeSnapshot;
  readonly activationRegistry: AuthoringLayerActivationRegistry;
}

export interface StageAuthoringLayerUpdateInput {
  readonly documentTree: DocumentTreeSnapshot;
  readonly reconcile: boolean;
  readonly openTargetId: EmbeddedNodeId | null;
}

export interface PreparedAuthoringLayerUpdate {
  commit(): (() => void) | null;
}

/** Editor-session authority for the composition opened for authoring in each logical owner. */
export class AuthoringLayerState {
  readonly #activationRegistry: AuthoringLayerActivationRegistry;
  readonly #listeners = new Set<() => void>();
  readonly #mountedViewCounts = new Map<HTMLElement, number>();
  readonly #pendingByOwnerId = new Map<EmbeddedNodeId, PendingLayerActivation>();
  readonly #unregisterByOwnerId = new Map<EmbeddedNodeId, () => void>();
  #owners = new Map<EmbeddedNodeId, LayerOwnerRecord>();
  #snapshot: AuthoringLayerStateSnapshot = createSnapshot(new Map());
  #notifiedSnapshot: AuthoringLayerStateSnapshot = this.#snapshot;
  #pendingActivationReconcile = false;
  #reconcileDepth = 0;
  #disposed = false;

  constructor({ documentTree, activationRegistry }: CreateAuthoringLayerStateInput) {
    this.#activationRegistry = activationRegistry;
    this.#reconcile(documentTree);
    this.#notifiedSnapshot = this.#snapshot;
    this.#pendingActivationReconcile = false;
  }

  readonly getSnapshot = (): AuthoringLayerStateSnapshot => this.#snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly subscribeMountedView = (root: HTMLElement, listener: () => void): (() => void) => {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    this.#mountedViewCounts.set(root, (this.#mountedViewCounts.get(root) ?? 0) + 1);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.#listeners.delete(listener);
      const remaining = (this.#mountedViewCounts.get(root) ?? 0) - 1;
      if (remaining > 0) {
        this.#mountedViewCounts.set(root, remaining);
        return;
      }
      this.#mountedViewCounts.delete(root);
      this.#settlePendingForUnmountedView(root);
    };
  };

  getOpenLayerId(ownerId: EmbeddedNodeId): EmbeddedNodeId | null {
    return this.#snapshot.openLayerByOwnerId.get(ownerId) ?? null;
  }

  isReconciling(): boolean {
    return this.#reconcileDepth > 0;
  }

  reconcile(documentTree: DocumentTreeSnapshot): void {
    if (this.#disposed) {
      throw new Error("Cannot reconcile authoring Layer state after disposal");
    }
    this.#reconcile(documentTree);
  }

  prepareUpdate(input: StageAuthoringLayerUpdateInput): PreparedAuthoringLayerUpdate | null {
    if (this.#disposed) {
      throw new Error("Cannot stage authoring Layer state after disposal");
    }
    if (!input.reconcile && input.openTargetId === null) return null;

    const prepared = this.#computeUpdate(input);
    return Object.freeze({
      commit: () => {
        if (this.#disposed) return null;
        this.#commitComputedUpdate(prepared);
        const hasSnapshotChange = !sameMap(
          this.#notifiedSnapshot.openLayerByOwnerId,
          this.#snapshot.openLayerByOwnerId,
        );
        if (!hasSnapshotChange && !this.#pendingActivationReconcile) return null;
        return () => {
          this.#flushPendingNotifications();
        };
      },
    });
  }

  stageUpdate(input: StageAuthoringLayerUpdateInput): (() => void) | null {
    return this.prepareUpdate(input)?.commit() ?? null;
  }

  openAncestorsForTarget(
    documentTree: DocumentTreeSnapshot,
    targetId: EmbeddedNodeId,
  ): OpenAuthoringLayerAncestorsResult {
    if (this.#disposed) {
      throw new Error("Cannot open authoring Layer ancestors after disposal");
    }
    if (!documentTree.itemById.has(targetId)) {
      return Object.freeze({ kind: "missing-target", targetId });
    }

    const { nextOpen, openedLayerIds } = computeOpenAncestors(
      documentTree,
      targetId,
      this.#owners,
      this.#snapshot.openLayerByOwnerId,
    );
    this.#replaceOpenLayers(nextOpen);

    return Object.freeze({
      kind: "opened",
      targetId,
      openedLayerIds: Object.freeze(openedLayerIds),
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#pendingActivationReconcile = false;
    this.#notifiedSnapshot = this.#snapshot;
    for (const [ownerId, pending] of [...this.#pendingByOwnerId]) {
      pending.finish(interruptedOutcome(ownerId, pending.childId));
    }
    this.#pendingByOwnerId.clear();
    this.#mountedViewCounts.clear();
    for (const unregister of this.#unregisterByOwnerId.values()) unregister();
    this.#unregisterByOwnerId.clear();
    this.#listeners.clear();
  }

  #reconcile(documentTree: DocumentTreeSnapshot): void {
    this.#reconcileDepth += 1;
    try {
      const prepared = this.#computeUpdate({
        documentTree,
        reconcile: true,
        openTargetId: null,
      });
      this.#commitComputedUpdate(prepared);
      this.#flushPendingNotifications();
    } finally {
      this.#reconcileDepth -= 1;
    }
  }

  #computeUpdate(input: StageAuthoringLayerUpdateInput): {
    readonly reconcile: boolean;
    readonly nextOwners: Map<EmbeddedNodeId, LayerOwnerRecord>;
    readonly nextOpen: Map<EmbeddedNodeId, EmbeddedNodeId>;
  } {
    let nextOwners = this.#owners;
    let nextOpen: Map<EmbeddedNodeId, EmbeddedNodeId>;

    if (input.reconcile) {
      nextOwners = collectLayerOwners(input.documentTree);
      for (const [ownerId, nextOwner] of nextOwners) {
        const previousOwner = this.#owners.get(ownerId);
        if (previousOwner && previousOwner.ownerKind !== nextOwner.ownerKind) {
          throw new Error(
            `Layer owner "${ownerId}" changed kind from "${previousOwner.ownerKind}" to "${nextOwner.ownerKind}".`,
          );
        }
      }

      nextOpen = new Map<EmbeddedNodeId, EmbeddedNodeId>();
      for (const [ownerId, nextOwner] of nextOwners) {
        const previousOwner = this.#owners.get(ownerId);
        const previousOpen = this.#snapshot.openLayerByOwnerId.get(ownerId);
        const openLayerId =
          previousOpen && nextOwner.orderedLayerIds.includes(previousOpen)
            ? previousOpen
            : previousOwner && previousOpen
              ? resolveDeletedLayerFallback(previousOwner, nextOwner, previousOpen)
              : nextOwner.orderedLayerIds[0];
        if (!openLayerId) {
          throw new Error(`Layer owner "${ownerId}" has no published Layers.`);
        }
        nextOpen.set(ownerId, openLayerId);
      }
    } else {
      nextOpen = new Map(this.#snapshot.openLayerByOwnerId);
    }

    if (input.openTargetId !== null && input.documentTree.itemById.has(input.openTargetId)) {
      const opened = computeOpenAncestors(
        input.documentTree,
        input.openTargetId,
        nextOwners,
        nextOpen,
      );
      nextOpen = opened.nextOpen;
    }

    return { reconcile: input.reconcile, nextOwners, nextOpen };
  }

  #commitComputedUpdate(prepared: {
    readonly reconcile: boolean;
    readonly nextOwners: Map<EmbeddedNodeId, LayerOwnerRecord>;
    readonly nextOpen: Map<EmbeddedNodeId, EmbeddedNodeId>;
  }): void {
    if (prepared.reconcile) {
      for (const [ownerId, unregister] of this.#unregisterByOwnerId) {
        if (prepared.nextOwners.has(ownerId)) continue;
        unregister();
        this.#unregisterByOwnerId.delete(ownerId);
      }
      this.#owners = prepared.nextOwners;
      for (const ownerId of prepared.nextOwners.keys()) {
        if (this.#unregisterByOwnerId.has(ownerId)) continue;
        const unregister = this.#activationRegistry.register(this.#createBinding(ownerId));
        this.#unregisterByOwnerId.set(ownerId, unregister);
      }
      this.#pendingActivationReconcile = true;
    }

    if (!sameMap(this.#snapshot.openLayerByOwnerId, prepared.nextOpen)) {
      this.#snapshot = createSnapshot(prepared.nextOpen);
      this.#pendingActivationReconcile = true;
    }
  }

  #createBinding(ownerId: EmbeddedNodeId): MountedSemanticActivationBinding {
    return Object.freeze({
      ownerId,
      activate: (request: SemanticActivationRequest) => this.#activate(ownerId, request),
    });
  }

  async #activate(
    registeredOwnerId: EmbeddedNodeId,
    request: SemanticActivationRequest,
  ): Promise<SemanticActivationOutcome> {
    const relationship = request.relationship;
    if (relationship.ownerId !== registeredOwnerId) {
      throw new Error(
        `Authoring Layer binding for "${registeredOwnerId}" received owner "${relationship.ownerId}".`,
      );
    }
    const owner = this.#owners.get(registeredOwnerId);
    if (!owner) {
      return unavailableOutcome(relationship.ownerId, relationship.childId, "owner-unmounted");
    }
    if (relationship.ownerKind !== owner.ownerKind) {
      throw new Error(
        `Layer activation owner "${registeredOwnerId}" expected kind "${owner.ownerKind}" but received "${relationship.ownerKind}".`,
      );
    }
    if (request.signal.aborted || this.#disposed) {
      return interruptedOutcome(relationship.ownerId, relationship.childId);
    }
    if (!owner.orderedLayerIds.includes(relationship.childId)) {
      return unavailableOutcome(relationship.ownerId, relationship.childId, "child-missing");
    }

    const alreadyOpen =
      this.#snapshot.openLayerByOwnerId.get(registeredOwnerId) === relationship.childId;
    if (!alreadyOpen && !isExplicitAuthoringOrigin(request.origin)) {
      return refusedOutcome(relationship.ownerId, relationship.childId, "hidden-layer-ancestor");
    }
    if (request.reachabilityOnly) {
      return alreadyOpen
        ? visibleOutcome("already-visible", relationship.ownerId, relationship.childId)
        : refusedOutcome(relationship.ownerId, relationship.childId, "hidden-layer-ancestor");
    }

    const previousPending = this.#pendingByOwnerId.get(registeredOwnerId);
    if (previousPending) {
      previousPending.finish(interruptedOutcome(registeredOwnerId, previousPending.childId));
    }

    const viewRoot = this.#currentMountedViewRoot();
    if (!viewRoot) {
      if (alreadyOpen) {
        return visibleOutcome("already-visible", relationship.ownerId, relationship.childId);
      }
      const nextOpen = new Map(this.#snapshot.openLayerByOwnerId);
      nextOpen.set(registeredOwnerId, relationship.childId);
      this.#replaceOpenLayers(nextOpen);
      return visibleOutcome("revealed", relationship.ownerId, relationship.childId);
    }

    const successKind = alreadyOpen ? "already-visible" : "revealed";
    if (
      alreadyOpen &&
      isAuthoringLayerCommittedVisible(viewRoot, registeredOwnerId, relationship.childId)
    ) {
      return visibleOutcome("already-visible", relationship.ownerId, relationship.childId);
    }

    return await this.#waitForCommittedVisibility({
      viewRoot,
      ownerId: registeredOwnerId,
      childId: relationship.childId,
      successKind,
      signal: request.signal,
      openLayer: alreadyOpen
        ? null
        : () => {
            const nextOpen = new Map(this.#snapshot.openLayerByOwnerId);
            nextOpen.set(registeredOwnerId, relationship.childId);
            this.#replaceOpenLayers(nextOpen);
          },
    });
  }

  #replaceOpenLayers(nextOpen: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>): void {
    if (!sameMap(this.#snapshot.openLayerByOwnerId, nextOpen)) {
      this.#snapshot = createSnapshot(nextOpen);
      this.#pendingActivationReconcile = true;
    }
    this.#flushPendingNotifications();
  }

  #flushPendingNotifications(): void {
    if (this.#disposed) return;
    const snapshotChanged = !sameMap(
      this.#notifiedSnapshot.openLayerByOwnerId,
      this.#snapshot.openLayerByOwnerId,
    );
    const shouldReconcilePending = this.#pendingActivationReconcile;
    if (!snapshotChanged && !shouldReconcilePending) return;

    this.#notifiedSnapshot = this.#snapshot;
    this.#pendingActivationReconcile = false;

    let firstError: unknown;
    let hasError = false;
    if (snapshotChanged) {
      for (const listener of [...this.#listeners]) {
        if (this.#disposed || !this.#listeners.has(listener)) continue;
        try {
          listener();
        } catch (error) {
          if (!hasError) {
            hasError = true;
            firstError = error;
          }
        }
      }
    }
    if (!this.#disposed) {
      try {
        this.#reconcilePendingActivations();
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
      }
    }
    if (hasError) throw firstError;
  }

  #currentMountedViewRoot(): HTMLElement | null {
    let fallback: HTMLElement | null = null;
    for (const root of this.#mountedViewCounts.keys()) {
      if (root.isConnected) return root;
      fallback = root;
    }
    return fallback;
  }

  #settlePendingForUnmountedView(unmountedRoot: HTMLElement): void {
    for (const [ownerId, pending] of [...this.#pendingByOwnerId]) {
      if (pending.viewRoot !== unmountedRoot) continue;
      pending.finish(unavailableOutcome(ownerId, pending.childId, "owner-unmounted"));
    }
  }

  #reconcilePendingActivations(): void {
    for (const [ownerId, pending] of [...this.#pendingByOwnerId]) {
      if (this.#disposed) {
        pending.finish(interruptedOutcome(ownerId, pending.childId));
        continue;
      }
      if (!this.#mountedViewCounts.has(pending.viewRoot)) {
        pending.finish(unavailableOutcome(ownerId, pending.childId, "owner-unmounted"));
        continue;
      }
      const owner = this.#owners.get(ownerId);
      if (!owner) {
        pending.finish(unavailableOutcome(ownerId, pending.childId, "owner-unmounted"));
        continue;
      }
      if (!owner.orderedLayerIds.includes(pending.childId)) {
        pending.finish(unavailableOutcome(ownerId, pending.childId, "child-missing"));
        continue;
      }
      if (this.#snapshot.openLayerByOwnerId.get(ownerId) !== pending.childId) {
        pending.finish(interruptedOutcome(ownerId, pending.childId));
        continue;
      }
      pending.check();
    }
  }

  #waitForCommittedVisibility({
    viewRoot,
    ownerId,
    childId,
    successKind,
    signal,
    openLayer,
  }: {
    readonly viewRoot: HTMLElement;
    readonly ownerId: EmbeddedNodeId;
    readonly childId: EmbeddedNodeId;
    readonly successKind: "already-visible" | "revealed";
    readonly signal: AbortSignal;
    readonly openLayer: (() => void) | null;
  }): Promise<SemanticActivationOutcome> {
    const MutationObserverConstructor = viewRoot.ownerDocument.defaultView?.MutationObserver;
    if (!MutationObserverConstructor) {
      openLayer?.();
      if (signal.aborted || this.#disposed) {
        return Promise.resolve(interruptedOutcome(ownerId, childId));
      }
      return Promise.resolve(
        isAuthoringLayerCommittedVisible(viewRoot, ownerId, childId)
          ? visibleOutcome(successKind, ownerId, childId)
          : unavailableOutcome(ownerId, childId, "temporarily-unavailable"),
      );
    }

    return new Promise<SemanticActivationOutcome>((resolve, reject) => {
      let settled = false;
      let opening = false;
      const observer = new MutationObserverConstructor(() => check());
      const cleanup = (): void => {
        observer.disconnect();
        signal.removeEventListener("abort", handleAbort);
        if (this.#pendingByOwnerId.get(ownerId)?.finish === finish) {
          this.#pendingByOwnerId.delete(ownerId);
        }
      };
      const finish = (result: SemanticActivationOutcome): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };
      const handleAbort = () => finish(interruptedOutcome(ownerId, childId));
      const check = (): void => {
        if (settled || opening) return;
        if (this.#disposed || signal.aborted) {
          finish(interruptedOutcome(ownerId, childId));
          return;
        }
        if (!this.#mountedViewCounts.has(viewRoot)) {
          finish(unavailableOutcome(ownerId, childId, "owner-unmounted"));
          return;
        }
        const currentOwner = this.#owners.get(ownerId);
        if (!currentOwner) {
          finish(unavailableOutcome(ownerId, childId, "owner-unmounted"));
          return;
        }
        if (!currentOwner.orderedLayerIds.includes(childId)) {
          finish(unavailableOutcome(ownerId, childId, "child-missing"));
          return;
        }
        if (this.#snapshot.openLayerByOwnerId.get(ownerId) !== childId) {
          finish(interruptedOutcome(ownerId, childId));
          return;
        }
        if (isAuthoringLayerCommittedVisible(viewRoot, ownerId, childId)) {
          finish(visibleOutcome(successKind, ownerId, childId));
        }
      };

      this.#pendingByOwnerId.set(ownerId, { childId, viewRoot, finish, check });
      observer.observe(viewRoot, {
        attributeFilter: [
          "aria-hidden",
          "class",
          "data-layer-active",
          "data-layer-id",
          "data-layer-owner-id",
          "data-layer-state",
          "data-presentation-availability",
          "data-state",
          "hidden",
          "inert",
          "style",
        ],
        attributes: true,
        childList: true,
        subtree: true,
      });
      signal.addEventListener("abort", handleAbort, { once: true });
      if (signal.aborted || this.#disposed) {
        finish(interruptedOutcome(ownerId, childId));
        return;
      }
      opening = true;
      try {
        openLayer?.();
      } catch (error) {
        opening = false;
        if (!settled) {
          settled = true;
          cleanup();
          reject(error);
        }
        return;
      }
      opening = false;
      check();
    });
  }
}

function computeOpenAncestors(
  documentTree: DocumentTreeSnapshot,
  targetId: EmbeddedNodeId,
  owners: ReadonlyMap<EmbeddedNodeId, LayerOwnerRecord>,
  currentOpen: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): {
  readonly nextOpen: Map<EmbeddedNodeId, EmbeddedNodeId>;
  readonly openedLayerIds: readonly EmbeddedNodeId[];
} {
  const layers: EmbeddedNodeId[] = [];
  let candidate: EmbeddedNodeId | null = targetId;
  while (candidate) {
    const item = documentTree.itemById.get(candidate);
    if (!item) {
      throw new Error(`Document Tree ancestry contains missing item "${candidate}".`);
    }
    if (item.kind === "layer") layers.push(item.id);
    candidate = documentTree.parentById.get(candidate) ?? null;
  }

  const nextOpen = new Map(currentOpen);
  const openedLayerIds: EmbeddedNodeId[] = [];
  for (const layerId of layers.reverse()) {
    const ownerId = documentTree.parentById.get(layerId);
    if (!ownerId) throw new Error(`Layer "${layerId}" has no logical owner in Document Tree.`);
    const owner = owners.get(ownerId);
    if (!owner || !owner.orderedLayerIds.includes(layerId)) {
      throw new Error(`Layer "${layerId}" is not owned by "${ownerId}" in authoring state.`);
    }
    if (nextOpen.get(ownerId) === layerId) continue;
    nextOpen.set(ownerId, layerId);
    openedLayerIds.push(layerId);
  }
  return { nextOpen, openedLayerIds };
}

function collectLayerOwners(
  documentTree: DocumentTreeSnapshot,
): Map<EmbeddedNodeId, LayerOwnerRecord> {
  const owners = new Map<EmbeddedNodeId, LayerOwnerRecord>();
  const visit = (item: DocumentTreeItem): void => {
    const ownerKind = treeOwnerKind(item);
    if (ownerKind) {
      const orderedLayerIds = item.children
        .filter((child) => child.kind === "layer")
        .map((child) => child.id);
      if (orderedLayerIds.length > 0) {
        owners.set(
          item.id,
          Object.freeze({
            ownerId: item.id,
            ownerKind,
            orderedLayerIds: Object.freeze(orderedLayerIds),
          }),
        );
      }
    }
    for (const child of item.children) visit(child);
  };
  for (const root of documentTree.roots) visit(root);
  return owners;
}

function treeOwnerKind(item: DocumentTreeItem): LayerOwnerKind | null {
  if (item.kind === "region") return "region";
  if (item.kind === "cell") return "cell";
  if (item.kind === "layout-section") return "section";
  return null;
}

function resolveDeletedLayerFallback(
  previousOwner: LayerOwnerRecord,
  nextOwner: LayerOwnerRecord,
  deletedLayerId: EmbeddedNodeId,
): EmbeddedNodeId | undefined {
  const deletedIndex = previousOwner.orderedLayerIds.indexOf(deletedLayerId);
  if (deletedIndex < 0) return nextOwner.orderedLayerIds[0];
  const surviving = new Set(nextOwner.orderedLayerIds);
  for (let index = deletedIndex - 1; index >= 0; index -= 1) {
    const candidate = previousOwner.orderedLayerIds[index];
    if (candidate && surviving.has(candidate)) return candidate;
  }
  for (let index = deletedIndex + 1; index < previousOwner.orderedLayerIds.length; index += 1) {
    const candidate = previousOwner.orderedLayerIds[index];
    if (candidate && surviving.has(candidate)) return candidate;
  }
  return nextOwner.orderedLayerIds[0];
}

function isExplicitAuthoringOrigin(origin: SemanticActivationRequest["origin"]): boolean {
  return origin === "document-outline" || origin === "presentation-timeline";
}

function sameMap(
  left: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
  right: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    if (right.get(key) !== value) return false;
  }
  return true;
}

function createSnapshot(
  openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
): AuthoringLayerStateSnapshot {
  return Object.freeze({ openLayerByOwnerId: new Map(openLayerByOwnerId) });
}

function visibleOutcome(
  kind: "already-visible" | "revealed",
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
): SemanticActivationOutcome {
  return Object.freeze({ kind, ownerId, childId });
}

function interruptedOutcome(
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
): SemanticActivationOutcome {
  return Object.freeze({ kind: "interrupted", ownerId, childId });
}

function refusedOutcome(
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
  reason: "hidden-layer-ancestor",
): SemanticActivationOutcome {
  return Object.freeze({ kind: "refused", ownerId, childId, reason });
}

function unavailableOutcome(
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
  reason: "owner-unmounted" | "child-missing" | "temporarily-unavailable",
): SemanticActivationOutcome {
  return Object.freeze({ kind: "unavailable", ownerId, childId, reason });
}

function isAuthoringLayerCommittedVisible(
  root: HTMLElement,
  ownerId: EmbeddedNodeId,
  layerId: EmbeddedNodeId,
): boolean {
  const ownerWindow = root.ownerDocument.defaultView;
  if (!ownerWindow) return false;
  const ownerLayers = Array.from(root.querySelectorAll<HTMLElement>('[data-node="layer"]')).filter(
    (candidate) => candidate.getAttribute("data-layer-owner-id") === ownerId,
  );
  let targetElement: HTMLElement | null = null;
  for (const candidate of ownerLayers) {
    const candidateId = candidate.getAttribute("data-layer-id");
    if (candidateId === layerId) {
      if (targetElement) return false;
      targetElement = candidate;
      continue;
    }
    if (!isCommittedInactiveLayerElement(candidate)) return false;
  }
  if (!targetElement || !(targetElement instanceof ownerWindow.HTMLElement)) return false;
  if (!isCommittedActiveLayerElement(targetElement)) return false;

  let current: HTMLElement | null = targetElement;
  while (current) {
    const isPresentationWithheld =
      current.getAttribute("data-presentation-availability") === "withheld";
    if (
      current.hidden ||
      current.hasAttribute("hidden") ||
      (!isPresentationWithheld && current.getAttribute("aria-hidden") === "true")
    ) {
      return false;
    }
    const style = ownerWindow.getComputedStyle(current);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    ) {
      return false;
    }
    if (current === root) return true;
    current = current.parentElement;
  }
  return false;
}

function isCommittedActiveLayerElement(element: HTMLElement): boolean {
  return (
    element.getAttribute("data-layer-state") === "active" &&
    element.hasAttribute("data-layer-active") &&
    !element.hidden &&
    !element.hasAttribute("hidden") &&
    !element.hasAttribute("inert") &&
    element.inert !== true &&
    element.getAttribute("aria-hidden") !== "true"
  );
}

function isCommittedInactiveLayerElement(element: HTMLElement): boolean {
  return (
    element.getAttribute("data-layer-state") === "inactive" &&
    !element.hasAttribute("data-layer-active") &&
    (element.hidden || element.hasAttribute("hidden")) &&
    element.getAttribute("aria-hidden") === "true"
  );
}

export interface FindFirstOpenLayerTextPosInput {
  readonly doc: ProseMirrorNode;
  readonly node: ProseMirrorNode;
  readonly pos: number;
  readonly openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | null;
  readonly layoutDefinitions: LayoutRegistry | null;
}

/**
 * Finds the first editable textblock position inside `node` while descending
 * only into the currently open Layer of every logical owner (including Layout
 * Sections whose physical composition slot is a declared child node).
 */
export function findFirstOpenLayerTextPos(input: FindFirstOpenLayerTextPosInput): number | null {
  return findFirstOpenLayerTextPosInternal(
    input.doc,
    input.node,
    input.pos,
    input.openLayerByOwnerId,
    input.layoutDefinitions,
    null,
  );
}

/**
 * Finds the first selectable non-root node position inside `node` while
 * descending only into the currently open Layer of every logical owner.
 */
export function findFirstOpenLayerSelectableNodePos(
  input: FindFirstOpenLayerTextPosInput,
): number | null {
  return findFirstOpenLayerSelectableNodePosInternal(
    input.doc,
    input.node,
    input.pos,
    input.openLayerByOwnerId,
    input.layoutDefinitions,
    null,
    true,
  );
}

function findFirstOpenLayerTextPosInternal(
  doc: ProseMirrorNode,
  node: ProseMirrorNode,
  pos: number,
  openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | null,
  layoutDefinitions: LayoutRegistry | null,
  inheritedOpenLayerId: EmbeddedNodeId | null,
): number | null {
  if (node.isTextblock) return pos + 1;
  if (node.isLeaf || node.isAtom) return null;

  const slotOpenState = openLayerByOwnerId
    ? resolveSlotOpenLayerState(
        doc,
        node,
        pos,
        openLayerByOwnerId,
        layoutDefinitions,
        inheritedOpenLayerId,
      )
    : EMPTY_SLOT_OPEN_LAYER_STATE;

  let offset = pos + 1;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    const childPos = offset;
    offset += child.nodeSize;
    if (
      child.type.name === LAYER_NODE_TYPE &&
      slotOpenState.directLayerId !== null &&
      child.attrs["id"] !== slotOpenState.directLayerId
    ) {
      continue;
    }
    const nextInheritedOpenLayerId =
      slotOpenState.childSlotNodeType !== null &&
      child.type.name === slotOpenState.childSlotNodeType
        ? slotOpenState.childSlotLayerId
        : null;
    const found = findFirstOpenLayerTextPosInternal(
      doc,
      child,
      childPos,
      openLayerByOwnerId,
      layoutDefinitions,
      nextInheritedOpenLayerId,
    );
    if (found !== null) return found;
  }
  return null;
}

function findFirstOpenLayerSelectableNodePosInternal(
  doc: ProseMirrorNode,
  node: ProseMirrorNode,
  pos: number,
  openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | null,
  layoutDefinitions: LayoutRegistry | null,
  inheritedOpenLayerId: EmbeddedNodeId | null,
  isRoot: boolean,
): number | null {
  if (!isRoot && isNodeSelectable(node)) return pos;
  if (node.isLeaf || node.isAtom) return null;

  const slotOpenState = openLayerByOwnerId
    ? resolveSlotOpenLayerState(
        doc,
        node,
        pos,
        openLayerByOwnerId,
        layoutDefinitions,
        inheritedOpenLayerId,
      )
    : EMPTY_SLOT_OPEN_LAYER_STATE;

  let offset = pos + 1;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    const childPos = offset;
    offset += child.nodeSize;
    if (
      child.type.name === LAYER_NODE_TYPE &&
      slotOpenState.directLayerId !== null &&
      child.attrs["id"] !== slotOpenState.directLayerId
    ) {
      continue;
    }
    const nextInheritedOpenLayerId =
      slotOpenState.childSlotNodeType !== null &&
      child.type.name === slotOpenState.childSlotNodeType
        ? slotOpenState.childSlotLayerId
        : null;
    const found = findFirstOpenLayerSelectableNodePosInternal(
      doc,
      child,
      childPos,
      openLayerByOwnerId,
      layoutDefinitions,
      nextInheritedOpenLayerId,
      false,
    );
    if (found !== null) return found;
  }
  return null;
}

interface SlotOpenLayerState {
  readonly directLayerId: EmbeddedNodeId | null;
  readonly childSlotNodeType: string | null;
  readonly childSlotLayerId: EmbeddedNodeId | null;
}

const EMPTY_SLOT_OPEN_LAYER_STATE: SlotOpenLayerState = Object.freeze({
  directLayerId: null,
  childSlotNodeType: null,
  childSlotLayerId: null,
});

function resolveSlotOpenLayerState(
  doc: ProseMirrorNode,
  node: ProseMirrorNode,
  pos: number,
  openLayerByOwnerId: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>,
  layoutDefinitions: LayoutRegistry | null,
  inheritedOpenLayerId: EmbeddedNodeId | null,
): SlotOpenLayerState {
  if (node.type.name === SECTION_NODE_TYPE) {
    const ownerId = readStableNodeId(node);
    const openLayerId = ownerId ? (openLayerByOwnerId.get(ownerId) ?? null) : null;
    const $pos = doc.resolve(pos);
    const parentLayout = $pos.parent;
    const compositionSlot =
      parentLayout.type.name === "layout"
        ? layoutDefinitions?.getForNode(parentLayout)?.section?.compositionSlot
        : undefined;
    if (compositionSlot?.kind === "child") {
      return {
        directLayerId: null,
        childSlotNodeType: compositionSlot.nodeType,
        childSlotLayerId: openLayerId,
      };
    }
    return {
      directLayerId: openLayerId,
      childSlotNodeType: null,
      childSlotLayerId: null,
    };
  }

  if (node.type.name === REGION_NODE_TYPE || node.type.name === CELL_NODE_TYPE) {
    const ownerId = readStableNodeId(node);
    return {
      directLayerId: ownerId ? (openLayerByOwnerId.get(ownerId) ?? null) : null,
      childSlotNodeType: null,
      childSlotLayerId: null,
    };
  }

  if (inheritedOpenLayerId !== null) {
    return {
      directLayerId: inheritedOpenLayerId,
      childSlotNodeType: null,
      childSlotLayerId: null,
    };
  }

  const $pos = doc.resolve(pos);
  if ($pos.depth >= 2 && $pos.parent.type.name === SECTION_NODE_TYPE) {
    const grandParent = $pos.node($pos.depth - 1);
    if (grandParent.type.name === "layout") {
      const compositionSlot = layoutDefinitions?.getForNode(grandParent)?.section?.compositionSlot;
      if (compositionSlot?.kind === "child" && compositionSlot.nodeType === node.type.name) {
        const logicalOwnerId = readStableNodeId($pos.parent);
        return {
          directLayerId: logicalOwnerId ? (openLayerByOwnerId.get(logicalOwnerId) ?? null) : null,
          childSlotNodeType: null,
          childSlotLayerId: null,
        };
      }
    }
  }

  return EMPTY_SLOT_OPEN_LAYER_STATE;
}

function readStableNodeId(node: ProseMirrorNode): EmbeddedNodeId | null {
  const parsed = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
  return parsed.success ? parsed.data : null;
}
