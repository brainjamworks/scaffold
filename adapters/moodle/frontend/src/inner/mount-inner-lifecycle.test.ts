// @vitest-environment jsdom

import { requirePresent } from "../test-support/require-present";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMoodleBridgeFailureResponse,
  createMoodleBridgeLifecycleMessage,
  createMoodleBridgeSuccessResponse,
  isRecord,
} from "../bridge/protocol";
import { MoodleServiceError } from "../api";
import { createMoodleArtifactPersistence } from "../artifact-persistence-port";
import { createMoodleLearnerPublicationPort } from "../learner-publication-port";
import { mountMoodleInner } from "./mount-inner-lifecycle";

const sessionId = "session-123";
const parentOrigin = window.location.origin;
const learnerConfig = {
  cmid: 42,
  scaffoldid: 7,
  surface: "learner" as const,
  wwwroot: parentOrigin,
  sesskey: "sesskey",
};
const authoringConfig = {
  ...learnerConfig,
  surface: "authoring" as const,
  returnUrl: `${parentOrigin}/mod/scaffold/view.php?id=42`,
};

let postMessage: ReturnType<typeof vi.spyOn>;
let resizeObservers: FakeResizeObserver[];

beforeEach(() => {
  history.replaceState(
    {},
    "",
    `/?sessionId=${sessionId}&parentOrigin=${encodeURIComponent(parentOrigin)}`,
  );
  postMessage = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
  resizeObservers = [];
  vi.stubGlobal(
    "ResizeObserver",
    class extends FakeResizeObserver {
      constructor(callback: () => void) {
        super(callback);
        resizeObservers.push(this);
      }
    },
  );
});

