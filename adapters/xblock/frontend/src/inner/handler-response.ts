import { isRecord } from "../bridge/protocol";

export function readXBlockHandlerResponse(response: unknown): Record<string, unknown> {
  if (!isRecord(response)) {
    throw new Error("XBlock handler returned an invalid response", { cause: response });
  }
  return response;
}

export function unwrapXBlockHandlerResponse(response: unknown): Record<string, unknown> {
  const handlerResponse = readXBlockHandlerResponse(response);
  if (handlerResponse.success === false) {
    throw new Error(
      typeof handlerResponse.error === "string"
        ? handlerResponse.error
        : "XBlock assessment handler rejected the request",
    );
  }
  const { success: _success, error: _error, ...payload } = handlerResponse;
  return payload;
}
