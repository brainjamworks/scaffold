import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";

import type { DocumentItemLocation } from "./document-item-location";
import type { DocumentTreeBuildDiagnostic } from "./document-tree-build-diagnostic";
import {
  disambiguateSemanticLabels,
  normalizeSemanticLabel,
  semanticLabelFallback,
} from "./semantic-labels";
import type {
  DocumentTreeSnapshot,
  DocumentTreeItem,
  DocumentItemPresentationCapability,
} from "./document-tree-snapshot";

export type DocumentTreeSnapshotItemInput = Omit<DocumentTreeItem, "children">;

export interface AddDocumentTreeSnapshotItemInput {
  readonly item: DocumentTreeSnapshotItemInput;
  readonly parentId: EmbeddedNodeId | null;
  readonly location: DocumentItemLocation;
}

export type DocumentTreeSnapshotBuildErrorCode =
  | "builder-finalized"
  | "duplicate-item-id"
  | "invalid-item-id"
  | "invalid-location"
  | "invalid-selection-target"
  | "invalid-authoring-anchor"
  | "missing-parent"
  | "cyclic-parent-edge"
  | "invalid-surface-reference";

export class DocumentTreeSnapshotBuildError extends Error {
  readonly code: DocumentTreeSnapshotBuildErrorCode;
  readonly itemId: EmbeddedNodeId | null;

  constructor(code: DocumentTreeSnapshotBuildErrorCode, itemId: EmbeddedNodeId | null) {
    super(`Document tree snapshot build failed: ${code}${itemId ? ` (${itemId})` : ""}.`);
    this.name = "DocumentTreeSnapshotBuildError";
    this.code = code;
    this.itemId = itemId;
  }
}

export interface DocumentTreeSnapshotBuilder {
  addItem(input: AddDocumentTreeSnapshotItemInput): void;
  addDiagnostic(diagnostic: DocumentTreeBuildDiagnostic): void;
  hasItem(id: EmbeddedNodeId): boolean;
  build(): DocumentTreeSnapshot;
}

interface ItemRecord extends AddDocumentTreeSnapshotItemInput {}

export function createDocumentTreeSnapshotBuilder(input: {
  readonly revision: number;
  readonly mode: "page" | "slideshow";
}): DocumentTreeSnapshotBuilder {
  const records = new Map<EmbeddedNodeId, ItemRecord>();
  const diagnostics: DocumentTreeBuildDiagnostic[] = [];
  let finalized = false;

  return {
    addItem(record) {
      assertOpen(finalized);
      if (!EmbeddedNodeIdSchema.safeParse(record.item.id).success) {
        throw new DocumentTreeSnapshotBuildError("invalid-item-id", null);
      }
      if (records.has(record.item.id)) {
        throw new DocumentTreeSnapshotBuildError("duplicate-item-id", record.item.id);
      }
      records.set(record.item.id, record);
    },
    addDiagnostic(diagnostic) {
      assertOpen(finalized);
      diagnostics.push(diagnostic);
    },
    hasItem(id) {
      assertOpen(finalized);
      return records.has(id);
    },
    build() {
      assertOpen(finalized);
      finalized = true;
      validateRevision(input.revision);
      validateRecords(records);

      const childIdsByParent = new Map<EmbeddedNodeId, EmbeddedNodeId[]>();
      const rootIds: EmbeddedNodeId[] = [];
      for (const [id, record] of records) {
        if (record.parentId === null) {
          rootIds.push(id);
        } else {
          const siblings = childIdsByParent.get(record.parentId) ?? [];
          siblings.push(id);
          childIdsByParent.set(record.parentId, siblings);
        }
      }
      const byDocumentPosition = (left: EmbeddedNodeId, right: EmbeddedNodeId) =>
        requireItemRecord(records, left).location.from -
        requireItemRecord(records, right).location.from;
      rootIds.sort(byDocumentPosition);
      for (const childIds of childIdsByParent.values()) childIds.sort(byDocumentPosition);
      const finalLabelById = createFinalLabels(records, rootIds, childIdsByParent);

      const itemById = new Map<EmbeddedNodeId, DocumentTreeItem>();
      const freezeItem = (id: EmbeddedNodeId): DocumentTreeItem => {
        const existing = itemById.get(id);
        if (existing) return existing;
        const record = requireItemRecord(records, id);
        const label = finalLabelById.get(id);
        if (label === undefined)
          throw new Error(`The final label for document tree item "${id}" is missing.`);
        const children = Object.freeze(
          (childIdsByParent.get(id) ?? []).map((childId) => freezeItem(childId)),
        );
        const item = Object.freeze({
          ...record.item,
          label,
          presentation: freezePresentation(record.item.presentation),
          children,
        });
        itemById.set(id, item);
        return item;
      };

      const roots = Object.freeze(rootIds.map((id) => freezeItem(id)));
      const parentById = new Map<EmbeddedNodeId, EmbeddedNodeId | null>();
      const locationById = new Map<EmbeddedNodeId, DocumentItemLocation>();
      for (const [id, record] of records) {
        parentById.set(id, record.parentId);
        locationById.set(id, freezeLocation(record.location));
      }

      return Object.freeze({
        revision: input.revision,
        mode: input.mode,
        roots,
        itemById: freezeReadonlyMap(itemById),
        parentById: freezeReadonlyMap(parentById),
        locationById: freezeReadonlyMap(locationById),
        diagnostics: Object.freeze(
          diagnostics.map((diagnostic) => Object.freeze({ ...diagnostic })),
        ),
      });
    },
  };
}

