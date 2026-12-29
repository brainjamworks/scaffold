import {
  PauseIcon as Pause,
  PlayIcon as Play,
  SpeakerHighIcon as SpeakerHigh,
  SpeakerSlashIcon as SpeakerSlash,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { useUiLocale } from "@/host/providers/UiLocaleProvider";
import { CourseButton, CourseIconButton } from "@/ui/components/course/CourseActions/CourseActions";
import { CourseMediaSlider } from "@/ui/components/course/CourseInputs/CourseInputs";

import {
  classifyPlayFailure,
  type AudioCommandOutcome,
  type AudioRuntimeController,
} from "./audio-runtime-controller";

import "./AudioPlayer.css";

/** Course-owned controls over a hidden native audio media engine. */

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

function createAudioFormats(locale: string) {
  const number = new Intl.NumberFormat(locale, { useGrouping: false });
  const padded = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
  const percent = new Intl.NumberFormat(locale, { style: "percent" });

  function time(seconds: number) {
    const total = Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    const secondsText = `${number.format(remainder)} ${remainder === 1 ? "second" : "seconds"}`;
    return {
      clock: `${number.format(minutes)}:${padded.format(remainder)}`,
      spoken:
        minutes === 0
          ? secondsText
          : `${number.format(minutes)} ${minutes === 1 ? "minute" : "minutes"} ${secondsText}`,
    };
  }

  return { number, percent, time };
}

export type AudioSourceFailure =
  | { kind: "native-error"; cause: MediaError | Event }
  | Extract<AudioCommandOutcome, { kind: "media-unavailable" }>;

interface AudioPlayerProps {
  /** Audio source URL. */
  src: string;
  /** Visible / accessible title. */
  title?: string;
  /** Called after the native media element confirms playback started. */
  onStarted?: () => void;
  /** Called when the native media element reports playback reached the end. */
  onEnded?: () => void;
  /** Optional runtime-only facade over this mounted native media authority. */
  controller?: AudioRuntimeController;
  /** Reports whether the runtime controller has a real mounted native authority. */
  onAuthorityMountedChange?: (mounted: boolean) => void;
  onSourceFailure?: (failure: AudioSourceFailure, element: HTMLAudioElement) => void;
}

export function AudioPlayer({
  controller,
  onAuthorityMountedChange,
  onEnded,
  onStarted,
  onSourceFailure,
  src,
  title,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playRevision = useRef(0);
  const [permissionFailure, setPermissionFailure] = useState<DOMException | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState<(typeof PLAYBACK_RATES)[number]>(1);

  /* Wire audio element events to React state. */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const detachController = controller?.attach(audio, src);
    if (controller) onAuthorityMountedChange?.(true);
    const onPlay = () => {
      setPlaying(true);
      setPermissionFailure(null);
      onStarted?.();
    };
    const onPause = () => setPlaying(false);
    const handleEnded = () => {
      setPlaying(false);
      onEnded?.();
    };
    const onTime = () => setCurrentTime(audio.currentTime);
    const onMeta = () => setDuration(audio.duration || 0);
    const onVolume = () => {
      setMuted(audio.muted);
      setVolume(audio.volume);
    };
    const onRate = () => {
      const next = PLAYBACK_RATES.find((r) => Math.abs(r - audio.playbackRate) < 0.01);
      if (next !== undefined) setRate(next);
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("volumechange", onVolume);
    audio.addEventListener("ratechange", onRate);

    // Cached metadata can be ready before effects attach after Edit/Preview remounts.
    setPlaying(!audio.paused);
    onTime();
    onMeta();
    onVolume();
    onRate();

    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("volumechange", onVolume);
      audio.removeEventListener("ratechange", onRate);
      detachController?.();
      if (controller) onAuthorityMountedChange?.(false);
    };
  }, [controller, onAuthorityMountedChange, onEnded, onStarted, src]);

  useEffect(() => {
    const audio = audioRef.current;
    const cause = audio?.error;
    if (audio && cause && cause.code !== cause.MEDIA_ERR_ABORTED) {
      onSourceFailure?.({ kind: "native-error", cause }, audio);
    }
  }, [onSourceFailure, src]);

  async function playFromControl(audio: HTMLAudioElement, revision: number) {
    let outcome: AudioCommandOutcome;
    if (controller) {
      outcome = await controller.play("learner", new AbortController().signal);
    } else {
      try {
        await audio.play();
        return;
      } catch (error) {
        outcome = classifyPlayFailure(audio, error);
      }
    }

    if (audioRef.current !== audio || playRevision.current !== revision) return;
    if (outcome.kind === "playback-not-allowed") setPermissionFailure(outcome.cause);
    if (outcome.kind === "media-unavailable") onSourceFailure?.(outcome, audio);
  }

  const togglePlay = (event: MouseEvent) => {
    event.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    playRevision.current += 1;
    setPermissionFailure(null);
    if (audio.paused) {
      void playFromControl(audio, playRevision.current).catch((error: unknown) =>
        globalThis.reportError(error),
      );
    } else if (controller) {
      void controller.pause("learner", new AbortController().signal);
    } else {
      audio.pause();
    }
  };

  const cycleRate = (event: MouseEvent) => {
    event.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    const idx = PLAYBACK_RATES.indexOf(rate);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
    audio.playbackRate = next;
  };

  const toggleMute = (event: MouseEvent) => {
    event.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !audio.muted;
  };

  const onSeek = (next: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (controller) {
      void controller.seekTo(next, "learner", new AbortController().signal);
    } else {
      audio.currentTime = next;
    }
    setCurrentTime(next);
  };

  const onVolumeChange = (next: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = next;
    if (next > 0 && audio.muted) audio.muted = false;
  };

  const locale = useUiLocale();
  const formats = useMemo(() => createAudioFormats(locale), [locale]);
  const elapsed = formats.time(currentTime);
  const length = formats.time(duration);
  const speed = `${formats.number.format(rate)}x`;
  const seekValueText = `${elapsed.spoken} of ${length.spoken}`;
  const effectiveVolume = muted ? 0 : volume;
  const volumeValueText = formats.percent.format(effectiveVolume);

  return (
    <div className="sc-course-audio-player" onClick={(event) => event.stopPropagation()}>
      {/* Hidden native element for codec support + a11y fallback. */}
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onError={(event) => {
          const audio = event.currentTarget;
          const cause = audio.error;
          if (cause && cause.code === cause.MEDIA_ERR_ABORTED) return;
          onSourceFailure?.({ kind: "native-error", cause: cause ?? event.nativeEvent }, audio);
        }}
      />

      {permissionFailure && <p role="alert">Playback was blocked. Try Play again.</p>}

      {title ? <div className="sc-course-audio-player__title">{title}</div> : null}

      <div
        role="group"
        aria-label={title ? `${title} controls` : "Audio player controls"}
        className="sc-course-audio-player__bar"
      >
        <CourseIconButton
          type="button"
          onClick={togglePlay}
          aria-label={playing ? "Pause" : "Play"}
          className="sc-course-audio-player__play"
          emphasis="strong"
        >
          {playing ? (
            <Pause size={14} weight="fill" aria-hidden />
          ) : (
            <Play size={14} weight="fill" aria-hidden />
          )}
        </CourseIconButton>

        <CourseMediaSlider
          min={0}
          max={duration || 0}
          step={1}
          value={duration > 0 ? [Math.min(currentTime, duration)] : []}
          ariaLabel="Seek"
          ariaValueText={seekValueText}
          onValueChange={(next) => onSeek(next[0] ?? 0)}
          className="sc-course-audio-player__progress"
        />

        <span className="sc-course-audio-player__time" dir="ltr">
          {elapsed.clock}
          <span aria-hidden> / </span>
          {length.clock}
        </span>

        <CourseButton
          type="button"
          onClick={cycleRate}
          aria-label={`Playback speed, ${speed}`}
          className="sc-course-audio-player__rate"
          size="compact"
          emphasis="quiet"
        >
          {speed}
        </CourseButton>

        <div className="sc-course-audio-player__volume-group">
          <CourseIconButton
            type="button"
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
            className="sc-course-audio-player__mute"
            size="compact"
            emphasis="quiet"
          >
            {muted || volume === 0 ? (
              <SpeakerSlash size={14} weight="regular" aria-hidden />
            ) : (
              <SpeakerHigh size={14} weight="regular" aria-hidden />
            )}
          </CourseIconButton>

          <CourseMediaSlider
            min={0}
            max={1}
            step={0.05}
            value={[effectiveVolume]}
            ariaLabel="Volume"
            ariaValueText={volumeValueText}
            onValueChange={(next) => onVolumeChange(next[0] ?? 0)}
            className="sc-course-audio-player__volume"
          />
        </div>
      </div>
    </div>
  );
}
