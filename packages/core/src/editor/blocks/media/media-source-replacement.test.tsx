// @vitest-environment happy-dom

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useResolvedAudioBlockSource } from "./AudioBlockModel";
import { AudioBlockSurface } from "./AudioBlockSurface";
import { useResolvedImageBlockSource } from "./ImageBlockModel";
import { ImageBlockSurface } from "./ImageBlockSurface";
import { useResolvedMediaBlockSource } from "@/editor/media/presentation/use-resolved-media-block-source";

afterEach(cleanup);

const data = { mode: "managed", mediaId: "shared", alt: "Example", title: "Example" } as const;

interface TestBlockProps {
  mediaPort: { resolve: (id: string) => Promise<string> };
}

function Image({ mediaPort }: TestBlockProps) {
  return <ImageBlockSurface data={data} {...useResolvedImageBlockSource(data, mediaPort)} />;
}

function Audio({ mediaPort }: TestBlockProps) {
  return <AudioBlockSurface data={data} {...useResolvedAudioBlockSource(data, mediaPort)} />;
}

function deferredUrl() {
  let resolve!: (url: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((resolveUrl, rejectUrl) => {
    resolve = resolveUrl;
    reject = rejectUrl;
  });
  return { promise, resolve, reject };
}

it("keeps resolution failure facts and the opaque host cause in the hook", async () => {
  const cause = new Error("Storage detail");
  const port = { resolve: vi.fn().mockRejectedValue(cause) };
  const { result } = renderHook(() => useResolvedMediaBlockSource(data, port));
  await waitFor(() => expect(result.current.failure?.reason).toBe("resolve-rejected"));
  expect(result.current.failure).toEqual({ reason: "resolve-rejected", mediaId: "shared", cause });
  const { failure } = result.current;
  expect(failure?.reason === "resolve-rejected" && failure.cause).toBe(cause);
});

it("reports a missing port for the managed ID without offering retry", () => {
  const { result } = renderHook(() => useResolvedMediaBlockSource(data, null));
  expect(result.current).toEqual({
    failure: { reason: "missing-media-port", mediaId: "shared" },
    resolvedUrl: null,
    retry: null,
  });
});

it("lets synchronous resolver defects escape with their original identity", () => {
  const defect = new Error("Resolver defect");
  const port = {
    resolve: () => {
      throw defect;
    },
  };
  try {
    renderHook(() => useResolvedMediaBlockSource(data, port));
  } catch (error) {
    expect(error).toBe(defect);
    return;
  }
  throw new Error("Expected the resolver defect to escape.");
});

describe.each([
  { Block: Image, tag: "img", kind: "image" },
  { Block: Audio, tag: "audio", kind: "audio" },
])("$kind source replacement", ({ Block, tag, kind }) => {
  it("drops the old URI and controls as soon as the same ID uses a different port", async () => {
    const oldUrl = "blob:https://example.com/old";
    const newUrl = "blob:https://example.com/new";
    const oldPort = { resolve: vi.fn().mockResolvedValue(oldUrl) };
    const next = deferredUrl();
    const nextPort = { resolve: vi.fn().mockReturnValue(next.promise) };
    const failed = deferredUrl();
    const failingPort = { resolve: vi.fn().mockReturnValue(failed.promise) };
    const { container, rerender } = render(<Block mediaPort={oldPort} />);
    await act(async () => {});
    const oldElement = container.querySelector(tag);
    expect(oldElement).toHaveAttribute("src", oldUrl);

    rerender(<Block mediaPort={nextPort} />);
    expect(container.querySelector(tag)).toBeNull();
    expect(screen.queryByRole("group", { name: "Example controls" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(`Loading ${kind}`);

    await act(async () => next.resolve(newUrl));
    expect(container.querySelector(tag)).toHaveAttribute("src", newUrl);
    if (!oldElement) throw new Error("Expected the original media element");
    fireEvent.error(oldElement);
    expect(container.querySelector(tag)).toHaveAttribute("src", newUrl);
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(<Block mediaPort={failingPort} />);
    await act(async () => failed.reject(new Error(`Current ${kind} lookup failed`)));
    expect(screen.getByRole("alert")).toHaveTextContent(
      kind === "audio" ? "Audio unavailable" : "Image unavailable",
    );
    expect(screen.queryByText(`Current ${kind} lookup failed`)).toBeNull();
    expect(container.querySelector(tag)).toBeNull();

    rerender(<Block mediaPort={oldPort} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector(tag)).toBeNull();
    await act(async () => {});
    expect(container.querySelector(tag)).toHaveAttribute("src", oldUrl);
    expect(oldPort.resolve).toHaveBeenCalledTimes(2);
  });

  it("retries a rejected lookup for the current source", async () => {
    const url = "blob:https://example.com/recovered";
    const port = {
      resolve: vi.fn().mockRejectedValueOnce(new Error("Storage detail")).mockResolvedValue(url),
    };
    const { container } = render(<Block mediaPort={port} />);

    fireEvent.click(await screen.findByRole("button", { name: `Retry loading ${kind}` }));

    await act(async () => {});
    expect(container.querySelector(tag)).toHaveAttribute("src", url);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(port.resolve.mock.calls).toEqual([["shared"], ["shared"]]);
  });

  it("ignores retired lookups after switching from port A to B and back to A", async () => {
    const first = deferredUrl();
    const second = deferredUrl();
    const current = deferredUrl();
    const portA = {
      resolve: vi.fn().mockReturnValueOnce(first.promise).mockReturnValue(current.promise),
    };
    const portB = { resolve: vi.fn().mockReturnValue(second.promise) };
    const { container, rerender } = render(<Block mediaPort={portA} />);
    rerender(<Block mediaPort={portB} />);
    rerender(<Block mediaPort={portA} />);

    await act(async () => current.resolve("blob:https://example.com/current"));
    await act(async () => {
      first.resolve("blob:https://example.com/retired");
      second.reject(new Error("Retired lookup failed"));
    });

    expect(container.querySelector(tag)).toHaveAttribute("src", "blob:https://example.com/current");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(portA.resolve).toHaveBeenCalledTimes(2);
    expect(portB.resolve).toHaveBeenCalledExactlyOnceWith("shared");
  });
});

it.each([
  { Surface: ImageBlockSurface, tag: "img", kind: "image" },
  { Surface: AudioBlockSurface, tag: "audio", kind: "audio" },
])(
  "remounts the external $kind on explicit retry and drops stale errors",
  ({ Surface, tag, kind }) => {
    const src = "https://example.com/media";
    const { container } = render(
      <Surface
        data={{ mode: "external", src }}
        failure={null}
        resolvedUrl={src}
        recoverNativeFailure
      />,
    );
    const first = container.querySelector(tag);
    if (!first) throw new Error("Expected the first media attempt");
    fireEvent.error(first);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Retry loading ${kind}` }));
    const second = container.querySelector(tag);
    expect(second).toHaveAttribute("src", src);
    expect(second).not.toBe(first);
    fireEvent.error(first);
    expect(screen.queryByRole("alert")).toBeNull();
  },
);
