import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorState, Selection } from "@tiptap/pm/state";

import { tryGetScaffoldCapabilitiesForState } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  canMoveLayoutSection,
  sectionSupportsMenu,
  sectionSupportsSettings,
} from "@/editor/arrangements/layout/model/layout-definition";

import {
  EMPTY_INTERACTION_CONTEXT_OWNERS,
  InteractionTargetKind,
  type InteractionContextOwners,
  type InteractionTargetRef,
  type InteractionTargetPolicy,
} from "../../model/interaction-owner-state";
import { projectStructuralTargetPolicy } from "./target-policy-projection";
import {
  projectStructuralTargetRef,
  type StructuralInteractionTargetKind,
} from "./target-ref-projection";

interface StructuralAncestor {
  childIndex: number;
  depth: number;
  kind: StructuralInteractionTargetKind;
  node: ProseMirrorNode;
  pos: number;
}

const STRUCTURAL_TARGET_KIND_BY_NODE_NAME: Readonly<
  Record<string, StructuralInteractionTargetKind>
> = {
  cell: InteractionTargetKind.Cell,
  grid: InteractionTargetKind.Grid,
  layout: InteractionTargetKind.Layout,
  region: InteractionTargetKind.Region,
  section: InteractionTargetKind.Section,
  surface: InteractionTargetKind.Surface,
};

export function projectInteractionContextOwners(selection: Selection): InteractionContextOwners {
  return projectInteractionContextOwnersFromAncestors(
    sharedStructuralAncestors(selection.$from, selection.$to),
  );
}

export function projectInteractionContextOwnersForTarget(
  state: EditorState,
  target: InteractionTargetRef | null | undefined,
): InteractionContextOwners | null {
  const ancestors = structuralAncestorsForTarget(state, target);
  return ancestors ? projectInteractionContextOwnersFromAncestors(ancestors) : null;
}

function projectInteractionContextOwnersFromAncestors(
  ancestors: readonly StructuralAncestor[],
): InteractionContextOwners {
  const owners: InteractionContextOwners = {
    ...EMPTY_INTERACTION_CONTEXT_OWNERS,
  };

  for (const ancestor of ancestors) {
    owners[ancestor.kind] = projectStructuralTargetRef(ancestor);
  }

  return owners;
}

export function projectInteractionContextOwnerPolicies(
  state: EditorState,
): readonly InteractionTargetPolicy[] {
  return projectStructuralAncestorPolicies(
    state,
    sharedStructuralAncestors(state.selection.$from, state.selection.$to),
  );
}

export function projectInteractionContextOwnerPoliciesForTarget(
  state: EditorState,
  target: InteractionTargetRef | null | undefined,
): readonly InteractionTargetPolicy[] | null {
  const ancestors = structuralAncestorsForTarget(state, target);
  return ancestors ? projectStructuralAncestorPolicies(state, ancestors) : null;
}

function projectStructuralAncestorPolicies(
  state: EditorState,
  ancestors: readonly StructuralAncestor[],
): readonly InteractionTargetPolicy[] {
  return ancestors.map((ancestor) => {
    const capabilities = resolveStructuralCapabilities(state, ancestor, ancestors);
    return projectStructuralTargetPolicy({
      ...ancestor,
      ...capabilities,
    });
  });
}

function structuralAncestorsForTarget(
  state: EditorState,
  target: InteractionTargetRef | null | undefined,
): StructuralAncestor[] | null {
  if (!target) return null;

  const found = findTargetNode(state, target);
  if (!found) return null;

  const resolvePos = targetResolvePos(state, found.pos, found.node);
  if (resolvePos === null) return null;

  return collectStructuralAncestors(state.doc.resolve(resolvePos));
}

