import { z } from "zod";
import {
  EmbeddedNodeIdSchema,
  ImageBlockAttrsSchema,
  type ImageBlockAttrs,
} from "@scaffold/contracts";

/**
 * Attrs schema for the shared `selectable_choice` Tiptap node.
 *
 * Used by choice-style nodes whose visible label lives in child field
 * content. Optional visual media is public authored content that stays on the
 * choice node; correctness and gated feedback are private data owned by the
 * ancestor assessment block.
 */
export const SelectableChoiceAttrsSchema = z.object({
  id: EmbeddedNodeIdSchema,
});

export type SelectableChoiceAttrs = z.input<typeof SelectableChoiceAttrsSchema>;

export function parseSelectableChoiceMedia(raw: unknown): ImageBlockAttrs | null {
  const parsed = ImageBlockAttrsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
