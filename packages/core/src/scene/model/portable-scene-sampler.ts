import type {
  EmbeddedDataId,
  PortableSceneLearnerStateV1,
  PortableSceneMotionEasing,
  PortableSceneMotionOffsetV1,
  PortableSceneObjectKind,
  PortableSceneStateValueV1,
  PortableSceneVisibilityV1,
} from "@scaffold/contracts";
import { SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION } from "@scaffold/contracts";

import {
  comparePresentationPlaybackPositions,
  createPresentationPlaybackPosition,
  presentationActionStartPosition,
  type PresentationMotionMode,
  type PresentationPlaybackPosition,
} from "@/presentation/model";

import {
  freezeReadonlyMap,
  type CompiledMotionPropertyTrack,
  type CompiledPortableSceneProgram,
  type CompiledSceneObject,
  type CompiledSceneObjectTrack,
  type PortableSceneMotionValueByProperty,
} from "./compiled-portable-scene-program";

export interface PortableSceneLocalTransform {
  readonly position: Readonly<PortableSceneMotionOffsetV1>;
  readonly scale: number;
  readonly opacity: number;
}

export interface PortableSceneMotionSample {
  readonly sceneId: EmbeddedDataId;
  readonly position: PresentationPlaybackPosition;
  readonly motionMode: PresentationMotionMode;
  readonly localTransformByObjectId: ReadonlyMap<EmbeddedDataId, PortableSceneLocalTransform>;
  readonly composedTransformByObjectId: ReadonlyMap<EmbeddedDataId, PortableSceneLocalTransform>;
}

export interface PortableSceneObjectSnapshot {
  readonly id: EmbeddedDataId;
  readonly kind: PortableSceneObjectKind;
  readonly visibility: PortableSceneVisibilityV1;
  readonly effectiveVisibility: PortableSceneVisibilityV1;
  readonly emphasized: boolean;
  readonly focused: boolean;
  /** Scale applied to the authored stage coordinates before local object scaling. */
  readonly ancestorScale: number;
  readonly localTransform: PortableSceneLocalTransform;
  readonly composedTransform: PortableSceneLocalTransform;
}

export interface PortableSceneSnapshot {
  readonly sceneId: EmbeddedDataId;
  readonly position: PresentationPlaybackPosition;
  readonly motionMode: PresentationMotionMode;
  readonly completed: boolean;
  readonly focusedObjectId: EmbeddedDataId | null;
  readonly variables: Readonly<Record<string, PortableSceneStateValueV1>>;
  readonly objectsById: ReadonlyMap<EmbeddedDataId, PortableSceneObjectSnapshot>;
}

export interface ProjectPortableSceneOptions {
  readonly motionMode?: PresentationMotionMode;
}

const IDENTITY_OFFSET: Readonly<PortableSceneMotionOffsetV1> = Object.freeze({ x: 0, y: 0 });
const IDENTITY_TRANSFORM: PortableSceneLocalTransform = Object.freeze({
  position: IDENTITY_OFFSET,
  scale: 1,
  opacity: 1,
});

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Pure deterministic easing curve evaluator on [0, 1].
 */
export function evaluateMotionEasing(easing: PortableSceneMotionEasing, progress: number): number {
  const u = Math.min(1, Math.max(0, progress));
  switch (easing) {
    case "linear":
      return normalizeZero(u);
    case "ease-in":
      return normalizeZero(u * u * u);
    case "ease-out": {
      const inv = 1 - u;
      return normalizeZero(1 - inv * inv * inv);
    }
    case "ease-in-out": {
      if (u < 0.5) return normalizeZero(4 * u * u * u);
      const t = -2 * u + 2;
      return normalizeZero(1 - (t * t * t) / 2);
    }
  }
}

/**
 * Pure deterministic time sampler over the single Surface playback position.
 * Never mutates learner state, never triggers completion, and creates no timer.
 */
