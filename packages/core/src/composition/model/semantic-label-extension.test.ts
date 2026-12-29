// @vitest-environment jsdom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Editor, Node, getSchema, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE } from "@/composition/application/testing/document-tree-lifecycle-fixtures";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

import { SemanticLabel } from "./semantic-label-extension";

const editors: Editor[] = [];

afterEach(() => {
  while (editors.length > 0) requirePresent(editors.pop()).destroy();
});

const TestDocument = Node.create({
  name: "doc",
  topNode: true,
  content: "block+",
});

const TestParagraph = Node.create({
  name: "paragraph",
  group: "block",
});

const TestText = Node.create({
  name: "text",
  group: "inline",
});

const TestUnavailableBlock = Node.create({
  name: "unavailable_block",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      id: { default: null },
      capabilityId: { default: null },
      original: { default: null },
    };
  },
});

describe("SemanticLabel", () => {
  it("leaves unavailable compatibility roots outside semantic-label ownership", () => {
    const schema = getSchema([
      TestDocument,
      TestParagraph,
      TestText,
      TestUnavailableBlock,
      SemanticLabel,
    ]);
    const original = {
      type: "plus_private_block",
      attrs: { id: "plusblock001", private: "preserve exactly" },
    };

    expect(schema.nodes["paragraph"]?.spec.attrs?.["semanticLabel"]?.default).toBeNull();
    expect(schema.nodes["unavailable_block"]?.spec.attrs?.["semanticLabel"]).toBeUndefined();
    expect(
      schema
        .nodeFromJSON({
          type: "doc",
          content: [
            {
              type: "unavailable_block",
              attrs: {
                id: "plusblock001",
                capabilityId: "plus_private_block",
                original,
              },
            },
          ],
        })
        .toJSON(),
    ).toEqual({
      type: "doc",
      attrs: { semanticLabel: null },
      content: [
        {
          type: "unavailable_block",
          attrs: {
            id: "plusblock001",
            capabilityId: "plus_private_block",
            original,
          },
        },
      ],
    });
  });

  it("keeps semanticLabel with the surviving ID and clears the new ID across start, mid, end and empty splits plus undo/redo", () => {
    const surfaceId = labelId("s", "split");
    const proseId = labelId("p", "prose");
    const emptyId = labelId("p", "empty");
    const editor = createAuthoringEditor(
      simplePageDocument(surfaceId, [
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

    // 1. Mid-paragraph split: surviving original ID stays on leading half with label;
    //    new ID on trailing half has null label.
    const prosePos = findNodePosById(editor.state.doc, proseId);
    expect(editor.commands.setTextSelection(prosePos + 6)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);

    const afterMidSplit = collectParagraphs(editor.state.doc);
    expect(afterMidSplit).toHaveLength(3);
    expect(afterMidSplit[0]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(EmbeddedNodeIdSchema.safeParse(afterMidSplit[1]?.id).success).toBe(true);
    expect(afterMidSplit[1]?.id).not.toBe(proseId);
    expect(afterMidSplit[1]).toMatchObject({
      text: " this prose",
      semanticLabel: null,
    });
    expect(afterMidSplit[2]).toEqual({
      id: emptyId,
      text: "",
      semanticLabel: "Empty marker",
    });
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");
    expect(
      tree
        .getSnapshot()
        .itemById.get(EmbeddedNodeIdSchema.parse(requirePresent(afterMidSplit[1]).id))?.label,
    ).toBe("this prose");

    // 2. Split at START of labeled paragraph (reproducing document-authoring-lifecycle.test.ts:429):
    //    UniqueID retains proseId on the trailing text ("Split") and assigns a new ID to the new
    //    leading empty paragraph — semanticLabel must stay with proseId and clear on the new ID.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const startPos = findNodePosById(editor.state.doc, proseId) + 1;
    expect(editor.commands.setTextSelection(startPos)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);

    const afterStartSplit = collectParagraphs(editor.state.doc);
    expect(afterStartSplit).toHaveLength(4);
    const startSplitNewId = EmbeddedNodeIdSchema.parse(requirePresent(afterStartSplit[0]).id);
    expect(EmbeddedNodeIdSchema.safeParse(startSplitNewId).success).toBe(true);
    expect(startSplitNewId).not.toBe(proseId);
    expect(afterStartSplit[0]).toEqual({
      id: startSplitNewId,
      text: "",
      semanticLabel: null,
    });
    expect(afterStartSplit[1]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");
    expect(tree.getSnapshot().itemById.get(startSplitNewId)?.label).toBe("Paragraph");

    // Undo / redo start split restores exact IDs and semanticLabels in one history step.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterMidSplit);
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");

    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStartSplit);
    expect(tree.getSnapshot().itemById.get(proseId)?.label).toBe("Lead prose");
    expect(tree.getSnapshot().itemById.get(startSplitNewId)?.label).toBe("Paragraph");

    // 3. Split at END of labeled paragraph: surviving ID stays on non-empty text with label;
    //    new trailing empty paragraph gets null label.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const endPos = findNodePosById(editor.state.doc, proseId) + 1 + "Split".length;
    expect(editor.commands.setTextSelection(endPos)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);

    const afterEndSplit = collectParagraphs(editor.state.doc);
    expect(afterEndSplit).toHaveLength(5);
    expect(afterEndSplit[1]).toEqual({
      id: proseId,
      text: "Split",
      semanticLabel: "Lead prose",
    });
    const endSplitNewId = EmbeddedNodeIdSchema.parse(requirePresent(afterEndSplit[2]).id);
    expect(EmbeddedNodeIdSchema.safeParse(endSplitNewId).success).toBe(true);
    expect(endSplitNewId).not.toBe(proseId);
    expect(afterEndSplit[2]).toEqual({
      id: endSplitNewId,
      text: "",
      semanticLabel: null,
    });

    // Undo / redo end split.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStartSplit);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterEndSplit);

    // 4. Split on an EMPTY labeled paragraph: whichever paragraph retains emptyId keeps
    //    "Empty marker", and the newly generated ID has semanticLabel: null.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const emptyPos = findNodePosById(editor.state.doc, emptyId) + 1;
    expect(editor.commands.setTextSelection(emptyPos)).toBe(true);
    expect(editor.commands.splitBlock()).toBe(true);

    const afterEmptySplit = collectParagraphs(editor.state.doc);
    expect(afterEmptySplit).toHaveLength(6);
    const emptyPair = afterEmptySplit.slice(4);
    const survivingEmpty = emptyPair.find((p) => p.id === emptyId);
    const createdEmpty = emptyPair.find((p) => p.id !== emptyId);
    expect(survivingEmpty).toEqual({
      id: emptyId,
      text: "",
      semanticLabel: "Empty marker",
    });
    expect(EmbeddedNodeIdSchema.safeParse(createdEmpty?.id).success).toBe(true);
    expect(createdEmpty).toMatchObject({
      text: "",
      semanticLabel: null,
    });

    // Undo / redo empty split.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterEndSplit);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterEmptySplit);
    expect(tree.getSnapshot().diagnostics).toEqual([]);
  });

  it("handles raw ProseMirror tr.split both with and without UniqueID", () => {
    const proseId = labelId("p", "rawspl");
    const withUniqueId = createMinimalEditor(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { id: proseId, semanticLabel: "Raw label" },
            content: [{ type: "text", text: "Hello world" }],
          },
        ],
      },
      { withUniqueId: true },
    );

    // Raw tr.split at start of labeled paragraph (copies all attrs including semanticLabel).
    withUniqueId.view.dispatch(withUniqueId.state.tr.split(1));
    const afterRawStart = collectParagraphs(withUniqueId.state.doc);
    expect(afterRawStart).toHaveLength(2);
    expect(afterRawStart[0]?.id).not.toBe(proseId);
    expect(afterRawStart[0]).toMatchObject({ text: "", semanticLabel: null });
    expect(afterRawStart[1]).toEqual({
      id: proseId,
      text: "Hello world",
      semanticLabel: "Raw label",
    });

    // Raw tr.split in middle of labeled paragraph.
    const survivingPos = findNodePosById(withUniqueId.state.doc, proseId);
    withUniqueId.view.dispatch(withUniqueId.state.tr.split(survivingPos + 6));
    const afterRawMid = collectParagraphs(withUniqueId.state.doc);
    expect(afterRawMid).toHaveLength(3);
    expect(afterRawMid[1]).toEqual({
      id: proseId,
      text: "Hello",
      semanticLabel: "Raw label",
    });
    expect(afterRawMid[2]?.id).not.toBe(proseId);
    expect(afterRawMid[2]).toMatchObject({ text: " world", semanticLabel: null });

    // Without UniqueID active: raw tr.split still keeps label on first node and clears second.
    const withoutUniqueId = createMinimalEditor(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { semanticLabel: "No ID label" },
            content: [{ type: "text", text: "Hello world" }],
          },
        ],
      },
      { withUniqueId: false },
    );
    withoutUniqueId.view.dispatch(withoutUniqueId.state.tr.split(6));
    expect(collectParagraphs(withoutUniqueId.state.doc)).toEqual([
      { id: undefined, text: "Hello", semanticLabel: "No ID label" },
      { id: undefined, text: " world", semanticLabel: null },
    ]);
  });

  it("keeps semanticLabel with the surviving ID across HTML and leading-empty pastes plus undo/redo", () => {
    const surfaceId = labelId("s", "paste");
    const firstId = labelId("p", "first");
    const secondId = labelId("p", "second");
    const editor = createAuthoringEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: firstId, semanticLabel: "Lead prose" },
          content: [{ type: "text", text: "Hello world" }],
        },
        {
          type: "paragraph",
          attrs: { id: secondId, semanticLabel: "Trailing prose" },
          content: [{ type: "text", text: "Trailing" }],
        },
      ]),
    );

    // 1. Paste multi-paragraph HTML with colliding data-id into the middle of labeled paragraph.
    const firstPos = findNodePosById(editor.state.doc, firstId);
    expect(editor.commands.setTextSelection(firstPos + 7)).toBe(true);
    dispatchHtmlPaste(
      editor,
      `<p data-id="${firstId}">Alpha</p><p data-id="${secondId}">Beta</p>`,
      "Alpha\nBeta",
    );

    const afterMidPaste = collectParagraphs(editor.state.doc);
    expect(afterMidPaste).toHaveLength(3);
    expect(afterMidPaste[0]).toEqual({
      id: firstId,
      text: "Hello Alpha",
      semanticLabel: "Lead prose",
    });
    expect(afterMidPaste[1]?.id).not.toBe(firstId);
    expect(afterMidPaste[1]?.id).not.toBe(secondId);
    expect(afterMidPaste[1]).toMatchObject({
      text: "Betaworld",
      semanticLabel: null,
    });
    expect(afterMidPaste[2]).toEqual({
      id: secondId,
      text: "Trailing",
      semanticLabel: "Trailing prose",
    });

    // Undo / redo mid paste.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual([
      { id: firstId, text: "Hello world", semanticLabel: "Lead prose" },
      { id: secondId, text: "Trailing", semanticLabel: "Trailing prose" },
    ]);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterMidPaste);

    // 2. Paste multi-paragraph HTML at the START of a labeled paragraph:
    //    first paragraph retains firstId and "Lead prose", second gets a new ID and null label.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const startPos = findNodePosById(editor.state.doc, firstId) + 1;
    expect(editor.commands.setTextSelection(startPos)).toBe(true);
    dispatchHtmlPaste(editor, `<p>Prefix</p><p>Inserted</p>`, "Prefix\nInserted");

    const afterStartPaste = collectParagraphs(editor.state.doc);
    expect(afterStartPaste).toHaveLength(4);
    expect(afterStartPaste[0]).toEqual({
      id: firstId,
      text: "Prefix",
      semanticLabel: "Lead prose",
    });
    expect(afterStartPaste[1]?.id).not.toBe(firstId);
    expect(afterStartPaste[1]).toMatchObject({
      text: "InsertedHello Alpha",
      semanticLabel: null,
    });

    // Undo / redo start paste.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterMidPaste);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStartPaste);

    // 3. Paste HTML with a leading empty paragraph at the START of a labeled paragraph:
    //    ProseMirror replaces the original paragraph with two fresh paragraphs, so neither
    //    newly generated ID inherits the old semanticLabel; undo restores firstId and its label.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const startPosForEmptyPaste = findNodePosById(editor.state.doc, firstId) + 1;
    expect(editor.commands.setTextSelection(startPosForEmptyPaste)).toBe(true);
    dispatchHtmlPaste(editor, `<p></p><p>Replaced</p>`, "\nReplaced");

    const afterLeadingEmptyPaste = collectParagraphs(editor.state.doc);
    expect(afterLeadingEmptyPaste).toHaveLength(5);
    expect(afterLeadingEmptyPaste[0]?.id).not.toBe(firstId);
    expect(afterLeadingEmptyPaste[0]).toMatchObject({
      text: "",
      semanticLabel: null,
    });
    expect(afterLeadingEmptyPaste[1]?.id).not.toBe(firstId);
    expect(afterLeadingEmptyPaste[1]).toMatchObject({
      text: "ReplacedPrefix",
      semanticLabel: null,
    });

    // Undo restores the original surviving firstId and its semanticLabel.
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStartPaste);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterLeadingEmptyPaste);

    // 4. Non-split ReplaceStep that leaves leading labeled paragraph empty while UniqueID
    //    transfers its ID to the inserted next paragraph: semanticLabel follows the surviving ID.
    expect(editor.commands.undo()).toBe(true);
    editor.view.dispatch(closeHistory(editor.state.tr));
    const transferStart = findNodePosById(editor.state.doc, firstId) + 1;
    const transferSlice = new Slice(
      Fragment.from([
        editor.schema.node("paragraph", { id: null, semanticLabel: null }),
        editor.schema.node("paragraph", { id: null, semanticLabel: null }, [
          editor.schema.text("Transferred "),
        ]),
      ]),
      1,
      1,
    );
    editor.view.dispatch(editor.state.tr.replace(transferStart, transferStart, transferSlice));

    const afterTransfer = collectParagraphs(editor.state.doc);
    expect(afterTransfer).toHaveLength(5);
    expect(afterTransfer[0]?.id).not.toBe(firstId);
    expect(afterTransfer[0]).toMatchObject({ text: "", semanticLabel: null });
    expect(afterTransfer[1]).toEqual({
      id: firstId,
      text: "Transferred Prefix",
      semanticLabel: "Lead prose",
    });
    expect(editor.commands.undo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterStartPaste);
    expect(editor.commands.redo()).toBe(true);
    expect(collectParagraphs(editor.state.doc)).toEqual(afterTransfer);
  });

  it("produces pure speculative state.apply and editor.can() checks without mutating live editor state", () => {
    const surfaceId = labelId("s", "spec");
    const proseId = labelId("p", "spec01");
    const editor = createAuthoringEditor(
      simplePageDocument(surfaceId, [
        {
          type: "paragraph",
          attrs: { id: proseId, semanticLabel: "Speculative label" },
          content: [{ type: "text", text: "Keep intact" }],
        },
      ]),
    );
    const tree = getDocumentTreeForEditor(editor);
    const baselineDoc = editor.state.doc;
    const baselineSnapshot = tree.getSnapshot();
    const startPos = findNodePosById(editor.state.doc, proseId) + 1;
    expect(editor.commands.setTextSelection(startPos)).toBe(true);

    // 1. Speculative Tiptap can().splitBlock() does not mutate live state.
    expect(editor.can().splitBlock()).toBe(true);
    expect(editor.state.doc).toBe(baselineDoc);
    expect(tree.getSnapshot()).toBe(baselineSnapshot);

    // 2. Speculative state.apply(tr.split(...)) yields valid speculative labels while leaving
    //    live editor state untouched.
    const speculativeState = editor.state.apply(editor.state.tr.split(startPos));
    const speculativeParagraphs = collectParagraphs(speculativeState.doc);
    expect(speculativeParagraphs).toHaveLength(2);
    expect(speculativeParagraphs[0]?.id).not.toBe(proseId);
    expect(speculativeParagraphs[0]).toMatchObject({ text: "", semanticLabel: null });
    expect(speculativeParagraphs[1]).toEqual({
      id: proseId,
      text: "Keep intact",
      semanticLabel: "Speculative label",
    });
    expect(editor.state.doc).toBe(baselineDoc);
    expect(collectParagraphs(editor.state.doc)).toEqual([
      { id: proseId, text: "Keep intact", semanticLabel: "Speculative label" },
    ]);
    expect(tree.getSnapshot()).toBe(baselineSnapshot);

    // 3. Subsequent real split still behaves identically and cleanly.
    expect(editor.commands.splitBlock()).toBe(true);
    const realParagraphs = collectParagraphs(editor.state.doc);
    expect(realParagraphs).toHaveLength(2);
    expect(realParagraphs[0]?.id).not.toBe(proseId);
    expect(realParagraphs[0]).toMatchObject({ text: "", semanticLabel: null });
    expect(realParagraphs[1]).toEqual({
      id: proseId,
      text: "Keep intact",
      semanticLabel: "Speculative label",
    });
  });
});

