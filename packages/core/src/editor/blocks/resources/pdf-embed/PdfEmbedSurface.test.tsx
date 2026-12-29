// @vitest-environment happy-dom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { emptyPdfEmbedData } from "./content";
import { PdfEmbedSurface } from "./PdfEmbedSurface";
import { createPdfEmbedRuntimeController } from "./pdf-embed-runtime-controller";

const pdfPageRenders = vi.hoisted(
  () =>
    [] as Array<{
      renderAnnotationLayer: boolean | undefined;
      renderTextLayer: boolean | undefined;
      pageNumber: number;
      scale: number | undefined;
      width: number | undefined;
    }>,
);
const pdfRenderConfirmation = vi.hoisted(() => ({
  automatic: true,
  callbacks: new Map<number, () => void>(),
  errorCallbacks: new Map<number, (error: Error) => void>(),
}));

type DecoderFactory = new () => {
  fetch(request: { kind: string; filename: string }): Promise<Uint8Array>;
};

const pdfDecoders = vi.hoisted(() => new Map<string, DecoderFactory>());

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document({
    children,
    file,
    onLoadSuccess,
    options,
  }: {
    children: ReactNode;
    file: string;
    options: { BinaryDataFactory: DecoderFactory };
    onLoadSuccess?: (result: { numPages: number }) => void;
  }) {
    useEffect(() => {
      pdfDecoders.set(file, options.BinaryDataFactory);
    }, [file, options]);
    useEffect(() => {
      onLoadSuccess?.({ numPages: 3 });
    }, [onLoadSuccess]);

    return <div>{children}</div>;
  },
  Page({
    onLoadSuccess,
    onRenderSuccess,
    onRenderError,
    pageNumber,
    renderAnnotationLayer,
    renderTextLayer,
    scale,
    width,
  }: {
    onLoadSuccess?: (result: {
      originalHeight: number;
      originalWidth: number;
      pageNumber: number;
    }) => void;
    onRenderSuccess?: (result: { pageNumber: number }) => void;
    onRenderError?: (error: Error) => void;
    pageNumber: number;
    renderAnnotationLayer?: boolean;
    renderTextLayer?: boolean;
    scale?: number;
    width?: number;
  }) {
    pdfPageRenders.push({ pageNumber, renderAnnotationLayer, renderTextLayer, scale, width });

    useEffect(() => {
      onLoadSuccess?.({
        pageNumber,
        ...(pageNumber === 1
          ? { originalHeight: 800, originalWidth: 600 }
          : { originalHeight: 600, originalWidth: 800 }),
      });
      const confirm = () => onRenderSuccess?.({ pageNumber });
      pdfRenderConfirmation.callbacks.set(pageNumber, confirm);
      if (onRenderError) pdfRenderConfirmation.errorCallbacks.set(pageNumber, onRenderError);
      if (pdfRenderConfirmation.automatic) confirm();
      return () => {
        if (pdfRenderConfirmation.callbacks.get(pageNumber) === confirm) {
          pdfRenderConfirmation.callbacks.delete(pageNumber);
        }
        if (pdfRenderConfirmation.errorCallbacks.get(pageNumber) === onRenderError) {
          pdfRenderConfirmation.errorCallbacks.delete(pageNumber);
        }
      };
    }, [onLoadSuccess, onRenderError, onRenderSuccess, pageNumber]);

    return (
      <div
        data-testid="pdf-page"
        data-render-scale={scale ?? "fit"}
        data-render-width={width ?? ""}
      >
        PDF page {pageNumber}
      </div>
    );
  },
}));

class MockResizeObserver implements ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element) {
    this.callback([resizeEntry(target)], this);
  }

  unobserve() {}

  disconnect() {}
}

let clientWidthSpy: ReturnType<typeof vi.spyOn>;
let clientHeightSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  pdfPageRenders.length = 0;
  pdfDecoders.clear();
  pdfRenderConfirmation.automatic = true;
  pdfRenderConfirmation.callbacks.clear();
  pdfRenderConfirmation.errorCallbacks.clear();
  clientWidthSpy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
  clientHeightSpy = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360);
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

