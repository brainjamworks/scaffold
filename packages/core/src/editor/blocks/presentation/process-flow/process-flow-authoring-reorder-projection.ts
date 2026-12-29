import type { MovementTargetAxis } from "@/editor/movement/model/movement-target";
import {
  createAuthoringContainedReorderProjection,
  resolveAuthoringNodeViewSiblingElements,
} from "@/editor/movement/view/authoring-contained-reorder-projection";
import type { AuthoringContainedMovementProjection } from "@/editor/movement/view/authoring-movement-presentation";

export function createProcessFlowAuthoringReorderProjection(
  getSourceElement: () => HTMLElement | null,
  axis: MovementTargetAxis,
): AuthoringContainedMovementProjection {
  return createAuthoringContainedReorderProjection({
    axis,
    getSiblingElements: (sourceElement) => {
      // Drop geometry comes from the slots. Only their visual children move.
      const sourceSlot = sourceElement.parentElement;
      const HTMLElementConstructor = sourceElement.ownerDocument.defaultView?.HTMLElement;
      if (!sourceSlot || !HTMLElementConstructor) return [];
      return resolveAuthoringNodeViewSiblingElements(sourceSlot, (element) =>
        element.classList.contains("sc-course-process-flow__step-slot"),
      ).flatMap((slot) =>
        Array.from(slot.children).filter(
          (child): child is HTMLElement =>
            child instanceof HTMLElementConstructor &&
            child.getAttribute("data-node") === "process-flow-step",
        ),
      );
    },
    getSourceElement,
  });
}
