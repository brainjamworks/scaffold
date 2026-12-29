import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { CSSProperties } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { render as renderBrowserReact } from "vitest-browser-react";
import { page, userEvent } from "vite-plus/test/browser/context";

import type { PersistedCourseTheme } from "@scaffold/contracts";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import { createScaffoldArtifact } from "@/format/artifact";
import type {
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
} from "@/host/contracts";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
} from "@/host/ports";
import { AUTHORING_COLOR_MODE_STORAGE_KEY } from "@/theme/state/authoring-color-mode";

import "@/styles/globals.css";
import "@/editor/surfaces/view/region.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";

import { createDefaultPersistedCourseTheme } from "./default-course-theme";
import {
  createExampleHostPersistedCourseTheme,
  createExampleHostThemeExtension,
  createSecondHostPersistedCourseTheme,
  createSecondHostThemeExtension,
} from "./fixtures/host-course-theme-fixture";
import { createCourseThemeRegistries, type CourseThemeRegistries } from "./registries";
import { CourseThemePortalBoundary, CourseThemeProvider } from "./CourseThemeProvider";

const mountedRoots: Root[] = [];

afterEach(() => {
  for (const root of mountedRoots.splice(0)) root.unmount();
  document.body.replaceChildren();
  window.localStorage.removeItem(AUTHORING_COLOR_MODE_STORAGE_KEY);
  vi.restoreAllMocks();
});

