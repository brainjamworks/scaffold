import type { AudioBlockAttrs } from "@scaffold/contracts";

import { AudioPlayer, type AudioSourceFailure } from "./AudioPlayer";
import type { AudioRuntimeController } from "./audio-runtime-controller";
import {
  mediaLoadingMessage,
  mediaMissingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";
import type { MediaResolutionFailure } from "@/editor/media/presentation/use-resolved-media-block-source";
import { useNativeMediaRecovery } from "@/editor/media/presentation/use-native-media-recovery";
import "./AudioBlock.css";

interface AudioBlockSurfaceProps {
  data: AudioBlockAttrs | null;
  controller?: AudioRuntimeController;
  failure: MediaResolutionFailure | null;
  recoverNativeFailure?: boolean;
  retry?: (() => void) | null;
  onAuthorityMountedChange?: (mounted: boolean) => void;
  onPlaybackEnded?: () => void;
  onPlaybackStarted?: () => void;
  resolvedUrl: string | null;
}

export function AudioBlockSurface({
  controller,
  data,
  failure,
  retry,
  recoverNativeFailure = false,
  onAuthorityMountedChange,
  onPlaybackEnded,
  onPlaybackStarted,
  resolvedUrl,
}: AudioBlockSurfaceProps) {
  const recovery = useNativeMediaRecovery<AudioSourceFailure>(resolvedUrl);
  const failed = failure !== null || recovery.failure !== null;
  const canRetry = failure ? Boolean(retry) : recovery.failure !== null;

  return (
    <div
      className="sc-course-audio-block__stage"
      contentEditable={false}
      ref={recovery.stageRef}
      tabIndex={recoverNativeFailure ? -1 : undefined}
    >
      {!data ? (
        <p className="sc-course-audio-block__placeholder" role="status">
          {mediaMissingMessage("audio")}
        </p>
      ) : failed ? (
        <div>
          <p className="sc-course-audio-block__error" data-course-state="error" role="alert">
            {mediaUnavailableMessage("audio")}
          </p>
          {canRetry && (
            <CourseButton
              ref={recovery.retryRef}
              type="button"
              emphasis="outlined"
              size="compact"
              onClick={recoverNativeFailure ? () => recovery.retry(retry) : (retry ?? undefined)}
            >
              Retry loading audio
            </CourseButton>
          )}
        </div>
      ) : resolvedUrl ? (
        <AudioPlayer
          key={recovery.revision}
          src={resolvedUrl}
          {...(recoverNativeFailure ? { onSourceFailure: recovery.fail } : {})}
          {...(controller ? { controller } : {})}
          {...(data.title ? { title: data.title } : {})}
          {...(onAuthorityMountedChange ? { onAuthorityMountedChange } : {})}
          {...(onPlaybackEnded ? { onEnded: onPlaybackEnded } : {})}
          {...(onPlaybackStarted ? { onStarted: onPlaybackStarted } : {})}
        />
      ) : (
        <p className="sc-course-audio-block__loading" role="status">
          {mediaLoadingMessage("audio")}
        </p>
      )}
    </div>
  );
}
