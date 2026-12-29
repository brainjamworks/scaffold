export function requireFixture<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Required test fixture is missing.");
  return value;
}

export function requireFixtureRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("Expected a test fixture record.");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
