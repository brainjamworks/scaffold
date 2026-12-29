import type { AnnotatedFigureData } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { mediaUnavailableMessage } from "@/editor/media/accessibility/media-accessibility";
import { PRESENTATION_AVAILABILITY_ATTRIBUTE } from "@/runtime/presentation/visual/presentation-visual-state-renderer";

import type { AnnotatedFigureMediaPort } from "./AnnotatedFigureModel";

const TRANSFERRED_AVAILABILITY_ATTRIBUTE = "data-annotated-figure-transferred-availability";
const TRANSFERRED_OPACITY_VAR = "--sc-af-transferred-opacity";
const TRANSFERRED_CLIP_PATH_VAR = "--sc-af-transferred-clip-path";
const TRANSFERRED_OUTLINE_VAR = "--sc-af-transferred-outline";
const TRANSFERRED_OUTLINE_OFFSET_VAR = "--sc-af-transferred-outline-offset";
const TRANSFERRED_TRANSFORM_VAR = "--sc-af-transferred-transform";
const CAPTION_DISPOSE_SENTINEL_OUTLINE_OFFSET = "0px";
const NO_MEDIA_PORT_MESSAGE = "No media port configured.";

type AnchorKind = "pin" | "caption";

interface TransferredPresentationVisualState {
  readonly availability: "available" | "withheld";
  readonly opacity: string;
  readonly clipPath: string;
  readonly outline: string;
  readonly outlineOffset: string;
  readonly transformDelta: string;
}

interface ActiveMediaRequest {
  readonly id: number;
  readonly mediaId: string;
  readonly mediaPort: AnnotatedFigureMediaPort;
  refCount: number;
  cancelled: boolean;
  cancel: () => void;
}

type ImageLoadErrorState =
  | {
      readonly mode: "external";
      readonly src: string;
      readonly message: string;
    }
  | {
      readonly mode: "managed";
      readonly request: ActiveMediaRequest;
      readonly url: string;
      readonly message: string;
    };

interface FigureSourceState {
  activeRequest: ActiveMediaRequest | null;
  resolved: {
    readonly request: ActiveMediaRequest;
    readonly url: string;
  } | null;
  error: {
    readonly request: ActiveMediaRequest;
    readonly message: string;
  } | null;
  imageLoadError: ImageLoadErrorState | null;
  version: number;
  listeners: Set<() => void>;
}

interface VisualAnchorSlot {
  pinElement: HTMLElement | null;
  captionElement: HTMLElement | null;
  activeKind: AnchorKind | null;
  transferred: TransferredPresentationVisualState | null;
  sentinelElement: HTMLElement | null;
  sentinelMode: "caption-outline-offset" | "detached-element-availability" | null;
  sentinelObserver: MutationObserver | null;
  adoptionObserver: MutationObserver | null;
}

interface FigureAnchorState {
  consumerCount: number;
  slots: Map<string, VisualAnchorSlot>;
}

interface EditorAnnotatedFigureRuntimeStore {
  readonly sources: Map<string, FigureSourceState>;
  readonly anchors: Map<string, FigureAnchorState>;
}

export interface SharedAnnotatedFigureRuntimeSource {
  readonly errorMessage: string | null;
  readonly resolvedUrl: string | null;
  readonly hasMountedPins: boolean;
  readonly imageLoadKey: string | null;
  readonly onImageError: (failedUrl: string) => void;
}

export interface AnnotatedFigureRuntimeAnchorHandoff {
  readonly registerPinElement: (annotationId: string, element: HTMLElement | null) => void;
  readonly registerCaptionElement: (annotationId: string, element: HTMLElement | null) => void;
}

const storesByEditor = new WeakMap<Editor, EditorAnnotatedFigureRuntimeStore>();
let nextMediaRequestId = 0;

export function resolveAnnotatedFigureRuntimeKey(
  owner: { readonly node: ProseMirrorNode; readonly pos: number } | null,
): string {
  if (!owner) return "annotated-figure:detached";
  const id = owner.node.attrs["id"];
  return typeof id === "string" && id.length > 0 ? `id:${id}` : `pos:${owner.pos}`;
}

