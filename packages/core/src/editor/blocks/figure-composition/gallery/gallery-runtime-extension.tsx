import { Extension } from "@tiptap/core";
import { NodeViewContent, type NodeViewProps } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Lightbox } from "@/ui/components/Lightbox/Lightbox";
import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import {
  resolveOwningRuntimeSurfaceId,
  useRuntimePresentedSurfaceId,
} from "@/runtime/renderer/runtime-surface-presentation";
import {
  useLearningEventReporter,
  type LearningEventReporter,
} from "@/runtime/learning-events/LearningEventRuntimeProvider";
import { useStatefulBlockSemanticActivationBinding } from "@/document/semantic-target-interaction/use-stateful-block-semantic-activation-binding";
import { resolveRuntimeExposedChildVisualTargetIds } from "@/runtime/presentation/visual/runtime-visual-target-eligibility";
import { useRuntimeExposedChildVisualTargetIds } from "@/runtime/presentation/visual/use-runtime-visual-target-eligibility";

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
import { galleryDefinition } from "./gallery-definition";
import { createGalleryNode } from "./node";
import { GalleryItemNode } from "./slots";
import { GALLERY_ITEM_NODE, GALLERY_NODE } from "./content";
import { useGalleryControlBinding } from "./gallery-control-binding";
import { createGalleryRuntimeController, useGalleryActiveId } from "./gallery-runtime-controller";

import "./Gallery.css";

