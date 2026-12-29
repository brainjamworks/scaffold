import type { SurfaceVariantDefinition } from "../surface-variant-definition";
import { createSurfaceDocumentTree } from "../surface-document-tree";

export const PAGE_ACTIVITY_SURFACE_VARIANT = "page-activity" as const;

export const pageActivitySurfaceDefinition = {
  id: PAGE_ACTIVITY_SURFACE_VARIANT,
  modes: ["page"],
  title: "Activity",
  description: "Compact single-surface page body for focused interactive activities.",
  documentTree: createSurfaceDocumentTree({ directRichText: true }),
  createSurface: ({ surfaceId }) => ({
    type: "surface",
    attrs: { id: surfaceId, variant: PAGE_ACTIVITY_SURFACE_VARIANT },
    content: [{ type: "paragraph" }],
  }),
} satisfies SurfaceVariantDefinition;
