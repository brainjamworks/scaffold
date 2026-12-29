import type { EmbeddedNodeId } from "@scaffold/contracts";

import type { SurfaceDestination, SurfaceId } from "@/document/model/course-structure";
import type { DocumentTreeItem } from "@/document/model/document-tree";

export interface CourseOutlineSurfaceDropTarget {
  readonly targetSurfaceId?: SurfaceId;
  readonly targetSectionId?: EmbeddedNodeId;
  readonly destination: SurfaceDestination;
}

export function orderedCourseOutlineSurfaces(
  roots: readonly DocumentTreeItem[],
): readonly DocumentTreeItem[] {
  const surfaces: DocumentTreeItem[] = [];
  const visit = (items: readonly DocumentTreeItem[]) => {
    for (const item of items) {
      if (item.kind === "surface") surfaces.push(item);
      else if (item.kind === "course-section") visit(item.children);
    }
  };
  visit(roots);
  return surfaces;
}

export function deriveCourseOutlineSurfaceDropTargets(
  roots: readonly DocumentTreeItem[],
  sourceId: EmbeddedNodeId,
): readonly CourseOutlineSurfaceDropTarget[] {
  const sectionBySurfaceId = new Map(
    roots.flatMap((root) =>
      root.kind === "course-section"
        ? root.children
            .filter((child) => child.kind === "surface")
            .map((child) => [child.id, root.id] as const)
        : [],
    ),
  );
  const surfaces = orderedCourseOutlineSurfaces(roots);
  const sourceIndex = surfaces.findIndex((item) => item.id === sourceId);
  if (sourceIndex < 0) return [];

  const targets: CourseOutlineSurfaceDropTarget[] = [];
  for (const root of roots) {
    if (root.kind !== "course-section" || root.children.some((child) => child.kind === "surface")) {
      continue;
    }
    targets.push({
      targetSectionId: root.id,
      destination: { intoCourseSectionId: root.id, edge: "end" },
    });
  }
  for (const [targetIndex, target] of surfaces.entries()) {
    if (target.id === sourceId) continue;
    const crossesSection = sectionBySurfaceId.get(sourceId) !== sectionBySurfaceId.get(target.id);
    if (crossesSection || sourceIndex !== targetIndex - 1) {
      targets.push({ targetSurfaceId: target.id, destination: { beforeSurfaceId: target.id } });
    }
    if (crossesSection || sourceIndex !== targetIndex + 1) {
      targets.push({ targetSurfaceId: target.id, destination: { afterSurfaceId: target.id } });
    }
  }
  return targets;
}
