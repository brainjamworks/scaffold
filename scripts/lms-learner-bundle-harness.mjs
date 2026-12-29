/**
 * Standalone, reusable local browser harness for prebuilt Moodle and Open edX
 * XBlock learner frontend bundles.
 *
 * Serves the prebuilt Moodle and XBlock learner frontend bundles over a local
 * loopback HTTP server with local simulated host pages, in-memory host bridges,
 * and a shared sanitized Flashcards + MCQ Activity publication based on the
 * adapter fixtures.
 *
 * Host simulation and scope boundary:
 *   - Moodle: loads `adapters/moodle/scaffold/styles.css`,
 *     `adapters/moodle/scaffold/public/moodle-ui.js`, and
 *     `adapters/moodle/scaffold/public/moodle-learner-inner.html` (plus its built
 *     inner JS/CSS assets) into a simulated constrained host page backed by a
 *     local `/api/moodle/ajax` bridge. It calls
 *     `window.ScaffoldMoodle.mountMoodle(...)` directly rather than running
 *     Moodle's RequireJS / `core/ajax` loader, so
 *     `adapters/moodle/scaffold/amd/build/bootstrap.min.js` is hashed for
 *     fingerprint integrity only and is NOT executed by this harness.
 *   - Open edX XBlock: loads `adapters/xblock/scaffold_xblock/static/student.js`
 *     (`ScaffoldStudentView`), `adapters/xblock/scaffold_xblock/public/student-ui.js`,
 *     and `adapters/xblock/scaffold_xblock/public/student-inner.html` (plus its
 *     built inner JS/CSS assets) into a simulated constrained host page backed
 *     by local `/api/xblock/student-init` and `/api/xblock/handler/*` routes.
 *   - Full installed Moodle (PHP/MySQL/AMD) and installed Open edX
 *     (Tutor/LMS/Studio) validation remain explicitly separate.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));

export const CONTRACTS_DIST_ENTRY = resolve(REPOSITORY_ROOT, "packages/contracts/dist/index.mjs");
export const CORE_FORMAT_DIST_ENTRY = resolve(REPOSITORY_ROOT, "packages/core/dist/format.js");

export const MOODLE_PUBLIC_DIR = resolve(
  REPOSITORY_ROOT,
  process.env["SCAFFOLD_LEARNER_MOODLE_PUBLIC_DIR"] ?? "adapters/moodle/scaffold/public",
);
export const MOODLE_STYLES_CSS = resolve(REPOSITORY_ROOT, "adapters/moodle/scaffold/styles.css");
export const MOODLE_BOOTSTRAP_MIN_JS = resolve(
  REPOSITORY_ROOT,
  "adapters/moodle/scaffold/amd/build/bootstrap.min.js",
);

export const XBLOCK_PUBLIC_DIR = resolve(
  REPOSITORY_ROOT,
  process.env["SCAFFOLD_LEARNER_XBLOCK_PUBLIC_DIR"] ?? "adapters/xblock/scaffold_xblock/public",
);
export const XBLOCK_STATIC_DIR = resolve(REPOSITORY_ROOT, "adapters/xblock/scaffold_xblock/static");

export const MOODLE_CMID = 42;
export const MOODLE_SCAFFOLD_ID = 7;
export const MOODLE_ARTIFACT_ID = `moodle-cm-${MOODLE_CMID}`;
export const XBLOCK_ARTIFACT_ID = "block-v1:TestOrg+CS101+2026+type@scaffold+block@act1";
export const SIMULATED_XBLOCK_CSRF_TOKEN = "simulated-xblock-csrf-token";
export const XBLOCK_PROTOCOL_VERSION = 1;

const BASE_ACTIVITY_TIMESTAMP_MS = Date.parse("2026-12-27T19:00:00.000Z");

function formatMissingBuildArtifactsMessage(missingPaths, scopeLabel) {
  const formattedList = missingPaths
    .map((filePath) => {
      const rel = relative(REPOSITORY_ROOT, filePath);
      const display = rel && !rel.startsWith("..") ? rel.split("\\").join("/") : filePath;
      return `  - ${display}`;
    })
    .join("\n");
  return (
    `Missing prebuilt ${scopeLabel} artifact(s):\n${formattedList}\n` +
    "Build the workspace packages and Moodle/XBlock learner bundles before running this harness " +
    "(for example, `vp run verify:build`). This harness validates prebuilt outputs and does not trigger builds."
  );
}

function assertPrebuiltFilesExist(paths, scopeLabel) {
  const missing = paths.filter((filePath) => !existsSync(filePath));
  if (missing.length > 0) {
    throw new Error(formatMissingBuildArtifactsMessage(missing, scopeLabel));
  }
}

assertPrebuiltFilesExist([CONTRACTS_DIST_ENTRY, CORE_FORMAT_DIST_ENTRY], "workspace package");

const {
  AssessmentLearnerSnapshotSchema,
  EmbeddedNodeIdSchema,
  FlashcardDataSchema,
  LearnerActivityRecordSchema,
  LearnerActivitySnapshotSchema,
  McqSettingsSchema,
  ScaffoldDocumentContentSchema,
} = await import(pathToFileURL(CONTRACTS_DIST_ENTRY).href);
const { createScaffoldDocumentContent } = await import(pathToFileURL(CORE_FORMAT_DIST_ENTRY).href);

export const MISSING_IMAGE_LEARNER = "learner-missing-image";
export const MISSING_IMAGE_MEDIA_ID = "missing-activity-diagram.png";
export const MISSING_IMAGE_HOST_DETAIL = "PRIVATE_HOST_MEDIA_LOOKUP_DETAIL";

export const ACTIVITY_FIXTURE_SURFACE_VARIANT = "page-activity";

export const ACTIVITY_FIXTURE_IDS = Object.freeze({
  document: EmbeddedNodeIdSchema.parse("actvdoc00001"),
  surface: EmbeddedNodeIdSchema.parse("actvsurf0001"),
  flashcard: EmbeddedNodeIdSchema.parse("actvflsh0001"),
  mcq: EmbeddedNodeIdSchema.parse("actvmcqb0001"),
});

export const ACTIVITY_FIXTURE_CARD_IDS = Object.freeze([
  EmbeddedNodeIdSchema.parse("actvcrd00001"),
  EmbeddedNodeIdSchema.parse("actvcrd00002"),
  EmbeddedNodeIdSchema.parse("actvcrd00003"),
]);

export const ACTIVITY_FIXTURE_CHOICE_IDS = Object.freeze({
  correct: EmbeddedNodeIdSchema.parse("actvopt00001"),
  wrong: EmbeddedNodeIdSchema.parse("actvopt00002"),
});

export const ACTIVITY_FIXTURE_SECRET_FEEDBACK = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK";
export const ACTIVITY_FIXTURE_SECRET_OPTION_FEEDBACK = `${ACTIVITY_FIXTURE_SECRET_FEEDBACK}_OPTION`;

export const PRIVATE_CONTENT_LEAK_TOKENS = Object.freeze([
  "correctOptionId",
  "feedbackByOptionId",
  "summaryFeedback",
  ACTIVITY_FIXTURE_SECRET_FEEDBACK,
  ACTIVITY_FIXTURE_SECRET_OPTION_FEEDBACK,
]);

export const INJECTED_HOST_ERROR_SECRETS = Object.freeze({
  moodleSave: Object.freeze({
    message: "Moodle database write failed: SQLSTATE[HY000] wstoken=moodle-secret-save-123",
    errorcode: "dmlwriteexception",
    debuginfo: "INSERT INTO mdl_scaffold_activity",
    exception: "dml_write_exception",
  }),
  moodleSaveRetry: Object.freeze({
    message: "Moodle database write failed: SQLSTATE[HY000] wstoken=moodle-secret-save-456",
    errorcode: "dmlwriteexception",
    debuginfo: "UPDATE mdl_scaffold_activity",
    exception: "dml_write_exception",
  }),
  moodleSubmit: Object.freeze({
    message: "Assessment storage unavailable: SQLSTATE[08006] wstoken=moodle-secret-mcq-999",
    errorcode: "dmlwriteexception",
    debuginfo: "SELECT * FROM mdl_scaffold_assessment",
    exception: "dml_write_exception",
  }),
  xblockSave: Object.freeze({
    kind: "application",
    errorCode: "malformed_state",
    error:
      "XBlock user_state save failed: sqlite3.OperationalError csrfmiddlewaretoken=xblock-secret-save-123",
  }),
  xblockSaveRetry: Object.freeze({
    kind: "transport",
    status: 500,
    error:
      "XBlock user_state save failed: sqlite3.OperationalError csrfmiddlewaretoken=xblock-secret-save-456",
  }),
  xblockSubmit: Object.freeze({
    kind: "application",
    error:
      "XBlock assessment persistence failed: mysql://internal-db/edxapp csrfmiddlewaretoken=xblock-secret-mcq-999",
  }),
});

export const HOST_SECRET_LEAK_PATTERNS = Object.freeze([
  /Moodle database write failed/i,
  /Assessment storage unavailable/i,
  /SQLSTATE/i,
  /wstoken/i,
  /moodle-secret-/i,
  /dmlwriteexception/i,
  /dml_write_exception/i,
  /mdl_scaffold_/i,
  /XBlock user_state save failed/i,
  /XBlock assessment persistence failed/i,
  /sqlite3/i,
  /OperationalError/i,
  /mysql:\/\//i,
  /edxapp/i,
  /csrfmiddlewaretoken/i,
  /xblock-secret-/i,
]);

const MIME_TYPES = Object.freeze({
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
});

const INSTALLED_LEARNER_ACTIVITY_NODE_TYPES = Object.freeze({
  flashcard: "flashcard",
});

function compareStringsDeterministic(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractAuthorizedLearnerActivities(content) {
  const activities = {};
  const visit = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!isPlainObject(node)) return;

    const activityKind = INSTALLED_LEARNER_ACTIVITY_NODE_TYPES[node.type];
    if (typeof activityKind === "string") {
      const blockId = isPlainObject(node.attrs) ? node.attrs.id : null;
      if (typeof blockId === "string" && blockId.trim().length > 0) {
        activities[blockId] = activityKind;
      }
    }

    if (node.content !== undefined) {
      visit(node.content);
    }
  };
  visit(content);
  return activities;
}

function richFeedback(text) {
  return {
    kind: "rich-text",
    document: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text }],
        },
      ],
    },
  };
}

function makeFlashcardCard(index, id, front, back) {
  const n = String(index + 1);
  return {
    type: "flashcard_card",
    attrs: { id },
    content: [
      {
        type: "flashcard_card_front",
        attrs: { id: EmbeddedNodeIdSchema.parse(`actvfrt0000${n}`) },
        content: [
          {
            type: "paragraph",
            attrs: { id: EmbeddedNodeIdSchema.parse(`actvprf0000${n}`) },
            content: [{ type: "text", text: front }],
          },
        ],
      },
      {
        type: "flashcard_card_back",
        attrs: { id: EmbeddedNodeIdSchema.parse(`actvbck0000${n}`) },
        content: [
          {
            type: "paragraph",
            attrs: { id: EmbeddedNodeIdSchema.parse(`actvprb0000${n}`) },
            content: [{ type: "text", text: back }],
          },
        ],
      },
    ],
  };
}

/**
 * Creates the shared sanitized Flashcards + MCQ Activity learner publication
 * and matching server-side private assessment target, aligned with
 * `adapters/moodle/frontend/src/test-support/activity-fixture.ts` and
 * `adapters/xblock/frontend/src/test-support/activity-fixture.ts`.
 */
