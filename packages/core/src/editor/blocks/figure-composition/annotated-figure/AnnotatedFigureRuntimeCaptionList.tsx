import { useCallback, useRef } from "react";

import {
  BoundedScrollHint,
  useBoundedScrollAffordance,
} from "@/editor/bounded-containers/view/bounded-scroll";
import { renderRuntimeRichTextNode } from "@/editor/rich-text/runtime/render-rich-text";
import { cn } from "@/lib/cn";
import { presentationVisualTargetAttributes } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import {
  matchesPresentationTargetMarkerFilter,
  type PresentationTargetMarkerFilter,
} from "@/runtime/presentation/visual/runtime-visual-target-eligibility";

import type { AnnotatedFigureAnnotationProjection } from "./annotated-figure-document-model";

export interface AnnotatedFigureRuntimeCaptionListProps {
  annotations: readonly AnnotatedFigureAnnotationProjection[];
  markAnnotationTargets?: PresentationTargetMarkerFilter;
  onAnnotationElementChange?: (annotationId: string, element: HTMLElement | null) => void;
  presentation?: "compact" | "expanded";
  visuallyHidden?: boolean;
}

/** Static learner projection of the persisted ordered annotation paragraphs. */
export function AnnotatedFigureRuntimeCaptionList({
  annotations,
  markAnnotationTargets = false,
  onAnnotationElementChange,
  presentation = "compact",
  visuallyHidden = false,
}: AnnotatedFigureRuntimeCaptionListProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  useBoundedScrollAffordance(frameRef);

  if (annotations.length === 0) return null;

  const list = (
    <ol
      aria-label="Annotations"
      className={cn(
        "sc-course-annotated-figure__runtime-caption-list",
        !visuallyHidden && "sc-course-annotated-figure__legend",
        visuallyHidden && "sc-sr-only",
      )}
      {...(!visuallyHidden ? { "data-bounded-scroll": "" } : {})}
      data-presentation={presentation}
      data-visual={visuallyHidden ? "false" : "true"}
    >
      {annotations.map((annotation) => (
        <AnnotatedFigureRuntimeCaptionItem
          key={annotation.id}
          annotation={annotation}
          visuallyHidden={visuallyHidden}
          markAnnotationTarget={matchesPresentationTargetMarkerFilter(
            markAnnotationTargets,
            annotation.id,
          )}
          {...(onAnnotationElementChange ? { onElementChange: onAnnotationElementChange } : {})}
        />
      ))}
    </ol>
  );

  if (visuallyHidden) return list;

  return (
    <div
      ref={frameRef}
      className="sc-course-annotated-figure__runtime-caption-frame"
      data-bounded-scroll-frame=""
      data-presentation={presentation}
    >
      {list}
      <BoundedScrollHint />
    </div>
  );
}

function AnnotatedFigureRuntimeCaptionItem({
  annotation,
  visuallyHidden,
  markAnnotationTarget,
  onElementChange,
}: {
  annotation: AnnotatedFigureAnnotationProjection;
  visuallyHidden: boolean;
  markAnnotationTarget: boolean;
  onElementChange?: (annotationId: string, element: HTMLElement | null) => void;
}) {
  const setItemRef = useCallback(
    (element: HTMLLIElement | null) => {
      onElementChange?.(annotation.id, element);
    },
    [annotation.id, onElementChange],
  );

  return (
    <li
      ref={setItemRef}
      className="sc-course-annotated-figure__annotation"
      data-annotation-id={annotation.id}
      {...(markAnnotationTarget ? presentationVisualTargetAttributes(annotation.id) : {})}
    >
      <span className="sc-course-annotated-figure__annotation-number" aria-hidden="true">
        {annotation.number}
      </span>
      <div className="sc-course-annotated-figure__annotation-caption">
        {annotation.title ? (
          <strong className="sc-course-annotated-figure__annotation-title">
            {annotation.title}
          </strong>
        ) : null}
        {renderRuntimeRichTextNode(
          annotation.captionNode.toJSON(),
          `annotated-figure-caption:${annotation.id}`,
          { linksAsText: visuallyHidden },
        )}
      </div>
    </li>
  );
}
