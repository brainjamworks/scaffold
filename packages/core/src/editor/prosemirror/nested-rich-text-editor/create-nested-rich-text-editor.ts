import { Editor, Extension, type Extensions, type JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Selection, Transaction } from "@tiptap/pm/state";

import {
  ScaffoldRichTextDocumentSchema,
  EmptyScaffoldRichTextDocument,
  isScaffoldRichTextDocumentEmpty,
  type ScaffoldRichTextDocument,
} from "@/schemas/rich-text";

import { isValidDocPos } from "../position/document-position";
import { readNodeViewPosition } from "../position/node-view-position";

import {
  mapInnerTransactionToOuter,
  NESTED_RICH_TEXT_EXTERNAL_SYNC_META,
  type MapInnerTransactionToOuterResult,
} from "./map-inner-transaction-to-outer";

export interface NestedRichTextContentTarget {
  kind: "content";
  node: ProseMirrorNode;
  getPos: () => number | undefined;
}

export interface NestedRichTextAttrTarget {
  kind: "attr";
  // Reads the committed value synchronously, including immediately after write.
  read: () => ScaffoldRichTextDocument | null | undefined;
  // Submit the intended root through dispatch, at most once and synchronously.
  write: (nextDoc: ScaffoldRichTextDocument, dispatch: (transaction: Transaction) => void) => void;
}

export type NestedRichTextEditorTarget = NestedRichTextContentTarget | NestedRichTextAttrTarget;

export interface NestedRichTextContentSyncTarget {
  kind: "content";
  node: ProseMirrorNode;
}

export interface NestedRichTextAttrSyncTarget {
  kind: "attr";
}

export type NestedRichTextEditorSyncTarget =
  | NestedRichTextContentSyncTarget
  | NestedRichTextAttrSyncTarget;

export interface CreateNestedRichTextEditorOptions {
  outerEditor: Editor;
  target: NestedRichTextEditorTarget;
  extensions: Extensions;
  editable?: boolean;
  onMappingFailure?: (
    result: Extract<MapInnerTransactionToOuterResult, { status: "failed" }>,
  ) => void;
}

export interface NestedRichTextEditorController {
  editor: Editor;
  destroy: () => void;
  syncFromTarget: (target: NestedRichTextEditorSyncTarget) => void;
}

export function createNestedRichTextEditor({
  editable,
  extensions,
  onMappingFailure,
  outerEditor,
  target,
}: CreateNestedRichTextEditorOptions): NestedRichTextEditorController {
  switch (target.kind) {
    case "content":
      return createContentTargetEditor({
        extensions,
        outerEditor,
        target,
        ...(editable !== undefined ? { editable } : {}),
        ...(onMappingFailure ? { onMappingFailure } : {}),
      });
    case "attr":
      return createAttrTargetEditor({
        extensions,
        outerEditor,
        target,
        ...(editable !== undefined ? { editable } : {}),
      });
  }
}

