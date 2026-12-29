import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import {
  ArrowCounterClockwiseIcon as ArrowCounterClockwise,
  EyeIcon as Eye,
  EyeSlashIcon as EyeSlash,
  LightbulbIcon as Lightbulb,
} from "@phosphor-icons/react";
import { REVEAL_REFLECT_MAX_REFLECTION_LENGTH } from "@scaffold/contracts";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";

import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import { useLearnerActivityPort } from "@/host/providers/ScaffoldServicesProvider";
import { useUiLocale } from "@/host/providers/UiLocaleProvider";
import { useLearnerActivityRuntime } from "@/runtime/learner-activity";
import { useScopedLearnerActivityApi } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";

import { REVEAL_REFLECT_NODE } from "./content";
import {
  EMPTY_REVEAL_REFLECT_STATE,
  REVEAL_REFLECT_INITIAL_ACTIVITY,
  REVEAL_REFLECT_SAVE_ERROR_ALERT,
  clampUnicodeCodePoints,
  countUnicodeCodePoints,
  parseRevealReflectData,
  readNodeId,
  readRevealReflectActivityData,
  resolveRevealReflectPersistenceView,
  retryRevealReflectSave,
} from "./runtime-shared";
import "./RevealReflect.css";

export function RevealReflectRuntimeView(props: NodeViewProps) {
  const data = parseRevealReflectData(props.node.attrs["data"]);
  const blockId = readNodeId(props.node);
  const learnerActivityPort = useLearnerActivityPort();
  const activityStore = useScopedLearnerActivityApi();

  const activity = useLearnerActivityRuntime({
    activityKind: "reveal_reflect",
    blockId,
    initial: REVEAL_REFLECT_INITIAL_ACTIVITY,
  });

  const sectionRef = useRef<HTMLElement | null>(null);
  const retryButtonRef = useRef<HTMLButtonElement | null>(null);
  const retryRequestedRef = useRef(false);
  const normalizedBlockId = activity.blockId;
  const hasPort = learnerActivityPort !== null && normalizedBlockId.length > 0;
  const { status: persistenceStatus, generation: persistenceGeneration } = activity.persistence;
  const [failedSaveScope, setFailedSaveScope] = useState<{
    readonly blockId: string;
    readonly generation: number;
  } | null>(() =>
    normalizedBlockId && persistenceStatus === "error"
      ? { blockId: normalizedBlockId, generation: persistenceGeneration }
      : null,
  );
  const [recoveryAnnouncement, setRecoveryAnnouncement] = useState("");
  const [observedPersistence, setObservedPersistence] = useState({
    blockId: normalizedBlockId,
    generation: persistenceGeneration,
    status: persistenceStatus,
  });

  if (
    observedPersistence.blockId !== normalizedBlockId ||
    observedPersistence.generation !== persistenceGeneration ||
    observedPersistence.status !== persistenceStatus
  ) {
    setObservedPersistence({
      blockId: normalizedBlockId,
      generation: persistenceGeneration,
      status: persistenceStatus,
    });
    if (!normalizedBlockId || persistenceStatus === "unavailable") {
      setFailedSaveScope(null);
      setRecoveryAnnouncement("");
    } else if (persistenceStatus === "error") {
      setFailedSaveScope({ blockId: normalizedBlockId, generation: persistenceGeneration });
      setRecoveryAnnouncement("");
    } else if (persistenceStatus === "idle") {
      if (failedSaveScope?.blockId === normalizedBlockId) {
        setRecoveryAnnouncement("Changes saved.");
      }
      setFailedSaveScope(null);
    }
  }

  useEffect(() => {
    if (!normalizedBlockId || persistenceStatus === "unavailable") {
      retryRequestedRef.current = false;
      return;
    }
    if (!retryRequestedRef.current) return;

    if (persistenceStatus === "error") {
      retryRequestedRef.current = false;
      if (document.activeElement === null || document.activeElement === document.body) {
        retryButtonRef.current?.focus({ preventScroll: true });
      }
    } else if (persistenceStatus === "idle") {
      retryRequestedRef.current = false;
      if (document.activeElement === null || document.activeElement === document.body) {
        sectionRef.current
          ?.querySelector<HTMLElement>(
            ".sc-course-reveal-reflect__textarea, .sc-course-reveal-reflect__toggle",
          )
          ?.focus({ preventScroll: true });
      }
    }
  }, [normalizedBlockId, persistenceGeneration, persistenceStatus]);

  const state = readRevealReflectActivityData(activity.activity?.data);
  const completed = activity.activity?.completed ?? false;
  const hasReflection = state.reflection.trim().length > 0;
  const hasProgress = state.revealed || state.reflection.length > 0 || completed;
  const showReset = data.showReset && blockId !== null && hasProgress;

  const persistenceView = resolveRevealReflectPersistenceView({
    hasPort,
    hasRecord: activity.activity !== null,
    persistence: activity.persistence,
    updatedAt: activity.activity?.updatedAt ?? null,
    hasReflection,
    completed,
  });

  const isRetryingAfterFailure =
    persistenceStatus === "pending" &&
    failedSaveScope !== null &&
    failedSaveScope.blockId === normalizedBlockId &&
    persistenceGeneration > failedSaveScope.generation;

  const handleReset = (button: HTMLButtonElement) => {
    if (!blockId) return;
    if (button.ownerDocument.activeElement === button) {
      sectionRef.current
        ?.querySelector<HTMLTextAreaElement>(".sc-course-reveal-reflect__textarea")
        ?.focus();
    }
    activity.updateActivity({
      data: { ...EMPTY_REVEAL_REFLECT_STATE },
      completed: false,
      learningEvent: null,
    });
  };

  const handleRetrySave = () => {
    if (!hasPort || !activityStore) return;
    const liveSave = activityStore.getState().saves[normalizedBlockId];
    if (liveSave?.status !== "error") return;
    const nextScope = { blockId: normalizedBlockId, generation: liveSave.generation };
    setFailedSaveScope(nextScope);
    if (retryRevealReflectSave(activityStore, normalizedBlockId)) {
      retryRequestedRef.current = true;
      setRecoveryAnnouncement("");
    }
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Reveal and reflect"
      className="sc-course-reveal-reflect__surface"
      data-revealed={state.revealed ? "true" : "false"}
      data-completed={completed ? "true" : "false"}
      data-persistence-phase={persistenceView.phase}
    >
      <header contentEditable={false} className="sc-course-reveal-reflect__header">
        <div className="sc-course-reveal-reflect__title-group">
          <span aria-hidden="true" className="sc-course-reveal-reflect__icon">
            <Lightbulb size={16} weight="duotone" />
          </span>
          <span className="sc-course-reveal-reflect__title">Reveal &amp; Reflect</span>
        </div>
        <div className="sc-course-reveal-reflect__header-actions">
          <span
            className="sc-course-reveal-reflect__status"
            data-course-state={persistenceView.statusCourseState}
            data-persistence-phase={persistenceView.phase}
          >
            {persistenceView.statusLabel}
          </span>
          {showReset ? (
            <button
              type="button"
              className="sc-course-reveal-reflect__reset"
              aria-label="Reset reveal and reflect"
              onClick={(event) => handleReset(event.currentTarget)}
            >
              <ArrowCounterClockwise size={14} aria-hidden="true" />
              <span>Reset</span>
            </button>
          ) : null}
        </div>
      </header>
      <NodeViewContent className="sc-course-reveal-reflect__slots" />
      {persistenceView.showErrorAlert ? (
        <div
          contentEditable={false}
          className="sc-course-reveal-reflect__persistence"
          data-course-state="error"
          data-persistence-status="error"
        >
          <p
            className="sc-course-reveal-reflect__persistence-message"
            role="alert"
            aria-atomic="true"
          >
            {REVEAL_REFLECT_SAVE_ERROR_ALERT}
          </p>
          {persistenceView.canRetry ? (
            <button
              ref={retryButtonRef}
              type="button"
              className="sc-course-reveal-reflect__retry"
              onClick={handleRetrySave}
            >
              Retry save
            </button>
          ) : null}
        </div>
      ) : isRetryingAfterFailure ? (
        <div
          contentEditable={false}
          className="sc-course-reveal-reflect__persistence"
          data-course-state="info"
          data-persistence-status="retrying"
        >
          <p
            className="sc-course-reveal-reflect__persistence-message"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            Saving progress…
          </p>
        </div>
      ) : null}
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sc-course-reveal-reflect__sr-only"
      >
        {recoveryAnnouncement}
      </span>
    </section>
  );
}

