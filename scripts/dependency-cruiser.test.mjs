import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const depcruiseCli = path.join(
  repositoryRoot,
  "node_modules/dependency-cruiser/bin/dependency-cruise.mjs",
);
const productionConfig = path.join(repositoryRoot, ".dependency-cruiser.cjs");

const architectureCompilerOptions = {
  baseUrl: ".",
  module: "ESNext",
  moduleResolution: "bundler",
  noEmit: true,
  paths: {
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
  },
  target: "ES2022",
};

async function createFixture(t, files) {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), "scaffold-depcruise-"));
  t.after(() => rm(fixtureRoot, { force: true, recursive: true }));

  const fixtureFiles = {
    "package.json": JSON.stringify({ private: true, type: "module" }),
    "tsconfig.architecture.json": JSON.stringify({
      compilerOptions: architectureCompilerOptions,
    }),
    ...files,
  };

  await Promise.all(
    Object.entries(fixtureFiles).map(async ([relativePath, contents]) => {
      const absolutePath = path.join(fixtureRoot, relativePath);
      await mkdir(path.dirname(absolutePath), { recursive: true });
      await writeFile(absolutePath, contents, "utf8");
    }),
  );

  return fixtureRoot;
}

function cruise(fixtureRoot, outputType, inputs, extraArguments = []) {
  return spawnSync(
    process.execPath,
    [
      depcruiseCli,
      "--config",
      productionConfig,
      "--output-type",
      outputType,
      ...extraArguments,
      ...inputs,
    ],
    { cwd: fixtureRoot, encoding: "utf8" },
  );
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("resolves every supported source seam and import form without build output", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/contracts/src/index.ts": "export interface ContractType { id: string }\n",
    "packages/grading/src/index.ts": "export const gradingValue = true;\n",
    "packages/core/src/alias-value.ts": "export const aliasValue = true;\n",
    "packages/core/src/relative-value.ts": "export const relativeValue = true;\n",
    "packages/core/src/entrypoints/runtime.ts": "export const runtimeValue = true;\n",
    "packages/core/src/entrypoints/authoring.ts": "export const authoringValue = true;\n",
    "packages/core/src/entrypoints/agent-host.ts": "export const agentHostValue = true;\n",
    "packages/core/src/entrypoints/extensions.ts": "export const extensionsValue = true;\n",
    "packages/core/src/entrypoints/format.ts": "export const formatValue = true;\n",
    "packages/core/src/entrypoints/ports.ts": "export const portsValue = true;\n",
    "packages/core/src/entrypoints/media-policy.ts": "export const mediaPolicyValue = true;\n",
    "packages/core/src/styles/globals.css": ":root { --fixture: 1; }\n",
    "apps/playground/src/consumer.ts": [
      'import type { ContractType } from "@scaffold/contracts";',
      'export { gradingValue } from "@scaffold/grading";',
      'import { aliasValue } from "@/alias-value";',
      'import { relativeValue } from "../../../packages/core/src/relative-value";',
      'import { runtimeValue } from "@scaffold/core/runtime";',
      'import { authoringValue } from "@scaffold/core/authoring";',
      'import { extensionsValue } from "@scaffold/core/extensions";',
      'import { formatValue } from "@scaffold/core/format";',
      'import { portsValue } from "@scaffold/core/ports";',
      'import { mediaPolicyValue } from "@scaffold/core/media-policy";',
      'import "@scaffold/core/styles.css";',
      "export const values = { aliasValue, relativeValue, runtimeValue, authoringValue, extensionsValue, formatValue, portsValue, mediaPolicyValue };",
      "export type ConsumerContract = ContractType;",
    ].join("\n"),
    "private/agent-consumer/src/consumer.ts": [
      'void import("@scaffold/core/agent-host");',
      "export const privateAgentConsumer = true;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "json", [
    "packages/contracts/src",
    "packages/grading/src",
    "packages/core/src",
    "apps/playground/src",
    "private/agent-consumer/src",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const graph = JSON.parse(result.stdout);
  const consumer = graph.modules.find(({ source }) => source === "apps/playground/src/consumer.ts");
  assert.ok(consumer);

  const resolved = new Map(
    consumer.dependencies.map((dependency) => [dependency.resolved, dependency]),
  );
  const expectedSources = [
    "packages/contracts/src/index.ts",
    "packages/grading/src/index.ts",
    "packages/core/src/alias-value.ts",
    "packages/core/src/relative-value.ts",
    "packages/core/src/entrypoints/runtime.ts",
    "packages/core/src/entrypoints/authoring.ts",
    "packages/core/src/entrypoints/extensions.ts",
    "packages/core/src/entrypoints/format.ts",
    "packages/core/src/entrypoints/ports.ts",
    "packages/core/src/entrypoints/media-policy.ts",
    "packages/core/src/styles/globals.css",
  ];
  const compareSources = (left, right) => left.localeCompare(right);
  assert.deepEqual([...resolved.keys()].sort(compareSources), expectedSources.sort(compareSources));
  assert.ok(resolved.get("packages/contracts/src/index.ts").dependencyTypes.includes("type-only"));
  assert.ok(resolved.get("packages/grading/src/index.ts").dependencyTypes.includes("export"));
  assert.ok(
    resolved.get("packages/core/src/styles/globals.css").dependencyTypes.includes("import"),
  );

  const privateAgentConsumer = graph.modules.find(
    ({ source }) => source === "private/agent-consumer/src/consumer.ts",
  );
  assert.ok(privateAgentConsumer);
  const agentHostDependency = privateAgentConsumer.dependencies.find(
    ({ resolved: dependency }) => dependency === "packages/core/src/entrypoints/agent-host.ts",
  );
  assert.ok(agentHostDependency);
  assert.equal(agentHostDependency.dynamic, true);
});

test("allows the approved package DAG, public seams, and host contract direction", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/contracts/src/index.ts": "export interface ContractType { id: string }\n",
    "packages/grading/src/index.ts": [
      'import type { ContractType } from "@scaffold/contracts";',
      "export type GradedContract = ContractType;",
      "export const grade = true;",
    ].join("\n"),
    "packages/core/src/host/ports/index.ts": [
      'import type { ContractType } from "@scaffold/contracts";',
      "export type PortContract = ContractType;",
    ].join("\n"),
    "packages/core/src/host/contracts/authoring-host.ts": [
      'import type { PortContract } from "../ports/index";',
      "export interface HostContract { port: PortContract }",
    ].join("\n"),
    "packages/core/src/entrypoints/runtime.ts": "export const runtimeValue = true;\n",
    "packages/core/src/entrypoints/authoring.ts": "export const authoringValue = true;\n",
    "packages/core/src/entrypoints/format.ts": "export const formatValue = true;\n",
    "packages/core/src/entrypoints/ports.ts":
      'export type { PortContract } from "../host/ports/index";\n',
    "packages/core/src/entrypoints/media-policy.ts": "export const mediaPolicyValue = true;\n",
    "packages/core/src/styles/globals.css": ":root { --fixture: 1; }\n",
    "apps/playground/src/consumer.ts": [
      'import type { ContractType } from "@scaffold/contracts";',
      'export { grade } from "@scaffold/grading";',
      'import { runtimeValue } from "@scaffold/core/runtime";',
      'void import("@scaffold/core/authoring");',
      'export { formatValue } from "@scaffold/core/format";',
      'import type { PortContract } from "@scaffold/core/ports";',
      'import "@scaffold/core/styles.css";',
      'const documentation = "@scaffold/core/private";',
      '// import "@scaffold/core/agent-host";',
      "export { documentation, runtimeValue };",
      "export type ConsumerContract = ContractType | PortContract;",
    ].join("\n"),
    "adapters/xblock/frontend/src/consumer.ts": [
      'import type { ContractType } from "@scaffold/contracts";',
      'import { mediaPolicyValue } from "@scaffold/core/media-policy";',
      "export { mediaPolicyValue };",
      "export type AdapterContract = ContractType;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", [
    "packages/contracts/src",
    "packages/grading/src",
    "packages/core/src",
    "apps/playground/src",
    "adapters/xblock/frontend/src",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("reports prohibited package and framework directions with their native rules", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export const createElement = () => null;\n",
    "packages/contracts/src/index.ts": "export interface ContractType { id: string }\n",
    "packages/contracts/src/scaffold-leak.ts": [
      'import type { PortContract } from "@scaffold/core/ports";',
      "export type LeakedPort = PortContract;",
    ].join("\n"),
    "packages/contracts/src/framework-leak.ts": [
      'import { createElement } from "react";',
      "export const leakedElement = createElement();",
    ].join("\n"),
    "packages/grading/src/scaffold-leak.ts": [
      'export { runtimeValue } from "@scaffold/core/runtime";',
    ].join("\n"),
    "packages/grading/src/framework-leak.ts": 'import "react";\n',
    "packages/core/src/entrypoints/runtime.ts": "export const runtimeValue = true;\n",
    "packages/core/src/entrypoints/ports.ts": "export interface PortContract { id: string }\n",
    "packages/core/src/grading-leak.ts": [
      'void import("@scaffold/grading");',
      "export const coreLeak = true;",
    ].join("\n"),
    "packages/grading/src/index.ts": "export const grade = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", [
    "packages/contracts/src",
    "packages/grading/src",
    "packages/core/src",
  ]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /contracts-have-no-scaffold-dependencies/);
  assert.match(output, /contracts-have-no-framework-or-browser-dependencies/);
  assert.match(output, /grading-depends-only-on-contracts/);
  assert.match(output, /grading-has-no-framework-or-browser-dependencies/);
  assert.match(output, /core-does-not-depend-on-grading-apps-or-adapters/);
});

test("reports unsupported public-consumer directions with their native rules", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/contracts/src/index.ts": "export interface ContractType { id: string }\n",
    "packages/contracts/src/private.ts": "export const privateContract = true;\n",
    "packages/grading/src/index.ts": "export const grade = true;\n",
    "packages/grading/src/private.ts": "export const privateGrade = true;\n",
    "packages/core/src/entrypoints/runtime.ts": "export const runtimeValue = true;\n",
    "packages/core/src/entrypoints/agent-host.ts": "export const agentHostValue = true;\n",
    "packages/core/src/private.ts": "export const privateCore = true;\n",
    "apps/playground/src/contract-bypass.ts": [
      'export { privateContract } from "../../../packages/contracts/src/private";',
    ].join("\n"),
    "apps/playground/src/grading-bypass.ts": [
      'import { privateGrade } from "../../../packages/grading/src/private";',
      "export { privateGrade };",
    ].join("\n"),
    "apps/playground/src/core-bypass.ts": [
      'import "../../../packages/core/src/private";',
      'const documentation = "@scaffold/core/private";',
      "export { documentation };",
    ].join("\n"),
    "apps/playground/src/agent-host.ts": [
      'void import("@scaffold/core/agent-host");',
      "export const publicAgentLeak = true;",
    ].join("\n"),
    "apps/other/src/grading.ts": [
      'import { grade } from "@scaffold/grading";',
      "export { grade };",
    ].join("\n"),
    "adapters/xblock/frontend/src/grading.ts": [
      'import "@scaffold/grading";',
      "export const adapterGradeLeak = true;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", [
    "packages/contracts/src",
    "packages/grading/src",
    "packages/core/src",
    "apps/playground/src",
    "apps/other/src",
    "adapters/xblock/frontend/src",
  ]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /apps-and-adapters-use-contracts-public-entrypoint/);
  assert.match(output, /playground-uses-grading-public-entrypoint/);
  assert.match(output, /grading-is-playground-only/);
  assert.match(output, /apps-and-adapters-use-core-public-entrypoints/);
  assert.match(output, /public-consumers-do-not-use-agent-host/);
});

test("reports Core leaf and private Agent product imports with native rules", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@scaffold/agent/package.json": JSON.stringify({
      name: "@scaffold/agent",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@scaffold/agent/index.js": "export const privateAgent = true;\n",
    "packages/core/src/entrypoints/ports.ts": "export interface PortContract { id: string }\n",
    "packages/core/src/editor/leaf.ts": [
      'import type { PortContract } from "@scaffold/core/ports";',
      "export type LeafPort = PortContract;",
    ].join("\n"),
    "packages/core/src/host/agent/product-leak.ts": [
      'import { privateAgent } from "@scaffold/agent";',
      "export { privateAgent };",
    ].join("\n"),
    "apps/playground/src/product-leak.ts": [
      'import { privateAgent } from "@scaffold/agent";',
      "export { privateAgent };",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src", "apps/playground/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /core-leaves-do-not-import-public-entrypoints/);
  assert.match(output, /core-agent-owners-do-not-reach-private-product/);
  assert.match(output, /public-consumers-do-not-reach-private-agent-product/);
});

test("allows host contracts to consume ports and rejects port implementation reachability", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/host/ports/index.ts": "export interface PortContract { id: string }\n",
    "packages/core/src/host/contracts/authoring-host.ts": [
      'import type { PortContract } from "../ports/index";',
      "export interface HostContract { port: PortContract }",
    ].join("\n"),
    "packages/core/src/host/ports/provider-leak.ts": [
      'import { intermediate } from "./provider-leak-intermediate";',
      "export { intermediate };",
    ].join("\n"),
    "packages/core/src/host/ports/provider-leak-intermediate.ts": [
      'import { provider } from "../providers/provider";',
      "export const intermediate = provider;",
    ].join("\n"),
    "packages/core/src/host/providers/provider.ts": "export const provider = true;\n",
    "packages/core/src/host/ports/runtime-leak.ts": [
      'import { runtimeValue } from "../../runtime/app/runtime";',
      "export { runtimeValue };",
    ].join("\n"),
    "packages/core/src/runtime/app/runtime.ts": "export const runtimeValue = true;\n",
    "packages/core/src/host/ports/authoring-leak.ts": [
      'import { authoringValue } from "../../editor/shell/authoring/app";',
      "export { authoringValue };",
    ].join("\n"),
    "packages/core/src/editor/shell/authoring/app.ts": "export const authoringValue = true;\n",
    "packages/core/src/host/ports/playground-leak.ts": [
      'import { playgroundValue } from "../../../../../apps/playground/src/value";',
      "export { playgroundValue };",
    ].join("\n"),
    "apps/playground/src/value.ts": "export const playgroundValue = true;\n",
    "packages/core/src/host/ports/adapter-leak.ts": [
      'import { adapterValue } from "../../../../../adapters/xblock/frontend/src/value";',
      "export { adapterValue };",
    ].join("\n"),
    "adapters/xblock/frontend/src/value.ts": "export const adapterValue = true;\n",
  });

  const contractOnlyResult = cruise(fixtureRoot, "err-long", [
    "packages/core/src/host/ports/index.ts",
    "packages/core/src/host/contracts/authoring-host.ts",
  ]);
  assert.equal(
    contractOnlyResult.status,
    0,
    contractOnlyResult.stderr || contractOnlyResult.stdout,
  );

  const result = cruise(fixtureRoot, "err-long", [
    "packages/core/src",
    "apps/playground/src",
    "adapters/xblock/frontend/src",
  ]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /host-ports-do-not-reach-implementations/);
  assert.match(output, /provider-leak\.ts/);
  assert.match(output, /provider-leak-intermediate\.ts/);
  assert.match(output, /providers\/provider\.ts/);
});

