import type { Icon } from "@phosphor-icons/react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import type { ZodType, ZodTypeAny, ZodTypeDef } from "zod";

import {
  isInstalledLearnerActivityKind,
  type AssessmentAnswerKey,
  type AssessmentInteractionContract,
  type AssessmentInteractionKind,
  type AssessmentResponseValue,
  type AssessmentTargetSettings,
  type LearnerActivityKind,
} from "@scaffold/contracts";
import { normalizeControlDefinition, type ControlDefinition } from "@/document/control-binding";
import {
  normalizeDocumentTreeDefinition,
  type DocumentTreeDefinition,
} from "@/document/model/document-tree";
import type { ConfigurationDefinition } from "../configuration/definition";
import { deriveQuickMenuDefinition } from "../configuration/quick-menu-derivation";
import type { QuickControlDescriptor, QuickMenuDefinition } from "../configuration/quick-menu";
import { deriveSettingsSheetDefinition } from "../configuration/settings-sheet-derivation";
import type { NodeSettingsSheetDefinition } from "../configuration/settings-sheet";
import type { BoundedPlacement } from "../frame/model/bounded-placement";

export type BlockAttrSurface = "data" | "settings" | "options";

export type BlockAttrSchemasDefinition = {
  readonly [TAttr in BlockAttrSurface]?: ZodTypeAny;
};

export type BlockFrameResizeMode = "freeform" | "responsive";

export interface BlockFrameDefinition {
  /** Whether the shared selected-block resize frame should render handles. */
  readonly resizable: boolean;
  /** How rendered block content responds when the outer frame changes size. */
  readonly resizeMode?: BlockFrameResizeMode;
  /** Whether resize should preserve the target's measured or authored ratio. */
  readonly preserveAspectRatio?: boolean;
  /** Optional intrinsic visual aspect ratio, expressed as width / height. */
  readonly aspectRatio?: number | null;
}

export type BlockEmbeddedChildSelectionPolicy = "delegate-to-parent";

export interface BlockInteractionDefinition {
  /** Selection policy for registered child course blocks embedded inside this block. */
  readonly embeddedChildSelection?: BlockEmbeddedChildSelectionPolicy;
}

export interface BlockManagedChildSettingsDefinition {
  /** ProseMirror group on child nodes this policy applies to. */
  readonly childGroup: string;
  /** Settings field names controlled by the parent block. */
  readonly names: readonly string[];
  /** Author-facing disabled reason rendered by settings surfaces. */
  readonly reason: string;
  /** Optional author-facing explanation for individual managed names. */
  readonly hints?: Readonly<Record<string, string>>;
}

export interface BlockChildSettingsDefinition {
  /** Child settings controlled by this parent while the child remains portable. */
  readonly managedFields?: readonly BlockManagedChildSettingsDefinition[];
}

export interface BlockStagedBoundedHostDefinition {
  /** ProseMirror group whose direct children receive the host's finite stage. */
  readonly childGroup: string;
}

export interface BlockPlaceholderContext {
  readonly editor: Editor;
  readonly node: ProseMirrorNode;
  readonly pos: number;
  readonly ancestor: ProseMirrorNode;
  readonly depth: number;
  readonly $pos: ResolvedPos;
}

export type BlockPlaceholderValue =
  | string
  | ((context: BlockPlaceholderContext) => string | undefined);

export type BlockPlaceholderDefinition = Readonly<Record<string, BlockPlaceholderValue>>;

export type BlockInsertCategory =
  | "content"
  | "display"
  | "media"
  | "data"
  | "assessment"
  | "activity"
  | "embed"
  | "layout";

export interface BlockInsertVariantDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly keywords?: readonly string[];
  /** Fresh ProseMirror node JSON for each insert invocation. */
  readonly content: () => Record<string, unknown>;
}

export interface BlockInsertDefinition {
  /** Stable authoring action identity, which may differ from nodeType. */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: Icon;
  readonly category: BlockInsertCategory;
  readonly keywords?: readonly string[];
  /** Fresh ProseMirror node JSON for each insert invocation. */
  readonly content: () => Record<string, unknown>;
  readonly variants?: readonly BlockInsertVariantDefinition[];
}

export interface BlockAuthoringControlsInput {
  readonly editor: Editor;
  readonly nodeType: string;
  readonly pos: number;
  readonly targetId?: string;
}

