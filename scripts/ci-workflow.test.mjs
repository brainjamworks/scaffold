import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { parse as parseYaml } from "yaml";

import {
  assertWorkspaceBootstrap,
  assertWorkspaceDoctor,
  assertWorkspaceToolVersions,
} from "./workflow-toolchain-assertions.mjs";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOW_PATH = resolve(REPOSITORY_ROOT, ".github/workflows/ci.yml");

function loadWorkflow() {
  const source = readFileSync(WORKFLOW_PATH, "utf8");
  return { source, workflow: parseYaml(source) };
}

function moodleJob(workflow) {
  const job = workflow.jobs["moodle-phpunit"];
  assert.ok(job, "CI must define the native Moodle PHPUnit job");
  return job;
}

function xblockRuntimeJob(workflow) {
  const job = workflow.jobs["xblock-runtime"];
  assert.ok(job, "CI must define the XBlock runtime compatibility job");
  return job;
}

function coreBrowserJob(workflow) {
  const job = workflow.jobs["core-browser"];
  assert.ok(job, "CI must define the Core browser test job");
  return job;
}

function actionReferences(workflow) {
  return Object.values(workflow.jobs).flatMap((job) =>
    (job.steps ?? []).flatMap((step) => (step.uses ? [step.uses] : [])),
  );
}

const CI_WORKSPACE_JOBS = [
  "docs",
  "build",
  "static",
  "architecture",
  "artifacts",
  "tooling",
  "core-unit",
  "core-browser",
  "workspace-tests",
];

test("CI provisions the pinned workspace toolchain and installs once per workspace job", () => {
  const { workflow } = loadWorkflow();
  assertWorkspaceBootstrap(workflow, CI_WORKSPACE_JOBS);
  assertWorkspaceDoctor(workflow.jobs.build);
  assertWorkspaceToolVersions();
});

test("CI rejects a workspace install outside the repository root", () => {
  const { workflow } = loadWorkflow();
  const install = workflow.jobs.build.steps.find(
    (step) => step.run === "vp install --frozen-lockfile",
  );
  install["working-directory"] = "packages/core";
  assert.throws(
    () => assertWorkspaceBootstrap(workflow, CI_WORKSPACE_JOBS),
    /build: install at the workspace root/,
  );
});

test("CI rejects a second install wrapped in a shell command", () => {
  const { workflow } = loadWorkflow();
  workflow.jobs.build.steps.push({ run: "bash -lc 'pnpm install --frozen-lockfile'" });
  assert.throws(
    () => assertWorkspaceBootstrap(workflow, CI_WORKSPACE_JOBS),
    /build: exactly one explicit workspace install/,
  );
});

test("CI detects installer options before wrapped install commands", () => {
  for (const run of [
    "bash -lc 'npm --prefix packages/core ci'",
    'sh -c "pnpm --dir=packages/core install"',
    "pnpm --filter @scaffold/core --offline install",
    "pnpm -w install --frozen-lockfile",
    "bash -lc 'pnpm --workspace-root install'",
    "npm -w packages/core ci",
    'npm --workspace="packages/core" ci',
    "pnpm --dir='folder with spaces' install",
    "bash -lc 'npm --prefix=\"folder with spaces\" ci'",
    'npm --workspace="packages/core" "ci"',
    "npm --prefix 'folder with spaces' ci",
  ]) {
    const { workflow } = loadWorkflow();
    workflow.jobs.build.steps.push({ run });
    assert.throws(
      () => assertWorkspaceBootstrap(workflow, CI_WORKSPACE_JOBS),
      /build: exactly one explicit workspace install/,
      run,
    );
  }
});

