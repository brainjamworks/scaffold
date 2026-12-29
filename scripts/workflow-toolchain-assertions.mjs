import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const setupAction = "voidzero-dev/setup-vp@250f29ce396baf5e8f24498e17c0dfdebabc26eb";
const frozenInstall = "vp install --frozen-lockfile";
// Inspect literal commands, including quoted shell bodies. Dynamic shell
// expansion and indirect scripts still need independent review.
function hasWorkspaceInstall(run) {
  const managers = /(?:^|[\s;&|('"`/])(vp|pnpm|npm|yarn|bun)\s+/g;
  for (const match of run.matchAll(managers)) {
    const tail = run.slice(match.index + match[0].length).split(/[;&|\n]/, 1)[0];
    // A quoted value can be part of a word, as in --workspace="packages/core".
    const words = tail.match(/(?:"[^"]*"|'[^']*'|[^\s'"])+/g) ?? [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i].replace(/["']/g, "");
      if (/^(?:install|i|ci|add)$/.test(word)) return true;
      if (!word.startsWith("-")) break;
      // pnpm -w selects the workspace root. npm -w takes a workspace name.
      if (match[1] === "npm" && (word === "-w" || word === "--workspace")) i++;
      else if (/^(?:--prefix|--cwd|--dir|-C|--filter|-F|--registry)$/.test(word)) i++;
    }
  }
  return false;
}

function compareCodeUnits(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function assertWorkspaceBootstrap(workflow, expectedJobs) {
  const setupJobs = Object.entries(workflow.jobs)
    .filter(([, job]) => job.steps?.some((step) => step.uses?.startsWith("voidzero-dev/setup-vp@")))
    .map(([name]) => name);
  assert.deepEqual(
    setupJobs.sort(compareCodeUnits),
    [...expectedJobs].sort(compareCodeUnits),
    "jobs using setup-vp",
  );

  for (const [name, job] of Object.entries(workflow.jobs)) {
    const steps = job.steps ?? [];
    const installSteps = steps.filter((step) => hasWorkspaceInstall(step.run ?? ""));
    if (!expectedJobs.includes(name)) {
      assert.equal(installSteps.length, 0, `${name}: unexpected workspace install`);
      continue;
    }

    const setupSteps = steps.filter((step) => step.uses?.startsWith("voidzero-dev/setup-vp@"));
    assert.equal(setupSteps.length, 1, `${name}: exactly one setup-vp step`);
    const [setup] = setupSteps;
    assert.equal(setup.uses, setupAction, `${name}: setup-vp pin`);
    assert.equal(setup.with?.["node-version"], "24.24.0", `${name}: Node pin`);
    assert.equal(setup.with?.["run-install"], false, `${name}: disable setup-vp installation`);
    assert.equal(setup.with?.cache, true, `${name}: enable setup-vp caching`);
    assert.deepEqual(
      Object.keys(setup.with).sort(compareCodeUnits),
      ["cache", "node-version", "run-install"],
      `${name}: resolve Vite+ and pnpm from package.json using the default workspace root`,
    );
    assert.equal(setup.if, undefined, `${name}: setup must be unconditional within the job`);

    assert.equal(installSteps.length, 1, `${name}: exactly one explicit workspace install`);
    const [install] = installSteps;
    const directory =
      install["working-directory"] ??
      job.defaults?.run?.["working-directory"] ??
      workflow.defaults?.run?.["working-directory"] ??
      ".";
    assert.ok(directory === "." || directory === "./", `${name}: install at the workspace root`);
    const shell =
      install.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell ?? "bash";
    assert.equal(shell, "bash", `${name}: use the standard install shell`);
    assert.equal(
      install["continue-on-error"] ?? false,
      false,
      `${name}: require a successful install`,
    );
    assert.equal(install.run, frozenInstall, `${name}: use only the frozen installation command`);
    assert.equal(install.if, undefined, `${name}: install must be unconditional within the job`);
    assert.ok(steps.indexOf(install) > steps.indexOf(setup), `${name}: install after setup`);
  }
}

export function assertWorkspaceDoctor(job) {
  const doctorSteps = job.steps.filter((step) => step.run === "vp run doctor");
  assert.equal(doctorSteps.length, 1, "report the workspace toolchain versions once");
  const [doctor] = doctorSteps;
  assert.equal(doctor.if, undefined, "doctor must be unconditional within the job");
  assert.ok(
    job.steps.indexOf(doctor) > job.steps.findIndex((step) => step.run === frozenInstall),
    "doctor must report the installed workspace toolchain",
  );
  assert.ok(
    job.steps.indexOf(doctor) < job.steps.findIndex((step) => step.run === "vp run verify:build"),
    "doctor must report the toolchain before the build",
  );
}

export function assertWorkspaceToolVersions() {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(manifest.devDependencies["vite-plus"], "1.12.0");
  assert.equal(manifest.packageManager, "pnpm@11.29.1");

  const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.match(
    config,
    /\bdoctor:\s*\{\s*command:\s*"vp exec -c 'vp --version && node --version && pnpm --version'",\s*cache:\s*false,?\s*\}/,
    "doctor must print Vite+, Node and pnpm versions with task caching disabled",
  );
}
