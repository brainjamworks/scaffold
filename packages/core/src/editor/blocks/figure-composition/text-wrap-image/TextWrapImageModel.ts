import {
  useResolvedMediaBlockSource,
  type MediaResolutionFailure,
} from "@/editor/media/presentation/use-resolved-media-block-source";
import { TextWrapImageDataSchema, type TextWrapImageData } from "@scaffold/contracts";

import { mediaUnavailableMessage } from "@/editor/media/accessibility/media-accessibility";
import { emptyTextWrapImageData } from "./content";

export interface TextWrapImageMediaPort {
  resolve: (mediaId: string) => Promise<string>;
}

export interface TextWrapImageResolvedSource {
  mediaId: string;
  url: string;
}

export interface ResolvedTextWrapImageSource {
  failure: MediaResolutionFailure | null;
  retry: (() => void) | null;
  errorMessage: string | null;
  resolvedUrl: string | null;
}

export function parseTextWrapImageData(raw: unknown): TextWrapImageData {
  const parsed = TextWrapImageDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : emptyTextWrapImageData();
}

export function normalizeTextWrapImageData(next: Partial<TextWrapImageData>): TextWrapImageData {
  return TextWrapImageDataSchema.parse(next);
}

export function resolveTextWrapImageUrl({
  data,
  resolved,
}: {
  data: TextWrapImageData;
  resolved: TextWrapImageResolvedSource | null;
}): string | null {
  if (data.source?.mode === "external") return data.source.src;
  const managedMediaId = data.source?.mode === "managed" ? data.source.mediaId : null;
  return resolved?.mediaId === managedMediaId ? resolved.url : null;
}

export function useResolvedTextWrapImageSource(
  data: TextWrapImageData,
  mediaPort: TextWrapImageMediaPort | null,
): ResolvedTextWrapImageSource {
  const resolution = useResolvedMediaBlockSource(data.source, mediaPort);
  return {
    ...resolution,
    errorMessage: resolution.failure ? mediaUnavailableMessage("image") : null,
  };
}
