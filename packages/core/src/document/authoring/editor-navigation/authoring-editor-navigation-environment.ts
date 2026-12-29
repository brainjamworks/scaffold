import type { EditorState, Transaction } from "@tiptap/pm/state";

import { tryGetScaffoldCapabilitiesForState } from "@/composition/extensions/scaffold-capabilities-storage";
import { documentAuthoringPluginKey } from "@/document/authoring/document-authoring-storage";
import { findFirstOpenLayerTextPos } from "@/document/authoring/layers/authoring-layer-state";
import type { DocumentTreeSnapshot, DocumentItemLocation } from "@/document/model/document-tree";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import { BOUNDED_SCROLL_VIEWPORT_SELECTOR } from "@/editor/bounded-containers/view/bounded-scroll";
import { createInteractionTargetActivationTransaction } from "@/editor/interactions/targets/prosemirror/activation/interaction-activation-dispatch";
import {
  createAuthoringInteractionNavigationTransaction,
  resolveAuthoringInteractionNavigationFrame,
  resolveAuthoringInteractionNavigationTarget,
  type AuthoringInteractionNavigationTarget,
} from "@/editor/interactions/targets/prosemirror/activation/interaction-navigation";

import type {
  EditorNavigationEnvironment,
  EditorNavigationScrollFailure,
} from "./editor-navigation";

const CONTAINED_EDITOR_SHELL_SELECTOR = '.sc-editor-shell[data-scroll-model="contained"]';
const NO_MOTION_STABLE_FRAMES = 6;

interface AuthoringEditorNavigationView {
  readonly dom: HTMLElement;
  readonly state: EditorState;
}

export interface CreateAuthoringEditorNavigationEnvironmentInput {
  readonly blockDefinitions: BlockDefinitionLookup;
  readonly layoutDefinitions?: LayoutRegistry;
  readonly getDocumentTree: () => DocumentTreeSnapshot;
  readonly root: HTMLElement;
  readonly view: AuthoringEditorNavigationView;
}

export function createAuthoringEditorNavigationEnvironment({
  blockDefinitions,
  layoutDefinitions,
  getDocumentTree,
  root,
  view,
}: CreateAuthoringEditorNavigationEnvironmentInput): EditorNavigationEnvironment {
  const resolveTarget = (location: DocumentItemLocation) =>
    resolveAuthoringInteractionNavigationTarget(
      view.state,
      { id: location.id, nodeType: location.nodeType, pos: location.from },
      blockDefinitions,
    );

  const resolveCurrentFrame = (
    location: DocumentItemLocation,
  ): { element: HTMLElement } | EditorNavigationScrollFailure => {
    const target = resolveTarget(location);
    if (!target) return { kind: "target-unavailable", id: location.id };
    const element = resolveAuthoringInteractionNavigationFrame(root, target);
    if (!element || !root.contains(element) || !view.dom.contains(element)) {
      return { kind: "frame-missing", id: location.id };
    }
    const ownerWindow = root.ownerDocument.defaultView;
    if (!ownerWindow || !(element instanceof ownerWindow.HTMLElement)) {
      return { kind: "frame-missing", id: location.id };
    }
    return { element };
  };

  let scrollToken = 0;
  let activeScrollCancel: (() => void) | null = null;
  const cancelPendingScroll = (): void => {
    scrollToken += 1;
    const cancel = activeScrollCancel;
    activeScrollCancel = null;
    cancel?.();
  };
  const setActiveScrollCancel = (token: number, cancel: (() => void) | null): void => {
    if (token !== scrollToken) return;
    activeScrollCancel = cancel;
  };

  const resolveVisibleTarget = (location: DocumentItemLocation) => {
    const frame = resolveCurrentFrame(location);
    if ("kind" in frame) return frame;
    if (
      isInsideHiddenLayer(frame.element, view.dom) ||
      hasUncommittedLocationLayer(view.state, view.dom, location)
    ) {
      return { kind: "layer-hidden", id: location.id } as const;
    }
    const descendant = resolveDescendantTargetElement(frame.element, location, root);
    if (descendant) {
      if (isInsideHiddenLayer(descendant, view.dom)) {
        return { kind: "layer-hidden", id: location.id } as const;
      }
      const rect = descendant.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return { element: descendant };
    }
    return frame;
  };

  return {
    createActivationTransaction(location): Transaction | null {
      const target = resolveTarget(location);
      if (!target) return null;
      if (target.activation === "structural" && target.target) {
        const effectiveLayoutDefinitions =
          layoutDefinitions ??
          tryGetScaffoldCapabilitiesForState(view.state)?.layouts.registry ??
          null;
        const preferredPos = resolvePreferredStructuralSelectionPos(
          view.state,
          location,
          target,
          effectiveLayoutDefinitions,
        );
        return createInteractionTargetActivationTransaction(
          view.state,
          target.target,
          target.activation,
          ...(preferredPos !== null ? [{ preferredPos }] : []),
        );
      }
      return createAuthoringInteractionNavigationTransaction(view.state, target);
    },

    async presentSurface(surfaceId) {
      const location = getDocumentTree().locationById.get(surfaceId);
      if (
        !location ||
        (location.nodeType !== "surface" && location.nodeType !== "unavailable_surface")
      ) {
        throw new Error(`Editor navigation Surface "${surfaceId}" is unavailable`);
      }
      const frame = resolveCurrentFrame(location);
      if ("kind" in frame) {
        const reason = frame.kind === "target-unavailable" ? "unavailable" : "not rendered";
        throw new Error(`Editor navigation target "${location.id}" is ${reason}`);
      }
    },

    cancelPendingScroll,

    async bringIntoView(location, behavior) {
      cancelPendingScroll();
      const token = scrollToken;
      const wasConnected = root.isConnected;
      const isActive = (): boolean =>
        token === scrollToken && (!wasConnected || (root.isConnected && view.dom.isConnected));
      const onCancelChange = (cancel: (() => void) | null): void => {
        setActiveScrollCancel(token, cancel);
      };

      const interrupted = { kind: "interrupted", id: location.id } as const;
      const initialTarget = resolveVisibleTarget(location);
      if ("kind" in initialTarget) return initialTarget;
      const scrolledOwners = new Set<HTMLElement>();
      for (const boundedViewport of boundedScrollAncestors(initialTarget.element, root)) {
        if (!isActive()) return interrupted;
        const current = resolveVisibleTarget(location);
        if ("kind" in current) return current;
        if (!boundedViewport.contains(current.element)) return interrupted;
        await scrollElementWithinOwner(current.element, boundedViewport, behavior, onCancelChange);
        scrolledOwners.add(boundedViewport);
      }

      if (!isActive()) return interrupted;
      const current = resolveVisibleTarget(location);
      if ("kind" in current) return current;
      const containedShell = current.element.closest<HTMLElement>(CONTAINED_EDITOR_SHELL_SELECTOR);
      if (containedShell) {
        if (!scrolledOwners.has(containedShell)) {
          await scrollElementWithinOwner(current.element, containedShell, behavior, onCancelChange);
        }
      } else {
        await scrollElementWithinWindow(
          current.element,
          root.ownerDocument.defaultView,
          behavior,
          onCancelChange,
        );
      }

      if (!isActive()) return interrupted;
      const finalTarget = resolveVisibleTarget(location);
      if ("kind" in finalTarget) return finalTarget;
    },
  };
}

