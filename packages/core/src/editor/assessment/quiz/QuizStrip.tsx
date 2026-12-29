import {
  ArrowLineLeftIcon as ArrowLineLeft,
  ArrowLineRightIcon as ArrowLineRight,
  CaretDownIcon as CaretDown,
  CaretLeftIcon as CaretLeft,
  CaretRightIcon as CaretRight,
  DotsSixVerticalIcon as DotsSixVertical,
} from "@phosphor-icons/react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";

import { EditorFloatingPopover as EditorFloating } from "@/editor/interactions/floating/EditorFloatingPopover";
import type { InteractionDragEvent } from "@/editor/interactions/drag/model/interaction-drag-event";
import { InteractionDragActivationArea } from "@/editor/interactions/drag/react/InteractionDragActivationArea";
import { InteractionDragSession } from "@/editor/interactions/drag/react/InteractionDragSession";
import { useInteractionSortable } from "@/editor/interactions/drag/react/use-interaction-sortable";
import {
  AuthoringChromeKind,
  authoringChromeAttributes,
} from "@/editor/interactions/dom/authoring-chrome";
import "@/editor/movement/view/movement-handles.css";
import type { InsertAction } from "@/editor/insertion/insert-action";
import { BlockAddGhost } from "@/editor/suggestions/insert/BlockAddGhost";
import * as DropdownMenu from "@/ui/components/DropdownMenu/DropdownMenu";
import { useOverlayBoundary } from "@/ui/overlays/portal-host-context";
import { zIndex } from "@/ui/overlays/z-index";
import { iconXs } from "@/ui/tokens/icon-sizes";

import { questionTypeTag } from "./question-type-tags";

/**
 * Sortable horizontal strip of question pills + a "+ Add" picker.
 * The shared drag session owns pointer/keyboard mechanics and presentation.
 * A completed drop is committed through the controller's stable-ID reorder
 * operation. Menu alternatives retain the adjacent movement operation.
 */
export function QuizStrip({
  activeChildKey,
  childKeys,
  childTypes,
  items,
  questionKeysNeedingSetup = [],
  showScrollControls = false,
  onAdd,
  onMove,
  onReorder,
  onSelect,
}: {
  activeChildKey: string | null;
  childKeys: string[];
  childTypes: string[];
  items: readonly InsertAction[];
  questionKeysNeedingSetup?: readonly string[];
  showScrollControls?: boolean;
  onAdd: (item: InsertAction) => void;
  onMove: (childKey: string, index: number, direction: "up" | "down") => void;
  onReorder: (sourceKey: string, targetKey: string) => void;
  onSelect: (childKey: string) => void;
}) {
  const sessionId = useId();
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ canEarlier: false, canLater: false });
  const needsSetup = new Set(questionKeysNeedingSetup);
  const updateScrollState = useCallback(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    setScrollState({
      canEarlier: viewport.scrollLeft > 2,
      canLater: viewport.scrollLeft < maxScrollLeft - 2,
    });
  }, []);

  useLayoutEffect(() => {
    if (!showScrollControls) return;
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    viewport.addEventListener("scroll", updateScrollState, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateScrollState);
    observer?.observe(viewport);
    updateScrollState();
    return () => {
      viewport.removeEventListener("scroll", updateScrollState);
      observer?.disconnect();
    };
  }, [childKeys.length, showScrollControls, updateScrollState]);

  useLayoutEffect(() => {
    if (!showScrollControls || !activeChildKey) return;
    const viewport = scrollViewportRef.current;
    const active = viewport?.querySelector<HTMLElement>(
      `[data-quiz-question-id="${CSS.escape(activeChildKey)}"]`,
    );
    if (!viewport || !active) return;
    const activeStart = active.offsetLeft;
    const activeEnd = activeStart + active.offsetWidth;
    if (activeStart < viewport.scrollLeft) viewport.scrollLeft = activeStart;
    if (activeEnd > viewport.scrollLeft + viewport.clientWidth) {
      viewport.scrollLeft = activeEnd - viewport.clientWidth;
    }
    updateScrollState();
  }, [activeChildKey, showScrollControls, updateScrollState]);

  const scrollQuestions = (direction: "earlier" | "later") => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    const amount = Math.max(1, Math.floor(viewport.clientWidth * 0.75));
    viewport.scrollBy({ left: direction === "earlier" ? -amount : amount, behavior: "auto" });
    updateScrollState();
  };
  const handleDragEnd = (event: InteractionDragEvent<QuizStripDragData, QuizStripDragData>) => {
    const targetIndex = event.active.sortable?.index ?? -1;
    const targetKey = childKeys[targetIndex] ?? null;
    const sourceKey = event.active.data.childKey;
    if (!targetKey || targetKey === sourceKey) return;
    onReorder(sourceKey, targetKey);
  };

  return (
    <InteractionDragSession<QuizStripDragData, QuizStripDragData>
      accessibilityMode="sortable"
      collisionPolicy="closest-center"
      labels={{
        draggable: "Quiz question",
        instructions: "Use the left and right arrow keys to reorder the question.",
      }}
      onEnd={handleDragEnd}
      profile="sortable-horizontal"
      renderPreview={(active) => <QuizStripPreview data={active} />}
      sessionId={`quiz-strip-${sessionId}`}
      getActiveDataIdentity={(data) => data.childKey}
      validateActiveData={isQuizStripDragData}
      validateOverData={isQuizStripDragData}
    >
      <div
        className="sc-app-quiz__strip"
        contentEditable={false}
        data-quiz-scroll-controls={showScrollControls ? "true" : undefined}
        data-testid="quiz-stage-selector"
      >
        {showScrollControls ? (
          <QuizStripScrollButton
            direction="earlier"
            disabled={!scrollState.canEarlier}
            onClick={() => scrollQuestions("earlier")}
          />
        ) : null}
        <div ref={scrollViewportRef} className="sc-app-quiz__strip-sortable-items">
          {childKeys.map((childKey, index) => (
            <QuizStripPill
              key={childKey}
              activeChildKey={activeChildKey}
              childKey={childKey}
              index={index}
              needsSetup={needsSetup.has(childKey)}
              total={childKeys.length}
              type={childTypes[index]}
              onMove={onMove}
              onSelect={onSelect}
            />
          ))}
        </div>
        {showScrollControls ? (
          <QuizStripScrollButton
            direction="later"
            disabled={!scrollState.canLater}
            onClick={() => scrollQuestions("later")}
          />
        ) : null}
        {items.length > 0 ? <QuizStripAdd items={items} onAdd={onAdd} /> : null}
      </div>
    </InteractionDragSession>
  );
}

