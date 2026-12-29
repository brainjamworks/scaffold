// @vitest-environment happy-dom

import {
  parseAssessmentFixtureDocument,
  readFixtureRecord,
} from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { PointerEventsCheckLevel } from "@testing-library/user-event";
import { Editor, type JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import UniqueID from "@tiptap/extension-unique-id";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory } from "@tiptap/pm/history";
import { McqSettingsSchema, type McqChoiceLayout } from "@scaffold/contracts";
import { Result } from "better-result";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  canonicalizeAuthoringDocument,
  documentCapabilityLookupsFromCapabilities,
} from "@/document/model/establishment";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type {
  ArtifactSavePayload,
  LearnerPublicationPort,
  MediaListItem,
  MediaPort,
  MediaUploadResult,
} from "@/host/ports";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { McqAuthoringExtension } from "@/editor/blocks/assessment/mcq/mcq-authoring-extension";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { MoveContainedBeforeTarget } from "@/editor/movement/model/movement-intents";
import { resolveMovementNodeContext } from "@/editor/movement/model/movement-policy";
import { ContainedMovementTarget } from "@/editor/movement/model/movement-target";
import { applyContainedMovementIntent } from "@/editor/movement/prosemirror/commands";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";

import { AssessmentActionsGroupNode } from "./assessment-actions-group";
import { AssessmentChoicesGroupNode } from "./assessment-choices-group";
import { AssessmentHintNode } from "./assessment-hint";
import { AssessmentHintsGroupNode } from "./assessment-hints-group";
import { AssessmentInstructionsNode } from "./assessment-instructions";
import { AssessmentPromptNode } from "./assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "./assessment-summary-feedback";
import { AssessmentTitleNode } from "./assessment-title";
import { SelectableChoiceBodyNode, setSelectableChoiceMedia } from "./selectable-choice";
import { SelectableChoiceAuthoringNode } from "./selectable-choice-authoring";

const app = createScaffoldApplication();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setupUser() {
  // Radix Dialog/RemoveScroll applies pointer-events CSS rules that happy-dom does not evaluate.
  return userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
}

async function settleAuthoringEntryImport() {
  // The entry loads the real editor in an effect. Flush that import and its React
  // update before querying choice controls so a cold module graph has time to load.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

function captureMountedEditors(): Editor[] {
  const editors: Editor[] = [];
  const originalMount = Reflect.get(Editor.prototype, "mount") as Editor["mount"];
  vi.spyOn(Editor.prototype, "mount").mockImplementation(function (this: Editor, ...args) {
    editors.push(this);
    return originalMount.apply(this, args);
  });
  return editors;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function createVisualMcqBlock(
  options: {
    blockId?: string;
    choiceLayout?: McqChoiceLayout;
    choices?: Array<{
      id: string;
      text?: string;
      media?:
        | { mode: "external"; src: string; alt?: string }
        | { mode: "managed"; mediaId: string; alt?: string }
        | null;
    }>;
  } = {},
): JSONContent {
  const choices = options.choices ?? [
    { id: "choice_v0001", text: "Alpha", media: null },
    { id: "choice_v0002", text: "Beta", media: null },
  ];
  return {
    type: "mcq",
    attrs: {
      id: options.blockId ?? "mcq___vis001",
      settings: McqSettingsSchema.parse({
        choiceLayout: options.choiceLayout ?? "visual-cards",
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
      }),
      assessment: {
        correctOptionId: choices[0]?.id ?? null,
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: "title_v00001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "tpara_v00001" },
            content: [{ type: "text", text: "Visual single choice" }],
          },
        ],
      },
      {
        type: "assessment_instructions",
        attrs: { id: "instr_v00001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ipara_v00001" },
            content: [{ type: "text", text: "Choose one" }],
          },
        ],
      },
      {
        type: "assessment_prompt",
        attrs: { id: "prmpt_v00001" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ppara_v00001" },
            content: [{ type: "text", text: "Pick the matching image." }],
          },
        ],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: "group_v00001" },
        content: choices.map((choice, index) => ({
          type: "selectable_choice",
          attrs: {
            id: choice.id,
            ...(choice.media !== undefined ? { media: choice.media } : {}),
          },
          content: [
            {
              type: "selectable_choice_body",
              attrs: { id: `cbody_v0000${index + 1}` },
              content: [
                choice.text
                  ? {
                      type: "paragraph",
                      attrs: { id: `cpara_v0000${index + 1}` },
                      content: [{ type: "text", text: choice.text }],
                    }
                  : { type: "paragraph", attrs: { id: `cpara_v0000${index + 1}` } },
              ],
            },
          ],
        })),
      },
      {
        type: "assessment_actions_group",
        attrs: { id: "actns_v00001" },
        content: [
          { type: "assessment_hints_group", attrs: { id: "hints_v00001" } },
          { type: "assessment_summary_feedback", attrs: { id: "sfbck_v00001" } },
        ],
      },
    ],
  };
}

