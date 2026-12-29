import type { EditorState } from "@tiptap/pm/state";

import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import { resolveCourseSelectionProjection } from "@/editor/selection/course-selection-projection";

import {
  createInteractionActivationIntent,
  createInteractionEngineInput,
  createInteractionTargetPolicy,
  InteractionEmbeddedChildSelection,
  InteractionTargetKind,
  createInteractionTargetRef,
  sameInteractionTarget,
  type InteractionActivationIntent,
  type InteractionEngineInput,
  type InteractionTargetPolicy,
  type InteractionTargetRef,
} from "../../model/interaction-owner-state";
import {
  projectInteractionContextOwnerPoliciesForTarget,
  projectInteractionContextOwnerPolicies,
  projectInteractionContextOwnersForTarget,
  projectInteractionContextOwners,
} from "./context-owner-projection";
import {
  projectExplicitInteractionOwners,
  type ExplicitInteractionOwnerProjectionOptions,
} from "./explicit-owner-projection";
import { findLiveDocumentNodeAtPos } from "./live-document-position";
import { projectInteractionSelectionInput } from "./selection-input-projection";
import { resolveBlockChromeTargetDescriptor } from "./block-chrome-target-projection";
import {
  projectBlockTargetRef,
  projectStructuralTargetRef,
  type StructuralInteractionTargetKind,
} from "./target-ref-projection";
import { projectBlockTargetPolicy } from "./target-policy-projection";

export interface ProjectInteractionEngineInputOptions extends ExplicitInteractionOwnerProjectionOptions {
  activationIntent?: InteractionActivationIntent | null;
  authoringChromeSessionActive?: boolean;
  blockDefinitions: BlockDefinitionLookup;
  contextOwner?: InteractionTargetRef | null;
}

export function projectInteractionEngineInput(
  state: EditorState,
  options: ProjectInteractionEngineInputOptions,
): InteractionEngineInput {
  const selectionProjection = resolveCourseSelectionProjection(
    state.selection,
    options.blockDefinitions,
  );
  const explicitOwners = projectExplicitInteractionOwners(options);
  const explicitOwner = canonicalizeExplicitOwnerRef(
    state,
    explicitOwners.explicitOwner,
    options.blockDefinitions,
  );
  const gestureOwner = canonicalizeExplicitOwnerRef(
    state,
    explicitOwners.gestureOwner,
    options.blockDefinitions,
  );
  const menuOwner = canonicalizeExplicitOwnerRef(
    state,
    explicitOwners.menuOwner,
    options.blockDefinitions,
  );
  const settingsOwner = canonicalizeExplicitOwnerRef(
    state,
    explicitOwners.settingsOwner,
    options.blockDefinitions,
  );
  const activationIntent = options.activationIntent
    ? createInteractionActivationIntent({
        kind: options.activationIntent.kind,
        target: canonicalizeExplicitOwnerRef(
          state,
          options.activationIntent.target,
          options.blockDefinitions,
        ),
      })
    : null;
  const contextOwner = resolveLiveContextOwnerRef(
    state,
    options.contextOwner,
    options.blockDefinitions,
  );
  const contextOwners =
    projectInteractionContextOwnersForTarget(state, contextOwner) ??
    projectInteractionContextOwners(state.selection);
  const contextOwnerPolicies =
    projectInteractionContextOwnerPoliciesForTarget(state, contextOwner) ??
    projectInteractionContextOwnerPolicies(state);
  const explicitOwnerTargets = [
    explicitOwner,
    gestureOwner,
    menuOwner,
    settingsOwner,
    contextOwner,
    activationIntent?.target ?? null,
  ];
  const resolvedLivePolicies = createTargetPolicySet([
    ...blockPoliciesForSelection(selectionProjection),
    ...explicitOwnerTargets.flatMap((target) =>
      blockPoliciesForOwnerRef(state, target, options.blockDefinitions),
    ),
    ...contextOwnerPolicies,
    ...explicitOwnerTargets.flatMap(
      (target) => projectInteractionContextOwnerPoliciesForTarget(state, target) ?? [],
    ),
  ]);
  const targetPolicies = createTargetPolicySet([
    ...resolvedLivePolicies,
    ...fallbackPoliciesForOwnerRefs(
      resolvedLivePolicies,
      { target: explicitOwner },
      { target: gestureOwner },
      { target: menuOwner },
      { supportsSettings: true, target: settingsOwner },
      { target: contextOwner },
      { target: activationIntent?.target },
    ),
  ]);

  return createInteractionEngineInput({
    activationIntent,
    authoringChromeSessionActive: options.authoringChromeSessionActive ?? true,
    contextOwner,
    contextOwners,
    explicitOwner,
    gestureOwner,
    menuOwner,
    selection: projectInteractionSelectionInput(state.selection, options.blockDefinitions),
    selectionOwner: selectionProjection.selectionOwnerBlock
      ? projectBlockTargetRef(selectionProjection.selectionOwnerBlock)
      : null,
    settingsOwner,
    targetPolicies,
  });
}

