import { EmbeddedDataIdSchema, EmbeddedNodeIdSchema, type EmbeddedDataId } from "./embedded-id";
import type {
  PortableSceneLearnerStateV1,
  PortableSceneObjectKind,
  PortableSceneObjectV1,
  PortableSceneStageV1,
  PortableSceneStateVariableKind,
  PortableSceneStateVariableV1,
  PortableSceneV1,
} from "./portable-scene-schema";
import {
  PROTO_POLLUTION_KEYS,
  isPlainRecord,
  type DuplicateIdScope,
  type PortableSceneDiagnostic,
  type PortableScenePathSegment,
} from "./portable-scene-diagnostics";

function validDataIdOrNull(value: unknown): EmbeddedDataId | null {
  const parsed = EmbeddedDataIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function validNodeIdOrNull(value: unknown): string | null {
  const parsed = EmbeddedNodeIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface IndexedStateVariable {
  readonly id: string;
  readonly kind: PortableSceneStateVariableKind;
  readonly min?: number;
  readonly max?: number;
  readonly allowedValues?: readonly string[];
}

export interface IndexedSceneObject {
  readonly id: string;
  readonly index: number;
  readonly kind: PortableSceneObjectKind;
  readonly decorative: boolean;
  readonly childIds?: readonly string[];
}

export interface SceneDomainIndexes {
  readonly sceneId: string | null;
  readonly effectiveStage: PortableSceneStageV1;
  readonly contentNodeIds: ReadonlySet<string>;
  readonly stateVariablesById: ReadonlyMap<string, IndexedStateVariable>;
  readonly objectsById: ReadonlyMap<string, IndexedSceneObject>;
  readonly interactiveObjectIds: Set<string>;
  readonly requiredInReadingOrder: Map<string, readonly PortableScenePathSegment[]>;
}

function registerGlobalId(
  seenGlobalIds: Map<string, readonly PortableScenePathSegment[]>,
  id: string,
  idPath: readonly PortableScenePathSegment[],
  scope: DuplicateIdScope,
  diagnostics: PortableSceneDiagnostic[],
): boolean {
  const firstPath = seenGlobalIds.get(id);
  if (firstPath !== undefined) {
    diagnostics.push({ code: "duplicate-id", path: idPath, id, scope, firstPath });
    return false;
  }
  seenGlobalIds.set(id, idPath);
  return true;
}

/**
 * Collects unique IDs and lightweight entity indexes across contentNodes,
 * stateVariables, objects, and triggers while reporting duplicate IDs.
 */
export function indexSceneAndCheckGlobalIds(
  rawInput: Record<string, unknown>,
  effectiveStage: PortableSceneStageV1,
  diagnostics: PortableSceneDiagnostic[],
): SceneDomainIndexes {
  const seenGlobalIds = new Map<string, readonly PortableScenePathSegment[]>();
  const sceneId = validDataIdOrNull(rawInput.id);
  if (sceneId !== null) {
    seenGlobalIds.set(sceneId, ["id"]);
  }

  const contentNodeIds = new Set<string>();
  if (Array.isArray(rawInput.contentNodes)) {
    for (const [index, rawNode] of rawInput.contentNodes.entries()) {
      if (!isPlainRecord(rawNode)) continue;
      const id = validNodeIdOrNull(rawNode.id);
      if (id === null) continue;
      if (
        registerGlobalId(
          seenGlobalIds,
          id,
          ["contentNodes", index, "id"],
          "content-node",
          diagnostics,
        )
      ) {
        contentNodeIds.add(id);
      }
    }
  }

  const stateVariablesById = new Map<string, IndexedStateVariable>();
  if (Array.isArray(rawInput.stateVariables)) {
    for (const [index, rawVar] of rawInput.stateVariables.entries()) {
      if (!isPlainRecord(rawVar)) continue;
      const id = validDataIdOrNull(rawVar.id);
      if (id === null) continue;
      if (
        !registerGlobalId(
          seenGlobalIds,
          id,
          ["stateVariables", index, "id"],
          "state-variable",
          diagnostics,
        )
      ) {
        continue;
      }
      if (rawVar.kind === "boolean") {
        stateVariablesById.set(id, { id, kind: "boolean" });
      } else if (rawVar.kind === "integer") {
        const min =
          typeof rawVar.min === "number" && Number.isSafeInteger(rawVar.min)
            ? rawVar.min
            : undefined;
        const max =
          typeof rawVar.max === "number" && Number.isSafeInteger(rawVar.max)
            ? rawVar.max
            : undefined;
        stateVariablesById.set(id, {
          id,
          kind: "integer",
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
        });
      } else if (rawVar.kind === "enum") {
        const allowedValues = Array.isArray(rawVar.allowedValues)
          ? rawVar.allowedValues
              .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
              .map((v) => v.trim())
          : undefined;
        stateVariablesById.set(id, {
          id,
          kind: "enum",
          ...(allowedValues !== undefined ? { allowedValues } : {}),
        });
      }
    }
  }

  const objectsById = new Map<string, IndexedSceneObject>();
  const interactiveObjectIds = new Set<string>();
  const requiredInReadingOrder = new Map<string, readonly PortableScenePathSegment[]>();

  if (Array.isArray(rawInput.objects)) {
    for (const [index, rawObj] of rawInput.objects.entries()) {
      if (!isPlainRecord(rawObj)) continue;
      const id = validDataIdOrNull(rawObj.id);
      if (id === null) continue;
      const objPath: PortableScenePathSegment[] = ["objects", index];
      if (!registerGlobalId(seenGlobalIds, id, [...objPath, "id"], "object", diagnostics)) {
        continue;
      }

      const kind = rawObj.kind;
      if (kind === "group") {
        const childIds = Array.isArray(rawObj.childIds)
          ? rawObj.childIds.filter((c): c is string => validDataIdOrNull(c) !== null)
          : [];
        objectsById.set(id, {
          id,
          index,
          kind: "group",
          decorative: rawObj.decorative === true,
          childIds,
        });
      } else if (kind === "media" && rawObj.mediaType === "image") {
        objectsById.set(id, { id, index, kind: "media", decorative: rawObj.decorative === true });
      } else if (kind === "media" && rawObj.mediaType === "audio") {
        objectsById.set(id, { id, index, kind: "media", decorative: false });
        requiredInReadingOrder.set(id, objPath);
      } else if (kind === "path") {
        objectsById.set(id, { id, index, kind: "path", decorative: rawObj.decorative === true });
      } else if (kind === "hotspot") {
        objectsById.set(id, { id, index, kind: "hotspot", decorative: false });
        interactiveObjectIds.add(id);
        requiredInReadingOrder.set(id, objPath);
      } else if (kind === "content") {
        objectsById.set(id, { id, index, kind: "content", decorative: false });
        requiredInReadingOrder.set(id, objPath);
      }
    }
  }

  if (Array.isArray(rawInput.triggers)) {
    for (const [index, rawTrigger] of rawInput.triggers.entries()) {
      if (!isPlainRecord(rawTrigger)) continue;
      const triggerId = validDataIdOrNull(rawTrigger.id);
      if (triggerId !== null) {
        registerGlobalId(
          seenGlobalIds,
          triggerId,
          ["triggers", index, "id"],
          "trigger",
          diagnostics,
        );
      }
      if (isPlainRecord(rawTrigger.when)) {
        const sourceId = validDataIdOrNull(rawTrigger.when.sourceObjectId);
        if (sourceId !== null) {
          const sourceObject = objectsById.get(sourceId);
          if (sourceObject !== undefined) {
            interactiveObjectIds.add(sourceId);
            requiredInReadingOrder.set(sourceId, ["objects", sourceObject.index]);
          }
        }
      }
    }
  }

  if (Array.isArray(rawInput.motionTracks)) {
    for (const [index, rawTrack] of rawInput.motionTracks.entries()) {
      if (!isPlainRecord(rawTrack)) continue;
      const trackId = validDataIdOrNull(rawTrack.id);
      if (trackId !== null) {
        registerGlobalId(
          seenGlobalIds,
          trackId,
          ["motionTracks", index, "id"],
          "motion-track",
          diagnostics,
        );
      }
    }
  }

  return {
    sceneId,
    effectiveStage,
    contentNodeIds,
    stateVariablesById,
    objectsById,
    interactiveObjectIds,
    requiredInReadingOrder,
  };
}

export function checkStateValueMatchesVariable(
  variable: IndexedStateVariable | PortableSceneStateVariableV1,
  value: unknown,
  path: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): void {
  switch (variable.kind) {
    case "boolean": {
      if (typeof value !== "boolean") {
        diagnostics.push({
          code: "state-type-mismatch",
          path,
          variableId: variable.id,
          expectedKind: "boolean",
          actualValue: value,
        });
      }
      return;
    }
    case "integer": {
      if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        (variable.min !== undefined && value < variable.min) ||
        (variable.max !== undefined && value > variable.max)
      ) {
        diagnostics.push({
          code: "state-type-mismatch",
          path,
          variableId: variable.id,
          expectedKind: "integer",
          actualValue: value,
        });
      }
      return;
    }
    case "enum": {
      if (
        typeof value !== "string" ||
        (variable.allowedValues !== undefined && !variable.allowedValues.includes(value))
      ) {
        diagnostics.push({
          code: "state-type-mismatch",
          path,
          variableId: variable.id,
          expectedKind: "enum",
          actualValue: value,
        });
      }
    }
  }
}

function resolveStateVariableRef(
  rawVariableId: unknown,
  path: readonly PortableScenePathSegment[],
  referencedBy: string,
  stateVariablesById: ReadonlyMap<string, IndexedStateVariable>,
  diagnostics: PortableSceneDiagnostic[],
  requiredKind?: PortableSceneStateVariableKind,
): IndexedStateVariable | null {
  const variableId = validDataIdOrNull(rawVariableId);
  if (variableId === null) return null;
  const variable = stateVariablesById.get(variableId);
  if (!variable) {
    diagnostics.push({
      code: "orphan-target",
      path,
      targetKind: "state-variable",
      targetId: variableId,
      referencedBy,
    });
    return null;
  }
  if (requiredKind !== undefined && variable.kind !== requiredKind) {
    diagnostics.push({
      code: "state-type-mismatch",
      path,
      variableId,
      expectedKind: requiredKind,
      actualValue: variable.kind,
    });
    return null;
  }
  return variable;
}

function checkObjectTargetRef(
  rawObjectId: unknown,
  path: readonly PortableScenePathSegment[],
  referencedBy: string,
  objectsById: ReadonlyMap<string, IndexedSceneObject>,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const targetObjectId = validDataIdOrNull(rawObjectId);
  if (targetObjectId !== null && !objectsById.has(targetObjectId)) {
    diagnostics.push({
      code: "orphan-target",
      path,
      targetKind: "object",
      targetId: targetObjectId,
      referencedBy,
    });
  }
}

function checkContentNodeRef(
  rawNodeId: unknown,
  path: readonly PortableScenePathSegment[],
  referencedBy: string,
  contentNodeIds: ReadonlySet<string>,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const nodeId = validNodeIdOrNull(rawNodeId);
  if (nodeId !== null && !contentNodeIds.has(nodeId)) {
    diagnostics.push({
      code: "orphan-target",
      path,
      targetKind: "content-node",
      targetId: nodeId,
      referencedBy,
    });
  }
}

function checkStateVariableDeclarations(
  rawStateVariables: readonly unknown[],
  diagnostics: PortableSceneDiagnostic[],
): void {
  for (const [index, rawVar] of rawStateVariables.entries()) {
    if (!isPlainRecord(rawVar)) continue;
    const varPath: PortableScenePathSegment[] = ["stateVariables", index];
    const varLabel = validDataIdOrNull(rawVar.id) ?? `<stateVariables[${index}]>`;

    if (rawVar.kind === "integer") {
      const { min, max } = rawVar;
      const minOk = typeof min === "number" && Number.isSafeInteger(min);
      const maxOk = typeof max === "number" && Number.isSafeInteger(max);
      if (minOk && maxOk && min > max) {
        diagnostics.push({
          code: "invalid-value",
          path: [...varPath, "min"],
          expected: `min <= max (${max})`,
          detail: `Integer variable min (${min}) exceeds max (${max}).`,
        });
      }
      if (
        typeof rawVar.initialValue === "number" &&
        Number.isSafeInteger(rawVar.initialValue) &&
        ((minOk && rawVar.initialValue < min) || (maxOk && rawVar.initialValue > max))
      ) {
        diagnostics.push({
          code: "state-type-mismatch",
          path: [...varPath, "initialValue"],
          variableId: varLabel,
          expectedKind: "integer",
          actualValue: rawVar.initialValue,
        });
      }
    } else if (rawVar.kind === "enum") {
      const seenValues = new Set<string>();
      if (Array.isArray(rawVar.allowedValues)) {
        for (const [valIndex, rawVal] of rawVar.allowedValues.entries()) {
          if (typeof rawVal !== "string") continue;
          const trimmed = rawVal.trim();
          if (trimmed.length === 0) continue;
          if (seenValues.has(trimmed)) {
            diagnostics.push({
              code: "invalid-value",
              path: [...varPath, "allowedValues", valIndex],
              expected: "unique enum value",
              detail: `Duplicate enum value "${trimmed}".`,
            });
          } else {
            seenValues.add(trimmed);
          }
        }
      }
      if (
        typeof rawVar.initialValue === "string" &&
        rawVar.initialValue.trim().length > 0 &&
        seenValues.size > 0 &&
        !seenValues.has(rawVar.initialValue.trim())
      ) {
        diagnostics.push({
          code: "state-type-mismatch",
          path: [...varPath, "initialValue"],
          variableId: varLabel,
          expectedKind: "enum",
          actualValue: rawVar.initialValue.trim(),
        });
      }
    }
  }
}

/**
 * Domain check: State variable declarations (min <= max, initialValue in range,
 * unique enum allowedValues) plus object, trigger, and completion
 * cross-references & state compatibility.
 */
export function checkSceneCrossReferencesAndState(
  rawInput: Record<string, unknown>,
  indexes: SceneDomainIndexes,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const { contentNodeIds, stateVariablesById, objectsById } = indexes;

  if (Array.isArray(rawInput.stateVariables)) {
    checkStateVariableDeclarations(rawInput.stateVariables, diagnostics);
  }

  if (Array.isArray(rawInput.objects)) {
    for (const [index, rawObj] of rawInput.objects.entries()) {
      if (!isPlainRecord(rawObj)) continue;
      const objPath: PortableScenePathSegment[] = ["objects", index];
      const idLabel = validDataIdOrNull(rawObj.id) ?? `<objects[${index}]>`;
      if (rawObj.kind === "content") {
        checkContentNodeRef(
          rawObj.contentNodeId,
          [...objPath, "contentNodeId"],
          `content:${idLabel}`,
          contentNodeIds,
          diagnostics,
        );
      } else if (rawObj.kind === "media" && rawObj.mediaType === "image") {
        checkContentNodeRef(
          rawObj.longDescriptionContentNodeId,
          [...objPath, "longDescriptionContentNodeId"],
          `image:${idLabel}`,
          contentNodeIds,
          diagnostics,
        );
      } else if (rawObj.kind === "media" && rawObj.mediaType === "audio") {
        checkContentNodeRef(
          rawObj.transcriptContentNodeId,
          [...objPath, "transcriptContentNodeId"],
          `audio:${idLabel}`,
          contentNodeIds,
          diagnostics,
        );
      }
    }
  }

  if (Array.isArray(rawInput.triggers)) {
    for (const [tIdx, rawTrigger] of rawInput.triggers.entries()) {
      if (!isPlainRecord(rawTrigger)) continue;
      const trigPath: PortableScenePathSegment[] = ["triggers", tIdx];
      const triggerLabel = validDataIdOrNull(rawTrigger.id) ?? `<triggers[${tIdx}]>`;
      const referencedBy = `trigger:${triggerLabel}`;

      if (isPlainRecord(rawTrigger.when)) {
        checkObjectTargetRef(
          rawTrigger.when.sourceObjectId,
          [...trigPath, "when", "sourceObjectId"],
          referencedBy,
          objectsById,
          diagnostics,
        );
      }

      if (Array.isArray(rawTrigger.conditions)) {
        for (const [cIdx, rawCond] of rawTrigger.conditions.entries()) {
          if (!isPlainRecord(rawCond)) continue;
          const condPath = [...trigPath, "conditions", cIdx];
          const kind = rawCond.kind;
          if (
            kind !== "state-equals" &&
            kind !== "state-not-equals" &&
            kind !== "state-at-least" &&
            kind !== "state-at-most"
          ) {
            continue;
          }
          const requiredKind =
            kind === "state-at-least" || kind === "state-at-most" ? "integer" : undefined;
          const variable = resolveStateVariableRef(
            rawCond.variableId,
            [...condPath, "variableId"],
            referencedBy,
            stateVariablesById,
            diagnostics,
            requiredKind,
          );
          if (variable) {
            checkStateValueMatchesVariable(
              variable,
              rawCond.value,
              [...condPath, "value"],
              diagnostics,
            );
          }
        }
      }

      if (Array.isArray(rawTrigger.actions)) {
        for (const [aIdx, rawAction] of rawTrigger.actions.entries()) {
          if (!isPlainRecord(rawAction)) continue;
          const actPath = [...trigPath, "actions", aIdx];
          switch (rawAction.kind) {
            case "set-visibility":
            case "toggle-visibility":
            case "emphasize":
            case "focus":
              checkObjectTargetRef(
                rawAction.targetObjectId,
                [...actPath, "targetObjectId"],
                referencedBy,
                objectsById,
                diagnostics,
              );
              break;
            case "set-state": {
              const variable = resolveStateVariableRef(
                rawAction.variableId,
                [...actPath, "variableId"],
                referencedBy,
                stateVariablesById,
                diagnostics,
              );
              if (variable) {
                checkStateValueMatchesVariable(
                  variable,
                  rawAction.value,
                  [...actPath, "value"],
                  diagnostics,
                );
              }
              break;
            }
            case "toggle-boolean":
              resolveStateVariableRef(
                rawAction.variableId,
                [...actPath, "variableId"],
                referencedBy,
                stateVariablesById,
                diagnostics,
                "boolean",
              );
              break;
            case "increment-counter":
              resolveStateVariableRef(
                rawAction.variableId,
                [...actPath, "variableId"],
                referencedBy,
                stateVariablesById,
                diagnostics,
                "integer",
              );
              break;
          }
        }
      }
    }
  }

  if (Array.isArray(rawInput.motionTracks)) {
    for (const [trackIdx, rawTrack] of rawInput.motionTracks.entries()) {
      if (!isPlainRecord(rawTrack)) continue;
      const trackLabel = validDataIdOrNull(rawTrack.id) ?? `<motionTracks[${trackIdx}]>`;
      checkObjectTargetRef(
        rawTrack.targetObjectId,
        ["motionTracks", trackIdx, "targetObjectId"],
        `motionTrack:${trackLabel}`,
        objectsById,
        diagnostics,
      );
    }
  }

  // Completion rule references, state types, and at-least-count bounds (iterative)
  if (isPlainRecord(rawInput.completion) && isPlainRecord(rawInput.completion.rule)) {
    const stack: Array<{
      readonly rule: Record<string, unknown>;
      readonly path: readonly PortableScenePathSegment[];
    }> = [{ rule: rawInput.completion.rule, path: ["completion", "rule"] }];

    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      const { rule, path } = frame;
      switch (rule.kind) {
        case "state-equals":
        case "state-at-least": {
          const variable = resolveStateVariableRef(
            rule.variableId,
            [...path, "variableId"],
            "completion.rule",
            stateVariablesById,
            diagnostics,
            rule.kind === "state-at-least" ? "integer" : undefined,
          );
          if (variable) {
            checkStateValueMatchesVariable(variable, rule.value, [...path, "value"], diagnostics);
          }
          break;
        }
        case "object-visible":
          checkObjectTargetRef(
            rule.targetObjectId,
            [...path, "targetObjectId"],
            "completion.rule",
            objectsById,
            diagnostics,
          );
          break;
        case "all-of":
        case "any-of":
        case "at-least-count": {
          if (Array.isArray(rule.rules)) {
            if (
              rule.kind === "at-least-count" &&
              rule.rules.length > 0 &&
              typeof rule.count === "number" &&
              Number.isSafeInteger(rule.count) &&
              rule.count > rule.rules.length
            ) {
              diagnostics.push({
                code: "invalid-value",
                path: [...path, "count"],
                expected: `integer between 1 and ${rule.rules.length}`,
                detail: `Invalid completion count "${String(rule.count)}".`,
              });
            }
            for (let i = rule.rules.length - 1; i >= 0; i -= 1) {
              const child = rule.rules[i];
              if (isPlainRecord(child)) {
                stack.push({ rule: child, path: [...path, "rules", i] });
              }
            }
          }
          break;
        }
      }
    }
  }
}

