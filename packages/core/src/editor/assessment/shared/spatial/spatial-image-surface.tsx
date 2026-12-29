import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type SyntheticEvent,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";

import {
  resolveMediaFitSize,
  type MediaFitSize,
  type MediaFitStrategy,
} from "@/editor/media/model/media-fit-size";

export interface SpatialImageNaturalSize {
  readonly width: number;
  readonly height: number;
}

export interface SpatialImagePoint {
  readonly x: number;
  readonly y: number;
}

export type SpatialImagePresentationStatus = "empty" | "loading" | "ready" | "unavailable";

export interface SpatialImageSurfaceState {
  readonly status: SpatialImagePresentationStatus;
  readonly naturalSize: SpatialImageNaturalSize | null;
  readonly aspectRatio: number;
  readonly imageElement: HTMLImageElement | null;
  readonly pointFromClient: (point: SpatialImagePoint) => SpatialImagePoint | null;
}

export type SpatialImageFitStrategy = MediaFitStrategy;

export interface SpatialImageSurfaceProps {
  readonly src: string | null;
  readonly alt: string;
  readonly aspectRatioCssProperty?: `--${string}` | undefined;
  /** Overlays anchored on edge points (markers, badges, labels) need to
      spill past the image box; authoring keeps the default clip. */
  readonly overlayOverflow?: "hidden" | "visible" | undefined;
  readonly fitContainerRef?: RefObject<HTMLElement | null> | undefined;
  readonly fitStrategy?: SpatialImageFitStrategy | undefined;
  readonly className?: string | undefined;
  readonly imageClassName?: string | undefined;
  readonly surfaceProps?:
    | Omit<HTMLAttributes<HTMLDivElement>, "children" | "className" | "style">
    | undefined;
  readonly onImageLoad?: ((naturalSize: SpatialImageNaturalSize) => void) | undefined;
  readonly onImageError?: (() => void) | undefined;
  readonly children?: ((state: SpatialImageSurfaceState) => ReactNode) | undefined;
}

