import { NodeViewContent } from "@tiptap/react";

import type {
  LayoutRuntimeViewProps,
  SectionRuntimeFrameOptions,
  SectionRuntimeViewProps,
} from "../runtime/layout-view-definition";
import { isFlowRevealAppearance } from "../shared/model/flow-appearance";
import {
  IllustratedExplanationSectionSurface,
  IllustratedExplanationShell,
  readIllustratedExplanationSectionRole,
} from "./illustrated-explanation-components";
import { readIllustratedExplanationOptions } from "./illustrated-explanation-options";

import "./illustrated-explanation.css";

export function IllustratedExplanationLayoutRuntimeView(props: LayoutRuntimeViewProps) {
  const options = readIllustratedExplanationOptions(props.node.attrs["options"]);

  return (
    <IllustratedExplanationShell
      options={options}
      revealTarget={isFlowRevealAppearance(options.appearance)}
      sectionCount={props.node.childCount}
    >
      <NodeViewContent className="sc-course-illustrated-explanation__sections" />
    </IllustratedExplanationShell>
  );
}

export function IllustratedExplanationSectionRuntimeView(props: SectionRuntimeViewProps) {
  const role = readIllustratedExplanationSectionRole(props.node.attrs["role"]);

  return (
    <IllustratedExplanationSectionSurface role={role}>
      <NodeViewContent className="sc-layout-section__content sc-course-illustrated-explanation__section-content" />
    </IllustratedExplanationSectionSurface>
  );
}

export function illustratedExplanationRuntimeSectionFrame(
  _props: SectionRuntimeViewProps,
): SectionRuntimeFrameOptions {
  return {
    className: "sc-course-illustrated-explanation__section",
  };
}
