import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONTRACTS_ROOT = resolve(REPOSITORY_ROOT, "packages/contracts");
const CONTRACTS_PACKAGE_JSON_PATH = resolve(CONTRACTS_ROOT, "package.json");
const CONTRACTS_BIN_DIR = resolve(CONTRACTS_ROOT, "node_modules/.bin");
const ROOT_BIN_DIR = resolve(REPOSITORY_ROOT, "node_modules/.bin");

async function readContractsPackageJson() {
  return JSON.parse(await readFile(CONTRACTS_PACKAGE_JSON_PATH, "utf8"));
}

async function createIsolatedContractsWorkspace(t, { withSentinelDist = false } = {}) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "scaffold-contracts-artifacts-"));
  t.after(() => rm(workspaceRoot, { force: true, recursive: true }));

  const packageRoot = join(workspaceRoot, "packages/contracts");
  await mkdir(packageRoot, { recursive: true });
  await cp(resolve(REPOSITORY_ROOT, "tsconfig.json"), join(workspaceRoot, "tsconfig.json"));
  await cp(resolve(CONTRACTS_ROOT, "package.json"), join(packageRoot, "package.json"));
  await cp(resolve(CONTRACTS_ROOT, "tsconfig.json"), join(packageRoot, "tsconfig.json"));
  await cp(resolve(CONTRACTS_ROOT, "src"), join(packageRoot, "src"), { recursive: true });
  await cp(resolve(CONTRACTS_ROOT, "scripts"), join(packageRoot, "scripts"), { recursive: true });
  await cp(resolve(CONTRACTS_ROOT, "generated"), join(packageRoot, "generated"), {
    recursive: true,
  });
  await symlink(resolve(CONTRACTS_ROOT, "node_modules"), join(packageRoot, "node_modules"));

  const sentinels = {
    "dist/index.mjs": "// sentinel contracts entry\nexport const sentinel = true;\n",
    "dist/index.d.mts": "// sentinel contracts types\nexport declare const sentinel: true;\n",
    "dist/schemas/assessment.schema.json": '{"sentinel":"assessment"}\n',
    "dist/schemas/learner-activity.schema.json": '{"sentinel":"learner-activity"}\n',
  };

  if (withSentinelDist) {
    await mkdir(join(packageRoot, "dist/schemas"), { recursive: true });
    for (const [relativePath, contents] of Object.entries(sentinels)) {
      await writeFile(join(packageRoot, relativePath), contents);
    }
  }

  return { packageRoot, sentinels, workspaceRoot };
}

function runShellCommand(command, cwd) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, {
      cwd,
      env: {
        ...process.env,
        PATH: [CONTRACTS_BIN_DIR, ROOT_BIN_DIR, process.env.PATH ?? ""]
          .filter(Boolean)
          .join(delimiter),
      },
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status, signal) => {
      resolveResult({ signal, status, stderr, stdout });
    });
  });
}

async function snapshotFiles(root, relativePaths) {
  return Promise.all(
    relativePaths.map(async (relativePath) => {
      const fullPath = join(root, relativePath);
      const [bytes, info] = await Promise.all([readFile(fullPath), stat(fullPath)]);
      return [relativePath, { bytes, mtimeMs: info.mtimeMs }];
    }),
  ).then((entries) => Object.fromEntries(entries));
}

test("contracts schema check and generate scripts do not clean or repack dist while build still packages schemas", async () => {
  const manifest = await readContractsPackageJson();
  const { scripts } = manifest;

  for (const scriptName of [
    "check:assessment-schema",
    "check:learner-activity-schema",
    "generate:assessment-schema",
    "generate:learner-activity-schema",
  ]) {
    assert.equal(typeof scripts[scriptName], "string", `missing script ${scriptName}`);
    assert.doesNotMatch(
      scripts[scriptName],
      /\bvp\s+pack\b/,
      `${scriptName} must not invoke vp pack`,
    );
  }

  assert.match(scripts.build, /\bvp\s+pack\s+src\/index\.ts\s+--dts\b/);
  assert.match(scripts.build, /generate-assessment-schema\.mjs\s+--check\s+--copy\b/);
  assert.match(scripts.build, /generate-learner-activity-schema\.mjs\s+--check\s+--copy\b/);
});