export function useSharedAnnotatedFigureRuntimeSource({
  editor,
  figureKey,
  data,
  mediaPort,
}: {
  readonly editor: Editor;
  readonly figureKey: string;
  readonly data: AnnotatedFigureData;
  readonly mediaPort: AnnotatedFigureMediaPort | null;
}): SharedAnnotatedFigureRuntimeSource {
  const store = getEditorStore(editor);
  const sourceMode = data.source?.mode ?? null;
  const externalSrc = data.source?.mode === "external" ? data.source.src : null;
  const managedMediaId = data.source?.mode === "managed" ? data.source.mediaId : null;

  const sourceIdentity = `${figureKey}\u0000${sourceMode ?? ""}\u0000${externalSrc ?? ""}\u0000${managedMediaId ?? ""}`;
  const [sourceAttempt, setSourceAttempt] = useState({ sourceIdentity, mediaPort, epoch: 0 });
  if (sourceAttempt.sourceIdentity !== sourceIdentity || sourceAttempt.mediaPort !== mediaPort) {
    setSourceAttempt({ sourceIdentity, mediaPort, epoch: sourceAttempt.epoch + 1 });
  }
  const renderEpoch = sourceAttempt.epoch;
  const committedEpochRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    committedEpochRef.current = renderEpoch;
    return () => {
      committedEpochRef.current = null;
    };
  }, [renderEpoch]);

  const subscribe = useCallback(
    (listener: () => void) => {
      const entry = getOrCreateSourceState(store, figureKey);
      entry.listeners.add(listener);
      return () => {
        entry.listeners.delete(listener);
        pruneSourceStateIfUnused(store, figureKey, entry);
      };
    },
    [figureKey, store],
  );

  const getVersion = useCallback(
    () => store.sources.get(figureKey)?.version ?? 0,
    [figureKey, store],
  );

  useSyncExternalStore(subscribe, getVersion, getVersion);

  useEffect(() => {
    const entry = getOrCreateSourceState(store, figureKey);

    if (!managedMediaId) {
      if (entry.activeRequest) {
        entry.activeRequest.cancel();
        entry.activeRequest = null;
      }
      let changed = false;
      if (entry.resolved !== null || entry.error !== null) {
        entry.resolved = null;
        entry.error = null;
        changed = true;
      }
      if (
        entry.imageLoadError !== null &&
        !(
          sourceMode === "external" &&
          externalSrc !== null &&
          entry.imageLoadError.mode === "external" &&
          entry.imageLoadError.src === externalSrc
        )
      ) {
        entry.imageLoadError = null;
        changed = true;
      }
      if (changed) {
        notifySourceState(entry);
      }
      return () => {
        pruneSourceStateIfUnused(store, figureKey, entry);
      };
    }

    if (!mediaPort) {
      if (entry.activeRequest) {
        entry.activeRequest.cancel();
        entry.activeRequest = null;
      }
      if (entry.resolved !== null || entry.error !== null || entry.imageLoadError !== null) {
        entry.resolved = null;
        entry.error = null;
        entry.imageLoadError = null;
        notifySourceState(entry);
      }
      return () => {
        pruneSourceStateIfUnused(store, figureKey, entry);
      };
    }

    let request = entry.activeRequest;
    if (
      !request ||
      request.cancelled ||
      request.mediaId !== managedMediaId ||
      request.mediaPort !== mediaPort
    ) {
      request?.cancel();
      const nextRequest: ActiveMediaRequest = {
        id: ++nextMediaRequestId,
        mediaId: managedMediaId,
        mediaPort,
        refCount: 0,
        cancelled: false,
        cancel() {
          nextRequest.cancelled = true;
        },
      };
      entry.activeRequest = nextRequest;
      request = nextRequest;

      if (entry.resolved !== null || entry.error !== null || entry.imageLoadError !== null) {
        entry.resolved = null;
        entry.error = null;
        entry.imageLoadError = null;
        notifySourceState(entry);
      }

      void (async () => {
        try {
          const url = await mediaPort.resolve(managedMediaId);
          if (nextRequest.cancelled || entry.activeRequest !== nextRequest) return;
          entry.resolved = { request: nextRequest, url };
          entry.error = null;
          entry.imageLoadError = null;
          notifySourceState(entry);
        } catch (error_) {
          if (nextRequest.cancelled || entry.activeRequest !== nextRequest) return;
          entry.resolved = null;
          entry.error = {
            request: nextRequest,
            message: error_ instanceof Error ? error_.message : mediaUnavailableMessage("image"),
          };
          entry.imageLoadError = null;
          notifySourceState(entry);
        }
      })();
    }

    request.refCount += 1;
    const boundRequest = request;

    return () => {
      boundRequest.refCount -= 1;
      if (boundRequest.refCount <= 0) {
        boundRequest.cancel();
        let cleared = false;
        if (entry.activeRequest === boundRequest) {
          entry.activeRequest = null;
        }
        if (entry.resolved?.request === boundRequest) {
          entry.resolved = null;
          cleared = true;
        }
        if (entry.error?.request === boundRequest) {
          entry.error = null;
          cleared = true;
        }
        if (
          entry.imageLoadError?.mode === "managed" &&
          entry.imageLoadError.request === boundRequest
        ) {
          entry.imageLoadError = null;
          cleared = true;
        }
        if (cleared && entry.listeners.size > 0) {
          notifySourceState(entry);
        }
      }
      pruneSourceStateIfUnused(store, figureKey, entry);
    };
  }, [externalSrc, figureKey, managedMediaId, mediaPort, sourceMode, store]);

  const entry = store.sources.get(figureKey) ?? null;
  const snapshot = deriveSourceSnapshot(data, mediaPort, entry, renderEpoch);
  const activeManagedRequest =
    sourceMode === "managed" &&
    mediaPort !== null &&
    entry?.activeRequest &&
    !entry.activeRequest.cancelled &&
    entry.activeRequest.mediaId === managedMediaId &&
    entry.activeRequest.mediaPort === mediaPort
      ? entry.activeRequest
      : null;

  const onImageError = useCallback(
    (failedUrl: string) => {
      if (committedEpochRef.current !== renderEpoch) return;
      if (!snapshot.resolvedUrl || failedUrl !== snapshot.resolvedUrl) return;

      if (sourceMode === "external" && externalSrc !== null) {
        if (failedUrl !== externalSrc) return;
        const currentEntry = getOrCreateSourceState(store, figureKey);
        if (
          currentEntry.imageLoadError?.mode === "external" &&
          currentEntry.imageLoadError.src === externalSrc
        ) {
          return;
        }
        currentEntry.imageLoadError = {
          mode: "external",
          src: externalSrc,
          message: mediaUnavailableMessage("image"),
        };
        notifySourceState(currentEntry);
        return;
      }

      if (sourceMode === "managed" && activeManagedRequest !== null) {
        const currentEntry = store.sources.get(figureKey);
        if (
          !currentEntry ||
          activeManagedRequest.cancelled ||
          currentEntry.activeRequest !== activeManagedRequest ||
          currentEntry.resolved?.request !== activeManagedRequest ||
          currentEntry.resolved.url !== failedUrl
        ) {
          return;
        }
        if (
          currentEntry.imageLoadError?.mode === "managed" &&
          currentEntry.imageLoadError.request === activeManagedRequest &&
          currentEntry.imageLoadError.url === failedUrl
        ) {
          return;
        }
        currentEntry.imageLoadError = {
          mode: "managed",
          request: activeManagedRequest,
          url: failedUrl,
          message: mediaUnavailableMessage("image"),
        };
        notifySourceState(currentEntry);
      }
    },
    [
      activeManagedRequest,
      externalSrc,
      figureKey,
      renderEpoch,
      snapshot.resolvedUrl,
      sourceMode,
      store,
    ],
  );

  return { ...snapshot, onImageError };
}

