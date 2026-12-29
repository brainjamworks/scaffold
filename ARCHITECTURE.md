# Architecture

Scaffold is a platform-agnostic course content authoring toolkit. It stores a
Scaffold document once and renders that document through different host
platforms.

## Packages

- `packages/contracts` owns serializable, provider-neutral persisted document
  schemas and the portable contracts shared across package boundaries.
- `packages/grading` owns deterministic, framework-free answer-key validation.
- `packages/core` owns the React/Tiptap authoring and learner-runtime library.
  It exposes host port interfaces but does not implement persistence,
  media, grading, or platform protocols.
- `apps/playground` provides a browser-only local sandbox.

## Adapters

Adapters translate a host platform into Scaffold's public package interfaces.
They own host lifecycle, persistence, media, assessment delivery, learner
activity, permissions, and platform-specific protocols.

```txt
@scaffold/contracts <- @scaffold/grading <- apps/playground
@scaffold/contracts <- @scaffold/core    <- apps/playground
                                           <- adapters/*
```

Core never imports Grading, apps, or adapters. Playground is the sole current
Grading consumer because it owns the browser-local development port.
Adapters consume supported Core and Contracts entrypoints; future adapter use
of Grading requires a deliberate architecture change and is not pre-authorized.

The enforced JavaScript/TypeScript dependency graph starts with zero accepted
debt and no known-violations file. Future deliberate debt must use
dependency-cruiser's native known-violations mechanism and receive explicit
architecture review.

## Core Ownership And Construction

Core uses explicit, closed-world construction for its built-in editor features:

- `composition/model`, `composition/authoring`, and `composition/runtime` are
  the neutral, authoring, and learner-runtime composition roots;
  `composition/application` is the deliberate integration root above both
  lanes.
- Block feature modules export pure definitions. Core keeps neutral built-in
  definitions plus physically separate authoring and learner-runtime binding
  inventories. These are dependency boundaries, not separate capability
  universes: only `composition/application` joins them by persisted `nodeType`
  into complete Block capabilities.
- The application root resolves mandatory Core Block capabilities before
  cumulative host additions, validates both complete Tiptap bundles, and gives
  authoring and learner runtime only their own extension projection plus the
  same immutable neutral Block registry. Neither lane imports or traverses the
  opposite binding inventory.
- Mounted configuration is explicit and differentiated. The top-level
  `ScaffoldAuthoringEntry` requires one complete `ScaffoldApplication` because
  it coordinates authoring, publication, and lazy learner preview.
  `CourseDocumentEditor` requires one `ScaffoldAuthoringComposition`, while
  `ScaffoldLearnerApp` and `ContentRuntimeHost` require one
  `ScaffoldRuntimeComposition`. Internal Tiptap composers and renderers receive
  that exact lane composition; omission never selects a hidden Core default.
- Products that need both lanes construct a complete Core application with
  `createScaffoldApplication` from `@scaffold/core/extensions`. Lane-only hosts
  use `createCoreScaffoldAuthoringComposition` from
  `@scaffold/core/authoring` or `createCoreScaffoldRuntimeComposition` from
  `@scaffold/core/runtime`. These are the explicit Core-only constructors, not
  compatibility fallbacks.
- Mounted application or composition object identity participates in editor
  session lifetime. Replacing it establishes a new session; ordinary content
  updates using the same configuration identity retain the existing session.
- Layout model registration supplies pure definitions keyed by persisted
  variant. Authoring and runtime each register their own view bindings against
  the installed immutable definition registry. Each composition builds its
  view registry from those bindings and passes it to its Layout and Section
  node factory. Lane fixtures use the same factories with explicit bindings.
  [Model definitions](packages/core/src/editor/arrangements/layout/model/built-in-layout-definitions.ts) ·
  [Authoring construction](packages/core/src/composition/authoring/create-authoring-composition.ts) ·
  [Runtime construction](packages/core/src/composition/runtime/create-runtime-composition.ts)
- A complete Surface capability keeps one `SurfaceVariantDefinition`, one
  `SurfaceAuthoringViewBinding`, and one `SurfaceRuntimeViewBinding` together:

  ```ts
  interface SurfaceCapability {
    readonly definition: SurfaceVariantDefinition;
    readonly authoringView: SurfaceAuthoringViewBinding;
    readonly runtimeView: SurfaceRuntimeViewBinding;
  }
  ```

  Core capabilities are resolved before cumulative host additions. Application
  composition validates matching `variantId` values, builds one immutable
  neutral Surface registry, and projects only `views`/`chrome` to authoring and
  only `views` to learner runtime.

- Surface definition declaration, module import, normalization, and passive
  registry construction do not execute `createSurface`. Factory output is
  sampled during explicit application or lane composition. Slide-composition
  definitions additionally wrap deliberate creation so their closed settings,
  default, and structure invariants are checked for every produced Surface.
