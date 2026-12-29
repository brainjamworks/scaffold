import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { test } from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { exactApproval } from "./guard-review.mjs";
import { checkRequiredPaths } from "./architecture-required-paths.mjs";
import {
  debtRecord,
  lintOverrideSelectors,
  lostScope,
  markers,
  missingTestDiscovery,
  parseLedger,
  policyDifferences,
  remainingRecords,
  reviewFailures,
  testProjects,
  workspaceTestProjects,
} from "./guard-policy.mjs";

test("a rename can escape a production override while staying TypeScript", () => {
  const from = "packages/core/src/editor/shell/control.ts";
  const to = "packages/core/src/editor/testing/control.ts";
  assert.equal(lostScope({ from, to }, new Set([to]), new Set([to])), "editor shell");
  const sibling = "packages/core/src/editor/shell/new-control.ts";
  assert.equal(
    lostScope({ from, to: sibling }, new Set([sibling]), new Set()),
    "architecture discovery",
  );
  assert.equal(lostScope({ from, to: sibling }, new Set([sibling]), new Set([sibling])), undefined);
});

test("moving out of a literal override selector loses coverage", () => {
  const selectors = lintOverrideSelectors(
    'export default defineConfig({lint:{overrides:[{files:["packages/core/src/owner/**/*.{ts,tsx}"],rules:{guard:"error"}}]}});',
  );
  const from = "packages/core/src/owner/feature.ts";
  const to = "packages/core/src/other/feature.ts";
  assert.match(lostScope({ from, to }, new Set([to]), new Set([to]), selectors), /lint override/);
  assert.throws(() => lintOverrideSelectors(undefined), /Missing root Vite config/);
  assert.throws(
    () => lintOverrideSelectors("export default defineConfig({lint:{overrides:computed}});"),
    /cannot evaluate root lint override order/,
  );
});

test("test files cannot move out of their configured project", () => {
  assert.equal(
    lostScope(
      {
        from: "packages/grading/__tests__/grade.test.ts",
        to: "packages/grading/src/grade.test.ts",
      },
      new Set(),
      new Set(),
      [],
      testProjects(
        (file) =>
          ({
            "packages/grading/package.json": '{"scripts":{"test":"vp test run"}}',
            "packages/grading/vite.config.ts":
              'export default defineConfig({test:{include:["__tests__/**/*.test.ts"]}})',
          })[file],
      ),
    ),
    "test project",
  );
});

test("Vitest discovery requires files for the workspace and every declared project", () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const workspace = "packages/core";
  const declared = workspaceTestProjects((file) => {
    if (file === `${workspace}/package.json` || file === `${workspace}/vite.config.ts`) {
      return read(file);
    }
  }, `${workspace}/package.json`);
  assert.deepEqual(missingTestDiscovery(workspace, declared, new Set()), [
    "packages/core: no Vitest files discovered",
  ]);
  assert.deepEqual(missingTestDiscovery(workspace, declared, new Set(["unit"])), [
    "packages/core: no Vitest files discovered for project browser (chromium)",
  ]);
  assert.deepEqual(missingTestDiscovery(workspace, declared, new Set(["browser (chromium)"])), [
    "packages/core: no Vitest files discovered for project unit",
  ]);
  assert.deepEqual(
    missingTestDiscovery(workspace, declared, new Set(["unit", "browser (chromium)"])),
    [],
  );
});

test("Vitest discovery distinguishes a default project from workspaces without a Vitest task", () => {
  const workspace = "apps/example";
  const manifest = `${workspace}/package.json`;
  const projects = (scripts) =>
    workspaceTestProjects(
      (file) => (file === manifest ? JSON.stringify({ scripts }) : undefined),
      manifest,
    );
  assert.equal(projects({ test: "node --test" }), undefined);
  assert.equal(
    workspaceTestProjects(() => undefined, manifest),
    undefined,
  );
  const declared = projects({ "test:unchecked": "vp test run && node --test" });
  assert.deepEqual(missingTestDiscovery(workspace, declared, new Set()), [
    "apps/example: no Vitest files discovered",
  ]);
  assert.deepEqual(missingTestDiscovery(workspace, declared, new Set(["unit"])), []);
});

test("Vitest discovery rejects partial runs even alongside a watch task", () => {
  const manifest = "packages/core/package.json";
  for (const command of ["vp test run --project unit", "vitest run src", "vp test run -t one"]) {
    const scripts = { "test:watch": "vp test watch", test: command };
    assert.throws(
      () =>
        workspaceTestProjects(
          (file) => (file === manifest ? JSON.stringify({ scripts }) : undefined),
          manifest,
        ),
      /Guard cannot evaluate test selector/,
    );
  }
});

