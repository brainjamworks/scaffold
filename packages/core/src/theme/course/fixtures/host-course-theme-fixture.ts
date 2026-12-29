import type { PersistedCourseTheme } from "@scaffold/contracts";

import type { CourseColourSystemRevision } from "../colour-systems/registry";
import type { CourseDesignThemeRevision } from "../designs/registry";
import type { CourseThemeExtension } from "../registries";

/**
 * Example host Course colour system using bundled Radix scales and complete light/dark
 * data-series palettes. Pure structured data (no raw CSS).
 */
export const EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1 = Object.freeze({
  id: "acme-forest",
  revision: "1",
  label: "Acme Forest",
  description: "A calm mint-led host Course colour system with sand neutrals.",
  radix: Object.freeze({
    accentColor: "mint",
    grayColor: "sand",
  }),
  dataSeries: Object.freeze({
    light: Object.freeze([
      "#0d7a5f",
      "#1c6ea4",
      "#8c5a00",
      "#9e3a59",
      "#5b4cb3",
      "#2d7d46",
      "#b54a24",
      "#36627a",
    ] as const),
    dark: Object.freeze([
      "#5ce1b8",
      "#6cc4ff",
      "#ffd166",
      "#ff8fa8",
      "#b6a6ff",
      "#7be098",
      "#ff9b71",
      "#8ad6e8",
    ] as const),
  }),
  semantics: Object.freeze({
    info: "cyan",
    warning: "amber",
    success: "mint",
    error: "ruby",
    correct: "mint",
    incorrect: "ruby",
    completed: "green",
  }),
} satisfies CourseColourSystemRevision);

/**
 * Example host Course design demonstrating approved token overrides and built-in style base
 * reuse without raw CSS in documents.
 */
export const EXAMPLE_HOST_EDITORIAL_DESIGN_V1 = Object.freeze({
  id: "acme-editorial",
  revision: "1",
  label: "Acme Editorial",
  description: "A serif-led host Course design with approved spacing token overrides.",
  defaultColourSystem: Object.freeze({ id: "acme-forest", revision: "1" }),
  radix: Object.freeze({
    radius: "small",
    scaling: "105%",
    panelBackground: "translucent",
  }),
  typography: Object.freeze({
    defaultFontId: "scaffold-source-serif-4",
    headingFontId: "scaffold-poppins",
    codeFontId: "scaffold-jetbrains-mono",
  }),
  authorDefaults: Object.freeze({
    typography: Object.freeze({
      defaultFontId: "scaffold-source-serif-4",
      headingFontId: "scaffold-poppins",
      codeFontId: "scaffold-jetbrains-mono",
      bodyWeight: 500,
      headingWeight: 700,
      courseTextSize: "standard",
      bodyLineSpacing: "relaxed",
      headingLineSpacing: "tight",
      headingLetterSpacing: "wide",
      uppercaseHeadings: true,
    }),
    design: Object.freeze({
      roundness: "subtle",
      stroke: "strong",
      shadow: "soft",
      density: "spacious",
    }),
  }),
  authorMappings: Object.freeze({
    typography: Object.freeze({
      courseTextSize: Object.freeze({ smaller: "0.94", standard: "1", larger: "1.12" }),
      bodyLineSpacing: Object.freeze({ tight: "1.45", standard: "1.6", relaxed: "1.75" }),
      headingLineSpacing: Object.freeze({ tight: "1.08", standard: "1.2", relaxed: "1.32" }),
      headingLetterSpacing: Object.freeze({
        tight: "-0.01em",
        standard: "0.01em",
        wide: "0.06em",
      }),
    }),
    design: Object.freeze({
      roundness: Object.freeze({
        square: "none",
        subtle: "small",
        rounded: "medium",
        full: "full",
      }),
      stroke: Object.freeze({ light: "1px", standard: "1.5px", strong: "2px" }),
      shadow: Object.freeze({
        none: "none",
        soft: "0 2px 6px rgb(15 23 42 / 0.14)",
        defined: "0 6px 18px rgb(15 23 42 / 0.22)",
      }),
      density: Object.freeze({ compact: "0.9", comfortable: "1", spacious: "1.2" }),
    }),
  }),
  baseRootClassName: "sc-course-theme-scaffold-flow-v1",
  tokenOverrides: Object.freeze({
    "--sc-container-flow-gap": "1.25rem",
    "--sc-course-assessment-control-min-height": "3rem",
  }),
  rootClassName: "sc-course-theme-acme-editorial-v1",
} satisfies CourseDesignThemeRevision);

