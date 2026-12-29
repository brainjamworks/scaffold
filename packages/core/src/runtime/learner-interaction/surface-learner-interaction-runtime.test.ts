import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
} from "@scaffold/contracts";
import { Result } from "better-result";
import { expect, it, vi } from "vite-plus/test";

import type {
  ControlCommandRequest,
  ControlCommandResult,
  ControlEvent,
  ControlEventListener,
  EventSource,
} from "@/document/control-binding/control-binding";
import { createControlBindingRegistry } from "@/document/control-binding/control-binding-registry";
import type { PresentationGateObservationSnapshot } from "@/runtime/presentation/presentation-progression-gate";

import type {
  CompiledControlEventReference,
  CompiledLearnerInteractionRule,
  CompiledSurfaceLearnerInteractionProgram,
} from "@/learner-interaction/model";
import { createLearnerInteractionEventKey } from "@/learner-interaction/model";
import { createSurfaceLearnerInteractionRuntime } from "./surface-learner-interaction-runtime";

function fixtureId(label: string): string {
  // Retain readable prefixes and make long labels distinct within the fixed-width ID.
  const suffix = Array.from(label)
    .reduce((hash, character) => (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0, 0)
    .toString(36);
  return `${label.slice(0, 12 - suffix.length).padEnd(12 - suffix.length, "0")}${suffix}`;
}

const SURFACE_ID = EmbeddedNodeIdSchema.parse(fixtureId("surface-runtime"));
const OWNER_A_ID = EmbeddedNodeIdSchema.parse("owner-a00000");
const OWNER_B_ID = EmbeddedNodeIdSchema.parse("owner-b00000");
const TARGET_A_ID = EmbeddedNodeIdSchema.parse("target-a0000");
const TARGET_B_ID = EmbeddedNodeIdSchema.parse("target-b0000");

function createTestEventSource() {
  const listeners = new Set<ControlEventListener>();
  let subscriptionsStarted = 0;
  let unsubscriptionsCompleted = 0;
  const eventSource: EventSource = {
    subscribe(listener) {
      subscriptionsStarted += 1;
      listeners.add(listener);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(listener);
        unsubscriptionsCompleted += 1;
      };
    },
  };
  return {
    eventSource,
    emit(event: ControlEvent) {
      return [...listeners].map((listener) => listener(event));
    },
    emitVoid(event: ControlEvent) {
      for (const listener of [...listeners]) listener(event);
    },
    get listenerCount() {
      return listeners.size;
    },
    get subscriptionsStarted() {
      return subscriptionsStarted;
    },
    get unsubscriptionsCompleted() {
      return unsubscriptionsCompleted;
    },
  };
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

function eventReference(
  ownerId: EmbeddedNodeId,
  targetId: EmbeddedNodeId,
  type: string,
): CompiledControlEventReference {
  return { ownerId, targetId, type };
}

function rule(id: string, when: CompiledControlEventReference): CompiledLearnerInteractionRule {
  return {
    id: EmbeddedDataIdSchema.parse(fixtureId(id)),
    when,
    conditions: [],
    commands: [{ kind: "navigate-surface", surfaceId: SURFACE_ID }],
  };
}

function commandRule(
  id: string,
  when: CompiledControlEventReference,
): CompiledLearnerInteractionRule {
  return {
    id: EmbeddedDataIdSchema.parse(fixtureId(id)),
    when,
    conditions: [],
    commands: [
      {
        kind: "target-command",
        ownerId: when.ownerId,
        targetId: when.targetId,
        type: when.type,
      },
    ],
  };
}

function programWithBuckets(
  buckets: readonly (readonly [
    CompiledControlEventReference,
    readonly CompiledLearnerInteractionRule[],
  ])[],
): CompiledSurfaceLearnerInteractionProgram {
  return {
    surfaceId: SURFACE_ID,
    rulesByEvent: new Map(
      buckets.map(([reference, rules]) => [createLearnerInteractionEventKey(reference), rules]),
    ),
  };
}

it("publishes gate satisfaction observation before the matching event turn settles", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const commandCompletion = deferred<ControlCommandResult>();
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute: vi.fn(() => commandCompletion.promise) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-observation", selected)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const statuses: string[] = [];
  runtime.subscribeGateObservation(() => {
    statuses.push(runtime.getGateObservationSnapshot().status);
  });

  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  expect(Object.isFrozen(runtime.getGateObservationSnapshot())).toBe(true);

  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });
  expect(runtime.getGateObservationSnapshot()).toEqual({
    status: "awaiting-satisfaction",
  });

  const [turnCompletion] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });

  expect(runtime.getGateObservationSnapshot()).toEqual({
    status: "satisfaction-observed",
  });
  expect(gateSettled).toBe(false);

  commandCompletion.resolve(Result.ok());
  await turnCompletion;
  await gate;

  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  expect(statuses).toEqual(["awaiting-satisfaction", "satisfaction-observed", "inactive"]);
  runtime.dispose();
});

it("starts a satisfying event turn without scheduling a host timer", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const execute = vi.fn(async () => Result.ok());
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-no-host-timer", selected)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
  let scheduledTimerCount = 0;

  try {
    const [turnCompletion] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
    await turnCompletion;
    await gate;
    scheduledTimerCount = setTimeoutSpy.mock.calls.length;
  } finally {
    setTimeoutSpy.mockRestore();
    runtime.dispose();
  }

  expect(execute).toHaveBeenCalledOnce();
  expect(scheduledTimerCount).toBe(0);
});

it("reopens a state gate when its pre-turn satisfaction no longer holds after commands", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  const commandCompletion = deferred<ControlCommandResult>();
  let completion = "pending";
  const ownerABinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerAEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(() => {
        completion = "pending";
        return commandCompletion.promise;
      }),
    },
  };
  const ownerBBinding = {
    ownerId: OWNER_B_ID,
    eventSource: ownerBEvents.eventSource,
    stateReader: { read: vi.fn(() => completion) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-state-observation", selected)]]]),
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) =>
        ownerId === OWNER_A_ID ? ownerABinding : ownerBBinding,
      ),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const controller = new AbortController();
  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_B_ID,
      targetId: TARGET_B_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: controller.signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });
  completion = "complete";

  const [turnCompletion] = ownerAEvents.emit({ targetId: TARGET_A_ID, type: "selected" });

  expect(runtime.getGateObservationSnapshot()).toEqual({
    status: "satisfaction-observed",
  });
  expect(gateSettled).toBe(false);

  commandCompletion.resolve(Result.ok());
  await turnCompletion;
  await flushPromises();

  expect(runtime.getGateObservationSnapshot()).toEqual({
    status: "awaiting-satisfaction",
  });
  expect(gateSettled).toBe(false);

  controller.abort();
  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  runtime.dispose();
});

