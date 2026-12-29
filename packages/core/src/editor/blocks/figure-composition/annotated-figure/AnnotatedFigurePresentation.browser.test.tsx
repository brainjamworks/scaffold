import { requireFigureFixture } from "../testing/figure-fixture";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { Schema } from "@tiptap/pm/model";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  ScaffoldDocumentContentSchema,
  type AnnotatedFigureSource,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor.test-harness";
import type { SurfaceId } from "@/document/model/course-structure";
import { documentCapabilityLookupsFromCapabilities } from "@/document/model/establishment";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { prepareAuthorPreview } from "@/editor/shell/authoring/author-preview-preparation";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideTwoColumnsSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-two-columns";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { ScaffoldLearnerHostServices } from "@/host/contracts";
import type { MediaPort } from "@/host/ports/media";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import type {
  CompiledSurfacePresentationVisualProgram,
  CompiledVisualTarget,
} from "@/presentation/model";
import {
  createSlideshowRuntimeProgramSource,
  ScaffoldAuthorPreviewApp,
} from "@/runtime/app/ScaffoldAuthorPreviewApp";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { createPresentationPlaybackSession } from "@/runtime/presentation/presentation-playback-session";
import { createAnimeVisualAnimationDriver } from "@/runtime/presentation/visual/anime-visual-animation-driver";
import { createPresentationVisualRuntime } from "@/runtime/presentation/visual/presentation-visual-runtime";
import { createPresentationVisualStateRenderer } from "@/runtime/presentation/visual/presentation-visual-state-renderer";
import { PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import { createVisualTargetResolver } from "@/runtime/presentation/visual/visual-target-resolver";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/runtime/players/slideshow/SlideshowPlayer.css";
import "@/theme/course/designs/pocket-atlas/v1/theme.css";
import "@/styles/globals.css";

import "./AnnotatedFigure.css";
import type { AnnotatedFigureAnnotationProjection } from "./annotated-figure-document-model";
import { AnnotatedFigureRuntimeCaptionList } from "./AnnotatedFigureRuntimeCaptionList";
import { AnnotatedFigureSurface } from "./AnnotatedFigureSurface";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "./content";

const scaffoldApplication = createScaffoldApplication();
const mountedRoots: Root[] = [];
const mountedEditors: TiptapEditor[] = [];

afterEach(() => {
  for (const root of mountedRoots.splice(0)) root.unmount();
  for (const editor of mountedEditors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

describe("Annotated Figure presentation contract", () => {
  it("uses each published annotation ID on its exact pin and caption anchors", async () => {
    const host = document.createElement("div");
    host.className = "sc-course-annotated-figure";
    document.body.append(host);
    const annotations = [
      annotationProjection("annotation01", 1),
      annotationProjection("annotation02", 2),
    ];

    const root = createRoot(host);
    mountedRoots.push(root);
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <AnnotatedFigureSurface
          data={{
            type: "annotated_figure",
            source: { mode: "managed", mediaId: "annotated-figure-markers" },
            alt: "Annotated marker diagram",
            captionDisplay: "popover",
          }}
          annotations={annotations}
          fileUrl={twoToOneImageUrl()}
          markAnnotationTargets
          onActivatePin={() => undefined}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(() => host.querySelectorAll("[data-pin]").length === annotations.length);
    for (const annotation of annotations) {
      const pin = requiredElement<HTMLElement>(host, `[data-pin="${annotation.id}"]`);
      expect(pin).toHaveAttribute("data-presentation-target-id", annotation.id);
      expect(pin.querySelector(`[data-presentation-target-id="${annotation.id}"]`)).toBeNull();
    }

    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <AnnotatedFigureRuntimeCaptionList
          annotations={annotations}
          markAnnotationTargets
          presentation="expanded"
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () => host.querySelectorAll("[data-annotation-id]").length === annotations.length,
    );
    for (const annotation of annotations) {
      const caption = requiredElement<HTMLElement>(host, `[data-annotation-id="${annotation.id}"]`);
      expect(caption).toHaveAttribute("data-presentation-target-id", annotation.id);
      expect(caption.querySelector(`[data-presentation-target-id="${annotation.id}"]`)).toBeNull();
    }
  });

  it("plays, seeks and tears down real annotation choreography without learner interaction", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("surface00001");
    const firstId = EmbeddedNodeIdSchema.parse("annotation01");
    const secondId = EmbeddedNodeIdSchema.parse("annotation02");
    const annotations = [annotationProjection(firstId, 1), annotationProjection(secondId, 2)];
    const host = document.createElement("div");
    const outsideFocus = document.createElement("button");
    outsideFocus.textContent = "Outside focus";
    const surfaceRoot = document.createElement("div");
    surfaceRoot.setAttribute("data-presentation-target-id", surfaceId);
    surfaceRoot.className = "sc-course-annotated-figure";
    host.append(outsideFocus, surfaceRoot);
    document.body.append(host);
    outsideFocus.focus();
    const activation = vi.fn();
    const clicks = vi.fn();
    surfaceRoot.addEventListener("click", clicks);

    const root = createRoot(surfaceRoot);
    mountedRoots.push(root);
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <AnnotatedFigureSurface
          data={{
            type: "annotated_figure",
            source: { mode: "managed", mediaId: "annotated-figure-choreography" },
            alt: "Choreographed annotations",
            captionDisplay: "popover",
          }}
          annotations={annotations}
          fileUrl={twoToOneImageUrl()}
          markAnnotationTargets
          onActivatePin={activation}
        />
      </CourseThemeProvider>,
    );
    await waitForCondition(() => surfaceRoot.querySelectorAll("[data-pin]").length === 2);

    let motionMode: "normal" | "reduced-motion" = "normal";
    const firstHarness = createVisualHarness({
      surfaceId,
      surfaceRoot,
      visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
      getMotionMode: () => motionMode,
    });
    const firstPin = requiredElement<HTMLElement>(surfaceRoot, `[data-pin="${firstId}"]`);
    const secondPin = requiredElement<HTMLElement>(surfaceRoot, `[data-pin="${secondId}"]`);
    const authoredCenter = elementCenter(firstPin);

    expect(firstPin).toHaveAttribute("data-presentation-availability", "withheld");
    expect(secondPin).toHaveAttribute("data-presentation-availability", "available");
    firstHarness.session.play();
    expect(firstHarness.session.getSnapshot().phase).toBe("playing");
    firstHarness.session.pause();
    expect(firstHarness.session.getSnapshot().phase).toBe("paused");

    seek(firstHarness.session, 750);
    expect(firstPin).toHaveAttribute("data-presentation-availability", "available");
    expect(Number.parseFloat(firstPin.style.opacity)).toBeCloseTo(0.5, 1);
    expect(secondPin).toHaveAttribute("data-presentation-availability", "withheld");
    expect(secondPin).toHaveAttribute("aria-hidden", "true");
    expect(secondPin).toHaveAttribute("inert");
    expect(Number.parseFloat(secondPin.style.opacity)).toBeCloseTo(0.5, 1);

    seek(firstHarness.session, 1_350);
    expect(firstPin.style.transform).not.toBe("");
    expectElementCenter(firstPin, authoredCenter);
    motionMode = "reduced-motion";
    seek(firstHarness.session, 1_400);
    expect(firstPin.style.transform).toBe("");
    expect(firstPin.style.outline).toContain("3px");

    seek(firstHarness.session, 0);
    expect(firstPin).toHaveAttribute("data-presentation-availability", "withheld");
    expect(secondPin).toHaveAttribute("data-presentation-availability", "available");
    expect(document.activeElement).toBe(outsideFocus);
    expect(activation).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();

    firstHarness.dispose();
    expect(firstPin).toHaveAttribute("data-presentation-target-id", firstId);
    expect(firstPin).not.toHaveAttribute("data-presentation-availability");
    expect(firstPin.style.opacity).toBe("");
    expect(firstPin.style.outline).toBe("");

    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <AnnotatedFigureRuntimeCaptionList
          annotations={annotations}
          markAnnotationTargets
          presentation="expanded"
        />
      </CourseThemeProvider>,
    );
    await waitForCondition(() => surfaceRoot.querySelectorAll("[data-annotation-id]").length === 2);
    motionMode = "reduced-motion";
    const captionHarness = createVisualHarness({
      surfaceId,
      surfaceRoot,
      visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
      getMotionMode: () => motionMode,
    });
    const firstCaption = requiredElement<HTMLElement>(
      surfaceRoot,
      `[data-annotation-id="${firstId}"]`,
    );

    seek(captionHarness.session, 1_400);
    expect(firstCaption).toHaveAttribute("data-presentation-target-id", firstId);
    expect(firstCaption).toHaveAttribute("data-presentation-availability", "available");
    expect(firstCaption.style.outline).toContain("3px");
    expect(activation).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();

    captionHarness.dispose();
    expect(firstCaption).toHaveAttribute("data-presentation-target-id", firstId);
    expect(firstCaption).not.toHaveAttribute("data-presentation-availability");
    expect(firstCaption.style.outline).toBe("");
  });

  it("keeps the empty media stage usable without a Course recipe", async () => {
    const host = document.createElement("div");
    host.className = "sc-course-annotated-figure";
    host.style.width = "640px";
    document.body.append(host);

    const root = createRoot(host);
    mountedRoots.push(root);
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <AnnotatedFigureSurface
          data={{ type: "annotated_figure", source: null, alt: "", captionDisplay: "list" }}
          annotations={[]}
          fileUrl={null}
        />
      </CourseThemeProvider>,
    );

    const empty = await waitForElement<HTMLElement>(host, ".sc-course-annotated-figure__empty");
    expect(empty.getBoundingClientRect().height).toBeGreaterThan(300);
  });

  it("gives Pocket Atlas a deliberate empty state and 44px pin target", async () => {
    const host = document.createElement("div");
    host.className = "sc-course-annotated-figure";
    host.style.width = "640px";
    document.body.append(host);

    const root = createRoot(host);
    mountedRoots.push(root);
    root.render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider
          appearance="light"
          theme={{
            schemaVersion: 1,
            design: { id: "pocket-atlas", revision: "1" },
            colourSystem: { id: "pocket-atlas", revision: "1" },
            overrides: {},
          }}
        >
          <AnnotatedFigureSurface
            data={{
              type: "annotated_figure",
              source: { mode: "managed", mediaId: "annotated-figure-pocket" },
              alt: "Pocket Atlas annotated diagram",
              captionDisplay: "list",
            }}
            annotations={[{ id: "pocket-pin", number: 1, x: 50, y: 50 }]}
            fileUrl={twoToOneImageUrl()}
            onActivatePin={() => undefined}
          />
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    const pin = await waitForElement<HTMLButtonElement>(
      host,
      ".sc-course-annotated-figure__pin-activate",
    );
    await waitForCondition(() => pin.getBoundingClientRect().width > 0);
    const marker = requiredElement<HTMLElement>(pin, ".sc-course-annotated-figure__pin-number");

    expect(pin.getBoundingClientRect().width).toBe(44);
    expect(pin.getBoundingClientRect().height).toBe(44);
    expect(getComputedStyle(pin).borderRadius).toBe("0px");
    expect(marker.getBoundingClientRect().width).toBe(28);
    expect(marker.getBoundingClientRect().height).toBe(28);
    expect(getComputedStyle(marker).borderTopWidth).toBe("2px");
    expect(getComputedStyle(marker).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("collapses the authoring caption frame when the figure has no annotations", () => {
    const content = document.createElement("div");
    content.className = "sc-course-annotated-figure__content";
    content.dataset.hasAnnotations = "false";

    const nodeViewContent = document.createElement("div");
    nodeViewContent.dataset.nodeViewContentReact = "";

    const renderer = document.createElement("div");
    renderer.className = "react-renderer";

    const captionFrame = document.createElement("div");
    captionFrame.className = "sc-course-annotated-figure__caption-frame";

    renderer.append(captionFrame);
    nodeViewContent.append(renderer);
    content.append(nodeViewContent);
    document.body.append(content);

    expect(getComputedStyle(captionFrame).display).toBe("none");
  });

  it("reserves a caption row only for the Pocket Atlas list lightbox", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    const root = createRoot(host);
    mountedRoots.push(root);
    root.render(
      <CourseThemeProvider
        appearance="light"
        theme={{
          schemaVersion: 1,
          design: { id: "pocket-atlas", revision: "1" },
          colourSystem: { id: "pocket-atlas", revision: "1" },
          overrides: {},
        }}
      >
        <div
          className="sc-course-annotated-figure__runtime-lightbox-composition"
          data-caption-display="list"
          data-testid="list-lightbox"
          style={{ blockSize: "480px" }}
        />
        <div
          className="sc-course-annotated-figure__runtime-lightbox-composition"
          data-caption-display="popover"
          data-testid="popover-lightbox"
          style={{ blockSize: "480px" }}
        >
          <AnnotatedFigureSurface
            data={{
              type: "annotated_figure",
              source: { mode: "managed", mediaId: "annotated-figure-lightbox" },
              alt: "Pocket Atlas expanded annotated diagram",
              captionDisplay: "popover",
            }}
            annotations={[{ id: "lightbox-pin", number: 1, x: 50, y: 50 }]}
            fileUrl={twoToOneImageUrl()}
            onActivatePin={() => undefined}
            presentation="lightbox"
          />
        </div>
      </CourseThemeProvider>,
    );

    const list = await waitForElement<HTMLElement>(host, '[data-testid="list-lightbox"]');
    const popover = requiredElement<HTMLElement>(host, '[data-testid="popover-lightbox"]');

    expect(getComputedStyle(list).gridTemplateRows.split(" ")).toHaveLength(2);
    expect(getComputedStyle(popover).gridTemplateRows.split(" ")).toHaveLength(1);

    const pin = requiredElement<HTMLButtonElement>(
      popover,
      ".sc-course-annotated-figure__pin-activate",
    );
    const marker = requiredElement<HTMLElement>(pin, ".sc-course-annotated-figure__pin-number");
    expect(pin.getBoundingClientRect().width).toBe(44);
    expect(pin.getBoundingClientRect().height).toBe(44);
    expect(marker.getBoundingClientRect().width).toBe(28);
    expect(marker.getBoundingClientRect().height).toBe(28);
  });

  it("mounts one visible caption fallback anchor per annotation across null, missing-port, pending and rejected media in list and popover modes", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("afstates0001") as SurfaceId;
    const firstId = EmbeddedNodeIdSchema.parse("afstatpin001");
    const secondId = EmbeddedNodeIdSchema.parse("afstatpin002");

    const scenarios: Array<{
      readonly label: string;
      readonly captionDisplay: "list" | "popover";
      readonly source: AnnotatedFigureSource;
      readonly mediaPort: MediaPort | null;
      readonly expectedStatusText: string;
      readonly expectedRole: "status" | "alert";
    }> = [
      {
        label: "null source (list)",
        captionDisplay: "list",
        source: null,
        mediaPort: null,
        expectedStatusText: "No image",
        expectedRole: "status",
      },
      {
        label: "null source (popover)",
        captionDisplay: "popover",
        source: null,
        mediaPort: null,
        expectedStatusText: "No image",
        expectedRole: "status",
      },
      {
        label: "missing media port (list)",
        captionDisplay: "list",
        source: { mode: "managed", mediaId: "missing-port-list" },
        mediaPort: null,
        expectedStatusText: "No media port configured.",
        expectedRole: "alert",
      },
      {
        label: "missing media port (popover)",
        captionDisplay: "popover",
        source: { mode: "managed", mediaId: "missing-port-popover" },
        mediaPort: null,
        expectedStatusText: "No media port configured.",
        expectedRole: "alert",
      },
      {
        label: "pending media (list)",
        captionDisplay: "list",
        source: { mode: "managed", mediaId: "pending-list" },
        mediaPort: {
          context: "preview",
          resolve: () => new Promise<string>(() => undefined),
          upload: async () => {
            throw new Error("Unexpected upload");
          },
        },
        expectedStatusText: "Loading image...",
        expectedRole: "status",
      },
      {
        label: "pending media (popover)",
        captionDisplay: "popover",
        source: { mode: "managed", mediaId: "pending-popover" },
        mediaPort: {
          context: "preview",
          resolve: () => new Promise<string>(() => undefined),
          upload: async () => {
            throw new Error("Unexpected upload");
          },
        },
        expectedStatusText: "Loading image...",
        expectedRole: "status",
      },
      {
        label: "rejected media (list)",
        captionDisplay: "list",
        source: { mode: "managed", mediaId: "rejected-list" },
        mediaPort: {
          context: "preview",
          resolve: async () => {
            throw new Error("Media rejected");
          },
          upload: async () => {
            throw new Error("Unexpected upload");
          },
        },
        expectedStatusText: "Media rejected",
        expectedRole: "alert",
      },
      {
        label: "rejected media (popover)",
        captionDisplay: "popover",
        source: { mode: "managed", mediaId: "rejected-popover" },
        mediaPort: {
          context: "preview",
          resolve: async () => {
            throw new Error("Media rejected");
          },
          upload: async () => {
            throw new Error("Unexpected upload");
          },
        },
        expectedStatusText: "Media rejected",
        expectedRole: "alert",
      },
    ];

    for (const scenario of scenarios) {
      const figureId = EmbeddedNodeIdSchema.parse("affigstat001");
      const doc = slideshowAnnotatedFigureDocument({
        surfaceId,
        figures: [
          {
            figureId,
            captionDisplay: scenario.captionDisplay,
            source: scenario.source,
            alt: `Figure ${scenario.label}`,
            annotations: [
              {
                id: firstId,
                title: "First label",
                caption: "First fallback caption",
                x: 25,
                y: 40,
              },
              {
                id: secondId,
                title: "Second label",
                caption: "Second fallback caption",
                x: 75,
                y: 60,
              },
            ],
          },
        ],
      });

      const mounted = await mountRuntimeSlideshowSurface({
        documentContent: doc,
        surfaceId,
        mediaPort: scenario.mediaPort,
      });

      await waitForCondition(() => {
        const message = mounted.surfaceRoot.querySelector(`[role="${scenario.expectedRole}"]`);
        return message?.textContent?.includes(scenario.expectedStatusText);
      });

      expect(mounted.surfaceRoot.querySelectorAll("[data-pin]"), scenario.label).toHaveLength(0);
      const list = requiredElement<HTMLOListElement>(
        mounted.surfaceRoot,
        'ol[aria-label="Annotations"]',
      );
      expect(list.dataset["visual"], scenario.label).toBe("true");
      expect(list.classList.contains("sc-sr-only"), scenario.label).toBe(false);

      const resolver = createVisualTargetResolver(mounted.surfaceRoot);
      for (const annotationId of [firstId, secondId]) {
        expect(anchorCount(mounted.surfaceRoot, annotationId), scenario.label).toBe(1);
        const resolved = resolver.resolve(annotationId);
        expect(resolved, scenario.label).toMatchObject({
          kind: "resolved",
          targetId: annotationId,
        });
        if (resolved.kind !== "resolved") throw new Error("Expected resolved fallback anchor.");
        expect(resolved.element.getAttribute("data-annotation-id"), scenario.label).toBe(
          annotationId,
        );
        expectVisibleAnchor(resolved.element, scenario.label);
      }

      expect(mounted.editor.getHTML(), scenario.label).not.toContain(
        PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE,
      );
      mounted.dispose();
    }
  });

  it("transfers scheduled visual state across pending->ready, pending->error, ready->pending/error/null source swaps and teardown", async () => {
    for (const captionDisplay of ["popover", "list"] as const) {
      const surfaceId = EmbeddedNodeIdSchema.parse("aftrans00001") as SurfaceId;
      const figureId = EmbeddedNodeIdSchema.parse("affigtrns001");
      const firstId = EmbeddedNodeIdSchema.parse("aftrnspin001");
      const secondId = EmbeddedNodeIdSchema.parse("aftrnspin002");

      const pendingResolvers = new Map<
        string,
        { resolve: (url: string) => void; reject: (error: Error) => void }
      >();
      const resolveSpy = vi.fn(
        (mediaId: string) =>
          new Promise<string>((resolve, reject) => {
            pendingResolvers.set(mediaId, { resolve, reject });
          }),
      );
      const mediaPort: MediaPort = {
        context: "preview",
        resolve: resolveSpy,
        upload: async () => {
          throw new Error("Unexpected upload");
        },
      };

      const doc = slideshowAnnotatedFigureDocument({
        surfaceId,
        figures: [
          {
            figureId,
            captionDisplay,
            source: { mode: "managed", mediaId: "media-v1" },
            alt: `Async transfer figure (${captionDisplay})`,
            annotations: [
              { id: firstId, title: "First point", caption: "First details", x: 25, y: 50 },
              { id: secondId, title: "Second point", caption: "Second details", x: 75, y: 50 },
            ],
          },
        ],
      });

      const mounted = await mountRuntimeSlideshowSurface({
        documentContent: doc,
        surfaceId,
        mediaPort,
      });
      await waitForCondition(() => pendingResolvers.has("media-v1"));
      expect(resolveSpy).toHaveBeenCalledTimes(1);

      let motionMode: "normal" | "reduced-motion" = "normal";
      const harness = createVisualHarness({
        surfaceId,
        surfaceRoot: mounted.surfaceRoot,
        visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
        getMotionMode: () => motionMode,
      });

      try {
        const resolver = createVisualTargetResolver(mounted.surfaceRoot);
        const initialFirst = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        const initialSecond = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${secondId}"]`,
        );
        expect(initialFirst).toHaveAttribute("data-presentation-target-id", firstId);
        expect(initialFirst).toHaveAttribute("data-presentation-availability", "withheld");
        expect(getComputedStyle(initialFirst).opacity).toBe("0");
        expect(initialSecond).toHaveAttribute("data-presentation-availability", "available");
        expect(getComputedStyle(initialSecond).opacity).toBe("1");

        // Async pending -> ready while PAUSED at t=0: scheduled withheld/available state transfers immediately.
        requireFigureFixture(pendingResolvers.get("media-v1")).resolve(twoToOneImageUrl());
        await waitForCondition(
          () => mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
        );

        expect(resolveSpy).toHaveBeenCalledTimes(1);
        expect(anchorCount(mounted.surfaceRoot, firstId)).toBe(1);
        expect(anchorCount(mounted.surfaceRoot, secondId)).toBe(1);
        expect(resolver.resolve(firstId)).toMatchObject({ kind: "resolved", targetId: firstId });
        expect(resolver.resolve(secondId)).toMatchObject({ kind: "resolved", targetId: secondId });

        const firstPin = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-pin="${firstId}"]`,
        );
        const secondPin = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-pin="${secondId}"]`,
        );
        expect(firstPin).toHaveAttribute("data-presentation-target-id", firstId);
        expect(secondPin).toHaveAttribute("data-presentation-target-id", secondId);
        expect(getComputedStyle(firstPin).opacity).toBe("0");
        expect(getComputedStyle(firstPin).pointerEvents).toBe("none");
        const firstPinBody = requiredElement<HTMLElement>(
          firstPin,
          ".sc-course-annotated-figure__pin-body",
        );
        expect(firstPinBody).toHaveAttribute("aria-hidden", "true");
        expect(firstPinBody).toHaveAttribute("inert");
        expect(getComputedStyle(secondPin).opacity).toBe("1");

        if (captionDisplay === "list") {
          const remainingFirstCaption = requiredElement<HTMLElement>(
            mounted.surfaceRoot,
            `[data-annotation-id="${firstId}"]`,
          );
          expect(remainingFirstCaption).not.toHaveAttribute("data-presentation-target-id");
          expect(remainingFirstCaption).not.toHaveAttribute("data-presentation-availability");
          expect(remainingFirstCaption).not.toHaveAttribute("aria-hidden");
          expect(remainingFirstCaption).not.toHaveAttribute("inert");
          expect(getComputedStyle(remainingFirstCaption).opacity).toBe("1");
        } else {
          // Available second pin remains keyboard accessible in popover mode.
          const secondButton = requiredElement<HTMLButtonElement>(
            secondPin,
            '[aria-label="View annotation 2"]',
          );
          secondButton.focus();
          expect(document.activeElement).toBe(secondButton);
          await userEvent.keyboard("{Enter}");
          await waitForCondition(
            () => document.querySelector(".sc-course-annotated-figure__caption-popover") !== null,
          );
          await userEvent.keyboard("{Escape}");
          await waitForCondition(
            () => document.querySelector(".sc-course-annotated-figure__caption-popover") === null,
          );
          expect(document.activeElement).toBe(secondButton);
        }

        // Subsequent seek adopts firstPin cleanly with unpoisoned baseline (availability, focus, pulse center).
        await waitForCondition(
          () =>
            mounted.surfaceRoot.querySelector(
              '.sc-course-annotated-figure__canvas[data-media-fit-ready="true"]',
            ) !== null,
        );
        const authoredCenter = elementCenter(firstPin);
        seek(harness.session, 750);
        await waitForCondition(() => !firstPinBody.hasAttribute("inert"));
        expect(firstPin).toHaveAttribute("data-presentation-availability", "available");
        expect(firstPin).not.toHaveAttribute("aria-hidden");
        expect(firstPin).not.toHaveAttribute("inert");
        expect(firstPinBody).not.toHaveAttribute("aria-hidden");
        expect(Number.parseFloat(getComputedStyle(firstPin).opacity)).toBeCloseTo(0.5, 1);
        if (captionDisplay === "popover") {
          const firstButton = requiredElement<HTMLButtonElement>(
            firstPin,
            '[aria-label="View annotation 1"]',
          );
          firstButton.focus();
          expect(document.activeElement).toBe(firstButton);
        }

        seek(harness.session, 1_350);
        expect(firstPin.style.transform).not.toBe("");
        expectElementCenter(firstPin, authoredCenter);

        motionMode = "reduced-motion";
        seek(harness.session, 1_400);
        expect(firstPin.style.outline).toContain("3px");

        // Source swap ready -> pending -> error -> null while PAUSED at t=1400 transfers outline to visible caption.
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
          mode: "managed",
          mediaId: "media-v2",
        });
        await waitForCondition(
          () =>
            mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) === null &&
            pendingResolvers.has("media-v2"),
        );

        expect(anchorCount(mounted.surfaceRoot, firstId)).toBe(1);
        const swappedFirstCaption = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        expect(swappedFirstCaption).toHaveAttribute("data-presentation-target-id", firstId);
        expectVisibleAnchor(swappedFirstCaption, `${captionDisplay}: ready->pending`);
        expect(getComputedStyle(swappedFirstCaption).outlineWidth).toBe("3px");

        // Reject media-v2: stays on visible caption anchor and preserves transferred outline.
        requireFigureFixture(pendingResolvers.get("media-v2")).reject(
          new Error("Replacement media failed"),
        );
        await waitForCondition(() =>
          mounted.surfaceRoot
            .querySelector('[role="alert"]')
            ?.textContent?.includes("Replacement media failed"),
        );
        expect(anchorCount(mounted.surfaceRoot, firstId)).toBe(1);
        expect(getComputedStyle(swappedFirstCaption).outlineWidth).toBe("3px");

        // Swap to null source: stays on visible caption anchor and preserves transferred outline.
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, null);
        await waitForCondition(() =>
          mounted.surfaceRoot.querySelector('[role="status"]')?.textContent?.includes("No image"),
        );
        expect(anchorCount(mounted.surfaceRoot, firstId)).toBe(1);
        expect(getComputedStyle(swappedFirstCaption).outlineWidth).toBe("3px");

        // Dispose WITHOUT intervening seek: detached-pin sentinel clears transferred state cleanly.
        harness.dispose();
        await waitForCondition(() => getComputedStyle(swappedFirstCaption).outlineStyle === "none");
        expect(swappedFirstCaption).not.toHaveAttribute("data-presentation-availability");
        expect(swappedFirstCaption).not.toHaveAttribute(
          "data-annotated-figure-transferred-availability",
        );
        expect(getComputedStyle(swappedFirstCaption).opacity).toBe("1");
      } finally {
        harness.dispose();
        mounted.dispose();
      }
    }

    // Also verify pending -> error while withheld at t=0, followed by seek reveal and teardown.
    const surfaceId = EmbeddedNodeIdSchema.parse("aferr0000001") as SurfaceId;
    const figureId = EmbeddedNodeIdSchema.parse("affigerr0001");
    const firstId = EmbeddedNodeIdSchema.parse("aferrpin0001");
    const secondId = EmbeddedNodeIdSchema.parse("aferrpin0002");
    let rejectMedia!: (error: Error) => void;
    const mounted = await mountRuntimeSlideshowSurface({
      documentContent: slideshowAnnotatedFigureDocument({
        surfaceId,
        figures: [
          {
            figureId,
            captionDisplay: "popover",
            source: { mode: "managed", mediaId: "media-rejects" },
            alt: "Pending to rejected figure",
            annotations: [
              { id: firstId, title: "First", caption: "First caption", x: 30, y: 40 },
              { id: secondId, title: "Second", caption: "Second caption", x: 70, y: 60 },
            ],
          },
        ],
      }),
      surfaceId,
      mediaPort: {
        context: "preview",
        resolve: () =>
          new Promise<string>((_resolve, reject) => {
            rejectMedia = reject;
          }),
        upload: async () => {
          throw new Error("Unexpected upload");
        },
      },
    });
    const harness = createVisualHarness({
      surfaceId,
      surfaceRoot: mounted.surfaceRoot,
      visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
      getMotionMode: () => "normal",
    });
    try {
      const firstCaption = requiredElement<HTMLElement>(
        mounted.surfaceRoot,
        `[data-annotation-id="${firstId}"]`,
      );
      expect(firstCaption).toHaveAttribute("data-presentation-availability", "withheld");
      expect(getComputedStyle(firstCaption).opacity).toBe("0");

      rejectMedia(new Error("Storage offline"));
      await waitForCondition(() =>
        mounted.surfaceRoot
          .querySelector('[role="alert"]')
          ?.textContent?.includes("Storage offline"),
      );
      expect(anchorCount(mounted.surfaceRoot, firstId)).toBe(1);
      expect(firstCaption).toHaveAttribute("data-presentation-availability", "withheld");
      expect(getComputedStyle(firstCaption).opacity).toBe("0");

      seek(harness.session, 1_050);
      expect(firstCaption).toHaveAttribute("data-presentation-availability", "available");
      expect(getComputedStyle(firstCaption).opacity).toBe("1");
      expectVisibleAnchor(firstCaption, "pending->error revealed");
    } finally {
      harness.dispose();
      mounted.dispose();
    }
  });

  it("maintains Author Preview and Learner visual anchor parity across null, rejected, missing-port and pending->ready media without authoring markers", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("afparity0001") as SurfaceId;
    const rejectedSurfaceId = EmbeddedNodeIdSchema.parse("afparity0002") as SurfaceId;
    const nullFigureId = EmbeddedNodeIdSchema.parse("affigpar0001");
    const deferredFigureId = EmbeddedNodeIdSchema.parse("affigpar0003");
    const rejectedFigureId = EmbeddedNodeIdSchema.parse("affigpar0002");
    const nullPinId = EmbeddedNodeIdSchema.parse("afparpin0001");
    const rejectedPinId = EmbeddedNodeIdSchema.parse("afparpin0002");
    const deferredPinId = EmbeddedNodeIdSchema.parse("afparpin0003");

    const configuration: PresentationConfigurationV1 = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId,
          durationMs: 2_000,
          layerTracks: [],
          actions: [
            {
              kind: "animate",
              id: createEmbeddedDataId(),
              isEnabled: true,
              atMs: 500,
              targetId: deferredPinId,
              visual: {
                kind: "reveal",
                transition: { kind: "instant" },
              },
            },
          ],
        },
        {
          surfaceId: rejectedSurfaceId,
          durationMs: 2_000,
          layerTracks: [],
          actions: [],
        },
      ],
    };

    const documentContent = twoColumnParityAnnotatedFigureDocument({
      surfaceId,
      rejectedSurfaceId,
      presentation: configuration,
      primaryFigure: {
        figureId: nullFigureId,
        captionDisplay: "popover",
        source: null,
        alt: "Null source parity figure",
        annotations: [
          { id: nullPinId, title: "Null annotation", caption: "Null fallback copy", x: 30, y: 40 },
        ],
      },
      secondaryFigure: {
        figureId: deferredFigureId,
        captionDisplay: "popover",
        source: { mode: "managed", mediaId: "parity-deferred" },
        alt: "Deferred media parity figure",
        annotations: [
          {
            id: deferredPinId,
            title: "Deferred annotation",
            caption: "Deferred fallback copy",
            x: 60,
            y: 50,
          },
        ],
      },
      rejectedFigure: {
        figureId: rejectedFigureId,
        captionDisplay: "list",
        source: { mode: "managed", mediaId: "parity-rejected" },
        alt: "Rejected media parity figure",
        annotations: [
          {
            id: rejectedPinId,
            title: "Rejected annotation",
            caption: "Rejected fallback copy",
            x: 45,
            y: 55,
          },
        ],
      },
    });

    const parsedDocument = ScaffoldDocumentContentSchema.parse(documentContent);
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

    const deferredResolvers: Array<(url: string) => void> = [];
    const createParityMediaServices = (): ScaffoldLearnerHostServices => ({
      media: {
        context: "preview",
        resolve: (mediaId: string) => {
          if (mediaId === "parity-rejected") {
            return Promise.reject(new Error("Parity image unavailable"));
          }
          return new Promise<string>((resolve) => {
            deferredResolvers.push(resolve);
          });
        },
        upload: async () => {
          throw new Error("Unexpected upload during parity check.");
        },
      },
    });
    const previewServices = createParityMediaServices();
    const learnerServices = createParityMediaServices();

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
        buildCompilationSnapshot: (doc, revision) =>
          buildCompilationSnapshot(
            doc,
            revision,
            authoringEnv.schema,
            scaffoldApplication.authoring.documentTree,
          ),
        fallbackServices: previewServices,
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
      },
      null,
    );
    if (preparedPreview.isErr()) {
      throw new Error(`Expected Author Preview preparation: ${preparedPreview.error.reason}`);
    }

    const previewHost = createSizedHost();
    const learnerHost = createSizedHost();
    const missingPortLearnerHost = createSizedHost();
    const authoringHost = createSizedHost();
    const authoringEditorRef: { current: TiptapEditor | null } = { current: null };

    const previewRoot = createRoot(previewHost);
    const learnerRoot = createRoot(learnerHost);
    const missingPortRoot = createRoot(missingPortLearnerHost);
    const authoringRoot = createRoot(authoringHost);
    mountedRoots.push(previewRoot, learnerRoot, missingPortRoot, authoringRoot);

    previewRoot.render(
      <ScaffoldAuthorPreviewApp
        bootstrap={{
          artifactId: "af-parity-preview",
          title: "Annotated figure parity",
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
          artifactId: "af-parity-learner",
          title: "Annotated figure parity",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerPreparation.value.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={learnerServices}
        slideshowSizing="contained"
      />,
    );

    missingPortRoot.render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "af-parity-missing-port",
          title: "Annotated figure missing port",
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerPreparation.value.learnerContent,
          },
        }}
        composition={scaffoldApplication.runtime}
        services={{}}
        slideshowSizing="contained"
      />,
    );

    authoringRoot.render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <CourseDocumentEditor
            composition={scaffoldApplication.authoring}
            source={{ mode: "document", content: structuredClone(documentContent) }}
            editable
            onReady={(readyEditor) => {
              authoringEditorRef.current = readyEditor;
              mountedEditors.push(readyEditor);
            }}
          />
        </CourseThemeProvider>
      </AppThemeProvider>,
    );

    const primaryPinIds = [nullPinId, deferredPinId] as const;
    const isSurfaceReady = (container: HTMLElement) => {
      const surfaceRoot = container.querySelector<HTMLElement>(
        `[data-node="surface"][data-id="${surfaceId}"]`,
      );
      const rejectedSurfaceRoot = container.querySelector<HTMLElement>(
        `[data-node="surface"][data-id="${rejectedSurfaceId}"]`,
      );
      if (!surfaceRoot || !rejectedSurfaceRoot) return false;
      const deferredEl = surfaceRoot.querySelector<HTMLElement>(
        `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${deferredPinId}"]`,
      );
      return (
        primaryPinIds.every((id) => anchorCount(surfaceRoot, id) === 1) &&
        anchorCount(rejectedSurfaceRoot, rejectedPinId) === 1 &&
        deferredEl?.getAttribute("data-presentation-availability") === "withheld"
      );
    };

    await waitForCondition(
      () =>
        authoringEditorRef.current !== null &&
        deferredResolvers.length >= 2 &&
        isSurfaceReady(previewHost) &&
        isSurfaceReady(learnerHost) &&
        isSurfaceReady(missingPortLearnerHost),
    );

    const inspectParityMount = (
      container: HTMLElement,
      label: string,
      expectedDeferredKind: "caption" | "pin",
    ) => {
      const surfaceRoot = requiredElement<HTMLElement>(
        container,
        `[data-node="surface"][data-id="${surfaceId}"]`,
      );
      const rejectedSurfaceRoot = requiredElement<HTMLElement>(
        container,
        `[data-node="surface"][data-id="${rejectedSurfaceId}"]`,
      );
      const resolver = createVisualTargetResolver(surfaceRoot);
      const rejectedResolver = createVisualTargetResolver(rejectedSurfaceRoot);
      const summary: Record<string, string> = {};
      for (const id of primaryPinIds) {
        expect(anchorCount(surfaceRoot, id), `${label}: ${id}`).toBe(1);
        const resolution = resolver.resolve(id);
        expect(resolution, `${label}: ${id}`).toMatchObject({ kind: "resolved", targetId: id });
        if (resolution.kind !== "resolved") throw new Error("Expected resolved target.");
        const isPin = resolution.element.hasAttribute("data-pin");
        const isCaption = resolution.element.hasAttribute("data-annotation-id");
        summary[id] = isPin ? "pin" : isCaption ? "caption" : "other";
        if (id !== deferredPinId) {
          expectVisibleAnchor(resolution.element, `${label}: ${id}`);
        } else {
          expect(summary[id], `${label}: deferred kind`).toBe(expectedDeferredKind);
          expect(getComputedStyle(resolution.element).opacity, `${label}: deferred withheld`).toBe(
            "0",
          );
          expect(
            getComputedStyle(resolution.element).pointerEvents,
            `${label}: deferred pointerEvents`,
          ).toBe("none");
        }
      }
      expect(anchorCount(rejectedSurfaceRoot, rejectedPinId), `${label}: ${rejectedPinId}`).toBe(1);
      const rejectedResolution = rejectedResolver.resolve(rejectedPinId);
      expect(rejectedResolution, `${label}: ${rejectedPinId}`).toMatchObject({
        kind: "resolved",
        targetId: rejectedPinId,
      });
      if (rejectedResolution.kind !== "resolved") throw new Error("Expected rejected target.");
      summary[rejectedPinId] = rejectedResolution.element.hasAttribute("data-annotation-id")
        ? "caption"
        : "other";
      return summary;
    };

    const pendingPreviewSummary = inspectParityMount(previewHost, "Preview (pending)", "caption");
    const pendingLearnerSummary = inspectParityMount(learnerHost, "Learner (pending)", "caption");
    const missingPortSummary = inspectParityMount(
      missingPortLearnerHost,
      "Learner (missing media port)",
      "caption",
    );
    expect(pendingPreviewSummary).toEqual(pendingLearnerSummary);
    expect(pendingPreviewSummary).toEqual(missingPortSummary);

    // Resolve deferred media for both Preview and Learner while paused at t=0.
    for (const resolve of deferredResolvers.splice(0)) {
      resolve(twoToOneImageUrl());
    }
    await waitForCondition(
      () =>
        previewHost.querySelector(`[data-pin="${deferredPinId}"]`) !== null &&
        learnerHost.querySelector(`[data-pin="${deferredPinId}"]`) !== null,
    );

    const readyPreviewSummary = inspectParityMount(previewHost, "Preview (ready)", "pin");
    const readyLearnerSummary = inspectParityMount(learnerHost, "Learner (ready)", "pin");
    expect(readyPreviewSummary).toEqual(readyLearnerSummary);

    // Authoring DOM must never carry presentation target markers.
    expect(
      authoringHost.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
    ).toHaveLength(0);
    expect(requireFigureFixture(authoringEditorRef.current).getHTML()).not.toContain(
      PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE,
    );
  });
});

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Expected an element for ${selector}.`);
  return element;
}

async function waitForElement<T extends Element>(root: ParentNode, selector: string): Promise<T> {
  await waitForCondition(() => root.querySelector(selector));
  return requiredElement<T>(root, selector);
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for browser state.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function twoToOneImageUrl(): string {
  return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='200'%3E%3Crect width='400' height='200' fill='%2300A689'/%3E%3C/svg%3E";
}

const annotationSchema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { attrs: { id: { default: null } }, content: "text*" },
    text: { inline: true },
  },
});

function annotationProjection(id: string, number: number): AnnotatedFigureAnnotationProjection {
  const captionNode = annotationSchema.node(
    "paragraph",
    { id: `${id}-caption` },
    annotationSchema.text(`Annotation ${number}`),
  );
  return {
    id,
    relativePos: number,
    index: number - 1,
    number,
    title: `Annotation ${number}`,
    x: number * 25,
    y: 50,
    node: captionNode,
    pos: number,
    captionNode,
  };
}

function annotationVisualProgram(
  surfaceId: EmbeddedNodeId,
  firstId: EmbeddedNodeId,
  secondId: EmbeddedNodeId,
): CompiledSurfacePresentationVisualProgram {
  const transition = Object.freeze({
    kind: "fade" as const,
    durationMs: 500,
    easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
  });
  const targets: Array<readonly [EmbeddedNodeId, CompiledVisualTarget]> = [
    [firstId, Object.freeze({ targetId: firstId, initialVisibility: "withheld" as const })],
    [secondId, Object.freeze({ targetId: secondId, initialVisibility: "visible" as const })],
  ];
  return Object.freeze({
    surfaceId,
    durationMs: 2_000,
    targetById: new Map(targets),
    segments: Object.freeze([
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("reveal000001"),
        targetId: firstId,
        startMs: 500,
        endMs: 1_000,
        visual: Object.freeze({ kind: "reveal" as const, transition }),
      }),
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("hide00000001"),
        targetId: secondId,
        startMs: 500,
        endMs: 1_000,
        visual: Object.freeze({ kind: "hide" as const, transition }),
      }),
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("emphasize001"),
        targetId: firstId,
        startMs: 1_100,
        endMs: 1_600,
        visual: Object.freeze({
          kind: "emphasize" as const,
          effect: "pulse" as const,
          durationMs: 500,
          easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
        }),
      }),
    ]),
  });
}

function elementCenter(element: HTMLElement): { readonly x: number; readonly y: number } {
  const bounds = element.getBoundingClientRect();
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

function expectElementCenter(
  element: HTMLElement,
  expected: { readonly x: number; readonly y: number },
): void {
  const center = elementCenter(element);
  expect(center.x).toBeCloseTo(expected.x, 1);
  expect(center.y).toBeCloseTo(expected.y, 1);
}

function createVisualHarness({
  surfaceId,
  surfaceRoot,
  visualProgram,
  getMotionMode,
}: {
  readonly surfaceId: EmbeddedNodeId;
  readonly surfaceRoot: HTMLElement;
  readonly visualProgram: CompiledSurfacePresentationVisualProgram;
  readonly getMotionMode: () => "normal" | "reduced-motion";
}) {
  const session = createPresentationPlaybackSession({
    timeline: Object.freeze({
      surfaceId,
      durationMs: visualProgram.durationMs,
      cues: Object.freeze([]),
      waits: Object.freeze([]),
    }),
    monotonicClock: {
      nowMs: () => 0,
      subscribe: () => () => undefined,
    },
    cueExecutor: {
      execute: async () => Object.freeze({ kind: "succeeded" as const }),
    },
    gatePort: {
      waitUntilSatisfied: async () => undefined,
    },
    autoAdvance: false,
  });
  const visualRuntime = createPresentationVisualRuntime({
    visualProgram,
    layerTracks: [],
    session,
    renderer: createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(surfaceRoot),
      driver: createAnimeVisualAnimationDriver(),
    }),
    getMotionMode,
  });
  return {
    session,
    dispose() {
      visualRuntime.dispose();
      session.dispose();
    },
  };
}

function seek(session: ReturnType<typeof createPresentationPlaybackSession>, timeMs: number): void {
  const result = session.resolveSeekPosition(timeMs);
  if (result.isErr()) throw new Error(`Expected seek, received ${result.error.reason}.`);
  session.seek(result.value);
}

function createSizedHost(): HTMLElement {
  const host = document.createElement("div");
  host.style.cssText = "width:1024px;height:576px;";
  document.body.append(host);
  return host;
}

function anchorCount(rootNode: ParentNode, targetId: EmbeddedNodeId): number {
  return rootNode.querySelectorAll(
    `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${CSS.escape(targetId)}"]`,
  ).length;
}

