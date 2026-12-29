import { Extension, type Editor } from "@tiptap/core";

import type { InsertCatalog } from "@/editor/insertion/insert-catalog";
import type { SurfaceCreationCatalog } from "@/editor/surfaces/authoring/surface-creation-catalog";

const SCAFFOLD_AUTHORING_CATALOGUES_STORAGE = "scaffoldAuthoringCatalogues";

export interface ScaffoldAuthoringCatalogues {
  readonly inDocument: InsertCatalog;
  readonly surfaceCreation: SurfaceCreationCatalog;
}

export interface ScaffoldAuthoringCataloguesStorage {
  readonly catalogues: ScaffoldAuthoringCatalogues;
}

export function createScaffoldAuthoringCataloguesStorageExtension(
  catalogues: ScaffoldAuthoringCatalogues,
) {
  return Extension.create<Record<string, never>, ScaffoldAuthoringCataloguesStorage>({
    name: SCAFFOLD_AUTHORING_CATALOGUES_STORAGE,

    addStorage() {
      return { catalogues };
    },

    onBeforeCreate() {
      Object.freeze(this.storage);
    },
  });
}

export function getScaffoldAuthoringCataloguesForEditor(
  editor: Editor,
): ScaffoldAuthoringCatalogues {
  const storage = editor.storage.scaffoldAuthoringCatalogues;

  if (!storage?.catalogues) {
    throw new Error("Scaffold authoring catalogues extension is not installed for this editor");
  }

  return storage.catalogues;
}

declare module "@tiptap/core" {
  interface Storage {
    scaffoldAuthoringCatalogues?: ScaffoldAuthoringCataloguesStorage;
  }
}
