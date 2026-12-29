export function requireArrangementFixture<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Expected an arrangement fixture value.");
  }

  return value;
}
