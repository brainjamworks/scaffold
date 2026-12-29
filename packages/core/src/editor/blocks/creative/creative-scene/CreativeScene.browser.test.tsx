import { requirePresent } from "./creative-scene.test-helpers";
import "@/styles/globals.css";

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneV1,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { createScaffoldApplication, creativeSceneExtensionPack } from "@scaffold/core/extensions";
import { createScaffoldArtifact, createScaffoldDocumentContent } from "@scaffold/core/format";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
  type ScaffoldAuthoringArtifact,
  type ScaffoldAuthoringEntryHostServices,
} from "@scaffold/core/ports";
import {
  ScaffoldLearnerApp,
  createCreativeSceneScaffoldRuntimeComposition as createPublicCreativeSceneRuntimeComposition,
} from "@scaffold/core/runtime";
import { createCreativeSceneScaffoldRuntimeComposition as createSourceCreativeSceneRuntimeComposition } from "@/composition/runtime/creative-scene-runtime-composition";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import type { CompiledSurfacePresentationTimeline } from "@/presentation/model";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { SlideshowPlayer } from "@/runtime/players/slideshow/SlideshowPlayer";
import type { SlideshowSurfaceRuntimeComposition } from "@/runtime/players/slideshow/slideshow-surface-runtime-composition";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  setCreativeSceneStageImage,
} from "./content";

interface TrackedCompositionRecord {
  readonly surfaceId: SurfaceId;
  readonly composition: SlideshowSurfaceRuntimeComposition;
  subscribeCalls: number;
  activeSubscribers: number;
}

const compositionProbe = vi.hoisted(() => ({
  current: null as SlideshowSurfaceRuntimeComposition | null,
  records: [] as TrackedCompositionRecord[],
  subscribeCalls: 0,
  activeSubscribers: 0,
}));

vi.mock(
  "@/runtime/players/slideshow/slideshow-surface-runtime-composition",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/runtime/players/slideshow/slideshow-surface-runtime-composition")
      >();
    return {
      ...actual,
      createSlideshowSurfaceRuntimeComposition(
        input: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>[0],
      ) {
        const composition = actual.createSlideshowSurfaceRuntimeComposition(input);
        const record: TrackedCompositionRecord = {
          surfaceId: input.surfaceId,
          composition,
          subscribeCalls: 0,
          activeSubscribers: 0,
        };
        if (composition.presentationControls) {
          const originalSubscribe = composition.presentationControls.subscribe;
          const wrappedControls = Object.freeze({
            ...composition.presentationControls,
            subscribe(listener: () => void) {
              record.subscribeCalls += 1;
              record.activeSubscribers += 1;
              compositionProbe.subscribeCalls += 1;
              compositionProbe.activeSubscribers += 1;
              const unsubscribe = originalSubscribe(listener);
              let unsubscribed = false;
              return () => {
                if (unsubscribed) return;
                unsubscribed = true;
                record.activeSubscribers -= 1;
                compositionProbe.activeSubscribers -= 1;
                unsubscribe();
              };
            },
          });
          const wrappedComposition: SlideshowSurfaceRuntimeComposition = {
            ...composition,
            presentationControls: wrappedControls,
          };
          const trackedRecord: TrackedCompositionRecord = {
            ...record,
            composition: wrappedComposition,
            get subscribeCalls() {
              return record.subscribeCalls;
            },
            set subscribeCalls(v: number) {
              record.subscribeCalls = v;
            },
            get activeSubscribers() {
              return record.activeSubscribers;
            },
            set activeSubscribers(v: number) {
              record.activeSubscribers = v;
            },
          };
          compositionProbe.records.push(trackedRecord);
          compositionProbe.current = wrappedComposition;
          return wrappedComposition;
        }
        compositionProbe.records.push(record);
        compositionProbe.current = composition;
        return composition;
      },
    };
  },
);

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
  compositionProbe.current = null;
  compositionProbe.records.length = 0;
  compositionProbe.subscribeCalls = 0;
  compositionProbe.activeSubscribers = 0;
  vi.restoreAllMocks();
  await page.viewport(1280, 800);
});

