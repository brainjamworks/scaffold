# Frontend engineering standards

These standards apply to Core, Playground and the Moodle and Open edX frontends, including shared Contracts and Grading boundaries used by those frontends. [Architecture](../../ARCHITECTURE.md) defines ownership and allowed dependencies. The examples below illustrate review decisions. Existing automated checks enforce the specific mechanisms named under each standard. The remaining decisions require review and targeted evidence.

## Components and editor integration

See [Shared UI primitives](ui-primitives.md) for composition, state ownership, keyboard and focus contracts.

Keep React render pure. Derive display values from props and subscribed state during render, and perform user-initiated mutations in event handlers. Use React effects to connect to external systems such as the editor, DOM or host session. Include dependencies and dispose subscriptions, listeners and mounts so reattachment works after cleanup. In a Tiptap node view, preserve ProseMirror ownership of editable content and keep React controls outside its editable region. Persist structural changes through the owning checked transaction.

- **Valid:** Use the explicit composition supplied to the mount, keep editable children in the editor-owned content region, and dispatch a checked command from the toolbar.
- **Invalid:** Construct a composition in each render, write node attributes from render, or mirror the whole editor document into React state on every transaction.
- **Owner and enforcement:** [Document authoring](../../packages/core/src/document/authoring/CourseDocumentEditor.tsx) and the owning extension. Existing hook dependency lint, [checked transactions](../../packages/core/src/document/model/commands/checked-transactions.ts) and [StrictMode tests](../../packages/core/src/document/authoring/CourseDocumentEditor.strictmode.test.tsx) cover parts of this boundary. Review editable DOM ownership and focus behavior.
- **Exception:** Third-party lifecycle adapters may use imperative setup when scoped to their mount, with disposal and remount evidence. Review any hook suppression at the adapter boundary.
- **Sources:** [React effect guidance](https://react.dev/learn/you-might-not-need-an-effect) and [Tiptap React node views](https://tiptap.dev/docs/editor/extensions/custom-extensions/node-views/react).

## State and subscriptions

Store authored facts in the editor document, editor-only projections in the owning plugin or store, short-lived UI state in its component, and learner responses and attempts in runtime through host ports. Subscribe to the smallest stable snapshot that answers the UI question. Keep persisted shapes portable and validate them at ingress.

- **Valid:** Read the [document tree store](../../packages/core/src/document/authoring/document-tree/document-tree-store.ts) for authoring chrome and keep an open menu flag local.
- **Invalid:** Persist menu state or learner answers in authored JSON, or create a new external-store snapshot on every read.
- **Owner and enforcement:** Document model, authoring projection, runtime or consuming component according to lifetime. Contracts schemas and owner tests provide existing coverage. Review snapshot identity and invalidation when adding a subscription.
- **Exception:** A temporary editing buffer may diverge until explicit commit or cancel. Define how external updates and unmount affect it.
- **Sources:** [React external stores](https://react.dev/reference/react/useSyncExternalStore) and [Scaffold architecture](../../ARCHITECTURE.md).

## Typed failures

Validate unknown input before using it. Model recoverable failures as discriminated variants with their required facts and handle them exhaustively. Keep defects observable. Where approved and installed, use `better-result` within the approved slice. Use plain validated data at transport and persistence boundaries. Convert typed failures to user copy in the presentation owner.

- **Valid:** Return a typed structural command refusal, preserve its reason through the caller and map it to an author-facing message.
- **Invalid:** Catch every exception and return `false`, use `unwrap()` for routine invalid input or persist a library error instance.
- **Owner and enforcement:** Boundary owner defines the failure data. UI owner maps copy. Existing TypeScript checks and tests such as [checked transactions](../../packages/core/src/document/model/commands/checked-transactions.ts) and [publication preparation](../../packages/core/src/authoring/publication/prepare-learner-content.test.ts) support this. Review each expected variant and verify unexpected defects surface.
- **Exception:** Throw or assert for broken invariants. A compatibility boundary required to emit a host-specific error shape must preserve the typed cause before translation.
- **Sources:** [TypeScript narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html) and [repository error policy](../../AGENTS.md#results-and-error-handling).

## Trust boundaries and publication

Follow the [rendering and host data contracts](./rendering-contracts.md). Treat pasted content, persisted JSON, media URLs and host messages as external input. Validate against the relevant schema and use the owning sanitizer or media policy at the rendering boundary. Keep answer keys in authorized authoring or host grading paths and project only learner-safe data. Server-side authorization belongs to the host.

- **Valid:** Render rich text through the [static sanitizer](../../packages/core/src/editor/rich-text/static/sanitize-html.ts), and assert learner projection excludes private grading data.
- **Invalid:** Pass pasted HTML directly to a raw HTML sink, trust a message solely because it has the expected TypeScript shape, or hide answer keys with CSS.
- **Owner and enforcement:** Contracts owns portable validation, Core owns rendering and publication, and hosts own authorization and transport. Existing [projection tests](../../packages/core/src/authoring/publication/document-projection.test.ts), [media accessibility code](../../packages/core/src/editor/media/accessibility/media-accessibility.ts) and host contract tests are review entrypoints. Review new sinks, URL handling and message source and origin.
- **Exception:** Review a required raw HTML sink with its exact sanitizer, allowed inputs and boundary tests. Authorization and learner data exposure have no local suppression.
- **Sources:** [OWASP XSS prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html) and [Scaffold documents](../../ARCHITECTURE.md#scaffold-documents).

## Accessible authoring

Apply WCAG 2.2 AA to authoring chrome and interactions. Apply ATAG Part A to the authoring tool itself and Part B to its support for producing accessible content. Provide equivalent keyboard and pointer operations, meaningful labels and visible focus. Preserve semantics through editing and publication. Give authors accessible defaults and actionable feedback where the feature can detect a problem.

- **Valid:** Provide an operable keyboard reordering path, and let authors set a meaningful alternative or explicitly mark a decorative image. Carry that choice into learner output.
- **Invalid:** Make drag the only way to reorder, generate alternative text from the filename, or remove meaningful alternatives during projection.
- **Owner and enforcement:** The authoring extension and publication owner share responsibility. Existing [media runtime tests](../../packages/core/src/editor/blocks/media/media-runtime-accessibility.test.tsx) cover output and [drag input parity](../../packages/core/src/editor/blocks/assessment/drag-drop/DragDropInputParity.browser.test.tsx) covers assessment interaction. Review keyboard access, focus and author-to-learner semantics for changed authoring paths. Targeted tests provide evidence for individual behaviors.
- **Exception:** A pointer-specific affordance can coexist with an equivalent accessible operation. Record how the equivalent path is discovered and tested.
- **Sources:** [ATAG 2.0](https://www.w3.org/TR/ATAG20/) and [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

## Accessible learner UI

Apply WCAG 2.2 AA to the learner experience, including preview of the same runtime feature. Use native controls where they provide the required semantics, with a programmatic name, visible and unobscured focus, keyboard operation and status communication. Verify non-drag single-pointer operation where 2.5.7 applies, target size under 2.5.8, reflow, contrast and feedback independent of colour. Respect reduced motion and preserve task completion.

- **Valid:** Use a named button with a visible focus indicator, an accessible submission status and equivalent move controls for drag interactions.
- **Invalid:** Use a click-only element with a color-only result, or keep focus behind an open overlay.
- **Owner and enforcement:** Runtime feature and shared UI owners. Existing [assessment control tests](../../packages/core/src/editor/blocks/assessment/shared/chrome/AssessmentControls.test.tsx) and [browser input parity tests](../../packages/core/src/editor/blocks/assessment/drag-drop/DragDropInputParity.browser.test.tsx) provide targeted coverage. Review with keyboard, relevant assistive technology and representative viewport sizes. Passing these tests alone does not establish WCAG conformance.
- **Exception:** Record any applicable criterion-specific exception and evidence. A custom widget requires equivalent semantics and interaction evidence.
- **Source:** [WCAG 2.2](https://www.w3.org/TR/WCAG22/), particularly 1.4.10, 2.1.1, 2.4.7, 2.4.11, 2.5.7, 2.5.8 and 4.1.3.

## CSS and localisation

Follow [Formatting preferences and language](./localisation.md) when choosing a host locale or adding formatted controls.

Scope styles to the owning component or theme boundary. Use semantic theme tokens and logical properties for flow-relative layout. Keep user-facing sentences together in the owning message boundary, with named substitutions and locale-aware formatting where appropriate. Keep content direction and interface direction explicit where they differ. Check long labels, RTL, zoom and both colour modes.

- **Valid:** Use `margin-inline-start` for inline spacing, theme tokens for course feedback and a complete message from the outline message owner.
- **Invalid:** Apply global LMS overrides from Core, concatenate translated sentence fragments or persist raw CSS in course data.
- **Owner and enforcement:** [Course theme](../../packages/core/src/theme/course/styles.css), [outline messages](../../packages/core/src/editor/shell/outline/course-outline-structure-messages.ts) and adapter shell owners. [CSS policy](css-policy.md) defines the cascade, theme and host boundaries. The formatter, theme tests and CSS guard provide automated coverage. RTL, translations, contrast and runtime ownership still require review.
- **Exception:** Physical coordinates are appropriate for artwork and hit testing defined against a physical image. For an integration-specific cascade override, scope it to the host boundary and document the competing rule.
- **Sources:** [CSS Logical Properties](https://www.w3.org/TR/css-logical-1/), [W3C text direction guidance](https://www.w3.org/International/questions/qa-text-direction) and [Scaffold course themes](../../ARCHITECTURE.md#course-themes-and-colour-modes).

## Runtime and performance

Use the [editor component benchmarks](../../packages/core/benchmarks/README.md)
for changes to Page editing, Outline, Timeline, Layer navigation or editor teardown.
Compare the same fixture before and after a change. Check what the editor wrote,
rendered and released before interpreting elapsed time.

Use the installed runtime composition and shared semantic document. Keep one playback clock per Surface, with Layers reading that clock. Tie derived caches to immutable document or configuration snapshots. Scope subscriptions, isolate costly NodeViews and measure representative transactions and initial loads before setting budgets or introducing memoization.

- **Valid:** Reuse the cached Layer program for the same snapshot, invalidate it when the document changes, and dispose the per-Surface binding on teardown.
- **Invalid:** Start a separate animation clock per Layer, subscribe every NodeView to the full editor state, or remove CSS solely because an asset report assigns it a large byte share.
- **Owner and enforcement:** [Runtime semantic document](../../packages/core/src/runtime/foundation/runtime-semantic-document.ts) and feature owners. Existing [runtime cache and disposal tests](../../packages/core/src/runtime/foundation/runtime-semantic-document.test.ts) check lifecycle behavior. Run `vp run verify:assets` to check [frontend asset budgets](./asset-budgets.md) for each production entry. Measure representative user interactions separately before setting latency limits.
- **Exception:** A local UI animation may have its own lifecycle if it does not drive course playback and respects reduced-motion preferences.
- **Sources:** [Tiptap integration performance](https://tiptap.dev/docs/guides/performance) and [Scaffold architecture](../../ARCHITECTURE.md).

## Hosts and dependency direction

Apps and adapters consume supported package exports and supply ports. Keep platform permissions, persistence and transport in the host. Keep authoring and runtime bindings in their respective lanes, with shared contracts and explicit composition roots. Treat native host entrypoints, public exports and dynamic registration as roots when reasoning about reachability.

- **Valid:** Mount the XBlock iframe through its entrypoint and give the learner runtime a host-owned learner activity port.
- **Invalid:** Import Moodle transport from Core, deep-import a Core implementation from an adapter, or load an authoring binding into the learner runtime.
- **Owner and enforcement:** Adapter owners, Core composition and architecture maintainers. Existing [dependency rules](../../.dependency-cruiser.cjs), [dependency fixtures](../../scripts/dependency-cruiser.test.mjs) and [XBlock entry handler tests](../../adapters/xblock/frontend/src/entry-handler-element.test.ts) cover parts of the boundary. Native PHP and Python contracts require their own tests.
- **Exception:** A new public seam or graph exception requires architecture review and a precise path or dependency scope. Use the native known-violations workflow described in Architecture for deliberate debt.
- **Sources:** [Scaffold public boundaries](../../ARCHITECTURE.md#public-boundaries) and [dependency-cruiser rule reference](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md).

## Tests and static controls

Test behavior at the layer where it occurs. Use focused Vitest tests for data and React contracts, Core browser tests for editor DOM, selection, focus and input, adapter contracts for host behavior and artifact checks for generated drift. Make a rule change prove both allowed and disallowed cases before raising severity.

- **Valid:** Pair a prohibited import fixture with a supported public seam fixture and cover keyboard behavior in the browser where focus and layout are real.
- **Invalid:** Mock away selection in the only test of focus behavior, or globally ignore a rule because one tool fixture intentionally crosses its normal boundary.
- **Owner and enforcement:** Feature owners maintain behavior fixtures. Tooling owners maintain [Vite+ configuration](../../vite.config.ts), [architecture fixtures](../../scripts/dependency-cruiser.test.mjs) and [CI](../../.github/workflows/ci.yml). Existing checks include Oxfmt, Oxlint, TypeScript, dependency-cruiser, artifact drift and targeted tests. [Guard checks](guard-check.md) compare enforcement and temporary debt against reviewed Git inputs. New severity gates and additional browser or audit coverage are prospective.
- **Exception:** For a genuine tool limitation, document the precise rule, affected scope, reason, owner, supporting fixture and removal condition. Prefer a line or file exception. Test-only scope must use the actual test boundary.
- **Source:** [Oxlint configuration reference](https://oxc.rs/docs/guide/usage/linter/config-file-reference).

## Rule calibration on Scaffold fixtures

These are counterexamples to candidate rules, checked against the cited source and baseline. They are inputs for enabling future controls.

| Candidate rule                                        | Valid Scaffold case                                                                                                                                                                                                                                                                          | Safe enforcement                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Forbid all React effects                              | [Editor StrictMode fixture](../../packages/core/src/document/authoring/CourseDocumentEditor.strictmode.test.tsx) expects Stage and navigation to survive effect replay. The editor mounts external lifecycle work in effects.                                                                | Keep dependency checking and lifecycle tests. Review derived-state effects separately.                                   |
| Forbid every raw ProseMirror selection import         | [Selection owner](../../packages/core/src/editor/selection) wraps raw selections. Direct setup in test fixtures can establish actual ProseMirror state.                                                                                                                                      | Keep the existing owner and test scope in Vite config and reject imports from other production consumers.                |
| Flag all unawaited test registration calls            | [Architecture fixtures](../../scripts/dependency-cruiser.test.mjs) register top-level `node:test` cases. Node owns execution and observes their results.                                                                                                                                     | Keep the known-safe import exception. Handle ordinary application promises.                                              |
| Flag any source module with zero incoming graph edges | [Playground HTML](../../apps/playground/index.html) names its [entry](../../apps/playground/src/main.tsx). The [Core manifest](../../packages/core/package.json) exposes the [agent host entry](../../packages/core/src/entrypoints/agent-host.ts). Both appeared in the baseline heuristic. | Resolve HTML, package and host roots before assessing removal.                                                           |
| Require every JS edge to resolve locally              | [Moodle AMD bootstrap](../../adapters/moodle/scaffold/amd/src/bootstrap.js) imports host-provided `core/ajax`. The baseline graph observes an unresolved edge.                                                                                                                               | Verify host-provided modules at the native integration boundary and retain local errors for unexpected unresolved edges. |
| Treat every authoring-to-runtime reference as illegal | Architecture permits one dynamic preview handoff at `AuthorPreviewStage`, and the architecture fixtures exercise preview reachability.                                                                                                                                                       | Keep a path- and import-kind-specific rule. Reject eager runtime imports from authoring.                                 |

## Adopting external tooling patterns

Use scoped lint overrides, positive and negative rule fixtures and reviewable configuration changes. Keep lint's local source checks distinct from graph reachability and native host contracts. A future integrity check can exercise effective rule precedence, test and source coverage, severity and accidental exclusion drift. Choose the smallest mechanism that can prove the local requirement.

Skip wholesale baseline snapshots, blanket test exemptions and service-specific graph partitions without a corresponding Scaffold boundary. Skip Effect ecosystem rules about service tags, Layers, typed effects, execution and test harnesses. Scaffold Layers are document and playback concepts. Scaffold uses React effects for external synchronization, Tiptap transactions for editor changes and typed results at approved fallible boundaries. Those decisions come from local ownership and lifecycle requirements.

The baseline recorded 94 formatter findings and 39 lint warnings, with passing per-workspace TypeScript and configured dependency checks. Treat it as a historical comparison. Move a proposed control into the enforced column only after its effective scope, false positives and CI behavior are verified. Apply the exception policy above before expanding ignores or lowering severity.

## Local lint checks for boundary regressions

The Vite+ lint configuration reports these patterns as warnings. The corresponding
[tooling fixture](../../scripts/lint-config.test.mjs) runs the root config through
Oxlint and checks both regressions and accepted code. The CI Repository tooling
job runs the same fixture after its frozen install, so a missing plugin or a
rule that stops reporting breaks the job.

- **Suppressions.** Name the rule on a local Oxlint or ESLint disable and add a
  site-specific explanation after `--`. Give TypeScript directives a description
  using the built-in `ban-ts-comment` rule. An explained `@ts-expect-error` in an
  unreachable type-level test remains valid. Review the reason and scope.
  TypeScript detects stale expectations and Oxlint separately reports unused disables.
- **Placeholders.** Implement the missing path or express the actual unavailable
  capability at its boundary. The production warning recognizes exact
  `throw new Error(...)` markers such as `"Not implemented"`. Test doubles,
  actual domain error messages and dynamic error messages are outside that check.
- **Swallowed failures.** Preserve unexpected failures for the caller or error
  observer. The built-in `no-empty` catches uncommented empty catch blocks.
  The custom warning targets bare or undefined-only catch returns and inline
  no-op promise rejection handlers, including bare returns and side-effect-free
  `void` literals. A method named `catch` alone provides insufficient evidence
  of a promise. The rule looks for native Promise construction and factories,
  explicit Promise types, local async functions, and same-file chains and
  constant aliases with those origins. It also recognizes a typed promise Map
  lookup with a promise fallback. Calls to imported functions, untyped member
  factories and named rejection handlers may need review. Rethrows, rejected
  promises and callbacks that call an observer fall outside the no-op check.
  An intentional continuation after an already-observed rejection needs
  evidence of the observation.
- **Result handling.** Branch on or compose the outcome with the typed
  result API. The production warning resolves the imported `better-result`
  binding and covers direct unwraps of `Result.try`, awaited `Result.tryPromise`
  and `Result.err`. It leaves schema unwraps, local shadow bindings and
  result variables alone. Review invariants and test the handling of each
  failure variant when a result passes through an intermediate binding.
- **Control Bindings.** Connect subscription and execution to the mounted
  owner. The production check uses the inline object shape with `ownerId`
  and independently checks any `eventSource.subscribe` and
  `commandExecutor.execute` methods. It flags a subscription that only returns
  a no-op disposer or an executor that only reports `Result.ok()`. All
  capabilities are optional. The warning is structural, so unrelated objects
  sharing those exact fields can match. Registry method names alone carry no
  meaning. Test doubles are excluded. Behavioral tests establish actual event
  delivery, command effects, current mount identity, cancellation and disposal,
  including when the binding uses spreads or helper functions.
- **Structural editing.** In the Core editor shell, route structural
  insertion and deletion through the owning checked editing API. The warning
  targets `commands` and `chain()` uses of `insertContentAt` and
  `deleteRange` on a locally evidenced Tiptap editor. It follows named
  `Editor` imports from Tiptap core or React, the React `useEditor` hook and
  simple constant aliases of editors, command receivers and methods. A receiver
  named `editor` alone carries no meaning. Capability probes, owner code and
  test setup remain available. Destructuring, property indirection, cross-file
  inference and other mutation shapes require review. Test accepted edits,
  rejected edits and unchanged document state after rejection against real
  transactions.
