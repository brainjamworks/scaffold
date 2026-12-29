import type { JSONContent } from "@tiptap/core";

import type { DocumentEstablishmentIssue } from "./document-establishment";

export interface DocumentBounds {
  readonly maxNodeCount: number;
  readonly maxNestingDepth: number;
}

export const DEFAULT_DOCUMENT_BOUNDS: DocumentBounds = Object.freeze({
  maxNodeCount: 100_000,
  maxNestingDepth: 256,
});

export type BoundedJsonInspection<T = unknown> =
  | {
      readonly ok: true;
      readonly ownedValue: T;
      readonly nodeCount: number;
      readonly nestingDepth: number;
    }
  | { readonly ok: false; readonly issue: DocumentEstablishmentIssue };

type JsonContainer = unknown[] | Record<string, unknown>;
type StackEntry =
  | ({
      readonly phase: "enter";
      readonly value: unknown;
      readonly path: readonly (string | number)[];
      readonly depth: number;
    } & (
      | { readonly target: null; readonly key: null }
      | { readonly target: JsonContainer; readonly key: string | number }
    ))
  | { readonly phase: "leave"; readonly value: JsonContainer };

// The descriptor walk copies the same own data fields, rejecting values that
// cannot be copied as JSON. A caller with node JSON keeps that structural type.
export function inspectBoundedJson(
  value: JSONContent,
  bounds?: DocumentBounds,
): BoundedJsonInspection<JSONContent>;
export function inspectBoundedJson(value: unknown, bounds?: DocumentBounds): BoundedJsonInspection;
export function inspectBoundedJson(
  value: unknown,
  bounds: DocumentBounds = DEFAULT_DOCUMENT_BOUNDS,
): BoundedJsonInspection {
  const active = new WeakSet<object>();
  const stack: StackEntry[] = [
    { phase: "enter", value, path: [], depth: 0, target: null, key: null },
  ];
  let ownedValue: unknown;
  let nodeCount = 0;
  let nestingDepth = 0;

  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    if (entry.phase === "leave") {
      active.delete(entry.value);
      continue;
    }

    if (isJsonPrimitive(entry.value)) {
      if (entry.target === null) ownedValue = entry.value;
      else defineOwnedValue(entry.target, entry.key, entry.value);
      continue;
    }

    if (!isJsonContainer(entry.value)) {
      return invalidJson("invalid_json_value", "Document contains a non-JSON value.", entry.path);
    }

    let array: boolean;
    let descriptors: Record<string, PropertyDescriptor>;
    let prototype: object | null;
    try {
      array = Array.isArray(entry.value);
      descriptors = Object.getOwnPropertyDescriptors(entry.value);
      prototype = Object.getPrototypeOf(entry.value);
    } catch {
      return invalidJson(
        "invalid_json_value",
        "Document contains an unreadable JSON value.",
        entry.path,
      );
    }

    const descriptorKeys = Reflect.ownKeys(descriptors);
    if (descriptorKeys.some((key) => typeof key === "symbol")) {
      return invalidJson("invalid_json_value", "Document contains a non-JSON value.", entry.path);
    }
    const properties = Object.entries(descriptors);
    const ownedRecord: Record<string, unknown> = {};
    const ownedContainer: JsonContainer = array ? [] : Object.setPrototypeOf(ownedRecord, null);
    if (entry.target === null) ownedValue = ownedContainer;
    else defineOwnedValue(entry.target, entry.key, ownedContainer);

    const depth = entry.depth + 1;
    nestingDepth = Math.max(nestingDepth, depth);
    if (depth > bounds.maxNestingDepth) {
      return invalidJson(
        "document_depth_exceeded",
        `Document nesting depth exceeds ${bounds.maxNestingDepth}.`,
        entry.path,
      );
    }
    if (active.has(entry.value)) {
      return invalidJson("cyclic_json", "Document JSON must not contain cycles.", entry.path);
    }
    active.add(entry.value);
    stack.push({ phase: "leave", value: entry.value });

    if (array) {
      const elements = properties.filter(([key]) => key !== "length");
      if (
        prototype !== Array.prototype ||
        elements.some(([, descriptor]) => !descriptor.enumerable) ||
        elements.length !== descriptors["length"]?.value ||
        elements.some(
          ([key, descriptor], index) =>
            key !== String(index) || descriptor.get !== undefined || descriptor.set !== undefined,
        )
      ) {
        return invalidJson("invalid_json_value", "Document contains a non-JSON array.", entry.path);
      }
      for (let index = elements.length - 1; index >= 0; index -= 1) {
        const element = elements[index];
        if (!element) throw new Error("Captured JSON array element is missing.");
        stack.push({
          phase: "enter",
          value: element[1].value,
          path: [...entry.path, index],
          depth,
          target: ownedContainer,
          key: index,
        });
      }
      continue;
    }

    if (
      (prototype !== Object.prototype && prototype !== null) ||
      Object.values(descriptors).some(
        (descriptor) =>
          !descriptor.enumerable || descriptor.get !== undefined || descriptor.set !== undefined,
      )
    ) {
      return invalidJson("invalid_json_value", "Document contains a non-JSON object.", entry.path);
    }

    if (typeof descriptors["type"]?.value === "string") {
      nodeCount += 1;
      if (nodeCount > bounds.maxNodeCount) {
        return invalidJson(
          "document_nodes_exceeded",
          `Document node count exceeds ${bounds.maxNodeCount}.`,
          entry.path,
        );
      }
    }
    for (let index = properties.length - 1; index >= 0; index -= 1) {
      const property = properties[index];
      if (!property) throw new Error("Captured JSON property is missing.");
      const [key, descriptor] = property;
      stack.push({
        phase: "enter",
        value: descriptor.value,
        path: [...entry.path, key],
        depth,
        target: ownedContainer,
        key,
      });
    }
  }

  return { ok: true, ownedValue, nodeCount, nestingDepth };
}

export function cloneBoundedNodeJson(value: JSONContent): JSONContent {
  const inspected = inspectBoundedJson(value);
  if (!inspected.ok) throw new TypeError(inspected.issue.message);
  return inspected.ownedValue;
}

function isJsonPrimitive(value: unknown): value is null | string | boolean | number {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isJsonContainer(value: unknown): value is JsonContainer {
  return value !== null && typeof value === "object";
}

function defineOwnedValue(target: JsonContainer, key: string | number, value: unknown): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function invalidJson(
  code: string,
  message: string,
  path: readonly (string | number)[],
): BoundedJsonInspection {
  return { ok: false, issue: { code, message, path } };
}
