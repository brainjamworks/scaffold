import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

export const encodings = ["raw", "gzip", "brotli"];
const manifestPath = ".vite/manifest.json";

function comparePaths(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function summarize(files, sizes) {
  const names = [...new Set(files)].sort(comparePaths);
  const totals = { raw: 0, gzip: 0, brotli: 0 };
  for (const name of names) {
    for (const encoding of encodings) totals[encoding] += sizes.get(name)[encoding];
  }
  return { ...totals, files: names };
}

export function createSizeReader() {
  const cache = new Map();
  return (contents) => {
    const sha256 = createHash("sha256").update(contents).digest("hex");
    if (!cache.has(sha256)) {
      cache.set(sha256, {
        raw: contents.length,
        gzip: gzipSync(contents, { level: 6 }).length,
        brotli: brotliCompressSync(contents, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
        }).length,
        sha256,
      });
    }
    return cache.get(sha256);
  };
}

function emittedFiles(root) {
  return new Set(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => relative(root, join(item.parentPath, item.name)).split("\\").join("/"))
      .filter(
        (file) => !file.split("/").some((part) => part.startsWith(".")) && !file.endsWith(".map"),
      )
      .sort(comparePaths),
  );
}

export function verifyBuildParity(analysis, shipped) {
  if (existsSync(join(shipped, manifestPath))) {
    throw new Error(`Analysis manifest found in deployment output: ${shipped}`);
  }
  const files = emittedFiles(analysis);
  const production = emittedFiles(shipped);
  for (const file of new Set([...files, ...production])) {
    if (
      !files.has(file) ||
      !production.has(file) ||
      !readFileSync(join(analysis, file)).equals(readFileSync(join(shipped, file)))
    ) {
      throw new Error(`Analysis differs from production output: ${join(shipped, file)}`);
    }
  }
}

export function verifyLmsStyles(root, entries) {
  for (const [name, { roots, eager, lazy }] of Object.entries(entries)) {
    const [html] = roots;
    const links = new Set();
    htmlReferences(readFileSync(join(root, html), "utf8"), html, new Set(), links);
    for (const file of eager.css.files) {
      if (!links.has(file)) throw new Error(name + " missing stylesheet link to " + file);
    }
    const readCss = (phase) =>
      phase.css.files.map((file) => readFileSync(join(root, file), "utf8")).join("\n");
    const initial = readCss(eager);
    for (const selector of [".annotationLayer", ".textLayer", ".sc-course-audio-player"]) {
      if (!initial.includes(selector)) throw new Error(`${name} missing eager ${selector} styles`);
    }
    const all = initial + readCss(lazy);
    const learner = name === "learner" || name === "student";
    for (const selector of [".sc-editor-shell", ".sc-presentation-timeline"]) {
      if (all.includes(selector) === learner) {
        throw new Error(
          `${name} ${learner ? "includes" : "missing"} authoring styles for ${selector}`,
        );
      }
    }
  }
}

function localReference(from, url) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(url)) return undefined;
  const path = decodeURIComponent(url.split(/[?#]/)[0]);
  if (!path) return undefined;
  return path.startsWith("/")
    ? posix.normalize(path.slice(1))
    : posix.join(posix.dirname(from), path);
}

function htmlReferences(source, file, modules, stylesheets) {
  const references = [];
  for (const [tag] of source.matchAll(
    /<!--[\s\S]*?(?:-->|$)|<(?:script|link|img|source|audio|video|iframe)\b[^>]*>/gi,
  )) {
    if (tag.startsWith("<!--")) continue;
    const attributes = new Map();
    for (const match of tag.matchAll(/\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const name = match[1].toLowerCase();
      const value = match[2] ?? match[3] ?? match[4];
      attributes.set(name, value);
      if (["src", "href", "poster"].includes(name)) references.push(value);
    }
    const href = attributes.get("href");
    if (href && /^<link\b/i.test(tag) && attributes.get("rel")?.toLowerCase() === "stylesheet") {
      const path = localReference(file, href);
      if (path) stylesheets?.add(path);
    }
    const src = attributes.get("src");
    if (src && /^<script\b/i.test(tag) && attributes.get("type")?.toLowerCase() === "module") {
      const path = localReference(file, src);
      if (path) modules.add(path);
    }
  }
  return references;
}

function cssReferences(source) {
  const urls = [...source.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*))\)/gi)];
  const imports = [...source.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/gi)];
  return [...urls, ...imports].map((match) => (match[1] ?? match[2] ?? match[3]).trim());
}