function findTargetNode(
  state: EditorState,
  target: InteractionTargetRef,
): { node: ProseMirrorNode; pos: number } | null {
  if (typeof target.pos === "number" && Number.isInteger(target.pos)) {
    const pos = target.pos;
    if (pos < 0 || pos > state.doc.content.size) return null;
    const node = state.doc.nodeAt(pos);
    if (!node) return null;
    if (target.id && node.attrs["id"] !== target.id) return null;
    if (!targetKindMatchesNode(target.kind, node)) return null;
    return { node, pos };
  }

  if (!target.id) return null;
  let found: { node: ProseMirrorNode; pos: number } | null = null;
  state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs["id"] === target.id && targetKindMatchesNode(target.kind, node)) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

function targetKindMatchesNode(kind: InteractionTargetKind, node: ProseMirrorNode): boolean {
  if (kind === InteractionTargetKind.Block) return true;
  if (kind === InteractionTargetKind.Field) return true;
  return node.type.name === kind;
}

function targetResolvePos(state: EditorState, pos: number, node: ProseMirrorNode): number | null {
  if (node.nodeSize > 1 && pos + 1 <= state.doc.content.size) {
    return pos + 1;
  }
  return pos <= state.doc.content.size ? pos : null;
}

function sharedStructuralAncestors($from: ResolvedPos, $to: ResolvedPos): StructuralAncestor[] {
  const toAncestors = collectStructuralAncestors($to);

  return collectStructuralAncestors($from).filter((fromAncestor) =>
    toAncestors.some((toAncestor) => isSameStructuralAncestor(fromAncestor, toAncestor)),
  );
}

function collectStructuralAncestors($pos: ResolvedPos): StructuralAncestor[] {
  const ancestors: StructuralAncestor[] = [];

  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    const node = $pos.node(depth);
    const kind = STRUCTURAL_TARGET_KIND_BY_NODE_NAME[node.type.name];
    if (!kind) continue;

    ancestors.push({
      childIndex: $pos.index(depth - 1),
      depth,
      kind,
      node,
      pos: $pos.before(depth),
    });
  }

  return ancestors;
}

function isSameStructuralAncestor(left: StructuralAncestor, right: StructuralAncestor): boolean {
  return left.kind === right.kind && left.pos === right.pos;
}

function resolveStructuralCapabilities(
  state: EditorState,
  ancestor: StructuralAncestor,
  ancestors: readonly StructuralAncestor[],
): {
  supportsArrangementMenu?: boolean;
  supportsMovement?: boolean;
  supportsSettings: boolean;
} {
  if (ancestor.kind === InteractionTargetKind.Layout) {
    const layoutDefinition = tryGetScaffoldCapabilitiesForState(state)?.layouts.registry.getForNode(
      ancestor.node,
    );
    return {
      supportsSettings: Boolean(layoutDefinition?.settingsSheet),
    };
  }

  if (ancestor.kind !== InteractionTargetKind.Section) {
    return { supportsSettings: false };
  }

  const parentLayout = findNearestParentLayout(ancestor, ancestors);
  if (!parentLayout) {
    return { supportsSettings: false };
  }

  const layoutDefinition = tryGetScaffoldCapabilitiesForState(state)?.layouts.registry.getForNode(
    parentLayout.node,
  );
  const context = {
    layout: parentLayout.node,
    section: ancestor.node,
    sectionIndex: ancestor.childIndex,
  };

  return {
    supportsArrangementMenu: sectionSupportsMenu(layoutDefinition, context),
    supportsMovement: canMoveLayoutSection(layoutDefinition, context),
    supportsSettings: sectionSupportsSettings(layoutDefinition, context),
  };
}

function findNearestParentLayout(
  section: StructuralAncestor,
  ancestors: readonly StructuralAncestor[],
): StructuralAncestor | null {
  let nearest: StructuralAncestor | null = null;
  for (const candidate of ancestors) {
    if (
      candidate.kind === InteractionTargetKind.Layout &&
      candidate.depth < section.depth &&
      (!nearest || candidate.depth > nearest.depth)
    ) {
      nearest = candidate;
    }
  }
  return nearest;
}
