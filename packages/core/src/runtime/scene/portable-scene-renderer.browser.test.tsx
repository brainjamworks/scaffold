import { requirePresent } from "../foundation/testing/require-present";
import "@/styles/globals.css";

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { createPresentationPlaybackPosition } from "@/presentation/model";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  createPortableScenePlaybackSourceFromSession,
  PortableSceneRenderer,
  type PortableScenePlaybackSource,
  type PortableSceneRendererProps,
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

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const host of hosts.splice(0)) host.remove();
  await page.viewport(1280, 800);
});

function mountScene(
  props: PortableSceneRendererProps,
  options: {
    readonly widthPx?: number | undefined;
    readonly stageScale?: number | undefined;
    readonly mediaPort?: ReturnType<typeof createTestMediaPort> | null | undefined;
  } = {},
) {
  const host = document.createElement("div");
  const widthPx = options.widthPx ?? 1000;
  host.style.cssText = [
    "position:relative",
    `width:${widthPx}px`,
    "padding:8px",
    "box-sizing:border-box",
    options.stageScale !== undefined
      ? `transform:scale(${options.stageScale});transform-origin:top left;`
      : "",
  ].join(";");
  document.body.append(host);
  hosts.push(host);

  const root = createRoot(host);
  roots.push(root);

  const renderWith = (nextProps: PortableSceneRendererProps) => {
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <ScaffoldServicesProvider
          ports={{
            media: options.mediaPort === undefined ? createTestMediaPort() : options.mediaPort,
          }}
        >
          <PortableSceneRenderer {...nextProps} />
        </ScaffoldServicesProvider>
      </CourseThemeProvider>,
    );
  };

  renderWith(props);
  return { host, root, rerender: renderWith };
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > 5_000) {
      throw new Error("Timed out waiting for browser condition.");
    }
    await nextFrame();
  }
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function buttonByLabel(rootNode: ParentNode, label: string): HTMLButtonElement {
  const button = [...rootNode.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label,
  );
  if (!button) throw new Error(`Expected button "${label}".`);
  return button;
}

function assertHitAreaInsideStage(stage: HTMLElement, target: HTMLElement): void {
  const stageRect = stage.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  expect(targetRect.width).toBeGreaterThanOrEqual(8);
  expect(targetRect.height).toBeGreaterThanOrEqual(8);
  expect(targetRect.left).toBeGreaterThanOrEqual(stageRect.left - 2);
  expect(targetRect.top).toBeGreaterThanOrEqual(stageRect.top - 2);
  expect(targetRect.right).toBeLessThanOrEqual(stageRect.right + 2);
  expect(targetRect.bottom).toBeLessThanOrEqual(stageRect.bottom + 2);
}