it("keeps state satisfaction observed while a turn settles when the post-turn state stays true", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  const commandCompletion = deferred<ControlCommandResult>();
  let completion = "pending";
  const ownerABinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerAEvents.eventSource,
    commandExecutor: { execute: vi.fn(() => commandCompletion.promise) },
  };
  const ownerBBinding = {
    ownerId: OWNER_B_ID,
    eventSource: ownerBEvents.eventSource,
    stateReader: { read: vi.fn(() => completion) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-state-stays-true", selected)]]]),
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) =>
        ownerId === OWNER_A_ID ? ownerABinding : ownerBBinding,
      ),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const statuses: string[] = [];
  runtime.subscribeGateObservation(() => {
    statuses.push(runtime.getGateObservationSnapshot().status);
  });
  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_B_ID,
      targetId: TARGET_B_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });
  completion = "complete";

  const [turnCompletion] = ownerAEvents.emit({ targetId: TARGET_A_ID, type: "selected" });

  expect(runtime.getGateObservationSnapshot()).toEqual({
    status: "satisfaction-observed",
  });
  expect(gateSettled).toBe(false);

  commandCompletion.resolve(Result.ok());
  await turnCompletion;
  await gate;

  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  expect(statuses).toEqual(["awaiting-satisfaction", "satisfaction-observed", "inactive"]);
  runtime.dispose();
});

it("publishes changed gate observations only and rejects observation after disposal", () => {
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const listener = vi.fn();
  const unsubscribe = runtime.subscribeGateObservation(listener);
  const firstController = new AbortController();
  void runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: firstController.signal },
  );

  expect(listener).toHaveBeenCalledOnce();
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "expanded" });
  expect(listener).toHaveBeenCalledOnce();

  firstController.abort();
  expect(listener).toHaveBeenCalledTimes(2);
  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });

  unsubscribe();
  unsubscribe();
  const secondController = new AbortController();
  void runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: secondController.signal },
  );
  expect(listener).toHaveBeenCalledTimes(2);
  secondController.abort();

  runtime.dispose();
  expect(() => runtime.getGateObservationSnapshot()).toThrow(/termination/i);
  expect(() => runtime.subscribeGateObservation(vi.fn())).toThrow(/termination/i);
});

it("subscribes once per unique static event owner and unsubscribes them on disposal", () => {
  const ownerASelected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerAExpanded = eventReference(OWNER_A_ID, TARGET_A_ID, "expanded");
  const ownerBActivated = eventReference(OWNER_B_ID, TARGET_B_ID, "activated");
  const program = programWithBuckets([
    [ownerASelected, [rule("rule-a-1", ownerASelected), rule("rule-a-2", ownerASelected)]],
    [ownerAExpanded, [rule("rule-a-3", ownerAExpanded)]],
    [ownerBActivated, [rule("rule-b-1", ownerBActivated)]],
  ]);
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();

  const runtime = createSurfaceLearnerInteractionRuntime({
    program,
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) => {
        if (ownerId === OWNER_A_ID) {
          return { ownerId, eventSource: ownerAEvents.eventSource };
        }
        if (ownerId === OWNER_B_ID) {
          return { ownerId, eventSource: ownerBEvents.eventSource };
        }
        return undefined;
      }),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });

  expect(Object.isFrozen(runtime)).toBe(true);
  expect(ownerAEvents.subscriptionsStarted).toBe(1);
  expect(ownerBEvents.subscriptionsStarted).toBe(1);
  expect(ownerAEvents.listenerCount).toBe(1);
  expect(ownerBEvents.listenerCount).toBe(1);

  runtime.dispose();

  expect(ownerAEvents.listenerCount).toBe(0);
  expect(ownerBEvents.listenerCount).toBe(0);
  expect(ownerAEvents.unsubscriptionsCompleted).toBe(1);
  expect(ownerBEvents.unsubscriptionsCompleted).toBe(1);
});

it("supports idempotent report unsubscription and rejects subscriptions after disposal", () => {
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn() },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const listener = vi.fn();

  const unsubscribe = runtime.subscribeReports(listener);
  unsubscribe();
  unsubscribe();
  runtime.dispose();
  runtime.dispose();

  expect(() => runtime.subscribeReports(listener)).toThrow(/after.*disposal/i);
});

it.each([
  {
    name: "current Control Binding",
    binding: undefined,
    expected: /current Control Binding/,
  },
  {
    name: "Event Source",
    binding: { ownerId: OWNER_A_ID },
    expected: /Event Source/,
  },
])("rejects construction when a static owner has no $name", ({ binding, expected }) => {
  const reference = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const program = programWithBuckets([[reference, [rule("rule-defect", reference)]]]);

  expect(() =>
    createSurfaceLearnerInteractionRuntime({
      program,
      controlBindings: { get: vi.fn(() => binding) },
      semanticTargets: { activate: vi.fn() },
      surfaceNavigation: {
        navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
      },
      semanticInteractionOrigin: "learner-interaction-rule",
    }),
  ).toThrow(expected);
});