afterEach(() => {
  delete window.ScaffoldMoodleAjax;
  document.documentElement.removeAttribute("data-scaffold-surface");
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "fullscreenElement");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mountMoodleInner", () => {
  it.each([
    ["missing session", `/?parentOrigin=${encodeURIComponent(parentOrigin)}`],
    ["missing origin", `/?sessionId=${sessionId}`],
    [
      "origin with a path",
      `/?sessionId=${sessionId}&parentOrigin=${encodeURIComponent(`${parentOrigin}/path`)}`,
    ],
    [
      "non-http origin",
      `/?sessionId=${sessionId}&parentOrigin=${encodeURIComponent("javascript:alert(1)")}`,
    ],
  ])("renders an accessible setup error for %s", (_label, url) => {
    history.replaceState({}, "", url);
    const root = createRoot();

    const lifecycle = mountMoodleInner({ root, mount: vi.fn() });

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      "Scaffold could not be loaded",
    );
    expect(postMessage).not.toHaveBeenCalled();
    lifecycle.destroy();
  });

  it("sends ready and mounts exactly once after validated initialization", () => {
    const root = createRoot();
    const mount = vi.fn(() => {
      expect(window.ScaffoldMoodleAjax).toBeDefined();
    });
    const lifecycle = mountMoodleInner({ root, mount });

    expect(postMessage).toHaveBeenCalledWith(
      createMoodleBridgeLifecycleMessage({
        sessionId,
        messageType: "inner.ready",
        payload: {},
      }),
      parentOrigin,
    );

    dispatchInit(authoringConfig);
    dispatchInit(authoringConfig);

    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount).toHaveBeenCalledWith(root, { ...authoringConfig, uiLocale: "en" });
    expect(document.documentElement.dataset["scaffoldSurface"]).toBe("authoring");
    lifecycle.destroy();
  });

  it.each([
    [authoringConfig, [false, "en_US", "fR-ca", "de"], "fr-CA"],
    [learnerConfig, ["en_US", " ", "de", "fr"], "de"],
    [learnerConfig, { invalid: true }, "en"],
  ])("resolves locale candidates for %o", (config, uiLocaleCandidates, uiLocale) => {
    const root = createRoot();
    const mount = vi.fn();
    const lifecycle = mountMoodleInner({ root, mount });

    dispatchInit({ ...config, uiLocaleCandidates });

    expect(mount).toHaveBeenCalledWith(root, { ...config, uiLocale });
    lifecycle.destroy();
  });

  it("rejects initialization from the wrong origin, source, or session", () => {
    const root = createRoot();
    const mount = vi.fn();
    const lifecycle = mountMoodleInner({ root, mount });

    dispatchInit(authoringConfig, { origin: "https://attacker.example" });
    const otherFrame = document.createElement("iframe");
    document.body.append(otherFrame);
    dispatchInit(authoringConfig, { source: requirePresent(otherFrame.contentWindow) });
    otherFrame.remove();
    dispatchInit(authoringConfig, { messageSessionId: "wrong-session" });

    expect(mount).not.toHaveBeenCalled();
    expect(window.ScaffoldMoodleAjax).toBeUndefined();
    lifecycle.destroy();
  });

  it("resolves and rejects AJAX calls through validated responses", async () => {
    const root = createRoot();
    const lifecycle = mountMoodleInner({ root, mount: vi.fn() });
    dispatchInit(learnerConfig);
    postMessage.mockClear();

    const success = requirePresent(window.ScaffoldMoodleAjax).call("mod_scaffold_get_payload", {
      cmid: 42,
      purpose: "learner",
    });
    const request = postMessage.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      kind: "request",
      messageType: "moodle.ajax",
      payload: {
        methodName: "mod_scaffold_get_payload",
        args: { cmid: 42, purpose: "learner" },
      },
    });
    dispatchResponse(
      createMoodleBridgeSuccessResponse({
        sessionId,
        requestId: request.requestId,
        result: { success: true },
      }),
    );
    await expect(success).resolves.toEqual({ success: true });

    const failure = requirePresent(window.ScaffoldMoodleAjax).call("mod_scaffold_save_content", {
      cmid: 42,
    });
    const failedRequest = postMessage.mock.calls[1]?.[0];
    dispatchResponse(
      createMoodleBridgeFailureResponse({
        sessionId,
        requestId: failedRequest.requestId,
        error: { kind: "unexpected-error", message: "Permission denied" },
      }),
    );
    await expect(failure).rejects.toThrow("Permission denied");

    await expect(
      requirePresent(window.ScaffoldMoodleAjax).call("core_user_delete", {}),
    ).rejects.toThrow("Unsupported Moodle AJAX method");
    expect(postMessage).toHaveBeenCalledTimes(2);
    lifecycle.destroy();
  });

  it("preserves a rejected Moodle service refusal through the bridge for publication", async () => {
    const lifecycle = mountMoodleInner({ root: createRoot(), mount: vi.fn() });
    dispatchInit(authoringConfig);
    postMessage.mockClear();
    const port = createMoodleLearnerPublicationPort(42, {
      currentArtifactRevision: "revision-1",
      publishedArtifactRevision: null,
      publishedAt: null,
    });

    const publication = port.publish({
      sourceArtifactRevision: "revision-1",
      artifact: {
        id: "moodle-cm-42",
        title: "Published title",
        mode: "page",
      },
      learnerContent: { type: "doc", content: [] },
      assessmentTargets: [],
      assessmentGroups: [],
    });
    const request = postMessage.mock.calls[0]?.[0];
    dispatchResponse(
      createMoodleBridgeFailureResponse({
        sessionId,
        requestId: request.requestId,
        error: {
          kind: "moodle-service-error",
          message: "The saved Scaffold content changed before publication.",
          errorCode: "publicationstaleartifactrevision",
          debugInfo: null,
          exceptionName: "moodle_exception",
        },
      }),
    );

    const result = await publication;
    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected publication refusal");
    expect(result.error).toMatchObject({
      reason: "stale-artifact-revision",
      artifactId: "moodle-cm-42",
      sourceArtifactRevision: "revision-1",
      cause: expect.objectContaining({
        name: "MoodleServiceError",
        service: {
          errorCode: "publicationstaleartifactrevision",
          debugInfo: null,
          exceptionName: "moodle_exception",
        },
      }),
    });
    lifecycle.destroy();
  });

  it("keeps rejected Moodle service facts available to the existing saving owner", async () => {
    const lifecycle = mountMoodleInner({ root: createRoot(), mount: vi.fn() });
    dispatchInit(authoringConfig);
    postMessage.mockClear();

    const saving = createMoodleArtifactPersistence(42).saveArtifact({
      artifact: {
        id: "moodle-cm-42",
        title: "Draft",
        mode: "page",
        content: { type: "doc", content: [] },
      },
    });
    const request = postMessage.mock.calls[0]?.[0];
    dispatchResponse(
      createMoodleBridgeFailureResponse({
        sessionId,
        requestId: request.requestId,
        error: {
          kind: "moodle-service-error",
          message: "Invalid parameter value detected",
          errorCode: "invalidparameter",
          debugInfo: "artifactjson is invalid",
          exceptionName: "invalid_parameter_exception",
        },
      }),
    );

    const result = await saving;
    expect(result.isErr()).toBe(true);
    if (result.isOk()) throw new Error("expected save refusal");
    expect(result.error).toMatchObject({
      reason: "invalid-payload",
      artifactId: "moodle-cm-42",
      cause: expect.any(MoodleServiceError),
    });
    if (!(result.error.cause instanceof MoodleServiceError)) {
      throw new Error("Expected a Moodle service error.");
    }
    expect(result.error.cause.service).toEqual({
      errorCode: "invalidparameter",
      debugInfo: "artifactjson is invalid",
      exceptionName: "invalid_parameter_exception",
    });
    lifecycle.destroy();
  });

  it.each([null, { success: false }, { success: true }])(
    "preserves malformed Moodle save replies through the bridge",
    async (response) => {
      const lifecycle = mountMoodleInner({ root: createRoot(), mount: vi.fn() });
      dispatchInit(authoringConfig);
      postMessage.mockClear();

      const saving = createMoodleArtifactPersistence(42).saveArtifact({
        artifact: {
          id: "moodle-cm-42",
          title: "Draft",
          mode: "page",
          content: { type: "doc", content: [] },
        },
      });
      const request = postMessage.mock.calls[0]?.[0];
      dispatchResponse(
        createMoodleBridgeSuccessResponse({
          sessionId,
          requestId: request.requestId,
          result: response,
        }),
      );

      await expect(saving).rejects.toMatchObject({ cause: response });
      lifecycle.destroy();
    },
  );

  it("keeps an unknown Moodle save service code observable through the bridge", async () => {
    const lifecycle = mountMoodleInner({ root: createRoot(), mount: vi.fn() });
    dispatchInit(authoringConfig);
    postMessage.mockClear();

    const saving = createMoodleArtifactPersistence(42).saveArtifact({
      artifact: {
        id: "moodle-cm-42",
        title: "Draft",
        mode: "page",
        content: { type: "doc", content: [] },
      },
    });
    const request = postMessage.mock.calls[0]?.[0];
    dispatchResponse(
      createMoodleBridgeFailureResponse({
        sessionId,
        requestId: request.requestId,
        error: {
          kind: "moodle-service-error",
          message: "Database write failed",
          errorCode: "dmlwriteexception",
          debugInfo: "Unexpected storage failure",
          exceptionName: "dml_write_exception",
        },
      }),
    );

    await expect(saving).rejects.toMatchObject({
      name: "MoodleServiceError",
      message: "Database write failed",
      service: {
        errorCode: "dmlwriteexception",
        debugInfo: "Unexpected storage failure",
        exceptionName: "dml_write_exception",
      },
    });
    lifecycle.destroy();
  });

  it("renders and reports an accessible fatal mount error", () => {
    const root = createRoot();
    const lifecycle = mountMoodleInner({
      root,
      mount() {
        throw new Error("Core mount failed");
      },
    });

    dispatchInit(authoringConfig);

    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Core mount failed");
    expect(postMessage).toHaveBeenLastCalledWith(
      createMoodleBridgeLifecycleMessage({
        sessionId,
        messageType: "inner.fatalError",
        payload: { message: "Core mount failed" },
      }),
      parentOrigin,
    );
    expect(window.ScaffoldMoodleAjax).toBeUndefined();
    lifecycle.destroy();
  });

  it("reports learner layout-root height changes without measuring overlays", () => {
    const root = createRoot();
    let rootHeight = 410.2;
    vi.spyOn(root, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, 0, rootHeight),
    );
    const lifecycle = mountMoodleInner({ root, mount: vi.fn() });

    dispatchInit(learnerConfig);

    expect(resizeObservers).toHaveLength(1);
    expect(resizeObservers[0]?.observed).toBe(root);
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 411 } });

    rootHeight = 279.1;
    resizeObservers[0]?.trigger();
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 280 } });

    const overlay = document.createElement("div");
    const overlayRect = vi
      .spyOn(overlay, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 0, 1200));
    document.body.append(overlay);
    resizeObservers[0]?.trigger();
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 280 } });
    expect(overlayRect).not.toHaveBeenCalled();

    lifecycle.destroy();
  });

  it("preserves and restores the inline learner height across fullscreen", () => {
    const root = createRoot();
    const fullscreenViewport = document.createElement("div");
    let rootHeight = 384;
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => fullscreenElement,
    });
    vi.spyOn(root, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, 0, rootHeight),
    );
    const lifecycle = mountMoodleInner({ root, mount: vi.fn() });

    dispatchInit(learnerConfig);
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 384 } });

    fullscreenElement = fullscreenViewport;
    rootHeight = 700;
    document.dispatchEvent(new Event("fullscreenchange"));
    resizeObservers[0]?.trigger();
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 384 } });

    fullscreenElement = null;
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 384 } });

    rootHeight = 384;
    resizeObservers[0]?.trigger();
    expect(lastHeightMessage()).toMatchObject({ payload: { height: 384 } });

    lifecycle.destroy();
  });

  it("does not observe or report height for authoring", () => {
    const root = createRoot();
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 500));
    const lifecycle = mountMoodleInner({ root, mount: vi.fn() });

    dispatchInit(authoringConfig);

    expect(resizeObservers).toHaveLength(0);
    expect(postMessage.mock.calls.some((call: unknown[]) => isHeightMessage(call[0]))).toBe(false);
    lifecycle.destroy();
  });

  it("cleans up listeners, pending requests, the bridge, observer, and mount", async () => {
    const root = createRoot();
    const unmount = vi.fn();
    const lifecycle = mountMoodleInner({ root, mount: vi.fn(() => unmount) });
    dispatchInit(learnerConfig);
    const pending = requirePresent(window.ScaffoldMoodleAjax).call("mod_scaffold_get_payload", {
      cmid: 42,
    });

    lifecycle.destroy();

    await expect(pending).rejects.toThrow("destroyed");
    expect(resizeObservers[0]?.disconnected).toBe(true);
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(window.ScaffoldMoodleAjax).toBeUndefined();
    dispatchInit(learnerConfig);
    expect(unmount).toHaveBeenCalledTimes(1);
  });
});

