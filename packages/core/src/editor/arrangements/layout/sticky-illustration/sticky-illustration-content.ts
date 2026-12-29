import type { JSONContent } from "@tiptap/core";

import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";

import {
  defaultHighlightForStepIndex,
  readStickyIllustrationOptions,
  type StickyIllustrationHighlight,
} from "./sticky-illustration-options";

const DEFAULT_EXPLANATION_STEP_COUNT = 3;

export function createStickyIllustrationContent(
  options: Record<string, unknown> | undefined,
): JSONContent {
  const normalized = readStickyIllustrationOptions(options);
  const explanationCount = readPositiveInteger(options?.["steps"], DEFAULT_EXPLANATION_STEP_COUNT);

  return {
    type: "layout",
    attrs: {
      id: createEmbeddedNodeId(),
      variant: "sticky-illustration",
      options: normalized,
    },
    content: [
      createStickyIllustrationMediaSection(),
      ...Array.from({ length: explanationCount }, (_, stepIndex) =>
        createStickyIllustrationExplanationSection(stepIndex),
      ),
    ],
  };
}

export function createStickyIllustrationMediaSection(): JSONContent {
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

export function createStickyIllustrationExplanationSection(
  stepIndex: number,
  highlightOverride?: StickyIllustrationHighlight,
): JSONContent {
  const normalizedIndex = Number.isInteger(stepIndex) && stepIndex >= 0 ? stepIndex : 0;
  const highlight = highlightOverride ?? defaultHighlightForStepIndex(normalizedIndex);

  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: "explanation",
      label: `Explanation ${normalizedIndex + 1}`,
      options: {
        highlight,
        highlightLabel: "",
      },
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

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}
