import { readCourseDocumentAttrs } from "@scaffold/core/format";
import type {
  LearnerPublicationStatusFailure,
  LearnerPublicationPayload,
  LearnerPublicationPort,
  LearnerPublishFailure,
  LearnerPublicationStatus,
} from "@scaffold/core/ports";
import {
  learnerPublicationStatusFailed,
  learnerPublicationStatusSucceeded,
  learnerPublishFailed,
  learnerPublishSucceeded,
} from "@scaffold/core/ports";

import {
  ARTIFACT_STORE,
  getBrowserStorageDb,
  PUBLICATION_STORE,
  type StoredLearnerPublication,
} from "./browserStorageDb";

const UNSAVED_BROWSER_REVISION = "browser-unsaved";

export interface BrowserLearnerPublicationPort extends LearnerPublicationPort {
  loadPublication: () => Promise<StoredLearnerPublication | null>;
}

export function createBrowserLearnerPublicationPort(
  artifactId: string,
): BrowserLearnerPublicationPort {
  return {
    async getStatus() {
      try {
        const database = getBrowserStorageDb();
        if (!database) {
          return learnerPublicationStatusFailed({
            reason: "storage-unavailable",
            artifactId,
            cause: new Error("Browser publication: IndexedDB is unavailable"),
          });
        }
        const db = await database;
        const transaction = db.transaction([ARTIFACT_STORE, PUBLICATION_STORE], "readonly");
        const [draft, publication] = await Promise.all([
          transaction.objectStore(ARTIFACT_STORE).get(artifactId),
          transaction.objectStore(PUBLICATION_STORE).get(artifactId),
        ]);
        await transaction.done;
        return learnerPublicationStatusSucceeded(
          statusFromRecords(
            draft?.artifactRevision,
            publication && isValidStoredPublication(publication, artifactId) ? publication : null,
          ),
        );
      } catch (cause) {
        const failure = classifyBrowserPublicationStatusFailure(cause, artifactId);
        if (failure) return learnerPublicationStatusFailed(failure);
        throw cause;
      }
    },

    async publish(payload: LearnerPublicationPayload) {
      if (!isValidPublicationPayload(payload, artifactId)) {
        return learnerPublishFailed({
          reason: "invalid-payload",
          artifactId,
          cause: new Error("Publication payload metadata or document format is invalid"),
        });
      }
      try {
        const database = getBrowserStorageDb();
        if (!database) {
          return learnerPublishFailed({
            reason: "storage-unavailable",
            artifactId,
            cause: new Error("Browser publication: IndexedDB is unavailable"),
          });
        }
        const db = await database;
        const transaction = db.transaction([ARTIFACT_STORE, PUBLICATION_STORE], "readwrite");
        const draft = await transaction.objectStore(ARTIFACT_STORE).get(artifactId);
        if (!draft || draft.artifactRevision !== payload.sourceArtifactRevision) {
          await transaction.done;
          return learnerPublishFailed({
            reason: "stale-artifact-revision",
            artifactId,
            sourceArtifactRevision: payload.sourceArtifactRevision,
            cause: new Error("Publication source revision is not the current saved draft"),
          });
        }

        const publication: StoredLearnerPublication = {
          payload,
          publishedAt: new Date().toISOString(),
        };
        await transaction.objectStore(PUBLICATION_STORE).put(publication, artifactId);
        await transaction.done;
        return learnerPublishSucceeded(statusFromRecords(draft.artifactRevision, publication));
      } catch (cause) {
        const failure = classifyBrowserPublishFailure(cause, artifactId);
        if (failure) return learnerPublishFailed(failure);
        throw cause;
      }
    },

    async loadPublication(): Promise<StoredLearnerPublication | null> {
      const db = await getBrowserStorageDb();
      if (!db) return null;
      const stored = (await db.get(PUBLICATION_STORE, artifactId)) ?? null;
      return stored && isValidStoredPublication(stored, artifactId) ? stored : null;
    },
  };
}

const ALLOWED_PUBLICATION_ARTIFACT_KEYS = new Set(["id", "title", "mode"]);
const SUPPORTED_MODES = new Set(["page", "slideshow", "branching"]);

function isValidPublicationPayload(
  payload: LearnerPublicationPayload,
  expectedArtifactId: string,
): boolean {
  const artifact = payload.artifact as Record<string, unknown> | null | undefined;
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) return false;
  const keys = Object.keys(artifact);
  if (
    keys.length !== ALLOWED_PUBLICATION_ARTIFACT_KEYS.size ||
    keys.some((key) => !ALLOWED_PUBLICATION_ARTIFACT_KEYS.has(key))
  ) {
    return false;
  }
  if (
    artifact["id"] !== expectedArtifactId ||
    typeof artifact["title"] !== "string" ||
    artifact["title"].trim().length === 0 ||
    typeof artifact["mode"] !== "string" ||
    !SUPPORTED_MODES.has(artifact["mode"])
  ) {
    return false;
  }
  const content = payload.learnerContent;
  if (!content || typeof content !== "object" || Array.isArray(content)) return false;
  const rootChild = Array.isArray(content.content) ? content.content[0] : undefined;
  if (rootChild && typeof rootChild === "object" && rootChild.type === "courseDocument") {
    const attrs = readCourseDocumentAttrs(content);
    if (!attrs || attrs.mode !== artifact["mode"]) return false;
  }
  return true;
}

function isValidStoredPublication(
  stored: StoredLearnerPublication,
  expectedArtifactId: string,
): boolean {
  return Boolean(
    stored &&
    typeof stored === "object" &&
    typeof stored.publishedAt === "string" &&
    stored.payload &&
    isValidPublicationPayload(stored.payload, expectedArtifactId),
  );
}

function statusFromRecords(
  currentArtifactRevision: string | undefined,
  publication: StoredLearnerPublication | null,
): LearnerPublicationStatus {
  return {
    currentArtifactRevision: currentArtifactRevision ?? UNSAVED_BROWSER_REVISION,
    publishedArtifactRevision: publication?.payload.sourceArtifactRevision ?? null,
    publishedAt: publication?.publishedAt ?? null,
  };
}

function classifyBrowserPublicationStatusFailure(
  cause: unknown,
  artifactId: string,
): LearnerPublicationStatusFailure | null {
  const name = readErrorName(cause);
  if (name === "AbortError") return { reason: "read-aborted", artifactId, cause };
  if (isUnavailableStorageError(name)) {
    return { reason: "storage-unavailable", artifactId, cause };
  }
  return null;
}

function classifyBrowserPublishFailure(
  cause: unknown,
  artifactId: string,
): LearnerPublishFailure | null {
  const name = readErrorName(cause);
  if (name === "QuotaExceededError") return { reason: "quota-exceeded", artifactId, cause };
  if (name === "AbortError") return { reason: "write-aborted", artifactId, cause };
  if (isUnavailableStorageError(name)) {
    return { reason: "storage-unavailable", artifactId, cause };
  }
  return null;
}

function isUnavailableStorageError(name: string | null): boolean {
  return name === "InvalidStateError" || name === "NotSupportedError" || name === "SecurityError";
}

function readErrorName(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const descriptor = Object.getOwnPropertyDescriptor(error, "name");
  if (descriptor && "value" in descriptor && typeof descriptor.value === "string") {
    return descriptor.value;
  }
  return error instanceof Error ? error.name : null;
}
