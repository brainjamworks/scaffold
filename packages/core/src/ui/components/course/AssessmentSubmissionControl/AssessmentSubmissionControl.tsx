import { CheckIcon } from "@phosphor-icons/react";
import { Button } from "@radix-ui/themes";
import {
  useId,
  useLayoutEffect,
  useRef,
  type ComponentRef,
  type FocusEvent,
  type MouseEvent,
} from "react";

import "./AssessmentSubmissionControl.css";

export type AssessmentSubmissionActionHandler = () => void | Promise<void>;

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

export function areActionKeysEqual(
  left: unknown,
  right: unknown,
  seenPairs?: WeakMap<object, WeakSet<object>>,
): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return false;
  }

  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }

  const leftIsArray = Array.isArray(left);
  const rightIsArray = Array.isArray(right);
  if (leftIsArray || rightIsArray) {
    if (!leftIsArray || !rightIsArray || left.length !== right.length) return false;
    const pairs = seenPairs ?? new WeakMap<object, WeakSet<object>>();
    let seenForLeft = pairs.get(left);
    if (seenForLeft?.has(right)) return true;
    if (!seenForLeft) {
      seenForLeft = new WeakSet<object>();
      pairs.set(left, seenForLeft);
    }
    seenForLeft.add(right);
    for (let index = 0; index < left.length; index += 1) {
      if (!areActionKeysEqual(left[index], right[index], pairs)) return false;
    }
    return true;
  }

  if (!isPlainObject(left) || !isPlainObject(right)) {
    return false;
  }

  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;

  const pairs = seenPairs ?? new WeakMap<object, WeakSet<object>>();
  let seenForLeft = pairs.get(left);
  if (seenForLeft?.has(right)) return true;
  if (!seenForLeft) {
    seenForLeft = new WeakSet<object>();
    pairs.set(left, seenForLeft);
  }
  seenForLeft.add(right);

  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) return false;
    if (!areActionKeysEqual(left[key], right[key], pairs)) return false;
  }
  return true;
}

type AssessmentSubmissionControlProps =
  | {
      state: "submit";
      disabled: boolean;
      disabledReason?: string | undefined;
      actionKey?: unknown;
      onAction: AssessmentSubmissionActionHandler;
    }
  | {
      state: "retry";
      disabled?: boolean | undefined;
      actionKey?: unknown;
      onAction: AssessmentSubmissionActionHandler;
    }
  | {
      state: "correct" | "submitted";
    };

