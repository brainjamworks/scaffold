import { EmbeddedDataIdSchema, type EmbeddedDataId } from "./embedded-id";
import {
  detectExecutableTextReason,
  isPlainRecord,
  pathKey,
  snippetOf,
  type PortableSceneDiagnostic,
  type PortableScenePathSegment,
} from "./portable-scene-diagnostics";
import type { SceneDomainIndexes } from "./portable-scene-references";

function validDataIdOrNull(value: unknown): EmbeddedDataId | null {
  const parsed = EmbeddedDataIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Domain check: Executable / raw markup content scan across all author text
 * and URL string fields.
 */
export function checkSceneExecutableContent(
  rawInput: Record<string, unknown>,
  alreadyReportedUrlPaths: ReadonlySet<string>,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const checkText = (value: unknown, path: readonly PortableScenePathSegment[]): void => {
    if (typeof value !== "string") return;
    if (alreadyReportedUrlPaths.has(pathKey(path))) return;
    const reason = detectExecutableTextReason(value);
    if (reason !== null) {
      diagnostics.push({
        code: "executable-content",
        path,
        reason,
        snippet: snippetOf(value),
      });
    }
  };

  checkText(rawInput.accessibleName, ["accessibleName"]);
  checkText(rawInput.accessibleDescription, ["accessibleDescription"]);

  if (Array.isArray(rawInput.contentNodes)) {
    const stack: Array<{
      readonly value: unknown;
      readonly path: readonly PortableScenePathSegment[];
    }> = [];
    for (let index = rawInput.contentNodes.length - 1; index >= 0; index -= 1) {
      const rawNode = rawInput.contentNodes[index];
      if (isPlainRecord(rawNode) && isPlainRecord(rawNode.document)) {
        stack.push({
          value: rawNode.document.content,
          path: ["contentNodes", index, "document", "content"],
        });
      }
    }
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      if (!Array.isArray(frame.value)) continue;
      for (let idx = frame.value.length - 1; idx >= 0; idx -= 1) {
        const node = frame.value[idx];
        if (!isPlainRecord(node)) continue;
        const nodePath = [...frame.path, idx];
        if (node.type === "text") {
          checkText(node.text, [...nodePath, "text"]);
          if (Array.isArray(node.marks)) {
            for (const [mIdx, mark] of node.marks.entries()) {
              if (isPlainRecord(mark) && mark.type === "link" && isPlainRecord(mark.attrs)) {
                checkText(mark.attrs.href, [...nodePath, "marks", mIdx, "attrs", "href"]);
              }
            }
          }
        } else if (Array.isArray(node.content)) {
          stack.push({ value: node.content, path: [...nodePath, "content"] });
        }
      }
    }
  }

  if (Array.isArray(rawInput.stateVariables)) {
    for (const [index, rawVar] of rawInput.stateVariables.entries()) {
      if (!isPlainRecord(rawVar)) continue;
      checkText(rawVar.label, ["stateVariables", index, "label"]);
      if (rawVar.kind === "enum") {
        if (Array.isArray(rawVar.allowedValues)) {
          for (const [vIdx, val] of rawVar.allowedValues.entries()) {
            checkText(val, ["stateVariables", index, "allowedValues", vIdx]);
          }
        }
        checkText(rawVar.initialValue, ["stateVariables", index, "initialValue"]);
      }
    }
  }

  if (Array.isArray(rawInput.objects)) {
    for (const [index, rawObj] of rawInput.objects.entries()) {
      if (!isPlainRecord(rawObj)) continue;
      const objPath: PortableScenePathSegment[] = ["objects", index];
      checkText(rawObj.accessibleName, [...objPath, "accessibleName"]);
      checkText(rawObj.alt, [...objPath, "alt"]);
      checkText(rawObj.transcript, [...objPath, "transcript"]);
      checkText(rawObj.accessibleHint, [...objPath, "accessibleHint"]);
      checkText(rawObj.badgeText, [...objPath, "badgeText"]);
      if (isPlainRecord(rawObj.source)) {
        if (rawObj.source.mode === "managed") {
          checkText(rawObj.source.mediaId, [...objPath, "source", "mediaId"]);
        } else if (rawObj.source.mode === "external") {
          checkText(rawObj.source.src, [...objPath, "source", "src"]);
        }
      }
    }
  }

  if (Array.isArray(rawInput.triggers)) {
    for (const [tIdx, rawTrigger] of rawInput.triggers.entries()) {
      if (!isPlainRecord(rawTrigger) || !Array.isArray(rawTrigger.actions)) continue;
      for (const [aIdx, rawAction] of rawTrigger.actions.entries()) {
        if (isPlainRecord(rawAction) && rawAction.kind === "announce") {
          checkText(rawAction.message, ["triggers", tIdx, "actions", aIdx, "message"]);
        }
      }
    }
  }

  if (isPlainRecord(rawInput.completion)) {
    checkText(rawInput.completion.announcement, ["completion", "announcement"]);
  }
}