test("protected Markdown runs both code and documentation CI", (t) => {
  const { workflow } = loadWorkflow();
  const classify = workflow.jobs.classify.steps.find(
    (step) => step.name === "Classify changed paths",
  );
  assert.ok(classify?.run);

  const root = mkdtempSync(join(tmpdir(), "scaffold-ci-classify-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const mockGit = join(bin, "git");
  writeFileSync(
    mockGit,
    `#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == "cat-file" ]]; then
  exit 0
fi
if [[ "$1" == "diff" ]]; then
  printf '%s\\0' "$CHANGED_FILE"
  exit 0
fi
echo "unexpected git invocation: $*" >&2
exit 1
`,
  );
  chmodSync(mockGit, 0o755);

  const releaseFiles = [
    "documentation/engineering/css-policy.md",
    "documentation/engineering/guard-debt.json",
    "documentation/example/package.json",
    "documentation/example/.stylelintrc.json",
    "documentation/example/fixture.css",
    ".github/actions/example/README.md",
    "patches/example.md",
    "CHANGELOG.md",
    "THIRD_PARTY_NOTICES.md",
    "adapters/moodle/scaffold/CHANGES.md",
    "adapters/moodle/scaffold/README.md",
    "adapters/moodle/scaffold/THIRD_PARTY_NOTICES.md",
    "adapters/xblock/CHANGES.md",
    "adapters/xblock/README.md",
    "adapters/xblock/scaffold_xblock/runtime-notice.md",
  ];
  const docsOnly = [
    "documentation/authoring/add-block.md",
    "documentation/engineering/dependencies/npm-lock-inventory.json",
    "README.md",
  ];
  for (const changedFile of [...releaseFiles, ...docsOnly]) {
    const output = join(root, changedFile.replaceAll("/", "-"));
    const result = spawnSync("bash", ["-c", classify.run], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        BEFORE_SHA: "a".repeat(40),
        CHANGED_FILE: changedFile,
        RUNNER_TEMP: root,
        EVENT_NAME: "push",
        GITHUB_OUTPUT: output,
        HEAD_SHA: "b".repeat(40),
        PATH: `${bin}:${process.env.PATH}`,
        PULL_REQUEST_BASE_SHA: "",
      },
    });

    assert.equal(result.status, 0, `${changedFile}: ${result.stderr}`);
    assert.equal(
      readFileSync(output, "utf8"),
      `code=${!docsOnly.includes(changedFile)}\ndocs=true\n`,
      changedFile,
    );
  }
});

test("CI rejects a failed comparison even after reading a documentation path", (t) => {
  const { workflow } = loadWorkflow();
  const classify = workflow.jobs.classify.steps.find((step) => step.id === "changes");
  assert.equal(classify.shell, "bash");
  const root = mkdtempSync(join(tmpdir(), "scaffold-ci-diff-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const result = spawnSync(
    "bash",
    [
      "-c",
      `
    git() {
      if [[ "$1" == "cat-file" ]]; then return 0; fi
      if [[ "$1" == "diff" ]]; then
        printf 'README.md\\0'
        return 42
      fi
      return 43
    }
    ${classify.run}
  `,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        EVENT_NAME: "pull_request",
        PULL_REQUEST_BASE_SHA: "a".repeat(40),
        HEAD_SHA: "b".repeat(40),
        GITHUB_OUTPUT: "/dev/stdout",
        RUNNER_TEMP: root,
      },
    },
  );
  assert.equal(result.status, 42, result.stderr);
  assert.equal(result.stdout, "");
});

