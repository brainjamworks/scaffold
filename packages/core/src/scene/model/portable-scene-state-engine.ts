import {
  createInitialPortableSceneLearnerState,
  evaluatePortableSceneCompletion,
  type EmbeddedDataId,
  type PortableSceneActionV1,
  type PortableSceneConditionV1,
  type PortableSceneLearnerStateV1,
  type PortableSceneStateValueV1,
  type PortableSceneTriggerEventV1,
  type PortableSceneVisibilityV1,
} from "@scaffold/contracts";

import {
  createPortableSceneEventKey,
  deepFreezeClone,
  type CompiledPortableSceneProgram,
  type CompiledSceneEventTransition,
} from "./compiled-portable-scene-program";
import { assertLearnerStateMatchesProgram } from "./portable-scene-sampler";

export const DEFAULT_PORTABLE_SCENE_MAX_CASCADE_STEPS = 16;

export interface PortableSceneConditionEvaluation {
  readonly conditionIndex: number;
  readonly variableId: EmbeddedDataId;
  readonly actualValue: PortableSceneStateValueV1;
  readonly matched: boolean;
}

export type PortableSceneTriggerEvaluation =
  | {
      readonly kind: "matched";
      readonly triggerId: EmbeddedDataId;
      readonly conditions: readonly PortableSceneConditionEvaluation[];
    }
  | {
      readonly kind: "not-matched";
      readonly triggerId: EmbeddedDataId;
      readonly conditions: readonly PortableSceneConditionEvaluation[];
    };

export interface PortableSceneActionAddress {
  readonly triggerId: EmbeddedDataId;
  readonly actionIndex: number;
}

export type PortableSceneActionOutcome =
  | { readonly kind: "succeeded" }
  | {
      readonly kind: "clamped";
      readonly variableId: EmbeddedDataId;
      readonly requestedValue: number;
      readonly appliedValue: number;
    }
  | {
      readonly kind: "refused";
      readonly reason: "target-is-decorative";
      readonly targetObjectId: EmbeddedDataId;
    };

export interface PortableSceneActionExecution {
  readonly address: PortableSceneActionAddress;
  readonly actionKind: PortableSceneActionV1["kind"];
  readonly outcome: PortableSceneActionOutcome;
}

export interface PortableSceneAnnouncement {
  readonly source: "trigger" | "completion";
  readonly message: string;
  readonly politeness: "polite" | "assertive";
  readonly triggerId?: EmbeddedDataId;
  readonly actionIndex?: number;
}

export interface PortableSceneEmphasisEffect {
  readonly targetObjectId: EmbeddedDataId;
  readonly effect: "outline" | "pulse";
  readonly triggerId: EmbeddedDataId;
  readonly actionIndex: number;
}

export interface PortableSceneCascadeStepReport {
  readonly stepIndex: number;
  readonly depth: number;
  readonly event: PortableSceneTriggerEventV1;
  readonly triggerEvaluations: readonly PortableSceneTriggerEvaluation[];
  readonly actionExecutions: readonly PortableSceneActionExecution[];
}

export interface PortableSceneTurnReport {
  readonly turnNumber: number;
  readonly event: PortableSceneTriggerEventV1;
  readonly steps: readonly PortableSceneCascadeStepReport[];
  readonly announcements: readonly PortableSceneAnnouncement[];
  readonly emphasizedEffects: readonly PortableSceneEmphasisEffect[];
  readonly completionChanged: boolean;
  readonly completed: boolean;
  readonly end: "completed" | "cascade-budget-exceeded";
  readonly budgetLimit: number;
  readonly droppedCascadeEvents: readonly PortableSceneTriggerEventV1[];
}

export interface PortableSceneEventDispatchOptions {
  readonly turnNumber?: number;
  readonly maxCascadeSteps?: number;
}

export interface PortableSceneEventDispatchResult {
  readonly state: PortableSceneLearnerStateV1;
  readonly report: PortableSceneTurnReport;
}

interface QueuedSceneEvent {
  readonly event: PortableSceneTriggerEventV1;
  readonly depth: number;
}