function expectVisibleAnchor(element: HTMLElement, label: string): void {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  expect(style.display, `${label}: display`).not.toBe("none");
  expect(style.visibility, `${label}: visibility`).toBe("visible");
  expect(rect.width, `${label}: width`).toBeGreaterThan(20);
  expect(rect.height, `${label}: height`).toBeGreaterThan(20);
}

function twoColumnParityAnnotatedFigureDocument({
  surfaceId,
  rejectedSurfaceId,
  primaryFigure,
  secondaryFigure,
  rejectedFigure,
  presentation,
}: {
  readonly surfaceId: SurfaceId;
  readonly rejectedSurfaceId: SurfaceId;
  readonly primaryFigure: AnnotatedFigureFixtureSpec;
  readonly secondaryFigure: AnnotatedFigureFixtureSpec;
  readonly rejectedFigure: AnnotatedFigureFixtureSpec;
  readonly presentation: PresentationConfigurationV1;
}): JSONContent {
  const twoColumnSurface = slideTwoColumnsSurfaceDefinition.createSurface({ surfaceId });
  const primaryRegion = twoColumnSurface.content?.find(
    (child) => child.type === "region" && child.attrs?.["role"] === "primary",
  );
  const secondaryRegion = twoColumnSurface.content?.find(
    (child) => child.type === "region" && child.attrs?.["role"] === "secondary",
  );
  if (!primaryRegion || !secondaryRegion) {
    throw new Error("Two-column slide fixture is missing primary/secondary regions.");
  }
  primaryRegion.content = [createLayerWithContent([annotatedFigureNodeJson(primaryFigure)])];
  secondaryRegion.content = [createLayerWithContent([annotatedFigureNodeJson(secondaryFigure)])];
  assignFixtureIds(twoColumnSurface);

  const rejectedSurface = slideContentSurfaceDefinition.createSurface({
    surfaceId: rejectedSurfaceId,
  });
  const rejectedRegion = rejectedSurface.content?.find((child) => child.type === "region");
  if (!rejectedRegion) throw new Error("Rejected slide fixture is missing its Region.");
  rejectedRegion.content = [createLayerWithContent([annotatedFigureNodeJson(rejectedFigure)])];
  assignFixtureIds(rejectedSurface);

  const documentContent = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Annotated Figure Parity",
  });
  const courseDocument = documentContent.content?.[0];
  if (!courseDocument) throw new Error("Expected courseDocument.");
  const courseSection = courseDocument.content?.find((child) => child.type === "courseSection");
  if (!courseSection) throw new Error("Expected courseSection.");
  courseDocument.attrs = { ...courseDocument.attrs, presentation };
  courseDocument.content = [courseSection, twoColumnSurface, rejectedSurface];
  return documentContent;
}

