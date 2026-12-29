import { isRecord } from "../bridge/protocol";
import { readSupportedInitPayload } from "./read-supported-init-payload";
import { createXBlockInnerBridge } from "./xblock-inner-bridge";
import type { ScaffoldXBlockInnerInitPayload, ScaffoldXBlockView } from "../types";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";

interface MountXBlockInnerOptions {
  view: ScaffoldXBlockView;
  mount: (
    root: HTMLElement,
    payload: ScaffoldXBlockInnerInitPayload,
    bridge: XBlockInnerBridge,
  ) => void;
}

export function mountXBlockInner({ view, mount }: MountXBlockInnerOptions): void {
  const root = document.getElementById("scaffold-xblock-inner-root");
  if (!(root instanceof HTMLElement)) {
    throw new Error("Scaffold inner iframe root is missing.");
  }

  const params = new URL(window.location.href).searchParams;
  const sessionId = params.get("sessionId");
  const parentOrigin = params.get("parentOrigin");
  if (!sessionId || !parentOrigin) {
    renderFatalError(root, "Scaffold iframe is missing bridge parameters.");
    return;
  }

  let mounted = false;
  const bridge = createXBlockInnerBridge({
    sessionId,
    expectedParentOrigin: parentOrigin,
    parentWindow: window.parent,
    parentSource: window.parent,
    messageHost: {
      addMessageListener(listener) {
        window.addEventListener("message", listener);
      },
      removeMessageListener(listener) {
        window.removeEventListener("message", listener);
      },
    },
    onInit(payload) {
      if (mounted) return;
      const fail = (message: string) => {
        renderFatalError(root, message);
        bridge.reportFatalError({ message });
      };
      if (!isRecord(payload) || payload.view !== view) {
        fail(`Scaffold iframe view mismatch: expected ${view}.`);
        return;
      }
      const access = payload.artifactAccess;
      if (!isRecord(access)) {
        fail("Scaffold artifact access is invalid.");
        return;
      }
      switch (access.status) {
        case "supported":
          break;
        case "not-published":
        case "invalid":
          mounted = true;
          renderFatalError(
            root,
            access.status === "not-published"
              ? "This course has not been published."
              : "The Scaffold document is invalid.",
          );
          reportHeight();
          return;
        case "unsupported-core-format": {
          const { documentVersion, supportedVersion } = access;
          if (
            typeof documentVersion !== "number" ||
            !Number.isInteger(documentVersion) ||
            typeof supportedVersion !== "number" ||
            !Number.isInteger(supportedVersion)
          ) {
            fail("Scaffold artifact access is invalid.");
            return;
          }
          mounted = true;
          renderFatalError(
            root,
            documentVersion < supportedVersion
              ? "This course uses an older version of Scaffold that this runtime does not support."
              : "This course was created by a newer version of Scaffold.",
          );
          reportHeight();
          return;
        }
        default:
          fail("Scaffold artifact access is invalid.");
          return;
      }

      let initPayload: ScaffoldXBlockInnerInitPayload;
      try {
        initPayload = readSupportedInitPayload(payload, view);
      } catch (error) {
        console.error("Invalid Scaffold iframe initialization", error);
        fail("Scaffold iframe initialization is invalid.");
        return;
      }

      mounted = true;
      root.replaceChildren();
      mount(root, initPayload, bridge);
      reportHeight();
    },
  });

  const reportHeight = () => {
    bridge.reportHeight(readDocumentHeight(root));
  };

  const resizeObserver =
    typeof ResizeObserver === "function" ? new ResizeObserver(reportHeight) : null;
  resizeObserver?.observe(root);

  window.addEventListener("load", reportHeight);
  installWheelScrollForwarding(document, (deltaY) => {
    bridge.requestHostScroll(deltaY);
  });
  bridge.sendReady({ view, height: readDocumentHeight(root) });
}

export function readDocumentHeight(root?: HTMLElement | null): number {
  if (!(root instanceof HTMLElement)) return 0;
  return Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight);
}

