// @vitest-environment jsdom

import { requirePresent } from "../test-support/require-present";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMoodleAjaxRequest,
  createMoodleBridgeLifecycleMessage,
  SCAFFOLD_MOODLE_BRIDGE_CHANNEL,
  SCAFFOLD_MOODLE_BRIDGE_PROTOCOL_VERSION,
} from "../bridge/protocol";
import { createIsolatedScaffoldFrame } from "./create-isolated-scaffold-frame";
import type { MoodleOuterBootstrapConfig } from "../types";

const authoringConfig: MoodleOuterBootstrapConfig = {
  cmid: 42,
  scaffoldid: 7,
  surface: "authoring",
  returnUrl: "https://moodle.example/mod/scaffold/view.php?id=42",
  bundleUrl: "https://moodle.example/mod/scaffold/public/moodle-ui.js",
  innerUrl: "https://moodle.example/mod/scaffold/public/moodle-inner.html",
  wwwroot: "https://moodle.example",
  sesskey: "sesskey",
};

const learnerConfig: MoodleOuterBootstrapConfig = {
  cmid: 42,
  scaffoldid: 7,
  surface: "learner",
  bundleUrl: "https://moodle.example/mod/scaffold/public/moodle-ui.js",
  innerUrl: "https://moodle.example/mod/scaffold/public/moodle-inner.html",
  wwwroot: "https://moodle.example",
  sesskey: "sesskey",
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("createIsolatedScaffoldFrame", () => {
  it("replaces the container with one accurately configured frame", () => {
    const container = document.createElement("div");
    container.append(document.createElement("p"), document.createElement("iframe"));
    document.body.append(container);

    const author = createIsolatedScaffoldFrame({
      container,
      config: authoringConfig,
      callMoodle: vi.fn(),
    });

    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild).toBe(author.iframe);
    expect(author.iframe.title).toBe("Scaffold authoring");
    expect(author.iframe.loading).toBe("eager");
    expect(author.iframe.getAttribute("referrerpolicy")).toBe("same-origin");
    expect(author.iframe.getAttribute("allow")).toBe("fullscreen");
    expect(author.iframe.hasAttribute("allowfullscreen")).toBe(false);
    expect(author.iframe.dataset["surface"]).toBe("authoring");
    expect(author.iframe.style.height).toBe("100%");

    const url = new URL(author.iframe.src);
    expect([...url.searchParams.keys()].sort()).toEqual(["parentOrigin", "sessionId"]);
    expect(url.searchParams.get("parentOrigin")).toBe(window.location.origin);
    expect(url.searchParams.get("sessionId")).not.toBeNull();
    expect(url.search).not.toContain("sesskey");
    expect(url.search).not.toContain("cmid");

    author.destroy();
    expect(container.children).toHaveLength(0);
  });

  it.each([authoringConfig, learnerConfig])(
    "includes host locale candidates in the init for $surface",
    (config) => {
      const lang = vi.spyOn(document.documentElement, "lang", "get").mockReturnValue("fr");
      const languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de", "it"]);
      const language = vi.spyOn(navigator, "language", "get").mockReturnValue("es");
      try {
        const { frame, sessionId, innerOrigin, postMessage } = createFrame({
          ...config,
          uiLocale: "en-GB",
        });
        dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});

        expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
          payload: { config: { uiLocaleCandidates: ["en-GB", "fr", "de", "it", "es"] } },
        });
        frame.destroy();
      } finally {
        lang.mockRestore();
        languages.mockRestore();
        language.mockRestore();
      }
    },
  );

  it("initializes only after a validated ready message and excludes asset URLs", () => {
    const { container, frame, sessionId, innerOrigin, postMessage } = createFrame(authoringConfig);

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});

    expect(postMessage).toHaveBeenCalledTimes(1);
    const [message, targetOrigin] = postMessage.mock.calls[0] ?? [];
    expect(targetOrigin).toBe(innerOrigin);
    expect(message).toMatchObject({
      kind: "lifecycle",
      messageType: "outer.init",
      sessionId,
      payload: {
        config: {
          cmid: 42,
          scaffoldid: 7,
          surface: "authoring",
          returnUrl: authoringConfig.returnUrl,
        },
      },
    });
    expect(message.payload.config).not.toHaveProperty("bundleUrl");
    expect(message.payload.config).not.toHaveProperty("innerUrl");

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});
    expect(postMessage).toHaveBeenCalledTimes(1);

    frame.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("uses exact learner heights after the first valid report and ignores invalid events", () => {
    const { frame, sessionId, innerOrigin } = createFrame(learnerConfig);

    expect(frame.iframe.title).toBe("Scaffold activity content");
    expect(frame.iframe.dataset["surface"]).toBe("learner");
    expect(frame.iframe.style.height).toBe("384px");
    expect(frame.iframe.style.minHeight).toBe("384px");

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.heightChanged", {
      height: 641.2,
    });
    expect(frame.iframe.style.height).toBe("642px");
    expect(frame.iframe.style.minHeight).toBe("0px");

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.heightChanged", {
      height: 279.1,
    });
    expect(frame.iframe.style.height).toBe("280px");

    dispatchLifecycle(frame.iframe, "https://attacker.example", sessionId, "inner.heightChanged", {
      height: 900,
    });
    dispatchLifecycle(frame.iframe, innerOrigin, "wrong-session", "inner.heightChanged", {
      height: 900,
    });
    window.dispatchEvent(
      new MessageEvent("message", {
        data: createMoodleBridgeLifecycleMessage({
          sessionId,
          messageType: "inner.heightChanged",
          payload: { height: 900 },
        }),
        origin: innerOrigin,
        source: window,
      }),
    );
    expect(frame.iframe.style.height).toBe("280px");

    frame.destroy();
  });

  it("keeps authoring viewport-sized when height messages arrive", () => {
    const { frame, sessionId, innerOrigin } = createFrame(authoringConfig);

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.heightChanged", { height: 200 });

    expect(frame.iframe.style.height).toBe("100%");
    frame.destroy();
  });

  it("proxies allowlisted AJAX success and failure responses", async () => {
    const callMoodle = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce({
        exception: "moodle_exception",
        errorcode: "publicationstaleartifactrevision",
        message: "The saved Scaffold content changed before publication.",
        debuginfo: null,
      })
      .mockRejectedValueOnce(new Error("Network disconnected"));
    const { frame, sessionId, innerOrigin, postMessage } = createFrame(learnerConfig, callMoodle);

    dispatchRequest(frame.iframe, innerOrigin, sessionId, "request-1");
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(callMoodle).toHaveBeenCalledWith("mod_scaffold_get_payload", {
      cmid: 42,
      purpose: "learner",
    });
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
      kind: "response",
      requestId: "request-1",
      ok: true,
      result: { success: true },
    });

    dispatchRequest(frame.iframe, innerOrigin, sessionId, "request-2");
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
    expect(postMessage.mock.calls[1]?.[0]).toMatchObject({
      kind: "response",
      requestId: "request-2",
      ok: false,
      error: {
        kind: "moodle-service-error",
        message: "The saved Scaffold content changed before publication.",
        errorCode: "publicationstaleartifactrevision",
        debugInfo: null,
        exceptionName: "moodle_exception",
      },
    });

    dispatchRequest(frame.iframe, innerOrigin, sessionId, "request-3");
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
    expect(postMessage.mock.calls[2]?.[0]).toMatchObject({
      kind: "response",
      requestId: "request-3",
      ok: false,
      error: { kind: "unexpected-error", message: "Network disconnected" },
    });

    frame.destroy();
  });

  it.each(["detach", "replace", "reinitialize"])(
    "ends the old bridge lifetime on %s",
    async (transition) => {
      const added = vi.spyOn(window, "addEventListener");
      const removed = vi.spyOn(window, "removeEventListener");
      const success = deferred<unknown>();
      const failure = deferred<unknown>();
      const callMoodle = vi
        .fn()
        .mockReturnValueOnce(success.promise)
        .mockReturnValueOnce(failure.promise);
      const { mountMoodle } = await import("../moodle-entry");
      const container = document.createElement("div");
      const host = document.createElement("section");
      host.append(container);
      document.body.append(host);
      mountMoodle(container, learnerConfig, callMoodle);
      const iframe = requirePresent(container.querySelector("iframe"));
      const source = requirePresent(iframe.contentWindow);
      // Keep the old WindowProxy observable after removal to count attempted replies.
      const contentWindow = vi.spyOn(iframe, "contentWindow", "get").mockReturnValue(source);
      const postMessage = vi.spyOn(source, "postMessage").mockImplementation(() => undefined);
      const url = new URL(iframe.src);
      const sessionId = requirePresent(url.searchParams.get("sessionId"));
      dispatchRequest(iframe, url.origin, sessionId, "pending-success");
      dispatchRequest(iframe, url.origin, sessionId, "pending-failure");
      expect(callMoodle).toHaveBeenCalledTimes(2);

      if (transition === "detach") {
        host.remove();
      } else if (transition === "replace") {
        const replacement = document.createElement("div");
        container.replaceWith(replacement);
        mountMoodle(replacement, learnerConfig, vi.fn());
      } else {
        mountMoodle(container, learnerConfig, vi.fn());
      }

      dispatchRequest(iframe, url.origin, sessionId, "late-immediate");
      await Promise.resolve();
      dispatchRequest(iframe, url.origin, sessionId, "late-after-observer");
      dispatchLifecycle(iframe, url.origin, sessionId, "inner.fatalError", { message: "obsolete" });
      success.resolve({ success: true });
      failure.reject(new Error("deferred failure"));
      await Promise.resolve();

      const counts = {
        listeners:
          added.mock.calls.filter(([type]) => type === "message").length -
          removed.mock.calls.filter(([type]) => type === "message").length,
        frames: document.querySelectorAll("iframe").length,
        retainedOldFrame: Number(iframe.parentNode === container),
        dispatches: callMoodle.mock.calls.length - 2,
        replies: postMessage.mock.calls.length,
        alerts: container.querySelectorAll('[role="alert"]').length,
      };
      contentWindow.mockRestore();
      postMessage.mockRestore();
      added.mockRestore();
      removed.mockRestore();
      host.remove();
      await Promise.resolve();

      const current = transition === "detach" ? 0 : 1;
      expect(counts).toEqual({
        listeners: current,
        frames: current,
        retainedOldFrame: 0,
        dispatches: 0,
        replies: 0,
        alerts: 0,
      });
    },
  );

  it("shows fatal errors accessibly and removes listeners during cleanup", () => {
    const { container, frame, sessionId, innerOrigin } = createFrame(learnerConfig);

    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.fatalError", {
      message: "Scaffold could not start",
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Scaffold could not start",
    );

    frame.destroy();
    expect(container.children).toHaveLength(0);
    dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.fatalError", {
      message: "Should be ignored",
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(["same", "replaced"])(
    "handles synchronous ancestor reinsertion with a %s browsing context",
    async (transition) => {
      const pending = deferred<unknown>();
      const callMoodle = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue("new");
      const host = document.createElement("section");
      document.body.append(host);
      const { container, frame, sessionId, innerOrigin, postMessage } = createFrame(
        learnerConfig,
        callMoodle,
        host,
      );
      const source = requirePresent(frame.iframe.contentWindow);
      const contentWindow = vi.spyOn(frame.iframe, "contentWindow", "get").mockReturnValue(source);
      const replacementFrame = document.createElement("iframe");
      document.body.append(replacementFrame);
      const replacement = requirePresent(replacementFrame.contentWindow);
      const replacementPost = vi.spyOn(replacement, "postMessage");

      try {
        dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});
        dispatchRequest(frame.iframe, innerOrigin, sessionId, "pending");
        expect(callMoodle).toHaveBeenCalledTimes(1);
        expect(postMessage).toHaveBeenCalledTimes(1);

        host.remove();
        document.body.append(host);
        if (transition === "replaced") {
          contentWindow.mockReturnValue(replacement);
          dispatchRequest(frame.iframe, innerOrigin, sessionId, "stale", source);
        }
        dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});
        dispatchLifecycle(frame.iframe, innerOrigin, sessionId, "inner.ready", {});
        pending.resolve("original");
        await Promise.resolve();

        expect(callMoodle).toHaveBeenCalledTimes(1);
        expect(frame.iframe.parentNode).toBe(container);
        if (transition === "same") {
          expect(replacementPost).not.toHaveBeenCalled();
          expect(postMessage).toHaveBeenCalledTimes(2);
          expect(postMessage).toHaveBeenLastCalledWith(
            expect.objectContaining({ kind: "response", requestId: "pending" }),
            innerOrigin,
          );
        } else {
          expect(postMessage).toHaveBeenCalledTimes(1);
          expect(replacementPost).toHaveBeenCalledTimes(1);
          expect(replacementPost).toHaveBeenLastCalledWith(
            expect.objectContaining({ messageType: "outer.init", sessionId }),
            innerOrigin,
          );
          dispatchRequest(frame.iframe, innerOrigin, sessionId, "pending");
          await Promise.resolve();
          expect(callMoodle).toHaveBeenCalledTimes(2);
          expect(replacementPost).toHaveBeenCalledTimes(2);
          expect(replacementPost).toHaveBeenLastCalledWith(
            expect.objectContaining({ kind: "response", requestId: "pending", result: "new" }),
            innerOrigin,
          );
        }
      } finally {
        frame.destroy();
        contentWindow.mockRestore();
        postMessage.mockRestore();
        replacementPost.mockRestore();
      }
    },
  );
});

