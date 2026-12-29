import { z } from "zod";

import {
  PORTABLE_SCENE_MAX_COMPLETION_DEPTH,
  PORTABLE_SCENE_MAX_CONTENT_DEPTH,
  PortableSceneBaseV1Schema,
  PortableSceneCompletionRuleV1BaseSchema,
  PortableSceneCompletionV1BaseSchema,
  PortableSceneContentNodeV1BaseSchema,
  PortableSceneLearnerStateBaseV1Schema,
  PortableSceneRichBlockNodeV1BaseSchema,
  PortableSceneRichDocumentV1BaseSchema,
  PortableSceneRichListItemNodeV1BaseSchema,
  SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION,
  type PortableSceneCompletionRuleV1,
  type PortableSceneCompletionRuleV1Input,
  type PortableSceneCompletionV1,
  type PortableSceneContentNodeV1,
  type PortableSceneLearnerStateV1,
  type PortableSceneRichBlockNodeV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneRichListItemNodeV1,
  type PortableSceneStateValueV1,
  type PortableSceneV1,
  type PortableSceneV1Input,
  type PortableSceneVisibilityV1,
} from "./portable-scene-schema";
import {
  formatPortableSceneDiagnostic,
  isPlainRecord,
  type PortableSceneDiagnostic,
  type PortableSceneValidationResult,
} from "./portable-scene-diagnostics";
import {
  PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH,
  checkCompletionRuleDepth,
  checkContentDocumentDepth,
  isAcyclicPlainValueWithinDepth,
  scanInputSafety,
} from "./portable-scene-safety";
import {
  translateLearnerStateZodIssues,
  translateSceneZodIssues,
} from "./portable-scene-zod-diagnostics";
import { checkSceneGeometry, resolveEffectiveStage } from "./portable-scene-geometry";
import {
  checkLearnerStateDomain,
  checkSceneCrossReferencesAndState,
  indexSceneAndCheckGlobalIds,
} from "./portable-scene-references";
import {
  checkSceneAccessibility,
  checkSceneExecutableContent,
  checkSceneGroupGraph,
} from "./portable-scene-accessibility";

// Keep the public input type while passing the actual runtime value through the safety guard.
function transformUnknown<Output, Input>(
  transform: (value: unknown, context: z.RefinementCtx) => Output,
): z.ZodType<Output, z.ZodTypeDef, Input> {
  return new z.ZodEffects<z.ZodUnknown, Output, Input>({
    schema: z.unknown(),
    typeName: z.ZodFirstPartyTypeKind.ZodEffects,
    effect: { type: "transform", transform },
  });
}

function guardRecursiveSchema<TOut, TIn>(
  schema: z.ZodType<TOut, z.ZodTypeDef, TIn>,
  maxDepth: number,
  message: string,
  checkDomainDepth?: (value: unknown, diagnostics: PortableSceneDiagnostic[]) => boolean,
): z.ZodType<TOut, z.ZodTypeDef, TIn> {
  return transformUnknown<TOut, TIn>((value, context) => {
    if (!isAcyclicPlainValueWithinDepth(value, maxDepth)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message,
      });
      return z.NEVER;
    }
    if (checkDomainDepth) {
      const depthDiagnostics: PortableSceneDiagnostic[] = [];
      if (checkDomainDepth(value, depthDiagnostics)) {
        for (const diagnostic of depthDiagnostics) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...diagnostic.path],
            message: formatPortableSceneDiagnostic(diagnostic),
          });
        }
        return z.NEVER;
      }
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        context.addIssue(issue);
      }
      return z.NEVER;
    }
    return parsed.data;
  });
}

const MAX_CONTENT_JS_DEPTH = PORTABLE_SCENE_MAX_CONTENT_DEPTH * 2 + 12;
const MAX_COMPLETION_JS_DEPTH = PORTABLE_SCENE_MAX_COMPLETION_DEPTH * 2 + 8;

export const PortableSceneRichListItemNodeV1Schema: z.ZodType<PortableSceneRichListItemNodeV1> =
  guardRecursiveSchema(
    PortableSceneRichListItemNodeV1BaseSchema,
    MAX_CONTENT_JS_DEPTH,
    "Rich list item contains circular references, non-plain objects, or exceeds maximum nesting depth.",
  );

export const PortableSceneRichBlockNodeV1Schema: z.ZodType<PortableSceneRichBlockNodeV1> =
  guardRecursiveSchema(
    PortableSceneRichBlockNodeV1BaseSchema,
    MAX_CONTENT_JS_DEPTH,
    "Rich block node contains circular references, non-plain objects, or exceeds maximum nesting depth.",
  );

