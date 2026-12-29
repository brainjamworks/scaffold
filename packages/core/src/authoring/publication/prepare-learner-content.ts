import type { JSONContent } from "@tiptap/core";
import {
  ScaffoldDocumentContentSchema,
  type AssessmentGroupContract,
  type AssessmentTargetContract,
  type ScaffoldDocumentContent,
} from "@scaffold/contracts";
import { Result, type Result as ResultType } from "better-result";
import type { Schema } from "@tiptap/pm/model";

import {
  checkLearnerProjectionReadiness,
  documentCapabilityLookupsFromCapabilities,
  type DocumentCapabilityLookups,
  type LearnerProjectionDestination,
} from "@/document/model/establishment";
import type {
  LearnerPublicationDestination,
  LearnerPublicationDestinationComposition,
} from "@/host/ports/learner-publication";

import {
  ArtifactSavePayloadError,
  validateLearnerPublicationPayloadSize,
  type LearnerPublicationPayloadPart,
} from "./artifact-save-bundle";
import { projectLearnerPublication, type AssessmentProjectionWarning } from "./document-projection";

export interface LearnerPreparationContext {
  readonly capabilities: DocumentCapabilityLookups;
  readonly authoringSchema: Schema;
  readonly destination?: LearnerProjectionDestination;
}

export interface PreparedLearnerContent {
  readonly canonicalDocument: ScaffoldDocumentContent;
  readonly learnerContent: JSONContent;
  readonly assessmentTargets: AssessmentTargetContract[];
  readonly assessmentGroups: AssessmentGroupContract[];
}

export type LearnerContentPreparationError =
  | {
      readonly reason: "invalid";
      readonly issues: readonly {
        readonly code: string;
        readonly message: string;
        readonly path: readonly (string | number)[];
      }[];
    }
  | {
      readonly reason: "unsupported-core-format";
      readonly documentVersion: number;
      readonly supportedVersion: number;
      readonly message: string;
    }
  | {
      readonly reason: "unavailable-content";
      readonly unavailableContent: readonly {
        readonly kind: "block" | "layout" | "surface";
        readonly capabilityId: string;
        readonly stableId: string;
        readonly path: readonly (string | number)[];
      }[];
    }
  | {
      readonly reason: "unknown-destination";
      readonly destinationId: string | null;
    }
  | {
      readonly reason: "projection-warning";
      readonly warnings: readonly AssessmentProjectionWarning[];
    }
  | {
      readonly reason: "payload-too-large";
      readonly part: LearnerPublicationPayloadPart;
      readonly measuredBytes: number;
      readonly limitBytes: number;
    };

export type LearnerContentPreparationResult = ResultType<
  PreparedLearnerContent,
  LearnerContentPreparationError
>;

export function assertValidLearnerPublicationDestination(
  destination: LearnerPublicationDestination | undefined,
): void {
  if (destination === undefined) return;
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) {
    throw new Error("Learner publication destination must be an object when provided.");
  }
  if (
    destination.destinationId !== undefined &&
    (typeof destination.destinationId !== "string" || destination.destinationId.trim().length === 0)
  ) {
    throw new Error("Learner publication destinationId must be a non-empty string when provided.");
  }
  if (destination.status === "unknown") return;
  if (destination.status !== "known") {
    throw new Error(
      `Learner publication destination has unsupported status "${String((destination as { status?: unknown }).status)}".`,
    );
  }
  if (!destination.composition || typeof destination.composition !== "object") {
    throw new Error("Known learner publication destination must provide its composition.");
  }
  documentCapabilityLookupsFromCapabilities(destination.composition.capabilities);
}

export function resolveLearnerPublicationDestination(
  destination: LearnerPublicationDestination | undefined,
  sameAppComposition: LearnerPublicationDestinationComposition,
): LearnerProjectionDestination {
  assertValidLearnerPublicationDestination(destination);
  if (destination === undefined) {
    return Object.freeze({
      status: "known" as const,
      capabilities: documentCapabilityLookupsFromCapabilities(sameAppComposition.capabilities),
    });
  }
  if (destination.status === "unknown") {
    return Object.freeze({
      status: "unknown" as const,
      ...(destination.destinationId !== undefined
        ? { destinationId: destination.destinationId.trim() }
        : {}),
    });
  }

  return Object.freeze({
    status: "known" as const,
    capabilities: documentCapabilityLookupsFromCapabilities(destination.composition.capabilities),
    ...(destination.destinationId !== undefined
      ? { destinationId: destination.destinationId.trim() }
      : {}),
  });
}

export function prepareLearnerContent(
  document: ScaffoldDocumentContent,
  context: LearnerPreparationContext,
): LearnerContentPreparationResult {
  const readiness = checkLearnerProjectionReadiness({
    workingDocument: document,
    capabilities: context.capabilities,
    authoringSchema: context.authoringSchema,
    ...(context.destination !== undefined ? { destination: context.destination } : {}),
  });
  const projection = projectLearnerPublication(
    readiness,
    context.capabilities.blocks,
    context.capabilities.surfaces,
  );

  switch (projection.status) {
    case "invalid":
      return Result.err(
        Object.freeze({
          reason: "invalid" as const,
          issues: Object.freeze(
            projection.issues.map(({ code, message, path }) =>
              Object.freeze({ code, message, path: Object.freeze([...path]) }),
            ),
          ),
        }),
      );
    case "unsupported-core-format":
      return Result.err(
        Object.freeze({
          reason: "unsupported-core-format" as const,
          documentVersion: projection.documentVersion,
          supportedVersion: projection.supportedVersion,
          message: projection.message,
        }),
      );
    case "unavailable-content":
      return Result.err(
        Object.freeze({
          reason: "unavailable-content" as const,
          unavailableContent: Object.freeze(
            projection.unavailableContent.map(({ kind, capabilityId, stableId, path }) =>
              Object.freeze({
                kind,
                capabilityId,
                stableId,
                path: Object.freeze([...path]),
              }),
            ),
          ),
        }),
      );
    case "unknown-destination":
      return Result.err(
        Object.freeze({
          reason: "unknown-destination" as const,
          destinationId: projection.destinationId,
        }),
      );
    case "supported":
      break;
  }

  if (projection.warnings.length > 0) {
    return Result.err(
      Object.freeze({
        reason: "projection-warning" as const,
        warnings: Object.freeze(
          projection.warnings.map((warning) => Object.freeze({ ...warning })),
        ),
      }),
    );
  }

  try {
    validateLearnerPublicationPayloadSize(projection);
  } catch (error) {
    if (!(error instanceof ArtifactSavePayloadError)) throw error;
    return Result.err(
      Object.freeze({
        reason: "payload-too-large" as const,
        part: error.part,
        measuredBytes: error.measuredBytes,
        limitBytes: error.limitBytes,
      }),
    );
  }

  if (readiness.status !== "supported") {
    throw new Error("Supported learner projection lost its checked canonical document.");
  }

  return Result.ok(
    Object.freeze({
      canonicalDocument: ScaffoldDocumentContentSchema.parse(readiness.canonicalDocument),
      learnerContent: projection.learnerContent,
      assessmentTargets: projection.assessmentTargets,
      assessmentGroups: projection.assessmentGroups,
    }),
  );
}
