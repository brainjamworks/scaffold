import { Extension, splitExtensions, type Extensions } from "@tiptap/core";

import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

import { CellRuntimeNode, GridRuntimeNode } from "@/editor/arrangements/grid/runtime/grid-nodes";
import { createLayoutRuntimeNodes } from "@/editor/arrangements/layout/runtime/layout-nodes";
import { AssessmentActionsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group-runtime";
import { AssessmentChoicesGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-choices-group-runtime";
import { AssessmentHintRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint-runtime";
import { AssessmentHintsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group-runtime";
import { AssessmentSummaryFeedbackRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback-runtime";
import { SelectableChoiceRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/selectable-choice-runtime";
import { InlineIconRuntimeNode } from "@/editor/rich-text/inline-icon/runtime/InlineIconRuntimeNode";
import { MathInlineRuntimeNode } from "@/editor/rich-text/math/runtime/MathInlineRuntime";
import { createRuntimeRichTextPresentationTargetsExtension } from "@/editor/rich-text/runtime/runtime-rich-text-presentation-targets";
import { VocabularyTermRuntimeNode } from "@/editor/rich-text/vocabulary-term/runtime/VocabularyTermRuntimeNode";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { createCourseDocumentBaseExtensions } from "@/composition/model/create-document-composition";
import { createCourseSectionNode } from "@/document/model/nodes";
import { createLayerNodeView } from "@/editor/layers/layer-node-view";
import { createSurfaceRuntimeNode } from "@/editor/surfaces/runtime/nodes/surface-runtime-node";
import { SurfaceCategoriseQuestionNode } from "@/editor/surfaces/model/assessment/surface-categorise-question-node";
import { SurfaceDropdownQuestionNode } from "@/editor/surfaces/model/assessment/surface-dropdown-question-node";
import { SurfaceDragDropQuestionNode } from "@/editor/surfaces/model/assessment/surface-drag-drop-question-node";
import { SurfaceFillBlanksQuestionNode } from "@/editor/surfaces/model/assessment/surface-fill-blanks-question-node";
import { SurfaceMatchingQuestionNode } from "@/editor/surfaces/model/assessment/surface-matching-question-node";
import { SurfaceImageHotspotQuestionNode } from "@/editor/surfaces/model/assessment/surface-image-hotspot-question-node";
import { SurfaceMultipleChoiceQuestionNode } from "@/editor/surfaces/model/assessment/surface-multiple-choice-question-node";
import { SurfaceMultiselectQuestionNode } from "@/editor/surfaces/model/assessment/surface-multiselect-question-node";
import { SurfaceQuizNode } from "@/editor/surfaces/model/assessment/surface-quiz-node";
import { SurfaceSequencingQuestionNode } from "@/editor/surfaces/model/assessment/surface-sequencing-question-node";
import { StudentGuard } from "@/runtime/guards/student-guard";
import { RuntimeSurfaceVisibility } from "@/runtime/renderer/runtime-surface-visibility";
import {
  createRuntimeSemanticDocumentExtension,
  runtimeInitialLayerNodeViewProjection,
} from "@/runtime/foundation/runtime-semantic-document";
import "@/editor/rich-text/view/text-alignment.css";

import type { ScaffoldRuntimeComposition } from "./scaffold-runtime-composition";

// Match the mounted authoring schema without bringing ID repair and paste hooks into playback.
const RuntimeNodeIdentity = Extension.create({
  name: "uniqueID",
  priority: 10_000,

  addOptions() {
    return {
      attributeName: "id",
      types: "all",
      updateDocument: false,
      generateID: () => createEmbeddedNodeId(),
    };
  },

  addGlobalAttributes() {
    const { nodeExtensions } = splitExtensions(this.extensions);
    return [
      {
        types: nodeExtensions
          .map(({ name }) => name)
          .filter((name) => name !== "doc" && name !== "text"),
        attributes: {
          id: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-id"),
            renderHTML: ({ id }) => (id ? { "data-id": id } : {}),
          },
        },
      },
    ];
  },
});

export function createCourseDocumentRuntimeExtensions({
  composition,
}: {
  composition: ScaffoldRuntimeComposition;
}): Extensions {
  const blockRegistry = composition.capabilities.blocks.registry;
  const surfaceRegistry = composition.capabilities.surfaces.registry;
  const { layoutNode, sectionNode } = createLayoutRuntimeNodes({
    registry: composition.capabilities.layouts.registry,
    runtimeViews: composition.layouts.views,
  });
  const surfaceNode = createSurfaceRuntimeNode({
    registry: surfaceRegistry,
    views: composition.surfaces.views,
  });
  const layerNode = createLayerNodeView({
    blockDefinitions: blockRegistry,
    layoutDefinitions: composition.capabilities.layouts.registry,
    projection: runtimeInitialLayerNodeViewProjection,
  });

  return [
    createScaffoldCapabilitiesStorageExtension(composition.capabilities),
    RuntimeSurfaceVisibility,
    createRuntimeSemanticDocumentExtension(composition.documentTree),
    createRuntimeRichTextPresentationTargetsExtension(),
    SurfaceCategoriseQuestionNode,
    SurfaceSequencingQuestionNode,
    SurfaceMatchingQuestionNode,
    SurfaceImageHotspotQuestionNode,
    SurfaceMultipleChoiceQuestionNode,
    SurfaceMultiselectQuestionNode,
    SurfaceDropdownQuestionNode,
    SurfaceDragDropQuestionNode,
    SurfaceFillBlanksQuestionNode,
    SurfaceQuizNode,
    ...createCourseDocumentBaseExtensions({
      assessmentActionsGroupNode: AssessmentActionsGroupRuntimeNode,
      assessmentChoicesGroupNode: AssessmentChoicesGroupRuntimeNode,
      assessmentHintNode: AssessmentHintRuntimeNode,
      assessmentHintsGroupNode: AssessmentHintsGroupRuntimeNode,
      assessmentSummaryFeedbackNode: AssessmentSummaryFeedbackRuntimeNode,
      cellNode: CellRuntimeNode,
      courseSectionNode: createCourseSectionNode(),
      gridNode: GridRuntimeNode,
      inlineIconNode: InlineIconRuntimeNode,
      layerNode,
      layoutNode,
      mathInlineNode: MathInlineRuntimeNode,
      selectableChoiceNode: SelectableChoiceRuntimeNode,
      resizableBlockNodeTypes: blockRegistry.resizableNodeTypes,
      sectionNode,
      surfaceNode,
      studentGuardExtension: StudentGuard,
      nodeIdentityExtension: RuntimeNodeIdentity,
      vocabularyTermNode: VocabularyTermRuntimeNode,
    }),
    ...composition.blocks.extensions,
  ];
}