interface MutableLearnerState {
  readonly variables: Record<string, PortableSceneStateValueV1>;
  readonly visibilityOverrides: Record<string, PortableSceneVisibilityV1>;
  readonly emphasizedObjectIds: EmbeddedDataId[];
  focusedObjectId: EmbeddedDataId | null;
}

/**
 * Creates a fresh immutable durable learner state for a compiled scene.
 */
export function createInitialPortableSceneState(
  program: CompiledPortableSceneProgram,
): PortableSceneLearnerStateV1 {
  return deepFreezeClone(createInitialPortableSceneLearnerState(program.sourceScene));
}

/**
 * Dispatches one durable learner event turn against a compiled portable scene,
 * reusing Learner Interaction's snapshot-before-actions rule evaluation and
 * authored-order execution semantics with a deterministic cascade budget.
 */
export function dispatchPortableSceneEvent(
  program: CompiledPortableSceneProgram,
  currentState: PortableSceneLearnerStateV1,
  event: PortableSceneTriggerEventV1,
  options: PortableSceneEventDispatchOptions = {},
): PortableSceneEventDispatchResult {
  assertLearnerStateMatchesProgram(program, currentState);

  const turnNumber = options.turnNumber ?? 1;
  const maxCascadeSteps = options.maxCascadeSteps ?? DEFAULT_PORTABLE_SCENE_MAX_CASCADE_STEPS;
  if (!Number.isSafeInteger(turnNumber) || turnNumber < 1) {
    throw new Error("PortableScene turnNumber must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(maxCascadeSteps) || maxCascadeSteps < 1) {
    throw new Error("PortableScene maxCascadeSteps must be a positive safe integer.");
  }
  if (!program.objectById.has(event.sourceObjectId)) {
    throw new Error(
      `PortableScene event sourceObjectId "${event.sourceObjectId}" is not in compiled scene "${program.sceneId}".`,
    );
  }

  const working: MutableLearnerState = {
    variables: { ...currentState.variables },
    visibilityOverrides: { ...currentState.visibilityOverrides },
    emphasizedObjectIds: [...currentState.emphasizedObjectIds],
    focusedObjectId: currentState.focusedObjectId,
  };
  for (const variable of program.stateVariables) {
    if (!Object.hasOwn(working.variables, variable.id)) {
      working.variables[variable.id] = variable.initialValue;
    }
  }

  const queue: QueuedSceneEvent[] = [
    { event: Object.freeze({ kind: event.kind, sourceObjectId: event.sourceObjectId }), depth: 0 },
  ];
  const steps: PortableSceneCascadeStepReport[] = [];
  const announcements: PortableSceneAnnouncement[] = [];
  const emphasizedEffects: PortableSceneEmphasisEffect[] = [];
  let end: PortableSceneTurnReport["end"] = "completed";
  let droppedCascadeEvents: PortableSceneTriggerEventV1[] = [];

  while (queue.length > 0) {
    if (steps.length >= maxCascadeSteps) {
      end = "cascade-budget-exceeded";
      droppedCascadeEvents = queue.map((queued) => queued.event);
      break;
    }

    const current = queue.shift();
    if (current === undefined) throw new Error("Scene event queue lost its next event.");
    const transitions =
      program.transitionsByEvent.get(
        createPortableSceneEventKey(current.event.sourceObjectId, current.event.kind),
      ) ?? [];

    const conditionStateSnapshot = snapshotConditionVariables(transitions, working.variables);
    const triggerEvaluations = transitions.map((transition) =>
      evaluateTransition(transition, conditionStateSnapshot),
    );

    const plannedActions = transitions.flatMap((transition, transitionIndex) =>
      triggerEvaluations[transitionIndex]?.kind === "matched"
        ? transition.actions.map((action, actionIndex) => ({
            address: Object.freeze({ triggerId: transition.id, actionIndex }),
            action,
          }))
        : [],
    );

    const actionExecutions: PortableSceneActionExecution[] = [];
    for (const planned of plannedActions) {
      const outcome = applySceneAction(
        program,
        working,
        planned.action,
        planned.address,
        announcements,
        emphasizedEffects,
        queue,
        current.depth + 1,
      );
      actionExecutions.push(
        Object.freeze({
          address: planned.address,
          actionKind: planned.action.kind,
          outcome,
        }),
      );
    }

    steps.push(
      Object.freeze({
        stepIndex: steps.length,
        depth: current.depth,
        event: current.event,
        triggerEvaluations: Object.freeze(triggerEvaluations),
        actionExecutions: Object.freeze(actionExecutions),
      }),
    );
  }

  const candidateState: PortableSceneLearnerStateV1 = {
    schemaVersion: currentState.schemaVersion,
    sceneId: program.sceneId,
    variables: working.variables,
    visibilityOverrides: working.visibilityOverrides,
    emphasizedObjectIds: working.emphasizedObjectIds,
    focusedObjectId: working.focusedObjectId,
    completed: currentState.completed,
  };

  const completionSatisfied = evaluatePortableSceneCompletion(program.sourceScene, candidateState);
  const completionChanged = !currentState.completed && completionSatisfied;
  const completed = currentState.completed || completionSatisfied;

  if (completionChanged && program.completion.announcement !== undefined) {
    announcements.push(
      Object.freeze({
        source: "completion" as const,
        message: program.completion.announcement,
        politeness: "polite" as const,
      }),
    );
  }

  const nextState = deepFreezeClone<PortableSceneLearnerStateV1>({
    ...candidateState,
    completed,
  });

  const report: PortableSceneTurnReport = Object.freeze({
    turnNumber,
    event: Object.freeze({ kind: event.kind, sourceObjectId: event.sourceObjectId }),
    steps: Object.freeze(steps),
    announcements: Object.freeze(announcements),
    emphasizedEffects: Object.freeze(emphasizedEffects),
    completionChanged,
    completed,
    end,
    budgetLimit: maxCascadeSteps,
    droppedCascadeEvents: Object.freeze(droppedCascadeEvents),
  });

  return Object.freeze({ state: nextState, report });
}

export function dispatchPortableSceneEvents(
  program: CompiledPortableSceneProgram,
  initialState: PortableSceneLearnerStateV1,
  events: readonly PortableSceneTriggerEventV1[],
  options: Omit<PortableSceneEventDispatchOptions, "turnNumber"> & {
    readonly startingTurnNumber?: number;
  } = {},
): {
  readonly state: PortableSceneLearnerStateV1;
  readonly reports: readonly PortableSceneTurnReport[];
} {
  let state = initialState;
  const reports: PortableSceneTurnReport[] = [];
  const startTurn = options.startingTurnNumber ?? 1;

  for (const [index, event] of events.entries()) {
    const result = dispatchPortableSceneEvent(program, state, event, {
      turnNumber: startTurn + index,
      ...(options.maxCascadeSteps !== undefined
        ? { maxCascadeSteps: options.maxCascadeSteps }
        : {}),
    });
    state = result.state;
    reports.push(result.report);
  }

  return Object.freeze({
    state,
    reports: Object.freeze(reports),
  });
}

function snapshotConditionVariables(
  transitions: readonly CompiledSceneEventTransition[],
  variables: Readonly<Record<string, PortableSceneStateValueV1>>,
): ReadonlyMap<EmbeddedDataId, PortableSceneStateValueV1> {
  const snapshot = new Map<EmbeddedDataId, PortableSceneStateValueV1>();
  for (const transition of transitions) {
    for (const condition of transition.conditions) {
      if (snapshot.has(condition.variableId)) continue;
      const value = variables[condition.variableId];
      if (value === undefined) {
        throw new Error(
          `PortableScene condition variable "${condition.variableId}" is missing from learner state.`,
        );
      }
      snapshot.set(condition.variableId, value);
    }
  }
  return snapshot;
}

function evaluateTransition(
  transition: CompiledSceneEventTransition,
  stateSnapshot: ReadonlyMap<EmbeddedDataId, PortableSceneStateValueV1>,
): PortableSceneTriggerEvaluation {
  const conditions = transition.conditions.map((condition, conditionIndex) => {
    const actualValue = stateSnapshot.get(condition.variableId);
    if (actualValue === undefined) {
      throw new Error(
        `PortableScene trigger "${transition.id}" lost condition variable "${condition.variableId}".`,
      );
    }
    return Object.freeze({
      conditionIndex,
      variableId: condition.variableId,
      actualValue,
      matched: evaluateCondition(condition, actualValue),
    });
  });

  return Object.freeze({
    kind: conditions.every(({ matched }) => matched)
      ? ("matched" as const)
      : ("not-matched" as const),
    triggerId: transition.id,
    conditions: Object.freeze(conditions),
  });
}

function evaluateCondition(
  condition: PortableSceneConditionV1,
  actualValue: PortableSceneStateValueV1,
): boolean {
  switch (condition.kind) {
    case "state-equals":
      return actualValue === condition.value;
    case "state-not-equals":
      return actualValue !== condition.value;
    case "state-at-least":
      return typeof actualValue === "number" && actualValue >= condition.value;
    case "state-at-most":
      return typeof actualValue === "number" && actualValue <= condition.value;
  }
}

function applySceneAction(
  program: CompiledPortableSceneProgram,
  working: MutableLearnerState,
  action: PortableSceneActionV1,
  address: PortableSceneActionAddress,
  announcements: PortableSceneAnnouncement[],
  emphasizedEffects: PortableSceneEmphasisEffect[],
  queue: QueuedSceneEvent[],
  nextDepth: number,
): PortableSceneActionOutcome {
  switch (action.kind) {
    case "set-visibility": {
      working.visibilityOverrides[action.targetObjectId] = action.visibility;
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "toggle-visibility": {
      const target = program.objectById.get(action.targetObjectId);
      const current =
        working.visibilityOverrides[action.targetObjectId] ?? target?.initialVisibility;
      if (current === undefined)
        throw new Error(`Missing visibility for scene target "${action.targetObjectId}".`);
      working.visibilityOverrides[action.targetObjectId] =
        current === "visible" ? "hidden" : "visible";
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "emphasize": {
      if (!working.emphasizedObjectIds.includes(action.targetObjectId)) {
        working.emphasizedObjectIds.push(action.targetObjectId);
      }
      emphasizedEffects.push(
        Object.freeze({
          targetObjectId: action.targetObjectId,
          effect: action.effect,
          triggerId: address.triggerId,
          actionIndex: address.actionIndex,
        }),
      );
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "focus": {
      const target = program.objectById.get(action.targetObjectId);
      if (target === undefined) throw new Error(`Missing focus target "${action.targetObjectId}".`);
      if (target.decorative) {
        return Object.freeze({
          kind: "refused" as const,
          reason: "target-is-decorative" as const,
          targetObjectId: action.targetObjectId,
        });
      }
      working.focusedObjectId = action.targetObjectId;
      const focusKey = createPortableSceneEventKey(action.targetObjectId, "focus");
      if (program.transitionsByEvent.has(focusKey)) {
        queue.push({
          event: Object.freeze({ kind: "focus" as const, sourceObjectId: action.targetObjectId }),
          depth: nextDepth,
        });
      }
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "set-state": {
      working.variables[action.variableId] = action.value;
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "toggle-boolean": {
      const current = working.variables[action.variableId];
      if (typeof current !== "boolean") {
        throw new Error(
          `PortableScene toggle-boolean variable "${action.variableId}" does not hold a boolean.`,
        );
      }
      working.variables[action.variableId] = !current;
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "increment-counter": {
      const variable = program.stateVariableById.get(action.variableId);
      const current = working.variables[action.variableId];
      if (!variable || variable.kind !== "integer" || typeof current !== "number") {
        throw new Error(
          `PortableScene increment-counter variable "${action.variableId}" is not an integer.`,
        );
      }
      const requestedValue = current + action.delta;
      const appliedValue = Math.min(variable.max, Math.max(variable.min, requestedValue));
      working.variables[action.variableId] = appliedValue;
      if (appliedValue !== requestedValue) {
        return Object.freeze({
          kind: "clamped" as const,
          variableId: action.variableId,
          requestedValue,
          appliedValue,
        });
      }
      return Object.freeze({ kind: "succeeded" as const });
    }
    case "announce": {
      announcements.push(
        Object.freeze({
          source: "trigger" as const,
          message: action.message,
          politeness: action.politeness,
          triggerId: address.triggerId,
          actionIndex: address.actionIndex,
        }),
      );
      return Object.freeze({ kind: "succeeded" as const });
    }
  }
}
