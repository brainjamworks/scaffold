import {
  ArticleIcon as Article,
  BoundingBoxIcon as BoundingBox,
  EyeIcon as Eye,
  SelectionIcon as Selection,
  SquareIcon as Square,
  StackIcon as Stack,
  TextAlignCenterIcon as TextAlignCenter,
  TextAlignLeftIcon as TextAlignLeft,
} from "@phosphor-icons/react";
import type { ResolvedPos } from "@tiptap/pm/model";

import { PRESENTATION_VISUAL_ACTION_IDS } from "@/document/model/document-tree/definition";
import { defineConfiguration } from "@/editor/configuration/definition";

import type { LayoutDefinition } from "../model/layout-definition";
import { createEditorialLeadContent, createEditorialLeadSection } from "./editorial-lead-content";
import { EditorialLeadOptionsSchema } from "./editorial-lead-options";

export const editorialLeadLayoutDefinition = {
  id: "editorial-lead",
  title: "Editorial lead",
  description: "Open a page with an editorial headline, deck, and supporting context",
  icon: Article,
  category: "layout",
  keywords: ["editorial", "lead", "opener", "intro", "headline", "hero", "flow"],
  documentTree: Object.freeze({
    presentation: Object.freeze({ actionIds: PRESENTATION_VISUAL_ACTION_IDS }),
  }),
  placeholders: {
    heading: "Write an editorial headline",
    paragraph: ({ $pos }) =>
      resolveEditorialLeadSectionRoleFromPos($pos) === "lead"
        ? "Introduce the lesson in a clear opening deck..."
        : "Add supporting context, framing notes, or key takeaways...",
  },
  configuration: defineConfiguration({
    attr: "options",
    schema: EditorialLeadOptionsSchema,
    sheet: {
      title: "Editorial lead settings",
      sections: [{ id: "editorial-lead", title: "Editorial lead" }],
      defaultOpenSections: ["editorial-lead"],
    },
    controls: [
      {
        kind: "select",
        name: "tone",
        label: "Tone",
        options: [
          { value: "default", label: "Clean", icon: Square },
          { value: "accent", label: "Accent", icon: Selection },
          { value: "subtle", label: "Tinted", icon: BoundingBox },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "editorial-lead" },
        },
      },
      {
        kind: "select",
        name: "alignment",
        label: "Alignment",
        options: [
          { value: "start", label: "Asymmetric", icon: TextAlignLeft },
          { value: "center", label: "Centred", icon: TextAlignCenter },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "editorial-lead" },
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
          sheet: { section: "editorial-lead" },
        },
      },
    ],
  }),
  section: {
    label: "Section",
    addLabel: "Add section",
    create: ({ index }) => createEditorialLeadSection(index),
  },
  createContent: (input) => createEditorialLeadContent(input?.options),
} satisfies LayoutDefinition;

function resolveEditorialLeadSectionRoleFromPos($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === "section") {
      const role = ancestor.attrs["role"];
      return typeof role === "string" && role.length > 0 ? role : null;
    }
  }
  return null;
}
