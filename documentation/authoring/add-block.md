# Add A Block

Scaffold intentionally does not generate Block files. Use this guide as the
implementation checklist and copy only the relevant shape from a blessed
example. This keeps new Blocks aligned with the current application,
composition and capability architecture rather than a parallel template
implementation.

If you are contributing an additive host Block through
`@scaffold/core/extensions` rather than adding a Core built-in Block, see
[Add A Host Extension Pack](./host-extension-packs.md).

Choose the content shape before creating the Block. Blocks own authored
content or one atomic widget; layouts own repeated regions that can contain
other blocks.

If the feature is repeated structured content, decide whether it is a course
block with repeated child field nodes or a layout with repeated sections before
choosing this guide. Use a block when each repeated item is owned by one block
and should contain only rich field content. Use a layout when each repeated item
is a content region that can contain other course blocks.

For block-owned repeated items, model every editable item as a real child node.
Do not store repeated authored content in `attrs.data`, and do not build a
parallel SVG/text-slot model. The current supported pattern is stable HTML
NodeViews around `text_content+` child nodes.

## Recipes

| Recipe                 | Use When                                                                                                                                        | Blessed Example                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `content`              | The block owns authored prose or structured content and does not need assessment runtime state.                                                 | `packages/core/src/editor/blocks/presentation/callout`                                    |
| `settings-data`        | The block is a content block with a validated `data` or settings surface. Start here when the block is mostly display plus configuration.       | `packages/core/src/editor/blocks/presentation/callout`                                    |
| `assessment-composite` | The block is an assessment made of ProseMirror child nodes and private answer-key attrs. Learner responses must not be written to the document. | MCQ: `packages/core/src/editor/blocks/assessment/mcq`                                     |
| `shell-widget`         | The block is an assessment shell with one opaque atomic widget child for the interactive surface.                                               | Image Hotspot: `packages/core/src/editor/blocks/assessment/image-hotspot`                 |
| `learner-activity`     | The block is an ungraded stateful learner activity persisted through `LearnerActivityPort` with a bounded per-kind state schema.                | Reveal & Reflect: `packages/core/src/editor/blocks/presentation/reveal-reflect`           |
| `media-widget`         | The block is one visible atomic/media widget with structured data and no assessment projection.                                                 | [Image definition](../../packages/core/src/editor/blocks/media/image-block-definition.ts) |

These recipe names are canonical. Use the same names in plans, docs, review
comments, and contract tests.

## Catalog Category

Every insertable block must choose exactly one `insert.category`. This is a
product discovery category for the slash menu, block strip, and checked insert
catalog.
It is not a ProseMirror content group and must not be used for schema logic.

Use the smallest category that describes why an author would look for the
block:

| Category     | Use When                                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content`    | Authored prose, structured notes, definitions, links, or lists that are primarily written content.                                                                                                            |
| `display`    | Editorial presentation blocks whose main value is emphasis, hierarchy, or visual storytelling around existing authored content.                                                                               |
| `media`      | Images, audio, galleries, figures, annotated media, and media/layout hybrids whose primary object is a media asset.                                                                                           |
| `data`       | Tables, charts, code, or other blocks whose primary object is structured data or technical notation.                                                                                                          |
| `assessment` | Graded or answer-key-backed question blocks that use assessment runtime semantics.                                                                                                                            |
| `activity`   | Stateful learner activities that are not answer-key-backed assessments, such as checklists or flashcards.                                                                                                     |
| `embed`      | External provider embeds and provider-specific embed shortcuts.                                                                                                                                               |
| `layout`     | Generic containers that create regions for other course blocks. Shown to authors as “Containers”; use another category when a layout preset is really an activity, display pattern, or media/data experience. |

Do not use `content` as the default bucket for anything that is merely
insertable. If a block exists mostly to make authored material look like a
pull quote, epigraph, stat, or roadmap, use `display`. If it exists around an
image, audio clip, figure, or gallery, use `media`. If it stores learner
progress without an assessment answer key, use `activity`.

## Required Shape

Block definitions and lane composition must stay explicit. A definition is a
pure value: importing it must not mutate a registry, lane list, or insert
catalog.

```txt
pure block definition + optional operational capabilities
        |
        +--> builtInBlockCapabilityRegistrations
                +--> builtInBlockDefinitions --> immutable lookup by nodeType
                +--> builtInBlockAuthoringBindings --> authoring composition
                +--> builtInBlockRuntimeBindings   --> runtime composition