describe("CourseThemeProvider browser scope", () => {
  it.each(["light", "dark"] as const)(
    "applies the %s Course appearance without leaking into an App sibling",
    async (appearance) => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { courseRoot, sibling, state } = await mountCourse(appearance);

      expect(courseRoot).toHaveClass("radix-themes", appearance, "sc-course");
      expect(getComputedStyle(courseRoot).fontFamily).toContain("Satoshi");
      expect(getComputedStyle(courseRoot).getPropertyValue("--heading-font-family")).toContain(
        "Satoshi",
      );
      const courseStyle = getComputedStyle(courseRoot);
      expect(courseStyle.getPropertyValue("--sc-course-state-correct-indicator").trim()).toBe(
        courseStyle.getPropertyValue("--green-9").trim(),
      );
      expect(getComputedStyle(state).backgroundColor).toBe(
        computedColor(courseStyle.getPropertyValue("--sc-course-state-correct-background")),
      );
      const indicator = requiredElement<HTMLElement>(state, ".sc-course-state__indicator");
      expect(getComputedStyle(indicator).color).toBe(
        computedColor(courseStyle.getPropertyValue("--sc-course-state-correct-indicator")),
      );

      expect(sibling).not.toHaveClass("radix-themes", "sc-course", appearance);
      expect(getComputedStyle(sibling).getPropertyValue("--default-font-family").trim()).toBe(
        "AppSiblingSentinel",
      );
      expect(getComputedStyle(sibling).getPropertyValue("--heading-font-family")).toBe("");
      expect(getComputedStyle(sibling).getPropertyValue("--code-font-family")).toBe("");
      expect(
        getComputedStyle(sibling).getPropertyValue("--sc-course-state-correct-indicator"),
      ).toBe("");
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth + 1,
      );
      expect(consoleError).not.toHaveBeenCalled();
    },
  );

  it("recreates identical non-default Course scope without leaking into an App sibling", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { courseRoot, portalRoot, sibling } = await mountCourse(
      "dark",
      true,
      themeWithAuthorOverrides(),
    );

    if (!portalRoot) throw new Error("Expected the custom portal Course theme root");
    expect(portalRoot.className).toBe(courseRoot.className);
    expect(portalRoot.getAttribute("data-accent-color")).toBe(
      courseRoot.getAttribute("data-accent-color"),
    );
    expect(portalRoot.getAttribute("data-gray-color")).toBe(
      courseRoot.getAttribute("data-gray-color"),
    );
    expect(courseRoot).toHaveAttribute("data-radius", "full");
    expect(portalRoot).toHaveAttribute("data-radius", "full");
    expect(getComputedStyle(portalRoot).fontFamily).toBe(getComputedStyle(courseRoot).fontFamily);
    expect(getComputedStyle(courseRoot).fontFamily).toContain("Poppins");
    const courseStyle = getComputedStyle(courseRoot);
    const portalStyle = getComputedStyle(portalRoot);
    for (const property of [
      "--heading-font-family",
      "--sc-course-author-heading-weight",
      "--sc-course-author-heading-text-transform",
      "--sc-course-author-density",
    ]) {
      expect(portalStyle.getPropertyValue(property).trim()).toBe(
        courseStyle.getPropertyValue(property).trim(),
      );
    }
    expect(courseStyle.getPropertyValue("--heading-font-family")).toContain("Source Serif 4");
    expect(courseStyle.getPropertyValue("--sc-course-author-heading-weight").trim()).toBe("800");
    expect(courseStyle.getPropertyValue("--sc-course-author-heading-text-transform").trim()).toBe(
      "uppercase",
    );
    expect(courseStyle.getPropertyValue("--sc-course-author-density").trim()).toBe("1.125");
    expect(portalRoot).toHaveAttribute("data-has-background", "false");
    expect(portalStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(portalStyle.getPropertyValue("--sc-course-state-warning-background").trim()).toBe(
      portalStyle.getPropertyValue("--amber-3").trim(),
    );
    expect(sibling).not.toHaveClass("radix-themes", "sc-course", "dark");
    expect(sibling).not.toHaveAttribute("data-radius");
    expect(sibling).not.toHaveAttribute("data-accent-color");
    const siblingStyle = getComputedStyle(sibling);
    expect(siblingStyle.getPropertyValue("--default-font-family").trim()).toBe(
      "AppSiblingSentinel",
    );
    expect(siblingStyle.getPropertyValue("--heading-font-family")).toBe("");
    expect(siblingStyle.getPropertyValue("--sc-course-author-density")).toBe("");
    expect(siblingStyle.getPropertyValue("--sc-course-author-heading-text-transform")).toBe("");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth + 1,
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("applies approved typography and density only to semantic Course roles", async () => {
    const { courseRoot, sibling } = await mountCourse("light", false, themeWithAuthorOverrides());
    const body = requiredElement<HTMLElement>(courseRoot, '[data-testid="body-reading"]');
    const strong = requiredElement<HTMLElement>(courseRoot, '[data-testid="strong-reading"]');
    const explicitSize = requiredElement<HTMLElement>(courseRoot, '[data-testid="explicit-size"]');
    const heading = requiredElement<HTMLElement>(courseRoot, '[data-testid="course-heading"]');
    const runtimeHeading = requiredElement<HTMLElement>(
      courseRoot,
      '[data-testid="runtime-heading"]',
    );
    const region = requiredElement<HTMLElement>(courseRoot, '[data-testid="course-region"]');

    const bodyStyle = getComputedStyle(body);
    expect(bodyStyle.fontSize).toBe("17.6px");
    expect(bodyStyle.fontWeight).toBe("600");
    expect(Number.parseFloat(bodyStyle.lineHeight)).toBeCloseTo(29.92, 2);
    expect(Number.parseInt(getComputedStyle(strong).fontWeight, 10)).toBeGreaterThan(600);
    expect(getComputedStyle(explicitSize).fontSize).toBe("24px");

    for (const semanticHeading of [heading, runtimeHeading]) {
      const headingStyle = getComputedStyle(semanticHeading);
      expect(headingStyle.fontWeight).toBe("800");
      expect(Number.parseFloat(headingStyle.lineHeight)).toBeCloseTo(
        Number.parseFloat(headingStyle.fontSize) * 1.35,
        2,
      );
      expect(Number.parseFloat(headingStyle.letterSpacing)).toBeCloseTo(
        Number.parseFloat(headingStyle.fontSize) * 0.04,
        2,
      );
      expect(headingStyle.textTransform).toBe("uppercase");
      expect(semanticHeading).toHaveTextContent("Stored heading text");
    }

    expect(getComputedStyle(region).gap).toBe("13.5px");
    expect(getComputedStyle(sibling).fontSize).toBe("16px");
    expect(getComputedStyle(sibling).textTransform).toBe("none");
  });

  it.each(["light", "dark"] as const)(
    "applies an example host design with approved token overrides in %s mode and portals without App leakage",
    async (appearance) => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const hostRegistries = createCourseThemeRegistries(createExampleHostThemeExtension());
      const { courseRoot, portalRoot, sibling, state } = await mountCourse(
        appearance,
        true,
        createExampleHostPersistedCourseTheme(),
        hostRegistries,
      );
      const region = requiredElement<HTMLElement>(courseRoot, '[data-testid="course-region"]');
      const heading = requiredElement<HTMLElement>(courseRoot, '[data-testid="course-heading"]');

      expect(courseRoot).toHaveClass(
        "radix-themes",
        appearance,
        "sc-course",
        "sc-course-theme-scaffold-flow-v1",
        "sc-course-theme-acme-editorial-v1",
      );
      expect(courseRoot).toHaveAttribute("data-accent-color", "mint");
      expect(courseRoot).toHaveAttribute("data-gray-color", "sand");
      expect(courseRoot).toHaveAttribute("data-radius", "small");
      expect(courseRoot).toHaveAttribute("data-scaling", "105%");
      expect(courseRoot).toHaveAttribute("data-panel-background", "translucent");
      expect(getComputedStyle(courseRoot).fontFamily).toContain("Source Serif 4");
      expect(getComputedStyle(heading).fontFamily).toContain("Poppins");
      expect(getComputedStyle(heading).textTransform).toBe("uppercase");
      expect(getComputedStyle(region).gap).toBe("20px");
      expect(getComputedStyle(courseRoot).getPropertyValue("--sc-container-flow-gap").trim()).toBe(
        "1.25rem",
      );

      const courseStyle = getComputedStyle(courseRoot);
      const indicator = requiredElement<HTMLElement>(state, ".sc-course-state__indicator");
      expect(courseStyle.getPropertyValue("--sc-course-state-correct-indicator").trim()).toBe(
        courseStyle.getPropertyValue("--mint-9").trim(),
      );
      expect(getComputedStyle(indicator).color).toBe(
        computedColor(courseStyle.getPropertyValue("--sc-course-state-correct-indicator")),
      );

      if (!portalRoot) throw new Error("Expected the custom portal Course theme root");
      expect(portalRoot.className).toBe(courseRoot.className);
      expect(portalRoot.getAttribute("data-accent-color")).toBe("mint");
      expect(getComputedStyle(portalRoot).getPropertyValue("--sc-container-flow-gap").trim()).toBe(
        "1.25rem",
      );

      expect(sibling).not.toHaveClass("sc-course", "sc-course-theme-acme-editorial-v1");
      expect(getComputedStyle(sibling).getPropertyValue("--sc-container-flow-gap").trim()).not.toBe(
        "1.25rem",
      );
      expect(
        getComputedStyle(sibling).getPropertyValue("--sc-course-assessment-control-min-height"),
      ).toBe("");
      expect(consoleError).not.toHaveBeenCalled();
    },
  );

  it("renders two simultaneous hosts with different custom themes without cross-host leakage", async () => {
    const hostA = createCourseThemeRegistries(createExampleHostThemeExtension());
    const hostB = createCourseThemeRegistries(createSecondHostThemeExtension());
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    mountedRoots.push(root);

    root.render(
      <div>
        <CourseThemeProvider
          theme={createExampleHostPersistedCourseTheme()}
          appearance="light"
          designs={hostA.designs}
          colourSystems={hostA.colourSystems}
        >
          <div data-testid="host-a-content">
            <div className="sc-region" data-testid="host-a-region">
              <span>A1</span>
              <span>A2</span>
            </div>
          </div>
        </CourseThemeProvider>
        <CourseThemeProvider
          theme={createSecondHostPersistedCourseTheme()}
          appearance="dark"
          designs={hostB.designs}
          colourSystems={hostB.colourSystems}
        >
          <div data-testid="host-b-content">
            <div className="sc-region" data-testid="host-b-region">
              <span>B1</span>
              <span>B2</span>
            </div>
          </div>
        </CourseThemeProvider>
      </div>,
    );

    await waitForCondition(
      () =>
        container.querySelector('[data-testid="host-a-content"]') !== null &&
        container.querySelector('[data-testid="host-b-content"]') !== null,
    );

    const rootA = requiredElement(container, '[data-testid="host-a-content"]').parentElement;
    const rootB = requiredElement(container, '[data-testid="host-b-content"]').parentElement;
    if (!rootA || !rootB) throw new Error("Expected both embedded Course theme roots");
    const regionA = requiredElement<HTMLElement>(container, '[data-testid="host-a-region"]');
    const regionB = requiredElement<HTMLElement>(container, '[data-testid="host-b-region"]');

    expect(rootA).toHaveClass("light", "sc-course-theme-acme-editorial-v1");
    expect(rootA).not.toHaveClass("sc-course-theme-beacon-studio-v1");
    expect(rootA).toHaveAttribute("data-accent-color", "mint");
    expect(getComputedStyle(rootA).fontFamily).toContain("Source Serif 4");
    expect(getComputedStyle(regionA).gap).toBe("20px");

    expect(rootB).toHaveClass("dark", "sc-course-theme-beacon-studio-v1");
    expect(rootB).not.toHaveClass("sc-course-theme-acme-editorial-v1");
    expect(rootB).toHaveAttribute("data-accent-color", "orange");
    expect(getComputedStyle(rootB).fontFamily).toContain("Inter");
    expect(getComputedStyle(regionB).gap).toBe("8px");
  });

  it("shows author feedback with safe rendering default when a host design is missing and restores on remount", async () => {
    const savedTheme = createExampleHostPersistedCourseTheme();
    const savedSnapshot = structuredClone(savedTheme);
    const hostRegistries = createCourseThemeRegistries(createExampleHostThemeExtension());

    // 1. Mount without host theme registries: explicit author feedback + safe Scaffold Flow rendering default.
    const missingMount = await mountCourse("light", false, savedTheme);
    const status = requiredElement<HTMLElement>(
      document,
      '[data-course-theme-status="unavailable"]',
    );
    expect(status).toHaveAttribute("data-course-theme-missing", "design");
    expect(status).toHaveAttribute("data-course-theme-reference", "acme-editorial@1");
    expect(missingMount.courseRoot).toHaveAttribute("data-course-theme-fallback", "true");
    expect(missingMount.courseRoot).toHaveClass("sc-course", "sc-course-theme-scaffold-flow-v1");
    expect(missingMount.courseRoot).not.toHaveClass("sc-course-theme-acme-editorial-v1");
    expect(getComputedStyle(missingMount.courseRoot).fontFamily).toContain("Satoshi");
    const fallbackRegion = requiredElement<HTMLElement>(
      missingMount.courseRoot,
      '[data-testid="course-region"]',
    );
    expect(getComputedStyle(fallbackRegion).gap).toBe("12px");
    expect(savedTheme).toEqual(savedSnapshot);

    // 2. Unmount and remount with host theme reinstalled: status clears and host appearance returns.
    for (const root of mountedRoots.splice(0)) root.unmount();
    document.body.replaceChildren();

    const restoredMount = await mountCourse("light", false, savedTheme, hostRegistries);
    expect(document.querySelector('[data-course-theme-status="unavailable"]')).toBeNull();
    expect(restoredMount.courseRoot).not.toHaveAttribute("data-course-theme-fallback");
    expect(restoredMount.courseRoot).toHaveClass("sc-course-theme-acme-editorial-v1");
    expect(getComputedStyle(restoredMount.courseRoot).fontFamily).toContain("Source Serif 4");
    const restoredRegion = requiredElement<HTMLElement>(
      restoredMount.courseRoot,
      '[data-testid="course-region"]',
    );
    expect(getComputedStyle(restoredRegion).gap).toBe("20px");
  });

  it("propagates host themes through authoring, light/dark preview, missing-theme remount, and reinstall remount", async () => {
    await page.viewport(1_280, 900);
    window.localStorage.setItem(AUTHORING_COLOR_MODE_STORAGE_KEY, "light");

    const hostApp = createScaffoldApplication({
      courseThemes: createExampleHostThemeExtension(),
    });
    const coreApp = createScaffoldApplication();
    const initialArtifact: ScaffoldAuthoringArtifact = createScaffoldArtifact({
      id: "host-theme-lifecycle-artifact",
      title: "Host Theme Lifecycle",
      mode: "page",
    });

    let savedArtifact: ScaffoldAuthoringArtifact | null = null;
    let saveRevision = 0;
    const services = createAuthoringServices(initialArtifact, async (payload) => {
      saveRevision += 1;
      savedArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: `theme-rev-${saveRevision}` });
    });

    // 1. Authoring with hostApp: select Acme Editorial, verify authoring + dark/light Preview, save.
    const hostRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={initialArtifact}
        services={services}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save themed document
            </button>
          ),
        })}
      />,
    );

    try {
      const openTheme = page.getByRole("button", { name: "Open course theme" });
      await expect.element(openTheme).toBeVisible();
      await userEvent.click(openTheme);

      const acmeOption = page.getByRole("radio", { name: "Use Acme Editorial design" });
      await expect.element(acmeOption).toBeVisible();
      await userEvent.click(acmeOption);
      await userEvent.click(page.getByRole("button", { name: "Close course theme" }));

      await waitForCondition(
        () => document.querySelector(".sc-course.sc-course-theme-acme-editorial-v1") !== null,
      );
      const authoringScope = requiredElement<HTMLElement>(
        document,
        ".sc-course.sc-course-theme-acme-editorial-v1",
      );
      expect(authoringScope).toHaveAttribute("data-accent-color", "mint");
      expect(
        getComputedStyle(authoringScope).getPropertyValue("--sc-container-flow-gap").trim(),
      ).toBe("1.25rem");

      // Toggle dark mode and enter Preview.
      await userEvent.click(
        page.getByRole("button", { name: "Switch authoring application to dark mode" }),
      );
      await waitForCondition(() => authoringScope.classList.contains("dark"));

      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await waitForCondition(
        () =>
          document.querySelector(
            '[data-testid="scaffold-runtime-host"] .sc-course.sc-course-theme-acme-editorial-v1.dark',
          ) !== null,
      );
      const darkPreviewScope = requiredElement<HTMLElement>(
        document,
        '[data-testid="scaffold-runtime-host"] .sc-course.sc-course-theme-acme-editorial-v1.dark',
      );
      expect(darkPreviewScope).toHaveAttribute("data-accent-color", "mint");
      expect(
        getComputedStyle(darkPreviewScope).getPropertyValue("--sc-container-flow-gap").trim(),
      ).toBe("1.25rem");

      // Switch Preview back to light mode and verify Preview updates live.
      await userEvent.click(
        page.getByRole("button", { name: "Switch authoring application to light mode" }),
      );
      await waitForCondition(
        () =>
          document.querySelector(
            '[data-testid="scaffold-runtime-host"] .sc-course.sc-course-theme-acme-editorial-v1.light',
          ) !== null,
      );

      await userEvent.click(page.getByRole("button", { name: "Switch to editing" }));
      await userEvent.click(page.getByRole("button", { name: "Save themed document" }));
      await waitForCondition(() => saveRevision >= 1);
      expect(readArtifactTheme(savedArtifact)).toEqual({
        schemaVersion: 1,
        design: { id: "acme-editorial", revision: "1" },
        colourSystem: { id: "acme-forest", revision: "1" },
        overrides: {},
      });
    } finally {
      await hostRender.unmount();
    }

    // 2. Remount with Core-only application (host design missing): preserves saved ref + author feedback + safe default.
    const savedBeforeMissing = structuredClone(requireSavedArtifact(savedArtifact));
    const missingRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={coreApp}
        artifact={savedBeforeMissing}
        services={services}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save while missing
            </button>
          ),
        })}
      />,
    );

    try {
      await waitForCondition(
        () => document.querySelector('[data-course-theme-status="unavailable"]') !== null,
      );
      const unavailableStatus = requiredElement<HTMLElement>(
        document,
        '[data-course-theme-status="unavailable"]',
      );
      expect(unavailableStatus).toHaveAttribute("data-course-theme-reference", "acme-editorial@1");
      const fallbackScope = requiredElement<HTMLElement>(
        document,
        '.sc-course[data-course-theme-fallback="true"]',
      );
      expect(fallbackScope).toHaveClass("sc-course-theme-scaffold-flow-v1");
      expect(fallbackScope.querySelector(".ProseMirror")).not.toBeNull();

      await userEvent.click(page.getByRole("button", { name: "Open course theme" }));
      const panel = requiredElement<HTMLElement>(document, '[role="dialog"].sc-course-theme-panel');
      expect(panel.textContent).toContain("Saved design acme-editorial@1 is unavailable.");
      expect(panel.textContent).toContain("Saved colour system acme-forest@1 is unavailable.");
      await userEvent.click(page.getByRole("button", { name: "Close course theme" }));

      const prevSaveRevision = saveRevision;
      await userEvent.click(page.getByRole("button", { name: "Save while missing" }));
      await waitForCondition(() => saveRevision > prevSaveRevision);
      expect(readArtifactTheme(savedArtifact)).toEqual({
        schemaVersion: 1,
        design: { id: "acme-editorial", revision: "1" },
        colourSystem: { id: "acme-forest", revision: "1" },
        overrides: {},
      });
    } finally {
      await missingRender.unmount();
    }

    // 3. Remount with hostApp reinstalled: appearance restores in authoring AND Preview.
    const restoredRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={structuredClone(requireSavedArtifact(savedArtifact))}
        services={services}
      />,
    );

    try {
      await waitForCondition(
        () => document.querySelector(".sc-course.sc-course-theme-acme-editorial-v1") !== null,
      );
      expect(document.querySelector('[data-course-theme-status="unavailable"]')).toBeNull();
      const restoredScope = requiredElement<HTMLElement>(
        document,
        ".sc-course.sc-course-theme-acme-editorial-v1",
      );
      expect(restoredScope).toHaveAttribute("data-accent-color", "mint");
      expect(
        getComputedStyle(restoredScope).getPropertyValue("--sc-container-flow-gap").trim(),
      ).toBe("1.25rem");

      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await waitForCondition(
        () =>
          document.querySelector(
            '[data-testid="scaffold-runtime-host"] .sc-course.sc-course-theme-acme-editorial-v1',
          ) !== null,
      );
    } finally {
      await restoredRender.unmount();
    }
  });
});