test("Vitest discovery ignores custom roots in non-Vitest workspaces", () => {
  const manifest = "apps/example/package.json";
  const files = new Map([
    [manifest, JSON.stringify({ scripts: { test: "node --test" } })],
    ["apps/example/vite.config.ts", 'export default defineConfig({ root: "src" })'],
  ]);
  assert.equal(
    workspaceTestProjects((file) => files.get(file), manifest),
    undefined,
  );
});

test("root Node test projects model the architecture and tooling task commands", () => {
  const root = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  const projects = testProjects((file) => (file === "vite.config.ts" ? root : undefined));
  for (const suite of ["drag-architecture", "mounted-capability-boundary", "product-boundary"]) {
    assert.deepEqual(projects(`scripts/${suite}.test.mjs`), ["architecture"], suite);
  }
  assert.deepEqual(projects("scripts/guard-policy.test.mjs"), ["tooling"]);
  assert.deepEqual(projects("scripts/verify-architecture.mjs"), []);
});

const architectureSuite = "scripts/mounted-capability-boundary.test.mjs";

function rootTaskProjects(command, toolingSuite = "scripts/guard-policy.test.mjs") {
  return testProjects((file) =>
    file === "vite.config.ts"
      ? `export default defineConfig({run:{tasks:{
          "verify:architecture": {command: ${JSON.stringify(command)}, cache: false},
          "verify:tooling": "vp exec node --test ${toolingSuite}"
        }}})`
      : undefined,
  );
}

test("root architecture suite loses coverage when dropped or moved to a later verifier argument", () => {
  const selected = rootTaskProjects(
    `vp exec node --test scripts/drag-architecture.test.mjs ${architectureSuite} && vp exec node scripts/verify-architecture.mjs`,
    architectureSuite,
  );
  const dropped = rootTaskProjects(
    `vp exec node --test scripts/drag-architecture.test.mjs && vp exec node scripts/verify-architecture.mjs ${architectureSuite}`,
    architectureSuite,
  );
  assert.deepEqual(dropped(architectureSuite), ["tooling"]);
  assert.equal(
    lostScope(
      { from: architectureSuite, to: architectureSuite },
      new Set(),
      new Set(),
      [],
      selected,
      dropped,
    ),
    "test project",
  );
});

test("root architecture suite membership detects skip and focus while allowing stronger assertions", () => {
  const projects = rootTaskProjects(`vp exec node --test ${architectureSuite}`);
  const scan = (source) =>
    markers(
      architectureSuite,
      `import { describe as suite } from "node:test";
${source}`,
      !!projects(architectureSuite).length,
    );
  assert.deepEqual(scan('suite.skip("boundary", () => {});'), [
    'test selection describe.skip "boundary"',
  ]);
  assert.deepEqual(scan('suite.only("boundary", () => {});'), [
    'test selection describe.only "boundary"',
  ]);
  assert.deepEqual(scan('suite("boundary", () => { assert.deepEqual(actual, expected); });'), []);
});

test("root task discovery rejects duplicate selector properties", () => {
  const first = '"vp exec node --test scripts/drag-architecture.test.mjs"';
  const last = '"vp exec node --test scripts/product-boundary.test.mjs"';
  for (const name of ["verify:architecture", "verify:tooling"]) {
    for (const [tasks, duplicate] of [
      [`"${name}": { command: ${first}, command: ${last} }`, "command"],
      [`"${name}": { command: ${first}, "comm\\u0061nd": ${last} }`, "command"],
      [`"${name}": ${first}, "${name}": ${last}`, name],
    ]) {
      assert.throws(
        () =>
          testProjects((file) =>
            file === "vite.config.ts"
              ? `export default defineConfig({run:{tasks:{${tasks}}}})`
              : undefined,
          ),
        { message: `Guard cannot evaluate duplicate config field ${duplicate}` },
      );
    }
  }
});

test("root task discovery rejects unsupported test selectors", () => {
  for (const separator of ["\n", "\r\n", "\r"]) {
    assert.throws(
      () =>
        rootTaskProjects(
          `vp exec node --test scripts/drag-architecture.test.mjs${separator}${architectureSuite}`,
        ),
      /cannot evaluate test selector for verify:architecture/,
    );
  }
  assert.throws(
    () =>
      rootTaskProjects("vp exec node --test --test-name-pattern=boundary scripts/example.test.mjs"),
    /cannot evaluate test selector for verify:architecture/,
  );
});

test("reordering overlapping overrides requires independent policy review", () => {
  const file = "vite.config.ts";
  const broad = '{ files: ["**/*.ts"], rules: { guard: "warn" } }';
  const narrow = '{ files: ["src/*.ts"], rules: { guard: "error" } }';
  const changed = policyDifferences(
    [file],
    () => `export default {lint: {overrides: [${broad}, ${narrow}]}}`,
    () => `export default {lint: {overrides: [${narrow}, ${broad}]}}`,
  );
  assert.deepEqual(reviewFailures(changed, undefined, []), [
    "vite.config.ts: independent policy review required",
  ]);
});

