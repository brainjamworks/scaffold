import {
  CourseThemeNonColourAuthorOverridesSchema,
  type CourseThemeRef,
  type PersistedCourseTheme,
} from "@scaffold/contracts";

import { builtInThemeFonts } from "@/theme/model/built-in-fonts";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";

import {
  createCourseColourSystemRegistry,
  type CourseColourSystemRegistry,
  type CourseColourSystemRevision,
} from "./colour-systems/registry";
import { SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1 } from "./colour-systems/scaffold-indigo/v1";
import { createDefaultPersistedCourseTheme } from "./default-course-theme";
import {
  COURSE_APPROVED_DESIGN_TOKEN_PROPERTIES,
  createCourseDesignThemeRegistry,
  type CourseApprovedDesignTokenProperty,
  type CourseDesignRadixConfig,
  type CourseDesignThemeRegistry,
} from "./designs/registry";
import { SCAFFOLD_FLOW_DESIGN_V1 } from "./designs/scaffold-flow/v1/definition";
import {
  createCourseSemanticStateProperties,
  type CourseSemanticStateCssProperty,
} from "./semantic-states";

export type CourseApprovedAuthorOverrideProperty =
  | "--sc-course-author-body-weight"
  | "--sc-course-author-heading-weight"
  | "--sc-course-author-text-scale"
  | "--sc-course-author-body-line-height"
  | "--sc-course-author-heading-line-height"
  | "--sc-course-author-heading-letter-spacing"
  | "--sc-course-author-heading-text-transform"
  | "--sc-course-author-stroke-width"
  | "--sc-course-author-shadow"
  | "--sc-course-author-density";
export type CourseThemeFontCssProperty =
  | "--default-font-family"
  | "--heading-font-family"
  | "--code-font-family";
