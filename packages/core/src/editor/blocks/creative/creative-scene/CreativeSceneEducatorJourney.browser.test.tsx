import { requirePresent, requireScene } from "./creative-scene.test-helpers";
import "@/styles/globals.css";

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedDataId,
  type PortableSceneContentObjectV1,
  type PortableSceneHotspotObjectV1,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
  type ScaffoldAuthoringArtifact,
  type ScaffoldAuthoringEntryHostServices,
} from "@/entrypoints/ports";
import { createScaffoldArtifact, createScaffoldDocumentContent } from "@/format/artifact";
import type { MediaListItem, MediaPort } from "@/host/ports/media";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { collectPortableSceneIds } from "@/scene/model";

import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  setCreativeSceneStageImage,
} from "./content";
import {
  getSceneObjectBounds,
  inspectCreativeSceneTriggerReveal,
} from "./creative-scene-authoring-commands";

const SECONDARY_IMAGE_DATA_URL =
  "data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'320'%20height%3D'200'%3E%3Crect%20width%3D'320'%20height%3D'200'%20fill%3D'%23fef3c7'%2F%3E%3Crect%20x%3D'40'%20y%3D'40'%20width%3D'240'%20height%3D'120'%20fill%3D'%23d97706'%2F%3E%3C%2Fsvg%3E";

const REPLACEMENT_IMAGE_DATA_URL =
  "data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'320'%20height%3D'200'%3E%3Crect%20width%3D'320'%20height%3D'200'%20fill%3D'%23dbeafe'%2F%3E%3Cpolygon%20points%3D'160,20%20290,180%2030,180'%20fill%3D'%231d4ed8'%2F%3E%3C%2Fsvg%3E";

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
  vi.restoreAllMocks();
  document.documentElement.style.fontSize = "";
  try {
    await cdp().send("Emulation.clearDeviceMetricsOverride");
  } catch {
    // Ignore when no metrics override was active.
  }
  await page.viewport(1280, 900);
});

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForCondition(
  condition: () => unknown,
  label = "Chromium browser condition",
  timeoutMs = 8_000,
): Promise<void> {
  const startedAt = performance.now();
  while (!(await condition())) {
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for: ${label}`);
    }
    await nextFrame();
  }
}

function findJsonNode(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    for (const child of [...(current.content ?? [])].reverse()) {
      stack.push(child);
    }
  }
  return undefined;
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

function extractSceneFromArtifact(artifact: ScaffoldAuthoringArtifact): {
  readonly blockId: string;
  readonly scene: PortableSceneV1;
} {
  const node = findJsonNode(
    artifact.content,
    (candidate) => candidate.type === CREATIVE_SCENE_NODE,
  );
  if (!node?.attrs?.["data"] || typeof node.attrs["id"] !== "string") {
    throw new Error("Expected creative_scene node with stable id and data.");
  }
  return {
    blockId: node.attrs["id"],
    scene: requireScene(node.attrs["data"]),
  };
}

function createRichEducatorScene(): {
  readonly scene: PortableSceneV1;
  readonly introBanner: PortableSceneContentObjectV1;
  readonly richCard: PortableSceneContentObjectV1;
  readonly richCardDoc: PortableSceneRichDocumentV1;
  readonly card2: PortableSceneContentObjectV1;
  readonly pin1: PortableSceneHotspotObjectV1;
  readonly pin1TriggerId: EmbeddedDataId;
} {
  const base = createStarterCreativeScene();
  const withImage = setCreativeSceneStageImage(base, {
    source: { mode: "managed", mediaId: "edu-stage-diagram" },
    alt: "Cell anatomy stage diagram",
    accessibleName: "Cell anatomy illustration",
  });
  if (!withImage.ok) throw new Error("Expected valid stage image scene.");

  const baseContentCards = withImage.value.objects.filter(
    (obj): obj is PortableSceneContentObjectV1 => obj.kind === "content",
  );
  const introBanner = requirePresent(baseContentCards[0]);
  const richCard = requirePresent(baseContentCards[1]);
  const card2 = requirePresent(baseContentCards[2]);
  const pin1 = requirePresent(
    withImage.value.objects.find(
      (obj): obj is PortableSceneHotspotObjectV1 => obj.kind === "hotspot",
    ),
  );
  const pin1Trigger = requirePresent(
    withImage.value.triggers.find((t) => t.when.sourceObjectId === pin1.id),
  );

  const richCardDoc: PortableSceneRichDocumentV1 = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Organelle Notes" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Contains " },
          { type: "text", text: "formatted", marks: [{ type: "bold" }] },
          { type: "text", text: " evidence." },
        ],
      },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Preserved bullet" }] }],
          },
        ],
      },
    ],
  };

  const scene: PortableSceneV1 = {
    ...withImage.value,
    contentNodes: withImage.value.contentNodes.map((node) =>
      node.id === richCard.contentNodeId ? { ...node, document: richCardDoc } : node,
    ),
  };

  return {
    scene,
    introBanner,
    richCard,
    richCardDoc,
    card2,
    pin1,
    pin1TriggerId: pin1Trigger.id,
  };
}

function createSlideshowArtifactWithScene(
  scene: PortableSceneV1,
  blockId: string,
  artifactId: string,
): ScaffoldAuthoringArtifact {
  const slideId = EmbeddedNodeIdSchema.parse(createEmbeddedNodeId());
  const slide = slideContentSurfaceDefinition.createSurface({ surfaceId: slideId });
  const region = slide.content?.find((child) => child.type === "region");
  if (!region) throw new Error("Expected slide-content main region.");
  region.content = [
    createLayerWithContent([
      {
        type: CREATIVE_SCENE_NODE,
        attrs: { id: blockId, data: scene },
      },
    ]),
  ];

  const doc = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId: slideId,
    initialCourseSectionTitle: "Unit 1",
  });
  const courseDocument = doc.content?.[0];
  const sectionHeader = courseDocument?.content?.[0];
  if (!courseDocument || !sectionHeader) {
    throw new Error("Expected slideshow courseDocument and section header.");
  }
  courseDocument.content = [sectionHeader, assignMissingNodeIds(slide)];

  return {
    ...createScaffoldArtifact({
      id: artifactId,
      title: "Slideshow Educator Journey",
      mode: "slideshow",
      initialCourseSectionTitle: "Unit 1",
    }),
    content: doc,
  };
}

function createFlowArtifactWithScene(
  scene: PortableSceneV1,
  blockId: string,
  artifactId: string,
  leadingParagraphCount: number,
): ScaffoldAuthoringArtifact {
  const doc = createScaffoldDocumentContent({ mode: "page" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected default page surface.");

  const leadingNodes: JSONContent[] = Array.from({ length: leadingParagraphCount }, (_, index) => ({
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [
      {
        type: "text",
        text: `Flow preamble section ${index + 1}: Educator context paragraph to create realistic vertical scroll height above the interactive Creative Scene block.`,
      },
    ],
  }));

  surface.content = [
    ...leadingNodes,
    {
      type: CREATIVE_SCENE_NODE,
      attrs: { id: blockId, data: scene },
    },
  ];

  return {
    ...createScaffoldArtifact({
      id: artifactId,
      title: "Flow Educator Journey",
      mode: "page",
    }),
    content: doc,
  };
}

function createAuthoringHostServices(options: {
  readonly mediaPort?: MediaPort;
  readonly onSave?: (artifact: ScaffoldAuthoringArtifact) => void;
}): {
  readonly services: ScaffoldAuthoringEntryHostServices;
  readonly getSavedArtifacts: () => readonly ScaffoldAuthoringArtifact[];
} {
  const savedArtifacts: ScaffoldAuthoringArtifact[] = [];
  let revision = 0;

  const services: ScaffoldAuthoringEntryHostServices = {
    artifactCreation: {
      createArtifactMetadata: vi.fn(async () => ({ id: "unused-created-artifact" })),
    },
    artifactPersistence: {
      saveArtifact: vi.fn(async (payload: ArtifactSavePayload) => {
        revision += 1;
        const cloned = structuredClone(payload.artifact);
        savedArtifacts.push(cloned);
        options.onSave?.(cloned);
        return artifactSaveSucceeded({ artifactRevision: `rev-${revision}` });
      }),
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
          publishedAt: "2026-12-27T18:00:00.000Z",
        }),
      ),
    },
    media:
      options.mediaPort ??
      createTestMediaPort({
        "edu-stage-diagram": TEST_IMAGE_DATA_URL,
      }),
  };

  return {
    services,
    getSavedArtifacts: () => savedArtifacts,
  };
}

function mountAuthoringEntry(options: {
  readonly artifact: ScaffoldAuthoringArtifact;
  readonly services: ScaffoldAuthoringEntryHostServices;
  readonly hostStyle?: string;
  readonly scrollModel?: "page" | "contained";
}) {
  const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
  const host = document.createElement("div");
  host.style.cssText = options.hostStyle ?? "width: 100%; min-height: 100vh;";
  document.body.append(host);
  hosts.push(host);

  const root = createRoot(host);
  roots.push(root);

  root.render(
    <ScaffoldAuthoringEntry
      application={app}
      artifact={options.artifact}
      services={options.services}
      scrollModel={options.scrollModel ?? "page"}
      hostHeaderActions={({ saveNow }) => ({
        utility: (
          <button type="button" onClick={() => void saveNow()}>
            Save educator artifact
          </button>
        ),
      })}
    />,
  );

  const unmount = () => {
    root.unmount();
    roots = roots.filter((entry) => entry !== root);
    host.remove();
    hosts = hosts.filter((entry) => entry !== host);
  };

  return { host, root, app, unmount };
}

interface PointerCaptureTelemetry {
  trustedPointerDowns: number;
  gotCaptureCount: number;
  lostCaptureCount: number;
  capturedPointerIds: number[];
  stop: () => void;
}

function observePointerCapture(element: HTMLElement): PointerCaptureTelemetry {
  const telemetry: PointerCaptureTelemetry = {
    trustedPointerDowns: 0,
    gotCaptureCount: 0,
    lostCaptureCount: 0,
    capturedPointerIds: [],
    stop: () => {
      element.removeEventListener("pointerdown", onPointerDown, true);
      element.removeEventListener("gotpointercapture", onGotCapture);
      element.removeEventListener("lostpointercapture", onLostCapture);
    },
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.isTrusted) {
      telemetry.trustedPointerDowns += 1;
    }
  };
  const onGotCapture = (event: PointerEvent) => {
    telemetry.gotCaptureCount += 1;
    telemetry.capturedPointerIds.push(event.pointerId);
  };
  const onLostCapture = () => {
    telemetry.lostCaptureCount += 1;
  };

  element.addEventListener("pointerdown", onPointerDown, true);
  element.addEventListener("gotpointercapture", onGotCapture);
  element.addEventListener("lostpointercapture", onLostCapture);

  return telemetry;
}

function assertHitTargetReachable(target: HTMLElement, x: number, y: number, label: string): void {
  const hit = document.elementFromPoint(x, y);
  if (!hit || (hit !== target && !target.contains(hit))) {
    const hitDesc = hit
      ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}[${hit.getAttribute("aria-label") ?? ""}]`
      : "null";
    const rect = target.getBoundingClientRect();
    throw new Error(
      `Hit target blocked for "${label}" at (${x.toFixed(1)}, ${y.toFixed(1)}): elementFromPoint returned ${hitDesc} (target rect=${JSON.stringify(
        {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      )}, viewport=${window.innerWidth}x${window.innerHeight})`,
    );
  }
}

