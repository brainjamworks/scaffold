import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import "@/styles/globals.css";

import { requirePresent } from "../foundation/testing/require-present";

import {
  mountRuntimeDragHarness,
  type RuntimeDragBrowserHarness,
} from "./tests/runtime-drag-browser-harness";

const mounted: RuntimeDragBrowserHarness[] = [];
let restoreReducedMotion: (() => void) | null = null;
let restoreFullscreen: (() => void) | null = null;

const invalidDropMatrix = [
  { label: "Page", surface: "page" as const, scale: 1 },
  { label: "Slideshow 0.5", surface: "slideshow" as const, scale: 0.5 },
  { label: "Slideshow 0.83", surface: "slideshow" as const, scale: 0.83 },
  { label: "Slideshow 1", surface: "slideshow" as const, scale: 1 },
  { label: "Slideshow 2", surface: "slideshow" as const, scale: 2 },
] as const;

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.dispose();
  restoreReducedMotion?.();
  restoreReducedMotion = null;
  restoreFullscreen?.();
  restoreFullscreen = null;
});

describe("Runtime document accessibility", () => {
  it.each([
    { label: "Page", surface: "page" as const },
    { label: "Slideshow", surface: "slideshow" as const },
  ])(
    "exposes named read-only content and native assessment controls on $label",
    async ({ surface }) => {
      await page.viewport(1024, 768);
      const harness = await mountRuntimeDragHarness({ interaction: "matching", surface });
      mounted.push(harness);

      const runtimeDocument = harness.player.querySelector<HTMLElement>(".ProseMirror");
      expect(runtimeDocument).not.toBeNull();
      expect(page.getByRole("document", { name: "Course content" }).elements()).toContain(
        runtimeDocument,
      );
      expect(runtimeDocument).toHaveAttribute("contenteditable", "false");
      expect(
        page
          .getByRole("textbox")
          .elements()
          .filter((element) => harness.player.contains(element)),
      ).toHaveLength(0);

      const source = matchingSource(harness, "matchitem001");
      expect(page.getByRole("button").elements()).toContain(source);
      source.focus();
      expect(harness.ownerDocument.activeElement).toBe(source);
      source.click();
      await animationFrames(harness, 1);
      matchingPlaceAction(harness, "matchtarg001").click();
      await harness.waitForMatches({ matchitem001: "matchtarg001" }, 1);
    },
  );
});