export function samplePortableSceneMotion(
  program: CompiledPortableSceneProgram,
  position: PresentationPlaybackPosition,
  motionMode: PresentationMotionMode = "normal",
): PortableSceneMotionSample {
  assertMotionMode(motionMode);
  const resolvedPosition = createPresentationPlaybackPosition(position.timeMs, position.side);

  const localMap = new Map<EmbeddedDataId, PortableSceneLocalTransform>();
  for (const object of program.objects) {
    const objectTrack = program.objectTrackByObjectId.get(object.id);
    localMap.set(
      object.id,
      objectTrack
        ? sampleObjectLocalTransform(objectTrack, resolvedPosition, motionMode)
        : IDENTITY_TRANSFORM,
    );
  }

  const composedMap = new Map<EmbeddedDataId, PortableSceneLocalTransform>();
  const resolveComposed = (objectId: EmbeddedDataId): PortableSceneLocalTransform => {
    const cached = composedMap.get(objectId);
    if (cached) return cached;

    const object = program.objectById.get(objectId);
    if (object === undefined) throw new Error(`Missing compiled scene object "${objectId}".`);
    const local = localMap.get(objectId) ?? IDENTITY_TRANSFORM;
    if (object.parentGroupId === null) {
      composedMap.set(objectId, local);
      return local;
    }

    const parent = resolveComposed(object.parentGroupId);
    const composed: PortableSceneLocalTransform = Object.freeze({
      position: Object.freeze({
        x: normalizeZero(parent.position.x + local.position.x * parent.scale),
        y: normalizeZero(parent.position.y + local.position.y * parent.scale),
      }),
      scale: normalizeZero(parent.scale * local.scale),
      opacity: normalizeZero(parent.opacity * local.opacity),
    });
    composedMap.set(objectId, composed);
    return composed;
  };

  for (const object of program.objects) {
    resolveComposed(object.id);
  }

  return Object.freeze({
    sceneId: program.sceneId,
    position: resolvedPosition,
    motionMode,
    localTransformByObjectId: freezeReadonlyMap(localMap),
    composedTransformByObjectId: freezeReadonlyMap(composedMap),
  });
}

/**
 * Projects a complete read-only scene snapshot by combining pure deterministic
 * motion sampling at `position` with durable `learnerState`.
 */
