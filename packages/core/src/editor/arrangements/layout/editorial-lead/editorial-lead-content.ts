import type { JSONContent } from "@tiptap/core";

import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  createBlankLayer,
  createLayerWithContent,
} from "@/document/model/layers/layer-construction";

import { readEditorialLeadOptions } from "./editorial-lead-options";

export function createEditorialLeadContent(
  options: Record<string, unknown> | undefined,
): JSONContent {
  const normalized = readEditorialLeadOptions(options);
  const sectionCount = readPositiveInteger(options?.["sections"], 2);

  return {
    type: "layout",
    attrs: {
      id: createEmbeddedNodeId(),
      variant: "editorial-lead",
      options: normalized,
    },
    content: Array.from({ length: sectionCount }, (_, index) =>
      index === 0 ? createEditorialLeadPrimarySection() : createEditorialLeadSection(index),
    ),
  };
}

export function createEditorialLeadPrimarySection(): JSONContent {
  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: "lead",
      label: "Lead",
      options: {},
    },
    content: [
      createLayerWithContent([
        {
          type: "heading",
          attrs: {
            id: createEmbeddedNodeId(),
            level: 1,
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

export function createEditorialLeadSection(index: number): JSONContent {
  const isPrimary = index === 0;
  const label = isPrimary ? "Lead" : index === 1 ? "Context" : `Section ${index + 1}`;

  return {
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: isPrimary ? "lead" : "supporting",
      label,
      options: {},
    },
    content: [createBlankLayer()],
  };
}

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}