export function useAnnotatedFigureRuntimeAnchorHandoff({
  editor,
  figureKey,
  hasMountedPins,
  annotationIds,
}: {
  readonly editor: Editor;
  readonly figureKey: string;
  readonly hasMountedPins: boolean;
  readonly annotationIds: readonly string[];
}): AnnotatedFigureRuntimeAnchorHandoff {
  const store = getEditorStore(editor);
  const annotationIdsKey = annotationIds.join("\u0000");
  const latestHasMountedPinsRef = useRef(hasMountedPins);
  useLayoutEffect(() => {
    latestHasMountedPinsRef.current = hasMountedPins;
  }, [hasMountedPins]);
  const activeBindingRef = useRef<{
    store: EditorAnnotatedFigureRuntimeStore;
    figureKey: string;
  }>({ store, figureKey });
  const mountedPinsRef = useRef(new Map<string, HTMLElement>());
  const mountedCaptionsRef = useRef(new Map<string, HTMLElement>());

  useLayoutEffect(() => {
    const mountedPins = mountedPinsRef.current;
    const mountedCaptions = mountedCaptionsRef.current;
    activeBindingRef.current = { store, figureKey };
    const figureAnchors = getOrCreateFigureAnchorState(store, figureKey);
    figureAnchors.consumerCount += 1;

    for (const [annotationId, pinElement] of mountedPins) {
      const slot = getOrCreateAnchorSlot(figureAnchors, annotationId);
      slot.pinElement = pinElement;
      if (latestHasMountedPinsRef.current && slot.activeKind === "pin" && slot.transferred) {
        applyTransferredToActiveElement(slot, pinElement, "pin");
      }
    }
    for (const [annotationId, captionElement] of mountedCaptions) {
      const slot = getOrCreateAnchorSlot(figureAnchors, annotationId);
      slot.captionElement = captionElement;
      if (!latestHasMountedPinsRef.current && slot.activeKind === "caption" && slot.transferred) {
        applyTransferredToActiveElement(slot, captionElement, "caption");
      }
    }

    return () => {
      figureAnchors.consumerCount -= 1;
      if (figureAnchors.consumerCount <= 0) {
        for (const slot of figureAnchors.slots.values()) {
          disposeAnchorSlot(slot);
        }
        figureAnchors.slots.clear();
        store.anchors.delete(figureKey);
      } else {
        for (const [annotationId, pinElement] of mountedPins) {
          const slot = figureAnchors.slots.get(annotationId);
          if (slot && slot.pinElement === pinElement) {
            if (slot.transferred) {
              clearTransferredAttributesFromElement(pinElement, "pin");
            }
            slot.pinElement = null;
          }
        }
        for (const [annotationId, captionElement] of mountedCaptions) {
          const slot = figureAnchors.slots.get(annotationId);
          if (slot && slot.captionElement === captionElement) {
            if (slot.transferred) {
              clearTransferredAttributesFromElement(captionElement, "caption");
            }
            slot.captionElement = null;
          }
        }
      }
    };
  }, [figureKey, store]);

  useLayoutEffect(() => {
    const figureAnchors = getOrCreateFigureAnchorState(store, figureKey);
    const activeIds = new Set(annotationIdsKey ? annotationIdsKey.split("\u0000") : []);
    for (const [annotationId, slot] of figureAnchors.slots) {
      if (!activeIds.has(annotationId)) {
        disposeAnchorSlot(slot);
        figureAnchors.slots.delete(annotationId);
      }
    }

    const targetKind: AnchorKind = hasMountedPins ? "pin" : "caption";
    for (const annotationId of activeIds) {
      const slot = getOrCreateAnchorSlot(figureAnchors, annotationId);
      syncSlotToTargetKind(slot, targetKind);
    }
  }, [annotationIdsKey, figureKey, hasMountedPins, store]);

  const registerPinElement = useCallback((annotationId: string, element: HTMLElement | null) => {
    const { store: currentStore, figureKey: currentFigureKey } = activeBindingRef.current;
    if (!element) {
      const previousPin = mountedPinsRef.current.get(annotationId) ?? null;
      mountedPinsRef.current.delete(annotationId);
      const figureAnchors = currentStore.anchors.get(currentFigureKey);
      const slot = figureAnchors?.slots.get(annotationId);
      if (!slot) return;
      const outgoingPin = slot.pinElement ?? previousPin;
      if (outgoingPin && slot.activeKind === "pin") {
        captureOutgoingElementOnUnmount(slot, outgoingPin, "pin");
      }
      if (slot.pinElement === outgoingPin) {
        slot.pinElement = null;
      }
      return;
    }

    mountedPinsRef.current.set(annotationId, element);
    const activeAnchors = getOrCreateFigureAnchorState(currentStore, currentFigureKey);
    const slot = getOrCreateAnchorSlot(activeAnchors, annotationId);
    slot.pinElement = element;
    if (latestHasMountedPinsRef.current && slot.activeKind === "pin" && slot.transferred) {
      applyTransferredToActiveElement(slot, element, "pin");
    }
  }, []);

  const registerCaptionElement = useCallback(
    (annotationId: string, element: HTMLElement | null) => {
      const { store: currentStore, figureKey: currentFigureKey } = activeBindingRef.current;
      if (!element) {
        const previousCaption = mountedCaptionsRef.current.get(annotationId) ?? null;
        mountedCaptionsRef.current.delete(annotationId);
        const figureAnchors = currentStore.anchors.get(currentFigureKey);
        const slot = figureAnchors?.slots.get(annotationId);
        if (!slot) return;
        const outgoingCaption = slot.captionElement ?? previousCaption;
        if (outgoingCaption && slot.activeKind === "caption") {
          captureOutgoingElementOnUnmount(slot, outgoingCaption, "caption");
        }
        if (slot.captionElement === outgoingCaption) {
          slot.captionElement = null;
        }
        return;
      }

      mountedCaptionsRef.current.set(annotationId, element);
      const activeAnchors = getOrCreateFigureAnchorState(currentStore, currentFigureKey);
      const slot = getOrCreateAnchorSlot(activeAnchors, annotationId);
      slot.captionElement = element;
      if (!latestHasMountedPinsRef.current && slot.activeKind === "caption" && slot.transferred) {
        applyTransferredToActiveElement(slot, element, "caption");
      }
    },
    [],
  );

  return { registerPinElement, registerCaptionElement };
}

