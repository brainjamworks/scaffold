import type { Transaction } from "@tiptap/pm/state";
// @vitest-environment happy-dom

import { throws } from "node:assert/strict";

import { Editor, Node, type Extensions, type JSONContent } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, expectTypeOf, it } from "vite-plus/test";

import { richTextDocumentToAssessmentFeedback } from "@/editor/blocks/assessment/shared/model/private-assessment-attrs";

import {
  EmptyScaffoldRichTextDocument,
  ScaffoldRichTextDocumentSchema,
  type ScaffoldRichTextDocument,
} from "@/schemas/rich-text";

import {
  createNestedRichTextEditor,
  type CreateNestedRichTextEditorOptions,
} from "./create-nested-rich-text-editor";
import {
  mapInnerTransactionToOuter,
  NESTED_RICH_TEXT_EXTERNAL_SYNC_META,
} from "./map-inner-transaction-to-outer";

const editors = new Set<Editor>();

afterEach(() => {
  for (const editor of editors) {
    if (!editor.isDestroyed) editor.destroy();
  }
  editors.clear();
});

const TestOverlayContentNode = Node.create({
  name: "test_overlay_content",
  group: "block",
  content: "block+",
  parseHTML() {
    return [{ tag: "div[data-test-overlay-content]" }];
  },
  renderHTML() {
    return ["div", { "data-test-overlay-content": "" }, 0];
  },
});

const TestOverlayAttrNode = Node.create({
  name: "test_overlay_attr",
  group: "block",
  content: "block*",
  addAttributes() {
    return {
      document: {
        default: null,
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-test-overlay-attr]" }];
  },
  renderHTML() {
    return ["div", { "data-test-overlay-attr": "" }, 0];
  },
});

function makeExtensions({ undoRedo = false }: { undoRedo?: boolean } = {}): Extensions {
  return [
    StarterKit.configure({ undoRedo: undoRedo ? {} : false }),
    TestOverlayContentNode,
    TestOverlayAttrNode,
  ];
}

function makeEditor(content?: JSONContent, options: { undoRedo?: boolean } = {}) {
  const editor = new Editor({
    extensions: makeExtensions(options),
    ...(content ? { content } : {}),
  });
  editors.add(editor);
  return editor;
}

function outerDoc(fieldText = "hint"): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "before" }],
      },
      {
        type: "test_overlay_content",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: fieldText }],
          },
        ],
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: "after" }],
      },
    ],
  };
}

function innerDocFromContentTarget(editor: Editor, fieldPos: number): JSONContent {
  const node = editor.state.doc.nodeAt(fieldPos);
  if (!node) throw new Error("Missing test overlay content node");
  return ScaffoldRichTextDocumentSchema.parse({
    type: "doc",
    content: node.content.toJSON(),
  });
}

function richTextDoc(text: string): ScaffoldRichTextDocument {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text }],
      },
    ],
  };
}

function outerAttrDoc(document: ScaffoldRichTextDocument | null = richTextDoc("feedback")) {
  return {
    type: "doc",
    content: [
      {
        type: "test_overlay_attr",
        attrs: { document },
        content: [{ type: "paragraph" }],
      },
    ],
  } satisfies JSONContent;
}

function findNodePos(editor: Editor, typeName: string): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== typeName) return true;
    found = pos;
    return false;
  });
  if (found === null) throw new Error(`Missing ${typeName}`);
  return found;
}

function fieldText(editor: Editor): string {
  const fieldPos = findNodePos(editor, "test_overlay_content");
  return editor.state.doc.nodeAt(fieldPos)?.textContent ?? "";
}

function attrDocument(editor: Editor): ScaffoldRichTextDocument | null | undefined {
  const attrPos = findNodePos(editor, "test_overlay_attr");
  const value: unknown = editor.state.doc.nodeAt(attrPos)?.attrs["document"];
  return value == null ? value : ScaffoldRichTextDocumentSchema.parse(value);
}

