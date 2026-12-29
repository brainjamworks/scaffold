import { isRecord } from "../bridge/protocol";
import { requirePresent } from "./require-present";
import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import {
  createEmbeddedNodeId,
  createScaffoldApplication,
  type ScaffoldApplication,
} from "@scaffold/core/extensions";
import { createScaffoldDocumentContent, type ScaffoldDocumentContent } from "@scaffold/core/format";

interface DocumentNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocumentNode[];
  [key: string]: unknown;
}

/**
 * Mirrors `apps/playground/src/activityFixture.ts` (RIZ-625 A1) for adapter
 * integration testing without importing from `apps/playground`.
 */
export const ACTIVITY_FIXTURE_SURFACE_VARIANT = "page-activity";
export const ACTIVITY_FIXTURE_BLOCK_ACTION_IDS = Object.freeze(["flashcard", "mcq"] as const);

export const ACTIVITY_FIXTURE_IDS = Object.freeze({
  surface: EmbeddedNodeIdSchema.parse("actvsurf0001"),
  flashcard: EmbeddedNodeIdSchema.parse("actvflsh0001"),
  mcq: EmbeddedNodeIdSchema.parse("actvmcqb0001"),
  missingImage: EmbeddedNodeIdSchema.parse("actvimgm0001"),
});

export const ACTIVITY_FIXTURE_SECRET_FEEDBACK = "SECRET_ACTIVITY_MCQ_SUMMARY_FEEDBACK";
export const ACTIVITY_FIXTURE_MISSING_MEDIA_ID = "missing-activity-diagram.png";
export const ACTIVITY_FIXTURE_DELAYED_MEDIA_ID = "delayed-shared-diagram.png";

export interface ActivityCopyFixtureGroup {
  readonly flashcardId: string;
  readonly flashcardCardIds: readonly string[];
  readonly mcqId: string;
  readonly mcqChoiceIds: readonly [string, string];
  readonly mcqCorrectOptionId: string;
  readonly mcqWrongOptionId: string;
  readonly imageId: string;
  readonly secretFeedback: string;
}

export interface MultiCopyActivityFixtureDetails {
  readonly content: ScaffoldDocumentContent;
  readonly copies: readonly [ActivityCopyFixtureGroup, ActivityCopyFixtureGroup];
  readonly mediaId: string;
}