describe("Sequencing shared drag runtime", () => {
  it.each([
    { label: "Page", surface: "page" as const, scale: 1, targetClientSize: 44 },
    { label: "Slideshow 0.5", surface: "slideshow" as const, scale: 0.5, targetClientSize: 22 },
    { label: "Slideshow 0.8", surface: "slideshow" as const, scale: 0.8, targetClientSize: 35.2 },
    {
      label: "Slideshow 0.83",
      surface: "slideshow" as const,
      scale: 0.83,
      targetClientSize: 36.52,
    },
    { label: "Slideshow 1", surface: "slideshow" as const, scale: 1, targetClientSize: 44 },
    { label: "Slideshow 2", surface: "slideshow" as const, scale: 2, targetClientSize: 88 },
  ])(
    "reorders exactly with hit-tested, scale-safe geometry on $label",
    async ({ surface, scale, targetClientSize }) => {
      await page.viewport(Math.max(1024, Math.ceil(scale * 1024 + 100)), 900);
      const harness = await mountRuntimeDragHarness({ surface, scale });
      mounted.push(harness);

      expect(harness.getEnvironment().status).toBe("ready");
      const clientScale = surface === "slideshow" ? harness.getCanvasRect().width / 1024 : 1;
      expect(clientScale).toBeCloseTo(scale, 2);

      const targets = harness.getTargets();
      const activators = harness.getActivationAreas();
      const handles = harness.getTargets("[data-runtime-sequencing-handle]");
      const before = harness.getResponseOrder();
      expect(targets.map((target) => target.dataset.id)).toEqual(before);
      expect(harness.getResponseRevision()).toBe(0);
      assertActivationGeometry(harness, activators, handles, targetClientSize);

      const sourceRect = requirePresent(targets[0]).getBoundingClientRect();
      const drag = await startPointerDrag(
        harness,
        requirePresent(activators[0]),
        centerOf(requirePresent(targets[2]).getBoundingClientRect()),
        scale === 0.5 ? "touch" : "mouse",
      );

      const placeholder = harness.getPlaceholder();
      expect(placeholder).toBe(targets[0]);
      const checkedPlaceholder = requirePresent(placeholder);
      expect(harness.ownerWindow.getComputedStyle(checkedPlaceholder).visibility).toBe("visible");
      expect(harness.ownerWindow.getComputedStyle(checkedPlaceholder).pointerEvents).toBe("none");
      expect(
        harness.ownerWindow.getComputedStyle(
          requirePresent(
            checkedPlaceholder.querySelector<HTMLElement>(".sc-course-sequencing__item-content"),
          ),
        ).visibility,
      ).toBe("hidden");
      const placeholderHandle = checkedPlaceholder.querySelector<HTMLElement>(
        "[data-runtime-sequencing-handle]",
      );
      expect(placeholderHandle).not.toBeNull();
      expect(
        harness.ownerWindow.getComputedStyle(requirePresent(placeholderHandle)).visibility,
      ).toBe("visible");

      const overlay = requiredOverlay(harness);
      expect(overlay.hasAttribute("inert")).toBe(true);
      expect(overlay.getAttribute("aria-hidden")).not.toBeNull();
      expect(overlay.querySelector("button, [data-runtime-sequencing-handle]")).toBeNull();
      const overlayRect = overlay.getBoundingClientRect();
      expectClose(overlayRect.width, sourceRect.width, 1);
      expectClose(overlayRect.height, sourceRect.height, 1);
      expectClose(overlayRect.left, sourceRect.left, 2);
      const expectedOverlayTop = drag.pointer.y - (drag.start.y - sourceRect.top);
      expectClose(overlayRect.top, expectedOverlayTop, 3);

      const expected = [...before.slice(1), requirePresent(before[0])];
      await finishPointerDrag(harness, drag.pointer, drag.pointerType);
      await harness.waitForResponse(expected, 1);
      await harness.waitForIdle();
      expect(harness.getResponseOrder()).toEqual(expected);
      expect(harness.getResponseRevision()).toBe(1);
      expect(harness.getPlaceholder()).toBeNull();
    },
  );

  it("reorders by keyboard, announces the move, restores focus, and disables motion", async () => {
    await page.viewport(1024, 768);
    restoreReducedMotion = emulateReducedMotionPreference();
    const harness = await mountRuntimeDragHarness({ surface: "page" });
    mounted.push(harness);

    const before = harness.getResponseOrder();
    const source = requirePresent(harness.getActivationAreas()[0]);
    const expectedFirstLabel = sequencingItemLabel(requirePresent(before[0]));
    const expectedHandleLabel = `Reorder ${expectedFirstLabel}, position 1 of 3`;
    expect(source).toHaveAttribute("aria-label", expectedHandleLabel);
    source.focus();
    fireEvent.keyDown(source, { code: "Space", key: " " });
    await animationFrames(harness, 2);
    expect(harness.getPlaceholder()).not.toBeNull();
    expect(requiredOverlay(harness)).not.toBeNull();
    expect(harness.getAnnouncements().join(" ")).toContain(
      `${expectedHandleLabel} moved to position 1.`,
    );

    fireEvent.keyDown(source, { code: "ArrowDown", key: "ArrowDown" });
    await animationFrames(harness, 2);
    expect(harness.getAnnouncements().join(" ")).toContain(
      `${expectedHandleLabel} moved to position 2.`,
    );
    expect(harness.getTargets().every((target) => target.style.transition === "")).toBe(true);

    fireEvent.keyDown(source, { code: "Space", key: " " });
    const expected = [
      requirePresent(before[1]),
      requirePresent(before[0]),
      requirePresent(before[2]),
    ];
    await harness.waitForResponse(expected, 1);
    await harness.waitForIdle();
    expect(harness.getResponseOrder()).toEqual(expected);
    expect(harness.getResponseRevision()).toBe(1);
    expect(harness.getAnnouncements().join(" ")).toContain(`Dropped ${expectedHandleLabel}`);
    expect(harness.ownerDocument.activeElement).toHaveAttribute("data-runtime-sequencing-handle");
  });

  it("cancels an active drag without a response write and restores focus", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({ surface: "page" });
    mounted.push(harness);
    const source = requirePresent(harness.getActivationAreas()[0]);
    const before = harness.getResponseOrder();
    const expectedHandleLabel = `Reorder ${sequencingItemLabel(requirePresent(before[0]))}, position 1 of 3`;
    expect(source).toHaveAttribute("aria-label", expectedHandleLabel);
    source.focus();
    await startPointerDrag(
      harness,
      source,
      centerOf(requirePresent(harness.getTargets()[2]).getBoundingClientRect()),
      "mouse",
    );
    expect(harness.getPlaceholder()).not.toBeNull();
    expect(requiredOverlay(harness)).not.toBeNull();

    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();
    expect(harness.getResponseOrder()).toEqual(before);
    expect(harness.getResponseRevision()).toBe(0);
    expect(harness.ownerDocument.activeElement).toBe(source);
    expect(harness.getAnnouncements().join(" ")).toContain(
      `Cancelled moving ${expectedHandleLabel}.`,
    );
  });

  it.each(invalidDropMatrix)(
    "does not write when a completed drag reaches no target on $label",
    async ({ surface, scale }) => {
      await page.viewport(
        Math.max(1024, Math.ceil(scale * 1024 + 100)),
        Math.max(768, Math.ceil(scale * 576 + 100)),
      );
      const harness = await mountRuntimeDragHarness({ surface, scale });
      mounted.push(harness);
      const source = requirePresent(harness.getActivationAreas()[0]);
      const sourceRect = source.getBoundingClientRect();
      const before = harness.getResponseOrder();
      const drag = await startPointerDrag(
        harness,
        source,
        { x: sourceRect.left + 2, y: sourceRect.top - 16 },
        scale === 0.5 ? "touch" : "mouse",
      );
      expect(harness.getPlaceholder()).not.toBeNull();

      await finishPointerDrag(harness, drag.pointer, drag.pointerType);
      await harness.waitForIdle();
      expect(harness.getResponseOrder()).toEqual(before);
      expect(harness.getResponseRevision()).toBe(0);
    },
  );

  it("fails closed for an unsupported Slideshow transform", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({ surface: "slideshow", scale: 0.5 });
    mounted.push(harness);

    harness.setCanvasTransform("rotate(5deg)");
    await harness.waitForEnvironment("pending");
    expect(harness.getEnvironment().reason).toBe("invalid");
  });

  it("keeps a long Page drag overlay in viewport coordinates while the page scrolls", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({ surface: "page" });
    mounted.push(harness);
    harness.host.style.height = "300px";
    harness.host.style.overflow = "auto";
    harness.player.style.minHeight = "900px";
    await animationFrames(harness, 2);
    expect(harness.host.scrollHeight).toBeGreaterThan(harness.host.clientHeight);

    const before = harness.getResponseOrder();
    const targets = harness.getTargets();
    const source = requirePresent(harness.getActivationAreas()[0]);
    const targetRects = targets.map((target) => target.getBoundingClientRect());
    const drag = await startPointerDrag(
      harness,
      source,
      centerOf(requirePresent(targetRects[1])),
      "mouse",
    );
    const overlayBeforeScroll = requiredOverlay(harness).getBoundingClientRect();
    const overlayHost = harness.getOverlayHost();
    expect(overlayHost).not.toBeNull();
    expect(overlayHost).toHaveClass("sc-course", "sc-course-theme-scaffold-flow-v1");
    expect(overlayHost?.ownerDocument).toBe(harness.ownerDocument);
    expect(
      harness.ownerWindow
        .getComputedStyle(requirePresent(overlayHost))
        .getPropertyValue("--color-background"),
    ).not.toBe("");
    expect(requiredOverlay(harness).ownerDocument).toBe(harness.ownerDocument);
    expect(harness.getEnvironment().positionStrategy).toBe("fixed");
    expect(harness.getCanvas()).toBeNull();

    const initialExpected = [
      requirePresent(before[1]),
      requirePresent(before[0]),
      requirePresent(before[2]),
    ];
    const rowPitch = requirePresent(targetRects[2]).top - requirePresent(targetRects[1]).top;
    expect(rowPitch).toBeGreaterThan(0);

    harness.host.scrollTop = rowPitch;
    harness.host.dispatchEvent(new Event("scroll"));
    await animationFrames(harness, 3);
    expect(harness.host.scrollTop).toBeGreaterThanOrEqual(rowPitch - 1);
    const overlayAfterScroll = requiredOverlay(harness).getBoundingClientRect();
    expectClose(overlayAfterScroll.left, overlayBeforeScroll.left, 1);
    expectClose(overlayAfterScroll.top, overlayBeforeScroll.top, 1);

    expect(requiredOverlay(harness).ownerDocument).toBe(harness.ownerDocument);

    await finishPointerDrag(harness, drag.pointer, "mouse");
    await harness.waitForResponse(initialExpected, 1);
    await harness.waitForIdle();
    expect(harness.getResponseOrder()).toEqual(initialExpected);
    expect(harness.getResponseRevision()).toBe(1);
  });
});