function writeAttrDocument(
  editor: Editor,
  document: ScaffoldRichTextDocument | null,
  dispatch: (transaction: Transaction) => void = (transaction) => editor.view.dispatch(transaction),
): void {
  const attrPos = findNodePos(editor, "test_overlay_attr");
  const node = editor.state.doc.nodeAt(attrPos);
  if (!node) throw new Error("Missing attr node");
  dispatch(
    editor.state.tr.setNodeMarkup(attrPos, undefined, {
      ...node.attrs,
      document,
    }),
  );
}

function makeFieldNode(editor: Editor, text: string) {
  const paragraphType = editor.state.schema.nodes["paragraph"];
  const fieldType = editor.state.schema.nodes["test_overlay_content"];
  if (!paragraphType || !fieldType) throw new Error("Missing test schema nodes");
  return fieldType.create(null, paragraphType.create(null, editor.state.schema.text(text)));
}

describe("mapInnerTransactionToOuter", () => {
  it("maps an inner insertion into the target node content", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const innerEditor = makeEditor(innerDocFromContentTarget(outerEditor, fieldPos));
    const innerTransaction = innerEditor.state.tr.insertText(" text", 5);

    const result = mapInnerTransactionToOuter({
      getPos: () => fieldPos,
      innerTransaction,
      outerState: outerEditor.state,
    });

    expect(result.status).toBe("mapped");
    if (result.status !== "mapped") return;
    outerEditor.view.dispatch(result.transaction);
    expect(outerEditor.getJSON()).toEqual(outerDoc("hint text"));
  });

  it("maps an inner mark change into the target node content", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const innerEditor = makeEditor(innerDocFromContentTarget(outerEditor, fieldPos));
    const boldMark = innerEditor.state.schema.marks["bold"];
    if (!boldMark) throw new Error("Missing bold mark");
    const innerTransaction = innerEditor.state.tr.addMark(1, 5, boldMark.create());

    const result = mapInnerTransactionToOuter({
      getPos: () => fieldPos,
      innerTransaction,
      outerState: outerEditor.state,
    });

    expect(result.status).toBe("mapped");
    if (result.status !== "mapped") return;
    outerEditor.view.dispatch(result.transaction);
    const paragraph = outerEditor.state.doc.nodeAt(fieldPos)?.child(0);
    const text = paragraph?.child(0);
    expect(text?.marks.map((mark) => mark.type.name)).toEqual(["bold"]);
  });

  it("ignores transactions tagged as external synchronization", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const innerEditor = makeEditor(innerDocFromContentTarget(outerEditor, fieldPos));
    const innerTransaction = innerEditor.state.tr
      .insertText(" text", 5)
      .setMeta(NESTED_RICH_TEXT_EXTERNAL_SYNC_META, true);

    const result = mapInnerTransactionToOuter({
      getPos: () => fieldPos,
      innerTransaction,
      outerState: outerEditor.state,
    });

    expect(result).toEqual({
      reason: "externalSync",
      status: "ignored",
    });
  });

  it("returns a typed failure when getPos is stale", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const innerEditor = makeEditor(innerDocFromContentTarget(outerEditor, fieldPos));
    const innerTransaction = innerEditor.state.tr.insertText(" text", 5);

    const result = mapInnerTransactionToOuter({
      getPos: () => undefined,
      innerTransaction,
      outerState: outerEditor.state,
    });

    expect(result).toEqual({
      reason: "stalePosition",
      status: "failed",
    });
  });
  it("preserves the cause when a NodeView position getter fails", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const innerEditor = makeEditor(innerDocFromContentTarget(outerEditor, fieldPos));
    const cause = new Error("detached node view");

    expect(
      mapInnerTransactionToOuter({
        getPos: () => {
          throw cause;
        },
        innerTransaction: innerEditor.state.tr.insertText(" text", 5),
        outerState: outerEditor.state,
      }),
    ).toEqual({
      reason: "positionGetterFailed",
      status: "failed",
      cause,
    });
  });
});

