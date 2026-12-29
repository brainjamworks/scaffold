import type { DocumentTreeSnapshot } from "./document-tree-snapshot";
import type {
  AddDocumentTreeSnapshotItemInput,
  DocumentTreeSnapshotBuilder,
} from "./document-tree-snapshot-builder";

export function addItemWithMalformedIdentity(
  builder: DocumentTreeSnapshotBuilder,
  input: AddDocumentTreeSnapshotItemInput,
): void;

export function appendDuplicateRoot(snapshot: DocumentTreeSnapshot): void;
