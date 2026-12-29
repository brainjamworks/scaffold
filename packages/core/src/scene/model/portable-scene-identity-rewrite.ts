import {
  formatPortableSceneDiagnostic,
  validatePortableScene,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneActionV1,
  type PortableSceneCompletionRuleV1,
  type PortableSceneConditionV1,
  type PortableSceneMotionTrackV1,
  type PortableSceneObjectV1,
  type PortableSceneV1,
} from "@scaffold/contracts";

import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

import { freezeReadonlyMap } from "./compiled-portable-scene-program";

export interface PortableSceneIdentityGenerators {
  readonly createDataId?: () => EmbeddedDataId;
  readonly createNodeId?: () => EmbeddedNodeId;
}

export interface PortableSceneIdentityRewriteResult {
  readonly scene: PortableSceneV1;
  readonly dataIdMap: ReadonlyMap<EmbeddedDataId, EmbeddedDataId>;
  readonly nodeIdMap: ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId>;
}

export interface PortableSceneIdInventory {
  readonly dataIds: ReadonlySet<EmbeddedDataId>;
  readonly nodeIds: ReadonlySet<EmbeddedNodeId>;
  readonly allIds: ReadonlySet<string>;
}

/**
 * Collects every declared scene-local identity across a PortableSceneV1.
 */
export function collectPortableSceneIds(scene: PortableSceneV1): PortableSceneIdInventory {
  const dataIds = new Set<EmbeddedDataId>([scene.id]);
  const nodeIds = new Set<EmbeddedNodeId>();

  for (const node of scene.contentNodes) nodeIds.add(node.id);
  for (const variable of scene.stateVariables) dataIds.add(variable.id);
  for (const object of scene.objects) dataIds.add(object.id);
  for (const trigger of scene.triggers) dataIds.add(trigger.id);
  for (const track of scene.motionTracks ?? []) dataIds.add(track.id);

  const allIds = new Set<string>([...dataIds, ...nodeIds]);
  return Object.freeze({ dataIds, nodeIds, allIds });
}

/**
 * Purely clones a validated PortableSceneV1 and rewrites every declared ID and
 * internal reference so copied scenes share no mutable IDs or object references.
 */
