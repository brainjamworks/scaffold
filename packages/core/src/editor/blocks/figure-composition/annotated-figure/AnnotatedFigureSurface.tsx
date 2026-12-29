import { ImageIcon as ImagePlaceholder } from "@phosphor-icons/react";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

import type { AnnotatedFigureData } from "@scaffold/contracts";
import type { AnnotatedFigureAnnotationProjection } from "./annotated-figure-document-model";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { resolveMediaFitSize, type MediaFitSize } from "@/editor/media/model/media-fit-size";
import { presentationVisualTargetAttributes } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import {
  matchesPresentationTargetMarkerFilter,
  type PresentationTargetMarkerFilter,
} from "@/runtime/presentation/visual/runtime-visual-target-eligibility";

interface AnnotatedFigureNaturalSize {
  height: number;
  source: string;
  width: number;
}

interface AnnotatedFigureFitSize extends MediaFitSize {
  source: string;
}

export function AnnotatedFigureSurface({
  data,
  annotations,
  errorMessage,
  emptyAction,
  expandAction,
  fileUrl,
  imageKey,
  draggingPinId,
  stageRef,
  onActivatePin,
  onImageError,
  onPinPointerCancel,
  onPinPointerDown,
  onPinKeyDown,
  onPinPointerMove,
  onPinPointerUp,
  onStageClick,
  markAnnotationTargets = false,
  onPinElementChange,
  pinActivationLabel,
  presentation = "compact",
  renderPinActivator,
}: {
  data: AnnotatedFigureData;
  annotations: readonly Pick<AnnotatedFigureAnnotationProjection, "id" | "number" | "x" | "y">[];
  errorMessage?: string | null;
  emptyAction?: ReactNode;
  expandAction?: ReactNode;
  fileUrl: string | null;
  imageKey?: string | null;
  draggingPinId?: string | null;
  stageRef?: RefObject<HTMLDivElement | null>;
  onActivatePin?: (pinId: string) => void;
  onImageError?: (failedUrl: string) => void;
  onPinElementChange?: (pinId: string, element: HTMLElement | null) => void;
  onPinPointerCancel?: (pinId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPinPointerDown?: (pinId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPinKeyDown?: (pinId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onPinPointerMove?: (pinId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPinPointerUp?: (pinId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onStageClick?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  markAnnotationTargets?: PresentationTargetMarkerFilter;
  pinActivationLabel?: (
    annotation: Pick<AnnotatedFigureAnnotationProjection, "id" | "number" | "x" | "y">,
  ) => string;
  presentation?: "compact" | "lightbox" | "workspace";
  renderPinActivator?: (
    annotation: Pick<AnnotatedFigureAnnotationProjection, "id" | "number" | "x" | "y">,
    activator: ReactElement,
  ) => ReactNode;
}) {
  const hasSource = data.source !== null;
  const fitStageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<AnnotatedFigureNaturalSize | null>(null);
  const [fitSize, setFitSize] = useState<AnnotatedFigureFitSize | null>(null);
  const [failedImageKey, setFailedImageKey] = useState<string | null>(null);

  const sourceDescriptor =
    data.source === null
      ? "null"
      : data.source.mode === "external"
        ? `external:${data.source.src}`
        : `managed:${data.source.mediaId}`;
  const attemptIdentity = fileUrl ? (imageKey ?? `${sourceDescriptor}\u0000${fileUrl}`) : null;
  const [attempt, setAttempt] = useState({ identity: attemptIdentity, generation: 0 });
  if (attempt.identity !== attemptIdentity) {
    setAttempt({ identity: attemptIdentity, generation: attempt.generation + 1 });
  }
  const activeImageKey = attemptIdentity ? `${attempt.generation}:${attemptIdentity}` : null;

  const isLocalImageError = activeImageKey !== null && failedImageKey === activeImageKey;
  const effectiveErrorMessage =
    errorMessage ?? (isLocalImageError ? mediaUnavailableMessage("image") : null);
  const activeNaturalSize =
    !effectiveErrorMessage && naturalSize?.source === activeImageKey ? naturalSize : null;
  const activeFitSize =
    !effectiveErrorMessage && fitSize?.source === activeImageKey ? fitSize : null;
  const canvasStyle = useMemo(
    () =>
      ({
        ...(activeNaturalSize
          ? { aspectRatio: activeNaturalSize.width / activeNaturalSize.height }
          : {}),
        ...(activeFitSize
          ? {
              height: `${activeFitSize.height}px`,
              width: `${activeFitSize.width}px`,
            }
          : {}),
      }) as CSSProperties,
    [activeFitSize, activeNaturalSize],
  );

  useLayoutEffect(() => {
    const fitStage = fitStageRef.current;
    if (!activeImageKey || effectiveErrorMessage || !fitStage || !activeNaturalSize) {
      setFitSize(null);
      return undefined;
    }

    const updateFitSize = () => {
      const fitStageStyle = getComputedStyle(fitStage);
      const nextSize = resolveMediaFitSize({
        availableHeight:
          fitStage.clientHeight -
          Number.parseFloat(fitStageStyle.paddingTop) -
          Number.parseFloat(fitStageStyle.paddingBottom),
        availableWidth:
          fitStage.clientWidth -
          Number.parseFloat(fitStageStyle.paddingLeft) -
          Number.parseFloat(fitStageStyle.paddingRight),
        intrinsicHeight: activeNaturalSize.height,
        intrinsicWidth: activeNaturalSize.width,
        strategy: "contain",
      });
      setFitSize((current) => {
        if (!nextSize) return null;
        if (
          current &&
          current.source === activeImageKey &&
          Math.abs(current.width - nextSize.width) < 0.5 &&
          Math.abs(current.height - nextSize.height) < 0.5
        ) {
          return current;
        }
        return { ...nextSize, source: activeImageKey };
      });
    };

    updateFitSize();
    if (typeof ResizeObserver === "undefined") return undefined;

    const resizeObserver = new ResizeObserver(updateFitSize);
    resizeObserver.observe(fitStage);
    return () => resizeObserver.disconnect();
  }, [activeImageKey, activeNaturalSize, effectiveErrorMessage]);

  return (
    <div
      ref={fitStageRef}
      className="sc-course-annotated-figure__stage"
      data-presentation={presentation}
      role="group"
      aria-label="Annotated figure image"
      contentEditable={false}
    >
      {effectiveErrorMessage ? (
        <div className="sc-course-annotated-figure__empty" role="alert">
          <ImagePlaceholder size={20} weight="regular" aria-hidden />
          <span>{effectiveErrorMessage}</span>
        </div>
      ) : fileUrl && activeImageKey ? (
        <div
          ref={stageRef}
          className={
            onStageClick
              ? "sc-course-annotated-figure__canvas sc-course-annotated-figure__canvas--authoring"
              : "sc-course-annotated-figure__canvas"
          }
          data-media-fit-ready={activeFitSize ? "true" : "false"}
          onClick={onStageClick}
          style={canvasStyle}
          tabIndex={-1}
        >
          <img
            key={activeImageKey}
            ref={imgRef}
            src={fileUrl}
            alt={data.alt}
            className="sc-course-annotated-figure__img"
            draggable={false}
            onLoad={(event) => {
              if (
                event.currentTarget !== imgRef.current ||
                !event.currentTarget.isConnected ||
                event.currentTarget.getAttribute("src") !== fileUrl
              ) {
                return;
              }
              setFitSize(null);
              setNaturalSize({
                height: event.currentTarget.naturalHeight,
                source: activeImageKey,
                width: event.currentTarget.naturalWidth,
              });
            }}
            onError={(event) => {
              if (
                event.currentTarget !== imgRef.current ||
                !event.currentTarget.isConnected ||
                event.currentTarget.getAttribute("src") !== fileUrl
              ) {
                return;
              }
              setFitSize(null);
              setNaturalSize(null);
              setFailedImageKey(activeImageKey);
              onImageError?.(fileUrl);
            }}
          />

          {annotations.map((annotation) => (
            <AnnotatedFigurePinMarker
              key={annotation.id}
              annotation={annotation}
              isDragging={draggingPinId === annotation.id}
              markPresentationTarget={matchesPresentationTargetMarkerFilter(
                markAnnotationTargets,
                annotation.id,
              )}
              {...(onPinElementChange ? { onElementChange: onPinElementChange } : {})}
              {...(pinActivationLabel ? { activationLabel: pinActivationLabel(annotation) } : {})}
              {...(renderPinActivator ? { renderActivator: renderPinActivator } : {})}
              {...(onActivatePin ? { onActivate: () => onActivatePin(annotation.id) } : {})}
              {...(onPinPointerCancel
                ? {
                    onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) =>
                      onPinPointerCancel(annotation.id, event),
                  }
                : {})}
              {...(onPinPointerDown
                ? {
                    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) =>
                      onPinPointerDown(annotation.id, event),
                  }
                : {})}
              {...(onPinKeyDown
                ? {
                    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) =>
                      onPinKeyDown(annotation.id, event),
                  }
                : {})}
              {...(onPinPointerMove
                ? {
                    onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) =>
                      onPinPointerMove(annotation.id, event),
                  }
                : {})}
              {...(onPinPointerUp
                ? {
                    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) =>
                      onPinPointerUp(annotation.id, event),
                  }
                : {})}
            />
          ))}

          {expandAction ? (
            <div
              className="sc-course-annotated-figure__image-actions"
              role="group"
              aria-label="Annotated figure image actions"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {expandAction}
            </div>
          ) : null}
        </div>
      ) : hasSource ? (
        <div className="sc-course-annotated-figure__empty" role="status">
          <ImagePlaceholder size={20} weight="regular" aria-hidden />
          <span>{mediaLoadingMessage("image")}</span>
        </div>
      ) : emptyAction ? (
        emptyAction
      ) : (
        <div className="sc-course-annotated-figure__empty" role="status">
          <ImagePlaceholder size={20} weight="regular" aria-hidden />
          <span>{mediaMissingMessage("image")}</span>
        </div>
      )}
    </div>
  );
}