afterEach(() => {
  clientWidthSpy.mockRestore();
  clientHeightSpy.mockRestore();
  vi.unstubAllGlobals();
  cleanup();
});

it("announces the current PDF page and disables page navigation at bounds", async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const onPagePresented = vi.fn();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
        title: "Course handbook",
      })}
      mediaPort={null}
      onOpen={onOpen}
      onPagePresented={onPagePresented}
      replaceAction={<button type="button">Replace PDF</button>}
    />,
  );

  const previous = screen.getByRole("button", { name: "Previous page" });
  const next = screen.getByRole("button", { name: "Next page" });
  const preview = screen.getByRole("group", {
    name: "Course handbook preview",
  });

  expect(screen.getByRole("figure", { name: "Course handbook" })).toBeInTheDocument();
  expect(preview.getAttribute("aria-describedby")).toBeNull();
  expect(screen.getByRole("button", { name: "Replace PDF" })).toBeInTheDocument();
  const openLink = screen.getByRole("link", { name: "Open Course handbook in new tab" });
  expect(openLink).toBeInTheDocument();
  expect(openLink).toHaveAttribute("href", "https://example.com/sample.pdf");
  expect(openLink).toHaveAttribute("target", "_blank");
  openLink.addEventListener("click", (event) => event.preventDefault(), { once: true });
  await user.click(openLink);
  expect(onOpen).toHaveBeenCalledOnce();

  await screen.findByText("PDF page 1");

  await waitFor(() => {
    expect(onPagePresented).toHaveBeenCalledWith({ pageNumber: 1, pageCount: 3 });
    expect(screen.getByRole("status", { name: "Page 1 of 3" })).toBeInTheDocument();
    expect(preview.getAttribute("aria-describedby")).toBe(
      screen.getByRole("status", { name: "Page 1 of 3" }).id,
    );
    expect(previous).toHaveProperty("disabled", true);
    expect(next).toHaveProperty("disabled", false);
  });

  await user.click(next);

  await waitFor(() => {
    expect(onPagePresented).toHaveBeenCalledWith({ pageNumber: 2, pageCount: 3 });
    expect(screen.getByRole("status", { name: "Page 2 of 3" })).toBeInTheDocument();
    expect(previous).toHaveProperty("disabled", false);
    expect(next).toHaveProperty("disabled", false);
  });

  await user.click(next);

  await waitFor(() => {
    expect(screen.getByRole("status", { name: "Page 3 of 3" })).toBeInTheDocument();
    expect(previous).toHaveProperty("disabled", false);
    expect(next).toHaveProperty("disabled", true);
  });
});

it("enables react-pdf text and annotation layers", async () => {
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: { mode: "external", src: "https://example.com/sample.pdf" },
      })}
      mediaPort={null}
    />,
  );

  await screen.findByText("PDF page 1");

  expect(pdfPageRenders.at(-1)).toMatchObject({
    renderAnnotationLayer: true,
    renderTextLayer: true,
  });
});

it("waits until an already-rendered PDF page is presented", async () => {
  const onPagePresented = vi.fn();
  const data = emptyPdfEmbedData({
    source: {
      mode: "external",
      src: "https://example.com/sample.pdf",
    },
  });
  const { rerender } = render(
    <PdfEmbedSurface
      data={data}
      mediaPort={null}
      presented={false}
      onPagePresented={onPagePresented}
    />,
  );

  await screen.findByText("PDF page 1");
  expect(onPagePresented).not.toHaveBeenCalled();

  rerender(
    <PdfEmbedSurface data={data} mediaPort={null} presented onPagePresented={onPagePresented} />,
  );

  await waitFor(() => {
    expect(onPagePresented).toHaveBeenCalledWith({ pageNumber: 1, pageCount: 3 });
  });
});

it("does not commit a loaded page until react-pdf confirms successful rendering", async () => {
  pdfRenderConfirmation.automatic = false;
  const onPagePresented = vi.fn();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: { mode: "external", src: "https://example.com/sample.pdf" },
      })}
      mediaPort={null}
      onPagePresented={onPagePresented}
    />,
  );

  await screen.findByText("PDF page 1");
  await waitFor(() => expect(pdfRenderConfirmation.callbacks.get(1)).toBeDefined());
  expect(onPagePresented).not.toHaveBeenCalled();

  pdfRenderConfirmation.callbacks.get(1)?.();
  await waitFor(() => {
    expect(onPagePresented).toHaveBeenCalledWith({ pageNumber: 1, pageCount: 3 });
  });
});

