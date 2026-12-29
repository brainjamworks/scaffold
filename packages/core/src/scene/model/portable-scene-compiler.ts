import { Result, type Result as ResultType } from "better-result";
import {
  validatePortableScene,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneContentNodeV1,
  type PortableSceneMotionProperty,
  type PortableSceneDiagnostic,
  type PortableSceneMotionEasing,
  type PortableSceneObjectV1,
  type PortableSceneStateVariableV1,
  type PortableSceneV1,
} from "@scaffold/contracts";

import {
  createPortableSceneEventKey,
  deepFreezeClone,
  freezeReadonlyMap,
  freezeRawSceneValue,
  type CompiledMotionKeyframe,
  type CompiledMotionPropertyTrack,
  type CompiledPortableSceneProgram,
  type CompiledSceneEventTransition,
  type CompiledSceneObject,
  type CompiledSceneObjectTrack,
  type PortableSceneCompilation,
  type PortableSceneCompilationDiagnostic,
  type PortableSceneMotionValueByProperty,
} from "./compiled-portable-scene-program";

interface IndexedTrackCandidate<P extends PortableSceneMotionProperty> {
  readonly track: CompiledMotionPropertyTrack<P>;
  readonly sourceOrder: number;
}

/**
 * Compiles an authored PortableSceneV1 using validatePortableScene as the sole
 * structural and reference validator, producing immutable object tracks,
 * event transitions, and explicit property-conflict diagnostics.
 */
export function compilePortableScene(
  input: unknown,
): ResultType<PortableSceneCompilation, readonly PortableSceneCompilationDiagnostic[]> {
  const validated = validatePortableScene(input);
  if (!validated.ok) {
    return Result.err(
      Object.freeze(
        validated.diagnostics.map((diagnostic) =>
          Object.freeze({
            reason: "contract-validation-failed" as const,
            diagnostic: freezeContractDiagnostic(diagnostic),
          }),
        ),
      ),
    );
  }

  const scene = deepFreezeClone(validated.value);
  const diagnostics: PortableSceneCompilationDiagnostic[] = [];

  const { objects, objectById } = compileObjects(scene);
  const stateVariables = scene.stateVariables;
  const stateVariableById = freezeReadonlyMap(
    new Map<EmbeddedDataId, PortableSceneStateVariableV1>(
      stateVariables.map((variable) => [variable.id, variable]),
    ),
  );
  const contentNodesById = freezeReadonlyMap(
    new Map<EmbeddedNodeId, PortableSceneContentNodeV1>(
      scene.contentNodes.map((node) => [node.id, node]),
    ),
  );

  const { objectTracks, objectTrackByObjectId, cueTimesMs, durationMs } = compileMotionTracks(
    scene,
    diagnostics,
  );
  const transitionsByEvent = compileEventTransitions(scene);

  const program: CompiledPortableSceneProgram = Object.freeze({
    sceneId: scene.id,
    stage: scene.stage,
    durationMs,
    objects,
    objectById,
    readingOrder: scene.readingOrder,
    stateVariables,
    stateVariableById,
    contentNodesById,
    objectTracks,
    objectTrackByObjectId,
    cueTimesMs,
    transitionsByEvent,
    completion: scene.completion,
    sourceScene: scene,
  });

  return Result.ok(
    Object.freeze({
      program,
      diagnostics: Object.freeze(diagnostics),
    }),
  );
}

function freezeContractDiagnostic(diagnostic: PortableSceneDiagnostic): PortableSceneDiagnostic {
  if (diagnostic.code === "unsupported-schema-version") {
    return Object.freeze({
      ...diagnostic,
      path: deepFreezeClone(diagnostic.path),
      actualVersion: freezeRawSceneValue(diagnostic.actualVersion),
    });
  }
  if (diagnostic.code === "state-type-mismatch") {
    return Object.freeze({
      ...diagnostic,
      path: deepFreezeClone(diagnostic.path),
      actualValue: freezeRawSceneValue(diagnostic.actualValue),
    });
  }
  return deepFreezeClone(diagnostic);
}

function compileObjects(scene: PortableSceneV1): {
  readonly objects: readonly CompiledSceneObject[];
  readonly objectById: ReadonlyMap<EmbeddedDataId, CompiledSceneObject>;
} {
  const parentGroupByChildId = new Map<EmbeddedDataId, EmbeddedDataId>();
  for (const object of scene.objects) {
    if (object.kind !== "group") continue;
    for (const childId of object.childIds) {
      parentGroupByChildId.set(childId, object.id);
    }
  }

  const compiledObjects = Object.freeze(
    scene.objects.map((object) =>
      Object.freeze({
        id: object.id,
        kind: object.kind,
        decorative: isObjectDecorative(object),
        initialVisibility: object.initialVisibility,
        parentGroupId: parentGroupByChildId.get(object.id) ?? null,
        childIds:
          object.kind === "group"
            ? object.childIds
            : (Object.freeze([]) as readonly EmbeddedDataId[]),
        source: object,
      }),
    ),
  );

  return {
    objects: compiledObjects,
    objectById: freezeReadonlyMap(
      new Map<EmbeddedDataId, CompiledSceneObject>(
        compiledObjects.map((object) => [object.id, object]),
      ),
    ),
  };
}

