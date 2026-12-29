import type { JSONContent } from "@tiptap/core";

export function requireAssessmentElement<T extends HTMLElement>(
  value: unknown,
  elementType: abstract new (...args: never[]) => T,
): T {
  if (!(value instanceof elementType)) {
    throw new TypeError(`Expected ${elementType.name} in the assessment fixture`);
  }
  return value;
}

export function singleClientRect(rect: DOMRect): DOMRectList {
  return {
    0: rect,
    length: 1,
    item: (index) => (index === 0 ? rect : null),
    [Symbol.iterator]: () => [rect].values(),
  };
}

export function readFixtureRecord(value: unknown): Record<string, unknown> {
  if (!isFixtureRecord(value)) {
    throw new TypeError("Expected an assessment fixture record");
  }
  return value;
}

function isFixtureRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAssessmentFixtureDocument(serialized: string): JSONContent {
  const json: unknown = JSON.parse(serialized);
  if (!isFixtureNode(json) || json.type !== "doc") {
    throw new TypeError("Expected a serialized assessment fixture document");
  }
  return json;
}

function isFixtureNode(value: unknown): value is JSONContent {
  return (
    isFixtureRecord(value) &&
    typeof value["type"] === "string" &&
    (value["attrs"] === undefined || isFixtureRecord(value["attrs"])) &&
    (value["text"] === undefined || typeof value["text"] === "string") &&
    (value["content"] === undefined ||
      (Array.isArray(value["content"]) && value["content"].every(isFixtureNode))) &&
    (value["marks"] === undefined ||
      (Array.isArray(value["marks"]) && value["marks"].every(isFixtureMark)))
  );
}

function isFixtureMark(value: unknown): boolean {
  return (
    isFixtureRecord(value) &&
    typeof value["type"] === "string" &&
    (value["attrs"] === undefined || isFixtureRecord(value["attrs"]))
  );
}
