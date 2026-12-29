import { z } from "zod";

import {
  FLOW_APPEARANCES,
  FlowAppearanceSchema,
  type FlowAppearance,
} from "../shared/model/flow-appearance";

export { FLOW_APPEARANCES, type FlowAppearance };

export const ILLUSTRATED_EXPLANATION_MEDIA_POSITIONS = ["end", "start"] as const;
export type IllustratedExplanationMediaPosition =
  (typeof ILLUSTRATED_EXPLANATION_MEDIA_POSITIONS)[number];

export const ILLUSTRATED_EXPLANATION_PROPORTIONS = ["balanced", "text-wide", "media-wide"] as const;
export type IllustratedExplanationProportion = (typeof ILLUSTRATED_EXPLANATION_PROPORTIONS)[number];

export const ILLUSTRATED_EXPLANATION_SURFACES = ["plain", "tinted"] as const;
export type IllustratedExplanationSurface = (typeof ILLUSTRATED_EXPLANATION_SURFACES)[number];

export const IllustratedExplanationOptionsSchema = z.object({
  mediaPosition: z.enum(ILLUSTRATED_EXPLANATION_MEDIA_POSITIONS).default("end"),
  proportion: z.enum(ILLUSTRATED_EXPLANATION_PROPORTIONS).default("balanced"),
  surface: z.enum(ILLUSTRATED_EXPLANATION_SURFACES).default("plain"),
  appearance: FlowAppearanceSchema,
});

export type IllustratedExplanationOptions = z.infer<typeof IllustratedExplanationOptionsSchema>;

export function readIllustratedExplanationOptions(value: unknown): IllustratedExplanationOptions {
  const parsed = IllustratedExplanationOptionsSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return {
    mediaPosition: "end",
    proportion: "balanced",
    surface: "plain",
    appearance: "none",
  };
}
