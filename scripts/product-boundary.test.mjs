import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import ts from "typescript";
import { parse as parseYaml } from "yaml";

const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));

const DELETED_PRODUCT_ACCESS_PATHS = [
  "packages/core/src/host/contracts/product-access.ts",
  "packages/core/src/host/contracts/product-access.test.ts",
];

const PUBLIC_SOURCE_SCAN_ROOTS = [
  "packages/contracts/src",
  "packages/grading/src",
  "packages/core/src",
  "apps/playground/src",
  "adapters/moodle/frontend/src",
  "adapters/moodle/scaffold",
  "adapters/xblock/frontend/src",
  "adapters/xblock/scaffold_xblock",
];

const PUBLIC_DOC_ROOTS = ["documentation"];
const PUBLIC_DOC_FILES = [
  "README.md",
  "ARCHITECTURE.md",
  "packages/contracts/README.md",
  "packages/core/README.md",
  "packages/grading/README.md",
  "adapters/moodle/README.md",
  "adapters/xblock/README.md",
];

const BUILT_DECLARATION_ROOTS = [
  "packages/contracts/dist",
  "packages/grading/dist",
  "packages/core/dist",
];

const SOURCE_EXTENSIONS = [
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

const DECLARATION_EXTENSIONS = [".d.ts", ".d.mts", ".d.cts"];

const EXCLUDED_SOURCE_PATH_SEGMENTS = [
  /(?:^|\/)(?:tests|testing|test-support|fixtures|__tests__|amd|static)\//,
  /\.(?:browser\.)?(?:test|spec)\.[cm]?[jt]sx?$/,
  /_test\.php$/,
  /(?:^|\/)test_[^/]+\.py$/,
];

const FORBIDDEN_PRODUCT_SYMBOL_PATTERNS = [
  /\bScaffoldProductAccess\b/,
  /\bRequiresScaffoldPlusResult\b/,
  /\bscaffoldPlusAuthorized\b/,
  /\brequiresScaffoldPlus\b/,
  /\brequires-scaffold-plus\b/,
  /\bpreview-requires-scaffold-plus\b/,
  /\bexpectedRequiresScaffoldPlus\b/,
  /\bproductAccess\b/,
  /\bScaffold Plus\b/i,
  /\bscaffold[-_]plus\b/i,
];

const FORBIDDEN_PRIVATE_IMPORT_PATTERNS = [
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](?:@openfga\/[^"']+|(?:@scaffold\/(?:plus|cloud|billing|entitlements|server|backend|auth|hosted)|openfga|effect|stripe)(?:\/[^"']*)?)["']/,
  /^\s*(?:from\s+(?:scaffold_(?:plus|cloud|backend|billing|entitlements)|openfga|stripe)\b|import\s+(?:scaffold_(?:plus|cloud|backend|billing|entitlements)|openfga|stripe)\b)/m,
  /^\s*use\s+\\?(?:Scaffold(?:Plus|Cloud|Backend|Billing|Entitlements)|OpenFGA|Stripe)\\/m,
];

const FORBIDDEN_DEPENDENCY_NAME_PATTERN =
  /^(?:@scaffold\/(?:plus|cloud|billing|entitlements|server|backend|auth|hosted)|@openfga\/.*|openfga|effect|stripe)$/;

const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

function normalizeRelative(root, absolutePath) {
  return relative(root, absolutePath).replaceAll("\\", "/");
}

function isExcludedSourcePath(relativePath) {
  return EXCLUDED_SOURCE_PATH_SEGMENTS.some((pattern) => pattern.test(relativePath));
}

function scanTextForPatterns(relativePath, source, patterns, category) {
  const violations = [];
  for (const pattern of patterns) {
    const match = pattern.exec(source);
    if (!match) continue;
    const line = source.slice(0, match.index).split("\n").length;
    violations.push(`${relativePath}:${line}: ${category}: ${match[0].trim()}`);
  }
  return violations;
}

function findProductBoundaryViolations(root, options = {}) {
  const { requireBuiltDeclarations = false } = options;
  const violations = [];

  for (const relativePath of DELETED_PRODUCT_ACCESS_PATHS) {
    const absolutePath = resolve(root, relativePath);
    if (ts.sys.fileExists(absolutePath) || ts.sys.directoryExists(absolutePath)) {
      violations.push(`${relativePath}: deleted product-access seam exists`);
    }
  }

  const publicSourceFiles = new Set();
  for (const relativeRoot of PUBLIC_SOURCE_SCAN_ROOTS) {
    const absoluteRoot = resolve(root, relativeRoot);
    if (!ts.sys.directoryExists(absoluteRoot)) continue;
    for (const absolutePath of ts.sys.readDirectory(absoluteRoot, SOURCE_EXTENSIONS, undefined, [
      "**/*",
    ])) {
      const relativePath = normalizeRelative(root, absolutePath);
      if (isExcludedSourcePath(relativePath)) continue;
      publicSourceFiles.add(absolutePath);
    }
  }

  for (const absolutePath of publicSourceFiles) {
    const source = ts.sys.readFile(absolutePath);
    if (source === undefined) continue;
    const relativePath = normalizeRelative(root, absolutePath);
    violations.push(
      ...scanTextForPatterns(
        relativePath,
        source,
        FORBIDDEN_PRODUCT_SYMBOL_PATTERNS,
        "forbidden product symbol",
      ),
      ...scanTextForPatterns(
        relativePath,
        source,
        FORBIDDEN_PRIVATE_IMPORT_PATTERNS,
        "forbidden private backend/product import",
      ),
    );
  }

  const publicDocFiles = new Set();
  for (const relativeRoot of PUBLIC_DOC_ROOTS) {
    const absoluteRoot = resolve(root, relativeRoot);
    if (!ts.sys.directoryExists(absoluteRoot)) continue;
    for (const absolutePath of ts.sys.readDirectory(absoluteRoot, [".md"], undefined, ["**/*"])) {
      publicDocFiles.add(absolutePath);
    }
  }
  for (const relativeFile of PUBLIC_DOC_FILES) {
    const absolutePath = resolve(root, relativeFile);
    if (ts.sys.fileExists(absolutePath)) publicDocFiles.add(absolutePath);
  }

  for (const absolutePath of publicDocFiles) {
    const source = ts.sys.readFile(absolutePath);
    if (source === undefined) continue;
    const relativePath = normalizeRelative(root, absolutePath);
    violations.push(
      ...scanTextForPatterns(
        relativePath,
        source,
        FORBIDDEN_PRODUCT_SYMBOL_PATTERNS,
        "forbidden product symbol in public documentation",
      ),
    );
  }

  let builtDeclarationCount = 0;
  for (const relativeRoot of BUILT_DECLARATION_ROOTS) {
    const absoluteRoot = resolve(root, relativeRoot);
    if (!ts.sys.directoryExists(absoluteRoot)) {
      if (requireBuiltDeclarations) {
        violations.push(`${relativeRoot}: expected built declaration directory does not exist`);
      }
      continue;
    }
    const declarationFiles = ts.sys.readDirectory(absoluteRoot, DECLARATION_EXTENSIONS, undefined, [
      "**/*",
    ]);
    if (declarationFiles.length === 0 && requireBuiltDeclarations) {
      violations.push(`${relativeRoot}: expected built declaration files (.d.ts/.d.mts)`);
      continue;
    }
    for (const absolutePath of declarationFiles) {
      builtDeclarationCount += 1;
      const source = ts.sys.readFile(absolutePath);
      if (source === undefined) continue;
      const relativePath = normalizeRelative(root, absolutePath);
      violations.push(
        ...scanTextForPatterns(
          relativePath,
          source,
          FORBIDDEN_PRODUCT_SYMBOL_PATTERNS,
          "forbidden product symbol in built declaration",
        ),
        ...scanTextForPatterns(
          relativePath,
          source,
          FORBIDDEN_PRIVATE_IMPORT_PATTERNS,
          "forbidden private backend/product import in built declaration",
        ),
      );
    }
  }

  if (requireBuiltDeclarations && builtDeclarationCount === 0) {
    violations.push("packages/*/dist: no built declaration files were scanned");
  }

  return violations.sort((left, right) => left.localeCompare(right));
}

test("public source, docs, and built declarations contain no removed product symbols or private backend imports", () => {
  assert.deepEqual(findProductBoundaryViolations(REPOSITORY_ROOT), []);
});

test("workspace manifests and lockfile importers declare no private product, entitlement, or billing dependencies", async () => {
  const workspace = parseYaml(
    await readFile(resolve(REPOSITORY_ROOT, "pnpm-workspace.yaml"), "utf8"),
  );
  const manifestPaths = [
    resolve(REPOSITORY_ROOT, "package.json"),
    ...ts.sys.readDirectory(
      REPOSITORY_ROOT,
      [".json"],
      undefined,
      workspace.packages.map((pattern) => `${pattern}/package.json`),
    ),
  ];

  const violations = [];
  for (const manifestPath of manifestPaths) {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const relativePath = normalizeRelative(REPOSITORY_ROOT, manifestPath);
    if (
      typeof manifest.name === "string" &&
      FORBIDDEN_DEPENDENCY_NAME_PATTERN.test(manifest.name)
    ) {
      violations.push(`${relativePath}: forbidden package name ${manifest.name}`);
    }
    for (const section of DEPENDENCY_SECTIONS) {
      for (const dependencyName of Object.keys(manifest[section] ?? {})) {
        if (FORBIDDEN_DEPENDENCY_NAME_PATTERN.test(dependencyName)) {
          violations.push(`${relativePath}: forbidden ${section}.${dependencyName}`);
        }
      }
    }
  }

  const lock = parseYaml(await readFile(resolve(REPOSITORY_ROOT, "pnpm-lock.yaml"), "utf8"));
  for (const [importerName, importer] of Object.entries(lock.importers ?? {})) {
    for (const section of DEPENDENCY_SECTIONS) {
      for (const dependencyName of Object.keys(importer[section] ?? {})) {
        if (FORBIDDEN_DEPENDENCY_NAME_PATTERN.test(dependencyName)) {
          violations.push(
            `pnpm-lock.yaml importer ${importerName}: forbidden ${section}.${dependencyName}`,
          );
        }
      }
    }
  }

  assert.deepEqual(violations, []);
});

test("product boundary guard detects product symbols, deleted seam files, private backend imports, and leaked declarations", async (t) => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "scaffold-product-boundary-"));
  t.after(() => rm(fixtureRoot, { force: true, recursive: true }));

  const files = {
    "packages/core/src/host/contracts/product-access.ts":
      "export interface ScaffoldProductAccess { scaffoldPlusAuthorized: boolean }\n",
    "packages/core/src/entrypoints/authoring.ts":
      'import { plus } from "@scaffold/plus";\nexport const requiresScaffoldPlus = plus;\n',
    "packages/core/dist/authoring.d.ts":
      'import type { Client } from "@openfga/sdk";\nexport type Leaked = { productAccess: Client };\n',
    "packages/contracts/dist/index.d.mts":
      'import { Effect } from "effect";\nexport type Contract = typeof Effect;\n',
    "packages/grading/dist/index.d.mts": "export const ok = true;\n",
    "adapters/xblock/scaffold_xblock/leak.py": "import stripe\n",
    "adapters/moodle/scaffold/classes/leak.php": "<?php\nuse OpenFGA\\Client;\n",
    "README.md": "Requires Scaffold Plus.\n",
    // Excluded test files verifying legacy format rejection must remain allowed.
    "packages/contracts/src/course-document.test.ts":
      "const legacy = { requiresScaffoldPlus: true };\n",
    "adapters/xblock/tests/test_legacy.py": 'payload = {"requiresScaffoldPlus": True}\n',
    "adapters/moodle/scaffold/tests/legacy_test.php":
      "<?php\n$legacy = ['requiresScaffoldPlus' => true];\n",
  };

  await Promise.all(
    Object.entries(files).map(async ([relativePath, contents]) => {
      const absolutePath = resolve(fixtureRoot, relativePath);
      await mkdir(dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, contents, "utf8");
    }),
  );

  const violations = findProductBoundaryViolations(fixtureRoot, {
    requireBuiltDeclarations: true,
  });

  assert.ok(violations.some((v) => v.includes("host/contracts/product-access.ts")));
  assert.ok(
    violations.some((v) => v.includes("entrypoints/authoring.ts") && v.includes("@scaffold/plus")),
  );
  assert.ok(
    violations.some(
      (v) => v.includes("entrypoints/authoring.ts") && v.includes("requiresScaffoldPlus"),
    ),
  );
  assert.ok(
    violations.some(
      (v) => v.includes("packages/core/dist/authoring.d.ts") && v.includes("productAccess"),
    ),
  );
  assert.ok(
    violations.some(
      (v) => v.includes("packages/core/dist/authoring.d.ts") && v.includes("@openfga/sdk"),
    ),
  );
  assert.ok(
    violations.some(
      (v) => v.includes("packages/contracts/dist/index.d.mts") && v.includes("effect"),
    ),
  );
  assert.ok(violations.some((v) => v.includes("leak.py") && v.includes("stripe")));
  assert.ok(violations.some((v) => v.includes("leak.php") && v.includes("OpenFGA")));
  assert.ok(violations.some((v) => v.includes("README.md") && v.includes("Scaffold Plus")));
  assert.equal(
    violations.some(
      (v) =>
        v.includes("course-document.test.ts") ||
        v.includes("test_legacy.py") ||
        v.includes("legacy_test.php"),
    ),
    false,
  );
});
