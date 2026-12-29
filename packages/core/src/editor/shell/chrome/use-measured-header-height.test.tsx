// @vitest-environment happy-dom

import { cleanup, render, type RenderResult } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useMeasuredHeaderHeight } from "./use-measured-header-height";

function Harness() {
  const headerRef = useRef<HTMLElement | null>(null);
  const targetRef = useRef<HTMLElement | null>(null);
  useMeasuredHeaderHeight(headerRef, targetRef);
  return (
    <div>
      <header ref={headerRef} />
      <main ref={targetRef} />
    </div>
  );
}

function renderHarness(): RenderResult & { header: HTMLElement; target: HTMLElement } {
  const view = render(<Harness />);
  const header = view.container.querySelector("header");
  const target = view.container.querySelector("main");
  if (!header || !target) throw new Error("expected header and target elements");
  return { ...view, header, target };
}

class FakeResizeObserver implements ResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly unobserve = vi.fn();

  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
}

afterEach(() => {
  cleanup();
  FakeResizeObserver.instances.length = 0;
  vi.unstubAllGlobals();
});

describe("useMeasuredHeaderHeight", () => {
  it("measures the border-box height and follows ResizeObserver updates", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const { header, target } = renderHarness();
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 57));

    expect(FakeResizeObserver.instances).toHaveLength(1);
    expect(FakeResizeObserver.instances[0]?.observe).toHaveBeenCalledTimes(1);
    expect(target.style.getPropertyValue("--sc-editor-header-height")).toBe("0px");

    const instance = FakeResizeObserver.instances[0];
    instance?.callback([], instance);
    expect(target.style.getPropertyValue("--sc-editor-header-height")).toBe("57px");
  });

  it("disconnects on unmount", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const { unmount } = renderHarness();

    unmount();

    expect(FakeResizeObserver.instances[0]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("falls back to a synchronous measure without ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const { target } = renderHarness();

    expect(target.style.getPropertyValue("--sc-editor-header-height")).toBe("0px");
  });
});
