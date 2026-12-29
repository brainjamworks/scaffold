import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { readUnavailableContentCompatibilityRoot } from "../establishment/unavailable-content-compatibility-root";
import type { DocumentTreeDefinitionLookup } from "./definition-lookup";

export interface DocumentTreeBuildNodeRecord {
  readonly node: ProseMirrorNode;
  readonly id: EmbeddedNodeId | null;
  readonly from: number;
  readonly to: number;
  readonly parentNodeType: string;
  readonly nearestMountedBlockAncestor: DocumentTreeBuildNodeRecord | null;
}

export interface DocumentTreeBuildNodeIndex {
  getByAbsolutePos(position: number): DocumentTreeBuildNodeRecord | undefined;
  getById(id: EmbeddedNodeId): DocumentTreeBuildNodeRecord | undefined;
  getAllById(id: EmbeddedNodeId): readonly DocumentTreeBuildNodeRecord[];
  isDescendant(owner: DocumentTreeBuildNodeRecord, candidate: DocumentTreeBuildNodeRecord): boolean;
  crossesMountedBlockBoundary(
    owner: DocumentTreeBuildNodeRecord,
    candidate: DocumentTreeBuildNodeRecord,
  ): boolean;
}

const EMPTY_RECORDS: readonly DocumentTreeBuildNodeRecord[] = Object.freeze([]);

export function createDocumentTreeBuildNodeIndex(
  doc: ProseMirrorNode,
  definitions: DocumentTreeDefinitionLookup,
): DocumentTreeBuildNodeIndex {
  const byAbsolutePos = new Map<number, DocumentTreeBuildNodeRecord>();
  const byId = new Map<EmbeddedNodeId, DocumentTreeBuildNodeRecord>();
  const duplicatesById = new Map<EmbeddedNodeId, DocumentTreeBuildNodeRecord[]>();

  const indexChildren = (
    parent: ProseMirrorNode,
    parentPos: number,
    nearestMountedBlockAncestor: DocumentTreeBuildNodeRecord | null,
  ): void => {
    let offset = 0;
    parent.forEach((node) => {
      const from = parentPos + (parent.type.name === "doc" ? 0 : 1) + offset;
      const parsedId = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
      const record: DocumentTreeBuildNodeRecord = Object.freeze({
        node,
        id: parsedId.success ? parsedId.data : null,
        from,
        to: from + node.nodeSize,
        parentNodeType: parent.type.name,
        nearestMountedBlockAncestor,
      });
      byAbsolutePos.set(from, record);
      if (record.id) {
        const existing = byId.get(record.id);
        if (!existing) {
          byId.set(record.id, record);
        } else {
          const group = duplicatesById.get(record.id);
          if (group) {
            group.push(record);
          } else {
            duplicatesById.set(record.id, [existing, record]);
          }
        }
      }

      const unavailableRoot = readUnavailableContentCompatibilityRoot(node.type.name, node.attrs);
      if (!node.isText && !unavailableRoot) {
        indexChildren(
          node,
          from,
          definitions.blocks.get(node.type.name) ? record : nearestMountedBlockAncestor,
        );
      }
      offset += node.nodeSize;
    });
  };

  indexChildren(doc, 0, null);

  const isDescendant = (
    owner: DocumentTreeBuildNodeRecord,
    candidate: DocumentTreeBuildNodeRecord,
  ): boolean => owner.from < candidate.from && owner.to >= candidate.to;

  return Object.freeze({
    getByAbsolutePos: (position: number) => byAbsolutePos.get(position),
    getById: (id: EmbeddedNodeId) => byId.get(id),
    getAllById: (id: EmbeddedNodeId) => {
      const duplicates = duplicatesById.get(id);
      if (duplicates) return duplicates;
      const single = byId.get(id);
      return single ? [single] : EMPTY_RECORDS;
    },
    isDescendant,
    crossesMountedBlockBoundary: (
      owner: DocumentTreeBuildNodeRecord,
      candidate: DocumentTreeBuildNodeRecord,
    ) => {
      const boundary = candidate.nearestMountedBlockAncestor;
      return boundary !== null && boundary !== owner && isDescendant(owner, boundary);
    },
  });
}
