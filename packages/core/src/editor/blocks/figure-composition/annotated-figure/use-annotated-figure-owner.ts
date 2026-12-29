import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useEditorState, type NodeViewProps } from "@tiptap/react";
import { useMemo } from "react";

import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { createAuthoringNodeTarget } from "@/editor/prosemirror/authoring-target";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";

import { ANNOTATED_FIGURE_NODE } from "./content";
import { resolveAnnotatedFigureOwnerAtPosition } from "./annotated-figure-document-model";

type Owner = NonNullable<ReturnType<typeof resolveAnnotatedFigureOwnerAtPosition>>;
const authoringOwnersByDocument = new WeakMap<ProseMirrorNode, Map<string, Owner | null>>();

function sameFigureOwner(left: Owner | null, right: Owner | null): boolean {
  return left === right || (left?.node === right?.node && left?.pos === right?.pos);
}

export function useAnnotatedFigureOwner({ editor, getPos }: NodeViewProps) {
  return useEditorState({
    editor,
    selector: ({ editor }) =>
      resolveAnnotatedFigureOwnerAtPosition(editor.state.doc, safeGetPos(getPos)),
    equalityFn: sameFigureOwner,
  });
}

export function useAnnotatedFigureAuthoringOwner({ editor, getPos }: NodeViewProps) {
  const { owner, ownerId } = useEditorState({
    editor,
    selector: ({ editor }) => {
      const doc = editor.state.doc;
      const localOwner = resolveAnnotatedFigureOwnerAtPosition(doc, safeGetPos(getPos));
      const id: unknown = localOwner?.node.attrs["id"];
      const ownerId = typeof id === "string" ? id : null;
      if (!ownerId || editor.isDestroyed) return { owner: null, ownerId };

      // Legend rows and the canvas share the checked identity lookup for this document.
      let owners = authoringOwnersByDocument.get(doc);
      if (!owners) {
        owners = new Map();
        authoringOwnersByDocument.set(doc, owners);
      }
      if (!owners.has(ownerId)) {
        const resolved = resolveStableNode(doc, { id: ownerId, nodeType: ANNOTATED_FIGURE_NODE });
        owners.set(ownerId, resolved.status === "ready" ? resolved : null);
      }
      return { owner: owners.get(ownerId) ?? null, ownerId };
    },
    equalityFn: (left, right) =>
      right !== null && left.ownerId === right.ownerId && sameFigureOwner(left.owner, right.owner),
  });
  const target = useMemo(
    () =>
      !ownerId
        ? null
        : createAuthoringNodeTarget(editor, {
            id: ownerId,
            nodeType: ANNOTATED_FIGURE_NODE,
          }),
    [editor, ownerId],
  );
  return { owner, ownerId, target };
}
