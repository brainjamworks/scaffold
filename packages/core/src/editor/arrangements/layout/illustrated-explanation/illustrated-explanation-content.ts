import type { JSONContent } from "@tiptap/core";

import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  createBlankLayer,
  createLayerWithContent,
} from "@/document/model/layers/layer-construction";

import { readIllustratedExplanationOptions } from "./illustrated-explanation-options";

export function createIllustratedExplanationContent(
  options: Record<string, unknown> | undefined,
): JSONContent {
  const normalized = readIllustratedExplanationOptions(options);
  const sectionCount = readPositiveInteger(options?.["sections"], 2);

  return {
    type: "layout",
    attrs: {
      id: createEmbeddedNodeId(),
      variant: "illustrated-explanation",
      options: normalized,
    },
    content: Array.from({ length: sectionCount }, (_, index) => {
      if (index === 0) return createIllustratedExplanationNarrativeSection();
      if (index === 1) return createIllustratedExplanationMediaSection();
      return createIllustratedExplanationSection(index);
    }),
  };
}

export function createIllustratedExplanationNarrativeSection(): JSONContent {
  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: "explanation",
      label: "Explanation",
      options: {},
    },
    content: [
      createLayerWithContent([
        {
          type: "heading",
          attrs: {
            id: createEmbeddedNodeId(),
            level: 2,
          },
        },
        {
          type: "paragraph",
          attrs: {
            id: createEmbeddedNodeId(),
          },
        },
      ]),
    ],
  };
}

export function createIllustratedExplanationMediaSection(): JSONContent {
  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: "media",
      label: "Illustration",
      options: {},
    },
    content: [
      createLayerWithContent([
        {
          type: "image_block",
          attrs: {
            id: createEmbeddedNodeId(),
            data: null,
          },
        },
        {
          type: "paragraph",
          attrs: {
            id: createEmbeddedNodeId(),
          },
        },
      ]),
    ],
  };
}

export function createIllustratedExplanationSection(index: number): JSONContent {
  const isMedia = index === 1;
  const label = index === 0 ? "Explanation" : isMedia ? "Illustration" : `Section ${index + 1}`;

  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: isMedia ? "media" : "explanation",
      label,
      options: {},
    },
    content: [createBlankLayer()],
  };
}

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}
