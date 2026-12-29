import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import {
  ScaffoldDocumentContentSchema,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { Editor, Node, type Editor as TiptapEditor, type JSONContent } from "@tiptap/core";
import { NodeViewContent } from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor.test-harness";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";
import type {
  DocumentTreeBlockDefinition,
  DocumentTreeDefinitionLookup,
  DocumentTreeLayoutDefinition,
} from "@/document/model/document-tree";
import { setSemanticLabelChecked } from "@/document/model/commands/semantic-label";
import type { SurfaceId } from "@/document/model/course-structure";
import { documentCapabilityLookupsFromCapabilities } from "@/document/model/establishment";
import { cloneJsonWithIdentityMap } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { RichFeedbackRuntimePopover } from "@/editor/assessment/shared/chrome/RichFeedbackRuntimePopover";
import { defineBlock } from "@/editor/blocks/block-definition";
import { createBlockRegistry } from "@/editor/blocks/block-registry";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { quizBlockDefinition } from "@/editor/blocks/assessment/quiz/quiz-definition";
import { codeBlockDefinition } from "@/editor/blocks/code/code-block/code-block-definition";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "@/editor/blocks/figure-composition/annotated-figure/content";
import { annotatedFigureDocumentTree } from "@/editor/blocks/figure-composition/annotated-figure/annotated-figure-document-tree";
import {
  emptyGalleryData,
  emptyGalleryItemData,
  GALLERY_ITEM_NODE,
  GALLERY_NODE,
  galleryItemNode,
} from "@/editor/blocks/figure-composition/gallery/content";
import { galleryDocumentTree } from "@/editor/blocks/figure-composition/gallery/gallery-document-tree";
import {
  emptyTextWrapImageData,
  TEXT_WRAP_IMAGE_BODY_NODE,
  TEXT_WRAP_IMAGE_NODE,
} from "@/editor/blocks/figure-composition/text-wrap-image/content";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import {
  emptyFlashcardData,
  FLASHCARD_CARD_BACK_NODE,
  FLASHCARD_CARD_FRONT_NODE,
  FLASHCARD_CARD_NODE,
  FLASHCARD_NODE,
} from "@/editor/blocks/presentation/flashcard/content";
import { emptyMarginaliaData } from "@/editor/blocks/presentation/marginalia/content";
import { tableBlockDefinition } from "@/editor/blocks/structured-content/table/table-definition";
import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";
import { projectPresentationTimeline } from "@/editor/presentation/timeline/presentation-timeline-projection";
import { prepareAuthorPreview } from "@/editor/shell/authoring/author-preview-preparation";
import { slideQuizSurfaceDefinition } from "@/editor/surfaces/model/templates/assessment/slide-quiz";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideFullBleedImageSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-full-bleed-image";
import { slideTwoColumnsSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-two-columns";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { ScaffoldLearnerHostServices } from "@/host/contracts";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  compilePresentation,
  createPresentationPlaybackPosition,
  sceneAt,
} from "@/presentation/model";
import {
  createSlideshowRuntimeProgramSource,
  ScaffoldAuthorPreviewApp,
} from "@/runtime/app/ScaffoldAuthorPreviewApp";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { AssessmentRuntimeProvider } from "@/runtime/assessment/AssessmentRuntimeProvider";
import { createLazyRuntimeBlockNodeView } from "@/runtime/foundation/node-views/lazy-runtime-block-node-view";
import {
  getPresentationLayerRuntimeForEditor,
  getRuntimeSemanticDocumentSourceForEditor,
} from "@/runtime/foundation/runtime-semantic-document";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import { createAnimeVisualAnimationDriver } from "./anime-visual-animation-driver";
import { createPresentationVisualStateRenderer } from "./presentation-visual-state-renderer";
import { PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE } from "./presentation-visual-target-attributes";
import { createVisualTargetResolver } from "./visual-target-resolver";

const scaffoldApplication = createScaffoldApplication();
const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();
const FIXTURE_IMAGE_SVG =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">' +
      '<rect width="320" height="180" fill="#1d4ed8"/>' +
      "</svg>",
  );

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
});

