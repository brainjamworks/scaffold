import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/cn";

import {
  FLOW_REVEAL_ITEM_ATTR,
  flowAppearanceLayoutAttributes,
  type FlowRevealPreviewState,
} from "../shared/model/flow-appearance";
import "../shared/view/flow-reveal.css";
import type { EditorialLeadOptions } from "./editorial-lead-options";

export type EditorialLeadSectionRole = "lead" | "supporting";

interface EditorialLeadShellProps {
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
  options: EditorialLeadOptions;
  previewState?: FlowRevealPreviewState | null;
  revealTarget?: boolean;
  sectionCount: number;
  shellRef?: Ref<HTMLDivElement>;
}

export function EditorialLeadShell({
  children,
  className,
  footer,
  options,
  previewState = null,
  revealTarget = false,
  sectionCount,
  shellRef,
}: EditorialLeadShellProps) {
  return (
    <div
      ref={shellRef}
      className={cn("sc-course-editorial-lead", className)}
      data-alignment={options.alignment}
      data-section-count={sectionCount}
      data-tone={options.tone}
      {...flowAppearanceLayoutAttributes({
        appearance: options.appearance,
        revealTarget,
        previewState,
      })}
    >
      <div className="sc-course-editorial-lead__rule" aria-hidden="true" />
      <div className="sc-course-editorial-lead__body">{children}</div>
      {footer ? <div className="sc-course-editorial-lead__footer">{footer}</div> : null}
    </div>
  );
}

interface EditorialLeadSectionSurfaceProps {
  children: ReactNode;
  controls?: ReactNode;
  role: EditorialLeadSectionRole;
}

export function EditorialLeadSectionSurface({
  children,
  controls,
  role,
}: EditorialLeadSectionSurfaceProps) {
  return (
    <div
      className="sc-course-editorial-lead__section-surface"
      data-editorial-lead-role={role}
      {...{ [FLOW_REVEAL_ITEM_ATTR]: "" }}
    >
      {controls ? (
        <div className="sc-course-editorial-lead__section-controls">{controls}</div>
      ) : null}
      {children}
    </div>
  );
}

export function readEditorialLeadSectionRole(value: unknown): EditorialLeadSectionRole {
  return value === "lead" ? "lead" : "supporting";
}
