import type { Schema } from "@tiptap/pm/model";

import type { LearnerPublicationDestinationComposition } from "@/host/ports/learner-publication";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import type { SurfaceVariantLookup } from "@/editor/surfaces/model/surface-variant-registry";

export interface DocumentCapabilityLookups {
  readonly blocks: BlockDefinitionLookup;
  readonly layouts: Pick<LayoutRegistry, "getById" | "getForNode">;
  readonly surfaces: SurfaceVariantLookup;
}

type PublicationCapabilities = LearnerPublicationDestinationComposition["capabilities"];

interface LearnerProjectionCapabilityLookups {
  readonly blocks: PublicationCapabilities["blocks"]["registry"];
  readonly layouts: PublicationCapabilities["layouts"]["registry"];
  readonly surfaces: PublicationCapabilities["surfaces"]["registry"];
}

export interface KnownLearnerProjectionDestination {
  readonly status: "known";
  readonly capabilities: LearnerProjectionCapabilityLookups;
  readonly destinationId?: string;
}

export interface UnknownLearnerProjectionDestination {
  readonly status: "unknown";
  readonly destinationId?: string;
}

export type LearnerProjectionDestination =
  | KnownLearnerProjectionDestination
  | UnknownLearnerProjectionDestination;

export interface EstablishAuthoringDocumentInput {
  readonly canonicalDocument: unknown;
  readonly capabilities: DocumentCapabilityLookups;
  readonly authoringSchema: Schema;
}

export interface CanonicalizeAuthoringDocumentInput {
  readonly workingDocument: unknown;
  readonly capabilities: DocumentCapabilityLookups;
  readonly authoringSchema: Schema;
}

export interface CheckLearnerProjectionReadinessInput extends CanonicalizeAuthoringDocumentInput {
  readonly destination?: LearnerProjectionDestination;
}

export function documentCapabilityLookupsFromCapabilities<
  Blocks extends LearnerProjectionCapabilityLookups["blocks"],
  Layouts extends LearnerProjectionCapabilityLookups["layouts"],
  Surfaces extends LearnerProjectionCapabilityLookups["surfaces"],
>(capabilities: {
  readonly blocks: { readonly registry: Blocks };
  readonly layouts: { readonly registry: Layouts };
  readonly surfaces: { readonly registry: Surfaces };
}): Readonly<{ blocks: Blocks; layouts: Layouts; surfaces: Surfaces }> {
  if (
    !capabilities ||
    typeof capabilities !== "object" ||
    typeof capabilities.blocks?.registry?.getByNodeType !== "function" ||
    typeof capabilities.layouts?.registry?.getById !== "function" ||
    typeof capabilities.layouts?.registry?.getForNode !== "function" ||
    typeof capabilities.surfaces?.registry?.get !== "function"
  ) {
    throw new Error(
      "Destination composition must provide resolved block, layout, and surface registries.",
    );
  }

  return Object.freeze({
    blocks: capabilities.blocks.registry,
    layouts: capabilities.layouts.registry,
    surfaces: capabilities.surfaces.registry,
  });
}
