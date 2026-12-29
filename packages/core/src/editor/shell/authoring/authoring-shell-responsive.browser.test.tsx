import { requirePresent } from "@/document/authoring/testing/require-present";
import "@/styles/globals.css";

import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import { SLIDESHOW_CANVAS_METRICS } from "@/editor/surfaces/view/slideshow-canvas";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
  type ScaffoldAuthoringArtifact,
  type ScaffoldAuthoringEntryHostServices,
} from "@/entrypoints/ports";
import { createScaffoldArtifact, createScaffoldDocumentContent } from "@/format/artifact";

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
  vi.restoreAllMocks();
  document.documentElement.style.fontSize = "";
  await page.viewport(1280, 900);
});

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForCondition(
  condition: () => unknown,
  label: string,
  timeoutMs = 8_000,
): Promise<void> {
  const startedAt = performance.now();
  while (!(await condition())) {
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for: ${label}`);
    }
    await nextFrame();
  }
}

function createArtifact(mode: "page" | "slideshow"): ScaffoldAuthoringArtifact {
  if (mode === "slideshow") {
    return {
      ...createScaffoldArtifact({
        id: "shell-responsive-slideshow",
        title: "Slideshow Shell Geometry",
        mode: "slideshow",
        initialCourseSectionTitle: "Unit 1",
      }),
      content: createScaffoldDocumentContent({
        mode: "slideshow",
        initialCourseSectionTitle: "Unit 1",
      }),
    };
  }

  return {
    ...createScaffoldArtifact({
      id: "shell-responsive-page",
      title: "Flow Shell Geometry",
      mode: "page",
    }),
    content: createScaffoldDocumentContent({ mode: "page" }),
  };
}

function createServices(options?: { readonly publishedArtifactRevision?: string | null }) {
  const saved: ScaffoldAuthoringArtifact[] = [];
  const published: ScaffoldAuthoringArtifact[] = [];
  let rev = 0;

  const services: ScaffoldAuthoringEntryHostServices = {
    artifactCreation: {
      createArtifactMetadata: vi.fn(async () => ({ id: "unused-created-artifact" })),
    },
    artifactPersistence: {
      saveArtifact: vi.fn(async (payload: ArtifactSavePayload) => {
        rev += 1;
        saved.push(structuredClone(payload.artifact));
        return artifactSaveSucceeded({ artifactRevision: `rev-${rev}` });
      }),
    },
    learnerPublication: {
      getStatus: vi.fn(async () =>
        learnerPublicationStatusSucceeded({
          currentArtifactRevision: "rev-0",
          publishedArtifactRevision: options?.publishedArtifactRevision ?? null,
          publishedAt: options?.publishedArtifactRevision ? "2026-12-27T17:00:00.000Z" : null,
        }),
      ),
      publish: vi.fn(async (payload) => {
        published.push(structuredClone(payload.artifact));
        return learnerPublishSucceeded({
          currentArtifactRevision: payload.sourceArtifactRevision,
          publishedArtifactRevision: payload.sourceArtifactRevision,
          publishedAt: "2026-12-27T18:00:00.000Z",
        });
      }),
    },
    media: null,
  };

  return { services, saved, published };
}

async function mountEntry(options: {
  readonly mode: "page" | "slideshow";
  readonly scrollModel?: "page" | "contained";
  readonly publishedArtifactRevision?: string | null;
}) {
  const app = createScaffoldApplication();
  const artifact = createArtifact(options.mode);
  const { services, saved, published } = createServices(
    options.publishedArtifactRevision !== undefined
      ? { publishedArtifactRevision: options.publishedArtifactRevision }
      : undefined,
  );

  const host = document.createElement("div");
  host.style.cssText =
    options.scrollModel === "contained"
      ? "width: 100%; height: 100vh; display: flex; flex-direction: column;"
      : "width: 100%; min-height: 100vh;";
  document.body.append(host);
  hosts.push(host);

  const root = createRoot(host);
  roots.push(root);

  root.render(
    <ScaffoldAuthoringEntry
      application={app}
      artifact={artifact}
      services={services}
      scrollModel={options.scrollModel ?? "page"}
      hostHeaderActions={({ saveNow }) => ({
        utility: (
          <button type="button" onClick={() => void saveNow()}>
            Save educator artifact
          </button>
        ),
      })}
    />,
  );

  await waitForCondition(
    () =>
      host.querySelector(".sc-editor-header") !== null &&
      host.querySelector(".sc-editor-shell") !== null &&
      host.querySelector('[data-editor-toolbar=""]') !== null &&
      host.querySelector('.sc-editor-rail[data-side="right"] .sc-editor-rail-frame') !== null &&
      host.querySelector(".ProseMirror") !== null,
    `mounted ${options.mode} ScaffoldAuthoringEntry shell`,
  );

  const unmount = () => {
    root.unmount();
    roots = roots.filter((entry) => entry !== root);
    host.remove();
    hosts = hosts.filter((entry) => entry !== host);
  };

  return { host, services, saved, published, unmount };
}

function rectsOverlap(a: DOMRect, b: DOMRect, tolerance = 1): boolean {
  return (
    a.left < b.right - tolerance &&
    a.right > b.left + tolerance &&
    a.top < b.bottom - tolerance &&
    a.bottom > b.top + tolerance
  );
}

function assertHitTargetReachable(target: HTMLElement, label: string): void {
  const rect = target.getBoundingClientRect();
  expect(rect.width, `${label} width`).toBeGreaterThan(0);
  expect(rect.height, `${label} height`).toBeGreaterThan(0);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  expect(cx, `${label} center X within viewport`).toBeGreaterThanOrEqual(0);
  expect(cx, `${label} center X within viewport`).toBeLessThanOrEqual(window.innerWidth);
  expect(cy, `${label} center Y within viewport`).toBeGreaterThanOrEqual(0);
  expect(cy, `${label} center Y within viewport`).toBeLessThanOrEqual(window.innerHeight);

  const hit = document.elementFromPoint(cx, cy);
  if (!hit || (hit !== target && !target.contains(hit))) {
    throw new Error(
      `Hit target blocked for "${label}" at (${cx.toFixed(1)}, ${cy.toFixed(1)}): got ${hit?.tagName}.${hit?.className ?? "null"}`,
    );
  }
}

function assertShellGeometry(
  host: HTMLElement,
  expectations: {
    readonly label: string;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly minWorkspaceHeight: number;
    readonly expectCompactTouchTargets: boolean;
  },
): void {
  const docEl = document.documentElement;
  const header = requirePresent(host.querySelector<HTMLElement>(".sc-editor-header"));
  const main = requirePresent(host.querySelector<HTMLElement>(".sc-scaffold-authoring-main"));
  const shell = requirePresent(host.querySelector<HTMLElement>(".sc-editor-shell"));
  const stage = requirePresent(host.querySelector<HTMLElement>(".sc-editor-stage"));
  const leftSlot = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
  );
  const rightSlot = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="right"]'),
  );
  const leftRail = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail[data-side="left"]'),
  );
  const rightRail = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail[data-side="right"]'),
  );
  const leftFrame = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail[data-side="left"] .sc-editor-rail-frame'),
  );
  const rightFrame = requirePresent(
    host.querySelector<HTMLElement>('.sc-editor-rail[data-side="right"] .sc-editor-rail-frame'),
  );

  // 1. Whole document and shell containers stay strictly within viewport width (zero horizontal overflow)
  expect(docEl.scrollWidth, `${expectations.label} document scrollWidth`).toBeLessThanOrEqual(
    docEl.clientWidth + 1,
  );
  expect(host.scrollWidth, `${expectations.label} host scrollWidth`).toBeLessThanOrEqual(
    host.clientWidth + 1,
  );
  expect(header.scrollWidth, `${expectations.label} header scrollWidth`).toBeLessThanOrEqual(
    header.clientWidth + 1,
  );
  expect(main.scrollWidth, `${expectations.label} main scrollWidth`).toBeLessThanOrEqual(
    main.clientWidth + 1,
  );
  expect(shell.scrollWidth, `${expectations.label} shell scrollWidth`).toBeLessThanOrEqual(
    shell.clientWidth + 1,
  );

  // 2. Available workspace height stays generous and header height is measured into --sc-editor-header-height
  const headerRect = header.getBoundingClientRect();
  const availableWorkspaceHeight = expectations.viewportHeight - headerRect.height;
  expect(
    availableWorkspaceHeight,
    `${expectations.label} available workspace height`,
  ).toBeGreaterThanOrEqual(expectations.minWorkspaceHeight);

  const measuredHeaderHeight = Number.parseFloat(
    main.style.getPropertyValue("--sc-editor-header-height"),
  );
  expect(
    Math.abs(measuredHeaderHeight - headerRect.height),
    `${expectations.label} measured header height`,
  ).toBeLessThanOrEqual(2);

  // 3. Rails stay strictly inside their reserved slots, within the viewport, and below the header
  const leftSlotRect = leftSlot.getBoundingClientRect();
  const rightSlotRect = rightSlot.getBoundingClientRect();
  const leftRailRect = leftRail.getBoundingClientRect();
  const rightRailRect = rightRail.getBoundingClientRect();
  const leftFrameRect = leftFrame.getBoundingClientRect();
  const rightFrameRect = rightFrame.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();

  expect(leftFrameRect.left, `${expectations.label} left rail left >= 0`).toBeGreaterThanOrEqual(
    -0.5,
  );
  expect(leftFrameRect.left, `${expectations.label} left rail inside slot`).toBeGreaterThanOrEqual(
    leftSlotRect.left - 1,
  );
  expect(leftFrameRect.right, `${expectations.label} left rail inside slot`).toBeLessThanOrEqual(
    leftSlotRect.right + 1,
  );
  expect(
    rightFrameRect.left,
    `${expectations.label} right rail inside slot`,
  ).toBeGreaterThanOrEqual(rightSlotRect.left - 1);
  expect(rightFrameRect.right, `${expectations.label} right rail inside slot`).toBeLessThanOrEqual(
    rightSlotRect.right + 1,
  );
  expect(
    rightFrameRect.right,
    `${expectations.label} right rail within viewport`,
  ).toBeLessThanOrEqual(expectations.viewportWidth + 1);
  expect(leftRailRect.top, `${expectations.label} left rail below header`).toBeGreaterThanOrEqual(
    headerRect.bottom - 1,
  );
  expect(rightRailRect.top, `${expectations.label} right rail below header`).toBeGreaterThanOrEqual(
    headerRect.bottom - 1,
  );
  expect(stageRect.width, `${expectations.label} stage remains usable`).toBeGreaterThanOrEqual(180);

  // 4. Every visible header control stays strictly inside header bounds without clipping or overlap
  const visibleHeaderControls = Array.from(
    header.querySelectorAll<HTMLElement>("button, a, input"),
  ).filter((el) => getComputedStyle(el).display !== "none");

  expect(visibleHeaderControls.length).toBeGreaterThanOrEqual(7);
  const controlRects: Array<{ el: HTMLElement; rect: DOMRect }> = [];
  for (const control of visibleHeaderControls) {
    const rect = control.getBoundingClientRect();
    expect(
      rect.width,
      `${expectations.label} control ${control.textContent} width`,
    ).toBeGreaterThan(0);
    expect(
      rect.height,
      `${expectations.label} control ${control.textContent} height`,
    ).toBeGreaterThan(0);
    expect(rect.left, `${expectations.label} control left >= header left`).toBeGreaterThanOrEqual(
      headerRect.left - 1,
    );
    expect(rect.right, `${expectations.label} control right <= header right`).toBeLessThanOrEqual(
      headerRect.right + 1,
    );
    expect(rect.top, `${expectations.label} control top >= header top`).toBeGreaterThanOrEqual(
      headerRect.top - 1,
    );
    expect(
      rect.bottom,
      `${expectations.label} control bottom <= header bottom`,
    ).toBeLessThanOrEqual(headerRect.bottom + 1);

    if (expectations.expectCompactTouchTargets && control.tagName !== "INPUT") {
      expect(
        rect.height,
        `${expectations.label} touch height for ${control.getAttribute("aria-label") ?? control.textContent}`,
      ).toBeGreaterThanOrEqual(43.5);
    }

    for (const previous of controlRects) {
      expect(
        rectsOverlap(previous.rect, rect),
        `${expectations.label} controls must not overlap`,
      ).toBe(false);
    }
    controlRects.push({ el: control, rect });
  }
}

describe("Educator authoring shell responsive and text-resize regressions", () => {
  it.each(["page", "slideshow"] as const)(
    "keeps whole document and shell overflow-free in %s mode across 320/390/640/1024/desktop at normal and measured 200 percent text resize",
    async (mode) => {
      await page.viewport(1280, 900);
      const mounted = await mountEntry({ mode, publishedArtifactRevision: "rev-previous" });

      try {
        // Trigger a real save so the Saved pill AND "Publish changes" label are both active in the header
        const saveUtilityButton = requirePresent(
          Array.from(
            mounted.host.querySelectorAll<HTMLButtonElement>(".sc-editor-header button"),
          ).find((btn) => btn.textContent?.trim() === "Save educator artifact"),
        );
        await userEvent.click(saveUtilityButton);
        await waitForCondition(
          () =>
            mounted.saved.length === 1 &&
            mounted.host.querySelector(".sc-editor-header-save-pill") !== null,
          `${mode} saved pill rendered`,
        );

        const publishButton = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(".sc-app-publish-action"),
        );
        expect(publishButton.textContent?.trim()).toBe("Publish changes");

        // Measure baseline root and control font sizes at 100%
        const baseRootFontPx = Number.parseFloat(
          getComputedStyle(document.documentElement).fontSize,
        );
        const basePublishFontPx = Number.parseFloat(getComputedStyle(publishButton).fontSize);

        // Preserve desktop single-row alignment at 1280x900 @ 100%
        const desktopHeader = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-editor-header"),
        );
        const desktopBrand = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-editor-header-brand"),
        );
        const desktopTitle = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-editor-header-title"),
        );
        const desktopLabels = Array.from(
          mounted.host.querySelectorAll<HTMLElement>(".sc-scaffold-authoring-action-label"),
        );
        expect(desktopHeader.getBoundingClientRect().height).toBeLessThanOrEqual(64);
        expect(desktopTitle.getBoundingClientRect().width).toBeGreaterThan(80);
        const brandCenterY =
          desktopBrand.getBoundingClientRect().top +
          desktopBrand.getBoundingClientRect().height / 2;
        const titleCenterY =
          desktopTitle.getBoundingClientRect().top +
          desktopTitle.getBoundingClientRect().height / 2;
        const publishCenterY =
          publishButton.getBoundingClientRect().top +
          publishButton.getBoundingClientRect().height / 2;
        expect(Math.abs(brandCenterY - titleCenterY)).toBeLessThanOrEqual(4);
        expect(Math.abs(brandCenterY - publishCenterY)).toBeLessThanOrEqual(4);
        for (const label of desktopLabels) {
          expect(getComputedStyle(label).display).not.toBe("none");
        }
        const desktopLeftSlot = requirePresent(
          mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
        );
        const desktopRightSlot = requirePresent(
          mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="right"]'),
        );
        const desktopLeftFrame = requirePresent(
          mounted.host.querySelector<HTMLElement>(
            '.sc-editor-rail[data-side="left"] .sc-editor-rail-frame',
          ),
        );
        const desktopRightFrame = requirePresent(
          mounted.host.querySelector<HTMLElement>(
            '.sc-editor-rail[data-side="right"] .sc-editor-rail-frame',
          ),
        );
        expect(Math.round(desktopLeftSlot.getBoundingClientRect().width)).toBe(62);
        expect(Math.round(desktopRightSlot.getBoundingClientRect().width)).toBe(62);
        expect(
          Math.abs(
            desktopLeftFrame.getBoundingClientRect().left -
              (1280 - desktopRightFrame.getBoundingClientRect().right),
          ),
        ).toBeLessThanOrEqual(1);

        const normalMatrix = [
          { label: `${mode} 320x640 @ 100%`, w: 320, h: 640, minWs: 440, compact: true },
          { label: `${mode} 390x844 @ 100%`, w: 390, h: 844, minWs: 650, compact: true },
          { label: `${mode} 640x480 @ 100%`, w: 640, h: 480, minWs: 350, compact: true },
          { label: `${mode} 1024x800 @ 100%`, w: 1024, h: 800, minWs: 680, compact: false },
          { label: `${mode} 1280x900 @ 100%`, w: 1280, h: 900, minWs: 820, compact: false },
        ] as const;

        for (const entry of normalMatrix) {
          document.documentElement.style.fontSize = "";
          await page.viewport(entry.w, entry.h);
          await nextFrame();
          await nextFrame();
          assertShellGeometry(mounted.host, {
            label: entry.label,
            viewportWidth: entry.w,
            viewportHeight: entry.h,
            minWorkspaceHeight: entry.minWs,
            expectCompactTouchTargets: entry.compact,
          });
        }

        // Apply actual 200% root text resize and verify measured scaling
        document.documentElement.style.fontSize = "200%";
        await page.viewport(1024, 800);
        await nextFrame();
        await nextFrame();

        const resizedRootFontPx = Number.parseFloat(
          getComputedStyle(document.documentElement).fontSize,
        );
        const resizedPublishFontPx = Number.parseFloat(getComputedStyle(publishButton).fontSize);
        expect(resizedRootFontPx).toBeGreaterThanOrEqual(baseRootFontPx * 1.9);
        expect(resizedPublishFontPx).toBeGreaterThanOrEqual(basePublishFontPx * 1.9);

        // Specifically verify the confirmed 1024px @ 200% rail slot expansion (90px rail inside >= 106px slot, 0 overflow)
        const resizedRightSlot = requirePresent(
          mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="right"]'),
        );
        const resizedRightFrame = requirePresent(
          mounted.host.querySelector<HTMLElement>(
            '.sc-editor-rail[data-side="right"] .sc-editor-rail-frame',
          ),
        );
        expect(Math.round(resizedRightFrame.getBoundingClientRect().width)).toBe(90);
        expect(resizedRightSlot.getBoundingClientRect().width).toBeGreaterThanOrEqual(
          resizedRightFrame.getBoundingClientRect().width,
        );

        const resizedMatrix = [
          { label: `${mode} 320x640 @ 200%`, w: 320, h: 640, minWs: 380, compact: true },
          { label: `${mode} 390x844 @ 200%`, w: 390, h: 844, minWs: 600, compact: true },
          { label: `${mode} 640x480 @ 200%`, w: 640, h: 480, minWs: 300, compact: true },
          { label: `${mode} 1024x800 @ 200%`, w: 1024, h: 800, minWs: 650, compact: true },
          { label: `${mode} 1280x900 @ 200%`, w: 1280, h: 900, minWs: 760, compact: true },
        ] as const;

        for (const entry of resizedMatrix) {
          await page.viewport(entry.w, entry.h);
          await nextFrame();
          await nextFrame();
          assertShellGeometry(mounted.host, {
            label: entry.label,
            viewportWidth: entry.w,
            viewportHeight: entry.h,
            minWorkspaceHeight: entry.minWs,
            expectCompactTouchTargets: entry.compact,
          });
        }
      } finally {
        mounted.unmount();
      }
    },
  );

  it("keeps host utility, undo, preview, publish, and rail toolbar/menu keyboard and touch reachable at 390px, 1024px@200%, and 320px@200%", async () => {
    await page.viewport(390, 844);
    const mounted = await mountEntry({ mode: "page" });

    try {
      // Type into the editor so Undo becomes enabled
      const editorEl = requirePresent(mounted.host.querySelector<HTMLElement>(".ProseMirror"));
      await userEvent.click(editorEl);
      await userEvent.type(editorEl, "Shell reachability check");
      await waitForCondition(
        () =>
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')?.disabled ===
          false,
        "Undo button enabled after edit",
      );

      for (const scenario of [
        { label: "390x844 @ 100%", w: 390, h: 844, font: "" },
        { label: "640x480 @ 100%", w: 640, h: 480, font: "" },
        { label: "1024x800 @ 200%", w: 1024, h: 800, font: "200%" },
        { label: "320x640 @ 200%", w: 320, h: 640, font: "200%" },
      ] as const) {
        document.documentElement.style.fontSize = scenario.font;
        await page.viewport(scenario.w, scenario.h);
        await nextFrame();
        await nextFrame();

        // 1. Host utility save button reachable by hit-test and keyboard activation
        const saveBtn = requirePresent(
          Array.from(
            mounted.host.querySelectorAll<HTMLButtonElement>(".sc-editor-header button"),
          ).find((btn) => btn.textContent?.trim() === "Save educator artifact"),
        );
        assertHitTargetReachable(saveBtn, `${scenario.label} host utility save`);
        const priorSaves = mounted.saved.length;
        saveBtn.focus();
        expect(document.activeElement).toBe(saveBtn);
        await userEvent.keyboard("{Enter}");
        await waitForCondition(
          () => mounted.saved.length > priorSaves,
          `${scenario.label} keyboard save completed`,
        );

        // 2. Left rail Undo button reachable (scrolling rail if needed)
        const undoBtn = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Undo"]'),
        );
        undoBtn.scrollIntoView({ block: "nearest" });
        await nextFrame();
        assertHitTargetReachable(undoBtn, `${scenario.label} Undo rail tool`);

        // 3. Right rail BlockStrip category trigger reachable and opens menu within viewport without overflow
        const categoryTrigger = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>("[data-block-strip-category-trigger]"),
        );
        categoryTrigger.scrollIntoView({ block: "nearest" });
        await nextFrame();
        assertHitTargetReachable(categoryTrigger, `${scenario.label} right rail menu trigger`);

        categoryTrigger.focus();
        expect(document.activeElement).toBe(categoryTrigger);
        await userEvent.keyboard("{Enter}");
        await waitForCondition(
          () => document.querySelector(".sc-block-strip-popover") !== null,
          `${scenario.label} block strip menu opened`,
        );
        await nextFrame();

        const popover = requirePresent(
          document.querySelector<HTMLElement>(".sc-block-strip-popover"),
        );
        const popoverRect = popover.getBoundingClientRect();
        expect(popoverRect.left, `${scenario.label} popover left >= 0`).toBeGreaterThanOrEqual(-1);
        expect(
          popoverRect.right,
          `${scenario.label} popover right <= viewport`,
        ).toBeLessThanOrEqual(scenario.w + 1);
        expect(
          document.documentElement.scrollWidth,
          `${scenario.label} document overflow with rail menu open`,
        ).toBeLessThanOrEqual(document.documentElement.clientWidth + 1);

        const firstMenuItem = requirePresent(
          popover.querySelector<HTMLButtonElement>(".sc-block-strip-row"),
        );
        expect(firstMenuItem).not.toBeNull();
        assertHitTargetReachable(firstMenuItem, `${scenario.label} block strip menu row`);

        await userEvent.keyboard("{Escape}");
        await waitForCondition(
          () => document.querySelector(".sc-block-strip-popover") === null,
          `${scenario.label} block strip menu closed`,
        );

        // 4. Preview toggle reachable and enters/exits without overflow
        const previewBtn = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Switch to preview"]'),
        );
        assertHitTargetReachable(previewBtn, `${scenario.label} Preview button`);
        previewBtn.focus();
        expect(document.activeElement).toBe(previewBtn);
        await userEvent.keyboard("{Enter}");
        await waitForCondition(
          () =>
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Switch to editing"]',
            ) !== null,
          `${scenario.label} entered preview`,
        );
        await nextFrame();
        expect(
          document.documentElement.scrollWidth,
          `${scenario.label} preview document overflow`,
        ).toBeLessThanOrEqual(document.documentElement.clientWidth + 1);

        const editBtn = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Switch to editing"]'),
        );
        assertHitTargetReachable(editBtn, `${scenario.label} Edit button`);
        editBtn.focus();
        await userEvent.keyboard("{Enter}");
        await waitForCondition(
          () =>
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Switch to preview"]',
            ) !== null,
          `${scenario.label} returned to editing`,
        );

        // 5. Publish button reachable
        const publishBtn = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(".sc-app-publish-action"),
        );
        assertHitTargetReachable(publishBtn, `${scenario.label} Publish button`);
      }

      // Exercise actual Undo and Publish execution via keyboard
      document.documentElement.style.fontSize = "200%";
      await page.viewport(1024, 800);
      await nextFrame();

      const undoBtn = requirePresent(
        mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Undo"]'),
      );
      undoBtn.focus();
      await userEvent.keyboard("{Enter}");
      await waitForCondition(
        () => !editorEl.textContent?.includes("Shell reachability check"),
        "keyboard Undo reverted typed text",
      );

      const saveBtn = requirePresent(
        Array.from(
          mounted.host.querySelectorAll<HTMLButtonElement>(".sc-editor-header button"),
        ).find((btn) => btn.textContent?.trim() === "Save educator artifact"),
      );
      await userEvent.click(saveBtn);
      await waitForCondition(
        () =>
          mounted.host
            .querySelector<HTMLButtonElement>(".sc-app-publish-action")
            ?.getAttribute("aria-disabled") === "false",
        "Publish enabled after save",
      );

      const publishBtn = requirePresent(
        mounted.host.querySelector<HTMLButtonElement>(".sc-app-publish-action"),
      );
      publishBtn.focus();
      expect(document.activeElement).toBe(publishBtn);
      await userEvent.keyboard("{Enter}");
      await waitForCondition(
        () => mounted.published.length === 1,
        "keyboard Publish triggered publication",
      );
    } finally {
      mounted.unmount();
    }
  });

  it("keeps the slide layout preview and Add action usable in a narrow workspace", async () => {
    await page.viewport(420, 768);
    const mounted = await mountEntry({ mode: "slideshow", scrollModel: "contained" });
    try {
      const opener = requirePresent(
        mounted.host.querySelector<HTMLButtonElement>('[aria-label="Add slide after slide 1"]'),
      );
      await userEvent.click(opener);
      const choice = requirePresent(
        document.querySelector<HTMLInputElement>('input[value="slide-image-cover"]'),
      );
      await userEvent.click(requirePresent(choice.closest("label")));
      const stage = requirePresent(
        document.querySelector<HTMLElement>(
          '[data-preview-context="stage"][data-surface-template-preview="slide-image-cover"]',
        ),
      );
      await document.fonts.ready;
      for (const [width, height] of [
        [420, 768],
        [320, 480],
        [1024, 768],
      ] as const) {
        await page.viewport(width, height);
        await nextFrame();
        await nextFrame();
        const canvas = requirePresent(
          stage.querySelector<HTMLElement>(".sc-surface-template-picker-preview-canvas"),
        );
        const bounds = canvas.getBoundingClientRect();
        // Desktop shares the dialog with the choice rail. Narrow screens stack it above the canvas.
        expect(bounds.width).toBeGreaterThan(width <= 768 ? width / 2 : 320);
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(width);
        expect(bounds.height).toBeCloseTo((bounds.width * 9) / 16, 0);
        const tracks = canvas.querySelectorAll(
          ":scope > .sc-surface-template-picker-preview-stack > .sc-surface-template-picker-preview-track",
        );
        const first = requirePresent(tracks[0]).getBoundingClientRect();
        const second = requirePresent(tracks[1]).getBoundingClientRect();
        expect(second.width).toBeGreaterThan(0);
        expect(first.width / second.width).toBeCloseTo(2, 1);
        const add = requirePresent(
          document.querySelector<HTMLButtonElement>('[aria-label="Add Image cover slide"]'),
        );
        add.scrollIntoView({ block: "nearest" });
        await nextFrame();
        assertHitTargetReachable(add, "Add Image cover slide");
      }
    } finally {
      mounted.unmount();
    }
  });

  it("keeps Slideshow shell actions, preview, and rail menu reachable at 390px, 640px, and 1024px@200% plus contained scrollModel", async () => {
    await page.viewport(640, 480);
    const mounted = await mountEntry({ mode: "slideshow", scrollModel: "contained" });

    try {
      for (const scenario of [
        { label: "contained slideshow 390x844 @ 100%", w: 390, h: 844, font: "", minWs: 650 },
        { label: "contained slideshow 640x480 @ 100%", w: 640, h: 480, font: "", minWs: 350 },
        { label: "contained slideshow 1024x800 @ 200%", w: 1024, h: 800, font: "200%", minWs: 650 },
      ] as const) {
        document.documentElement.style.fontSize = scenario.font;
        await page.viewport(scenario.w, scenario.h);
        await nextFrame();
        await nextFrame();
        assertShellGeometry(mounted.host, {
          label: scenario.label,
          viewportWidth: scenario.w,
          viewportHeight: scenario.h,
          minWorkspaceHeight: scenario.minWs,
          expectCompactTouchTargets: true,
        });

        const categoryTrigger = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>("[data-block-strip-category-trigger]"),
        );
        categoryTrigger.scrollIntoView({ block: "nearest" });
        await nextFrame();
        assertHitTargetReachable(categoryTrigger, `${scenario.label} right rail trigger`);
        categoryTrigger.focus();
        await userEvent.keyboard("{Enter}");
        await waitForCondition(
          () => document.querySelector(".sc-block-strip-popover") !== null,
          `${scenario.label} right rail popover opened`,
        );
        const popover = requirePresent(
          document.querySelector<HTMLElement>(".sc-block-strip-popover"),
        );
        const popoverRect = popover.getBoundingClientRect();
        expect(popoverRect.left).toBeGreaterThanOrEqual(-1);
        expect(popoverRect.right).toBeLessThanOrEqual(scenario.w + 1);
        await userEvent.keyboard("{Escape}");
        await waitForCondition(
          () => document.querySelector(".sc-block-strip-popover") === null,
          `${scenario.label} right rail popover closed`,
        );
      }

      const previewBtn = requirePresent(
        mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Switch to preview"]'),
      );
      assertHitTargetReachable(previewBtn, "contained slideshow 1024px@200% Preview");
      previewBtn.focus();
      await userEvent.keyboard("{Enter}");
      await waitForCondition(
        () =>
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="Switch to editing"]',
          ) !== null,
        "slideshow entered preview at 1024px@200%",
      );
      await nextFrame();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth + 1,
      );
    } finally {
      mounted.unmount();
    }
  });

  it("keeps the document title editor visible, keyboard-focusable, and saveable across narrow and 200% text resize without losing focus or value on resize", async () => {
    await page.viewport(1280, 900);
    const mounted = await mountEntry({ mode: "page" });

    try {
      const titleInput = requirePresent(
        mounted.host.querySelector<HTMLInputElement>("#scaffold-document-title"),
      );
      expect(titleInput).not.toBeNull();

      for (const scenario of [
        { label: "320x640 @ 100%", w: 320, h: 640, font: "", nextTitle: "Mobile Flow 320" },
        { label: "390x844 @ 100%", w: 390, h: 844, font: "", nextTitle: "Phone Flow 390" },
        { label: "640x480 @ 100%", w: 640, h: 480, font: "", nextTitle: "Tablet Flow 640" },
        { label: "1024x800 @ 200%", w: 1024, h: 800, font: "200%", nextTitle: "Zoomed 1024" },
        { label: "320x640 @ 200%", w: 320, h: 640, font: "200%", nextTitle: "Zoomed 320" },
      ] as const) {
        document.documentElement.style.fontSize = scenario.font;
        await page.viewport(scenario.w, scenario.h);
        await nextFrame();
        await nextFrame();

        expect(
          getComputedStyle(titleInput).display,
          `${scenario.label} title must remain visible`,
        ).not.toBe("none");
        assertHitTargetReachable(titleInput, `${scenario.label} document title`);

        const headerRect = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-editor-header"),
        ).getBoundingClientRect();
        const titleRect = titleInput.getBoundingClientRect();
        expect(titleRect.width, `${scenario.label} title readable width`).toBeGreaterThanOrEqual(
          100,
        );
        expect(titleRect.right, `${scenario.label} title unclipped`).toBeLessThanOrEqual(
          headerRect.right + 1,
        );

        // Keyboard focus and edit title.
        titleInput.focus();
        expect(document.activeElement).toBe(titleInput);
        expect(titleInput.matches(":focus-visible")).toBe(true);
        expect(getComputedStyle(titleInput).outlineStyle).not.toBe("none");

        await userEvent.clear(titleInput);
        await userEvent.type(titleInput, scenario.nextTitle);
        expect(titleInput.value).toBe(scenario.nextTitle);

        // Resize while focused to ensure focus and unsaved title draft stay intact.
        await page.viewport(scenario.w === 320 ? 390 : 320, scenario.h);
        await nextFrame();
        expect(document.activeElement).toBe(titleInput);
        expect(titleInput.value).toBe(scenario.nextTitle);
        await page.viewport(scenario.w, scenario.h);
        await nextFrame();

        // Save via host utility button and confirm persisted artifact title matches.
        const priorSaves = mounted.saved.length;
        const saveBtn = requirePresent(
          Array.from(
            mounted.host.querySelectorAll<HTMLButtonElement>(".sc-editor-header button"),
          ).find((btn) => btn.textContent?.trim() === "Save educator artifact"),
        );
        await userEvent.click(saveBtn);
        await waitForCondition(
          () => mounted.saved.length > priorSaves,
          `${scenario.label} saved edited title`,
        );
        expect(mounted.saved.at(-1)?.title).toBe(scenario.nextTitle);
        expect(
          document.documentElement.scrollWidth,
          `${scenario.label} no horizontal overflow`,
        ).toBeLessThanOrEqual(document.documentElement.clientWidth + 1);
      }
    } finally {
      mounted.unmount();
    }
  });

  it.each([
    { mode: "page", scrollModel: "page" },
    { mode: "page", scrollModel: "contained" },
    { mode: "slideshow", scrollModel: "page" },
    { mode: "slideshow", scrollModel: "contained" },
  ] as const)(
    "adapts Outline and Agent docks cleanly in $mode ($scrollModel) across 320/390/640/1024/1280 at 100% and 200% text resize",
    async ({ mode, scrollModel }) => {
      await page.viewport(1280, 900);
      const mounted = await mountEntry({ mode, scrollModel });

      try {
        const assertDockHealthy = (
          dockTestId: "authoring-outline-dock" | "authoring-agent-dock",
          closeLabel: "Close Document Outline" | "Close Scaffold Agent",
          scenario: { readonly label: string; readonly w: number; readonly h: number },
          expectedPresentation: "inline" | "overlay",
        ) => {
          const docEl = document.documentElement;
          const shell = requirePresent(mounted.host.querySelector<HTMLElement>(".sc-editor-shell"));
          const stage = requirePresent(mounted.host.querySelector<HTMLElement>(".sc-editor-stage"));
          const dock = requirePresent(
            mounted.host.querySelector<HTMLElement>(`[data-testid="${dockTestId}"]`),
          );
          const slot = requirePresent(dock.closest<HTMLElement>(".sc-editor-dock-slot"));
          const closeBtn = requirePresent(
            dock.querySelector<HTMLButtonElement>(`button[aria-label="${closeLabel}"]`),
          );

          expect(slot.dataset["presentation"], `${scenario.label} ${dockTestId} presentation`).toBe(
            expectedPresentation,
          );
          expect(
            docEl.scrollWidth,
            `${scenario.label} ${dockTestId} doc overflow`,
          ).toBeLessThanOrEqual(docEl.clientWidth + 1);
          expect(
            shell.scrollWidth,
            `${scenario.label} ${dockTestId} shell overflow`,
          ).toBeLessThanOrEqual(shell.clientWidth + 1);
          expect(
            dock.scrollWidth,
            `${scenario.label} ${dockTestId} dock overflow`,
          ).toBeLessThanOrEqual(dock.clientWidth + 2);

          const dockRect = dock.getBoundingClientRect();
          const stageRect = stage.getBoundingClientRect();
          expect(dockRect.left, `${scenario.label} ${dockTestId} left >= 0`).toBeGreaterThanOrEqual(
            -1,
          );
          expect(
            dockRect.right,
            `${scenario.label} ${dockTestId} right <= viewport`,
          ).toBeLessThanOrEqual(scenario.w + 1);
          expect(
            dockRect.width,
            `${scenario.label} ${dockTestId} readable width`,
          ).toBeGreaterThanOrEqual(260);
          expect(
            stageRect.width,
            `${scenario.label} ${dockTestId} stage usable`,
          ).toBeGreaterThanOrEqual(180);

          assertHitTargetReachable(closeBtn, `${scenario.label} ${closeLabel}`);

          const editorDom = requirePresent(mounted.host.querySelector<HTMLElement>(".ProseMirror"));
          const leftRailSlot = requirePresent(
            mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
          );

          if (expectedPresentation === "overlay") {
            expect(
              editorDom.closest("[inert]"),
              `${scenario.label} ${dockTestId} editor background inert`,
            ).not.toBeNull();
            expect(
              leftRailSlot.closest("[inert]"),
              `${scenario.label} ${dockTestId} rail background inert`,
            ).not.toBeNull();
            expect(
              mounted.host.querySelector('[data-testid="editor-dock-backdrop"]'),
              `${scenario.label} ${dockTestId} backdrop`,
            ).not.toBeNull();
            // Header controls remain reachable (not trapped behind modal backdrop).
            const otherToggleLabel =
              dockTestId === "authoring-outline-dock"
                ? "Show Scaffold Agent"
                : "Show Document Outline";
            const otherToggle = requirePresent(
              mounted.host.querySelector<HTMLButtonElement>(
                `button[aria-label="${otherToggleLabel}"]`,
              ),
            );
            assertHitTargetReachable(otherToggle, `${scenario.label} header switch button`);
          } else {
            expect(
              editorDom.closest("[inert]"),
              `${scenario.label} ${dockTestId} editor background active`,
            ).toBeNull();
            expect(
              leftRailSlot.closest("[inert]"),
              `${scenario.label} ${dockTestId} rail background active`,
            ).toBeNull();
          }
        };

        const scenarios = [
          {
            label: `${mode}/${scrollModel} 320x640 @ 100%`,
            w: 320,
            h: 640,
            font: "",
            outlineMode: "overlay" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 390x844 @ 100%`,
            w: 390,
            h: 844,
            font: "",
            outlineMode: "overlay" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 640x480 @ 100%`,
            w: 640,
            h: 480,
            font: "",
            outlineMode: "inline" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 1024x800 @ 100%`,
            w: 1024,
            h: 800,
            font: "",
            outlineMode: "inline" as const,
            agentMode: "inline" as const,
            allowBoth: true,
          },
          {
            label: `${mode}/${scrollModel} 1280x900 @ 100%`,
            w: 1280,
            h: 900,
            font: "",
            outlineMode: "inline" as const,
            agentMode: "inline" as const,
            allowBoth: true,
          },
          {
            label: `${mode}/${scrollModel} 320x640 @ 200%`,
            w: 320,
            h: 640,
            font: "200%",
            outlineMode: "overlay" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 390x844 @ 200%`,
            w: 390,
            h: 844,
            font: "200%",
            outlineMode: "overlay" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 640x480 @ 200%`,
            w: 640,
            h: 480,
            font: "200%",
            outlineMode: "overlay" as const,
            agentMode: "overlay" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 1024x800 @ 200%`,
            w: 1024,
            h: 800,
            font: "200%",
            outlineMode: "inline" as const,
            agentMode: "inline" as const,
            allowBoth: false,
          },
          {
            label: `${mode}/${scrollModel} 1280x900 @ 200%`,
            w: 1280,
            h: 900,
            font: "200%",
            outlineMode: "inline" as const,
            agentMode: "inline" as const,
            allowBoth: true,
          },
        ];

        for (const s of scenarios) {
          document.documentElement.style.fontSize = s.font;
          await page.viewport(s.w, s.h);
          await nextFrame();
          await nextFrame();

          // 1. Open Outline
          const showOutline = requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Document Outline"]',
            ),
          );
          await userEvent.click(showOutline);
          await waitForCondition(
            () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') !== null,
            `${s.label} outline opened`,
          );
          await nextFrame();
          assertDockHealthy("authoring-outline-dock", "Close Document Outline", s, s.outlineMode);

          if (s.outlineMode === "overlay") {
            const outlineDock = requirePresent(
              mounted.host.querySelector<HTMLElement>('[data-testid="authoring-outline-dock"]'),
            );
            expect(
              outlineDock.contains(document.activeElement),
              `${s.label} focus moved into overlay outline`,
            ).toBe(true);
          }

          // 2. Open Agent while Outline is open (switches when both don't fit, keeps both when allowed)
          const showAgent = requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Scaffold Agent"]',
            ),
          );
          await userEvent.click(showAgent);
          await waitForCondition(
            () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
            `${s.label} agent opened`,
          );
          await nextFrame();

          if (s.allowBoth) {
            expect(
              mounted.host.querySelector('[data-testid="authoring-outline-dock"]'),
              `${s.label} keeps outline open alongside agent`,
            ).not.toBeNull();
            assertDockHealthy("authoring-outline-dock", "Close Document Outline", s, "inline");
            assertDockHealthy("authoring-agent-dock", "Close Scaffold Agent", s, "inline");

            // Close Outline via its close button and verify Agent remains open
            await userEvent.click(
              requirePresent(
                mounted.host.querySelector<HTMLButtonElement>(
                  'button[aria-label="Close Document Outline"]',
                ),
              ),
            );
            await waitForCondition(
              () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') === null,
              `${s.label} outline closed`,
            );
            await nextFrame();
            expect(
              document.activeElement?.getAttribute("aria-label"),
              `${s.label} focus returned to outline toggle`,
            ).toBe("Show Document Outline");
          } else {
            expect(
              mounted.host.querySelector('[data-testid="authoring-outline-dock"]'),
              `${s.label} switched cleanly from outline to agent`,
            ).toBeNull();
            assertDockHealthy("authoring-agent-dock", "Close Scaffold Agent", s, s.agentMode);
          }

          // 3. Close Agent (via Escape in overlay mode, or Close button in inline mode) and verify focus returns
          if (s.agentMode === "overlay") {
            await userEvent.keyboard("{Escape}");
          } else {
            await userEvent.click(
              requirePresent(
                mounted.host.querySelector<HTMLButtonElement>(
                  'button[aria-label="Close Scaffold Agent"]',
                ),
              ),
            );
          }
          await waitForCondition(
            () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') === null,
            `${s.label} agent closed`,
          );
          await nextFrame();
          await nextFrame();
          expect(
            document.activeElement?.getAttribute("aria-label"),
            `${s.label} focus returned to agent toggle`,
          ).toBe("Show Scaffold Agent");
          expect(
            requirePresent(mounted.host.querySelector<HTMLElement>(".ProseMirror")).closest(
              "[inert]",
            ),
            `${s.label} editor restored after close`,
          ).toBeNull();
        }

        // 4. Desktop with BOTH open -> resize to 1024@200% and 390@100% -> resize back to 1280@100%
        // Verifies zero unmount/data loss, zero overflow, usable stage, and backdrop dismissal!
        document.documentElement.style.fontSize = "";
        await page.viewport(1280, 900);
        await nextFrame();
        await nextFrame();

        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Document Outline"]',
            ),
          ),
        );
        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Scaffold Agent"]',
            ),
          ),
        );
        await waitForCondition(
          () =>
            mounted.host.querySelector('[data-testid="authoring-outline-dock"]') !== null &&
            mounted.host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
          `${mode}/${scrollModel} both docks open on desktop`,
        );

        const outlineBeforeResize = requirePresent(
          mounted.host.querySelector('[data-testid="authoring-outline-dock"]'),
        );
        const agentBeforeResize = requirePresent(
          mounted.host.querySelector('[data-testid="authoring-agent-dock"]'),
        );

        // Resize to 1024 @ 200% with both open
        document.documentElement.style.fontSize = "200%";
        await page.viewport(1024, 800);
        await nextFrame();
        await nextFrame();
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
          document.documentElement.clientWidth + 1,
        );
        expect(
          requirePresent(
            mounted.host.querySelector<HTMLElement>(".sc-editor-stage"),
          ).getBoundingClientRect().width,
        ).toBeGreaterThanOrEqual(180);

        // Resize to 390 @ 100% with both open — also verify title editing keeps focus during resize
        document.documentElement.style.fontSize = "";
        await page.viewport(1280, 900);
        await nextFrame();
        const titleInput = requirePresent(
          mounted.host.querySelector<HTMLInputElement>("#scaffold-document-title"),
        );
        titleInput.focus();
        await userEvent.fill(titleInput, "Long Responsive Course Title That Must Never Overflow");
        expect(document.activeElement).toBe(titleInput);

        const outlineSlot = requirePresent(outlineBeforeResize.closest(".sc-editor-dock-slot"));
        const agentSlot = requirePresent(agentBeforeResize.closest(".sc-editor-dock-slot"));
        const slideCanvas =
          mode === "slideshow"
            ? requirePresent(
                mounted.host.querySelector<HTMLElement>("[data-authoring-slide-scale]"),
              )
            : null;

        const showOutlineSelector = 'button[aria-label="Show Document Outline"]';

        await page.viewport(390, 844);
        await waitForCondition(() => {
          if (
            outlineSlot.getAttribute("data-presentation") !== "overlay" ||
            agentSlot.getAttribute("data-presentation") !== "overlay" ||
            !mounted.host.querySelector(showOutlineSelector)
          ) {
            return false;
          }
          if (!slideCanvas) return true;

          // At 390×844 the slide is width-constrained. The canvas commits its scale
          // separately from the dock presentation after ResizeObserver reports its width.
          const scale = Number.parseFloat(slideCanvas.dataset["authoringSlideScale"] ?? "");
          const renderedWidth = scale * SLIDESHOW_CANVAS_METRICS.intrinsicWidth;
          return Math.abs(renderedWidth - slideCanvas.getBoundingClientRect().width) < 1;
        }, `${mode}/${scrollModel} overlay docks and canvas layout committed at 390px`);
        expect(document.activeElement).toBe(titleInput);
        expect(titleInput.value).toBe("Long Responsive Course Title That Must Never Overflow");
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
          document.documentElement.clientWidth + 1,
        );
        expect(
          requirePresent(
            mounted.host.querySelector<HTMLElement>(".sc-editor-stage"),
          ).getBoundingClientRect().width,
        ).toBeGreaterThanOrEqual(180);

        // Clicking hidden Outline toggle promotes Outline without unmounting Agent
        const hiddenOutlineToggle = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(showOutlineSelector),
        );
        expect(hiddenOutlineToggle).not.toBeNull();
        expect(hiddenOutlineToggle.getAttribute("aria-pressed")).toBe("false");
        await userEvent.click(hiddenOutlineToggle);
        await nextFrame();
        expect(
          mounted.host
            .querySelector('[data-testid="authoring-outline-dock"]')
            ?.closest<HTMLElement>(".sc-editor-dock-slot")?.dataset["overlayHidden"],
        ).toBeUndefined();
        expect(
          mounted.host
            .querySelector<HTMLButtonElement>('button[aria-label="Hide Document Outline"]')
            ?.getAttribute("aria-pressed"),
        ).toBe("true");
        expect(
          mounted.host
            .querySelector<HTMLButtonElement>('button[aria-label="Show Scaffold Agent"]')
            ?.getAttribute("aria-pressed"),
        ).toBe("false");

        // Resize back to 1280 @ 100%: exact same dock DOM nodes preserved (no unmount/data loss)
        await page.viewport(1280, 900);
        await nextFrame();
        await nextFrame();
        expect(mounted.host.querySelector('[data-testid="authoring-outline-dock"]')).toBe(
          outlineBeforeResize,
        );
        expect(mounted.host.querySelector('[data-testid="authoring-agent-dock"]')).toBe(
          agentBeforeResize,
        );
        expect(
          requirePresent(mounted.host.querySelector<HTMLElement>(".ProseMirror")).closest(
            "[inert]",
          ),
        ).toBeNull();

        // Close Outline & Agent, then verify backdrop click dismissal and keyboard Tab isolation at 640px@100% (Agent overlay)
        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Close Document Outline"]',
            ),
          ),
        );
        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Close Scaffold Agent"]',
            ),
          ),
        );
        await page.viewport(640, 480);
        await nextFrame();
        await nextFrame();

        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Scaffold Agent"]',
            ),
          ),
        );
        await waitForCondition(
          () => mounted.host.querySelector('[data-testid="editor-dock-backdrop"]') !== null,
          `${mode}/${scrollModel} 640px agent overlay backdrop`,
        );
        await nextFrame();

        // Tabbing repeatedly while overlay is open must never focus anything inside the inert stage/rails
        const centreEl = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-editor-centre"),
        );
        for (let step = 0; step < 6; step += 1) {
          await userEvent.keyboard("{Tab}");
          expect(
            centreEl.contains(document.activeElement),
            `${mode}/${scrollModel} tab step ${step} stays out of inert centre`,
          ).toBe(false);
        }

        // Click backdrop to dismiss overlay
        const backdrop = requirePresent(
          mounted.host.querySelector<HTMLElement>('[data-testid="editor-dock-backdrop"]'),
        );
        backdrop.click();
        await waitForCondition(
          () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') === null,
          `${mode}/${scrollModel} backdrop dismissed agent overlay`,
        );
        await nextFrame();
        expect(
          requirePresent(mounted.host.querySelector<HTMLElement>(".ProseMirror")).closest(
            "[inert]",
          ),
        ).toBeNull();
      } finally {
        mounted.unmount();
      }
    },
  );

  it.each(["page", "slideshow"] as const)(
    "opens a real nested Settings Sheet from overlay Outline in %s mode with full reachability and cleans up isolation without leaking aria-hidden across close, resize, and unmount",
    async (mode) => {
      await page.viewport(390, 844);
      const mounted = await mountEntry({ mode });

      try {
        // Open Document Outline in overlay mode at 390px
        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Document Outline"]',
            ),
          ),
        );
        await waitForCondition(
          () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') !== null,
          `${mode} overlay outline opened`,
        );

        const settingsButtonSelector =
          mode === "page"
            ? 'button[aria-label="Open settings for Page"]'
            : 'button[aria-label^="Open settings for "]';
        await waitForCondition(
          () => mounted.host.querySelector(settingsButtonSelector) !== null,
          `${mode} surface settings button mounted in outline`,
        );

        const openSettingsBtn = requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(settingsButtonSelector),
        );
        await userEvent.click(openSettingsBtn);

        await waitForCondition(() => {
          const currentSheet = document.querySelector<HTMLElement>(".sc-app-sheet-content");
          return currentSheet !== null && getComputedStyle(currentSheet).transform === "none";
        }, `${mode} surface settings sheet settled`);
        await nextFrame();

        const sheet = requirePresent(document.querySelector<HTMLElement>(".sc-app-sheet-content"));
        const closeSheetBtn = requirePresent(
          sheet.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]'),
        );
        const editorChrome = requirePresent(
          mounted.host.querySelector<HTMLElement>(".sc-authoring-chrome-root"),
        );
        const leftRailSlot = requirePresent(
          mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
        );
        const rightRailSlot = requirePresent(
          mounted.host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="right"]'),
        );

        // Sheet is not inert, focus is inside sheet, and Close settings button is pointer-reachable.
        expect(sheet.closest("[inert]")).toBeNull();
        expect(sheet.contains(document.activeElement)).toBe(true);
        assertHitTargetReachable(closeSheetBtn, `${mode} settings sheet close button`);

        // Tab stays inside the nested Settings Sheet.
        await userEvent.keyboard("{Tab}");
        expect(sheet.contains(document.activeElement)).toBe(true);

        // Escape closes ONLY the Settings Sheet, NOT the overlay Outline, and returns focus to opener.
        await userEvent.keyboard("{Escape}");
        await waitForCondition(
          () => document.querySelector(".sc-app-sheet-content") === null,
          `${mode} settings sheet closed by Escape`,
        );
        await nextFrame();
        expect(mounted.host.querySelector('[data-testid="authoring-outline-dock"]')).not.toBeNull();
        expect(document.activeElement).toBe(openSettingsBtn);
        expect(editorChrome.closest("[inert]")).not.toBeNull();
        expect(leftRailSlot.closest("[inert]")).not.toBeNull();

        // Open Settings Sheet again, then resize to desktop (1280px): overlay closes while Sheet stays open.
        await userEvent.click(openSettingsBtn);
        await waitForCondition(
          () => document.querySelector<HTMLElement>(".sc-app-sheet-content") !== null,
          `${mode} settings sheet reopened`,
        );
        await page.viewport(1280, 900);
        await nextFrame();
        await nextFrame();

        // Rails are no longer inert or aria-hidden, while Sheet still owns inert on editorChrome.
        expect(leftRailSlot.closest("[inert]")).toBeNull();
        expect(rightRailSlot.closest("[inert]")).toBeNull();
        expect(leftRailSlot.getAttribute("aria-hidden")).toBeNull();
        expect(rightRailSlot.getAttribute("aria-hidden")).toBeNull();
        expect(editorChrome.closest("[inert]")).not.toBeNull();
        expect(editorChrome.getAttribute("aria-hidden")).toBeNull();

        // Close Settings Sheet on desktop: editorChrome is restored with zero leaked inert or aria-hidden.
        await userEvent.click(
          requirePresent(
            document.querySelector<HTMLButtonElement>(
              '.sc-app-sheet-content button[aria-label="Close settings"]',
            ),
          ),
        );
        await waitForCondition(
          () => document.querySelector(".sc-app-sheet-content") === null,
          `${mode} settings sheet closed on desktop`,
        );
        await nextFrame();
        expect(editorChrome.closest("[inert]")).toBeNull();
        expect(editorChrome.getAttribute("aria-hidden")).toBeNull();
        expect(leftRailSlot.getAttribute("aria-hidden")).toBeNull();
        expect(rightRailSlot.getAttribute("aria-hidden")).toBeNull();

        // Re-enter 390px overlay, close Outline, and confirm zero leaked inert or aria-hidden on close.
        await page.viewport(390, 844);
        await nextFrame();
        await nextFrame();
        expect(editorChrome.closest("[inert]")).not.toBeNull();
        expect(leftRailSlot.closest("[inert]")).not.toBeNull();

        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Close Document Outline"]',
            ),
          ),
        );
        await waitForCondition(
          () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') === null,
          `${mode} overlay outline closed at 390px`,
        );
        await nextFrame();
        expect(editorChrome.closest("[inert]")).toBeNull();
        expect(editorChrome.getAttribute("aria-hidden")).toBeNull();
        expect(leftRailSlot.closest("[inert]")).toBeNull();
        expect(leftRailSlot.getAttribute("aria-hidden")).toBeNull();
        expect(rightRailSlot.closest("[inert]")).toBeNull();
        expect(rightRailSlot.getAttribute("aria-hidden")).toBeNull();

        // Reopen overlay Outline and nested Settings Sheet at 390px, then unmount cleanly.
        await userEvent.click(
          requirePresent(
            mounted.host.querySelector<HTMLButtonElement>(
              'button[aria-label="Show Document Outline"]',
            ),
          ),
        );
        await waitForCondition(
          () => mounted.host.querySelector(settingsButtonSelector) !== null,
          `${mode} outline reopened before unmount`,
        );
        await userEvent.click(
          requirePresent(mounted.host.querySelector<HTMLButtonElement>(settingsButtonSelector)),
        );
        await waitForCondition(
          () => document.querySelector<HTMLElement>(".sc-app-sheet-content") !== null,
          `${mode} settings sheet opened before unmount`,
        );
      } finally {
        mounted.unmount();
      }
      expect(document.querySelector(".sc-app-sheet-content")).toBeNull();
    },
  );

  it("cancels SurfaceCard inline rename on Escape without dismissing overlay Outline, restores focus, and lets subsequent Escape dismiss", async () => {
    await page.viewport(390, 844);
    const mounted = await mountEntry({ mode: "page" });

    try {
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="Show Document Outline"]',
          ),
        ),
      );
      await waitForCondition(
        () => mounted.host.querySelector('button[aria-label="More actions for Page"]') !== null,
        "page surface actions button mounted in overlay outline",
      );

      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="More actions for Page"]',
          ),
        ),
      );
      await waitForCondition(
        () =>
          Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).some(
            (item) => item.textContent?.trim() === "Rename Surface",
          ),
        "rename surface menuitem visible",
      );
      const renameMenuItem = requirePresent(
        Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
          (item) => item.textContent?.trim() === "Rename Surface",
        ),
      );
      await userEvent.click(renameMenuItem);

      await waitForCondition(() => {
        const input = mounted.host.querySelector<HTMLInputElement>('input[id^="surface-name-"]');
        return input !== null && document.activeElement === input;
      }, "surface rename input mounted and automatically focused");
      const renameInput = requirePresent(
        mounted.host.querySelector<HTMLInputElement>('input[id^="surface-name-"]'),
      );
      await userEvent.clear(renameInput);
      await userEvent.type(renameInput, "Unsaved Surface Name");

      // First Escape cancels rename ONLY, preserves Outline, and restores focus to card selection button.
      await userEvent.keyboard("{Escape}");
      await waitForCondition(
        () => mounted.host.querySelector('input[id^="surface-name-"]') === null,
        "surface rename cancelled",
      );
      await nextFrame();

      expect(mounted.host.querySelector('[data-testid="authoring-outline-dock"]')).not.toBeNull();
      expect(
        mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Select Surface Page"]'),
      ).not.toBeNull();
      expect(document.activeElement).toBe(
        mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Select Surface Page"]'),
      );

      // Subsequent Escape dismisses the overlay Outline and restores focus to the Outline toggle.
      await userEvent.keyboard("{Escape}");
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') === null,
        "subsequent Escape dismissed overlay outline",
      );
      await nextFrame();
      await nextFrame();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Show Document Outline");
    } finally {
      mounted.unmount();
    }
  });

  it("restores meaningful keyboard focus when closing an overlay at 1024px @ 200% leaves the remaining dock inline without stealing header focus", async () => {
    await page.viewport(1280, 900);
    const mounted = await mountEntry({ mode: "page" });

    try {
      // Open both Outline and Agent on desktop (inline).
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="Show Document Outline"]',
          ),
        ),
      );
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Show Scaffold Agent"]'),
        ),
      );
      await waitForCondition(
        () =>
          mounted.host.querySelector('[data-testid="authoring-outline-dock"]') !== null &&
          mounted.host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
        "both docks open on desktop",
      );

      // Resize to 1024px @ 200%: Agent is active overlay, Outline is mounted & hidden.
      document.documentElement.style.fontSize = "200%";
      await page.viewport(1024, 800);
      await nextFrame();
      await nextFrame();

      const outlineSlot = requirePresent(
        requirePresent(
          mounted.host.querySelector('[data-testid="authoring-outline-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      const agentSlot = requirePresent(
        requirePresent(
          mounted.host.querySelector('[data-testid="authoring-agent-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      expect(agentSlot.dataset["presentation"]).toBe("overlay");
      expect(outlineSlot.dataset["overlayHidden"]).toBe("true");
      expect(
        mounted.host
          .querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("false");

      // Close Agent overlay via Escape: Outline remains inline, and focus restores (not body!).
      await userEvent.keyboard("{Escape}");
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') === null,
        "agent overlay closed at 1024px@200%",
      );
      await nextFrame();
      await nextFrame();

      expect(outlineSlot.dataset["presentation"]).toBe("inline");
      expect(outlineSlot.dataset["overlayHidden"]).toBeUndefined();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Show Scaffold Agent");

      // Verify focus is NOT stolen when editing the document title across resize.
      document.documentElement.style.fontSize = "";
      await page.viewport(1280, 900);
      await nextFrame();
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Show Scaffold Agent"]'),
        ),
      );
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
        "agent reopened on desktop",
      );

      const titleInput = requirePresent(
        mounted.host.querySelector<HTMLInputElement>("#scaffold-document-title"),
      );
      titleInput.focus();
      expect(document.activeElement).toBe(titleInput);

      document.documentElement.style.fontSize = "200%";
      await page.viewport(1024, 800);
      await nextFrame();
      await nextFrame();
      expect(document.activeElement).toBe(titleInput);

      // Dismissing the overlay while editing the document title must NOT steal focus from titleInput.
      await userEvent.keyboard("{Escape}");
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') === null,
        "agent overlay closed while title focused",
      );
      await nextFrame();
      await nextFrame();
      expect(document.activeElement).toBe(titleInput);

      // Symmetric check: promote Outline at 1024px @ 200%, close Outline -> Agent stays inline & focus restores.
      document.documentElement.style.fontSize = "";
      await page.viewport(1280, 900);
      await nextFrame();
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Show Scaffold Agent"]'),
        ),
      );
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
        "agent reopened for symmetric check",
      );
      document.documentElement.style.fontSize = "200%";
      await page.viewport(1024, 800);
      await nextFrame();
      await nextFrame();

      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="Show Document Outline"]',
          ),
        ),
      );
      await nextFrame();
      await userEvent.click(
        requirePresent(
          mounted.host.querySelector<HTMLButtonElement>(
            'button[aria-label="Close Document Outline"]',
          ),
        ),
      );
      await waitForCondition(
        () => mounted.host.querySelector('[data-testid="authoring-outline-dock"]') === null,
        "outline closed leaving agent inline at 1024px@200%",
      );
      await nextFrame();
      await nextFrame();
      const remainingAgentSlot = requirePresent(
        requirePresent(
          mounted.host.querySelector('[data-testid="authoring-agent-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      expect(remainingAgentSlot.dataset["presentation"]).toBe("inline");
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Show Document Outline");
    } finally {
      mounted.unmount();
    }
  });

  it("activates a controlled host Agent opened while Outline is active and derives toggle state from actual visibility", async () => {
    await page.viewport(390, 844);
    const app = createScaffoldApplication();
    const artifact = createArtifact("page");
    const { services } = createServices();

    const host = document.createElement("div");
    host.style.cssText = "width: 100%; min-height: 100vh;";
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);

    let agentOpen = false;
    const renderControlled = (nextOpen: boolean) => {
      agentOpen = nextOpen;
      root.render(
        <ScaffoldAuthoringEntry
          application={app}
          artifact={artifact}
          services={services}
          agentOpen={agentOpen}
          onAgentOpenChange={(open) => {
            renderControlled(open);
          }}
        />,
      );
    };

    try {
      renderControlled(false);
      await waitForCondition(
        () =>
          host.querySelector(".sc-editor-shell") !== null &&
          host.querySelector(".ProseMirror") !== null,
        "controlled entry mounted",
      );

      // 1. User opens Outline at 390px (Outline is active overlay).
      await userEvent.click(
        requirePresent(
          host.querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]'),
        ),
      );
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-outline-dock"]') !== null,
        "outline opened in controlled host",
      );
      await nextFrame();

      // 2. Controlled host externally opens Agent while Outline is active!
      renderControlled(true);
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
        "controlled host opened agent",
      );
      await nextFrame();
      await nextFrame();

      const agentSlot = requirePresent(
        requirePresent(
          host.querySelector('[data-testid="authoring-agent-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      const outlineSlot = requirePresent(
        requirePresent(
          host.querySelector('[data-testid="authoring-outline-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );

      // Agent must be the visible active overlay; Outline is hidden with Show / aria-pressed="false".
      expect(agentSlot.dataset["presentation"]).toBe("overlay");
      expect(agentSlot.dataset["overlayHidden"]).toBeUndefined();
      expect(outlineSlot.dataset["overlayHidden"]).toBe("true");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Hide Scaffold Agent"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("false");

      // 3. Clicking Show Document Outline promotes Outline without unmounting Agent.
      await userEvent.click(
        requirePresent(
          host.querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]'),
        ),
      );
      await nextFrame();
      expect(outlineSlot.dataset["overlayHidden"]).toBeUndefined();
      expect(agentSlot.dataset["overlayHidden"]).toBe("true");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Hide Document Outline"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Show Scaffold Agent"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("false");

      // 4. Closing Outline surfaces Agent overlay cleanly.
      await userEvent.click(
        requirePresent(
          host.querySelector<HTMLButtonElement>('button[aria-label="Close Document Outline"]'),
        ),
      );
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-outline-dock"]') === null,
        "outline closed in controlled host",
      );
      await nextFrame();
      expect(agentSlot.dataset["overlayHidden"]).toBeUndefined();
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Hide Scaffold Agent"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true");

      // 5. At 1024px @ 200%, Outline starts inline and controlled host opening Agent promotes Agent visibly.
      renderControlled(false);
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-agent-dock"]') === null,
        "controlled host closed agent",
      );
      document.documentElement.style.fontSize = "200%";
      await page.viewport(1024, 800);
      await nextFrame();
      await nextFrame();

      await userEvent.click(
        requirePresent(
          host.querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]'),
        ),
      );
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-outline-dock"]') !== null,
        "outline opened inline at 1024px@200%",
      );
      await nextFrame();
      expect(
        requirePresent(
          requirePresent(
            host.querySelector('[data-testid="authoring-outline-dock"]'),
          ).closest<HTMLElement>(".sc-editor-dock-slot"),
        ).dataset["presentation"],
      ).toBe("inline");

      renderControlled(true);
      await waitForCondition(
        () => host.querySelector('[data-testid="authoring-agent-dock"]') !== null,
        "controlled host opened agent over inline outline at 1024px@200%",
      );
      await nextFrame();
      await nextFrame();
      const zoomedAgentSlot = requirePresent(
        requirePresent(
          host.querySelector('[data-testid="authoring-agent-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      const zoomedOutlineSlot = requirePresent(
        requirePresent(
          host.querySelector('[data-testid="authoring-outline-dock"]'),
        ).closest<HTMLElement>(".sc-editor-dock-slot"),
      );
      expect(zoomedAgentSlot.dataset["presentation"]).toBe("overlay");
      expect(zoomedAgentSlot.dataset["overlayHidden"]).toBeUndefined();
      expect(zoomedOutlineSlot.dataset["overlayHidden"]).toBe("true");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Show Document Outline"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("false");
      expect(
        host
          .querySelector<HTMLButtonElement>('button[aria-label="Hide Scaffold Agent"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("true");
    } finally {
      root.unmount();
      roots = roots.filter((entry) => entry !== root);
      host.remove();
      hosts = hosts.filter((entry) => entry !== host);
    }
  });
});
