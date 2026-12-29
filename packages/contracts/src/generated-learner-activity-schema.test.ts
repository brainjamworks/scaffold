import Ajv, { type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vite-plus/test";
import type { ZodTypeAny } from "zod";

import learnerActivityConformance from "../fixtures/learner-activity-conformance.json" with { type: "json" };
import learnerActivityJsonSchema from "../generated/learner-activity.schema.json";
import {
  ChecklistLearnerActivityDataSchema,
  ChecklistLearnerActivityRecordSchema,
  FlashcardLearnerActivityDataSchema,
  FlashcardLearnerActivityRecordSchema,
  INSTALLED_LEARNER_ACTIVITY_KINDS,
  InstalledLearnerActivityDataSchema,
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
  RevealReflectLearnerActivityRecordSchema,
} from "./index";

const ajv = new Ajv({ allErrors: true, strict: true });
addFormats(ajv);
ajv.addKeyword({
  keyword: "x-scaffold-learner-activities",
  schemaType: "object",
});
ajv.addSchema(learnerActivityJsonSchema);

const zodSchemaByDefinition: Record<string, ZodTypeAny> = {
  ChecklistLearnerActivityData: ChecklistLearnerActivityDataSchema,
  ChecklistLearnerActivityRecord: ChecklistLearnerActivityRecordSchema,
  FlashcardLearnerActivityData: FlashcardLearnerActivityDataSchema,
  FlashcardLearnerActivityRecord: FlashcardLearnerActivityRecordSchema,
  InstalledLearnerActivityData: InstalledLearnerActivityDataSchema,
  LearnerActivityData: LearnerActivityDataSchema,
  LearnerActivityJsonValue: LearnerActivityJsonValueSchema,
  LearnerActivityKind: LearnerActivityKindSchema,
  LearnerActivityRecord: LearnerActivityRecordSchema,
  LearnerActivitySnapshot: LearnerActivitySnapshotSchema,
  RevealReflectLearnerActivityData: RevealReflectLearnerActivityDataSchema,
  RevealReflectLearnerActivityRecord: RevealReflectLearnerActivityRecordSchema,
};

function validatorFor(definitionName: string): ValidateFunction {
  const validator = ajv.getSchema(
    `${learnerActivityJsonSchema.$id}#/definitions/${definitionName}`,
  );
  if (!validator) throw new Error(`Missing generated definition: ${definitionName}`);
  return validator;
}

function expectAccepted(zodSchema: ZodTypeAny, definitionName: string, value: unknown): void {
  expect(zodSchema.safeParse(value).success).toBe(true);
  const validator = validatorFor(definitionName);
  expect(validator(value), JSON.stringify(validator.errors)).toBe(true);
}

function expectRejected(zodSchema: ZodTypeAny, definitionName: string, value: unknown): void {
  expect(zodSchema.safeParse(value).success).toBe(false);
  expect(validatorFor(definitionName)(value)).toBe(false);
}

const checklistRecord = {
  activityKind: "checklist",
  data: {
    checked: { item00000001: true, item00000002: false },
    total: 2,
  },
  completed: false,
  updatedAt: null,
};

const snapshot = {
  snapshotVersion: 1,
  artifactId: "artifact-1",
  activities: { block_000001: checklistRecord },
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

describe("generated learner activity JSON Schema", () => {
  it("publishes a Draft-07 bundle with stable definitions and installed activity metadata", () => {
    expect(learnerActivityJsonSchema.$schema).toBe("http://json-schema.org/draft-07/schema#");
    expect(learnerActivityJsonSchema.$id).toBe(
      "https://scaffold.ac/schemas/learner-activity.schema.json",
    );
    expect(learnerActivityJsonSchema.title).toBe("Scaffold learner activity contracts");
    expect(Object.keys(learnerActivityJsonSchema.definitions)).toEqual([
      "ChecklistLearnerActivityData",
      "ChecklistLearnerActivityRecord",
      "FlashcardLearnerActivityData",
      "FlashcardLearnerActivityRecord",
      "InstalledLearnerActivityData",
      "LearnerActivityData",
      "LearnerActivityJsonValue",
      "LearnerActivityKind",
      "LearnerActivityRecord",
      "LearnerActivitySnapshot",
      "RevealReflectLearnerActivityData",
      "RevealReflectLearnerActivityRecord",
    ]);
    expect(learnerActivityJsonSchema.definitions.LearnerActivityKind.enum).toEqual([
      ...INSTALLED_LEARNER_ACTIVITY_KINDS,
    ]);
    expect(learnerActivityJsonSchema["x-scaffold-learner-activities"]).toEqual(
      LEARNER_ACTIVITY_CONTRACT_METADATA,
    );
    expect(learnerActivityJsonSchema["x-scaffold-learner-activities"]).toEqual(
      learnerActivityConformance.expectedInstalledActivities,
    );
    expect(
      learnerActivityJsonSchema.definitions.ChecklistLearnerActivityData.properties.checked
        .propertyNames,
    ).toEqual({
      maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
      minLength: 1,
      pattern: "\\S",
    });
    expect(
      learnerActivityJsonSchema.definitions.FlashcardLearnerActivityData.properties.flipped
        .propertyNames,
    ).toEqual({
      maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
      minLength: 1,
      pattern: "\\S",
    });
    expect(
      learnerActivityJsonSchema.definitions.FlashcardLearnerActivityData.properties.mastery
        .propertyNames,
    ).toEqual({
      maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
      minLength: 1,
      pattern: "\\S",
    });
    expect(
      learnerActivityJsonSchema.definitions.FlashcardLearnerActivityData.properties.currentCardId
        .anyOf[0],
    ).toEqual({
      maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
      minLength: 1,
      pattern: "\\S",
      type: "string",
    });
    expect(
      learnerActivityJsonSchema.definitions.RevealReflectLearnerActivityData.properties.reflection,
    ).toEqual({
      maxLength: REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
      type: "string",
    });
  });

  it("matches every shared cross-runtime conformance fixture identically across Zod and Ajv", () => {
    for (const validCase of learnerActivityConformance.valid) {
      const zodSchema = zodSchemaByDefinition[validCase.definition];
      if (!zodSchema) throw new Error(`Unknown conformance definition: ${validCase.definition}`);
      const parsed = zodSchema.safeParse(validCase.value);
      expect(parsed.success, validCase.name).toBe(true);
      if (parsed.success) expect(parsed.data, validCase.name).toStrictEqual(validCase.value);
      const validate = validatorFor(validCase.definition);
      expect(
        validate(validCase.value),
        `${validCase.name}: ${JSON.stringify(validate.errors)}`,
      ).toBe(true);
    }

    for (const invalidCase of learnerActivityConformance.invalid) {
      const zodSchema = zodSchemaByDefinition[invalidCase.definition];
      if (!zodSchema) throw new Error(`Unknown conformance definition: ${invalidCase.definition}`);
      expectRejected(zodSchema, invalidCase.definition, invalidCase.value);
    }
  });

  it("enforces bounded map, array, and reflection lengths identically across Zod and Ajv", () => {
    const maxEntries = Object.fromEntries(
      Array.from({ length: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES }, (_, index) => [
        `item${String(index).padStart(8, "0")}`,
        true,
      ]),
    );
    const overMaxEntries = {
      ...maxEntries,
      item_overflow: true,
    };
    const overMaxOrder = Array.from(
      { length: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES + 1 },
      (_, index) => `card${String(index).padStart(8, "0")}`,
    );

    expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "checklist",
      data: { checked: maxEntries, total: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES },
      completed: true,
      updatedAt: null,
    });
    expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "checklist",
      data: { checked: overMaxEntries },
      completed: false,
      updatedAt: null,
    });
    expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "flashcard",
      data: { flipped: overMaxEntries },
      completed: false,
      updatedAt: null,
    });
    expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "flashcard",
      data: { order: overMaxOrder },
      completed: false,
      updatedAt: null,
    });
    expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "reveal_reflect",
      data: {
        reflection: "x".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH),
        revealed: true,
      },
      completed: true,
      updatedAt: null,
    });
    expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
      activityKind: "reveal_reflect",
      data: {
        reflection: "x".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
        revealed: true,
      },
      completed: true,
      updatedAt: null,
    });

    // BMP and astral Unicode code-point parity across Zod and Draft-07 Ajv.
    for (const reflection of [
      "é".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH),
      `${"a".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH - 1)}😀`,
      "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH),
    ]) {
      expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "reveal_reflect",
        data: { reflection, revealed: true },
        completed: true,
        updatedAt: null,
      });
    }
    for (const reflection of [
      "é".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
      `${"a".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH)}😀`,
      "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH + 1),
    ]) {
      expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "reveal_reflect",
        data: { reflection, revealed: true },
        completed: true,
        updatedAt: null,
      });
    }

    for (const key of [
      "é".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH),
      `${"a".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH - 1)}😀`,
      "😀".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH),
    ]) {
      expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "checklist",
        data: { checked: { [key]: true }, total: 1 },
        completed: true,
        updatedAt: null,
      });
      expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "flashcard",
        data: {
          currentCardId: key,
          flipped: { [key]: true },
          mastery: { [key]: "gotIt" },
          order: [key],
          total: 1,
        },
        completed: true,
        updatedAt: null,
      });
    }
    for (const overKey of [
      "é".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1),
      `${"a".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH)}😀`,
      "😀".repeat(LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH + 1),
    ]) {
      expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "checklist",
        data: { checked: { [overKey]: true } },
        completed: false,
        updatedAt: null,
      });
      expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        activityKind: "flashcard",
        data: { currentCardId: overKey, order: [overKey] },
        completed: false,
        updatedAt: null,
      });
    }
  });

  it("matches recursive JSON value and object-root data constraints", () => {
    for (const value of [
      null,
      true,
      "value",
      1.5,
      ["nested", { deeper: [0, false, null] }],
      { object: { child: "ok" } },
    ]) {
      expectAccepted(LearnerActivityJsonValueSchema, "LearnerActivityJsonValue", value);
    }

    expectAccepted(LearnerActivityDataSchema, "LearnerActivityData", checklistRecord.data);
    for (const value of [null, true, "value", 1, [], ["value"]]) {
      expectRejected(LearnerActivityDataSchema, "LearnerActivityData", value);
    }
    for (const value of [Number.NaN, Infinity, Number.NEGATIVE_INFINITY]) {
      expectRejected(LearnerActivityJsonValueSchema, "LearnerActivityJsonValue", value);
    }
  });

  it("matches strict record fields, identity, and timestamp constraints", () => {
    expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", checklistRecord);
    for (const updatedAt of portableUpdatedAtValues) {
      expectAccepted(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        ...checklistRecord,
        completed: true,
        updatedAt,
      });
    }

    for (const updatedAt of nonPortableUpdatedAtValues) {
      expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", {
        ...checklistRecord,
        updatedAt,
      });
    }

    for (const value of [
      { ...checklistRecord, activityKind: "   " },
      { ...checklistRecord, activityKind: "arbitrary" },
      { ...checklistRecord, updatedAt: "2026-07-16T12:30:00" },
      { ...checklistRecord, updatedAt: "2026-07-16T12:30:00+25:00" },
      { ...checklistRecord, score: 1 },
      {
        activityKind: checklistRecord.activityKind,
        data: checklistRecord.data,
        completed: false,
      },
    ]) {
      expectRejected(LearnerActivityRecordSchema, "LearnerActivityRecord", value);
    }
  });

  it("matches strict version, artifact, activity-key, and record constraints", () => {
    expectAccepted(LearnerActivitySnapshotSchema, "LearnerActivitySnapshot", snapshot);

    for (const value of [
      { ...snapshot, snapshotVersion: 2 },
      { ...snapshot, artifactId: "   " },
      { ...snapshot, activities: [] },
      { ...snapshot, activities: { "   ": checklistRecord } },
      {
        ...snapshot,
        activities: { "artifact:artifact-1/block:block_000001": checklistRecord },
      },
      { ...snapshot, provider: "xblock" },
    ]) {
      expectRejected(LearnerActivitySnapshotSchema, "LearnerActivitySnapshot", value);
    }
  });
});
