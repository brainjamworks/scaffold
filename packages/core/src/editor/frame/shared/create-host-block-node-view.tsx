import type { NodeViewRenderer } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
  type ReactNodeViewRendererOptions,
} from "@tiptap/react";
import type { ComponentType } from "react";

import { ExtensionViewErrorBoundary } from "./ExtensionViewErrorBoundary";

/** Creates a React NodeView for a host Block with local render recovery. */
export function createHostBlockNodeView<T = HTMLElement>(
  View: ComponentType<ReactNodeViewProps<T>>,
  options?: Partial<ReactNodeViewRendererOptions>,
): NodeViewRenderer {
  return ReactNodeViewRenderer(function HostBlockNodeView(props: ReactNodeViewProps<T>) {
    const as = props.node.isInline ? "span" : "div";
    return (
      <ExtensionViewErrorBoundary
        kind="block"
        renderFallback={(message) => (
          <NodeViewWrapper as={as}>
            {message}
            {!props.node.isLeaf && <NodeViewContent<"div" | "span"> as={as} />}
          </NodeViewWrapper>
        )}
      >
        <View {...props} />
      </ExtensionViewErrorBoundary>
    );
  }, options);
}
