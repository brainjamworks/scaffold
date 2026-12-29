import { useLayoutEffect, useMemo, useRef } from "react";

import {
  MultiSelectAssessmentSchema,
  SingleSelectAssessmentSchema,
  SpatialPlacementInteractionSchema,
  SpatialPlacementPointSchema,
  type AssessmentInteractionContract,
  type AssessmentInteractionKind,
  type SpatialPlacementPoint,
} from "@scaffold/contracts";

import { useAssessmentStoreApi } from "@/runtime/assessment/AssessmentRuntimeProvider";
import type { AssessmentProblemFacade } from "@/runtime/assessment/runtime-facade";
import type { AssessmentProblemId } from "@/runtime/assessment/types";
import type { AnswerReveal, ProblemScope } from "./assessment-problem-scope";
import type { ChoiceState } from "./types";

export interface HotspotClickRecord {
  id: string;
  x: number;
  y: number;
  hotspotId: string | null;
}

export interface SingleSelectInteractionRuntime {
  kind: "single-select";
  inputType: "radio";
  selectedIds: readonly string[];
  displaySelectedIds: readonly string[];
  selected: ReadonlySet<string>;
  isSelected: (choiceId: string) => boolean;
  select: (choiceId: string) => void;
  stateFor: (choiceId: string) => ChoiceState | null;
}

export interface MultiSelectInteractionRuntime {
  kind: "multi-select";
  inputType: "checkbox";
  selectedIds: readonly string[];
  displaySelectedIds: readonly string[];
  selected: ReadonlySet<string>;
  selectedCount: number;
  maxSelections: number | null;
  limitReached: boolean;
  overLimitCount: number;
  isSelected: (choiceId: string) => boolean;
  isChoiceUnavailable: (choiceId: string) => boolean;
  toggle: (choiceId: string) => void;
  select: (choiceId: string) => void;
  stateFor: (choiceId: string) => ChoiceState | null;
}

export interface SequenceInteractionRuntime {
  kind: "sequence";
  order: readonly string[];
  setOrder: (ids: readonly string[]) => void;
  commitOrder: (ids: readonly string[]) => void;
}

export interface MatchInteractionRuntime {
  kind: "match";
  matches: Readonly<Record<string, string>>;
  matchedTargetIds: ReadonlySet<string>;
  selectedTargetFor: (itemId: string) => string | null;
  matchedItemFor: (targetId: string) => string | null;
  setMatch: (itemId: string, targetId: string) => void;
  setMatches: (matches: Readonly<Record<string, string>>) => void;
  removeTargetMatch: (targetId: string) => void;
  clearMatches: () => void;
}

export interface ClassifyInteractionRuntime {
  kind: "classify";
  placements: Readonly<Record<string, string>>;
  selectedCategoryFor: (itemId: string) => string | null;
  setPlacement: (itemId: string, categoryId: string) => void;
  setPlacements: (placements: Readonly<Record<string, string>>) => void;
  removePlacement: (itemId: string) => void;
  clearPlacements: () => void;
}

export interface FillBlanksInteractionRuntime {
  kind: "fill-blanks";
  blanks: Readonly<Record<string, string>>;
  valueFor: (blankId: string) => string;
  setBlank: (blankId: string, value: string) => void;
  commitImmediate: () => void;
  clearBlank: (blankId: string) => void;
  clearBlanks: () => void;
}

export interface SpatialHotspotInteractionRuntime {
  kind: "spatial-hotspot";
  clicks: readonly HotspotClickRecord[];
  capped: boolean;
  addClick: (click: HotspotClickRecord) => ImageHotspotClickChangeStatus;
  removeClick: (clickId: string) => void;
  clearClicks: () => void;
}

export type SpatialPlacementChangeOutcome =
  | Readonly<{ status: "updated" }>
  | Readonly<{ status: "attempt-locked" }>
  | Readonly<{ status: "unavailable" }>;