export const SpatialImageSurface = forwardRef<HTMLDivElement, SpatialImageSurfaceProps>(
  function SpatialImageSurface(
    {
      alt,
      aspectRatioCssProperty,
      children,
      className,
      fitContainerRef,
      fitStrategy = "contain",
      imageClassName,
      onImageError,
      onImageLoad,
      overlayOverflow = "hidden",
      src,
      surfaceProps,
    },
    forwardedRef: Ref<HTMLDivElement>,
  ) {
    const [surface, setSurface] = useState<HTMLDivElement | null>(null);
    const [imageElement, setImageElement] = useState<HTMLImageElement | null>(null);
    const [previousSrc, setPreviousSrc] = useState(src);
    const [status, setStatus] = useState<SpatialImagePresentationStatus>(src ? "loading" : "empty");
    const [naturalSize, setNaturalSize] = useState<SpatialImageNaturalSize | null>(null);
    const [fitSize, setFitSize] = useState<MediaFitSize | null>(null);

    const setSurfaceRef = useCallback(
      (element: HTMLDivElement | null) => {
        setSurface(element);
        if (typeof forwardedRef === "function") {
          const cleanup = forwardedRef(element);
          if (typeof cleanup === "function") {
            return () => {
              setSurface(null);
              cleanup();
            };
          }
        } else if (forwardedRef) {
          forwardedRef.current = element;
        }
        return undefined;
      },
      [forwardedRef],
    );

    if (src !== previousSrc) {
      setPreviousSrc(src);
      setImageElement(null);
      setNaturalSize(null);
      setFitSize(null);
      setStatus(src ? "loading" : "empty");
    }

    const pointFromClient = useCallback(
      (point: SpatialImagePoint): SpatialImagePoint | null => {
        if (
          status !== "ready" ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          !surface
        ) {
          return null;
        }
        const rect = surface.getBoundingClientRect();
        return clientPointToNormalizedImagePoint(point, rect);
      },
      [status, surface],
    );

    const state = useMemo<SpatialImageSurfaceState>(() => {
      const aspectRatio = naturalSize ? naturalSize.width / naturalSize.height : 1;
      return {
        status,
        naturalSize,
        aspectRatio,
        imageElement: status === "ready" ? imageElement : null,
        pointFromClient,
      };
    }, [imageElement, naturalSize, pointFromClient, status]);

    useLayoutEffect(() => {
      const fitContainer = fitContainerRef?.current ?? surface?.parentElement;
      if (!surface || !fitContainer || status !== "ready" || !naturalSize) {
        setFitSize(null);
        return undefined;
      }

      const updateFitSize = () => {
        const style = getComputedStyle(fitContainer);
        const horizontalPadding =
          finiteCssLength(style.paddingLeft) + finiteCssLength(style.paddingRight);
        const verticalPadding =
          finiteCssLength(style.paddingTop) + finiteCssLength(style.paddingBottom);
        const nextSize = resolveMediaFitSize({
          availableHeight: Math.max(0, fitContainer.clientHeight - verticalPadding),
          availableWidth: Math.max(0, fitContainer.clientWidth - horizontalPadding),
          intrinsicHeight: naturalSize.height,
          intrinsicWidth: naturalSize.width,
          strategy: fitStrategy,
        });
        setFitSize((current) => (sameFitSize(current, nextSize) ? current : nextSize));
      };

      updateFitSize();
      if (typeof ResizeObserver === "undefined") return undefined;
      const observer = new ResizeObserver(updateFitSize);
      observer.observe(fitContainer);
      return () => observer.disconnect();
    }, [fitContainerRef, fitStrategy, naturalSize, status, surface]);

    const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      const nextNaturalSize = {
        width: image.naturalWidth,
        height: image.naturalHeight,
      };
      if (!isPositiveFinite(nextNaturalSize.width) || !isPositiveFinite(nextNaturalSize.height)) {
        setNaturalSize(null);
        setStatus("unavailable");
        onImageError?.();
        return;
      }
      setImageElement(image);
      setNaturalSize(nextNaturalSize);
      setStatus("ready");
      onImageLoad?.(nextNaturalSize);
    };

    const handleImageError = () => {
      setNaturalSize(null);
      setStatus("unavailable");
      onImageError?.();
    };

    const surfaceStyle = {
      ...(aspectRatioCssProperty ? { [aspectRatioCssProperty]: String(state.aspectRatio) } : {}),
      aspectRatio: state.aspectRatio,
      overflow: overlayOverflow,
      position: "relative",
      ...(fitSize
        ? {
            height: `${fitSize.height}px`,
            width: `${fitSize.width}px`,
          }
        : {}),
    } satisfies CSSProperties;

    return (
      <div
        {...surfaceProps}
        ref={setSurfaceRef}
        className={className}
        data-spatial-image-overlay=""
        data-spatial-image-surface=""
        data-spatial-image-surface-state={status}
        data-spatial-image-fit={fitStrategy}
        style={surfaceStyle}
      >
        {src ? (
          <img
            src={src}
            alt={alt}
            className={imageClassName}
            draggable={false}
            onLoad={handleImageLoad}
            onError={handleImageError}
            style={{ display: "block", height: "100%", objectFit: "contain", width: "100%" }}
          />
        ) : null}
        {children?.(state)}
      </div>
    );
  },
);

export function normalizedPointToOverlayStyle(point: SpatialImagePoint): Readonly<{
  left: string;
  top: string;
}> {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error("Expected a finite normalized image point.");
  }
  if (point.x < 0 || point.x > 100 || point.y < 0 || point.y > 100) {
    throw new Error("Expected a normalized image point within the image bounds.");
  }
  return { left: `${point.x}%`, top: `${point.y}%` };
}

export function clientPointToNormalizedImagePoint(
  point: SpatialImagePoint,
  rect: Pick<DOMRect, "bottom" | "height" | "left" | "right" | "top" | "width">,
): SpatialImagePoint | null {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    point.x < rect.left ||
    point.x > rect.right ||
    point.y < rect.top ||
    point.y > rect.bottom
  ) {
    return null;
  }
  return {
    x: clampPercent(((point.x - rect.left) / rect.width) * 100),
    y: clampPercent(((point.y - rect.top) / rect.height) * 100),
  };
}

function finiteCssLength(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sameFitSize(current: MediaFitSize | null, next: MediaFitSize | null): boolean {
  if (current === next) return true;
  return Boolean(
    current &&
    next &&
    Math.abs(current.width - next.width) < 0.5 &&
    Math.abs(current.height - next.height) < 0.5,
  );
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}