test("standalone schema checks succeed from a clean checkout without dist and without creating dist", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot } = await createIsolatedContractsWorkspace(t);
  const generatedBefore = await snapshotFiles(packageRoot, [
    "generated/assessment.schema.json",
    "generated/learner-activity.schema.json",
  ]);

  assert.equal(existsSync(join(packageRoot, "dist")), false);

  const assessmentResult = await runShellCommand(
    manifest.scripts["check:assessment-schema"],
    packageRoot,
  );
  assert.equal(assessmentResult.status, 0, assessmentResult.stderr);

  const learnerActivityResult = await runShellCommand(
    manifest.scripts["check:learner-activity-schema"],
    packageRoot,
  );
  assert.equal(learnerActivityResult.status, 0, learnerActivityResult.stderr);

  assert.equal(existsSync(join(packageRoot, "dist")), false);
  const generatedAfter = await snapshotFiles(packageRoot, [
    "generated/assessment.schema.json",
    "generated/learner-activity.schema.json",
  ]);
  for (const [relativePath, before] of Object.entries(generatedBefore)) {
    assert.equal(generatedAfter[relativePath].bytes.equals(before.bytes), true, relativePath);
    assert.equal(generatedAfter[relativePath].mtimeMs, before.mtimeMs, relativePath);
  }
});

test("concurrent schema checks preserve existing dist entrypoints, dts, and packaged schemas without mutation", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot, sentinels } = await createIsolatedContractsWorkspace(t, {
    withSentinelDist: true,
  });
  const distPaths = Object.keys(sentinels);
  const distBefore = await snapshotFiles(packageRoot, distPaths);

  const [assessmentResult, learnerActivityResult] = await Promise.all([
    runShellCommand(manifest.scripts["check:assessment-schema"], packageRoot),
    runShellCommand(manifest.scripts["check:learner-activity-schema"], packageRoot),
  ]);

  assert.equal(assessmentResult.status, 0, assessmentResult.stderr);
  assert.equal(learnerActivityResult.status, 0, learnerActivityResult.stderr);

  const distAfter = await snapshotFiles(packageRoot, distPaths);
  for (const relativePath of distPaths) {
    assert.equal(
      distAfter[relativePath].bytes.equals(distBefore[relativePath].bytes),
      true,
      `${relativePath} bytes changed`,
    );
    assert.equal(
      distAfter[relativePath].mtimeMs,
      distBefore[relativePath].mtimeMs,
      `${relativePath} mtime changed`,
    );
  }
});