export interface SpatialPlacementInteractionRuntime {
  kind: "spatial-placement";
  placements: Readonly<Record<string, SpatialPlacementPoint>>;
  placementFor: (markerId: string) => SpatialPlacementPoint | null;
  setPlacement: (markerId: string, point: SpatialPlacementPoint) => SpatialPlacementChangeOutcome;
  removePlacement: (markerId: string) => SpatialPlacementChangeOutcome;
  resetPlacements: () => SpatialPlacementChangeOutcome;
}

export interface AssessmentInteractionRuntimeMap {
  "single-select": SingleSelectInteractionRuntime;
  "multi-select": MultiSelectInteractionRuntime;
  sequence: SequenceInteractionRuntime;
  match: MatchInteractionRuntime;
  classify: ClassifyInteractionRuntime;
  "fill-blanks": FillBlanksInteractionRuntime;
  "spatial-hotspot": SpatialHotspotInteractionRuntime;
  "spatial-placement": SpatialPlacementInteractionRuntime;
}

export type AssessmentInteractionRuntime<
  K extends AssessmentInteractionKind = AssessmentInteractionKind,
> = K extends AssessmentInteractionKind ? AssessmentInteractionRuntimeMap[K] : never;

const emptySelected = new Set<string>();

const noop = () => {};
const noopHotspotChange = (): ImageHotspotClickChangeStatus => "locked";
const unavailableSpatialPlacementChange = (): SpatialPlacementChangeOutcome => ({
  status: "unavailable",
});

export type ImageHotspotClickChangeStatus = "added" | "duplicate" | "limit" | "locked" | "invalid";

export function resolveImageHotspotClickChange({
  click,
  clicks,
  locked,
  maxClicks,
}: {
  click: HotspotClickRecord;
  clicks: readonly HotspotClickRecord[];
  locked: boolean;
  maxClicks: number | null;
}): { status: ImageHotspotClickChangeStatus; clicks: readonly HotspotClickRecord[] } {
  if (locked) return { status: "locked", clicks };
  if (
    !click.id.trim() ||
    !Number.isFinite(click.x) ||
    click.x < 0 ||
    click.x > 100 ||
    !Number.isFinite(click.y) ||
    click.y < 0 ||
    click.y > 100 ||
    (click.hotspotId !== null && !click.hotspotId.trim()) ||
    clicks.some((current) => current.id === click.id)
  ) {
    return { status: "invalid", clicks };
  }
  if (click.hotspotId !== null && clicks.some((current) => current.hotspotId === click.hotspotId)) {
    return { status: "duplicate", clicks };
  }
  if (maxClicks !== null && clicks.length >= maxClicks) {
    return { status: "limit", clicks };
  }
  return { status: "added", clicks: [...clicks, click] };
}

function correctChoiceIdsFromReveal(
  kind: "single-select" | "multi-select",
  reveal: AnswerReveal | null,
): ReadonlySet<string> {
  if (!reveal) return emptySelected;

  if (kind === "single-select") {
    const parsed = SingleSelectAssessmentSchema.safeParse(reveal.answers);
    const correctOptionId = parsed.success ? parsed.data.correctOptionId : null;
    return correctOptionId ? new Set([correctOptionId]) : emptySelected;
  }

  const parsed = MultiSelectAssessmentSchema.safeParse(reveal.answers);
  return parsed.success ? new Set(parsed.data.correctOptionIds) : emptySelected;
}

type ChoiceProblemScope = Pick<
  ProblemScope,
  "answerKeyVisible" | "answerView" | "feedbackResult" | "officialResult"
> & {
  state: Pick<ProblemScope["state"], "revealedAnswer" | "submitted">;
};

function correctChoiceIdsForProblem(
  kind: "single-select" | "multi-select",
  problem: ChoiceProblemScope,
): ReadonlySet<string> {
  if (!problem.answerKeyVisible) return emptySelected;
  const revealed = correctChoiceIdsFromReveal(kind, problem.state.revealedAnswer);
  if (revealed.size > 0) return revealed;
  return new Set(
    Object.entries(problem.feedbackResult?.items ?? {}).flatMap(([choiceId, detail]) =>
      detail.expected === true ? [choiceId] : [],
    ),
  );
}