export const PortableSceneRichDocumentV1Schema: z.ZodType<PortableSceneRichDocumentV1> =
  guardRecursiveSchema(
    PortableSceneRichDocumentV1BaseSchema,
    MAX_CONTENT_JS_DEPTH,
    "Rich document contains circular references, non-plain objects, or exceeds maximum nesting depth.",
    (value, diagnostics) => checkContentDocumentDepth(value, [], diagnostics),
  );

export const PortableSceneContentNodeV1Schema: z.ZodType<
  PortableSceneContentNodeV1,
  z.ZodTypeDef,
  z.input<typeof PortableSceneContentNodeV1BaseSchema>
> = guardRecursiveSchema(
  PortableSceneContentNodeV1BaseSchema,
  MAX_CONTENT_JS_DEPTH,
  "Content node contains circular references, non-plain objects, or exceeds maximum nesting depth.",
  (value, diagnostics) =>
    isPlainRecord(value)
      ? checkContentDocumentDepth(value.document, ["document"], diagnostics)
      : false,
);

export const PortableSceneCompletionRuleV1Schema: z.ZodType<
  PortableSceneCompletionRuleV1,
  z.ZodTypeDef,
  PortableSceneCompletionRuleV1Input
> = guardRecursiveSchema(
  PortableSceneCompletionRuleV1BaseSchema,
  MAX_COMPLETION_JS_DEPTH,
  "Completion rule contains circular references, non-plain objects, or exceeds maximum nesting depth.",
  (value, diagnostics) => checkCompletionRuleDepth(value, [], diagnostics),
);

export const PortableSceneCompletionV1Schema: z.ZodType<
  PortableSceneCompletionV1,
  z.ZodTypeDef,
  z.input<typeof PortableSceneCompletionV1BaseSchema>
> = guardRecursiveSchema(
  PortableSceneCompletionV1BaseSchema,
  MAX_COMPLETION_JS_DEPTH,
  "Completion definition contains circular references, non-plain objects, or exceeds maximum nesting depth.",
  (value, diagnostics) =>
    isPlainRecord(value) ? checkCompletionRuleDepth(value.rule, ["rule"], diagnostics) : false,
);

export const PortableSceneLearnerStateV1Schema: z.ZodType<
  PortableSceneLearnerStateV1,
  z.ZodTypeDef,
  z.input<typeof PortableSceneLearnerStateBaseV1Schema>
> = guardRecursiveSchema(
  PortableSceneLearnerStateBaseV1Schema,
  PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH,
  "Learner state contains circular references, non-plain objects, or exceeds maximum nesting depth.",
);

/**
 * Validates an authored PortableSceneV1 using Zod as the single structural
 * authority, preceded by an iterative cycle/depth/plain-object safety guard
 * and followed by focused named domain checks.
 */
export function validatePortableScene(
  input: unknown,
): PortableSceneValidationResult<PortableSceneV1> {
  const safety = scanInputSafety(input, "scene");
  if (safety.aborted) {
    return { ok: false, diagnostics: safety.diagnostics };
  }

  const rawInput = safety.input;
  const diagnostics: PortableSceneDiagnostic[] = [...safety.diagnostics];

  const baseParsed = PortableSceneBaseV1Schema.safeParse(rawInput);
  const subject = baseParsed.success ? baseParsed.data : rawInput;

  const effectiveStage = baseParsed.success
    ? baseParsed.data.stage
    : resolveEffectiveStage(rawInput);

  const indexes = indexSceneAndCheckGlobalIds(subject, effectiveStage, diagnostics);
  const declaredVariableIds = new Set(indexes.stateVariablesById.keys());
  const emittedUrlPaths = new Set<string>();

  if (!baseParsed.success) {
    translateSceneZodIssues(
      baseParsed.error.issues,
      rawInput,
      effectiveStage,
      declaredVariableIds,
      safety,
      diagnostics,
      emittedUrlPaths,
    );
  }

  checkSceneExecutableContent(subject, emittedUrlPaths, diagnostics);
  checkSceneGeometry(subject, effectiveStage, diagnostics);
  checkSceneCrossReferencesAndState(subject, indexes, diagnostics);
  checkSceneGroupGraph(indexes, diagnostics);
  checkSceneAccessibility(subject, indexes, diagnostics);

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  if (!baseParsed.success) {
    throw new Error(
      "PortableScene invariant failure: structural schema rejected input without producing a diagnostic.",
    );
  }

  return { ok: true, value: baseParsed.data };
}

/**
 * Public Zod schema for PortableSceneV1. Delegates to validatePortableScene so
 * both public validation entrypoints agree identically for every input,
 * including malformed, cyclic, non-plain, and excessively nested inputs.
 */
