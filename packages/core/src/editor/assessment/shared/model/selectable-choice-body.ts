import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";

export function selectableChoiceBodyContent(node: ProseMirrorNode): Fragment {
  const body = findChildByType(node, "selectable_choice_body");
  return body?.content ?? Fragment.empty;
}

function findChildByType(node: ProseMirrorNode, typeName: string): ProseMirrorNode | null {
  let found: ProseMirrorNode | null = null;
  node.forEach((child) => {
    if (found || child.type.name !== typeName) return;
    found = child;
  });
  return found;
}