test("allows runtime-safe selection facts and the exact dynamic Preview edge", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/entrypoints/runtime.ts":
      'export { runtimeValue } from "../runtime/app/root";\n',
    "packages/core/src/runtime/app/root.ts": [
      'import { selectionFact } from "../../editor/selection/selection-facts";',
      'import { selectionTransaction } from "../../editor/selection/selection-transactions";',
      'import { blockContext } from "../../editor/selection/block-context";',
      'import { courseSelection } from "../../editor/selection/course-selection-projection";',
      "export const runtimeValue = { selectionFact, selectionTransaction, blockContext, courseSelection };",
    ].join("\n"),
    "packages/core/src/editor/selection/selection-facts.ts": "export const selectionFact = true;\n",
    "packages/core/src/editor/selection/selection-transactions.ts":
      "export const selectionTransaction = true;\n",
    "packages/core/src/editor/selection/block-context.ts": "export const blockContext = true;\n",
    "packages/core/src/editor/selection/course-selection-projection.ts":
      "export const courseSelection = true;\n",
    "packages/core/src/entrypoints/authoring.ts": [
      'export { previewValue } from "../editor/shell/authoring/AuthorPreviewStage";',
    ].join("\n"),
    "packages/core/src/editor/shell/authoring/AuthorPreviewStage.tsx": [
      'export const previewValue = import("../../../runtime/app/ScaffoldAuthorPreviewApp");',
    ].join("\n"),
    "packages/core/src/runtime/app/ScaffoldAuthorPreviewApp.tsx":
      "export const authorPreviewApp = true;\n",
    "packages/core/src/runtime/assessment/index.ts": "export const assessment = true;\n",
    "packages/core/src/runtime/learner-activity/index.ts": "export const activity = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("reports transitive and type-only runtime leaks with native dependency paths", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/entrypoints/runtime.ts":
      'export { runtimeValue } from "../runtime/app/root";\n',
    "packages/core/src/runtime/app/root.ts": [
      'import type { AuthoringType } from "./intermediate";',
      'import { selectionCommand } from "../../editor/selection/selection-commands";',
      'import { nativeDragGuard } from "../../editor/selection/native-drag-guard";',
      "export const runtimeValue = { selectionCommand, nativeDragGuard };",
      "export type RuntimeType = AuthoringType;",
    ].join("\n"),
    "packages/core/src/runtime/app/intermediate.ts": [
      'import type { AuthoringType } from "../../document/authoring/authoring-type";',
      "export type { AuthoringType };",
    ].join("\n"),
    "packages/core/src/editor/assessment/shared/runtime/choice.ts":
      'import "../../../../document/authoring/authoring-type";\n',
    "packages/core/src/editor/assessment/shared/chrome/FeedbackRuntimePopover.tsx":
      'import "../../../../document/authoring/authoring-type";\n',
    "packages/core/src/document/authoring/authoring-type.ts":
      "export interface AuthoringType { id: string }\n",
    "packages/core/src/editor/selection/selection-commands.ts":
      "export const selectionCommand = true;\n",
    "packages/core/src/editor/selection/native-drag-guard.ts":
      "export const nativeDragGuard = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /runtime-does-not-reach-authoring/);
  assert.match(output, /shared\/runtime\/choice\.ts/);
  assert.match(output, /shared\/chrome\/FeedbackRuntimePopover\.tsx/);
  assert.match(
    output,
    /runtime\/app\/root\.ts[\s\S]*runtime\/app\/intermediate\.ts[\s\S]*document\/authoring\/authoring-type\.ts/,
  );
  assert.match(output, /editor\/selection\/selection-commands\.ts/);
  assert.match(output, /editor\/selection\/native-drag-guard\.ts/);
});

test("keeps authoring compatibility implementation unreachable from non-authoring lanes", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/document/authoring/unavailable-content/UnavailableContentNodeView.tsx":
      "export const UnavailableContentNodeView = true;\n",
    "packages/core/src/composition/authoring/create-authoring-composition.ts":
      "export const authoringComposition = true;\n",
    "packages/core/src/runtime/app/runtime-leak.ts":
      'export { UnavailableContentNodeView } from "../../document/authoring/unavailable-content/UnavailableContentNodeView";\n',
    "packages/core/src/host/ports/compatibility-leak.ts":
      'export { authoringComposition } from "../../composition/authoring/create-authoring-composition";\n',
    "packages/core/src/format/format-leak.ts":
      'export { UnavailableContentNodeView } from "../document/authoring/unavailable-content/UnavailableContentNodeView";\n',
    "adapters/xblock/frontend/src/compatibility-leak.ts":
      'export { authoringComposition } from "../../../../packages/core/src/composition/authoring/create-authoring-composition";\n',
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src", "adapters/xblock"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.equal(
    output.match(/core-non-authoring-lanes-do-not-reach-authoring-compatibility/g)?.length,
    3,
    output,
  );
  assert.equal(
    output.match(/adapters-do-not-import-authoring-compatibility-internals/g)?.length,
    1,
    output,
  );
});

test("keeps learner adapters off Core authoring while allowing authoring adapters", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/entrypoints/authoring.ts": "export const authoringValue = true;\n",
    "adapters/moodle/frontend/src/inner/moodle-inner-entry.tsx":
      'export { mountAuthoring } from "../mount";\n',
    "adapters/moodle/frontend/src/inner/moodle-learner-inner-entry.tsx":
      'export { mountLearner } from "../mount-learner";\n',
    "adapters/moodle/frontend/src/mount.tsx":
      'export { authoringValue as mountAuthoring } from "./MoodleApp";\n',
    "adapters/moodle/frontend/src/mount-learner.tsx":
      'export { authoringValue as mountLearner } from "./MoodleApp";\n',
    "adapters/moodle/frontend/src/MoodleApp.tsx":
      'import { authoringValue } from "@scaffold/core/authoring";\nexport { authoringValue };\n',
    "adapters/xblock/frontend/src/inner/student-inner-entry.tsx":
      'export { mountStudent } from "./mount-student";\n',
    "adapters/xblock/frontend/src/inner/mount-student.tsx":
      'import { authoringValue } from "@scaffold/core/authoring";\nexport const mountStudent = authoringValue;\n',
    "adapters/xblock/frontend/src/student-entry.ts":
      'import { authoringValue } from "@scaffold/core/authoring";\nexport { authoringValue };\n',
    "adapters/xblock/frontend/src/inner/studio-inner-entry.tsx":
      'export { mountStudio } from "./mount-studio";\n',
    "adapters/xblock/frontend/src/inner/mount-studio.tsx":
      'export { authoringValue as mountStudio } from "./XBlockStudioApp";\n',
    "adapters/xblock/frontend/src/inner/XBlockStudioApp.tsx":
      'import { authoringValue } from "@scaffold/core/authoring";\nexport { authoringValue };\n',
  });

  const authoringResult = cruise(fixtureRoot, "err-long", [
    "packages/core/src",
    "adapters/moodle/frontend/src/inner/moodle-inner-entry.tsx",
    "adapters/xblock/frontend/src/inner/studio-inner-entry.tsx",
  ]);
  assert.equal(authoringResult.status, 0, authoringResult.stderr || authoringResult.stdout);

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src", "adapters"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.equal(
    output.match(/adapter-learner-entrypoints-do-not-reach-core-authoring/g)?.length,
    3,
    output,
  );
});

test("rejects runtime and authoring movement ownership crossings", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/runtime/app/root.ts": [
      'import type { MovementPolicy } from "../../editor/movement/model/movement-policy";',
      "export type RuntimeMovementLeak = MovementPolicy;",
    ].join("\n"),
    "packages/core/src/editor/movement/model/movement-policy.ts":
      "export interface MovementPolicy { id: string }\n",
    "packages/core/src/editor/movement/view/runtime-leak.ts": [
      'import { runtimeValue } from "../../../runtime/app/value";',
      "export const movementRuntimeLeak = runtimeValue;",
    ].join("\n"),
    "packages/core/src/runtime/app/value.ts": "export const runtimeValue = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /runtime-does-not-reach-authoring/);
  assert.match(output, /authoring-does-not-import-runtime-except-preview/);
  assert.match(output, /runtime\/app\/root\.ts[\s\S]*movement\/model\/movement-policy\.ts/);
  assert.match(output, /movement\/view\/runtime-leak\.ts[\s\S]*runtime\/app\/value\.ts/);
});