describe("production Presentation target markers", () => {
  it("marks structural, content and layout targets once beneath one Surface", async () => {
    const fixture = createMarkerFixture();
    let editor: TiptapEditor | null = null;
    const host = createHost();
    const root = mountRoot(host);
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <CourseDocumentRuntimeRenderer
          composition={runtimeComposition}
          initialContent={fixture.document}
          visibleSurfaceId={fixture.surfaceId}
          onReady={(readyEditor) => {
            editor = readyEditor;
          }}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () =>
        editor !== null && fixture.targetIds.every((targetId) => anchorCount(host, targetId) === 1),
    );

    const surfaceRoot = requiredElement<HTMLElement>(
      host,
      `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
    );
    for (const targetId of fixture.targetIds) {
      expect(anchorCount(surfaceRoot, targetId)).toBe(1);
      expect(anchorCount(host, targetId)).toBe(1);
    }

    const resolver = createVisualTargetResolver(surfaceRoot);
    for (const targetId of fixture.targetIds) {
      expect(resolver.resolve(targetId)).toMatchObject({ kind: "resolved", targetId });
    }
    expect(resolver.resolve(fixture.unmountedId)).toEqual({
      kind: "unavailable",
      targetId: fixture.unmountedId,
      reason: "target-unmounted",
    });

    const duplicate = document.createElement("div");
    duplicate.setAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE, fixture.blockId);
    surfaceRoot.append(duplicate);
    expect(() => resolver.resolve(fixture.blockId)).toThrow(/duplicate.*anchor/i);
    duplicate.remove();
  });

  it("marks every declared rich-text visual target once in runtime without polluting authoring", async () => {
    const fixture = createRichTextLayerFixture();
    const courseDocument = fixture.document.content?.[0];
    if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
    courseDocument.attrs = {
      ...courseDocument.attrs,
      presentation: createRichTextLayerTrackConfiguration(fixture),
    };
    let runtimeEditor: TiptapEditor | null = null;
    let authoringEditor: TiptapEditor | null = null;
    const runtimeHost = createHost();
    const authoringHost = createHost();
    mountRoot(runtimeHost).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <CourseDocumentRuntimeRenderer
          composition={runtimeComposition}
          initialContent={structuredClone(fixture.document)}
          visibleSurfaceId={fixture.surfaceId}
          onReady={(readyEditor) => {
            runtimeEditor = readyEditor;
          }}
        />
      </CourseThemeProvider>,
    );
    mountRoot(authoringHost).render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <CourseDocumentEditor
            composition={authoringComposition}
            source={{ mode: "document", content: structuredClone(fixture.document) }}
            editable={true}
            onReady={(readyEditor) => {
              authoringEditor = readyEditor;
            }}
          />
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    await waitForCondition(
      () =>
        runtimeEditor !== null &&
        authoringEditor !== null &&
        fixture.activeRichTextTargets.every(
          (target) => anchorCount(runtimeHost, target.id) === 1,
        ) &&
        anchorCount(runtimeHost, fixture.inactiveLayerParagraphId) === 1,
    );

    const surfaceRoot = requiredElement<HTMLElement>(
      runtimeHost,
      `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
    );
    const { semantics } = getRuntimeSemanticDocumentSourceForEditor(
      requirePresent<Editor>(runtimeEditor),
    );
    const resolver = createVisualTargetResolver(surfaceRoot);

    for (const target of fixture.activeRichTextTargets) {
      const item = semantics.itemById.get(target.id);
      expect(item).toMatchObject({
        id: target.id,
        kind: "rich-text",
        nodeType: target.nodeType,
      });
      expect(item?.presentation.actionIds).toContain("reveal");
      expect(anchorCount(surfaceRoot, target.id)).toBe(1);
      expect(anchorCount(runtimeHost, target.id)).toBe(1);

      const resolution = resolver.resolve(target.id);
      expect(resolution).toMatchObject({ kind: "resolved", targetId: target.id });
      if (resolution.kind !== "resolved") {
        throw new Error(`Expected ${target.nodeType} (${target.id}) to resolve.`);
      }
      expect(resolution.element.tagName).toBe(target.tagName);
      expect(resolution.element.getAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE)).toBe(
        target.id,
      );
    }

    expect(semantics.itemById.get(fixture.inactiveLayerParagraphId)).toMatchObject({
      id: fixture.inactiveLayerParagraphId,
      kind: "rich-text",
      nodeType: "paragraph",
    });
    expect(anchorCount(surfaceRoot, fixture.inactiveLayerParagraphId)).toBe(1);
    expect(resolver.resolve(fixture.inactiveLayerParagraphId)).toEqual({
      kind: "unavailable",
      targetId: fixture.inactiveLayerParagraphId,
      reason: "owner-view-inactive",
    });

    for (const excludedId of fixture.excludedIds) {
      expect(semantics.itemById.has(excludedId)).toBe(false);
      expect(anchorCount(surfaceRoot, excludedId)).toBe(0);
      expect(resolver.resolve(excludedId)).toEqual({
        kind: "unavailable",
        targetId: excludedId,
        reason: "target-unmounted",
      });
    }

    expect(
      authoringHost.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
    ).toHaveLength(0);
    expect(requirePresent<Editor>(runtimeEditor).getHTML()).not.toContain(
      PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE,
    );
  });

  it("reveals declared rich-text targets inside active and switched Layers through the real visual runtime", async () => {
    const fixture = createRichTextLayerFixture();
    const configuration = createRichTextRevealConfiguration(fixture);
    const courseDocument = fixture.document.content?.[0];
    if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
    courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };

    let editor: TiptapEditor | null = null;
    const host = createHost();
    mountRoot(host).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <CourseDocumentRuntimeRenderer
          composition={runtimeComposition}
          initialContent={fixture.document}
          visibleSurfaceId={fixture.surfaceId}
          onReady={(readyEditor) => {
            editor = readyEditor;
          }}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () =>
        editor !== null &&
        fixture.activeRichTextTargets.every((target) => anchorCount(host, target.id) === 1) &&
        host.querySelector(`[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`) !==
          null &&
        host.querySelector(`[data-layer-id="${fixture.layerBId}"][data-layer-state="inactive"]`) !==
          null,
    );

    const runtimeEditor = requirePresent<Editor>(editor);
    const semanticSource = getRuntimeSemanticDocumentSourceForEditor(runtimeEditor);
    if (semanticSource.courseStructure.kind !== "slideshow") {
      throw new Error("Expected a slideshow Course Structure.");
    }
    const compilation = compilePresentation({
      configuration,
      courseStructure: semanticSource.courseStructure,
      semanticSnapshot: semanticSource.semantics,
      controlCapabilities: getControlCapabilityCatalogueForEditor(runtimeEditor),
    });
    if (compilation.isErr()) {
      throw new Error(`Expected Presentation compilation to succeed: ${compilation.error.reason}`);
    }
    const surfaceOutcome = compilation.value.surfaces.find(
      (surface) => surface.surfaceId === fixture.surfaceId,
    );
    if (surfaceOutcome?.status !== "playable") {
      throw new Error("Expected a playable compiled Surface Presentation timeline.");
    }

    const timeline = surfaceOutcome.program;
    const surfaceRoot = requiredElement<HTMLElement>(
      host,
      `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
    );
    const resolver = createVisualTargetResolver(surfaceRoot);
    const layerApplication =
      getPresentationLayerRuntimeForEditor(runtimeEditor).createApplicationPort(surfaceRoot);
    const renderer = createPresentationVisualStateRenderer({
      resolver,
      driver: createAnimeVisualAnimationDriver(),
      layerApplication,
    });

    const layerATargetElements = new Map<EmbeddedNodeId, HTMLElement>();
    for (const target of fixture.activeRichTextTargets) {
      const resolved = resolver.resolve(target.id);
      if (resolved.kind !== "resolved") {
        throw new Error(`Expected ${target.nodeType} (${target.id}) to resolve in active Layer.`);
      }
      layerATargetElements.set(target.id, resolved.element);
    }

    try {
      const atStart = renderer.apply(
        sceneAt(
          timeline.visualProgram,
          timeline.layerTracks,
          createPresentationPlaybackPosition(0, "before-actions"),
          "normal",
        ),
      );
      expect(atStart.unavailableTargets).toEqual([
        { targetId: fixture.inactiveLayerParagraphId, reason: "owner-view-inactive" },
      ]);
      for (const element of layerATargetElements.values()) {
        expect(element).toHaveAttribute("data-presentation-availability", "withheld");
        expect(element).toHaveAttribute("aria-hidden", "true");
        expect(element).toHaveAttribute("inert");
        expect(element.style.opacity).toBe("0");
      }

      const atMidReveal = renderer.apply(
        sceneAt(
          timeline.visualProgram,
          timeline.layerTracks,
          createPresentationPlaybackPosition(700, "after-actions"),
          "normal",
        ),
      );
      expect(atMidReveal.unavailableTargets).toEqual([
        { targetId: fixture.inactiveLayerParagraphId, reason: "owner-view-inactive" },
      ]);
      for (const element of layerATargetElements.values()) {
        expect(element).toHaveAttribute("data-presentation-availability", "available");
        expect(element).not.toHaveAttribute("aria-hidden");
        expect(element).not.toHaveAttribute("inert");
        expect(Number.parseFloat(element.style.opacity)).toBeCloseTo(0.5, 2);
      }

      const atSettledReveal = renderer.apply(
        sceneAt(
          timeline.visualProgram,
          timeline.layerTracks,
          createPresentationPlaybackPosition(1_200, "after-actions"),
          "normal",
        ),
      );
      expect(atSettledReveal.unavailableTargets).toEqual([
        { targetId: fixture.inactiveLayerParagraphId, reason: "owner-view-inactive" },
      ]);
      for (const element of layerATargetElements.values()) {
        expect(element).toHaveAttribute("data-presentation-availability", "available");
        expect(element.style.opacity).toBe("1");
      }

      const atLayerBReveal = renderer.apply(
        sceneAt(
          timeline.visualProgram,
          timeline.layerTracks,
          createPresentationPlaybackPosition(2_400, "after-actions"),
          "normal",
        ),
      );
      await waitForCondition(
        () =>
          surfaceRoot.querySelector(
            `[data-layer-id="${fixture.layerBId}"][data-layer-state="active"]`,
          ) !== null &&
          surfaceRoot.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="inactive"]`,
          ) !== null,
      );

      expect(
        atLayerBReveal.unavailableTargets.map(({ targetId, reason }) => ({ targetId, reason })),
      ).toEqual(
        expect.arrayContaining(
          fixture.activeRichTextTargets.map((target) => ({
            targetId: target.id,
            reason: "owner-view-inactive",
          })),
        ),
      );
      const layerBResolution = resolver.resolve(fixture.inactiveLayerParagraphId);
      expect(layerBResolution).toMatchObject({
        kind: "resolved",
        targetId: fixture.inactiveLayerParagraphId,
      });
      if (layerBResolution.kind !== "resolved") {
        throw new Error("Expected switched Layer B paragraph to resolve.");
      }
      expect(layerBResolution.element.tagName).toBe("P");
      expect(layerBResolution.element).toHaveAttribute(
        "data-presentation-availability",
        "available",
      );
      expect(layerBResolution.element.style.opacity).toBe("1");

      renderer.apply(
        sceneAt(
          timeline.visualProgram,
          timeline.layerTracks,
          createPresentationPlaybackPosition(0, "before-actions"),
          "normal",
        ),
      );
      await waitForCondition(
        () =>
          surfaceRoot.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
          ) !== null,
      );
      for (const element of layerATargetElements.values()) {
        expect(element).toHaveAttribute("data-presentation-availability", "withheld");
        expect(element.style.opacity).toBe("0");
      }
    } finally {
      renderer.dispose();
    }

    for (const [targetId, element] of layerATargetElements) {
      expect(element).not.toHaveAttribute("data-presentation-availability");
      expect(element).not.toHaveAttribute("aria-hidden");
      expect(element).not.toHaveAttribute("inert");
      expect(element.style.opacity).toBe("");
      expect(element.getAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE)).toBe(targetId);
    }
  });

  it("aligns semantic tree, timeline projection and visual anchors across Author Preview and mounted Learner output for title, prose, image, table, nested layout and quiz", async () => {
    const fixture = createCompositeTargetMatrixFixture();
    const parsedDocument = ScaffoldDocumentContentSchema.parse(fixture.document);
    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: scaffoldApplication.authoring }),
    );
    const learnerPreparation = prepareLearnerContent(parsedDocument, {
      capabilities: documentCapabilityLookupsFromCapabilities(scaffoldApplication.capabilities),
      authoringSchema: authoringEnv.schema,
    });
    if (learnerPreparation.isErr()) {
      throw new Error(
        `Expected learner preparation to succeed: ${JSON.stringify(learnerPreparation.error)}`,
      );
    }
    const compilation = buildCompilationSnapshot(
      learnerPreparation.value.canonicalDocument,
      1,
      authoringEnv.schema,
      scaffoldApplication.authoring.documentTree,
    );
    const timelineProjection = projectPresentationTimeline(
      fixture.surfaceId,
      compilation.documentTree,
      fixture.configuration,
    );
    expect(timelineProjection.diagnostics).toEqual([]);

    const mediaServices: ScaffoldLearnerHostServices = {
      media: {
        resolve: async () => FIXTURE_IMAGE_SVG,
        upload: async () => {
          throw new Error("Unexpected upload during marker audit.");
        },
      },
    };
    const preparedPreview = await prepareAuthorPreview(
      { document: parsedDocument, revision: 1, surfaceId: fixture.surfaceId },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: documentCapabilityLookupsFromCapabilities(
              scaffoldApplication.capabilities,
            ),
            authoringSchema: authoringEnv.schema,
          }),
        buildCompilationSnapshot: (doc, revision) =>
          buildCompilationSnapshot(
            doc,
            revision,
            authoringEnv.schema,
            scaffoldApplication.authoring.documentTree,
          ),
        fallbackServices: mediaServices,
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
      },
      null,
    );
    if (preparedPreview.isErr()) {
      throw new Error(`Expected Author Preview preparation: ${preparedPreview.error.reason}`);
    }

    const previewHost = createSizedHost();
    const learnerHost = createSizedHost();
    const authoringHost = createHost();
    let authoringEditor: TiptapEditor | null = null;

    mountRoot(previewHost).render(
      <ScaffoldAuthorPreviewApp
        bootstrap={{
          artifactId: "riz632-preview-matrix",
          title: "Composite target matrix",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: preparedPreview.value.content.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={preparedPreview.value.services}
        slideshowSizing="contained"
        authorPreviewRuntimeMount={{
          initialSurfaceId: fixture.surfaceId,
          executionEnabled: true,
          ...(preparedPreview.value.program
            ? { programSource: preparedPreview.value.program }
            : {}),
          onSurfaceChangeRequest: () => undefined,
        }}
      />,
    );

    mountRoot(learnerHost).render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "riz632-learner-matrix",
          title: "Composite target matrix",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerPreparation.value.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={mediaServices}
        slideshowSizing="contained"
      />,
    );

    mountRoot(authoringHost).render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <CourseDocumentEditor
            composition={scaffoldApplication.authoring}
            source={{ mode: "document", content: structuredClone(fixture.document) }}
            editable={true}
            onReady={(readyEditor) => {
              authoringEditor = readyEditor;
            }}
          />
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    const isMatrixMounted = (container: HTMLElement) => {
      const surfaceRoot = container.querySelector<HTMLElement>(
        `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
      );
      if (!surfaceRoot) return false;
      return (
        fixture.activeVisualTargetIds.every((id) => anchorCount(surfaceRoot, id) === 1) &&
        fixture.inactiveLayerVisualTargetIds.every((id) => anchorCount(surfaceRoot, id) === 1)
      );
    };

    await waitForCondition(
      () =>
        authoringEditor !== null && isMatrixMounted(previewHost) && isMatrixMounted(learnerHost),
      6_000,
    );

    const timelineVisualTargetIds = timelineProjection.rows
      .filter((row) => row.capabilities.visualActionIds.length > 0)
      .map((row) => row.targetId)
      .sort();
    const expectedAllVisualTargetIds = [
      ...fixture.activeVisualTargetIds,
      ...fixture.inactiveLayerVisualTargetIds,
    ].sort();
    expect(timelineVisualTargetIds).toEqual(expectedAllVisualTargetIds);

    const inspectMount = (container: HTMLElement, label: string) => {
      const surfaceRoot = requiredElement<HTMLElement>(
        container,
        `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
      );
      const resolver = createVisualTargetResolver(surfaceRoot);
      const resolvedIds: EmbeddedNodeId[] = [];
      const inactiveIds: EmbeddedNodeId[] = [];

      for (const row of timelineProjection.rows) {
        if (row.capabilities.visualActionIds.length === 0) continue;
        expect(anchorCount(surfaceRoot, row.targetId), `${label}: ${row.targetId}`).toBe(1);
        const resolution = resolver.resolve(row.targetId);
        if (fixture.activeVisualTargetIds.includes(row.targetId)) {
          expect(resolution, `${label}: active ${row.targetId}`).toMatchObject({
            kind: "resolved",
            targetId: row.targetId,
          });
          resolvedIds.push(row.targetId);
        } else {
          expect(resolution, `${label}: inactive ${row.targetId}`).toEqual({
            kind: "unavailable",
            targetId: row.targetId,
            reason: "owner-view-inactive",
          });
          inactiveIds.push(row.targetId);
        }
      }

      for (const unsupportedId of fixture.unsupportedTargetIds) {
        expect(
          timelineVisualTargetIds.includes(unsupportedId),
          `${label}: unsupported row ${unsupportedId}`,
        ).toBe(false);
        expect(
          anchorCount(surfaceRoot, unsupportedId),
          `${label}: unsupported ${unsupportedId}`,
        ).toBe(0);
        expect(
          resolver.resolve(unsupportedId),
          `${label}: unsupported resolve ${unsupportedId}`,
        ).toEqual({
          kind: "unavailable",
          targetId: unsupportedId,
          reason: "target-unmounted",
        });
      }

      const mountedAnchorIds = Array.from(
        surfaceRoot.querySelectorAll<HTMLElement>(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
      )
        .map((element) =>
          requirePresent(element.getAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE)),
        )
        .sort();
      expect(mountedAnchorIds, `${label}: exact mounted anchor inventory`).toEqual(
        timelineVisualTargetIds,
      );

      // Assessment surface (slide-quiz) never mounts visual presentation anchors.
      const quizSurfaceRoot = requiredElement<HTMLElement>(
        container,
        `[data-node="surface"][data-id="${fixture.quizSurfaceId}"]`,
      );
      expect(
        quizSurfaceRoot.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
        `${label}: assessment surface anchors`,
      ).toHaveLength(0);

      // Duplicate IDs remain an invariant failure in both mounts.
      const duplicate = document.createElement("div");
      duplicate.setAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE, fixture.tableId);
      surfaceRoot.append(duplicate);
      expect(() => resolver.resolve(fixture.tableId)).toThrow(/duplicate.*anchor/i);
      duplicate.remove();

      return {
        mountedAnchorIds,
        resolvedIds: resolvedIds.sort(),
        inactiveIds: inactiveIds.sort(),
      };
    };

    const previewReport = inspectMount(previewHost, "Author Preview");
    const learnerReport = inspectMount(learnerHost, "Learner Output");
    expect(previewReport).toEqual(learnerReport);

    // Authoring DOM must never be polluted with presentation target markers (including Gallery / Table / Quiz).
    expect(
      authoringHost.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
    ).toHaveLength(0);
  });

  it("preserves exact visual target identity across label editing, cloning and Layer switching", async () => {
    const fixture = createCompositeTargetMatrixFixture();
    const authoringEditor = new Editor({
      editable: true,
      extensions: createCourseDocumentAuthoringExtensions({
        composition: scaffoldApplication.authoring,
        editable: true,
      }),
      content: structuredClone(fixture.document),
    });

    let editedAndClonedDocument: JSONContent;
    let clonedLayerId: EmbeddedNodeId;
    let clonedProseId: EmbeddedNodeId;
    let clonedImageId: EmbeddedNodeId;
    let clonedTableId: EmbeddedNodeId;

    try {
      for (const edit of [
        { id: fixture.slideTitleId, label: "Renamed Slide Title" },
        { id: fixture.proseParagraphId, label: "Renamed Prose" },
        { id: fixture.imageBlockId, label: "Renamed Image" },
        { id: fixture.tableId, label: "Renamed Table" },
        { id: fixture.tabsLayoutId, label: "Renamed Nested Tabs" },
      ]) {
        const target = findNodePositionById(authoringEditor.state.doc, edit.id);
        const result = setSemanticLabelChecked({
          tr: authoringEditor.state.tr,
          target,
          value: edit.label,
        });
        expect(result.ok).toBe(true);
        if (result.ok) authoringEditor.view.dispatch(result.tr);
      }

      editedAndClonedDocument = structuredClone(authoringEditor.getJSON());
    } finally {
      authoringEditor.destroy();
    }

    const courseDoc = editedAndClonedDocument.content?.[0];
    const surface = courseDoc?.content?.find(
      (node) => node.type === "surface" && node.attrs?.["id"] === fixture.surfaceId,
    );
    const primaryRegion = surface?.content?.find(
      (node) => node.type === "region" && node.attrs?.["role"] === "primary",
    );
    const layerAJson = primaryRegion?.content?.[0];
    if (!courseDoc || !primaryRegion || !layerAJson) {
      throw new Error("Expected primary Region Layer A for cloning.");
    }
    const cloned = cloneJsonWithIdentityMap(layerAJson, {
      identityRewrites: scaffoldApplication.capabilities.contentIdentity.rewrites,
    });
    clonedLayerId = requirePresent(cloned.nodeIdChanges.get(fixture.layerAId));
    clonedProseId = requirePresent(cloned.nodeIdChanges.get(fixture.proseParagraphId));
    clonedImageId = requirePresent(cloned.nodeIdChanges.get(fixture.imageBlockId));
    clonedTableId = requirePresent(cloned.nodeIdChanges.get(fixture.tableId));
    expect(clonedLayerId).not.toBe(fixture.layerAId);
    expect(clonedProseId).not.toBe(fixture.proseParagraphId);
    expect(clonedImageId).not.toBe(fixture.imageBlockId);
    expect(clonedTableId).not.toBe(fixture.tableId);
    primaryRegion.content = [...(primaryRegion.content ?? []), cloned.content];

    const configuration: PresentationConfigurationV1 = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId: fixture.surfaceId,
          durationMs: 4_000,
          layerTracks: [
            {
              ownerId: fixture.primaryRegionId,
              initialLayerId: fixture.layerAId,
              switches: [
                { id: createEmbeddedDataId(), atMs: 1_000, layerId: fixture.layerBId },
                { id: createEmbeddedDataId(), atMs: 2_000, layerId: clonedLayerId },
              ],
            },
            {
              ownerId: fixture.tabOneSectionId,
              initialLayerId: fixture.tabOneLayerAId,
              switches: [],
            },
          ],
          actions: [
            instantRevealAction(fixture.slideTitleId, 100),
            instantRevealAction(fixture.proseParagraphId, 100),
            instantRevealAction(fixture.tableId, 100),
            instantRevealAction(fixture.layerBParagraphId, 1_100),
            instantRevealAction(fixture.layerBTableId, 1_100),
            instantRevealAction(clonedProseId, 2_100),
            instantRevealAction(clonedImageId, 2_100),
            instantRevealAction(clonedTableId, 2_100),
          ],
        },
        {
          surfaceId: fixture.quizSurfaceId,
          durationMs: 1_000,
          layerTracks: [],
          actions: [],
        },
      ],
    };
    courseDoc.attrs = { ...courseDoc.attrs, presentation: configuration };

    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: scaffoldApplication.authoring }),
    );
    const preparedCloned = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(editedAndClonedDocument),
      {
        capabilities: documentCapabilityLookupsFromCapabilities(scaffoldApplication.capabilities),
        authoringSchema: authoringEnv.schema,
      },
    );
    if (preparedCloned.isErr()) {
      throw new Error(
        `Expected cloned learner preparation to succeed: ${JSON.stringify(preparedCloned.error)}`,
      );
    }

    let runtimeEditor: TiptapEditor | null = null;
    const runtimeHost = createSizedHost();
    mountRoot(runtimeHost).render(
      <ScaffoldArtifactIdentityProvider artifactId="riz632-cloned-switch">
        <ScaffoldServicesProvider
          ports={{
            assessment: null,
            learnerActivity: null,
            learningEvents: null,
            media: {
              resolve: async () => FIXTURE_IMAGE_SVG,
              upload: async () => {
                throw new Error("Unexpected upload during clone/switch test.");
              },
            },
          }}
        >
          <AssessmentRuntimeProvider>
            <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
              <CourseDocumentRuntimeRenderer
                composition={scaffoldApplication.runtime}
                initialContent={preparedCloned.value.learnerContent}
                visibleSurfaceId={fixture.surfaceId}
                onReady={(readyEditor) => {
                  runtimeEditor = readyEditor;
                }}
              />
            </CourseThemeProvider>
          </AssessmentRuntimeProvider>
        </ScaffoldServicesProvider>
      </ScaffoldArtifactIdentityProvider>,
    );

    await waitForCondition(
      () =>
        runtimeEditor !== null &&
        anchorCount(runtimeHost, fixture.tableId) === 1 &&
        anchorCount(runtimeHost, clonedTableId) === 1 &&
        runtimeHost.querySelector(
          `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
        ) !== null,
      6_000,
    );

    const semanticSource = getRuntimeSemanticDocumentSourceForEditor(
      requirePresent<Editor>(runtimeEditor),
    );
    if (semanticSource.courseStructure.kind !== "slideshow") {
      throw new Error("Expected slideshow runtime structure.");
    }
    const projected = projectPresentationTimeline(
      fixture.surfaceId,
      semanticSource.semantics,
      configuration,
    );
    expect(projected.diagnostics).toEqual([]);
    const rowById = new Map(projected.rows.map((row) => [row.targetId, row]));
    expect(rowById.get(fixture.slideTitleId)?.label).toBe("Renamed Slide Title");
    expect(rowById.get(fixture.proseParagraphId)?.label).toBe("Renamed Prose");
    expect(rowById.get(fixture.tableId)?.label).toBe("Renamed Table");
    expect(rowById.get(clonedTableId)).toBeDefined();

    const compilation = compilePresentation({
      configuration,
      courseStructure: semanticSource.courseStructure,
      semanticSnapshot: semanticSource.semantics,
      controlCapabilities: getControlCapabilityCatalogueForEditor(
        requirePresent<Editor>(runtimeEditor),
      ),
    });
    if (compilation.isErr()) {
      throw new Error(`Expected compilation to succeed: ${compilation.error.reason}`);
    }
    const surfaceOutcome = compilation.value.surfaces.find(
      (candidate) => candidate.surfaceId === fixture.surfaceId,
    );
    if (surfaceOutcome?.status !== "playable") {
      throw new Error("Expected playable compiled Surface timeline.");
    }

    const surfaceRoot = requiredElement<HTMLElement>(
      runtimeHost,
      `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
    );
    const resolver = createVisualTargetResolver(surfaceRoot);
    const layerApplication = getPresentationLayerRuntimeForEditor(
      requirePresent<Editor>(runtimeEditor),
    ).createApplicationPort(surfaceRoot);
    const renderer = createPresentationVisualStateRenderer({
      resolver,
      driver: createAnimeVisualAnimationDriver(),
      layerApplication,
    });

    try {
      // Layer A active: original edited targets resolve; Layer B and cloned Layer C are owner-view-inactive.
      const atLayerA = renderer.apply(
        sceneAt(
          surfaceOutcome.program.visualProgram,
          surfaceOutcome.program.layerTracks,
          createPresentationPlaybackPosition(200, "after-actions"),
          "normal",
        ),
      );
      expect(resolver.resolve(fixture.slideTitleId)).toMatchObject({ kind: "resolved" });
      expect(resolver.resolve(fixture.tableId)).toMatchObject({ kind: "resolved" });
      expect(resolver.resolve(fixture.layerBTableId)).toEqual({
        kind: "unavailable",
        targetId: fixture.layerBTableId,
        reason: "owner-view-inactive",
      });
      expect(resolver.resolve(clonedTableId)).toEqual({
        kind: "unavailable",
        targetId: clonedTableId,
        reason: "owner-view-inactive",
      });
      expect(atLayerA.unavailableTargets).toEqual(
        expect.arrayContaining([
          { targetId: fixture.layerBTableId, reason: "owner-view-inactive" },
          { targetId: clonedTableId, reason: "owner-view-inactive" },
        ]),
      );

      // Switch to Layer B: Layer B resolves, Layer A & cloned Layer C are owner-view-inactive.
      renderer.apply(
        sceneAt(
          surfaceOutcome.program.visualProgram,
          surfaceOutcome.program.layerTracks,
          createPresentationPlaybackPosition(1_200, "after-actions"),
          "normal",
        ),
      );
      await waitForCondition(
        () =>
          surfaceRoot.querySelector(
            `[data-layer-id="${fixture.layerBId}"][data-layer-state="active"]`,
          ) !== null,
      );
      expect(resolver.resolve(fixture.layerBTableId)).toMatchObject({ kind: "resolved" });
      expect(resolver.resolve(fixture.tableId)).toEqual({
        kind: "unavailable",
        targetId: fixture.tableId,
        reason: "owner-view-inactive",
      });
      expect(resolver.resolve(clonedTableId)).toEqual({
        kind: "unavailable",
        targetId: clonedTableId,
        reason: "owner-view-inactive",
      });

      // Switch to cloned Layer C: cloned targets resolve with brand-new identities while originals stay inactive.
      renderer.apply(
        sceneAt(
          surfaceOutcome.program.visualProgram,
          surfaceOutcome.program.layerTracks,
          createPresentationPlaybackPosition(2_200, "after-actions"),
          "normal",
        ),
      );
      await waitForCondition(
        () =>
          surfaceRoot.querySelector(
            `[data-layer-id="${clonedLayerId}"][data-layer-state="active"]`,
          ) !== null,
      );
      for (const clonedId of [clonedProseId, clonedImageId, clonedTableId]) {
        expect(anchorCount(surfaceRoot, clonedId)).toBe(1);
        const resolved = resolver.resolve(clonedId);
        expect(resolved).toMatchObject({ kind: "resolved", targetId: clonedId });
        if (resolved.kind === "resolved") {
          expect(resolved.element).toHaveAttribute("data-presentation-availability", "available");
          expect(resolved.element.style.opacity).toBe("1");
        }
      }
      expect(resolver.resolve(fixture.tableId)).toEqual({
        kind: "unavailable",
        targetId: fixture.tableId,
        reason: "owner-view-inactive",
      });
      expect(requirePresent<Editor>(runtimeEditor).getHTML()).not.toContain(
        PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE,
      );
    } finally {
      renderer.dispose();
    }
  });

  it("excludes hidden slide_title on full-bleed default and optional slideTitle.enabled=false from Timeline and mounted Author Preview/Learner anchors, then restores them when toggled back on", async () => {
    const fullBleedSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const fullBleedTitleId = createEmbeddedNodeId();
    const contentSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const contentTitleId = createEmbeddedNodeId();
    const contentBodyId = createEmbeddedNodeId();
    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: scaffoldApplication.authoring }),
    );
    const mediaServices: ScaffoldLearnerHostServices = {
      media: {
        resolve: async () => FIXTURE_IMAGE_SVG,
        upload: async () => {
          throw new Error("Unexpected upload during hidden slide_title browser test.");
        },
      },
    };

    const buildSingleSurfaceDocument = (surface: JSONContent): JSONContent => {
      const surfaceId = EmbeddedNodeIdSchema.parse(surface.attrs?.["id"]);
      const doc = createScaffoldDocumentContent({
        mode: "slideshow",
        surfaceId,
        initialCourseSectionTitle: "Hidden slide titles",
      });
      const courseDoc = doc.content?.[0];
      if (courseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
      const courseSection = courseDoc.content?.find((node) => node.type === "courseSection");
      if (!courseSection) throw new Error("Expected Course Section.");
      assignMissingIds(surface);
      courseDoc.content = [courseSection, surface];
      return doc;
    };

    const buildFullBleedDocument = (titleEnabled: boolean): JSONContent => {
      const fullBleed = slideFullBleedImageSurfaceDefinition.createSurface({
        surfaceId: fullBleedSurfaceId,
      });
      if (titleEnabled) {
        fullBleed.attrs = {
          ...fullBleed.attrs,
          settings: {
            ...readFixtureSettings(fullBleed.attrs?.["settings"]),
            slideTitle: { enabled: true },
          },
        };
      }
      const fullBleedTitle = fullBleed.content?.find((node) => node.type === "slide_title");
      if (!fullBleedTitle) throw new Error("Expected full-bleed slide_title.");
      fullBleedTitle.attrs = { ...fullBleedTitle.attrs, id: fullBleedTitleId };
      fullBleedTitle.content = [{ type: "text", text: "Full-bleed Overlay Title" }];
      return buildSingleSurfaceDocument(fullBleed);
    };

    const buildOptionalContentDocument = (titleEnabled: boolean): JSONContent => {
      const content = slideContentSurfaceDefinition.createSurface({ surfaceId: contentSurfaceId });
      content.attrs = {
        ...content.attrs,
        settings: {
          ...readFixtureSettings(content.attrs?.["settings"]),
          slideTitle: { enabled: titleEnabled },
        },
      };
      const contentTitle = content.content?.find((node) => node.type === "slide_title");
      const contentRegion = content.content?.find((node) => node.type === "region");
      if (!contentTitle || !contentRegion) throw new Error("Expected slide-content slots.");
      contentTitle.attrs = { ...contentTitle.attrs, id: contentTitleId };
      contentTitle.content = [{ type: "text", text: "Optional Content Title" }];
      contentRegion.content = [
        createLayerWithContent([
          {
            type: "paragraph",
            attrs: { id: contentBodyId },
            content: [{ type: "text", text: "Visible body target" }],
          },
        ]),
      ];
      return buildSingleSurfaceDocument(content);
    };

    const verifySurfaceInPreviewAndLearner = async ({
      doc,
      surfaceId,
      titleId,
      expectedVisible,
      extraExpectedTargetId,
    }: {
      readonly doc: JSONContent;
      readonly surfaceId: SurfaceId;
      readonly titleId: EmbeddedNodeId;
      readonly expectedVisible: boolean;
      readonly extraExpectedTargetId?: EmbeddedNodeId;
    }) => {
      const parsedDocument = ScaffoldDocumentContentSchema.parse(doc);
      const learnerPreparation = prepareLearnerContent(parsedDocument, {
        capabilities: documentCapabilityLookupsFromCapabilities(scaffoldApplication.capabilities),
        authoringSchema: authoringEnv.schema,
      });
      if (learnerPreparation.isErr()) {
        throw new Error(`Learner preparation failed: ${JSON.stringify(learnerPreparation.error)}`);
      }
      const compilation = buildCompilationSnapshot(
        learnerPreparation.value.canonicalDocument,
        1,
        authoringEnv.schema,
        scaffoldApplication.authoring.documentTree,
      );

      expect(compilation.documentTree.diagnostics).toEqual([]);
      expect(compilation.documentTree.itemById.get(titleId)).toMatchObject({
        id: titleId,
        kind: "rich-text",
        nodeType: "slide_title",
        presentation: {
          actionIds: expectedVisible ? ["reveal", "hide", "emphasize"] : [],
          disabledReason: null,
        },
      });

      const unaddressedTimeline = projectPresentationTimeline(
        surfaceId,
        compilation.documentTree,
        null,
      );
      expect(unaddressedTimeline.rows.some((row) => row.targetId === titleId)).toBe(
        expectedVisible,
      );

      const addressedConfig: PresentationConfigurationV1 = {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId,
            durationMs: 2_000,
            layerTracks: [],
            actions: [instantRevealAction(titleId, 100)],
          },
        ],
      };
      const addressedTimeline = projectPresentationTimeline(
        surfaceId,
        compilation.documentTree,
        addressedConfig,
      );
      if (expectedVisible) {
        expect(addressedTimeline.diagnostics).toEqual([]);
      } else {
        expect(addressedTimeline.diagnostics).toMatchObject([
          {
            reason: "visual-capability-not-declared",
            surfaceId,
            targetId: titleId,
            capabilityId: "reveal",
          },
        ]);
      }

      const preparedPreview = await prepareAuthorPreview(
        { document: parsedDocument, revision: 1, surfaceId },
        {
          prepareLearnerContent: (input) =>
            prepareLearnerContent(input, {
              capabilities: documentCapabilityLookupsFromCapabilities(
                scaffoldApplication.capabilities,
              ),
              authoringSchema: authoringEnv.schema,
            }),
          buildCompilationSnapshot: (inputDoc, revision) =>
            buildCompilationSnapshot(
              inputDoc,
              revision,
              authoringEnv.schema,
              scaffoldApplication.authoring.documentTree,
            ),
          fallbackServices: mediaServices,
          loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
        },
        null,
      );
      if (preparedPreview.isErr()) {
        throw new Error(`Preview preparation failed: ${preparedPreview.error.reason}`);
      }

      const previewHost = createSizedHost();
      const learnerHost = createSizedHost();
      const previewRoot = createRoot(previewHost);
      const learnerRoot = createRoot(learnerHost);
      try {
        previewRoot.render(
          <ScaffoldAuthorPreviewApp
            bootstrap={{
              artifactId: `riz632-title-preview-${surfaceId}-${String(expectedVisible)}`,
              title: "Hidden title check",
              mode: "slideshow",
              publication: {
                status: "supported",
                learnerContent: preparedPreview.value.content.learnerContent,
              },
            }}
            composition={scaffoldApplication.runtime}
            services={preparedPreview.value.services}
            slideshowSizing="contained"
            authorPreviewRuntimeMount={{
              initialSurfaceId: surfaceId,
              executionEnabled: true,
              ...(preparedPreview.value.program
                ? { programSource: preparedPreview.value.program }
                : {}),
              onSurfaceChangeRequest: () => undefined,
            }}
          />,
        );
        learnerRoot.render(
          <ScaffoldLearnerApp
            bootstrap={{
              artifactId: `riz632-title-learner-${surfaceId}-${String(expectedVisible)}`,
              title: "Hidden title check",
              mode: "slideshow",
              publication: {
                status: "supported",
                learnerContent: learnerPreparation.value.learnerContent,
              },
            }}
            composition={scaffoldApplication.runtime}
            services={mediaServices}
            slideshowSizing="contained"
          />,
        );

        for (const [label, host] of [
          ["Author Preview", previewHost],
          ["Learner Output", learnerHost],
        ] as const) {
          await waitForCondition(() => {
            const root = host.querySelector<HTMLElement>(
              `[data-node="surface"][data-id="${surfaceId}"]`,
            );
            if (!root) return false;
            if (anchorCount(root, surfaceId) !== 1) return false;
            if (extraExpectedTargetId && anchorCount(root, extraExpectedTargetId) !== 1) {
              return false;
            }
            return root.querySelector('[data-slot="slide-title"]') !== null;
          }, 6_000);

          const surfaceRoot = requiredElement<HTMLElement>(
            host,
            `[data-node="surface"][data-id="${surfaceId}"]`,
          );
          const titleElement = requiredElement<HTMLElement>(
            surfaceRoot,
            '[data-slot="slide-title"]',
          );
          const resolver = createVisualTargetResolver(surfaceRoot);

          if (expectedVisible) {
            expect(getComputedStyle(titleElement).display, `${label} visible display`).not.toBe(
              "none",
            );
            expect(anchorCount(surfaceRoot, titleId), `${label} visible anchor`).toBe(1);
            const resolved = resolver.resolve(titleId);
            expect(resolved, `${label} visible resolve`).toMatchObject({
              kind: "resolved",
              targetId: titleId,
            });
            if (resolved.kind === "resolved") {
              expect(resolved.element, `${label} visible element`).toBe(titleElement);
            }
          } else {
            expect(getComputedStyle(titleElement).display, `${label} hidden display`).toBe("none");
            expect(anchorCount(surfaceRoot, titleId), `${label} hidden anchor`).toBe(0);
            expect(resolver.resolve(titleId), `${label} hidden resolve`).toEqual({
              kind: "unavailable",
              targetId: titleId,
              reason: "target-unmounted",
            });
          }
        }
      } finally {
        previewRoot.unmount();
        learnerRoot.unmount();
        previewHost.remove();
        learnerHost.remove();
      }
    };

    await verifySurfaceInPreviewAndLearner({
      doc: buildFullBleedDocument(false),
      surfaceId: fullBleedSurfaceId,
      titleId: fullBleedTitleId,
      expectedVisible: false,
    });
    await verifySurfaceInPreviewAndLearner({
      doc: buildOptionalContentDocument(false),
      surfaceId: contentSurfaceId,
      titleId: contentTitleId,
      expectedVisible: false,
      extraExpectedTargetId: contentBodyId,
    });

    await verifySurfaceInPreviewAndLearner({
      doc: buildFullBleedDocument(true),
      surfaceId: fullBleedSurfaceId,
      titleId: fullBleedTitleId,
      expectedVisible: true,
    });
    await verifySurfaceInPreviewAndLearner({
      doc: buildOptionalContentDocument(true),
      surfaceId: contentSurfaceId,
      titleId: contentTitleId,
      expectedVisible: true,
      extraExpectedTargetId: contentBodyId,
    });
  });

  it("matches semantic eligibility in Chromium across traversal-closing parents, registry overrides, lazy fallbacks, inactive Layers, and private feedback popovers", async () => {
    const opaqueType = "browser_opaque_container";
    const lazyDisabledType = "browser_lazy_disabled";
    const lazyEligibleType = "browser_lazy_eligible";

    const opaqueDef = defineBlock({ nodeType: opaqueType, title: "Opaque container" });
    const lazyDisabledDef = defineBlock({
      nodeType: lazyDisabledType,
      title: "Lazy disabled",
      documentTree: { presentation: { actionIds: ["reveal"], disabledReason: "Locked" } },
    });
    const lazyEligibleDef = defineBlock({ nodeType: lazyEligibleType, title: "Lazy eligible" });

    let releaseLazy!: () => void;
    const lazyGate = new Promise<void>((resolve) => {
      releaseLazy = resolve;
    });

    const OpaqueNode = Node.create({
      name: opaqueType,
      group: `block ${COURSE_BLOCK_CONTENT}`,
      content: "block+",
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: `div[data-node="${opaqueType}"]` }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": opaqueType },
        0,
      ],
      addNodeView: () =>
        createBlockRuntimeNodeView({
          definition: opaqueDef,
          view: {
            component: () => (
              <div data-browser-opaque="">
                <NodeViewContent />
              </div>
            ),
          },
        }),
    });

    const makeLazyNode = (nodeType: string, def: ReturnType<typeof defineBlock>) =>
      Node.create({
        name: nodeType,
        group: `block ${COURSE_BLOCK_CONTENT}`,
        atom: true,
        addAttributes: () => ({ id: { default: null } }),
        parseHTML: () => [{ tag: `div[data-node="${nodeType}"]` }],
        renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-node": nodeType }],
        addNodeView: () =>
          createLazyRuntimeBlockNodeView({
            definition: def,
            nodeType,
            fallback: () => <div data-browser-lazy-fallback={nodeType}>Loading</div>,
            loadView: async () => {
              await lazyGate;
              return { default: () => <div data-browser-lazy-loaded={nodeType}>Loaded</div> };
            },
          }),
      });

    const baseLookup = runtimeComposition.documentTree;
    const overriddenLookup: DocumentTreeDefinitionLookup = Object.freeze({
      blocks: Object.freeze({
        get: (nodeType: string): DocumentTreeBlockDefinition | undefined => {
          if (nodeType === "table") {
            return {
              nodeType: "table",
              title: "Table",
              isAssessment: false,
              documentTree: {
                presentation: { actionIds: ["reveal"], disabledReason: "Table overridden off" },
              },
            };
          }
          if (nodeType === opaqueType) {
            return { nodeType, title: opaqueDef.title, isAssessment: false };
          }
          if (nodeType === lazyDisabledType) {
            return {
              nodeType,
              title: lazyDisabledDef.title,
              isAssessment: false,
              ...(lazyDisabledDef.documentTree
                ? { documentTree: lazyDisabledDef.documentTree }
                : {}),
            };
          }
          if (nodeType === lazyEligibleType) {
            return { nodeType, title: lazyEligibleDef.title, isAssessment: false };
          }
          return baseLookup.blocks.get(nodeType);
        },
      }),
      layouts: Object.freeze({
        get: (variant: string): DocumentTreeLayoutDefinition | undefined => {
          if (variant === "tabs") {
            const tabsBase = requirePresent(baseLookup.layouts.get("tabs"));
            return {
              ...tabsBase,
              documentTree: { ...tabsBase.documentTree, presentation: { actionIds: [] } },
            };
          }
          return baseLookup.layouts.get(variant);
        },
      }),
      surfaces: baseLookup.surfaces,
    });

    const customRuntimeComposition = {
      ...runtimeComposition,
      capabilities: {
        ...runtimeComposition.capabilities,
        blocks: {
          registry: createBlockRegistry([
            ...runtimeComposition.capabilities.blocks.registry.definitions,
            opaqueDef,
            lazyDisabledDef,
            lazyEligibleDef,
          ]),
        },
        documentTree: overriddenLookup,
      },
      blocks: {
        extensions: [
          ...runtimeComposition.blocks.extensions,
          OpaqueNode,
          makeLazyNode(lazyDisabledType, lazyDisabledDef),
          makeLazyNode(lazyEligibleType, lazyEligibleDef),
        ],
      },
      documentTree: overriddenLookup,
    };

    const surfaceId = createEmbeddedNodeId() as SurfaceId;
    const primaryRegionId = createEmbeddedNodeId();
    const layerAId = createEmbeddedNodeId();
    const layerBId = createEmbeddedNodeId();
    const overriddenTableId = createEmbeddedNodeId();
    const opaqueId = createEmbeddedNodeId();
    const nestedTableId = createEmbeddedNodeId();
    const nestedCalloutId = createEmbeddedNodeId();
    const nestedParagraphId = createEmbeddedNodeId();
    const lazyDisabledId = createEmbeddedNodeId();
    const lazyEligibleId = createEmbeddedNodeId();
    const inactiveParagraphId = createEmbeddedNodeId();
    const overriddenTabsId = createEmbeddedNodeId();
    const tabSectionId = createEmbeddedNodeId();

    const makeTable = (id: EmbeddedNodeId): JSONContent => {
      const node: JSONContent = requirePresent(tableBlockDefinition.insert).content();
      node.attrs = { ...node.attrs, id };
      return node;
    };

    const surface = slideTwoColumnsSurfaceDefinition.createSurface({ surfaceId });
    const primaryRegion = surface.content?.find(
      (node) => node.type === "region" && node.attrs?.["role"] === "primary",
    );
    const secondaryRegion = surface.content?.find(
      (node) => node.type === "region" && node.attrs?.["role"] === "secondary",
    );
    if (!primaryRegion || !secondaryRegion) throw new Error("Expected two-column regions.");
    primaryRegion.attrs = { ...primaryRegion.attrs, id: primaryRegionId };
    primaryRegion.content = [
      createLayerWithContent(
        [
          makeTable(overriddenTableId),
          { type: lazyDisabledType, attrs: { id: lazyDisabledId } },
          { type: lazyEligibleType, attrs: { id: lazyEligibleId } },
          {
            type: opaqueType,
            attrs: { id: opaqueId },
            content: [
              makeTable(nestedTableId),
              callout(nestedCalloutId),
              {
                type: "paragraph",
                attrs: { id: nestedParagraphId },
                content: [{ type: "text", text: "Opaque nested prose" }],
              },
            ],
          },
        ],
        { createId: () => layerAId },
      ),
      createLayerWithContent(
        [
          {
            type: "paragraph",
            attrs: { id: inactiveParagraphId },
            content: [{ type: "text", text: "Inactive layer prose" }],
          },
        ],
        { createId: () => layerBId },
      ),
    ];
    secondaryRegion.content = [
      createLayerWithContent([
        {
          type: "layout",
          attrs: { id: overriddenTabsId, variant: "tabs", options: { variant: "default" } },
          content: [
            {
              type: "section",
              attrs: { id: tabSectionId, options: { label: "Tab A" } },
              content: [createLayerWithContent([{ type: "paragraph" }])],
            },
          ],
        },
      ]),
    ];

    const doc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId,
      initialCourseSectionTitle: "Chromium eligibility",
    });
    const courseDoc = doc.content?.[0];
    if (courseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const courseSection = courseDoc.content?.find((node) => node.type === "courseSection");
    if (!courseSection) throw new Error("Expected Course Section.");
    assignMissingIds(surface);
    courseDoc.attrs = {
      ...courseDoc.attrs,
      presentation: {
        schemaVersion: 1,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId,
            durationMs: 2_000,
            layerTracks: [{ ownerId: primaryRegionId, initialLayerId: layerAId, switches: [] }],
            actions: [],
          },
        ],
      } satisfies PresentationConfigurationV1,
    };
    courseDoc.content = [courseSection, surface];

    const host = createSizedHost();
    const feedbackParagraphId = createEmbeddedNodeId();
    mountRoot(host).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <CourseDocumentRuntimeRenderer
          composition={customRuntimeComposition}
          initialContent={doc}
          visibleSurfaceId={surfaceId}
        />
        <RichFeedbackRuntimePopover
          triggerLabel="Inspect feedback"
          feedback={{
            kind: "rich-text",
            document: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  attrs: { id: feedbackParagraphId },
                  content: [{ type: "text", text: "Private popover explanation" }],
                },
              ],
            },
          }}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () =>
        host.querySelector(`[data-browser-lazy-fallback="${lazyEligibleType}"]`) !== null &&
        host.querySelector(`[data-browser-lazy-fallback="${lazyDisabledType}"]`) !== null,
      6_000,
    );

    const surfaceRoot = requiredElement<HTMLElement>(
      host,
      `[data-node="surface"][data-id="${surfaceId}"]`,
    );
    const resolver = createVisualTargetResolver(surfaceRoot);

    const assertState = () => {
      expect(anchorCount(surfaceRoot, opaqueId)).toBe(1);
      expect(anchorCount(surfaceRoot, lazyEligibleId)).toBe(1);
      expect(anchorCount(surfaceRoot, tabSectionId)).toBe(1);
      expect(resolver.resolve(inactiveParagraphId)).toEqual({
        kind: "unavailable",
        targetId: inactiveParagraphId,
        reason: "owner-view-inactive",
      });

      for (const excludedId of [
        overriddenTableId,
        overriddenTabsId,
        lazyDisabledId,
        nestedTableId,
        nestedCalloutId,
        nestedParagraphId,
      ]) {
        expect(anchorCount(surfaceRoot, excludedId), `excluded ${excludedId}`).toBe(0);
        expect(resolver.resolve(excludedId), `resolve ${excludedId}`).toEqual({
          kind: "unavailable",
          targetId: excludedId,
          reason: "target-unmounted",
        });
      }
    };

    // Check while lazy blocks are rendering Suspense fallbacks, then after load.
    assertState();
    releaseLazy();
    await waitForCondition(
      () =>
        host.querySelector(`[data-browser-lazy-loaded="${lazyEligibleType}"]`) !== null &&
        host.querySelector(`[data-browser-lazy-loaded="${lazyDisabledType}"]`) !== null,
      6_000,
    );
    assertState();

    // Open private feedback popover and verify zero stray presentation target markers.
    const feedbackButton = requiredElement<HTMLButtonElement>(
      host,
      'button[aria-label="Inspect feedback"]',
    );
    feedbackButton.click();
    await waitForCondition(() =>
      document.body.textContent?.includes("Private popover explanation"),
    );
    expect(
      document.body.querySelector(
        `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${feedbackParagraphId}"]`,
      ),
    ).toBeNull();
  });

  it("aligns Gallery and Annotated Figure positive and negative eligibility across Author Preview, Learner Output, compiler, and timeline projection in Chromium", async () => {
    const opaqueType = "browser_opaque_figure_container";
    const opaqueDef = defineBlock({ nodeType: opaqueType, title: "Opaque figure container" });
    const OpaqueFigureContainerNode = Node.create({
      name: opaqueType,
      group: `block ${COURSE_BLOCK_CONTENT}`,
      content: "block+",
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: `div[data-node="${opaqueType}"]` }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": opaqueType },
        0,
      ],
      addNodeView: () =>
        createBlockRuntimeNodeView({
          definition: opaqueDef,
          view: {
            component: () => (
              <div data-browser-opaque-figure="">
                <NodeViewContent />
              </div>
            ),
          },
        }),
    });

    const mediaServices: ScaffoldLearnerHostServices = {
      media: {
        resolve: async () => FIXTURE_IMAGE_SVG,
        upload: async () => {
          throw new Error("Unexpected upload during Gallery & Annotated Figure marker test.");
        },
      },
    };
    const makeGalleryItem = (id: EmbeddedNodeId, label: string): JSONContent => ({
      type: GALLERY_ITEM_NODE,
      attrs: {
        id,
        data: emptyGalleryItemData({
          image: { mode: "managed", mediaId: `gallery-fixture-${id}`, alt: label },
        }),
      },
    });
    const makeFigure = (
      id: EmbeddedNodeId,
      source: { mode: "managed"; mediaId: string } | null,
      annotations: readonly { id: EmbeddedNodeId; title: string; x: number; y: number }[],
      captionDisplay: "list" | "popover" = "popover",
    ): JSONContent => ({
      type: ANNOTATED_FIGURE_NODE,
      attrs: {
        id,
        data: emptyAnnotatedFigureData({ source, alt: `Figure ${id}`, captionDisplay }),
      },
      content: [
        { type: ANNOTATED_FIGURE_CANVAS_NODE },
        {
          type: ANNOTATED_FIGURE_LEGEND_NODE,
          content: annotations.map((annotation) => ({
            type: ANNOTATED_FIGURE_ANNOTATION_NODE,
            attrs: {
              id: annotation.id,
              title: annotation.title,
              x: annotation.x,
              y: annotation.y,
            },
            content: [{ type: "paragraph", content: [{ type: "text", text: annotation.title }] }],
          })),
        },
      ],
    });
    const makeSlide = (surfaceId: SurfaceId, block: JSONContent): JSONContent => {
      const slide = slideContentSurfaceDefinition.createSurface({ surfaceId });
      const slideRegion = slide.content?.find((node) => node.type === "region");
      if (!slideRegion) throw new Error("Expected Slide Content region.");
      slideRegion.content = [createLayerWithContent([block])];
      assignMissingIds(slide);
      return slide;
    };

    // 1. Positive case in real default Author Preview, Learner Output, and Authoring.
    const posGridSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const posCarouselSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const posPinSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const posFallbackSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const posGridItemA = createEmbeddedNodeId();
    const posGridItemB = createEmbeddedNodeId();
    const posCarouselItemA = createEmbeddedNodeId();
    const posCarouselItemB = createEmbeddedNodeId();
    const posPinA = createEmbeddedNodeId();
    const posPinB = createEmbeddedNodeId();
    const posFallbackA = createEmbeddedNodeId();

    const positiveDoc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: posGridSurfaceId,
      initialCourseSectionTitle: "Positive gallery & figure",
    });
    const posCourseDoc = positiveDoc.content?.[0];
    if (posCourseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const posCourseSection = posCourseDoc.content?.find((node) => node.type === "courseSection");
    if (!posCourseSection) throw new Error("Expected Course Section.");
    posCourseDoc.content = [
      posCourseSection,
      makeSlide(posGridSurfaceId, {
        type: GALLERY_NODE,
        attrs: { id: createEmbeddedNodeId(), data: emptyGalleryData({ layout: "grid" }) },
        content: [makeGalleryItem(posGridItemA, "Grid A"), makeGalleryItem(posGridItemB, "Grid B")],
      }),
      makeSlide(posCarouselSurfaceId, {
        type: GALLERY_NODE,
        attrs: { id: createEmbeddedNodeId(), data: emptyGalleryData({ layout: "carousel" }) },
        content: [
          makeGalleryItem(posCarouselItemA, "Carousel A"),
          makeGalleryItem(posCarouselItemB, "Carousel B"),
        ],
      }),
      makeSlide(
        posPinSurfaceId,
        makeFigure(
          createEmbeddedNodeId(),
          { mode: "managed", mediaId: "pos-figure" },
          [
            { id: posPinA, title: "Pin A", x: 30, y: 40 },
            { id: posPinB, title: "Pin B", x: 70, y: 60 },
          ],
          "popover",
        ),
      ),
      makeSlide(
        posFallbackSurfaceId,
        makeFigure(
          createEmbeddedNodeId(),
          null,
          [{ id: posFallbackA, title: "Fallback A", x: 45, y: 55 }],
          "popover",
        ),
      ),
    ];

    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: scaffoldApplication.authoring }),
    );
    const parsedPositive = ScaffoldDocumentContentSchema.parse(positiveDoc);
    const positivePreviewPrepared = await prepareAuthorPreview(
      { document: parsedPositive, revision: 1, surfaceId: posPinSurfaceId },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: documentCapabilityLookupsFromCapabilities(
              scaffoldApplication.capabilities,
            ),
            authoringSchema: authoringEnv.schema,
          }),
        buildCompilationSnapshot: (inputDoc, revision) =>
          buildCompilationSnapshot(
            inputDoc,
            revision,
            authoringEnv.schema,
            scaffoldApplication.authoring.documentTree,
          ),
        fallbackServices: mediaServices,
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
      },
      null,
    );
    if (positivePreviewPrepared.isErr()) {
      throw new Error(`Positive preview failed: ${positivePreviewPrepared.error.reason}`);
    }
    const positiveLearnerPrepared = prepareLearnerContent(parsedPositive, {
      capabilities: documentCapabilityLookupsFromCapabilities(scaffoldApplication.capabilities),
      authoringSchema: authoringEnv.schema,
    });
    if (positiveLearnerPrepared.isErr()) {
      throw new Error(`Positive learner prep failed: ${positiveLearnerPrepared.error.reason}`);
    }

    const posPreviewHost = createSizedHost();
    const posLearnerHost = createSizedHost();
    const posAuthoringHost = createSizedHost();
    let posAuthoringEditor: TiptapEditor | null = null;
    mountRoot(posPreviewHost).render(
      <ScaffoldAuthorPreviewApp
        bootstrap={{
          artifactId: "riz632-pos-preview",
          title: "Positive preview",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: positivePreviewPrepared.value.content.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={positivePreviewPrepared.value.services}
        slideshowSizing="contained"
        authorPreviewRuntimeMount={{
          initialSurfaceId: posPinSurfaceId,
          executionEnabled: true,
          onSurfaceChangeRequest: () => undefined,
        }}
      />,
    );
    mountRoot(posLearnerHost).render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "riz632-pos-learner",
          title: "Positive learner",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: positiveLearnerPrepared.value.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={mediaServices}
        slideshowSizing="contained"
      />,
    );
    mountRoot(posAuthoringHost).render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <ScaffoldServicesProvider ports={mediaServices}>
            <CourseDocumentEditor
              composition={authoringComposition}
              source={{ mode: "document", content: structuredClone(positiveDoc) }}
              editable={true}
              onReady={(readyEditor) => {
                posAuthoringEditor = readyEditor;
              }}
            />
          </ScaffoldServicesProvider>
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    await waitForCondition(
      () =>
        posAuthoringEditor !== null &&
        posPreviewHost.querySelector(`[data-pin="${posPinA}"]`) !== null &&
        posLearnerHost.querySelector(`[data-pin="${posPinA}"]`) !== null,
      6_000,
    );

    for (const [label, host] of [
      ["Author Preview", posPreviewHost],
      ["Learner Output", posLearnerHost],
    ] as const) {
      for (const [slideId, ids] of [
        [posGridSurfaceId, [posGridItemA, posGridItemB]],
        [posCarouselSurfaceId, [posCarouselItemA, posCarouselItemB]],
        [posPinSurfaceId, [posPinA, posPinB]],
        [posFallbackSurfaceId, [posFallbackA]],
      ] as const) {
        const slideRoot = requiredElement<HTMLElement>(
          host,
          `[data-node="surface"][data-id="${slideId}"]`,
        );
        for (const id of ids) {
          expect(anchorCount(slideRoot, id), `${label} positive ${id}`).toBe(1);
          expect(
            createVisualTargetResolver(slideRoot).resolve(id),
            `${label} resolve ${id}`,
          ).toMatchObject({ kind: "resolved", targetId: id });
        }
      }
    }

    // Opening Lightbox on Author Preview Annotated Figure must not create duplicate markers in document.
    const previewPinExpand = requiredElement<HTMLButtonElement>(
      posPreviewHost,
      `[data-node="surface"][data-id="${posPinSurfaceId}"] button[aria-label="Expand annotated figure"]`,
    );
    previewPinExpand.click();
    await waitForCondition(
      () =>
        document.body.querySelector('[role="dialog"][aria-label="Annotated figure viewer"]') !==
        null,
    );
    expect(
      document.body.querySelectorAll(
        `[role="dialog"][aria-label="Annotated figure viewer"] [${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`,
      ),
    ).toHaveLength(0);
    // Close lightbox before next mount checks.
    const closeLightbox = document.body.querySelector<HTMLButtonElement>(
      '[role="dialog"][aria-label="Annotated figure viewer"] button[aria-label="Close viewer"]',
    );
    closeLightbox?.click();

    // Authoring DOM must stay completely free of presentation target markers.
    expect(
      posAuthoringHost.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
    ).toHaveLength(0);
    expect(requirePresent<Editor>(posAuthoringEditor).getHTML()).not.toContain(
      PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE,
    );

    // 2. Negative case: traversal-closing parent + overrides (disabledReason, empty actionIds, omitted child)
    //    + disabled animate action consistency across timeline projection, compiler, Author Preview, and Learner Output.
    const negSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const negGallerySurfaceId = createEmbeddedNodeId() as SurfaceId;
    const negFigureSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const negFallbackSurfaceId = createEmbeddedNodeId() as SurfaceId;
    const negOpaqueId = createEmbeddedNodeId();
    const negOpaqueGalleryItem = createEmbeddedNodeId();
    const negOpaquePin = createEmbeddedNodeId();
    const negOpaqueFallback = createEmbeddedNodeId();
    const negEligibleGalleryItem = createEmbeddedNodeId();
    const negDisabledGalleryItem = createEmbeddedNodeId();
    const negEmptyGalleryItem = createEmbeddedNodeId();
    const negOmittedGalleryItem = createEmbeddedNodeId();
    const negEligiblePin = createEmbeddedNodeId();
    const negDisabledPin = createEmbeddedNodeId();
    const negEmptyPin = createEmbeddedNodeId();
    const negOmittedPin = createEmbeddedNodeId();
    const negEligibleFallback = createEmbeddedNodeId();
    const negDisabledFallback = createEmbeddedNodeId();

    const negDisabledIds = new Set<string>([
      negDisabledGalleryItem,
      negDisabledPin,
      negDisabledFallback,
    ]);
    const negEmptyIds = new Set<string>([negEmptyGalleryItem, negEmptyPin]);
    const negOmittedIds = new Set<string>([negOmittedGalleryItem, negOmittedPin]);

    const baseRuntimeLookup = runtimeComposition.documentTree;
    const negLookup: DocumentTreeDefinitionLookup = Object.freeze({
      blocks: Object.freeze({
        get: (nodeType: string): DocumentTreeBlockDefinition | undefined => {
          if (nodeType === opaqueType) {
            return { nodeType, title: opaqueDef.title, isAssessment: false };
          }
          if (nodeType === GALLERY_NODE || nodeType === ANNOTATED_FIGURE_NODE) {
            const baseDef = requirePresent(baseRuntimeLookup.blocks.get(nodeType));
            const baseProject =
              nodeType === GALLERY_NODE
                ? requirePresent(galleryDocumentTree.projectChildren)
                : requirePresent(annotatedFigureDocumentTree.projectChildren);
            return {
              ...baseDef,
              documentTree: {
                ...baseDef.documentTree,
                projectChildren: (input) =>
                  Object.freeze(
                    baseProject(input).flatMap((child) => {
                      const childNode = input.owner.nodeAt(child.relativePos);
                      const childId = String(childNode?.attrs["id"] ?? "");
                      if (negOmittedIds.has(childId)) return [];
                      if (negDisabledIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({
                              actionIds: ["reveal", "hide", "emphasize"] as const,
                              disabledReason: "Locked by override",
                            }),
                          }),
                        ];
                      }
                      if (negEmptyIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({ actionIds: [] as const }),
                          }),
                        ];
                      }
                      return [child];
                    }),
                  ),
              },
            };
          }
          return baseRuntimeLookup.blocks.get(nodeType);
        },
      }),
      layouts: baseRuntimeLookup.layouts,
      surfaces: baseRuntimeLookup.surfaces,
    });

    const negRuntimeComposition = {
      ...runtimeComposition,
      capabilities: {
        ...runtimeComposition.capabilities,
        blocks: {
          registry: createBlockRegistry([
            ...runtimeComposition.capabilities.blocks.registry.definitions,
            opaqueDef,
          ]),
        },
        documentTree: negLookup,
      },
      blocks: {
        extensions: [...runtimeComposition.blocks.extensions, OpaqueFigureContainerNode],
      },
      documentTree: negLookup,
    };

    const disabledPinActionId = createEmbeddedDataId();
    const eligiblePinActionId = createEmbeddedDataId();
    const negPresentation: PresentationConfigurationV1 = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        { surfaceId: negSurfaceId, durationMs: 2_000, layerTracks: [], actions: [] },
        { surfaceId: negGallerySurfaceId, durationMs: 2_000, layerTracks: [], actions: [] },
        {
          surfaceId: negFigureSurfaceId,
          durationMs: 2_000,
          layerTracks: [],
          actions: [
            {
              kind: "animate",
              id: disabledPinActionId,
              targetId: negDisabledPin,
              isEnabled: true,
              atMs: 200,
              visual: { kind: "reveal", transition: { kind: "instant" } },
            },
            {
              kind: "animate",
              id: eligiblePinActionId,
              targetId: negEligiblePin,
              isEnabled: true,
              atMs: 400,
              visual: { kind: "reveal", transition: { kind: "instant" } },
            },
          ],
        },
        { surfaceId: negFallbackSurfaceId, durationMs: 2_000, layerTracks: [], actions: [] },
      ],
    };

    const negDoc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: negSurfaceId,
      initialCourseSectionTitle: "Negative gallery & figure",
    });
    const negCourseDoc = negDoc.content?.[0];
    if (negCourseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const negCourseSection = negCourseDoc.content?.find((node) => node.type === "courseSection");
    if (!negCourseSection) throw new Error("Expected Course Section.");
    negCourseDoc.attrs = { ...negCourseDoc.attrs, presentation: negPresentation };
    negCourseDoc.content = [
      negCourseSection,
      makeSlide(negSurfaceId, {
        type: opaqueType,
        attrs: { id: negOpaqueId },
        content: [
          {
            type: GALLERY_NODE,
            attrs: { id: createEmbeddedNodeId(), data: emptyGalleryData({ layout: "grid" }) },
            content: [makeGalleryItem(negOpaqueGalleryItem, "Opaque gallery item")],
          },
          makeFigure(
            createEmbeddedNodeId(),
            { mode: "managed", mediaId: "neg-opaque" },
            [{ id: negOpaquePin, title: "Opaque pin", x: 25, y: 35 }],
            "list",
          ),
          makeFigure(
            createEmbeddedNodeId(),
            null,
            [{ id: negOpaqueFallback, title: "Opaque fallback", x: 55, y: 65 }],
            "list",
          ),
        ],
      }),
      makeSlide(negGallerySurfaceId, {
        type: GALLERY_NODE,
        attrs: { id: createEmbeddedNodeId(), data: emptyGalleryData({ layout: "grid" }) },
        content: [
          makeGalleryItem(negEligibleGalleryItem, "Eligible item"),
          makeGalleryItem(negDisabledGalleryItem, "Disabled item"),
          makeGalleryItem(negEmptyGalleryItem, "Empty item"),
          makeGalleryItem(negOmittedGalleryItem, "Omitted item"),
        ],
      }),
      makeSlide(
        negFigureSurfaceId,
        makeFigure(
          createEmbeddedNodeId(),
          { mode: "managed", mediaId: "neg-figure" },
          [
            { id: negEligiblePin, title: "Eligible pin", x: 20, y: 20 },
            { id: negDisabledPin, title: "Disabled pin", x: 40, y: 40 },
            { id: negEmptyPin, title: "Empty pin", x: 60, y: 60 },
            { id: negOmittedPin, title: "Omitted pin", x: 80, y: 80 },
          ],
          "popover",
        ),
      ),
      makeSlide(
        negFallbackSurfaceId,
        makeFigure(
          createEmbeddedNodeId(),
          null,
          [
            { id: negEligibleFallback, title: "Eligible fallback", x: 25, y: 50 },
            { id: negDisabledFallback, title: "Disabled fallback", x: 75, y: 50 },
          ],
          "popover",
        ),
      ),
    ];

    const negHost = createSizedHost();
    let negEditor: TiptapEditor | null = null;
    mountRoot(negHost).render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <ScaffoldServicesProvider ports={mediaServices}>
            <CourseDocumentRuntimeRenderer
              composition={negRuntimeComposition}
              initialContent={negDoc}
              visibleSurfaceId={negFigureSurfaceId}
              onReady={(readyEditor) => {
                negEditor = readyEditor;
              }}
            />
          </ScaffoldServicesProvider>
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    await waitForCondition(
      () =>
        negEditor !== null &&
        negHost.querySelector(`[data-pin="${negEligiblePin}"]`) !== null &&
        negHost.querySelector(`[data-annotation-id="${negEligibleFallback}"]`) !== null,
      6_000,
    );

    // Check compiler + timeline projection alignment against the exact runtime semantic snapshot.
    const runtimeSource = getRuntimeSemanticDocumentSourceForEditor(
      requirePresent<Editor>(negEditor),
    );
    if (runtimeSource.courseStructure.mode !== "slideshow") {
      throw new Error("Expected slideshow runtime structure.");
    }
    const negProjection = projectPresentationTimeline(
      negFigureSurfaceId,
      runtimeSource.semantics,
      negPresentation,
    );
    expect(negProjection.diagnostics).toEqual([
      {
        reason: "visual-capability-not-declared",
        surfaceId: negFigureSurfaceId,
        actionId: disabledPinActionId,
        targetId: negDisabledPin,
        capabilityId: "reveal",
      },
    ]);
    const disabledRow = negProjection.rows.find((row) => row.targetId === negDisabledPin);
    expect(disabledRow?.actions.map((action) => action.id)).toEqual([disabledPinActionId]);
    expect(disabledRow?.capabilities).toEqual({
      visualActionIds: [],
      reconstructableCommandTypes: [],
      disabledReason: "Locked by override",
    });

    const compiled = compilePresentation({
      configuration: negPresentation,
      courseStructure: runtimeSource.courseStructure,
      semanticSnapshot: runtimeSource.semantics,
      controlCapabilities: getControlCapabilityCatalogueForEditor(
        requirePresent<Editor>(negEditor),
      ),
    });
    if (compiled.isErr() || !compiled.value.program) {
      throw new Error("Expected playable compiled program with omitted disabled action.");
    }
    expect(compiled.value.diagnostics).toEqual([
      {
        reason: "visual-capability-unavailable",
        surfaceId: negFigureSurfaceId,
        actionId: disabledPinActionId,
        targetId: negDisabledPin,
        capability: "reveal",
      },
    ]);
    const compiledVisualProgram = requirePresent(
      compiled.value.program.surfaceById.get(negFigureSurfaceId),
    ).visualProgram;
    expect(compiledVisualProgram.segments.map((segment) => segment.id)).toEqual([
      eligiblePinActionId,
    ]);
    expect(compiledVisualProgram.targetById.has(negDisabledPin)).toBe(false);

    // Mount real Author Preview AND Learner Output using the overridden runtime composition and compiled program.
    const negPreviewHost = createSizedHost();
    const negLearnerHost = createSizedHost();
    const negLearnerContent = ScaffoldDocumentContentSchema.parse(negDoc);
    const negProgramSource = createSlideshowRuntimeProgramSource({
      presentation: compiled.value.program,
    });
    mountRoot(negPreviewHost).render(
      <ScaffoldAuthorPreviewApp
        bootstrap={{
          artifactId: "riz632-neg-preview",
          title: "Negative preview",
          mode: "slideshow",
          publication: { status: "supported", learnerContent: negLearnerContent },
        }}
        composition={negRuntimeComposition}
        services={mediaServices}
        slideshowSizing="contained"
        authorPreviewRuntimeMount={{
          initialSurfaceId: negFigureSurfaceId,
          executionEnabled: true,
          programSource: negProgramSource,
          onSurfaceChangeRequest: () => undefined,
        }}
      />,
    );
    mountRoot(negLearnerHost).render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "riz632-neg-learner",
          title: "Negative learner",
          mode: "slideshow",
          publication: { status: "supported", learnerContent: negLearnerContent },
        }}
        composition={negRuntimeComposition}
        services={mediaServices}
        slideshowSizing="contained"
      />,
    );

    await waitForCondition(
      () =>
        negPreviewHost.querySelector(`[data-pin="${negEligiblePin}"]`) !== null &&
        negLearnerHost.querySelector(`[data-pin="${negEligiblePin}"]`) !== null,
      6_000,
    );

    for (const [label, host] of [
      ["Negative Author Preview", negPreviewHost],
      ["Negative Learner Output", negLearnerHost],
    ] as const) {
      for (const [slideId, eligibleId] of [
        [negGallerySurfaceId, negEligibleGalleryItem],
        [negFigureSurfaceId, negEligiblePin],
        [negFallbackSurfaceId, negEligibleFallback],
      ] as const) {
        const slideRoot = requiredElement<HTMLElement>(
          host,
          `[data-node="surface"][data-id="${slideId}"]`,
        );
        expect(anchorCount(slideRoot, eligibleId), `${label} eligible ${eligibleId}`).toBe(1);
        expect(
          createVisualTargetResolver(slideRoot).resolve(eligibleId),
          `${label} resolve eligible ${eligibleId}`,
        ).toMatchObject({ kind: "resolved", targetId: eligibleId });
      }

      for (const [slideId, excludedId] of [
        [negSurfaceId, negOpaqueGalleryItem],
        [negSurfaceId, negOpaquePin],
        [negSurfaceId, negOpaqueFallback],
        [negGallerySurfaceId, negDisabledGalleryItem],
        [negGallerySurfaceId, negEmptyGalleryItem],
        [negGallerySurfaceId, negOmittedGalleryItem],
        [negFigureSurfaceId, negDisabledPin],
        [negFigureSurfaceId, negEmptyPin],
        [negFigureSurfaceId, negOmittedPin],
        [negFallbackSurfaceId, negDisabledFallback],
      ] as const) {
        const slideRoot = requiredElement<HTMLElement>(
          host,
          `[data-node="surface"][data-id="${slideId}"]`,
        );
        expect(anchorCount(slideRoot, excludedId), `${label} excluded ${excludedId}`).toBe(0);
        expect(
          createVisualTargetResolver(slideRoot).resolve(excludedId),
          `${label} resolve excluded ${excludedId}`,
        ).toEqual({
          kind: "unavailable",
          targetId: excludedId,
          reason: "target-unmounted",
        });
      }

      // On the Figure slide, the disabled pin has no visual availability attribute (was omitted from compiled program),
      // while the eligible pin has its initial withheld availability from the compiled Reveal action.
      const disabledPinEl = requiredElement<HTMLElement>(
        host,
        `[data-node="surface"][data-id="${negFigureSurfaceId}"] [data-pin="${negDisabledPin}"]`,
      );
      expect(
        disabledPinEl.hasAttribute("data-presentation-availability"),
        `${label} disabled pin availability`,
      ).toBe(false);
    }
    const previewEligiblePinEl = requiredElement<HTMLElement>(
      negPreviewHost,
      `[data-node="surface"][data-id="${negFigureSurfaceId}"] [data-pin="${negEligiblePin}"]`,
    );
    await waitForCondition(
      () => previewEligiblePinEl.getAttribute("data-presentation-availability") === "withheld",
    );
    expect(previewEligiblePinEl.getAttribute("data-presentation-availability")).toBe("withheld");
  });

  it("supports nested gallery carousel and annotated_figure popover inside production flashcard, marginalia, and text_wrap_image containers", async () => {
    const mediaServices: ScaffoldLearnerHostServices = {
      media: {
        resolve: async () => FIXTURE_IMAGE_SVG,
        upload: async () => {
          throw new Error("Unexpected upload during production nested container marker test.");
        },
      },
    };
    const makeGalleryCarousel = (
      galleryId: EmbeddedNodeId,
      itemA: EmbeddedNodeId,
      labelA: string,
      itemB: EmbeddedNodeId,
      labelB: string,
    ): JSONContent => ({
      type: GALLERY_NODE,
      attrs: { id: galleryId, data: emptyGalleryData({ layout: "carousel" }) },
      content: [
        {
          type: GALLERY_ITEM_NODE,
          attrs: {
            id: itemA,
            data: emptyGalleryItemData({
              image: { mode: "managed", mediaId: `nested-gal-${itemA}`, alt: labelA },
            }),
          },
        },
        {
          type: GALLERY_ITEM_NODE,
          attrs: {
            id: itemB,
            data: emptyGalleryItemData({
              image: { mode: "managed", mediaId: `nested-gal-${itemB}`, alt: labelB },
            }),
          },
        },
      ],
    });
    const makePopoverFigure = (
      figureId: EmbeddedNodeId,
      pinId: EmbeddedNodeId,
      pinTitle: string,
    ): JSONContent => ({
      type: ANNOTATED_FIGURE_NODE,
      attrs: {
        id: figureId,
        data: emptyAnnotatedFigureData({
          source: { mode: "managed", mediaId: `nested-fig-${figureId}` },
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
    });
    const makeSlide = (surfaceId: SurfaceId, blocks: readonly JSONContent[]): JSONContent => {
      const slide = slideContentSurfaceDefinition.createSurface({ surfaceId });
      const slideRegion = slide.content?.find((node) => node.type === "region");
      if (!slideRegion) throw new Error("Expected Slide Content region.");
      slideRegion.content = [createLayerWithContent([...blocks])];
      assignMissingIds(slide);
      return slide;
    };

    const publicGallerySlideId = createEmbeddedNodeId() as SurfaceId;
    const publicFigureSlideId = createEmbeddedNodeId() as SurfaceId;
    const publicGalleryId = createEmbeddedNodeId();
    const publicGalleryItemA = createEmbeddedNodeId();
    const publicGalleryItemB = createEmbeddedNodeId();
    const publicFigureId = createEmbeddedNodeId();
    const publicPinId = createEmbeddedNodeId();

    const flashcardSlideId = createEmbeddedNodeId() as SurfaceId;
    const flashcardId = createEmbeddedNodeId();
    const flashcardCardId = createEmbeddedNodeId();
    const fcGalleryId = createEmbeddedNodeId();
    const fcGalleryItemA = createEmbeddedNodeId();
    const fcGalleryItemB = createEmbeddedNodeId();
    const fcFigureId = createEmbeddedNodeId();
    const fcPinId = createEmbeddedNodeId();

    const marginaliaSlideId = createEmbeddedNodeId() as SurfaceId;
    const marginaliaId = createEmbeddedNodeId();
    const margGalleryId = createEmbeddedNodeId();
    const margGalleryItemA = createEmbeddedNodeId();
    const margGalleryItemB = createEmbeddedNodeId();
    const margFigureId = createEmbeddedNodeId();
    const margPinId = createEmbeddedNodeId();

    const textWrapSlideId = createEmbeddedNodeId() as SurfaceId;
    const textWrapId = createEmbeddedNodeId();
    const wrapGalleryId = createEmbeddedNodeId();
    const wrapGalleryItemA = createEmbeddedNodeId();
    const wrapGalleryItemB = createEmbeddedNodeId();
    const wrapFigureId = createEmbeddedNodeId();
    const wrapPinId = createEmbeddedNodeId();

    const nestedDoc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: marginaliaSlideId,
      initialCourseSectionTitle: "Production traversal-closing containers",
    });
    const courseDoc = nestedDoc.content?.[0];
    if (courseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const courseSection = courseDoc.content?.find((node) => node.type === "courseSection");
    if (!courseSection) throw new Error("Expected Course Section.");
    courseDoc.content = [
      courseSection,
      makeSlide(marginaliaSlideId, [
        {
          type: "marginalia",
          attrs: { id: marginaliaId, data: emptyMarginaliaData() },
          content: [
            {
              type: "marginalia_gutter",
              content: [
                makeGalleryCarousel(
                  margGalleryId,
                  margGalleryItemA,
                  "Marg Gallery A",
                  margGalleryItemB,
                  "Marg Gallery B",
                ),
              ],
            },
            {
              type: "marginalia_main",
              content: [makePopoverFigure(margFigureId, margPinId, "Marg Pin A")],
            },
          ],
        },
      ]),
      makeSlide(flashcardSlideId, [
        {
          type: FLASHCARD_NODE,
          attrs: { id: flashcardId, data: emptyFlashcardData() },
          content: [
            {
              type: FLASHCARD_CARD_NODE,
              attrs: { id: flashcardCardId },
              content: [
                {
                  type: FLASHCARD_CARD_FRONT_NODE,
                  content: [
                    makeGalleryCarousel(
                      fcGalleryId,
                      fcGalleryItemA,
                      "Flashcard Gallery A",
                      fcGalleryItemB,
                      "Flashcard Gallery B",
                    ),
                  ],
                },
                {
                  type: FLASHCARD_CARD_BACK_NODE,
                  content: [makePopoverFigure(fcFigureId, fcPinId, "Flashcard Pin A")],
                },
              ],
            },
          ],
        },
      ]),
      makeSlide(textWrapSlideId, [
        {
          type: TEXT_WRAP_IMAGE_NODE,
          attrs: {
            id: textWrapId,
            data: emptyTextWrapImageData({
              source: { mode: "managed", mediaId: "nested-wrap-source" },
              alt: "Wrapped image",
            }),
          },
          content: [
            {
              type: TEXT_WRAP_IMAGE_BODY_NODE,
              content: [
                makeGalleryCarousel(
                  wrapGalleryId,
                  wrapGalleryItemA,
                  "Wrap Gallery A",
                  wrapGalleryItemB,
                  "Wrap Gallery B",
                ),
                makePopoverFigure(wrapFigureId, wrapPinId, "Wrap Pin A"),
              ],
            },
          ],
        },
      ]),
      makeSlide(publicGallerySlideId, [
        makeGalleryCarousel(
          publicGalleryId,
          publicGalleryItemA,
          "Public Gallery A",
          publicGalleryItemB,
          "Public Gallery B",
        ),
      ]),
      makeSlide(publicFigureSlideId, [
        makePopoverFigure(publicFigureId, publicPinId, "Public Pin A"),
      ]),
    ];

    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: scaffoldApplication.authoring }),
    );
    const parsedDoc = ScaffoldDocumentContentSchema.parse(nestedDoc);
    const compilationSnapshot = buildCompilationSnapshot(
      parsedDoc,
      1,
      authoringEnv.schema,
      scaffoldApplication.authoring.documentTree,
    );

    // Timeline projection includes public targets and outer host containers, and excludes every private nested owner/child.
    const timelineTargetIds = new Set(
      [
        publicGallerySlideId,
        publicFigureSlideId,
        flashcardSlideId,
        marginaliaSlideId,
        textWrapSlideId,
      ].flatMap((slideId) =>
        projectPresentationTimeline(slideId, compilationSnapshot.documentTree, null).rows.map(
          (row) => row.targetId,
        ),
      ),
    );
    expect(compilationSnapshot.documentTree.itemById.has(flashcardCardId)).toBe(true);
    for (const expectedPublicId of [
      publicGalleryId,
      publicGalleryItemA,
      publicGalleryItemB,
      publicFigureId,
      publicPinId,
      flashcardId,
      marginaliaId,
      textWrapId,
    ]) {
      expect(timelineTargetIds.has(expectedPublicId), `timeline public ${expectedPublicId}`).toBe(
        true,
      );
    }
    for (const expectedPrivateId of [
      fcGalleryId,
      fcGalleryItemA,
      fcGalleryItemB,
      fcFigureId,
      fcPinId,
      margGalleryId,
      margGalleryItemA,
      margGalleryItemB,
      margFigureId,
      margPinId,
      wrapGalleryId,
      wrapGalleryItemA,
      wrapGalleryItemB,
      wrapFigureId,
      wrapPinId,
    ]) {
      expect(
        timelineTargetIds.has(expectedPrivateId),
        `timeline excluded private ${expectedPrivateId}`,
      ).toBe(false);
    }

    const previewPrepared = await prepareAuthorPreview(
      { document: parsedDoc, revision: 1, surfaceId: marginaliaSlideId },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: documentCapabilityLookupsFromCapabilities(
              scaffoldApplication.capabilities,
            ),
            authoringSchema: authoringEnv.schema,
          }),
        buildCompilationSnapshot: (inputDoc, revision) =>
          buildCompilationSnapshot(
            inputDoc,
            revision,
            authoringEnv.schema,
            scaffoldApplication.authoring.documentTree,
          ),
        fallbackServices: mediaServices,
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
      },
      null,
    );
    if (previewPrepared.isErr()) {
      throw new Error(`Nested container preview failed: ${JSON.stringify(previewPrepared.error)}`);
    }
    const learnerPrepared = prepareLearnerContent(parsedDoc, {
      capabilities: documentCapabilityLookupsFromCapabilities(scaffoldApplication.capabilities),
      authoringSchema: authoringEnv.schema,
    });
    if (learnerPrepared.isErr()) {
      throw new Error(`Nested container learner prep failed: ${learnerPrepared.error.reason}`);
    }

    const previewHost = createSizedHost();
    const learnerHost = createSizedHost();
    mountRoot(previewHost).render(
      <ScaffoldAuthorPreviewApp
        bootstrap={{
          artifactId: "nested-containers-preview",
          title: "Nested containers preview",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: previewPrepared.value.content.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={previewPrepared.value.services}
        slideshowSizing="contained"
        authorPreviewRuntimeMount={{
          initialSurfaceId: marginaliaSlideId,
          executionEnabled: true,
          onSurfaceChangeRequest: () => undefined,
        }}
      />,
    );
    mountRoot(learnerHost).render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "nested-containers-learner",
          title: "Nested containers learner",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerPrepared.value.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={mediaServices}
        slideshowSizing="contained"
      />,
    );

    await waitForCondition(
      () =>
        previewHost.querySelector(`[data-pin="${margPinId}"]`) !== null &&
        previewHost.querySelector(`[data-pin="${publicPinId}"]`) !== null &&
        learnerHost.querySelector(`[data-pin="${margPinId}"]`) !== null &&
        learnerHost.querySelector(`[data-pin="${publicPinId}"]`) !== null,
      6_000,
    );

    for (const [label, host] of [
      ["Author Preview", previewHost],
      ["Learner Output", learnerHost],
    ] as const) {
      // Positive public gallery + annotated_figure markers resolve cleanly.
      const publicGallerySlide = requiredElement<HTMLElement>(
        host,
        `[data-node="surface"][data-id="${publicGallerySlideId}"]`,
      );
      for (const id of [publicGalleryId, publicGalleryItemA, publicGalleryItemB]) {
        expect(anchorCount(publicGallerySlide, id), `${label} public ${id}`).toBe(1);
        expect(
          createVisualTargetResolver(publicGallerySlide).resolve(id),
          `${label} resolve public ${id}`,
        ).toMatchObject({ kind: "resolved", targetId: id });
      }
      const publicFigureSlide = requiredElement<HTMLElement>(
        host,
        `[data-node="surface"][data-id="${publicFigureSlideId}"]`,
      );
      for (const id of [publicFigureId, publicPinId]) {
        expect(anchorCount(publicFigureSlide, id), `${label} public ${id}`).toBe(1);
        expect(
          createVisualTargetResolver(publicFigureSlide).resolve(id),
          `${label} resolve public ${id}`,
        ).toMatchObject({ kind: "resolved", targetId: id });
      }

      // Negative private markers inside production flashcard, marginalia, and text_wrap_image must be absent.
      for (const [slideId, privateIds] of [
        [flashcardSlideId, [fcGalleryId, fcGalleryItemA, fcGalleryItemB, fcFigureId, fcPinId]],
        [
          marginaliaSlideId,
          [margGalleryId, margGalleryItemA, margGalleryItemB, margFigureId, margPinId],
        ],
        [
          textWrapSlideId,
          [wrapGalleryId, wrapGalleryItemA, wrapGalleryItemB, wrapFigureId, wrapPinId],
        ],
      ] as const) {
        const slideRoot = requiredElement<HTMLElement>(
          host,
          `[data-node="surface"][data-id="${slideId}"]`,
        );
        for (const privateId of privateIds) {
          expect(anchorCount(slideRoot, privateId), `${label} private ${privateId}`).toBe(0);
          expect(
            createVisualTargetResolver(slideRoot).resolve(privateId),
            `${label} resolve private ${privateId}`,
          ).toEqual({
            kind: "unavailable",
            targetId: privateId,
            reason: "target-unmounted",
          });
        }
      }

      // Local pointer and keyboard interactions keep working on private nested gallery & annotated_figure.
      const margSlide = requiredElement<HTMLElement>(
        host,
        `[data-node="surface"][data-id="${marginaliaSlideId}"]`,
      );
      const secondDot = requiredElement<HTMLButtonElement>(
        margSlide,
        `[data-id="${margGalleryId}"] button[aria-label^="Show image 2:"]`,
      );
      secondDot.click();
      await waitForCondition(
        () =>
          margSlide.querySelector(`[data-id="${margGalleryId}"] img[alt="Marg Gallery B"]`) !==
          null,
      );
      const firstDot = requiredElement<HTMLButtonElement>(
        margSlide,
        `[data-id="${margGalleryId}"] button[aria-label^="Show image 1:"]`,
      );
      firstDot.focus();
      await userEvent.keyboard("{Enter}");
      await waitForCondition(
        () =>
          margSlide.querySelector(`[data-id="${margGalleryId}"] img[alt="Marg Gallery A"]`) !==
          null,
      );

      const privatePin = requiredElement<HTMLButtonElement>(
        margSlide,
        `[data-pin="${margPinId}"] button`,
      );
      if (!(privatePin instanceof HTMLButtonElement))
        throw new Error("Expected the private pin button.");
      privatePin.click();
      await waitForCondition(() => {
        const popover = document.querySelector<HTMLElement>(
          ".sc-course-annotated-figure__caption-popover",
        );
        const caption = popover?.querySelector(
          ".sc-course-annotated-figure__runtime-popover-caption",
        );
        return (
          popover?.checkVisibility({ visibilityProperty: true }) &&
          caption?.checkVisibility({ visibilityProperty: true }) &&
          caption.textContent?.includes("Marg Pin A")
        );
      });
      await userEvent.keyboard("{Escape}");
      await waitForCondition(
        () => document.body.querySelector(".sc-course-annotated-figure__caption-popover") === null,
      );
    }
  });
});

