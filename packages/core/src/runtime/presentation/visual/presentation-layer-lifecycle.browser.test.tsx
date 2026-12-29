import type { Editor } from "@tiptap/core";
import type {
  EmbeddedDataId,
  EmbeddedNodeId,
  PresentationConfigurationV1,
} from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import {
  compilePresentation,
  createPresentationPlaybackPosition,
  sceneAt,
  type CompiledSurfacePresentationTimeline,
} from "@/presentation/model";
import {
  getPresentationLayerRuntimeForEditor,
  getRuntimeSemanticDocumentSourceForEditor,
} from "@/runtime/foundation/runtime-semantic-document";
import { SlideshowPlayer } from "@/runtime/players/slideshow/SlideshowPlayer";
import {
  checkRuntimeDocumentReadiness,
  CourseDocumentRuntimeRenderer,
} from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import { createAnimeVisualAnimationDriver } from "./anime-visual-animation-driver";
import { createPresentationVisualStateRenderer } from "./presentation-visual-state-renderer";
import { createVisualTargetResolver } from "./visual-target-resolver";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
});

describe("Presentation Layer lifecycle across disposal and revisit", () => {
  it("clears stale selection on slide leave and restores initial Layer on revisit without briefly exposing inactive content", async () => {
    const fixture = createTwoSlideLayerFixture();
    const structure = projectCourseStructure(fixture.document);
    if (!structure || structure.mode !== "slideshow") {
      throw new Error("Expected a projected Slideshow structure.");
    }
    const readiness = checkRuntimeDocumentReadiness(fixture.document, runtimeComposition);
    if (readiness.status !== "supported") {
      throw new Error(`Expected supported document, received ${readiness.status}.`);
    }

    let editor: TiptapEditor | null = null;
    const host = createHost();
    const root = mountRoot(host);
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={readiness.preparedDocument}
          structure={structure}
          sizing="contained"
          autoPlayPresentation={false}
          surfaceRuntimeProgramSource={(requestedSurfaceId) =>
            requestedSurfaceId === fixture.firstSurfaceId
              ? {
                  presentation: {
                    timeline: compiledFirstSlideTimeline(fixture),
                    autoAdvance: false,
                  },
                }
              : undefined
          }
          onRendererReady={(readyEditor) => {
            editor = readyEditor;
          }}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () =>
        editor !== null &&
        layerElementOrNull(host, fixture.layerAId)?.dataset["layerState"] === "active" &&
        buttonByNameOrNull(host, "Play presentation")?.disabled === false,
    );

    const runtimeEditor = requirePresent<Editor>(editor);
    const layerRuntime = getPresentationLayerRuntimeForEditor(runtimeEditor);
    const layerA = requiredLayer(host, fixture.layerAId);
    const layerB = requiredLayer(host, fixture.layerBId);

    expectExclusiveLayer(layerA, layerB);
    expect(layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId)).toBe(
      fixture.layerAId,
    );

    // Play Slide 1 past the 300ms cut to Layer B and wait for completion (600ms).
    buttonByName(host, "Play presentation").click();
    await waitForCondition(() => layerB.dataset["layerState"] === "active");
    expectExclusiveLayer(layerB, layerA);
    expect(layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId)).toBe(
      fixture.layerBId,
    );
    await waitForCondition(() => buttonByNameOrNull(host, "Next slide")?.disabled === false);

    // Track whether both Layers are ever active simultaneously during leave or revisit.
    let simultaneousActiveObserved = false;
    let inactiveLayerBExposedDuringRevisit = false;
    let observingRevisit = false;
    const observer = new MutationObserver(() => {
      const aActive = layerA.getAttribute("data-layer-state") === "active" && !layerA.hidden;
      const bActive = layerB.getAttribute("data-layer-state") === "active" && !layerB.hidden;
      if (aActive && bActive) simultaneousActiveObserved = true;
      if (observingRevisit && bActive) inactiveLayerBExposedDuringRevisit = true;
    });
    observer.observe(requiredSurface(host, fixture.firstSurfaceId), {
      attributes: true,
      subtree: true,
    });

    // Leave Slide 1 -> Slide 2: Slide 1's visual runtime disposes and clears stale selection.
    buttonByName(host, "Next slide").click();
    await waitForCondition(
      () =>
        requiredSurface(host, fixture.secondSurfaceId).getAttribute(
          "data-runtime-surface-state",
        ) === "current" &&
        layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId) === undefined,
    );
    await nextFrame();
    expectExclusiveLayer(layerA, layerB);

    // Revisit Slide 1: Layer A must already be active and Layer B must never be briefly exposed.
    observingRevisit = true;
    buttonByName(host, "Previous slide").click();
    await waitForCondition(
      () =>
        requiredSurface(host, fixture.firstSurfaceId).getAttribute("data-runtime-surface-state") ===
          "current" &&
        layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId) ===
          fixture.layerAId &&
        buttonByNameOrNull(host, "Play presentation")?.disabled === false,
    );
    await nextFrame();
    observer.disconnect();

    expect(simultaneousActiveObserved).toBe(false);
    expect(inactiveLayerBExposedDuringRevisit).toBe(false);
    expectExclusiveLayer(layerA, layerB);

    // Playing again after revisit switches Layer A -> Layer B on the one Surface clock.
    buttonByName(host, "Play presentation").click();
    await waitForCondition(() => layerB.dataset["layerState"] === "active");
    expectExclusiveLayer(layerB, layerA);
  });

  it("applies initial selection on a remounted root and blocks stale disposal from clearing newer mounts", async () => {
    const fixture = createTwoSlideLayerFixture();
    let editor: TiptapEditor | null = null;
    const host = createHost();
    mountRoot(host).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <CourseDocumentRuntimeRenderer
          composition={runtimeComposition}
          initialContent={fixture.document}
          visibleSurfaceId={fixture.firstSurfaceId}
          onReady={(readyEditor) => {
            editor = readyEditor;
          }}
        />
      </CourseThemeProvider>,
    );

    await waitForCondition(
      () =>
        editor !== null &&
        layerElementOrNull(host, fixture.layerAId)?.dataset["layerState"] === "active",
    );

    const runtimeEditor = requirePresent<Editor>(editor);
    const layerRuntime = getPresentationLayerRuntimeForEditor(runtimeEditor);
    const semanticSource = getRuntimeSemanticDocumentSourceForEditor(runtimeEditor);
    if (semanticSource.courseStructure.mode !== "slideshow") {
      throw new Error("Expected a mounted slideshow.");
    }
    const compilation = compilePresentation({
      configuration: fixture.configuration,
      courseStructure: semanticSource.courseStructure,
      semanticSnapshot: semanticSource.semantics,
      controlCapabilities: getControlCapabilityCatalogueForEditor(runtimeEditor),
    });
    if (compilation.isErr()) {
      throw new Error(`Expected compilation to succeed: ${compilation.error.reason}`);
    }
    const surfaceOutcome = compilation.value.surfaces.find(
      (surface) => surface.surfaceId === fixture.firstSurfaceId,
    );
    if (surfaceOutcome?.status !== "playable") {
      throw new Error("Expected a playable Surface Presentation timeline.");
    }
    const timeline = surfaceOutcome.program;
    const surfaceRoot = requiredSurface(host, fixture.firstSurfaceId);
    const layerA = requiredLayer(surfaceRoot, fixture.layerAId);
    const layerB = requiredLayer(surfaceRoot, fixture.layerBId);

    const firstRenderer = createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(surfaceRoot),
      driver: createAnimeVisualAnimationDriver(),
      layerApplication: layerRuntime.createApplicationPort(surfaceRoot),
    });
    firstRenderer.apply(
      sceneAt(
        timeline.visualProgram,
        timeline.layerTracks,
        createPresentationPlaybackPosition(0, "before-actions"),
        "normal",
      ),
    );
    expectExclusiveLayer(layerA, layerB);
    expect(layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId)).toBe(
      fixture.layerAId,
    );

    // Mount a second renderer on a remounted root whose DOM starts with stale Layer B active,
    // while the editor-scoped runtime already holds Layer A for the same Surface.
    const remountedRoot = surfaceRoot.cloneNode(true);
    if (!(remountedRoot instanceof HTMLElement)) throw new Error("Expected a cloned Surface.");
    host.append(remountedRoot);
    const remountedLayerA = requiredLayer(remountedRoot, fixture.layerAId);
    const remountedLayerB = requiredLayer(remountedRoot, fixture.layerBId);
    remountedLayerA.removeAttribute("data-layer-active");
    remountedLayerA.dataset["layerState"] = "inactive";
    remountedLayerA.hidden = true;
    remountedLayerA.setAttribute("inert", "");
    remountedLayerA.setAttribute("aria-hidden", "true");
    remountedLayerB.setAttribute("data-layer-active", "");
    remountedLayerB.dataset["layerState"] = "active";
    remountedLayerB.hidden = false;
    remountedLayerB.removeAttribute("inert");
    remountedLayerB.removeAttribute("aria-hidden");
    expectExclusiveLayer(remountedLayerB, remountedLayerA);

    const remountMutations: Array<{ readonly layerId: string; readonly state: string | null }> = [];
    const remountObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state") {
          const target = record.target;
          if (!(target instanceof HTMLElement))
            throw new Error("Expected an HTML mutation target.");
          remountMutations.push({
            layerId: requirePresent(target.dataset["layerId"]),
            state: target.getAttribute("data-layer-state"),
          });
        }
      }
    });
    remountObserver.observe(remountedRoot, { attributes: true, subtree: true });

    const secondRenderer = createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(remountedRoot),
      driver: createAnimeVisualAnimationDriver(),
      layerApplication: layerRuntime.createApplicationPort(remountedRoot),
    });
    secondRenderer.apply(
      sceneAt(
        timeline.visualProgram,
        timeline.layerTracks,
        createPresentationPlaybackPosition(0, "before-actions"),
        "normal",
      ),
    );
    await nextFrame();
    remountObserver.disconnect();

    expect(remountMutations).toEqual([
      { layerId: fixture.layerBId, state: "inactive" },
      { layerId: fixture.layerAId, state: "active" },
    ]);
    expectExclusiveLayer(remountedLayerA, remountedLayerB);
    expect(layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId)).toBe(
      fixture.layerAId,
    );

    // Stale disposal of the earlier renderer must not clear the newer renderer's selection or DOM.
    firstRenderer.dispose();
    expect(layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId)).toBe(
      fixture.layerAId,
    );
    expectExclusiveLayer(remountedLayerA, remountedLayerB);

    secondRenderer.dispose();
    expect(
      layerRuntime.getSelectedLayerId(fixture.firstSurfaceId, fixture.regionId),
    ).toBeUndefined();
    remountedRoot.remove();
  });
});