function createContentTargetEditor({
  editable,
  extensions,
  onMappingFailure,
  outerEditor,
  target,
}: CreateNestedRichTextEditorOptions & {
  target: NestedRichTextContentTarget;
}): NestedRichTextEditorController {
  let editor: Editor | null = null;
  let destroyed = false;
  const historyBridgeExtension = createOuterHistoryBridgeExtension(outerEditor);
  const bridgeExtension = Extension.create({
    name: "nestedRichTextContentBridge",
    priority: 1_000,
    dispatchTransaction({ transaction, next }) {
      if (destroyed || !editor || editor.isDestroyed) return;

      const currentEditor = editor;
      if (transaction.getMeta(NESTED_RICH_TEXT_EXTERNAL_SYNC_META) || !transaction.docChanged) {
        next(transaction);
        return;
      }

      dispatchNestedEdit(
        currentEditor,
        transaction,
        next,
        (candidate, before) => {
          // Preserve the root steps and include any document changes from inner append hooks.
          let innerTransaction = transaction;
          if (!transaction.doc.eq(candidate.doc)) {
            innerTransaction = before.tr;
            for (const step of transaction.steps) innerTransaction.step(step);
            innerTransaction.replaceWith(0, transaction.doc.content.size, candidate.doc.content);
          }
          const result = mapInnerTransactionToOuter({
            getPos: target.getPos,
            innerTransaction,
            outerState: outerEditor.state,
          });
          if (result.status === "failed") {
            onMappingFailure?.(result);
            return { status: "refused" };
          }
          if (result.status !== "mapped") return { status: "refused" };

          return observeOuterWrite(
            outerEditor,
            (dispatch) => dispatch(result.transaction),
            () => {
              const position = readNodeViewPosition(target.getPos);
              const document = outerEditor.state.doc;
              const node =
                position.status === "resolved" && isValidDocPos(document, position.pos)
                  ? document.nodeAt(position.pos)
                  : null;
              return node?.type === target.node.type
                ? currentEditor.schema.nodeFromJSON(contentDocFromNode(node))
                : null;
            },
          );
        },
        true,
      );
    },
  });

  editor = new Editor({
    extensions: [historyBridgeExtension, bridgeExtension, ...extensions],
    content: contentDocFromNode(target.node),
    ...(editable !== undefined ? { editable } : {}),
    editorProps: {
      handleKeyDown(_view, event) {
        return routeUndoRedoToOuterEditor(outerEditor, event);
      },
    },
  });
  const controllerEditor = editor;

  return {
    editor: controllerEditor,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      editor = null;
      controllerEditor.destroy();
    },
    syncFromTarget(syncTarget) {
      if (destroyed || controllerEditor.isDestroyed || syncTarget.kind !== "content") return;
      syncContentFromNode(controllerEditor, syncTarget.node);
    },
  };
}

function createAttrTargetEditor({
  editable,
  extensions,
  outerEditor,
  target,
}: CreateNestedRichTextEditorOptions & {
  target: NestedRichTextAttrTarget;
}): NestedRichTextEditorController {
  let editor: Editor | null = null;
  let destroyed = false;

  const historyBridgeExtension = createOuterHistoryBridgeExtension(outerEditor);
  const bridgeExtension = Extension.create({
    name: "nestedRichTextAttrBridge",
    priority: 1_000,
    dispatchTransaction({ transaction, next }) {
      if (destroyed || !editor || editor.isDestroyed) return;

      if (transaction.getMeta(NESTED_RICH_TEXT_EXTERNAL_SYNC_META) || !transaction.docChanged) {
        next(transaction);
        return;
      }

      const currentEditor = editor;
      dispatchNestedEdit(currentEditor, transaction, next, (candidate) => {
        const parsed = ScaffoldRichTextDocumentSchema.safeParse(candidate.doc.toJSON());
        if (!parsed.success) return { status: "refused" };

        return observeOuterWrite(
          outerEditor,
          (dispatch) => target.write(parsed.data, dispatch),
          () => {
            const document = readAttrDocument(target);
            const committed = currentEditor.schema.nodeFromJSON(document);
            // Feedback writers persist empty drafts as null. Keep the draft's
            // whitespace and structure for typing while the stored field is empty.
            return committed.eq(currentEditor.schema.nodeFromJSON(EmptyScaffoldRichTextDocument)) &&
              isScaffoldRichTextDocumentEmpty(parsed.data)
              ? candidate.doc
              : committed;
          },
        );
      });
    },
  });

  editor = new Editor({
    extensions: [historyBridgeExtension, bridgeExtension, ...extensions],
    content: readAttrDocument(target),
    ...(editable !== undefined ? { editable } : {}),
    editorProps: {
      handleKeyDown(_view, event) {
        return routeUndoRedoToOuterEditor(outerEditor, event);
      },
    },
  });
  const controllerEditor = editor;

  return {
    editor: controllerEditor,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      editor = null;
      controllerEditor.destroy();
    },
    syncFromTarget(syncTarget) {
      if (destroyed || controllerEditor.isDestroyed || syncTarget.kind !== "attr") return;
      syncAttrFromTarget(controllerEditor, target);
    },
  };
}

type OuterWrite =
  | { status: "refused" }
  | {
      status: "committed";
      document: ProseMirrorNode | null;
      superseded: boolean;
      defect?: { cause: unknown };
    };

