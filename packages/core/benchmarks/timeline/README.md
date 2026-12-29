# Mounted Timeline benchmark

From `packages/core`, run with the workspace `vp` and an installed Playwright Chromium:

```sh
export PATH="$PWD/../../.tmp/riz684/node-24.24.0/bin:$PWD/../../node_modules/.bin:$PATH"
mkdir -p ../../.tmp/riz705-timeline
export VITEST_FS_MODULE_CACHE_PATH="$(mktemp -d "$PWD/../../.tmp/riz705-timeline/vitest-cache.XXXXXX")"
set -o pipefail
vp test run --config benchmarks/timeline/vite.config.ts 2>&1 | tee ../../.tmp/riz705-timeline/run.log
```

Each `RIZ705 ` line contains JSON with the full sample series for one operation and fixture size. The benchmark mounts the course editor and Timeline workspace with 12, 120 or 480 paragraph targets across two sibling Layers and one timing action per three targets. Each operation has three warmups followed by 12 measured repetitions.

Seek covers the local authoring playhead without a running Preview. Layer switching uses the Timeline target buttons and checks editor selection and Layer visibility. Timing drag uses Chromium mouse input with pointer capture and four moves, then verifies the saved timing and that a document write occurred only on release.

Timings end on the first animation-frame callback that sees the expected state. Seek and Layer switch start immediately before in-page keyboard dispatch and button click. Drag starts at trusted pointerdown and also reports pointerup-to-settled time. React commits are counted separately for the editor and workspace subtrees through the following frame. Nearest-rank percentiles use measured samples only. Timing is observational and write counts and functional results are asserted.

## Work budgets

In this fixture a local seek should commit once in the workspace and leave the editor idle. A Layer switch changes selection without writing the document. A timing drag must make zero document writes before release and exactly one on release. After release the selected chooser entry must show the saved time, and the other actions must keep their original values. The benchmark reads the first action time during the timed interval and validates the complete configuration outside it.

React Profiler measures commits. It does not count individual row render attempts. The 480-target fixture includes two extra Layer rows. When investigating a slowdown, profile the 482 labels and lanes separately from the 160 chooser entries and distinguish draft updates from the final saved projection.