export function createMultiCopyActivityFixtureContent(
  application: ScaffoldApplication = createScaffoldApplication(),
): MultiCopyActivityFixtureDetails {
  const catalog = application.authoring.catalogues.inDocument;
  const flashcardAction = catalog.getById("flashcard");
  const mcqAction = catalog.getById("mcq");
  if (!flashcardAction || !mcqAction) {
    throw new Error("Multi-copy activity fixture requires mounted flashcard and mcq actions.");
  }

  const buildCopy = (
    suffix: "1" | "2",
  ): {
    blocks: DocumentNode[];
    details: ActivityCopyFixtureGroup;
  } => {
    const flashcardBlock = copyDocumentNode(flashcardAction.content());
    const mcqBlock = copyDocumentNode(mcqAction.content());
    const flashcardId = EmbeddedNodeIdSchema.parse(`mcpyflsh000${suffix}`);
    const mcqId = EmbeddedNodeIdSchema.parse(`mcpymcqb000${suffix}`);
    const imageId = EmbeddedNodeIdSchema.parse(`mcpyimgb000${suffix}`);
    const secretFeedback = `${ACTIVITY_FIXTURE_SECRET_FEEDBACK}_COPY_${suffix}`;

    flashcardBlock.attrs = { ...flashcardBlock.attrs, id: flashcardId };
    mcqBlock.attrs = { ...mcqBlock.attrs, id: mcqId };

    const existingSettings = fixtureAttributes(mcqBlock.attrs?.["settings"]);
    const existingAssessment = fixtureAttributes(mcqBlock.attrs?.["assessment"]);
    const correctOptionId =
      typeof existingAssessment["correctOptionId"] === "string"
        ? existingAssessment["correctOptionId"]
        : "";
    mcqBlock.attrs = {
      ...mcqBlock.attrs,
      // Align with native Moodle/XBlock fixtures: showAnswer: false withholds authored summaryFeedback after submission.
      settings: {
        ...existingSettings,
        showAnswer: false,
      },
      assessment: {
        ...existingAssessment,
        correctOptionId,
        feedbackByOptionId: {
          [correctOptionId]: {
            kind: "rich-text",
            document: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: `${secretFeedback}_OPTION` }],
                },
              ],
            },
          },
        },
        summaryFeedback: {
          kind: "rich-text",
          document: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: secretFeedback }],
              },
            ],
          },
        },
      },
    };

    const imageBlock: DocumentNode = {
      type: "image_block",
      attrs: {
        id: imageId,
        data: {
          mode: "managed",
          mediaId: ACTIVITY_FIXTURE_DELAYED_MEDIA_ID,
          alt: `Shared diagram copy ${suffix}`,
        },
      },
    };

    const blocks = [flashcardBlock, mcqBlock, imageBlock];
    for (const block of blocks) assignMissingNodeIds(block);

    const flashcardCardIds = (flashcardBlock.content ?? [])
      .filter((node) => node.type === "flashcard_card")
      .map((card) => (typeof card.attrs?.["id"] === "string" ? card.attrs["id"] : ""));
    const choicesGroup = (mcqBlock.content ?? []).find(
      (node) => node.type === "assessment_choices_group",
    );
    const choiceIds = (choicesGroup?.content ?? [])
      .filter((node) => node.type === "selectable_choice")
      .map((choice) => (typeof choice.attrs?.["id"] === "string" ? choice.attrs["id"] : ""));
    const wrongOptionId = choiceIds.find((id) => id !== correctOptionId);
    if (choiceIds.length < 2 || !wrongOptionId) {
      throw new Error(`Expected two distinct choices for copy ${suffix}.`);
    }

    return {
      blocks,
      details: {
        flashcardId,
        flashcardCardIds,
        mcqId,
        mcqChoiceIds: [requirePresent(choiceIds[0]), requirePresent(choiceIds[1])],
        mcqCorrectOptionId: correctOptionId,
        mcqWrongOptionId: wrongOptionId,
        imageId,
        secretFeedback,
      },
    };
  };

  const copy1 = buildCopy("1");
  const copy2 = buildCopy("2");
  const document = copyDocumentNode(
    createScaffoldDocumentContent({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceId: EmbeddedNodeIdSchema.parse("mcpysurf0001"),
    }),
  );
  const surface = document.content?.[0]?.content?.[0];
  if (!surface || surface.type !== "surface") {
    throw new Error("Expected a page Surface in multi-copy activity fixture.");
  }
  surface.attrs = {
    ...surface.attrs,
    id: EmbeddedNodeIdSchema.parse("mcpysurf0001"),
    variant: ACTIVITY_FIXTURE_SURFACE_VARIANT,
  };
  surface.content = [...copy1.blocks, ...copy2.blocks];
  assignMissingNodeIds(document);

  return {
    content: ScaffoldDocumentContentSchema.parse(document),
    copies: [copy1.details, copy2.details],
    mediaId: ACTIVITY_FIXTURE_DELAYED_MEDIA_ID,
  };
}

export interface ActivityFixtureDetails {
  readonly content: ScaffoldDocumentContent;
  readonly flashcardCardIds: readonly string[];
  readonly mcqChoiceIds: readonly [string, string];
  readonly mcqCorrectOptionId: string;
  readonly mcqWrongOptionId: string;
}