async function waitForCondition(condition: () => unknown, timeoutMs = 6_000): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for Chromium browser condition.");
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function createTimedSlideScene(
  options: {
    readonly mediaId?: string;
    readonly alt?: string;
    readonly endX?: number;
    readonly endY?: number;
    readonly startOpacity?: number;
  } = {},
): {
  readonly scene: PortableSceneV1;
  readonly movingBannerId: EmbeddedDataId;
} {
  const base = createStarterCreativeScene();
  const withImage = setCreativeSceneStageImage(base, {
    source: { mode: "managed", mediaId: options.mediaId ?? "slide-timed-diagram" },
    alt: options.alt ?? "Timed slide diagram",
  });
  if (!withImage.ok) throw new Error("Expected valid timed scene with stage image.");

  const banner = requirePresent(withImage.value.objects.find((obj) => obj.kind === "content"));
  const endX = options.endX ?? 100;
  const endY = options.endY ?? 40;
  const startOpacity = options.startOpacity ?? 0.2;
  const scene: PortableSceneV1 = {
    ...withImage.value,
    motionTracks: [
      {
        id: EmbeddedDataIdSchema.parse(createEmbeddedDataId()),
        targetObjectId: banner.id,
        property: "position",
        keyframes: [
          { atMs: 0, value: { x: 0, y: 0 }, easing: "linear" },
          { atMs: 1_000, value: { x: endX, y: endY } },
        ],
      },
      {
        id: EmbeddedDataIdSchema.parse(createEmbeddedDataId()),
        targetObjectId: banner.id,
        property: "opacity",
        keyframes: [
          { atMs: 0, value: startOpacity, easing: "linear" },
          { atMs: 1_000, value: 1 },
        ],
      },
    ],
  };
  return { scene, movingBannerId: banner.id };
}

function createEmptyPresentationTimeline(
  surfaceId: EmbeddedNodeId,
  durationMs: number,
): CompiledSurfacePresentationTimeline {
  return Object.freeze({
    surfaceId,
    durationMs,
    transition: null,
    layerTracks: Object.freeze([]),
    layerTrackByOwnerId: new Map(),
    cues: Object.freeze([]),
    waits: Object.freeze([]),
    visualProgram: Object.freeze({
      surfaceId,
      durationMs,
      targetById: new Map(),
      segments: Object.freeze([]),
    }),
  });
}

function assignMissingNodeIds(node: JSONContent): JSONContent {
  const next: JSONContent = { ...node };
  if (next.type && next.type !== "doc" && next.type !== "text") {
    const attrs = { ...(next.attrs ?? {}) };
    if (typeof attrs["id"] !== "string" || attrs["id"].length === 0) {
      attrs["id"] = createEmbeddedNodeId();
    }
    next.attrs = attrs;
  }
  if (Array.isArray(next.content)) {
    next.content = next.content.map(assignMissingNodeIds);
  }
  return next;
}

