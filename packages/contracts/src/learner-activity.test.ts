import { describe, expect, it } from "vite-plus/test";

import {
  ChecklistLearnerActivityDataSchema,
  FlashcardLearnerActivityDataSchema,
  INSTALLED_LEARNER_ACTIVITY_KINDS,
  InstalledLearnerActivityRecordSchema,
  LEARNER_ACTIVITY_CONTRACT_METADATA,
  LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES,
  LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
  LearnerActivityDataSchema,
  LearnerActivityJsonValueSchema,
  LearnerActivityKindSchema,
  LearnerActivityRecordSchema,
  LearnerActivitySnapshotSchema,
  REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
  RevealReflectLearnerActivityDataSchema,
  SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
  isInstalledLearnerActivityKind,
  type LearnerActivityData,
  type LearnerActivityRecord,
  type LearnerActivitySnapshot,
} from "./index";

const checklistRecord: LearnerActivityRecord = {
  activityKind: "checklist",
  data: {
    checked: { item00000001: true, item00000002: false },
    total: 2,
  },
  completed: false,
  updatedAt: null,
};

const flashcardRecord: LearnerActivityRecord = {
  activityKind: "flashcard",
  data: {
    currentCardId: "card00000001",
    flipped: { card00000001: true },
    mastery: { card00000001: "gotIt" },
    order: ["card00000001"],
    total: 1,
  },
  completed: true,
  updatedAt: "2026-07-16T13:30:00+01:00",
};

const revealReflectRecord: LearnerActivityRecord = {
  activityKind: "reveal_reflect",
  data: {
    reflection: "Active recall strengthens long-term retention.",
    revealed: true,
  },
  completed: true,
  updatedAt: "2026-12-27T10:15:00Z",
};

const snapshot: LearnerActivitySnapshot = {
  snapshotVersion: 1,
  artifactId: "artifact-1",
  activities: {
    block_000001: checklistRecord,
    block_000002: flashcardRecord,
    block_000003: revealReflectRecord,
  },
};

const portableUpdatedAtValues = [
  "0001-01-01T00:00:00Z",
  "9999-12-31T23:59:59.123456Z",
  "2024-02-29T23:59:59+23:59",
  "2026-07-16T00:00:00-00:00",
];

const nonPortableUpdatedAtValues = [
  "0000-01-01T00:00:00Z",
  "10000-01-01T00:00:00Z",
  "2026-01-01t00:00:00Z",
  "2026-01-01 00:00:00Z",
  "2026-01-01T00:00:00z",
  "2026-01-01T23:59:60Z",
  "2026-01-01T00:00:00+2400",
  "2026-01-01T00:00:00+24:00",
  "2026-01-01T00:00:00+00:60",
  "2025-02-29T00:00:00Z",
  "2026-04-31T00:00:00Z",
];