describe("createNestedRichTextEditor content target", () => {
  it("keeps React element ownership outside the detached controller", () => {
    type HasElementOption = "element" extends keyof CreateNestedRichTextEditorOptions
      ? true
      : false;
    expectTypeOf<HasElementOption>().toEqualTypeOf<false>();

    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    expect(document.body.contains(nested.editor.view.dom)).toBe(false);
    nested.destroy();
  });

  it("maps inner document changes into the outer target content", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");

    expect(fieldText(outerEditor)).toBe("hint text");
    nested.destroy();
  });

  it("delegates undo commands to the outer history with one undo", () => {
    const outerEditor = makeEditor(outerDoc(), { undoRedo: true });
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");

    expect(nested.editor.commands.undo()).toBe(true);
    expect(fieldText(outerEditor)).toBe("hint");
    nested.destroy();
  });

  it("reports outer undo availability without consuming outer history", () => {
    const outerEditor = makeEditor(outerDoc(), { undoRedo: true });
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");

    expect(nested.editor.can().undo()).toBe(true);
    expect(fieldText(outerEditor)).toBe("hint text");
    nested.destroy();
  });

  it("delegates redo commands to the outer history", () => {
    const outerEditor = makeEditor(outerDoc(), { undoRedo: true });
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");
    outerEditor.commands.undo();

    expect(nested.editor.commands.redo()).toBe(true);
    expect(fieldText(outerEditor)).toBe("hint text");
    nested.destroy();
  });

  it("routes keyboard undo to the outer editor history", () => {
    const outerEditor = makeEditor(outerDoc(), { undoRedo: true });
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");
    expect(fieldText(outerEditor)).toBe("hint text");

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "z",
      metaKey: true,
    });
    const handled = nested.editor.view.someProp("handleKeyDown", (handleKeyDown) =>
      handleKeyDown(nested.editor.view, event),
    );

    expect(handled).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(fieldText(outerEditor)).toBe("hint");
    nested.destroy();
  });

  it("routes keyboard redo to the outer editor history", () => {
    const outerEditor = makeEditor(outerDoc(), { undoRedo: true });
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    nested.editor.commands.setTextSelection(5);
    nested.editor.commands.insertContent(" text");
    outerEditor.commands.undo();

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "z",
      metaKey: true,
      shiftKey: true,
    });
    const handled = nested.editor.view.someProp("handleKeyDown", (handleKeyDown) =>
      handleKeyDown(nested.editor.view, event),
    );

    expect(handled).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(fieldText(outerEditor)).toBe("hint text");
    nested.destroy();
  });

  it("leaves unavailable outer history commands unhandled", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "z",
      metaKey: true,
    });
    let handled = true;
    nested.editor.view.someProp("handleKeyDown", (handleKeyDown) => {
      handled = handleKeyDown(nested.editor.view, event) === true;
      return true;
    });

    expect(nested.editor.commands.undo()).toBe(false);
    expect(handled).toBe(false);
    expect(event.defaultPrevented).toBe(false);
    nested.destroy();
  });

  it("syncs external target changes without echoing them back to the outer editor", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });

    const originalDispatch = outerEditor.view.dispatch.bind(outerEditor.view);
    let outerDispatches = 0;
    outerEditor.view.dispatch = (transaction) => {
      outerDispatches += 1;
      originalDispatch(transaction);
    };

    const updatedFieldNode = makeFieldNode(outerEditor, "changed");
    outerEditor.view.dispatch(
      outerEditor.state.tr.replaceWith(fieldPos, fieldPos + fieldNode.nodeSize, updatedFieldNode),
    );

    nested.syncFromTarget({
      kind: "content",
      node: updatedFieldNode,
    });

    expect(nested.editor.getText()).toBe("changed");
    expect(outerDispatches).toBe(1);
    nested.destroy();
  });

  it("ignores synchronization and dispatch after idempotent destruction", () => {
    const outerEditor = makeEditor(outerDoc());
    const fieldPos = findNodePos(outerEditor, "test_overlay_content");
    const fieldNode = outerEditor.state.doc.nodeAt(fieldPos);
    if (!fieldNode) throw new Error("Missing field node");

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "content",
        getPos: () => fieldPos,
        node: fieldNode,
      },
    });
    const innerTransaction = nested.editor.state.tr.insertText(" changed", 5);
    const dispatchInner = nested.editor.view.dispatch.bind(nested.editor.view);
    const updatedFieldNode = makeFieldNode(outerEditor, "outside");

    nested.destroy();

    expect(() => {
      nested.syncFromTarget({ kind: "content", node: updatedFieldNode });
      dispatchInner(innerTransaction);
      nested.destroy();
    }).not.toThrow();
    expect(fieldText(outerEditor)).toBe("hint");
  });
});

