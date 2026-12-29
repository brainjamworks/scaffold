# Chromium editor lifetime benchmark

Run from the repository root with the workspace toolchain and Playwright Chromium installed.

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
export VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d)"
cd packages/core
vp test run -c benchmarks/lifetime/vite.config.ts --reporter=verbose --silent=false --no-color
```

Each cohort runs three warmup cycles and twelve measured cycles. It exercises a real
`CourseDocumentEditor` or a React control with the same paragraph count. Each cycle
uses a new root and host. The editor cohort prepares a fresh portable Page fixture
through the shared component-test harness. Pass `-t 'lifetime with 480 paragraphs'`
to start with that size in a fresh browser run.

The runner prints one `LIFETIME_JSON` line per cohort. The rows include mount and
close timings, post-GC V8 heap and Chromium DOM counters, explicit MutationObserver,
ResizeObserver and IntersectionObserver registrations, and surviving weak probes.
Use the last warmup sample as a reference for within-cohort deltas. Preserve the
initial sample to see first-use effects, and compare controls and fresh browser runs
when interpreting trends.

The benchmark asserts host removal, editor creation and destruction, and observer
cleanup. Heap, DOM counters, timings and weak-reference survival are diagnostic.
Chromium counters cover the target and runner, and the weak probes sample only the
cycle host, editable root and editor. This fixture exercises the document editor
lifecycle without interacting with the editing surface.

For a sustained same-size series, set `VITE_LIFETIME_CYCLES=96` and select one
size with `-t 'lifetime with 12 paragraphs'`. This runs the control followed by
the editor, with three warmup cycles and 96 measured cycles in each cohort.
Repeat in fresh browser runs when comparing cold growth across fixture sizes.
