// @vitest-environment happy-dom

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ScaffoldColorMode } from "@/theme/state/color-mode";

import { useLearnerColorMode } from "./learner-color-mode";

const originalMatchMedia = window.matchMedia;

afterEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: originalMatchMedia,
  });
});

describe("useLearnerColorMode", () => {
  it("prefers a live host mode over the browser preference", () => {
    const media = installMatchMedia(true);
    const { result, rerender } = renderHook(
      ({ hostColorMode }: { hostColorMode: ScaffoldColorMode | undefined }) =>
        useLearnerColorMode(hostColorMode),
      { initialProps: { hostColorMode: "light" as ScaffoldColorMode | undefined } },
    );

    expect(result.current).toBe("light");

    rerender({ hostColorMode: "dark" });
    expect(result.current).toBe("dark");

    act(() => media.setMatches(false));
    expect(result.current).toBe("dark");

    rerender({ hostColorMode: undefined });
    expect(result.current).toBe("light");
  });

  it.each([
    { matches: false, expected: "light" },
    { matches: true, expected: "dark" },
  ] as const)(
    "uses the browser preference when it resolves to $expected",
    ({ matches, expected }) => {
      installMatchMedia(matches);

      const { result } = renderHook(() => useLearnerColorMode());

      expect(result.current).toBe(expected);
    },
  );

  it("uses the host override or a light fallback on the server", () => {
    installMatchMedia(true);
    const matchMedia = vi.spyOn(window, "matchMedia");

    function ServerAppearance({ mode }: { mode?: ScaffoldColorMode }) {
      return useLearnerColorMode(mode);
    }

    expect(renderToString(createElement(ServerAppearance))).toBe("light");
    expect(renderToString(createElement(ServerAppearance, { mode: "dark" }))).toBe("dark");
    expect(matchMedia).not.toHaveBeenCalled();
  });

  it("updates when the browser preference changes", () => {
    const media = installMatchMedia(false);
    const { result } = renderHook(() => useLearnerColorMode());

    act(() => media.setMatches(true));

    expect(result.current).toBe("dark");
  });

  it("falls back to light when matchMedia is unavailable or throws", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: undefined,
    });
    const unavailable = renderHook(() => useLearnerColorMode());
    expect(unavailable.result.current).toBe("light");
    unavailable.unmount();

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => {
        throw new Error("blocked");
      },
    });
    const throwing = renderHook(() => useLearnerColorMode());
    expect(throwing.result.current).toBe("light");
  });

  it("removes its media-query listener on unmount", () => {
    const media = installMatchMedia(false);
    const { unmount } = renderHook(() => useLearnerColorMode());

    expect(media.addEventListener).toHaveBeenCalledOnce();
    unmount();
    expect(media.removeEventListener).toHaveBeenCalledWith("change", expect.any(Function));
  });
});

function installMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<
    (event: Event & Pick<MediaQueryListEvent, "matches" | "media">) => void
  >();
  const addEventListener = vi.fn(
    (
      _type: "change",
      listener: (event: Event & Pick<MediaQueryListEvent, "matches" | "media">) => void,
    ) => {
      listeners.add(listener);
    },
  );
  const removeEventListener = vi.fn(
    (
      _type: "change",
      listener: (event: Event & Pick<MediaQueryListEvent, "matches" | "media">) => void,
    ) => {
      listeners.delete(listener);
    },
  );
  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener,
    removeEventListener,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => mediaQueryList),
  });

  return {
    addEventListener,
    removeEventListener,
    setMatches(next: boolean) {
      matches = next;
      const event = Object.assign(new Event("change"), { matches, media: mediaQueryList.media });
      for (const listener of listeners) listener(event);
    },
  };
}
