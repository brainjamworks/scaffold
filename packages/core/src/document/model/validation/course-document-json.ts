import type { JSONContent } from "@tiptap/core";

export function cloneCourseDocumentJSON(content: unknown): JSONContent | null {
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  try {
    const serialized = JSON.stringify(content);
    if (!serialized) return null;
    const parsed = JSON.parse(serialized) as unknown;
    return isJSONContent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function findCourseDocument(
  content: unknown,
): { readonly node: JSONContent; readonly index: number } | null {
  if (!isJSONContent(content) || content.type !== "doc") return null;
  const children = Array.isArray(content.content) ? content.content : [];
  const index = children.findIndex((child) => child.type === "courseDocument");
  if (index === -1) return null;
  const node = children[index];
  if (!node) throw new Error("The matched Course Document is missing.");
  return { node, index };
}

export function readCourseDocumentFormatVersion(content: unknown): number | null {
  const courseDocument = findCourseDocument(content);
  if (!courseDocument) return null;
  const attrs = asRecord(courseDocument.node.attrs);
  const version = attrs?.["schemaVersion"];
  if (version === undefined || version === null || version === "") return null;
  const parsed = typeof version === "number" ? version : Number(version);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJSONContent(value: unknown): value is JSONContent {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