/** Course-owned standalone-assessment submit, retry, and terminal response seam. */
export function AssessmentSubmissionControl(props: AssessmentSubmissionControlProps) {
  const disabledReasonId = useId();
  const isAction = "onAction" in props;
  const actionState = isAction ? props.state : null;
  const isDisabled = isAction ? (props.disabled ?? false) : false;
  const actionKey = isAction ? props.actionKey : undefined;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<ComponentRef<typeof Button> | null>(null);
  const wasFocusedWhileEnabledRef = useRef(false);
  const restoreFocusOnEnableRef = useRef(false);
  const previousDisabledRef = useRef(isDisabled);
  const previousActionStateRef = useRef(actionState);
  const previousTokenDisabledRef = useRef(isDisabled);
  const previousTokenActionStateRef = useRef(actionState);
  const previousActionKeyRef = useRef(actionKey);
  const actionInFlightTokenRef = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    const wasDisabled = previousTokenDisabledRef.current;
    const previousActionState = previousTokenActionStateRef.current;
    const actionKeyChanged = !areActionKeysEqual(previousActionKeyRef.current, actionKey);
    previousTokenDisabledRef.current = isDisabled;
    previousTokenActionStateRef.current = actionState;
    previousActionKeyRef.current = actionKey;

    if (
      !isAction ||
      previousActionState !== actionState ||
      (wasDisabled && !isDisabled) ||
      actionKeyChanged
    ) {
      actionInFlightTokenRef.current = null;
    }
  }, [actionKey, actionState, isAction, isDisabled]);

  useLayoutEffect(() => {
    const wasDisabled = previousDisabledRef.current;
    const previousActionState = previousActionStateRef.current;
    previousDisabledRef.current = isDisabled;
    previousActionStateRef.current = actionState;

    if (!isAction) {
      const wrapper = wrapperRef.current;
      if (wrapper && (wasFocusedWhileEnabledRef.current || restoreFocusOnEnableRef.current)) {
        const { activeElement, body, documentElement } = wrapper.ownerDocument;
        if (!activeElement || activeElement === body || activeElement === documentElement) {
          wrapper.focus({ preventScroll: true });
        }
      }
      wasFocusedWhileEnabledRef.current = false;
      restoreFocusOnEnableRef.current = false;
      return;
    }

    const button = buttonRef.current;
    if (!button) return;
    const ownerDocument = button.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;

    if (!wasDisabled && isDisabled) {
      if (previousActionState === actionState && wasFocusedWhileEnabledRef.current) {
        restoreFocusOnEnableRef.current = true;
      }
      wasFocusedWhileEnabledRef.current = false;
    } else if (wasDisabled && !isDisabled && restoreFocusOnEnableRef.current) {
      restoreFocusOnEnableRef.current = false;
      const active = ownerDocument.activeElement;
      const focusDropped =
        !active || active === ownerDocument.body || active === ownerDocument.documentElement;
      if (focusDropped) {
        button.focus({ preventScroll: true });
      }
      wasFocusedWhileEnabledRef.current = ownerDocument.activeElement === button;
    }

    if (!isDisabled || !restoreFocusOnEnableRef.current) return;

    const cancelFocusRestore = () => {
      restoreFocusOnEnableRef.current = false;
    };

    const handleDocumentFocusIn = (event: globalThis.FocusEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        target !== buttonRef.current &&
        target !== ownerDocument.body &&
        target !== ownerDocument.documentElement
      ) {
        cancelFocusRestore();
      }
    };

    const handleDocumentPointerInteraction = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !wrapperRef.current?.contains(target)) {
        cancelFocusRestore();
      }
    };

    ownerDocument.addEventListener("focusin", handleDocumentFocusIn, true);
    ownerDocument.addEventListener("pointerdown", handleDocumentPointerInteraction, true);
    ownerDocument.addEventListener("mousedown", handleDocumentPointerInteraction, true);
    ownerWindow?.addEventListener("blur", cancelFocusRestore);

    return () => {
      ownerDocument.removeEventListener("focusin", handleDocumentFocusIn, true);
      ownerDocument.removeEventListener("pointerdown", handleDocumentPointerInteraction, true);
      ownerDocument.removeEventListener("mousedown", handleDocumentPointerInteraction, true);
      ownerWindow?.removeEventListener("blur", cancelFocusRestore);
    };
  }, [actionState, isAction, isDisabled]);

  if (isAction) {
    const isSubmit = props.state === "submit";
    const disabledReason = isSubmit && isDisabled ? props.disabledReason : undefined;

    const handleFocus = (event: FocusEvent<HTMLButtonElement>) => {
      if (!event.currentTarget.disabled) {
        wasFocusedWhileEnabledRef.current = true;
      }
    };

    const handleBlur = (event: FocusEvent<HTMLButtonElement>) => {
      if (!event.currentTarget.disabled) {
        wasFocusedWhileEnabledRef.current = false;
      }
    };

    const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
      if (isDisabled || actionInFlightTokenRef.current !== null) return;
      if (event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
        wasFocusedWhileEnabledRef.current = true;
      }

      const token = Symbol("assessment-submission-action");
      actionInFlightTokenRef.current = token;
      const releaseToken = () => {
        if (actionInFlightTokenRef.current === token) {
          actionInFlightTokenRef.current = null;
        }
      };

      let outcome: void | Promise<void>;
      try {
        outcome = props.onAction();
      } catch (error) {
        releaseToken();
        throw error;
      }

      if (outcome && typeof outcome.then === "function") {
        void Promise.resolve(outcome).then(
          () => {
            releaseToken();
          },
          (error) => {
            releaseToken();
            throw error;
          },
        );
      } else {
        queueMicrotask(releaseToken);
      }
    };

    return (
      <div ref={wrapperRef} className="sc-course-assessment-submission-control">
        <Button
          ref={buttonRef}
          type="button"
          size="3"
          variant="solid"
          className="sc-course-assessment-submission-control__button"
          data-assessment-submission-action={props.state}
          disabled={isDisabled}
          aria-describedby={disabledReason ? disabledReasonId : undefined}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onClick={handleClick}
        >
          {isSubmit ? "Submit" : "Try again"}
        </Button>
        {disabledReason ? (
          <span
            id={disabledReasonId}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sc-sr-only"
          >
            {disabledReason}
          </span>
        ) : null}
      </div>
    );
  }

  const label = props.state === "correct" ? "Correct" : "Submitted";

  return (
    <div
      ref={wrapperRef}
      className="sc-course-assessment-submission-control"
      role="group"
      aria-label={label}
      tabIndex={-1}
    >
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-label={label}
        className="sc-course-assessment-submission-control__status"
        data-assessment-submission-status={props.state}
      >
        {props.state === "correct" ? (
          <CheckIcon
            size="1em"
            weight="bold"
            className="sc-course-assessment-submission-control__status-icon"
            aria-hidden
          />
        ) : null}
        <span>{label}</span>
      </span>
    </div>
  );
}
