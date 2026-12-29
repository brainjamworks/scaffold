import { validatePortableSceneLearnerState } from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  compilePortableScene,
  createInitialPortableSceneState,
  DEFAULT_PORTABLE_SCENE_MAX_CASCADE_STEPS,
  dispatchPortableSceneEvent,
  dispatchPortableSceneEvents,
} from "./index";
import {
  createRichPortableSceneFixture,
  dataId,
  SCENE_IDS,
} from "./__tests__/portable-scene-fixtures";

function mustCompile(scene: ReturnType<typeof createRichPortableSceneFixture>) {
  const result = compilePortableScene(scene);
  if (result.isErr()) {
    throw new Error(`Unexpected compilation failure: ${JSON.stringify(result.error)}`);
  }
  expect(result.value.diagnostics).toEqual([]);
  return result.value.program;
}

describe("portable-scene-state-engine", () => {
  it("evaluates conditions against the pre-step snapshot and executes matched actions in authored order", () => {
    const secondTriggerId = dataId("trgSameEvt02");
    const program = mustCompile(
      createRichPortableSceneFixture({
        triggers: [
          {
            id: SCENE_IDS.trgActivateA,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [{ kind: "state-equals", variableId: SCENE_IDS.varStepA, value: false }],
            actions: [{ kind: "set-state", variableId: SCENE_IDS.varStepA, value: true }],
          },
          {
            // Also checks varStepA === false on the same event; because conditions read
            // the pre-step snapshot (Learner Interaction semantics), BOTH rules match!
            id: secondTriggerId,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [{ kind: "state-equals", variableId: SCENE_IDS.varStepA, value: false }],
            actions: [{ kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 2 }],
          },
        ],
      }),
    );

    const initial = createInitialPortableSceneState(program);
    const { state, report } = dispatchPortableSceneEvent(program, initial, {
      kind: "activate",
      sourceObjectId: SCENE_IDS.objHotspotA,
    });

    expect(report.end).toBe("completed");
    expect(report.steps).toHaveLength(1);
    expect(report.steps[0]?.triggerEvaluations.map((entry) => entry.kind)).toEqual([
      "matched",
      "matched",
    ]);
    expect(state.variables[SCENE_IDS.varStepA]).toBe(true);
    expect(state.variables[SCENE_IDS.varCounter]).toBe(2);
    expect(validatePortableSceneLearnerState(program.sourceScene, state).ok).toBe(true);
  });

  it("clamps integer counters within variable bounds and never repeats completion on later events", () => {
    const program = mustCompile(
      createRichPortableSceneFixture({
        triggers: [
          {
            id: SCENE_IDS.trgActivateA,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [],
            actions: [
              { kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 2 },
              { kind: "toggle-boolean", variableId: SCENE_IDS.varStepA },
              { kind: "set-visibility", targetObjectId: SCENE_IDS.objCard, visibility: "visible" },
            ],
          },
        ],
      }),
    );

    const initial = createInitialPortableSceneState(program);
    const first = dispatchPortableSceneEvent(program, initial, {
      kind: "activate",
      sourceObjectId: SCENE_IDS.objHotspotA,
    });
    expect(first.state.variables[SCENE_IDS.varCounter]).toBe(2);
    expect(first.state.completed).toBe(true);
    expect(first.report.completionChanged).toBe(true);
    expect(first.report.announcements).toEqual([
      {
        source: "completion",
        message: "All circuit nodes explored.",
        politeness: "polite",
      },
    ]);

    // Second activate clamps counter 2 + 2 -> 3 (max) and NEVER repeats completion!
    const second = dispatchPortableSceneEvent(
      program,
      first.state,
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
      { turnNumber: 2 },
    );
    expect(second.state.variables[SCENE_IDS.varCounter]).toBe(3);
    expect(second.report.steps[0]?.actionExecutions[0]?.outcome).toEqual({
      kind: "clamped",
      variableId: SCENE_IDS.varCounter,
      requestedValue: 4,
      appliedValue: 3,
    });
    expect(second.state.completed).toBe(true);
    expect(second.report.completionChanged).toBe(false);
    expect(second.report.announcements).toEqual([]);
    expect(validatePortableSceneLearnerState(program.sourceScene, second.state).ok).toBe(true);
  });

  it("handles commutative out-of-order events deterministically and triggers completion once", () => {
    const program = mustCompile(
      createRichPortableSceneFixture({
        triggers: [
          {
            id: SCENE_IDS.trgActivateA,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [{ kind: "state-not-equals", variableId: SCENE_IDS.varStepA, value: true }],
            actions: [
              { kind: "set-state", variableId: SCENE_IDS.varStepA, value: true },
              { kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 1 },
            ],
          },
          {
            id: SCENE_IDS.trgActivateB,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB },
            conditions: [{ kind: "state-at-most", variableId: SCENE_IDS.varCounter, value: 2 }],
            actions: [
              { kind: "set-state", variableId: SCENE_IDS.varStepB, value: true },
              { kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 1 },
            ],
          },
        ],
        completion: {
          rule: {
            kind: "all-of",
            rules: [
              { kind: "state-equals", variableId: SCENE_IDS.varStepA, value: true },
              { kind: "state-equals", variableId: SCENE_IDS.varStepB, value: true },
            ],
          },
          announcement: "Both explored.",
        },
      }),
    );

    const initial = createInitialPortableSceneState(program);
    const ab = dispatchPortableSceneEvents(program, initial, [
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB },
    ]);
    const ba = dispatchPortableSceneEvents(program, initial, [
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB },
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
    ]);

    expect(ab.state).toEqual(ba.state);
    expect(ab.state.completed).toBe(true);
    expect(ab.reports.map((r) => r.completionChanged)).toEqual([false, true]);
    expect(ba.reports.map((r) => r.completionChanged)).toEqual([false, true]);
  });

  it("stops cyclic focus cascades within the tested step budget without looping infinitely", () => {
    const focusAId = dataId("trgFocCycA01");
    const focusBId = dataId("trgFocCycB01");

    const program = mustCompile(
      createRichPortableSceneFixture({
        triggers: [
          {
            id: SCENE_IDS.trgActivateA,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [],
            actions: [{ kind: "focus", targetObjectId: SCENE_IDS.objHotspotB }],
          },
          {
            id: focusBId,
            when: { kind: "focus", sourceObjectId: SCENE_IDS.objHotspotB },
            conditions: [],
            actions: [
              { kind: "focus", targetObjectId: SCENE_IDS.objHotspotA },
              { kind: "announce", message: "ping", politeness: "polite" },
            ],
          },
          {
            id: focusAId,
            when: { kind: "focus", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [],
            actions: [
              { kind: "focus", targetObjectId: SCENE_IDS.objHotspotB },
              { kind: "announce", message: "pong", politeness: "polite" },
            ],
          },
        ],
      }),
    );

    const initial = createInitialPortableSceneState(program);

    const defaultBudgetRun = dispatchPortableSceneEvent(program, initial, {
      kind: "activate",
      sourceObjectId: SCENE_IDS.objHotspotA,
    });
    expect(defaultBudgetRun.report.end).toBe("cascade-budget-exceeded");
    expect(defaultBudgetRun.report.budgetLimit).toBe(DEFAULT_PORTABLE_SCENE_MAX_CASCADE_STEPS);
    expect(defaultBudgetRun.report.steps).toHaveLength(DEFAULT_PORTABLE_SCENE_MAX_CASCADE_STEPS);
    expect(defaultBudgetRun.report.droppedCascadeEvents).toHaveLength(1);
    expect(validatePortableSceneLearnerState(program.sourceScene, defaultBudgetRun.state).ok).toBe(
      true,
    );

    const smallBudgetRun = dispatchPortableSceneEvent(
      program,
      initial,
      { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
      { maxCascadeSteps: 5 },
    );
    expect(smallBudgetRun.report.end).toBe("cascade-budget-exceeded");
    expect(smallBudgetRun.report.steps).toHaveLength(5);
    expect(smallBudgetRun.report.steps.map((step) => step.depth)).toEqual([0, 1, 2, 3, 4]);
    expect(smallBudgetRun.report.droppedCascadeEvents).toEqual([
      { kind: "focus", sourceObjectId: SCENE_IDS.objHotspotB },
    ]);
  });

  it("completes acyclic focus cascades cleanly within budget", () => {
    const focusBId = dataId("trgFocChain1");
    const program = mustCompile(
      createRichPortableSceneFixture({
        triggers: [
          {
            id: SCENE_IDS.trgActivateA,
            when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
            conditions: [],
            actions: [{ kind: "focus", targetObjectId: SCENE_IDS.objHotspotB }],
          },
          {
            id: focusBId,
            when: { kind: "focus", sourceObjectId: SCENE_IDS.objHotspotB },
            conditions: [],
            actions: [
              { kind: "set-state", variableId: SCENE_IDS.varStepB, value: true },
              { kind: "focus", targetObjectId: SCENE_IDS.objCard },
            ],
          },
        ],
      }),
    );

    const initial = createInitialPortableSceneState(program);
    const result = dispatchPortableSceneEvent(program, initial, {
      kind: "activate",
      sourceObjectId: SCENE_IDS.objHotspotA,
    });

    expect(result.report.end).toBe("completed");
    expect(result.report.steps).toHaveLength(2);
    expect(result.report.droppedCascadeEvents).toEqual([]);
    expect(result.state.variables[SCENE_IDS.varStepB]).toBe(true);
    expect(result.state.focusedObjectId).toBe(SCENE_IDS.objCard);
  });

  it("throws observable invariant errors on invalid dispatch options or unknown source objects", () => {
    const program = mustCompile(createRichPortableSceneFixture());
    const initial = createInitialPortableSceneState(program);

    expect(() =>
      dispatchPortableSceneEvent(
        program,
        initial,
        { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
        { maxCascadeSteps: 0 },
      ),
    ).toThrow(/positive safe integer/i);

    expect(() =>
      dispatchPortableSceneEvent(program, initial, {
        kind: "activate",
        sourceObjectId: dataId("objUnknown01"),
      }),
    ).toThrow(/is not in compiled scene/i);
  });
});
