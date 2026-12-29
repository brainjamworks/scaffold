import { z } from "zod";

import {
  FLOW_APPEARANCES,
  FlowAppearanceSchema,
  type FlowAppearance,
} from "../shared/model/flow-appearance";

export { FLOW_APPEARANCES, type FlowAppearance };

export const EDITORIAL_LEAD_TONES = ["default", "accent", "subtle"] as const;
export type EditorialLeadTone = (typeof EDITORIAL_LEAD_TONES)[number];

export const EDITORIAL_LEAD_ALIGNMENTS = ["start", "center"] as const;
export type EditorialLeadAlignment = (typeof EDITORIAL_LEAD_ALIGNMENTS)[number];

export const EditorialLeadOptionsSchema = z.object({
  tone: z.enum(EDITORIAL_LEAD_TONES).default("default"),
  alignment: z.enum(EDITORIAL_LEAD_ALIGNMENTS).default("start"),
  appearance: FlowAppearanceSchema,
});

export type EditorialLeadOptions = z.infer<typeof EditorialLeadOptionsSchema>;

export function readEditorialLeadOptions(value: unknown): EditorialLeadOptions {
  const parsed = EditorialLeadOptionsSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return {
    tone: "default",
    alignment: "start",
    appearance: "none",
  };
}