describe("Matching connector coordinate gate", () => {
  it("round-trips the real no-viewBox SVG through its Slideshow screen CTM", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({
      interaction: "matching",
      surface: "slideshow",
      scale: 0.5,
    });
    mounted.push(harness);

    harness.getSource('[data-item-id="matchitem001"]')?.click();
    await animationFrames(harness, 1);
    matchingPlaceAction(harness, "matchtarg001").click();
    await harness.waitForMatches({ matchitem001: "matchtarg001" }, 1);
    await animationFrames(harness, 2);

    const connectorSvg = harness.player.querySelector<SVGSVGElement>(
      "svg[data-matching-connectors]",
    );
    expect(connectorSvg).not.toBeNull();
    expect(connectorSvg?.getAttribute("viewBox")).toBeNull();
    const matrix = connectorSvg?.getScreenCTM();
    expect(matrix).not.toBeNull();
    expect(matrix?.b).toBeCloseTo(0, 6);
    expect(matrix?.c).toBeCloseTo(0, 6);
    expect(matrix?.a).toBeCloseTo(harness.getCanvasRect().width / 1024, 2);
    expect(matrix?.d).toBeCloseTo(harness.getCanvasRect().height / 576, 2);

    const svg = requirePresent(connectorSvg);
    const local = svg.createSVGPoint();
    local.x = 0;
    local.y = 0;
    const client = local.matrixTransform(requirePresent(matrix));
    const rect = svg.getBoundingClientRect();
    expectClose(client.x, rect.left, 0.5);
    expectClose(client.y, rect.top, 0.5);
  });
});