it("drains committed events in FIFO order with monotonic turn numbers and one active command", async () => {
  const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const thirdReference = eventReference(OWNER_B_ID, TARGET_B_ID, "third");
  const program = programWithBuckets([
    [
      firstReference,
      [commandRule("rule-first-a", firstReference), commandRule("rule-first-b", firstReference)],
    ],
    [secondReference, [commandRule("rule-second", secondReference)]],
    [thirdReference, [commandRule("rule-third", thirdReference)]],
  ]);
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  const firstExecution = deferred<ControlCommandResult>();
  let activeCommands = 0;
  let maximumActiveCommands = 0;
  const execute = vi.fn(async (request: ControlCommandRequest) => {
    activeCommands += 1;
    maximumActiveCommands = Math.max(maximumActiveCommands, activeCommands);
    try {
      if (request.type === "first" && execute.mock.calls.length === 1) {
        return await firstExecution.promise;
      }
      if (request.type === "second") {
        await Promise.all(ownerAEvents.emit({ targetId: TARGET_A_ID, type: "from-command" }));
      }
      return Result.ok();
    } finally {
      activeCommands -= 1;
    }
  });
  const runtime = createSurfaceLearnerInteractionRuntime({
    program,
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) => {
        if (ownerId === OWNER_A_ID) {
          return {
            ownerId,
            eventSource: ownerAEvents.eventSource,
            commandExecutor: { execute },
          };
        }
        if (ownerId === OWNER_B_ID) {
          return {
            ownerId,
            eventSource: ownerBEvents.eventSource,
            commandExecutor: { execute },
          };
        }
        return undefined;
      }),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reports: Parameters<Parameters<typeof runtime.subscribeReports>[0]>[0][] = [];
  runtime.subscribeReports((report) => {
    reports.push(report);
  });

  const drain = Promise.all(ownerAEvents.emit({ targetId: TARGET_A_ID, type: "first" }));
  const drainCompleted = vi.fn();
  const observation = drain.then(drainCompleted);
  await flushPromises();
  expect(execute).toHaveBeenCalledTimes(1);

  ownerAEvents.emit({ targetId: TARGET_A_ID, type: "second" });
  ownerAEvents.emit({ targetId: TARGET_A_ID, type: "unmatched" });
  ownerBEvents.emit({ targetId: TARGET_B_ID, type: "third" });
  await flushPromises();
  expect(execute).toHaveBeenCalledTimes(1);

  expect(drainCompleted).not.toHaveBeenCalled();
  firstExecution.resolve(Result.ok());
  await observation;

  expect(reports.map(({ turnNumber }) => turnNumber)).toEqual([1, 2, 3, 4, 5]);
  expect(reports.map(({ event }) => event.type)).toEqual([
    "first",
    "second",
    "unmatched",
    "third",
    "from-command",
  ]);
  expect(reports[2]?.ruleEvaluations).toEqual([]);
  expect(execute.mock.calls.map(([request]) => request.type)).toEqual([
    "first",
    "first",
    "second",
    "third",
  ]);
  expect(maximumActiveCommands).toBe(1);
  expect(ownerAEvents.subscriptionsStarted).toBe(1);
  expect(ownerBEvents.subscriptionsStarted).toBe(1);

  runtime.dispose();
});

it("becomes idle after a void Event Source delivery so a later task can run", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: {
      get: vi.fn(() => ({
        ownerId: OWNER_A_ID,
        eventSource: ownerEvents.eventSource,
        commandExecutor: { execute: vi.fn(async () => Result.ok()) },
      })),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reportDelivered = deferred<void>();
  const laterTask = deferred<void>();
  runtime.subscribeReports(() => reportDelivered.resolve());

  ownerEvents.emitVoid({ targetId: TARGET_A_ID, type: "selected" });
  setTimeout(() => laterTask.resolve(), 0);

  await reportDelivered.promise;
  await laterTask.promise;
  runtime.dispose();
});

it("restarts for an event queued while a completed drain is still marked active", async () => {
  const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [firstReference, [commandRule("rule-first", firstReference)]],
      [secondReference, [commandRule("rule-second", secondReference)]],
    ]),
    controlBindings: {
      get: vi.fn(() => ({
        ownerId: OWNER_A_ID,
        eventSource: ownerEvents.eventSource,
        commandExecutor: { execute: vi.fn(async () => Result.ok()) },
      })),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const eventTypes: string[] = [];
  const lateDelivery = deferred<unknown[]>();
  runtime.subscribeReports((report) => {
    eventTypes.push(report.event.type);
    if (report.event.type === "first") {
      queueMicrotask(() => {
        lateDelivery.resolve(ownerEvents.emit({ targetId: TARGET_A_ID, type: "second" }));
      });
      return;
    }
    runtime.dispose();
  });

  await Promise.all(ownerEvents.emit({ targetId: TARGET_A_ID, type: "first" }));
  const [lateCompletion] = await lateDelivery.promise;
  expect(lateCompletion).toBeInstanceOf(Promise);
  await lateCompletion;

  expect(eventTypes).toEqual(["first", "second"]);
});

it("exposes a late delivery failure through both drain completions", async () => {
  const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const defect = new Error("late report defect");
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [firstReference, [commandRule("rule-first", firstReference)]],
      [secondReference, [commandRule("rule-second", secondReference)]],
    ]),
    controlBindings: {
      get: vi.fn(() => ({
        ownerId: OWNER_A_ID,
        eventSource: ownerEvents.eventSource,
        commandExecutor: { execute: vi.fn(async () => Result.ok()) },
      })),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const eventTypes: string[] = [];
  const lateDelivery = deferred<unknown[]>();
  runtime.subscribeReports((report) => {
    eventTypes.push(report.event.type);
    if (report.event.type === "first") {
      queueMicrotask(() => {
        lateDelivery.resolve(ownerEvents.emit({ targetId: TARGET_A_ID, type: "second" }));
      });
      return;
    }
    throw defect;
  });

  const firstCompletion = Promise.all(ownerEvents.emit({ targetId: TARGET_A_ID, type: "first" }));
  const lateCompletion = lateDelivery.promise.then((deliveries) => Promise.all(deliveries));
  expect(await Promise.allSettled([firstCompletion, lateCompletion])).toEqual([
    { status: "rejected", reason: defect },
    { status: "rejected", reason: defect },
  ]);
  expect(eventTypes).toEqual(["first", "second"]);
  expect(ownerEvents.listenerCount).toBe(0);
});

