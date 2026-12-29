<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./brand/logo/lockup-stacked-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./brand/logo/lockup-stacked-light.svg">
    <img src="./brand/logo/lockup-stacked-light.svg" width="180" alt="Scaffold">
  </picture>
</p>

<p align="center">
  <strong>Open-source course authoring for rich, portable learning experiences.</strong>
</p>

<p align="center">
  <a href="https://github.com/brainjamworks/scaffold/actions/workflows/ci.yml"><img src="https://github.com/brainjamworks/scaffold/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-161D77" alt="License: AGPL-3.0-only"></a>
  <img src="https://img.shields.io/badge/status-pre--alpha-F43A57" alt="Status: pre-alpha">
</p>

[![Watch the Scaffold product demo](./.github/readme/scaffold-demo-poster.jpg)](./.github/readme/scaffold-demo-1080p.mp4?raw=1)

<p align="center">
  <strong><a href="./.github/readme/scaffold-demo-1080p.mp4?raw=1">▶ Watch the full Scaffold demo</a></strong>
  · <a href="./.github/readme/scaffold-demo.en.vtt">English captions</a>
</p>

Scaffold is a browser-based authoring toolkit for building course content once
and delivering it through different learning platforms. It combines a
React/Tiptap editor, portable document contracts, learner-safe rendering,
assessment grading, and thin LMS adapters in one open-source workspace.

> [!IMPORTANT]
> Scaffold is pre-alpha. The document format, package APIs, and adapter
> contracts can change before `1.0`. The packages are not published to npm yet;
> clone this repository to evaluate or contribute to the project.

## Why Scaffold

- **One portable course artifact.** Flow, Slides and Activity share the same
  provider-neutral document model.
- **Authoring and delivery are separate.** Authors get editing controls;
  learners receive a runtime projection without answer keys or editor chrome.
- **Rich learning content is built in.** Compose text, media, layouts,
  structured content, interactive presentations, and assessments.
- **Assessment logic is portable.** Serializable contracts and deterministic
  TypeScript grading are kept outside React and host-platform code.
- **Hosts stay in control.** Persistence, media, learner activity, assessment
  delivery, authorization, and platform protocols enter through explicit
  ports.
- **Adapters stay thin.** The same core is integrated through an Open edX
  XBlock and a native Moodle activity module.

## Choosing Flow, Slides or Activity

**Flow** is a scrollable lesson. Start with an Editorial lead, then pair text
with an image in Illustrated explanation. For a diagram that needs several
steps, choose Sticky illustration. Its highlights follow the reader on wide
screens. Narrow screens and reduced motion keep the explanations in reading
order. Use Appearance to opt into Fade or Stagger.

![A long-form Scaffold page containing a timeline and flashcards](./.github/readme/page-authoring.png)

**Slides** (beta) gives learners a sequence of structured slides. Use the
timeline to reveal content with narration. Authors can enter timed transcript
cues and learners can turn on captions or seek from the transcript.

![A Scaffold slideshow with a large cover composition](./.github/readme/slideshow-authoring.png)

**Activity** starts with Flashcards or Multiple choice on a compact page.
Copy an activity into a Flow lesson or a compatible slide region to make an
independent copy. Hosts opt into Activity creation. See the
[LMS placement guide](./documentation/authoring/lms-activity-embedding.md)
for supported Moodle and Open edX placements.

Before publishing, [review the lesson for accessibility](./documentation/authoring/accessible-content.md).

## Included today

| Area                  | What it owns                                                                           |
| --------------------- | -------------------------------------------------------------------------------------- |
| `@scaffold/core`      | React/Tiptap authoring, learner runtime, blocks, layouts, surfaces, and host ports     |
| `@scaffold/contracts` | Provider-neutral persisted document and learner-state schemas                          |
| `@scaffold/grading`   | Framework-free assessment validation and scoring                                       |
| `apps/playground`     | Local IndexedDB-backed browser sandbox                                                 |
| `adapters/xblock`     | Open edX Studio and LMS integration                                                    |
| `adapters/moodle`     | Native Moodle authoring, learner runtime, persistence, grading, and backup integration |

Built-in content includes page and slide surfaces; grids and layouts; images,
audio, charts, embeds, and PDFs; callouts, comparisons, timelines, flashcards,
galleries, glossaries, tables, and checklists; plus multiple-choice,
multi-select, matching, categorisation, sequencing, fill-in-the-blank, dropdown,
image-hotspot, and grouped quiz assessments.

## Quick start

