/**
 * Where a surface variant lives, by concern:
 *
 * - `model/templates/` holds variant *definitions* (what a variant persists:
 *   settings schema, fixed children, catalogue entry).
 * - `model/assessment/` holds surface-side assessment *node types* (the
 *   ProseMirror node names a variant's fixed children use).
 * - `variants/<id>/` holds the variant *presentation and binding*
 *   (`authoring.tsx`, `runtime.tsx`, `binding.ts`, `styles.css`).
 *
 * This registry joins the three: it lists every built-in definition, while
 * `authoring/surface-authoring-views.ts` and
 * `runtime/surface-runtime-views.ts` list the matching views and bindings.
 */
import { pageActivitySurfaceDefinition } from "./templates/page-activity";
import { pageDefaultSurfaceDefinition } from "./templates/page-default";
import type {
  ContentIdentityRewrite,
  ContentIdentityRewriteRegistration,
} from "@/document/model/identity/clone-with-new-ids";
import { rewriteDragDropCopiedContent } from "@/editor/blocks/assessment/drag-drop/drag-drop-copy-identity";
import {
  rewriteCategoriseCopiedContent,
  rewriteDropdownCopiedContent,
  rewriteFillBlanksCopiedContent,
  rewriteImageHotspotCopiedContent,
  rewriteMatchingCopiedContent,
  rewriteMcqCopiedContent,
  rewriteMultiselectCopiedContent,
  rewriteSequencingCopiedContent,
} from "@/editor/blocks/assessment/shared/identity/copy-identity";
import { SURFACE_CATEGORISE_QUESTION_NODE_TYPE } from "./assessment/surface-categorise-question-node";
import { SURFACE_DRAG_DROP_QUESTION_NODE_TYPE } from "./assessment/surface-drag-drop-question-node";
import { SURFACE_DROPDOWN_QUESTION_NODE_TYPE } from "./assessment/surface-dropdown-question-node";
import { SURFACE_FILL_BLANKS_QUESTION_NODE_TYPE } from "./assessment/surface-fill-blanks-question-node";
import { SURFACE_IMAGE_HOTSPOT_QUESTION_NODE_TYPE } from "./assessment/surface-image-hotspot-question-node";
import { SURFACE_MATCHING_QUESTION_NODE_TYPE } from "./assessment/surface-matching-question-node";
import { SURFACE_MULTIPLE_CHOICE_QUESTION_NODE_TYPE } from "./assessment/surface-multiple-choice-question-node";
import { SURFACE_MULTISELECT_QUESTION_NODE_TYPE } from "./assessment/surface-multiselect-question-node";
import { SURFACE_SEQUENCING_QUESTION_NODE_TYPE } from "./assessment/surface-sequencing-question-node";
import { slideCategoriseQuestionSurfaceDefinition } from "./templates/assessment/slide-categorise-question";
import { slideDropdownQuestionSurfaceDefinition } from "./templates/assessment/slide-dropdown-question";
import { slideDragDropQuestionSurfaceDefinition } from "./templates/assessment/slide-drag-drop-question";
import { slideFillBlanksQuestionSurfaceDefinition } from "./templates/assessment/slide-fill-blanks-question";
import { slideMatchingQuestionSurfaceDefinition } from "./templates/assessment/slide-matching-question";
import { slideImageHotspotQuestionSurfaceDefinition } from "./templates/assessment/slide-image-hotspot-question";
import { slideMultipleChoiceQuestionSurfaceDefinition } from "./templates/assessment/slide-multiple-choice-question";
import { slideMultiselectQuestionSurfaceDefinition } from "./templates/assessment/slide-multiselect-question";
import { slideQuizSurfaceDefinition } from "./templates/assessment/slide-quiz";
import { slideSequencingQuestionSurfaceDefinition } from "./templates/assessment/slide-sequencing-question";
import { slideCentredStageSurfaceDefinition } from "./templates/slide-centred-stage";
import { slideContentSurfaceDefinition } from "./templates/slide-content";
import { slideCoverSurfaceDefinition } from "./templates/slide-cover";
import { slideDiptychSurfaceDefinition } from "./templates/slide-diptych";
import { slideEditorialSurfaceDefinition } from "./templates/slide-editorial";
import { slideFullBleedImageSurfaceDefinition } from "./templates/slide-full-bleed-image";
import { slideImageBackdropPanelSurfaceDefinition } from "./templates/slide-image-backdrop-panel";
import { slideImageBandSurfaceDefinition } from "./templates/slide-image-band";
import { slideImageContentSplitSurfaceDefinition } from "./templates/slide-image-content-split";
import { slideImageContentStackedSurfaceDefinition } from "./templates/slide-image-content-stacked";
import { slideImageCoverSurfaceDefinition } from "./templates/slide-image-cover";
import { slideModuleCoverSurfaceDefinition } from "./templates/slide-module-cover";
import { slideSideTitleSurfaceDefinition } from "./templates/slide-side-title";
import { slideThreeColumnsSurfaceDefinition } from "./templates/slide-three-columns";
import { slideTriptychSurfaceDefinition } from "./templates/slide-triptych";
import { slideTwoColumnsSurfaceDefinition } from "./templates/slide-two-columns";
import { slideTwoStackedSurfaceDefinition } from "./templates/slide-two-stacked";
import type { SurfaceVariantDefinition } from "./surface-variant-definition";
import { createSurfaceVariantRegistry } from "./surface-variant-registry";