interface ExpectedRichTextTarget {
  readonly id: EmbeddedNodeId;
  readonly nodeType: string;
  readonly tagName: string;
}

interface RichTextLayerFixture {
  readonly document: JSONContent;
  readonly surfaceId: SurfaceId;
  readonly regionId: EmbeddedNodeId;
  readonly layerAId: EmbeddedNodeId;
  readonly layerBId: EmbeddedNodeId;
  readonly inactiveLayerParagraphId: EmbeddedNodeId;
  readonly activeRichTextTargets: readonly ExpectedRichTextTarget[];
  readonly excludedIds: readonly EmbeddedNodeId[];
}

function createRichTextLayerFixture(): RichTextLayerFixture {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const headingId = createEmbeddedNodeId();
  const paragraphId = createEmbeddedNodeId();
  const bulletListId = createEmbeddedNodeId();
  const bulletItemId = createEmbeddedNodeId();
  const leadingBulletParagraphId = createEmbeddedNodeId();
  const trailingBulletParagraphId = createEmbeddedNodeId();
  const nestedBulletListId = createEmbeddedNodeId();
  const nestedBulletItemId = createEmbeddedNodeId();
  const nestedLeadingParagraphId = createEmbeddedNodeId();
  const orderedListId = createEmbeddedNodeId();
  const orderedItemId = createEmbeddedNodeId();
  const leadingOrderedParagraphId = createEmbeddedNodeId();
  const blockquoteId = createEmbeddedNodeId();
  const blockquoteParagraphId = createEmbeddedNodeId();
  const codeBlockId = createEmbeddedNodeId();
  const horizontalRuleId = createEmbeddedNodeId();
  const calloutId = createEmbeddedNodeId();
  const calloutTitleParagraphId = createEmbeddedNodeId();
  const calloutPromptParagraphId = createEmbeddedNodeId();
  const inactiveLayerParagraphId = createEmbeddedNodeId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Rich-text Layer targets",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        {
          type: "heading",
          attrs: { id: headingId, level: 2 },
          content: [{ type: "text", text: "Rich-text heading" }],
        },
        {
          type: "paragraph",
          attrs: { id: paragraphId },
          content: [{ type: "text", text: "Rich-text paragraph" }],
        },
        {
          type: "bulletList",
          attrs: { id: bulletListId },
          content: [
            {
              type: "listItem",
              attrs: { id: bulletItemId },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: leadingBulletParagraphId },
                  content: [{ type: "text", text: "Bullet item lead" }],
                },
                {
                  type: "paragraph",
                  attrs: { id: trailingBulletParagraphId },
                  content: [{ type: "text", text: "Bullet item detail" }],
                },
                {
                  type: "bulletList",
                  attrs: { id: nestedBulletListId },
                  content: [
                    {
                      type: "listItem",
                      attrs: { id: nestedBulletItemId },
                      content: [
                        {
                          type: "paragraph",
                          attrs: { id: nestedLeadingParagraphId },
                          content: [{ type: "text", text: "Nested bullet item" }],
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
          type: "orderedList",
          attrs: { id: orderedListId },
          content: [
            {
              type: "listItem",
              attrs: { id: orderedItemId },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: leadingOrderedParagraphId },
                  content: [{ type: "text", text: "Ordered step" }],
                },
              ],
            },
          ],
        },
        {
          type: "blockquote",
          attrs: { id: blockquoteId },
          content: [
            {
              type: "paragraph",
              attrs: { id: blockquoteParagraphId },
              content: [{ type: "text", text: "Quoted text" }],
            },
          ],
        },
        {
          type: "codeBlock",
          attrs: { id: codeBlockId },
          content: [{ type: "text", text: "export const ready = true;" }],
        },
        {
          type: "horizontalRule",
          attrs: { id: horizontalRuleId },
        },
        {
          type: "callout",
          attrs: { id: calloutId, data: emptyCalloutData() },
          content: [
            {
              type: "callout_title",
              content: [
                {
                  type: "paragraph",
                  attrs: { id: calloutTitleParagraphId },
                  content: [{ type: "text", text: "Private callout heading" }],
                },
              ],
            },
            {
              type: "callout_prompt",
              content: [
                {
                  type: "paragraph",
                  attrs: { id: calloutPromptParagraphId },
                  content: [{ type: "text", text: "Private callout body" }],
                },
              ],
            },
          ],
        },
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: inactiveLayerParagraphId },
          content: [{ type: "text", text: "Layer B paragraph" }],
        },
      ],
      { createId: () => layerBId },
    ),
  ];
  assignMissingIds(surface);
  courseDocument.content = [courseSection, surface];

  return {
    document,
    surfaceId,
    regionId,
    layerAId,
    layerBId,
    inactiveLayerParagraphId,
    activeRichTextTargets: [
      { id: headingId, nodeType: "heading", tagName: "H2" },
      { id: paragraphId, nodeType: "paragraph", tagName: "P" },
      { id: bulletListId, nodeType: "bulletList", tagName: "UL" },
      { id: bulletItemId, nodeType: "listItem", tagName: "LI" },
      { id: trailingBulletParagraphId, nodeType: "paragraph", tagName: "P" },
      { id: nestedBulletListId, nodeType: "bulletList", tagName: "UL" },
      { id: nestedBulletItemId, nodeType: "listItem", tagName: "LI" },
      { id: orderedListId, nodeType: "orderedList", tagName: "OL" },
      { id: orderedItemId, nodeType: "listItem", tagName: "LI" },
      { id: blockquoteId, nodeType: "blockquote", tagName: "BLOCKQUOTE" },
      { id: blockquoteParagraphId, nodeType: "paragraph", tagName: "P" },
      { id: codeBlockId, nodeType: "codeBlock", tagName: "PRE" },
    ],
    excludedIds: [
      leadingBulletParagraphId,
      nestedLeadingParagraphId,
      leadingOrderedParagraphId,
      horizontalRuleId,
      calloutTitleParagraphId,
      calloutPromptParagraphId,
    ],
  };
}

