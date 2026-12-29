import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Editor } from "@tiptap/core";

import type { LearnerActivityData } from "@scaffold/contracts";
import { useLearnerActivityRuntime } from "@/runtime/learner-activity";
import { useScopedLearnerActivityApi } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";

import type {
  FlashcardCardController,
  FlashcardDeckController,
  FlashcardPersistenceFeedback,
} from "./FlashcardComponents";
import { publishFlashcardLearnerCommits } from "./flashcard-learner-commits";
import {
  EMPTY_FLASHCARD_DATA,
  FLASHCARD_INITIAL_ACTIVITY,
  getRelativeFlashcardCardId,
  isCurrentFlashcardCard,
  rateFlashcardDeck,
  readCardSummaries,
  readFlashcardData,
  readFlashcardShuffle,
  reconcileFlashcardCardOrder,
  resolveFlashcardDeckState,
  resolveFlashcardKeyboardAction,
  toggleFlashcardFlipped,
  type FlashcardActivityData,
  type FlashcardDeckNodeLike,
  type FlashcardMasteryStatus,
} from "./flashcard-shared";

export function useFlashcardDeckController({
  blockId,
  deckNode,
  editor,
  presentation,
}: {
  blockId: string;
  deckNode: FlashcardDeckNodeLike;
  editor?: Editor;
  presentation: FlashcardRuntimePresentation;
}): FlashcardDeckController {
  const cardSummaries = readCardSummaries(deckNode);
  const shuffle = readFlashcardShuffle(deckNode);
  const initialOrder = reconcileFlashcardCardOrder(cardSummaries, [], shuffle, blockId).map(
    (card) => card.id,
  );
  const activity = useLearnerActivityRuntime({
    activityKind: "flashcard",
    blockId,
    initial: {
      data: flashcardDataForPersistence(
        {
          ...FLASHCARD_INITIAL_ACTIVITY.data,
          ...(shuffle ? { order: initialOrder } : {}),
        },
        cardSummaries.length,
      ),
      completed: FLASHCARD_INITIAL_ACTIVITY.completed,
    },
  });
  const persistedDeck = readFlashcardData(activity.activity?.data);
  const orderedCards = reconcileFlashcardCardOrder(
    cardSummaries,
    persistedDeck.order ?? [],
    shuffle,
    blockId,
  );
  const orderedCardIds = orderedCards.map((card) => card.id);
  const presentedCardId = orderedCardIds.includes(presentation.currentCardId ?? "")
    ? presentation.currentCardId
    : null;
  const deck = presentedCardId
    ? { ...persistedDeck, currentCardId: presentedCardId }
    : persistedDeck;
  const deckState = resolveFlashcardDeckState(orderedCards, deck);
  const { currentCardId, currentIndex } = deckState;

  const setCurrentCard: FlashcardDeckController["setCurrentCard"] = (cardId, input) => {
    if (!cardId) return;
    if (input?.origin === "semantic-activation") {
      presentation.setCurrentCardId(cardId);
      return;
    }
    presentation.setCurrentCardId(null);
    const committed = activity.patchData({ currentCardId: cardId });
    if (committed && cardId !== currentCardId) {
      publishFlashcardLearnerCommits(editor, blockId, [{ type: "selected", targetId: cardId }]);
    }
  };

  const goNext = () => {
    setCurrentCard(getRelativeFlashcardCardId(orderedCards, currentIndex, 1));
  };

  const goPrev = () => {
    setCurrentCard(getRelativeFlashcardCardId(orderedCards, currentIndex, -1));
  };

  const resetDeck = () => {
    presentation.setCurrentCardId(null);
    const committed = activity.setData(
      flashcardDataForPersistence(
        { ...EMPTY_FLASHCARD_DATA, ...(shuffle ? { order: orderedCardIds } : {}) },
        cardSummaries.length,
      ),
    );
    activity.setCompleted(false);
    const resetCardId = orderedCards[0]?.id ?? null;
    if (committed && resetCardId && resetCardId !== currentCardId) {
      publishFlashcardLearnerCommits(editor, blockId, [
        { type: "selected", targetId: resetCardId },
      ]);
    }
  };

  const flipCurrent = () => {
    if (!currentCardId) return;
    presentation.setCurrentCardId(null);
    const flipped = toggleFlashcardFlipped(deck, currentCardId);
    const committed = activity.updateActivity({
      data: flashcardDataForPersistence({ ...deck, flipped }, cardSummaries.length),
      completed: activity.activity?.completed ?? false,
      learningEvent: {
        kind: "flashcard-flipped",
        cardId: currentCardId,
        face: flipped[currentCardId] ? "back" : "front",
      },
    });
    if (committed) {
      publishFlashcardLearnerCommits(editor, blockId, [
        { type: "flipped", targetId: currentCardId },
      ]);
    }
  };

  const rateCurrent = (status: FlashcardMasteryStatus) => {
    if (!currentCardId) return;
    presentation.setCurrentCardId(null);
    const result = rateFlashcardDeck(orderedCards, deck, currentCardId, currentIndex, status);
    const masteredCount = orderedCards.filter(
      (card) => result.data.mastery[card.id] === "gotIt",
    ).length;
    const completedBefore = activity.activity?.completed ?? false;
    const committed = activity.updateActivity({
      data: flashcardDataForPersistence(
        { ...result.data, ...(shuffle ? { order: orderedCardIds } : {}) },
        cardSummaries.length,
      ),
      completed: result.completed,
      learningEvent: {
        kind: "flashcard-rated",
        cardId: currentCardId,
        rating: status === "gotIt" ? "got-it" : "not-yet",
        masteredCount,
        total: orderedCards.length,
      },
    });
    if (committed) {
      publishFlashcardLearnerCommits(editor, blockId, [
        { type: "rated", targetId: currentCardId },
        ...(result.data.currentCardId && result.data.currentCardId !== currentCardId
          ? [{ type: "selected" as const, targetId: result.data.currentCardId }]
          : []),
        ...(!completedBefore && result.completed ? [{ type: "completed" as const }] : []),
      ]);
    }
  };

  const activityStore = useScopedLearnerActivityApi();
  const normalizedBlockId = activity.blockId;
  const { status: persistenceStatus, generation: persistenceGeneration } = activity.persistence;
  const [failedSaveScope, setFailedSaveScope] = useState<{
    readonly blockId: string;
    readonly generation: number;
  } | null>(() =>
    persistenceStatus === "error"
      ? { blockId: normalizedBlockId, generation: persistenceGeneration }
      : null,
  );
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
    if (persistenceStatus === "error") {
      setFailedSaveScope({ blockId: normalizedBlockId, generation: persistenceGeneration });
    } else if (persistenceStatus === "idle" || persistenceStatus === "unavailable") {
      setFailedSaveScope(null);
    }
  }

  const persistenceFeedback: FlashcardPersistenceFeedback | null =
    persistenceStatus === "error"
      ? { status: "error", canRetry: activity.activity !== null }
      : persistenceStatus === "pending" &&
          failedSaveScope !== null &&
          failedSaveScope.blockId === normalizedBlockId &&
          persistenceGeneration > failedSaveScope.generation
        ? { status: "retrying" }
        : null;

  const retrySave = () => {
    if (!activityStore || !normalizedBlockId) return;
    const liveState = activityStore.getState();
    const liveSave = liveState.saves[normalizedBlockId];
    const liveRecord = liveState.activities[normalizedBlockId];
    if (liveSave?.status !== "error" || !liveRecord) return;
    setFailedSaveScope({ blockId: normalizedBlockId, generation: liveSave.generation });
    liveState.updateActivity(normalizedBlockId, {
      data: liveRecord.data,
      completed: liveRecord.completed,
    });
  };

  useEffect(() => {
    if (!shuffle || arraysEqual(persistedDeck.order ?? [], orderedCardIds)) return;
    activity.patchData({ order: orderedCardIds });
  }, [activity, orderedCardIds, persistedDeck.order, shuffle]);

  const cancelShortcutFocus = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => cancelShortcutFocus.current?.(), [blockId]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const action = resolveFlashcardKeyboardAction(event);
    if (!action) return;
    const deckElement = event.currentTarget;
    const focusedBeforeShortcut = deckElement.ownerDocument.activeElement;
    cancelShortcutFocus.current?.();

    event.preventDefault();
    switch (action) {
      case "next":
        goNext();
        break;
      case "previous":
        goPrev();
        break;
      case "flip":
        flipCurrent();
        break;
      case "gotIt":
        rateCurrent("gotIt");
        break;
      case "notYet":
        rateCurrent("notYet");
        break;
    }
    cancelShortcutFocus.current = scheduleFlashcardShortcutFocus(
      deckElement,
      focusedBeforeShortcut,
    );
  };

  return {
    ...deckState,
    deck,
    cardSummaries: orderedCards,
    handleKeyDown,
    persistenceFeedback,
    retrySave,
    resetDeck,
    setCurrentCard,
    flipCurrent,
    goNext,
    goPrev,
    rateCurrent,
  };
}