describe("Matching shared drag runtime", () => {
  it("gives item and match columns equal space on a wide Page", async () => {
    await page.viewport(1280, 900);
    const harness = await mountRuntimeDragHarness({
      interaction: "matching",
      surface: "page",
      width: 1024,
    });
    mounted.push(harness);
    await animationFrames(harness, 2);
    const columns = Array.from(harness.player.querySelectorAll(".sc-course-matching__column"));
    expect(columns).toHaveLength(2);
    const [items, targets] = columns;
    if (!(items instanceof HTMLElement) || !(targets instanceof HTMLElement)) {
      throw new Error("Expected matching item and target columns.");
    }
    const itemsRect = items.getBoundingClientRect();
    const targetsRect = targets.getBoundingClientRect();

    expect(items).toHaveClass("sc-course-matching__column--items");
    expect(targets).toHaveClass("sc-course-matching__column--targets");
    expect(itemsRect.width).toBeCloseTo(targetsRect.width, 1);
    expect(targetsRect.left).toBeGreaterThan(itemsRect.right);
  });

  it("stacks full-width matching columns below the wide container breakpoint", async () => {
    await page.viewport(800, 900);
    const harness = await mountRuntimeDragHarness({
      interaction: "matching",
      surface: "page",
      width: 560,
    });
    mounted.push(harness);
    await animationFrames(harness, 2);
    const columns = Array.from(harness.player.querySelectorAll(".sc-course-matching__column"));
    expect(columns).toHaveLength(2);
    const [items, targets] = columns;
    if (!(items instanceof HTMLElement) || !(targets instanceof HTMLElement)) {
      throw new Error("Expected matching item and target columns.");
    }
    const itemsRect = items.getBoundingClientRect();
    const targetsRect = targets.getBoundingClientRect();

    expect(items).toHaveClass("sc-course-matching__column--items");
    expect(targets).toHaveClass("sc-course-matching__column--targets");
    expect(itemsRect.width).toBeCloseTo(targetsRect.width, 1);
    expect(targetsRect.top).toBeGreaterThanOrEqual(itemsRect.bottom);
  });

  it.each([
    { label: "Page", surface: "page" as const, scale: 1 },
    { label: "Slideshow 0.5", surface: "slideshow" as const, scale: 0.5 },
    { label: "Slideshow 0.83", surface: "slideshow" as const, scale: 0.83 },
    { label: "Slideshow 1", surface: "slideshow" as const, scale: 1 },
    { label: "Slideshow 2", surface: "slideshow" as const, scale: 2 },
  ])("pairs once with aligned connector geometry on $label", async ({ surface, scale }) => {
    await page.viewport(
      Math.max(1024, Math.ceil(scale * 1024 + 100)),
      Math.max(900, Math.ceil(scale * 576 + 100)),
    );
    const harness = await mountRuntimeDragHarness({ interaction: "matching", surface, scale });
    mounted.push(harness);
    const source = matchingSource(harness, "matchitem001");
    const target = matchingTarget(harness, "matchtarg001");
    assertMatchingActivationGeometry(harness, scale === 0.5 ? 27.5 : 44);
    expect(harness.getResponseMatches()).toEqual({});
    expect(harness.getResponseRevision()).toBe(0);

    source.focus();
    const sourceRect = source.getBoundingClientRect();
    const drag = await startPointerDrag(
      harness,
      source,
      usableMatchingDropPoint(harness, target) ?? matchingLaneEdgePoint(target),
      scale === 0.5 ? "touch" : "mouse",
      centerOf(source.getBoundingClientRect()),
    );
    const placeholder = harness.getPlaceholder();
    expect(placeholder).toBe(source);
    const checkedPlaceholder = requirePresent(placeholder);
    expect(harness.ownerWindow.getComputedStyle(checkedPlaceholder).pointerEvents).toBe("none");
    expect(
      harness.ownerWindow.getComputedStyle(
        requirePresent(
          checkedPlaceholder.querySelector<HTMLElement>("[data-runtime-matching-handle]"),
        ),
      ).visibility,
    ).toBe("hidden");
    const overlay = requiredOverlay(harness);
    expect(overlay.hasAttribute("inert")).toBe(true);
    expect(overlay.querySelector("button, [data-runtime-matching-handle]")).toBeNull();
    expectClose(overlay.getBoundingClientRect().width, sourceRect.width, 1);
    expectClose(overlay.getBoundingClientRect().height, sourceRect.height, 1);

    const release = await revealMatchingDropTarget(harness, target, drag.pointerType);
    await finishPointerDrag(harness, release, drag.pointerType);
    await harness.waitForMatches({ matchitem001: "matchtarg001" }, 1);
    await harness.waitForIdle();
    await animationFrames(harness, 2);
    expect(harness.getResponseMatches()).toEqual({ matchitem001: "matchtarg001" });
    expect(harness.getResponseRevision()).toBe(1);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");
    expect(harness.getAnnouncements()).toEqual([]);
  });

  it("cancels a Page pointer drop without a response write", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({ interaction: "matching", surface: "page" });
    mounted.push(harness);
    const source = matchingSource(harness, "matchitem001");
    source.focus();
    await startPointerDrag(
      harness,
      source,
      centerOf(matchingTarget(harness, "matchtarg001").getBoundingClientRect()),
      "mouse",
      centerOf(source.getBoundingClientRect()),
    );
    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();
    expect(harness.getResponseMatches()).toEqual({});
    expect(harness.getResponseRevision()).toBe(0);
    expect(harness.ownerDocument.activeElement).toBe(source);
  });

  it.each(invalidDropMatrix)(
    "rejects an invalid pointer drop without a response write on $label",
    async ({ surface, scale }) => {
      await page.viewport(
        Math.max(1024, Math.ceil(scale * 1024 + 100)),
        Math.max(768, Math.ceil(scale * 576 + 100)),
      );
      const harness = await mountRuntimeDragHarness({ interaction: "matching", surface, scale });
      mounted.push(harness);
      const source = matchingSource(harness, "matchitem001");
      const invalid = await startPointerDrag(
        harness,
        source,
        { x: source.getBoundingClientRect().left, y: source.getBoundingClientRect().top - 20 },
        scale === 0.5 ? "touch" : "mouse",
        centerOf(source.getBoundingClientRect()),
      );

      await finishPointerDrag(harness, invalid.pointer, invalid.pointerType);
      await harness.waitForIdle();
      expect(harness.getResponseMatches()).toEqual({});
      expect(harness.getResponseRevision()).toBe(0);
    },
  );

  it("uses Enter then Space selection without draggable announcements", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({ interaction: "matching", surface: "page" });
    mounted.push(harness);
    const source = matchingSource(harness, "matchitem001");
    const placeAction = matchingPlaceAction(harness, "matchtarg002");
    expect(source).not.toHaveAttribute("aria-roledescription");
    expect(source).not.toHaveAttribute("aria-description");

    fireEvent.keyDown(source, { code: "Enter", key: "Enter" });
    await animationFrames(harness, 1);
    fireEvent.keyDown(placeAction, { code: "Space", key: " " });
    await harness.waitForMatches({ matchitem001: "matchtarg002" }, 1);
    expect(harness.getResponseRevision()).toBe(1);
    expect(harness.getAnnouncements()).toEqual([]);
  });

  it("refreshes connectors through resize, scroll, fullscreen, unpairing, and endpoint loss", async () => {
    await page.viewport(1200, 900);
    restoreFullscreen = installFullscreenHarness(document, window);
    const harness = await mountRuntimeDragHarness({
      interaction: "matching",
      surface: "slideshow",
      scale: 0.83,
    });
    mounted.push(harness);
    matchingSource(harness, "matchitem001").click();
    await animationFrames(harness, 1);
    matchingPlaceAction(harness, "matchtarg001").click();
    await harness.waitForMatches({ matchitem001: "matchtarg001" }, 1);
    await animationFrames(harness, 2);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");

    harness.setPlayerSize(720, 500);
    await animationFrames(harness, 4);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");

    const scrollLane = requirePresent(
      harness.player.querySelector<HTMLElement>(".sc-course-matching__scroll"),
    );
    scrollLane.style.height = "180px";
    scrollLane.style.overflow = "auto";
    await animationFrames(harness, 2);
    expect(scrollLane.scrollHeight).toBeGreaterThan(scrollLane.clientHeight);
    const sourceBeforeScroll = matchingSource(harness, "matchitem001").getBoundingClientRect();
    const targetBeforeScroll = matchingTarget(harness, "matchtarg001").getBoundingClientRect();
    scrollLane.scrollTop = Math.min(40, scrollLane.scrollHeight - scrollLane.clientHeight);
    expect(scrollLane.scrollTop).toBeGreaterThan(0);
    scrollLane.dispatchEvent(new Event("scroll"));
    await animationFrames(harness, 2);
    const sourceAfterScroll = matchingSource(harness, "matchitem001").getBoundingClientRect();
    const targetAfterScroll = matchingTarget(harness, "matchtarg001").getBoundingClientRect();
    expect(Math.abs(sourceAfterScroll.top - sourceBeforeScroll.top)).toBeGreaterThan(1);
    expect(Math.abs(targetAfterScroll.top - targetBeforeScroll.top)).toBeGreaterThan(1);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");

    const canvasBeforeFullscreen = harness.getCanvasRect();
    const enterFullscreen = harness.getFullscreenControl();
    expect(enterFullscreen).toHaveAttribute("aria-label", "Enter fullscreen");
    requirePresent(enterFullscreen).click();
    await animationFrames(harness, 4);
    expect(harness.ownerDocument.fullscreenElement).not.toBeNull();
    const canvasInFullscreen = harness.getCanvasRect();
    expect(Math.abs(canvasInFullscreen.width - canvasBeforeFullscreen.width)).toBeGreaterThan(1);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");

    const exitFullscreen = harness.getFullscreenControl();
    expect(exitFullscreen).toHaveAttribute("aria-label", "Exit fullscreen");
    requirePresent(exitFullscreen).click();
    await animationFrames(harness, 4);
    expect(harness.ownerDocument.fullscreenElement).toBeNull();
    const canvasAfterFullscreen = harness.getCanvasRect();
    expect(Math.abs(canvasAfterFullscreen.width - canvasInFullscreen.width)).toBeGreaterThan(1);
    assertMatchingConnectorAligned(harness, "matchitem001", "matchtarg001");

    const remove = matchingTarget(harness, "matchtarg001").querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove match"]',
    );
    expect(remove).not.toBeNull();
    requirePresent(remove).click();
    await harness.waitForMatches({}, 2);
    await animationFrames(harness, 2);
    expect(harness.player.querySelector("[data-matching-connector-item-id]")).toBeNull();

    matchingSource(harness, "matchitem002").click();
    await animationFrames(harness, 1);
    matchingPlaceAction(harness, "matchtarg002").click();
    await harness.waitForMatches({ matchitem002: "matchtarg002" }, 3);
    await animationFrames(harness, 2);
    assertMatchingConnectorAligned(harness, "matchitem002", "matchtarg002");
    matchingTarget(harness, "matchtarg002").remove();
    await animationFrames(harness, 2);
    expect(harness.player.querySelector("[data-matching-connector-item-id]")).toBeNull();
  });
});

