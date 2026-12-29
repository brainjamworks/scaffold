export function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Expected a runtime fixture value");
  }
  return value;
}
