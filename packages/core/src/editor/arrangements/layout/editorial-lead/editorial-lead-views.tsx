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
  createEditorialLeadAuthoringReorderProjection,
  resolveEditorialLeadAuthoringSectionElement,
} from "./editorial-lead-authoring-reorder-projection";
import {
  EditorialLeadSectionSurface,
  EditorialLeadShell,
  readEditorialLeadSectionRole,
} from "./editorial-lead-components";
import { readEditorialLeadOptions } from "./editorial-lead-options";

import "./editorial-lead.css";

export function EditorialLeadLayoutView(props: LayoutComponentProps) {
  const options = readEditorialLeadOptions(props.node.attrs["options"]);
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
    <EditorialLeadShell
      shellRef={shellRef}
      className="sc-course-editorial-lead--authoring"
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
                className="sc-app-editorial-lead-add"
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
      <NodeViewContent className="sc-course-editorial-lead__sections" />
    </EditorialLeadShell>
  );
}

export function EditorialLeadSectionView(props: SectionComponentProps) {
  const sectionId = props.node.attrs["id"];
  const role = readEditorialLeadSectionRole(props.node.attrs["role"]);
  const getPresentationElement = useCallback(
    () =>
      resolveEditorialLeadAuthoringSectionElement(
        resolveSectionPresentationElement({
          editor: props.editor,
          getPos: props.getPos,
        }),
      ),
    [props.editor, props.getPos],
  );
  const reorderProjection = useMemo(
    () => createEditorialLeadAuthoringReorderProjection(getPresentationElement),
    [getPresentationElement],
  );

  return (
    <EditorialLeadSectionSurface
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
              className="sc-app-editorial-lead-handle"
            />
            <SectionActionTrigger
              blockDefinitions={props.blockDefinitions}
              editor={props.editor}
              getPos={props.getPos}
              sectionId={sectionId}
              className="sc-app-editorial-lead-action"
            />
          </>
        ) : null
      }
    >
      <NodeViewContent className="sc-layout-section__content sc-course-editorial-lead__section-content" />
    </EditorialLeadSectionSurface>
  );
}

export function editorialLeadSectionFrame(_props: SectionComponentProps): SectionFrameProps {
  return {
    className: "sc-course-editorial-lead__section",
  };
}