function createRichTextLayerTrackConfiguration(
  fixture: RichTextLayerFixture,
): PresentationConfigurationV1 {
  return {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: fixture.surfaceId,
        durationMs: 3_000,
        layerTracks: [
          {
            ownerId: fixture.regionId,
            initialLayerId: fixture.layerAId,
            switches: [],
          },
        ],
        actions: [],
      },
    ],
  };
}

function createRichTextRevealConfiguration(
  fixture: RichTextLayerFixture,
): PresentationConfigurationV1 {
  return {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: fixture.surfaceId,
        durationMs: 3_000,
        layerTracks: [
          {
            ownerId: fixture.regionId,
            initialLayerId: fixture.layerAId,
            switches: [
              {
                id: createEmbeddedDataId(),
                atMs: 1_500,
                layerId: fixture.layerBId,
              },
            ],
          },
        ],
        actions: [
          ...fixture.activeRichTextTargets.map((target) => ({
            kind: "animate" as const,
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 200,
            targetId: target.id,
            visual: {
              kind: "reveal" as const,
              transition: {
                kind: "fade" as const,
                durationMs: 1_000,
                easing: { kind: "preset" as const, preset: "linear" as const },
              },
            },
          })),
          {
            kind: "animate" as const,
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_800,
            targetId: fixture.inactiveLayerParagraphId,
            visual: {
              kind: "reveal" as const,
              transition: {
                kind: "fade" as const,
                durationMs: 400,
                easing: { kind: "preset" as const, preset: "linear" as const },
              },
            },
          },
        ],
      },
    ],
  };
}