export function choiceStateForProblem({
  choiceId,
  kind,
  problem,
  selected,
}: {
  choiceId: string;
  kind: "single-select" | "multi-select";
  problem: ChoiceProblemScope;
  selected: ReadonlySet<string>;
}): ChoiceState | null {
  const selectedForChoice = selected.has(choiceId);
  const detail = problem.feedbackResult?.items?.[choiceId] ?? null;
  const correctChoiceIds = correctChoiceIdsForProblem(kind, problem);

  if (problem.answerView === "correct") {
    return correctChoiceIds.has(choiceId) ? "correct" : null;
  }

  if (!selectedForChoice) return null;
  if (detail) return detail.correct ? "correct" : "incorrect";

  if (kind === "single-select" && problem.state.submitted && problem.officialResult) {
    return problem.officialResult.isCorrect ? "correct" : "incorrect";
  }

  if (kind === "multi-select" && problem.state.submitted && problem.officialResult?.isCorrect) {
    return "correct";
  }

  return null;
}

export function createPendingAssessmentInteractionRuntime<K extends AssessmentInteractionKind>(
  kind: K,
): AssessmentInteractionRuntime<K>;
export function createPendingAssessmentInteractionRuntime(
  kind: AssessmentInteractionKind,
): AssessmentInteractionRuntime {
  switch (kind) {
    case "single-select":
      return {
        kind,
        inputType: "radio",
        selectedIds: [],
        displaySelectedIds: [],
        selected: emptySelected,
        isSelected: () => false,
        select: noop,
        stateFor: () => null,
      };
    case "multi-select":
      return {
        kind,
        inputType: "checkbox",
        selectedIds: [],
        displaySelectedIds: [],
        selected: emptySelected,
        isSelected: () => false,
        selectedCount: 0,
        maxSelections: null,
        limitReached: false,
        overLimitCount: 0,
        isChoiceUnavailable: () => false,
        toggle: noop,
        select: noop,
        stateFor: () => null,
      };
    case "sequence":
      return {
        kind,
        order: [],
        setOrder: noop,
        commitOrder: noop,
      };
    case "match":
      return {
        kind,
        matches: {},
        matchedTargetIds: emptySelected,
        selectedTargetFor: () => null,
        matchedItemFor: () => null,
        setMatch: noop,
        setMatches: noop,
        removeTargetMatch: noop,
        clearMatches: noop,
      };
    case "classify":
      return {
        kind,
        placements: {},
        selectedCategoryFor: () => null,
        setPlacement: noop,
        setPlacements: noop,
        removePlacement: noop,
        clearPlacements: noop,
      };
    case "fill-blanks":
      return {
        kind,
        blanks: {},
        valueFor: () => "",
        setBlank: noop,
        commitImmediate: noop,
        clearBlank: noop,
        clearBlanks: noop,
      };
    case "spatial-hotspot":
      return {
        kind,
        clicks: [],
        capped: false,
        addClick: noopHotspotChange,
        removeClick: noop,
        clearClicks: noop,
      };
    case "spatial-placement":
      return {
        kind,
        placements: {},
        placementFor: () => null,
        setPlacement: unavailableSpatialPlacementChange,
        removePlacement: unavailableSpatialPlacementChange,
        resetPlacements: unavailableSpatialPlacementChange,
      };
  }
}