- Every variant uses the one Core-owned persisted `surface` node. Capabilities
  contribute metadata and environment views, never another Surface node or an
  internal node factory.
- Physical authoring and learner-runtime Surface binding inventories remain
  separate. Only `composition/application` joins both lanes; authoring and
  runtime composition can reach only their own lane, and neutral Surface code
  cannot relay either binding contract. `@scaffold/core/extensions` re-exports
  the minimum construction and projection types without exposing built-in
  registries, inventories, view maps, creation catalogues, or node factories.
- Authoring composition derives two immutable creation catalogues from the
  resolved application. The in-document catalogue has exactly three sources:
  installed Block definitions, installed Layout definitions, and fixed Core
  structural actions (currently Grid). The separate Surface-creation catalogue
  is derived only from installed Surface definitions; Surface templates never
  enter the in-document catalogue.
- The authoring composer installs the exact catalogue pair in its Tiptap editor.
  Editor-aware consumers resolve that session identity through
  `getScaffoldAuthoringCataloguesForEditor`; composition-owned consumers receive
  it directly. Learner runtime receives no authoring catalogue, and no consumer
  reconstructs or falls back to a module-global Core inventory.
- Neutral checked creation with only a schema requires an explicit
  `InsertCatalog` from its caller. The operation does not discover or default a
  capability universe.
- `@scaffold/core/extensions` exposes only
  `getScaffoldAuthoringCataloguesForEditor` and the
  `ScaffoldAuthoringCatalogues` and `BlockInsertVariantDefinition` types for
  catalogue consumption. Catalogue builders, storage constructors, Core
  structural actions, built-in definitions, and built-in inventories remain
  private.
- Importing a Block, Layout, or Surface definition never mutates a global
  registry or insertion catalogue.
- `entrypoints/*` owns the public package seams, `host/ports` owns neutral host
  operations, and `ui/components` owns reusable Radix wrappers.
- `presentation/model` and `learner-interaction/model` are shared neutral
  compiler, playback-contract, and reporting owners consumed by both authoring
  and learner runtime. Their editor counterparts under `editor/presentation`
  and `editor/learner-interaction` are authoring owners and cannot reach runtime
  implementations directly.
- `composition/model/slideshow-surface-program.ts` describes the combined
  program consumed by preview and learner playback. Only `AuthorPreviewStage`
  may dynamically load `ScaffoldAuthorPreviewApp`. Preparation uses the neutral
  program contract. The editor-scoped semantic document, Layer runtime and
  plugin lifetime live together in `runtime/foundation/runtime-semantic-document.ts`.
  Runtime composition installs this extension and players read the same instance.
- Reusable Layer mutation facts, typed refusals, placement rules, and structural
  transaction authorization belong to `document/model/layers`. The
  `document/authoring/layers` adapter owns capability and open-Layer lookup from
  live editor state plus Tiptap plugin installation, and passes immutable facts
  down to the shared policy. The installed Layout registry satisfies the
  Layer model's structural lookup directly. A lookup can miss and exposes only
  optional bounded placement and Section metadata. Section metadata includes
  the composition slot and optional ordered child structure, using the
  existing placement and document-tree types. This keeps Layer policy clear of
  the full Layout definition and its authoring configuration callbacks.
  Configuration access owns the callback types it consumes and the settings
  sheet re-exports its existing names.
  [Layer lookup](packages/core/src/document/model/layers/layer-layout-definition-lookup.ts) ·
  [Configuration access](packages/core/src/editor/configuration/configuration-access.ts) ·
  [Settings sheet](packages/core/src/editor/configuration/settings-sheet.ts)

Provider-neutral persisted schemas belong in Contracts. Any schema,
configuration, or Tiptap adaptation module that remains in Core is classified
by its exact editor-local role; those folder names receive no blanket shared
ownership or dependency-rule exemption.

### Feature module boundaries

- The Creative Scene authoring NodeView coordinates scene identity, selection
  and geometry drafts, media picking and checked scene edits. Its rich-text
  preview can move behind a read-only rendering interface. Stage image
  resolution and load state can move behind a view-local media hook with
  cleanup and stale-result protection. Keep picker completion, selection and
  edit commits coordinated by the NodeView so a late result cannot update a
  replaced scene or revive a stale draft.
  [Creative Scene authoring view](packages/core/src/editor/blocks/creative/creative-scene/CreativeSceneAuthoringView.tsx)
- The atomic Image Hotspot authoring canvas owns image-relative geometry,
  drawing, moving, resizing, and the bridge from local drafts to persisted
  assessment edits. Definition fields and the compact region editor popover
  are extraction seams using the canvas's existing values and callbacks.
  Preserve stable owner resolution, pointer capture and cancellation, the
  transaction at gesture completion, and selection and focus restoration.
  [Image Hotspot canvas](packages/core/src/editor/blocks/assessment/image-hotspot/image-hotspot-canvas.tsx)