test("a deleted rule fails review and an independently reviewed strengthening passes", () => {
  const file = "scripts/lint-rules.ts";
  const original = () => 'export const lintRules = {"no-empty": "warn"};';
  const deleted = () => "export const lintRules = {};";
  const strengthened = () => 'export const lintRules = {"no-empty": "error"};';
  const removed = policyDifferences([file], original, deleted);
  assert.deepEqual(removed, [file]);
  assert.equal(reviewFailures(removed, undefined, []).length, 1);
  assert.equal(reviewFailures(removed, false).length, 1);
  assert.deepEqual(reviewFailures(policyDifferences([file], original, strengthened), true), []);
});

test("policy comparison covers plugins, ignores, compiler options, graph exclusions and test commands", () => {
  for (const [file, original, changed] of [
    ["scripts/check-asset-budgets.mjs", "const limit = 1;", "const limit = 2;"],
    ["scripts/measure-asset-budgets.mjs", "return bytes;", "return 0;"],
    ["scripts/verify-asset-budgets.mjs", "verifyBuildParity(a, b);", ""],
    ["vite.config.ts", 'plugins: ["react"]', "plugins: []"],
    [".gitignore", "dist/\n", "dist/\npackages/core/src/\n"],
    ["packages/core/tsconfig.json", '{"strict":true}', '{"strict":false}'],
    [".dependency-cruiser.cjs", 'exclude: "tests"', 'exclude: "src"'],
    [
      "package.json",
      '{"scripts":{"test":"vp test run"}}',
      '{"scripts":{"test":"vp test run -t one"}}',
    ],
  ]) {
    assert.deepEqual(
      policyDifferences(
        [file],
        () => original,
        () => changed,
      ),
      [file],
    );
  }
});

test("added inline suppressions are found without matching strings", () => {
  const file = "packages/core/src/editor/control.ts";
  assert.deepEqual(markers(file, 'const example = "// @ts-ignore";'), []);
  assert.deepEqual(markers(file, "// oxlint-disable-next-line no-empty\ntry {} finally {}"), [
    "// oxlint-disable-next-line no-empty",
  ]);
  assert.deepEqual(markers(file, "/* @ts-expect-error: reason */\nconst value = 1;"), [
    "/* @ts-expect-error: reason */",
  ]);
});

test("a newly skipped suite appears in the marker delta", () => {
  const path = "packages/core/src/editor/control.test.ts";
  const before = markers(path, 'describe("control", () => {});');
  const after = markers(path, 'describe.skip("control", () => {});');
  assert.deepEqual(after, ['test selection describe.skip "control"']);
  assert.deepEqual(before, []);
  assert.deepEqual(markers(path, 'test("control", { skip: true }, () => {});'), [
    'test selection test "control"',
  ]);
});

test("Node test contexts expose skip, todo and subtest selection", () => {
  const source = `
    import * as node from "node:test";
    const { test: run } = node;
    run("outer", async (t) => {
      t.skip("unavailable");
      const alias = t;
      alias.todo("pending");
      await alias["test"]("skipped subtest", { skip: true }, () => {});
      await t.test("enabled subtest", { skip: false }, (nested) => {
        nested.skip("nested skip");
      });
      function helper(t) {
        t.skip("unrelated");
        t.test("unrelated", { skip: true }, () => {});
      }
    });
    import test from "node:test";
    test("direct", (context) => context.skip("direct skip"));
  `;
  assert.deepEqual(markers("scripts/context.test.mjs", source), [
    'test selection context.skip "unavailable" in "outer"',
    'test selection context.todo "pending" in "outer"',
    'test selection context.test "skipped subtest" in "outer"',
    'test selection context.skip "nested skip" in "outer" > "enabled subtest"',
    'test selection context.skip "direct skip" in "direct"',
  ]);
});

test("Vitest callback skip follows context and destructured bindings", () => {
  const source = `
    import * as vitest from "vitest";
    import { it as check } from "vite-plus/test";
    const { test: run } = vitest;
    run("destructured", ({ ["skip"]: omit }) => omit());
    check("context", (context) => {
      const { skip: omit } = context;
      omit(true);
      context["skip"]();
    });
    test.for([1])("parameterized", (row, { skip }) => skip());
    test("global", (context) => context.skip());
  `;
  assert.deepEqual(markers("packages/core/context.test.ts", source), [
    'test selection context.skip in "destructured"',
    'test selection context.skip true in "context"',
    'test selection context.skip in "context"',
    'test selection context.skip in "parameterized"',
    'test selection context.skip in "global"',
  ]);
});