definition.insert + explicit non-block actions
        |
        +--> builtInInsertCatalog
```

- Declare metadata through one pure `defineBlock(...)` definition and add its
  registration to `builtInBlockCapabilityRegistrations`. Add an operational
  capability such as duplication repair only when the Block owns private
  references that require it; do not put that operation on the definition.
- Export learner-safe runtime and authoring extension bundles, then add bindings
  for them to `builtInBlockRuntimeBindings` in `runtime-block-extensions.ts` and
  `builtInBlockAuthoringBindings` in `authoring-block-extensions.ts`. Include
  the parent node and private child nodes such as title, item, prompt, term,
  definition, canvas, or group nodes in dependency order inside each bundle.
- Let `built-in-insert-catalog.ts` derive block actions from
  `builtInBlockDefinitions`; do not add import-time or mutable insertion setup.
- Do not add a course block or its private child nodes to the document
  composers. Those files are base editor infrastructure, not block extension
  composition roots.
- Put the parent ProseMirror node in `group: \`block ${COURSE_BLOCK_CONTENT}\``.
- Put provider-neutral persisted schemas in `packages/contracts`. Keep a schema
  in Core only when it has an exact editor-local configuration or Tiptap
  adaptation role; `schemas/` and `configuration/` are not blanket shared
  owners.
- Derive TypeScript types with `z.infer`; do not hand-write sibling payload types.
- Let the globally mounted Tiptap UniqueID extension own `attrs.id` for every
  persisted node except `doc` and `text`. When insertion or fixture JSON
  supplies a node id explicitly, generate it with `createEmbeddedNodeId()`.
- Use `describeBlockContract(...)` in the Block's contract test.
- Register the neutral definition in [built-in-block-definitions.ts](../../packages/core/src/editor/blocks/built-in-block-definitions.ts).
  Follow the separate [authoring](../../packages/core/src/editor/blocks/authoring-block-extensions.ts)
  and [runtime](../../packages/core/src/editor/blocks/runtime-block-extensions.ts)
  imports for the same node type. Keep any local barrel side-effect free.
- Put block-specific CSS beside the block. Do not place `.sc-<block>` styling
  in `packages/core/src/styles/globals.css`.
- Normal structured React course blocks must render their parent NodeView with
  `createTiptapResizableReactNodeView(...)`. Plain `ReactNodeViewRenderer(...)`
  is for private child/slot NodeViews and special native textblock children,
  not the selectable parent course block.
- Normal structured visual blocks must declare:

  ```ts
  frame: {
    resizable: true,
    resizeMode: 'responsive',
  }
  ```

- The owned visual block surface must expose
  `courseBlockAuthoringFrameAttributes(...)`. Do not manually create
  `data-authoring-frame-wrapper`; the shared frame wrapper owns that DOM.
- Declare placeholders on the block definition, keyed by the actual owner node
  type. For field slots, use keys such as `callout_title` or
  `pull_quote_body`. For block-container slots, use keys such as
  `comparison_panel` or `marginalia_gutter`, not `paragraph`.

### Runtime / Authoring Files

Every new block must have an explicit definition plus runtime and authoring
extension bundles:

```txt
packages/core/src/editor/blocks/<Block>/
  <block>-definition.ts
  node.ts
  <block>-runtime-extension.tsx
  <block>-authoring-extension.tsx
  <Block>.tsx
  <Block>.test.ts
  index.tsx
```

`<block>-definition.ts` owns pure shared metadata: frame metadata,
placeholders, identity, insert metadata, settings configuration, and
assessment/activity capability metadata. Operational policies such as private
reference repair belong to the capability registration, not the definition or
Tiptap node type.

