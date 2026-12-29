import {
  isPresentationNarrationTranscriptStale,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PresentationTranscriptCueV1,
  type SurfacePresentationNarrationV1,
} from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import { useRef, useState, type FormEvent } from "react";

import {
  addPresentationTranscriptCue,
  confirmPresentationNarrationTranscriptForCurrentSource,
  removePresentationTranscriptCue,
  setPresentationNarrationTranscript,
  setPresentationNarrationTranscriptLanguage,
  updatePresentationTranscriptCue,
  type PresentationAuthoringCommandError,
} from "@/editor/presentation/model";
import { presentPresentationAuthoringCommandError } from "@/editor/presentation/timeline/PresentationActionEditor";
import { formatTranscriptTimeMs } from "@/presentation/model";
import { Button } from "@/ui/components/Button/Button";

export interface PresentationTranscriptEditorProps {
  readonly id?: string;
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly durationMs: number;
  readonly narration: SurfacePresentationNarrationV1;
  readonly playheadMs?: number;
  readonly onSeek?: (timeMs: number) => void;
  readonly onClose?: () => void;
}

/**
 * Offline manual authoring editor for time-aligned narration transcript cues.
 */
export function PresentationTranscriptEditor({
  id,
  editor,
  surfaceId,
  durationMs,
  narration,
  playheadMs = 0,
  onSeek,
  onClose,
}: PresentationTranscriptEditorProps) {
  const transcript = narration.transcript ?? null;
  const cues = transcript?.cues ?? [];
  const isStale = isPresentationNarrationTranscriptStale(narration);
  const languageInput = useRef<HTMLInputElement>(null);
  const currentLanguage = transcript?.language ?? "en";

  const [languageDraft, setLanguageDraft] = useState(currentLanguage);
  const [syncedLanguage, setSyncedLanguage] = useState(currentLanguage);
  if (syncedLanguage !== currentLanguage) {
    setSyncedLanguage(currentLanguage);
    setLanguageDraft(currentLanguage);
  }

  const defaultStartMs = Math.min(durationMs, cues.at(-1)?.endMs ?? Math.round(playheadMs));
  const defaultEndMs = Math.min(durationMs, defaultStartMs + 2_000);
  const [startMsDraft, setStartMsDraft] = useState(String(defaultStartMs));
  const [endMsDraft, setEndMsDraft] = useState(String(defaultEndMs));
  const [textDraft, setTextDraft] = useState("");
  const [editingCueId, setEditingCueId] = useState<EmbeddedDataId | null>(null);
  const [editStartMs, setEditStartMs] = useState("");
  const [editEndMs, setEditEndMs] = useState("");
  const [editText, setEditText] = useState("");
  const [error, setError] = useState<PresentationAuthoringCommandError | null>(null);

  const handleSaveLanguage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = setPresentationNarrationTranscriptLanguage({
      editor,
      surfaceId,
      language: languageDraft,
    });
    setError(result.isErr() ? result.error : null);
  };

  const handleAddCue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const startMs = Number(startMsDraft);
    const endMs = Number(endMsDraft);
    const result = addPresentationTranscriptCue({
      editor,
      surfaceId,
      language: languageDraft,
      cue: { startMs, endMs, text: textDraft },
    });
    if (result.isErr()) {
      setError(result.error);
      return;
    }
    setError(null);
    setTextDraft("");
    const nextStart = Math.min(durationMs, endMs);
    setStartMsDraft(String(nextStart));
    setEndMsDraft(String(Math.min(durationMs, nextStart + 2_000)));
  };

  const beginEditCue = (cue: PresentationTranscriptCueV1) => {
    setEditingCueId(cue.id);
    setEditStartMs(String(cue.startMs));
    setEditEndMs(String(cue.endMs));
    setEditText(cue.text);
    setError(null);
  };

  const handleUpdateCue = (event: FormEvent<HTMLFormElement>, cueId: EmbeddedDataId) => {
    event.preventDefault();
    const result = updatePresentationTranscriptCue({
      editor,
      surfaceId,
      cueId,
      cue: {
        startMs: Number(editStartMs),
        endMs: Number(editEndMs),
        text: editText,
      },
    });
    if (result.isErr()) {
      setError(result.error);
      return;
    }
    setError(null);
    setEditingCueId(null);
  };

  const handleDeleteCue = (cueId: EmbeddedDataId) => {
    const result = removePresentationTranscriptCue({ editor, surfaceId, cueId });
    setError(result.isErr() ? result.error : null);
    if (editingCueId === cueId) setEditingCueId(null);
  };

  const handleConfirmForCurrentNarration = () => {
    const result = confirmPresentationNarrationTranscriptForCurrentSource({
      editor,
      surfaceId,
    });
    setError(result.isErr() ? result.error : null);
    if (result.isOk()) languageInput.current?.focus();
  };

  const handleClearTranscript = () => {
    const result = setPresentationNarrationTranscript({
      editor,
      surfaceId,
      transcript: null,
    });
    setError(result.isErr() ? result.error : null);
    if (result.isOk()) languageInput.current?.focus();
    setEditingCueId(null);
  };

  return (
    <aside
      id={id}
      className="sc-presentation-action-editor sc-presentation-transcript-editor"
      aria-label="Narration transcript editor"
      data-stale={isStale ? "true" : undefined}
    >
      <div className="sc-presentation-action-editor-heading">
        <strong>Narration transcript</strong>
        {onClose ? (
          <Button size="sm" variant="ghost" type="button" onClick={onClose}>
            Done
          </Button>
        ) : null}
      </div>

      {isStale ? (
        <div className="sc-presentation-transcript-stale-banner" role="status">
          <p>Transcript cues belong to a previous narration audio and may be out of sync.</p>
          <div className="sc-presentation-transcript-stale-actions">
            <Button
              size="sm"
              variant="secondary"
              type="button"
              onClick={handleConfirmForCurrentNarration}
            >
              Confirm for current narration
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={handleClearTranscript}>
              Clear transcript
            </Button>
          </div>
        </div>
      ) : null}

      <form className="sc-presentation-transcript-language-form" onSubmit={handleSaveLanguage}>
        <label>
          <span>Language (BCP 47)</span>
          <input
            ref={languageInput}
            aria-label="Transcript language"
            name="transcriptLanguage"
            type="text"
            value={languageDraft}
            placeholder="en"
            onChange={(event) => setLanguageDraft(event.currentTarget.value)}
          />
        </label>
        <Button size="sm" variant="ghost" type="submit">
          Set language
        </Button>
      </form>

      <div className="sc-presentation-transcript-cues">
        {cues.length === 0 ? (
          <p className="sc-presentation-transcript-empty">
            No transcript cues yet. Add cues manually below for captions and transcript.
          </p>
        ) : (
          <ol className="sc-presentation-transcript-cue-list" lang={currentLanguage}>
            {cues.map((cue) => (
              <li key={cue.id} className="sc-presentation-transcript-cue-item">
                {editingCueId === cue.id ? (
                  <form
                    className="sc-presentation-transcript-cue-edit-form"
                    onSubmit={(event) => handleUpdateCue(event, cue.id)}
                  >
                    <div className="sc-presentation-transcript-time-row">
                      <label>
                        <span>Start (ms)</span>
                        <input
                          aria-label="Edit cue start (ms)"
                          type="number"
                          min={0}
                          max={durationMs}
                          step={1}
                          value={editStartMs}
                          onChange={(event) => setEditStartMs(event.currentTarget.value)}
                        />
                      </label>
                      <label>
                        <span>End (ms)</span>
                        <input
                          aria-label="Edit cue end (ms)"
                          type="number"
                          min={0}
                          max={durationMs}
                          step={1}
                          value={editEndMs}
                          onChange={(event) => setEditEndMs(event.currentTarget.value)}
                        />
                      </label>
                    </div>
                    <label>
                      <span>Cue text</span>
                      <textarea
                        aria-label="Edit cue text"
                        rows={2}
                        value={editText}
                        onChange={(event) => setEditText(event.currentTarget.value)}
                      />
                    </label>
                    <div className="sc-presentation-transcript-cue-actions">
                      <Button size="sm" type="submit">
                        Save cue
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => setEditingCueId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="sc-presentation-transcript-cue-header">
                      {onSeek ? (
                        <button
                          type="button"
                          className="sc-presentation-transcript-cue-time"
                          onClick={() => onSeek(cue.startMs)}
                        >
                          {formatTranscriptTimeMs(cue.startMs)} –{" "}
                          {formatTranscriptTimeMs(cue.endMs)} ({cue.startMs}–{cue.endMs} ms)
                        </button>
                      ) : (
                        <span className="sc-presentation-transcript-cue-time">
                          {formatTranscriptTimeMs(cue.startMs)} –{" "}
                          {formatTranscriptTimeMs(cue.endMs)} ({cue.startMs}–{cue.endMs} ms)
                        </span>
                      )}
                      <div className="sc-presentation-transcript-cue-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => beginEditCue(cue)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          aria-label={`Delete cue ${cue.startMs} to ${cue.endMs} ms`}
                          onClick={() => handleDeleteCue(cue.id)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                    <p className="sc-presentation-transcript-cue-text">{cue.text}</p>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      <form className="sc-presentation-transcript-add-form" onSubmit={handleAddCue}>
        <div className="sc-presentation-transcript-time-row">
          <label>
            <span>Start (ms)</span>
            <input
              aria-label="New cue start (ms)"
              name="cueStartMs"
              type="number"
              min={0}
              step={1}
              value={startMsDraft}
              onChange={(event) => setStartMsDraft(event.currentTarget.value)}
            />
          </label>
          <label>
            <span>End (ms)</span>
            <input
              aria-label="New cue end (ms)"
              name="cueEndMs"
              type="number"
              min={0}
              step={1}
              value={endMsDraft}
              onChange={(event) => setEndMsDraft(event.currentTarget.value)}
            />
          </label>
        </div>
        <label>
          <span>Cue text</span>
          <textarea
            aria-label="New cue text"
            name="cueText"
            rows={2}
            placeholder="Enter caption text…"
            value={textDraft}
            onChange={(event) => setTextDraft(event.currentTarget.value)}
          />
        </label>
        <div className="sc-presentation-action-editor-actions">
          <Button size="sm" type="submit">
            Add cue
          </Button>
          {transcript && !isStale ? (
            <Button size="sm" variant="ghost" type="button" onClick={handleClearTranscript}>
              Clear transcript
            </Button>
          ) : null}
        </div>
      </form>

      {error ? <p role="alert">{presentPresentationAuthoringCommandError(error)}</p> : null}
    </aside>
  );
}
