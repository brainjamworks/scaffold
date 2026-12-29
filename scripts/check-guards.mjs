import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  debtRecord,
  ledgerPath,
  lintOverrideSelectors,
  lostScope,
  markers,
  missingTestDiscovery,
  parseLedger,
  policyDifferences,
  remainingRecords,
  reviewFailures,
  sourceScope,
  testProjects,
  workspaceTestProjects,
} from "./guard-policy.mjs";

import { lintContext, sourceTokens } from "./guard-lint-context.mjs";
import { collectCss, isStylesheet } from "./guard-css.mjs";
import { exactApproval } from "./guard-review.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));

const maxBuffer = 64 * 1024 * 1024;
const compareText = (left, right) => left.localeCompare(right);

function git(...args) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function resolveCommit(ref) {
  return git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
}

function gitTree(commit) {
  const files = new Set(
    git("ls-tree", "-r", "--name-only", "-z", commit).split("\0").filter(Boolean),
  );
  const sources = new Map();
  return {
    files,
    read: (file) => {
      if (!files.has(file)) return undefined;
      if (!sources.has(file)) sources.set(file, git("show", `${commit}:${file}`));
      return sources.get(file);
    },
  };
}

const lintSources = new Map();
function workingLocation(file) {
  const location = join(cwd, file);
  let stat;
  try {
    stat = lstatSync(location);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  }
  if (!stat.isFile()) throw new Error(`Guard input must be a regular file: ${file}`);
  return location;
}

function readWorking(file) {
  const location = workingLocation(file);
  return location === undefined ? undefined : readFileSync(location, "utf8");
}

async function run(command, args, acceptsDiagnostics = false, directory = cwd) {
  try {
    const { stdout } = await promisify(execFile)(command, args, { cwd: directory, maxBuffer });
    return stdout;
  } catch (error) {
    if (acceptsDiagnostics && error.code === 1 && error.stdout) return error.stdout;
    throw error;
  }
}

async function collect() {
  const cssFiles = git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter((file) => isStylesheet(file) && workingLocation(file) !== undefined);
  const [lintOutput, graphOutput, filesOutput, css] = await Promise.all([
    run("vp", ["lint", "--threads", "2", "-f", "json"], true),
    run(process.execPath, ["scripts/verify-architecture.mjs", "--guard-report"]),
    run("vp", ["lint", "--debug=files"]),
    collectCss(cwd, cssFiles, readWorking),
  ]);
  const lint = JSON.parse(lintOutput);
  const graph = JSON.parse(graphOutput);
  const lintFiles = new Set(filesOutput.trim().split(/\r?\n/));
  if (
    !Array.isArray(lint.diagnostics) ||
    !Array.isArray(graph.violations) ||
    !Array.isArray(graph.failures) ||
    !graph.modules?.length ||
    !lintFiles.has("vite.config.ts")
  ) {
    throw new Error("Incomplete lint or architecture output");
  }

  const failures = [...graph.failures, ...css.failures];
  const records = [...css.records];
  for (const { code, filename, labels, severity, message } of lint.diagnostics) {
    const rule =
      code ??
      (/^Unused (?:eslint|oxlint)-disable directive/.test(message)
        ? "unused-disable-directive"
        : undefined);
    if (severity !== "warning") {
      failures.push(`${filename}: ${severity} ${code}: ${message}`);
      continue;
    }
    if (!filename || !rule || !labels?.length) throw new Error("Incomplete lint diagnostic");
    if (!lintSources.has(filename)) {
      const source = readWorking(filename);
      if (source === undefined) throw new Error(`Missing lint source: ${filename}`);
      lintSources.set(filename, lintContext(filename, source));
    }
    const spans = labels.map(({ span }) => lintSources.get(filename)(span));
    const line = labels[0].span.line;
    records.push({
      ...debtRecord("lint", rule, filename, [message, spans]),
      detail: `${filename}:${line}: ${rule}: ${message}`,
    });
  }
  for (const { type, rule, from, to, via, cycle } of graph.violations) {
    if (rule.severity === "ignore") continue;
    if (!rule.name || !from) throw new Error("Incomplete architecture diagnostic");
    const hops = (via ?? cycle ?? []).map(({ name }) => name);
    const route = hops.length ? [from, ...hops] : [from, to].filter(Boolean);
    records.push({
      ...debtRecord("architecture", rule.name, from, [type, rule.severity, to, hops]),
      detail: `${rule.name}: ${route.join(" → ")}`,
    });
  }
  records.sort((left, right) => left.key.localeCompare(right.key));
  return { records, failures, lintFiles, cssFiles: css.checked, modules: new Set(graph.modules) };
}