function preloadReferences(file, source) {
  if (!/\b__vite__mapDeps\s*=/.test(source)) return [];
  const match = source.match(
    /\b__vite__mapDeps\s*=\s*\([^;]*?\.f\s*\|\|\s*\(\s*\w+\.f\s*=\s*(\[[^\]]*\])/,
  );
  if (!match) throw new Error(`Unrecognized Vite dynamic preload map in ${file}`);
  try {
    const paths = JSON.parse(match[1]);
    if (paths.some((path) => typeof path !== "string")) throw new Error("Expected URL strings");
    return paths;
  } catch (cause) {
    throw new Error(`Invalid Vite dynamic preload map in ${file}`, { cause });
  }
}

function category(file, workers) {
  if (workers.has(file) || file.endsWith(".wasm")) return "resources";
  if (/\.[cm]?js$/.test(file)) return "js";
  if (file.endsWith(".css")) return "css";
  if (/\.(?:woff2?|ttf|otf|eot)$/.test(file)) return "fonts";
  if (file.endsWith(".html")) return "html";
  return "resources";
}

function difference(files, excluded) {
  return [...files].filter((file) => !excluded.has(file));
}

function categorize(files, sizes, workers) {
  const groups = { js: [], css: [], fonts: [], html: [], resources: [] };
  for (const file of files) groups[category(file, workers)].push(file);
  return Object.fromEntries(
    Object.entries(groups).map(([name, paths]) => [name, summarize(paths, sizes)]),
  );
}

function buildGraph(root, files, manifest) {
  function requireFile(file, from) {
    if (!files.has(file)) throw new Error(`Missing emitted file "${file}" referenced by ${from}`);
    return file;
  }

  const graph = new Map();
  const workers = new Set();
  for (const [key, chunk] of Object.entries(manifest)) {
    const file = requireFile(chunk.file, `manifest key "${key}"`);
    if (chunk.isWorker || chunk.isWorkerEntry) workers.add(file);
    const edges = graph.get(file) ?? { static: new Set(), deferred: new Set() };
    const imports = (keys) =>
      keys.map((dependency) => {
        if (!Object.hasOwn(manifest, dependency)) {
          throw new Error(`Missing Vite manifest key "${dependency}" imported by "${key}"`);
        }
        return requireFile(
          manifest[dependency].file,
          `manifest key "${dependency}" imported by "${key}"`,
        );
      });
    for (const path of [
      ...imports(chunk.imports ?? []),
      ...(chunk.css ?? []),
      ...(chunk.assets ?? []),
    ]) {
      edges.static.add(requireFile(path, `manifest key "${key}"`));
    }
    for (const path of imports(chunk.dynamicImports ?? [])) edges.deferred.add(path);
    graph.set(file, edges);
  }

  for (const file of files) {
    const type = category(file, workers);
    if (!["html", "css", "js"].includes(type)) continue;
    const source = readFileSync(join(root, file), "utf8");
    const edges = graph.get(file) ?? { static: new Set(), deferred: new Set() };
    if (type === "html") edges.modules = new Set();
    const references =
      type === "html"
        ? htmlReferences(source, file, edges.modules)
        : type === "css"
          ? cssReferences(source)
          : [];
    for (const url of references) {
      const path = localReference(file, url);
      if (path) edges.static.add(requireFile(path, `"${file}" URL "${url}"`));
    }
    if (type === "js") {
      for (const url of preloadReferences(file, source)) {
        // Vite uses importer-relative URLs for the LMS relative base.
        const from = /^\.\.?\//.test(url) ? file : "index.html";
        const path = localReference(from, url);
        if (path) edges.deferred.add(requireFile(path, `"${file}" dynamic preload "${url}"`));
      }
    }
    graph.set(file, edges);
  }
  return { graph, workers, requireFile };
}

function closure(graph, roots, includeDeferred) {
  const seen = new Set();
  const pending = [...roots];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const edges = graph.get(file);
    if (!edges) continue;
    pending.push(...edges.static);
    if (includeDeferred) pending.push(...edges.deferred);
  }
  return seen;
}