function dispatchNestedEdit(
  editor: Editor,
  transaction: Transaction,
  next: (transaction: Transaction) => void,
  publish: (candidate: EditorState, before: EditorState) => OuterWrite,
  allowLocalContent = false,
): void {
  const before = editor.state;
  const refused = Symbol("nested rich-text write refused");
  let reconcile: ProseMirrorNode | null = null;
  let defect: { cause: unknown } | undefined;
  let selectionToRestore: { selection: Selection; candidate: EditorState } | undefined;
  let appended: readonly Transaction[] = [];

  // Tiptap exposes the actual filtered and appended candidate before updating
  // the view. The sentinel vetoes only this dispatch without rerunning plugins.
  const onBeforeTransaction = ({
    transaction: root,
    nextState,
  }: {
    transaction: Transaction;
    nextState: EditorState;
  }) => {
    if (root !== transaction || nextState === before) return;

    const result = publish(nextState, before);
    if (result.status === "refused") throw refused;
    defect = result.defect;

    if (editor.isDestroyed || !result.document) throw refused;
    // A content editor can have an editor-local trailing block from setup.
    // Reconcile if the owner changed or a reentrant edit changed the inner document.
    const current = editor.state;
    if (
      current.doc !== before.doc ||
      ((!allowLocalContent || defect || result.superseded) && !result.document.eq(nextState.doc))
    ) {
      reconcile = result.document;
      throw refused;
    }

    // Let Tiptap install the prepared candidate. Map any reentrant selection
    // through its already-applied steps without issuing another document edit.
    if (!current.selection.eq(before.selection)) {
      selectionToRestore = { selection: current.selection, candidate: nextState };
    }
  };
  const onTransaction = ({
    transaction: root,
    appendedTransactions,
  }: {
    transaction: Transaction;
    appendedTransactions: Transaction[];
  }) => {
    if (root === transaction) appended = appendedTransactions;
  };

  editor.on("beforeTransaction", onBeforeTransaction);
  editor.on("transaction", onTransaction);
  try {
    try {
      next(transaction);
    } catch (cause) {
      if (cause !== refused) throw cause;
    } finally {
      editor.off("beforeTransaction", onBeforeTransaction);
      editor.off("transaction", onTransaction);
    }

    if (!editor.isDestroyed) {
      if (reconcile) {
        syncDocument(editor, reconcile, true);
      } else if (selectionToRestore && editor.state === selectionToRestore.candidate) {
        let selection = selectionToRestore.selection.map(transaction.doc, transaction.mapping);
        for (const tr of appended) selection = selection.map(tr.doc, tr.mapping);
        if (!selection.eq(editor.state.selection)) {
          editor.view.dispatch(editor.state.tr.setSelection(selection));
        }
      }
    }
  } catch (cause) {
    if (defect) {
      throw new AggregateError(
        [defect.cause, cause],
        "Outer write and nested reconciliation failed",
      );
    }
    throw cause;
  }
  if (defect) throw defect.cause;
}

function observeOuterWrite(
  editor: Editor,
  write: (dispatch: (transaction: Transaction) => void) => void,
  read: () => ProseMirrorNode | null,
): OuterWrite {
  let expectedRoot: Transaction | undefined;
  let initialDocument: ProseMirrorNode | undefined;
  let candidate: { root: Transaction; document: ProseMirrorNode } | undefined;
  let committed = false;
  let defect: { cause: unknown } | undefined;

  const onBeforeTransaction = ({
    transaction,
    nextState,
  }: {
    transaction: Transaction;
    nextState: EditorState;
  }) => {
    // A subsequent dispatch can witness installation even if an earlier
    // transaction listener prevented our transaction callback from running.
    if (
      candidate &&
      candidate.document !== initialDocument &&
      editor.state.doc === candidate.document
    ) {
      committed = true;
    }

    if (transaction === expectedRoot && transaction.docChanged) {
      candidate = { root: transaction, document: nextState.doc };
    }
  };
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (transaction === candidate?.root) committed = true;
  };

  editor.on("beforeTransaction", onBeforeTransaction);
  editor.on("transaction", onTransaction);
  try {
    write((transaction) => {
      if (expectedRoot) throw new Error("Nested rich-text writer dispatched more than one root");
      expectedRoot = transaction;
      initialDocument = editor.state.doc;
      editor.view.dispatch(transaction);
    });
  } catch (cause) {
    defect = { cause };
  } finally {
    editor.off("beforeTransaction", onBeforeTransaction);
    editor.off("transaction", onTransaction);
  }

  const currentDocument = editor.state.doc;
  if (
    candidate &&
    (committed ||
      (candidate.document !== initialDocument && candidate.document === currentDocument))
  ) {
    return {
      status: "committed",
      document: editor.isDestroyed ? null : read(),
      superseded: candidate.document !== currentDocument,
      ...(defect && { defect }),
    };
  }
  if (defect) throw defect.cause;
  return { status: "refused" };
}

