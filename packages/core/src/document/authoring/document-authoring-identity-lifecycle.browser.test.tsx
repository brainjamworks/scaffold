import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";
import { DocumentTreeSnapshotBuildError } from "@/document/model/document-tree/document-tree-snapshot-builder";
import { CourseDocumentEditor } from "./CourseDocumentEditor.test-harness";
import { getDocumentTreeForEditor } from "./document-tree";
import { getEditorNavigationForEditor } from "./editor-navigation";
import { projectEditorSelection } from "./editor-navigation/editor-selection-projection";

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

describe("mounted CourseDocumentEditor identity lifecycle (Chromium)", () => {
  it("keeps stable IDs, synchronous tree/selection and canonicalization valid across real typing, split, empty split, join, copy/paste and undo/redo", async () => {
    const surfaceId = id("s", "browser01");
    const firstId = id("p", "first001");
    const emptyId = id("p", "empty001");
    const onDocumentError = vi.fn();
    let latestCanonical: JSONContent | null = null;
    const { editor } = await mountCourseEditor(
      pageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId },
          content: [{ type: "text", text: "Hello world" }],
        },
        { type: "paragraph", attrs: { id: emptyId } },
      ]),
      {
        onDocumentError,
        onUpdate: (canonical) => {
          latestCanonical = canonical;
        },
      },
    );

    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const inconsistentObservations: string[] = [];
    let treeNotifications = 0;
    const unsubscribeTree = tree.subscribe(() => {
      treeNotifications += 1;
      const snapshot = tree.getSnapshot();
      const stateIds = collectParagraphs(editor.state.doc).map((p) => p.id);
      const treeIds = (snapshot.itemById.get(surfaceId)?.children ?? []).map((item) => item.id);
      if (JSON.stringify(stateIds) !== JSON.stringify(treeIds)) {
        inconsistentObservations.push(
          `tree mismatch: state=${JSON.stringify(stateIds)} tree=${JSON.stringify(treeIds)}`,
        );
      }
      const projected = projectEditorSelection(editor.state.selection, snapshot.itemById);
      const actual = navigation.getSelectionSnapshot().selectedId;
      if (projected !== actual) {
        inconsistentObservations.push(
          `selection mismatch: projected=${projected} actual=${actual}`,
        );
      }
    });

    // 1. Real typing + Enter split in middle of paragraph
    const firstPos = findNodePosById(editor.state.doc, firstId);
    editor.view.focus();
    editor.commands.setTextSelection(firstPos + 6);
    await userEvent.type(editor.view.dom, "!");
    expect(collectParagraphs(editor.state.doc)[0]?.text).toBe("Hello! world");

    const notificationsBeforeSplit = treeNotifications;
    await userEvent.keyboard("{Enter}");
    expect(treeNotifications).toBe(notificationsBeforeSplit + 1);

    const afterSplit = collectParagraphs(editor.state.doc);
    expect(afterSplit).toHaveLength(3);
    expect(afterSplit[0]).toEqual({ id: firstId, text: "Hello!" });
    expect(afterSplit[1]?.text).toBe(" world");
    expect(EmbeddedNodeIdSchema.safeParse(afterSplit[1]?.id).success).toBe(true);
    expect(afterSplit[1]?.id).not.toBe(firstId);
    expect(afterSplit[2]).toEqual({ id: emptyId, text: "" });
    const splitSecondId = requirePresent(afterSplit[1]).id;
    expect(navigation.getSelectionSnapshot().selectedId).toBe(splitSecondId);

    // 2. Real Enter split on an empty paragraph, then Backspace join
    const emptyPos = findNodePosById(editor.state.doc, emptyId);
    editor.commands.setTextSelection(emptyPos + 1);
    const notificationsBeforeEmptySplit = treeNotifications;
    await userEvent.keyboard("{Enter}");
    expect(treeNotifications).toBe(notificationsBeforeEmptySplit + 1);
    const afterEmptySplit = collectParagraphs(editor.state.doc);
    expect(afterEmptySplit).toHaveLength(4);
    expect(new Set(afterEmptySplit.map((p) => p.id)).size).toBe(4);
    for (const paragraph of afterEmptySplit) {
      expect(EmbeddedNodeIdSchema.safeParse(paragraph.id).success).toBe(true);
    }

    await userEvent.keyboard("{Backspace}");
    const afterEmptyJoin = collectParagraphs(editor.state.doc);
    expect(afterEmptyJoin).toHaveLength(3);
    expect(new Set(afterEmptyJoin.map((p) => p.id)).size).toBe(3);

    // 3. Real browser copy & paste of ordinary prose spanning two paragraphs
    const p0Pos = findNodePosById(editor.state.doc, firstId);
    const p1Pos = findNodePosById(editor.state.doc, splitSecondId);
    const p1Node = requirePresent(editor.state.doc.nodeAt(p1Pos));
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, p0Pos + 1, p1Pos + p1Node.nodeSize - 1),
      ),
    );
    await userEvent.copy();

    // Move caret into the middle of the second paragraph and paste
    const midSecondPos = findNodePosById(editor.state.doc, splitSecondId) + 3;
    editor.commands.setTextSelection(midSecondPos);
    const notificationsBeforePaste = treeNotifications;
    await userEvent.paste();
    expect(treeNotifications).toBe(notificationsBeforePaste + 1);

    const afterPaste = collectParagraphs(editor.state.doc);
    expect(afterPaste.length).toBeGreaterThanOrEqual(4);
    const pasteIds = afterPaste.map((p) => p.id);
    expect(new Set(pasteIds).size).toBe(pasteIds.length);
    for (const paragraphId of pasteIds) {
      expect(EmbeddedNodeIdSchema.safeParse(paragraphId).success).toBe(true);
    }
    expect(
      tree
        .getSnapshot()
        .itemById.get(surfaceId)
        ?.children.map((c) => c.id),
    ).toEqual(pasteIds);
    expect(tree.getSnapshot().diagnostics).toEqual([]);

    // 4. Undo / redo restores exact IDs and valid tree
    const countAfterPaste = afterPaste.length;
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toHaveLength(3);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toHaveLength(countAfterPaste);
    expect(collectParagraphs(editor.state.doc).map((p) => p.id)).toEqual(pasteIds);

    // 5. True duplicate-id invariant remains enforced on final published trees
    const illegalDuplicate = editor.schema.nodeFromJSON({
      type: "paragraph",
      attrs: { id: firstId },
      content: [{ type: "text", text: "Illegal duplicate" }],
    });
    const lastId = requirePresent(pasteIds[pasteIds.length - 1]);
    const lastPos = findNodePosById(editor.state.doc, lastId);
    const lastNode = requirePresent(editor.state.doc.nodeAt(lastPos));
    const docBeforeIllegal = editor.state.doc;
    let caughtError: unknown = null;
    try {
      editor.view.dispatch(editor.state.tr.insert(lastPos + lastNode.nodeSize, illegalDuplicate));
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(DocumentTreeSnapshotBuildError);
    expect(caughtError).toMatchObject({
      code: "duplicate-item-id",
      itemId: firstId,
    });
    expect(editor.state.doc).toBe(docBeforeIllegal);

    expect(inconsistentObservations).toEqual([]);
    expect(onDocumentError).not.toHaveBeenCalled();
    expect(latestCanonical).not.toBeNull();
    unsubscribeTree();
  });

  it("supports mounted typing, Enter split, Backspace join and HTML paste inside an active Layer", async () => {
    const surfaceId = id("s", "layerbr1");
    const regionId = id("r", "layerbr1");
    const layerId = id("l", "layerbr1");
    const proseId = id("p", "layerbr1");
    const onDocumentError = vi.fn();
    const { editor } = await mountCourseEditor(
      fixtureCourseDocument({
        mode: "page",
        attrs: { id: id("c", "layerbr1") },
        surfaces: [
          {
            type: "surface",
            attrs: { id: surfaceId, variant: "page-default", settings: {} },
            content: [
              {
                type: "region",
                attrs: { id: regionId, role: "main" },
                content: [
                  {
                    type: "layer",
                    attrs: { id: layerId },
                    content: [
                      {
                        type: "paragraph",
                        attrs: { id: proseId },
                        content: [{ type: "text", text: "Active layer" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
      { onDocumentError },
    );

    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    const prosePos = findNodePosById(editor.state.doc, proseId);
    editor.view.focus();
    editor.commands.setTextSelection(prosePos + 7);
    await userEvent.keyboard("{Enter}");

    const afterSplit = collectParagraphs(editor.state.doc);
    expect(afterSplit).toHaveLength(2);
    expect(afterSplit[0]).toEqual({ id: proseId, text: "Active" });
    expect(afterSplit[1]?.text).toBe(" layer");
    expect(afterSplit[1]?.id).not.toBe(proseId);
    expect(
      tree
        .getSnapshot()
        .itemById.get(layerId)
        ?.children.map((c) => c.id),
    ).toEqual(afterSplit.map((p) => p.id));
    expect(navigation.getSelectionSnapshot().selectedId).toBe(requirePresent(afterSplit[1]).id);

    // Paste HTML carrying the existing paragraph's data-id inside the active Layer
    const dataTransfer = new DataTransfer();
    dataTransfer.setData(
      "text/html",
      `<p data-id="${proseId}">Pasted one</p><p data-id="${requirePresent(afterSplit[1]).id}">Pasted two</p>`,
    );
    dataTransfer.setData("text/plain", "Pasted one\nPasted two");
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dataTransfer }),
    );

    const afterPaste = collectParagraphs(editor.state.doc);
    expect(afterPaste).toHaveLength(3);
    expect(new Set(afterPaste.map((p) => p.id)).size).toBe(3);
    expect(
      tree
        .getSnapshot()
        .itemById.get(layerId)
        ?.children.map((c) => c.id),
    ).toEqual(afterPaste.map((p) => p.id));
    expect(tree.getSnapshot().diagnostics).toEqual([]);
    expect(onDocumentError).not.toHaveBeenCalled();
  });
});

async function mountCourseEditor(
  content: JSONContent,
  callbacks: {
    readonly onDocumentError?: (failure: unknown) => void;
    readonly onUpdate?: (canonical: JSONContent) => void;
  } = {},
): Promise<{ readonly editor: Editor; readonly rendered: RenderResult }> {
  let readyEditor: Editor | null = null;
  const rendered = await renderBrowserReact(
    <CourseDocumentEditor
      composition={composition}
      source={{
        mode: "document",
        content,
        ...(callbacks.onUpdate ? { onUpdate: (json) => callbacks.onUpdate?.(json) } : {}),
      }}
      onReady={(editor) => {
        readyEditor = editor;
      }}
      {...(callbacks.onDocumentError ? { onDocumentError: callbacks.onDocumentError } : {})}
    />,
  );
  await expect.poll(() => readyEditor).not.toBeNull();
  const entry = { rendered, editor: readyEditor };
  mounted.push(entry);
  return { editor: requirePresent<Editor | null>(readyEditor), rendered };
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
  readonly id: EmbeddedNodeId;
  readonly text: string;
}> {
  const paragraphs: Array<{ readonly id: EmbeddedNodeId; readonly text: string }> = [];
  doc.descendants((node) => {
    if (node.type.name !== "paragraph") return true;
    paragraphs.push({
      id: EmbeddedNodeIdSchema.parse(node.attrs["id"]),
      text: node.textContent,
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

function id(kind: "c" | "l" | "p" | "r" | "s", value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(`${kind}${value}`.padEnd(12, "0").slice(0, 12));
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a fixture value.");
  return value;
}
