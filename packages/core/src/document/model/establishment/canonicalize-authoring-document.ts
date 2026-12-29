import { isEmbeddedId } from "@scaffold/contracts";

import { CourseDocumentAttrsSchema } from "@/schemas/course-document";
import { toPortableCourseDocumentAttrs } from "@/document/model/course-document-attrs";

import { cloneBoundedNodeJson, inspectBoundedJson } from "./document-bounds";
import type { CanonicalizeAuthoringDocumentInput } from "./document-capability-lookups";
import type {
  AuthoringDocumentCanonicalizationResult,
  DocumentEstablishmentIssue,
  UnavailableCapabilityKind,
} from "./document-establishment";
import { establishDocumentFormat } from "./document-format";
import { establishAuthoringDocument } from "./establish-authoring-document";

const COMPATIBILITY_KINDS: Readonly<Record<string, UnavailableCapabilityKind>> = Object.freeze({
  unavailable_block: "block",
  unavailable_layout: "layout",
  unavailable_surface: "surface",
});

type NodeRoot = Record<string, unknown> & { type: string };

export function canonicalizeAuthoringDocument({
  workingDocument,
  capabilities,
  authoringSchema,
}: CanonicalizeAuthoringDocumentInput): AuthoringDocumentCanonicalizationResult {
  const inspection = inspectBoundedJson(workingDocument);
  if (!inspection.ok) return { status: "invalid", issues: [inspection.issue] };

  let canonicalDocument = inspection.ownedValue;
  const stack: Array<{
    node: unknown;
    siblings: unknown[] | null;
    index: number;
    path: readonly (string | number)[];
  }> = [{ node: canonicalDocument, siblings: null, index: 0, path: [] }];

  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    if (!isNode(current.node)) {
      return invalid(
        "invalid_document_node",
        "Working content contains a malformed node.",
        current.path,
      );
    }

    const kind = compatibilityKind(current.node.type);
    if (kind) {
      const reversed = reverseCompatibilityItem(current.node, kind, current.path);
      if (!reversed.ok) return { status: "invalid", issues: [reversed.issue] };
      if (current.siblings) current.siblings[current.index] = reversed.original;
      else canonicalDocument = reversed.original;
      continue;
    }

    if (current.node.content === undefined) continue;
    if (!Array.isArray(current.node.content)) {
      return invalid("invalid_document_node", "Node content must be an array.", [
        ...current.path,
        "content",
      ]);
    }
    for (let index = current.node.content.length - 1; index >= 0; index -= 1) {
      stack.push({
        node: current.node.content[index],
        siblings: current.node.content,
        index,
        path: [...current.path, "content", index],
      });
    }
  }

  const formatResult = establishDocumentFormat(canonicalDocument);
  if (formatResult.status === "invalid" || formatResult.status === "unsupported-core-format") {
    return formatResult;
  }
  const canonicalCurrentDocument = formatResult.canonicalDocument;
  const courseNode = canonicalCurrentDocument.content?.[0];
  const portableCourseAttrs = toPortableCourseDocumentAttrs(courseNode?.attrs);
  if (courseNode && isRecord(portableCourseAttrs)) courseNode.attrs = portableCourseAttrs;
  const courseAttrs = CourseDocumentAttrsSchema.safeParse(portableCourseAttrs);
  if (!courseAttrs.success) {
    return invalid(
      "invalid_course_document_attrs",
      "Scaffold content has invalid courseDocument attrs.",
      ["content", 0, "attrs"],
    );
  }

  const established = establishAuthoringDocument({
    canonicalDocument: canonicalCurrentDocument,
    capabilities,
    authoringSchema,
  });
  if (established.status === "invalid" || established.status === "unsupported-core-format") {
    return established;
  }

  return {
    status: "ready",
    canonicalDocument: cloneBoundedNodeJson(canonicalCurrentDocument),
    unavailableContent: established.unavailableContent,
  };
}

function reverseCompatibilityItem(
  node: NodeRoot,
  kind: UnavailableCapabilityKind,
  path: readonly (string | number)[],
):
  | { readonly ok: true; readonly original: NodeRoot }
  | { readonly ok: false; readonly issue: DocumentEstablishmentIssue } {
  if (
    !hasExactKeys(node, ["type", "attrs"]) ||
    !isRecord(node.attrs) ||
    !hasExactKeys(node.attrs, ["id", "capabilityId", "original"])
  ) {
    return mismatch("Compatibility item shape is malformed.", path);
  }
  const id = node.attrs?.["id"];
  const capabilityId = node.attrs?.["capabilityId"];
  const original = node.attrs?.["original"];
  if (!isEmbeddedId(id) || typeof capabilityId !== "string" || capabilityId.trim().length === 0) {
    return mismatch("Compatibility metadata is malformed.", path);
  }
  if (!isNode(original))
    return mismatch("Compatibility original is not a JSON node.", [...path, "attrs", "original"]);

  const originalAttrs = isRecord(original.attrs) ? original.attrs : undefined;
  const originalId = originalAttrs?.["id"];
  const originalCapabilityId = kind === "block" ? original.type : originalAttrs?.["variant"];
  const expectedType = kind === "block" ? capabilityId : kind;
  if (
    !isEmbeddedId(originalId) ||
    originalId !== id ||
    originalCapabilityId !== capabilityId ||
    original.type !== expectedType ||
    (kind === "block" && (original.type === "layout" || original.type === "surface")) ||
    compatibilityKind(original.type) !== undefined
  ) {
    return mismatch("Compatibility metadata does not match its owned original root.", path);
  }

  return { ok: true, original };
}

function mismatch(
  message: string,
  path: readonly (string | number)[],
): { readonly ok: false; readonly issue: DocumentEstablishmentIssue } {
  return { ok: false, issue: { code: "invalid_compatibility_item", message, path } };
}

function invalid(
  code: string,
  message: string,
  path: readonly (string | number)[],
): AuthoringDocumentCanonicalizationResult {
  return { status: "invalid", issues: [{ code, message, path }] };
}

function isNode(value: unknown): value is NodeRoot {
  return isRecord(value) && typeof value["type"] === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && keys.every((key) => expected.includes(key));
}

function compatibilityKind(type: string): UnavailableCapabilityKind | undefined {
  return Object.hasOwn(COMPATIBILITY_KINDS, type) ? COMPATIBILITY_KINDS[type] : undefined;
}