it("waits for fresh render confirmation after returning to an earlier page", async () => {
  pdfRenderConfirmation.automatic = false;
  const user = userEvent.setup();
  const onPagePresented = vi.fn();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: { mode: "external", src: "https://example.com/sample.pdf" },
      })}
      mediaPort={null}
      onPagePresented={onPagePresented}
    />,
  );

  await screen.findByText("PDF page 1");
  const firstConfirmation = pdfRenderConfirmation.callbacks.get(1);
  const firstError = pdfRenderConfirmation.errorCallbacks.get(1);
  expect(firstConfirmation).toBeDefined();
  expect(firstError).toBeDefined();
  act(() => firstConfirmation?.());
  expect(onPagePresented).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: "Next page" }));
  await screen.findByText("PDF page 2");
  await user.click(screen.getByRole("button", { name: "Previous page" }));
  await screen.findByText("PDF page 1");
  act(() => {
    firstConfirmation?.();
    firstError?.(new Error("Obsolete render error"));
  });

  expect(onPagePresented).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  act(() => pdfRenderConfirmation.callbacks.get(1)?.());
  expect(onPagePresented).toHaveBeenCalledTimes(2);
});

it("routes learner page requests through the runtime controller and commits their origin after render", async () => {
  pdfRenderConfirmation.automatic = false;
  const user = userEvent.setup();
  const controller = createPdfEmbedRuntimeController();
  const presentations: unknown[] = [];
  controller.subscribeToPresentations((presentation) => presentations.push(presentation));
  render(
    <PdfEmbedSurface
      controller={controller}
      data={emptyPdfEmbedData({
        source: { mode: "external", src: "https://example.com/sample.pdf" },
      })}
      mediaPort={null}
    />,
  );

  await waitFor(() => expect(pdfRenderConfirmation.callbacks.get(1)).toBeDefined());
  expect(controller.isReady()).toBe(false);
  pdfRenderConfirmation.callbacks.get(1)?.();
  await waitFor(() => expect(controller.isReady()).toBe(true));
  expect(presentations).toEqual([
    {
      previousPageNumber: null,
      pageNumber: 1,
      pageCount: 3,
      origin: "reconciliation",
    },
  ]);

  await user.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() => expect(pdfRenderConfirmation.callbacks.get(2)).toBeDefined());
  expect(controller.getPresentedPageNumber()).toBe(1);
  expect(presentations).toHaveLength(1);
  pdfRenderConfirmation.callbacks.get(2)?.();
  await waitFor(() => expect(controller.getPresentedPageNumber()).toBe(2));
  expect(presentations.at(-1)).toEqual({
    previousPageNumber: 1,
    pageNumber: 2,
    pageCount: 3,
    origin: "learner",
  });
});

it("settles an in-flight page request as unavailable when react-pdf cannot render it", async () => {
  pdfRenderConfirmation.automatic = false;
  const controller = createPdfEmbedRuntimeController();
  render(
    <PdfEmbedSurface
      controller={controller}
      data={emptyPdfEmbedData({
        source: { mode: "external", src: "https://example.com/sample.pdf" },
      })}
      mediaPort={null}
    />,
  );
  await waitFor(() => expect(pdfRenderConfirmation.callbacks.get(1)).toBeDefined());
  pdfRenderConfirmation.callbacks.get(1)?.();
  await waitFor(() => expect(controller.isReady()).toBe(true));

  const navigation = controller.navigateTo(2, "control-command", new AbortController().signal);
  await waitFor(() => expect(pdfRenderConfirmation.errorCallbacks.get(2)).toBeDefined());
  pdfRenderConfirmation.errorCallbacks.get(2)?.(new Error("private renderer diagnostic"));

  await expect(navigation).resolves.toEqual({ kind: "pdf-unavailable", requestedPage: 2 });
  expect(controller.isReady()).toBe(false);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "We couldn't load this PDF. Check the source or your network.",
  );
  expect(screen.queryByText("private renderer diagnostic")).toBeNull();
});

