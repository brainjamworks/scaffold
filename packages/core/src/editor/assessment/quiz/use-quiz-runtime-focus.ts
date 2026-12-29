import { useLayoutEffect, useRef, type RefObject } from "react";

const QUESTION_STAGE =
  "[data-quiz-question-stage]:not(.sc-course-quiz__stage--hidden), [data-full-slide-question-stage]";
const HIDDEN = '[hidden], [inert], [aria-hidden="true"], .sc-course-quiz__stage--hidden';

export function useQuizRuntimeFocus(
  rootRef: RefObject<HTMLElement | null>,
  activeQuestionId: string | null,
  pending: boolean,
) {
  const focusedRef = useRef<HTMLElement | null>(null);
  const waitingRef = useRef(false);
  const previousQuestionId = useRef(activeQuestionId);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const document = root?.ownerDocument;
    if (!root || !document) return;

    const trackFocus = () => {
      const active = document.activeElement;
      focusedRef.current =
        active instanceof HTMLElement && active.closest("[data-quiz-view-id]") === root
          ? active
          : null;
      waitingRef.current = false;
    };
    const clearFocus = () => {
      focusedRef.current = null;
      waitingRef.current = false;
    };
    const releaseOnOutsidePress = (event: PointerEvent) => {
      if (!event.composedPath().includes(root)) clearFocus();
    };
    trackFocus();
    document.addEventListener("focusin", trackFocus);
    document.addEventListener("pointerdown", releaseOnOutsidePress, true);
    document.defaultView?.addEventListener("blur", clearFocus);
    return () => {
      document.removeEventListener("focusin", trackFocus);
      document.removeEventListener("pointerdown", releaseOnOutsidePress, true);
      document.defaultView?.removeEventListener("blur", clearFocus);
    };
  }, [rootRef]);

  useLayoutEffect(() => {
    const questionChanged = previousQuestionId.current !== activeQuestionId;
    previousQuestionId.current = activeQuestionId;
    const root = rootRef.current;
    const focused = focusedRef.current;
    if (!root || !focused || root.closest(HIDDEN)) return;

    const document = root.ownerDocument;
    const active = document.activeElement;
    if (active && active !== focused && active !== document.body) return;

    const usable =
      root.contains(focused) && !focused.matches(":disabled") && !focused.closest(HIDDEN);
    const navigated = questionChanged && focused.hasAttribute("data-quiz-question-navigation");
    const recovery = root.querySelector<HTMLElement>('[data-quiz-focus="recovery"]');
    const timesUp = root.querySelector<HTMLElement>('[data-quiz-focus="times-up"]');
    if (usable && !navigated && !(focused === timesUp && recovery)) {
      if (waitingRef.current && active === document.body) focused.focus({ preventScroll: true });
      waitingRef.current = false;
      if (document.activeElement !== focused) focusedRef.current = null;
      return;
    }

    const summary = root.querySelector<HTMLElement>('[data-quiz-focus="summary"]');

    // Keep ownership through native disabling or removal while the request is pending.
    if (pending && !recovery && !summary && !timesUp) {
      waitingRef.current = true;
      return;
    }

    const target =
      recovery ??
      summary ??
      timesUp ??
      root.querySelector<HTMLElement>(QUESTION_STAGE) ??
      root.querySelector<HTMLElement>('[data-quiz-focus="request-error"]');
    target?.focus({ preventScroll: true });
  });
}