interface AnnotatedFigureFixtureSpec {
  readonly figureId: EmbeddedNodeId;
  readonly captionDisplay: "list" | "popover";
  readonly source: AnnotatedFigureSource;
  readonly alt: string;
  readonly annotations: ReadonlyArray<{
    readonly id: EmbeddedNodeId;
    readonly title: string;
    readonly caption: string;
    readonly x: number;
    readonly y: number;
  }>;
}

function annotatedFigureNodeJson(figure: AnnotatedFigureFixtureSpec): JSONContent {
  return {
    type: ANNOTATED_FIGURE_NODE,
    attrs: {
      id: figure.figureId,
      data: emptyAnnotatedFigureData({
        source: figure.source,
        alt: figure.alt,
        captionDisplay: figure.captionDisplay,
      }),
    },
    content: [
      { type: ANNOTATED_FIGURE_CANVAS_NODE },
      {
        type: ANNOTATED_FIGURE_LEGEND_NODE,
        content: figure.annotations.map((annotation) => ({
          type: ANNOTATED_FIGURE_ANNOTATION_NODE,
          attrs: {
            id: annotation.id,
            title: annotation.title,
            x: annotation.x,
            y: annotation.y,
          },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: annotation.caption }],
            },
          ],
        })),
      },
    ],
  };
}

