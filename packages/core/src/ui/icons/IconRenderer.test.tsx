// @vitest-environment happy-dom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MediaPort } from "@/host/ports/media";
import {
  catalogIconValue,
  emojiIconValue,
  mediaIconValue,
  type IconValue,
} from "@/schemas/media/icon";

let ScaffoldServicesProvider: typeof import("@/host/providers/ScaffoldServicesProvider").ScaffoldServicesProvider;
let IconRenderer: typeof import("./IconRenderer").IconRenderer;

const { readIcons } = vi.hoisted(() => ({
  readIcons: vi.fn<() => unknown>(() => ({
    unsafe: [
      ["script", { href: "bad" }],
      ["path", { d: "M1 1h2", onclick: "bad" }],
    ],
  })),
}));

vi.mock("./lucide-icons.json", () => ({
  default: {
    get icons() {
      return readIcons();
    },
    categories: {},
  },
}));

vi.mock("./emojis.json", () => ({ default: { groups: [] } }));

const upload: MediaPort["upload"] = async () => {
  throw new Error("Unexpected media upload");
};

function createDeferredMedia() {
  let resolve!: (url: string) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<string>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function mediaView(media: MediaPort, value: IconValue) {
  return (
    <StrictMode>
      <ScaffoldServicesProvider ports={{ media }}>
        <IconRenderer value={value} decorative={false} label="Course logo" />
      </ScaffoldServicesProvider>
    </StrictMode>
  );
}

describe("IconRenderer", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ ScaffoldServicesProvider } = await import("@/host/providers/ScaffoldServicesProvider"));
    readIcons.mockClear();
    ({ IconRenderer } = await import("./IconRenderer"));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders an essential Lucide fallback without loading the catalog", () => {
    render(<IconRenderer value={catalogIconValue("info")} decorative={false} label="Info icon" />);

    const icon = screen.getByRole("img", { name: "Info icon" });
    expect(icon.tagName.toLowerCase()).toBe("svg");
    expect(icon.querySelector("circle")).not.toBeNull();
    expect(readIcons).not.toHaveBeenCalled();
  });

  it("renders emoji values as text glyphs", () => {
    render(<IconRenderer value={emojiIconValue("💡")} decorative={false} label="Light bulb" />);

    expect(screen.getByRole("img", { name: "Light bulb" }).textContent).toBe("💡");
  });

  it("drops unsupported SVG tags and unsafe attributes from catalog data", async () => {
    render(
      <IconRenderer value={catalogIconValue("unsafe")} decorative={false} label="Unsafe icon" />,
    );

    await waitFor(() => {
      const icon = screen.getByRole("img", { name: "Unsafe icon" });
      expect(icon.querySelector("script")).toBeNull();
      expect(icon.querySelector("path")).not.toBeNull();
      expect(icon.querySelector("path")?.getAttribute("onclick")).toBeNull();
    });
  });

  it("reports a catalog load failure and retains the fallback until a subsequent load", async () => {
    const catalog = await import("./catalog");
    readIcons.mockReturnValueOnce(null);
    const reportFailure = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const value = catalogIconValue("unsafe");
    const { rerender } = render(<IconRenderer value={value} decorative={false} />);

    await waitFor(() => {
      expect(reportFailure).toHaveBeenCalledWith(
        "Failed to load the icon catalog",
        new Error("Icon catalog has an unexpected shape."),
      );
    });
    expect(screen.getByRole("img", { name: "Unsafe" })).toHaveAttribute("data-kind", "fallback");

    expect(catalog.getIconCatalogState()).toEqual({
      loaded: false,
      loading: false,
      error: "Icon catalog has an unexpected shape.",
    });

    rerender(<IconRenderer value={value} decorative={false} loadFullCatalog={false} />);
    rerender(<IconRenderer value={value} decorative={false} />);
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Unsafe" })).toHaveAttribute("data-kind", "svg");
    });
    expect(catalog.getIconCatalogState()).toEqual({ loaded: true, loading: false, error: null });
  });

  it("resolves managed media icon values through the media port", async () => {
    const media: MediaPort = {
      resolve: async () => "https://example.com/logo.png",
      upload: async () => {
        throw new Error("not used");
      },
    };

    render(
      <ScaffoldServicesProvider ports={{ media }}>
        <IconRenderer
          value={mediaIconValue("logo-media-id", "University logo")}
          decorative={false}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => {
      const image = screen.getByRole("img", { name: "University logo" });
      expect(image.tagName.toLowerCase()).toBe("img");
      expect(image.getAttribute("src")).toBe("https://example.com/logo.png");
    });
  });

  it("isolates stale successes and rejections when a media ID returns", async () => {
    const first = createDeferredMedia();
    const replay = createDeferredMedia();
    const middle = createDeferredMedia();
    const current = createDeferredMedia();
    const resolve = vi
      .fn<MediaPort["resolve"]>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(replay.promise)
      .mockReturnValueOnce(middle.promise)
      .mockReturnValueOnce(current.promise);
    const media = { resolve, upload };
    const a = mediaIconValue("a");
    const { rerender } = render(mediaView(media, a));
    rerender(mediaView(media, mediaIconValue("b")));
    rerender(mediaView(media, a));

    expect(resolve.mock.calls).toEqual([["a"], ["a"], ["b"], ["a"]]);

    await act(async () => {
      first.resolve("/strict-replay-stale.png");
      replay.resolve("/first-a.png");
    });
    expect(screen.getByRole("img", { name: "Course logo" })).toHaveTextContent("CL");

    await act(async () => {
      current.resolve("/current-a.png");
    });
    expect(screen.getByRole("img", { name: "Course logo" })).toHaveAttribute(
      "src",
      "/current-a.png",
    );

    await act(async () => {
      middle.reject(new Error("Stale media request failed"));
    });
    expect(screen.getByRole("img", { name: "Course logo" })).toHaveAttribute(
      "src",
      "/current-a.png",
    );
  });

  it("requires fresh media across port changes, emoji, catalog and remount", async () => {
    const replaced = createDeferredMedia();
    const failed = createDeferredMedia();
    const beforeCatalog = createDeferredMedia();
    const beforeUnmount = createDeferredMedia();
    const replayRemount = createDeferredMedia();
    const afterRemount = createDeferredMedia();
    const oldResolve = vi
      .fn<MediaPort["resolve"]>()
      .mockResolvedValueOnce("/strict-replay.png")
      .mockResolvedValueOnce("/old-port.png");
    const resolve = vi
      .fn<MediaPort["resolve"]>()
      .mockReturnValueOnce(replaced.promise)
      .mockReturnValueOnce(failed.promise)
      .mockReturnValueOnce(beforeCatalog.promise)
      .mockReturnValueOnce(beforeUnmount.promise)
      .mockReturnValueOnce(replayRemount.promise)
      .mockReturnValueOnce(afterRemount.promise);
    const media = { resolve, upload };
    const value = mediaIconValue("a");
    const { rerender, unmount } = render(mediaView({ resolve: oldResolve, upload }, value));
    const icon = () => screen.getByRole("img", { name: "Course logo" });
    await waitFor(() => expect(icon()).toHaveAttribute("src", "/old-port.png"));

    rerender(mediaView(media, value));
    expect(icon()).toHaveTextContent("CL");
    await act(async () => {
      replaced.resolve("/new-port.png");
    });
    expect(icon()).toHaveAttribute("src", "/new-port.png");

    rerender(mediaView(media, emojiIconValue("💡")));
    expect(icon()).toHaveTextContent("💡");
    rerender(mediaView(media, value));
    await act(async () => {
      failed.reject(new Error("Current media request failed"));
    });
    expect(icon()).toHaveTextContent("CL");

    rerender(mediaView(media, catalogIconValue("info")));
    expect(icon()).toHaveAttribute("data-kind", "svg");
    rerender(mediaView(media, value));
    rerender(mediaView(media, catalogIconValue("info")));
    rerender(mediaView(media, value));
    await act(async () => {
      beforeCatalog.resolve("/before-catalog.png");
    });
    expect(icon()).toHaveTextContent("CL");

    unmount();
    render(mediaView(media, value));
    await act(async () => {
      beforeUnmount.resolve("/before-unmount.png");
      replayRemount.resolve("/strict-replay-remount.png");
    });
    expect(icon()).toHaveTextContent("CL");
    await act(async () => {
      afterRemount.resolve("/after-remount.png");
    });
    expect(icon()).toHaveAttribute("src", "/after-remount.png");
    expect(resolve.mock.calls).toEqual([["a"], ["a"], ["a"], ["a"], ["a"], ["a"]]);
  });
});
