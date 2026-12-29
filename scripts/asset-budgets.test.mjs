import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { brotliCompressSync, gzipSync } from "node:zlib";

import {
  identicalAssets,
  measureConsumer,
  verifyBuildParity,
  verifyLmsStyles,
} from "./measure-asset-budgets.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "scaffold-assets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, source) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  };
  const manifest = {
    "index.html": {
      file: "assets/main-v1.js",
      isEntry: true,
      imports: ["shared"],
      dynamicImports: ["feature"],
      css: ["assets/main-v1.css"],
    },
    "author.html": { file: "assets/feature-v1.js", isEntry: true, dynamicImports: ["nested"] },
    outer: { file: "outer.js", isEntry: true, imports: ["shared"] },
    shared: { file: "assets/shared-v1.js" },
    feature: {
      file: "assets/feature-v1.js",
      dynamicImports: ["nested"],
      imports: ["shared"],
      assets: ["assets/renderer-v1.js", "assets/decoder-v1.wasm"],
    },
    nested: { file: "assets/nested-v1.js", imports: ["feature"] },
    worker: { file: "assets/renderer-v1.js", isWorker: true },
    decoder: { file: "assets/decoder-v1.wasm" },
  };
  const saveManifest = () => put(".vite/manifest.json", JSON.stringify(manifest));
  saveManifest();
  put(
    "index.html",
    `<script type="module" src="/assets/main-v1.js"></script>
    <link href='./assets/main-v1.css?version=1' rel="stylesheet">
    <link rel="modulepreload" href="/assets/html-preload-v1.js">
    <link href="https://example.test/remote.css" rel="stylesheet">`,
  );
  put("author.html", '<script type="module" src="./assets/feature-v1.js"></script>');
  put(
    "assets/main-v1.js",
    `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./preload-v1.css","assets/shared-v1.js"])))=>i.map(i=>d[i]);`,
  );
  put(
    "assets/main-v1.css",
    '@import "shared-v1.css"; @font-face { src: url("./font-v1.woff2?#font") }',
  );
  put(
    "assets/preload-v1.css",
    "@font-face { src: url(font-v1.woff2) } p { background: url(data:image/png;base64,AA) }",
  );
  put("assets/shared-v1.css", "p { color: red }");
  for (const name of ["shared", "feature", "nested", "renderer", "html-preload"]) {
    put(`assets/${name}-v1.js`, `/* ${name} */`);
  }
  put("outer.js", "/* outer */");
  put("assets/decoder-v1.wasm", "decoder");
  put("assets/font-v1.woff2", "font");
  put("public-copy.woff2", "font");
  put("assets/main-v1.js.map", "{}");
  const entries = {
    learner: { html: "index.html", outer: "outer.js" },
    author: { html: "author.html" },
  };
  return {
    root,
    put,
    manifest,
    saveManifest,
    measure: () => measureConsumer(root, entries, { repo: root }),
  };
}

test("measures static, dynamic and preload closure by URL, with separate conditional resources", (t) => {
  const { measure } = fixture(t);
  const report = measure();
  const { learner, author } = report.entries;
  assert.deepEqual(learner.eager.js.files, [
    "assets/html-preload-v1.js",
    "assets/main-v1.js",
    "assets/shared-v1.js",
    "outer.js",
  ]);
  assert.deepEqual(learner.lazy.js.files, ["assets/feature-v1.js", "assets/nested-v1.js"]);
  assert.deepEqual(learner.lazy.css.files, ["assets/preload-v1.css"]);
  assert.deepEqual(learner.eager.css.files, ["assets/main-v1.css", "assets/shared-v1.css"]);
  assert.deepEqual(learner.eager.fonts.files, ["assets/font-v1.woff2"]);
  assert.deepEqual(learner.lazy.fonts.files, []);
  assert.deepEqual(learner.lazy.resources.files, [
    "assets/decoder-v1.wasm",
    "assets/renderer-v1.js",
  ]);
  assert.deepEqual(author.eager.resources.files, learner.lazy.resources.files);
  assert.deepEqual(report.overlap["learner/author"]["lazy/eager"].js.files, [
    "assets/feature-v1.js",
  ]);
  assert.deepEqual(report.unreachable.files, ["public-copy.woff2"]);
  assert.deepEqual(identicalAssets({ fixture: report }), [
    [
      { consumer: "fixture", file: "assets/font-v1.woff2" },
      { consumer: "fixture", file: "public-copy.woff2" },
    ],
  ]);
  const contents = Buffer.from("font");
  assert.equal(learner.eager.fonts.raw, contents.length);
  assert.equal(learner.eager.fonts.gzip, gzipSync(contents, { level: 6 }).length);
  assert.equal(learner.eager.fonts.brotli, brotliCompressSync(contents).length);
  assert.equal(
    report.publicPackage.raw,
    learner.reachable.raw + report.unreachable.raw + report.files["author.html"].raw,
  );
});

