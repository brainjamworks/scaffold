import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import ts from "typescript";
import { loadConfigFromFile } from "vite";
import { parse as parseYaml } from "yaml";

const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CORE_PACKAGE_ROOT = resolve(REPOSITORY_ROOT, "packages/core");
const CORE_SOURCE_ROOT = resolve(CORE_PACKAGE_ROOT, "src");
const CORE_DIST_ROOT = resolve(CORE_PACKAGE_ROOT, "dist");
const CORE_STYLES_SOURCE_ROOT = resolve(CORE_SOURCE_ROOT, "styles");
const CORE_COURSE_THEME_SOURCE_ROOT = resolve(CORE_SOURCE_ROOT, "theme/course");
const PRIVATE_AGENT_PACKAGE = "@scaffold/agent";
const LEGACY_LEARNING_EVENT_PATHS = [
  "packages/core/src/host/ports/xapi.test.ts",
  "packages/core/src/host/ports/xapi.ts",
  "packages/core/src/runtime/xapi",
];
const LEGACY_LEARNING_EVENT_SCAN_ROOTS = ["packages/core/src", "adapters"];
const LEGACY_LEARNING_EVENT_SOURCE_EXTENSIONS = [
  ".cjs",
  ".html",
  ".js",
  ".jsx",
  ".md",
  ".mjs",
  ".php",
  ".py",
  ".ts",
  ".tsx",
];
const LEGACY_LEARNING_EVENT_SYMBOLS = [
  /\b(?:XapiActivity|XapiActivityDefinition|XapiContextTemplate|XapiDuration|XapiInteractionComponent|XapiInteractionType|XapiIri|XapiIriSchema|XapiJsonValue|XapiLanguageMap|XapiPort|XapiResult|XapiScore|XapiStatementDraft|XapiStatementDraftSchema|XapiStatementTemplate|XapiStatementTemplateSchema|XapiTimestamp|XapiUuid|XapiVerb)\b/,
  /\b(?:ChecklistItemToggledXapiEvent|EncodedXapiAssessmentResponse|FlashcardFlippedXapiEvent|FlashcardRatedXapiEvent|LearnerActivityXapiEvent|XapiLayoutKind|XapiLearnerActivityKind|XapiResourceKind|XapiSurfaceKind|XapiVisualItemKind)\b/,
  /\b(?:CreateXapiSessionInput|XapiRuntimeProvider|XapiRuntimeProviderProps|XapiSession|XapiSessionAccessor|XapiSessionState)\b/,
  /\b(?:XAPI_ACTIVITY_TYPES|XAPI_EXTENSIONS|XAPI_SESSION_MAX_PENDING_STATEMENTS|XAPI_VERBS)\b/,
  /\b(?:adaptLearningEventSessionForXapiMigration|createXapiSession|isXapiLearnerActivityKind|recordLearningEventDraftForMigration)\b/,
  /\bbuild[A-Za-z0-9_]*StatementDraft\b/,
  /\brecordDraft\b/,
  /\buseXapi[A-Za-z0-9_]*\b/,
  /\bxapiActivityId\b/,
  /\b(?:ports|services)\.xapi\b/,
  /\bxapi\.accept\b/,
  /\baccept_xapi_statement\b/,
];
const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

async function readJson(relativePath) {
  return JSON.parse(await readFile(resolve(REPOSITORY_ROOT, relativePath), "utf8"));
}

