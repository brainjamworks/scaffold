import {
  EmbeddedDataIdSchema,
  type PresentationTranscriptCueV1,
  type SurfacePresentationNarrationV1,
} from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  formatTranscriptTimeMs,
  resolvePresentationTranscriptState,
  samplePresentationTranscriptCue,
} from "./presentation-transcript";

const CUES: readonly PresentationTranscriptCueV1[] = Object.freeze([
  {
    id: EmbeddedDataIdSchema.parse("cue000000001"),
    startMs: 500,
    endMs: 2_000,
    text: "Welcome to the slide.",
  },
  {
    id: EmbeddedDataIdSchema.parse("cue000000002"),
    startMs: 2_000,
    endMs: 4_000,
    text: "Adjacent cue immediately after.",
  },
  {
    id: EmbeddedDataIdSchema.parse("cue000000003"),
    startMs: 5_000,
    endMs: 7_500,
    text: "Cue after a silent pause.",
  },
]);

describe("presentation-transcript", () => {
  it("samples cues using half-open [startMs, endMs) boundaries", () => {
    expect(samplePresentationTranscriptCue(CUES, 0)).toBeNull();
    expect(samplePresentationTranscriptCue(CUES, 499)).toBeNull();
    expect(samplePresentationTranscriptCue(CUES, 500)?.id).toBe(requireFixture(CUES[0]).id);
    expect(samplePresentationTranscriptCue(CUES, 1_999)?.id).toBe(requireFixture(CUES[0]).id);
    expect(samplePresentationTranscriptCue(CUES, 2_000)?.id).toBe(requireFixture(CUES[1]).id);
    expect(samplePresentationTranscriptCue(CUES, 3_999)?.id).toBe(requireFixture(CUES[1]).id);
    expect(samplePresentationTranscriptCue(CUES, 4_000)).toBeNull();
    expect(samplePresentationTranscriptCue(CUES, 4_999)).toBeNull();
    expect(samplePresentationTranscriptCue(CUES, 5_000)?.id).toBe(requireFixture(CUES[2]).id);
    expect(samplePresentationTranscriptCue(CUES, 7_499)?.id).toBe(requireFixture(CUES[2]).id);
    expect(samplePresentationTranscriptCue(CUES, 7_500)).toBeNull();
  });

  it("throws on invalid negative or non-finite sampling times", () => {
    expect(() => samplePresentationTranscriptCue(CUES, -1)).toThrow(RangeError);
    expect(() => samplePresentationTranscriptCue(CUES, Number.NaN)).toThrow(RangeError);
    expect(() => samplePresentationTranscriptCue(CUES, Number.POSITIVE_INFINITY)).toThrow(
      RangeError,
    );
  });

  it("returns null for slides without narration or without cues", () => {
    expect(resolvePresentationTranscriptState(null, 0)).toBeNull();
    expect(resolvePresentationTranscriptState(undefined, 0)).toBeNull();
    expect(
      resolvePresentationTranscriptState(
        { source: { mode: "external", src: "https://example.test/audio.mp3" } },
        0,
      ),
    ).toBeNull();
    expect(
      resolvePresentationTranscriptState(
        {
          source: { mode: "external", src: "https://example.test/audio.mp3" },
          transcript: {
            source: { mode: "external", src: "https://example.test/audio.mp3" },
            language: "en",
            cues: [],
          },
        },
        0,
      ),
    ).toBeNull();
  });

  it("resolves fresh and stale transcript states from the shared playback time", () => {
    const freshNarration: SurfacePresentationNarrationV1 = {
      source: { mode: "managed", mediaId: "narration-1" },
      transcript: {
        source: { mode: "managed", mediaId: "narration-1" },
        language: "en-GB",
        cues: [...CUES],
      },
    };
    const fresh = resolvePresentationTranscriptState(freshNarration, 2_500);
    expect(fresh).toMatchObject({
      language: "en-GB",
      isStale: false,
      activeCueIndex: 1,
      activeCue: CUES[1],
    });

    const staleNarration: SurfacePresentationNarrationV1 = {
      source: { mode: "managed", mediaId: "narration-2" },
      transcript: freshNarration.transcript,
    };
    const stale = resolvePresentationTranscriptState(staleNarration, 6_000);
    expect(stale).toMatchObject({
      language: "en-GB",
      isStale: true,
      activeCueIndex: 2,
      activeCue: CUES[2],
      narrationSource: { mode: "managed", mediaId: "narration-2" },
      source: { mode: "managed", mediaId: "narration-1" },
    });
  });

  it("formats display timestamps as m:ss", () => {
    expect(formatTranscriptTimeMs(0)).toBe("0:00");
    expect(formatTranscriptTimeMs(4_900)).toBe("0:04");
    expect(formatTranscriptTimeMs(65_000)).toBe("1:05");
    expect(() => formatTranscriptTimeMs(-10)).toThrow(RangeError);
  });
});

function requireFixture<Value>(value: Value | null | undefined): Value {
  if (value === undefined || value === null) throw new Error("Expected fixture value.");
  return value;
}