function blockPoliciesForOwnerRef(
  state: EditorState,
  target: InteractionTargetRef | null,
  blockDefinitions: BlockDefinitionLookup,
): InteractionTargetPolicy[] {
  const descriptor = resolveBlockChromeTargetDescriptor(state, target, blockDefinitions);
  if (!descriptor) return [];

  return [
    projectBlockTargetPolicy({
      definition: descriptor.definition,
      node: descriptor.node,
      nodeType: descriptor.nodeType,
      pos: descriptor.pos,
    }),
  ];
}

function canonicalizeExplicitOwnerRef(
  state: EditorState,
  target: InteractionTargetRef | null | undefined,
  blockDefinitions: BlockDefinitionLookup,
): InteractionTargetRef | null {
  if (!target) return null;
  const ref = createInteractionTargetRef(target);
  if (!hasStableTargetIdentity(ref)) return null;
  if (ref.kind === InteractionTargetKind.Field) return ref;
  return resolveLiveTargetRef(state, ref, blockDefinitions);
}

function resolveLiveContextOwnerRef(
  state: EditorState,
  target: InteractionTargetRef | null | undefined,
  blockDefinitions: BlockDefinitionLookup,
): InteractionTargetRef | null {
  if (!target) return null;
  const ref = createInteractionTargetRef(target);
  if (!hasStableTargetIdentity(ref)) return null;
  return resolveLiveTargetRef(state, ref, blockDefinitions);
}

function resolveLiveTargetRef(
  state: EditorState,
  ref: InteractionTargetRef,
  blockDefinitions: BlockDefinitionLookup,
): InteractionTargetRef | null {
  if (ref.kind === InteractionTargetKind.Block) {
    return resolveBlockChromeTargetDescriptor(state, ref, blockDefinitions)?.target ?? null;
  }

  if (ref.kind === InteractionTargetKind.Field) return null;

  return resolveLiveStructuralTargetRef(state, ref, ref.kind);
}

function resolveLiveStructuralTargetRef(
  state: EditorState,
  ref: InteractionTargetRef,
  kind: StructuralInteractionTargetKind,
): InteractionTargetRef | null {
  if (typeof ref.pos === "number" && Number.isInteger(ref.pos)) {
    const found = findLiveDocumentNodeAtPos(state, ref.pos);
    if (!found || found.node.type.name !== kind) return null;
    if (ref.id && found.node.attrs["id"] !== ref.id) return null;
    return projectStructuralTargetRef({ kind, node: found.node, pos: found.pos });
  }

  if (!ref.id) return null;

  let found: InteractionTargetRef | null = null;
  state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === kind && node.attrs["id"] === ref.id) {
      found = projectStructuralTargetRef({ kind, node, pos });
      return false;
    }
    return true;
  });

  return found;
}

function blockPoliciesForSelection(
  selectionProjection: ReturnType<typeof resolveCourseSelectionProjection>,
): InteractionTargetPolicy[] {
  const policies: InteractionTargetPolicy[] = [];

  if (selectionProjection.objectSelectedBlock) {
    policies.push(projectBlockTargetPolicy(selectionProjection.objectSelectedBlock));
  }
  if (selectionProjection.selectionOwnerBlock) {
    policies.push(projectBlockTargetPolicy(selectionProjection.selectionOwnerBlock));
  }

  return policies;
}

