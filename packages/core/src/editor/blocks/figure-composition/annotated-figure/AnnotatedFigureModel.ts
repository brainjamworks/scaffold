import { useEffect, useState } from "react";

import type { AnnotatedFigureData } from "@scaffold/contracts";

import { mediaUnavailableMessage } from "@/editor/media/accessibility/media-accessibility";

export interface AnnotatedFigureMediaPort {
  resolve: (mediaId: string) => Promise<string>;
}

export interface AnnotatedFigureResolvedSource {
  mediaId: string;
  url: string;
}

export interface ResolvedAnnotatedFigureSource {
  errorMessage: string | null;
  resolvedUrl: string | null;
}

export function resolveAnnotatedFigureUrl({
  data,
  resolved,
}: {
  data: AnnotatedFigureData;
  resolved: AnnotatedFigureResolvedSource | null;
}): string | null {
  if (data.source?.mode === "external") return data.source.src;
  const managedMediaId = data.source?.mode === "managed" ? data.source.mediaId : null;
  return resolved?.mediaId === managedMediaId ? resolved.url : null;
}

export function useResolvedAnnotatedFigureSource(
  data: AnnotatedFigureData,
  mediaPort: AnnotatedFigureMediaPort | null,
): ResolvedAnnotatedFigureSource {
  const mediaId = data.source?.mode === "managed" ? data.source.mediaId : null;
  const [request, setRequest] = useState({ mediaId, mediaPort });
  if (request.mediaId !== mediaId || request.mediaPort !== mediaPort) {
    setRequest({ mediaId, mediaPort });
  }

  const [result, setResult] = useState<{
    request: typeof request;
    url: string | null;
    errorMessage: string | null;
  } | null>(null);

  useEffect(() => {
    if (!request.mediaId) return;
    const id = request.mediaId;

    let cancelled = false;
    void (async () => {
      try {
        if (!request.mediaPort) {
          throw new Error("No media port configured.");
        }
        const url = await request.mediaPort.resolve(id);
        if (!cancelled) setResult({ request, url, errorMessage: null });
      } catch (error) {
        if (!cancelled) {
          setResult({
            request,
            url: null,
            errorMessage: error instanceof Error ? error.message : mediaUnavailableMessage("image"),
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [request]);

  const currentResult = result?.request === request ? result : null;
  return {
    errorMessage: currentResult?.errorMessage ?? null,
    resolvedUrl: data.source?.mode === "external" ? data.source.src : (currentResult?.url ?? null),
  };
}
