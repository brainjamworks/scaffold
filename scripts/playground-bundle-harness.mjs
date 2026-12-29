// Serve the built Playground entry unchanged on an ephemeral loopback origin.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { extname } from "node:path";

export const LOCAL_ARTIFACT = "scaffold-local-artifact";
export const OTHER_ARTIFACT = "scaffold-activity-fixture";
const dist = new URL("../apps/playground/dist/", import.meta.url);
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

export async function startPlaygroundBundleHarness() {
  const index = await readFile(new URL("index.html", dist));
  if (!index.toString().includes('src="/assets/')) {
    throw new Error("Expected a production Playground build in apps/playground/dist.");
  }

  const server = http.createServer((request, response) => {
    const path = new URL(request.url, "http://localhost").pathname;
    if (path === "/seed") {
      response
        .writeHead(200, { "Content-Type": "text/html" })
        .end("<!doctype html><title>Seed</title>");
      return;
    }
    if (path === "/") {
      response.writeHead(200, { "Content-Type": "text/html" }).end(index);
      return;
    }
    if (!/^\/(?:assets\/[\w.-]+|favicon\.svg)$/.test(path)) {
      response.writeHead(404).end();
      return;
    }
    readFile(new URL(path.slice(1), dist)).then(
      (body) =>
        response
          .writeHead(200, { "Content-Type": mime[extname(path)] ?? "application/octet-stream" })
          .end(body),
      (error) => {
        if (error.code === "ENOENT") response.writeHead(404).end();
        else response.destroy(error);
      },
    );
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function seedPlayground(page, origin, records) {
  await page.goto(`${origin}/seed`);
  await page.evaluate(async (records) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("scaffold-local", 3);
      open.onupgradeneeded = () => {
        for (const store of ["artifact", "publication", "media"])
          open.result.createObjectStore(store);
        open.transaction.objectStore("media").createIndex("by-createdAt", "createdAt");
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(["artifact", "publication", "media"], "readwrite");
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        for (const [store, key, record] of records) {
          const value =
            store === "media"
              ? {
                  ...record,
                  blob: new Blob([new Uint8Array(record.bytes)], { type: record.mimeType }),
                }
              : record;
          transaction.objectStore(store).put(value, key);
        }
      });
    } finally {
      db.close();
    }
  }, records);
}

export function readPlaygroundKeys(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("scaffold-local", 3);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const stores = ["artifact", "publication", "media"];
      const transaction = db.transaction(stores);
      return Object.fromEntries(
        await Promise.all(
          stores.map(async (store) => {
            const keys = await new Promise((resolve, reject) => {
              const request = transaction.objectStore(store).getAllKeys();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            return [store, keys];
          }),
        ),
      );
    } finally {
      db.close();
    }
  });
}
