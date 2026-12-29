import {
  PORTABLE_SCENE_MAX_COMPLETION_DEPTH,
  PORTABLE_SCENE_MAX_CONTENT_DEPTH,
} from "./portable-scene-schema";
import {
  PROTO_POLLUTION_KEYS,
  describeRuntimeType,
  isPlainRecord,
  pathKey,
  type PortableSceneDiagnostic,
  type PortableScenePathSegment,
} from "./portable-scene-diagnostics";

/**
 * Maximum JS object/array nesting depth permitted before rejecting input as
 * excessively nested. Any valid PortableSceneV1 (even with max depth-16 rich
 * content) nests to at most ~41 levels, so 64 comfortably allows all valid
 * documents while preventing stack overflow inside Zod recursion.
 */
export const PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH = 64;

export type InputSafetyScanResult = (
  | { readonly aborted: true }
  | { readonly aborted: false; readonly input: Record<string, unknown> }
) & {
  readonly diagnostics: PortableSceneDiagnostic[];
  readonly nonPlainObjectPaths: ReadonlySet<string>;
  readonly protoKeyPaths: ReadonlySet<string>;
};

interface ScanEnterFrame {
  readonly phase: "enter";
  readonly value: unknown;
  readonly path: readonly PortableScenePathSegment[];
  readonly depth: number;
  readonly parentObj: object | null;
}

interface ScanExitFrame {
  readonly phase: "exit";
  readonly obj: object;
  readonly parentObj: object | null;
}

type ScanFrame = ScanEnterFrame | ScanExitFrame;

export function checkContentDocumentDepth(
  rawDocument: unknown,
  docPath: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): boolean {
  if (!isPlainRecord(rawDocument)) return false;
  let exceeded = false;
  const stack: Array<{
    readonly value: unknown;
    readonly path: readonly PortableScenePathSegment[];
    readonly depth: number;
    readonly isListItemArray: boolean;
  }> = [
    {
      value: rawDocument.content,
      path: [...docPath, "content"],
      depth: 1,
      isListItemArray: false,
    },
  ];

  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (!frame.isListItemArray && frame.depth > PORTABLE_SCENE_MAX_CONTENT_DEPTH) {
      exceeded = true;
      diagnostics.push({
        code: "invalid-value",
        path: frame.path,
        expected: `content nesting depth <= ${PORTABLE_SCENE_MAX_CONTENT_DEPTH}`,
        detail: `Content node nesting depth exceeded maximum ${PORTABLE_SCENE_MAX_CONTENT_DEPTH}.`,
      });
      continue;
    }
    if (!Array.isArray(frame.value)) continue;

    for (let index = frame.value.length - 1; index >= 0; index -= 1) {
      const node = frame.value[index];
      if (!isPlainRecord(node)) continue;
      const nodePath = [...frame.path, index];
      if (frame.isListItemArray) {
        if (node.type === "listItem") {
          stack.push({
            value: node.content,
            path: [...nodePath, "content"],
            depth: frame.depth + 1,
            isListItemArray: false,
          });
        }
      } else if (node.type === "bulletList" || node.type === "orderedList") {
        stack.push({
          value: node.content,
          path: [...nodePath, "content"],
          depth: frame.depth + 1,
          isListItemArray: true,
        });
      } else if (node.type === "blockquote") {
        stack.push({
          value: node.content,
          path: [...nodePath, "content"],
          depth: frame.depth + 1,
          isListItemArray: false,
        });
      }
    }
  }

  return exceeded;
}

export function checkCompletionRuleDepth(
  rawRule: unknown,
  rulePath: readonly PortableScenePathSegment[],
  diagnostics: PortableSceneDiagnostic[],
): boolean {
  let exceeded = false;
  const stack: Array<{
    readonly value: unknown;
    readonly path: readonly PortableScenePathSegment[];
    readonly depth: number;
  }> = [{ value: rawRule, path: rulePath, depth: 1 }];

  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (frame.depth > PORTABLE_SCENE_MAX_COMPLETION_DEPTH) {
      exceeded = true;
      diagnostics.push({
        code: "invalid-value",
        path: frame.path,
        expected: `completion rule depth <= ${PORTABLE_SCENE_MAX_COMPLETION_DEPTH}`,
        detail: `Completion rule nesting exceeded maximum depth ${PORTABLE_SCENE_MAX_COMPLETION_DEPTH}.`,
      });
      continue;
    }
    if (!isPlainRecord(frame.value)) continue;
    const kind = frame.value.kind;
    if (
      (kind === "all-of" || kind === "any-of" || kind === "at-least-count") &&
      Array.isArray(frame.value.rules)
    ) {
      for (let index = frame.value.rules.length - 1; index >= 0; index -= 1) {
        stack.push({
          value: frame.value.rules[index],
          path: [...frame.path, "rules", index],
          depth: frame.depth + 1,
        });
      }
    }
  }

  return exceeded;
}

