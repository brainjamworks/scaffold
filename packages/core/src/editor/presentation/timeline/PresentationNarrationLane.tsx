import type { NarrationMetadataAudio } from "@/editor/presentation/narration/presentation-narration-metadata";
import type { MediaSource, SurfacePresentationNarrationTranscriptV1 } from "@scaffold/contracts";
import { useEffect, useState } from "react";

import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import {
  fallbackNarrationLabel,
  resolvePresentationNarrationMetadata,
  type PresentationNarrationMetadataError,
} from "@/editor/presentation/narration/presentation-narration-metadata";

export interface PresentationNarrationLaneProps {
  readonly source: MediaSource;
  readonly pixelsPerSecond: number;
  readonly transcript?: SurfacePresentationNarrationTranscriptV1 | null;
  readonly transcriptStale?: boolean;
  readonly createAudioElement?: () => NarrationMetadataAudio;
}

type NarrationMetadataState =
  | { readonly status: "loading"; readonly label: string }
  | { readonly status: "ready"; readonly label: string; readonly durationMs: number }
  | {
      readonly status: "unavailable";
      readonly label: string;
      readonly error: PresentationNarrationMetadataError;
    };

const createNarrationAudioElement = () => new Audio();

export function PresentationNarrationLane({
  source,
  pixelsPerSecond,
  transcript = null,
  transcriptStale = false,
  createAudioElement = createNarrationAudioElement,
}: PresentationNarrationLaneProps) {
  const mediaPort = useMediaPort();
  const [request, setRequest] = useState({ source, mediaPort, createAudioElement });
  const [resolved, setResolved] = useState<NarrationMetadataState | null>(null);
  if (
    request.source !== source ||
    request.mediaPort !== mediaPort ||
    request.createAudioElement !== createAudioElement
  ) {
    setRequest({ source, mediaPort, createAudioElement });
    setResolved(null);
  }
  const metadata: NarrationMetadataState = resolved ?? {
    status: "loading",
    label: fallbackNarrationLabel(source),
  };

  useEffect(() => {
    let active = true;
    const dispose = resolvePresentationNarrationMetadata({
      source,
      mediaPort,
      createAudioElement,
      onResult: (result) => {
        if (!active) return;
        if (result.isErr()) {
          setResolved({
            status: "unavailable",
            label: fallbackNarrationLabel(source),
            error: result.error,
          });
          return;
        }
        setResolved({ status: "ready", ...result.value });
      },
    });

    return () => {
      active = false;
      dispose();
    };
  }, [createAudioElement, mediaPort, source]);

  const durationText =
    metadata.status === "ready"
      ? formatNarrationDuration(metadata.durationMs)
      : metadata.status === "unavailable"
        ? "Duration unavailable"
        : "Loading duration";
  const accessibleDuration =
    metadata.status === "unavailable" ? "metadata unavailable" : durationText.toLowerCase();

  return (
    <div
      className="sc-presentation-timeline-action-lane"
      role="group"
      aria-label={`Narration: ${metadata.label}, ${accessibleDuration}`}
    >
      <div
        className="sc-presentation-timeline-action"
        data-action-kind="narration"
        style={{
          left: 0,
          width:
            metadata.status === "ready" ? (metadata.durationMs / 1_000) * pixelsPerSecond : "100%",
          cursor: "default",
        }}
      >
        {metadata.label} · {durationText}
      </div>
      {transcript?.cues.map((cue) => (
        <span
          key={cue.id}
          className="sc-presentation-timeline-transcript-cue"
          data-transcript-cue="true"
          data-stale={transcriptStale ? "true" : undefined}
          title={cue.text}
          style={{
            left: (cue.startMs / 1_000) * pixelsPerSecond,
            width: Math.max(4, ((cue.endMs - cue.startMs) / 1_000) * pixelsPerSecond),
          }}
        />
      ))}
      {metadata.status === "unavailable" ? (
        <span className="sc-presentation-timeline-authoring-error" role="status">
          Narration metadata unavailable
        </span>
      ) : null}
    </div>
  );
}

function formatNarrationDuration(durationMs: number): string {
  const seconds = durationMs / 1_000;
  return `${Number.isInteger(seconds) ? seconds : Number(seconds.toFixed(1))} seconds`;
}
