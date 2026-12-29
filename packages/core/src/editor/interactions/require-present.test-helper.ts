export function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) {
    throw new Error("Expected test fixture value to be present");
  }
  return value;
}
