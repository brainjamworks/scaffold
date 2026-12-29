import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { defineBrowserCommand, playwright } from "vite-plus/test/browser-playwright";

export default defineConfig({
  cacheDir: "../../.tmp/riz705-timeline/vite",
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url)),
      "@scaffold/contracts": fileURLToPath(
        new URL("../../../contracts/src/index.ts", import.meta.url),
      ),
    },
  },
  optimizeDeps: { include: ["vite-plus > vitest > expect-type"] },
  test: {
    include: ["benchmarks/timeline/timeline.bench.tsx"],
    testTimeout: 120_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium", viewport: { width: 1280, height: 900 } }],
      commands: {
        reportTiming: defineBrowserCommand((_context, json: string) => {
          process.stdout.write(`RIZ705 ${json}\n`);
        }),
        dragTiming: defineBrowserCommand(async ({ page, iframe }, selector: string, dx: number) => {
          const action = iframe.locator(selector);
          const box = await action.boundingBox();
          if (!box || box.width < 12) throw new Error("Timing action has no usable hit box.");
          const x = Math.round(box.x + 6);
          const y = Math.round(box.y + box.height / 2);
          await page.mouse.move(x, y);
          await page.mouse.down();
          try {
            await page.mouse.move(x + dx, y, { steps: 4 });
          } finally {
            await page.mouse.up();
          }
        }),
      },
    },
  },
});
