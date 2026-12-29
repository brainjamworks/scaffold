# Add A Host Extension Pack

Use this guide when a host application contributes additive Blocks, Layouts, or
Surface variants through `@scaffold/core/extensions` without modifying Core's
built-in registries, lane inventories, or dispatch code.

For built-in Core features that ship inside `@scaffold/core`, use
[Add A Block](./add-block.md) and [Add A Layout](./add-layout.md) instead.

## Public Boundary

Host extension packs consume only Scaffold's public package entrypoints:

```ts
import {
  createEmbeddedNodeId,
  createHostBlockNodeView,
  createScaffoldApplication,
  defineBlock,
  defineScaffoldExtensionPack,
  getScaffoldAuthoringCataloguesForEditor,
  getScaffoldCapabilitiesForEditor,
  useLearningEventReporter,
  type BlockCapability,
  type CourseColourSystemRevision,
  type CourseDesignThemeRevision,
  type CourseThemeExtension,
  type LayoutCapability,
  type LayoutComponentProps,
  type LayoutRuntimeViewProps,
  type ScaffoldApplication,
  type ScaffoldExtensionPack,
  type SurfaceAuthoringViewProps,
  type SurfaceCapability,
  type SurfaceRuntimeViewProps,
} from "@scaffold/core/extensions";
```

Core keeps built-in registries, built-in lane inventories, catalogue builders,
and internal node factories private. A host pack declares neutral definitions
and explicit authoring/runtime views, bundles them with
`defineScaffoldExtensionPack(...)`, and composes an isolated application with
`createScaffoldApplication({ packs })`.

## Recipes

| Capability Kind     | Persisted Node Shape                               | Neutral Definition         | Authoring Binding                                         | Runtime Binding                                                     |
| ------------------- | -------------------------------------------------- | -------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| `BlockCapability`   | Custom ProseMirror `Node` named `nodeType`         | `defineBlock(...)`         | `authoringExtension` (Tiptap bundle with 1 root `Node`)   | `runtimeExtension` (Tiptap bundle with 1 root `Node`)               |
| `LayoutCapability`  | Core `layout` (`attrs.variant === id`) + `section` | `LayoutDefinition`         | `authoringView: { id, layout, section?, sectionFrame? }`  | `runtimeView: { id, component?, sectionComponent?, sectionFrame? }` |
| `SurfaceCapability` | Core `surface` (`attrs.variant === id`)            | `SurfaceVariantDefinition` | `authoringView: { variantId, component, configuration? }` | `runtimeView: { variantId, component }`                             |

## Neutral Definitions

Keep every definition a pure, side-effect-free value. Importing a host pack
module must never mutate a registry, lane list, or insertion catalogue.

- **Block definition**: Build with `defineBlock({ nodeType, title, configuration?, documentTree?, insert? })`.
  - Validate persisted `attrs.data`, `attrs.settings`, or `attrs.options` with a
    strict Zod schema on `configuration.schema`.
  - Keep `insert.category` aligned with the product categories in
    [Add A Block](./add-block.md#catalog-category).
  - Never use the reserved compatibility node names `unavailable_block`,
    `unavailable_layout`, or `unavailable_surface`.
- **Layout definition**: Export a pure `LayoutDefinition` (`id`, `title`,
  `description`, `icon`, `category`, `createContent`, `section`, optional
  `documentTree`).
  - Core owns the `layout` and `section` ProseMirror nodes; never register a
    Block definition for `layout` or `section`.
  - `createContent()` must emit `{ type: "layout", attrs: { id, variant: id, options: {} }, content: [...] }`
    with `attrs.variant` matching `definition.id` and one or more `section`
    children.
- **Surface variant definition**: Export a pure `SurfaceVariantDefinition`
  (`id`, `modes`, `title`, `description`, optional `catalogue`,
  `settingsSchema`, `structurePolicy`, `documentTree`, and `createSurface`).
  - Core owns the single persisted `surface` node; a Surface capability
    contributes metadata and environment views without changing Surface
    dispatch.
  - `id` must be stable kebab-case and must not collide with Core or another
    installed pack.
  - `createSurface({ surfaceId })` must return a `surface` node whose
    `attrs.id` equals `surfaceId`, whose `attrs.variant` equals `definition.id`,
    whose `attrs.settings` satisfies `settingsSchema`, and whose direct
    children satisfy `structurePolicy.fixedChildren` when declared.
  - Multiple host Surface variants (for example a single-region content slide
    and a two-region split slide) can live in the same pack or separate packs
    with distinct `id`, `settingsSchema`, `structurePolicy.fixedChildren`, and
    `catalogue` sections.

## ID Setup And Named Layout Props

### Persisted Node IDs Via `createEmbeddedNodeId`

Every persisted node except `doc` and `text` carries a 12-character
`EmbeddedNodeId` on `attrs.id`. `@scaffold/core/extensions` exports
`createEmbeddedNodeId()` for host content factories:

- Call `createEmbeddedNodeId()` inside `BlockDefinition.insert.content()`,
  `LayoutDefinition.createContent()`, `LayoutSectionDefinition.create()`, and
  child nodes created by `SurfaceVariantDefinition.createSurface(...)`.
- Never hardcode static IDs in content factories; repeated insertions or
  surface template identity reservation will collide or be refused.
- In `createSurface({ surfaceId })`, always assign the caller-supplied
  `surfaceId` to the root `surface` node's `attrs.id`. Child nodes (`region`,
  `layer`, `paragraph`) may either allocate IDs with `createEmbeddedNodeId()`
  or omit `id` so Core's template insertion assigns unused IDs.

