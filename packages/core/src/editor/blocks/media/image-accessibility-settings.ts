import { ImageBlockAttrsSchema, type ImageBlockAttrs } from "@scaffold/contracts";
import { z } from "zod";

import { updateNodeSettingsChecked } from "@/document/model/commands/settings";
import type { SettingsSheetApply } from "@/editor/configuration/settings-sheet";

import { imageSourceKey, parseImageBlockData } from "./ImageBlockModel";

export const imageAccessibilityDraftSchema = z.object({
  source: z.string().nullable(),
  originalAlt: z.string().nullable(),
  alt: z.string(),
  decorative: z.boolean(),
});

export function readImageAccessibilityDraft(raw: unknown) {
  const image = parseImageBlockData(raw);
  return {
    source: image ? imageSourceKey(image) : null,
    originalAlt: image?.alt ?? null,
    alt: image?.alt ?? "",
    decorative: image?.alt === "",
  };
}

export const applyImageAccessibilitySettings: SettingsSheetApply = (input) => {
  const current = parseImageBlockData(input.target.node.attrs[input.attr]);
  if (!current) {
    return {
      ok: false,
      issue: { code: "missing_image_data", message: "Add an image before editing alt text." },
    };
  }

  const draft = imageAccessibilityDraftSchema.parse(input.value);
  if (draft.source !== imageSourceKey(current) || draft.originalAlt !== (current.alt ?? null)) {
    return {
      ok: false,
      issue: {
        code: "stale_image_accessibility_draft",
        message: "The image or its alt text changed. Close and reopen Image settings to review it.",
      },
    };
  }

  const { alt: originalAlt, ...source } = current;
  let value: ImageBlockAttrs = source;
  if (draft.decorative) {
    value = { ...source, alt: "" };
  } else if (draft.alt.trim() || (draft.alt !== "" && draft.alt === originalAlt)) {
    value = { ...source, alt: draft.alt };
  }

  if (value.alt === current.alt) return { ok: true, tr: input.tr };

  const nodeId = input.target.node.attrs["id"];
  if (typeof nodeId !== "string") {
    throw new Error("Resolved Image settings target has no stable id.");
  }
  return updateNodeSettingsChecked({
    tr: input.tr,
    nodeId,
    nodeType: input.target.node.type.name,
    attr: input.attr,
    schema: ImageBlockAttrsSchema,
    value,
  });
};
