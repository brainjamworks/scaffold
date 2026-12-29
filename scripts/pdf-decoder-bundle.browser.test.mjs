// Run against fresh workspace builds with: node --test scripts/pdf-decoder-bundle.browser.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";

import decoderIntegrity from "../packages/core/src/editor/blocks/resources/pdf-embed/pdf-decoder-integrity.json" with { type: "json" };
import coreManifest from "../packages/core/package.json" with { type: "json" };
import { startLmsLearnerBundleHarness } from "./lms-learner-bundle-harness.mjs";

const requireFromCore = createRequire(new URL("../packages/core/package.json", import.meta.url));
const { chromium } = requireFromCore("playwright");
it("pins decoder integrity to the installed PDF.js distribution", async () => {
  assert.equal(coreManifest.dependencies["pdfjs-dist"], decoderIntegrity.version);
  assert.equal(requireFromCore("pdfjs-dist/package.json").version, decoderIntegrity.version);
  for (const [filename, integrity] of Object.entries(decoderIntegrity.digests)) {
    const bytes = await readFile(requireFromCore.resolve(`pdfjs-dist/wasm/${filename}`));
    assert.equal(
      `sha256-${createHash("sha256").update(bytes).digest("base64")}`,
      integrity,
      filename,
    );
  }
});

