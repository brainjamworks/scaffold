import { describe, expect, it, vi } from "vite-plus/test";

import type { LearnerActivitySnapshot } from "@scaffold/contracts";
import {
  createLearnerActivityStore,
  hydrateLearnerActivitySnapshot,
  projectLearnerActivitySnapshot,
} from "./index";

function activityRecord(): LearnerActivitySnapshot["activities"][string] {
  return {
    activityKind: "checklist",
    data: { checked: { "item-1": true }, total: 1 },
    completed: false,
    updatedAt: "2026-07-17T10:00:00Z",
  };
}

function snapshot(
  activities: LearnerActivitySnapshot["activities"] = {
    block0000001: activityRecord(),
  },
): LearnerActivitySnapshot {
  return {
    snapshotVersion: 1,
    artifactId: "course-1",
    activities,
  };
}

describe("learner activity hydration", () => {
  it("applies records atomically before block registration", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });

    hydrateLearnerActivitySnapshot(store, snapshot());

    expect(store.getState().hydration).toEqual({ status: "ready", error: null });
    expect(store.getState().activities).toEqual(snapshot().activities);
    expect(store.getState().saves).toEqual({});
    expect(
      store.getState().ensureActivity({
        blockId: "block0000001",
        activityKind: "checklist",
        initial: { data: { checked: { "item-2": true }, total: 1 }, completed: true },
      }),
    ).toBe(true);
    expect(store.getState().activities["block0000001"]).toEqual(
      snapshot().activities["block0000001"],
    );
  });

  it("uses defaults only for records absent from the hydrated snapshot", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    hydrateLearnerActivitySnapshot(store, snapshot());

    store.getState().ensureActivity({
      blockId: "block0000002",
      activityKind: "flashcard",
      initial: { data: { currentCardId: "card-2", total: 2 }, completed: true },
    });

    expect(store.getState().activities["block0000002"]).toEqual({
      activityKind: "flashcard",
      data: { currentCardId: "card-2", total: 2 },
      completed: true,
      updatedAt: null,
    });
  });

  it("rejects a later registration whose kind conflicts with hydrated identity", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    hydrateLearnerActivitySnapshot(store, snapshot());

    expect(() =>
      store.getState().ensureActivity({
        blockId: "block0000001",
        activityKind: "flashcard",
        initial: { data: {}, completed: false },
      }),
    ).toThrow("activityKind cannot change");
    expect(store.getState().activities).toEqual(snapshot().activities);
  });

  it("parses the complete value before reading current store state", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    const getState = vi.spyOn(store, "getState");

    expect(() => hydrateLearnerActivitySnapshot(store, { snapshotVersion: 1 })).toThrow();
    expect(getState).not.toHaveBeenCalled();
  });

  it.each([
    ["future", { ...snapshot(), snapshotVersion: 2 }],
    ["foreign", { ...snapshot(), provider: "xblock" }],
    [
      "composite key",
      snapshot({
        "artifact:course-1/block:block-1": activityRecord(),
      }),
    ],
    [
      "invalid data",
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          block0000001: { ...activityRecord(), data: { invalid: undefined } },
        },
      },
    ],
    [
      "unknown kind",
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          block0000001: { ...activityRecord(), activityKind: "mystery_activity" },
        },
      },
    ],
    [
      "submitted score field",
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          block0000001: { ...activityRecord(), data: { checked: {}, score: 100 } },
        },
      },
    ],
    [
      "invalid timestamp",
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          block0000001: { ...activityRecord(), updatedAt: "not-a-timestamp" },
        },
      },
    ],
    ["artifact mismatch", { ...snapshot(), artifactId: "course-2" }],
  ])("rejects a %s snapshot without partial mutation", (_name, value) => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    store.getState().ensureActivity({
      blockId: "block0000005",
      activityKind: "checklist",
      initial: { data: { checked: { "item-existing": true } }, completed: false },
    });
    const before = store.getState();

    expect(() => hydrateLearnerActivitySnapshot(store, value)).toThrow();

    expect(store.getState().activities).toBe(before.activities);
    expect(store.getState().hydration).toBe(before.hydration);
    expect(store.getState().saves).toBe(before.saves);
  });

  it("atomically replaces existing records with an empty snapshot", () => {
    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    store.getState().ensureActivity({
      blockId: "block0000005",
      activityKind: "checklist",
      initial: { data: { checked: { "item-existing": true } }, completed: false },
    });

    hydrateLearnerActivitySnapshot(store, snapshot({}));

    expect(store.getState().activities).toEqual({});
    expect(store.getState().hydration).toEqual({ status: "ready", error: null });
  });
});

