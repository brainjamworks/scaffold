import { ImageIcon as ImagePlaceholder } from "@phosphor-icons/react";
import { useState, type ComponentProps, type ReactNode } from "react";

import { useNativeMediaRecovery } from "@/editor/media/presentation/use-native-media-recovery";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";

import { cn } from "@/lib/cn";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { renderRuntimeRichTextNode } from "@/editor/rich-text/runtime/render-rich-text";
import { presentationVisualTargetAttributes } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import {
  matchesPresentationTargetMarkerFilter,
  type PresentationTargetMarkerFilter,
} from "@/runtime/presentation/visual/runtime-visual-target-eligibility";
import {
  isScaffoldRichTextDocumentEmpty,
  type ScaffoldRichTextDocument,
} from "@/schemas/rich-text";
import type { GalleryResolvedItem } from "./GalleryModel";
import { useGalleryGridLayout } from "./use-gallery-grid-layout";

export function GalleryEmptyState({ hint, action }: { hint: string; action?: ReactNode }) {
  return (
    <div className="sc-course-gallery__empty">
      <span className="sc-course-gallery__empty-chip" aria-hidden>
        <ImagePlaceholder size={20} weight="regular" />
      </span>
      <div className="sc-course-gallery__empty-text">
        <p className="sc-course-gallery__empty-title">Image gallery</p>
        <p className="sc-course-gallery__empty-hint">{hint}</p>
      </div>
      {action ?? null}
    </div>
  );
}

export function GallerySharedCaption({ caption }: { caption: ScaffoldRichTextDocument }) {
  if (isScaffoldRichTextDocumentEmpty(caption)) return null;

  return (
    <div className="sc-course-gallery__shared-caption">
      {renderRuntimeRichTextNode(caption, "gallery-shared-caption", {
        markPresentationTargets: false,
      })}
    </div>
  );
}

export function GalleryCarousel({
  items,
  activeIndex,
  activeItem,
  markItemTargets = true,
  onSelect,
  onOpenLightbox,
  onActiveItemLoad,
  onBeforeSelect,
  onBeforeOpenLightbox,
  renderThumbAction,
  renderAddThumb,
}: {
  items: readonly GalleryResolvedItem[];
  activeIndex: number;
  activeItem: GalleryResolvedItem | null;
  markItemTargets?: PresentationTargetMarkerFilter;
  onSelect: (id: string) => void;
  onOpenLightbox: (trigger: HTMLButtonElement) => void;
  onActiveItemLoad?: (id: string) => void;
  onBeforeSelect?: () => void;
  onBeforeOpenLightbox?: () => void;
  renderThumbAction?: (item: GalleryResolvedItem, index: number) => ReactNode;
  renderAddThumb?: ReactNode;
}) {
  const showThumbs = items.length > 1 || Boolean(renderAddThumb);

  return (
    <div className="sc-course-gallery__carousel">
      <div
        key={activeItem?.key ?? "empty"}
        className="sc-course-gallery__stage"
        {...(matchesPresentationTargetMarkerFilter(markItemTargets, activeItem?.key)
          ? presentationVisualTargetAttributes(activeItem?.key)
          : {})}
      >
        <GalleryImage
          item={activeItem}
          placeholderClass="sc-course-gallery__stage-placeholder"
          iconSize={28}
        >
          {(image, revision) => (
            <button
              type="button"
              onClick={(event) => {
                onBeforeOpenLightbox?.();
                onOpenLightbox(event.currentTarget);
              }}
              className="sc-course-gallery__stage-button"
              aria-label={`Open ${activeItem?.alt.trim() || "image"} fullscreen`}
            >
              <img
                key={revision}
                {...image}
                className="sc-course-gallery__stage-image"
                onLoad={activeItem ? () => onActiveItemLoad?.(activeItem.key) : undefined}
              />
            </button>
          )}
        </GalleryImage>
      </div>

      {showThumbs ? (
        <div className="sc-course-gallery__thumbs" role="group" aria-label="Gallery images">
          {items.map((item, index) => (
            <div
              key={item.key}
              className="sc-course-gallery__thumb-item"
              {...(item.key === activeItem?.key ||
              !matchesPresentationTargetMarkerFilter(markItemTargets, item.key)
                ? {}
                : presentationVisualTargetAttributes(item.key))}
            >
              <GalleryThumbnail
                item={item}
                index={index}
                active={index === activeIndex}
                onSelect={() => {
                  onBeforeSelect?.();
                  onSelect(item.key);
                }}
              />
              {renderThumbAction?.(item, index) ?? null}
            </div>
          ))}
          {renderAddThumb ?? null}
        </div>
      ) : null}
    </div>
  );
}

