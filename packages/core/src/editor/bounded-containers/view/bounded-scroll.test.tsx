import { requirePresent } from "@/document/authoring/testing/require-present";
// @vitest-environment happy-dom

import { cleanup, render, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  BOUNDED_SCROLL_END_ATTR,
  BOUNDED_SCROLL_OVERFLOW_ATTR,
  BOUNDED_SCROLL_VIEWPORT_SELECTOR,
  resolveBoundedScrollAffordanceState,
  syncBoundedScrollAffordance,
  useBoundedScrollAffordance,
} from "./bounded-scroll";

interface TestLaneMetrics {
  clientHeight: number;
  scrollHeight: number;
}

function mockLaneMetrics(metricsById: Record<string, TestLaneMetrics>) {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function clientHeight(
    this: HTMLElement,
  ) {
    return metricsById[this.dataset.testLane ?? ""]?.clientHeight ?? 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function scrollHeight(
    this: HTMLElement,
  ) {
    return metricsById[this.dataset.testLane ?? ""]?.scrollHeight ?? this.clientHeight;
  });
}

function BoundedScrollRoot({ inputWidth = "8ch" }: { inputWidth?: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useBoundedScrollAffordance(rootRef);

  return (
    <div ref={rootRef} data-test-root="">
      <div data-bounded-scroll="" data-test-lane="first">
        <input aria-label="First answer" style={{ width: inputWidth }} />
      </div>
      <div data-bounded-scroll="" data-test-lane="second">
        Second lane
      </div>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bounded scroll affordance", () => {
  it("treats two pixels of layout noise as fitting content", () => {
    expect(
      resolveBoundedScrollAffordanceState({
        clientHeight: 120,
        scrollHeight: 121,
        scrollTop: 0,
      }),
    ).toEqual({ atEnd: true, overflowing: false });
  });

  it("does not let the visible hint row create its own overflow", () => {
    expect(
      resolveBoundedScrollAffordanceState({
        availableHeight: 441,
        clientHeight: 421,
        scrollHeight: 441,
        scrollTop: 20,
      }),
    ).toEqual({ atEnd: true, overflowing: false });
  });

  it("keeps genuine overflow when the content exceeds the complete frame", () => {
    expect(
      resolveBoundedScrollAffordanceState({
        availableHeight: 237,
        clientHeight: 217,
        scrollHeight: 264,
        scrollTop: 0,
      }),
    ).toEqual({ atEnd: false, overflowing: true });
  });

  it("tracks overflow and the end of every registered viewport", () => {
    mockLaneMetrics({
      first: { clientHeight: 120, scrollHeight: 240 },
      second: { clientHeight: 120, scrollHeight: 120 },
    });

    const { container } = render(<BoundedScrollRoot />);
    const lanes = container.querySelectorAll<HTMLElement>(BOUNDED_SCROLL_VIEWPORT_SELECTOR);
    const firstLane = requirePresent(lanes[0]);
    const secondLane = requirePresent(lanes[1]);

    expect(firstLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
    expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    expect(secondLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(false);
    expect(secondLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);

    firstLane.scrollTop = 120;
    firstLane.dispatchEvent(new Event("scroll"));

    expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);
  });

  it("remeasures viewports after descendant content changes", async () => {
    const metrics = {
      first: { clientHeight: 120, scrollHeight: 120 },
      second: { clientHeight: 120, scrollHeight: 120 },
    };
    mockLaneMetrics(metrics);

    const { container, rerender } = render(<BoundedScrollRoot />);
    const lanes = container.querySelectorAll<HTMLElement>(BOUNDED_SCROLL_VIEWPORT_SELECTOR);

    metrics.first.scrollHeight = 240;
    metrics.second.scrollHeight = 180;
    rerender(<BoundedScrollRoot inputWidth="20ch" />);

    await waitFor(() => {
      expect(
        Array.from(lanes).every((lane) => lane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)),
      ).toBe(true);
    });
  });

  it("remeasures viewports when the bounded root regains layout dimensions", () => {
    const observedTargets = new Set<Element>();
    let triggerResize: (target: Element) => void = () => {
      throw new Error("ResizeObserver was not constructed");
    };

    class TestResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        triggerResize = (target: Element) => {
          callback(
            [
              {
                target,
                contentRect: target.getBoundingClientRect(),
                borderBoxSize: [],
                contentBoxSize: [],
                devicePixelContentBoxSize: [],
              },
            ],
            this,
          );
        };
      }

      disconnect = vi.fn();
      observe = vi.fn((target: Element) => observedTargets.add(target));
      unobserve = vi.fn((target: Element) => observedTargets.delete(target));
    }

    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const metrics = {
      first: { clientHeight: 0, scrollHeight: 0 },
      second: { clientHeight: 0, scrollHeight: 0 },
    };
    mockLaneMetrics(metrics);

    const { container } = render(<BoundedScrollRoot />);
    const root = container.querySelector<HTMLElement>("[data-test-root]");
    const lanes = container.querySelectorAll<HTMLElement>(BOUNDED_SCROLL_VIEWPORT_SELECTOR);

    expect(root).not.toBeNull();
    expect(observedTargets.has(requirePresent(root))).toBe(true);

    metrics.first = { clientHeight: 120, scrollHeight: 240 };
    metrics.second = { clientHeight: 120, scrollHeight: 180 };
    triggerResize(requirePresent(root));

    expect(Array.from(lanes).every((lane) => lane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR))).toBe(
      true,
    );
  });

  it("disconnects observers and viewport listeners on unmount", () => {
    const mutationDisconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const removeEventListener = vi.spyOn(HTMLElement.prototype, "removeEventListener");
    const resizeDisconnect = vi.fn();

    class TestResizeObserver implements ResizeObserver {
      disconnect = resizeDisconnect;
      observe = vi.fn();
      unobserve = vi.fn();
    }

    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    mockLaneMetrics({
      first: { clientHeight: 120, scrollHeight: 120 },
      second: { clientHeight: 120, scrollHeight: 120 },
    });

    const { unmount } = render(<BoundedScrollRoot />);
    unmount();

    expect(mutationDisconnect).toHaveBeenCalledTimes(1);
    expect(resizeDisconnect).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledWith("scroll", expect.any(Function));
  });

  it("remeasures viewports after Layer state/hidden mutations, media loads, and synchronous sync calls", async () => {
    const metrics = {
      first: { clientHeight: 120, scrollHeight: 120 },
      second: { clientHeight: 120, scrollHeight: 120 },
    };
    mockLaneMetrics(metrics);

    const { container } = render(<BoundedScrollRoot />);
    const lanes = container.querySelectorAll<HTMLElement>(BOUNDED_SCROLL_VIEWPORT_SELECTOR);
    const firstLane = requirePresent(lanes[0]);
    const layer = document.createElement("div");
    layer.dataset["layerState"] = "inactive";
    layer.hidden = true;
    firstLane.append(layer);

    // Layer switch updates data-layer-state / hidden without changing style or childList.
    metrics.first.scrollHeight = 260;
    layer.hidden = false;
    layer.dataset["layerState"] = "active";

    await waitFor(() => {
      expect(firstLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
      expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    });

    // Reverse seek to end then back to middle updates synchronously via syncBoundedScrollAffordance.
    firstLane.scrollTop = 140;
    expect(syncBoundedScrollAffordance(firstLane)).toEqual({ atEnd: true, overflowing: true });
    expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);

    firstLane.scrollTop = 40;
    expect(syncBoundedScrollAffordance(firstLane)).toEqual({ atEnd: false, overflowing: true });
    expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);

    // Fill-mode overflow:hidden suppresses scroll hints/masks cleanly.
    firstLane.style.overflowY = "hidden";
    expect(syncBoundedScrollAffordance(firstLane)).toEqual({ atEnd: true, overflowing: false });
    expect(firstLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(false);
    expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(true);

    // Media load inside a scrollable lane remeasures overflow affordance.
    firstLane.style.overflowY = "auto";
    metrics.second.scrollHeight = 220;
    const image = document.createElement("img");
    requirePresent(lanes[1]).append(image);
    image.dispatchEvent(new Event("load"));

    await waitFor(() => {
      expect(requirePresent(lanes[1]).hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
      expect(requirePresent(lanes[1]).hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    });
  });

  it("avoids synchronous measurements on paint-only opacity/transform/clip-path animation ticks while keeping geometry changes, dynamic mounts, and cleanup accurate", async () => {
    const observedTargets = new Set<Element>();
    const unobserveSpy = vi.fn((target: Element) => observedTargets.delete(target));
    const observeSpy = vi.fn((target: Element) => observedTargets.add(target));

    class TestResizeObserver implements ResizeObserver {
      disconnect = vi.fn(() => observedTargets.clear());
      observe = observeSpy;
      unobserve = unobserveSpy;
    }

    vi.stubGlobal("ResizeObserver", TestResizeObserver);

    const metrics: Record<string, TestLaneMetrics> = {
      first: { clientHeight: 120, scrollHeight: 120 },
      second: { clientHeight: 120, scrollHeight: 120 },
      dynamic: { clientHeight: 120, scrollHeight: 260 },
    };
    const scrollHeightSpy = vi
      .spyOn(HTMLElement.prototype, "scrollHeight", "get")
      .mockImplementation(function scrollHeight(this: HTMLElement) {
        return metrics[this.dataset.testLane ?? ""]?.scrollHeight ?? this.clientHeight;
      });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function clientHeight(
      this: HTMLElement,
    ) {
      return metrics[this.dataset.testLane ?? ""]?.clientHeight ?? 0;
    });

    const { container, unmount } = render(<BoundedScrollRoot inputWidth="8ch" />);
    const root = requirePresent(container.querySelector<HTMLElement>("[data-test-root]"));
    const firstLane = requirePresent(
      container.querySelector<HTMLElement>('[data-test-lane="first"]'),
    );
    const input = requirePresent(firstLane.querySelector<HTMLInputElement>("input"));

    await Promise.resolve();
    const querySpy = vi.spyOn(root, "querySelectorAll");
    const styleSpy = vi.spyOn(window, "getComputedStyle");
    scrollHeightSpy.mockClear();

    // 1. 30 frames of paint-only animation style ticks (including on an element that also has layout width: 8ch)
    //    must perform ZERO queries, ZERO computed-style reads, and ZERO layout scrollHeight measurements!
    for (let frame = 0; frame < 30; frame += 1) {
      input.style.opacity = String((frame + 1) / 30);
      input.style.transform = `translateY(${30 - frame}px) scale(${1 + frame * 0.002})`;
      input.style.clipPath = `inset(0% 0% ${30 - frame}% 0%)`;
      input.style.outline = "3px solid currentColor";
      input.style.outlineOffset = "2px";
      input.style.pointerEvents = frame % 2 === 0 ? "none" : "";
    }
    await Promise.resolve();

    expect(querySpy).not.toHaveBeenCalled();
    expect(styleSpy).not.toHaveBeenCalled();
    expect(scrollHeightSpy).not.toHaveBeenCalled();

    // 2. Real geometry inline style change (height / width / overflowY) DOES remeasure and update affordance!
    requirePresent(metrics.first).scrollHeight = 260;
    input.style.height = "120px";
    await waitFor(() => {
      expect(firstLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
      expect(firstLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
    });
    expect(scrollHeightSpy).toHaveBeenCalled();
    // Attribute-only geometry change does not need to re-scan the entire DOM with querySelectorAll.
    expect(querySpy).not.toHaveBeenCalled();

    // 3. Dynamic mount of a new [data-bounded-scroll] lane discovers, observes, and measures it; removal cleans it up!
    const dynamicLane = document.createElement("div");
    dynamicLane.setAttribute("data-bounded-scroll", "");
    dynamicLane.dataset.testLane = "dynamic";
    const removeListenerSpy = vi.spyOn(dynamicLane, "removeEventListener");
    root.append(dynamicLane);

    await waitFor(() => {
      expect(dynamicLane.hasAttribute(BOUNDED_SCROLL_OVERFLOW_ATTR)).toBe(true);
      expect(dynamicLane.hasAttribute(BOUNDED_SCROLL_END_ATTR)).toBe(false);
      expect(observedTargets.has(dynamicLane)).toBe(true);
    });

    dynamicLane.remove();
    await waitFor(() => {
      expect(unobserveSpy).toHaveBeenCalledWith(dynamicLane);
      expect(removeListenerSpy).toHaveBeenCalledWith("scroll", expect.any(Function));
    });

    unmount();
  });
});
