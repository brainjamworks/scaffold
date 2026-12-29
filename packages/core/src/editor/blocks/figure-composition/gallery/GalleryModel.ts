import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  GalleryDataSchema,
  GalleryItemDataSchema,
  type GalleryData,
  type GalleryItemData,
} from "@scaffold/contracts";

import type { MediaResolutionFailure } from "@/editor/media/presentation/use-resolved-media-block-source";
import type { LightboxItem } from "@/ui/components/Lightbox/Lightbox";
import { renderRuntimeRichTextNode } from "@/editor/rich-text/runtime/render-rich-text";
import {
  EmptyScaffoldRichTextDocument,
  isScaffoldRichTextDocumentEmpty,
  toTiptapRichTextDocument,
  type ScaffoldRichTextDocument,
} from "@/schemas/rich-text";

import { GALLERY_ITEM_NODE, emptyGalleryData } from "./content";

type CoreGalleryData = Omit<GalleryData, "caption"> & {
  caption: ScaffoldRichTextDocument;
};

type CoreGalleryItemData = Omit<GalleryItemData, "caption"> & {
  caption: ScaffoldRichTextDocument;
};

export interface GalleryRawItem {
  id: string;
  data: CoreGalleryItemData | null;
}

export interface GalleryResolvedItem {
  key: string;
  alt: string;
  caption: ScaffoldRichTextDocument;
  url: string | null;
  loading: boolean;
  failure: MediaResolutionFailure | null;
  retry?: () => void;
  retainInLightbox?: boolean;
}

export interface GalleryMediaPort {
  resolve: (mediaId: string) => Promise<string>;
}

export function parseGalleryData(raw: unknown): CoreGalleryData {
  const parsed = GalleryDataSchema.safeParse(raw);
  return toCoreGalleryData(parsed.success ? parsed.data : emptyGalleryData());
}

export function readGalleryItems(node: ProseMirrorNode): GalleryRawItem[] {
  const out: GalleryRawItem[] = [];
  node.forEach((child) => {
    if (child.type.name !== GALLERY_ITEM_NODE) return;
    const id = child.attrs["id"];
    const raw = child.attrs["data"];
    const parsed = raw ? GalleryItemDataSchema.safeParse(raw) : null;
    out.push({
      id: typeof id === "string" ? id : "",
      data: parsed?.success ? toCoreGalleryItemData(parsed.data) : null,
    });
  });
  return out;
}

function toCoreGalleryData(data: GalleryData): CoreGalleryData {
  return {
    ...data,
    caption: toTiptapRichTextDocument(data.caption) ?? EmptyScaffoldRichTextDocument,
  };
}

function toCoreGalleryItemData(data: GalleryItemData): CoreGalleryItemData {
  return {
    ...data,
    caption: toTiptapRichTextDocument(data.caption) ?? EmptyScaffoldRichTextDocument,
  };
}

interface GalleryLookup {
  mediaId: string;
  port: GalleryMediaPort | null;
  retainInLightbox: boolean;
}

type GalleryResolution =
  | { status: "pending" }
  | { status: "resolved"; url: string }
  | { status: "failed"; failure: MediaResolutionFailure };

interface GalleryRequest {
  lookup: GalleryLookup;
  resolution: GalleryResolution;
}

