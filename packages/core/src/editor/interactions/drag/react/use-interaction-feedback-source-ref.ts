import { useCallback, useRef } from "react";

const feedbackOwnerAttribute = "data-scaffold-drag-feedback";

export function useInteractionFeedbackSourceRef(register: (element: Element | null) => void) {
  const current = useRef<Element | null>(null);
  return useCallback(
    (element: Element | null) => {
      if (current.current !== element) {
        current.current?.removeAttribute(feedbackOwnerAttribute);
        current.current = element;
        // Feedback copies source attributes to its placeholder. An attribute
        // survives React updates to the registered element's className.
        element?.setAttribute(feedbackOwnerAttribute, "source");
      }
      register(element);
    },
    [register],
  );
}
