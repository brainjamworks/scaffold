# Mounted Page editor profile

This opt-in Vite+ browser component profile mounts the real Scaffold authoring app and Page editor with in-memory host ports. Run it from `packages/core` with the workspace's Node version on `PATH` and Playwright Chromium installed.

```sh
mkdir -p ../../.tmp/riz705-page
export VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d ../../.tmp/riz705-page/cache.XXXXXX)"
./node_modules/.bin/vp test run --reporter verbose --silent=false \
  --config benchmarks/page/vite.config.ts > ../../.tmp/riz705-page/raw.log 2>&1
node benchmarks/page/summarize.mjs ../../.tmp/riz705-page/raw.log \
  > ../../.tmp/riz705-page/summary.md
```

The dedicated config selects `page.profile.tsx`, which is outside normal test discovery. Each size gets two warm-up mounts and ten measured mounts in ascending size order per round. Each mount runs startup, opens Outline to Page overview, types one character, selects one character, inserts a paragraph with Enter, then closes Outline. The setup focus and range collapse have their own two-frame settling windows outside the measurements.

Each operation records action time and time through two subsequent animation-frame callbacks. Startup begins at React root render and records the Tiptap ready callback separately. Its action includes waiting for the first publication status request. Key action times include Playwright keyboard dispatch. Outline uses in-page DOM clicks. Timings exclude fixture and application factory construction, pre-action setup, the metric serialization and any debounce or work after the two-frame window.

The React Profiler records shell and nested editor commits. Their render durations overlap. Tiptap transaction capture begins at the editor ready callback and counts dispatched and plugin-appended transactions separately. Mutation counts cover records under the mounted host and the editor subset counts targets still in the editor DOM at the end of the window. HTML elements and mutation records measure different things. One record can describe multiple nodes. Raw samples include the warm-ups and commit phases. The summary excludes warm-ups and uses nearest-rank percentiles. Keep browser, viewport, machine and background load in the run notes when comparing results.

## Work budgets

The summary checks the retained rounds against the editor's behavior for this fixture. A mount delivers exactly one ready callback. Subsequent actions reuse that editor without entering the memoized editor component again. Opening and closing Outline and changing selection cause zero document writes. Typing and splitting each dispatch one document change. The split must leave Page overview and show one Outline row per resulting paragraph. The split allows one additional document-changing transaction so the identity plugin can assign the new paragraph an ID. These checks count document changes separately from selection and metadata transactions.

All 30 measured mounts in the initial profile met those budgets. If one fails, inspect the named operation and round before adjusting the budget. The summary reports timing percentiles separately and only covers work observed during each measurement window.

Run `node_modules/.bin/tsc -p benchmarks/page` and `vp lint --type-aware --deny-warnings benchmarks/page` from Core to check the standalone fixture.
