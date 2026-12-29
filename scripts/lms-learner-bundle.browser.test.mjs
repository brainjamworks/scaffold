/**
 * Local Chromium integration tests for prebuilt Moodle and Open edX XBlock
 * learner frontend bundles inside constrained host frames.
 *
 * Run with:
 *   node --test scripts/lms-learner-bundle.browser.test.mjs
 * Set SCAFFOLD_LEARNER_MOODLE_PUBLIC_DIR and SCAFFOLD_LEARNER_XBLOCK_PUBLIC_DIR
 * to use isolated adapter build outputs.
 *
 * Host simulation and scope boundary:
 *   - Exercises the prebuilt Moodle and XBlock learner frontend bundles in
 *     headless Chromium against local simulated host pages and in-memory host
 *     bridges using a shared sanitized Flashcards + MCQ Activity publication.
 *   - The simulated Moodle host page imports `moodle-ui.js` directly and calls
 *     `window.ScaffoldMoodle.mountMoodle(...)`; it does NOT execute Moodle's
 *     RequireJS / `core/ajax` loader, so
 *     `adapters/moodle/scaffold/amd/build/bootstrap.min.js` is hashed for
 *     fingerprint integrity only and is not executed here.
 *   - Full installed Moodle (PHP/MySQL/AMD) and installed Open edX
 *     (Tutor/LMS/Studio) validation remain explicitly separate.
 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";

import {
  ACTIVITY_FIXTURE_CARD_IDS,
  ACTIVITY_FIXTURE_CHOICE_IDS,
  ACTIVITY_FIXTURE_IDS,
  HOST_SECRET_LEAK_PATTERNS,
  INJECTED_HOST_ERROR_SECRETS,
  MISSING_IMAGE_HOST_DETAIL,
  MISSING_IMAGE_LEARNER,
  MISSING_IMAGE_MEDIA_ID,
  MOODLE_ARTIFACT_ID,
  MOODLE_CMID,
  PRIVATE_CONTENT_LEAK_TOKENS,
  SIMULATED_XBLOCK_CSRF_TOKEN,
  XBLOCK_ARTIFACT_ID,
  XBLOCK_PROTOCOL_VERSION,
  computeBundleFingerprints,
  startLmsLearnerBundleHarness,
} from "./lms-learner-bundle-harness.mjs";

const coreRequire = createRequire(new URL("../packages/core/package.json", import.meta.url));
const { chromium } = coreRequire("playwright");

const ADAPTER_CONFIGS = [
  {
    adapter: "moodle",
    label: "Moodle built learner bundle",
    artifactId: MOODLE_ARTIFACT_ID,
    problemId: `artifact:${MOODLE_ARTIFACT_ID}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
    iframeSelector: "iframe.sc-moodle-isolated-frame",
    innerRootSelector: "#scaffold-moodle-inner-root",
    initPayloadLabel: "mod_scaffold_get_payload",
    mediaResolveName: "mod_scaffold_resolve_media",
    saveMethodName: "mod_scaffold_save_learner_activity",
    submitMethodName: "mod_scaffold_submit_assessment",
    saveFailure1: INJECTED_HOST_ERROR_SECRETS.moodleSave,
    saveFailure2: INJECTED_HOST_ERROR_SECRETS.moodleSaveRetry,
    submitFailure: INJECTED_HOST_ERROR_SECRETS.moodleSubmit,
    expectedInjectedHttp500Count: 0,
  },
  {
    adapter: "xblock",
    label: "Open edX XBlock built learner bundle",
    artifactId: XBLOCK_ARTIFACT_ID,
    problemId: `artifact:${encodeURIComponent(XBLOCK_ARTIFACT_ID)}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
    iframeSelector: "iframe.sc-xblock-isolated-frame",
    innerRootSelector: "#scaffold-xblock-inner-root",
    initPayloadLabel: "student-init",
    mediaResolveName: "resolve_media",
    saveMethodName: "save_learner_activity",
    submitMethodName: "submit_assessment",
    saveFailure1: INJECTED_HOST_ERROR_SECRETS.xblockSave,
    saveFailure2: INJECTED_HOST_ERROR_SECRETS.xblockSaveRetry,
    submitFailure: INJECTED_HOST_ERROR_SECRETS.xblockSubmit,
    // xblockSave is an HTTP 200 application error (success:false); xblockSaveRetry is HTTP 500 transport failure.
    expectedInjectedHttp500Count: 1,
  },
];

async function waitForCondition(predicate, { timeoutMs = 10_000, intervalMs = 50, description }) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  const suffix = lastError ? ` (last error: ${lastError.message})` : "";
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}${suffix}`);
}

async function waitForMountedActivityFrame(page, config) {
  const iframeElement = page.locator(config.iframeSelector);
  await iframeElement.waitFor({ state: "visible", timeout: 15_000 });
  const handle = await iframeElement.elementHandle();
  assert.ok(handle, `Expected iframe handle for ${config.iframeSelector}`);
  const frame = await handle.contentFrame();
  assert.ok(frame, `Expected contentFrame for ${config.iframeSelector}`);

  await frame.locator('[data-testid="page-player"]').waitFor({ state: "visible", timeout: 15_000 });
  await frame.locator(".sc-course-flashcard-block").waitFor({ state: "visible", timeout: 15_000 });
  await frame.locator(".sc-course-assessment-shell").waitFor({ state: "visible", timeout: 15_000 });

  // Wait until ResizeObserver -> inner.heightChanged finishes sizing the iframe cleanly.
  await waitForCondition(
    async () => {
      const metrics = await readFrameGeometry(page, frame, config);
      return (
        metrics.iframeMinHeightStyle === "0px" &&
        metrics.iframeRectHeight > 200 &&
        Math.abs(metrics.iframeRectHeight - metrics.innerRootHeight) <= 4
      );
    },
    { description: `${config.adapter} iframe auto-height sync` },
  );

  return frame;
}

async function readFrameGeometry(page, frame, config) {
  const outer = await page.evaluate((iframeSelector) => {
    const viewport = document.getElementById("host-constrained-viewport");
    const iframe = document.querySelector(iframeSelector);
    if (!viewport || !iframe) {
      throw new Error("Host viewport or iframe missing.");
    }
    const viewportRect = viewport.getBoundingClientRect();
    const iframeRect = iframe.getBoundingClientRect();
    return {
      viewportClientWidth: viewport.clientWidth,
      viewportScrollWidth: viewport.scrollWidth,
      viewportClientHeight: viewport.clientHeight,
      viewportScrollHeight: viewport.scrollHeight,
      viewportScrollTop: viewport.scrollTop,
      viewportRect: {
        left: viewportRect.left,
        right: viewportRect.right,
        top: viewportRect.top,
        bottom: viewportRect.bottom,
        width: viewportRect.width,
        height: viewportRect.height,
      },
      iframeMinHeightStyle: iframe.style.minHeight,
      iframeHeightStyle: iframe.style.height,
      iframeRect: {
        left: iframeRect.left,
        right: iframeRect.right,
        top: iframeRect.top,
        bottom: iframeRect.bottom,
        width: iframeRect.width,
        height: iframeRect.height,
      },
      iframeRectWidth: iframeRect.width,
      iframeRectHeight: iframeRect.height,
    };
  }, config.iframeSelector);

  const inner = await frame.evaluate((innerRootSelector) => {
    const root = document.querySelector(innerRootSelector);
    const player = document.querySelector('[data-testid="page-player"]');
    const surfaceHost = document.querySelector("[data-surface]");
    const activitySurface = document.querySelector(".sc-page-activity-surface-runtime-view");
    const flipButton = Array.from(document.querySelectorAll("button")).find((btn) =>
      /^Flip card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
    );
    const submitButton = Array.from(document.querySelectorAll("button")).find((btn) =>
      /^Submit$/i.test((btn.textContent ?? "").trim()),
    );
    const radios = Array.from(document.querySelectorAll('input[type="radio"]'));
    const rectInfo = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    };
    const playerStyle = player ? getComputedStyle(player) : null;
    return {
      innerRootHeight: root ? Math.ceil(root.getBoundingClientRect().height) : 0,
      docClientWidth: document.documentElement.clientWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientHeight: document.documentElement.clientHeight,
      docScrollHeight: document.documentElement.scrollHeight,
      runtimePlayer: player?.getAttribute("data-runtime-player") ?? null,
      pagePresentation: player?.getAttribute("data-page-presentation") ?? null,
      playerMinHeight: playerStyle?.minHeight ?? null,
      playerContentMaxWidth:
        playerStyle?.getPropertyValue("--sc-page-player-content-max-width").trim() ?? null,
      surfaceVariant: surfaceHost?.getAttribute("data-surface-variant") ?? null,
      hasActivitySurfaceView: activitySurface !== null,
      navCount: document.querySelectorAll("nav").length,
      hasSlideshowControls: document.querySelector('[data-testid="slideshow-controls"]') !== null,
      hasAuthoringEntry:
        document.querySelector('[data-testid="scaffold-authoring-entry"]') !== null,
      redundantNavLabels: Array.from(document.querySelectorAll("a, button"))
        .map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim())
        .filter((label) =>
          /Back to activity|Back to course|Next slide|Previous slide/i.test(label),
        ),
      flipRect: rectInfo(flipButton),
      submitRect: rectInfo(submitButton),
      radioCount: radios.length,
      radioRects: radios.map((radio) => rectInfo(radio.closest("label") ?? radio)),
    };
  }, config.innerRootSelector);

  return { ...outer, ...inner };
}

async function readOuterElementVisibilityInHostViewport(page, frame, config, innerRectGetter) {
  const outer = await page.evaluate((iframeSelector) => {
    const viewport = document.getElementById("host-constrained-viewport");
    const iframe = document.querySelector(iframeSelector);
    if (!viewport || !iframe) throw new Error("Host viewport or iframe missing.");
    const vp = viewport.getBoundingClientRect();
    const fr = iframe.getBoundingClientRect();
    return {
      scrollTop: viewport.scrollTop,
      scrollHeight: viewport.scrollHeight,
      clientHeight: viewport.clientHeight,
      viewportRect: {
        left: vp.left,
        right: vp.right,
        top: vp.top,
        bottom: vp.bottom,
        width: vp.width,
        height: vp.height,
      },
      iframeRect: {
        left: fr.left,
        right: fr.right,
        top: fr.top,
        bottom: fr.bottom,
        width: fr.width,
        height: fr.height,
      },
    };
  }, config.iframeSelector);

  const innerRect = await frame.evaluate(innerRectGetter);
  if (!innerRect) {
    return { ...outer, targetOuterRect: null, fullyVisible: false, center: null };
  }

  const targetOuterRect = {
    left: outer.iframeRect.left + innerRect.left,
    right: outer.iframeRect.left + innerRect.right,
    top: outer.iframeRect.top + innerRect.top,
    bottom: outer.iframeRect.top + innerRect.bottom,
    width: innerRect.width,
    height: innerRect.height,
  };
  const vp = outer.viewportRect;
  const fullyVisible =
    targetOuterRect.width > 0 &&
    targetOuterRect.height > 0 &&
    targetOuterRect.left >= vp.left - 1 &&
    targetOuterRect.right <= vp.right + 1 &&
    targetOuterRect.top >= vp.top - 1 &&
    targetOuterRect.bottom <= vp.bottom + 1;

  return {
    ...outer,
    targetOuterRect,
    fullyVisible,
    center: {
      x: targetOuterRect.left + targetOuterRect.width / 2,
      y: targetOuterRect.top + targetOuterRect.height / 2,
    },
  };
}

async function wheelScrollFromIframeUntilVisible(
  page,
  frame,
  config,
  innerRectGetter,
  { deltaY = 120, maxSteps = 25 },
) {
  let state = await readOuterElementVisibilityInHostViewport(page, frame, config, innerRectGetter);

  for (let step = 0; step < maxSteps && !state.fullyVisible; step += 1) {
    const visibleLeft = Math.max(state.viewportRect.left, state.iframeRect.left);
    const visibleRight = Math.min(state.viewportRect.right, state.iframeRect.right);
    const visibleTop = Math.max(state.viewportRect.top, state.iframeRect.top);
    const visibleBottom = Math.min(state.viewportRect.bottom, state.iframeRect.bottom);
    const pointerX = (visibleLeft + visibleRight) / 2;
    const pointerY = (visibleTop + visibleBottom) / 2;

    const prevScrollTop = state.scrollTop;
    await page.mouse.move(pointerX, pointerY);
    await page.mouse.wheel(0, deltaY);
    const progressTimeoutMs = 1_000;
    const deadline = performance.now() + progressTimeoutMs;
    for (;;) {
      state = await readOuterElementVisibilityInHostViewport(page, frame, config, innerRectGetter);
      if (state.fullyVisible) return state;
      const scrollLimit = deltaY > 0 ? state.scrollHeight - state.clientHeight : 0;
      if (Math.abs(state.scrollTop - scrollLimit) <= 1) return state;
      if (state.scrollTop !== prevScrollTop) break;
      if (performance.now() >= deadline) {
        throw new Error(
          `[${config.adapter}] Wheel step ${step + 1} made no scroll progress after ${progressTimeoutMs}ms from scrollTop=${prevScrollTop} (${JSON.stringify(state)}).`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }

  return state;
}

function assertCleanGeometryAfterSubmit(metrics, { width, adapter, stageLabel }) {
  assert.equal(
    metrics.iframeMinHeightStyle,
    "0px",
    `[${adapter} @ ${stageLabel}] Expected iframe min-height 0px after submit`,
  );
  assert.ok(
    Math.abs(metrics.iframeRectHeight - metrics.innerRootHeight) <= 4,
    `[${adapter} @ ${stageLabel}] Expected iframe height (${metrics.iframeRectHeight}) to track inner root height (${metrics.innerRootHeight}) after submit`,
  );
  assert.ok(
    metrics.docScrollHeight <= metrics.docClientHeight + 2,
    `[${adapter} @ ${stageLabel}] Expected no double-scroll trap inside iframe after submit (${metrics.docScrollHeight} > ${metrics.docClientHeight})`,
  );
  assert.ok(
    metrics.viewportScrollWidth <= metrics.viewportClientWidth + 1,
    `[${adapter} @ ${stageLabel}] Outer host viewport overflowed horizontally at ${width}px after submit (${metrics.viewportScrollWidth} > ${metrics.viewportClientWidth})`,
  );
  assert.ok(
    metrics.docScrollWidth <= metrics.docClientWidth + 1,
    `[${adapter} @ ${stageLabel}] Inner iframe overflowed horizontally at ${width}px after submit (${metrics.docScrollWidth} > ${metrics.docClientWidth})`,
  );
}

async function assertNoPrivateExposure(
  page,
  frame,
  store,
  stageLabel,
  { expectedPayloadLabels = [] } = {},
) {
  assert.ok(
    store.sentPayloads.length > 0,
    `[${store.adapterName} @ ${stageLabel}] Expected non-empty recorded host payloads before verifying private exposure.`,
  );
  for (const payload of store.sentPayloads) {
    assert.equal(
      typeof payload.label === "string" && payload.label.length > 0,
      true,
      `[${store.adapterName} @ ${stageLabel}] Recorded payload label must be non-empty.`,
    );
    assert.equal(
      typeof payload.serialized === "string" && payload.serialized.length > 2,
      true,
      `[${store.adapterName} @ ${stageLabel}] Recorded payload ${payload.label} serialized body must be non-empty.`,
    );
  }
  for (const expectedLabel of expectedPayloadLabels) {
    assert.equal(
      store.sentPayloads.some((payload) => payload.label === expectedLabel),
      true,
      `[${store.adapterName} @ ${stageLabel}] Expected recorded payload with label "${expectedLabel}".`,
    );
  }

  const outerHtml = await page.evaluate(() => document.documentElement.innerHTML);
  const innerHtml = await frame.evaluate(() => document.documentElement.innerHTML);
  const innerText = await frame.evaluate(() => document.body.innerText);

  for (const token of PRIVATE_CONTENT_LEAK_TOKENS) {
    assert.equal(
      outerHtml.includes(token),
      false,
      `[${store.adapterName} @ ${stageLabel}] outer DOM leaked private token: ${token}`,
    );
    assert.equal(
      innerHtml.includes(token),
      false,
      `[${store.adapterName} @ ${stageLabel}] inner iframe DOM leaked private token: ${token}`,
    );
    assert.equal(
      innerText.includes(token),
      false,
      `[${store.adapterName} @ ${stageLabel}] inner iframe text leaked private token: ${token}`,
    );
  }

  for (const pattern of HOST_SECRET_LEAK_PATTERNS) {
    assert.equal(
      pattern.test(outerHtml),
      false,
      `[${store.adapterName} @ ${stageLabel}] outer DOM leaked host secret matching ${pattern}`,
    );
    assert.equal(
      pattern.test(innerHtml),
      false,
      `[${store.adapterName} @ ${stageLabel}] inner iframe DOM leaked host secret matching ${pattern}`,
    );
    assert.equal(
      pattern.test(innerText),
      false,
      `[${store.adapterName} @ ${stageLabel}] inner iframe text leaked host secret matching ${pattern}`,
    );
  }

  for (const payload of store.sentPayloads) {
    for (const token of PRIVATE_CONTENT_LEAK_TOKENS) {
      assert.equal(
        payload.serialized.includes(token),
        false,
        `[${store.adapterName} @ ${stageLabel}] host payload ${payload.label} leaked private token: ${token}`,
      );
    }
  }
}

async function readActiveFocusState(frame, blockSelector) {
  return frame.evaluate((selector) => {
    const active = document.activeElement;
    const block = document.querySelector(selector);
    const alert = block?.querySelector('[role="alert"]') ?? null;
    const isBodyOrDocument =
      !active || active === document.body || active === document.documentElement;
    return {
      tagName: active?.tagName?.toLowerCase() ?? null,
      role: active?.getAttribute("role") ?? null,
      ariaLabel: active?.getAttribute("aria-label") ?? null,
      text: (active?.textContent ?? "").trim().slice(0, 80),
      isBodyOrDocument,
      isInsideBlock: Boolean(active && block && block.contains(active)),
      isOnAlert: Boolean(active && alert && (active === alert || alert.contains(active))),
    };
  }, blockSelector);
}

function assertMeaningfulFocusAfterFailure(focusState, { adapter, stageLabel }) {
  assert.equal(
    focusState.isOnAlert,
    false,
    `[${adapter} @ ${stageLabel}] Focus must not be hijacked onto the error alert (active=${JSON.stringify(focusState)}).`,
  );
  assert.equal(
    focusState.isBodyOrDocument,
    false,
    `[${adapter} @ ${stageLabel}] Focus dropped to document.body/documentElement after failure instead of remaining on a meaningful control (active=${JSON.stringify(focusState)}).`,
  );
  assert.equal(
    focusState.isInsideBlock,
    true,
    `[${adapter} @ ${stageLabel}] Expected focus to stay on a meaningful control inside the failing block (active=${JSON.stringify(focusState)}).`,
  );
}

async function keyboardNavigateUntilFocused(
  page,
  frame,
  matcherFn,
  { direction = "forward", maxSteps = 45, description },
) {
  const key = direction === "backward" ? "Shift+Tab" : "Tab";
  for (let step = 0; step < maxSteps; step += 1) {
    const matched = await frame.evaluate(matcherFn);
    if (matched) return step;
    await page.keyboard.press(key);
  }
  const activeSummary = await frame.evaluate(() => {
    const el = document.activeElement;
    if (!el) return "null";
    return `<${el.tagName.toLowerCase()} role=${el.getAttribute("role")} aria-label=${JSON.stringify(el.getAttribute("aria-label"))} text=${JSON.stringify((el.textContent ?? "").trim().slice(0, 60))}>`;
  });
  throw new Error(
    `Did not reach ${description} within ${maxSteps} ${key} presses (activeElement=${activeSummary}).`,
  );
}

await describe("Harness cleanup, timestamp monotonicity, host envelopes, and diagnostics", async () => {
  await it("resolves pending and already-consumed gates on reset() and close() and closes keep-alive sockets promptly", async () => {
    const isolatedHarness = await startLmsLearnerBundleHarness();
    try {
      // 1. reset() resolves both an already-consumed in-flight gate and a queued gate.
      const consumedGate = isolatedHarness.moodle.deferNextActivitySave();
      const queuedGate = isolatedHarness.moodle.deferNextActivitySave();

      const inFlightMoodleSave = fetch(
        `${isolatedHarness.origin}/api/moodle/ajax?learner=reset-u`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            methodName: "mod_scaffold_save_learner_activity",
            args: {
              cmid: MOODLE_CMID,
              artifactid: MOODLE_ARTIFACT_ID,
              blockid: ACTIVITY_FIXTURE_IDS.flashcard,
              recordjson: JSON.stringify({
                activityKind: "flashcard",
                data: { flipped: {}, mastery: {} },
                completed: false,
              }),
            },
          }),
        },
      );

      const consumedRequest = await consumedGate.called;
      assert.equal(consumedRequest.blockId, ACTIVITY_FIXTURE_IDS.flashcard);

      isolatedHarness.moodle.reset();

      const moodleAbortResponse = await inFlightMoodleSave;
      assert.equal(moodleAbortResponse.status, 503);
      assert.equal(await queuedGate.called, null);
      assert.equal(isolatedHarness.moodle.learnerActivityByUser.size, 0);

      // 2. close() resolves an already-consumed XBlock gate and terminates idle keep-alive sockets promptly.
      const initKeepAlive = await fetch(
        `${isolatedHarness.origin}/api/xblock/student-init?learner=close-u`,
        { headers: { Connection: "keep-alive" } },
      );
      assert.equal(initKeepAlive.status, 200);
      await initKeepAlive.json();

      const closeConsumedGate = isolatedHarness.xblock.deferNextActivitySave();
      const closeQueuedGate = isolatedHarness.xblock.deferNextAssessmentSubmit();

      const inFlightXBlockSave = fetch(
        `${isolatedHarness.origin}/api/xblock/handler/save_learner_activity?learner=close-u`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": SIMULATED_XBLOCK_CSRF_TOKEN,
            Connection: "keep-alive",
          },
          body: JSON.stringify({
            protocolVersion: XBLOCK_PROTOCOL_VERSION,
            artifactId: XBLOCK_ARTIFACT_ID,
            blockId: ACTIVITY_FIXTURE_IDS.flashcard,
            record: {
              activityKind: "flashcard",
              data: { flipped: {}, mastery: {} },
              completed: false,
            },
          }),
        },
      ).catch((error) => ({ aborted: true, error }));

      const closeConsumedReq = await closeConsumedGate.called;
      assert.equal(closeConsumedReq.blockId, ACTIVITY_FIXTURE_IDS.flashcard);

      const closeStartedAt = Date.now();
      await isolatedHarness.close();
      const closeDurationMs = Date.now() - closeStartedAt;
      assert.ok(
        closeDurationMs < 2_000,
        `Expected harness.close() with consumed gate and keep-alive connection to finish promptly, took ${closeDurationMs}ms`,
      );

      assert.equal(await closeQueuedGate.called, null);
      const settledInFlight = await inFlightXBlockSave;
      if (settledInFlight instanceof Response) {
        assert.equal(settledInFlight.status, 503);
      } else {
        assert.equal(settledInFlight.aborted, true);
      }
    } finally {
      await isolatedHarness.close();
    }
  });

  await it("generates strictly increasing valid ISO timestamps beyond 60 saves without :60Z rollover", async () => {
    const isolatedHarness = await startLmsLearnerBundleHarness();
    try {
      const timestamps = [];
      for (let i = 0; i < 65; i += 1) {
        const saved = isolatedHarness.moodle.commitLearnerActivity(
          "rollover-learner",
          ACTIVITY_FIXTURE_IDS.flashcard,
          {
            activityKind: "flashcard",
            data: { flipped: {}, mastery: {} },
            completed: false,
          },
        );
        timestamps.push(saved.updatedAt);
      }

      assert.equal(timestamps[0], "2026-12-27T19:00:00.000Z");
      assert.equal(timestamps[59], "2026-12-27T19:00:59.000Z");
      assert.equal(timestamps[60], "2026-12-27T19:01:00.000Z");
      assert.equal(timestamps[64], "2026-12-27T19:01:04.000Z");

      for (let i = 0; i < timestamps.length; i += 1) {
        const parsed = Date.parse(timestamps[i]);
        assert.equal(
          Number.isFinite(parsed),
          true,
          `Invalid ISO timestamp at index ${i}: ${timestamps[i]}`,
        );
        if (i > 0) {
          assert.ok(
            parsed > Date.parse(timestamps[i - 1]),
            `Expected strictly increasing timestamp at index ${i}`,
          );
        }
      }
    } finally {
      await isolatedHarness.close();
    }
  });

  await it("aligns Moodle and XBlock host response envelopes and validates request identities and attempts", async () => {
    const isolatedHarness = await startLmsLearnerBundleHarness();
    try {
      // Moodle: reject wrong cmid
      const badCmidRes = await fetch(`${isolatedHarness.origin}/api/moodle/ajax?learner=val-u`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          methodName: "mod_scaffold_load_learner_activity",
          args: { cmid: MOODLE_CMID + 1, artifactid: MOODLE_ARTIFACT_ID },
        }),
      });
      const badCmidBody = await badCmidRes.json();
      assert.equal(badCmidBody.ok, false);
      assert.equal(badCmidBody.moodleError?.errorcode, "invalidparameter");

      // Moodle: submit_assessment includes gradePublicationJson and converges stale expectedAttemptNumber
      const moodleSubmit1Res = await fetch(
        `${isolatedHarness.origin}/api/moodle/ajax?learner=val-u`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            methodName: "mod_scaffold_submit_assessment",
            args: {
              cmid: MOODLE_CMID,
              problemid: `artifact:${MOODLE_ARTIFACT_ID}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
              targetid: ACTIVITY_FIXTURE_IDS.mcq,
              interactionkind: "single-select",
              responsejson: JSON.stringify({
                kind: "single-select",
                optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
              }),
              expectedattemptnumber: 0,
            },
          }),
        },
      );
      const moodleSubmit1 = await moodleSubmit1Res.json();
      assert.equal(moodleSubmit1.ok, true);
      assert.deepEqual(JSON.parse(moodleSubmit1.result.gradePublicationJson), {
        status: "published",
      });

      const moodleStaleRes = await fetch(
        `${isolatedHarness.origin}/api/moodle/ajax?learner=val-u`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            methodName: "mod_scaffold_submit_assessment",
            args: {
              cmid: MOODLE_CMID,
              problemid: `artifact:${MOODLE_ARTIFACT_ID}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
              targetid: ACTIVITY_FIXTURE_IDS.mcq,
              interactionkind: "single-select",
              responsejson: JSON.stringify({
                kind: "single-select",
                optionId: ACTIVITY_FIXTURE_CHOICE_IDS.wrong,
              }),
              expectedattemptnumber: 0,
            },
          }),
        },
      );
      const moodleStale = await moodleStaleRes.json();
      assert.equal(moodleStale.ok, true);
      assert.equal(JSON.parse(moodleStale.result.outcomeJson).problem.attemptNumber, 1);
      assert.equal(JSON.parse(moodleStale.result.gradePublicationJson), null);

      const moodleAheadRes = await fetch(
        `${isolatedHarness.origin}/api/moodle/ajax?learner=val-u`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            methodName: "mod_scaffold_submit_assessment",
            args: {
              cmid: MOODLE_CMID,
              problemid: `artifact:${MOODLE_ARTIFACT_ID}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
              targetid: ACTIVITY_FIXTURE_IDS.mcq,
              interactionkind: "single-select",
              responsejson: JSON.stringify({
                kind: "single-select",
                optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
              }),
              expectedattemptnumber: 5,
            },
          }),
        },
      );
      const moodleAhead = await moodleAheadRes.json();
      assert.equal(moodleAhead.ok, false);
      assert.equal(moodleAhead.moodleError?.errorcode, "invalidparameter");

      // XBlock: HTTP 200 success:false application error for stale artifactId on save_learner_activity
      const xblockBadArtifactRes = await fetch(
        `${isolatedHarness.origin}/api/xblock/handler/save_learner_activity?learner=val-u`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": SIMULATED_XBLOCK_CSRF_TOKEN,
          },
          body: JSON.stringify({
            protocolVersion: XBLOCK_PROTOCOL_VERSION,
            artifactId: "wrong-artifact",
            blockId: ACTIVITY_FIXTURE_IDS.flashcard,
            record: { activityKind: "flashcard", data: {}, completed: false },
          }),
        },
      );
      assert.equal(xblockBadArtifactRes.status, 200);
      const xblockBadArtifact = await xblockBadArtifactRes.json();
      assert.equal(xblockBadArtifact.success, false);
      assert.equal(xblockBadArtifact.errorCode, "stale_artifact");

      // XBlock: submit_assessment returns top-level grading fields + problem and rejects ahead attempt with HTTP 200 success:false
      const xblockSubmitRes = await fetch(
        `${isolatedHarness.origin}/api/xblock/handler/submit_assessment?learner=val-u`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": SIMULATED_XBLOCK_CSRF_TOKEN,
          },
          body: JSON.stringify({
            protocolVersion: XBLOCK_PROTOCOL_VERSION,
            problemId: `artifact:${encodeURIComponent(XBLOCK_ARTIFACT_ID)}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
            targetId: ACTIVITY_FIXTURE_IDS.mcq,
            interactionKind: "single-select",
            response: { kind: "single-select", optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct },
            expectedAttemptNumber: 0,
          }),
        },
      );
      assert.equal(xblockSubmitRes.status, 200);
      const xblockSubmit = await xblockSubmitRes.json();
      assert.equal(xblockSubmit.success, true);
      assert.equal(xblockSubmit.isCorrect, true);
      assert.equal(xblockSubmit.feedback, null);
      assert.equal(xblockSubmit.problem.attemptNumber, 1);

      const xblockAheadRes = await fetch(
        `${isolatedHarness.origin}/api/xblock/handler/submit_assessment?learner=val-u`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": SIMULATED_XBLOCK_CSRF_TOKEN,
          },
          body: JSON.stringify({
            protocolVersion: XBLOCK_PROTOCOL_VERSION,
            problemId: `artifact:${encodeURIComponent(XBLOCK_ARTIFACT_ID)}/block:${ACTIVITY_FIXTURE_IDS.mcq}`,
            targetId: ACTIVITY_FIXTURE_IDS.mcq,
            interactionKind: "single-select",
            response: { kind: "single-select", optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct },
            expectedAttemptNumber: 3,
          }),
        },
      );
      assert.equal(xblockAheadRes.status, 200);
      const xblockAhead = await xblockAheadRes.json();
      assert.equal(xblockAhead.success, false);
    } finally {
      await isolatedHarness.close();
    }
  });

  await it("reports friendly missing-build diagnostics without transient ticket wording", async () => {
    await assert.rejects(
      () =>
        computeBundleFingerprints({
          moodlePublicDir: "/nonexistent/scaffold/moodle/public",
          xblockPublicDir: "/nonexistent/scaffold/xblock/public",
        }),
      (error) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Missing prebuilt learner bundle artifact\(s\):/);
        assert.match(error.message, /moodle-ui\.js/);
        assert.match(error.message, /student-ui\.js/);
        assert.match(error.message, /verify:build/);
        assert.doesNotMatch(error.message, /RIZ-\d+/i);
        return true;
      },
    );
  });
});

await describe("Built Moodle & XBlock learner bundles in real Chromium (local simulated host bridges)", async () => {
  let harness;
  let browser;
  let beforeFingerprints;

  before(async () => {
    try {
      beforeFingerprints = await computeBundleFingerprints();
      console.log(
        "Bundle SHA-256 fingerprints BEFORE run:",
        JSON.stringify(beforeFingerprints, null, 2),
      );
      harness = await startLmsLearnerBundleHarness();
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      try {
        if (browser) {
          const launchedBrowser = browser;
          browser = undefined;
          await launchedBrowser.close();
        }
      } finally {
        if (harness) {
          const startedHarness = harness;
          harness = undefined;
          await startedHarness.close();
        }
      }
      throw error;
    }
  });

  after(async () => {
    let teardownError = null;
    try {
      if (browser) {
        const launchedBrowser = browser;
        browser = undefined;
        await launchedBrowser.close();
      }
    } catch (error) {
      teardownError = error;
    } finally {
      if (harness) {
        const startedHarness = harness;
        harness = undefined;
        try {
          await startedHarness.close();
        } catch (error) {
          teardownError ??= error;
        }
      }
    }

    if (teardownError) {
      throw teardownError;
    }

    if (beforeFingerprints) {
      const afterFingerprints = await computeBundleFingerprints();
      console.log(
        "Bundle SHA-256 fingerprints AFTER run:",
        JSON.stringify(afterFingerprints, null, 2),
      );
      assert.deepEqual(
        afterFingerprints,
        beforeFingerprints,
        "Built learner bundle hashes changed during test run (possible concurrent rebuild).",
      );
    }
  });

  for (const config of ADAPTER_CONFIGS) {
    await describe(config.label, async () => {
      await it("serves the same host HTML for different learners and viewport sizes", async () => {
        const defaultPage = await fetch(harness.urlFor(config.adapter));
        const customPage = await fetch(
          harness.urlFor(config.adapter, { width: 480, height: 640, learner: "learner-b" }),
        );
        assert.equal(defaultPage.status, 200);
        assert.equal(customPage.status, 200);
        assert.equal(await customPage.text(), await defaultPage.text());
      });

      await it("shows a generic fallback for a missing managed image and makes a fresh lookup on retry", async () => {
        const store = harness[config.adapter];
        store.reset();
        const context = await browser.newContext();
        try {
          const page = await context.newPage();
          await page.goto(harness.urlFor(config.adapter, { learner: MISSING_IMAGE_LEARNER }));

          const frame = page.frameLocator(config.iframeSelector);
          const stage = frame.locator(".sc-course-image-block__stage");
          const fallback = stage.getByRole("alert");
          const retry = stage.getByRole("button", { name: "Retry loading image" });
          const expectedRequest =
            config.adapter === "moodle"
              ? { args: { cmid: MOODLE_CMID, mediaid: MISSING_IMAGE_MEDIA_ID } }
              : {
                  payload: {
                    protocolVersion: XBLOCK_PROTOCOL_VERSION,
                    mediaId: MISSING_IMAGE_MEDIA_ID,
                    context: "runtime",
                  },
                };
          const lookups = () => store.calls.filter(({ name }) => name === config.mediaResolveName);
          const assertFallback = async () => {
            await fallback.waitFor({ state: "visible", timeout: 10_000 });
            assert.equal(await fallback.textContent(), "Image unavailable");
            assert.equal(await stage.locator("img").count(), 0);
            assert.ok(
              !(await page.locator("body").innerHTML()).includes(MISSING_IMAGE_HOST_DETAIL),
            );
            assert.ok(
              !(await frame.locator("body").innerHTML()).includes(MISSING_IMAGE_HOST_DETAIL),
            );
          };

          const expectedLookup = {
            name: config.mediaResolveName,
            learnerId: MISSING_IMAGE_LEARNER,
            ...expectedRequest,
          };
          await assertFallback();
          assert.deepEqual(lookups(), [expectedLookup]);

          const [bridgeResponse] = await Promise.all([
            page.waitForResponse(
              (candidate) =>
                candidate.request().method() === "POST" &&
                (config.adapter === "moodle"
                  ? candidate.request().postDataJSON().methodName === config.mediaResolveName
                  : new URL(candidate.url()).pathname === "/api/xblock/handler/resolve_media"),
              { timeout: 10_000 },
            ),
            retry.click({ timeout: 10_000 }),
          ]);
          assert.equal(bridgeResponse.status(), 200);
          assert.ok((await bridgeResponse.text()).includes(MISSING_IMAGE_HOST_DETAIL));
          await assertFallback();
          assert.deepEqual(lookups(), [expectedLookup, expectedLookup]);
          await frame.getByRole("button", { name: /Flip card/i }).waitFor({ state: "visible" });
          await frame
            .getByRole("button", { name: "Submit", exact: true })
            .waitFor({ state: "visible" });
        } finally {
          await context.close();
        }
      });

      await it("renders compactly in constrained height and narrow width frames, reaches Submit via real iframe wheel scroll, and keeps geometry clean after submit", async () => {
        const store = harness[config.adapter];
        store.reset();

        const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
        try {
          const page = await context.newPage();
          const pageErrors = [];
          const unexpectedHttpErrors = [];
          const failedRequests = [];
          page.on("pageerror", (error) => pageErrors.push(error.message));
          page.on("requestfailed", (req) =>
            failedRequests.push(
              `${req.method()} ${req.url()} (${req.failure()?.errorText ?? "failed"})`,
            ),
          );
          page.on("response", (res) => {
            if (res.status() >= 400) {
              unexpectedHttpErrors.push(`${res.status()} ${res.url()}`);
            }
          });

          for (const { width, height } of [
            { width: 360, height: 280 },
            { width: 320, height: 260 },
          ]) {
            const learnerId = `learner-layout-${width}x${height}`;
            await page.goto(harness.urlFor(config.adapter, { width, height, learner: learnerId }), {
              waitUntil: "networkidle",
            });
            const frame = await waitForMountedActivityFrame(page, config);
            const metrics = await readFrameGeometry(page, frame, config);

            // Compact page-activity presentation with real CSS loaded.
            assert.equal(metrics.runtimePlayer, "page");
            assert.equal(metrics.pagePresentation, "compact");
            assert.equal(metrics.surfaceVariant, "page-activity");
            assert.equal(metrics.hasActivitySurfaceView, true);
            assert.equal(metrics.playerMinHeight, "0px");
            assert.equal(metrics.playerContentMaxWidth, "44rem");

            // Constrained height: iframe sizes cleanly to document height with min-height: 0px,
            // while outer constrained host viewport stays bounded and scrolls to reach MCQ at bottom.
            assert.equal(metrics.iframeMinHeightStyle, "0px");
            assert.ok(
              metrics.viewportClientHeight <= height,
              `Expected constrained viewport height <= ${height}px, got ${metrics.viewportClientHeight}px`,
            );
            assert.ok(
              metrics.viewportScrollHeight > metrics.viewportClientHeight,
              `Expected outer constrained viewport to scroll for Flashcards+MCQ (${metrics.viewportScrollHeight} <= ${metrics.viewportClientHeight})`,
            );
            assert.ok(
              Math.abs(metrics.iframeRectHeight - metrics.innerRootHeight) <= 4,
              `Expected iframe height (${metrics.iframeRectHeight}) to track inner root height (${metrics.innerRootHeight})`,
            );
            assert.ok(
              metrics.docScrollHeight <= metrics.docClientHeight + 2,
              `Expected no double-scroll trap inside iframe (${metrics.docScrollHeight} > ${metrics.docClientHeight})`,
            );

            // Narrow width: zero horizontal overflow in outer host viewport and inner iframe.
            assert.ok(
              metrics.viewportScrollWidth <= metrics.viewportClientWidth + 1,
              `Outer host viewport overflowed horizontally at ${width}px (${metrics.viewportScrollWidth} > ${metrics.viewportClientWidth})`,
            );
            assert.ok(
              metrics.docScrollWidth <= metrics.docClientWidth + 1,
              `Inner iframe overflowed horizontally at ${width}px (${metrics.docScrollWidth} > ${metrics.docClientWidth})`,
            );

            // Key interactive controls remain within narrow frame horizontal bounds.
            assert.ok(
              metrics.flipRect && metrics.flipRect.width > 0 && metrics.flipRect.height > 0,
            );
            assert.ok(
              metrics.flipRect.left >= -1 && metrics.flipRect.right <= metrics.docClientWidth + 1,
              `Flip button clipped horizontally at ${width}px: ${JSON.stringify(metrics.flipRect)} vs ${metrics.docClientWidth}`,
            );
            assert.ok(
              metrics.submitRect && metrics.submitRect.width > 0 && metrics.submitRect.height > 0,
            );
            assert.ok(
              metrics.submitRect.left >= -1 &&
                metrics.submitRect.right <= metrics.docClientWidth + 1,
              `Submit button clipped horizontally at ${width}px: ${JSON.stringify(metrics.submitRect)} vs ${metrics.docClientWidth}`,
            );
            assert.equal(metrics.radioCount, 2);
            for (const radioRect of metrics.radioRects) {
              assert.ok(radioRect && radioRect.width > 0 && radioRect.height > 0);
              assert.ok(
                radioRect.left >= -1 && radioRect.right <= metrics.docClientWidth + 1,
                `MCQ radio choice clipped horizontally at ${width}px: ${JSON.stringify(radioRect)} vs ${metrics.docClientWidth}`,
              );
            }

            // No redundant navigation or authoring chrome inside embedded learner frame.
            assert.equal(metrics.navCount, 0);
            assert.equal(metrics.hasSlideshowControls, false);
            assert.equal(metrics.hasAuthoringEntry, false);
            assert.deepEqual(metrics.redundantNavLabels, []);

            // Prove real wheel scroll from inside the iframe reaches the first MCQ choice and Submit button
            // fully visible inside the constrained host viewport and genuinely clickable.
            const getFirstRadioRect = () => {
              const radio = document.querySelector('input[type="radio"]');
              const target = radio?.closest("label") ?? radio;
              if (!target) return null;
              const r = target.getBoundingClientRect();
              return {
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                width: r.width,
                height: r.height,
              };
            };
            const getSubmitRect = () => {
              const button = Array.from(document.querySelectorAll("button")).find((btn) =>
                /^Submit$/i.test((btn.textContent ?? "").trim()),
              );
              if (!button) return null;
              const r = button.getBoundingClientRect();
              return {
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                width: r.width,
                height: r.height,
              };
            };

            const initialSubmitState = await readOuterElementVisibilityInHostViewport(
              page,
              frame,
              config,
              getSubmitRect,
            );
            assert.equal(
              initialSubmitState.scrollTop,
              0,
              `Expected constrained host viewport to start at scrollTop=0 at ${width}x${height}`,
            );
            assert.equal(
              initialSubmitState.fullyVisible,
              false,
              `Expected Submit button to start below the constrained host viewport fold at ${width}x${height}`,
            );

            const radioAfterWheel = await wheelScrollFromIframeUntilVisible(
              page,
              frame,
              config,
              getFirstRadioRect,
              { deltaY: 120, maxSteps: 25 },
            );
            assert.ok(
              radioAfterWheel.scrollTop > 0,
              `[${config.adapter} @ ${width}x${height}] Real wheel scrolling from inside the iframe did not scroll #host-constrained-viewport (scrollTop stayed 0).`,
            );
            assert.equal(
              radioAfterWheel.fullyVisible,
              true,
              `[${config.adapter} @ ${width}x${height}] Real wheel scrolling from iframe did not bring MCQ choice fully inside constrained host viewport (${JSON.stringify(radioAfterWheel)}).`,
            );

            // Real pointer click on the visible MCQ radio choice (no forced/programmatic scroll).
            await page.mouse.click(radioAfterWheel.center.x, radioAfterWheel.center.y);
            await waitForCondition(
              async () =>
                frame.locator(".sc-course-assessment-shell").getByRole("radio").nth(0).isChecked(),
              {
                description: `${config.adapter} radio selection via real click at ${width}x${height}`,
              },
            );

            // Continue real wheel scrolling from inside the iframe until Submit is fully visible.
            const submitAfterWheel = await wheelScrollFromIframeUntilVisible(
              page,
              frame,
              config,
              getSubmitRect,
              { deltaY: 120, maxSteps: 25 },
            );
            assert.equal(
              submitAfterWheel.fullyVisible,
              true,
              `[${config.adapter} @ ${width}x${height}] Real wheel scrolling from iframe did not bring MCQ Submit button fully visible inside constrained host viewport (${JSON.stringify(submitAfterWheel)}).`,
            );

            const submitButton = frame
              .locator(".sc-course-assessment-shell")
              .getByRole("button", { name: /^Submit$/i });
            assert.equal(
              await submitButton.isDisabled(),
              false,
              `Expected Submit button to be enabled after selecting radio choice at ${width}x${height}`,
            );

            // Click Submit at its real outer visible coordinates to prove it is genuinely clickable.
            await page.mouse.click(submitAfterWheel.center.x, submitAfterWheel.center.y);
            await frame
              .locator('.sc-course-assessment-shell [data-assessment-submission-status="correct"]')
              .waitFor({ state: "visible", timeout: 10_000 });

            // Wait for iframe height sync and recheck horizontal overflow & double scroll after submit.
            await waitForCondition(
              async () => {
                const postMetrics = await readFrameGeometry(page, frame, config);
                return Math.abs(postMetrics.iframeRectHeight - postMetrics.innerRootHeight) <= 4;
              },
              {
                description: `${config.adapter} post-submit iframe height sync at ${width}x${height}`,
              },
            );
            const postSubmitMetrics = await readFrameGeometry(page, frame, config);
            assertCleanGeometryAfterSubmit(postSubmitMetrics, {
              width,
              adapter: config.adapter,
              stageLabel: `layout-${width}x${height}-after-submit`,
            });

            await assertNoPrivateExposure(page, frame, store, `layout-${width}x${height}`, {
              expectedPayloadLabels: [config.initPayloadLabel, config.submitMethodName],
            });
          }

          assert.deepEqual(pageErrors, [], `Unexpected pageerror(s): ${pageErrors.join("; ")}`);
          assert.deepEqual(
            failedRequests,
            [],
            `Unexpected failed network request(s): ${failedRequests.join("; ")}`,
          );
          assert.deepEqual(
            unexpectedHttpErrors,
            [],
            `Unexpected HTTP >=400 response(s): ${unexpectedHttpErrors.join("; ")}`,
          );
        } finally {
          await context.close();
        }
      });

      await it("supports keyboard reachability and focus, recovers Flashcards progress and MCQ attempts across host failure/retry, resumes on remount, isolates learners, and withholds private data", async () => {
        const store = harness[config.adapter];
        store.reset();

        const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
        try {
          const page = await context.newPage();
          const pageErrors = [];
          const unexpectedHttpErrors = [];
          const failedRequests = [];
          page.on("pageerror", (error) => pageErrors.push(error.message));
          page.on("requestfailed", (req) =>
            failedRequests.push(
              `${req.method()} ${req.url()} (${req.failure()?.errorText ?? "failed"})`,
            ),
          );
          let observedInjectedHttp500Count = 0;
          page.on("response", (res) => {
            if (
              config.adapter === "xblock" &&
              res.status() === 500 &&
              res.url().includes("/api/xblock/handler/save_learner_activity")
            ) {
              observedInjectedHttp500Count += 1;
              return;
            }
            if (res.status() >= 400) {
              unexpectedHttpErrors.push(`${res.status()} ${res.url()}`);
            }
          });

          await page.goto(
            harness.urlFor(config.adapter, { width: 360, height: 280, learner: "learner-a" }),
            { waitUntil: "networkidle" },
          );
          let frame = await waitForMountedActivityFrame(page, config);
          await assertNoPrivateExposure(page, frame, store, "initial-mount", {
            expectedPayloadLabels: [config.initPayloadLabel],
          });

          // Wait for initial Flashcards bootstrap save to settle so deferred failure gates target learner actions.
          await waitForCondition(
            () =>
              Boolean(
                store.learnerActivityByUser.get("learner-a")?.activities[
                  ACTIVITY_FIXTURE_IDS.flashcard
                ]?.updatedAt,
              ),
            { description: `${config.adapter} initial flashcard bootstrap save` },
          );

          const card1Id = ACTIVITY_FIXTURE_CARD_IDS[0];
          const card2Id = ACTIVITY_FIXTURE_CARD_IDS[1];

          // 1. Keyboard reachability & focus: Tab into the iframe to reach Flip card button, then activate via keyboard.
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                /^Flip card/i.test(el.getAttribute("aria-label") ?? el.textContent ?? "")
              );
            },
            { direction: "forward", description: "Flashcard Flip card button via Tab" },
          );

          // Inject Flashcards save failure #1 with sensitive host details.
          // For XBlock this is an HTTP 200 { success: false, errorCode } application error.
          const saveCountBeforeFail1 = store.countCalls(config.saveMethodName);
          const failedFlipSave = store.deferNextActivitySave();
          await page.keyboard.press("Enter");
          const flipRequest = await failedFlipSave.called;
          assert.equal(flipRequest.artifactId, config.artifactId);
          assert.equal(flipRequest.blockId, ACTIVITY_FIXTURE_IDS.flashcard);
          assert.deepEqual(flipRequest.record.data.flipped, { [card1Id]: true });
          assert.equal(store.countCalls(config.saveMethodName), saveCountBeforeFail1 + 1);

          failedFlipSave.fail(config.saveFailure1);

          const flashcardBlock = frame.locator(".sc-course-flashcard-block");
          const mcqBlock = frame.locator(".sc-course-assessment-shell");
          const flashcardAlert = flashcardBlock.getByRole("alert");
          await flashcardAlert.waitFor({ state: "visible", timeout: 10_000 });
          const alertText1 = (await flashcardAlert.textContent()) ?? "";
          assert.match(alertText1, /couldn’t save your progress/i);
          assert.equal(await mcqBlock.getByRole("alert").count(), 0);

          // Focus must remain on a meaningful control inside the flashcard block (neither alert nor document.body).
          const focusAfterFlipFailure = await readActiveFocusState(
            frame,
            ".sc-course-flashcard-block",
          );
          assertMeaningfulFocusAfterFailure(focusAfterFlipFailure, {
            adapter: config.adapter,
            stageLabel: "after-flashcard-flip-failure",
          });
          await flashcardBlock.getByRole("group", { name: "Card, back showing" }).waitFor({
            state: "visible",
          });
          assert.deepEqual(
            store.learnerActivityByUser.get("learner-a")?.activities[ACTIVITY_FIXTURE_IDS.flashcard]
              ?.data?.flipped ?? {},
            {},
          );
          await assertNoPrivateExposure(page, frame, store, "after-flashcard-flip-failure", {
            expectedPayloadLabels: [config.initPayloadLabel, config.saveMethodName],
          });

          // 2. Continue via keyboard to "Mark as got it" while saves still fail (HTTP 500 transport failure for XBlock),
          // then recover via real keyboard navigation to "Retry save".
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                /Mark as got it/i.test(el.getAttribute("aria-label") ?? el.textContent ?? "")
              );
            },
            { direction: "forward", description: "Flashcard Mark as got it button via Tab" },
          );

          const failedRateSave = store.deferNextActivitySave();
          await page.keyboard.press("Enter");
          const rateRequest = await failedRateSave.called;
          assert.deepEqual(rateRequest.record.data.mastery, { [card1Id]: "gotIt" });
          await flashcardBlock.getByText(/saving progress/i).waitFor({ state: "visible" });
          failedRateSave.fail(config.saveFailure2);

          await flashcardBlock.getByRole("alert").waitFor({ state: "visible" });
          const retrySaveButton = flashcardBlock.getByRole("button", { name: "Retry save" });
          await retrySaveButton.waitFor({ state: "visible" });
          await flashcardBlock.getByText("1 of 3 mastered", { exact: true }).waitFor({
            state: "visible",
          });

          // Verify meaningful focus after rate failure (not body, not alert).
          const focusAfterRateFailure = await readActiveFocusState(
            frame,
            ".sc-course-flashcard-block",
          );
          assertMeaningfulFocusAfterFailure(focusAfterRateFailure, {
            adapter: config.adapter,
            stageLabel: "after-flashcard-rate-failure",
          });
          assert.deepEqual(
            store.learnerActivityByUser.get("learner-a")?.activities[ACTIVITY_FIXTURE_IDS.flashcard]
              ?.data?.mastery ?? {},
            {},
          );
          await assertNoPrivateExposure(page, frame, store, "after-flashcard-rate-failure", {
            expectedPayloadLabels: [config.initPayloadLabel, config.saveMethodName],
          });

          // Reach "Retry save" via real keyboard Tab navigation (no .focus() bypass) and commit.
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-flashcard-block")) &&
                /^Retry save$/i.test((el.textContent ?? "").trim())
              );
            },
            { direction: "forward", description: "Flashcard Retry save button via Tab" },
          );

          const saveCountBeforeRetry = store.countCalls(config.saveMethodName);
          const retrySaveGate = store.deferNextActivitySave();
          await page.keyboard.press("Enter");
          const retryRequest = await retrySaveGate.called;
          assert.equal(retryRequest.artifactId, config.artifactId);
          assert.equal(retryRequest.blockId, ACTIVITY_FIXTURE_IDS.flashcard);
          assert.deepEqual(retryRequest.record.data.mastery, { [card1Id]: "gotIt" });
          assert.equal(retryRequest.record.data.currentCardId, card2Id);
          assert.equal(retryRequest.record.completed, false);
          assert.equal(store.countCalls(config.saveMethodName), saveCountBeforeRetry + 1);

          await flashcardBlock.getByText(/saving progress/i).waitFor({ state: "visible" });
          retrySaveGate.commit();

          await waitForCondition(
            async () =>
              (await flashcardBlock.getByRole("alert").count()) === 0 &&
              (await flashcardBlock.getByRole("button", { name: "Retry save" }).count()) === 0 &&
              (await flashcardBlock.getByText(/saving progress/i).count()) === 0,
            { description: `${config.adapter} flashcard retry save completion` },
          );
          assert.deepEqual(
            store.learnerActivityByUser.get("learner-a")?.activities[ACTIVITY_FIXTURE_IDS.flashcard]
              ?.data?.mastery,
            { [card1Id]: "gotIt" },
          );

          // Reach Card 2's Flip card button via real keyboard navigation (no .focus() bypass) and flip via Enter.
          const focusAfterRetryCommit = await readActiveFocusState(
            frame,
            ".sc-course-flashcard-block",
          );
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-flashcard-block")) &&
                /^Flip card/i.test(el.getAttribute("aria-label") ?? el.textContent ?? "")
              );
            },
            {
              direction: focusAfterRetryCommit.isBodyOrDocument ? "forward" : "backward",
              description: "Flashcard Card 2 Flip card button via keyboard",
            },
          );

          const saveCountBeforeCard2Flip = store.countCalls(config.saveMethodName);
          await page.keyboard.press("Enter");
          await waitForCondition(
            () =>
              store.learnerActivityByUser.get("learner-a")?.activities[
                ACTIVITY_FIXTURE_IDS.flashcard
              ]?.data?.flipped?.[card2Id] === true,
            { description: `${config.adapter} post-recovery card 2 flip save` },
          );
          assert.equal(store.countCalls(config.saveMethodName), saveCountBeforeCard2Flip + 1);
          assert.equal(await flashcardBlock.getByRole("alert").count(), 0);

          // 3. Keyboard reachability & focus from Flashcards into MCQ choices + Submit inside constrained frame.
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLInputElement &&
                el.type === "radio" &&
                Boolean(el.closest(".sc-course-assessment-shell"))
              );
            },
            { direction: "forward", description: "MCQ radio choice via Tab" },
          );

          // Select the first (correct) MCQ option via keyboard Space.
          await page.keyboard.press("Space");
          const correctRadio = mcqBlock.getByRole("radio").nth(0);
          assert.equal(await correctRadio.isChecked(), true);

          // Tab to Submit button inside MCQ block.
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-assessment-shell")) &&
                /^Submit$/i.test((el.textContent ?? "").trim())
              );
            },
            { direction: "forward", description: "MCQ Submit button via Tab" },
          );

          // Inject MCQ submission failure with sensitive host details.
          const submitCountBeforeFail = store.countCalls(config.submitMethodName);
          assert.equal(submitCountBeforeFail, 0);
          const failedSubmitGate = store.deferNextAssessmentSubmit();
          await page.keyboard.press("Enter");
          const failedSubmitReq = await failedSubmitGate.called;
          assert.equal(failedSubmitReq.learnerId, "learner-a");
          assert.equal(failedSubmitReq.problemId, config.problemId);
          assert.equal(failedSubmitReq.targetId, ACTIVITY_FIXTURE_IDS.mcq);
          assert.equal(failedSubmitReq.interactionKind, "single-select");
          assert.deepEqual(failedSubmitReq.response, {
            kind: "single-select",
            optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
          });
          assert.equal(failedSubmitReq.expectedAttemptNumber, 0);

          const submitButton = mcqBlock.getByRole("button", { name: /^Submit$/i });
          await waitForCondition(
            async () =>
              (await submitButton.isDisabled()) &&
              (await mcqBlock.getByText(/submitting answer/i).isVisible()),
            { description: `${config.adapter} MCQ pending state` },
          );

          // Attempting click while disabled must not issue a duplicate submit request.
          await submitButton.click({ force: true });
          assert.equal(store.countCalls(config.submitMethodName), submitCountBeforeFail + 1);

          failedSubmitGate.fail(config.submitFailure);

          const mcqAlert = mcqBlock.getByRole("alert");
          await mcqAlert.waitFor({ state: "visible", timeout: 10_000 });
          const mcqAlertText = (await mcqAlert.textContent()) ?? "";
          assert.match(mcqAlertText, /couldn’t submit your answer/i);
          assert.equal(await flashcardBlock.getByRole("alert").count(), 0);

          // Selected answer stays checked, Submit re-enables, and server recorded 0 attempts.
          assert.equal(await correctRadio.isChecked(), true);
          await waitForCondition(async () => !(await submitButton.isDisabled()), {
            description: `${config.adapter} MCQ Submit re-enabled after failure`,
          });
          assert.equal(
            store.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq],
            undefined,
          );
          assert.equal(await mcqBlock.locator("[data-assessment-submission-status]").count(), 0);

          // Verify meaningful focus after MCQ submit failure (must not fall back to document.body or steal focus onto alert).
          const focusAfterMcqFailure = await readActiveFocusState(
            frame,
            ".sc-course-assessment-shell",
          );
          assertMeaningfulFocusAfterFailure(focusAfterMcqFailure, {
            adapter: config.adapter,
            stageLabel: "after-mcq-submit-failure",
          });
          await assertNoPrivateExposure(page, frame, store, "after-mcq-submit-failure", {
            expectedPayloadLabels: [config.initPayloadLabel, config.saveMethodName],
          });

          // Retry MCQ submit via real keyboard navigation (no .focus() bypass) -> succeeds exactly once with attemptNumber === 1.
          await keyboardNavigateUntilFocused(
            page,
            frame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-assessment-shell")) &&
                /^Submit$/i.test((el.textContent ?? "").trim())
              );
            },
            { direction: "forward", description: "MCQ Submit button after failure via Tab" },
          );

          const retrySubmitGate = store.deferNextAssessmentSubmit();
          await page.keyboard.press("Enter");
          const retrySubmitReq = await retrySubmitGate.called;
          assert.equal(retrySubmitReq.learnerId, "learner-a");
          assert.equal(retrySubmitReq.problemId, config.problemId);
          assert.equal(retrySubmitReq.targetId, ACTIVITY_FIXTURE_IDS.mcq);
          assert.equal(retrySubmitReq.interactionKind, "single-select");
          assert.deepEqual(retrySubmitReq.response, {
            kind: "single-select",
            optionId: ACTIVITY_FIXTURE_CHOICE_IDS.correct,
          });
          assert.equal(retrySubmitReq.expectedAttemptNumber, 0);
          assert.equal(store.countCalls(config.submitMethodName), submitCountBeforeFail + 2);

          retrySubmitGate.commit();
          await mcqBlock
            .locator('[data-assessment-submission-status="correct"]')
            .waitFor({ state: "visible", timeout: 10_000 });
          assert.equal(await mcqBlock.getByRole("alert").count(), 0);
          assert.equal(store.countCalls(config.submitMethodName), submitCountBeforeFail + 2);

          const committedProblem =
            store.assessmentByUser.get("learner-a")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
          assert.ok(committedProblem);
          assert.equal(committedProblem.submitted, true);
          assert.equal(committedProblem.attemptNumber, 1);
          assert.equal(committedProblem.submissionResult.isCorrect, true);
          assert.equal(committedProblem.submissionResult.score.scaled, 1);
          assert.equal(committedProblem.submissionResult.feedback, null);

          // Recheck iframe height sync, horizontal overflow, and double scroll after submit.
          await waitForCondition(
            async () => {
              const postMetrics = await readFrameGeometry(page, frame, config);
              return Math.abs(postMetrics.iframeRectHeight - postMetrics.innerRootHeight) <= 4;
            },
            { description: `${config.adapter} iframe height sync after MCQ submit` },
          );
          const postSubmitMetrics = await readFrameGeometry(page, frame, config);
          assertCleanGeometryAfterSubmit(postSubmitMetrics, {
            width: 360,
            adapter: config.adapter,
            stageLabel: "after-mcq-submit-success",
          });
          await assertNoPrivateExposure(page, frame, store, "after-mcq-submit-success", {
            expectedPayloadLabels: [
              config.initPayloadLabel,
              config.saveMethodName,
              config.submitMethodName,
            ],
          });

          // 4. Full remount (page reload) -> proves persisted Flashcards & MCQ state resume with zero extra writes.
          const saveCountBeforeRemount = store.countCalls(config.saveMethodName);
          const submitCountBeforeRemount = store.countCalls(config.submitMethodName);
          await page.reload({ waitUntil: "networkidle" });
          frame = await waitForMountedActivityFrame(page, config);

          const resumedFlashcard = frame.locator(".sc-course-flashcard-block");
          const resumedMcq = frame.locator(".sc-course-assessment-shell");
          await resumedFlashcard.getByText("1 of 3 mastered", { exact: true }).waitFor({
            state: "visible",
          });
          await resumedFlashcard
            .getByRole("group", { name: "Card, back showing" })
            .waitFor({ state: "visible" });
          assert.equal(await resumedFlashcard.getByRole("alert").count(), 0);
          assert.equal(await resumedMcq.getByRole("radio").nth(0).isChecked(), true);
          await resumedMcq
            .locator('[data-assessment-submission-status="correct"]')
            .waitFor({ state: "visible" });
          assert.equal(await resumedMcq.getByRole("alert").count(), 0);

          assert.equal(store.countCalls(config.saveMethodName), saveCountBeforeRemount);
          assert.equal(store.countCalls(config.submitMethodName), submitCountBeforeRemount);
          await assertNoPrivateExposure(page, frame, store, "after-remount-resume", {
            expectedPayloadLabels: [
              config.initPayloadLabel,
              config.saveMethodName,
              config.submitMethodName,
            ],
          });

          // Snapshot learner-a's authoritative persisted state before learner-b interacts.
          const learnerAActivityBeforeB = store.getLearnerActivity("learner-a");
          const learnerAAssessmentBeforeB = store.getAssessmentSnapshot("learner-a");

          // 5. Cross-learner isolation: learner-b starts clean, writes Flashcards + MCQ, waits for settlement,
          // and leaves learner-a's persisted state completely intact.
          await page.goto(
            harness.urlFor(config.adapter, { width: 360, height: 280, learner: "learner-b" }),
            { waitUntil: "networkidle" },
          );
          const learnerBFrame = await waitForMountedActivityFrame(page, config);
          await waitForCondition(
            () =>
              Boolean(
                store.learnerActivityByUser.get("learner-b")?.activities[
                  ACTIVITY_FIXTURE_IDS.flashcard
                ]?.updatedAt,
              ),
            { description: `${config.adapter} learner-b initial flashcard bootstrap save` },
          );

          const learnerBFlashcard = learnerBFrame.locator(".sc-course-flashcard-block");
          const learnerBMcq = learnerBFrame.locator(".sc-course-assessment-shell");
          await learnerBFlashcard
            .getByRole("group", { name: "Card, front showing" })
            .waitFor({ state: "visible" });
          assert.equal(await learnerBFlashcard.getByText("1 of 3 mastered").count(), 0);
          assert.equal(await learnerBMcq.getByRole("radio").nth(0).isChecked(), false);
          assert.equal(await learnerBMcq.getByRole("radio").nth(1).isChecked(), false);
          assert.equal(await learnerBMcq.locator("[data-assessment-submission-status]").count(), 0);

          // Learner B flips Card 1 and waits for persistence settlement.
          await keyboardNavigateUntilFocused(
            page,
            learnerBFrame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-flashcard-block")) &&
                /^Flip card/i.test(el.getAttribute("aria-label") ?? el.textContent ?? "")
              );
            },
            { direction: "forward", description: "learner-b Flashcard Flip card button via Tab" },
          );
          await page.keyboard.press("Enter");
          await waitForCondition(
            () =>
              store.learnerActivityByUser.get("learner-b")?.activities[
                ACTIVITY_FIXTURE_IDS.flashcard
              ]?.data?.flipped?.[card1Id] === true,
            { description: `${config.adapter} learner-b flashcard flip save settlement` },
          );

          // Learner B selects the WRONG MCQ option and submits, waiting for settlement.
          await keyboardNavigateUntilFocused(
            page,
            learnerBFrame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLInputElement &&
                el.type === "radio" &&
                Boolean(el.closest(".sc-course-assessment-shell"))
              );
            },
            { direction: "forward", description: "learner-b MCQ radio group via Tab" },
          );
          await page.keyboard.press("ArrowDown");
          assert.equal(await learnerBMcq.getByRole("radio").nth(1).isChecked(), true);

          await keyboardNavigateUntilFocused(
            page,
            learnerBFrame,
            () => {
              const el = document.activeElement;
              return (
                el instanceof HTMLButtonElement &&
                Boolean(el.closest(".sc-course-assessment-shell")) &&
                /^Submit$/i.test((el.textContent ?? "").trim())
              );
            },
            { direction: "forward", description: "learner-b MCQ Submit button via Tab" },
          );
          await page.keyboard.press("Enter");
          await waitForCondition(
            () =>
              store.assessmentByUser.get("learner-b")?.problems[ACTIVITY_FIXTURE_IDS.mcq]
                ?.attemptNumber === 1,
            { description: `${config.adapter} learner-b MCQ submit settlement` },
          );
          await learnerBMcq
            .getByRole("button", { name: /^Try again$/i })
            .waitFor({ state: "visible", timeout: 10_000 });

          const learnerBProblem =
            store.assessmentByUser.get("learner-b")?.problems[ACTIVITY_FIXTURE_IDS.mcq];
          assert.ok(learnerBProblem);
          assert.equal(learnerBProblem.response.optionId, ACTIVITY_FIXTURE_CHOICE_IDS.wrong);
          assert.equal(learnerBProblem.submissionResult.isCorrect, false);

          // Learner A's persisted state must remain completely intact after Learner B's writes settle.
          assert.deepEqual(store.getLearnerActivity("learner-a"), learnerAActivityBeforeB);
          assert.deepEqual(store.getAssessmentSnapshot("learner-a"), learnerAAssessmentBeforeB);

          await assertNoPrivateExposure(page, learnerBFrame, store, "learner-b-after-writes", {
            expectedPayloadLabels: [
              config.initPayloadLabel,
              config.saveMethodName,
              config.submitMethodName,
            ],
          });

          assert.deepEqual(pageErrors, [], `Unexpected pageerror(s): ${pageErrors.join("; ")}`);
          assert.deepEqual(
            failedRequests,
            [],
            `Unexpected failed network request(s): ${failedRequests.join("; ")}`,
          );
          assert.equal(
            observedInjectedHttp500Count,
            config.expectedInjectedHttp500Count,
            "Expected injected HTTP 500 count to match planned XBlock transport failure injections.",
          );
          assert.deepEqual(
            unexpectedHttpErrors,
            [],
            `Unexpected HTTP >=400 response(s): ${unexpectedHttpErrors.join("; ")}`,
          );
        } finally {
          await context.close();
        }
      });
    });
  }
});
