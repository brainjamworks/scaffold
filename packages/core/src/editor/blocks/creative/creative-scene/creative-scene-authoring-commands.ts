import {
  PortableSceneV1Schema,
  formatPortableSceneDiagnostic,
  validatePortableScene,
  type EmbeddedDataId,
  type PortableSceneActionV1,
  type PortableSceneDiagnostic,
  type PortableSceneHotspotObjectV1,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneObjectV1,
  type PortableScenePathCommandV1,
  type PortableSceneStageV1,
  type PortableSceneTriggerEventKind,
  type PortableSceneTriggerV1,
  type PortableSceneV1,
  type PortableSceneValidationResult,
  type PortableSceneVisibilityV1,
} from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";

import { updateNodeSettingsChecked } from "@/document/model/commands/settings";
import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { createEmbeddedDataId } from "@/document/model/identity/stable-ids";

import { CREATIVE_SCENE_NODE } from "./content";

export const CREATIVE_SCENE_MIN_OBJECT_EXTENT = 24;
export const CREATIVE_SCENE_KEYBOARD_NUDGE_STEP = 8;
export const CREATIVE_SCENE_KEYBOARD_NUDGE_LARGE_STEP = 24;
export const CREATIVE_SCENE_KEYBOARD_NUDGE_FINE_STEP = 1;

export interface CreativeSceneStageBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type CreativeSceneRevealMode = "show" | "hide" | "toggle";

export interface CreativeSceneTriggerSummary {
  readonly triggerId: EmbeddedDataId;
  readonly sourceObjectId: EmbeddedDataId;
  readonly eventKind: PortableSceneTriggerEventKind;
  readonly revealActionIndex: number | null;
  readonly revealTargetId: EmbeddedDataId | null;
  readonly revealMode: CreativeSceneRevealMode;
  readonly announceActionIndex: number | null;
  readonly announceMessage: string;
}

export type CreativeSceneCommitResult =
  | {
      readonly ok: true;
      readonly scene: PortableSceneV1;
      readonly changed?: boolean | undefined;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly diagnostics?: readonly PortableSceneDiagnostic[] | undefined;
    };

function areJsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!areJsonValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const entriesA: [string, unknown][] = Object.entries(a);
  const valuesB = new Map<string, unknown>(Object.entries(b));
  if (entriesA.length !== valuesB.size) return false;
  for (const [key, value] of entriesA) {
    if (!valuesB.has(key) || !areJsonValuesEqual(value, valuesB.get(key))) return false;
  }
  return true;
}

export function isCreativeSceneTriggerSourceSupported(
  object: PortableSceneObjectV1,
): object is PortableSceneHotspotObjectV1 {
  return object.kind === "hotspot";
}

export function roundStageCoord(value: number): number {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function getPathCommandsBounds(
  commands: readonly PortableScenePathCommandV1[],
): CreativeSceneStageBounds | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const command of commands) {
    switch (command.kind) {
      case "move-to":
      case "line-to":
        include(command.x, command.y);
        break;
      case "quadratic-to":
        include(command.cx, command.cy);
        include(command.x, command.y);
        break;
      case "cubic-to":
        include(command.cx1, command.cy1);
        include(command.cx2, command.cy2);
        include(command.x, command.y);
        break;
      case "close":
        break;
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    x: roundStageCoord(minX),
    y: roundStageCoord(minY),
    width: roundStageCoord(Math.max(0, maxX - minX)),
    height: roundStageCoord(Math.max(0, maxY - minY)),
  };
}

