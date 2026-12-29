import { CaretDownIcon } from "@phosphor-icons/react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser/context";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import {
  createExampleHostPersistedCourseTheme,
  createExampleHostThemeExtension,
} from "@/theme/course/fixtures/host-course-theme-fixture";
import { createCourseThemeRegistries } from "@/theme/course/registries";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import { Button } from "@/ui/components/Button/Button";
import { Pill } from "@/ui/components/app/Pill/Pill";
import { AssessmentSupportButton } from "@/ui/components/course/AssessmentSupportButton/AssessmentSupportButton";
import { CourseButton } from "@/ui/components/course/CourseActions/CourseActions";

import "./appearance.fixture.css";

const editorial = createCourseThemeRegistries(createExampleHostThemeExtension());
const appPalette = {
  light: { background: "#ffffff", foreground: "#18181b", border: "#e4e4e7", pill: "#f4f4f5" },
  dark: { background: "#18181b", foreground: "#fafafa", border: "#3f3f46", pill: "#27272a" },
} as const;

function AppearanceFixture({ appearance }: { appearance: ScaffoldColorMode }) {
  const panel = {
    padding: 16,
    display: "grid",
    gap: 12,
    justifyItems: "start",
    alignContent: "start",
  } as const;

  return (
    <div
      className="sc-appearance-fixture"
      data-testid="appearance-fixture"
      data-appearance={appearance}
      style={{
        width: 736,
        padding: 16,
        display: "grid",
        gridTemplateColumns: "repeat(3, 1fr)",
        gridTemplateRows: "176px",
        gap: 16,
        background: appearance === "light" ? "#e4e4e7" : "#27272a",
      }}
    >
      <AppThemeProvider appearance={appearance}>
        <section style={{ ...panel, background: "var(--color-background)" }}>
          <h2>Workspace</h2>
          <Button variant="secondary">Edit draft</Button>
          <Pill>Draft</Pill>
        </section>
      </AppThemeProvider>
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance={appearance}>
        <section style={panel}>
          <h2>Course</h2>
          <CourseButton>Continue</CourseButton>
          <AssessmentSupportButton
            intent="hint"
            expanded={false}
            endIcon={<CaretDownIcon size={16} />}
          >
            Hint
          </AssessmentSupportButton>
        </section>
      </CourseThemeProvider>
      <CourseThemeProvider
        theme={createExampleHostPersistedCourseTheme()}
        appearance={appearance}
        designs={editorial.designs}
        colourSystems={editorial.colourSystems}
      >
        <section style={panel}>
          <h2>Editorial course</h2>
          <CourseButton>Read more</CourseButton>
        </section>
      </CourseThemeProvider>
    </div>
  );
}

// Normalize CSS color serialization with the same engine that renders the fixture.
function cssColor(literal: string): string {
  const sample = document.createElement("span");
  sample.style.color = literal;
  document.body.append(sample);
  const color = getComputedStyle(sample).color;
  sample.remove();
  return color;
}

async function expectLocalFont(element: Element, descriptor: string, family: string) {
  const faces = await document.fonts.load(descriptor, element.textContent ?? "");
  expect(faces.some((face) => face.status === "loaded")).toBe(true);
  expect(getComputedStyle(element).fontFamily.split(",")[0]?.replaceAll('"', "")).toBe(family);
}

