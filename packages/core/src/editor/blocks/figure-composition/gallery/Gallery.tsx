import { NodeViewContent, useEditorState, type NodeViewProps } from "@tiptap/react";
import { PlusIcon as Plus, TrashIcon as Trash } from "@phosphor-icons/react";
import type { Transaction } from "@tiptap/pm/state";
import { useRef, useState } from "react";
import { GalleryItemDataSchema, type GalleryItemData } from "@scaffold/contracts";

import { Lightbox } from "@/ui/components/Lightbox/Lightbox";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import type { CheckedMutationResult } from "@/document/model/commands/checked-transactions";
import { BlockAddGhost } from "@/editor/suggestions/insert/BlockAddGhost";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { nodeViewUiStateKey, useNodeViewOpenState } from "@/editor/prosemirror/node-view-ui-state";
import {
  insertDirectChildSettingsItemChecked,
  removeDirectChildSettingsItemChecked,
} from "@/document/model/commands/content-collections";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import { setNodeSelectionInTransaction } from "@/editor/selection/selection-transactions";
import { useStatefulBlockSemanticActivationBinding } from "@/document/semantic-target-interaction/use-stateful-block-semantic-activation-binding";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import "./Gallery.css";
import {
  FilePickerModal,
  type FilePickerResult,
} from "@/editor/media/authoring/picker/LazyFilePickerModal";
import { GALLERY_ITEM_NODE, GALLERY_NODE, emptyGalleryItemData } from "./content";
import { galleryItemsCollection } from "./gallery-definition";
import {
  parseGalleryData,
  readGalleryItems,
  useGalleryLightboxItems,
  useResolvedGalleryItems,
  type GalleryResolvedItem,
} from "./GalleryModel";
import {
  GalleryCarousel,
  GalleryEmptyState,
  GalleryGrid,
  GalleryLightboxImage,
  GallerySharedCaption,
} from "./GallerySurface";

function renderLightboxImage(item: GalleryResolvedItem) {
  return <GalleryLightboxImage key={item.key} item={item} />;
}