function createAuthoringEditor(content: JSONContent): Editor {
  const editor = new Editor({
    editable: true,
    extensions: DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE.extensions,
    content,
  });
  editors.push(editor);
  return editor;
}

function createMinimalEditor(
  content: JSONContent,
  options: { readonly withUniqueId: boolean },
): Editor {
  const editor = new Editor({
    editable: true,
    extensions: [
      StarterKit,
      SemanticLabel,
      ...(options.withUniqueId
        ? [
            UniqueID.configure({
              types: "all",
              attributeName: "id",
              updateDocument: true,
              generateID: () => createEmbeddedNodeId(),
            }),
          ]
        : []),
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

function simplePageDocument(
  surfaceId: EmbeddedNodeId,
  content: readonly JSONContent[],
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: labelId("c", surfaceId.slice(1)), mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: surfaceId, variant: "page-default" },
            content: [...content],
          },
        ],
      },
    ],
  };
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

function findNodePosById(doc: ProseMirrorNode, id: EmbeddedNodeId): number {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (node.attrs["id"] !== id) return true;
    found = pos;
    return false;
  });
  if (found === null) throw new Error(`Expected node "${id}".`);
  return found;
}

function dispatchHtmlPaste(editor: Editor, html: string, plainText: string): void {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const clipboardData = {
    types: ["text/html", "text/plain"],
    getData: (mime: string) => {
      if (mime === "text/html") return html;
      if (mime === "text/plain") return plainText;
      return "";
    },
  };
  Object.defineProperty(event, "clipboardData", { value: clipboardData });
  editor.view.dom.dispatchEvent(event);
}

function labelId(kind: "c" | "p" | "s", value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(`${kind}${value}`.padEnd(12, "0").slice(0, 12));
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
