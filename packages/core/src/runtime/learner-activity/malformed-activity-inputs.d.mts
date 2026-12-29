import type { LearnerActivityStoreActions } from "./types";

export function ensureMalformedActivity(
  actions: LearnerActivityStoreActions,
  input: unknown,
): boolean;
export function setMalformedActivityData(
  actions: LearnerActivityStoreActions,
  blockId: string,
  data: unknown,
): boolean;