const quizMenuItemClass = "sc-app-quiz__strip-menu-item";

interface QuizStripDragData {
  readonly dragKind: "quiz-strip-item";
  readonly childKey: string;
  readonly index: number;
  readonly type: string | undefined;
}

function isQuizStripDragData(value: unknown): value is QuizStripDragData {
  return (
    value !== null &&
    typeof value === "object" &&
    "dragKind" in value &&
    value.dragKind === "quiz-strip-item" &&
    "childKey" in value &&
    typeof value.childKey === "string" &&
    "index" in value &&
    typeof value.index === "number" &&
    Number.isInteger(value.index) &&
    value.index >= 0 &&
    "type" in value &&
    (value.type === undefined || typeof value.type === "string")
  );
}

function QuizStripPill({
  activeChildKey,
  childKey,
  index,
  needsSetup,
  total,
  type,
  onMove,
  onSelect,
}: {
  activeChildKey: string | null;
  childKey: string;
  index: number;
  needsSetup: boolean;
  total: number;
  type: string | undefined;
  onMove: (childKey: string, index: number, direction: "up" | "down") => void;
  onSelect: (childKey: string) => void;
}) {
  const overlayBoundary = useOverlayBoundary();
  const sortable = useInteractionSortable<QuizStripDragData>({
    data: { childKey, dragKind: "quiz-strip-item", index, type },
    id: childKey,
    index,
    label: `Drag question ${index + 1}`,
  });
  const isActive = childKey === activeChildKey;

  return (
    <DropdownMenu.Root>
      <div
        data-interaction-drag-placeholder={sortable.isPlaceholder ? "" : undefined}
        ref={sortable.sourceRef}
        className="sc-app-quiz__strip-pill"
        data-active={isActive ? "true" : undefined}
        data-dragging={sortable.isDragging ? "true" : undefined}
        data-quiz-question-needs-setup={needsSetup ? "true" : undefined}
        data-quiz-question-id={childKey}
      >
        <InteractionDragActivationArea
          ref={sortable.handleRef}
          aria-label={`Drag question ${index + 1}`}
          className="sc-app-quiz__strip-pill-drag sc-app-compact-movement-handle"
          data-quiz-strip-drag-handle=""
          safeLocalHeight={44}
          safeLocalWidth={44}
        >
          <span aria-hidden className="sc-app-compact-movement-handle__visual">
            <DotsSixVertical size={iconXs} weight="bold" />
          </span>
        </InteractionDragActivationArea>
        <button
          type="button"
          aria-current={isActive ? "true" : undefined}
          aria-label={`Question ${index + 1}${needsSetup ? ", needs setup" : ""}`}
          className="sc-app-quiz__strip-button"
          onClick={() => onSelect(childKey)}
        >
          <span className="sc-app-quiz__strip-number">Q{index + 1}</span>
          {type ? <span className="sc-app-quiz__strip-type">{questionTypeTag(type)}</span> : null}
          {needsSetup ? <span className="sc-app-quiz__strip-setup">Setup</span> : null}
        </button>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={`Question ${index + 1} options`}
            className="sc-app-quiz__strip-pill-kebab"
          >
            <CaretDown size={11} weight="bold" aria-hidden />
          </button>
        </DropdownMenu.Trigger>
      </div>
      {overlayBoundary.status === "pending" ? null : (
        <DropdownMenu.Portal
          container={
            overlayBoundary.status === "ready" ? overlayBoundary.environment.host : undefined
          }
        >
          <DropdownMenu.Content
            {...authoringChromeAttributes(AuthoringChromeKind.Menu)}
            {...(overlayBoundary.status === "ready"
              ? { collisionBoundary: overlayBoundary.environment.collisionBoundary }
              : {})}
            sideOffset={4}
            align="end"
            style={{ zIndex: zIndex.dropdown }}
            className="sc-app-quiz__strip-menu"
          >
            <DropdownMenu.Item
              disabled={index === 0}
              onSelect={() => onMove(childKey, index, "up")}
              className={quizMenuItemClass}
            >
              <ArrowLineLeft size={14} weight="regular" aria-hidden />
              Move earlier
            </DropdownMenu.Item>
            <DropdownMenu.Item
              disabled={index === total - 1}
              onSelect={() => onMove(childKey, index, "down")}
              className={quizMenuItemClass}
            >
              <ArrowLineRight size={14} weight="regular" aria-hidden />
              Move later
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      )}
    </DropdownMenu.Root>
  );
}