it("keeps PDF loading, empty, and error states semantic without exposing diagnostics", async () => {
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData()}
      mediaPort={null}
      emptyAction={<button type="button">Add PDF</button>}
    />,
  );

  expect(screen.getByRole("button", { name: "Add PDF" })).toBeInTheDocument();

  cleanup();

  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "managed",
          mediaId: "missing-pdf",
        },
      })}
      mediaPort={{
        resolve: async () => {
          throw new Error("Private storage adapter diagnostic");
        },
      }}
    />,
  );

  expect((await screen.findByRole("alert")).textContent).toBe(
    "We couldn't load this PDF. Check the source or your network.",
  );
  expect(screen.queryByText("Private storage adapter diagnostic")).not.toBeInTheDocument();
});

it("retries a managed resolution error and moves focus to the preview", async () => {
  const user = userEvent.setup();
  const url = "https://example.com/sample.pdf";
  const resolve = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(url);
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({ source: { mode: "managed", mediaId: "pdf-1" } })}
      mediaPort={{ resolve }}
    />,
  );

  const retry = await screen.findByRole("button", { name: "Retry PDF" });
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  retry.focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByText("PDF page 1")).toBeVisible();
  expect(resolve.mock.calls).toEqual([["pdf-1"], ["pdf-1"]]);
  expect(screen.getByRole("group", { name: "PDF preview" })).toHaveFocus();
  expect(screen.getByRole("link", { name: "Open PDF in new tab" })).toHaveAttribute("href", url);
});

it.each([false, true])(
  "handles two failed keyboard retries when focus moved away: %s",
  async (leave) => {
    const user = userEvent.setup();
    let rejectLast!: (reason: Error) => void;
    const lastFailure = new Promise<string>((_, reject) => {
      rejectLast = reject;
    });
    const resolve = vi
      .fn()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockRejectedValueOnce(new Error("Still offline"))
      .mockReturnValueOnce(lastFailure)
      .mockResolvedValueOnce("https://example.com/recovered.pdf");
    render(
      <>
        <PdfEmbedSurface
          data={emptyPdfEmbedData({ source: { mode: "managed", mediaId: "pdf-1" } })}
          mediaPort={{ resolve }}
        />
        <button type="button">Other activity</button>
      </>,
    );
    const retry = () => screen.findByRole("button", { name: "Retry PDF" });
    const preview = screen.getByRole("group", { name: "PDF preview" });
    const outside = screen.getByRole("button", { name: "Other activity" });
    (await retry()).focus();
    await user.keyboard("{Enter}");
    expect(await retry()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(preview).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Retry PDF" })).toBeNull();
    if (leave) outside.focus();
    await act(async () => rejectLast(new Error("Offline again")));
    const returned = await retry();
    expect(resolve.mock.calls).toEqual([["pdf-1"], ["pdf-1"], ["pdf-1"]]);
    if (leave) {
      expect(outside).toHaveFocus();
      return;
    }
    expect(returned).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("PDF page 1")).toBeVisible();
    expect(preview).toHaveFocus();
    expect(resolve).toHaveBeenCalledTimes(4);
  },
);

it("remounts the decoder on retry and retains the original external PDF link", async () => {
  const user = userEvent.setup();
  const url = "https://example.com/scanned.pdf";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({ source: { mode: "external", src: url } })}
      mediaPort={null}
    />,
  );
  await screen.findByText("PDF page 1");
  const Decoder = pdfDecoders.get(url);
  if (!Decoder) throw new Error("Missing PDF decoder factory");

  await act(async () => {
    await expect(
      new Decoder().fetch({ kind: "wasmUrl", filename: "jbig2.wasm" }),
    ).rejects.toThrow();
  });
  const link = screen.getByRole("link", { name: "Open PDF in new tab" });
  expect(link).toHaveAttribute("href", url);
  expect(link).toHaveAttribute("target", "_blank");

  await user.click(screen.getByRole("button", { name: "Retry PDF" }));
  expect(await screen.findByText("PDF page 1")).toBeVisible();
  expect(pdfDecoders.get(url)).not.toBe(Decoder);
  expect(link).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("fits portrait and landscape pages within a bounded stage", async () => {
  const source = {
    mode: "external" as const,
    src: "https://example.com/sample.pdf",
  };
  const { rerender } = render(
    <div className="sc-course-pdf-embed" data-bounded-placement="fill">
      <PdfEmbedSurface data={emptyPdfEmbedData({ source, initialPage: 1 })} mediaPort={null} />
    </div>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("270");
  });

  rerender(
    <div className="sc-course-pdf-embed" data-bounded-placement="fill">
      <PdfEmbedSurface data={emptyPdfEmbedData({ source, initialPage: 2 })} mediaPort={null} />
    </div>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("480");
  });
});