test("allows runtime and movement to share the central drag infrastructure", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/interactions/drag/react/session.ts":
      "export interface SharedDragSession { id: string }\n",
    "packages/core/src/runtime/app/root.ts": [
      'import type { SharedDragSession } from "../../editor/interactions/drag/react/session";',
      "export type RuntimeDragSession = SharedDragSession;",
    ].join("\n"),
    "packages/core/src/editor/movement/view/session.ts": [
      'import type { SharedDragSession } from "../../interactions/drag/react/session";',
      "export type MovementDragSession = SharedDragSession;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("allows the inward central drag dependency shape and movement target bridge", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@dnd-kit/react/package.json": JSON.stringify({
      name: "@dnd-kit/react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@dnd-kit/react/index.js": "export const DragDropProvider = true;\n",
    "packages/core/src/editor/interactions/drag/model/coordinate.ts":
      "export interface DragCoordinate { x: number }\n",
    "packages/core/src/editor/interactions/drag/dom/coordinate.ts": [
      'import type { DragCoordinate } from "../model/coordinate";',
      "export type DOMDragCoordinate = DragCoordinate;",
    ].join("\n"),
    "packages/core/src/ui/overlays/portal-host-context.ts":
      "export interface OverlayHost { id: string }\n",
    "packages/core/src/editor/interactions/drag/react/session.ts": [
      'import { DragDropProvider } from "@dnd-kit/react";',
      'import type { DOMDragCoordinate } from "../dom/coordinate";',
      'import type { DragCoordinate } from "../model/coordinate";',
      'import type { OverlayHost } from "../../../../ui/overlays/portal-host-context";',
      "export const installedDragDropProvider = DragDropProvider;",
      "export type DragSession = DOMDragCoordinate | DragCoordinate | OverlayHost;",
    ].join("\n"),
    "packages/core/src/editor/blocks/assessment/future/future-runtime.tsx": [
      'import type { DragSession } from "../../../interactions/drag/react/session";',
      "export type FeatureDragSession = DragSession;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/model/target.ts":
      "export interface MovementTarget { id: string }\n",
    "packages/core/src/editor/movement/view/movement-session.ts": [
      'import type { DragSession } from "../../interactions/drag/react/session";',
      'import type { MovementTarget } from "../../interactions/targets/model/target";',
      "export type AuthoringMovementSession = DragSession | MovementTarget;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

for (const { label, packageName, packagePath } of [
  { label: "React", packageName: "react", packagePath: "react" },
  { label: "Tiptap", packageName: "@tiptap/core", packagePath: "@tiptap/core" },
  {
    label: "ProseMirror",
    packageName: "prosemirror-state",
    packagePath: "prosemirror-state",
  },
]) {
  test(`drag model rejects a direct ${label} framework dependency`, async (t) => {
    const targetPath = `node_modules/${packagePath}/index.js`;
    const sourcePath = `packages/core/src/editor/interactions/drag/model/${label.toLowerCase()}-leak.ts`;
    const fixtureRoot = await createFixture(t, {
      [`node_modules/${packagePath}/package.json`]: JSON.stringify({
        name: packageName,
        type: "module",
        exports: "./index.js",
      }),
      [targetPath]: "export const frameworkValue = true;\n",
      [sourcePath]: [
        `import { frameworkValue } from "${packageName}";`,
        "export const dragModelFrameworkLeak = frameworkValue;",
      ].join("\n"),
    });

    const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
    const output = `${result.stdout}\n${result.stderr}`;

    assert.equal(result.status, 1, output);
    assert.match(output, /drag-model-does-not-reach-dom-react-or-feature-policy/);
    assert.match(
      output,
      new RegExp(`${escapeRegExp(sourcePath)}[\\s\\S]*${escapeRegExp(targetPath)}`),
    );
  });
}

const isolatedDragBoundaryViolations = [
  {
    label: "drag model to DOM",
    rule: "drag-model-does-not-reach-dom-react-or-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/model/dom-leak.ts",
    targetPath: "packages/core/src/editor/interactions/drag/dom/dom-owner.ts",
    files: {
      "packages/core/src/editor/interactions/drag/model/dom-leak.ts":
        'import type { DOMOwner } from "../dom/dom-owner";\nexport type Leak = DOMOwner;\n',
      "packages/core/src/editor/interactions/drag/dom/dom-owner.ts":
        "export interface DOMOwner { id: string }\n",
    },
  },
  {
    label: "drag model to React adapter",
    rule: "drag-model-does-not-reach-dom-react-or-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/model/react-leak.ts",
    targetPath: "packages/core/src/editor/interactions/drag/react/session.ts",
    files: {
      "packages/core/src/editor/interactions/drag/model/react-leak.ts":
        'import type { ReactSession } from "../react/session";\nexport type Leak = ReactSession;\n',
      "packages/core/src/editor/interactions/drag/react/session.ts":
        "export interface ReactSession { id: string }\n",
    },
  },
  {
    label: "drag model to feature policy",
    rule: "drag-model-does-not-reach-dom-react-or-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/model/feature-leak.ts",
    targetPath: "packages/core/src/editor/blocks/assessment/future/feature-policy.ts",
    files: {
      "packages/core/src/editor/interactions/drag/model/feature-leak.ts":
        'import type { FeaturePolicy } from "../../../blocks/assessment/future/feature-policy";\nexport type Leak = FeaturePolicy;\n',
      "packages/core/src/editor/blocks/assessment/future/feature-policy.ts":
        "export interface FeaturePolicy { id: string }\n",
    },
  },
  {
    label: "drag DOM to React adapter",
    rule: "drag-dom-does-not-reach-react-or-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/dom/react-leak.ts",
    targetPath: "packages/core/src/editor/interactions/drag/react/session.ts",
    files: {
      "packages/core/src/editor/interactions/drag/dom/react-leak.ts":
        'import type { ReactSession } from "../react/session";\nexport type Leak = ReactSession;\n',
      "packages/core/src/editor/interactions/drag/react/session.ts":
        "export interface ReactSession { id: string }\n",
    },
  },
  {
    label: "drag DOM to feature policy",
    rule: "drag-dom-does-not-reach-react-or-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/dom/feature-leak.ts",
    targetPath: "packages/core/src/editor/blocks/assessment/future/feature-policy.ts",
    files: {
      "packages/core/src/editor/interactions/drag/dom/feature-leak.ts":
        'import type { FeaturePolicy } from "../../../blocks/assessment/future/feature-policy";\nexport type Leak = FeaturePolicy;\n',
      "packages/core/src/editor/blocks/assessment/future/feature-policy.ts":
        "export interface FeaturePolicy { id: string }\n",
    },
  },
  {
    label: "drag React adapter to feature policy",
    rule: "drag-react-does-not-reach-feature-policy",
    sourcePath: "packages/core/src/editor/interactions/drag/react/feature-leak.ts",
    targetPath: "packages/core/src/editor/blocks/assessment/future/feature-policy.ts",
    files: {
      "packages/core/src/editor/interactions/drag/react/feature-leak.ts":
        'import type { FeaturePolicy } from "../../../blocks/assessment/future/feature-policy";\nexport type Leak = FeaturePolicy;\n',
      "packages/core/src/editor/blocks/assessment/future/feature-policy.ts":
        "export interface FeaturePolicy { id: string }\n",
    },
  },
  {
    label: "central drag to interaction targets",
    rule: "central-drag-does-not-reach-interaction-targets",
    sourcePath: "packages/core/src/editor/interactions/drag/dom/target-leak.ts",
    targetPath: "packages/core/src/editor/interactions/targets/model/target.ts",
    files: {
      "packages/core/src/editor/interactions/drag/dom/target-leak.ts":
        'import type { InteractionTarget } from "../../targets/model/target";\nexport type Leak = InteractionTarget;\n',
      "packages/core/src/editor/interactions/targets/model/target.ts":
        "export interface InteractionTarget { id: string }\n",
    },
  },
  {
    label: "feature policy to dnd-kit",
    rule: "dnd-kit-is-owned-by-central-drag-react-adapter",
    sourcePath: "packages/core/src/editor/blocks/assessment/future/direct-dnd.tsx",
    targetPath: "node_modules/@dnd-kit/react/index.js",
    files: {
      "node_modules/@dnd-kit/react/package.json": JSON.stringify({
        name: "@dnd-kit/react",
        type: "module",
        exports: "./index.js",
      }),
      "node_modules/@dnd-kit/react/index.js": "export const DragDropProvider = true;\n",
      "packages/core/src/editor/blocks/assessment/future/direct-dnd.tsx":
        'import { DragDropProvider } from "@dnd-kit/react";\nexport const leak = DragDropProvider;\n',
    },
  },
  {
    label: "movement view to Frame private state",
    rule: "movement-view-does-not-reach-frame-authoring-state",
    sourcePath: "packages/core/src/editor/movement/view/frame-leak.ts",
    targetPath: "packages/core/src/editor/frame/authoring/frame-private.ts",
    files: {
      "packages/core/src/editor/movement/view/frame-leak.ts":
        'import type { FramePrivate } from "../../frame/authoring/frame-private";\nexport type Leak = FramePrivate;\n',
      "packages/core/src/editor/frame/authoring/frame-private.ts":
        "export interface FramePrivate { id: string }\n",
    },
  },
  {
    label: "Frame authoring to movement private state",
    rule: "frame-authoring-does-not-reach-movement-view-state",
    sourcePath: "packages/core/src/editor/frame/authoring/movement-leak.ts",
    targetPath: "packages/core/src/editor/movement/view/movement-private.ts",
    files: {
      "packages/core/src/editor/frame/authoring/movement-leak.ts":
        'import type { MovementPrivate } from "../../movement/view/movement-private";\nexport type Leak = MovementPrivate;\n',
      "packages/core/src/editor/movement/view/movement-private.ts":
        "export interface MovementPrivate { id: string }\n",
    },
  },
];

for (const violation of isolatedDragBoundaryViolations) {
  test(`reports the isolated ${violation.label} edge`, async (t) => {
    const fixtureRoot = await createFixture(t, violation.files);
    const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
    const output = `${result.stdout}\n${result.stderr}`;

    assert.equal(result.status, 1, output);
    assert.match(output, new RegExp(escapeRegExp(violation.rule)));
    assert.match(
      output,
      new RegExp(
        `${escapeRegExp(violation.sourcePath)}[\\s\\S]*${escapeRegExp(violation.targetPath)}`,
      ),
    );
  });
}

test("permits only the exact lazy Preview source and target", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/shell/authoring/AuthorPreviewStage.tsx": [
      'import { authorPreviewApp } from "../../../runtime/app/ScaffoldAuthorPreviewApp";',
      'void import("../../../runtime/app/OtherRuntimeApp");',
      "export { authorPreviewApp };",
    ].join("\n"),
    "packages/core/src/editor/shell/authoring/ScaffoldAuthoringApp.tsx": [
      'void import("../../../runtime/app/ScaffoldAuthorPreviewApp");',
      "export const alternatePreview = true;",
    ].join("\n"),
    "packages/core/src/runtime/app/ScaffoldAuthorPreviewApp.tsx": [
      'import { authoringValue } from "../../editor/shell/authoring/AuthoringValue";',
      "export const authorPreviewApp = authoringValue;",
    ].join("\n"),
    "packages/core/src/runtime/app/OtherRuntimeApp.tsx": "export const otherRuntimeApp = true;\n",
    "packages/core/src/editor/shell/authoring/AuthoringValue.ts":
      "export const authoringValue = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /authoring-does-not-import-runtime-except-preview/);
  assert.match(output, /preview-does-not-import-other-runtime-modules/);
  assert.match(output, /preview-author-app-import-must-be-dynamic/);
  assert.match(output, /runtime-does-not-reach-authoring/);
});

test("reports assessment, learner-activity, Quiz, and runtime-leaf crossings", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/entrypoints/runtime.ts": "export const publicRuntime = true;\n",
    "packages/core/src/composition/runtime/root.ts": "export const runtimeComposition = true;\n",
    "packages/core/src/runtime/assessment/root.ts": [
      'import type { ActivityType } from "./intermediate";',
      "export type AssessmentActivityLeak = ActivityType;",
    ].join("\n"),
    "packages/core/src/runtime/assessment/intermediate.ts": [
      'import type { ActivityType } from "../learner-activity/types";',
      "export type { ActivityType };",
    ].join("\n"),
    "packages/core/src/runtime/learner-activity/types.ts": [
      'import { assessmentValue } from "../assessment/value";',
      "export interface ActivityType { id: string }",
      "export const activityAssessmentLeak = assessmentValue;",
    ].join("\n"),
    "packages/core/src/runtime/assessment/value.ts": "export const assessmentValue = true;\n",
    "packages/core/src/runtime/assessment/public-backedge.ts": [
      'import { publicRuntime } from "../../entrypoints/runtime";',
      "export { publicRuntime };",
    ].join("\n"),
    "packages/core/src/runtime/learner-activity/composition-backedge.ts": [
      'import { runtimeComposition } from "../../composition/runtime/root";',
      "export { runtimeComposition };",
    ].join("\n"),
    "packages/core/src/runtime/presentation/composition-backedge.ts": [
      'import { runtimeComposition } from "../../composition/runtime/root";',
      "export { runtimeComposition };",
    ].join("\n"),
    "packages/core/src/runtime/learner-interaction/composition-backedge.ts": [
      'import { runtimeComposition } from "../../composition/runtime/root";',
      "export { runtimeComposition };",
    ].join("\n"),
    "packages/core/src/editor/blocks/assessment/quiz/runtime-policy.ts": [
      'import type { ChildType } from "../mcq/runtime-child";',
      "export type QuizChildLeak = ChildType;",
    ].join("\n"),
    "packages/core/src/editor/blocks/assessment/mcq/runtime-child.ts": [
      'import { quizValue } from "../quiz/value";',
      "export interface ChildType { id: string }",
      "export const childQuizLeak = quizValue;",
    ].join("\n"),
    "packages/core/src/editor/blocks/assessment/quiz/value.ts": "export const quizValue = true;\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /assessment-runtime-does-not-reach-learner-activity/);
  assert.match(output, /learner-activity-runtime-does-not-reach-assessment/);
  assert.match(output, /quiz-does-not-reach-concrete-assessment-children/);
  assert.match(output, /concrete-assessment-children-do-not-reach-quiz/);
  assert.match(output, /runtime-leaves-do-not-import-public-entrypoints-or-composition-roots/);
  assert.match(output, /runtime\/presentation\/composition-backedge\.ts/);
  assert.match(output, /runtime\/learner-interaction\/composition-backedge\.ts/);
  assert.match(
    output,
    /runtime\/assessment\/root\.ts[\s\S]*runtime\/assessment\/intermediate\.ts[\s\S]*runtime\/learner-activity\/types\.ts/,
  );
});

test("allows explicit block sharing and downward registry and lane composition", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/shared/common.ts":
      "export interface CommonBlockType { id: string }\n",
    "packages/core/src/editor/blocks/future/shared/common.ts":
      "export interface FutureBlockType { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/alpha-node.ts":
      "export interface AlphaNodeType { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/alpha-definition.ts": [
      'import type { CommonBlockType } from "../../shared/common";',
      'import type { FutureBlockType } from "../shared/common";',
      'import type { AlphaNodeType } from "./alpha-node";',
      "export type AlphaDefinitionType = CommonBlockType | FutureBlockType | AlphaNodeType;",
    ].join("\n"),
    "packages/core/src/editor/blocks/block-registry.ts":
      "export interface BlockRegistryType { id: string }\n",
    "packages/core/src/editor/blocks/built-in-block-definitions.ts": [
      'import type { AlphaDefinitionType } from "./future/alpha/alpha-definition";',
      'import type { BlockRegistryType } from "./block-registry";',
      "export type BuiltInBlocks = AlphaDefinitionType | BlockRegistryType;",
    ].join("\n"),
    "packages/core/src/editor/blocks/authoring-block-extensions.ts": [
      'import type { AlphaDefinitionType } from "./future/alpha/alpha-definition";',
      "export type AuthoringBlocks = AlphaDefinitionType;",
    ].join("\n"),
    "packages/core/src/editor/blocks/runtime-block-extensions.ts": [
      'import type { AlphaDefinitionType } from "./future/alpha/alpha-definition";',
      "export type RuntimeBlocks = AlphaDefinitionType;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/layout/model/layout-registry.ts":
      "export interface LayoutRegistryType { id: string }\n",
    "packages/core/src/editor/arrangements/layout/authoring/layout-view-registry.ts": [
      'import type { LayoutRegistryType } from "../model/layout-registry";',
      "export type AuthoringLayoutRegistry = LayoutRegistryType;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/layout/runtime/layout-view-registry.ts": [
      'import type { LayoutRegistryType } from "../model/layout-registry";',
      "export type RuntimeLayoutRegistry = LayoutRegistryType;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/model/surface-variant-registry.ts":
      "export interface SurfaceRegistryType { id: string }\n",
    "packages/core/src/editor/surfaces/authoring/surface-authoring-views.ts": [
      'import type { SurfaceRegistryType } from "../model/surface-variant-registry";',
      "export type AuthoringSurfaceRegistry = SurfaceRegistryType;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/runtime/surface-runtime-views.ts": [
      'import type { SurfaceRegistryType } from "../model/surface-variant-registry";',
      "export type RuntimeSurfaceRegistry = SurfaceRegistryType;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("reports block peer, construction, registry-view, and lane inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/core/src/editor/blocks/future/beta/beta-model.ts":
      "export interface BetaModel { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/alpha-model.ts": [
      'import type { BetaModel } from "../beta/beta-model";',
      "export type AlphaPeerLeak = BetaModel;",
    ].join("\n"),
    "packages/core/src/editor/blocks/future/alpha/alpha-definition.ts": [
      'import type { ConstructionLeak } from "./construction-leak";',
      "export type AlphaDefinitionLeak = ConstructionLeak;",
    ].join("\n"),
    "packages/core/src/editor/blocks/future/alpha/construction-leak.ts": [
      'import type { BuiltInBlocks } from "../../built-in-block-definitions";',
      "export type ConstructionLeak = BuiltInBlocks;",
    ].join("\n"),
    "packages/core/src/editor/blocks/future/gamma/gamma-definition.ts": [
      'import { coreStructuralInsertActions } from "../../../insertion/core-structural-insert-actions";',
      "export const gammaDefinitionLeak = coreStructuralInsertActions;",
    ].join("\n"),
    "packages/core/src/editor/blocks/built-in-block-definitions.ts":
      "export interface BuiltInBlocks { id: string }\n",
    "packages/core/src/editor/insertion/core-structural-insert-actions.ts":
      "export const coreStructuralInsertActions = [];\n",
    "packages/core/src/editor/blocks/block-registry.ts": [
      'import type { FutureNodeView } from "./future/alpha/alpha-view";',
      "export type RegistryViewLeak = FutureNodeView;",
    ].join("\n"),
    "packages/core/src/editor/blocks/future/alpha/alpha-view.tsx": [
      'import type { ReactFixtureType } from "react";',
      "export type FutureNodeView = ReactFixtureType;",
    ].join("\n"),
    "packages/core/src/editor/blocks/authoring-block-extensions.ts": [
      'import type { RuntimeLane } from "./runtime-block-extensions";',
      "export type AuthoringLane = RuntimeLane;",
    ].join("\n"),
    "packages/core/src/editor/blocks/runtime-block-extensions.ts": [
      'import type { AuthoringLane } from "./authoring-block-extensions";',
      "export type RuntimeLane = AuthoringLane;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /block-features-do-not-import-peer-features/);
  assert.match(output, /block-definitions-do-not-reach-construction-roots/);
  assert.match(output, /gamma-definition\.ts[\s\S]*core-structural-insert-actions\.ts/);
  assert.match(output, /block-registry-does-not-reach-react-views-or-lane-lists/);
  assert.match(output, /authoring-block-lane-does-not-reach-runtime-block-lane/);
  assert.match(output, /runtime-block-lane-does-not-reach-authoring-block-lane/);
});

test("allows only application integration to join both Block lanes", async (t) => {
  const allowedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/authoring-block-extensions.ts":
      "export interface AuthoringBlockBinding { nodeType: string }\n",
    "packages/core/src/editor/blocks/runtime-block-extensions.ts":
      "export interface RuntimeBlockBinding { nodeType: string }\n",
    "packages/core/src/composition/application/block-capability.ts": [
      'import type { AuthoringBlockBinding } from "../../editor/blocks/authoring-block-extensions";',
      'import type { RuntimeBlockBinding } from "../../editor/blocks/runtime-block-extensions";',
      "export type CompleteBlockCapability = AuthoringBlockBinding & RuntimeBlockBinding;",
    ].join("\n"),
  });

  const allowedResult = cruise(allowedFixtureRoot, "err-long", ["packages/core/src"]);
  assert.equal(allowedResult.status, 0, allowedResult.stderr || allowedResult.stdout);

  const rejectedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/authoring-block-extensions.ts": [
      'import type { RuntimeIntermediate } from "./authoring-to-runtime-intermediate";',
      "export type AuthoringBlockBinding = RuntimeIntermediate;",
    ].join("\n"),
    "packages/core/src/editor/blocks/authoring-to-runtime-intermediate.ts": [
      'import type { RuntimeBlockBinding } from "./runtime-block-extensions";',
      "export type RuntimeIntermediate = RuntimeBlockBinding;",
    ].join("\n"),
    "packages/core/src/editor/blocks/runtime-block-extensions.ts": [
      'import type { AuthoringIntermediate } from "./runtime-to-authoring-intermediate";',
      "export type RuntimeBlockBinding = AuthoringIntermediate;",
    ].join("\n"),
    "packages/core/src/editor/blocks/runtime-to-authoring-intermediate.ts": [
      'import type { AuthoringBlockBinding } from "./authoring-block-extensions";',
      "export type AuthoringIntermediate = AuthoringBlockBinding;",
    ].join("\n"),
  });
  const rejectedResult = cruise(rejectedFixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${rejectedResult.stdout}\n${rejectedResult.stderr}`;

  assert.notEqual(rejectedResult.status, 0, output);
  assert.match(output, /authoring-block-lane-does-not-reach-runtime-block-lane/);
  assert.match(output, /runtime-block-lane-does-not-reach-authoring-block-lane/);
});

test("reports layout model, Frame, and lane inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/core/src/editor/arrangements/layout/model/layout-registry.ts": [
      'import type { ReactFixtureType } from "react";',
      "export type LayoutRegistryReactLeak = ReactFixtureType;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/layout/model/layout-definition.ts": [
      'import type { FrameLeak } from "./layout-frame-leak";',
      "export type LayoutDefinitionFrameLeak = FrameLeak;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/layout/model/layout-frame-leak.ts": [
      'import type { FrameLeak } from "../../../frame/authoring/frame-leak";',
      "export type { FrameLeak };",
    ].join("\n"),
    "packages/core/src/editor/frame/authoring/frame-leak.ts":
      "export interface FrameLeak { id: string }\n",
    "packages/core/src/editor/arrangements/layout/authoring/layout-view-registry.ts": [
      'import type { RuntimeLayoutLane } from "../runtime/layout-view-registry";',
      "export type AuthoringLayoutLane = RuntimeLayoutLane;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/layout/runtime/layout-view-registry.ts": [
      'import type { AuthoringLayoutLane } from "../authoring/layout-view-registry";',
      "export type RuntimeLayoutLane = AuthoringLayoutLane;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /layout-model-does-not-reach-views-or-block-owners/);
  assert.match(output, /layout-model-does-not-import-react/);
  assert.match(output, /authoring-layout-lane-does-not-reach-runtime-layout-lane/);
  assert.match(output, /runtime-layout-lane-does-not-reach-authoring-layout-lane/);
});

test("reports surface model, player, shell, and lane inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/core/src/editor/surfaces/model/surface-variant-registry.ts": [
      'import type { ReactFixtureType } from "react";',
      "export type SurfaceRegistryReactLeak = ReactFixtureType;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/model/surface-variant-definition.ts": [
      'import type { SurfacePolicyLeak } from "./surface-policy-leak";',
      "export type SurfaceDefinitionLeak = SurfacePolicyLeak;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/model/surface-policy-leak.ts": [
      'import type { PlayerLeak } from "../../../runtime/players/player-leak";',
      'import type { ShellLeak } from "../../shell/shell-leak";',
      "export type SurfacePolicyLeak = PlayerLeak | ShellLeak;",
    ].join("\n"),
    "packages/core/src/runtime/players/player-leak.ts":
      "export interface PlayerLeak { id: string }\n",
    "packages/core/src/editor/shell/shell-leak.ts": "export interface ShellLeak { id: string }\n",
    "packages/core/src/editor/surfaces/authoring/surface-authoring-views.ts": [
      'import type { RuntimeSurfaceLane } from "../runtime/surface-runtime-views";',
      "export type AuthoringSurfaceLane = RuntimeSurfaceLane;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/runtime/surface-runtime-views.ts": [
      'import type { AuthoringSurfaceLane } from "../authoring/surface-authoring-views";',
      "export type RuntimeSurfaceLane = AuthoringSurfaceLane;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /surface-model-does-not-reach-views-players-shell-or-entrypoints/);
  assert.match(output, /surface-model-does-not-import-react/);
  assert.match(output, /authoring-surface-lane-does-not-reach-runtime-surface-lane/);
  assert.match(output, /runtime-surface-lane-does-not-reach-authoring-surface-lane/);
});

test("allows only application integration to join both Surface lanes", async (t) => {
  const allowedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/surfaces/authoring/surface-authoring-view-registry.ts":
      "export interface SurfaceAuthoringViewBinding { variantId: string }\n",
    "packages/core/src/editor/surfaces/runtime/surface-runtime-view-registry.ts":
      "export interface SurfaceRuntimeViewBinding { variantId: string }\n",
    "packages/core/src/composition/application/surface-capability.ts": [
      'import type { SurfaceAuthoringViewBinding } from "../../editor/surfaces/authoring/surface-authoring-view-registry";',
      'import type { SurfaceRuntimeViewBinding } from "../../editor/surfaces/runtime/surface-runtime-view-registry";',
      "export type CompleteSurfaceCapability = SurfaceAuthoringViewBinding & SurfaceRuntimeViewBinding;",
    ].join("\n"),
  });

  const allowedResult = cruise(allowedFixtureRoot, "err-long", ["packages/core/src"]);
  assert.equal(allowedResult.status, 0, allowedResult.stderr || allowedResult.stdout);

  const rejectedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/surfaces/authoring/surface-authoring-view-registry.ts":
      "export interface SurfaceAuthoringViewBinding { variantId: string }\n",
    "packages/core/src/editor/surfaces/runtime/surface-runtime-view-registry.ts":
      "export interface SurfaceRuntimeViewBinding { variantId: string }\n",
    "packages/core/src/composition/authoring/surface-projection.ts": [
      'import type { SurfaceRuntimeViewBinding } from "../../editor/surfaces/runtime/surface-runtime-view-registry";',
      "export type AuthoringSurfaceLeak = SurfaceRuntimeViewBinding;",
    ].join("\n"),
    "packages/core/src/composition/runtime/surface-projection.ts": [
      'import type { SurfaceAuthoringViewBinding } from "../../editor/surfaces/authoring/surface-authoring-view-registry";',
      "export type RuntimeSurfaceLeak = SurfaceAuthoringViewBinding;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/direct-surface-lane-relay.ts": [
      'import type { SurfaceAuthoringViewBinding } from "./authoring/surface-authoring-view-registry";',
      'import type { SurfaceRuntimeViewBinding } from "./runtime/surface-runtime-view-registry";',
      "export type DirectSurfaceLaneRelay = SurfaceAuthoringViewBinding & SurfaceRuntimeViewBinding;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/authoring-binding-relay.ts": [
      'import type { SurfaceAuthoringViewBinding } from "./authoring/surface-authoring-view-registry";',
      "export type AuthoringBindingRelay = SurfaceAuthoringViewBinding;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/runtime-binding-relay.ts": [
      'import type { SurfaceRuntimeViewBinding } from "./runtime/surface-runtime-view-registry";',
      "export type RuntimeBindingRelay = SurfaceRuntimeViewBinding;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/indirect-surface-lane-relay.ts": [
      'import type { AuthoringBindingRelay } from "./authoring-binding-relay";',
      'import type { RuntimeBindingRelay } from "./runtime-binding-relay";',
      "export type IndirectSurfaceLaneRelay = AuthoringBindingRelay & RuntimeBindingRelay;",
    ].join("\n"),
    "packages/core/src/editor/shared/surface-binding-relay.ts": [
      'import type { SurfaceAuthoringViewBinding } from "../surfaces/authoring/surface-authoring-view-registry";',
      'import type { SurfaceRuntimeViewBinding } from "../surfaces/runtime/surface-runtime-view-registry";',
      "export type SharedSurfaceLaneRelay = SurfaceAuthoringViewBinding & SurfaceRuntimeViewBinding;",
    ].join("\n"),
    "packages/core/src/entrypoints/agent-host.ts": [
      'import type { SurfaceAuthoringViewBinding } from "../editor/surfaces/authoring/surface-authoring-view-registry";',
      "export type AgentHostAuthoringSurface = SurfaceAuthoringViewBinding;",
    ].join("\n"),
  });
  const rejectedResult = cruise(rejectedFixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${rejectedResult.stdout}\n${rejectedResult.stderr}`;

  assert.notEqual(rejectedResult.status, 0, output);
  assert.match(output, /authoring-surface-lane-does-not-reach-runtime-surface-lane/);
  assert.match(output, /runtime-surface-lane-does-not-reach-authoring-surface-lane/);
  assert.match(output, /neutral-surface-relays-do-not-reach-lane-bindings/);
  assert.match(output, /direct-surface-lane-relay\.ts/);
  assert.match(output, /editor\/shared\/surface-binding-relay\.ts/);
  assert.match(output, /entrypoints\/agent-host\.ts/);
  assert.match(
    output,
    /indirect-surface-lane-relay\.ts[\s\S]*authoring-binding-relay\.ts[\s\S]*surface-authoring-view-registry\.ts/,
  );
  assert.match(
    output,
    /indirect-surface-lane-relay\.ts[\s\S]*runtime-binding-relay\.ts[\s\S]*surface-runtime-view-registry\.ts/,
  );
});

test("keeps surface variant bindings on the block definition seam", async (t) => {
  const allowedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/assessment/example/example-definition.ts":
      'export const exampleConfiguration = { id: "example" };\n',
    "packages/core/src/editor/blocks/assessment/fill-blanks/commands.ts":
      "export const fillBlankCommand = true;\n",
    "packages/core/src/editor/surfaces/variants/slide-example-question/binding.ts": [
      'import { exampleConfiguration } from "../../../blocks/assessment/example/example-definition";',
      "export const bindingConfiguration = exampleConfiguration;",
    ].join("\n"),
    "packages/core/src/editor/surfaces/variants/slide-example-question/authoring.tsx": [
      'import { fillBlankCommand } from "../../../blocks/assessment/fill-blanks/commands";',
      "export const authoringCommand = fillBlankCommand;",
    ].join("\n"),
  });

  const allowedResult = cruise(allowedFixtureRoot, "err-long", ["packages/core/src"]);
  assert.equal(allowedResult.status, 0, allowedResult.stderr || allowedResult.stdout);

  const rejectedFixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/assessment/example/example-definition.ts":
      'export const exampleConfiguration = { id: "example" };\n',
    "packages/core/src/editor/blocks/assessment/example/example-view.tsx":
      "export const ExampleView = true;\n",
    "packages/core/src/editor/surfaces/variants/slide-example-question/binding.ts": [
      'import { ExampleView } from "../../../blocks/assessment/example/example-view";',
      'import { siblingView } from "../slide-other-question/authoring";',
      "export const bindingViews = { ExampleView, siblingView };",
    ].join("\n"),
    "packages/core/src/editor/surfaces/variants/slide-other-question/authoring.tsx":
      "export const siblingView = true;\n",
    "packages/core/src/editor/surfaces/variants/slide-example-question/authoring.tsx": [
      'import { ExampleView } from "../../../blocks/assessment/example/example-view";',
      "export const authoringView = ExampleView;",
    ].join("\n"),
  });

  const rejectedResult = cruise(rejectedFixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${rejectedResult.stdout}\n${rejectedResult.stderr}`;

  assert.notEqual(rejectedResult.status, 0, output);
  assert.match(output, /surface-variants-do-not-reach-blocks/);
  assert.match(output, /surface-variant-bindings-do-not-reach-variant-folders/);
  assert.match(output, /slide-example-question\/binding\.ts/);
  assert.match(output, /slide-example-question\/authoring\.tsx/);
  assert.match(output, /blocks\/assessment\/example\/example-view\.tsx/);
  assert.match(output, /slide-other-question\/authoring\.tsx/);
});

test("allows named neutral adaptation and downward lane composition", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@tiptap/core/package.json": JSON.stringify({
      name: "@tiptap/core",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@tiptap/core/index.js": "export interface TiptapFixtureType { id: string }\n",
    "node_modules/@tiptap/pm/package.json": JSON.stringify({
      name: "@tiptap/pm",
      type: "module",
      exports: { "./state": "./state.js" },
    }),
    "node_modules/@tiptap/pm/state.js":
      "export interface ProseMirrorSelectionFixture { from: number }\n",
    "packages/core/src/document/model/document-model.ts": [
      'import type { TiptapFixtureType } from "@tiptap/core";',
      "export type DocumentModel = TiptapFixtureType;",
    ].join("\n"),
    "packages/core/src/composition/model/create-document-composition.ts": [
      'import type { DocumentModel } from "../../document/model/document-model";',
      "export type DocumentComposition = DocumentModel;",
    ].join("\n"),
    "packages/core/src/editor/selection/selection-facts.ts": [
      'import type { ProseMirrorSelectionFixture } from "@tiptap/pm/state";',
      "export type SelectionFacts = ProseMirrorSelectionFixture;",
    ].join("\n"),
    "packages/core/src/runtime/renderer/runtime.ts": [
      'import type { SelectionFacts } from "../../editor/selection/selection-facts";',
      "export type RuntimeSelectionFacts = SelectionFacts;",
    ].join("\n"),
    "packages/core/src/editor/frame/model/frame-model.ts":
      "export interface FrameModel { id: string }\n",
    "packages/core/src/editor/movement/model/drag-model.ts": [
      'import type { FrameModel } from "../../frame/model/frame-model";',
      "export type DragModel = FrameModel;",
    ].join("\n"),
    "packages/core/src/composition/authoring/create-authoring-composition.ts": [
      'import type { DocumentComposition } from "../model/create-document-composition";',
      'import type { DragModel } from "../../editor/movement/model/drag-model";',
      "export type AuthoringComposition = DocumentComposition | DragModel;",
    ].join("\n"),
    "packages/core/src/composition/runtime/create-runtime-composition.ts": [
      'import type { DocumentComposition } from "../model/create-document-composition";',
      "export type RuntimeComposition = DocumentComposition;",
    ].join("\n"),
    "packages/core/src/composition/authoring/scaffold-authoring-composition.ts":
      "export const authoringLane = true;\n",
    "packages/core/src/composition/runtime/scaffold-runtime-composition.ts":
      "export const runtimeLane = true;\n",
    "packages/core/src/composition/application/create-scaffold-application.ts": [
      'export { authoringLane } from "../authoring/scaffold-authoring-composition";',
      'export { runtimeLane } from "../runtime/scaffold-runtime-composition";',
      'import type { AuthoringComposition } from "../authoring/create-authoring-composition";',
      'import type { RuntimeComposition } from "../runtime/create-runtime-composition";',
      "export type ScaffoldApplication = AuthoringComposition | RuntimeComposition;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("allows authoring composition and Quiz to consume the lower authoring catalogue storage seam", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/insertion/insert-catalog.ts":
      "export interface InsertCatalog { readonly id: string }\n",
    "packages/core/src/editor/surfaces/authoring/surface-creation-catalog.ts":
      "export interface SurfaceCreationCatalog { readonly id: string }\n",
    "packages/core/src/composition/extensions/scaffold-authoring-catalogues-storage.ts": [
      'import type { InsertCatalog } from "../../editor/insertion/insert-catalog";',
      'import type { SurfaceCreationCatalog } from "../../editor/surfaces/authoring/surface-creation-catalog";',
      "export interface ScaffoldAuthoringCatalogues { readonly inDocument: InsertCatalog; readonly surfaceCreation: SurfaceCreationCatalog }",
      "export const getScaffoldAuthoringCataloguesForEditor = () => ({}) as ScaffoldAuthoringCatalogues;",
    ].join("\n"),
    "packages/core/src/composition/authoring/scaffold-authoring-catalogues.ts": [
      'import type { ScaffoldAuthoringCatalogues } from "../extensions/scaffold-authoring-catalogues-storage";',
      "export const createScaffoldAuthoringCatalogues = (): ScaffoldAuthoringCatalogues => ({}) as ScaffoldAuthoringCatalogues;",
    ].join("\n"),
    "packages/core/src/composition/authoring/create-authoring-composition.ts": [
      'import { getScaffoldAuthoringCataloguesForEditor } from "../extensions/scaffold-authoring-catalogues-storage";',
      "export const authoringCatalogues = getScaffoldAuthoringCataloguesForEditor();",
    ].join("\n"),
    "packages/core/src/editor/blocks/assessment/quiz/quiz-authoring.ts": [
      'import { getScaffoldAuthoringCataloguesForEditor } from "../../../../composition/extensions/scaffold-authoring-catalogues-storage";',
      "export const quizCatalogues = getScaffoldAuthoringCataloguesForEditor();",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("rejects learner runtime reachability to authoring catalogue storage", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/composition/extensions/scaffold-authoring-catalogues-storage.ts":
      "export interface ScaffoldAuthoringCataloguesStorage { id: string }\n",
    "packages/core/src/composition/runtime/create-runtime-composition.ts": [
      'import type { RuntimeCatalogueRelay } from "./runtime-catalogue-relay";',
      "export type RuntimeComposition = RuntimeCatalogueRelay;",
    ].join("\n"),
    "packages/core/src/composition/runtime/runtime-catalogue-relay.ts": [
      'import type { ScaffoldAuthoringCataloguesStorage } from "../extensions/scaffold-authoring-catalogues-storage";',
      "export type RuntimeCatalogueRelay = ScaffoldAuthoringCataloguesStorage;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /runtime-does-not-reach-authoring/);
  assert.match(
    output,
    /create-runtime-composition\.ts[\s\S]*runtime-catalogue-relay\.ts[\s\S]*scaffold-authoring-catalogues-storage\.ts/,
  );
});

test("rejects authoring catalogue storage reachability to lane roots through an upward relay", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/composition/authoring/create-authoring-composition.ts":
      "export interface AuthoringComposition { id: string }\n",
    "packages/core/src/composition/extensions/scaffold-authoring-catalogues-storage.ts": [
      'import type { CatalogueStorageUpwardRelay } from "./catalogue-storage-upward-relay";',
      "export type ScaffoldAuthoringCataloguesStorage = CatalogueStorageUpwardRelay;",
    ].join("\n"),
    "packages/core/src/composition/extensions/catalogue-storage-upward-relay.ts": [
      'import type { AuthoringComposition } from "../authoring/create-authoring-composition";',
      "export type CatalogueStorageUpwardRelay = AuthoringComposition;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /authoring-catalogue-storage-does-not-reach-lane-composition-roots/);
  assert.match(
    output,
    /scaffold-authoring-catalogues-storage\.ts[\s\S]*catalogue-storage-upward-relay\.ts[\s\S]*create-authoring-composition\.ts/,
  );
});

test("allows application and authoring composition to derive Core creation inventories", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/blocks/built-in-block-definitions.ts":
      "export const builtInBlockDefinitions = [];\n",
    "packages/core/src/editor/arrangements/layout/model/built-in-layout-definitions.ts":
      "export const builtInLayoutDefinitions = [];\n",
    "packages/core/src/editor/surfaces/model/built-in-surface-variant-definitions.ts":
      "export const builtInSurfaceVariantDefinitions = [];\n",
    "packages/core/src/editor/insertion/core-structural-insert-actions.ts":
      "export const coreStructuralInsertActions = [];\n",
    "packages/core/src/composition/authoring/scaffold-authoring-composition.ts":
      "export const authoringLane = true;\n",
    "packages/core/src/composition/runtime/scaffold-runtime-composition.ts":
      "export const runtimeLane = true;\n",
    "packages/core/src/composition/application/create-scaffold-application.ts": [
      'export { authoringLane } from "../authoring/scaffold-authoring-composition";',
      'export { runtimeLane } from "../runtime/scaffold-runtime-composition";',
      'import { builtInBlockDefinitions } from "../../editor/blocks/built-in-block-definitions";',
      'import { builtInLayoutDefinitions } from "../../editor/arrangements/layout/model/built-in-layout-definitions";',
      'import { builtInSurfaceVariantDefinitions } from "../../editor/surfaces/model/built-in-surface-variant-definitions";',
      "export const applicationDefaults = { builtInBlockDefinitions, builtInLayoutDefinitions, builtInSurfaceVariantDefinitions };",
    ].join("\n"),
    "packages/core/src/composition/authoring/scaffold-authoring-catalogues.ts": [
      'import { coreStructuralInsertActions } from "../../editor/insertion/core-structural-insert-actions";',
      "export const authoringDefaults = coreStructuralInsertActions;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("rejects direct and relayed built-in inventories from migrated creation owners", async (t) => {
  const inventoryFiles = {
    "packages/core/src/editor/insertion/built-in-insert-catalog.ts":
      "export const builtInInsertCatalog = [];\n",
    "packages/core/src/editor/insertion/core-structural-insert-actions.ts":
      "export const coreStructuralInsertActions = [];\n",
    "packages/core/src/editor/blocks/built-in-block-definitions.ts":
      "export const builtInBlockDefinitions = [];\n",
    "packages/core/src/editor/arrangements/layout/model/built-in-layout-definitions.ts":
      "export const builtInLayoutDefinitions = [];\n",
    "packages/core/src/editor/surfaces/model/built-in-surface-variant-definitions.ts":
      "export const builtInSurfaceVariantDefinitions = [];\n",
  };
  const expectedDirectRuleNames = [
    "suggestion-creation-does-not-import-built-in-registries",
    "authoring-creation-ui-does-not-import-built-in-registries",
    "authoring-document-chrome-does-not-reach-legacy-insert-catalog",
    "quiz-authoring-does-not-import-built-in-registries",
    "agent-insertion-does-not-reach-built-in-inventories",
    "agent-insertion-does-not-import-built-in-registries",
  ];
  const expectedRelayRuleNames = [
    "suggestion-creation-does-not-reach-built-in-inventories",
    "authoring-creation-ui-does-not-reach-built-in-inventories",
    "authoring-document-chrome-does-not-reach-legacy-insert-catalog",
    "quiz-authoring-does-not-reach-built-in-inventories",
    "agent-insertion-does-not-reach-built-in-inventories",
  ];
  const directFixtureRoot = await createFixture(t, {
    ...inventoryFiles,
    "packages/core/src/editor/suggestions/slash/SlashCommand.ts":
      'export { builtInBlockDefinitions } from "../../blocks/built-in-block-definitions";\n',
    "packages/core/src/editor/shell/chrome/BlockStrip.tsx":
      'export { builtInSurfaceVariantDefinitions } from "../../surfaces/model/built-in-surface-variant-definitions";\n',
    "packages/core/src/editor/shell/authoring/AuthoringDocumentChrome.tsx":
      'export { builtInInsertCatalog } from "../../insertion/built-in-insert-catalog";\n',
    "packages/core/src/editor/blocks/assessment/quiz/quiz-authoring.ts":
      'export { builtInBlockDefinitions } from "../../built-in-block-definitions";\n',
    "packages/core/src/host/agent/insertion.ts": [
      'export { builtInInsertCatalog } from "../../editor/insertion/built-in-insert-catalog";',
      'export { builtInBlockDefinitions } from "../../editor/blocks/built-in-block-definitions";',
    ].join("\n"),
  });
  const directResult = cruise(directFixtureRoot, "err-long", ["packages/core/src"]);
  const directOutput = `${directResult.stdout}\n${directResult.stderr}`;

  assert.notEqual(directResult.status, 0, directOutput);
  for (const ruleName of expectedDirectRuleNames) {
    assert.match(directOutput, new RegExp(ruleName));
  }
  assert.match(directOutput, /SlashCommand\.ts[\s\S]*built-in-block-definitions\.ts/);
  assert.match(directOutput, /BlockStrip\.tsx[\s\S]*built-in-surface-variant-definitions\.ts/);
  assert.match(directOutput, /AuthoringDocumentChrome\.tsx[\s\S]*built-in-insert-catalog\.ts/);
  assert.match(directOutput, /quiz-authoring\.ts[\s\S]*built-in-block-definitions\.ts/);
  assert.match(directOutput, /host\/agent\/insertion\.ts[\s\S]*built-in-insert-catalog\.ts/);
  assert.match(directOutput, /host\/agent\/insertion\.ts[\s\S]*built-in-block-definitions\.ts/);

  const relayFixtureRoot = await createFixture(t, {
    ...inventoryFiles,
    "packages/core/src/editor/suggestions/empty-row/EmptyInsertionRowExtension.ts":
      'export { suggestionInventory } from "./suggestion-inventory-relay";\n',
    "packages/core/src/editor/suggestions/empty-row/suggestion-inventory-relay.ts":
      'export { coreStructuralInsertActions as suggestionInventory } from "../../insertion/core-structural-insert-actions";\n',
    "packages/core/src/editor/surfaces/authoring/SurfaceTemplatePickerHost.tsx":
      'export { surfaceInventory } from "./surface-inventory-relay";\n',
    "packages/core/src/editor/surfaces/authoring/surface-inventory-relay.ts":
      'export { coreStructuralInsertActions as surfaceInventory } from "../../insertion/core-structural-insert-actions";\n',
    "packages/core/src/editor/shell/authoring/AuthoringDocumentChrome.tsx":
      'export { shellInventory } from "./authoring-document-inventory-relay";\n',
    "packages/core/src/editor/shell/authoring/authoring-document-inventory-relay.ts":
      'export { builtInInsertCatalog as shellInventory } from "../../insertion/built-in-insert-catalog";\n',
    "packages/core/src/editor/blocks/assessment/quiz/quick-actions.ts":
      'export { quizInventory } from "./quiz-inventory-relay";\n',
    "packages/core/src/editor/blocks/assessment/quiz/quiz-inventory-relay.ts":
      'export { coreStructuralInsertActions as quizInventory } from "../../../insertion/core-structural-insert-actions";\n',
    "packages/core/src/host/agent/insertion.ts":
      'export { agentInventory } from "./insertion-inventory-relay";\n',
    "packages/core/src/host/agent/insertion-inventory-relay.ts":
      'export { coreStructuralInsertActions as agentInventory } from "../../editor/insertion/core-structural-insert-actions";\n',
  });
  const relayResult = cruise(relayFixtureRoot, "err-long", ["packages/core/src"]);
  const relayOutput = `${relayResult.stdout}\n${relayResult.stderr}`;

  assert.notEqual(relayResult.status, 0, relayOutput);
  for (const ruleName of expectedRelayRuleNames) {
    assert.match(relayOutput, new RegExp(ruleName));
  }
  assert.match(
    relayOutput,
    /EmptyInsertionRowExtension\.ts[\s\S]*suggestion-inventory-relay\.ts[\s\S]*core-structural-insert-actions\.ts/,
  );
  assert.match(
    relayOutput,
    /SurfaceTemplatePickerHost\.tsx[\s\S]*surface-inventory-relay\.ts[\s\S]*core-structural-insert-actions\.ts/,
  );
  assert.match(
    relayOutput,
    /AuthoringDocumentChrome\.tsx[\s\S]*authoring-document-inventory-relay\.ts[\s\S]*built-in-insert-catalog\.ts/,
  );
  assert.match(
    relayOutput,
    /quick-actions\.ts[\s\S]*quiz-inventory-relay\.ts[\s\S]*core-structural-insert-actions\.ts/,
  );
  assert.match(
    relayOutput,
    /host\/agent\/insertion\.ts[\s\S]*insertion-inventory-relay\.ts[\s\S]*core-structural-insert-actions\.ts/,
  );
});

test("rejects lane composition reachability back into application integration", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/composition/application/create-scaffold-application.ts":
      "export interface ScaffoldApplication { id: string }\n",
    "packages/core/src/composition/authoring/create-authoring-composition.ts": [
      'import type { ScaffoldApplication } from "../application/create-scaffold-application";',
      "export type AuthoringCompositionLeak = ScaffoldApplication;",
    ].join("\n"),
    "packages/core/src/composition/runtime/create-runtime-composition.ts": [
      'import type { RuntimeIntermediate } from "./runtime-intermediate";',
      "export type RuntimeCompositionLeak = RuntimeIntermediate;",
    ].join("\n"),
    "packages/core/src/composition/runtime/runtime-intermediate.ts": [
      'import type { ScaffoldApplication } from "../application/create-scaffold-application";',
      "export type RuntimeIntermediate = ScaffoldApplication;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /lane-composition-roots-do-not-reach-application-integration/);
});

test("reports named neutral owner and leaf-to-composition inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/core/src/document/model/document-model.ts": [
      'import type { ReactFixtureType } from "react";',
      'import type { AuthoringDocumentLeak } from "../authoring/authoring-document";',
      "export type DocumentModelLeak = ReactFixtureType | AuthoringDocumentLeak;",
    ].join("\n"),
    "packages/core/src/document/authoring/authoring-document.ts":
      "export interface AuthoringDocumentLeak { id: string }\n",
    "packages/core/src/composition/model/create-document-composition.ts": [
      'import type { CompositionLeak } from "./composition-leak";',
      "export type NeutralCompositionLeak = CompositionLeak;",
    ].join("\n"),
    "packages/core/src/composition/model/composition-leak.ts": [
      'import type { ShellLeak } from "../../editor/shell/shell-leak";',
      "export type CompositionLeak = ShellLeak;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/grid/model/grid-model.ts": [
      'import type { RuntimeLeak } from "../runtime/runtime-grid";',
      "export type GridModelLeak = RuntimeLeak;",
    ].join("\n"),
    "packages/core/src/editor/arrangements/grid/runtime/runtime-grid.ts":
      "export interface RuntimeLeak { id: string }\n",
    "packages/core/src/editor/arrangements/layout/model/layout-helper.ts": [
      'import type { ShellLeak } from "../../../shell/shell-leak";',
      "export type LayoutModelLeak = ShellLeak;",
    ].join("\n"),
    "packages/core/src/editor/frame/model/frame-model.ts": [
      'import type { ShellLeak } from "../../shell/shell-leak";',
      "export type FrameModelLeak = ShellLeak;",
    ].join("\n"),
    "packages/core/src/editor/movement/model/drag-model.ts": [
      'import "./drag-model.css";',
      'import type { AuthoringComposition } from "../../../composition/authoring/create-authoring-composition";',
      "export type DragModelLeak = AuthoringComposition;",
    ].join("\n"),
    "packages/core/src/editor/movement/model/drag-model.css":
      ".drag-model-leak { display: block; }\n",
    "packages/core/src/editor/selection/selection-facts.ts": [
      'import type { ShellLeak } from "../shell/shell-leak";',
      "export type SelectionOwnerLeak = ShellLeak;",
    ].join("\n"),
    "packages/core/src/editor/blocks/block-registry.ts": [
      'import type { ShellLeak } from "../shell/shell-leak";',
      "export type BlockConstructionLeak = ShellLeak;",
    ].join("\n"),
    "packages/core/src/editor/shell/shell-leak.ts": "export interface ShellLeak { id: string }\n",
    "packages/core/src/editor/rich-text/model/composition-backedge.ts": [
      'import type { RuntimeComposition } from "../../../composition/runtime/create-runtime-composition";',
      "export type CompositionBackedge = RuntimeComposition;",
    ].join("\n"),
    "packages/core/src/composition/authoring/create-authoring-composition.ts":
      "export interface AuthoringComposition { id: string }\n",
    "packages/core/src/composition/runtime/create-runtime-composition.ts":
      "export interface RuntimeComposition { id: string }\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /classified-neutral-owners-do-not-import-react-or-css/);
  assert.match(output, /document-model-does-not-reach-higher-owners/);
  assert.match(output, /neutral-composition-does-not-reach-lane-or-shell-owners/);
  assert.match(output, /grid-model-does-not-reach-higher-owners/);
  assert.match(output, /layout-model-does-not-reach-higher-owners/);
  assert.match(output, /frame-model-does-not-reach-higher-owners/);
  assert.match(output, /movement-model-does-not-reach-higher-owners/);
  assert.match(output, /neutral-selection-does-not-reach-authoring-policy/);
  assert.match(output, /block-construction-does-not-reach-higher-owners/);
  assert.match(output, /core-leaves-do-not-reach-lane-composition-roots/);
});

test("protects shared Presentation and Learner Interaction models below both lanes", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/core/src/presentation/model/index.ts":
      "export interface VisualProgram { id: string }\n",
    "packages/core/src/learner-interaction/model/index.ts":
      "export interface InteractionProgram { id: string }\n",
    "packages/core/src/editor/presentation/model/presentation-authoring-commands.ts": [
      'import type { VisualProgram } from "../../../presentation/model/index";',
      "export type AuthoringVisualProgram = VisualProgram;",
    ].join("\n"),
    "packages/core/src/editor/learner-interaction/model/learner-interaction-authoring-commands.ts":
      [
        'import type { InteractionProgram } from "../../../learner-interaction/model/index";',
        "export type AuthoringInteractionProgram = InteractionProgram;",
      ].join("\n"),
    "packages/core/src/runtime/presentation/consumer.ts": [
      'import type { VisualProgram } from "../../presentation/model/index";',
      "export type RuntimeVisualProgram = VisualProgram;",
    ].join("\n"),
    "packages/core/src/runtime/learner-interaction/consumer.ts": [
      'import type { InteractionProgram } from "../../learner-interaction/model/index";',
      "export type RuntimeInteractionProgram = InteractionProgram;",
    ].join("\n"),
  });

  const allowed = cruise(fixtureRoot, "json", ["packages/core/src"]);
  assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);
  const allowedGraph = JSON.parse(allowed.stdout);
  assert.deepEqual(allowedGraph.summary.violations, []);

  await writeFile(
    path.join(fixtureRoot, "packages/core/src/presentation/model/index.ts"),
    [
      'import type { ReactFixtureType } from "react";',
      'import type { AuthoringVisualProgram } from "../../editor/presentation/model/presentation-authoring-commands";',
      'import type { RuntimeVisualProgram } from "../../runtime/presentation/consumer";',
      "export type VisualProgram = ReactFixtureType | AuthoringVisualProgram | RuntimeVisualProgram;",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/learner-interaction/model/index.ts"),
    [
      'import type { ReactFixtureType } from "react";',
      'import type { AuthoringInteractionProgram } from "../../editor/learner-interaction/model/learner-interaction-authoring-commands";',
      'import type { RuntimeInteractionProgram } from "../../runtime/learner-interaction/consumer";',
      "export type InteractionProgram = ReactFixtureType | AuthoringInteractionProgram | RuntimeInteractionProgram;",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(
      fixtureRoot,
      "packages/core/src/editor/presentation/model/presentation-authoring-commands.ts",
    ),
    [
      'import type { VisualProgram } from "../../../presentation/model/index";',
      "export type AuthoringVisualProgram = VisualProgram;",
      'export { runtimeVisual } from "../../../runtime/presentation/implementation";',
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(
      fixtureRoot,
      "packages/core/src/editor/learner-interaction/model/learner-interaction-authoring-commands.ts",
    ),
    [
      'import type { InteractionProgram } from "../../../learner-interaction/model/index";',
      "export type AuthoringInteractionProgram = InteractionProgram;",
      'export { runtimeInteraction } from "../../../runtime/learner-interaction/implementation";',
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/runtime/presentation/implementation.ts"),
    "export const runtimeVisual = true;\n",
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/runtime/learner-interaction/implementation.ts"),
    "export const runtimeInteraction = true;\n",
    "utf8",
  );

  const rejected = cruise(fixtureRoot, "json", ["packages/core/src"]);
  assert.equal(rejected.status, 0, rejected.stderr || rejected.stdout);
  const rejectedGraph = JSON.parse(rejected.stdout);
  const violations = rejectedGraph.summary.violations;
  const expectedViolations = [
    {
      ruleName: "classified-neutral-owners-do-not-import-react-or-css",
      from: "packages/core/src/presentation/model/index.ts",
      to: "node_modules/react/index.js",
    },
    {
      ruleName: "classified-neutral-owners-do-not-import-react-or-css",
      from: "packages/core/src/learner-interaction/model/index.ts",
      to: "node_modules/react/index.js",
    },
    {
      ruleName: "presentation-model-does-not-reach-higher-owners",
      from: "packages/core/src/presentation/model/index.ts",
      to: "packages/core/src/editor/presentation/model/presentation-authoring-commands.ts",
    },
    {
      ruleName: "presentation-model-does-not-reach-higher-owners",
      from: "packages/core/src/presentation/model/index.ts",
      to: "packages/core/src/runtime/presentation/consumer.ts",
    },
    {
      ruleName: "learner-interaction-model-does-not-reach-higher-owners",
      from: "packages/core/src/learner-interaction/model/index.ts",
      to: "packages/core/src/editor/learner-interaction/model/learner-interaction-authoring-commands.ts",
    },
    {
      ruleName: "learner-interaction-model-does-not-reach-higher-owners",
      from: "packages/core/src/learner-interaction/model/index.ts",
      to: "packages/core/src/runtime/learner-interaction/consumer.ts",
    },
    {
      ruleName: "authoring-does-not-import-runtime-except-preview",
      from: "packages/core/src/editor/presentation/model/presentation-authoring-commands.ts",
      to: "packages/core/src/runtime/presentation/implementation.ts",
    },
    {
      ruleName: "authoring-does-not-import-runtime-except-preview",
      from: "packages/core/src/editor/learner-interaction/model/learner-interaction-authoring-commands.ts",
      to: "packages/core/src/runtime/learner-interaction/implementation.ts",
    },
  ];

  for (const expected of expectedViolations) {
    assert.ok(
      violations.some(
        (violation) =>
          violation.rule.name === expected.ruleName &&
          violation.from === expected.from &&
          violation.to === expected.to,
      ),
      `Missing exact dependency violation ${JSON.stringify(expected)}.\nActual violations:\n${JSON.stringify(
        violations.map(({ rule, from, to }) => ({ ruleName: rule.name, from, to })),
        null,
        2,
      )}`,
    );
  }

  const presentationModel = rejectedGraph.modules.find(
    ({ source }) => source === "packages/core/src/presentation/model/index.ts",
  );
  assert.ok(presentationModel);
  const typeOnlyBackEdge = presentationModel.dependencies.find(
    ({ resolved }) => resolved === "packages/core/src/runtime/presentation/consumer.ts",
  );
  assert.ok(typeOnlyBackEdge?.dependencyTypes.includes("type-only"));
});

test("protects neutral Scene model below both authoring and runtime lanes", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "packages/contracts/src/index.ts": "export interface PortableSceneV1 { id: string }\n",
    "packages/core/src/presentation/model/presentation-playback-position.ts":
      "export interface PresentationPlaybackPosition { timeMs: number }\n",
    "packages/core/src/document/model/identity/stable-ids.ts":
      'export const createEmbeddedDataId = () => "id0000000001";\n',
    "packages/core/src/scene/model/index.ts": [
      'import type { PortableSceneV1 } from "@scaffold/contracts";',
      'import type { PresentationPlaybackPosition } from "../../presentation/model/presentation-playback-position";',
      'import { createEmbeddedDataId } from "../../document/model/identity/stable-ids";',
      "export const sceneModelId = createEmbeddedDataId;",
      "export type SceneProgram = PortableSceneV1 & PresentationPlaybackPosition;",
    ].join("\n"),
    "packages/core/src/editor/scene/authoring-commands.ts": [
      'import type { SceneProgram } from "../../scene/model/index";',
      "export type AuthoringSceneProgram = SceneProgram;",
    ].join("\n"),
    "packages/core/src/runtime/scene/consumer.ts": [
      'import type { SceneProgram } from "../../scene/model/index";',
      "export type RuntimeSceneProgram = SceneProgram;",
    ].join("\n"),
  });

  const allowed = cruise(fixtureRoot, "json", ["packages/contracts/src", "packages/core/src"]);
  assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);
  const allowedGraph = JSON.parse(allowed.stdout);
  assert.deepEqual(allowedGraph.summary.violations, []);

  await writeFile(
    path.join(fixtureRoot, "packages/core/src/scene/model/scene.css"),
    ".scene-model-leak { display: block; }\n",
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/scene/model/index.ts"),
    [
      'import type { ReactFixtureType } from "react";',
      'import "./scene.css";',
      'import type { AuthoringSceneProgram } from "../../editor/scene/authoring-commands";',
      'import type { RuntimeSceneProgram } from "../../runtime/scene/consumer";',
      "export type SceneProgram = ReactFixtureType | AuthoringSceneProgram | RuntimeSceneProgram;",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/editor/scene/authoring-commands.ts"),
    [
      'import type { SceneProgram } from "../../scene/model/index";',
      "export type AuthoringSceneProgram = SceneProgram;",
      'export { runtimeScene } from "../../runtime/scene/implementation";',
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(fixtureRoot, "packages/core/src/runtime/scene/implementation.ts"),
    "export const runtimeScene = true;\n",
    "utf8",
  );

  const rejected = cruise(fixtureRoot, "json", ["packages/contracts/src", "packages/core/src"]);
  assert.equal(rejected.status, 0, rejected.stderr || rejected.stdout);
  const rejectedGraph = JSON.parse(rejected.stdout);
  const violations = rejectedGraph.summary.violations;
  const expectedViolations = [
    {
      ruleName: "classified-neutral-owners-do-not-import-react-or-css",
      from: "packages/core/src/scene/model/index.ts",
      to: "node_modules/react/index.js",
    },
    {
      ruleName: "classified-neutral-owners-do-not-import-react-or-css",
      from: "packages/core/src/scene/model/index.ts",
      to: "packages/core/src/scene/model/scene.css",
    },
    {
      ruleName: "scene-model-does-not-reach-higher-owners",
      from: "packages/core/src/scene/model/index.ts",
      to: "packages/core/src/editor/scene/authoring-commands.ts",
    },
    {
      ruleName: "scene-model-does-not-reach-higher-owners",
      from: "packages/core/src/scene/model/index.ts",
      to: "packages/core/src/runtime/scene/consumer.ts",
    },
    {
      ruleName: "authoring-does-not-import-runtime-except-preview",
      from: "packages/core/src/editor/scene/authoring-commands.ts",
      to: "packages/core/src/runtime/scene/implementation.ts",
    },
  ];

  for (const expected of expectedViolations) {
    assert.ok(
      violations.some(
        (violation) =>
          violation.rule.name === expected.ruleName &&
          violation.from === expected.from &&
          violation.to === expected.to,
      ),
      `Missing exact dependency violation ${JSON.stringify(expected)}.\nActual violations:\n${JSON.stringify(
        violations.map(({ rule, from, to }) => ({ ruleName: rule.name, from, to })),
        null,
        2,
      )}`,
    );
  }
});

test("allows target adapters to consume the framework-neutral kernel and vanilla store", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/react/package.json": JSON.stringify({
      name: "react",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/react/index.js": "export interface ReactFixtureType { id: string }\n",
    "node_modules/zustand/package.json": JSON.stringify({
      name: "zustand",
      type: "module",
      exports: { ".": "./index.js", "./vanilla": "./vanilla.js" },
    }),
    "node_modules/zustand/index.js": "export interface ReactStoreFixture { id: string }\n",
    "node_modules/zustand/vanilla.js": "export interface VanillaStoreFixture { id: string }\n",
    "packages/core/src/editor/interactions/targets/model/owner.ts":
      "export interface TargetModel { id: string }\n",
    "packages/core/src/editor/interactions/targets/engine/engine.ts": [
      'import type { TargetModel } from "../model/owner";',
      "export type TargetEngine = TargetModel;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/facade/interaction-store.ts": [
      'import type { VanillaStoreFixture } from "zustand/vanilla";',
      'import type { TargetEngine } from "../engine/engine";',
      'import type { TargetModel } from "../model/owner";',
      "export type InteractionStore = VanillaStoreFixture | TargetEngine | TargetModel;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/facade/interaction-provider.tsx": [
      'import type { ReactFixtureType } from "react";',
      'import type { ReactStoreFixture } from "zustand";',
      'import type { InteractionStore } from "./interaction-store";',
      "export type InteractionProvider = ReactFixtureType | ReactStoreFixture | InteractionStore;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/prosemirror/projection.ts": [
      'import type { TargetEngine } from "../engine/engine";',
      'import type { InteractionStore } from "../facade/interaction-store";',
      "export type ProseMirrorProjection = TargetEngine | InteractionStore;",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("reports interaction kernel, store, and provider ownership inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@tiptap/pm/package.json": JSON.stringify({
      name: "@tiptap/pm",
      type: "module",
      exports: { "./state": "./state.js" },
    }),
    "node_modules/@tiptap/pm/state.js": "export interface ProseMirrorStateFixture { id: string }\n",
    "packages/core/src/editor/interactions/targets/model/owner.ts": [
      'import type { TargetEngine } from "../engine/engine";',
      'import type { BlockPolicy } from "../../../blocks/future/alpha/policy";',
      "export type TargetModelLeak = TargetEngine | BlockPolicy;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/engine/engine.ts": [
      'import type { TargetModelLeak } from "../model/owner";',
      'import type { InteractionProvider } from "../facade/interaction-provider";',
      "export type TargetEngine = TargetModelLeak | InteractionProvider;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/facade/interaction-store.ts": [
      'import type { ProseMirrorStateFixture } from "@tiptap/pm/state";',
      "export type InteractionStoreLeak = ProseMirrorStateFixture;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/facade/interaction-provider.tsx": [
      'import type { ProseMirrorAdapter } from "../prosemirror/adapter";',
      "export type InteractionProvider = ProseMirrorAdapter;",
    ].join("\n"),
    "packages/core/src/editor/interactions/targets/prosemirror/adapter.ts":
      "export interface ProseMirrorAdapter { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/policy.ts":
      "export interface BlockPolicy { id: string }\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /interaction-target-model-does-not-reach-engine-adapters-or-feature-policy/);
  assert.match(output, /interaction-target-engine-does-not-reach-adapters-or-feature-policy/);
  assert.match(output, /interaction-store-remains-framework-neutral/);
  assert.match(output, /interaction-provider-does-not-reach-prosemirror-or-feature-policy/);
});

test("distinguishes low-level floating infrastructure from higher coordinators", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/interactions/targets/model/target.ts":
      "export interface TargetModel { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/alpha-definition.ts":
      "export interface AlphaDefinition { id: string }\n",
    "packages/core/src/editor/interactions/floating/floating-coordinator.ts": [
      'import type { TargetModel } from "../targets/model/target";',
      'import type { AlphaDefinition } from "../../blocks/future/alpha/alpha-definition";',
      "export type FloatingCoordinator = TargetModel | AlphaDefinition;",
    ].join("\n"),
    "packages/core/src/editor/interactions/floating/floating-anchor.ts": [
      'import type { ShellPolicy } from "../../shell/private-policy";',
      "export type FloatingAnchorLeak = ShellPolicy;",
    ].join("\n"),
    "packages/core/src/editor/interactions/bubble/bubble-anchor.ts": [
      'import type { BlockAuthoringState } from "../../blocks/future/alpha/authoring-state";',
      "export type BubbleAnchorLeak = BlockAuthoringState;",
    ].join("\n"),
    "packages/core/src/ui/overlays/portal-host-context.tsx": [
      'import type { ShellPolicy } from "../../editor/shell/private-policy";',
      "export type PortalHostLeak = ShellPolicy;",
    ].join("\n"),
    "packages/core/src/editor/shell/private-policy.ts":
      "export interface ShellPolicy { id: string }\n",
    "packages/core/src/editor/blocks/future/alpha/authoring-state.ts":
      "export interface BlockAuthoringState { id: string }\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /low-level-floating-infrastructure-does-not-reach-shell-or-feature-policy/);
  assert.doesNotMatch(output, /floating-coordinator\.ts/);
});

test("allows semantic Frame and Drag seams and reports private-state and insertion inversions", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/editor/interactions/gesture/gesture.ts":
      "export interface GestureSeam { id: string }\n",
    "packages/core/src/editor/interactions/targets/model/target.ts":
      "export interface TargetSeam { id: string }\n",
    "packages/core/src/editor/frame/authoring/frame-coordinator.ts": [
      'import type { GestureSeam } from "../../interactions/gesture/gesture";',
      'import type { TargetSeam } from "../../interactions/targets/model/target";',
      "export type FrameCoordinator = GestureSeam | TargetSeam;",
    ].join("\n"),
    "packages/core/src/editor/movement/view/drag-coordinator.ts": [
      'import type { GestureSeam } from "../../interactions/gesture/gesture";',
      'import type { TargetSeam } from "../../interactions/targets/model/target";',
      "export type DragCoordinator = GestureSeam | TargetSeam;",
    ].join("\n"),
    "packages/core/src/editor/frame/authoring/resize/private-resize-state.ts": [
      'import type { DragTransientState } from "../../../movement/view/private-drag-state";',
      "export type FrameDragLeak = DragTransientState;",
    ].join("\n"),
    "packages/core/src/editor/movement/view/private-drag-state.ts": [
      'import type { PrivateResizeState } from "../../frame/authoring/resize/private-resize-state";',
      "export interface DragTransientState { id: string }",
      "export type DragFrameLeak = PrivateResizeState;",
    ].join("\n"),
    "packages/core/src/editor/insertion/insert-catalog.ts": [
      'import type { InsertionLeak } from "./insertion-leak";',
      "export type InsertCatalogLeak = InsertionLeak;",
    ].join("\n"),
    "packages/core/src/editor/insertion/insertion-leak.ts": [
      'import type { ShellLeak } from "../shell/shell-leak";',
      'import type { RuntimeLane } from "../blocks/runtime-block-extensions";',
      "export type InsertionLeak = ShellLeak | RuntimeLane;",
    ].join("\n"),
    "packages/core/src/editor/shell/shell-leak.ts": "export interface ShellLeak { id: string }\n",
    "packages/core/src/editor/blocks/runtime-block-extensions.ts":
      "export interface RuntimeLane { id: string }\n",
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /frame-authoring-does-not-reach-movement-view-state/);
  assert.match(output, /movement-view-does-not-reach-frame-authoring-state/);
  assert.match(output, /insertion-does-not-reach-shell-runtime-or-lane-construction/);
  assert.doesNotMatch(output, /frame-coordinator\.ts/);
  assert.doesNotMatch(output, /drag-coordinator\.ts/);
});

test("allows Radix wrappers and reports direct Radix imports elsewhere in Core", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@radix-ui/react-dialog/package.json": JSON.stringify({
      name: "@radix-ui/react-dialog",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@radix-ui/react-dialog/index.js": "export const DialogRoot = true;\n",
    "packages/core/src/ui/components/Dialog.tsx": [
      'import { DialogRoot } from "@radix-ui/react-dialog";',
      "export const Dialog = DialogRoot;",
    ].join("\n"),
    "packages/core/src/editor/blocks/future/alpha/alpha-view.tsx":
      'export { DialogRoot } from "@radix-ui/react-dialog";\n',
    "packages/core/src/editor/arrangements/layout/authoring/layout-view.tsx":
      'import "@radix-ui/react-dialog";\n',
    "packages/core/src/editor/shell/direct-radix.tsx": [
      'void import("@radix-ui/react-dialog");',
      "export const directRadix = true;",
    ].join("\n"),
  });

  const wrapperResult = cruise(fixtureRoot, "err-long", [
    "packages/core/src/ui/components/Dialog.tsx",
  ]);
  assert.equal(wrapperResult.status, 0, wrapperResult.stderr || wrapperResult.stdout);

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /radix-is-owned-by-core-ui-components/);
  assert.match(output, /alpha-view\.tsx/);
  assert.match(output, /layout-view\.tsx/);
  assert.match(output, /direct-radix\.tsx/);
});

test("reports an unresolved supported internal import with the native rule", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/consumer.ts": 'import "./missing";\n',
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(`${result.stdout}\n${result.stderr}`, /no-unresolved-internal-dependencies/);
});

test("reports an unsupported private Core subpath with the native rule", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "apps/playground/src/consumer.ts": 'import "@scaffold/core/private";\n',
  });

  const result = cruise(fixtureRoot, "err-long", ["apps/playground/src"]);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(`${result.stdout}\n${result.stderr}`, /no-unresolved-internal-dependencies/);
});

test("reports an executable cycle with the native runtime-cycle rule", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/a.ts": 'import { b } from "./b";\nexport const a = b;\n',
    "packages/core/src/b.ts": 'import { a } from "./a";\nexport const b = a;\n',
  });

  const result = cruise(fixtureRoot, "err-long", ["packages/core/src"]);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(`${result.stdout}\n${result.stderr}`, /no-circular-at-runtime/);
});

test("allows a pure type-only cycle while retaining its graph edges", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/a.ts": ['import type { B } from "./b";', "export interface A { b: B }"].join(
      "\n",
    ),
    "packages/core/src/b.ts": ['import type { A } from "./a";', "export interface B { a: A }"].join(
      "\n",
    ),
  });

  const result = cruise(fixtureRoot, "json", ["packages/core/src"]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const graph = JSON.parse(result.stdout);
  const typeEdges = graph.modules.flatMap(({ dependencies }) => dependencies);
  assert.equal(typeEdges.length, 2);
  assert.ok(typeEdges.every(({ dependencyTypes }) => dependencyTypes.includes("type-only")));
});

test("uses the native known-violation identity only inside a disposable fixture", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/known.ts": 'import "./missing";\n',
  });
  const baselinePath = path.join(fixtureRoot, "known-violations.json");
  const inputs = ["packages/core/src"];

  const baselineResult = cruise(fixtureRoot, "baseline", inputs, ["--output-to", baselinePath]);
  assert.equal(baselineResult.status, 0, baselineResult.stderr || baselineResult.stdout);

  const baseline = JSON.parse(await readFile(baselinePath, "utf8"));
  assert.deepEqual(baseline, [
    {
      type: "dependency",
      from: "packages/core/src/known.ts",
      to: "./missing",
      unresolvedTo: "./missing",
      dependencyTypes: ["unknown"],
      rule: {
        severity: "error",
        name: "no-unresolved-internal-dependencies",
      },
    },
  ]);

  const ignoredResult = cruise(fixtureRoot, "err-long", inputs, ["--ignore-known", baselinePath]);
  const ignoredOutput = `${ignoredResult.stdout}\n${ignoredResult.stderr}`;
  assert.equal(ignoredResult.status, 0, ignoredOutput);
  assert.match(ignoredOutput, /no dependency violations found/);
  assert.match(ignoredOutput, /1 known violations ignored/);

  await writeFile(
    path.join(fixtureRoot, "packages/core/src/new.ts"),
    'import "./another-missing";\n',
    "utf8",
  );
  const unmatchedResult = cruise(fixtureRoot, "err-long", inputs, ["--ignore-known", baselinePath]);
  const unmatchedOutput = `${unmatchedResult.stdout}\n${unmatchedResult.stderr}`;
  assert.equal(unmatchedResult.status, 1, unmatchedOutput);
  assert.match(unmatchedOutput, /no-unresolved-internal-dependencies/);
  assert.match(unmatchedOutput, /packages\/core\/src\/new\.ts/);
  assert.match(unmatchedOutput, /1 known violations ignored/);

  await rm(path.join(fixtureRoot, "packages/core/src/new.ts"));
  const exposedResult = cruise(fixtureRoot, "err-long", inputs, [
    "--ignore-known",
    baselinePath,
    "--no-ignore-known",
  ]);
  const exposedOutput = `${exposedResult.stdout}\n${exposedResult.stderr}`;
  assert.equal(exposedResult.status, 1, exposedOutput);
  assert.match(exposedOutput, /no-unresolved-internal-dependencies/);
  assert.match(exposedOutput, /packages\/core\/src\/known\.ts/);

  await rm(baselinePath);
  await assert.rejects(access(baselinePath));
});

test("reports private product, entitlement, billing, and deleted product-access imports in public code", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "node_modules/@scaffold/plus/package.json": JSON.stringify({
      name: "@scaffold/plus",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@scaffold/plus/index.js": "export const plus = true;\n",
    "node_modules/@scaffold/backend/package.json": JSON.stringify({
      name: "@scaffold/backend",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@scaffold/backend/index.js": "export const backend = true;\n",
    "node_modules/@openfga/sdk/package.json": JSON.stringify({
      name: "@openfga/sdk",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/@openfga/sdk/index.js": "export const OpenFgaClient = class {};\n",
    "node_modules/effect/package.json": JSON.stringify({
      name: "effect",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/effect/index.js": "export const Effect = {};\n",
    "node_modules/stripe/package.json": JSON.stringify({
      name: "stripe",
      type: "module",
      exports: "./index.js",
    }),
    "node_modules/stripe/index.js": "export default class Stripe {}\n",
    "packages/core/src/host/contracts/product-access.ts":
      "export interface LegacyAccess { allowed: boolean }\n",
    "packages/core/src/plus-leak.ts": [
      'import { plus } from "@scaffold/plus";',
      'import type { LegacyAccess } from "./host/contracts/product-access";',
      "export const plusLeak: LegacyAccess | boolean = plus;",
    ].join("\n"),
    "packages/contracts/src/entitlement-leak.ts": [
      'import { OpenFgaClient } from "@openfga/sdk";',
      'import { Effect } from "effect";',
      "export const entitlementLeak = [OpenFgaClient, Effect];",
    ].join("\n"),
    "apps/playground/src/billing-leak.ts": [
      'import Stripe from "stripe";',
      'import { backend } from "@scaffold/backend";',
      "export const billingLeak = [Stripe, backend];",
    ].join("\n"),
  });

  const result = cruise(fixtureRoot, "err-long", [
    "packages/contracts/src",
    "packages/core/src",
    "apps/playground/src",
  ]);
  const output = `${result.stdout}\n${result.stderr}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /public-code-does-not-import-private-product-or-backend/);
  assert.match(output, /packages\/core\/src\/plus-leak\.ts/);
  assert.match(output, /packages\/core\/src\/host\/contracts\/product-access\.ts/);
  assert.match(output, /packages\/contracts\/src\/entitlement-leak\.ts/);
  assert.match(output, /apps\/playground\/src\/billing-leak\.ts/);
});

