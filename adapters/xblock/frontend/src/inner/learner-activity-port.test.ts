import type { LearnerActivityPort, LearnerActivitySaveRequest } from "@scaffold/core/ports";
import { describe, expect, it } from "vite-plus/test";

import type { XBlockBridgeRequestType } from "../bridge/protocol";
import { createXBlockLearnerActivityPort } from "./learner-activity-port";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";

const snapshot = {
  snapshotVersion: 1 as const,
  artifactId: "artifact-1",
  activities: {
    block_000001: {
      activityKind: "checklist",
      data: { checked: { "item-1": true } },
      completed: false,
      updatedAt: "2026-07-17T12:30:45+00:00",
    },
  },
};

const authoritativeRecord = {
  activityKind: "checklist",
  data: { checked: { "item-1": true } },
  completed: true,
  updatedAt: "2026-07-17T12:35:00+00:00",
};

class RecordingBridge implements XBlockInnerBridge {
  constructor(
    private readonly respond: (type: XBlockBridgeRequestType, payload: unknown) => unknown,
  ) {}

  readonly requests: Array<{ type: XBlockBridgeRequestType; payload: unknown }> = [];

  destroy(): void {}
  requestHostScroll(): void {}

  async request(type: XBlockBridgeRequestType, payload: unknown): Promise<unknown> {
    this.requests.push({ type, payload });
    return this.respond(type, payload);
  }

  sendReady(): void {}
  reportHeight(): void {}
  reportDirty(): void {}
  reportFatalError(): void {}
}

describe("createXBlockLearnerActivityPort", () => {
  it("loads null when the host has no persisted snapshot", async () => {
    const bridge = new RecordingBridge(() => null);
    const port: LearnerActivityPort = createXBlockLearnerActivityPort(bridge);

    await expect(port.load({ artifactId: "artifact-1" })).resolves.toBeNull();
    expect(bridge.requests).toEqual([
      {
        type: "learnerActivity.load",
        payload: { artifactId: "artifact-1" },
      },
    ]);
  });

  it("parses a complete strict snapshot from the host", async () => {
    const bridge = new RecordingBridge(() => snapshot);
    const port = createXBlockLearnerActivityPort(bridge);

    await expect(port.load({ artifactId: "artifact-1" })).resolves.toEqual(snapshot);
  });

  it.each([
    {
      response: [],
      issue: { code: "invalid_type", path: [], expected: "object", received: "array" },
    },
    {
      response: { ...snapshot, provider: "xblock" },
      issue: { code: "unrecognized_keys", path: [], keys: ["provider"] },
    },
    {
      response: { ...snapshot, snapshotVersion: 2 },
      issue: { code: "invalid_literal", path: ["snapshotVersion"], expected: 1 },
    },
  ])("reports the snapshot schema issue $issue.code", async ({ response, issue }) => {
    const port = createXBlockLearnerActivityPort(new RecordingBridge(() => response));

    await expect(port.load({ artifactId: "artifact-1" })).rejects.toMatchObject({
      name: "ZodError",
      issues: [issue],
    });
  });

  it("rejects a snapshot for a foreign artifact", async () => {
    const port = createXBlockLearnerActivityPort(
      new RecordingBridge(() => ({ ...snapshot, artifactId: "artifact-2" })),
    );

    await expect(port.load({ artifactId: "artifact-1" })).rejects.toMatchObject({
      message: "XBlock learner activity load returned a foreign artifact snapshot",
    });
  });

  it("propagates rejected host loads", async () => {
    const failure = new Error("load denied");
    const port = createXBlockLearnerActivityPort(
      new RecordingBridge(() => Promise.reject(failure)),
    );

    await expect(port.load({ artifactId: "artifact-1" })).rejects.toBe(failure);
  });

  it("saves the exact port request without a client timestamp", async () => {
    const bridge = new RecordingBridge(() => authoritativeRecord);
    const port = createXBlockLearnerActivityPort(bridge);
    const request: LearnerActivitySaveRequest = {
      artifactId: "artifact-1",
      blockId: "block_000001",
      record: {
        activityKind: "checklist",
        data: { checked: { "item-1": true } },
        completed: true,
      },
    };

    await expect(port.save(request)).resolves.toEqual(authoritativeRecord);
    expect(bridge.requests).toEqual([
      {
        type: "learnerActivity.save",
        payload: request,
      },
    ]);
    expect(bridge.requests[0]?.payload).not.toHaveProperty("record.updatedAt");
  });

  const saveRequest: LearnerActivitySaveRequest = {
    artifactId: "artifact-1",
    blockId: "block_000001",
    record: { activityKind: "checklist", data: {}, completed: false },
  };

  it("propagates explicit handler refusals before parsing activity data", async () => {
    const port = createXBlockLearnerActivityPort(
      new RecordingBridge(() => ({ success: false, error: "Activity access denied" })),
    );
    const refusal = { name: "Error", message: "Activity access denied" };
    await expect(port.load({ artifactId: saveRequest.artifactId })).rejects.toMatchObject(refusal);
    await expect(port.save(saveRequest)).rejects.toMatchObject(refusal);
  });

  it.each([
    {
      response: null,
      issues: [{ code: "invalid_type", path: [], expected: "object", received: "null" }],
    },
    {
      response: { ...authoritativeRecord, score: 1 },
      issues: [{ code: "unrecognized_keys", path: [], keys: ["score"] }],
    },
    {
      response: { ...authoritativeRecord, updatedAt: "2026-07-17T12:35:00" },
      issues: [
        { code: "invalid_string", path: ["updatedAt"], validation: "datetime" },
        { code: "invalid_string", path: ["updatedAt"], validation: "regex" },
      ],
    },
  ])("reports the save record schema issues for $response", async ({ response, issues }) => {
    const port = createXBlockLearnerActivityPort(new RecordingBridge(() => response));

    await expect(port.save(saveRequest)).rejects.toMatchObject({ name: "ZodError", issues });
  });

  it("rejects a save record without an authoritative timestamp", async () => {
    const port = createXBlockLearnerActivityPort(
      new RecordingBridge(() => ({ ...authoritativeRecord, updatedAt: null })),
    );

    await expect(port.save(saveRequest)).rejects.toMatchObject({
      message: "XBlock learner activity save did not return an authoritative timestamp",
    });
  });
});
