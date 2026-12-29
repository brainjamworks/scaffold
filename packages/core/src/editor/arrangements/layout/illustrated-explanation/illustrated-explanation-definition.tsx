import {
  AlignLeftIcon as AlignLeft,
  AlignRightIcon as AlignRight,
  BoundingBoxIcon as BoundingBox,
  ColumnsIcon as Columns,
  EyeIcon as Eye,
  ImageIcon as Image,
  SquareIcon as Square,
  StackIcon as Stack,
  TextAlignLeftIcon as TextAlignLeft,
} from "@phosphor-icons/react";
import type { ResolvedPos } from "@tiptap/pm/model";

import { PRESENTATION_VISUAL_ACTION_IDS } from "@/document/model/document-tree/definition";
import { defineConfiguration } from "@/editor/configuration/definition";

import type { LayoutDefinition } from "../model/layout-definition";
import {
  createIllustratedExplanationContent,
  createIllustratedExplanationSection,
} from "./illustrated-explanation-content";
import { IllustratedExplanationOptionsSchema } from "./illustrated-explanation-options";

export const illustratedExplanationLayoutDefinition = {
  id: "illustrated-explanation",
  title: "Illustrated explanation",
  description: "Pair editable narrative explanation with an illustrative visual",
  icon: Image,
  category: "layout",
  keywords: ["illustrated", "explanation", "split", "media", "image", "editorial", "flow"],
  documentTree: Object.freeze({
    presentation: Object.freeze({ actionIds: PRESENTATION_VISUAL_ACTION_IDS }),
  }),
  placeholders: {
    heading: "Write a section heading",
    paragraph: ({ $pos }) =>
      resolveIllustratedExplanationSectionRoleFromPos($pos) === "media"
        ? "Add an editorial caption or source note..."
        : "Explain the concept clearly alongside the illustration...",
  },
  configuration: defineConfiguration({
    attr: "options",
    schema: IllustratedExplanationOptionsSchema,
    sheet: {
      title: "Illustrated explanation settings",
      sections: [{ id: "illustrated-explanation", title: "Illustrated explanation" }],
      defaultOpenSections: ["illustrated-explanation"],
    },
    controls: [
      {
        kind: "select",
        name: "mediaPosition",
        label: "Media placement",
        options: [
          { value: "start", label: "Left", icon: AlignLeft },
          { value: "end", label: "Right", icon: AlignRight },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "illustrated-explanation" },
        },
      },
      {
        kind: "select",
        name: "proportion",
        label: "Proportion",
        options: [
          { value: "balanced", label: "Balanced", icon: Columns },
          { value: "text-wide", label: "Wide text", icon: TextAlignLeft },
          { value: "media-wide", label: "Wide media", icon: Image },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "illustrated-explanation" },
        },
      },
      {
        kind: "select",
        name: "surface",
        label: "Surface",
        options: [
          { value: "plain", label: "Plain", icon: Square },
          { value: "tinted", label: "Tinted", icon: BoundingBox },
        ],
        placement: {
          sheet: { section: "illustrated-explanation" },
        },
      },
      {
        kind: "select",
        name: "appearance",
        label: "Appearance",
        description: "Optional subtle reveal when this layout enters the learner view.",
        options: [
          { value: "none", label: "None", icon: Square },
          { value: "fade", label: "Fade", icon: Eye },
          { value: "stagger", label: "Stagger", icon: Stack },
        ],
        placement: {
          quickMenu: { presentation: "menu" },
          sheet: { section: "illustrated-explanation" },
        },
      },
    ],
  }),
  section: {
    label: "Section",
    addLabel: "Add section",
    create: ({ index }) => createIllustratedExplanationSection(index),
  },
  createContent: (input) => createIllustratedExplanationContent(input?.options),
} satisfies LayoutDefinition;

function resolveIllustratedExplanationSectionRoleFromPos($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === "section") {
      const role = ancestor.attrs["role"];
      return typeof role === "string" && role.length > 0 ? role : null;
    }
  }
  return null;
}
