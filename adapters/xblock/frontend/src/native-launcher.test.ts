// @vitest-environment node

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { constants, runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

class TestElement {
  innerHTML = "";
  isConnected = true;
}

let moduleId = 0;

function createModule() {
  let release!: () => void;
  let reject!: (error: Error) => void;
  const gate = new Promise<void>((resolveGate, rejectGate) => {
    release = resolveGate;
    reject = rejectGate;
  });
  const key = `scaffoldLauncherGate${moduleId++}`;
  vi.stubGlobal(key, gate);
  const body = `
    await globalThis[${JSON.stringify(key)}];
    export function renderBlock(target, data, runtime, element) {
      data.mount(target, runtime, element);
    }
  `;
  const url = `data:text/javascript,${encodeURIComponent(body)}`;
  // Use the same native module job to know when evaluation has settled.
  const settled = import(/* @vite-ignore */ url).catch(() => undefined);
  return {
    url,
    async finish(error?: Error) {
      if (error) reject(error);
      else release();
      await settled;
      await new Promise<void>((resolveTurn) => setImmediate(resolveTurn));
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["student", "ScaffoldStudentView", "student"],
  ["studio", "ScaffoldStudioView", "Studio"],
])("XBlock %s native launcher", (fileName, initializer, viewName) => {
  const source = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), `../../scaffold_xblock/static/${fileName}.js`),
    "utf8",
  );

  function setup() {
    const error = vi.fn();
    const launch: unknown = runInNewContext(
      `${source}\n${initializer};`,
      { Element: TestElement, console: { error } },
      { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
    );
    if (typeof launch !== "function") throw new Error(`Missing initializer ${initializer}`);
    return {
      launch: (runtime: object, element: unknown, data: object) => {
        launch(runtime, element, data);
      },
      error,
    };
  }

  it.each(["old first", "new first", "old rejection"])(
    "gives the newest launch exclusive ownership with %s",
    async (order) => {
      const { launch, error } = setup();
      const target = new TestElement();
      const old = createModule();
      const current = createModule();
      const other = createModule();
      const previousMount = vi.fn();
      const currentMount = vi.fn();
      const otherMount = vi.fn();
      const runtime = {};
      const element = { get: () => target };
      const otherTarget = new TestElement();
      const otherRuntime = {};

      launch(runtime, target, { outerUrl: old.url, mount: previousMount });
      launch(otherRuntime, otherTarget, { outerUrl: other.url, mount: otherMount });
      launch(runtime, element, { outerUrl: current.url, mount: currentMount });

      if (order === "old first") await old.finish();
      await current.finish();
      if (order === "new first") await old.finish();
      if (order === "old rejection") await old.finish(new Error("obsolete import"));
      await other.finish();

      expect(previousMount).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(target.innerHTML).toBe("");
      expect(runtime).toEqual({ element });
      expect(currentMount).toHaveBeenCalledExactlyOnceWith(target, runtime, element);
      expect(otherMount).toHaveBeenCalledExactlyOnceWith(otherTarget, otherRuntime, otherTarget);
    },
  );

  it.each(["success", "failure"])(
    "ignores detached import %s and allows reinit",
    async (outcome) => {
      const { launch, error } = setup();
      const target = new TestElement();
      const old = createModule();
      const mount = vi.fn();
      launch({}, target, { outerUrl: old.url, mount });

      target.isConnected = false;
      await old.finish(outcome === "failure" ? new Error("detached import") : undefined);
      expect(mount).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(target.innerHTML).toBe("");

      target.isConnected = true;
      const fresh = createModule();
      const runtime = {};
      launch(runtime, target, { outerUrl: fresh.url, mount });
      await fresh.finish();
      expect(mount).toHaveBeenCalledExactlyOnceWith(target, runtime, target);
    },
  );

  it.each(["import", "render"])("reports a current %s failure", async (boundary) => {
    const { launch, error } = setup();
    const target = new TestElement();
    const current = createModule();
    const defect = new Error("current launch failed");
    launch({}, target, {
      outerUrl: current.url,
      mount() {
        throw defect;
      },
    });
    await current.finish(boundary === "import" ? defect : undefined);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      `Failed to load Scaffold ${viewName} view:`,
      defect,
    );
    expect(target.innerHTML).toContain('role="alert"');
  });

  it("reports a missing module URL and renders an alert on the unwrapped host element", async () => {
    const target = new TestElement();
    const element = { get: vi.fn(() => target) };
    const runtime = {};
    const error = vi.fn();
    runInNewContext(`${source}\n${initializer}(runtime, element, {});`, {
      Element: TestElement,
      element,
      runtime,
      console: { error },
    });

    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(error).toHaveBeenCalledWith(
      `Failed to load Scaffold ${viewName} view:`,
      expect.objectContaining({ message: `Scaffold ${viewName} payload is missing outerUrl.` }),
    );
    expect(element.get).toHaveBeenCalledExactlyOnceWith(0);
    expect(runtime).toEqual({ element });
    expect(target.innerHTML).toContain('role="alert"');
    expect(target.innerHTML).toContain("Please refresh the page.");
  });

  it("reports an unwrap failure with the original error", async () => {
    const defect = new Error("Failed to obtain the native XBlock element");
    const error = vi.fn();
    runInNewContext(`${source}\n${initializer}({}, element, {});`, {
      Element: TestElement,
      element: {
        get() {
          throw defect;
        },
      },
      console: { error },
    });

    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledExactlyOnceWith(
        `Failed to load Scaffold ${viewName} view:`,
        defect,
      ),
    );
  });
});
