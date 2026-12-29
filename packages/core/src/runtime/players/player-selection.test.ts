import { describe, expect, it } from "vite-plus/test";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createCourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { projectCourseStructure } from "@/document/model/course-structure";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { resolvePagePlayerPresentation, selectRuntimePlayer } from "./player-selection";

const PAGE_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface-page");
const ACTIVITY_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface-actv");
const FIRST_SLIDE_ID = EmbeddedNodeIdSchema.parse("slide_000002");
const SECOND_SLIDE_ID = EmbeddedNodeIdSchema.parse("slide_000001");
const COURSE_SECTION_ID = EmbeddedNodeIdSchema.parse("section00001");

describe("selectRuntimePlayer", () => {
  it("selects the page Surface with default presentation from page-default content", () => {
    const content = createScaffoldDocumentContent({ mode: "page", surfaceId: PAGE_SURFACE_ID });

    const structure = projectCourseStructure(content);
    expect(structure?.kind).toBe("page");
    expect(selectRuntimePlayer(content)).toEqual({
      player: "page",
      mode: "page",
      presentation: "default",
      structure,
    });
  });

  it("selects runtime/players/page with compact presentation for validated page-activity content without block counting", () => {
    const application = createScaffoldApplication();
    const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
    });

    for (const blockActionIds of [["flashcard"], ["mcq"], ["flashcard", "mcq"]] as const) {
      const created = createActivityDocumentContent({
        authoringEnvironment,
        blockActionIds: [...blockActionIds] as [string, ...string[]],
        surfaceId: ACTIVITY_SURFACE_ID,
      });
      if (created.isErr()) {
        throw new Error(`Expected Activity fixture for ${blockActionIds.join("+")}.`);
      }

      const activityContent = created.value;
      const activitySurface = activityContent.content?.[0]?.content?.[0];
      expect(activitySurface?.attrs?.["variant"]).toBe(PAGE_ACTIVITY_SURFACE_VARIANT);

      const activityStructure = projectCourseStructure(activityContent);
      expect(selectRuntimePlayer(activityContent)).toEqual({
        player: "page",
        mode: "page",
        presentation: "compact",
        structure: activityStructure,
      });

      // Existing page-default documents with IDENTICAL block content stay ordinary pages.
      const identicalPageContent = structuredClone(activityContent);
      const identicalPageSurface = identicalPageContent.content?.[0]?.content?.[0];
      if (!identicalPageSurface) throw new Error("missing cloned page surface");
      identicalPageSurface.attrs = {
        ...identicalPageSurface.attrs,
        id: PAGE_SURFACE_ID,
        variant: "page-default",
      };

      const identicalPageStructure = projectCourseStructure(identicalPageContent);
      expect(resolvePagePlayerPresentation(identicalPageContent)).toBe("default");
      expect(selectRuntimePlayer(identicalPageContent)).toEqual({
        player: "page",
        mode: "page",
        presentation: "default",
        structure: identicalPageStructure,
      });
    }
  });

  it("preserves slideshow Surface order", () => {
    const content = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
      surfaceId: FIRST_SLIDE_ID,
    });
    const courseDocument = content.content?.[0];
    const firstSection = courseDocument?.content?.[0];
    const firstSurface = courseDocument?.content?.[1];
    if (!courseDocument || !firstSection || !firstSurface)
      throw new Error("missing slideshow fixture");
    const slideCover = builtInSurfaceVariantRegistry.get("slide-cover");
    if (!slideCover) throw new Error("missing slide-cover definition");
    courseDocument.content = [
      firstSection,
      firstSurface,
      slideCover.createSurface({ surfaceId: SECOND_SLIDE_ID }),
    ];
    const before = structuredClone(content);

    const selection = selectRuntimePlayer(content);

    const structure = projectCourseStructure(content);
    expect(structure?.kind).toBe("slideshow");
    expect(selection).toEqual({
      player: "slideshow",
      mode: "slideshow",
      structure,
    });
    expect(content).toEqual(before);
  });

  it("flattens a sectioned Slideshow without selecting Course Section boundaries", () => {
    const content = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
      surfaceId: FIRST_SLIDE_ID,
    });
    const courseDocument = content.content?.[0];
    const firstSurface = courseDocument?.content?.[1];
    const slideCover = builtInSurfaceVariantRegistry.get("slide-cover");
    if (!courseDocument || !firstSurface || !slideCover) {
      throw new Error("missing sectioned slideshow fixture");
    }
    courseDocument.content = [
      { type: "courseSection", attrs: { id: COURSE_SECTION_ID, title: "Introduction" } },
      firstSurface,
      slideCover.createSurface({ surfaceId: SECOND_SLIDE_ID }),
    ];

    const structure = projectCourseStructure(content);
    expect(structure?.kind).toBe("slideshow");
    expect(selectRuntimePlayer(content)).toEqual({
      player: "slideshow",
      mode: "slideshow",
      structure,
    });
    expect(structure?.surfaceIds).not.toContain(COURSE_SECTION_ID);
  });

  it("returns no player selection for malformed Course Structure", () => {
    const content = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
      surfaceId: FIRST_SLIDE_ID,
    });
    const courseDocument = content.content?.[0];
    const firstSurface = courseDocument?.content?.[1];
    if (!courseDocument || !firstSurface) throw new Error("missing slideshow fixture");
    courseDocument.content = [
      firstSurface,
      { type: "courseSection", attrs: { id: COURSE_SECTION_ID, title: "Practice" } },
      structuredClone(firstSurface),
    ];

    expect(selectRuntimePlayer(content)).toBeNull();
  });

  it("returns no player selection for a Course Section containing child content", () => {
    const content = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
      surfaceId: FIRST_SLIDE_ID,
    });
    const courseDocument = content.content?.[0];
    const firstSurface = courseDocument?.content?.[1];
    if (!courseDocument || !firstSurface) throw new Error("missing slideshow fixture");
    courseDocument.content = [
      {
        type: "courseSection",
        attrs: { id: COURSE_SECTION_ID, title: "Practice" },
        content: [{ type: "paragraph" }],
      },
      firstSurface,
    ];

    expect(selectRuntimePlayer(content)).toBeNull();
  });
});