You need Git and Node.js 24.15.0 or later in the Node 24 LTS line. CI and release
use Node.js 24.24.0. Scaffold uses the [Vite+ toolchain](https://viteplus.dev/guide/).

Install `vp` on macOS or Linux:

```sh
curl -fsSL https://vite.plus | bash
```

Then clone and start the playground:

```sh
git clone https://github.com/brainjamworks/scaffold.git
cd scaffold
vp install
vp run dev:playground
```

Open `http://localhost:5848` for your main document or
`http://localhost:5848/?fixture=activity` for a separate example with
Flashcards and Multiple choice. The playground saves changes locally in
IndexedDB. Reset deletes the open document’s draft and publication. Other
documents and shared uploads remain available. Reloading a reset example
creates a fresh copy.

## Architecture at a glance

```text
@scaffold/contracts <- @scaffold/grading <- apps/playground
@scaffold/contracts <- @scaffold/core    <- apps/playground
                                           <- adapters/*
```

- Contracts owns serializable, provider-neutral data.
- Grading owns deterministic answer-key validation and has no framework
  dependencies.
- Core owns the platform-neutral editor and runtime. It imports Contracts but
  never apps or adapters.
- Apps and adapters compose Core through supported entrypoints and implement
  host services.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for ownership rules, document
boundaries, composition roots, and dependency enforcement.

## Public Core entrypoints

Core exposes role-based package seams rather than one broad root API:

```ts
import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { ContentRuntimeHost, ScaffoldServicesProvider } from "@scaffold/core/runtime";
import type { ArtifactPersistencePort, MediaPort } from "@scaffold/core/ports";
import "@scaffold/core/styles.css";
```

Additional supported seams are `@scaffold/core/format` and
`@scaffold/core/media-policy`. Do not import from `@scaffold/core/src/...` or
other package source paths.

`@scaffold/core/agent-host` is a narrow, exact-version integration seam for the
separate first-party hosted Agent package. Active Agent behavior and private
activation settings are not included in this repository or installed LMS
adapters.

### Optional Learning Events

Learner-runtime hosts can omit Learning Event reporting entirely. When a host supplies the
optional `learningEvents` capability, Core emits ordered, actorless, xAPI-compatible events from
its closed catalogue:

```ts
import type { LearningEvent, LearningEventPort } from "@scaffold/core/ports";
```

`LearningEventPort` has one stable `rootActivityId` IRI for the published Scaffold content and one
`accept(event: LearningEvent)` operation. Core owns each learning fact's verb, Activity, Result,
event ID, occurrence timestamp, Core Context, and order. Port resolution means the host has
accepted responsibility for that immutable canonical event; it does not mean every configured
destination has completed delivery. The root content may be an individual LMS activity; Core does
not define the surrounding LMS course boundary.

A trusted host can add Actor identity and non-conflicting placement or registration Context when
forming an ordinary xAPI Statement. Projection remains host-owned: a destination may deliberately
report an event as unsupported, and one destination's failure must not suppress another's result.
Rejected Core acceptance permanently stops later reporting for that Core session, while reporting
failure never changes assessment, persistence, grading, or the learner-facing result.

Core does not collect Actor identity, configure endpoints, authenticate, send HTTP, retry after
host acceptance, guarantee offline durability, or operate an LRS. Those concerns belong to the
host deployment. Test-only conformance fixtures exercise ordinary xAPI enrichment, cmi5-required
semantic inputs plus trusted launch context, and applicable SCORM runtime reduction; they do not
provide cmi5 or SCORM transports. Child completion does not imply content completion, and Scaffold
defines no automatic content-completion policy. Authoring preview services do not receive the
capability.

Assessment results and Learning Event Results share one portable `Score`: finite required
`scaled` in `[0, 1]`, optionally accompanied by a complete integer `raw`/`min`/`max` tuple. Partial
credit remains an exact scaled value, and raw units are included only when the grading authority
actually has them. Content completion is score-free; an authoritative final content score belongs
only to `content.passed` or `content.failed`.

## Development

Use the smallest focused command while working, then run the release gate
before proposing a merge:

```sh
vp run verify:docs          # Markdown and documentation formatting
vp run verify:static        # formatting, Oxlint, and TypeScript
vp run verify:architecture  # dependency-cruiser source boundaries
vp run verify:artifacts     # generated and vendored artifact drift
vp run verify:tooling       # metadata and generator behavior
vp run verify:unit          # package and adapter tests
vp run verify:build         # package and app builds
vp run verify:release       # complete repository gate
```

Dependency-cruiser starts from zero accepted dependency debt. Oxlint,
TypeScript, Vitest, artifact checks, structured metadata tests, and native
adapter tests own the non-dependency evidence.

## Project documentation

- [Agent handover and next task](./AGENTS.md) — start here to resume development;
  links the current Linear checkpoint, plans, review state and next action.
- [Architecture](./ARCHITECTURE.md) — package ownership and dependency direction.
- [Contributing](./CONTRIBUTING.md) — setup, boundaries, verification, and pull requests.
- [Open edX adapter](./adapters/xblock/README.md) — XBlock lifecycle and host seams.
- [Moodle adapter](./adapters/moodle/README.md) — plugin build, installation, and backend lifecycle.
- [Support](./SUPPORT.md) — help and issue-reporting guidance.
- [Security](./SECURITY.md) — private vulnerability reporting.

## Contributing

Contributions are welcome while the pre-`1.0` architecture and adapter
contracts settle. Please read [CONTRIBUTING.md](./CONTRIBUTING.md), keep changes
focused, preserve package boundaries, and include the verification evidence
for your change.

## License

Scaffold is licensed under [AGPL-3.0-only](./LICENSE). The separate hosted
product is outside this repository and has its own licensing and deployment
model.