export function GalleryAuthoringView(props: NodeViewProps) {
  const data = parseGalleryData(props.node.attrs["data"]);

  const rawItems = useEditorState({
    editor: props.editor,
    selector: () => readGalleryItems(props.node),
  });

  const mediaPort = useMediaPort();
  const resolved = useResolvedGalleryItems(rawItems, mediaPort);

  const [activeId, setActiveId] = useState<string | null>(rawItems[0]?.id ?? null);
  if (activeId !== null ? !rawItems.some((item) => item.id === activeId) : rawItems.length > 0) {
    setActiveId(rawItems[0]?.id ?? null);
  }

  useStatefulBlockSemanticActivationBinding({
    childNodeType: GALLERY_ITEM_NODE,
    editor: props.editor,
    getPos: props.getPos,
    isVisible: (childId) => data.layout === "grid" || activeId === childId,
    node: props.node,
    ownerId: props.node.attrs["id"],
    ownerNodeType: GALLERY_NODE,
    revealChild: setActiveId,
  });

  const activeIndex = Math.max(
    0,
    resolved.findIndex((item) => item.key === activeId),
  );
  const activeItem = resolved[activeIndex] ?? null;

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const lightboxOpener = useRef<{ trigger: HTMLElement; region: HTMLElement | null } | null>(null);
  const lightboxReturnFocusRef = {
    get current() {
      const opener = lightboxOpener.current;
      return opener?.trigger.isConnected ? opener.trigger : (opener?.region ?? null);
    },
  };
  const lightboxItems = useGalleryLightboxItems(resolved, renderLightboxImage);
  const lightboxInitialIndex = Math.max(
    0,
    lightboxItems.findIndex((item) => item.key === activeId),
  );

  const pickerKey = nodeViewUiStateKey({
    owner: "gallery",
    surface: "file-picker",
    id: props.node.attrs["id"],
  });
  const [pickerOpen, setPickerOpen] = useNodeViewOpenState(pickerKey);

  const insertItem = (item: GalleryItemData) => {
    dispatchCollectionMutation(
      props,
      insertDirectChildSettingsItemChecked({
        tr: props.editor.state.tr,
        ...galleryCollectionTarget(props),
        childId: createEmbeddedNodeId(),
        value: item,
      }),
    );
  };

  const removeItem = (id: string) => {
    dispatchCollectionMutation(
      props,
      removeDirectChildSettingsItemChecked({
        tr: props.editor.state.tr,
        ...galleryCollectionTarget(props),
        childId: id,
      }),
    );
  };

  const handlePickerResolved = (result: FilePickerResult) => {
    setPickerOpen(false);
    const item = pickerResultToItem(result);
    if (!item) return;
    insertItem(item);
  };

  const selectBlock = () => {
    const pos = safeGetPos(props.getPos);
    if (!isValidEditorDocPos(props.editor, pos)) return;
    props.editor.commands.setNodeSelection(pos);
    props.editor.view.focus();
  };

  return (
    <>
      <div className="sc-course-gallery__shell">
        <div className="sc-course-gallery__composition">
          {resolved.length === 0 ? (
            <GalleryEmptyState
              hint="Add images to build a carousel or grid."
              action={
                <BlockAddGhost
                  label="Add image"
                  presentation="pill"
                  onClick={() => {
                    selectBlock();
                    setPickerOpen(true);
                  }}
                  className="sc-app-gallery__empty-add"
                />
              }
            />
          ) : data.layout === "grid" ? (
            <GalleryGrid
              items={resolved}
              markItemTargets={false}
              onTileClick={(id, trigger) => {
                lightboxOpener.current = { trigger, region: trigger.parentElement };
                setActiveId(id);
                setLightboxOpen(true);
              }}
              onBeforeTileClick={selectBlock}
              renderTileAction={(item, index) => (
                <IconButton
                  type="button"
                  size="sm"
                  variant="danger"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeItem(item.key);
                  }}
                  className="sc-app-gallery__tile-delete"
                  aria-label={`Remove image ${index + 1}`}
                >
                  <Trash size={14} aria-hidden />
                </IconButton>
              )}
              renderAddTile={
                <BlockAddGhost
                  label="Add image"
                  presentation="pill"
                  iconOnly
                  onClick={(event) => {
                    event.stopPropagation();
                    selectBlock();
                    setPickerOpen(true);
                  }}
                  className="sc-app-gallery__grid-add-action"
                />
              }
            />
          ) : (
            <GalleryCarousel
              items={resolved}
              activeIndex={activeIndex}
              activeItem={activeItem}
              markItemTargets={false}
              onSelect={setActiveId}
              onOpenLightbox={(trigger) => {
                lightboxOpener.current = { trigger, region: trigger.parentElement };
                setLightboxOpen(true);
              }}
              onBeforeSelect={selectBlock}
              onBeforeOpenLightbox={selectBlock}
              renderThumbAction={(item, index) => (
                <IconButton
                  type="button"
                  size="sm"
                  variant="danger"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeItem(item.key);
                  }}
                  className="sc-app-gallery__thumb-delete"
                  aria-label={`Remove image ${index + 1}`}
                >
                  <Trash size={14} aria-hidden />
                </IconButton>
              )}
              renderAddThumb={
                <BlockAddGhost
                  label="Add image"
                  presentation="item"
                  onClick={(event) => {
                    event.stopPropagation();
                    selectBlock();
                    setPickerOpen(true);
                  }}
                  className="sc-app-gallery__thumb-add"
                >
                  <span aria-hidden className="sc-app-gallery__thumb-add-preview">
                    <Plus size={16} weight="bold" />
                  </span>
                </BlockAddGhost>
              }
            />
          )}
        </div>
        <GallerySharedCaption caption={data.caption} />
      </div>

      <div className="sc-course-gallery__items-host" aria-hidden>
        <NodeViewContent />
      </div>

      <FilePickerModal
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onResolved={handlePickerResolved}
        kind="media"
        allowedMediaTypes={["image"]}
        defaultMediaType="image"
        title="Add image"
      />

      <Lightbox
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        items={lightboxItems}
        initialIndex={lightboxInitialIndex}
        ariaLabel="Gallery viewer"
        returnFocusRef={lightboxReturnFocusRef}
      />
    </>
  );
}

/* ──────────────────────────────────────────────────────────────────
 * Helpers
 * ────────────────────────────────────────────────────────────────── */

function galleryCollectionTarget(props: NodeViewProps) {
  return {
    ownerId: String(props.node.attrs["id"]),
    ownerNodeType: GALLERY_NODE,
    childNodeType: galleryItemsCollection.childNodeType,
    attr: galleryItemsCollection.attr,
    schema: galleryItemsCollection.schema,
  };
}

function dispatchCollectionMutation(
  props: NodeViewProps,
  result: CheckedMutationResult<Transaction>,
) {
  if (!result.ok) return false;
  const pos = safeGetPos(props.getPos);
  if (!isValidEditorDocPos(props.editor, pos)) return false;
  if (!setNodeSelectionInTransaction(result.tr, pos)) return false;
  props.editor.view.dispatch(result.tr);
  return true;
}

function pickerResultToItem(result: FilePickerResult): GalleryItemData | null {
  if (result.source === "upload" && result.upload) {
    return emptyGalleryItemData({
      image: {
        mode: "managed",
        mediaId: result.upload.id,
        alt: result.alt ?? "",
      },
    });
  }
  if (result.source === "url" && result.url) {
    const parsed = GalleryItemDataSchema.safeParse({
      image: {
        mode: "external",
        src: result.url,
        alt: result.alt ?? "",
      },
    });
    return parsed.success ? parsed.data : null;
  }
  if (result.source === "browse" && result.browse) {
    return emptyGalleryItemData({
      image: {
        mode: "managed",
        mediaId: result.browse.id,
        alt: result.alt ?? "",
      },
    });
  }
  return null;
}