function isObjectDecorative(object: PortableSceneObjectV1): boolean {
  return "decorative" in object ? object.decorative : false;
}

function compileEventTransitions(
  scene: PortableSceneV1,
): ReadonlyMap<string, readonly CompiledSceneEventTransition[]> {
  const grouped = new Map<string, CompiledSceneEventTransition[]>();
  for (const trigger of scene.triggers) {
    const [firstAction, ...restActions] = trigger.actions;
    if (!firstAction) {
      throw new Error(
        `PortableScene trigger "${trigger.id}" invariant failed: actions must be non-empty.`,
      );
    }
    const compiled: CompiledSceneEventTransition = Object.freeze({
      id: trigger.id,
      when: trigger.when,
      conditions: trigger.conditions,
      actions: Object.freeze([firstAction, ...restActions] as const),
    });
    const eventKey = createPortableSceneEventKey(trigger.when.sourceObjectId, trigger.when.kind);
    const bucket = grouped.get(eventKey);
    if (bucket) bucket.push(compiled);
    else grouped.set(eventKey, [compiled]);
  }

  return freezeReadonlyMap(
    new Map(
      [...grouped.entries()].map(
        ([key, transitions]) => [key, Object.freeze(transitions)] as const,
      ),
    ),
  );
}

function compileMotionTracks(
  scene: PortableSceneV1,
  diagnostics: PortableSceneCompilationDiagnostic[],
): {
  readonly objectTracks: readonly CompiledSceneObjectTrack[];
  readonly objectTrackByObjectId: ReadonlyMap<EmbeddedDataId, CompiledSceneObjectTrack>;
  readonly cueTimesMs: readonly number[];
  readonly durationMs: number;
} {
  const positionByObject = new Map<EmbeddedDataId, IndexedTrackCandidate<"position">[]>();
  const scaleByObject = new Map<EmbeddedDataId, IndexedTrackCandidate<"scale">[]>();
  const opacityByObject = new Map<EmbeddedDataId, IndexedTrackCandidate<"opacity">[]>();

  const rawTracks = scene.motionTracks ?? [];
  for (const [sourceOrder, rawTrack] of rawTracks.entries()) {
    switch (rawTrack.property) {
      case "position": {
        const compiled = compileSinglePropertyTrack<"position">(rawTrack, diagnostics);
        if (compiled) pushIndexed(positionByObject, compiled.targetObjectId, compiled, sourceOrder);
        break;
      }
      case "scale": {
        const compiled = compileSinglePropertyTrack<"scale">(rawTrack, diagnostics);
        if (compiled) pushIndexed(scaleByObject, compiled.targetObjectId, compiled, sourceOrder);
        break;
      }
      case "opacity": {
        const compiled = compileSinglePropertyTrack<"opacity">(rawTrack, diagnostics);
        if (compiled) pushIndexed(opacityByObject, compiled.targetObjectId, compiled, sourceOrder);
        break;
      }
    }
  }

  const objectTracks: CompiledSceneObjectTrack[] = [];
  const allCueTimes = new Set<number>();
  let durationMs = 0;

  for (const object of scene.objects) {
    const position = acceptNonConflictingTracks(positionByObject.get(object.id) ?? [], diagnostics);
    const scale = acceptNonConflictingTracks(scaleByObject.get(object.id) ?? [], diagnostics);
    const opacity = acceptNonConflictingTracks(opacityByObject.get(object.id) ?? [], diagnostics);

    if (position.length === 0 && scale.length === 0 && opacity.length === 0) {
      continue;
    }

    const objectCueSet = new Set<number>();
    for (const track of [...position, ...scale, ...opacity]) {
      if (track.endMs > durationMs) durationMs = track.endMs;
      for (const keyframe of track.keyframes) {
        objectCueSet.add(keyframe.atMs);
        allCueTimes.add(keyframe.atMs);
      }
    }

    objectTracks.push(
      Object.freeze({
        targetObjectId: object.id,
        position,
        scale,
        opacity,
        cueTimesMs: Object.freeze([...objectCueSet].sort((left, right) => left - right)),
      }),
    );
  }

  const frozenObjectTracks = Object.freeze(objectTracks);
  return {
    objectTracks: frozenObjectTracks,
    objectTrackByObjectId: freezeReadonlyMap(
      new Map(frozenObjectTracks.map((track) => [track.targetObjectId, track])),
    ),
    cueTimesMs: Object.freeze([...allCueTimes].sort((left, right) => left - right)),
    durationMs,
  };
}

