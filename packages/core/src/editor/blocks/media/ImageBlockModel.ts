import { ImageBlockAttrsSchema, type ImageBlockAttrs } from "@scaffold/contracts";

import { useResolvedMediaBlockSource } from "@/editor/media/presentation/use-resolved-media-block-source";

export interface ImageMediaPort {
  resolve: (mediaId: string) => Promise<string>;
}

export function parseImageBlockData(raw: unknown): ImageBlockAttrs | null {
  const parsed = ImageBlockAttrsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function useResolvedImageBlockSource(
  data: ImageBlockAttrs | null,
  mediaPort: ImageMediaPort | null,
) {
  return useResolvedMediaBlockSource(data, mediaPort);
}

export function imageSourceKey(image: ImageBlockAttrs): string {
  return image.mode === "managed" ? `managed:${image.mediaId}` : `external:${image.src}`;
}

export function needsImageAltReview(image: ImageBlockAttrs): boolean {
  return image.alt === undefined || (image.alt !== "" && image.alt.trim() === "");
}
