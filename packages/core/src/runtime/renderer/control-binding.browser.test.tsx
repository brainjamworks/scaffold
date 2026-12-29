import { requirePresent } from "../foundation/testing/require-present";
import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { render as renderBrowserReact } from "vitest-browser-react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import {
  getControlBindingRegistryForEditor,
  getControlCapabilityCatalogueForEditor,
  type ControlEvent,
} from "@/document/control-binding";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "@/editor/blocks/figure-composition/annotated-figure/content";
import {
  GALLERY_ITEM_NODE,
  GALLERY_NODE,
  emptyGalleryData,
  emptyGalleryItemData,
} from "@/editor/blocks/figure-composition/gallery/content";
import {
  TEXT_WRAP_IMAGE_BODY_NODE,
  TEXT_WRAP_IMAGE_NODE,
  emptyTextWrapImageData,
} from "@/editor/blocks/figure-composition/text-wrap-image/content";
import {
  FLASHCARD_CARD_BACK_NODE,
  FLASHCARD_CARD_FRONT_NODE,
  FLASHCARD_CARD_NODE,
  FLASHCARD_NODE,
  emptyFlashcardData,
} from "@/editor/blocks/presentation/flashcard/content";
import { emptyMarginaliaData } from "@/editor/blocks/presentation/marginalia/content";
import {
  TIMELINE_ITEM_NODE,
  TIMELINE_NODE,
  emptyTimelineData,
} from "@/editor/blocks/presentation/timeline/content";
import { emptyResourceLinkData } from "@/editor/blocks/resources/resource-link/content";
import {
  CHECKLIST_ITEM_NODE,
  CHECKLIST_NODE,
  checklistItemContent,
  emptyChecklistData,
} from "@/editor/blocks/structured-content/checklist/content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  checkRuntimeDocumentReadiness,
  CourseDocumentRuntimeRenderer,
} from "./CourseDocumentRuntimeRenderer";

const runtimeComposition = createCoreScaffoldRuntimeComposition();
const SURFACE_ID = id("surfaceCtrl1");
const LAYOUT_ID = id("layoutCtrl01");
const FIRST_SECTION_ID = id("sectionCtl01");
const SECOND_SECTION_ID = id("sectionCtl02");
const FIXTURE_IMAGE_SVG =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">' +
      '<rect width="320" height="180" fill="#1d4ed8"/>' +
      "</svg>",
  );

afterEach(() => {
  document.body.replaceChildren();
});