describe("learner activity projection", () => {
  it("serializes only Contract-owned durable records and round-trips", () => {
    const source = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    hydrateLearnerActivitySnapshot(source, snapshot());
    source.setState({
      hydration: { status: "error", error: "transient load failure" },
      saves: {
        block0000001: { status: "error", generation: 7, error: "transient save failure" },
      },
    });

    const projected = projectLearnerActivitySnapshot(source);

    expect(projected).toEqual(snapshot());
    expect(projected).not.toHaveProperty("hydration");
    expect(projected).not.toHaveProperty("saves");
    expect(Object.keys(projected).sort()).toEqual(["activities", "artifactId", "snapshotVersion"]);

    const target = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    hydrateLearnerActivitySnapshot(target, projected);
    expect(projectLearnerActivitySnapshot(target)).toEqual(projected);
  });

  it("hydrates and projects 4000-code-point astral reflections and 64-code-point astral keys without truncation, and rejects 4001/65", () => {
    const boundaryAstralReflection = `${"a".repeat(3999)}😀`;
    const fourThousandEmojis = "😀".repeat(4000);
    const boundaryAstralKey = `${"a".repeat(63)}😀`;

    const unicodeSnapshot: LearnerActivitySnapshot = {
      snapshotVersion: 1,
      artifactId: "course-1",
      activities: {
        rvrfblk00001: {
          activityKind: "reveal_reflect",
          data: { reflection: boundaryAstralReflection, revealed: true },
          completed: true,
          updatedAt: "2026-12-27T12:00:00Z",
        },
        rvrfblk00002: {
          activityKind: "reveal_reflect",
          data: { reflection: fourThousandEmojis, revealed: false },
          completed: false,
          updatedAt: "2026-12-27T12:01:00Z",
        },
        chklblk00001: {
          activityKind: "checklist",
          data: { checked: { [boundaryAstralKey]: true }, total: 1 },
          completed: true,
          updatedAt: "2026-12-27T12:02:00Z",
        },
      },
    };

    const store = createLearnerActivityStore({
      artifactId: "course-1",
      learnerActivityPort: null,
    });
    hydrateLearnerActivitySnapshot(store, unicodeSnapshot);
    expect(store.getState().activities["rvrfblk00001"]?.data["reflection"]).toBe(
      boundaryAstralReflection,
    );
    expect(store.getState().activities["rvrfblk00002"]?.data["reflection"]).toBe(
      fourThousandEmojis,
    );
    expect(store.getState().activities["chklblk00001"]?.data["checked"]).toEqual({
      [boundaryAstralKey]: true,
    });
    expect(projectLearnerActivitySnapshot(store)).toEqual(unicodeSnapshot);

    const beforeInvalid = store.getState().activities;
    for (const invalidSnapshot of [
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          rvrfblk00001: {
            activityKind: "reveal_reflect",
            data: { reflection: `${"a".repeat(4000)}😀`, revealed: true },
            completed: true,
            updatedAt: "2026-12-27T12:00:00Z",
          },
        },
      },
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          rvrfblk00001: {
            activityKind: "reveal_reflect",
            data: { reflection: "😀".repeat(4001), revealed: true },
            completed: true,
            updatedAt: "2026-12-27T12:00:00Z",
          },
        },
      },
      {
        snapshotVersion: 1,
        artifactId: "course-1",
        activities: {
          chklblk00001: {
            activityKind: "checklist",
            data: { checked: { [`${"a".repeat(64)}😀`]: true }, total: 1 },
            completed: true,
            updatedAt: "2026-12-27T12:02:00Z",
          },
        },
      },
    ]) {
      expect(() => hydrateLearnerActivitySnapshot(store, invalidSnapshot)).toThrow();
      expect(store.getState().activities).toBe(beforeInvalid);
    }
  });
});