/**
 * Domain check: Group hierarchy graph constraints (duplicate children,
 * orphan children, multiple parents, deterministic 3-color DFS cycles, and
 * decorative groups hiding interactive descendants).
 */
export function checkSceneGroupGraph(
  indexes: SceneDomainIndexes,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const { objectsById, interactiveObjectIds } = indexes;
  const parentByChild = new Map<string, string>();
  const childrenByGroup = new Map<
    string,
    { readonly childIds: readonly string[]; readonly index: number }
  >();

  for (const entry of objectsById.values()) {
    if (entry.kind !== "group" || !entry.childIds) continue;
    childrenByGroup.set(entry.id, { childIds: entry.childIds, index: entry.index });
    const seenInGroup = new Map<string, number>();
    for (const [childIdx, childId] of entry.childIds.entries()) {
      const firstChildIdx = seenInGroup.get(childId);
      if (firstChildIdx !== undefined) {
        diagnostics.push({
          code: "duplicate-id",
          path: ["objects", entry.index, "childIds", childIdx],
          id: childId,
          scope: "group-child",
          firstPath: ["objects", entry.index, "childIds", firstChildIdx],
        });
        continue;
      }
      seenInGroup.set(childId, childIdx);
      if (!objectsById.has(childId)) {
        diagnostics.push({
          code: "orphan-target",
          path: ["objects", entry.index, "childIds", childIdx],
          targetKind: "object",
          targetId: childId,
          referencedBy: `group:${entry.id}`,
        });
        continue;
      }
      const existingParent = parentByChild.get(childId);
      if (existingParent !== undefined && existingParent !== entry.id) {
        diagnostics.push({
          code: "multiple-group-parents",
          path: ["objects", entry.index, "childIds", childIdx],
          objectId: childId,
          parentGroupIds: [existingParent, entry.id],
        });
      } else {
        parentByChild.set(childId, entry.id);
      }
    }
  }

  // Deterministic 3-color DFS cycle detection (0 = unvisited, 1 = visiting, 2 = visited)
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const reportedCycles = new Set<string>();

  function dfs(groupId: string): void {
    color.set(groupId, 1);
    stack.push(groupId);
    const groupInfo = childrenByGroup.get(groupId);
    if (groupInfo) {
      for (const [childIdx, childId] of groupInfo.childIds.entries()) {
        if (!childrenByGroup.has(childId)) continue;
        const state = color.get(childId) ?? 0;
        if (state === 1) {
          const cycleStart = stack.indexOf(childId);
          const cycleNodes = [...stack.slice(cycleStart), childId];
          const canonicalKey = [...cycleNodes.slice(0, -1)].sort().join(",");
          if (!reportedCycles.has(canonicalKey)) {
            reportedCycles.add(canonicalKey);
            diagnostics.push({
              code: "group-cycle",
              path: ["objects", groupInfo.index, "childIds", childIdx],
              cycleObjectIds: cycleNodes,
            });
          }
        } else if (state === 0) {
          dfs(childId);
        }
      }
    }
    stack.pop();
    color.set(groupId, 2);
  }

  for (const groupId of childrenByGroup.keys()) {
    if ((color.get(groupId) ?? 0) === 0) {
      dfs(groupId);
    }
  }

  // Decorative groups must never hide interactive descendants
  for (const entry of objectsById.values()) {
    if (entry.kind !== "group" || !entry.decorative) continue;
    const visited = new Set<string>([entry.id]);
    const queue: string[] = [...(entry.childIds ?? [])];
    for (const currentId of queue) {
      if (visited.has(currentId)) continue;
      visited.add(currentId);
      if (interactiveObjectIds.has(currentId)) {
        diagnostics.push({
          code: "missing-alternative",
          path: ["objects", entry.index, "decorative"],
          subjectKind: "interactive-object",
          subjectId: currentId,
          missing: "non-decorative-interactive",
        });
        break;
      }
      const childEntry = objectsById.get(currentId);
      if (childEntry?.kind === "group" && childEntry.childIds) {
        queue.push(...childEntry.childIds);
      }
    }
  }
}

/**
 * Domain check: Accessibility alternatives (informative alt/accessibleName,
 * audio transcripts, non-decorative interactivity, and readingOrder coverage).
 */
