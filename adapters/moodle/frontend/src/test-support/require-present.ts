export function requirePresent<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("Expected fixture value to be present.");
  }
  return value;
}