- The presentation playback machine coordinates Surface advancement, waits,
  media startup, seek and cue execution. Pure clock projection and wait
  queries can move to runtime helpers. The serial cue worker can move to a
  sibling actor module under the same machine lifecycle. Keep one playback
  clock per Surface, with Layers consuming its position. Preserve cue report,
  navigation and boundary-release ordering, run identity, cancellation of
  obsolete work and subscription disposal.
  [Playback machine](packages/core/src/runtime/presentation/presentation-playback-machine.ts) ·
  [Playback session](packages/core/src/runtime/presentation/presentation-playback-session.ts)

## Scaffold Documents

The authored Scaffold document is the source artifact. Authoring state and
learner response state are separate:

- Authored content, structure, settings, and answer keys belong to the document
  and are persisted by the host.
- Learner responses, attempts, feedback, and progress belong to runtime state
  and are handled through host-provided ports.
- Learner projections must not expose private answer-key data.

Image Hotspot authoring and runtime share a read-only ProseMirror ancestor
lookup for the nearest owning assessment node and its position. Authoring owns
private attribute access and edits. Learner summary feedback validates the
public result returned through the assessment path. Shared assessment controls
live with their feature under `editor/assessment/shared`, with reusable course
UI under `ui/components/course`.
[Ancestor lookup](packages/core/src/editor/prosemirror/position/document-position.ts) ·
[Shared assessment code](packages/core/src/editor/assessment/shared) ·
[Learner summary feedback](packages/core/src/editor/blocks/assessment/shared/nodes/assessment-summary-feedback-runtime.tsx) ·
[Publication projection](packages/core/src/authoring/publication/document-projection.ts)

The current authored document format is pre-1.0 (`schemaVersion: 6`) and may
change. Hosts should load persisted authored JSON through the public format
boundary before handing it to the editor.

Scaffold is the open authoring and runtime engine; authorization, tenancy, and
entitlement enforcement belong exclusively to each host platform (such as
Moodle, Open edX, or a separate hosted product) rather than to Core or
Contracts. Under alpha format policy, Core, Contracts, Playground, and the LMS
adapters accept only the current v6 document format and current publication
envelopes, rejecting unsupported historical drafts and publications (including
pre-v6 formats, stale native drafts, and removed legacy flags) at every ingress.
Historical or restricted data is never silently converted to unrestricted
content; sites must reauthor affected content or run a separately authorised
host migration outside the open engine.

## Public Boundaries

Supported imports are intentionally role-based:

```ts
import { ... } from "@scaffold/core/runtime";
import { ... } from "@scaffold/core/authoring";
import { ... } from "@scaffold/core/format";
import { ... } from "@scaffold/core/ports";
import { ... } from "@scaffold/core/media-policy";
import { ... } from "@scaffold/core/extensions";
import "@scaffold/core/styles.css";

import { ... } from "@scaffold/contracts";
import { ... } from "@scaffold/grading";
```

The public package surface is pre-1.0 and should be treated as evolving until
the first stable release.

The public Format interactions example builds detached content using the
Surface factories and Tabs builder. It shares the Tabs Section control
declaration and neutral learner-interaction configuration projection with
production code. Playground can use the example to seed local content and
inspect compiled controls without loading the mounted authoring, workspace or
preview lanes.
[Format entrypoint](packages/core/src/entrypoints/format.ts) ·
[Interactions example](packages/core/src/format/examples/interactions-fixture.ts) ·
[Configuration projection](packages/core/src/learner-interaction/model/learner-interaction-configuration-projection.ts)

## Course Themes And Colour Modes

