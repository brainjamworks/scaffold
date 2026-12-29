# Contributing

Scaffold is pre-alpha. Contributions are welcome, but the public API and
adapter contracts are still being stabilized before `1.0`.

The project is maintained by Rizvan Ali. For general contribution questions,
contact
[support@scaffold.ac](mailto:support@scaffold.ac).

## Setup

To resume the current project work, start with the tracked root
[AGENTS.md](./AGENTS.md). It identifies the active workstream and next task and
links the authoritative Linear checkpoint, plans and review evidence.

```sh
vp install
vp run dev:playground
```

The playground runs on `http://localhost:5848`.

## Architecture Boundaries

Scaffold is a Vite+ managed workspace with two explicit dependency branches:

```txt
@scaffold/contracts <- @scaffold/grading <- apps/playground
@scaffold/contracts <- @scaffold/core    <- apps/playground
                                           <- adapters/*
```

Keep these boundaries intact:

- `packages/contracts` owns serializable schema contracts only.
- `packages/grading` stays pure TypeScript with no React, DOM, Tiptap, Yjs, or
  adapter dependencies. Playground is its sole current consumer.
- `packages/core` owns the platform-agnostic authoring/runtime library and
  host port interfaces. Core imports Contracts, never Grading, apps, or
  adapters.
- `adapters/*` implement host-specific persistence, media, assessment, learner
  activity, and platform protocols through public package seams.

Core must not import from adapters. Adapters must not reach into private core
source paths.

## Public Imports

Use the documented package entrypoints:

```ts
import { ... } from '@scaffold/core/runtime';
import { ... } from '@scaffold/core/authoring';
import { ... } from '@scaffold/core/format';
import { ... } from '@scaffold/core/ports';
import { ... } from '@scaffold/core/media-policy';
import '@scaffold/core/styles.css';

import { ... } from '@scaffold/contracts';
import { ... } from '@scaffold/grading';
```

Do not import from `@scaffold/core/src/...`, `@scaffold/core/document`, or
`@scaffold/grading/src/...`. If a contribution needs a private helper, promote
it intentionally through a public entrypoint or keep the adapter thinner.

## Working In Packages

For `packages/core`, prefer the existing subsystem boundaries:

- `authoring/` for author-facing editor composition.
- `runtime/` for learner-safe rendering and interaction paths.
- `document/` for internal ProseMirror/Yjs mechanics.
- `format/` for saved artifact/content format helpers.
- `host/ports/` for neutral host operation interfaces.
- `host/contracts/` and `host/providers/` for host inputs and React providers.
- `schemas/` for framework-free Zod schemas.
- `editor/` for blocks, layouts, registry, rich text, shell, and interactions.

For `packages/contracts`, keep values serializable and provider-neutral.

For `packages/grading`, keep validation deterministic and framework-free.

## Working In Adapters

Adapters should be thin host integrations:

- Translate host bootstrap data into Scaffold inputs.
- Implement persistence, media, assessment, and learner-activity ports.
- Import Scaffold through public package entrypoints only.
- Keep host lifecycle details inside the adapter.

XBlock is the active reference adapter. Moodle is parked/in-flight and should
not force new public APIs without a dedicated adapter-conformance pass.

## Verification

Start with the smallest useful check for your change, then broaden when the
change touches shared behavior or package boundaries.

Common commands:

```sh
vp run verify:docs          # Markdown and documentation formatting
vp run verify:static        # formatting, Oxlint, and TypeScript
vp run check:guards         # compare policy and diagnostics with the trusted base
vp run verify:architecture  # JavaScript/TypeScript dependency graph
vp run verify:artifacts     # generated schema and vendored artifact drift
vp run verify:tooling       # resolver, metadata, and generator tests
vp run verify:unit          # package and adapter tests
vp run verify:build         # package and app builds
vp run verify:assets        # production build and frontend byte budgets
vp run verify:release       # combined release checks
```

Focused examples:

```sh
vp run verify:types
vp run @scaffold/core#test
vp run @scaffold/adapter-xblock#build
```

CI classifies changed paths before starting package work. Documentation-only
changes run `verify:docs` without building packages or installing Chromium.
Code changes build the workspace and check [frontend asset budgets](./documentation/engineering/asset-budgets.md)
against isolated consumer builds before packaging. CI then runs static analysis, boundary checks, artifact
checks, tooling tests, sharded Core unit tests, Core browser tests, and the
remaining workspace tests in parallel. The final `Required CI` job reports one
stable result. A missing or skipped job fails that check when the change
classification requires it. Code pull requests also require the independent
review metadata job.

Read the [guard review instructions](./documentation/engineering/guard-check.md)
before changing checks, selecting tests or reviewing an exception. Use
`vp run check:guards --report` for an inventory while preparing the initial
review. Report mode does not authorize an exception or satisfy the strict gate.

The [Core component matrix](./packages/core/browser-matrix/README.md) runs
on Chromium, Firefox and WebKit. Follow its visual review process when
changing expected colours, dimensions, typography or motion.

The first Chromium shard also exercises production bundles with local host
fixtures. Run these checks from the repository root after `vp run verify:build`
with the workspace Chromium installed.

```sh
node --test scripts/lms-learner-bundle.browser.test.mjs
node --test scripts/lms-authoring-bundle.browser.test.mjs scripts/playground-bundle.browser.test.mjs
```

The LMS fixtures simulate host services and persistence acknowledgements.
Playground uses a fresh browser context with local IndexedDB records. Record
installed Moodle and Open edX results separately.

Before an adapter release, run `vp run verify:release` and review the public
API, adapter, authored-content, and XBlock boundary requirements described in
the relevant package README and [ARCHITECTURE.md](./ARCHITECTURE.md).

Dependency-cruiser analyzes JavaScript/TypeScript source dependencies; it does
not replace PHP or Python adapter checks. Oxlint, TypeScript, Vitest, structured
metadata tests, artifact checks, and native adapter tests remain the evidence
owners for their respective concerns. The architecture graph currently has
zero accepted dependency debt and no known-violations file.

### Interpreting skipped tests

Core's ordinary Chromium run skips the movement performance budget unless
`SCAFFOLD_DRAG_PERF=1`. Run the [drag budget](./packages/core/benchmarks/README.md#existing-drag-budget)
on a stable foreground runner. The Page, Timeline and lifetime benchmarks use
separate configurations. `RIZ695_PROFILE` adds theme diagnostics without
changing which tests run.

Local XBlock discovery can skip two Page Activity checks without the XBlock
runtime, the distribution resource check without Python's `build` package,
and document-format parity outside a monorepo checkout. For full coverage,
use the runtime and packaging versions in the [CI matrix](./.github/workflows/ci.yml)
from a complete checkout. Both matrix rows fail on any skip in either the
runtime or supplemental selection. Report missing prerequisites alongside
the test count when sharing local results.

## Repo Hygiene

Do not commit generated adapter bundles, `dist/`, `build/`, local screenshots,
scratch folders, `.env*` files, `node_modules/`, or local agent/session docs.
The root `AGENTS.md` is the shared, tracked handover and project instructions;
keep it current. Nested agent files and personal tooling remain local-only.

Generated adapter public bundles are produced by:

```sh
vp run @scaffold/adapter-xblock#build
vp run @scaffold/adapter-moodle#build
```

## Pull Requests

Follow the [change review workflow](./documentation/engineering/change-review.md)
for bounded edits by contributors and agents.

Keep PRs focused. Include:

- What changed and why.
- Which package or adapter boundaries were touched.
- Verification commands run and their result.
- Any known baseline failure that is unrelated to the PR.
