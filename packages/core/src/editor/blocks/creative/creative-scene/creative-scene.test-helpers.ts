import { validatePortableScene } from "@scaffold/contracts";

export function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error("Expected a defined Creative Scene test fixture value.");
  }
  return value;
}

export function requireElement<T extends Element>(
  value: unknown,
  elementType: abstract new (...args: never[]) => T,
): T {
  if (!(value instanceof elementType)) {
    throw new Error(`Expected a ${elementType.name} in the Creative Scene test fixture.`);
  }
  return value;
}

export function requireScene(value: unknown) {
  const result = validatePortableScene(value);
  if (!result.ok) {
    throw new Error(`Expected valid scene data: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.value;
}
