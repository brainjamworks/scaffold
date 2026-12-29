import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { z } from "zod";

import {
  FLOW_APPEARANCES,
  FlowAppearanceSchema,
  type FlowAppearance,
} from "../shared/model/flow-appearance";

export { FLOW_APPEARANCES, type FlowAppearance };

export const STICKY_ILLUSTRATION_MEDIA_POSITIONS = ["start", "end"] as const;
export type StickyIllustrationMediaPosition = (typeof STICKY_ILLUSTRATION_MEDIA_POSITIONS)[number];

export const STICKY_ILLUSTRATION_PROPORTIONS = ["balanced", "media-wide", "text-wide"] as const;
export type StickyIllustrationProportion = (typeof STICKY_ILLUSTRATION_PROPORTIONS)[number];

export const STICKY_ILLUSTRATION_SURFACES = ["plain", "tinted"] as const;
export type StickyIllustrationSurface = (typeof STICKY_ILLUSTRATION_SURFACES)[number];

export const STICKY_ILLUSTRATION_HIGHLIGHTS = [
  "full",
  "top",
  "center",
  "bottom",
  "left",
  "right",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;
export type StickyIllustrationHighlight = (typeof STICKY_ILLUSTRATION_HIGHLIGHTS)[number];

export const STICKY_ILLUSTRATION_DEFAULT_STEP_HIGHLIGHTS: readonly StickyIllustrationHighlight[] =
  Object.freeze(["top", "center", "bottom", "left", "right", "full"]);

export type StickyIllustrationSectionRole = "media" | "explanation";

export const StickyIllustrationOptionsSchema = z.object({
  mediaPosition: z.enum(STICKY_ILLUSTRATION_MEDIA_POSITIONS).default("start"),
  proportion: z.enum(STICKY_ILLUSTRATION_PROPORTIONS).default("balanced"),
  surface: z.enum(STICKY_ILLUSTRATION_SURFACES).default("plain"),
  appearance: FlowAppearanceSchema,
});

export type StickyIllustrationOptions = z.infer<typeof StickyIllustrationOptionsSchema>;

export const StickyIllustrationSectionOptionsSchema = z.object({
  highlight: z.enum(STICKY_ILLUSTRATION_HIGHLIGHTS).default("full"),
  highlightLabel: z.string().default(""),
});

export type StickyIllustrationSectionOptions = z.infer<
  typeof StickyIllustrationSectionOptionsSchema
>;

export interface StickyIllustrationStepSummary {
  readonly sectionId: string;
  readonly orderIndex: number;
  readonly highlight: StickyIllustrationHighlight;
  readonly highlightLabel: string;
  readonly resolvedLabel: string;
}

const HIGHLIGHT_DISPLAY_LABELS: Readonly<Record<StickyIllustrationHighlight, string>> =
  Object.freeze({
    full: "Full illustration",
    top: "Top region",
    center: "Center region",
    bottom: "Bottom region",
    left: "Left region",
    right: "Right region",
    "top-left": "Top-left region",
    "top-right": "Top-right region",
    "bottom-left": "Bottom-left region",
    "bottom-right": "Bottom-right region",
  });

export function readStickyIllustrationOptions(value: unknown): StickyIllustrationOptions {
  const parsed = StickyIllustrationOptionsSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return {
    mediaPosition: "start",
    proportion: "balanced",
    surface: "plain",
    appearance: "none",
  };
}

export function readStickyIllustrationSectionOptions(
  value: unknown,
): StickyIllustrationSectionOptions {
  const parsed = StickyIllustrationSectionOptionsSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return {
    highlight: "full",
    highlightLabel: "",
  };
}

export function readStickyIllustrationSectionRole(value: unknown): StickyIllustrationSectionRole {
  return value === "media" ? "media" : "explanation";
}

export function formatStickyIllustrationHighlightLabel(
  highlight: StickyIllustrationHighlight,
): string {
  return HIGHLIGHT_DISPLAY_LABELS[highlight];
}

export function defaultHighlightForStepIndex(stepIndex: number): StickyIllustrationHighlight {
  const normalizedIndex = Number.isInteger(stepIndex) && stepIndex >= 0 ? stepIndex : 0;
  return (
    STICKY_ILLUSTRATION_DEFAULT_STEP_HIGHLIGHTS[
      normalizedIndex % STICKY_ILLUSTRATION_DEFAULT_STEP_HIGHLIGHTS.length
    ] ?? "full"
  );
}

export function findPrimaryMediaSectionIndex(layoutNode: ProseMirrorNode | null): number {
  if (!layoutNode) return -1;
  for (let index = 0; index < layoutNode.childCount; index += 1) {
    const child = layoutNode.child(index);
    if (
      child.type.name === "section" &&
      readStickyIllustrationSectionRole(child.attrs["role"]) === "media"
    ) {
      return index;
    }
  }
  return -1;
}

export function findPrimaryMediaSectionId(layoutNode: ProseMirrorNode | null): string | null {
  if (!layoutNode) return null;
  const index = findPrimaryMediaSectionIndex(layoutNode);
  if (index < 0) return null;
  const id = layoutNode.child(index).attrs["id"];
  return typeof id === "string" && id.length > 0 ? id : null;
}

export function isStickyIllustrationExplanationSection(section: ProseMirrorNode): boolean {
  return (
    section.type.name === "section" &&
    readStickyIllustrationSectionRole(section.attrs["role"]) === "explanation"
  );
}

/**
 * Sticky illustration section reorder invariant:
 * - Media sections are never moved.
 * - Explanations after the primary media section cannot move ahead of or onto it.
 * - Historical documents with an explanation placed before primary media preserve
 *   their content and allow moving that misplaced explanation after primary media.
 */
export function canReorderStickyIllustrationSection(input: {
  readonly layout: ProseMirrorNode;
  readonly section: ProseMirrorNode;
  readonly sourceIndex: number;
  readonly targetIndex: number;
}): boolean {
  if (!isStickyIllustrationExplanationSection(input.section)) return false;
  const primaryMediaIndex = findPrimaryMediaSectionIndex(input.layout);
  if (primaryMediaIndex < 0) return true;
  if (input.sourceIndex > primaryMediaIndex && input.targetIndex <= primaryMediaIndex) {
    return false;
  }
  return true;
}

export function readStickyIllustrationSteps(
  layoutNode: ProseMirrorNode | null,
): readonly StickyIllustrationStepSummary[] {
  if (!layoutNode) return [];

  const steps: StickyIllustrationStepSummary[] = [];
  for (let index = 0; index < layoutNode.childCount; index += 1) {
    const child = layoutNode.child(index);
    if (child.type.name !== "section") continue;
    if (readStickyIllustrationSectionRole(child.attrs["role"]) === "media") continue;

    const sectionId = child.attrs["id"];
    if (typeof sectionId !== "string" || sectionId.length === 0) continue;

    const options = readStickyIllustrationSectionOptions(child.attrs["options"]);
    const orderIndex = steps.length;
    const customLabel = options.highlightLabel.trim();
    const headingText = extractSectionHeadingText(child);
    const sectionLabel =
      typeof child.attrs["label"] === "string" ? child.attrs["label"].trim() : "";
    const resolvedLabel =
      customLabel || headingText || sectionLabel || `Explanation ${orderIndex + 1}`;

    steps.push({
      sectionId,
      orderIndex,
      highlight: options.highlight,
      highlightLabel: customLabel,
      resolvedLabel,
    });
  }

  return steps;
}

function extractSectionHeadingText(sectionNode: ProseMirrorNode): string {
  let headingText = "";
  sectionNode.descendants((node) => {
    if (headingText.length > 0) return false;
    if (node.type.name === "heading") {
      const text = node.textContent.trim();
      if (text.length > 0) {
        headingText = text;
        return false;
      }
    }
    return true;
  });
  return headingText;
}
