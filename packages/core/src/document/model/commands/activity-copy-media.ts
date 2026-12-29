import type { JSONContent } from "@tiptap/core";
import { Result, type Result as ResultType } from "better-result";
import type {
  ManagedMediaReference,
  CopyActivityAssetAvailability,
  CopyActivityDiagnostic,
} from "./activity-copy-types";

/**
 * Extracts every managed media reference (`{ mode: "managed", mediaId }` and
 * `{ kind: "media", mediaId }`) across one or more JSON nodes.
 */
export function collectManagedMediaReferences(
  nodes: readonly JSONContent[],
): readonly ManagedMediaReference[] {
  const references: ManagedMediaReference[] = [];

  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
    const node = nodes[nodeIndex];
    if (node) collectNodeManagedMediaReferences(node, [nodeIndex], references);
  }

  return Object.freeze(references);
}

/**
 * Validates that every managed media reference in `nodes` carries a non-blank
 * media ID and (when an asset availability lookup is provided) resolves in the
 * destination host.
 */
export function validateCopyActivityAssets(
  nodes: readonly JSONContent[],
  assets?: CopyActivityAssetAvailability,
): ResultType<readonly string[], Extract<CopyActivityDiagnostic, { reason: "missing-asset" }>> {
  const references = collectManagedMediaReferences(nodes);
  const missingReferences: ManagedMediaReference[] = [];
  const missingIds: string[] = [];
  const seenMissing = new Set<string>();
  const availableIds: string[] = [];
  const seenAvailable = new Set<string>();

  for (const ref of references) {
    const trimmed = ref.mediaId.trim();
    const isMissing =
      trimmed.length === 0 || (assets !== undefined && !isAssetAvailable(assets, ref.mediaId));
    if (isMissing) {
      missingReferences.push(ref);
      const key = trimmed.length === 0 ? "" : ref.mediaId;
      if (!seenMissing.has(key)) {
        seenMissing.add(key);
        missingIds.push(key);
      }
      continue;
    }
    if (!seenAvailable.has(ref.mediaId)) {
      seenAvailable.add(ref.mediaId);
      availableIds.push(ref.mediaId);
    }
  }

  if (missingReferences.length > 0) {
    return Result.err(
      Object.freeze({
        reason: "missing-asset" as const,
        missingMediaIds: Object.freeze(missingIds),
        references: Object.freeze(missingReferences),
        message:
          missingIds.filter((id) => id.length > 0).length > 0
            ? `Activity references missing managed media: ${missingIds.filter((id) => id.length > 0).join(", ")}.`
            : "Activity references a managed media asset with a blank media ID.",
      }),
    );
  }

  return Result.ok(Object.freeze(availableIds));
}

function collectNodeManagedMediaReferences(
  node: JSONContent,
  path: readonly (string | number)[],
  references: ManagedMediaReference[],
): void {
  const nodeType = typeof node.type === "string" ? node.type : "unknown";
  const nodeId = typeof node.attrs?.["id"] === "string" ? node.attrs["id"] : null;

  if (node.attrs && typeof node.attrs === "object") {
    scanValueForManagedMedia(node.attrs, [...path, "attrs"], nodeType, nodeId, references);
  }

  const children = node.content;
  if (!Array.isArray(children)) return;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child) collectNodeManagedMediaReferences(child, [...path, "content", index], references);
  }
}

function scanValueForManagedMedia(
  value: unknown,
  path: readonly (string | number)[],
  nodeType: string,
  nodeId: string | null,
  references: ManagedMediaReference[],
): void {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      scanValueForManagedMedia(value[index], [...path, index], nodeType, nodeId, references);
    }
    return;
  }

  if (!isObjectRecord(value)) return;
  const record = value;

  if (record["mode"] === "managed" && typeof record["mediaId"] === "string") {
    references.push(
      Object.freeze({
        kind: "managed-source" as const,
        mediaId: record["mediaId"],
        nodeType,
        nodeId,
        path: Object.freeze([...path, "mediaId"]),
      }),
    );
  } else if (record["kind"] === "media" && typeof record["mediaId"] === "string") {
    references.push(
      Object.freeze({
        kind: "media-icon" as const,
        mediaId: record["mediaId"],
        nodeType,
        nodeId,
        path: Object.freeze([...path, "mediaId"]),
      }),
    );
  }

  for (const [key, child] of Object.entries(record)) {
    if (child !== null && typeof child === "object") {
      scanValueForManagedMedia(child, [...path, key], nodeType, nodeId, references);
    }
  }
}

function isAssetAvailable(assets: CopyActivityAssetAvailability, mediaId: string): boolean {
  return "availableMediaIds" in assets
    ? assets.availableMediaIds.has(mediaId)
    : assets.hasMediaId(mediaId);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