`<block>-runtime-extension.tsx` owns learner-safe NodeView wiring. It must be
safe for `CourseDocumentViewer` and LMS learner bundles to import.

`<block>-authoring-extension.tsx` owns editor-only NodeView wiring such as
authoring chrome, file pickers, data editors, and other mutation controls.

`index.tsx` is a convenience barrel. Runtime and authoring composition use the
explicit extension bundles, not broad convenience imports.

Every selectable parent course block uses the model factory pattern:

```txt
node.ts             # create<Block>Node({ addNodeView? }), schema-safe
<block>-runtime-extension.tsx
<block>-authoring-extension.tsx
index.tsx
```

Do not import `createTiptapResizableReactNodeView(...)`, settings controls,
interaction target helpers, file pickers, or shell chrome from `node.ts` or
the runtime extension bundle.

Runtime owns learner rendering. Authoring owns editing. Learner preview must use
the runtime extension, not the authoring extension mounted with
`editable=false`.

Do not split every child node automatically. Split private child nodes only
when their NodeView mixes learner rendering with authoring controls such as
add/delete/reorder buttons, correct-answer editing, feedback editing, settings
popovers, file pickers, or mutation controls. Dropdown choices are the reference
example.

Attr ownership must follow the shared model:

| Need                  | Attr/Structure                                                                     |
| --------------------- | ---------------------------------------------------------------------------------- |
| Stable block identity | Global UniqueID-owned `attrs.id`; explicit node JSON uses `createEmbeddedNodeId()` |
| Rich authored content | ProseMirror child nodes                                                            |
| Assessment settings   | `attrs.settings`                                                                   |
| Atomic/widget payload | `attrs.data`                                                                       |

Configuration schema ownership:

- `configuration.schema` is always the persisted ProseMirror attr schema.
- Assessment settings use
  `createAssessmentConfiguration({ schema: SomeSettingsSchema, ... })`.
- Use `configuration.editSchema` only when the settings sheet edits a draft
  shape that differs from persisted storage. It must come with `toDraft` and
  `apply`; Chart is the current example.
- Do not add `defineBlockAttrContract`, `attrContracts`, or `attrSchema`.

## Native Text Surfaces

If a block needs `content: 'text*'`, `marks: ''`, `code: true`, or another
native textblock behavior, the top-level Scaffold block must remain an
authoring shell and the text surface must be a private child node.

```txt
code_block          ← Scaffold shell: id, data/settings, menu/frame
  code_block_body   ← private textblock: text*, marks '', code true
```

Do not make the top-level Scaffold block itself a native textblock. That mixes
block chrome and text editing responsibilities and can break caret placement,
selection, bubble menus, and frame state.

Do not keep learner preview behavior in the authoring NodeView behind
`editor.isEditable` or `editable=false`. The preview/learner path must use the
runtime extension. If an implementation still has an explicit gap, use a
throwing function until it is implemented; do not leave passive comment markers
such as TODO, FIXME, or placeholder prose in source.

## Assessment Component Recipe

For `assessment-composite` and `shell-widget` blocks, keep the parent NodeView on the shared assessment path:

- Call `useAssessmentRuntime({ editor: props.editor, getPos: props.getPos, node: props.node })` in the parent block NodeView.
- Render the parent with `ProblemShell`.
- Put authored child content inside the shell with `<NodeViewContent />`.
- Use `AssessmentControls` for submit/retry/attempt UI.
- Use `ShowAnswerButton` only from runtime state after submit when show-answer is available.
- Child NodeViews attach with `useAssessmentRuntimeById(problemId, expectedInteractionKind)` and make learner changes through `runtime.interaction`.
- Block-specific components should not import `useAssessmentStore`, `useAssessmentProblem`, or `useAssessmentBlockSetup`; those are shared runtime infrastructure.

Learner feedback and correctness display must come from runtime feedback/reveal state. Do not read authored answer attrs to decide what the learner sees.

## Visual Variant Recipe (Reusing An Existing Assessment Kind)

