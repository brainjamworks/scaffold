export function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a required test value to be present.");
  return value;
}
