// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createXBlockBridgeLifecycleMessage,
  createXBlockBridgeRequest,
  type XBlockBridgeRequestType,
} from "./bridge/protocol";
import { renderBlock } from "./student-entry";
import { requirePresent } from "./test-support/require-present";
import type { ScaffoldXBlockOuterData } from "./types";

const artifact = { id: "usage-v1", title: "Scaffold", mode: "page" } as const;
const data: ScaffoldXBlockOuterData = {
  innerUrl: "https://scaffold.test/student-inner.html",
  artifactAccess: { status: "supported", artifact },
  learnerPublication: { status: "supported", learnerContent: { type: "doc", content: [] } },
  artifact: { ...artifact, content: { type: "doc", content: [] } },
};
const confirmed = { success: true, deliveryStatus: null };

function mount(container: HTMLElement) {
  const runtime = {
    handlerUrl: (_element: unknown, name: string) => `https://openedx.test/${name}`,
  };
  const frame = renderBlock(container, data, runtime);
  const iframe = requirePresent(container.querySelector("iframe"));
  const source = requirePresent(iframe.contentWindow);
  const postMessage = vi.spyOn(source, "postMessage").mockImplementation(() => {});
  const sessionId = requirePresent(new URL(iframe.src).searchParams.get("sessionId"));
  return {
    frame,
    iframe,
    postMessage,
    ready() {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          origin: "https://scaffold.test",
          data: createXBlockBridgeLifecycleMessage({
            type: "inner.ready",
            sessionId,
            payload: {},
          }),
        }),
      );
    },
    request(type: XBlockBridgeRequestType, requestId: string) {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          origin: "https://scaffold.test",
          data: createXBlockBridgeRequest({ type, requestId, sessionId, payload: {} }),
        }),
      );
    },
  };
}

function createDeferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function setup() {
  const container = document.createElement("div");
  document.body.append(container);
  const bootstrap = createDeferred();
  const retry = createDeferred();
  const delivery = vi
    .fn<() => Promise<unknown>>()
    .mockReturnValueOnce(bootstrap.promise)
    .mockReturnValueOnce(retry.promise)
    .mockResolvedValue(confirmed);
  const handler = vi.fn(async (url: string) => ({
    ok: true,
    json: () =>
      url.endsWith("/retry_assessment_grade_delivery")
        ? delivery()
        : Promise.resolve({ success: true }),
  }));
  vi.stubGlobal("fetch", handler);
  return { container, bootstrap, retry, delivery, handler };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  document.body.replaceChildren();
  await vi.advanceTimersByTimeAsync(0);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("learner outer entry with its real iframe and message bridge", () => {
  it.each(["malformed", "rejected"])(
    "recovers from a %s bootstrap on a fresh grade request",
    async (failure) => {
      const { container, bootstrap, retry, delivery, handler } = setup();
      const mounted = mount(container);
      mounted.request("assessment.submit", "original");
      if (failure === "malformed") bootstrap.resolve({ success: true });
      else bootstrap.reject(new Error("transport failed"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mounted.postMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          requestId: "original",
          error: expect.objectContaining({ code: "grade_delivery_unconfirmed" }),
        }),
        "https://scaffold.test",
      );

      mounted.request("learnerActivity.load", "activity");
      mounted.request("assessment.check", "check");
      mounted.request("assessment.submit", "submit");
      await vi.advanceTimersByTimeAsync(0);
      expect(delivery).toHaveBeenCalledTimes(2);
      expect(handler).toHaveBeenCalledTimes(3);

      retry.resolve(confirmed);
      await vi.advanceTimersByTimeAsync(0);
      expect(handler.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
        "/retry_assessment_grade_delivery",
        "/retry_assessment_grade_delivery",
        "/load_learner_activity",
        "/check_assessment",
        "/submit_assessment",
      ]);
      expect(mounted.postMessage.mock.calls.map(([message]) => message.requestId)).toEqual([
        "original",
        "activity",
        "check",
        "submit",
      ]);
    },
  );

  it("bounds recovery without releasing grade commands while the handler remains pending", async () => {
    const { container, bootstrap, retry, delivery, handler } = setup();
    bootstrap.resolve({ success: false });
    const mounted = mount(container);
    await vi.advanceTimersByTimeAsync(0);
    mounted.request("assessment.submit", "recovery");
    await vi.advanceTimersByTimeAsync(4_999);
    expect(mounted.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    mounted.request("assessment.submit", "pending");
    mounted.request("learnerActivity.load", "independent");
    await vi.advanceTimersByTimeAsync(0);
    expect(delivery).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(3);
    expect(
      mounted.postMessage.mock.calls.map(([message]) => [message.requestId, message.error?.code]),
    ).toEqual([
      ["recovery", "grade_delivery_unconfirmed"],
      ["pending", "grade_delivery_unconfirmed"],
      ["independent", undefined],
    ]);

    retry.resolve(confirmed);
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(3);
    mounted.request("assessment.submit", "after-confirmation");
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(4);
  });

  it("does not start a competing grade retry when remounting the same block", async () => {
    const { container, bootstrap, handler } = setup();
    const old = mount(container);
    old.request("assessment.submit", "old");
    const fresh = mount(container);
    fresh.request("assessment.submit", "fresh");
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(1);

    bootstrap.resolve(confirmed);
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(old.postMessage).not.toHaveBeenCalled();
    expect(fresh.postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ requestId: "fresh", result: { success: true } }),
      "https://scaffold.test",
    );
  });

  it("ignores a handler response after the frame has been replaced", async () => {
    const { container, bootstrap, handler } = setup();
    const activity = createDeferred();
    bootstrap.resolve(confirmed);
    const old = mount(container);
    await vi.advanceTimersByTimeAsync(0);
    handler.mockResolvedValueOnce({ ok: true, json: () => activity.promise });
    old.request("learnerActivity.load", "in-flight");
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(2);
    container.replaceChildren(document.createElement("iframe"));
    activity.resolve({ success: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(old.postMessage).not.toHaveBeenCalled();
  });

  it.each([
    { moved: "root", outcome: "success" },
    { moved: "root", outcome: "failure" },
    { moved: "ancestor", outcome: "success" },
    { moved: "ancestor", outcome: "failure" },
  ])("retires a synchronously moved $moved before a late $outcome", async ({ moved, outcome }) => {
    const { container, bootstrap, handler } = setup();
    const ancestor = document.createElement("div");
    ancestor.append(container);
    const destination = document.createElement("div");
    document.body.append(ancestor, destination);
    const addListener = vi.spyOn(window, "addEventListener");
    const removeListener = vi.spyOn(window, "removeEventListener");
    const old = mount(container);
    old.ready();
    expect(old.postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ messageType: "outer.init" }),
      "https://scaffold.test",
    );
    old.postMessage.mockClear();
    old.request("learnerActivity.load", "queued");

    destination.append(moved === "root" ? container : ancestor);
    expect(container.isConnected).toBe(true);
    if (outcome === "success") bootstrap.resolve(confirmed);
    else bootstrap.reject(new Error("late bootstrap failure"));
    await vi.advanceTimersByTimeAsync(0);

    expect(container.querySelectorAll("iframe")).toHaveLength(0);
    expect(old.frame.isActive()).toBe(false);
    const messageListeners = addListener.mock.calls.filter(([type]) => type === "message");
    expect(messageListeners).toHaveLength(1);
    for (const [type, listener] of messageListeners) {
      expect(removeListener).toHaveBeenCalledWith(type, listener);
    }
    old.ready();
    expect(old.postMessage).not.toHaveBeenCalled();
    expect(handler).toHaveBeenCalledTimes(1);

    const fresh = mount(container);
    fresh.ready();
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(fresh.postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ messageType: "outer.init" }),
      "https://scaffold.test",
    );
  });

  it.each(["mount", "iframe", "replacement", "destroy"] as const)(
    "discards queued work on %s removal and serves a fresh attachment",
    async (removal) => {
      const { container, bootstrap, retry, handler } = setup();
      const removeListener = vi.spyOn(window, "removeEventListener");
      const old = mount(container);
      old.request("learnerActivity.load", "stale");
      old.request("assessment.submit", "stale-grade");

      if (removal === "mount") {
        container.remove();
        document.body.append(container);
      }
      if (removal === "iframe") {
        old.iframe.remove();
        container.append(old.iframe);
      }
      if (removal === "replacement") container.replaceChildren(document.createElement("iframe"));
      if (removal === "destroy") old.frame.destroy();

      await vi.advanceTimersByTimeAsync(0);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(removeListener).toHaveBeenCalledWith("message", expect.any(Function));
      expect(vi.getTimerCount()).toBe(0);

      bootstrap.resolve(confirmed);
      await vi.advanceTimersByTimeAsync(0);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(old.postMessage).not.toHaveBeenCalled();

      const fresh = mount(container);
      old.request("assessment.submit", "old-session");
      fresh.request("assessment.submit", "fresh");
      retry.resolve(confirmed);
      await vi.advanceTimersByTimeAsync(0);
      expect(handler).toHaveBeenCalledTimes(3);
      expect(fresh.postMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ requestId: "fresh", result: { success: true } }),
        "https://scaffold.test",
      );
    },
  );
});