export type CourseDataSeriesCssProperty =
  `--sc-course-data-series-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;
export type CourseThemeBaseCssProperty =
  | CourseThemeFontCssProperty
  | CourseDataSeriesCssProperty
  | CourseSemanticStateCssProperty
  | CourseApprovedAuthorOverrideProperty;
export type CourseThemeCssProperty = CourseThemeBaseCssProperty | CourseApprovedDesignTokenProperty;
export type CourseThemeRootStyle = Readonly<
  Record<CourseThemeBaseCssProperty, string> &
    Partial<Record<CourseApprovedDesignTokenProperty, string>>
>;

export type ResolvedCourseRadixThemeProps = Readonly<
  { appearance: ScaffoldColorMode } & CourseDesignRadixConfig & CourseColourSystemRevision["radix"]
>;

export type ResolvedCourseTheme = Readonly<{
  status: "ready";
  design: Readonly<CourseThemeRef>;
  colourSystem: Readonly<CourseThemeRef>;
  appearance: ScaffoldColorMode;
  radixThemeProps: ResolvedCourseRadixThemeProps;
  rootClassNames: readonly ["sc-course", ...`sc-course-theme-${string}`[]];
  rootStyle: CourseThemeRootStyle;
}>;

export type UnavailableCourseTheme = Readonly<{
  status: "unavailable";
  missing: "design" | "colourSystem";
  reference: Readonly<CourseThemeRef>;
}>;

export type ResolveCourseThemeResult = ResolvedCourseTheme | UnavailableCourseTheme;

export type ResolvedCourseThemeWithFallback =
  | Readonly<{
      status: "ready";
      theme: ResolvedCourseTheme;
      unavailable: null;
    }>
  | Readonly<{
      status: "fallback";
      theme: ResolvedCourseTheme;
      unavailable: UnavailableCourseTheme;
    }>;

export type ResolveCourseThemeInput = Readonly<{
  theme: PersistedCourseTheme;
  appearance: ScaffoldColorMode;
  designs: CourseDesignThemeRegistry;
  colourSystems: CourseColourSystemRegistry;
}>;

export function resolveCourseTheme(input: ResolveCourseThemeInput): ResolveCourseThemeResult {
  const design = input.designs.get(input.theme.design);
  if (!design) return unavailable("design", input.theme.design);

  const colourSystem = input.colourSystems.get(input.theme.colourSystem);
  if (!colourSystem) return unavailable("colourSystem", input.theme.colourSystem);

  const overrides = CourseThemeNonColourAuthorOverridesSchema.parse(input.theme.overrides);
  const typographyDefaults = design.authorDefaults.typography;
  const typographyOverrides = overrides.typography;
  const typography = {
    defaultFontId: typographyOverrides?.defaultFontId ?? typographyDefaults.defaultFontId,
    headingFontId: typographyOverrides?.headingFontId ?? typographyDefaults.headingFontId,
    codeFontId: typographyOverrides?.codeFontId ?? typographyDefaults.codeFontId,
    bodyWeight: typographyOverrides?.bodyWeight ?? typographyDefaults.bodyWeight,
    headingWeight: typographyOverrides?.headingWeight ?? typographyDefaults.headingWeight,
    courseTextSize: typographyOverrides?.courseTextSize ?? typographyDefaults.courseTextSize,
    bodyLineSpacing: typographyOverrides?.bodyLineSpacing ?? typographyDefaults.bodyLineSpacing,
    headingLineSpacing:
      typographyOverrides?.headingLineSpacing ?? typographyDefaults.headingLineSpacing,
    headingLetterSpacing:
      typographyOverrides?.headingLetterSpacing ?? typographyDefaults.headingLetterSpacing,
    uppercaseHeadings:
      typographyOverrides?.uppercaseHeadings ?? typographyDefaults.uppercaseHeadings,
  };
  const designDefaults = design.authorDefaults.design;
  const designOverrides = overrides.design;
  const authorDesign = {
    roundness: designOverrides?.roundness ?? designDefaults.roundness,
    stroke: designOverrides?.stroke ?? designDefaults.stroke,
    shadow: designOverrides?.shadow ?? designDefaults.shadow,
    density: designOverrides?.density ?? designDefaults.density,
  };
  const defaultFont = resolveFont(typography.defaultFontId, "body");
  const headingFont = resolveFont(typography.headingFontId, "heading");
  const codeFont = resolveFont(typography.codeFontId, "code");
  assertFontSupportsWeight(defaultFont, typography.bodyWeight, "body");
  assertFontSupportsWeight(headingFont, typography.headingWeight, "heading");

  const designReference = freezeReference(input.theme.design);
  const colourSystemReference = freezeReference(input.theme.colourSystem);
  const radixThemeProps = Object.freeze({
    appearance: input.appearance,
    ...design.radix,
    ...colourSystem.radix,
    radius: design.authorMappings.design.roundness[authorDesign.roundness],
  });
  const rootClassNames = Object.freeze(
    design.baseRootClassName && design.baseRootClassName !== design.rootClassName
      ? ["sc-course", design.baseRootClassName, design.rootClassName]
      : ["sc-course", design.rootClassName],
  ) as ResolvedCourseTheme["rootClassNames"];
  const tokenOverrides: Partial<Record<CourseApprovedDesignTokenProperty, string>> = {};
  if (design.tokenOverrides) {
    for (const [key, value] of Object.entries(design.tokenOverrides)) {
      const property = COURSE_APPROVED_DESIGN_TOKEN_PROPERTIES.find(
        (candidate) => candidate === key,
      );
      if (property !== undefined && value !== undefined) {
        tokenOverrides[property] = value.trim();
      }
    }
  }
  const rootStyle = Object.freeze({
    "--default-font-family": fontFamily(defaultFont),
    "--heading-font-family": fontFamily(headingFont),
    "--code-font-family": fontFamily(codeFont),
    "--sc-course-author-body-weight": String(typography.bodyWeight),
    "--sc-course-author-heading-weight": String(typography.headingWeight),
    "--sc-course-author-text-scale":
      design.authorMappings.typography.courseTextSize[typography.courseTextSize],
    "--sc-course-author-body-line-height":
      design.authorMappings.typography.bodyLineSpacing[typography.bodyLineSpacing],
    "--sc-course-author-heading-line-height":
      design.authorMappings.typography.headingLineSpacing[typography.headingLineSpacing],
    "--sc-course-author-heading-letter-spacing":
      design.authorMappings.typography.headingLetterSpacing[typography.headingLetterSpacing],
    "--sc-course-author-heading-text-transform": typography.uppercaseHeadings
      ? "uppercase"
      : "none",
    "--sc-course-author-stroke-width": design.authorMappings.design.stroke[authorDesign.stroke],
    "--sc-course-author-shadow": design.authorMappings.design.shadow[authorDesign.shadow],
    "--sc-course-author-density": design.authorMappings.design.density[authorDesign.density],
    ...createCourseDataSeriesProperties(colourSystem, input.appearance),
    ...createCourseSemanticStateProperties(colourSystem),
    ...tokenOverrides,
  }) satisfies CourseThemeRootStyle;

  return Object.freeze({
    status: "ready",
    design: designReference,
    colourSystem: colourSystemReference,
    appearance: input.appearance,
    radixThemeProps,
    rootClassNames,
    rootStyle,
  });
}

/**
 * Resolves a Course theme for rendering, falling back to a safe built-in default when a saved
 * host design or colour system is unavailable without mutating the saved persisted reference.
 */
export function resolveCourseThemeWithFallback(
  input: ResolveCourseThemeInput,
): ResolvedCourseThemeWithFallback {
  const direct = resolveCourseTheme(input);
  if (direct.status === "ready") {
    return Object.freeze({
      status: "ready",
      theme: direct,
      unavailable: null,
    });
  }

  const defaultTheme = createDefaultPersistedCourseTheme();
  const fallbackDesign =
    input.designs.get(input.theme.design) ??
    input.designs.get(defaultTheme.design) ??
    SCAFFOLD_FLOW_DESIGN_V1;
  const fallbackColourSystem =
    input.colourSystems.get(input.theme.colourSystem) ??
    input.colourSystems.get(fallbackDesign.defaultColourSystem) ??
    input.colourSystems.get(defaultTheme.colourSystem) ??
    SCAFFOLD_INDIGO_COLOUR_SYSTEM_V1;

  const fallbackDesigns = input.designs.get({
    id: fallbackDesign.id,
    revision: fallbackDesign.revision,
  })
    ? input.designs
    : createCourseDesignThemeRegistry([fallbackDesign]);
  const fallbackColourSystems = input.colourSystems.get({
    id: fallbackColourSystem.id,
    revision: fallbackColourSystem.revision,
  })
    ? input.colourSystems
    : createCourseColourSystemRegistry([fallbackColourSystem]);

  const fallbackCandidate: PersistedCourseTheme = {
    schemaVersion: 1,
    design: { id: fallbackDesign.id, revision: fallbackDesign.revision },
    colourSystem: { id: fallbackColourSystem.id, revision: fallbackColourSystem.revision },
    overrides: input.theme.overrides,
  };

  let fallbackResult: ResolveCourseThemeResult;
  try {
    fallbackResult = resolveCourseTheme({
      theme: fallbackCandidate,
      appearance: input.appearance,
      designs: fallbackDesigns,
      colourSystems: fallbackColourSystems,
    });
  } catch {
    fallbackResult = resolveCourseTheme({
      theme: { ...fallbackCandidate, overrides: {} },
      appearance: input.appearance,
      designs: fallbackDesigns,
      colourSystems: fallbackColourSystems,
    });
  }

  if (fallbackResult.status !== "ready") {
    throw new Error("Safe Course theme fallback failed to resolve");
  }

  return Object.freeze({
    status: "fallback",
    theme: fallbackResult,
    unavailable: direct,
  });
}

function createCourseDataSeriesProperties(
  colourSystem: CourseColourSystemRevision,
  appearance: ScaffoldColorMode,
): Readonly<Record<CourseDataSeriesCssProperty, string>> {
  const palette = colourSystem.dataSeries[appearance];
  return Object.freeze({
    "--sc-course-data-series-1": palette[0],
    "--sc-course-data-series-2": palette[1],
    "--sc-course-data-series-3": palette[2],
    "--sc-course-data-series-4": palette[3],
    "--sc-course-data-series-5": palette[4],
    "--sc-course-data-series-6": palette[5],
    "--sc-course-data-series-7": palette[6],
    "--sc-course-data-series-8": palette[7],
  });
}

function unavailable(
  missing: UnavailableCourseTheme["missing"],
  reference: CourseThemeRef,
): UnavailableCourseTheme {
  return Object.freeze({
    status: "unavailable",
    missing,
    reference: freezeReference(reference),
  });
}

function freezeReference(reference: CourseThemeRef): Readonly<CourseThemeRef> {
  return Object.freeze({ id: reference.id, revision: reference.revision });
}

type BuiltInThemeFont = (typeof builtInThemeFonts)[number];
type CourseThemeFontRole = "body" | "heading" | "code";

function resolveFont(fontId: string, role: CourseThemeFontRole): BuiltInThemeFont {
  const font = builtInThemeFonts.find((candidate) => candidate.id === fontId);
  if (!font) throw new Error(`Unknown built-in Course theme font: ${fontId}`);

  const roleMatches =
    role === "code"
      ? font.category === "mono"
      : font.category === "sans" || font.category === "serif";
  if (!roleMatches) {
    throw new Error(`Course theme ${role} font has an incompatible font role: ${fontId}`);
  }
  return font;
}

function assertFontSupportsWeight(
  font: BuiltInThemeFont,
  weight: number,
  role: "body" | "heading",
): void {
  if (!font.weights.some((supportedWeight) => supportedWeight === weight)) {
    throw new Error(`Course theme ${role} font ${font.id} does not support weight ${weight}`);
  }
}

function fontFamily(font: BuiltInThemeFont): string {
  return `"${font.family}", ${font.fallback}`;
}
