export function requireFigureFixture<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing Figure Composition test fixture value");
  return value;
}