function slideshowAnnotatedFigureDocument({
  surfaceId,
  figures,
  presentation,
}: {
  readonly surfaceId: SurfaceId;
  readonly figures: ReadonlyArray<AnnotatedFigureFixtureSpec>;
  readonly presentation?: PresentationConfigurationV1;
}): JSONContent {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((child) => child.type === "region");
  if (!region) throw new Error("Slide content fixture is missing its Region.");
  region.content = [createLayerWithContent(figures.map(annotatedFigureNodeJson))];
  assignFixtureIds(surface);

  const documentContent = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Annotated Figure Presentation",
  });
  const courseDocument = documentContent.content?.[0];
  if (!courseDocument) throw new Error("Expected courseDocument.");
  const courseSection = courseDocument.content?.find((child) => child.type === "courseSection");
  if (!courseSection) throw new Error("Expected courseSection.");
  if (presentation) {
    courseDocument.attrs = { ...courseDocument.attrs, presentation };
  }
  courseDocument.content = [courseSection, surface];
  return documentContent;
}

function assignFixtureIds(node: JSONContent): void {
  if (node.type !== "text") {
    node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
  }
  for (const child of node.content ?? []) assignFixtureIds(child);
}

async function mountRuntimeSlideshowSurface({
  documentContent,
  surfaceId,
  mediaPort,
}: {
  readonly documentContent: JSONContent;
  readonly surfaceId: SurfaceId;
  readonly mediaPort: MediaPort | null;
}) {
  const host = createSizedHost();
  const root = createRoot(host);
  mountedRoots.push(root);
  const editorRef: { current: TiptapEditor | null } = { current: null };

  root.render(
    <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
      <div
        className="sc-slideshow-player__viewport"
        style={{ width: 1024, height: 576, padding: 0 }}
      >
        <div className="sc-slideshow-player__canvas" style={{ width: 1024, height: 576 }}>
          <ScaffoldServicesProvider ports={{ media: mediaPort }}>
            <CourseDocumentRuntimeRenderer
              composition={scaffoldApplication.runtime}
              initialContent={structuredClone(documentContent)}
              visibleSurfaceId={surfaceId}
              onReady={(readyEditor) => {
                editorRef.current = readyEditor;
                mountedEditors.push(readyEditor);
              }}
            />
          </ScaffoldServicesProvider>
        </div>
      </div>
    </CourseThemeProvider>,
  );

  await waitForCondition(
    () =>
      editorRef.current !== null &&
      host.querySelector(`[data-node="surface"][data-id="${surfaceId}"]`) !== null &&
      host.querySelector(".sc-course-annotated-figure") !== null,
  );
  const surfaceRoot = requiredElement<HTMLElement>(
    host,
    `[data-node="surface"][data-id="${surfaceId}"]`,
  );
  let disposed = false;
  return {
    editor: requireFigureFixture(editorRef.current),
    host,
    surfaceRoot,
    dispose() {
      if (disposed) return;
      disposed = true;
      root.unmount();
      editorRef.current?.destroy();
      host.remove();
    },
  };
}

function updateFigureSourceInRuntimeEditor(
  editor: TiptapEditor,
  figureId: EmbeddedNodeId,
  nextSource: AnnotatedFigureSource,
): void {
  let figurePos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === ANNOTATED_FIGURE_NODE && node.attrs["id"] === figureId) {
      figurePos = pos;
      return false;
    }
    return true;
  });
  if (figurePos < 0) throw new Error(`Expected annotated figure "${figureId}".`);
  const node = editor.state.doc.nodeAt(figurePos);
  if (!node) throw new Error(`Missing annotated figure node at ${figurePos}.`);
  editor.view.dispatch(
    editor.state.tr
      .setNodeMarkup(figurePos, undefined, {
        ...node.attrs,
        data: { ...node.attrs["data"], source: nextSource },
      })
      .setMeta("studentGuard", "allow"),
  );
}
