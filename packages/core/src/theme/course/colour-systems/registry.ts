import type { CourseThemeRef } from "@scaffold/contracts";

import { SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1 } from "./scaffold-indigo/v1";
import { POCKET_ATLAS_COLOUR_SYSTEM_V1 } from "./pocket-atlas/v1";

import {
  COURSE_ASSIGNED_SEMANTIC_STATES,
  type RadixAccentColour,
  type RadixGrayColour,
  type CourseColourSystemRevision,
} from "./revision";

export { COURSE_ASSIGNED_SEMANTIC_STATES } from "./revision";
export type {
  RadixAccentColour,
  RadixGrayColour,
  RadixColourScaleName,
  CourseAssignedSemanticState,
  CourseSemanticScaleAssignments,
  CourseDataSeriesPalette,
  CourseDataSeriesPalettes,
  CourseColourSystemRevision,
} from "./revision";

export type CourseColourSystemRegistry = Readonly<{
  definitions: readonly CourseColourSystemRevision[];
  get(reference: CourseThemeRef): CourseColourSystemRevision | undefined;
}>;

const SUPPORTED_ACCENT_COLOURS = new Set<RadixAccentColour>([
  "gray",
  "gold",
  "bronze",
  "brown",
  "yellow",
  "amber",
  "orange",
  "tomato",
  "red",
  "ruby",
  "crimson",
  "pink",
  "plum",
  "purple",
  "violet",
  "iris",
  "indigo",
  "blue",
  "cyan",
  "teal",
  "jade",
  "green",
  "grass",
  "lime",
  "mint",
  "sky",
]);
const SUPPORTED_GRAY_COLOURS = new Set<RadixGrayColour>([
  "auto",
  "gray",
  "mauve",
  "slate",
  "sage",
  "olive",
  "sand",
]);

const DISALLOWED_RAW_CSS_PATTERN =
  /(?:[;{}<>]|\/\*|\*\/|[\r\n]|\burl\s*\(|@import\b|\bexpression\s*\()/i;

export function createCourseColourSystemRegistry(
  definitions: readonly CourseColourSystemRevision[],
): CourseColourSystemRegistry {
  const definitionsById = new Map<string, Map<string, CourseColourSystemRevision>>();
  const frozenDefinitions: CourseColourSystemRevision[] = [];

  for (const definition of definitions) {
    validateDefinition(definition);

    let revisions = definitionsById.get(definition.id);
    if (!revisions) {
      revisions = new Map();
      definitionsById.set(definition.id, revisions);
    }
    if (revisions.has(definition.revision)) {
      throw new Error(
        `Duplicate Course colour-system revision: ${definition.id}@${definition.revision}`,
      );
    }

    const frozen = deepFreeze(definition);
    revisions.set(definition.revision, frozen);
    frozenDefinitions.push(frozen);
  }

  const immutableDefinitions = Object.freeze(frozenDefinitions);
  return Object.freeze({
    definitions: immutableDefinitions,
    get(reference: CourseThemeRef) {
      return definitionsById.get(reference.id)?.get(reference.revision);
    },
  });
}

export const builtInCourseColourSystemRegistry = createCourseColourSystemRegistry([
  SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1,
  POCKET_ATLAS_COLOUR_SYSTEM_V1,
]);

function validateDefinition(definition: CourseColourSystemRevision): void {
  if (!isNonEmpty(definition.id) || !isNonEmpty(definition.revision)) {
    throw new Error("Course colour-system id and revision must be non-empty");
  }
  if (!isNonEmpty(definition.label) || !isNonEmpty(definition.description)) {
    throw new Error("Course colour-system label and description must be non-empty");
  }
  if (!SUPPORTED_ACCENT_COLOURS.has(definition.radix.accentColor)) {
    throw new Error(`Unsupported Radix accent colour: ${definition.radix.accentColor}`);
  }
  if (!SUPPORTED_GRAY_COLOURS.has(definition.radix.grayColor)) {
    throw new Error(`Unsupported Radix gray colour: ${definition.radix.grayColor}`);
  }
  const dataSeriesKeys = Object.keys(definition.dataSeries);
  if (
    dataSeriesKeys.length !== 2 ||
    !dataSeriesKeys.includes("light") ||
    !dataSeriesKeys.includes("dark")
  ) {
    throw new Error("Course colour-system data-series palettes must define light and dark");
  }
  for (const appearance of ["light", "dark"] as const) {
    const palette = definition.dataSeries[appearance];
    if (palette.length !== 8 || palette.some((colour) => !isSafeCssTokenValue(colour))) {
      throw new Error(
        `Course colour-system ${appearance} data-series palette must contain eight safe CSS colour values`,
      );
    }
  }

  const semanticKeys = Object.keys(definition.semantics);
  if (
    semanticKeys.length !== COURSE_ASSIGNED_SEMANTIC_STATES.length ||
    COURSE_ASSIGNED_SEMANTIC_STATES.some((state) => !(state in definition.semantics))
  ) {
    throw new Error("Course colour-system semantic assignments must be complete and exact");
  }
  for (const state of COURSE_ASSIGNED_SEMANTIC_STATES) {
    const scale = definition.semantics[state];
    if (!SUPPORTED_ACCENT_COLOURS.has(scale)) {
      throw new Error(`Unsupported semantic scale for ${state}: ${scale}`);
    }
  }
}

function isNonEmpty(value: string): boolean {
  return value.trim().length > 0;
}

function isSafeCssTokenValue(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !DISALLOWED_RAW_CSS_PATTERN.test(trimmed);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    if (!Object.isFrozen(value)) Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}
