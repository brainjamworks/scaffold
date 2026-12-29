import { resolve } from "node:path";

import { runnerImport } from "vite-plus";

export async function loadContractsSource(packageRoot) {
  const { module } = await runnerImport(resolve(packageRoot, "src/index.ts"), {
    configFile: false,
    logLevel: "error",
    root: packageRoot,
  });
  return module;
}
