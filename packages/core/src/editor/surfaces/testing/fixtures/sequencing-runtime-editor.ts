import { Editor, type JSONContent } from "@tiptap/core";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { projectSequencingLearnerNode } from "@/editor/assessment/sequencing/assessment";
import { slideSequencingQuestionSurfaceDefinition } from "@/editor/surfaces/model/templates/assessment/slide-sequencing-question";
import { createScaffoldDocumentContent } from "@/format/artifact";

export function createSequencingRuntimeEditor(itemCount = 3) {
  return new Editor({
    editable: false,
    extensions: createCourseDocumentRuntimeExtensions({
      composition: createCoreScaffoldRuntimeComposition(),
    }),
    content: sequencingQuestionDocument(itemCount),
  });
}

function sequencingQuestionDocument(itemCount = 3): JSONContent {
  const surface = slideSequencingQuestionSurfaceDefinition.createSurface({
    surfaceId: EmbeddedNodeIdSchema.parse("surface00001"),
  });
  const question = surface.content?.[0];
  if (!question) throw new Error("Expected Sequencing Question Surface content.");
  const questionContent = question.content ?? [];
  const group = questionContent.find((child) => child.type === "sequencing_items_group");
  const labels = [
    "Establish the shared slide assessment foundation",
    "Separate structural interaction CSS from Course presentation",
    "Verify the complete learner journey in the real slideshow",
  ];
  const sourceItems: JSONContent[] = group?.content ?? [];
  const fallbackItem = sourceItems[0];
  if (!fallbackItem) throw new Error("Expected a Sequencing item template.");
  const itemIds = Array.from(
    { length: itemCount },
    (_, index) => `seqitm_${String(index + 1).padStart(5, "0")}`,
  );
  const labelledItems = itemIds.map((id, index) => ({
    ...(sourceItems[index] ?? fallbackItem),
    attrs: { ...(sourceItems[index] ?? fallbackItem).attrs, id },
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: labels[index] ?? `Sequence step ${index + 1}`,
          },
        ],
      },
    ],
  }));
  const labelledQuestion: JSONContent = {
    ...question,
    attrs: {
      ...question.attrs,
      id: "target000001",
      assessment: { ...question.attrs?.["assessment"], correctOrder: itemIds },
    },
    content: questionContent.map((child) =>
      child.type === "sequencing_items_group" ? { ...child, content: labelledItems } : child,
    ),
  };

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId: "surface00001",
    initialCourseSectionTitle: "Introduction",
  });
  const courseDocument = document.content?.[0];
  const section = courseDocument?.content?.find((child) => child.type === "courseSection");
  if (courseDocument?.type !== "courseDocument" || !section) {
    throw new Error("Expected a Slideshow document fixture.");
  }

  courseDocument.content = [
    section,
    {
      ...surface,
      content: [projectSequencingLearnerNode(labelledQuestion)],
    },
  ];
  return document;
}