describe("Creative Scene Chromium browser verification (RIZ-642)", () => {
  it("renders and completes a managed-media Creative Scene with motion tracks in Flow (PagePlayer) untimed at zero with no extra clock and clean unmount", async () => {
    await page.viewport(1280, 800);

    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const { scene: timedFlowScene, movingBannerId } = createTimedSlideScene({
      mediaId: "flow-diagram-1",
      alt: "Flow scene illustration",
      endX: 120,
      endY: 50,
      startOpacity: 0.25,
    });

    const doc = createScaffoldDocumentContent({ mode: "page" });
    const surface = doc.content?.[0]?.content?.[0];
    if (!surface) throw new Error("Expected default page surface.");
    const sceneBlockId = createEmbeddedNodeId();
    surface.content = [
      {
        type: "paragraph",
        attrs: { id: createEmbeddedNodeId() },
        content: [{ type: "text", text: "Flow introduction" }],
      },
      {
        type: CREATIVE_SCENE_NODE,
        attrs: { id: sceneBlockId, data: timedFlowScene },
      },
    ];

    const mediaPort = createTestMediaPort({ "flow-diagram-1": TEST_IMAGE_DATA_URL });
    const host = document.createElement("div");
    host.style.cssText = "width: 1000px; padding: 16px;";
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);

    root.render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "flow-creative-scene",
          title: "Flow Creative Scene",
          mode: "page",
          publication: { status: "supported", learnerContent: doc },
        }}
        composition={createPublicCreativeSceneRuntimeComposition()}
        services={{ media: mediaPort }}
      />,
    );

    await waitForCondition(
      () =>
        host.querySelector('[data-runtime-player="page"]') !== null &&
        host.querySelector(
          `[data-creative-scene-runtime="ready"][data-node-id="${sceneBlockId}"]`,
        ) !== null &&
        host.querySelector<HTMLImageElement>('img[alt="Flow scene illustration"]')?.complete ===
          true,
    );

    // Runtime lane renders C3 PortableSceneRenderer only, never authoring UI
    expect(host.querySelector("[data-scene-renderer]")).not.toBeNull();
    expect(host.querySelector("[data-creative-scene-authoring]")).toBeNull();

    const readFlowBannerPose = () => {
      const el = requirePresent(
        host.querySelector<HTMLElement>(`[data-scene-object-id="${movingBannerId}"]`),
      );
      return {
        tx: Number(el.dataset["sceneTx"]),
        ty: Number(el.dataset["sceneTy"]),
        opacity: Number(el.dataset["sceneOpacity"]),
      };
    };

    // Flow PagePlayer remains strictly untimed at t=0 with zero presentation clock or interval timers
    expect(readFlowBannerPose()).toEqual({ tx: 0, ty: 0, opacity: 0.25 });
    expect(compositionProbe.records).toHaveLength(0);
    expect(compositionProbe.subscribeCalls).toBe(0);
    expect(setIntervalSpy).not.toHaveBeenCalled();

    // Wait across real wall-clock frames to confirm no hidden timer advances motion tracks
    await new Promise<void>((resolve) => window.setTimeout(resolve, 180));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(readFlowBannerPose()).toEqual({ tx: 0, ty: 0, opacity: 0.25 });
    expect(setIntervalSpy).not.toHaveBeenCalled();

    const pin1 = requirePresent(
      host.querySelector<HTMLButtonElement>('button[aria-label="Inspect Point 1"]'),
    );
    await userEvent.click(pin1);
    await waitForCondition(() => host.textContent?.includes("First interactive detail"));
    expect(readFlowBannerPose()).toEqual({ tx: 0, ty: 0, opacity: 0.25 });

    // Complete second pin via keyboard in logical alternative view
    const logicalBtn = requirePresent(
      [...host.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "Logical alternative",
      ),
    );
    await userEvent.click(logicalBtn);
    await waitForCondition(() => host.querySelector("[data-scene-logical-view]") !== null);

    const logicalPin2 = requirePresent(
      host.querySelector<HTMLButtonElement>('button[aria-label="Inspect Point 2"]'),
    );
    logicalPin2.focus();
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () =>
        host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset["sceneCompleted"] ===
        "true",
    );
    expect(compositionProbe.records).toHaveLength(0);
    expect(setIntervalSpy).not.toHaveBeenCalled();

    // Clean unmount
    root.unmount();
    roots = roots.filter((entry) => entry !== root);
    expect(host.querySelector("[data-scene-renderer]")).toBeNull();
  });

  it("isolates timed Creative Scenes mounted on BOTH slides across seeks, navigate away, return, fresh controls rebind, and clean unmount with zero subscriber leaks", async () => {
    await page.viewport(1280, 800);

    const slide1Timed = createTimedSlideScene({
      mediaId: "slide-1-timed-diagram",
      alt: "Slide 1 timed diagram",
      endX: 100,
      endY: 40,
      startOpacity: 0.2,
    });
    const slide2Timed = createTimedSlideScene({
      mediaId: "slide-2-timed-diagram",
      alt: "Slide 2 timed diagram",
      endX: 80,
      endY: -30,
      startOpacity: 0.3,
    });
    const slide1Id = EmbeddedNodeIdSchema.parse("scnsld000001");
    const slide2Id = EmbeddedNodeIdSchema.parse("scnsld000002");
    const slide1SceneBlockId = EmbeddedNodeIdSchema.parse("scnblk000001");
    const slide2SceneBlockId = EmbeddedNodeIdSchema.parse("scnblk000002");

    const slide1 = slideContentSurfaceDefinition.createSurface({ surfaceId: slide1Id });
    const slide1Region = slide1.content?.find((child) => child.type === "region");
    if (!slide1Region) throw new Error("Expected slide 1 main region.");
    slide1Region.content = [
      createLayerWithContent([
        {
          type: CREATIVE_SCENE_NODE,
          attrs: { id: slide1SceneBlockId, data: slide1Timed.scene },
        },
      ]),
    ];

    const slide2 = slideContentSurfaceDefinition.createSurface({ surfaceId: slide2Id });
    const slide2Region = slide2.content?.find((child) => child.type === "region");
    if (!slide2Region) throw new Error("Expected slide 2 main region.");
    slide2Region.content = [
      createLayerWithContent([
        {
          type: CREATIVE_SCENE_NODE,
          attrs: { id: slide2SceneBlockId, data: slide2Timed.scene },
        },
      ]),
    ];

    const documentJson = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: slide1Id,
      initialCourseSectionTitle: "Module 1",
    });
    const courseDocument = documentJson.content?.[0];
    const sectionHeader = courseDocument?.content?.[0];
    if (!courseDocument || !sectionHeader) {
      throw new Error("Expected slideshow courseDocument and initial courseSection.");
    }
    courseDocument.content = [
      sectionHeader,
      assignMissingNodeIds(slide1),
      assignMissingNodeIds(slide2),
    ];

    const structure = projectCourseStructure(documentJson);
    if (!structure || structure.kind !== "slideshow") {
      throw new Error("Expected valid slideshow structure.");
    }

    const runtimeComposition = createSourceCreativeSceneRuntimeComposition();
    const readiness = checkRuntimeDocumentReadiness(documentJson, runtimeComposition);
    if (readiness.status !== "supported") {
      throw new Error(
        `Expected supported runtime readiness, got ${readiness.status}: ${JSON.stringify(readiness)}`,
      );
    }

    const timeline1 = createEmptyPresentationTimeline(slide1Id, 1_000);
    const timeline2 = createEmptyPresentationTimeline(slide2Id, 1_000);
    const programSource = (surfaceId: SurfaceId) => {
      if (surfaceId === slide1Id) {
        return Object.freeze({
          surfaceId: slide1Id,
          presentation: Object.freeze({
            timeline: timeline1,
            autoAdvance: false,
          }),
        });
      }
      if (surfaceId === slide2Id) {
        return Object.freeze({
          surfaceId: slide2Id,
          presentation: Object.freeze({
            timeline: timeline2,
            autoAdvance: false,
          }),
        });
      }
      return undefined;
    };

    const mediaPort = createTestMediaPort({
      "slide-1-timed-diagram": TEST_IMAGE_DATA_URL,
      "slide-2-timed-diagram": TEST_IMAGE_DATA_URL,
    });
    const host = document.createElement("div");
    host.style.cssText = "width: 1100px; height: 680px;";
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);

    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <ScaffoldServicesProvider ports={{ media: mediaPort }}>
          <SlideshowPlayer
            artifactId="slide-timed-both-scenes"
            preparedDocument={readiness.preparedDocument}
            structure={structure}
            autoPlayPresentation={false}
            surfaceRuntimeProgramSource={programSource}
          />
        </ScaffoldServicesProvider>
      </CourseThemeProvider>,
    );

    const readPose = (objectId: EmbeddedDataId) => {
      const el = requirePresent(
        host.querySelector<HTMLElement>(`[data-scene-object-id="${objectId}"]`),
      );
      return {
        tx: Number(el.dataset["sceneTx"]),
        ty: Number(el.dataset["sceneTy"]),
        opacity: Number(el.dataset["sceneOpacity"]),
      };
    };

    await waitForCondition(
      () =>
        compositionProbe.records.length === 1 &&
        requirePresent(compositionProbe.records[0]).surfaceId === slide1Id &&
        requirePresent(compositionProbe.records[0]).activeSubscribers >= 2 &&
        host.querySelector(`[data-scene-object-id="${slide1Timed.movingBannerId}"]`) !== null &&
        host.querySelector(`[data-scene-object-id="${slide2Timed.movingBannerId}"]`) !== null &&
        host.querySelector<HTMLImageElement>('img[alt="Slide 1 timed diagram"]')?.complete === true,
    );

    const firstSlide1Record = requirePresent(compositionProbe.records[0]);
    const expectedSlide1Untimed = { tx: 0, ty: 0, opacity: 0.2 };
    const expectedSlide2Untimed = { tx: 0, ty: 0, opacity: 0.3 };

    // 1. Slide 1 active (awaiting-start baseline), Slide 2 mounted & inactive (untimed at zero)
    expect(readPose(slide1Timed.movingBannerId)).toEqual({ tx: 0, ty: 0, opacity: 1 });
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // Forward seek Slide 1 to t=1000ms -> Slide 1 moves; Slide 2 stays untimed at zero
    expect((await requirePresent(firstSlide1Record.composition.seek)(1_000)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide1Timed.movingBannerId).tx === 100);
    expect(readPose(slide1Timed.movingBannerId)).toEqual({ tx: 100, ty: 40, opacity: 1 });
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // Reverse seek Slide 1 to t=250ms -> Slide 1 interpolates; Slide 2 stays untimed at zero
    expect((await requirePresent(firstSlide1Record.composition.seek)(250)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide1Timed.movingBannerId).tx === 25);
    expect(readPose(slide1Timed.movingBannerId)).toEqual({ tx: 25, ty: 10, opacity: 0.4 });
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // Reverse seek Slide 1 to t=0ms -> exact t=0 keyframe; Slide 2 stays untimed at zero
    expect((await requirePresent(firstSlide1Record.composition.seek)(0)).isOk()).toBe(true);
    await waitForCondition(
      () =>
        readPose(slide1Timed.movingBannerId).tx === 0 &&
        readPose(slide1Timed.movingBannerId).opacity === 0.2,
    );
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // Restart Slide 1 -> awaiting-start baseline; then complete Slide 1 at t=1000ms to unlock Next slide
    expect(
      (await requirePresent(firstSlide1Record.composition.presentationControls).restart()).isOk(),
    ).toBe(true);
    await waitForCondition(() => readPose(slide1Timed.movingBannerId).opacity === 1);
    expect((await requirePresent(firstSlide1Record.composition.seek)(1_000)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide1Timed.movingBannerId).tx === 100);
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // 2. Navigate away from Slide 1 -> Slide 2
    const nextSlideBtn = requirePresent(
      host.querySelector<HTMLButtonElement>('button[aria-label="Next slide"]'),
    );
    await waitForCondition(() => !nextSlideBtn.disabled);
    nextSlideBtn.focus();
    await userEvent.click(nextSlideBtn);

    await waitForCondition(
      () =>
        compositionProbe.records.length === 2 &&
        requirePresent(compositionProbe.records[1]).surfaceId === slide2Id &&
        requirePresent(compositionProbe.records[1]).activeSubscribers >= 2 &&
        firstSlide1Record.activeSubscribers === 0,
    );

    const slide2Record = requirePresent(compositionProbe.records[1]);
    expect(slide2Record.composition.presentationControls).not.toBe(
      firstSlide1Record.composition.presentationControls,
    );
    // Slide 1 unsubscribed completely and returned to untimed pose at t=0
    expect(firstSlide1Record.activeSubscribers).toBe(0);
    expect(readPose(slide1Timed.movingBannerId)).toEqual(expectedSlide1Untimed);
    // Slide 2 is now active at awaiting-start baseline
    expect(readPose(slide2Timed.movingBannerId)).toEqual({ tx: 0, ty: 0, opacity: 1 });

    // Seek Slide 2 forward & reverse -> Slide 2 tracks seeks while inactive Slide 1 stays untimed at zero
    expect((await requirePresent(slide2Record.composition.seek)(1_000)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide2Timed.movingBannerId).tx === 80);
    expect(readPose(slide2Timed.movingBannerId)).toEqual({ tx: 80, ty: -30, opacity: 1 });
    expect(readPose(slide1Timed.movingBannerId)).toEqual(expectedSlide1Untimed);

    expect((await requirePresent(slide2Record.composition.seek)(500)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide2Timed.movingBannerId).tx === 40);
    const slide2HalfPose = readPose(slide2Timed.movingBannerId);
    expect(slide2HalfPose.tx).toBe(40);
    expect(slide2HalfPose.ty).toBe(-15);
    expect(slide2HalfPose.opacity).toBeCloseTo(0.65, 6);
    expect(readPose(slide1Timed.movingBannerId)).toEqual(expectedSlide1Untimed);

    // 3. Navigate back from Slide 2 -> Slide 1 -> unsubscribe Slide 2 & rebind Slide 1 to fresh controls
    const prevSlideBtn = requirePresent(
      host.querySelector<HTMLButtonElement>('button[aria-label="Previous slide"]'),
    );
    await waitForCondition(() => !prevSlideBtn.disabled);
    prevSlideBtn.focus();
    await userEvent.click(prevSlideBtn);

    await waitForCondition(
      () =>
        compositionProbe.records.length === 3 &&
        requirePresent(compositionProbe.records[2]).surfaceId === slide1Id &&
        requirePresent(compositionProbe.records[2]).activeSubscribers >= 2 &&
        slide2Record.activeSubscribers === 0,
    );

    const returnedSlide1Record = requirePresent(compositionProbe.records[2]);
    expect(returnedSlide1Record.composition.presentationControls).not.toBe(
      firstSlide1Record.composition.presentationControls,
    );
    expect(returnedSlide1Record.composition.presentationControls).not.toBe(
      slide2Record.composition.presentationControls,
    );
    expect(firstSlide1Record.activeSubscribers).toBe(0);
    expect(slide2Record.activeSubscribers).toBe(0);
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);
    expect(readPose(slide1Timed.movingBannerId)).toEqual({ tx: 0, ty: 0, opacity: 1 });

    // Seeks on returned Slide 1 drive Slide 1 cleanly while Slide 2 stays untimed at zero
    expect((await requirePresent(returnedSlide1Record.composition.seek)(500)).isOk()).toBe(true);
    await waitForCondition(() => readPose(slide1Timed.movingBannerId).tx === 50);
    const returnedSlide1HalfPose = readPose(slide1Timed.movingBannerId);
    expect(returnedSlide1HalfPose.tx).toBe(50);
    expect(returnedSlide1HalfPose.ty).toBe(20);
    expect(returnedSlide1HalfPose.opacity).toBeCloseTo(0.6, 6);
    expect(readPose(slide2Timed.movingBannerId)).toEqual(expectedSlide2Untimed);

    // 4. Unmount cleanly releases every remaining subscription across all compositions
    root.unmount();
    roots = roots.filter((entry) => entry !== root);
    await waitForCondition(() => compositionProbe.activeSubscribers === 0);
    expect(firstSlide1Record.activeSubscribers).toBe(0);
    expect(slide2Record.activeSubscribers).toBe(0);
    expect(returnedSlide1Record.activeSubscribers).toBe(0);
    expect(compositionProbe.activeSubscribers).toBe(0);
  });

  it("inserts, edits inline labels, saves, and previews Creative Scene through ScaffoldAuthoringEntry", async () => {
    await page.viewport(1440, 960);

    const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
    const artifact: ScaffoldAuthoringArtifact = createScaffoldArtifact({
      id: "authoring-scene-smoke",
      title: "Creative Scene Smoke",
      mode: "page",
    });

    let savedArtifact: ScaffoldAuthoringArtifact | null = null;
    const saveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      savedArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: "rev-1" });
    });
    const services: ScaffoldAuthoringEntryHostServices = {
      artifactCreation: {
        createArtifactMetadata: vi.fn(async () => ({
          id: "unused-created-artifact",
        })),
      },
      artifactPersistence: {
        saveArtifact,
      },
      learnerPublication: {
        getStatus: vi.fn(async () =>
          learnerPublicationStatusSucceeded({
            currentArtifactRevision: "rev-0",
            publishedArtifactRevision: null,
            publishedAt: null,
          }),
        ),
        publish: vi.fn(async (payload) =>
          learnerPublishSucceeded({
            currentArtifactRevision: payload.sourceArtifactRevision,
            publishedArtifactRevision: payload.sourceArtifactRevision,
            publishedAt: "2026-12-27T12:00:00.000Z",
          }),
        ),
      },
      media: createTestMediaPort(),
    };

    const host = document.createElement("div");
    host.style.cssText = "width: 1400px; height: 900px;";
    document.body.append(host);
    hosts.push(host);
    const root = createRoot(host);
    roots.push(root);

    root.render(
      <ScaffoldAuthoringEntry
        application={app}
        artifact={artifact}
        services={services}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save test doc
            </button>
          ),
        })}
      />,
    );

    await waitForCondition(() => host.querySelector(".ProseMirror p") !== null);

    // Focus Flow paragraph and insert Creative Scene from Block Strip (Media category)
    const p = requirePresent(host.querySelector<HTMLElement>(".ProseMirror p"));
    await userEvent.click(p);

    const mediaTab = page.getByRole("complementary", { name: "Insert block" }).getByRole("button", {
      name: "Media",
    });
    await userEvent.click(mediaTab);
    await userEvent.click(page.getByRole("button", { name: "Creative scene" }));

    await waitForCondition(
      () => host.querySelector('[data-creative-scene-authoring="ready"]') !== null,
    );
    expect(host.querySelector("[data-creative-scene-runtime]")).toBeNull();

    // Edit hotspot 1 label inline
    const hotspot1Input = page.getByLabelText("Hotspot 1 label");
    await userEvent.clear(hotspot1Input);
    await userEvent.type(hotspot1Input, "Inspect Solar Core");
    await userEvent.keyboard("{Enter}");

    // Save canonical document
    await userEvent.click(page.getByRole("button", { name: "Save test doc" }));
    await waitForCondition(() => savedArtifact !== null);

    // Switch to Preview -> mounts C3 PortableSceneRenderer with updated label, zero authoring view
    await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
    await waitForCondition(
      () =>
        host.querySelector('[data-creative-scene-runtime="ready"]') !== null &&
        host.querySelector('button[aria-label="Inspect Solar Core"]') !== null,
    );
    expect(host.querySelector("[data-creative-scene-authoring]")).toBeNull();

    // Interact in Preview to confirm live working scene
    await userEvent.click(page.getByRole("button", { name: "Inspect Solar Core" }));
    await userEvent.click(page.getByRole("button", { name: "Inspect Point 2" }));
    await waitForCondition(
      () =>
        host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset["sceneCompleted"] ===
        "true",
    );
  });
});
