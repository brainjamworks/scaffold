import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
import { join } from "node:path";
import { test } from "node:test";
import { collectCss } from "./guard-css.mjs";
import { policyDifferences } from "./guard-policy.mjs";

const core = "packages/core/src/component.css";
const native = "adapters/xblock/scaffold_xblock/static/studio-host.css";
const iframe = "adapters/xblock/frontend/src/inner/styles.css";
const globals = "packages/core/src/styles/globals.css";

async function lint(source, file = core) {
  return collectCss(process.cwd(), [file], () => source);
}

async function rules(source, file) {
  const { records, failures } = await lint(source, file);
  assert.deepEqual(failures, []);
  return records.map(({ rule }) => rule).sort((left, right) => left.localeCompare(right));
}

test("plain CSS supports imports, cascade layers, scoped vendor selectors, nesting and keyframes", async () => {
  assert.deepEqual(
    await rules(`
      @layer sc-reset, sc-base, sc-components, sc-overlays, sc-adapters;
      @import './theme.css' layer(sc-components);
      @layer sc-components {
        :where(.sc-course, [data-scaffold-surface="authoring"]) .ProseMirror {
          color: var(--color-ink);
          margin-inline-start: var(--space-2);
          & > p { color: currentColor; }
          & > p + p { color: currentColor; }
          .rt-Button { background: transparent; }
        }
        @keyframes sc-in { from { opacity: 0; } to { opacity: 1; } }
      }
    `),
    [],
  );
});

test("recognize layer imports, case-insensitive at-rules and first appearance order", async () => {
  const order = "@layer sc-reset, sc-base, sc-components, sc-overlays, sc-adapters;";
  assert.deepEqual(await rules("@import url('vendor.css') LaYeR(other);"), [
    "scaffold/layer-order",
  ]);
  assert.deepEqual(await rules("@IMPORT 'vendor.css' layer;"), ["scaffold/layer-order"]);
  assert.deepEqual(await rules("@LAYER other {}"), ["scaffold/layer-order"]);
  assert.deepEqual(await rules("@import 'layer(other).css' supports(color: red);"), []);
  assert.deepEqual(await rules(`@layer sc-overlays {} @layer sc-base {} ${order}`), [
    "scaffold/layer-order",
    "scaffold/layer-order",
  ]);
  assert.deepEqual(await rules(`@import 'components.css' layer(sc-components); ${order}`), [
    "scaffold/layer-order",
  ]);
  assert.deepEqual(await rules(`${order} @LAYER sc-overlays {} @layer sc-base {}`), []);
});

test("functional selectors accept explicit owned nesting in every alternative", async () => {
  assert.deepEqual(await rules(".sc-owner { :is(&) > .vendor { display: block; } }"), []);
  assert.deepEqual(
    await rules(".sc-owner { :where(&, .sc-other) > .vendor { display: block; } }"),
    [],
  );
  assert.deepEqual(await rules(".sc-owner { :is(&, .outside) > .vendor { display: block; } }"), [
    "scaffold/selector-scope",
  ]);
  assert.deepEqual(await rules(".sc-owner { :is(&) + .vendor { display: block; } }"), [
    "scaffold/selector-scope",
  ]);
});

test("detect escaped literal colour functions while leaving strings and URLs alone", async () => {
  assert.deepEqual(await rules(String.raw`.sc-owner { color: r\67 b(1 2 3); }`), [
    "scaffold/color-token",
  ]);
  assert.deepEqual(
    await rules(
      String.raw`.sc-owner { --example: "r\67 b(1 2 3)"; background: u\72 l(asset#fff); }`,
    ),
    [],
  );
});

test("allow palette tokens only at their owner and exact iframe/native boundaries", async () => {
  assert.deepEqual(await rules(":root, :host { --color-ink: oklch(.23 0 0); }", globals), []);
  assert.deepEqual(await rules("body { margin: 0; }", iframe), []);
  assert.deepEqual(
    await rules(".modal-type-scaffold .modal-header { display: none; }", native),
    [],
  );
  assert.deepEqual(await rules("body { color: currentColor; }", iframe), [
    "scaffold/selector-scope",
  ]);
  assert.deepEqual(await rules(":root { color: currentColor; }", globals), [
    "scaffold/selector-scope",
  ]);
  assert.deepEqual(await rules(".sc-course { --color-ink: #def; }"), ["scaffold/color-token"]);
});

test("report literal colors and reject selector branches that reach past the owner", async () => {
  assert.deepEqual(
    await rules(`
      .sc-course + button, :not(.sc-course), :where(.sc-course, body), .rt-Button {
        background: var(--color-canvas, #fff);
        color: red;
      }
    `),
    ["color-named", "scaffold/color-token", ...Array(4).fill("scaffold/selector-scope")],
  );
});

test("report specificity, duplicates, shorthand overrides and important despite inline disables", async () => {
  assert.deepEqual(
    await rules(`
      /* stylelint-disable */
      @layer invented {
        #outside .sc-course {
          margin-inline-start: 1rem;
          margin-inline: 2rem;
          display: grid;
          display: block !important;
          --size: 1rem;
          --size: 2rem;
        }
      }
    `),
    [
      "declaration-block-no-duplicate-custom-properties",
      "declaration-block-no-duplicate-properties",
      "declaration-block-no-shorthand-property-overrides",
      "declaration-no-important",
      "scaffold/layer-order",
      "scaffold/no-inline-suppression",
      "selector-max-specificity",
    ],
  );
});

