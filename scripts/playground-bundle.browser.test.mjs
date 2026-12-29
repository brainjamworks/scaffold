// Against prebuilt workspace outputs: node --test scripts/playground-bundle.browser.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, it } from "node:test";

import { createScaffoldDocumentContent } from "../packages/core/dist/format.js";
import {
  LOCAL_ARTIFACT,
  OTHER_ARTIFACT,
  readPlaygroundKeys,
  seedPlayground,
  startPlaygroundBundleHarness,
} from "./playground-bundle-harness.mjs";

const requireFromCore = createRequire(new URL("../packages/core/package.json", import.meta.url));
const { chromium } = requireFromCore("playwright");
const startText = "Playground integration fixture";
const endText = "End of Playground fixture";
const clipId = "fixture-audio";
const timestamp = "2026-12-28T00:00:00.000Z";

function makeDraft(id, title, blocks) {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceSize: "fluid",
    overflowMode: "grow",
    surfaceId: "playground01",
  });
  content.content[0].content[0].content = blocks;
  return {
    artifact: { id, title, mode: "page", content },
    artifactRevision: "fixture",
    savedAt: timestamp,
  };
}

// Two seconds of silent PCM exercise the actual managed-media port and audio controls.
function makeSilentWave() {
  const sampleRate = 8000;
  const samples = sampleRate * 2;
  const bytes = Buffer.alloc(44 + samples);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples, 40);
  bytes.fill(128, 44);
  return bytes;
}

const paragraphs = [
  startText,
  ...Array.from({ length: 32 }, (_, i) => `Fixture paragraph ${i + 1}`),
  endText,
];
const blocks = paragraphs.map((text, index) => ({
  type: "paragraph",
  attrs: { id: `fixturep${String(index).padStart(4, "0")}` },
  content: [{ type: "text", text }],
}));
blocks.splice(
  1,
  0,
  {
    type: "image_block",
    attrs: {
      id: "fixtureimage",
      data: { mode: "managed", mediaId: "fixture-missing-image", alt: "Fixture image" },
    },
  },
  {
    type: "audio_block",
    attrs: {
      id: "fixtureaudio",
      data: { mode: "managed", mediaId: clipId, title: "Fixture clip" },
    },
  },
);
const clip = makeSilentWave();
const records = [
  ["artifact", LOCAL_ARTIFACT, makeDraft(LOCAL_ARTIFACT, "Local draft", blocks)],
  ["artifact", OTHER_ARTIFACT, makeDraft(OTHER_ARTIFACT, "Other draft", [blocks[0]])],
  [
    "media",
    clipId,
    {
      id: clipId,
      mediaType: "audio",
      fileName: "clip.wav",
      mimeType: "audio/wav",
      size: clip.length,
      createdAt: timestamp,
      bytes: [...clip],
    },
  ],
];
let harness;
let browser;

before(async () => {
  harness = await startPlaygroundBundleHarness();
  browser = await chromium.launch();
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    await harness?.close();
  }
});

async function withPlayground(check, additionalRecords = []) {
  const context = await browser.newContext({
    locale: "ar-EG",
    viewport: { width: 900, height: 540 },
    serviceWorkers: "block",
  });
  const externalRequests = [];
  const pageErrors = [];
  try {
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (new URL(url).origin === harness.origin) return route.continue();
      externalRequests.push(url);
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await seedPlayground(page, harness.origin, [...records, ...additionalRecords]);
    await page.goto(harness.origin);
    try {
      await page.getByText(startText, { exact: true }).waitFor();
    } catch (cause) {
      throw new Error(
        `Playground did not mount: ${await page.locator("body").innerText()} ${pageErrors.join(", ")}`,
        { cause },
      );
    }
    await check(page);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(externalRequests, []);
  } finally {
    await context.close();
  }
}

it(
  "mounts the styled production shell with keyboard focus and page scrolling",
  { timeout: 20000 },
  async () => {
    await withPlayground(async (page) => {
      const header = page.locator(".sc-editor-header");
      assert.equal(
        await header.evaluate((element) => getComputedStyle(element).position),
        "sticky",
      );
      const reset = page.getByRole("button", { name: "Reset playground" });
      await reset.waitFor();
      for (
        let step = 0;
        step < 20 && !(await reset.evaluate((element) => element === document.activeElement));
        step += 1
      ) {
        await page.keyboard.press("Tab");
      }
      assert.ok(await reset.evaluate((element) => element.matches(":focus-visible")));

      const end = page.getByText(endText, { exact: true });
      assert.ok((await end.boundingBox()).y > 540);
      await page.mouse.move(450, 350);
      await page.mouse.wheel(0, 4000);
      await page.waitForFunction(() => window.scrollY > 0);
      await end.waitFor();
      await page.waitForFunction((text) => {
        const paragraph = [...document.querySelectorAll("p")].find(
          (element) => element.textContent === text,
        );
        const bounds = paragraph?.getBoundingClientRect();
        return bounds && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
      }, endText);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      );
    });
  },
);

it(
  "projects the learner Preview with browser locale and an unavailable managed image",
  { timeout: 20000 },
  async () => {
    await withPlayground(async (page) => {
      const preview = page.getByRole("button", { name: "Switch to preview", exact: true });
      await preview.click();
      const learner = page.getByTestId("page-player");
      await learner.getByText(startText, { exact: true }).waitFor();

      await learner
        .getByRole("alert")
        .filter({ hasText: /^Image unavailable$/ })
        .waitFor();
      await learner.getByRole("button", { name: "Retry loading image" }).waitFor();
      const speed = new Intl.NumberFormat("ar-EG").format(1);
      await learner.getByRole("button", { name: `Playback speed, ${speed}x` }).waitFor();
      await learner.getByRole("slider", { name: "Seek" }).waitFor();
      await page.getByRole("button", { name: "Switch to editing", exact: true }).click();
      await preview.waitFor();
      await learner.waitFor({ state: "detached" });
      assert.deepEqual(await readPlaygroundKeys(page), {
        artifact: [OTHER_ARTIFACT, LOCAL_ARTIFACT],
        publication: [],
        media: [clipId],
      });
    });
  },
);

function publicationRecord(id) {
  return [
    "publication",
    id,
    {
      publishedAt: timestamp,
      payload: {
        artifact: { id, title: "Stored publication", mode: "page" },
        sourceArtifactRevision: "fixture",
        learnerContent: makeDraft(id, "Stored publication", [blocks[0]]).artifact.content,
        assessmentTargets: [],
        assessmentGroups: [],
      },
    },
  ];
}

it(
  "resets only the default draft and publication and preserves the other fixture and managed media",
  { timeout: 20000 },
  async () => {
    await withPlayground(
      async (page) => {
        page.once("dialog", (dialog) => dialog.accept());
        await Promise.all([
          page.waitForEvent("load"),
          page.getByRole("button", { name: "Reset playground" }).click(),
        ]);
        assert.deepEqual(await readPlaygroundKeys(page), {
          artifact: [OTHER_ARTIFACT],
          publication: [OTHER_ARTIFACT],
          media: [clipId],
        });
        await page.goto(`${harness.origin}/?fixture=activity`);
        await page.getByText(startText, { exact: true }).waitFor();
      },
      [publicationRecord(LOCAL_ARTIFACT), publicationRecord(OTHER_ARTIFACT)],
    );
  },
);