```tsx
const blockCapability: BlockCapability = {
  definition: defineBlock({
    nodeType: "host_consumer_badge",
    title: "Host Consumer Badge",
    configuration: {
      attr: "data",
      schema: z.object({ label: z.string().min(1) }).strict(),
      controls: [],
    },
    insert: {
      id: "host-consumer-badge",
      title: "Host Consumer Badge",
      description: "Insert Host Consumer Badge",
      icon: CircleIcon,
      category: "content",
      content: () => ({
        type: "host_consumer_badge",
        attrs: {
          id: createEmbeddedNodeId(),
          data: { label: "Host badge copy" },
        },
      }),
    },
  }),
  authoringExtension: createBlockNode("authoring"),
  runtimeExtension: createBlockNode("runtime"),
};
```

### Recovering A Block View After A Render Error

For a React Block, return `createHostBlockNodeView(BadgeView)` from the node's
`addNodeView()` in both authoring and runtime. The helper accepts the same
renderer options as Tiptap's `ReactNodeViewRenderer`. Keep the usual
`NodeViewWrapper` and, for editable child content, `NodeViewContent` in the view.

If the view throws during rendering, React reports the original error and the
Block shows a local **Retry** action. The fallback keeps a content mount for
non-leaf nodes. Test recovery with a sibling Block and check that the document
and child content survive the failure and retry.

Blocks that register a renderer directly own their own error handling. The
helper does not handle failures in event handlers or asynchronous host calls.

### Named Layout View Props And Registration Keys

Layout views use distinct registration property names and exported prop types
per lane:

- **Authoring (`LayoutViewRegistration`)**: pass the React component on the
  **`layout`** property, typed with **`LayoutComponentProps`** (`definition`,
  `blockDefinitions`, `editable`, `isEmpty`, plus Tiptap `NodeViewProps`).
- **Learner runtime (`LayoutRuntimeViewRegistration`)**: pass the React
  component on the **`component`** property, typed with
  **`LayoutRuntimeViewProps`** (`runtimeView`, `isEmpty`, plus Tiptap
  `NodeViewProps`).

```tsx
function HostLayoutAuthoringView({ definition, node }: LayoutComponentProps) {
  return (
    <div
      data-host-layout-authoring={definition?.id ?? String(node.attrs["variant"] ?? "")}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <NodeViewContent />
    </div>
  );
}

function HostLayoutRuntimeView({ node, runtimeView }: LayoutRuntimeViewProps) {
  return (
    <div
      data-host-layout-runtime={runtimeView?.id ?? String(node.attrs["variant"] ?? "")}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <NodeViewContent />
    </div>
  );
}

const layoutCapability: LayoutCapability = {
  definition: hostLayoutDefinition,
  authoringView: {
    id: "host-consumer-stack",
    layout: HostLayoutAuthoringView,
  },
  runtimeView: {
    id: "host-consumer-stack",
    component: HostLayoutRuntimeView,
  },
};
```