export function getSceneObjectBounds(
  object: PortableSceneObjectV1,
): CreativeSceneStageBounds | null {
  switch (object.kind) {
    case "content":
    case "media":
      return {
        x: roundStageCoord(object.bounds.x),
        y: roundStageCoord(object.bounds.y),
        width: roundStageCoord(object.bounds.width),
        height: roundStageCoord(object.bounds.height),
      };
    case "hotspot": {
      switch (object.geometry.kind) {
        case "rect":
          return {
            x: roundStageCoord(object.geometry.bounds.x),
            y: roundStageCoord(object.geometry.bounds.y),
            width: roundStageCoord(object.geometry.bounds.width),
            height: roundStageCoord(object.geometry.bounds.height),
          };
        case "ellipse":
          return {
            x: roundStageCoord(object.geometry.cx - object.geometry.rx),
            y: roundStageCoord(object.geometry.cy - object.geometry.ry),
            width: roundStageCoord(object.geometry.rx * 2),
            height: roundStageCoord(object.geometry.ry * 2),
          };
        case "polygon": {
          let minX = Number.POSITIVE_INFINITY;
          let minY = Number.POSITIVE_INFINITY;
          let maxX = Number.NEGATIVE_INFINITY;
          let maxY = Number.NEGATIVE_INFINITY;
          for (const point of object.geometry.points) {
            if (point.x < minX) minX = point.x;
            if (point.y < minY) minY = point.y;
            if (point.x > maxX) maxX = point.x;
            if (point.y > maxY) maxY = point.y;
          }
          return {
            x: roundStageCoord(minX),
            y: roundStageCoord(minY),
            width: roundStageCoord(Math.max(1, maxX - minX)),
            height: roundStageCoord(Math.max(1, maxY - minY)),
          };
        }
      }
    }
    case "path":
      return getPathCommandsBounds(object.commands);
    case "group":
      return null;
  }
}

export function isSceneObjectMovable(object: PortableSceneObjectV1): boolean {
  return object.kind !== "group";
}

export function isSceneObjectResizable(object: PortableSceneObjectV1): boolean {
  return object.kind === "content" || object.kind === "media" || object.kind === "hotspot";
}

export function getSceneObjectDisplayLabel(object: PortableSceneObjectV1, index: number): string {
  if (
    "accessibleName" in object &&
    object.accessibleName &&
    object.accessibleName.trim().length > 0
  ) {
    return object.accessibleName.trim();
  }
  if (object.kind === "media" && object.mediaType === "image" && object.alt?.trim()) {
    return object.alt.trim();
  }
  switch (object.kind) {
    case "content":
      return `Content ${index + 1}`;
    case "hotspot":
      return `Hotspot ${index + 1}`;
    case "media":
      return object.mediaType === "image" ? `Image ${index + 1}` : `Audio ${index + 1}`;
    case "path":
      return `Connector path ${index + 1}`;
    case "group":
      return `Group ${index + 1}`;
  }
}

export function getSceneObjectKindLabel(object: PortableSceneObjectV1): string {
  switch (object.kind) {
    case "content":
      return object.presentation === "banner"
        ? "Banner"
        : object.presentation === "label"
          ? "Label"
          : object.presentation === "callout"
            ? "Callout"
            : "Card";
    case "hotspot":
      return "Hotspot";
    case "media":
      return object.mediaType === "image" ? "Image" : "Audio";
    case "path":
      return "Path";
    case "group":
      return "Group";
  }
}

export function clampMovedStageBounds(
  bounds: CreativeSceneStageBounds,
  deltaX: number,
  deltaY: number,
  stage: PortableSceneStageV1,
): CreativeSceneStageBounds {
  const maxX = Math.max(0, stage.width - bounds.width);
  const maxY = Math.max(0, stage.height - bounds.height);
  return {
    x: roundStageCoord(clamp(bounds.x + deltaX, 0, maxX)),
    y: roundStageCoord(clamp(bounds.y + deltaY, 0, maxY)),
    width: roundStageCoord(bounds.width),
    height: roundStageCoord(bounds.height),
  };
}

export function clampResizedStageBounds(
  bounds: CreativeSceneStageBounds,
  deltaWidth: number,
  deltaHeight: number,
  stage: PortableSceneStageV1,
  minExtent = CREATIVE_SCENE_MIN_OBJECT_EXTENT,
): CreativeSceneStageBounds {
  const maxWidth = Math.max(1, stage.width - bounds.x);
  const maxHeight = Math.max(1, stage.height - bounds.y);
  const effectiveMinWidth = Math.min(minExtent, maxWidth);
  const effectiveMinHeight = Math.min(minExtent, maxHeight);

  return {
    x: roundStageCoord(bounds.x),
    y: roundStageCoord(bounds.y),
    width: roundStageCoord(clamp(bounds.width + deltaWidth, effectiveMinWidth, maxWidth)),
    height: roundStageCoord(clamp(bounds.height + deltaHeight, effectiveMinHeight, maxHeight)),
  };
}

