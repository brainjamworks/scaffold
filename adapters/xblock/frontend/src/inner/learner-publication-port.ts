import { parseXBlockPublicationStatus } from "../publication-status";
import type {
  LearnerPublishFailure,
  LearnerPublicationPayload,
  LearnerPublicationPort,
  LearnerPublicationStatus,
} from "@scaffold/core/ports";
import {
  learnerPublicationStatusSucceeded,
  learnerPublishFailed,
  learnerPublishSucceeded,
} from "@scaffold/core/ports";

import { readXBlockHandlerResponse } from "./handler-response";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";

export function createXBlockLearnerPublicationPort(
  bridge: XBlockInnerBridge,
  initialStatus: LearnerPublicationStatus,
): LearnerPublicationPort {
  let authoritativeStatus = initialStatus;
  return {
    async getStatus() {
      return learnerPublicationStatusSucceeded(authoritativeStatus);
    },

    async publish(payload: LearnerPublicationPayload) {
      const response = readXBlockHandlerResponse(
        await bridge.request("publication.publish", payload),
      );
      if (response.success === false) {
        return learnerPublishFailed(publicationHandlerFailure(response.error, payload));
      }
      if (response.success !== true) {
        throw new Error("XBlock Publish response did not confirm success");
      }
      const publishedStatus = parseXBlockPublicationStatus(response.publicationStatus);
      if (
        publishedStatus.publishedArtifactRevision === null ||
        publishedStatus.publishedArtifactRevision !== payload.sourceArtifactRevision
      ) {
        throw new Error(
          "XBlock Publish response did not confirm publication of the source revision",
        );
      }
      authoritativeStatus = publishedStatus;
      return learnerPublishSucceeded(authoritativeStatus);
    },
  };
}

function publicationHandlerFailure(
  value: unknown,
  payload: LearnerPublicationPayload,
): LearnerPublishFailure {
  if (typeof value !== "string") {
    throw new Error("XBlock publication refusal is malformed", { cause: value });
  }
  const message = value;
  const cause = new Error(message);
  if (message === "stale-artifact-revision") {
    return {
      reason: "stale-artifact-revision",
      artifactId: payload.artifact.id,
      sourceArtifactRevision: payload.sourceArtifactRevision,
      cause,
    };
  }
  if (message === "authoring permission required") {
    return { reason: "forbidden", artifactId: payload.artifact.id, cause };
  }
  if (message.startsWith("invalid-publication: ")) {
    return { reason: "invalid-payload", artifactId: payload.artifact.id, cause };
  }
  if (message === "publication-write-failed") {
    return { reason: "write-aborted", artifactId: payload.artifact.id, cause };
  }
  throw new Error(`Unknown XBlock publication refusal: ${message}`, { cause });
}