export function projectPortableSceneAt(
  program: CompiledPortableSceneProgram,
  learnerState: PortableSceneLearnerStateV1,
  position: PresentationPlaybackPosition,
  options: ProjectPortableSceneOptions = {},
): PortableSceneSnapshot {
  assertLearnerStateMatchesProgram(program, learnerState);
  const motionMode = options.motionMode ?? "normal";
  const motionSample = samplePortableSceneMotion(program, position, motionMode);
  const emphasizedSet = new Set<EmbeddedDataId>(learnerState.emphasizedObjectIds);

  const ownVisibilityById = new Map<EmbeddedDataId, PortableSceneVisibilityV1>();
  for (const object of program.objects) {
    ownVisibilityById.set(
      object.id,
      learnerState.visibilityOverrides[object.id] ?? object.initialVisibility,
    );
  }

  const readOwnVisibility = (objectId: EmbeddedDataId): PortableSceneVisibilityV1 => {
    const visibility = ownVisibilityById.get(objectId);
    if (visibility === undefined)
      throw new Error(`Missing visibility for scene object "${objectId}".`);
    return visibility;
  };
  const effectiveVisibilityById = new Map<EmbeddedDataId, PortableSceneVisibilityV1>();
  const resolveEffectiveVisibility = (object: CompiledSceneObject): PortableSceneVisibilityV1 => {
    const cached = effectiveVisibilityById.get(object.id);
    if (cached) return cached;
    const own = readOwnVisibility(object.id);
    if (own === "hidden" || object.parentGroupId === null) {
      effectiveVisibilityById.set(object.id, own);
      return own;
    }
    const parent = program.objectById.get(object.parentGroupId);
    if (parent === undefined)
      throw new Error(`Missing compiled scene parent "${object.parentGroupId}".`);
    const effective = resolveEffectiveVisibility(parent) === "hidden" ? "hidden" : own;
    effectiveVisibilityById.set(object.id, effective);
    return effective;
  };

  const objectsById = new Map<EmbeddedDataId, PortableSceneObjectSnapshot>();
  for (const object of program.objects) {
    const ancestorTransform =
      object.parentGroupId === null
        ? undefined
        : motionSample.composedTransformByObjectId.get(object.parentGroupId);
    if (object.parentGroupId !== null && ancestorTransform === undefined) {
      throw new Error(`Missing composed scene transform for parent "${object.parentGroupId}".`);
    }
    objectsById.set(
      object.id,
      Object.freeze({
        id: object.id,
        kind: object.kind,
        visibility: readOwnVisibility(object.id),
        effectiveVisibility: resolveEffectiveVisibility(object),
        emphasized: emphasizedSet.has(object.id),
        focused: learnerState.focusedObjectId === object.id,
        ancestorScale: ancestorTransform === undefined ? 1 : ancestorTransform.scale,
        localTransform: motionSample.localTransformByObjectId.get(object.id) ?? IDENTITY_TRANSFORM,
        composedTransform:
          motionSample.composedTransformByObjectId.get(object.id) ?? IDENTITY_TRANSFORM,
      }),
    );
  }

  const variablesCopy: Record<string, PortableSceneStateValueV1> = {};
  for (const variable of program.stateVariables) {
    variablesCopy[variable.id] = learnerState.variables[variable.id] ?? variable.initialValue;
  }

  return Object.freeze({
    sceneId: program.sceneId,
    position: motionSample.position,
    motionMode: motionSample.motionMode,
    completed: learnerState.completed,
    focusedObjectId: learnerState.focusedObjectId,
    variables: Object.freeze(variablesCopy),
    objectsById: freezeReadonlyMap(objectsById),
  });
}

function sampleObjectLocalTransform(
  objectTrack: CompiledSceneObjectTrack,
  position: PresentationPlaybackPosition,
  motionMode: PresentationMotionMode,
): PortableSceneLocalTransform {
  const sampledPosition = samplePropertyTracks(
    objectTrack.position,
    IDENTITY_OFFSET,
    position,
    motionMode,
    interpolateOffset,
  );
  const sampledScale = samplePropertyTracks(
    objectTrack.scale,
    1,
    position,
    motionMode,
    interpolateNumber,
  );
  const sampledOpacity = samplePropertyTracks(
    objectTrack.opacity,
    1,
    position,
    motionMode,
    interpolateNumber,
  );

  return Object.freeze({
    position: sampledPosition,
    scale: sampledScale,
    opacity: sampledOpacity,
  });
}

function samplePropertyTracks<P extends keyof PortableSceneMotionValueByProperty>(
  tracks: readonly CompiledMotionPropertyTrack<P>[],
  baseValue: PortableSceneMotionValueByProperty[NoInfer<P>],
  position: PresentationPlaybackPosition,
  motionMode: PresentationMotionMode,
  interpolate: (
    from: PortableSceneMotionValueByProperty[NoInfer<P>],
    to: PortableSceneMotionValueByProperty[NoInfer<P>],
    easedProgress: number,
  ) => PortableSceneMotionValueByProperty[NoInfer<P>],
): PortableSceneMotionValueByProperty[P] {
  let currentValue = baseValue;
  for (const track of tracks) {
    if (
      comparePresentationPlaybackPositions(
        presentationActionStartPosition(track.startMs),
        position,
      ) > 0
    ) {
      break;
    }

    const keyframes = track.keyframes;
    if (keyframes.length === 1) {
      currentValue = keyframes[0].value;
      continue;
    }

    const last = keyframes.at(-1);
    if (last === undefined) throw new Error(`Missing last keyframe for scene track "${track.id}".`);
    if (position.timeMs >= last.atMs) {
      currentValue = last.value;
      continue;
    }

    for (let index = 0; index < keyframes.length - 1; index += 1) {
      const startFrame = keyframes[index];
      const endFrame = keyframes[index + 1];
      if (endFrame === undefined)
        throw new Error(`Missing keyframe at index ${index + 1} for scene track "${track.id}".`);
      if (position.timeMs < endFrame.atMs) {
        if (motionMode === "reduced-motion") {
          currentValue = endFrame.value;
          break;
        }
        if (startFrame === undefined)
          throw new Error(`Missing keyframe at index ${index} for scene track "${track.id}".`);
        const spanMs = endFrame.atMs - startFrame.atMs;
        const progress = spanMs > 0 ? (position.timeMs - startFrame.atMs) / spanMs : 1;
        const eased = evaluateMotionEasing(startFrame.easing, progress);
        currentValue = interpolate(startFrame.value, endFrame.value, eased);
        break;
      }
    }
    break;
  }

  return currentValue;
}

