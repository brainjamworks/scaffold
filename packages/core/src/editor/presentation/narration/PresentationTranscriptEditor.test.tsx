// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  isPresentationNarrationTranscriptStale,
  type PresentationConfigurationV1,
  type SurfacePresentationNarrationV1,
} from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor } from "@tiptap/core";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { slideCoverSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-cover";

import { PresentationTranscriptEditor } from "./PresentationTranscriptEditor";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const ORIGINAL_SOURCE = { mode: "managed" as const, mediaId: "narration-v1" };
const REPLACED_SOURCE = { mode: "managed" as const, mediaId: "narration-v2" };

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("PresentationTranscriptEditor", () => {
  it("supports offline manual cue entry, ordering, inline edit, language change, and delete", () => {
    const onSeek = vi.fn();
    const editor = createEditorWithNarration({ source: ORIGINAL_SOURCE }, 10_000);
    const rendered = renderEditor(editor, 10_000, onSeek);

    // Add a later cue first, then an earlier cue offline.
    fireEvent.change(screen.getByLabelText("Transcript language"), { target: { value: "en-GB" } });
    fireEvent.change(screen.getByLabelText("New cue start (ms)"), { target: { value: "4000" } });
    fireEvent.change(screen.getByLabelText("New cue end (ms)"), { target: { value: "7000" } });
    fireEvent.change(screen.getByLabelText("New cue text"), {
      target: { value: "Second spoken line." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    rendered.rerenderEditor();

    fireEvent.change(screen.getByLabelText("New cue start (ms)"), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("New cue end (ms)"), { target: { value: "2500" } });
    fireEvent.change(screen.getByLabelText("New cue text"), {
      target: { value: "First spoken line." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    rendered.rerenderEditor();

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("First spoken line.");
    expect(items[1]).toHaveTextContent("Second spoken line.");
    expect(readNarration(editor)?.transcript).toMatchObject({
      source: ORIGINAL_SOURCE,
      language: "en-GB",
      cues: [
        { startMs: 500, endMs: 2_500, text: "First spoken line." },
        { startMs: 4_000, endMs: 7_000, text: "Second spoken line." },
      ],
    });

    // Click cue timestamp to seek timeline playhead.
    fireEvent.click(screen.getByRole("button", { name: /500–2500 ms/ }));
    expect(onSeek).toHaveBeenCalledWith(500);

    // Inline edit the first cue.
    fireEvent.click(requirePresent(screen.getAllByRole("button", { name: "Edit" })[0]));
    fireEvent.change(screen.getByLabelText("Edit cue end (ms)"), { target: { value: "3000" } });
    fireEvent.change(screen.getByLabelText("Edit cue text"), {
      target: { value: "Edited first line." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save cue" }));
    rendered.rerenderEditor();

    expect(screen.getByText("Edited first line.")).toBeInTheDocument();
    expect(readNarration(editor)?.transcript?.cues[0]).toMatchObject({
      startMs: 500,
      endMs: 3_000,
      text: "Edited first line.",
    });

    // Delete the second cue.
    fireEvent.click(screen.getByRole("button", { name: "Delete cue 4000 to 7000 ms" }));
    rendered.rerenderEditor();
    expect(screen.queryByText("Second spoken line.")).toBeNull();
    expect(readNarration(editor)?.transcript?.cues).toHaveLength(1);
  });

  it("shows accessible validation errors for invalid intervals, overlaps, bounds, and language", () => {
    const editor = createEditorWithNarration(
      {
        source: ORIGINAL_SOURCE,
        transcript: {
          source: ORIGINAL_SOURCE,
          language: "en",
          cues: [
            {
              id: EmbeddedDataIdSchema.parse("cue000000001"),
              startMs: 1_000,
              endMs: 3_000,
              text: "Existing cue.",
            },
          ],
        },
      },
      5_000,
    );
    renderEditor(editor, 5_000);

    // Invalid interval (end <= start)
    fireEvent.change(screen.getByLabelText("New cue start (ms)"), { target: { value: "4000" } });
    fireEvent.change(screen.getByLabelText("New cue end (ms)"), { target: { value: "3500" } });
    fireEvent.change(screen.getByLabelText("New cue text"), { target: { value: "Reversed" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /after its start time/i,
    );

    // Overlapping interval
    fireEvent.change(screen.getByLabelText("New cue start (ms)"), { target: { value: "2000" } });
    fireEvent.change(screen.getByLabelText("New cue end (ms)"), { target: { value: "4000" } });
    fireEvent.change(screen.getByLabelText("New cue text"), { target: { value: "Overlap" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /overlaps another cue/i,
    );

    // Outside surface duration
    fireEvent.change(screen.getByLabelText("New cue start (ms)"), { target: { value: "4000" } });
    fireEvent.change(screen.getByLabelText("New cue end (ms)"), { target: { value: "6000" } });
    fireEvent.change(screen.getByLabelText("New cue text"), { target: { value: "Too late" } });
    fireEvent.click(screen.getByRole("button", { name: "Add cue" }));
    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /must end by 5000 ms/i,
    );

    // Invalid BCP 47 language
    fireEvent.change(screen.getByLabelText("Transcript language"), {
      target: { value: "invalid language!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set language" }));
    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(/BCP 47/i);

    // Document remained uncorrupted with only the original cue.
    expect(readNarration(editor)?.transcript?.cues).toHaveLength(1);
  });

  it.each(["Confirm for current narration", "Clear transcript"])(
    "keeps focus in the editor after stale repair with %s",
    async (action) => {
      const user = userEvent.setup();
      const editor = createEditorWithNarration(
        {
          source: REPLACED_SOURCE,
          transcript: {
            source: ORIGINAL_SOURCE,
            language: "en",
            cues: [
              {
                id: EmbeddedDataIdSchema.parse("cue000000001"),
                startMs: 0,
                endMs: 2_000,
                text: "Previous audio cue.",
              },
            ],
          },
        },
        6_000,
      );
      const rendered = renderEditor(editor, 6_000);

      expect(screen.getByRole("status").textContent?.replace(/\s+/g, " ").trim()).toMatch(
        /previous narration audio/i,
      );
      expect(screen.getByText("Previous audio cue.")).toBeInTheDocument();

      const button = requirePresent(screen.getAllByRole("button", { name: action })[0]);
      button.focus();
      await user.keyboard("{Enter}");
      rendered.rerenderEditor();

      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("textbox", { name: "Transcript language" })).toHaveFocus();
      expect(readNarration(editor)?.transcript?.cues.length ?? 0).toBe(
        action === "Clear transcript" ? 0 : 1,
      );
      expect(isPresentationNarrationTranscriptStale(requirePresent(readNarration(editor)))).toBe(
        false,
      );
    },
  );
});

function renderEditor(editor: Editor, durationMs: number, onSeek?: (timeMs: number) => void) {
  const renderTree = () => (
    <PresentationTranscriptEditor
      editor={editor}
      surfaceId={SURFACE_ID}
      durationMs={durationMs}
      narration={requirePresent(readNarration(editor))}
      {...(onSeek ? { onSeek } : {})}
    />
  );
  const view = render(renderTree());
  return {
    ...view,
    rerenderEditor: () => view.rerender(renderTree()),
  };
}

function createEditorWithNarration(
  narration: SurfacePresentationNarrationV1,
  durationMs: number,
): Editor {
  const presentation: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [{ surfaceId: SURFACE_ID, durationMs, narration, layerTracks: [], actions: [] }],
  };
  const editor = new Editor({
    extensions: createCourseDocumentAuthoringExtensions({
      editable: true,
      composition: createCoreScaffoldAuthoringComposition(),
    }),
    content: {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: {
            id: "course000001",
            mode: "slideshow",
            presentation,
            surfaceSize: "16x9",
            overflowMode: "fit",
          },
          content: [
            { type: "courseSection", attrs: { id: "section00001", title: "Presentation" } },
            slideCoverSurfaceDefinition.createSurface({ surfaceId: SURFACE_ID }),
          ],
        },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function readNarration(editor: Editor): SurfacePresentationNarrationV1 | null {
  const value: unknown = editor.getJSON().content?.[0]?.attrs?.["presentation"];
  const presentation = value == null ? null : PresentationConfigurationV1Schema.parse(value);
  return (
    presentation?.surfaces.find((surface) => surface.surfaceId === SURFACE_ID)?.narration ?? null
  );
}
