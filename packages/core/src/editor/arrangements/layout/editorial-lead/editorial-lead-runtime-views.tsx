import { NodeViewContent } from "@tiptap/react";

import type {
  LayoutRuntimeViewProps,
  SectionRuntimeFrameOptions,
  SectionRuntimeViewProps,
} from "../runtime/layout-view-definition";
import { isFlowRevealAppearance } from "../shared/model/flow-appearance";
import {
  EditorialLeadSectionSurface,
  EditorialLeadShell,
  readEditorialLeadSectionRole,
} from "./editorial-lead-components";
import { readEditorialLeadOptions } from "./editorial-lead-options";

import "./editorial-lead.css";

export function EditorialLeadLayoutRuntimeView(props: LayoutRuntimeViewProps) {
  const options = readEditorialLeadOptions(props.node.attrs["options"]);

  return (
    <EditorialLeadShell
      options={options}
      revealTarget={isFlowRevealAppearance(options.appearance)}
      sectionCount={props.node.childCount}
    >
      <NodeViewContent className="sc-course-editorial-lead__sections" />
    </EditorialLeadShell>
  );
}

export function EditorialLeadSectionRuntimeView(props: SectionRuntimeViewProps) {
  const role = readEditorialLeadSectionRole(props.node.attrs["role"]);

  return (
    <EditorialLeadSectionSurface role={role}>
      <NodeViewContent className="sc-layout-section__content sc-course-editorial-lead__section-content" />
    </EditorialLeadSectionSurface>
  );
}

export function editorialLeadRuntimeSectionFrame(
  _props: SectionRuntimeViewProps,
): SectionRuntimeFrameOptions {
  return {
    className: "sc-course-editorial-lead__section",
  };
}