function getEditorStore(editor: Editor): EditorAnnotatedFigureRuntimeStore {
  const existing = storesByEditor.get(editor);
  if (existing) return existing;
  const created: EditorAnnotatedFigureRuntimeStore = {
    sources: new Map(),
    anchors: new Map(),
  };
  storesByEditor.set(editor, created);
  return created;
}

function getOrCreateSourceState(
  store: EditorAnnotatedFigureRuntimeStore,
  figureKey: string,
): FigureSourceState {
  const existing = store.sources.get(figureKey);
  if (existing) return existing;
  const created: FigureSourceState = {
    activeRequest: null,
    resolved: null,
    error: null,
    imageLoadError: null,
    version: 0,
    listeners: new Set(),
  };
  store.sources.set(figureKey, created);
  return created;
}

function notifySourceState(entry: FigureSourceState): void {
  entry.version += 1;
  for (const listener of [...entry.listeners]) listener();
}

function pruneSourceStateIfUnused(
  store: EditorAnnotatedFigureRuntimeStore,
  figureKey: string,
  entry: FigureSourceState,
): void {
  if (entry.listeners.size === 0 && entry.activeRequest === null) {
    store.sources.delete(figureKey);
  }
}

function deriveSourceSnapshot(
  data: AnnotatedFigureData,
  mediaPort: AnnotatedFigureMediaPort | null,
  entry: FigureSourceState | null,
  renderEpoch: number,
): Omit<SharedAnnotatedFigureRuntimeSource, "onImageError"> {
  if (data.source === null) {
    return { errorMessage: null, resolvedUrl: null, hasMountedPins: false, imageLoadKey: null };
  }
  if (data.source.mode === "external") {
    const resolvedUrl = data.source.src;
    if (entry?.imageLoadError?.mode === "external" && entry.imageLoadError.src === resolvedUrl) {
      return {
        errorMessage: entry.imageLoadError.message,
        resolvedUrl: null,
        hasMountedPins: false,
        imageLoadKey: null,
      };
    }
    return {
      errorMessage: null,
      resolvedUrl,
      hasMountedPins: resolvedUrl.length > 0,
      imageLoadKey: resolvedUrl.length > 0 ? `external:${renderEpoch}:${resolvedUrl}` : null,
    };
  }
  const managedMediaId = data.source.mediaId;
  if (!mediaPort) {
    return {
      errorMessage: NO_MEDIA_PORT_MESSAGE,
      resolvedUrl: null,
      hasMountedPins: false,
      imageLoadKey: null,
    };
  }
  const activeRequest = entry?.activeRequest ?? null;
  if (
    !activeRequest ||
    activeRequest.cancelled ||
    activeRequest.mediaId !== managedMediaId ||
    activeRequest.mediaPort !== mediaPort
  ) {
    return { errorMessage: null, resolvedUrl: null, hasMountedPins: false, imageLoadKey: null };
  }
  if (entry?.error && entry.error.request === activeRequest) {
    return {
      errorMessage: entry.error.message,
      resolvedUrl: null,
      hasMountedPins: false,
      imageLoadKey: null,
    };
  }
  if (entry?.resolved && entry.resolved.request === activeRequest) {
    const resolvedUrl = entry.resolved.url;
    if (
      entry.imageLoadError?.mode === "managed" &&
      entry.imageLoadError.request === activeRequest &&
      entry.imageLoadError.url === resolvedUrl
    ) {
      return {
        errorMessage: entry.imageLoadError.message,
        resolvedUrl: null,
        hasMountedPins: false,
        imageLoadKey: null,
      };
    }
    return {
      errorMessage: null,
      resolvedUrl,
      hasMountedPins: resolvedUrl.length > 0,
      imageLoadKey: resolvedUrl.length > 0 ? `managed:${activeRequest.id}:${resolvedUrl}` : null,
    };
  }
  return { errorMessage: null, resolvedUrl: null, hasMountedPins: false, imageLoadKey: null };
}