function applyBoundsToObject(
  object: PortableSceneObjectV1,
  nextBounds: CreativeSceneStageBounds,
): PortableSceneObjectV1 {
  const currentBounds = getSceneObjectBounds(object);
  if (!currentBounds) return object;

  switch (object.kind) {
    case "content":
    case "media":
      return {
        ...object,
        bounds: {
          x: roundStageCoord(nextBounds.x),
          y: roundStageCoord(nextBounds.y),
          width: roundStageCoord(nextBounds.width),
          height: roundStageCoord(nextBounds.height),
        },
      };
    case "hotspot": {
      switch (object.geometry.kind) {
        case "rect":
          return {
            ...object,
            geometry: {
              kind: "rect",
              bounds: {
                x: roundStageCoord(nextBounds.x),
                y: roundStageCoord(nextBounds.y),
                width: roundStageCoord(nextBounds.width),
                height: roundStageCoord(nextBounds.height),
              },
            },
          };
        case "ellipse": {
          const rx = roundStageCoord(nextBounds.width / 2);
          const ry = roundStageCoord(nextBounds.height / 2);
          return {
            ...object,
            geometry: {
              kind: "ellipse",
              cx: roundStageCoord(nextBounds.x + rx),
              cy: roundStageCoord(nextBounds.y + ry),
              rx,
              ry,
            },
          };
        }
        case "polygon": {
          const scaleX = currentBounds.width > 0 ? nextBounds.width / currentBounds.width : 1;
          const scaleY = currentBounds.height > 0 ? nextBounds.height / currentBounds.height : 1;
          return {
            ...object,
            geometry: {
              kind: "polygon",
              points: object.geometry.points.map((point) => ({
                x: roundStageCoord(nextBounds.x + (point.x - currentBounds.x) * scaleX),
                y: roundStageCoord(nextBounds.y + (point.y - currentBounds.y) * scaleY),
              })),
            },
          };
        }
      }
    }
    case "path": {
      const dx = nextBounds.x - currentBounds.x;
      const dy = nextBounds.y - currentBounds.y;
      return {
        ...object,
        commands: object.commands.map((command): PortableScenePathCommandV1 => {
          switch (command.kind) {
            case "move-to":
            case "line-to":
              return {
                ...command,
                x: roundStageCoord(command.x + dx),
                y: roundStageCoord(command.y + dy),
              };
            case "quadratic-to":
              return {
                ...command,
                cx: roundStageCoord(command.cx + dx),
                cy: roundStageCoord(command.cy + dy),
                x: roundStageCoord(command.x + dx),
                y: roundStageCoord(command.y + dy),
              };
            case "cubic-to":
              return {
                ...command,
                cx1: roundStageCoord(command.cx1 + dx),
                cy1: roundStageCoord(command.cy1 + dy),
                cx2: roundStageCoord(command.cx2 + dx),
                cy2: roundStageCoord(command.cy2 + dy),
                x: roundStageCoord(command.x + dx),
                y: roundStageCoord(command.y + dy),
              };
            case "close":
              return command;
          }
        }),
      };
    }
    case "group":
      return object;
  }
}

function orphanObjectDiagnostic(
  objectId: EmbeddedDataId,
  referencedBy: string,
): PortableSceneValidationResult<PortableSceneV1> {
  return {
    ok: false,
    diagnostics: [
      {
        code: "orphan-target",
        path: ["objects"],
        targetKind: "object",
        targetId: objectId,
        referencedBy,
      },
    ],
  };
}