function wrapInPageDocument(blocks: JSONContent[], surfaceId = "surfaceVis01"): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Missing page surface");
  surface.content = blocks;
  return doc;
}

function makeAuthoringEditor(content: JSONContent, includeHistory = true) {
  return new Editor({
    editable: true,
    extensions: [
      StarterKit.configure({ undoRedo: includeHistory ? {} : false, paragraph: false }),
      createScaffoldCapabilitiesStorageExtension(app.capabilities),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([mcqBlockDefinition.nodeType]),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      AssessmentChoicesGroupNode,
      AssessmentActionsGroupNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      SelectableChoiceBodyNode,
      SelectableChoiceAuthoringNode,
      McqAuthoringExtension,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
    ],
    content,
  });
}

function findChoiceById(editor: Editor, choiceId: string) {
  let found: { pos: number; media: unknown; id: string } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "selectable_choice" && node.attrs["id"] === choiceId) {
      found = { pos, media: node.attrs["media"], id: String(node.attrs["id"]) };
      return false;
    }
    return true;
  });
  return found as { pos: number; media: unknown; id: string } | null;
}

function setMcqLayout(editor: Editor, choiceLayout: McqChoiceLayout) {
  let target: { pos: number; node: ProseMirrorNode } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "mcq") {
      target = { pos, node };
      return false;
    }
    return true;
  });
  if (!target) throw new Error("Missing mcq node");
  const { pos: mcqPos, node: mcqNode } = target as { pos: number; node: ProseMirrorNode };
  const currentSettings = McqSettingsSchema.parse(mcqNode.attrs["settings"] ?? {});
  act(() => {
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(mcqPos, null, {
        ...mcqNode.attrs,
        settings: McqSettingsSchema.parse({
          ...currentSettings,
          choiceLayout,
        }),
      }),
    );
  });
}

function containedTarget(editor: Editor, pos: number): ContainedMovementTarget {
  const context = resolveMovementNodeContext(editor.state.doc, pos);
  if (!context) throw new Error(`No movement context at ${pos}`);
  return new ContainedMovementTarget(context, {
    bottom: 100,
    height: 80,
    left: 20,
    right: 420,
    top: 20,
    width: 400,
  });
}

function createLearnerPublicationPort(): LearnerPublicationPort {
  return {
    getStatus: vi.fn(async () =>
      Result.ok({
        currentArtifactRevision: "rev-1",
        publishedArtifactRevision: null,
        publishedAt: null,
      }),
    ),
    publish: vi.fn(),
  };
}

function readChoiceMediaFromSavedDoc(doc: JSONContent, choiceId: string): unknown {
  const surface = doc.content?.[0]?.content?.[0];
  const mcq = surface?.content?.find((node) => node.type === "mcq");
  const group = mcq?.content?.find((node) => node.type === "assessment_choices_group");
  const choice = group?.content?.find((node) => node.attrs?.["id"] === choiceId);
  return choice?.attrs?.["media"];
}