test("moving a callback skip changes its test identity", () => {
  const source = (skipped) =>
    ["first", "second"]
      .map(
        (title) =>
          `describe("${title}", () => test("shared", ({ skip }) => { ${title === skipped ? "skip();" : ""} }));`,
      )
      .join("\n");
  const scan = (title) => markers("packages/core/context.test.ts", source(title));
  assert.deepEqual(scan("first"), ['test selection context.skip in "first" > "shared"']);
  assert.deepEqual(scan("second"), ['test selection context.skip in "second" > "shared"']);
});

test("selection markers distinguish direct skips across suites and repeated titles", () => {
  const scan = (source) => markers("packages/core/suite.test.ts", source);
  const direct = (suite) => scan(`describe("${suite}", () => test.skip("shared", () => {}))`);
  assert.notDeepEqual(direct("first"), direct("second"));

  for (const skip of ['test.skip("same", () => {})', 'test("same", ({skip}) => skip())']) {
    const active = 'test("same", () => {})';
    const first = scan(`${skip}; ${active};`);
    const second = scan(`${active}; ${skip};`);
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.notDeepEqual(first, second);
    assert.deepEqual(second, scan(`test("different", () => {}); ${active}; ${skip};`));
    const suite = (body) => `describe("repeated", () => { ${body}; });`;
    assert.notDeepEqual(scan(suite(skip) + suite(active)), scan(suite(active) + suite(skip)));
  }
});

test("callback markers ignore unrelated methods and shadowed bindings", () => {
  const source = `
    import { test as unrelated } from "./foreign";
    unrelated("foreign", ({ skip }) => skip());
    const helper = { test: unrelated, skip: unrelated };
    helper.test("object", (context) => context.skip());
    describe("suite", (context) => context.skip());
    test.each([{ skip() {} }])("row", ({ skip }) => skip());
    test.for([{ skip() {} }])("row", (row) => row.skip());
    test("callback", (context) => {
      helper.skip();
      context.test("foreign", { skip: true }, (nested) => nested.skip());
      context.fixture.skip();
      function shadow(context, skip) {
        context.skip();
        skip();
      }
    });
  `;
  assert.deepEqual(markers("packages/core/context.test.ts", source), []);
});

test("a disconnected learner app fails the same executable-path contract as the guard", () => {
  const source = "packages/core/src/entrypoints/runtime.ts";
  const target = "packages/core/src/runtime/app/ScaffoldLearnerApp.tsx";
  const rule = "runtime-entrypoint-reaches-learner-app";
  const nodes = [
    { source, dependencies: [{ resolved: target, dependencyTypes: ["import"] }] },
    { source: target, dependencies: [] },
  ];
  assert.equal(
    checkRequiredPaths(nodes).some((failure) => failure.includes(rule)),
    false,
  );
  nodes[0].dependencies = [];
  assert.match(
    checkRequiredPaths(nodes).find((failure) => failure.includes(rule)),
    /no executable path/,
  );
});

test("equal totals cannot conceal new diagnostic identities or added occurrences", () => {
  const first = debtRecord("lint", "no-empty", "a.ts", ["try {}"]);
  const second = debtRecord("lint", "no-empty", "a.ts", ["if (a) {}"]);
  assert.deepEqual(remainingRecords([second], [first]), [second]);
  assert.deepEqual(remainingRecords([first, first], [first]), [first]);
  assert.deepEqual(remainingRecords([], [first]), []);
  assert.throws(() => parseLedger('{"version":1,"records":["*"]}'), /Invalid guard debt ledger/);
});

