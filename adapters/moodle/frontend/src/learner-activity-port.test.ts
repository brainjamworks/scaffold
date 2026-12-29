// @vitest-environment happy-dom

import type { LearnerActivitySaveRecord, LearnerActivitySaveRequest } from "@scaffold/core/ports";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createMoodleLearnerActivityPort } from "./learner-activity-port";

afterEach(() => {
  delete window.ScaffoldMoodleAjax;
});

describe("createMoodleLearnerActivityPort", () => {
  it("loads the complete strict snapshot for the exact Moodle activity and artifact", async () => {
    const snapshot = {
      snapshotVersion: 1 as const,
      artifactId: "moodle-artifact",
      activities: {},
    };
    const call = vi.fn(async (_methodName: string, _args: Record<string, unknown>) => ({
      success: true,
      snapshotJson: JSON.stringify(snapshot),
    }));
    window.ScaffoldMoodleAjax = {
      call,
    };

    const port = createMoodleLearnerActivityPort(42);

    await expect(port.load({ artifactId: "moodle-artifact" })).resolves.toEqual(snapshot);
    expect(call).toHaveBeenCalledWith("mod_scaffold_load_learner_activity", {
      cmid: 42,
      artifactid: "moodle-artifact",
    });
  });

  it("saves the timestamp-free record and returns the authoritative Moodle record", async () => {
    const authoritativeRecord = {
      activityKind: "checklist",
      data: { checked: { "item-1": true } },
      completed: true,
      updatedAt: "2026-07-17T14:15:00Z",
    };
    const call = vi.fn(async (_methodName: string, _args: Record<string, unknown>) => ({
      success: true,
      recordJson: JSON.stringify(authoritativeRecord),
    }));
    window.ScaffoldMoodleAjax = {
      call,
    };

    const port = createMoodleLearnerActivityPort(42);
    const record: LearnerActivitySaveRecord = {
      activityKind: "checklist",
      data: { checked: { "item-1": true } },
      completed: true,
    };

    await expect(
      port.save({ artifactId: "moodle-artifact", blockId: "checklist-1", record }),
    ).resolves.toEqual(authoritativeRecord);
    expect(call).toHaveBeenCalledWith("mod_scaffold_save_learner_activity", {
      cmid: 42,
      artifactid: "moodle-artifact",
      blockid: "checklist-1",
      recordjson: JSON.stringify(record),
    });
    const savedArgs = call.mock.calls[0]?.[1];
    expect(savedArgs).toBeDefined();
    expect(JSON.parse(String(savedArgs?.["recordjson"]))).not.toHaveProperty("updatedAt");
  });

  it("preserves the SyntaxError for malformed snapshot JSON", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({ success: true, snapshotJson: "not-json" }),
    };

    await expect(
      createMoodleLearnerActivityPort(42).load({ artifactId: "moodle-artifact" }),
    ).rejects.toThrow(SyntaxError);
  });

  it("preserves the SyntaxError for malformed record JSON", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({ success: true, recordJson: "not-json" }),
    };

    await expect(
      createMoodleLearnerActivityPort(42).save({
        artifactId: "moodle-artifact",
        blockId: "checklist-1",
        record: { activityKind: "checklist", data: {}, completed: false },
      }),
    ).rejects.toThrow(SyntaxError);
  });

  it.each([
    { snapshotJson: undefined, issue: { code: "invalid_type", path: [], received: "null" } },
    { snapshotJson: null, issue: { code: "invalid_type", path: [], received: "null" } },
    { snapshotJson: "", issue: { code: "invalid_type", path: [], received: "null" } },
    { snapshotJson: "null", issue: { code: "invalid_type", path: [], received: "null" } },
    {
      snapshotJson: JSON.stringify({ snapshotVersion: 1, artifactId: "moodle-artifact" }),
      issue: { code: "invalid_type", path: ["activities"], received: "undefined" },
    },
    {
      snapshotJson: JSON.stringify({
        snapshotVersion: 2,
        artifactId: "moodle-artifact",
        activities: {},
      }),
      issue: { code: "invalid_literal", path: ["snapshotVersion"], expected: 1 },
    },
    {
      snapshotJson: JSON.stringify({
        snapshotVersion: 1,
        artifactId: "moodle-artifact",
        activities: {},
        assessmentSnapshot: {},
      }),
      issue: { code: "unrecognized_keys", path: [], keys: ["assessmentSnapshot"] },
    },
  ])("reports the snapshot schema issue for $snapshotJson", async ({ snapshotJson, issue }) => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({ success: true, snapshotJson }),
    };

    await expect(
      createMoodleLearnerActivityPort(42).load({ artifactId: "moodle-artifact" }),
    ).rejects.toMatchObject({ name: "ZodError", issues: [issue] });
  });

  it("rejects a snapshot for a foreign artifact", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({
        success: true,
        snapshotJson: JSON.stringify({
          snapshotVersion: 1,
          artifactId: "foreign-artifact",
          activities: {},
        }),
      }),
    };

    await expect(
      createMoodleLearnerActivityPort(42).load({ artifactId: "moodle-artifact" }),
    ).rejects.toMatchObject({
      message: "Moodle learner activity load returned a foreign artifact snapshot",
    });
  });

  it("propagates an unexpected host defect unchanged", async () => {
    const defect = new TypeError("unexpected bridge defect");
    window.ScaffoldMoodleAjax = {
      call: async () => {
        throw defect;
      },
    };

    await expect(
      createMoodleLearnerActivityPort(42).load({ artifactId: "moodle-artifact" }),
    ).rejects.toBe(defect);
  });

  const saveRequest = {
    artifactId: "moodle-artifact",
    blockId: "checklist-1",
    record: { activityKind: "checklist", data: {}, completed: false },
  } satisfies LearnerActivitySaveRequest;

  it.each([undefined, null, "", "null"])(
    "reports null save data for recordJson %j",
    async (recordJson) => {
      window.ScaffoldMoodleAjax = {
        call: async () =>
          recordJson === undefined ? { success: true } : { success: true, recordJson },
      };
      await expect(createMoodleLearnerActivityPort(42).save(saveRequest)).rejects.toMatchObject({
        name: "ZodError",
        issues: [{ code: "invalid_type", path: [], expected: "object", received: "null" }],
      });
    },
  );

  it("propagates explicit service refusals before parsing activity data", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({ success: false, error: "Activity access denied" }),
    };
    const port = createMoodleLearnerActivityPort(42);
    const refusal = { name: "MoodleServiceError", message: "Activity access denied" };
    await expect(port.load({ artifactId: saveRequest.artifactId })).rejects.toMatchObject(refusal);
    await expect(port.save(saveRequest)).rejects.toMatchObject(refusal);
  });

  it("reports an unexpected save response field", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({
        success: true,
        recordJson: JSON.stringify({
          ...saveRequest.record,
          updatedAt: "2026-07-17T14:15:00Z",
          score: 1,
        }),
      }),
    };

    await expect(createMoodleLearnerActivityPort(42).save(saveRequest)).rejects.toMatchObject({
      name: "ZodError",
      issues: [{ code: "unrecognized_keys", path: [], keys: ["score"] }],
    });
  });

  it("rejects a save record without an authoritative timestamp", async () => {
    window.ScaffoldMoodleAjax = {
      call: async () => ({
        success: true,
        recordJson: JSON.stringify({ ...saveRequest.record, updatedAt: null }),
      }),
    };

    await expect(createMoodleLearnerActivityPort(42).save(saveRequest)).rejects.toMatchObject({
      message: "Moodle learner activity save did not return an authoritative timestamp",
    });
  });
});
