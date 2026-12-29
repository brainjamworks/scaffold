import {
  createAuthoringContainedReorderProjection,
  resolveAuthoringNodeViewSiblingElements,
} from "@/editor/movement/view/authoring-contained-reorder-projection";
import type { AuthoringContainedMovementProjection } from "@/editor/movement/view/authoring-movement-presentation";

const ILLUSTRATED_EXPLANATION_AUTHORING_SECTION_SELECTOR =
  '[data-authoring-frame="section"][data-layout-kind="illustrated-explanation"]';

export function createIllustratedExplanationAuthoringReorderProjection(
  getSourceElement: () => HTMLElement | null,
): AuthoringContainedMovementProjection {
  return createAuthoringContainedReorderProjection({
    axis: "vertical",
    getSiblingElements: illustratedExplanationSiblingElements,
    getSourceElement,
  });
}

function illustratedExplanationSiblingElements(sourceElement: HTMLElement): HTMLElement[] {
  return resolveAuthoringNodeViewSiblingElements(sourceElement, (element) =>
    element.matches(ILLUSTRATED_EXPLANATION_AUTHORING_SECTION_SELECTOR),
  );
}

export function resolveIllustratedExplanationAuthoringSectionElement(
  nodeViewElement: HTMLElement | null,
): HTMLElement | null {
  if (!nodeViewElement) return null;
  if (nodeViewElement.matches(ILLUSTRATED_EXPLANATION_AUTHORING_SECTION_SELECTOR)) {
    return nodeViewElement;
  }
  return nodeViewElement.querySelector<HTMLElement>(
    `:scope > ${ILLUSTRATED_EXPLANATION_AUTHORING_SECTION_SELECTOR}`,
  );
}
