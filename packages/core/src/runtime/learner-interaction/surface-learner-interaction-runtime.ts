import type { EmbeddedNodeId } from "@scaffold/contracts";

import type {
  ControlBinding,
  ControlEvent,
  ControlBindingRegistry,
  EventSource,
} from "@/document/control-binding/control-binding";
import type { SemanticInteractionOrigin } from "@/document/semantic-target-interaction/semantic-target-interaction";
import type { SemanticTargetInteractionCoordinator } from "@/document/semantic-target-interaction/semantic-target-interaction-coordinator";
import type { CompiledLearnerRequirement } from "@/runtime/presentation/compiled-presentation-program";
import type {
  CompiledSurfaceLearnerInteractionProgram,
  LearnerInteractionTurnReport,
} from "@/learner-interaction/model";
import type {
  PresentationGateObservationPort,
  PresentationGateObservationSnapshot,
  PresentationGatePort,
} from "@/runtime/presentation/presentation-progression-gate";

import type { LearnerInteractionSurfaceNavigationPort } from "./learner-interaction-event-turn";
import { executeLearnerInteractionEventTurn } from "./learner-interaction-event-turn";

export interface CreateSurfaceLearnerInteractionRuntimeInput {
  readonly program: CompiledSurfaceLearnerInteractionProgram;
  readonly controlBindings: Pick<ControlBindingRegistry, "get">;
  readonly semanticTargets: SemanticTargetInteractionCoordinator;
  readonly surfaceNavigation: SurfaceLearnerInteractionNavigationPort;
  readonly semanticInteractionOrigin: Extract<
    SemanticInteractionOrigin,
    "author-preview" | "learner-interaction-rule"
  >;
  readonly executionEnabled?: boolean;
}

export interface SurfaceLearnerInteractionNavigationContext {
  readonly satisfiesActiveLearnerRequirement: boolean;
}

export interface SurfaceLearnerInteractionNavigationPort {
  navigate(
    surfaceId: EmbeddedNodeId,
    signal: AbortSignal,
    context: SurfaceLearnerInteractionNavigationContext,
  ): ReturnType<LearnerInteractionSurfaceNavigationPort["navigate"]>;
}

export interface SurfaceLearnerInteractionRuntime
  extends PresentationGatePort, PresentationGateObservationPort {
  subscribeReports(listener: (report: LearnerInteractionTurnReport) => void): () => void;
  setExecutionEnabled(enabled: boolean): void;
  dispose(): void;
}

const INACTIVE_GATE_OBSERVATION = Object.freeze({ status: "inactive" as const });
const AWAITING_GATE_OBSERVATION = Object.freeze({ status: "awaiting-satisfaction" as const });
const SATISFIED_GATE_OBSERVATION = Object.freeze({ status: "satisfaction-observed" as const });