describe("Categorise shared drag runtime", () => {
  it.each([
    { label: "Page", surface: "page" as const, scale: 1, targetClientSize: 44 },
    { label: "Slideshow 0.5", surface: "slideshow" as const, scale: 0.5, targetClientSize: 27.5 },
    { label: "Slideshow 0.83", surface: "slideshow" as const, scale: 0.83, targetClientSize: 44 },
    { label: "Slideshow 1", surface: "slideshow" as const, scale: 1, targetClientSize: 44 },
    { label: "Slideshow 2", surface: "slideshow" as const, scale: 2, targetClientSize: 44 },
  ])(
    "assigns exactly with non-overlapping hit-tested geometry on $label",
    async ({ surface, scale, targetClientSize }) => {
      await page.viewport(
        Math.max(1024, Math.ceil(scale * 1024 + 100)),
        Math.max(900, Math.ceil(scale * 576 + 100)),
      );
      const harness = await mountRuntimeDragHarness({
        interaction: "categorise",
        surface,
        scale,
      });
      mounted.push(harness);
      const source = categoriseCurrentItem(harness);
      const itemId = requirePresent(source.dataset.id);
      expect(itemId).toBeTruthy();
      const target = categoriseCategoryChoice(harness, "catbirds0001");
      assertCategoriseActivationGeometry(harness, targetClientSize);
      expect(harness.getResponsePlacements()).toEqual({});

      const sourceRect = source.getBoundingClientRect();
      const drag = await startPointerDrag(
        harness,
        source,
        centerOf(target.getBoundingClientRect()),
        scale === 0.5 ? "touch" : "mouse",
        centerOf(sourceRect),
      );
      const placeholder = harness.getPlaceholder();
      expect(placeholder).toBe(source);
      const checkedPlaceholder = requirePresent(placeholder);
      expect(harness.ownerWindow.getComputedStyle(checkedPlaceholder).pointerEvents).toBe("none");
      const overlay = requiredOverlay(harness);
      expect(overlay.hasAttribute("inert")).toBe(true);
      expect(overlay.querySelector("button, [data-interaction-drag-activation-area]")).toBeNull();
      expectClose(overlay.getBoundingClientRect().width, sourceRect.width, 1);
      expectClose(overlay.getBoundingClientRect().height, sourceRect.height, 1);

      await finishPointerDrag(harness, drag.pointer, drag.pointerType);
      await harness.waitForPlacements({ [itemId]: "catbirds0001" }, 1);
      await harness.waitForIdle();
      expect(harness.getResponsePlacements()).toEqual({ [itemId]: "catbirds0001" });
      expect(harness.getResponseRevision()).toBe(1);
      expect(
        categoriseCategoryTarget(harness, "catbirds0001").querySelector(
          ".sc-course-categorise__category-choice-count",
        ),
      ).toHaveTextContent("1 item");
      categoriseCategoryReviewButton(harness, "catbirds0001").click();
      await animationFrames(harness, 2);
      const reviewDialog = categoriseReviewDialog(harness, "Birds");
      expect(reviewDialog.querySelector(`[data-placed-item-id="${itemId}"]`)).not.toBeNull();
      expect(harness.getAnnouncements()).toEqual([]);
    },
  );

  it("cancels a Page pointer assignment without a response write", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({
      interaction: "categorise",
      surface: "page",
    });
    mounted.push(harness);
    const source = categoriseCurrentItem(harness);
    source.focus();
    await startPointerDrag(
      harness,
      source,
      centerOf(categoriseCategoryChoice(harness, "catbirds0001").getBoundingClientRect()),
      "mouse",
      centerOf(source.getBoundingClientRect()),
    );
    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();
    expect(harness.getResponsePlacements()).toEqual({});
    expect(harness.getResponseRevision()).toBe(0);
    expect(harness.ownerDocument.activeElement).toBe(source);
  });

  it.each(invalidDropMatrix)(
    "rejects an invalid pointer assignment without a response write on $label",
    async ({ surface, scale }) => {
      await page.viewport(
        Math.max(1024, Math.ceil(scale * 1024 + 100)),
        Math.max(768, Math.ceil(scale * 576 + 100)),
      );
      const harness = await mountRuntimeDragHarness({
        interaction: "categorise",
        surface,
        scale,
      });
      mounted.push(harness);
      const source = categoriseCurrentItem(harness);
      const invalid = await startPointerDrag(
        harness,
        source,
        { x: source.getBoundingClientRect().left, y: source.getBoundingClientRect().top - 20 },
        scale === 0.5 ? "touch" : "mouse",
        centerOf(source.getBoundingClientRect()),
      );

      await finishPointerDrag(harness, invalid.pointer, invalid.pointerType);
      await harness.waitForIdle();
      expect(harness.getResponsePlacements()).toEqual({});
      expect(harness.getResponseRevision()).toBe(0);
    },
  );

  it("uses Enter then Space selection without draggable announcements", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({
      interaction: "categorise",
      surface: "page",
    });
    mounted.push(harness);
    const source = categoriseCurrentItem(harness);
    const itemId = requirePresent(source.dataset.id);
    const target = categoriseCategoryChoice(harness, "catfish00001");
    expect(source).not.toHaveAttribute("aria-roledescription");
    expect(source).not.toHaveAttribute("aria-description");
    expect(target).toBeDisabled();

    source.focus();
    await userEvent.keyboard("{Enter}");
    await animationFrames(harness, 1);
    expect(source).toHaveAttribute("aria-pressed", "true");
    expect(target).toBeEnabled();
    target.focus();
    await userEvent.keyboard("{Space}");
    await harness.waitForPlacements({ [itemId]: "catfish00001" }, 1);
    expect(harness.getResponseRevision()).toBe(1);
    expect(harness.getAnnouncements()).toEqual([]);
  });

  it("reassigns an already placed item via review removal and pointer drag", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({
      interaction: "categorise",
      surface: "page",
    });
    mounted.push(harness);
    const source = categoriseCurrentItem(harness);
    const itemId = requirePresent(source.dataset.id);
    source.click();
    await animationFrames(harness, 1);
    categoriseCategoryChoice(harness, "catbirds0001").click();
    await harness.waitForPlacements({ [itemId]: "catbirds0001" }, 1);
    await animationFrames(harness, 2);

    categoriseCategoryReviewButton(harness, "catbirds0001").click();
    await animationFrames(harness, 2);
    const reviewDialog = categoriseReviewDialog(harness, "Birds");
    const placed = reviewDialog.querySelector<HTMLElement>(`[data-placed-item-id="${itemId}"]`);
    const removeAction = placed?.querySelector<HTMLButtonElement>(
      ".sc-course-categorise__remove-action",
    );
    expect(placed).not.toBeNull();
    expect(removeAction).not.toBeNull();
    requirePresent(removeAction).click();
    await harness.waitForPlacements({}, 2);
    await userEvent.keyboard("{Escape}");
    await animationFrames(harness, 2);

    const returnedItem = categoriseCurrentItem(harness);
    expect(returnedItem.dataset.id).toBe(itemId);
    const destination = centerOf(
      categoriseCategoryChoice(harness, "catfish00001").getBoundingClientRect(),
    );
    const drag = await startPointerDrag(
      harness,
      returnedItem,
      destination,
      "mouse",
      centerOf(returnedItem.getBoundingClientRect()),
    );

    expect(harness.getResponsePlacements()).toEqual({});
    expect(harness.getResponseRevision()).toBe(2);
    expect(harness.getPlaceholder()).toBe(returnedItem);
    expect(requiredOverlay(harness).hasAttribute("inert")).toBe(true);

    await finishPointerDrag(harness, drag.pointer, drag.pointerType);
    await harness.waitForPlacements({ [itemId]: "catfish00001" }, 3);
    await harness.waitForIdle();

    expect(harness.getResponsePlacements()).toEqual({ [itemId]: "catfish00001" });
    expect(harness.getResponseRevision()).toBe(3);
  });

  it("keeps the keyboard selection alternative available after removing a placed item", async () => {
    await page.viewport(1024, 768);
    const harness = await mountRuntimeDragHarness({
      interaction: "categorise",
      surface: "page",
    });
    mounted.push(harness);
    const source = categoriseCurrentItem(harness);
    const itemId = requirePresent(source.dataset.id);
    source.click();
    await animationFrames(harness, 1);
    categoriseCategoryChoice(harness, "catbirds0001").click();
    await harness.waitForPlacements({ [itemId]: "catbirds0001" }, 1);
    await animationFrames(harness, 2);

    const reviewButton = categoriseCategoryReviewButton(harness, "catbirds0001");
    reviewButton.focus();
    await userEvent.keyboard("{Enter}");
    await animationFrames(harness, 2);
    const reviewDialog = categoriseReviewDialog(harness, "Birds");
    const removeAction = reviewDialog.querySelector<HTMLButtonElement>(
      `[data-placed-item-id="${itemId}"] .sc-course-categorise__remove-action`,
    );
    expect(removeAction).not.toBeNull();
    requirePresent(removeAction).focus();
    await userEvent.keyboard("{Enter}");
    await harness.waitForPlacements({}, 2);
    await userEvent.keyboard("{Escape}");
    await animationFrames(harness, 2);

    const returnedItem = categoriseCurrentItem(harness);
    expect(returnedItem.dataset.id).toBe(itemId);
    returnedItem.focus();
    await userEvent.keyboard("{Enter}");
    await animationFrames(harness, 1);
    expect(returnedItem).toHaveAttribute("aria-pressed", "true");
    const target = categoriseCategoryChoice(harness, "catfish00001");
    expect(target).toBeEnabled();
    target.focus();
    await userEvent.keyboard("{Space}");
    await harness.waitForPlacements({ [itemId]: "catfish00001" }, 3);

    expect(harness.getResponsePlacements()).toEqual({ [itemId]: "catfish00001" });
    expect(harness.getResponseRevision()).toBe(3);
    expect(harness.getAnnouncements()).toEqual([]);
  });
});

