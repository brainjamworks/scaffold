import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import {
  createControlCapabilityCatalogue,
  type ControlCapabilityCatalogue,
} from "@/document/control-binding";
import type { ProjectedCourseStructure } from "@/document/model/course-structure";
import {
  buildDocumentTree,
  type DocumentTreeDefinitionLookup,
  type DocumentTreeSnapshot,
} from "@/document/model/document-tree";

import { projectAuthoringCourseStructure } from "../course-structure/project-authoring-course-structure";

export interface CreateDocumentTreeStoreInput {
  readonly document: ProseMirrorNode;
  readonly definitions: DocumentTreeDefinitionLookup;
}

export interface PreparedDocumentTreeUpdate {
  readonly snapshot: DocumentTreeSnapshot;
  commit(): () => void;
}

export class DocumentTreeStore {
  readonly #definitions: DocumentTreeDefinitionLookup;
  readonly #listeners = new Set<() => void>();
  #controlCapabilities: ControlCapabilityCatalogue;
  #courseStructure: ProjectedCourseStructure;
  #snapshot: DocumentTreeSnapshot;
  #notifiedRevision: number;
  #disposed = false;

  constructor({ document, definitions }: CreateDocumentTreeStoreInput) {
    this.#definitions = definitions;
    const projection = projectDocument(document, definitions, 0);
    this.#snapshot = projection.tree;
    this.#notifiedRevision = projection.tree.revision;
    this.#courseStructure = projection.courseStructure;
    this.#controlCapabilities = createControlCapabilityCatalogue({
      snapshot: projection.tree,
      definitions,
    });
  }

  readonly getSnapshot = (): DocumentTreeSnapshot => this.#snapshot;

  readonly getCourseStructure = (): ProjectedCourseStructure => this.#courseStructure;

  readonly getControlCapabilities = (): ControlCapabilityCatalogue => this.#controlCapabilities;

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.#disposed) return () => undefined;
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  updateDocument(document: ProseMirrorNode): void {
    this.stageDocumentUpdate(document)?.();
  }

  prepareDocumentUpdate(document: ProseMirrorNode): PreparedDocumentTreeUpdate | null {
    if (this.#disposed) return null;
    const projection = projectDocument(document, this.#definitions, this.#snapshot.revision + 1);
    const controlCapabilities = createControlCapabilityCatalogue({
      snapshot: projection.tree,
      definitions: this.#definitions,
    });

    return Object.freeze({
      snapshot: projection.tree,
      commit: () => {
        if (this.#disposed) return () => undefined;
        this.#courseStructure = projection.courseStructure;
        this.#controlCapabilities = controlCapabilities;
        this.#snapshot = projection.tree;
        return () => {
          this.#flushNotifications();
        };
      },
    });
  }

  stageDocumentUpdate(document: ProseMirrorNode): (() => void) | null {
    return this.prepareDocumentUpdate(document)?.commit() ?? null;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#notifiedRevision = this.#snapshot.revision;
    this.#listeners.clear();
  }

  #flushNotifications(): void {
    if (this.#disposed || this.#snapshot.revision === this.#notifiedRevision) return;
    this.#notifiedRevision = this.#snapshot.revision;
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

interface ProjectedDocument {
  readonly tree: DocumentTreeSnapshot;
  readonly courseStructure: ProjectedCourseStructure;
}

function projectDocument(
  document: ProseMirrorNode,
  definitions: DocumentTreeDefinitionLookup,
  revision: number,
): ProjectedDocument {
  const courseStructure = projectAuthoringCourseStructure(document);
  if (!courseStructure) {
    throw new Error("Cannot build document tree from invalid Course Structure");
  }

  return {
    tree: buildDocumentTree({
      doc: document,
      courseStructure,
      definitions,
      revision,
    }),
    courseStructure,
  };
}