function clientPointToCdpPoint(
  clientX: number,
  clientY: number,
): {
  readonly x: number;
  readonly y: number;
} {
  const frameEl = window.frameElement;
  if (frameEl && window.innerWidth > 0 && window.innerHeight > 0) {
    const frameRect = frameEl.getBoundingClientRect();
    return {
      x: frameRect.left + (clientX / window.innerWidth) * frameRect.width,
      y: frameRect.top + (clientY / window.innerHeight) * frameRect.height,
    };
  }
  return { x: clientX, y: clientY };
}

/**
 * Performs a real browser-trusted pointer drag via Chromium DevTools Protocol
 * (Input.dispatchMouseEvent) so isTrusted === true and setPointerCapture works natively.
 */
async function cdpDrag(options: {
  readonly target: HTMLElement;
  readonly label: string;
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
  readonly steps?: number;
  readonly release?: boolean;
  readonly onMidDrag?: () => Promise<void>;
}): Promise<{ readonly actualClientDx: number; readonly actualClientDy: number }> {
  const session = cdp();
  const steps = options.steps ?? 6;

  assertHitTargetReachable(options.target, options.startX, options.startY, options.label);

  const startCdp = clientPointToCdpPoint(options.startX, options.startY);
  const endCdp = clientPointToCdpPoint(options.endX, options.endY);

  let downClientX = options.startX;
  let downClientY = options.startY;
  let lastClientX = options.endX;
  let lastClientY = options.endY;
  const onDown = (event: PointerEvent) => {
    if (event.isTrusted) {
      downClientX = event.clientX;
      downClientY = event.clientY;
    }
  };
  const onMoveOrUp = (event: PointerEvent) => {
    if (event.isTrusted) {
      lastClientX = event.clientX;
      lastClientY = event.clientY;
    }
  };
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("pointermove", onMoveOrUp, true);
  document.addEventListener("pointerup", onMoveOrUp, true);

  try {
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: startCdp.x,
      y: startCdp.y,
      button: "none",
      buttons: 0,
    });
    await session.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: startCdp.x,
      y: startCdp.y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });

    for (let step = 1; step <= steps; step += 1) {
      const progress = step / steps;
      const x = startCdp.x + (endCdp.x - startCdp.x) * progress;
      const y = startCdp.y + (endCdp.y - startCdp.y) * progress;
      await session.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "left",
        buttons: 1,
      });
      await nextFrame();
    }

    if (options.onMidDrag) {
      await options.onMidDrag();
    }

    if (options.release !== false) {
      await session.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: endCdp.x,
        y: endCdp.y,
        button: "left",
        buttons: 0,
        clickCount: 1,
      });
      await nextFrame();
    }
  } finally {
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("pointermove", onMoveOrUp, true);
    document.removeEventListener("pointerup", onMoveOrUp, true);
  }

  return {
    actualClientDx: lastClientX - downClientX,
    actualClientDy: lastClientY - downClientY,
  };
}