function sequencingItemLabel(itemId: string): string {
  const labels: Record<string, string> = {
    seqitem00001: "A",
    seqitem00002: "B",
    seqitem00003: "C",
  };
  const label = labels[itemId];
  if (!label) throw new Error(`Unexpected Sequencing item ${itemId}.`);
  return label;
}

function categoriseCurrentItem(harness: RuntimeDragBrowserHarness): HTMLButtonElement {
  const item = harness.player.querySelector<HTMLButtonElement>(
    ".sc-course-categorise__source-item[data-current-item][data-interaction-drag-activation-area]",
  );
  if (!item) throw new Error("Expected current Categorise item.");
  return item;
}

function categoriseCategoryTarget(
  harness: RuntimeDragBrowserHarness,
  categoryId: string,
): HTMLElement {
  const category = harness.player.querySelector<HTMLElement>(
    `.sc-course-categorise__category-target[data-id="${categoryId}"]`,
  );
  if (!category) throw new Error(`Expected Categorise category ${categoryId}.`);
  return category;
}

function categoriseCategoryChoice(
  harness: RuntimeDragBrowserHarness,
  categoryId: string,
): HTMLButtonElement {
  const choice = categoriseCategoryTarget(harness, categoryId).querySelector<HTMLButtonElement>(
    ".sc-course-categorise__category-choice",
  );
  if (!choice) throw new Error(`Expected Categorise category choice ${categoryId}.`);
  return choice;
}

function categoriseCategoryReviewButton(
  harness: RuntimeDragBrowserHarness,
  categoryId: string,
): HTMLButtonElement {
  const button = categoriseCategoryTarget(harness, categoryId).querySelector<HTMLButtonElement>(
    ".sc-course-categorise__category-review-action",
  );
  if (!button) throw new Error(`Expected Categorise review action ${categoryId}.`);
  return button;
}

function categoriseReviewDialog(
  harness: RuntimeDragBrowserHarness,
  categoryLabel: string,
): HTMLElement {
  const dialog = harness.ownerDocument.querySelector<HTMLElement>(
    `[role="dialog"][aria-label="Items in ${categoryLabel}"]`,
  );
  if (!dialog) throw new Error(`Expected Categorise review dialog for ${categoryLabel}.`);
  return dialog;
}

function assertCategoriseActivationGeometry(
  harness: RuntimeDragBrowserHarness,
  targetClientSize: number,
) {
  const currentItem = categoriseCurrentItem(harness);
  const categoryChoices = ["catbirds0001", "catfish00001"].map((id) =>
    categoriseCategoryChoice(harness, id),
  );
  const activators = [currentItem, ...categoryChoices];
  expect(harness.getActivationAreas()).toEqual(activators);
  const rects = activators.map((activator) => {
    expect(activator.tagName).toBe("BUTTON");
    const rect = activator.getBoundingClientRect();
    expect(rect.height).toBeGreaterThanOrEqual(targetClientSize - 0.75);
    const hit = harness.ownerDocument.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    expect(hit).not.toBeNull();
    expect(activator.contains(hit)).toBe(true);
    return rect;
  });
  expect(rectanglesOverlap(requirePresent(rects[0]), requirePresent(rects[1]))).toBe(false);
  expect(rectanglesOverlap(requirePresent(rects[0]), requirePresent(rects[2]))).toBe(false);
  expect(rectanglesOverlap(requirePresent(rects[1]), requirePresent(rects[2]))).toBe(false);
}

