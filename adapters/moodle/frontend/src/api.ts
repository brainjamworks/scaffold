import { isRecord } from "./bridge/protocol";

interface MoodleAjaxBridge {
  call: (methodName: string, args: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Window {
    ScaffoldMoodleAjax?: MoodleAjaxBridge;
  }
}

export interface MoodleAjaxResponse {
  [key: string]: unknown;
}

export class MoodleServiceError extends Error {
  constructor(
    message: string,
    readonly service: {
      errorCode: string | null;
      debugInfo: string | null;
      exceptionName: string | null;
    } = { errorCode: null, debugInfo: null, exceptionName: null },
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "MoodleServiceError";
  }
}

export class MoodleResponseEnvelopeError extends Error {
  constructor(
    readonly methodName: string,
    body: unknown,
  ) {
    super(`Invalid Moodle service response: ${methodName}`, { cause: body });
    this.name = "MoodleResponseEnvelopeError";
  }
}

export async function moodleCall(
  methodName: string,
  args: Record<string, unknown>,
): Promise<MoodleAjaxResponse> {
  const bridge = window.ScaffoldMoodleAjax;
  if (!bridge) {
    throw new Error("Moodle AJAX bridge is not available");
  }

  const body = await bridge.call(methodName, args);
  if (!isRecord(body)) {
    throw new MoodleResponseEnvelopeError(methodName, body);
  }
  if (body.success === false) {
    throw new MoodleServiceError(
      typeof body.error === "string" ? body.error : `Moodle service failed: ${methodName}`,
      undefined,
      { cause: body },
    );
  }
  return body;
}

export function parseJsonField(value: unknown, fallback: unknown): unknown {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
