// @vitest-environment happy-dom

import { describe, expect, it } from "vite-plus/test";

import {
  computeEditorShellDockLayout,
  defaultLeftDockInlineWidth,
  defaultRightDockInlineWidth,
} from "./editor-shell-dock-layout";

describe("computeEditorShellDockLayout", () => {
  it("stays inline before shell width is measured", () => {
    const layout = computeEditorShellDockLayout({
      shellWidth: null,
      remPx: 16,
      hasLeftDock: true,
      hasRightDock: true,
      leftDockInlineWidth: 272,
      rightDockInlineWidth: 380,
      hasLeftRail: true,
      hasRightRail: true,
      activeOverlaySide: "right",
    });

    expect(layout.leftPresentation).toBe("inline");
    expect(layout.rightPresentation).toBe("inline");
    expect(layout.activeOverlaySide).toBeNull();
    expect(layout.hiddenOverlaySide).toBeNull();
    expect(layout.canFitBothInline).toBe(true);
  });

  it("caps Outline default inline width under 200% text resize while preserving 100% desktop clamp", () => {
    expect(defaultLeftDockInlineWidth(1024, 16)).toBe(272);
    expect(defaultLeftDockInlineWidth(1280, 16)).toBeCloseTo(281.6, 1);
    expect(defaultLeftDockInlineWidth(1800, 16)).toBe(352);

    // At 200% (32px root), 17rem would be 544px without the cap; cap keeps it at 360px.
    expect(defaultLeftDockInlineWidth(1024, 32)).toBe(360);
    expect(defaultLeftDockInlineWidth(1280, 32)).toBe(360);
    expect(defaultLeftDockInlineWidth(2000, 32)).toBe(420);
  });

  it("keeps both docks inline at 1024px and 1280px at 100% and at 1280px at 200%", () => {
    for (const [shellWidth, remPx] of [
      [1024, 16],
      [1280, 16],
      [1280, 32],
    ] as const) {
      const layout = computeEditorShellDockLayout({
        shellWidth,
        remPx,
        hasLeftDock: true,
        hasRightDock: true,
        leftDockInlineWidth: defaultLeftDockInlineWidth(shellWidth, remPx),
        rightDockInlineWidth: defaultRightDockInlineWidth(),
        hasLeftRail: true,
        hasRightRail: true,
        activeOverlaySide: "right",
      });

      expect(layout.canFitBothInline, `${shellWidth}@${remPx}`).toBe(true);
      expect(layout.leftPresentation).toBe("inline");
      expect(layout.rightPresentation).toBe("inline");
      expect(layout.activeOverlaySide).toBeNull();
    }
  });

  it("keeps a single dock inline at 1024px @ 200% but switches to overlay if both are mounted", () => {
    const leftOnly = computeEditorShellDockLayout({
      shellWidth: 1024,
      remPx: 32,
      hasLeftDock: true,
      hasRightDock: false,
      leftDockInlineWidth: defaultLeftDockInlineWidth(1024, 32),
      rightDockInlineWidth: defaultRightDockInlineWidth(),
      hasLeftRail: true,
      hasRightRail: true,
      activeOverlaySide: "left",
    });
    expect(leftOnly.leftPresentation).toBe("inline");
    expect(leftOnly.activeOverlaySide).toBeNull();
    expect(leftOnly.canFitBothInline).toBe(false);

    const rightOnly = computeEditorShellDockLayout({
      shellWidth: 1024,
      remPx: 32,
      hasLeftDock: false,
      hasRightDock: true,
      leftDockInlineWidth: defaultLeftDockInlineWidth(1024, 32),
      rightDockInlineWidth: defaultRightDockInlineWidth(),
      hasLeftRail: true,
      hasRightRail: true,
      activeOverlaySide: "right",
    });
    expect(rightOnly.rightPresentation).toBe("inline");
    expect(rightOnly.activeOverlaySide).toBeNull();
    expect(rightOnly.canFitBothInline).toBe(false);

    const both = computeEditorShellDockLayout({
      shellWidth: 1024,
      remPx: 32,
      hasLeftDock: true,
      hasRightDock: true,
      leftDockInlineWidth: defaultLeftDockInlineWidth(1024, 32),
      rightDockInlineWidth: defaultRightDockInlineWidth(),
      hasLeftRail: true,
      hasRightRail: true,
      activeOverlaySide: "right",
    });
    expect(both.leftPresentation).toBe("overlay");
    expect(both.rightPresentation).toBe("overlay");
    expect(both.activeOverlaySide).toBe("right");
    expect(both.hiddenOverlaySide).toBe("left");
  });

  it("adapts docks to overlay at narrow widths (320, 390, 640@200%, and Agent at 640@100%)", () => {
    for (const [shellWidth, remPx, side] of [
      [320, 16, "left"],
      [320, 16, "right"],
      [390, 16, "left"],
      [390, 16, "right"],
      [640, 16, "right"],
      [320, 32, "left"],
      [320, 32, "right"],
      [390, 32, "left"],
      [390, 32, "right"],
      [640, 32, "left"],
      [640, 32, "right"],
    ] as const) {
      const layout = computeEditorShellDockLayout({
        shellWidth,
        remPx,
        hasLeftDock: side === "left",
        hasRightDock: side === "right",
        leftDockInlineWidth: defaultLeftDockInlineWidth(shellWidth, remPx),
        rightDockInlineWidth: defaultRightDockInlineWidth(),
        hasLeftRail: true,
        hasRightRail: true,
        activeOverlaySide: side,
      });

      expect(layout.activeOverlaySide, `${shellWidth}@${remPx} ${side}`).toBe(side);
      expect(layout.canFitBothInline).toBe(false);
    }
  });

  it("preserves inline layout for custom compact test docks when stage stays usable (760px)", () => {
    const layout = computeEditorShellDockLayout({
      shellWidth: 760,
      remPx: 16,
      hasLeftDock: true,
      hasRightDock: true,
      leftDockInlineWidth: 180,
      rightDockInlineWidth: 220,
      hasLeftRail: true,
      hasRightRail: true,
      activeOverlaySide: "right",
    });

    expect(layout.canFitBothInline).toBe(true);
    expect(layout.leftPresentation).toBe("inline");
    expect(layout.rightPresentation).toBe("inline");
    expect(layout.activeOverlaySide).toBeNull();
  });
});
