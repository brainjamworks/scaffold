import type {
  PortableSceneBoundsV1,
  PortableSceneHotspotGeometryV1,
  PortableScenePathCommandV1,
  PortableScenePathStrokeV1,
} from "@scaffold/contracts";

function formatNumber(value: number): string {
  const normalized = Object.is(value, -0) ? 0 : value;
  return Number.isInteger(normalized)
    ? String(normalized)
    : Number(normalized.toFixed(4)).toString();
}

/**
 * Converts validated structured PortableScenePathCommandV1 commands into an SVG
 * path `d` attribute without accepting raw path strings from authors.
 */
export function buildPortableSceneSvgPathData(
  commands: readonly PortableScenePathCommandV1[],
): string {
  const segments: string[] = [];
  for (const command of commands) {
    switch (command.kind) {
      case "move-to":
        segments.push(`M ${formatNumber(command.x)} ${formatNumber(command.y)}`);
        break;
      case "line-to":
        segments.push(`L ${formatNumber(command.x)} ${formatNumber(command.y)}`);
        break;
      case "quadratic-to":
        segments.push(
          `Q ${formatNumber(command.cx)} ${formatNumber(command.cy)} ${formatNumber(command.x)} ${formatNumber(command.y)}`,
        );
        break;
      case "cubic-to":
        segments.push(
          `C ${formatNumber(command.cx1)} ${formatNumber(command.cy1)} ${formatNumber(command.cx2)} ${formatNumber(command.cy2)} ${formatNumber(command.x)} ${formatNumber(command.y)}`,
        );
        break;
      case "close":
        segments.push("Z");
        break;
    }
  }
  return segments.join(" ");
}

export function getPortableSceneStrokeDashArray(
  style: PortableScenePathStrokeV1["style"],
  strokeWidth: number,
): string | undefined {
  switch (style) {
    case "solid":
      return undefined;
    case "dashed":
      return `${formatNumber(strokeWidth * 3)} ${formatNumber(strokeWidth * 2)}`;
    case "dotted":
      return `${formatNumber(strokeWidth)} ${formatNumber(strokeWidth * 2)}`;
  }
}

export function getPortableSceneHotspotBoundingBox(
  geometry: PortableSceneHotspotGeometryV1,
): PortableSceneBoundsV1 {
  switch (geometry.kind) {
    case "rect":
      return geometry.bounds;
    case "ellipse":
      return {
        x: geometry.cx - geometry.rx,
        y: geometry.cy - geometry.ry,
        width: geometry.rx * 2,
        height: geometry.ry * 2,
      };
    case "polygon": {
      const [first, ...rest] = geometry.points;
      if (!first) {
        throw new Error(
          "PortableScene polygon hotspot invariant failed: points must be non-empty.",
        );
      }
      let minX = first.x;
      let maxX = first.x;
      let minY = first.y;
      let maxY = first.y;
      for (const point of rest) {
        if (point.x < minX) minX = point.x;
        if (point.x > maxX) maxX = point.x;
        if (point.y < minY) minY = point.y;
        if (point.y > maxY) maxY = point.y;
      }
      return {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
    }
  }
}

export function getPortableSceneHotspotClipPath(
  geometry: PortableSceneHotspotGeometryV1,
  bounds: PortableSceneBoundsV1,
): string | undefined {
  if (geometry.kind !== "polygon") return undefined;
  const vertices = geometry.points.map((point) => {
    const px = ((point.x - bounds.x) / bounds.width) * 100;
    const py = ((point.y - bounds.y) / bounds.height) * 100;
    return `${formatNumber(px)}% ${formatNumber(py)}%`;
  });
  return `polygon(${vertices.join(", ")})`;
}

export function formatPortableSceneStagePercent(value: number, extent: number): string {
  return `${formatNumber((value / extent) * 100)}%`;
}