function readInspectorNumberField(host: HTMLElement, labelText: string): number {
  const label = [...host.querySelectorAll<HTMLLabelElement>("label")].find(
    (candidate) => candidate.textContent?.trim() === labelText,
  );
  if (!label?.htmlFor) {
    throw new Error(`Expected inspector label "${labelText}".`);
  }
  const input = host.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`);
  if (!input) {
    throw new Error(`Expected input for "${labelText}".`);
  }
  return Number(input.value);
}

function readSelectedInspectorBounds(host: HTMLElement): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  return {
    x: readInspectorNumberField(host, "Position X"),
    y: readInspectorNumberField(host, "Position Y"),
    width: readInspectorNumberField(host, "Width"),
    height: readInspectorNumberField(host, "Height"),
  };
}

function getToolbarUndoButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Undo"]');
  if (!button) throw new Error("Expected Undo toolbar button.");
  return button;
}

function getToolbarRedoButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Redo"]');
  if (!button) throw new Error("Expected Redo toolbar button.");
  return button;
}

function getStageScale(
  stageEl: HTMLElement,
  stage: { readonly width: number; readonly height: number },
) {
  const rect = stageEl.getBoundingClientRect();
  return {
    rect,
    scaleX: rect.width / stage.width,
    scaleY: rect.height / stage.height,
  };
}

async function saveAndReadLatestScene(
  host: HTMLElement,
  getSavedArtifacts: () => readonly ScaffoldAuthoringArtifact[],
): Promise<{
  readonly artifact: ScaffoldAuthoringArtifact;
  readonly blockId: string;
  readonly scene: PortableSceneV1;
}> {
  const previousCount = getSavedArtifacts().length;
  const saveBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (btn) => btn.textContent?.trim() === "Save educator artifact",
  );
  if (!saveBtn) throw new Error("Expected Save educator artifact button.");
  await userEvent.click(saveBtn);
  await waitForCondition(
    () => getSavedArtifacts().length > previousCount,
    "artifact save callback",
  );
  const artifact = requirePresent(getSavedArtifacts().at(-1));
  return {
    artifact,
    ...extractSceneFromArtifact(artifact),
  };
}

describe("Creative Scene educator acceptance journey (mounted Chromium)", () => {
  it("slideshow mode two real scales: trusted CDP drag/resize, keyboard, undo/redo, C3 preview, save/reopen", async () => {
    // Viewport 1: forces a genuine reduced AuthoringSurfaceView slideshow scale (< 0.85)
    await page.viewport(920, 620);

    const { scene, introBanner, richCard, richCardDoc, card2, pin1, pin1TriggerId } =
      createRichEducatorScene();
    const blockId = createEmbeddedNodeId();
    const originalIds = collectPortableSceneIds(scene);
    const artifact = createSlideshowArtifactWithScene(scene, blockId, "edu-slideshow-journey");
    const { services, getSavedArtifacts } = createAuthoringHostServices({});

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () =>
        mounted.host.querySelector(
          '[data-course-mode="slideshow"][data-course-surface-view="authoring"]',
        ) !== null &&
        mounted.host.querySelector(`[data-scene-stage-object="${richCard.id}"]`) !== null &&
        mounted.host.querySelector<HTMLImageElement>(".sc-app-creative-scene__stage-image")
          ?.complete === true,
      "mounted slideshow ScaffoldAuthoringEntry with Creative Scene ready",
    );

    const surfaceView = requirePresent(
      mounted.host.querySelector<HTMLElement>(
        '[data-course-mode="slideshow"][data-course-surface-view="authoring"]',
      ),
    );
    await waitForCondition(() => {
      const s = Number(surfaceView.dataset["authoringSlideScale"]);
      return Number.isFinite(s) && s > 0.25 && s < 0.85;
    }, "real slideshow authoring scale 1 (< 0.85)");
    const slideScale1 = Number(surfaceView.dataset["authoringSlideScale"]);
    expect(slideScale1).toBeGreaterThan(0.25);
    expect(slideScale1).toBeLessThan(0.85);

    const stageEl = requirePresent(
      mounted.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${richCard.id}"]`),
    );

    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();

    // 1. Trusted CDP pointer drag + real pointer capture + Escape cancel at Scale 1
    const initialBounds = requirePresent(getSceneObjectBounds(richCard));
    const { scaleX: stageScaleX1, scaleY: stageScaleY1 } = getStageScale(stageEl, scene.stage);
    const cardRect1 = cardEl.getBoundingClientRect();
    const startX1 = cardRect1.left + cardRect1.width / 2;
    const startY1 = cardRect1.top + cardRect1.height / 2;

    const cancelTelemetry = observePointerCapture(cardEl);
    let hudVisibleDuringCancel = false;
    let captureHeldDuringCancel = false;
    await cdpDrag({
      target: cardEl,
      label: "slideshow scale 1 Escape-cancelled drag",
      startX: startX1,
      startY: startY1,
      endX: startX1 + 88 * stageScaleX1,
      endY: startY1 - 24 * stageScaleY1,
      release: false,
      onMidDrag: async () => {
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
          "draft HUD during CDP drag",
        );
        hudVisibleDuringCancel = true;
        captureHeldDuringCancel = cancelTelemetry.gotCaptureCount > 0;
        expect(getToolbarUndoButton(mounted.host).disabled).toBe(true);
        await userEvent.keyboard("{Escape}");
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") === null,
          "draft HUD cleared by Escape",
        );
      },
    });
    const cancelReleaseCdp = clientPointToCdpPoint(
      startX1 + 88 * stageScaleX1,
      startY1 - 24 * stageScaleY1,
    );
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: cancelReleaseCdp.x,
      y: cancelReleaseCdp.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await nextFrame();
    cancelTelemetry.stop();

    expect(cancelTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(captureHeldDuringCancel).toBe(true);
    expect(hudVisibleDuringCancel).toBe(true);
    expect(cancelTelemetry.lostCaptureCount).toBeGreaterThanOrEqual(1);
    expect(getToolbarUndoButton(mounted.host).disabled).toBe(true);
    expect(document.activeElement).toBe(cardEl);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === richCard.id,
      "inspector opened for selected card",
    );
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(initialBounds);

    // 2. Trusted CDP pointer move commit at Scale 1 -> single Undo / Redo
    // Move left/up (-36, -24) so card1 stays clear of higher-layer card2 for real hit-testing on its corner resize handle.
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { scaleX: moveScaleX1, scaleY: moveScaleY1 } = getStageScale(stageEl, scene.stage);
    const desiredDx1 = -36;
    const desiredDy1 = -24;
    const moveTelemetry1 = observePointerCapture(cardEl);
    const cardRectMove1 = cardEl.getBoundingClientRect();
    const mStartX1 = cardRectMove1.left + cardRectMove1.width / 2;
    const mStartY1 = cardRectMove1.top + cardRectMove1.height / 2;

    const moveDelta1 = await cdpDrag({
      target: cardEl,
      label: "slideshow scale 1 move",
      startX: mStartX1,
      startY: mStartY1,
      endX: mStartX1 + desiredDx1 * moveScaleX1,
      endY: mStartY1 + desiredDy1 * moveScaleY1,
      onMidDrag: async () => {
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
          "draft HUD during Scale 1 move",
        );
        expect(getToolbarUndoButton(mounted.host).disabled).toBe(true);
      },
    });
    moveTelemetry1.stop();

    expect(moveTelemetry1.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(moveTelemetry1.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(moveTelemetry1.lostCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x !== initialBounds.x,
      "Scale 1 move committed",
    );
    const boundsAfterScale1Move = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterScale1Move.x).toBeCloseTo(
      initialBounds.x + moveDelta1.actualClientDx / moveScaleX1,
      0,
    );
    expect(boundsAfterScale1Move.y).toBeCloseTo(
      initialBounds.y + moveDelta1.actualClientDy / moveScaleY1,
      0,
    );

    // Single Undo reverts Scale 1 move; single Redo restores it
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === initialBounds.x,
      "single undo of Scale 1 move",
    );
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(initialBounds);

    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale1Move.x,
      "single redo of Scale 1 move",
    );

    // 3. Trusted CDP pointer resize via corner handle at Scale 1 -> single Undo / Redo
    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-resize-handle="${richCard.id}"]`) !== null,
      "resize handle mounted for selected card",
    );
    const resizeHandle = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${richCard.id}"]`),
    );
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { scaleX: resizeScaleX1, scaleY: resizeScaleY1 } = getStageScale(stageEl, scene.stage);
    const handleRect1 = resizeHandle.getBoundingClientRect();
    const hStartX1 = handleRect1.left + handleRect1.width / 2;
    const hStartY1 = handleRect1.top + handleRect1.height / 2;
    const desiredDw = 64;
    const desiredDh = 24;

    const resizeTelemetry = observePointerCapture(resizeHandle);
    const resizeDelta1 = await cdpDrag({
      target: resizeHandle,
      label: "slideshow scale 1 resize handle",
      startX: hStartX1,
      startY: hStartY1,
      endX: hStartX1 + desiredDw * resizeScaleX1,
      endY: hStartY1 + desiredDh * resizeScaleY1,
      onMidDrag: async () => {
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
          "draft HUD during CDP resize",
        );
      },
    });
    resizeTelemetry.stop();

    expect(resizeTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(resizeTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(resizeTelemetry.lostCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width !== boundsAfterScale1Move.width,
      "Scale 1 resize committed",
    );
    const boundsAfterResize = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterResize.width).toBeCloseTo(
      boundsAfterScale1Move.width + resizeDelta1.actualClientDx / resizeScaleX1,
      0,
    );
    expect(boundsAfterResize.height).toBeCloseTo(
      boundsAfterScale1Move.height + resizeDelta1.actualClientDy / resizeScaleY1,
      0,
    );

    // Single Undo reverts only resize; single Redo restores resize
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterScale1Move.width,
      "single undo of Scale 1 resize",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterResize.width,
      "single redo of Scale 1 resize",
    );

    // 4. Resize viewport -> real Slideshow Scale 2 (> 1.2x Scale 1) -> trusted CDP pointer move + single Undo / Redo
    await page.viewport(1480, 980);
    await waitForCondition(() => {
      const s2 = Number(surfaceView.dataset["authoringSlideScale"]);
      return Number.isFinite(s2) && s2 > slideScale1 * 1.2;
    }, "real slideshow authoring scale 2 (> 1.2x scale 1)");
    const slideScale2 = Number(surfaceView.dataset["authoringSlideScale"]);
    expect(slideScale2).toBeGreaterThan(slideScale1 * 1.2);

    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const {
      rect: stageRect2,
      scaleX: stageScaleX2,
      scaleY: stageScaleY2,
    } = getStageScale(stageEl, scene.stage);
    const cardRect2 = cardEl.getBoundingClientRect();
    const mStartX2 = cardRect2.left + cardRect2.width / 2;
    const mStartY2 = cardRect2.top + cardRect2.height / 2;
    const desiredDx2 = 44;
    const desiredDy2 = -18;

    const moveTelemetry2 = observePointerCapture(cardEl);
    const moveDelta2 = await cdpDrag({
      target: cardEl,
      label: "slideshow scale 2 move",
      startX: mStartX2,
      startY: mStartY2,
      endX: mStartX2 + desiredDx2 * stageScaleX2,
      endY: mStartY2 + desiredDy2 * stageScaleY2,
    });
    moveTelemetry2.stop();
    expect(moveTelemetry2.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(moveTelemetry2.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(moveTelemetry2.lostCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x !== boundsAfterResize.x,
      "Scale 2 move committed",
    );
    const boundsAfterScale2Move = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterScale2Move.x).toBeCloseTo(
      boundsAfterResize.x + moveDelta2.actualClientDx / stageScaleX2,
      0,
    );
    expect(boundsAfterScale2Move.y).toBeCloseTo(
      boundsAfterResize.y + moveDelta2.actualClientDy / stageScaleY2,
      0,
    );

    // Single Undo reverts Scale 2 move; single Redo restores it
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterResize.x,
      "single undo of Scale 2 move",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale2Move.x,
      "single redo of Scale 2 move",
    );

    // 5. Trusted CDP outside drop (drag far outside stage bounds -> clamps cleanly to stage edge -> 1 Undo)
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const cardRectOutside = cardEl.getBoundingClientRect();
    const outsideEndX = Math.min(window.innerWidth - 8, stageRect2.right + 180);
    const outsideEndY = Math.min(window.innerHeight - 8, stageRect2.bottom + 180);
    expect(outsideEndX).toBeGreaterThan(stageRect2.right + 40);

    const outsideTelemetry = observePointerCapture(cardEl);
    await cdpDrag({
      target: cardEl,
      label: "slideshow outside drop",
      startX: cardRectOutside.left + 20,
      startY: cardRectOutside.top + 20,
      endX: outsideEndX,
      endY: outsideEndY,
    });
    outsideTelemetry.stop();
    expect(outsideTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(outsideTelemetry.lostCaptureCount).toBeGreaterThanOrEqual(1);

    const expectedMaxX = Math.round((scene.stage.width - boundsAfterScale2Move.width) * 100) / 100;
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === expectedMaxX,
      "outside drop clamped to stage right edge",
    );
    expect(mounted.host.querySelector("[data-creative-scene-validation-error]")).toBeNull();
    expect(mounted.host.querySelector("[data-creative-scene-draft-hud]")).toBeNull();

    // Single Undo reverts outside drop back to Scale 2 bounds; Redo restores clamp; Undo returns cleanly
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale2Move.x,
      "single undo of outside drop",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === expectedMaxX,
      "single redo of outside drop",
    );
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale2Move.x,
      "undo outside drop back to Scale 2 bounds",
    );

    // 6. Keyboard move & resize equivalents (with Escape cancel + single Undo/Redo each)
    cardEl.focus();
    await userEvent.keyboard(" ");
    await waitForCondition(() => cardEl.dataset["keyboardMode"] === "move", "keyboard move mode");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowDown}");
    await userEvent.keyboard("{Escape}");
    await waitForCondition(
      () => cardEl.dataset["keyboardMode"] === undefined,
      "keyboard move cancelled",
    );
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(boundsAfterScale2Move);
    expect(document.activeElement).toBe(cardEl);

    await userEvent.keyboard(" ");
    await waitForCondition(() => cardEl.dataset["keyboardMode"] === "move", "keyboard move mode 2");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}{Enter}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale2Move.x + 16,
      "keyboard grab move committed",
    );
    const boundsAfterKbMove = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterKbMove.y).toBe(boundsAfterScale2Move.y + 24);

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterScale2Move.x,
      "keyboard single undo of move",
    );
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterKbMove.x,
      "keyboard single redo of move",
    );

    const activeResizeHandle = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${richCard.id}"]`),
    );
    activeResizeHandle.focus();
    await userEvent.keyboard(" ");
    await waitForCondition(
      () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
      "keyboard resize draft HUD",
    );
    await userEvent.keyboard("{ArrowRight}{ArrowDown}{Escape}");
    await waitForCondition(
      () => mounted.host.querySelector("[data-creative-scene-draft-hud]") === null,
      "keyboard resize cancel",
    );
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(boundsAfterKbMove);
    expect(document.activeElement).toBe(activeResizeHandle);

    await userEvent.keyboard(" ");
    await waitForCondition(
      () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
      "keyboard resize draft HUD 2",
    );
    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}{Enter}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterKbMove.width + 8,
      "keyboard resize committed",
    );
    const boundsAfterKbResize = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterKbResize.height).toBe(boundsAfterKbMove.height + 24);

    await userEvent.keyboard("{Control>}z{/Control}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterKbMove.width,
      "keyboard single undo of resize",
    );
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterKbResize.width,
      "keyboard single redo of resize",
    );

    // 7. Edit banner copy & change Pin 1 reveal trigger -> Save -> Exercise in C3 Preview -> Return
    const bannerChip = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${introBanner.id}"]`),
    );
    await userEvent.click(bannerChip);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === introBanner.id,
      "banner selected in inspector",
    );

    const copyInput = page.getByLabelText("Selected copy");
    await userEvent.clear(copyInput);
    await userEvent.type(copyInput, "Slideshow educator guidance updated in Chromium.");
    await userEvent.keyboard("{Enter}");

    const pin1Chip = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${pin1.id}"]`),
    );
    await userEvent.click(pin1Chip);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === pin1.id,
      "pin 1 selected in inspector",
    );
    await userEvent.selectOptions(page.getByLabelText("Reveal target"), card2.id);
    await userEvent.selectOptions(page.getByLabelText("Reveal action"), "toggle");

    const saved = await saveAndReadLatestScene(mounted.host, getSavedArtifacts);
    expect(saved.blockId).toBe(blockId);
    expect([...collectPortableSceneIds(saved.scene).allIds].sort()).toEqual(
      [...originalIds.allIds].sort(),
    );
    expect(saved.scene.contentNodes.find((n) => n.id === richCard.contentNodeId)?.document).toEqual(
      richCardDoc,
    );
    expect(
      getSceneObjectBounds(requirePresent(saved.scene.objects.find((o) => o.id === richCard.id))),
    ).toEqual(boundsAfterKbResize);
    const savedTriggerSummary = inspectCreativeSceneTriggerReveal(
      requirePresent(saved.scene.triggers.find((t) => t.id === pin1TriggerId)),
    );
    expect(savedTriggerSummary.revealTargetId).toBe(card2.id);
    expect(savedTriggerSummary.revealMode).toBe("toggle");

    // Switch to Preview -> verify C3 PortableSceneRenderer shows updated copy & changed toggle reveal
    await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
    await waitForCondition(
      () =>
        mounted.host.querySelector('[data-creative-scene-runtime="ready"]') !== null &&
        mounted.host.textContent?.includes("Slideshow educator guidance updated in Chromium."),
      "C3 preview rendered updated slideshow scene",
    );
    expect(mounted.host.querySelectorAll("[data-scene-renderer]")).toHaveLength(1);
    expect(mounted.host.querySelector("[data-creative-scene-authoring]")).toBeNull();

    const previewPin1 = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`button[data-scene-object-id="${pin1.id}"]`),
    );
    await userEvent.click(previewPin1);
    await waitForCondition(
      () => mounted.host.textContent?.includes("Second interactive detail"),
      "changed trigger reveals Card 2 in C3 preview",
    );
    await userEvent.click(previewPin1);
    await waitForCondition(
      () => !mounted.host.textContent?.includes("Second interactive detail"),
      "changed toggle trigger hides Card 2 on second click",
    );

    // Return to Authoring -> Pin 1 selection preserved!
    const exitPreviewBtn = requirePresent(
      [...mounted.host.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        /back to edit|switch to edit|exit preview|edit/i.test(
          btn.getAttribute("aria-label") ?? btn.textContent ?? "",
        ),
      ),
    );
    await userEvent.click(exitPreviewBtn);
    await waitForCondition(
      () =>
        mounted.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === pin1.id,
      "selection preserved after returning from preview",
    );

    // 8. UNMOUNT completely and REOPEN a brand-new ScaffoldAuthoringEntry UI from saved artifact
    mounted.unmount();
    expect(document.querySelector('[data-creative-scene-authoring="ready"]')).toBeNull();

    const reopenServices = createAuthoringHostServices({});
    const reopened = mountAuthoringEntry({
      artifact: saved.artifact,
      services: reopenServices.services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () =>
        reopened.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        reopened.host.querySelector(`[data-scene-stage-object="${richCard.id}"]`) !== null,
      "fresh reopened slideshow ScaffoldAuthoringEntry ready",
    );

    await userEvent.click(
      requirePresent(
        reopened.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${richCard.id}"]`),
      ),
    );
    await waitForCondition(
      () =>
        reopened.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === richCard.id,
      "richCard selected in reopened fresh UI",
    );
    expect(readSelectedInspectorBounds(reopened.host)).toEqual(boundsAfterKbResize);
    expect(reopened.host.querySelector("[data-inspector-readonly-body]")).not.toBeNull();

    const reopenedCardEl = requirePresent(
      reopened.host.querySelector<HTMLElement>(`[data-scene-stage-object="${richCard.id}"]`),
    );
    await userEvent.click(page.getByRole("button", { name: "Close item inspector" }));
    await waitForCondition(
      () => reopened.host.querySelector("[data-creative-scene-inspector]") === null,
      "inspector closed in fresh UI",
    );
    await waitForCondition(
      () => document.activeElement === reopenedCardEl,
      "focus returned to stage object after closing inspector",
    );

    const resaved = await saveAndReadLatestScene(reopened.host, reopenServices.getSavedArtifacts);
    expect(resaved.blockId).toBe(blockId);
    expect([...collectPortableSceneIds(resaved.scene).allIds].sort()).toEqual(
      [...originalIds.allIds].sort(),
    );
    expect(resaved.scene).toEqual(saved.scene);

    await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
    await waitForCondition(
      () => reopened.host.querySelector('[data-creative-scene-runtime="ready"]') !== null,
      "reopened C3 preview ready",
    );
    await userEvent.click(
      requirePresent(
        reopened.host.querySelector<HTMLButtonElement>(`button[data-scene-object-id="${pin1.id}"]`),
      ),
    );
    await waitForCondition(
      () => reopened.host.textContent?.includes("Second interactive detail"),
      "reopened C3 preview exercises changed reveal trigger",
    );
  });

  it("scrolled Flow: trusted CDP drag/resize + capture, outside drop, Escape, undo/redo", async () => {
    await page.viewport(1280, 760);

    const { scene, richCard } = createRichEducatorScene();
    const blockId = createEmbeddedNodeId();
    const artifact = createFlowArtifactWithScene(scene, blockId, "edu-flow-scrolled", 14);
    const { services } = createAuthoringHostServices({});

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      scrollModel: "contained",
      hostStyle: "width: 1200px; height: 700px; display: flex; flex-direction: column;",
    });

    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-stage-object="${richCard.id}"]`) !== null,
      "scrolled Flow ScaffoldAuthoringEntry ready",
    );

    const stageEl = requirePresent(
      mounted.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${richCard.id}"]`),
    );

    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();

    const scrollParent = (() => {
      let current: HTMLElement | null = stageEl.parentElement;
      while (current) {
        if (current.scrollTop > 0) return current;
        current = current.parentElement;
      }
      return null;
    })();
    const effectiveScrollOffset = scrollParent ? scrollParent.scrollTop : window.scrollY;
    expect(effectiveScrollOffset).toBeGreaterThan(150);

    const initialBounds = requirePresent(getSceneObjectBounds(richCard));

    // 1. Trusted CDP pointer drag inside scrolled Flow -> Escape cancels cleanly (0 undo steps)
    const { scaleX: cancelScaleX, scaleY: cancelScaleY } = getStageScale(stageEl, scene.stage);
    const cardRect1 = cardEl.getBoundingClientRect();
    const startX = cardRect1.left + cardRect1.width / 2;
    const startY = cardRect1.top + cardRect1.height / 2;
    const cancelTelemetry = observePointerCapture(cardEl);

    await cdpDrag({
      target: cardEl,
      label: "scrolled Flow Escape-cancelled drag",
      startX,
      startY,
      endX: startX + 72 * cancelScaleX,
      endY: startY - 24 * cancelScaleY,
      release: false,
      onMidDrag: async () => {
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
          "draft HUD in scrolled Flow",
        );
        await userEvent.keyboard("{Escape}");
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") === null,
          "draft HUD cancelled by Escape in scrolled Flow",
        );
      },
    });
    const flowCancelReleaseCdp = clientPointToCdpPoint(
      startX + 72 * cancelScaleX,
      startY - 24 * cancelScaleY,
    );
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: flowCancelReleaseCdp.x,
      y: flowCancelReleaseCdp.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await nextFrame();
    cancelTelemetry.stop();

    expect(cancelTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(cancelTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(getToolbarUndoButton(mounted.host).disabled).toBe(true);
    expect(document.activeElement).toBe(cardEl);

    // 2. Trusted CDP pointer move in scrolled Flow -> re-measure stage after inspector opens
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { scaleX: moveScaleX, scaleY: moveScaleY } = getStageScale(stageEl, scene.stage);
    const cardRectMove = cardEl.getBoundingClientRect();
    const mStartX = cardRectMove.left + cardRectMove.width / 2;
    const mStartY = cardRectMove.top + cardRectMove.height / 2;
    const desiredDx = 60;
    const desiredDy = -24;
    const moveTelemetry = observePointerCapture(cardEl);
    const moveDelta = await cdpDrag({
      target: cardEl,
      label: "scrolled Flow move",
      startX: mStartX,
      startY: mStartY,
      endX: mStartX + desiredDx * moveScaleX,
      endY: mStartY + desiredDy * moveScaleY,
    });
    moveTelemetry.stop();
    expect(moveTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x !== initialBounds.x,
      "scrolled Flow move committed",
    );
    const boundsAfterMove = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterMove.x).toBeCloseTo(
      initialBounds.x + moveDelta.actualClientDx / moveScaleX,
      0,
    );
    expect(boundsAfterMove.y).toBeCloseTo(
      initialBounds.y + moveDelta.actualClientDy / moveScaleY,
      0,
    );

    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === initialBounds.x,
      "single undo of scrolled Flow move",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterMove.x,
      "single redo of scrolled Flow move",
    );

    // 3. Trusted CDP pointer resize in scrolled Flow -> single Undo/Redo
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { scaleX: resizeScaleX, scaleY: resizeScaleY } = getStageScale(stageEl, scene.stage);
    const resizeHandle = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${richCard.id}"]`),
    );
    const handleRect = resizeHandle.getBoundingClientRect();
    const hStartX = handleRect.left + handleRect.width / 2;
    const hStartY = handleRect.top + handleRect.height / 2;
    const resizeTelemetry = observePointerCapture(resizeHandle);

    const resizeDelta = await cdpDrag({
      target: resizeHandle,
      label: "scrolled Flow resize handle",
      startX: hStartX,
      startY: hStartY,
      endX: hStartX + 48 * resizeScaleX,
      endY: hStartY + 20 * resizeScaleY,
    });
    resizeTelemetry.stop();
    expect(resizeTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width !== boundsAfterMove.width,
      "scrolled Flow resize committed",
    );
    const boundsAfterResize = readSelectedInspectorBounds(mounted.host);
    expect(boundsAfterResize.width).toBeCloseTo(
      boundsAfterMove.width + resizeDelta.actualClientDx / resizeScaleX,
      0,
    );
    expect(boundsAfterResize.height).toBeCloseTo(
      boundsAfterMove.height + resizeDelta.actualClientDy / resizeScaleY,
      0,
    );

    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterMove.width,
      "single undo of scrolled Flow resize",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === boundsAfterResize.width,
      "single redo of scrolled Flow resize",
    );

    // 4. Outside drop in scrolled Flow -> clamps cleanly to stage left/top edge -> single Undo/Redo
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { rect: stageRectOutside } = getStageScale(stageEl, scene.stage);
    const cardRectOutside = cardEl.getBoundingClientRect();
    const outsideLeftX = Math.max(4, stageRectOutside.left - 120);
    const outsideTopY = Math.max(4, stageRectOutside.top - 90);
    const outsideFlowTelemetry = observePointerCapture(cardEl);
    await cdpDrag({
      target: cardEl,
      label: "scrolled Flow outside drop",
      startX: cardRectOutside.left + 20,
      startY: cardRectOutside.top + 20,
      endX: outsideLeftX,
      endY: outsideTopY,
    });
    outsideFlowTelemetry.stop();
    expect(outsideFlowTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(outsideFlowTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);
    expect(outsideFlowTelemetry.lostCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === 0,
      "scrolled Flow outside drop clamped to X=0",
    );
    expect(readSelectedInspectorBounds(mounted.host).y).toBe(0);

    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === boundsAfterResize.x,
      "single undo of scrolled Flow outside drop",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === 0,
      "single redo of scrolled Flow outside drop",
    );
  });

  it("multi-image FilePickerModal: replace and remove secondary image without modifying primary image", async () => {
    await page.viewport(1360, 920);

    const starter = createStarterCreativeScene();
    const withPrimary = setCreativeSceneStageImage(starter, {
      source: { mode: "managed", mediaId: "primary-stage-image" },
      alt: "Primary stage backdrop",
      accessibleName: "Primary backdrop image",
      fit: "cover",
    });
    if (!withPrimary.ok) throw new Error("Expected valid scene with primary image.");

    const primaryImage = requirePresent(
      withPrimary.value.objects.find(
        (obj): obj is PortableSceneImageMediaObjectV1 =>
          obj.kind === "media" && obj.mediaType === "image",
      ),
    );
    const secondaryImageId = EmbeddedDataIdSchema.parse(createEmbeddedDataId());
    const secondaryImage: PortableSceneImageMediaObjectV1 = {
      kind: "media",
      mediaType: "image",
      id: secondaryImageId,
      source: { mode: "managed", mediaId: "secondary-inset-image" },
      bounds: { x: 560, y: 152, width: 320, height: 156 },
      fit: "contain",
      decorative: false,
      accessibleName: "Secondary reference inset",
      alt: "Secondary inset diagram",
      initialVisibility: "visible",
    };

    const multiImageScene: PortableSceneV1 = {
      ...withPrimary.value,
      objects: [...withPrimary.value.objects, secondaryImage],
      readingOrder: [...withPrimary.value.readingOrder, secondaryImageId],
    };

    const libraryItems: MediaListItem[] = [
      {
        id: "primary-stage-image",
        fileName: "primary-stage.png",
        mediaType: "image",
        mimeType: "image/svg+xml",
        size: 24_576,
        url: TEST_IMAGE_DATA_URL,
        thumbnailUrl: TEST_IMAGE_DATA_URL,
      },
      {
        id: "secondary-inset-image",
        fileName: "secondary-inset.png",
        mediaType: "image",
        mimeType: "image/svg+xml",
        size: 16_384,
        url: SECONDARY_IMAGE_DATA_URL,
        thumbnailUrl: SECONDARY_IMAGE_DATA_URL,
      },
      {
        id: "secondary-replacement-image",
        fileName: "secondary-replacement.png",
        mediaType: "image",
        mimeType: "image/svg+xml",
        size: 19_200,
        url: REPLACEMENT_IMAGE_DATA_URL,
        thumbnailUrl: REPLACEMENT_IMAGE_DATA_URL,
      },
    ];

    const mediaPort: MediaPort = {
      ...createTestMediaPort({
        "primary-stage-image": TEST_IMAGE_DATA_URL,
        "secondary-inset-image": SECONDARY_IMAGE_DATA_URL,
        "secondary-replacement-image": REPLACEMENT_IMAGE_DATA_URL,
      }),
      list: vi.fn(async () => libraryItems),
    };

    const blockId = createEmbeddedNodeId();
    const artifact = createFlowArtifactWithScene(multiImageScene, blockId, "edu-multi-image", 0);
    const { services, getSavedArtifacts } = createAuthoringHostServices({ mediaPort });

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () =>
        mounted.host.querySelector(`[data-scene-stage-object="${primaryImage.id}"] img`) !== null &&
        mounted.host.querySelector(`[data-scene-stage-object="${secondaryImageId}"] img`) !== null,
      "both primary and secondary images rendered on authoring stage",
    );

    // 1. Select secondary image via object chip and replace it through real FilePickerModal
    const secondaryChip = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(
        `[data-scene-object-chip="${secondaryImageId}"]`,
      ),
    );
    await userEvent.click(secondaryChip);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === secondaryImageId,
      "secondary image selected in inspector",
    );

    const replaceSelectedBtn = page.getByRole("button", { name: "Replace selected image" });
    await userEvent.click(replaceSelectedBtn);

    await waitForCondition(
      () =>
        document.querySelector('[role="dialog"]') !== null &&
        document.querySelector('button[aria-label="Choose image: secondary-replacement.png"]') !==
          null,
      "FilePickerModal browse library opened",
    );

    await userEvent.click(
      page.getByRole("button", { name: "Choose image: secondary-replacement.png" }),
    );
    await waitForCondition(
      () => document.querySelector('[role="dialog"]') === null,
      "FilePickerModal closed after selection",
    );
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLImageElement>(
          `[data-scene-stage-object="${secondaryImageId}"] img`,
        )?.src === REPLACEMENT_IMAGE_DATA_URL,
      "secondary stage image updated to replacement src",
    );
    expect(
      mounted.host.querySelector<HTMLImageElement>(
        `[data-scene-stage-object="${primaryImage.id}"] img`,
      )?.src,
    ).toBe(TEST_IMAGE_DATA_URL);
    await waitForCondition(
      () => document.activeElement !== null && document.activeElement !== document.body,
      "focus returned cleanly after picker close",
    );

    // Verify secondary image updated while primary image stayed 100% untouched
    const savedAfterReplace = await saveAndReadLatestScene(mounted.host, getSavedArtifacts);
    const savedPrimaryAfterReplace = savedAfterReplace.scene.objects.find(
      (o): o is PortableSceneImageMediaObjectV1 =>
        o.id === primaryImage.id && o.kind === "media" && o.mediaType === "image",
    );
    const savedSecondaryAfterReplace = savedAfterReplace.scene.objects.find(
      (o): o is PortableSceneImageMediaObjectV1 =>
        o.id === secondaryImageId && o.kind === "media" && o.mediaType === "image",
    );
    expect(savedPrimaryAfterReplace).toEqual(primaryImage);
    expect(savedSecondaryAfterReplace).toBeDefined();
    expect(requirePresent(savedSecondaryAfterReplace).id).toBe(secondaryImageId);
    expect(requirePresent(savedSecondaryAfterReplace).source).toEqual({
      mode: "managed",
      mediaId: "secondary-replacement-image",
    });
    expect(requirePresent(savedSecondaryAfterReplace).bounds).toEqual(secondaryImage.bounds);

    // Single Undo reverts secondary image back to original; single Redo restores replacement
    await userEvent.click(getToolbarUndoButton(mounted.host));
    const savedAfterUndoReplace = await saveAndReadLatestScene(mounted.host, getSavedArtifacts);
    const secondaryAfterUndo = savedAfterUndoReplace.scene.objects.find(
      (o): o is PortableSceneImageMediaObjectV1 =>
        o.id === secondaryImageId && o.kind === "media" && o.mediaType === "image",
    );
    expect(secondaryAfterUndo?.source).toEqual({
      mode: "managed",
      mediaId: "secondary-inset-image",
    });
    expect(savedAfterUndoReplace.scene.objects.find((o) => o.id === primaryImage.id)).toEqual(
      primaryImage,
    );

    await userEvent.click(getToolbarRedoButton(mounted.host));
    const savedAfterRedoReplace = await saveAndReadLatestScene(mounted.host, getSavedArtifacts);
    const secondaryAfterRedo = savedAfterRedoReplace.scene.objects.find(
      (o): o is PortableSceneImageMediaObjectV1 =>
        o.id === secondaryImageId && o.kind === "media" && o.mediaType === "image",
    );
    expect(secondaryAfterRedo?.source).toEqual({
      mode: "managed",
      mediaId: "secondary-replacement-image",
    });

    // 2. Remove secondary image from inspector -> primary image remains completely untouched
    await userEvent.click(page.getByRole("button", { name: "Remove selected image" }));
    await waitForCondition(
      () =>
        mounted.host.querySelector(`[data-scene-stage-object="${secondaryImageId}"]`) === null &&
        mounted.host.querySelector("[data-creative-scene-inspector]") === null,
      "secondary image removed and inspector closed",
    );
    await waitForCondition(
      () => document.activeElement !== null && document.activeElement !== document.body,
      "focus recovered after removing selected secondary image",
    );
    expect(
      mounted.host.querySelector(`[data-scene-stage-object="${primaryImage.id}"]`),
    ).not.toBeNull();

    // Single Undo restores secondary image; Redo removes it again
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-stage-object="${secondaryImageId}"]`) !== null,
      "single undo restored removed secondary image",
    );
    await userEvent.click(getToolbarRedoButton(mounted.host));
    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-stage-object="${secondaryImageId}"]`) === null,
      "single redo removed secondary image again",
    );

    const savedAfterRemove = await saveAndReadLatestScene(mounted.host, getSavedArtifacts);
    expect(savedAfterRemove.scene.objects.find((o) => o.id === secondaryImageId)).toBeUndefined();
    expect(savedAfterRemove.scene.readingOrder).not.toContain(secondaryImageId);
    expect(savedAfterRemove.scene.objects.find((o) => o.id === primaryImage.id)).toEqual(
      primaryImage,
    );

    // 3. Unmount and reopen fresh UI from saved removal -> primary image intact with stable ID
    mounted.unmount();
    const reopenedServices = createAuthoringHostServices({ mediaPort });
    const reopened = mountAuthoringEntry({
      artifact: savedAfterRemove.artifact,
      services: reopenedServices.services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });
    await waitForCondition(
      () =>
        reopened.host.querySelector(`[data-scene-stage-object="${primaryImage.id}"] img`) !== null,
      "reopened fresh UI shows intact primary image",
    );
    expect(
      reopened.host.querySelector(`[data-scene-stage-object="${secondaryImageId}"]`),
    ).toBeNull();
  });

  it("narrow 390px breakpoint, 2x DPR, and actual 200% text resize usability without overflow with real interaction", async () => {
    // 1. Narrow viewport (390px) in mounted ScaffoldAuthoringEntry
    await page.viewport(390, 844);

    const { scene, pin1, richCard } = createRichEducatorScene();
    const blockId = createEmbeddedNodeId();
    const artifact = createFlowArtifactWithScene(scene, blockId, "edu-narrow-zoom", 0);
    const { services } = createAuthoringHostServices({});

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () =>
        mounted.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        mounted.host.querySelector(`[data-scene-object-chip="${pin1.id}"]`) !== null,
      "narrow mounted ScaffoldAuthoringEntry ready",
    );

    const pinChip = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${pin1.id}"]`),
    );
    pinChip.scrollIntoView({ block: "center" });
    await userEvent.click(pinChip);
    await waitForCondition(
      () => mounted.host.querySelector("[data-creative-scene-inspector]") !== null,
      "inspector opened at narrow width",
    );

    const sceneRoot = requirePresent(
      mounted.host.querySelector<HTMLElement>(".sc-app-creative-scene"),
    );
    const editorStageCol = requirePresent(
      mounted.host.querySelector<HTMLElement>(".sc-editor-stage-column"),
    );
    const authoringMain = requirePresent(
      mounted.host.querySelector<HTMLElement>(".sc-scaffold-authoring-main"),
    );

    const assertNoCreativeSceneOrStageOverflow = (viewportWidthPx: number) => {
      const rootRect = sceneRoot.getBoundingClientRect();
      expect(rootRect.width).toBeLessThanOrEqual(viewportWidthPx + 1);
      expect(sceneRoot.scrollWidth).toBeLessThanOrEqual(sceneRoot.clientWidth + 1);
      expect(editorStageCol.scrollWidth).toBeLessThanOrEqual(editorStageCol.clientWidth + 1);

      const stageRight = editorStageCol.getBoundingClientRect().right;
      for (const control of sceneRoot.querySelectorAll<HTMLElement>(
        ".sc-app-creative-scene__inspector, .sc-app-creative-scene__input, .sc-app-creative-scene__select, .sc-app-creative-scene__action, .sc-app-creative-scene__object-chip",
      )) {
        const rect = control.getBoundingClientRect();
        expect(rect.width).toBeGreaterThan(0);
        expect(rect.right).toBeLessThanOrEqual(rootRect.right + 1.5);
        expect(rect.right).toBeLessThanOrEqual(stageRight + 1.5);
      }
    };

    assertNoCreativeSceneOrStageOverflow(390);
    // The authoring main workspace (excluding the external Header chrome which currently
    // overflows horizontally at 390px) stays strictly within the 390px viewport.
    expect(authoringMain.scrollWidth).toBeLessThanOrEqual(390 + 1);

    // Narrow container breakpoint (< 30rem) collapses geometry grid to 2 columns and inspector grid to 1 column
    const narrowGeometryGrid = requirePresent(
      sceneRoot.querySelector<HTMLElement>(".sc-app-creative-scene__geometry-grid"),
    );
    const narrowGeoCols = getComputedStyle(narrowGeometryGrid)
      .gridTemplateColumns.trim()
      .split(/\s+/).length;
    expect(narrowGeoCols).toBe(2);

    const badgeInput = page.getByLabelText("Selected badge");
    await userEvent.clear(badgeInput);
    await userEvent.type(badgeInput, "A");
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () =>
        mounted.host
          .querySelector<HTMLElement>(`[data-scene-stage-object="${pin1.id}"]`)
          ?.textContent?.trim() === "A",
      "narrow inspector edit committed",
    );

    // 2. 640x480 CSS px @ 2x DPR (high-DPI / compact viewport) -> no scene/workspace overflow & trusted CDP drag works
    await page.viewport(640, 480);
    await cdp().send("Emulation.setDeviceMetricsOverride", {
      width: 640,
      height: 480,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await nextFrame();
    await nextFrame();
    expect(window.devicePixelRatio).toBe(2);

    const cardChip = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${richCard.id}"]`),
    );
    cardChip.scrollIntoView({ block: "center" });
    await userEvent.click(cardChip);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === richCard.id,
      "card selected at 640x480 @ 2x DPR",
    );

    assertNoCreativeSceneOrStageOverflow(640);
    expect(authoringMain.scrollWidth).toBeLessThanOrEqual(640 + 1);

    const stageEl = requirePresent(
      mounted.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${richCard.id}"]`),
    );
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();

    const beforeDprMove = readSelectedInspectorBounds(mounted.host);
    const { scaleX: dprScaleX, scaleY: dprScaleY } = getStageScale(stageEl, scene.stage);
    const cardRectDpr = cardEl.getBoundingClientRect();
    const dStartX = cardRectDpr.left + cardRectDpr.width / 2;
    const dStartY = cardRectDpr.top + cardRectDpr.height / 2;

    const dprTelemetry = observePointerCapture(cardEl);
    const dprDelta = await cdpDrag({
      target: cardEl,
      label: "640x480 @ 2x DPR card move",
      startX: dStartX,
      startY: dStartY,
      endX: dStartX + 48 * dprScaleX,
      endY: dStartY - 16 * dprScaleY,
    });
    dprTelemetry.stop();

    expect(dprTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(dprTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x !== beforeDprMove.x,
      "trusted CDP move committed at 640x480 @ 2x DPR",
    );
    const afterDprMove = readSelectedInspectorBounds(mounted.host);
    expect(afterDprMove.x).toBeCloseTo(beforeDprMove.x + dprDelta.actualClientDx / dprScaleX, 0);
    expect(afterDprMove.y).toBeCloseTo(beforeDprMove.y + dprDelta.actualClientDy / dprScaleY, 0);

    // 3. Actual 200% text resize (root font-size 200%) with measured change, container breakpoint reflow,
    //    no Creative Scene / stage column overflow, and real trusted CDP interaction
    await cdp().send("Emulation.clearDeviceMetricsOverride");
    await page.viewport(1024, 800);
    await nextFrame();
    await nextFrame();

    const sampleInput = requirePresent(
      sceneRoot.querySelector<HTMLInputElement>(".sc-app-creative-scene__input"),
    );
    const beforeRootFontPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const beforeInputFontPx = Number.parseFloat(getComputedStyle(sampleInput).fontSize);
    const beforeGeoCols = getComputedStyle(
      requirePresent(sceneRoot.querySelector<HTMLElement>(".sc-app-creative-scene__geometry-grid")),
    )
      .gridTemplateColumns.trim()
      .split(/\s+/).length;
    expect(beforeGeoCols).toBe(4);

    document.documentElement.style.fontSize = "200%";
    await nextFrame();
    await nextFrame();

    const afterRootFontPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const afterInputFontPx = Number.parseFloat(getComputedStyle(sampleInput).fontSize);
    expect(afterRootFontPx).toBeGreaterThanOrEqual(beforeRootFontPx * 1.9);
    expect(afterInputFontPx).toBeGreaterThanOrEqual(beforeInputFontPx * 1.9);

    // At 200% text resize, 30rem container breakpoint doubles to 960px, so geometry grid reflows to 2 columns
    const resizedGeoCols = getComputedStyle(
      requirePresent(sceneRoot.querySelector<HTMLElement>(".sc-app-creative-scene__geometry-grid")),
    )
      .gridTemplateColumns.trim()
      .split(/\s+/).length;
    expect(resizedGeoCols).toBe(2);

    assertNoCreativeSceneOrStageOverflow(1024);

    // Real interaction under 200% text resize: trusted CDP move commits accurately
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const before200Move = readSelectedInspectorBounds(mounted.host);
    const { scaleX: textScaleX, scaleY: textScaleY } = getStageScale(stageEl, scene.stage);
    const cardRect200 = cardEl.getBoundingClientRect();
    const tStartX = cardRect200.left + cardRect200.width / 2;
    const tStartY = cardRect200.top + cardRect200.height / 2;

    const textResizeTelemetry = observePointerCapture(cardEl);
    const textResizeDelta = await cdpDrag({
      target: cardEl,
      label: "200% text resize card move",
      startX: tStartX,
      startY: tStartY,
      endX: tStartX - 32 * textScaleX,
      endY: tStartY + 16 * textScaleY,
    });
    textResizeTelemetry.stop();
    expect(textResizeTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(textResizeTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x !== before200Move.x,
      "trusted CDP move committed under 200% text resize",
    );
    const after200Move = readSelectedInspectorBounds(mounted.host);
    expect(after200Move.x).toBeCloseTo(
      before200Move.x + textResizeDelta.actualClientDx / textScaleX,
      0,
    );
    expect(after200Move.y).toBeCloseTo(
      before200Move.y + textResizeDelta.actualClientDy / textScaleY,
      0,
    );

    // 4. Verify document-level horizontal overflow is strictly zero at 390px and under 200% text resize
    //    when Creative Scene is mounted directly in a full-width page document without external shell chrome.
    mounted.unmount();
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 844);
    await nextFrame();

    const docHost = document.createElement("div");
    docHost.style.cssText = "width: 100%; min-height: 100vh; box-sizing: border-box;";
    document.body.append(docHost);
    hosts.push(docHost);

    const { createCourseDocumentAuthoringEnvironment, getCourseDocumentAuthoringEnvironmentState } =
      await import("@/composition/authoring/create-authoring-composition");
    const { establishAuthoringDocument } = await import("@/document/model/establishment");
    const { Editor } = await import("@tiptap/core");
    const { EditorContent } = await import("@tiptap/react");
    const { AppThemeProvider } = await import("@/theme/app/AppThemeProvider");
    const { CourseThemeProvider } = await import("@/theme/course/CourseThemeProvider");
    const { createDefaultPersistedCourseTheme } =
      await import("@/theme/course/default-course-theme");
    const { ScaffoldServicesProvider } = await import("@/host/providers/ScaffoldServicesProvider");

    const standaloneApp = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
    const env = createCourseDocumentAuthoringEnvironment({ composition: standaloneApp.authoring });
    const envState = getCourseDocumentAuthoringEnvironmentState(env);
    const established = establishAuthoringDocument({
      canonicalDocument: artifact.content,
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    if (established.status !== "supported") {
      throw new Error(`Expected supported standalone document, got ${established.status}`);
    }
    const standaloneEditor = new Editor({
      editable: true,
      extensions: envState.extensions,
      content: established.workingDocument,
    });
    const standaloneRoot = createRoot(docHost);
    roots.push(standaloneRoot);

    try {
      standaloneRoot.render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={services.media ? { media: services.media } : {}}>
              <EditorContent editor={standaloneEditor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitForCondition(
        () =>
          docHost.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
          docHost.querySelector(`[data-scene-object-chip="${pin1.id}"]`) !== null,
        "standalone Creative Scene ready at 390px",
      );
      await userEvent.click(
        requirePresent(
          docHost.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${pin1.id}"]`),
        ),
      );
      await waitForCondition(
        () => docHost.querySelector("[data-creative-scene-inspector]") !== null,
        "standalone inspector open at 390px",
      );
      await nextFrame();

      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth + 1,
      );
      expect(docHost.scrollWidth).toBeLessThanOrEqual(docHost.clientWidth + 1);

      // Actual 200% text resize at 390px with zero document horizontal overflow
      document.documentElement.style.fontSize = "200%";
      await nextFrame();
      await nextFrame();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth + 1,
      );
      expect(docHost.scrollWidth).toBeLessThanOrEqual(docHost.clientWidth + 1);
    } finally {
      standaloneRoot.unmount();
      roots = roots.filter((entry) => entry !== standaloneRoot);
      standaloneEditor.destroy();
    }
  });

  it("cancels active trusted CDP pointer drag cleanly on mid-drag undo with no stale commit or lingering capture on release", async () => {
    await page.viewport(1280, 900);

    const { scene, richCard } = createRichEducatorScene();
    const blockId = createEmbeddedNodeId();
    const artifact = createFlowArtifactWithScene(scene, blockId, "edu-undo-mid-cdp-drag", 0);
    const { services } = createAuthoringHostServices({});

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-stage-object="${richCard.id}"]`) !== null,
      "undo-mid-drag ScaffoldAuthoringEntry ready",
    );

    const stageEl = requirePresent(
      mounted.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${richCard.id}"]`),
    );
    const initialBounds = requirePresent(getSceneObjectBounds(richCard));

    // 1. Perform one real committed move so Undo has a step to revert
    await userEvent.click(cardEl);
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === richCard.id,
      "card selected before mid-drag undo test",
    );
    cardEl.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).x === initialBounds.x + 24,
      "initial keyboard nudge committed",
    );
    expect(getToolbarUndoButton(mounted.host).disabled).toBe(false);

    // 2. Start a trusted CDP pointer drag, verify active HUD + real pointer capture,
    //    then trigger Undo mid-drag while the mouse button is still pressed!
    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();
    const { scaleX, scaleY } = getStageScale(stageEl, scene.stage);
    const cardRect = cardEl.getBoundingClientRect();
    const startX = cardRect.left + cardRect.width / 2;
    const startY = cardRect.top + cardRect.height / 2;
    const midEndX = startX + 96 * scaleX;
    const midEndY = startY - 32 * scaleY;

    const dragTelemetry = observePointerCapture(cardEl);
    let captureHeldBeforeUndo = false;
    let capturedPointerId = -1;

    await cdpDrag({
      target: cardEl,
      label: "mid-drag undo trusted CDP drag",
      startX,
      startY,
      endX: midEndX,
      endY: midEndY,
      release: false,
      onMidDrag: async () => {
        await waitForCondition(
          () => mounted.host.querySelector("[data-creative-scene-draft-hud]") !== null,
          "draft HUD visible before mid-drag undo",
        );
        capturedPointerId = dragTelemetry.capturedPointerIds[0] ?? -1;
        captureHeldBeforeUndo =
          dragTelemetry.gotCaptureCount > 0 &&
          capturedPointerId !== -1 &&
          cardEl.hasPointerCapture(capturedPointerId);

        // Trigger Undo mid-drag via keyboard shortcut while pointer is still down
        await userEvent.keyboard("{Control>}z{/Control}");

        await waitForCondition(
          () =>
            mounted.host.querySelector("[data-creative-scene-draft-hud]") === null &&
            readSelectedInspectorBounds(mounted.host).x === initialBounds.x,
          "mid-drag undo cleared draft HUD and reverted prior move",
        );
      },
    });

    expect(captureHeldBeforeUndo).toBe(true);
    expect(dragTelemetry.lostCaptureCount).toBeGreaterThanOrEqual(1);
    expect(cardEl.hasPointerCapture(capturedPointerId)).toBe(false);

    // 3. Continue moving pointer and release mouse button -> MUST NOT commit stale drag or re-capture!
    const afterReleaseX = midEndX + 40 * scaleX;
    const afterReleaseY = midEndY - 20 * scaleY;
    const movedCdp = clientPointToCdpPoint(afterReleaseX, afterReleaseY);
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: movedCdp.x,
      y: movedCdp.y,
      button: "left",
      buttons: 1,
    });
    await nextFrame();
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: movedCdp.x,
      y: movedCdp.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await nextFrame();
    await nextFrame();
    dragTelemetry.stop();

    expect(mounted.host.querySelector("[data-creative-scene-draft-hud]")).toBeNull();
    expect(cardEl.hasPointerCapture(capturedPointerId)).toBe(false);
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(initialBounds);
    // Undo stack is now empty (no stale commit was pushed on mouse release!)
    expect(getToolbarUndoButton(mounted.host).disabled).toBe(true);
  });

  it("keeps selected lower-layer card1 resize handle hittable above overlapping higher-layer card2 while preserving authored paint order and keyboard order", async () => {
    await page.viewport(1280, 900);

    const { scene, richCard: card1, card2 } = createRichEducatorScene();
    // Place card1 (lower authored layer) so its bottom-right corner overlaps card2 (higher authored layer)
    const overlappingScene: PortableSceneV1 = {
      ...scene,
      objects: scene.objects.map((obj) => {
        if (obj.id === card1.id && obj.kind === "content") {
          return { ...obj, bounds: { x: 220, y: 260, width: 340, height: 180 } };
        }
        if (obj.id === card2.id && obj.kind === "content") {
          return { ...obj, bounds: { x: 460, y: 240, width: 340, height: 220 } };
        }
        return obj;
      }),
    };

    const blockId = createEmbeddedNodeId();
    const artifact = createFlowArtifactWithScene(
      overlappingScene,
      blockId,
      "edu-overlap-handle",
      0,
    );
    const { services } = createAuthoringHostServices({});

    const mounted = mountAuthoringEntry({
      artifact,
      services,
      hostStyle: "width: 100%; min-height: 100vh;",
    });

    await waitForCondition(
      () =>
        mounted.host.querySelector(`[data-scene-stage-object="${card1.id}"]`) !== null &&
        mounted.host.querySelector(`[data-scene-stage-object="${card2.id}"]`) !== null,
      "overlapping cards rendered on authoring stage",
    );

    const stageEl = requirePresent(
      mounted.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const card1El = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${card1.id}"]`),
    );
    const card2El = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-stage-object="${card2.id}"]`),
    );

    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();

    // Select lower-layer card1 via its object strip chip
    await userEvent.click(
      requirePresent(
        mounted.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${card1.id}"]`),
      ),
    );
    await waitForCondition(
      () => mounted.host.querySelector(`[data-scene-resize-handle="${card1.id}"]`) !== null,
      "card1 resize handle rendered",
    );

    const handleEl = requirePresent(
      mounted.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${card1.id}"]`),
    );
    // Sibling control (never nested inside card1 role="button") and keyboard Tab goes directly from card1 -> handle
    expect(card1El.contains(handleEl)).toBe(false);
    card1El.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(handleEl);

    stageEl.scrollIntoView({ block: "center", inline: "center" });
    await nextFrame();

    const card1Rect = card1El.getBoundingClientRect();
    const card2Rect = card2El.getBoundingClientRect();
    const handleRect = handleEl.getBoundingClientRect();

    // 1. Authored paint order preserved: in the overlap zone away from the resize handle (top-right of card1), card2 is on top!
    const overlapX =
      (Math.max(card1Rect.left, card2Rect.left) + Math.min(card1Rect.right, card2Rect.right)) / 2;
    const overlapTopY = card1Rect.top + 16;
    const overlapHit = document.elementFromPoint(overlapX, overlapTopY);
    expect(overlapHit).not.toBeNull();
    expect(overlapHit === card2El || card2El.contains(requirePresent(overlapHit))).toBe(true);

    // 2. Selected lower-layer card1's resize handle overlaps card2 yet elementFromPoint hits handleEl (NOT card2)!
    const handleCenterX = handleRect.left + handleRect.width / 2;
    const handleCenterY = handleRect.top + handleRect.height / 2;
    expect(handleCenterX).toBeGreaterThanOrEqual(card2Rect.left);
    expect(handleCenterX).toBeLessThanOrEqual(card2Rect.right);
    expect(handleCenterY).toBeGreaterThanOrEqual(card2Rect.top);
    expect(handleCenterY).toBeLessThanOrEqual(card2Rect.bottom);
    expect(document.elementFromPoint(handleCenterX, handleCenterY)).toBe(handleEl);

    // 3. Trusted CDP pointer resize on the overlapping handle resizes card1 accurately with 1 undo step
    const beforeBounds = readSelectedInspectorBounds(mounted.host);
    const { scaleX, scaleY } = getStageScale(stageEl, overlappingScene.stage);
    const resizeTelemetry = observePointerCapture(handleEl);
    const resizeDelta = await cdpDrag({
      target: handleEl,
      label: "overlapping lower-layer card1 resize handle",
      startX: handleCenterX,
      startY: handleCenterY,
      endX: handleCenterX + 48 * scaleX,
      endY: handleCenterY + 24 * scaleY,
    });
    resizeTelemetry.stop();

    expect(resizeTelemetry.trustedPointerDowns).toBeGreaterThanOrEqual(1);
    expect(resizeTelemetry.gotCaptureCount).toBeGreaterThanOrEqual(1);

    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width !== beforeBounds.width,
      "overlapping lower-layer card1 resized via trusted CDP drag",
    );
    const afterBounds = readSelectedInspectorBounds(mounted.host);
    expect(afterBounds.width).toBeCloseTo(
      beforeBounds.width + resizeDelta.actualClientDx / scaleX,
      0,
    );
    expect(afterBounds.height).toBeCloseTo(
      beforeBounds.height + resizeDelta.actualClientDy / scaleY,
      0,
    );

    // Single Undo reverts the resize cleanly
    await userEvent.click(getToolbarUndoButton(mounted.host));
    await waitForCondition(
      () => readSelectedInspectorBounds(mounted.host).width === beforeBounds.width,
      "single undo reverted overlapping resize",
    );
    expect(readSelectedInspectorBounds(mounted.host)).toEqual(beforeBounds);
  });
});
