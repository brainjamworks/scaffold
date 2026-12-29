// @vitest-environment happy-dom

import { requirePresent } from "./test-support/require-present";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  PresentationConfigurationV1Schema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
} from "@scaffold/contracts";
import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import {
  createScaffoldDocumentContent,
  readCourseDocumentAttrs,
  ScaffoldDocumentContentSchema,
  type ScaffoldDocumentContent,
} from "@scaffold/core/format";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type LearnerPublicationPayload,
  type ScaffoldAuthoringEntryHostServices,
} from "@scaffold/core/ports";
import { createCoreScaffoldRuntimeComposition, ScaffoldLearnerApp } from "@scaffold/core/runtime";

const FIXTURE_IDS = Object.freeze({
  courseSection: "v5section001",
  surface: "v5surface001",
  slideTitle: "v5slidetit01",
  primaryRegion: "v5regionpr01",
  secondaryRegion: "v5regionse01",
  activePrimaryLayer: "v5layeract01",
  inactivePrimaryLayer: "v5layerhid01",
  activeSecondaryLayer: "v5layersec01",
  inactiveSecondaryLayer: "v5layersec02",
  layerSwitch: "v5switch0001",
  nestedGrid: "v5gridhid001",
  nestedCellOne: "v5cellhid001",
  nestedCellTwo: "v5cellhid002",
  nestedCellOneLayer: "v5laycel0001",
  nestedCellTwoLayer: "v5laycel0002",
  activeImage: "v5imgact0001",
  inactiveImage: "v5imghid0001",
  activeChecklist: "v5chkact0001",
  activeChecklistItem: "v5chkitm0001",
  inactiveChecklist: "v5chkhid0001",
  inactiveChecklistItem: "v5chkitm0002",
  inactiveFlashcard: "v5flshid0001",
  inactiveFlashcardCard: "v5flscrd0001",
  activeMcq: "v5mcqact0001",
  activeMcqChoiceA: "v5optact0001",
  activeMcqChoiceB: "v5optact0002",
  inactiveMcq: "v5mcqhid0001",
  inactiveMcqChoiceA: "v5opthid0001",
  inactiveMcqChoiceB: "v5opthid0002",
});

const FIXTURE_MEDIA = Object.freeze({
  narration: "v5-narration-audio.mp3",
  activeLayerImage: "v5-active-layer-image.png",
  inactiveLayerImage: "v5-inactive-layer-image.png",
});

const ACTIVE_MCQ_SECRET_FEEDBACK = "SECRET_ACTIVE_LAYER_SUMMARY_FEEDBACK";
const INACTIVE_MCQ_SECRET_FEEDBACK = "SECRET_INACTIVE_LAYER_SUMMARY_FEEDBACK";

function createMcqNode(input: {
  readonly id: string;
  readonly prompt: string;
  readonly choiceAId: string;
  readonly choiceBId: string;
  readonly correctOptionId: string;
  readonly secretSummaryFeedback: string;
  readonly hints: readonly string[];
  readonly prefix: string;
}) {
  return {
    type: "mcq",
    attrs: {
      id: input.id,
      assessment: {
        correctOptionId: input.correctOptionId,
        feedbackByOptionId: {
          [input.correctOptionId]: {
            kind: "rich-text",
            document: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: `${input.secretSummaryFeedback}_OPTION` }],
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
                content: [{ type: "text", text: input.secretSummaryFeedback }],
              },
            ],
          },
        },
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 2,
        maxAttempts: 2,
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: `${input.prefix}titl01` },
        content: [
          {
            type: "paragraph",
            attrs: { id: `${input.prefix}titp01` },
            content: [{ type: "text", text: "Layer MCQ" }],
          },
        ],
      },
      {
        type: "assessment_instructions",
        attrs: { id: `${input.prefix}inst01` },
        content: [
          {
            type: "paragraph",
            attrs: { id: `${input.prefix}insp01` },
            content: [{ type: "text", text: "Choose one option" }],
          },
        ],
      },
      {
        type: "assessment_prompt",
        attrs: { id: `${input.prefix}prmt01` },
        content: [
          {
            type: "paragraph",
            attrs: { id: `${input.prefix}prmp01` },
            content: [{ type: "text", text: input.prompt }],
          },
        ],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: `${input.prefix}chcg01` },
        content: [
          {
            type: "selectable_choice",
            attrs: { id: input.choiceAId },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: `${input.prefix}chba01` },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: `${input.prefix}chpa01` },
                    content: [{ type: "text", text: "Choice A" }],
                  },
                ],
              },
            ],
          },
          {
            type: "selectable_choice",
            attrs: { id: input.choiceBId },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: `${input.prefix}chbb01` },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: `${input.prefix}chpb01` },
                    content: [{ type: "text", text: "Choice B" }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "assessment_actions_group",
        attrs: { id: `${input.prefix}actg01` },
        content: [
          {
            type: "assessment_hints_group",
            attrs: { id: `${input.prefix}hntg01` },
            content: input.hints.map((hint, index) => ({
              type: "assessment_hint",
              attrs: { id: `${input.prefix}hnt00${index + 1}` },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: `${input.prefix}hnp00${index + 1}` },
                  content: [{ type: "text", text: hint }],
                },
              ],
            })),
          },
          {
            type: "assessment_summary_feedback",
            attrs: { id: `${input.prefix}sfbk01` },
          },
        ],
      },
    ],
  };
}

