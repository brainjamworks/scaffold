import { describe, expect, it } from "vite-plus/test";

import { projectAssessmentDocument } from "@scaffold/core/agent-host";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import { createScaffoldArtifact } from "@scaffold/core/format";

// The Core unit config aliases the Contracts package name to source.
import {
  AssessmentTargetContractSchema,
  ScaffoldDocumentContentSchema,
} from "../../../contracts/dist/index.mjs";

describe("packaged learner projection", () => {
  it("keeps the authored cloze answer and feedback in their owning outputs", () => {
    const answer = "synthetic-cloze-answer";
    const feedbackText = "synthetic-grading-feedback";
    const editorText = "synthetic-editor-feedback-draft";
    const authorNote = "synthetic-author-review-note";
    const artifact = createScaffoldArtifact({
      id: "synthetic-cloze-artifact",
      title: "Synthetic cloze",
      mode: "page",
    });
    const savedDraft = { artifact, authorMetadata: { reviewNote: authorNote } };
    const surface = artifact.content.content?.[0]?.content?.[0];
    if (surface?.type !== "surface") throw new Error("Expected the packaged Page Surface");

    const feedback = {
      kind: "rich-text",
      document: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: feedbackText }] }],
      },
    };
    const publicSettings = {
      feedbackMode: "on_submit",
      isGraded: true,
      showAnswer: false,
      points: 2,
      maxAttempts: 3,
      legend: "Complete the example",
    };
    const body = {
      type: "fill_blanks_body",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Enter the example term: " },
            { type: "fill_blank", attrs: { id: "blank0000001", placeholder: "term" } },
          ],
        },
      ],
    };
    const questionContent = [
      { type: "assessment_title", content: [{ type: "paragraph" }] },
      { type: "assessment_instructions", content: [{ type: "paragraph" }] },
      { type: "assessment_prompt", content: [{ type: "paragraph" }] },
      body,
    ];
    const publicBlock = {
      type: "fill_blanks",
      attrs: { id: "fill00000001", settings: publicSettings },
      content: [
        ...questionContent,
        {
          type: "assessment_actions_group",
          content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
        },
      ],
    };
    surface.content = [
      {
        ...publicBlock,
        attrs: {
          ...publicBlock.attrs,
          assessment: {
            blanksById: {
              blank0000001: {
                acceptedAnswers: [answer],
                feedback,
                caseSensitive: false,
                trimWhitespace: true,
              },
            },
            summaryFeedback: null,
          },
        },
        content: [
          ...questionContent,
          {
            type: "assessment_actions_group",
            content: [
              { type: "assessment_hints_group" },
              {
                type: "assessment_summary_feedback",
                content: [{ type: "paragraph", content: [{ type: "text", text: editorText }] }],
              },
            ],
          },
        ],
      },
    ];
    const originalDraft = structuredClone(savedDraft);

    const { capabilities } = createScaffoldApplication();
    const { learnerDocument, targets, groups, warnings } = projectAssessmentDocument(
      { status: "supported", canonicalDocument: artifact.content },
      capabilities.blocks.registry,
      capabilities.surfaces.registry,
    );
    const expectedDocument = structuredClone(artifact.content);
    const expectedSurface = expectedDocument.content?.[0]?.content?.[0];
    if (!expectedSurface) throw new Error("Expected the copied Page Surface");
    expectedSurface.content = [publicBlock];

    expect(learnerDocument).toEqual(expectedDocument);
    expect(ScaffoldDocumentContentSchema.parse(learnerDocument)).toEqual(expectedDocument);
    const learnerJson = JSON.stringify(learnerDocument);
    for (const privateValue of [answer, feedbackText, editorText, authorNote]) {
      expect(learnerJson).not.toContain(privateValue);
    }
    expect(targets).toEqual([
      {
        schemaVersion: 2,
        targetId: "fill00000001",
        blockType: "fill_blanks",
        blockId: "fill00000001",
        interaction: { kind: "fill-blanks", blanks: [{ id: "blank0000001", label: "term" }] },
        assessment: {
          kind: "fill-blanks",
          blanks: [
            {
              blankId: "blank0000001",
              acceptedAnswers: [answer],
              caseSensitive: false,
              trimWhitespace: true,
            },
          ],
          feedbackByBlankId: { blank0000001: feedback },
          summaryFeedback: null,
        },
        settings: publicSettings,
      },
    ]);
    expect(targets.map((target) => AssessmentTargetContractSchema.parse(target))).toEqual(targets);
    expect(groups).toEqual([]);
    expect(warnings).toEqual([]);
    expect(savedDraft).toEqual(originalDraft);
  });
});