async function discoverTestProjects(manifests, configured) {
  const projects = new Map();
  const failures = await Promise.all(
    [...manifests].map(async (manifest) => {
      const declared = workspaceTestProjects(readWorking, manifest);
      if (declared === undefined) return [];
      const workspace = dirname(manifest);
      // Keep empty probe output available for workspace and project diagnostics below.
      const output = await run(
        "vp",
        ["test", "list", "--filesOnly", "--json", "--passWithNoTests"],
        false,
        join(cwd, workspace),
      );
      const entries = JSON.parse(output);
      if (!Array.isArray(entries)) throw new Error(`Incomplete test discovery for ${workspace}`);
      const discovered = new Set();
      for (const { file, projectName } of entries) {
        const path = relative(cwd, file).split(sep).join("/");
        if (!path.startsWith(`${workspace}/`)) throw new Error(`Unexpected test location: ${path}`);
        const memberships = projects.get(path) ?? [];
        const name = projectName || "unit";
        discovered.add(name);
        memberships.push(`${workspace}/${name}`);
        projects.set(path, memberships);
      }
      return missingTestDiscovery(workspace, declared, discovered);
    }),
  );
  return {
    failures: failures.flat(),
    memberships: (file) =>
      file.startsWith("scripts/") ? configured(file) : (projects.get(file) ?? []),
  };
}

