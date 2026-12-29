import {
  ArrowSquareOutIcon as ArrowSquareOut,
  CaretLeftIcon as CaretLeft,
  CaretRightIcon as CaretRight,
  MinusIcon as Minus,
  PlusIcon as Plus,
  WarningCircleIcon as WarningCircle,
} from "@phosphor-icons/react";
import type { PdfEmbedData } from "@scaffold/contracts";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { BOUNDED_PLACEMENT_ATTR } from "@/editor/frame/model/bounded-placement";
import { CourseButton, CourseIconButton } from "@/ui/components/course/CourseActions/CourseActions";

import decoderIntegrity from "./pdf-decoder-integrity.json";
import type { PdfEmbedRuntimeController } from "./pdf-embed-runtime-controller";

import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import jbig2Url from "pdfjs-dist/wasm/jbig2.wasm?url";
import openJpegUrl from "pdfjs-dist/wasm/openjpeg.wasm?url";

import "./PdfEmbed.css";

interface MediaPortLite {
  resolve: (mediaId: string) => Promise<string>;
}

interface PdfPageDimensions {
  originalHeight: number;
  originalWidth: number;
  pageNumber: number;
}

interface ViewerProps {
  url: string;
  pageNumber: number;
  scale?: number;
  width?: number;
  onLoadSuccess: (numPages: number) => void;
  onLoadError: (message: string) => void;
  onPageRenderError: (pageNumber: number, message: string) => void;
  onPageLoadSuccess: (dimensions: PdfPageDimensions) => void;
  onPageRenderSuccess: (pageNumber: number) => void;
}

const PDF_ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;
const PDF_LOAD_ERROR_MESSAGE = "We couldn't load this PDF. Check the source or your network.";

const decoderUrls = new Map([
  ["jbig2.wasm", { url: jbig2Url, integrity: decoderIntegrity.digests["jbig2.wasm"] }],
  ["openjpeg.wasm", { url: openJpegUrl, integrity: decoderIntegrity.digests["openjpeg.wasm"] }],
]);

function createPdfOptions(onDecoderError: (message: string) => void) {
  return {
    // Let PDF.js request the decoders through the bundled asset URLs as needed.
    useWorkerFetch: false,
    BinaryDataFactory: class {
      async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
        const decoder = decoderUrls.get(filename);
        if (kind !== "wasmUrl" || !decoder) {
          throw new Error(`PDF.js requested an unavailable resource: ${kind}/${filename}.`);
        }

        try {
          // Fetch enforces the pinned digest before PDF.js can consume the bytes.
          const response = await fetch(decoder.url, { integrity: decoder.integrity });
          if (!response.ok) {
            throw new Error(`Could not load PDF decoder ${filename} (${response.status}).`);
          }
          return new Uint8Array(await response.arrayBuffer());
        } catch (error) {
          // PDF.js may resolve the page render after dropping the undecodable image.
          onDecoderError(error instanceof Error ? error.message : PDF_LOAD_ERROR_MESSAGE);
          throw error;
        }
      }
    },
  };
}

type PdfZoomScale = (typeof PDF_ZOOM_STEPS)[number];
type PdfZoom = "fit" | PdfZoomScale;