describe("createNestedRichTextEditor attr target", () => {
  it("initializes from read() and falls back to an empty rich-text document", () => {
    const outerEditor = makeEditor(outerAttrDoc(null));
    let writes = 0;

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => null,
        write: () => {
          writes += 1;
        },
      },
    });

    expect(nested.editor.getJSON()).toEqual(EmptyScaffoldRichTextDocument);
    expect(writes).toBe(0);
    nested.destroy();
  });

  it("serializes inner document edits through the caller-owned write callback", () => {
    const outerEditor = makeEditor(outerAttrDoc(richTextDoc("feedback")));
    const writes: ScaffoldRichTextDocument[] = [];

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (nextDoc, dispatch) => {
          writes.push(nextDoc);
          writeAttrDocument(outerEditor, nextDoc, dispatch);
        },
      },
    });

    nested.editor.commands.setTextSelection("feedback".length + 1);
    nested.editor.commands.insertContent(" saved");

    expect(writes[writes.length - 1]).toEqual(richTextDoc("feedback saved"));
    expect(attrDocument(outerEditor)).toEqual(richTextDoc("feedback saved"));
    nested.destroy();
  });

  it("writes the final appended document only when the inner root passes its filter", () => {
    const outerEditor = makeEditor(outerAttrDoc());
    const writes: ScaffoldRichTextDocument[] = [];
    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (doc, dispatch) => {
          writes.push(doc);
          writeAttrDocument(outerEditor, doc, dispatch);
        },
      },
    });
    const inner = nested.editor;
    editors.add(inner);
    let filterCalls = 0;
    inner.registerPlugin(
      new Plugin({
        filterTransaction(transaction) {
          const attempt: unknown = transaction.getMeta("test-attr-edit");
          if (attempt === "accept" || attempt === "reject") filterCalls += 1;
          return attempt !== "reject";
        },
      }),
    );

    inner.view.dispatch(inner.state.tr.insertText("discard").setMeta("test-attr-edit", "reject"));
    expect(writes).toEqual([]);
    expect(inner.getText()).toBe("feedback");

    inner.chain().setMeta("test-attr-edit", "accept").toggleHeading({ level: 2 }).run();
    const committed = ScaffoldRichTextDocumentSchema.parse(inner.getJSON());
    expect(committed.content?.map((node) => node.type)).toEqual(["heading", "paragraph"]);
    expect(writes).toEqual([committed]);
    expect(attrDocument(outerEditor)).toEqual(committed);
    expect(filterCalls).toBe(2);
    nested.destroy();
  });

  it("routes keyboard undo to the outer editor history for attr writes", () => {
    const outerEditor = makeEditor(outerAttrDoc(richTextDoc("feedback")), { undoRedo: true });

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (nextDoc, dispatch) => {
          writeAttrDocument(outerEditor, nextDoc, dispatch);
        },
      },
    });

    nested.editor.commands.setTextSelection("feedback".length + 1);
    nested.editor.commands.insertContent(" saved");
    expect(attrDocument(outerEditor)).toEqual(richTextDoc("feedback saved"));

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "z",
      metaKey: true,
    });
    const handled = nested.editor.view.someProp("handleKeyDown", (handleKeyDown) =>
      handleKeyDown(nested.editor.view, event),
    );

    expect(handled).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(attrDocument(outerEditor)).toEqual(richTextDoc("feedback"));
    nested.destroy();
  });

  it("syncs external attr changes without echoing them back through write", () => {
    const outerEditor = makeEditor(outerAttrDoc(richTextDoc("feedback")));
    let writes = 0;

    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (nextDoc, dispatch) => {
          writes += 1;
          writeAttrDocument(outerEditor, nextDoc, dispatch);
        },
      },
    });

    writeAttrDocument(outerEditor, richTextDoc("outside"));
    nested.syncFromTarget({ kind: "attr" });

    expect(nested.editor.getText()).toBe("outside");
    expect(writes).toBe(0);
    nested.destroy();
  });

  it("ignores synchronization and dispatch after idempotent destruction", () => {
    const outerEditor = makeEditor(outerAttrDoc(richTextDoc("feedback")));
    const writes: ScaffoldRichTextDocument[] = [];
    const nested = createNestedRichTextEditor({
      extensions: makeExtensions(),
      outerEditor,
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (nextDoc, dispatch) => {
          writes.push(nextDoc);
          writeAttrDocument(outerEditor, nextDoc, dispatch);
        },
      },
    });
    const innerTransaction = nested.editor.state.tr.insertText(" changed", 9);
    const dispatchInner = nested.editor.view.dispatch.bind(nested.editor.view);

    nested.destroy();
    writeAttrDocument(outerEditor, richTextDoc("outside"));

    expect(() => {
      nested.syncFromTarget({ kind: "attr" });
      dispatchInner(innerTransaction);
      nested.destroy();
    }).not.toThrow();
    expect(writes).toEqual([]);
    expect(attrDocument(outerEditor)).toEqual(richTextDoc("outside"));
  });
});