export function createSurfaceLearnerInteractionRuntime({
  program,
  controlBindings,
  semanticTargets,
  surfaceNavigation,
  semanticInteractionOrigin,
  executionEnabled: initialExecutionEnabled = true,
}: CreateSurfaceLearnerInteractionRuntimeInput): SurfaceLearnerInteractionRuntime {
  const eventSources = requireStaticEventSources(program, controlBindings);
  const unsubscribeOwners: (() => void)[] = [];
  const reportListeners = new Set<(report: LearnerInteractionTurnReport) => void>();
  const gateObservationListeners = new Set<() => void>();
  const queuedEvents: QueuedLearnerEvent[] = [];
  const disposalReason = new Error("Surface Learner Interaction runtime was disposed.");
  const executionGateReason = new Error("Surface Learner Interaction execution was suspended.");
  let phase: RuntimePhase = "active";
  let executionEnabled = initialExecutionEnabled;
  let drainCompletion:
    | { promise: Promise<void>; resolve: (drain: Promise<void>) => void }
    | undefined;
  let drainPhase: "idle" | "running" | "finishing" = "idle";
  let receivingEvent = false;
  let nextTurnNumber = 1;
  let currentOperation: AbortController | undefined;
  let activeGate: ActiveGate | undefined;
  let gateObservation: PresentationGateObservationSnapshot = INACTIVE_GATE_OBSERVATION;

  try {
    for (const { ownerId, eventSource } of eventSources) {
      unsubscribeOwners.push(subscribeOwner(eventSource, ownerId));
    }
  } catch (error) {
    unsubscribeAllOwners(unsubscribeOwners);
    throw error;
  }

  const runtime: SurfaceLearnerInteractionRuntime = {
    waitUntilSatisfied(requirement, { signal }) {
      if (phase !== "active") {
        throw new Error("Cannot wait for learner satisfaction after runtime termination.");
      }
      if (activeGate) {
        throw new Error("Cannot register a second learner requirement while one is active.");
      }
      if (signal.aborted) return new Promise<void>(() => undefined);
      if (requirement.kind === "state") {
        const binding = requireGateBinding(requirement.ownerId);
        const stateReader = binding.stateReader;
        if (!stateReader) {
          throw new Error(
            `Presentation learner gate owner "${requirement.ownerId}" has no State Reader.`,
          );
        }
        if (
          stateReader.read({ targetId: requirement.targetId, key: requirement.key }) ===
          requirement.equals
        ) {
          return Promise.resolve();
        }
        const eventSource = binding.eventSource;
        if (!eventSource) {
          throw new Error(
            `Presentation learner gate owner "${requirement.ownerId}" has no Event Source.`,
          );
        }
        const dynamicUnsubscribe = subscribeGateOwner(requirement.ownerId, binding, eventSource);
        let resolve!: () => void;
        const promise = new Promise<void>((resolvePromise) => {
          resolve = resolvePromise;
        });
        const gate: ActiveStateGate = {
          kind: "state",
          requirement,
          binding,
          signal,
          resolve,
          dynamicUnsubscribe,
          onAbort: () => cancelGate(gate),
        };
        activeGate = gate;
        signal.addEventListener("abort", gate.onAbort, { once: true });
        publishGateObservation(AWAITING_GATE_OBSERVATION);
        if (signal.aborted) cancelGate(gate);
        return promise;
      }

      const binding = requireGateBinding(requirement.ownerId);
      const eventSource = binding.eventSource;
      if (!eventSource) {
        throw new Error(
          `Presentation learner gate owner "${requirement.ownerId}" has no Event Source.`,
        );
      }
      const dynamicUnsubscribe = subscribeGateOwner(requirement.ownerId, binding, eventSource);
      let resolve!: () => void;
      const promise = new Promise<void>((resolvePromise) => {
        resolve = resolvePromise;
      });
      const gate: ActiveEventGate = {
        kind: "event",
        requirement,
        binding,
        signal,
        resolve,
        dynamicUnsubscribe,
        onAbort: () => cancelGate(gate),
      };
      activeGate = gate;
      signal.addEventListener("abort", gate.onAbort, { once: true });
      publishGateObservation(AWAITING_GATE_OBSERVATION);
      if (signal.aborted) cancelGate(gate);
      return promise;
    },

    getGateObservationSnapshot() {
      if (phase === "disposed") {
        throw new Error(
          "Cannot read gate observation after Surface Learner Interaction termination.",
        );
      }
      return gateObservation;
    },

    subscribeGateObservation(listener) {
      if (phase !== "active") {
        throw new Error(
          "Cannot subscribe to gate observation after Surface Learner Interaction termination.",
        );
      }
      gateObservationListeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        gateObservationListeners.delete(listener);
      };
    },

    subscribeReports(listener) {
      if (phase !== "active") {
        throw new Error(
          phase === "disposed"
            ? "Cannot subscribe to reports after Surface Learner Interaction disposal."
            : "Cannot subscribe to reports after Surface Learner Interaction termination.",
        );
      }
      reportListeners.add(listener);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        reportListeners.delete(listener);
      };
    },

    setExecutionEnabled(enabled) {
      if (phase !== "active" || executionEnabled === enabled) return;
      executionEnabled = enabled;
      if (enabled) return;
      queuedEvents.length = 0;
      currentOperation?.abort(executionGateReason);
      if (activeGate?.kind === "event" && activeGate.matchingEvent) {
        delete activeGate.matchingEvent;
        publishGateObservation(AWAITING_GATE_OBSERVATION);
      }
    },

    dispose() {
      if (phase !== "active") return;
      phase = "disposed";
      queuedEvents.length = 0;
      reportListeners.clear();
      gateObservationListeners.clear();
      const defects: unknown[] = [];
      try {
        cancelGate(activeGate);
      } catch (error) {
        appendDefects(defects, error);
      }
      try {
        currentOperation?.abort(disposalReason);
      } catch (error) {
        appendDefects(defects, error);
      }
      try {
        unsubscribeAllOwners(unsubscribeOwners);
      } catch (error) {
        appendDefects(defects, error);
      }
      throwCollectedDefects(defects, "Surface Learner Interaction disposal failed.");
    },
  };

  return Object.freeze(runtime);

  function subscribeOwner(eventSource: EventSource, ownerId: EmbeddedNodeId): () => void {
    // Control publishers can ignore the result. Preserve completion for observers
    // that await the drain, including its rejection if a turn fails unexpectedly.
    return eventSource.subscribe((event) => receiveEvent(ownerId, event));
  }

  function receiveEvent(ownerId: EmbeddedNodeId, event: ControlEvent): Promise<void> | undefined {
    if (phase !== "active" || !executionEnabled) return;
    const queued: QueuedLearnerEvent = {
      ownerId,
      event: { targetId: event.targetId, type: event.type },
    };
    // Observers can emit another event or suspend execution synchronously.
    // Reserve the event's place before notifying them and drain after they return.
    queuedEvents.push(queued);
    const wasReceivingEvent = receivingEvent;
    const observedGate = activeGate;
    const previousObservation = gateObservation;
    receivingEvent = true;
    try {
      observeEvent(queued);
      if (drainPhase === "running" || queuedEvents.length === 0) return;
      if (!drainCompletion) {
        let resolve!: (drain: Promise<void>) => void;
        const promise = new Promise<void>((resolvePromise) => {
          resolve = resolvePromise;
        });
        drainCompletion = { promise, resolve };
      }
      return drainCompletion.promise;
    } catch (error) {
      const index = queuedEvents.indexOf(queued);
      if (index >= 0) queuedEvents.splice(index, 1);
      if (activeGate === observedGate && observedGate) {
        const defects = [error];
        try {
          if (observedGate.kind === "event" && observedGate.matchingEvent === queued) {
            delete observedGate.matchingEvent;
            publishGateObservation(AWAITING_GATE_OBSERVATION);
          } else if (observedGate.kind === "state") {
            publishGateObservation(previousObservation);
          }
        } catch (rollbackDefect) {
          appendDefects(defects, rollbackDefect);
        }
        throwCollectedDefects(defects, "Presentation gate observation and rollback failed.");
      }
      throw error;
    } finally {
      receivingEvent = wasReceivingEvent;
      if (!receivingEvent && drainPhase === "idle" && drainCompletion) {
        drainCompletion.resolve(startDrain());
      }
    }
  }

  function observeEvent(queued: QueuedLearnerEvent): void {
    const { ownerId, event } = queued;
    if (
      activeGate?.kind === "event" &&
      !activeGate.matchingEvent &&
      activeGate.requirement.ownerId === ownerId &&
      activeGate.requirement.targetId === event.targetId &&
      activeGate.requirement.type === event.type
    ) {
      activeGate.matchingEvent = queued;
      publishGateObservation(SATISFIED_GATE_OBSERVATION);
    } else if (activeGate?.kind === "state" && stateGateIsSatisfied(activeGate)) {
      publishGateObservation(SATISFIED_GATE_OBSERVATION);
    }
  }

  function startDrain(): Promise<void> {
    drainPhase = "running";
    return drainQueuedEvents().then(
      () => {
        if (queuedEvents.length > 0) return startDrain();
        drainCompletion = undefined;
        drainPhase = "idle";
      },
      (error: unknown) => {
        if (error === executionGateReason && queuedEvents.length > 0) return startDrain();
        drainCompletion = undefined;
        drainPhase = "idle";
        if (phase === "disposed" && error === disposalReason) return;
        if (error === executionGateReason) return;
        try {
          terminate("faulted");
        } catch (terminationDefect) {
          const defects = [error];
          appendDefects(defects, terminationDefect);
          throw new AggregateError(
            defects,
            "Surface Learner Interaction turn and termination both failed.",
            { cause: error },
          );
        }
        throw error;
      },
    );
  }

  async function drainQueuedEvents(): Promise<void> {
    while (phase === "active") {
      const queued = queuedEvents.shift();
      if (!queued) break;
      const operation = new AbortController();
      currentOperation = operation;
      let report: LearnerInteractionTurnReport;
      try {
        report = await executeLearnerInteractionEventTurn({
          turnNumber: nextTurnNumber,
          ownerId: queued.ownerId,
          event: queued.event,
          program,
          controlBindings,
          semanticTargets,
          surfaceNavigation: {
            navigate(targetSurfaceId, signal) {
              return surfaceNavigation.navigate(
                targetSurfaceId,
                signal,
                Object.freeze({
                  satisfiesActiveLearnerRequirement:
                    currentTurnSatisfiesActiveLearnerRequirement(queued),
                }),
              );
            },
          },
          semanticInteractionOrigin,
          signal: operation.signal,
        });
      } finally {
        if (currentOperation === operation) currentOperation = undefined;
      }
      nextTurnNumber += 1;
      if (phase !== "active") break;

      for (const listener of [...reportListeners]) {
        if (phase !== "active") break;
        listener(report);
      }
      if (phase !== "active") break;
      if (report.end === "surface-navigation-committed") {
        terminate("navigation-committed");
        break;
      }
      if (activeGate?.kind === "event" && activeGate.matchingEvent === queued) {
        assertCurrentEventGateBinding(activeGate);
        satisfyGate(activeGate);
      } else if (activeGate?.kind === "state" && stateGateIsSatisfied(activeGate)) {
        satisfyGate(activeGate);
      } else if (activeGate?.kind === "state") {
        publishGateObservation(AWAITING_GATE_OBSERVATION);
      }
    }
    // A publisher in this microtask gap can await the current batch. During a
    // turn, publishers may themselves be awaited by commands in that batch.
    drainPhase = "finishing";
  }

  function terminate(nextPhase: Exclude<RuntimePhase, "active" | "disposed">): void {
    if (phase !== "active") return;
    phase = nextPhase;
    queuedEvents.length = 0;
    reportListeners.clear();
    const defects: unknown[] = [];
    try {
      cancelGate(activeGate);
    } catch (error) {
      appendDefects(defects, error);
    }
    gateObservationListeners.clear();
    try {
      unsubscribeAllOwners(unsubscribeOwners);
    } catch (error) {
      appendDefects(defects, error);
    }
    throwCollectedDefects(defects, "Surface Learner Interaction termination failed.");
  }

  function requireGateBinding(ownerId: EmbeddedNodeId): ControlBinding {
    const binding = controlBindings.get(ownerId);
    if (!binding) {
      throw new Error(
        `Presentation learner gate owner "${ownerId}" has no current Control Binding.`,
      );
    }
    if (binding.ownerId !== ownerId) {
      throw new Error(`Presentation learner gate owner "${ownerId}" has a stale Control Binding.`);
    }
    const staticOwner = eventSources.find(({ ownerId: candidateId }) => candidateId === ownerId);
    if (staticOwner && staticOwner.binding !== binding) {
      throw new Error(`Presentation learner gate owner "${ownerId}" has a stale Control Binding.`);
    }
    return binding;
  }

  function subscribeGateOwner(
    ownerId: EmbeddedNodeId,
    binding: ControlBinding,
    eventSource: EventSource,
  ): (() => void) | undefined {
    const staticOwner = eventSources.find(({ ownerId: candidateId }) => candidateId === ownerId);
    if (staticOwner) {
      if (staticOwner.binding !== binding) {
        throw new Error(
          `Presentation learner gate owner "${ownerId}" has a stale Control Binding.`,
        );
      }
      return undefined;
    }
    return subscribeOwner(eventSource, ownerId);
  }

  function stateGateIsSatisfied(gate: ActiveStateGate): boolean {
    const binding = requireGateBinding(gate.requirement.ownerId);
    if (binding !== gate.binding) {
      throw new Error(
        `Presentation learner gate owner "${gate.requirement.ownerId}" has a stale Control Binding.`,
      );
    }
    const stateReader = binding.stateReader;
    if (!stateReader) {
      throw new Error(
        `Presentation learner gate owner "${gate.requirement.ownerId}" has no State Reader.`,
      );
    }
    return (
      stateReader.read({ targetId: gate.requirement.targetId, key: gate.requirement.key }) ===
      gate.requirement.equals
    );
  }

  function currentTurnSatisfiesActiveLearnerRequirement(queued: QueuedLearnerEvent): boolean {
    const gate = activeGate;
    if (!gate) return false;
    if (gate.kind === "state") return stateGateIsSatisfied(gate);
    if (gate.matchingEvent !== queued) return false;
    assertCurrentEventGateBinding(gate);
    return true;
  }

  function assertCurrentEventGateBinding(gate: ActiveEventGate): void {
    const binding = requireGateBinding(gate.requirement.ownerId);
    if (binding !== gate.binding) {
      throw new Error(
        `Presentation learner gate owner "${gate.requirement.ownerId}" has a stale Control Binding.`,
      );
    }
  }

  function cancelGate(gate: ActiveGate | undefined): void {
    if (!gate || activeGate !== gate) return;
    activeGate = undefined;
    gate.signal.removeEventListener("abort", gate.onAbort);
    const defects: unknown[] = [];
    try {
      gate.dynamicUnsubscribe?.();
    } catch (error) {
      appendDefects(defects, error);
    }
    try {
      publishGateObservation(INACTIVE_GATE_OBSERVATION);
    } catch (error) {
      appendDefects(defects, error);
    }
    throwCollectedDefects(defects, "Presentation learner gate cancellation failed.");
  }

  function satisfyGate(gate: ActiveGate): void {
    cancelGate(gate);
    gate.resolve();
  }

  function publishGateObservation(next: PresentationGateObservationSnapshot): void {
    if (gateObservation.status === next.status) return;
    gateObservation = next;
    const defects: unknown[] = [];
    for (const listener of [...gateObservationListeners]) {
      try {
        listener();
      } catch (error) {
        appendDefects(defects, error);
      }
    }
    throwCollectedDefects(defects, "Presentation gate observation listeners failed.");
  }
}