Prefer a presentation view + insert catalog variant on an existing assessment
block whenever the educator wants a richer visual experience whose response
shape, answer key, and scoring rules already match an installed
`AssessmentInteractionKind`. Do not invent a new assessment kind or bump the
document format version for presentation-only variants.

Visual Single Choice (`mcq` with `choiceLayout: "visual-cards"` and insert
variant `visual-single-choice`) is the reference case study for reusing
`single-select` semantics while preserving public document format v6 and
publication envelope v2.

### File-By-File Recipe (Visual Single Choice)

1. **`packages/contracts/src/mcq.ts` (+ `packages/contracts/src/mcq.test.ts`)**:
   Add a backward-compatible presentation setting (`McqChoiceLayoutSchema = z.enum(["list", "visual-cards"])`
   and `choiceLayout: McqChoiceLayoutSchema.default("list")` on `McqSettingsSchema`).
   Existing v6 MCQ documents without `choiceLayout` parse cleanly as `"list"` with
   no schema migration. Keep `AssessmentTargetSettings` unchanged: presentation
   layout does not belong in the grading target contract.
2. **`packages/core/src/schemas/shared/selectable-choice.ts` and `packages/core/src/editor/blocks/assessment/shared/nodes/selectable-choice.tsx`**:
   Add optional public visual media (`media: ImageBlockAttrs | null`) to
   `selectable_choice` with JSON-safe `null` defaults, `parseHTML` fallbacks, and
   clear semantics (never emit `undefined` own properties, which fail
   `inspectBoundedJson` on raw `editor.getJSON()`). Parse `media` independently
   from `attrs.id` so malformed media never breaks choice identity. Answer keys
   and private feedback remain strictly on the parent block's `attrs.assessment`.
3. **`packages/core/src/editor/blocks/assessment/mcq/` (`mcq-definition.ts`, `node.ts`, `mcq-authoring-extension.tsx`, `mcq-runtime-extension.tsx`, `mcq.css`)**:
   - Add a sheet configuration control for `choiceLayout` under `presentation` on
     `mcqConfiguration`.
   - Register `visual-single-choice` in `mcqBlockDefinition.insert.variants`
     (which mounts in the Slash menu and Block Strip with `variantOf: "mcq"` and
     `nodeType: "mcq"`).
   - Project `data-mcq-choice-layout` onto the `AssessmentShell` in both authoring
     and runtime NodeViews and in `renderHTML`.
4. **Shared choice authoring/runtime views and Course themes**:
   - `packages/core/src/editor/assessment/shared/runtime/SelectableChoiceMedia.tsx`:
     learner-safe media surface resolving both `managed` (`useMediaPort`) and
     `external` `ImageBlockAttrs`, using phrasing elements in runtime so `<label>`
     HTML stays valid.
   - `packages/core/src/editor/blocks/assessment/shared/nodes/assessment-choices-group.tsx`,
     `assessment-choices-group-runtime.tsx`, and `assessment-choices-group.css`:
     read ancestor `choiceLayout`, expose `data-choice-layout`, and render a
     2-column responsive grid on `.sc-course-assessment-choices-list` that
     collapses to 1 column at `@container (max-width: 28rem)`.
   - `packages/core/src/editor/blocks/assessment/shared/nodes/selectable-choice-authoring.tsx`
     and `selectable-choice-runtime.tsx`: wire authoring-only `FilePickerModal`,
     `MediaEmptyAction`, and replace/remove buttons in authoring while keeping the
     runtime extension strictly learner-safe.
   - `packages/core/src/ui/components/course/AssessmentChoiceSurface/AssessmentChoiceSurface.css`,
     `AssessmentChoiceAuthoringRow/AssessmentChoiceAuthoringRow.tsx/.css`,
     `AssessmentSelectableChoiceRow/AssessmentSelectableChoiceRow.tsx`,
     `packages/core/src/theme/course/designs/scaffold-flow/v1/assessment-choice.css`,
     and `packages/core/src/theme/course/designs/pocket-atlas/v1/theme.css`:
     keep native `<input type="radio">` keyboard interaction, >= 44px authoring
     action targets on narrow containers, focus-visible outlines, and theme-aware
     card tokens across installed Course themes.