Surface bindings use `variantId` and `component` in both lanes, typed with
`SurfaceAuthoringViewProps` and `SurfaceRuntimeViewProps`.

## Catalogue And Views

`createScaffoldApplication(...)` derives two immutable authoring catalogues
from Core plus the installed host packs:

- `application.authoring.catalogues.inDocument`: built from installed Block
  `insert` definitions, installed Layout definitions, and Core's fixed
  structural actions (Grid). Surface variants never enter `inDocument`.
- `application.authoring.catalogues.surfaceCreation`: built exclusively from
  installed Surface definitions that declare `catalogue`.
  - Valid sections are `"title"`, `"content"`, `"image"`, and `"assessment"`.
  - Each `section:order` pair must be unique across Core and all installed
    packs. Reserve a dedicated high positive integer range (for example
    `9_900+`) for host Surface variants so they do not collide with Core
    built-ins.

Inside editor-aware extensions, read installed session state through
`getScaffoldCapabilitiesForEditor(editor)` and
`getScaffoldAuthoringCataloguesForEditor(editor)` instead of caching global
registries.

Keep authoring and learner-runtime views strictly separated:

- `application.authoring` mounts only authoring extensions and authoring views
  (Block `authoringExtension`, Layout `authoringView`, Surface
  `authoringView`).
- `application.runtime` mounts only learner-safe extensions and runtime views
  (Block `runtimeExtension`, Layout `runtimeView`, Surface `runtimeView`).
  Authoring Preview uses `application.runtime`, not authoring views with
  `editable={false}`.
- Never branch learner behavior behind `editor.isEditable` inside an authoring
  view, and never import authoring chrome into runtime views.

## Explicit Host Composition

Bundle capabilities with `defineScaffoldExtensionPack(...)` (using a stable
kebab-case `id`), compose an application with `createScaffoldApplication(...)`,
and pass the resulting object explicitly to Scaffold's public entries:

```tsx
import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { createScaffoldApplication, defineScaffoldExtensionPack } from "@scaffold/core/extensions";
import { ScaffoldLearnerApp } from "@scaffold/core/runtime";

export const hostPack = defineScaffoldExtensionPack({
  id: "acme-learning-pack",
  blocks: [hostBadgeBlock],
  layouts: [hostStackLayout],
  surfaces: [hostNarrativeSlide, hostSplitSlide],
});

export const hostApplication = createScaffoldApplication({
  packs: [hostPack],
});

// Authoring (includes lazy Preview and publication preparation):
<ScaffoldAuthoringEntry
  application={hostApplication}
  artifact={artifact}
  services={hostServices}
/>;

// Learner runtime (must compose the same pack):
<ScaffoldLearnerApp
  bootstrap={learnerBootstrap}
  composition={hostApplication.runtime}
  services={learnerServices}
/>;
```

Composition guarantees:

- **Explicit isolation**: Every `createScaffoldApplication(...)` call returns
  an isolated, frozen `ScaffoldApplication`. Sibling applications without the
  pack see zero leakage in registries, catalogues, or views.
- **Core-first additive resolution**: Core built-ins resolve before host packs.
  Host packs cannot override Core Block `nodeType`s, insert action IDs, Layout
  IDs, or Surface variant IDs.
- **Fail-fast composition validation**: `defineScaffoldExtensionPack` and
  `createScaffoldApplication` reject non-kebab-case or duplicate pack IDs,
  duplicate capability or insert-action IDs, duplicate Surface `section:order`
  positions, reserved `unavailable_*` extension names, missing or mismatched
  authoring/runtime bindings, missing or duplicate root Block `Node`s, and
  invalid `SurfaceVariantDefinition.createSurface(...)` outputs (wrong node
  type, wrong `surfaceId`, wrong `variant`, invalid default `settings`, or
  `fixedChildren` mismatch).
- **Dormant Block and Layout factories**: `BlockDefinition.insert.content()`
  and `LayoutDefinition.createContent()` are intentionally not executed during
  `createScaffoldApplication(...)`. Verify them with checked creation tests
  before shipping a pack.

## Publication And Unavailable-Content Behavior

Host capabilities participate in Scaffold's full portable document lifecycle:

1. **Pack installed**:
   - Authoring establishes the document as `supported`, renders live authoring
     views, and canonicalizes with valid stable `EmbeddedNodeId`s and zero
     `unavailable_*` compatibility nodes.
   - Preview and publication (`prepareLearnerContent`) preserve the exact
     stable IDs into `learnerContent`.
   - `ScaffoldLearnerApp` mounts live runtime views with those same stable IDs.
2. **Pack missing in authoring** (opening a host-authored document in a
   Core-only or differently configured application):
   - Authoring establishes safely as `unavailable` (not a fatal load crash) and
     renders read-only compatibility placeholders (`unavailable_block`,
     `unavailable_layout`, `unavailable_surface`) without exposing private host
     payload copy in placeholder text.
   - Authors can edit unrelated Core content and save **losslessly**:
     canonicalization unwraps compatibility placeholders back to the exact
     original host JSON subtrees, persisting zero `unavailable_*` nodes.
   - **Preview** and **Publication** are **refused** with structured
     `unavailable-content` diagnostics naming each missing `kind`
     (`"block" | "layout" | "surface"`), `capabilityId`, `stableId`, and `path`.
     The host's publish port is never called.
3. **Pack missing in learner runtime**:
   - `ScaffoldLearnerApp` refuses raw unknown host content with
     `invalid-learner-content` and preserves a structured publication refusal
     envelope with `unavailable-content`, never mounting partial host views.
4. **Reopening with the pack reinstalled**:
   - All preserved host Blocks, Layouts, and Surfaces return live with their
     original stable IDs alongside any unrelated edits saved while the pack was
     absent.

### Publishing to another application

Preview always uses the author's installed runtime. If the learner application
differs, declare its actual composition on the publication port so Scaffold can
check the document before sending it.

```ts
const destination = {
  status: "known",
  composition: learnerApplication.runtime,
} satisfies LearnerPublicationDestination;

const learnerPublication = { ...publicationPort, destination };
```

Import `LearnerPublicationDestination` from `@scaffold/core/ports`. Host
permissions and authorization remain host-owned outside the open engine. Missing
extensions produce `unavailable-content` with the affected IDs and paths. If the
host cannot determine the learner composition, set `destination` to
`{ status: "unknown" }` to block publication while keeping local preview
available. Omitting `destination` means the learner uses the same application.

## Host Course Themes (`courseThemes`)

Hosts that need custom Course designs or colour systems can opt in through
`createScaffoldApplication({ courseThemes })` using the same immutable
application scope shared by authoring, Preview, and learner runtime:

```tsx
import {
  createScaffoldApplication,
  type CourseColourSystemRevision,
  type CourseDesignThemeRevision,
} from "@scaffold/core/extensions";

const acmeForest: CourseColourSystemRevision = {
  id: "acme-forest",
  revision: "1",
  label: "Acme Forest",
  description: "A calm mint-led host colour system.",
  radix: { accentColor: "mint", grayColor: "sand" },
  dataSeries: {
    light: ["#0d7a5f", "#1c6ea4", "#8c5a00", "#9e3a59", "#5b4cb3", "#2d7d46", "#b54a24", "#36627a"],
    dark: ["#5ce1b8", "#6cc4ff", "#ffd166", "#ff8fa8", "#b6a6ff", "#7be098", "#ff9b71", "#8ad6e8"],
  },
  semantics: {
    info: "cyan",
    warning: "amber",
    success: "mint",
    error: "ruby",
    correct: "mint",
    incorrect: "ruby",
    completed: "green",
  },
};

const acmeEditorial: CourseDesignThemeRevision = {
  id: "acme-editorial",
  revision: "1",
  label: "Acme Editorial",
  description: "A serif-led host Course design with approved token overrides.",
  defaultColourSystem: { id: "acme-forest", revision: "1" },
  radix: { radius: "small", scaling: "105%", panelBackground: "translucent" },
  typography: {
    defaultFontId: "scaffold-source-serif-4",
    headingFontId: "scaffold-poppins",
    codeFontId: "scaffold-jetbrains-mono",
  },
  authorDefaults: {
    typography: {
      defaultFontId: "scaffold-source-serif-4",
      headingFontId: "scaffold-poppins",
      codeFontId: "scaffold-jetbrains-mono",
      bodyWeight: 500,
      headingWeight: 700,
      courseTextSize: "standard",
      bodyLineSpacing: "relaxed",
      headingLineSpacing: "tight",
      headingLetterSpacing: "wide",
      uppercaseHeadings: true,
    },
    design: { roundness: "subtle", stroke: "strong", shadow: "soft", density: "spacious" },
  },
  authorMappings: {
    typography: {
      courseTextSize: { smaller: "0.94", standard: "1", larger: "1.12" },
      bodyLineSpacing: { tight: "1.45", standard: "1.6", relaxed: "1.75" },
      headingLineSpacing: { tight: "1.08", standard: "1.2", relaxed: "1.32" },
      headingLetterSpacing: { tight: "-0.01em", standard: "0.01em", wide: "0.06em" },
    },
    design: {
      roundness: { square: "none", subtle: "small", rounded: "medium", full: "full" },
      stroke: { light: "1px", standard: "1.5px", strong: "2px" },
      shadow: {
        none: "none",
        soft: "0 2px 6px rgb(15 23 42 / 0.14)",
        defined: "0 6px 18px rgb(15 23 42 / 0.22)",
      },
      density: { compact: "0.9", comfortable: "1", spacious: "1.2" },
    },
  },
  baseRootClassName: "sc-course-theme-scaffold-flow-v1",
  tokenOverrides: {
    "--sc-container-flow-gap": "1.25rem",
    "--sc-course-assessment-control-min-height": "3rem",
  },
  rootClassName: "sc-course-theme-acme-editorial-v1",
};

export const hostApplication = createScaffoldApplication({
  courseThemes: {
    designs: [acmeEditorial],
    colourSystems: [acmeForest],
  },
});
```