describe("Visual MCQ authoring blockers and lifecycle invariants", () => {
  it("ScaffoldAuthoringEntry: invalidates a pending upload on visual-cards -> list switch and never spontaneously reopens on return", async () => {
    const user = setupUser();
    const mountedEditors = captureMountedEditors();
    const pendingUpload = deferred<MediaUploadResult>();
    const savedPayloads: ArtifactSavePayload[] = [];
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      upload: vi.fn(() => pendingUpload.promise),
    };
    const services = {
      artifactCreation: { createArtifactMetadata: vi.fn() },
      artifactPersistence: {
        saveArtifact: vi.fn(async (payload: ArtifactSavePayload) => {
          savedPayloads.push(payload);
          return Result.ok({ artifactRevision: `rev-${savedPayloads.length}` });
        }),
      },
      learnerPublication: createLearnerPublicationPort(),
      media: mediaPort,
    };

    const initialArtifact = {
      id: "artifact-layout-switch",
      mode: "page" as const,
      title: "Visual MCQ layout switch",
      content: wrapInPageDocument([
        createVisualMcqBlock({
          choiceLayout: "visual-cards",
          choices: [
            { id: "choice_ls001", text: "First option", media: null },
            { id: "choice_ls002", text: "Second option", media: null },
          ],
        }),
      ]),
    };

    render(
      <ScaffoldAuthoringEntry
        application={app}
        artifact={initialArtifact}
        services={services}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save document
            </button>
          ),
        })}
      />,
    );

    await settleAuthoringEntryImport();
    const addImageButton = await screen.findByRole("button", {
      name: "Add image for First option",
    });
    const liveEditor = mountedEditors.at(-1);
    expect(liveEditor).toBeDefined();

    await user.click(addImageButton);

    const dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    const fileInput = within(dialog).getByLabelText("Choose image");
    const uploadFile = new File(["png-bytes"], "diagram.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [uploadFile] } });

    await waitFor(() => {
      expect(mediaPort.upload).toHaveBeenCalledTimes(1);
    });

    // Switch choice layout from visual-cards -> list while the upload is still in flight.
    setMcqLayout(requirePresent(liveEditor), "list");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add choice image" })).toBeNull();
      expect(document.querySelector('[data-mcq-choice-layout="list"]')).not.toBeNull();
    });

    // Late upload settlement MUST be ignored (no orphaned media mutation).
    await act(async () => {
      pendingUpload.resolve({
        id: "orphaned-upload-id",
        url: "https://cdn.example.test/orphaned-upload-id.png",
        mediaType: "image",
        fileName: "diagram.png",
        mimeType: "image/png",
        size: uploadFile.size,
      });
      await pendingUpload.promise;
    });

    expect(findChoiceById(requirePresent(liveEditor), "choice_ls001")?.media).toBeNull();

    // Returning to visual-cards MUST NOT spontaneously reopen the picker.
    setMcqLayout(requirePresent(liveEditor), "visual-cards");
    await waitFor(() => {
      expect(document.querySelector('[data-mcq-choice-layout="visual-cards"]')).not.toBeNull();
      expect(
        screen.getByRole("button", { name: "Add image for First option" }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("dialog", { name: "Add choice image" })).toBeNull();

    // Save through ScaffoldAuthoringEntry and verify persisted document keeps media: null.
    await user.click(screen.getByRole("button", { name: "Save document" }));
    await waitFor(() => expect(savedPayloads.length).toBeGreaterThanOrEqual(1));
    expect(
      readChoiceMediaFromSavedDoc(
        requirePresent(savedPayloads.at(-1)).artifact.content,
        "choice_ls001",
      ),
    ).toBeNull();
  });

  it("ScaffoldAuthoringEntry: invalidates a pending upload on document switch even when the next document reuses the same choice ID", async () => {
    const user = setupUser();
    const pendingUpload = deferred<MediaUploadResult>();
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      upload: vi.fn(() => pendingUpload.promise),
    };
    const services = {
      artifactCreation: { createArtifactMetadata: vi.fn() },
      artifactPersistence: {
        saveArtifact: vi.fn(async () => Result.ok({ artifactRevision: "rev-1" })),
      },
      learnerPublication: createLearnerPublicationPort(),
      media: mediaPort,
    };

    const docA = {
      id: "artifact-doc-a",
      mode: "page" as const,
      title: "Document A",
      content: wrapInPageDocument(
        [
          createVisualMcqBlock({
            blockId: "mcq___docA01",
            choices: [
              { id: "choice_same1", text: "Doc A choice", media: null },
              { id: "choice_other", text: "Doc A second", media: null },
            ],
          }),
        ],
        "surfaceDocA1",
      ),
    };

    const docB = {
      id: "artifact-doc-b",
      mode: "page" as const,
      title: "Document B",
      content: wrapInPageDocument(
        [
          createVisualMcqBlock({
            blockId: "mcq___docB01",
            choices: [
              { id: "choice_same1", text: "Doc B choice", media: null },
              { id: "choice_other", text: "Doc B second", media: null },
            ],
          }),
        ],
        "surfaceDocB1",
      ),
    };

    const view = render(
      <ScaffoldAuthoringEntry application={app} artifact={docA} services={services} />,
    );

    await settleAuthoringEntryImport();
    await user.click(await screen.findByRole("button", { name: "Add image for Doc A choice" }));
    const dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    const file = new File(["img"], "doc-a.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(mediaPort.upload).toHaveBeenCalledTimes(1));

    // Switch to Document B while Document A's upload is still pending.
    view.rerender(<ScaffoldAuthoringEntry application={app} artifact={docB} services={services} />);

    await screen.findByRole("button", { name: "Add image for Doc B choice" });
    expect(screen.queryByRole("dialog", { name: "Add choice image" })).toBeNull();

    // Settle Document A's upload after switching to Document B -> must NOT mutate Document B.
    await act(async () => {
      pendingUpload.resolve({
        id: "doc-a-upload-id",
        url: "https://cdn.example.test/doc-a-upload-id.png",
        mediaType: "image",
        fileName: "doc-a.png",
        mimeType: "image/png",
        size: file.size,
      });
      await pendingUpload.promise;
    });

    expect(screen.queryByRole("dialog", { name: "Add choice image" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add image for Doc B choice" })).toBeInTheDocument();
    expect(document.querySelector('[data-choice-id="choice_same1"] img')).toBeNull();
  });

  it("prevents stale upload and setSelectableChoiceMedia from corrupting a replacement choice at the same position", async () => {
    const user = setupUser();
    const pendingUpload = deferred<MediaUploadResult>();
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      upload: vi.fn(() => pendingUpload.promise),
    };

    const editor = makeAuthoringEditor({
      type: "doc",
      content: [
        createVisualMcqBlock({
          choices: [
            { id: "choice_old01", text: "Original choice", media: null },
            { id: "choice_keep2", text: "Second choice", media: null },
          ],
        }),
      ],
    });

    render(
      <ScaffoldServicesProvider ports={{ media: mediaPort }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    const originalChoice = requirePresent(findChoiceById(editor, "choice_old01"));
    expect(originalChoice).not.toBeNull();

    await user.click(await screen.findByRole("button", { name: "Add image for Original choice" }));
    const dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    const file = new File(["img"], "stale.png", { type: "image/png" });
    fireEvent.change(within(dialog).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(mediaPort.upload).toHaveBeenCalledTimes(1));

    // Replace choice_old01 at the exact same position with a different choice ID.
    const oldNode = requirePresent(editor.state.doc.nodeAt(originalChoice.pos));
    const replacementNode = editor.schema.nodeFromJSON({
      type: "selectable_choice",
      attrs: { id: "choice_new01", media: null },
      content: [
        {
          type: "selectable_choice_body",
          attrs: { id: "cbody_new001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "cpara_new001" },
              content: [{ type: "text", text: "Replacement choice" }],
            },
          ],
        },
      ],
    });
    act(() => {
      editor.view.dispatch(
        editor.state.tr.replaceWith(
          originalChoice.pos,
          originalChoice.pos + oldNode.nodeSize,
          replacementNode,
        ),
      );
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add choice image" })).toBeNull();
    });

    await act(async () => {
      pendingUpload.resolve({
        id: "stale-upload-for-old",
        url: "https://cdn.example.test/stale-upload-for-old.png",
        mediaType: "image",
        fileName: "stale.png",
        mimeType: "image/png",
        size: file.size,
      });
      await pendingUpload.promise;
    });

    const replacementAfterUpload = requirePresent(findChoiceById(editor, "choice_new01"));
    expect(replacementAfterUpload.pos).toBe(originalChoice.pos);
    expect(replacementAfterUpload.media).toBeNull();

    // Direct setSelectableChoiceMedia with mismatched expectedChoiceId must reject.
    expect(
      setSelectableChoiceMedia(
        editor,
        replacementAfterUpload.pos,
        { mode: "managed", mediaId: "wrong-id-target", alt: "Should not apply" },
        { expectedChoiceId: "choice_old01" },
      ),
    ).toBe(false);
    expect(findChoiceById(editor, "choice_new01")?.media).toBeNull();

    // Matching expectedChoiceId succeeds and media: null stays JSON-safe.
    expect(
      setSelectableChoiceMedia(
        editor,
        replacementAfterUpload.pos,
        { mode: "managed", mediaId: "valid-target", alt: "Valid alt" },
        { expectedChoiceId: "choice_new01" },
      ),
    ).toBe(true);
    expect(findChoiceById(editor, "choice_new01")?.media).toEqual({
      mode: "managed",
      mediaId: "valid-target",
      alt: "Valid alt",
    });

    expect(
      setSelectableChoiceMedia(editor, replacementAfterUpload.pos, null, {
        expectedChoiceId: "choice_new01",
      }),
    ).toBe(true);
    expect(findChoiceById(editor, "choice_new01")?.media).toBeNull();

    editor.destroy();
  });

  it("invalidates pending upload on modal close, target deletion, and same-editor setContent document replacement", async () => {
    const user = setupUser();
    const upload1 = deferred<MediaUploadResult>();
    const upload2 = deferred<MediaUploadResult>();
    const upload3 = deferred<MediaUploadResult>();
    const uploadMock = vi
      .fn<MediaPort["upload"]>()
      .mockImplementationOnce(() => upload1.promise)
      .mockImplementationOnce(() => upload2.promise)
      .mockImplementationOnce(() => upload3.promise);
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      upload: uploadMock,
    };

    const editor = makeAuthoringEditor({
      type: "doc",
      content: [
        createVisualMcqBlock({
          choices: [
            { id: "choice_c0001", text: "Choice One", media: null },
            { id: "choice_c0002", text: "Choice Two", media: null },
          ],
        }),
      ],
    });

    render(
      <ScaffoldServicesProvider ports={{ media: mediaPort }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    const file = new File(["img"], "pic.png", { type: "image/png" });

    // 1. Modal close via Cancel invalidates pending upload.
    await user.click(await screen.findByRole("button", { name: "Add image for Choice One" }));
    let dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    fireEvent.change(within(dialog).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      upload1.resolve({
        id: "cancelled-upload",
        url: "https://cdn.example.test/cancelled-upload.png",
        mediaType: "image",
        fileName: "pic.png",
        mimeType: "image/png",
        size: file.size,
      });
      await upload1.promise;
    });
    expect(findChoiceById(editor, "choice_c0001")?.media).toBeNull();

    // 2. Target deletion invalidates pending upload.
    await user.click(screen.getByRole("button", { name: "Add image for Choice Two" }));
    dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    fireEvent.change(within(dialog).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2));

    const choiceTwo = requirePresent(findChoiceById(editor, "choice_c0002"));
    const choiceTwoNode = requirePresent(editor.state.doc.nodeAt(choiceTwo.pos));
    act(() => {
      editor.view.dispatch(
        editor.state.tr.delete(choiceTwo.pos, choiceTwo.pos + choiceTwoNode.nodeSize),
      );
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      upload2.resolve({
        id: "deleted-target-upload",
        url: "https://cdn.example.test/deleted-target-upload.png",
        mediaType: "image",
        fileName: "pic.png",
        mimeType: "image/png",
        size: file.size,
      });
      await upload2.promise;
    });
    expect(findChoiceById(editor, "choice_c0001")?.media).toBeNull();
    expect(findChoiceById(editor, "choice_c0002")).toBeNull();

    // 3. Full document replacement via setContent on the same editor invalidates pending upload.
    await user.click(screen.getByRole("button", { name: "Add image for Choice One" }));
    dialog = await screen.findByRole("dialog", { name: "Add choice image" });
    fireEvent.change(within(dialog).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(3));

    act(() => {
      editor.commands.setContent({
        type: "doc",
        content: [
          createVisualMcqBlock({
            blockId: "mcq___vis001",
            choices: [{ id: "choice_c0001", text: "Reloaded Choice One", media: null }],
          }),
        ],
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => {
      upload3.resolve({
        id: "post-setcontent-upload",
        url: "https://cdn.example.test/post-setcontent-upload.png",
        mediaType: "image",
        fileName: "pic.png",
        mimeType: "image/png",
        size: file.size,
      });
      await upload3.promise;
    });
    expect(findChoiceById(editor, "choice_c0001")?.media).toBeNull();

    editor.destroy();
  });

  it("preserves legitimate reorder: protects shifted siblings from stale commits, resolves shifted live positions, and edits reordered choices cleanly", async () => {
    const user = setupUser();
    const uploadForShiftedPos = deferred<MediaUploadResult>();
    const uploadAfterReorder = deferred<MediaUploadResult>();
    const uploadMock = vi
      .fn<MediaPort["upload"]>()
      .mockImplementationOnce(() => uploadForShiftedPos.promise)
      .mockImplementationOnce(() => uploadAfterReorder.promise);
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      upload: uploadMock,
    };

    const editor = makeAuthoringEditor({
      type: "doc",
      content: [
        createVisualMcqBlock({
          choices: [
            {
              id: "choice_r0001",
              text: "First",
              media: {
                mode: "external",
                src: "https://cdn.example.test/first.png",
                alt: "First img",
              },
            },
            { id: "choice_r0002", text: "Second", media: null },
            { id: "choice_r0003", text: "Third", media: null },
          ],
        }),
      ],
    });

    render(
      <ScaffoldServicesProvider ports={{ media: mediaPort }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    // 1. Insert content before the MCQ so choice_r0002's live position shifts while its identity & NodeView stay intact.
    const posBeforeShift = requirePresent(findChoiceById(editor, "choice_r0002")).pos;
    await user.click(await screen.findByRole("button", { name: "Add image for Second" }));
    const dialog1 = await screen.findByRole("dialog", { name: "Add choice image" });
    const file = new File(["img"], "second.png", { type: "image/png" });
    fireEvent.change(within(dialog1).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1));

    // Edit text of First choice (grows its nodeSize -> shifts choice_r0002's live pos forward without changing identity).
    const posFirstBefore = requirePresent(findChoiceById(editor, "choice_r0001")).pos;
    act(() => {
      editor.view.dispatch(
        editor.state.tr.insertText(" with extra label text", posFirstBefore + 3),
      );
    });
    const posAfterShift = requirePresent(findChoiceById(editor, "choice_r0002")).pos;
    expect(posAfterShift).toBeGreaterThan(posBeforeShift);

    await act(async () => {
      uploadForShiftedPos.resolve({
        id: "second-choice-img",
        url: "https://cdn.example.test/second-choice-img.png",
        mediaType: "image",
        fileName: "second.png",
        mimeType: "image/png",
        size: file.size,
      });
      await uploadForShiftedPos.promise;
    });

    expect(findChoiceById(editor, "choice_r0002")?.media).toEqual({
      mode: "managed",
      mediaId: "second-choice-img",
    });

    // 2. Legitimate choice reorder: move Third before First -> [Third, First, Second].
    const posFirst = requirePresent(findChoiceById(editor, "choice_r0001")).pos;
    const posThird = requirePresent(findChoiceById(editor, "choice_r0003")).pos;
    act(() => {
      expect(
        applyContainedMovementIntent(
          editor,
          posThird,
          new MoveContainedBeforeTarget(containedTarget(editor, posFirst)),
        ),
      ).toBe(true);
    });

    // Verify order, preserved media/alt, and stale-pos protection on setSelectableChoiceMedia.
    const reorderedIds: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "selectable_choice") reorderedIds.push(String(node.attrs["id"]));
      return true;
    });
    expect(reorderedIds).toEqual(["choice_r0003", "choice_r0001", "choice_r0002"]);
    expect(findChoiceById(editor, "choice_r0001")?.media).toEqual({
      mode: "external",
      src: "https://cdn.example.test/first.png",
      alt: "First img",
    });
    expect(findChoiceById(editor, "choice_r0002")?.media).toEqual({
      mode: "managed",
      mediaId: "second-choice-img",
    });
    expect(
      setSelectableChoiceMedia(
        editor,
        requirePresent(findChoiceById(editor, "choice_r0003")).pos,
        { mode: "managed", mediaId: "stale-pos-attempt" },
        { expectedChoiceId: "choice_r0001" },
      ),
    ).toBe(false);

    // Editing media on the newly reordered Third choice works via real picker.
    await user.click(screen.getByRole("button", { name: "Add image for Third" }));
    const dialog2 = await screen.findByRole("dialog", { name: "Add choice image" });
    fireEvent.change(within(dialog2).getByLabelText("Choose image"), { target: { files: [file] } });
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      uploadAfterReorder.resolve({
        id: "third-choice-img",
        url: "https://cdn.example.test/third-choice-img.png",
        mediaType: "image",
        fileName: "second.png",
        mimeType: "image/png",
        size: file.size,
      });
      await uploadAfterReorder.promise;
    });
    expect(findChoiceById(editor, "choice_r0003")?.media).toEqual({
      mode: "managed",
      mediaId: "third-choice-img",
    });

    editor.destroy();
  });

  it("preserves prior alt on blank-alt replace, supports deliberate alt editing/clearing, uses alt for image-only labels, undo, and JSON-safe save/reopen", async () => {
    const user = setupUser();
    const libraryItems: MediaListItem[] = [
      {
        id: "lib-img-1",
        url: "https://cdn.example.test/lib-img-1.png",
        mediaType: "image",
        fileName: "parallel.png",
        mimeType: "image/png",
        size: 1024,
      },
      {
        id: "lib-img-2",
        url: "https://cdn.example.test/lib-img-2.png",
        mediaType: "image",
        fileName: "series.png",
        mimeType: "image/png",
        size: 2048,
      },
    ];
    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => `https://cdn.example.test/${mediaId}.png`),
      list: vi.fn(async () => libraryItems),
      upload: vi.fn(async (file, meta) => ({
        id: "uploaded-img",
        url: "https://cdn.example.test/uploaded-img.png",
        mediaType: meta.mediaType,
        fileName: file.name,
        mimeType: file.type,
        size: file.size,
      })),
    };

    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({
        composition: app.authoring,
      }),
    );
    const initialDoc = wrapInPageDocument([
      createVisualMcqBlock({
        choices: [
          {
            id: "choice_img01",
            // Image-only choice: no visible prose text.
            media: {
              mode: "external",
              src: "https://cdn.example.test/original.png",
              alt: "Original circuit diagram",
            },
          },
          {
            id: "choice_txt02",
            text: "Text choice",
            media: null,
          },
        ],
      }),
    ]);

    const editor = new Editor({
      editable: true,
      extensions: [...authoringEnv.extensions],
      content: initialDoc,
    });

    render(
      <ScaffoldServicesProvider ports={{ media: mediaPort }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    // 1. Image-only authoring labels use media.alt.
    expect(
      await screen.findByRole("button", {
        name: "Toggle whether Original circuit diagram is correct",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit alt text for Original circuit diagram" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Replace image for Original circuit diagram" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove image for Original circuit diagram" }),
    ).toBeInTheDocument();

    // 2. Replace image leaving picker Alt text blank -> MUST preserve prior alt.
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    await user.click(
      screen.getByRole("button", { name: "Replace image for Original circuit diagram" }),
    );
    const replaceDialog1 = await screen.findByRole("dialog", { name: "Replace choice image" });
    await user.click(
      await within(replaceDialog1).findByRole("button", { name: "Choose image: parallel.png" }),
    );

    await waitFor(() => {
      expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
        mode: "managed",
        mediaId: "lib-img-1",
        alt: "Original circuit diagram",
      });
    });

    // 3. Replace image providing explicit Alt text -> overrides with new alt and updates labels.
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    await user.click(
      screen.getByRole("button", { name: "Replace image for Original circuit diagram" }),
    );
    const replaceDialog2 = await screen.findByRole("dialog", { name: "Replace choice image" });
    await user.type(within(replaceDialog2).getByLabelText("Alt text"), "Series schematic");
    await user.click(
      await within(replaceDialog2).findByRole("button", { name: "Choose image: series.png" }),
    );

    await waitFor(() => {
      expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
        mode: "managed",
        mediaId: "lib-img-2",
        alt: "Series schematic",
      });
    });
    expect(
      screen.getByRole("button", { name: "Toggle whether Series schematic is correct" }),
    ).toBeInTheDocument();

    // 4. Edit alt text after selection via accessible Alt text popover + Undo/Redo.
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    await user.click(screen.getByRole("button", { name: "Edit alt text for Series schematic" }));
    const altInput = await screen.findByLabelText("Image alt text");
    expect(altInput).toHaveValue("Series schematic");
    await user.clear(altInput);
    await user.type(altInput, "Updated parallel schematic");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
        mode: "managed",
        mediaId: "lib-img-2",
        alt: "Updated parallel schematic",
      });
    });
    expect(
      screen.getByRole("button", {
        name: "Toggle whether Updated parallel schematic is correct",
      }),
    ).toBeInTheDocument();

    act(() => {
      expect(editor.commands.undo()).toBe(true);
    });
    expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
      mode: "managed",
      mediaId: "lib-img-2",
      alt: "Series schematic",
    });

    act(() => {
      expect(editor.commands.redo()).toBe(true);
    });
    expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
      mode: "managed",
      mediaId: "lib-img-2",
      alt: "Updated parallel schematic",
    });

    // 5. Deliberately clear alt text -> alt is removed cleanly and labels fall back to choice 1.
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    await user.click(
      screen.getByRole("button", { name: "Edit alt text for Updated parallel schematic" }),
    );
    await user.click(await screen.findByRole("button", { name: "Clear alt text" }));

    await waitFor(() => {
      const clearedMedia = readFixtureRecord(findChoiceById(editor, "choice_img01")?.media);
      expect(clearedMedia).toEqual({ mode: "managed", mediaId: "lib-img-2" });
      expect("alt" in clearedMedia).toBe(false);
    });
    expect(
      screen.getByRole("button", { name: "Toggle whether choice 1 is correct" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit alt text for choice 1" })).toBeInTheDocument();

    // Save/reopen round-trip with cleared alt and media: null on choice 2.
    const rawDocAfterClear = editor.getJSON() as JSONContent;
    const lookups = documentCapabilityLookupsFromCapabilities(app.capabilities);
    const canonicalAfterClear = canonicalizeAuthoringDocument({
      workingDocument: rawDocAfterClear,
      capabilities: lookups,
      authoringSchema: editor.schema,
    });
    expect(canonicalAfterClear.status).toBe("ready");
    const preparedAfterClear = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(rawDocAfterClear),
      {
        capabilities: lookups,
        authoringSchema: editor.schema,
      },
    );
    expect(preparedAfterClear.isOk()).toBe(true);

    const reopenedAfterClear = parseAssessmentFixtureDocument(JSON.stringify(rawDocAfterClear));
    expect(readChoiceMediaFromSavedDoc(reopenedAfterClear, "choice_img01")).toEqual({
      mode: "managed",
      mediaId: "lib-img-2",
    });
    expect(readChoiceMediaFromSavedDoc(reopenedAfterClear, "choice_txt02")).toBeNull();

    // 6. Remove image -> JSON-safe media: null (and Undo restores image).
    act(() => {
      editor.view.dispatch(closeHistory(editor.state.tr));
    });
    await user.click(screen.getByRole("button", { name: "Remove image for choice 1" }));
    await waitFor(() => {
      expect(findChoiceById(editor, "choice_img01")?.media).toBeNull();
    });

    const rawDocAfterRemove = editor.getJSON() as JSONContent;
    expect(readChoiceMediaFromSavedDoc(rawDocAfterRemove, "choice_img01")).toBeNull();
    const canonicalAfterRemove = canonicalizeAuthoringDocument({
      workingDocument: rawDocAfterRemove,
      capabilities: lookups,
      authoringSchema: editor.schema,
    });
    expect(canonicalAfterRemove.status).toBe("ready");

    act(() => {
      expect(editor.commands.undo()).toBe(true);
    });
    expect(findChoiceById(editor, "choice_img01")?.media).toEqual({
      mode: "managed",
      mediaId: "lib-img-2",
    });

    editor.destroy();
  });
});
