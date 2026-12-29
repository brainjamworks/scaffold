import { XIcon as X } from "@phosphor-icons/react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import { formatTranscriptTimeMs, type PresentationTranscriptState } from "@/presentation/model";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import { iconSm } from "@/ui/tokens/icon-sizes";

export interface SlideshowCaptionsOverlayProps {
  readonly transcript: PresentationTranscriptState;
}

/**
 * Accessible live caption bar sampled purely from the shared Surface playback clock.
 */
export function SlideshowCaptionsOverlay({ transcript }: SlideshowCaptionsOverlayProps) {
  const activeCue = transcript.activeCue;
  return (
    <div
      className="sc-slideshow-player__captions"
      data-testid="slideshow-captions"
      data-active={activeCue !== null ? "true" : "false"}
      data-stale={transcript.isStale ? "true" : undefined}
      role="region"
      aria-label="Captions"
      lang={transcript.language}
    >
      <p className="sc-slideshow-player__caption-text" aria-live="polite" aria-atomic="true">
        {activeCue ? activeCue.text : ""}
      </p>
      {activeCue && transcript.isStale ? (
        <span className="sc-slideshow-player__caption-stale-badge">
          Captions may be out of date
        </span>
      ) : null}
    </div>
  );
}

export interface SlideshowTranscriptPanelProps {
  readonly id: string;
  readonly transcript: PresentationTranscriptState;
  readonly canSeek: boolean;
  readonly onSeekCue: (timeMs: number) => void;
  readonly onClose: () => void;
}

/**
 * Accessible time-aligned transcript panel with keyboard-accessible cue navigation.
 */
export function SlideshowTranscriptPanel({
  id,
  transcript,
  canSeek,
  onSeekCue,
  onClose,
}: SlideshowTranscriptPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <section
      id={id}
      ref={panelRef}
      tabIndex={-1}
      className="sc-slideshow-player__transcript"
      data-testid="slideshow-transcript"
      data-stale={transcript.isStale ? "true" : undefined}
      role="region"
      aria-label="Narration transcript"
      lang={transcript.language}
      onKeyDown={handleKeyDown}
    >
      <header className="sc-slideshow-player__transcript-header">
        <div className="sc-slideshow-player__transcript-title-group">
          <h2 className="sc-slideshow-player__transcript-title">Transcript</h2>
          <span className="sc-slideshow-player__transcript-language">{transcript.language}</span>
        </div>
        <IconButton variant="ghost" size="sm" aria-label="Close transcript" onClick={onClose}>
          <X size={iconSm} aria-hidden />
        </IconButton>
      </header>
      {transcript.isStale ? (
        <p className="sc-slideshow-player__transcript-stale" role="status">
          Transcript cues belong to an earlier recording and may be out of sync.
        </p>
      ) : null}
      <ol className="sc-slideshow-player__transcript-list">
        {transcript.cues.map((cue) => {
          const isActive = transcript.activeCue?.id === cue.id;
          return (
            <li
              key={cue.id}
              className="sc-slideshow-player__transcript-item"
              data-active={isActive ? "true" : undefined}
            >
              <button
                type="button"
                className="sc-slideshow-player__transcript-cue-button"
                aria-current={isActive ? "time" : undefined}
                disabled={!canSeek}
                onClick={() => onSeekCue(cue.startMs)}
              >
                <span className="sc-slideshow-player__transcript-cue-time">
                  {formatTranscriptTimeMs(cue.startMs)}
                </span>
                <span className="sc-slideshow-player__transcript-cue-text">{cue.text}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