export function useFlashcardCardController({
  blockId,
  deckNode,
  cardId,
  editor,
  presentation,
}: {
  blockId: string | null;
  deckNode: FlashcardDeckNodeLike | null | undefined;
  cardId: string;
  editor?: Editor;
  presentation: FlashcardRuntimePresentation;
}): FlashcardCardController {
  const activity = useLearnerActivityRuntime({
    activityKind: "flashcard",
    blockId,
    initial: {
      data: flashcardDataForPersistence(FLASHCARD_INITIAL_ACTIVITY.data, deckNode?.childCount),
      completed: FLASHCARD_INITIAL_ACTIVITY.completed,
    },
  });
  const persistedDeck = readFlashcardData(activity.activity?.data);
  const authoredCards = deckNode ? readCardSummaries(deckNode) : [];
  const orderedCards = deckNode
    ? reconcileFlashcardCardOrder(
        authoredCards,
        persistedDeck.order ?? [],
        readFlashcardShuffle(deckNode),
        blockId ?? "flashcard",
      )
    : [];
  const presentedCardId = orderedCards.some((card) => card.id === presentation.currentCardId)
    ? presentation.currentCardId
    : null;
  const deck = presentedCardId
    ? { ...persistedDeck, currentCardId: presentedCardId }
    : persistedDeck;
  const flipped = Boolean(deck.flipped[cardId]);
  const mastery = deck.mastery[cardId];
  const isCurrent = isCurrentFlashcardCard({
    deck,
    deckNode,
    cardId,
    cardSummaries: orderedCards,
  });

  const flip = () => {
    presentation.setCurrentCardId(null);
    const flipped = toggleFlashcardFlipped(deck, cardId);
    const committed = activity.updateActivity({
      data: flashcardDataForPersistence({ ...deck, flipped }, deckNode?.childCount),
      completed: activity.activity?.completed ?? false,
      learningEvent: {
        kind: "flashcard-flipped",
        cardId,
        face: flipped[cardId] ? "back" : "front",
      },
    });
    if (committed && blockId) {
      publishFlashcardLearnerCommits(editor, blockId, [{ type: "flipped", targetId: cardId }]);
    }
  };

  return {
    flipped,
    mastery,
    isCurrent,
    flip,
  };
}

export interface FlashcardRuntimePresentation {
  readonly currentCardId: string | null;
  readonly setCurrentCardId: (cardId: string | null) => void;
}

function flashcardDataForPersistence(
  data: FlashcardActivityData,
  total?: number,
): LearnerActivityData {
  return {
    currentCardId: data.currentCardId,
    flipped: data.flipped,
    mastery: data.mastery,
    ...(data.order ? { order: data.order } : {}),
    ...(total === undefined ? {} : { total }),
  };
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function scheduleFlashcardShortcutFocus(
  deck: HTMLElement,
  focusedBefore: Element | null,
): () => void {
  const document = deck.ownerDocument;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      // Hiding the previous card can leave focus on the body until the new face is ready.
      if (!deck.isConnected || (active !== focusedBefore && active !== document.body)) return;

      const target = deck.querySelector<HTMLElement>(
        "[data-flashcard-focus-target], .sc-course-flashcard-card:not(.sc-course-flashcard-card--inactive) [data-flashcard-visible-face]:not([inert])",
      );
      target?.focus({ preventScroll: true });
    });
  });
  return () => cancelAnimationFrame(frame);
}