/**
 * Iterative, stack-safe pre-scan for plain-object integrity, JS object cycles,
 * prototype-pollution keys, and excessive nesting depth. Runs before Zod so
 * recursive schemas can never overflow the JS call stack.
 */
export function scanInputSafety(
  input: unknown,
  mode: "scene" | "learner-state",
): InputSafetyScanResult {
  const diagnostics: PortableSceneDiagnostic[] = [];
  const nonPlainObjectPaths = new Set<string>();
  const protoKeyPaths = new Set<string>();

  if (!isPlainRecord(input)) {
    diagnostics.push({
      code: "invalid-input-type",
      path: [],
      expected: "plain object",
      actual: describeRuntimeType(input),
    });
    return { aborted: true, diagnostics, nonPlainObjectPaths, protoKeyPaths };
  }

  let hasCycle = false;
  let hasGeneralDepthOverflow = false;
  const generalDepthDiagnostics: PortableSceneDiagnostic[] = [];
  const ancestors = new Set<object>();
  // Memoize exact subtree height for clean acyclic subtrees to prevent
  // exponential blowup on diamond-shaped DAGs while still permitting normal
  // shared plain-object references.
  const subtreeHeight = new Map<object, number>();
  const activeHeight = new Map<object, number>();
  const stack: ScanFrame[] = [
    { phase: "enter", value: input, path: [], depth: 0, parentObj: null },
  ];

  const propagateHeight = (parentObj: object | null, childHeight: number): void => {
    if (parentObj === null) return;
    const current = activeHeight.get(parentObj) ?? 0;
    if (childHeight + 1 > current) {
      activeHeight.set(parentObj, childHeight + 1);
    }
  };

  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (frame.phase === "exit") {
      ancestors.delete(frame.obj);
      const height = activeHeight.get(frame.obj) ?? 0;
      activeHeight.delete(frame.obj);
      subtreeHeight.set(frame.obj, height);
      propagateHeight(frame.parentObj, height);
      continue;
    }

    const { value, path, depth, parentObj } = frame;
    if (value === null || typeof value !== "object") {
      continue;
    }

    if (!Array.isArray(value) && !isPlainRecord(value)) {
      nonPlainObjectPaths.add(pathKey(path));
      diagnostics.push({
        code: "invalid-input-type",
        path,
        expected: "plain object",
        actual: describeRuntimeType(value),
      });
      continue;
    }

    if (ancestors.has(value)) {
      hasCycle = true;
      diagnostics.push({
        code: "invalid-value",
        path,
        expected: "acyclic JSON-compatible value",
        detail: "Circular object reference detected.",
      });
      continue;
    }

    if (depth > PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH) {
      hasGeneralDepthOverflow = true;
      generalDepthDiagnostics.push({
        code: "invalid-value",
        path,
        expected: `nesting depth <= ${PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH}`,
        detail: `Input nesting depth exceeded maximum ${PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH}.`,
      });
      continue;
    }

    const memoHeight = subtreeHeight.get(value);
    if (memoHeight !== undefined) {
      propagateHeight(parentObj, memoHeight);
      if (depth + memoHeight > PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH) {
        hasGeneralDepthOverflow = true;
        generalDepthDiagnostics.push({
          code: "invalid-value",
          path,
          expected: `nesting depth <= ${PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH}`,
          detail: `Input nesting depth exceeded maximum ${PORTABLE_SCENE_MAX_GENERAL_NESTING_DEPTH}.`,
        });
      }
      continue;
    }

    ancestors.add(value);
    activeHeight.set(value, 0);
    stack.push({ phase: "exit", obj: value, parentObj });

    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) {
        stack.push({
          phase: "enter",
          value: value[index],
          path: [...path, index],
          depth: depth + 1,
          parentObj: value,
        });
      }
    } else {
      for (const key of Object.keys(value).reverse()) {
        const childPath = [...path, key];
        if (PROTO_POLLUTION_KEYS.has(key)) {
          protoKeyPaths.add(pathKey(childPath));
          diagnostics.push({
            code: "invalid-value",
            path: childPath,
            expected: "safe plain object property",
            detail: `Disallowed prototype property "${key}".`,
          });
          continue;
        }
        stack.push({
          phase: "enter",
          value: value[key],
          path: childPath,
          depth: depth + 1,
          parentObj: value,
        });
      }
    }
  }

  let hasDomainDepthOverflow = false;
  if (!hasCycle && mode === "scene") {
    if (Array.isArray(input.contentNodes)) {
      for (const [index, rawNode] of input.contentNodes.entries()) {
        if (isPlainRecord(rawNode)) {
          if (
            checkContentDocumentDepth(
              rawNode.document,
              ["contentNodes", index, "document"],
              diagnostics,
            )
          ) {
            hasDomainDepthOverflow = true;
          }
        }
      }
    }
    if (isPlainRecord(input.completion)) {
      if (checkCompletionRuleDepth(input.completion.rule, ["completion", "rule"], diagnostics)) {
        hasDomainDepthOverflow = true;
      }
    }
  }

  if (hasGeneralDepthOverflow && !hasDomainDepthOverflow) {
    diagnostics.push(...generalDepthDiagnostics);
  }

  return {
    ...(hasCycle || hasGeneralDepthOverflow || hasDomainDepthOverflow
      ? { aborted: true }
      : { aborted: false, input }),
    diagnostics,
    nonPlainObjectPaths,
    protoKeyPaths,
  };
}

