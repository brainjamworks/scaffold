export {
  copyLocalActivityIntoEditor,
  copyLocalActivityIntoEditorSync,
  pasteActivityFromClipboardIntoEditor,
  presentCopyActivityDiagnostic,
  type CopyActivityDiagnosticCopy,
  type CopyLocalActivityIntoEditorInput,
  type CopyLocalActivityIntoEditorSyncInput,
  type PasteActivityFromClipboardIntoEditorInput,
} from "./activity-copy-commands";
export {
  getLastStructuralClipboardDiagnostic,
  subscribeStructuralClipboardDiagnostics,
  type StructuralClipboardDiagnosticListener,
} from "./structural-clipboard-policy";
export {
  CourseDocumentEditor,
  type CourseDocumentAuthoringFailure,
  type CourseDocumentEditorProps,
} from "./CourseDocumentEditor";
export { createDocumentAuthoringExtension } from "./document-authoring-extension";
export {
  DocumentTreeViewController,
  getDocumentTreeForEditor,
  getDocumentTreeForState,
  useDocumentTreeSnapshot,
} from "./document-tree";
export {
  getEditorNavigationForEditor,
  getEditorNavigationForState,
  useEditorSelectionSnapshot,
} from "./editor-navigation";
