// @vitest-environment happy-dom

import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { expect, it, vi } from "vite-plus/test";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { describeBlockContract } from "@/editor/testing";
import { useResolvedTextWrapImageSource } from "./TextWrapImageModel";
import "./text-wrap-image-definition";
import { emptyTextWrapImageData } from "./content";
import { TextWrapImageMediaSurface } from "./TextWrapImageSurface";

describeBlockContract({
  blockDefinitions: builtInBlockRegistry,
  nodeType: "text_wrap_image",
  actionId: "text-wrap-image",
  expectsConfiguration: true,
  expectsFrame: true,
  expectsAuthoringFrame: true,
});

it("renders wrapped image alt text and replace action semantics", async () => {
  const user = userEvent.setup();
  const replace = vi.fn();

  render(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData({
        source: {
          mode: "external",
          src: "https://example.com/wrapped.jpg",
        },
        alt: "Course pathway diagram",
      }),
      fileUrl: "https://example.com/wrapped.jpg",
      replaceAction: createElement("button", { onClick: replace }, "Replace wrapped image"),
    }),
  );

  expect(screen.getByRole("img", { name: "Course pathway diagram" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Replace wrapped image" }));

  expect(replace).toHaveBeenCalledTimes(1);
});

it("keeps learner media Course-owned and uses behaviour-neutral deferred image decoding", () => {
  const { container } = render(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData({
        source: {
          mode: "external",
          src: "https://example.com/wrapped.jpg",
        },
        alt: "Course pathway diagram",
      }),
      fileUrl: "https://example.com/wrapped.jpg",
    }),
  );

  const media = container.querySelector(".sc-course-text-wrap-image__media");
  const image = screen.getByRole("img", { name: "Course pathway diagram" });

  expect(media).not.toBeNull();
  expect(image).toHaveClass("sc-course-text-wrap-image__img");
  expect(image).toHaveAttribute("loading", "lazy");
  expect(image).toHaveAttribute("decoding", "async");
  expect(container.querySelector('[class^="sc-app-"], [class*=" sc-app-"]')).toBeNull();
  expect(container.querySelector('[class^="sc-text-wrap-image"]')).toBeNull();
});

it("keeps wrapped image missing, loading, and error states semantic", () => {
  const { rerender } = render(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData(),
      fileUrl: null,
    }),
  );

  expect(screen.getByRole("status").textContent).toBe("No image");
  expect(screen.queryByRole("img")).toBeNull();

  rerender(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData({
        source: {
          mode: "managed",
          mediaId: "wrapped-image",
        },
      }),
      fileUrl: null,
    }),
  );

  expect(screen.getByRole("status").textContent).toBe("Loading image...");

  rerender(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData({
        source: {
          mode: "managed",
          mediaId: "wrapped-image",
        },
      }),
      errorMessage: "Wrapped image unavailable",
      fileUrl: null,
    }),
  );

  expect(screen.getByRole("alert").textContent).toBe("Wrapped image unavailable");
});

it("uses an action instead of a status for empty editable wrapped images", async () => {
  const user = userEvent.setup();
  const add = vi.fn();

  render(
    createElement(TextWrapImageMediaSurface, {
      data: emptyTextWrapImageData(),
      emptyAction: createElement("button", { onClick: add }, "Add wrapped image"),
      fileUrl: null,
    }),
  );

  await user.click(screen.getByRole("button", { name: "Add wrapped image" }));

  expect(add).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("status")).toBeNull();
});

