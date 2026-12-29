# Frontend asset budgets

Run the check against production outputs for Playground, Moodle learner and author, and XBlock student and Studio. A single run checks all five views. Use the workspace toolchain and build the workspace packages first so the consumers resolve current production exports.

Run `vp run verify:assets` from the repository root. It builds the workspace, then rebuilds the three consumers with Vite manifests in a temporary analysis directory. The check compares the public file lists and bytes against the deployment outputs and rejects a Vite analysis manifest in those outputs. It writes the size breakdown and check results to `.tmp/asset-budgets/report.json` and removes the temporary builds.

CI runs the same check immediately after `verify:build` and before packaging, using `--ignore-depends-on` to reuse the production outputs. The tooling suite includes `node --test scripts/asset-budgets.test.mjs`.

For a separate analysis of existing manifest-enabled builds, run the following command with the three output paths.

```sh
node scripts/check-asset-budgets.mjs --playground "$playground" --moodle "$moodle" --xblock "$xblock"
```

With no directory arguments the command reads `apps/playground/dist`, `adapters/moodle/scaffold/public`, and `adapters/xblock/scaffold_xblock/public`. Each output directory requires its own matching `.vite/manifest.json`. Directory arguments select build artifacts. The ceilings always apply. The command writes JSON to stdout, prints failed ceilings or build-input errors to stderr, and exits nonzero on either.

## What the report measures

- Each view starts from its emitted HTML and the stable outer entry selected by the Moodle or XBlock host, where applicable. The HTML contributes linked scripts, stylesheets, module preloads and other local assets. Vite manifest static imports, chunk CSS and imported assets extend that closure. The additional lazy closure follows dynamic imports and Vite's generated preload maps, including their transitive dependencies. An asset reached by both routes contributes once to the eager closure.
- The supported preload maps are those emitted by the workspace Vite/Rolldown toolchain. Playground maps use output-root-relative paths and the LMS maps use importer-relative paths. Review the parser and fixtures when upgrading Vite. Missing local references, a missing manifest entry module, and recognizable but unparseable Vite preload maps fail the check.
- CSS URLs and CSS imports are followed. Fonts are candidates whose delivery depends on the browser and the rendered content. The resource groups include workers, WASM and assets such as icons. Whether a worker or decoder is actually fetched depends on the feature path. The graph describes reachability. A dynamic edge can still execute during startup.
- Per-file sizes are indexed by output-relative URL. A shared chunk contributes once within a view and once to the public package. The overlap table shows shared URLs by eager/lazy phase for each pair of adapter views. Identical content at different URLs or in separate builds contributes at each URL and is listed separately by SHA-256. Public package totals include files outside the reachable graphs and exclude dot paths and source maps. Tracked host bootstrap and stylesheet measurements are reported per view and deduplicated in a separate host package total.
- Raw, gzip level 6, and Brotli quality 11 are summed from independent file encodings with Node zlib. These are byte comparators covering emitted frontend output and the listed host files. HTTP headers, caching, encoding negotiation, timing, server runtime files, archive overhead and learner content media are outside the measurement. An XBlock fragment's standalone compressed source size is a comparator for its inline host contribution.

## Production ceilings

The [budget checker](../../scripts/check-asset-budgets.mjs) uses these production measurements from Node 24.24.0 and Vite+ 1.12.0. Sizes are bytes. The JavaScript and eager CSS limits allow roughly 2–3% headroom. The two LMS learner views load all their CSS upfront, including PDF layers and the audio player. The checker requires a stylesheet link in the iframe HTML for each eager CSS file. A manifest entry or preload alone cannot satisfy this check. Their extra lazy CSS allowance is zero.

| View           |  Eager JS | Additional lazy JS | Eager CSS | Eager CSS gzip | Additional lazy CSS |
| -------------- | --------: | -----------------: | --------: | -------------: | ------------------: |
| Playground     | 3,807,912 |          3,901,433 | 1,706,945 |        204,757 |             191,056 |
| Moodle learner | 3,214,760 |          1,793,003 | 1,532,820 |        166,232 |                   0 |
| Moodle author  | 4,096,610 |          3,613,952 | 1,720,551 |        190,139 |             142,819 |
| XBlock student | 3,216,618 |          1,792,829 | 1,531,798 |        167,777 |                   0 |
| XBlock Studio  | 3,820,896 |          3,898,509 | 1,676,015 |        184,470 |             186,193 |

Core emits component styles with their owning JavaScript chunks. The Moodle learner and XBlock student entries previously linked 210,169 and 210,136 gzip bytes of CSS respectively. Splitting out authoring styles removed 43,937 and 42,359 gzip bytes from these entries. Authoring can request its shell styles as soon as it mounts. Count those styles when assessing author startup.

The larger deferred CSS allowances for Playground and authoring reflect that change in ownership. Combined eager and lazy limits preserve the original sum of both budgets per view. Each LMS view allows 1,945,000 raw, 228,000 gzip and 157,000 Brotli bytes of CSS. Playground allows 1,945,000 raw, 243,000 gzip and 169,000 Brotli bytes. The checker also verifies that editor shell and Timeline selectors are present in authoring and absent from the learner stylesheets.

Each view has separate caps across its combined eager and lazy font and resource groups. These are set about 2–3% above the largest observed corpus, dominated by alternate font encodings and PDF worker/decoder assets respectively. The public package ceilings also allow about 2–3% above the baseline. Each LMS host package has about 10% rounded room for its small integration files.

Review each failed encoding and its file list. For a planned size change, record which view, feature or package boundary accounts for the delta and rerun all three builds before proposing a checked-in ceiling change. After a sustained size reduction, lower the relevant ceilings to retain the regression protection.

## Loading decisions for learner content

Keep the PDF text and annotation styles available when the Moodle and XBlock learner documents load. The PDF renderer and decoders can still load on demand. In a Chromium component trial, deferring PDF and MathLive styles together saved about 4.5 KiB gzip per adapter at startup. When the PDF text stylesheet returned a 404, reopening the viewer in the same document failed even after the stylesheet became available. Reloading the document restored rendering.

Before changing this boundary, test delayed and failed stylesheet requests with the [PDF viewer](../../packages/core/src/editor/blocks/resources/pdf-embed/PdfEmbedSurface.tsx). Verify that reopening works without reloading the document, that text remains selectable and that links work from the keyboard. Check learner equation layout independently from opening MathLive in authoring.

Matching, Categorise and Sequencing use drag controls in learner content. Deferring their shared views saved about 40 KiB Brotli per learner entry in a trial. Source review showed that a timed Slide Quiz could start before its controls were ready. Any replacement must preserve keyboard access on first display, recover from a failed import, restore saved responses and give learners the full attempt time. Check all three question types in both Block and Surface presentations.