function publish(records, cssFiles, output) {
  const counts = new Map();
  for (const { area, rule, file } of records) {
    const owner = /^(?:apps|packages|adapters)\/[^/]+/.exec(file)?.[0] ?? "tooling";
    const key = `${area} / ${owner} / ${rule}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [area, count] of [...counts].sort(([left], [right]) => compareText(left, right)))
    output(`${count}  ${area}`);
  const warnings = records.filter(({ area }) => area === "lint").length;
  const graph = records.filter(({ area }) => area === "architecture").length;
  output(`${warnings} lint warnings and ${graph} forbidden graph records`);
  output(
    `${records.length - warnings - graph} CSS findings across ${cssFiles.size} checked stylesheets`,
  );
  output("Manual Promise review inventory: 10 tracked sites (see guard documentation).");
}

function changedFiles(base, before) {
  const fields = git("diff", "--name-status", "-z", "--find-renames", base, "--").split("\0");
  const changes = [];
  while (fields[0]) {
    const status = fields.shift();
    const from = fields.shift();
    const to = status.startsWith("R") ? fields.shift() : from;
    changes.push({ from, to });
  }
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter(Boolean);
  // Git diff cannot see an unstaged destination. Pair exact untracked moves locally.
  const javascript = /\.[cm]?[jt]sx?$/;
  const additions = new Map(
    untracked.filter((file) => javascript.test(file)).map((file) => [file, readWorking(file)]),
  );
  for (const change of changes) {
    if (
      !javascript.test(change.from) ||
      change.from !== change.to ||
      readWorking(change.from) !== undefined
    )
      continue;
    const previous = before(change.from);
    const match = [...additions].find(([, source]) => source !== undefined && source === previous);
    if (match) {
      change.to = match[0];
      additions.delete(match[0]);
    }
  }
  const paired = new Set(changes.filter(({ from, to }) => from !== to).map(({ to }) => to));
  return [
    ...changes,
    ...untracked.filter((file) => !paired.has(file)).map((file) => ({ from: file, to: file })),
  ];
}

async function main() {
  if (!/^[\w-]+$/.test(process.env.GUARD_REPORT_NAME ?? "check-guards")) {
    throw new Error("Invalid guard report name");
  }
  const args = process.argv.slice(process.argv[2] === "--" ? 3 : 2);
  if (args.length === 1 && args[0] === "--report") {
    const { records, failures, cssFiles } = await collect();
    publish(records, cssFiles, console.error);
    for (const failure of failures) console.error(failure);
    const directory = join(cwd, ".tmp", process.env.GUARD_REPORT_NAME ?? "check-guards");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "proposed-debt.json"),
      `${JSON.stringify({ version: 1, records: records.map(({ key }) => key) }, null, 2)}\n`,
    );
    writeFileSync(
      join(directory, "diagnostics.json"),
      `${JSON.stringify({ records, failures, stylesheets: [...cssFiles] }, null, 2)}\n`,
    );
    console.error(`Wrote unapproved evidence to ${directory}`);
    if (failures.length) process.exitCode = 1;
    return;
  }
  if (args.length) throw new Error("Usage: vp run check:guards [--report]");
  const requestedBase = process.env.GUARD_BASE ?? "refs/remotes/origin/main";
  if (process.env.CI && !/^[a-f0-9]{40}$/.test(process.env.GUARD_BASE ?? "")) {
    throw new Error("CI requires a trusted Git event base SHA in GUARD_BASE");
  }
  const base = resolveCommit(requestedBase);
  const head = resolveCommit("HEAD");
  if (process.env.CI && git("merge-base", base, head).trim() !== base) {
    throw new Error("Trusted CI base is not an ancestor of the checkout");
  }
  const reference = gitTree(base);
  const ledger = reference.read(ledgerPath);
  const bootstrap = ledger === undefined;
  const baseline = bootstrap ? [] : parseLedger(ledger);
  const changes = changedFiles(base, reference.read);
  const paths = [...new Set(changes.flatMap(({ from, to }) => [from, to]))].sort(compareText);
  const metadata = process.env.CI && process.env.GUARD_PR_REVIEW;
  const [, mergeBase, candidate, extraParent] = git("rev-list", "--parents", "-n", "1", head)
    .trim()
    .split(" ");
  let verifyReview = exactApproval;
  const trustedVerifier = reference.read("scripts/guard-review.mjs");
  if (metadata && trustedVerifier !== undefined) {
    ({ exactApproval: verifyReview } = await import(
      `data:text/javascript;base64,${Buffer.from(trustedVerifier).toString("base64")}`
    ));
  }
  const committedReview =
    metadata &&
    mergeBase === base &&
    !extraParent &&
    !git("status", "--porcelain", "--untracked-files=normal").trim() &&
    verifyReview(JSON.parse(metadata), candidate, base);
  console.log(`Guard base ${base}${bootstrap ? " (ledger bootstrap)" : ""}`);
  const policy = policyDifferences(paths, reference.read, readWorking, [
    ...new Set([...reference.files, ...paths]),
  ]);
  const overrides = lintOverrideSelectors(reference.read("vite.config.ts"));
  lintOverrideSelectors(readWorking("vite.config.ts"));
  const beforeProjects = testProjects(reference.read);
  const candidateProjects = testProjects(readWorking);
  const workspaceProbe = new Set(
    [...reference.files, ...paths].filter((file) =>
      /^(packages|apps|adapters)\/[^/]+\/package\.json$/.test(file),
    ),
  );
  for (const manifest of workspaceProbe) {
    const probe = manifest.replace("package.json", "guard-discovery.test.ts");
    beforeProjects(probe);
  }
  const [
    { records, failures, lintFiles, cssFiles, modules },
    { failures: discoveryFailures, memberships: afterProjects },
  ] = await Promise.all([collect(), discoverTestProjects(workspaceProbe, candidateProjects)]);
  failures.push(...discoveryFailures);
  const scopeFindings = [];
  for (const { from, to } of changes) {
    if (!/\.[cm]?[jt]sx?$/.test(from) && !/\.[cm]?[jt]sx?$/.test(to)) continue;
    const before = reference.read(from);
    const after = readWorking(to);
    if (from !== to) {
      const scope = lostScope(
        { from, to },
        lintFiles,
        modules,
        overrides,
        beforeProjects,
        afterProjects,
      );
      if (scope) scopeFindings.push(`${from} → ${to}: lost ${scope} coverage`);
    }
    if (
      before !== undefined &&
      after === undefined &&
      (beforeProjects(from).length || sourceScope(from))
    ) {
      policy.push(from);
    }
    if (before === after) continue;
    const previous = markers(from, before, !!beforeProjects(from).length).map((key) => ({ key }));
    const current = markers(
      to,
      after,
      !!(beforeProjects(from).length || afterProjects(to).length),
    ).map((key) => ({ key }));
    for (const { key } of remainingRecords(current, previous)) {
      scopeFindings.push(`${to}: added suppression or test selection marker: ${key}`);
    }
  }
  for (const file of reference.files) {
    if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) continue;
    if (changes.some(({ from, to }) => from === file && from !== to)) continue;
    const previous = beforeProjects(file);
    if (
      previous.length &&
      existsSync(join(cwd, file)) &&
      previous.some((name) => !afterProjects(file).includes(name))
    ) {
      scopeFindings.push(`${file}: lost test project coverage`);
    }
  }
  for (const file of reference.files) {
    if (!isStylesheet(file)) continue;
    if (readWorking(file) === undefined) {
      policy.push(file);
    } else if (!cssFiles.has(file)) {
      failures.push(`${file}: lost trusted CSS lint coverage`);
    }
  }
  const policyPaths = [...new Set(policy)].sort(compareText);
  failures.push(
    ...reviewFailures(bootstrap ? [ledgerPath, ...policyPaths] : policyPaths, committedReview),
  );

  const nextLedger = readWorking(ledgerPath);
  const next = nextLedger === undefined ? [] : parseLedger(nextLedger);
  if (bootstrap) {
    for (const finding of scopeFindings) console.error(`Bootstrap scope review: ${finding}`);
  } else {
    failures.push(...scopeFindings);
  }
  if (!bootstrap) {
    for (const { area, detail } of remainingRecords(records, baseline)) {
      failures.push(
        `New ${area} debt: ${detail}. Fix the violation or preserve its trusted identity.`,
      );
    }
    const repeated = new Set();
    const seen = new Set();
    for (const { key } of baseline) {
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
    const changedContext = new Map();
    for (const { key, file, area, detail } of records) {
      if (!repeated.has(key)) continue;
      if (!changedContext.has(file)) {
        changedContext.set(
          file,
          area === "css"
            ? reference.read(file) !== readWorking(file)
            : sourceTokens(file, reference.read(file)) !== sourceTokens(file, readWorking(file)),
        );
      }
      if (changedContext.get(file)) {
        failures.push(
          `Ambiguous debt in changed source: ${detail}. Retire every remaining occurrence with this identity before editing source tokens.`,
        );
      }
    }
    if (remainingRecords(next, baseline).length)
      failures.push(
        "Candidate debt ledger adds allowances. Remove the added keys and fix the diagnostics they would cover.",
      );
  }
  if (nextLedger === undefined || remainingRecords(records, next).length) {
    failures.push("Candidate debt ledger missing or omits active debt. Use --report to inspect.");
  }
  if (remainingRecords(next, records).length) {
    failures.push("Candidate debt ledger retains resolved violations. Refresh it with --report.");
  }
  publish(records, cssFiles, console.log);
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
}

await main();