Core app chrome owns creation UI, toolbars, editing affordances and local
appearance preference. Course content owns document and interaction semantics,
Surface playback and scoped course presentation shared by Preview and learner
runtime. Hosts own native shells, permission checks, transport, persistence
and packaging. Reuse UI primitives and interaction mechanics where callers
share behavior. Keep styles scoped to the owning component, course theme or
host integration.
[App theme](packages/core/src/theme/app/AppThemeProvider.tsx) ·
[Course theme](packages/core/src/theme/course/CourseThemeProvider.tsx) ·
[CSS and localisation](documentation/engineering/frontend-standards.md#css-and-localisation)

- A course theme belongs to the authored document (`courseDocument.attrs.theme`). It stores
  `schemaVersion: 1`, exact `{ id, revision }` references to one Course design and one Course
  colour system, and sparse approved non-colour author overrides (`typography` and `design`).
  Persisted documents never store arbitrary colour values, raw CSS, or resolved light/dark style
  snapshots.
- The built-in default design ID `"scaffold-flow"` (`revision: "1"`) is a persisted Course design
  theme identifier, distinct from course `mode` and distinct from product Flow creation (which
  creates responsive `page` content and does not revive any retired Flow/Sequence mode).
- Authoring application colour mode belongs to local author preference. It changes the full-screen
  Scaffold authoring chrome and editing canvas, is not initialized from an LMS, and is not persisted
  in the course document.
- Learner Preview follows the current authoring application colour mode. This exercises the same
  contextual light/dark response that learner runtime receives from its host without changing the
  persisted course theme.
- Learner colour mode is supplied by the host when available and otherwise follows the browser
  preference. It selects the light or dark Course appearance for the active design and colour
  system without mutating persisted document state.

Contracts owns the portable persisted shape (`PersistedCourseThemeSchema`). Core owns the built-in
design registry (`scaffold-flow@1`, `pocket-atlas@1`), built-in colour-system registry
(`scaffold-indigo@1`, `pocket-atlas@1`), validation, deterministic theme resolution
(`resolveCourseTheme` and `resolveCourseThemeWithFallback`), semantic-state and data-series token
projection, and the scoped DOM/portal application seams (`CourseThemeProvider`,
`CourseThemePortalBoundary`, `useCourseTheme`). Semantic state scales (`info`, `warning`,
`success`, `error`, `correct`, `incorrect`, `completed`) remain colour-system-owned rather than
being inferred from arbitrary author colours.

Hosts may opt in to additive Course design and colour-system definitions through
`createScaffoldApplication({ courseThemes })` on `@scaffold/core/extensions` (and may pass
explicit `designs` / `colourSystems` registries to `CourseThemeProvider`). Host theme definitions
are pure structured data reusing the existing `CourseDesignThemeRevision` and
`CourseColourSystemRevision` contracts, including optional built-in style base reuse
(`baseRootClassName`) and allowlisted `tokenOverrides`; raw CSS in documents or theme definitions
and executable generators are rejected. Each `ScaffoldApplication` resolves its own immutable
`courseThemes` registries shared across authoring, Preview, and learner runtime so simultaneous
hosts remain isolated and duplicate `(id, revision)` registrations fail deterministically. When a
saved host design or colour system is missing, the persisted reference is never mutated: authoring
shows explicit author feedback while rendering with a safe built-in default, learner runtime falls
back silently to the safe built-in default, and reinstalling the host theme restores the saved
appearance immediately. Core contains no private host branding and has no LMS-specific dependency.

### Host-owned React contexts

`ScaffoldServicesProvider` is the neutral, host-owned React context for
adapter-supplied media, assessment, and learner-activity services. It is
exported from `@scaffold/core/runtime`, but it is shared by authoring and
learner-runtime consumers rather than owned by the learner runtime.

Persistence is not part of `ScaffoldServicesProvider` or
`ScaffoldRuntimePorts`. Authoring saves explicitly through
`services.artifactPersistence`; learner runtime does not receive an artifact
persistence service. XBlock Studio assembles artifact persistence in its
authoring services. The student port assembly supplies media, assessment,
learner activity and, when configured, learning events.
[XBlock authoring ports](adapters/xblock/frontend/src/inner/authoring-ports.ts) ·
[XBlock learner ports](adapters/xblock/frontend/src/inner/ports.ts)

`ScaffoldArtifactIdentityProvider` is a separate internal, host-owned context
shared by authoring and learner runtime. It normalizes artifact identity,
preserves unsafe-missing-identity behavior, and isolates runtime state by
artifact. It is not part of the public package surface.

This is a pre-1.0 breaking correction. `ScaffoldRuntimeProvider` and the former
runtime artifact-identity exports were removed without aliases or compatibility
shims. Consumers should use `ScaffoldServicesProvider`; artifact identity
remains internal.

## Verification Ownership

[Frontend engineering standards](documentation/engineering/frontend-standards.md)
cover frontend implementation, review and enforcement across Core and hosts.

Dependency-cruiser owns JavaScript/TypeScript source dependency and
reachability evidence only. It does not analyze PHP or Python adapter code.
Oxlint and TypeScript own static source evidence, Vitest owns executable
contracts and behavior, parsed metadata tests own manifests and public maps,
artifact checks own generated and vendored byte drift, and native adapter tests
own their platform-language boundaries.

The root verification surface is:

```sh
vp run verify:static
vp run verify:architecture
vp run verify:artifacts
vp run verify:tooling
vp run verify:unit
vp run verify:build
vp run verify:release
```

`verify:release` aggregates all six focused commands without parsing or
normalizing their native output.

## Scaffold Agent

The public repository contains only the neutral integration seam and unavailable
state for Scaffold Agent. Active Agent behavior belongs to the separate hosted
product and is not shipped through public adapters.
