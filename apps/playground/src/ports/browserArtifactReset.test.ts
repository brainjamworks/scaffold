// @vitest-environment happy-dom
import "fake-indexeddb/auto";

import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  createInteractionsFixtureArtifact,
  INTERACTIONS_FIXTURE_ARTIFACT_ID,
} from "@scaffold/core/format";

import { createBrowserPersistencePort } from "./createBrowserPersistencePort";
import {
  ARTIFACT_STORE,
  MEDIA_STORE,
  PUBLICATION_STORE,
  getBrowserStorageDb,
  resetBrowserArtifact,
  resetBrowserStorage,
} from "./browserStorageDb";

const port = createBrowserPersistencePort({ saveLatencyMs: 0 });
const target = INTERACTIONS_FIXTURE_ARTIFACT_ID;
const control = "reset-control";

function save(id: string, title: string) {
  return port.saveArtifact({ artifact: { id, title, mode: "page", content: { type: "doc" } } });
}

afterEach(async () => {
  vi.restoreAllMocks();
  await resetBrowserStorage();
});

it("deletes previously scheduled writes and fences outgoing seed and editor saves", async () => {
  const db = await getBrowserStorageDb();
  if (!db) throw new Error("Expected isolated IndexedDB");
  await save(control, "Control");
  const publication = (id: string, publishedAt: string) => ({
    payload: {
      artifact: { id, title: id, mode: "page" as const },
      sourceArtifactRevision: `revision-${id}`,
      learnerContent: { type: "doc" },
      assessmentTargets: [],
      assessmentGroups: [],
    },
    publishedAt,
  });
  const controlPublication = publication(control, "2026-12-01T10:00:00Z");
  await db.put(PUBLICATION_STORE, controlPublication, control);
  await db.put(PUBLICATION_STORE, publication(target, "2026-12-02T10:00:00Z"), target);
  const media = {
    id: "shared-media",
    blob: new Blob(["shared"]),
    mediaType: "image",
    fileName: "shared.png",
    mimeType: "image/png",
    size: 6,
    createdAt: "now",
  };
  await db.put(MEDIA_STORE, media, media.id);

  const scheduled = save(target, "Already scheduled");
  // The save resumes from the open connection and queues its transaction first.
  await Promise.resolve();
  const resetting = resetBrowserArtifact(target);
  const seed = port.saveArtifact({ artifact: createInteractionsFixtureArtifact() });
  expect(await resetting).toEqual({ ok: true });
  const lateSave = save(target, "Outgoing editor edit");
  expect((await scheduled).isOk()).toBe(true);
  for (const result of await Promise.all([seed, lateSave])) {
    expect(result).toMatchObject({
      error: { reason: "write-aborted", artifactId: target, cause: expect.any(Error) },
    });
  }

  expect(await db.get(ARTIFACT_STORE, target)).toBeUndefined();
  expect(await db.get(PUBLICATION_STORE, target)).toBeUndefined();
  expect(await db.get(ARTIFACT_STORE, control)).toMatchObject({ artifact: { title: "Control" } });
  expect(await db.get(PUBLICATION_STORE, control)).toStrictEqual(controlPublication);
  expect(await db.get(MEDIA_STORE, media.id)).toMatchObject({ fileName: media.fileName });

  // A new page has a fresh reset coordinator and may intentionally seed its fixture.
  vi.resetModules();
  const { createBrowserPersistencePort: createFreshPort } =
    await import("./createBrowserPersistencePort");
  const freshPort = createFreshPort({ saveLatencyMs: 0 });
  const freshSeed = createInteractionsFixtureArtifact();
  expect((await freshPort.saveArtifact({ artifact: freshSeed })).isOk()).toBe(true);
  expect(await port.loadArtifact(target)).toMatchObject({ artifact: freshSeed });
});

it("shares one reset and reports an aborted delete with its cause before allowing a retry", async () => {
  const db = await getBrowserStorageDb();
  if (!db) throw new Error("Expected isolated IndexedDB");
  await save(target, "Keep on abort");
  const publication = {
    payload: {
      artifact: { id: target, title: "Published", mode: "page" as const },
      sourceArtifactRevision: "revision",
      learnerContent: { type: "doc" },
      assessmentTargets: [],
      assessmentGroups: [],
    },
    publishedAt: "now",
  };
  await db.put(PUBLICATION_STORE, publication, target);
  const deleteRecord = Reflect.get(IDBObjectStore.prototype, "delete") as IDBObjectStore["delete"];
  const deletes = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
    this: IDBObjectStore,
    key,
  ) {
    const request = deleteRecord.call(this, key);
    if (this.name === PUBLICATION_STORE) this.transaction.abort();
    return request;
  });

  const first = resetBrowserArtifact(target);
  const second = resetBrowserArtifact(target);
  const result = await first;
  expect(second).toBe(first);
  expect(deletes).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({
    ok: false,
    error: { reason: "delete-aborted", artifactId: target, cause: { name: "AbortError" } },
  });
  expect(await port.loadArtifact(target)).toMatchObject({ artifact: { title: "Keep on abort" } });
  expect(await db.get(PUBLICATION_STORE, target)).toEqual(publication);
  expect((await save(target, "Edit after abort")).isOk()).toBe(true);

  deletes.mockRestore();
  expect(await resetBrowserArtifact(target)).toEqual({ ok: true });
  expect(await port.loadArtifact(target)).toBeNull();
  expect(await db.get(PUBLICATION_STORE, target)).toBeUndefined();
});

it("returns a storage-unavailable result when IndexedDB is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined);
  try {
    expect(await resetBrowserArtifact(target)).toMatchObject({
      ok: false,
      error: { reason: "storage-unavailable", artifactId: target, cause: expect.any(Error) },
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("preserves an unexpected delete defect, rolls back, and permits retry", async () => {
  await save(target, "Keep on defect");
  const defect = new Error("unexpected delete defect");
  const deleteRecord = Reflect.get(IDBObjectStore.prototype, "delete") as IDBObjectStore["delete"];
  const deletes = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
    this: IDBObjectStore,
    key,
  ) {
    if (this.name === PUBLICATION_STORE) throw defect;
    return deleteRecord.call(this, key);
  });

  await expect(resetBrowserArtifact(target)).rejects.toBe(defect);
  expect(await port.loadArtifact(target)).toMatchObject({ artifact: { title: "Keep on defect" } });
  deletes.mockRestore();
  expect(await resetBrowserArtifact(target)).toEqual({ ok: true });
});