export function checkSceneAccessibility(
  rawInput: Record<string, unknown>,
  indexes: SceneDomainIndexes,
  diagnostics: PortableSceneDiagnostic[],
): void {
  const { objectsById, requiredInReadingOrder } = indexes;

  if (Array.isArray(rawInput.objects)) {
    for (const [index, rawObj] of rawInput.objects.entries()) {
      if (!isPlainRecord(rawObj)) continue;
      const objPath: PortableScenePathSegment[] = ["objects", index];
      const idLabel = validDataIdOrNull(rawObj.id) ?? `<objects[${index}]>`;

      if (
        (rawObj.kind === "group" || rawObj.kind === "path") &&
        rawObj.decorative === false &&
        rawObj.accessibleName === undefined
      ) {
        diagnostics.push({
          code: "missing-alternative",
          path: [...objPath, "accessibleName"],
          subjectKind: "object",
          subjectId: idLabel,
          missing: "accessible-name",
        });
      } else if (
        rawObj.kind === "media" &&
        rawObj.mediaType === "image" &&
        rawObj.decorative === false
      ) {
        if (rawObj.accessibleName === undefined) {
          diagnostics.push({
            code: "missing-alternative",
            path: [...objPath, "accessibleName"],
            subjectKind: "image",
            subjectId: idLabel,
            missing: "accessible-name",
          });
        }
        if (rawObj.alt === undefined) {
          diagnostics.push({
            code: "missing-alternative",
            path: [...objPath, "alt"],
            subjectKind: "image",
            subjectId: idLabel,
            missing: "image-alt",
          });
        }
      } else if (rawObj.kind === "media" && rawObj.mediaType === "audio") {
        if (rawObj.transcript === undefined && rawObj.transcriptContentNodeId === undefined) {
          diagnostics.push({
            code: "missing-alternative",
            path: [...objPath, "transcript"],
            subjectKind: "audio",
            subjectId: idLabel,
            missing: "audio-transcript",
          });
        }
      }
    }
  }

  // Trigger sources and focus action targets must never be decorative
  if (Array.isArray(rawInput.triggers)) {
    for (const [tIdx, rawTrigger] of rawInput.triggers.entries()) {
      if (!isPlainRecord(rawTrigger)) continue;
      const trigPath: PortableScenePathSegment[] = ["triggers", tIdx];
      if (isPlainRecord(rawTrigger.when)) {
        const sourceId = validDataIdOrNull(rawTrigger.when.sourceObjectId);
        if (sourceId !== null && objectsById.get(sourceId)?.decorative) {
          diagnostics.push({
            code: "missing-alternative",
            path: [...trigPath, "when", "sourceObjectId"],
            subjectKind: "interactive-object",
            subjectId: sourceId,
            missing: "non-decorative-interactive",
          });
        }
      }
      if (Array.isArray(rawTrigger.actions)) {
        for (const [aIdx, rawAction] of rawTrigger.actions.entries()) {
          if (!isPlainRecord(rawAction) || rawAction.kind !== "focus") continue;
          const targetId = validDataIdOrNull(rawAction.targetObjectId);
          if (targetId !== null && objectsById.get(targetId)?.decorative) {
            diagnostics.push({
              code: "missing-alternative",
              path: [...trigPath, "actions", aIdx, "targetObjectId"],
              subjectKind: "interactive-object",
              subjectId: targetId,
              missing: "non-decorative-interactive",
            });
          }
        }
      }
    }
  }

  // Reading order duplicates, orphans, decorative exclusions, and required entries
  if (Array.isArray(rawInput.readingOrder)) {
    const seenReadingOrder = new Map<string, number>();
    for (const [index, rawOrderId] of rawInput.readingOrder.entries()) {
      const orderPath: PortableScenePathSegment[] = ["readingOrder", index];
      const objectId = validDataIdOrNull(rawOrderId);
      if (objectId === null) continue;
      const firstIndex = seenReadingOrder.get(objectId);
      if (firstIndex !== undefined) {
        diagnostics.push({
          code: "duplicate-id",
          path: orderPath,
          id: objectId,
          scope: "reading-order",
          firstPath: ["readingOrder", firstIndex],
        });
        continue;
      }
      seenReadingOrder.set(objectId, index);
      const entry = objectsById.get(objectId);
      if (!entry) {
        diagnostics.push({
          code: "orphan-target",
          path: orderPath,
          targetKind: "object",
          targetId: objectId,
          referencedBy: "readingOrder",
        });
        continue;
      }
      if (entry.decorative) {
        diagnostics.push({
          code: "invalid-value",
          path: orderPath,
          expected: "non-decorative object ID",
          detail: `Decorative object "${objectId}" must not appear in readingOrder.`,
        });
      }
    }

    for (const [requiredId, objPath] of requiredInReadingOrder.entries()) {
      if (!seenReadingOrder.has(requiredId)) {
        diagnostics.push({
          code: "missing-alternative",
          path: objPath,
          subjectKind: "interactive-object",
          subjectId: requiredId,
          missing: "reading-order-entry",
        });
      }
    }
  }
}
