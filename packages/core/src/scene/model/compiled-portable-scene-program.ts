import type {
  EmbeddedDataId,
  EmbeddedNodeId,
  PortableSceneActionV1,
  PortableSceneCompletionV1,
  PortableSceneConditionV1,
  PortableSceneContentNodeV1,
  PortableSceneDiagnostic,
  PortableSceneMotionEasing,
  PortableSceneMotionOffsetV1,
  PortableSceneMotionProperty,
  PortableSceneObjectKind,
  PortableSceneObjectV1,
  PortableSceneStageV1,
  PortableSceneStateVariableV1,
  PortableSceneTriggerEventKind,
  PortableSceneTriggerEventV1,
  PortableSceneV1,
  PortableSceneVisibilityV1,
} from "@scaffold/contracts";

export interface PortableSceneMotionValueByProperty {
  readonly position: PortableSceneMotionOffsetV1;
  readonly scale: number;
  readonly opacity: number;
}

export interface CompiledMotionKeyframe<P extends PortableSceneMotionProperty> {
  readonly atMs: number;
  readonly value: PortableSceneMotionValueByProperty[P];
  readonly easing: PortableSceneMotionEasing;
}

export interface CompiledMotionPropertyTrack<P extends PortableSceneMotionProperty> {
  readonly id: EmbeddedDataId;
  readonly targetObjectId: EmbeddedDataId;
  readonly property: P;
  readonly startMs: number;
  readonly endMs: number;
  readonly keyframes: readonly [CompiledMotionKeyframe<P>, ...CompiledMotionKeyframe<P>[]];
}

export interface CompiledSceneObjectTrack {
  readonly targetObjectId: EmbeddedDataId;
  readonly position: readonly CompiledMotionPropertyTrack<"position">[];
  readonly scale: readonly CompiledMotionPropertyTrack<"scale">[];
  readonly opacity: readonly CompiledMotionPropertyTrack<"opacity">[];
  readonly cueTimesMs: readonly number[];
}

export interface CompiledSceneObject {
  readonly id: EmbeddedDataId;
  readonly kind: PortableSceneObjectKind;
  readonly decorative: boolean;
  readonly initialVisibility: PortableSceneVisibilityV1;
  readonly parentGroupId: EmbeddedDataId | null;
  readonly childIds: readonly EmbeddedDataId[];
  readonly source: PortableSceneObjectV1;
}

export interface CompiledSceneEventTransition {
  readonly id: EmbeddedDataId;
  readonly when: PortableSceneTriggerEventV1;
  readonly conditions: readonly PortableSceneConditionV1[];
  readonly actions: readonly [PortableSceneActionV1, ...PortableSceneActionV1[]];
}

export type PortableSceneCompilationDiagnostic =
  | {
      readonly reason: "contract-validation-failed";
      readonly diagnostic: PortableSceneDiagnostic;
    }
  | {
      readonly reason: "duplicate-keyframe-time";
      readonly trackId: EmbeddedDataId;
      readonly targetObjectId: EmbeddedDataId;
      readonly property: PortableSceneMotionProperty;
      readonly atMs: number;
      readonly keyframeIndexes: readonly number[];
    }
  | {
      readonly reason: "conflicting-property-write";
      readonly targetObjectId: EmbeddedDataId;
      readonly property: PortableSceneMotionProperty;
      readonly earlierTrackId: EmbeddedDataId;
      readonly laterTrackId: EmbeddedDataId;
      readonly overlapStartMs: number;
      readonly overlapEndMs: number;
    };

export interface CompiledPortableSceneProgram {
  readonly sceneId: EmbeddedDataId;
  readonly stage: Readonly<PortableSceneStageV1>;
  readonly durationMs: number;
  readonly objects: readonly CompiledSceneObject[];
  readonly objectById: ReadonlyMap<EmbeddedDataId, CompiledSceneObject>;
  readonly readingOrder: readonly EmbeddedDataId[];
  readonly stateVariables: readonly PortableSceneStateVariableV1[];
  readonly stateVariableById: ReadonlyMap<EmbeddedDataId, PortableSceneStateVariableV1>;
  readonly contentNodesById: ReadonlyMap<EmbeddedNodeId, PortableSceneContentNodeV1>;
  readonly objectTracks: readonly CompiledSceneObjectTrack[];
  readonly objectTrackByObjectId: ReadonlyMap<EmbeddedDataId, CompiledSceneObjectTrack>;
  readonly cueTimesMs: readonly number[];
  readonly transitionsByEvent: ReadonlyMap<string, readonly CompiledSceneEventTransition[]>;
  readonly completion: Readonly<PortableSceneCompletionV1>;
  readonly sourceScene: PortableSceneV1;
}

export interface PortableSceneCompilation {
  readonly program: CompiledPortableSceneProgram;
  readonly diagnostics: readonly PortableSceneCompilationDiagnostic[];
}

export function createPortableSceneEventKey(
  sourceObjectId: EmbeddedDataId,
  kind: PortableSceneTriggerEventKind,
): string {
  return JSON.stringify([sourceObjectId, kind]);
}

const rejectFrozenMapMutation = (): never => {
  throw new TypeError("Cannot mutate a frozen ReadonlyMap.");
};

export function freezeReadonlyMap<Key, Value>(
  entries: ReadonlyMap<Key, Value>,
): ReadonlyMap<Key, Value> {
  const map = new Map(entries);
  Object.defineProperties(map, {
    set: { value: rejectFrozenMapMutation },
    delete: { value: rejectFrozenMapMutation },
    clear: { value: rejectFrozenMapMutation },
  });
  return Object.freeze(map);
}

/** Clone a validated portable scene value and freeze its full object tree. */
export function deepFreezeClone<Value>(value: Value): Value {
  if (value === null || typeof value !== "object") return value;
  const clone = structuredClone(value);
  freezePortableSceneValue(clone);
  return clone;
}

function freezePortableSceneValue(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  for (const entry of Object.values(value)) {
    freezePortableSceneValue(entry);
  }
  Object.freeze(value);
}

/** Snapshot raw diagnostic payloads without requiring them to be structured-cloneable. */
export function freezeRawSceneValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return Object.freeze(value.map(freezeRawSceneValue));
  }
  const clone: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    clone[key] = freezeRawSceneValue(entry);
  }
  return Object.freeze(clone);
}