function getOrCreateFigureAnchorState(
  store: EditorAnnotatedFigureRuntimeStore,
  figureKey: string,
): FigureAnchorState {
  const existing = store.anchors.get(figureKey);
  if (existing) return existing;
  const created: FigureAnchorState = {
    consumerCount: 0,
    slots: new Map(),
  };
  store.anchors.set(figureKey, created);
  return created;
}

function getOrCreateAnchorSlot(
  figureAnchors: FigureAnchorState,
  annotationId: string,
): VisualAnchorSlot {
  const existing = figureAnchors.slots.get(annotationId);
  if (existing) return existing;
  const created: VisualAnchorSlot = {
    pinElement: null,
    captionElement: null,
    activeKind: null,
    transferred: null,
    sentinelElement: null,
    sentinelMode: null,
    sentinelObserver: null,
    adoptionObserver: null,
  };
  figureAnchors.slots.set(annotationId, created);
  return created;
}

function syncSlotToTargetKind(slot: VisualAnchorSlot, targetKind: AnchorKind): void {
  if (slot.activeKind === null) {
    slot.activeKind = targetKind;
    return;
  }

  if (slot.activeKind !== targetKind) {
    if (slot.activeKind === "caption" && targetKind === "pin") {
      if (slot.captionElement) {
        const extracted = extractScheduledVisualState(
          slot.captionElement,
          "caption",
          slot.transferred,
        );
        if (extracted) {
          slot.transferred = extracted.state;
          if (extracted.source === "renderer") {
            disconnectSentinel(slot);
            cleanOutgoingCaptionElement(slot.captionElement, true);
            attachCaptionDisposeSentinel(slot, slot.captionElement);
          } else {
            cleanOutgoingCaptionElement(
              slot.captionElement,
              slot.sentinelMode === "caption-outline-offset" &&
                slot.sentinelElement === slot.captionElement,
            );
          }
        }
      }
    } else if (slot.activeKind === "pin" && targetKind === "caption") {
      if (slot.pinElement) {
        captureOutgoingElementOnUnmount(slot, slot.pinElement, "pin");
      }
    }
    slot.activeKind = targetKind;
  }

  const targetElement = targetKind === "pin" ? slot.pinElement : slot.captionElement;
  if (slot.transferred && targetElement) {
    applyTransferredToActiveElement(slot, targetElement, targetKind);
  }
}