export function createSpatialPlacementInteractionRuntime({
  interaction,
  locked,
  replaceResponse,
  response,
}: {
  interaction: AssessmentInteractionContract;
  locked: boolean;
  replaceResponse: (response: Readonly<Record<string, unknown>>) => boolean;
  response: Readonly<Record<string, unknown>>;
}): SpatialPlacementInteractionRuntime {
  const current = SpatialPlacementInteractionSchema.parse(interaction);
  const markerIds = new Set<string>(current.markers.map(({ id }) => id));
  const placements = spatialPlacementRecord(response["placements"]);
  const obsoleteId = Object.keys(placements).find((markerId) => !markerIds.has(markerId));
  if (obsoleteId) {
    throw new Error(`Spatial placement response references unknown marker "${obsoleteId}".`);
  }

  const requireMarker = (markerId: string) => {
    if (!markerIds.has(markerId)) {
      throw new Error(`Spatial placement interaction received unknown marker "${markerId}".`);
    }
  };
  const commit = (nextPlacements: Readonly<Record<string, SpatialPlacementPoint>>) => {
    if (locked) return { status: "attempt-locked" } as const;
    return replaceResponse({ ...response, placements: nextPlacements })
      ? ({ status: "updated" } as const)
      : ({ status: "unavailable" } as const);
  };

  return {
    kind: "spatial-placement",
    placements,
    placementFor: (markerId) => {
      requireMarker(markerId);
      return placements[markerId] ?? null;
    },
    setPlacement: (markerId, point) => {
      requireMarker(markerId);
      const parsedPoint = SpatialPlacementPointSchema.parse(point);
      return commit({ ...placements, [markerId]: parsedPoint });
    },
    removePlacement: (markerId) => {
      requireMarker(markerId);
      const next = { ...placements };
      delete next[markerId];
      return commit(next);
    },
    resetPlacements: () => commit({}),
  };
}

interface ImmediateCommitTracker {
  problemId: AssessmentProblemId | null;
  last: string | null;
  pending: { readonly token: number; readonly fingerprint: string } | null;
  token: number;
}

function createImmediateCommitTracker(): ImmediateCommitTracker {
  return {
    problemId: null,
    last: null,
    pending: null,
    token: 0,
  };
}

