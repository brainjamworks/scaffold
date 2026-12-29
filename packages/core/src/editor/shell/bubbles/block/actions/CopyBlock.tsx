import { ClipboardIcon as Clipboard } from "@phosphor-icons/react";
import { isEmbeddedId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { useState } from "react";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { isUnavailableContentCompatibilityRootType } from "@/document/model/establishment/unavailable-content-compatibility-root";
import {
  resolveStableNode,
  type StableNodeIdentity,
} from "@/document/model/identity/resolve-stable-node";
import { MenuIconButton } from "@/editor/shell/bubbles/interaction/menu-controls/MenuControls";

interface CopyBlockProps {
  editor: Editor;
  label?: string;
  pos?: number | null;
  targetId?: string | null;
  nodeType?: string | null;
}

interface CopyableBlockTarget {
  readonly node: ProseMirrorNode;
  readonly title: string;
  readonly identity: StableNodeIdentity;
}

/**
 * Copies the selected mounted Block as a local structural fragment so authors
 * can paste an independent copy into a compatible Flow or Slide slot.
 *
 * Always resolves the live block by its current stable ID when clicked so a
 * stale position after concurrent edits never copies the wrong block or throws.
 */
export function CopyBlock({
  editor,
  label = "Copy block",
  nodeType,
  pos,
  targetId,
}: CopyBlockProps) {
  const [capture, setCapture] = useState<{
    editor: Editor;
    pos: number | null | undefined;
    targetId: string | null | undefined;
    nodeType: string | null | undefined;
    identity: StableNodeIdentity | null;
  } | null>(null);

  const matchesCapture =
    capture &&
    capture.editor === editor &&
    capture.pos === pos &&
    capture.targetId === targetId &&
    capture.nodeType === nodeType;
  const rememberedIdentity = matchesCapture ? capture.identity : null;

  const copyable = resolveCopyableBlock(editor, {
    pos,
    targetId,
    nodeType,
    rememberedIdentity,
  });

  if (!matchesCapture) {
    setCapture({
      editor,
      pos,
      targetId,
      nodeType,
      identity: copyable?.identity ?? null,
    });
  }

  const stableIdentity = copyable?.identity ?? rememberedIdentity;

  return (
    <MenuIconButton
      icon={Clipboard}
      label={label}
      disabled={!copyable}
      onClick={() => {
        const current = resolveCopyableBlock(editor, {
          pos,
          targetId: stableIdentity?.id ?? targetId,
          nodeType: stableIdentity?.nodeType ?? nodeType,
          rememberedIdentity: stableIdentity,
        });
        if (!current) return;
        editor.commands.copyStructuralRoot({
          node: current.node,
          rootKind: "block",
          readableText: `Block: ${current.title}`,
        });
      }}
    />
  );
}

function resolveCopyableBlock(
  editor: Editor,
  input: {
    readonly pos: number | null | undefined;
    readonly targetId: string | null | undefined;
    readonly nodeType: string | null | undefined;
    readonly rememberedIdentity: StableNodeIdentity | null;
  },
): CopyableBlockTarget | null {
  if (editor.isDestroyed) return null;
  try {
    if (editor.view.isDestroyed) return null;
  } catch {
    return null;
  }
  if (typeof editor.commands.copyStructuralRoot !== "function") return null;

  const doc = editor.state.doc;
  let node: ProseMirrorNode | null = null;

  if (input.rememberedIdentity) {
    const resolved = resolveStableNode(doc, input.rememberedIdentity);
    if (resolved.status !== "ready") return null;
    node = resolved.node;
  } else if (input.targetId !== null && input.targetId !== undefined) {
    if (!isEmbeddedId(input.targetId)) return null;
    if (input.nodeType) {
      const resolved = resolveStableNode(doc, {
        id: input.targetId,
        nodeType: input.nodeType,
      });
      if (resolved.status !== "ready") return null;
      node = resolved.node;
    } else {
      node = findUniqueNodeById(doc, input.targetId);
      if (!node) return null;
    }
  } else {
    const pos = input.pos;
    if (pos === null || pos === undefined || !Number.isInteger(pos)) return null;
    if (pos < 0 || pos >= doc.content.size) return null;
    node = doc.nodeAt(pos);
    if (!node) return null;
  }

  if (isUnavailableContentCompatibilityRootType(node.type.name)) return null;
  const stableId = node.attrs["id"];
  if (!isEmbeddedId(stableId)) return null;

  try {
    const capabilities = getScaffoldCapabilitiesForEditor(editor);
    const block = capabilities.blocks.registry.getByNodeType(node.type.name);
    if (!block) return null;
    return {
      node,
      title: block.title,
      identity: { id: stableId, nodeType: node.type.name },
    };
  } catch {
    return null;
  }
}

function findUniqueNodeById(doc: ProseMirrorNode, id: string): ProseMirrorNode | null {
  let match: ProseMirrorNode | null = null;
  let duplicate = false;
  doc.descendants((candidate) => {
    if (duplicate) return false;
    if (candidate.attrs["id"] !== id) return true;
    if (match) {
      duplicate = true;
      return false;
    }
    match = candidate;
    return true;
  });
  return duplicate ? null : match;
}