function findLegacyLearningEventSeams(repositoryRoot) {
  const violations = [];

  for (const relativePath of LEGACY_LEARNING_EVENT_PATHS) {
    const absolutePath = resolve(repositoryRoot, relativePath);
    if (ts.sys.fileExists(absolutePath) || ts.sys.directoryExists(absolutePath)) {
      violations.push(`${relativePath}: deleted compatibility path exists`);
    }
  }

  const sourceFiles = LEGACY_LEARNING_EVENT_SCAN_ROOTS.flatMap((relativeRoot) =>
    ts.sys.readDirectory(
      resolve(repositoryRoot, relativeRoot),
      LEGACY_LEARNING_EVENT_SOURCE_EXTENSIONS,
      undefined,
      ["**/*"],
    ),
  );
  const readmePath = resolve(repositoryRoot, "README.md");
  if (ts.sys.fileExists(readmePath)) sourceFiles.push(readmePath);

  for (const absolutePath of new Set(sourceFiles)) {
    const source = ts.sys.readFile(absolutePath);
    if (source === undefined) continue;

    for (const pattern of LEGACY_LEARNING_EVENT_SYMBOLS) {
      const match = pattern.exec(source);
      if (!match) continue;
      const line = source.slice(0, match.index).split("\n").length;
      violations.push(
        `${relative(repositoryRoot, absolutePath)}:${line}: forbidden compatibility symbol ${match[0]}`,
      );
    }
  }

  return violations.sort();
}

async function readWorkspaceManifests() {
  const workspace = parseYaml(
    await readFile(resolve(REPOSITORY_ROOT, "pnpm-workspace.yaml"), "utf8"),
  );
  assert.ok(Array.isArray(workspace.packages), "pnpm-workspace.yaml packages must be an array");

  const manifestPaths = ts.sys.readDirectory(
    REPOSITORY_ROOT,
    [".json"],
    undefined,
    workspace.packages.map((pattern) => `${pattern}/package.json`),
  );
  assert.ok(manifestPaths.length > 0, "workspace package globs must discover manifests");

  return Promise.all(
    manifestPaths.map(async (manifestPath) => ({
      manifest: JSON.parse(await readFile(manifestPath, "utf8")),
      relativePath: relative(REPOSITORY_ROOT, manifestPath),
    })),
  );
}

function declaredDependencyNames(manifest) {
  return DEPENDENCY_SECTIONS.flatMap((section) => Object.keys(manifest[section] ?? {}));
}

function scaffoldDependencyNames(manifest) {
  return declaredDependencyNames(manifest)
    .filter((name) => name.startsWith("@scaffold/"))
    .sort();
}

