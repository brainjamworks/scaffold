import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";

import type { CheckedMutationResult } from "@/document/model/commands/checked-transactions";
import {
  resolveStableNode,
  type ResolvedStableNode,
  type StableNodeIdentity,
  type StableNodeResolution,
} from "@/document/model/identity/resolve-stable-node";

export type AuthoringNodeRef = StableNodeIdentity;
export type ResolvedAuthoringNode = ResolvedStableNode;

export interface AuthoringNodeTarget {
  editor: Editor;
  status: StableNodeResolution["status"];
  read(): ResolvedAuthoringNode | null;
  transact(
    mutation: (
      tr: Transaction,
      target: ResolvedAuthoringNode,
    ) => CheckedMutationResult<Transaction>,
    dispatch?: (transaction: Transaction) => void,
  ): CheckedMutationResult<Transaction>;
}

export function createAuthoringNodeTarget(
  editor: Editor,
  ref: AuthoringNodeRef,
): AuthoringNodeTarget {
  return {
    editor,
    get status() {
      return resolveStableNode(editor.state.doc, ref).status;
    },
    read() {
      if (editor.isDestroyed) return null;
      const resolution = resolveStableNode(editor.state.doc, ref);
      return resolution.status === "ready" ? resolution : null;
    },
    transact(mutation, dispatch) {
      if (editor.isDestroyed) return destroyedEditorFailure();

      const resolution = resolveStableNode(editor.state.doc, ref);
      if (resolution.status === "missing") return missingTargetFailure();
      if (resolution.status === "invalid") return invalidTargetFailure();

      const result = mutation(editor.state.tr, resolution);
      if (!result.ok) return result;
      if (editor.isDestroyed) return destroyedEditorFailure();

      if (dispatch) {
        // An injected dispatcher may stage the transaction for its caller to commit.
        dispatch(result.tr);
        return result;
      }
      return dispatchAuthoringTransaction(editor, result.tr);
    },
  };
}

function dispatchAuthoringTransaction(
  editor: Editor,
  tr: Transaction,
): CheckedMutationResult<Transaction> {
  // Tiptap emits transaction only after applying the root transaction.
  let applied = false;
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (transaction === tr) applied = true;
  };
  editor.on("transaction", onTransaction);
  try {
    editor.view.dispatch(tr);
  } finally {
    editor.off("transaction", onTransaction);
  }

  return applied
    ? { ok: true, tr }
    : {
        ok: false,
        issue: {
          code: "authoring_transaction_refused",
          message: "The editor rejected this change. Try saving again.",
        },
      };
}

function missingTargetFailure(): CheckedMutationResult<Transaction> {
  return {
    ok: false,
    issue: {
      code: "missing_authoring_target",
      message: "The authoring target no longer exists.",
    },
  };
}

function invalidTargetFailure(): CheckedMutationResult<Transaction> {
  return {
    ok: false,
    issue: {
      code: "invalid_authoring_target",
      message: "The authoring target identity is invalid.",
    },
  };
}

function destroyedEditorFailure(): CheckedMutationResult<Transaction> {
  return {
    ok: false,
    issue: {
      code: "destroyed_authoring_editor",
      message: "The authoring editor has been destroyed.",
    },
  };
}