export const EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1 = Object.freeze({
  id: "beacon-amber",
  revision: "1",
  label: "Beacon Amber",
  description: "A warm orange-led host Course colour system for simultaneous-host tests.",
  radix: Object.freeze({
    accentColor: "orange",
    grayColor: "slate",
  }),
  dataSeries: Object.freeze({
    light: Object.freeze([
      "#c2410c",
      "#1d4ed8",
      "#0f766e",
      "#a16207",
      "#be123c",
      "#6d28d9",
      "#15803d",
      "#334155",
    ] as const),
    dark: Object.freeze([
      "#fb923c",
      "#60a5fa",
      "#2dd4bf",
      "#facc15",
      "#fb7185",
      "#a78bfa",
      "#4ade80",
      "#cbd5e1",
    ] as const),
  }),
  semantics: Object.freeze({
    info: "blue",
    warning: "orange",
    success: "green",
    error: "tomato",
    correct: "green",
    incorrect: "tomato",
    completed: "indigo",
  }),
} satisfies CourseColourSystemRevision);

export const EXAMPLE_SECOND_HOST_DESIGN_V1 = Object.freeze({
  id: "beacon-studio",
  revision: "1",
  label: "Beacon Studio",
  description: "A compact Inter-led host Course design for simultaneous-host isolation tests.",
  defaultColourSystem: Object.freeze({ id: "beacon-amber", revision: "1" }),
  radix: Object.freeze({
    radius: "none",
    scaling: "95%",
    panelBackground: "solid",
  }),
  typography: Object.freeze({
    defaultFontId: "scaffold-inter",
    headingFontId: "scaffold-inter",
    codeFontId: "scaffold-jetbrains-mono",
  }),
  authorDefaults: Object.freeze({
    typography: Object.freeze({
      defaultFontId: "scaffold-inter",
      headingFontId: "scaffold-inter",
      codeFontId: "scaffold-jetbrains-mono",
      bodyWeight: 400,
      headingWeight: 800,
      courseTextSize: "smaller",
      bodyLineSpacing: "tight",
      headingLineSpacing: "standard",
      headingLetterSpacing: "tight",
      uppercaseHeadings: false,
    }),
    design: Object.freeze({
      roundness: "square",
      stroke: "light",
      shadow: "none",
      density: "compact",
    }),
  }),
  authorMappings: Object.freeze({
    typography: Object.freeze({
      courseTextSize: Object.freeze({ smaller: "0.875", standard: "1", larger: "1.08" }),
      bodyLineSpacing: Object.freeze({ tight: "1.35", standard: "1.5", relaxed: "1.65" }),
      headingLineSpacing: Object.freeze({ tight: "1.1", standard: "1.2", relaxed: "1.3" }),
      headingLetterSpacing: Object.freeze({
        tight: "-0.03em",
        standard: "0em",
        wide: "0.03em",
      }),
    }),
    design: Object.freeze({
      roundness: Object.freeze({
        square: "none",
        subtle: "small",
        rounded: "medium",
        full: "large",
      }),
      stroke: Object.freeze({ light: "0.5px", standard: "1px", strong: "2px" }),
      shadow: Object.freeze({
        none: "none",
        soft: "0 1px 2px rgb(0 0 0 / 0.1)",
        defined: "0 3px 8px rgb(0 0 0 / 0.16)",
      }),
      density: Object.freeze({ compact: "0.8", comfortable: "1", spacious: "1.1" }),
    }),
  }),
  baseRootClassName: "sc-course-theme-scaffold-flow-v1",
  tokenOverrides: Object.freeze({
    "--sc-container-flow-gap": "0.5rem",
    "--sc-course-assessment-control-min-height": "2.5rem",
  }),
  rootClassName: "sc-course-theme-beacon-studio-v1",
} satisfies CourseDesignThemeRevision);

export function createExampleHostThemeExtension(): CourseThemeExtension {
  return {
    designs: [EXAMPLE_HOST_EDITORIAL_DESIGN_V1],
    colourSystems: [EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1],
  };
}

export function createSecondHostThemeExtension(): CourseThemeExtension {
  return {
    designs: [EXAMPLE_SECOND_HOST_DESIGN_V1],
    colourSystems: [EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1],
  };
}

export function createExampleHostPersistedCourseTheme(
  overrides: PersistedCourseTheme["overrides"] = {},
): PersistedCourseTheme {
  return {
    schemaVersion: 1,
    design: {
      id: EXAMPLE_HOST_EDITORIAL_DESIGN_V1.id,
      revision: EXAMPLE_HOST_EDITORIAL_DESIGN_V1.revision,
    },
    colourSystem: {
      id: EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1.id,
      revision: EXAMPLE_HOST_EDITORIAL_COLOUR_SYSTEM_V1.revision,
    },
    overrides,
  };
}

export function createSecondHostPersistedCourseTheme(
  overrides: PersistedCourseTheme["overrides"] = {},
): PersistedCourseTheme {
  return {
    schemaVersion: 1,
    design: {
      id: EXAMPLE_SECOND_HOST_DESIGN_V1.id,
      revision: EXAMPLE_SECOND_HOST_DESIGN_V1.revision,
    },
    colourSystem: {
      id: EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1.id,
      revision: EXAMPLE_SECOND_HOST_COLOUR_SYSTEM_V1.revision,
    },
    overrides,
  };
}
