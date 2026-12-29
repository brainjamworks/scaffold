import {
  CourseSectionAttrsSchema,
  EmbeddedNodeIdSchema,
  type CourseSectionAttrs,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";

import type { CourseSectionId, SurfaceId } from "./types";

interface ProjectedCourseSurfaceBase {
  readonly id: SurfaceId;
  readonly index: number;
}

export interface ProjectedPageCourseSurface extends ProjectedCourseSurfaceBase {
  readonly courseSectionId: null;
  readonly courseSectionSurfaceIndex: null;
}

export interface ProjectedSlideshowCourseSurface extends ProjectedCourseSurfaceBase {
  readonly courseSectionId: CourseSectionId;
  readonly courseSectionSurfaceIndex: number;
}

export type ProjectedCourseSurface = ProjectedPageCourseSurface | ProjectedSlideshowCourseSurface;

export interface ProjectedCourseSection {
  readonly id: CourseSectionId;
  readonly title: string;
  readonly index: number;
  readonly surfaceIds: readonly SurfaceId[];
  readonly firstSurfaceId: SurfaceId | null;
}

interface ProjectedCourseStructureBase<TSurface extends ProjectedCourseSurface> {
  readonly surfaceIds: readonly SurfaceId[];
  readonly surfaces: readonly TSurface[];
  readonly surfaceById: Readonly<Record<string, TSurface>>;
  readonly courseSections: readonly ProjectedCourseSection[];
  readonly courseSectionById: Readonly<Record<string, ProjectedCourseSection>>;
}

export interface ProjectedPageCourseStructure extends ProjectedCourseStructureBase<ProjectedPageCourseSurface> {
  readonly kind: "page";
  readonly mode: "page";
  readonly surfaceIds: readonly [SurfaceId];
  readonly surfaces: readonly [ProjectedPageCourseSurface];
  readonly courseSections: readonly [];
}

export interface ProjectedSlideshowCourseStructure extends ProjectedCourseStructureBase<ProjectedSlideshowCourseSurface> {
  readonly kind: "slideshow";
  readonly mode: "slideshow";
  readonly courseSections: readonly [ProjectedCourseSection, ...ProjectedCourseSection[]];
}

export type ProjectedCourseStructure =
  | ProjectedPageCourseStructure
  | ProjectedSlideshowCourseStructure;

export function projectCourseStructure(content: JSONContent): ProjectedCourseStructure | null {
  if (content.type !== "doc" || content.content?.length !== 1) return null;
  const courseDocument = content.content[0];
  if (courseDocument?.type !== "courseDocument") return null;
  const mode = courseDocument.attrs?.["mode"];
  if (mode !== "page" && mode !== "slideshow") return null;

  const children = courseDocument.content ?? [];
  if (mode === "page") return projectPage(children);
  return projectSlideshow(children);
}

function projectPage(children: readonly JSONContent[]): ProjectedPageCourseStructure | null {
  if (children.length !== 1) return null;
  const surfaceId = parseSurfaceId(children[0]);
  if (!surfaceId) return null;
  const surface = freezePageSurface(surfaceId, 0);
  return Object.freeze({
    kind: "page",
    mode: "page",
    surfaceIds: Object.freeze([surfaceId]) as readonly [SurfaceId],
    surfaces: Object.freeze([surface]) as readonly [ProjectedPageCourseSurface],
    surfaceById: freezeLookup([surface]),
    courseSections: Object.freeze([]) as readonly [],
    courseSectionById: freezeLookup([]),
  });
}

function projectSlideshow(
  children: readonly JSONContent[],
): ProjectedSlideshowCourseStructure | null {
  if (children[0]?.type !== "courseSection") return null;
  const surfaces: ProjectedSlideshowCourseSurface[] = [];
  const courseSections: ProjectedCourseSection[] = [];
  const ids = new Set<string>();
  let activeSection: CourseSectionAttrs | null = null;
  let memberSurfaceIds: SurfaceId[] = [];

  const finishActiveSection = () => {
    if (!activeSection) return false;
    courseSections.push(
      Object.freeze({
        id: activeSection.id,
        title: activeSection.title,
        index: courseSections.length,
        surfaceIds: Object.freeze(memberSurfaceIds),
        firstSurfaceId: memberSurfaceIds[0] ?? null,
      }),
    );
    memberSurfaceIds = [];
    return true;
  };

  for (const child of children) {
    if (child.type === "courseSection") {
      if (activeSection && !finishActiveSection()) return null;
      if (child.content && child.content.length > 0) return null;
      const parsed = CourseSectionAttrsSchema.safeParse({
        id: child.attrs?.["id"],
        title: child.attrs?.["title"],
      });
      if (!parsed.success || ids.has(parsed.data.id)) return null;
      ids.add(parsed.data.id);
      activeSection = parsed.data;
      continue;
    }

    const surfaceId = parseSurfaceId(child);
    if (!activeSection || !surfaceId || ids.has(surfaceId)) return null;
    ids.add(surfaceId);
    memberSurfaceIds.push(surfaceId);
    surfaces.push(
      freezeSlideshowSurface(
        surfaceId,
        surfaces.length,
        activeSection.id,
        memberSurfaceIds.length - 1,
      ),
    );
  }

  if (!finishActiveSection()) return null;
  const [firstSection, ...remainingSections] = courseSections;
  if (!firstSection) return null;
  const nonemptySections: [ProjectedCourseSection, ...ProjectedCourseSection[]] = [
    firstSection,
    ...remainingSections,
  ];
  return Object.freeze({
    kind: "slideshow",
    mode: "slideshow",
    surfaceIds: Object.freeze(surfaces.map(({ id }) => id)),
    surfaces: Object.freeze(surfaces),
    surfaceById: freezeLookup(surfaces),
    courseSections: Object.freeze(nonemptySections),
    courseSectionById: freezeLookup(courseSections),
  });
}

function parseSurfaceId(node: JSONContent | undefined): SurfaceId | null {
  if (node?.type !== "surface") return null;
  const parsed = EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]);
  return parsed.success ? parsed.data : null;
}

function freezePageSurface(id: SurfaceId, index: number): ProjectedPageCourseSurface {
  return Object.freeze({
    id,
    index,
    courseSectionId: null,
    courseSectionSurfaceIndex: null,
  });
}

function freezeSlideshowSurface(
  id: SurfaceId,
  index: number,
  courseSectionId: CourseSectionId,
  courseSectionSurfaceIndex: number,
): ProjectedSlideshowCourseSurface {
  return Object.freeze({ id, index, courseSectionId, courseSectionSurfaceIndex });
}

function freezeLookup<T extends { readonly id: string }>(items: readonly T[]) {
  return Object.freeze(Object.fromEntries(items.map((item) => [item.id, item]))) as Readonly<
    Record<string, T>
  >;
}
