// @vitest-environment happy-dom

import { createMalformedSceneElement } from "./malformed-scene-renderer.mjs";
import { requirePresent } from "../foundation/testing/require-present";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createPresentationPlaybackPosition,
  type PresentationPlaybackPosition,
} from "@/presentation/model";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";

import {
  buildPortableSceneSvgPathData,
  createPortableScenePlaybackSourceFromSession,
  getPortableSceneHotspotBoundingBox,
  getPortableSceneHotspotClipPath,
  getPortableSceneStrokeDashArray,
  isSafeResolvedManagedMediaUrl,
  PortableSceneRenderer,
  type PortableScenePlaybackSource,
  type SceneMediaPort,
} from "./index";
import {
  CLUE_IDS,
  createLabelledDiagramFixture,
  createTestMediaPort,
  createTestPlaybackSession,
  createThreeClueGameFixture,
  createTimedLabelledDiagramFixture,
  DIAGRAM_IDS,
  mustCompileScene,
  TEST_IMAGE_DATA_URL,
} from "./__tests__/portable-scene-runtime-fixtures";

describe("scene-svg-primitives and media URL safety", () => {
  it("formats validated SVG path commands, stroke styles, and hotspot geometry deterministically", () => {
    expect(
      buildPortableSceneSvgPathData([
        { kind: "move-to", x: 10, y: 20 },
        { kind: "line-to", x: 100, y: 20 },
        { kind: "quadratic-to", cx: 120, cy: 60, x: 160, y: 80 },
        { kind: "cubic-to", cx1: 180, cy1: 90, cx2: 200, cy2: 110, x: 240, y: 120 },
        { kind: "close" },
      ]),
    ).toBe("M 10 20 L 100 20 Q 120 60 160 80 C 180 90 200 110 240 120 Z");

    expect(getPortableSceneStrokeDashArray("solid", 3)).toBeUndefined();
    expect(getPortableSceneStrokeDashArray("dashed", 3)).toBe("9 6");
    expect(getPortableSceneStrokeDashArray("dotted", 2.5)).toBe("2.5 5");

    const poly = {
      kind: "polygon" as const,
      points: [
        { x: 100, y: 200 },
        { x: 300, y: 200 },
        { x: 200, y: 300 },
      ],
    };
    const bounds = getPortableSceneHotspotBoundingBox(poly);
    expect(bounds).toEqual({ x: 100, y: 200, width: 200, height: 100 });
    expect(getPortableSceneHotspotClipPath(poly, bounds)).toBe("polygon(0% 0%, 100% 0%, 50% 100%)");
  });

  it("validates managed media URLs and rejects executable schemes", () => {
    expect(isSafeResolvedManagedMediaUrl("https://cdn.example.test/cell.png", "image")).toBe(true);
    expect(isSafeResolvedManagedMediaUrl("/media/cell.png", "image")).toBe(true);
    expect(isSafeResolvedManagedMediaUrl("blob:https://example.test/123", "audio")).toBe(true);
    expect(isSafeResolvedManagedMediaUrl(TEST_IMAGE_DATA_URL, "image")).toBe(true);
    expect(isSafeResolvedManagedMediaUrl("javascript:alert(1)", "image")).toBe(false);
    expect(isSafeResolvedManagedMediaUrl("data:text/html,<script>", "image")).toBe(false);
    expect(isSafeResolvedManagedMediaUrl("//evil.example/a.png", "image")).toBe(false);
    expect(isSafeResolvedManagedMediaUrl("   ", "audio")).toBe(false);
  });
});

