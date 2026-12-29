export {
  canInsertNodeAt,
  deleteNodeChecked,
  duplicateNodeChecked,
  insertNodeChecked,
  replaceRangeWithNodeChecked,
  replaceRangeWithNodesChecked,
  type CheckedDuplicateNodeResult,
  type CheckedMutationIssue,
  type CheckedMutationResult,
} from "./commands/checked-transactions";
export {
  collectManagedMediaReferences,
  copyActivityIntoSlotChecked,
  validateCopyActivityAssets,
  type CopyActivityAssetAvailability,
  type CopyActivityCapabilities,
  type CopyActivityDanglingTargetDiagnostic,
  type CopyActivityDestination,
  type CopyActivityDiagnostic,
  type CopyActivityIncompatibleFillRule,
  type CopyActivityIntoSlotInput,
  type CopyActivitySource,
  type CopyActivitySuccess,
  type ManagedMediaReference,
} from "./commands/copy-activity";
export {
  NON_LAYER_DOCUMENT_MUTATION_ACCESS,
  type LayerMutationAccess,
} from "./layers/layer-editing-policy";
export * from "./content-model";
export type {
  CourseSectionId,
  CourseStructureCommand,
  SurfaceDestination,
  SurfaceId,
} from "./course-structure";
export { CourseDocumentNode, DocumentNode } from "./nodes";
export { toPortableCourseDocumentAttrs } from "./course-document-attrs";
export {
  cloneCourseDocumentJSON,
  findCourseDocument,
  readCourseDocumentFormatVersion,
} from "./validation";
export {
  getSurfaceViewSettings,
  readSurfaceViewSettings,
  readSurfaceViewSettingsFromProseMirrorDoc,
  type SurfaceViewSettings,
} from "./surface-view-settings";
export * from "./document-tree";
