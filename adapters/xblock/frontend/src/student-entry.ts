import {
  createIsolatedScaffoldFrame,
  type IsolatedScaffoldFrame,
} from "./outer/create-isolated-scaffold-frame";
import { respondToXBlockBridgeRequest } from "./outer/xblock-handler-client";
import { createXBlockBridgeError, isRecord, type XBlockBridgeRequest } from "./bridge/protocol";
import {
  XBlockHandlerError,
  type XBlockHandlerElement,
  type XBlockRuntime,
  xblockPost,
} from "./api";
import type { ScaffoldXBlockOuterData } from "./types";
import { createXBlockSessionId } from "./xblock-ids";
import { buildXBlockInnerInitPayload } from "./xblock-init-payload";

const GRADE_DELIVERY_CONFIRMATION_TIMEOUT_MS = 5_000;
const gradeRetriesByMount = new WeakMap<Element, Map<string, Promise<boolean>>>();

// These Python handlers retry pending delivery or stage a new grade.
const gradeDependentRequests = new Set<XBlockBridgeRequest["messageType"]>([
  "assessment.check",
  "assessment.submit",
  "assessment.quiz.startAttempt",
  "assessment.quiz.submitQuestion",
  "assessment.quiz.finishAttempt",
]);

export function renderBlock(
  mountElement: Element,
  data: ScaffoldXBlockOuterData,
  runtime: XBlockRuntime,
  handlerElement: XBlockHandlerElement = mountElement,
): IsolatedScaffoldFrame {
  if (!(mountElement instanceof HTMLElement)) {
    throw new Error("Scaffold student mount element must be an HTMLElement.");
  }
  if (!data.innerUrl) {
    throw new Error("Scaffold student payload is missing innerUrl.");
  }

  runtime.element = handlerElement;
  const accessAllowed = data.artifactAccess.status === "supported";
  let gradeDeliveryConfirmed = false;
  let pendingConfirmation: Promise<boolean> | undefined;
  let cancelConfirmation: (() => void) | undefined;

  function startConfirmation(): Promise<boolean> {
    const confirmation = new Promise<boolean>((resolve) => {
      const release = (confirmed: boolean) => {
        clearTimeout(deadline);
        resolve(confirmed);
      };
      const deadline = setTimeout(() => release(false), GRADE_DELIVERY_CONFIRMATION_TIMEOUT_MS);
      cancelConfirmation = () => release(false);

      // A deadline releases queued work while the handler continues running.
      void confirmGradeDelivery(
        mountElement,
        data.artifactAccess.artifact.id,
        runtime,
        handlerElement,
      ).then((confirmed) => {
        if (!frame.isActive()) return;
        pendingConfirmation = undefined;
        cancelConfirmation = undefined;
        gradeDeliveryConfirmed = confirmed;
        release(confirmed);
      });
    });
    pendingConfirmation = confirmation;
    return confirmation;
  }

  const sessionId = createXBlockSessionId();
  const initPayload = buildXBlockInnerInitPayload({
    view: "student",
    data,
    document: mountElement.ownerDocument,
    defaultMediaContext: "runtime",
  });

  const frame = createIsolatedScaffoldFrame({
    container: mountElement,
    innerUrl: data.innerUrl,
    sessionId,
    title: "Scaffold content",
    minHeight: 0,
    initPayload,
    onDestroy() {
      cancelConfirmation?.();
      cancelConfirmation = undefined;
      pendingConfirmation = undefined;
    },
    onRequest(request, bridge) {
      if (!accessAllowed) {
        bridge.sendFailureResponse({
          requestId: request.requestId,
          error: createXBlockBridgeError(
            "invalid_request",
            "Scaffold content access is unavailable.",
          ),
        });
        return;
      }
      const gradeDependent = gradeDependentRequests.has(request.messageType);
      const confirmation = gradeDependent
        ? (pendingConfirmation ??
          (gradeDeliveryConfirmed ? Promise.resolve(true) : startConfirmation()))
        : bootstrapGradeDelivery;
      void confirmation
        .then((confirmed) => {
          if (!frame.isActive()) return;
          if (!confirmed && gradeDependent) {
            bridge.sendFailureResponse({
              requestId: request.requestId,
              error: createXBlockBridgeError(
                "grade_delivery_unconfirmed",
                "Open edX grade delivery could not be confirmed. Please try again.",
              ),
            });
            return;
          }
          return respondToXBlockBridgeRequest(request, bridge, {
            runtime,
            element: handlerElement,
            artifactId: data.artifactAccess.artifact.id,
          });
        })
        .catch((error: unknown) =>
          console.error("Failed to send Scaffold learner bridge response", error),
        );
    },
  });
  const bootstrapGradeDelivery =
    accessAllowed && frame.isActive() ? startConfirmation() : Promise.resolve(false);
  return frame;
}

function confirmGradeDelivery(
  mount: Element,
  artifactId: string,
  runtime: XBlockRuntime,
  element: XBlockHandlerElement,
): Promise<boolean> {
  let retries = gradeRetriesByMount.get(mount);
  if (!retries) {
    retries = new Map();
    gradeRetriesByMount.set(mount, retries);
  }
  const pending = retries.get(artifactId);
  if (pending) return pending;

  // A replacement frame for the same block shares its unfinished host request.
  const flight = retryGradeDelivery(runtime, element).finally(() => retries.delete(artifactId));
  retries.set(artifactId, flight);
  return flight;
}

async function retryGradeDelivery(
  runtime: XBlockRuntime,
  element: XBlockHandlerElement,
): Promise<boolean> {
  try {
    const response = await xblockPost(runtime, element, "retry_assessment_grade_delivery", {});
    if (
      !isRecord(response) ||
      response.success !== true ||
      (response.deliveryStatus !== null &&
        response.deliveryStatus !== "pending" &&
        response.deliveryStatus !== "delivered" &&
        response.deliveryStatus !== "failed")
    ) {
      throw new XBlockHandlerError("XBlock grade delivery returned an invalid response", response);
    }
    // Even a recorded failed delivery confirms the handler has finished.
    return true;
  } catch (error) {
    console.error("Scaffold could not retry Open edX grade delivery", error);
    return false;
  }
}