describe("App and Course appearance", () => {
  it("keeps native hiding and reduced motion effective over unlayered component styles", async () => {
    await render(
      <div className="sc-motion-probe" data-testid="motion-probe">
        <button hidden type="button">
          Hidden action
        </button>
        <button type="button">Visible action</button>
      </div>,
    );
    const probe = page.getByTestId("motion-probe").element();
    const hidden = probe.querySelector("button");
    if (!hidden) throw new Error("Expected a hidden action");
    expect(getComputedStyle(hidden).display).toBe("none");
    expect(hidden.getClientRects()).toHaveLength(0);
    hidden.focus();
    expect(document.activeElement).not.toBe(hidden);
    hidden.setAttribute("hidden", "until-found");
    expect(getComputedStyle(hidden).display).toBe("grid");
    hidden.hidden = false;
    hidden.focus();
    expect(document.activeElement).toBe(hidden);

    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    expect(document.scrollingElement).toBe(document.documentElement);
    document.documentElement.classList.add("sc-motion-viewport");
    try {
      expect(getComputedStyle(document.documentElement).scrollBehavior).toBe("auto");
    } finally {
      document.documentElement.classList.remove("sc-motion-viewport");
    }
    for (const pseudo of [null, "::before", "::after"]) {
      const style = getComputedStyle(probe, pseudo);
      expect(Number.parseFloat(style.animationDuration)).toBe(0.00001);
      expect(style.animationIterationCount).toBe("1");
      expect(Number.parseFloat(style.transitionDuration)).toBe(0.00001);
      expect(style.scrollBehavior).toBe("auto");
    }
  });

  it.each(["light", "dark"] as const)(
    "preserves %s colors, sizing and reduced motion",
    async (appearance) => {
      await page.viewport(900, 480);
      await render(<AppearanceFixture appearance={appearance} />);

      const app = page.getByRole("button", { name: "Edit draft" }).element();
      const course = page.getByRole("button", { name: "Continue" }).element();
      const scaled = page.getByRole("button", { name: "Read more" }).element();
      const hint = page.getByRole("button", { name: "Hint" }).element();
      const hintIcon = hint.querySelector("svg")?.parentElement;
      if (!hintIcon) throw new Error("Expected the Course hint disclosure icon");

      await expectLocalFont(app, "600 14px Satoshi", "Satoshi");
      await expectLocalFont(course, "500 14px Satoshi", "Satoshi");
      await expectLocalFont(scaled, '500 14.7px "Source Serif 4"', "Source Serif 4");
      await document.fonts.ready;

      // The browser can retain the previous fixture's pointer position over Edit draft.
      await page.getByRole("heading", { name: "Workspace" }).hover();
      expect(app.matches(":hover")).toBe(false);
      const appStyle = getComputedStyle(app);
      const palette = appPalette[appearance];
      expect(appStyle.backgroundColor).toBe(cssColor(palette.background));
      expect(appStyle.color).toBe(cssColor(palette.foreground));
      expect(appStyle.borderTopColor).toBe(cssColor(palette.border));
      expect(appStyle.borderTopLeftRadius).toBe("9999px");
      expect(
        getComputedStyle(page.getByText("Draft", { exact: true }).element()).backgroundColor,
      ).toBe(cssColor(palette.pill));

      // Radix supplies distinct literal palettes for standard and wide-gamut displays.
      const wideGamut = matchMedia("(color-gamut: p3)").matches;
      expect(getComputedStyle(course).backgroundColor).toBe(
        cssColor(wideGamut ? "color(display-p3 0.276 0.384 0.837)" : "#3e63dd"),
      );
      expect(getComputedStyle(course).color).toBe(cssColor("#ffffff"));
      expect(getComputedStyle(scaled).backgroundColor).toBe(
        cssColor(wideGamut ? "color(display-p3 0.62 0.908 0.834)" : "#86ead4"),
      );
      expect(getComputedStyle(scaled).color).toBe(cssColor("#1a211e"));

      const courseCanvas = course.closest(".sc-course");
      const scaledCanvas = scaled.closest(".sc-course");
      if (!courseCanvas || !scaledCanvas) throw new Error("Expected both Course canvases");
      const darkCourse = wideGamut ? "color(display-p3 0.067 0.067 0.074)" : "#111113";
      const darkEditorial = wideGamut ? "color(display-p3 0.067 0.067 0.063)" : "#111110";
      expect(getComputedStyle(courseCanvas).backgroundColor).toBe(
        cssColor(appearance === "light" ? "#ffffff" : darkCourse),
      );
      expect(getComputedStyle(scaledCanvas).backgroundColor).toBe(
        cssColor(appearance === "light" ? "#ffffff" : darkEditorial),
      );

      expect(app.getBoundingClientRect().height).toBe(36);
      expect(course.getBoundingClientRect().height).toBe(32);
      // The editorial recipe scales the 32px Course action by 1.05. Allow layout rounding.
      expect(scaled.getBoundingClientRect().height).toBeCloseTo(33.6, 1);
      expect(Number.parseFloat(getComputedStyle(scaled).fontSize)).toBeCloseTo(14.7, 2);
      expect(hint.getBoundingClientRect().height).toBe(44.5);

      expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      const hintIconStyle = getComputedStyle(hintIcon);
      expect(appStyle.transitionProperty).toBe("none");
      expect(hintIconStyle.transitionProperty).toBe("none");
      // The global reduced-motion rule pins transition durations to 0.01ms.
      expect(Number.parseFloat(appStyle.transitionDuration)).toBe(0.00001);
      expect(Number.parseFloat(hintIconStyle.transitionDuration)).toBe(0.00001);
    },
  );
});
