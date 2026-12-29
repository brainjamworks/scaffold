// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { CodeBlockSurface } from "./CodeBlockSurface";
import { emptyCodeBlockData } from "./content";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function deferredWrite() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function mountCopySurface(writeText: (text: string) => Promise<void>) {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  return render(
    <CodeBlockSurface code="example" data={emptyCodeBlockData()} languageControl={null}>
      <pre>example</pre>
    </CodeBlockSurface>,
  );
}

it("keeps the newest clipboard result and a single reset when writes finish out of order", async () => {
  const older = deferredWrite();
  const newer = deferredWrite();
  const writeText = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  mountCopySurface(writeText);
  const button = screen.getByRole("button", { name: "Copy code" });
  fireEvent.click(button);
  fireEvent.click(button);
  await act(async () => newer.resolve());
  await act(async () => older.reject(new Error("Clipboard denied")));
  expect(screen.getByRole("status").textContent).toBe("Code copied to clipboard");
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => {
    vi.advanceTimersByTime(2000);
  });
  expect(screen.getByRole("status").textContent).toBe("");
});

it("announces a current failure and lets the next request retry successfully", async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error("Clipboard denied"))
    .mockResolvedValueOnce(undefined);
  const { unmount } = mountCopySurface(writeText);
  const button = screen.getByRole("button", { name: "Copy code" });
  await act(async () => {
    fireEvent.click(button);
  });
  expect(screen.getByRole("status").textContent).toBe("Could not copy code to clipboard");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(screen.getByRole("status").textContent).toBe("Code copied to clipboard");
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not install a reset timer when a pending clipboard write finishes after unmount", async () => {
  const pending = deferredWrite();
  const { unmount } = mountCopySurface(() => pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  unmount();
  await act(async () => pending.resolve());
  expect(vi.getTimerCount()).toBe(0);
});
