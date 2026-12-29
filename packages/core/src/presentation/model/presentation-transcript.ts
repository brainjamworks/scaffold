import {
  isPresentationNarrationTranscriptStale,
  type MediaSource,
  type PresentationNarrationLanguage,
  type PresentationTranscriptCueV1,
  type SurfacePresentationNarrationV1,
} from "@scaffold/contracts";

export interface PresentationTranscriptState {
  readonly language: PresentationNarrationLanguage;
  readonly source: MediaSource;
  readonly narrationSource: MediaSource;
  readonly isStale: boolean;
  readonly cues: readonly PresentationTranscriptCueV1[];
  readonly activeCue: PresentationTranscriptCueV1 | null;
  readonly activeCueIndex: number;
}

/**
 * Samples the active cue at `timeMs` using half-open `[startMs, endMs)` intervals
 * so adjacent cues transition cleanly without overlap ambiguity.
 */
export function samplePresentationTranscriptCue(
  cues: readonly PresentationTranscriptCueV1[],
  timeMs: number,
): PresentationTranscriptCueV1 | null {
  const index = samplePresentationTranscriptCueIndex(cues, timeMs);
  return index >= 0 ? (cues[index] ?? null) : null;
}

export function samplePresentationTranscriptCueIndex(
  cues: readonly PresentationTranscriptCueV1[],
  timeMs: number,
): number {
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new RangeError(
      "Presentation transcript sampling time must be a non-negative finite number.",
    );
  }
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (cue === undefined)
      throw new TypeError(`Missing presentation transcript cue at index ${index}.`);
    if (timeMs < cue.startMs) return -1;
    if (timeMs < cue.endMs) return index;
  }
  return -1;
}

/**
 * Resolves the transcript state for a Surface narration at the current shared
 * Surface playback clock time. Returns `null` when the slide has no transcript cues.
 */
export function resolvePresentationTranscriptState(
  narration: SurfacePresentationNarrationV1 | null | undefined,
  timeMs: number,
): PresentationTranscriptState | null {
  const transcript = narration?.transcript;
  if (!narration || !transcript || transcript.cues.length === 0) {
    return null;
  }
  const activeCueIndex = samplePresentationTranscriptCueIndex(transcript.cues, timeMs);
  const activeCue = activeCueIndex >= 0 ? (transcript.cues[activeCueIndex] ?? null) : null;
  return Object.freeze({
    language: transcript.language,
    source: transcript.source,
    narrationSource: narration.source,
    isStale: isPresentationNarrationTranscriptStale(narration),
    cues: transcript.cues,
    activeCue,
    activeCueIndex,
  });
}

export function formatTranscriptTimeMs(timeMs: number): string {
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new RangeError("Transcript display time must be a non-negative finite number.");
  }
  const totalSeconds = Math.floor(timeMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
