import { NodeViewContent } from "@tiptap/react";
import { useCallback, useMemo, useRef } from "react";

import { FlowAppearancePreviewButton } from "../authoring/FlowAppearancePreviewButton";
import { useFlowAppearancePreview } from "../authoring/flow-appearance-preview";
import {
  LayoutAddGhost,
  resolveSectionPresentationElement,
  SectionActionTrigger,
  SectionMovementHandle,
} from "../authoring/layout-chrome";
import type {
  LayoutComponentProps,
  SectionComponentProps,
  SectionFrameProps,
} from "../authoring/layout-view-definition";
import { isFlowRevealAppearance } from "../shared/model/flow-appearance";
import {
  createIllustratedExplanationAuthoringReorderProjection,
  resolveIllustratedExplanationAuthoringSectionElement,
} from "./illustrated-explanation-authoring-reorder-projection";
import {
  IllustratedExplanationSectionSurface,
  IllustratedExplanationShell,
  readIllustratedExplanationSectionRole,
} from "./illustrated-explanation-components";
import { readIllustratedExplanationOptions } from "./illustrated-explanation-options";

import "./illustrated-explanation.css";

export function IllustratedExplanationLayoutView(props: LayoutComponentProps) {
  const options = readIllustratedExplanationOptions(props.node.attrs["options"]);
  const addLabel = props.definition?.section?.addLabel ?? "Add section";
  const layoutId =
    typeof props.node.attrs["id"] === "string" && props.node.attrs["id"].length > 0
      ? props.node.attrs["id"]
      : null;
  const shellRef = useRef<HTMLDivElement | null>(null);
  const { isPreviewing, prefersReducedMotion, previewState, reducedMotionNotice, triggerPreview } =
    useFlowAppearancePreview({
      editorRoot: props.editor.view.dom,
      appearance: options.appearance,
      containerRef: shellRef,
      layoutId,
    });
  const showAddGhost = Boolean(props.editable && props.definition?.section);
  const showPreviewAction = Boolean(props.editable && isFlowRevealAppearance(options.appearance));

  return (
    <IllustratedExplanationShell
      shellRef={shellRef}
      className="sc-course-illustrated-explanation--authoring"
      options={options}
      previewState={previewState}
      sectionCount={props.node.childCount}
      footer={
        showAddGhost || showPreviewAction ? (
          <>
            {showAddGhost ? (
              <LayoutAddGhost
                editor={props.editor}
                getPos={props.getPos}
                label={addLabel}
                layoutId={props.node.attrs["id"]}
                presentation="inline"
                className="sc-app-illustrated-explanation-add"
              />
            ) : null}
            {showPreviewAction ? (
              <FlowAppearancePreviewButton
                isPreviewing={isPreviewing}
                prefersReducedMotion={prefersReducedMotion}
                reducedMotionNotice={reducedMotionNotice}
                onPreview={triggerPreview}
              />
            ) : null}
          </>
        ) : null
      }
    >
      <NodeViewContent className="sc-course-illustrated-explanation__sections" />
    </IllustratedExplanationShell>
  );
}

export function IllustratedExplanationSectionView(props: SectionComponentProps) {
  const sectionId = props.node.attrs["id"];
  const role = readIllustratedExplanationSectionRole(props.node.attrs["role"]);
  const getPresentationElement = useCallback(
    () =>
      resolveIllustratedExplanationAuthoringSectionElement(
        resolveSectionPresentationElement({
          editor: props.editor,
          getPos: props.getPos,
        }),
      ),
    [props.editor, props.getPos],
  );
  const reorderProjection = useMemo(
    () => createIllustratedExplanationAuthoringReorderProjection(getPresentationElement),
    [getPresentationElement],
  );

  return (
    <IllustratedExplanationSectionSurface
      role={role}
      controls={
        props.editable ? (
          <>
            <SectionMovementHandle
              axis="vertical"
              editor={props.editor}
              getPresentationElement={getPresentationElement}
              getPos={props.getPos}
              projection={reorderProjection}
              sectionId={sectionId}
              className="sc-app-illustrated-explanation-handle"
            />
            <SectionActionTrigger
              blockDefinitions={props.blockDefinitions}
              editor={props.editor}
              getPos={props.getPos}
              sectionId={sectionId}
              className="sc-app-illustrated-explanation-action"
            />
          </>
        ) : null
      }
    >
      <NodeViewContent className="sc-layout-section__content sc-course-illustrated-explanation__section-content" />
    </IllustratedExplanationSectionSurface>
  );
}

export function illustratedExplanationSectionFrame(
  _props: SectionComponentProps,
): SectionFrameProps {
  return {
    className: "sc-course-illustrated-explanation__section",
  };
}
