import type { EmbeddedNodeId } from "@scaffold/contracts";
import { PluginKey, Transaction, type EditorState } from "@tiptap/pm/state";

import type { ProjectedCourseStructure } from "@/document/model/course-structure";
import type { DocumentTreeSnapshot } from "@/document/model/document-tree";
import type { SemanticTargetInteractionCoordinator } from "@/document/semantic-target-interaction";
import {
  AuthoringLayerState,
  type AuthoringLayerActivationRegistry,
} from "@/document/authoring/layers/authoring-layer-state";

import {
  EditorNavigationCoordinator,
  type EditorNavigationEditor,
  type EditorNavigationEnvironment,
  type EditorNavigationOptions,
  type EditorNavigationResult,
} from "./editor-navigation";
import {
  readEditorSelectionTransactionsMeta,
  type EditorSelectionOrigin,
} from "./editor-selection-origin";
import { projectEditorSelection } from "./editor-selection-projection";

const preservedComponentSelectionKey = new PluginKey<EmbeddedNodeId>(
  "editorPreservedComponentSelection",
);

/**
 * Tags a structural transaction that restores ProseMirror selection so
 * `EditorNavigationController` preserves an active `"component"` selection
 * without publishing a transient `"editor"` selection or opening hidden Layers.
 */
export function preserveComponentSelectionInTransaction(
  transaction: Transaction,
  intendedId: EmbeddedNodeId,
): Transaction {
  return transaction.setMeta(preservedComponentSelectionKey, intendedId);
}

export interface EditorSelectionSnapshot {
  readonly selectedId: EmbeddedNodeId | null;
  readonly selectionOrigin: EditorSelectionOrigin | null;
}

export interface PreparedEditorSelectionUpdate {
  commit(): (() => void) | null;
}

export interface CreateEditorNavigationControllerInput {
  readonly state: EditorState;
  readonly getDocumentTree: () => DocumentTreeSnapshot;
  readonly getCourseStructure: () => ProjectedCourseStructure;
  readonly targetInteractions: SemanticTargetInteractionCoordinator;
  readonly layerActivationRegistry: AuthoringLayerActivationRegistry;
  readonly onEnvironmentChanged?: (environment: EditorNavigationEnvironment | null) => void;
  readonly editor?: EditorNavigationEditor;
  readonly environment?: EditorNavigationEnvironment;
}

export class EditorNavigationController {
  readonly authoringLayers: AuthoringLayerState;
  readonly #getDocumentTree: () => DocumentTreeSnapshot;
  readonly #listeners = new Set<() => void>();
  readonly #navigation: EditorNavigationCoordinator;
  readonly #onEnvironmentChanged: (environment: EditorNavigationEnvironment | null) => void;
  #documentTree: DocumentTreeSnapshot;
  #snapshot: EditorSelectionSnapshot;
  #notifiedSnapshot: EditorSelectionSnapshot;
  #disposed = false;

  constructor({
    state,
    getDocumentTree,
    getCourseStructure,
    targetInteractions,
    layerActivationRegistry,
    onEnvironmentChanged = () => undefined,
    editor,
    environment,
  }: CreateEditorNavigationControllerInput) {
    this.#getDocumentTree = getDocumentTree;
    this.#onEnvironmentChanged = onEnvironmentChanged;
    this.#documentTree = getDocumentTree();
    const selectedId = projectEditorSelection(state.selection, this.#documentTree.itemById);
    this.#snapshot = createSelectionSnapshot(selectedId, selectedId ? "editor" : null);
    this.#notifiedSnapshot = this.#snapshot;
    this.authoringLayers = new AuthoringLayerState({
      documentTree: this.#documentTree,
      activationRegistry: layerActivationRegistry,
    });
    if (selectedId) this.authoringLayers.openAncestorsForTarget(this.#documentTree, selectedId);
    this.#navigation = new EditorNavigationCoordinator({
      targetInteractions,
      getDocumentTree,
      getCourseStructure,
      ...(editor ? { editor } : {}),
      ...(environment ? { environment } : {}),
    });
  }