test("production imports retain forbidden test targets while tests can use production and fixtures", async (t) => {
  const fixtureRoot = await createFixture(t, {
    "packages/core/src/value.ts": "export const value = true;\n",
    "packages/core/src/tests/consumer.test.ts": [
      'import { value } from "@/value";',
      'import { fixture } from "@/fixtures/value";',
      "export const result = value && fixture;",
    ].join("\n"),
    "packages/core/src/fixtures/value.ts": "export const fixture = true;\n",
    "packages/core/src/value.browser.test.ts": "export interface TestValue { id: string }\n",
    "packages/core/src/testing/support.ts": [
      'export { value } from "@/value";',
      'export { fixture } from "@/fixtures/value";',
    ].join("\n"),
  });

  const inputs = ["packages/core/src"];
  const allowed = cruise(fixtureRoot, "json", inputs);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(JSON.parse(allowed.stdout).summary.violations, []);

  const importer = "packages/core/src/production.ts";
  await writeFile(
    path.join(fixtureRoot, importer),
    [
      'export { fixture } from "@/fixtures/value";',
      'export type { TestValue } from "./value.browser.test";',
      'void import("@/testing/support");',
    ].join("\n"),
  );

  const rejected = cruise(fixtureRoot, "json", inputs);
  assert.equal(rejected.status, 0, rejected.stderr);
  const { modules, summary } = JSON.parse(rejected.stdout);
  assert.deepEqual(summary.violations.map(({ rule, from, to }) => [rule.name, from, to]).sort(), [
    ["production-does-not-import-tests", importer, "packages/core/src/fixtures/value.ts"],
    ["production-does-not-import-tests", importer, "packages/core/src/testing/support.ts"],
    ["production-does-not-import-tests", importer, "packages/core/src/value.browser.test.ts"],
  ]);
  const { dependencies } = modules.find(({ source }) => source === importer);
  assert.ok(dependencies.some(({ dependencyTypes }) => dependencyTypes.includes("export")));
  assert.ok(dependencies.some(({ dependencyTypes }) => dependencyTypes.includes("type-only")));
  assert.ok(dependencies.some(({ dynamic }) => dynamic));
});

