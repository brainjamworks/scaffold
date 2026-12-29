import { ensureMalformedActivity, setMalformedActivityData } from "./malformed-activity-inputs.mjs";
import { describe, expect, it, vi } from "vite-plus/test";

import type { LearnerActivityRecord } from "@scaffold/contracts";
import type { LearnerActivityPort } from "../../host/ports/learner-activity";
import type {
  CoreLearningEventInput,
  LearnerActivityLearningEvent,
} from "../learning-events/catalogue";
import type { LearningEventSession } from "../learning-events/session";
import { createLearnerActivityStore } from "./store";

const ROOT_ACTIVITY_ID = "https://example.com/courses/course-1";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

function hostRecord(
  data: LearnerActivityRecord["data"],
  options: Partial<LearnerActivityRecord> = {},
): LearnerActivityRecord {
  return {
    activityKind: "checklist",
    data,
    completed: false,
    updatedAt: "2026-07-17T10:00:00Z",
    ...options,
  };
}

function createPort(save: LearnerActivityPort["save"]): LearnerActivityPort {
  return {
    load: async () => null,
    save,
  };
}

function createSessionDouble(
  recordImplementation: (input: CoreLearningEventInput) => void = () => undefined,
) {
  const record = vi.fn<(input: CoreLearningEventInput) => void>(recordImplementation);
  const session: LearningEventSession = Object.freeze({
    rootActivityId: ROOT_ACTIVITY_ID,
    start: vi.fn(),
    record,
    recordBlock: vi.fn(),
    terminate: vi.fn(async () => undefined),
    getState: () => ({ status: "dormant" as const }),
  });
  return { session, record };
}

function learnerActivityInput(input: {
  readonly rootActivityId: string;
  readonly blockId: string;
  readonly activityKind: "checklist" | "flashcard" | "reveal_reflect";
  readonly event?: LearnerActivityLearningEvent;
}): CoreLearningEventInput {
  const { rootActivityId: _rootActivityId, ...event } = input;
  return { type: "learner-activity.interacted", ...event };
}

function hydrateBlock(
  store: ReturnType<typeof createLearnerActivityStore>,
  record: LearnerActivityRecord,
): void {
  store.setState({
    activities: { block0000001: record },
    hydration: { status: "ready", error: null },
  });
}