it("publishes reports only to current listeners and retains no history", async () => {
  const reference = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[reference, [commandRule("rule-selected", reference)]]]),
    controlBindings: {
      get: vi.fn(() => ({
        ownerId: OWNER_A_ID,
        eventSource: ownerEvents.eventSource,
        commandExecutor: { execute: vi.fn(async () => Result.ok()) },
      })),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const firstListener = vi.fn();
  const secondListener = vi.fn();
  const firstReportDelivered = deferred<void>();
  const unsubscribeFirst = runtime.subscribeReports((report) => {
    firstListener(report);
    firstReportDelivered.resolve();
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await firstReportDelivered.promise;
  expect(firstListener).toHaveBeenCalledTimes(1);

  const unsubscribeSecond = runtime.subscribeReports(secondListener);
  expect(secondListener).not.toHaveBeenCalled();

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(firstListener).toHaveBeenCalledTimes(2);
  expect(secondListener).toHaveBeenCalledTimes(1);

  unsubscribeFirst();
  unsubscribeFirst();
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(firstListener).toHaveBeenCalledTimes(2);
  expect(secondListener).toHaveBeenCalledTimes(2);

  unsubscribeSecond();
  runtime.dispose();
});

it("delivers the successful navigation report before making the outgoing runtime terminal", async () => {
  const reference = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const navigation = deferred<ReturnType<typeof Result.ok<void>>>();
  const navigate = vi.fn(async () => await navigation.promise);
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[reference, [rule("rule-navigate", reference)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reports: Parameters<Parameters<typeof runtime.subscribeReports>[0]>[0][] = [];
  const reportDelivered = deferred<void>();
  runtime.subscribeReports((report) => {
    reports.push(report);
    reportDelivered.resolve();
  });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith(SURFACE_ID, expect.any(AbortSignal), {
    satisfiesActiveLearnerRequirement: true,
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  navigation.resolve(Result.ok());
  await reportDelivered.promise;
  await flushPromises();

  expect(reports).toHaveLength(1);
  expect(reports[0]?.end).toBe("surface-navigation-committed");
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(reports).toHaveLength(1);
  expect(gateSettled).toBe(false);
  expect(() => runtime.subscribeReports(vi.fn())).toThrow(/termination/i);

  runtime.dispose();
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
});

it("marks navigation from an unrelated event turn as not satisfying the active requirement", async () => {
  const reference = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const navigate = vi.fn(async () => Result.err({ reason: "cancelled" as const }));
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[reference, [rule("rule-navigate", reference)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gateAbort = new AbortController();
  void runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_B_ID, type: "expanded" },
    { signal: gateAbort.signal },
  );

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();

  expect(navigate).toHaveBeenCalledWith(SURFACE_ID, expect.any(AbortSignal), {
    satisfiesActiveLearnerRequirement: false,
  });
  gateAbort.abort();
  runtime.dispose();
});

it("marks navigation after authoritative state equality as satisfying the active requirement", async () => {
  const reference = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  let completion = "pending";
  const navigate = vi.fn(async () => Result.err({ reason: "cancelled" as const }));
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    stateReader: { read: vi.fn(() => completion) },
    commandExecutor: {
      execute: vi.fn(async () => {
        completion = "complete";
        return Result.ok();
      }),
    },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [
        reference,
        [
          {
            id: EmbeddedDataIdSchema.parse(fixtureId("rule-complete-and-navigate")),
            when: reference,
            conditions: [],
            commands: [
              {
                kind: "target-command",
                ownerId: OWNER_A_ID,
                targetId: TARGET_A_ID,
                type: "complete",
              },
              { kind: "navigate-surface", surfaceId: SURFACE_ID },
            ],
          },
        ],
      ],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await gate;

  expect(navigate).toHaveBeenCalledWith(SURFACE_ID, expect.any(AbortSignal), {
    satisfiesActiveLearnerRequirement: true,
  });
  runtime.dispose();
});

it("aborts active work and suppresses queued and stale reports on idempotent disposal", async () => {
  const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const firstExecution = deferred<ControlCommandResult>();
  const execute = vi.fn(async (request: ControlCommandRequest) => {
    if (request.type === "first") return await firstExecution.promise;
    return Result.ok();
  });
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [firstReference, [commandRule("rule-first", firstReference)]],
      [secondReference, [commandRule("rule-second", secondReference)]],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const listener = vi.fn();
  runtime.subscribeReports(listener);
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "first" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "first" });
  await flushPromises();
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "second" });
  expect(execute).toHaveBeenCalledTimes(1);

  runtime.dispose();
  runtime.dispose();
  const activeRequest = execute.mock.calls[0]?.[0];
  expect(activeRequest?.signal.aborted).toBe(true);
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);

  firstExecution.resolve(Result.ok());
  await flushPromises();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(listener).not.toHaveBeenCalled();
  expect(gateSettled).toBe(false);
  expect(() => runtime.subscribeReports(listener)).toThrow(/after.*disposal/i);
});

it.each(["before", "after"] as const)(
  "resumes execution %s a suspended turn finishes",
  async (resumeTiming) => {
    const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
    const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
    const ownerEvents = createTestEventSource();
    const firstExecution = deferred<ControlCommandResult>();
    const execute = vi.fn(async (request: ControlCommandRequest) => {
      if (request.type === "first") return await firstExecution.promise;
      return Result.ok();
    });
    const binding = {
      ownerId: OWNER_A_ID,
      eventSource: ownerEvents.eventSource,
      commandExecutor: { execute },
    };
    const runtime = createSurfaceLearnerInteractionRuntime({
      program: programWithBuckets([
        [firstReference, [commandRule("rule-first-suspended", firstReference)]],
        [secondReference, [commandRule("rule-second-suspended", secondReference)]],
      ]),
      controlBindings: { get: vi.fn(() => binding) },
      semanticTargets: { activate: vi.fn() },
      surfaceNavigation: {
        navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
      },
      semanticInteractionOrigin: "learner-interaction-rule",
    });
    const listener = vi.fn();
    runtime.subscribeReports(listener);

    const [activeTurn] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "first" });
    await flushPromises();
    ownerEvents.emitVoid({ targetId: TARGET_A_ID, type: "second" });
    runtime.setExecutionEnabled(false);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].signal.aborted).toBe(true);
    if (resumeTiming === "before") {
      runtime.setExecutionEnabled(true);
      ownerEvents.emitVoid({ targetId: TARGET_A_ID, type: "second" });
    }
    firstExecution.resolve(Result.ok());
    await activeTurn;
    await flushPromises();
    if (resumeTiming === "after") {
      expect(execute).toHaveBeenCalledTimes(1);
      expect(listener).not.toHaveBeenCalled();
      runtime.setExecutionEnabled(true);
      const [recoveredTurn] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "second" });
      await recoveredTurn;
    }
    expect(execute).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledOnce();
    runtime.dispose();
  },
);