const PdfViewer = lazy<ComponentType<ViewerProps>>(async () => {
  const { Document, Page, pdfjs } = await import("react-pdf");

  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  function Renderer({
    url,
    pageNumber,
    scale,
    width,
    onLoadSuccess,
    onLoadError,
    onPageRenderError,
    onPageLoadSuccess,
    onPageRenderSuccess,
  }: ViewerProps) {
    const mountedRef = useRef(false);
    const pageRequest = useMemo(() => ({ pageNumber }), [pageNumber]);
    const currentPageRequest = useRef<typeof pageRequest | null>(null);
    useLayoutEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);
    useLayoutEffect(() => {
      currentPageRequest.current = pageRequest;
      return () => {
        currentPageRequest.current = null;
      };
    }, [pageRequest]);

    const [decoderError, setDecoderError] = useState<string | null>(null);
    const options = useMemo(() => createPdfOptions(setDecoderError), []);

    useEffect(() => {
      if (decoderError !== null) onLoadError(decoderError);
    }, [decoderError, onLoadError]);

    if (decoderError !== null) {
      return <PdfErrorMessage>{PDF_LOAD_ERROR_MESSAGE}</PdfErrorMessage>;
    }

    return (
      <Document
        className="sc-course-pdf-embed__document"
        file={url}
        options={options}
        suspense={false}
        loading={<PdfStateMessage>{mediaLoadingMessage("pdf")}</PdfStateMessage>}
        error={<PdfErrorMessage>{PDF_LOAD_ERROR_MESSAGE}</PdfErrorMessage>}
        noData={<PdfErrorMessage>{mediaMissingMessage("pdf")}</PdfErrorMessage>}
        onLoadSuccess={({ numPages }) => {
          if (mountedRef.current) onLoadSuccess(numPages);
        }}
        onLoadError={(error) => {
          if (mountedRef.current) onLoadError(error.message);
        }}
        onSourceError={(error) => {
          if (mountedRef.current) onLoadError(error.message);
        }}
      >
        <Page
          pageNumber={pageNumber}
          suspense={false}
          renderAnnotationLayer
          renderTextLayer
          {...(scale === undefined ? {} : { scale })}
          {...(width === undefined ? {} : { width })}
          onLoadSuccess={({ originalHeight, originalWidth, pageNumber: loadedPageNumber }) => {
            if (currentPageRequest.current !== pageRequest) return;
            onPageLoadSuccess({
              originalHeight,
              originalWidth,
              pageNumber: loadedPageNumber,
            });
          }}
          onLoadError={(error) => {
            if (currentPageRequest.current === pageRequest)
              onPageRenderError(pageNumber, error.message);
          }}
          onRenderError={(error) => {
            if (currentPageRequest.current === pageRequest)
              onPageRenderError(pageNumber, error.message);
          }}
          onRenderSuccess={({ pageNumber: renderedPageNumber }) => {
            if (currentPageRequest.current === pageRequest) onPageRenderSuccess(renderedPageNumber);
          }}
        />
      </Document>
    );
  }

  return { default: Renderer };
});