function createRealV5LayerBearingDocument(): ScaffoldDocumentContent {
  const baseSlideshow = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Layers section",
    surfaceId: FIXTURE_IDS.surface,
  });
  const baseAttrs = baseSlideshow.content?.[0]?.attrs;
  if (!baseAttrs) throw new Error("Expected default slideshow document attrs");

  const presentation = PresentationConfigurationV1Schema.parse({
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: FIXTURE_IDS.surface,
        durationMs: 6000,
        narration: {
          source: {
            mode: "managed",
            mediaId: FIXTURE_MEDIA.narration,
          },
        },
        layerTracks: [
          {
            ownerId: FIXTURE_IDS.primaryRegion,
            initialLayerId: FIXTURE_IDS.activePrimaryLayer,
            switches: [
              {
                id: FIXTURE_IDS.layerSwitch,
                atMs: 3000,
                layerId: FIXTURE_IDS.inactivePrimaryLayer,
              },
            ],
          },
        ],
        actions: [],
      },
    ],
  });

  return ScaffoldDocumentContentSchema.parse({
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          ...baseAttrs,
          schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
          presentation,
        },
        content: [
          {
            type: "courseSection",
            attrs: {
              id: FIXTURE_IDS.courseSection,
              title: "Layers section",
            },
          },
          {
            type: "surface",
            attrs: {
              id: FIXTURE_IDS.surface,
              variant: "slide-two-columns",
              settings: {
                verticalPosition: "top",
                header: { enabled: false },
                footer: { enabled: false },
                slideTitle: { enabled: true },
                orientation: "default",
                proportion: "equal",
              },
            },
            content: [
              {
                type: "slide_title",
                attrs: { id: FIXTURE_IDS.slideTitle },
                content: [{ type: "text", text: "V5 Layer Fixture" }],
              },
              {
                type: "region",
                attrs: { id: FIXTURE_IDS.primaryRegion, role: "primary" },
                content: [
                  {
                    type: "layer",
                    attrs: { id: FIXTURE_IDS.activePrimaryLayer },
                    content: [
                      {
                        type: "image_block",
                        attrs: {
                          id: FIXTURE_IDS.activeImage,
                          data: {
                            mode: "managed",
                            mediaId: FIXTURE_MEDIA.activeLayerImage,
                            alt: "Active layer image",
                          },
                        },
                      },
                      {
                        type: "checklist",
                        attrs: {
                          id: FIXTURE_IDS.activeChecklist,
                          data: { type: "checklist", showProgress: true, showReset: true },
                        },
                        content: [
                          {
                            type: "checklist_item",
                            attrs: { id: FIXTURE_IDS.activeChecklistItem },
                            content: [
                              {
                                type: "paragraph",
                                attrs: { id: "v5chkp000001" },
                                content: [{ type: "text", text: "Active checklist item" }],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: "layer",
                    attrs: { id: FIXTURE_IDS.inactivePrimaryLayer },
                    content: [
                      {
                        type: "grid",
                        attrs: { id: FIXTURE_IDS.nestedGrid, columnWidths: [1, 1] },
                        content: [
                          {
                            type: "cell",
                            attrs: { id: FIXTURE_IDS.nestedCellOne, verticalPosition: "top" },
                            content: [
                              {
                                type: "layer",
                                attrs: { id: FIXTURE_IDS.nestedCellOneLayer },
                                content: [
                                  createMcqNode({
                                    id: FIXTURE_IDS.inactiveMcq,
                                    prompt: "Inactive layer nested question",
                                    choiceAId: FIXTURE_IDS.inactiveMcqChoiceA,
                                    choiceBId: FIXTURE_IDS.inactiveMcqChoiceB,
                                    correctOptionId: FIXTURE_IDS.inactiveMcqChoiceB,
                                    secretSummaryFeedback: INACTIVE_MCQ_SECRET_FEEDBACK,
                                    hints: ["Inactive hint 1", "Inactive hint 2"],
                                    prefix: "v5inmc",
                                  }),
                                ],
                              },
                            ],
                          },
                          {
                            type: "cell",
                            attrs: { id: FIXTURE_IDS.nestedCellTwo, verticalPosition: "top" },
                            content: [
                              {
                                type: "layer",
                                attrs: { id: FIXTURE_IDS.nestedCellTwoLayer },
                                content: [
                                  {
                                    type: "image_block",
                                    attrs: {
                                      id: FIXTURE_IDS.inactiveImage,
                                      data: {
                                        mode: "managed",
                                        mediaId: FIXTURE_MEDIA.inactiveLayerImage,
                                        alt: "Inactive layer image",
                                      },
                                    },
                                  },
                                  {
                                    type: "checklist",
                                    attrs: {
                                      id: FIXTURE_IDS.inactiveChecklist,
                                      data: {
                                        type: "checklist",
                                        showProgress: true,
                                        showReset: true,
                                      },
                                    },
                                    content: [
                                      {
                                        type: "checklist_item",
                                        attrs: { id: FIXTURE_IDS.inactiveChecklistItem },
                                        content: [
                                          {
                                            type: "paragraph",
                                            attrs: { id: "v5chkp000002" },
                                            content: [
                                              { type: "text", text: "Inactive checklist item" },
                                            ],
                                          },
                                        ],
                                      },
                                    ],
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              {
                type: "region",
                attrs: { id: FIXTURE_IDS.secondaryRegion, role: "secondary" },
                content: [
                  {
                    type: "layer",
                    attrs: { id: FIXTURE_IDS.activeSecondaryLayer },
                    content: [
                      createMcqNode({
                        id: FIXTURE_IDS.activeMcq,
                        prompt: "Active layer question",
                        choiceAId: FIXTURE_IDS.activeMcqChoiceA,
                        choiceBId: FIXTURE_IDS.activeMcqChoiceB,
                        correctOptionId: FIXTURE_IDS.activeMcqChoiceA,
                        secretSummaryFeedback: ACTIVE_MCQ_SECRET_FEEDBACK,
                        hints: ["Active hint 1"],
                        prefix: "v5acmc",
                      }),
                    ],
                  },
                  {
                    type: "layer",
                    attrs: { id: FIXTURE_IDS.inactiveSecondaryLayer },
                    content: [
                      {
                        type: "flashcard",
                        attrs: {
                          id: FIXTURE_IDS.inactiveFlashcard,
                          data: { type: "flashcard", shuffle: false },
                        },
                        content: [
                          {
                            type: "flashcard_card",
                            attrs: { id: FIXTURE_IDS.inactiveFlashcardCard },
                            content: [
                              {
                                type: "flashcard_card_front",
                                attrs: { id: "v5flsf000001" },
                                content: [
                                  {
                                    type: "paragraph",
                                    attrs: { id: "v5flsp000001" },
                                    content: [{ type: "text", text: "Inactive card front" }],
                                  },
                                ],
                              },
                              {
                                type: "flashcard_card_back",
                                attrs: { id: "v5flsb000001" },
                                content: [
                                  {
                                    type: "paragraph",
                                    attrs: { id: "v5flsp000002" },
                                    content: [{ type: "text", text: "Inactive card back" }],
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
}

describe("Moodle v5 Layer document parity", () => {
  it("matches Contracts SCAFFOLD_DOCUMENT_FORMAT_VERSION with strict alpha rejection", async () => {
    const contentService = await readFile(
      resolve(process.cwd(), "scaffold/classes/local/content_service.php"),
      "utf8",
    );

    const versionMatch = contentService.match(
      /private const SCAFFOLD_DOCUMENT_FORMAT_VERSION = (\d+);/,
    );
    expect(versionMatch?.[1]).toBe(String(SCAFFOLD_DOCUMENT_FORMAT_VERSION));
    expect(contentService).toContain("if ($version !== self::SCAFFOLD_DOCUMENT_FORMAT_VERSION)");
    expect(contentService).not.toMatch(
      /if \(\$version < self::SCAFFOLD_DOCUMENT_FORMAT_VERSION\)\s*\{\s*return \['status' => 'supported'/,
    );
  });

  it("publishes and renders a real v5 Layer-bearing document with nested graded blocks and inactive Layers", async () => {
    const user = userEvent.setup();
    const document = createRealV5LayerBearingDocument();
    expect(readCourseDocumentAttrs(document)?.schemaVersion).toBe(SCAFFOLD_DOCUMENT_FORMAT_VERSION);

    const publishedPayloads: LearnerPublicationPayload[] = [];
    const services: ScaffoldAuthoringEntryHostServices = {
      artifactPersistence: {
        saveArtifact: vi.fn(async () =>
          artifactSaveSucceeded({
            artifactRevision: "rev-v5-1",
          }),
        ),
      },
      learnerPublication: {
        getStatus: vi.fn(async () =>
          learnerPublicationStatusSucceeded({
            currentArtifactRevision: "rev-v5-1",
            publishedArtifactRevision: null,
            publishedAt: null,
          }),
        ),
        publish: vi.fn(async (payload: LearnerPublicationPayload) => {
          publishedPayloads.push(payload);
          return learnerPublishSucceeded({
            currentArtifactRevision: payload.sourceArtifactRevision,
            publishedArtifactRevision: payload.sourceArtifactRevision,
            publishedAt: "2026-10-05T12:00:00Z",
          });
        }),
      },
      artifactCreation: {
        createArtifactMetadata: vi.fn(async () => ({
          id: "moodle-cm-42",
          title: "V6 Layer Lesson",
        })),
      },
      media: {
        resolve: vi.fn(async (mediaId: string) => `https://moodle.example/media/${mediaId}`),
        list: vi.fn(async () => []),
        upload: vi.fn(async () => {
          throw new Error("unused");
        }),
      },
    };

    const application = createScaffoldApplication();
    const view = render(
      <ScaffoldAuthoringEntry
        application={application}
        artifact={{
          id: "moodle-cm-42",
          title: "V6 Layer Lesson",
          mode: "slideshow",
          content: document,
        }}
        services={services}
      />,
    );

    const publishButton = await screen.findByRole("button", { name: /^Publish$/i });
    await waitFor(() => expect(publishButton).not.toBeDisabled());
    await user.click(publishButton);

    await waitFor(() => expect(publishedPayloads).toHaveLength(1));
    const published = requirePresent(publishedPayloads[0]);
    const serializedLearnerContent = JSON.stringify(published.learnerContent);

    expect(readCourseDocumentAttrs(published.learnerContent)?.schemaVersion).toBe(
      SCAFFOLD_DOCUMENT_FORMAT_VERSION,
    );
    expect(serializedLearnerContent).not.toContain(ACTIVE_MCQ_SECRET_FEEDBACK);
    expect(serializedLearnerContent).not.toContain(INACTIVE_MCQ_SECRET_FEEDBACK);
    expect(serializedLearnerContent).not.toContain("correctOptionId");

    expect(serializedLearnerContent).toContain(FIXTURE_IDS.activePrimaryLayer);
    expect(serializedLearnerContent).toContain(FIXTURE_IDS.inactivePrimaryLayer);
    expect(serializedLearnerContent).toContain(FIXTURE_IDS.nestedCellOneLayer);
    expect(serializedLearnerContent).toContain(FIXTURE_MEDIA.narration);
    expect(serializedLearnerContent).toContain(FIXTURE_MEDIA.activeLayerImage);
    expect(serializedLearnerContent).toContain(FIXTURE_MEDIA.inactiveLayerImage);
    expect(serializedLearnerContent).toContain(FIXTURE_IDS.activeChecklist);
    expect(serializedLearnerContent).toContain(FIXTURE_IDS.inactiveChecklist);
    expect(serializedLearnerContent).toContain(FIXTURE_IDS.inactiveFlashcard);

    expect(published.assessmentTargets.map((target) => target.targetId)).toEqual(
      expect.arrayContaining([FIXTURE_IDS.activeMcq, FIXTURE_IDS.inactiveMcq]),
    );
    expect(published.assessmentTargets).toHaveLength(2);
    const inactiveTarget = published.assessmentTargets.find(
      (target) => target.targetId === FIXTURE_IDS.inactiveMcq,
    );
    expect(inactiveTarget?.assessment).toMatchObject({
      kind: "single-select",
      correctOptionId: FIXTURE_IDS.inactiveMcqChoiceB,
    });

    view.unmount();

    const runtimeComposition = createCoreScaffoldRuntimeComposition();
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={{
          artifactId: "moodle-cm-42",
          title: "V6 Layer Lesson",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: published.learnerContent,
          },
          initialLearnerState: {},
        }}
        services={{
          media: {
            resolve: vi.fn(async (mediaId: string) => `https://moodle.example/media/${mediaId}`),
            upload: vi.fn(async () => {
              throw new Error("unused");
            }),
          },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId("scaffold-runtime-unavailable")).toBeNull();
    });
  });
});
