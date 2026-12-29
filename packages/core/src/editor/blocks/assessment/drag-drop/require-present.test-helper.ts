export function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Expected test fixture value to be present.");
  }
  return value;
}