export function setCreativeSceneObjectBounds(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  patch: {
    readonly x?: number | undefined;
    readonly y?: number | undefined;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
  },
  options: { readonly clampToStage?: boolean | undefined } = {},
): PortableSceneValidationResult<PortableSceneV1> {
  const index = scene.objects.findIndex((obj) => obj.id === objectId);
  const target = scene.objects[index];
  if (!target) {
    return orphanObjectDiagnostic(objectId, "creative-scene-bounds-edit");
  }
  const currentBounds = getSceneObjectBounds(target);
  if (!currentBounds) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", index],
          expected: "positioned scene object",
          detail: "Groups do not have direct stage position or size.",
        },
      ],
    };
  }

  const resizing = patch.width !== undefined || patch.height !== undefined;
  if (resizing && !isSceneObjectResizable(target)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", index],
          expected: "resizable scene object",
          detail: "This object cannot be resized directly.",
        },
      ],
    };
  }

  const candidateX = patch.x ?? currentBounds.x;
  const candidateY = patch.y ?? currentBounds.y;
  const candidateWidth = patch.width ?? currentBounds.width;
  const candidateHeight = patch.height ?? currentBounds.height;

  if (
    !Number.isFinite(candidateX) ||
    !Number.isFinite(candidateY) ||
    !Number.isFinite(candidateWidth) ||
    !Number.isFinite(candidateHeight)
  ) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", index, "bounds"],
          expected: "finite stage coordinates",
          detail: "Position and size values must be valid numbers.",
        },
      ],
    };
  }

  let nextBounds: CreativeSceneStageBounds = {
    x: roundStageCoord(candidateX),
    y: roundStageCoord(candidateY),
    width: roundStageCoord(candidateWidth),
    height: roundStageCoord(candidateHeight),
  };

  if (options.clampToStage) {
    const moved = clampMovedStageBounds(
      currentBounds,
      nextBounds.x - currentBounds.x,
      nextBounds.y - currentBounds.y,
      scene.stage,
    );
    nextBounds = resizing
      ? clampResizedStageBounds(
          moved,
          nextBounds.width - moved.width,
          nextBounds.height - moved.height,
          scene.stage,
        )
      : moved;
  }

  const nextObjects = scene.objects.map((object, idx) =>
    idx === index ? applyBoundsToObject(object, nextBounds) : object,
  );

  return validatePortableScene({
    ...scene,
    objects: nextObjects,
  });
}

export function moveCreativeSceneObjectBy(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  delta: { readonly x: number; readonly y: number },
): PortableSceneValidationResult<PortableSceneV1> {
  const target = scene.objects.find((obj) => obj.id === objectId);
  if (!target) {
    return orphanObjectDiagnostic(objectId, "creative-scene-move");
  }
  const currentBounds = getSceneObjectBounds(target);
  if (!currentBounds) {
    return setCreativeSceneObjectBounds(scene, objectId, {});
  }
  const nextBounds = clampMovedStageBounds(currentBounds, delta.x, delta.y, scene.stage);
  return setCreativeSceneObjectBounds(scene, objectId, { x: nextBounds.x, y: nextBounds.y });
}

export function resizeCreativeSceneObjectBy(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  delta: { readonly width: number; readonly height: number },
): PortableSceneValidationResult<PortableSceneV1> {
  const target = scene.objects.find((obj) => obj.id === objectId);
  if (!target) {
    return orphanObjectDiagnostic(objectId, "creative-scene-resize");
  }
  const currentBounds = getSceneObjectBounds(target);
  if (!currentBounds) {
    return setCreativeSceneObjectBounds(scene, objectId, {});
  }
  const nextBounds = clampResizedStageBounds(currentBounds, delta.width, delta.height, scene.stage);
  return setCreativeSceneObjectBounds(scene, objectId, {
    width: nextBounds.width,
    height: nextBounds.height,
  });
}

export function reorderCreativeSceneObjectLayer(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  direction: "forward" | "backward",
): PortableSceneValidationResult<PortableSceneV1> {
  const index = scene.objects.findIndex((obj) => obj.id === objectId);
  const moved = scene.objects[index];
  if (!moved) {
    return orphanObjectDiagnostic(objectId, "creative-scene-layer-reorder");
  }
  const targetIndex = direction === "forward" ? index + 1 : index - 1;
  if (targetIndex < 0 || targetIndex >= scene.objects.length) {
    return validatePortableScene(scene);
  }

  const nextObjects = [...scene.objects];
  nextObjects.splice(index, 1);
  nextObjects.splice(targetIndex, 0, moved);

  return validatePortableScene({
    ...scene,
    objects: nextObjects,
  });
}

export function reorderCreativeSceneReadingOrder(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  direction: "earlier" | "later",
): PortableSceneValidationResult<PortableSceneV1> {
  const objectExists = scene.objects.some((obj) => obj.id === objectId);
  if (!objectExists) {
    return orphanObjectDiagnostic(objectId, "creative-scene-reading-order");
  }

  const index = scene.readingOrder.indexOf(objectId);
  if (index === -1) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["readingOrder"],
          expected: "non-decorative object in readingOrder",
          detail: "Decorative objects are not part of learner reading order.",
        },
      ],
    };
  }

  const targetIndex = direction === "earlier" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= scene.readingOrder.length) {
    return validatePortableScene(scene);
  }

  const nextReadingOrder = [...scene.readingOrder];
  nextReadingOrder.splice(index, 1);
  nextReadingOrder.splice(targetIndex, 0, objectId);

  return validatePortableScene({
    ...scene,
    readingOrder: nextReadingOrder,
  });
}

