// @vitest-environment happy-dom

import type { PersistedCourseTheme } from "@scaffold/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createDefaultPersistedCourseTheme } from "./default-course-theme";
import {
  createExampleHostPersistedCourseTheme,
  createExampleHostThemeExtension,
  createSecondHostPersistedCourseTheme,
  createSecondHostThemeExtension,
} from "./fixtures/host-course-theme-fixture";
import { createCourseThemeRegistries } from "./registries";
import {
  CourseThemePortalBoundary,
  CourseThemeProvider,
  useCourseTheme,
} from "./CourseThemeProvider";

afterEach(cleanup);

describe("CourseThemeProvider", () => {
  it("applies the resolved Radix and Scaffold Course configuration", () => {
    render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="dark">
        <ResolvedThemeProbe />
      </CourseThemeProvider>,
    );

    const root = screen.getByTestId("course-content").parentElement;
    expect(root).toHaveClass(
      "radix-themes",
      "dark",
      "sc-course",
      "sc-course-theme-scaffold-flow-v1",
    );
    expect(root).toHaveAttribute("data-accent-color", "indigo");
    expect(root).toHaveAttribute("data-gray-color", "slate");
    expect(root).toHaveAttribute("data-radius", "large");
    expect(root).toHaveAttribute("data-scaling", "100%");
    expect(root).toHaveAttribute("data-panel-background", "solid");
    expect(root).toHaveAttribute("data-has-background", "true");
    expect(root?.style.getPropertyValue("--default-font-family")).toContain("Satoshi");
    expect(root?.style.getPropertyValue("--heading-font-family")).toContain("Satoshi");
    expect(root?.style.getPropertyValue("--code-font-family")).toContain("JetBrains Mono");
    expect(root?.style.getPropertyValue("--sc-course-state-correct-background")).toBe(
      "var(--green-3)",
    );
    expect(root?.style.getPropertyValue("--sc-course-state-locked-indicator")).toBe(
      "var(--gray-9)",
    );
    for (let series = 1; series <= 8; series += 1) {
      expect(root?.style.getPropertyValue(`--sc-course-data-series-${series}`)).not.toBe("");
    }
    expect(root?.style.length).toBe(61);

    const context = screen.getByTestId("resolved-theme");
    expect(context).toHaveTextContent("scaffold-flow@1/scaffold-indigo@1/dark");
    expect(context).toHaveAttribute("data-frozen", "true");
  });

  it.each([
    ["design", themeWithReference("design", "missing-design")],
    ["colourSystem", themeWithReference("colourSystem", "missing-colour-system")],
  ] as const)(
    "renders explicit author feedback with a safe default scope for a missing %s revision",
    (missing, theme) => {
      const savedBefore = structuredClone(theme);
      render(
        <CourseThemeProvider theme={theme} appearance="light">
          <ResolvedThemeProbe />
        </CourseThemeProvider>,
      );

      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("data-course-theme-status", "unavailable");
      expect(status).toHaveAttribute("data-course-theme-missing", missing);
      expect(status).toHaveAttribute("data-course-theme-reference", `${theme[missing].id}@1`);
      expect(status).toHaveTextContent("Course theme unavailable");

      const content = screen.getByTestId("course-content");
      const root = content.parentElement;
      expect(root).toHaveClass(
        "radix-themes",
        "light",
        "sc-course",
        "sc-course-theme-scaffold-flow-v1",
      );
      expect(root).toHaveAttribute("data-course-theme-fallback", "true");
      expect(root).toHaveAttribute("data-course-theme-missing", missing);
      expect(root).toHaveAttribute("data-course-theme-reference", `${theme[missing].id}@1`);
      expect(screen.getByTestId("resolved-theme")).toHaveTextContent(
        "scaffold-flow@1/scaffold-indigo@1/light",
      );
      expect(theme).toEqual(savedBefore);
    },
  );

  it("falls back silently to the safe default when unavailableFeedback is silent", () => {
    render(
      <CourseThemeProvider
        theme={createExampleHostPersistedCourseTheme()}
        appearance="dark"
        unavailableFeedback="silent"
      >
        <ResolvedThemeProbe />
      </CourseThemeProvider>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const root = screen.getByTestId("course-content").parentElement;
    expect(root).toHaveClass(
      "radix-themes",
      "dark",
      "sc-course",
      "sc-course-theme-scaffold-flow-v1",
    );
    expect(root).toHaveAttribute("data-course-theme-fallback", "true");
    expect(root).toHaveAttribute("data-course-theme-missing", "design");
    expect(root).toHaveAttribute("data-course-theme-reference", "acme-editorial@1");
  });

  it("isolates two simultaneous hosts with different custom themes and restores host appearance on reinstall", () => {
    const hostA = createCourseThemeRegistries(createExampleHostThemeExtension());
    const hostB = createCourseThemeRegistries(createSecondHostThemeExtension());
    const themeA = createExampleHostPersistedCourseTheme();
    const themeB = createSecondHostPersistedCourseTheme();

    const view = render(
      <>
        <CourseThemeProvider
          theme={themeA}
          appearance="light"
          designs={hostA.designs}
          colourSystems={hostA.colourSystems}
        >
          <div data-testid="host-a-content" />
        </CourseThemeProvider>
        <CourseThemeProvider
          theme={themeB}
          appearance="dark"
          designs={hostB.designs}
          colourSystems={hostB.colourSystems}
        >
          <div data-testid="host-b-content" />
        </CourseThemeProvider>
      </>,
    );

    const rootA = screen.getByTestId("host-a-content").parentElement;
    const rootB = screen.getByTestId("host-b-content").parentElement;
    expect(rootA).toHaveClass(
      "sc-course",
      "sc-course-theme-scaffold-flow-v1",
      "sc-course-theme-acme-editorial-v1",
    );
    expect(rootA).toHaveAttribute("data-accent-color", "mint");
    expect(rootA?.style.getPropertyValue("--sc-container-flow-gap")).toBe("1.25rem");
    expect(rootB).toHaveClass(
      "sc-course",
      "sc-course-theme-scaffold-flow-v1",
      "sc-course-theme-beacon-studio-v1",
    );
    expect(rootB).toHaveAttribute("data-accent-color", "orange");
    expect(rootB?.style.getPropertyValue("--sc-container-flow-gap")).toBe("0.5rem");

    // Uninstall Host A's custom theme (Core-only registries): preserves saved themeA, shows feedback + safe default.
    view.rerender(
      <CourseThemeProvider theme={themeA} appearance="light">
        <div data-testid="host-a-content" />
      </CourseThemeProvider>,
    );
    expect(screen.getByRole("status")).toHaveAttribute(
      "data-course-theme-reference",
      "acme-editorial@1",
    );
    const fallbackRoot = screen.getByTestId("host-a-content").parentElement;
    expect(fallbackRoot).toHaveAttribute("data-course-theme-fallback", "true");
    expect(fallbackRoot).not.toHaveClass("sc-course-theme-acme-editorial-v1");
    expect(themeA.design).toEqual({ id: "acme-editorial", revision: "1" });

    // Reinstall Host A's theme: immediately restores full appearance without status banner.
    view.rerender(
      <CourseThemeProvider
        theme={themeA}
        appearance="light"
        designs={hostA.designs}
        colourSystems={hostA.colourSystems}
      >
        <div data-testid="host-a-content" />
      </CourseThemeProvider>,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const restoredRoot = screen.getByTestId("host-a-content").parentElement;
    expect(restoredRoot).not.toHaveAttribute("data-course-theme-fallback");
    expect(restoredRoot).toHaveClass("sc-course-theme-acme-editorial-v1");
    expect(restoredRoot?.style.getPropertyValue("--sc-container-flow-gap")).toBe("1.25rem");
  });

  it("applies the resolved scope directly to a custom portal host", () => {
    const portalContainer = document.createElement("div");
    document.body.append(portalContainer);

    render(
      <CourseThemeProvider theme={themeWithAuthorOverrides()} appearance="light">
        <div data-testid="course-content" />
        {createPortal(
          <CourseThemePortalBoundary>
            <div data-testid="portal-host">
              <span data-testid="portal-content" />
            </div>
          </CourseThemePortalBoundary>,
          portalContainer,
        )}
      </CourseThemeProvider>,
    );

    const courseRoot = screen.getByTestId("course-content").parentElement;
    const portalHost = screen.getByTestId("portal-host");
    expect(portalHost.parentElement).toBe(portalContainer);
    expect(screen.getByTestId("portal-content").parentElement).toBe(portalHost);
    expect(portalHost).toHaveClass(
      "radix-themes",
      "light",
      "sc-course",
      "sc-course-theme-scaffold-flow-v1",
    );
    expect(portalHost).toHaveAttribute("data-accent-color", "indigo");
    expect(courseRoot).toHaveAttribute("data-radius", "full");
    expect(portalHost).toHaveAttribute("data-radius", "full");
    expect(portalHost).toHaveAttribute("data-has-background", "false");
    for (const property of [
      "--default-font-family",
      "--heading-font-family",
      "--sc-course-author-heading-weight",
      "--sc-course-author-heading-text-transform",
      "--sc-course-author-density",
    ]) {
      expect(portalHost.style.getPropertyValue(property)).toBe(
        courseRoot?.style.getPropertyValue(property),
      );
    }
    expect(portalHost.style.getPropertyValue("--default-font-family")).toContain("Poppins");
    expect(portalHost.style.getPropertyValue("--heading-font-family")).toContain("Source Serif 4");
    expect(portalHost.style.getPropertyValue("--sc-course-author-heading-weight")).toBe("800");
    expect(portalHost.style.getPropertyValue("--sc-course-author-heading-text-transform")).toBe(
      "uppercase",
    );
    expect(portalHost.style.getPropertyValue("--sc-course-author-density")).toBe("1.125");
    expect(portalHost.style.getPropertyValue("--sc-course-state-warning-border")).toBe(
      "var(--amber-8)",
    );
  });

  it("fails clearly when a custom portal boundary has no Course provider", () => {
    expect(() => render(<CourseThemePortalBoundary>Portal</CourseThemePortalBoundary>)).toThrow(
      "CourseThemePortalBoundary must be used within a ready CourseThemeProvider",
    );
  });
});

function ResolvedThemeProbe() {
  const theme = useCourseTheme();

  return (
    <div data-testid="course-content">
      <span data-testid="resolved-theme" data-frozen={Object.isFrozen(theme)}>
        {theme.design.id}@{theme.design.revision}/{theme.colourSystem.id}@
        {theme.colourSystem.revision}/{theme.appearance}
      </span>
    </div>
  );
}

function themeWithReference(key: "design" | "colourSystem", id: string): PersistedCourseTheme {
  const theme = createDefaultPersistedCourseTheme();
  return {
    ...theme,
    [key]: { id, revision: "1" },
  };
}

function themeWithAuthorOverrides(): PersistedCourseTheme {
  const theme = createDefaultPersistedCourseTheme();
  return {
    ...theme,
    overrides: {
      typography: {
        defaultFontId: "scaffold-poppins",
        headingFontId: "scaffold-source-serif-4",
        headingWeight: 800,
        uppercaseHeadings: true,
      },
      design: { roundness: "full", density: "spacious" },
    },
  };
}
