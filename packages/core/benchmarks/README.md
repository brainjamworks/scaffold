# Editor component benchmarks

Run from `packages/core` with the workspace Vite+ binary and Playwright Chromium installed. Each command runs a dedicated component fixture. The ordinary unit and browser projects have their own file selection.

For comparable timings, run one command at a time on an idle machine. Use the same Node version, Chromium build, viewport, power settings and fixture sizes for the baseline and candidate. Record the revision and any uncommitted changes. If comparing two implementations, repeat in the opposite order to check for warm caches and machine load.

```sh
VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d)" vp test run --config benchmarks/page/vite.config.ts --retry=0 --reporter=verbose
VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d)" vp test run --config benchmarks/timeline/vite.config.ts --retry=0 --reporter=verbose
VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d)" vp test run --config benchmarks/lifetime/vite.config.ts --retry=0 --reporter=verbose
```

## What to compare

| Fixture  | Functional checks                                                                                                                    | Measurements to investigate                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Page     | Selection and Outline changes leave content intact. Typing and paragraph insertion change the document without replacing the editor. | Compare initial mount separately from interactions. Look for React commits, extra document changes and DOM growth as paragraph count increases. |
| Timeline | Seeking and Layer navigation preserve authored content. A completed timing drag changes only its intended target.                    | Compare the same action and fixture size. Pointer input includes browser automation overhead.                                                   |
| Lifetime | Each mounted editor is destroyed, the host detaches and observer registrations return to baseline.                                   | Compare later cycles to warmed cycles and the control. Check retained DOM and heap together before attributing growth to the editor.            |

Keep raw samples and warmup counts. Report the median and nearest-rank p95 for each operation and size. With ten observations, p95 is the maximum. Repeat a suspicious sample set and inspect its work counts before changing code. React render duration, elapsed command time and frame waits describe different intervals. None alone measures the learner's perceived latency.

## Existing drag budget

Run the separate [movement target index check](../src/editor/movement/view/movement-target-index.performance.browser.test.tsx) on a stable runner.

```sh
SCAFFOLD_DRAG_PERF=1 VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d)" vp test run --project browser --retry=0 movement-target-index.performance.browser
```

The synthetic 2,000-block fixture checks index construction below 100 ms, lookup p95 below 4 ms, maximum lookup below 8 ms, no long task over 50 ms and at least 55 frames per second while auto-scrolling. These limits apply to that fixture. A Timeline drag includes different work.