const WHEEL_SCROLL_BOUNDARY_EPSILON = 0.5;
const ROOT_SCROLL_OVERFLOW_EPSILON = 1;

export function installWheelScrollForwarding(
  documentHost: Document,
  requestHostScroll: (deltaY: number) => void,
): () => void {
  const handleWheel = (event: WheelEvent) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      !Number.isFinite(event.deltaY) ||
      event.deltaY === 0 ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
      shouldRetainVerticalWheel(event.target, event.deltaY, documentHost)
    ) {
      return;
    }

    const deltaY = normalizeWheelDelta(event, documentHost.defaultView);
    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return;
    }

    event.preventDefault();
    requestHostScroll(deltaY);
  };

  documentHost.addEventListener("wheel", handleWheel, { passive: false });
  return () => documentHost.removeEventListener("wheel", handleWheel);
}

function shouldRetainVerticalWheel(
  target: EventTarget | null,
  deltaY: number,
  documentHost: Document,
): boolean {
  const view = documentHost.defaultView;
  const scrollingElement = documentHost.scrollingElement;
  const documentElement = documentHost.documentElement;

  let element = resolveWheelTargetElement(target, documentHost);

  while (element) {
    const style = view?.getComputedStyle(element);
    const isRootScroller = element === scrollingElement || element === documentElement;
    const overflowY = style?.overflowY;
    const scrollable = isRootScroller
      ? overflowY !== "hidden" && overflowY !== "clip"
      : overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";

    if (scrollable && element.clientHeight > 0) {
      const maxScrollTop = element.scrollHeight - element.clientHeight;
      const minOverflow = isRootScroller
        ? ROOT_SCROLL_OVERFLOW_EPSILON
        : WHEEL_SCROLL_BOUNDARY_EPSILON;

      if (maxScrollTop > minOverflow) {
        if (
          (deltaY < 0 && element.scrollTop > WHEEL_SCROLL_BOUNDARY_EPSILON) ||
          (deltaY > 0 && element.scrollTop + WHEEL_SCROLL_BOUNDARY_EPSILON < maxScrollTop)
        ) {
          return true;
        }

        const overscrollY = readOverscrollBehaviorY(style);
        if (overscrollY === "contain" || overscrollY === "none") {
          return true;
        }
      }
    }

    element = element.parentElement;
  }
  return false;
}

function resolveWheelTargetElement(
  target: EventTarget | null,
  documentHost: Document,
): Element | null {
  const view = documentHost.defaultView;
  if (!view) return null;
  if (target instanceof view.Element) return target;
  if (target === documentHost) return documentHost.scrollingElement ?? documentHost.documentElement;
  if (target instanceof view.Node) return target.parentElement;
  return null;
}

function readOverscrollBehaviorY(style: CSSStyleDeclaration | null | undefined): string {
  if (!style) return "";
  if (style.overscrollBehaviorY) return style.overscrollBehaviorY;
  const shorthand = style.overscrollBehavior?.trim();
  if (!shorthand) return "";
  const parts = shorthand.split(/\s+/);
  return parts[1] ?? parts[0] ?? "";
}

function normalizeWheelDelta(event: WheelEvent, windowHost: Window | null): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) {
    const viewportHeight =
      windowHost && Number.isFinite(windowHost.innerHeight) && windowHost.innerHeight > 0
        ? windowHost.innerHeight
        : 800;
    return event.deltaY * viewportHeight;
  }
  return event.deltaY;
}

function renderFatalError(root: HTMLElement, message: string): void {
  root.replaceChildren();
  const alert = document.createElement("div");
  alert.className = "sc-xblock-root sc-xblock-error";
  alert.setAttribute("role", "alert");

  const title = document.createElement("strong");
  title.textContent = "Scaffold could not be loaded.";
  const details = document.createElement("span");
  details.textContent = message;

  alert.append(title, details);
  root.append(alert);
}