function captureOutgoingElementOnUnmount(
  slot: VisualAnchorSlot,
  outgoingElement: HTMLElement,
  kind: AnchorKind,
): void {
  const extracted = extractScheduledVisualState(outgoingElement, kind, slot.transferred);
  if (!extracted) return;

  slot.transferred = extracted.state;
  if (extracted.source === "renderer") {
    disconnectSentinel(slot);
    attachDetachedElementDisposeSentinel(slot, outgoingElement);
  }
}

function extractScheduledVisualState(
  element: HTMLElement,
  kind: AnchorKind,
  existingTransferred: TransferredPresentationVisualState | null,
): {
  readonly state: TransferredPresentationVisualState;
  readonly source: "renderer" | "transferred";
} | null {
  const availabilityAttr = element.getAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE);
  if (availabilityAttr === "withheld" || availabilityAttr === "available") {
    const availability = availabilityAttr;
    const opacity = element.style.opacity || (availability === "withheld" ? "0" : "1");
    return {
      source: "renderer",
      state: Object.freeze({
        availability,
        opacity,
        clipPath: element.style.clipPath,
        outline: element.style.outline,
        outlineOffset: element.style.outlineOffset,
        transformDelta: extractTransformDelta(element.style.transform, kind),
      }),
    };
  }
  if (existingTransferred !== null) {
    return {
      source: "transferred",
      state: existingTransferred,
    };
  }
  return null;
}

