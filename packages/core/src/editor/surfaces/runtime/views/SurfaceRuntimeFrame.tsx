import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";
import { useRef, type ReactNode, type RefObject } from "react";

import { useBoundedScrollAffordance } from "@/editor/bounded-containers/view/bounded-scroll";
import "@/editor/bounded-containers/view/bounded-container.css";
import {
  readSurfaceBackground,
  readSurfaceVerticalPosition,
  surfaceRegionDataAttrs,
} from "@/editor/surfaces/model/surface-settings";
import type { RegisteredSurfaceVariantDefinition } from "@/editor/surfaces/model/surface-variant-definition";
import { presentationVisualTargetAttributes } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import { isRuntimeSurfaceVisualPresentationEligible } from "@/runtime/presentation/visual/runtime-visual-target-eligibility";
import { useRuntimeVisualTargetEligibility } from "@/runtime/presentation/visual/use-runtime-visual-target-eligibility";

import {
  surfaceBackgroundDataAttrs,
  surfaceBackgroundStyle,
  surfaceBackgroundStyleAttribute,
} from "../../view/surface-background";
import type { SurfaceRuntimeViewProps } from "../../shared/surface-view-props";
import "@/editor/rich-text/view/field-content.css";
import "../../view/header-footer-slots.css";

export interface SurfaceRuntimeFrameProps extends SurfaceRuntimeViewProps {
  attributes?: Record<string, string | undefined>;
  children?: ReactNode;
  className?: string;
  surfaceRef?: RefObject<HTMLDivElement | null>;
}

export function SurfaceRuntimeFrame({
  attributes,
  children,
  className,
  definition,
  editor,
  getPos,
  node,
  surfaceRef,
}: SurfaceRuntimeFrameProps) {
  const fallbackSurfaceRef = useRef<HTMLDivElement | null>(null);
  const resolvedSurfaceRef = surfaceRef ?? fallbackSurfaceRef;
  useBoundedScrollAffordance(resolvedSurfaceRef);
  const markPresentationTarget = useRuntimeVisualTargetEligibility(editor, (currentEditor) =>
    isRuntimeSurfaceVisualPresentationEligible({
      definition,
      editor: currentEditor,
      getPos,
      node,
    }),
  );

  return (
    <NodeViewWrapper
      ref={resolvedSurfaceRef}
      className={["sc-surface-runtime-node__content", className].filter(Boolean).join(" ")}
      style={surfaceBackgroundStyle(readSurfaceBackground(node.attrs["settings"]))}
      {...attributes}
      {...(markPresentationTarget ? presentationVisualTargetAttributes(node.attrs["id"]) : {})}
    >
      {children}
      <NodeViewContent data-surface-content="" />
    </NodeViewWrapper>
  );
}

export function surfaceRuntimeRendererAttrs({
  attrs,
  definition,
  HTMLAttributes,
  variant,
}: {
  attrs: Record<string, unknown>;
  definition: RegisteredSurfaceVariantDefinition;
  HTMLAttributes: Record<string, unknown>;
  variant: string;
}): Record<string, string> {
  const baseAttrs = stringAttrs(HTMLAttributes);
  const background = readSurfaceBackground(attrs["settings"]);
  const verticalPosition = readSurfaceVerticalPosition(attrs["settings"], definition);
  const backgroundStyle = surfaceBackgroundStyleAttribute(background);
  return {
    ...baseAttrs,
    "data-course-surface-node-view": "runtime",
    "data-definition": variant,
    "data-node": "surface",
    "data-surface": "",
    ...(verticalPosition ? { "data-vertical-content-position": verticalPosition } : {}),
    ...surfaceRegionDataAttrs(attrs["settings"]),
    ...surfaceBackgroundDataAttrs(background),
    ...(backgroundStyle
      ? {
          style: [baseAttrs["style"], backgroundStyle].filter(Boolean).join("; "),
        }
      : {}),
    "data-surface-variant": variant,
  };
}

function stringAttrs(attrs: Record<string, unknown>): Record<string, string> {
  // Tiptap forwards host global attributes to the outer DOM element. Preserve
  // their string conversion, including arrays and host-defined toString methods.
  return Object.fromEntries(
    Object.entries(attrs)
      .filter(([key, value]) => key !== "__proto__" && value !== null && value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
}
