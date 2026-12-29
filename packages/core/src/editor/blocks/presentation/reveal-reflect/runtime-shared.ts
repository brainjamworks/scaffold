import {
  REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
  RevealReflectDataSchema,
  RevealReflectLearnerActivityDataSchema,
  type RevealReflectData,
  type RevealReflectLearnerActivityData,
} from "@scaffold/contracts";

export const EMPTY_REVEAL_REFLECT_STATE: RevealReflectLearnerActivityData = Object.freeze({
  reflection: "",
  revealed: false,
});

export const REVEAL_REFLECT_INITIAL_ACTIVITY = Object.freeze({
  data: EMPTY_REVEAL_REFLECT_STATE,
  completed: false,
});

export const REVEAL_REFLECT_SAVE_ERROR_ALERT =
  "Could not save your reflection. Your local progress is kept here.";

export type RevealReflectPersistencePhase = "unpersisted" | "pending" | "saved" | "error";

export interface RevealReflectPersistenceStateLike {
  readonly status: "unavailable" | "idle" | "pending" | "error";
  readonly generation: number;
  readonly error: string | null;
}

export interface RevealReflectPersistenceView {
  readonly phase: RevealReflectPersistencePhase;
  readonly statusLabel: string;
  readonly statusCourseState: "error" | "completed" | undefined;
  readonly isConfirmedPersisted: boolean;
  readonly showErrorAlert: boolean;
  readonly canRetry: boolean;
}

export interface RevealReflectRetryStoreLike {
  getState(): {
    readonly saves: Readonly<Record<string, RevealReflectPersistenceStateLike | undefined>>;
    readonly activities: Readonly<
      Record<
        string,
        | {
            readonly data: Record<string, unknown>;
            readonly completed: boolean;
          }
        | undefined
      >
    >;
    updateActivity(
      blockId: string,
      update: {
        readonly data: Record<string, unknown>;
        readonly completed: boolean;
      },
    ): boolean;
  };
}

export function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const _ of value) {
    count += 1;
  }
  return count;
}

export function clampUnicodeCodePoints(
  value: string,
  maxCodePoints: number = REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
): string {
  if (maxCodePoints <= 0) return "";
  if (value.length <= maxCodePoints) return value;

  let codePoints = 0;
  let utf16Index = 0;
  for (const char of value) {
    if (codePoints >= maxCodePoints) {
      return value.slice(0, utf16Index);
    }
    codePoints += 1;
    utf16Index += char.length;
  }
  return value;
}

export function parseRevealReflectData(raw: unknown): RevealReflectData {
  const parsed = RevealReflectDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : RevealReflectDataSchema.parse({});
}

export function readRevealReflectActivityData(data: unknown): RevealReflectLearnerActivityData {
  const parsed = RevealReflectLearnerActivityDataSchema.safeParse(data);
  if (parsed.success) return parsed.data;

  const raw = isRecord(data) ? data : {};
  const reflection =
    typeof raw["reflection"] === "string"
      ? clampUnicodeCodePoints(raw["reflection"], REVEAL_REFLECT_MAX_REFLECTION_LENGTH)
      : "";
  const revealed = raw["revealed"] === true;
  return { reflection, revealed };
}

export function resolveRevealReflectPersistenceView(input: {
  readonly hasPort: boolean;
  readonly hasRecord: boolean;
  readonly persistence: RevealReflectPersistenceStateLike;
  readonly updatedAt: string | null;
  readonly hasReflection: boolean;
  readonly completed: boolean;
}): RevealReflectPersistenceView {
  const { hasPort, hasRecord, persistence, updatedAt, hasReflection, completed } = input;

  if (persistence.status === "error") {
    return {
      phase: "error",
      statusLabel: "Could not save",
      statusCourseState: "error",
      isConfirmedPersisted: false,
      showErrorAlert: true,
      canRetry: hasPort && hasRecord,
    };
  }

  if (persistence.status === "pending") {
    return {
      phase: "pending",
      statusLabel: "Saving…",
      statusCourseState: undefined,
      isConfirmedPersisted: false,
      showErrorAlert: false,
      canRetry: false,
    };
  }

  const isConfirmedPersisted =
    hasPort &&
    updatedAt !== null &&
    (persistence.status === "idle" ||
      (persistence.status === "unavailable" && persistence.generation === 0));

  if (completed) {
    return {
      phase: isConfirmedPersisted ? "saved" : "unpersisted",
      statusLabel: "Completed",
      statusCourseState: "completed",
      isConfirmedPersisted,
      showErrorAlert: false,
      canRetry: false,
    };
  }

  if (hasReflection && isConfirmedPersisted) {
    return {
      phase: "saved",
      statusLabel: "Reflection saved",
      statusCourseState: undefined,
      isConfirmedPersisted: true,
      showErrorAlert: false,
      canRetry: false,
    };
  }

  return {
    phase: "unpersisted",
    statusLabel: "Ungraded reflection",
    statusCourseState: undefined,
    isConfirmedPersisted,
    showErrorAlert: false,
    canRetry: false,
  };
}

export function retryRevealReflectSave(
  store: RevealReflectRetryStoreLike | null,
  blockId: string,
): boolean {
  const normalizedBlockId = blockId.trim();
  if (!store || !normalizedBlockId) return false;
  const liveState = store.getState();
  const liveSave = liveState.saves[normalizedBlockId];
  const liveRecord = liveState.activities[normalizedBlockId];
  if (liveSave?.status !== "error" || !liveRecord) return false;
  return liveState.updateActivity(normalizedBlockId, {
    data: liveRecord.data,
    completed: liveRecord.completed,
  });
}

export function readNodeId(node: { attrs?: Record<string, unknown> }): string | null {
  const id = node.attrs?.["id"];
  return typeof id === "string" && id.trim().length > 0 ? id : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