type RuntimePhase = "active" | "disposed" | "navigation-committed" | "faulted";

interface QueuedLearnerEvent {
  readonly ownerId: EmbeddedNodeId;
  readonly event: ControlEvent;
}

interface ActiveEventGate {
  readonly kind: "event";
  readonly requirement: Extract<CompiledLearnerRequirement, { readonly kind: "event" }>;
  readonly binding: ControlBinding;
  readonly signal: AbortSignal;
  readonly resolve: () => void;
  readonly onAbort: () => void;
  readonly dynamicUnsubscribe: (() => void) | undefined;
  matchingEvent?: QueuedLearnerEvent;
}

interface ActiveStateGate {
  readonly kind: "state";
  readonly requirement: Extract<CompiledLearnerRequirement, { readonly kind: "state" }>;
  readonly binding: ControlBinding;
  readonly signal: AbortSignal;
  readonly resolve: () => void;
  readonly onAbort: () => void;
  readonly dynamicUnsubscribe: (() => void) | undefined;
}

type ActiveGate = ActiveEventGate | ActiveStateGate;

interface StaticOwnerEventSource {
  readonly ownerId: EmbeddedNodeId;
  readonly binding: ControlBinding;
  readonly eventSource: EventSource;
}

function requireStaticEventSources(
  program: CompiledSurfaceLearnerInteractionProgram,
  controlBindings: Pick<ControlBindingRegistry, "get">,
): readonly StaticOwnerEventSource[] {
  const ownerIds = new Set<EmbeddedNodeId>();
  for (const rules of program.rulesByEvent.values()) {
    for (const rule of rules) ownerIds.add(rule.when.ownerId);
  }

  return [...ownerIds].map((ownerId) => {
    const binding = controlBindings.get(ownerId);
    if (!binding) {
      throw new Error(
        `Surface Learner Interaction owner "${ownerId}" has no current Control Binding.`,
      );
    }
    const eventSource = binding.eventSource;
    if (!eventSource) {
      throw new Error(`Surface Learner Interaction owner "${ownerId}" has no Event Source.`);
    }
    return { ownerId, binding, eventSource };
  });
}

function unsubscribeAllOwners(unsubscribeOwners: (() => void)[]): void {
  const defects: unknown[] = [];
  for (const unsubscribe of unsubscribeOwners.splice(0)) {
    try {
      unsubscribe();
    } catch (error) {
      appendDefects(defects, error);
    }
  }
  throwCollectedDefects(defects, "Surface Learner Interaction owner cleanup failed.");
}

function appendDefects(defects: unknown[], error: unknown): void {
  if (error instanceof AggregateError) {
    defects.push(...error.errors);
    return;
  }
  defects.push(error);
}

function throwCollectedDefects(defects: readonly unknown[], message: string): void {
  if (defects.length === 0) return;
  if (defects.length === 1) throw defects[0];
  throw new AggregateError(defects, message, { cause: defects[0] });
}
