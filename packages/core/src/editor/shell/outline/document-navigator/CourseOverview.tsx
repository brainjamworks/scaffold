import type { EmbeddedNodeId } from "@scaffold/contracts";
import type { DocumentTreeItem } from "@/document/model/document-tree";
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { CourseOutlineSurfaceDragProjection } from "../CourseOutlineSurfaceDragSession";

import { CourseSectionGroup } from "./CourseSectionGroup";

export function CourseOverview({
  expandedSectionIds,
  roots,
  surfaceDragProjection,
  selectedId,
  selectedSurfaceId,
  registerSectionControl,
  registerSurfaceControl,
  onSelectSection,
  onSelectSurface,
  onShowSurfaceStructure,
  canDragSurface,
  movementAvailable,
  onSectionExpandedChange,
  onDeleteSection,
  onDeleteSurface,
  onDuplicateSection,
  onDuplicateSurface,
  onMoveSurface,
  onRenameSection,
  onRenameSurface,
  onSurfaceSettings,
  registerSectionActionControl,
}: {
  readonly expandedSectionIds: ReadonlySet<EmbeddedNodeId>;
  readonly roots: readonly DocumentTreeItem[];
  readonly surfaceDragProjection: CourseOutlineSurfaceDragProjection | null;
  readonly selectedId: string | null;
  readonly selectedSurfaceId: string | null;
  readonly registerSectionControl: (
    sectionId: EmbeddedNodeId,
    element: HTMLButtonElement | null,
  ) => void;
  readonly registerSurfaceControl: (surfaceId: string, element: HTMLButtonElement | null) => void;
  readonly onSelectSection: (item: DocumentTreeItem) => void;
  readonly onSelectSurface: (item: DocumentTreeItem) => void;
  readonly onShowSurfaceStructure: (item: DocumentTreeItem) => void;
  readonly canDragSurface: (item: DocumentTreeItem) => boolean;
  readonly movementAvailable: boolean;
  readonly onSectionExpandedChange: (sectionId: EmbeddedNodeId, expanded: boolean) => void;
  readonly onDeleteSection: (item: DocumentTreeItem) => void;
  readonly onDeleteSurface?: (item: DocumentTreeItem) => void;
  readonly onDuplicateSection: (item: DocumentTreeItem) => void;
  readonly onMoveSurface?: (item: DocumentTreeItem, opener: HTMLButtonElement) => void;
  readonly onDuplicateSurface?: (item: DocumentTreeItem) => void;
  readonly onRenameSection: (item: DocumentTreeItem) => void;
  readonly onRenameSurface?: (item: DocumentTreeItem, value: string) => boolean;
  readonly onSurfaceSettings?: (item: DocumentTreeItem) => void;
  readonly registerSectionActionControl: (
    sectionId: string,
    element: HTMLButtonElement | null,
  ) => void;
}) {
  const overviewRef = useRef<HTMLDivElement>(null);
  const hasMovableSurface = roots.some((section) =>
    section.children.some((child) => child.kind === "surface" && canDragSurface(child)),
  );
  useCourseOutlineReorderMotion(overviewRef, roots, surfaceDragProjection);
  return (
    <div ref={overviewRef} className="sc-document-navigator-overview" aria-label="Course overview">
      {roots
        .filter((item) => item.kind === "course-section")
        .map((section) => (
          <CourseSectionGroup
            key={section.id}
            expanded={expandedSectionIds.has(section.id)}
            item={section}
            hasMovableSurface={hasMovableSurface}
            surfaceDragProjection={surfaceDragProjection}
            selected={section.id === selectedId}
            selectedSurfaceId={selectedSurfaceId}
            registerSelectionControl={(element) => registerSectionControl(section.id, element)}
            registerSurfaceControl={registerSurfaceControl}
            onSelect={onSelectSection}
            onSelectSurface={onSelectSurface}
            onShowSurfaceStructure={onShowSurfaceStructure}
            canDragSurface={canDragSurface}
            movementAvailable={movementAvailable}
            onExpandedChange={(expanded) => onSectionExpandedChange(section.id, expanded)}
            onDeleteSection={onDeleteSection}
            {...(onDeleteSurface ? { onDeleteSurface } : {})}
            onDuplicateSection={onDuplicateSection}
            {...(onDuplicateSurface ? { onDuplicateSurface } : {})}
            {...(onMoveSurface ? { onMoveSurface } : {})}
            onRenameSection={onRenameSection}
            {...(onRenameSurface ? { onRenameSurface } : {})}
            {...(onSurfaceSettings ? { onSurfaceSettings } : {})}
            registerSectionActionControl={registerSectionActionControl}
          />
        ))}
    </div>
  );
}

interface OutlineMotion {
  readonly animation: Animation;
  readonly element: HTMLElement;
}

function useCourseOutlineReorderMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  roots: readonly DocumentTreeItem[],
  projection: CourseOutlineSurfaceDragProjection | null,
): void {
  const targetRectsRef = useRef(new Map<string, DOMRect>());
  const motionRef = useRef(new Map<string, OutlineMotion>());

  useLayoutEffect(() => {
    const root = rootRef.current;
    const ownerWindow = root?.ownerDocument.defaultView;
    if (!root || !ownerWindow) return;
    const reducedMotion =
      ownerWindow.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const previousRects = targetRectsRef.current;
    const nextRects = new Map<string, DOMRect>();
    const nextMotion = new Map<string, OutlineMotion>();
    const liveKeys = new Set<string>();

    for (const element of root.querySelectorAll<HTMLElement>("[data-course-outline-motion-id]")) {
      const key = element.dataset.courseOutlineMotionId;
      if (!key) continue;
      liveKeys.add(key);
      const existing = motionRef.current.get(key);
      const presentationRect = element.getBoundingClientRect();
      existing?.animation.cancel();
      const targetRect = element.getBoundingClientRect();
      nextRects.set(key, targetRect);
      const fromRect = existing?.element === element ? presentationRect : previousRects.get(key);
      if (
        reducedMotion ||
        !fromRect ||
        element.hasAttribute("data-course-outline-projected-source")
      ) {
        continue;
      }
      const x = fromRect.left - targetRect.left;
      const y = fromRect.top - targetRect.top;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
      const animation = element.animate(
        [{ transform: `translate3d(${x}px, ${y}px, 0)` }, { transform: "translate3d(0, 0, 0)" }],
        { duration: 180, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" },
      );
      nextMotion.set(key, { animation, element });
    }

    for (const [key, motion] of motionRef.current) {
      if (!liveKeys.has(key)) motion.animation.cancel();
    }
    targetRectsRef.current = nextRects;
    motionRef.current = nextMotion;
  }, [projection, rootRef, roots]);

  useLayoutEffect(
    () => () => {
      for (const motion of motionRef.current.values()) motion.animation.cancel();
      motionRef.current.clear();
    },
    [],
  );
}
