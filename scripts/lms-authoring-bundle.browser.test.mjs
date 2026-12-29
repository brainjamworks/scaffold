/**
 * Run after building both adapters:
 * node --test scripts/lms-authoring-bundle.browser.test.mjs
 *
 * Loads the built authoring entrypoints in Chromium with fixture host shells.
 * Moodle's AMD factory and core/ajax are wired by a minimal shim. Studio's
 * runtime, CSRF token and handlers are simulated. The save response is canned.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import {
  adapters,
  authoringBundleFingerprints,
  cmid,
  csrfToken,
  fixtureText,
  publicationStatus,
  startAuthoringHarness,
  uiLocale,
} from "./lms-authoring-bundle-harness.mjs";

const { chromium } = createRequire(new URL("../packages/core/package.json", import.meta.url))(
  "playwright",
);

test("prebuilt LMS authoring components", { timeout: 60_000 }, async (suite) => {
  await authoringBundleFingerprints();
  const harness = await startAuthoringHarness();
  suite.after(() => harness.close());
  const browser = await chromium.launch();
  suite.after(() => browser.close());

  for (const [adapter, config] of Object.entries(adapters)) {
    await suite.test(adapter, { timeout: 25_000 }, async (fixture) => {
      const context = await browser.newContext({ viewport: { width: 920, height: 560 } });
      fixture.after(() => context.close());
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const errors = [];
      const requests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("requestfailed", (request) => {
        errors.push(`${request.failure()?.errorText} ${request.url()}`);
      });
      page.on("response", (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
      });
      await page.addInitScript((channel) => {
        globalThis.fixtureMessages = [];
        window.addEventListener("message", ({ source, origin, data }) => {
          if (origin === location.origin && data?.channel === channel) {
            globalThis.fixtureMessages.push({
              ...data,
              fromParent: source === window.parent,
              fromFrame: source === document.querySelector("iframe")?.contentWindow,
            });
          }
        });
      }, config.channel);

      const artifact = harness.fixtures[adapter];
      const { content: _content, ...metadata } = artifact;
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== harness.origin) {
          errors.push(`External request: ${url.href}`);
          await route.abort();
          return;
        }
        if (!url.pathname.startsWith("/fixture/")) {
          await route.continue();
          return;
        }
        const payload = request.postDataJSON();
        requests.push({
          path: url.pathname,
          method: request.method(),
          payload,
          csrf: request.headers()["x-csrftoken"],
        });
        const moodleCall = url.pathname === "/fixture/moodle/ajax" && adapter === "moodle";
        const initialLoad = moodleCall && payload.methodname === "mod_scaffold_get_payload";
        const saveCall =
          (moodleCall && payload.methodname === "mod_scaffold_save_content") ||
          (adapter === "xblock" && url.pathname === "/fixture/xblock/save_content");
        if (request.method() !== "POST" || (!initialLoad && !saveCall)) {
          await route.fulfill({
            status: 400,
            json: { error: "Unexpected authoring fixture call" },
          });
          return;
        }
        await route.fulfill({
          json: initialLoad
            ? {
                success: true,
                artifactAccessJson: JSON.stringify({ status: "supported", artifact: metadata }),
                artifactJson: JSON.stringify(artifact),
                publicationStatusJson: JSON.stringify(publicationStatus),
              }
            : { success: true, artifactRevision: "fixture-2" },
        });
      });

      await page.goto(`${harness.origin}/${adapter}`);
      const frameElement = page.locator(config.frame);
      const frame = page.frameLocator(config.frame);
      const editor = frame.locator(".tiptap[contenteditable=true]");
      const firstParagraph = editor.getByText(`${fixtureText} 1`, { exact: true });
      await firstParagraph.waitFor();
      const frameUrl = new URL(await frameElement.getAttribute("src"), harness.origin);
      assert.equal(frameUrl.origin, harness.origin);
      assert.equal(frameUrl.pathname.split("/").at(-1), config.inner);
      assert.equal(await page.locator(".tiptap").count(), 0);
      if (adapter === "moodle") {
        const returnLink = frame.getByRole("link", { name: "Back to activity" });
        assert.equal(await returnLink.getAttribute("href"), "/simulated-activity");
        assert.equal(await returnLink.getAttribute("target"), "_top");
      } else {
        const modal = page.locator(".modal-type-scaffold.sc-xblock-host-modal-fallback");
        assert.equal(await modal.isVisible(), true);
        assert.equal(await modal.locator(".modal-header").isVisible(), false);
        assert.equal(await modal.locator(".modal-actions").isVisible(), false);
      }
      const hostControl = page.getByRole("button", { name: "Host control" });
      assert.equal(await hostControl.evaluate((node) => getComputedStyle(node).fontSize), "33px");
      assert.notEqual(
        await frame
          .locator("header button")
          .first()
          .evaluate((node) => getComputedStyle(node).fontSize),
        "33px",
      );
      await firstParagraph.click();
      assert.equal(await frameElement.evaluate((node) => node === document.activeElement), true);
      assert.equal(await editor.evaluate((node) => node === document.activeElement), true);

      const scroll = frame.locator(config.scroll);
      const geometry = await scroll.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        return {
          scrollTop: node.scrollTop,
          horizontalOverflow: node.scrollWidth - node.clientWidth,
          viewportScroll: window.scrollY,
        };
      });
      assert.ok(geometry.scrollTop > 0, "Authoring pane must own vertical scrolling");
      assert.ok(geometry.horizontalOverflow <= 1, "Authoring pane must fit its frame width");
      assert.equal(geometry.viewportScroll, 0);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      await hostControl.focus();
      assert.equal(await hostControl.evaluate((node) => node === document.activeElement), true);

      const expectedLoad =
        adapter === "moodle"
          ? [
              {
                path: "/fixture/moodle/ajax",
                method: "POST",
                payload: {
                  methodname: "mod_scaffold_get_payload",
                  args: { cmid, purpose: "authoring" },
                },
                csrf: undefined,
              },
            ]
          : [];
      assert.deepEqual(requests, expectedLoad, "Mounting must not write authoring state");
      await firstParagraph.click();
      await page.keyboard.press("End");
      await page.keyboard.insertText(" edited");
      const saved = frame
        .locator(".sc-editor-header-save-pill")
        .getByText("Saved", { exact: true });
      await saved.waitFor();

      assert.equal(requests.length, expectedLoad.length + 1);
      const write = requests.at(-1);
      assert.equal(write.method, "POST");
      let savedArtifact;
      if (adapter === "moodle") {
        assert.equal(write.path, "/fixture/moodle/ajax");
        assert.deepEqual(
          Object.keys(write.payload).sort((a, b) => a.localeCompare(b)),
          ["args", "methodname"],
        );
        assert.equal(write.payload.methodname, "mod_scaffold_save_content");
        assert.deepEqual(
          Object.keys(write.payload.args).sort((a, b) => a.localeCompare(b)),
          ["artifactjson", "cmid"],
        );
        assert.equal(write.payload.args.cmid, cmid);
        savedArtifact = JSON.parse(write.payload.args.artifactjson);
      } else {
        assert.equal(write.path, "/fixture/xblock/save_content");
        assert.equal(write.csrf, csrfToken);
        assert.deepEqual(
          Object.keys(write.payload).sort((a, b) => a.localeCompare(b)),
          ["artifact", "protocolVersion"],
        );
        assert.equal(write.payload.protocolVersion, 1);
        savedArtifact = write.payload.artifact;
      }
      const { content, ...savedMetadata } = savedArtifact;
      assert.deepEqual(savedMetadata, metadata);
      const expectedContent = structuredClone(artifact.content);
      expectedContent.content[0].content[0].content[0].content[0].text += " edited";
      assert.deepEqual(content, expectedContent);

      const inbound = await frame.locator("html").evaluate(() => globalThis.fixtureMessages);
      const outbound = await page.evaluate(() => globalThis.fixtureMessages);
      const init = inbound.find((message) => message.messageType === "outer.init");
      const ready = outbound.find((message) => message.messageType === "inner.ready");
      const saveRequest = outbound.find((message) =>
        adapter === "moodle"
          ? message.payload?.methodName === "mod_scaffold_save_content"
          : message.messageType === "persistence.saveArtifact",
      );
      assert.ok(init?.fromParent);
      assert.ok(ready?.fromFrame);
      assert.ok(saveRequest?.fromFrame);
      assert.equal(saveRequest.kind, "request");
      assert.ok(saveRequest.requestId);
      const acknowledgement = inbound.find(
        (message) => message.requestId === saveRequest.requestId,
      );
      assert.ok(acknowledgement?.fromParent);
      assert.equal(acknowledgement.kind, "response");
      assert.equal(acknowledgement.ok, true);
      assert.equal(acknowledgement.result.artifactRevision, "fixture-2");
      assert.ok(init.sessionId);
      for (const message of [init, ready, saveRequest, acknowledgement]) {
        assert.equal(message.protocolVersion, config.version);
        assert.equal(message.sessionId, init.sessionId);
      }
      const localeCandidates =
        adapter === "moodle"
          ? init.payload.config.uiLocaleCandidates
          : init.payload.uiLocaleCandidates;
      assert.deepEqual(localeCandidates.slice(0, 2), [uiLocale, "en-GB"]);
      assert.deepEqual(errors, []);
    });
  }
});