Host Course theme guarantees:

- **Application-scoped isolation**: Two simultaneous `createScaffoldApplication`
  instances can register different designs and colour systems without leaking
  into each other or mutating Core's built-in registries. Standalone
  `CourseThemeProvider` mounts may also pass `designs={app.courseThemes.designs}`
  and `colourSystems={app.courseThemes.colourSystems}`.
- **Deterministic failure on invalid or duplicate revisions**: Duplicate
  `(id, revision)` pairs (including collisions with Core built-ins such as
  `scaffold-flow@1` or `scaffold-indigo@1`), unknown `defaultColourSystem`
  references, unknown font IDs, unapproved `tokenOverrides` property names, and
  raw CSS payloads fail fast during `createScaffoldApplication(...)`.
- **No raw CSS from documents**: Persisted documents store only
  `{ schemaVersion: 1, design: { id, revision }, colourSystem: { id, revision }, overrides }`
  with strict non-colour author overrides (`typography` and `design`).
- **`scaffold-flow` design ID vs. Flow creation**: `"scaffold-flow"`
  (`revision: "1"`) is the built-in persisted Course design theme ID, distinct
  from course `mode` and distinct from product Flow document creation (which
  creates responsive `page` documents and does not revive any retired
  Flow/Sequence mode).
- **Missing host theme preservation and safe fallback**: Opening a document
  referencing a missing host design or colour system never mutates the saved
  `theme` reference. Authoring displays explicit author feedback (in both the
  Course theme scope and Course theme panel) while rendering safely with the
  built-in default; learner runtime falls back silently to the safe built-in
  default; reinstalling the host theme immediately restores the saved
  appearance.

## When Graded Activities Require Contracts, Grading, Or Adapters

Not every interactive host Block needs changes outside a host extension pack.
Use the boundary below to decide which packages must change:

