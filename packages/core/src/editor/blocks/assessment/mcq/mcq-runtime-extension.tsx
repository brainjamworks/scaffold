import { McqSettingsSchema } from "@scaffold/contracts";
import { type NodeViewProps } from "@tiptap/react";

import { AssessmentRuntimeProblemContent } from "@/editor/blocks/assessment/shared/runtime/AssessmentRuntimeProblemContent";
import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";

import { mcqBlockDefinition } from "./mcq-definition";
import { createMcqNode } from "./node";
import "./mcq.css";

function McqRuntimeView(props: NodeViewProps) {
  const settings = McqSettingsSchema.safeParse(props.node.attrs["settings"] ?? {});
  const choiceLayout = settings.success ? settings.data.choiceLayout : "list";

  return (
    <AssessmentRuntimeProblemContent
      blockClass="sc-course-mcq"
      definition={mcqBlockDefinition}
      props={props}
      surfaceAttributes={{ "data-mcq-choice-layout": choiceLayout }}
    />
  );
}

export const McqRuntimeExtension = createMcqNode({
  addNodeView: () =>
    createBlockRuntimeNodeView({
      className: "sc-assessment-node-view",
      definition: mcqBlockDefinition,
      view: { component: McqRuntimeView },
    }),
});
