import { ImageIcon as ImagePlaceholder } from "@phosphor-icons/react";
import type { TextWrapImageData } from "@scaffold/contracts";
import type { ReactNode } from "react";

import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { useNativeMediaRecovery } from "@/editor/media/presentation/use-native-media-recovery";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";
import { cn } from "@/lib/cn";

export function TextWrapImageMediaSurface({
  data,
  emptyAction,
  errorMessage,
  fileUrl,
  onRetry,
  replaceAction,
  recoverNativeFailure = false,
}: {
  data: TextWrapImageData;
  emptyAction?: ReactNode;
  errorMessage?: string | null;
  fileUrl: string | null;
  onRetry?: (() => void) | null;
  replaceAction?: ReactNode;
  recoverNativeFailure?: boolean;
}) {
  const recovery = useNativeMediaRecovery<Event>(fileUrl);
  const nativeFailure = recovery.failure !== null;
  const message = nativeFailure ? mediaUnavailableMessage("image") : errorMessage;
  const hasSource = data.source !== null;

  return (
    <div
      className={cn(
        "sc-course-text-wrap-image__media",
        fileUrl && replaceAction && "sc-app-media-replace-host",
      )}
      contentEditable={false}
      data-image-error={message ? "" : undefined}
      ref={recovery.stageRef}
      tabIndex={recoverNativeFailure ? -1 : undefined}
    >
      {message ? (
        <div className="sc-course-text-wrap-image__empty">
          <ImagePlaceholder size={18} weight="regular" aria-hidden />
          <span role="alert">{message}</span>
          {data.alt.trim() && <span>{data.alt}</span>}
          {(nativeFailure || onRetry) && (
            <CourseButton
              ref={recovery.retryRef}
              type="button"
              emphasis="outlined"
              size="compact"
              onClick={() => recovery.retry(onRetry)}
            >
              Retry loading image
            </CourseButton>
          )}
        </div>
      ) : fileUrl ? (
        <img
          key={recovery.revision}
          src={fileUrl}
          onError={
            recoverNativeFailure
              ? (event) => recovery.fail(event.nativeEvent, event.currentTarget)
              : undefined
          }
          alt={data.alt}
          className="sc-course-text-wrap-image__img"
          loading="lazy"
          decoding="async"
        />
      ) : hasSource ? (
        <div className="sc-course-text-wrap-image__empty" role="status">
          <ImagePlaceholder size={18} weight="regular" aria-hidden />
          <span>{mediaLoadingMessage("image")}</span>
        </div>
      ) : emptyAction ? (
        emptyAction
      ) : (
        <div className="sc-course-text-wrap-image__empty" role="status">
          <ImagePlaceholder size={18} weight="regular" aria-hidden />
          <span>{mediaMissingMessage("image")}</span>
        </div>
      )}
      {fileUrl ? replaceAction : null}
    </div>
  );
}
