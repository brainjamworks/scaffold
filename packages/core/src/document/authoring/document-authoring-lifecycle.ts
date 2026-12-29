import type { EditorState, Transaction } from "@tiptap/pm/state";

import {
  createControlBindingRegistry,
  type ControlBindingRegistry,
  type ControlBindingRegistryPort,
} from "@/document/control-binding";
import type { DocumentTreeDefinitionLookup } from "@/document/model/document-tree";
import {
  createSemanticTargetInteractionEnvironment,
  type SemanticTargetInteractionEnvironment,
  type SemanticTargetInteractionEnvironmentOwner,
} from "@/document/semantic-target-interaction";

import { DocumentTreeStore } from "./document-tree/document-tree-store";
import { EditorNavigationController } from "./editor-navigation/editor-navigation-controller";
import type { EditorNavigationEnvironment } from "./editor-navigation/editor-navigation";

export interface PreparedDocumentAuthoringTransaction {
  commit(): (() => void) | null;
}

export interface DocumentAuthoringLifecycle {
  readonly documentTree: DocumentTreeStore;
  readonly editorNavigation: EditorNavigationController;
  readonly controlBindings: ControlBindingRegistryPort;
  readonly targetInteractions: SemanticTargetInteractionEnvironment;
  applyTransaction(transaction: Transaction, state: EditorState): void;
  applyTransactions(transactions: readonly Transaction[], state: EditorState): void;
  prepareTransactions(
    transactions: readonly Transaction[],
    state: EditorState,
  ): PreparedDocumentAuthoringTransaction | null;
  stageTransactions(transactions: readonly Transaction[], state: EditorState): (() => void) | null;
  dispose(): void;
}

export function createDocumentAuthoringLifecycle(
  state: EditorState,
  definitions: DocumentTreeDefinitionLookup,
): DocumentAuthoringLifecycle {
  const documentTree = new DocumentTreeStore({ document: state.doc, definitions });
  let navigationEnvironment: EditorNavigationEnvironment | null = null;
  const controlBindingRegistry: ControlBindingRegistry = createControlBindingRegistry({
    requireOwnerControlDefinition: (ownerId) =>
      documentTree.getControlCapabilities().requireOwnerControlDefinition(ownerId),
    requireOwnedTargetCapabilities: (ownerId, targetId) =>
      documentTree.getControlCapabilities().requireOwnedTargetCapabilities(ownerId, targetId),
  });
  const controlBindings: ControlBindingRegistryPort = Object.freeze({
    register: (binding) => controlBindingRegistry.register(binding),
    get: (ownerId) => controlBindingRegistry.get(ownerId),
    notifyWhenOwnersMounted: (ownerIds, listener) =>
      controlBindingRegistry.notifyWhenOwnersMounted(ownerIds, listener),
  });
  const targetInteractionOwner: SemanticTargetInteractionEnvironmentOwner =
    createSemanticTargetInteractionEnvironment({
      getSemantics: documentTree.getSnapshot,
      getCourseStructure: documentTree.getCourseStructure,
      surfacePresentation: {
        presentSurface: async (surfaceId, signal) => {
          if (signal.aborted) return;
          const environment = navigationEnvironment;
          if (!environment) {
            throw new Error("Authoring editor navigation environment is not mounted");
          }
          await environment.presentSurface(surfaceId);
        },
      },
    });
  const editorNavigation = new EditorNavigationController({
    state,
    getDocumentTree: documentTree.getSnapshot,
    getCourseStructure: documentTree.getCourseStructure,
    targetInteractions: targetInteractionOwner.environment.coordinator,
    layerActivationRegistry: targetInteractionOwner.environment.registry,
    onEnvironmentChanged: (environment) => {
      navigationEnvironment = environment;
    },
  });
  let disposed = false;

  const prepareTransactions = (
    transactions: readonly Transaction[],
    nextState: EditorState,
  ): PreparedDocumentAuthoringTransaction | null => {
    if (disposed || transactions.length === 0) return null;
    const preparedTree = transactions.some((transaction) => transaction.docChanged)
      ? documentTree.prepareDocumentUpdate(nextState.doc)
      : null;
    const nextTree = preparedTree ? preparedTree.snapshot : documentTree.getSnapshot();
    const preparedSelection = editorNavigation.prepareSelectionTransactions(
      transactions,
      nextState,
      nextTree,
    );
    if (!preparedTree && !preparedSelection) return null;
    return Object.freeze({
      commit() {
        if (disposed) return null;
        const notifyTree = preparedTree ? preparedTree.commit() : null;
        const notifySelection = preparedSelection ? preparedSelection.commit() : null;
        if (!notifyTree && !notifySelection) return null;
        return () => {
          if (disposed) return;
          let firstError: unknown;
          let hasError = false;
          if (notifyTree) {
            try {
              notifyTree();
            } catch (error) {
              hasError = true;
              firstError = error;
            }
          }
          if (!disposed && notifySelection) {
            try {
              notifySelection();
            } catch (error) {
              if (!hasError) {
                hasError = true;
                firstError = error;
              }
            }
          }
          if (hasError) throw firstError;
        };
      },
    });
  };

  const stageTransactions = (
    transactions: readonly Transaction[],
    nextState: EditorState,
  ): (() => void) | null => {
    return prepareTransactions(transactions, nextState)?.commit() ?? null;
  };

  const applyTransactions = (
    transactions: readonly Transaction[],
    nextState: EditorState,
  ): void => {
    stageTransactions(transactions, nextState)?.();
  };

  return Object.freeze({
    documentTree,
    editorNavigation,
    controlBindings,
    targetInteractions: targetInteractionOwner.environment,
    applyTransaction(transaction: Transaction, nextState: EditorState) {
      applyTransactions([transaction], nextState);
    },
    applyTransactions,
    prepareTransactions,
    stageTransactions,
    dispose() {
      if (disposed) return;
      disposed = true;
      navigationEnvironment = null;
      editorNavigation.dispose();
      controlBindingRegistry.dispose();
      targetInteractionOwner.dispose();
      documentTree.dispose();
    },
  });
}
