import { requirePresent, requireScene, requireElement } from "./creative-scene.test-helpers";
import "@/styles/globals.css";

import {
  validatePortableScene,
  type PortableSceneContentObjectV1,
  type PortableSceneHotspotObjectV1,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  canonicalizeAuthoringDocument,
  establishAuthoringDocument,
} from "@/document/model/establishment";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
  type ScaffoldAuthoringArtifact,
  type ScaffoldAuthoringEntryHostServices,
} from "@/entrypoints/ports";
import { createScaffoldArtifact, createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { collectPortableSceneIds } from "@/scene/model";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  findCreativeSceneStageImage,
  setCreativeSceneStageImage,
} from "./content";
import {
  getSceneObjectBounds,
  inspectCreativeSceneTriggerReveal,
} from "./creative-scene-authoring-commands";

let roots: Root[] = [];
let hosts: HTMLElement[] = [];
let editors: Editor[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const editor of editors.splice(0)) editor.destroy();
  for (const host of hosts.splice(0)) host.remove();
  vi.restoreAllMocks();
  await page.viewport(1280, 900);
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

function getScene(editor: Editor): PortableSceneV1 {
  const node = findJsonNode(
    editor.getJSON(),
    (candidate) => candidate.type === CREATIVE_SCENE_NODE,
  );
  if (!node?.attrs?.["data"]) throw new Error("Expected creative_scene node.");
  return requireScene(node.attrs["data"]);
}

function dispatchPointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  coords: { readonly clientX: number; readonly clientY: number },
  pointerId = 1,
): void {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId,
    isPrimary: true,
    button: type === "pointermove" ? 0 : 0,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    clientX: coords.clientX,
    clientY: coords.clientY,
  });
  target.dispatchEvent(event);
}

function CommitProbe({ onCommit }: { readonly onCommit: () => void }) {
  useLayoutEffect(onCommit, [onCommit]);
  return null;
}

function mountAuthoringFixture(options: {
  readonly scene: PortableSceneV1;
  readonly initialRawData?: unknown;
  readonly appearance?: "light" | "dark";
  readonly containerWidthPx?: number;
  readonly scale?: number;
  readonly scrollContainerHeightPx?: number;
  readonly spacerHeightPx?: number;
  readonly mediaPort?: ReturnType<typeof createTestMediaPort>;
}) {
  const blockId = createEmbeddedNodeId();
  const doc = createScaffoldDocumentContent({ mode: "page" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected page surface.");
  surface.content = [
    {
      type: CREATIVE_SCENE_NODE,
      attrs: { id: blockId, data: options.scene },
    },
  ];

  const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
  const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
  const state = getCourseDocumentAuthoringEnvironmentState(env);
  const established = establishAuthoringDocument({
    canonicalDocument: doc,
    capabilities: state.capabilities,
    authoringSchema: state.schema,
  });
  if (established.status !== "supported") {
    throw new Error(`Expected supported establishment, got ${established.status}`);
  }

  const initialWorkingDoc = structuredClone(established.workingDocument);
  if ("initialRawData" in options) {
    const sceneNode = findJsonNode(
      initialWorkingDoc,
      (candidate) => candidate.type === CREATIVE_SCENE_NODE,
    );
    if (!sceneNode?.attrs) throw new Error("Expected creative_scene node in working document.");
    sceneNode.attrs["data"] = options.initialRawData;
  }

  const editor = new Editor({
    editable: true,
    extensions: state.extensions,
    content: initialWorkingDoc,
  });
  editors.push(editor);

  const host = document.createElement("div");
  const appearance = options.appearance ?? "light";
  const width = options.containerWidthPx ?? 960;

  let scrollWrapper: HTMLElement | null = null;
  let scaledWrapper: HTMLElement | null = null;

  if (options.scrollContainerHeightPx !== undefined) {
    host.style.cssText = `width: ${width}px; height: ${options.scrollContainerHeightPx}px; overflow-y: auto; border: 1px solid transparent; box-sizing: border-box;`;
    scrollWrapper = host;
  } else {
    host.style.cssText = `width: ${width}px; box-sizing: border-box;`;
  }
  document.body.append(host);
  hosts.push(host);

  const mediaPort = options.mediaPort ?? createTestMediaPort({ "stage-img": TEST_IMAGE_DATA_URL });
  const root = createRoot(host);
  roots.push(root);

  const renderWithScale = (
    nextScale: number | undefined,
    port = mediaPort,
    onCommit?: () => void,
  ) => {
    root.render(
      <AppThemeProvider appearance={appearance}>
        <div style={{ width: "100%" }}>
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance={appearance}>
            <ScaffoldServicesProvider ports={{ media: port }}>
              {options.spacerHeightPx ? (
                <div
                  data-test-flow-spacer=""
                  style={{ height: `${options.spacerHeightPx}px`, width: "100%" }}
                />
              ) : null}
              <div
                ref={(el) => {
                  scaledWrapper = el;
                }}
                data-test-slide-scale={nextScale ?? 1}
                style={
                  nextScale !== undefined
                    ? {
                        width: `${width}px`,
                        transform: `scale(${nextScale})`,
                        transformOrigin: "top left",
                      }
                    : { width: "100%" }
                }
              >
                <EditorContent editor={editor} />
                {onCommit ? <CommitProbe onCommit={onCommit} /> : null}
              </div>
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </div>
      </AppThemeProvider>,
    );
  };

  renderWithScale(options.scale);

  const setSceneData = (nextData: unknown) => {
    let scenePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === blockId) {
        scenePos = pos;
        return false;
      }
      return true;
    });
    if (scenePos < 0) throw new Error("Expected creative_scene node in editor.");
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(scenePos, undefined, {
        id: blockId,
        data: nextData,
      }),
    );
  };

  return {
    host,
    editor,
    state,
    blockId,
    scrollWrapper,
    getScaledWrapper: () => scaledWrapper,
    setScale: (nextScale: number) => renderWithScale(nextScale),
    setMediaPort: (port: typeof mediaPort, onCommit?: () => void) =>
      renderWithScale(options.scale, port, onCommit),
    setSceneData,
  };
}