it("surfaces a rejected turn defect and terminates before starting queued work", async () => {
  const firstReference = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const secondReference = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const firstExecution = deferred<ControlCommandResult>();
  const sentinelDefect = new Error("sentinel command defect");
  const execute = vi.fn(async (request: ControlCommandRequest) => {
    if (request.type === "first") return await firstExecution.promise;
    return Result.ok();
  });
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [firstReference, [commandRule("rule-first-defect", firstReference)]],
      [secondReference, [commandRule("rule-second-after-defect", secondReference)]],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reportListener = vi.fn();
  runtime.subscribeReports(reportListener);
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "first" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  const [turnCompletion] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "first" });
  await flushPromises();
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "second" });

  firstExecution.reject(sentinelDefect);

  await expect(turnCompletion).rejects.toBe(sentinelDefect);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(reportListener).not.toHaveBeenCalled();
  expect(gateSettled).toBe(false);
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
  expect(() => runtime.subscribeReports(vi.fn())).toThrow(/termination/i);
});

it("publishes inactive before a turn fault disconnects gate observers", async () => {
  const failingReference = eventReference(OWNER_A_ID, TARGET_A_ID, "faulting-event");
  const ownerEvents = createTestEventSource();
  const sentinelDefect = new Error("unrelated learner turn defect");
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(async () => {
        throw sentinelDefect;
      }),
    },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [failingReference, [commandRule("rule-unrelated-fault", failingReference)]],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const statuses: PresentationGateObservationSnapshot["status"][] = [];
  runtime.subscribeGateObservation(() => {
    statuses.push(runtime.getGateObservationSnapshot().status);
  });
  void runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "required-event" },
    { signal: new AbortController().signal },
  );

  const [turnCompletion] = ownerEvents.emit({
    targetId: TARGET_A_ID,
    type: "faulting-event",
  });

  await expect(turnCompletion).rejects.toBe(sentinelDefect);
  expect(statuses).toEqual(["awaiting-satisfaction", "inactive"]);
  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
});

it("preserves fault teardown invariants when a gate observer throws", async () => {
  const failingReference = eventReference(OWNER_A_ID, TARGET_A_ID, "faulting-event");
  const ownerEvents = createTestEventSource();
  const turnDefect = new Error("learner turn defect");
  const observerDefect = new Error("gate observer defect");
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(async () => {
        throw turnDefect;
      }),
    },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [failingReference, [commandRule("rule-observer-fault", failingReference)]],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  runtime.subscribeGateObservation(() => {
    if (runtime.getGateObservationSnapshot().status === "inactive") throw observerDefect;
  });
  void runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "required-event" },
    { signal: new AbortController().signal },
  );

  const [turnCompletion] = ownerEvents.emit({
    targetId: TARGET_A_ID,
    type: "faulting-event",
  });
  expect(turnCompletion).toBeInstanceOf(Promise);
  if (!(turnCompletion instanceof Promise)) {
    throw new Error("Expected the emitted learner turn to return a completion promise.");
  }
  const rejection = await turnCompletion.then(
    () => undefined,
    (error: unknown) => error,
  );

  expect(rejection).toBeInstanceOf(AggregateError);
  if (!(rejection instanceof AggregateError)) throw new Error("Expected aggregated defects.");
  expect(rejection.errors).toEqual([turnDefect, observerDefect]);
  expect(rejection.cause).toBe(turnDefect);
  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
});

it("observes an exact post-registration event and settles its gate after report delivery", async () => {
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const settlementOrder: string[] = [];
  runtime.subscribeReports((report) => settlementOrder.push(`report:${report.event.type}`));

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  void gate.then(() => settlementOrder.push("gate"));
  expect(ownerEvents.listenerCount).toBe(1);

  ownerEvents.emit({ targetId: TARGET_B_ID, type: "selected" });
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "expanded" });
  await flushPromises();
  expect(settlementOrder).toEqual(["report:selected", "report:expanded"]);

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await gate;

  expect(settlementOrder).toEqual([
    "report:selected",
    "report:expanded",
    "report:selected",
    "gate",
  ]);
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
  runtime.dispose();
});

it("satisfies a state gate from one immediate exact State Reader value", async () => {
  const ownerEvents = createTestEventSource();
  const read = vi.fn(() => "complete" as const);
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: {
      get: vi.fn(() => ({
        ownerId: OWNER_A_ID,
        eventSource: ownerEvents.eventSource,
        stateReader: { read },
      })),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });

  await runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );

  expect(runtime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
  expect(read).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith({ targetId: TARGET_A_ID, key: "completion" });
  expect(ownerEvents.subscriptionsStarted).toBe(0);
  runtime.dispose();
});

it("re-reads an initially false state gate after an empty-program learner turn", async () => {
  const ownerEvents = createTestEventSource();
  let completion = "pending";
  const read = vi.fn(() => completion);
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    stateReader: { read },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: {
      get: vi.fn(() => binding),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const settlementOrder: string[] = [];
  runtime.subscribeReports(() => settlementOrder.push("report"));

  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );
  void gate.then(() => settlementOrder.push("gate"));
  expect(read).toHaveBeenCalledOnce();
  expect(ownerEvents.listenerCount).toBe(1);

  completion = "complete";
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "changed" });
  await gate;

  expect(read).toHaveBeenCalledTimes(3);
  expect(settlementOrder).toEqual(["report", "gate"]);
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
  runtime.dispose();
});

it("shares one static owner subscription across satisfied and aborted gates", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });

  const satisfiedGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  expect(ownerEvents.subscriptionsStarted).toBe(1);
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await satisfiedGate;
  expect(ownerEvents.listenerCount).toBe(1);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(0);

  const abortController = new AbortController();
  const abortedGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "expanded" },
    { signal: abortController.signal },
  );
  let abortedGateSettled = false;
  void abortedGate.then(() => {
    abortedGateSettled = true;
  });
  abortController.abort();
  await flushPromises();
  expect(abortedGateSettled).toBe(false);
  expect(ownerEvents.listenerCount).toBe(1);
  expect(ownerEvents.subscriptionsStarted).toBe(1);

  runtime.dispose();
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
});

it("does not settle an event gate aborted after its match while the turn is pending", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const firstExecution = deferred<ControlCommandResult>();
  const execute = vi.fn(async () => {
    if (execute.mock.calls.length === 1) return await firstExecution.promise;
    return Result.ok();
  });
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const firstGateController = new AbortController();
  const firstGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: firstGateController.signal },
  );
  let firstGateSettled = false;
  void firstGate.then(() => {
    firstGateSettled = true;
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(execute).toHaveBeenCalledTimes(1);
  firstGateController.abort();

  const laterGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  firstExecution.resolve(Result.ok());
  await laterGate;

  expect(firstGateSettled).toBe(false);
  expect(execute).toHaveBeenCalledTimes(2);
  runtime.dispose();
});