function interpolateNumber(from: number, to: number, eased: number): number {
  return normalizeZero(from + (to - from) * eased);
}

function interpolateOffset(
  from: Readonly<PortableSceneMotionOffsetV1>,
  to: Readonly<PortableSceneMotionOffsetV1>,
  eased: number,
): Readonly<PortableSceneMotionOffsetV1> {
  return Object.freeze({
    x: interpolateNumber(from.x, to.x, eased),
    y: interpolateNumber(from.y, to.y, eased),
  });
}

function assertMotionMode(mode: PresentationMotionMode): void {
  if (mode !== "normal" && mode !== "reduced-motion") {
    throw new Error(`Invalid scene motionMode "${String(mode)}".`);
  }
}

export function assertLearnerStateMatchesProgram(
  program: CompiledPortableSceneProgram,
  learnerState: PortableSceneLearnerStateV1,
): void {
  if (learnerState.schemaVersion !== SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION) {
    throw new Error(
      `PortableSceneLearnerState schemaVersion mismatch: expected ${String(SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION)}, received ${String(learnerState.schemaVersion)}.`,
    );
  }
  if (learnerState.sceneId !== program.sceneId) {
    throw new Error(
      `PortableSceneLearnerState sceneId "${learnerState.sceneId}" does not match compiled scene "${program.sceneId}".`,
    );
  }
  const stateVariableById: ReadonlyMap<string, unknown> = program.stateVariableById;
  const objectById: ReadonlyMap<string, unknown> = program.objectById;
  for (const variableId of Object.keys(learnerState.variables)) {
    if (!stateVariableById.has(variableId)) {
      throw new Error(
        `PortableSceneLearnerState variable "${variableId}" is not in compiled scene "${program.sceneId}".`,
      );
    }
  }
  for (const objectId of Object.keys(learnerState.visibilityOverrides)) {
    if (!objectById.has(objectId)) {
      throw new Error(
        `PortableSceneLearnerState visibilityOverride "${objectId}" is not in compiled scene "${program.sceneId}".`,
      );
    }
  }
  for (const objectId of learnerState.emphasizedObjectIds) {
    if (!program.objectById.has(objectId)) {
      throw new Error(
        `PortableSceneLearnerState emphasizedObjectId "${objectId}" is not in compiled scene "${program.sceneId}".`,
      );
    }
  }
  if (learnerState.focusedObjectId !== null) {
    const focused = program.objectById.get(learnerState.focusedObjectId);
    if (!focused) {
      throw new Error(
        `PortableSceneLearnerState focusedObjectId "${learnerState.focusedObjectId}" is not in compiled scene "${program.sceneId}".`,
      );
    }
    if (focused.decorative) {
      throw new Error(
        `PortableSceneLearnerState focusedObjectId "${learnerState.focusedObjectId}" cannot target decorative object.`,
      );
    }
  }
}