function rectanglesOverlap(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function matchingSource(harness: RuntimeDragBrowserHarness, itemId: string): HTMLElement {
  const source = harness.player.querySelector<HTMLElement>(
    `[data-matching-draggable-item][data-item-id="${itemId}"]`,
  );
  if (!source) throw new Error(`Expected Matching source ${itemId}.`);
  return source;
}

function matchingTarget(harness: RuntimeDragBrowserHarness, targetId: string): HTMLElement {
  const target = harness.player.querySelector<HTMLElement>(
    `[data-matching-drop-target][data-target-id="${targetId}"]`,
  );
  if (!target) throw new Error(`Expected Matching target ${targetId}.`);
  return target;
}

function matchingPlaceAction(
  harness: RuntimeDragBrowserHarness,
  targetId: string,
): HTMLButtonElement {
  const action = matchingTarget(harness, targetId).querySelector<HTMLButtonElement>(
    ".sc-course-matching__place-action",
  );
  if (!action) throw new Error(`Expected Matching place action for ${targetId}.`);
  return action;
}

function usableMatchingDropPoint(
  harness: RuntimeDragBrowserHarness,
  target: HTMLElement,
): { x: number; y: number } | null {
  const point = centerOf(target.getBoundingClientRect());
  const hit = harness.ownerDocument.elementFromPoint(point.x, point.y);
  return hit instanceof Element && target.contains(hit) ? point : null;
}

function matchingLaneEdgePoint(target: HTMLElement): { x: number; y: number } {
  const lane = target.closest<HTMLElement>("[data-bounded-scroll]");
  if (!lane) throw new Error("Expected Matching target inside a bounded scroll lane.");
  const laneRect = lane.getBoundingClientRect();
  const below = centerOf(target.getBoundingClientRect()).y > centerOf(laneRect).y;
  return {
    x: centerOf(laneRect).x,
    y: below ? laneRect.bottom - 4 : laneRect.top + 4,
  };
}

async function revealMatchingDropTarget(
  harness: RuntimeDragBrowserHarness,
  target: HTMLElement,
  pointerType: "mouse" | "touch",
): Promise<{ x: number; y: number }> {
  const lane = target.closest<HTMLElement>("[data-bounded-scroll]");
  if (!lane) throw new Error("Expected Matching target inside a bounded scroll lane.");
  let destination = usableMatchingDropPoint(harness, target);
  for (let step = 0; !destination && step < 60; step += 1) {
    const edge = matchingLaneEdgePoint(target);
    fireEvent.pointerMove(harness.ownerDocument, {
      button: 0,
      buttons: 1,
      clientX: edge.x,
      clientY: edge.y,
      isPrimary: true,
      pointerId: 1,
      pointerType,
    });
    await animationFrames(harness, 2);
    destination = usableMatchingDropPoint(harness, target);
  }
  if (!destination) {
    throw new Error("Matching drop target never became reachable in the scroll lane.");
  }
  let release = { x: destination.x, y: destination.y + 2 };
  for (let settleStep = 0; settleStep < 20; settleStep += 1) {
    const current = usableMatchingDropPoint(harness, target);
    if (current) {
      destination = current;
      release = { x: destination.x, y: destination.y + 2 };
    }
    fireEvent.pointerMove(harness.ownerDocument, {
      button: 0,
      buttons: 1,
      clientX: destination.x,
      clientY: destination.y,
      isPrimary: true,
      pointerId: 1,
      pointerType,
    });
    fireEvent.pointerMove(harness.ownerDocument, {
      button: 0,
      buttons: 1,
      clientX: release.x,
      clientY: release.y,
      isPrimary: true,
      pointerId: 1,
      pointerType,
    });
    await animationFrames(harness, 2);
    if (target.dataset.active === "true") break;
  }
  const hit = harness.ownerDocument.elementFromPoint(release.x, release.y);
  if (!(hit instanceof Element) || !target.contains(hit)) {
    throw new Error("Matching drop release point did not resolve to the target.");
  }
  return release;
}

function assertMatchingActivationGeometry(
  harness: RuntimeDragBrowserHarness,
  expectedClientSize: number,
) {
  const activators = harness.getActivationAreas();
  expect(activators).toHaveLength(2);
  const rects = activators.map((activator, index) => {
    expect(activator.tagName).toBe("BUTTON");
    const rect = activator.getBoundingClientRect();
    expect(rect.width).toBeGreaterThanOrEqual(expectedClientSize - 0.75);
    expect(rect.height).toBeGreaterThanOrEqual(expectedClientSize - 0.75);
    if (expectedClientSize === 27.5) {
      expect(activator.style.getPropertyValue("--sc-interaction-drag-target-min-height")).toBe(
        "55px",
      );
      expect(rect.width).toBeGreaterThanOrEqual(24);
      expect(rect.height).toBeGreaterThanOrEqual(24);
    }
    if (index === 0) {
      const hit = harness.ownerDocument.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      expect(hit).not.toBeNull();
      expect(activator.contains(hit)).toBe(true);
    }
    return rect;
  });
  expect(requirePresent(rects[0]).bottom).toBeLessThanOrEqual(requirePresent(rects[1]).top);
}

function assertMatchingConnectorAligned(
  harness: RuntimeDragBrowserHarness,
  itemId: string,
  targetId: string,
) {
  const group = harness.player.querySelector<SVGGElement>(
    `[data-matching-connector-item-id="${itemId}"][data-matching-connector-target-id="${targetId}"]`,
  );
  expect(group).not.toBeNull();
  const checkedGroup = requirePresent(group);
  const svg = requirePresent(checkedGroup.ownerSVGElement);
  const screenMatrix = svg.getScreenCTM();
  expect(screenMatrix).not.toBeNull();
  const matrix = requirePresent(screenMatrix);
  const start = requirePresent(
    checkedGroup.querySelector<SVGCircleElement>('[data-matching-connector-endpoint="start"]'),
  );
  const end = requirePresent(
    checkedGroup.querySelector<SVGCircleElement>('[data-matching-connector-endpoint="end"]'),
  );
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  const startClient = svg.createSVGPoint();
  startClient.x = start.cx.baseVal.value - start.r.baseVal.value;
  startClient.y = start.cy.baseVal.value;
  const startEdge = startClient.matrixTransform(matrix);
  const endClient = svg.createSVGPoint();
  endClient.x = end.cx.baseVal.value + end.r.baseVal.value;
  endClient.y = end.cy.baseVal.value;
  const endEdge = endClient.matrixTransform(matrix);
  const itemRect = matchingSource(harness, itemId).getBoundingClientRect();
  const targetRect = matchingTarget(harness, targetId).getBoundingClientRect();
  expectClose(startEdge.x, itemRect.right, 1);
  expectClose(startEdge.y, itemRect.top + itemRect.height / 2, 1);
  expectClose(endEdge.x, targetRect.left, 1);
  expectClose(endEdge.y, targetRect.top + targetRect.height / 2, 1);
}

function assertActivationGeometry(
  harness: RuntimeDragBrowserHarness,
  activators: readonly HTMLElement[],
  handles: readonly HTMLElement[],
  expectedClientSize: number,
) {
  expect(activators).toHaveLength(3);
  expect(handles).toHaveLength(3);
  const rects = activators.map((activator, index) => {
    expect(activator).toBe(handles[index]);
    expect(activator.tagName).toBe("BUTTON");
    const rect = activator.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
    expectClose(rect.width, expectedClientSize, 0.75);
    expectClose(rect.height, expectedClientSize, 0.75);
    const hit = harness.ownerDocument.elementFromPoint(rect.left + 2, rect.top + rect.height / 2);
    expect(hit).not.toBeNull();
    expect(activator.contains(hit)).toBe(true);
    return rect;
  });
  for (let index = 1; index < rects.length; index += 1) {
    expect(requirePresent(rects[index - 1]).bottom).toBeLessThanOrEqual(
      requirePresent(rects[index]).top,
    );
  }
}

async function startPointerDrag(
  harness: RuntimeDragBrowserHarness,
  source: HTMLElement,
  destination: Readonly<{ x: number; y: number }>,
  pointerType: "mouse" | "touch",
  activationPoint?: Readonly<{ x: number; y: number }>,
) {
  const sourceRect = source.getBoundingClientRect();
  const start = activationPoint ?? {
    x: sourceRect.left + 2,
    y: sourceRect.top + sourceRect.height / 2,
  };
  const hit = harness.ownerDocument.elementFromPoint(start.x, start.y);
  if (!(hit instanceof Element) || !source.contains(hit)) {
    throw new Error("Activation point did not hit the Sequencing activator.");
  }
  fireEvent.pointerDown(hit, {
    button: 0,
    buttons: 1,
    clientX: start.x,
    clientY: start.y,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  });
  const activationDirection = destination.y >= start.y ? 1 : -1;
  fireEvent.pointerMove(harness.ownerDocument, {
    button: 0,
    buttons: 1,
    clientX: start.x,
    clientY: start.y + activationDirection * 6,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  });
  await animationFrames(harness, 1);
  const pointer = { x: destination.x, y: destination.y + 2 };
  fireEvent.pointerMove(harness.ownerDocument, {
    button: 0,
    buttons: 1,
    clientX: destination.x,
    clientY: destination.y,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  });
  fireEvent.pointerMove(harness.ownerDocument, {
    button: 0,
    buttons: 1,
    clientX: pointer.x,
    clientY: pointer.y,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  });
  await animationFrames(harness, 2);
  return { pointer, pointerType, start };
}

async function finishPointerDrag(
  harness: RuntimeDragBrowserHarness,
  pointer: Readonly<{ x: number; y: number }>,
  pointerType: "mouse" | "touch",
) {
  fireEvent.pointerUp(harness.ownerDocument, {
    buttons: 0,
    clientX: pointer.x,
    clientY: pointer.y,
    isPrimary: true,
    pointerId: 1,
    pointerType,
  });
  await animationFrames(harness, 1);
}

function requiredOverlay(harness: RuntimeDragBrowserHarness): HTMLElement {
  const overlay = harness
    .getOverlayHost()
    ?.querySelector<HTMLElement>("[data-interaction-drag-overlay]");
  if (!overlay) throw new Error("Expected an active Sequencing drag overlay.");
  return overlay;
}

function centerOf(rect: DOMRect): Readonly<{ x: number; y: number }> {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function expectClose(actual: number, expected: number, tolerance: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

async function animationFrames(harness: RuntimeDragBrowserHarness, count: number) {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) =>
      harness.ownerWindow.requestAnimationFrame(() => resolve()),
    );
  }
}