export function createActivityFixtureContent(
  application: ScaffoldApplication = createScaffoldApplication(),
  options: { readonly includeMissingMedia?: boolean } = {},
): ActivityFixtureDetails {
  const catalog = application.authoring.catalogues.inDocument;
  const blocks = ACTIVITY_FIXTURE_BLOCK_ACTION_IDS.map((actionId, index) => {
    const action = catalog.getById(actionId);
    if (!action) {
      throw new Error(`Activity fixture requires mounted catalogue action "${actionId}".`);
    }
    const block = copyDocumentNode(action.content());
    const stableId = index === 0 ? ACTIVITY_FIXTURE_IDS.flashcard : ACTIVITY_FIXTURE_IDS.mcq;
    block.attrs = { ...block.attrs, id: stableId };
    return block;
  });

  const flashcardBlock = requirePresent(blocks[0]);
  const mcqBlock = requirePresent(blocks[1]);
  const existingSettings = fixtureAttributes(mcqBlock.attrs?.["settings"]);
  const existingAssessment = fixtureAttributes(mcqBlock.attrs?.["assessment"]);
  const correctOptionId =
    typeof existingAssessment["correctOptionId"] === "string"
      ? existingAssessment["correctOptionId"]
      : "";
  mcqBlock.attrs = {
    ...mcqBlock.attrs,
    // Align with native Moodle/XBlock fixtures: showAnswer: false withholds authored summaryFeedback after submission.
    settings: {
      ...existingSettings,
      showAnswer: false,
    },
    assessment: {
      ...existingAssessment,
      correctOptionId,
      feedbackByOptionId: {
        [correctOptionId]: {
          kind: "rich-text",
          document: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: `${ACTIVITY_FIXTURE_SECRET_FEEDBACK}_OPTION` }],
              },
            ],
          },
        },
      },
      summaryFeedback: {
        kind: "rich-text",
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: ACTIVITY_FIXTURE_SECRET_FEEDBACK }],
            },
          ],
        },
      },
    },
  };

  if (options.includeMissingMedia) {
    blocks.push({
      type: "image_block",
      attrs: {
        id: ACTIVITY_FIXTURE_IDS.missingImage,
        data: {
          mode: "managed",
          mediaId: ACTIVITY_FIXTURE_MISSING_MEDIA_ID,
          alt: "Activity reference diagram",
        },
      },
    });
  }

  const document = copyDocumentNode(
    createScaffoldDocumentContent({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceId: ACTIVITY_FIXTURE_IDS.surface,
    }),
  );
  const surface = document.content?.[0]?.content?.[0];
  if (!surface || surface.type !== "surface") {
    throw new Error("Expected a page Surface in the Activity fixture.");
  }

  surface.attrs = {
    ...surface.attrs,
    id: ACTIVITY_FIXTURE_IDS.surface,
    variant: ACTIVITY_FIXTURE_SURFACE_VARIANT,
  };
  surface.content = blocks;
  assignMissingNodeIds(document);

  const parsed = ScaffoldDocumentContentSchema.parse(document);
  const flashcardCardIds = (flashcardBlock.content ?? [])
    .filter((node) => node.type === "flashcard_card")
    .map((card) => (typeof card.attrs?.["id"] === "string" ? card.attrs["id"] : ""));
  const choicesGroup = (mcqBlock.content ?? []).find(
    (node) => node.type === "assessment_choices_group",
  );
  const choiceIds = (choicesGroup?.content ?? [])
    .filter((node) => node.type === "selectable_choice")
    .map((choice) => (typeof choice.attrs?.["id"] === "string" ? choice.attrs["id"] : ""));

  if (choiceIds.length < 2 || !choiceIds.includes(correctOptionId)) {
    throw new Error("Expected two selectable choices including the correct option ID.");
  }
  const wrongOptionId = choiceIds.find((id) => id !== correctOptionId);
  if (!wrongOptionId) {
    throw new Error("Expected a distinct wrong option ID.");
  }

  return {
    content: parsed,
    flashcardCardIds,
    mcqChoiceIds: [requirePresent(choiceIds[0]), requirePresent(choiceIds[1])],
    mcqCorrectOptionId: correctOptionId,
    mcqWrongOptionId: wrongOptionId,
  };
}

function assignMissingNodeIds(root: DocumentNode): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      const existingId = node.attrs?.["id"];
      if (!EmbeddedNodeIdSchema.safeParse(existingId).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function copyDocumentNode(value: unknown): DocumentNode {
  if (!isDocumentNode(value)) throw new Error("Expected a catalogue document node.");
  return structuredClone(value);
}

function isDocumentNode(value: unknown): value is DocumentNode {
  if (
    !isRecord(value) ||
    typeof value.type !== "string" ||
    (value.attrs !== undefined && !isRecord(value.attrs))
  ) {
    return false;
  }
  const children = value.content;
  return children === undefined || (Array.isArray(children) && children.every(isDocumentNode));
}

function fixtureAttributes(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Expected assessment fixture attributes.");
  return value;
}