function extractTransformDelta(inlineTransform: string, kind: AnchorKind): string {
  const trimmed = inlineTransform.trim();
  if (!trimmed) return "";
  if (kind === "caption") return trimmed;
  return trimmed
    .replace(/^matrix3d\([^)]*\)\s*/i, "")
    .replace(/^matrix\([^)]*\)\s*/i, "")
    .replace(/^translate\(\s*-50%\s*,\s*-50%\s*\)\s*/i, "")
    .trim();
}

function cleanOutgoingCaptionElement(captionEl: HTMLElement, keepDisposeSentinel: boolean): void {
  captionEl.removeAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE);
  captionEl.removeAttribute("aria-hidden");
  captionEl.removeAttribute("inert");
  captionEl.style.pointerEvents = "";
  captionEl.style.opacity = "";
  captionEl.style.transform = "";
  captionEl.style.clipPath = "";
  captionEl.style.outline = "";
  captionEl.style.outlineOffset = keepDisposeSentinel
    ? CAPTION_DISPOSE_SENTINEL_OUTLINE_OFFSET
    : "";
  clearTransferredAttributesFromElement(captionEl, "caption");
}

function applyTransferredToActiveElement(
  slot: VisualAnchorSlot,
  element: HTMLElement,
  kind: AnchorKind,
): void {
  if (!slot.transferred) return;
  if (element.hasAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE)) {
    clearSlotTransferredState(slot);
    return;
  }

  const state = slot.transferred;
  element.setAttribute(TRANSFERRED_AVAILABILITY_ATTRIBUTE, state.availability);
  element.style.setProperty(TRANSFERRED_OPACITY_VAR, state.opacity);
  element.style.setProperty(TRANSFERRED_CLIP_PATH_VAR, state.clipPath || "none");
  element.style.setProperty(TRANSFERRED_OUTLINE_VAR, state.outline || "none");
  element.style.setProperty(TRANSFERRED_OUTLINE_OFFSET_VAR, state.outlineOffset || "0px");
  element.style.setProperty(TRANSFERRED_TRANSFORM_VAR, state.transformDelta || "none");
  if (slot.sentinelMode === "caption-outline-offset" && slot.sentinelElement === element) {
    element.style.outlineOffset = state.outlineOffset || CAPTION_DISPOSE_SENTINEL_OUTLINE_OFFSET;
  }

  const innerA11yTarget = resolveInnerA11yTarget(element, kind);
  if (state.availability === "withheld") {
    const activeElement = element.ownerDocument.activeElement;
    if (activeElement instanceof HTMLElement && element.contains(activeElement)) {
      activeElement.blur();
    }
    if (innerA11yTarget) {
      innerA11yTarget.setAttribute("aria-hidden", "true");
      innerA11yTarget.setAttribute("inert", "");
    }
  } else if (innerA11yTarget) {
    innerA11yTarget.removeAttribute("aria-hidden");
    innerA11yTarget.removeAttribute("inert");
  }

  attachAdoptionObserver(slot, element);
}