test("CI selects both groups for a missing base and a code-to-docs rename", (t) => {
  const { workflow } = loadWorkflow();
  const classify = workflow.jobs.classify.steps.find((step) => step.id === "changes");
  const root = mkdtempSync(join(tmpdir(), "scaffold-ci-paths-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const scenario of ["missing", "rename"]) {
    const output = join(root, scenario);
    const result = spawnSync(
      "bash",
      [
        "-eo",
        "pipefail",
        "-c",
        `
      git() {
        if [[ "$1" == "cat-file" ]]; then [[ "$SCENARIO" != "missing" ]]; return; fi
        if [[ "$*" != "diff --no-renames --name-only -z base head" || "$SCENARIO" != "rename" ]]; then exit 43; fi
        printf '%s\\0' 'packages/core/src/old file.ts' 'documentation/new file.md'
      }
      ${classify.run}
    `,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          EVENT_NAME: "pull_request",
          PULL_REQUEST_BASE_SHA: "base",
          HEAD_SHA: "head",
          GITHUB_OUTPUT: output,
          RUNNER_TEMP: root,
          SCENARIO: scenario,
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(output, "utf8"), "code=true\ndocs=true\n", scenario);
  }
});

test("CI defines exactly the selected Moodle compatibility pair", () => {
  const { workflow } = loadWorkflow();
  const job = moodleJob(workflow);

  assert.deepEqual(job.needs, ["classify", "build"]);
  assert.equal(job.if, "${{ needs.classify.outputs.code == 'true' }}");
  assert.equal(job.strategy["fail-fast"], false);
  assert.deepEqual(job.strategy.matrix.include, [
    {
      moodle: "MOODLE_405_STABLE",
      php: "8.1",
      database: "mysqli",
      "database-image": "mysql:8.0",
      "database-port": 3306,
      "database-health-command": "mysqladmin ping -h localhost -uroot -pmoodle",
      "database-user": "root",
      "php-extension": "mysqli",
    },
    {
      moodle: "MOODLE_502_STABLE",
      php: "8.3",
      database: "pgsql",
      "database-image": "postgres:16",
      "database-port": 5432,
      "database-health-command": "pg_isready -U moodle -d postgres",
      "database-user": "moodle",
      "php-extension": "pgsql",
    },
  ]);
});

test("CI verifies the supported XBlock runtime boundaries", () => {
  const { workflow } = loadWorkflow();
  const job = xblockRuntimeJob(workflow);

  assert.deepEqual(job.needs, ["classify"]);
  assert.equal(job.if, "${{ needs.classify.outputs.code == 'true' }}");
  assert.equal(job.strategy["fail-fast"], false);
  assert.deepEqual(job.strategy.matrix.include, [
    {
      python: "3.11",
      xblock: "5.2.0",
      host: "Open edX Ulmo",
    },
    {
      python: "3.12",
      xblock: "6.3.1",
      host: "XBlock 6 boundary",
    },
  ]);

  const setupPython = job.steps.find((step) => step.uses?.startsWith("actions/setup-python@"));
  const install = job.steps.find((step) => step.name === "Install XBlock runtime boundary");
  const loadEntryPoint = job.steps.find(
    (step) => step.name === "Install and load Scaffold entry point",
  );

  assert.equal(setupPython.uses, "actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1");
  assert.equal(setupPython.with["python-version"], "${{ matrix.python }}");
  assert.equal(
    install.run,
    'python -m pip install "XBlock==${{ matrix.xblock }}" "build==1.5.0" "setuptools==83.0.0"',
  );
  assert.match(loadEntryPoint.run, /pip install --no-deps \.\/adapters\/xblock/);
  assert.match(loadEntryPoint.run, /entry_points/);
  assert.match(loadEntryPoint.run, /scaffold/);
  assert.ok(workflow.jobs.status.needs.includes("xblock-runtime"));
});

test("CI requires both XBlock test selections to run without skips", () => {
  const { workflow } = loadWorkflow();
  const { steps } = xblockRuntimeJob(workflow);
  const installIndex = steps.findIndex((step) => step.name === "Install XBlock runtime boundary");
  const smokeIndex = steps.findIndex(
    (step) => step.name === "Install and load Scaffold entry point",
  );

  const selections = [
    {
      name: "Test Scaffold XBlock runtime",
      modules: [
        "test_assessment_contracts",
        "test_grade_delivery",
        "test_grade_projection",
        "test_grading_conformance",
        "test_learner_activity",
        "test_learner_activity_contracts",
        "test_scaffold_projection",
      ],
    },
    {
      name: "Test Page Activity isolation and document format parity",
      modules: ["test_document_format_v5", "test_page_activity_lifecycle"],
    },
  ];

  for (const { name, modules } of selections) {
    const index = steps.findIndex((step) => step.name === name);
    assert.ok(installIndex >= 0 && installIndex < index && index < smokeIndex, name);
    const step = steps[index];
    assert.equal(step.if, undefined, name);
    assert.ok(step["continue-on-error"] === undefined || step["continue-on-error"] === false, name);
    assert.equal(step.env.PYTHONPATH, "adapters/xblock");
    const command = step.run.replace(/^#.*\n/gm, "");
    assert.equal(
      command,
      [
        "python - <<'PY'",
        "import sys",
        "import unittest",
        "",
        "suite = unittest.defaultTestLoader.loadTestsFromNames([",
        ...modules.map((module) => `    "adapters.xblock.tests.${module}",`),
        "])",
        "result = unittest.TextTestRunner(verbosity=2).run(suite)",
        "if result.skipped or not result.wasSuccessful():",
        "    sys.exit(1)",
        "PY",
        "",
      ].join("\n"),
      name,
    );
  }
  assert.equal(steps[smokeIndex].env?.PYTHONPATH, undefined);
});

test("each Moodle row starts only its selected database service", () => {
  const { workflow } = loadWorkflow();
  const job = moodleJob(workflow);

  assert.deepEqual(Object.keys(job.services), ["database"]);
  assert.equal(job.services.database.image, "${{ matrix.database-image }}");
  assert.deepEqual(job.services.database.ports, [
    "${{ matrix.database-port }}:${{ matrix.database-port }}",
  ]);
  assert.match(job.services.database.options, /matrix\.database-health-command/);
  assert.deepEqual(job.services.database.env, {
    MYSQL_ROOT_PASSWORD: "moodle",
    POSTGRES_DB: "postgres",
    POSTGRES_USER: "moodle",
    POSTGRES_PASSWORD: "moodle",
  });

  const setupPhp = job.steps.find((step) => step.uses?.startsWith("shivammathur/setup-php@"));
  assert.equal(setupPhp.with["php-version"], "${{ matrix.php }}");
  assert.match(setupPhp.with.extensions, /\$\{\{ matrix\.php-extension \}\}/);
  assert.equal(setupPhp.with.coverage, "none");
});

test("Moodle Plugin CI installs the packaged candidate and runs the component suite", () => {
  const { source, workflow } = loadWorkflow();
  const buildJob = workflow.jobs.build;
  const job = moodleJob(workflow);
  const buildStepNames = buildJob.steps.map((step) => step.name);
  const stepNames = job.steps.map((step) => step.name);
  const packageIndex = buildStepNames.indexOf("Package Moodle plugin candidate");
  const uploadIndex = buildStepNames.indexOf("Upload Moodle plugin candidate");
  const downloadIndex = stepNames.indexOf("Download Moodle plugin candidate");
  const restoreIndex = stepNames.indexOf("Restore Moodle plugin candidate");
  const prepareIndex = stepNames.indexOf("Prepare Moodle workspace");
  const installIndex = stepNames.indexOf("Install Moodle");
  const packageCandidate = buildJob.steps.find(
    (step) => step.name === "Package Moodle plugin candidate",
  );
  const uploadCandidate = buildJob.steps.find(
    (step) => step.name === "Upload Moodle plugin candidate",
  );
  const downloadCandidate = job.steps.find(
    (step) => step.name === "Download Moodle plugin candidate",
  );
  const restoreCandidate = job.steps.find(
    (step) => step.name === "Restore Moodle plugin candidate",
  );
  const installTool = job.steps.find((step) => step.name === "Install Moodle Plugin CI");
  const prepareWorkspace = job.steps.find((step) => step.name === "Prepare Moodle workspace");
  const installMoodle = job.steps.find((step) => step.name === "Install Moodle");
  const runPhpunit = job.steps.find((step) => step.name === "Run Moodle component suite");

  assert.ok(packageIndex >= 0, "Build job must package the Moodle plugin candidate");
  assert.ok(uploadIndex > packageIndex, "Build job must upload the packaged candidate");
  assert.ok(downloadIndex >= 0, "Moodle job must download the packaged candidate");
  assert.ok(restoreIndex > downloadIndex, "Moodle job must restore the downloaded candidate");
  assert.ok(
    prepareIndex > restoreIndex,
    "Moodle workspace must be prepared after candidate restore",
  );
  assert.ok(installIndex > prepareIndex, "Moodle must install after workspace preparation");
  assert.equal(packageCandidate.run, "python3 adapters/moodle/scripts/package.py");
  assert.equal(uploadCandidate.with.name, "moodle-plugin-candidate");
  assert.match(uploadCandidate.with.path, /mod_scaffold-\*\.zip/);
  assert.match(uploadCandidate.with.path, /mod_scaffold-\*\.zip\.sha256/);
  assert.equal(downloadCandidate.with.name, "moodle-plugin-candidate");
  assert.match(restoreCandidate.run, /sha256sum --check/);
  assert.match(restoreCandidate.run, /MOODLE_PLUGIN_PATH=\$pluginpath/);
  assert.equal(prepareWorkspace.run, 'mkdir -p "${{ runner.temp }}/moodle-plugin-ci-work"');
  assert.equal(installMoodle["working-directory"], "${{ runner.temp }}/moodle-plugin-ci-work");
  assert.equal(runPhpunit["working-directory"], "${{ runner.temp }}/moodle-plugin-ci-work");

  const jobSource = source.slice(
    source.indexOf("  moodle-phpunit:"),
    source.indexOf("\n  status:", source.indexOf("  moodle-phpunit:")),
  );
  assert.match(
    installTool.run,
    /composer create-project.*moodlehq\/moodle-plugin-ci.*['"]?\^4['"]?/,
  );
  assert.match(
    installMoodle.run,
    /moodle-plugin-ci install --plugin "\$MOODLE_PLUGIN_PATH" .*--no-plugin-node/,
  );
  assert.match(
    runPhpunit.run,
    /moodle-plugin-ci phpunit --testsuite mod_scaffold_testsuite --fail-on-warning --fail-on-risky/,
  );
  assert.doesNotMatch(jobSource, /--coverage/i);
});

test("Moodle Plugin CI runs the applicable static checks once on the current PostgreSQL leg", () => {
  const { workflow } = loadWorkflow();
  const job = moodleJob(workflow);
  const workingDirectory = "${{ runner.temp }}/moodle-plugin-ci-work";
  const currentPostgresOnly =
    "${{ !cancelled() && matrix.moodle == 'MOODLE_502_STABLE' && matrix.database == 'pgsql' }}";
  const expectedChecks = new Map([
    ["Run Moodle PHP lint", "moodle-plugin-ci phplint"],
    ["Run Moodle code checker", "moodle-plugin-ci phpcs --max-warnings 0"],
    ["Run Moodle PHPDoc checker", "moodle-plugin-ci phpdoc --max-warnings 0"],
    ["Run Moodle plugin validation", "moodle-plugin-ci validate"],
    ["Run Moodle upgrade savepoint validation", "moodle-plugin-ci savepoints"],
    ["Run Moodle Grunt checks", "moodle-plugin-ci grunt --max-lint-warnings 0"],
  ]);

  for (const [name, command] of expectedChecks) {
    const step = job.steps.find((candidate) => candidate.name === name);
    assert.ok(step, `${name} step is required`);
    assert.equal(step.if, currentPostgresOnly);
    assert.equal(step["working-directory"], workingDirectory);
    assert.equal(step.run, command);
  }
});

test("native Moodle PHPUnit is part of read-only Required CI with pinned actions", () => {
  const { source, workflow } = loadWorkflow();

  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.ok(workflow.jobs.status.needs.includes("moodle-phpunit"));

  for (const reference of actionReferences(workflow)) {
    assert.match(reference, /@[0-9a-f]{40}$/, reference);
  }
  assert.match(source, /shivammathur\/setup-php@b604ade2a87db23f8871b7182e69ec5e75effb45\s+# v2/);
});

test("CI builds and passes consumer bundles to a single core-browser shard", () => {
  const { workflow } = loadWorkflow();
  const buildJob = workflow.jobs.build;
  const browserJob = coreBrowserJob(workflow);
  const toolingJob = workflow.jobs.tooling;
  const buildStepNames = buildJob.steps.map((step) => step.name);
  const browserStepNames = browserJob.steps.map((step) => step.name);

  const buildIndex = buildStepNames.indexOf("Build");
  const archivePackagesIndex = buildStepNames.indexOf("Archive package outputs");
  const uploadPackagesIndex = buildStepNames.indexOf("Upload package outputs");
  const archiveAdaptersIndex = buildStepNames.indexOf("Archive browser consumer bundles");
  const uploadAdaptersIndex = buildStepNames.indexOf("Upload browser consumer bundles");

  assert.ok(buildIndex >= 0, "Build job must run workspace build");
  assert.equal(buildJob.steps[buildIndex].run, "vp run verify:build");
  const budgetIndex = buildStepNames.indexOf("Check frontend asset budgets");
  assert.ok(budgetIndex > buildIndex);
  assert.ok(budgetIndex < buildStepNames.indexOf("Package Moodle plugin candidate"));
  assert.ok(budgetIndex < archiveAdaptersIndex);
  const budget = buildJob.steps[budgetIndex];
  assert.equal(budget.run, "vp run --ignore-depends-on verify:assets");
  assert.equal(budget.if, undefined);
  assert.equal(budget["continue-on-error"], undefined);
  assert.ok(archivePackagesIndex > buildIndex, "Package outputs must archive after Build");
  assert.ok(
    uploadPackagesIndex > archivePackagesIndex,
    "Package outputs must upload after archive",
  );
  assert.ok(archiveAdaptersIndex > buildIndex, "browser consumer bundles must archive after Build");
  assert.ok(
    uploadAdaptersIndex > archiveAdaptersIndex,
    "browser consumer bundles must upload after archive",
  );

  const archivePackages = buildJob.steps[archivePackagesIndex];
  assert.match(archivePackages.run, /\bpackages\/contracts\/dist\b/);
  assert.match(archivePackages.run, /\bpackages\/core\/dist\b/);

  assert.match(archivePackages.run, /\bpackages\/grading\/dist\b/);

  const archiveAdapters = buildJob.steps[archiveAdaptersIndex];
  const uploadAdapters = buildJob.steps[uploadAdaptersIndex];
  assert.equal(
    archiveAdapters.run,
    "tar -czf browser-consumer-bundles.tgz apps/playground/dist adapters/moodle/scaffold/public adapters/xblock/scaffold_xblock/public",
  );
  assert.equal(uploadAdapters.with.name, "browser-consumer-bundles");
  assert.equal(uploadAdapters.with.path, "browser-consumer-bundles.tgz");
  assert.equal(uploadAdapters.with["if-no-files-found"], "error");
  assert.equal(uploadAdapters.with["retention-days"], 1);

  assert.deepEqual(browserJob.needs, ["classify", "build"]);
  assert.equal(browserJob.if, "${{ needs.classify.outputs.code == 'true' }}");
  assert.ok(workflow.jobs.status.needs.includes("core-browser"));
  assert.deepEqual(browserJob.strategy.matrix.shard, ["1/2", "2/2"]);

  const downloadPackagesIndex = browserStepNames.indexOf("Download package outputs");
  const restorePackagesIndex = browserStepNames.indexOf("Restore package outputs");
  const downloadAdaptersIndex = browserStepNames.indexOf("Download browser consumer bundles");
  const restoreAdaptersIndex = browserStepNames.indexOf("Restore browser consumer bundles");
  const installChromiumIndex = browserStepNames.indexOf("Install Chromium");
  const runLmsBrowserIndex = browserStepNames.indexOf("Test LMS learner bundles in Chromium");

  const runPdfBrowserIndex = browserStepNames.indexOf("Test built PDF decoders in Chromium");
  assert.ok(runPdfBrowserIndex > runLmsBrowserIndex && runLmsBrowserIndex >= 0);

  assert.ok(downloadPackagesIndex >= 0, "core-browser must download package-builds");
  assert.ok(
    restorePackagesIndex > downloadPackagesIndex,
    "core-browser must extract package-builds",
  );
  assert.ok(downloadAdaptersIndex >= 0, "core-browser must download browser-consumer-bundles");
  assert.ok(
    restoreAdaptersIndex > downloadAdaptersIndex,
    "core-browser must extract browser-consumer-bundles",
  );
  assert.ok(installChromiumIndex >= 0, "core-browser must install Chromium");
  assert.ok(
    runLmsBrowserIndex > installChromiumIndex,
    "LMS learner bundle test must run after Chromium install",
  );
  assert.ok(
    runLmsBrowserIndex > restorePackagesIndex && runLmsBrowserIndex > restoreAdaptersIndex,
    "LMS learner bundle test must run after package and adapter artifact extraction",
  );

  const downloadPackages = browserJob.steps[downloadPackagesIndex];
  assert.equal(downloadPackages.with.name, "package-builds");
  assert.equal(downloadPackages.with.path, ".tmp/package-builds");
  assert.equal(
    browserJob.steps[restorePackagesIndex].run,
    "tar -xzf .tmp/package-builds/package-builds.tgz",
  );

  const downloadAdapters = browserJob.steps[downloadAdaptersIndex];
  const restoreAdapters = browserJob.steps[restoreAdaptersIndex];
  const runLmsBrowser = browserJob.steps[runLmsBrowserIndex];

  assert.equal(downloadAdapters.with.name, "browser-consumer-bundles");
  assert.equal(downloadAdapters.with.path, ".tmp/browser-consumer-bundles");
  assert.equal(
    restoreAdapters.run,
    "tar -xzf .tmp/browser-consumer-bundles/browser-consumer-bundles.tgz",
  );
  assert.equal(runLmsBrowser.run, "node --test scripts/lms-learner-bundle.browser.test.mjs");

  const runPdfBrowser = browserJob.steps[runPdfBrowserIndex];
  assert.equal(runPdfBrowser.run, "node --test scripts/pdf-decoder-bundle.browser.test.mjs");

  const shardCondition = runLmsBrowser.if;
  const hostIndex = browserStepNames.indexOf("Test authoring and Playground bundles in Chromium");
  assert.ok(hostIndex > runLmsBrowserIndex);
  const hostStep = browserJob.steps[hostIndex];
  assert.equal(hostStep.if, shardCondition);
  assert.equal(hostStep["continue-on-error"], undefined);
  assert.equal(
    hostStep.run,
    "node --test scripts/lms-authoring-bundle.browser.test.mjs scripts/playground-bundle.browser.test.mjs",
  );
  assert.equal(runPdfBrowser.if, shardCondition);
  const shardMatch = /^\$\{\{\s*matrix\.shard\s*==\s*'([^']+)'\s*\}\}$/.exec(shardCondition ?? "");
  assert.ok(
    shardMatch,
    `LMS learner bundle test must run on a single shard condition, got: ${shardCondition}`,
  );
  assert.ok(
    browserJob.strategy.matrix.shard.includes(shardMatch[1]),
    `Selected shard ${shardMatch[1]} must exist in core-browser strategy.matrix.shard`,
  );
  assert.equal(downloadAdapters.if, shardCondition);
  assert.equal(restoreAdapters.if, shardCondition);

  for (const [jobName, job] of Object.entries(workflow.jobs)) {
    if (jobName === "build" || jobName === "core-browser") continue;
    for (const step of job.steps ?? []) {
      assert.notEqual(
        step.with?.name,
        "browser-consumer-bundles",
        `Unrelated job ${jobName} must not download browser-consumer-bundles`,
      );
      assert.doesNotMatch(
        step.run ?? "",
        /(?:lms-learner-bundle|lms-authoring-bundle|playground-bundle|pdf-decoder-bundle)\.browser\.test\.mjs/,
        `Job ${jobName} must not invoke built browser consumer tests`,
      );
    }
  }

  assert.deepEqual(toolingJob.needs, "classify");
  const viteConfig = readFileSync(resolve(REPOSITORY_ROOT, "vite.config.ts"), "utf8");
  const workspaceConfig = parseYaml(
    readFileSync(resolve(REPOSITORY_ROOT, "pnpm-workspace.yaml"), "utf8"),
  );
  const moodleViteConfig = readFileSync(
    resolve(REPOSITORY_ROOT, "adapters/moodle/vite.config.ts"),
    "utf8",
  );
  const xblockViteConfig = readFileSync(
    resolve(REPOSITORY_ROOT, "adapters/xblock/vite.config.ts"),
    "utf8",
  );
  const moodleManifest = JSON.parse(
    readFileSync(resolve(REPOSITORY_ROOT, "adapters/moodle/package.json"), "utf8"),
  );
  const xblockManifest = JSON.parse(
    readFileSync(resolve(REPOSITORY_ROOT, "adapters/xblock/package.json"), "utf8"),
  );
  assert.match(viteConfig, /"verify:build":\s*"vp run -r build"/);
  assert.doesNotMatch(
    viteConfig,
    /(?:lms-learner-bundle|lms-authoring-bundle|playground-bundle|pdf-decoder-bundle)\.browser\.test\.mjs/,
  );
  assert.ok(workspaceConfig.packages.includes("adapters/*"));
  assert.match(moodleManifest.scripts.build, /\bbuild:unchecked\b/);
  assert.match(xblockManifest.scripts.build, /\bbuild:unchecked\b/);
  assert.match(moodleViteConfig, /outDir:\s*"scaffold\/public"/);
  assert.match(xblockViteConfig, /outDir:\s*"scaffold_xblock\/public"/);
});

test("CI runs the three-engine component matrix once alongside the Chromium shards", () => {
  const job = coreBrowserJob(loadWorkflow().workflow);
  const shard = job.steps.findIndex((step) => step.name === "Test Core browser shard in Chromium");
  const install = job.steps.findIndex((step) => step.name === "Install Firefox and WebKit");
  const matrix = job.steps.filter((step) => step.name === "Test Core component matrix");
  assert.ok(shard >= 0 && install > shard);
  assert.equal(matrix.length, 1);
  assert.ok(job.steps.indexOf(matrix[0]) > install);
  assert.ok(job.strategy.matrix.shard.includes("2/2"));
  for (const step of [job.steps[install], matrix[0]]) {
    assert.equal(step.if, "${{ matrix.shard == '2/2' }}");
    assert.equal(step["continue-on-error"], undefined);
  }
  assert.equal(
    job.steps[install].run,
    "vp exec --filter @scaffold/core -- playwright install --with-deps firefox webkit",
  );
  assert.equal(matrix[0]["working-directory"], "packages/core");
  assert.equal(matrix[0].env.SCAFFOLD_REQUIRE_BROWSER_MATRIX, "1");
  assert.equal(
    matrix[0].run.trim(),
    [
      "vp exec tsc --noEmit -p browser-matrix/tsconfig.json",
      "vp test run --config browser-matrix/vite.config.ts --retry=0",
    ].join("\n"),
  );
});

test("guard review metadata comes from an isolated read-only job", () => {
  const { workflow } = loadWorkflow();
  const review = workflow.jobs.guard_review;
  assert.deepEqual(review.permissions, { "pull-requests": "read" });
  assert.equal(review.steps.length, 1);
  assert.equal(review.steps[0].uses, undefined);
  assert.match(review.steps[0].run, /gh api --paginate --slurp.*\/reviews/);
  assert.match(review.steps[0].run, /gh api --paginate --slurp.*\/commits/);
  assert.ok(workflow.jobs.status.needs.includes("guard_review"));
  const check = workflow.jobs.static.steps.find(
    (step) => step.name === "Check guard policy and debt",
  );
  assert.equal(check.run, "vp run check:guards");
  assert.equal(check.if, "${{ !cancelled() }}");
  assert.equal(check["continue-on-error"], undefined);
  assert.match(check.env.GUARD_BASE, /pull_request\.base\.sha/);
  assert.match(check.env.GUARD_PR_REVIEW, /needs\.guard_review\.outputs\.metadata/);
  assert.equal(Object.hasOwn(workflow.on, "pull_request_target"), false);
});

test("Required CI rejects missing, skipped and failed jobs for the selected changes", () => {
  const { workflow } = loadWorkflow();
  const status = workflow.jobs.status;
  const jobs = Object.keys(workflow.jobs).filter((name) => name !== "status");
  assert.deepEqual(new Set(status.needs), new Set(jobs));
  assert.equal(status["continue-on-error"], undefined);
  assert.equal(status.if, "${{ !cancelled() }}");
  const [step] = status.steps;
  assert.equal(step.shell, "bash");
  assert.equal(step.if, undefined);
  assert.equal(step["continue-on-error"], undefined);
  assert.deepEqual(step.env, { JOBS: "${{ toJSON(needs) }}", EVENT: "${{ github.event_name }}" });
  for (const name of jobs) assert.equal(workflow.jobs[name]["continue-on-error"], undefined);

  function check(results, event = "pull_request") {
    return spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
      env: { PATH: process.env.PATH, JOBS: JSON.stringify(results), EVENT: event },
      encoding: "utf8",
    });
  }
  const all = Object.fromEntries(jobs.map((name) => [name, { result: "success" }]));
  all.classify.outputs = { code: "true", docs: "true" };
  const valid = check(all);
  assert.equal(valid.status, 0, valid.stderr);
  for (const name of jobs) {
    for (const result of ["skipped", "failure", "cancelled"]) {
      const invalid = check({ ...all, [name]: { ...all[name], result } });
      assert.equal(invalid.status, 1, `${name} ${result}`);
      assert.ok(invalid.stderr.includes(name), invalid.stderr);
    }
  }
  const docsOnly = Object.fromEntries(jobs.map((name) => [name, { result: "skipped" }]));
  docsOnly.classify = { result: "success", outputs: { code: "false", docs: "true" } };
  docsOnly.docs = { result: "success" };
  assert.equal(check(docsOnly).status, 0);
  const push = {
    ...all,
    classify: { result: "success", outputs: { code: "true", docs: "false" } },
    docs: { result: "skipped" },
    guard_review: { result: "skipped" },
  };
  assert.equal(check(push, "push").status, 0);
  assert.equal(check(push, "workflow_dispatch").status, 0);
  assert.equal(check({ ...push, build: undefined }, "push").status, 1);
  assert.equal(check({ ...docsOnly, classify: { result: "success", outputs: {} } }).status, 1);
  assert.equal(check({ ...docsOnly, build: { result: "failure" } }).status, 1);
});

test("CI executes each selected frontend check without optional steps or partial shards", () => {
  const { workflow } = loadWorkflow();
  const commands = {
    docs: ["vp run verify:docs"],
    build: ["vp run verify:build", "vp run --ignore-depends-on verify:assets"],
    static: ["vp run --ignore-depends-on verify:static"],
    architecture: ["vp run verify:architecture"],
    artifacts: ["vp run verify:artifacts"],
    tooling: ["vp run verify:tooling"],
    "workspace-tests": ["vp run --concurrency-limit 2 --filter '!@scaffold/core' test"],
    "core-unit": [
      'vp exec --filter @scaffold/core -- vp test run --project unit --shard "${{ matrix.shard }}"',
    ],
    "core-browser": [
      'vp exec --filter @scaffold/core -- vp test run --project browser --shard "${{ matrix.shard }}"',
    ],
  };
  for (const [name, checks] of Object.entries(commands)) {
    const job = workflow.jobs[name];
    for (const run of checks) {
      const steps = job.steps.filter((step) => step.run === run);
      assert.equal(steps.length, 1, run);
      assert.equal(steps[0].if, undefined, run);
      assert.equal(steps[0]["continue-on-error"], undefined, run);
    }
  }
  for (const name of ["core-unit", "core-browser"]) {
    assert.deepEqual(workflow.jobs[name].strategy.matrix, { shard: ["1/2", "2/2"] });
  }
});
