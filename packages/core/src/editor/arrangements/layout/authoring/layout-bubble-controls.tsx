import { isLayoutOptionsRecord } from "../shared/model/is-layout-options-record";
import {
  CopyIcon as Copy,
  GearSixIcon as Gear,
  PlayIcon as Play,
  TrashIcon as Trash,
} from "@phosphor-icons/react";
import { useEditorState, type Editor } from "@tiptap/react";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { readConfigurationDraft } from "@/editor/configuration/configuration-access";
import type {
  QuickControlDescriptor,
  QuickMenuDefinition,
} from "@/editor/configuration/quick-menu";
import { isConfigurationControlVisible } from "@/editor/configuration/visibility";
import { ConfigurationMenuControls } from "@/editor/shell/bubbles/interaction/menu-controls/ConfigurationMenuControls";
import {
  MenuIconButton,
  MenuSeparator,
} from "@/editor/shell/bubbles/interaction/menu-controls/MenuControls";
import {
  InteractionTargetKind,
  sameInteractionTarget,
} from "@/editor/interactions/targets/model/interaction-owner-state";
import {
  useInteractionCommands,
  useInteractionSnapshot,
} from "@/editor/interactions/targets/facade/interaction-provider";
import type {
  LayoutChromeTargetDescriptor,
  SectionChromeTargetDescriptor,
  StructuralChromeTargetDescriptor,
} from "@/editor/interactions/targets/prosemirror/projection/structural-chrome-target-projection";
import type { StructuralInteractionBubbleRendererBinding } from "@/editor/interactions/interaction-bubble";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";

import {
  deleteLayoutAt,
  deleteLayoutSectionAt,
  duplicateLayoutAt,
  duplicateLayoutSectionAt,
} from "../model/layout-commands";
import {
  canDeleteLayoutSection,
  canDuplicateLayoutSection,
  sectionSupportsMenu,
  sectionSupportsSettings,
  type RegisteredLayoutDefinition,
} from "../model/layout-definition";
import { isFlowRevealAppearance, readFlowAppearance } from "../shared/model/flow-appearance";
import { triggerFlowAppearancePreview } from "./flow-appearance-preview";

export type LayoutMenuSnapshot =
  | {
      kind: "layout";
      layoutId?: string;
      layoutDefinition?: RegisteredLayoutDefinition;
      layoutPos: number;
    }
  | {
      kind: "section";
      layoutDefinition?: RegisteredLayoutDefinition;
      sectionId?: string;
      sectionDefinition?: RegisteredLayoutDefinition["section"];
      sectionPos: number;
    };

export type LayoutMenuChromeDescriptor =
  | LayoutChromeTargetDescriptor
  | SectionChromeTargetDescriptor;

interface LayoutMenuBubbleContentProps {
  descriptor: LayoutMenuChromeDescriptor;
  editor: Editor;
  snapshot: LayoutMenuSnapshot | null;
}

