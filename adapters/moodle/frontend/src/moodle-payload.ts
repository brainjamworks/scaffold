import { useEffect, useState } from "react";

import {
  AssessmentLearnerSnapshotSchema,
  LearnerActivitySnapshotSchema,
} from "@scaffold/contracts";
import {
  ScaffoldArtifactSchema,
  ScaffoldDocumentContentSchema,
  type ScaffoldArtifact,
} from "@scaffold/core/format";
import type { ScaffoldLearnerPublication } from "@scaffold/core/ports";

import { MoodleResponseEnvelopeError, MoodleServiceError, moodleCall } from "./api";
import { isRecord } from "./bridge/protocol";
import {
  InvalidMoodlePublicationStatus,
  parseMoodlePublicationStatus,
} from "./learner-publication-port";
import type {
  MoodleApplicationConfig,
  MoodleArtifactAccess,
  MoodleArtifactMetadata,
  MoodlePayload,
} from "./types";

class InvalidMoodlePayload extends Error {}

type PayloadLoadState =
  | { status: "loading" }
  | { status: "loaded"; payload: MoodlePayload }
  | { status: "service-failure"; cause: MoodleServiceError }
  | { status: "invalid-response"; cause: InvalidMoodlePayload | MoodleResponseEnvelopeError }
  | { status: "defect"; cause: unknown };

export function useMoodlePayload(config: MoodleApplicationConfig) {
  const { cmid, surface } = config;
  const [request, setRequest] = useState({ cmid, surface });
  const [completion, setCompletion] = useState<{
    request: typeof request;
    state: PayloadLoadState;
  }>();
  const matchesConfig = request.cmid === cmid && request.surface === surface;
  if (!matchesConfig) setRequest({ cmid, surface });

  useEffect(() => {
    let cancelled = false;
    function complete(state: PayloadLoadState) {
      if (!cancelled) setCompletion({ request, state });
    }

    function invalidResponse(cause: InvalidMoodlePayload | MoodleResponseEnvelopeError) {
      console.error("Invalid Scaffold Moodle payload.", { ...request, cause });
      complete({ status: "invalid-response", cause });
    }

    void moodleCall("mod_scaffold_get_payload", {
      cmid: request.cmid,
      purpose: request.surface,
    }).then(
      (response) => {
        if (cancelled) return;
        try {
          complete({ status: "loaded", payload: parsePayload(response, request.surface) });
        } catch (cause) {
          if (cause instanceof InvalidMoodlePayload) {
            invalidResponse(cause);
          } else {
            complete({ status: "defect", cause });
          }
        }
      },
      (cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof MoodleResponseEnvelopeError) {
          invalidResponse(cause);
          return;
        }
        complete(
          cause instanceof MoodleServiceError
            ? { status: "service-failure", cause }
            : { status: "defect", cause },
        );
      },
    );

    return () => {
      cancelled = true;
    };
  }, [request]);

  const state: PayloadLoadState =
    matchesConfig && completion?.request === request ? completion.state : { status: "loading" };
  if (state.status === "defect") throw state.cause;

  return {
    state,
    retry: () => {
      if (state.status === "service-failure") {
        setRequest((current) => (current === request ? { ...request } : current));
      }
    },
  };
}

function parsePayloadField(response: Record<string, unknown>, field: string): unknown {
  const value = response[field];
  if (typeof value !== "string")
    throw new InvalidMoodlePayload(`Missing Moodle payload field: ${field}`);
  try {
    return JSON.parse(value);
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause;
    throw new InvalidMoodlePayload(`Invalid JSON in Moodle payload field: ${field}`, { cause });
  }
}