test("blocks transitive grading and host implementations in Core and private content in learner roots", async (t) => {
  const privateAssessment = "editor/blocks/assessment/shared/model/private-assessment-attrs";
  const fixtureRoot = await createFixture(t, {
    "packages/contracts/src/index.ts": "export interface Contract { id: string }\n",
    "packages/contracts/src/internal.ts": "export interface Internal { id: string }\n",
    "packages/grading/src/index.ts": "export const grade = true;\n",
    "packages/core/src/entrypoints/ports.ts": "export interface LearnerPort { id: string }\n",
    "packages/core/src/entrypoints/format.ts": 'export type { Draft } from "@/authoring/draft";\n',
    "packages/core/src/authoring/draft.ts": "export interface Draft { id: string }\n",
    "packages/core/src/runtime/consumer.ts": 'export type { Key } from "@/neutral-relay";\n',
    "packages/core/src/neutral-relay.ts": `export type { Key } from "@/${privateAssessment}";\n`,
    "packages/core/src/editor/blocks/assessment/shared/nodes/feedback-runtime.tsx": `export type { Key } from "@/${privateAssessment}";\n`,
    [`packages/core/src/${privateAssessment}.ts`]: "export interface Key { id: string }\n",
    "packages/core/src/forbidden.ts": [
      'import "./host-relay";',
      'export type { Internal } from "../../contracts/src/internal";',
    ].join("\n"),
    "packages/core/src/host-relay.ts": [
      'export { grade } from "@scaffold/grading";',
      'void import("../../../apps/playground/src/host");',
    ].join("\n"),
    "apps/playground/src/host.ts": 'export { grade } from "@scaffold/grading";\n',
    "adapters/xblock/frontend/src/student-entry.ts": 'void import("./student-relay");\n',
    "adapters/xblock/frontend/src/student-relay.ts":
      'export { persist } from "./inner/artifact-persistence-port";\n',
    "adapters/xblock/frontend/src/inner/artifact-persistence-port.ts": [
      'import type { LearnerPort } from "@scaffold/core/ports";',
      "export const persist = (port: LearnerPort) => port.id;",
    ].join("\n"),
  });

  const allowed = cruise(fixtureRoot, "err-long", [
    "apps/playground/src",
    "adapters/xblock/frontend/src/inner/artifact-persistence-port.ts",
  ]);
  assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);

  const rejected = cruise(fixtureRoot, "json", ["packages", "apps", "adapters"]);
  assert.equal(rejected.status, 0, rejected.stderr);
  const { summary } = JSON.parse(rejected.stdout);
  const hasViolation = (name, from, to) =>
    summary.violations.some(
      (entry) => entry.rule.name === name && entry.from === from && entry.to === to,
    );
  assert.ok(
    hasViolation(
      "core-does-not-reach-grading-or-host-implementations",
      "packages/core/src/forbidden.ts",
      "packages/grading/src/index.ts",
    ),
  );
  assert.ok(
    hasViolation(
      "core-does-not-reach-grading-or-host-implementations",
      "packages/core/src/forbidden.ts",
      "apps/playground/src/host.ts",
    ),
  );
  assert.ok(
    hasViolation(
      "core-and-grading-use-contracts-public-entrypoint",
      "packages/core/src/forbidden.ts",
      "packages/contracts/src/internal.ts",
    ),
  );
  assert.ok(
    hasViolation(
      "runtime-does-not-reach-private-assessment-attributes",
      "packages/core/src/runtime/consumer.ts",
      `packages/core/src/${privateAssessment}.ts`,
    ),
  );
  assert.ok(
    hasViolation(
      "runtime-does-not-reach-private-assessment-attributes",
      "packages/core/src/editor/blocks/assessment/shared/nodes/feedback-runtime.tsx",
      `packages/core/src/${privateAssessment}.ts`,
    ),
  );
  assert.ok(
    hasViolation(
      "adapter-learner-entrypoints-do-not-reach-private-content",
      "adapters/xblock/frontend/src/student-entry.ts",
      "adapters/xblock/frontend/src/inner/artifact-persistence-port.ts",
    ),
  );
  assert.ok(
    hasViolation(
      "format-entrypoint-does-not-reach-authoring",
      "packages/core/src/entrypoints/format.ts",
      "packages/core/src/authoring/draft.ts",
    ),
  );
});

