// @vitest-environment happy-dom
import { requirePresent } from "./require-present.test-helper";

import { Editor, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import StarterKit from "@tiptap/starter-kit";
import { EditorContent } from "@tiptap/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { AssessmentActionsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group";
import { AssessmentHintNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint";
import { AssessmentHintsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group";
import { AssessmentInstructionsNode } from "@/editor/blocks/assessment/shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "@/editor/blocks/assessment/shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback";
import { AssessmentTitleNode } from "@/editor/blocks/assessment/shared/nodes/assessment-title";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";

import { DragDropCanvasDataSchema, type DragDropCanvasData } from "@scaffold/contracts";

import { DragDropAuthoringExtension } from "./drag-drop-authoring-extension";
import { dragDropBlockDefinition } from "./drag-drop-definition";

const TEST_IMAGE_SRC =
  "data:image/gif;base64,R0lGODlhAgABAPAAAP///wAAACH5BAAAAAAALAAAAAACAAEAAAICBAoAOw==";
const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("Drag and Drop authoring adapter", () => {
  it("reloads only media whose identity changes after a marker edit", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_mediaId: string) => TEST_IMAGE_SRC);
    const media = {
      resolve,
      upload: async () => {
        throw new Error("Upload is not used by this marker edit test.");
      },
    };
    const editor = createEditor(authoredDocument());
    render(
      <ScaffoldServicesProvider ports={{ media }}>
        {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />)}
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(resolve).toHaveBeenCalledWith("background-image"));
    await user.click(screen.getByRole("button", { name: "Add marker" }));
    await waitFor(() => expect(canvasDataFrom(editor.getJSON()).markers).toHaveLength(2));

    const currentCanvas = canvasDataFrom(editor.getJSON());
    const [marker, ...rest] = currentCanvas.markers;
    if (!marker) throw new Error("Expected the authored marker.");
    let canvasPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "drag_drop_canvas") canvasPos = pos;
    });
    const updateMarker = (replacement: typeof marker) => {
      editor.view.dispatch(
        editor.state.tr.setNodeAttribute(canvasPos, "data", {
          ...currentCanvas,
          markers: [replacement, ...rest],
        }),
      );
    };
    updateMarker({ ...marker, label: "Greater London" });
    await waitFor(() =>
      expect(canvasDataFrom(editor.getJSON()).markers[0]?.label).toBe("Greater London"),
    );
    await new Promise<void>((done) => requestAnimationFrame(() => done()));

    const callsFor = (id: string) => resolve.mock.calls.filter(([mediaId]) => mediaId === id);
    expect(callsFor("background-image")).toHaveLength(1);
    expect(callsFor("custom-marker-icon")).toHaveLength(1);

    updateMarker({
      ...marker,
      visualOverride: { kind: "custom", source: { mode: "managed", mediaId: "replacement-icon" } },
    });
    await waitFor(() => expect(callsFor("replacement-icon")).toHaveLength(1));
  });

  it("writes the visible default selector and resolves persisted custom icons after reopen", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_mediaId: string) => TEST_IMAGE_SRC);
    const media = {
      resolve,
      upload: async () => {
        throw new Error("Upload is not used by this persisted-media test.");
      },
    };
    const firstEditor = createEditor(authoredDocument());
    const firstRender = render(
      <ScaffoldServicesProvider ports={{ media }}>
        {createAuthoringMovementTestRoot(firstEditor, <EditorContent editor={firstEditor} />)}
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(resolve).toHaveBeenCalledWith("custom-marker-icon"));
    expect(screen.queryByRole("img", { name: "Custom marker icon unavailable" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit markers in expanded workspace" }));
    await user.click(await screen.findByRole("combobox", { name: "Default marker appearance" }));
    await user.click(await screen.findByRole("option", { name: "Check" }));
    await waitFor(() =>
      expect(canvasDataFrom(firstEditor.getJSON()).defaultMarkerVisual).toEqual({
        kind: "preset",
        preset: "check",
      }),
    );
    const saved = firstEditor.getJSON();
    firstRender.unmount();
    firstEditor.destroy();
    editors.splice(editors.indexOf(firstEditor), 1);
    resolve.mockClear();

    const reopenedEditor = createEditor(saved);
    render(
      <ScaffoldServicesProvider ports={{ media }}>
        {createAuthoringMovementTestRoot(reopenedEditor, <EditorContent editor={reopenedEditor} />)}
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(resolve).toHaveBeenCalledWith("custom-marker-icon"));
    expect(screen.queryByRole("img", { name: "Custom marker icon unavailable" })).toBeNull();
  });

  it("mounts a freshly inserted block without throwing", async () => {
    const media = {
      resolve: async () => TEST_IMAGE_SRC,
      upload: async () => {
        throw new Error("Upload is not used by this fresh-insert test.");
      },
    };
    const freshEditor = createEditor({ type: "doc", content: [{ type: "paragraph" }] });
    render(
      <ScaffoldServicesProvider ports={{ media }}>
        {createAuthoringMovementTestRoot(freshEditor, <EditorContent editor={freshEditor} />)}
      </ScaffoldServicesProvider>,
    );

    freshEditor.commands.insertContent(
      requirePresent(dragDropBlockDefinition.insert).content() as JSONContent,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add background image" })).toBeTruthy();
    });
  });
});

function createEditor(content: JSONContent): Editor {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([dragDropBlockDefinition.nodeType]),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      AssessmentActionsGroupNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      DragDropAuthoringExtension,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

function authoredDocument(): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "drag_drop",
        attrs: {
          id: "dragdrop0001",
          settings: {},
          assessment: {
            correctPlacements: [
              {
                markerId: "marker000001",
                geometry: { kind: "circle", centerX: 50, centerY: 50, radius: 5 },
              },
            ],
            feedbackByMarkerId: {},
            summaryFeedback: null,
          },
        },
        content: [
          { type: "assessment_title", content: [{ type: "paragraph" }] },
          { type: "assessment_instructions", content: [{ type: "paragraph" }] },
          { type: "assessment_prompt", content: [{ type: "paragraph" }] },
          {
            type: "drag_drop_canvas",
            attrs: {
              id: "canvas000001",
              data: {
                image: { mode: "managed", mediaId: "background-image", alt: "Map" },
                imageAspectRatio: 2,
                defaultMarkerVisual: { kind: "preset", preset: "dot" },
                markers: [
                  {
                    id: "marker000001",
                    label: "London",
                    visualOverride: {
                      kind: "custom",
                      source: { mode: "managed", mediaId: "custom-marker-icon" },
                    },
                  },
                ],
              },
            },
          },
          {
            type: "assessment_actions_group",
            content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
          },
        ],
      },
    ],
  };
}

function canvasDataFrom(document: JSONContent): DragDropCanvasData {
  const owner = document.content?.find(({ type }) => type === "drag_drop");
  const canvas = owner?.content?.find(({ type }) => type === "drag_drop_canvas");
  const data = canvas?.attrs?.["data"];
  return DragDropCanvasDataSchema.parse(data);
}
