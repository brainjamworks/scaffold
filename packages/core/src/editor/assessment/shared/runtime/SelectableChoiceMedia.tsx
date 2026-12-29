import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { ImageBlockAttrs } from "@scaffold/contracts";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { isSafeExternalMediaUrl } from "@/host/media-policy";
import type { MediaPort } from "@/host/ports/media";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { isSafeResolvedManagedMediaUrl } from "@/runtime/scene/scene-media-resolution";

export type ChoiceMediaFailureReason =
  | "blank-media-id"
  | "missing-media-port"
  | "resolve-failed"
  | "unsafe-url"
  | "load-failed";

export interface ResolvedChoiceMedia {
  readonly errorMessage: string | null;
  readonly failureReason: ChoiceMediaFailureReason | null;
  readonly resolvedUrl: string | null;
  readonly reportLoadError: () => void;
}

export interface SelectableChoiceMediaFallbackContextValue {
  readonly fallbackLabel: string;
  readonly hasVisibleChoiceText: boolean;
}

export const SelectableChoiceMediaFallbackContext =
  createContext<SelectableChoiceMediaFallbackContextValue | null>(null);

type ManagedMediaOutcome =
  | { readonly status: "ready"; readonly url: string }
  | {
      readonly status: "error";
      readonly reason: ChoiceMediaFailureReason;
      readonly message: string;
    };

function choiceMediaSourceKey(media: ImageBlockAttrs | null): string | null {
  if (!media) return null;
  return media.mode === "managed"
    ? `managed:${media.mediaId.trim()}`
    : `external:${media.src.trim()}`;
}