function compareCodeUnits(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function manifestNamed(records, name) {
  const record = records.find(({ manifest }) => manifest.name === name);
  assert.ok(record, `workspace must contain ${name}`);
  return record.manifest;
}

function parseTypeScriptConfig(relativePath) {
  const configPath = resolve(REPOSITORY_ROOT, relativePath);
  const readResult = ts.readConfigFile(configPath, (fileName) => ts.sys.readFile(fileName));
  if (readResult.error) {
    assert.fail(
      `${relativePath}: ${ts.flattenDiagnosticMessageText(readResult.error.messageText, "\n")}`,
    );
  }

  const parsed = ts.parseJsonConfigFileContent(
    readResult.config,
    ts.sys,
    dirname(configPath),
    undefined,
    configPath,
  );
  assert.equal(
    parsed.errors.length,
    0,
    `${relativePath}: ${ts.formatDiagnostics(parsed.errors, {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => REPOSITORY_ROOT,
      getNewLine: () => "\n",
    })}`,
  );
  return parsed;
}

function isPathInside(parentPath, candidatePath) {
  const relationship = relative(parentPath, candidatePath);
  return (
    relationship === "" ||
    (relationship !== ".." && !relationship.startsWith(`..${sep}`) && !isAbsolute(relationship))
  );
}

function aliasEntries(alias) {
  if (!alias) return [];
  if (Array.isArray(alias)) {
    return alias.map(({ find, replacement }) => ({ find: String(find), replacement }));
  }
  return Object.entries(alias).map(([find, replacement]) => ({ find, replacement }));
}

async function loadViteConfig(relativePath) {
  const configPath = resolve(REPOSITORY_ROOT, relativePath);
  const loaded = await loadConfigFromFile(
    { command: "build", mode: "test", isSsrBuild: false, isPreview: false },
    configPath,
    dirname(configPath),
  );
  assert.ok(loaded, `${relativePath} must load through Vite`);
  return loaded.config;
}

test("root owns the exact YAML parser version used by repository metadata validation", async () => {
  const rootManifest = await readJson("package.json");
  assert.equal(rootManifest.devDependencies?.yaml, "2.9.0", "root devDependencies.yaml");
});

test("generalised Learning Events retain no legacy producer or runtime seam", () => {
  assert.deepEqual(findLegacyLearningEventSeams(REPOSITORY_ROOT), []);
});

test("the Learning Event contraction guard detects paths and type-only aliases", async (t) => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "scaffold-learning-event-contraction-"));
  t.after(() => rm(fixtureRoot, { force: true, recursive: true }));
  const hostPortTestPath = resolve(fixtureRoot, "packages/core/src/host/ports/xapi.test.ts");
  const typeAliasPath = resolve(fixtureRoot, "packages/core/src/entrypoints/ports.ts");
  const excludedTestPath = resolve(fixtureRoot, "scripts/repository-metadata.test.mjs");

  await Promise.all([
    mkdir(resolve(fixtureRoot, "packages/core/src/runtime/xapi"), { recursive: true }),
    mkdir(dirname(hostPortTestPath), { recursive: true }).then(() =>
      writeFile(hostPortTestPath, "export {};\n", "utf8"),
    ),
    mkdir(dirname(typeAliasPath), { recursive: true }).then(() =>
      writeFile(
        typeAliasPath,
        [
          "export type XapiPort = unknown;",
          "export const XAPI_VERBS = {};",
          "export function buildInitializedStatementDraft() {}",
          "",
        ].join("\n"),
        "utf8",
      ),
    ),
    mkdir(dirname(excludedTestPath), { recursive: true }).then(() =>
      writeFile(excludedTestPath, "const fixture = 'XapiSession';\n", "utf8"),
    ),
  ]);

  const violations = findLegacyLearningEventSeams(fixtureRoot);
  assert.ok(violations.some((violation) => violation.includes("runtime/xapi")));
  assert.ok(violations.some((violation) => violation.includes("host/ports/xapi.test.ts")));
  assert.ok(violations.some((violation) => violation.includes("XapiPort")));
  assert.ok(violations.some((violation) => violation.includes("XAPI_VERBS")));
  assert.ok(violations.some((violation) => violation.includes("buildInitializedStatementDraft")));
  assert.equal(
    violations.some((violation) => violation.includes("repository-metadata")),
    false,
  );
});

test("workspace manifests declare the selected Scaffold package DAG", async () => {
  const records = await readWorkspaceManifests();

  assert.deepEqual(scaffoldDependencyNames(manifestNamed(records, "@scaffold/contracts")), []);
  assert.deepEqual(scaffoldDependencyNames(manifestNamed(records, "@scaffold/grading")), [
    "@scaffold/contracts",
  ]);
  assert.deepEqual(scaffoldDependencyNames(manifestNamed(records, "@scaffold/core")), [
    "@scaffold/contracts",
  ]);
  assert.deepEqual(scaffoldDependencyNames(manifestNamed(records, "@scaffold/playground")), [
    "@scaffold/contracts",
    "@scaffold/core",
    "@scaffold/grading",
  ]);

  const adapters = records.filter(({ relativePath }) => relativePath.startsWith("adapters/"));
  assert.ok(adapters.length > 0, "workspace package globs must discover public adapters");
  for (const { manifest, relativePath } of adapters) {
    assert.deepEqual(
      scaffoldDependencyNames(manifest),
      ["@scaffold/contracts", "@scaffold/core"],
      `${relativePath} Scaffold dependencies`,
    );
  }
});