5. **`packages/core/src/editor/assessment/mcq/assessment.ts`**:
   Keep `projectMcqInteraction`, `projectMcqAssessment`, `projectMcqSettings`,
   `projectMcqLearnerNode`, and `mcqResponseCodec` strictly on `kind: "single-select"`.
   Fall back to `media.alt` for `SingleSelectInteraction.options[].label` when
   choice prose is empty. `projectMcqLearnerNode` preserves public `choiceLayout`
   and `selectable_choice.attrs.media` while redacting `attrs.assessment` and
   `assessment_summary_feedback`.
6. **Cross-host grading conformance (`packages/grading/fixtures/assessment-grading.json`, `packages/grading/__tests__/grading-conformance.test.ts`, `adapters/xblock/tests/test_grading_conformance.py`, `adapters/moodle/scaffold/tests/grader_test.php`)**:
   Add canonical `single-select` conformance cases (including reordered option
   identities and per-option/summary feedback) and sync vendored copies via
   `copy:assessment-grading-corpus` and both adapters' `sync:assessment-artifacts`
   tasks so TypeScript (`@scaffold/grading`), Python (`adapters/xblock/scaffold_xblock/grading.py`),
   and PHP (`adapters/moodle/scaffold/classes/local/grader.php`) prove identical
   outputs for the same canonical responses.

### Trusted Grading Boundary

Scaffold enforces a strict split between untrusted learner browsers and trusted
grading hosts:

- **Authoring & publication projection** (`prepareLearnerContent` /
  `projectLearnerPublication`) separates authored content into:
  1. `learnerContent` (public): delivered to learner browsers. Strips
     `attrs.assessment` (`correctOptionId`, `feedbackByOptionId`,
     `summaryFeedback`) and redacts `assessment_summary_feedback` prose, while
     preserving public presentation (`choiceLayout`, `selectable_choice.attrs.media`,
     option IDs, and labels).
  2. `assessmentTargets` and `assessmentGroups` (trusted): stored server-side by
     the LMS adapter (Open edX XBlock or Moodle; browser-local only in Playground
     dev mode). Contains the canonical `AssessmentTargetContract` v2
     (`interaction`, `assessment` answer key & private feedback, and grading
     `settings`).
- **Learner runtime**: renders only `learnerContent` and submits canonical
  `AssessmentResponseValue` payloads (e.g. `{ kind: "single-select", optionId }`)
  through `AssessmentPort`. Private feedback and answer keys stay unavailable in
  the learner DOM and network responses until the trusted host grades a
  submission or authorizes `revealAnswer` according to `showAnswer` and attempt
  policy.
- **Identity stability**: option correctness and private feedback are keyed by
  `selectable_choice.attrs.id`, never by visual position. Reordering choices
  preserves option identity and grading semantics; duplicating a block runs
  `cloneJsonWithNewStableIds` + `rewriteMcqCopiedContent` so copied placements
  receive fresh independent IDs while keeping visual media intact.

### Which Genuinely New Semantics Require Schema Or Contract Revision

Do **not** revise `AssessmentInteractionKind`, `SCAFFOLD_ASSESSMENT_CONTRACT_VERSION`,
or `SCAFFOLD_DOCUMENT_FORMAT_VERSION` for new visual layouts, templates, card
styles, option images, captions, or authoring shortcuts that project cleanly onto
an existing interaction kind.

A schema and cross-host contract revision **is** required (across
`@scaffold/contracts` + regenerated `assessment.schema.json`, `@scaffold/grading`,
both LMS adapters' validators/graders/synced artifacts, and—when document-level
envelopes or persisted structures break compatibility—a document format version
bump) when introducing genuinely new assessment semantics, such as:

- **New learner response shapes**: numeric inputs with units/tolerances, ordered
  partial-rank vectors, matrix/grid selections, free-text/code/file submissions,
  or non-circle spatial geometry (polygons, polylines, multi-point paths).
- **New scoring rules or grading parameters**: weighted per-option partial credit
  on single-select, confidence-based or negative marking, rubric criteria, or
  tolerance/equivalence rules that the server-side grader must compute.