export type BlockAuthoringMenuControlDescriptor =
  | QuickControlDescriptor
  | {
      readonly kind: "action";
      readonly id: string;
      readonly label: string;
      readonly icon?: Icon;
      readonly destructive?: boolean;
      readonly disabled?: boolean;
      readonly title?: string;
      readonly presentation?: "icon-text" | "icon-only";
      readonly run?: () => void;
    };

export interface BlockAuthoringControlsDefinition {
  readonly controls: (
    input: BlockAuthoringControlsInput,
  ) => readonly BlockAuthoringMenuControlDescriptor[];
}

export interface AssessmentExperienceDefinition {
  readonly submit: boolean;
  readonly attempts: boolean;
  readonly hints: boolean;
  readonly showAnswer: boolean;
  readonly summaryFeedback: boolean;
  readonly perItemFeedback: boolean;
}

export interface AssessmentCapabilityResponseDefinition<LocalResponse = unknown> {
  readonly schema: ZodType<LocalResponse, ZodTypeDef, unknown>;
  readonly toContractResponse: (
    response: unknown,
    interaction?: AssessmentInteractionContract,
  ) => AssessmentResponseValue;
  readonly fromContractResponse: (
    response: AssessmentResponseValue,
    interaction?: AssessmentInteractionContract,
  ) => LocalResponse;
  readonly hasResponse: (response: unknown, interaction?: AssessmentInteractionContract) => boolean;
}

export interface AssessmentCapabilityProjectionDefinition {
  readonly projectInteraction: (
    node: JSONContent,
    settings: unknown,
  ) => AssessmentInteractionContract;
  readonly projectAssessment: (node: JSONContent) => AssessmentAnswerKey;
  readonly projectSettings?: (settings: unknown) => Partial<AssessmentTargetSettings>;
  readonly projectLearnerNode: (node: JSONContent) => JSONContent;
}

export interface BlockAssessmentCapabilityDefinition {
  readonly interactionKind: AssessmentInteractionKind;
  readonly experience: AssessmentExperienceDefinition;
  readonly response: AssessmentCapabilityResponseDefinition;
  readonly projection: AssessmentCapabilityProjectionDefinition;
}

export interface BlockLearnerActivityCapabilityDefinition<TData = unknown> {
  readonly activityKind: LearnerActivityKind;
  readonly stateSchema: ZodType<TData, ZodTypeDef, unknown>;
  readonly initialData: () => TData;
  readonly graded: false;
}

export interface BlockCapabilitiesDefinition {
  readonly assessment?: BlockAssessmentCapabilityDefinition;
  readonly learnerActivity?: BlockLearnerActivityCapabilityDefinition;
}

export function defineAssessmentCapability(
  definition: BlockAssessmentCapabilityDefinition,
): BlockAssessmentCapabilityDefinition {
  return definition;
}

export function defineLearnerActivityCapability<TData = unknown>(
  definition: BlockLearnerActivityCapabilityDefinition<TData>,
): BlockLearnerActivityCapabilityDefinition<TData> {
  if (!isInstalledLearnerActivityKind(definition.activityKind)) {
    throw new Error(
      `Unsupported learner activity kind "${String(definition.activityKind)}" in block capability.`,
    );
  }
  if (definition.graded !== false) {
    throw new Error("Learner activity capabilities must declare graded: false.");
  }
  return Object.freeze({ ...definition });
}

export interface BlockDefinitionInput {
  readonly nodeType: string;
  readonly title: string;
  readonly authoringControls?: BlockAuthoringControlsDefinition;
  readonly capabilities?: BlockCapabilitiesDefinition;
  readonly childSettings?: BlockChildSettingsDefinition;
  readonly configuration?: ConfigurationDefinition;
  readonly insert?: BlockInsertDefinition;
  readonly interaction?: BlockInteractionDefinition;
  readonly placeholders?: BlockPlaceholderDefinition;
  readonly boundedPlacement?: BoundedPlacement;
  readonly stagedBoundedHost?: BlockStagedBoundedHostDefinition;
  readonly frame?: BlockFrameDefinition;
  readonly documentTree?: DocumentTreeDefinition;
  readonly control?: ControlDefinition;
}