it("invalidates mounted managed media on port and source replacement", async () => {
  const initial = deferredMedia();
  const obsolete = deferredMedia();
  const replacement = deferredMedia();
  const firstPort = {
    resolve: vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(replacement.promise),
  };
  const secondPort = { resolve: vi.fn().mockReturnValueOnce(obsolete.promise) };
  function Media({
    port,
    mediaId,
  }: {
    port: { resolve: (id: string) => Promise<string> };
    mediaId: string;
  }) {
    const data = emptyTextWrapImageData({
      alt: "Managed diagram",
      source: { mode: "managed", mediaId },
    });
    const { resolvedUrl, errorMessage } = useResolvedTextWrapImageSource(data, port);
    return createElement(TextWrapImageMediaSurface, {
      data,
      fileUrl: resolvedUrl,
      errorMessage,
    });
  }
  const show = (port: typeof firstPort, mediaId = "image-a") =>
    createElement(Media, { port, mediaId });
  const { rerender } = render(show(firstPort));
  await act(async () => {
    initial.resolve("https://example.com/old.jpg");
    await initial.promise;
  });
  expect(screen.getByRole("img", { name: "Managed diagram" })).toHaveAttribute(
    "src",
    "https://example.com/old.jpg",
  );

  rerender(show(secondPort));
  expect(screen.queryByRole("img", { name: "Managed diagram" })).toBeNull();
  expect(secondPort.resolve).toHaveBeenCalledWith("image-a");

  rerender(show(firstPort));
  expect(screen.queryByRole("img", { name: "Managed diagram" })).toBeNull();
  await act(async () => {
    obsolete.reject(new Error("Obsolete port error"));
    await obsolete.promise.catch(() => undefined);
  });
  expect(screen.queryByRole("alert")).toBeNull();

  await act(async () => {
    replacement.resolve("https://example.com/new.jpg");
    await replacement.promise;
  });
  expect(screen.getByRole("img", { name: "Managed diagram" })).toHaveAttribute(
    "src",
    "https://example.com/new.jpg",
  );

  const intervening = deferredMedia();
  const again = deferredMedia();
  firstPort.resolve.mockReturnValueOnce(intervening.promise).mockReturnValueOnce(again.promise);
  rerender(show(firstPort, "image-b"));
  rerender(show(firstPort));
  expect(screen.queryByRole("img", { name: "Managed diagram" })).toBeNull();
  await act(async () => {
    intervening.resolve("https://example.com/obsolete.jpg");
    await intervening.promise;
  });
  expect(screen.queryByRole("img", { name: "Managed diagram" })).toBeNull();
  await act(async () => {
    again.reject(new Error("Current port error"));
    await again.promise.catch(() => undefined);
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Image unavailable");
  expect(screen.queryByText("Current port error")).toBeNull();
});

function deferredMedia() {
  let resolve!: (url: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}

it("preserves wrapped text focus and retries a native image failure", () => {
  const data = emptyTextWrapImageData({
    source: { mode: "external", src: "https://example.com/wrapped.jpg" },
    alt: "Course pathway diagram",
  });
  render(
    createElement(
      "div",
      null,
      createElement(TextWrapImageMediaSurface, {
        data,
        fileUrl: "https://example.com/wrapped.jpg",
        recoverNativeFailure: true,
      }),
      createElement("a", { href: "#pathway" }, "Read the pathway"),
    ),
  );

  const link = screen.getByRole("link");
  const image = screen.getByRole("img", { name: data.alt });
  link.focus();
  fireEvent.error(image);
  expect(screen.getByRole("alert")).toHaveTextContent("Image unavailable");
  expect(screen.getByText(data.alt)).toBeVisible();
  expect(link).toHaveFocus();

  const retry = screen.getByRole("button", { name: "Retry loading image" });
  retry.focus();
  fireEvent.click(retry);
  const retriedImage = screen.getByRole("img", { name: data.alt });
  expect(retriedImage).not.toBe(image);
  expect(retriedImage.parentElement).toHaveFocus();
  fireEvent.error(retriedImage);
  expect(screen.getByRole("button", { name: "Retry loading image" })).toHaveFocus();
});

it("keeps the original failed lookup for diagnosis without exposing it to learners", async () => {
  const data = emptyTextWrapImageData({ source: { mode: "managed", mediaId: "diagram" } });
  const cause = new Error("Private host details");
  const port = { resolve: vi.fn().mockRejectedValue(cause) };
  const { result } = renderHook(() => useResolvedTextWrapImageSource(data, port));
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.errorMessage).toBe("Image unavailable");
  const failure = result.current.failure;
  expect(failure).toMatchObject({ reason: "resolve-rejected", mediaId: "diagram" });
  expect(failure && "cause" in failure && failure.cause).toBe(cause);
});

it("refreshes an expired wrapped image and keeps keyboard position across failed lookups", async () => {
  const user = userEvent.setup();
  const data = emptyTextWrapImageData({ alt: "Map", source: { mode: "managed", mediaId: "map" } });
  const port = {
    resolve: vi
      .fn()
      .mockResolvedValueOnce("https://example.com/expired")
      .mockRejectedValueOnce(new Error("private failure"))
      .mockResolvedValueOnce("https://example.com/refreshed"),
  };
  function Media() {
    const { resolvedUrl, errorMessage, retry } = useResolvedTextWrapImageSource(data, port);
    return createElement(TextWrapImageMediaSurface, {
      data,
      fileUrl: resolvedUrl,
      errorMessage,
      onRetry: retry,
      recoverNativeFailure: true,
    });
  }
  render(createElement(Media));
  fireEvent.error(await screen.findByRole("img", { name: "Map" }));
  const retry = () => screen.getByRole("button", { name: "Retry loading image" });
  retry().focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Image unavailable");
  expect(screen.queryByText("private failure")).toBeNull();
  expect(screen.getByText("Map")).toBeVisible();
  expect(retry()).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("img", { name: "Map" })).toHaveAttribute(
    "src",
    "https://example.com/refreshed",
  );
  expect(port.resolve.mock.calls).toEqual([["map"], ["map"], ["map"]]);
});
