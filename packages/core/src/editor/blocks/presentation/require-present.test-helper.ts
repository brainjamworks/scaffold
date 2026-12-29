export function requirePresent<T>(value: T, description: string): NonNullable<T> {
  if (value == null) throw new Error(`Expected ${description}`);
  return value;
}
