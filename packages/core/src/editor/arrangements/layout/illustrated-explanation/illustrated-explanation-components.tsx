import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/cn";

import {
  FLOW_REVEAL_ITEM_ATTR,
  flowAppearanceLayoutAttributes,
  type FlowRevealPreviewState,
} from "../shared/model/flow-appearance";
import "../shared/view/flow-reveal.css";
import type { IllustratedExplanationOptions } from "./illustrated-explanation-options";

export type IllustratedExplanationSectionRole = "explanation" | "media";

interface IllustratedExplanationShellProps {
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
  options: IllustratedExplanationOptions;
  previewState?: FlowRevealPreviewState | null;
  revealTarget?: boolean;
  sectionCount: number;
  shellRef?: Ref<HTMLDivElement>;
}

export function IllustratedExplanationShell({
  children,
  className,
  footer,
  options,
  previewState = null,
  revealTarget = false,
  sectionCount,
  shellRef,
}: IllustratedExplanationShellProps) {
  return (
    <div
      ref={shellRef}
      className={cn("sc-course-illustrated-explanation", className)}
      data-media-position={options.mediaPosition}
      data-proportion={options.proportion}
      data-section-count={sectionCount}
      data-surface-style={options.surface}
      {...flowAppearanceLayoutAttributes({
        appearance: options.appearance,
        revealTarget,
        previewState,
      })}
    >
      <div className="sc-course-illustrated-explanation__body">{children}</div>
      {footer ? <div className="sc-course-illustrated-explanation__footer">{footer}</div> : null}
    </div>
  );
}

interface IllustratedExplanationSectionSurfaceProps {
  children: ReactNode;
  controls?: ReactNode;
  role: IllustratedExplanationSectionRole;
}

export function IllustratedExplanationSectionSurface({
  children,
  controls,
  role,
}: IllustratedExplanationSectionSurfaceProps) {
  return (
    <div
      className="sc-course-illustrated-explanation__section-surface"
      data-illustrated-explanation-role={role}
      {...{ [FLOW_REVEAL_ITEM_ATTR]: "" }}
    >
      {controls ? (
        <div className="sc-course-illustrated-explanation__section-controls">{controls}</div>
      ) : null}
      {children}
    </div>
  );
}

export function readIllustratedExplanationSectionRole(
  value: unknown,
): IllustratedExplanationSectionRole {
  return value === "media" ? "media" : "explanation";
}