export function RevealReflectRevealRuntimeView(props: NodeViewProps) {
  const parent = readParentRevealReflectBlock(props);
  const blockId = parent?.id ?? null;
  const blockData = parseRevealReflectData(parent?.data);
  const activityStore = useScopedLearnerActivityApi();

  const activity = useLearnerActivityRuntime({
    activityKind: "reveal_reflect",
    blockId,
    initial: REVEAL_REFLECT_INITIAL_ACTIVITY,
  });

  const state = readRevealReflectActivityData(activity.activity?.data);
  const completed = activity.activity?.completed ?? false;
  const [announcement, setAnnouncement] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inputId = useId();
  const hintId = useId();
  const gateId = useId();
  const panelId = useId();

  const hasReflection = state.reflection.trim().length > 0;
  const locale = useUiLocale();
  const reflectionCodePointCount = countUnicodeCodePoints(state.reflection);
  const revealGated = blockData.requireReflectionBeforeReveal && !state.revealed && !hasReflection;

  const handleReflectionChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    if (!blockId) return;
    const nextReflection = clampUnicodeCodePoints(
      event.target.value,
      REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
    );
    const liveRecord = activityStore?.getState().activities[activity.blockId];
    const liveState = liveRecord ? readRevealReflectActivityData(liveRecord.data) : state;
    const liveCompleted = liveRecord ? liveRecord.completed : completed;
    activity.updateActivity({
      data: {
        reflection: nextReflection,
        revealed: liveState.revealed,
      },
      completed: liveCompleted,
      learningEvent: null,
    });
  };

  const handleToggleReveal = () => {
    if (!blockId) return;
    const liveRecord = activityStore?.getState().activities[activity.blockId];
    const liveState = liveRecord ? readRevealReflectActivityData(liveRecord.data) : state;
    const liveCompleted = liveRecord ? liveRecord.completed : completed;
    const liveHasReflection = liveState.reflection.trim().length > 0;
    const liveRevealGated =
      blockData.requireReflectionBeforeReveal && !liveState.revealed && !liveHasReflection;
    if (liveRevealGated) {
      setAnnouncement("Write a brief reflection before revealing the model insight.");
      textareaRef.current?.focus();
      return;
    }

    const nextRevealed = !liveState.revealed;
    const nextCompleted = nextRevealed ? true : liveCompleted;
    activity.updateActivity({
      data: {
        reflection: liveState.reflection,
        revealed: nextRevealed,
      },
      completed: nextCompleted,
      learningEvent: nextRevealed
        ? {
            kind: "reveal-reflect-revealed",
            hasReflection: liveHasReflection,
          }
        : null,
    });
    setAnnouncement(
      nextRevealed ? "Model insight revealed. Activity marked complete." : "Model insight hidden.",
    );
  };

  return (
    <NodeViewWrapper
      data-slot="reveal-reflect-reveal"
      className="sc-course-reveal-reflect__reveal-slot"
    >
      <div contentEditable={false} className="sc-course-reveal-reflect__workspace">
        <div className="sc-course-reveal-reflect__field-header">
          <label htmlFor={inputId} className="sc-course-reveal-reflect__label">
            Your reflection
          </label>
          <span className="sc-course-reveal-reflect__counter" aria-live="off">
            {reflectionCodePointCount.toLocaleString(locale)} /{" "}
            {REVEAL_REFLECT_MAX_REFLECTION_LENGTH.toLocaleString(locale)}
          </span>
        </div>
        <textarea
          ref={textareaRef}
          id={inputId}
          rows={3}
          value={state.reflection}
          onChange={handleReflectionChange}
          placeholder="Write a brief reflection before comparing with the model insight..."
          aria-describedby={revealGated ? `${hintId} ${gateId}` : hintId}
          className="sc-course-reveal-reflect__textarea"
        />
        <div className="sc-course-reveal-reflect__controls">
          <button
            type="button"
            className="sc-course-reveal-reflect__toggle"
            aria-expanded={state.revealed}
            aria-controls={panelId}
            aria-disabled={revealGated || undefined}
            aria-describedby={revealGated ? gateId : undefined}
            onClick={handleToggleReveal}
          >
            {state.revealed ? (
              <>
                <EyeSlash size={16} aria-hidden="true" />
                <span>Hide insight</span>
              </>
            ) : (
              <>
                <Eye size={16} aria-hidden="true" />
                <span>Reveal insight</span>
              </>
            )}
          </button>
          <p id={hintId} className="sc-course-reveal-reflect__hint">
            Ungraded and private to you.
          </p>
        </div>
        {revealGated ? (
          <p id={gateId} className="sc-course-reveal-reflect__gate">
            Write a brief reflection above to reveal the model insight.
          </p>
        ) : null}
        <span role="status" aria-live="polite" className="sc-course-reveal-reflect__sr-only">
          {announcement}
        </span>
      </div>
      <div
        id={panelId}
        role="region"
        aria-label="Model insight"
        hidden={!state.revealed}
        inert={!state.revealed}
        data-revealed={state.revealed ? "true" : "false"}
        className="sc-course-reveal-reflect__insight"
      >
        <div contentEditable={false} className="sc-course-reveal-reflect__section-label">
          Model insight
        </div>
        <div className="sc-course-reveal-reflect__insight-body sc-field-content">
          <NodeViewContent />
        </div>
      </div>
    </NodeViewWrapper>
  );
}

function readNodePos(props: NodeViewProps): number | undefined {
  return safeGetPos(props.getPos);
}

function readParentRevealReflectBlock(
  props: NodeViewProps,
): { readonly id: string | null; readonly data: unknown } | null {
  const pos = readNodePos(props);
  if (!isValidEditorDocPos(props.editor, pos)) return null;
  const $pos = props.editor.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const parent = $pos.node(depth);
    if (parent.type.name !== REVEAL_REFLECT_NODE) continue;
    return {
      id: readNodeId(parent),
      data: parent.attrs["data"],
    };
  }
  return null;
}