function resolveDescendantTargetElement(
  frame: HTMLElement,
  location: DocumentItemLocation,
  root: HTMLElement,
): HTMLElement | null {
  if (frame.getAttribute("data-id") === location.id) return null;
  const ownerWindow = root.ownerDocument.defaultView;
  if (!ownerWindow) return null;
  for (const candidate of frame.querySelectorAll("[data-id]")) {
    if (
      candidate.getAttribute("data-id") === location.id &&
      candidate instanceof ownerWindow.HTMLElement
    ) {
      return candidate;
    }
  }
  return null;
}

function isInsideHiddenLayer(target: HTMLElement, viewRoot: HTMLElement): boolean {
  let current: HTMLElement | null = target;
  while (current) {
    if (current.getAttribute("data-node") === "layer" && isInactiveLayerElement(current)) {
      return true;
    }
    if (current === viewRoot) break;
    current = current.parentElement;
  }
  return false;
}

function hasUncommittedLocationLayer(
  state: EditorState,
  viewRoot: HTMLElement,
  location: DocumentItemLocation,
): boolean {
  if (location.from < 0 || location.from > state.doc.content.size) return false;
  const layerIds: string[] = [];
  const directNode = state.doc.nodeAt(location.from);
  if (directNode?.type.name === "layer" && typeof directNode.attrs["id"] === "string") {
    layerIds.push(directNode.attrs["id"]);
  }
  const $pos = state.doc.resolve(location.from);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === "layer" && typeof ancestor.attrs["id"] === "string") {
      layerIds.push(ancestor.attrs["id"]);
    }
  }
  if (layerIds.length === 0) return false;

  const layerElementsById = new Map<string, HTMLElement>();
  for (const element of viewRoot.querySelectorAll<HTMLElement>('[data-node="layer"]')) {
    const layerId = element.getAttribute("data-layer-id");
    if (layerId) layerElementsById.set(layerId, element);
  }
  for (const layerId of layerIds) {
    const layerElement = layerElementsById.get(layerId);
    if (!layerElement || isInactiveLayerElement(layerElement)) return true;
  }
  return false;
}