export function measureConsumer(root, entrypoints, { repo, measure = createSizeReader() }) {
  const manifest = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
  const files = emittedFiles(root);
  const { graph, workers, requireFile } = buildGraph(root, files, manifest);
  const sizes = new Map([...files].map((file) => [file, measure(readFileSync(join(root, file)))]));
  const hostSizes = new Map();
  const entries = {};
  const closures = new Map();
  const reachable = new Set();
  for (const [name, { html, outer, host = [] }] of Object.entries(entrypoints)) {
    const roots = [requireFile(html, `entry "${name}"`)];
    const htmlEntry = manifest[html];
    if (!htmlEntry?.isEntry || !graph.get(html).modules.has(htmlEntry.file)) {
      throw new Error(`Entry "${name}" HTML "${html}" must load its Vite manifest entry module`);
    }
    if (outer) {
      roots.push(requireFile(outer, `entry "${name}"`));
      if (!Object.values(manifest).some((chunk) => chunk.isEntry && chunk.file === outer)) {
        throw new Error(
          `Entry "${name}" outer module "${outer}" is missing from the Vite manifest`,
        );
      }
    }
    for (const file of host) {
      if (!hostSizes.has(file)) hostSizes.set(file, measure(readFileSync(join(repo, file))));
    }
    const eager = closure(graph, roots, false);
    const all = closure(graph, roots, true);
    const lazy = new Set(difference(all, eager));
    for (const file of all) reachable.add(file);
    closures.set(name, { eager, lazy });
    entries[name] = {
      roots,
      eager: categorize(eager, sizes, workers),
      lazy: categorize(lazy, sizes, workers),
      host: summarize(host, hostSizes),
      reachable: summarize(all, sizes),
    };
  }
  const overlap = {};
  const names = Object.keys(entries);
  for (const [index, left] of names.entries()) {
    for (const right of names.slice(index + 1)) {
      const groups = {};
      for (const first of ["eager", "lazy"]) {
        for (const second of ["eager", "lazy"]) {
          const shared = [...closures.get(left)[first]].filter((file) =>
            closures.get(right)[second].has(file),
          );
          groups[`${first}/${second}`] = categorize(shared, sizes, workers);
        }
      }
      overlap[`${left}/${right}`] = groups;
    }
  }
  return {
    entries,
    overlap,
    publicPackage: summarize(files, sizes),
    hostPackage: summarize(hostSizes.keys(), hostSizes),
    unreachable: summarize(difference(files, reachable), sizes),
    files: Object.fromEntries(sizes),
    hostFiles: Object.fromEntries(
      [...hostSizes.entries()].sort(([left], [right]) => comparePaths(left, right)),
    ),
  };
}

export function identicalAssets(consumers) {
  const hashes = new Map();
  for (const [consumer, report] of Object.entries(consumers)) {
    for (const [file, size] of Object.entries(report.files)) {
      const locations = hashes.get(size.sha256) ?? [];
      locations.push({ consumer, file });
      hashes.set(size.sha256, locations);
    }
  }
  return [...hashes.values()].filter((locations) => locations.length > 1);
}