export function rewritePortableSceneIdentity(
  scene: PortableSceneV1,
  generators: PortableSceneIdentityGenerators = {},
): PortableSceneIdentityRewriteResult {
  const validated = validatePortableScene(scene);
  if (!validated.ok) {
    throw new Error(
      `Invalid PortableSceneV1 invariant passed to rewritePortableSceneIdentity: ${validated.diagnostics
        .map(formatPortableSceneDiagnostic)
        .join("; ")}`,
    );
  }

  const source = validated.value;
  const inventory = collectPortableSceneIds(source);
  const usedIds = new Set<string>(inventory.allIds);
  const customDataGenerator = generators.createDataId;
  const customNodeGenerator = generators.createNodeId;

  const allocateDataId = (): EmbeddedDataId => {
    if (customDataGenerator) {
      const next = customDataGenerator();
      if (usedIds.has(next)) {
        throw new Error(`Duplicate or colliding generated PortableScene data ID "${next}".`);
      }
      usedIds.add(next);
      return next;
    }
    let next = createEmbeddedDataId();
    while (usedIds.has(next)) {
      next = createEmbeddedDataId();
    }
    usedIds.add(next);
    return next;
  };

  const allocateNodeId = (): EmbeddedNodeId => {
    if (customNodeGenerator) {
      const next = customNodeGenerator();
      if (usedIds.has(next)) {
        throw new Error(`Duplicate or colliding generated PortableScene node ID "${next}".`);
      }
      usedIds.add(next);
      return next;
    }
    let next = createEmbeddedNodeId();
    while (usedIds.has(next)) {
      next = createEmbeddedNodeId();
    }
    usedIds.add(next);
    return next;
  };

  const dataIdMap = new Map<EmbeddedDataId, EmbeddedDataId>();
  const nodeIdMap = new Map<EmbeddedNodeId, EmbeddedNodeId>();

  const registerDataId = (previous: EmbeddedDataId): EmbeddedDataId => {
    const next = allocateDataId();
    dataIdMap.set(previous, next);
    return next;
  };
  const registerNodeId = (previous: EmbeddedNodeId): EmbeddedNodeId => {
    const next = allocateNodeId();
    nodeIdMap.set(previous, next);
    return next;
  };

  const mapDataId = (previous: EmbeddedDataId): EmbeddedDataId => {
    const mapped = dataIdMap.get(previous);
    if (!mapped) {
      throw new Error(`PortableScene identity rewrite missing mapped data ID for "${previous}".`);
    }
    return mapped;
  };
  const mapNodeId = (previous: EmbeddedNodeId): EmbeddedNodeId => {
    const mapped = nodeIdMap.get(previous);
    if (!mapped) {
      throw new Error(`PortableScene identity rewrite missing mapped node ID for "${previous}".`);
    }
    return mapped;
  };

  const nextSceneId = registerDataId(source.id);
  for (const node of source.contentNodes) registerNodeId(node.id);
  for (const variable of source.stateVariables) registerDataId(variable.id);
  for (const object of source.objects) registerDataId(object.id);
  for (const trigger of source.triggers) registerDataId(trigger.id);
  for (const track of source.motionTracks ?? []) registerDataId(track.id);

  const rewritten: PortableSceneV1 = {
    schemaVersion: source.schemaVersion,
    id: nextSceneId,
    accessibleName: source.accessibleName,
    accessibleDescription: source.accessibleDescription,
    stage: { ...source.stage },
    contentNodes: source.contentNodes.map((node) => ({
      id: mapNodeId(node.id),
      document: structuredClone(node.document),
    })),
    stateVariables: source.stateVariables.map((variable) => {
      if (variable.kind === "enum") {
        return {
          ...variable,
          id: mapDataId(variable.id),
          allowedValues: [...variable.allowedValues],
        };
      }
      return {
        ...variable,
        id: mapDataId(variable.id),
      };
    }),
    objects: source.objects.map((object) => rewriteSceneObject(object, mapDataId, mapNodeId)),
    readingOrder: source.readingOrder.map((objectId) => mapDataId(objectId)),
    triggers: source.triggers.map((trigger) => ({
      id: mapDataId(trigger.id),
      when: {
        kind: trigger.when.kind,
        sourceObjectId: mapDataId(trigger.when.sourceObjectId),
      },
      conditions: trigger.conditions.map((condition) => rewriteCondition(condition, mapDataId)),
      actions: trigger.actions.map((action) => rewriteAction(action, mapDataId)),
    })),
    ...(source.motionTracks !== undefined
      ? {
          motionTracks: source.motionTracks.map((track) => rewriteMotionTrack(track, mapDataId)),
        }
      : {}),
    completion: {
      rule: rewriteCompletionRule(source.completion.rule, mapDataId),
      ...(source.completion.announcement !== undefined
        ? { announcement: source.completion.announcement }
        : {}),
    },
  };

  const revalidated = validatePortableScene(rewritten);
  if (!revalidated.ok) {
    throw new Error(
      `PortableScene identity rewrite produced invalid scene: ${revalidated.diagnostics
        .map(formatPortableSceneDiagnostic)
        .join("; ")}`,
    );
  }

  return Object.freeze({
    scene: revalidated.value,
    dataIdMap: freezeReadonlyMap(dataIdMap),
    nodeIdMap: freezeReadonlyMap(nodeIdMap),
  });
}

