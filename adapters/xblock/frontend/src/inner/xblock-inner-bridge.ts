import {
  createXBlockBridgeLifecycleMessage,
  createXBlockBridgeRequest,
  validateXBlockBridgeEvent,
  type XBlockBridgeErrorPayload,
  type XBlockBridgeEventLike,
  type XBlockBridgeLifecycleMessage,
  type XBlockBridgeMessage,
  type XBlockBridgeRequestType,
  type XBlockBridgeResponse,
} from "../bridge/protocol";
import type {
  XBlockBridgeMessageHost,
  XBlockBridgeMessageListener,
  XBlockBridgeWindowTarget,
} from "../outer/xblock-outer-bridge";
import { createXBlockRequestId } from "../xblock-ids";

export class XBlockBridgeRequestError extends Error {
  readonly code: string;

  constructor(error: XBlockBridgeErrorPayload) {
    super(error.message);
    this.code = error.code;
  }
}

export class XBlockBridgeNotDispatchedError extends Error {}

export class XBlockBridgeTimeoutError extends Error {}

const QUIZ_REQUEST_TIMEOUT_MS = 15_000;

interface PendingBridgeRequest {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timeout: ReturnType<typeof setTimeout> | undefined;
}

export interface XBlockInnerBridgeOptions {
  sessionId: string;
  expectedParentOrigin: string;
  parentWindow: XBlockBridgeWindowTarget;
  parentSource: unknown;
  messageHost: XBlockBridgeMessageHost;
  onInit: (payload: unknown) => void;
}

export interface XBlockInnerBridge {
  destroy(): void;
  request(type: XBlockBridgeRequestType, payload: unknown): Promise<unknown>;
  sendReady(payload?: Record<string, unknown>): void;
  reportHeight(height: number): void;
  requestHostScroll(deltaY: number): void;
  reportDirty(dirty: boolean): void;
  reportFatalError(payload: unknown): void;
}

export function createXBlockInnerBridge(options: XBlockInnerBridgeOptions): XBlockInnerBridge {
  let destroyed = false;
  const pending = new Map<string, PendingBridgeRequest>();

  const postToParent = (message: XBlockBridgeMessage) => {
    if (destroyed) return;
    options.parentWindow.postMessage(message, options.expectedParentOrigin);
  };

  const handleMessage: XBlockBridgeMessageListener = (event: XBlockBridgeEventLike) => {
    const result = validateXBlockBridgeEvent(event, {
      expectedOrigin: options.expectedParentOrigin,
      expectedSource: options.parentSource,
      expectedSessionId: options.sessionId,
    });

    if (!result.ok) return;
    if (result.message.kind === "lifecycle") {
      handleLifecycleMessage(result.message, options);
      return;
    }

    if (result.message.kind === "response") {
      handleResponseMessage(result.message, pending);
    }
  };

  options.messageHost.addMessageListener(handleMessage);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      options.messageHost.removeMessageListener(handleMessage);
      for (const request of pending.values()) {
        clearTimeout(request.timeout);
        request.reject(new Error("XBlock bridge was destroyed before the request completed."));
      }
      pending.clear();
    },

    request(type: XBlockBridgeRequestType, payload: unknown) {
      if (destroyed) {
        return Promise.reject(new XBlockBridgeNotDispatchedError("XBlock bridge is destroyed."));
      }

      const requestId = createXBlockRequestId();
      const message = createXBlockBridgeRequest({
        sessionId: options.sessionId,
        requestId,
        type,
        payload,
      });

      return new Promise<unknown>((resolve, reject) => {
        const timeout = type.startsWith("assessment.quiz.")
          ? setTimeout(() => {
              pending.delete(requestId);
              reject(new XBlockBridgeTimeoutError("XBlock Quiz response timed out."));
            }, QUIZ_REQUEST_TIMEOUT_MS)
          : undefined;
        pending.set(requestId, { resolve, reject, timeout });
        try {
          postToParent(message);
        } catch (error) {
          clearTimeout(timeout);
          pending.delete(requestId);
          reject(
            new XBlockBridgeNotDispatchedError("XBlock bridge could not send the request.", {
              cause: error,
            }),
          );
        }
      });
    },

    sendReady(payload = {}) {
      postToParent(
        createXBlockBridgeLifecycleMessage({
          sessionId: options.sessionId,
          type: "inner.ready",
          payload,
        }),
      );
    },

    reportHeight(height) {
      postToParent(
        createXBlockBridgeLifecycleMessage({
          sessionId: options.sessionId,
          type: "inner.heightChanged",
          payload: {
            height: Math.max(0, Math.ceil(height)),
          },
        }),
      );
    },

    requestHostScroll(deltaY) {
      postToParent(
        createXBlockBridgeLifecycleMessage({
          sessionId: options.sessionId,
          type: "inner.scrollRequested",
          payload: { deltaY },
        }),
      );
    },

    reportDirty(dirty) {
      postToParent(
        createXBlockBridgeLifecycleMessage({
          sessionId: options.sessionId,
          type: "inner.dirtyChanged",
          payload: { dirty },
        }),
      );
    },

    reportFatalError(payload) {
      postToParent(
        createXBlockBridgeLifecycleMessage({
          sessionId: options.sessionId,
          type: "inner.fatalError",
          payload,
        }),
      );
    },
  };
}

function handleLifecycleMessage(
  message: XBlockBridgeLifecycleMessage,
  options: XBlockInnerBridgeOptions,
): void {
  if (message.messageType !== "outer.init") return;
  options.onInit(message.payload);
}

function handleResponseMessage(
  message: XBlockBridgeResponse,
  pending: Map<string, PendingBridgeRequest>,
): void {
  const request = pending.get(message.requestId);
  if (!request) return;

  pending.delete(message.requestId);
  clearTimeout(request.timeout);
  if (message.ok) {
    request.resolve(message.result);
    return;
  }

  request.reject(new XBlockBridgeRequestError(message.error));
}
