import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const singletonDependencies = ["react", "react-dom", "@tiptap/core", "@tiptap/react"];

export default defineConfig(() => ({
  plugins: [react()],
  build: {
    // Keep font payloads independently cacheable, including the smallest KaTeX faces.
    assetsInlineLimit: (path) => (/\.(?:woff2?|ttf|otf|eot)$/i.test(path) ? false : undefined),
  },
  test: {
    setupFiles: ["./vitest.setup.ts"],
  },
  resolve: {
    dedupe: singletonDependencies,
  },
  server: {
    port: 5848,
  },
}));
