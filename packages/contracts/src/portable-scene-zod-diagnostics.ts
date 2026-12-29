import { z } from "zod";

import { EmbeddedDataIdSchema, type EmbeddedDataId } from "./embedded-id";
import {
  PORTABLE_SCENE_ACTION_KINDS,
  PORTABLE_SCENE_COMPLETION_RULE_KINDS,
  PORTABLE_SCENE_CONDITION_KINDS,
  PORTABLE_SCENE_MAX_MOTION_SCALE,
  PORTABLE_SCENE_MAX_PATH_COMMANDS,
  PORTABLE_SCENE_MAX_POLYGON_POINTS,
  PORTABLE_SCENE_MAX_STAGE_SIZE,
  PORTABLE_SCENE_MAX_STROKE_WIDTH,
  PORTABLE_SCENE_MIN_STAGE_SIZE,
  PORTABLE_SCENE_MIN_STROKE_WIDTH,
  PORTABLE_SCENE_MOTION_PROPERTIES,
  PORTABLE_SCENE_OBJECT_KINDS,
  PORTABLE_SCENE_PATH_COMMAND_KINDS,
  PORTABLE_SCENE_TRIGGER_EVENT_KINDS,
  type PortableSceneStageV1,
  type PortableSceneStateVariableKind,
} from "./portable-scene-schema";
import {
  PROTO_POLLUTION_KEYS,
  UNSAFE_URL_SCHEME_PATTERN,
  classifyExecutablePropertyKey,
  describeRuntimeType,
  detectExecutableTextReason,
  getAtPath,
  isPlainRecord,
  pathKey,
  snippetOf,
  type MissingAlternativeKind,
  type MissingAlternativeSubjectKind,
  type PortableSceneDiagnostic,
  type PortableScenePathSegment,
  type UnboundedGeometryAxis,
} from "./portable-scene-diagnostics";
import type { InputSafetyScanResult } from "./portable-scene-safety";

const OBJECT_UNION_BRANCH_INDEX = {
  group: 0,
  "media:image": 1,
  "media:audio": 2,
  path: 3,
  hotspot: 4,
  content: 5,
} as const;

