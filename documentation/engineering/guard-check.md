# Checking enforcement and temporary debt

Run `vp run check:guards` after the usual workspace outputs are available. CI
runs it in the static job after restoring those outputs. Pull request CI uses
the event base SHA. Main CI verifies the protected main revision. Locally the
default is `refs/remotes/origin/main`. Use `GUARD_BASE` to name an independently
trusted Git revision.

The guard collects active Oxlint diagnostics and file discovery, the dependency
graph, and the architecture verifier's required executable paths and learner
build entry checks. Against Git it compares enforcement inputs including
manifest commands and dependencies, package-manager pins, lockfiles, patches,
ordered rule and scope configuration, static local configuration imports,
TypeScript configuration, ignores, graph rules and exclusions, CI and test
selection. Material edits, including strengthening, require independent review.

The guard reads both versions of the literal scope configuration and rejects
unsupported selector shapes. It compares the trusted Vitest project selectors
with candidate discovery from `vp test list --filesOnly`. For the root
`verify:architecture` and `verify:tooling` tasks, it reads the explicit files in
the leading `vp exec node --test` command from each revision. The selector
must occupy one line, with spaces or tabs between arguments. The guard rejects
duplicate keys in fields it reads, including equivalent escaped names. These suites
participate in membership and selection marker checks. It checks moves
against lint overrides and live lint and graph discovery. Unpaired
deletions of covered files require review. The guard scans changed source for
new suppressions and common test skip, focus and conditional selection forms.
It identifies direct selections and inline callback skips by their enclosing
titles and the occurrence of each repeated title among its siblings. Review
dynamically generated titles, reordered identical registrations, callbacks
passed by reference and custom test wrappers separately.

## First reviewed baseline and policy changes

The current Git base predates the guard. Local checking still runs and shows
the review required outcome when the base has no ledger. To collect unapproved
evidence, run `vp run check:guards --report`. Use
`GUARD_REPORT_NAME=riz691-repair vp run check:guards --report` to write
`.tmp/riz691-repair/diagnostics.json` and `proposed-debt.json`
without overwriting earlier evidence. Report mode fails for lint errors,
required path failures or incomplete tool output.

Have a reviewer inspect the entire bootstrap diff, scope findings, and
individual records. Include the independently reviewed inventory at
`documentation/engineering/guard-debt.json` in the bootstrap PR. The
bootstrap check compares that inventory with the live diagnostics and
requires an independent approval of the exact PR head. Historical scope and
suppression differences are printed for that initial review. Lint errors and
required architecture path failures still fail. Once main has a ledger,
the guard uses that trusted Git inventory and enforces source scope and
suppression deltas directly.

Use the normal GitHub PR review to approve a policy edit. Select **Re-run all jobs**
after approval so CI fetches current review metadata. The guard binds the review to
the PR head in GitHub's test merge and the event base, excludes the PR author
and identified commit authors, and ignores approvals for older commits or
reviews that were dismissed or superseded. Unattributed commit authors and
incomplete commit lists require resolution before the check can recognize
an approval. The approval validator comes from the trusted base once it
exists there. The first bootstrap exercises the proposed validator.

A separate read-only job fetches PR review metadata without checking out code.
The workflow runs candidate
checks on the normal `pull_request` event. GitHub's protected-main approval
and required-check rules provide enforcement at merge time. The ordinary CI
workflow, verifier and toolchain can all change in a PR, so a status result
alone cannot establish independent approval. Review changes to those files
as policy and verify the exact head in GitHub. Hosting must enforce fresh PR
approvals and restrict bypasses for a merge-time guarantee. CI observes a
snapshot of review state, so a later dismissal is handled by GitHub's merge
rules. No separate review branch or locally supplied approval is needed.