test("public manifests and lock metadata contain no private Agent package", async () => {
  const records = [
    { manifest: await readJson("package.json"), relativePath: "package.json" },
    ...(await readWorkspaceManifests()),
  ];

  for (const { manifest, relativePath } of records) {
    assert.notEqual(manifest.name, PRIVATE_AGENT_PACKAGE, `${relativePath} package name`);
    for (const section of DEPENDENCY_SECTIONS) {
      assert.equal(
        Object.hasOwn(manifest[section] ?? {}, PRIVATE_AGENT_PACKAGE),
        false,
        `${relativePath} ${section}.${PRIVATE_AGENT_PACKAGE}`,
      );
    }
  }

  const lock = parseYaml(await readFile(resolve(REPOSITORY_ROOT, "pnpm-lock.yaml"), "utf8"));
  for (const section of ["importers", "packages", "snapshots"]) {
    assert.ok(
      lock[section] && typeof lock[section] === "object",
      `lock ${section} must be an object`,
    );
    for (const key of Object.keys(lock[section])) {
      assert.equal(
        key.includes(PRIVATE_AGENT_PACKAGE),
        false,
        `lock ${section} key must not contain ${PRIVATE_AGENT_PACKAGE}: ${key}`,
      );
    }
  }

  for (const [importerName, importer] of Object.entries(lock.importers)) {
    for (const section of DEPENDENCY_SECTIONS) {
      assert.equal(
        Object.hasOwn(importer[section] ?? {}, PRIVATE_AGENT_PACKAGE),
        false,
        `lock importer ${importerName} ${section}.${PRIVATE_AGENT_PACKAGE}`,
      );
    }
  }
});

test("installable adapters expose explicit non-publishing package tasks", async () => {
  const moodle = await readJson("adapters/moodle/package.json");
  const xblock = await readJson("adapters/xblock/package.json");

  const expectedCommand =
    "python3 scripts/package.py --check && vp run verify && python3 scripts/package.py";
  assert.equal(moodle.scripts?.package, expectedCommand);
  assert.equal(xblock.scripts?.package, expectedCommand);
  assert.equal(Object.hasOwn(moodle.scripts ?? {}, "publish"), false);
  assert.equal(Object.hasOwn(xblock.scripts ?? {}, "publish"), false);
});

test("release tooling excludes unused Terser and locks the approved fast-uri version", async () => {
  const lock = parseYaml(await readFile(resolve(REPOSITORY_ROOT, "pnpm-lock.yaml"), "utf8"));
  const workspace = parseYaml(
    await readFile(resolve(REPOSITORY_ROOT, "pnpm-workspace.yaml"), "utf8"),
  );

  assert.equal(Object.hasOwn(workspace.overrides ?? {}, "fast-uri"), false);
  assert.deepEqual(
    Object.keys(lock.packages).filter((entry) => entry.startsWith("terser@")),
    [],
  );
  assert.deepEqual(
    Object.keys(lock.packages).filter((entry) => entry.startsWith("fast-uri@")),
    ["fast-uri@3.1.9"],
  );
  assert.equal(lock.snapshots["ajv@8.21.0"]?.dependencies?.["fast-uri"], "3.1.9");
});

test("repository tooling gate includes release candidate verification", async () => {
  const configSource = await readFile(resolve(REPOSITORY_ROOT, "vite.config.ts"), "utf8");

  assert.match(configSource, /scripts\/generate-third-party-notices\.test\.mjs/);
  assert.match(configSource, /scripts\/generate-third-party-notices\.mjs --check/);
  assert.match(configSource, /scripts\/prepare-release-candidate\.test\.mjs/);
  assert.match(configSource, /scripts\/release-workflow\.test\.mjs/);
});

test("Core exposes exactly the supported public subpaths", async () => {
  const coreManifest = await readJson("packages/core/package.json");
  const expectedExports = {
    "./runtime": {
      types: "./dist/runtime.d.ts",
      default: "./dist/runtime.js",
    },
    "./authoring": {
      types: "./dist/authoring.d.ts",
      default: "./dist/authoring.js",
    },
    "./agent-host": {
      types: "./dist/agent-host.d.ts",
      default: "./dist/agent-host.js",
    },
    "./extensions": {
      types: "./dist/extensions.d.ts",
      default: "./dist/extensions.js",
    },
    "./format": {
      types: "./dist/format.d.ts",
      default: "./dist/format.js",
    },
    "./ports": {
      types: "./dist/ports.d.ts",
      default: "./dist/ports.js",
    },
    "./media-policy": {
      types: "./dist/media-policy.d.ts",
      default: "./dist/media-policy.js",
    },
    "./styles.css": {
      default: "./dist/styles/globals.css",
    },
  };

  assert.deepEqual(coreManifest.exports, expectedExports, "packages/core/package.json exports");
  assert.equal(
    Object.hasOwn(coreManifest.exports, "."),
    false,
    "Core must not expose a root barrel",
  );
  assert.equal(
    Object.keys(coreManifest.exports).some((subpath) => subpath.includes("*")),
    false,
    "Core must not expose wildcard internal subpaths",
  );
});