- **New answer-key or reveal structures**: new private answer-key fields or
  host-enforced attempt/reveal policies that adapters must validate, store,
  migrate, and enforce.
- **Document envelope changes**: new root `courseDocument` attributes outside
  `ALLOWED_COURSE_DOCUMENT_ATTRS` or incompatible changes to persisted v6 node
  structures (which require bumping `SCAFFOLD_DOCUMENT_FORMAT_VERSION` in Core
  and both adapters' format classifiers).

## Learner Activity Capability And Host Work

For ungraded stateful learner activities (`checklist`, `flashcard`, `reveal_reflect`, or a new built-in activity kind):

- Declare `capabilities.learnerActivity` via `defineLearnerActivityCapability({ activityKind, stateSchema, initialData, graded: false })` on the pure block definition. A block cannot declare both `assessment` and `learnerActivity`.
- Register the closed `activityKind`, bounded per-kind state schema, record schema, and `LEARNER_ACTIVITY_CONTRACT_METADATA` entry (`nodeType`, `dataDefinition`, `recordDefinition`) in `packages/contracts/src/learner-activity.ts`. Per-kind state schemas must be `.strict()`, bounded (collection sizes, item ID length, text length), and reject arbitrary `score` fields.
- Regenerate `packages/contracts/generated/learner-activity.schema.json` and sync its byte-identical copies to both LMS adapters:

  ```sh
  vp run @scaffold/contracts#generate:learner-activity-schema
  vp run @scaffold/adapter-xblock#sync:learner-activity-artifact
  vp run @scaffold/adapter-moodle#sync:learner-activity-artifact
  vp run verify:artifacts
  ```

- The generated Draft-07 schema publishes root `x-scaffold-learner-activities` metadata mapping each installed kind to its ProseMirror `nodeType`, `dataDefinition`, and `recordDefinition`. Both adapters audit this metadata at schema load time and use it to derive authorized `blockId -> activityKind` maps strictly from published `learnerContent` (including blocks nested inside Layers and Grid Cells), enforce bounded per-kind schemas, emit distinct failures for stale artifact, unknown kind, wrong block/kind mismatch, and malformed state, and keep activity writes isolated from grading/completion.
- Add privacy-safe observational telemetry to `packages/core/src/runtime/learning-events/catalogue.ts` (never emit learner free-text prose such as reflection bodies) and extend `packages/contracts/fixtures/learner-activity-conformance.json` so TypeScript (Zod + Ajv), Python (XBlock), and PHP (Moodle) prove identical contract acceptance and rejection.

## Commands

After implementing the Block, run its contract test:

```sh
vp run @scaffold/core#test -- MyBlock.test.ts
```

Run the architecture check:

```sh
vp run verify:architecture
```

Run typecheck:

```sh
vp run verify:types
```

Run a browser smoke:

```sh
vp run dev:playground
```

In the browser, insert the block from the slash menu or block strip, select it,
open settings if it has configuration, and confirm both authoring and runtime
facets render without console errors.

## Bans

- Do not add fake future hooks, unused definition slots, or files that the
  selected recipe does not need.
- Do not create fake layout or section blocks from block recipes.
- Do not add block extensions to the document composers. Base composers are for
  base editor infrastructure only.
- Do not make a top-level Scaffold block a native `text*` textblock. Use a
  private child textblock inside a Scaffold shell.
- Do not use a block-owned child node when the repeated item needs to contain
  arbitrary course blocks; use a layout section instead.
- Do not use SVG/`foreignObject` as the default repeated-item strategy.
- Do not put block-local `.sc-*` styling in `globals.css`.
- Do not import an authoring convenience barrel from runtime composition.
- Do not put authoring frame wrappers, settings controls, picker modals, or
  editor interaction helpers in a runtime file.
- Do not put the parent course block NodeView on plain
  `ReactNodeViewRenderer(...)` when it is a normal structured visual block.
- Do not write learner assessment responses into the ProseMirror document.
- Do not bypass `describeBlockContract(...)`.
- Do not use passive comment markers for unfinished implementation.
