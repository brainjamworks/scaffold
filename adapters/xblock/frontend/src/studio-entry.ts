import { applyStudioLayoutCompat } from "./layout";
import { createIsolatedScaffoldFrame } from "./outer/create-isolated-scaffold-frame";
import { respondToXBlockBridgeRequest } from "./outer/xblock-handler-client";
import { createXBlockBridgeError } from "./bridge/protocol";
import type { XBlockHandlerElement, XBlockRuntime } from "./api";
import type { ScaffoldXBlockOuterData } from "./types";
import { createXBlockSessionId } from "./xblock-ids";
import { buildXBlockInnerInitPayload } from "./xblock-init-payload";

export function renderBlock(
  mountElement: Element,
  data: ScaffoldXBlockOuterData,
  runtime: XBlockRuntime,
  handlerElement: XBlockHandlerElement = mountElement,
): void {
  if (!(mountElement instanceof HTMLElement)) {
    throw new Error("Scaffold Studio mount element must be an HTMLElement.");
  }
  if (!data.innerUrl) {
    throw new Error("Scaffold Studio payload is missing innerUrl.");
  }

  runtime.element = handlerElement;
  applyStudioLayoutCompat(mountElement);

  const sessionId = createXBlockSessionId();
  const initPayload = buildXBlockInnerInitPayload({
    view: "studio",
    data,
    document: mountElement.ownerDocument,
    defaultMediaContext: "authoring",
  });
  const accessAllowed = data.artifactAccess.status === "supported";

  createIsolatedScaffoldFrame({
    container: mountElement,
    innerUrl: data.innerUrl,
    sessionId,
    title: "Scaffold editor",
    initPayload,
    onRequest(request, frame) {
      if (!accessAllowed) {
        frame.sendFailureResponse({
          requestId: request.requestId,
          error: createXBlockBridgeError(
            "invalid_request",
            "Scaffold content access is unavailable.",
          ),
        });
        return;
      }
      void respondToXBlockBridgeRequest(request, frame, {
        runtime,
        element: handlerElement,
        artifactId: data.artifactAccess.artifact.id,
      }).catch((error: unknown) =>
        console.error("Failed to send Scaffold Studio bridge response", error),
      );
    },
  });
}
