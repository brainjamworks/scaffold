import { EmbeddedDataIdSchema } from "./embedded-id";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import {
  CourseDocumentAttrsSchema,
  PORTABLE_SCENE_ACTION_KINDS,
  PORTABLE_SCENE_COMPLETION_RULE_KINDS,
  PORTABLE_SCENE_CONDITION_KINDS,
  PORTABLE_SCENE_MAX_COMPLETION_DEPTH,
  PORTABLE_SCENE_MAX_CONTENT_DEPTH,
  PORTABLE_SCENE_MAX_MOTION_SCALE,
  PORTABLE_SCENE_MOTION_PROPERTIES,
  PORTABLE_SCENE_OBJECT_KINDS,
  PORTABLE_SCENE_PATH_COMMAND_KINDS,
  PORTABLE_SCENE_TRIGGER_EVENT_KINDS,
  PortableSceneCompletionRuleV1Schema,
  PortableSceneLearnerStateV1Schema,
  PortableSceneRichDocumentV1Schema,
  PortableSceneV1Schema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
  SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION,
  SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION,
  createInitialPortableSceneLearnerState,
  evaluatePortableSceneCompletion,
  formatPortableSceneDiagnostic,
  validatePortableScene,
  validatePortableSceneLearnerState,
  type PortableSceneDiagnostic,
  type PortableSceneLearnerStateV1,
  type PortableSceneV1,
} from "./index";
import {
  FAULT_ISOLATION_COMPLETED_STATE_FIXTURE,
  FAULT_ISOLATION_WALKTHROUGH_SCENE_FIXTURE,
  LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE,
  LABELLED_DIAGRAM_SCENE_FIXTURE,
  PORTABLE_SCENE_NEGATIVE_FIXTURES,
  THREE_CLUE_EXPLORATION_SCENE_FIXTURE,
  THREE_CLUE_PARTIAL_STATE_FIXTURE,
  THREE_CLUE_SOLVED_STATE_FIXTURE,
  createMinimalValidSceneFixture,
  createPortableSceneInputFixture,
  requireFixtureValue,
} from "./portable-scene.fixtures";

function expectValidAndRoundTrips(scene: unknown): PortableSceneV1 {
  const result = validatePortableScene(scene);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`Expected valid scene, got: ${JSON.stringify(result.diagnostics)}`);
  }

  const zodParsed = PortableSceneV1Schema.parse(scene);
  expect(zodParsed).toEqual(result.value);
  expectTypeOf(zodParsed).toEqualTypeOf<PortableSceneV1>();

  const roundTripped = JSON.parse(JSON.stringify(result.value)) as unknown;
  expect(roundTripped).toEqual(result.value);

  const revalidated = validatePortableScene(roundTripped);
  expect(revalidated).toEqual({ ok: true, value: result.value });

  return result.value;
}

function expectRejectedWithDiagnostics(input: unknown): readonly PortableSceneDiagnostic[] {
  const result = validatePortableScene(input);
  expect(result.ok).toBe(false);
  expect(PortableSceneV1Schema.safeParse(input).success).toBe(false);
  if (result.ok) {
    throw new Error("Expected invalid portable scene to fail validation.");
  }
  return result.diagnostics;
}