/**
 * Domain check: Learner-state cross-references, state-value compatibility,
 * duplicate emphasized objects, and non-decorative focus enforcement.
 */
export function checkLearnerStateDomain(
  scene: PortableSceneV1,
  rawInput: Record<string, unknown> | PortableSceneLearnerStateV1,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const variablesById = new Map<string, PortableSceneStateVariableV1>(
    scene.stateVariables.map((variable) => [variable.id, variable]),
  );
  const objectsById = new Map<string, PortableSceneObjectV1>(
    scene.objects.map((object) => [object.id, object]),
  );

  const sceneId = validDataIdOrNull(rawInput.sceneId);
  if (sceneId !== null && sceneId !== scene.id) {
    diagnostics.push({
      code: "orphan-target",
      path: ["sceneId"],
      targetKind: "scene",
      targetId: sceneId,
      referencedBy: "learnerState.sceneId",
    });
  }

  if (isPlainRecord(rawInput.variables)) {
    for (const [varId, rawValue] of Object.entries(rawInput.variables)) {
      if (PROTO_POLLUTION_KEYS.has(varId)) continue;
      const variable = variablesById.get(varId);
      if (!variable) {
        diagnostics.push({
          code: "orphan-target",
          path: ["variables", varId],
          targetKind: "state-variable",
          targetId: varId,
          referencedBy: "learnerState.variables",
        });
        continue;
      }
      checkStateValueMatchesVariable(variable, rawValue, ["variables", varId], diagnostics);
    }
  }

  if (isPlainRecord(rawInput.visibilityOverrides)) {
    for (const objectId of Object.keys(rawInput.visibilityOverrides)) {
      if (PROTO_POLLUTION_KEYS.has(objectId)) continue;
      if (!objectsById.has(objectId)) {
        diagnostics.push({
          code: "orphan-target",
          path: ["visibilityOverrides", objectId],
          targetKind: "object",
          targetId: objectId,
          referencedBy: "learnerState.visibilityOverrides",
        });
      }
    }
  }

  if (Array.isArray(rawInput.emphasizedObjectIds)) {
    const seenEmphasized = new Map<string, number>();
    for (const [index, rawId] of rawInput.emphasizedObjectIds.entries()) {
      const id = validDataIdOrNull(rawId);
      if (id === null) continue;
      const firstIndex = seenEmphasized.get(id);
      if (firstIndex !== undefined) {
        diagnostics.push({
          code: "duplicate-id",
          path: ["emphasizedObjectIds", index],
          id,
          scope: "emphasized-object",
          firstPath: ["emphasizedObjectIds", firstIndex],
        });
        continue;
      }
      seenEmphasized.set(id, index);
      if (!objectsById.has(id)) {
        diagnostics.push({
          code: "orphan-target",
          path: ["emphasizedObjectIds", index],
          targetKind: "object",
          targetId: id,
          referencedBy: "learnerState.emphasizedObjectIds",
        });
      }
    }
  }

  if (rawInput.focusedObjectId !== null && rawInput.focusedObjectId !== undefined) {
    const focusedId = validDataIdOrNull(rawInput.focusedObjectId);
    if (focusedId !== null) {
      const focusedObj = objectsById.get(focusedId);
      if (!focusedObj) {
        diagnostics.push({
          code: "orphan-target",
          path: ["focusedObjectId"],
          targetKind: "object",
          targetId: focusedId,
          referencedBy: "learnerState.focusedObjectId",
        });
      } else if ("decorative" in focusedObj && focusedObj.decorative) {
        diagnostics.push({
          code: "missing-alternative",
          path: ["focusedObjectId"],
          subjectKind: "interactive-object",
          subjectId: focusedId,
          missing: "non-decorative-interactive",
        });
      }
    }
  }
}
