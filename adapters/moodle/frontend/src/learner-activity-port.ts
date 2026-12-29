import { LearnerActivityRecordSchema, LearnerActivitySnapshotSchema } from "@scaffold/contracts";
import type { LearnerActivityPort } from "@scaffold/core/ports";

import { moodleCall } from "./api";

function parseActivityResponseField(value: unknown): unknown {
  return typeof value === "string" && value ? JSON.parse(value) : null;
}

export function createMoodleLearnerActivityPort(cmid: number): LearnerActivityPort {
  return {
    load: async (request) => {
      const response = await moodleCall("mod_scaffold_load_learner_activity", {
        cmid,
        artifactid: request.artifactId,
      });
      const snapshot = LearnerActivitySnapshotSchema.parse(
        parseActivityResponseField(response.snapshotJson),
      );
      if (snapshot.artifactId !== request.artifactId) {
        throw new Error("Moodle learner activity load returned a foreign artifact snapshot");
      }
      return snapshot;
    },
    save: async (request) => {
      const response = await moodleCall("mod_scaffold_save_learner_activity", {
        cmid,
        artifactid: request.artifactId,
        blockid: request.blockId,
        recordjson: JSON.stringify(request.record),
      });
      const record = LearnerActivityRecordSchema.parse(
        parseActivityResponseField(response.recordJson),
      );
      if (record.updatedAt === null) {
        throw new Error("Moodle learner activity save did not return an authoritative timestamp");
      }
      return record;
    },
  };
}