export interface BlockDefinition extends BlockDefinitionInput {
  readonly attrSchemas?: BlockAttrSchemasDefinition;
  readonly quickMenu?: QuickMenuDefinition;
  readonly settingsSheet?: NodeSettingsSheetDefinition;
}

export function defineBlock(input: BlockDefinitionInput): BlockDefinition {
  if (input.capabilities?.assessment && input.capabilities?.learnerActivity) {
    throw new Error(
      `Block "${input.nodeType}" cannot declare both assessment and learnerActivity capabilities.`,
    );
  }
  if (input.capabilities?.learnerActivity) {
    validateBlockLearnerActivity(input.nodeType, input.capabilities.learnerActivity);
  }

  const { control: controlInput, ...inputWithoutControl } = input;
  const attrSchemas = deriveAttrSchemas(input.configuration);
  const quickMenu = deriveQuickMenuDefinition(input.configuration);
  const settingsSheet = deriveSettingsSheetDefinition(input.configuration);
  const frame = normalizeFrameDefinition(input.frame);
  const insert = normalizeBlockInsertDefinition(input.insert);
  const documentTree = normalizeDocumentTreeDefinition(input.documentTree);
  const control = normalizeControlDefinition(controlInput);

  return Object.freeze({
    ...inputWithoutControl,
    title: normalizeBlockTitle(input.title),
    ...(attrSchemas ? { attrSchemas } : {}),
    ...(quickMenu ? { quickMenu } : {}),
    ...(settingsSheet ? { settingsSheet: { nodeType: input.nodeType, ...settingsSheet } } : {}),
    ...(frame ? { frame } : {}),
    ...(insert ? { insert } : {}),
    ...(documentTree ? { documentTree } : {}),
    ...(control ? { control } : {}),
  });
}

function validateBlockLearnerActivity(
  nodeType: string,
  { activityKind, graded }: { readonly activityKind: string; readonly graded: boolean },
): void {
  if (!isInstalledLearnerActivityKind(activityKind)) {
    throw new Error(
      `Block "${nodeType}" declared unsupported learnerActivity kind "${activityKind}".`,
    );
  }
  if (graded !== false) {
    throw new Error(`Block "${nodeType}" learnerActivity capability must be ungraded.`);
  }
}

export function getBlockAttrSchema(
  definition: BlockDefinition,
  attr: BlockAttrSurface,
): ZodTypeAny | undefined {
  return definition.attrSchemas?.[attr];
}

function deriveAttrSchemas(
  configuration: ConfigurationDefinition | undefined,
): BlockAttrSchemasDefinition | undefined {
  if (!configuration) return undefined;

  return {
    [configuration.attr]: configuration.schema,
  };
}

function normalizeFrameDefinition(
  frame: BlockFrameDefinition | undefined,
): BlockFrameDefinition | undefined {
  if (!frame) return undefined;

  const resizeMode = frame.resizeMode ?? (frame.resizable ? "responsive" : undefined);
  const aspectRatio =
    typeof frame.aspectRatio === "number" &&
    Number.isFinite(frame.aspectRatio) &&
    frame.aspectRatio > 0
      ? frame.aspectRatio
      : frame.aspectRatio === null
        ? null
        : undefined;

  return {
    resizable: frame.resizable,
    ...(resizeMode ? { resizeMode } : {}),
    ...(frame.preserveAspectRatio === undefined
      ? {}
      : { preserveAspectRatio: frame.preserveAspectRatio }),
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
  };
}

function normalizeBlockInsertDefinition(
  insert: BlockInsertDefinition | undefined,
): BlockInsertDefinition | undefined {
  if (!insert) return undefined;

  const keywords = insert.keywords ? Object.freeze([...insert.keywords]) : undefined;
  const variants = insert.variants
    ? Object.freeze(
        insert.variants.map((variant) => {
          const variantKeywords = variant.keywords
            ? Object.freeze([...variant.keywords])
            : undefined;
          return Object.freeze({
            ...variant,
            ...(variantKeywords ? { keywords: variantKeywords } : {}),
          });
        }),
      )
    : undefined;

  return Object.freeze({
    ...insert,
    ...(keywords ? { keywords } : {}),
    ...(variants ? { variants } : {}),
  });
}

function normalizeBlockTitle(title: string): string {
  return typeof title === "string" ? title.trim() : "";
}
