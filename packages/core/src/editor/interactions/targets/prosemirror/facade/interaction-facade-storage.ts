import type { Editor } from "@tiptap/core";

import { createInteractionStore, type InteractionStore } from "../../facade/interaction-store";

declare module "@tiptap/core" {
  interface Storage {
    scaffoldInteractionOwner?: ScaffoldInteractionOwnerStorage;
  }
}

export interface ScaffoldInteractionOwnerStorage {
  facadeStore: InteractionStore;
}

export function createScaffoldInteractionOwnerStorage(): ScaffoldInteractionOwnerStorage {
  return {
    facadeStore: createInteractionStore(),
  };
}

export function getInteractionFacadeStoreForEditor(editor: Editor): InteractionStore {
  const facadeStore = findInteractionFacadeStoreForEditor(editor);
  if (!facadeStore) {
    throw new Error("Scaffold interaction-owner extension is not installed for this editor");
  }
  return facadeStore;
}

export function findInteractionFacadeStoreForEditor(editor: Editor): InteractionStore | null {
  return editor.storage.scaffoldInteractionOwner?.facadeStore ?? null;
}