function validDataIdOrNull(value: unknown): EmbeddedDataId | null {
  const parsed = EmbeddedDataIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function getParentObjectId(
  rawInput: Record<string, unknown>,
  path: readonly PortableScenePathSegment[],
): string | null {
  if (path[0] !== "objects" || typeof path[1] !== "number") return null;
  const rawObject = getAtPath(rawInput, ["objects", path[1]]);
  if (!isPlainRecord(rawObject)) return null;
  return validDataIdOrNull(rawObject.id);
}

function getParentTriggerId(
  rawInput: Record<string, unknown>,
  path: readonly PortableScenePathSegment[],
): string | null {
  if (path[0] !== "triggers" || typeof path[1] !== "number") return null;
  const rawTrigger = getAtPath(rawInput, ["triggers", path[1]]);
  if (!isPlainRecord(rawTrigger)) return null;
  return validDataIdOrNull(rawTrigger.id);
}

function getParentMotionTrackId(
  rawInput: Record<string, unknown>,
  path: readonly PortableScenePathSegment[],
): string | null {
  if (path[0] !== "motionTracks" || typeof path[1] !== "number") return null;
  const rawTrack = getAtPath(rawInput, ["motionTracks", path[1]]);
  if (!isPlainRecord(rawTrack)) return null;
  return validDataIdOrNull(rawTrack.id);
}

function isUnderPathSet(
  path: readonly PortableScenePathSegment[],
  pathSet: ReadonlySet<string>,
): boolean {
  if (pathSet.size === 0) return false;
  for (let len = 1; len <= path.length; len += 1) {
    if (pathSet.has(pathKey(path.slice(0, len)))) {
      return true;
    }
  }
  return false;
}

function isUrlFieldPath(path: readonly PortableScenePathSegment[]): boolean {
  if (path.length === 4 && path[0] === "objects" && path[2] === "source" && path[3] === "src") {
    return true;
  }
  if (
    path.length >= 6 &&
    path[0] === "contentNodes" &&
    path[2] === "document" &&
    path[path.length - 2] === "attrs" &&
    path[path.length - 1] === "href"
  ) {
    return true;
  }
  return false;
}

interface GeometryFieldDescriptor {
  readonly objectId: string | null;
  readonly axis: UnboundedGeometryAxis;
  readonly min: number;
  readonly max: number;
  readonly isLength?: boolean;
}

function resolveGeometryDescriptor(
  path: readonly PortableScenePathSegment[],
  rawInput: Record<string, unknown>,
  stage: PortableSceneStageV1,
): GeometryFieldDescriptor | null {
  if (path.length === 2 && path[0] === "stage") {
    if (path[1] === "width") {
      return {
        objectId: null,
        axis: "stage-width",
        min: PORTABLE_SCENE_MIN_STAGE_SIZE,
        max: PORTABLE_SCENE_MAX_STAGE_SIZE,
      };
    }
    if (path[1] === "height") {
      return {
        objectId: null,
        axis: "stage-height",
        min: PORTABLE_SCENE_MIN_STAGE_SIZE,
        max: PORTABLE_SCENE_MAX_STAGE_SIZE,
      };
    }
    return null;
  }

  if (path[0] === "motionTracks" && typeof path[1] === "number" && path[2] === "keyframes") {
    const rawTrack = getAtPath(rawInput, ["motionTracks", path[1]]);
    if (!isPlainRecord(rawTrack)) return null;
    const objectId = validDataIdOrNull(rawTrack.targetObjectId);
    if (path.length === 6 && path[4] === "value" && rawTrack.property === "position") {
      if (path[5] === "x") {
        return {
          objectId,
          axis: "x",
          min: -PORTABLE_SCENE_MAX_STAGE_SIZE,
          max: PORTABLE_SCENE_MAX_STAGE_SIZE,
        };
      }
      if (path[5] === "y") {
        return {
          objectId,
          axis: "y",
          min: -PORTABLE_SCENE_MAX_STAGE_SIZE,
          max: PORTABLE_SCENE_MAX_STAGE_SIZE,
        };
      }
    }
    if (path.length === 5 && path[4] === "value") {
      if (rawTrack.property === "scale") {
        return { objectId, axis: "scale", min: 0, max: PORTABLE_SCENE_MAX_MOTION_SCALE };
      }
      if (rawTrack.property === "opacity") {
        return { objectId, axis: "opacity", min: 0, max: 1 };
      }
    }
    return null;
  }

  if (path[0] !== "objects" || typeof path[1] !== "number") return null;
  const objectId = getParentObjectId(rawInput, path);
  const sub = path.slice(2);

  if (sub.length === 2 && sub[0] === "bounds") {
    switch (sub[1]) {
      case "x":
        return { objectId, axis: "x", min: 0, max: stage.width };
      case "y":
        return { objectId, axis: "y", min: 0, max: stage.height };
      case "width":
        return { objectId, axis: "width", min: 0, max: stage.width };
      case "height":
        return { objectId, axis: "height", min: 0, max: stage.height };
      case undefined:
      default:
        return null;
    }
  }

  if (sub.length === 3 && sub[0] === "geometry" && sub[1] === "bounds") {
    switch (sub[2]) {
      case "x":
        return { objectId, axis: "x", min: 0, max: stage.width };
      case "y":
        return { objectId, axis: "y", min: 0, max: stage.height };
      case "width":
        return { objectId, axis: "width", min: 0, max: stage.width };
      case "height":
        return { objectId, axis: "height", min: 0, max: stage.height };
      case undefined:
      default:
        return null;
    }
  }

  if (sub.length === 2 && sub[0] === "geometry") {
    switch (sub[1]) {
      case "cx":
        return { objectId, axis: "x", min: 0, max: stage.width };
      case "cy":
        return { objectId, axis: "y", min: 0, max: stage.height };
      case "rx":
        return { objectId, axis: "radius", min: 0, max: stage.width / 2 };
      case "ry":
        return { objectId, axis: "radius", min: 0, max: stage.height / 2 };
      case "points":
        return {
          objectId,
          axis: "points",
          min: 3,
          max: PORTABLE_SCENE_MAX_POLYGON_POINTS,
          isLength: true,
        };
      case undefined:
      default:
        return null;
    }
  }

  if (sub.length === 4 && sub[0] === "geometry" && sub[1] === "points") {
    if (sub[3] === "x") return { objectId, axis: "x", min: 0, max: stage.width };
    if (sub[3] === "y") return { objectId, axis: "y", min: 0, max: stage.height };
  }

  if (sub.length === 1 && sub[0] === "commands") {
    return {
      objectId,
      axis: "commands",
      min: 2,
      max: PORTABLE_SCENE_MAX_PATH_COMMANDS,
      isLength: true,
    };
  }

  if (sub.length === 3 && sub[0] === "commands") {
    const field = sub[2];
    if (field === "x" || field === "cx" || field === "cx1" || field === "cx2") {
      return { objectId, axis: "x", min: 0, max: stage.width };
    }
    if (field === "y" || field === "cy" || field === "cy1" || field === "cy2") {
      return { objectId, axis: "y", min: 0, max: stage.height };
    }
  }

  if (sub.length === 2 && sub[0] === "stroke" && sub[1] === "width") {
    return {
      objectId,
      axis: "stroke-width",
      min: PORTABLE_SCENE_MIN_STROKE_WIDTH,
      max: PORTABLE_SCENE_MAX_STROKE_WIDTH,
    };
  }

  if (sub.length === 2 && sub[0] === "fill" && sub[1] === "opacity") {
    return { objectId, axis: "opacity", min: 0, max: 1 };
  }

  return null;
}

interface MissingAlternativeDescriptor {
  readonly subjectKind: MissingAlternativeSubjectKind;
  readonly subjectId: string;
  readonly missing: MissingAlternativeKind;
  readonly isDecorativeGroupBlankName?: boolean;
}

function resolveMissingAlternativeDescriptor(
  path: readonly PortableScenePathSegment[],
  rawInput: Record<string, unknown>,
): MissingAlternativeDescriptor | null {
  const sceneIdLabel = validDataIdOrNull(rawInput.id) ?? "<scene>";
  if (path.length === 1 && path[0] === "accessibleName") {
    return { subjectKind: "scene", subjectId: sceneIdLabel, missing: "accessible-name" };
  }
  if (path.length === 1 && path[0] === "accessibleDescription") {
    return { subjectKind: "scene", subjectId: sceneIdLabel, missing: "accessible-description" };
  }
  if (path.length === 3 && path[0] === "objects" && typeof path[1] === "number") {
    const rawObj = getAtPath(rawInput, ["objects", path[1]]);
    if (!isPlainRecord(rawObj)) return null;
    const idLabel = validDataIdOrNull(rawObj.id) ?? `<objects[${path[1]}]>`;
    const field = path[2];
    if (field === "accessibleName") {
      if (rawObj.kind === "media" && rawObj.mediaType === "image") {
        return { subjectKind: "image", subjectId: idLabel, missing: "accessible-name" };
      }
      if (rawObj.kind === "media" && rawObj.mediaType === "audio") {
        return { subjectKind: "audio", subjectId: idLabel, missing: "accessible-name" };
      }
      if (rawObj.kind === "hotspot") {
        return {
          subjectKind: "interactive-object",
          subjectId: idLabel,
          missing: "accessible-name",
        };
      }
      if (rawObj.kind === "group") {
        return {
          subjectKind: "object",
          subjectId: idLabel,
          missing: "accessible-name",
          isDecorativeGroupBlankName: rawObj.decorative !== false,
        };
      }
      return { subjectKind: "object", subjectId: idLabel, missing: "accessible-name" };
    }
    if (field === "alt" && rawObj.kind === "media" && rawObj.mediaType === "image") {
      return { subjectKind: "image", subjectId: idLabel, missing: "image-alt" };
    }
    if (field === "transcript" && rawObj.kind === "media" && rawObj.mediaType === "audio") {
      return { subjectKind: "audio", subjectId: idLabel, missing: "audio-transcript" };
    }
  }
  return null;
}

function isStateValuePath(path: readonly PortableScenePathSegment[]): boolean {
  if (path.length === 5 && path[0] === "triggers" && path[4] === "value") {
    return path[2] === "conditions" || path[2] === "actions";
  }
  if (path[0] === "completion" && path[path.length - 1] === "value") {
    return true;
  }
  return false;
}

function isDeclaredStateVariableId(
  rawInput: Record<string, unknown>,
  path: readonly PortableScenePathSegment[],
  declaredVariableIds: ReadonlySet<string>,
): boolean {
  const parent = getAtPath(rawInput, path.slice(0, -1));
  if (!isPlainRecord(parent) || typeof parent.variableId !== "string") return false;
  return declaredVariableIds.has(parent.variableId);
}

function translateUnrecognizedKeys(
  keys: readonly string[],
  basePath: readonly PortableScenePathSegment[],
  protoKeyPaths: ReadonlySet<string>,
  diagnostics: PortableSceneDiagnostic[],
): void {
  for (const key of keys) {
    const keyPath = [...basePath, key];
    if (protoKeyPaths.has(pathKey(keyPath))) continue;
    if (PROTO_POLLUTION_KEYS.has(key)) {
      diagnostics.push({
        code: "invalid-value",
        path: keyPath,
        expected: "safe plain object property",
        detail: `Disallowed prototype property "${key}".`,
      });
      continue;
    }
    const executableReason = classifyExecutablePropertyKey(key);
    if (executableReason !== null) {
      diagnostics.push({
        code: "executable-content",
        path: keyPath,
        reason: executableReason,
        snippet: key,
      });
    } else {
      diagnostics.push({
        code: "unknown-property",
        path: keyPath,
        property: key,
      });
    }
  }
}

export function translateSceneZodIssues(
  issues: readonly z.ZodIssue[],
  rawInput: Record<string, unknown>,
  effectiveStage: PortableSceneStageV1,
  declaredVariableIds: ReadonlySet<string>,
  safety: InputSafetyScanResult,
  diagnostics: PortableSceneDiagnostic[],
  emittedUrlPaths: Set<string> = new Set(),
): void {
  for (const issue of issues) {
    const path = issue.path as PortableScenePathSegment[];
    if (isUnderPathSet(path, safety.nonPlainObjectPaths)) {
      continue;
    }
    const rawValue = getAtPath(rawInput, path);

    if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      translateUnrecognizedKeys(issue.keys, path, safety.protoKeyPaths, diagnostics);
      continue;
    }

    if (issue.code === z.ZodIssueCode.invalid_union) {
      if (path.length === 2 && path[0] === "objects" && typeof path[1] === "number") {
        if (!isPlainRecord(rawValue)) {
          diagnostics.push({
            code: "invalid-input-type",
            path,
            expected: "scene object plain object",
            actual: describeRuntimeType(rawValue),
          });
          continue;
        }
        const kind = rawValue.kind;
        let branchIndex: number | null = null;
        if (kind === "group") {
          branchIndex = OBJECT_UNION_BRANCH_INDEX.group;
        } else if (kind === "media") {
          if (rawValue.mediaType === "image") {
            branchIndex = OBJECT_UNION_BRANCH_INDEX["media:image"];
          } else if (rawValue.mediaType === "audio") {
            branchIndex = OBJECT_UNION_BRANCH_INDEX["media:audio"];
          } else {
            diagnostics.push({
              code: "invalid-value",
              path: [...path, "mediaType"],
              expected: '"image" | "audio"',
              detail: `Unsupported mediaType "${String(rawValue.mediaType)}".`,
            });
            continue;
          }
        } else if (kind === "path") {
          branchIndex = OBJECT_UNION_BRANCH_INDEX.path;
        } else if (kind === "hotspot") {
          branchIndex = OBJECT_UNION_BRANCH_INDEX.hotspot;
        } else if (kind === "content") {
          branchIndex = OBJECT_UNION_BRANCH_INDEX.content;
        } else {
          diagnostics.push({
            code: "unknown-object-kind",
            path: [...path, "kind"],
            objectId: validDataIdOrNull(rawValue.id),
            objectKind: String(kind),
            allowedObjectKinds: PORTABLE_SCENE_OBJECT_KINDS,
          });
          continue;
        }

        const branchError = issue.unionErrors[branchIndex];
        if (branchError) {
          translateSceneZodIssues(
            branchError.issues,
            rawInput,
            effectiveStage,
            declaredVariableIds,
            safety,
            diagnostics,
            emittedUrlPaths,
          );
        }
        continue;
      }

      if (
        isStateValuePath(path) &&
        isDeclaredStateVariableId(rawInput, path, declaredVariableIds)
      ) {
        // Domain state check emits the exact state-type-mismatch diagnostic.
        continue;
      }

      if (
        path.length >= 2 &&
        path[path.length - 2] === "attrs" &&
        path[path.length - 1] === "level"
      ) {
        diagnostics.push({
          code: "invalid-value",
          path,
          expected: "integer heading level 1..6",
          detail: `Invalid heading level "${String(rawValue)}".`,
        });
        continue;
      }

      diagnostics.push({
        code: "invalid-value",
        path,
        expected: "valid union member",
        detail: issue.message,
      });
      continue;
    }

    if (issue.code === z.ZodIssueCode.invalid_union_discriminator) {
      if (
        path.length === 5 &&
        path[0] === "objects" &&
        path[2] === "commands" &&
        path[4] === "kind"
      ) {
        diagnostics.push({
          code: "unknown-path-command",
          path,
          objectId: getParentObjectId(rawInput, path),
          commandKind: String(rawValue),
          allowedCommandKinds: PORTABLE_SCENE_PATH_COMMAND_KINDS,
        });
        continue;
      }
      if (
        path.length === 5 &&
        path[0] === "triggers" &&
        path[2] === "conditions" &&
        path[4] === "kind"
      ) {
        diagnostics.push({
          code: "unknown-condition",
          path,
          triggerId: getParentTriggerId(rawInput, path),
          conditionKind: String(rawValue),
          allowedConditionKinds: PORTABLE_SCENE_CONDITION_KINDS,
        });
        continue;
      }
      if (
        path.length === 5 &&
        path[0] === "triggers" &&
        path[2] === "actions" &&
        path[4] === "kind"
      ) {
        diagnostics.push({
          code: "unknown-action",
          path,
          triggerId: getParentTriggerId(rawInput, path),
          actionKind: String(rawValue),
          allowedActionKinds: PORTABLE_SCENE_ACTION_KINDS,
        });
        continue;
      }
      if (path.length === 3 && path[0] === "motionTracks" && path[2] === "property") {
        diagnostics.push({
          code: "unknown-motion-property",
          path,
          trackId: getParentMotionTrackId(rawInput, path),
          property: String(rawValue),
          allowedProperties: PORTABLE_SCENE_MOTION_PROPERTIES,
        });
        continue;
      }
      if (path[0] === "completion" && path[path.length - 1] === "kind") {
        diagnostics.push({
          code: "unknown-completion-rule",
          path,
          ruleKind: String(rawValue),
          allowedRuleKinds: PORTABLE_SCENE_COMPLETION_RULE_KINDS,
        });
        continue;
      }
      if (path[0] === "contentNodes" && path[path.length - 1] === "type") {
        const isMark = path.length >= 3 && path[path.length - 3] === "marks";
        diagnostics.push({
          code: "executable-content",
          path,
          reason: isMark ? "disallowed-content-mark" : "disallowed-content-node",
          snippet: String(rawValue),
        });
        continue;
      }
      diagnostics.push({
        code: "invalid-value",
        path,
        expected: issue.options.map((opt) => JSON.stringify(opt)).join(" | "),
        detail: `Unsupported discriminator value "${String(rawValue)}".`,
      });
      continue;
    }

    if (
      path.length === 4 &&
      path[0] === "triggers" &&
      path[2] === "when" &&
      path[3] === "kind" &&
      (issue.code === z.ZodIssueCode.invalid_enum_value ||
        issue.code === z.ZodIssueCode.invalid_type)
    ) {
      diagnostics.push({
        code: "unknown-trigger-event",
        path,
        triggerId: getParentTriggerId(rawInput, path),
        eventKind: String(rawValue),
        allowedEventKinds: PORTABLE_SCENE_TRIGGER_EVENT_KINDS,
      });
      continue;
    }

    if (issue.code === z.ZodIssueCode.invalid_literal) {
      if (path.length === 1 && path[0] === "schemaVersion") {
        diagnostics.push({
          code: "unsupported-schema-version",
          path,
          expectedVersion: Number(issue.expected),
          actualVersion: rawValue,
        });
        continue;
      }
      if (
        path.length === 3 &&
        path[0] === "objects" &&
        typeof path[1] === "number" &&
        path[2] === "decorative" &&
        issue.expected === false
      ) {
        const idLabel = getParentObjectId(rawInput, path) ?? `<objects[${path[1]}]>`;
        diagnostics.push({
          code: "missing-alternative",
          path,
          subjectKind: "audio",
          subjectId: idLabel,
          missing: "non-decorative-interactive",
        });
        continue;
      }
      if (path[0] === "contentNodes" && path[path.length - 1] === "type") {
        diagnostics.push({
          code: "executable-content",
          path,
          reason: "disallowed-content-node",
          snippet: String(rawValue),
        });
        continue;
      }
      diagnostics.push({
        code: "invalid-value",
        path,
        expected: JSON.stringify(issue.expected),
        detail: issue.message,
      });
      continue;
    }

    if (isUrlFieldPath(path)) {
      const key = pathKey(path);
      if (emittedUrlPaths.has(key)) continue;
      emittedUrlPaths.add(key);
      if (typeof rawValue !== "string") {
        diagnostics.push({
          code: "invalid-value",
          path,
          expected: "http or https URL",
          detail: `Expected URL string, received ${describeRuntimeType(rawValue)}.`,
        });
      } else {
        const trimmed = rawValue.trim();
        if (UNSAFE_URL_SCHEME_PATTERN.test(trimmed)) {
          diagnostics.push({
            code: "executable-content",
            path,
            reason: "unsafe-url-scheme",
            snippet: snippetOf(trimmed),
          });
        } else {
          const textReason = detectExecutableTextReason(trimmed);
          if (textReason !== null) {
            diagnostics.push({
              code: "executable-content",
              path,
              reason: textReason,
              snippet: snippetOf(trimmed),
            });
          } else {
            diagnostics.push({
              code: "invalid-value",
              path,
              expected: "http or https URL",
              detail: "URL must be a valid http:// or https:// URL.",
            });
          }
        }
      }
      continue;
    }

    const geometryDescriptor = resolveGeometryDescriptor(path, rawInput, effectiveStage);
    if (geometryDescriptor !== null) {
      if (
        geometryDescriptor.isLength &&
        (issue.code === z.ZodIssueCode.too_small || issue.code === z.ZodIssueCode.too_big) &&
        Array.isArray(rawValue)
      ) {
        diagnostics.push({
          code: "unbounded-geometry",
          path,
          objectId: geometryDescriptor.objectId,
          axis: geometryDescriptor.axis,
          value: rawValue.length,
          min: geometryDescriptor.min,
          max: geometryDescriptor.max,
        });
        continue;
      }
      if (
        !geometryDescriptor.isLength &&
        typeof rawValue === "number" &&
        (issue.code === z.ZodIssueCode.not_finite ||
          issue.code === z.ZodIssueCode.too_small ||
          issue.code === z.ZodIssueCode.too_big ||
          (issue.code === z.ZodIssueCode.invalid_type && issue.received === "nan"))
      ) {
        diagnostics.push({
          code: "unbounded-geometry",
          path,
          objectId: geometryDescriptor.objectId,
          axis: geometryDescriptor.axis,
          value: rawValue,
          min: geometryDescriptor.min,
          max: geometryDescriptor.max,
        });
        continue;
      }
    }

    if (
      path.length === 3 &&
      path[0] === "stateVariables" &&
      typeof path[1] === "number" &&
      path[2] === "initialValue"
    ) {
      const rawVar = getAtPath(rawInput, ["stateVariables", path[1]]);
      if (isPlainRecord(rawVar) && (rawVar.kind === "boolean" || rawVar.kind === "integer")) {
        diagnostics.push({
          code: "state-type-mismatch",
          path,
          variableId: validDataIdOrNull(rawVar.id) ?? `<stateVariables[${path[1]}]>`,
          expectedKind: rawVar.kind as PortableSceneStateVariableKind,
          actualValue: rawValue,
        });
        continue;
      }
    }

    const missingAlt = resolveMissingAlternativeDescriptor(path, rawInput);
    if (
      missingAlt !== null &&
      ((issue.code === z.ZodIssueCode.invalid_type && issue.received === "undefined") ||
        (issue.code === z.ZodIssueCode.too_small &&
          typeof rawValue === "string" &&
          rawValue.trim().length === 0))
    ) {
      if (missingAlt.isDecorativeGroupBlankName) {
        diagnostics.push({
          code: "invalid-value",
          path,
          expected: "non-blank accessibleName or omitted",
          detail: "accessibleName must not be blank.",
        });
      } else {
        diagnostics.push({
          code: "missing-alternative",
          path,
          subjectKind: missingAlt.subjectKind,
          subjectId: missingAlt.subjectId,
          missing: missingAlt.missing,
        });
      }
      continue;
    }

    if (isStateValuePath(path) && isDeclaredStateVariableId(rawInput, path, declaredVariableIds)) {
      // Domain state check emits the exact state-type-mismatch diagnostic.
      continue;
    }

    if (
      issue.code === z.ZodIssueCode.invalid_type &&
      (issue.expected === "object" || issue.expected === "array")
    ) {
      diagnostics.push({
        code: "invalid-input-type",
        path,
        expected: issue.expected === "array" ? "array" : "plain object",
        actual: describeRuntimeType(rawValue),
      });
      continue;
    }

    if (issue.code === z.ZodIssueCode.invalid_enum_value) {
      diagnostics.push({
        code: "invalid-value",
        path,
        expected: issue.options.map((opt) => JSON.stringify(opt)).join(" | "),
        detail: `Invalid value "${String(issue.received)}".`,
      });
      continue;
    }

    diagnostics.push({
      code: "invalid-value",
      path,
      expected: issue.code === z.ZodIssueCode.invalid_type ? issue.expected : "valid value",
      detail: issue.message,
    });
  }
}