test("schema checks detect drifted or missing generated schemas without rewriting tracked files or mutating dist", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot, sentinels } = await createIsolatedContractsWorkspace(t, {
    withSentinelDist: true,
  });
  const distPaths = Object.keys(sentinels);
  const distBefore = await snapshotFiles(packageRoot, distPaths);

  const staleAssessment = '{"stale":"assessment"}\n';
  const staleLearnerActivity = '{"stale":"learner-activity"}\n';
  await writeFile(join(packageRoot, "generated/assessment.schema.json"), staleAssessment);
  await writeFile(
    join(packageRoot, "generated/learner-activity.schema.json"),
    staleLearnerActivity,
  );

  const [assessmentDrift, learnerActivityDrift] = await Promise.all([
    runShellCommand(manifest.scripts["check:assessment-schema"], packageRoot),
    runShellCommand(manifest.scripts["check:learner-activity-schema"], packageRoot),
  ]);

  assert.notEqual(assessmentDrift.status, 0);
  assert.match(assessmentDrift.stderr, /generated\/assessment\.schema\.json has drifted/);
  assert.equal(
    await readFile(join(packageRoot, "generated/assessment.schema.json"), "utf8"),
    staleAssessment,
  );

  assert.notEqual(learnerActivityDrift.status, 0);
  assert.match(
    learnerActivityDrift.stderr,
    /generated\/learner-activity\.schema\.json has drifted/,
  );
  assert.equal(
    await readFile(join(packageRoot, "generated/learner-activity.schema.json"), "utf8"),
    staleLearnerActivity,
  );

  await unlink(join(packageRoot, "generated/assessment.schema.json"));
  await unlink(join(packageRoot, "generated/learner-activity.schema.json"));

  const [assessmentMissing, learnerActivityMissing] = await Promise.all([
    runShellCommand(manifest.scripts["check:assessment-schema"], packageRoot),
    runShellCommand(manifest.scripts["check:learner-activity-schema"], packageRoot),
  ]);

  assert.notEqual(assessmentMissing.status, 0);
  assert.match(assessmentMissing.stderr, /Missing generated\/assessment\.schema\.json/);
  assert.equal(existsSync(join(packageRoot, "generated/assessment.schema.json")), false);

  assert.notEqual(learnerActivityMissing.status, 0);
  assert.match(learnerActivityMissing.stderr, /Missing generated\/learner-activity\.schema\.json/);
  assert.equal(existsSync(join(packageRoot, "generated/learner-activity.schema.json")), false);

  const distAfter = await snapshotFiles(packageRoot, distPaths);
  for (const relativePath of distPaths) {
    assert.equal(distAfter[relativePath].bytes.equals(distBefore[relativePath].bytes), true);
    assert.equal(distAfter[relativePath].mtimeMs, distBefore[relativePath].mtimeMs);
  }
});

test("schema checks detect source contract edits directly from src even when dist holds older artifacts", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot, sentinels } = await createIsolatedContractsWorkspace(t, {
    withSentinelDist: true,
  });
  const distPaths = Object.keys(sentinels);
  const distBefore = await snapshotFiles(packageRoot, distPaths);
  const generatedBefore = await snapshotFiles(packageRoot, [
    "generated/assessment.schema.json",
    "generated/learner-activity.schema.json",
  ]);

  const assessmentSourcePath = join(packageRoot, "src/assessment.ts");
  const assessmentSource = await readFile(assessmentSourcePath, "utf8");
  const updatedAssessmentSource = assessmentSource.replace(
    "const ScaledScoreSchema = z.number().finite().min(0).max(1);",
    "const ScaledScoreSchema = z.number().finite().min(0).max(2);",
  );
  assert.notEqual(updatedAssessmentSource, assessmentSource);
  await writeFile(assessmentSourcePath, updatedAssessmentSource);

  const learnerActivitySourcePath = join(packageRoot, "src/learner-activity.ts");
  const learnerActivitySource = await readFile(learnerActivitySourcePath, "utf8");
  const updatedLearnerActivitySource = learnerActivitySource.replace(
    "export const LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES = 200;",
    "export const LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES = 201;",
  );
  assert.notEqual(updatedLearnerActivitySource, learnerActivitySource);
  await writeFile(learnerActivitySourcePath, updatedLearnerActivitySource);

  const [assessmentResult, learnerActivityResult] = await Promise.all([
    runShellCommand(manifest.scripts["check:assessment-schema"], packageRoot),
    runShellCommand(manifest.scripts["check:learner-activity-schema"], packageRoot),
  ]);

  assert.notEqual(assessmentResult.status, 0);
  assert.match(assessmentResult.stderr, /generated\/assessment\.schema\.json has drifted/);
  assert.notEqual(learnerActivityResult.status, 0);
  assert.match(
    learnerActivityResult.stderr,
    /generated\/learner-activity\.schema\.json has drifted/,
  );

  const generatedAfter = await snapshotFiles(packageRoot, [
    "generated/assessment.schema.json",
    "generated/learner-activity.schema.json",
  ]);
  for (const [relativePath, before] of Object.entries(generatedBefore)) {
    assert.equal(generatedAfter[relativePath].bytes.equals(before.bytes), true, relativePath);
  }

  const distAfter = await snapshotFiles(packageRoot, distPaths);
  for (const relativePath of distPaths) {
    assert.equal(distAfter[relativePath].bytes.equals(distBefore[relativePath].bytes), true);
    assert.equal(distAfter[relativePath].mtimeMs, distBefore[relativePath].mtimeMs);
  }
});

