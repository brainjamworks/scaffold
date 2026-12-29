// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createXBlockBridgeLifecycleMessage } from "../bridge/protocol";
import { createIsolatedScaffoldFrame, scrollHostForFrame } from "./create-isolated-scaffold-frame";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("createIsolatedScaffoldFrame", () => {
  it("permits embedded learner content to enter fullscreen", () => {
    const container = document.createElement("div");
    document.body.append(container);

    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-fullscreen",
      initPayload: {},
      title: "Scaffold content",
    });

    expect(frame.iframe.allowFullscreen).toBe(true);
    expect(frame.iframe.getAttribute("allow")).toBe("fullscreen");

    frame.destroy();
  });

  it("lets Studio shrink the default frame while retaining the standalone height", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/studio-inner.html",
      sessionId: "studio",
      initPayload: {},
      title: "Scaffold editor",
    });

    expect(frame.iframe.style.height).toBe("640px");
    expect(frame.iframe.style.minHeight).toBe("var(--sc-xblock-frame-min-height, 640px)");
    frame.destroy();
  });

  it("preserves bridge-driven height without CSS overflow clipping", () => {
    const container = document.createElement("div");
    document.body.append(container);

    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-1",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
    });

    expect(frame.iframe.getAttribute("scrolling")).toBeNull();
    expect(frame.iframe.style.overflow).toBe("");
    expect(frame.iframe.style.minHeight).toBe("0px");
    expect(frame.iframe.style.height).toBe("0px");

    frame.destroy();
  });

  it("allows a zero-minimum learner frame to grow and then shrink", () => {
    const container = document.createElement("div");
    const heightChanges: number[] = [];
    document.body.append(container);

    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-resize",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
      onHeightChanged(height) {
        heightChanges.push(height);
      },
    });

    expect(frame.iframe.style.height).toBe("0px");
    dispatchInnerHeight(frame.iframe, 641.2);
    expect(frame.iframe.style.height).toBe("642px");
    dispatchInnerHeight(frame.iframe, 279.1);
    expect(frame.iframe.style.height).toBe("280px");
    expect(heightChanges).toEqual([642, 280]);

    frame.destroy();
  });

  it("scrolls the host window when the inner document cannot consume a wheel gesture", () => {
    const container = document.createElement("div");
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    document.body.append(container);

    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-scroll",
      initPayload: {},
      title: "Scaffold content",
    });

    window.dispatchEvent(
      new MessageEvent("message", {
        data: createXBlockBridgeLifecycleMessage({
          sessionId: "session-scroll",
          type: "inner.scrollRequested",
          payload: { deltaY: 72 },
        }),
        origin: "https://scaffold.example",
        source: frame.iframe.contentWindow,
      }),
    );

    expect(scrollBy).toHaveBeenCalledWith({ top: 72, left: 0, behavior: "auto" });
    frame.destroy();
  });

  it("scrolls the nearest scrollable host ancestor without double-scrolling window", () => {
    const hostViewport = createScrollableBox({
      scrollHeight: 900,
      clientHeight: 280,
      scrollTop: 0,
    });
    const container = document.createElement("div");
    hostViewport.append(container);
    document.body.append(hostViewport);

    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-scroll-ancestor",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
    });

    dispatchInnerScroll(frame.iframe, "session-scroll-ancestor", 120);

    expect(hostViewport.scrollTop).toBe(120);
    expect(scrollBy).not.toHaveBeenCalled();
    frame.destroy();
  });

  it("chains remaining scroll across nested constrained host containers and direction boundaries before falling back to window", () => {
    const outerViewport = createScrollableBox({
      scrollHeight: 800,
      clientHeight: 400,
      scrollTop: 0,
    });
    const innerViewport = createScrollableBox({
      scrollHeight: 500,
      clientHeight: 260,
      scrollTop: 210,
    });
    const container = document.createElement("div");
    innerViewport.append(container);
    outerViewport.append(innerViewport);
    document.body.append(outerViewport);

    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-nested-scroll",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
    });

    // Inner has 30px remaining (240 - 210); chains remaining 90px to outer without touching window.
    dispatchInnerScroll(frame.iframe, "session-nested-scroll", 120);
    expect(innerViewport.scrollTop).toBe(240);
    expect(outerViewport.scrollTop).toBe(90);
    expect(scrollBy).not.toHaveBeenCalled();

    // Upward wheel at inner top chains upward to outer without touching window.
    innerViewport.scrollTop = 0;
    dispatchInnerScroll(frame.iframe, "session-nested-scroll", -50);
    expect(innerViewport.scrollTop).toBe(0);
    expect(outerViewport.scrollTop).toBe(40);
    expect(scrollBy).not.toHaveBeenCalled();

    // Once outer also hits its top boundary, only the remaining delta falls back to window.
    dispatchInnerScroll(frame.iframe, "session-nested-scroll", -100);
    expect(outerViewport.scrollTop).toBe(0);
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith({ top: -60, left: 0, behavior: "auto" });

    frame.destroy();
  });

  it("skips non-overflowing scroll wrappers and respects overscroll containment on overflowing host ancestors", () => {
    const outerViewport = createScrollableBox({
      scrollHeight: 800,
      clientHeight: 400,
      scrollTop: 0,
    });
    const nonOverflowingWrapper = createScrollableBox({
      scrollHeight: 260,
      clientHeight: 260,
      scrollTop: 0,
    });
    nonOverflowingWrapper.style.overscrollBehaviorY = "contain";
    const container = document.createElement("div");
    nonOverflowingWrapper.append(container);
    outerViewport.append(nonOverflowingWrapper);
    document.body.append(outerViewport);

    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const frame = createIsolatedScaffoldFrame({
      container,
      innerUrl: "https://scaffold.example/student-inner.html",
      sessionId: "session-non-overflow",
      initPayload: {},
      title: "Scaffold content",
      minHeight: 0,
    });

    dispatchInnerScroll(frame.iframe, "session-non-overflow", 80);
    expect(outerViewport.scrollTop).toBe(80);
    expect(scrollBy).not.toHaveBeenCalled();

    // An overflowing ancestor with overscroll-behavior: contain absorbs scroll up to its boundary
    // and does not leak to window.
    outerViewport.style.overscrollBehaviorY = "contain";
    outerViewport.scrollTop = 380;
    dispatchInnerScroll(frame.iframe, "session-non-overflow", 100);
    expect(outerViewport.scrollTop).toBe(400);
    expect(scrollBy).not.toHaveBeenCalled();

    frame.destroy();
  });

  it("chains upward through a same-origin parent frame when the immediate host document cannot scroll", () => {
    const topViewport = createScrollableBox({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    const outerFrameElement = document.createElement("iframe");
    topViewport.append(outerFrameElement);
    document.body.append(topViewport);

    const innerHostScrollBy = vi.fn();
    const topScrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    const innerHostDoc = document.implementation.createHTMLDocument("Nested host");
    const innerContainer = innerHostDoc.createElement("div");
    const innerIframe = innerHostDoc.createElement("iframe");
    innerContainer.append(innerIframe);
    innerHostDoc.body.append(innerContainer);

    const fakeInnerHostWindow = {
      parent: window,
      frameElement: outerFrameElement,
      scrollY: 0,
      scrollBy: innerHostScrollBy,
      getComputedStyle: (el: Element) => window.getComputedStyle(el),
    };
    Object.defineProperty(innerHostDoc, "defaultView", {
      configurable: true,
      value: fakeInnerHostWindow,
    });

    scrollHostForFrame(innerIframe, 110);

    expect(topViewport.scrollTop).toBe(110);
    expect(innerHostScrollBy).not.toHaveBeenCalled();
    expect(topScrollBy).not.toHaveBeenCalled();
  });
});

function createScrollableBox({
  scrollHeight,
  clientHeight,
  scrollTop,
}: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}): HTMLDivElement {
  const el = document.createElement("div");
  el.style.overflowY = "auto";
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    writable: true,
    value: scrollTop,
  });
  return el;
}

function dispatchInnerScroll(iframe: HTMLIFrameElement, sessionId: string, deltaY: number): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: createXBlockBridgeLifecycleMessage({
        sessionId,
        type: "inner.scrollRequested",
        payload: { deltaY },
      }),
      origin: "https://scaffold.example",
      source: iframe.contentWindow,
    }),
  );
}

function dispatchInnerHeight(iframe: HTMLIFrameElement, height: number): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: createXBlockBridgeLifecycleMessage({
        sessionId: "session-resize",
        type: "inner.heightChanged",
        payload: { height },
      }),
      origin: "https://scaffold.example",
      source: iframe.contentWindow,
    }),
  );
}