async function mountCourse(
  appearance: "light" | "dark",
  withPortal = false,
  theme: PersistedCourseTheme = createDefaultPersistedCourseTheme(),
  registries?: CourseThemeRegistries,
) {
  const host = document.createElement("div");
  const portalHost = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host, portalHost);

  const root = createRoot(host);
  mountedRoots.push(root);
  const siblingStyle: CSSProperties & Record<"--default-font-family", string> = {
    "--default-font-family": "AppSiblingSentinel",
  };
  root.render(
    <div style={siblingStyle}>
      <div data-testid="app-sibling">App sibling</div>
      <CourseThemeProvider
        theme={theme}
        appearance={appearance}
        {...(registries
          ? { designs: registries.designs, colourSystems: registries.colourSystems }
          : {})}
      >
        <div data-testid="course-content">
          <div className="ProseMirror">
            <div data-surface-content="">
              <div data-node-view-content-react="">
                <p data-testid="body-reading">
                  Course body <strong data-testid="strong-reading">strong text</strong>{" "}
                  <span data-testid="explicit-size" style={{ fontSize: "24px" }}>
                    explicit size
                  </span>
                </p>
                <h2 data-testid="course-heading">Stored heading text</h2>
                <p className="sc-runtime-rich-text-heading" data-testid="runtime-heading">
                  Stored heading text
                </p>
              </div>
            </div>
          </div>
          <div className="sc-region" data-testid="course-region">
            <span>First item</span>
            <span>Second item</span>
          </div>
          <div data-course-state="correct">
            <span className="sc-course-state__indicator">Correct</span>
          </div>
        </div>
        {withPortal
          ? createPortal(
              <CourseThemePortalBoundary>
                <div data-testid="portal-content">Portal content</div>
              </CourseThemePortalBoundary>,
              portalHost,
            )
          : null}
      </CourseThemeProvider>
    </div>,
  );

  await waitForCondition(() => host.querySelector('[data-testid="course-content"]') !== null);

  const courseContent = requiredElement<HTMLElement>(host, '[data-testid="course-content"]');
  const courseRoot = courseContent.parentElement;
  if (!courseRoot) throw new Error("Expected a Course theme root");

  const sibling = requiredElement<HTMLElement>(host, '[data-testid="app-sibling"]');
  const state = requiredElement<HTMLElement>(host, '[data-course-state="correct"]');
  const portalRoot = withPortal
    ? requiredElement<HTMLElement>(portalHost, '[data-testid="portal-content"]')
    : null;

  return { courseRoot, portalRoot, sibling, state };
}

