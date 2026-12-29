import {
  createAuthoringContainedReorderProjection,
  resolveAuthoringNodeViewSiblingElements,
} from "@/editor/movement/view/authoring-contained-reorder-projection";
import type { AuthoringContainedMovementProjection } from "@/editor/movement/view/authoring-movement-presentation";

const EDITORIAL_LEAD_AUTHORING_SECTION_SELECTOR =
  '[data-authoring-frame="section"][data-layout-kind="editorial-lead"]';

export function createEditorialLeadAuthoringReorderProjection(
  getSourceElement: () => HTMLElement | null,
): AuthoringContainedMovementProjection {
  return createAuthoringContainedReorderProjection({
    axis: "vertical",
    getSiblingElements: editorialLeadSiblingElements,
    getSourceElement,
  });
}

function editorialLeadSiblingElements(sourceElement: HTMLElement): HTMLElement[] {
  return resolveAuthoringNodeViewSiblingElements(sourceElement, (element) =>
    element.matches(EDITORIAL_LEAD_AUTHORING_SECTION_SELECTOR),
  );
}

export function resolveEditorialLeadAuthoringSectionElement(
  nodeViewElement: HTMLElement | null,
): HTMLElement | null {
  if (!nodeViewElement) return null;
  if (nodeViewElement.matches(EDITORIAL_LEAD_AUTHORING_SECTION_SELECTOR)) return nodeViewElement;
  return nodeViewElement.querySelector<HTMLElement>(
    `:scope > ${EDITORIAL_LEAD_AUTHORING_SECTION_SELECTOR}`,
  );
}
