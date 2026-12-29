import {
  AlignLeftIcon as AlignLeft,
  AlignRightIcon as AlignRight,
  BoundingBoxIcon as BoundingBox,
  ColumnsIcon as Columns,
  EyeIcon as Eye,
  ImageIcon as Image,
  SelectionIcon as Selection,
  SquareIcon as Square,
  StackIcon as Stack,
  TextAlignLeftIcon as TextAlignLeft,
} from "@phosphor-icons/react";
import type { ResolvedPos } from "@tiptap/pm/model";
import { z } from "zod";

import { updateNodeSettingsChecked } from "@/document/model/commands/settings";
import { PRESENTATION_VISUAL_ACTION_IDS } from "@/document/model/document-tree/definition";
import { defineConfiguration } from "@/editor/configuration/definition";

import type { LayoutDefinition, LayoutSectionPolicy } from "../model/layout-definition";
import {
  createStickyIllustrationContent,
  createStickyIllustrationExplanationSection,
} from "./sticky-illustration-content";
import {
  canReorderStickyIllustrationSection,
  formatStickyIllustrationHighlightLabel,
  isStickyIllustrationExplanationSection,
  readStickyIllustrationSectionOptions,
  readStickyIllustrationSectionRole,
  readStickyIllustrationSteps,
  STICKY_ILLUSTRATION_HIGHLIGHTS,
  StickyIllustrationOptionsSchema,
  StickyIllustrationSectionOptionsSchema,
} from "./sticky-illustration-options";

const StickyIllustrationSectionEditSchema = StickyIllustrationSectionOptionsSchema.extend({
  sectionRole: z.enum(["media", "explanation"]).default("explanation"),
});

export const stickyIllustrationLayoutDefinition = {
  id: "sticky-illustration",
  title: "Sticky illustration",
  description: "Keep an illustration alongside step-by-step explanations",
  icon: Columns,
  category: "layout",
  keywords: [
    "sticky",
    "illustration",
    "scrollytelling",
    "walkthrough",
    "explanation",
    "diagram",
    "media",
    "flow",
  ],
  documentTree: Object.freeze({
    presentation: Object.freeze({ actionIds: PRESENTATION_VISUAL_ACTION_IDS }),
  }),
  placeholders: {
    heading: "Write an explanation heading",
    paragraph: ({ $pos }) =>
      resolveStickyIllustrationSectionRoleFromPos($pos) === "media"
        ? "Add a figure caption or source note..."
        : "Explain what the learner should notice in the illustration...",
  },
  configuration: defineConfiguration({
    attr: "options",
    schema: StickyIllustrationOptionsSchema,
    sheet: {
      title: "Sticky illustration settings",
      sections: [{ id: "sticky-illustration", title: "Sticky illustration" }],
      defaultOpenSections: ["sticky-illustration"],
    },
    controls: [
      {
        kind: "select",
        name: "mediaPosition",
        label: "Illustration placement",
        options: [
          { value: "start", label: "Left", icon: AlignLeft },
          { value: "end", label: "Right", icon: AlignRight },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "sticky-illustration" },
        },
      },
      {
        kind: "select",
        name: "proportion",
        label: "Proportion",
        options: [
          { value: "balanced", label: "Balanced", icon: Columns },
          { value: "media-wide", label: "Wide illustration", icon: Image },
          { value: "text-wide", label: "Wide explanation", icon: TextAlignLeft },
        ],
        placement: {
          quickMenu: { presentation: "segmented" },
          sheet: { section: "sticky-illustration" },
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
          sheet: { section: "sticky-illustration" },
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
          sheet: { section: "sticky-illustration" },
        },
      },
    ],
  }),
  section: {
    label: "Explanation",
    addLabel: "Add explanation",
    policy: Object.freeze<LayoutSectionPolicy>({
      canDuplicate: ({ section }) => isStickyIllustrationExplanationSection(section),
      canDelete: ({ section }) => isStickyIllustrationExplanationSection(section),
      canMove: ({ section }) => isStickyIllustrationExplanationSection(section),
      canReorder: canReorderStickyIllustrationSection,
      supportsMenu: ({ section }) => isStickyIllustrationExplanationSection(section),
      supportsSettings: ({ section }) => isStickyIllustrationExplanationSection(section),
    }),
    create: ({ layout }) =>
      createStickyIllustrationExplanationSection(readStickyIllustrationSteps(layout).length),
    configuration: defineConfiguration({
      attr: "options",
      schema: StickyIllustrationSectionOptionsSchema,
      editSchema: StickyIllustrationSectionEditSchema,
      read: ({ target }) => {
        const role = readStickyIllustrationSectionRole(target.node.attrs["role"]);
        const options = readStickyIllustrationSectionOptions(target.node.attrs["options"]);
        return {
          ...options,
          sectionRole: role,
        };
      },
      apply: ({ tr, target, attr, schema, value }) => {
        const role = readStickyIllustrationSectionRole(target.node.attrs["role"]);
        if (role === "media") {
          return {
            ok: false,
            issue: {
              code: "unsupported_section_settings_target",
              message: "Illustration sections do not support highlight settings.",
            },
          };
        }
        const parsed = StickyIllustrationSectionEditSchema.safeParse(value);
        if (!parsed.success) {
          return {
            ok: false,
            issue: {
              code: "invalid_settings_value",
              message: parsed.error.message,
            },
          };
        }
        const nodeId = target.node.attrs["id"];
        if (typeof nodeId !== "string") {
          return {
            ok: false,
            issue: {
              code: "missing_settings_target_id",
              message: "The settings target has no id.",
            },
          };
        }
        return updateNodeSettingsChecked({
          tr,
          nodeId,
          nodeType: target.node.type.name,
          attr,
          schema,
          value: {
            highlight: parsed.data.highlight,
            highlightLabel: parsed.data.highlightLabel,
          },
        });
      },
      sheet: {
        title: "Explanation highlight",
        sections: [{ id: "sticky-illustration-step", title: "Illustration highlight" }],
        defaultOpenSections: ["sticky-illustration-step"],
      },
      controls: [
        {
          kind: "select",
          name: "highlight",
          label: "Illustration highlight",
          description:
            "Region emphasized on the sticky illustration while reading this explanation.",
          visibleWhen: { name: "sectionRole", equals: "explanation" },
          options: STICKY_ILLUSTRATION_HIGHLIGHTS.map((value) => ({
            value,
            label: formatStickyIllustrationHighlightLabel(value),
            icon: Selection,
          })),
          placement: {
            quickMenu: { presentation: "menu" },
            sheet: { section: "sticky-illustration-step" },
          },
        },
        {
          kind: "text",
          name: "highlightLabel",
          label: "Highlight caption",
          placeholder: "Defaults to the explanation heading",
          visibleWhen: { name: "sectionRole", equals: "explanation" },
          placement: {
            sheet: { section: "sticky-illustration-step" },
          },
        },
      ],
    }),
  },
  createContent: (input) => createStickyIllustrationContent(input?.options),
} satisfies LayoutDefinition;

function resolveStickyIllustrationSectionRoleFromPos($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const ancestor = $pos.node(depth);
    if (ancestor.type.name === "section") {
      const role = ancestor.attrs["role"];
      return typeof role === "string" && role.length > 0 ? role : null;
    }
  }
  return null;
}
