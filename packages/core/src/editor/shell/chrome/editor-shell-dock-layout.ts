export type EditorShellDockPresentation = "inline" | "overlay";
export type EditorShellDockSide = "left" | "right";

export const MIN_INLINE_STAGE_WIDTH_PX = 220;
const COMPACT_CENTRE_BREAKPOINT_REM = 18;
const COMPACT_RAIL_SLOT_WIDTH_PX = 58;
const STANDARD_RAIL_SLOT_BASE_REM = 2.75;
const STANDARD_RAIL_SLOT_PADDING_PX = 18;
const OUTLINE_DOCK_MIN_REM = 17;
const OUTLINE_DOCK_MIN_CAP_PX = 360;
const OUTLINE_DOCK_PREFERRED_RATIO = 0.22;
const OUTLINE_DOCK_MAX_REM = 22;
const OUTLINE_DOCK_MAX_CAP_PX = 420;
const DEFAULT_RIGHT_DOCK_INLINE_WIDTH_PX = 380;

export interface EditorShellDockLayoutInput {
  /** Measured width of `.sc-editor-shell` in CSS pixels (`0` or `null` before measurement). */
  readonly shellWidth: number | null;
  /** Effective root `1rem` size in CSS pixels. */
  readonly remPx: number;
  readonly hasLeftDock: boolean;
  readonly hasRightDock: boolean;
  /** Preferred inline width of the left dock (CSS px). */
  readonly leftDockInlineWidth: number;
  /** Preferred inline width of the right dock (CSS px). */
  readonly rightDockInlineWidth: number;
  readonly hasLeftRail: boolean;
  readonly hasRightRail: boolean;
  /** Preferred side when both docks are mounted while space cannot fit both inline. */
  readonly activeOverlaySide: EditorShellDockSide;
}

export interface EditorShellDockLayoutResult {
  readonly leftPresentation: EditorShellDockPresentation;
  readonly rightPresentation: EditorShellDockPresentation;
  /** Which dock (if any) is currently actively overlaid above the stage. */
  readonly activeOverlaySide: EditorShellDockSide | null;
  /** Which dock (if any) is mounted but hidden while the opposite overlay dock is active. */
  readonly hiddenOverlaySide: EditorShellDockSide | null;
  /** Whether the shell currently has enough room to show both docks inline simultaneously. */
  readonly canFitBothInline: boolean;
  /** Whether the shell has enough room to show the left dock inline by itself. */
  readonly canFitLeftInline: boolean;
  /** Whether the shell has enough room to show the right dock inline by itself. */
  readonly canFitRightInline: boolean;
}

export function defaultLeftDockInlineWidth(viewportWidth: number, remPx: number): number {
  const safeRem = remPx > 0 ? remPx : 16;
  const minPx = Math.min(OUTLINE_DOCK_MIN_REM * safeRem, OUTLINE_DOCK_MIN_CAP_PX);
  const maxPx = Math.min(OUTLINE_DOCK_MAX_REM * safeRem, OUTLINE_DOCK_MAX_CAP_PX);
  const preferredPx = viewportWidth * OUTLINE_DOCK_PREFERRED_RATIO;
  return Math.max(minPx, Math.min(preferredPx, maxPx));
}

export function defaultRightDockInlineWidth(): number {
  return DEFAULT_RIGHT_DOCK_INLINE_WIDTH_PX;
}

function canFitInlineDocks(
  shellWidth: number,
  totalDockWidth: number,
  railCount: number,
  remPx: number,
): boolean {
  const safeRem = remPx > 0 ? remPx : 16;
  const centreWidth = shellWidth - totalDockWidth;
  if (centreWidth <= 0) return false;
  const railSlotWidth =
    centreWidth <= COMPACT_CENTRE_BREAKPOINT_REM * safeRem
      ? COMPACT_RAIL_SLOT_WIDTH_PX
      : STANDARD_RAIL_SLOT_BASE_REM * safeRem + STANDARD_RAIL_SLOT_PADDING_PX;
  const stageWidth = centreWidth - railCount * railSlotWidth;
  return stageWidth >= MIN_INLINE_STAGE_WIDTH_PX;
}

