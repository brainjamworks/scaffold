import { createXBlockOuterBridge } from "./xblock-outer-bridge";
import type { XBlockBridgeRequest } from "../bridge/protocol";
import type { XBlockOuterBridge } from "./xblock-outer-bridge";

export interface CreateIsolatedScaffoldFrameOptions<TInitPayload = unknown> {
  container: HTMLElement;
  innerUrl: string;
  sessionId: string;
  initPayload: TInitPayload;
  title: string;
  minHeight?: number;
  className?: string;
  onReady?: (payload: unknown) => void;
  onHeightChanged?: (height: number) => void;
  onDirtyChanged?: (dirty: boolean) => void;
  onFatalError?: (payload: unknown) => void;
  onDestroy?: () => void;
  onRequest?: (request: XBlockBridgeRequest, bridge: XBlockOuterBridge) => void;
}

export interface IsolatedScaffoldFrame {
  iframe: HTMLIFrameElement;
  isActive(): boolean;
  destroy(): void;
}

export function createIsolatedScaffoldFrame<TInitPayload = unknown>({
  container,
  innerUrl,
  sessionId,
  initPayload,
  title,
  minHeight,
  className = "sc-xblock-isolated-frame",
  onReady,
  onHeightChanged,
  onDirtyChanged,
  onFatalError,
  onRequest,
  onDestroy,
}: CreateIsolatedScaffoldFrameOptions<TInitPayload>): IsolatedScaffoldFrame {
  const iframe = document.createElement("iframe");
  const resolvedInnerUrl = new URL(innerUrl, window.location.href);
  resolvedInnerUrl.searchParams.set("sessionId", sessionId);
  resolvedInnerUrl.searchParams.set("parentOrigin", window.location.origin);
  iframe.src = resolvedInnerUrl.href;
  iframe.title = title;
  iframe.className = className;
  iframe.style.border = "0";
  iframe.style.display = "block";
  iframe.style.width = "100%";
  const initialHeight = Math.ceil(minHeight ?? 640);
  iframe.style.minHeight =
    minHeight === undefined
      ? `var(--sc-xblock-frame-min-height, ${initialHeight}px)`
      : `${initialHeight}px`;
  iframe.style.height = `${initialHeight}px`;
  iframe.allowFullscreen = true;
  iframe.setAttribute("allow", "fullscreen");
  iframe.setAttribute("loading", "eager");
  iframe.setAttribute("referrerpolicy", "same-origin");

  container.replaceChildren(iframe);

  const attachedNodes = new Set<Node>();
  const observer = new MutationObserver(checkRemovals);
  for (let node: Node | null = iframe; node?.parentNode; node = node.parentNode) {
    attachedNodes.add(node);
    observer.observe(node.parentNode, { childList: true });
  }

  let destroyed = false;
  function checkRemovals(records: MutationRecord[]) {
    if (
      records.some(({ removedNodes }) =>
        Array.from(removedNodes).some((node) => attachedNodes.has(node)),
      )
    ) {
      destroy();
    }
  }

  function isActive(): boolean {
    // A promise continuation can run before the observer callback.
    checkRemovals(observer.takeRecords());
    if (!destroyed && (!container.isConnected || iframe.parentNode !== container)) destroy();
    return !destroyed;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    observer.disconnect();
    bridge.destroy();
    iframe.remove();
    onDestroy?.();
  }

  let receiveMessage: (event: MessageEvent<unknown>) => void;
  let bridge: XBlockOuterBridge;
  bridge = createXBlockOuterBridge({
    sessionId,
    expectedInnerOrigin: resolvedInnerUrl.origin,
    expectedInnerSource: iframe.contentWindow,
    innerWindow: {
      postMessage(message, targetOrigin) {
        if (isActive()) iframe.contentWindow?.postMessage(message, targetOrigin);
      },
    },
    messageHost: {
      addMessageListener(listener) {
        receiveMessage = (event: MessageEvent<unknown>) => {
          if (isActive()) listener(event);
        };
        window.addEventListener("message", receiveMessage);
      },
      removeMessageListener() {
        window.removeEventListener("message", receiveMessage);
      },
    },
    initPayload,
    ...(onReady ? { onReady } : {}),
    onHeightChanged(height) {
      const nextHeight = Math.max(initialHeight, height);
      iframe.style.height = `${nextHeight}px`;
      onHeightChanged?.(nextHeight);
    },
    onScrollRequested(deltaY) {
      scrollHostForFrame(iframe, deltaY);
    },
    ...(onDirtyChanged ? { onDirtyChanged } : {}),
    ...(onFatalError ? { onFatalError } : {}),
    ...(onRequest
      ? {
          onRequest(request) {
            onRequest(request, bridge);
          },
        }
      : {}),
  });

  return { iframe, isActive, destroy };
}

const HOST_SCROLL_BOUNDARY_EPSILON = 0.5;
const ROOT_SCROLL_OVERFLOW_EPSILON = 1;