/**
 * Lightweight iterative guard used to protect standalone exported recursive
 * Zod schemas (such as PortableSceneRichDocumentV1Schema and
 * PortableSceneCompletionRuleV1Schema) against cycles, non-plain objects,
 * prototype pollution keys, and stack-overflowing nesting.
 */
export function isAcyclicPlainValueWithinDepth(input: unknown, maxDepth: number): boolean {
  const ancestors = new Set<object>();
  const subtreeHeight = new Map<object, number>();
  const activeHeight = new Map<object, number>();
  const stack: Array<
    | {
        readonly phase: "enter";
        readonly value: unknown;
        readonly depth: number;
        readonly parentObj: object | null;
      }
    | { readonly phase: "exit"; readonly obj: object; readonly parentObj: object | null }
  > = [{ phase: "enter", value: input, depth: 0, parentObj: null }];

  const propagateHeight = (parentObj: object | null, childHeight: number): void => {
    if (parentObj === null) return;
    const current = activeHeight.get(parentObj) ?? 0;
    if (childHeight + 1 > current) {
      activeHeight.set(parentObj, childHeight + 1);
    }
  };

  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (frame.phase === "exit") {
      ancestors.delete(frame.obj);
      const height = activeHeight.get(frame.obj) ?? 0;
      activeHeight.delete(frame.obj);
      subtreeHeight.set(frame.obj, height);
      propagateHeight(frame.parentObj, height);
      continue;
    }

    const { value, depth, parentObj } = frame;
    if (value === null || typeof value !== "object") continue;
    if (!Array.isArray(value) && !isPlainRecord(value)) return false;
    if (ancestors.has(value)) return false;
    if (depth > maxDepth) return false;

    const memoHeight = subtreeHeight.get(value);
    if (memoHeight !== undefined) {
      if (depth + memoHeight > maxDepth) return false;
      propagateHeight(parentObj, memoHeight);
      continue;
    }

    ancestors.add(value);
    activeHeight.set(value, 0);
    stack.push({ phase: "exit", obj: value, parentObj });

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) {
        stack.push({ phase: "enter", value: value[i], depth: depth + 1, parentObj: value });
      }
    } else {
      for (const key of Object.keys(value).reverse()) {
        if (PROTO_POLLUTION_KEYS.has(key)) return false;
        stack.push({ phase: "enter", value: value[key], depth: depth + 1, parentObj: value });
      }
    }
  }

  return true;
}
