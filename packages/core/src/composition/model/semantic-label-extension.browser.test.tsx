import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor, JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor.test-harness";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";

const composition = createCoreScaffoldAuthoringComposition();
const mounted: Array<{ readonly rendered: RenderResult; readonly editor: Editor | null }> = [];

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = requirePresent(mounted.pop());
    await entry.rendered.unmount();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("SemanticLabel mounted authoring integration (Chromium)", () => {
  it("keeps semanticLabel bound to the surviving ID across real Enter splits (start/mid/end/empty), undo/redo and speculative apply", async () => {
    const surfaceId = id("s", "semlbl01");
    const proseId = id("p", "semlbl01");
    const emptyId = id("p", "semlbl02");
    const { editor } = await mountCourseEditor(
      pageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: proseId, semanticLabel: "Lead prose" },
          content: [{ type: "text", text: "Split this prose" }],
        },
        {
          type: "paragraph",
          attrs: { id: emptyId, semanticLabel: "Empty marker" },
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);

    // 1. Mid-paragraph real Enter split
    editor.view.focus();
    const prosePos = findNodePosById(editor.state.doc, proseId);
    editor.commands.setTextSelection(prosePos + 6);
    await userEvent.keyboard("{Enter}");

    const afterMid = collectParagraphs(editor.state.doc);
    expect(afterMid).toHaveLength(3);
    expect(afterMid[0]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(afterMid[1]?.id).not.toBe(proseId);
    expect(afterMid[1]).toMatchObject({
      text: " this prose",
      semanticLabel: null,
    });
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");

    // 2. Start-of-paragraph real Enter split on labeled paragraph
    editor.view.dispatch(closeHistory(editor.state.tr));
    const startPos = findNodePosById(editor.state.doc, proseId) + 1;
    editor.commands.setTextSelection(startPos);

    // Speculative state.apply before real Enter must not mutate live state
    const baselineDoc = editor.state.doc;
    const speculative = editor.state.apply(editor.state.tr.split(startPos));
    const speculativeParagraphs = collectParagraphs(speculative.doc);
    expect(speculativeParagraphs[0]?.id).not.toBe(proseId);
    expect(speculativeParagraphs[0]).toMatchObject({ text: "", semanticLabel: null });
    expect(speculativeParagraphs[1]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(editor.state.doc).toBe(baselineDoc);

    await userEvent.keyboard("{Enter}");

    const afterStart = collectParagraphs(editor.state.doc);
    expect(afterStart).toHaveLength(4);
    const createdStartId = EmbeddedNodeIdSchema.parse(requirePresent(afterStart[0]).id);
    expect(EmbeddedNodeIdSchema.safeParse(createdStartId).success).toBe(true);
    expect(createdStartId).not.toBe(proseId);
    expect(afterStart[0]).toEqual({
      id: createdStartId,
      text: "",
      semanticLabel: null,
    });
    expect(afterStart[1]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");
    expect(tree.getSnapshot().itemById.get(createdStartId)?.label).toBe("Paragraph");

    // Undo / redo start split
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterMid);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStart);

    // 3. End-of-paragraph real Enter split
    editor.view.dispatch(closeHistory(editor.state.tr));
    const endPos = findNodePosById(editor.state.doc, proseId) + 1 + "Split".length;
    editor.commands.setTextSelection(endPos);
    await userEvent.keyboard("{Enter}");

    const afterEnd = collectParagraphs(editor.state.doc);
    expect(afterEnd).toHaveLength(5);
    expect(afterEnd[1]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(afterEnd[2]?.id).not.toBe(proseId);
    expect(afterEnd[2]).toMatchObject({ text: "", semanticLabel: null });

    // 4. Empty labeled paragraph real Enter split
    editor.view.dispatch(closeHistory(editor.state.tr));
    const emptyPos = findNodePosById(editor.state.doc, emptyId) + 1;
    editor.commands.setTextSelection(emptyPos);
    await userEvent.keyboard("{Enter}");

    const afterEmpty = collectParagraphs(editor.state.doc);
    expect(afterEmpty).toHaveLength(6);
    const emptyPair = afterEmpty.slice(4);
    expect(emptyPair.find((p) => p.id === emptyId)).toEqual({
      id: emptyId,
      text: "",
      semanticLabel: "Empty marker",
    });
    expect(emptyPair.find((p) => p.id !== emptyId)).toMatchObject({
      text: "",
      semanticLabel: null,
    });

    // 5. Real browser ClipboardEvent paste into labeled paragraph keeps label on surviving ID
    editor.view.dispatch(closeHistory(editor.state.tr));
    const pastePos = findNodePosById(editor.state.doc, proseId) + 1 + "Sp".length;
    editor.commands.setTextSelection(pastePos);
    const dataTransfer = new DataTransfer();
    dataTransfer.setData(
      "text/html",
      `<p data-id="${proseId}">Pasted A</p><p data-id="${emptyId}">Pasted B</p>`,
    );
    dataTransfer.setData("text/plain", "Pasted A\nPasted B");
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dataTransfer }),
    );

    const afterPaste = collectParagraphs(editor.state.doc);
    expect(afterPaste).toHaveLength(7);
    expect(afterPaste[1]).toEqual({
      id: proseId,
      text: "SpPasted A",
      semanticLabel: "Lead prose",
    });
    expect(afterPaste[2]?.id).not.toBe(proseId);
    expect(afterPaste[2]?.id).not.toBe(emptyId);
    expect(afterPaste[2]).toMatchObject({
      text: "Pasted Blit",
      semanticLabel: null,
    });
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterEmpty);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterPaste);
    expect(tree.getSnapshot().diagnostics).toEqual([]);
  });
});

async function mountCourseEditor(content: JSONContent): Promise<{
  readonly editor: Editor;
}> {
  let readyEditor: Editor | null = null;
  const rendered = await renderBrowserReact(
    <CourseDocumentEditor
      composition={composition}
      source={{ mode: "document", content }}
      onReady={(editor) => {
        readyEditor = editor;
      }}
    />,
  );
  await expect.poll(() => readyEditor).not.toBeNull();
  mounted.push({ rendered, editor: readyEditor });
  return { editor: requirePresent(readyEditor) };
}

function pageDocument(surfaceId: EmbeddedNodeId, content: readonly JSONContent[]): JSONContent {
  return fixtureCourseDocument({
    mode: "page",
    attrs: { id: id("c", surfaceId.slice(1)) },
    surfaces: [
      {
        type: "surface",
        attrs: { id: surfaceId, variant: "page-default", settings: {} },
        content: [...content],
      },
    ],
  });
}

function collectParagraphs(doc: ProseMirrorNode): Array<{
  readonly id: unknown;
  readonly text: string;
  readonly semanticLabel: unknown;
}> {
  const paragraphs: Array<{
    readonly id: unknown;
    readonly text: string;
    readonly semanticLabel: unknown;
  }> = [];
  doc.descendants((node) => {
    if (node.type.name !== "paragraph") return true;
    paragraphs.push({
      id: node.attrs["id"],
      text: node.textContent,
      semanticLabel: node.attrs["semanticLabel"] ?? null,
    });
    return false;
  });
  return paragraphs;
}

function findNodePosById(doc: ProseMirrorNode, nodeId: EmbeddedNodeId): number {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (node.attrs["id"] !== nodeId) return true;
    found = pos;
    return false;
  });
  if (found === null) throw new Error(`Expected node "${nodeId}".`);
  return found;
}

function id(kind: "c" | "p" | "s", value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(`${kind}${value}`.padEnd(12, "0").slice(0, 12));
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