it("re-reads state after rule commands so their committed effects can satisfy the gate", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  let completion = "pending";
  const ownerABinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerAEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(async () => {
        completion = "complete";
        return Result.ok();
      }),
    },
  };
  const read = vi.fn(() => completion);
  const ownerBBinding = {
    ownerId: OWNER_B_ID,
    eventSource: ownerBEvents.eventSource,
    stateReader: { read },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) =>
        ownerId === OWNER_A_ID ? ownerABinding : ownerBBinding,
      ),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_B_ID,
      targetId: TARGET_B_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );

  ownerAEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await gate;

  expect(read).toHaveBeenCalledTimes(3);
  expect(ownerAEvents.listenerCount).toBe(1);
  expect(ownerBEvents.listenerCount).toBe(0);
  runtime.dispose();
});

it("settles a matching event gate after expected command, semantic, and navigation outcomes", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const commandCompletion = deferred<ControlCommandResult>();
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(async () => await commandCompletion.promise),
    },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [
        selected,
        [
          {
            id: EmbeddedDataIdSchema.parse(fixtureId("rule-expected-outcomes")),
            when: selected,
            conditions: [],
            commands: [
              {
                kind: "target-command",
                ownerId: OWNER_A_ID,
                targetId: TARGET_A_ID,
                type: "play",
              },
              { kind: "reveal-target", targetId: TARGET_B_ID },
              { kind: "navigate-surface", surfaceId: SURFACE_ID },
            ],
          },
        ],
      ],
    ]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: {
      activate: vi.fn(async (requestedId: EmbeddedNodeId) => ({
        kind: "missing-target" as const,
        requestedId,
      })),
    },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const outcomes: string[] = [];
  runtime.subscribeReports((report) => {
    outcomes.push(...report.commandExecutions.map(({ outcome }) => outcome.kind));
  });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(gateSettled).toBe(false);
  expect(outcomes).toEqual([]);

  commandCompletion.resolve(Result.err({ reason: "playback-not-allowed" }));
  await gate;

  expect(outcomes).toEqual(["control-command-error", "target-not-reached", "navigation-cancelled"]);
  runtime.dispose();
});

it("does not register an already-aborted gate and permits a later requirement", async () => {
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const abortedController = new AbortController();
  abortedController.abort();
  const abortedGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: abortedController.signal },
  );
  let abortedGateSettled = false;
  void abortedGate.then(() => {
    abortedGateSettled = true;
  });
  await flushPromises();
  expect(abortedGateSettled).toBe(false);
  expect(ownerEvents.subscriptionsStarted).toBe(0);

  const laterGate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await laterGate;
  runtime.dispose();
});

it("removes an aborted false-state observation and permits a later immediate state gate", async () => {
  const ownerEvents = createTestEventSource();
  let completion = "pending";
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    stateReader: { read: vi.fn(() => completion) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const abortController = new AbortController();
  const abortedGate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: abortController.signal },
  );
  let abortedGateSettled = false;
  void abortedGate.then(() => {
    abortedGateSettled = true;
  });
  expect(ownerEvents.listenerCount).toBe(1);

  abortController.abort();
  await flushPromises();
  expect(abortedGateSettled).toBe(false);
  expect(ownerEvents.listenerCount).toBe(0);

  completion = "complete";
  await runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );
  expect(ownerEvents.subscriptionsStarted).toBe(1);
  runtime.dispose();
});

it.each([
  {
    name: "current Control Binding for an event",
    binding: undefined,
    requirement: {
      kind: "event" as const,
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      type: "selected",
    },
    expected: /current Control Binding/,
  },
  {
    name: "Event Source for an event",
    binding: { ownerId: OWNER_A_ID },
    requirement: {
      kind: "event" as const,
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      type: "selected",
    },
    expected: /Event Source/,
  },
  {
    name: "State Reader for state",
    binding: { ownerId: OWNER_A_ID, eventSource: createTestEventSource().eventSource },
    requirement: {
      kind: "state" as const,
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    expected: /State Reader/,
  },
  {
    name: "Event Source for an initially false state",
    binding: {
      ownerId: OWNER_A_ID,
      stateReader: { read: vi.fn(() => "pending") },
    },
    requirement: {
      kind: "state" as const,
      ownerId: OWNER_A_ID,
      targetId: TARGET_A_ID,
      key: "completion",
      equals: "complete",
    },
    expected: /Event Source/,
  },
])(
  "keeps a missing $name observable as a synchronous defect",
  ({ binding, requirement, expected }) => {
    const runtime = createSurfaceLearnerInteractionRuntime({
      program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
      controlBindings: { get: vi.fn(() => binding) },
      semanticTargets: { activate: vi.fn() },
      surfaceNavigation: {
        navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
      },
      semanticInteractionOrigin: "learner-interaction-rule",
    });

    expect(() =>
      runtime.waitUntilSatisfied(requirement, { signal: new AbortController().signal }),
    ).toThrow(expected);
    runtime.dispose();
  },
);

it("rejects a simultaneous second gate and a gate call after disposal", () => {
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const requirement = {
    kind: "event" as const,
    ownerId: OWNER_A_ID,
    targetId: TARGET_A_ID,
    type: "selected",
  };
  void runtime.waitUntilSatisfied(requirement, { signal: new AbortController().signal });

  expect(() =>
    runtime.waitUntilSatisfied(requirement, { signal: new AbortController().signal }),
  ).toThrow(/second learner requirement/i);

  runtime.dispose();
  expect(() =>
    runtime.waitUntilSatisfied(requirement, { signal: new AbortController().signal }),
  ).toThrow(/after runtime termination/i);
});

it("rejects a gate when its static owner binding identity has become stale", () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  let currentBinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: { get: vi.fn(() => currentBinding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  currentBinding = {
    ownerId: OWNER_A_ID,
    eventSource: createTestEventSource().eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };

  expect(() =>
    runtime.waitUntilSatisfied(
      { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
      { signal: new AbortController().signal },
    ),
  ).toThrow(/stale Control Binding/);
  runtime.dispose();
});

it("rejects event-gate settlement when its binding becomes stale during the turn", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const commandStarted = deferred<void>();
  const commandCompletion = deferred<ControlCommandResult>();
  const execute = vi.fn(async () => {
    commandStarted.resolve();
    return await commandCompletion.promise;
  });
  let currentBinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-selected", selected)]]]),
    controlBindings: { get: vi.fn(() => currentBinding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reportListener = vi.fn();
  runtime.subscribeReports(reportListener);
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  const [turnCompletion] = ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await commandStarted.promise;
  currentBinding = {
    ownerId: OWNER_A_ID,
    eventSource: createTestEventSource().eventSource,
    commandExecutor: { execute },
  };
  const turnOutcome = Promise.resolve(turnCompletion).then(
    () => ({ kind: "resolved" as const }),
    (error: unknown) => ({ kind: "rejected" as const, error }),
  );
  commandCompletion.resolve(Result.ok());

  const outcome = await turnOutcome;
  runtime.dispose();
  expect(outcome.kind).toBe("rejected");
  if (outcome.kind === "rejected") {
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.error).toHaveProperty("message", expect.stringMatching(/stale Control Binding/));
  }
  expect(reportListener).toHaveBeenCalledOnce();
  expect(gateSettled).toBe(false);
});

it("does not re-read or settle a state gate after a rejected learner turn", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  const commandCompletion = deferred<ControlCommandResult>();
  const sentinelDefect = new Error("state gate turn defect");
  let completion = "pending";
  const ownerABinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerAEvents.eventSource,
    commandExecutor: {
      execute: vi.fn(async () => {
        completion = "complete";
        return await commandCompletion.promise;
      }),
    },
  };
  const read = vi.fn(() => completion);
  const ownerBBinding = {
    ownerId: OWNER_B_ID,
    eventSource: ownerBEvents.eventSource,
    stateReader: { read },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("rule-state-defect", selected)]]]),
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) =>
        ownerId === OWNER_A_ID ? ownerABinding : ownerBBinding,
      ),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reportListener = vi.fn();
  runtime.subscribeReports(reportListener);
  const gate = runtime.waitUntilSatisfied(
    {
      kind: "state",
      ownerId: OWNER_B_ID,
      targetId: TARGET_B_ID,
      key: "completion",
      equals: "complete",
    },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  const [turnCompletion] = ownerAEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  commandCompletion.reject(sentinelDefect);
  await expect(turnCompletion).rejects.toBe(sentinelDefect);

  expect(read).toHaveBeenCalledTimes(2);
  expect(gateSettled).toBe(false);
  expect(reportListener).not.toHaveBeenCalled();
  expect(ownerAEvents.listenerCount).toBe(0);
  expect(ownerBEvents.listenerCount).toBe(0);
  expect(() =>
    runtime.waitUntilSatisfied(
      {
        kind: "state",
        ownerId: OWNER_B_ID,
        targetId: TARGET_B_ID,
        key: "completion",
        equals: "complete",
      },
      { signal: new AbortController().signal },
    ),
  ).toThrow(/after runtime termination/i);
});