export function createSanitizedActivityPublication({ includeMissingMedia = false } = {}) {
  const mcqSettings = McqSettingsSchema.parse({
    feedbackMode: "on_submit",
    isGraded: true,
    showAnswer: false,
    choiceLayout: "list",
    points: 1,
    maxAttempts: 2,
  });

  const baseDocument = createScaffoldDocumentContent({
    mode: "page",
    surfaceSize: "fluid",
    overflowMode: "grow",
    surfaceId: ACTIVITY_FIXTURE_IDS.surface,
  });
  const baseCourseDocument = baseDocument.content?.[0];
  const baseSurface = baseCourseDocument?.content?.[0];
  if (!baseCourseDocument || !baseSurface) {
    throw new Error("Expected courseDocument and surface from createScaffoldDocumentContent.");
  }
  baseCourseDocument.attrs = {
    ...baseCourseDocument.attrs,
    id: ACTIVITY_FIXTURE_IDS.document,
  };
  baseSurface.attrs = {
    ...baseSurface.attrs,
    id: ACTIVITY_FIXTURE_IDS.surface,
    variant: ACTIVITY_FIXTURE_SURFACE_VARIANT,
  };
  baseSurface.content = [
    {
      type: "flashcard",
      attrs: {
        id: ACTIVITY_FIXTURE_IDS.flashcard,
        data: FlashcardDataSchema.parse({ shuffle: false }),
      },
      content: [
        makeFlashcardCard(
          0,
          ACTIVITY_FIXTURE_CARD_IDS[0],
          "What is photosynthesis?",
          "The process plants use to convert light into chemical energy.",
        ),
        makeFlashcardCard(
          1,
          ACTIVITY_FIXTURE_CARD_IDS[1],
          "What is the capital of France?",
          "Paris.",
        ),
        makeFlashcardCard(
          2,
          ACTIVITY_FIXTURE_CARD_IDS[2],
          "Newton's first law",
          "An object in motion stays in motion unless acted on by a net external force.",
        ),
      ],
    },
    {
      type: "mcq",
      attrs: {
        id: ACTIVITY_FIXTURE_IDS.mcq,
        settings: mcqSettings,
      },
      content: [
        {
          type: "assessment_title",
          attrs: { id: EmbeddedNodeIdSchema.parse("actvmqt00001") },
          content: [
            {
              type: "paragraph",
              attrs: { id: EmbeddedNodeIdSchema.parse("actvmqp00001") },
              content: [{ type: "text", text: "Multiple choice" }],
            },
          ],
        },
        {
          type: "assessment_instructions",
          attrs: { id: EmbeddedNodeIdSchema.parse("actvmqi00001") },
          content: [
            {
              type: "paragraph",
              attrs: { id: EmbeddedNodeIdSchema.parse("actvmqp00002") },
              content: [{ type: "text", text: "Choose one" }],
            },
          ],
        },
        {
          type: "assessment_prompt",
          attrs: { id: EmbeddedNodeIdSchema.parse("actvmqr00001") },
          content: [
            {
              type: "paragraph",
              attrs: { id: EmbeddedNodeIdSchema.parse("actvmqp00003") },
              content: [
                {
                  type: "text",
                  text: "Which process converts light into chemical energy in plants?",
                },
              ],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: EmbeddedNodeIdSchema.parse("actvmqg00001") },
          content: [
            {
              type: "selectable_choice",
              attrs: { id: ACTIVITY_FIXTURE_CHOICE_IDS.correct },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: EmbeddedNodeIdSchema.parse("actvmqb00001") },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: EmbeddedNodeIdSchema.parse("actvmqp00004") },
                      content: [{ type: "text", text: "Photosynthesis" }],
                    },
                  ],
                },
              ],
            },
            {
              type: "selectable_choice",
              attrs: { id: ACTIVITY_FIXTURE_CHOICE_IDS.wrong },
              content: [
                {
                  type: "selectable_choice_body",
                  attrs: { id: EmbeddedNodeIdSchema.parse("actvmqb00002") },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { id: EmbeddedNodeIdSchema.parse("actvmqp00005") },
                      content: [{ type: "text", text: "Evaporation" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "assessment_actions_group",
          attrs: { id: EmbeddedNodeIdSchema.parse("actvmqa00001") },
          content: [
            {
              type: "assessment_hints_group",
              attrs: { id: EmbeddedNodeIdSchema.parse("actvmqh00001") },
            },
            {
              type: "assessment_summary_feedback",
              attrs: { id: EmbeddedNodeIdSchema.parse("actvmqf00001") },
            },
          ],
        },
      ],
    },
  ];

  if (includeMissingMedia) {
    baseSurface.content.push({
      type: "image_block",
      attrs: {
        id: EmbeddedNodeIdSchema.parse("actvimgm0001"),
        data: {
          mode: "managed",
          mediaId: MISSING_IMAGE_MEDIA_ID,
          alt: "Activity reference diagram",
        },
      },
    });
  }

  const learnerContent = ScaffoldDocumentContentSchema.parse(baseDocument);

  const serializedLearnerContent = JSON.stringify(learnerContent);
  for (const token of [...PRIVATE_CONTENT_LEAK_TOKENS, '"assessment":', '"isCorrect"']) {
    if (serializedLearnerContent.includes(token)) {
      throw new Error(`Sanitized learnerContent unexpectedly contained private token: ${token}`);
    }
  }

  const authorizedActivities = extractAuthorizedLearnerActivities(learnerContent);

  const privateAssessmentTargets = [
    {
      schemaVersion: 2,
      targetId: ACTIVITY_FIXTURE_IDS.mcq,
      blockId: ACTIVITY_FIXTURE_IDS.mcq,
      blockType: "mcq",
      interaction: {
        kind: "single-select",
        options: [
          { id: ACTIVITY_FIXTURE_CHOICE_IDS.correct, label: "Photosynthesis" },
          { id: ACTIVITY_FIXTURE_CHOICE_IDS.wrong, label: "Evaporation" },
        ],
      },
      assessment: {
        kind: "single-select",
        correctOptionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
        feedbackByOptionId: {
          [ACTIVITY_FIXTURE_CHOICE_IDS.correct]: richFeedback(
            ACTIVITY_FIXTURE_SECRET_OPTION_FEEDBACK,
          ),
        },
        summaryFeedback: richFeedback(ACTIVITY_FIXTURE_SECRET_FEEDBACK),
      },
      settings: mcqSettings,
    },
  ];

  return {
    title: "Activity fixture",
    learnerContent,
    authorizedActivities,
    privateAssessmentTargets,
    flashcardCardIds: ACTIVITY_FIXTURE_CARD_IDS,
    mcqChoiceIds: [ACTIVITY_FIXTURE_CHOICE_IDS.correct, ACTIVITY_FIXTURE_CHOICE_IDS.wrong],
    mcqCorrectOptionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
    mcqWrongOptionId: ACTIVITY_FIXTURE_CHOICE_IDS.wrong,
  };
}

async function sha256File(filePath) {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

async function listFilesRecursive(rootDir) {
  const entries = await readdir(rootDir, { withFileTypes: true });
  entries.sort((left, right) => compareStringsDeterministic(left.name, right.name));
  const files = [];
  for (const entry of entries) {
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

async function computeDirectoryTreeDigest(rootDir) {
  const files = await listFilesRecursive(rootDir);
  const relPaths = files
    .map((filePath) => relative(rootDir, filePath).split("\\").join("/"))
    .sort(compareStringsDeterministic);
  const manifestLines = [];
  for (const rel of relPaths) {
    const digest = await sha256File(resolve(rootDir, rel));
    manifestLines.push(`${digest}  ./${rel}`);
  }
  const treeDigest = createHash("sha256")
    .update(`${manifestLines.join("\n")}\n`)
    .digest("hex");
  return { fileCount: relPaths.length, treeDigest };
}

function extractEntryScriptAsset(htmlText, label) {
  const match = htmlText.match(/<script\s+type="module"[^>]*src="\.\/([^"]+)"/i);
  if (!match?.[1]) {
    throw new Error(`Could not locate module entry script in ${label}.`);
  }
  return match[1];
}

function extractStylesheetAsset(htmlText, label) {
  const match = htmlText.match(/<link\s+rel="stylesheet"[^>]*href="\.\/([^"]+)"/i);
  if (!match?.[1]) {
    throw new Error(`Could not locate stylesheet link in ${label}.`);
  }
  return match[1];
}

/**
 * Computes exact SHA-256 hashes of the prebuilt Moodle and XBlock learner
 * frontend bundles without initiating any builds.
 *
 * Note: `adapters/moodle/scaffold/amd/build/bootstrap.min.js` is hashed here
 * for drift detection only; the simulated Moodle host page imports
 * `moodle-ui.js` directly and does not execute the AMD bootstrap module.
 */
export async function computeBundleFingerprints({
  moodlePublicDir = MOODLE_PUBLIC_DIR,
  moodleStylesCss = MOODLE_STYLES_CSS,
  moodleBootstrapMinJs = MOODLE_BOOTSTRAP_MIN_JS,
  xblockPublicDir = XBLOCK_PUBLIC_DIR,
  xblockStaticDir = XBLOCK_STATIC_DIR,
} = {}) {
  const moodleUiJsPath = resolve(moodlePublicDir, "moodle-ui.js");
  const moodleInnerHtmlPath = resolve(moodlePublicDir, "moodle-learner-inner.html");
  const xblockUiJsPath = resolve(xblockPublicDir, "student-ui.js");
  const xblockInnerHtmlPath = resolve(xblockPublicDir, "student-inner.html");
  const xblockStudentJsPath = resolve(xblockStaticDir, "student.js");

  assertPrebuiltFilesExist(
    [
      moodleUiJsPath,
      moodleInnerHtmlPath,
      moodleStylesCss,
      moodleBootstrapMinJs,
      xblockUiJsPath,
      xblockInnerHtmlPath,
      xblockStudentJsPath,
    ],
    "learner bundle",
  );

  const moodleInnerHtml = await readFile(moodleInnerHtmlPath, "utf8");
  const moodleEntryAsset = extractEntryScriptAsset(moodleInnerHtml, "moodle-learner-inner.html");
  const moodleCssAsset = extractStylesheetAsset(moodleInnerHtml, "moodle-learner-inner.html");

  const xblockInnerHtml = await readFile(xblockInnerHtmlPath, "utf8");
  const xblockEntryAsset = extractEntryScriptAsset(xblockInnerHtml, "student-inner.html");
  const xblockCssAsset = extractStylesheetAsset(xblockInnerHtml, "student-inner.html");

  const moodleEntryAssetPath = resolve(moodlePublicDir, moodleEntryAsset);
  const moodleCssAssetPath = resolve(moodlePublicDir, moodleCssAsset);
  const xblockEntryAssetPath = resolve(xblockPublicDir, xblockEntryAsset);
  const xblockCssAssetPath = resolve(xblockPublicDir, xblockCssAsset);

  assertPrebuiltFilesExist(
    [moodleEntryAssetPath, moodleCssAssetPath, xblockEntryAssetPath, xblockCssAssetPath],
    "learner bundle inner asset",
  );

  const [moodleTree, xblockTree] = await Promise.all([
    computeDirectoryTreeDigest(moodlePublicDir),
    computeDirectoryTreeDigest(xblockPublicDir),
  ]);

  const files = {
    "adapters/moodle/scaffold/amd/build/bootstrap.min.js": await sha256File(moodleBootstrapMinJs),
    "adapters/moodle/scaffold/styles.css": await sha256File(moodleStylesCss),
    "adapters/moodle/scaffold/public/moodle-ui.js": await sha256File(moodleUiJsPath),
    "adapters/moodle/scaffold/public/moodle-learner-inner.html":
      await sha256File(moodleInnerHtmlPath),
    [`adapters/moodle/scaffold/public/${moodleEntryAsset}`]: await sha256File(moodleEntryAssetPath),
    [`adapters/moodle/scaffold/public/${moodleCssAsset}`]: await sha256File(moodleCssAssetPath),
    "adapters/xblock/scaffold_xblock/static/student.js": await sha256File(xblockStudentJsPath),
    "adapters/xblock/scaffold_xblock/public/student-ui.js": await sha256File(xblockUiJsPath),
    "adapters/xblock/scaffold_xblock/public/student-inner.html":
      await sha256File(xblockInnerHtmlPath),
    [`adapters/xblock/scaffold_xblock/public/${xblockEntryAsset}`]:
      await sha256File(xblockEntryAssetPath),
    [`adapters/xblock/scaffold_xblock/public/${xblockCssAsset}`]:
      await sha256File(xblockCssAssetPath),
  };

  return {
    moodlePublicTree: moodleTree,
    xblockPublicTree: xblockTree,
    files,
  };
}

function createDeferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function validateActivitySaveRecord(blockId, rawRecord, authorizedActivities) {
  if (typeof blockId !== "string" || blockId.trim().length === 0) {
    return {
      ok: false,
      errorCode: "wrong_block",
      message: "blockId must be a non-blank string",
    };
  }
  if (!isPlainObject(rawRecord)) {
    return {
      ok: false,
      errorCode: "malformed_state",
      message: "Learner activity save record must be a JSON object",
    };
  }
  const keys = Object.keys(rawRecord).sort(compareStringsDeterministic);
  if (
    keys.length !== 3 ||
    keys[0] !== "activityKind" ||
    keys[1] !== "completed" ||
    keys[2] !== "data"
  ) {
    return {
      ok: false,
      errorCode: "malformed_state",
      message: "Learner activity save record has an invalid shape",
    };
  }
  const { activityKind, completed, data } = rawRecord;
  if (typeof activityKind !== "string" || activityKind.trim().length === 0) {
    return {
      ok: false,
      errorCode: "unknown_kind",
      message: "activityKind must be an installed learner activity kind",
    };
  }
  if (!Object.values(INSTALLED_LEARNER_ACTIVITY_NODE_TYPES).includes(activityKind)) {
    return {
      ok: false,
      errorCode: "unknown_kind",
      message: `activityKind is not an installed learner activity kind: ${activityKind}`,
    };
  }
  if (!Object.prototype.hasOwnProperty.call(authorizedActivities, blockId)) {
    return {
      ok: false,
      errorCode: "wrong_block",
      message: "blockId is not authorized for this artifact",
    };
  }
  if (authorizedActivities[blockId] !== activityKind) {
    return {
      ok: false,
      errorCode: "wrong_block",
      message: "activityKind does not match the authorized block",
    };
  }
  if (typeof completed !== "boolean" || !isPlainObject(data)) {
    return {
      ok: false,
      errorCode: "malformed_state",
      message: "Learner activity save record fields are invalid",
    };
  }
  return { ok: true, record: { activityKind, data, completed } };
}

function parseAssessmentBlockIdFromProblemId(problemId, expectedArtifactId, { decodeArtifact }) {
  if (typeof problemId !== "string") return null;
  const trimmed = problemId.trim();
  if (!trimmed) return null;
  const marker = "/block:";
  const markerIndex = trimmed.lastIndexOf(marker);
  if (markerIndex === -1) return null;
  const artifactSegment = trimmed.slice(0, markerIndex);
  const blockId = trimmed.slice(markerIndex + marker.length).trim();
  if (!artifactSegment.startsWith("artifact:") || !blockId) return null;
  const rawArtifact = artifactSegment.slice("artifact:".length);
  let decodedArtifact = rawArtifact;
  if (decodeArtifact) {
    try {
      decodedArtifact = decodeURIComponent(rawArtifact);
    } catch {
      return null;
    }
  }
  if (decodedArtifact !== expectedArtifactId) return null;
  return blockId;
}

function createAdapterStore(adapterName, artifactId, fixture) {
  const learnerActivityByUser = new Map();
  const assessmentByUser = new Map();
  const calls = [];
  const sentPayloads = [];
  const activitySaveGates = [];
  const assessmentSubmitGates = [];
  const pendingGates = new Set();
  let timestampIndex = 0;

  const createGate = (queue) => {
    const called = createDeferred();
    const settlement = createDeferred();
    let calledSettled = false;
    let outcomeSettled = false;

    const resolveCalled = (value) => {
      if (calledSettled) return;
      calledSettled = true;
      called.resolve(value);
    };

    const resolveSettlement = (outcome) => {
      if (outcomeSettled) return;
      outcomeSettled = true;
      pendingGates.delete(gate);
      settlement.resolve(outcome);
    };

    const gate = {
      notifyCalled(payload) {
        resolveCalled(payload);
      },
      settlementPromise: settlement.promise,
      abort(reason) {
        resolveCalled(null);
        resolveSettlement({ kind: "abort", reason });
      },
    };

    pendingGates.add(gate);
    queue.push(gate);

    return {
      called: called.promise,
      commit() {
        resolveSettlement({ kind: "commit" });
      },
      fail(errorPayload) {
        resolveSettlement({ kind: "fail", errorPayload });
      },
    };
  };

  const abortPendingGates = (reason = "Harness gate aborted.") => {
    activitySaveGates.length = 0;
    assessmentSubmitGates.length = 0;
    for (const gate of [...pendingGates]) {
      gate.abort(reason);
    }
    pendingGates.clear();
  };

  const getLearnerActivity = (userId) => {
    const existing = learnerActivityByUser.get(userId);
    if (existing) return structuredClone(existing);
    const empty = LearnerActivitySnapshotSchema.parse({
      snapshotVersion: 1,
      artifactId,
      activities: {},
    });
    learnerActivityByUser.set(userId, empty);
    return structuredClone(empty);
  };

  const getAssessmentSnapshot = (userId) => {
    const existing = assessmentByUser.get(userId);
    if (existing) return structuredClone(existing);
    const empty = AssessmentLearnerSnapshotSchema.parse({
      snapshotVersion: 2,
      artifactId,
      problems: {},
      quizzes: {},
    });
    assessmentByUser.set(userId, empty);
    return structuredClone(empty);
  };

  const commitLearnerActivity = (userId, blockId, requestedRecord) => {
    const updatedAt = new Date(BASE_ACTIVITY_TIMESTAMP_MS + timestampIndex * 1000).toISOString();
    timestampIndex += 1;
    const authoritativeRecord = LearnerActivityRecordSchema.parse({
      ...requestedRecord,
      updatedAt,
    });
    const snapshot = getLearnerActivity(userId);
    snapshot.activities[blockId] = authoritativeRecord;
    learnerActivityByUser.set(userId, snapshot);
    return authoritativeRecord;
  };

  const commitAssessmentSubmit = (
    userId,
    { targetId, interactionKind, response, expectedAttemptNumber },
  ) => {
    const target = fixture.privateAssessmentTargets.find((item) => item.targetId === targetId);
    if (!target) {
      return { ok: false, errorCode: "problemnotfound", message: "problem not found" };
    }
    if (target.interaction.kind !== interactionKind) {
      return {
        ok: false,
        errorCode: "invalidparameter",
        message: "interactionKind does not match problem",
      };
    }
    if (!isPlainObject(response) || response.kind !== interactionKind) {
      return {
        ok: false,
        errorCode: "invalidparameter",
        message: "response kind does not match problem",
      };
    }
    if (interactionKind === "single-select") {
      if (typeof response.optionId !== "string" || response.optionId.length === 0) {
        return {
          ok: false,
          errorCode: "invalidparameter",
          message: "single-select response requires a non-empty optionId",
        };
      }
      const validOptionIds = new Set(target.interaction.options.map((option) => option.id));
      if (!validOptionIds.has(response.optionId)) {
        return {
          ok: false,
          errorCode: "invalidparameter",
          message: "single-select response optionId is not recognized",
        };
      }
    }
    if (!Number.isInteger(expectedAttemptNumber) || expectedAttemptNumber < 0) {
      return {
        ok: false,
        errorCode: "invalidparameter",
        message: "expectedAttemptNumber must be a nonnegative integer",
      };
    }

    const snapshot = getAssessmentSnapshot(userId);
    const previous = snapshot.problems[targetId];
    const priorAttemptCount = previous?.attemptNumber ?? 0;
    const isGraded = target.settings.isGraded !== false;

    if (expectedAttemptNumber < priorAttemptCount && previous) {
      return {
        ok: true,
        changed: false,
        isGraded,
        problem: structuredClone(previous),
      };
    }
    if (expectedAttemptNumber > priorAttemptCount) {
      return {
        ok: false,
        errorCode: "invalidparameter",
        message: "expectedAttemptNumber is ahead of stored assessment state",
      };
    }

    const maxAttempts =
      Number.isInteger(target.settings.maxAttempts) && target.settings.maxAttempts > 0
        ? target.settings.maxAttempts
        : null;
    if (maxAttempts !== null && priorAttemptCount >= maxAttempts) {
      return {
        ok: false,
        errorCode: "maximumattemptsexceeded",
        message: "maximum attempts exceeded",
      };
    }

    const isCorrect = response.optionId === target.assessment.correctOptionId;
    const maxPoints = target.settings.points ?? 1;
    const rawScore = isCorrect ? maxPoints : 0;
    // Mirror real Moodle/XBlock projection: showAnswer: false withholds authored feedback.
    const feedback =
      target.settings.showAnswer === true ? (target.assessment.summaryFeedback ?? null) : null;
    const problem = {
      response,
      attemptNumber: priorAttemptCount + 1,
      hintsShown: previous?.hintsShown ?? 0,
      checkResult: previous?.checkResult ?? null,
      submitted: true,
      submissionResult: {
        isCorrect,
        score: {
          scaled: isCorrect ? 1 : 0,
          raw: rawScore,
          min: 0,
          max: maxPoints,
        },
        feedback,
        items: {},
      },
    };
    snapshot.problems[targetId] = problem;
    assessmentByUser.set(userId, snapshot);
    return {
      ok: true,
      changed: true,
      isGraded,
      problem: structuredClone(problem),
    };
  };

  return {
    adapterName,
    artifactId,
    calls,
    sentPayloads,
    learnerActivityByUser,
    assessmentByUser,
    getLearnerActivity,
    getAssessmentSnapshot,
    commitLearnerActivity,
    commitAssessmentSubmit,
    abortPendingGates,
    recordPayload(label, payload) {
      sentPayloads.push({ label, serialized: JSON.stringify(payload) });
    },
    countCalls(name) {
      return calls.filter((entry) => entry.name === name).length;
    },
    reset() {
      abortPendingGates("Harness store reset before deferred gate settled.");
      learnerActivityByUser.clear();
      assessmentByUser.clear();
      calls.length = 0;
      sentPayloads.length = 0;
      timestampIndex = 0;
    },
    deferNextActivitySave() {
      return createGate(activitySaveGates);
    },
    shiftActivitySaveGate() {
      return activitySaveGates.shift() ?? null;
    },
    deferNextAssessmentSubmit() {
      return createGate(assessmentSubmitGates);
    },
    shiftAssessmentSubmitGate() {
      return assessmentSubmitGates.shift() ?? null;
    },
  };
}

const hostSizingScript = `<script>
  (() => {
    const query = new URLSearchParams(location.search);
    for (const dimension of ["width", "height"]) {
      const value = Number(query.get(dimension));
      if (Number.isFinite(value) && value >= 160 && value <= 2400) {
        document.documentElement.style.setProperty("--host-" + dimension, Math.round(value) + "px");
      }
    }
  })();
</script>`;

function renderMoodleHostPage({ origin }) {
  const bootstrapConfig = {
    cmid: MOODLE_CMID,
    scaffoldid: MOODLE_SCAFFOLD_ID,
    surface: "learner",
    loadError: "Scaffold could not be loaded.",
    bundleUrl: `${origin}/mod/scaffold/public/moodle-ui.js`,
    innerUrl: `${origin}/mod/scaffold/public/moodle-learner-inner.html`,
    wwwroot: origin,
    sesskey: "simulated-moodle-sesskey",
  };
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${hostSizingScript}
    <title>Simulated Moodle Constrained Host</title>
    <link rel="stylesheet" href="/mod/scaffold/styles.css" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #f5f6f8;
      }
      #host-page-shell {
        padding: 12px;
      }
      #host-constrained-viewport {
        width: var(--host-width, 360px);
        max-width: var(--host-width, 360px);
        height: var(--host-height, 280px);
        max-height: var(--host-height, 280px);
        overflow-y: auto;
        overflow-x: hidden;
        background: #ffffff;
        border: 1px solid #d0d7de;
        box-sizing: border-box;
      }
    </style>
  </head>
  <body class="path-mod-scaffold">
    <main id="host-page-shell">
      <div id="host-constrained-viewport" data-testid="host-constrained-viewport">
        <div id="scaffold-moodle-root" class="scaffold-moodle"></div>
      </div>
    </main>
    <script type="module">
      import "/mod/scaffold/public/moodle-ui.js";

      const learnerId = new URLSearchParams(location.search).get("learner") || "learner-a";
      const config = ${JSON.stringify(bootstrapConfig)};
      const root = document.getElementById("scaffold-moodle-root");

      const callMoodle = async (methodName, args) => {
        const response = await fetch("/api/moodle/ajax?learner=" + encodeURIComponent(learnerId), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ methodName, args }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(body.error || "Simulated Moodle AJAX transport failed (HTTP " + response.status + ").");
        }
        if (body.ok === true) {
          return body.result;
        }
        if (body.moodleError) {
          throw body.moodleError;
        }
        throw new Error(body.error || "Simulated Moodle AJAX call failed.");
      };

      const mount = () => {
        if (!window.ScaffoldMoodle?.mountMoodle) {
          throw new Error("Built moodle-ui.js did not register window.ScaffoldMoodle.mountMoodle");
        }
        window.ScaffoldMoodle.mountMoodle(root, config, callMoodle);
      };

      window.__scaffoldHarness = { adapter: "moodle", learnerId, mount };
      mount();
    </script>
  </body>
