import type { ReactNode } from "react";

import type { ImageBlockAttrs } from "@scaffold/contracts";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { cn } from "@/lib/cn";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";
import type { MediaResolutionFailure } from "@/editor/media/presentation/use-resolved-media-block-source";
import { useNativeMediaRecovery } from "@/editor/media/presentation/use-native-media-recovery";
import "./ImageBlock.css";

interface ImageBlockSurfaceProps {
  children?: ReactNode;
  data: ImageBlockAttrs | null;
  failure: MediaResolutionFailure | null;
  retry?: (() => void) | null;
  resolvedUrl: string | null;
  recoverNativeFailure?: boolean;
  emptyAction?: ReactNode;
  replaceAction?: ReactNode;
}

export function ImageBlockSurface({
  children,
  data,
  emptyAction,
  failure,
  retry,
  replaceAction,
  recoverNativeFailure = false,
  resolvedUrl,
}: ImageBlockSurfaceProps) {
  const recovery = useNativeMediaRecovery<Event>(resolvedUrl);
  const failed = failure !== null || recovery.failure !== null;
  const canRetry = failure ? Boolean(retry) : recovery.failure !== null;
  const alt = data?.alt?.trim() ? data.alt : "";
  const state = !data ? "missing" : failed ? "error" : resolvedUrl ? "ready" : "loading";

  return (
    <>
      <div
        className={cn("sc-course-image-block__stage", replaceAction && "sc-app-media-replace-host")}
        contentEditable={false}
        ref={recovery.stageRef}
        tabIndex={recoverNativeFailure ? -1 : undefined}
        data-image-state={state}
      >
        {!data ? (
          (emptyAction ?? (
            <p className="sc-course-image-block__loading" role="status">
              {mediaMissingMessage("image")}
            </p>
          ))
        ) : failed ? (
          <div>
            <p className="sc-course-image-block__error" role="alert">
              {mediaUnavailableMessage("image")}
            </p>
            {alt && <p>{alt}</p>}
            {canRetry && (
              <CourseButton
                ref={recovery.retryRef}
                type="button"
                emphasis="outlined"
                size="compact"
                onClick={recoverNativeFailure ? () => recovery.retry(retry) : (retry ?? undefined)}
              >
                Retry loading image
              </CourseButton>
            )}
          </div>
        ) : resolvedUrl ? (
          <img
            key={recovery.revision}
            src={resolvedUrl}
            alt={alt}
            onError={
              recoverNativeFailure
                ? (event) => recovery.fail(event.nativeEvent, event.currentTarget)
                : undefined
            }
            className="sc-course-image-block__media"
          />
        ) : (
          <p className="sc-course-image-block__loading" role="status">
            {mediaLoadingMessage("image")}
          </p>
        )}
        {replaceAction}
      </div>
      {children}
    </>
  );
}