export function useAssessmentInteractionRuntime(
  facade: AssessmentProblemFacade,
  problem: ProblemScope | null,
): AssessmentInteractionRuntime | null;
export function useAssessmentInteractionRuntime<K extends AssessmentInteractionKind>(
  facade: AssessmentProblemFacade,
  problem: ProblemScope | null,
  expectedKind: K,
): AssessmentInteractionRuntime<K> | null;
export function useAssessmentInteractionRuntime<K extends AssessmentInteractionKind>(
  facade: AssessmentProblemFacade,
  problem: ProblemScope | null,
  expectedKind: K | undefined,
): AssessmentInteractionRuntime<K> | null;
export function useAssessmentInteractionRuntime(
  facade: AssessmentProblemFacade,
  problem: ProblemScope | null,
  expectedKind?: AssessmentInteractionKind,
): AssessmentInteractionRuntime | null {
  const store = useAssessmentStoreApi();
  const fillCommitRef = useRef<ImmediateCommitTracker>(createImmediateCommitTracker());
  const classifyCommitRef = useRef<ImmediateCommitTracker>(createImmediateCommitTracker());
  const matchCommitRef = useRef<ImmediateCommitTracker>(createImmediateCommitTracker());

  const { problemId, responseReady, request } = facade;
  const interactionKind = problem?.state.interactionKind;
  useLayoutEffect(() => {
    const tracker =
      interactionKind === "match"
        ? matchCommitRef.current
        : interactionKind === "classify"
          ? classifyCommitRef.current
          : interactionKind === "fill-blanks"
            ? fillCommitRef.current
            : null;
    if (!tracker) return;
    if (tracker.problemId !== problemId) {
      tracker.problemId = problemId;
      tracker.token += 1;
      tracker.last = null;
      tracker.pending = null;
    }
    if (!responseReady && !request) tracker.last = null;
  }, [interactionKind, problemId, request, responseReady]);

  return useMemo<AssessmentInteractionRuntime | null>(() => {
    if (!problem) return null;

    const actualKind = problem.state.interactionKind;
    if (expectedKind && actualKind !== expectedKind) {
      throw new Error(
        `Assessment runtime expected "${expectedKind}" interaction for "${facade.authoredBlockId}", but registered "${actualKind}".`,
      );
    }

    const response = problem.state.response;
    const locked = problem.interactionLocked;
    const getLiveProblemState = () => {
      if (!store || !facade.problemId) return null;
      const state = store.getState();
      return {
        registration: state.registrations[facade.problemId] ?? null,
        problem: state.durable.problems[facade.problemId] ?? null,
        responseReady: state.transient.responseReady[facade.problemId] ?? false,
        request: state.requests[facade.problemId] ?? null,
        revealedAnswer: state.transient.revealedAnswers[facade.problemId] ?? null,
      };
    };
    const isLocked = (): boolean => {
      if (locked) return true;
      const live = getLiveProblemState();
      if (!live) return false;
      const durable = live.problem;
      if (!durable) return live.revealedAnswer !== null;
      const maxAttempts = problem.state.maxAttempts;
      const exhausted = maxAttempts !== null && durable.attemptNumber >= maxAttempts;
      return durable.submitted || exhausted || live.revealedAnswer !== null;
    };
    const readLiveResponse = (): Readonly<Record<string, unknown>> => {
      const live = getLiveProblemState();
      if (!live) return response;
      if (!live.registration || !live.problem?.response) return {};
      try {
        const decoded = live.registration.response.fromContractResponse(live.problem.response);
        const parsed = live.registration.response.schema.safeParse(decoded);
        if (parsed.success && isResponseRecord(parsed.data)) {
          return parsed.data;
        }
      } catch {
        return response;
      }
      return response;
    };
    const writeField = (field: string, value: unknown): boolean => {
      if (isLocked()) return false;
      return facade.actions.setLocalResponse({ ...readLiveResponse(), [field]: value });
    };
    const checkImmediate = () => {
      if (problem.state.feedbackMode !== "immediate" || isLocked()) return;
      const live = getLiveProblemState();
      if (live && !live.responseReady) return;
      void facade.actions.check();
    };
    const invalidateTrackedCommit = (tracker: ImmediateCommitTracker) => {
      tracker.token += 1;
      tracker.last = null;
      tracker.pending = null;
    };
    const commitTrackedImmediate = (
      tracker: ImmediateCommitTracker,
      fallbackResponse: Readonly<Record<string, unknown>>,
    ) => {
      if (isLocked() || problem.state.feedbackMode !== "immediate" || !facade.capability) {
        return;
      }
      const live = getLiveProblemState();
      let fingerprint: string;
      if (live) {
        if (!live.responseReady || !live.problem?.response) return;
        fingerprint = JSON.stringify(live.problem.response);
        if (live.problem.checkResult !== null) {
          tracker.last = fingerprint;
          return;
        }
        if (
          live.request &&
          (live.request.status === "pending" ||
            (live.request.status === "error" && live.request.operation === "check"))
        ) {
          return;
        }
      } else {
        if (facade.request || !facade.capability.hasResponse(fallbackResponse)) return;
        fingerprint = JSON.stringify(facade.capability.toContractResponse(fallbackResponse));
      }

      if (tracker.last === fingerprint || tracker.pending?.fingerprint === fingerprint) {
        return;
      }

      const token = ++tracker.token;
      tracker.pending = { token, fingerprint };
      void facade.actions
        .check()
        .then(
          (result) => {
            if (result && tracker.token === token) {
              tracker.last = fingerprint;
            }
          },
          () => undefined,
        )
        .finally(() => {
          if (tracker.pending?.token === token) {
            tracker.pending = null;
          }
        });
    };

    switch (actualKind) {
      case "single-select": {
        const selectedId = typeof response["choices"] === "string" ? response["choices"] : null;
        const selectedIds = selectedId ? [selectedId] : [];
        const selected = new Set(selectedIds);
        const correctChoiceIds = correctChoiceIdsForProblem("single-select", problem);
        const displaySelected =
          problem.answerView === "correct" && correctChoiceIds.size > 0
            ? correctChoiceIds
            : selected;
        return {
          kind: "single-select",
          inputType: "radio",
          selectedIds,
          displaySelectedIds: Array.from(displaySelected),
          selected,
          isSelected: (choiceId: string) => displaySelected.has(choiceId),
          select: (choiceId: string) => {
            const liveChoices = readLiveResponse()["choices"];
            if (typeof liveChoices === "string" && liveChoices === choiceId) return;
            if (!writeField("choices", choiceId)) return;
            checkImmediate();
          },
          stateFor: (choiceId: string) =>
            choiceStateForProblem({
              choiceId,
              kind: "single-select",
              problem,
              selected,
            }),
        };
      }
      case "multi-select": {
        const selectedIds = stringArray(response["choices"]);
        const selected = new Set(selectedIds);
        const correctChoiceIds = correctChoiceIdsForProblem("multi-select", problem);
        const displaySelected =
          problem.answerView === "correct" && correctChoiceIds.size > 0
            ? correctChoiceIds
            : selected;
        const currentOptionIds = problem.state.currentOptionIds ?? [];
        const currentOptionIdSet = new Set(currentOptionIds);
        const selectedCount = Array.from(selected).filter((id) =>
          currentOptionIdSet.has(id),
        ).length;
        const maxSelections = problem.state.maxSelect;
        const limitReached = maxSelections !== null && selectedCount >= maxSelections;
        const overLimitCount =
          maxSelections === null ? 0 : Math.max(0, selectedCount - maxSelections);
        const changeSelection = (choiceId: string) => {
          const liveSelectedIds = stringArray(readLiveResponse()["choices"]);
          const change = resolveMultiSelectChoiceChange({
            choiceId,
            currentOptionIds,
            maxSelections,
            selectedIds: liveSelectedIds,
          });
          if (!change.changed || change.choices === null) return;
          if (!writeField("choices", change.choices)) return;
          checkImmediate();
        };
        return {
          kind: "multi-select",
          inputType: "checkbox",
          selectedIds,
          displaySelectedIds: Array.from(displaySelected),
          selected,
          selectedCount,
          maxSelections,
          limitReached,
          overLimitCount,
          isSelected: (choiceId: string) => displaySelected.has(choiceId),
          isChoiceUnavailable: (choiceId: string) =>
            !selected.has(choiceId) && maxSelections !== null && selectedCount >= maxSelections,
          toggle: changeSelection,
          select: changeSelection,
          stateFor: (choiceId: string) =>
            choiceStateForProblem({
              choiceId,
              kind: "multi-select",
              problem,
              selected,
            }),
        };
      }
      case "sequence": {
        const order = stringArray(response["order"]);
        return {
          kind: "sequence",
          order,
          setOrder: (ids: readonly string[]) => {
            const nextOrder = Array.from(ids);
            const liveOrder = stringArray(readLiveResponse()["order"]);
            if (arraysEqual(liveOrder, nextOrder)) return;
            writeField("order", nextOrder);
          },
          commitOrder: (ids: readonly string[]) => {
            const nextOrder = Array.from(ids);
            const live = getLiveProblemState();
            const liveOrder = stringArray(readLiveResponse()["order"]);
            if (arraysEqual(liveOrder, nextOrder)) {
              if (!live || live.problem?.checkResult !== null || live.request !== null) {
                return;
              }
              if (!isLocked() && live.responseReady) {
                checkImmediate();
              }
              return;
            }
            if (!writeField("order", nextOrder)) return;
            checkImmediate();
          },
        };
      }
      case "match": {
        const matches = stringRecord(response["matches"]);
        const matchedTargetIds = new Set(Object.values(matches));
        const writeMatches = (nextMatches: Readonly<Record<string, string>>): boolean => {
          const liveMatches = stringRecord(readLiveResponse()["matches"]);
          if (recordsEqual(liveMatches, nextMatches)) return false;
          if (!writeField("matches", nextMatches)) return false;
          invalidateTrackedCommit(matchCommitRef.current);
          return true;
        };
        return {
          kind: "match",
          matches,
          matchedTargetIds,
          selectedTargetFor: (itemId: string) => matches[itemId] ?? null,
          matchedItemFor: (targetId: string) =>
            Object.entries(matches).find(([, value]) => value === targetId)?.[0] ?? null,
          setMatch: (itemId: string, targetId: string) => {
            const liveResponse = readLiveResponse();
            const liveMatches = stringRecord(liveResponse["matches"]);
            const next = Object.fromEntries(
              Object.entries(liveMatches).filter(
                ([currentItemId, currentTargetId]) =>
                  currentItemId !== itemId && currentTargetId !== targetId,
              ),
            );
            const completed = { ...next, [itemId]: targetId };
            if (!writeMatches(completed)) return;
            commitTrackedImmediate(matchCommitRef.current, { ...liveResponse, matches: completed });
          },
          setMatches: (nextMatches: Readonly<Record<string, string>>) => {
            writeMatches(nextMatches);
          },
          removeTargetMatch: (targetId: string) => {
            const liveMatches = stringRecord(readLiveResponse()["matches"]);
            writeMatches(
              Object.fromEntries(
                Object.entries(liveMatches).filter(([, value]) => value !== targetId),
              ),
            );
          },
          clearMatches: () => {
            writeMatches({});
          },
        };
      }
      case "classify": {
        const placements = stringRecord(response["placements"]);
        const writePlacements = (nextPlacements: Readonly<Record<string, string>>): boolean => {
          const livePlacements = stringRecord(readLiveResponse()["placements"]);
          if (recordsEqual(livePlacements, nextPlacements)) return false;
          if (!writeField("placements", nextPlacements)) return false;
          invalidateTrackedCommit(classifyCommitRef.current);
          return true;
        };
        return {
          kind: "classify",
          placements,
          selectedCategoryFor: (itemId: string) => placements[itemId] ?? null,
          setPlacement: (itemId: string, categoryId: string) => {
            const liveResponse = readLiveResponse();
            const livePlacements = stringRecord(liveResponse["placements"]);
            const next = { ...livePlacements, [itemId]: categoryId };
            if (!writePlacements(next)) return;
            commitTrackedImmediate(classifyCommitRef.current, {
              ...liveResponse,
              placements: next,
            });
          },
          setPlacements: (nextPlacements: Readonly<Record<string, string>>) => {
            writePlacements(nextPlacements);
          },
          removePlacement: (itemId: string) => {
            const livePlacements = stringRecord(readLiveResponse()["placements"]);
            writePlacements(
              Object.fromEntries(Object.entries(livePlacements).filter(([id]) => id !== itemId)),
            );
          },
          clearPlacements: () => {
            writePlacements({});
          },
        };
      }
      case "fill-blanks": {
        const blanks = stringRecord(response["blanks"]);
        const writeBlanks = (nextBlanks: Readonly<Record<string, string>>): boolean => {
          const liveBlanks = stringRecord(readLiveResponse()["blanks"]);
          if (recordsEqual(liveBlanks, nextBlanks)) return false;
          if (!writeField("blanks", nextBlanks)) return false;
          invalidateTrackedCommit(fillCommitRef.current);
          return true;
        };
        const commitImmediate = () => {
          const liveResponse = readLiveResponse();
          commitTrackedImmediate(fillCommitRef.current, {
            blanks: stringRecord(liveResponse["blanks"]),
          });
        };
        return {
          kind: "fill-blanks",
          blanks,
          valueFor: (blankId: string) => blanks[blankId] ?? "",
          setBlank: (blankId: string, value: string) => {
            const liveBlanks = stringRecord(readLiveResponse()["blanks"]);
            const next = { ...liveBlanks, [blankId]: value };
            if (!value) delete next[blankId];
            writeBlanks(next);
          },
          commitImmediate,
          clearBlank: (blankId: string) => {
            const liveBlanks = stringRecord(readLiveResponse()["blanks"]);
            const next = { ...liveBlanks };
            delete next[blankId];
            writeBlanks(next);
          },
          clearBlanks: () => {
            writeBlanks({});
          },
        };
      }
      case "spatial-hotspot": {
        const clicks = clickArray(response["clicks"]);
        const maxClicks = problem.state.maxSelect;
        const capped = maxClicks !== null && clicks.length >= maxClicks;
        return {
          kind: "spatial-hotspot",
          clicks,
          capped,
          addClick: (click: HotspotClickRecord) => {
            const liveClicks = clickArray(readLiveResponse()["clicks"]);
            const change = resolveImageHotspotClickChange({
              click,
              clicks: liveClicks,
              locked: isLocked(),
              maxClicks,
            });
            if (change.status !== "added") return change.status;
            if (!writeField("clicks", change.clicks)) return "invalid";
            checkImmediate();
            return "added";
          },
          removeClick: (clickId: string) => {
            const liveClicks = clickArray(readLiveResponse()["clicks"]);
            writeField(
              "clicks",
              liveClicks.filter((click) => click.id !== clickId),
            );
          },
          clearClicks: () => writeField("clicks", []),
        };
      }
      case "spatial-placement":
        return createSpatialPlacementInteractionRuntime({
          interaction: problem.state.learningEventDefinition.interaction,
          locked,
          replaceResponse: (nextResponse) => {
            const updated = facade.actions.setLocalResponse(nextResponse);
            if (
              updated &&
              problem.state.feedbackMode === "immediate" &&
              facade.capability?.hasResponse(nextResponse)
            ) {
              void facade.actions.check();
            }
            return updated;
          },
          response,
        });
    }
  }, [expectedKind, facade, problem, store]);
}