export interface BuiltInSurfaceCapabilityRegistration {
  readonly definition: SurfaceVariantDefinition;
  readonly identityRewrites?: readonly ContentIdentityRewriteRegistration[];
}

function withSurfaceIdentityRewrite(
  definition: SurfaceVariantDefinition,
  nodeType: string,
  rewrite: ContentIdentityRewrite,
): BuiltInSurfaceCapabilityRegistration {
  return Object.freeze({
    definition,
    identityRewrites: Object.freeze([Object.freeze({ nodeType, rewrite })]),
  });
}

export const builtInSurfaceCapabilityRegistrations: readonly BuiltInSurfaceCapabilityRegistration[] =
  Object.freeze([
    { definition: pageDefaultSurfaceDefinition },
    { definition: pageActivitySurfaceDefinition },
    { definition: slideCoverSurfaceDefinition },
    { definition: slideContentSurfaceDefinition },
    { definition: slideTwoColumnsSurfaceDefinition },
    { definition: slideTwoStackedSurfaceDefinition },
    { definition: slideSideTitleSurfaceDefinition },
    { definition: slideThreeColumnsSurfaceDefinition },
    { definition: slideCentredStageSurfaceDefinition },
    { definition: slideEditorialSurfaceDefinition },
    { definition: slideImageContentSplitSurfaceDefinition },
    { definition: slideImageContentStackedSurfaceDefinition },
    { definition: slideFullBleedImageSurfaceDefinition },
    { definition: slideImageBackdropPanelSurfaceDefinition },
    { definition: slideDiptychSurfaceDefinition },
    { definition: slideTriptychSurfaceDefinition },
    { definition: slideImageCoverSurfaceDefinition },
    { definition: slideImageBandSurfaceDefinition },
    { definition: slideModuleCoverSurfaceDefinition },
    withSurfaceIdentityRewrite(
      slideCategoriseQuestionSurfaceDefinition,
      SURFACE_CATEGORISE_QUESTION_NODE_TYPE,
      rewriteCategoriseCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideSequencingQuestionSurfaceDefinition,
      SURFACE_SEQUENCING_QUESTION_NODE_TYPE,
      rewriteSequencingCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideMatchingQuestionSurfaceDefinition,
      SURFACE_MATCHING_QUESTION_NODE_TYPE,
      rewriteMatchingCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideImageHotspotQuestionSurfaceDefinition,
      SURFACE_IMAGE_HOTSPOT_QUESTION_NODE_TYPE,
      rewriteImageHotspotCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideMultipleChoiceQuestionSurfaceDefinition,
      SURFACE_MULTIPLE_CHOICE_QUESTION_NODE_TYPE,
      rewriteMcqCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideMultiselectQuestionSurfaceDefinition,
      SURFACE_MULTISELECT_QUESTION_NODE_TYPE,
      rewriteMultiselectCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideDropdownQuestionSurfaceDefinition,
      SURFACE_DROPDOWN_QUESTION_NODE_TYPE,
      rewriteDropdownCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideDragDropQuestionSurfaceDefinition,
      SURFACE_DRAG_DROP_QUESTION_NODE_TYPE,
      rewriteDragDropCopiedContent,
    ),
    withSurfaceIdentityRewrite(
      slideFillBlanksQuestionSurfaceDefinition,
      SURFACE_FILL_BLANKS_QUESTION_NODE_TYPE,
      rewriteFillBlanksCopiedContent,
    ),
    { definition: slideQuizSurfaceDefinition },
  ]);

export const builtInSurfaceVariantDefinitions: readonly SurfaceVariantDefinition[] = Object.freeze(
  builtInSurfaceCapabilityRegistrations.map(({ definition }) => definition),
);

export const builtInSurfaceIdentityRewriteRegistrations: readonly ContentIdentityRewriteRegistration[] =
  Object.freeze(
    builtInSurfaceCapabilityRegistrations.flatMap(({ identityRewrites }) => identityRewrites ?? []),
  );

export const builtInSurfaceVariantRegistry = createSurfaceVariantRegistry(
  builtInSurfaceVariantDefinitions,
);