describe("PortableSceneRenderer browser conformance", () => {
  it("uses authored reading order for DOM and Tab while preserving Scene stacking", async () => {
    const scene = createLabelledDiagramFixture();
    const { pinNucleus, pinMito, pinChloro } = DIAGRAM_IDS;
    const expectedReadingOrder = [pinChloro, pinMito, pinNucleus];
    const program = mustCompileScene({
      ...scene,
      readingOrder: [
        DIAGRAM_IDS.banner,
        DIAGRAM_IDS.image,
        pinChloro,
        DIAGRAM_IDS.cardChloro,
        pinMito,
        DIAGRAM_IDS.cardMito,
        pinNucleus,
        DIAGRAM_IDS.cardNucleus,
      ],
    });
    const { host } = mountScene({ program });
    await waitForCondition(() => host.querySelector("[data-scene-stage]") !== null);
    const stage = requirePresent(host.querySelector("[data-scene-stage]"));
    const pins = Array.from(
      stage.querySelectorAll<HTMLButtonElement>("button[data-scene-object-id]"),
    );
    expect(pins.map((pin) => pin.dataset["sceneObjectId"])).toEqual(expectedReadingOrder);

    const zIndices = pins.map((pin) =>
      Number(getComputedStyle(requirePresent(pin.parentElement)).zIndex),
    );
    expect(zIndices).toEqual(
      expectedReadingOrder.map((id) => scene.objects.findIndex((object) => object.id === id) + 1),
    );
    expect(zIndices).toEqual([...zIndices].sort((first, second) => second - first));
    expect(new Set(zIndices).size).toBe(3);

    buttonByLabel(host, "Logical alternative").focus();
    for (const pin of pins) {
      await userEvent.tab();
      expect(document.activeElement).toBe(pin);
    }
    console.info("Scene hotspot reading and Tab order", expectedReadingOrder, "z-index", zIndices);
  });

  it("completes the Labelled Diagram by pointer across 320px, desktop, and scaled stage sizes while preserving hit areas", async () => {
    const program = mustCompileScene(createLabelledDiagramFixture());

    const layouts = [
      { label: "320px mobile", viewport: [320, 680] as const, widthPx: 304, stageScale: undefined },
      { label: "desktop", viewport: [1280, 800] as const, widthPx: 1000, stageScale: undefined },
      { label: "scaled stage", viewport: [900, 700] as const, widthPx: 1024, stageScale: 0.65 },
    ];

    for (const layout of layouts) {
      await page.viewport(layout.viewport[0], layout.viewport[1]);
      const mounted = mountScene(
        { program },
        { widthPx: layout.widthPx, stageScale: layout.stageScale },
      );

      await waitForCondition(
        () => mounted.host.querySelector<HTMLImageElement>("img")?.complete === true,
      );

      const stage = requirePresent(mounted.host.querySelector<HTMLElement>("[data-scene-stage]"));
      const pin1 = buttonByLabel(mounted.host, "Inspect Nucleus");
      const pin2 = buttonByLabel(mounted.host, "Inspect Mitochondrion");
      const pin3 = buttonByLabel(mounted.host, "Inspect Chloroplast");

      for (const pin of [pin1, pin2, pin3]) {
        assertHitAreaInsideStage(stage, pin);
      }

      await userEvent.click(pin1);
      await waitForCondition(
        () =>
          mounted.host.querySelector(`[data-scene-object-id="${DIAGRAM_IDS.cardNucleus}"]`) !==
            null &&
          mounted.host.querySelector(`[data-scene-object-id="${DIAGRAM_IDS.pathNucleus}"]`) !==
            null,
      );

      await userEvent.click(pin2);
      await userEvent.click(pin3);

      await waitForCondition(
        () =>
          mounted.host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset[
            "sceneCompleted"
          ] === "true",
      );

      // Verify SVG leader path inherits Course token stroke (not transparent/empty).
      const pathStroke = requirePresent(
        mounted.host.querySelector<SVGPathElement>(
          `[data-scene-object-id="${DIAGRAM_IDS.pathNucleus}"] .sc-scene__svg-stroke`,
        ),
      );
      expect(getComputedStyle(pathStroke).stroke).not.toBe("none");

      mounted.root.unmount();
      mounted.host.remove();
    }
  });

  it("completes the Labelled Diagram by keyboard with readingOrder tab sequence, screen-reader names, and 320px logical alternative", async () => {
    await page.viewport(320, 720);
    const program = mustCompileScene(createLabelledDiagramFixture());
    const mounted = mountScene({ program }, { widthPx: 304 });

    await waitForCondition(
      () => mounted.host.querySelector<HTMLImageElement>("img")?.complete === true,
    );

    // Verify readingOrder Tab sequence across the three pins.
    const viewButtons = mounted.host.querySelectorAll<HTMLButtonElement>(".sc-scene__view-button");
    expect(viewButtons).toHaveLength(2);
    requirePresent(viewButtons[1]).focus();

    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Inspect Nucleus");

    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Inspect Mitochondrion");

    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Inspect Chloroplast");

    // Activate Chloroplast with Enter -> card reveals and receives focus.
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () =>
        document.activeElement?.getAttribute("data-scene-object-id") === DIAGRAM_IDS.cardChloro &&
        document.activeElement?.getAttribute("aria-label") === "Chloroplast explanation",
    );

    // Switch to logical alternative at 320px and finish remaining labels by keyboard.
    await userEvent.click(buttonByLabel(mounted.host, "Logical alternative"));
    await waitForCondition(() => mounted.host.querySelector("[data-scene-logical-view]") !== null);

    const logicalPin1 = buttonByLabel(mounted.host, "Inspect Nucleus");
    logicalPin1.focus();
    await userEvent.keyboard(" ");
    await waitForCondition(
      () =>
        document.activeElement?.getAttribute("data-scene-object-id") === DIAGRAM_IDS.cardNucleus,
    );

    const logicalPin2 = buttonByLabel(mounted.host, "Inspect Mitochondrion");
    logicalPin2.focus();
    await userEvent.keyboard("{Enter}");
    await waitForCondition(
      () =>
        mounted.host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset[
          "sceneCompleted"
        ] === "true",
    );

    expect(mounted.host.querySelector('[data-scene-live-region="polite"]')?.textContent).toContain(
      "All three plant cell organelles have been inspected.",
    );
  });

  it("completes the Three-Clue Exploration Game by pointer and keyboard at 320px, desktop, and scaled stage plus logical alternative", async () => {
    const program = mustCompileScene(createThreeClueGameFixture({ useManagedImage: true }));

    // 1. Scaled stage pointer completion across polygon, ellipse, and rect hotspots.
    await page.viewport(960, 720);
    const scaled = mountScene({ program }, { widthPx: 1024, stageScale: 0.72 });
    await waitForCondition(
      () => scaled.host.querySelector<HTMLImageElement>("img")?.complete === true,
    );

    const stage = requirePresent(scaled.host.querySelector<HTMLElement>("[data-scene-stage]"));
    const hot1 = buttonByLabel(scaled.host, "Examine papers on the writing desk");
    const hot2 = buttonByLabel(scaled.host, "Examine brass compass on the chart table");
    const hot3 = buttonByLabel(scaled.host, "Examine leather ledger on the bookshelf");
    const lock = buttonByLabel(scaled.host, "Review Case File");

    for (const target of [hot1, hot2, hot3, lock]) {
      assertHitAreaInsideStage(stage, target);
    }

    // Locked Case File shows hint first.
    await userEvent.click(lock);
    await waitForCondition(
      () => scaled.host.querySelector(`[data-scene-object-id="${CLUE_IDS.hint}"]`) !== null,
    );

    // Click polygon, ellipse, and rect clue hotspots then solve case.
    await userEvent.click(hot1);
    await userEvent.click(hot2);
    await userEvent.click(hot3);
    await userEvent.click(lock);

    await waitForCondition(
      () =>
        scaled.host.querySelector(`[data-scene-object-id="${CLUE_IDS.synthesis}"]`) !== null &&
        scaled.host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset[
          "sceneCompleted"
        ] === "true",
    );
    expect(
      scaled.host.querySelector('[data-scene-live-region="assertive"]')?.textContent,
    ).toContain("Case solved!");
    scaled.root.unmount();
    scaled.host.remove();

    // 2. 320px logical alternative keyboard completion of the clue game.
    await page.viewport(320, 720);
    const mobile = mountScene({ program, defaultViewMode: "logical" }, { widthPx: 304 });
    await waitForCondition(() => mobile.host.querySelector("[data-scene-logical-view]") !== null);

    // Audio transcript is visible in the logical alternative.
    expect(mobile.host.textContent).toContain("Two low foghorn blasts");

    for (const label of [
      "Examine papers on the writing desk",
      "Examine brass compass on the chart table",
      "Examine leather ledger on the bookshelf",
      "Review Case File",
    ]) {
      const btn = buttonByLabel(mobile.host, label);
      btn.focus();
      await userEvent.keyboard("{Enter}");
    }

    await waitForCondition(
      () =>
        mobile.host.querySelector<HTMLElement>("[data-scene-renderer]")?.dataset[
          "sceneCompleted"
        ] === "true" &&
        document.activeElement?.getAttribute("data-scene-object-id") === CLUE_IDS.synthesis,
    );
    mobile.root.unmount();
    mobile.host.remove();

    // 3. Desktop live responsive resize (desktop -> 320px -> desktop) preserves hit areas and readingOrder Tab order.
    await page.viewport(1280, 800);
    const desktop = mountScene({ program }, { widthPx: 1000 });
    await waitForCondition(
      () => desktop.host.querySelector<HTMLImageElement>("img")?.complete === true,
    );

    const desktopStage = requirePresent(
      desktop.host.querySelector<HTMLElement>("[data-scene-stage]"),
    );
    const hot1Desktop = buttonByLabel(desktop.host, "Examine papers on the writing desk");
    const desktopStageRect = desktopStage.getBoundingClientRect();
    const desktopHot1Rect = hot1Desktop.getBoundingClientRect();
    const desktopRelX = (desktopHot1Rect.left - desktopStageRect.left) / desktopStageRect.width;

    // Resize the same mounted instance to 320px mobile width without remounting.
    await page.viewport(320, 720);
    desktop.host.style.width = "304px";
    await nextFrame();
    await nextFrame();

    const narrowStageRect = desktopStage.getBoundingClientRect();
    const narrowHot1Rect = hot1Desktop.getBoundingClientRect();
    const narrowRelX = (narrowHot1Rect.left - narrowStageRect.left) / narrowStageRect.width;
    expect(narrowStageRect.width).toBeLessThan(310);
    expect(narrowRelX).toBeCloseTo(desktopRelX, 2);
    assertHitAreaInsideStage(desktopStage, hot1Desktop);

    // Click works after live resize and Tab order follows readingOrder across hotspots.
    await userEvent.click(hot1Desktop);
    await waitForCondition(
      () => desktop.host.querySelector(`[data-scene-object-id="${CLUE_IDS.card1}"]`) !== null,
    );
    hot1Desktop.focus();
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Examine brass compass on the chart table",
    );
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Examine leather ledger on the bookshelf",
    );
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Review Case File");
  });

  it("keeps a scaled group’s pin and card attached to the SVG connector", async () => {
    await page.viewport(1200, 800);
    const scene = createLabelledDiagramFixture({
      motionTracks: [
        {
          id: EmbeddedDataIdSchema.parse("grpScale0001"),
          property: "scale",
          targetObjectId: DIAGRAM_IDS.groupNucleus,
          keyframes: [
            { atMs: 0, value: 0.75 },
            { atMs: 1000, value: 1 },
          ],
        },
      ],
    });
    const mounted = mountScene({ scene, motionMode: "normal" }, { widthPx: 1100, stageScale: 0.8 });
    const pin = () =>
      mounted.host.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.pinNucleus}"]`);
    await waitForCondition(() => pin() !== null);
    await userEvent.click(requirePresent(pin()));
    const path = () =>
      mounted.host.querySelector<SVGPathElement>(
        `[data-scene-object-id="${DIAGRAM_IDS.pathNucleus}"] path`,
      );
    await waitForCondition(() => path() !== null);
    const connector = requirePresent(path());
    const screenPoint = (length: number) =>
      connector.getPointAtLength(length).matrixTransform(requirePresent(connector.getScreenCTM()));
    const start = screenPoint(0);
    const end = screenPoint(connector.getTotalLength());
    const rect = requirePresent(pin()).getBoundingClientRect();
    const card = requirePresent(
      mounted.host.querySelector<HTMLElement>(
        `[data-scene-object-id="${DIAGRAM_IDS.cardNucleus}"]`,
      ),
    ).getBoundingClientRect();
    expect(Math.abs(rect.right - start.x)).toBeLessThan(1);
    expect(Math.abs(rect.top + rect.height / 2 - start.y)).toBeLessThan(1);
    expect(Math.abs(card.left - end.x)).toBeLessThan(1);
  });

  it.each(["stage", "logical"] as const)(
    "keeps keyboard focus visible across a zero-opacity hotspot cue in %s view",
    async (viewMode) => {
      const program = mustCompileScene(
        createLabelledDiagramFixture({
          motionTracks: [
            {
              id: EmbeddedDataIdSchema.parse("trkFcsHide01"),
              targetObjectId: DIAGRAM_IDS.pinNucleus,
              property: "opacity",
              keyframes: [
                { atMs: 0, value: 1 },
                { atMs: 500, value: 0 },
              ],
            },
          ],
        }),
      );
      const { clock, session } = createTestPlaybackSession(1000);
      try {
        const { host } = mountScene({
          program,
          playbackSource: createPortableScenePlaybackSourceFromSession(session),
          viewMode,
          motionMode: "normal",
        });
        await waitForCondition(() => host.querySelector("button[data-scene-object-id]"));
        const hotspot = buttonByLabel(host, "Inspect Nucleus");
        const wrapper = requirePresent(hotspot.parentElement);
        const outlineTarget = viewMode === "stage" ? wrapper : hotspot;

        buttonByLabel(host, "Logical alternative").focus();
        await userEvent.tab();
        expect(document.activeElement).toBe(hotspot);

        session.play();
        clock.advanceBy(600);
        await waitForCondition(() => hotspot.dataset["sceneOpacity"] === "0");
        expect(document.activeElement).toBe(hotspot);
        expect(hotspot.matches(":focus-visible")).toBe(true);
        expect(getComputedStyle(wrapper).opacity).toBe("1");
        expect(getComputedStyle(outlineTarget).outlineStyle).toBe("solid");
        expect(getComputedStyle(outlineTarget).outlineWidth).toBe("2px");

        await userEvent.tab();
        expect(document.activeElement).toBe(buttonByLabel(host, "Inspect Mitochondrion"));
        expect(hotspot.dataset["sceneOpacity"]).toBe("0");
        expect(getComputedStyle(wrapper).opacity).toBe(viewMode === "stage" ? "0" : "1");
        expect(getComputedStyle(outlineTarget).outlineStyle).toBe("none");
      } finally {
        session.dispose();
      }
    },
  );

  it("samples a slide Surface clock across play, pause, and reverse seek, exposes reduced-motion final state, and renders named missing-media fallbacks", async () => {
    await page.viewport(1280, 800);
    const timedProgram = mustCompileScene(createTimedLabelledDiagramFixture());
    const { clock, session } = createTestPlaybackSession(1000);
    const playbackSource = createPortableScenePlaybackSourceFromSession(session);

    const mounted = mountScene(
      { program: timedProgram, playbackSource, motionMode: "normal" },
      { widthPx: 1000 },
    );

    const findBanner = () =>
      mounted.host.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.banner}"]`);
    await waitForCondition(() => findBanner() !== null);
    const banner = () => requirePresent(findBanner());
    expect(Number(getComputedStyle(banner()).opacity)).toBeCloseTo(1, 2);

    // Play enters (0, "after-actions") -> track starts at opacity 0, ty 40.
    session.play();
    await waitForCondition(() => Number(banner().dataset["sceneTy"]) === 40);
    expect(Number(getComputedStyle(banner()).opacity)).toBeCloseTo(0, 2);

    // Advance to 700ms -> pause.
    clock.advanceBy(700);
    session.pause();
    await waitForCondition(() => Number(banner().dataset["sceneOpacity"]) > 0.45);
    expect(Number(getComputedStyle(banner()).opacity)).toBeCloseTo(0.5, 1);

    // Advancing clock while paused keeps scene frozen.
    clock.advanceBy(250);
    await nextFrame();
    expect(Number(banner().dataset["sceneOpacity"])).toBeCloseTo(0.5, 2);

    // Reverse seek back to 100ms restores earlier motion sample.
    const reverseTarget = session.resolveSeekPosition(100);
    if (reverseTarget.isErr()) throw new Error("Expected valid seek position.");
    session.seek(reverseTarget.value);
    await waitForCondition(() => Number(banner().dataset["sceneTy"]) > 35);
    expect(Number(getComputedStyle(banner()).opacity)).toBeCloseTo(0, 2);

    // Switching to reduced-motion exposes final settled information at t=100ms and disables pulse animation.
    mounted.rerender({
      program: timedProgram,
      playbackPosition: createPresentationPlaybackPosition(100, "after-actions"),
      motionMode: "reduced-motion",
    });
    await waitForCondition(() => Number(banner().dataset["sceneOpacity"]) === 1);
    expect(Number(getComputedStyle(banner()).opacity)).toBeCloseTo(1, 2);

    await userEvent.click(buttonByLabel(mounted.host, "Inspect Chloroplast"));
    const chloroCard = requirePresent(
      mounted.host.querySelector<HTMLElement>(`[data-scene-object-id="${DIAGRAM_IDS.cardChloro}"]`),
    );
    expect(getComputedStyle(chloroCard).animationName).toBe("none");

    mounted.root.unmount();
    mounted.host.remove();
    session.dispose();

    // Missing media renders named fallbacks with accessible names and alt/transcript preserved.
    const clueProgram = mustCompileScene(createThreeClueGameFixture({ useManagedImage: true }));
    const fallbackMount = mountScene(
      {
        program: clueProgram,
        mediaPort: createTestMediaPort({
          "media-harbourmaster-study-v1": new Error("404 missing"),
          "media-harbour-watch-bell-audio-v1": new Error("404 missing"),
        }),
      },
      { widthPx: 1000 },
    );

    await waitForCondition(
      () =>
        fallbackMount.host.querySelector(
          '[role="img"][aria-label="Harbourmaster\'s Study illustration — Image unavailable"]',
        ) !== null &&
        fallbackMount.host.querySelector(
          '[role="region"][aria-label="Harbour watch audio recording — Audio unavailable"]',
        ) !== null,
    );
    expect(fallbackMount.host.textContent).toContain("Harbourmaster's Study illustration");
    expect(fallbackMount.host.textContent).toContain("Image unavailable");
    expect(fallbackMount.host.textContent).toContain("Harbour watch audio recording");
    expect(fallbackMount.host.textContent).toContain("Audio unavailable");
    expect(fallbackMount.host.textContent).toContain("Two low foghorn blasts");
  });

  it("releases subscriptions and pending media work on unmount and supports clean repeat mounts", async () => {
    await page.viewport(1280, 800);
    const timedProgram = mustCompileScene(createTimedLabelledDiagramFixture());
    const { session } = createTestPlaybackSession(1000);
    const baseSource = createPortableScenePlaybackSourceFromSession(session);

    let activeSubscriptions = 0;
    const trackedSource: PortableScenePlaybackSource = {
      getPosition: () => baseSource.getPosition(),
      subscribe: (listener) => {
        activeSubscriptions += 1;
        const unsubscribe = baseSource.subscribe(listener);
        return () => {
          activeSubscriptions -= 1;
          unsubscribe();
        };
      },
    };

    let resolveFirstMedia!: (url: string) => void;
    let firstMount = mountScene(
      {
        program: timedProgram,
        playbackSource: trackedSource,
        mediaPort: {
          resolve: () =>
            new Promise<string>((resolve) => {
              resolveFirstMedia = resolve;
            }),
        },
      },
      { widthPx: 900 },
    );

    await waitForCondition(() => activeSubscriptions === 1);
    const firstTitleId = requirePresent(
      firstMount.host.querySelector<HTMLElement>(".sc-scene__title"),
    ).id;

    firstMount.root.unmount();
    firstMount.host.remove();
    expect(activeSubscriptions).toBe(0);

    // Resolving in-flight media after unmount must be a clean no-op.
    resolveFirstMedia(TEST_IMAGE_DATA_URL);
    await nextFrame();

    // Repeat mount works cleanly with fresh subscription and fresh instance DOM IDs.
    firstMount = mountScene(
      { program: timedProgram, playbackSource: trackedSource },
      { widthPx: 900 },
    );
    await waitForCondition(
      () =>
        activeSubscriptions === 1 &&
        firstMount.host.querySelector<HTMLImageElement>("img")?.complete === true,
    );
    const secondTitleId = requirePresent(
      firstMount.host.querySelector<HTMLElement>(".sc-scene__title"),
    ).id;
    expect(secondTitleId).not.toBe(firstTitleId);

    await userEvent.click(buttonByLabel(firstMount.host, "Inspect Nucleus"));
    await waitForCondition(
      () =>
        firstMount.host.querySelector(`[data-scene-object-id="${DIAGRAM_IDS.cardNucleus}"]`) !==
        null,
    );

    firstMount.root.unmount();
    firstMount.host.remove();
    expect(activeSubscriptions).toBe(0);
    session.dispose();
  });

  it("matches author scene.objects paint order across media, SVG paths, cards, and hotspots while keeping readingOrder DOM and Tab order independent", async () => {
    await page.viewport(1280, 800);
    const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
    const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

    const ids = {
      scene: dataId("scnPnt000001"),
      varBack: dataId("varPntBak001"),
      varFront: dataId("varPntFrt001"),
      mediaBase: dataId("objPntImg001"),
      decPathLow: dataId("objPntDP0001"),
      hotspotA: dataId("objPntHot001"),
      cardOverlay: dataId("objPntCrd001"),
      infoPathMid: dataId("objPntIP0001"),
      mediaFront: dataId("objPntImg002"),
      decPathHigh: dataId("objPntDP0002"),
      hotspotB: dataId("objPntHot002"),
      cardBack: dataId("objPntCrd002"),
    } as const;

    // Geometry layout (stage 1000x500):
    // - hotspotA: rect x=100..300, y=100..260 (left half overlaps hotspotB; right half overlaps cardOverlay)
    // - hotspotB: rect x=100..200, y=100..260 (overlaps left half of hotspotA at center (150, 180))
    // - cardOverlay: rect x=210..340, y=100..260 (overlaps right half of hotspotA at (255, 180))
    // - cardBack: rect x=420..620, y=100..260 (overlaps mediaFront at (520, 180))
    // - mediaFront: rect x=420..620, y=100..260 (same box as cardBack)
    const objectDefs: Record<string, PortableSceneV1["objects"][number]> = {
      [ids.mediaBase]: {
        kind: "media",
        mediaType: "image",
        id: ids.mediaBase,
        source: { mode: "managed", mediaId: "media-paint-order-v1" },
        bounds: { x: 20, y: 20, width: 960, height: 460 },
        fit: "cover",
        decorative: true,
        initialVisibility: "visible",
      },
      [ids.decPathLow]: {
        kind: "path",
        id: ids.decPathLow,
        commands: [
          { kind: "move-to", x: 100, y: 180 },
          { kind: "line-to", x: 620, y: 180 },
        ],
        stroke: {
          tone: "accent",
          width: 4,
          style: "solid",
          lineCap: "round",
          markerStart: "none",
          markerEnd: "arrow",
        },
        decorative: true,
        initialVisibility: "visible",
      },
      [ids.hotspotA]: {
        kind: "hotspot",
        id: ids.hotspotA,
        accessibleName: "Hotspot A",
        geometry: { kind: "rect", bounds: { x: 100, y: 100, width: 200, height: 160 } },
        visualStyle: "badge",
        tone: "accent",
        badgeText: "A",
        initialVisibility: "visible",
      },
      [ids.cardOverlay]: {
        kind: "content",
        id: ids.cardOverlay,
        accessibleName: "Overlay card",
        contentNodeId: nodeId("cntPntCrd001"),
        bounds: { x: 210, y: 100, width: 130, height: 160 },
        presentation: "card",
        tone: "info",
        initialVisibility: "visible",
      },
      [ids.infoPathMid]: {
        kind: "path",
        id: ids.infoPathMid,
        accessibleName: "Informative path",
        commands: [
          { kind: "move-to", x: 120, y: 120 },
          { kind: "line-to", x: 320, y: 240 },
        ],
        stroke: {
          tone: "info",
          width: 4,
          style: "dashed",
          lineCap: "round",
          markerStart: "dot",
          markerEnd: "none",
        },
        decorative: false,
        initialVisibility: "visible",
      },
      [ids.cardBack]: {
        kind: "content",
        id: ids.cardBack,
        accessibleName: "Back card",
        contentNodeId: nodeId("cntPntCrd002"),
        bounds: { x: 420, y: 100, width: 200, height: 160 },
        presentation: "card",
        tone: "neutral",
        initialVisibility: "visible",
      },
      [ids.mediaFront]: {
        kind: "media",
        mediaType: "image",
        id: ids.mediaFront,
        source: { mode: "managed", mediaId: "media-paint-order-v1" },
        bounds: { x: 420, y: 100, width: 200, height: 160 },
        fit: "cover",
        decorative: false,
        accessibleName: "Foreground illustration",
        alt: "Foreground illustration",
        initialVisibility: "visible",
      },
      [ids.decPathHigh]: {
        kind: "path",
        id: ids.decPathHigh,
        commands: [
          { kind: "move-to", x: 100, y: 150 },
          { kind: "line-to", x: 300, y: 150 },
        ],
        stroke: {
          tone: "success",
          width: 4,
          style: "solid",
          lineCap: "round",
          markerStart: "none",
          markerEnd: "arrow",
        },
        decorative: true,
        initialVisibility: "visible",
      },
      [ids.hotspotB]: {
        kind: "hotspot",
        id: ids.hotspotB,
        accessibleName: "Hotspot B",
        geometry: { kind: "rect", bounds: { x: 100, y: 100, width: 100, height: 160 } },
        visualStyle: "badge",
        tone: "success",
        badgeText: "B",
        initialVisibility: "visible",
      },
    };

    const buildScene = (
      objectOrder: readonly (typeof ids)[keyof typeof ids][],
      readingOrder: readonly (typeof ids)[keyof typeof ids][],
    ): PortableSceneV1 => ({
      schemaVersion: 1,
      id: ids.scene,
      accessibleName: "Paint vs Reading Order Scene",
      accessibleDescription: "Overlap hit testing and keyboard navigation independence.",
      stage: { width: 1000, height: 500 },
      contentNodes: [
        {
          id: nodeId("cntPntCrd001"),
          document: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Overlay card text" }] },
            ],
          },
        },
        {
          id: nodeId("cntPntCrd002"),
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Back card text" }] }],
          },
        },
      ],
      stateVariables: [
        { kind: "boolean", id: ids.varBack, label: "Hotspot A clicked", initialValue: false },
        { kind: "boolean", id: ids.varFront, label: "Hotspot B clicked", initialValue: false },
      ],
      objects: objectOrder.map((id) => requirePresent(objectDefs[id])),
      readingOrder: [...readingOrder],
      triggers: [
        {
          id: dataId("trgPntHot001"),
          when: { kind: "activate", sourceObjectId: ids.hotspotA },
          conditions: [],
          actions: [
            { kind: "set-state", variableId: ids.varBack, value: true },
            { kind: "announce", message: "Activated Hotspot A", politeness: "polite" },
          ],
        },
        {
          id: dataId("trgPntHot002"),
          when: { kind: "activate", sourceObjectId: ids.hotspotB },
          conditions: [],
          actions: [
            { kind: "set-state", variableId: ids.varFront, value: true },
            { kind: "announce", message: "Activated Hotspot B", politeness: "polite" },
          ],
        },
      ],
      completion: { rule: { kind: "none" } },
    });

    // Initial:
    // Paint order (scene.objects): mediaBase(1) < decPathLow(2) < hotspotA(3) < cardOverlay(4) < infoPathMid(5) < cardBack(6) < mediaFront(7) < hotspotB(8) < decPathHigh(9)
    // Reading order: hotspotA BEFORE hotspotB (opposite of paint), cardOverlay, infoPathMid, mediaFront, cardBack
    const initialObjects = [
      ids.mediaBase,
      ids.decPathLow,
      ids.hotspotA,
      ids.cardOverlay,
      ids.infoPathMid,
      ids.cardBack,
      ids.mediaFront,
      ids.hotspotB,
      ids.decPathHigh,
    ] as const;
    const initialReading = [
      ids.hotspotA,
      ids.hotspotB,
      ids.cardOverlay,
      ids.infoPathMid,
      ids.mediaFront,
      ids.cardBack,
    ] as const;

    const mounted = mountScene(
      { program: mustCompileScene(buildScene(initialObjects, initialReading)) },
      { widthPx: 1000 },
    );

    await waitForCondition(
      () => mounted.host.querySelectorAll<HTMLImageElement>("img").length === 2,
    );

    const stage = () =>
      requirePresent(mounted.host.querySelector<HTMLElement>("[data-scene-stage]"));
    const stagePoint = (stageX: number, stageY: number) => {
      const rect = stage().getBoundingClientRect();
      return {
        x: rect.left + (stageX / 1000) * rect.width,
        y: rect.top + (stageY / 500) * rect.height,
      };
    };
    const hitObjectIdAt = (stageX: number, stageY: number): string | null => {
      const { x, y } = stagePoint(stageX, stageY);
      const hit = document.elementFromPoint(x, y);
      return hit?.closest("[data-scene-object-id]")?.getAttribute("data-scene-object-id") ?? null;
    };
    const layerFor = (id: string): Element => {
      const el = requirePresent(mounted.host.querySelector(`[data-scene-object-id="${id}"]`));
      if (el instanceof SVGGElement) return requirePresent(el.closest("svg"));
      if (el.classList.contains("sc-scene__hotspot-button"))
        return requirePresent(el.parentElement);
      return el;
    };

    const hitStackObjectIdsAt = (stageX: number, stageY: number): string[] => {
      const { x, y } = stagePoint(stageX, stageY);
      const seen = new Set<string>();
      const idsAtPoint: string[] = [];
      for (const el of document.elementsFromPoint(x, y)) {
        const objId = el.closest("[data-scene-object-id]")?.getAttribute("data-scene-object-id");
        if (objId && !seen.has(objId)) {
          seen.add(objId);
          idsAtPoint.push(objId);
        }
      }
      return idsAtPoint;
    };

    // 1. Computed z-index strictly matches scene.objects order (including SVG paths, media, cards, hotspots).
    for (const [index, id] of initialObjects.entries()) {
      expect(getComputedStyle(layerFor(id)).zIndex).toBe(String(index + 1));
    }
    expect(layerFor(ids.decPathLow)).not.toBe(layerFor(ids.decPathHigh));
    expect(getComputedStyle(layerFor(ids.decPathHigh)).pointerEvents).toBe("none");

    // 2. Real Chromium overlap hit testing:
    // - (150, 180): hotspotB (z=8) stacks strictly above hotspotA (z=3), and decPathHigh (z=9, pointer-events:none) does not block hotspotB.
    expect(hitObjectIdAt(150, 180)).toBe(ids.hotspotB);
    expect(hitStackObjectIdsAt(150, 180).slice(0, 2)).toEqual([ids.hotspotB, ids.hotspotA]);
    // - (255, 180): cardOverlay (z=4) beats hotspotA (z=3) even though hotspotA is a hotspot!
    expect(hitObjectIdAt(255, 180)).toBe(ids.cardOverlay);
    expect(hitStackObjectIdsAt(255, 180).slice(0, 2)).toEqual([ids.cardOverlay, ids.hotspotA]);
    // - (520, 180): mediaFront (z=7) beats cardBack (z=6) even though cardBack is a card!
    expect(hitObjectIdAt(520, 180)).toBe(ids.mediaFront);
    expect(hitStackObjectIdsAt(520, 180).slice(0, 2)).toEqual([ids.mediaFront, ids.cardBack]);

    // Real pointer click on Hotspot B (which sits over Hotspot A) activates Hotspot B.
    await userEvent.click(buttonByLabel(mounted.host, "Hotspot B"));
    await waitForCondition(
      () =>
        mounted.host.querySelector('[data-scene-live-region="polite"]')?.textContent ===
        "Activated Hotspot B",
    );

    // 3. Real keyboard Tab sequence follows readingOrder (Hotspot A -> Hotspot B), independent of paint order.
    const viewButtons = mounted.host.querySelectorAll<HTMLButtonElement>(".sc-scene__view-button");
    requirePresent(viewButtons[1]).focus();
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotA);
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotB);

    // 4. Independent paint-order change ONLY (keep readingOrder identical):
    // Move hotspotA above both hotspotB and cardOverlay, move cardBack above mediaFront, and move decPathLow above cardOverlay.
    const swappedPaintObjects = [
      ids.mediaBase,
      ids.hotspotB,
      ids.cardOverlay,
      ids.decPathLow,
      ids.infoPathMid,
      ids.mediaFront,
      ids.cardBack,
      ids.decPathHigh,
      ids.hotspotA,
    ] as const;
    mounted.rerender({
      program: mustCompileScene(buildScene(swappedPaintObjects, initialReading)),
    });
    await nextFrame();

    for (const [index, id] of swappedPaintObjects.entries()) {
      expect(getComputedStyle(layerFor(id)).zIndex).toBe(String(index + 1));
    }
    expect(hitObjectIdAt(150, 180)).toBe(ids.hotspotA);
    expect(hitObjectIdAt(255, 180)).toBe(ids.hotspotA);
    expect(hitObjectIdAt(520, 180)).toBe(ids.cardBack);

    // Clicking the overlap target now activates Hotspot A.
    await userEvent.click(buttonByLabel(mounted.host, "Hotspot A"));
    await waitForCondition(
      () =>
        mounted.host.querySelector('[data-scene-live-region="polite"]')?.textContent ===
        "Activated Hotspot A",
    );

    // Keyboard Tab sequence stays in readingOrder (Hotspot A -> Hotspot B).
    requirePresent(viewButtons[1]).focus();
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotA);
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotB);

    // 5. Independent readingOrder change ONLY (keep scene.objects identical):
    const swappedReading = [
      ids.hotspotB,
      ids.hotspotA,
      ids.cardOverlay,
      ids.infoPathMid,
      ids.mediaFront,
      ids.cardBack,
    ] as const;
    mounted.rerender({
      program: mustCompileScene(buildScene(swappedPaintObjects, swappedReading)),
    });
    await nextFrame();

    // Paint z-index and overlap hit testing stay identical.
    expect(hitObjectIdAt(150, 180)).toBe(ids.hotspotA);
    expect(hitObjectIdAt(255, 180)).toBe(ids.hotspotA);
    expect(hitObjectIdAt(520, 180)).toBe(ids.cardBack);

    // Keyboard Tab sequence now follows the updated readingOrder (Hotspot B -> Hotspot A).
    requirePresent(viewButtons[1]).focus();
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotB);
    await userEvent.tab();
    expect(document.activeElement?.getAttribute("data-scene-object-id")).toBe(ids.hotspotA);
  });

  it("prevents stale pending focus leaks on hide/toggle-to-hidden with focus and provides hover + keyboard inspect parity in logical view", async () => {
    await page.viewport(1024, 760);
    const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
    const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

    const ids = {
      scene: dataId("scnPar000001"),
      hideWithFocus: dataId("objParHid001"),
      toggleWithFocus: dataId("objParTog001"),
      showOnly: dataId("objParShw001"),
      card: dataId("objParCrd001"),
      hoverHotspot: dataId("objParHov001"),
      keyHotspot: dataId("objParKey001"),
      hoverCard: dataId("objParCrd002"),
      keyCard: dataId("objParCrd003"),
    } as const;

    const program = mustCompileScene({
      schemaVersion: 1,
      id: ids.scene,
      accessibleName: "Focus And Inspect Parity Scene",
      accessibleDescription:
        "Checks hidden focus non-leak and hover/keyboard inspect parity in stage and logical views.",
      stage: { width: 960, height: 540 },
      contentNodes: [
        {
          id: nodeId("cntParCrd001"),
          document: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Toggleable card" }] }],
          },
        },
        {
          id: nodeId("cntParCrd002"),
          document: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Hovered inspect note" }] },
            ],
          },
        },
        {
          id: nodeId("cntParCrd003"),
          document: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Keyboard inspect note" }] },
            ],
          },
        },
      ],
      stateVariables: [],
      objects: [
        {
          kind: "hotspot",
          id: ids.hideWithFocus,
          accessibleName: "Hide with focus",
          geometry: { kind: "rect", bounds: { x: 24, y: 24, width: 150, height: 48 } },
          visualStyle: "badge",
          tone: "warning",
          badgeText: "Hide",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.toggleWithFocus,
          accessibleName: "Toggle with focus",
          geometry: { kind: "rect", bounds: { x: 190, y: 24, width: 150, height: 48 } },
          visualStyle: "badge",
          tone: "accent",
          badgeText: "Toggle",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.showOnly,
          accessibleName: "Show without focus",
          geometry: { kind: "rect", bounds: { x: 356, y: 24, width: 170, height: 48 } },
          visualStyle: "badge",
          tone: "info",
          badgeText: "Show",
          initialVisibility: "visible",
        },
        {
          kind: "content",
          id: ids.card,
          accessibleName: "Toggleable card",
          contentNodeId: nodeId("cntParCrd001"),
          bounds: { x: 24, y: 100, width: 320, height: 96 },
          presentation: "card",
          tone: "neutral",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.hoverHotspot,
          accessibleName: "Hover inspect hotspot",
          geometry: { kind: "rect", bounds: { x: 24, y: 230, width: 180, height: 48 } },
          visualStyle: "badge",
          tone: "accent",
          badgeText: "Hover",
          initialVisibility: "visible",
        },
        {
          kind: "hotspot",
          id: ids.keyHotspot,
          accessibleName: "Keyboard inspect hotspot",
          geometry: { kind: "rect", bounds: { x: 224, y: 230, width: 200, height: 48 } },
          visualStyle: "badge",
          tone: "info",
          badgeText: "Key I",
          initialVisibility: "visible",
        },
        {
          kind: "content",
          id: ids.hoverCard,
          accessibleName: "Hover inspect note",
          contentNodeId: nodeId("cntParCrd002"),
          bounds: { x: 24, y: 310, width: 280, height: 96 },
          presentation: "callout",
          tone: "accent",
          initialVisibility: "hidden",
        },
        {
          kind: "content",
          id: ids.keyCard,
          accessibleName: "Keyboard inspect note",
          contentNodeId: nodeId("cntParCrd003"),
          bounds: { x: 330, y: 310, width: 280, height: 96 },
          presentation: "callout",
          tone: "info",
          initialVisibility: "hidden",
        },
      ],
      readingOrder: [
        ids.hideWithFocus,
        ids.toggleWithFocus,
        ids.showOnly,
        ids.card,
        ids.hoverHotspot,
        ids.hoverCard,
        ids.keyHotspot,
        ids.keyCard,
      ],
      triggers: [
        {
          id: dataId("trgParHid001"),
          when: { kind: "activate", sourceObjectId: ids.hideWithFocus },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.card, visibility: "hidden" },
            { kind: "focus", targetObjectId: ids.card },
          ],
        },
        {
          id: dataId("trgParTog001"),
          when: { kind: "activate", sourceObjectId: ids.toggleWithFocus },
          conditions: [],
          actions: [
            { kind: "toggle-visibility", targetObjectId: ids.card },
            { kind: "focus", targetObjectId: ids.card },
          ],
        },
        {
          id: dataId("trgParShw001"),
          when: { kind: "activate", sourceObjectId: ids.showOnly },
          conditions: [],
          actions: [{ kind: "set-visibility", targetObjectId: ids.card, visibility: "visible" }],
        },
        {
          id: dataId("trgParHov001"),
          when: { kind: "inspect", sourceObjectId: ids.hoverHotspot },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.hoverCard, visibility: "visible" },
            { kind: "announce", message: "Hover inspect opened.", politeness: "polite" },
          ],
        },
        {
          id: dataId("trgParKey001"),
          when: { kind: "inspect", sourceObjectId: ids.keyHotspot },
          conditions: [],
          actions: [
            { kind: "set-visibility", targetObjectId: ids.keyCard, visibility: "visible" },
            { kind: "announce", message: "Keyboard inspect opened.", politeness: "polite" },
          ],
        },
      ],
      completion: { rule: { kind: "none" } },
    });

    for (const mode of ["stage", "logical"] as const) {
      const mounted = mountScene({ program, defaultViewMode: mode }, { widthPx: 960 });
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.card}"]`) !== null,
      );

      // 1. Hide + focus must NOT leak focus onto the card when re-shown without focus.
      await userEvent.click(buttonByLabel(mounted.host, "Hide with focus"));
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.card}"]`) === null,
      );

      const showBtn = buttonByLabel(mounted.host, "Show without focus");
      await userEvent.click(showBtn);
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.card}"]`) !== null,
      );
      await nextFrame();
      expect(document.activeElement).toBe(showBtn);

      // 2. Toggle-to-hidden + focus must NOT leak focus onto the card when re-shown without focus.
      const toggleBtn = buttonByLabel(mounted.host, "Toggle with focus");
      await userEvent.click(toggleBtn);
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.card}"]`) === null,
      );

      await userEvent.click(showBtn);
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.card}"]`) !== null,
      );
      await nextFrame();
      expect(document.activeElement).toBe(showBtn);

      // 3. Hover and keyboard I inspect parity in both stage and logical views.
      const hoverBtn = buttonByLabel(mounted.host, "Hover inspect hotspot");
      await userEvent.hover(hoverBtn);
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.hoverCard}"]`) !== null,
      );

      const keyBtn = buttonByLabel(mounted.host, "Keyboard inspect hotspot");
      keyBtn.focus();
      await userEvent.keyboard(mode === "stage" ? "i" : "I");
      await waitForCondition(
        () => mounted.host.querySelector(`[data-scene-object-id="${ids.keyCard}"]`) !== null,
      );

      mounted.root.unmount();
      mounted.host.remove();
    }
  });
});
