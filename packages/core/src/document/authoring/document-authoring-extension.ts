import { Extension, type EditorEvents } from "@tiptap/core";
import { Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import {
  createControlBindingRegistryStorageExtension,
  createControlCapabilityCatalogueStorageExtension,
} from "@/document/control-binding";
import type { DocumentTreeDefinitionLookup } from "@/document/model/document-tree";
import { createSemanticTargetInteractionEnvironmentStorageExtension } from "@/document/semantic-target-interaction";

import {
  createDocumentAuthoringLifecycle,
  type DocumentAuthoringLifecycle,
  type PreparedDocumentAuthoringTransaction,
} from "./document-authoring-lifecycle";
import { documentAuthoringPluginKey } from "./document-authoring-storage";

interface PendingUnmountedPrepared {
  readonly state: EditorState;
  readonly prepared: PreparedDocumentAuthoringTransaction | null;
}

interface DocumentAuthoringExtensionStorage {
  readonly pendingTransactionsByState: WeakMap<EditorState, readonly Transaction[]>;
  beforeTransactionListener: ((event: EditorEvents["beforeTransaction"]) => void) | null;
  transactionListener: ((event: EditorEvents["transaction"]) => void) | null;
  mountedView: EditorView | null;
  pendingUnmountedPrepared: PendingUnmountedPrepared | null;
}

export function createDocumentAuthoringExtension(definitions: DocumentTreeDefinitionLookup) {
  return Extension.create<Record<string, never>, DocumentAuthoringExtensionStorage>({
    name: "documentAuthoringLifecycle",

    addStorage() {
      return {
        pendingTransactionsByState: new WeakMap<EditorState, readonly Transaction[]>(),
        beforeTransactionListener: null,
        transactionListener: null,
        mountedView: null,
        pendingUnmountedPrepared: null,
      };
    },

    addExtensions() {
      const requireLifecycle = (
        state: Parameters<typeof documentAuthoringPluginKey.getState>[0],
      ): DocumentAuthoringLifecycle => {
        const lifecycle = documentAuthoringPluginKey.getState(state);
        if (!lifecycle) {
          throw new Error("Document authoring extension is not installed for this editor");
        }
        return lifecycle;
      };
      return [
        createControlCapabilityCatalogueStorageExtension({
          getCatalogue: (editor) =>
            requireLifecycle(editor.state).documentTree.getControlCapabilities(),
        }),
        createControlBindingRegistryStorageExtension({
          getRegistry: (editor) => requireLifecycle(editor.state).controlBindings,
        }),
        createSemanticTargetInteractionEnvironmentStorageExtension({
          getEnvironment: (editor) => requireLifecycle(editor.state).targetInteractions,
        }),
      ];
    },

    onBeforeCreate() {
      const storage = this.storage;
      const beforeTransactionListener = ({
        nextState,
      }: EditorEvents["beforeTransaction"]): void => {
        // When mounted, preparation runs at the view.updateState
        // boundary after all beforeTransaction listeners succeed. While unmounted,
        // prepare purely here so invalid duplicate IDs reject before editorState swaps
        // without mutating live stores until the transaction event confirms commit.
        if (storage.mountedView !== null) return;
        const prepared = preparePendingTransactions(storage.pendingTransactionsByState, nextState);
        storage.pendingUnmountedPrepared =
          prepared === undefined ? null : { state: nextState, prepared };
      };
      const transactionListener = (): void => {
        if (storage.mountedView !== null) return;
        const committedState = this.editor.state;
        const cached = storage.pendingUnmountedPrepared;
        storage.pendingUnmountedPrepared = null;
        let prepared: PreparedDocumentAuthoringTransaction | null | undefined;
        if (cached && cached.state === committedState) {
          prepared = cached.prepared;
          storage.pendingTransactionsByState.delete(committedState);
        } else {
          prepared = preparePendingTransactions(storage.pendingTransactionsByState, committedState);
          if (prepared !== undefined) {
            storage.pendingTransactionsByState.delete(committedState);
          }
        }
        const flush = prepared ? prepared.commit() : null;
        flush?.();
      };
      storage.beforeTransactionListener = beforeTransactionListener;
      storage.transactionListener = transactionListener;
      this.editor.on("beforeTransaction", beforeTransactionListener);
      this.editor.on("transaction", transactionListener);
    },

    onDestroy() {
      const beforeListener = this.storage.beforeTransactionListener;
      if (beforeListener) {
        this.editor.off("beforeTransaction", beforeListener);
        this.storage.beforeTransactionListener = null;
      }
      const txListener = this.storage.transactionListener;
      if (txListener) {
        this.editor.off("transaction", txListener);
        this.storage.transactionListener = null;
      }
      this.storage.mountedView = null;
      this.storage.pendingUnmountedPrepared = null;
      documentAuthoringPluginKey.getState(this.editor.state)?.dispose();
    },

    addProseMirrorPlugins() {
      const storage = this.storage;
      const pendingTransactionsByState = storage.pendingTransactionsByState;
      const stageCommittedState = (nextState: EditorState): (() => void) | null => {
        const prepared = preparePendingTransactions(pendingTransactionsByState, nextState);
        if (prepared === undefined) return null;
        pendingTransactionsByState.delete(nextState);
        return prepared ? prepared.commit() : null;
      };
      return [
        new Plugin<DocumentAuthoringLifecycle>({
          key: documentAuthoringPluginKey,
          state: {
            init: (_configuration, state) => createDocumentAuthoringLifecycle(state, definitions),
            apply: (transaction, lifecycle, oldState, newState) => {
              const previous = pendingTransactionsByState.get(oldState);
              pendingTransactionsByState.set(
                newState,
                previous ? [...previous, transaction] : [transaction],
              );
              return lifecycle;
            },
          },
          view: (initialView) => {
            storage.mountedView = initialView;
            storage.pendingUnmountedPrepared = null;

            const ownUpdateStateDescriptor = Object.getOwnPropertyDescriptor(
              initialView,
              "updateState",
            );
            const ownUpdateDescriptor = Object.getOwnPropertyDescriptor(initialView, "update");
            const invokeOriginalUpdateState = initialView.updateState.bind(initialView);
            const invokeOriginalUpdate = initialView.update.bind(initialView);

            const runWithPreparedState = (
              nextState: EditorState,
              applyToView: () => void,
            ): void => {
              const prepared = preparePendingTransactions(pendingTransactionsByState, nextState);
              if (prepared === undefined) {
                applyToView();
                return;
              }

              // ProseMirror assigns its public state field after validating view props
              // and before running DOM reconciliation. Prepare before that assignment
              // and install the snapshots at the assignment itself.
              const descriptor = Object.getOwnPropertyDescriptor(initialView, "state");
              if (!descriptor?.writable || !descriptor.configurable) {
                throw new Error("Expected ProseMirror view.state to be a writable own field");
              }
              const previousState = initialView.state;
              const publication: { flush: (() => void) | null } = { flush: null };
              let assigned = false;
              Object.defineProperty(initialView, "state", {
                configurable: true,
                enumerable: descriptor.enumerable ?? false,
                get: () => previousState,
                set: (state: EditorState) => {
                  Object.defineProperty(initialView, "state", { ...descriptor, value: state });
                  assigned = true;
                  if (state !== nextState) return;
                  pendingTransactionsByState.delete(nextState);
                  publication.flush = prepared?.commit() ?? null;
                },
              });
              try {
                applyToView();
              } catch (viewError) {
                // A reconciliation error leaves accepted snapshots live. Publish
                // them before propagating the error to the caller.
                if (publication.flush) {
                  try {
                    publication.flush();
                  } catch (notificationError) {
                    throw new AggregateError(
                      [viewError, notificationError],
                      "Authoring view application and publication both failed",
                    );
                  }
                }
                throw viewError;
              } finally {
                if (!assigned) Object.defineProperty(initialView, "state", descriptor);
              }
              publication.flush?.();
            };

            const wrappedUpdateState: EditorView["updateState"] = (nextState) => {
              runWithPreparedState(nextState, () => {
                invokeOriginalUpdateState(nextState);
              });
            };
            const wrappedUpdate: EditorView["update"] = (props) => {
              runWithPreparedState(props.state, () => {
                invokeOriginalUpdate(props);
              });
            };

            initialView.updateState = wrappedUpdateState;
            initialView.update = wrappedUpdate;

            stageCommittedState(initialView.state)?.();
            return {
              destroy: () => {
                if (initialView.updateState === wrappedUpdateState) {
                  if (ownUpdateStateDescriptor) {
                    Object.defineProperty(initialView, "updateState", ownUpdateStateDescriptor);
                  } else {
                    delete (initialView as { updateState?: EditorView["updateState"] }).updateState;
                  }
                }
                if (initialView.update === wrappedUpdate) {
                  if (ownUpdateDescriptor) {
                    Object.defineProperty(initialView, "update", ownUpdateDescriptor);
                  } else {
                    delete (initialView as { update?: EditorView["update"] }).update;
                  }
                }
                if (storage.mountedView === initialView) {
                  storage.mountedView = null;
                }
                storage.pendingUnmountedPrepared = null;
              },
            };
          },
        }),
      ];
    },
  });
}

function preparePendingTransactions(
  pendingTransactionsByState: WeakMap<EditorState, readonly Transaction[]>,
  state: EditorState,
): PreparedDocumentAuthoringTransaction | null | undefined {
  const transactions = pendingTransactionsByState.get(state);
  if (!transactions || transactions.length === 0) return undefined;
  return (
    documentAuthoringPluginKey.getState(state)?.prepareTransactions(transactions, state) ?? null
  );
}
