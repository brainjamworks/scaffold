import assert from "node:assert/strict";
import test from "node:test";

import {
  captureWithBrowser,
  createArtifactPaths,
  parseCaptureArguments,
  validateScenario,
} from "./capture-functional-scenario.mjs";

test("parseCaptureArguments accepts one scenario under .qa/scenarios", () => {
  assert.deepEqual(parseCaptureArguments(["--scenario", ".qa/scenarios/authoring-smoke.json"]), {
    scenarioPath: ".qa/scenarios/authoring-smoke.json",
  });
});

test("parseCaptureArguments accepts Vite+'s forwarded separator", () => {
  assert.deepEqual(
    parseCaptureArguments(["--", "--scenario", ".qa/scenarios/authoring-smoke.json"]),
    {
      scenarioPath: ".qa/scenarios/authoring-smoke.json",
    },
  );
});

test("parseCaptureArguments rejects scenario paths outside .qa/scenarios", () => {
  assert.throws(
    () => parseCaptureArguments(["--scenario", "../other-project/flow.json"]),
    /\.qa\/scenarios/,
  );
});

test("validateScenario accepts a local interactive flow", () => {
  assert.deepEqual(
    validateScenario({
      name: "authoring-smoke",
      url: "http://127.0.0.1:5173/",
      steps: [
        { action: "wait-for", selector: "main" },
        { action: "click", selector: "button[data-testid='open-editor']" },
        { action: "fill", selector: "input[name='title']", value: "New title" },
        { action: "screenshot", name: "edited" },
      ],
    }),
    {
      name: "authoring-smoke",
      url: "http://127.0.0.1:5173/",
      viewport: { width: 1440, height: 900 },
      steps: [
        { action: "wait-for", selector: "main" },
        { action: "click", selector: "button[data-testid='open-editor']" },
        { action: "fill", selector: "input[name='title']", value: "New title" },
        { action: "screenshot", name: "edited" },
      ],
    },
  );
});

test("validateScenario rejects remote URLs and unsupported actions", () => {
  assert.throws(
    () => validateScenario({ name: "remote", url: "https://example.com", steps: [] }),
    /loopback URL/,
  );
  assert.throws(
    () =>
      validateScenario({
        name: "unsupported",
        url: "http://localhost:5173",
        steps: [{ action: "evaluate", expression: "document.cookie" }],
      }),
    /Unsupported scenario action/,
  );
});

test("createArtifactPaths keeps attachable video under the bridge's default root", () => {
  const paths = createArtifactPaths("authoring-smoke", new Date("2026-08-07T12:34:56.789Z"));

  assert.match(
    paths.artifactDirectory,
    /test-results\/functional-captures\/authoring-smoke-2026-08-07T12-34-56-789Z$/,
  );
  assert.equal(
    paths.videoDirectory,
    "/tmp/opencode-functional-captures/authoring-smoke-2026-08-07T12-34-56-789Z",
  );
});

function mockCapture(rejections = new Map()) {
  const calls = [];
  function operation(name, result) {
    return () => {
      calls.push(name);
      return rejections.has(name) ? Promise.reject(rejections.get(name)) : Promise.resolve(result);
    };
  }

  const paths = createArtifactPaths("mock-capture");
  const videoPath = `${paths.videoDirectory}/recording.webm`;
  const page = {
    video: () => ({ path: operation("video path", videoPath) }),
    goto: operation("navigation"),
    screenshot: ({ path }) =>
      operation(path.endsWith("/failure.png") ? "failure screenshot" : "final screenshot")(),
    close: operation("page close"),
  };
  const context = {
    newPage: operation("new page", page),
    close: operation("context close"),
    tracing: {
      start: operation("trace start"),
      stop: operation("trace stop"),
    },
  };
  const browser = {
    newContext: operation("new context", context),
    close: operation("browser close"),
  };
  const scenario = validateScenario({ name: "mock-capture", url: "http://localhost/", steps: [] });
  const chromium = { launch: operation("launch", browser) };

  return { calls, videoPath, capture: () => captureWithBrowser(scenario, paths, chromium) };
}

test("capture preserves the primary failure and records each failed artifact or cleanup operation", async () => {
  const primary = new Error("navigation rejected");
  const rejectedOperations = [
    "failure screenshot",
    "trace stop",
    "page close",
    "context close",
    "browser close",
    "video path",
  ];
  const secondary = rejectedOperations.map((operation) => ({
    operation,
    error: new Error(`${operation} rejected`),
  }));
  const { capture, calls } = mockCapture(
    new Map([
      ["navigation", primary],
      ...secondary.map(({ operation, error }) => [operation, error]),
    ]),
  );

  await assert.rejects(capture, (error) => {
    assert.equal(error.message, primary.message);
    assert.equal(error.cause, primary);
    assert.equal(error.report.videoPath, undefined);
    assert.deepEqual(error.report.failures, [
      { operation: "scenario capture", error: primary },
      ...secondary,
    ]);
    return true;
  });
  assert.deepEqual(calls.slice(-rejectedOperations.length), rejectedOperations);
});

test("capture closes acquired resources when opening the page fails", async () => {
  const primary = new Error("new page rejected");
  const { capture, calls } = mockCapture(new Map([["new page", primary]]));

  await assert.rejects(capture, (error) => {
    assert.equal(error.cause, primary);
    assert.deepEqual(error.report.failures, [{ operation: "scenario capture", error: primary }]);
    return true;
  });
  assert.deepEqual(calls, ["launch", "new context", "new page", "context close", "browser close"]);
});

test("capture reports failed cleanup and retains the available video path", async () => {
  const primary = new Error("trace stop rejected");
  const { capture, calls, videoPath } = mockCapture(new Map([["trace stop", primary]]));

  await assert.rejects(capture, (error) => {
    assert.equal(error.cause, primary);
    assert.equal(error.report.videoPath, videoPath);
    assert.deepEqual(error.report.failures, [{ operation: "trace stop", error: primary }]);
    return true;
  });
  assert.deepEqual(calls.slice(-6), [
    "final screenshot",
    "trace stop",
    "page close",
    "context close",
    "browser close",
    "video path",
  ]);
});

test("capture returns the video path after successful cleanup", async () => {
  const { capture, videoPath } = mockCapture();

  const report = await capture();
  assert.equal(report.videoPath, videoPath);
  assert.deepEqual(report.failures, []);
});
