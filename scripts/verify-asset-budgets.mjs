import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, closeSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyBuildParity } from "./measure-asset-budgets.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(repo, ".tmp/asset-budgets");
mkdirSync(output, { recursive: true });
const analysis = mkdtempSync(resolve(output, "build-"));
const report = resolve(output, "report.json");
const args = [resolve(repo, "scripts/check-asset-budgets.mjs")];
try {
  for (const [name, workspace, shipped] of [
    ["playground", "apps/playground", "dist"],
    ["moodle", "adapters/moodle", "scaffold/public"],
    ["xblock", "adapters/xblock", "scaffold_xblock/public"],
  ]) {
    const cwd = resolve(repo, workspace);
    const root = resolve(analysis, name);
    execFileSync("vp", ["build", "--manifest", "--outDir", root], {
      cwd,
      stdio: "inherit",
      env: { ...process.env, SCAFFOLD_BUNDLE_ANALYZE: "0" },
    });
    verifyBuildParity(root, resolve(cwd, shipped));
    args.push(`--${name}`, root);
  }
  const fd = openSync(report, "w");
  try {
    console.log(`Asset budget report: ${report}`);
    execFileSync(process.execPath, args, { stdio: ["ignore", fd, "inherit"] });
  } finally {
    closeSync(fd);
  }
} finally {
  rmSync(analysis, { recursive: true, force: true });
}