export function updateCreativeSceneHotspotDetails(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  patch: {
    readonly accessibleName?: string | undefined;
    readonly badgeText?: string | undefined;
    readonly accessibleHint?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  const index = scene.objects.findIndex((obj) => obj.id === objectId);
  const target = scene.objects[index];
  if (!target) {
    return orphanObjectDiagnostic(objectId, "creative-scene-hotspot-edit");
  }
  if (target.kind !== "hotspot") {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", index],
          expected: "hotspot object",
          detail: "Selected object is not a hotspot.",
        },
      ],
    };
  }

  const nextBadge =
    patch.badgeText === undefined ? target.badgeText : patch.badgeText.trim() || undefined;
  const nextHint =
    patch.accessibleHint === undefined
      ? target.accessibleHint
      : patch.accessibleHint.trim() || undefined;

  const { badgeText: _oldBadge, accessibleHint: _oldHint, ...rest } = target;
  const updatedHotspot: PortableSceneHotspotObjectV1 = {
    ...rest,
    ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
    ...(nextBadge !== undefined ? { badgeText: nextBadge } : {}),
    ...(nextHint !== undefined ? { accessibleHint: nextHint } : {}),
  };

  return validatePortableScene({
    ...scene,
    objects: scene.objects.map((obj, idx) => (idx === index ? updatedHotspot : obj)),
  });
}

export function updateCreativeSceneImageFit(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  fit: PortableSceneImageMediaObjectV1["fit"],
): PortableSceneValidationResult<PortableSceneV1> {
  const index = scene.objects.findIndex((obj) => obj.id === objectId);
  const target = scene.objects[index];
  if (!target) {
    return orphanObjectDiagnostic(objectId, "creative-scene-image-fit");
  }
  if (target.kind !== "media" || target.mediaType !== "image") {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", index],
          expected: "image media object",
          detail: "Image fit can only be edited on an image object.",
        },
      ],
    };
  }

  return validatePortableScene({
    ...scene,
    objects: scene.objects.map((obj, idx) =>
      idx === index && obj.kind === "media" && obj.mediaType === "image" ? { ...obj, fit } : obj,
    ),
  });
}

export function updateCreativeSceneObjectInitialVisibility(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  initialVisibility: PortableSceneVisibilityV1,
): PortableSceneValidationResult<PortableSceneV1> {
  const index = scene.objects.findIndex((obj) => obj.id === objectId);
  if (index === -1) {
    return orphanObjectDiagnostic(objectId, "creative-scene-visibility");
  }
  return validatePortableScene({
    ...scene,
    objects: scene.objects.map((obj, idx) => (idx === index ? { ...obj, initialVisibility } : obj)),
  });
}

export function inspectCreativeSceneTriggerReveal(
  trigger: PortableSceneTriggerV1,
): CreativeSceneTriggerSummary {
  let revealActionIndex: number | null = null;
  let revealTargetId: EmbeddedDataId | null = null;
  let revealMode: CreativeSceneRevealMode = "show";
  let announceActionIndex: number | null = null;
  let announceMessage = "";

  for (const [index, action] of trigger.actions.entries()) {
    if (revealActionIndex === null) {
      if (action.kind === "set-visibility") {
        revealActionIndex = index;
        revealTargetId = action.targetObjectId;
        revealMode = action.visibility === "hidden" ? "hide" : "show";
      } else if (action.kind === "toggle-visibility") {
        revealActionIndex = index;
        revealTargetId = action.targetObjectId;
        revealMode = "toggle";
      }
    }
    if (announceActionIndex === null && action.kind === "announce") {
      announceActionIndex = index;
      announceMessage = action.message;
    }
  }

  return {
    triggerId: trigger.id,
    sourceObjectId: trigger.when.sourceObjectId,
    eventKind: trigger.when.kind,
    revealActionIndex,
    revealTargetId,
    revealMode,
    announceActionIndex,
    announceMessage,
  };
}

export function findTriggersForObject(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
): {
  readonly owned: readonly PortableSceneTriggerV1[];
  readonly targeting: readonly PortableSceneTriggerV1[];
} {
  const owned: PortableSceneTriggerV1[] = [];
  const targeting: PortableSceneTriggerV1[] = [];

  for (const trigger of scene.triggers) {
    if (trigger.when.sourceObjectId === objectId) {
      owned.push(trigger);
      continue;
    }
    const summary = inspectCreativeSceneTriggerReveal(trigger);
    if (summary.revealTargetId === objectId) {
      targeting.push(trigger);
    }
  }

  return { owned, targeting };
}