test("identifies missing manifest edges, HTML/CSS links and dynamic preload files", (t) => {
  const { manifest, saveManifest, put, measure } = fixture(t);
  manifest.feature.dynamicImports = ["absent"];
  saveManifest();
  assert.throws(measure, /manifest key "absent" imported by "feature"/);
  manifest.feature.dynamicImports = ["nested"];
  saveManifest();
  put("assets/main-v1.css", "p { background: url(missing.png) }");
  assert.throws(measure, /assets\/missing.png.*assets\/main-v1.css/);
  put("assets/main-v1.css", "");
  put(
    "assets/main-v1.js",
    'const __vite__mapDeps=(i,m,d=(m.f||(m.f=["assets/deleted.css"])))=>i.map(i=>d[i]);',
  );
  assert.throws(measure, /assets\/deleted.css.*dynamic preload/);
  put("assets/main-v1.js", "const __vite__mapDeps=(i)=>i;");
  assert.throws(measure, /Unrecognized Vite dynamic preload map/);
  put("assets/main-v1.js", "");
  put("index.html", '<script src="./missing.js"></script>');
  assert.throws(measure, /missing.js.*index.html/);
  put("index.html", '<script src="./outer.js"></script>');
  assert.throws(measure, /must load its Vite manifest entry module/);
});

test("preloads and commented or non-module scripts cannot replace the entry", (t) => {
  const { put, measure } = fixture(t);
  for (const html of [
    '<link rel="modulepreload" href="./assets/main-v1.js">',
    '<!-- <script type="module" src="./assets/main-v1.js"></script> -->',
    '<scr<!-- comment -->ipt type="module" src="./assets/main-v1.js"></script>',
    '<script type="application/json" src="./assets/main-v1.js"></script>',
  ]) {
    put("index.html", html);
    assert.throws(measure, /must load its Vite manifest entry module/);
  }
});

test("LMS styles keep media available and editor chrome out of learner views", (t) => {
  const { root, put } = fixture(t);
  const media = ".annotationLayer,.textLayer,.sc-course-audio-player{}";
  const editor = ".sc-editor-shell,.sc-presentation-timeline{}";
  put("media.css", media);
  put("editor.css", editor);
  const phase = (...files) => ({ css: { files } });
  put("frame.html", '<link rel="stylesheet" href="./media.css">');
  const learner = { roots: ["frame.html"], eager: phase("media.css"), lazy: phase() };
  const author = { roots: ["frame.html"], eager: phase("media.css"), lazy: phase("editor.css") };
  verifyLmsStyles(root, { learner, author });
  assert.throws(() => verifyLmsStyles(root, { student: author }), /includes authoring styles/);
  assert.throws(() => verifyLmsStyles(root, { studio: learner }), /missing authoring styles/);
  for (const markup of [
    "",
    '<link rel="preload" as="style" href="./media.css">',
    '<!-- <link rel="stylesheet" href="./media.css"> -->',
  ]) {
    put("frame.html", markup);
    assert.throws(() => verifyLmsStyles(root, { learner }), /missing stylesheet link/);
  }
  put("frame.html", '<link href="media.css" rel="stylesheet">');
  put("media.css", ".annotationLayer,.sc-course-audio-player{}");
  put("editor.css", editor + media);
  assert.throws(() => verifyLmsStyles(root, { author }), /missing eager .textLayer/);
});

test("the CLI fails on eager growth even when total package bytes fit", (t) => {
  const { root, put } = fixture(t);
  const entries = {
    "index.html": undefined,
    "moodle-learner-inner.html": "moodle-ui.js",
    "moodle-inner.html": "moodle-ui.js",
    "student-inner.html": "student-ui.js",
    "studio-inner.html": "studio-ui.js",
  };
  const manifest = {};
  for (const [html, outer] of Object.entries(entries)) {
    const file = html.replace(".html", ".js");
    const css = html.replace(".html", ".css");
    const author = html === "moodle-inner.html" || html === "studio-inner.html";
    put(
      css,
      ".annotationLayer,.textLayer,.sc-course-audio-player{}" +
        (author ? ".sc-editor-shell,.sc-presentation-timeline{}" : ""),
    );
    manifest[html] = { file, isEntry: true, css: [css] };
    put(
      html,
      `<link rel="stylesheet" href="./${css}"><script type="module" src="./${file}"></script>`,
    );
    put(file, html === "student-inner.html" ? Buffer.alloc(3_300_001, 65) : "/* small */");
    if (outer) {
      manifest[outer] = { file: outer, isEntry: true };
      put(outer, "/* outer */");
    }
  }
  put(".vite/manifest.json", JSON.stringify(manifest));
  const command = new URL("./check-asset-budgets.mjs", import.meta.url);
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(command), "--playground", root, "--moodle", root, "--xblock", root],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /xblock\/student eagerJs raw: .* exceeds 3300000/);
  const report = JSON.parse(result.stdout);
  assert(
    report.checks
      .filter((check) => check.category === "publicPackage")
      .every((check) => check.pass),
  );
  assert(report.checks.some((check) => check.scope === "xblock/student" && !check.pass));
});

test("analysis matches shipped bytes and keeps its manifest out of deployment", (t) => {
  const analysis = fixture(t);
  const shipped = fixture(t);
  const check = () => verifyBuildParity(analysis.root, shipped.root);
  assert.throws(check, /Analysis manifest found/);
  rmSync(join(shipped.root, ".vite/manifest.json"));
  check();
  shipped.put("outer.js", "/* changed */");
  assert.throws(check, /differs.*outer\.js/);
  shipped.put("outer.js", "/* outer */");
  shipped.put("extra.js", "");
  assert.throws(check, /differs.*extra\.js/);
  rmSync(join(shipped.root, "extra.js"));
  rmSync(join(shipped.root, "author.html"));
  assert.throws(check, /differs.*author\.html/);
});
