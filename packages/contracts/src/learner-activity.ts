import { z } from "zod";

import { EmbeddedNodeIdSchema } from "./embedded-id";

const EmbeddedNodeRecordKeySchema = EmbeddedNodeIdSchema.unwrap().unwrap();

export const SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION = 1;

export const INSTALLED_LEARNER_ACTIVITY_KINDS = [
  "checklist",
  "flashcard",
  "reveal_reflect",
] as const;

export const LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH = 64;
export const LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES = 200;
export const REVEAL_REFLECT_MAX_REFLECTION_LENGTH = 4000;

export const LearnerActivityKindSchema = z.enum(INSTALLED_LEARNER_ACTIVITY_KINDS);
export type LearnerActivityKind = z.infer<typeof LearnerActivityKindSchema>;

export function isInstalledLearnerActivityKind(value: unknown): value is LearnerActivityKind {
  return (
    typeof value === "string" &&
    (INSTALLED_LEARNER_ACTIVITY_KINDS as readonly string[]).includes(value)
  );
}

export interface LearnerActivityContractDescriptor {
  readonly nodeType: LearnerActivityKind;
  readonly dataDefinition: string;
  readonly recordDefinition: string;
}

export const LEARNER_ACTIVITY_CONTRACT_METADATA: Readonly<
  Record<LearnerActivityKind, LearnerActivityContractDescriptor>
> = Object.freeze({
  checklist: Object.freeze({
    nodeType: "checklist",
    dataDefinition: "ChecklistLearnerActivityData",
    recordDefinition: "ChecklistLearnerActivityRecord",
  }),
  flashcard: Object.freeze({
    nodeType: "flashcard",
    dataDefinition: "FlashcardLearnerActivityData",
    recordDefinition: "FlashcardLearnerActivityRecord",
  }),
  reveal_reflect: Object.freeze({
    nodeType: "reveal_reflect",
    dataDefinition: "RevealReflectLearnerActivityData",
    recordDefinition: "RevealReflectLearnerActivityRecord",
  }),
});

function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const _ of value) {
    count += 1;
  }
  return count;
}

const NonBlankStringSchema = z.string().regex(/\S/, {
  message: "Must be a non-blank string",
});

const LearnerActivityItemIdSchema = z
  .string()
  .regex(/\S/, {
    message: "Must be a non-blank string",
  })
  .refine(
    (value) => {
      const length = countUnicodeCodePoints(value);
      return length >= 1 && length <= LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH;
    },
    {
      message: `Must contain between 1 and ${LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH} Unicode code points`,
    },
  );

const PortableLearnerActivityTimestampSchema = z
  .string()
  .datetime({ offset: true })
  .regex(
    /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
  );

const LearnerActivityJsonPrimitiveSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

type RecursiveLearnerActivityJsonValue =
  | z.infer<typeof LearnerActivityJsonPrimitiveSchema>
  | RecursiveLearnerActivityJsonValue[]
  | { [key: string]: RecursiveLearnerActivityJsonValue };

const invalidJsonObject = Symbol("invalid learner activity JSON object");

function requirePlainObject(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalidJsonObject;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value : invalidJsonObject;
}

function boundedItemRecord<TValue extends z.ZodTypeAny>(valueSchema: TValue) {
  return z.preprocess(
    requirePlainObject,
    z
      .record(LearnerActivityItemIdSchema, valueSchema)
      .refine((value) => Object.keys(value).length <= LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES, {
        message: `Must contain at most ${LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES} entries`,
      }),
  );
}

export const LearnerActivityJsonValueSchema: z.ZodType<
  RecursiveLearnerActivityJsonValue,
  z.ZodTypeDef,
  unknown
> = z.lazy(() =>
  z.union([
    LearnerActivityJsonPrimitiveSchema,
    z.array(LearnerActivityJsonValueSchema),
    z.preprocess(requirePlainObject, z.record(z.string(), LearnerActivityJsonValueSchema)),
  ]),
);
export type LearnerActivityJsonValue = z.infer<typeof LearnerActivityJsonValueSchema>;

export const ChecklistLearnerActivityDataSchema = z.preprocess(
  requirePlainObject,
  z
    .object({
      checked: boundedItemRecord(z.boolean()).optional(),
      total: z.number().int().min(0).max(LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES).optional(),
    })
    .strict(),
);
export type ChecklistLearnerActivityData = z.infer<typeof ChecklistLearnerActivityDataSchema>;

export const FlashcardMasteryValueSchema = z.enum(["gotIt", "notYet"]);
export type FlashcardMasteryValue = z.infer<typeof FlashcardMasteryValueSchema>;