it("requires the exact subscribed owner as well as target and type for an event gate", async () => {
  const ownerASelected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerBSelected = eventReference(OWNER_B_ID, TARGET_A_ID, "selected");
  const ownerAEvents = createTestEventSource();
  const ownerBEvents = createTestEventSource();
  const ownerABinding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerAEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const ownerBBinding = {
    ownerId: OWNER_B_ID,
    eventSource: ownerBEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([
      [ownerASelected, [commandRule("rule-owner-a", ownerASelected)]],
      [ownerBSelected, [commandRule("rule-owner-b", ownerBSelected)]],
    ]),
    controlBindings: {
      get: vi.fn((ownerId: EmbeddedNodeId) =>
        ownerId === OWNER_A_ID ? ownerABinding : ownerBBinding,
      ),
    },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  ownerBEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();
  expect(gateSettled).toBe(false);

  ownerAEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await gate;
  runtime.dispose();
});

it("disposal removes a gate-only owner and cannot publish stale satisfaction", async () => {
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reportListener = vi.fn();
  runtime.subscribeReports(reportListener);
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });
  expect(ownerEvents.listenerCount).toBe(1);

  runtime.dispose();
  runtime.dispose();
  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await flushPromises();

  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
  expect(gateSettled).toBe(false);
  expect(reportListener).not.toHaveBeenCalled();
});

it("does not let a programmatic rule command fabricate the event required by a gate", async () => {
  const trigger = eventReference(OWNER_A_ID, TARGET_A_ID, "trigger");
  const ownerEvents = createTestEventSource();
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[trigger, [commandRule("rule-trigger", trigger)]]]),
    controlBindings: { get: vi.fn(() => binding) },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: {
      navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
    },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ownerId: OWNER_A_ID, targetId: TARGET_A_ID, type: "selected" },
    { signal: new AbortController().signal },
  );
  let gateSettled = false;
  void gate.then(() => {
    gateSettled = true;
  });

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "trigger" });
  await flushPromises();
  expect(binding.commandExecutor.execute).toHaveBeenCalledOnce();
  expect(gateSettled).toBe(false);

  ownerEvents.emit({ targetId: TARGET_A_ID, type: "selected" });
  await gate;
  runtime.dispose();
});

it("discards a delivery suspended by its gate observer and accepts the next event on resume", async () => {
  const selected = eventReference(OWNER_A_ID, TARGET_A_ID, "selected");
  const ownerEvents = createTestEventSource();
  const binding = {
    ownerId: OWNER_A_ID,
    eventSource: ownerEvents.eventSource,
    commandExecutor: { execute: vi.fn(async () => Result.ok()) },
  };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: programWithBuckets([[selected, [commandRule("suspended-event", selected)]]]),
    controlBindings: { get: () => binding },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate: vi.fn(async () => Result.ok()) },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const report = vi.fn();
  runtime.subscribeReports(report);
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ...selected },
    { signal: new AbortController().signal },
  );
  const settled = vi.fn();
  void gate.then(settled);
  const stopObserving = runtime.subscribeGateObservation(() => {
    if (runtime.getGateObservationSnapshot().status === "satisfaction-observed") {
      runtime.setExecutionEnabled(false);
    }
  });

  await ownerEvents.emit(selected)[0];
  expect({
    reports: report.mock.calls.length,
    commands: binding.commandExecutor.execute.mock.calls.length,
    settlements: settled.mock.calls.length,
    handles: ownerEvents.listenerCount,
    status: runtime.getGateObservationSnapshot().status,
  }).toEqual({
    reports: 0,
    commands: 0,
    settlements: 0,
    handles: 1,
    status: "awaiting-satisfaction",
  });

  stopObserving();
  runtime.setExecutionEnabled(true);
  await ownerEvents.emit(selected)[0];
  expect(settled).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
  runtime.dispose();
  expect(ownerEvents.listenerCount).toBe(0);
  expect(ownerEvents.unsubscriptionsCompleted).toBe(1);
});

