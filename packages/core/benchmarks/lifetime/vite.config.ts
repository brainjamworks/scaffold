import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": resolve(__dirname, "../../src"),
      "@scaffold/contracts": resolve(__dirname, "../../../contracts/src/index.ts"),
    },
  },
  optimizeDeps: { include: ["vite-plus > vitest > expect-type"] },
  test: {
    include: ["benchmarks/lifetime/editor-lifetime.benchmark.tsx"],
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