</html>`;
}

function renderXBlockHostPage() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="csrf-token" content="${SIMULATED_XBLOCK_CSRF_TOKEN}" />
    ${hostSizingScript}
    <title>Simulated Open edX XBlock Constrained Host</title>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #f5f6f8;
      }
      #host-page-shell {
        padding: 12px;
      }
      #host-constrained-viewport {
        width: var(--host-width, 360px);
        max-width: var(--host-width, 360px);
        height: var(--host-height, 280px);
        max-height: var(--host-height, 280px);
        overflow-y: auto;
        overflow-x: hidden;
        background: #ffffff;
        border: 1px solid #d0d7de;
        box-sizing: border-box;
      }
      .xblock-student_view {
        width: 100%;
      }
    </style>
  </head>
  <body>
    <main id="host-page-shell">
      <div id="host-constrained-viewport" data-testid="host-constrained-viewport">
        <div id="scaffold-xblock-root" class="xblock xblock-student_view"></div>
      </div>
    </main>
    <script src="/xblock/static/student.js"></script>
    <script>
      (async function bootSimulatedXBlock() {
        const learnerId = new URLSearchParams(location.search).get("learner") || "learner-a";
        const root = document.getElementById("scaffold-xblock-root");
        const initResponse = await fetch("/api/xblock/student-init?learner=" + encodeURIComponent(learnerId));
        if (!initResponse.ok) {
          throw new Error("Failed to fetch simulated XBlock student init payload.");
        }
        const data = await initResponse.json();
        const runtime = {
          handlerUrl(_element, handlerName) {
            return (
              "/api/xblock/handler/" +
              encodeURIComponent(handlerName) +
              "?learner=" +
              encodeURIComponent(learnerId)
            );
          },
          notify() {},
        };
        window.__scaffoldHarness = { adapter: "xblock", learnerId };
        if (typeof globalThis.ScaffoldStudentView !== "function") {
          throw new Error("XBlock static/student.js did not register ScaffoldStudentView.");
        }
        globalThis.ScaffoldStudentView(runtime, root, data);
      })().catch((error) => {
        console.error(error);
        const root = document.getElementById("scaffold-xblock-root");
        if (root) root.textContent = "Scaffold could not be loaded.";
      });
    </script>
  </body>
</html>`;
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw.length > 0 ? JSON.parse(raw) : {};
}