export function scrollHostForFrame(iframe: HTMLIFrameElement, deltaY: number): void {
  if (!Number.isFinite(deltaY) || deltaY === 0) return;

  let remaining = deltaY;
  let currentElement: Element | null = iframe.parentElement;
  let currentDocument: Document | null = iframe.ownerDocument;
  let currentWindow: Window | null = currentDocument?.defaultView ?? window;

  while (currentWindow && currentDocument && Math.abs(remaining) >= HOST_SCROLL_BOUNDARY_EPSILON) {
    const scrollingElement = currentDocument.scrollingElement;
    const documentElement = currentDocument.documentElement;
    let blockedByContainment = false;

    while (currentElement && Math.abs(remaining) >= HOST_SCROLL_BOUNDARY_EPSILON) {
      if (currentElement === scrollingElement || currentElement === documentElement) {
        break;
      }

      const style = currentWindow.getComputedStyle(currentElement);
      if (isVerticalScrollOverflow(style.overflowY)) {
        const maxScrollTop = readMaxScrollTop(currentElement);
        if (maxScrollTop > HOST_SCROLL_BOUNDARY_EPSILON) {
          const consumed = scrollElementVertically(currentElement, remaining, maxScrollTop);
          if (consumed !== 0) {
            remaining -= consumed;
          }
          if (
            Math.abs(remaining) >= HOST_SCROLL_BOUNDARY_EPSILON &&
            isVerticalOverscrollContained(style)
          ) {
            blockedByContainment = true;
            break;
          }
        }
      }

      currentElement = currentElement.parentElement;
    }

    if (blockedByContainment || Math.abs(remaining) < HOST_SCROLL_BOUNDARY_EPSILON) {
      return;
    }

    const rootScroller = scrollingElement ?? documentElement ?? currentDocument.body;
    const rootStyle = rootScroller ? currentWindow.getComputedStyle(rootScroller) : null;
    const rootAllowsScroll =
      rootStyle === null || (rootStyle.overflowY !== "hidden" && rootStyle.overflowY !== "clip");
    const rootMaxScrollTop = rootScroller ? readMaxScrollTop(rootScroller) : 0;
    const rootHasMeasurableOverflow =
      rootAllowsScroll && rootMaxScrollTop > ROOT_SCROLL_OVERFLOW_EPSILON;

    if (rootHasMeasurableOverflow && rootScroller) {
      const before = readWindowScrollY(currentWindow, rootScroller);
      const available =
        remaining > 0 ? Math.max(0, rootMaxScrollTop - before) : Math.max(0, before);
      if (available > HOST_SCROLL_BOUNDARY_EPSILON) {
        const applied =
          remaining > 0 ? Math.min(remaining, available) : -Math.min(-remaining, available);
        currentWindow.scrollBy({ top: applied, left: 0, behavior: "auto" });
        remaining -= applied;
      }
      if (
        Math.abs(remaining) >= HOST_SCROLL_BOUNDARY_EPSILON &&
        isVerticalOverscrollContained(rootStyle)
      ) {
        return;
      }
    }

    if (Math.abs(remaining) < HOST_SCROLL_BOUNDARY_EPSILON) {
      return;
    }

    const parentFrame = readSameOriginFrameElement(currentWindow);
    if (parentFrame) {
      currentDocument = parentFrame.ownerDocument;
      currentWindow = currentDocument?.defaultView ?? null;
      currentElement = parentFrame.parentElement;
      continue;
    }

    if (rootAllowsScroll && !rootHasMeasurableOverflow) {
      currentWindow.scrollBy({ top: remaining, left: 0, behavior: "auto" });
    }
    return;
  }
}

function isVerticalScrollOverflow(overflowY: string | undefined): boolean {
  return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
}

function readMaxScrollTop(element: Element): number {
  if (element.clientHeight <= 0) return 0;
  return Math.max(0, element.scrollHeight - element.clientHeight);
}

function scrollElementVertically(element: Element, deltaY: number, maxScrollTop: number): number {
  const before = element.scrollTop;
  const available = deltaY > 0 ? Math.max(0, maxScrollTop - before) : Math.max(0, before);
  if (available <= HOST_SCROLL_BOUNDARY_EPSILON) return 0;

  const applied = deltaY > 0 ? Math.min(deltaY, available) : -Math.min(-deltaY, available);
  const targetScrollTop = Math.min(maxScrollTop, Math.max(0, before + applied));
  element.scrollTop = targetScrollTop;
  return targetScrollTop - before;
}

function readWindowScrollY(win: Window, rootScroller: Element): number {
  if (typeof win.scrollY === "number" && Number.isFinite(win.scrollY) && win.scrollY !== 0) {
    return win.scrollY;
  }
  return rootScroller.scrollTop;
}

function isVerticalOverscrollContained(style: CSSStyleDeclaration | null | undefined): boolean {
  if (!style) return false;
  const overscrollY = style.overscrollBehaviorY
    ? style.overscrollBehaviorY
    : (() => {
        const shorthand = style.overscrollBehavior?.trim();
        if (!shorthand) return "";
        const parts = shorthand.split(/\s+/);
        return parts[1] ?? parts[0] ?? "";
      })();
  return overscrollY === "contain" || overscrollY === "none";
}

function readSameOriginFrameElement(win: Window): Element | null {
  try {
    if (win.parent === win) return null;
    const frame = win.frameElement;
    if (!frame || frame.nodeType !== 1) return null;
    return frame;
  } catch {
    return null;
  }
}