describe("createLearnerActivityStore", () => {
  it("normalizes required artifact identity and reflects persistence availability", () => {
    const unavailable = createLearnerActivityStore({
      artifactId: "  course-1  ",
      learnerActivityPort: null,
    });
    const loading = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record }) => ({ ...record, updatedAt: null })),
    });

    expect(unavailable.getState()).toMatchObject({
      artifactId: "course-1",
      hydration: { status: "ready", error: null },
      activities: {},
      saves: {},
    });
    expect(loading.getState().hydration).toEqual({ status: "loading", error: null });
    expect(() =>
      createLearnerActivityStore({ artifactId: "  ", learnerActivityPort: null }),
    ).toThrow("artifactId must be a non-blank string");
  });

  it("keeps every factory call isolated even for the same artifact", () => {
    const first = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    const second = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });

    expect(
      first.getState().ensureActivity({
        blockId: "block0000001",
        activityKind: "checklist",
        initial: { data: { checked: {} }, completed: false },
      }),
    ).toBe(true);

    expect(second.getState().activities).toEqual({});
    expect(first.getState().activities).not.toBe(second.getState().activities);
  });

  it("ensures idempotently, rejects kind changes, unknown kinds, and invalid bounded data", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    const actions = store.getState();

    expect(
      actions.ensureActivity({
        blockId: "block0000001",
        activityKind: "checklist",
        initial: { data: { checked: {} }, completed: false },
      }),
    ).toBe(true);
    expect(
      actions.ensureActivity({
        blockId: "block0000001",
        activityKind: "checklist",
        initial: { data: { checked: { "item-ignored": true } }, completed: true },
      }),
    ).toBe(true);
    expect(store.getState().activities["block0000001"]).toEqual({
      activityKind: "checklist",
      data: { checked: {} },
      completed: false,
      updatedAt: null,
    });
    expect(store.getState().saves["block0000001"]).toEqual({
      status: "unavailable",
      generation: 1,
      error: null,
    });
    expect(() =>
      actions.ensureActivity({
        blockId: "block0000001",
        activityKind: "flashcard",
        initial: { data: {}, completed: false },
      }),
    ).toThrow("activityKind cannot change");
    expect(() =>
      ensureMalformedActivity(actions, {
        blockId: "block0000099",
        activityKind: "flashcards",
        initial: { data: {}, completed: false },
      }),
    ).toThrow();
    expect(() =>
      setMalformedActivityData(actions, "block0000001", {
        checked: {},
        score: 100,
      }),
    ).toThrow();
    expect(() =>
      setMalformedActivityData(actions, "block0000001", { invalid: undefined }),
    ).toThrow();
    expect(store.getState().activities["block0000001"]?.data).toEqual({ checked: {} });
  });

  it("patches shallowly and retains the authoritative timestamp until save succeeds", async () => {
    const save = deferred<LearnerActivityRecord>();
    const port = createPort(() => save.promise);
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: port,
    });

    store.setState({
      activities: {
        block0000001: hostRecord({ checked: { "item-a": true }, total: 1 }),
      },
      hydration: { status: "ready", error: null },
    });
    expect(
      store
        .getState()
        .patchData("block0000001", { checked: { "item-a": true, "item-b": false }, total: 2 }),
    ).toBe(true);
    expect(store.getState().activities["block0000001"]).toEqual(
      hostRecord({ checked: { "item-a": true, "item-b": false }, total: 2 }),
    );

    save.resolve(
      hostRecord(
        { checked: { "item-a": true, "item-b": false }, total: 2 },
        { updatedAt: "2026-07-17T11:00:00Z" },
      ),
    );
    await flushPromises();

    expect(store.getState().activities["block0000001"]?.updatedAt).toBe("2026-07-17T11:00:00Z");
    expect(store.getState().saves["block0000001"]).toEqual({
      status: "idle",
      generation: 1,
      error: null,
    });
  });

  it("serializes saves for one block and ignores an older authoritative completion", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });

    store.getState().ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { total: 1 }, completed: false },
    });
    store.getState().setData("block0000001", { total: 2 });
    await flushPromises();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenNthCalledWith(1, {
      artifactId: "course-1",
      blockId: "block0000001",
      record: { activityKind: "checklist", data: { total: 1 }, completed: false },
    });

    first.resolve(hostRecord({ total: 1 }, { updatedAt: "2026-07-17T10:00:00Z" }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));

    expect(store.getState().activities["block0000001"]?.data).toEqual({ total: 2 });
    expect(store.getState().activities["block0000001"]?.updatedAt).toBeNull();

    second.resolve(hostRecord({ total: 2 }, { updatedAt: "2026-07-17T11:00:00Z" }));
    await flushPromises();

    expect(store.getState().activities["block0000001"]).toEqual(
      hostRecord({ total: 2 }, { updatedAt: "2026-07-17T11:00:00Z" }),
    );
    expect(store.getState().saves["block0000001"]).toEqual({
      status: "idle",
      generation: 2,
      error: null,
    });
  });

  it("reserves same-block save order before synchronous subscriber re-entry", async () => {
    const portInputs: number[] = [];
    const persistedRecords: LearnerActivityRecord[] = [];
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      const total = record.data["total"];
      if (typeof total !== "number") throw new Error("expected numeric total");
      portInputs.push(total);
      const authoritative = hostRecord(record.data, {
        activityKind: record.activityKind,
        completed: record.completed,
        updatedAt: `2026-07-17T1${total}:00:00Z`,
      });
      persistedRecords.push(authoritative);
      return authoritative;
    });
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });
    let reentered = false;
    const unsubscribe = store.subscribe((state) => {
      if (!reentered && state.activities["block0000001"]?.data["total"] === 1) {
        reentered = true;
        state.setData("block0000001", { total: 2 });
      }
    });

    store.getState().ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { total: 1 }, completed: false },
    });

    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    unsubscribe();

    expect(portInputs).toEqual([1, 2]);
    expect(persistedRecords[persistedRecords.length - 1]?.data).toEqual({ total: 2 });
    expect(store.getState().activities["block0000001"]).toEqual(
      hostRecord({ total: 2 }, { updatedAt: "2026-07-17T12:00:00Z" }),
    );
  });

  it("lets different blocks save and settle independently", async () => {
    const blockA = deferred<LearnerActivityRecord>();
    const blockB = deferred<LearnerActivityRecord>();
    const save = vi.fn<LearnerActivityPort["save"]>(({ blockId }) =>
      blockId === "block0000003" ? blockA.promise : blockB.promise,
    );
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });

    store.getState().ensureActivity({
      blockId: "block0000003",
      activityKind: "checklist",
      initial: { data: { checked: { "item-a": true } }, completed: false },
    });
    store.getState().ensureActivity({
      blockId: "block0000004",
      activityKind: "checklist",
      initial: { data: { checked: { "item-b": true } }, completed: false },
    });
    await flushPromises();

    expect(save).toHaveBeenCalledTimes(2);
    blockB.resolve(
      hostRecord({ checked: { "item-b": true } }, { updatedAt: "2026-07-17T12:00:00Z" }),
    );
    await flushPromises();
    expect(store.getState().saves["block0000004"]?.status).toBe("idle");
    expect(store.getState().saves["block0000003"]?.status).toBe("pending");

    blockA.resolve(hostRecord({ checked: { "item-a": true } }));
    await flushPromises();
    expect(store.getState().saves["block0000003"]?.status).toBe("idle");
  });

  it("continues a block tail after stale and current failures", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const third = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise);
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });

    store.getState().ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { total: 1 }, completed: false },
    });
    store.getState().setData("block0000001", { total: 2 });
    await flushPromises();
    first.reject(new Error("stale failure"));
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));

    expect(store.getState().saves["block0000001"]).toEqual({
      status: "pending",
      generation: 2,
      error: null,
    });

    second.reject(new Error("current failure"));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("error"));
    expect(store.getState().saves["block0000001"]).toEqual({
      status: "error",
      generation: 2,
      error: "current failure",
    });
    expect(store.getState().activities["block0000001"]?.data).toEqual({ total: 2 });

    store.getState().setCompleted("block0000001", true);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    third.resolve(hostRecord({ total: 2 }, { completed: true }));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    expect(store.getState().saves["block0000001"]).toEqual({
      status: "idle",
      generation: 3,
      error: null,
    });
  });

  it("treats invalid current host records as save failures without rollback", async () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async () => ({
        ...hostRecord({ checked: { "item-local": true } }),
        updatedAt: "not-a-timestamp",
      })),
    });

    store.getState().ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { checked: { "item-local": true } }, completed: false },
    });
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("error"));

    expect(store.getState().activities["block0000001"]?.data).toEqual({
      checked: { "item-local": true },
    });
    expect(store.getState().saves["block0000001"]?.status).toBe("error");
    expect(store.getState().saves["block0000001"]?.error).toMatch(/\S/);
  });

  it("keeps stale generations inert and drains the tail after the current save settles", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const third = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise);
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });
    const actions = store.getState();

    actions.ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { total: 1 }, completed: false },
    });
    actions.setData("block0000001", { total: 2 });
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);

    first.resolve(hostRecord({ total: 1 }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(store.getState().activities["block0000001"]?.data).toEqual({ total: 2 });
    expect(store.getState().saves["block0000001"]?.generation).toBe(2);

    second.resolve(hostRecord({ total: 2 }, { updatedAt: "2026-07-17T11:00:00Z" }));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(actions.setCompleted("block0000001", true)).toBe(true);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    third.resolve(hostRecord({ total: 2 }, { completed: true, updatedAt: "2026-07-17T12:00:00Z" }));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(store.getState().activities["block0000001"]?.completed).toBe(true);
    expect(store.getState().saves["block0000001"]?.generation).toBe(3);
    expect(Object.keys(store.getState()).sort()).toEqual([
      "activities",
      "artifactId",
      "ensureActivity",
      "hydration",
      "patchData",
      "saves",
      "setCompleted",
      "setData",
      "updateActivity",
    ]);
  });

  it("keeps hydration and the first authoritative initialization silent", async () => {
    const { session, record } = createSessionDouble();
    const hydratedStore = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record }) =>
        hostRecord(record.data, {
          activityKind: record.activityKind,
          completed: record.completed,
        }),
      ),
      getLearningEventSession: () => session,
    });
    hydrateBlock(hydratedStore, hostRecord({ checked: {} }));
    await flushPromises();
    expect(record).not.toHaveBeenCalled();

    const initializedStore = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record }) =>
        hostRecord(record.data, {
          activityKind: record.activityKind,
          completed: record.completed,
        }),
      ),
      getLearningEventSession: () => session,
    });
    initializedStore.getState().ensureActivity({
      blockId: "block0000001",
      activityKind: "checklist",
      initial: { data: { checked: {} }, completed: false },
    });

    await vi.waitFor(() =>
      expect(initializedStore.getState().saves["block0000001"]?.status).toBe("idle"),
    );
    await flushPromises();
    expect(record).not.toHaveBeenCalled();
  });

  it("records an authoritative data transition only after save acceptance without learner data", async () => {
    const save = deferred<LearnerActivityRecord>();
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(() => save.promise),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord({ reflection: "", revealed: false }, { activityKind: "reveal_reflect" }),
    );

    store.getState().setData("block0000001", {
      reflection: "must stay in learner state",
      revealed: false,
    });
    await flushPromises();
    expect(record).not.toHaveBeenCalled();

    save.resolve(
      hostRecord(
        { reflection: "must stay in learner state", revealed: false },
        { activityKind: "reveal_reflect", updatedAt: "2026-07-25T11:00:00Z" },
      ),
    );
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    await flushPromises();

    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "reveal_reflect",
      }),
    );
    expect(JSON.stringify(record.mock.calls)).not.toContain("must stay in learner state");
    expect(JSON.stringify(record.mock.calls)).not.toContain("2026-07-25T11:00:00Z");
  });

  it("records an accepted checklist item event before completing the activity", async () => {
    const save = deferred<LearnerActivityRecord>();
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(() => save.promise),
      getLearningEventSession: () => session,
    });
    hydrateBlock(store, hostRecord({ checked: {} }));

    store.getState().updateActivity("block0000001", {
      data: {
        checked: { "item-one": true },
        total: 1,
      },
      completed: true,
      learningEvent: {
        kind: "checklist-item-toggled",
        itemId: "item-one",
        checked: true,
        completedCount: 1,
        total: 1,
      },
    });
    await flushPromises();
    expect(record).not.toHaveBeenCalled();

    save.resolve(
      hostRecord(
        {
          checked: { "item-one": true },
          total: 1,
        },
        { completed: true, updatedAt: "2026-07-25T11:00:00Z" },
      ),
    );
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[0]).toEqual(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "checklist",
        event: {
          kind: "checklist-item-toggled",
          itemId: "item-one",
          checked: true,
          completedCount: 1,
          total: 1,
        },
      }),
    );
    expect(record.mock.calls[1]?.[0]).toMatchObject({
      type: "learner-activity.completed",
      blockId: "block0000001",
      activityKind: "checklist",
    });
  });

  it("falls back to generic interacted when checklist event details contradict an accepted save", async () => {
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record: saved }) =>
        hostRecord(saved.data, {
          completed: saved.completed,
          updatedAt: "2026-07-25T11:00:00Z",
        }),
      ),
      getLearningEventSession: () => session,
    });
    hydrateBlock(store, hostRecord({ checked: {}, total: 2 }));

    store.getState().updateActivity("block0000001", {
      data: { checked: { "item-one": true }, total: 2 },
      completed: false,
      learningEvent: {
        kind: "checklist-item-toggled",
        itemId: "item-two",
        checked: true,
        completedCount: 2,
        total: 2,
      },
    });
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "checklist",
      }),
    );
  });

  it("falls back to generic interacted when the host changes a checklist update", async () => {
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async () =>
        hostRecord({ checked: { "item-one": false } }, { updatedAt: "2026-07-25T11:00:00Z" }),
      ),
      getLearningEventSession: () => session,
    });
    hydrateBlock(store, hostRecord({ checked: {} }));

    store.getState().updateActivity("block0000001", {
      data: { checked: { "item-one": true } },
      completed: false,
      learningEvent: {
        kind: "checklist-item-toggled",
        itemId: "item-one",
        checked: true,
        completedCount: 1,
        total: 1,
      },
    });
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "checklist",
      }),
    );
  });

  it("falls back to generic interacted when the host changes a flashcard update", async () => {
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async () =>
        hostRecord(
          { flipped: { "card-one": false } },
          { activityKind: "flashcard", updatedAt: "2026-07-25T11:00:00Z" },
        ),
      ),
      getLearningEventSession: () => session,
    });
    hydrateBlock(store, hostRecord({ flipped: {} }, { activityKind: "flashcard" }));

    store.getState().updateActivity("block0000001", {
      data: { flipped: { "card-one": true } },
      completed: false,
      learningEvent: {
        kind: "flashcard-flipped",
        cardId: "card-one",
        face: "back",
      },
    });
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "flashcard",
      }),
    );
  });

  it("falls back to generic interacted when flashcard event details contradict an accepted save", async () => {
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record: saved }) =>
        hostRecord(saved.data, {
          activityKind: "flashcard",
          completed: saved.completed,
          updatedAt: "2026-07-25T11:00:00Z",
        }),
      ),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        { currentCardId: "card-one", flipped: {}, mastery: {}, total: 2 },
        { activityKind: "flashcard" },
      ),
    );

    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-one",
        flipped: { "card-one": true },
        mastery: {},
        total: 2,
      },
      completed: false,
      learningEvent: {
        kind: "flashcard-flipped",
        cardId: "card-two",
        face: "back",
      },
    });
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "flashcard",
      }),
    );
  });

  it("preserves an accepted Flashcard event when a later guided update suppresses reporting", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        { currentCardId: "card-one", flipped: {}, mastery: {}, total: 2 },
        { activityKind: "flashcard" },
      ),
    );

    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-one",
        flipped: { "card-one": true },
        mastery: {},
        total: 2,
      },
      completed: false,
      learningEvent: {
        kind: "flashcard-flipped",
        cardId: "card-one",
        face: "back",
      },
    });
    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-two",
        flipped: { "card-one": true },
        mastery: {},
        total: 2,
      },
      completed: false,
      learningEvent: null,
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    first.resolve(
      hostRecord(
        {
          currentCardId: "card-one",
          flipped: { "card-one": true },
          mastery: {},
          total: 2,
        },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "flashcard",
        event: {
          kind: "flashcard-flipped",
          cardId: "card-one",
          face: "back",
        },
      }),
    );

    second.resolve(
      hostRecord(
        {
          currentCardId: "card-two",
          flipped: { "card-one": true },
          mastery: {},
          total: 2,
        },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    expect(record).toHaveBeenCalledOnce();
  });

  it("preserves an accepted generic learner transition before a guided update", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        { currentCardId: "card-one", flipped: {}, mastery: {}, total: 3 },
        { activityKind: "flashcard" },
      ),
    );

    store.getState().patchData("block0000001", { currentCardId: "card-two" });
    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-three",
        flipped: {},
        mastery: {},
        total: 3,
      },
      completed: false,
      learningEvent: null,
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    first.resolve(
      hostRecord(
        { currentCardId: "card-two", flipped: {}, mastery: {}, total: 3 },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(store.getState().activities["block0000001"]?.data["currentCardId"]).toBe("card-three");
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "flashcard",
      }),
    );

    second.resolve(
      hostRecord(
        { currentCardId: "card-three", flipped: {}, mastery: {}, total: 3 },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    expect(record).toHaveBeenCalledOnce();
  });

  it("does not attribute a stale guided delta to a later normalized learner update", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        { currentCardId: "card-one", flipped: {}, mastery: {}, total: 2 },
        { activityKind: "flashcard" },
      ),
    );

    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-two",
        flipped: {},
        mastery: {},
        total: 2,
      },
      completed: false,
      learningEvent: null,
    });
    store.getState().updateActivity("block0000001", {
      data: {
        currentCardId: "card-two",
        flipped: { "card-two": true },
        mastery: {},
        total: 2,
      },
      completed: false,
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    first.resolve(
      hostRecord(
        { currentCardId: "card-two", flipped: {}, mastery: {}, total: 2 },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(record).not.toHaveBeenCalled();

    second.resolve(
      hostRecord(
        { currentCardId: "card-two", flipped: {}, mastery: {}, total: 2 },
        { activityKind: "flashcard" },
      ),
    );
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));
    expect(record).not.toHaveBeenCalled();
  });

  it("records only completed when the current generation changes data and completes", async () => {
    const first = deferred<LearnerActivityRecord>();
    const second = deferred<LearnerActivityRecord>();
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(store, hostRecord({ total: 0 }));

    store.getState().setData("block0000001", { total: 1 });
    store.getState().setCompleted("block0000001", true);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    first.resolve(hostRecord({ total: 1 }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(record).not.toHaveBeenCalled();

    second.resolve(hostRecord({ total: 1 }, { completed: true }));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      type: "learner-activity.completed",
      blockId: "block0000001",
    });
  });

  it("records reset data as interacted but ignores a completion-only reset", async () => {
    const changed = createSessionDouble();
    const changedStore = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record }) =>
        hostRecord(record.data, {
          activityKind: record.activityKind,
          completed: record.completed,
        }),
      ),
      getLearningEventSession: () => changed.session,
    });
    hydrateBlock(changedStore, hostRecord({ total: 2 }, { completed: true }));

    changedStore.getState().setData("block0000001", { total: 0 });
    changedStore.getState().setCompleted("block0000001", false);
    await vi.waitFor(() =>
      expect(changedStore.getState().saves["block0000001"]?.status).toBe("idle"),
    );
    expect(changed.record).toHaveBeenCalledTimes(1);
    expect(changed.record.mock.calls[0]?.[0].type).toBe("learner-activity.interacted");

    const completionOnly = createSessionDouble();
    const completionOnlyStore = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async ({ record }) =>
        hostRecord(record.data, {
          activityKind: record.activityKind,
          completed: record.completed,
        }),
      ),
      getLearningEventSession: () => completionOnly.session,
    });
    hydrateBlock(completionOnlyStore, hostRecord({ total: 0 }, { completed: true }));

    completionOnlyStore.getState().setCompleted("block0000001", false);
    await vi.waitFor(() =>
      expect(completionOnlyStore.getState().saves["block0000001"]?.status).toBe("idle"),
    );
    expect(completionOnly.record).not.toHaveBeenCalled();
  });

  it("ignores timestamps and object key order but treats array order as progress", async () => {
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockResolvedValueOnce(
        hostRecord(
          {
            order: ["card-a", "card-b"],
            flipped: { "card-b": false, "card-a": true },
            total: 2,
          },
          { activityKind: "flashcard", updatedAt: "2026-07-25T11:00:00Z" },
        ),
      )
      .mockResolvedValueOnce(
        hostRecord(
          {
            total: 2,
            flipped: { "card-a": true, "card-b": false },
            order: ["card-b", "card-a"],
          },
          { activityKind: "flashcard", updatedAt: "2026-07-25T12:00:00Z" },
        ),
      );
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        {
          total: 2,
          flipped: { "card-a": true, "card-b": false },
          order: ["card-a", "card-b"],
        },
        { activityKind: "flashcard" },
      ),
    );

    store.getState().setData("block0000001", {
      order: ["card-a", "card-b"],
      flipped: { "card-b": false, "card-a": true },
      total: 2,
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 1,
      }),
    );
    expect(record).not.toHaveBeenCalled();

    store.getState().setData("block0000001", {
      total: 2,
      flipped: { "card-a": true, "card-b": false },
      order: ["card-b", "card-a"],
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 2,
      }),
    );
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[0].type).toBe("learner-activity.interacted");
  });

  it("validates reveal-reflect-revealed telemetry against accepted state without leaking prose", async () => {
    const save = vi
      .fn<LearnerActivityPort["save"]>()
      .mockResolvedValueOnce(
        hostRecord(
          { reflection: "My private reflection prose", revealed: true },
          {
            activityKind: "reveal_reflect",
            completed: true,
            updatedAt: "2026-07-25T11:00:00Z",
          },
        ),
      )
      .mockResolvedValueOnce(
        hostRecord(
          { reflection: "", revealed: false },
          {
            activityKind: "reveal_reflect",
            completed: false,
            updatedAt: "2026-07-25T12:00:00Z",
          },
        ),
      );
    const { session, record } = createSessionDouble();
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
      getLearningEventSession: () => session,
    });
    hydrateBlock(
      store,
      hostRecord(
        { reflection: "My private reflection prose", revealed: false },
        { activityKind: "reveal_reflect" },
      ),
    );

    store.getState().updateActivity("block0000001", {
      data: { reflection: "My private reflection prose", revealed: true },
      completed: true,
      learningEvent: {
        kind: "reveal-reflect-revealed",
        hasReflection: true,
      },
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 1,
      }),
    );
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0]?.[0]).toEqual(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "reveal_reflect",
        event: {
          kind: "reveal-reflect-revealed",
          hasReflection: true,
        },
      }),
    );
    expect(record.mock.calls[1]?.[0]).toMatchObject({
      type: "learner-activity.completed",
      blockId: "block0000001",
      activityKind: "reveal_reflect",
    });
    expect(JSON.stringify(record.mock.calls)).not.toContain("My private reflection prose");

    // Contradictory event falls back to generic interacted
    store.getState().updateActivity("block0000001", {
      data: { reflection: "", revealed: false },
      completed: false,
      learningEvent: {
        kind: "reveal-reflect-revealed",
        hasReflection: true,
      },
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 2,
      }),
    );
    expect(record).toHaveBeenCalledTimes(3);
    expect(record.mock.calls[2]?.[0]).toEqual(
      learnerActivityInput({
        rootActivityId: ROOT_ACTIVITY_ID,
        blockId: "block0000001",
        activityKind: "reveal_reflect",
      }),
    );
  });

  it("ignores rejected or invalid responses and preserves the baseline for recovery", async () => {
    const sessionDouble = createSessionDouble();
    const rejected = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(async () => {
        throw new Error("save rejected");
      }),
      getLearningEventSession: () => sessionDouble.session,
    });
    hydrateBlock(rejected, hostRecord({ total: 0 }));
    rejected.getState().setData("block0000001", { total: 1 });
    await vi.waitFor(() => expect(rejected.getState().saves["block0000001"]?.status).toBe("error"));

    const invalidSave = vi
      .fn<LearnerActivityPort["save"]>()
      .mockResolvedValueOnce({
        ...hostRecord({ total: 0 }, { completed: true }),
        updatedAt: "invalid",
      })
      .mockResolvedValueOnce(
        hostRecord({ total: 0 }, { completed: true, updatedAt: "2026-07-25T12:00:00Z" }),
      );
    const invalid = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(invalidSave),
      getLearningEventSession: () => sessionDouble.session,
    });
    hydrateBlock(invalid, hostRecord({ total: 0 }));
    invalid.getState().setCompleted("block0000001", true);
    await vi.waitFor(() => expect(invalid.getState().saves["block0000001"]?.status).toBe("error"));
    expect(sessionDouble.record).not.toHaveBeenCalled();

    invalid.getState().setCompleted("block0000001", true);
    await vi.waitFor(() =>
      expect(invalid.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 2,
      }),
    );
    expect(sessionDouble.record).toHaveBeenCalledTimes(1);
    expect(sessionDouble.record.mock.calls[0]?.[0].type).toBe("learner-activity.completed");
  });

  it("keeps persistence authoritative when recording is absent or throws", async () => {
    const savingPort = createPort(async ({ record }) =>
      hostRecord(record.data, {
        activityKind: record.activityKind,
        completed: record.completed,
        updatedAt: "2026-07-25T11:00:00Z",
      }),
    );
    const laterSession = createSessionDouble();
    let currentSession: LearningEventSession | null = null;
    const absent = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: savingPort,
      getLearningEventSession: () => currentSession,
    });
    hydrateBlock(absent, hostRecord({ total: 0 }));
    absent.getState().setData("block0000001", { total: 1 });

    const throwingAccessor = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: savingPort,
      getLearningEventSession: () => {
        throw new Error("session unavailable");
      },
    });
    hydrateBlock(throwingAccessor, hostRecord({ total: 0 }));
    throwingAccessor.getState().setData("block0000001", { total: 1 });

    const throwingRecord = createSessionDouble(() => {
      throw new Error("recording unavailable");
    });
    const throwingSession = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: savingPort,
      getLearningEventSession: () => throwingRecord.session,
    });
    hydrateBlock(throwingSession, hostRecord({ total: 0 }));
    throwingSession.getState().setData("block0000001", { total: 1 });

    await vi.waitFor(() => {
      expect(absent.getState().saves["block0000001"]?.status).toBe("idle");
      expect(throwingAccessor.getState().saves["block0000001"]?.status).toBe("idle");
      expect(throwingSession.getState().saves["block0000001"]?.status).toBe("idle");
    });
    expect(absent.getState().activities["block0000001"]?.data).toEqual({ total: 1 });
    expect(throwingAccessor.getState().activities["block0000001"]?.data).toEqual({ total: 1 });
    expect(throwingSession.getState().activities["block0000001"]?.data).toEqual({ total: 1 });

    currentSession = laterSession.session;
    absent.getState().setData("block0000001", { total: 1 });
    await vi.waitFor(() =>
      expect(absent.getState().saves["block0000001"]).toMatchObject({
        status: "idle",
        generation: 2,
      }),
    );
    expect(laterSession.record).not.toHaveBeenCalled();
  });

  it("resolves the current session only when a save becomes authoritative", async () => {
    const save = deferred<LearnerActivityRecord>();
    const oldSession = createSessionDouble();
    const newSession = createSessionDouble();
    let currentSession = oldSession.session;
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(() => save.promise),
      getLearningEventSession: () => currentSession,
    });
    hydrateBlock(store, hostRecord({ total: 0 }));

    store.getState().setData("block0000001", { total: 1 });
    currentSession = newSession.session;
    save.resolve(hostRecord({ total: 1 }, { updatedAt: "2026-07-25T11:00:00Z" }));
    await vi.waitFor(() => expect(store.getState().saves["block0000001"]?.status).toBe("idle"));

    expect(oldSession.record).not.toHaveBeenCalled();
    expect(newSession.record).toHaveBeenCalledTimes(1);
    expect(newSession.record.mock.calls[0]?.[0].type).toBe("learner-activity.interacted");
  });

  it("saves and round-trips 4000-code-point astral reflections and 64-code-point astral keys without truncation, and rejects 4001/65", async () => {
    const savedPayloads: Array<{
      readonly blockId: string;
      readonly record: {
        readonly activityKind: string;
        readonly data: Record<string, unknown>;
        readonly completed: boolean;
      };
    }> = [];
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ blockId, record }) => {
      savedPayloads.push({ blockId, record: structuredClone(record) });
      return {
        ...record,
        updatedAt: "2026-12-27T12:00:00Z",
      };
    });
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: createPort(save),
    });

    const boundaryAstralReflection = `${"a".repeat(3999)}😀`;
    const fourThousandEmojis = "😀".repeat(4000);
    const overLimitAsciiPlusEmoji = `${"a".repeat(4000)}😀`;
    const overLimitEmojis = "😀".repeat(4001);
    const boundaryAstralKey = `${"a".repeat(63)}😀`;
    const overLimitAstralKey = `${"a".repeat(64)}😀`;

    expect(boundaryAstralReflection.length).toBe(4001);
    expect(fourThousandEmojis.length).toBe(8000);
    expect(boundaryAstralKey.length).toBe(65);

    store.getState().ensureActivity({
      blockId: "rvrfblk00001",
      activityKind: "reveal_reflect",
      initial: { data: { reflection: "", revealed: false }, completed: false },
    });
    await vi.waitFor(() => expect(store.getState().saves["rvrfblk00001"]?.status).toBe("idle"));

    store.getState().updateActivity("rvrfblk00001", {
      data: { reflection: boundaryAstralReflection, revealed: true },
      completed: true,
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["rvrfblk00001"]).toMatchObject({
        status: "idle",
        generation: 2,
      }),
    );
    expect(store.getState().activities["rvrfblk00001"]?.data["reflection"]).toBe(
      boundaryAstralReflection,
    );
    expect(savedPayloads.at(-1)?.record.data["reflection"]).toBe(boundaryAstralReflection);

    store.getState().updateActivity("rvrfblk00001", {
      data: { reflection: fourThousandEmojis, revealed: true },
      completed: true,
    });
    await vi.waitFor(() =>
      expect(store.getState().saves["rvrfblk00001"]).toMatchObject({
        status: "idle",
        generation: 3,
      }),
    );
    expect(store.getState().activities["rvrfblk00001"]?.data["reflection"]).toBe(
      fourThousandEmojis,
    );
    expect(savedPayloads.at(-1)?.record.data["reflection"]).toBe(fourThousandEmojis);

    // 4001 Unicode code points are rejected without mutating store state or invoking the host port.
    const callsBeforeInvalid = save.mock.calls.length;
    for (const overLimit of [overLimitAsciiPlusEmoji, overLimitEmojis, "é".repeat(4001)]) {
      expect(() =>
        store.getState().updateActivity("rvrfblk00001", {
          data: { reflection: overLimit, revealed: true },
          completed: true,
        }),
      ).toThrow();
    }
    expect(save.mock.calls.length).toBe(callsBeforeInvalid);
    expect(store.getState().activities["rvrfblk00001"]?.data["reflection"]).toBe(
      fourThousandEmojis,
    );

    // 64 code-point astral item keys save intact; 65 code-point keys are rejected.
    store.getState().ensureActivity({
      blockId: "chklblk00001",
      activityKind: "checklist",
      initial: { data: { checked: { [boundaryAstralKey]: true }, total: 1 }, completed: true },
    });
    await vi.waitFor(() => expect(store.getState().saves["chklblk00001"]?.status).toBe("idle"));
    expect(store.getState().activities["chklblk00001"]?.data["checked"]).toEqual({
      [boundaryAstralKey]: true,
    });
    expect(() =>
      store.getState().setData("chklblk00001", { checked: { [overLimitAstralKey]: true } }),
    ).toThrow();
  });
});
