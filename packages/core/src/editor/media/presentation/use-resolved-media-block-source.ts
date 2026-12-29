import { useEffect, useState } from "react";

import type { MediaPort } from "@/host/ports/media";

interface MediaLookup {
  mediaId: string | null;
  mediaPort: Pick<MediaPort, "resolve"> | null;
}

export type MediaResolutionFailure =
  | { readonly reason: "missing-media-port"; readonly mediaId: string }
  | { readonly reason: "resolve-rejected"; readonly mediaId: string; readonly cause: unknown };

interface MediaResolution {
  resolvedUrl: string | null;
  failure: MediaResolutionFailure | null;
}

const pending: MediaResolution = { resolvedUrl: null, failure: null };

export function useResolvedMediaBlockSource(
  data: { mode: "managed"; mediaId: string } | { mode: "external"; src: string } | null,
  mediaPort: MediaLookup["mediaPort"],
): MediaResolution & { retry: (() => void) | null } {
  const mediaId = data?.mode === "managed" ? data.mediaId : null;
  const [lookupState, setLookupState] = useState(() => ({
    lookup: { mediaId, mediaPort },
    resolution: pending,
  }));
  const { lookup, resolution } = lookupState;

  // Reset before committing the new source, including a return to a previous ID or port.
  if (lookup.mediaId !== mediaId || lookup.mediaPort !== mediaPort) {
    setLookupState({ lookup: { mediaId, mediaPort }, resolution: pending });
  }

  useEffect(() => {
    const { mediaId, mediaPort } = lookup;
    if (mediaId === null || !mediaPort) return;
    let cancelled = false;

    const publish = (next: MediaResolution) => {
      if (cancelled) return;
      setLookupState((current) =>
        current.lookup === lookup ? { lookup, resolution: next } : current,
      );
    };

    // The legacy port declares only a URL promise. Keep rejections opaque and
    // let a synchronous defect in the port escape with its original value.
    void mediaPort.resolve(mediaId).then(
      (resolvedUrl) => publish({ resolvedUrl, failure: null }),
      (cause: unknown) =>
        publish({ resolvedUrl: null, failure: { reason: "resolve-rejected", mediaId, cause } }),
    );

    return () => {
      cancelled = true;
    };
  }, [lookup]);

  if (data?.mode === "external") {
    return { resolvedUrl: data.src, failure: null, retry: null };
  }
  if (mediaId !== null && !mediaPort) {
    return {
      resolvedUrl: null,
      failure: { reason: "missing-media-port", mediaId },
      retry: null,
    };
  }

  const canRetry =
    resolution.resolvedUrl !== null || resolution.failure?.reason === "resolve-rejected";
  const retry = () => {
    setLookupState((current) =>
      current.lookup === lookup && canRetry
        ? { lookup: { ...lookup }, resolution: pending }
        : current,
    );
  };

  return { ...resolution, retry: canRetry ? retry : null };
}
