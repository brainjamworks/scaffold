# LMS Activity Embedding (`page-activity`)

Use this guide when authoring, publishing, embedding, or verifying compact
interactive Activities (`page-activity` Surfaces such as Flashcards + Multiple
choice) across the Moodle (`mod_scaffold`) and Open edX (`scaffold` XBlock)
adapters.

## Reference Fixture And Authoring Boundary

Both adapters are verified against the same ordered two-block `page-activity`
fixture shape as `apps/playground/src/activityFixture.ts`:

- `courseDocument`: `mode: "page"`, `surfaceSize: "fluid"`,
  `overflowMode: "grow"`, `schemaVersion: 6`
- One `surface` node with `attrs.id = "actvsurf0001"` and
  `attrs.variant = "page-activity"`
- Ordered children created from the mounted in-document catalogue:
  1. `flashcard` (`attrs.id = "actvflsh0001"`)
  2. `mcq` (`attrs.id = "actvmcqb0001"`)

> [!NOTE]
> Raw `mcq` insert content omits `attrs.settings`; normal authoring insertion
> through ProseMirror and `createActivityDocumentContent` populates
> `McqSettingsSchema.parse({})` automatically. Direct JSON fixture builders must
> include valid `attrs.settings` so `establishAuthoringDocument` accepts the
> document.

Both host authoring entrypoints explicitly opt into Activity creation via
`creationCapabilities={{ activityCreation: true }}` on
`ScaffoldAuthoringEntry`:

- Moodle: `adapters/moodle/frontend/src/MoodleApp.tsx`
- Open edX Studio: `adapters/xblock/frontend/src/inner/XBlockStudioApp.tsx`

## Existing Host Ports Used

No custom or parallel ports are introduced for `page-activity`. Both adapters
reuse their existing artifact, learner-activity, assessment, and media ports:

| Port Domain      | Moodle (`mod_scaffold`) External Functions                                             | Open edX (`scaffold` XBlock) JSON Handlers                               |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Authoring / Save | `mod_scaffold_get_payload` (`purpose: "authoring"`), `mod_scaffold_save_content`       | `studio_view`, `create_artifact`, `save_content`                         |
| Publication      | `mod_scaffold_publish_content`                                                         | `publish_content`                                                        |
| Learner Load     | `mod_scaffold_get_payload` (`purpose: "learner"`)                                      | `student_view`                                                           |
| Learner Activity | `mod_scaffold_load_learner_activity`, `mod_scaffold_save_learner_activity`             | `load_learner_activity`, `save_learner_activity`                         |
| Server Grading   | `mod_scaffold_check_assessment`, `mod_scaffold_submit_assessment`, `custom_completion` | `check_assessment`, `submit_assessment`, `ScorableXBlockMixin` (`grade`) |
| Managed Media    | `mod_scaffold_resolve_media`, `mod_scaffold_pluginfile`                                | `resolve_media`, `StaticContent` contentstore                            |

## Embedded Runtime Guarantees

### No Extra Navigation Chrome

When a learner opens a published `page-activity` document, Core's
`selectRuntimePlayer` selects `PagePlayer` with `data-page-presentation="compact"`
strictly from `surface.attrs.variant === "page-activity"` (never by counting
blocks). Neither `MoodleLearnerRoot`/`MoodleLearnerApp` nor `XBlockStudentApp`
renders authoring chrome, `<nav>` elements, return links, Save/Done buttons, or
slideshow controls inside the learner iframe.

### Constrained Height And Scroll Ownership

- **Moodle learner frame** (`create-isolated-scaffold-frame.ts`,
  `mount-inner-lifecycle.ts`): initializes with a 384px loading placeholder and
  clears `minHeight` to `0px` on the first `inner.heightChanged` report so
  compact Activities shrink cleanly below 384px and grow when feedback expands.
  Learner shells apply no `overflow: hidden` clipping, allowing a height-constrained
  host wrapper to scroll cleanly.
- **Open edX student frame** (`student-entry.ts`,
  `create-isolated-scaffold-frame.ts`, `mount-inner-lifecycle.ts`): mounts with
  `minHeight: 0`, reports `readDocumentHeight(root)` via `ResizeObserver`, and
  forwards unconsumed vertical wheel gestures through `inner.scrollRequested` so
  scrolling inside a Course Unit never traps the host viewport.

### Focus, Completion, And Resume

- Interactive controls inside Flashcards (flip, mastery rating, card navigation)
  and Multiple choice (radio options, Submit button) accept and retain keyboard
  focus without focus traps.
- Flashcard mastery updates persist through `learnerActivity.save` and mark
  `completed: true` once all cards are mastered; reopening resumes the saved
  deck state (`Deck complete`).
- Multiple choice submissions are graded server-side from stored private
  `assessmentTargets` (never from browser payloads). In Moodle, graded
  submission transitions `custom_completion` (`completionactivitystatus`) from
  `COMPLETION_INCOMPLETE` to `COMPLETION_COMPLETE`. In Open edX, graded
  submission updates `Scope.user_state`, emits the XBlock `"grade"` runtime
  event, and updates `ScorableXBlockMixin` (`has_submitted_answer()` and
  `get_score()`). Reopening restores the submitted option and score.