export function LayoutMenuBubbleContent({
  descriptor,
  editor,
  snapshot,
}: LayoutMenuBubbleContentProps) {
  const commands = useInteractionCommands();
  const settingsOwnerTarget = useInteractionSnapshot().owners.settingsOwner.target;
  const flowAppearancePreviewTargetId = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => {
      if (!snapshot || snapshot.kind !== "layout" || !snapshot.layoutId) return null;
      const hasAppearanceControl =
        snapshot.layoutDefinition?.configuration?.controls.some(
          (control) => control.name === "appearance",
        ) ?? false;
      if (!hasAppearanceControl) return null;
      if (!isValidEditorDocPos(currentEditor, snapshot.layoutPos)) return null;
      const layoutNode = currentEditor.state.doc.nodeAt(snapshot.layoutPos);
      if (!layoutNode || layoutNode.type.name !== "layout") return null;
      const options = layoutNode.attrs["options"];
      const appearance = isLayoutOptionsRecord(options)
        ? readFlowAppearance(options["appearance"])
        : "none";
      return isFlowRevealAppearance(appearance) ? snapshot.layoutId : null;
    },
  });
  if (!snapshot) return null;

  const quickMenu =
    snapshot.kind === "layout"
      ? snapshot.layoutDefinition?.quickMenu
      : snapshot.sectionDefinition?.quickMenu;
  const sectionContext =
    descriptor.kind === InteractionTargetKind.Section
      ? {
          layout: descriptor.layoutNode,
          section: descriptor.node,
          sectionIndex: descriptor.sectionIndex,
        }
      : null;
  if (sectionContext && !sectionSupportsMenu(snapshot.layoutDefinition, sectionContext)) {
    return null;
  }
  const canDuplicate = sectionContext
    ? canDuplicateLayoutSection(snapshot.layoutDefinition, sectionContext)
    : true;
  const canDelete = sectionContext
    ? canDeleteLayoutSection(snapshot.layoutDefinition, sectionContext)
    : true;
  const settingsSheet =
    snapshot.kind === "layout"
      ? snapshot.layoutDefinition?.settingsSheet
      : sectionContext && sectionSupportsSettings(snapshot.layoutDefinition, sectionContext)
        ? snapshot.sectionDefinition?.settingsSheet
        : undefined;
  const visibleQuickMenuControls = resolveVisibleQuickMenuControls(quickMenu, descriptor);
  if (
    !canDuplicate &&
    !canDelete &&
    visibleQuickMenuControls.length === 0 &&
    !settingsSheet &&
    !flowAppearancePreviewTargetId
  ) {
    return null;
  }
  const nodeType = snapshot.kind === "layout" ? "layout" : "section";
  const targetId =
    snapshot.kind === "layout" ? (snapshot.layoutId ?? null) : (snapshot.sectionId ?? null);
  const pos = snapshot.kind === "layout" ? snapshot.layoutPos : snapshot.sectionPos;
  const duplicateLabel = snapshot.kind === "layout" ? "Duplicate layout" : "Duplicate section";
  const deleteLabel = snapshot.kind === "layout" ? "Delete layout" : "Delete section";
  const duplicateTarget = () => {
    const capabilities = getScaffoldCapabilitiesForEditor(editor);
    const identityRewrites = capabilities.contentIdentity.rewrites;
    if (snapshot.kind === "layout") {
      duplicateLayoutAt(editor, snapshot.layoutPos, identityRewrites);
      return;
    }

    duplicateLayoutSectionAt(
      editor,
      snapshot.sectionPos,
      identityRewrites,
      capabilities.layouts.registry,
    );
  };
  const deleteTarget = () => {
    const capabilities = getScaffoldCapabilitiesForEditor(editor);
    const deleted =
      snapshot.kind === "layout"
        ? deleteLayoutAt(editor, snapshot.layoutPos)
        : deleteLayoutSectionAt(editor, snapshot.sectionPos, capabilities.layouts.registry);

    if (deleted) commands.dismissInteraction();
  };
  const hasStructuralActions = canDuplicate || canDelete;
  const hasDefinitionControls =
    visibleQuickMenuControls.length > 0 ||
    Boolean(settingsSheet) ||
    Boolean(flowAppearancePreviewTargetId);
  const settingsSheetOpen = Boolean(
    settingsOwnerTarget && sameInteractionTarget(settingsOwnerTarget, descriptor.target),
  );
  return (
    <>
      {canDuplicate ? (
        <MenuIconButton icon={Copy} label={duplicateLabel} onClick={duplicateTarget} />
      ) : null}
      {canDelete ? (
        <MenuIconButton destructive icon={Trash} label={deleteLabel} onClick={deleteTarget} />
      ) : null}
      {hasStructuralActions && hasDefinitionControls ? <MenuSeparator /> : null}
      {quickMenu && visibleQuickMenuControls.length > 0 ? (
        <ConfigurationMenuControls
          editor={editor}
          nodeType={nodeType}
          pos={pos}
          targetId={targetId}
          attr={quickMenu.attr}
          schema={quickMenu.schema}
          {...(quickMenu.editSchema ? { editSchema: quickMenu.editSchema } : {})}
          {...(quickMenu.read ? { read: quickMenu.read } : {})}
          {...(quickMenu.apply ? { apply: quickMenu.apply } : {})}
          controls={visibleQuickMenuControls}
        />
      ) : null}
      {flowAppearancePreviewTargetId ? (
        <MenuIconButton
          icon={Play}
          label="Preview appearance"
          data-flow-appearance-preview-trigger=""
          onClick={() =>
            triggerFlowAppearancePreview(editor.view.dom, flowAppearancePreviewTargetId)
          }
        />
      ) : null}
      {(visibleQuickMenuControls.length > 0 || flowAppearancePreviewTargetId) && settingsSheet ? (
        <MenuSeparator />
      ) : null}
      {settingsSheet ? (
        <MenuIconButton
          active={settingsSheetOpen}
          icon={Gear}
          label={snapshot.kind === "layout" ? "Open layout settings" : "Open section settings"}
          onClick={() => {
            commands.openSettings(descriptor.target);
          }}
        />
      ) : null}
    </>
  );
}

