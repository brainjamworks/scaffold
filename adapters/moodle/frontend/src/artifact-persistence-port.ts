import {
  artifactSaveFailed,
  artifactSaveSucceeded,
  type ArtifactPersistencePort,
  type ArtifactPersistenceResult,
} from "@scaffold/core/ports";

import { MoodleServiceError, moodleCall, type MoodleAjaxResponse } from "./api";

export function createMoodleArtifactPersistence(cmid: number): ArtifactPersistencePort {
  return {
    saveArtifact: async (bundle): Promise<ArtifactPersistenceResult> => {
      let response: MoodleAjaxResponse;
      try {
        response = await moodleCall("mod_scaffold_save_content", {
          cmid,
          artifactjson: JSON.stringify(bundle.artifact),
        });
      } catch (cause) {
        if (
          cause instanceof MoodleServiceError &&
          (cause.service.errorCode === "invalidparameter" ||
            cause.service.errorCode === "nopermissions")
        ) {
          return artifactSaveFailed({
            reason: cause.service.errorCode === "nopermissions" ? "forbidden" : "invalid-payload",
            artifactId: bundle.artifact.id,
            cause,
          });
        }
        throw cause;
      }
      if (response.success !== true) {
        throw new Error("Moodle Save response did not confirm success", { cause: response });
      }
      if (typeof response.artifactRevision !== "string" || !response.artifactRevision.trim()) {
        throw new Error("Moodle Save response did not include an artifact revision", {
          cause: response,
        });
      }
      return artifactSaveSucceeded({ artifactRevision: response.artifactRevision });
    },
  };
}
