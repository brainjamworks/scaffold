import { McqSettingsSchema } from "@scaffold/contracts";
import { createBlockAuthoringNodeView } from "@/editor/frame/authoring/create-block-authoring-node-view";
import { AssessmentProblemContent } from "@/editor/blocks/assessment/shared/chrome/AssessmentProblemContent";
import type { NodeViewProps } from "@tiptap/react";

import { mcqBlockDefinition } from "./mcq-definition";
import { createMcqNode } from "./node";
import "./mcq.css";

function McqAuthoringView(props: NodeViewProps) {
  const settings = McqSettingsSchema.safeParse(props.node.attrs["settings"] ?? {});
  const choiceLayout = settings.success ? settings.data.choiceLayout : "list";

  return (
    <AssessmentProblemContent
      editable
      blockClass="sc-course-mcq"
      nodeViewProps={props}
      surfaceAttributes={{ "data-mcq-choice-layout": choiceLayout }}
    />
  );
}

export const McqAuthoringExtension = createMcqNode({
  addNodeView: () =>
    createBlockAuthoringNodeView({
      className: "sc-assessment-node-view",
      definition: mcqBlockDefinition,
      view: { component: McqAuthoringView },
    }),
});