export function useResolvedGalleryItems(
  rawItems: readonly GalleryRawItem[],
  mediaPort: GalleryMediaPort | null,
): GalleryResolvedItem[] {
  const [requests, setRequests] = useState<ReadonlyMap<string, GalleryRequest>>(() =>
    reconcileGalleryRequests(rawItems, mediaPort, new Map()),
  );
  // Editor snapshots may recreate the item array during a render. Reconcile source identities.
  const nextRequests = reconcileGalleryRequests(rawItems, mediaPort, requests);
  if (nextRequests !== requests) setRequests(nextRequests);

  // Each lookup starts once per mount, even when sibling requests change.
  const started = useRef(new WeakSet<GalleryLookup>());
  useEffect(
    () => () => {
      started.current = new WeakSet();
    },
    [],
  );

  useEffect(() => {
    const attempts = started.current;
    for (const [id, { lookup, resolution }] of requests) {
      const { mediaId, port } = lookup;
      if (resolution.status !== "pending" || !port || attempts.has(lookup)) continue;

      const publish = (next: GalleryResolution) => {
        if (started.current !== attempts) return;
        setRequests((current) => {
          if (current.get(id)?.lookup !== lookup) return current;
          const requests = new Map(current);
          requests.set(id, { lookup, resolution: next });
          return requests;
        });
      };
      const promise = port.resolve(mediaId);
      attempts.add(lookup);
      void promise.then(
        (url) => publish({ status: "resolved", url }),
        (cause: unknown) =>
          publish({
            status: "failed",
            failure: { reason: "resolve-rejected", mediaId, cause },
          }),
      );
    }
  }, [requests]);

  return useMemo(() => {
    return rawItems.map(({ id, data }) => {
      if (!data) {
        return {
          key: id,
          alt: "",
          caption: EmptyScaffoldRichTextDocument,
          url: null,
          loading: false,
          failure: null,
        };
      }
      if (data.image?.mode === "external") {
        return {
          key: id,
          alt: data.image.alt ?? "",
          caption: data.caption,
          url: data.image.src,
          loading: false,
          failure: null,
        };
      }
      if (!data.image) {
        return {
          key: id,
          alt: "",
          caption: data.caption,
          url: null,
          loading: false,
          failure: null,
        };
      }
      const request = requests.get(id);
      const resolution = request?.resolution;
      const canRetry =
        resolution?.status === "resolved" ||
        (resolution?.status === "failed" && resolution.failure.reason === "resolve-rejected");
      return {
        key: id,
        alt: data.image.alt ?? "",
        caption: data.caption,
        url: resolution?.status === "resolved" ? resolution.url : null,
        loading: resolution?.status === "pending",
        failure: resolution?.status === "failed" ? resolution.failure : null,
        retainInLightbox: request?.lookup.retainInLightbox ?? false,
        ...(canRetry && request
          ? {
              retry: () => {
                setRequests((current) => {
                  if (current.get(id) !== request) return current;
                  const requests = new Map(current);
                  requests.set(id, {
                    lookup: {
                      ...request.lookup,
                      retainInLightbox:
                        request.lookup.retainInLightbox || resolution.status === "resolved",
                    },
                    resolution: { status: "pending" },
                  });
                  return requests;
                });
              },
            }
          : {}),
      };
    });
  }, [rawItems, requests]);
}

function reconcileGalleryRequests(
  rawItems: readonly GalleryRawItem[],
  port: GalleryMediaPort | null,
  previous: ReadonlyMap<string, GalleryRequest>,
): ReadonlyMap<string, GalleryRequest> {
  const requests = new Map<string, GalleryRequest>();
  for (const { id, data } of rawItems) {
    const image = data?.image;
    if (image?.mode !== "managed") continue;
    const { mediaId } = image;
    const existing = previous.get(id);
    if (existing?.lookup.mediaId === mediaId && existing.lookup.port === port) {
      requests.set(id, existing);
      continue;
    }
    requests.set(id, {
      lookup: { mediaId, port, retainInLightbox: false },
      resolution: port
        ? { status: "pending" }
        : { status: "failed", failure: { reason: "missing-media-port", mediaId } },
    });
  }
  if (requests.size !== previous.size) return requests;
  for (const [id, request] of requests) {
    if (previous.get(id) !== request) return requests;
  }
  return previous;
}

export function useGalleryLightboxItems(
  items: readonly GalleryResolvedItem[],
  renderImage: (item: GalleryResolvedItem) => ReactNode,
): LightboxItem[] {
  return useMemo<LightboxItem[]>(
    () =>
      items
        .filter((item) => item.url || item.retainInLightbox)
        .map((item) => {
          const base: LightboxItem = {
            key: item.key,
            src: item.url ?? "",
            render: () => renderImage(item),
            alt: item.alt,
          };
          return isScaffoldRichTextDocumentEmpty(item.caption)
            ? base
            : {
                ...base,
                caption: renderRuntimeRichTextNode(
                  item.caption,
                  `gallery-lightbox-caption:${item.key}`,
                  { markPresentationTargets: false },
                ),
              };
        }),
    [items, renderImage],
  );
}
