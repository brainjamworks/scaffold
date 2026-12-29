import {
  AssessmentLearnerSnapshotSchema,
  LearnerActivitySnapshotSchema,
  ScaffoldArtifactSchema,
  ScaffoldDocumentContentSchema,
} from "@scaffold/contracts";
import { resolveUiLocale, type ScaffoldLearnerPublication } from "@scaffold/core/ports";

import { isRecord } from "../bridge/protocol";
import { parseXBlockPublicationStatus } from "../publication-status";
import type { ScaffoldXBlockInnerInitPayload, ScaffoldXBlockView } from "../types";

export function readSupportedInitPayload(
  value: Record<string, unknown>,
  view: ScaffoldXBlockView,
): ScaffoldXBlockInnerInitPayload {
  const artifact = ScaffoldArtifactSchema.parse(value.artifact);
  const access = value.artifactAccess;
  if (!isRecord(access) || !isRecord(access.artifact)) {
    throw new Error("XBlock artifact access is missing its metadata");
  }
  const metadata = ScaffoldArtifactSchema.parse({ ...access.artifact, content: null });
  const mediaContext = value.mediaContext;
  const resolvedMedia = isRecord(value.resolvedMedia)
    ? Object.fromEntries(
        Object.entries(value.resolvedMedia).flatMap(([id, url]) =>
          typeof url === "string" ? [[id, url]] : [],
        ),
      )
    : undefined;
  const state =
    view === "student" && isRecord(value.initialLearnerState) ? value.initialLearnerState : {};
  const assessment =
    state.assessmentSnapshot === undefined
      ? undefined
      : AssessmentLearnerSnapshotSchema.parse(state.assessmentSnapshot);
  const activity =
    state.learnerActivitySnapshot === undefined
      ? undefined
      : LearnerActivitySnapshotSchema.safeParse(state.learnerActivitySnapshot);
  if (activity && !activity.success) {
    console.error("Invalid Open edX learner activity bootstrap snapshot", activity.error);
  }
  const candidates: readonly unknown[] = Array.isArray(value.uiLocaleCandidates)
    ? value.uiLocaleCandidates
    : [];
  return {
    view,
    uiLocale: resolveUiLocale(
      ...candidates.filter((candidate): candidate is string => typeof candidate === "string"),
    ),
    artifact,
    artifactAccess: {
      status: "supported",
      artifact: { id: metadata.id, mode: metadata.mode, title: metadata.title },
    },
    ...(mediaContext === "runtime" || mediaContext === "preview" || mediaContext === "authoring"
      ? { mediaContext }
      : {}),
    ...(resolvedMedia === undefined ? {} : { resolvedMedia }),
    ...(typeof value.protocolVersion === "number"
      ? { protocolVersion: value.protocolVersion }
      : {}),
    initialLearnerState: {
      ...(assessment ? { assessmentSnapshot: assessment } : {}),
      ...(activity?.success ? { learnerActivitySnapshot: activity.data } : {}),
    },
    learnerPublication: readLearnerPublication(value.learnerPublication),
    ...(view === "studio"
      ? { publicationStatus: parseXBlockPublicationStatus(value.publicationStatus) }
      : {}),
  };
}

function readLearnerPublication(value: unknown): ScaffoldLearnerPublication {
  if (isRecord(value)) {
    switch (value.status) {
      case "supported":
        return {
          status: value.status,
          learnerContent: ScaffoldDocumentContentSchema.parse(value.learnerContent),
        };
      case "not-published":
        return { status: value.status };
      case "invalid":
        if (isUnknownArray(value.issues) && value.issues.every(isPublicationIssue)) {
          return { status: value.status, issues: value.issues };
        }
        break;
      case "unavailable-content":
        if (
          isUnknownArray(value.unavailableContent) &&
          value.unavailableContent.every(isUnavailableContentRef)
        ) {
          return { status: value.status, unavailableContent: value.unavailableContent };
        }
        break;
      case "unsupported-core-format":
        if (
          typeof value.documentVersion === "number" &&
          Number.isInteger(value.documentVersion) &&
          typeof value.supportedVersion === "number" &&
          Number.isInteger(value.supportedVersion) &&
          typeof value.message === "string"
        ) {
          return {
            status: value.status,
            documentVersion: value.documentVersion,
            supportedVersion: value.supportedVersion,
            message: value.message,
          };
        }
        break;
    }
  }
  throw new Error("XBlock learner publication is invalid", { cause: value });
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isPublicationPath(value: unknown): value is (string | number)[] {
  return (
    isUnknownArray(value) &&
    value.every((part) => typeof part === "string" || typeof part === "number")
  );
}

function isPublicationIssue(
  value: unknown,
): value is Extract<ScaffoldLearnerPublication, { status: "invalid" }>["issues"][number] {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    typeof value.message === "string" &&
    isPublicationPath(value.path)
  );
}

function isUnavailableContentRef(
  value: unknown,
): value is Extract<
  ScaffoldLearnerPublication,
  { status: "unavailable-content" }
>["unavailableContent"][number] {
  return (
    isRecord(value) &&
    (value.kind === "block" || value.kind === "layout" || value.kind === "surface") &&
    typeof value.capabilityId === "string" &&
    typeof value.stableId === "string" &&
    isPublicationPath(value.path)
  );
}
