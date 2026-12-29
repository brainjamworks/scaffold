export function requireSurfaceFixtureValue<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Expected a Surface fixture value");
  }
  return value;
}

function isSurfaceFixtureRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireSurfaceFixtureRecord(value: unknown): Record<string, unknown> {
  if (!isSurfaceFixtureRecord(value)) {
    throw new Error("Expected a Surface fixture record");
  }
  return value;
}

export function requireSurfaceFixtureElement<T extends Element>(
  value: Element | null | undefined,
  type: abstract new () => T,
): T {
  if (!(value instanceof type)) {
    throw new Error(`Expected a Surface fixture element of type ${type.name}`);
  }
  return value;
}