function createMarkerFixture(): {
  readonly document: JSONContent;
  readonly surfaceId: SurfaceId;
  readonly blockId: EmbeddedNodeId;
  readonly unmountedId: EmbeddedNodeId;
  readonly targetIds: readonly EmbeddedNodeId[];
} {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const layoutId = createEmbeddedNodeId();
  const sectionId = createEmbeddedNodeId();
  const blockId = createEmbeddedNodeId();
  const unmountedId = createEmbeddedNodeId();
  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Presentation target markers",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.content = [
    createLayerWithContent([
      {
        type: "layout",
        attrs: {
          id: layoutId,
          variant: "tabs",
          options: { variant: "default", label: "Marker tabs" },
        },
        content: [
          {
            type: "section",
            attrs: { id: sectionId, options: { label: "Mounted target" } },
            content: [createLayerWithContent([callout(blockId)])],
          },
        ],
      },
    ]),
  ];
  assignMissingIds(surface);
  courseDocument.content = [courseSection, surface];

  return {
    document,
    surfaceId,
    blockId,
    unmountedId,
    targetIds: [surfaceId, layoutId, sectionId, blockId],
  };
}

function callout(id: EmbeddedNodeId): JSONContent {
  return {
    type: "callout",
    attrs: { id, data: emptyCalloutData() },
    content: [
      {
        type: "callout_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Marker target" }] }],
      },
      {
        type: "callout_prompt",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Mounted content" }] }],
      },
    ],
  };
}

