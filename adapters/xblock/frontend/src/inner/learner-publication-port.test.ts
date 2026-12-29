import { describe, expect, it } from "vite-plus/test";

import type {
  LearnerPublicationPayload,
  LearnerPublicationStatus,
  LearnerPublicationStatusResult,
  LearnerPublishResult,
} from "@scaffold/core/ports";

import { parseXBlockPublicationStatus } from "../publication-status";
import { createXBlockLearnerPublicationPort } from "./learner-publication-port";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";

const initialStatus = {
  currentArtifactRevision: "revision-1",
  publishedArtifactRevision: null,
  publishedAt: null,
};

const payload: LearnerPublicationPayload = {
  sourceArtifactRevision: "revision-1",
  artifact: {
    id: "usage-v1",
    title: "Published title",
    mode: "page",
  },
  learnerContent: { type: "doc", content: [] },
  assessmentTargets: [],
  assessmentGroups: [],
};

class PublicationBridge implements XBlockInnerBridge {
  readonly requests: Array<{ type: string; payload: unknown }> = [];

  constructor(private readonly response: unknown) {}

  destroy(): void {}
  requestHostScroll(): void {}
  sendReady(): void {}
  reportHeight(): void {}
  reportDirty(): void {}
  reportFatalError(): void {}

  request(type: "publication.publish", requestPayload: unknown): Promise<unknown> {
    this.requests.push({ type, payload: requestPayload });
    return Promise.resolve(this.response);
  }
}

describe("createXBlockLearnerPublicationPort", () => {
  it.each([
    "2026-08-10T10:00:00Z",
    "2026-08-10T10:00:00.123456Z",
    "2024-02-29T10:00:00.1-05:30",
    "2026-08-10T10:00:00+00:00",
  ])("adopts the authoritative status with timestamp %s", async (publishedAt) => {
    const publishedStatus = {
      currentArtifactRevision: "revision-1",
      publishedArtifactRevision: "revision-1",
      publishedAt,
    };
    const bridge = new PublicationBridge({
      success: true,
      publicationStatus: publishedStatus,
    });
    const port = createXBlockLearnerPublicationPort(bridge, initialStatus);

    expect(publicationValue(await port.getStatus())).toBe(initialStatus);
    expect(publicationValue(await port.publish(payload))).toEqual(publishedStatus);
    expect(publicationValue(await port.getStatus())).toEqual(publishedStatus);
    expect(bridge.requests).toEqual([{ type: "publication.publish", payload }]);
  });

  it.each([{}, { success: "true" }, { success: 1 }])(
    "rejects %j without boolean success and preserves the cached status",
    async (fields) => {
      const port = createXBlockLearnerPublicationPort(
        new PublicationBridge({
          ...fields,
          publicationStatus: {
            currentArtifactRevision: "revision-2",
            publishedArtifactRevision: "revision-2",
            publishedAt: "2026-08-10T10:00:00Z",
          },
        }),
        initialStatus,
      );

      await expect(port.publish(payload)).rejects.toThrow("XBlock Publish response");
      expect(publicationValue(await port.getStatus())).toBe(initialStatus);
    },
  );

  it("accepts paired nulls when reading an unpublished status", () => {
    expect(parseXBlockPublicationStatus(initialStatus)).toEqual(initialStatus);
  });

  it.each([
    { currentArtifactRevision: " " },
    { publishedArtifactRevision: "" },
    { publishedArtifactRevision: " \t" },
    { publishedAt: "" },
    { publishedAt: " \n" },
    { publishedAt: "yesterday" },
    { publishedAt: "2026-08-10T10:00:00" },
    { publishedAt: "2026-02-29T10:00:00Z" },
    { publishedAt: "2026-04-31T10:00:00+01:00" },
    { publishedAt: "2026-08-10T24:00:00Z" },
    { publishedAt: "2026-08-10T10:00:00+01:60" },
    { publishedAt: null },
    { publishedArtifactRevision: null, publishedAt: null },
    { publishedArtifactRevision: "other-revision" },
  ])("rejects malformed successful Publish fields %j and preserves the cache", async (fields) => {
    const previousStatus = {
      currentArtifactRevision: "revision-1",
      publishedArtifactRevision: "earlier-revision",
      publishedAt: "2026-08-09T10:00:00Z",
    };
    const port = createXBlockLearnerPublicationPort(
      new PublicationBridge({
        success: true,
        publicationStatus: {
          currentArtifactRevision: "revision-1",
          publishedArtifactRevision: "revision-1",
          publishedAt: "2026-08-10T10:00:00Z",
          ...fields,
        },
      }),
      previousStatus,
    );

    await expect(port.publish(payload)).rejects.toThrow(/publication status|confirm publication/);
    expect(publicationValue(await port.getStatus())).toBe(previousStatus);
  });

  it("returns a typed stale refusal and retains the previous status", async () => {
    const bridge = new PublicationBridge({
      success: false,
      error: "stale-artifact-revision",
    });
    const port = createXBlockLearnerPublicationPort(bridge, initialStatus);

    const result = await port.publish(payload);
    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected stale publication to fail");
    expect(result.error).toMatchObject({
      reason: "stale-artifact-revision",
      artifactId: "usage-v1",
      sourceArtifactRevision: "revision-1",
      cause: expect.any(Error),
    });
    expect(publicationValue(await port.getStatus())).toBe(initialStatus);
  });

  it.each([
    { error: "authoring permission required", reason: "forbidden" },
    { error: "invalid-publication: learner content is invalid", reason: "invalid-payload" },
    { error: "publication-write-failed", reason: "write-aborted" },
  ] as const)("classifies $reason at the XBlock boundary", async ({ error, reason }) => {
    const port = createXBlockLearnerPublicationPort(
      new PublicationBridge({ success: false, error }),
      initialStatus,
    );

    const result = await port.publish(payload);

    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error(`expected ${reason} publication failure`);
    expect(result.error).toMatchObject({
      reason,
      artifactId: "usage-v1",
      cause: expect.any(Error),
    });
  });

  it.each([
    ["unknown response", "temporary host failure"],
    ["publication-like unknown response", "publication storage unavailable"],
    ["empty response", ""],
    ["non-string response", { reason: "publication-write-failed" }],
  ])("keeps %s observable", async (_label, error) => {
    const port = createXBlockLearnerPublicationPort(
      new PublicationBridge({ success: false, error }),
      initialStatus,
    );

    await expect(port.publish(payload)).rejects.toMatchObject({
      message: expect.stringMatching(/publication refusal/),
      cause: expect.anything(),
    });
  });
});

function publicationValue(
  result: LearnerPublicationStatusResult | LearnerPublishResult,
): LearnerPublicationStatus {
  if (result.isErr()) throw new Error("expected publication operation to succeed");
  return result.value;
}