function compileSinglePropertyTrack<P extends PortableSceneMotionProperty>(
  rawTrack: {
    readonly id: EmbeddedDataId;
    readonly targetObjectId: EmbeddedDataId;
    readonly property: P;
    readonly keyframes: readonly {
      readonly atMs: number;
      readonly easing?: PortableSceneMotionEasing | undefined;
      readonly value: PortableSceneMotionValueByProperty[NoInfer<P>];
    }[];
  },
  diagnostics: PortableSceneCompilationDiagnostic[],
): CompiledMotionPropertyTrack<P> | null {
  const indexed = rawTrack.keyframes
    .map((keyframe, sourceIndex) => ({ keyframe, sourceIndex }))
    .sort(
      (left, right) =>
        left.keyframe.atMs - right.keyframe.atMs || left.sourceIndex - right.sourceIndex,
    );

  const byTime = new Map<number, number[]>();
  for (const { keyframe, sourceIndex } of indexed) {
    const bucket = byTime.get(keyframe.atMs);
    if (bucket) bucket.push(sourceIndex);
    else byTime.set(keyframe.atMs, [sourceIndex]);
  }

  let hasDuplicateTime = false;
  for (const [atMs, keyframeIndexes] of byTime) {
    if (keyframeIndexes.length < 2) continue;
    hasDuplicateTime = true;
    diagnostics.push(
      Object.freeze({
        reason: "duplicate-keyframe-time" as const,
        trackId: rawTrack.id,
        targetObjectId: rawTrack.targetObjectId,
        property: rawTrack.property,
        atMs,
        keyframeIndexes: Object.freeze(keyframeIndexes),
      }),
    );
  }
  if (hasDuplicateTime) return null;

  const frames = indexed.map(({ keyframe }): CompiledMotionKeyframe<P> =>
    Object.freeze({
      atMs: keyframe.atMs,
      value: keyframe.value,
      easing: keyframe.easing ?? "linear",
    }),
  );
  const [first, ...rest] = frames;
  const last = frames.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error(`Validated portable scene motion track "${rawTrack.id}" has no keyframes.`);
  }
  const keyframes = Object.freeze<[CompiledMotionKeyframe<P>, ...CompiledMotionKeyframe<P>[]]>([
    first,
    ...rest,
  ]);

  return Object.freeze({
    id: rawTrack.id,
    targetObjectId: rawTrack.targetObjectId,
    property: rawTrack.property,
    startMs: first.atMs,
    endMs: last.atMs,
    keyframes,
  });
}

function acceptNonConflictingTracks<P extends PortableSceneMotionProperty>(
  candidates: readonly IndexedTrackCandidate<P>[],
  diagnostics: PortableSceneCompilationDiagnostic[],
): readonly CompiledMotionPropertyTrack<P>[] {
  if (candidates.length === 0) return Object.freeze([]);

  const sorted = [...candidates].sort(
    (left, right) =>
      left.track.startMs - right.track.startMs ||
      left.track.endMs - right.track.endMs ||
      left.sourceOrder - right.sourceOrder,
  );

  const accepted: CompiledMotionPropertyTrack<P>[] = [];
  let prior: CompiledMotionPropertyTrack<P> | null = null;

  for (const { track } of sorted) {
    if (prior !== null && track.startMs <= prior.endMs) {
      diagnostics.push(
        Object.freeze({
          reason: "conflicting-property-write" as const,
          targetObjectId: track.targetObjectId,
          property: track.property,
          earlierTrackId: prior.id,
          laterTrackId: track.id,
          overlapStartMs: track.startMs,
          overlapEndMs: Math.min(prior.endMs, track.endMs),
        }),
      );
      continue;
    }
    accepted.push(track);
    prior = track;
  }

  return Object.freeze(accepted);
}

function pushIndexed<P extends PortableSceneMotionProperty>(
  map: Map<EmbeddedDataId, IndexedTrackCandidate<P>[]>,
  objectId: EmbeddedDataId,
  track: CompiledMotionPropertyTrack<P>,
  sourceOrder: number,
): void {
  const bucket = map.get(objectId);
  const entry: IndexedTrackCandidate<P> = { track, sourceOrder };
  if (bucket) bucket.push(entry);
  else map.set(objectId, [entry]);
}
