import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import { useCallback, useSyncExternalStore } from "react";

import {
  tryGetControlBindingRegistryForEditor,
  type ControlBindingRegistryPort,
} from "./control-binding-storage";
import { tryGetControlCapabilityCatalogueForEditor } from "./control-capability-catalogue-storage";

export interface PublicControlBindingRegistrationTarget {
  readonly ownerId: EmbeddedNodeId | null;
  readonly registry: ControlBindingRegistryPort | null;
}

/**
 * Checks whether `ownerId` is a public semantic item in the editor's current
 * Control Capability Catalogue.
 *
 * Returns `false` only when the editor is destroyed or an installed catalogue
 * reports `"target-not-public"`. Public items without owner-level capabilities
 * (for example semantic-children-only owners or defective public owners) still
 * return `true` so genuine Control Definition, facet, target and duplicate
 * invariants continue to throw at registration time.
 *
 * When no Control Capability Catalogue is installed (for example isolated unit
 * tests wiring only a registry), returns `true` to preserve standalone behavior.
 */
export function isControlOwnerPublicInEditor(editor: Editor, ownerId: EmbeddedNodeId): boolean {
  if (editor.isDestroyed) return false;
  const catalogue = tryGetControlCapabilityCatalogueForEditor(editor);
  if (!catalogue) return true;
  const resolution = catalogue.resolve(ownerId);
  return !(resolution.isErr() && resolution.error.reason === "target-not-public");
}

/**
 * Resolves the editor's Control Binding registry only while `ownerId` is a valid
 * public owner in the current semantic document snapshot.
 */
export function usePublicControlBindingRegistry(
  editor: Editor,
  ownerId: unknown,
): PublicControlBindingRegistrationTarget {
  const parsedOwnerId = EmbeddedNodeIdSchema.safeParse(ownerId);
  const validOwnerId = parsedOwnerId.success ? parsedOwnerId.data : null;
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof editor.on !== "function" || typeof editor.off !== "function") {
        return () => undefined;
      }
      editor.on("transaction", onStoreChange);
      return () => {
        editor.off("transaction", onStoreChange);
      };
    },
    [editor],
  );
  const getSnapshot = () =>
    validOwnerId !== null && isControlOwnerPublicInEditor(editor, validOwnerId);
  const isPublic = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const registry = isPublic ? tryGetControlBindingRegistryForEditor(editor) : null;
  return {
    ownerId: validOwnerId,
    registry,
  };
}