test("requires independent composition, rendering, assessment, and playback paths", async (t) => {
  const application = "packages/core/src/composition/application/create-scaffold-application.ts";
  const host = "packages/core/src/runtime/app/ContentRuntimeHost.tsx";
  const session = "packages/core/src/runtime/presentation/presentation-playback-session.ts";
  const requiredPage = 'export { page } from "@/runtime/players/page/PagePlayer";';
  const requiredAssessment =
    'export { assessment } from "@/runtime/assessment/AssessmentRuntimeProvider";';
  const requiredClock = 'void import("./presentation-playback-machine");';
  const authoringImport = 'import "@/composition/authoring/scaffold-authoring-composition";';
  const otherHostImports = [
    'void import("@/runtime/players/slideshow/SlideshowPlayer");',
    'export { renderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";',
  ].join("\n");
  const publicRuntime = "packages/core/src/entrypoints/runtime.ts";
  const extensions = "packages/core/src/entrypoints/extensions.ts";
  const factory = "packages/core/src/composition/runtime/create-runtime-composition.ts";
  const assessmentProvider = "packages/core/src/runtime/assessment/AssessmentRuntimeProvider.tsx";
  const renderer = "packages/core/src/runtime/renderer/CourseDocumentRuntimeRenderer.tsx";
  const baseExtensions = "packages/core/src/composition/model/create-document-composition.ts";
  const surfaceExtension =
    "packages/core/src/editor/surfaces/runtime/nodes/surface-runtime-node.tsx";
  const moodleOuter = "adapters/moodle/frontend/src/moodle-entry.tsx";
  const moodleInner = "adapters/moodle/frontend/src/inner/moodle-learner-inner-entry.tsx";
  const xblockInner = "adapters/xblock/frontend/src/inner/student-inner-entry.tsx";
  const moodleHtml = "adapters/moodle/moodle-learner-inner.html";
  const fixtureRoot = await createFixture(t, {
    "adapters/moodle/vite.config.ts": `
      import { resolve } from "node:path";
      export default defineConfig(({ command }) => ({
        ...(command === "build" ? { define: {} } : {}),
        build: { rollupOptions: { input: {
          "moodle-ui": resolve(__dirname, "frontend/src/moodle-entry.tsx"),
          "moodle-inner": resolve(__dirname, "moodle-inner.html"),
          "moodle-learner-inner": resolve(__dirname, "moodle-learner-inner.html"),
        } } },
      }));
    `,
    "adapters/xblock/vite.config.ts": `
      import { resolve } from "node:path";
      export default defineConfig({
        build: { rollupOptions: { input: {
          "studio-ui": resolve(__dirname, "frontend/src/studio-entry.ts"),
          "student-ui": resolve(__dirname, "frontend/src/student-entry.ts"),
          "studio-inner": resolve(__dirname, "studio-inner.html"),
          "student-inner": resolve(__dirname, "student-inner.html"),
        } } },
      });
    `,
    [moodleHtml]:
      '<script type="module" src="/frontend/src/inner/moodle-learner-inner-entry.tsx"></script>',
    "adapters/xblock/student-inner.html":
      '<script type="module" src="./frontend/src/inner/student-inner-entry.tsx"></script>',
    [moodleOuter]: 'import "./outer/create-isolated-scaffold-frame";',
    [moodleInner]: 'import "@scaffold/core/runtime";',
    [xblockInner]: 'void import("@scaffold/core/runtime");',
    "adapters/xblock/frontend/src/student-entry.ts":
      'import "./outer/create-isolated-scaffold-frame";',
    "adapters/moodle/frontend/src/outer/create-isolated-scaffold-frame.ts": "export {};",
    "adapters/xblock/frontend/src/outer/create-isolated-scaffold-frame.ts": "export {};",
    [extensions]:
      'export { application } from "@/composition/application/create-scaffold-application";',
    [publicRuntime]: [
      'export { learner, type Learner } from "@/runtime/app/ScaffoldLearnerApp";',
      'import "@/composition/runtime/scaffold-runtime-composition";',
    ].join("\n"),
    [application]: [
      authoringImport,
      'import "@/composition/runtime/scaffold-runtime-composition";',
      "export const application = true;",
    ].join("\n"),
    "packages/core/src/composition/authoring/scaffold-authoring-composition.ts": "export {};\n",
    "packages/core/src/composition/runtime/scaffold-runtime-composition.ts":
      'import "@/editor/blocks/runtime-block-extensions"; export interface Composition {}',
    "packages/core/src/editor/blocks/runtime-block-extensions.ts": "export {};",
    "packages/core/src/runtime/app/ScaffoldLearnerApp.tsx":
      'import "./ScaffoldRuntimeApp"; export const learner = true; export interface Learner {}',
    "packages/core/src/runtime/app/ScaffoldRuntimeApp.tsx": 'import "./ContentRuntimeHost";\n',
    [host]: [otherHostImports, requiredPage, requiredAssessment].join("\n"),
    [assessmentProvider]: 'export { assessment } from "./assessment-store";\n',
    "packages/core/src/runtime/assessment/assessment-store.ts": "export const assessment = true;\n",
    "packages/core/src/runtime/players/page/PagePlayer.tsx": "export const page = true;\n",
    "packages/core/src/runtime/players/slideshow/SlideshowPlayer.tsx":
      'import "./use-slideshow-surface-runtime";\n',
    "packages/core/src/runtime/players/slideshow/use-slideshow-surface-runtime.ts": [
      'import "./slideshow-surface-runtime-composition";',
      'import "@/runtime/foundation/runtime-semantic-document";',
    ].join("\n"),
    "packages/core/src/runtime/players/slideshow/slideshow-surface-runtime-composition.ts":
      'import "../../presentation/presentation-playback-session";\n',
    [session]: requiredClock,
    "packages/core/src/runtime/foundation/runtime-semantic-document.ts":
      'import "../presentation/presentation-layer-runtime";\n',
    "packages/core/src/runtime/presentation/presentation-layer-runtime.ts": "export {};\n",
    "packages/core/src/runtime/presentation/presentation-playback-machine.ts": "export {};\n",
    [renderer]:
      'import "@/composition/runtime/create-runtime-composition";\nexport const renderer = true;\n',
    [factory]: [
      'export { base } from "./runtime-extension-relay";',
      'import "@/editor/surfaces/runtime/nodes/surface-runtime-node";',
      'import "@/runtime/foundation/runtime-semantic-document";',
    ].join("\n"),
    "packages/core/src/composition/runtime/runtime-extension-relay.ts":
      'export { base } from "@/composition/model/create-document-composition";',
    [baseExtensions]: "export const base = true; export interface Base {}",
    [surfaceExtension]: "export {};",
    "packages/core/src/runtime/type-page-relay.ts":
      'export { page } from "@/runtime/players/page/PagePlayer"; export interface Relay {}',
  });

  const verify = () =>
    spawnSync(
      process.execPath,
      [
        path.join(repositoryRoot, "scripts/verify-architecture.mjs"),
        "packages/core/src",
        "adapters",
      ],
      { cwd: fixtureRoot, encoding: "utf8" },
    );
  await assert.rejects(access(path.join(fixtureRoot, "packages/core/dist")), { code: "ENOENT" });
  const allowed = verify();
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);
  assert.match(allowed.stdout, /All required executable paths and learner build entries verified/);

  const driftedConfig = "adapters/xblock/vite.config.ts";
  const config = await readFile(path.join(fixtureRoot, driftedConfig), "utf8");
  await Promise.all([
    writeFile(path.join(fixtureRoot, extensions), "export {};"),
    writeFile(
      path.join(fixtureRoot, publicRuntime),
      [
        'export { type Learner } from "@/runtime/app/ScaffoldLearnerApp";',
        'import "@/composition/runtime/scaffold-runtime-composition";',
      ].join("\n"),
    ),
    writeFile(
      path.join(fixtureRoot, application),
      [
        authoringImport,
        'import type { Composition } from "@/composition/runtime/scaffold-runtime-composition";',
      ].join("\n"),
    ),
    writeFile(
      path.join(fixtureRoot, host),
      [otherHostImports, 'export type { Relay } from "@/runtime/type-page-relay";'].join("\n"),
    ),
    writeFile(path.join(fixtureRoot, assessmentProvider), "export const assessment = false;"),
    writeFile(
      path.join(fixtureRoot, renderer),
      [
        "export const renderer = true;",
        'export type { Secret } from "@/editor/blocks/assessment/mcq/private/new-implementation";',
      ].join("\n"),
    ),
    writeFile(
      path.join(fixtureRoot, session),
      'export type Clock = typeof import("./presentation-playback-machine");',
    ),
    writeFile(
      path.join(fixtureRoot, "packages/core/src/composition/runtime/runtime-extension-relay.ts"),
      'export type { Base } from "@/composition/model/create-document-composition";',
    ),
    rm(path.join(fixtureRoot, surfaceExtension)),
    rm(path.join(fixtureRoot, xblockInner)),
    writeFile(path.join(fixtureRoot, moodleInner), "export {};"),
    writeFile(path.join(fixtureRoot, moodleOuter), 'export type { Secret } from "./relay";'),
    writeFile(
      path.join(fixtureRoot, "adapters/moodle/frontend/src/relay.ts"),
      'export type { Secret } from "@/editor/blocks/assessment/mcq/private/new-implementation";',
    ),
    mkdir(path.join(fixtureRoot, "packages/core/src/editor/blocks/assessment/mcq/private"), {
      recursive: true,
    }).then(() =>
      writeFile(
        path.join(
          fixtureRoot,
          "packages/core/src/editor/blocks/assessment/mcq/private/new-implementation.ts",
        ),
        "export interface Secret {}",
      ),
    ),
    writeFile(
      path.join(fixtureRoot, driftedConfig),
      config.replace("student-entry.ts", "another-entry.ts"),
    ),
    writeFile(
      path.join(fixtureRoot, moodleHtml),
      '<script type="module" src="/frontend/src/inner/other-entry.tsx"></script>',
    ),
  ]);

  const disconnected = verify();
  const output = disconnected.stdout + disconnected.stderr;
  assert.equal(disconnected.status, 1, output);
  for (const [rule, reason] of [
    ["extensions-entrypoint-reaches-application", "no executable path"],
    ["runtime-entrypoint-reaches-learner-app", "no executable path"],
    ["application-reaches-runtime-composition", "no executable path"],
    ["runtime-host-installs-assessment-provider", "no executable path"],
    ["runtime-host-reaches-page-rendering", "no executable path"],
    ["assessment-provider-reaches-assessment-lifecycle", "no executable path"],
    ["document-renderer-reaches-runtime-composition", "no executable path"],
    ["runtime-does-not-reach-private-assessment-attributes", "packages/core/src/runtime/renderer/"],
    ["slideshow-session-reaches-playback-clock", "no executable path"],
    ["renderer-factory-reaches-base-extensions", "no executable path"],
    ["renderer-factory-reaches-surface-runtime-extension", "missing source module"],
    ["xblock-learner-inner-reaches-core-runtime", "missing source module"],
    ["moodle-learner-inner-reaches-core-runtime", "no executable path"],
    ["moodle-learner-outer-reaches-frame-bootstrap", "no executable path"],
    [
      "adapter-learner-entrypoints-do-not-reach-private-content",
      "adapters/moodle/frontend/src/moodle-entry\\.tsx → adapters/moodle/frontend/src/relay\\.ts → packages/core/src/editor/blocks/assessment/mcq/private/new-implementation\\.ts",
    ],
    ["xblock-learner-build-entries", "review inputs"],
    ["moodle-learner-html-entry", "expected adapters/moodle"],
  ]) {
    assert.match(output, new RegExp(`error ${rule}: ${reason}`));
  }

  await rm(path.join(fixtureRoot, publicRuntime));
  const missingPublicRoot = verify();
  assert.equal(missingPublicRoot.status, 1, missingPublicRoot.stderr);
  assert.match(
    missingPublicRoot.stderr,
    /error runtime-entrypoint-reaches-learner-app: missing source module\(s\) packages\/core\/src\/entrypoints\/runtime\.ts/,
  );
});