interface TwoSlideLayerFixture {
  readonly document: JSONContent;
  readonly firstSurfaceId: SurfaceId;
  readonly secondSurfaceId: SurfaceId;
  readonly regionId: EmbeddedNodeId;
  readonly layerAId: EmbeddedNodeId;
  readonly layerBId: EmbeddedNodeId;
  readonly calloutAId: EmbeddedNodeId;
  readonly calloutBId: EmbeddedNodeId;
  readonly switchToBId: EmbeddedDataId;
  readonly revealBId: EmbeddedDataId;
  readonly configuration: PresentationConfigurationV1;
}

function createTwoSlideLayerFixture(): TwoSlideLayerFixture {
  const firstSurfaceId = createEmbeddedNodeId() as SurfaceId;
  const secondSurfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const calloutAId = createEmbeddedNodeId();
  const calloutBId = createEmbeddedNodeId();
  const switchToBId = createEmbeddedDataId();
  const revealBId = createEmbeddedDataId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId: firstSurfaceId,
    initialCourseSectionTitle: "Layer revisit lifecycle",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");

  const firstSurface = slideContentSurfaceDefinition.createSurface({ surfaceId: firstSurfaceId });
  const region = firstSurface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent([callout(calloutAId, "Layer A heading", "Layer A body")], {
      createId: () => layerAId,
    }),
    createLayerWithContent([callout(calloutBId, "Layer B heading", "Layer B body")], {
      createId: () => layerBId,
    }),
  ];
  assignMissingIds(firstSurface);

  const secondSurface = slideContentSurfaceDefinition.createSurface({ surfaceId: secondSurfaceId });
  assignMissingIds(secondSurface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: firstSurfaceId,
        durationMs: 600,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: layerAId,
            switches: [{ id: switchToBId, atMs: 300, layerId: layerBId }],
          },
        ],
        actions: [
          {
            kind: "animate",
            id: revealBId,
            isEnabled: true,
            atMs: 350,
            targetId: calloutBId,
            visual: {
              kind: "reveal",
              transition: {
                kind: "fade",
                durationMs: 150,
                easing: { kind: "preset", preset: "linear" },
              },
            },
          },
        ],
      },
      {
        surfaceId: secondSurfaceId,
        durationMs: 600,
        layerTracks: [],
        actions: [],
      },
    ],
  };
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, firstSurface, secondSurface];

  return {
    document,
    firstSurfaceId,
    secondSurfaceId,
    regionId,
    layerAId,
    layerBId,
    calloutAId,
    calloutBId,
    switchToBId,
    revealBId,
    configuration,
  };
}