it("reports a matching event before another delivery started by its gate observer", async () => {
  const first = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const second = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: () => binding },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate: vi.fn(async () => Result.ok()) },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reported: string[] = [];
  runtime.subscribeReports((report) => reported.push(report.event.type));
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ...first },
    { signal: new AbortController().signal },
  );
  runtime.subscribeGateObservation(() => {
    if (runtime.getGateObservationSnapshot().status === "satisfaction-observed") {
      ownerEvents.emitVoid(second);
    }
  });

  await ownerEvents.emit(first)[0];
  await flushPromises();
  runtime.dispose();
  expect(reported).toEqual(["first", "second"]);
  await gate;
});

it("rolls back failed gate observation and delivers the event queued by the observer", async () => {
  const first = eventReference(OWNER_A_ID, TARGET_A_ID, "first");
  const second = eventReference(OWNER_A_ID, TARGET_A_ID, "second");
  const ownerEvents = createTestEventSource();
  const binding = { ownerId: OWNER_A_ID, eventSource: ownerEvents.eventSource };
  const runtime = createSurfaceLearnerInteractionRuntime({
    program: { surfaceId: SURFACE_ID, rulesByEvent: new Map() },
    controlBindings: { get: () => binding },
    semanticTargets: { activate: vi.fn() },
    surfaceNavigation: { navigate: vi.fn(async () => Result.ok()) },
    semanticInteractionOrigin: "learner-interaction-rule",
  });
  const reported: string[] = [];
  runtime.subscribeReports((report) => reported.push(report.event.type));
  const gate = runtime.waitUntilSatisfied(
    { kind: "event", ...first },
    { signal: new AbortController().signal },
  );
  const defect = new Error("gate observation defect");
  const observationStatuses: string[] = [];
  let nestedDelivery: unknown;
  const unsubscribeObserver = runtime.subscribeGateObservation(() => {
    const { status } = runtime.getGateObservationSnapshot();
    observationStatuses.push(status);
    if (status === "satisfaction-observed") {
      [nestedDelivery] = ownerEvents.emit(second);
      throw defect;
    }
  });

  expect(() => ownerEvents.emit(first)).toThrow(defect);
  await nestedDelivery;
  expect({
    snapshot: runtime.getGateObservationSnapshot().status,
    observationStatuses,
    reported,
  }).toEqual({
    snapshot: "awaiting-satisfaction",
    observationStatuses: ["satisfaction-observed", "awaiting-satisfaction"],
    reported: ["second"],
  });

  unsubscribeObserver();
  await ownerEvents.emit(first)[0];
  await gate;
  expect(reported).toEqual(["second", "first"]);
  runtime.dispose();
});

it.each(["registry first", "runtime first"] as const)(
  "owns static and replaced dynamic subscriptions through remount with %s teardown",
  async (order) => {
    const staticEvent = eventReference(OWNER_A_ID, OWNER_A_ID, "selected");
    const dynamicEvent = eventReference(OWNER_B_ID, OWNER_B_ID, "selected");
    const capabilities = { events: [{ type: "selected", label: "Selected" }] } as const;
    const registry = createControlBindingRegistry({
      requireOwnerControlDefinition: () => ({ owner: capabilities }),
      requireOwnedTargetCapabilities: () => capabilities,
    });
    const staticSource = createTestEventSource();
    const originalSource = createTestEventSource();
    const replacementSource = createTestEventSource();
    registry.register({ ownerId: OWNER_A_ID, eventSource: staticSource.eventSource });
    const unregisterOriginal = registry.register({
      ownerId: OWNER_B_ID,
      eventSource: originalSource.eventSource,
    });
    const createRuntime = () =>
      createSurfaceLearnerInteractionRuntime({
        program: programWithBuckets([[staticEvent, [rule("observe-selected", staticEvent)]]]),
        controlBindings: registry,
        semanticTargets: { activate: vi.fn() },
        surfaceNavigation: {
          navigate: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
        },
        semanticInteractionOrigin: "learner-interaction-rule",
      });
    const runtime = createRuntime();
    const oldReports = vi.fn();
    runtime.subscribeReports(oldReports);
    const abort = new AbortController();
    const cancelled = vi.fn();
    void runtime.waitUntilSatisfied({ kind: "event", ...dynamicEvent }, abort).then(cancelled);
    const unsubscribeObservation = runtime.subscribeGateObservation(() => {
      if (runtime.getGateObservationSnapshot().status === "satisfaction-observed") {
        abort.abort();
      }
    });
    expect(staticSource.listenerCount).toBe(1);
    expect(originalSource.listenerCount).toBe(1);
    expect(oldReports).not.toHaveBeenCalled();

    await originalSource.emit(dynamicEvent)[0];
    unsubscribeObservation();
    expect(cancelled).not.toHaveBeenCalled();
    unregisterOriginal();
    registry.register({ ownerId: OWNER_B_ID, eventSource: replacementSource.eventSource });
    const gate = runtime.waitUntilSatisfied(
      { kind: "event", ...dynamicEvent },
      new AbortController(),
    );
    expect(originalSource.emit(dynamicEvent)).toEqual([]);
    expect(replacementSource.listenerCount).toBe(1);
    await replacementSource.emit(dynamicEvent)[0];
    await gate;
    runtime.dispose();

    const remounted = createRuntime();
    const currentReports = vi.fn();
    remounted.subscribeReports(currentReports);
    await staticSource.emit(staticEvent)[0];
    void remounted.waitUntilSatisfied({ kind: "event", ...dynamicEvent }, new AbortController());

    if (order === "registry first") {
      registry.dispose();
      remounted.dispose();
    } else {
      remounted.dispose();
      registry.dispose();
    }
    expect(oldReports).toHaveBeenCalledTimes(2);
    expect(currentReports).toHaveBeenCalledOnce();
    expect(cancelled).not.toHaveBeenCalled();
    expect(
      [staticSource, originalSource, replacementSource].map((source) => [
        source.subscriptionsStarted,
        source.unsubscriptionsCompleted,
        source.listenerCount,
      ]),
    ).toEqual([
      [2, 2, 0],
      [1, 1, 0],
      [2, 2, 0],
    ]);
  },
);