function QuizStripScrollButton({
  direction,
  disabled,
  onClick,
}: {
  direction: "earlier" | "later";
  disabled: boolean;
  onClick: () => void;
}) {
  const Icon = direction === "earlier" ? CaretLeft : CaretRight;
  const label = `Scroll to ${direction} questions`;
  return (
    <button
      type="button"
      aria-label={label}
      className="sc-app-quiz__strip-scroll"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={iconXs} weight="bold" aria-hidden />
    </button>
  );
}

function QuizStripPreview({ data }: { data: QuizStripDragData }) {
  return (
    <div
      className="sc-app-quiz__strip-pill sc-app-quiz__strip-pill--preview"
      data-quiz-strip-preview={data.childKey}
    >
      <span
        className="sc-app-quiz__strip-pill-drag sc-app-quiz__strip-pill-drag--preview"
        aria-hidden
      >
        <DotsSixVertical size={14} weight="regular" />
      </span>
      <span className="sc-app-quiz__strip-button">
        <span className="sc-app-quiz__strip-number">Q{data.index + 1}</span>
        {data.type ? (
          <span className="sc-app-quiz__strip-type">{questionTypeTag(data.type)}</span>
        ) : null}
      </span>
      <span className="sc-app-quiz__strip-pill-kebab" aria-hidden>
        <CaretDown size={11} weight="bold" />
      </span>
    </div>
  );
}

function QuizStripAdd({
  items,
  onAdd,
}: {
  items: readonly InsertAction[];
  onAdd: (item: InsertAction) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <EditorFloating.Root open={open} onOpenChange={setOpen}>
      <EditorFloating.Trigger asChild>
        <BlockAddGhost
          label="Add question"
          presentation="pill"
          className="sc-app-quiz__strip-add"
          data-testid="quiz-strip-add"
        />
      </EditorFloating.Trigger>
      <EditorFloating.Portal>
        <EditorFloating.Content
          sideOffset={6}
          align="start"
          authoringChrome
          className="sc-app-quiz__add-popover"
        >
          <p className="sc-app-quiz__add-title">Pick a question type</p>
          <div className="sc-app-quiz__add-grid">
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onAdd(item);
                    setOpen(false);
                  }}
                  className="sc-app-quiz__add-option"
                >
                  <span aria-hidden className="sc-app-quiz__add-option-icon">
                    <Icon size={14} weight="regular" />
                  </span>
                  <span className="sc-app-quiz__add-option-title">{item.title}</span>
                </button>
              );
            })}
          </div>
        </EditorFloating.Content>
      </EditorFloating.Portal>
    </EditorFloating.Root>
  );
}
