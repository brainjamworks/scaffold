import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { zodToJsonSchema } from "zod-to-json-schema";

import { loadContractsSource } from "./load-contracts-source.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const {
  ChecklistLearnerActivityDataSchema,
  ChecklistLearnerActivityRecordSchema,
  FlashcardLearnerActivityDataSchema,
  FlashcardLearnerActivityRecordSchema,
  InstalledLearnerActivityDataSchema,
  InstalledLearnerActivityRecordSchema,
  LEARNER_ACTIVITY_CONTRACT_METADATA,
  LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES,
  LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
  LearnerActivityDataSchema,
  LearnerActivityJsonValueSchema,
  LearnerActivityKindSchema,
  LearnerActivitySnapshotSchema,
  REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
  RevealReflectLearnerActivityDataSchema,
  RevealReflectLearnerActivityRecordSchema,
} = await loadContractsSource(packageRoot);
const generatedPath = resolve(packageRoot, "generated/learner-activity.schema.json");
const packagedPath = resolve(packageRoot, "dist/schemas/learner-activity.schema.json");
const learnerActivitiesMetadataKeyword = "x-scaffold-learner-activities";

const definitions = {
  ChecklistLearnerActivityData: ChecklistLearnerActivityDataSchema,
  ChecklistLearnerActivityRecord: ChecklistLearnerActivityRecordSchema,
  FlashcardLearnerActivityData: FlashcardLearnerActivityDataSchema,
  FlashcardLearnerActivityRecord: FlashcardLearnerActivityRecordSchema,
  InstalledLearnerActivityData: InstalledLearnerActivityDataSchema,
  LearnerActivityData: LearnerActivityDataSchema,
  LearnerActivityJsonValue: LearnerActivityJsonValueSchema,
  LearnerActivityKind: LearnerActivityKindSchema,
  LearnerActivityRecord: InstalledLearnerActivityRecordSchema,
  LearnerActivitySnapshot: LearnerActivitySnapshotSchema,
  RevealReflectLearnerActivityData: RevealReflectLearnerActivityDataSchema,
  RevealReflectLearnerActivityRecord: RevealReflectLearnerActivityRecordSchema,
};

const boundedRecordProperties = new Set(["checked", "flipped", "mastery"]);

function addBoundedRecordInvariants(jsonSchema, _definition, refs) {
  const propertyName = refs.currentPath.at(-1);
  const parentPath = refs.currentPath.at(-2);
  if (
    parentPath === "properties" &&
    boundedRecordProperties.has(propertyName) &&
    jsonSchema?.type === "object"
  ) {
    return {
      ...jsonSchema,
      maxProperties: LEARNER_ACTIVITY_MAX_COLLECTION_ENTRIES,
      propertyNames: {
        maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
        minLength: 1,
        pattern: "\\S",
      },
    };
  }

  const joinedPath = refs.currentPath.join("/");
  if (
    (joinedPath === "#/definitions/FlashcardLearnerActivityData/properties/currentCardId/anyOf/0" ||
      joinedPath === "#/definitions/FlashcardLearnerActivityData/properties/order/items") &&
    jsonSchema?.type === "string"
  ) {
    return {
      ...jsonSchema,
      minLength: 1,
      maxLength: LEARNER_ACTIVITY_MAX_ITEM_ID_LENGTH,
    };
  }

  if (
    joinedPath === "#/definitions/RevealReflectLearnerActivityData/properties/reflection" &&
    jsonSchema?.type === "string"
  ) {
    return {
      ...jsonSchema,
      maxLength: REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
    };
  }

  return jsonSchema;
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value === null || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, sortJson(child)]),
  );
}

function stringifyJson(value, depth = 0, linePrefixLength = 0) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (value.every((item) => item === null || typeof item !== "object")) {
      const inline = `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
      if (linePrefixLength + inline.length <= 100) return inline;
    }

    const indentation = "  ".repeat(depth + 1);
    return `[\n${value
      .map((item) => `${indentation}${stringifyJson(item, depth + 1, indentation.length)}`)
      .join(",\n")}\n${"  ".repeat(depth)}]`;
  }

  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";

  const indentation = "  ".repeat(depth + 1);
  return `{\n${entries
    .map(([key, child]) => {
      const prefix = `${indentation}${JSON.stringify(key)}: `;
      return `${prefix}${stringifyJson(child, depth + 1, prefix.length)}`;
    })
    .join(",\n")}\n${"  ".repeat(depth)}}`;
}

function generateSchema() {
  const converted = zodToJsonSchema(LearnerActivitySnapshotSchema, {
    definitions,
    definitionPath: "definitions",
    effectStrategy: "input",
    postProcess: addBoundedRecordInvariants,
    removeAdditionalStrategy: "strict",
    strictUnions: true,
    target: "jsonSchema7",
  });

  return sortJson({
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: "https://scaffold.ac/schemas/learner-activity.schema.json",
    title: "Scaffold learner activity contracts",
    $comment:
      "This bundle is generated from the strict v1 Zod learner activity contract. Installed activity kinds and bounded per-kind state schemas are declared in definitions and x-scaffold-learner-activities.",
    definitions: converted.definitions,
    [learnerActivitiesMetadataKeyword]: LEARNER_ACTIVITY_CONTRACT_METADATA,
  });
}

const expectedBytes = `${stringifyJson(generateSchema())}\n`;
const flags = new Set(process.argv.slice(2));

if (flags.has("--write")) {
  await mkdir(dirname(generatedPath), { recursive: true });
  await writeFile(generatedPath, expectedBytes);
}

if (flags.has("--check") || flags.has("--copy")) {
  let actualBytes;
  try {
    actualBytes = await readFile(generatedPath, "utf8");
  } catch {
    throw new Error(
      "Missing generated/learner-activity.schema.json. Run the generate:learner-activity-schema script.",
    );
  }

  if (actualBytes !== expectedBytes) {
    throw new Error(
      "generated/learner-activity.schema.json has drifted. Run the generate:learner-activity-schema script.",
    );
  }
}

if (flags.has("--copy")) {
  await mkdir(dirname(packagedPath), { recursive: true });
  await writeFile(packagedPath, expectedBytes);
}

if (!["--write", "--check", "--copy"].some((flag) => flags.has(flag))) {
  throw new Error("Expected one of --write, --check, or --copy.");
}