export const PortableSceneV1Schema: z.ZodType<PortableSceneV1, z.ZodTypeDef, PortableSceneV1Input> =
  transformUnknown<PortableSceneV1, PortableSceneV1Input>((input, context) => {
    const result = validatePortableScene(input);
    if (!result.ok) {
      for (const diagnostic of result.diagnostics) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...diagnostic.path],
          message: formatPortableSceneDiagnostic(diagnostic),
        });
      }
      return z.NEVER;
    }
    return result.value;
  });

function assertValidSceneInvariant(scene: PortableSceneV1): void {
  const checked = validatePortableScene(scene);
  if (!checked.ok) {
    throw new Error(
      `Invalid PortableSceneV1 invariant passed to scene helper: ${checked.diagnostics
        .map(formatPortableSceneDiagnostic)
        .join("; ")}`,
    );
  }
}

export function validatePortableSceneLearnerState(
  scene: PortableSceneV1,
  input: unknown,
): PortableSceneValidationResult<PortableSceneLearnerStateV1> {
  assertValidSceneInvariant(scene);

  const safety = scanInputSafety(input, "learner-state");
  if (safety.aborted) {
    return { ok: false, diagnostics: safety.diagnostics };
  }

  const rawInput = safety.input;
  const diagnostics: PortableSceneDiagnostic[] = [...safety.diagnostics];
  const declaredObjectIds = new Set<string>(scene.objects.map((object) => object.id));

  const baseParsed = PortableSceneLearnerStateBaseV1Schema.safeParse(rawInput);
  if (!baseParsed.success) {
    translateLearnerStateZodIssues(
      baseParsed.error.issues,
      rawInput,
      declaredObjectIds,
      safety,
      diagnostics,
    );
  }

  checkLearnerStateDomain(scene, baseParsed.success ? baseParsed.data : rawInput, diagnostics);

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  if (!baseParsed.success) {
    throw new Error(
      "PortableSceneLearnerState invariant failure: structural schema rejected input without producing a diagnostic.",
    );
  }

  return { ok: true, value: baseParsed.data };
}

export function createInitialPortableSceneLearnerState(
  scene: PortableSceneV1,
): PortableSceneLearnerStateV1 {
  assertValidSceneInvariant(scene);

  const variables: Record<string, PortableSceneStateValueV1> = {};
  for (const variable of scene.stateVariables) {
    variables[variable.id] = variable.initialValue;
  }

  const baseState: PortableSceneLearnerStateV1 = {
    schemaVersion: SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION,
    sceneId: scene.id,
    variables,
    visibilityOverrides: {},
    emphasizedObjectIds: [],
    focusedObjectId: null,
    completed: false,
  };

  return {
    ...baseState,
    completed: evaluatePortableSceneCompletion(scene, baseState),
  };
}

export function evaluatePortableSceneCompletion(
  scene: PortableSceneV1,
  learnerState: PortableSceneLearnerStateV1,
): boolean {
  const validatedState = validatePortableSceneLearnerState(scene, learnerState);
  if (!validatedState.ok) {
    throw new Error(
      `Invalid PortableSceneLearnerStateV1 invariant passed to evaluatePortableSceneCompletion: ${validatedState.diagnostics
        .map(formatPortableSceneDiagnostic)
        .join("; ")}`,
    );
  }

  const initialVariables = new Map<string, PortableSceneStateValueV1>(
    scene.stateVariables.map((variable) => [variable.id, variable.initialValue]),
  );
  const initialVisibilityByObject = new Map<string, PortableSceneVisibilityV1>(
    scene.objects.map((object) => [object.id, object.initialVisibility]),
  );

  function evaluateRule(rule: PortableSceneCompletionRuleV1): boolean {
    switch (rule.kind) {
      case "none":
        return false;
      case "state-equals": {
        const current =
          learnerState.variables[rule.variableId] ?? initialVariables.get(rule.variableId);
        return current === rule.value;
      }
      case "state-at-least": {
        const current =
          learnerState.variables[rule.variableId] ?? initialVariables.get(rule.variableId);
        return typeof current === "number" && current >= rule.value;
      }
      case "object-visible": {
        const current =
          learnerState.visibilityOverrides[rule.targetObjectId] ??
          initialVisibilityByObject.get(rule.targetObjectId);
        return current === "visible";
      }
      case "all-of":
        return rule.rules.every(evaluateRule);
      case "any-of":
        return rule.rules.some(evaluateRule);
      case "at-least-count": {
        let satisfied = 0;
        for (const subRule of rule.rules) {
          if (evaluateRule(subRule)) satisfied += 1;
        }
        return satisfied >= rule.count;
      }
    }
  }

  return evaluateRule(scene.completion.rule);
}
