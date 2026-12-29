import type { NodeViewRenderer } from "@tiptap/core";
import { NodeViewContent, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";

import { tryGetScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { isFieldContentEmpty } from "@/document/model/content-model/is-field-content-empty";
import {
  mayHaveBoundedContainerParentForNodeView,
  resolveActiveBoundedPlacementForNodeView,
} from "@/editor/bounded-containers/model/bounded-container-placement";
import { ExtensionViewErrorBoundary } from "@/editor/frame/shared/ExtensionViewErrorBoundary";
import type { BoundedPlacement } from "@/editor/frame/model/bounded-placement";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import {
  isRuntimeLayoutSectionVisualPresentationEligible,
  isRuntimeLayoutVisualPresentationEligible,
} from "@/runtime/presentation/visual/runtime-visual-target-eligibility";
import { useRuntimeVisualTargetEligibility } from "@/runtime/presentation/visual/use-runtime-visual-target-eligibility";

import type { RegisteredLayoutDefinition } from "../model/layout-definition";
import type { LayoutRegistry } from "../model/layout-registry";
import type {
  LayoutRuntimeViewProps,
  RegisteredLayoutRuntimeView,
  SectionRuntimeViewProps,
} from "./layout-view-definition";
import type { LayoutRuntimeViewRegistry } from "./layout-view-registry";
import { LayoutRuntimeFrame, SectionRuntimeFrame } from "./layout-frames";

import "@/editor/frame/view/bounded-placement.css";

import "../shared/view/layout.css";

export function createLayoutRuntimeNodeView(
  definitions: LayoutRegistry,
  views: LayoutRuntimeViewRegistry,
): NodeViewRenderer {
  return ReactNodeViewRenderer(function LayoutRuntimeNodeView(props: NodeViewProps) {
    const isEmpty = isFieldContentEmpty(props.node);
    const definition = definitions.getForNode(props.node) ?? null;
    const runtimeView = views.getForNode(props.node) ?? null;
    const Component = runtimeView?.component ?? DefaultLayoutRuntimeContent;
    const layoutKind = definition?.id ?? readLayoutKind(props.node.attrs) ?? "layout";
    const boundedPlacement = resolveLayoutBoundedPlacement(props, definition?.boundedPlacement);
    const viewProps: LayoutRuntimeViewProps = {
      ...props,
      runtimeView,
      isEmpty,
    };
    const frameClassName = !runtimeView ? "sc-layout-runtime" : undefined;
    const markPresentationTarget = useRuntimeVisualTargetEligibility(props.editor, (editor) =>
      isRuntimeLayoutVisualPresentationEligible({
        definition,
        editor,
        getPos: props.getPos,
        node: props.node,
      }),
    );

    return (
      <LayoutRuntimeFrame
        boundedPlacement={boundedPlacement}
        className={frameClassName}
        isEmpty={isEmpty}
        markPresentationTarget={markPresentationTarget}
        node={props.node}
        variant={layoutKind}
      >
        <ExtensionViewErrorBoundary
          key={layoutKind}
          kind="layout"
          renderFallback={(message) => (
            <>
              {message}
              <NodeViewContent />
            </>
          )}
        >
          <Component {...viewProps} />
        </ExtensionViewErrorBoundary>
      </LayoutRuntimeFrame>
    );
  });
}

export function createSectionRuntimeNodeView(
  definitions: LayoutRegistry,
  views: LayoutRuntimeViewRegistry,
): NodeViewRenderer {
  return ReactNodeViewRenderer(function SectionRuntimeNodeView(props: NodeViewProps) {
    const isEmpty = isFieldContentEmpty(props.node);
    const layoutOwner = resolveOwningLayout(props, definitions, views);
    const variant = layoutOwner.definition?.id ?? layoutOwner.runtimeView?.id ?? "section";
    const viewProps: SectionRuntimeViewProps = {
      ...props,
      layoutRuntimeView: layoutOwner.runtimeView,
      layoutNode: layoutOwner.node,
      isEmpty,
    };
    const markPresentationTarget = useRuntimeVisualTargetEligibility(props.editor, (editor) =>
      isRuntimeLayoutSectionVisualPresentationEligible({
        editor,
        getPos: props.getPos,
        layoutDefinition: layoutOwner.definition,
        node: props.node,
      }),
    );

    const frameProps = { isEmpty, markPresentationTarget, node: props.node, variant };

    return (
      <ExtensionViewErrorBoundary
        key={variant}
        kind="section"
        renderFallback={(message) => (
          <SectionRuntimeFrame {...frameProps}>
            {message}
            <DefaultSectionRuntimeContent />
          </SectionRuntimeFrame>
        )}
      >
        <SectionRuntimeView viewProps={viewProps} frameProps={frameProps} />
      </ExtensionViewErrorBoundary>
    );
  });
}

function SectionRuntimeView({
  viewProps,
  frameProps,
}: {
  viewProps: SectionRuntimeViewProps;
  frameProps: {
    isEmpty: boolean;
    markPresentationTarget: boolean;
    node: NodeViewProps["node"];
    variant: string;
  };
}) {
  const { layoutRuntimeView } = viewProps;
  const Component = layoutRuntimeView?.sectionComponent ?? DefaultSectionRuntimeContent;
  const options = layoutRuntimeView?.sectionFrame?.(viewProps);

  return (
    <SectionRuntimeFrame {...frameProps} className={options?.className}>
      <Component {...viewProps} />
    </SectionRuntimeFrame>
  );
}

function DefaultLayoutRuntimeContent() {
  return <NodeViewContent className="sc-layout-runtime__content" />;
}

function DefaultSectionRuntimeContent() {
  return (
    <NodeViewContent className="sc-layout-section__content sc-layout-section-runtime__content" />
  );
}

function resolveOwningLayout(
  props: NodeViewProps,
  definitions: LayoutRegistry,
  views: LayoutRuntimeViewRegistry,
): {
  definition: RegisteredLayoutDefinition | null;
  runtimeView: RegisteredLayoutRuntimeView | null;
  node: NodeViewProps["node"] | null;
} {
  try {
    const pos = props.getPos();
    if (!isValidEditorDocPos(props.editor, pos)) {
      return { definition: null, runtimeView: null, node: null };
    }
    const resolved = props.editor.state.doc.resolve(pos);
    for (let depth = resolved.depth; depth > 0; depth -= 1) {
      const node = resolved.node(depth);
      if (node.type.name !== "layout") continue;
      return {
        definition: definitions.getForNode(node) ?? null,
        runtimeView: views.getForNode(node) ?? null,
        node,
      };
    }
  } catch {
    return { definition: null, runtimeView: null, node: null };
  }

  return { definition: null, runtimeView: null, node: null };
}

function resolveLayoutBoundedPlacement(
  props: NodeViewProps,
  declaredPlacement: BoundedPlacement | undefined,
): BoundedPlacement | undefined {
  if (!declaredPlacement) return undefined;

  if (
    !mayHaveBoundedContainerParentForNodeView({
      doc: props.editor.state.doc,
      getPos: props.getPos,
    })
  ) {
    return declaredPlacement;
  }

  const capabilities = tryGetScaffoldCapabilitiesForEditor(props.editor);
  if (!capabilities) return declaredPlacement;

  return resolveActiveBoundedPlacementForNodeView({
    blockDefinitions: capabilities.blocks.registry,
    capability: declaredPlacement,
    doc: props.editor.state.doc,
    getPos: props.getPos,
    layoutDefinitions: capabilities.layouts.registry,
  });
}

function readLayoutKind(attrs: Record<string, unknown>): string | null {
  const variant = attrs["variant"];
  return typeof variant === "string" && variant.length > 0 ? variant : null;
}
