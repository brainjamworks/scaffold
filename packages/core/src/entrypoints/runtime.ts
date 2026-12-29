export {
  createCoreScaffoldRuntimeComposition,
  type ScaffoldRuntimeComposition,
} from "@/composition/runtime/scaffold-runtime-composition";
export { createCreativeSceneScaffoldRuntimeComposition } from "@/composition/runtime/creative-scene-runtime-composition";
export { ContentRuntimeHost, type ContentRuntimeHostProps } from "@/runtime/app/ContentRuntimeHost";
export { ScaffoldLearnerApp, type ScaffoldLearnerAppProps } from "@/runtime/app/ScaffoldLearnerApp";
export type { PagePlayerPresentation, SlideshowPlayerSizing } from "@/runtime/players/player-types";
export {
  ScaffoldServicesProvider,
  useAssessmentPort,
  useLearnerActivityPort,
  useLearningEventPort,
  useMediaPort,
  type ScaffoldServicesProviderProps,
} from "@/host/providers/ScaffoldServicesProvider";
export {
  LearningEventRuntimeProvider,
  type LearningEventRuntimeProviderProps,
} from "@/runtime/learning-events/LearningEventRuntimeProvider";
export type { ScaffoldRuntimePorts } from "@/host/ports/runtime-ports";
export {
  CourseThemePortalBoundary,
  CourseThemeProvider,
  useCourseTheme,
  type CourseThemePortalBoundaryProps,
  type CourseThemeProviderProps,
  type CourseThemeUnavailableFeedback,
} from "@/theme/course/CourseThemeProvider";