function isInactiveLayerElement(element: HTMLElement): boolean {
  return (
    element.hidden !== false ||
    element.hasAttribute("hidden") ||
    element.getAttribute("data-layer-state") !== "active"
  );
}

function resolvePreferredStructuralSelectionPos(
  state: EditorState,
  location: DocumentItemLocation,
  target: AuthoringInteractionNavigationTarget,
  layoutDefinitions: LayoutRegistry | null,
): number | null {
  const targetFrom = target.pos;
  const targetTo = target.pos + target.nodeSize;
  const openLayerByOwnerId =
    documentAuthoringPluginKey.getState(state)?.editorNavigation.authoringLayers.getSnapshot()
      .openLayerByOwnerId ?? null;

  if (location.from >= targetFrom && location.from < targetTo) {
    const locationNode = state.doc.nodeAt(location.from);
    if (locationNode) {
      const openPos = findFirstOpenLayerTextPos({
        doc: state.doc,
        node: locationNode,
        pos: location.from,
        openLayerByOwnerId,
        layoutDefinitions,
      });
      if (openPos !== null && openPos > targetFrom && openPos < targetTo) {
        return openPos;
      }
    }
  }

  const candidate =
    location.selectionTarget.kind === "text"
      ? location.selectionTarget.from
      : location.selectionTarget.pos;
  return candidate > targetFrom && candidate < targetTo ? candidate : null;
}

function boundedScrollAncestors(target: HTMLElement, root: HTMLElement): HTMLElement[] {
  const owners: HTMLElement[] = [];
  let candidate = target.parentElement;
  while (candidate && root.contains(candidate)) {
    if (candidate.matches(BOUNDED_SCROLL_VIEWPORT_SELECTOR)) owners.push(candidate);
    if (candidate === root) break;
    candidate = candidate.parentElement;
  }
  return owners;
}

async function scrollElementWithinOwner(
  target: HTMLElement,
  owner: HTMLElement,
  behavior: "instant" | "smooth",
  onCancelChange: (cancel: (() => void) | null) => void,
): Promise<void> {
  const delta = scrollDelta(target.getBoundingClientRect(), owner.getBoundingClientRect());
  if (delta.left === 0 && delta.top === 0) return;
  await scrollByAndWait(owner, delta, behavior, onCancelChange);
}

async function scrollElementWithinWindow(
  target: HTMLElement,
  ownerWindow: Window | null,
  behavior: "instant" | "smooth",
  onCancelChange: (cancel: (() => void) | null) => void,
): Promise<void> {
  if (!ownerWindow) throw new Error("Editor navigation page scroll owner is unavailable");
  const viewport = {
    bottom: ownerWindow.innerHeight,
    left: 0,
    right: ownerWindow.innerWidth,
    top: 0,
  };
  const delta = scrollDelta(target.getBoundingClientRect(), viewport);
  if (delta.left === 0 && delta.top === 0) return;
  await scrollByAndWait(ownerWindow, delta, behavior, onCancelChange);
}

async function scrollByAndWait(
  owner: HTMLElement | Window,
  delta: { readonly left: number; readonly top: number },
  behavior: "instant" | "smooth",
  onCancelChange: (cancel: (() => void) | null) => void,
): Promise<void> {
  const expected = expectedScrollPosition(owner, delta);
  const waitForScrollSettlement =
    behavior === "smooth" && !isAtScrollPosition(owner, expected)
      ? createScrollSettlementWaiter(owner, expected)
      : null;
  if (waitForScrollSettlement) onCancelChange(waitForScrollSettlement.cancel);
  try {
    owner.scrollBy({
      behavior: toScrollBehavior(behavior),
      left: delta.left,
      top: delta.top,
    });
    if (!waitForScrollSettlement) return;
    if (isAtScrollPosition(owner, expected)) return;
    waitForScrollSettlement.startFrameObserver();
    await waitForScrollSettlement.promise;
  } finally {
    waitForScrollSettlement?.cancel();
    onCancelChange(null);
  }
}

function expectedScrollPosition(
  owner: HTMLElement | Window,
  delta: { readonly left: number; readonly top: number },
): { readonly left: number; readonly top: number } {
  if (isScrollWindow(owner)) {
    const documentElement = owner.document.documentElement;
    return {
      left: clamp(owner.scrollX + delta.left, 0, documentElement.scrollWidth - owner.innerWidth),
      top: clamp(owner.scrollY + delta.top, 0, documentElement.scrollHeight - owner.innerHeight),
    };
  }
  return {
    left: clamp(owner.scrollLeft + delta.left, 0, owner.scrollWidth - owner.clientWidth),
    top: clamp(owner.scrollTop + delta.top, 0, owner.scrollHeight - owner.clientHeight),
  };
}