function AnnotatedFigurePinMarker({
  annotation,
  activationLabel,
  isDragging,
  onActivate,
  onElementChange,
  onPointerCancel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onKeyDown,
  markPresentationTarget,
  renderActivator,
}: {
  annotation: Pick<AnnotatedFigureAnnotationProjection, "id" | "number" | "x" | "y">;
  activationLabel?: string;
  isDragging: boolean;
  markPresentationTarget: boolean;
  onActivate?: () => void;
  onElementChange?: (pinId: string, element: HTMLElement | null) => void;
  onPointerCancel?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  renderActivator?: (
    annotation: Pick<AnnotatedFigureAnnotationProjection, "id" | "number" | "x" | "y">,
    activator: ReactElement,
  ) => ReactNode;
}) {
  const setPinRef = useCallback(
    (element: HTMLDivElement | null) => {
      onElementChange?.(annotation.id, element);
    },
    [annotation.id, onElementChange],
  );
  const activator = onActivate ? (
    <button
      type="button"
      className={
        onPointerDown
          ? "sc-course-annotated-figure__pin-activate sc-course-annotated-figure__pin-activate--authoring"
          : "sc-course-annotated-figure__pin-activate"
      }
      aria-label={activationLabel ?? `Select annotation ${annotation.number}`}
      {...(onKeyDown
        ? { "aria-keyshortcuts": "ArrowUp ArrowDown ArrowLeft ArrowRight", onKeyDown }
        : {})}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onActivate();
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
    >
      <span className="sc-course-annotated-figure__pin-number">{annotation.number}</span>
    </button>
  ) : null;

  return (
    <div
      ref={setPinRef}
      data-pin={annotation.id}
      data-dragging={isDragging ? "true" : "false"}
      {...(markPresentationTarget ? presentationVisualTargetAttributes(annotation.id) : {})}
      style={{ left: `${annotation.x}%`, top: `${annotation.y}%` }}
      className="sc-course-annotated-figure__pin"
    >
      <span className="sc-course-annotated-figure__pin-body">
        {activator ? (
          renderActivator ? (
            renderActivator(annotation, activator)
          ) : (
            activator
          )
        ) : (
          <span className="sc-course-annotated-figure__pin-number">{annotation.number}</span>
        )}
      </span>
    </div>
  );
}
