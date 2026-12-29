// @vitest-environment happy-dom
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createBrowserMediaPort, type BrowserMediaListDiagnostic } from "./createBrowserMediaPort";
import {
  getBrowserStorageDb,
  MEDIA_STORE,
  resetBrowserStorage,
  type StoredMedia,
} from "./browserStorageDb";

const pngFile = (name = "pic.png", size = 4) =>
  new File([new Uint8Array(size)], name, { type: "image/png" });

describe("createBrowserMediaPort", () => {
  let createdUrls: string[];
  let revokedUrls: string[];

  const makePort = (
    reportListDiagnostic: (diagnostic: BrowserMediaListDiagnostic) => void = vi.fn(),
  ) => {
    createdUrls = [];
    revokedUrls = [];
    return createBrowserMediaPort({
      reportListDiagnostic,
      idFactory: (() => {
        let n = 0;
        return () => `media-${++n}`;
      })(),
      createObjectUrl: () => {
        const url = `blob:fake/${createdUrls.length + 1}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectUrl: (url) => {
        revokedUrls.push(url);
      },
    });
  };

  beforeEach(async () => {
    await resetBrowserStorage();
  });

  afterEach(async () => {
    await resetBrowserStorage();
  });

  it("uploads a file and resolves the same URL on subsequent reads", async () => {
    const port = makePort();
    const result = await port.upload(pngFile(), { mediaType: "image" });
    expect(result.id).toBe("media-1");
    expect(result.url).toBe("blob:fake/1");
    expect(result.mediaType).toBe("image");
    expect(result.size).toBe(4);

    const resolved = await port.resolve(result.id);
    expect(resolved).toBe("blob:fake/1");
    // Same URL returned (cached), not a new allocation.
    expect(createdUrls).toHaveLength(1);
  });

  it("reports upload progress to the callback", async () => {
    const port = makePort();
    const progress = vi.fn();
    await port.upload(pngFile(), { mediaType: "image" }, progress);
    expect(progress).toHaveBeenCalledWith(0);
    expect(progress).toHaveBeenCalledWith(100);
  });

  it("rejects resolve for an unknown id", async () => {
    const port = makePort();
    await expect(port.resolve("nope")).rejects.toThrow(/not found/);
  });

  it("lists uploads newest-first with metadata intact", async () => {
    const port = makePort();
    const older = "2026-01-01T00:00:00.000Z";
    const newer = "2026-01-01T00:00:01.000Z";
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(older));
      await port.upload(pngFile("a.png"), { mediaType: "image" });
      vi.setSystemTime(new Date(newer));
      await port.upload(pngFile("b.png", 8), { mediaType: "image" });
    } finally {
      vi.useRealTimers();
    }

    await expect(port.list?.()).resolves.toEqual([
      {
        id: "media-2",
        url: "blob:fake/2",
        mediaType: "image",
        fileName: "b.png",
        mimeType: "image/png",
        size: 8,
        createdAt: newer,
      },
      {
        id: "media-1",
        url: "blob:fake/1",
        mediaType: "image",
        fileName: "a.png",
        mimeType: "image/png",
        size: 4,
        createdAt: older,
      },
    ]);
  });

  it("reports a single invalid stored media type and lists the item after correction", async () => {
    const db = await getBrowserStorageDb();
    if (!db) throw new Error("Expected test IndexedDB");

    const file = pngFile("persisted.png");
    const stored = {
      id: "persisted-media",
      blob: file,
      mediaType: "image",
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      createdAt: "2026-01-01T00:00:00.000Z",
    } satisfies StoredMedia;
    await db.put(MEDIA_STORE, { ...stored, mediaType: "invalid-type" }, stored.id);

    const report = vi.fn<(diagnostic: BrowserMediaListDiagnostic) => void>();
    const port = makePort(report);
    await expect(port.list?.()).resolves.toEqual([]);
    expect(report.mock.calls).toEqual([
      [{ reason: "invalid-stored-media-type", id: stored.id, mediaType: "invalid-type" }],
    ]);
    expect(createdUrls).toEqual([]);

    await db.put(MEDIA_STORE, stored, stored.id);
    await expect(port.list?.()).resolves.toEqual([
      {
        id: stored.id,
        url: "blob:fake/1",
        mediaType: stored.mediaType,
        fileName: stored.fileName,
        mimeType: stored.mimeType,
        size: stored.size,
        createdAt: stored.createdAt,
      },
    ]);
    expect(createdUrls).toEqual(["blob:fake/1"]);
    expect(report).toHaveBeenCalledTimes(1);

    port.releaseUrls();
    expect(revokedUrls).toEqual(["blob:fake/1"]);
  });

  it.each([
    { corruptImageId: "a", corruptAudioId: "b" },
    { corruptImageId: "y", corruptAudioId: "z" },
  ])(
    "preserves valid items with corrupt rows at keys $corruptImageId and $corruptAudioId",
    async ({ corruptImageId, corruptAudioId }) => {
      const db = await getBrowserStorageDb();
      if (!db) throw new Error("Expected test IndexedDB");

      const image: StoredMedia = {
        id: "image",
        blob: pngFile(),
        mediaType: "image",
        fileName: "pic.png",
        mimeType: "image/png",
        size: 4,
        createdAt: "2026-01-01T00:00:00.000Z",
      };
      const audio: StoredMedia = {
        ...image,
        id: "audio",
        blob: new Blob(["audio"], { type: "audio/mpeg" }),
        mediaType: "audio",
        fileName: "clip.mp3",
        mimeType: "audio/mpeg",
        size: 5,
        createdAt: "2026-01-02T00:00:00.000Z",
      };
      const correctedImage = { ...image, id: corruptImageId };
      const correctedAudio = { ...audio, id: corruptAudioId };
      for (const item of [
        image,
        audio,
        { ...correctedImage, mediaType: "invalid-image" },
        { ...correctedAudio, mediaType: "invalid-audio" },
      ]) {
        await db.put(MEDIA_STORE, item, item.id);
      }

      const report = vi.fn<(diagnostic: BrowserMediaListDiagnostic) => void>();
      const port = makePort(report);
      const images = await port.list?.({ mediaType: "image" });
      expect(images?.map(({ id, url }) => ({ id, url }))).toEqual([
        { id: image.id, url: "blob:fake/1" },
      ]);
      expect(createdUrls).toEqual(["blob:fake/1"]);
      expect(report.mock.calls).toEqual([
        [{ reason: "invalid-stored-media-type", id: corruptImageId, mediaType: "invalid-image" }],
        [{ reason: "invalid-stored-media-type", id: corruptAudioId, mediaType: "invalid-audio" }],
      ]);

      const mixed = await port.list?.();
      expect(mixed?.map(({ id, url }) => ({ id, url }))).toEqual([
        { id: audio.id, url: "blob:fake/2" },
        { id: image.id, url: "blob:fake/1" },
      ]);
      expect(createdUrls).toEqual(["blob:fake/1", "blob:fake/2"]);
      expect(report).toHaveBeenCalledTimes(4);
      port.releaseUrls();
      expect(revokedUrls).toEqual(createdUrls);

      await db.put(MEDIA_STORE, correctedImage, correctedImage.id);
      await db.put(MEDIA_STORE, correctedAudio, correctedAudio.id);
      const recoveredReport = vi.fn<(diagnostic: BrowserMediaListDiagnostic) => void>();
      const freshPort = makePort(recoveredReport);
      const recovered = await freshPort.list?.();
      expect(recovered?.map(({ id }) => id)).toEqual([
        ...[audio.id, correctedAudio.id].sort(),
        ...[image.id, correctedImage.id].sort(),
      ]);
      expect(createdUrls).toHaveLength(4);
      expect(recoveredReport).not.toHaveBeenCalled();
      freshPort.releaseUrls();
      expect(revokedUrls).toEqual(createdUrls);
    },
  );

  it("lets unexpected URL allocation errors reject listing", async () => {
    const { id } = await makePort().upload(pngFile(), { mediaType: "image" });
    const defect = new Error("Object URL allocation failed");
    const reportListDiagnostic = vi.fn();
    const port = createBrowserMediaPort({
      reportListDiagnostic,
      createObjectUrl: () => {
        throw defect;
      },
    });

    await expect(port.list?.()).rejects.toBe(defect);
    await expect(port.resolve(id)).rejects.toBe(defect);
    expect(reportListDiagnostic).not.toHaveBeenCalled();
  });

  it("survives a fresh port instance against the same DB", async () => {
    const a = makePort();
    const { id } = await a.upload(pngFile("persist.png"), {
      mediaType: "image",
    });

    const b = makePort();
    const resolved = await b.resolve(id);
    expect(resolved).toMatch(/^blob:fake/);
    const items = await b.list?.();
    expect(items?.map((it) => it.fileName)).toEqual(["persist.png"]);
  });

  it("releaseUrls revokes all cached URLs and clears the cache", async () => {
    const port = makePort();
    await port.upload(pngFile("a.png"), { mediaType: "image" });
    await port.upload(pngFile("b.png"), { mediaType: "image" });
    expect(createdUrls).toHaveLength(2);

    port.releaseUrls();
    expect(revokedUrls).toHaveLength(2);

    // Next resolve allocates a new URL because the cache is empty.
    await port.resolve("media-1");
    expect(createdUrls).toHaveLength(3);
  });
});
