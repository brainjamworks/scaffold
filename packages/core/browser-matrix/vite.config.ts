import react from "@vitejs/plugin-react";
import { basename, resolve } from "node:path";
import { defineConfig } from "vite-plus";
import { defineBrowserCommand, playwright } from "vite-plus/test/browser-playwright";

import type { Reporter } from "vite-plus/test/node";

const core = resolve(import.meta.dirname, "..");

// A green subset is useful locally, but cannot stand in for a complete CI run.
const requireCompleteMatrix: Reporter = {
  onTestRunEnd(modules, _, reason) {
    if (reason !== "passed") return;
    for (const engine of ["chromium", "firefox", "webkit"]) {
      for (const [fixture, minimum] of Object.entries({
        appearance: 3,
        navigation: 2,
        overlay: 8,
        touch: 2,
      })) {
        const file = fixture + ".matrix.tsx";
        const suite = modules.find(
          (entry) => entry.project.name === engine && basename(entry.moduleId) === file,
        );
        const cases = suite ? Array.from(suite.children.allTests()) : [];
        if (cases.length < minimum || cases.some((item) => item.result().state !== "passed")) {
          throw new Error(
            `Incomplete browser matrix for ${engine} / ${file}. Expected at least ${minimum} passing tests and no skips.`,
          );
        }
      }
    }
  },
};

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: process.env["SCAFFOLD_BROWSER_MATRIX_CACHE_DIR"] ?? "node_modules/.vite",
  plugins: [react()],
  resolve: {
    alias: {
      "@": resolve(core, "src"),
      "@scaffold/contracts": resolve(core, "../contracts/src/index.ts"),
    },
    dedupe: ["react", "react-dom"],
  },
  optimizeDeps: { include: ["vite-plus > vitest > expect-type", "vite-plus/test/browser/context"] },
  server: { fs: { allow: [resolve(core, "../..")] } },
  test: {
    include: ["*.matrix.tsx"],
    setupFiles: [resolve(core, "vitest.setup.ts")],
    fileParallelism: false,
    retry: 0,
    reporters:
      process.env["SCAFFOLD_REQUIRE_BROWSER_MATRIX"] === "1"
        ? ["default", requireCompleteMatrix]
        : ["default"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ contextOptions: { hasTouch: true, reducedMotion: "reduce" } }),
      screenshotFailures: false,
      viewport: { width: 1280, height: 900 },
      instances: [{ browser: "chromium" }, { browser: "firefox" }, { browser: "webkit" }],
      commands: {
        tapMoveUp: defineBrowserCommand(async ({ iframe }) => {
          await iframe
            .getByRole("button", { name: /^Move .+ up, position 2 of 3$/ })
            .tap({ timeout: 5000 });
        }),
        tapSwitch: defineBrowserCommand(async ({ iframe }) => {
          await iframe.getByRole("switch", { name: "Show labels" }).tap({ timeout: 5000 });
        }),
      },
    },
  },
});
