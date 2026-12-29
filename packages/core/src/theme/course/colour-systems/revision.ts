import type { ThemeProps } from "@/ui/components/Theme/Theme";

export type RadixAccentColour = NonNullable<ThemeProps["accentColor"]>;
export type RadixGrayColour = NonNullable<ThemeProps["grayColor"]>;
export type RadixColourScaleName = RadixAccentColour;

export const COURSE_ASSIGNED_SEMANTIC_STATES = Object.freeze([
  "info",
  "warning",
  "success",
  "error",
  "correct",
  "incorrect",
  "completed",
] as const);
export type CourseAssignedSemanticState = (typeof COURSE_ASSIGNED_SEMANTIC_STATES)[number];
export type CourseSemanticScaleAssignments = Record<
  CourseAssignedSemanticState,
  RadixColourScaleName
>;
export type CourseDataSeriesPalette = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
export type CourseDataSeriesPalettes = Readonly<{
  light: CourseDataSeriesPalette;
  dark: CourseDataSeriesPalette;
}>;

export type CourseColourSystemRevision = {
  id: string;
  revision: string;
  label: string;
  description: string;
  radix: {
    accentColor: RadixAccentColour;
    grayColor: RadixGrayColour;
  };
  dataSeries: CourseDataSeriesPalettes;
  semantics: CourseSemanticScaleAssignments;
};
