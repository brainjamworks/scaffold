// @vitest-environment happy-dom

import { requirePresent } from "@/document/authoring/testing/require-present";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { TextSelection } from "@tiptap/pm/state";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
} from "@/composition/authoring/create-authoring-composition";
import { createClipboardEvent } from "@/document/authoring/testing/clipboard-events";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "@/document/authoring/structural-clipboard";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { CopyBlock } from "./CopyBlock";

const application = createScaffoldApplication();
const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
  composition: application.authoring,
});
const mountedEditors: Editor[] = [];

afterEach(() => {
  while (mountedEditors.length > 0) {
    const editor = requirePresent(mountedEditors.pop());
    if (!editor.isDestroyed) {
      editor.view.dom.remove();
      editor.destroy();
    }
  }
  Reflect.deleteProperty(document, "execCommand");
  cleanup();
});

function createEditor(content: JSONContent): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: application.authoring,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);
  return editor;
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing "${nodeType}" node.`);
  return found;
}

describe("CopyBlock", () => {
  it("copies a selected Flashcards block locally without mutating source and pastes an independent copy into a destination Flow document", () => {
    const created = createActivityDocumentContent({
      authoringEnvironment,
      blockActionIds: ["flashcard", "mcq"],
    });
    if (created.isErr()) throw new Error(created.error.reason);

    const sourceEditor = createEditor(created.value);
    const flashcardPos = findFirstPos(sourceEditor, "flashcard");
    const sourceFlashcardId = sourceEditor.state.doc.nodeAt(flashcardPos)?.attrs["id"];
    const beforeSource = sourceEditor.getJSON();

    const dataTransfer = new DataTransfer();

    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn((command: string) => {
        if (command !== "copy") return false;
        const event = createClipboardEvent("copy", dataTransfer);
        sourceEditor.view.dom.dispatchEvent(event);
        return true;
      }),
    });

    render(
      <TooltipProvider>
        <CopyBlock editor={sourceEditor} pos={flashcardPos} />
      </TooltipProvider>,
    );

    const button = screen.getByRole("button", { name: "Copy block" });
    expect(button).toHaveProperty("disabled", false);
    fireEvent.click(button);

    expect(sourceEditor.getJSON()).toEqual(beforeSource);
    expect(dataTransfer.getData("text/plain")).toBe("Block: Flashcards");
    expect(dataTransfer.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(`"type":"flashcard"`);

    // Paste into a destination Flow document.
    const flowDoc = createScaffoldDocumentContent({ mode: "page", surfaceId: "flowcopy0001" });
    const destinationEditor = createEditor(flowDoc);
    const paragraphPos = findFirstPos(destinationEditor, "paragraph");
    destinationEditor.view.dispatch(
      destinationEditor.state.tr.setSelection(
        TextSelection.create(destinationEditor.state.doc, paragraphPos + 1),
      ),
    );
    const pasteEvent = createClipboardEvent("paste", dataTransfer);
    destinationEditor.view.dom.dispatchEvent(pasteEvent);

    const pastedPos = findFirstPos(destinationEditor, "flashcard");
    const pastedId = destinationEditor.state.doc.nodeAt(pastedPos)?.attrs["id"];
    expect(pastedId).toBeTruthy();
    expect(pastedId).not.toBe(sourceFlashcardId);
  });

  it("disables copying when pos is missing or points to a non-block node", () => {
    const flowDoc = createScaffoldDocumentContent({ mode: "page", surfaceId: "flowdis00001" });
    const editor = createEditor(flowDoc);

    render(
      <TooltipProvider>
        <CopyBlock editor={editor} pos={null} />
      </TooltipProvider>,
    );

    expect(screen.getByRole("button", { name: "Copy block" })).toHaveProperty("disabled", true);
  });

  it("resolves stale pos by current stable ID when the target block shifts and refuses safely if deleted or out of range", () => {
    const created = createActivityDocumentContent({
      authoringEnvironment,
      blockActionIds: ["flashcard", "mcq"],
    });
    if (created.isErr()) throw new Error(created.error.reason);

    const editor = createEditor(created.value);
    const mcqPos = findFirstPos(editor, "mcq");
    const mcqId = String(editor.state.doc.nodeAt(mcqPos)?.attrs["id"]);

    const dataTransfer = new DataTransfer();

    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn((command: string) => {
        if (command !== "copy") return false;
        const event = createClipboardEvent("copy", dataTransfer);
        editor.view.dom.dispatchEvent(event);
        return true;
      }),
    });

    const view = render(
      <TooltipProvider>
        <CopyBlock editor={editor} pos={mcqPos} />
      </TooltipProvider>,
    );

    // Insert a paragraph BEFORE the MCQ so mcqPos now points inside/at a different node,
    // while the MCQ itself has shifted to a larger position.
    const insertPos = findFirstPos(editor, "flashcard");
    const fillerParagraph = requirePresent(editor.state.schema.nodes["paragraph"]).create(
      { id: "fillerpar001" },
      editor.state.schema.text("Inserted heading before flashcard and mcq"),
    );
    editor.view.dispatch(editor.state.tr.insert(insertPos, fillerParagraph));
    const shiftedMcqPos = findFirstPos(editor, "mcq");
    expect(shiftedMcqPos).not.toBe(mcqPos);
    expect(editor.state.doc.nodeAt(mcqPos)?.attrs["id"]).not.toBe(mcqId);

    // Clicking CopyBlock with the stale pos must still copy the ORIGINAL MCQ by stable ID!
    fireEvent.click(screen.getByRole("button", { name: "Copy block" }));
    expect(dataTransfer.getData("text/plain")).toBe("Block: Multiple choice");
    expect(dataTransfer.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(`"id":"${mcqId}"`);
    expect(dataTransfer.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(`"type":"mcq"`);

    // Delete the MCQ completely so its stable ID no longer exists and stale pos points elsewhere / out of range.
    dataTransfer.clearData();
    const currentMcq = requirePresent(editor.state.doc.nodeAt(shiftedMcqPos));
    editor.view.dispatch(
      editor.state.tr.delete(shiftedMcqPos, shiftedMcqPos + currentMcq.nodeSize),
    );
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Copy block" }))).not.toThrow();
    expect(dataTransfer.types.length).toBe(0);

    // Rendering directly with an out-of-range pos must refuse safely instead of throwing RangeError.
    view.rerender(
      <TooltipProvider>
        <CopyBlock editor={editor} pos={999_999} />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Copy block" })).toHaveProperty("disabled", true);

    // Explicit targetId resolves the remaining Flashcards block even when pos is stale/out-of-range.
    const remainingFlashcardPos = findFirstPos(editor, "flashcard");
    const remainingFlashcardId = String(
      editor.state.doc.nodeAt(remainingFlashcardPos)?.attrs["id"],
    );
    dataTransfer.clearData();
    view.rerender(
      <TooltipProvider>
        <CopyBlock
          editor={editor}
          pos={999_999}
          targetId={remainingFlashcardId}
          nodeType="flashcard"
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Copy block" })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("button", { name: "Copy block" }));
    expect(dataTransfer.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(
      `"id":"${remainingFlashcardId}"`,
    );

    // Destroyed editor refuses safely without throwing.
    editor.destroy();
    dataTransfer.clearData();
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Copy block" }))).not.toThrow();
    expect(dataTransfer.types.length).toBe(0);
  });
});