function projectCoreStylesheetPackTarget(sourceAbsolutePath) {
  if (isPathInside(CORE_STYLES_SOURCE_ROOT, sourceAbsolutePath)) {
    return resolve(CORE_DIST_ROOT, "styles", relative(CORE_STYLES_SOURCE_ROOT, sourceAbsolutePath));
  }
  if (
    isPathInside(CORE_COURSE_THEME_SOURCE_ROOT, sourceAbsolutePath) &&
    sourceAbsolutePath.endsWith(".css")
  ) {
    return resolve(
      CORE_DIST_ROOT,
      "theme/course",
      relative(CORE_COURSE_THEME_SOURCE_ROOT, sourceAbsolutePath),
    );
  }
  return null;
}

function collectCoreStylesheetDependencyTree(entrySourcePath) {
  const visitedCssSources = new Set();
  const relativeAssetSources = new Set();
  const packageImports = new Set();

  function visitCss(sourcePath) {
    if (visitedCssSources.has(sourcePath)) return;
    assert.equal(
      ts.sys.fileExists(sourcePath),
      true,
      `Core stylesheet dependency must exist in source: ${relative(REPOSITORY_ROOT, sourcePath)}`,
    );
    const sourceDistPath = projectCoreStylesheetPackTarget(sourcePath);
    assert.ok(
      sourceDistPath,
      `Core stylesheet dependency must be covered by pack.copy: ${relative(REPOSITORY_ROOT, sourcePath)}`,
    );
    visitedCssSources.add(sourcePath);

    const css = (ts.sys.readFile(sourcePath) ?? "").replace(/\/\*[\s\S]*?\*\//g, "");

    for (const match of css.matchAll(/@import\s+["']([^"']+)["']\s*;/g)) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) {
        packageImports.add(specifier);
        continue;
      }

      const targetSourcePath = resolve(dirname(sourcePath), specifier);
      const targetDistPath = projectCoreStylesheetPackTarget(targetSourcePath);
      assert.ok(
        targetDistPath,
        `${relative(REPOSITORY_ROOT, sourcePath)} @import "${specifier}" must stay within pack.copy outputs`,
      );
      const resolvedDistImport = resolve(dirname(sourceDistPath), specifier);
      assert.equal(
        isPathInside(CORE_DIST_ROOT, resolvedDistImport),
        true,
        `${relative(REPOSITORY_ROOT, sourceDistPath)} @import "${specifier}" must stay inside packages/core/dist`,
      );
      assert.equal(
        resolvedDistImport,
        targetDistPath,
        `${relative(REPOSITORY_ROOT, sourceDistPath)} @import "${specifier}" must resolve to its packaged target`,
      );
      visitCss(targetSourcePath);
    }

    for (const match of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      const specifier = match[1].trim();
      if (
        specifier.startsWith("data:") ||
        specifier.startsWith("http:") ||
        specifier.startsWith("https:") ||
        specifier.startsWith("#") ||
        !specifier.startsWith(".")
      ) {
        continue;
      }

      const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
      const targetSourcePath = resolve(dirname(sourcePath), cleanSpecifier);
      assert.equal(
        ts.sys.fileExists(targetSourcePath),
        true,
        `${relative(REPOSITORY_ROOT, sourcePath)} url("${specifier}") must exist in source`,
      );
      const targetDistPath = projectCoreStylesheetPackTarget(targetSourcePath);
      assert.ok(
        targetDistPath,
        `${relative(REPOSITORY_ROOT, sourcePath)} url("${specifier}") must be covered by pack.copy`,
      );
      const resolvedDistAsset = resolve(dirname(sourceDistPath), cleanSpecifier);
      assert.equal(
        isPathInside(CORE_DIST_ROOT, resolvedDistAsset),
        true,
        `${relative(REPOSITORY_ROOT, sourceDistPath)} url("${specifier}") must stay inside packages/core/dist`,
      );
      assert.equal(
        resolvedDistAsset,
        targetDistPath,
        `${relative(REPOSITORY_ROOT, sourceDistPath)} url("${specifier}") must resolve to its packaged target`,
      );
      relativeAssetSources.add(targetSourcePath);
    }
  }

  visitCss(entrySourcePath);

  return {
    visitedCssSources: [...visitedCssSources].sort(compareCodeUnits),
    relativeAssetSources: [...relativeAssetSources].sort(compareCodeUnits),
    packageImports: [...packageImports].sort(compareCodeUnits),
  };
}

