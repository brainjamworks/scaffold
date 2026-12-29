import {
  ArrowDownIcon,
  ArrowUpIcon,
  DotsSixVerticalIcon as DotsSixVertical,
} from "@phosphor-icons/react";
import { AssessmentFeedbackContentSchema } from "@scaffold/contracts";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { RichFeedbackRuntimePopover } from "@/editor/assessment/shared/chrome/RichFeedbackRuntimePopover";
import { useAssessmentRuntimeById } from "@/editor/assessment/shared/runtime/use-assessment-runtime";
import type { InteractionDragEvent } from "@/editor/interactions/drag/model/interaction-drag-event";
import { InteractionDragActivationArea } from "@/editor/interactions/drag/react/InteractionDragActivationArea";
import { InteractionDragSession } from "@/editor/interactions/drag/react/InteractionDragSession";
import { useInteractionSortable } from "@/editor/interactions/drag/react/use-interaction-sortable";
import { CourseIconButton } from "@/ui/components/course/CourseActions/CourseActions";
import { iconXs } from "@/ui/tokens/icon-sizes";

import type { SequencingCourseContent, SequencingCourseItem } from "./sequencing-course-content";
import {
  describeSequencingItemAccessibilityState,
  deterministicShuffle,
  getSequencingDisplayOrder,
  getSequencingReorderedOrder,
  revealedSequenceAssessment,
  resolveAuthorizedSequenceOrder,
} from "./sequencing-fields-shared";
import "./Sequencing.css";

interface SequencingDragData {
  readonly dragKind: "sequencing-item";
  readonly html: string;
  readonly itemId: string;
}

function isSequencingDragData(value: unknown): value is SequencingDragData {
  return (
    value !== null &&
    typeof value === "object" &&
    "dragKind" in value &&
    value.dragKind === "sequencing-item" &&
    "html" in value &&
    typeof value.html === "string" &&
    "itemId" in value &&
    typeof value.itemId === "string"
  );
}

export interface SequencingCourseInteractionProps {
  readonly assessmentTargetId: string | null;
  readonly content: SequencingCourseContent;
  readonly presentation: "inline" | "full-slide";
}

