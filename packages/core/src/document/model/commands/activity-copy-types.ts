import { type EmbeddedDataId, type EmbeddedNodeId } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";
import type { Transform } from "@tiptap/pm/transform";
import {
  type DocumentEstablishmentIssue,
  type UnavailableContentRef,
} from "@/document/model/establishment";
import { type ContentIdentityRewriteLookup } from "@/document/model/identity/clone-with-new-ids";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import type { SurfaceVariantLookup } from "@/editor/surfaces/model/surface-variant-registry";
import { type LayerMutationAccess } from "@/document/model/layers/layer-editing-policy";

export interface ManagedMediaReference {
  readonly kind: "managed-source" | "media-icon";
  readonly mediaId: string;
  readonly nodeType: string;
  readonly nodeId: string | null;
  readonly path: readonly (string | number)[];
}

export type CopyActivityAssetAvailability =
  | { readonly availableMediaIds: ReadonlySet<string> }
  | { readonly hasMediaId: (mediaId: string) => boolean };

export type CopyActivitySource =
  | {
      readonly kind: "activity-document";
      readonly document: unknown;
    }
  | {
      readonly kind: "activity-surface";
      readonly surface: JSONContent;
    }
  | {
      readonly kind: "selected-activity";
      readonly node: JSONContent;
    }
  | {
      readonly kind: "selected-nodes";
      readonly nodes: readonly JSONContent[];
    };

export type CopyActivityDestination =
  | {
      readonly kind: "flow-surface";
      readonly surfaceId: EmbeddedNodeId;
      readonly insert?:
        | "end"
        | { readonly afterNodeId: EmbeddedNodeId }
        | { readonly replaceNodeId: EmbeddedNodeId };
    }
  | {
      readonly kind: "layer-slot";
      readonly ownerId: EmbeddedNodeId;
      readonly layerId?: EmbeddedNodeId;
      readonly capturedSlotId?: EmbeddedNodeId;
      readonly insert?:
        | "end"
        | "replace"
        | { readonly afterNodeId: EmbeddedNodeId }
        | { readonly replaceNodeId: EmbeddedNodeId };
    }
  | {
      readonly kind: "selection";
      readonly selection: Selection;
    };

export type CopyActivityIncompatibleFillRule =
  | "fill-occupant-must-be-exclusive"
  | "grid-not-allowed-in-cell"
  | "bounded-container-occupied";

export type CopyActivityDanglingTargetDiagnostic =
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "destination-surface";
      readonly surfaceId: string;
      readonly message: string;
    }
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "destination-slot";
      readonly ownerId: string;
      readonly actualNodeType: string | null;
      readonly message: string;
    }
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "destination-layer";
      readonly ownerId: string;
      readonly layerId: string;
      readonly detail: "layer-missing" | "layer-owner-mismatch" | "captured-slot-changed";
      readonly message: string;
    }
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "destination-node";
      readonly targetId: string;
      readonly containerId: string;
      readonly message: string;
    }
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "destination-selection";
      readonly detail: "stale-selection" | "invalid-selection" | "unavailable-destination";
      readonly message: string;
    }
  | {
      readonly reason: "dangling-target";
      readonly targetKind: "internal-reference";
      readonly nodeType: string;
      readonly nodeId: string;
      readonly referencePath: readonly (string | number)[];
      readonly message: string;
    };

export type CopyActivityDiagnostic =
  | {
      readonly reason: "incompatible-fill";
      readonly rule: CopyActivityIncompatibleFillRule;
      readonly ownerId: EmbeddedNodeId | null;
      readonly layerId: EmbeddedNodeId | null;
      readonly contentType: string;
      readonly message: string;
    }
  | {
      readonly reason: "missing-asset";
      readonly missingMediaIds: readonly string[];
      readonly references: readonly ManagedMediaReference[];
      readonly message: string;
    }
  | CopyActivityDanglingTargetDiagnostic
  | {
      readonly reason: "incompatible-slot";
      readonly detail:
        | "surface-root-insertion-refused"
        | "schema-insertion-refused"
        | "inactive-layer-target"
        | "protected-layer-structure";
      readonly message: string;
    }
  | {
      readonly reason: "unavailable-content";
      readonly unavailableContent: readonly UnavailableContentRef[];
      readonly message: string;
    }
  | {
      readonly reason: "unsupported-core-format";
      readonly documentVersion: number;
      readonly supportedVersion: number;
      readonly message: string;
    }
  | {
      readonly reason: "invalid-source";
      readonly issues: readonly DocumentEstablishmentIssue[];
      readonly message: string;
    }
  | {
      readonly reason: "empty-activity";
      readonly message: string;
    }
  | {
      readonly reason: "destination-unavailable";
      readonly detail: "editor-readonly" | "editor-destroyed";
      readonly message: string;
    };

export interface CopyActivitySuccess<TTransform extends Transform = Transform> {
  readonly tr: TTransform;
  readonly insertedNodes: readonly ProseMirrorNode[];
  readonly insertedIds: readonly EmbeddedNodeId[];
  readonly nodeIdMap: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>;
  readonly range: Readonly<{ from: number; to: number }>;
  readonly managedMediaIds: readonly string[];
}

export interface CopyActivityCapabilities {
  readonly blocks: BlockDefinitionLookup;
  readonly layouts: LayoutRegistry;
  readonly surfaces: SurfaceVariantLookup;
}

export interface CopyActivityIntoSlotInput<TTransform extends Transform = Transform> {
  readonly tr: TTransform;
  readonly source: CopyActivitySource;
  readonly destination: CopyActivityDestination;
  readonly capabilities: CopyActivityCapabilities;
  readonly identityRewrites: ContentIdentityRewriteLookup;
  readonly layerAccess: LayerMutationAccess;
  readonly assets?: CopyActivityAssetAvailability;
  readonly createId?: () => EmbeddedNodeId;
  readonly createDataId?: () => EmbeddedDataId;
}
