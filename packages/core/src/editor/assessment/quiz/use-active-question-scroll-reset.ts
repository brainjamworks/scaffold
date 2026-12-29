import { useLayoutEffect, useRef } from "react";

const QUESTION_FRAME_SELECTOR =
  '[data-authoring-frame="block"][data-bounded-placement="fill"][data-id], [data-runtime-frame="block"][data-bounded-placement="fill"][data-id]';
const BOUNDED_RESPONSE_LANE_SELECTOR = "[data-bounded-scroll]";

export function useActiveQuestionScrollReset<T extends HTMLElement = HTMLElement>(
  activeQuestionId: string | null,
  runtimeStatus?: "not_started" | "in_progress" | "completed" | "expired",
) {
  const quizRootRef = useRef<T | null>(null);

  useLayoutEffect(() => {
    const quizRoot = quizRootRef.current;
    if (!quizRoot || !activeQuestionId) return;

    const activeFrame = Array.from(
      quizRoot.querySelectorAll<HTMLElement>(QUESTION_FRAME_SELECTOR),
    ).find((frame) => frame.dataset.id === activeQuestionId);
    if (!activeFrame) return;

    for (const lane of activeFrame.querySelectorAll<HTMLElement>(BOUNDED_RESPONSE_LANE_SELECTOR)) {
      lane.scrollTop = 0;
    }
  }, [activeQuestionId, runtimeStatus]);

  return quizRootRef;
}