function fallbackPoliciesForOwnerRefs(
  resolvedLivePolicies: readonly InteractionTargetPolicy[],
  ...items: Array<{
    supportsSettings?: boolean;
    target: InteractionTargetRef | null | undefined;
  }>
): InteractionTargetPolicy[] {
  return items.flatMap((item) => {
    const target = item.target;
    if (!target) return [];
    const hasResolvedPolicy = resolvedLivePolicies.some((policy) =>
      sameInteractionTarget(policy.target, target),
    );
    if (hasResolvedPolicy) {
      // Surface settings are owned by shell authoring-view metadata rather than
      // scaffoldCapabilities, so explicit Surface settings owners retain fallback support.
      if (item.supportsSettings === true && target.kind === InteractionTargetKind.Surface) {
        const surfaceFallback = fallbackPolicyForRef(target, { supportsSettings: true });
        return surfaceFallback ? [surfaceFallback] : [];
      }
      return [];
    }
    const policy = fallbackPolicyForRef(target, {
      supportsSettings: item.supportsSettings === true,
    });
    return policy ? [policy] : [];
  });
}

function fallbackPolicyForRef(
  target: InteractionTargetRef,
  options: { supportsSettings?: boolean } = {},
): InteractionTargetPolicy | null {
  if (!hasStableTargetIdentity(target)) return null;

  if (target.kind === InteractionTargetKind.Block) {
    return createInteractionTargetPolicy({
      keyboardObjectActions: true,
      objectSelectable: true,
      supportsBlockBubble: true,
      supportsMovement: true,
      supportsOutline: true,
      supportsSettings: options.supportsSettings === true,
      target,
    });
  }

  if (target.kind === InteractionTargetKind.Field) {
    return createInteractionTargetPolicy({
      supportsFieldControls: true,
      supportsSettings: options.supportsSettings === true,
      target,
    });
  }

  return createInteractionTargetPolicy({
    embeddedChildSelection: InteractionEmbeddedChildSelection.Independent,
    isStructuralContainer: true,
    keyboardObjectActions: false,
    objectSelectable: false,
    supportsArrangementMenu: true,
    supportsMovement:
      target.kind === InteractionTargetKind.Layout || target.kind === InteractionTargetKind.Section,
    supportsOutline: target.kind !== InteractionTargetKind.Section,
    supportsSettings: options.supportsSettings === true,
    target,
  });
}

function createTargetPolicySet(
  policies: readonly InteractionTargetPolicy[],
): readonly InteractionTargetPolicy[] {
  const out: InteractionTargetPolicy[] = [];

  for (const policy of policies) {
    const index = out.findIndex((existing) =>
      sameInteractionTarget(existing.target, policy.target),
    );
    if (index >= 0) {
      const existing = out[index];
      if (!existing) throw new Error("Expected indexed interaction target policy");
      out[index] = mergeInteractionTargetPolicies(existing, policy);
      continue;
    }
    out.push(policy);
  }

  return out;
}

function hasStableTargetIdentity(target: InteractionTargetRef): boolean {
  return Boolean(target.id) || Number.isInteger(target.pos);
}

function mergeInteractionTargetPolicies(
  left: InteractionTargetPolicy,
  right: InteractionTargetPolicy,
): InteractionTargetPolicy {
  return createInteractionTargetPolicy({
    embeddedChildSelection:
      left.embeddedChildSelection === InteractionEmbeddedChildSelection.DelegateToParent ||
      right.embeddedChildSelection === InteractionEmbeddedChildSelection.DelegateToParent
        ? InteractionEmbeddedChildSelection.DelegateToParent
        : InteractionEmbeddedChildSelection.Independent,
    isStructuralContainer: left.isStructuralContainer || right.isStructuralContainer,
    keyboardObjectActions: left.keyboardObjectActions || right.keyboardObjectActions,
    objectSelectable: left.objectSelectable || right.objectSelectable,
    supportsArrangementMenu: left.supportsArrangementMenu || right.supportsArrangementMenu,
    supportsBlockBubble: left.supportsBlockBubble || right.supportsBlockBubble,
    supportsFieldControls: left.supportsFieldControls || right.supportsFieldControls,
    supportsMovement: left.supportsMovement || right.supportsMovement,
    supportsOutline: left.supportsOutline || right.supportsOutline,
    supportsResize: left.supportsResize || right.supportsResize,
    supportsSettings: left.supportsSettings || right.supportsSettings,
    target: createInteractionTargetRef(left.target),
  });
}