describe("PortableSceneRenderer unit behaviour", () => {
  it("renders a safe alert when given an invalid raw scene", () => {
    render(createMalformedSceneElement());
    expect(screen.getByRole("alert").textContent?.replace(/\s+/g, " ").trim()).toMatch(
      /Scene unavailable/i,
    );
  });

  it("completes the untimed Labelled Diagram via user actions and exposes logical alternative with shared state", async () => {
    const program = mustCompileScene(createLabelledDiagramFixture());
    const turnReports = vi.fn();

    render(
      <ScaffoldServicesProvider ports={{ media: createTestMediaPort() }}>
        <PortableSceneRenderer program={program} onTurnReport={turnReports} />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => {
      expect(screen.getByAltText(/Cross-sectional diagram of a plant cell/i)).toBeInTheDocument();
    });

    const root = requirePresent(document.querySelector<HTMLElement>("[data-scene-renderer]"));
    expect(root.dataset["sceneId"]).toBe(DIAGRAM_IDS.scene);
    expect(root.dataset["sceneCompleted"]).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Inspect Nucleus" }));
    expect(screen.getByRole("region", { name: "Nucleus explanation" })).toBeInTheDocument();
    expect(
      document.querySelector(`[data-scene-object-id="${DIAGRAM_IDS.pathNucleus}"]`),
    ).not.toBeNull();
    expect(document.querySelector('[data-scene-live-region="polite"]')).toHaveTextContent(
      "Showing Nucleus callout note.",
    );

    // Switch to logical alternative and complete remaining labels with shared state.
    fireEvent.click(screen.getByRole("button", { name: "Logical alternative" }));
    expect(screen.getByRole("region", { name: "Nucleus explanation" })).toBeInTheDocument();
    expect(screen.getByText(/Cross-sectional illustration of a plant cell/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Inspect Mitochondrion" }));
    fireEvent.click(screen.getByRole("button", { name: "Inspect Chloroplast" }));

    expect(root.dataset["sceneCompleted"]).toBe("true");
    expect(document.querySelector('[data-scene-live-region="polite"]')).toHaveTextContent(
      "All three plant cell organelles have been inspected.",
    );
    expect(turnReports).toHaveBeenCalledTimes(3);
  });

  it("completes the Three-Clue Exploration Game with locked-case guard and deduplicated announcements", async () => {
    const program = mustCompileScene(createThreeClueGameFixture({ useManagedImage: true }));
    render(<PortableSceneRenderer program={program} mediaPort={createTestMediaPort()} />);

    await waitFor(() => {
      expect(screen.getByAltText(/Dimly lit wooden study/i)).toBeInTheDocument();
    });

    // Attempting Solve Case before finding clues reveals locked hint with deduplicated message.
    fireEvent.click(screen.getByRole("button", { name: "Review Case File" }));
    expect(screen.getByRole("region", { name: "Case file locked hint" })).toBeInTheDocument();
    expect(document.querySelector('[data-scene-live-region="polite"]')?.textContent).toBe(
      "Keep searching: all three clues are required to unlock the Case File.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Examine papers on the writing desk" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Examine brass compass on the chart table" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Examine leather ledger on the bookshelf" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Review Case File" }));

    expect(
      screen.getByRole("region", { name: "Case solved synthesis report" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Case file locked hint" })).toBeNull();
    expect(document.querySelector('[data-scene-live-region="assertive"]')).toHaveTextContent(
      "Case solved! Final investigation report unlocked.",
    );
    expect(
      document.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset["sceneCompleted"],
    ).toBe("true");
    expect(document.querySelector(`[data-scene-object-id="${CLUE_IDS.path1}"]`)).not.toBeNull();
  });

  it("samples an injected Surface PresentationPlaybackSession across play, pause, reverse seek, and releases subscription on unmount", () => {
    const program = mustCompileScene(createTimedLabelledDiagramFixture());
    const { clock, session } = createTestPlaybackSession(1000);
    const baseSource = createPortableScenePlaybackSourceFromSession(session);
    let activeSubscribers = 0;
    const trackedSource: PortableScenePlaybackSource = {
      getPosition: () => baseSource.getPosition(),
      subscribe: (listener) => {
        activeSubscribers += 1;
        const unsubscribe = baseSource.subscribe(listener);
        return () => {
          activeSubscribers -= 1;
          unsubscribe();
        };
      },
    };

    const { unmount } = render(
      <PortableSceneRenderer
        program={program}
        playbackSource={trackedSource}
        motionMode="normal"
        mediaPort={createTestMediaPort()}
      />,
    );

    expect(activeSubscribers).toBe(1);
    const banner = () =>
      requirePresent(
        document.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.banner}"]`),
      );
    // Before play starts, session sits at (0, "before-actions") -> identity baseline.
    expect(Number(banner().dataset["sceneOpacity"])).toBe(1);
    expect(Number(banner().dataset["sceneTy"])).toBe(0);

    // Play enters (0, "after-actions") -> track starts at opacity 0, ty 40.
    act(() => {
      session.play();
    });
    expect(Number(banner().dataset["sceneOpacity"])).toBe(0);
    expect(Number(banner().dataset["sceneTy"])).toBe(40);

    // Advance to 700ms and pause.
    act(() => {
      clock.advanceBy(700);
      session.pause();
    });
    expect(Number(banner().dataset["sceneOpacity"])).toBeCloseTo(0.5, 4);
    expect(Number(banner().dataset["sceneTy"])).toBeCloseTo(12, 4);

    // Advancing clock while paused does not move the scene.
    act(() => {
      clock.advanceBy(250);
    });
    expect(Number(banner().dataset["sceneOpacity"])).toBeCloseTo(0.5, 4);

    // Interact with a pin while paused, then reverse seek back to 200ms:
    // motion reverses while durable learner state remains intact.
    fireEvent.click(screen.getByRole("button", { name: "Inspect Nucleus" }));
    expect(screen.getByRole("region", { name: "Nucleus explanation" })).toBeInTheDocument();

    act(() => {
      const seekResult = session.resolveSeekPosition(200);
      if (seekResult.isErr()) throw new Error("Expected valid seek position.");
      session.seek(seekResult.value);
    });
    expect(Number(banner().dataset["sceneOpacity"])).toBe(0);
    expect(Number(banner().dataset["sceneTy"])).toBeCloseTo(32, 4);
    expect(screen.getByRole("region", { name: "Nucleus explanation" })).toBeInTheDocument();

    unmount();
    expect(activeSubscribers).toBe(0);
    session.dispose();
  });

  it("exposes final settled information immediately under reduced-motion mode", () => {
    const program = mustCompileScene(createTimedLabelledDiagramFixture());
    const position: PresentationPlaybackPosition = createPresentationPlaybackPosition(
      0,
      "after-actions",
    );

    render(
      <PortableSceneRenderer
        program={program}
        playbackPosition={position}
        motionMode="reduced-motion"
        mediaPort={createTestMediaPort()}
      />,
    );

    const root = requirePresent(document.querySelector<HTMLElement>("[data-scene-renderer]"));
    const banner = requirePresent(
      document.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.banner}"]`),
    );
    const image = requirePresent(
      document.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.image}"]`),
    );
    expect(root.dataset["motionMode"]).toBe("reduced-motion");
    expect(Number(banner.dataset["sceneOpacity"])).toBe(1);
    expect(Number(banner.dataset["sceneTy"])).toBe(0);
    expect(Number(image.dataset["sceneScale"])).toBe(1);
  });

  it("renders named fallbacks for missing media and cancels in-flight resolution on unmount", async () => {
    const program = mustCompileScene(createThreeClueGameFixture({ useManagedImage: true }));

    // 1. No MediaPort configured -> immediate named fallbacks for managed image and audio.
    const first = render(<PortableSceneRenderer program={program} mediaPort={null} />);
    expect(
      screen.getByRole("img", { name: "Harbourmaster's Study illustration — Image unavailable" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Harbour watch audio recording — Audio unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Two low foghorn blasts/i)).toBeInTheDocument();
    first.unmount();

    // 2. Deferred resolution cancelled cleanly on unmount.
    let resolveDeferred!: (url: string) => void;
    const deferredPort: SceneMediaPort = {
      resolve: () =>
        new Promise<string>((resolve) => {
          resolveDeferred = resolve;
        }),
    };
    const second = render(<PortableSceneRenderer program={program} mediaPort={deferredPort} />);
    second.unmount();
    resolveDeferred(TEST_IMAGE_DATA_URL);
    await Promise.resolve();
  });

  it("assigns stage paint z-index from scene.objects order across all visual kinds while preserving readingOrder DOM independently", () => {
    const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
    const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

    const ids = {
      scene: dataId("scnOrd000001"),
      decMedia: dataId("objOrdDecM01"),
      decPathBack: dataId("objOrdDecP01"),
      hotspotBack: dataId("objOrdHot001"),
      cardMid: dataId("objOrdCrd001"),
      infoPath: dataId("objOrdInfP01"),
      mediaFront: dataId("objOrdImg001"),
      decPathFront: dataId("objOrdDecP02"),
      hotspotFront: dataId("objOrdHot002"),
      audio: dataId("objOrdAud001"),
    } as const;

    const createOrderScene = (
      objectOrder: readonly (typeof ids)[keyof typeof ids][],
      readingOrder: readonly (typeof ids)[keyof typeof ids][],
    ): PortableSceneV1 => {
      const objectDefs: Record<string, PortableSceneV1["objects"][number]> = {
        [ids.decMedia]: {
          kind: "media",
          mediaType: "image",
          id: ids.decMedia,
          source: { mode: "managed", mediaId: "media-order-dec-v1" },
          bounds: { x: 40, y: 40, width: 300, height: 200 },
          fit: "cover",
          decorative: true,
          initialVisibility: "visible",
        },
        [ids.decPathBack]: {
          kind: "path",
          id: ids.decPathBack,
          commands: [
            { kind: "move-to", x: 50, y: 50 },
            { kind: "line-to", x: 250, y: 150 },
          ],
          stroke: {
            tone: "accent",
            width: 3,
            style: "solid",
            lineCap: "round",
            markerStart: "none",
            markerEnd: "arrow",
          },
          decorative: true,
          initialVisibility: "visible",
        },
        [ids.hotspotBack]: {
          kind: "hotspot",
          id: ids.hotspotBack,
          accessibleName: "Back hotspot",
          geometry: { kind: "rect", bounds: { x: 80, y: 80, width: 160, height: 100 } },
          visualStyle: "hit-area",
          tone: "accent",
          initialVisibility: "visible",
        },
        [ids.cardMid]: {
          kind: "content",
          id: ids.cardMid,
          accessibleName: "Middle card",
          contentNodeId: nodeId("cntOrdCard01"),
          bounds: { x: 100, y: 90, width: 180, height: 100 },
          presentation: "card",
          tone: "info",
          initialVisibility: "visible",
        },
        [ids.infoPath]: {
          kind: "path",
          id: ids.infoPath,
          accessibleName: "Informative connector",
          commands: [
            { kind: "move-to", x: 120, y: 80 },
            { kind: "line-to", x: 260, y: 200 },
          ],
          stroke: {
            tone: "info",
            width: 3,
            style: "dashed",
            lineCap: "round",
            markerStart: "dot",
            markerEnd: "none",
          },
          decorative: false,
          initialVisibility: "visible",
        },
        [ids.mediaFront]: {
          kind: "media",
          mediaType: "image",
          id: ids.mediaFront,
          source: { mode: "managed", mediaId: "media-order-dec-v1" },
          bounds: { x: 120, y: 100, width: 160, height: 100 },
          fit: "contain",
          decorative: false,
          accessibleName: "Foreground diagram",
          alt: "Foreground diagram",
          initialVisibility: "visible",
        },
        [ids.decPathFront]: {
          kind: "path",
          id: ids.decPathFront,
          commands: [
            { kind: "move-to", x: 80, y: 120 },
            { kind: "line-to", x: 280, y: 120 },
          ],
          stroke: {
            tone: "success",
            width: 3,
            style: "solid",
            lineCap: "round",
            markerStart: "none",
            markerEnd: "arrow",
          },
          decorative: true,
          initialVisibility: "visible",
        },
        [ids.hotspotFront]: {
          kind: "hotspot",
          id: ids.hotspotFront,
          accessibleName: "Front hotspot",
          geometry: { kind: "rect", bounds: { x: 90, y: 90, width: 160, height: 100 } },
          visualStyle: "badge",
          tone: "success",
          badgeText: "Top",
          initialVisibility: "visible",
        },
        [ids.audio]: {
          kind: "media",
          mediaType: "audio",
          id: ids.audio,
          source: { mode: "managed", mediaId: "media-order-audio-v1" },
          bounds: { x: 40, y: 280, width: 280, height: 64 },
          decorative: false,
          accessibleName: "Narration clip",
          transcript: "Sample transcript.",
          initialVisibility: "visible",
        },
      };

      return {
        schemaVersion: 1,
        id: ids.scene,
        accessibleName: "Layer Order Scene",
        accessibleDescription:
          "Verifies paint order matches scene.objects independently of readingOrder.",
        stage: { width: 600, height: 400 },
        contentNodes: [
          {
            id: nodeId("cntOrdCard01"),
            document: {
              type: "doc",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "Middle card copy" }] },
              ],
            },
          },
        ],
        stateVariables: [],
        objects: objectOrder.map((id) => requirePresent(objectDefs[id])),
        readingOrder: [...readingOrder],
        triggers: [],
        completion: { rule: { kind: "none" } },
      };
    };

    const initialObjects = [
      ids.decMedia,
      ids.decPathBack,
      ids.hotspotBack,
      ids.cardMid,
      ids.infoPath,
      ids.mediaFront,
      ids.decPathFront,
      ids.hotspotFront,
      ids.audio,
    ] as const;
    const initialReading = [
      ids.audio,
      ids.hotspotFront,
      ids.mediaFront,
      ids.infoPath,
      ids.cardMid,
      ids.hotspotBack,
    ] as const;

    const { rerender } = render(
      <PortableSceneRenderer
        program={mustCompileScene(createOrderScene(initialObjects, initialReading))}
        mediaPort={createTestMediaPort()}
      />,
    );

    const paintLayerFor = (id: string): HTMLElement | SVGSVGElement => {
      const el = requirePresent(document.querySelector<Element>(`[data-scene-object-id="${id}"]`));
      expect(el).not.toBeNull();
      if (el instanceof SVGGElement) {
        return requirePresent(el.closest("svg"));
      }
      if (el.classList.contains("sc-scene__hotspot-button")) {
        return requirePresent(el.parentElement);
      }
      if (!(el instanceof HTMLElement)) throw new Error("Expected an HTML scene object");
      return el;
    };

    const stageReadingDomIds = () =>
      [...document.querySelectorAll("[data-scene-stage] [data-scene-object-id]")]
        .map((el) => requirePresent(el.getAttribute("data-scene-object-id")))
        .filter((id) => (initialReading as readonly string[]).includes(id));

    for (const [index, id] of initialObjects.entries()) {
      expect(paintLayerFor(id).style.zIndex).toBe(String(index + 1));
    }
    expect(paintLayerFor(ids.decPathBack)).not.toBe(paintLayerFor(ids.decPathFront));
    expect(stageReadingDomIds()).toEqual([...initialReading]);

    // Reorder ONLY scene.objects: paint z-indices update while readingOrder DOM stays unchanged.
    const reorderedObjects = [
      ids.audio,
      ids.decPathFront,
      ids.hotspotFront,
      ids.mediaFront,
      ids.decMedia,
      ids.infoPath,
      ids.cardMid,
      ids.decPathBack,
      ids.hotspotBack,
    ] as const;
    rerender(
      <PortableSceneRenderer
        program={mustCompileScene(createOrderScene(reorderedObjects, initialReading))}
        mediaPort={createTestMediaPort()}
      />,
    );
    for (const [index, id] of reorderedObjects.entries()) {
      expect(paintLayerFor(id).style.zIndex).toBe(String(index + 1));
    }
    expect(stageReadingDomIds()).toEqual([...initialReading]);

    // Reorder ONLY readingOrder: DOM order updates while paint z-indices stay unchanged.
    const reorderedReading = [
      ids.hotspotBack,
      ids.cardMid,
      ids.infoPath,
      ids.mediaFront,
      ids.hotspotFront,
      ids.audio,
    ] as const;
    rerender(
      <PortableSceneRenderer
        program={mustCompileScene(createOrderScene(reorderedObjects, reorderedReading))}
        mediaPort={createTestMediaPort()}
      />,
    );
    for (const [index, id] of reorderedObjects.entries()) {
      expect(paintLayerFor(id).style.zIndex).toBe(String(index + 1));
    }
    expect(stageReadingDomIds()).toEqual([...reorderedReading]);
  });

  it("does not leak stale pending focus when hide or toggle hides a focus target and it is later re-shown in visual or logical view", () => {
    const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
    const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

    const ids = {
      scene: dataId("scnFoc000001"),
      hideWithFocus: dataId("objFocHid001"),
      toggleWithFocus: dataId("objFocTog001"),
      showOnly: dataId("objFocShw001"),
      card: dataId("objFocCrd001"),
      hiddenGroup: dataId("grpFocHid001"),
      groupedCard: dataId("objFocCrd002"),
      focusGroupedCard: dataId("objFocGrp001"),
      showGroupOnly: dataId("objFocGrp002"),
    } as const;

    const scene: PortableSceneV1 = {
      schemaVersion: 1,
      id: ids.scene,
      accessibleName: "Hidden Focus Regression Scene",
      accessibleDescription:
        "Verifies focus actions targeting hidden objects never leak stale focus.",
      stage: { width: 800, height: 480 },
      contentNodes: [
        {
          id: nodeId("cntFocCard01"),
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Details card" }] }],
          },
        },
        {
          id: nodeId("cntFocCard02"),
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Grouped card" }] }],
          },
        },
      ],
      stateVariables: [],
      objects: [
        {
          kind: "hotspot",
          id: ids.hideWithFocus,
          accessibleName: "Hide details with focus",
          geometry: { kind: "rect", bounds: { x: 24, y: 24, width: 160, height: 48 } },
          visualStyle: "badge",
          tone: "warning",
          badgeText: "Hide",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.toggleWithFocus,
          accessibleName: "Toggle details with focus",
          geometry: { kind: "rect", bounds: { x: 200, y: 24, width: 160, height: 48 } },
          visualStyle: "badge",
          tone: "accent",
          badgeText: "Toggle",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.showOnly,
          accessibleName: "Show details without focus",
          geometry: { kind: "rect", bounds: { x: 380, y: 24, width: 180, height: 48 } },
          visualStyle: "badge",
          tone: "info",
          badgeText: "Show",
          initialVisibility: "visible",
        },
        {
          kind: "content",
          id: ids.card,
          accessibleName: "Details card",
          contentNodeId: nodeId("cntFocCard01"),
          bounds: { x: 24, y: 120, width: 320, height: 120 },
          presentation: "card",
          tone: "neutral",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.focusGroupedCard,
          accessibleName: "Focus hidden group child",
          geometry: { kind: "rect", bounds: { x: 24, y: 260, width: 180, height: 48 } },
          visualStyle: "badge",
          tone: "warning",
          badgeText: "Focus child",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.showGroupOnly,
          accessibleName: "Show parent group without focus",
          geometry: { kind: "rect", bounds: { x: 220, y: 260, width: 200, height: 48 } },
          visualStyle: "badge",
          tone: "info",
          badgeText: "Show group",
          initialVisibility: "visible",
        },
        {
          kind: "content",
          id: ids.groupedCard,
          accessibleName: "Grouped details card",
          contentNodeId: nodeId("cntFocCard02"),
          bounds: { x: 24, y: 330, width: 320, height: 110 },
          presentation: "card",
          tone: "neutral",
          initialVisibility: "visible",
        },
        {
          kind: "group",
          id: ids.hiddenGroup,
          decorative: false,
          accessibleName: "Collapsed details group",
          initialVisibility: "hidden",
          childIds: [ids.groupedCard],
        },
      ],
      readingOrder: [
        ids.hideWithFocus,
        ids.toggleWithFocus,
        ids.showOnly,
        ids.card,
        ids.focusGroupedCard,
        ids.showGroupOnly,
        ids.groupedCard,
      ],
      triggers: [
        {
          id: dataId("trgFocHid001"),
          when: { kind: "activate", sourceObjectId: ids.hideWithFocus },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.card, visibility: "hidden" },
            { kind: "focus", targetObjectId: ids.card },
          ],
        },
        {
          id: dataId("trgFocTog001"),
          when: { kind: "activate", sourceObjectId: ids.toggleWithFocus },
          conditions: [],
          actions: [
            { kind: "toggle-visibility", targetObjectId: ids.card },
            { kind: "focus", targetObjectId: ids.card },
          ],
        },
        {
          id: dataId("trgFocShw001"),
          when: { kind: "activate", sourceObjectId: ids.showOnly },
          conditions: [],
          actions: [{ kind: "set-visibility", targetObjectId: ids.card, visibility: "visible" }],
        },
        {
          id: dataId("trgFocGrp001"),
          when: { kind: "activate", sourceObjectId: ids.focusGroupedCard },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.groupedCard, visibility: "visible" },
            { kind: "focus", targetObjectId: ids.groupedCard },
          ],
        },
        {
          id: dataId("trgFocGrp002"),
          when: { kind: "activate", sourceObjectId: ids.showGroupOnly },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.hiddenGroup, visibility: "visible" },
          ],
        },
      ],
      completion: { rule: { kind: "none" } },
    };

    const program = mustCompileScene(scene);

    for (const mode of ["stage", "logical"] as const) {
      const rendered = render(<PortableSceneRenderer program={program} defaultViewMode={mode} />);

      // 1. Hide paired with focus on hidden object -> later show-only must NOT steal focus to card.
      const hideBtn = screen.getByRole("button", { name: "Hide details with focus" });
      hideBtn.focus();
      fireEvent.click(hideBtn);
      expect(screen.queryByRole("region", { name: "Details card" })).toBeNull();

      const showBtn = screen.getByRole("button", { name: "Show details without focus" });
      showBtn.focus();
      fireEvent.click(showBtn);
      expect(screen.getByRole("region", { name: "Details card" })).toBeInTheDocument();
      expect(document.activeElement).toBe(showBtn);

      // 2. Toggle-to-hidden paired with focus -> later show-only must NOT steal focus to card.
      const toggleBtn = screen.getByRole("button", { name: "Toggle details with focus" });
      toggleBtn.focus();
      fireEvent.click(toggleBtn);
      expect(screen.queryByRole("region", { name: "Details card" })).toBeNull();

      showBtn.focus();
      fireEvent.click(showBtn);
      expect(screen.getByRole("region", { name: "Details card" })).toBeInTheDocument();
      expect(document.activeElement).toBe(showBtn);

      // 3. Focus targeting a child whose ancestor group is hidden -> later showing parent group must NOT steal focus.
      const focusChildBtn = screen.getByRole("button", { name: "Focus hidden group child" });
      focusChildBtn.focus();
      fireEvent.click(focusChildBtn);
      expect(screen.queryByRole("region", { name: "Grouped details card" })).toBeNull();

      const showGroupBtn = screen.getByRole("button", { name: "Show parent group without focus" });
      showGroupBtn.focus();
      fireEvent.click(showGroupBtn);
      expect(screen.getByRole("region", { name: "Grouped details card" })).toBeInTheDocument();
      expect(document.activeElement).toBe(showGroupBtn);

      // 4. Toggle-to-visible paired with focus STILL focuses the card when it becomes visible.
      fireEvent.click(toggleBtn);
      expect(screen.queryByRole("region", { name: "Details card" })).toBeNull();
      toggleBtn.focus();
      fireEvent.click(toggleBtn);
      const revealedCard = screen.getByRole("region", { name: "Details card" });
      expect(document.activeElement).toBe(revealedCard);

      // 5. Hide + focus followed by switching view mode and re-showing must NOT steal focus.
      hideBtn.focus();
      fireEvent.click(hideBtn);
      fireEvent.click(
        screen.getByRole("button", {
          name: mode === "stage" ? "Logical alternative" : "Visual stage",
        }),
      );
      const showBtnOtherView = screen.getByRole("button", { name: "Show details without focus" });
      showBtnOtherView.focus();
      fireEvent.click(showBtnOtherView);
      expect(screen.getByRole("region", { name: "Details card" })).toBeInTheDocument();
      expect(document.activeElement).toBe(showBtnOtherView);

      rendered.unmount();
    }
  });

  it("supports hotspot inspect parity via hover and keyboard I in both visual stage and logical alternative", () => {
    const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
    const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

    const ids = {
      scene: dataId("scnIns000001"),
      hotspotHover: dataId("objInsHot001"),
      hotspotKey: dataId("objInsHot002"),
      cardHover: dataId("objInsCrd001"),
      cardKey: dataId("objInsCrd002"),
    } as const;

    const program = mustCompileScene({
      schemaVersion: 1,
      id: ids.scene,
      accessibleName: "Inspect Parity Scene",
      accessibleDescription:
        "Verifies hover and keyboard I inspect triggers across stage and logical views.",
      stage: { width: 800, height: 480 },
      contentNodes: [
        {
          id: nodeId("cntInsHov001"),
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Hover inspected" }] }],
          },
        },
        {
          id: nodeId("cntInsKey001"),
          document: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Keyboard inspected" }] },
            ],
          },
        },
      ],
      stateVariables: [],
      objects: [
        {
          kind: "hotspot",
          id: ids.hotspotHover,
          accessibleName: "Inspect by hover",
          geometry: { kind: "rect", bounds: { x: 24, y: 24, width: 140, height: 48 } },
          visualStyle: "badge",
          tone: "accent",
          badgeText: "Hover",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.hotspotKey,
          accessibleName: "Inspect by keyboard",
          geometry: { kind: "rect", bounds: { x: 200, y: 24, width: 140, height: 48 } },
          visualStyle: "badge",
          tone: "info",
          badgeText: "Key",
          initialVisibility: "visible",
        },
        {
          kind: "content",
          id: ids.cardHover,
          accessibleName: "Hover inspect note",
          contentNodeId: nodeId("cntInsHov001"),
          bounds: { x: 24, y: 100, width: 260, height: 90 },
          presentation: "callout",
          tone: "accent",
          initialVisibility: "hidden",
        },
        {
          kind: "content",
          id: ids.cardKey,
          accessibleName: "Keyboard inspect note",
          contentNodeId: nodeId("cntInsKey001"),
          bounds: { x: 300, y: 100, width: 260, height: 90 },
          presentation: "callout",
          tone: "info",
          initialVisibility: "hidden",
        },
      ],
      readingOrder: [ids.hotspotHover, ids.cardHover, ids.hotspotKey, ids.cardKey],
      triggers: [
        {
          id: dataId("trgInsHov001"),
          when: { kind: "inspect", sourceObjectId: ids.hotspotHover },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.cardHover, visibility: "visible" },
            { kind: "announce", message: "Hover inspect note shown.", politeness: "polite" },
          ],
        },
        {
          id: dataId("trgInsKey001"),
          when: { kind: "inspect", sourceObjectId: ids.hotspotKey },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.cardKey, visibility: "visible" },
            { kind: "announce", message: "Keyboard inspect note shown.", politeness: "polite" },
          ],
        },
      ],
      completion: { rule: { kind: "none" } },
    });

    for (const mode of ["stage", "logical"] as const) {
      const rendered = render(<PortableSceneRenderer program={program} defaultViewMode={mode} />);

      fireEvent.mouseEnter(screen.getByRole("button", { name: "Inspect by hover" }));
      expect(screen.getByRole("region", { name: "Hover inspect note" })).toBeInTheDocument();
      expect(document.querySelector('[data-scene-live-region="polite"]')).toHaveTextContent(
        "Hover inspect note shown.",
      );

      const keyBtn = screen.getByRole("button", { name: "Inspect by keyboard" });
      keyBtn.focus();
      // Modifier chords should not trigger inspect.
      fireEvent.keyDown(keyBtn, { key: "i", altKey: true });
      expect(screen.queryByRole("region", { name: "Keyboard inspect note" })).toBeNull();

      fireEvent.keyDown(keyBtn, { key: "i" });
      expect(screen.getByRole("region", { name: "Keyboard inspect note" })).toBeInTheDocument();
      expect(document.querySelector('[data-scene-live-region="polite"]')).toHaveTextContent(
        "Keyboard inspect note shown.",
      );

      rendered.unmount();
    }
  });
});
