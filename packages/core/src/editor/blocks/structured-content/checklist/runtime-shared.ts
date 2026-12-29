export { countChecklistCompleted, countChecklistItems, readNodeId } from "./ChecklistModel";

export const EMPTY_CHECKED: Readonly<Record<string, boolean>> = Object.freeze({});

export const CHECKLIST_INITIAL_ACTIVITY = {
  data: { checked: {} },
  completed: false,
};

export interface ChecklistActivityData {
  [key: string]: unknown;
  checked: Record<string, boolean>;
}

export function readChecklistActivityData(data: unknown): ChecklistActivityData {
  const raw = isRecord(data) ? data : {};
  const checked = isRecord(raw["checked"]) ? readBooleanRecord(raw["checked"]) : EMPTY_CHECKED;

  return { checked };
}

function readBooleanRecord(value: Record<string, unknown>): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === true) result[key] = true;
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