- [GitHub protected branch behavior](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- [GitHub workflow event behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

## Checking the proposed inventory

Compare the [candidate ledger](guard-debt.json) with a fresh report from the
same checkout. The comparison includes repeated occurrences. A match confirms
the inventory only. Run the strict command separately for the review decision.

```sh
GUARD_REPORT_NAME=guard-review vp run check:guards --report
cmp documentation/engineering/guard-debt.json .tmp/guard-review/proposed-debt.json
vp run check:guards
```

Use `.tmp/guard-review/diagnostics.json` to locate each key in source. The
initial proposal covers 81 standalone reset selectors, five accessibility
overrides, 11 drag feedback declarations, five movement silhouette declarations,
two quote alignment declarations, two Studio positioning declarations and one
document identity assertion. The [CSS policy](css-policy.md) describes the
cascade and compatibility checks for those owners. Keep the active inventory
in the ledger and remove entries as their owners resolve them.

## Retiring the debt

Lint warnings belong to D1. The initial inventory included 28 forbidden graph
routes. D2 removed all 28. Review the refreshed inventory before bootstrap.
RIZ-692 tracks ten Promise sites outside the lint rule's local inference.

- XBlock student bootstrap reports failed grade delivery and lets a new
  learner action request confirmation after a settled failure.
- The icon catalog loader records a failed load and clears the pending
  request so the picker can retry. `IconPicker.tsx` refreshes the visible
  state on either outcome. `IconRenderer.tsx` logs the original failure
  and refreshes the fallback while mounted.
- The forced clicks in `assessment-request-feedback.browser.test.tsx` and
  `scripts/lms-learner-bundle.browser.test.mjs` propagate browser failures
  before asserting that a disabled button issued no duplicate submission.
- The failure screenshot, trace stop and three close calls in
  `scripts/capture-functional-scenario.mjs` report failures independently.
  Capture keeps the first cause, attempts each remaining cleanup step and
  looks up the video path even after a cleanup failure.

Document identity owns one reviewed `typescript/no-unsafe-type-assertion`
finding in [cloneJsonWithIdentityMap](../../packages/core/src/document/model/identity/clone-with-new-ids.ts).
The public callback and clone result share a branded map. Its runtime contract
preserves raw aliases and custom string IDs in lookup and iteration, as the
[clone tests](../../packages/core/src/document/model/identity/clone-with-new-ids.test.ts)
verify. Keep the warning visible until both public types can represent those
strings. This review does not authorize a ledger entry.

Each lint allowance identifies the file, rule, message, labelled tokens and
enclosing source context. Formatting and ordinary line movement preserve
these anchors. If an edit changes an active diagnostic's identity, either
preserve its trusted identity or fix the violation and remove the old key.
When multiple trusted occurrences share an identity, a change to the file's
tokens requires fixing every remaining occurrence with that identity and
removing all copies of its key. Formatting-only edits can retain those
occurrences.

Use `--report` to inspect active diagnostics and refresh the candidate ledger
after retirement. Keep all other active keys and their counts, and remove
keys for resolved diagnostics. Even exact-head policy review cannot approve
an added key, an increased count, or a replacement key. Graph violations
retain their rule, endpoints, severity and route identity. Strict lint, type
and architecture commands retain their existing exit policies.

After temporary debt reaches zero and the ten manual sites are dispositioned,
remove the ledger and bootstrap logic in an independently reviewed guard
change. Keep the policy, scope and required-path checks.

## Coverage limits

Discovery models the literal Vitest config shapes used here and the
literal root Node test commands. It does not execute configs from the trusted Git
tree. Test wrappers, arbitrary runtime conditions, native runner discovery,
generated imports and assertion quality still require review. Rename matching
uses Git and exact pairing for unstaged destinations. File moves, changed
anchors and tool upgrades can require retiring affected diagnostics.

## CSS coverage and findings

The guard checks each present tracked and non-ignored untracked stylesheet, including native LMS files. Every discovered file must produce a Stylelint result. Invalid CSS or incomplete tool output fails the guard. Changes to CSS policy inputs and removal of a trusted stylesheet require independent policy review. The configuration is passed directly to Stylelint, and inline suppressions are disregarded and reported. See the [CSS policy](css-policy.md) for the enforced rules and review boundaries.

A CSS finding identifies its file, rule, declaration or selector, enclosing context and diagnostic. The report includes the checked stylesheet list and each individual finding with its line and column. CSS findings participate in the same trusted ledger comparison as JavaScript lint and graph findings. Repeated CSS identities require retiring the remaining findings before editing that source. Evidence generated using the report mode is unapproved.

## Workspace installation and required CI results

CI and release packaging install dependencies once per workspace job from
the repository root with `vp install --frozen-lockfile`. The workflow
tests check the effective working directory, including job and workflow
defaults. They look for literal package-manager commands in run steps,
including quoted shell commands. Review indirect commands separately,
especially shell variables, generated scripts, aliases, composite actions
and commands assembled at runtime. The scanner can also match quoted
examples in a run step. Keep examples in documentation.

Run the focused checks from the repository root with Node 24.24.0.

```sh
node --test --test-name-pattern='pinned workspace toolchain|rejects a workspace install|rejects a second install|Required CI rejects' scripts/ci-workflow.test.mjs scripts/release-workflow.test.mjs
```

The classifier selects both groups when a comparison base is unavailable.
A failed diff stops classification before it can publish a partial list.
Ordinary Markdown and the four dependency inventory JSON reports can run
the documentation group alone. Changes to the CSS policy, release notices,
workflows, actions, patches and other files under `documentation/` run both groups.

The Required CI job checks the classification and the job results. Code
changes require all build, static, architecture, artifact, tooling, unit,
browser and adapter jobs. Code pull requests also require the read-only
guard review metadata job. Documentation changes require the docs job.
A missing or skipped selected job fails the check, as does a failed or
cancelled job in either group. When adding a job, update the status
dependencies, its selection rules and the workflow fixtures together.
The CI maintainers and an independent policy reviewer own these changes.
