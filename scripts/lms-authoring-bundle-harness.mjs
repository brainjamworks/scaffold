import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const moodle = "adapters/moodle/scaffold";
const xblock = "adapters/xblock/scaffold_xblock";
const format = "packages/core/dist/format.js";

export const fixtureText = "Local authoring fixture";
export const uiLocale = "fr-CA";
export const csrfToken = "fixture-studio-csrf";
export const cmid = 42;
export const publicationStatus = {
  currentArtifactRevision: "fixture-1",
  publishedArtifactRevision: null,
  publishedAt: null,
};

export const adapters = {
  moodle: {
    channel: "scaffold.moodle.bridge",
    version: 3,
    inner: "moodle-inner.html",
    frame: ".sc-moodle-isolated-frame",
    scroll: ".sc-moodle-editor-scroll",
    id: "moodle-cm-42",
  },
  xblock: {
    channel: "scaffold.xblock.bridge",
    version: 2,
    inner: "studio-inner.html",
    frame: ".sc-xblock-isolated-frame",
    scroll: ".sc-xblock-editor-scroll",
    id: "block-v1:TestOrg+TestCourse+2026+type@scaffold+block@fixture",
  },
};

const assets = {
  "/moodle/public/": `${moodle}/public`,
  "/xblock/public/": `${xblock}/public`,
};
const hostFiles = {
  "/moodle/styles.css": `${moodle}/styles.css`,
  "/moodle/bootstrap.js": `${moodle}/amd/build/bootstrap.min.js`,
  "/xblock/studio.js": `${xblock}/static/studio.js`,
  "/xblock/studio-host.css": `${xblock}/static/studio-host.css`,
};
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
};

export async function createFixtureArtifact(adapter) {
  const { createScaffoldDocumentContent } = await import(new URL(`../${format}`, import.meta.url));
  const content = createScaffoldDocumentContent({ mode: "page", overflowMode: "grow" });
  content.attrs = { semanticLabel: null };
  const [document] = content.content;
  const [surface] = document.content;
  document.attrs.id = "authordoc001";
  surface.attrs = {
    ...surface.attrs,
    id: "authorsurf01",
    notes: null,
    semanticLabel: null,
    settings: {},
    title: null,
  };
  surface.content = Array.from({ length: 36 }, (_, index) => ({
    type: "paragraph",
    attrs: {
      id: `authorpar${String(index).padStart(3, "0")}`,
      semanticLabel: null,
      textAlign: "left",
    },
    content: [{ type: "text", text: `${fixtureText} ${index + 1}` }],
  }));
  return { id: adapters[adapter].id, title: fixtureText, mode: "page", content };
}

async function listFiles(directory) {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) => {
        const path = `${directory}/${entry.name}`;
        return entry.isDirectory() ? listFiles(path) : path;
      }),
    )
  ).flat();
}

export async function authoringBundleFingerprints() {
  const required = [
    ...Object.values(hostFiles),
    `${moodle}/public/moodle-ui.js`,
    `${moodle}/public/moodle-inner.html`,
    `${xblock}/public/studio-ui.js`,
    `${xblock}/public/studio-inner.html`,
    format,
  ];
  try {
    const paths = new Set([
      ...required,
      ...(await listFiles(assets["/moodle/public/"])),
      ...(await listFiles(assets["/xblock/public/"])),
    ]);
    const hashes = {};
    for (const path of [...paths].sort((a, b) => a.localeCompare(b, "en"))) {
      const bytes = await readFile(join(root, path));
      hashes[path] = createHash("sha256").update(bytes).digest("hex");
    }
    return hashes;
  } catch (cause) {
    throw new Error("Build the workspace and both LMS bundles (vp run verify:build) first.", {
      cause,
    });
  }
}

