// @vitest-environment happy-dom

import "@testing-library/jest-dom/vitest";

import type { PortableSceneMediaSourceV1 } from "@scaffold/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PortableSceneRenderer, useSceneResolvedMedia, type SceneMediaPort } from "./index";
import {
  createThreeClueGameFixture,
  mustCompileScene,
  TEST_AUDIO_DATA_URL,
  TEST_IMAGE_DATA_URL,
} from "./__tests__/portable-scene-runtime-fixtures";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function MediaResolutionProbe({
  source,
  mediaType = "image",
  mediaPort,
}: {
  readonly source: PortableSceneMediaSourceV1;
  readonly mediaType?: "image" | "audio";
  readonly mediaPort: SceneMediaPort | null;
}) {
  const { state, reportLoadError } = useSceneResolvedMedia(source, mediaType, mediaPort);
  return (
    <div
      data-testid="media-probe"
      data-status={state.status}
      data-url={state.status === "ready" ? state.url : ""}
      data-reason={state.status === "fallback" ? state.reason : ""}
      data-detail={state.status === "fallback" ? state.detail : ""}
    >
      <button type="button" onClick={reportLoadError}>
        Report load error
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useSceneResolvedMedia deferred resolution lifecycle", () => {
  it("ignores deferred mediaPort.resolve success and failure after unmount with no stale updates or console errors", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    // 1. Deferred success settling after unmount.
    const deferredSuccess = createDeferred<string>();
    const successPort: SceneMediaPort = {
      resolve: vi.fn(() => deferredSuccess.promise),
    };
    const first = render(
      <MediaResolutionProbe
        source={{ mode: "managed", mediaId: "unmount-success-1" }}
        mediaPort={successPort}
      />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    first.unmount();

    await act(async () => {
      deferredSuccess.resolve(TEST_IMAGE_DATA_URL);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();

    // 2. Deferred failure (rejection) settling after unmount.
    const deferredFailure = createDeferred<string>();
    const failurePort: SceneMediaPort = {
      resolve: vi.fn(() => deferredFailure.promise),
    };
    const second = render(
      <MediaResolutionProbe
        source={{ mode: "managed", mediaId: "unmount-failure-1" }}
        mediaPort={failurePort}
      />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    second.unmount();

    await act(async () => {
      deferredFailure.reject(new Error("404 after unmount"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("ignores stale deferred mediaPort.resolve success and failure after swapping managed sources", async () => {
    const deferredA = createDeferred<string>();
    const deferredB = createDeferred<string>();
    const deferredC = createDeferred<string>();
    const port: SceneMediaPort = {
      resolve: vi.fn((mediaId: string) => {
        if (mediaId === "asset-a") return deferredA.promise;
        if (mediaId === "asset-b") return deferredB.promise;
        if (mediaId === "asset-c") return deferredC.promise;
        throw new Error(`Unexpected mediaId ${mediaId}`);
      }),
    };

    const { rerender } = render(
      <MediaResolutionProbe source={{ mode: "managed", mediaId: "asset-a" }} mediaPort={port} />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    // Swap managed A -> managed B while A is still pending.
    rerender(
      <MediaResolutionProbe source={{ mode: "managed", mediaId: "asset-b" }} mediaPort={port} />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    // Late success from A must NOT overwrite B's loading state.
    await act(async () => {
      deferredA.resolve("https://cdn.example.test/stale-a.png");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-url", "");

    // B resolves cleanly.
    await act(async () => {
      deferredB.resolve("https://cdn.example.test/fresh-b.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/fresh-b.png",
      );
    });

    // Swap managed B -> managed C, then swap C -> external while C is pending and reject C late.
    rerender(
      <MediaResolutionProbe source={{ mode: "managed", mediaId: "asset-c" }} mediaPort={port} />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    rerender(
      <MediaResolutionProbe
        source={{ mode: "external", src: "https://cdn.example.test/external-d.png" }}
        mediaPort={port}
      />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
    expect(screen.getByTestId("media-probe")).toHaveAttribute(
      "data-url",
      "https://cdn.example.test/external-d.png",
    );

    // Late rejection from C must NOT overwrite external D's ready state.
    await act(async () => {
      deferredC.reject(new Error("Stale C failure"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
    expect(screen.getByTestId("media-probe")).toHaveAttribute(
      "data-url",
      "https://cdn.example.test/external-d.png",
    );
  });

  it("ignores late rejection from an earlier managed source after swapping to a newer managed source", async () => {
    const deferredOld = createDeferred<string>();
    const deferredNew = createDeferred<string>();
    const port: SceneMediaPort = {
      resolve: vi.fn((mediaId: string) =>
        mediaId === "old-asset" ? deferredOld.promise : deferredNew.promise,
      ),
    };

    const { rerender } = render(
      <MediaResolutionProbe source={{ mode: "managed", mediaId: "old-asset" }} mediaPort={port} />,
    );
    rerender(
      <MediaResolutionProbe source={{ mode: "managed", mediaId: "new-asset" }} mediaPort={port} />,
    );

    // Resolve the newer source first.
    await act(async () => {
      deferredNew.resolve("https://cdn.example.test/new-asset.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/new-asset.png",
      );
    });

    // Late rejection from the older source must NOT clobber the newer ready state.
    await act(async () => {
      deferredOld.reject(new Error("Old asset failed"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
    expect(screen.getByTestId("media-probe")).toHaveAttribute(
      "data-url",
      "https://cdn.example.test/new-asset.png",
    );
  });

  it("clears stale resolved URL and load-failed state across mediaPort swaps and source round-trips", async () => {
    const firstPortDeferred = createDeferred<string>();
    const secondPortDeferred = createDeferred<string>();

    const port1: SceneMediaPort = {
      resolve: vi.fn(() => firstPortDeferred.promise),
    };
    const port2: SceneMediaPort = {
      resolve: vi.fn(() => secondPortDeferred.promise),
    };

    const source: PortableSceneMediaSourceV1 = { mode: "managed", mediaId: "shared-asset" };
    const { rerender } = render(<MediaResolutionProbe source={source} mediaPort={port1} />);

    await act(async () => {
      firstPortDeferred.resolve("https://cdn.example.test/port1.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/port1.png",
      );
    });

    // Simulate a DOM load error on port1's URL.
    fireEvent.click(screen.getByRole("button", { name: "Report load error" }));
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "fallback");
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-reason", "load-failed");

    // Swapping mediaPort for the SAME mediaId must immediately drop stale port1 URL and load-failed state.
    rerender(<MediaResolutionProbe source={source} mediaPort={port2} />);
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    await act(async () => {
      secondPortDeferred.resolve("https://cdn.example.test/port2.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/port2.png",
      );
    });

    // Source round-trip A (resolved) -> B (pending) -> A (new pending) must not flash stale A URL.
    const roundTripB = createDeferred<string>();
    const roundTripA2 = createDeferred<string>();
    let aCalls = 0;
    const roundTripPort: SceneMediaPort = {
      resolve: vi.fn((mediaId: string) => {
        if (mediaId === "asset-rt-a") {
          aCalls += 1;
          return aCalls === 1
            ? Promise.resolve("https://cdn.example.test/rt-a-v1.png")
            : roundTripA2.promise;
        }
        return roundTripB.promise;
      }),
    };

    rerender(
      <MediaResolutionProbe
        source={{ mode: "managed", mediaId: "asset-rt-a" }}
        mediaPort={roundTripPort}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/rt-a-v1.png",
      );
    });

    rerender(
      <MediaResolutionProbe
        source={{ mode: "managed", mediaId: "asset-rt-b" }}
        mediaPort={roundTripPort}
      />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    rerender(
      <MediaResolutionProbe
        source={{ mode: "managed", mediaId: "asset-rt-a" }}
        mediaPort={roundTripPort}
      />,
    );
    expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "loading");

    await act(async () => {
      roundTripB.reject(new Error("Cancelled B"));
      roundTripA2.resolve("https://cdn.example.test/rt-a-v2.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("media-probe")).toHaveAttribute("data-status", "ready");
      expect(screen.getByTestId("media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/rt-a-v2.png",
      );
    });
  });

  it("handles deferred image and audio resolution failure after unmount inside PortableSceneRenderer", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const program = mustCompileScene(createThreeClueGameFixture({ useManagedImage: true }));

    const deferredImage = createDeferred<string>();
    const deferredAudio = createDeferred<string>();
    const port: SceneMediaPort = {
      resolve: vi.fn((mediaId: string) =>
        mediaId.includes("audio") ? deferredAudio.promise : deferredImage.promise,
      ),
    };

    const view = render(<PortableSceneRenderer program={program} mediaPort={port} />);
    expect(document.querySelectorAll('[data-scene-media-state="loading"]')).toHaveLength(2);

    view.unmount();

    await act(async () => {
      deferredImage.reject(new Error("Image aborted after unmount"));
      deferredAudio.resolve(TEST_AUDIO_DATA_URL);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});