function clearTransferredAttributesFromElement(element: HTMLElement, kind: AnchorKind): void {
  element.removeAttribute(TRANSFERRED_AVAILABILITY_ATTRIBUTE);
  element.style.removeProperty(TRANSFERRED_OPACITY_VAR);
  element.style.removeProperty(TRANSFERRED_CLIP_PATH_VAR);
  element.style.removeProperty(TRANSFERRED_OUTLINE_VAR);
  element.style.removeProperty(TRANSFERRED_OUTLINE_OFFSET_VAR);
  element.style.removeProperty(TRANSFERRED_TRANSFORM_VAR);
  const innerA11yTarget = resolveInnerA11yTarget(element, kind);
  if (innerA11yTarget) {
    innerA11yTarget.removeAttribute("aria-hidden");
    innerA11yTarget.removeAttribute("inert");
  }
}

function resolveInnerA11yTarget(element: HTMLElement, kind: AnchorKind): HTMLElement | null {
  return element.querySelector<HTMLElement>(
    kind === "pin"
      ? ".sc-course-annotated-figure__pin-body"
      : ".sc-course-annotated-figure__annotation-caption",
  );
}

function attachAdoptionObserver(slot: VisualAnchorSlot, element: HTMLElement): void {
  slot.adoptionObserver?.disconnect();
  slot.adoptionObserver = null;
  const MutationObserverCtor = getMutationObserverConstructor(element);
  if (!MutationObserverCtor) return;
  const observer = new MutationObserverCtor(() => {
    if (element.hasAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE)) {
      clearSlotTransferredState(slot);
    }
  });
  observer.observe(element, {
    attributes: true,
    attributeFilter: [PRESENTATION_AVAILABILITY_ATTRIBUTE],
  });
  slot.adoptionObserver = observer;
}

function attachCaptionDisposeSentinel(slot: VisualAnchorSlot, captionEl: HTMLElement): void {
  const MutationObserverCtor = getMutationObserverConstructor(captionEl);
  slot.sentinelElement = captionEl;
  slot.sentinelMode = "caption-outline-offset";
  if (!MutationObserverCtor) return;
  const observer = new MutationObserverCtor(() => {
    if (captionEl.style.outlineOffset === "") {
      clearSlotTransferredState(slot);
    }
  });
  observer.observe(captionEl, {
    attributes: true,
    attributeFilter: ["style"],
  });
  slot.sentinelObserver = observer;
}

function attachDetachedElementDisposeSentinel(
  slot: VisualAnchorSlot,
  detachedEl: HTMLElement,
): void {
  const MutationObserverCtor = getMutationObserverConstructor(detachedEl);
  slot.sentinelElement = detachedEl;
  slot.sentinelMode = "detached-element-availability";
  if (!MutationObserverCtor) return;
  const observer = new MutationObserverCtor(() => {
    if (!detachedEl.hasAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE)) {
      clearSlotTransferredState(slot);
    }
  });
  observer.observe(detachedEl, {
    attributes: true,
    attributeFilter: [PRESENTATION_AVAILABILITY_ATTRIBUTE],
  });
  slot.sentinelObserver = observer;
}

function disconnectSentinel(slot: VisualAnchorSlot): void {
  slot.sentinelObserver?.disconnect();
  slot.sentinelObserver = null;
  if (
    slot.sentinelMode === "caption-outline-offset" &&
    slot.sentinelElement &&
    !slot.sentinelElement.hasAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE)
  ) {
    slot.sentinelElement.style.outlineOffset = "";
  }
  slot.sentinelElement = null;
  slot.sentinelMode = null;
}

function clearSlotTransferredState(slot: VisualAnchorSlot): void {
  slot.transferred = null;
  slot.adoptionObserver?.disconnect();
  slot.adoptionObserver = null;
  disconnectSentinel(slot);
  if (slot.pinElement) {
    clearTransferredAttributesFromElement(slot.pinElement, "pin");
  }
  if (slot.captionElement) {
    clearTransferredAttributesFromElement(slot.captionElement, "caption");
  }
}

function disposeAnchorSlot(slot: VisualAnchorSlot): void {
  clearSlotTransferredState(slot);
  slot.pinElement = null;
  slot.captionElement = null;
  slot.activeKind = null;
}

function getMutationObserverConstructor(element: HTMLElement): typeof MutationObserver | null {
  const ownerObserver = element.ownerDocument.defaultView?.MutationObserver;
  if (typeof ownerObserver === "function") return ownerObserver;
  return typeof MutationObserver === "function" ? MutationObserver : null;
}
