import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import ts from "typescript";

import { adapterLearnerEntries } from "./architecture-adapter-entries.cjs";
import { checkRequiredPaths } from "./architecture-required-paths.mjs";

const repository = path.resolve(import.meta.dirname, "..");
const guardReport = process.argv.length === 3 && process.argv[2] === "--guard-report";
const inputs = [
  "packages/contracts/src",
  "packages/grading/src",
  "packages/core/src",
  "apps/playground/src",
  "adapters",
];

function property(object, name) {
  if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
  return object.properties.find((candidate) => candidate.name?.text === name)?.initializer;
}

async function checkAdapterEntries() {
  const failures = [];
  for (const { adapter, outerKey, outer, innerKey, html, inner } of adapterLearnerEntries) {
    const directory = `adapters/${adapter}`;
    const file = `${directory}/vite.config.ts`;
    const config = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest);
    const exported = config.statements.find(ts.isExportAssignment)?.expression;
    let options = exported && ts.isCallExpression(exported) && exported.arguments[0];
    if (options && ts.isArrowFunction(options)) options = options.body;
    if (options && ts.isParenthesizedExpression(options)) options = options.expression;

    // The adapter configs declare literal build inputs using resolve(__dirname, path).
    // Fail closed if the config shape changes or an input could be overridden.
    const build = property(options, "build");
    const rollup = property(build, "rollupOptions");
    const input = property(rollup, "input");
    // Moodle has a conditional top-level define spread before its final build.
    const lastOption =
      options && ts.isObjectLiteralExpression(options) && options.properties.at(-1);
    const hasLiteralInputs =
      lastOption &&
      ts.isPropertyAssignment(lastOption) &&
      lastOption.name.text === "build" &&
      lastOption.initializer === build &&
      !property(build, "rolldownOptions") &&
      [build, rollup, input].every(
        (object) =>
          object &&
          ts.isObjectLiteralExpression(object) &&
          object.properties.every(
            (entry) =>
              ts.isPropertyAssignment(entry) &&
              (ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name)),
          ) &&
          new Set(object.properties.map((entry) => entry.name.text)).size ===
            object.properties.length,
      );
    const expectedKeys =
      adapter === "moodle"
        ? [outerKey, innerKey, "moodle-inner"]
        : [outerKey, innerKey, "studio-ui", "studio-inner"];
    const matchesInputs =
      hasLiteralInputs &&
      input.properties.length === expectedKeys.length &&
      expectedKeys.every((key) => property(input, key)) &&
      [
        [outerKey, outer],
        [innerKey, html],
      ].every(([key, expected]) => {
        const value = property(input, key);
        return (
          ts.isCallExpression(value) &&
          value.expression.getText(config) === "resolve" &&
          value.arguments.length === 2 &&
          value.arguments[0].getText(config) === "__dirname" &&
          ts.isStringLiteral(value.arguments[1]) &&
          path.posix.join(directory, value.arguments[1].text) === expected
        );
      });
    if (!matchesInputs)
      failures.push(`error ${adapter}-learner-build-entries: review inputs in ${file}`);

    const markup = await readFile(html, "utf8");
    const scripts = [...markup.matchAll(/<!--[\s\S]*?(?:-->|$)|<script\b([^>]*)>/gi)].filter(
      ([, attrs]) => attrs !== undefined && /(?:^|\s)type\s*=\s*["']module["']/i.test(attrs),
    );
    const src = scripts[0]?.[1].match(/(?:^|\s)src\s*=\s*["']([^"']+)["']/i)?.[1];
    if (scripts.length !== 1 || !src || path.posix.join(directory, src) !== inner) {
      failures.push(`error ${adapter}-learner-html-entry: expected ${html} to load ${inner}`);
    }
  }
  return failures;
}

const cli = fileURLToPath(
  new URL("../node_modules/dependency-cruiser/bin/dependency-cruise.mjs", import.meta.url),
);
const { stdout } = await promisify(execFile)(
  process.execPath,
  [
    cli,
    "--config",
    path.join(repository, ".dependency-cruiser.cjs"),
    "--output-type",
    "json",
    ...(!guardReport && process.argv.length > 2 ? process.argv.slice(2) : inputs),
  ],
  { maxBuffer: 64 * 1024 * 1024 },
);
const graph = JSON.parse(stdout);
const { summary } = graph;
const failures = [...checkRequiredPaths(graph.modules), ...(await checkAdapterEntries())];
if (guardReport) {
  console.log(
    JSON.stringify({
      violations: summary.violations,
      failures,
      modules: graph.modules.map(({ source }) => source),
    }),
  );
} else {
  // Preserve the paths from the original cruise. Reformatting JSON through
  // dependency-cruiser's format() can collapse distinct reachability violations.
  for (const { rule, from, to, via, cycle } of summary.violations) {
    if (rule.severity === "ignore") continue;
    const hops = via ?? cycle;
    const route = hops?.length
      ? [from, ...hops.map(({ name }) => name)]
      : [from, to].filter(Boolean);
    console.log(`${rule.severity} ${rule.name}: ${route.join(" → ")}`);
  }
  console.log(
    `${summary.error} dependency errors, ${summary.warn} warnings. ` +
      `${summary.totalCruised} modules, ${summary.totalDependenciesCruised} dependencies cruised.`,
  );

  if (failures.length) console.error(failures.join("\n"));
  else console.log("All required executable paths and learner build entries verified.");
  process.exitCode = summary.error || failures.length ? 1 : 0;
}