test("schema generate scripts rewrite tracked schemas deterministically without touching dist", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot, sentinels } = await createIsolatedContractsWorkspace(t, {
    withSentinelDist: true,
  });
  const distPaths = Object.keys(sentinels);
  const distBefore = await snapshotFiles(packageRoot, distPaths);
  const canonicalAssessment = await readFile(
    resolve(CONTRACTS_ROOT, "generated/assessment.schema.json"),
  );
  const canonicalLearnerActivity = await readFile(
    resolve(CONTRACTS_ROOT, "generated/learner-activity.schema.json"),
  );

  await writeFile(join(packageRoot, "generated/assessment.schema.json"), "{}\n");
  await writeFile(join(packageRoot, "generated/learner-activity.schema.json"), "{}\n");

  const [assessmentWrite, learnerActivityWrite] = await Promise.all([
    runShellCommand(manifest.scripts["generate:assessment-schema"], packageRoot),
    runShellCommand(manifest.scripts["generate:learner-activity-schema"], packageRoot),
  ]);

  assert.equal(assessmentWrite.status, 0, assessmentWrite.stderr);
  assert.equal(learnerActivityWrite.status, 0, learnerActivityWrite.stderr);

  assert.equal(
    (await readFile(join(packageRoot, "generated/assessment.schema.json"))).equals(
      canonicalAssessment,
    ),
    true,
  );
  assert.equal(
    (await readFile(join(packageRoot, "generated/learner-activity.schema.json"))).equals(
      canonicalLearnerActivity,
    ),
    true,
  );

  const distAfter = await snapshotFiles(packageRoot, distPaths);
  for (const relativePath of distPaths) {
    assert.equal(distAfter[relativePath].bytes.equals(distBefore[relativePath].bytes), true);
    assert.equal(distAfter[relativePath].mtimeMs, distBefore[relativePath].mtimeMs);
  }
});

test("normal contracts build produces dist entrypoints, dts, and byte-identical packaged schemas", async (t) => {
  const manifest = await readContractsPackageJson();
  const { packageRoot } = await createIsolatedContractsWorkspace(t);

  const buildResult = await runShellCommand(manifest.scripts.build, packageRoot);
  assert.equal(buildResult.status, 0, `${buildResult.stdout}\n${buildResult.stderr}`);

  const [
    entryBytes,
    dtsBytes,
    generatedAssessment,
    packagedAssessment,
    generatedLearnerActivity,
    packagedLearnerActivity,
  ] = await Promise.all([
    readFile(join(packageRoot, "dist/index.mjs")),
    readFile(join(packageRoot, "dist/index.d.mts")),
    readFile(join(packageRoot, "generated/assessment.schema.json")),
    readFile(join(packageRoot, "dist/schemas/assessment.schema.json")),
    readFile(join(packageRoot, "generated/learner-activity.schema.json")),
    readFile(join(packageRoot, "dist/schemas/learner-activity.schema.json")),
  ]);

  assert.ok(entryBytes.length > 0, "dist/index.mjs should be non-empty");
  assert.ok(dtsBytes.length > 0, "dist/index.d.mts should be non-empty");
  assert.equal(packagedAssessment.equals(generatedAssessment), true);
  assert.equal(packagedLearnerActivity.equals(generatedLearnerActivity), true);
});