export function computeEditorShellDockLayout(
  input: EditorShellDockLayoutInput,
): EditorShellDockLayoutResult {
  const {
    shellWidth,
    remPx,
    hasLeftDock,
    hasRightDock,
    leftDockInlineWidth,
    rightDockInlineWidth,
    hasLeftRail,
    hasRightRail,
    activeOverlaySide,
  } = input;

  if (shellWidth === null || shellWidth <= 0) {
    return {
      leftPresentation: "inline",
      rightPresentation: "inline",
      activeOverlaySide: null,
      hiddenOverlaySide: null,
      canFitBothInline: true,
      canFitLeftInline: true,
      canFitRightInline: true,
    };
  }

  const railCount = (hasLeftRail ? 1 : 0) + (hasRightRail ? 1 : 0);
  const canFitLeftInline = canFitInlineDocks(shellWidth, leftDockInlineWidth, railCount, remPx);
  const canFitRightInline = canFitInlineDocks(shellWidth, rightDockInlineWidth, railCount, remPx);
  const canFitBothInline = canFitInlineDocks(
    shellWidth,
    leftDockInlineWidth + rightDockInlineWidth,
    railCount,
    remPx,
  );

  if (hasLeftDock && hasRightDock) {
    if (canFitBothInline) {
      return {
        leftPresentation: "inline",
        rightPresentation: "inline",
        activeOverlaySide: null,
        hiddenOverlaySide: null,
        canFitBothInline,
        canFitLeftInline,
        canFitRightInline,
      };
    }

    const active = activeOverlaySide;
    const hidden: EditorShellDockSide = active === "left" ? "right" : "left";
    return {
      leftPresentation: "overlay",
      rightPresentation: "overlay",
      activeOverlaySide: active,
      hiddenOverlaySide: hidden,
      canFitBothInline,
      canFitLeftInline,
      canFitRightInline,
    };
  }

  if (hasLeftDock) {
    const leftPresentation: EditorShellDockPresentation = canFitLeftInline ? "inline" : "overlay";
    return {
      leftPresentation,
      rightPresentation: "inline",
      activeOverlaySide: leftPresentation === "overlay" ? "left" : null,
      hiddenOverlaySide: null,
      canFitBothInline,
      canFitLeftInline,
      canFitRightInline,
    };
  }

  if (hasRightDock) {
    const rightPresentation: EditorShellDockPresentation = canFitRightInline ? "inline" : "overlay";
    return {
      leftPresentation: "inline",
      rightPresentation,
      activeOverlaySide: rightPresentation === "overlay" ? "right" : null,
      hiddenOverlaySide: null,
      canFitBothInline,
      canFitLeftInline,
      canFitRightInline,
    };
  }

  return {
    leftPresentation: "inline",
    rightPresentation: "inline",
    activeOverlaySide: null,
    hiddenOverlaySide: null,
    canFitBothInline,
    canFitLeftInline,
    canFitRightInline,
  };
}

export function measurePreferredDockInlineWidth(
  slotElement: HTMLElement | null,
  fallbackWidth: number,
  cachedInlineWidth: number | null,
): number {
  const child = slotElement?.firstElementChild;
  if (!(child instanceof HTMLElement)) return cachedInlineWidth ?? fallbackWidth;

  const computed = getComputedStyle(child);
  const flexBasisPx = parsePxLength(computed.flexBasis);
  if (flexBasisPx !== null && flexBasisPx > 0) return flexBasisPx;

  const inlineStyleWidthPx = parsePxLength(child.style.width);
  if (inlineStyleWidthPx !== null && inlineStyleWidthPx > 0) return inlineStyleWidthPx;

  if (slotElement?.dataset["presentation"] !== "overlay") {
    const measured = child.getBoundingClientRect().width;
    if (measured > 0) return measured;
  }

  return cachedInlineWidth ?? fallbackWidth;
}

function parsePxLength(value: string): number | null {
  if (!value.endsWith("px")) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}