function buildRevealAction(
  targetObjectId: EmbeddedDataId,
  mode: CreativeSceneRevealMode,
): PortableSceneActionV1 {
  if (mode === "toggle") {
    return { kind: "toggle-visibility", targetObjectId };
  }
  return {
    kind: "set-visibility",
    targetObjectId,
    visibility: mode === "hide" ? "hidden" : "visible",
  };
}

export function updateCreativeSceneTrigger(
  scene: PortableSceneV1,
  triggerId: EmbeddedDataId,
  patch: {
    readonly eventKind?: PortableSceneTriggerEventKind | undefined;
    readonly revealTargetId?: EmbeddedDataId | undefined;
    readonly revealMode?: CreativeSceneRevealMode | undefined;
    readonly announceMessage?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  const triggerIndex = scene.triggers.findIndex((trigger) => trigger.id === triggerId);
  const existingTrigger = scene.triggers[triggerIndex];
  if (!existingTrigger) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "orphan-target",
          path: ["triggers"],
          targetKind: "object",
          targetId: triggerId,
          referencedBy: "creative-scene-trigger-edit",
        },
      ],
    };
  }

  const sourceObject = scene.objects.find((obj) => obj.id === existingTrigger.when.sourceObjectId);
  if (!sourceObject || !isCreativeSceneTriggerSourceSupported(sourceObject)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["triggers", triggerIndex, "when", "sourceObjectId"],
          expected: "hotspot trigger source",
          detail:
            "Only hotspots currently support learner activation, inspect, and focus triggers. Existing non-hotspot trigger data is preserved as read-only.",
        },
      ],
    };
  }

  const summary = inspectCreativeSceneTriggerReveal(existingTrigger);

  const nextTargetId = patch.revealTargetId ?? summary.revealTargetId;
  const targetObject =
    nextTargetId !== null ? scene.objects.find((obj) => obj.id === nextTargetId) : undefined;

  if (patch.revealTargetId !== undefined && !targetObject) {
    return orphanObjectDiagnostic(patch.revealTargetId, "creative-scene-trigger-target-edit");
  }

  const nextRevealMode = patch.revealMode ?? summary.revealMode;
  const targetChanged =
    patch.revealTargetId !== undefined &&
    summary.revealTargetId !== null &&
    patch.revealTargetId !== summary.revealTargetId;
  const nextTargetIsDecorative =
    targetObject !== undefined && "decorative" in targetObject && targetObject.decorative;
  const shouldDropPairedFocus =
    nextRevealMode === "hide" ||
    nextRevealMode === "toggle" ||
    (targetChanged && nextTargetIsDecorative);

  const isPairedFocusTarget = (focusTargetId: EmbeddedDataId): boolean =>
    (summary.revealTargetId !== null && focusTargetId === summary.revealTargetId) ||
    (nextTargetId !== null && focusTargetId === nextTargetId);

  let indexedActions = existingTrigger.actions.map((action, index) => {
    if (
      summary.revealActionIndex !== null &&
      index === summary.revealActionIndex &&
      nextTargetId !== null &&
      (patch.revealTargetId !== undefined || patch.revealMode !== undefined)
    ) {
      return { origIndex: index, action: buildRevealAction(nextTargetId, nextRevealMode) };
    }

    if (targetChanged && nextTargetId !== null) {
      if (action.kind === "emphasize" && action.targetObjectId === summary.revealTargetId) {
        return { origIndex: index, action: { ...action, targetObjectId: nextTargetId } };
      }
      if (
        action.kind === "focus" &&
        action.targetObjectId === summary.revealTargetId &&
        !shouldDropPairedFocus
      ) {
        return { origIndex: index, action: { ...action, targetObjectId: nextTargetId } };
      }
    }

    if (
      summary.announceActionIndex !== null &&
      index === summary.announceActionIndex &&
      patch.announceMessage !== undefined &&
      action.kind === "announce"
    ) {
      return {
        origIndex: index,
        action: {
          ...action,
          message: patch.announceMessage,
        },
      };
    }

    return { origIndex: index, action };
  });

  if (shouldDropPairedFocus) {
    indexedActions = indexedActions.filter(
      ({ action }) => !(action.kind === "focus" && isPairedFocusTarget(action.targetObjectId)),
    );
  }

  const appendedActions: PortableSceneActionV1[] = [];

  if (
    summary.revealActionIndex === null &&
    nextTargetId !== null &&
    (patch.revealTargetId !== undefined || patch.revealMode !== undefined)
  ) {
    appendedActions.push(buildRevealAction(nextTargetId, nextRevealMode));
  }

  if (patch.announceMessage !== undefined && summary.announceActionIndex === null) {
    const trimmed = patch.announceMessage.trim();
    if (trimmed.length > 0) {
      appendedActions.push({ kind: "announce", message: trimmed, politeness: "polite" });
    }
  } else if (
    patch.announceMessage !== undefined &&
    summary.announceActionIndex !== null &&
    patch.announceMessage.trim().length === 0 &&
    indexedActions.length + appendedActions.length > 1
  ) {
    indexedActions = indexedActions.filter(
      (entry) => entry.origIndex !== summary.announceActionIndex,
    );
  }

  const nextActions: PortableSceneActionV1[] = [
    ...indexedActions.map((entry) => entry.action),
    ...appendedActions,
  ];

  const nextTrigger: PortableSceneTriggerV1 = {
    ...existingTrigger,
    when: {
      ...existingTrigger.when,
      ...(patch.eventKind !== undefined ? { kind: patch.eventKind } : {}),
    },
    actions: nextActions,
  };

  return validatePortableScene({
    ...scene,
    triggers: scene.triggers.map((trigger, idx) => (idx === triggerIndex ? nextTrigger : trigger)),
  });
}

