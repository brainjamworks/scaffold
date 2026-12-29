import type { JSONContent } from "@tiptap/core";

import { projectCourseStructure } from "@/document/model/course-structure";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";

import type { PagePlayerPresentation, RuntimePlayerSelection } from "./player-types";

/**
 * Resolves explicit page presentation strictly from the validated page Surface
 * variant — never by counting or inspecting block children.
 */
export function resolvePagePlayerPresentation(content: JSONContent): PagePlayerPresentation {
  const surface = content.content?.[0]?.content?.[0];
  if (surface?.type === "surface" && surface.attrs?.["variant"] === PAGE_ACTIVITY_SURFACE_VARIANT) {
    return "compact";
  }
  return "default";
}

export function selectRuntimePlayer(content: JSONContent): RuntimePlayerSelection | null {
  const structure = projectCourseStructure(content);
  if (!structure) return null;

  if (structure.kind === "page") {
    return {
      player: "page",
      mode: "page",
      presentation: resolvePagePlayerPresentation(content),
      structure,
    };
  }

  return {
    player: "slideshow",
    mode: "slideshow",
    structure,
  };
}