function isAtScrollPosition(
  owner: HTMLElement | Window,
  expected: { readonly left: number; readonly top: number },
): boolean {
  const left = isScrollWindow(owner) ? owner.scrollX : owner.scrollLeft;
  const top = isScrollWindow(owner) ? owner.scrollY : owner.scrollTop;
  return Math.abs(left - expected.left) < 1 && Math.abs(top - expected.top) < 1;
}

function createScrollSettlementWaiter(
  owner: HTMLElement | Window,
  expected: { readonly left: number; readonly top: number },
): {
  readonly cancel: () => void;
  readonly startFrameObserver: () => void;
  readonly promise: Promise<void>;
} {
  let cancel = () => {};
  let startFrameObserver = () => {};
  const promise = new Promise<void>((resolve) => {
    const ownerWindow = isScrollWindow(owner) ? owner : owner.ownerDocument.defaultView;
    const expectNativeScrollEnd =
      ownerWindow !== null &&
      "onscrollend" in ownerWindow &&
      hasScrollableOverflow(owner, ownerWindow);
    const startPosition = currentScrollPosition(owner);
    let animationFrame = 0;
    let lastPosition = startPosition;
    let hasMoved = false;
    let settled = false;
    let stableFrames = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      owner.removeEventListener("scroll", handleScroll);
      owner.removeEventListener("scrollend", handleScrollEnd);
      if (ownerWindow && animationFrame !== 0) ownerWindow.cancelAnimationFrame(animationFrame);
      resolve();
    };
    const handleScroll = () => {
      hasMoved = true;
      stableFrames = 0;
    };
    const handleScrollEnd = () => finish();
    const measure = () => {
      if (settled) return;
      if (!isScrollWindow(owner) && !owner.isConnected) {
        finish();
        return;
      }
      const current = currentScrollPosition(owner);
      if (
        Math.abs(current.left - startPosition.left) >= 1 ||
        Math.abs(current.top - startPosition.top) >= 1
      ) {
        hasMoved = true;
      }
      if (isAtScrollPosition(owner, expected)) {
        finish();
        return;
      }
      stableFrames =
        Math.abs(current.left - lastPosition.left) < 1 &&
        Math.abs(current.top - lastPosition.top) < 1
          ? stableFrames + 1
          : 0;
      lastPosition = current;
      const settledAfterMotion = stableFrames >= 2 && (!expectNativeScrollEnd || hasMoved);
      const settledWithoutMotion = !hasMoved && stableFrames >= NO_MOTION_STABLE_FRAMES;
      if (!ownerWindow || settledAfterMotion || settledWithoutMotion) {
        finish();
        return;
      }
      animationFrame = ownerWindow.requestAnimationFrame(measure);
    };
    cancel = finish;
    startFrameObserver = () => {
      if (settled || !ownerWindow || animationFrame !== 0) return;
      animationFrame = ownerWindow.requestAnimationFrame(measure);
    };
    if (!ownerWindow) {
      finish();
      return;
    }
    owner.addEventListener("scroll", handleScroll, { passive: true });
    owner.addEventListener("scrollend", handleScrollEnd, { once: true });
  });
  return {
    cancel: () => cancel(),
    startFrameObserver: () => startFrameObserver(),
    promise,
  };
}

function hasScrollableOverflow(owner: HTMLElement | Window, ownerWindow: Window): boolean {
  if (isScrollWindow(owner)) return true;
  const style = ownerWindow.getComputedStyle(owner);
  return isScrollableOverflowValue(style.overflowX) || isScrollableOverflowValue(style.overflowY);
}

function isScrollableOverflowValue(value: string): boolean {
  return value === "auto" || value === "scroll" || value === "overlay";
}

function currentScrollPosition(owner: HTMLElement | Window): {
  readonly left: number;
  readonly top: number;
} {
  return isScrollWindow(owner)
    ? { left: owner.scrollX, top: owner.scrollY }
    : { left: owner.scrollLeft, top: owner.scrollTop };
}

function isScrollWindow(owner: HTMLElement | Window): owner is Window {
  return "document" in owner && "scrollX" in owner;
}

function scrollDelta(
  target: Pick<DOMRect, "bottom" | "left" | "right" | "top">,
  viewport: Pick<DOMRect, "bottom" | "left" | "right" | "top">,
): { readonly left: number; readonly top: number } {
  return {
    left:
      target.left < viewport.left
        ? target.left - viewport.left
        : target.right > viewport.right
          ? target.right - viewport.right
          : 0,
    top:
      target.bottom > target.top && viewport.bottom > viewport.top
        ? (target.top + target.bottom) / 2 - (viewport.top + viewport.bottom) / 2
        : 0,
  };
}

function toScrollBehavior(behavior: "instant" | "smooth"): ScrollBehavior {
  return behavior === "smooth" ? "smooth" : "auto";
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}
