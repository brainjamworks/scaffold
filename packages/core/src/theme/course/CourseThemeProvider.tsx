import type { PersistedCourseTheme } from "@scaffold/contracts";
import { Theme } from "@/ui/components/Theme/Theme";
import { createContext, useContext, type CSSProperties, type ReactNode } from "react";

import type { ScaffoldColorMode } from "@/theme/state/color-mode";

import {
  builtInCourseColourSystemRegistry,
  type CourseColourSystemRegistry,
} from "./colour-systems/registry";
import {
  builtInCourseDesignThemeRegistry,
  type CourseDesignThemeRegistry,
} from "./designs/registry";
import {
  resolveCourseThemeWithFallback,
  type ResolvedCourseTheme,
  type UnavailableCourseTheme,
} from "./resolve-course-theme";

export type CourseThemeUnavailableFeedback = "status" | "silent";

export type CourseThemeProviderProps = Readonly<{
  theme: PersistedCourseTheme;
  appearance: ScaffoldColorMode;
  designs?: CourseDesignThemeRegistry;
  colourSystems?: CourseColourSystemRegistry;
  unavailableFeedback?: CourseThemeUnavailableFeedback;
  hasBackground?: boolean;
  children: ReactNode;
}>;

export type CourseThemePortalBoundaryProps = Readonly<{
  children: ReactNode;
}>;

const CourseThemeContext = createContext<ResolvedCourseTheme | undefined>(undefined);

export function CourseThemeProvider({
  theme,
  appearance,
  designs = builtInCourseDesignThemeRegistry,
  colourSystems = builtInCourseColourSystemRegistry,
  unavailableFeedback = "status",
  hasBackground = true,
  children,
}: CourseThemeProviderProps) {
  const resolved = resolveCourseThemeWithFallback({
    theme,
    appearance,
    designs,
    colourSystems,
  });

  return (
    <>
      {resolved.status === "fallback" && unavailableFeedback === "status" ? (
        <UnavailableCourseThemeStatus theme={resolved.unavailable} />
      ) : null}
      <CourseThemeContext.Provider value={resolved.theme}>
        <CourseThemeScope
          theme={resolved.theme}
          hasBackground={hasBackground}
          fallbackFrom={resolved.unavailable}
        >
          {children}
        </CourseThemeScope>
      </CourseThemeContext.Provider>
    </>
  );
}

export function CourseThemePortalBoundary({ children }: CourseThemePortalBoundaryProps) {
  const theme = useContext(CourseThemeContext);
  if (!theme) {
    throw new Error("CourseThemePortalBoundary must be used within a ready CourseThemeProvider");
  }

  return (
    <CourseThemeScope theme={theme} asChild hasBackground={false} fallbackFrom={null}>
      {children}
    </CourseThemeScope>
  );
}

export function useCourseTheme(): ResolvedCourseTheme {
  const theme = useContext(CourseThemeContext);
  if (!theme) throw new Error("useCourseTheme must be used within a ready CourseThemeProvider");
  return theme;
}

function CourseThemeScope({
  theme,
  asChild = false,
  hasBackground = true,
  fallbackFrom = null,
  children,
}: Readonly<{
  theme: ResolvedCourseTheme;
  asChild?: boolean;
  hasBackground?: boolean;
  fallbackFrom?: UnavailableCourseTheme | null;
  children: ReactNode;
}>) {
  const style: CSSProperties & ResolvedCourseTheme["rootStyle"] = { ...theme.rootStyle };
  const fallbackAttributes = fallbackFrom
    ? {
        "data-course-theme-fallback": "true",
        "data-course-theme-missing": fallbackFrom.missing,
        "data-course-theme-reference": `${fallbackFrom.reference.id}@${fallbackFrom.reference.revision}`,
      }
    : {};

  return (
    <Theme
      {...theme.radixThemeProps}
      {...fallbackAttributes}
      asChild={asChild}
      className={theme.rootClassNames.join(" ")}
      hasBackground={hasBackground}
      style={style}
    >
      {children}
    </Theme>
  );
}

function UnavailableCourseThemeStatus({ theme }: Readonly<{ theme: UnavailableCourseTheme }>) {
  const reference = `${theme.reference.id}@${theme.reference.revision}`;

  return (
    <div
      role="status"
      aria-live="polite"
      data-course-theme-status="unavailable"
      data-course-theme-missing={theme.missing}
      data-course-theme-reference={reference}
    >
      Course theme unavailable: {theme.missing} {reference}. Rendering safe default while preserving
      saved reference.
    </div>
  );
}