function rewriteSceneObject(
  object: PortableSceneObjectV1,
  mapDataId: (id: EmbeddedDataId) => EmbeddedDataId,
  mapNodeId: (id: EmbeddedNodeId) => EmbeddedNodeId,
): PortableSceneObjectV1 {
  switch (object.kind) {
    case "group":
      return {
        ...object,
        id: mapDataId(object.id),
        childIds: object.childIds.map((childId) => mapDataId(childId)),
      };
    case "media":
      if (object.mediaType === "image") {
        return {
          ...object,
          id: mapDataId(object.id),
          source: { ...object.source },
          bounds: { ...object.bounds },
          ...(object.longDescriptionContentNodeId !== undefined
            ? { longDescriptionContentNodeId: mapNodeId(object.longDescriptionContentNodeId) }
            : {}),
        };
      }
      return {
        ...object,
        id: mapDataId(object.id),
        source: { ...object.source },
        bounds: { ...object.bounds },
        ...(object.transcriptContentNodeId !== undefined
          ? { transcriptContentNodeId: mapNodeId(object.transcriptContentNodeId) }
          : {}),
      };
    case "path":
      return {
        ...object,
        id: mapDataId(object.id),
        commands: object.commands.map((command) => ({ ...command })),
        stroke: { ...object.stroke },
        ...(object.fill !== undefined ? { fill: { ...object.fill } } : {}),
      };
    case "hotspot":
      return {
        ...object,
        id: mapDataId(object.id),
        geometry: structuredClone(object.geometry),
      };
    case "content":
      return {
        ...object,
        id: mapDataId(object.id),
        contentNodeId: mapNodeId(object.contentNodeId),
        bounds: { ...object.bounds },
      };
  }
}

function rewriteCondition(
  condition: PortableSceneConditionV1,
  mapDataId: (id: EmbeddedDataId) => EmbeddedDataId,
): PortableSceneConditionV1 {
  return {
    ...condition,
    variableId: mapDataId(condition.variableId),
  };
}

function rewriteAction(
  action: PortableSceneActionV1,
  mapDataId: (id: EmbeddedDataId) => EmbeddedDataId,
): PortableSceneActionV1 {
  switch (action.kind) {
    case "set-visibility":
    case "toggle-visibility":
    case "emphasize":
    case "focus":
      return {
        ...action,
        targetObjectId: mapDataId(action.targetObjectId),
      };
    case "set-state":
    case "toggle-boolean":
    case "increment-counter":
      return {
        ...action,
        variableId: mapDataId(action.variableId),
      };
    case "announce":
      return { ...action };
  }
}

function rewriteCompletionRule(
  rule: PortableSceneCompletionRuleV1,
  mapDataId: (id: EmbeddedDataId) => EmbeddedDataId,
): PortableSceneCompletionRuleV1 {
  switch (rule.kind) {
    case "none":
      return { kind: "none" };
    case "state-equals":
    case "state-at-least":
      return {
        ...rule,
        variableId: mapDataId(rule.variableId),
      };
    case "object-visible":
      return {
        ...rule,
        targetObjectId: mapDataId(rule.targetObjectId),
      };
    case "all-of":
    case "any-of":
      return {
        kind: rule.kind,
        rules: rule.rules.map((child) => rewriteCompletionRule(child, mapDataId)),
      };
    case "at-least-count":
      return {
        kind: "at-least-count",
        count: rule.count,
        rules: rule.rules.map((child) => rewriteCompletionRule(child, mapDataId)),
      };
  }
}

function rewriteMotionTrack(
  track: PortableSceneMotionTrackV1,
  mapDataId: (id: EmbeddedDataId) => EmbeddedDataId,
): PortableSceneMotionTrackV1 {
  switch (track.property) {
    case "position":
      return {
        id: mapDataId(track.id),
        targetObjectId: mapDataId(track.targetObjectId),
        property: "position",
        keyframes: track.keyframes.map((keyframe) => ({
          ...keyframe,
          value: { ...keyframe.value },
        })),
      };
    case "scale":
      return {
        id: mapDataId(track.id),
        targetObjectId: mapDataId(track.targetObjectId),
        property: "scale",
        keyframes: track.keyframes.map((keyframe) => ({ ...keyframe })),
      };
    case "opacity":
      return {
        id: mapDataId(track.id),
        targetObjectId: mapDataId(track.targetObjectId),
        property: "opacity",
        keyframes: track.keyframes.map((keyframe) => ({ ...keyframe })),
      };
  }
}