function GalleryRuntimeView(props: NodeViewProps) {
  const data = parseGalleryData(props.node.attrs["data"]);
  const rawItems = useMemo(() => readGalleryItems(props.node), [props.node]);
  const rawItemIds = useMemo(() => rawItems.map((item) => item.id), [rawItems]);
  const eligibleItemTargetIds = useRuntimeExposedChildVisualTargetIds(props.editor, (editor) =>
    resolveRuntimeExposedChildVisualTargetIds({
      childIds: rawItemIds,
      childNodeType: GALLERY_ITEM_NODE,
      editor,
      getOwnerPos: props.getPos,
      ownerDefinition: galleryDefinition,
      ownerNode: props.node,
      ownerNodeType: GALLERY_NODE,
    }),
  );
  const mediaPort = useMediaPort();
  const learningEventReporter = useLearningEventReporter();
  const presentedSurfaceId = useRuntimePresentedSurfaceId();
  const owningSurfaceId = resolveOwningRuntimeSurfaceId(props.editor.state.doc, props.getPos);
  const isPresented =
    presentedSurfaceId === undefined ||
    (presentedSurfaceId !== null && owningSurfaceId === presentedSurfaceId);
  const resolved = useResolvedGalleryItems(rawItems, mediaPort);
  const galleryId = props.node.attrs["id"];
  const recordedItemsRef = useRef<{
    reporter: LearningEventReporter;
    galleryId: string;
    itemIds: Set<string>;
  } | null>(null);
  const semanticActivationItemRef = useRef<string | null>(null);
  const recordDisplayedItem = useCallback(
    (itemId: string) => {
      if (semanticActivationItemRef.current === itemId) {
        semanticActivationItemRef.current = null;
        return;
      }
      if (!isPresented || typeof galleryId !== "string" || !galleryId.trim()) {
        return;
      }
      const position = resolved.findIndex((item) => item.key === itemId) + 1;
      if (position <= 0) return;

      let recorded = recordedItemsRef.current;
      if (
        !recorded ||
        recorded.reporter !== learningEventReporter ||
        recorded.galleryId !== galleryId
      ) {
        recorded = { reporter: learningEventReporter, galleryId, itemIds: new Set() };
        recordedItemsRef.current = recorded;
      }
      if (recorded.itemIds.has(itemId)) return;

      try {
        learningEventReporter.report({
          type: "visual-item.experienced",
          compositionId: galleryId,
          itemId,
          itemKind: "gallery-image",
          position,
          count: resolved.length,
        });
        recorded.itemIds.add(itemId);
      } catch {
        // Gallery recording is observational and cannot prevent image presentation.
      }
    },
    [galleryId, isPresented, learningEventReporter, resolved],
  );

  const [controller] = useState(() => createGalleryRuntimeController(rawItems[0]?.id ?? null));
  const activeId = useGalleryActiveId(controller);
  useEffect(() => {
    if (!rawItems.length) {
      semanticActivationItemRef.current = null;
      controller.setActiveId(null, "reconciliation");
      return;
    }
    if (!rawItems.some((item) => item.id === activeId)) {
      semanticActivationItemRef.current = null;
      controller.setActiveId(rawItems[0]?.id ?? null, "reconciliation");
    }
  }, [rawItems, activeId, controller]);

  useGalleryControlBinding({
    controller,
    editor: props.editor,
    enabled: data.layout === "carousel",
    getPos: props.getPos,
    node: props.node,
    ownerId: galleryId,
  });

  useStatefulBlockSemanticActivationBinding({
    childNodeType: GALLERY_ITEM_NODE,
    editor: props.editor,
    getPos: props.getPos,
    isVisible: (childId) => data.layout === "grid" || activeId === childId,
    node: props.node,
    ownerId: galleryId,
    ownerNodeType: GALLERY_NODE,
    revealChild: (childId) => {
      semanticActivationItemRef.current = childId;
      controller.setActiveId(childId, "semantic-activation");
    },
  });

  const activeIndex = Math.max(
    0,
    resolved.findIndex((item) => item.key === activeId),
  );
  const activeItem = resolved[activeIndex] ?? null;

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const lightboxOpenerRef = useRef<{
    trigger: HTMLButtonElement;
    region: HTMLElement | null;
  } | null>(null);
  const lightboxReturnFocusRef = {
    get current() {
      const opener = lightboxOpenerRef.current;
      return opener?.trigger.isConnected ? opener.trigger : (opener?.region ?? null);
    },
  };

  const openLightbox = (trigger: HTMLButtonElement) => {
    lightboxOpenerRef.current = { trigger, region: trigger.parentElement };
    semanticActivationItemRef.current = null;
    setLightboxOpen(true);
  };
  const renderLightboxImage = useCallback(
    (item: GalleryResolvedItem) => (
      <GalleryLightboxImage
        key={item.key}
        item={item}
        onLoad={() => recordDisplayedItem(item.key)}
      />
    ),
    [recordDisplayedItem],
  );
  const lightboxItems = useGalleryLightboxItems(resolved, renderLightboxImage);
  const lightboxInitialIndex = Math.max(
    0,
    lightboxItems.findIndex((item) => item.key === activeId),
  );

  return (
    <>
      <div className="sc-course-gallery__shell">
        <div className="sc-course-gallery__composition">
          {resolved.length === 0 ? (
            <GalleryEmptyState hint="No images added." />
          ) : data.layout === "grid" ? (
            <GalleryGrid
              items={resolved}
              markItemTargets={eligibleItemTargetIds}
              onTileClick={(id, trigger) => {
                controller.setActiveId(id, "lightbox");
                openLightbox(trigger);
              }}
            />
          ) : (
            <GalleryCarousel
              items={resolved}
              activeIndex={activeIndex}
              activeItem={activeItem}
              markItemTargets={eligibleItemTargetIds}
              onActiveItemLoad={recordDisplayedItem}
              onSelect={(id) => {
                semanticActivationItemRef.current = null;
                controller.setActiveId(id, "learner");
              }}
              onOpenLightbox={openLightbox}
            />
          )}
        </div>
        <GallerySharedCaption caption={data.caption} />
      </div>

      <div className="sc-course-gallery__items-host" aria-hidden>
        <NodeViewContent />
      </div>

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

const GalleryRuntimeRootNode = createGalleryNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-course-gallery",
      definition: galleryDefinition,
      view: { component: GalleryRuntimeView },
    }),
});

export const GalleryRuntimeExtension = Extension.create({
  name: "gallery_runtime_bundle",

  addExtensions() {
    return [GalleryItemNode, GalleryRuntimeRootNode];
  },
});
