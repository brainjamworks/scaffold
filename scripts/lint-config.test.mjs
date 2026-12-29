import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const workspaces = [
  "packages/core",
  "packages/contracts",
  "packages/grading",
  "apps/playground",
  "adapters/moodle",
  "adapters/xblock",
];

const badHooks = `
  import { useEffect, useRef, useState } from "react";
  export function Broken({ value, items }: { value: number; items: number[] }) {
    const ref = useRef(0);
    const [count, setCount] = useState(0);
    if (value) useRef(0);
    useEffect(() => {
      setCount(value);
    }, []);
    if (count !== value) setCount(value);
    items.push(value);
    return <div>{ref.current}{Date.now()}</div>;
  }
  export function Mutates({ item }: { item: { value: number } }) {
    item.value = 1;
    return <div>{item.value}</div>;
  }
  export function RenderUpdate() {
    const [count, setCount] = useState(0);
    setCount(count + 1);
    return <div>{count}</div>;
  }
`;

const goodHooks = `
  import { useEffect, useRef } from "react";
  export function Example({ value }: { value: number }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
      ref.current?.setAttribute("data-value", String(value));
    }, [value]);
    return <div ref={ref}>{value}</div>;
  }
`;

const badTypes = `
  export function broken(input: unknown, explicit: any, optional?: string) {
    Promise.resolve(input);
    [input].forEach(async (item) => { await Promise.resolve(item); });
    return [input as string, explicit, optional!];
  }
  export function missing(value: "a" | "b") {
    switch (value) {
      case "a": return 1;
      default: return 0;
    }
  }
  // oxlint-disable-next-line no-debugger
  export const marker = 1;
`;

const goodTypes = `
  export async function checked(input: unknown, optional?: string) {
    const value = await Promise.resolve(input);
    return [typeof value === "string" ? value : "", optional ?? ""];
  }
  export function complete(value: "a" | "b") {
    switch (value) {
      case "a": return 1;
      case "b": return 2;
    }
  }
`;

const strictTypes = `
  export function implicit(value) { return value; }
  export const exact: { value?: string } = { value: undefined };
  export function indexed(values: string[]): string { return values[0]; }
  export const required: string = undefined;
  export function unused(parameter: number) {
    const local = 0;
    return 1;
  }
  // @ts-expect-error
  export const stale = true;
  export function fallthrough(value: number) {
    switch (value) {
      case 1: console.log(value);
      default: return value;
    }
  }
`;

