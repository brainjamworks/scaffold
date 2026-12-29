// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  ScaffoldDocumentContentSchema,
  type SurfacePresentationNarrationV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { closeHistory, redo, undo } from "@tiptap/pm/history";
import { Selection } from "@tiptap/pm/state";
import { expect, it, vi } from "vite-plus/test";

import { createArtifactSavePayload } from "@/authoring/publication/artifact-save-bundle";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import {
  createCourseDocumentAuthoringExtensions,
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "@/document/authoring/structural-clipboard";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { confirmPresentationNarrationTranscriptForCurrentSource } from "@/editor/presentation/model";
import { duplicateSurface } from "@/editor/surfaces/authoring/commands/surface-document-commands";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideCoverSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-cover";
import { resolvePresentationTranscriptState } from "@/presentation/model";

import { attachPresentationSurfaceNarration } from "./presentation-narration-attachment";

const surfaceId = EmbeddedNodeIdSchema.parse("slide_000001");
const first = { mode: "external", src: "https://example.test/earlier.mp3" } as const;
const replacement = { mode: "external", src: "https://example.test/replacement.mp3" } as const;
const transcript: NonNullable<SurfacePresentationNarrationV1["transcript"]> = {
  source: first,
  language: "en-GB",
  cues: [
    {
      id: EmbeddedDataIdSchema.parse("cue000000001"),
      startMs: 300,
      endMs: 1200,
      text: "An author-entered cue.",
    },
  ],
};
const current = { source: first, transcript };
const stale = { source: replacement, transcript };

function identifyChildren(node: JSONContent): JSONContent {
  if (node.type === "text") return node;
  return {
    ...node,
    attrs: { ...node.attrs, id: node.attrs?.id ?? createEmbeddedNodeId() },
    ...(node.content ? { content: node.content.map(identifyChildren) } : {}),
  };
}

function makeEditor({
  narration = current,
  content,
  surface = slideCoverSurfaceDefinition.createSurface({ surfaceId }),
}: {
  narration?: SurfacePresentationNarrationV1;
  content?: JSONContent;
  surface?: JSONContent;
} = {}) {
  return new Editor({
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: createCoreScaffoldAuthoringComposition(),
      }),
      UndoRedo,
    ],
    content:
      content ??
      fixtureCourseDocument({
        mode: "slideshow",
        surfaces: [identifyChildren(surface)],
        attrs: {
          presentation: {
            schemaVersion: 1,
            autoAdvance: false,
            allowPrevious: true,
            surfaces: [{ surfaceId, durationMs: 5000, layerTracks: [], actions: [], narration }],
          },
        },
      }),
  });
}

function readTimelines(content: JSONContent) {
  return PresentationConfigurationV1Schema.parse(content.content?.[0]?.attrs?.presentation)
    .surfaces;
}

it.each([
  { label: "current", narration: current },
  { label: "stale", narration: stale },
])(
  "Duplicate Surface gives the copy an empty Timeline and preserves the $label original through history",
  ({ narration }) => {
    const editor = makeEditor({ narration });
    try {
      expect(duplicateSurface(editor, surfaceId)).toBe(true);
      const [original, copy] = readTimelines(editor.getJSON());
      expect(original?.narration).toEqual(narration);
      if (!copy) throw new Error("Missing duplicated Timeline");
      expect(copy.surfaceId).not.toBe(surfaceId);
      expect(copy).toEqual({
        surfaceId: copy.surfaceId,
        durationMs: 0,
        layerTracks: [],
        actions: [],
      });
      expect(undo(editor.state, editor.view.dispatch)).toBe(true);
      expect(readTimelines(editor.getJSON())).toEqual([original]);
      expect(redo(editor.state, editor.view.dispatch)).toBe(true);
      expect(readTimelines(editor.getJSON())).toEqual([original, copy]);
    } finally {
      editor.destroy();
    }
  },
);

it.each([
  { label: "current", narration: current, expectedStale: false },
  { label: "stale", narration: stale, expectedStale: true },
  { label: "absent", narration: { source: first }, expectedStale: null },
  {
    label: "empty",
    narration: { source: first, transcript: { ...transcript, cues: [] } },
    expectedStale: null,
  },
])(
  "preserves $label transcript data through save, reopen and learner publication",
  ({ narration, expectedStale }) => {
    const editor = makeEditor({ narration });
    const canonicalDocument = editor.getJSON();
    editor.destroy();
    const payload = createArtifactSavePayload({
      artifact: {
        id: "draft",
        title: "Narrated Slide",
        mode: "slideshow",
        content: canonicalDocument,
      },
    });
    const reopened = makeEditor({ content: JSON.parse(JSON.stringify(payload.artifact.content)) });
    try {
      expect(readTimelines(reopened.getJSON())[0]?.narration).toEqual(narration);
      const environment = createCourseDocumentAuthoringEnvironment({
        composition: createCoreScaffoldAuthoringComposition(),
      });
      const { capabilities, schema } = getCourseDocumentAuthoringEnvironmentState(environment);
      const learner = prepareLearnerContent(
        ScaffoldDocumentContentSchema.parse(reopened.getJSON()),
        {
          capabilities,
          authoringSchema: schema,
        },
      );
      if (learner.isErr()) throw new Error(JSON.stringify(learner.error));
      const learnerNarration = readTimelines(learner.value.learnerContent)[0]?.narration;
      expect(learnerNarration).toEqual(narration);
      const state = resolvePresentationTranscriptState(learnerNarration, 400);
      if (expectedStale === null) {
        expect(state).toBeNull();
      } else {
        expect(state).toMatchObject({
          isStale: expectedStale,
          language: transcript.language,
          activeCue: transcript.cues[0],
        });
      }
    } finally {
      reopened.destroy();
    }
  },
);