describe.each(["content", "attr"] as const)("outer transaction refusal for %s targets", (kind) => {
  function setup() {
    const original = "original";
    const outerEditor = makeEditor(
      kind === "content" ? outerDoc(original) : outerAttrDoc(richTextDoc(original)),
      { undoRedo: true },
    );
    const pos = findNodePos(outerEditor, `test_overlay_${kind}`);
    const node = outerEditor.state.doc.nodeAt(pos);
    if (!node) throw new Error("Missing nested target");
    const nested = createNestedRichTextEditor({
      outerEditor,
      extensions: makeExtensions(),
      target:
        kind === "content"
          ? { kind, node, getPos: () => pos }
          : {
              kind,
              read: () => attrDocument(outerEditor),
              write: (doc, dispatch) => writeAttrDocument(outerEditor, doc, dispatch),
            },
    });
    editors.add(nested.editor);
    function readOuter() {
      return kind === "content"
        ? fieldText(outerEditor)
        : attrDocument(outerEditor)?.content?.[0]?.content?.[0]?.text;
    }
    function sync() {
      const node = outerEditor.state.doc.nodeAt(pos);
      if (!node) throw new Error("Missing nested target");
      nested.syncFromTarget(kind === "content" ? { kind, node } : { kind });
    }
    return { nested, outerEditor, original, pos, readOuter, sync };
  }

  it("preserves content and selection on refusal and keeps the next edit undoable", () => {
    const { nested, outerEditor, original, pos, readOuter, sync } = setup();
    const inner = nested.editor;
    let reject = true;
    let filteredEdits = 0;
    outerEditor.registerPlugin(
      new Plugin({
        filterTransaction(transaction) {
          const targetBefore = transaction.before.nodeAt(pos);
          const targetAfter = transaction.doc.nodeAt(pos);
          if (targetBefore && targetAfter && targetBefore.eq(targetAfter)) return true;
          filteredEdits += 1;
          return !reject;
        },
      }),
    );
    inner.commands.setTextSelection({ from: 2, to: 4 });
    const selection = inner.state.selection;
    const outerState = outerEditor.state;
    let updates = 0;
    inner.on("update", () => {
      updates += 1;
    });

    inner.view.dispatch(inner.state.tr.insertText("rejected"));
    expect(outerEditor.state).toBe(outerState);
    expect(inner.getText()).toBe(original);
    expect(inner.state.selection.eq(selection)).toBe(true);
    expect(inner.can().undo()).toBe(false);
    expect(updates).toBe(0);
    expect(filteredEdits).toBe(1);

    reject = false;
    inner.view.dispatch(inner.state.tr.insertText("X"));
    expect(inner.getText()).toBe("oXginal");
    expect(readOuter()).toBe("oXginal");
    expect(inner.state.selection.from).toBe(3);
    expect(updates).toBe(1);
    expect(filteredEdits).toBe(2);

    expect(inner.commands.undo()).toBe(true);
    sync();
    expect(inner.getText()).toBe(original);
    expect(readOuter()).toBe(original);
    expect(inner.can().undo()).toBe(false);
    expect(inner.commands.redo()).toBe(true);
    sync();
    expect(inner.getText()).toBe("oXginal");
    expect(readOuter()).toBe("oXginal");

    const dispatch = inner.view.dispatch.bind(inner.view);
    const staleEdit = inner.state.tr.insertText("stale");
    nested.destroy();
    dispatch(staleEdit);
    sync();
    expect(inner.isDestroyed).toBe(true);
    expect(readOuter()).toBe("oXginal");
  });

  it("keeps a committed edit and its history when an outer update observer throws", () => {
    const { nested, outerEditor, original, readOuter, sync } = setup();
    const inner = nested.editor;
    const defect = new Error("Broken update observer");
    const fail = () => {
      throw defect;
    };
    outerEditor.on("update", fail);

    throws(
      () => inner.view.dispatch(inner.state.tr.insertText("X", 1)),
      (cause) => cause === defect,
    );
    expect(inner.getText()).toBe("Xoriginal");
    expect(readOuter()).toBe("Xoriginal");
    outerEditor.off("update", fail);
    expect(inner.commands.undo()).toBe(true);
    sync();
    expect(inner.getText()).toBe(original);
    expect(inner.commands.redo()).toBe(true);
    sync();
    expect(inner.getText()).toBe("Xoriginal");
  });

  it("reconciles to the latest owner when an earlier transaction listener commits and throws", () => {
    const { nested, outerEditor, pos, readOuter, sync } = setup();
    const inner = nested.editor;
    const defect = new Error("Broken transaction observer");
    const followUp = () => {
      outerEditor.off("transaction", followUp);
      if (kind === "content") {
        outerEditor.view.dispatch(outerEditor.state.tr.insertText("Y", pos + 2));
      } else {
        writeAttrDocument(outerEditor, richTextDoc("YXoriginal"));
      }
      throw defect;
    };
    outerEditor.on("transaction", followUp);

    throws(
      () => inner.view.dispatch(inner.state.tr.insertText("X", 1)),
      (cause) => cause === defect,
    );
    expect(readOuter()).toBe("YXoriginal");
    expect(inner.getText()).toBe("YXoriginal");
    expect(inner.commands.undo()).toBe(true);
    sync();
    expect(inner.getText()).toBe("original");
    expect(inner.commands.redo()).toBe(true);
    sync();
    expect(inner.getText()).toBe("YXoriginal");
  });

  it.each([false, true])(
    "keeps a refused root unapplied with a reentrant listener defect set to %s",
    (throwsAfterWrite) => {
      const { nested, outerEditor, original, pos, readOuter, sync } = setup();
      const defect = new Error("Broken before-transaction observer");
      const inner = nested.editor;
      let reject = true;
      outerEditor.registerPlugin(
        new Plugin({
          filterTransaction: (tr) => !reject || !tr.docChanged,
        }),
      );
      const afterFilter = () => {
        outerEditor.off("beforeTransaction", afterFilter);
        reject = false;
        if (kind === "content") {
          outerEditor.view.dispatch(outerEditor.state.tr.insertText("Y", pos + 2));
        } else {
          writeAttrDocument(outerEditor, richTextDoc("Yoriginal"));
        }
        if (throwsAfterWrite) throw defect;
      };
      outerEditor.on("beforeTransaction", afterFilter);

      inner.commands.setTextSelection(3);
      const before = inner.state;
      const attempt = () => inner.view.dispatch(inner.state.tr.insertText("X", 1));
      if (throwsAfterWrite) throws(attempt, (cause) => cause === defect);
      else attempt();
      expect(readOuter()).toBe("Yoriginal");
      expect(inner.getText()).toBe(original);
      expect(inner.state.doc).toBe(before.doc);
      expect(inner.state.selection).toBe(before.selection);

      sync();
      inner.view.dispatch(inner.state.tr.insertText("X", 1));
      expect(inner.getText()).toBe("XYoriginal");
      expect(readOuter()).toBe("XYoriginal");
      expect(inner.commands.undo()).toBe(true);
      sync();
      expect(inner.getText()).toBe(original);
      expect(inner.can().undo()).toBe(false);
      expect(inner.commands.redo()).toBe(true);
      sync();
      expect(inner.getText()).toBe("XYoriginal");
    },
  );

  it.each([
    { rejectSync: false, cursor: 2, appendBeforeCursor: false, expectedCursor: 2 },
    { rejectSync: true, cursor: 2, appendBeforeCursor: false, expectedCursor: 2 },
    { rejectSync: false, cursor: 7, appendBeforeCursor: true, expectedCursor: 10 },
    { rejectSync: true, cursor: 7, appendBeforeCursor: true, expectedCursor: 10 },
  ])(
    "preserves reentrant selection and prepared content with sync filter $rejectSync and append before cursor $appendBeforeCursor",
    ({ rejectSync, cursor, appendBeforeCursor, expectedCursor }) => {
      const { nested, outerEditor, readOuter } = setup();
      const inner = nested.editor;
      let documentFilters = 0;
      let documentAppends = 0;
      inner.registerPlugin(
        new Plugin({
          filterTransaction(tr) {
            if (!tr.docChanged) return true;
            documentFilters += 1;
            return !rejectSync || documentFilters === 1;
          },
          appendTransaction(transactions, _before, after) {
            if (!transactions.some((tr) => tr.docChanged)) return null;
            documentAppends += 1;
            return appendBeforeCursor
              ? after.tr.insertText("YY", 1)
              : after.tr.insertText("Y", after.doc.content.size - 1);
          },
        }),
      );
      outerEditor.on("update", () => {
        inner.commands.setTextSelection(cursor);
      });
      inner.commands.setTextSelection(5);
      inner.view.dispatch(inner.state.tr.insertText("X"));
      const expectedDocument = appendBeforeCursor ? "YYorigXinal" : "origXinalY";
      expect(readOuter()).toBe(expectedDocument);
      expect(inner.getText()).toBe(expectedDocument);
      expect(inner.state.selection.from).toBe(expectedCursor);
      expect({ documentFilters, documentAppends }).toEqual({
        documentFilters: 1,
        documentAppends: 1,
      });
    },
  );

  it("runs inner filters and append hooks once before publishing the accepted document", () => {
    const { nested, outerEditor, original, readOuter } = setup();
    const inner = nested.editor;
    let filters = 0;
    let appends = 0;
    let writes = 0;
    outerEditor.on("update", () => {
      writes += 1;
    });
    inner.registerPlugin(
      new Plugin({
        filterTransaction(tr) {
          filters += 1;
          return tr.getMeta("nested-test") !== "refuse";
        },
        appendTransaction(transactions, _before, after) {
          if (transactions.some((tr) => tr.getMeta("nested-test") === "accept")) {
            appends += 1;
            return after.tr.insertText("Y", 1);
          }
          return null;
        },
      }),
    );
    inner.view.dispatch(inner.state.tr.insertText("X", 1).setMeta("nested-test", "refuse"));
    expect(readOuter()).toBe(original);
    expect(inner.getText()).toBe(original);
    inner.view.dispatch(inner.state.tr.insertText("X", 1).setMeta("nested-test", "accept"));
    expect(readOuter()).toBe("YXoriginal");
    expect(inner.getText()).toBe("YXoriginal");
    expect({ filters, appends, writes }).toEqual({ filters: 2, appends: 1, writes: 1 });
  });

  it("propagates an outer filter defect without applying the nested edit", () => {
    const { nested, outerEditor, original, readOuter } = setup();
    const defect = new Error("Broken outer filter");
    outerEditor.registerPlugin(
      new Plugin({
        filterTransaction() {
          throw defect;
        },
      }),
    );
    const inner = nested.editor;

    expect(() => inner.view.dispatch(inner.state.tr.insertText("defect"))).toThrow(defect);
    expect(inner.getText()).toBe(original);
    expect(readOuter()).toBe(original);
  });
});