export function createCreativeSceneRevealTrigger(
  scene: PortableSceneV1,
  input: {
    readonly sourceObjectId: EmbeddedDataId;
    readonly targetObjectId: EmbeddedDataId;
    readonly eventKind?: PortableSceneTriggerEventKind | undefined;
    readonly revealMode?: CreativeSceneRevealMode | undefined;
    readonly announceMessage?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  const sourceObject = scene.objects.find((obj) => obj.id === input.sourceObjectId);
  if (!sourceObject) {
    return orphanObjectDiagnostic(input.sourceObjectId, "creative-scene-trigger-create-source");
  }
  if (!isCreativeSceneTriggerSourceSupported(sourceObject)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["triggers"],
          expected: "hotspot trigger source",
          detail:
            "Only hotspots currently support learner reveal triggers (activate, inspect, and focus).",
        },
      ],
    };
  }
  const targetObject = scene.objects.find((obj) => obj.id === input.targetObjectId);
  if (!targetObject) {
    return orphanObjectDiagnostic(input.targetObjectId, "creative-scene-trigger-create-target");
  }

  const revealMode = input.revealMode ?? "show";
  const actions: PortableSceneActionV1[] = [buildRevealAction(input.targetObjectId, revealMode)];
  const isTargetDecorative = "decorative" in targetObject && targetObject.decorative;
  if (revealMode === "show" && !isTargetDecorative) {
    actions.push({ kind: "focus", targetObjectId: input.targetObjectId });
  }
  if (input.announceMessage && input.announceMessage.trim().length > 0) {
    actions.push({
      kind: "announce",
      message: input.announceMessage.trim(),
      politeness: "polite",
    });
  }

  const nextTrigger: PortableSceneTriggerV1 = {
    id: createEmbeddedDataId(),
    when: {
      kind: input.eventKind ?? "activate",
      sourceObjectId: input.sourceObjectId,
    },
    conditions: [],
    actions,
  };

  const nextReadingOrder =
    !("decorative" in sourceObject && sourceObject.decorative) &&
    !scene.readingOrder.includes(input.sourceObjectId)
      ? [...scene.readingOrder, input.sourceObjectId]
      : scene.readingOrder;

  return validatePortableScene({
    ...scene,
    readingOrder: nextReadingOrder,
    triggers: [...scene.triggers, nextTrigger],
  });
}