async function createFixture(t, files) {
  const cwd = await mkdtemp(path.join(tmpdir(), "scaffold-lint-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const checkedIn = [
    "vite.config.ts",
    "scripts/lint-rules.ts",
    "scripts/scaffold-lint-plugin.mjs",
    "tsconfig.json",
    ...workspaces.map((workspace) => `${workspace}/tsconfig.json`),
  ];
  await Promise.all([
    ...checkedIn.map(async (file) => {
      await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
      await copyFile(path.join(root, file), path.join(cwd, file));
    }),
    ...Object.entries(files).map(async ([file, contents]) => {
      await mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
      await writeFile(path.join(cwd, file), contents);
    }),
    symlink(path.join(root, "node_modules"), path.join(cwd, "node_modules"), "junction"),
    ...workspaces.map(async (workspace) => {
      await mkdir(path.join(cwd, workspace), { recursive: true });
      await symlink(
        path.join(root, workspace, "node_modules"),
        path.join(cwd, workspace, "node_modules"),
        "junction",
      );
    }),
    writeFile(path.join(cwd, "package.json"), '{"private":true,"type":"module"}'),
  ]);
  return cwd;
}

function run(cwd, bin, args) {
  const result = spawnSync(path.join(root, "node_modules/.bin", bin), args, {
    cwd,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return result;
}

function lint(cwd, files, status = 0) {
  const result = run(cwd, "vp", ["lint", "--threads", "2", "-f", "json", ...files]);
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout).diagnostics;
}

function rule(diagnostic) {
  return (
    diagnostic.code?.match(/\(([^)]+)\)$/)?.[1] ||
    (/^Unused (?:eslint|oxlint)-disable directive/.test(diagnostic.message)
      ? "unused-disable"
      : diagnostic.code)
  );
}

function expectRules(diagnostics, file, expected) {
  const actual = new Set(diagnostics.filter((item) => item.filename === file).map(rule));
  for (const name of expected)
    assert.ok(actual.has(name), `${file}: expected ${name}, saw ${[...actual].join(", ")}`);
}

test("source, tests and adapters retain React and typed rules across lint overrides", async (t) => {
  const directories = [
    "packages/core/src/ui/components/app",
    "packages/core/src/editor/assessment/quiz",
    "apps/playground/src",
    "adapters/moodle/frontend/src",
    "adapters/xblock/frontend/src",
  ];
  const files = Object.fromEntries(
    directories.flatMap((directory) => [
      [`${directory}/bad.tsx`, badHooks + badTypes],
      [`${directory}/bad.test.tsx`, badHooks + badTypes],
      [`${directory}/good.tsx`, goodHooks + goodTypes],
      [`${directory}/good.test.tsx`, goodHooks + goodTypes],
    ]),
  );
  const cwd = await createFixture(t, files);
  const diagnostics = lint(cwd, Object.keys(files), 1);
  for (const file of Object.keys(files)) {
    if (path.basename(file).startsWith("good")) {
      assert.deepEqual(
        diagnostics.filter((item) => item.filename === file),
        [],
        file,
      );
      continue;
    }
    expectRules(diagnostics, file, [
      "exhaustive-deps",
      "rules-of-hooks",
      "immutability",
      "purity",
      "refs",
      "set-state-in-effect",
      "set-state-in-render",
      "no-floating-promises",
      "no-misused-promises",
      "switch-exhaustiveness-check",
      "no-unsafe-type-assertion",
      "no-explicit-any",
      "no-non-null-assertion",
      "unused-disable",
    ]);
    for (const item of diagnostics.filter((diagnostic) => diagnostic.filename === file)) {
      assert.equal(item.severity, rule(item) === "exhaustive-deps" ? "error" : "warning", file);
    }
  }
  assert.ok(
    diagnostics.every((item) => !item.code?.startsWith("typescript(TS")),
    JSON.stringify(diagnostics.filter((item) => item.code?.startsWith("typescript(TS"))),
  );
});

test("strict TypeScript flags apply across the workspace and the node:test exception stays narrow", async (t) => {
  const strictFiles = workspaces.map(
    (workspace) =>
      `${workspace}/${workspace.startsWith("adapters/") ? "frontend/src" : "src"}/strict.ts`,
  );
  const registration = "scripts/registration.test.mjs";
  const floating = "scripts/floating.mjs";
  const files = {
    ...Object.fromEntries(strictFiles.map((file) => [file, strictTypes])),
    [registration]: 'import test from "node:test";\ntest("registration", () => {});',
    [floating]: "Promise.resolve(1);",
  };
  const cwd = await createFixture(t, files);
  const diagnostics = lint(cwd, Object.keys(files), 1);
  for (const file of strictFiles) {
    expectRules(diagnostics, file, ["TS7006", "TS2375", "TS2322", "TS7029", "TS6133", "TS2578"]);
    assert.equal(
      diagnostics.filter((item) => item.filename === file && rule(item) === "TS2322").length,
      2,
    );
  }
  expectRules(diagnostics, floating, ["no-floating-promises"]);
  assert.deepEqual(
    diagnostics.filter((item) => item.filename === registration),
    [],
  );
});

test("Core's overlapping import boundaries retain their specific exceptions and errors", async (t) => {
  const core = "packages/core/src";
  const app = `${core}/ui/components/app`;
  const course = `${core}/ui/components/course`;
  const neutral = `${core}/ui/icons`;
  const assessment = `${core}/editor/blocks/assessment`;
  const assessmentChrome = `${core}/editor/assessment/shared/chrome`;
  const selection = `${core}/editor/selection`;
  const movedOwners = [
    "shared/runtime/use-assessment-block-setup.ts",
    "shared/runtime/use-assessment-runtime.ts",
    "quiz/use-quiz-runtime-controller.ts",
  ];
  const raw = 'export { TextSelection } from "@tiptap/pm/state";';
  const mixed = `
    import { TextSelection } from "@tiptap/pm/state";
    import * as icons from "@phosphor-icons/react";
    export { TextSelection, icons };
  `;
  const runtime = 'import { runtime } from "@/runtime/assessment"; export { runtime };';
  const runtimeType =
    'import type { Runtime } from "@/runtime/assessment"; export type { Runtime };';
  const courseImport = 'import { course } from "@/ui/components/course/probe"; export { course };';
  const appImport = 'import { app } from "@/ui/components/app/probe"; export { app };';
  const host =
    'import { useAssessmentPort } from "@/host/providers/ScaffoldServicesProvider"; export { useAssessmentPort };';
  const files = {
    [`${core}/runtime/assessment.ts`]: "export const runtime = 0; export type Runtime = number;",
    [`${core}/host/providers/ScaffoldServicesProvider.ts`]:
      "export function useAssessmentPort() {}",
    [`${app}/probe.ts`]: "export const app = 0;",
    [`${course}/probe.ts`]: "export const course = 0;",
    [`${app}/bad.ts`]: mixed + courseImport,
    [`${course}/bad.ts`]: mixed + appImport,
    [`${neutral}/bad.ts`]: mixed + courseImport,
    [`${assessment}/bad.ts`]: mixed + runtime + host,
    [`${assessmentChrome}/RichFeedbackRuntimePopover.tsx`]: mixed + runtime + host,
    [`${assessmentChrome}/good.ts`]: runtimeType,
    [`${assessmentChrome}/good.test.tsx`]: runtime,
    ...Object.fromEntries(
      movedOwners.flatMap((file) => [
        [`${core}/editor/assessment/${file}`, mixed + runtime + host],
        [`${assessment}/${file}`, mixed + runtime + host],
      ]),
    ),
    [`${assessment}/good.ts`]: runtimeType,
    [`${assessment}/good.test.ts`]: runtime,
    [`${assessment}/__tests__/good.ts`]: runtime,
    [`${assessment}/good.spec.ts`]: runtime,
    [`${selection}/bad.ts`]: mixed,
    [`${selection}/good.ts`]:
      'import { TextSelection } from "@tiptap/pm/state"; export { TextSelection };',
    [`${core}/good.test.ts`]:
      'import { TextSelection } from "@tiptap/pm/state"; export { TextSelection };',
    [`${core}/reexport.ts`]: raw,
  };
  const cwd = await createFixture(t, files);
  const diagnostics = lint(cwd, Object.keys(files), 1);
  const restricted = diagnostics.filter((item) => rule(item) === "no-restricted-imports");
  assert.deepEqual(
    diagnostics.filter((item) => rule(item) !== "no-restricted-imports"),
    [],
  );
  assert.ok(restricted.every((item) => item.severity === "error"));
  const expectedCounts = {
    [`${app}/bad.ts`]: 3,
    [`${course}/bad.ts`]: 3,
    [`${neutral}/bad.ts`]: 3,
    [`${assessment}/bad.ts`]: 4,
    [`${assessmentChrome}/RichFeedbackRuntimePopover.tsx`]: 4,
    ...Object.fromEntries(
      movedOwners.flatMap((file) => [
        [`${core}/editor/assessment/${file}`, 2],
        [`${assessment}/${file}`, 4],
      ]),
    ),
    [`${selection}/bad.ts`]: 1,
    [`${core}/reexport.ts`]: 1,
  };
  for (const file of Object.keys(files)) {
    assert.equal(
      restricted.filter((item) => item.filename === file).length,
      expectedCounts[file] ?? 0,
      file,
    );
  }
});

test("CI loads Scaffold's plugin and enforces the policies at their intended boundaries", async (t) => {
  const shell = "packages/core/src/editor/shell/bubbles/block/actions";
  const broken = `${shell}/unsafe.ts`;
  const corrected = `${shell}/checked.ts`;
  const contract = `${shell}/contract.test.ts`;
  const owner = "packages/core/src/document/model/commands/owner.ts";
  const productionStub = `
    import type { Editor } from "@tiptap/core";
    import { Result as Outcome } from "better-result";
    export function deleteBlock(editor: Editor) {
      editor.commands.deleteRange({ from: 1, to: 2 });
      return editor.chain().focus().insertContentAt(1, "fixture").run();
    }
    export function mount() { throw new Error("Not implemented"); }
    export const binding = {
      ownerId: "owner",
      eventSource: { subscribe: () => () => {} },
      stateReader: { read: () => true },
      commandExecutor: { execute: async () => Outcome.ok() },
    };
    export const unsafe = () => Outcome.try(() => JSON.parse("{}")).unwrap();
    export const asyncUnsafe = async () => (await Outcome.tryPromise(async () => 1)).unwrap();
  `;
  const files = {
    [broken]:
      productionStub +
      `
      // oxlint-disable-next-line no-debugger
      debugger;
      // @ts-expect-error
      export const wrong: string = 1;
      export function load(read: () => string) {
        try { return read(); } catch { return undefined; }
      }
      export function empty(read: () => void) {
        try { read(); } catch {}
      }
      export const dropped = Promise.reject(new Error("load")).catch(() => {});
    `,
    [corrected]: `
      import type { Editor } from "@tiptap/core";
      import { Result as Outcome } from "better-result";
      import { z } from "zod";
      import { applyCheckedEdit } from "./checked-api";
      export function edit(editor: Editor) {
        editor.can().chain().deleteRange({ from: 1, to: 2 }).run();
        applyCheckedEdit(editor);
        editor.chain().focus().setTextSelection(1).run();
      }
      export const readSchema = z.string().optional().unwrap();
      export function checked(read: () => string) {
        const result = Outcome.try(read);
        if (result.isErr()) return result;
        return Outcome.ok(result.value);
      }
      export function invariant(outcome: { unwrap: () => string }) {
        return outcome.unwrap();
      }
      export function local(Outcome: { try: (read: () => number) => { unwrap: () => number } }) {
        return Outcome.try(() => 1).unwrap();
      }
      export function load(read: () => string, report: (error: unknown) => void) {
        try { return read(); } catch (error) { report(error); return false; }
      }
      export function validUrl(input: string) {
        try { return new URL(input).protocol === "https:"; } catch { return false; }
      }
      export function observe(report: (error: unknown) => void) {
        return Promise.reject(new Error("load")).catch(report);
      }
      export function bind(authority: {
        subscribe: (listener: () => void) => () => void;
        read: () => boolean;
        run: () => void;
      }) {
        return {
          ownerId: "owner",
          eventSource: { subscribe: (listener: () => void) => authority.subscribe(listener) },
          stateReader: { read: () => authority.read() },
          commandExecutor: { execute: async () => { authority.run(); return Outcome.ok(); } },
        };
      }
    `,
    [`${shell}/checked-api.ts`]: `
      import type { Editor } from "@tiptap/core";
      export function applyCheckedEdit(editor: Editor) {
        editor.commands.focus();
      }
    `,
    [contract]:
      productionStub +
      `
      // oxlint-disable-next-line no-constant-condition -- Type-only assertions stay unreachable.
      if (false) {
        // @ts-expect-error The control command contract rejects a numeric owner.
        const owner: string = 1;
        String(owner);
      }
    `,
    [owner]: `
      import type { Editor } from "@tiptap/core";
      export function edit(editor: Editor) {
        return editor.commands.deleteRange({ from: 1, to: 2 });
      }
    `,
  };
  const cwd = await createFixture(t, files);
  const diagnostics = lint(cwd, Object.keys(files));
  const expected = [
    "ban-ts-comment",
    "explain-lint-disable",
    "no-direct-fallible-unwrap",
    "no-direct-fallible-unwrap",
    "no-discarded-catch",
    "no-discarded-catch",
    "no-empty",
    "no-fake-control-binding",
    "no-fake-control-binding",
    "no-placeholder-throw",
    "use-checked-structural-edit",
    "use-checked-structural-edit",
  ];
  assert.deepEqual(
    diagnostics
      .filter((item) => item.filename === broken)
      .map(rule)
      .toSorted(),
    expected.toSorted(),
    JSON.stringify(diagnostics),
  );
  assert.ok(diagnostics.every((item) => item.severity === "warning"));
  assert.deepEqual(
    diagnostics.filter((item) => item.filename !== broken),
    [],
  );
});

test("C2 detects partial bindings, swallowed rejections and aliased Tiptap edits", async (t) => {
  const shell = "packages/core/src/editor/shell/bubbles/block/actions";
  const binding = `
    import { Result } from "better-result";
    type ControlBindingRegistry = { register: (binding: object) => void };
    export function mount(registry: ControlBindingRegistry, ownerId: string) {
      registry.register({ ownerId, commandExecutor: { async execute() { return Result.ok(); } } });
      registry.register({ ownerId, eventSource: { subscribe() { return () => { return; }; } } });
    }
  `;
  const fixtures = {
    [`${shell}/binding.ts`]: [binding, ["no-fake-control-binding", "no-fake-control-binding"]],
    [`${shell}/binding.test.ts`]: [binding, []],
    [`${shell}/valid-bindings.ts`]: [
      `
      import { Result } from "better-result";
      export const unrelated = { register: (input: unknown) => input };
      unrelated.register({ subscribe: () => () => {}, execute: () => Result.ok() });
      export const reader = { ownerId: "owner", stateReader: { read: () => true } };
      export function events(subscribe: (listener: () => void) => () => void) {
        return { ownerId: "owner", eventSource: { subscribe: (listener: () => void) => subscribe(listener) } };
      }
      export const commands = { ownerId: "owner", commandExecutor: { execute: async () => {
        console.log("executed");
        return Result.ok();
      } } };
    `,
      [],
    ],
    [`${shell}/command-results.ts`]: [
      `
      import { Result } from "better-result";
      export function commands(owner: {
        apply: () => void;
        subscribe: (listener: () => void) => () => void;
        read: () => boolean;
      }) {
        return [
          { ownerId: "partial", commandExecutor: { execute: async () => Result.ok(owner.apply()) } },
          {
            ownerId: "full",
            eventSource: { subscribe: (listener: () => void) => owner.subscribe(listener) },
            stateReader: { read: () => owner.read() },
            commandExecutor: { execute: async () => { return Result.ok(owner.apply()); } },
          },
        ];
      }
      `,
      [],
    ],
    [`${shell}/local-errors.ts`]: [
      `
      export function supplied(Error: new (message: string) => object) {
        throw new Error("Not implemented");
      }
      export function nested() {
        class Error {
          constructor(public message: string) {}
        }
        throw new Error("TODO");
      }
      `,
      [],
    ],
    [`${shell}/rejection.ts`]: [
      `
      export function discardBare(error: Error) {
        return Promise.reject(error).catch(() => { return; });
      }
      export function discard(error: Error) {
        const pending = Promise.reject(error);
        return pending.then(String).catch(() => { return; });
      }
      export function discardVoid(error: Error) {
        return Promise.reject(error).catch(() => void 0);
      }
      async function load() { throw new Error("load"); }
      export const ignored = load().catch(async () => { ; });
      export function typed(pending: Promise<number>) {
        return pending.catch(() => undefined);
      }
      const tails = new Map<string, Promise<void>>();
      export function queued(key: string) {
        const tail = tails.get(key) ?? Promise.resolve();
        return tail.catch(() => undefined);
      }
      export function synchronous(read: () => number) {
        try { return read(); } catch { return void 0; }
      }
    `,
      Array(7).fill("no-discarded-catch"),
    ],
    [`${shell}/handled.ts`]: [
      `
      export const hooks = { catch: (handler: () => void) => handler };
      hooks.catch(() => {});
      export function maybeHooks(optional?: typeof hooks) {
        return (optional ?? hooks).catch(() => {});
      }
      export function shadow(Promise: { reject: (error: Error) => typeof hooks }) {
        return Promise.reject(new Error("fixture")).catch(() => {});
      }
      export function reject(error: Error) {
        return Promise.reject(error).catch((cause) => Promise.reject(cause));
      }
      export function rethrow(error: Error) {
        return Promise.reject(error).catch((cause) => { throw cause; });
      }
      export function observed(error: Error, record: (cause: unknown) => number) {
        return Promise.reject(error).catch((cause) => void record(cause));
      }
    `,
      [],
    ],
    [`${shell}/structural.ts`]: [
      `
      import type { Editor as TiptapEditor } from "@tiptap/react";
      export function edit(instance: TiptapEditor) {
        const alias = instance;
        const commands = alias.commands;
        const remove = commands.deleteRange;
        remove({ from: 1, to: 2 });
        const chain = alias.chain().focus();
        return chain.insertContentAt(1, "fixture").run();
      }
    `,
      ["use-checked-structural-edit", "use-checked-structural-edit"],
    ],
    [`${shell}/unrelated.ts`]: [
      `
      export function edit(editor: { commands: { deleteRange: (range: object) => void } }) {
        editor.commands.deleteRange({ from: 1, to: 2 });
      }
    `,
      [],
    ],
  };
  const cwd = await createFixture(
    t,
    Object.fromEntries(Object.entries(fixtures).map(([file, [source]]) => [file, source])),
  );
  const diagnostics = lint(cwd, Object.keys(fixtures));
  const actual = Object.fromEntries(
    Object.keys(fixtures).map((file) => [
      file,
      diagnostics
        .filter((item) => item.filename === file)
        .map(rule)
        .toSorted(),
    ]),
  );
  assert.deepEqual(
    actual,
    Object.fromEntries(
      Object.entries(fixtures).map(([file, [, expected]]) => [file, expected.toSorted()]),
    ),
  );
  assert.ok(diagnostics.every((item) => item.severity === "warning"));
});