export function useResolvedChoiceMedia(media: ImageBlockAttrs | null): ResolvedChoiceMedia {
  const mediaPort = useMediaPort();
  const key = choiceMediaSourceKey(media);
  const trimmedManagedMediaId = media?.mode === "managed" ? media.mediaId.trim() : null;

  const [managedResolution, setManagedResolution] = useState<{
    readonly key: string;
    readonly mediaPort: MediaPort;
    readonly outcome: ManagedMediaOutcome;
  } | null>(null);
  const [loadFailure, setLoadFailure] = useState<{
    readonly key: string;
    readonly mediaPort: MediaPort | null;
    readonly url: string;
  } | null>(null);

  if (loadFailure && (loadFailure.key !== key || loadFailure.mediaPort !== mediaPort)) {
    setLoadFailure(null);
  }
  if (
    managedResolution &&
    (managedResolution.key !== key || managedResolution.mediaPort !== mediaPort)
  ) {
    setManagedResolution(null);
  }

  useEffect(() => {
    if (
      !key ||
      trimmedManagedMediaId === null ||
      trimmedManagedMediaId.length === 0 ||
      !mediaPort
    ) {
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        const url = await mediaPort.resolve(trimmedManagedMediaId);
        if (cancelled) return;
        if (typeof url !== "string" || !isSafeResolvedManagedMediaUrl(url, "image")) {
          setManagedResolution({
            key,
            mediaPort,
            outcome: {
              status: "error",
              reason: "unsafe-url",
              message: mediaUnavailableMessage("image"),
            },
          });
          return;
        }
        setManagedResolution({
          key,
          mediaPort,
          outcome: { status: "ready", url: url.trim() },
        });
      } catch {
        if (cancelled) return;
        setManagedResolution({
          key,
          mediaPort,
          outcome: {
            status: "error",
            reason: "resolve-failed",
            message: mediaUnavailableMessage("image"),
          },
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [key, mediaPort, trimmedManagedMediaId]);

  const externalTrimmedSrc = media?.mode === "external" ? media.src.trim() : null;
  const externalSafeUrl =
    externalTrimmedSrc !== null && isSafeExternalMediaUrl(externalTrimmedSrc)
      ? externalTrimmedSrc
      : null;

  const matchedManagedOutcome =
    key &&
    media?.mode === "managed" &&
    managedResolution !== null &&
    managedResolution.key === key &&
    managedResolution.mediaPort === mediaPort
      ? managedResolution.outcome
      : null;

  const candidateUrl =
    !media || !key
      ? null
      : media.mode === "external"
        ? externalSafeUrl
        : matchedManagedOutcome?.status === "ready"
          ? matchedManagedOutcome.url
          : null;

  const reportLoadError = useCallback(() => {
    if (!key || !candidateUrl) return;
    setLoadFailure({ key, mediaPort, url: candidateUrl });
  }, [candidateUrl, key, mediaPort]);

  if (!media || !key) {
    return {
      errorMessage: null,
      failureReason: null,
      resolvedUrl: null,
      reportLoadError,
    };
  }

  if (
    candidateUrl &&
    loadFailure !== null &&
    loadFailure.key === key &&
    loadFailure.mediaPort === mediaPort &&
    loadFailure.url === candidateUrl
  ) {
    return {
      errorMessage: mediaUnavailableMessage("image"),
      failureReason: "load-failed",
      resolvedUrl: null,
      reportLoadError,
    };
  }

  if (media.mode === "external") {
    if (!externalSafeUrl) {
      return {
        errorMessage: mediaUnavailableMessage("image"),
        failureReason: "unsafe-url",
        resolvedUrl: null,
        reportLoadError,
      };
    }
    return {
      errorMessage: null,
      failureReason: null,
      resolvedUrl: externalSafeUrl,
      reportLoadError,
    };
  }

  if (trimmedManagedMediaId === null || trimmedManagedMediaId.length === 0) {
    return {
      errorMessage: mediaUnavailableMessage("image"),
      failureReason: "blank-media-id",
      resolvedUrl: null,
      reportLoadError,
    };
  }

  if (!mediaPort) {
    return {
      errorMessage: mediaUnavailableMessage("image"),
      failureReason: "missing-media-port",
      resolvedUrl: null,
      reportLoadError,
    };
  }

  if (matchedManagedOutcome?.status === "error") {
    return {
      errorMessage: matchedManagedOutcome.message,
      failureReason: matchedManagedOutcome.reason,
      resolvedUrl: null,
      reportLoadError,
    };
  }

  if (matchedManagedOutcome?.status === "ready") {
    return {
      errorMessage: null,
      failureReason: null,
      resolvedUrl: matchedManagedOutcome.url,
      reportLoadError,
    };
  }

  return {
    errorMessage: null,
    failureReason: null,
    resolvedUrl: null,
    reportLoadError,
  };
}

export interface SelectableChoiceMediaProps {
  readonly media: ImageBlockAttrs | null;
  readonly emptyAction?: ReactNode;
  readonly overlayActions?: ReactNode;
  readonly variant?: "authoring" | "runtime";
}

/**
 * Learner-safe visual media stage for a selectable choice card or row.
 * Uses phrasing elements in runtime mode so it remains valid inside `<label>`.
 */
export function SelectableChoiceMedia({
  media,
  emptyAction,
  overlayActions,
  variant = "runtime",
}: SelectableChoiceMediaProps) {
  const fallbackContext = useContext(SelectableChoiceMediaFallbackContext);
  const { errorMessage, failureReason, resolvedUrl, reportLoadError } =
    useResolvedChoiceMedia(media);

  if (!media && !emptyAction) return null;

  const trimmedAlt = media?.alt?.trim() ?? "";
  const fallbackLabel = fallbackContext?.fallbackLabel.trim() ?? "";
  const hasVisibleChoiceText = fallbackContext?.hasVisibleChoiceText ?? false;
  const visibleErrorLabel = trimmedAlt || (!hasVisibleChoiceText ? fallbackLabel : "");
  const visibleLoadingLabel =
    variant === "runtime" && !hasVisibleChoiceText ? trimmedAlt || fallbackLabel : "";

  const state = !media ? "missing" : errorMessage ? "error" : resolvedUrl ? "ready" : "loading";
  const content = !media ? (
    (emptyAction ?? (
      <span className="sc-course-assessment-choice__media-status" role="status">
        {mediaMissingMessage("image")}
      </span>
    ))
  ) : errorMessage ? (
    <span className="sc-course-assessment-choice__media-error" role="alert">
      {visibleErrorLabel ? `${visibleErrorLabel} — ${errorMessage}` : errorMessage}
    </span>
  ) : resolvedUrl ? (
    <img
      src={resolvedUrl}
      alt={trimmedAlt}
      className="sc-course-assessment-choice__media-image"
      onError={reportLoadError}
    />
  ) : (
    <span className="sc-course-assessment-choice__media-status" role="status">
      {visibleLoadingLabel
        ? `${visibleLoadingLabel} — ${mediaLoadingMessage("image")}`
        : mediaLoadingMessage("image")}
    </span>
  );

  if (variant === "authoring") {
    return (
      <div
        className="sc-course-assessment-choice__media"
        data-choice-media-state={state}
        {...(failureReason ? { "data-choice-media-error-reason": failureReason } : {})}
        contentEditable={false}
      >
        {content}
        {overlayActions ? (
          <div className="sc-app-assessment-choice__media-actions" data-no-select="">
            {overlayActions}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <span
      className="sc-course-assessment-choice__media"
      data-choice-media-state={state}
      {...(failureReason ? { "data-choice-media-error-reason": failureReason } : {})}
    >
      {content}
    </span>
  );
}