test("distinguish a malformed stylesheet from ledger debt and require all inputs to be checked", async () => {
  const missing = "host.css";
  const result = await collectCss(process.cwd(), [core, missing, "README.md"], (file) =>
    file === core ? ".sc-course { color:" : undefined,
  );
  assert.deepEqual([...result.checked], [core]);
  assert.deepEqual(result.records, []);
  assert.equal(result.failures.length, 2);
  assert.match(result.failures[0], /Unclosed block/);
  assert.match(result.failures[1], /host.css: missing CSS lint coverage/);
});

test("finding identity survives line shifts and distinguishes declaration context", async () => {
  const source = ".sc-card { color: #abc; }";
  const [
    {
      records: [original],
    },
    {
      records: [moved],
    },
    {
      records: [changed],
    },
  ] = await Promise.all([
    lint(source),
    lint(`/* Retained context */\n${source}`),
    lint(source.replace("sc-card", "sc-dialog")),
  ]);
  assert.equal(original.key, moved.key);
  assert.notEqual(original.detail, moved.detail);
  assert.notEqual(original.key, changed.key);
});

test("trusted policy comparison covers CSS guard rules, documentation and ignore configuration", () => {
  const files = [
    "scripts/guard-css.mjs",
    "scripts/guard-css-policy.mjs",
    "scripts/guard-css.test.mjs",
    "documentation/engineering/css-policy.md",
    ".stylelintignore",
    "packages/core/.stylelintrc.json",
    "packages/core/stylelint.config.mjs",
    core,
  ];
  assert.deepEqual(
    policyDifferences(
      files,
      () => undefined,
      () => "added",
    ),
    files.slice(0, -1),
  );
});

test("live CSS moves preserve coverage and trusted removal review", (t) => {
  const root = mkdtempSync(join(tmpdir(), "scaffold-guard-css-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, source, mode) => writeFileSync(join(root, file), source, { mode });
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Guard Fixture");
  git("config", "user.email", "guard@example.invalid");
  git("config", "commit.gpgsign", "false");
  for (const path of ["scripts", "bin", "documentation", "documentation/engineering"]) {
    mkdirSync(join(root, path));
  }
  for (const script of [
    "check-guards",
    "guard-css",
    "guard-css-policy",
    "guard-policy",
    "guard-lint-context",
    "guard-review",
  ]) {
    const name = `scripts/${script}.mjs`;
    put(name, readFileSync(new URL(`../${name}`, import.meta.url)));
  }
  symlinkSync(new URL("../node_modules", import.meta.url), join(root, "node_modules"), "dir");
  put(".gitignore", "/node_modules\n/.tmp\n");
  put("vite.config.ts", "export default defineConfig({ lint: { overrides: [] } });\n");
  put("documentation/engineering/guard-debt.json", '{"version":1,"records":[]}');
  put(
    "scripts/verify-architecture.mjs",
    'console.log(JSON.stringify({violations:[],failures:[],modules:["vite.config.ts"]}));',
  );
  put(
    "bin/vp",
    `#!/bin/sh\ncase "$*" in\n  *--debug=files*) echo vite.config.ts ;;\n  *) echo '{"diagnostics":[]}' ;;\nesac\n`,
    0o755,
  );
  put("old.css", ".sc-owner { display: block; }\n");
  put("untouched.css", ".sc-other { display: block; }\n");
  git("add", ".");
  git("commit", "-qm", "Trusted CSS");
  const base = git("rev-parse", "HEAD");
  function guard(args = [], review) {
    const result = spawnSync(process.execPath, ["scripts/check-guards.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        CI: review ? "true" : "",
        GUARD_BASE: base,
        GUARD_PR_REVIEW: review ? JSON.stringify(review) : "",
        GUARD_REPORT_NAME: "fixture",
      },
    });
    if (result.error) throw result.error;
    return result;
  }

  renameSync(join(root, "old.css"), join(root, "new.css"));
  const report = guard(["--report"]);
  assert.equal(report.status, 0, report.stderr);
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, ".tmp/fixture/diagnostics.json"), "utf8")).stylesheets,
    ["new.css", "untouched.css"],
  );
  const unstaged = guard();
  assert.equal(unstaged.status, 1);
  assert.equal(unstaged.stderr.trim(), "old.css: independent policy review required");

  rmSync(join(root, "new.css"));
  const deletion = guard();
  assert.equal(deletion.status, 1);
  assert.equal(deletion.stderr.trim(), "old.css: independent policy review required");
  mkdirSync(join(root, "old.css"));
  const invalid = guard(["--report"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Guard input must be a regular file: old.css/);
  rmSync(join(root, "old.css"), { recursive: true });

  put("new.css", ".sc-owner { display: block; }\n");
  git("add", "-A");
  git("commit", "-qm", "Move stylesheet");
  const candidate = git("rev-parse", "HEAD");
  const committed = guard();
  assert.equal(committed.status, 1);
  assert.equal(committed.stderr.trim(), "old.css: independent policy review required");

  git("checkout", "-q", "--detach", base);
  git("merge", "-q", "--no-ff", "-m", "Fixture PR merge", candidate);
  const approved = guard([], {
    pull: {
      head: { sha: candidate },
      base: { sha: base },
      state: "open",
      user: { id: 1 },
      commits: 1,
    },
    commits: [{ sha: candidate, author: { id: 1 } }],
    reviews: [
      {
        state: "APPROVED",
        user: { id: 2, type: "User" },
        author_association: "MEMBER",
        commit_id: candidate,
      },
    ],
  });
  assert.equal(approved.status, 0, approved.stderr);
  assert.match(approved.stdout, /0 CSS findings across 2 checked stylesheets/);
});