function hostPage(adapter, artifact) {
  const { inner } = adapters[adapter];
  const moodleConfig = {
    cmid,
    scaffoldid: 7,
    surface: "authoring",
    returnUrl: "/simulated-activity",
    bundleUrl: "/moodle/public/moodle-ui.js",
    innerUrl: `/moodle/public/${inner}`,
    sesskey: "fixture-moodle-session",
    uiLocale,
  };
  const { content: _content, ...metadata } = artifact;
  const studioConfig = {
    view: "studio",
    outerUrl: "/xblock/public/studio-ui.js",
    innerUrl: `/xblock/public/${inner}`,
    protocolVersion: 1,
    uiLocale,
    artifactAccess: { status: "supported", artifact: metadata },
    artifact,
    publicationStatus,
  };
  const boot =
    adapter === "moodle"
      ? `<div id="mount" class="scaffold-moodle scaffold-moodle-authoring"></div>
        <script>
          globalThis.define = (_name, _dependencies, factory) => {
            const exports = {};
            const ajax = { call: (calls) => calls.map(async (call) => {
              const response = await fetch("/fixture/moodle/ajax", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(call),
              });
              if (!response.ok) throw new Error("Fixture rejected Moodle service call");
              return response.json();
            }) };
            factory(exports, ajax);
            exports.init("mount", { ...${JSON.stringify(moodleConfig)}, wwwroot: location.origin });
          };
        </script>
        <script src="/moodle/bootstrap.js"></script>`
      : `<div class="modal-type-scaffold modal-window modal-editor">
          <div class="edit-xblock-modal"><div class="modal-content">
            <div class="modal-header">Simulated Studio heading</div>
            <div class="xblock-editor"><div class="xblock xblock-studio_view">
              <div id="mount" class="scaffold-xblock scaffold-studio"></div>
            </div></div>
            <div class="modal-actions">Simulated Studio actions</div>
          </div></div>
        </div>
        <script src="/xblock/studio.js"></script>
        <script>
          const target = document.getElementById("mount");
          const wrapped = { get: () => target };
          const runtime = {
            handlerUrl(element, handler) {
              if (element !== wrapped) throw new Error("Studio handler lost its host element");
              return "/fixture/xblock/" + encodeURIComponent(handler);
            },
            notify() {},
          };
          ScaffoldStudioView(runtime, wrapped, ${JSON.stringify(studioConfig)});
        </script>`;
  return `<!doctype html>
    <html lang="en-GB"><head>
      <meta charset="utf-8">
      <meta name="csrf-token" content="${csrfToken}">
      <link rel="stylesheet" href="${adapter === "moodle" ? "/moodle/styles.css" : "/xblock/studio-host.css"}">
      <style>
        body { margin: 0; }
        button { color: rgb(133, 17, 91) !important; font-size: 33px !important; }
        .modal-window { width: 440px; height: 300px; overflow: auto; }
      </style>
    </head><body class="path-mod-scaffold scaffold-moodle-authoring-page">
      <button id="host-control" style="position: fixed; bottom: 0; right: 0; z-index: 2000">Host control</button>
      ${boot}
    </body></html>`;
}

export async function startAuthoringHarness() {
  const fixtures = {
    moodle: await createFixtureArtifact("moodle"),
    xblock: await createFixtureArtifact("xblock"),
  };
  async function serve(request, response) {
    const { pathname } = new URL(request.url, "http://localhost");
    if (Object.hasOwn(fixtures, pathname.slice(1)) && request.method === "GET") {
      response.writeHead(200, { "Content-Type": mime[".html"] });
      response.end(hostPage(pathname.slice(1), fixtures[pathname.slice(1)]));
      return;
    }
    const prefix = Object.keys(assets).find((candidate) => pathname.startsWith(candidate));
    const path =
      hostFiles[pathname] ?? (prefix && `${assets[prefix]}/${pathname.slice(prefix.length)}`);
    if (request.method === "GET" && path && !path.split("/").includes("..")) {
      try {
        const bytes = await readFile(join(root, path));
        response.writeHead(200, {
          "Content-Type": mime[extname(path)] ?? "application/octet-stream",
        });
        response.end(bytes);
        return;
      } catch (error) {
        if (error.code !== "ENOENT") {
          response.writeHead(500).end();
          return;
        }
      }
    }
    response.writeHead(404).end();
  }
  const server = http.createServer((request, response) => {
    serve(request, response).catch((error) => response.destroy(error));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    fixtures,
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
