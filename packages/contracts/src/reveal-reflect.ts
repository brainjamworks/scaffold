import { z } from "zod";

export const RevealReflectDataSchema = z.object({
  type: z.literal("reveal_reflect").default("reveal_reflect"),
  /** Require the learner to write a reflection before revealing the model insight. */
  requireReflectionBeforeReveal: z.boolean().default(false),
  /** Show a "Reset" action in the learner chrome once progress exists. */
  showReset: z.boolean().default(true),
});

export type RevealReflectData = z.infer<typeof RevealReflectDataSchema>;
