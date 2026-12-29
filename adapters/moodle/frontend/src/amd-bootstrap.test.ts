// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MoodleOuterBootstrapConfig } from "./types";

const config = {
  cmid: 42,
  scaffoldid: 7,
  surface: "learner",
  bundleUrl: "https://example.test/scaffold/moodle-ui.js",
  innerUrl: "https://example.test/scaffold/moodle-learner-inner.html",
  wwwroot: "https://example.test",
  sesskey: "sesskey",
  loadError: "Scaffold could not load.",
} satisfies MoodleOuterBootstrapConfig & { loadError: string };

afterEach(() => {
  document.body.innerHTML = "";
  document.head.querySelectorAll("script").forEach((script) => script.remove());
  delete window.ScaffoldMoodle;
  vi.resetModules();
});

describe("Moodle AMD bootstrap", () => {
  it("loads the configured module and mounts it after the script is ready", async () => {
    const { init } = await import("../../scaffold/amd/src/bootstrap.js");
    const root = document.createElement("div");
    root.id = "scaffold-root";
    document.body.append(root);
    const mountMoodle = vi.fn();
    const append = vi.spyOn(document.head, "append").mockImplementation(() => undefined);

    init(root.id, config);

    const script = append.mock.calls[0]?.[0];
    expect(script).toBeInstanceOf(HTMLScriptElement);
    if (!(script instanceof HTMLScriptElement)) throw new Error("Expected module script");
    expect(script.type).toBe("module");
    expect(script.src).toBe("https://example.test/scaffold/moodle-ui.js");

    window.ScaffoldMoodle = { mountMoodle };
    script.dispatchEvent(new Event("load"));

    await vi.waitFor(() => {
      expect(mountMoodle).toHaveBeenCalledOnce();
      expect(mountMoodle).toHaveBeenCalledWith(root, config, expect.any(Function));
    });
  });

  it.each([
    ["detach", "load"],
    ["detach", "error"],
    ["replace", "load"],
    ["replace", "error"],
    ["reinitialize", "old-first"],
    ["reinitialize", "new-first"],
    ["reinitialize", "error"],
  ])("ignores obsolete bootstrap work on %s (%s)", async (transition, completion) => {
    const { init } = await import("../../scaffold/amd/src/bootstrap.js");
    const root = document.createElement("div");
    root.id = "scaffold-root";
    document.body.append(root);
    const append = vi.spyOn(document.head, "append").mockImplementation(() => undefined);
    const log = vi.spyOn(window.console, "error").mockImplementation(() => undefined);
    const oldConfig = { ...config, bundleUrl: "/old.js", loadError: "obsolete" };
    const newConfig = { ...config, bundleUrl: "/new.js", loadError: "current" };
    init(root.id, oldConfig);
    let currentRoot = root;
    if (transition === "detach") {
      root.remove();
    } else {
      if (transition === "replace") {
        currentRoot = document.createElement("div");
        currentRoot.id = root.id;
        root.replaceWith(currentRoot);
      }
      init(currentRoot.id, newConfig);
    }
    const mountMoodle = vi.fn((target: HTMLElement) => {
      target.replaceChildren(document.createElement("iframe"));
    });
    window.ScaffoldMoodle = { mountMoodle };

    const emit = (index: number, type: string) => {
      const script = append.mock.calls[index]?.[0];
      if (!(script instanceof HTMLScriptElement)) throw new Error("Expected module script");
      script.dispatchEvent(new Event(type));
    };
    if (transition !== "detach" && completion !== "old-first") emit(1, "load");
    await Promise.resolve();
    emit(0, completion === "error" ? "error" : "load");
    await Promise.resolve();
    if (completion === "old-first") emit(1, "load");
    await Promise.resolve();
    await Promise.resolve();

    const counts = {
      staleMounts: mountMoodle.mock.calls.length - (transition === "detach" ? 0 : 1),
      frames: document.querySelectorAll("iframe").length,
      detachedFrames: root.isConnected ? 0 : root.querySelectorAll("iframe").length,
      alerts: root.querySelectorAll('[role="alert"]').length,
      errors: log.mock.calls.length,
    };
    append.mockRestore();
    log.mockRestore();
    if (transition !== "detach") {
      expect(mountMoodle).toHaveBeenCalledWith(currentRoot, newConfig, expect.any(Function));
    }
    expect(counts).toEqual({
      staleMounts: 0,
      frames: transition === "detach" ? 0 : 1,
      detachedFrames: 0,
      alerts: 0,
      errors: 0,
    });
  });
});