const ordinaryText = "Scaffold worker probe";
const text = `BT /F1 20 Tf 20 60 Td (${ordinaryText}) Tj ET`;
const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  "<< /Type /Annot /Subtype /Link /Rect [20 30 120 48] /Border [0 0 0] /A << /S /URI /URI (https://example.com/) >> >>",
];
function makePdf(objects) {
  let body = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const count = objects.length + 1;
  body += `xref\n0 ${count}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}
const pdf = makePdf(objects);
function jbig2Segment(number, type, data) {
  const header = Buffer.alloc(11);
  header.writeUInt32BE(number, 0);
  header[4] = type;
  header[6] = 1;
  header.writeUInt32BE(data.length, 7);
  return Buffer.concat([header, data]);
}
// An 8-by-8 bilevel image using horizontal MMR codes for runs of 0 white and 8 black pixels.
const mmrBits = "00100110101000101".repeat(8) + "000000000001000000000001";
const mmr = Buffer.from(mmrBits.match(/.{1,8}/g).map((bits) => parseInt(bits.padEnd(8, "0"), 2)));
const info = Buffer.alloc(19);
info.writeUInt32BE(8, 0);
info.writeUInt32BE(8, 4);
const region = Buffer.alloc(18);
region.writeUInt32BE(8, 0);
region.writeUInt32BE(8, 4);
region[17] = 1;
const jbig2 = Buffer.concat([
  jbig2Segment(1, 48, info),
  jbig2Segment(2, 38, Buffer.concat([region, mmr])),
  jbig2Segment(3, 49, Buffer.alloc(0)),
]);
const imageObjects = [...objects];
const imageContent = text + "\nq 40 0 0 40 200 20 cm /Stencil Do Q";
imageObjects[2] = imageObjects[2].replace(
  "/Font << /F1 4 0 R >>",
  "/Font << /F1 4 0 R >> /XObject << /Stencil 7 0 R >>",
);
imageObjects[4] = `<< /Length ${imageContent.length} >>\nstream\n${imageContent}\nendstream`;
imageObjects.push(
  `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode /Length ${jbig2.length} >>\nstream\n${jbig2.toString("latin1")}\nendstream`,
);
const scannedPdf = makePdf(imageObjects);
// Raw JPEG 2000 codestream for a synthetic 8-by-8 black RGB image.
const jpx = Buffer.from(
  "/0//UQAvAAAAAAAIAAAACAAAAAAAAAAAAAAACAAAAAgAAAAAAAAAAAADBwEBBwEBBwEB/1IADAAAAAEBBQQEAAD/XAAjIncedup26na8bwBvAG7iZ0xnTGdkUANQA1BFV9JX0ldh/2QAEQABS2FrYWR1LXY1LjIuMf+QAAoAAAAAACUAAf+T39gMBzhCgICAgICAgICAgICAgICAgID/2Q==",
  "base64",
);
imageObjects[6] = `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /Filter /JPXDecode /Length ${jpx.length} >>\nstream\n${jpx.toString("latin1")}\nendstream`;
const jpxPdf = makePdf(imageObjects);

const cases = [
  { name: "no PDF" },
  { name: "ordinary PDF", bytes: pdf },
  { name: "JBIG2 renders", bytes: scannedPdf, decoder: "jbig2" },
  { name: "JPEG 2000 renders", bytes: jpxPdf, decoder: "openjpeg" },
  {
    name: "JBIG2 decoder returns OpenJPEG WASM",
    bytes: scannedPdf,
    decoder: "jbig2",
    failure: "swapped",
  },
  {
    name: "JPEG 2000 decoder returns JBIG2 WASM",
    bytes: jpxPdf,
    decoder: "openjpeg",
    failure: "swapped",
  },
  { name: "JBIG2 decoder returns 404", bytes: scannedPdf, decoder: "jbig2", failure: "missing" },
  { name: "JPEG 2000 decoder returns 404", bytes: jpxPdf, decoder: "openjpeg", failure: "missing" },
  { name: "JBIG2 decoder returns HTML", bytes: scannedPdf, decoder: "jbig2", failure: "invalid" },
  {
    name: "JPEG 2000 decoder returns HTML",
    bytes: jpxPdf,
    decoder: "openjpeg",
    failure: "invalid",
  },
];

const mime = {
  js: "text/javascript",
  css: "text/css",
  html: "text/html",
  wasm: "application/wasm",
};
const playground = http.createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path === "/seed") {
    res.setHeader("Content-Type", "text/html");
    res.end("<html></html>");
    return;
  }
  const file = path === "/" ? "/index.html" : path;
  readFile(new URL(`../apps/playground/dist${file}`, import.meta.url))
    .then((body) => {
      res.setHeader("Content-Type", mime[file.split(".").at(-1)] ?? "application/octet-stream");
      res.end(body);
    })
    .catch((error) => {
      if (error.code === "ENOENT") {
        res.writeHead(404).end();
        return;
      }
      res.destroy(error);
    });
});

function createContent(fixture, consumer, pdfUrl) {
  const document = structuredClone(fixture.learnerContent);
  const surface = document.content[0].content[0];
  if (consumer === "playground") {
    surface.content = [
      {
        type: "paragraph",
        attrs: { id: "pdfparagraph" },
        content: [{ type: "text", text: "PDF bundle fixture" }],
      },
    ];
  }
  if (pdfUrl) {
    surface.content.push({
      type: "pdf_embed",
      attrs: {
        id: "pdfbundle001",
        data: {
          type: "pdf_embed",
          title: "PDF bundle probe",
          initialPage: 1,
          source: { mode: "external", src: pdfUrl },
        },
      },
    });
  }
  return document;
}

async function seedPlayground(page, origin, content) {
  await page.goto(`${origin}/seed`);
  await page.evaluate(async (content) => {
    await new Promise((resolve, reject) => {
      const open = indexedDB.open("scaffold-local", 3);
      open.onupgradeneeded = () => {
        for (const store of ["artifact", "publication", "media"])
          open.result.createObjectStore(store);
      };
      open.onerror = reject;
      open.onsuccess = () => {
        const transaction = open.result.transaction("artifact", "readwrite");
        transaction.objectStore("artifact").put(
          {
            artifact: {
              id: "scaffold-local-artifact",
              title: "PDF bundle fixture",
              mode: "page",
              content,
            },
            artifactRevision: "pdf-bundle",
            savedAt: new Date().toISOString(),
          },
          "scaffold-local-artifact",
        );
        transaction.oncomplete = resolve;
        transaction.onerror = reject;
      };
    });
  }, content);
}

async function injectLearnerContent(context, consumer, content) {
  if (consumer === "moodle") {
    await context.route("**/api/moodle/ajax*", async (route) => {
      if (route.request().postDataJSON().methodName !== "mod_scaffold_get_payload") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const json = await response.json();
      if (json.result?.learnerPublicationJson) {
        json.result.learnerPublicationJson = JSON.stringify({
          status: "supported",
          learnerContent: content,
        });
      }
      await route.fulfill({ response, json });
    });
  } else {
    await context.route("**/api/xblock/student-init*", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.learnerPublication.learnerContent = content;
      await route.fulfill({ response, json });
    });
  }
}

await describe("PDF decoders in built consumers", () => {
  let harness;
  let browser;
  let playgroundOrigin;
  before(async () => {
    harness = await startLmsLearnerBundleHarness();
    browser = await chromium.launch();
    await once(playground.listen(0, "127.0.0.1"), "listening");
    playgroundOrigin = `http://127.0.0.1:${playground.address().port}`;
  });
  after(async () => {
    await browser?.close();
    await harness?.close();
    if (playground.listening) {
      await new Promise((resolve, reject) => {
        playground.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  for (const consumer of ["playground", "moodle", "xblock"]) {
    for (const { name, bytes, decoder, failure } of cases) {
      it(`${consumer}: ${name}`, { timeout: 20000 }, async () => {
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          const workers = [];
          const decoderRequests = [];
          const errors = [];
          const decoderAsset = /\/(jbig2|openjpeg)(?:-[^/]+)?\.wasm$/;
          page.on("worker", (worker) => workers.push(worker.url()));
          page.on("request", (request) => {
            const match = decoderAsset.exec(new URL(request.url()).pathname);
            if (match) decoderRequests.push(match[1]);
          });
          page.on("pageerror", (error) => errors.push(error.message));

          const origin = consumer === "playground" ? playgroundOrigin : harness.origin;
          const pdfUrl = `${origin}/decoder-probe.pdf`;
          const content = createContent(harness.fixture, consumer, bytes ? pdfUrl : null);
          if (bytes)
            await context.route(pdfUrl, (route) =>
              route.fulfill({
                contentType: "application/pdf",
                body: bytes,
              }),
            );
          if (failure === "swapped") {
            const otherDecoder = decoder === "jbig2" ? "openjpeg" : "jbig2";
            const swappedBytes = await readFile(
              requireFromCore.resolve(`pdfjs-dist/wasm/${otherDecoder}.wasm`),
            );
            assert.ok(WebAssembly.validate(swappedBytes));
            await context.route(decoderAsset, (route) =>
              route.fulfill({ contentType: "application/wasm", body: swappedBytes }),
            );

            const unaffectedUrl = `${origin}/unaffected.pdf`;
            const surface = content.content[0].content[0];
            const unaffectedEmbed = structuredClone(surface.content.at(-1));
            unaffectedEmbed.attrs.id = "pdfbundle002";
            unaffectedEmbed.attrs.data.title = "Unaffected PDF";
            unaffectedEmbed.attrs.data.source.src = unaffectedUrl;
            surface.content.push(unaffectedEmbed);
            await context.route(unaffectedUrl, (route) =>
              route.fulfill({ contentType: "application/pdf", body: pdf }),
            );
          } else if (failure)
            await context.route(decoderAsset, (route) =>
              route.fulfill(
                failure === "missing"
                  ? { status: 404 }
                  : {
                      status: 200,
                      contentType: "text/html",
                      body: "<html>Missing asset</html>",
                    },
              ),
            );

          if (consumer === "playground") {
            await seedPlayground(page, origin, content);
            await page.goto(origin);
          } else {
            await injectLearnerContent(context, consumer, content);
            await page.goto(harness.urlFor(consumer, { width: 900, height: 750 }));
          }

          const scope =
            consumer === "playground"
              ? page
              : page.frameLocator(`iframe.sc-${consumer}-isolated-frame`);
          const preview = scope.getByRole("group", { name: "PDF bundle probe preview" });
          if (!bytes) {
            if (consumer === "playground")
              await scope
                .getByText("PDF bundle fixture", { exact: true })
                .waitFor({ timeout: 8000 });
            else await scope.getByTestId("page-player").waitFor({ timeout: 8000 });
          } else if (failure) {
            await preview
              .getByRole("alert")
              .filter({ hasText: "We couldn't load this PDF." })
              .waitFor({ timeout: 8000 });
            assert.equal(await preview.locator("canvas").count(), 0);
            const link = scope.getByRole("link", { name: "Open PDF bundle probe in new tab" });
            await link.waitFor();
            assert.equal(await link.getAttribute("href"), pdfUrl);
            if (failure === "swapped") {
              const unaffectedPreview = scope.getByRole("group", {
                name: "Unaffected PDF preview",
              });
              await unaffectedPreview.locator("canvas").waitFor();
              await unaffectedPreview.locator(".textLayer").getByText(ordinaryText).waitFor();
              assert.equal(await unaffectedPreview.getByRole("alert").count(), 0);
            }
          } else {
            const canvas = preview.locator("canvas");
            await canvas.waitFor({ timeout: 8000 });
            await preview.locator(".textLayer").getByText(ordinaryText).waitFor();
            await preview
              .locator('.annotationLayer a[href="https://example.com/"]')
              .waitFor({ state: "attached" });
            if (decoder) {
              const frame =
                consumer === "playground"
                  ? page
                  : await (
                      await page.locator(`iframe.sc-${consumer}-isolated-frame`).elementHandle()
                    ).contentFrame();
              await frame.waitForFunction(
                () => {
                  const canvas = document.querySelector(".react-pdf__Page canvas");
                  if (!canvas?.width || !canvas.height) return false;
                  const pixel = canvas
                    .getContext("2d")
                    .getImageData(
                      Math.floor((canvas.width * 220) / 300),
                      Math.floor(canvas.height * 0.6),
                      1,
                      1,
                    ).data;
                  return pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0 && pixel[3] === 255;
                },
                null,
                { timeout: 5000 },
              );
            }
            assert.equal(await preview.getByRole("alert").count(), 0);
          }

          assert.equal(
            workers.some((url) => /pdf\.worker/.test(url)),
            Boolean(bytes),
          );
          assert.deepEqual([...new Set(decoderRequests)], decoder ? [decoder] : []);
          assert.deepEqual(errors, []);
        } finally {
          try {
            await context.unrouteAll({ behavior: "wait" });
          } finally {
            await context.close();
          }
        }
      });
    }
  }
});
