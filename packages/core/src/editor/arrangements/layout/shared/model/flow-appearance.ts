import { z } from "zod";

export const FLOW_APPEARANCES = ["none", "fade", "stagger"] as const;
export type FlowAppearance = (typeof FLOW_APPEARANCES)[number];

export const FlowAppearanceSchema = z.enum(FLOW_APPEARANCES).default("none");

export const FLOW_APPEARANCE_ATTR = "data-flow-appearance";
export const FLOW_REVEAL_TARGET_ATTR = "data-flow-reveal-target";
export const FLOW_REVEAL_STATE_ATTR = "data-flow-reveal-state";
export const FLOW_REVEAL_ITEM_ATTR = "data-flow-reveal-item";
export const FLOW_REVEAL_PREVIEW_ATTR = "data-flow-reveal-preview";

export const FLOW_REVEAL_MAX_STAGGER_INDEX = 5;

export type FlowRevealState = "pending" | "revealed";
export type FlowRevealPreviewState = "arming" | "playing";

export function readFlowAppearance(value: unknown): FlowAppearance {
  const parsed = FlowAppearanceSchema.safeParse(value);
  return parsed.success ? parsed.data : "none";
}

export function isFlowRevealAppearance(
  appearance: FlowAppearance,
): appearance is "fade" | "stagger" {
  return appearance === "fade" || appearance === "stagger";
}

export function flowAppearanceLayoutAttributes({
  appearance,
  revealTarget = false,
  previewState = null,
}: {
  appearance: FlowAppearance;
  revealTarget?: boolean;
  previewState?: FlowRevealPreviewState | null;
}): Record<string, string | undefined> {
  const hasReveal = isFlowRevealAppearance(appearance);
  return {
    [FLOW_APPEARANCE_ATTR]: appearance,
    [FLOW_REVEAL_TARGET_ATTR]: revealTarget && hasReveal ? "" : undefined,
    [FLOW_REVEAL_PREVIEW_ATTR]: hasReveal && previewState ? previewState : undefined,
  };
}