function sendJson(response, statusCode, payload) {
  if (response.writableEnded || response.destroyed) return;
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function sendMoodleError(response, { errorcode, message, debuginfo = null, exception }) {
  sendJson(response, 200, {
    ok: false,
    moodleError: {
      errorcode,
      message,
      debuginfo,
      exception:
        exception ??
        (errorcode === "invalidparameter" ? "invalid_parameter_exception" : "moodle_exception"),
    },
  });
}

function resolveXBlockFailureResponse(errorPayload, defaultErrorCode = null) {
  if (isPlainObject(errorPayload)) {
    const isTransport = errorPayload.kind === "transport";
    const status = isTransport
      ? Number.isInteger(errorPayload.status) && errorPayload.status >= 400
        ? errorPayload.status
        : 500
      : 200;
    const error = String(errorPayload.error ?? errorPayload.message ?? "XBlock handler failed");
    const errorCode =
      typeof errorPayload.errorCode === "string"
        ? errorPayload.errorCode
        : !isTransport && defaultErrorCode
          ? defaultErrorCode
          : null;
    return {
      status,
      body: {
        success: false,
        error,
        ...(errorCode ? { errorCode } : {}),
      },
    };
  }
  return {
    status: 200,
    body: {
      success: false,
      error: String(errorPayload),
      ...(defaultErrorCode ? { errorCode: defaultErrorCode } : {}),
    },
  };
}

function stripXBlockProtocolVersion(body) {
  if (!isPlainObject(body)) return { ok: false, error: "request body must be an object" };
  if (
    Object.prototype.hasOwnProperty.call(body, "protocolVersion") &&
    body.protocolVersion !== XBLOCK_PROTOCOL_VERSION
  ) {
    return { ok: false, error: "unsupported XBlock protocolVersion" };
  }
  const rest = { ...body };
  delete rest.protocolVersion;
  return { ok: true, payload: rest };
}

async function serveStaticFile(response, rootDir, relativePath) {
  const normalized = resolve(rootDir, relativePath);
  const rel = relative(rootDir, normalized);
  if (rel.startsWith("..") || rel.includes("..")) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  try {
    const content = await readFile(normalized);
    const mime = MIME_TYPES[extname(normalized).toLowerCase()] ?? "application/octet-stream";
    response.writeHead(200, {
      "Content-Type": mime,
      "Cache-Control": "no-store",
    });
    response.end(content);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    response.writeHead(500);
    console.error(error);
    response.end("Could not serve the requested file.");
  }
}

/**
 * Starts the local loopback server with simulated Moodle and XBlock host
 * bridges serving the prebuilt learner frontend bundles.
 */
export async function startLmsLearnerBundleHarness() {
  const fixture = createSanitizedActivityPublication();
  const missingImageFixture = createSanitizedActivityPublication({ includeMissingMedia: true });
  const learnerContentFor = (learnerId) =>
    structuredClone(
      (learnerId === MISSING_IMAGE_LEARNER ? missingImageFixture : fixture).learnerContent,
    );
  const moodle = createAdapterStore("moodle", MOODLE_ARTIFACT_ID, fixture);
  const xblock = createAdapterStore("xblock", XBLOCK_ARTIFACT_ID, fixture);
  const openSockets = new Set();
  let origin = "";

  const handleMoodleAjax = async (request, response, learnerId) => {
    const body = await readJsonBody(request);
    if (!isPlainObject(body) || typeof body.methodName !== "string") {
      sendMoodleError(response, {
        errorcode: "invalidparameter",
        message: "Moodle AJAX request must include methodName.",
      });
      return;
    }
    const methodName = body.methodName;
    const args = isPlainObject(body.args) ? body.args : {};
    moodle.calls.push({ name: methodName, learnerId, args: structuredClone(args) });

    if (args.cmid !== MOODLE_CMID) {
      sendMoodleError(response, {
        errorcode: "invalidparameter",
        message: `Expected cmid ${MOODLE_CMID}, received ${String(args.cmid)}.`,
      });
      return;
    }

    if (methodName === "mod_scaffold_get_payload") {
      if (args.purpose !== "learner") {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "Expected learner purpose in learner bundle harness.",
        });
        return;
      }
      const result = {
        success: true,
        artifactAccessJson: JSON.stringify({
          status: "supported",
          artifact: {
            id: MOODLE_ARTIFACT_ID,
            title: fixture.title,
            mode: "page",
          },
        }),
        artifactJson: "null",
        assessmentSnapshotJson: JSON.stringify(moodle.getAssessmentSnapshot(learnerId)),
        learnerActivitySnapshotJson: JSON.stringify(moodle.getLearnerActivity(learnerId)),
        learnerPublicationJson: JSON.stringify({
          status: "supported",
          learnerContent: learnerContentFor(learnerId),
        }),
      };
      moodle.recordPayload("mod_scaffold_get_payload", result);
      sendJson(response, 200, { ok: true, result });
      return;
    }

    if (
      methodName === "mod_scaffold_resolve_media" &&
      learnerId === MISSING_IMAGE_LEARNER &&
      args.mediaid === MISSING_IMAGE_MEDIA_ID
    ) {
      sendMoodleError(response, {
        errorcode: "medianotfound",
        message: `Requested media file was not found. ${MISSING_IMAGE_HOST_DETAIL}`,
        exception: "moodle_exception",
      });
      return;
    }

    if (methodName === "mod_scaffold_load_learner_activity") {
      if (args.artifactid !== MOODLE_ARTIFACT_ID) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "artifactId does not match activity",
        });
        return;
      }
      const result = {
        success: true,
        snapshotJson: JSON.stringify(moodle.getLearnerActivity(learnerId)),
      };
      moodle.recordPayload("mod_scaffold_load_learner_activity", result);
      sendJson(response, 200, { ok: true, result });
      return;
    }

    if (methodName === "mod_scaffold_save_learner_activity") {
      if (args.artifactid !== MOODLE_ARTIFACT_ID) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "artifactId does not match activity",
        });
        return;
      }
      const blockId = typeof args.blockid === "string" ? args.blockid : "";
      let parsedRecord;
      try {
        parsedRecord = JSON.parse(String(args.recordjson ?? ""));
      } catch {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "recordjson must contain valid JSON",
        });
        return;
      }
      const validated = validateActivitySaveRecord(
        blockId,
        parsedRecord,
        fixture.authorizedActivities,
      );
      if (!validated.ok) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: validated.message,
        });
        return;
      }

      const gate = moodle.shiftActivitySaveGate();
      if (gate) {
        gate.notifyCalled({
          learnerId,
          cmid: args.cmid,
          artifactId: args.artifactid,
          blockId,
          record: structuredClone(validated.record),
        });
        const resolution = await gate.settlementPromise;
        if (resolution.kind === "abort") {
          sendJson(response, 503, { ok: false, success: false, error: resolution.reason });
          return;
        }
        if (resolution.kind === "fail") {
          if (
            isPlainObject(resolution.errorPayload) &&
            resolution.errorPayload.kind === "transport"
          ) {
            sendJson(
              response,
              Number.isInteger(resolution.errorPayload.status)
                ? resolution.errorPayload.status
                : 500,
              {
                ok: false,
                error: String(
                  resolution.errorPayload.error ??
                    resolution.errorPayload.message ??
                    "Moodle transport failed",
                ),
              },
            );
            return;
          }
          sendJson(response, 200, { ok: false, moodleError: resolution.errorPayload });
          return;
        }
      }
      const authoritativeRecord = moodle.commitLearnerActivity(
        learnerId,
        blockId,
        validated.record,
      );
      const result = {
        success: true,
        recordJson: JSON.stringify(authoritativeRecord),
      };
      moodle.recordPayload("mod_scaffold_save_learner_activity", result);
      sendJson(response, 200, { ok: true, result });
      return;
    }

    if (methodName === "mod_scaffold_submit_assessment") {
      const problemId = typeof args.problemid === "string" ? args.problemid : "";
      const targetId = typeof args.targetid === "string" ? args.targetid : "";
      const interactionKind = typeof args.interactionkind === "string" ? args.interactionkind : "";
      const expectedAttemptNumber = args.expectedattemptnumber;
      const parsedBlockId = parseAssessmentBlockIdFromProblemId(problemId, MOODLE_ARTIFACT_ID, {
        decodeArtifact: false,
      });
      if (!parsedBlockId || parsedBlockId !== targetId) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "targetId does not match problem",
        });
        return;
      }
      let submittedResponse;
      try {
        submittedResponse = JSON.parse(String(args.responsejson ?? ""));
      } catch {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "responsejson must contain valid JSON",
        });
        return;
      }
      if (!Number.isInteger(expectedAttemptNumber) || expectedAttemptNumber < 0) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "expectedAttemptNumber must be non-negative",
        });
        return;
      }

      const gate = moodle.shiftAssessmentSubmitGate();
      if (gate) {
        gate.notifyCalled({
          learnerId,
          cmid: args.cmid,
          problemId,
          targetId,
          interactionKind,
          response: structuredClone(submittedResponse),
          expectedAttemptNumber,
        });
        const resolution = await gate.settlementPromise;
        if (resolution.kind === "abort") {
          sendJson(response, 503, { ok: false, success: false, error: resolution.reason });
          return;
        }
        if (resolution.kind === "fail") {
          if (
            isPlainObject(resolution.errorPayload) &&
            resolution.errorPayload.kind === "transport"
          ) {
            sendJson(
              response,
              Number.isInteger(resolution.errorPayload.status)
                ? resolution.errorPayload.status
                : 500,
              {
                ok: false,
                error: String(
                  resolution.errorPayload.error ??
                    resolution.errorPayload.message ??
                    "Moodle transport failed",
                ),
              },
            );
            return;
          }
          sendJson(response, 200, { ok: false, moodleError: resolution.errorPayload });
          return;
        }
      }

      const outcome = moodle.commitAssessmentSubmit(learnerId, {
        targetId,
        interactionKind,
        response: submittedResponse,
        expectedAttemptNumber,
      });
      if (!outcome.ok) {
        sendMoodleError(response, {
          errorcode: outcome.errorCode,
          message: outcome.message,
        });
        return;
      }

      const gradePublication = outcome.changed && outcome.isGraded ? { status: "published" } : null;
      const result = {
        success: true,
        outcomeJson: JSON.stringify({ problem: outcome.problem }),
        gradePublicationJson: JSON.stringify(gradePublication),
      };
      moodle.recordPayload("mod_scaffold_submit_assessment", result);
      sendJson(response, 200, { ok: true, result });
      return;
    }

    if (methodName === "mod_scaffold_accept_learning_event") {
      let parsedEvent;
      try {
        parsedEvent = JSON.parse(String(args.eventjson ?? ""));
      } catch {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "eventjson must contain valid JSON",
        });
        return;
      }
      if (!isPlainObject(parsedEvent)) {
        sendMoodleError(response, {
          errorcode: "invalidparameter",
          message: "eventjson must be a JSON object",
        });
        return;
      }
      sendJson(response, 200, { ok: true, result: { success: true } });
      return;
    }

    sendJson(response, 200, {
      ok: false,
      error: `Unexpected Moodle AJAX method: ${methodName}`,
    });
  };

  const handleXBlockHandler = async (request, response, handlerName, learnerId) => {
    const csrfToken = request.headers["x-csrftoken"];
    if (csrfToken !== SIMULATED_XBLOCK_CSRF_TOKEN) {
      sendJson(response, 403, {
        success: false,
        error: "CSRF token missing or incorrect.",
      });
      return;
    }

    const rawBody = await readJsonBody(request);
    xblock.calls.push({ name: handlerName, learnerId, payload: structuredClone(rawBody) });

    const stripped = stripXBlockProtocolVersion(rawBody);
    if (!stripped.ok) {
      sendJson(response, 200, { success: false, error: stripped.error });
      return;
    }
    const payload = stripped.payload;

    if (
      handlerName === "resolve_media" &&
      learnerId === MISSING_IMAGE_LEARNER &&
      payload.mediaId === MISSING_IMAGE_MEDIA_ID &&
      payload.context === "runtime"
    ) {
      sendJson(response, 200, {
        success: false,
        error: `media could not be resolved. ${MISSING_IMAGE_HOST_DETAIL}`,
      });
      return;
    }

    if (handlerName === "retry_assessment_grade_delivery") {
      sendJson(response, 200, { success: true, deliveryStatus: null });
      return;
    }

    if (handlerName === "load_learner_activity") {
      const keys = Object.keys(payload);
      if (keys.length !== 1 || keys[0] !== "artifactId") {
        sendJson(response, 200, {
          success: false,
          error: "learner activity load request must contain only artifactId",
          errorCode: "malformed_state",
        });
        return;
      }
      if (payload.artifactId !== XBLOCK_ARTIFACT_ID) {
        sendJson(response, 200, {
          success: false,
          error: "artifactId does not match XBlock artifact",
          errorCode: "stale_artifact",
        });
        return;
      }
      const snapshot = xblock.getLearnerActivity(learnerId);
      xblock.recordPayload("load_learner_activity", snapshot);
      sendJson(response, 200, snapshot);
      return;
    }

    if (handlerName === "save_learner_activity") {
      const keys = Object.keys(payload).sort(compareStringsDeterministic);
      if (
        keys.length !== 3 ||
        keys[0] !== "artifactId" ||
        keys[1] !== "blockId" ||
        keys[2] !== "record"
      ) {
        sendJson(response, 200, {
          success: false,
          error: "learner activity save request has an invalid shape",
          errorCode: "malformed_state",
        });
        return;
      }
      if (payload.artifactId !== XBLOCK_ARTIFACT_ID) {
        sendJson(response, 200, {
          success: false,
          error: "artifactId does not match XBlock artifact",
          errorCode: "stale_artifact",
        });
        return;
      }
      const blockId = payload.blockId;
      const validated = validateActivitySaveRecord(
        blockId,
        payload.record,
        fixture.authorizedActivities,
      );
      if (!validated.ok) {
        sendJson(response, 200, {
          success: false,
          error: validated.message,
          errorCode: validated.errorCode,
        });
        return;
      }

      const gate = xblock.shiftActivitySaveGate();
      if (gate) {
        gate.notifyCalled({
          learnerId,
          artifactId: payload.artifactId,
          blockId,
          record: structuredClone(validated.record),
        });
        const resolution = await gate.settlementPromise;
        if (resolution.kind === "abort") {
          sendJson(response, 503, { ok: false, success: false, error: resolution.reason });
          return;
        }
        if (resolution.kind === "fail") {
          const failure = resolveXBlockFailureResponse(resolution.errorPayload, "malformed_state");
          sendJson(response, failure.status, failure.body);
          return;
        }
      }

      const authoritativeRecord = xblock.commitLearnerActivity(
        learnerId,
        blockId,
        validated.record,
      );
      xblock.recordPayload("save_learner_activity", authoritativeRecord);
      sendJson(response, 200, authoritativeRecord);
      return;
    }

    if (handlerName === "submit_assessment") {
      const problemId = payload.problemId;
      const targetId = payload.targetId;
      const interactionKind = payload.interactionKind;
      const submittedResponse = payload.response;
      const expectedAttemptNumber = payload.expectedAttemptNumber;

      if (
        typeof problemId !== "string" ||
        typeof targetId !== "string" ||
        typeof interactionKind !== "string"
      ) {
        sendJson(response, 200, {
          success: false,
          error: "problemId, targetId, and interactionKind are required",
        });
        return;
      }
      const parsedBlockId = parseAssessmentBlockIdFromProblemId(problemId, XBLOCK_ARTIFACT_ID, {
        decodeArtifact: true,
      });
      if (!parsedBlockId) {
        sendJson(response, 200, {
          success: false,
          error: "problemId, targetId, and interactionKind are required",
        });
        return;
      }
      if (parsedBlockId !== targetId) {
        sendJson(response, 200, {
          success: false,
          error: "targetId does not match problem",
        });
        return;
      }

      const gate = xblock.shiftAssessmentSubmitGate();
      if (gate) {
        gate.notifyCalled({
          learnerId,
          problemId,
          targetId,
          interactionKind,
          response: structuredClone(submittedResponse),
          expectedAttemptNumber,
        });
        const resolution = await gate.settlementPromise;
        if (resolution.kind === "abort") {
          sendJson(response, 503, { ok: false, success: false, error: resolution.reason });
          return;
        }
        if (resolution.kind === "fail") {
          const failure = resolveXBlockFailureResponse(resolution.errorPayload);
          sendJson(response, failure.status, failure.body);
          return;
        }
      }

      const outcome = xblock.commitAssessmentSubmit(learnerId, {
        targetId,
        interactionKind,
        response: submittedResponse,
        expectedAttemptNumber,
      });
      if (!outcome.ok) {
        sendJson(response, 200, {
          success: false,
          error: outcome.message,
        });
        return;
      }

      const result = outcome.changed
        ? {
            success: true,
            ...outcome.problem.submissionResult,
            problem: outcome.problem,
          }
        : {
            success: true,
            problem: outcome.problem,
          };
      xblock.recordPayload("submit_assessment", result);
      sendJson(response, 200, result);
      return;
    }

    if (handlerName === "accept_learning_event") {
      sendJson(response, 200, { success: true });
      return;
    }

    sendJson(response, 404, {
      success: false,
      error: `Unexpected XBlock handler: ${handlerName}`,
    });
  };

  const handleRequest = async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", origin || "http://127.0.0.1");
      const pathname = url.pathname;
      const learnerId = url.searchParams.get("learner") || "learner-a";

      if (request.method === "GET" && pathname === "/moodle/view") {
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(renderMoodleHostPage({ origin }));
        return;
      }

      if (request.method === "GET" && pathname === "/xblock/student") {
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        response.end(renderXBlockHostPage());
        return;
      }

      if (request.method === "POST" && pathname === "/api/moodle/ajax") {
        await handleMoodleAjax(request, response, learnerId);
        return;
      }

      if (request.method === "GET" && pathname === "/api/xblock/student-init") {
        const initPayload = {
          outerUrl: `${origin}/xblock/public/student-ui.js`,
          innerUrl: `${origin}/xblock/public/student-inner.html`,
          view: "student",
          protocolVersion: XBLOCK_PROTOCOL_VERSION,
          artifactAccess: {
            status: "supported",
            artifact: {
              id: XBLOCK_ARTIFACT_ID,
              title: fixture.title,
              mode: "page",
            },
          },
          mediaContext: "runtime",
          artifact: {
            id: XBLOCK_ARTIFACT_ID,
            title: fixture.title,
            mode: "page",
            content: null,
          },
          learnerPublication: {
            status: "supported",
            learnerContent: learnerContentFor(learnerId),
          },
          resolvedMedia: {},
          assessmentSnapshot: xblock.getAssessmentSnapshot(learnerId),
          learnerActivitySnapshot: xblock.getLearnerActivity(learnerId),
        };
        xblock.recordPayload("student-init", initPayload);
        sendJson(response, 200, initPayload);
        return;
      }

      if (request.method === "POST" && pathname.startsWith("/api/xblock/handler/")) {
        const handlerName = decodeURIComponent(pathname.slice("/api/xblock/handler/".length));
        await handleXBlockHandler(request, response, handlerName, learnerId);
        return;
      }

      if (request.method === "GET" && pathname === "/mod/scaffold/styles.css") {
        await serveStaticFile(
          response,
          resolve(REPOSITORY_ROOT, "adapters/moodle/scaffold"),
          "styles.css",
        );
        return;
      }

      if (request.method === "GET" && pathname.startsWith("/mod/scaffold/public/")) {
        const relPath = decodeURIComponent(pathname.slice("/mod/scaffold/public/".length));
        await serveStaticFile(response, MOODLE_PUBLIC_DIR, relPath);
        return;
      }

      if (request.method === "GET" && pathname.startsWith("/xblock/static/")) {
        const relPath = decodeURIComponent(pathname.slice("/xblock/static/".length));
        await serveStaticFile(response, XBLOCK_STATIC_DIR, relPath);
        return;
      }

      if (request.method === "GET" && pathname.startsWith("/xblock/public/")) {
        const relPath = decodeURIComponent(pathname.slice("/xblock/public/".length));
        await serveStaticFile(response, XBLOCK_PUBLIC_DIR, relPath);
        return;
      }

      response.writeHead(404);
      response.end("Not found");
    } catch (error) {
      console.error(error);
      sendJson(response, 500, { ok: false, success: false, error: "Harness request failed." });
    }
  };

  const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      console.error("Failed to send LMS harness response", error);
      response.destroy();
    });
  });

  server.on("connection", (socket) => {
    openSockets.add(socket);
    socket.once("close", () => {
      openSockets.delete(socket);
    });
  });

  let closePromise = null;
  const close = () => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      moodle.abortPendingGates("Harness closed before deferred gate settled.");
      xblock.abortPendingGates("Harness closed before deferred gate settled.");
      await new Promise((resolveClose) => {
        if (!server.listening) {
          for (const socket of openSockets) socket.destroy();
          openSockets.clear();
          resolveClose();
          return;
        }
        server.close(() => resolveClose());
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
        for (const socket of openSockets) socket.destroy();
        openSockets.clear();
      });
    })();
    return closePromise;
  };

  try {
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", rejectListen);
        resolveListen();
      });
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected numeric TCP address for local harness server.");
    }
    origin = `http://127.0.0.1:${address.port}`;
  } catch (error) {
    await close();
    throw error;
  }

  return {
    origin,
    fixture,
    moodle,
    xblock,
    urlFor(adapter, { width = 360, height = 280, learner = "learner-a" } = {}) {
      const path = adapter === "moodle" ? "/moodle/view" : "/xblock/student";
      const params = new URLSearchParams({
        width: String(width),
        height: String(height),
        learner,
      });
      return `${origin}${path}?${params.toString()}`;
    },
    close,
  };
}
