import type { SettingsSheetVisibleWhen } from "./settings-sheet";

export function readConfigurationValueAtPath(
  value: Record<string, unknown>,
  path: string,
): unknown {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (!isConfigurationRecord(current)) {
      return undefined;
    }
    return current[segment];
  }, value);
}

function isConfigurationRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isConfigurationControlVisible(
  visibleWhen: SettingsSheetVisibleWhen | undefined,
  value: Record<string, unknown>,
): boolean {
  if (!visibleWhen) return true;
  const current = readConfigurationValueAtPath(value, visibleWhen.name);
  const matchesEquals = visibleWhen.equals === undefined || current === visibleWhen.equals;
  const matchesOneOf = visibleWhen.oneOf === undefined || visibleWhen.oneOf.includes(current);
  return matchesEquals && matchesOneOf;
}
