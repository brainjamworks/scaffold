import { useCallback, useEffect, useState } from "react";

import type { PortableSceneMediaSourceV1 } from "@scaffold/contracts";

import { mediaUnavailableMessage } from "@/editor/media/accessibility/media-accessibility";
import { isSafeExternalMediaUrl } from "@/host/media-policy";
import type { MediaPort } from "@/host/ports/media";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";

export type SceneMediaPort = Pick<MediaPort, "resolve">;

export type SceneResolvedMediaFailureReason =
  | "missing-media-port"
  | "resolve-failed"
  | "unsafe-url"
  | "load-failed";

export type SceneResolvedMediaState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly url: string }
  | {
      readonly status: "fallback";
      readonly reason: SceneResolvedMediaFailureReason;
      readonly detail: string;
    };

export interface UseSceneResolvedMediaResult {
  readonly state: SceneResolvedMediaState;
  readonly reportLoadError: () => void;
}

export function isSafeResolvedManagedMediaUrl(url: string, mediaType: "image" | "audio"): boolean {
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;
  if (isSafeExternalMediaUrl(trimmed)) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("blob:")) return true;
  if (
    mediaType === "image" &&
    /^data:image\/(?:avif|gif|jpeg|png|svg\+xml|webp)[;,]/i.test(trimmed)
  ) {
    return true;
  }
  if (mediaType === "audio" && /^data:audio\/[a-z0-9.+-]+[;,]/i.test(trimmed)) {
    return true;
  }
  return false;
}

function sourceCacheKey(source: PortableSceneMediaSourceV1): string {
  return source.mode === "managed" ? `managed:${source.mediaId}` : `external:${source.src}`;
}

export function useSceneResolvedMedia(
  source: PortableSceneMediaSourceV1,
  mediaType: "image" | "audio",
  explicitMediaPort?: SceneMediaPort | null,
): UseSceneResolvedMediaResult {
  const contextMediaPort = useMediaPort();
  const mediaPort = explicitMediaPort !== undefined ? explicitMediaPort : contextMediaPort;
  const key = sourceCacheKey(source);
  const managedMediaId = source.mode === "managed" ? source.mediaId : null;

  const [managedResolution, setManagedResolution] = useState<{
    readonly key: string;
    readonly mediaPort: SceneMediaPort;
    readonly mediaType: "image" | "audio";
    readonly state: SceneResolvedMediaState;
  } | null>(null);
  const [loadFailure, setLoadFailure] = useState<{
    readonly key: string;
    readonly mediaPort: SceneMediaPort | null;
    readonly mediaType: "image" | "audio";
  } | null>(null);

  if (
    loadFailure &&
    (loadFailure.key !== key ||
      loadFailure.mediaPort !== mediaPort ||
      loadFailure.mediaType !== mediaType)
  ) {
    setLoadFailure(null);
  }
  if (
    managedResolution &&
    (managedResolution.key !== key ||
      managedResolution.mediaPort !== mediaPort ||
      managedResolution.mediaType !== mediaType)
  ) {
    setManagedResolution(null);
  }

  useEffect(() => {
    if (managedMediaId === null) {
      return undefined;
    }
    if (!mediaPort) {
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        const resolvedUrl = await mediaPort.resolve(managedMediaId);
        if (cancelled) return;
        if (!isSafeResolvedManagedMediaUrl(resolvedUrl, mediaType)) {
          setManagedResolution({
            key,
            mediaPort,
            mediaType,
            state: Object.freeze({
              status: "fallback",
              reason: "unsafe-url",
              detail: mediaUnavailableMessage(mediaType),
            }),
          });
          return;
        }
        setManagedResolution({
          key,
          mediaPort,
          mediaType,
          state: Object.freeze({ status: "ready", url: resolvedUrl.trim() }),
        });
      } catch (error) {
        if (cancelled) return;
        setManagedResolution({
          key,
          mediaPort,
          mediaType,
          state: Object.freeze({
            status: "fallback",
            reason: "resolve-failed",
            detail:
              error instanceof Error && error.message.trim().length > 0
                ? error.message
                : mediaUnavailableMessage(mediaType),
          }),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [key, managedMediaId, mediaPort, mediaType]);

  const reportLoadError = useCallback(() => {
    setLoadFailure({ key, mediaPort, mediaType });
  }, [key, mediaPort, mediaType]);

  if (
    loadFailure !== null &&
    loadFailure.key === key &&
    loadFailure.mediaPort === mediaPort &&
    loadFailure.mediaType === mediaType
  ) {
    return {
      state: Object.freeze({
        status: "fallback",
        reason: "load-failed",
        detail: mediaUnavailableMessage(mediaType),
      }),
      reportLoadError,
    };
  }

  if (source.mode === "external") {
    if (!isSafeExternalMediaUrl(source.src)) {
      return {
        state: Object.freeze({
          status: "fallback",
          reason: "unsafe-url",
          detail: mediaUnavailableMessage(mediaType),
        }),
        reportLoadError,
      };
    }
    return {
      state: Object.freeze({ status: "ready", url: source.src }),
      reportLoadError,
    };
  }

  if (!mediaPort) {
    return {
      state: Object.freeze({
        status: "fallback",
        reason: "missing-media-port",
        detail: mediaUnavailableMessage(mediaType),
      }),
      reportLoadError,
    };
  }

  if (
    managedResolution !== null &&
    managedResolution.key === key &&
    managedResolution.mediaPort === mediaPort &&
    managedResolution.mediaType === mediaType
  ) {
    return {
      state: managedResolution.state,
      reportLoadError,
    };
  }

  return {
    state: Object.freeze({ status: "loading" }),
    reportLoadError,
  };
}
