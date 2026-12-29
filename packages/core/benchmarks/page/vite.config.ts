import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";

const core = resolve(import.meta.dirname, "../..");

export default defineConfig({
  root: import.meta.dirname,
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
    include: ["page.profile.tsx"],
    setupFiles: [resolve(core, "vitest.setup.ts")],
    testTimeout: 120_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      screenshotFailures: false,
      viewport: { width: 1280, height: 900 },
      instances: [{ browser: "chromium" }],
    },
  },
});