export function formatCreativeSceneDiagnostics(
  diagnostics: readonly PortableSceneDiagnostic[],
  stage?: PortableSceneStageV1,
): string {
  const first = diagnostics[0];
  if (!first) return "Scene edit could not be applied.";

  switch (first.code) {
    case "executable-content":
      return "HTML tags, scripts, or unsafe URLs are not allowed in scene text.";
    case "unbounded-geometry": {
      const stageSuffix = stage ? ` inside the ${stage.width} × ${stage.height} stage` : "";
      return `Position or size is out of bounds (${first.axis} = ${first.value}, allowed ${first.min}–${first.max}${stageSuffix}).`;
    }
    case "orphan-target": {
      const referenceKinds: string[] = [];
      if (
        diagnostics.some(
          (diag) => diag.code === "orphan-target" && diag.referencedBy.startsWith("trigger:"),
        )
      ) {
        referenceKinds.push("triggers");
      }
      if (
        diagnostics.some(
          (diag) => diag.code === "orphan-target" && diag.referencedBy.startsWith("motionTrack:"),
        )
      ) {
        referenceKinds.push("motion tracks");
      }
      if (
        diagnostics.some(
          (diag) => diag.code === "orphan-target" && diag.referencedBy === "completion.rule",
        )
      ) {
        referenceKinds.push("the scene completion rule");
      }
      const firstReference = referenceKinds[0];
      if (firstReference !== undefined) {
        const refSummary =
          referenceKinds.length === 1
            ? firstReference
            : referenceKinds.length === 2
              ? `${referenceKinds[0]} and ${referenceKinds[1]}`
              : `${referenceKinds.slice(0, -1).join(", ")}, and ${referenceKinds.at(-1)}`;
        return `This item cannot be removed while it is still referenced by ${refSummary}. Update or remove those references first.`;
      }
      return "The selected target is no longer present in this scene. Re-select an existing item and try again.";
    }
    case "missing-alternative":
      if (first.missing === "image-alt") {
        return "Stage image alt text is required for non-decorative images.";
      }
      if (first.missing === "accessible-name") {
        return "An accessible name is required for non-decorative scene items.";
      }
      return formatPortableSceneDiagnostic(first);
    case "invalid-value":
      return first.detail || formatPortableSceneDiagnostic(first);
    case "invalid-input-type":
    case "unsupported-schema-version":
    case "unknown-property":
    case "unknown-object-kind":
    case "unknown-path-command":
    case "unknown-trigger-event":
    case "unknown-condition":
    case "unknown-action":
    case "unknown-completion-rule":
    case "unknown-motion-property":
    case "group-cycle":
    case "multiple-group-parents":
    case "duplicate-id":
    case "state-type-mismatch":
      return diagnostics.map(formatPortableSceneDiagnostic).join(" ");
  }
}

export function commitCreativeSceneAuthoringEdit(input: {
  readonly editor: Editor;
  readonly nodeId: string | null;
  readonly result: PortableSceneValidationResult<PortableSceneV1>;
  readonly stage?: PortableSceneStageV1 | undefined;
}): CreativeSceneCommitResult {
  if (!input.result.ok) {
    return {
      ok: false,
      message: formatCreativeSceneDiagnostics(input.result.diagnostics, input.stage),
      diagnostics: input.result.diagnostics,
    };
  }
  if (!input.nodeId) {
    return {
      ok: false,
      message: "Creative scene is missing its stable block id.",
    };
  }

  const existing = resolveStableNode(input.editor.state.doc, {
    id: input.nodeId,
    nodeType: CREATIVE_SCENE_NODE,
  });
  if (
    existing.status === "ready" &&
    areJsonValuesEqual(existing.node.attrs["data"], input.result.value)
  ) {
    return {
      ok: true,
      scene: input.result.value,
      changed: false,
    };
  }

  const checked = updateNodeSettingsChecked({
    tr: input.editor.state.tr,
    nodeId: input.nodeId,
    nodeType: CREATIVE_SCENE_NODE,
    attr: "data",
    schema: PortableSceneV1Schema,
    value: input.result.value,
  });
  if (!checked.ok) {
    return {
      ok: false,
      message: checked.issue.message,
    };
  }

  input.editor.view.dispatch(closeHistory(checked.tr));
  const updated = resolveStableNode(input.editor.state.doc, {
    id: input.nodeId,
    nodeType: CREATIVE_SCENE_NODE,
  });
  const stored =
    updated.status === "ready" ? validatePortableScene(updated.node.attrs["data"]) : null;
  if (stored && !stored.ok) {
    throw new Error("Creative Scene transaction stored invalid scene data.");
  }
  const storedScene = stored?.value ?? input.result.value;
  return {
    ok: true,
    scene: storedScene,
    changed: true,
  };
}