describe("learner activity contracts", () => {
  it("exposes a closed set of installed activity kinds and contract metadata", () => {
    expect(INSTALLED_LEARNER_ACTIVITY_KINDS).toEqual(["checklist", "flashcard", "reveal_reflect"]);
    expect(Object.keys(LEARNER_ACTIVITY_CONTRACT_METADATA).sort()).toEqual([
      "checklist",
      "flashcard",
      "reveal_reflect",
    ]);

    for (const kind of INSTALLED_LEARNER_ACTIVITY_KINDS) {
      expect(LearnerActivityKindSchema.safeParse(kind).success).toBe(true);
      expect(isInstalledLearnerActivityKind(kind)).toBe(true);
      expect(LEARNER_ACTIVITY_CONTRACT_METADATA[kind].nodeType).toBe(kind);
    }

    for (const unknownKind of ["", "   ", "custom", "flashcards", "quiz", "mcq", null, 42]) {
      expect(LearnerActivityKindSchema.safeParse(unknownKind).success).toBe(false);
      expect(isInstalledLearnerActivityKind(unknownKind)).toBe(false);
    }
  });

  it("requires activity record keys to be authored embedded node ids", () => {
    expect(
      LearnerActivitySnapshotSchema.safeParse({
        ...snapshot,
        activities: { block_000001: checklistRecord },
      }).success,
    ).toBe(true);
    expect(
      LearnerActivitySnapshotSchema.safeParse({
        ...snapshot,
        activities: { "block-1": checklistRecord },
      }).success,
    ).toBe(false);
  });

  it("accepts strict version 1 snapshots with bounded per-kind activity states", () => {
    const data: LearnerActivityData = {
      text: "value",
      count: 2,
      active: true,
      empty: null,
      list: ["nested", 1, false, null, { deeper: [0] }],
      object: { child: { value: "ok" } },
    };

    expect(SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION).toBe(1);
    expect(LearnerActivityDataSchema.parse(data)).toEqual(data);
    expect(LearnerActivitySnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it("omits undefined data fields from public records and snapshot entries", () => {
    const checklist = { ...checklistRecord, data: { checked: undefined, total: 0 } };
    const flashcard = {
      ...flashcardRecord,
      data: {
        currentCardId: null,
        flipped: { card00000001: false },
        mastery: undefined,
        order: undefined,
        total: undefined,
      },
    };
    const revealReflect = { ...revealReflectRecord, data: { reflection: "", revealed: false } };
    const activities = {
      block_000001: checklist,
      block_000002: flashcard,
      block_000003: revealReflect,
    };
    const parsed = LearnerActivitySnapshotSchema.parse({ ...snapshot, activities });

    const cases = [
      {
        key: "block_000001",
        input: checklist,
        expectedData: { total: 0 },
        omitted: ["checked"],
      },
      {
        key: "block_000002",
        input: flashcard,
        expectedData: { currentCardId: null, flipped: { card00000001: false } },
        omitted: ["mastery", "order", "total"],
      },
      {
        key: "block_000003",
        input: revealReflect,
        expectedData: revealReflect.data,
        omitted: [],
      },
    ];
    for (const { key, input, expectedData, omitted } of cases) {
      const record = LearnerActivityRecordSchema.parse(input);
      const snapshotRecord = parsed.activities[key];
      if (!snapshotRecord) throw new Error(`Missing parsed activity ${key}`);
      expect(record).toStrictEqual({ ...input, data: expectedData });
      expect(snapshotRecord).toStrictEqual(record);

      const installed = InstalledLearnerActivityRecordSchema.parse(input);
      expect(installed).toStrictEqual(input);
      for (const field of omitted) {
        expect(Object.hasOwn(installed.data, field)).toBe(true);
        expect(Object.hasOwn(record.data, field)).toBe(false);
        expect(Object.hasOwn(snapshotRecord.data, field)).toBe(false);
      }
    }

    expect(ChecklistLearnerActivityDataSchema.parse(checklist.data)).toStrictEqual(checklist.data);
    expect(FlashcardLearnerActivityDataSchema.parse(flashcard.data)).toStrictEqual(flashcard.data);
  });

  it.each([
    { checked: undefined, unexpected: undefined },
    { checked: { item00000001: undefined }, total: undefined },
    { checked: undefined, total: null },
  ])("preserves validation diagnostics for malformed data %j", (data) => {
    const input = { ...checklistRecord, data };
    const installed = InstalledLearnerActivityRecordSchema.safeParse(input);
    expect(installed.success).toBe(false);
    if (installed.success) throw new Error("Expected installed activity validation to fail");

    const record = LearnerActivityRecordSchema.safeParse(input);
    expect(record.success).toBe(false);
    if (record.success) throw new Error("Expected public activity validation to fail");
    expect(record.error.issues).toStrictEqual(installed.error.issues);

    const result = LearnerActivitySnapshotSchema.safeParse({
      ...snapshot,
      activities: { block_000001: input },
    });
    expect(result.success).toBe(false);
    if (result.success) throw new Error("Expected snapshot validation to fail");
    expect(result.error.issues).toStrictEqual(
      installed.error.issues.map((issue) => ({
        ...issue,
        path: ["activities", "block_000001", ...issue.path],
      })),
    );
  });

  it("enforces bounded per-kind state limits and rejects score injection or cross-kind data", () => {
    const tooManyEntries = Object.fromEntries(
      Array.from({ length: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES + 1 }, (_, index) => [
        `item${String(index).padStart(8, "0")}`,
        true,
      ]),
    );
    const overLongKey = "a".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1);
    const overLongOrder = Array.from(
      { length: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES + 1 },
      (_, index) => `card${String(index).padStart(8, "0")}`,
    );

    expect(ChecklistLearnerActivityDataSchema.safeParse({ checked: tooManyEntries }).success).toBe(
      false,
    );
    expect(
      ChecklistLearnerActivityDataSchema.safeParse({ checked: { [overLongKey]: true } }).success,
    ).toBe(false);
    expect(
      ChecklistLearnerActivityDataSchema.safeParse({
        total: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES + 1,
      }).success,
    ).toBe(false);
    expect(ChecklistLearnerActivityDataSchema.safeParse({ checked: {}, score: 1 }).success).toBe(
      false,
    );

    expect(FlashcardLearnerActivityDataSchema.safeParse({ flipped: tooManyEntries }).success).toBe(
      false,
    );
    expect(FlashcardLearnerActivityDataSchema.safeParse({ order: overLongOrder }).success).toBe(
      false,
    );
    expect(
      FlashcardLearnerActivityDataSchema.safeParse({ mastery: { card00000001: "passed" } }).success,
    ).toBe(false);
    expect(FlashcardLearnerActivityDataSchema.safeParse({ score: 1 }).success).toBe(false);

    expect(
      RevealReflectLearnerActivityDataSchema.safeParse({
        reflection: "x".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH),
        revealed: false,
      }).success,
    ).toBe(true);
    expect(
      RevealReflectLearnerActivityDataSchema.safeParse({
        reflection: "x".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
        revealed: false,
      }).success,
    ).toBe(false);
    expect(
      RevealReflectLearnerActivityDataSchema.safeParse({
        reflection: "Valid",
        revealed: true,
        score: 1,
      }).success,
    ).toBe(false);

    // Cross-kind data mismatch is rejected.
    expect(
      LearnerActivityRecordSchema.safeParse({
        ...checklistRecord,
        data: revealReflectRecord.data,
      }).success,
    ).toBe(false);
    expect(
      LearnerActivityRecordSchema.safeParse({
        ...revealReflectRecord,
        data: checklistRecord.data,
      }).success,
    ).toBe(false);
  });

  it("counts string bounds by Unicode code points across BMP and astral characters", () => {
    const bmpMaxReflection = "é".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    const astralBoundaryReflection = `${"a".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH - 1)}😀`;
    const allAstralReflection = "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);

    expect(astralBoundaryReflection.length).toBe(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1);
    expect(allAstralReflection.length).toBe(REVEAL_REFLECT_MAX_REFLECTION_LENGTH * 2);

    for (const reflection of [bmpMaxReflection, astralBoundaryReflection, allAstralReflection]) {
      expect(
        RevealReflectLearnerActivityDataSchema.safeParse({ reflection, revealed: true }).success,
      ).toBe(true);
    }

    for (const reflection of [
      "é".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
      `${"a".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH)}😀`,
      "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
    ]) {
      expect(
        RevealReflectLearnerActivityDataSchema.safeParse({ reflection, revealed: true }).success,
      ).toBe(false);
    }

    const bmpMaxKey = "é".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH);
    const astralBoundaryKey = `${"a".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH - 1)}😀`;
    const allAstralKey = "😀".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH);

    expect(astralBoundaryKey.length).toBe(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1);
    expect(allAstralKey.length).toBe(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH * 2);

    for (const key of [bmpMaxKey, astralBoundaryKey, allAstralKey]) {
      expect(
        ChecklistLearnerActivityDataSchema.safeParse({ checked: { [key]: true } }).success,
      ).toBe(true);
      expect(
        FlashcardLearnerActivityDataSchema.safeParse({
          currentCardId: key,
          flipped: { [key]: true },
          mastery: { [key]: "gotIt" },
          order: [key],
        }).success,
      ).toBe(true);
    }

    for (const overKey of [
      "é".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1),
      `${"a".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH)}😀`,
      "😀".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1),
    ]) {
      expect(
        ChecklistLearnerActivityDataSchema.safeParse({ checked: { [overKey]: true } }).success,
      ).toBe(false);
      expect(FlashcardLearnerActivityDataSchema.safeParse({ currentCardId: overKey }).success).toBe(
        false,
      );
      expect(
        FlashcardLearnerActivityDataSchema.safeParse({ flipped: { [overKey]: true } }).success,
      ).toBe(false);
      expect(
        FlashcardLearnerActivityDataSchema.safeParse({ mastery: { [overKey]: "gotIt" } }).success,
      ).toBe(false);
      expect(FlashcardLearnerActivityDataSchema.safeParse({ order: [overKey] }).success).toBe(
        false,
      );
    }
  });

  it("accepts null or timestamps in the portable learner activity subset", () => {
    expect(LearnerActivityRecordSchema.safeParse(checklistRecord).success).toBe(true);
    expect(LearnerActivityRecordSchema.safeParse(flashcardRecord).success).toBe(true);
    expect(LearnerActivityRecordSchema.safeParse(revealReflectRecord).success).toBe(true);

    for (const updatedAt of portableUpdatedAtValues) {
      expect(LearnerActivityRecordSchema.safeParse({ ...checklistRecord, updatedAt }).success).toBe(
        true,
      );
    }
  });

  it("rejects timestamps outside the portable learner activity subset", () => {
    for (const updatedAt of nonPortableUpdatedAtValues) {
      expect(LearnerActivityRecordSchema.safeParse({ ...checklistRecord, updatedAt }).success).toBe(
        false,
      );
    }
  });

  it("requires every snapshot and record field and rejects extra fields", () => {
    for (const field of ["snapshotVersion", "artifactId", "activities"]) {
      const incomplete = structuredClone(snapshot);
      Reflect.deleteProperty(incomplete, field);
      expect(LearnerActivitySnapshotSchema.safeParse(incomplete).success).toBe(false);
    }

    for (const field of ["activityKind", "data", "completed", "updatedAt"]) {
      const incomplete = structuredClone(checklistRecord);
      Reflect.deleteProperty(incomplete, field);
      expect(LearnerActivityRecordSchema.safeParse(incomplete).success).toBe(false);
    }

    expect(
      LearnerActivitySnapshotSchema.safeParse({ ...snapshot, provider: "xblock" }).success,
    ).toBe(false);
    expect(LearnerActivityRecordSchema.safeParse({ ...checklistRecord, score: 1 }).success).toBe(
      false,
    );
  });

  it("rejects invalid version, identity, arbitrary kinds, timestamp, and runtime composite keys", () => {
    expect(
      LearnerActivitySnapshotSchema.safeParse({ ...snapshot, snapshotVersion: 2 }).success,
    ).toBe(false);

    for (const artifactId of ["", "   ", "\t"]) {
      expect(LearnerActivitySnapshotSchema.safeParse({ ...snapshot, artifactId }).success).toBe(
        false,
      );
    }
    for (const activityKind of ["", "   ", "\t", "arbitrary_kind", "quiz"]) {
      expect(
        LearnerActivityRecordSchema.safeParse({ ...checklistRecord, activityKind }).success,
      ).toBe(false);
    }
    for (const blockId of ["", "   ", "artifact:artifact-1/block:block-1"]) {
      expect(
        LearnerActivitySnapshotSchema.safeParse({
          ...snapshot,
          activities: { [blockId]: checklistRecord },
        }).success,
      ).toBe(false);
    }
    for (const updatedAt of [
      "2026-07-16",
      "2026-07-16T12:30:00",
      "2026-07-16T12:30:00+25:00",
      "not-a-timestamp",
    ]) {
      expect(LearnerActivityRecordSchema.safeParse({ ...checklistRecord, updatedAt }).success).toBe(
        false,
      );
    }
  });

  it("requires an object at the data root", () => {
    for (const data of [null, true, 1, "value", [], ["value"]]) {
      expect(LearnerActivityDataSchema.safeParse(data).success).toBe(false);
      expect(LearnerActivityRecordSchema.safeParse({ ...checklistRecord, data }).success).toBe(
        false,
      );
    }
  });

  it("rejects non-JSON values and non-finite numbers at any depth", () => {
    class ActivityData {}

    for (const value of [
      undefined,
      Symbol("activity"),
      () => "activity",
      new Date("2026-07-16T12:30:00Z"),
      new ActivityData(),
      Number.NaN,
      Infinity,
      Number.NEGATIVE_INFINITY,
      { nested: undefined },
      { nested: [Number.NaN] },
    ]) {
      expect(LearnerActivityJsonValueSchema.safeParse(value).success).toBe(false);
    }
  });

  it("round-trips parsed snapshots through JSON without changing their value", () => {
    const parsed = LearnerActivitySnapshotSchema.parse(snapshot);

    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
  });
});
