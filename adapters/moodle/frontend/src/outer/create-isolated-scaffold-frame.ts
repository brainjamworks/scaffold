import {
  createMoodleBridgeFailureResponse,
  createMoodleBridgeLifecycleMessage,
  createMoodleBridgeSuccessResponse,
  validateMoodleBridgeEvent,
  type MoodleAjaxRequest,
  type MoodleBridgeFailure,
} from "../bridge/protocol";
import type { MoodleInnerInitConfig, MoodleOuterBootstrapConfig } from "../types";

export type MoodleCall = (methodName: string, args: Record<string, unknown>) => Promise<unknown>;

export interface IsolatedScaffoldFrame {
  iframe: HTMLIFrameElement;
  destroy(): void;
}

interface FrameContext {
  source: Window;
  initialized: boolean;
}

export function createIsolatedScaffoldFrame({
  container,
  config,
  callMoodle,
}: {
  container: HTMLElement;
  config: MoodleOuterBootstrapConfig;
  callMoodle: MoodleCall;
}): IsolatedScaffoldFrame {
  const sessionId = crypto.randomUUID();
  const innerUrl = new URL(config.innerUrl, window.location.href);
  innerUrl.searchParams.set("sessionId", sessionId);
  innerUrl.searchParams.set("parentOrigin", window.location.origin);

  const iframe = document.createElement("iframe");
  iframe.src = innerUrl.href;
  iframe.title =
    config.surface === "authoring" ? "Scaffold authoring" : "Scaffold activity content";
  iframe.className = "sc-moodle-isolated-frame";
  iframe.dataset["surface"] = config.surface;
  iframe.loading = "eager";
  iframe.setAttribute("allow", "fullscreen");
  iframe.setAttribute("referrerpolicy", "same-origin");
  iframe.style.border = "0";
  iframe.style.display = "block";
  iframe.style.width = "100%";

  if (config.surface === "authoring") {
    iframe.style.height = "100%";
  } else {
    iframe.style.height = "384px";
    iframe.style.minHeight = "384px";
  }

  container.replaceChildren(iframe);

  const applicationConfig = toApplicationConfig(config, container.ownerDocument);
  let disposed = false;
  let context: FrameContext | undefined;
  let errorElement: HTMLDivElement | null = null;

  const ownsFrame = () => container.isConnected && iframe.parentNode === container;
  const isActive = () => !disposed && ownsFrame();

  const currentContext = () => {
    const source = iframe.contentWindow ?? undefined;
    if (source !== context?.source) {
      // A synchronous detach and reattach can replace the browsing context
      // even though the iframe still belongs to the connected container.
      context = source ? { source, initialized: false } : undefined;
      errorElement?.remove();
      errorElement = null;
    }
    return context;
  };

  const postToInner = (recipient: FrameContext, message: unknown) => {
    if (isActive() && currentContext() === recipient) {
      recipient.source.postMessage(message, innerUrl.origin);
    }
  };

  const showError = (message: string) => {
    errorElement?.remove();
    errorElement = document.createElement("div");
    errorElement.className = "sc-moodle-frame-error";
    errorElement.setAttribute("role", "alert");
    errorElement.textContent = message;
    container.append(errorElement);
  };

  const handleAjaxRequest = async (recipient: FrameContext, request: MoodleAjaxRequest) => {
    try {
      const result = await callMoodle(request.payload.methodName, request.payload.args);
      postToInner(
        recipient,
        createMoodleBridgeSuccessResponse({
          sessionId,
          requestId: request.requestId,
          result,
        }),
      );
    } catch (error) {
      postToInner(
        recipient,
        createMoodleBridgeFailureResponse({
          sessionId,
          requestId: request.requestId,
          error: toMoodleBridgeFailure(error),
        }),
      );
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (!isActive()) return;
    const recipient = currentContext();
    if (!recipient) return;

    const result = validateMoodleBridgeEvent(event, {
      expectedOrigin: innerUrl.origin,
      expectedSource: recipient.source,
      expectedSessionId: sessionId,
    });
    if (!result.ok) return;

    const message = result.message;
    if (message.kind === "request") {
      void handleAjaxRequest(recipient, message);
      return;
    }
    if (message.kind !== "lifecycle") return;

    if (message.messageType === "inner.ready" && !recipient.initialized) {
      recipient.initialized = true;
      postToInner(
        recipient,
        createMoodleBridgeLifecycleMessage({
          sessionId,
          messageType: "outer.init",
          payload: { config: applicationConfig },
        }),
      );
      return;
    }
    if (message.messageType === "inner.heightChanged" && config.surface === "learner") {
      iframe.style.minHeight = "0px";
      iframe.style.height = `${Math.ceil(message.payload.height)}px`;
      return;
    }
    if (message.messageType === "inner.fatalError") {
      showError(message.payload.message);
    }
  };

  const observer = new MutationObserver(() => {
    if (ownsFrame()) currentContext();
    else destroy();
  });
  const destroy = () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    window.removeEventListener("message", onMessage);
    context = undefined;
    errorElement?.remove();
    iframe.remove();
  };

  observer.observe(container.ownerDocument, { childList: true, subtree: true });
  window.addEventListener("message", onMessage);

  return { iframe, destroy };
}

function toMoodleBridgeFailure(error: unknown): MoodleBridgeFailure {
  if (
    error !== null &&
    typeof error === "object" &&
    "errorcode" in error &&
    typeof error.errorcode === "string" &&
    error.errorcode !== "" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message !== ""
  ) {
    return {
      kind: "moodle-service-error",
      message: error.message,
      errorCode: error.errorcode,
      debugInfo:
        "debuginfo" in error && typeof error.debuginfo === "string" ? error.debuginfo : null,
      exceptionName:
        "exception" in error && typeof error.exception === "string" ? error.exception : null,
    };
  }
  return {
    kind: "unexpected-error",
    message: error instanceof Error ? error.message : "Moodle call failed",
  };
}

function toApplicationConfig(
  config: MoodleOuterBootstrapConfig,
  document: Document,
): MoodleInnerInitConfig {
  const navigator = document.defaultView?.navigator;
  const common = {
    cmid: config.cmid,
    scaffoldid: config.scaffoldid,
    wwwroot: config.wwwroot,
    sesskey: config.sesskey,
    uiLocaleCandidates: [
      config.uiLocale,
      document.documentElement.lang,
      ...(navigator?.languages ?? []),
      navigator?.language,
    ],
  };
  if (config.surface === "authoring") {
    return { ...common, surface: "authoring", returnUrl: config.returnUrl };
  }
  return { ...common, surface: "learner" };
}