function emulateReducedMotionPreference(): () => void {
  const original = window.matchMedia.bind(window);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string): MediaQueryList => {
      const native = original(query);
      if (query !== "(prefers-reduced-motion: reduce)") return native;
      return new Proxy(native, {
        get(target, property) {
          if (property === "matches") return true;
          if (property === "media") return query;
          const value = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  });
  return () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: original,
    });
  };
}

function installFullscreenHarness(
  ownerDocument: Document,
  ownerWindow: Window & typeof globalThis,
): () => void {
  const fullscreenEnabledDescriptor = Object.getOwnPropertyDescriptor(
    ownerDocument,
    "fullscreenEnabled",
  );
  const fullscreenElementDescriptor = Object.getOwnPropertyDescriptor(
    ownerDocument,
    "fullscreenElement",
  );
  const exitFullscreenDescriptor = Object.getOwnPropertyDescriptor(ownerDocument, "exitFullscreen");
  const OwnerHTMLElement = ownerWindow.HTMLElement;
  const requestFullscreenDescriptor = Object.getOwnPropertyDescriptor(
    OwnerHTMLElement.prototype,
    "requestFullscreen",
  );
  let fullscreenSize: Readonly<{ element: HTMLElement; height: string; width: string }> | undefined;
  const restoreFullscreenSize = () => {
    if (!fullscreenSize) return;
    fullscreenSize.element.style.width = fullscreenSize.width;
    fullscreenSize.element.style.height = fullscreenSize.height;
    fullscreenSize = undefined;
  };
  Object.defineProperties(ownerDocument, {
    fullscreenEnabled: { configurable: true, value: true },
    fullscreenElement: { configurable: true, get: () => fullscreenSize?.element ?? null },
    exitFullscreen: {
      configurable: true,
      value: async () => {
        restoreFullscreenSize();
        ownerDocument.dispatchEvent(new Event("fullscreenchange"));
      },
    },
  });
  Object.defineProperty(OwnerHTMLElement.prototype, "requestFullscreen", {
    configurable: true,
    value: async function requestFullscreen(this: HTMLElement) {
      restoreFullscreenSize();
      fullscreenSize = {
        element: this,
        height: this.style.height,
        width: this.style.width,
      };
      this.style.width = `${ownerWindow.innerWidth}px`;
      this.style.height = `${ownerWindow.innerHeight}px`;
      ownerDocument.dispatchEvent(new Event("fullscreenchange"));
    },
  });
  return () => {
    restoreFullscreenSize();
    restoreProperty(ownerDocument, "fullscreenEnabled", fullscreenEnabledDescriptor);
    restoreProperty(ownerDocument, "fullscreenElement", fullscreenElementDescriptor);
    restoreProperty(ownerDocument, "exitFullscreen", exitFullscreenDescriptor);
    restoreProperty(OwnerHTMLElement.prototype, "requestFullscreen", requestFullscreenDescriptor);
  };
}

function restoreProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else Reflect.deleteProperty(target, key);
}