function assignMissingIds(rootNode: JSONContent): void {
  const stack = [rootNode];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
    }
    stack.push(...(node.content ?? []));
  }
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  return host;
}

function createSizedHost(): HTMLElement {
  const host = createHost();
  host.style.cssText = "width:1024px;height:576px;";
  return host;
}

function mountRoot(host: HTMLElement): Root {
  const root = createRoot(host);
  roots.push(root);
  return root;
}

function anchorCount(rootNode: ParentNode, targetId: EmbeddedNodeId): number {
  return rootNode.querySelectorAll(
    `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${CSS.escape(targetId)}"]`,
  ).length;
}

function requiredElement<T extends Element>(rootNode: ParentNode, selector: string): T {
  const element = rootNode.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching ${selector}.`);
  return element;
}

async function waitForCondition(condition: () => unknown, timeoutMs = 3_000): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for condition.");
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function instantRevealAction(targetId: EmbeddedNodeId, atMs: number) {
  return {
    kind: "animate" as const,
    id: createEmbeddedDataId(),
    isEnabled: true,
    atMs,
    targetId,
    visual: {
      kind: "reveal" as const,
      transition: { kind: "instant" as const },
    },
  };
}

function findNodePositionById(
  doc: Editor["state"]["doc"],
  targetId: EmbeddedNodeId,
): { readonly status: "ready"; readonly pos: number; readonly node: Editor["state"]["doc"] } {
  let found: {
    readonly status: "ready";
    readonly pos: number;
    readonly node: Editor["state"]["doc"];
  } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs["id"] === targetId) {
      found = { status: "ready", pos, node };
      return false;
    }
    return true;
  });
  if (!found) throw new Error(`Expected document node "${targetId}".`);
  return found;
}

function createCompositeTargetMatrixFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const quizSurfaceId = createEmbeddedNodeId() as SurfaceId;
  const slideTitleId = createEmbeddedNodeId();
  const primaryRegionId = createEmbeddedNodeId();
  const secondaryRegionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const secondaryLayerId = createEmbeddedNodeId();
  const proseHeadingId = createEmbeddedNodeId();
  const proseParagraphId = createEmbeddedNodeId();
  const bulletListId = createEmbeddedNodeId();
  const listItemId = createEmbeddedNodeId();
  const leadingListParagraphId = createEmbeddedNodeId();
  const trailingListParagraphId = createEmbeddedNodeId();
  const horizontalRuleId = createEmbeddedNodeId();
  const imageBlockId = createEmbeddedNodeId();
  const galleryId = createEmbeddedNodeId();
  const galleryItemId = createEmbeddedNodeId();
  const annotatedFigureId = createEmbeddedNodeId();
  const annotationId = createEmbeddedNodeId();
  const annotationCaptionParagraphId = createEmbeddedNodeId();
  const tableId = createEmbeddedNodeId();
  const tableRowId = createEmbeddedNodeId();
  const codeBlockId = createEmbeddedNodeId();
  const layerBParagraphId = createEmbeddedNodeId();
  const layerBImageId = createEmbeddedNodeId();
  const layerBTableId = createEmbeddedNodeId();
  const tabsLayoutId = createEmbeddedNodeId();
  const tabOneSectionId = createEmbeddedNodeId();
  const tabTwoSectionId = createEmbeddedNodeId();
  const tabThreeSectionId = createEmbeddedNodeId();
  const tabFourSectionId = createEmbeddedNodeId();
  const tabOneLayerAId = createEmbeddedNodeId();
  const tabOneLayerBId = createEmbeddedNodeId();
  const tabTwoLayerId = createEmbeddedNodeId();
  const tabThreeLayerId = createEmbeddedNodeId();
  const tabFourLayerId = createEmbeddedNodeId();
  const accordionLayoutId = createEmbeddedNodeId();
  const accordionSectionId = createEmbeddedNodeId();
  const accordionLayerId = createEmbeddedNodeId();
  const nestedProseId = createEmbeddedNodeId();
  const nestedImageId = createEmbeddedNodeId();
  const tabOneInactiveProseId = createEmbeddedNodeId();
  const quizId = createEmbeddedNodeId();
  const mcqId = createEmbeddedNodeId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Composite target matrix",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected Course Section.");

  const surface = slideTwoColumnsSurfaceDefinition.createSurface({ surfaceId });
  const titleNode = surface.content?.find((node) => node.type === "slide_title");
  const primaryRegion = surface.content?.find(
    (node) => node.type === "region" && node.attrs?.["role"] === "primary",
  );
  const secondaryRegion = surface.content?.find(
    (node) => node.type === "region" && node.attrs?.["role"] === "secondary",
  );
  if (!titleNode || !primaryRegion || !secondaryRegion) {
    throw new Error("Expected two-column slide slots.");
  }
  titleNode.attrs = { ...titleNode.attrs, id: slideTitleId };
  titleNode.content = [{ type: "text", text: "Composite Slide Title" }];
  primaryRegion.attrs = { ...primaryRegion.attrs, id: primaryRegionId };
  secondaryRegion.attrs = { ...secondaryRegion.attrs, id: secondaryRegionId };

  const tableNode: JSONContent = requirePresent(tableBlockDefinition.insert).content();
  tableNode.attrs = { ...tableNode.attrs, id: tableId };
  if (tableNode.content?.[0]) {
    tableNode.content[0].attrs = { ...tableNode.content[0].attrs, id: tableRowId };
  }
  const layerBTableNode: JSONContent = requirePresent(tableBlockDefinition.insert).content();
  layerBTableNode.attrs = { ...layerBTableNode.attrs, id: layerBTableId };

  const codeBlockNode: JSONContent = requirePresent(codeBlockDefinition.insert).content();
  codeBlockNode.attrs = { ...codeBlockNode.attrs, id: codeBlockId };

  primaryRegion.content = [
    createLayerWithContent(
      [
        {
          type: "heading",
          attrs: { id: proseHeadingId, level: 2 },
          content: [{ type: "text", text: "Narrative heading" }],
        },
        {
          type: "paragraph",
          attrs: { id: proseParagraphId },
          content: [{ type: "text", text: "Narrative paragraph" }],
        },
        {
          type: "bulletList",
          attrs: { id: bulletListId },
          content: [
            {
              type: "listItem",
              attrs: { id: listItemId },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: leadingListParagraphId },
                  content: [{ type: "text", text: "Lead list text" }],
                },
                {
                  type: "paragraph",
                  attrs: { id: trailingListParagraphId },
                  content: [{ type: "text", text: "Follow-up list text" }],
                },
              ],
            },
          ],
        },
        { type: "horizontalRule", attrs: { id: horizontalRuleId } },
        {
          type: "image_block",
          attrs: {
            id: imageBlockId,
            data: { mode: "managed", mediaId: "fixture-image-a", alt: "Primary figure" },
          },
        },
        tableNode,
        codeBlockNode,
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: layerBParagraphId },
          content: [{ type: "text", text: "Layer B prose" }],
        },
        {
          type: "image_block",
          attrs: {
            id: layerBImageId,
            data: { mode: "managed", mediaId: "fixture-image-b", alt: "Layer B figure" },
          },
        },
        layerBTableNode,
      ],
      { createId: () => layerBId },
    ),
  ];

  const galleryNode: JSONContent = {
    type: GALLERY_NODE,
    attrs: { id: galleryId, data: emptyGalleryData({ layout: "grid" }) },
    content: [
      {
        ...galleryItemNode(
          emptyGalleryItemData({
            image: { mode: "managed", mediaId: "fixture-gallery-1", alt: "Gallery item 1" },
          }),
        ),
        attrs: {
          id: galleryItemId,
          data: emptyGalleryItemData({
            image: { mode: "managed", mediaId: "fixture-gallery-1", alt: "Gallery item 1" },
          }),
        },
      },
    ],
  };

  const annotatedFigureNode: JSONContent = {
    type: ANNOTATED_FIGURE_NODE,
    attrs: {
      id: annotatedFigureId,
      data: emptyAnnotatedFigureData({
        source: { mode: "managed", mediaId: "fixture-annotated-1" },
        alt: "Annotated figure",
        captionDisplay: "list",
      }),
    },
    content: [
      { type: ANNOTATED_FIGURE_CANVAS_NODE },
      {
        type: ANNOTATED_FIGURE_LEGEND_NODE,
        content: [
          {
            type: ANNOTATED_FIGURE_ANNOTATION_NODE,
            attrs: { id: annotationId, x: 40, y: 50, title: "Pin 1" },
            content: [
              {
                type: "paragraph",
                attrs: { id: annotationCaptionParagraphId },
                content: [{ type: "text", text: "Private caption text" }],
              },
            ],
          },
        ],
      },
    ],
  };

  const accordionNode = accordionLayoutDefinition.createContent({});
  accordionNode.attrs = { ...accordionNode.attrs, id: accordionLayoutId };
  const firstAccordionSection = accordionNode.content?.[0];
  if (!firstAccordionSection) throw new Error("Expected Accordion section.");
  firstAccordionSection.attrs = {
    ...firstAccordionSection.attrs,
    id: accordionSectionId,
    options: { defaultOpen: true },
  };
  const accordionPanel = firstAccordionSection.content?.find(
    (node) => node.type === "accordion_section_panel",
  );
  if (!accordionPanel) throw new Error("Expected Accordion section panel.");
  accordionPanel.content = [
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: nestedProseId },
          content: [{ type: "text", text: "Nested accordion prose" }],
        },
        {
          type: "image_block",
          attrs: {
            id: nestedImageId,
            data: { mode: "managed", mediaId: "fixture-nested-image", alt: "Nested image" },
          },
        },
      ],
      { createId: () => accordionLayerId },
    ),
  ];
  accordionNode.content = [firstAccordionSection];

  const mcqNode: JSONContent = requirePresent(mcqBlockDefinition.insert).content();
  mcqNode.attrs = { ...mcqNode.attrs, id: mcqId };
  const quizNode: JSONContent = requirePresent(quizBlockDefinition.insert).content();
  quizNode.attrs = { ...quizNode.attrs, id: quizId };
  quizNode.content = [mcqNode];

  const tabsNode = tabsLayoutDefinition.createContent({});
  tabsNode.attrs = { ...tabsNode.attrs, id: tabsLayoutId };
  const [tabOne, tabTwo] = tabsNode.content ?? [];
  if (!tabOne || !tabTwo) throw new Error("Expected two Tabs sections.");
  tabOne.attrs = { ...tabOne.attrs, id: tabOneSectionId, options: { label: "Explore" } };
  tabOne.content = [
    createLayerWithContent([accordionNode], { createId: () => tabOneLayerAId }),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: tabOneInactiveProseId },
          content: [{ type: "text", text: "Tab 1 inactive layer prose" }],
        },
      ],
      { createId: () => tabOneLayerBId },
    ),
  ];
  tabTwo.attrs = { ...tabTwo.attrs, id: tabTwoSectionId, options: { label: "Check" } };
  tabTwo.content = [createLayerWithContent([quizNode], { createId: () => tabTwoLayerId })];
  const tabThree: JSONContent = {
    type: "section",
    attrs: { id: tabThreeSectionId, options: { label: "Gallery" } },
    content: [createLayerWithContent([galleryNode], { createId: () => tabThreeLayerId })],
  };
  const tabFour: JSONContent = {
    type: "section",
    attrs: { id: tabFourSectionId, options: { label: "Diagram" } },
    content: [createLayerWithContent([annotatedFigureNode], { createId: () => tabFourLayerId })],
  };
  tabsNode.content = [tabOne, tabTwo, tabThree, tabFour];

  secondaryRegion.content = [
    createLayerWithContent([tabsNode], { createId: () => secondaryLayerId }),
  ];

  const quizSurface = slideQuizSurfaceDefinition.createSurface({ surfaceId: quizSurfaceId });
  assignMissingIds(surface);
  assignMissingIds(quizSurface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 3_000,
        layerTracks: [
          { ownerId: primaryRegionId, initialLayerId: layerAId, switches: [] },
          { ownerId: tabOneSectionId, initialLayerId: tabOneLayerAId, switches: [] },
        ],
        actions: [],
      },
      {
        surfaceId: quizSurfaceId,
        durationMs: 1_000,
        layerTracks: [],
        actions: [],
      },
    ],
  };

  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface, quizSurface];

  return {
    document,
    configuration,
    surfaceId,
    quizSurfaceId,
    slideTitleId,
    primaryRegionId,
    layerAId,
    layerBId,
    proseParagraphId,
    imageBlockId,
    tableId,
    layerBParagraphId,
    layerBTableId,
    tabsLayoutId,
    tabOneSectionId,
    tabOneLayerAId,
    activeVisualTargetIds: [
      surfaceId,
      slideTitleId,
      proseHeadingId,
      proseParagraphId,
      bulletListId,
      listItemId,
      trailingListParagraphId,
      imageBlockId,
      tableId,
      tabsLayoutId,
      tabOneSectionId,
      tabTwoSectionId,
      tabThreeSectionId,
      tabFourSectionId,
      galleryId,
      galleryItemId,
      annotatedFigureId,
      annotationId,
      accordionLayoutId,
      accordionSectionId,
      nestedProseId,
      nestedImageId,
    ] as readonly EmbeddedNodeId[],
    inactiveLayerVisualTargetIds: [
      layerBParagraphId,
      layerBImageId,
      layerBTableId,
      tabOneInactiveProseId,
    ] as readonly EmbeddedNodeId[],
    unsupportedTargetIds: [
      primaryRegionId,
      secondaryRegionId,
      layerAId,
      layerBId,
      secondaryLayerId,
      tabOneLayerAId,
      tabOneLayerBId,
      tabTwoLayerId,
      tabThreeLayerId,
      tabFourLayerId,
      accordionLayerId,
      leadingListParagraphId,
      horizontalRuleId,
      annotationCaptionParagraphId,
      tableRowId,
      codeBlockId,
      quizId,
      mcqId,
    ] as readonly EmbeddedNodeId[],
  };
}

function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}

function readFixtureSettings(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected Surface fixture settings.");
  }
  return value;
}