describe("PortableSceneV1 standalone contract", () => {
  it("stays standalone without altering the v6 course document envelope", () => {
    expect(SCAFFOLD_DOCUMENT_FORMAT_VERSION).toBe(6);
    expect(SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION).toBe(1);
    expect(SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION).toBe(1);
    expect(
      CourseDocumentAttrsSchema.safeParse({
        schemaVersion: 6,
        mode: "page",
        surfaceSize: "fluid",
        theme: {
          schemaVersion: 1,
          design: { id: "default", revision: "1" },
          colourSystem: { id: "default", revision: "1" },
          overrides: {},
        },
        portableScene: LABELLED_DIAGRAM_SCENE_FIXTURE,
      }).success,
    ).toBe(false);
    expect("portableScene" in CourseDocumentAttrsSchema.innerType().innerType().shape).toBe(false);
  });

  it("validates and JSON-round-trips the labelled diagram example with separate learner state", () => {
    const parsed = expectValidAndRoundTrips(LABELLED_DIAGRAM_SCENE_FIXTURE);

    // Rich editable prose lives in real structured content nodes, referenced by stable ID
    expect(parsed.contentNodes).toHaveLength(5);
    expect(parsed.objects.filter((obj) => obj.kind === "path")).toHaveLength(3);
    expect(parsed.objects.filter((obj) => obj.kind === "group")).toHaveLength(3);

    const initialState = createInitialPortableSceneLearnerState(parsed);
    expectTypeOf(initialState).toEqualTypeOf<PortableSceneLearnerStateV1>();
    expect(initialState.completed).toBe(false);
    expect(evaluatePortableSceneCompletion(parsed, initialState)).toBe(false);
    expect(validatePortableSceneLearnerState(parsed, initialState)).toEqual({
      ok: true,
      value: initialState,
    });
    expect(JSON.parse(JSON.stringify(initialState))).toEqual(initialState);

    const completedStateValidation = validatePortableSceneLearnerState(
      parsed,
      LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE,
    );
    expect(completedStateValidation).toEqual({
      ok: true,
      value: LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE,
    });
    expect(
      PortableSceneLearnerStateV1Schema.parse(LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE),
    ).toEqual(LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE);
    expect(evaluatePortableSceneCompletion(parsed, LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE)).toBe(
      true,
    );
  });

  it("validates and JSON-round-trips the three-clue exploration game example with separate learner state progression", () => {
    const parsed = expectValidAndRoundTrips(THREE_CLUE_EXPLORATION_SCENE_FIXTURE);

    expect(parsed.contentNodes).toHaveLength(7);
    expect(parsed.objects.filter((obj) => obj.kind === "hotspot")).toHaveLength(4);
    expect(parsed.objects.filter((obj) => obj.kind === "group")).toHaveLength(4);

    const initialState = createInitialPortableSceneLearnerState(parsed);
    expect(initialState.completed).toBe(false);
    expect(evaluatePortableSceneCompletion(parsed, initialState)).toBe(false);

    const partialValidation = validatePortableSceneLearnerState(
      parsed,
      THREE_CLUE_PARTIAL_STATE_FIXTURE,
    );
    expect(partialValidation).toEqual({ ok: true, value: THREE_CLUE_PARTIAL_STATE_FIXTURE });
    expect(evaluatePortableSceneCompletion(parsed, THREE_CLUE_PARTIAL_STATE_FIXTURE)).toBe(false);

    const solvedValidation = validatePortableSceneLearnerState(
      parsed,
      THREE_CLUE_SOLVED_STATE_FIXTURE,
    );
    expect(solvedValidation).toEqual({ ok: true, value: THREE_CLUE_SOLVED_STATE_FIXTURE });
    expect(JSON.parse(JSON.stringify(THREE_CLUE_SOLVED_STATE_FIXTURE))).toEqual(
      THREE_CLUE_SOLVED_STATE_FIXTURE,
    );
    expect(evaluatePortableSceneCompletion(parsed, THREE_CLUE_SOLVED_STATE_FIXTURE)).toBe(true);
  });

  it("demonstrates a new fault-isolation configuration composed solely from existing primitives", () => {
    const parsed = expectValidAndRoundTrips(FAULT_ISOLATION_WALKTHROUGH_SCENE_FIXTURE);

    const initialState = createInitialPortableSceneLearnerState(parsed);
    expect(initialState.variables).toEqual({
      varFltMode01: "normal",
      varFltChk001: 0,
      varFltByp001: false,
      varFltIso001: false,
    });
    expect(evaluatePortableSceneCompletion(parsed, initialState)).toBe(false);

    const validatedCompleted = validatePortableSceneLearnerState(
      parsed,
      FAULT_ISOLATION_COMPLETED_STATE_FIXTURE,
    );
    expect(validatedCompleted).toEqual({
      ok: true,
      value: FAULT_ISOLATION_COMPLETED_STATE_FIXTURE,
    });
    expect(evaluatePortableSceneCompletion(parsed, FAULT_ISOLATION_COMPLETED_STATE_FIXTURE)).toBe(
      true,
    );
  });

  it("rejects unknown trigger actions with triggerId, actionKind, and allowedActionKinds", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.unknownAction(),
    );

    expect(diagnostics).toContainEqual({
      code: "unknown-action",
      path: ["triggers", 0, "actions", 0, "kind"],
      triggerId: "trgMinAct001",
      actionKind: "run-script",
      allowedActionKinds: PORTABLE_SCENE_ACTION_KINDS,
    });
  });

  it("rejects unknown object kinds, path commands, trigger events, and completion rules", () => {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    objects.push(
      {
        kind: "iframe",
        id: "objBadKind01",
        initialVisibility: "visible",
      },
      {
        kind: "path",
        id: "objBadCmd001",
        commands: [
          { kind: "move-to", x: 10, y: 10 },
          { kind: "arc-to", x: 50, y: 50 },
        ],
        stroke: {
          tone: "accent",
          width: 2,
          style: "solid",
          lineCap: "round",
          markerStart: "none",
          markerEnd: "none",
        },
        decorative: true,
        initialVisibility: "visible",
      },
    );
    const triggers = scene.triggers;
    requireFixtureValue(triggers[0]).when.kind = "double-click";
    scene.completion = { rule: { kind: "custom-expression", expr: "true" } };

    const diagnostics = expectRejectedWithDiagnostics(scene);
    expect(diagnostics).toContainEqual({
      code: "unknown-object-kind",
      path: ["objects", 3, "kind"],
      objectId: "objBadKind01",
      objectKind: "iframe",
      allowedObjectKinds: PORTABLE_SCENE_OBJECT_KINDS,
    });
    expect(diagnostics).toContainEqual({
      code: "unknown-path-command",
      path: ["objects", 4, "commands", 1, "kind"],
      objectId: "objBadCmd001",
      commandKind: "arc-to",
      allowedCommandKinds: PORTABLE_SCENE_PATH_COMMAND_KINDS,
    });
    expect(diagnostics).toContainEqual({
      code: "unknown-trigger-event",
      path: ["triggers", 0, "when", "kind"],
      triggerId: "trgMinAct001",
      eventKind: "double-click",
      allowedEventKinds: PORTABLE_SCENE_TRIGGER_EVENT_KINDS,
    });
    expect(diagnostics).toContainEqual({
      code: "unknown-completion-rule",
      path: ["completion", "rule", "kind"],
      ruleKind: "custom-expression",
      allowedRuleKinds: PORTABLE_SCENE_COMPLETION_RULE_KINDS,
    });
  });

  it("rejects scripts, raw HTML, raw SVG markup, event handlers, unsafe URLs, and disallowed rich nodes/marks", () => {
    const scriptDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.executableScriptInProse(),
    );
    expect(scriptDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["contentNodes", 0, "document", "content", 0, "content", 0, "text"],
        reason: "script-tag",
      }),
    );

    const htmlDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.rawHtmlInAccessibleText(),
    );
    expect(htmlDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["accessibleDescription"],
        reason: "raw-html-markup",
      }),
    );

    const svgDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.rawSvgMarkupInPathAndText(),
    );
    expect(svgDiagnostics).toContainEqual({
      code: "executable-content",
      path: ["objects", 3, "d"],
      reason: "raw-svg-markup",
      snippet: "d",
    });
    expect(svgDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["objects", 3, "accessibleName"],
        reason: "raw-svg-markup",
      }),
    );

    const urlDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.unsafeUrlSchemes(),
    );
    expect(urlDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["objects", 0, "source", "src"],
        reason: "unsafe-url-scheme",
      }),
    );
    expect(urlDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: [
          "contentNodes",
          0,
          "document",
          "content",
          0,
          "content",
          0,
          "marks",
          0,
          "attrs",
          "href",
        ],
        reason: "unsafe-url-scheme",
      }),
    );

    const contentDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.disallowedContentNodeAndMark(),
    );
    expect(contentDiagnostics).toContainEqual({
      code: "executable-content",
      path: ["contentNodes", 0, "document", "content", 0, "type"],
      reason: "disallowed-content-node",
      snippet: "rawHtml",
    });
    expect(contentDiagnostics).toContainEqual({
      code: "executable-content",
      path: ["contentNodes", 0, "document", "content", 1, "content", 0, "marks", 0, "type"],
      reason: "disallowed-content-mark",
      snippet: "style",
    });

    const handlerScene = { ...createMinimalValidSceneFixture(), onClick: "alert(1)" };
    handlerScene.accessibleName = "Diagram onclick=alert(1)";
    const handlerDiagnostics = expectRejectedWithDiagnostics(handlerScene);
    expect(handlerDiagnostics).toContainEqual({
      code: "executable-content",
      path: ["onClick"],
      reason: "event-handler-attribute",
      snippet: "onClick",
    });
    expect(handlerDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["accessibleName"],
        reason: "event-handler-attribute",
      }),
    );
  });

  it("rejects unbounded stage and object geometry with exact axes and bounds", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.unboundedGeometry(),
    );

    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 2, "bounds", "width"],
      objectId: "objMinCrd001",
      axis: "x",
      value: 850,
      min: 0,
      max: 800,
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 1, "geometry", "rx"],
      objectId: "objMinHot001",
      axis: "x",
      value: -10,
      min: 0,
      max: 800,
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 3, "commands", 1, "cx1"],
      objectId: "objMinPth001",
      axis: "x",
      value: 1200,
      min: 0,
      max: 800,
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 3, "commands", 1, "cy1"],
      objectId: "objMinPth001",
      axis: "y",
      value: -50,
      min: 0,
      max: 600,
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 3, "stroke", "width"],
      objectId: "objMinPth001",
      axis: "stroke-width",
      value: 120,
      min: 0.5,
      max: 64,
    });

    const badStage = createPortableSceneInputFixture();
    badStage.stage = { width: Number.POSITIVE_INFINITY, height: 0 };
    const stageDiagnostics = expectRejectedWithDiagnostics(badStage);
    expect(stageDiagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["stage", "width"],
      objectId: null,
      axis: "stage-width",
      value: Number.POSITIVE_INFINITY,
      min: 1,
      max: 10_000,
    });
    expect(stageDiagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["stage", "height"],
      objectId: null,
      axis: "stage-height",
      value: 0,
      min: 1,
      max: 10_000,
    });
  });

  it("rejects direct and indirect group cycles as well as multi-parent group graphs", () => {
    const cycleDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.groupCycleDirectAndIndirect(),
    );

    expect(cycleDiagnostics).toContainEqual({
      code: "group-cycle",
      path: ["objects", 3, "childIds", 0],
      cycleObjectIds: ["grpCycSelf01", "grpCycSelf01"],
    });
    expect(cycleDiagnostics).toContainEqual({
      code: "group-cycle",
      path: ["objects", 5, "childIds", 0],
      cycleObjectIds: ["grpCycA00001", "grpCycB00001", "grpCycA00001"],
    });

    const multiParentScene = createPortableSceneInputFixture();
    const objects = multiParentScene.objects;
    objects.push(
      {
        kind: "group",
        id: "grpParOne001",
        decorative: false,
        accessibleName: "Group 1",
        initialVisibility: "visible",
        childIds: ["objMinHot001"],
      },
      {
        kind: "group",
        id: "grpParTwo001",
        decorative: false,
        accessibleName: "Group 2",
        initialVisibility: "visible",
        childIds: ["objMinHot001"],
      },
    );
    const parentDiagnostics = expectRejectedWithDiagnostics(multiParentScene);
    expect(parentDiagnostics).toContainEqual({
      code: "multiple-group-parents",
      path: ["objects", 4, "childIds", 0],
      objectId: "objMinHot001",
      parentGroupIds: ["grpParOne001", "grpParTwo001"],
    });
  });

  it("rejects duplicate IDs with scope and firstPath facts", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.duplicateIds(),
    );

    expect(diagnostics).toContainEqual({
      code: "duplicate-id",
      path: ["objects", 3, "id"],
      id: "objMinHot001",
      scope: "object",
      firstPath: ["objects", 1, "id"],
    });
    expect(diagnostics).toContainEqual({
      code: "duplicate-id",
      path: ["readingOrder", 3],
      id: "objMinHot001",
      scope: "reading-order",
      firstPath: ["readingOrder", 1],
    });
  });

  it("rejects orphan targets across content nodes, reading order, triggers, and completion", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.orphanTargets(),
    );

    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["objects", 2, "contentNodeId"],
      targetKind: "content-node",
      targetId: "cntMissing01",
      referencedBy: "content:objMinCrd001",
    });
    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["readingOrder", 3],
      targetKind: "object",
      targetId: "objMissing01",
      referencedBy: "readingOrder",
    });
    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["triggers", 0, "actions", 2, "targetObjectId"],
      targetKind: "object",
      targetId: "objMissing02",
      referencedBy: "trigger:trgMinAct001",
    });
    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["triggers", 0, "actions", 3, "variableId"],
      targetKind: "state-variable",
      targetId: "varMissing01",
      referencedBy: "trigger:trgMinAct001",
    });
    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["completion", "rule", "targetObjectId"],
      targetKind: "object",
      targetId: "objMissing03",
      referencedBy: "completion.rule",
    });
  });

  it("rejects missing accessibility alternatives and decorative interactive elements", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.missingAlternatives(),
    );

    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["accessibleDescription"],
      subjectKind: "scene",
      subjectId: "scnMin000001",
      missing: "accessible-description",
    });
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["objects", 0, "alt"],
      subjectKind: "image",
      subjectId: "objMinImg001",
      missing: "image-alt",
    });
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["objects", 3, "transcript"],
      subjectKind: "audio",
      subjectId: "objMinAud001",
      missing: "audio-transcript",
    });
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["objects", 1],
      subjectKind: "interactive-object",
      subjectId: "objMinHot001",
      missing: "reading-order-entry",
    });

    // Decorative group hiding interactive child must also be rejected
    const decorativeGroupScene = createPortableSceneInputFixture();
    decorativeGroupScene.objects.push({
      kind: "group",
      id: "grpDecInt001",
      decorative: true,
      initialVisibility: "visible",
      childIds: ["objMinHot001"],
    });
    const decDiagnostics = expectRejectedWithDiagnostics(decorativeGroupScene);
    expect(decDiagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["objects", 3, "decorative"],
      subjectKind: "interactive-object",
      subjectId: "objMinHot001",
      missing: "non-decorative-interactive",
    });
  });

  it("rejects smuggled learner state, unsupported schema versions, and non-plain objects", () => {
    const smuggledDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.smuggledLearnerStateOnAuthoredScene(),
    );
    expect(smuggledDiagnostics).toContainEqual({
      code: "unknown-property",
      path: ["learnerState"],
      property: "learnerState",
    });
    expect(smuggledDiagnostics).toContainEqual({
      code: "unknown-property",
      path: ["completed"],
      property: "completed",
    });

    const versionDiagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.unsupportedSchemaVersion(),
    );
    expect(versionDiagnostics).toContainEqual({
      code: "unsupported-schema-version",
      path: ["schemaVersion"],
      expectedVersion: 1,
      actualVersion: 2,
    });

    class FakeScene {}
    const nonPlainResult = validatePortableScene(new FakeScene());
    expect(nonPlainResult).toEqual({
      ok: false,
      diagnostics: [
        {
          code: "invalid-input-type",
          path: [],
          expected: "plain object",
          actual: "object(FakeScene)",
        },
      ],
    });
  });

  it("accumulates all seven independent rejection classes in a single validation pass without short-circuiting", () => {
    const diagnostics = expectRejectedWithDiagnostics(
      PORTABLE_SCENE_NEGATIVE_FIXTURES.compoundMultiDefect(),
    );

    const codes = new Set(diagnostics.map((diagnostic) => diagnostic.code));
    expect(codes).toEqual(
      new Set([
        "unknown-action",
        "executable-content",
        "unbounded-geometry",
        "group-cycle",
        "duplicate-id",
        "orphan-target",
        "missing-alternative",
      ]),
    );
  });

  it("rejects invalid separate learner state with independently actionable facts", () => {
    const result = validatePortableSceneLearnerState(LABELLED_DIAGRAM_SCENE_FIXTURE, {
      schemaVersion: 99,
      sceneId: "scnOther0001",
      variables: {
        varDiagNuc01: "not-a-boolean",
        varGhost0001: true,
      },
      visibilityOverrides: {
        objGhost0001: "visible",
      },
      emphasizedObjectIds: ["objDiagCrd01", "objDiagCrd01", "objGhost0002"],
      focusedObjectId: "objDiagPth01", // decorative path cannot be focused
      completed: false,
      extraRuntimeProp: 123,
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected invalid learner state.");

    expect(result.diagnostics).toContainEqual({
      code: "unsupported-schema-version",
      path: ["schemaVersion"],
      expectedVersion: 1,
      actualVersion: 99,
    });
    expect(result.diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["sceneId"],
      targetKind: "scene",
      targetId: "scnOther0001",
      referencedBy: "learnerState.sceneId",
    });
    expect(result.diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["variables", "varDiagNuc01"],
      variableId: "varDiagNuc01",
      expectedKind: "boolean",
      actualValue: "not-a-boolean",
    });
    expect(result.diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["variables", "varGhost0001"],
      targetKind: "state-variable",
      targetId: "varGhost0001",
      referencedBy: "learnerState.variables",
    });
    expect(result.diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["visibilityOverrides", "objGhost0001"],
      targetKind: "object",
      targetId: "objGhost0001",
      referencedBy: "learnerState.visibilityOverrides",
    });
    expect(result.diagnostics).toContainEqual({
      code: "duplicate-id",
      path: ["emphasizedObjectIds", 1],
      id: "objDiagCrd01",
      scope: "emphasized-object",
      firstPath: ["emphasizedObjectIds", 0],
    });
    expect(result.diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["focusedObjectId"],
      subjectKind: "interactive-object",
      subjectId: "objDiagPth01",
      missing: "non-decorative-interactive",
    });
    expect(result.diagnostics).toContainEqual({
      code: "unknown-property",
      path: ["extraRuntimeProp"],
      property: "extraRuntimeProp",
    });
  });

  it("accepts purely decorative non-interactive imagery while rejecting decorative objects in readingOrder or triggers", () => {
    const validScene = createPortableSceneInputFixture();
    validScene.objects.push({
      kind: "media",
      mediaType: "image",
      id: "objDecBg0001",
      source: { mode: "managed", mediaId: "media-decorative-frame-v1" },
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      fit: "cover",
      decorative: true,
      initialVisibility: "visible",
    });
    expectValidAndRoundTrips(validScene);

    const invalidScene = structuredClone(validScene);
    invalidScene.readingOrder.push("objDecBg0001");
    invalidScene.triggers.push({
      id: "trgDecBad001",
      when: { kind: "activate", sourceObjectId: "objDecBg0001" },
      conditions: [],
      actions: [{ kind: "announce", message: "Clicked backdrop", politeness: "polite" }],
    });
    const diagnostics = expectRejectedWithDiagnostics(invalidScene);
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["triggers", 1, "when", "sourceObjectId"],
      subjectKind: "interactive-object",
      subjectId: "objDecBg0001",
      missing: "non-decorative-interactive",
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["readingOrder", 3],
      }),
    );
  });

  it("rejects state type mismatches, malformed paths, and out-of-range completion counts", () => {
    const scene = createPortableSceneInputFixture();
    scene.objects.push({
      kind: "path",
      id: "objBadPth001",
      commands: [{ kind: "line-to", x: 10, y: 10 }, { kind: "close" }],
      stroke: {
        tone: "neutral",
        width: 2,
        style: "solid",
        lineCap: "butt",
        markerStart: "none",
        markerEnd: "none",
      },
      decorative: true,
      initialVisibility: "visible",
    });
    const triggers = scene.triggers;
    requireFixtureValue(triggers[0]).conditions.push({
      kind: "state-at-least",
      variableId: "varMinDone01",
      value: 1,
    });
    requireFixtureValue(triggers[0]).actions.push(
      { kind: "set-state", variableId: "varMinDone01", value: "wrong-type" },
      { kind: "increment-counter", variableId: "varMinDone01", delta: 0 },
    );
    scene.completion = {
      rule: {
        kind: "at-least-count",
        count: 3,
        rules: [{ kind: "state-equals", variableId: "varMinDone01", value: true }],
      },
    };

    const diagnostics = expectRejectedWithDiagnostics(scene);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["objects", 3, "commands", 0, "kind"],
      }),
    );
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["triggers", 0, "conditions", 0, "variableId"],
      variableId: "varMinDone01",
      expectedKind: "integer",
      actualValue: "boolean",
    });
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["triggers", 0, "actions", 2, "value"],
      variableId: "varMinDone01",
      expectedKind: "boolean",
      actualValue: "wrong-type",
    });
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["triggers", 0, "actions", 3, "variableId"],
      variableId: "varMinDone01",
      expectedKind: "integer",
      actualValue: "boolean",
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["completion", "rule", "count"],
      }),
    );
  });

  it("evaluates none and any-of completion rules deterministically", () => {
    const noneScene = createMinimalValidSceneFixture();
    noneScene.completion = { rule: { kind: "none" } };
    const validatedNone = expectValidAndRoundTrips(noneScene);
    const noneState = createInitialPortableSceneLearnerState(validatedNone);
    expect(evaluatePortableSceneCompletion(validatedNone, noneState)).toBe(false);

    const anyOfScene = createMinimalValidSceneFixture();
    anyOfScene.completion = {
      rule: {
        kind: "any-of",
        rules: [
          {
            kind: "state-equals",
            variableId: requireFixtureValue(anyOfScene.stateVariables[0]).id,
            value: true,
          },
          { kind: "object-visible", targetObjectId: requireFixtureValue(anyOfScene.objects[2]).id },
        ],
      },
    };
    const validatedAny = expectValidAndRoundTrips(anyOfScene);
    const initialAny = createInitialPortableSceneLearnerState(validatedAny);
    expect(evaluatePortableSceneCompletion(validatedAny, initialAny)).toBe(false);
    expect(
      evaluatePortableSceneCompletion(validatedAny, {
        ...initialAny,
        visibilityOverrides: { [requireFixtureValue(anyOfScene.objects[2]).id]: "visible" },
      }),
    ).toBe(true);
  });

  it("keeps programming defects observable as thrown invariant errors rather than ordinary results", () => {
    const brokenScene = createMinimalValidSceneFixture();
    brokenScene.stage.width = 0;

    expect(() => createInitialPortableSceneLearnerState(brokenScene)).toThrow(
      /Invalid PortableSceneV1 invariant/,
    );
    expect(() =>
      validatePortableSceneLearnerState(brokenScene, LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE),
    ).toThrow(/Invalid PortableSceneV1 invariant/);
    expect(() =>
      evaluatePortableSceneCompletion(
        LABELLED_DIAGRAM_SCENE_FIXTURE,
        THREE_CLUE_SOLVED_STATE_FIXTURE,
      ),
    ).toThrow(/Invalid PortableSceneLearnerStateV1 invariant/);
  });

  it("keeps validatePortableScene and PortableSceneV1Schema in exact agreement across malformed, non-plain, and edge-case inputs", () => {
    const assertBothRejectIdentically = (input: unknown): readonly PortableSceneDiagnostic[] => {
      const result = validatePortableScene(input);
      const zodResult = PortableSceneV1Schema.safeParse(input);
      expect(result.ok).toBe(false);
      expect(zodResult.success).toBe(false);
      if (result.ok || zodResult.success) {
        throw new Error("Expected both validation APIs to reject malformed input.");
      }
      expect(
        zodResult.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      ).toEqual(
        result.diagnostics.map((diagnostic) => ({
          path: [...diagnostic.path],
          message: formatPortableSceneDiagnostic(diagnostic),
        })),
      );
      return result.diagnostics;
    };

    // Every negative fixture agrees 1-to-1 on issue paths and formatted messages
    for (const buildFixture of Object.values(PORTABLE_SCENE_NEGATIVE_FIXTURES)) {
      assertBothRejectIdentically(buildFixture());
    }

    // Class instance carrying all valid own properties must be rejected by BOTH APIs
    class ValidLookingScene {
      constructor(template: PortableSceneV1) {
        Object.assign(this, JSON.parse(JSON.stringify(template)));
      }
    }
    const classRootDiagnostics = assertBothRejectIdentically(
      new ValidLookingScene(createMinimalValidSceneFixture()),
    );
    expect(classRootDiagnostics).toEqual([
      {
        code: "invalid-input-type",
        path: [],
        expected: "plain object",
        actual: "object(ValidLookingScene)",
      },
    ]);

    // Nested class instances (even with valid fields) must be rejected by BOTH APIs
    class FakeStage {
      width = 800;
      height = 600;
    }
    const nestedClassScene = createPortableSceneInputFixture();
    nestedClassScene.stage = new FakeStage();
    const nestedClassDiagnostics = assertBothRejectIdentically(nestedClassScene);
    expect(nestedClassDiagnostics).toContainEqual({
      code: "invalid-input-type",
      path: ["stage"],
      expected: "plain object",
      actual: "object(FakeStage)",
    });

    // Prototype pollution own keys from JSON.parse must be rejected by BOTH APIs
    const protoScene = JSON.parse(
      JSON.stringify(createMinimalValidSceneFixture()).replace(
        "{",
        '{"__proto__":{"polluted":true},',
      ),
    ) as unknown;
    const protoDiagnostics = assertBothRejectIdentically(protoScene);
    expect(protoDiagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["__proto__"],
      }),
    );

    // Null-prototype plain objects and -0 / shared DAG references are accepted identically
    const nullProtoScene = createPortableSceneInputFixture();
    Object.setPrototypeOf(nullProtoScene, null);
    const sharedBounds = { x: -0, y: -0, width: 200, height: 150 };
    const nullProtoObjects = nullProtoScene.objects;
    requireFixtureValue(nullProtoObjects[0]).bounds = sharedBounds;
    requireFixtureValue(nullProtoObjects[2]).bounds = sharedBounds;

    const validatedNullProto = validatePortableScene(nullProtoScene);
    const zodNullProto = PortableSceneV1Schema.safeParse(nullProtoScene);
    expect(validatedNullProto.ok).toBe(true);
    expect(zodNullProto.success).toBe(true);
    if (!validatedNullProto.ok || !zodNullProto.success) {
      throw new Error("Expected null-prototype plain object with shared DAG bounds to validate.");
    }
    expect(zodNullProto.data).toEqual(validatedNullProto.value);
    const imgObj = requireFixtureValue(validatedNullProto.value.objects[0]);
    if (imgObj.kind !== "media") throw new Error("Expected media object.");
    expect(Object.is(imgObj.bounds.x, 0)).toBe(true);
    expect(Object.is(imgObj.bounds.y, 0)).toBe(true);
  });

  it("handles excessive nesting in content documents, completion rules, and arbitrary objects without stack overflow", () => {
    const buildNestedBlockquoteDoc = (depth: number): Record<string, unknown> => {
      let node: Record<string, unknown> = {
        type: "paragraph",
        content: [{ type: "text", text: "Leaf paragraph" }],
      };
      for (let i = 1; i < depth; i += 1) {
        node = { type: "blockquote", content: [node] };
      }
      return { type: "doc", content: [node] };
    };

    const buildNestedCompletionRule = (depth: number): Record<string, unknown> => {
      let rule: Record<string, unknown> = { kind: "none" };
      for (let i = 1; i < depth; i += 1) {
        rule = { kind: "all-of", rules: [rule] };
      }
      return rule;
    };

    // Exact maximum depths succeed in both APIs
    const maxDepthScene = createPortableSceneInputFixture();
    requireFixtureValue(maxDepthScene.contentNodes[0]).document = buildNestedBlockquoteDoc(
      PORTABLE_SCENE_MAX_CONTENT_DEPTH,
    );
    maxDepthScene.completion = {
      rule: buildNestedCompletionRule(PORTABLE_SCENE_MAX_COMPLETION_DEPTH),
    };
    expectValidAndRoundTrips(maxDepthScene);

    // Extreme content nesting (5,000 deep) rejects cleanly without stack overflow in both APIs
    const deepContentScene = createPortableSceneInputFixture();
    const deepDoc = buildNestedBlockquoteDoc(5_000);
    requireFixtureValue(deepContentScene.contentNodes[0]).document = deepDoc;
    const deepContentResult = validatePortableScene(deepContentScene);
    const deepContentZod = PortableSceneV1Schema.safeParse(deepContentScene);
    expect(deepContentResult.ok).toBe(false);
    expect(deepContentZod.success).toBe(false);
    if (!deepContentResult.ok) {
      expect(deepContentResult.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "invalid-value",
          expected: `content nesting depth <= ${PORTABLE_SCENE_MAX_CONTENT_DEPTH}`,
        }),
      );
    }
    expect(PortableSceneRichDocumentV1Schema.safeParse(deepDoc).success).toBe(false);

    // Extreme completion rule nesting (5,000 deep) rejects cleanly without stack overflow in both APIs
    const deepCompletionScene = createPortableSceneInputFixture();
    const deepRule = buildNestedCompletionRule(5_000);
    deepCompletionScene.completion = { rule: deepRule };
    const deepRuleResult = validatePortableScene(deepCompletionScene);
    const deepRuleZod = PortableSceneV1Schema.safeParse(deepCompletionScene);
    expect(deepRuleResult.ok).toBe(false);
    expect(deepRuleZod.success).toBe(false);
    if (!deepRuleResult.ok) {
      expect(deepRuleResult.diagnostics).toContainEqual(
        expect.objectContaining({
          code: "invalid-value",
          expected: `completion rule depth <= ${PORTABLE_SCENE_MAX_COMPLETION_DEPTH}`,
        }),
      );
    }
    expect(PortableSceneCompletionRuleV1Schema.safeParse(deepRule).success).toBe(false);

    // Arbitrary 5,000-deep plain object rejects cleanly without stack overflow
    let deepArbitrary: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 5_000; i += 1) {
      deepArbitrary = { nested: deepArbitrary };
    }
    const deepArbitraryScene = { ...createMinimalValidSceneFixture(), extraDeep: deepArbitrary };
    expect(validatePortableScene(deepArbitraryScene).ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(deepArbitraryScene).success).toBe(false);

    // Pathological diamond DAG of depth 40 (2^40 paths) finishes quickly without hang
    let diamond: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 40; i += 1) {
      diamond = { left: diamond, right: diamond };
    }
    const diamondScene = { ...createMinimalValidSceneFixture(), extraDiamond: diamond };
    expect(validatePortableScene(diamondScene).ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(diamondScene).success).toBe(false);
  });

  it("handles cyclic non-JSON objects in scene, recursive sub-schemas, and learner state without stack overflow", () => {
    // 1. Self-referencing root scene
    const cyclicRoot: Record<string, unknown> = { ...createMinimalValidSceneFixture() };
    cyclicRoot.self = cyclicRoot;
    const rootResult = validatePortableScene(cyclicRoot);
    expect(rootResult.ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(cyclicRoot).success).toBe(false);
    if (!rootResult.ok) {
      expect(rootResult.diagnostics).toContainEqual({
        code: "invalid-value",
        path: ["self"],
        expected: "acyclic JSON-compatible value",
        detail: "Circular object reference detected.",
      });
    }

    // 2. Cyclic completion rule
    const cyclicRule: { kind: string; rules: unknown[] } = { kind: "all-of", rules: [] };
    cyclicRule.rules.push(cyclicRule);
    const cyclicCompletionScene = createPortableSceneInputFixture();
    cyclicCompletionScene.completion = { rule: cyclicRule };
    expect(validatePortableScene(cyclicCompletionScene).ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(cyclicCompletionScene).success).toBe(false);
    expect(PortableSceneCompletionRuleV1Schema.safeParse(cyclicRule).success).toBe(false);

    // 3. Cyclic rich document node
    const cyclicBlockquote: { type: string; content: unknown[] } = {
      type: "blockquote",
      content: [],
    };
    cyclicBlockquote.content.push(cyclicBlockquote);
    const cyclicDoc = { type: "doc", content: [cyclicBlockquote] };
    const cyclicDocScene = createPortableSceneInputFixture();
    requireFixtureValue(cyclicDocScene.contentNodes[0]).document = cyclicDoc;
    expect(validatePortableScene(cyclicDocScene).ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(cyclicDocScene).success).toBe(false);
    expect(PortableSceneRichDocumentV1Schema.safeParse(cyclicDoc).success).toBe(false);

    // 4. Cyclic array in objects
    const cyclicArray: unknown[] = [];
    cyclicArray.push(cyclicArray);
    const cyclicObjectsScene = { ...createMinimalValidSceneFixture(), objects: cyclicArray };
    expect(validatePortableScene(cyclicObjectsScene).ok).toBe(false);
    expect(PortableSceneV1Schema.safeParse(cyclicObjectsScene).success).toBe(false);

    // 5. Cyclic learner state
    const validScene = createMinimalValidSceneFixture();
    const initialState = createInitialPortableSceneLearnerState(validScene);
    const variables: Record<string, unknown> = { ...initialState.variables };
    const cyclicState = { ...initialState, variables };
    variables.varMinDone01 = cyclicState;
    expect(validatePortableSceneLearnerState(validScene, cyclicState).ok).toBe(false);
    expect(PortableSceneLearnerStateV1Schema.safeParse(cyclicState).success).toBe(false);
  });

  it("enforces remaining domain constraints across conditions, state ranges, geometry, audio, and script-bearing http URLs", () => {
    const scene = createPortableSceneInputFixture();
    const stateVariables = scene.stateVariables;
    stateVariables.push(
      {
        kind: "integer",
        id: "varIntBad001",
        label: "Inverted range",
        min: 10,
        max: 5,
        initialValue: 20,
      },
      {
        kind: "enum",
        id: "varEnmBad001",
        label: "Duplicate enum",
        allowedValues: ["alpha", "alpha"],
        initialValue: "gamma",
      },
    );

    const objects = scene.objects;
    objects.push(
      {
        kind: "path",
        id: "objNoDraw001",
        commands: [{ kind: "move-to", x: 10, y: 10 }, { kind: "close" }],
        stroke: {
          tone: "accent",
          width: 2,
          style: "solid",
          lineCap: "round",
          markerStart: "none",
          markerEnd: "none",
        },
        fill: { tone: "accent", opacity: 1.5 },
        decorative: true,
        initialVisibility: "visible",
      },
      {
        kind: "media",
        mediaType: "audio",
        id: "objDecAud001",
        source: { mode: "external", src: "https://example.test/clip?x=<script>alert(1)</script>" },
        bounds: { x: 10, y: 10, width: Number.NaN, height: 50 },
        decorative: true,
        accessibleName: "Decorative audio",
        transcript: "Transcript text",
        initialVisibility: "visible",
      },
    );

    const triggers = scene.triggers;
    requireFixtureValue(triggers[0]).conditions.push({
      kind: "regex-match",
      variableId: "varEnmBad001",
      value: "alpha",
    });
    requireFixtureValue(triggers[0]).actions.push(
      { kind: "toggle-boolean", variableId: "varIntBad001" },
      { kind: "focus", targetObjectId: "objNoDraw001" },
    );

    const diagnostics = expectRejectedWithDiagnostics(scene);
    expect(diagnostics).toContainEqual({
      code: "unknown-condition",
      path: ["triggers", 0, "conditions", 0, "kind"],
      triggerId: "trgMinAct001",
      conditionKind: "regex-match",
      allowedConditionKinds: PORTABLE_SCENE_CONDITION_KINDS,
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["stateVariables", 1, "min"],
      }),
    );
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["stateVariables", 1, "initialValue"],
      variableId: "varIntBad001",
      expectedKind: "integer",
      actualValue: 20,
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["stateVariables", 2, "allowedValues", 1],
      }),
    );
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["stateVariables", 2, "initialValue"],
      variableId: "varEnmBad001",
      expectedKind: "enum",
      actualValue: "gamma",
    });
    expect(diagnostics).toContainEqual({
      code: "state-type-mismatch",
      path: ["triggers", 0, "actions", 2, "variableId"],
      variableId: "varIntBad001",
      expectedKind: "boolean",
      actualValue: "integer",
    });
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["triggers", 0, "actions", 3, "targetObjectId"],
      subjectKind: "interactive-object",
      subjectId: "objNoDraw001",
      missing: "non-decorative-interactive",
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "invalid-value",
        path: ["objects", 3, "commands"],
      }),
    );
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["objects", 3, "fill", "opacity"],
      objectId: "objNoDraw001",
      axis: "opacity",
      value: 1.5,
      min: 0,
      max: 1,
    });
    expect(diagnostics).toContainEqual({
      code: "missing-alternative",
      path: ["objects", 4, "decorative"],
      subjectKind: "audio",
      subjectId: "objDecAud001",
      missing: "non-decorative-interactive",
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "executable-content",
        path: ["objects", 4, "source", "src"],
        reason: "script-tag",
      }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: "unbounded-geometry",
        path: ["objects", 4, "bounds", "width"],
        objectId: "objDecAud001",
        axis: "width",
      }),
    );
  });

  it("accepts optional closed typed local motionTracks for position, scale, and opacity", () => {
    const base = createMinimalValidSceneFixture();
    const withMotion: PortableSceneV1 = {
      ...base,
      motionTracks: [
        {
          id: EmbeddedDataIdSchema.parse("trkPos000001"),
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "position",
          keyframes: [
            { atMs: 0, value: { x: 0, y: 0 }, easing: "ease-out" },
            { atMs: 500, value: { x: 120, y: -40 } },
          ],
        },
        {
          id: EmbeddedDataIdSchema.parse("trkScl000001"),
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "scale",
          keyframes: [
            { atMs: 0, value: 1, easing: "linear" },
            { atMs: 500, value: 1.5, easing: "ease-in-out" },
          ],
        },
        {
          id: EmbeddedDataIdSchema.parse("trkOpc000001"),
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "opacity",
          keyframes: [
            { atMs: 0, value: 0.25, easing: "ease-in" },
            { atMs: 500, value: 1 },
          ],
        },
      ],
    };

    const validated = expectValidAndRoundTrips(withMotion);
    expect(validated.motionTracks).toHaveLength(3);
  });

  it("rejects unknown motion properties, unknown keys, unbounded values, duplicate IDs, and orphan targets", () => {
    const base = createMinimalValidSceneFixture();
    const invalidMotionScene: Record<string, unknown> = {
      ...base,
      motionTracks: [
        {
          id: "trkBadProp01",
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "rotate",
          keyframes: [{ atMs: 0, value: 90 }],
        },
        {
          id: "trkBadBnd001",
          targetObjectId: "objOrphan999",
          property: "scale",
          keyframes: [{ atMs: 0, value: PORTABLE_SCENE_MAX_MOTION_SCALE + 1 }],
          extraKey: true,
        },
        {
          id: "trkBadOpc001",
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "opacity",
          keyframes: [{ atMs: 100, value: 1.5 }],
        },
        {
          id: requireFixtureValue(base.objects[0]).id,
          targetObjectId: requireFixtureValue(base.objects[0]).id,
          property: "position",
          keyframes: [{ atMs: 0, value: { x: 20_000, y: 0 } }],
        },
      ],
    };

    const diagnostics = expectRejectedWithDiagnostics(invalidMotionScene);
    expect(diagnostics).toContainEqual({
      code: "unknown-motion-property",
      path: ["motionTracks", 0, "property"],
      trackId: "trkBadProp01",
      property: "rotate",
      allowedProperties: PORTABLE_SCENE_MOTION_PROPERTIES,
    });
    expect(diagnostics).toContainEqual({
      code: "orphan-target",
      path: ["motionTracks", 1, "targetObjectId"],
      targetKind: "object",
      targetId: "objOrphan999",
      referencedBy: "motionTrack:trkBadBnd001",
    });
    expect(diagnostics).toContainEqual({
      code: "unknown-property",
      path: ["motionTracks", 1, "extraKey"],
      property: "extraKey",
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["motionTracks", 1, "keyframes", 0, "value"],
      objectId: "objOrphan999",
      axis: "scale",
      value: PORTABLE_SCENE_MAX_MOTION_SCALE + 1,
      min: 0,
      max: PORTABLE_SCENE_MAX_MOTION_SCALE,
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["motionTracks", 2, "keyframes", 0, "value"],
      objectId: requireFixtureValue(base.objects[0]).id,
      axis: "opacity",
      value: 1.5,
      min: 0,
      max: 1,
    });
    expect(diagnostics).toContainEqual({
      code: "duplicate-id",
      path: ["motionTracks", 3, "id"],
      id: requireFixtureValue(base.objects[0]).id,
      scope: "motion-track",
      firstPath: ["objects", 0, "id"],
    });
    expect(diagnostics).toContainEqual({
      code: "unbounded-geometry",
      path: ["motionTracks", 3, "keyframes", 0, "value", "x"],
      objectId: requireFixtureValue(base.objects[0]).id,
      axis: "x",
      value: 20_000,
      min: -10_000,
      max: 10_000,
    });
  });
});