export function PdfEmbedSurface({
  controller,
  data,
  emptyAction,
  mediaPort,
  onOpen,
  onPagePresented,
  presented = true,
  replaceAction,
}: {
  controller?: PdfEmbedRuntimeController;
  data: PdfEmbedData;
  emptyAction?: ReactNode;
  mediaPort: MediaPortLite | null;
  onOpen?: () => void;
  onPagePresented?: (page: { pageNumber: number; pageCount: number }) => void;
  presented?: boolean;
  replaceAction?: ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const focusedControl = useRef<HTMLButtonElement | null>(null);
  const pendingRetryFocus = useRef(false);
  const retryRef = useRef<HTMLButtonElement | null>(null);
  const [resolutionAttempt, setResolutionAttempt] = useState(0);
  const [viewerAttempt, setViewerAttempt] = useState(0);
  const generatedId = useId();
  const [stageSize, setStageSize] = useState<{
    boundedHeight: number | null;
    borderBlockSize: number;
    width: number;
  }>({ boundedHeight: null, borderBlockSize: 0, width: 0 });
  const [pageDimensions, setPageDimensions] = useState<PdfPageDimensions | null>(null);
  const [renderedPageNumber, setRenderedPageNumber] = useState<number | null>(null);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(data.initialPage);
  const [zoom, setZoom] = useState<PdfZoom>("fit");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const source = data.source;
  const hasSource = source !== null;
  const pdfTitle = data.title.trim();
  const pdfLabel = pdfTitle || "PDF";
  const captionId = `${generatedId}-caption`;
  const pagerId = `${generatedId}-pager`;
  const zoomStatusId = `${generatedId}-zoom-status`;
  const managedMediaId = source?.mode === "managed" ? source.mediaId : null;
  const externalSrc = source?.mode === "external" ? source.src : null;

  useEffect(() => {
    if (!controller) return;
    return controller.attachRequestPage(setPageNumber);
  }, [controller]);

  const managedRequest = useMemo(
    () => (managedMediaId ? { mediaId: managedMediaId, mediaPort, resolutionAttempt } : null),
    [managedMediaId, mediaPort, resolutionAttempt],
  );
  const [resolution, setResolution] = useState<{
    request: NonNullable<typeof managedRequest>;
    url: string | null;
  } | null>(null);

  useLayoutEffect(() => {
    if (!managedRequest) return;
    let cancelled = false;
    void (async () => {
      try {
        const url = await managedRequest.mediaPort?.resolve(managedRequest.mediaId);
        if (!cancelled) setResolution({ request: managedRequest, url: url ?? null });
      } catch {
        if (!cancelled) setResolution({ request: managedRequest, url: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [managedRequest]);

  const currentResolution = resolution?.request === managedRequest ? resolution : null;
  const fileUrl = externalSrc ?? currentResolution?.url ?? null;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => {
      const frame = stage.closest(".sc-course-pdf-embed");
      const computedStyle = getComputedStyle(stage);
      const borderBlockSize =
        (Number.parseFloat(computedStyle.borderTopWidth) || 0) +
        (Number.parseFloat(computedStyle.borderBottomWidth) || 0);
      const borderInlineSize =
        (Number.parseFloat(computedStyle.borderLeftWidth) || 0) +
        (Number.parseFloat(computedStyle.borderRightWidth) || 0);
      const innerHeight =
        stage.offsetHeight > 0 ? stage.offsetHeight - borderBlockSize : stage.clientHeight;
      const innerWidth =
        stage.offsetWidth > 0 ? stage.offsetWidth - borderInlineSize : stage.clientWidth;
      const next = {
        boundedHeight: frame?.getAttribute(BOUNDED_PLACEMENT_ATTR) === "fill" ? innerHeight : null,
        borderBlockSize,
        width: innerWidth,
      };
      setStageSize((current) =>
        current.width === next.width &&
        current.boundedHeight === next.boundedHeight &&
        current.borderBlockSize === next.borderBlockSize
          ? current
          : next,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hasSource]);

  const [pageSource, setPageSource] = useState({
    generation: 0,
    viewerAttempt,
    controller,
    fileUrl,
    initialPage: data.initialPage,
  });
  const [previousPageNumber, setPreviousPageNumber] = useState(pageNumber);
  if (previousPageNumber !== pageNumber) {
    setPreviousPageNumber(pageNumber);
    setRenderedPageNumber(null);
  }
  if (
    pageSource.viewerAttempt !== viewerAttempt ||
    pageSource.controller !== controller ||
    pageSource.fileUrl !== fileUrl ||
    pageSource.initialPage !== data.initialPage
  ) {
    setPageSource({
      generation: pageSource.generation + 1,
      viewerAttempt,
      controller,
      fileUrl,
      initialPage: data.initialPage,
    });
    setPageNumber(Math.max(1, data.initialPage));
    setPageDimensions(null);
    setRenderedPageNumber(null);
    setZoom("fit");
    setErrorMessage(null);
    setNumPages(null);
  } else if (numPages !== null && pageNumber > numPages) {
    setPageNumber(numPages);
  }

  useEffect(() => {
    controller?.reset();
  }, [controller, fileUrl, data.initialPage, viewerAttempt]);

  useEffect(() => {
    if (!presented || !onPagePresented || numPages === null || renderedPageNumber !== pageNumber) {
      return;
    }
    onPagePresented({ pageNumber, pageCount: numPages });
  }, [numPages, onPagePresented, pageNumber, presented, renderedPageNumber]);

  useEffect(() => {
    if (!controller || !presented || numPages === null || renderedPageNumber !== pageNumber) return;
    controller.present(pageNumber);
  }, [controller, numPages, pageNumber, presented, renderedPageNumber]);

  const goToPage = useCallback(
    (next: number) => {
      if (numPages === null) return;
      const clamped = Math.max(1, Math.min(next, numPages));
      if (!controller) {
        setPageNumber(clamped);
        return;
      }
      void controller.navigateTo(clamped, "learner", new AbortController().signal);
    },
    [controller, numPages],
  );

  const showStats = useMemo(() => numPages !== null && !errorMessage, [numPages, errorMessage]);
  const pageStatusLabel = showStats
    ? `Page ${pageNumber} of ${numPages}`
    : "Page count unavailable";

  const hasLoadFailure = currentResolution?.url === null || errorMessage !== null;
  const activePageDimensions = pageDimensions?.pageNumber === pageNumber ? pageDimensions : null;
  const fittedPageWidth = resolvePdfPageWidth({
    availableHeight: stageSize.boundedHeight,
    availableWidth: stageSize.width,
    pageDimensions: activePageDimensions,
  });
  const fitScale = resolvePdfFitScale(fittedPageWidth, activePageDimensions);
  const fittedPageHeight = resolvePdfPageHeight(fittedPageWidth, activePageDimensions);
  const unboundedZoomStageHeight =
    zoom !== "fit" && stageSize.boundedHeight === null && fittedPageHeight > 0
      ? Math.floor(fittedPageHeight + stageSize.borderBlockSize)
      : null;
  const zoomOutScale = resolveNextPdfZoomScale(zoom === "fit" ? fitScale : zoom, -1);
  const zoomInScale = resolveNextPdfZoomScale(zoom === "fit" ? fitScale : zoom, 1);
  const zoomLabel = zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`;

  useLayoutEffect(() => {
    pendingRetryFocus.current = false;
  }, [externalSrc, managedMediaId, mediaPort]);

  useLayoutEffect(() => {
    if (!pendingRetryFocus.current) return;
    if (!hasLoadFailure && renderedPageNumber === null) return;
    pendingRetryFocus.current = false;
    const stage = stageRef.current;
    if (hasLoadFailure && stage && stage.ownerDocument.activeElement === stage) {
      retryRef.current?.focus();
    }
  }, [hasLoadFailure, renderedPageNumber]);

  useLayoutEffect(() => {
    const button = focusedControl.current;
    if (!button?.disabled) return;
    focusedControl.current = null;
    const { activeElement, body } = button.ownerDocument;
    if (activeElement !== button && activeElement !== body) return;

    const nextControl =
      button.parentElement?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    (nextControl ?? retryRef.current ?? stageRef.current)?.focus();
  });

  if (!source) {
    return emptyAction ?? <PdfStateMessage>{mediaMissingMessage("pdf")}</PdfStateMessage>;
  }

  return (
    <figure
      className="sc-course-pdf-embed__figure"
      aria-labelledby={pdfTitle ? captionId : undefined}
      aria-label={pdfTitle ? undefined : "PDF embed"}
    >
      {pdfTitle ? (
        <figcaption id={captionId} className="sc-course-pdf-embed__caption">
          {pdfTitle}
        </figcaption>
      ) : null}
      <div
        ref={stageRef}
        onBlur={() => {
          pendingRetryFocus.current = false;
        }}
        className="sc-course-pdf-embed__stage"
        role="group"
        aria-label={`${pdfLabel} preview`}
        aria-describedby={showStats ? pagerId : undefined}
        data-pdf-zoomed={zoom === "fit" ? undefined : ""}
        style={
          unboundedZoomStageHeight === null
            ? undefined
            : { blockSize: `${unboundedZoomStageHeight}px` }
        }
        tabIndex={zoom === "fit" ? -1 : 0}
      >
        {fileUrl && fittedPageWidth > 0 && !hasLoadFailure ? (
          <Suspense fallback={<PdfStateMessage>{mediaLoadingMessage("pdf")}</PdfStateMessage>}>
            <PdfViewer
              key={pageSource.generation}
              url={fileUrl}
              pageNumber={pageNumber}
              {...(zoom === "fit" ? { width: fittedPageWidth } : { scale: zoom })}
              onLoadSuccess={(pages) => {
                setNumPages(pages);
                setErrorMessage(null);
                controller?.load(pages);
              }}
              onLoadError={(message) => {
                setErrorMessage(message);
                setNumPages(null);
                controller?.fail();
              }}
              onPageRenderError={(_failedPageNumber, message) => {
                setErrorMessage(message);
                setNumPages(null);
                controller?.fail();
              }}
              onPageLoadSuccess={(dimensions) => {
                setPageDimensions((current) =>
                  current?.pageNumber === dimensions.pageNumber &&
                  current.originalWidth === dimensions.originalWidth &&
                  current.originalHeight === dimensions.originalHeight
                    ? current
                    : dimensions,
                );
              }}
              onPageRenderSuccess={setRenderedPageNumber}
            />
          </Suspense>
        ) : hasLoadFailure ? (
          <PdfErrorMessage>{PDF_LOAD_ERROR_MESSAGE}</PdfErrorMessage>
        ) : (
          <PdfStateMessage>{mediaLoadingMessage("pdf")}</PdfStateMessage>
        )}
      </div>
      <div
        className="sc-course-pdf-embed__chrome"
        contentEditable={false}
        onFocus={(event) => {
          focusedControl.current = event.target instanceof HTMLButtonElement ? event.target : null;
        }}
        onBlur={(event) => {
          // Browsers can blur a button as soon as it becomes disabled.
          if (event.relatedTarget || !focusedControl.current?.disabled) {
            focusedControl.current = null;
          }
        }}
      >
        <div className="sc-course-pdf-embed__nav">
          <CourseIconButton
            type="button"
            onClick={() => goToPage(pageNumber - 1)}
            disabled={pageNumber <= 1 || numPages === null}
            className="sc-course-pdf-embed__nav-button"
            aria-label="Previous page"
            size="large"
            emphasis="muted"
          >
            <CaretLeft size={16} weight="bold" aria-hidden />
          </CourseIconButton>
          <div
            id={pagerId}
            className="sc-course-pdf-embed__pager"
            role="status"
            aria-live="polite"
            aria-label={pageStatusLabel}
          >
            {showStats ? (
              <>
                <span className="sc-course-pdf-embed__page-current">{pageNumber}</span>
                <span className="sc-course-pdf-embed__page-divider">/</span>
                <span className="sc-course-pdf-embed__page-total">{numPages}</span>
              </>
            ) : (
              <span className="sc-course-pdf-embed__page-stat">-</span>
            )}
          </div>
          <CourseIconButton
            type="button"
            onClick={() => goToPage(pageNumber + 1)}
            disabled={numPages === null || pageNumber >= numPages}
            className="sc-course-pdf-embed__nav-button"
            aria-label="Next page"
            size="large"
            emphasis="muted"
          >
            <CaretRight size={16} weight="bold" aria-hidden />
          </CourseIconButton>
        </div>
        <div
          className="sc-course-pdf-embed__zoom"
          role="group"
          aria-label="PDF zoom controls"
          aria-describedby={zoomStatusId}
        >
          <CourseIconButton
            type="button"
            onClick={() => {
              if (zoomOutScale !== null) setZoom(zoomOutScale);
            }}
            disabled={!showStats || zoomOutScale === null}
            className="sc-course-pdf-embed__zoom-button"
            aria-label="Zoom out"
            size="large"
            emphasis="muted"
          >
            <Minus size={16} weight="bold" aria-hidden />
          </CourseIconButton>
          <CourseButton
            type="button"
            onClick={() => setZoom("fit")}
            disabled={!showStats || zoom === "fit"}
            className="sc-course-pdf-embed__zoom-value"
            aria-label={zoom === "fit" ? "PDF zoom set to fit" : `Zoom ${zoomLabel}. Reset to fit`}
            size="large"
            emphasis="muted"
          >
            {zoomLabel}
          </CourseButton>
          <CourseIconButton
            type="button"
            onClick={() => {
              if (zoomInScale !== null) setZoom(zoomInScale);
            }}
            disabled={!showStats || zoomInScale === null}
            className="sc-course-pdf-embed__zoom-button"
            aria-label="Zoom in"
            size="large"
            emphasis="muted"
          >
            <Plus size={16} weight="bold" aria-hidden />
          </CourseIconButton>
        </div>
        <span
          id={zoomStatusId}
          className="sc-sr-only"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-label={`PDF zoom ${zoomLabel}`}
        >
          PDF zoom {zoomLabel}
        </span>
        <div className="sc-course-pdf-embed__chrome-end">
          {hasLoadFailure && (fileUrl || managedRequest?.mediaPort) ? (
            <CourseButton
              ref={retryRef}
              type="button"
              size="large"
              emphasis="muted"
              onClick={() => {
                stageRef.current?.focus();
                pendingRetryFocus.current = true;
                if (fileUrl) {
                  setViewerAttempt((attempt) => attempt + 1);
                } else {
                  setResolutionAttempt((attempt) => attempt + 1);
                }
              }}
            >
              Retry PDF
            </CourseButton>
          ) : null}
          {replaceAction}
          {fileUrl ? (
            <CourseButton
              asChild
              className="sc-course-pdf-embed__open"
              size="large"
              emphasis="muted"
            >
              <a
                href={fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onOpen}
                aria-label={`Open ${pdfLabel} in new tab`}
              >
                <ArrowSquareOut size={16} weight="bold" aria-hidden />
                <span>Open</span>
              </a>
            </CourseButton>
          ) : null}
        </div>
      </div>
    </figure>
  );
}

function resolvePdfPageWidth({
  availableHeight,
  availableWidth,
  pageDimensions,
}: {
  availableHeight: number | null;
  availableWidth: number;
  pageDimensions: PdfPageDimensions | null;
}): number {
  if (
    availableHeight === null ||
    availableHeight <= 0 ||
    !pageDimensions ||
    pageDimensions.originalHeight <= 0 ||
    pageDimensions.originalWidth <= 0
  ) {
    return availableWidth;
  }

  return Math.min(
    availableWidth,
    (availableHeight * pageDimensions.originalWidth) / pageDimensions.originalHeight,
  );
}

function resolvePdfFitScale(
  fittedPageWidth: number,
  pageDimensions: PdfPageDimensions | null,
): number {
  if (!pageDimensions || pageDimensions.originalWidth <= 0) return 1;
  return fittedPageWidth / pageDimensions.originalWidth;
}

function resolvePdfPageHeight(
  fittedPageWidth: number,
  pageDimensions: PdfPageDimensions | null,
): number {
  if (!pageDimensions || pageDimensions.originalWidth <= 0) return 0;
  return (fittedPageWidth * pageDimensions.originalHeight) / pageDimensions.originalWidth;
}

function resolveNextPdfZoomScale(currentScale: number, direction: -1 | 1): PdfZoomScale | null {
  if (direction === 1) {
    return PDF_ZOOM_STEPS.find((step) => step > currentScale + Number.EPSILON) ?? null;
  }

  for (let index = PDF_ZOOM_STEPS.length - 1; index >= 0; index -= 1) {
    const step = PDF_ZOOM_STEPS[index];
    if (step !== undefined && step < currentScale - Number.EPSILON) return step;
  }

  return null;
}

function PdfStateMessage({ children }: { children: ReactNode }) {
  return (
    <div className="sc-course-pdf-embed__state" role="status">
      {children}
    </div>
  );
}

function PdfErrorMessage({ children }: { children: ReactNode }) {
  return (
    <div
      className="sc-course-pdf-embed__state sc-course-pdf-embed__state--error"
      data-course-state="error"
      role="alert"
    >
      <WarningCircle size={14} weight="fill" aria-hidden />
      <span>{children}</span>
    </div>
  );
}
