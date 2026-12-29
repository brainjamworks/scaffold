import { Extension } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import { useMemo } from "react";

import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { resolveRuntimeExposedChildVisualTargetIds } from "@/runtime/presentation/visual/runtime-visual-target-eligibility";
import { useRuntimeExposedChildVisualTargetIds } from "@/runtime/presentation/visual/use-runtime-visual-target-eligibility";
import { AnnotatedFigureDataSchema } from "@scaffold/contracts";

import { AnnotatedFigureRuntimeCanvasNode } from "./annotated-figure-canvas-runtime";
import {
  resolveAnnotatedFigureModel,
  resolveAnnotatedFigureOwnerAtPosition,
  type AnnotatedFigureAnnotationProjection,
} from "./annotated-figure-document-model";
import { annotatedFigureDefinition } from "./annotated-figure-definition";
import {
  resolveAnnotatedFigureRuntimeKey,
  useAnnotatedFigureRuntimeAnchorHandoff,
  useSharedAnnotatedFigureRuntimeSource,
} from "./annotated-figure-runtime-anchor";
import { AnnotatedFigureRuntimeCaptionList } from "./AnnotatedFigureRuntimeCaptionList";
import { createAnnotatedFigureNode } from "./node";
import { AnnotatedFigureLegendNode, createAnnotatedFigureAnnotationNode } from "./slots";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "./content";

import { useAnnotatedFigureOwner } from "./use-annotated-figure-owner";

import "./AnnotatedFigure.css";

const EMPTY_ANNOTATIONS: readonly AnnotatedFigureAnnotationProjection[] = [];

function AnnotatedFigureRuntimeView(props: NodeViewProps) {
  const figureKey = useEditorState({
    editor: props.editor,
    selector: () => {
      const pos = safeGetPos(props.getPos);
      return pos === undefined ? null : resolveAnnotatedFigureRuntimeKey({ node: props.node, pos });
    },
  });
  const parsedData = AnnotatedFigureDataSchema.safeParse(props.node.attrs["data"]);
  const data = parsedData.success ? parsedData.data : emptyAnnotatedFigureData();
  const model = useMemo(
    () => resolveAnnotatedFigureModel({ node: props.node, pos: 0 }),
    [props.node],
  );
  const mediaPort = useMediaPort();
  const source = useSharedAnnotatedFigureRuntimeSource({
    editor: props.editor,
    figureKey: figureKey ?? resolveAnnotatedFigureRuntimeKey(null),
    data,
    mediaPort,
  });
  const hasAnnotations = figureKey !== null && Boolean(model?.annotations.length);
  const captionFallback =
    data.captionDisplay === "popover" && hasAnnotations && !source.hasMountedPins;

  return (
    <NodeViewContent
      className="sc-course-annotated-figure__content"
      data-caption-display={data.captionDisplay}
      data-caption-fallback={captionFallback ? "true" : "false"}
      data-has-annotations={hasAnnotations ? "true" : "false"}
    />
  );
}

function AnnotatedFigureRuntimeLegendView(props: NodeViewProps) {
  const owner = useAnnotatedFigureOwner(props);
  const model = useMemo(() => (owner ? resolveAnnotatedFigureModel(owner) : null), [owner]);
  const data = model?.data ?? emptyAnnotatedFigureData();
  const annotations = model?.annotations ?? EMPTY_ANNOTATIONS;
  const mediaPort = useMediaPort();
  const figureKey = resolveAnnotatedFigureRuntimeKey(owner);
  const source = useSharedAnnotatedFigureRuntimeSource({
    editor: props.editor,
    figureKey,
    data,
    mediaPort,
  });
  const annotationIds = useMemo(
    () => annotations.map((annotation) => annotation.id),
    [annotations],
  );
  const eligibleAnnotationTargetIds = useRuntimeExposedChildVisualTargetIds(
    props.editor,
    (editor) => {
      const currentOwner = resolveAnnotatedFigureOwnerAtPosition(
        editor.state.doc,
        safeGetPos(props.getPos),
      );
      return resolveRuntimeExposedChildVisualTargetIds({
        childIds: annotationIds,
        childNodeType: ANNOTATED_FIGURE_ANNOTATION_NODE,
        editor,
        ...(currentOwner ? { getOwnerPos: () => currentOwner.pos } : {}),
        ownerDefinition: annotatedFigureDefinition,
        ownerNode: currentOwner?.node,
        ownerNodeType: ANNOTATED_FIGURE_NODE,
      });
    },
  );
  const { registerCaptionElement } = useAnnotatedFigureRuntimeAnchorHandoff({
    editor: props.editor,
    figureKey,
    hasMountedPins: source.hasMountedPins,
    annotationIds,
  });
  const captionFallback =
    data.captionDisplay === "popover" && annotations.length > 0 && !source.hasMountedPins;
  const markAnnotationTargets = source.hasMountedPins ? false : eligibleAnnotationTargetIds;
  const visuallyHidden = data.captionDisplay === "popover" && source.hasMountedPins;

  return (
    <NodeViewWrapper
      className="sc-course-annotated-figure__runtime-caption-host"
      data-caption-display={data.captionDisplay}
      data-caption-fallback={captionFallback ? "true" : "false"}
      data-has-annotations={annotations.length > 0 ? "true" : "false"}
      data-slot="annotated-figure-legend"
    >
      <AnnotatedFigureRuntimeCaptionList
        annotations={annotations}
        markAnnotationTargets={markAnnotationTargets}
        onAnnotationElementChange={registerCaptionElement}
        visuallyHidden={visuallyHidden}
      />
    </NodeViewWrapper>
  );
}

const AnnotatedFigureRuntimeLegendNode = AnnotatedFigureLegendNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(AnnotatedFigureRuntimeLegendView);
  },
});

const AnnotatedFigureRuntimeRootNode = createAnnotatedFigureNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-course-annotated-figure",
      definition: annotatedFigureDefinition,
      view: { component: AnnotatedFigureRuntimeView },
    }),
});

export const AnnotatedFigureRuntimeExtension = Extension.create({
  name: "annotated_figure_runtime_bundle",

  addExtensions() {
    return [
      AnnotatedFigureRuntimeCanvasNode,
      createAnnotatedFigureAnnotationNode(),
      AnnotatedFigureRuntimeLegendNode,
      AnnotatedFigureRuntimeRootNode,
    ];
  },
});
