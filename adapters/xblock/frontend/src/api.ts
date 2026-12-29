import { isRecord } from "./bridge/protocol";
import type { AssessmentSubmitRequest } from "@scaffold/core/ports";

export const SCAFFOLD_XBLOCK_PROTOCOL_VERSION = 1;

export type XBlockHandlerElement = unknown;

export interface XBlockRuntime {
  handlerUrl: (element: XBlockHandlerElement, handlerName: string) => string;
  notify?: (eventName: string, data?: Record<string, unknown>) => void;
  element?: XBlockHandlerElement;
}

function readCsrfToken(): string | null {
  const match = document.cookie.match(/(?:^|; )csrftoken=([^;]+)/);
  if (match?.[1]) return decodeURIComponent(match[1]);

  const meta = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]');
  return meta?.content ?? null;
}

export class XBlockHandlerError extends Error {
  constructor(message: string, cause: unknown) {
    super(message);
    // JSON and transport errors may contain response excerpts or private URLs.
    // Keep the original accessible for debugging without exposing it in log previews.
    Object.defineProperty(this, "cause", { get: () => cause });
  }
}

export async function xblockPost(
  runtime: XBlockRuntime,
  element: XBlockHandlerElement,
  handlerName: string,
  payload: unknown,
): Promise<unknown> {
  const csrfToken = readCsrfToken();
  const url = runtime.handlerUrl(element, handlerName);
  const options = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRFToken": csrfToken } : {}),
    },
    body: JSON.stringify(withProtocolVersion(payload)),
  };

  let response: Response;
  try {
    response = await fetch(url, options);
  } catch (cause) {
    throw new XBlockHandlerError("XBlock bridge request failed.", cause);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new XBlockHandlerError(`XBlock handler returned invalid JSON: ${handlerName}`, cause);
  }

  if (!response.ok) {
    throw new XBlockHandlerError(`XBlock handler failed: ${handlerName}`, body);
  }
  return body;
}

function withProtocolVersion(payload: unknown): Record<string, unknown> {
  if (isRecord(payload)) {
    return {
      ...payload,
      protocolVersion: SCAFFOLD_XBLOCK_PROTOCOL_VERSION,
    };
  }

  return {
    protocolVersion: SCAFFOLD_XBLOCK_PROTOCOL_VERSION,
    payload,
  };
}

export type AssessmentSubmitPayload = AssessmentSubmitRequest;