function parsePayload(
  response: Record<string, unknown>,
  surface: MoodleApplicationConfig["surface"],
): MoodlePayload {
  if (response.success !== true)
    throw new InvalidMoodlePayload("Missing Moodle payload success flag.");
  const artifactAccess = parseArtifactAccess(parsePayloadField(response, "artifactAccessJson"));
  const isSupported = artifactAccess.status === "supported";
  if (surface === "learner" && !isJsonNull(response.artifactJson)) {
    throw new InvalidMoodlePayload("Learner payload must not include a canonical artifact.");
  }
  if (surface === "authoring" && !isSupported && !isJsonNull(response.artifactJson)) {
    throw new InvalidMoodlePayload("Withheld Scaffold content must not include an artifact.");
  }
  const parsedArtifact =
    surface === "authoring" && isSupported
      ? ScaffoldArtifactSchema.safeParse(parsePayloadField(response, "artifactJson"))
      : null;
  if (parsedArtifact && !parsedArtifact.success) {
    throw new InvalidMoodlePayload("Invalid Scaffold artifact.", { cause: parsedArtifact.error });
  }
  const artifact = parsedArtifact?.data ?? null;
  if (
    surface === "authoring" &&
    artifact &&
    !artifactMatchesMetadata(artifact, artifactAccess.artifact)
  ) {
    throw new InvalidMoodlePayload("Scaffold artifact metadata does not match its access result.");
  }
  const assessmentSnapshot =
    surface === "learner" && isSupported
      ? readPayloadSchema(
          AssessmentLearnerSnapshotSchema.safeParse(
            parsePayloadField(response, "assessmentSnapshotJson"),
          ),
          "assessmentSnapshotJson",
        )
      : undefined;
  const learnerActivitySnapshot =
    surface === "learner" && isSupported
      ? readPayloadSchema(
          LearnerActivitySnapshotSchema.safeParse(
            parsePayloadField(response, "learnerActivitySnapshotJson"),
          ),
          "learnerActivitySnapshotJson",
        )
      : undefined;
  const learnerPublication =
    surface === "learner"
      ? parseLearnerPublication(parsePayloadField(response, "learnerPublicationJson"))
      : undefined;
  const publicationStatus =
    surface === "authoring" && isSupported ? readPublicationStatus(response) : undefined;
  if (
    surface === "learner" &&
    !isSupported &&
    learnerPublication?.status !== artifactAccess.status
  ) {
    throw new InvalidMoodlePayload(
      "Learner publication does not match the artifact access result.",
    );
  }
  return {
    artifactAccess,
    artifact,
    ...(assessmentSnapshot === undefined ? {} : { assessmentSnapshot }),
    ...(learnerActivitySnapshot === undefined ? {} : { learnerActivitySnapshot }),
    ...(learnerPublication === undefined ? {} : { learnerPublication }),
    ...(publicationStatus === undefined ? {} : { publicationStatus }),
  };
}

function readPayloadSchema<T>(
  result: { success: true; data: T } | { success: false; error: unknown },
  field: string,
): T {
  if (result.success) return result.data;
  throw new InvalidMoodlePayload(`Invalid Moodle payload field: ${field}`, { cause: result.error });
}

function readPublicationStatus(response: Record<string, unknown>) {
  const value = parsePayloadField(response, "publicationStatusJson");
  try {
    return parseMoodlePublicationStatus(value);
  } catch (cause) {
    if (!(cause instanceof InvalidMoodlePublicationStatus)) throw cause;
    throw new InvalidMoodlePayload("Invalid Moodle publication status.", { cause });
  }
}

function parseLearnerPublication(value: unknown): ScaffoldLearnerPublication {
  if (!isRecord(value)) {
    throw new InvalidMoodlePayload("Learner publication must be a JSON object.");
  }
  switch (value.status) {
    case "supported": {
      const content = ScaffoldDocumentContentSchema.safeParse(value.learnerContent);
      if (content.success) {
        return { status: value.status, learnerContent: content.data };
      }
      throw new InvalidMoodlePayload("Invalid learner publication content.", {
        cause: content.error,
      });
    }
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
  throw new InvalidMoodlePayload("Learner publication status is invalid.");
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

function parseArtifactAccess(value: unknown): MoodleArtifactAccess {
  if (!isRecord(value)) {
    throw new InvalidMoodlePayload("Artifact access must be a JSON object.");
  }

  const access = value;
  const artifact = parseArtifactMetadata(access["artifact"]);
  if (
    access["status"] === "supported" ||
    access["status"] === "not-published" ||
    access["status"] === "invalid"
  ) {
    return { status: access["status"], artifact };
  }
  if (
    access["status"] === "unsupported-core-format" &&
    typeof access["documentVersion"] === "number" &&
    Number.isInteger(access["documentVersion"]) &&
    typeof access["supportedVersion"] === "number" &&
    Number.isInteger(access["supportedVersion"])
  ) {
    return {
      status: "unsupported-core-format",
      artifact,
      documentVersion: access["documentVersion"],
      supportedVersion: access["supportedVersion"],
    };
  }

  throw new InvalidMoodlePayload("Artifact access status is invalid.");
}

function parseArtifactMetadata(value: unknown): MoodleArtifactMetadata {
  if (!isRecord(value)) {
    throw new InvalidMoodlePayload("Artifact access metadata must be a JSON object.");
  }
  const metadata = value;
  if (
    typeof metadata["id"] !== "string" ||
    typeof metadata["title"] !== "string" ||
    (metadata["mode"] !== "page" &&
      metadata["mode"] !== "slideshow" &&
      metadata["mode"] !== "branching")
  ) {
    throw new InvalidMoodlePayload("Artifact access metadata is invalid.");
  }
  return {
    id: metadata["id"],
    title: metadata["title"],
    mode: metadata["mode"],
  };
}

function artifactMatchesMetadata(
  artifact: ScaffoldArtifact,
  metadata: MoodleArtifactMetadata,
): boolean {
  return (
    artifact.id === metadata.id &&
    artifact.title === metadata.title &&
    artifact.mode === metadata.mode
  );
}

function isJsonNull(value: unknown): boolean {
  return typeof value === "string" && value.trim() === "null";
}