function createRoot(): HTMLDivElement {
  const root = document.createElement("div");
  root.id = "scaffold-moodle-inner-root";
  document.body.append(root);
  return root;
}

function dispatchInit(
  config: (typeof learnerConfig | typeof authoringConfig) & { uiLocaleCandidates?: unknown },
  overrides: {
    origin?: string;
    source?: MessageEventSource | null;
    messageSessionId?: string;
  } = {},
): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: createMoodleBridgeLifecycleMessage({
        sessionId: overrides.messageSessionId ?? sessionId,
        messageType: "outer.init",
        payload: { config },
      }),
      origin: overrides.origin ?? parentOrigin,
      source: overrides.source === undefined ? window.parent : overrides.source,
    }),
  );
}

function dispatchResponse(data: unknown): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data,
      origin: parentOrigin,
      source: window.parent,
    }),
  );
}

function lastHeightMessage() {
  const calls: unknown[][] = postMessage.mock.calls;
  return [...calls].reverse().find(([message]) => isHeightMessage(message))?.[0];
}

function isHeightMessage(message: unknown): boolean {
  return isRecord(message) && message.messageType === "inner.heightChanged";
}

class FakeResizeObserver {
  observed: Element | null = null;
  disconnected = false;

  constructor(private readonly callback: () => void) {}

  observe(element: Element): void {
    this.observed = element;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  trigger(): void {
    this.callback();
  }
}