it("preserves earlier cue binding through replacement history and changes binding only on confirmation", () => {
  const editor = makeEditor();
  try {
    const attached = attachPresentationSurfaceNarration({
      editor,
      surfaceId,
      source: replacement,
      mediaPort: null,
    });
    if (attached.isErr()) throw new Error(JSON.stringify(attached.error));
    attached.value();
    const readNarration = () => readTimelines(editor.getJSON())[0]?.narration;
    expect(readNarration()).toEqual(stale);
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(readNarration()).toEqual(current);
    expect(redo(editor.state, editor.view.dispatch)).toBe(true);
    expect(readNarration()).toEqual(stale);
    editor.view.dispatch(closeHistory(editor.state.tr));
    expect(
      confirmPresentationNarrationTranscriptForCurrentSource({ editor, surfaceId }).isOk(),
    ).toBe(true);
    const confirmed = { source: replacement, transcript: { ...transcript, source: replacement } };
    expect(readNarration()).toEqual(confirmed);
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(readNarration()).toEqual(stale);
    expect(redo(editor.state, editor.view.dispatch)).toBe(true);
    expect(readNarration()).toEqual(confirmed);
  } finally {
    editor.destroy();
  }
});

it("Copy Slide and paste retain embedded Audio while the pasted Slide gets an empty Timeline", () => {
  const audio = {
    mode: "external",
    src: "https://example.test/embedded-audio.mp3",
    title: "Slide audio",
  };
  const audioId = "audio_000001";
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const layer = surface.content?.[1]?.content?.[0];
  if (!layer) throw new Error("Missing Slide content Layer");
  layer.content = [{ type: "audio_block", attrs: { id: audioId, data: audio } }];
  const editor = makeEditor({ narration: stale, surface });
  const previousExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  const clipboard = new DataTransfer();

  function dispatchClipboard(type: "copy" | "paste") {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboard });
    editor.view.dom.dispatchEvent(event);
    return event;
  }

  const execCommand = vi.fn((command: string) => {
    if (command !== "copy") return false;
    return dispatchClipboard("copy").defaultPrevented;
  });
  Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
  document.body.append(editor.view.dom);

  try {
    const course = editor.state.doc.firstChild;
    const node = course?.lastChild;
    if (!course || !node) throw new Error("Missing source Slide");
    const before = editor.getJSON();
    expect(
      editor.commands.copyStructuralRoot({
        node,
        rootKind: "surface",
        readableText: "Surface: Content",
      }),
    ).toBe(true);
    expect(execCommand).toHaveBeenCalledExactlyOnceWith("copy");
    expect(clipboard.types).toContain(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME);
    expect(editor.getJSON()).toEqual(before);

    const slidePosition = 1 + course.content.size - node.nodeSize;
    const caret = Selection.findFrom(editor.state.doc.resolve(slidePosition + 1), 1, true);
    if (!caret) throw new Error("Missing paste caret inside source Slide");
    editor.view.dispatch(editor.state.tr.setSelection(caret));
    expect(dispatchClipboard("paste").defaultPrevented).toBe(true);

    const [original, pasted] = readTimelines(editor.getJSON());
    expect(original?.narration).toEqual(stale);
    if (!pasted) throw new Error("Missing pasted Timeline");
    expect(pasted.surfaceId).not.toBe(surfaceId);
    expect(pasted).toEqual({
      surfaceId: pasted.surfaceId,
      durationMs: 0,
      layerTracks: [],
      actions: [],
    });

    const pastedSlide = editor.state.doc.firstChild?.lastChild;
    expect(pastedSlide?.attrs["id"]).toBe(pasted.surfaceId);
    const pastedAudio: { id: unknown; data: unknown }[] = [];
    pastedSlide?.descendants((child) => {
      if (child.type.name === "audio_block") {
        pastedAudio.push({ id: child.attrs["id"], data: child.attrs["data"] });
      }
    });
    expect(pastedAudio).toHaveLength(1);
    expect(pastedAudio[0]?.data).toEqual(audio);
    expect(EmbeddedNodeIdSchema.parse(pastedAudio[0]?.id)).not.toBe(audioId);
    const afterPaste = editor.getJSON();
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.getJSON()).toEqual(before);
    expect(redo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.getJSON()).toEqual(afterPaste);
  } finally {
    if (previousExecCommand) {
      Object.defineProperty(document, "execCommand", previousExecCommand);
    } else {
      Reflect.deleteProperty(document, "execCommand");
    }
    editor.view.dom.remove();
    editor.destroy();
  }
});
