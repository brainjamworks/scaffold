import { EmbeddedDataIdSchema, type EmbeddedDataId } from "./embedded-id";
import {
  PORTABLE_SCENE_MAX_STAGE_SIZE,
  PORTABLE_SCENE_MIN_STAGE_SIZE,
  type PortableSceneStageV1,
} from "./portable-scene-schema";
import {
  isPlainRecord,
  type PortableSceneDiagnostic,
  type PortableScenePathSegment,
} from "./portable-scene-diagnostics";

function validDataIdOrNull(value: unknown): EmbeddedDataId | null {
  const parsed = EmbeddedDataIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Extracts valid stage dimensions when present, falling back to maximum stage
 * bounds so downstream object geometry checks can still run when stage itself
 * is malformed.
 */
export function resolveEffectiveStage(rawInput: Record<string, unknown>): PortableSceneStageV1 {
  const rawStage = rawInput.stage;
  if (isPlainRecord(rawStage)) {
    const { width, height } = rawStage;
    if (
      typeof width === "number" &&
      Number.isFinite(width) &&
      width >= PORTABLE_SCENE_MIN_STAGE_SIZE &&
      width <= PORTABLE_SCENE_MAX_STAGE_SIZE &&
      typeof height === "number" &&
      Number.isFinite(height) &&
      height >= PORTABLE_SCENE_MIN_STAGE_SIZE &&
      height <= PORTABLE_SCENE_MAX_STAGE_SIZE
    ) {
      return { width, height };
    }
  }
  return {
    width: PORTABLE_SCENE_MAX_STAGE_SIZE,
    height: PORTABLE_SCENE_MAX_STAGE_SIZE,
  };
}

function isStageRangeCandidate(value: unknown, exclusiveMin = false): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (exclusiveMin ? value > 0 : value >= 0) &&
    value <= PORTABLE_SCENE_MAX_STAGE_SIZE
  );
}

function checkCoordAgainstStage(
  value: unknown,
  stageLimit: number,
  axis: "x" | "y" | "width" | "height" | "radius",
  objectId: string | null,
  path: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
  exclusiveMin = false,
): number | null {
  if (!isStageRangeCandidate(value, exclusiveMin)) return null;
  if (value > stageLimit) {
    diagnostics.push({
      code: "unbounded-geometry",
      path,
      objectId,
      axis,
      value,
      min: 0,
      max: stageLimit,
    });
    return null;
  }
  return value;
}

function checkBoundsWithinStage(
  rawBounds: unknown,
  stage: PortableSceneStageV1,
  objectId: string | null,
  path: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): void {
  if (!isPlainRecord(rawBounds)) return;
  const x = checkCoordAgainstStage(
    rawBounds.x,
    stage.width,
    "x",
    objectId,
    [...path, "x"],
    diagnostics,
  );
  const y = checkCoordAgainstStage(
    rawBounds.y,
    stage.height,
    "y",
    objectId,
    [...path, "y"],
    diagnostics,
  );
  const width = checkCoordAgainstStage(
    rawBounds.width,
    stage.width,
    "width",
    objectId,
    [...path, "width"],
    diagnostics,
    true,
  );
  const height = checkCoordAgainstStage(
    rawBounds.height,
    stage.height,
    "height",
    objectId,
    [...path, "height"],
    diagnostics,
    true,
  );
  if (x !== null && width !== null && x + width > stage.width) {
    diagnostics.push({
      code: "unbounded-geometry",
      path: [...path, "width"],
      objectId,
      axis: "x",
      value: x + width,
      min: 0,
      max: stage.width,
    });
  }
  if (y !== null && height !== null && y + height > stage.height) {
    diagnostics.push({
      code: "unbounded-geometry",
      path: [...path, "height"],
      objectId,
      axis: "y",
      value: y + height,
      min: 0,
      max: stage.height,
    });
  }
}

function checkEllipseWithinStage(
  geo: Record<string, unknown>,
  stage: PortableSceneStageV1,
  objectId: string | null,
  geoPath: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): void {
  const cx = checkCoordAgainstStage(
    geo.cx,
    stage.width,
    "x",
    objectId,
    [...geoPath, "cx"],
    diagnostics,
  );
  const cy = checkCoordAgainstStage(
    geo.cy,
    stage.height,
    "y",
    objectId,
    [...geoPath, "cy"],
    diagnostics,
  );
  const rx = checkCoordAgainstStage(
    geo.rx,
    stage.width / 2,
    "radius",
    objectId,
    [...geoPath, "rx"],
    diagnostics,
    true,
  );
  const ry = checkCoordAgainstStage(
    geo.ry,
    stage.height / 2,
    "radius",
    objectId,
    [...geoPath, "ry"],
    diagnostics,
    true,
  );
  const spanChecks: ReadonlyArray<{
    readonly coord: number | null;
    readonly radius: number | null;
    readonly field: "rx" | "ry";
    readonly axis: "x" | "y";
    readonly max: number;
  }> = [
    { coord: cx, radius: rx, field: "rx", axis: "x", max: stage.width },
    { coord: cy, radius: ry, field: "ry", axis: "y", max: stage.height },
  ];
  for (const check of spanChecks) {
    if (check.coord === null || check.radius === null) continue;
    if (check.coord - check.radius < 0) {
      diagnostics.push({
        code: "unbounded-geometry",
        path: [...geoPath, check.field],
        objectId,
        axis: check.axis,
        value: check.coord - check.radius,
        min: 0,
        max: check.max,
      });
    }
    if (check.coord + check.radius > check.max) {
      diagnostics.push({
        code: "unbounded-geometry",
        path: [...geoPath, check.field],
        objectId,
        axis: check.axis,
        value: check.coord + check.radius,
        min: 0,
        max: check.max,
      });
    }
  }
}

