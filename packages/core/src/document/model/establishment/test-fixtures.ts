import { ColumnsIcon } from "@phosphor-icons/react";
import { z } from "zod";
import type { BlockDefinition } from "@/editor/blocks/block-definition";
import { defineLayout } from "@/editor/arrangements/layout/model/layout-definition";
import { normalizeSurfaceDefinition } from "@/editor/surfaces/model/surface-variant-definition";
import type { CourseMode } from "@/schemas/course-document";
import type { DocumentCapabilityLookups } from "./document-capability-lookups";

export function requireFixture<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Required test fixture is missing.");
  return value;
}

export function requireFixtureRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("Expected a test fixture record.");
  }
  return value;
}

const knownBlockDefinition: BlockDefinition = {
  nodeType: "known_block",
  title: "Known",
  attrSchemas: { data: z.object({ count: z.number() }) },
};

const knownLayoutDefinition = defineLayout({
  id: "known-layout",
  title: "Known Layout",
  description: "A layout for establishment fixtures.",
  icon: ColumnsIcon,
  createContent: () => ({ type: "known_block", attrs: { data: { count: 1 } } }),
});

export function knownSurfaceDefinition(mode: CourseMode) {
  return normalizeSurfaceDefinition({
    id: "known-surface",
    modes: [mode],
    title: "Known Surface",
    description: "A surface for establishment fixtures.",
    settingsSchema: z.object({}),
    createSurface: () => ({ type: "surface", attrs: { variant: "known-surface" } }),
  });
}

export function createTestCapabilities(): DocumentCapabilityLookups {
  const surface = knownSurfaceDefinition("page");
  return {
    blocks: {
      getByNodeType: (type) =>
        type === knownBlockDefinition.nodeType ? knownBlockDefinition : undefined,
    },
    layouts: {
      getById: (id) => (id === knownLayoutDefinition.id ? knownLayoutDefinition : undefined),
      getForNode: () => undefined,
    },
    surfaces: { get: (id) => (id === surface.id ? surface : undefined) },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
