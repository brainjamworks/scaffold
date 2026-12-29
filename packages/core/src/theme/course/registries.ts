import {
  builtInCourseColourSystemRegistry,
  createCourseColourSystemRegistry,
  type CourseColourSystemRegistry,
  type CourseColourSystemRevision,
} from "./colour-systems/registry";
import {
  builtInCourseDesignThemeRegistry,
  createCourseDesignThemeRegistry,
  type CourseDesignThemeRegistry,
  type CourseDesignThemeRevision,
} from "./designs/registry";

/**
 * Narrow, opt-in additive host Course theme definitions resolved within an immutable
 * ScaffoldApplication scope. Host definitions are pure structured data (no raw CSS).
 */
export interface CourseThemeExtension {
  readonly designs?: readonly CourseDesignThemeRevision[];
  readonly colourSystems?: readonly CourseColourSystemRevision[];
}

export type CourseThemeRegistries = Readonly<{
  designs: CourseDesignThemeRegistry;
  colourSystems: CourseColourSystemRegistry;
}>;

export const builtInCourseThemeRegistries: CourseThemeRegistries = Object.freeze({
  designs: builtInCourseDesignThemeRegistry,
  colourSystems: builtInCourseColourSystemRegistry,
});

export function createCourseThemeRegistries(
  extension?: CourseThemeExtension,
): CourseThemeRegistries {
  const designs = createCourseDesignThemeRegistry([
    ...builtInCourseDesignThemeRegistry.definitions,
    ...(extension?.designs ?? []),
  ]);
  const colourSystems = createCourseColourSystemRegistry([
    ...builtInCourseColourSystemRegistry.definitions,
    ...(extension?.colourSystems ?? []),
  ]);

  for (const design of designs.definitions) {
    if (!colourSystems.get(design.defaultColourSystem)) {
      throw new Error(
        `Course design ${design.id}@${design.revision} references unknown default colour system ${design.defaultColourSystem.id}@${design.defaultColourSystem.revision}`,
      );
    }
  }

  return Object.freeze({
    designs,
    colourSystems,
  });
}