describe("Creative Scene contextual authoring Chromium verification (RIZ-644)", () => {
  it("clears the previous image and native error across same-ID provider replacement", async () => {
    const withImage = setCreativeSceneStageImage(createStarterCreativeScene(), {
      source: { mode: "managed", mediaId: "stage-img" },
      alt: "Managed scene illustration",
      accessibleName: "Managed scene figure",
    });
    if (!withImage.ok) throw new Error("Expected valid stage image scene.");

    const first = createTestMediaPort();
    const resolveFirst = vi.spyOn(first, "resolve");
    let resolveReplacement: (url: string) => void = () => {
      throw new Error("Missing resolver");
    };
    const pending = new Promise<string>((resolve) => {
      resolveReplacement = resolve;
    });
    const second = { ...first, resolve: vi.fn(() => pending) };
    const { host, setMediaPort } = mountAuthoringFixture({
      scene: withImage.value,
      mediaPort: first,
    });
    const image = () =>
      host.querySelector<HTMLImageElement>("img.sc-app-creative-scene__stage-image");
    const error = () => host.querySelector("[data-scene-image-error]");

    await waitForCondition(() => image()?.complete);
    const original = requirePresent(image());
    setMediaPort(second);
    await waitForCondition(() => second.resolve.mock.calls.length > 0);
    expect(image()).toBeNull();

    setMediaPort(first);
    await waitForCondition(() => resolveFirst.mock.calls.length === 2 && image()?.complete);
    const current = requirePresent(image());
    expect(current).not.toBe(original);
    original.dispatchEvent(new Event("error"));
    resolveReplacement(TEST_IMAGE_DATA_URL + "#replacement");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(image()).toBe(current);
    expect(error()).toBeNull();

    current.dispatchEvent(new Event("error"));
    const alert = () => host.querySelector("[data-creative-scene-image-error]");
    await waitForCondition(() => error() && alert());
    const replacement = {
      ...first,
      resolve: vi.fn(async () => {
        throw new Error("Replacement image unavailable");
      }),
    };
    const replacementAlerts: Array<string | null> = [];
    setMediaPort(replacement, () => {
      replacementAlerts.push(alert()?.textContent ?? null);
    });
    await waitForCondition(() => replacementAlerts.length > 0);
    expect(replacementAlerts).toEqual([null]);
    await waitForCondition(() => alert()?.textContent === "Replacement image unavailable");
    expect(error()).not.toBeNull();
  });

  it.each(["external", "managed"] as const)(
    "clears %s image failures when the mounted view changes authoring sessions",
    async (mode) => {
      const withImage = setCreativeSceneStageImage(createStarterCreativeScene(), {
        source:
          mode === "external"
            ? {
                mode,
                src: new URL(
                  "../../../../../../../brand/favicon/favicon.svg?no-inline",
                  import.meta.url,
                ).href,
              }
            : { mode, mediaId: "stage-img" },
        alt: "Session illustration",
        accessibleName: "Session figure",
      });
      if (!withImage.ok) throw new Error("Expected valid stage image scene.");
      const sessionA = withImage.value;
      const sessionB = { ...sessionA, id: createEmbeddedDataId() };
      const port = createTestMediaPort();
      let failSessionB: (error: Error) => void = (error) => {
        throw error;
      };
      const sessionBResolution = new Promise<string>((_resolve, reject) => {
        failSessionB = reject;
      });
      const resolveImage = vi
        .spyOn(port, "resolve")
        .mockRejectedValueOnce(new Error("Session A resolver failure"))
        .mockImplementationOnce(() => sessionBResolution);
      const { host, setMediaPort, setSceneData } = mountAuthoringFixture({
        scene: sessionA,
        mediaPort: port,
      });
      const image = () =>
        host.querySelector<HTMLImageElement>("img.sc-app-creative-scene__stage-image");
      const alert = () => host.querySelector("[data-creative-scene-image-error]");
      const fallback = () => host.querySelector("[data-scene-image-error]");
      const snapshot = () => ({
        alert: alert()?.textContent ?? null,
        fallback: fallback() !== null,
        image: image() !== null,
      });
      const commitScene = (scene: PortableSceneV1) => {
        const commits: ReturnType<typeof snapshot>[] = [];
        flushSync(() => {
          setSceneData(scene);
          setMediaPort(port, () => {
            commits.push(snapshot());
          });
        });
        expect(commits).toHaveLength(1);
        return commits[0];
      };

      if (mode === "external") {
        await waitForCondition(() => image()?.naturalWidth);
        requirePresent(image()).dispatchEvent(new Event("error"));
      }
      await waitForCondition(() => alert() && fallback());
      const mountingElement = requirePresent(fallback()).parentElement;
      const failureA = snapshot();
      expect(commitScene(structuredClone(sessionA))).toEqual(failureA);
      expect(snapshot()).toEqual(failureA);

      const clean = { alert: null, fallback: false, image: mode === "external" };
      expect(commitScene(sessionB)).toEqual(clean);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(snapshot()).toEqual(clean);

      if (mode === "external") {
        requirePresent(image()).dispatchEvent(new Event("error"));
      } else {
        expect(resolveImage).toHaveBeenCalledTimes(2);
        failSessionB(new Error("Session B resolver failure"));
      }
      await waitForCondition(() => alert() && fallback());
      expect(requirePresent(fallback()).parentElement).toBe(mountingElement);
      if (mode === "managed") {
        expect(alert()?.textContent).toBe("Session B resolver failure");
      }

      expect(commitScene(sessionA)).toEqual(clean);
      if (mode === "external") {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        expect(snapshot()).toEqual(clean);
        expect(resolveImage).not.toHaveBeenCalled();
        const retired = requirePresent(image());
        expect(commitScene(structuredClone(sessionA))).toEqual(clean);
        expect(image()).toBe(retired);
        expect(commitScene(sessionB)).toEqual(clean);
        retired.dispatchEvent(new Event("error"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        expect(snapshot()).toEqual(clean);
        expect(retired.isConnected).toBe(false);
        requirePresent(image()).dispatchEvent(new Event("error"));
        await waitForCondition(() => alert() && fallback());
      } else {
        await waitForCondition(() => image()?.complete);
        expect(snapshot()).toEqual({ ...clean, image: true });
        expect(resolveImage).toHaveBeenCalledTimes(3);
      }
    },
  );

  it("releases gesture click suppression when the authoring provider changes", async () => {
    const scene = createStarterCreativeScene();
    const item = requirePresent(scene.objects.find((object) => object.kind === "hotspot"));
    const { host, setMediaPort } = mountAuthoringFixture({ scene });
    const findItem = () =>
      host.querySelector<HTMLElement>(`[data-scene-stage-object="${item.id}"]`);
    await waitForCondition(findItem);
    const stageItem = requirePresent(findItem());
    const { x, y, width, height } = stageItem.getBoundingClientRect();
    const origin = { clientX: x + width / 2, clientY: y + height / 2 };
    const moved = { clientX: origin.clientX + 25, clientY: origin.clientY + 15 };

    dispatchPointer(stageItem, "pointerdown", origin);
    dispatchPointer(document, "pointermove", moved);
    dispatchPointer(document, "pointerup", moved);

    const click = (target: EventTarget) =>
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(click(host)).toBe(true);
    expect(click(stageItem)).toBe(false);

    dispatchPointer(stageItem, "pointerdown", moved);
    dispatchPointer(document, "pointermove", origin);
    dispatchPointer(document, "pointerup", origin);
    flushSync(() => setMediaPort(createTestMediaPort()));
    expect(click(requirePresent(findItem()))).toBe(true);
  });

  it("supports pointer drag and resize at two scaled slide factors (0.5x and 0.85x), keeps drafts local until commit, cancels on Escape, and clamps drags ending outside the stage", async () => {
    await page.viewport(1280, 960);

    const starter = createStarterCreativeScene();
    const card1 = requirePresent(
      starter.objects.find(
        (obj): obj is PortableSceneContentObjectV1 =>
          obj.kind === "content" && obj.initialVisibility === "hidden",
      ),
    );

    const fixture = mountAuthoringFixture({
      scene: starter,
      containerWidthPx: 960,
      scale: 0.5,
    });

    await waitForCondition(
      () =>
        fixture.host.querySelector(`[data-scene-stage-object="${card1.id}"]`) !== null &&
        requirePresent(
          fixture.host.querySelector("[data-creative-scene-authoring-stage]"),
        ).getBoundingClientRect().width > 100,
    );

    const stageEl = requirePresent(
      fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${card1.id}"]`),
    );

    const stageRectScale1 = stageEl.getBoundingClientRect();
    const scaleX1 = stageRectScale1.width / starter.stage.width;
    const scaleY1 = stageRectScale1.height / starter.stage.height;
    // Scale 0.5 applied to a ~930px stage yields ~0.48 effective client-to-stage scale
    expect(scaleX1).toBeLessThan(0.55);

    const initialBounds = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    const cardRect1 = cardEl.getBoundingClientRect();
    const startX = cardRect1.left + cardRect1.width / 2;
    const startY = cardRect1.top + cardRect1.height / 2;

    // 1. Start pointer drag -> mid-drag draft stays 100% local (document unchanged) -> Escape cancels & restores focus
    const snapshotBeforeCancel = JSON.stringify(getScene(fixture.editor));
    dispatchPointer(cardEl, "pointerdown", { clientX: startX, clientY: startY }, 11);
    dispatchPointer(
      document,
      "pointermove",
      { clientX: startX + 80 * scaleX1, clientY: startY + 20 * scaleY1 },
      11,
    );

    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );
    // Document MUST NOT be mutated during drag!
    expect(JSON.stringify(getScene(fixture.editor))).toBe(snapshotBeforeCancel);

    // Cancel drag with Escape
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") === null,
    );
    expect(JSON.stringify(getScene(fixture.editor))).toBe(snapshotBeforeCancel);
    expect(document.activeElement).toBe(cardEl);

    // 2. Real pointer drag commit at Scale 1 (0.5x): move +100 stage X, -30 stage Y -> 1 undo step
    const desiredDx1 = 100;
    const desiredDy1 = -30;
    dispatchPointer(cardEl, "pointerdown", { clientX: startX, clientY: startY }, 12);
    dispatchPointer(
      document,
      "pointermove",
      { clientX: startX + desiredDx1 * scaleX1, clientY: startY + desiredDy1 * scaleY1 },
      12,
    );
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );
    // Still local before pointerup
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBe(initialBounds.x);

    dispatchPointer(
      document,
      "pointerup",
      { clientX: startX + desiredDx1 * scaleX1, clientY: startY + desiredDy1 * scaleY1 },
      12,
    );

    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x !== initialBounds.x,
    );
    const boundsAfterScale1Move = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    expect(boundsAfterScale1Move.x).toBeCloseTo(initialBounds.x + desiredDx1, 0);
    expect(boundsAfterScale1Move.y).toBeCloseTo(initialBounds.y + desiredDy1, 0);

    // 3. Pointer resize via corner handle at Scale 1 -> draft local until pointerup -> 1 undo step
    await waitForCondition(
      () => fixture.host.querySelector(`[data-scene-resize-handle="${card1.id}"]`) !== null,
    );
    const resizeHandle = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${card1.id}"]`),
    );
    // Resize handle must be a sibling (never nested inside role="button") with effective >= 24px target even at 0.5x scale!
    expect(cardEl.contains(resizeHandle)).toBe(false);
    const handleRect = resizeHandle.getBoundingClientRect();
    expect(handleRect.width).toBeGreaterThanOrEqual(24);
    expect(handleRect.height).toBeGreaterThanOrEqual(24);
    const hStartX = handleRect.left + handleRect.width / 2;
    const hStartY = handleRect.top + handleRect.height / 2;

    dispatchPointer(resizeHandle, "pointerdown", { clientX: hStartX, clientY: hStartY }, 13);
    dispatchPointer(
      document,
      "pointermove",
      { clientX: hStartX + 60 * scaleX1, clientY: hStartY + 20 * scaleY1 },
      13,
    );
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).width,
    ).toBe(boundsAfterScale1Move.width);

    dispatchPointer(
      document,
      "pointerup",
      { clientX: hStartX + 60 * scaleX1, clientY: hStartY + 20 * scaleY1 },
      13,
    );
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).width !== boundsAfterScale1Move.width,
    );
    const boundsAfterResize = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    expect(boundsAfterResize.width).toBeCloseTo(boundsAfterScale1Move.width + 60, 0);
    expect(boundsAfterResize.height).toBeCloseTo(boundsAfterScale1Move.height + 20, 0);

    // 4. Switch to Scale 2 (0.85x) and drag again -> accurate delta mapping at second scale
    fixture.setScale(0.85);
    await waitForCondition(() => {
      const nextWidth = stageEl.getBoundingClientRect().width;
      return nextWidth > stageRectScale1.width * 1.4;
    });
    const stageRectScale2 = stageEl.getBoundingClientRect();
    const scaleX2 = stageRectScale2.width / starter.stage.width;
    const scaleY2 = stageRectScale2.height / starter.stage.height;
    expect(scaleX2).toBeGreaterThan(scaleX1 * 1.5);

    const cardRect2 = cardEl.getBoundingClientRect();
    const startX2 = cardRect2.left + cardRect2.width / 2;
    const startY2 = cardRect2.top + cardRect2.height / 2;
    const desiredDx2 = -40;
    const desiredDy2 = -20;

    dispatchPointer(cardEl, "pointerdown", { clientX: startX2, clientY: startY2 }, 14);
    dispatchPointer(
      document,
      "pointermove",
      { clientX: startX2 + desiredDx2 * scaleX2, clientY: startY2 + desiredDy2 * scaleY2 },
      14,
    );
    dispatchPointer(
      document,
      "pointerup",
      { clientX: startX2 + desiredDx2 * scaleX2, clientY: startY2 + desiredDy2 * scaleY2 },
      14,
    );
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x !== boundsAfterResize.x,
    );
    const boundsAfterScale2Move = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    expect(boundsAfterScale2Move.x).toBeCloseTo(boundsAfterResize.x + desiredDx2, 0);
    expect(boundsAfterScale2Move.y).toBeCloseTo(boundsAfterResize.y + desiredDy2, 0);

    // 5. Drag ending far outside the stage -> clamps cleanly to stage right/bottom edge with zero error
    const cardRect3 = cardEl.getBoundingClientRect();
    dispatchPointer(
      cardEl,
      "pointerdown",
      { clientX: cardRect3.left + 10, clientY: cardRect3.top + 10 },
      15,
    );
    dispatchPointer(
      document,
      "pointermove",
      { clientX: stageRectScale2.right + 400, clientY: stageRectScale2.bottom + 400 },
      15,
    );
    dispatchPointer(
      document,
      "pointerup",
      { clientX: stageRectScale2.right + 400, clientY: stageRectScale2.bottom + 400 },
      15,
    );

    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x ===
        starter.stage.width - boundsAfterScale2Move.width,
    );
    const clampedBounds = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    expect(clampedBounds.x).toBe(starter.stage.width - boundsAfterScale2Move.width);
    expect(clampedBounds.y).toBe(starter.stage.height - boundsAfterScale2Move.height);
    expect(fixture.host.querySelector("[data-creative-scene-validation-error]")).toBeNull();
    expect(fixture.host.querySelector("[data-creative-scene-draft-hud]")).toBeNull();

    // 6. Undo/redo confirms each drag/resize action was strictly 1 undo step
    expect(fixture.editor.commands.undo()).toBe(true);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBeCloseTo(boundsAfterScale2Move.x, 0);

    expect(fixture.editor.commands.undo()).toBe(true);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBeCloseTo(boundsAfterResize.x, 0);

    expect(fixture.editor.commands.undo()).toBe(true);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).width,
    ).toBe(boundsAfterScale1Move.width);

    expect(fixture.editor.commands.undo()).toBe(true);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBe(initialBounds.x);

    expect(fixture.editor.commands.redo()).toBe(true);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBeCloseTo(boundsAfterScale1Move.x, 0);
  });

  it("handles scrolled Flow pointer drags, keyboard grab/nudge/Escape cancel, ordering focus safety, inline errors, focus return, and stale target reconciliation", async () => {
    await page.viewport(1280, 900);

    const starter = createStarterCreativeScene();
    const withImage = setCreativeSceneStageImage(starter, {
      source: { mode: "managed", mediaId: "stage-img" },
      alt: "Flow stage illustration",
      accessibleName: "Flow stage figure",
    });
    if (!withImage.ok) throw new Error("Expected valid stage image scene.");

    const card1 = requirePresent(
      withImage.value.objects.find(
        (obj): obj is PortableSceneContentObjectV1 =>
          obj.kind === "content" && obj.initialVisibility === "hidden",
      ),
    );
    const pin1 = requirePresent(
      withImage.value.objects.find(
        (obj): obj is PortableSceneHotspotObjectV1 => obj.kind === "hotspot",
      ),
    );

    const fixture = mountAuthoringFixture({
      scene: withImage.value,
      containerWidthPx: 860,
      scrollContainerHeightPx: 540,
      spacerHeightPx: 460,
    });

    await waitForCondition(
      () => fixture.host.querySelector(`[data-scene-stage-object="${card1.id}"]`) !== null,
    );

    // Scroll Flow container down so stage is scrolled into view
    requirePresent(fixture.scrollWrapper).scrollTop = 440;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(requirePresent(fixture.scrollWrapper).scrollTop).toBeGreaterThanOrEqual(400);

    const stageEl = requirePresent(
      fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const cardEl = requirePresent(
      fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${card1.id}"]`),
    );
    const stageRect = stageEl.getBoundingClientRect();
    const scaleX = stageRect.width / starter.stage.width;
    const scaleY = stageRect.height / starter.stage.height;

    // 1. Pointer drag inside scrolled Flow container
    const startBounds = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    const cardRect = cardEl.getBoundingClientRect();
    const cx = cardRect.left + cardRect.width / 2;
    const cy = cardRect.top + cardRect.height / 2;

    dispatchPointer(cardEl, "pointerdown", { clientX: cx, clientY: cy }, 21);
    dispatchPointer(
      document,
      "pointermove",
      { clientX: cx + 50 * scaleX, clientY: cy - 20 * scaleY },
      21,
    );
    dispatchPointer(
      document,
      "pointerup",
      { clientX: cx + 50 * scaleX, clientY: cy - 20 * scaleY },
      21,
    );
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x !== startBounds.x,
    );
    const afterScrolledDrag = requirePresent(
      getSceneObjectBounds(
        requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
      ),
    );
    expect(afterScrolledDrag.x).toBeCloseTo(startBounds.x + 50, 0);
    expect(afterScrolledDrag.y).toBeCloseTo(startBounds.y - 20, 0);

    // 2. Keyboard grab -> multi-step local draft -> Escape cancels with zero doc mutation & preserves focus
    cardEl.focus();
    await userEvent.keyboard(" "); // already selected -> enters keyboard move grab mode
    await waitForCondition(() => cardEl.dataset["keyboardMode"] === "move");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowDown}");
    // Still local draft: editor document must not have changed yet!
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBe(afterScrolledDrag.x);

    await userEvent.keyboard("{Escape}");
    await waitForCondition(() => cardEl.dataset["keyboardMode"] === undefined);
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).x,
    ).toBe(afterScrolledDrag.x);
    expect(document.activeElement).toBe(cardEl);

    // 3. Keyboard grab -> multi-step move -> Enter commits ALL steps as ONE undo step
    await userEvent.keyboard(" ");
    await waitForCondition(() => cardEl.dataset["keyboardMode"] === "move");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{Shift>}{ArrowDown}{/Shift}");
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x ===
        afterScrolledDrag.x + 16,
    );
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).y,
    ).toBe(afterScrolledDrag.y + 24);

    // Single undo reverts the entire keyboard grab move
    expect(fixture.editor.commands.undo()).toBe(true);
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).x === afterScrolledDrag.x,
    );
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).y,
    ).toBe(afterScrolledDrag.y);

    // 4. Keyboard resize grab (multi-step local draft -> Escape cancel -> Enter commit as 1 undo step) + Escape returns focus to stage object
    const resizeHandle = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${card1.id}"]`),
    );
    resizeHandle.focus();
    await userEvent.keyboard(" ");
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );
    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    // Still local draft: width unchanged
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).width,
    ).toBe(afterScrolledDrag.width);
    await userEvent.keyboard("{Escape}");
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") === null,
    );
    expect(
      requirePresent(
        getSceneObjectBounds(
          requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
        ),
      ).width,
    ).toBe(afterScrolledDrag.width);
    expect(document.activeElement).toBe(resizeHandle);

    await userEvent.keyboard("{ArrowRight}");
    await waitForCondition(
      () =>
        requirePresent(
          getSceneObjectBounds(
            requirePresent(getScene(fixture.editor).objects.find((o) => o.id === card1.id)),
          ),
        ).width ===
        afterScrolledDrag.width + 8,
    );
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(cardEl);

    // 5. Ordering boundary focus safety + inspector inline validation (no stuck global banner) + Escape/Done focus return
    const bringForwardBtn = page.getByRole("button", { name: "Bring forward" });
    await userEvent.click(bringForwardBtn);
    await waitForCondition(() => getScene(fixture.editor).objects.at(-1)?.id === card1.id);
    // Bring forward is now disabled at top layer -> focus must have moved to Send backward, NOT body!
    await waitForCondition(
      () =>
        document.activeElement !== document.body &&
        requireElement(document.activeElement, HTMLElement).getAttribute("aria-label") ===
          "Send backward",
    );

    // Invalid manual Position X -> inline error (no stuck global banner), Escape clears draft & error while keeping inspector open
    const posX = page.getByLabelText("Position X");
    await userEvent.clear(posX);
    await userEvent.type(posX, "-25");
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-field-error]") !== null,
    );
    expect(fixture.host.querySelector("[data-creative-scene-validation-error]")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-field-error]") === null,
    );
    expect(fixture.host.querySelector("[data-creative-scene-inspector]")).not.toBeNull();

    // Second Escape on clean inspector closes inspector and returns focus directly to stage object
    await userEvent.keyboard("{Escape}");
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-inspector]") === null,
    );
    await waitForCondition(() => document.activeElement === cardEl);

    // Re-open inspector and verify Done button also returns focus to stage object
    await userEvent.click(cardEl);
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-inspector]") !== null,
    );
    await userEvent.click(page.getByRole("button", { name: "Close item inspector" }));
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-inspector]") === null,
    );
    await waitForCondition(() => document.activeElement === cardEl);

    // 6. Stale target handling: select stage image, begin pointer drag, then remove it via undo/toolbar -> draft & selection clear cleanly
    const stageImg = requirePresent(findCreativeSceneStageImage(getScene(fixture.editor)));
    const imgChip = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${stageImg.id}"]`),
    );
    await userEvent.click(imgChip);
    await waitForCondition(
      () =>
        fixture.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === stageImg.id,
    );
    const imgStageEl = requirePresent(
      fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${stageImg.id}"]`),
    );
    const imgRect = imgStageEl.getBoundingClientRect();
    dispatchPointer(
      imgStageEl,
      "pointerdown",
      { clientX: imgRect.left + 12, clientY: imgRect.top + 12 },
      22,
    );
    dispatchPointer(
      document,
      "pointermove",
      { clientX: imgRect.left + 32, clientY: imgRect.top + 22 },
      22,
    );
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );

    // Remove the image while drag is active -> mid-drag draft & inspector both reconcile cleanly
    await userEvent.click(page.getByRole("button", { name: "Remove image" }));
    await waitForCondition(
      () =>
        findCreativeSceneStageImage(getScene(fixture.editor)) === null &&
        fixture.host.querySelector("[data-creative-scene-inspector]") === null &&
        fixture.host.querySelector("[data-creative-scene-draft-hud]") === null,
    );

    // Select hotspot pin 1 -> confirm trigger controls stay healthy after stale image removal
    const pinEl = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${pin1.id}"]`),
    );
    await userEvent.click(pinEl);
    await waitForCondition(
      () => fixture.host.querySelector("[data-creative-scene-trigger-editor]") !== null,
    );
  });

  it("completes the full educator workflow in ScaffoldAuthoringEntry: move label, edit copy, preserve rich content, change reveal, save, preview in C3, preserve selection & stable IDs on return and reopen", async () => {
    await page.viewport(1440, 960);

    const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
    const baseStarter = createStarterCreativeScene();
    const baseContentCards = baseStarter.objects.filter(
      (obj): obj is PortableSceneContentObjectV1 => obj.kind === "content",
    );
    const richCard = requirePresent(baseContentCards[1]);
    const richCardDoc: PortableSceneRichDocumentV1 = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Rich Point 1" }] },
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
              content: [
                { type: "paragraph", content: [{ type: "text", text: "Preserved bullet" }] },
              ],
            },
          ],
        },
      ],
    };
    const starter: PortableSceneV1 = {
      ...baseStarter,
      contentNodes: baseStarter.contentNodes.map((node) =>
        node.id === richCard.contentNodeId ? { ...node, document: richCardDoc } : node,
      ),
    };
    const blockId = createEmbeddedNodeId();
    const contentCards = starter.objects.filter(
      (obj): obj is PortableSceneContentObjectV1 => obj.kind === "content",
    );
    const hotspots = starter.objects.filter(
      (obj): obj is PortableSceneHotspotObjectV1 => obj.kind === "hotspot",
    );
    const introBanner = requirePresent(contentCards[0]);
    const card2 = requirePresent(contentCards[2]);
    const pin1 = requirePresent(hotspots[0]);
    const pin1Trigger = requirePresent(
      starter.triggers.find((t) => t.when.sourceObjectId === pin1.id),
    );
    const originalIds = collectPortableSceneIds(starter);

    const initialDoc = createScaffoldDocumentContent({ mode: "page" });
    const surface = initialDoc.content?.[0]?.content?.[0];
    if (!surface) throw new Error("Expected default surface.");
    surface.content = [
      {
        type: CREATIVE_SCENE_NODE,
        attrs: { id: blockId, data: starter },
      },
    ];

    const artifact: ScaffoldAuthoringArtifact = {
      ...createScaffoldArtifact({
        id: "riz-644-acceptance",
        title: "Creative Scene Contextual Authoring",
        mode: "page",
      }),
      content: initialDoc,
    };

    const saved: { artifact?: ScaffoldAuthoringArtifact } = {};
    const saveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      saved.artifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: "rev-2" });
    });

    const services: ScaffoldAuthoringEntryHostServices = {
      artifactCreation: {
        createArtifactMetadata: vi.fn(async () => ({ id: "unused-id" })),
      },
      artifactPersistence: { saveArtifact },
      learnerPublication: {
        getStatus: vi.fn(async () =>
          learnerPublicationStatusSucceeded({
            currentArtifactRevision: "rev-1",
            publishedArtifactRevision: null,
            publishedAt: null,
          }),
        ),
        publish: vi.fn(async (payload) =>
          learnerPublishSucceeded({
            currentArtifactRevision: payload.sourceArtifactRevision,
            publishedArtifactRevision: payload.sourceArtifactRevision,
            publishedAt: "2026-12-27T13:30:00.000Z",
          }),
        ),
      },
      media: createTestMediaPort(),
    };

    const host = document.createElement("div");
    host.style.cssText = "width: 1400px; height: 920px;";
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
              Save scene artifact
            </button>
          ),
        })}
      />,
    );

    await waitForCondition(
      () => host.querySelector(`[data-scene-stage-object="${introBanner.id}"]`) !== null,
    );

    // 1. Select banner label on stage -> move via keyboard + edit copy in contextual inspector
    const bannerEl = requirePresent(
      host.querySelector<HTMLElement>(`[data-scene-stage-object="${introBanner.id}"]`),
    );
    await userEvent.click(bannerEl);
    await waitForCondition(
      () =>
        host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === introBanner.id,
    );
    bannerEl.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}"); // +24px X

    const copyInput = page.getByLabelText("Selected copy");
    await userEvent.clear(copyInput);
    await userEvent.type(copyInput, "Updated educator guidance for this interactive diagram.");
    await userEvent.keyboard("{Enter}");

    // 2. Select Pin 1 -> change reveal target to Card 2 & reveal action to Toggle
    const pin1El = requirePresent(
      host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${pin1.id}"]`),
    );
    await userEvent.click(pin1El);
    await waitForCondition(
      () =>
        host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === pin1.id,
    );

    await userEvent.selectOptions(page.getByLabelText("Reveal target"), card2.id);
    await userEvent.selectOptions(page.getByLabelText("Reveal action"), "toggle");

    // 3. Save canonical artifact
    await userEvent.click(page.getByRole("button", { name: "Save scene artifact" }));
    await waitForCondition(() => saved.artifact !== undefined);

    const savedSceneNode = findJsonNode(
      requirePresent(saved.artifact).content,
      (candidate) => candidate.type === CREATIVE_SCENE_NODE,
    );
    expect(savedSceneNode?.attrs?.["id"]).toBe(blockId);
    const savedScene = requireScene(savedSceneNode?.attrs?.["data"]);
    const savedIds = collectPortableSceneIds(savedScene);
    expect([...savedIds.allIds].sort()).toEqual([...originalIds.allIds].sort());
    expect(savedScene.contentNodes.find((n) => n.id === richCard.contentNodeId)?.document).toEqual(
      richCardDoc,
    );

    const savedBannerBounds = requirePresent(
      getSceneObjectBounds(requirePresent(savedScene.objects.find((o) => o.id === introBanner.id))),
    );
    expect(savedBannerBounds.x).toBe(introBanner.bounds.x + 24);

    const savedTriggerSummary = inspectCreativeSceneTriggerReveal(
      requirePresent(savedScene.triggers.find((t) => t.id === pin1Trigger.id)),
    );
    expect(savedTriggerSummary.revealTargetId).toBe(card2.id);
    expect(savedTriggerSummary.revealMode).toBe("toggle");

    // 4. Switch to Preview -> single C3 PortableSceneRenderer shows moved label, edited copy, and changed reveal!
    await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
    await waitForCondition(
      () =>
        host.querySelector('[data-creative-scene-runtime="ready"]') !== null &&
        host.textContent?.includes("Updated educator guidance for this interactive diagram."),
    );
    expect(host.querySelectorAll("[data-scene-renderer]")).toHaveLength(1);
    expect(host.querySelector("[data-creative-scene-authoring]")).toBeNull();

    // Activate Pin 1 in Preview -> reveals Card 2 ("Second interactive detail") and toggles it hidden on second click!
    const previewPin1 = requirePresent(
      host.querySelector<HTMLButtonElement>(`button[data-scene-object-id="${pin1.id}"]`),
    );
    await userEvent.click(previewPin1);
    await waitForCondition(() => host.textContent?.includes("Second interactive detail"));

    await userEvent.click(previewPin1);
    await waitForCondition(() => !host.textContent?.includes("Second interactive detail"));

    // 5. Return to Authoring -> selection of Pin 1 & trigger preserved seamlessly!
    const exitPreviewBtn = requirePresent(
      [...host.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        /back to edit|switch to edit|exit preview|edit/i.test(
          btn.getAttribute("aria-label") ?? btn.textContent ?? "",
        ),
      ),
    );
    await userEvent.click(exitPreviewBtn);
    await waitForCondition(
      () =>
        host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
          "selectedObjectId"
        ] === pin1.id,
    );

    // 6. Reopen saved document cleanly via establishment -> preserves every stable ID, rich content, & edit verbatim
    const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
    const envState = getCourseDocumentAuthoringEnvironmentState(env);
    const canonicalCheck = canonicalizeAuthoringDocument({
      workingDocument: requirePresent(saved.artifact).content,
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    expect(canonicalCheck.status).toBe("ready");
    if (canonicalCheck.status !== "ready") throw new Error("Expected ready canonical save.");
    const reopened = establishAuthoringDocument({
      canonicalDocument: canonicalCheck.canonicalDocument,
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") throw new Error("Expected supported reopen.");
    const reopenedSceneNode = findJsonNode(
      reopened.workingDocument,
      (candidate) => candidate.type === CREATIVE_SCENE_NODE,
    );
    expect(reopenedSceneNode?.attrs?.["id"]).toBe(blockId);
    expect(reopenedSceneNode?.attrs?.["data"]).toEqual(savedScene);
  });

  it("fits narrow 320px width with inspector open without overflow, respects dark/light tokens, and disables transitions under reduced motion", async () => {
    await page.viewport(420, 960);

    const starter = createStarterCreativeScene();
    const pin1 = requirePresent(
      starter.objects.find((obj): obj is PortableSceneHotspotObjectV1 => obj.kind === "hotspot"),
    );

    const narrow = mountAuthoringFixture({
      scene: starter,
      appearance: "dark",
      containerWidthPx: 320,
    });

    await waitForCondition(
      () => narrow.host.querySelector(`[data-scene-stage-object="${pin1.id}"]`) !== null,
    );

    await userEvent.click(
      requirePresent(
        narrow.host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${pin1.id}"]`),
      ),
    );
    await waitForCondition(
      () => narrow.host.querySelector("[data-creative-scene-inspector]") !== null,
    );

    const rootEl = requirePresent(narrow.host.querySelector<HTMLElement>(".sc-app-creative-scene"));
    const rootRect = rootEl.getBoundingClientRect();
    expect(rootRect.width).toBeLessThanOrEqual(320 + 1);
    expect(rootEl.scrollWidth).toBeLessThanOrEqual(rootEl.clientWidth + 1);

    for (const el of rootEl.querySelectorAll<HTMLElement>(
      ".sc-app-creative-scene__inspector, .sc-app-creative-scene__input, .sc-app-creative-scene__select, .sc-app-creative-scene__action, .sc-app-creative-scene__object-chip",
    )) {
      const rect = el.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.right).toBeLessThanOrEqual(rootRect.right + 1);
    }

    // Dark inspector uses dark surface & primary tokens (no hardcoded white leaks)
    const inspectorEl = requirePresent(
      narrow.host.querySelector<HTMLElement>("[data-creative-scene-inspector]"),
    );
    const selectEl = requirePresent(
      narrow.host.querySelector<HTMLSelectElement>(".sc-app-creative-scene__select"),
    );
    expect(getComputedStyle(inspectorEl).backgroundColor).toBe("rgb(9, 9, 11)");
    expect(getComputedStyle(selectEl).backgroundColor).toBe("rgb(24, 24, 27)");
    expect(getComputedStyle(selectEl).color).toBe("rgb(250, 250, 250)");

    // Verify narrow draft HUD clamps cleanly inside the 320px stage without clipping/overflow
    const pinStageEl = requirePresent(
      narrow.host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${pin1.id}"]`),
    );
    pinStageEl.focus();
    await userEvent.keyboard(" ");
    await waitForCondition(
      () => narrow.host.querySelector("[data-creative-scene-draft-hud]") !== null,
    );
    const narrowStageRect = requirePresent(
      narrow.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    ).getBoundingClientRect();
    const narrowHudRect = requirePresent(
      narrow.host.querySelector<HTMLElement>("[data-creative-scene-draft-hud]"),
    ).getBoundingClientRect();
    expect(narrowHudRect.right).toBeLessThanOrEqual(narrowStageRect.right + 1);
    expect(narrowHudRect.left).toBeGreaterThanOrEqual(narrowStageRect.left - 1);
    expect(rootEl.scrollWidth).toBeLessThanOrEqual(rootEl.clientWidth + 1);
    await userEvent.keyboard("{Escape}");

    // Verify reduced-motion CSS rule is present and active when media matches
    const styleSheetsText = [...document.styleSheets]
      .flatMap((sheet) => {
        try {
          return [...sheet.cssRules].map((rule) => rule.cssText);
        } catch {
          return [];
        }
      })
      .join("\n");
    expect(styleSheetsText).toMatch(/prefers-reduced-motion:\s*reduce/);
  });

  it("renders actual rectangle and polygon hotspot bounds in Chromium matching stage geometry", async () => {
    await page.viewport(1280, 900);

    const starter = createStarterCreativeScene();
    const rectId = createEmbeddedDataId();
    const polyId = createEmbeddedDataId();
    const rectHotspot: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: rectId,
      accessibleName: "Chloroplast region",
      geometry: { kind: "rect", bounds: { x: 100, y: 120, width: 240, height: 108 } },
      visualStyle: "highlight",
      tone: "info",
      badgeText: "R",
      initialVisibility: "visible",
    };
    const polyHotspot: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: polyId,
      accessibleName: "Mitochondrion polygon",
      geometry: {
        kind: "polygon",
        points: [
          { x: 480, y: 162 },
          { x: 672, y: 162 },
          { x: 576, y: 270 },
        ],
      },
      visualStyle: "hit-area",
      tone: "accent",
      badgeText: "P",
      initialVisibility: "visible",
    };
    const validated = validatePortableScene({
      ...starter,
      objects: [...starter.objects, rectHotspot, polyHotspot],
      readingOrder: [...starter.readingOrder, rectId, polyId],
    });
    if (!validated.ok) throw new Error("Expected valid rect/polygon hotspot fixture.");

    const fixture = mountAuthoringFixture({
      scene: validated.value,
      containerWidthPx: 960,
    });

    await waitForCondition(
      () =>
        fixture.host.querySelector(`[data-scene-stage-object="${rectId}"]`) !== null &&
        fixture.host.querySelector(`[data-scene-stage-object="${polyId}"]`) !== null,
    );

    const stageEl = requirePresent(
      fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
    );
    const scaleX = stageEl.clientWidth / validated.value.stage.width;
    const scaleY = stageEl.clientHeight / validated.value.stage.height;

    const rectEl = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${rectId}"]`),
    );
    const rectBox = rectEl.getBoundingClientRect();
    expect(rectBox.width).toBeCloseTo(240 * scaleX, 0);
    expect(rectBox.height).toBeCloseTo(108 * scaleY, 0);

    const polyEl = requirePresent(
      fixture.host.querySelector<HTMLButtonElement>(`[data-scene-stage-object="${polyId}"]`),
    );
    const polyBox = polyEl.getBoundingClientRect();
    expect(polyBox.width).toBeCloseTo(192 * scaleX, 0);
    expect(polyBox.height).toBeCloseTo(108 * scaleY, 0);
    expect(polyEl.querySelector("svg polygon")?.getAttribute("points")).toBe("0,0 100,0 50,100");
  });

  it("keeps move and >=24px resize targets reachable without overflowing above objects or hitting siblings across narrow 320px, scaled 0.5x slides, and desktop", async () => {
    const starter = createStarterCreativeScene();
    const smallImgId = createEmbeddedDataId();
    const smallLabelId = createEmbeddedDataId();
    const smallLabelContentId = createEmbeddedNodeId();
    const smallRectId = createEmbeddedDataId();
    const smallPolyId = createEmbeddedDataId();
    const edgeLabelId = createEmbeddedDataId();
    const edgeLabelContentId = createEmbeddedNodeId();
    const adjacentSiblingId = createEmbeddedDataId();
    const adjacentSiblingContentId = createEmbeddedNodeId();
    const pinHotspotId = createEmbeddedDataId();
    const lowerCardId = createEmbeddedDataId();
    const lowerCardContentId = createEmbeddedNodeId();
    const upperCardId = createEmbeddedDataId();
    const upperCardContentId = createEmbeddedNodeId();

    const smallImage: PortableSceneImageMediaObjectV1 = {
      kind: "media",
      mediaType: "image",
      id: smallImgId,
      source: { mode: "managed", mediaId: "stage-img" },
      bounds: { x: 80, y: 120, width: 80, height: 48 },
      fit: "contain",
      decorative: false,
      accessibleName: "Small icon inset",
      alt: "Small icon alt",
      initialVisibility: "visible",
    };
    const smallLabel: PortableSceneContentObjectV1 = {
      kind: "content",
      id: smallLabelId,
      contentNodeId: smallLabelContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 240, y: 120, width: 100, height: 44 },
      accessibleName: "Small label",
      initialVisibility: "visible",
    };
    // Adjacent sibling immediately to the right of smallLabel to detect accidental sibling hits
    const adjacentSibling: PortableSceneContentObjectV1 = {
      kind: "content",
      id: adjacentSiblingId,
      contentNodeId: adjacentSiblingContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 356, y: 120, width: 100, height: 44 },
      accessibleName: "Adjacent right sibling",
      initialVisibility: "visible",
    };
    const smallRect: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: smallRectId,
      accessibleName: "Small 100x60 rect",
      geometry: { kind: "rect", bounds: { x: 100, y: 260, width: 100, height: 60 } },
      visualStyle: "highlight",
      tone: "info",
      badgeText: "R",
      initialVisibility: "visible",
    };
    const smallPoly: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: smallPolyId,
      accessibleName: "Small 100x60 poly",
      geometry: {
        kind: "polygon",
        points: [
          { x: 300, y: 260 },
          { x: 400, y: 260 },
          { x: 350, y: 320 },
        ],
      },
      visualStyle: "hit-area",
      tone: "accent",
      badgeText: "P",
      initialVisibility: "visible",
    };
    const pinHotspot: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: pinHotspotId,
      accessibleName: "Edge pin hotspot",
      geometry: { kind: "ellipse", cx: 920, cy: 120, rx: 16, ry: 16 },
      visualStyle: "pin",
      tone: "accent",
      badgeText: "1",
      initialVisibility: "visible",
    };
    // Small object flush with the bottom-right corner of the stage
    const edgeLabel: PortableSceneContentObjectV1 = {
      kind: "content",
      id: edgeLabelId,
      contentNodeId: edgeLabelContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 860, y: 480, width: 100, height: 60 },
      accessibleName: "Bottom-right edge label",
      initialVisibility: "visible",
    };
    // Overlapping cards: lowerCard's bottom-right corner sits under higher-layer upperCard
    const lowerCard: PortableSceneContentObjectV1 = {
      kind: "content",
      id: lowerCardId,
      contentNodeId: lowerCardContentId,
      presentation: "card",
      tone: "neutral",
      bounds: { x: 480, y: 220, width: 220, height: 150 },
      accessibleName: "Lower overlap card",
      initialVisibility: "visible",
    };
    const upperCard: PortableSceneContentObjectV1 = {
      kind: "content",
      id: upperCardId,
      contentNodeId: upperCardContentId,
      presentation: "card",
      tone: "info",
      bounds: { x: 640, y: 200, width: 200, height: 180 },
      accessibleName: "Upper overlap card",
      initialVisibility: "visible",
    };

    const validated = validatePortableScene({
      ...starter,
      contentNodes: [
        {
          id: smallLabelContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Tag" }] }],
          },
        },
        {
          id: adjacentSiblingContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Sib" }] }],
          },
        },
        {
          id: edgeLabelContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Edge" }] }],
          },
        },
        {
          id: lowerCardContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Lower" }] }],
          },
        },
        {
          id: upperCardContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Upper" }] }],
          },
        },
      ],
      objects: [
        smallImage,
        smallLabel,
        adjacentSibling,
        smallRect,
        smallPoly,
        pinHotspot,
        lowerCard,
        upperCard,
        edgeLabel,
      ],
      readingOrder: [
        smallImgId,
        smallLabelId,
        adjacentSiblingId,
        smallRectId,
        smallPolyId,
        pinHotspotId,
        lowerCardId,
        upperCardId,
        edgeLabelId,
      ],
      triggers: [],
      completion: { rule: { kind: "none" } },
    });
    if (!validated.ok) {
      throw new Error(
        `Expected valid small-object hit-test scene: ${JSON.stringify(validated.diagnostics)}`,
      );
    }

    const modes: ReadonlyArray<{
      readonly name: string;
      readonly viewport: readonly [number, number];
      readonly containerWidthPx: number;
      readonly scale?: number;
    }> = [
      { name: "desktop", viewport: [1280, 900], containerWidthPx: 960 },
      { name: "scaled-0.5x", viewport: [1280, 900], containerWidthPx: 960, scale: 0.5 },
      { name: "narrow-320px", viewport: [420, 900], containerWidthPx: 320 },
    ];

    const targetIds = [
      { id: smallImgId, label: "smallImage", isBottomEdge: false, checkSibling: false },
      { id: smallLabelId, label: "smallLabel", isBottomEdge: false, checkSibling: true },
      { id: smallRectId, label: "smallRect-100x60", isBottomEdge: false, checkSibling: false },
      { id: smallPolyId, label: "smallPoly-100x60", isBottomEdge: false, checkSibling: false },
      { id: pinHotspotId, label: "edgePinHotspot", isBottomEdge: false, checkSibling: false },
      { id: edgeLabelId, label: "edgeLabel-bottom-right", isBottomEdge: true, checkSibling: false },
    ] as const;

    for (const mode of modes) {
      await page.viewport(mode.viewport[0], mode.viewport[1]);
      const fixture = mountAuthoringFixture({
        scene: validated.value,
        containerWidthPx: mode.containerWidthPx,
        ...(mode.scale !== undefined ? { scale: mode.scale } : {}),
      });

      await waitForCondition(
        () => fixture.host.querySelector(`[data-scene-stage-object="${edgeLabelId}"]`) !== null,
      );
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const stageEl = requirePresent(
        fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
      );
      stageEl.scrollIntoView({ block: "center", inline: "center" });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      for (const item of targetIds) {
        const chip = requirePresent(
          fixture.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${item.id}"]`),
        );
        chip.click();
        await waitForCondition(
          () => fixture.host.querySelector(`[data-scene-resize-handle="${item.id}"]`) !== null,
        );
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        stageEl.scrollIntoView({ block: "center", inline: "center" });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

        const stageRect = stageEl.getBoundingClientRect();
        const objEl = requirePresent(
          fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${item.id}"]`),
        );
        const handleEl = requirePresent(
          fixture.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${item.id}"]`),
        );

        // Accessible sibling button (never nested inside interactive stage object) and direct keyboard Tab order
        expect(objEl.contains(handleEl), `${mode.name}/${item.label} sibling`).toBe(false);
        objEl.focus();
        await userEvent.tab();
        expect(document.activeElement, `${mode.name}/${item.label} Tab order`).toBe(handleEl);

        const objRect = objEl.getBoundingClientRect();
        const handleRect = handleEl.getBoundingClientRect();

        // Effective visual resize target >= 24 CSS px even at 0.5x!
        expect(handleRect.width, `${mode.name}/${item.label} handle width`).toBeGreaterThanOrEqual(
          23.9,
        );
        expect(
          handleRect.height,
          `${mode.name}/${item.label} handle height`,
        ).toBeGreaterThanOrEqual(23.9);

        // Handle stays strictly inside stage bounds (no stage clipping or overflow)
        expect(
          handleRect.left,
          `${mode.name}/${item.label} handle inside stage left`,
        ).toBeGreaterThanOrEqual(stageRect.left - 1.5);
        expect(
          handleRect.right,
          `${mode.name}/${item.label} handle inside stage right`,
        ).toBeLessThanOrEqual(stageRect.right + 1.5);
        expect(
          handleRect.top,
          `${mode.name}/${item.label} handle inside stage top`,
        ).toBeGreaterThanOrEqual(stageRect.top - 1.5);
        expect(
          handleRect.bottom,
          `${mode.name}/${item.label} handle inside stage bottom`,
        ).toBeLessThanOrEqual(stageRect.bottom + 1.5);

        // Must NOT overflow above the object when not pinned against the bottom edge of the stage
        if (!item.isBottomEdge) {
          expect(
            handleRect.top,
            `${mode.name}/${item.label} no overflow above`,
          ).toBeGreaterThanOrEqual(objRect.top - 1.5);
        }

        // Actual hit-testing: object center hits move target (NOT swallowed by resize handle!)
        const objCenterHit = document.elementFromPoint(
          objRect.left + objRect.width / 2,
          objRect.top + objRect.height / 2,
        );
        expect(
          objCenterHit === objEl || (objCenterHit !== null && objEl.contains(objCenterHit)),
          `${mode.name}/${item.label} move center hit (got ${objCenterHit?.className})`,
        ).toBe(true);

        // Actual hit-testing: resize handle center hits handleEl
        const handleCenterHit = document.elementFromPoint(
          handleRect.left + handleRect.width / 2,
          handleRect.top + handleRect.height / 2,
        );
        expect(handleCenterHit, `${mode.name}/${item.label} resize handle center hit`).toBe(
          handleEl,
        );

        // Adjacent sibling's move target must remain unobstructed (no accidental sibling hits!)
        if (item.checkSibling) {
          const sibEl = requirePresent(
            fixture.host.querySelector<HTMLElement>(
              `[data-scene-stage-object="${adjacentSiblingId}"]`,
            ),
          );
          const sibRect = sibEl.getBoundingClientRect();
          const sibHit = document.elementFromPoint(
            sibRect.left + sibRect.width / 2,
            sibRect.top + sibRect.height / 2,
          );
          expect(
            sibHit === sibEl || (sibHit !== null && sibEl.contains(sibHit)),
            `${mode.name}/${item.label} adjacent sibling unobstructed`,
          ).toBe(true);
        }
      }

      // Overlapping cards: lower-layer card resize handle stays hittable above higher-layer upperCard
      // while preserving authored paint order and unobstructed lower-card move target!
      const lowerChip = requirePresent(
        fixture.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${lowerCardId}"]`),
      );
      lowerChip.click();
      await waitForCondition(
        () => fixture.host.querySelector(`[data-scene-resize-handle="${lowerCardId}"]`) !== null,
      );
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      stageEl.scrollIntoView({ block: "center", inline: "center" });
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const lowerEl = requirePresent(
        fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${lowerCardId}"]`),
      );
      const upperEl = requirePresent(
        fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${upperCardId}"]`),
      );
      const lowerHandleEl = requirePresent(
        fixture.host.querySelector<HTMLButtonElement>(
          `[data-scene-resize-handle="${lowerCardId}"]`,
        ),
      );
      const lowerRect = lowerEl.getBoundingClientRect();
      const upperRect = upperEl.getBoundingClientRect();
      const lowerHandleRect = lowerHandleEl.getBoundingClientRect();

      expect(lowerHandleRect.width, `${mode.name}/lowerCard handle width`).toBeGreaterThanOrEqual(
        23.9,
      );
      expect(lowerHandleRect.height, `${mode.name}/lowerCard handle height`).toBeGreaterThanOrEqual(
        23.9,
      );
      expect(lowerEl.contains(lowerHandleEl)).toBe(false);

      // Uncovered left portion of lowerCard hits lowerCard (move reachable)
      const lowerMoveHit = document.elementFromPoint(
        lowerRect.left + (upperRect.left - lowerRect.left) / 2,
        lowerRect.top + lowerRect.height / 2,
      );
      expect(
        lowerMoveHit === lowerEl || (lowerMoveHit !== null && lowerEl.contains(lowerMoveHit)),
        `${mode.name}/lowerCard move target reachable`,
      ).toBe(true);

      // Overlap zone near top of lowerCard hits upperCard (authored paint order preserved)
      const overlapHit = document.elementFromPoint(
        (Math.max(lowerRect.left, upperRect.left) + Math.min(lowerRect.right, upperRect.right)) / 2,
        lowerRect.top + 4,
      );
      expect(
        overlapHit === upperEl || (overlapHit !== null && upperEl.contains(overlapHit)),
        `${mode.name}/overlap authored paint order`,
      ).toBe(true);

      // Lower-card resize handle sits above upperCard and is directly hittable
      const lowerHandleHit = document.elementFromPoint(
        lowerHandleRect.left + lowerHandleRect.width / 2,
        lowerHandleRect.top + lowerHandleRect.height / 2,
      );
      expect(lowerHandleHit, `${mode.name}/lowerCard resize handle stacked above upperCard`).toBe(
        lowerHandleEl,
      );

      // Clean up between modes
      for (const root of roots.splice(0)) root.unmount();
      for (const editor of editors.splice(0)) editor.destroy();
      for (const host of hosts.splice(0)) host.remove();
    }
  });

  it("rebinds stage observers on invalid->valid default 960x540 recovery and keeps selected small items hittable across live 1->0.5->0.85 transforms and 960->320 width changes without remounts or writes", async () => {
    await page.viewport(1280, 960);

    const starter = createStarterCreativeScene();
    expect(starter.stage).toEqual({ width: 960, height: 540 });

    const smallImgId = createEmbeddedDataId();
    const smallLabelId = createEmbeddedDataId();
    const smallLabelContentId = createEmbeddedNodeId();
    const adjacentSiblingId = createEmbeddedDataId();
    const adjacentSiblingContentId = createEmbeddedNodeId();
    const smallRectId = createEmbeddedDataId();
    const smallPolyId = createEmbeddedDataId();
    const pinHotspotId = createEmbeddedDataId();
    const edgeLabelId = createEmbeddedDataId();
    const edgeLabelContentId = createEmbeddedNodeId();

    const smallImage: PortableSceneImageMediaObjectV1 = {
      kind: "media",
      mediaType: "image",
      id: smallImgId,
      source: { mode: "managed", mediaId: "stage-img" },
      bounds: { x: 80, y: 120, width: 80, height: 48 },
      fit: "contain",
      decorative: false,
      accessibleName: "Small icon inset",
      alt: "Small icon alt",
      initialVisibility: "visible",
    };
    const smallLabel: PortableSceneContentObjectV1 = {
      kind: "content",
      id: smallLabelId,
      contentNodeId: smallLabelContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 240, y: 120, width: 100, height: 44 },
      accessibleName: "Small label",
      initialVisibility: "visible",
    };
    const adjacentSibling: PortableSceneContentObjectV1 = {
      kind: "content",
      id: adjacentSiblingId,
      contentNodeId: adjacentSiblingContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 356, y: 120, width: 100, height: 44 },
      accessibleName: "Adjacent right sibling",
      initialVisibility: "visible",
    };
    const smallRect: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: smallRectId,
      accessibleName: "Small 100x60 rect",
      geometry: { kind: "rect", bounds: { x: 100, y: 260, width: 100, height: 60 } },
      visualStyle: "highlight",
      tone: "info",
      badgeText: "R",
      initialVisibility: "visible",
    };
    const smallPoly: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: smallPolyId,
      accessibleName: "Small 100x60 poly",
      geometry: {
        kind: "polygon",
        points: [
          { x: 300, y: 260 },
          { x: 400, y: 260 },
          { x: 350, y: 320 },
        ],
      },
      visualStyle: "hit-area",
      tone: "accent",
      badgeText: "P",
      initialVisibility: "visible",
    };
    const pinHotspot: PortableSceneHotspotObjectV1 = {
      kind: "hotspot",
      id: pinHotspotId,
      accessibleName: "Edge pin hotspot",
      geometry: { kind: "ellipse", cx: 920, cy: 120, rx: 16, ry: 16 },
      visualStyle: "pin",
      tone: "accent",
      badgeText: "1",
      initialVisibility: "visible",
    };
    const edgeLabel: PortableSceneContentObjectV1 = {
      kind: "content",
      id: edgeLabelId,
      contentNodeId: edgeLabelContentId,
      presentation: "label",
      tone: "neutral",
      bounds: { x: 860, y: 480, width: 100, height: 60 },
      accessibleName: "Bottom-right edge label",
      initialVisibility: "visible",
    };

    const validated = validatePortableScene({
      ...starter,
      stage: { width: 960, height: 540 },
      contentNodes: [
        {
          id: smallLabelContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Tag" }] }],
          },
        },
        {
          id: adjacentSiblingContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Sib" }] }],
          },
        },
        {
          id: edgeLabelContentId,
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Edge" }] }],
          },
        },
      ],
      objects: [
        smallImage,
        smallLabel,
        adjacentSibling,
        smallRect,
        smallPoly,
        pinHotspot,
        edgeLabel,
      ],
      readingOrder: [
        smallImgId,
        smallLabelId,
        adjacentSiblingId,
        smallRectId,
        smallPolyId,
        pinHotspotId,
        edgeLabelId,
      ],
      triggers: [],
      completion: { rule: { kind: "none" } },
    });
    if (!validated.ok) {
      throw new Error(
        `Expected valid 960x540 recovery scene: ${JSON.stringify(validated.diagnostics)}`,
      );
    }

    const dynamicScaleStyle = document.createElement("style");
    dynamicScaleStyle.textContent =
      ".sc-test-dynamic-scale-085 { transform: scale(0.85) !important; transform-origin: top left !important; }";
    document.head.append(dynamicScaleStyle);

    try {
      // 1. Mount initially INVALID so no stage element exists on initial mount.
      const fixture = mountAuthoringFixture({
        scene: validated.value,
        initialRawData: { broken: true },
        containerWidthPx: 960,
        scale: 1,
      });

      await waitForCondition(
        () => fixture.host.querySelector('[data-creative-scene-authoring="invalid"]') !== null,
      );
      expect(fixture.host.querySelector("[data-creative-scene-authoring-stage]")).toBeNull();

      // 2. Recover in place (no remount) to a valid default 960x540 scene.
      fixture.setSceneData(validated.value);
      await waitForCondition(
        () =>
          fixture.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
          fixture.host.querySelector("[data-creative-scene-authoring-stage]") !== null &&
          fixture.host.querySelector(`[data-scene-stage-object="${edgeLabelId}"]`) !== null,
      );

      const stageEl = requirePresent(
        fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
      );
      const scaledWrapper = requirePresent(fixture.getScaledWrapper());
      expect(scaledWrapper).not.toBeNull();
      await waitForCondition(() => stageEl.clientWidth > 800);

      const baselineSceneJson = JSON.stringify(getScene(fixture.editor));
      let docChangedWrites = 0;
      const trackWrites = ({ transaction }: { transaction: { docChanged: boolean } }) => {
        if (transaction.docChanged) docChangedWrites += 1;
      };
      fixture.editor.on("transaction", trackWrites);

      const targetItems = [
        { id: smallImgId, label: "smallImage", isBottomEdge: false, checkSibling: false },
        { id: smallLabelId, label: "smallLabel", isBottomEdge: false, checkSibling: true },
        { id: smallRectId, label: "smallRect-100x60", isBottomEdge: false, checkSibling: false },
        { id: smallPolyId, label: "smallPoly-100x60", isBottomEdge: false, checkSibling: false },
        { id: pinHotspotId, label: "edgePinHotspot", isBottomEdge: false, checkSibling: false },
        {
          id: edgeLabelId,
          label: "edgeLabel-bottom-right",
          isBottomEdge: true,
          checkSibling: false,
        },
      ] as const;

      const assertSelectedItemGeometry = async (
        item: (typeof targetItems)[number],
        expectedStageEl: HTMLElement,
        expectedObjEl: HTMLElement,
        phase: string,
      ) => {
        expectedStageEl.scrollIntoView({ block: "center", inline: "center" });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

        // No remounts; selection preserved
        expect(
          fixture.host.querySelector("[data-creative-scene-authoring-stage]"),
          `${phase}/${item.label} same mounted stage`,
        ).toBe(expectedStageEl);
        expect(
          fixture.host.querySelector(`[data-scene-stage-object="${item.id}"]`),
          `${phase}/${item.label} same mounted object`,
        ).toBe(expectedObjEl);
        expect(expectedObjEl.dataset["selected"], `${phase}/${item.label} remains selected`).toBe(
          "true",
        );
        expect(
          fixture.host.querySelector<HTMLElement>("[data-creative-scene-inspector]")?.dataset[
            "selectedObjectId"
          ],
          `${phase}/${item.label} inspector tracks selection`,
        ).toBe(item.id);

        const handleEl = requirePresent(
          fixture.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${item.id}"]`),
        );
        expect(handleEl, `${phase}/${item.label} resize handle present`).not.toBeNull();
        expect(expectedObjEl.contains(handleEl), `${phase}/${item.label} sibling handle`).toBe(
          false,
        );

        const stageRect = expectedStageEl.getBoundingClientRect();
        const objRect = expectedObjEl.getBoundingClientRect();
        const handleRect = handleEl.getBoundingClientRect();

        // Handle recomputes >= 24 CSS px inside stage
        expect(
          handleRect.width,
          `${phase}/${item.label} handle width >= 24px`,
        ).toBeGreaterThanOrEqual(24);
        expect(
          handleRect.height,
          `${phase}/${item.label} handle height >= 24px`,
        ).toBeGreaterThanOrEqual(24);
        expect(
          handleRect.left,
          `${phase}/${item.label} handle inside stage left`,
        ).toBeGreaterThanOrEqual(stageRect.left - 1.5);
        expect(
          handleRect.right,
          `${phase}/${item.label} handle inside stage right`,
        ).toBeLessThanOrEqual(stageRect.right + 1.5);
        expect(
          handleRect.top,
          `${phase}/${item.label} handle inside stage top`,
        ).toBeGreaterThanOrEqual(stageRect.top - 1.5);
        expect(
          handleRect.bottom,
          `${phase}/${item.label} handle inside stage bottom`,
        ).toBeLessThanOrEqual(stageRect.bottom + 1.5);

        // Edge safety: no overflow above non-bottom-edge items
        if (!item.isBottomEdge) {
          expect(
            handleRect.top,
            `${phase}/${item.label} no overflow above object`,
          ).toBeGreaterThanOrEqual(objRect.top - 1.5);
        }

        // Move center and resize handle both hittable via elementFromPoint
        const objCenterHit = document.elementFromPoint(
          objRect.left + objRect.width / 2,
          objRect.top + objRect.height / 2,
        );
        expect(
          objCenterHit === expectedObjEl ||
            (objCenterHit !== null && expectedObjEl.contains(objCenterHit)),
          `${phase}/${item.label} move center hittable (got ${objCenterHit?.className})`,
        ).toBe(true);

        const handleCenterHit = document.elementFromPoint(
          handleRect.left + handleRect.width / 2,
          handleRect.top + handleRect.height / 2,
        );
        expect(handleCenterHit, `${phase}/${item.label} resize handle center hittable`).toBe(
          handleEl,
        );

        // Sibling safety: adjacent sibling move center stays unobstructed
        if (item.checkSibling) {
          const sibEl = requirePresent(
            fixture.host.querySelector<HTMLElement>(
              `[data-scene-stage-object="${adjacentSiblingId}"]`,
            ),
          );
          const sibRect = sibEl.getBoundingClientRect();
          const sibHit = document.elementFromPoint(
            sibRect.left + sibRect.width / 2,
            sibRect.top + sibRect.height / 2,
          );
          expect(
            sibHit === sibEl || (sibHit !== null && sibEl.contains(sibHit)),
            `${phase}/${item.label} adjacent sibling unobstructed`,
          ).toBe(true);
        }

        // Zero document writes during live viewport/scale recomputation
        expect(docChangedWrites, `${phase}/${item.label} no editor writes`).toBe(0);
        expect(JSON.stringify(getScene(fixture.editor))).toBe(baselineSceneJson);
      };

      for (const item of targetItems) {
        // Start each item at 960px container, scale 1 (same mounted instance, no remount).
        scaledWrapper.classList.remove("sc-test-dynamic-scale-085");
        fixture.host.style.width = "960px";
        scaledWrapper.style.width = "960px";
        scaledWrapper.style.transform = "scale(1)";
        scaledWrapper.style.transformOrigin = "top left";
        await waitForCondition(
          () =>
            stageEl.clientWidth > 800 &&
            Math.abs(stageEl.getBoundingClientRect().width / stageEl.offsetWidth - 1) < 0.02,
        );

        const chip = requirePresent(
          fixture.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${item.id}"]`),
        );
        chip.click();
        await waitForCondition(
          () => fixture.host.querySelector(`[data-scene-resize-handle="${item.id}"]`) !== null,
        );
        const objEl = requirePresent(
          fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${item.id}"]`),
        );
        const handleEl = requirePresent(
          fixture.host.querySelector<HTMLButtonElement>(`[data-scene-resize-handle="${item.id}"]`),
        );
        await waitForCondition(
          () =>
            parseFloat(handleEl.style.width) <= 28 && handleEl.getBoundingClientRect().width >= 24,
        );

        const layoutWidthAtScale1 = stageEl.clientWidth;
        const layoutHeightAtScale1 = stageEl.clientHeight;
        await assertSelectedItemGeometry(item, stageEl, objEl, "scale-1@960");

        // Live dynamic CSS transform 1 -> 0.5 with ZERO layout dimension change and NO remount
        scaledWrapper.style.transform = "scale(0.5)";
        await waitForCondition(
          () =>
            Math.abs(stageEl.getBoundingClientRect().width / stageEl.offsetWidth - 0.5) < 0.02 &&
            parseFloat(handleEl.style.width) >= 50 &&
            handleEl.getBoundingClientRect().width >= 24,
        );
        expect(stageEl.clientWidth, `${item.label} 1->0.5 layout width unchanged`).toBe(
          layoutWidthAtScale1,
        );
        expect(stageEl.clientHeight, `${item.label} 1->0.5 layout height unchanged`).toBe(
          layoutHeightAtScale1,
        );
        await assertSelectedItemGeometry(item, stageEl, objEl, "scale-0.5@960");

        // Live dynamic CSS class transform 0.5 -> 0.85 with ZERO layout dimension change and NO remount
        scaledWrapper.style.transform = "";
        scaledWrapper.classList.add("sc-test-dynamic-scale-085");
        await waitForCondition(
          () =>
            Math.abs(stageEl.getBoundingClientRect().width / stageEl.offsetWidth - 0.85) < 0.02 &&
            parseFloat(handleEl.style.width) >= 29 &&
            parseFloat(handleEl.style.width) <= 35 &&
            handleEl.getBoundingClientRect().width >= 24,
        );
        expect(stageEl.clientWidth, `${item.label} 0.5->0.85 layout width unchanged`).toBe(
          layoutWidthAtScale1,
        );
        expect(stageEl.clientHeight, `${item.label} 0.5->0.85 layout height unchanged`).toBe(
          layoutHeightAtScale1,
        );
        await assertSelectedItemGeometry(item, stageEl, objEl, "scale-0.85@960");

        // Live container width shrink 960 -> 320 without remount while item remains selected
        scaledWrapper.classList.remove("sc-test-dynamic-scale-085");
        scaledWrapper.style.transform = "scale(1)";
        fixture.host.style.width = "320px";
        scaledWrapper.style.width = "100%";
        await waitForCondition(
          () =>
            stageEl.clientWidth < 320 &&
            Math.abs(stageEl.getBoundingClientRect().width / stageEl.offsetWidth - 1) < 0.02 &&
            parseFloat(handleEl.style.width) <= 28 &&
            handleEl.classList.contains("sc-app-creative-scene__resize-handle--outset") &&
            handleEl.getBoundingClientRect().width >= 24,
        );
        await assertSelectedItemGeometry(item, stageEl, objEl, "width-320@1");
      }

      // 3. Also verify valid -> invalid -> valid default 960x540 re-attaches observers cleanly to the new stage element
      fixture.editor.off("transaction", trackWrites);
      scaledWrapper.classList.remove("sc-test-dynamic-scale-085");
      fixture.host.style.width = "960px";
      scaledWrapper.style.width = "960px";
      scaledWrapper.style.transform = "scale(1)";

      fixture.setSceneData({ broken: true });
      await waitForCondition(
        () =>
          fixture.host.querySelector('[data-creative-scene-authoring="invalid"]') !== null &&
          fixture.host.querySelector("[data-creative-scene-authoring-stage]") === null,
      );

      fixture.setSceneData(validated.value);
      await waitForCondition(
        () =>
          fixture.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
          fixture.host.querySelector("[data-creative-scene-authoring-stage]") !== null,
      );
      const recoveredStageEl = requirePresent(
        fixture.host.querySelector<HTMLElement>("[data-creative-scene-authoring-stage]"),
      );
      expect(recoveredStageEl).not.toBe(stageEl);

      docChangedWrites = 0;
      fixture.editor.on("transaction", trackWrites);

      requirePresent(
        fixture.host.querySelector<HTMLButtonElement>(`[data-scene-object-chip="${smallLabelId}"]`),
      ).click();
      await waitForCondition(
        () => fixture.host.querySelector(`[data-scene-resize-handle="${smallLabelId}"]`) !== null,
      );
      const recoveredLabelEl = requirePresent(
        fixture.host.querySelector<HTMLElement>(`[data-scene-stage-object="${smallLabelId}"]`),
      );
      const recoveredHandleEl = requirePresent(
        fixture.host.querySelector<HTMLButtonElement>(
          `[data-scene-resize-handle="${smallLabelId}"]`,
        ),
      );
      const recoveredLayoutW = recoveredStageEl.clientWidth;
      scaledWrapper.style.transform = "scale(0.5)";
      await waitForCondition(
        () =>
          Math.abs(
            recoveredStageEl.getBoundingClientRect().width / recoveredStageEl.offsetWidth - 0.5,
          ) < 0.02 &&
          parseFloat(recoveredHandleEl.style.width) >= 50 &&
          recoveredHandleEl.getBoundingClientRect().width >= 24,
      );
      expect(recoveredStageEl.clientWidth).toBe(recoveredLayoutW);
      await assertSelectedItemGeometry(
        targetItems[1],
        recoveredStageEl,
        recoveredLabelEl,
        "re-recovered-scale-0.5@960",
      );
      fixture.editor.off("transaction", trackWrites);
    } finally {
      dynamicScaleStyle.remove();
    }
  });
});
