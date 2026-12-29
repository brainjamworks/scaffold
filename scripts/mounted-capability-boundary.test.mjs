import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import test from "node:test";

import ts from "typescript";

const repositoryRoot = resolve(import.meta.dirname, "..");
const sourceRoot = resolve(repositoryRoot, "packages/core/src");

// Core construction owners may assemble built-in definitions. The Grid
// node module also retains aliases reserved for isolated tests.
const allowedBuiltInImports = new Map([
  [
    "packages/core/src/editor/arrangements/grid/authoring/grid-nodes.tsx",
    new Set(["builtInBlockRegistry"]),
  ],
  [
    "packages/core/src/editor/surfaces/authoring/surface-authoring-views.ts",
    new Set(["builtInSurfaceVariantRegistry"]),
  ],
  [
    "packages/core/src/editor/surfaces/runtime/surface-runtime-views.ts",
    new Set(["builtInSurfaceVariantRegistry"]),
  ],
  ["packages/core/src/format/artifact.ts", new Set(["builtInSurfaceVariantRegistry"])],
]);

const testFixtureAliases = new Set(["CellAuthoringNode", "GridAuthoringNode"]);

const retiredLayoutDefaults = new Set([
  "LayoutAuthoringNode",
  "LayoutRuntimeNode",
  "SectionAuthoringNode",
  "SectionRuntimeNode",
  "builtInLayoutAuthoringViewRegistry",
  "builtInLayoutRuntimeViewRegistry",
]);

function forbiddenImport(repositoryPath, name) {
  const isBuiltInLookup =
    /^builtIn(?:Block|Layout|Surface).*(?:Registry|ViewMap|ChromeResolver)$/.test(name);
  return (
    retiredLayoutDefaults.has(name) ||
    ((isBuiltInLookup || testFixtureAliases.has(name)) &&
      !allowedBuiltInImports.get(repositoryPath)?.has(name))
  );
}

test("former Layout construction owners cannot import default capabilities", () => {
  const root = "packages/core/src/editor/arrangements/layout";
  const retiredImports = [
    ["authoring/layout-nodes.tsx", "builtInBlockRegistry"],
    ["authoring/layout-nodes.tsx", "builtInLayoutAuthoringViewRegistry"],
    ["authoring/layout-nodes.tsx", "builtInLayoutRegistry"],
    ["authoring/built-in-layout-views.ts", "builtInLayoutRegistry"],
    ["runtime/layout-nodes.ts", "builtInLayoutRegistry"],
    ["runtime/layout-nodes.ts", "builtInLayoutRuntimeViewRegistry"],
    ["runtime/built-in-layout-views.ts", "builtInLayoutRegistry"],
  ];
  for (const [file, name] of retiredImports) {
    assert.equal(forbiddenImport(`${root}/${file}`, name), true, name);
  }
  for (const name of retiredLayoutDefaults) {
    assert.equal(forbiddenImport(`${root}/authoring/layout-nodes.tsx`, name), true, name);
  }
  assert.equal(
    forbiddenImport("packages/core/src/format/artifact.ts", "builtInSurfaceVariantRegistry"),
    false,
  );
});

test("mounted Core consumers do not import built-in capability fallbacks", async () => {
  const violations = [];

  for (const file of await listProductionTypeScriptFiles(sourceRoot)) {
    const repositoryPath = relative(repositoryRoot, file).split(sep).join("/");
    const source = await readFile(file, "utf8");
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    for (const statement of sourceFile.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const { name } of statement.declarationList.declarations) {
          if (ts.isIdentifier(name) && retiredLayoutDefaults.has(name.text)) {
            const { line } = sourceFile.getLineAndCharacterOfPosition(name.getStart(sourceFile));
            violations.push(`${repositoryPath}:${line + 1} declares retired default ${name.text}`);
          }
        }
      }
      if (!ts.isImportDeclaration(statement)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;

      for (const element of bindings.elements) {
        const importedName = element.propertyName?.text ?? element.name.text;
        if (!forbiddenImport(repositoryPath, importedName)) continue;

        const { line } = sourceFile.getLineAndCharacterOfPosition(element.getStart(sourceFile));
        violations.push(`${repositoryPath}:${line + 1} imports ${importedName}`);
      }
    }
  }

  assert.deepEqual(violations, []);
});

async function listProductionTypeScriptFiles(directory) {
  const files = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "testing" || entry.name === "tests") continue;
      files.push(...(await listProductionTypeScriptFiles(path)));
      continue;
    }
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
    if (/\.(?:browser\.)?test\.tsx?$/.test(entry.name)) continue;
    files.push(path);
  }

  return files;
}