function syncContentFromNode(editor: Editor, node: ProseMirrorNode): void {
  syncDocument(editor, editor.schema.nodeFromJSON(contentDocFromNode(node)));
}

function syncAttrFromTarget(editor: Editor, target: NestedRichTextAttrTarget): void {
  syncDocument(editor, editor.schema.nodeFromJSON(readAttrDocument(target)));
}

function syncDocument(editor: Editor, nextDoc: ProseMirrorNode, preserveSelection = false): void {
  const state = editor.state;
  if (state.doc.eq(nextDoc)) return;

  const transaction =
    (preserveSelection ? changeDocumentContent(state.tr, nextDoc) : null) ??
    state.tr.replaceWith(0, state.doc.content.size, nextDoc.content);
  editor.view.dispatch(transaction.setMeta(NESTED_RICH_TEXT_EXTERNAL_SYNC_META, true));
}

function changeDocumentContent(
  transaction: Transaction,
  nextDoc: ProseMirrorNode,
): Transaction | null {
  const current = transaction.doc.content;
  const next = nextDoc.content;
  const start = current.findDiffStart(next);
  const end = current.findDiffEnd(next);
  if (start === null || !end) return null;

  // The matching prefix and suffix can overlap when repeated text was inserted.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  transaction.replace(start, end.a + overlap, nextDoc.slice(start, end.b + overlap));
  // ProseMirror can fit a replacement by opening or wrapping structural nodes.
  return transaction.doc.eq(nextDoc) ? transaction : null;
}

function contentDocFromNode(node: ProseMirrorNode): JSONContent {
  return ScaffoldRichTextDocumentSchema.parse({
    type: "doc",
    content: node.content.toJSON(),
  });
}

function readAttrDocument(target: NestedRichTextAttrTarget): ScaffoldRichTextDocument {
  return target.read() ?? EmptyScaffoldRichTextDocument;
}

function createOuterHistoryBridgeExtension(outerEditor: Editor): Extension {
  return Extension.create({
    name: "nestedRichTextOuterHistoryBridge",
    priority: 1_000,
    addCommands() {
      return {
        undo:
          () =>
          ({ dispatch }) =>
            runOuterHistoryCommand(outerEditor, "undo", dispatch !== undefined) ?? false,
        redo:
          () =>
          ({ dispatch }) =>
            runOuterHistoryCommand(outerEditor, "redo", dispatch !== undefined) ?? false,
      };
    },
  });
}

function routeUndoRedoToOuterEditor(outerEditor: Editor, event: KeyboardEvent): boolean {
  const shortcut = undoRedoShortcut(event);
  if (!shortcut) return false;

  const handled = runOuterHistoryCommand(outerEditor, shortcut);
  if (handled === null) return false;

  event.preventDefault();
  return handled;
}

function runOuterHistoryCommand(
  outerEditor: Editor,
  command: "undo" | "redo",
  dispatch = true,
): boolean | null {
  const runCommand = dispatch ? outerEditor.commands[command] : outerEditor.can()[command];
  if (typeof runCommand !== "function") return null;
  return runCommand();
}

function undoRedoShortcut(event: KeyboardEvent): "undo" | "redo" | null {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey) return null;

  const key = event.key.toLowerCase();
  if (key === "z" && event.shiftKey) return "redo";
  if (key === "z") return "undo";
  if (key === "y") return "redo";

  return null;
}