test("Core preserves and resolves the public stylesheet dependency tree", async (t) => {
  const coreManifestPath = resolve(CORE_PACKAGE_ROOT, "package.json");
  const coreManifestRaw = await readFile(coreManifestPath, "utf8");
  const coreManifest = JSON.parse(coreManifestRaw);
  const coreConfig = await loadViteConfig("packages/core/vite.config.ts");

  assert.equal(
    Array.isArray(coreManifest.files) && coreManifest.files.includes("dist"),
    true,
    "packages/core/package.json files must publish dist",
  );
  assert.deepEqual(coreConfig.pack?.copy, [
    {
      from: "src/styles",
      flatten: false,
    },
    {
      from: "src/theme/course/**/*.css",
      to: "dist",
      flatten: false,
    },
  ]);

  const entrySourcePath = resolve(CORE_STYLES_SOURCE_ROOT, "globals.css");
  const entrySource = await readFile(entrySourcePath, "utf8");
  assert.match(entrySource, /@import "\.\.\/theme\/course\/styles\.css";/);

  const expectedDistEntry = resolve(
    CORE_PACKAGE_ROOT,
    coreManifest.exports["./styles.css"].default,
  );
  assert.equal(
    expectedDistEntry,
    projectCoreStylesheetPackTarget(entrySourcePath),
    "packages/core/package.json ./styles.css export must match the packaged globals.css output",
  );

  const dependencyTree = collectCoreStylesheetDependencyTree(entrySourcePath);
  assert.ok(
    dependencyTree.visitedCssSources.length > 1,
    "Core stylesheet graph must include imported course theme stylesheets",
  );
  assert.ok(
    dependencyTree.relativeAssetSources.length > 0,
    "Core stylesheet graph must include packaged relative font assets",
  );

  const coreRequire = createRequire(coreManifestPath);
  for (const packageImport of dependencyTree.packageImports) {
    assert.doesNotThrow(
      () => coreRequire.resolve(packageImport),
      `Core stylesheet package @import "${packageImport}" must resolve from @scaffold/core`,
    );
  }

  // Prove Node package-exports resolution against the real Core manifest even before verify:build.
  const fixtureRoot = await realpath(
    await mkdtemp(join(tmpdir(), "scaffold-core-stylesheet-resolution-")),
  );
  t.after(() => rm(fixtureRoot, { force: true, recursive: true }));

  const fixtureCoreRoot = resolve(fixtureRoot, "node_modules/@scaffold/core");
  const fixtureExportTarget = resolve(
    fixtureCoreRoot,
    coreManifest.exports["./styles.css"].default,
  );
  const fixtureConsumerManifest = resolve(fixtureRoot, "consumer/package.json");
  await Promise.all([
    mkdir(dirname(fixtureExportTarget), { recursive: true }).then(() =>
      writeFile(fixtureExportTarget, "/* packaged core styles */\n", "utf8"),
    ),
    mkdir(fixtureCoreRoot, { recursive: true }).then(() =>
      writeFile(resolve(fixtureCoreRoot, "package.json"), coreManifestRaw, "utf8"),
    ),
    mkdir(dirname(fixtureConsumerManifest), { recursive: true }).then(() =>
      writeFile(fixtureConsumerManifest, '{"name":"consumer","private":true}\n', "utf8"),
    ),
  ]);

  const fixtureRequire = createRequire(fixtureConsumerManifest);
  assert.equal(
    fixtureRequire.resolve("@scaffold/core/styles.css"),
    fixtureExportTarget,
    "@scaffold/core/styles.css must resolve to the packaged dist/styles/globals.css export target",
  );
  assert.throws(
    () => fixtureRequire.resolve("@scaffold/core/dist/styles/globals.css"),
    { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" },
    "internal dist stylesheet paths must not be directly importable",
  );
  assert.throws(
    () => fixtureRequire.resolve("@scaffold/core/dist/styles.css"),
    { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" },
    "retired flat dist/styles.css path must not be importable",
  );

  // When built outputs are present, verify real workspace consumers and packaged dist files directly.
  if (ts.sys.directoryExists(CORE_DIST_ROOT)) {
    assert.equal(
      ts.sys.fileExists(resolve(CORE_DIST_ROOT, "styles.css")),
      false,
      "retired flat packages/core/dist/styles.css artifact must not exist",
    );

    for (const sourcePath of [
      ...dependencyTree.visitedCssSources,
      ...dependencyTree.relativeAssetSources,
    ]) {
      const distPath = projectCoreStylesheetPackTarget(sourcePath);
      assert.equal(
        ts.sys.fileExists(distPath),
        true,
        `built Core dist output must include ${relative(REPOSITORY_ROOT, distPath)}`,
      );
    }

    const consumers = (await readWorkspaceManifests()).filter(
      ({ relativePath }) =>
        relativePath.startsWith("apps/") || relativePath.startsWith("adapters/"),
    );
    assert.ok(consumers.length > 0, "workspace must contain public Core consumers");
    for (const { relativePath } of consumers) {
      const consumerRequire = createRequire(resolve(REPOSITORY_ROOT, relativePath));
      assert.equal(
        await realpath(consumerRequire.resolve("@scaffold/core/styles.css")),
        await realpath(expectedDistEntry),
        `${relativePath} must resolve @scaffold/core/styles.css to packages/core/dist/styles/globals.css`,
      );
    }
  }
});

test("architecture TypeScript mappings match the supported package source entrypoints", async () => {
  const parsed = parseTypeScriptConfig("tsconfig.architecture.json");
  const expectedPaths = {
    "@/*": ["packages/core/src/*"],
    "@scaffold/contracts": ["packages/contracts/src/index.ts"],
    "@scaffold/grading": ["packages/grading/src/index.ts"],
    "@scaffold/core/runtime": ["packages/core/src/entrypoints/runtime.ts"],
    "@scaffold/core/authoring": ["packages/core/src/entrypoints/authoring.ts"],
    "@scaffold/core/agent-host": ["packages/core/src/entrypoints/agent-host.ts"],
    "@scaffold/core/extensions": ["packages/core/src/entrypoints/extensions.ts"],
    "@scaffold/core/format": ["packages/core/src/entrypoints/format.ts"],
    "@scaffold/core/ports": ["packages/core/src/entrypoints/ports.ts"],
    "@scaffold/core/media-policy": ["packages/core/src/entrypoints/media-policy.ts"],
    "@scaffold/core/styles.css": ["packages/core/src/styles/globals.css"],
  };
  assert.deepEqual(parsed.options.paths, expectedPaths, "tsconfig.architecture.json paths");

  const coreManifest = await readJson("packages/core/package.json");
  const mappedCoreSpecifiers = Object.keys(parsed.options.paths)
    .filter((specifier) => specifier.startsWith("@scaffold/core/"))
    .sort();
  const exportedCoreSpecifiers = Object.keys(coreManifest.exports)
    .map((subpath) => `@scaffold/core/${subpath.slice(2)}`)
    .sort();
  assert.deepEqual(
    mappedCoreSpecifiers,
    exportedCoreSpecifiers,
    "architecture Core mappings must match package export keys",
  );
});

test("package and consumer TypeScript aliases stay on approved roots", async () => {
  const coreConfig = parseTypeScriptConfig("packages/core/tsconfig.json");
  assert.deepEqual(coreConfig.options.paths, { "@/*": ["./src/*"] }, "Core TypeScript paths");
  const coreAliasTarget = resolve(coreConfig.options.pathsBasePath, "./src");
  assert.equal(coreAliasTarget, CORE_SOURCE_ROOT, "Core @/* must resolve to packages/core/src/*");

  const consumers = (await readWorkspaceManifests()).filter(
    ({ relativePath }) => relativePath.startsWith("apps/") || relativePath.startsWith("adapters/"),
  );
  for (const { relativePath } of consumers) {
    const configRelativePath = `${dirname(relativePath)}/tsconfig.json`;
    const parsed = parseTypeScriptConfig(configRelativePath);
    const pathsBase =
      parsed.options.pathsBasePath ?? resolve(REPOSITORY_ROOT, dirname(relativePath));
    for (const [specifier, targets] of Object.entries(parsed.options.paths ?? {})) {
      for (const target of targets) {
        const resolvedTarget = resolve(pathsBase, target.replaceAll("*", ""));
        assert.equal(
          isPathInside(CORE_SOURCE_ROOT, resolvedTarget),
          false,
          `${configRelativePath} ${specifier} must not map into packages/core/src`,
        );
      }
    }
  }
});

test("Vite aliases resolve only to approved package-local roots", async () => {
  const coreConfig = await loadViteConfig("packages/core/vite.config.ts");
  assert.deepEqual(aliasEntries(coreConfig.resolve?.alias), [
    { find: "@", replacement: CORE_SOURCE_ROOT },
  ]);
  assert.deepEqual(aliasEntries(coreConfig.pack?.alias), [
    { find: "@", replacement: CORE_SOURCE_ROOT },
  ]);

  const consumers = (await readWorkspaceManifests()).filter(
    ({ relativePath }) => relativePath.startsWith("apps/") || relativePath.startsWith("adapters/"),
  );
  for (const { relativePath } of consumers) {
    const packageDirectory = dirname(relativePath);
    const configRelativePath = `${packageDirectory}/vite.config.ts`;
    const config = await loadViteConfig(configRelativePath);
    const configuredAliases = [
      ...aliasEntries(config.resolve?.alias).map((entry) => ({ section: "resolve", ...entry })),
      ...aliasEntries(config.test?.alias).map((entry) => ({ section: "test", ...entry })),
      ...aliasEntries(config.pack?.alias).map((entry) => ({ section: "pack", ...entry })),
    ];

    for (const { section, find, replacement } of configuredAliases) {
      assert.equal(
        typeof replacement,
        "string",
        `${configRelativePath} ${section}.alias ${find} replacement must be a string`,
      );
      const resolvedTarget = isAbsolute(replacement)
        ? replacement
        : resolve(REPOSITORY_ROOT, packageDirectory, replacement);
      assert.equal(
        isPathInside(CORE_SOURCE_ROOT, resolvedTarget),
        false,
        `${configRelativePath} ${section}.alias ${find} must not target packages/core/src`,
      );
    }
  }
});

test("root static analysis builds workspace outputs once before checking consumers", async () => {
  const config = await loadViteConfig("vite.config.ts");

  for (const taskName of ["verify:lint", "verify:types"]) {
    const task = config.run?.tasks?.[taskName];
    assert.equal(typeof task, "object", `${taskName} must declare task prerequisites`);
    assert.deepEqual(
      task.dependsOn,
      ["verify:build"],
      `${taskName} must build workspace package outputs first`,
    );
  }

  const staticTask = config.run?.tasks?.["verify:static"];
  assert.equal(typeof staticTask, "object", "verify:static must declare its shared prerequisite");
  assert.deepEqual(
    staticTask.dependsOn,
    ["verify:build"],
    "verify:static must build workspace package outputs once",
  );
  assert.equal(
    staticTask.command,
    "vp run verify:fmt && vp run --ignore-depends-on verify:lint && vp run --ignore-depends-on verify:types",
    "verify:static must not repeat the shared build through its child checks",
  );
});