const PATH_COMMAND_COORD_FIELDS: Readonly<
  Record<string, ReadonlyArray<readonly [string, "x" | "y"]>>
> = {
  "move-to": [
    ["x", "x"],
    ["y", "y"],
  ],
  "line-to": [
    ["x", "x"],
    ["y", "y"],
  ],
  "quadratic-to": [
    ["cx", "x"],
    ["cy", "y"],
    ["x", "x"],
    ["y", "y"],
  ],
  "cubic-to": [
    ["cx1", "x"],
    ["cy1", "y"],
    ["cx2", "x"],
    ["cy2", "y"],
    ["x", "x"],
    ["y", "y"],
  ],
};

function checkPathCommandsWithinStage(
  commands: readonly unknown[],
  stage: PortableSceneStageV1,
  objectId: string | null,
  cmdsPath: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): void {
  let hasDrawingCommand = false;
  for (const [cmdIdx, rawCmd] of commands.entries()) {
    if (!isPlainRecord(rawCmd)) continue;
    const kind = rawCmd.kind;
    if (kind === "line-to" || kind === "quadratic-to" || kind === "cubic-to") {
      hasDrawingCommand = true;
    }
    const coordFields = typeof kind === "string" ? PATH_COMMAND_COORD_FIELDS[kind] : undefined;
    if (!coordFields) continue;
    const cmdPath = [...cmdsPath, cmdIdx];
    for (const [field, axis] of coordFields) {
      checkCoordAgainstStage(
        rawCmd[field],
        axis === "x" ? stage.width : stage.height,
        axis,
        objectId,
        [...cmdPath, field],
        diagnostics,
      );
    }
  }

  if (commands.length > 0 && isPlainRecord(commands[0]) && commands[0].kind !== "move-to") {
    diagnostics.push({
      code: "invalid-value",
      path: [...cmdsPath, 0, "kind"],
      expected: '"move-to"',
      detail: 'Path commands must start with a "move-to" command.',
    });
  }
  if (commands.length >= 2 && !hasDrawingCommand) {
    diagnostics.push({
      code: "invalid-value",
      path: cmdsPath,
      expected: "at least one drawing path command",
      detail: 'Path must contain at least one "line-to", "quadratic-to", or "cubic-to" command.',
    });
  }
}

/**
 * Domain check: Stage-relative geometry bounds and path command structure
 * (start with move-to + contain at least one drawing command).
 */
export function checkSceneGeometry(
  rawInput: Record<string, unknown>,
  stage: PortableSceneStageV1,
  diagnostics: PortableSceneDiagnostic[],
): void {
  if (!Array.isArray(rawInput.objects)) return;

  for (const [index, rawObj] of rawInput.objects.entries()) {
    if (!isPlainRecord(rawObj)) continue;
    const objPath: PortableScenePathSegment[] = ["objects", index];
    const objectId = validDataIdOrNull(rawObj.id);

    if (rawObj.kind === "media" || rawObj.kind === "content") {
      checkBoundsWithinStage(rawObj.bounds, stage, objectId, [...objPath, "bounds"], diagnostics);
    } else if (rawObj.kind === "hotspot" && isPlainRecord(rawObj.geometry)) {
      const geo = rawObj.geometry;
      const geoPath: PortableScenePathSegment[] = [...objPath, "geometry"];
      if (geo.kind === "rect") {
        checkBoundsWithinStage(geo.bounds, stage, objectId, [...geoPath, "bounds"], diagnostics);
      } else if (geo.kind === "ellipse") {
        checkEllipseWithinStage(geo, stage, objectId, geoPath, diagnostics);
      } else if (geo.kind === "polygon" && Array.isArray(geo.points)) {
        for (const [ptIdx, rawPt] of geo.points.entries()) {
          if (!isPlainRecord(rawPt)) continue;
          const ptPath = [...geoPath, "points", ptIdx];
          checkCoordAgainstStage(
            rawPt.x,
            stage.width,
            "x",
            objectId,
            [...ptPath, "x"],
            diagnostics,
          );
          checkCoordAgainstStage(
            rawPt.y,
            stage.height,
            "y",
            objectId,
            [...ptPath, "y"],
            diagnostics,
          );
        }
      }
    } else if (rawObj.kind === "path" && Array.isArray(rawObj.commands)) {
      checkPathCommandsWithinStage(
        rawObj.commands,
        stage,
        objectId,
        [...objPath, "commands"],
        diagnostics,
      );
    }
  }
}
