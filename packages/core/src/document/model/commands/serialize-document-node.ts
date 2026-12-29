import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export function serializeDocumentNode(node: ProseMirrorNode): JSONContent {
  const json: unknown = node.toJSON();
  if (!isNodeJson(json)) {
    throw new Error(`ProseMirror node "${node.type.name}" serialized to malformed node JSON.`);
  }
  return json;
}

function isNodeJson(value: unknown): value is JSONContent {
  if (!isRecord(value) || typeof value["type"] !== "string") return false;
  const { attrs, content, marks, text } = value;
  return (
    (attrs === undefined || isRecord(attrs)) &&
    (text === undefined || typeof text === "string") &&
    (marks === undefined || (Array.isArray(marks) && marks.every(isMarkJson))) &&
    (content === undefined || (Array.isArray(content) && content.every(isNodeJson)))
  );
}

function isMarkJson(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value["type"] === "string" &&
    (value["attrs"] === undefined || isRecord(value["attrs"]))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