describe("private assessment feedback normalization", () => {
  function setupFeedback(document: ScaffoldRichTextDocument | null) {
    const outerEditor = makeEditor(outerAttrDoc(document), { undoRedo: true });
    const nested = createNestedRichTextEditor({
      outerEditor,
      extensions: makeExtensions(),
      target: {
        kind: "attr",
        read: () => attrDocument(outerEditor),
        write: (draft, dispatch) => {
          const feedback = richTextDocumentToAssessmentFeedback(draft);
          writeAttrDocument(
            outerEditor,
            feedback ? ScaffoldRichTextDocumentSchema.parse(feedback.document) : null,
            dispatch,
          );
        },
      },
    });
    editors.add(nested.editor);
    return {
      outerEditor,
      inner: nested.editor,
      sync: () => nested.syncFromTarget({ kind: "attr" }),
    };
  }

  it("retains accepted whitespace for the next keystroke and discards a filtered whitespace edit", () => {
    const { inner, outerEditor } = setupFeedback(null);
    let reject = true;
    outerEditor.registerPlugin(
      new Plugin({ filterTransaction: (tr) => !tr.docChanged || !reject }),
    );
    inner.view.dispatch(inner.state.tr.insertText(" "));
    expect(inner.state.doc.textContent).toBe("");
    reject = false;
    inner.view.dispatch(inner.state.tr.insertText(" "));
    expect(inner.state.doc.textContent).toBe(" ");
    expect(attrDocument(outerEditor)).toBeNull();
    inner.view.dispatch(inner.state.tr.insertText("word"));
    expect(inner.state.doc.textContent).toBe(" word");
    expect(attrDocument(outerEditor)).toEqual(richTextDoc(" word"));
  });

  it("removes stale text when clearing formatted paragraphs normalizes to null", () => {
    const { inner, outerEditor, sync } = setupFeedback(
      ScaffoldRichTextDocumentSchema.parse({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "first", marks: [{ type: "bold" }] }],
          },
          { type: "paragraph", content: [{ type: "text", text: "second" }] },
        ],
      }),
    );
    inner.view.dispatch(inner.state.tr.delete(8, 14).delete(1, 6));
    expect(inner.state.doc.textContent).toBe("");
    expect(attrDocument(outerEditor)).toBeNull();

    expect(inner.commands.undo()).toBe(true);
    sync();
    expect(inner.state.doc.textContent).toBe("firstsecond");
    expect(inner.commands.redo()).toBe(true);
    sync();
    expect(inner.state.doc.textContent).toBe("");
  });
});