function createFinalLabels(
  records: ReadonlyMap<EmbeddedNodeId, ItemRecord>,
  rootIds: readonly EmbeddedNodeId[],
  childIdsByParent: ReadonlyMap<EmbeddedNodeId, readonly EmbeddedNodeId[]>,
): ReadonlyMap<EmbeddedNodeId, string> {
  const labels = new Map<EmbeddedNodeId, string>();
  const labelSiblings = (ids: readonly EmbeddedNodeId[]) => {
    const normalized = ids.map((id) => {
      const item = requireItemRecord(records, id).item;
      return normalizeSemanticLabel(item.label, semanticLabelFallback(item.kind, item.nodeType));
    });
    const disambiguated = disambiguateSemanticLabels(normalized);
    ids.forEach((id, index) => {
      const label = disambiguated[index];
      if (label === undefined)
        throw new Error(`The disambiguated label for document tree item "${id}" is missing.`);
      labels.set(id, label);
    });
  };
  labelSiblings(rootIds);
  for (const childIds of childIdsByParent.values()) labelSiblings(childIds);
  return labels;
}

function assertOpen(finalized: boolean): void {
  if (finalized) throw new DocumentTreeSnapshotBuildError("builder-finalized", null);
}

function validateRevision(revision: number): void {
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new DocumentTreeSnapshotBuildError("invalid-location", null);
  }
}

function validateRecords(records: ReadonlyMap<EmbeddedNodeId, ItemRecord>): void {
  for (const [id, record] of records) {
    if (record.parentId !== null && !records.has(record.parentId)) {
      throw new DocumentTreeSnapshotBuildError("missing-parent", id);
    }
    validateLocation(record.item, record.location, records);
  }

  const complete = new Set<EmbeddedNodeId>();
  for (const id of records.keys()) {
    const path = new Set<EmbeddedNodeId>();
    let current: EmbeddedNodeId | null = id;
    while (current !== null && !complete.has(current)) {
      if (path.has(current)) {
        throw new DocumentTreeSnapshotBuildError("cyclic-parent-edge", current);
      }
      path.add(current);
      current = records.get(current)?.parentId ?? null;
    }
    for (const pathId of path) complete.add(pathId);
  }

  for (const [id, record] of records) {
    validateAuthoringAnchor(id, record, records);
  }
}