export const FlashcardLearnerActivityDataSchema = z.preprocess(
  requirePlainObject,
  z
    .object({
      currentCardId: LearnerActivityItemIdSchema.nullable().optional(),
      flipped: boundedItemRecord(z.boolean()).optional(),
      mastery: boundedItemRecord(FlashcardMasteryValueSchema).optional(),
      order: z
        .array(LearnerActivityItemIdSchema)
        .max(LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES)
        .optional(),
      total: z.number().int().min(0).max(LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES).optional(),
    })
    .strict(),
);
export type FlashcardLearnerActivityData = z.infer<typeof FlashcardLearnerActivityDataSchema>;

const RevealReflectReflectionSchema = z
  .string()
  .refine((value) => countUnicodeCodePoints(value) <= REVEAL_REFLECT_MAX_REFLECTION_LENGTH, {
    message: `Must contain at most ${REVEAL_REFLECT_MAX_REFLECTION_LENGTH} Unicode code points`,
  });

export const RevealReflectLearnerActivityDataSchema = z.preprocess(
  requirePlainObject,
  z
    .object({
      reflection: RevealReflectReflectionSchema,
      revealed: z.boolean(),
    })
    .strict(),
);
export type RevealReflectLearnerActivityData = z.infer<
  typeof RevealReflectLearnerActivityDataSchema
>;

export const LearnerActivityDataSchema = z.preprocess(
  requirePlainObject,
  z.record(z.string(), LearnerActivityJsonValueSchema),
);
export type LearnerActivityData = z.infer<typeof LearnerActivityDataSchema>;

export const InstalledLearnerActivityDataSchema = z.union([
  ChecklistLearnerActivityDataSchema,
  FlashcardLearnerActivityDataSchema,
  RevealReflectLearnerActivityDataSchema,
]);
export type InstalledLearnerActivityData = z.infer<typeof InstalledLearnerActivityDataSchema>;

export const ChecklistLearnerActivityRecordSchema = z
  .object({
    activityKind: z.literal("checklist"),
    data: ChecklistLearnerActivityDataSchema,
    completed: z.boolean(),
    updatedAt: PortableLearnerActivityTimestampSchema.nullable(),
  })
  .strict();
export type ChecklistLearnerActivityRecord = z.infer<typeof ChecklistLearnerActivityRecordSchema>;

export const FlashcardLearnerActivityRecordSchema = z
  .object({
    activityKind: z.literal("flashcard"),
    data: FlashcardLearnerActivityDataSchema,
    completed: z.boolean(),
    updatedAt: PortableLearnerActivityTimestampSchema.nullable(),
  })
  .strict();
export type FlashcardLearnerActivityRecord = z.infer<typeof FlashcardLearnerActivityRecordSchema>;

export const RevealReflectLearnerActivityRecordSchema = z
  .object({
    activityKind: z.literal("reveal_reflect"),
    data: RevealReflectLearnerActivityDataSchema,
    completed: z.boolean(),
    updatedAt: PortableLearnerActivityTimestampSchema.nullable(),
  })
  .strict();
export type RevealReflectLearnerActivityRecord = z.infer<
  typeof RevealReflectLearnerActivityRecordSchema
>;

export const InstalledLearnerActivityRecordSchema = z.discriminatedUnion("activityKind", [
  ChecklistLearnerActivityRecordSchema,
  FlashcardLearnerActivityRecordSchema,
  RevealReflectLearnerActivityRecordSchema,
]);
export type InstalledLearnerActivityRecord = z.infer<typeof InstalledLearnerActivityRecordSchema>;

export interface LearnerActivityRecord {
  activityKind: LearnerActivityKind;
  data: LearnerActivityData;
  completed: boolean;
  updatedAt: string | null;
}

function normalizeLearnerActivityRecord(
  record: InstalledLearnerActivityRecord,
): LearnerActivityRecord {
  const data: LearnerActivityData = {};
  for (const [key, value] of Object.entries<LearnerActivityJsonValue | undefined>(record.data)) {
    if (value !== undefined) {
      data[key] = value;
    }
  }
  return { ...record, data };
}

export const LearnerActivityRecordSchema: z.ZodType<LearnerActivityRecord, z.ZodTypeDef, unknown> =
  InstalledLearnerActivityRecordSchema.transform(normalizeLearnerActivityRecord);

export interface LearnerActivitySnapshot {
  snapshotVersion: typeof SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION;
  artifactId: string;
  activities: Record<string, LearnerActivityRecord>;
}

export const LearnerActivitySnapshotSchema: z.ZodType<
  LearnerActivitySnapshot,
  z.ZodTypeDef,
  unknown
> = z
  .object({
    snapshotVersion: z.literal(SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION),
    artifactId: NonBlankStringSchema,
    activities: z.record(EmbeddedNodeRecordKeySchema, InstalledLearnerActivityRecordSchema),
  })
  .strict()
  // Keep the installed validators as the schema generator's input.
  .transform((snapshot): LearnerActivitySnapshot => ({
    ...snapshot,
    activities: Object.fromEntries(
      Object.entries(snapshot.activities).map(([key, record]) => [
        key,
        normalizeLearnerActivityRecord(record),
      ]),
    ),
  }));