function themeWithAuthorOverrides(): PersistedCourseTheme {
  const theme = createDefaultPersistedCourseTheme();
  return {
    ...theme,
    overrides: {
      typography: {
        defaultFontId: "scaffold-poppins",
        headingFontId: "scaffold-source-serif-4",
        bodyWeight: 600,
        headingWeight: 800,
        courseTextSize: "larger",
        bodyLineSpacing: "relaxed",
        headingLineSpacing: "relaxed",
        headingLetterSpacing: "wide",
        uppercaseHeadings: true,
      },
      design: { roundness: "full", density: "spacious" },
    },
  };
}

function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching ${selector}`);
  return element;
}

function computedColor(value: string): string {
  const sample = document.createElement("span");
  sample.style.color = value;
  document.body.append(sample);
  const color = getComputedStyle(sample).color;
  sample.remove();
  return color;
}

async function waitForCondition(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (condition()) return;
    await new Promise(requestAnimationFrame);
  }
  throw new Error("Timed out waiting for browser render");
}

function requireSavedArtifact(
  artifact: ScaffoldAuthoringArtifact | null,
): ScaffoldAuthoringArtifact {
  if (!artifact) throw new Error("Expected the themed Course artifact to have been saved");
  return artifact;
}

function readArtifactTheme(artifact: ScaffoldAuthoringArtifact | null): unknown {
  return artifact?.content?.content?.[0]?.attrs?.["theme"];
}

function createAuthoringServices(
  initialArtifact: ScaffoldAuthoringArtifact,
  saveArtifact: (
    payload: ArtifactSavePayload,
  ) => ReturnType<ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"]>,
): ScaffoldAuthoringEntryHostServices {
  return {
    artifactCreation: {
      createArtifactMetadata: async () => ({
        id: initialArtifact.id,
        title: initialArtifact.title,
      }),
    },
    artifactPersistence: {
      saveArtifact,
    },
    learnerPublication: {
      getStatus: async () =>
        learnerPublicationStatusSucceeded({
          currentArtifactRevision: "theme-rev-0",
          publishedArtifactRevision: null,
          publishedAt: null,
        }),
      publish: async (payload) =>
        learnerPublishSucceeded({
          currentArtifactRevision: payload.sourceArtifactRevision,
          publishedArtifactRevision: payload.sourceArtifactRevision,
          publishedAt: "2026-12-27T08:00:00.000Z",
        }),
    },
    media: null,
  };
}