function validateAuthoringAnchor(
  id: EmbeddedNodeId,
  record: ItemRecord,
  records: ReadonlyMap<EmbeddedNodeId, ItemRecord>,
): void {
  const anchorId = record.location.authoringAnchorId;
  if (anchorId === null) return;

  let ancestorId = record.parentId;
  while (ancestorId !== null) {
    if (ancestorId === anchorId) return;
    ancestorId = requireItemRecord(records, ancestorId).parentId;
  }
  throw new DocumentTreeSnapshotBuildError("invalid-authoring-anchor", id);
}

function validateLocation(
  item: DocumentTreeSnapshotItemInput,
  location: DocumentItemLocation,
  records: ReadonlyMap<EmbeddedNodeId, ItemRecord>,
): void {
  if (
    location.id !== item.id ||
    location.nodeType !== item.nodeType ||
    !validPosition(location.from) ||
    !validPosition(location.to) ||
    location.from >= location.to
  ) {
    throw new DocumentTreeSnapshotBuildError("invalid-location", item.id);
  }

  const { selectionTarget } = location;
  const validTarget =
    selectionTarget.kind === "text"
      ? validPosition(selectionTarget.from) &&
        validPosition(selectionTarget.to) &&
        selectionTarget.from <= selectionTarget.to &&
        selectionTarget.from >= location.from &&
        selectionTarget.to <= location.to
      : validPosition(selectionTarget.pos) &&
        selectionTarget.pos >= location.from &&
        selectionTarget.pos <= location.to;
  if (!validTarget) {
    throw new DocumentTreeSnapshotBuildError("invalid-selection-target", item.id);
  }

  if (location.surfaceId !== null) {
    const surface = records.get(location.surfaceId)?.item;
    if (!surface || surface.kind !== "surface") {
      throw new DocumentTreeSnapshotBuildError("invalid-surface-reference", item.id);
    }
  }
}

function validPosition(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function freezePresentation(
  presentation: DocumentItemPresentationCapability,
): DocumentItemPresentationCapability {
  return Object.freeze({
    actionIds: Object.freeze([...new Set(presentation.actionIds)]),
    ...(presentation.reconstructableCommandTypes
      ? {
          reconstructableCommandTypes: Object.freeze([
            ...new Set(presentation.reconstructableCommandTypes),
          ]),
        }
      : {}),
    disabledReason: presentation.disabledReason,
  });
}

function freezeLocation(location: DocumentItemLocation): DocumentItemLocation {
  return Object.freeze({
    ...location,
    selectionTarget: Object.freeze({ ...location.selectionTarget }),
    activationPath: Object.freeze(
      location.activationPath.map((relationship) => Object.freeze({ ...relationship })),
    ),
  });
}

function freezeReadonlyMap<Key, Value>(entries: ReadonlyMap<Key, Value>): ReadonlyMap<Key, Value> {
  const source = new Map(entries);
  let view: ReadonlyMap<Key, Value>;
  view = Object.freeze({
    get size() {
      return source.size;
    },
    get(key: Key) {
      return source.get(key);
    },
    has(key: Key) {
      return source.has(key);
    },
    forEach(
      callback: (value: Value, key: Key, map: ReadonlyMap<Key, Value>) => void,
      thisArg?: unknown,
    ) {
      source.forEach((value, key) => callback.call(thisArg, value, key, view));
    },
    entries() {
      return source.entries();
    },
    keys() {
      return source.keys();
    },
    values() {
      return source.values();
    },
    [Symbol.iterator]() {
      return source[Symbol.iterator]();
    },
  });
  return view;
}

function requireItemRecord(
  records: ReadonlyMap<EmbeddedNodeId, ItemRecord>,
  id: EmbeddedNodeId,
): ItemRecord {
  const record = records.get(id);
  if (!record) throw new DocumentTreeSnapshotBuildError("missing-parent", id);
  return record;
}