| Host Activity Shape                                                                                                                                                                                       | Host Extension Pack Only                                                                                                                                                                                                  | `@scaffold/contracts`                                                                                                                             | `@scaffold/grading`                                                                                     | LMS Adapters (`xblock` / `moodle` / Host Backend)                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content, display, media, Layout, or Surface variant (including emitting `BlockLearningEventInput` via `useLearningEventReporter`)                                                                         | Yes — compose pack into authoring + learner bundles                                                                                                                                                                       | No                                                                                                                                                | No                                                                                                      | Only bundle the pack in the adapter's authoring and learner frontends                                                                                                                                             |
| Unscored stateful learner activity using existing `LearnerActivityRecord` JSON payloads                                                                                                                   | Yes — compose pack into authoring + learner bundles                                                                                                                                                                       | No                                                                                                                                                | No                                                                                                      | Only bundle the pack in authoring + learner frontends                                                                                                                                                             |
| Graded activity projecting cleanly into an existing `AssessmentInteractionKind` (`single-select`, `multi-select`, `sequence`, `match`, `classify`, `fill-blanks`, `spatial-hotspot`, `spatial-placement`) | Needs authoring + runtime pack wiring and strict answer-key stripping in `projectLearnerNode` (note: Core's internal `ProblemShell` / `useAssessmentRuntime` helpers are not yet exported on `@scaffold/core/extensions`) | No new union member needed if reusing existing interaction, answer-key, and response schemas                                                      | No new grader branch needed                                                                             | Must still bundle the host pack in authoring + learner frontends; existing server-side schema validation and grading work only if the projected `AssessmentTargetContract` matches the existing contract verbatim |
| Graded activity introducing a **new** interaction kind, answer-key shape, or grading algorithm                                                                                                            | Not sufficient alone                                                                                                                                                                                                      | **Required**: add the new `AssessmentInteractionKind`, interaction/answer-key/response Zod schemas, and regenerate portable JSON Schema artifacts | **Required**: implement deterministic grading in `gradeAssessment(...)` for Playground and JS consumers | **Required**: sync the updated portable JSON Schema artifacts and implement server-side validation, answer-key projection, and grading (adapters never bundle `@scaffold/grading` into the learner browser)       |

Never persist learner responses in the ProseMirror document, and never leak
private answer keys into `learnerContent`.

## Verification And Conformance

Before shipping a host extension pack, verify all four layers:

1. **Composition and isolation**: confirm neutral registries, `inDocument` and
   `surfaceCreation` catalogues, authoring/runtime views, `documentTree`, and
   zero leakage into a sibling Core-only `createScaffoldApplication()`.
2. **Checked creation (dormant factories)**: run checked catalogue creation on
   every host Block and Layout to confirm valid `EmbeddedNodeId`s, valid
   `configuration.schema` attrs, and matching `layout.attrs.variant`.
3. **Authoring, preservation, publication, and learner roundtrip**: verify
   insertion, canonical save, re-establish, Preview, learner runtime rendering
   with matching stable IDs, missing-pack lossless preservation, and structured
   `unavailable-content` refusal.
4. **Broken-pack rejection**: confirm invalid Surface factories, duplicate IDs,
   catalogue position collisions, reserved `unavailable_*` names, and missing
   or mismatched lane bindings throw fast without mutating clean apps.

Inside this repository, reusable test-only conformance helpers live in
`packages/core/src/composition/application/testing/host-extension-pack-conformance.ts`
(intentionally excluded from production entrypoints and build outputs), with
reference fixtures in
`packages/core/src/composition/application/fixtures/host-extension-pack-fixture.tsx`.

### Commands

Run the focused host-pack unit and browser conformance suites:

```sh
(cd packages/core && vp test run --project unit src/entrypoints/extensions.test.ts src/entrypoints/extensions.consumer.test.tsx src/composition/application/host-extension-pack-lifecycle.test.ts)
(cd packages/core && vp test run --project browser src/entrypoints/extensions.consumer.browser.test.tsx)
```

Verify documentation formatting, architecture boundaries, and workspace types:

```sh
vp run verify:docs
vp run verify:architecture
vp run verify:types
```

## Bans

- Do not import internal Core registries, lane inventories, view maps, or
  test-only conformance helpers from production host code; consume only
  `@scaffold/core/extensions` and its sibling public entrypoints.
- Do not hardcode static `attrs.id` strings in Block, Layout, or Surface
  factories; use `createEmbeddedNodeId()` (and the provided `surfaceId` on the
  root `surface` node).
- Do not register a Block definition for `layout`, `section`, or `surface`, and
  do not use reserved `unavailable_*` node names.
- Do not swap `authoringView.layout` (`LayoutComponentProps`) and
  `runtimeView.component` (`LayoutRuntimeViewProps`), or mix authoring chrome
  into learner-runtime views.
- Do not bypass missing-pack publication refusal or persist `unavailable_*`
  compatibility nodes into canonical documents.
- Do not add a new graded interaction kind inside a host pack alone without
  updating `@scaffold/contracts`, `@scaffold/grading`, and server-side LMS
  adapters.