export function SequencingCourseInteraction({
  assessmentTargetId,
  content,
  presentation,
}: SequencingCourseInteractionProps) {
  const assessment = useAssessmentRuntimeById(assessmentTargetId, "sequence");
  const problem = assessment?.interaction ?? null;
  const runtimeProblem = assessment?.problem ?? null;
  const [moveAnnouncement, setMoveAnnouncement] = useState<{
    order: readonly string[];
    message: string;
  } | null>(null);
  const items = content.items;
  const docOrderIds = useMemo(() => items.map((item) => item.id), [items]);
  const docOrderKey = docOrderIds.join("|");
  const responseOrder = problem?.order ?? [];
  const setOrder = problem?.setOrder;

  const seedOrder = useEffectEvent(() => {
    if (!setOrder || !assessmentTargetId || docOrderIds.length === 0) return;
    const responseSet = new Set(responseOrder);
    const documentSet = new Set(docOrderIds);
    const matches =
      responseOrder.length === docOrderIds.length &&
      docOrderIds.every((id) => responseSet.has(id)) &&
      responseOrder.every((id) => documentSet.has(id));
    if (matches) return;
    setOrder(deterministicShuffle(docOrderIds, `${assessmentTargetId}|${docOrderKey}`));
  });

  useEffect(() => {
    seedOrder();
  }, [setOrder, assessmentTargetId, docOrderKey]);

  const answerKeyVisible = runtimeProblem?.answerKeyVisible ?? false;
  const submitted = runtimeProblem?.state.submitted ?? false;
  const feedbackResult = runtimeProblem?.feedbackResult ?? null;
  const hasFeedback =
    submitted || (runtimeProblem?.state.feedbackMode === "immediate" && feedbackResult !== null);
  const itemPositionCorrect = feedbackResult?.items ?? null;
  const showFeedback = hasFeedback || answerKeyVisible;
  const interactionLocked = runtimeProblem?.interactionLocked ?? false;
  const canReorder = Boolean(setOrder) && !interactionLocked && !answerKeyVisible;
  const revealedAssessment = revealedSequenceAssessment(
    runtimeProblem?.state.revealedAnswer?.answers,
  );
  const expectedOrder = resolveAuthorizedSequenceOrder({
    answerKeyVisible,
    currentItemIds: docOrderIds,
    revealedOrderIds: revealedAssessment.correctOrder,
    resultItems: itemPositionCorrect,
  });
  const submittedOrder = getSequencingDisplayOrder({
    isEditable: false,
    docOrderIds,
    responseOrder,
  });
  const answerView = runtimeProblem?.answerView ?? "submitted";
  const effectiveOrder = answerView === "correct" ? expectedOrder : submittedOrder;
  const itemById = new Map(items.map((item) => [item.id, item]));
  const orderedItems = effectiveOrder
    .map((id) => itemById.get(id))
    .filter((item): item is SequencingCourseItem => Boolean(item));
  const orderedItemIds = orderedItems.map((item) => item.id);

  const commitRuntimeReorder = (sourceId: string, targetId: string, announceLabel?: string) => {
    if (!canReorder || !setOrder) return;
    const sourceIndex = orderedItemIds.indexOf(sourceId);
    const targetIndex = orderedItemIds.indexOf(targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const nextOrder = getSequencingReorderedOrder({
      order: orderedItemIds,
      sourceId,
      targetId,
      placement: targetIndex > sourceIndex ? "after" : "before",
    });
    if (nextOrder.every((id, index) => id === orderedItemIds[index])) return;
    setOrder(nextOrder);
    setMoveAnnouncement(
      announceLabel
        ? {
            order: nextOrder,
            message: `${announceLabel} moved to position ${targetIndex + 1} of ${nextOrder.length}.`,
          }
        : null,
    );
  };
  const handleDragEnd = (event: InteractionDragEvent<SequencingDragData, SequencingDragData>) => {
    if (!canReorder) return;
    const targetId = orderedItemIds[event.active.sortable?.index ?? -1] ?? null;
    if (targetId) commitRuntimeReorder(event.active.data.itemId, targetId);
  };

  return (
    <div
      data-sequencing-density={orderedItems.length >= 6 ? "compact" : "comfortable"}
      data-sequencing-presentation={presentation}
      data-assessment-answer-view={answerView}
      className="sc-course-sequencing__group"
    >
      <div role="status" className="sc-sr-only">
        {canReorder &&
        moveAnnouncement &&
        responseOrder.length === moveAnnouncement.order.length &&
        moveAnnouncement.order.every((id, index) => responseOrder[index] === id)
          ? moveAnnouncement.message
          : ""}
      </div>
      <div
        data-bounded-scroll={presentation === "inline" ? "" : undefined}
        className="sc-course-sequencing__scroll"
      >
        <InteractionDragSession<SequencingDragData, SequencingDragData>
          accessibilityMode="sortable"
          collisionPolicy="closest-center"
          labels={{
            draggable: "Sequencing item",
            instructions: "Use arrow keys to reorder the item.",
          }}
          onEnd={handleDragEnd}
          profile="sortable-vertical"
          renderPreview={(active) => (
            <div className="sc-course-sequencing__drag-preview">
              <div className="sc-course-sequencing__item-content">
                {renderStaticHtml(active.html, "Item")}
              </div>
            </div>
          )}
          sessionId={`sequencing-${assessmentTargetId ?? "runtime"}`}
          getActiveDataIdentity={(data) => data.itemId}
          validateActiveData={isSequencingDragData}
          validateOverData={isSequencingDragData}
        >
          <ul className="sc-course-sequencing__list">
            {orderedItems.map((item, index) => {
              const detail = itemPositionCorrect?.[item.id] ?? null;
              const expectedIndex = expectedOrder.indexOf(item.id);
              const submittedCorrect =
                detail?.correct ??
                (answerKeyVisible && expectedIndex >= 0 ? expectedIndex === index : null);
              const correct = answerView === "submitted" && showFeedback ? submittedCorrect : null;
              const feedback =
                answerKeyVisible && revealedAssessment.feedbackByItemId[item.id] !== undefined
                  ? revealedAssessment.feedbackByItemId[item.id]
                  : detail?.feedback;
              const parsedFeedback = AssessmentFeedbackContentSchema.safeParse(feedback);
              return (
                <SequencingRuntimeItem
                  key={item.id}
                  accessibilityDescription={describeSequencingItemAccessibilityState({
                    answerView,
                    canReorder,
                    correct,
                    hasFeedback:
                      answerView === "submitted" && showFeedback && parsedFeedback.success,
                    position: index + 1,
                    submitted,
                    total: orderedItems.length,
                  })}
                  canReorder={canReorder}
                  correct={correct}
                  feedback={parsedFeedback.success ? parsedFeedback.data : null}
                  index={index}
                  item={item}
                  onMove={(offset) => {
                    const targetId = orderedItemIds[index + offset];
                    if (targetId) {
                      commitRuntimeReorder(item.id, targetId, item.label || `Item ${index + 1}`);
                    }
                  }}
                  showFeedback={answerView === "submitted" && showFeedback}
                  total={orderedItems.length}
                />
              );
            })}
          </ul>
        </InteractionDragSession>
      </div>
      {presentation === "inline" && (
        <div data-bounded-scroll-hint="" aria-hidden="true">
          Scroll for more ↓
        </div>
      )}
    </div>
  );
}

function SequencingRuntimeItem({
  accessibilityDescription,
  canReorder,
  correct,
  feedback,
  index,
  item,
  onMove,
  showFeedback,
  total,
}: {
  accessibilityDescription: string;
  canReorder: boolean;
  correct: boolean | null;
  feedback: unknown;
  index: number;
  item: SequencingCourseItem;
  onMove: (offset: -1 | 1) => void;
  showFeedback: boolean;
  total: number;
}) {
  const descriptionId = useId();
  const moveFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const button = moveFocus.current;
    moveFocus.current = null;
    // Moving a keyed row can detach its focused button from the document.
    if (button?.isConnected && button.ownerDocument.activeElement === button.ownerDocument.body) {
      button.focus();
    }
  }, [index]);
  const itemLabel = item.label || `Item ${index + 1}`;
  const reorderLabel = `Reorder ${itemLabel}, position ${index + 1} of ${total}`;
  const sortable = useInteractionSortable<SequencingDragData>({
    data: { dragKind: "sequencing-item", html: item.html, itemId: item.id },
    disabled: !canReorder,
    id: item.id,
    index,
    label: reorderLabel,
  });
  const parsedFeedback = AssessmentFeedbackContentSchema.safeParse(feedback);

  return (
    <li
      aria-label={itemLabel}
      aria-describedby={descriptionId}
      data-course-state={correct === null ? undefined : correct ? "correct" : "incorrect"}
      data-id={item.id}
      data-draggable={canReorder || undefined}
      data-interaction-drag-placeholder={sortable.isPlaceholder ? "" : undefined}
      ref={sortable.sourceRef}
      className="sc-course-sequencing__item"
    >
      <span aria-hidden="true" className="sc-course-sequencing__position">
        {index + 1}
      </span>
      {canReorder && (
        <InteractionDragActivationArea
          ref={sortable.handleRef}
          type="button"
          aria-label={reorderLabel}
          data-runtime-sequencing-handle=""
          className="sc-course-sequencing__runtime-handle"
          safeLocalHeight={55}
          safeLocalWidth={55}
        >
          <DotsSixVertical size={iconXs} weight="bold" />
        </InteractionDragActivationArea>
      )}
      <div className="sc-course-sequencing__item-content">
        {renderStaticHtml(item.html, `Item ${index + 1}`)}
        {correct !== null && (
          <span aria-hidden="true" className="sc-course-sequencing__state-cue">
            {correct ? "Correct position" : "Incorrect position"}
          </span>
        )}
      </div>
      {canReorder && (
        <div className="sc-course-sequencing__move-controls">
          {([-1, 1] as const).map((offset) => {
            const direction = offset === -1 ? "up" : "down";
            const unavailable = index + offset < 0 || index + offset >= total;
            const Icon = offset === -1 ? ArrowUpIcon : ArrowDownIcon;
            return (
              <CourseIconButton
                key={direction}
                type="button"
                size="compact"
                emphasis="outlined"
                aria-label={`Move ${itemLabel} ${direction}, position ${index + 1} of ${total}`}
                // Keep the same button focused when the item reaches the boundary.
                aria-disabled={unavailable}
                onClick={(event) => {
                  if (unavailable) return;
                  const button = event.currentTarget;
                  if (button.ownerDocument.activeElement === button) moveFocus.current = button;
                  onMove(offset);
                }}
              >
                <Icon aria-hidden="true" size={iconXs} />
              </CourseIconButton>
            );
          })}
        </div>
      )}
      {showFeedback && parsedFeedback.success && (
        <RichFeedbackRuntimePopover feedback={parsedFeedback.data} />
      )}
      <span id={descriptionId} className="sc-sr-only">
        {accessibilityDescription}
      </span>
    </li>
  );
}

function renderStaticHtml(html: string, fallback: string) {
  if (!html) return fallback;
  return (
    <div className="sc-course-sequencing__static-html" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
