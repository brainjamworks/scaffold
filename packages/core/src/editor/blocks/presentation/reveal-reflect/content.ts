import { RevealReflectDataSchema, type RevealReflectData } from "@scaffold/contracts";

import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

export const REVEAL_REFLECT_NODE = "reveal_reflect";
export const REVEAL_REFLECT_PROMPT_NODE = "reveal_reflect_prompt";
export const REVEAL_REFLECT_REVEAL_NODE = "reveal_reflect_reveal";
export const REVEAL_REFLECT_BLOCK_ID = "reveal-reflect";

const DEFAULT_PROMPT = "Pause and consider: what key idea would you apply first in this scenario?";
const DEFAULT_REVEAL =
  "Compare your reflection with the core takeaway: identify the underlying goal first, then test one concrete step before refining.";

export function emptyRevealReflectData(overrides?: Partial<RevealReflectData>): RevealReflectData {
  return RevealReflectDataSchema.parse(overrides ?? {});
}

export function revealReflectFieldContent(text?: string): Array<Record<string, unknown>> {
  return [
    text
      ? {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
          content: [{ type: "text", text }],
        }
      : {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
        },
  ];
}

export function createRevealReflectContent(
  overrides?: Partial<RevealReflectData>,
): Record<string, unknown> {
  return {
    type: REVEAL_REFLECT_NODE,
    attrs: {
      id: createEmbeddedNodeId(),
      data: emptyRevealReflectData(overrides),
    },
    content: [
      {
        type: REVEAL_REFLECT_PROMPT_NODE,
        attrs: { id: createEmbeddedNodeId() },
        content: revealReflectFieldContent(DEFAULT_PROMPT),
      },
      {
        type: REVEAL_REFLECT_REVEAL_NODE,
        attrs: { id: createEmbeddedNodeId() },
        content: revealReflectFieldContent(DEFAULT_REVEAL),
      },
    ],
  };
}