export function GalleryGrid({
  items,
  markItemTargets = true,
  onTileClick,
  onBeforeTileClick,
  renderTileAction,
  renderAddTile,
}: {
  items: readonly GalleryResolvedItem[];
  markItemTargets?: PresentationTargetMarkerFilter;
  onTileClick: (id: string, trigger: HTMLButtonElement) => void;
  onBeforeTileClick?: () => void;
  renderTileAction?: (item: GalleryResolvedItem, index: number) => ReactNode;
  renderAddTile?: ReactNode;
}) {
  const gridRef = useGalleryGridLayout(items.length);

  return (
    <div className="sc-course-gallery__grid-composition">
      <div ref={gridRef} className="sc-course-gallery__grid" role="list">
        {items.map((item, index) => {
          const reference = lowerAlphaReference(index);
          return (
            <figure
              key={item.key}
              className="sc-course-gallery__tile"
              role="listitem"
              {...(matchesPresentationTargetMarkerFilter(markItemTargets, item.key)
                ? presentationVisualTargetAttributes(item.key)
                : {})}
            >
              <GalleryImage
                item={item}
                placeholderClass="sc-course-gallery__tile-state"
                iconSize={20}
                index={index}
              >
                {(image, revision) => (
                  <button
                    type="button"
                    onClick={(event) => {
                      onBeforeTileClick?.();
                      onTileClick(item.key, event.currentTarget);
                    }}
                    className="sc-course-gallery__tile-button"
                    aria-label={`Open image (${reference}) fullscreen${item.alt.trim() ? `: ${item.alt}` : ""}`}
                  >
                    <img key={revision} {...image} className="sc-course-gallery__tile-image" />
                    <span className="sc-course-gallery__reference" aria-hidden>
                      ({reference})
                    </span>
                  </button>
                )}
              </GalleryImage>
              {renderTileAction?.(item, index) ?? null}
            </figure>
          );
        })}
      </div>
      {renderAddTile ? <div className="sc-app-gallery__grid-add">{renderAddTile}</div> : null}
    </div>
  );
}

function lowerAlphaReference(index: number): string {
  let value = "";
  let remaining = index;
  do {
    value = String.fromCharCode(97 + (remaining % 26)) + value;
    remaining = Math.floor(remaining / 26) - 1;
  } while (remaining >= 0);
  return value;
}

function GalleryThumbnail({
  item,
  index,
  active,
  onSelect,
}: {
  item: GalleryResolvedItem;
  index: number;
  active: boolean;
  onSelect: () => void;
}) {
  const [preview, setPreview] = useState({ url: item.url, failed: false });
  if (preview.url !== item.url) setPreview({ url: item.url, failed: false });

  const previewFailed = preview.url === item.url && preview.failed;
  const unavailable = Boolean(item.failure) || previewFailed;
  const description = item.alt.trim();

  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      aria-label={`Show image ${index + 1}${description ? `: ${description}` : ""}${unavailable ? " (unavailable)" : ""}`}
      onClick={() => {
        if (previewFailed) setPreview({ url: item.url, failed: false });
        onSelect();
      }}
      className={cn("sc-course-gallery__thumb", active && "sc-course-gallery__thumb--active")}
    >
      {item.url && !unavailable ? (
        <img
          key={item.url}
          src={item.url}
          alt=""
          className="sc-course-gallery__thumb-image"
          draggable={false}
          onError={() => setPreview({ url: item.url, failed: true })}
        />
      ) : (
        <ImagePlaceholder size={14} weight="regular" aria-hidden />
      )}
    </button>
  );
}

export function GalleryLightboxImage({
  item,
  onLoad,
}: {
  item: GalleryResolvedItem;
  onLoad?: () => void;
}) {
  return (
    <GalleryImage
      item={item}
      placeholderClass="sc-lightbox-media"
      regionClass="sc-course-gallery__lightbox-image-region"
      iconSize={28}
    >
      {(image, revision) => (
        <img key={revision} {...image} className="sc-lightbox-media" onLoad={onLoad} />
      )}
    </GalleryImage>
  );
}

function GalleryImage({
  item,
  placeholderClass,
  regionClass,
  iconSize,
  index,
  children,
}: {
  item: GalleryResolvedItem | null;
  placeholderClass: string;
  regionClass?: string;
  iconSize: number;
  index?: number;
  children: (
    image: Pick<ComponentProps<"img">, "src" | "alt" | "draggable" | "onError">,
    revision: number,
  ) => ReactNode;
}) {
  const recovery = useNativeMediaRecovery<Event>(item?.url ?? null);
  const failed = recovery.failure !== null || Boolean(item?.failure);
  const canRetry = recovery.failure !== null || Boolean(item?.retry && item.failure);
  const message = failed
    ? mediaUnavailableMessage("image")
    : item?.loading
      ? mediaLoadingMessage("image")
      : mediaMissingMessage("image");
  const description = item?.alt.trim();
  const retryLabel = `Retry loading image${index === undefined ? "" : ` ${index + 1}`}${description ? `: ${description}` : ""}`;

  return (
    <div
      className={regionClass ?? "sc-course-gallery__image-region"}
      ref={recovery.stageRef}
      tabIndex={-1}
    >
      {item?.url && !failed ? (
        children(
          {
            src: item.url,
            alt: item.alt,
            draggable: false,
            onError: (event) => recovery.fail(event.nativeEvent, event.currentTarget),
          },
          recovery.revision,
        )
      ) : (
        <div
          className={cn(
            placeholderClass,
            "sc-course-gallery__media-state",
            failed && "sc-course-gallery__media-state--error",
          )}
        >
          <ImagePlaceholder size={iconSize} weight="regular" aria-hidden />
          <span role={failed ? "alert" : "status"} className="sc-course-gallery__media-state-label">
            {message}
          </span>
          {description && <span>{description}</span>}
          {canRetry && (
            <CourseButton
              ref={recovery.retryRef}
              type="button"
              emphasis="outlined"
              size="compact"
              aria-label={retryLabel}
              onClick={() => recovery.retry(item?.retry)}
            >
              Retry loading image
            </CourseButton>
          )}
        </div>
      )}
    </div>
  );
}
