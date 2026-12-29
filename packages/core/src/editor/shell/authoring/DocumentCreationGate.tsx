import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, type MouseEvent, type Ref } from "react";

import { Pill } from "@/ui/components/app/Pill/Pill";

import {
  listDocumentCreationChoices,
  type ActivityCreationPresetId,
  type DocumentCreationCapabilities,
  type DocumentCreationCatalogSupport,
  type DocumentCreationChoice,
  type DocumentCreationIntent,
  type DocumentCreationRequest,
} from "./document-creation-recipes";
import "./DocumentCreationGate.css";

export type {
  ActivityCreationPresetId,
  DocumentCreationCapabilities,
  DocumentCreationCatalogSupport,
  DocumentCreationIntent,
  DocumentCreationRequest,
} from "./document-creation-recipes";

export type DocumentCreationState = "idle" | "creating" | "saving" | "error";

export interface DocumentCreationGateProps {
  onCreate: (request: DocumentCreationRequest) => void;
  state: DocumentCreationState;
  capabilities?: Partial<DocumentCreationCapabilities>;
  catalogSupport?: DocumentCreationCatalogSupport;
  onCancel?: () => void;
  rootRef?: Ref<HTMLElement>;
}

export function DocumentCreationGate({
  onCreate,
  state,
  capabilities,
  catalogSupport,
  onCancel,
  rootRef,
}: DocumentCreationGateProps) {
  const disabled = state === "creating" || state === "saving";
  const initiator = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const ownerDocument = status.current?.ownerDocument;
    function releaseFocus(event: FocusEvent) {
      if (
        initiator.current &&
        event.target !== initiator.current &&
        event.target !== status.current &&
        event.target !== cancel.current
      ) {
        initiator.current = null;
      }
    }

    // Remember an external focus move even if that control later disappears or blurs.
    ownerDocument?.addEventListener("focusin", releaseFocus, true);
    return () => ownerDocument?.removeEventListener("focusin", releaseFocus, true);
  }, []);

  useLayoutEffect(() => {
    const button = initiator.current;
    if (!button) return;

    const { activeElement, body } = button.ownerDocument;
    const focusBelongsToAttempt =
      activeElement === body ||
      activeElement === button ||
      activeElement === status.current ||
      activeElement === cancel.current;

    if (focusBelongsToAttempt) {
      (disabled ? (cancel.current ?? status.current) : button)?.focus();
    }
    if (!disabled) initiator.current = null;
  }, [disabled, state]);

  function startCreation(request: DocumentCreationRequest, event: MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    const { activeElement, body } = button.ownerDocument;
    initiator.current = activeElement === button || activeElement === body ? button : null;
    onCreate(request);
  }

  const allChoices = listDocumentCreationChoices(capabilities, catalogSupport);
  const showActivityChoice = capabilities?.activityCreation !== undefined;
  const visibleChoices = allChoices.filter(
    (choice) => choice.recipe.intent !== "activity" || showActivityChoice,
  );

  return (
    <main
      aria-labelledby="sc-document-creation-gate-title"
      className="sc-document-creation-gate"
      data-testid="document-creation-gate"
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && state === "creating" && onCancel) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <section className="sc-document-creation-gate__content">
        <div className="sc-document-creation-gate__header">
          <h1 id="sc-document-creation-gate-title">Choose a format</h1>
          <p className="sc-document-creation-gate__intro">
            Choose how learners will move through your content.
          </p>
        </div>

        <div
          aria-busy={disabled || undefined}
          className="sc-document-creation-gate__options"
          data-option-count={visibleChoices.length}
        >
          {visibleChoices.map((choice) => (
            <DocumentCreationChoiceCard
              choice={choice}
              disabled={disabled}
              key={choice.recipe.intent}
              onCreate={startCreation}
            />
          ))}
        </div>

        <div className="sc-document-creation-gate__status-row" data-active={disabled}>
          <p
            aria-atomic="true"
            aria-live="polite"
            className="sc-document-creation-gate__status"
            ref={status}
            role={disabled ? "status" : undefined}
            tabIndex={-1}
          >
            {state === "creating"
              ? "Creating document..."
              : state === "saving"
                ? "Saving document..."
                : null}
          </p>
          {state === "creating" && onCancel ? (
            <button
              className="sc-document-creation-gate__cancel"
              onClick={onCancel}
              ref={cancel}
              type="button"
            >
              Cancel
            </button>
          ) : null}
        </div>

        {state === "error" ? (
          <p className="sc-document-creation-gate__error" role="alert">
            Document could not be created. Try again.
          </p>
        ) : null}
      </section>
    </main>
  );
}