function compiledFirstSlideTimeline(
  fixture: TwoSlideLayerFixture,
): CompiledSurfacePresentationTimeline {
  const layerTrack = Object.freeze({
    ownerId: fixture.regionId,
    initialLayerId: fixture.layerAId,
    switches: Object.freeze([
      Object.freeze({
        id: fixture.switchToBId,
        atMs: 300,
        layerId: fixture.layerBId,
      }),
    ]),
  });
  return Object.freeze({
    surfaceId: fixture.firstSurfaceId,
    durationMs: 600,
    transition: null,
    layerTracks: Object.freeze([layerTrack]),
    layerTrackByOwnerId: new Map([[fixture.regionId, layerTrack]]),
    cues: Object.freeze([]),
    waits: Object.freeze([]),
    visualProgram: Object.freeze({
      surfaceId: fixture.firstSurfaceId,
      durationMs: 600,
      targetById: new Map([
        [
          fixture.calloutBId,
          Object.freeze({ targetId: fixture.calloutBId, initialVisibility: "withheld" as const }),
        ],
      ]),
      segments: Object.freeze([
        Object.freeze({
          id: fixture.revealBId,
          targetId: fixture.calloutBId,
          startMs: 350,
          endMs: 500,
          visual: Object.freeze({
            kind: "reveal" as const,
            transition: Object.freeze({
              kind: "fade" as const,
              durationMs: 150,
              easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
            }),
          }),
        }),
      ]),
    }),
  });
}

