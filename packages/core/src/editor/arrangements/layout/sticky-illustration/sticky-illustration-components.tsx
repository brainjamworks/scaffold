import type { CSSProperties, ReactNode, Ref } from "react";

import { cn } from "@/lib/cn";

import {
  FLOW_REVEAL_ITEM_ATTR,
  flowAppearanceLayoutAttributes,
  type FlowRevealPreviewState,
} from "../shared/model/flow-appearance";
import "../shared/view/flow-reveal.css";
import {
  formatStickyIllustrationHighlightLabel,
  type StickyIllustrationHighlight,
  type StickyIllustrationOptions,
  type StickyIllustrationSectionRole,
} from "./sticky-illustration-options";
import type { StickyIllustrationMode } from "./sticky-illustration-state";

export interface StickyIllustrationActiveHighlight {
  readonly sectionId: string;
  readonly highlight: StickyIllustrationHighlight;
  readonly label: string;
  readonly stepNumber: number;
  readonly totalSteps: number;
}

interface StickyIllustrationShellProps {
  activeHighlight?: StickyIllustrationActiveHighlight | null;
  children: ReactNode;
  className?: string;
  explanationCount: number;
  footer?: ReactNode;
  options: StickyIllustrationOptions;
  previewState?: FlowRevealPreviewState | null;
  revealTarget?: boolean;
  sectionCount: number;
  shellRef?: Ref<HTMLDivElement>;
  stickyMode: StickyIllustrationMode;
}

export function StickyIllustrationShell({
  activeHighlight = null,
  children,
  className,
  explanationCount,
  footer,
  options,
  previewState = null,
  revealTarget = false,
  sectionCount,
  shellRef,
  stickyMode,
}: StickyIllustrationShellProps) {
  const rowSpanStyle: CSSProperties & { "--sc-sticky-illustration-row-span": string } = {
    "--sc-sticky-illustration-row-span": String(Math.max(explanationCount, 1)),
  };

  return (
    <div
      ref={shellRef}
      style={rowSpanStyle}
      className={cn("sc-course-sticky-illustration", className)}
      data-media-position={options.mediaPosition}
      data-proportion={options.proportion}
      data-surface-style={options.surface}
      data-section-count={sectionCount}
      data-explanation-count={explanationCount}
      data-sticky-mode={stickyMode}
      data-active-explanation-id={
        stickyMode === "active" && activeHighlight ? activeHighlight.sectionId : undefined
      }
      data-active-highlight={
        stickyMode === "active" && activeHighlight ? activeHighlight.highlight : undefined
      }
      {...flowAppearanceLayoutAttributes({
        appearance: options.appearance,
        revealTarget,
        previewState,
      })}
    >
      <div className="sc-course-sticky-illustration__body">{children}</div>
      {footer ? <div className="sc-course-sticky-illustration__footer">{footer}</div> : null}
    </div>
  );
}

interface StickyIllustrationSectionSurfaceProps {
  activeHighlight?: StickyIllustrationActiveHighlight | null;
  authoringHighlightBadge?: string | null;
  children: ReactNode;
  controls?: ReactNode;
  highlight?: StickyIllustrationHighlight | null;
  highlightLayerRef?: Ref<HTMLDivElement>;
  isActive?: boolean;
  isPrimaryMedia?: boolean;
  mediaFrameRef?: Ref<HTMLDivElement>;
  role: StickyIllustrationSectionRole;
  stickyMode: StickyIllustrationMode;
  surfaceAttributes?: Readonly<Record<string, string>>;
}

export function StickyIllustrationSectionSurface({
  activeHighlight = null,
  authoringHighlightBadge = null,
  children,
  controls,
  highlight = null,
  highlightLayerRef,
  isActive = false,
  isPrimaryMedia = false,
  mediaFrameRef,
  role,
  stickyMode,
  surfaceAttributes,
}: StickyIllustrationSectionSurfaceProps) {
  const showRuntimeHighlight =
    role === "media" && isPrimaryMedia && stickyMode === "active" && activeHighlight !== null;

  return (
    <div
      className="sc-course-sticky-illustration__section-surface"
      {...surfaceAttributes}
      data-sticky-illustration-role={role}
      data-sticky-illustration-primary-media={
        role === "media" && isPrimaryMedia ? "true" : undefined
      }
      data-sticky-illustration-highlight={
        role === "explanation" && highlight ? highlight : undefined
      }
      data-sticky-illustration-active={
        role === "explanation" && stickyMode === "active"
          ? isActive
            ? "true"
            : "false"
          : undefined
      }
      {...{ [FLOW_REVEAL_ITEM_ATTR]: "" }}
    >
      {controls ? (
        <div className="sc-course-sticky-illustration__section-controls">{controls}</div>
      ) : null}
      {authoringHighlightBadge ? (
        <div
          className="sc-course-sticky-illustration__authoring-badge"
          contentEditable={false}
          data-sticky-illustration-highlight-badge=""
        >
          {authoringHighlightBadge}
        </div>
      ) : null}
      {role === "media" ? (
        <div className="sc-course-sticky-illustration__media-frame" ref={mediaFrameRef}>
          {children}
          {showRuntimeHighlight ? (
            <div
              ref={highlightLayerRef}
              className="sc-course-sticky-illustration__highlight-layer"
              aria-hidden="true"
              contentEditable={false}
              data-sticky-illustration-highlight-layer=""
              data-highlight-region={activeHighlight.highlight}
            >
              <div
                className="sc-course-sticky-illustration__highlight-reticle"
                data-highlight-region={activeHighlight.highlight}
              />
            </div>
          ) : null}
        </div>
      ) : (
        children
      )}
      {showRuntimeHighlight ? (
        <div
          className="sc-course-sticky-illustration__highlight-caption"
          contentEditable={false}
          data-sticky-illustration-highlight-caption=""
          data-active-explanation-id={activeHighlight.sectionId}
          data-highlight-region={activeHighlight.highlight}
        >
          <span className="sc-course-sticky-illustration__highlight-step">
            {activeHighlight.stepNumber} / {activeHighlight.totalSteps}
          </span>
          <span className="sc-course-sticky-illustration__highlight-label">
            {activeHighlight.label}
          </span>
          <span className="sc-course-sticky-illustration__highlight-region-tag">
            {formatStickyIllustrationHighlightLabel(activeHighlight.highlight)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