function DocumentCreationChoiceCard({
  choice,
  disabled,
  onCreate,
}: {
  choice: DocumentCreationChoice;
  disabled: boolean;
  onCreate: (request: DocumentCreationRequest, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  if (choice.status === "available" && !("starters" in choice)) {
    const recipe = choice.recipe;
    return (
      <button
        aria-describedby={`sc-document-creation-gate-${recipe.intent}-description`}
        aria-label={recipe.actionLabel}
        className="sc-document-creation-gate__option"
        data-availability="available"
        data-intent={recipe.intent}
        disabled={disabled}
        onClick={(event) => {
          if (disabled) return;
          onCreate({ intent: recipe.intent }, event);
        }}
        type="button"
      >
        <DocumentFormatPreview intent={recipe.intent} />
        <span className="sc-document-creation-gate__option-copy">
          <span className="sc-document-creation-gate__option-heading">
            <span className="sc-document-creation-gate__option-label">{recipe.label}</span>
            {recipe.badge ? (
              <Pill size="sm" variant="neutral">
                {recipe.badge}
              </Pill>
            ) : null}
          </span>
          <span
            className="sc-document-creation-gate__option-description"
            id={`sc-document-creation-gate-${recipe.intent}-description`}
          >
            <span>{recipe.description}</span>
            {recipe.note ? (
              <span className="sc-document-creation-gate__option-note">{recipe.note}</span>
            ) : null}
          </span>
        </span>
        <ArrowRight aria-hidden className="sc-document-creation-gate__option-arrow" size={20} />
      </button>
    );
  }

  const recipe = choice.recipe;
  if (choice.status === "unavailable") {
    return (
      <section
        aria-disabled="true"
        aria-labelledby={`sc-document-creation-gate-${recipe.intent}-label`}
        aria-describedby={`sc-document-creation-gate-${recipe.intent}-description`}
        className="sc-document-creation-gate__option sc-document-creation-gate__option--unavailable"
        data-availability="unavailable"
        data-intent={recipe.intent}
        data-unavailable-reason={choice.reason}
      >
        <DocumentFormatPreview intent={recipe.intent} />
        <span className="sc-document-creation-gate__option-copy">
          <span className="sc-document-creation-gate__option-heading">
            <span
              className="sc-document-creation-gate__option-label"
              id={`sc-document-creation-gate-${recipe.intent}-label`}
            >
              {recipe.label}
            </span>
            <Pill size="sm" variant="neutral">
              {recipe.unavailableLabel}
            </Pill>
          </span>
          <span
            className="sc-document-creation-gate__option-description"
            id={`sc-document-creation-gate-${recipe.intent}-description`}
          >
            <span>{recipe.description}</span>
            <span className="sc-document-creation-gate__option-note">{choice.message}</span>
          </span>
        </span>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={`sc-document-creation-gate-${recipe.intent}-label`}
      aria-describedby={`sc-document-creation-gate-${recipe.intent}-description`}
      className="sc-document-creation-gate__option sc-document-creation-gate__option--activity"
      data-availability="available"
      data-intent={recipe.intent}
    >
      <DocumentFormatPreview intent={recipe.intent} />
      <div className="sc-document-creation-gate__option-copy sc-document-creation-gate__option-copy--activity">
        <span className="sc-document-creation-gate__option-heading">
          <span
            className="sc-document-creation-gate__option-label"
            id={`sc-document-creation-gate-${recipe.intent}-label`}
          >
            {recipe.label}
          </span>
        </span>
        <span
          className="sc-document-creation-gate__option-description"
          id={`sc-document-creation-gate-${recipe.intent}-description`}
        >
          <span>{recipe.description}</span>
        </span>
        <div className="sc-document-creation-gate__starter-actions">
          {choice.starters.map((starterChoice) => {
            const { starter } = starterChoice;
            const starterUnavailable = starterChoice.status === "unavailable";
            const starterDisabled = disabled || starterUnavailable;
            return (
              <button
                aria-label={starter.actionLabel}
                className="sc-document-creation-gate__starter-button"
                data-activity-preset={starter.id}
                data-availability={starterChoice.status}
                disabled={starterDisabled}
                key={starter.id}
                onClick={(event) => {
                  if (starterDisabled) return;
                  onCreate(
                    { intent: "activity", presetId: starter.id satisfies ActivityCreationPresetId },
                    event,
                  );
                }}
                type="button"
              >
                <span className="sc-document-creation-gate__starter-copy">
                  <span className="sc-document-creation-gate__starter-label">{starter.label}</span>
                  <span className="sc-document-creation-gate__starter-description">
                    {starterUnavailable ? "Unavailable in this host." : starter.description}
                  </span>
                </span>
                {starterUnavailable ? (
                  <Pill size="sm" variant="neutral">
                    {recipe.unavailableLabel}
                  </Pill>
                ) : (
                  <ArrowRight
                    aria-hidden
                    className="sc-document-creation-gate__starter-arrow"
                    size={16}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function DocumentFormatPreview({ intent }: { intent: DocumentCreationIntent }) {
  return (
    <span aria-hidden className="sc-document-creation-gate__format-preview" data-intent={intent}>
      {intent === "flow" ? (
        <span className="sc-document-creation-gate__page-sheet">
          <span />
          <span />
          <span />
          <span />
        </span>
      ) : intent === "slides" ? (
        <span className="sc-document-creation-gate__slide-frame">
          <span className="sc-document-creation-gate__slide-title" />
          <span className="sc-document-creation-gate__slide-columns">
            <span />
            <span />
          </span>
          <span className="sc-document-creation-gate__slide-progress" />
        </span>
      ) : (
        <span className="sc-document-creation-gate__activity-card">
          <span className="sc-document-creation-gate__activity-prompt" />
          <span className="sc-document-creation-gate__activity-choices">
            <span />
            <span />
          </span>
        </span>
      )}
    </span>
  );
}