### Answer-Key Withholding And Cross-Learner Isolation

- Publishing strips `attrs.assessment` (`correctOptionId`, `feedbackByOptionId`,
  `summaryFeedback`) from `learnerContent` and stores grading keys only in
  server-owned `assessmenttargetsjson` (Moodle) / `assessment_targets_json`
  (Open edX).
- Learner bootstrap payloads never include canonical authoring JSON
  (`artifactJson: "null"` in Moodle; `artifact.content: null` in Open edX) or
  answer keys. Server grading responses never leak `correctOptionId`.
- Moodle keys `scaffold_assessment_state` and `scaffold_learner_activity` by
  `(scaffoldid, userid)` derived from the authenticated `$USER->id`. Open edX
  stores learner snapshots, scores, and attempts in `Scope.user_state` fields
  isolated per `ScopeIds.user_id`. Two learners interacting with the same
  published activity maintain independent attempts, scores, and completion state.

### Missing Media And Persistence Failures

- **Missing media**: Moodle `media_service::resolve_media` throws
  `moodle_exception('medianotfound', 'scaffold')`; Open edX `resolve_media`
  returns `{"success": False, "error": "Open edX contentstore is unavailable"}`
  or `{"success": False, "error": "media could not be resolved"}`.
  `createXBlockMediaPort` and `createMoodleMediaPort` propagate these refusals so
  missing managed images render `data-image-state="error"` without breaking
  sibling Flashcards or Multiple choice blocks.
- **Persistence failures**: stale publication revisions return typed
  `Result.err({ reason: "stale-artifact-revision" })` without overwriting active
  published learner content. Failed `save_learner_activity` or `submit_assessment`
  writes surface errors without corrupting previously committed learner state.

## Actual Supported Placements

Neither adapter currently supports arbitrary inline embedding inside host rich
text or third-party pages. Both deliver Activities only through their native
host container contracts:

| Host LMS | Supported Placements                                                                                                                                                                                              | Unsupported (Not Shipped)                                                                                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Moodle   | **Activity module delivery only**: `mod_scaffold` course module opened at `/mod/scaffold/view.php?id=<cmid>` (learner) and `/mod/scaffold/author.php?id=<cmid>` (dedicated authoring).                            | Arbitrary inline embedding inside Moodle Page, Book, Forum, Label / Text and media area, Quiz descriptions, or TinyMCE/Atto editors; course-page `$info->content` / `FEATURE_NO_VIEW_LINK`; `filter_*`, `tiny_*`, `atto_*`, or `block_*` plugins; unauthenticated/cross-origin iframe embeds. |
| Open edX | **Course Unit XBlock component delivery**: `scaffold` (`xblock.v1`) placed inside a Studio / LMS Course Unit (vertical) via `student_view` and `studio_view` after enabling `"scaffold"` in Advanced Module List. | Arbitrary inline embedding inside HTML XBlock markup, Discussions, Course Updates/Handouts, or pages outside an Open edX XBlock runtime/unit (no `public_view`, `embed_view`, or standalone embed host).                                                                                      |

## Verification Evidence

Local repository verification and installed-platform verification are tracked
separately. Installed LMS validation is never inferred from local mocks or
in-memory runtimes.

### Local Repository Verification

- **Artifact freshness**: `vp run verify:artifacts`
- **Moodle adapter local verification**: `vp run @scaffold/adapter-moodle#verify`
  - Includes `php -l` across `adapters/moodle/scaffold/**/*.php` (including
    `scaffold/tests/page_activity_lifecycle_test.php`), Vitest
    (`frontend/src/page-activity-lifecycle.test.tsx`), Node repository contract
    checks (`tests/repository-contracts.node.mjs` placement boundary test),
    packaging tests (`tests/test_package.py`), and Vite bundle build.
- **Open edX XBlock local verification**: `vp run @scaffold/adapter-xblock#verify`
  - Includes Vitest (`frontend/src/inner/page-activity-lifecycle.test.tsx`),
    Python `unittest` (`tests/test_page_activity_lifecycle.py`, including a
    subprocess isolation check against installed `XBlock` `DictKeyValueStore` /
    `KvsFieldData` / `ScopeIds`), and Vite bundle build.

### Installed Platform Integration Status

- **Installed Moodle PHPUnit (`mod_scaffold_testsuite`) and Behat (`@mod_scaffold_smoke`)**:
  **Blocked in local workspace** — no installed Moodle checkout, Moodle PHPUnit
  test database/dataroot, or Behat browser host is present. Must be executed
  against installed Moodle 4.5/PHP 8.1 and Moodle 5.2/PHP 8.3 environments (for
  example via CI or a local Moodle PHPUnit harness) to verify
  `page_activity_lifecycle_test.php` against real Moodle DML, File API,
  gradebook, and completion APIs.
- **Installed Open edX LMS/CMS (Tutor / `edx-platform`)**:
  **Blocked in local workspace** — no installed Open edX LMS/CMS deployment or
  real `xmodule.contentstore` (`StaticContent`) service is present. Local
  `XBlock` `KvsFieldData` tests prove Python XBlock scope mechanics only and do
  not substitute for live Open edX Studio, Learning MFE, contentstore, and
  gradebook verification.
