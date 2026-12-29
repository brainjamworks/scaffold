// @vitest-environment happy-dom
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  LearnerPublicationPayload,
  LearnerPublicationStatus,
  LearnerPublicationStatusResult,
  LearnerPublishResult,
} from "@scaffold/core/ports";

import {
  resetBrowserStorage,
  resetBrowserArtifact,
  getBrowserStorageDb,
  MEDIA_STORE,
  PUBLICATION_STORE,
} from "./browserStorageDb";
import { createActivityFixtureContent } from "../activityFixture";
import { createBrowserLearnerPublicationPort } from "./createBrowserLearnerPublicationPort";
import { createBrowserPersistencePort } from "./createBrowserPersistencePort";

const artifactId = "artifact-1";
const legacyFlagKey = ["requires", "Scaffold", "Plus"].join("");

function publicationPayload(
  sourceArtifactRevision: string,
  title = "Published page",
): LearnerPublicationPayload {
  return {
    sourceArtifactRevision,
    artifact: {
      id: artifactId,
      title,
      mode: "page",
    },
    learnerContent: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: title }] }],
    },
    assessmentTargets: [],
    assessmentGroups: [],
  };
}

describe("createBrowserLearnerPublicationPort", () => {
  beforeEach(async () => {
    await resetBrowserStorage();
  });

  afterEach(async () => {
    await resetBrowserStorage();
  });

  it("starts not published and atomically activates the saved revision", async () => {
    const drafts = createBrowserPersistencePort({ saveLatencyMs: 0 });
    const publications = createBrowserLearnerPublicationPort(artifactId);
    const saved = savedValue(
      await drafts.saveArtifact({
        artifact: {
          id: artifactId,
          title: "Canonical draft",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    );

    expect(publicationValue(await publications.getStatus())).toEqual({
      currentArtifactRevision: saved.artifactRevision,
      publishedArtifactRevision: null,
      publishedAt: null,
    });
    expect(await publications.loadPublication()).toBeNull();

    const payload = publicationPayload(saved.artifactRevision);
    const status = publicationValue(await publications.publish(payload));
    expect(status).toEqual({
      currentArtifactRevision: saved.artifactRevision,
      publishedArtifactRevision: saved.artifactRevision,
      publishedAt: expect.any(String),
    });
    expect(await publications.loadPublication()).toEqual({
      payload,
      publishedAt: status.publishedAt,
    });
  });

  it("keeps the active publication when a later save makes a request stale", async () => {
    const drafts = createBrowserPersistencePort({ saveLatencyMs: 0 });
    const publications = createBrowserLearnerPublicationPort(artifactId);
    const first = savedValue(
      await drafts.saveArtifact({
        artifact: {
          id: artifactId,
          title: "First draft",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    );
    const firstPayload = publicationPayload(first.artifactRevision, "First publication");
    const firstStatus = publicationValue(await publications.publish(firstPayload));

    const second = savedValue(
      await drafts.saveArtifact({
        artifact: {
          id: artifactId,
          title: "Second draft",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    );
    expect(publicationValue(await publications.getStatus())).toEqual({
      currentArtifactRevision: second.artifactRevision,
      publishedArtifactRevision: first.artifactRevision,
      publishedAt: firstStatus.publishedAt,
    });

    const stale = await publications.publish(firstPayload);
    expect(stale.isErr()).toBe(true);
    if (stale.isOk()) throw new Error("expected stale publication to fail");
    expect(stale.error).toMatchObject({
      reason: "stale-artifact-revision",
      artifactId,
      sourceArtifactRevision: first.artifactRevision,
      cause: expect.any(Error),
    });
    expect(await publications.loadPublication()).toEqual({
      payload: firstPayload,
      publishedAt: firstStatus.publishedAt,
    });

    const secondPayload = publicationPayload(second.artifactRevision, "Second publication");
    const secondStatus = publicationValue(await publications.publish(secondPayload));
    expect(secondStatus.publishedArtifactRevision).toBe(second.artifactRevision);
    expect(await publications.loadPublication()).toEqual({
      payload: secondPayload,
      publishedAt: secondStatus.publishedAt,
    });
  });

  it("resets only the open activity and preserves other publications and shared media", async () => {
    const drafts = createBrowserPersistencePort({ saveLatencyMs: 0 });
    const activityId = "example-activity";
    for (const id of [artifactId, activityId]) {
      const saved = savedValue(
        await drafts.saveArtifact({
          artifact: { id, title: id, mode: "page", content: { type: "doc", content: [] } },
        }),
      );
      const payload = publicationPayload(saved.artifactRevision);
      publicationValue(
        await createBrowserLearnerPublicationPort(id).publish({
          ...payload,
          artifact: { ...payload.artifact, id },
        }),
      );
    }
    const db = await getBrowserStorageDb();
    if (!db) throw new Error("Expected IndexedDB");
    await db.put(
      MEDIA_STORE,
      {
        id: "shared",
        blob: new Blob(),
        mediaType: "image",
        fileName: "test.png",
        mimeType: "image/png",
        size: 0,
        createdAt: new Date().toISOString(),
      },
      "shared",
    );
    await resetBrowserArtifact(activityId);
    expect(await drafts.loadArtifact(activityId)).toBeNull();
    expect(await createBrowserLearnerPublicationPort(activityId).loadPublication()).toBeNull();
    expect(await drafts.loadArtifact(artifactId)).not.toBeNull();
    expect(await createBrowserLearnerPublicationPort(artifactId).loadPublication()).not.toBeNull();
    expect(await db.getKey(MEDIA_STORE, "shared")).toBe("shared");
  });

  it("reset clears both the canonical draft and publication records", async () => {
    const drafts = createBrowserPersistencePort({ saveLatencyMs: 0 });
    const publications = createBrowserLearnerPublicationPort(artifactId);
    const saved = savedValue(
      await drafts.saveArtifact({
        artifact: {
          id: artifactId,
          title: "Draft",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      }),
    );
    await publications.publish(publicationPayload(saved.artifactRevision));

    await resetBrowserStorage();

    expect(await drafts.loadArtifact(artifactId)).toBeNull();
    expect(await publications.loadPublication()).toBeNull();
  });

  it.each([
    ["a historical schema version", { schemaVersion: 5 }],
    ["the removed root flag", { [legacyFlagKey]: true }],
  ])("rejects %s without overwriting the published v6 Course Document", async (_, attrs) => {
    const drafts = createBrowserPersistencePort({ saveLatencyMs: 0 });
    const publications = createBrowserLearnerPublicationPort(artifactId);
    const learnerContent = createActivityFixtureContent();
    const root = learnerContent.content?.[0];
    expect(root).toMatchObject({
      type: "courseDocument",
      attrs: { schemaVersion: 6, mode: "page" },
    });
    if (!root) throw new Error("Expected a Course Document root");

    const saved = savedValue(
      await drafts.saveArtifact({
        artifact: {
          id: artifactId,
          title: "Published page",
          mode: "page",
          content: learnerContent,
        },
      }),
    );
    const payload = { ...publicationPayload(saved.artifactRevision), learnerContent };
    const status = publicationValue(await publications.publish(payload));
    expect(status.publishedArtifactRevision).toBe(saved.artifactRevision);
    const activePublication = { payload, publishedAt: status.publishedAt };
    expect(await publications.loadPublication()).toEqual(activePublication);

    const result = await publications.publish({
      ...payload,
      learnerContent: {
        ...learnerContent,
        content: [{ ...root, attrs: { ...root.attrs, ...attrs } }],
      },
    });
    if (result.isOk()) throw new Error("Expected invalid Course Document attributes to fail");
    expect(result.error).toMatchObject({
      reason: "invalid-payload",
      artifactId,
      cause: expect.any(Error),
    });
    const db = await getBrowserStorageDb();
    if (!db) throw new Error("Expected IndexedDB");
    expect(await db.get(PUBLICATION_STORE, artifactId)).toEqual(activePublication);
  });

  it("returns reason-specific invalid-payload and unavailable-storage failures", async () => {
    const publications = createBrowserLearnerPublicationPort(artifactId);
    const validPayload = publicationPayload("revision-1");
    const wrongArtifact = {
      ...validPayload,
      artifact: { ...validPayload.artifact, id: "another-artifact" },
    };

    const invalid = await publications.publish(wrongArtifact);
    expect(invalid.isErr()).toBe(true);
    if (invalid.isOk()) throw new Error("expected invalid payload failure");
    expect(invalid.error).toMatchObject({
      reason: "invalid-payload",
      artifactId,
      cause: expect.any(Error),
    });

    const legacyFlagPayload = {
      ...validPayload,
      artifact: { ...validPayload.artifact, [legacyFlagKey]: true },
    };
    const legacyFlagFailure = await publications.publish(legacyFlagPayload);
    expect(legacyFlagFailure.isErr()).toBe(true);
    if (legacyFlagFailure.isOk()) throw new Error("expected legacy flag payload failure");
    expect(legacyFlagFailure.error.reason).toBe("invalid-payload");

    vi.stubGlobal("indexedDB", undefined);
    const statusFailure = await publications.getStatus();
    expect(statusFailure.isErr()).toBe(true);
    if (statusFailure.isOk()) throw new Error("expected unavailable storage status failure");
    expect(statusFailure.error).toMatchObject({
      reason: "storage-unavailable",
      artifactId,
      cause: expect.any(Error),
    });
    const publishFailure = await publications.publish(publicationPayload("revision-1"));
    expect(publishFailure.isErr()).toBe(true);
    if (publishFailure.isOk()) throw new Error("expected unavailable storage publish failure");
    expect(publishFailure.error).toMatchObject({
      reason: "storage-unavailable",
      artifactId,
      cause: expect.any(Error),
    });
    vi.unstubAllGlobals();
  });
});

function savedValue(
  result: Awaited<ReturnType<ReturnType<typeof createBrowserPersistencePort>["saveArtifact"]>>,
) {
  if (result.isErr()) throw new Error(`expected successful save, received ${result.error.reason}`);
  return result.value;
}

function publicationValue(
  result: LearnerPublicationStatusResult | LearnerPublishResult,
): LearnerPublicationStatus {
  if (result.isErr()) throw new Error("expected publication operation to succeed");
  return result.value;
}
