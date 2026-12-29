// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { useCreativeSceneDeferredFocus } from "./use-creative-scene-deferred-focus";

function Fixture({ scope }: { scope: string }) {
  const target = useRef<HTMLButtonElement>(null);
  const { schedule } = useCreativeSceneDeferredFocus(scope);
  return (
    <>
      <button type="button" onClick={() => schedule(() => target.current)}>
        Schedule focus
      </button>
      <button type="button" ref={target}>
        Target
      </button>
      <button type="button">Other</button>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("cancels superseded frames and leaves independently moved focus alone", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));

  const { rerender, unmount } = render(<Fixture scope="first" />);
  const trigger = screen.getByRole("button", { name: "Schedule focus" });
  const target = screen.getByRole("button", { name: "Target" });
  const other = screen.getByRole("button", { name: "Other" });
  const schedule = () => {
    trigger.focus();
    act(() => trigger.click());
  };
  const flush = () => {
    const pending = Array.from(frames.values());
    frames.clear();
    for (const callback of pending) callback(0);
  };

  schedule();
  schedule();
  expect(frames.size).toBe(1);
  other.focus();
  flush();
  expect(other).toHaveFocus();

  schedule();
  flush();
  expect(target).toHaveFocus();

  schedule();
  rerender(<Fixture scope="second" />);
  expect(frames.size).toBe(0);
  expect(trigger).toHaveFocus();

  schedule();
  unmount();
  expect(frames.size).toBe(0);
});