  readonly getSelectionSnapshot = (): EditorSelectionSnapshot => this.#snapshot;

  readonly subscribeSelection = (listener: () => void): (() => void) => {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  showTarget(
    id: EmbeddedNodeId,
    options: EditorNavigationOptions,
  ): Promise<EditorNavigationResult> {
    return this.#navigation.showTarget(id, options);
  }

  reportComponentSelection(id: EmbeddedNodeId): void {
    if (!this.#getDocumentTree().itemById.has(id)) {
      if (import.meta.env.DEV) {
        console.warn(`Ignored component selection for unexposed document item "${id}".`);
      }
      return;
    }
    this.#navigation.interrupt();
    this.#replaceSelection(id, "component");
  }

  applySelectionTransaction(transaction: Transaction, state: EditorState): void {
    this.applySelectionTransactions([transaction], state);
  }

  applySelectionTransactions(transactions: readonly Transaction[], state: EditorState): void {
    this.stageSelectionTransactions(transactions, state)?.();
  }

  prepareSelectionTransactions(
    transactions: readonly Transaction[],
    state: EditorState,
    nextTree: DocumentTreeSnapshot = this.#getDocumentTree(),
  ): PreparedEditorSelectionUpdate | null {
    if (this.#disposed || transactions.length === 0) return null;
    const docChanged = transactions.some((transaction) => transaction.docChanged);
    const selectionSet = transactions.some((transaction) => transaction.selectionSet);
    const transactionMeta = readEditorSelectionTransactionsMeta(transactions);
    const preservedComponentId = transactionMeta
      ? null
      : readPreservedComponentSelectionMeta(transactions);
    if (!docChanged && !selectionSet && !transactionMeta && !preservedComponentId) {
      return null;
    }

    const previous = this.#snapshot;
    const shouldInterruptNavigation =
      (selectionSet && !transactionMeta && !preservedComponentId) ||
      transactionMeta?.origin === "editor";

    let selectedId = docChanged
      ? reconcileSelectedId(previous.selectedId, this.#documentTree, nextTree)
      : previous.selectedId;
    let selectionOrigin = selectedId ? previous.selectionOrigin : null;

    let shouldOpenSelectionAncestors = false;
    if (docChanged && !selectionSet && previous.selectionOrigin === "editor") {
      selectedId = projectEditorSelection(state.selection, nextTree.itemById);
      selectionOrigin = selectedId ? "editor" : null;
      shouldOpenSelectionAncestors = true;
    } else if (selectionSet || transactionMeta || preservedComponentId) {
      if (transactionMeta && nextTree.itemById.has(transactionMeta.intendedId)) {
        selectedId = transactionMeta.intendedId;
        selectionOrigin = transactionMeta.origin;
        shouldOpenSelectionAncestors = true;
      } else if (preservedComponentId && nextTree.itemById.has(preservedComponentId)) {
        selectedId = preservedComponentId;
        selectionOrigin = "component";
        shouldOpenSelectionAncestors = false;
      } else {
        selectedId = projectEditorSelection(state.selection, nextTree.itemById);
        selectionOrigin = selectedId ? "editor" : null;
        shouldOpenSelectionAncestors = true;
      }
    }

    const preparedLayers = this.authoringLayers.prepareUpdate({
      documentTree: nextTree,
      reconcile: docChanged,
      openTargetId: selectedId && shouldOpenSelectionAncestors ? selectedId : null,
    });

    return Object.freeze({
      commit: () => {
        if (this.#disposed) return null;
        if (shouldInterruptNavigation) {
          this.#navigation.interrupt();
        }
        const flushLayers = preparedLayers ? preparedLayers.commit() : null;
        this.#documentTree = nextTree;
        if (
          selectedId !== this.#snapshot.selectedId ||
          selectionOrigin !== this.#snapshot.selectionOrigin
        ) {
          this.#snapshot = createSelectionSnapshot(selectedId, selectionOrigin);
        }
        const hasSelectionNotification =
          this.#snapshot.selectedId !== this.#notifiedSnapshot.selectedId ||
          this.#snapshot.selectionOrigin !== this.#notifiedSnapshot.selectionOrigin;
        if (!flushLayers && !hasSelectionNotification) return null;
        return () => {
          if (this.#disposed) return;
          let firstError: unknown;
          let hasError = false;
          if (flushLayers) {
            try {
              flushLayers();
            } catch (error) {
              hasError = true;
              firstError = error;
            }
          }
          if (!this.#disposed) {
            try {
              this.#flushSelectionNotifications();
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
  }

  stageSelectionTransactions(
    transactions: readonly Transaction[],
    state: EditorState,
  ): (() => void) | null {
    return this.prepareSelectionTransactions(transactions, state)?.commit() ?? null;
  }

  setEditor(editor: EditorNavigationEditor): void {
    this.#navigation.setEditor(editor);
  }

  setEnvironment(environment: EditorNavigationEnvironment): void {
    this.#navigation.setEnvironment(environment);
    this.#onEnvironmentChanged(environment);
  }

  clearEnvironment(): void {
    this.#navigation.clearEnvironment();
    this.#onEnvironmentChanged(null);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#notifiedSnapshot = this.#snapshot;
    this.#navigation.dispose();
    this.authoringLayers.dispose();
    this.#onEnvironmentChanged(null);
    this.#listeners.clear();
  }

  #replaceSelection(selectedId: EmbeddedNodeId, selectionOrigin: EditorSelectionOrigin): void {
    if (
      selectedId === this.#snapshot.selectedId &&
      selectionOrigin === this.#snapshot.selectionOrigin
    ) {
      return;
    }
    this.#snapshot = createSelectionSnapshot(selectedId, selectionOrigin);
    this.#flushSelectionNotifications();
  }

  #flushSelectionNotifications(): void {
    if (this.#disposed) return;
    if (
      this.#snapshot.selectedId === this.#notifiedSnapshot.selectedId &&
      this.#snapshot.selectionOrigin === this.#notifiedSnapshot.selectionOrigin
    ) {
      return;
    }
    this.#notifiedSnapshot = this.#snapshot;
    let firstError: unknown;
    let hasError = false;
    for (const listener of [...this.#listeners]) {
      if (this.#disposed || !this.#listeners.has(listener)) continue;
      try {
        listener();
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
      }
    }
    if (hasError) throw firstError;
  }
}

function createSelectionSnapshot(
  selectedId: EmbeddedNodeId | null,
  selectionOrigin: EditorSelectionOrigin | null,
): EditorSelectionSnapshot {
  return Object.freeze({ selectedId, selectionOrigin });
}

function readPreservedComponentSelectionMeta(
  transactions: readonly Transaction[],
): EmbeddedNodeId | null {
  for (let index = transactions.length - 1; index >= 0; index -= 1) {
    const direct = transactions[index]?.getMeta(preservedComponentSelectionKey);
    if (direct) return direct;
  }
  for (let index = transactions.length - 1; index >= 0; index -= 1) {
    const transaction = transactions[index];
    if (!transaction) continue;
    const inherited = readPreservedComponentSelectionFromChain(transaction);
    if (inherited) return inherited;
  }
  return null;
}

function readPreservedComponentSelectionFromChain(transaction: Transaction): EmbeddedNodeId | null {
  const visited = new Set<Transaction>();
  let current = transaction;
  while (!visited.has(current)) {
    visited.add(current);
    const direct = current.getMeta(preservedComponentSelectionKey);
    if (direct) return direct;
    const appended: unknown = current.getMeta("appendedTransaction");
    if (!(appended instanceof Transaction)) return null;
    current = appended;
  }
  return null;
}

function reconcileSelectedId(
  selectedId: EmbeddedNodeId | null,
  previousTree: DocumentTreeSnapshot,
  currentTree: DocumentTreeSnapshot,
): EmbeddedNodeId | null {
  let candidate = selectedId;
  while (candidate && !currentTree.itemById.has(candidate)) {
    candidate = previousTree.parentById.get(candidate) ?? null;
  }
  return candidate;
}