function callout(id: EmbeddedNodeId, title: string, body: string): JSONContent {
  return {
    type: "callout",
    attrs: { id, data: emptyCalloutData() },
    content: [
      {
        type: "callout_title",
        content: [{ type: "paragraph", content: [{ type: "text", text: title }] }],
      },
      {
        type: "callout_prompt",
        content: [{ type: "paragraph", content: [{ type: "text", text: body }] }],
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
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  hosts.push(host);
  return host;
}

function mountRoot(host: HTMLElement): Root {
  const root = createRoot(host);
  roots.push(root);
  return root;
}

function requiredSurface(rootNode: ParentNode, surfaceId: SurfaceId): HTMLElement {
  const element = rootNode.querySelector<HTMLElement>(
    `[data-node="surface"][data-id="${CSS.escape(surfaceId)}"]`,
  );
  if (!element) throw new Error(`Expected Surface "${surfaceId}".`);
  return element;
}

function layerElementOrNull(rootNode: ParentNode, layerId: EmbeddedNodeId): HTMLElement | null {
  return rootNode.querySelector<HTMLElement>(
    `[data-node="layer"][data-layer-id="${CSS.escape(layerId)}"]`,
  );
}

function requiredLayer(rootNode: ParentNode, layerId: EmbeddedNodeId): HTMLElement {
  const element = layerElementOrNull(rootNode, layerId);
  if (!element) throw new Error(`Expected Layer "${layerId}".`);
  return element;
}

function buttonByNameOrNull(rootNode: ParentNode, name: string): HTMLButtonElement | null {
  return (
    [...rootNode.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label") === name || button.textContent?.trim() === name,
    ) ?? null
  );
}

function buttonByName(rootNode: ParentNode, name: string): HTMLButtonElement {
  const button = buttonByNameOrNull(rootNode, name);
  if (!button) throw new Error(`Expected button "${name}".`);
  return button;
}

function expectExclusiveLayer(active: HTMLElement, inactive: HTMLElement): void {
  expect(active.dataset["layerState"]).toBe("active");
  expect(active.hidden).toBe(false);
  expect(active).not.toHaveAttribute("inert");
  expect(active).not.toHaveAttribute("aria-hidden");
  expect(inactive.dataset["layerState"]).toBe("inactive");
  expect(inactive.hidden).toBe(true);
  expect(inactive).toHaveAttribute("inert");
  expect(inactive).toHaveAttribute("aria-hidden", "true");
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > 5_000) throw new Error("Timed out waiting for condition.");
    await nextFrame();
  }
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