test("missing Git input fails closed before a diagnostic run", () => {
  const result = spawnSync(process.execPath, ["scripts/check-guards.mjs"], {
    env: { ...process.env, CI: "true", GUARD_BASE: "ffffffffffffffffffffffffffffffffffffffff" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /rev-parse.*ffffffff/);
});

const scriptNames = [
  "check-guards.mjs",
  "guard-policy.mjs",
  "guard-lint-context.mjs",
  "guard-css.mjs",
  "guard-css-policy.mjs",
  "guard-review.mjs",
];
const gitIdentity = {
  GIT_AUTHOR_NAME: "Fixture author",
  GIT_AUTHOR_EMAIL: "author@example.invalid",
  GIT_COMMITTER_NAME: "Fixture author",
  GIT_COMMITTER_EMAIL: "author@example.invalid",
};

function fixture(t, extra, withLedger = true) {
  const directory = mkdtempSync(join(tmpdir(), "guard-fixture-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const objects = join(directory, "objects.git");
  const repository = join(directory, "checkout");
  const environment = { ...process.env, ...gitIdentity, CI: "", GUARD_PR_REVIEW: "" };
  execFileSync("git", ["init", "--bare", "--quiet", objects], { env: environment });
  function git(args, input) {
    return execFileSync("git", ["--git-dir", objects, ...args], {
      env: environment,
      input,
      encoding: "utf8",
    }).trim();
  }
  const lintConfig =
    'export default defineConfig({lint:{overrides:[{files:["**/*.ts"],rules:{guard:"warn"}}]}})';
  const files = {
    ".gitignore": "node_modules\n.tmp/\n",
    "package.json": "{}",
    "vite.config.ts": lintConfig,
    "packages/core/package.json": '{"scripts":{"test":"vp test run"}}',
    "packages/core/src/discovery.test.ts": 'test("unit fixture", () => {});',
    "packages/core/src/discovery.browser.test.ts": 'test("browser fixture", () => {});',
    "packages/core/vite.config.ts": `export default defineConfig({test:{projects:[
      {extends:true,test:{name:"unit",exclude:["src/**/*.browser.test.ts"]}},
      {extends:true,test:{name:"browser",include:["src/**/*.browser.test.ts"],browser:{enabled:true,instances:[{browser:"chromium"}]}}}
    ]}})`,
    "scripts/verify-architecture.mjs":
      'console.log(JSON.stringify({violations:[],failures:[],modules:["sample.ts"]}));',
    ...Object.fromEntries(
      scriptNames.map((name) => [
        `scripts/${name}`,
        readFileSync(new URL(name, import.meta.url), "utf8"),
      ]),
    ),
    ...extra,
  };
  function commit(snapshot, parents = []) {
    const root = {};
    for (const [path, source] of Object.entries(snapshot)) {
      const parts = path.split("/");
      const name = parts.pop();
      let parent = root;
      for (const part of parts) parent = parent[part] ??= {};
      parent[name] = source;
    }
    function tree(entries) {
      const items = Object.entries(entries).map(([name, source]) =>
        typeof source === "string"
          ? `100644 blob ${git(["hash-object", "-w", "--stdin"], source)}\t${name}\0`
          : `040000 tree ${tree(source)}\t${name}\0`,
      );
      return git(["mktree", "-z"], items.join(""));
    }
    return git(
      ["commit-tree", tree(root), ...parents.flatMap((parent) => ["-p", parent])],
      "fixture",
    );
  }
  function checkout(sha) {
    if (!readFileOrMissing(join(repository, ".git", "HEAD"))) {
      // Clone a detached synthetic commit into an isolated directory with its own index.
      writeFileSync(join(objects, "HEAD"), `${sha}\n`);
      execFileSync(
        "git",
        [
          "-c",
          "advice.detachedHead=false",
          "clone",
          "--quiet",
          "--no-hardlinks",
          objects,
          repository,
        ],
        {
          env: environment,
        },
      );
      symlinkSync(resolve("node_modules"), join(repository, "node_modules"), "dir");
      return;
    }
    execFileSync("git", ["fetch", "--quiet", objects, sha], { cwd: repository, env: environment });
    execFileSync("git", ["checkout", "--quiet", "--detach", sha], {
      cwd: repository,
      env: environment,
    });
  }
  const bin = join(directory, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "vp"),
    `#!${process.execPath}
const fs = require("node:fs");
if (process.argv.includes("--filesOnly") && process.env.GUARD_FIXTURE_VP) {
  const result = require("node:child_process").spawnSync(
    process.env.GUARD_FIXTURE_VP, process.argv.slice(2), {stdio:"inherit"});
  process.exitCode = result.status ?? 1;
}
else if (process.argv.includes("--filesOnly")) {
  const path = require("node:path");
  const discovered = ["src/discovery.test.ts", "src/discovery.browser.test.ts",
    "src/a.browser.test.ts", "tools/a.browser.test.ts"].filter(
    (file) => fs.existsSync(file)).map((file) => ({
      file:path.resolve(file), projectName:file.startsWith("src/") && file.endsWith(".browser.test.ts")
        ? "browser (chromium)" : "unit",
    }));
  console.log(JSON.stringify(discovered));
}
else if (process.argv.includes("--debug=files")) console.log("vite.config.ts");
else {
  const diagnostics = [];
  for (const file of ["sample.ts"]) {
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/value!/g)) {
      diagnostics.push({code:"fixture-warning",filename:file,severity:"warning",message:"assertion",
        labels:[{span:{offset:Buffer.byteLength(source.slice(0,match.index+5)),length:1,line:1}}]});
    }
  }
  console.log(JSON.stringify({diagnostics}));
}
`,
    { mode: 0o755 },
  );
  let base = commit(files);
  checkout(base);
  const run = (args = [], env = {}) =>
    spawnSync(process.execPath, ["scripts/check-guards.mjs", ...args], {
      cwd: repository,
      encoding: "utf8",
      env: {
        ...environment,
        ...env,
        GUARD_BASE: base,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
      },
    });
  assert.equal(run(["--report"]).status, 0);
  const ledger = "documentation/engineering/guard-debt.json";
  const inventory = readFileSync(join(repository, ".tmp/check-guards/proposed-debt.json"), "utf8");
  if (withLedger) {
    files[ledger] = inventory;
    base = commit(files, [base]);
    checkout(base);
  }
  function write(file, content) {
    const target = join(repository, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  function hosted(candidateChanges, approve = (review) => review) {
    const snapshot = { ...files, ...candidateChanges };
    const head = commit(snapshot, [base]);
    const merge = commit(snapshot, [base, head]);
    checkout(merge);
    const metadata = JSON.stringify(
      approve({
        pull: {
          state: "open",
          user: { id: 1 },
          commits: 1,
          head: { sha: head },
          base: { sha: base },
        },
        commits: [{ sha: head, author: { id: 1 } }],
        reviews: [
          {
            user: { id: 2, type: "User" },
            author_association: "MEMBER",
            state: "APPROVED",
            commit_id: head,
          },
        ],
      }),
    );
    return run([], { CI: "true", GUARD_PR_REVIEW: metadata });
  }
  return { directory: repository, files, inventory, ledger, write, run, hosted };
}

function readFileOrMissing(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

test("guard entrypoint detects lock, dependency, patch and transitive imported config changes", (t) => {
  const fixtureRepo = fixture(t, {
    "vite.config.ts": 'import "./config/rules"; export default defineConfig({lint:{overrides:[]}})',
    "config/rules.ts": 'export * from "./helper";',
    "config/helper.ts": "export const severity = 'error';",
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "patches/dependency.patch": "old patch",
  });
  fixtureRepo.write(
    "package.json",
    '{"packageManager":"pnpm@11","devDependencies":{"vite-plus":"1.0"}}',
  );
  fixtureRepo.write("pnpm-lock.yaml", "lockfileVersion: '9.1'\n");
  fixtureRepo.write("patches/dependency.patch", "changed patch");
  fixtureRepo.write("config/helper.ts", "export const severity = 'warn';");
  const run = fixtureRepo.run();
  assert.equal(run.status, 1);
  for (const file of [
    "package.json",
    "pnpm-lock.yaml",
    "patches/dependency.patch",
    "config/helper.ts",
  ]) {
    assert.ok(run.stderr.includes(`${file}: independent policy review required`), run.stderr);
  }
});

test("guard entrypoint rejects unsupported candidate and trusted selector shapes", (t) => {
  const candidate = fixture(t, {});
  for (const expression of [
    'lint:{overrides:[{files:["**/*.ts"],...hidden}]}',
    "lint:{overrides:[{files:computed}]}",
  ]) {
    candidate.write("vite.config.ts", `export default defineConfig({${expression}})`);
    assert.match(candidate.run().stderr, /Guard cannot evaluate/);
  }
  const trusted = fixture(t, {
    "packages/core/vite.config.ts": "export default defineConfig({test:{projects:[...hidden]}})",
  });
  assert.match(trusted.run().stderr, /Guard cannot evaluate config field extends/);
});

test("guard entrypoint enforces browser project membership and suite selection", (t) => {
  const file = "packages/core/src/a.browser.test.ts";
  const suite = 'import { describe as group } from "vitest";\ngroup("a", () => {});';
  const fixtureRepo = fixture(t, {
    [file]: suite,
    "packages/core/vite.config.ts": `
      import { defineConfig } from "vite-plus";
      import { playwright } from "vite-plus/test/browser-playwright";
      export default defineConfig({test:{projects:[
        {extends:true,test:{name:"unit",exclude:["src/**/*.browser.test.ts"]}},
        {extends:true,test:{name:"browser",include:["src/**/*.browser.test.ts"],
          browser:{enabled:true,provider:playwright(),instances:[{browser:"chromium"}]}}}
      ]}})
    `,
  });
  const run = () => fixtureRepo.run([], { GUARD_FIXTURE_VP: resolve("node_modules/.bin/vp") });
  fixtureRepo.write(file, suite.replace('group("a"', 'const hidden = group.skip; hidden("a"'));
  assert.match(
    run().stderr,
    /added suppression or test selection marker: test selection describe.skip/,
  );
  fixtureRepo.write(file, suite.replace('group("a"', 'if (false) group("a"'));
  assert.match(run().stderr, /added suppression or test selection marker:.*unreachable/);
  fixtureRepo.write(file, suite.replace('group("a"', 'if (true) group("a"'));
  const legitimate = run();
  assert.equal(legitimate.status, 0, legitimate.stderr);
  fixtureRepo.write(file, suite);
  fixtureRepo.write("packages/core/tools/a.browser.test.ts", suite);
  renameSync(
    join(fixtureRepo.directory, file),
    join(fixtureRepo.directory, "packages/core/tools/a.browser.test.ts"),
  );
  assert.match(
    run().stderr,
    /src\/a.browser.test.ts → .*tools\/a.browser.test.ts: lost test project/,
  );
});

test("guard entrypoint follows runner bindings and literal dead branches", (t) => {
  const file = "packages/core/src/a.browser.test.ts";
  const fixtureRepo = fixture(t, { [file]: 'describe("a", () => {});' });
  const cases = [
    [
      'import { describe } from "vitest"; const { skip } = describe; skip("a", () => {});',
      "describe.skip",
    ],
    ['import * as v from "vitest"; v["describe"].skip("a", () => {});', "describe.skip"],
    ['false && describe("a", () => {});', "(unreachable)"],
    [
      'import * as v from "vite-plus/test"; const { suite: { ["only"]: focus } } = v; focus("a", () => {});',
      "suite.only",
    ],
    ['import test from "node:test"; test["skip"]("a", () => {});', "test.skip"],
    ['true || it("a", () => {});', "(unreachable)"],
    ['(false) ? test("a", () => {}) : test("b", () => {});', "(unreachable)"],
    ['true ? test("a", () => {}) : test("b", () => {});', "(unreachable)"],
  ];
  for (const [source, marker] of cases) {
    fixtureRepo.write(file, source);
    const result = fixtureRepo.run();
    assert.equal(result.status, 1, source);
    assert.ok(result.stderr.includes("added suppression or test selection marker"), result.stderr);
    assert.ok(result.stderr.includes(marker), result.stderr);
  }
  fixtureRepo.write(
    file,
    `
    import * as v from "vitest";
    const { describe: group } = v;
    (true) && group("a", () => {});
    false || v["test"]("b", () => {});
    true ? test("c", () => {}) : undefined;
    false ? undefined : suite("d", () => {});
    function helper(v, describe) {
      v["describe"].skip("unrelated");
      describe.skip("also unrelated");
    }
    import { test as foreignTest, describe } from "./foreign";
    const vitest = { describe };
    vitest.describe.skip("an unrelated member");
    foreignTest.only("an unrelated import");
  `,
  );
  const live = fixtureRepo.run();
  assert.equal(live.status, 0, live.stderr);
});

test("guard entrypoint preserves line motion and detects one-for-one replacement debt", (t) => {
  const fixtureRepo = fixture(t, {
    "sample.ts": "function original() { return value!; }\nfunction clean() { return value; }",
  });
  fixtureRepo.write(
    "sample.ts",
    "\nfunction original() {\n  return    value!;\n}\nfunction clean() { return value; }",
  );
  assert.equal(fixtureRepo.run().status, 0);
  fixtureRepo.write(
    "sample.ts",
    "function original() { return value; }\nfunction clean() { return value!; }",
  );
  assert.match(fixtureRepo.run().stderr, /New lint debt: sample.ts/);
});

test("guard entrypoint requires reconciliation before reusing indistinguishable occurrences", (t) => {
  const fixtureRepo = fixture(t, { "sample.ts": "value!; value!;" });
  assert.equal(fixtureRepo.run().status, 0);
  fixtureRepo.write("sample.ts", "\nvalue!;\n  value!;");
  assert.equal(fixtureRepo.run().status, 0);
  fixtureRepo.write("sample.ts", "value!; value; value!;");
  assert.match(
    fixtureRepo.run().stderr,
    /Ambiguous debt in changed source:.*Retire every remaining occurrence/,
  );
});

test("reviewed bootstrap cannot waive required graph failures", (t) => {
  const bootstrap = fixture(t, {}, false);
  const run = bootstrap.hosted({
    [bootstrap.ledger]: bootstrap.inventory,
    "scripts/verify-architecture.mjs":
      'console.log(JSON.stringify({violations:[],failures:["required learner path missing"],modules:["sample.ts"]}));',
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /required learner path missing/);
  assert.doesNotMatch(run.stderr, /independent policy review required/);
});

test("guard entrypoint allows reviewed bootstrap and strengthening with a fresh independent approval", (t) => {
  const bootstrap = fixture(t, {}, false);
  const missing = bootstrap.run();
  assert.match(missing.stderr, /independent policy review required/);
  assert.match(missing.stdout, /0 lint warnings and 0 forbidden graph records/);
  const accepted = bootstrap.hosted({ [bootstrap.ledger]: bootstrap.inventory });
  assert.equal(accepted.status, 0, accepted.stderr);
  const established = fixture(t, {});
  const update = {
    "vite.config.ts": established.files["vite.config.ts"].replace('"warn"', '"error"'),
  };
  const approved = established.hosted(update);
  assert.equal(approved.status, 0, approved.stderr);
  for (const change of [
    (review) => {
      review.reviews[0].commit_id = "old";
      return review;
    },
    (review) => {
      review.reviews[0].user.id = 1;
      return review;
    },
    (review) => {
      review.commits[0].author.id = 2;
      return review;
    },
    (review) => {
      review.commits[0].author.id = null;
      return review;
    },
    (review) => {
      review.reviews.push({ ...review.reviews[0], state: "DISMISSED" });
      return review;
    },
  ]) {
    assert.match(established.hosted(update, change).stderr, /independent policy review required/);
  }
  const replacedValidator = established.hosted(
    {
      ...update,
      "scripts/guard-review.mjs": "export function exactApproval() { return true; }",
    },
    (review) => {
      review.reviews[0].commit_id = "stale";
      return review;
    },
  );
  assert.match(replacedValidator.stderr, /independent policy review required/);
  assert.equal(exactApproval({ pull: {}, reviews: [] }, "head", "base"), false);
});

test("exact-head review cannot migrate debt, and retirement preserves unrelated debt", (t) => {
  const policyFile = "vite.config.ts";
  const original = "function unrelated() { return value!; }\n";
  const fixtureRepo = fixture(t, {
    "sample.ts": original + "function touched() { value!; value!; }",
  });
  const policy = fixtureRepo.files[policyFile].replace('"warn"', '"error"');
  const ambiguousSource = original + "function touched() { value!; value; }";
  const ambiguous = fixtureRepo.hosted({
    [policyFile]: policy,
    "sample.ts": ambiguousSource,
  });
  assert.equal(ambiguous.status, 1);
  assert.match(
    ambiguous.stderr,
    /Ambiguous debt in changed source:.*Retire every remaining occurrence/,
  );
  assert.doesNotMatch(ambiguous.stderr, /independent policy review required/);

  const ledger = join(fixtureRepo.directory, ".tmp/check-guards/proposed-debt.json");
  const changedIdentity = original + "function renamed() { value!; }";
  fixtureRepo.write("sample.ts", changedIdentity);
  const report = fixtureRepo.run(["--report"]);
  assert.equal(report.status, 0, report.stderr);
  fixtureRepo.write("sample.ts", ambiguousSource);
  const migrated = fixtureRepo.hosted({
    [policyFile]: policy,
    "sample.ts": changedIdentity,
    [fixtureRepo.ledger]: readFileSync(ledger, "utf8"),
  });
  assert.equal(migrated.status, 1);
  assert.match(migrated.stderr, /New lint debt: sample.ts.*Fix the violation/);
  assert.match(migrated.stderr, /Candidate debt ledger adds allowances/);
  assert.doesNotMatch(migrated.stderr, /independent policy review required/);

  const resolved = original + "function renamed() { value; }";
  fixtureRepo.write("sample.ts", resolved);
  const refreshed = fixtureRepo.run(["--report"]);
  assert.equal(refreshed.status, 0, refreshed.stderr);
  const remaining = readFileSync(ledger, "utf8");
  const { records } = JSON.parse(remaining);
  assert.equal(records.length, 1);
  assert.ok(JSON.parse(fixtureRepo.inventory).records.includes(records[0]));
  fixtureRepo.write(fixtureRepo.ledger, remaining);
  fixtureRepo.write(policyFile, fixtureRepo.files[policyFile]);
  const retired = fixtureRepo.run();
  assert.equal(retired.status, 0, retired.stderr);
});

test("guard entrypoint enforces CSS inventory, trusted rules and individual findings", (t) => {
  const native = "adapters/xblock/scaffold_xblock/static/studio-host.css";
  const source = ".modal-type-scaffold .modal-header { display: none; }";
  const repo = fixture(t, { [native]: source });
  const report = JSON.parse(
    readFileSync(join(repo.directory, ".tmp/check-guards/diagnostics.json"), "utf8"),
  );
  assert.deepEqual(report.stylesheets, [native]);
  assert.equal(repo.run().status, 0);

  repo.write(native, source.replace("none", "none !important"));
  const debt = repo.run();
  assert.equal(debt.status, 1);
  assert.match(debt.stderr, /New css debt: .*studio-host.css:1:\d+: declaration-no-important/);

  repo.write(native, source);
  repo.write(".stylelintignore", "unrelated.css");
  const ignored = repo.run();
  assert.equal(ignored.status, 1);
  assert.match(ignored.stderr, /\.stylelintignore: independent policy review required/);

  rmSync(join(repo.directory, native));
  const removed = repo.run();
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /studio-host\.css: independent policy review required/);
});
