import { useEffect, useRef } from "react";

import type {
  PortableSceneAudioMediaObjectV1,
  PortableSceneContentNodeV1,
  PortableSceneImageMediaObjectV1,
} from "@scaffold/contracts";

import {
  mediaLoadingMessage,
  mediaUnavailableMessage,
} from "@/editor/media/accessibility/media-accessibility";

import { useSceneResolvedMedia, type SceneMediaPort } from "./scene-media-resolution";
import { SceneRichContent } from "./scene-rich-content";

export interface SceneImageObjectViewProps {
  readonly object: PortableSceneImageMediaObjectV1;
  readonly longDescriptionNode?: PortableSceneContentNodeV1 | undefined;
  readonly mediaPort?: SceneMediaPort | null | undefined;
  readonly idPrefix: string;
  readonly presentation: "stage" | "logical";
}

export function SceneImageObjectView({
  object,
  longDescriptionNode,
  mediaPort,
  idPrefix,
  presentation,
}: SceneImageObjectViewProps) {
  const { state, reportLoadError } = useSceneResolvedMedia(object.source, "image", mediaPort);
  const longDescriptionId = longDescriptionNode ? `${idPrefix}-${object.id}-longdesc` : undefined;
  const mediaLabel = object.accessibleName ?? object.alt ?? "Scene image";
  const unavailableLabel = `${mediaLabel} — ${mediaUnavailableMessage("image")}`;

  return (
    <div className="sc-scene__media-frame" data-scene-media-state={state.status}>
      {state.status === "ready" ? (
        <img
          src={state.url}
          alt={object.decorative ? "" : (object.alt ?? object.accessibleName ?? "")}
          aria-describedby={object.decorative ? undefined : longDescriptionId}
          className="sc-scene__image"
          data-scene-media-fit={object.fit}
          draggable={false}
          onError={reportLoadError}
        />
      ) : state.status === "loading" ? (
        <div
          className="sc-scene__media-placeholder"
          role={object.decorative ? undefined : "status"}
          aria-hidden={object.decorative || undefined}
        >
          <span className="sc-scene__media-placeholder-title">
            {object.decorative ? mediaLoadingMessage("image") : mediaLabel}
          </span>
          {!object.decorative ? (
            <span className="sc-scene__media-placeholder-detail">
              {mediaLoadingMessage("image")}
            </span>
          ) : null}
        </div>
      ) : (
        <div
          className="sc-scene__media-fallback"
          role={object.decorative ? undefined : "img"}
          aria-label={object.decorative ? undefined : unavailableLabel}
          aria-describedby={object.decorative ? undefined : longDescriptionId}
          aria-hidden={object.decorative || undefined}
          data-scene-media-fallback-reason={state.reason}
        >
          {!object.decorative ? (
            <>
              <span className="sc-scene__media-fallback-name">{mediaLabel}</span>
              <span className="sc-scene__media-fallback-status">
                {mediaUnavailableMessage("image")}
              </span>
              {object.alt && object.alt !== mediaLabel ? (
                <p className="sc-scene__media-fallback-alt">{object.alt}</p>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {longDescriptionNode && !object.decorative ? (
        presentation === "logical" ? (
          <div id={longDescriptionId} className="sc-scene__media-long-description">
            <SceneRichContent document={longDescriptionNode.document} />
          </div>
        ) : (
          <div id={longDescriptionId} className="sc-sr-only">
            <SceneRichContent document={longDescriptionNode.document} />
          </div>
        )
      ) : null}
    </div>
  );
}

export interface SceneAudioObjectViewProps {
  readonly object: PortableSceneAudioMediaObjectV1;
  readonly transcriptNode?: PortableSceneContentNodeV1 | undefined;
  readonly mediaPort?: SceneMediaPort | null | undefined;
  readonly idPrefix: string;
  readonly presentation: "stage" | "logical";
}

export function SceneAudioObjectView({
  object,
  transcriptNode,
  mediaPort,
  idPrefix,
  presentation,
}: SceneAudioObjectViewProps) {
  const { state, reportLoadError } = useSceneResolvedMedia(object.source, "audio", mediaPort);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const transcriptId =
    transcriptNode || object.transcript ? `${idPrefix}-${object.id}-transcript` : undefined;
  const unavailableLabel = `${object.accessibleName} — ${mediaUnavailableMessage("audio")}`;

  const readyUrl = state.status === "ready" ? state.url : null;

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (!audio) return;
      try {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      } catch {
        // Ignore teardown failures in non-media environments.
      }
    };
  }, [readyUrl]);

  const transcriptContent = transcriptNode ? (
    <SceneRichContent document={transcriptNode.document} />
  ) : object.transcript ? (
    <p>{object.transcript}</p>
  ) : null;

  return (
    <div
      className="sc-scene__audio-frame"
      data-scene-media-state={state.status}
      role="region"
      aria-label={state.status === "fallback" ? unavailableLabel : object.accessibleName}
      aria-describedby={transcriptId}
    >
      <div className="sc-scene__audio-header">
        <span className="sc-scene__audio-name">{object.accessibleName}</span>
        {state.status === "fallback" ? (
          <span className="sc-scene__audio-status" data-scene-media-fallback-reason={state.reason}>
            {mediaUnavailableMessage("audio")}
          </span>
        ) : state.status === "loading" ? (
          <span className="sc-scene__audio-status" role="status">
            {mediaLoadingMessage("audio")}
          </span>
        ) : null}
      </div>

      {state.status === "ready" ? (
        <audio
          ref={audioRef}
          className="sc-scene__audio-element"
          controls
          preload="metadata"
          src={state.url}
          aria-label={object.accessibleName}
          onError={reportLoadError}
        />
      ) : null}

      {transcriptContent ? (
        presentation === "logical" || state.status === "fallback" ? (
          <div id={transcriptId} className="sc-scene__audio-transcript">
            {transcriptContent}
          </div>
        ) : (
          <details className="sc-scene__audio-transcript-disclosure">
            <summary>Transcript</summary>
            <div id={transcriptId} className="sc-scene__audio-transcript">
              {transcriptContent}
            </div>
          </details>
        )
      ) : null}
    </div>
  );
}