export function translateLearnerStateZodIssues(
  issues: readonly z.ZodIssue[],
  rawInput: Record<string, unknown>,
  declaredObjectIds: ReadonlySet<string>,
  safety: InputSafetyScanResult,
  diagnostics: PortableSceneDiagnostic[],
): void {
  for (const issue of issues) {
    const path = issue.path as PortableScenePathSegment[];
    if (isUnderPathSet(path, safety.nonPlainObjectPaths)) continue;
    if (safety.protoKeyPaths.has(pathKey(path))) continue;
    const rawValue = getAtPath(rawInput, path);

    if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      translateUnrecognizedKeys(issue.keys, path, safety.protoKeyPaths, diagnostics);
      continue;
    }

    if (
      issue.code === z.ZodIssueCode.invalid_literal &&
      path.length === 1 &&
      path[0] === "schemaVersion"
    ) {
      diagnostics.push({
        code: "unsupported-schema-version",
        path,
        expectedVersion: Number(issue.expected),
        actualVersion: rawValue,
      });
      continue;
    }

    if (path.length === 2 && path[0] === "variables" && typeof path[1] === "string") {
      // Domain learner-state check reports orphan variable IDs and exact
      // state-type-mismatch diagnostics for every variable entry.
      continue;
    }

    if (path.length === 2 && path[0] === "visibilityOverrides" && typeof path[1] === "string") {
      if (!declaredObjectIds.has(path[1])) {
        // Domain learner-state check reports orphan-target for unknown object IDs.
        continue;
      }
    }

    if (
      issue.code === z.ZodIssueCode.invalid_type &&
      (issue.expected === "object" || issue.expected === "array")
    ) {
      diagnostics.push({
        code: "invalid-input-type",
        path,
        expected: issue.expected === "array" ? "array" : "plain object",
        actual: describeRuntimeType(rawValue),
      });
      continue;
    }

    diagnostics.push({
      code: "invalid-value",
      path,
      expected: issue.code === z.ZodIssueCode.invalid_type ? issue.expected : "valid value",
      detail: issue.message,
    });
  }
}