export function resolveMultiSelectChoiceChange({
  choiceId,
  currentOptionIds,
  maxSelections,
  selectedIds,
}: {
  choiceId: string;
  currentOptionIds: readonly string[];
  maxSelections: number | null;
  selectedIds: readonly string[];
}): { changed: boolean; choices: string[] | null } {
  const currentOptionIdSet = new Set(currentOptionIds);
  if (!currentOptionIdSet.has(choiceId)) return { changed: false, choices: null };

  const next = new Set(selectedIds.filter((id) => currentOptionIdSet.has(id)));
  if (next.has(choiceId)) {
    next.delete(choiceId);
    return { changed: true, choices: Array.from(next) };
  }
  if (maxSelections !== null && next.size >= maxSelections) {
    return { changed: false, choices: null };
  }
  next.add(choiceId);
  return { changed: true, choices: Array.from(next) };
}

export function describeMultiSelectLimitState({
  maxSelections,
  selectedCount,
}: {
  maxSelections: number | null;
  selectedCount: number;
}): string | null {
  if (maxSelections === null || selectedCount < maxSelections) return null;
  const excess = selectedCount - maxSelections;
  if (excess > 0) {
    return `Remove ${excess} ${excess === 1 ? "selection" : "selections"} to continue.`;
  }
  return `Maximum ${maxSelections} selected. Deselect an option before choosing another.`;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function recordsEqual(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
}

function isResponseRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clickArray(value: unknown): HotspotClickRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter((click: unknown): click is HotspotClickRecord => {
    if (!isResponseRecord(click)) return false;
    return (
      typeof click["id"] === "string" &&
      typeof click["x"] === "number" &&
      typeof click["y"] === "number" &&
      (click["hotspotId"] === null || typeof click["hotspotId"] === "string")
    );
  });
}

function spatialPlacementRecord(value: unknown): Record<string, SpatialPlacementPoint> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (value === undefined) return {};
    throw new Error("Spatial placement response placements must be a record.");
  }
  return Object.fromEntries(
    Object.entries(value).map(([markerId, point]) => [
      markerId,
      SpatialPlacementPointSchema.parse(point),
    ]),
  );
}