function createFrame(
  config: MoodleOuterBootstrapConfig,
  callMoodle = vi.fn(),
  parent: HTMLElement = document.body,
) {
  const container = document.createElement("div");
  parent.append(container);
  const frame = createIsolatedScaffoldFrame({ container, config, callMoodle });
  const url = new URL(frame.iframe.src);
  const sessionId = url.searchParams.get("sessionId") ?? "";
  const postMessage = vi.spyOn(requirePresent(frame.iframe.contentWindow), "postMessage");
  return { container, frame, sessionId, innerOrigin: url.origin, postMessage };
}

function dispatchLifecycle(
  iframe: HTMLIFrameElement,
  origin: string,
  sessionId: string,
  messageType: "inner.ready" | "inner.heightChanged" | "inner.fatalError",
  payload: Record<string, unknown>,
): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: {
        channel: SCAFFOLD_MOODLE_BRIDGE_CHANNEL,
        protocolVersion: SCAFFOLD_MOODLE_BRIDGE_PROTOCOL_VERSION,
        kind: "lifecycle",
        sessionId,
        messageType,
        payload,
      },
      origin,
      source: iframe.contentWindow,
    }),
  );
}

function dispatchRequest(
  iframe: HTMLIFrameElement,
  origin: string,
  sessionId: string,
  requestId: string,
  source = iframe.contentWindow,
): void {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: createMoodleAjaxRequest({
        sessionId,
        requestId,
        methodName: "mod_scaffold_get_payload",
        args: { cmid: 42, purpose: "learner" },
      }),
      origin,
      source,
    }),
  );
}

function deferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  let reject: ((reason: Error) => void) | undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve: requirePresent(resolve), reject: requirePresent(reject) };
}
