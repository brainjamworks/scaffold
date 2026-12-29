import type { EmbeddedNodeId, ScaffoldDocumentContent } from "@scaffold/contracts";
import type { LearnerPublicationPayloadPart } from "@/authoring/publication/artifact-save-bundle";
import type { AssessmentProjectionWarning } from "@/authoring/publication/document-projection";
import type {
  PresentationCompilationError,
  PresentationPlaybackBlockedError,
} from "@/presentation/model";

export interface AuthorPreviewPreparationInput {
  readonly document: ScaffoldDocumentContent;
  readonly revision: number;
  readonly surfaceId: EmbeddedNodeId;
}

export type AuthorPreviewFailure =
  | PresentationCompilationError
  | PresentationPlaybackBlockedError
  | { readonly reason: "preview-not-active"; readonly surfaceId: EmbeddedNodeId }
  | { readonly reason: "preview-load-superseded"; readonly surfaceId: EmbeddedNodeId }
  | { readonly reason: "preview-not-slideshow"; readonly mode: "page" }
  | {
      readonly reason: "preview-surface-not-current";
      readonly surfaceId: EmbeddedNodeId;
      readonly currentSurfaceIds: readonly EmbeddedNodeId[];
    }
  | {
      readonly reason: "preview-document-invalid";
      readonly issues: readonly {
        readonly code: string;
        readonly path: readonly (string | number)[];
        readonly message: string;
      }[];
    }
  | {
      readonly reason: "preview-unsupported-core-format";
      readonly documentVersion: number;
      readonly supportedVersion: number;
      readonly message: string;
    }
  | {
      readonly reason: "preview-unavailable-content";
      readonly unavailableContent: readonly {
        readonly kind: "block" | "layout" | "surface";
        readonly capabilityId: string;
        readonly stableId: string;
        readonly path: readonly (string | number)[];
      }[];
    }
  | {
      readonly reason: "preview-unknown-destination";
      readonly destinationId: string | null;
    }
  | {
      readonly reason: "preview-projection-warning";
      readonly warnings: readonly AssessmentProjectionWarning[];
    }
  | {
      readonly reason: "preview-payload-too-large";
      readonly part: LearnerPublicationPayloadPart;
      readonly measuredBytes: number;
      readonly limitBytes: number;
    }
  | { readonly reason: "preview-runtime-unavailable"; readonly cause: unknown }
  | { readonly reason: "preview-services-unavailable"; readonly cause: unknown };