describe("mounted runtime Control Binding", () => {
  it("uses one Tabs target and owner identity from catalogue through command execution", async () => {
    const editor: { current: TiptapEditor | null } = { current: null };
    const initialContent = runtimeTabsDocument();
    const readiness = checkRuntimeDocumentReadiness(initialContent, runtimeComposition);
    expect(readiness.status).toBe("supported");
    if (readiness.status !== "supported") {
      throw new Error(`Expected supported runtime Tabs content: ${JSON.stringify(readiness)}`);
    }
    const rendered = await renderBrowserReact(
      <CourseDocumentRuntimeRenderer
        artifactId="control-binding-browser"
        composition={runtimeComposition}
        initialContent={initialContent}
        onReady={(readyEditor) => {
          editor.current = readyEditor;
        }}
        visibleSurfaceId={SURFACE_ID}
      />,
    );

    try {
      await expect.poll(() => editor.current).not.toBeNull();
      const mountedEditor = requirePresent(editor.current);
      const catalogue = getControlCapabilityCatalogueForEditor(mountedEditor);
      const registry = getControlBindingRegistryForEditor(mountedEditor);
      const target = catalogue.resolve(SECOND_SECTION_ID);
      const command = catalogue.resolveCommand(SECOND_SECTION_ID, "select");

      expect(target.isOk()).toBe(true);
      if (target.isErr()) throw new Error(`Expected Tabs target: ${JSON.stringify(target.error)}`);
      expect(command.isOk()).toBe(true);
      if (command.isErr()) {
        throw new Error(`Expected Tabs select command: ${JSON.stringify(command.error)}`);
      }
      expect(target.value).toMatchObject({
        targetId: SECOND_SECTION_ID,
        ownerId: LAYOUT_ID,
      });
      expect(command.value.targetId).toBe(target.value.targetId);
      expect(command.value.ownerId).toBe(target.value.ownerId);
      expect(command.value.command).toBe(target.value.capabilities.commands?.[0]);

      await expect.poll(() => registry.get(target.value.ownerId)).toBeDefined();
      const binding = registry.get(target.value.ownerId);
      if (!binding?.eventSource || !binding.stateReader || !binding.commandExecutor) {
        throw new Error(`Eligible Tabs owner "${target.value.ownerId}" is not fully mounted.`);
      }
      expect(binding.ownerId).toBe(target.value.ownerId);
      expect(binding.stateReader.read({ targetId: target.value.targetId, key: "selected" })).toBe(
        false,
      );
      const events: ControlEvent[] = [];
      const unsubscribe = binding.eventSource.subscribe((event) => events.push(event));

      const execution = await binding.commandExecutor.execute({
        targetId: command.value.targetId,
        type: command.value.command.type,
        signal: new AbortController().signal,
      });

      expect(execution.isOk()).toBe(true);
      await expect
        .poll(() =>
          requirePresent(binding.stateReader).read({
            targetId: target.value.targetId,
            key: "selected",
          }),
        )
        .toBe(true);
      await expect
        .element(page.getByRole("tab", { name: "Practice" }))
        .toHaveAttribute("aria-selected", "true");
      expect(events).toEqual([]);
      unsubscribe();
    } finally {
      await rendered.unmount();
    }
  });

  it("excludes private built-in blocks nested in flashcard, marginalia, and text_wrap_image from Control registration while keeping public controls and local interactions working", async () => {
    const publicGalleryId = id("pubGal000001");
    const publicGalleryItemA = id("pubGalItm001");
    const publicGalleryItemB = id("pubGalItm002");
    const publicFigureId = id("pubFig000001");
    const publicFigurePinA = id("pubFigPin001");
    const publicResourceLinkId = id("pubResLnk001");
    const publicChecklistId = id("pubChk000001");
    const publicChecklistItemA = id("pubChkItm001");
    const publicTimelineId = id("pubTml000001");
    const publicTimelineItemA = id("pubTmlItm001");
    const publicTimelineItemB = id("pubTmlItm002");

    const flashcardHostId = id("hostFlsh0001");
    const flashcardCardId = id("hostFCard001");
    const privateFlashcardGalleryId = id("prvFGal00001");
    const privateFlashcardGalleryItemA = id("prvFGalIt001");
    const privateFlashcardGalleryItemB = id("prvFGalIt002");
    const privateFlashcardFigureId = id("prvFFig00001");
    const privateFlashcardFigurePinA = id("prvFFigPn001");

    const marginaliaHostId = id("hostMarg0001");
    const privateMarginaliaGalleryId = id("prvMGal00001");
    const privateMarginaliaGalleryItemA = id("prvMGalIt001");
    const privateMarginaliaGalleryItemB = id("prvMGalIt002");
    const privateMarginaliaFigureId = id("prvMFig00001");
    const privateMarginaliaFigurePinA = id("prvMFigPn001");
    const privateMarginaliaAudioId = id("prvMAud00001");
    const privateMarginaliaResourceLinkId = id("prvMRes00001");
    const privateMarginaliaChecklistId = id("prvMChk00001");
    const privateMarginaliaChecklistItemA = id("prvMChkIt001");
    const privateMarginaliaTimelineId = id("prvMTml00001");
    const privateMarginaliaTimelineItemA = id("prvMTmlIt001");
    const privateMarginaliaTimelineItemB = id("prvMTmlIt002");

    const textWrapHostId = id("hostWrap0001");
    const privateWrapGalleryId = id("prvWGal00001");
    const privateWrapGalleryItemA = id("prvWGalIt001");
    const privateWrapGalleryItemB = id("prvWGalIt002");
    const privateWrapFigureId = id("prvWFig00001");
    const privateWrapFigurePinA = id("prvWFigPn001");
    const privateWrapFlashcardId = id("prvWFlsh0001");
    const privateWrapFlashcardCardId = id("prvWFCrd0001");

    const initialContent = runtimeNestedControlContainersDocument({
      publicGalleryId,
      publicGalleryItemA,
      publicGalleryItemB,
      publicFigureId,
      publicFigurePinA,
      publicResourceLinkId,
      publicChecklistId,
      publicChecklistItemA,
      publicTimelineId,
      publicTimelineItemA,
      publicTimelineItemB,
      flashcardHostId,
      flashcardCardId,
      privateFlashcardGalleryId,
      privateFlashcardGalleryItemA,
      privateFlashcardGalleryItemB,
      privateFlashcardFigureId,
      privateFlashcardFigurePinA,
      marginaliaHostId,
      privateMarginaliaGalleryId,
      privateMarginaliaGalleryItemA,
      privateMarginaliaGalleryItemB,
      privateMarginaliaFigureId,
      privateMarginaliaFigurePinA,
      privateMarginaliaAudioId,
      privateMarginaliaResourceLinkId,
      privateMarginaliaChecklistId,
      privateMarginaliaChecklistItemA,
      privateMarginaliaTimelineId,
      privateMarginaliaTimelineItemA,
      privateMarginaliaTimelineItemB,
      textWrapHostId,
      privateWrapGalleryId,
      privateWrapGalleryItemA,
      privateWrapGalleryItemB,
      privateWrapFigureId,
      privateWrapFigurePinA,
      privateWrapFlashcardId,
      privateWrapFlashcardCardId,
    });

    const readiness = checkRuntimeDocumentReadiness(initialContent, runtimeComposition);
    if (readiness.status !== "supported") {
      throw new Error(
        `Expected supported nested container runtime doc: ${JSON.stringify(readiness)}`,
      );
    }

    const editor: { current: TiptapEditor | null } = { current: null };
    const rendered = await renderBrowserReact(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <ScaffoldServicesProvider
            ports={{
              media: {
                resolve: async () => FIXTURE_IMAGE_SVG,
                upload: async () => {
                  throw new Error("Unexpected upload during control binding test.");
                },
              },
            }}
          >
            <ScaffoldArtifactIdentityProvider artifactId="control-binding-nested">
              <LearnerActivityRuntimeProvider>
                <CourseDocumentRuntimeRenderer
                  artifactId="control-binding-nested"
                  composition={runtimeComposition}
                  initialContent={initialContent}
                  onReady={(readyEditor) => {
                    editor.current = readyEditor;
                  }}
                  visibleSurfaceId={SURFACE_ID}
                />
              </LearnerActivityRuntimeProvider>
            </ScaffoldArtifactIdentityProvider>
          </ScaffoldServicesProvider>
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    try {
      await expect.poll(() => editor.current).not.toBeNull();
      const mountedEditor = requirePresent(editor.current);
      const registry = getControlBindingRegistryForEditor(mountedEditor);

      // Wait for public controls and nested annotated figure pins to mount.
      await expect.poll(() => registry.get(publicGalleryId)).toBeDefined();
      await expect.poll(() => registry.get(publicFigureId)).toBeDefined();
      await expect.poll(() => registry.get(publicResourceLinkId)).toBeDefined();
      await expect.poll(() => registry.get(publicChecklistId)).toBeDefined();
      await expect.poll(() => registry.get(publicTimelineId)).toBeDefined();
      await expect.poll(() => registry.get(flashcardHostId)).toBeDefined();
      await expect
        .poll(() => document.querySelector(`[data-pin="${privateMarginaliaFigurePinA}"]`))
        .not.toBeNull();
      await expect
        .poll(() => document.querySelector(`[data-pin="${privateWrapFigurePinA}"]`))
        .not.toBeNull();

      // Every private nested owner must be excluded from external Control Binding registration.
      for (const privateOwnerId of [
        privateFlashcardGalleryId,
        privateFlashcardFigureId,
        privateMarginaliaGalleryId,
        privateMarginaliaFigureId,
        privateMarginaliaAudioId,
        privateMarginaliaResourceLinkId,
        privateMarginaliaChecklistId,
        privateMarginaliaTimelineId,
        privateWrapGalleryId,
        privateWrapFigureId,
        privateWrapFlashcardId,
      ]) {
        expect(registry.get(privateOwnerId), `private owner ${privateOwnerId}`).toBeUndefined();
      }

      // Direct registry.register for a private owner must still enforce the public owner invariant.
      expect(() =>
        registry.register({
          ownerId: privateMarginaliaGalleryId,
        }),
      ).toThrow(`Control owner "${privateMarginaliaGalleryId}" is not public.`);

      // Public controls still execute commands and read state normally.
      const publicGalleryBinding = requirePresent(registry.get(publicGalleryId));
      expect(
        publicGalleryBinding.stateReader?.read({ targetId: publicGalleryItemA, key: "selected" }),
      ).toBe(true);
      const selectPublicGallery = await publicGalleryBinding.commandExecutor?.execute({
        targetId: publicGalleryItemB,
        type: "select",
        signal: new AbortController().signal,
      });
      expect(selectPublicGallery?.isOk()).toBe(true);
      expect(
        publicGalleryBinding.stateReader?.read({ targetId: publicGalleryItemB, key: "selected" }),
      ).toBe(true);

      const publicFigureBinding = requirePresent(registry.get(publicFigureId));
      const openPublicPin = await publicFigureBinding.commandExecutor?.execute({
        targetId: publicFigurePinA,
        type: "open",
        signal: new AbortController().signal,
      });
      expect(openPublicPin?.isOk()).toBe(true);
      expect(
        publicFigureBinding.stateReader?.read({ targetId: publicFigurePinA, key: "open" }),
      ).toBe(true);

      // Local pointer + keyboard interactions keep working on private nested Gallery carousel and Annotated Figure popover.
      const marginaliaEl = document.querySelector<HTMLElement>(
        `[data-node="marginalia"][data-id="${marginaliaHostId}"]`,
      );
      if (!marginaliaEl) throw new Error("Expected mounted marginalia host.");
      const privateGallerySecondBtn = marginaliaEl.querySelector<HTMLButtonElement>(
        'button[aria-label^="Show image 2:"]',
      );
      if (!privateGallerySecondBtn) throw new Error("Expected private gallery dot button.");
      await userEvent.click(privateGallerySecondBtn);
      await expect
        .poll(() =>
          marginaliaEl.querySelector<HTMLImageElement>(
            `[data-id="${privateMarginaliaGalleryId}"] img[alt="Marginalia Gallery B"]`,
          ),
        )
        .not.toBeNull();

      const privatePinBtn = marginaliaEl.querySelector<HTMLButtonElement>(
        `[data-pin="${privateMarginaliaFigurePinA}"]`,
      );
      if (!privatePinBtn) throw new Error("Expected private annotated figure pin button.");
      await userEvent.click(privatePinBtn);
      await expect.poll(() => document.body.textContent?.includes("Marginalia Pin A")).toBe(true);
      await userEvent.keyboard("{Escape}");
      await expect
        .poll(() => document.body.querySelector(".sc-course-annotated-figure__caption-popover"))
        .toBeNull();
    } finally {
      await rendered.unmount();
    }
  });
});

interface NestedControlFixtureIds {
  readonly publicGalleryId: EmbeddedNodeId;
  readonly publicGalleryItemA: EmbeddedNodeId;
  readonly publicGalleryItemB: EmbeddedNodeId;
  readonly publicFigureId: EmbeddedNodeId;
  readonly publicFigurePinA: EmbeddedNodeId;
  readonly publicResourceLinkId: EmbeddedNodeId;
  readonly publicChecklistId: EmbeddedNodeId;
  readonly publicChecklistItemA: EmbeddedNodeId;
  readonly publicTimelineId: EmbeddedNodeId;
  readonly publicTimelineItemA: EmbeddedNodeId;
  readonly publicTimelineItemB: EmbeddedNodeId;
  readonly flashcardHostId: EmbeddedNodeId;
  readonly flashcardCardId: EmbeddedNodeId;
  readonly privateFlashcardGalleryId: EmbeddedNodeId;
  readonly privateFlashcardGalleryItemA: EmbeddedNodeId;
  readonly privateFlashcardGalleryItemB: EmbeddedNodeId;
  readonly privateFlashcardFigureId: EmbeddedNodeId;
  readonly privateFlashcardFigurePinA: EmbeddedNodeId;
  readonly marginaliaHostId: EmbeddedNodeId;
  readonly privateMarginaliaGalleryId: EmbeddedNodeId;
  readonly privateMarginaliaGalleryItemA: EmbeddedNodeId;
  readonly privateMarginaliaGalleryItemB: EmbeddedNodeId;
  readonly privateMarginaliaFigureId: EmbeddedNodeId;
  readonly privateMarginaliaFigurePinA: EmbeddedNodeId;
  readonly privateMarginaliaAudioId: EmbeddedNodeId;
  readonly privateMarginaliaResourceLinkId: EmbeddedNodeId;
  readonly privateMarginaliaChecklistId: EmbeddedNodeId;
  readonly privateMarginaliaChecklistItemA: EmbeddedNodeId;
  readonly privateMarginaliaTimelineId: EmbeddedNodeId;
  readonly privateMarginaliaTimelineItemA: EmbeddedNodeId;
  readonly privateMarginaliaTimelineItemB: EmbeddedNodeId;
  readonly textWrapHostId: EmbeddedNodeId;
  readonly privateWrapGalleryId: EmbeddedNodeId;
  readonly privateWrapGalleryItemA: EmbeddedNodeId;
  readonly privateWrapGalleryItemB: EmbeddedNodeId;
  readonly privateWrapFigureId: EmbeddedNodeId;
  readonly privateWrapFigurePinA: EmbeddedNodeId;
  readonly privateWrapFlashcardId: EmbeddedNodeId;
  readonly privateWrapFlashcardCardId: EmbeddedNodeId;
}

function galleryCarouselNode(
  galleryId: EmbeddedNodeId,
  itemAId: EmbeddedNodeId,
  itemALabel: string,
  itemBId: EmbeddedNodeId,
  itemBLabel: string,
): JSONContent {
  return {
    type: GALLERY_NODE,
    attrs: { id: galleryId, data: emptyGalleryData({ layout: "carousel" }) },
    content: [
      {
        type: GALLERY_ITEM_NODE,
        attrs: {
          id: itemAId,
          data: emptyGalleryItemData({
            image: { mode: "managed", mediaId: `img-${itemAId}`, alt: itemALabel },
          }),
        },
      },
      {
        type: GALLERY_ITEM_NODE,
        attrs: {
          id: itemBId,
          data: emptyGalleryItemData({
            image: { mode: "managed", mediaId: `img-${itemBId}`, alt: itemBLabel },
          }),
        },
      },
    ],
  };
}

function annotatedFigurePopoverNode(
  figureId: EmbeddedNodeId,
  pinId: EmbeddedNodeId,
  pinTitle: string,
): JSONContent {
  return {
    type: ANNOTATED_FIGURE_NODE,
    attrs: {
      id: figureId,
      data: emptyAnnotatedFigureData({
        source: { mode: "managed", mediaId: `fig-${figureId}` },
        alt: `Figure ${figureId}`,
        captionDisplay: "popover",
      }),
    },
    content: [
      { type: ANNOTATED_FIGURE_CANVAS_NODE },
      {
        type: ANNOTATED_FIGURE_LEGEND_NODE,
        content: [
          {
            type: ANNOTATED_FIGURE_ANNOTATION_NODE,
            attrs: { id: pinId, title: pinTitle, x: 40, y: 50 },
            content: [{ type: "paragraph", content: [{ type: "text", text: pinTitle }] }],
          },
        ],
      },
    ],
  };
}

function timelineCarouselNode(
  timelineId: EmbeddedNodeId,
  itemAId: EmbeddedNodeId,
  itemBId: EmbeddedNodeId,
): JSONContent {
  return {
    type: TIMELINE_NODE,
    attrs: { id: timelineId, data: emptyTimelineData({ presentation: "carousel" }) },
    content: [
      {
        type: TIMELINE_ITEM_NODE,
        attrs: { id: itemAId },
        content: [
          { type: "paragraph", content: [{ type: "text", text: "2024" }] },
          { type: "paragraph", content: [{ type: "text", text: "First" }] },
          { type: "paragraph", content: [{ type: "text", text: "Alpha" }] },
        ],
      },
      {
        type: TIMELINE_ITEM_NODE,
        attrs: { id: itemBId },
        content: [
          { type: "paragraph", content: [{ type: "text", text: "2025" }] },
          { type: "paragraph", content: [{ type: "text", text: "Second" }] },
          { type: "paragraph", content: [{ type: "text", text: "Beta" }] },
        ],
      },
    ],
  };
}

function checklistNode(
  checklistId: EmbeddedNodeId,
  itemId: EmbeddedNodeId,
  text: string,
): JSONContent {
  return {
    type: CHECKLIST_NODE,
    attrs: { id: checklistId, data: emptyChecklistData() },
    content: [
      {
        type: CHECKLIST_ITEM_NODE,
        attrs: { id: itemId },
        content: checklistItemContent(text),
      },
    ],
  };
}

function resourceLinkNode(linkId: EmbeddedNodeId, label: string): JSONContent {
  return {
    type: "resource_link",
    attrs: {
      id: linkId,
      data: emptyResourceLinkData({
        url: "https://example.org/reference",
        kind: "link",
      }),
    },
    content: [
      {
        type: "resource_link_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: label }] }],
      },
      {
        type: "resource_link_description",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Reference link" }] }],
      },
    ],
  };
}

function runtimeNestedControlContainersDocument(ids: NestedControlFixtureIds): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: SURFACE_ID,
  });
  const surface = content.content?.[0]?.content?.find((node) => node.type === "surface");
  if (!surface) throw new Error("Expected runtime Control Binding Surface.");
  surface.content = [
    galleryCarouselNode(
      ids.publicGalleryId,
      ids.publicGalleryItemA,
      "Public Gallery A",
      ids.publicGalleryItemB,
      "Public Gallery B",
    ),
    annotatedFigurePopoverNode(ids.publicFigureId, ids.publicFigurePinA, "Public Pin A"),
    resourceLinkNode(ids.publicResourceLinkId, "Public Resource"),
    checklistNode(ids.publicChecklistId, ids.publicChecklistItemA, "Public Step"),
    timelineCarouselNode(ids.publicTimelineId, ids.publicTimelineItemA, ids.publicTimelineItemB),
    {
      type: FLASHCARD_NODE,
      attrs: { id: ids.flashcardHostId, data: emptyFlashcardData() },
      content: [
        {
          type: FLASHCARD_CARD_NODE,
          attrs: { id: ids.flashcardCardId },
          content: [
            {
              type: FLASHCARD_CARD_FRONT_NODE,
              content: [
                galleryCarouselNode(
                  ids.privateFlashcardGalleryId,
                  ids.privateFlashcardGalleryItemA,
                  "Flashcard Gallery A",
                  ids.privateFlashcardGalleryItemB,
                  "Flashcard Gallery B",
                ),
              ],
            },
            {
              type: FLASHCARD_CARD_BACK_NODE,
              content: [
                annotatedFigurePopoverNode(
                  ids.privateFlashcardFigureId,
                  ids.privateFlashcardFigurePinA,
                  "Flashcard Pin A",
                ),
              ],
            },
          ],
        },
      ],
    },
    {
      type: "marginalia",
      attrs: { id: ids.marginaliaHostId, data: emptyMarginaliaData() },
      content: [
        {
          type: "marginalia_gutter",
          content: [
            galleryCarouselNode(
              ids.privateMarginaliaGalleryId,
              ids.privateMarginaliaGalleryItemA,
              "Marginalia Gallery A",
              ids.privateMarginaliaGalleryItemB,
              "Marginalia Gallery B",
            ),
            resourceLinkNode(ids.privateMarginaliaResourceLinkId, "Marginalia Resource"),
            {
              type: "audio_block",
              attrs: {
                id: ids.privateMarginaliaAudioId,
                data: { mode: "managed", mediaId: "audio-marginalia-1", title: "Marginalia audio" },
              },
            },
          ],
        },
        {
          type: "marginalia_main",
          content: [
            annotatedFigurePopoverNode(
              ids.privateMarginaliaFigureId,
              ids.privateMarginaliaFigurePinA,
              "Marginalia Pin A",
            ),
            checklistNode(
              ids.privateMarginaliaChecklistId,
              ids.privateMarginaliaChecklistItemA,
              "Marginalia Step",
            ),
            timelineCarouselNode(
              ids.privateMarginaliaTimelineId,
              ids.privateMarginaliaTimelineItemA,
              ids.privateMarginaliaTimelineItemB,
            ),
          ],
        },
      ],
    },
    {
      type: TEXT_WRAP_IMAGE_NODE,
      attrs: {
        id: ids.textWrapHostId,
        data: emptyTextWrapImageData({
          source: { mode: "managed", mediaId: "wrap-image-1" },
          alt: "Wrapped image",
        }),
      },
      content: [
        {
          type: TEXT_WRAP_IMAGE_BODY_NODE,
          content: [
            galleryCarouselNode(
              ids.privateWrapGalleryId,
              ids.privateWrapGalleryItemA,
              "Wrap Gallery A",
              ids.privateWrapGalleryItemB,
              "Wrap Gallery B",
            ),
            annotatedFigurePopoverNode(
              ids.privateWrapFigureId,
              ids.privateWrapFigurePinA,
              "Wrap Pin A",
            ),
            {
              type: FLASHCARD_NODE,
              attrs: { id: ids.privateWrapFlashcardId, data: emptyFlashcardData() },
              content: [
                {
                  type: FLASHCARD_CARD_NODE,
                  attrs: { id: ids.privateWrapFlashcardCardId },
                  content: [
                    {
                      type: FLASHCARD_CARD_FRONT_NODE,
                      content: [{ type: "paragraph", content: [{ type: "text", text: "Front" }] }],
                    },
                    {
                      type: FLASHCARD_CARD_BACK_NODE,
                      content: [{ type: "paragraph", content: [{ type: "text", text: "Back" }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ];
  assignMissingIds(content);
  return content;
}

function assignMissingIds(node: JSONContent): void {
  if (node.type && node.type !== "doc" && node.type !== "text") {
    node.attrs ??= {};
    if (typeof node.attrs["id"] !== "string" || node.attrs["id"].length === 0) {
      node.attrs["id"] = createEmbeddedNodeId();
    }
  }
  for (const child of node.content ?? []) {
    assignMissingIds(child);
  }
}

function runtimeTabsDocument(): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: SURFACE_ID,
  });
  const surface = content.content?.[0]?.content?.find((node) => node.type === "surface");
  if (!surface) throw new Error("Expected runtime Control Binding Surface.");
  surface.content = [
    {
      type: "layout",
      attrs: {
        id: LAYOUT_ID,
        variant: "tabs",
        options: { label: "Lesson sections", variant: "default" },
      },
      content: [
        tabSection(FIRST_SECTION_ID, "Overview", "paraCtrl0001"),
        tabSection(SECOND_SECTION_ID, "Practice", "paraCtrl0002"),
      ],
    },
  ];
  return content;
}

function tabSection(idValue: EmbeddedNodeId, label: string, paragraphId: string): JSONContent {
  return {
    type: "section",
    attrs: {
      id: idValue,
      role: "tab-panel",
      verticalPosition: "top",
      options: { label },
    },
    content: [
      createLayerWithContent([
        {
          type: "paragraph",
          attrs: { id: paragraphId },
          content: [{ type: "text", text: label }],
        },
      ]),
    ],
  };
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}
