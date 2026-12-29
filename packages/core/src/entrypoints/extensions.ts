export { createHostBlockNodeView } from "@/editor/frame/shared/create-host-block-node-view";
export {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
  type CreateScaffoldApplicationOptions,
  type BlockCapability,
  type LayoutCapability,
  type ScaffoldApplication,
  type ScaffoldExtensionPack,
  type ScaffoldExtensionPackInput,
  type SurfaceCapability,
} from "@/composition/application/create-scaffold-application";
export { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
export type {
  ScaffoldAuthoringBlockComposition,
  ScaffoldAuthoringComposition,
  ScaffoldAuthoringLayoutComposition,
  ScaffoldAuthoringSurfaceComposition,
} from "@/composition/authoring/scaffold-authoring-composition";
export {
  createScaffoldCapabilitiesStorageExtension,
  getScaffoldCapabilitiesForEditor,
  type ScaffoldCapabilitiesStorage,
} from "@/composition/extensions/scaffold-capabilities-storage";
export {
  getScaffoldAuthoringCataloguesForEditor,
  type ScaffoldAuthoringCatalogues,
} from "@/composition/extensions/scaffold-authoring-catalogues-storage";
export type {
  ResolvedBlockCapabilities,
  ResolvedLayoutCapabilities,
  ResolvedScaffoldCapabilities,
  ResolvedSurfaceCapabilities,
} from "@/composition/model/resolved-scaffold-capabilities";
export type {
  ScaffoldRuntimeBlockComposition,
  ScaffoldRuntimeComposition,
  ScaffoldRuntimeLayoutComposition,
  ScaffoldRuntimeSurfaceComposition,
} from "@/composition/runtime/scaffold-runtime-composition";
export {
  defineBlock,
  type BlockDefinition,
  type BlockDefinitionInput,
  type BlockInsertVariantDefinition,
} from "@/editor/blocks/block-definition";
export { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
export type {
  LayoutComponentProps,
  LayoutViewRegistration,
} from "@/editor/arrangements/layout/authoring/layout-view-definition";
export type {
  LayoutRuntimeViewProps,
  LayoutRuntimeViewRegistration,
} from "@/editor/arrangements/layout/runtime/layout-view-definition";
export type {
  LayoutDefinition,
  LayoutSectionDefinition,
} from "@/editor/arrangements/layout/model/layout-definition";
export type {
  DocumentTreeDefinition,
  ExposedDocumentChild,
  DocumentItemActivation,
  DocumentTreeChildrenInput,
  DocumentTreeChildrenBuilder,
  DocumentTreeOwnerInput,
  DocumentTreeItemDescriber,
  DocumentTreeItemDescription,
  DocumentItemPresentation,
  DocumentTreeBuildHelpers,
} from "@/document/model/document-tree";
export type { SurfaceAuthoringViewBinding } from "@/editor/surfaces/authoring/surface-authoring-view-registry";
export type {
  SurfaceAuthoringViewProps,
  SurfaceRuntimeViewBinding,
  SurfaceRuntimeViewProps,
} from "@/editor/surfaces/shared/surface-view-props";
export type { SurfaceVariantDefinition } from "@/editor/surfaces/model/surface-variant-definition";
export {
  useLearningEventReporter,
  type LearningEventReporter,
} from "@/runtime/learning-events/LearningEventRuntimeProvider";
export type { BlockLearningEventInput } from "@/runtime/learning-events/catalogue";
export type { CourseThemeExtension, CourseThemeRegistries } from "@/theme/course/registries";
export type {
  CourseApprovedDesignTokenProperty,
  CourseBuiltInDesignRootClassName,
  CourseDesignRadixConfig,
  CourseDesignThemeRegistry,
  CourseDesignThemeRevision,
  CourseDesignTokenOverrides,
  CourseThemeAuthorValueMappings,
  CourseThemeNonColourAuthorValues,
} from "@/theme/course/designs/registry";
export type {
  CourseAssignedSemanticState,
  CourseColourSystemRegistry,
  CourseColourSystemRevision,
  CourseDataSeriesPalette,
  CourseDataSeriesPalettes,
  CourseSemanticScaleAssignments,
  RadixAccentColour,
  RadixColourScaleName,
  RadixGrayColour,
} from "@/theme/course/colour-systems/registry";
export type { BuiltInThemeFontId } from "@/theme/model/built-in-fonts";