it("ignores bounded placement inherited from a different ancestor frame", async () => {
  render(
    <div data-bounded-placement="fill">
      <div className="sc-course-pdf-embed">
        <PdfEmbedSurface
          data={emptyPdfEmbedData({
            source: {
              mode: "external",
              src: "https://example.com/sample.pdf",
            },
          })}
          mediaPort={null}
        />
      </div>
    </div>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("640");
  });
});

it("keeps ordinary page-flow rendering width-driven", async () => {
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
      })}
      mediaPort={null}
    />,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("640");
  });
});

it("starts measuring when a PDF is added to an already-mounted empty surface", async () => {
  const { rerender } = render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData()}
      mediaPort={null}
      emptyAction={<button type="button">Add PDF</button>}
    />,
  );

  expect(screen.getByRole("button", { name: "Add PDF" })).toBeInTheDocument();

  rerender(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
      })}
      mediaPort={null}
    />,
  );

  expect(await screen.findByText("PDF page 1")).toBeInTheDocument();
});

it("starts in fit mode and advances to the next fixed zoom step", async () => {
  const user = userEvent.setup();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
      })}
      mediaPort={null}
    />,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("640");
  });

  expect(screen.getByRole("button", { name: "PDF zoom set to fit" })).toHaveTextContent("Fit");

  await user.click(screen.getByRole("button", { name: "Zoom in" }));

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("");
    expect(screen.getByTestId("pdf-page").dataset["renderScale"]).toBe("1.25");
  });
  expect(screen.getByRole("button", { name: "Zoom 125%. Reset to fit" })).toHaveTextContent("125%");
  expect(screen.getByRole("status", { name: "PDF zoom 125%" })).toHaveTextContent("PDF zoom 125%");
});

it("does not fit a new page using dimensions retained from the previous page", async () => {
  const user = userEvent.setup();
  render(
    <div className="sc-course-pdf-embed" data-bounded-placement="fill">
      <PdfEmbedSurface
        data={emptyPdfEmbedData({
          source: {
            mode: "external",
            src: "https://example.com/sample.pdf",
          },
        })}
        mediaPort={null}
      />
    </div>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("270");
  });
  pdfPageRenders.length = 0;

  await user.click(screen.getByRole("button", { name: "Next page" }));

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("480");
  });
  const secondPageWidths = pdfPageRenders
    .filter(({ pageNumber }) => pageNumber === 2)
    .map(({ width }) => width);
  expect(secondPageWidths[0]).toBe(640);
  expect(secondPageWidths).not.toContain(270);
  expect(secondPageWidths).toContain(480);
});

it("keeps stepped zoom between 50% and 300%", async () => {
  const user = userEvent.setup();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
      })}
      mediaPort={null}
    />,
  );

  await screen.findByText("PDF page 1");
  const zoomOut = screen.getByRole("button", { name: "Zoom out" });
  const zoomIn = screen.getByRole("button", { name: "Zoom in" });

  for (let index = 0; index < 8; index += 1) {
    await user.click(zoomIn);
  }

  expect(screen.getByRole("button", { name: "Zoom 300%. Reset to fit" })).toBeInTheDocument();
  expect(zoomIn).toHaveProperty("disabled", true);

  for (let index = 0; index < 8; index += 1) {
    await user.click(zoomOut);
  }

  expect(screen.getByRole("button", { name: "Zoom 50%. Reset to fit" })).toBeInTheDocument();
  expect(zoomOut).toHaveProperty("disabled", true);
});

