import {
  artifactSaveFailed,
  artifactSaveSucceeded,
  type ArtifactPersistencePort,
  type ArtifactPersistenceResult,
} from "@scaffold/core/ports";

import { readXBlockHandlerResponse } from "./handler-response";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";

// save_content returns validation exception text without a machine-readable code.
const SAVE_VALIDATION_ERRORS = new Set([
  "save payload must contain only artifact",
  "artifact must be a JSON object",
  "artifact.id does not match activity",
  "artifact.title is required",
  "artifact.mode is invalid",
  "artifact.content must be a JSON object",
  "artifact.mode must match artifact.content courseDocument mode",
  "artifact.content format is not supported",
  "artifact is too large to save",
]);

export function createXBlockArtifactPersistence(
  bridge: XBlockInnerBridge,
): ArtifactPersistencePort {
  return {
    saveArtifact: async (bundle): Promise<ArtifactPersistenceResult> => {
      const response = readXBlockHandlerResponse(
        await bridge.request("persistence.saveArtifact", {
          artifact: bundle.artifact,
        }),
      );
      if (response.success === false) {
        if (typeof response.error !== "string" || !response.error) {
          throw new Error("XBlock Save refusal is malformed", { cause: response });
        }
        const cause = new Error(response.error, { cause: response });
        const artifactId = bundle.artifact.id;
        if (response.error === "authoring permission required") {
          return artifactSaveFailed({ reason: "forbidden", artifactId, cause });
        }
        if (SAVE_VALIDATION_ERRORS.has(response.error)) {
          return artifactSaveFailed({ reason: "invalid-payload", artifactId, cause });
        }
        throw cause;
      }
      if (response.success !== true) {
        throw new Error("XBlock Save response did not confirm success", { cause: response });
      }
      if (typeof response.artifactRevision !== "string" || !response.artifactRevision.trim()) {
        throw new Error("XBlock Save response did not include an artifact revision", {
          cause: response,
        });
      }
      return artifactSaveSucceeded({ artifactRevision: response.artifactRevision });
    },
  };
}
