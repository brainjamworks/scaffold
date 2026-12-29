export {
  createCoreScaffoldAuthoringComposition,
  type ScaffoldAuthoringComposition,
} from "@/composition/authoring/scaffold-authoring-composition";
export type { UnavailableContentRef } from "@/document/model/establishment";
export { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
export { AuthoringHeaderIconButton } from "@/editor/shell/chrome/AuthoringHeaderIconButton";
export {
  CourseThemePortalBoundary,
  CourseThemeProvider,
  useCourseTheme,
  type CourseThemePortalBoundaryProps,
  type CourseThemeProviderProps,
  type CourseThemeUnavailableFeedback,
} from "@/theme/course/CourseThemeProvider";
export type {
  ScaffoldAuthoringHostActionSlots,
  ScaffoldAuthoringHostActionsContext,
  ScaffoldAuthoringSaveState,
} from "@/editor/shell/authoring/AuthoringHeaderActions";
export type {
  ScaffoldPreviewServicesFactory,
  ScaffoldLearnerPreviewContent,
} from "@/editor/shell/authoring/ScaffoldAuthoringApp";
export type {
  AuthoringSaveFailure,
  AuthoringSaveResult,
  SavedAuthoringRevision,
} from "@/editor/shell/authoring/authoring-save-controller";
export type { ScaffoldAuthoringEntryProps } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
export type {
  ActivityCreationPresetId,
  DocumentCreationCapabilities,
} from "@/editor/shell/authoring/document-creation-recipes";
export type {
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
  ScaffoldAuthoringHostServices,
  ScaffoldLearnerHostServices,
} from "@/host/contracts";