it("resets percentage zoom to responsive fit", async () => {
  const user = userEvent.setup();
  render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
      })}
      mediaPort={null}
    />,
  );

  await screen.findByText("PDF page 1");
  await user.click(screen.getByRole("button", { name: "Zoom in" }));
  await user.click(screen.getByRole("button", { name: "Zoom 125%. Reset to fit" }));

  await waitFor(() => {
    expect(screen.getByTestId("pdf-page").dataset["renderWidth"]).toBe("640");
    expect(screen.getByTestId("pdf-page").dataset["renderScale"]).toBe("fit");
  });
  expect(screen.getByRole("button", { name: "PDF zoom set to fit" })).toHaveTextContent("Fit");
});

it.each(["before", "after"] as const)(
  "keeps a replacement PDF usable when the earlier decoder request fails %s replacement",
  async (failureTiming) => {
    const firstUrl = "https://example.com/scanned.pdf";
    const nextUrl = "https://example.com/ordinary.pdf";
    const renderPdf = (src: string) => (
      <PdfEmbedSurface
        data={emptyPdfEmbedData({ source: { mode: "external", src } })}
        mediaPort={null}
      />
    );
    let resolveResponse: (value: Response) => void = () => {
      throw new Error("Decoder response was not initialized");
    };
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => response),
    );
    const { rerender } = render(renderPdf(firstUrl));
    await screen.findByText("PDF page 1");
    const Decoder = pdfDecoders.get(firstUrl);
    expect(Decoder).toBeDefined();
    if (!Decoder) throw new Error("Missing PDF decoder factory");

    const request = new Decoder().fetch({ kind: "wasmUrl", filename: "jbig2.wasm" });
    const rejected = expect(request).rejects.toThrow("jbig2.wasm (404)");
    const failRequest = () =>
      act(async () => {
        resolveResponse(new Response(null, { status: 404 }));
        await rejected;
      });

    if (failureTiming === "before") {
      await failRequest();
      expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load this PDF.");
    }

    rerender(renderPdf(nextUrl));
    await waitFor(() => expect(pdfDecoders.has(nextUrl)).toBe(true));
    if (failureTiming === "after") await failRequest();

    expect(await screen.findByText("PDF page 1")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it("invalidates a loaded managed PDF immediately when its provider changes", async () => {
  const data = emptyPdfEmbedData({ source: { mode: "managed", mediaId: "pdf-1" } });
  const firstUrl = "https://example.com/first.pdf";
  const first = { resolve: vi.fn().mockResolvedValue(firstUrl) };
  let rejectReplacement: (reason: Error) => void = () => {
    throw new Error("Replacement resolution was not initialized");
  };
  const replacement = new Promise<string>((_resolve, reject) => {
    rejectReplacement = reject;
  });
  const second = { resolve: vi.fn(() => replacement) };
  const port = (resolver: typeof first | typeof second) =>
    resolver as NonNullable<React.ComponentProps<typeof PdfEmbedSurface>["mediaPort"]>;
  const { rerender } = render(<PdfEmbedSurface data={data} mediaPort={port(first)} />);
  await screen.findByText("PDF page 1");
  const reportOldPageError = pdfRenderConfirmation.errorCallbacks.get(1);
  expect(reportOldPageError).toBeDefined();

  rerender(<PdfEmbedSurface data={data} mediaPort={port(second)} />);
  expect(screen.queryByText("PDF page 1")).not.toBeInTheDocument();
  expect(screen.getByRole("status", { name: "Page count unavailable" })).toBeInTheDocument();

  await act(async () => rejectReplacement(new Error("Missing file")));
  expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load this PDF.");

  rerender(<PdfEmbedSurface data={data} mediaPort={port(first)} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await screen.findByText("PDF page 1");
  act(() => reportOldPageError?.(new Error("Old page failed")));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(first.resolve).toHaveBeenCalledTimes(2);
});

function resizeEntry(target: Element): ResizeObserverEntry {
  return {
    target,
    contentRect: target.getBoundingClientRect(),
    borderBoxSize: [],
    contentBoxSize: [],
    devicePixelContentBoxSize: [],
  };
}