export function resolveLayoutMenuSnapshot(
  descriptor: StructuralChromeTargetDescriptor | null | undefined,
): LayoutMenuSnapshot | null {
  if (descriptor?.kind === InteractionTargetKind.Layout) {
    return {
      kind: "layout",
      ...(descriptor.id ? { layoutId: descriptor.id } : {}),
      ...(descriptor.layoutDefinition ? { layoutDefinition: descriptor.layoutDefinition } : {}),
      layoutPos: descriptor.pos,
    };
  }

  if (descriptor?.kind === InteractionTargetKind.Section) {
    return {
      kind: "section",
      ...(descriptor.layoutDefinition ? { layoutDefinition: descriptor.layoutDefinition } : {}),
      ...(descriptor.sectionId ? { sectionId: descriptor.sectionId } : {}),
      ...(descriptor.sectionDefinition ? { sectionDefinition: descriptor.sectionDefinition } : {}),
      sectionPos: descriptor.pos,
    };
  }

  return null;
}

function resolveVisibleQuickMenuControls(
  quickMenu: QuickMenuDefinition | undefined,
  descriptor: LayoutMenuChromeDescriptor,
): readonly QuickControlDescriptor[] {
  if (!quickMenu?.controls.length) return [];
  const draft = readConfigurationDraft({
    definition: quickMenu,
    target: { status: "ready", pos: descriptor.pos, node: descriptor.node },
  });
  const record = isLayoutOptionsRecord(draft) ? draft : {};
  return quickMenu.controls.filter((control) =>
    isConfigurationControlVisible(control.visibleWhen, record),
  );
}

function layoutMenuRenderer({
  descriptor,
  editor,
}: {
  descriptor: StructuralChromeTargetDescriptor;
  editor: Editor;
}) {
  if (
    descriptor.kind !== InteractionTargetKind.Layout &&
    descriptor.kind !== InteractionTargetKind.Section
  ) {
    return null;
  }
  const snapshot = resolveLayoutMenuSnapshot(descriptor);
  if (!snapshot) return null;
  if (descriptor.kind === InteractionTargetKind.Section) {
    const sectionContext = {
      layout: descriptor.layoutNode,
      section: descriptor.node,
      sectionIndex: descriptor.sectionIndex,
    };
    if (!sectionSupportsMenu(descriptor.layoutDefinition, sectionContext)) {
      return null;
    }
    const canDuplicate = canDuplicateLayoutSection(descriptor.layoutDefinition, sectionContext);
    const canDelete = canDeleteLayoutSection(descriptor.layoutDefinition, sectionContext);
    const supportsSettings = sectionSupportsSettings(descriptor.layoutDefinition, sectionContext);
    const visibleQuickControls = resolveVisibleQuickMenuControls(
      descriptor.sectionDefinition?.quickMenu,
      descriptor,
    );
    if (!canDuplicate && !canDelete && !supportsSettings && visibleQuickControls.length === 0) {
      return null;
    }
  }
  return <LayoutMenuBubbleContent descriptor={descriptor} editor={editor} snapshot={snapshot} />;
}

export const layoutStructuralInteractionBubbleRendererBindings = Object.freeze([
  Object.freeze({ kind: InteractionTargetKind.Layout, renderer: layoutMenuRenderer }),
  Object.freeze({ kind: InteractionTargetKind.Section, renderer: layoutMenuRenderer }),
] satisfies readonly StructuralInteractionBubbleRendererBinding[]);
