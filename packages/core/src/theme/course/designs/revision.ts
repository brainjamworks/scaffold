import type {
  CourseDensity,
  CourseHeadingLetterSpacing,
  CourseLineSpacing,
  CourseRoundness,
  CourseShadow,
  CourseStroke,
  CourseTextSize,
  CourseThemeRef,
} from "@scaffold/contracts";
import type { ThemeProps } from "@/ui/components/Theme/Theme";

import type { BuiltInThemeFontId } from "@/theme/model/built-in-fonts";

export type CourseDesignRadixConfig = Required<
  Pick<ThemeProps, "panelBackground" | "radius" | "scaling">
>;

export type CourseThemeNonColourAuthorValues = {
  typography: {
    defaultFontId: BuiltInThemeFontId;
    headingFontId: BuiltInThemeFontId;
    codeFontId: BuiltInThemeFontId;
    bodyWeight: 400 | 500 | 600;
    headingWeight: 400 | 500 | 600 | 700 | 800;
    courseTextSize: CourseTextSize;
    bodyLineSpacing: CourseLineSpacing;
    headingLineSpacing: CourseLineSpacing;
    headingLetterSpacing: CourseHeadingLetterSpacing;
    uppercaseHeadings: boolean;
  };
  design: {
    roundness: CourseRoundness;
    stroke: CourseStroke;
    shadow: CourseShadow;
    density: CourseDensity;
  };
};

export type CourseThemeAuthorValueMappings = {
  typography: {
    courseTextSize: Record<CourseTextSize, string>;
    bodyLineSpacing: Record<CourseLineSpacing, string>;
    headingLineSpacing: Record<CourseLineSpacing, string>;
    headingLetterSpacing: Record<CourseHeadingLetterSpacing, string>;
  };
  design: {
    roundness: Record<CourseRoundness, "none" | "small" | "medium" | "large" | "full">;
    stroke: Record<CourseStroke, string>;
    shadow: Record<CourseShadow, string>;
    density: Record<CourseDensity, string>;
  };
};

export const COURSE_BUILT_IN_DESIGN_ROOT_CLASS_NAMES = Object.freeze([
  "sc-course-theme-scaffold-flow-v1",
  "sc-course-theme-pocket-atlas-v1",
] as const);
export type CourseBuiltInDesignRootClassName =
  (typeof COURSE_BUILT_IN_DESIGN_ROOT_CLASS_NAMES)[number];

export const COURSE_APPROVED_DESIGN_TOKEN_PROPERTIES = Object.freeze([
  "--sc-container-flow-gap",
  "--sc-course-assessment-control-min-height",
  "--sc-course-categorise-stack-gap",
  "--sc-course-categorise-bin-grid-gap",
  "--sc-course-categorise-item-grid-gap",
  "--sc-course-categorise-bin-padding",
  "--sc-course-drag-drop-tray-padding",
] as const);
export type CourseApprovedDesignTokenProperty =
  (typeof COURSE_APPROVED_DESIGN_TOKEN_PROPERTIES)[number];
export type CourseDesignTokenOverrides = Readonly<
  Partial<Record<CourseApprovedDesignTokenProperty, string>>
>;

export type CourseDesignThemeRevision = {
  id: string;
  revision: string;
  label: string;
  description: string;
  defaultColourSystem: CourseThemeRef;
  radix: CourseDesignRadixConfig;
  typography: {
    defaultFontId: BuiltInThemeFontId;
    headingFontId: BuiltInThemeFontId;
    codeFontId: BuiltInThemeFontId;
  };
  authorDefaults: CourseThemeNonColourAuthorValues;
  authorMappings: CourseThemeAuthorValueMappings;
  /** Optional built-in style base class shared beneath a host design's own rootClassName. */
  baseRootClassName?: CourseBuiltInDesignRootClassName;
  /** Optional allowlisted Course design CSS custom property overrides (no raw CSS). */
  tokenOverrides?: CourseDesignTokenOverrides;
  rootClassName: `sc-course-theme-${string}`;
};
