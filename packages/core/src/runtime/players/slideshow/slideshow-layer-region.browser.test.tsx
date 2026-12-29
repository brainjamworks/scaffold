import {
  ScaffoldDocumentContentSchema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { documentCapabilityLookupsFromCapabilities } from "@/document/model/establishment";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { quizBlockDefinition } from "@/editor/blocks/assessment/quiz/quiz-definition";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import { tableBlockDefinition } from "@/editor/blocks/structured-content/table/table-definition";
import { prepareAuthorPreview } from "@/editor/shell/authoring/author-preview-preparation";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideTwoColumnsSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-two-columns";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { ScaffoldLearnerHostServices } from "@/host/contracts";
import type {
  CompiledSurfacePresentationTimeline,
  PresentationPreviewPlaybackPort,
} from "@/presentation/model";
import { createPresentationCueExecutor } from "@/runtime/presentation/presentation-cue-executor";
import { createVisualTargetResolver } from "@/runtime/presentation/visual/visual-target-resolver";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import {
  createSlideshowRuntimeProgramSource,
  ScaffoldAuthorPreviewApp,
} from "@/runtime/app/ScaffoldAuthorPreviewApp";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { SlideshowPlayer } from "./SlideshowPlayer";
import type { SlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";
import { requirePresent, requirePresentationSeek } from "./slideshow-test-fixtures";

const compositionProbe = vi.hoisted(() => ({
  current: null as SlideshowSurfaceRuntimeComposition | null,
  narrationAudio: null as HTMLAudioElement | null,
}));

vi.mock("./slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./slideshow-surface-runtime-composition")>();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition(
      input: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>[0],
    ) {
      const composition = actual.createSlideshowSurfaceRuntimeComposition({
        ...input,
        ...(compositionProbe.narrationAudio
          ? { createNarrationAudioElement: () => requirePresent(compositionProbe.narrationAudio) }
          : {}),
      });
      compositionProbe.current = composition;
      return composition;
    },
  };
});

const runtimeComposition = createCoreScaffoldRuntimeComposition();
// Native currentTime assignment, seek confirmation and RAF sampling are not sample-accurate.
// This matches the established narration fixture's controller bound plus busy Chromium frames.
const NATIVE_MEDIA_TOLERANCE_MS = 120;

let root: Root | null = null;
let host: HTMLElement | null = null;
let restoreMatchMedia: (() => void) | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  restoreMatchMedia?.();
  restoreMatchMedia = null;
  compositionProbe.current = null;
  compositionProbe.narrationAudio = null;
});

describe("Slideshow Region Layer playback", () => {
  it("compiles the published Region in the learner app and releases a real Layer switch", async () => {
    const fixture = regionDocument(createEmbeddedNodeId() as SurfaceId);
    host = document.createElement("div");
    host.style.cssText = "width:1024px;height:576px;";
    document.body.append(host);
    root = createRoot(host);
    root.render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "published-region",
          title: "Published Region",
          mode: "slideshow",
          publication: { status: "supported", learnerContent: fixture.content },
        }}
        composition={runtimeComposition}
        services={{}}
        slideshowSizing="contained"
      />,
    );
    const play = () =>
      requirePresent(host).querySelector<HTMLButtonElement>(
        'button[aria-label="Play presentation"]',
      );
    await waitForCondition(() => play()?.disabled === false);
    expect(requiredTarget(fixture.aCalloutId)).toHaveAttribute(
      "data-presentation-availability",
      "withheld",
    );
    requirePresent(play()).focus();
    await userEvent.keyboard("{Enter}");
    const continueButton = () =>
      Array.from(requirePresent(host).querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Continue presentation"),
      );
    await waitForCondition(() => continueButton());
    const layerA = requiredLayer(fixture.layerAId);
    const layerB = requiredLayer(fixture.layerBId);
    expectExclusiveLayer(layerA, layerB);
    expect(requiredTarget(fixture.aCalloutId)).toHaveAttribute(
      "data-presentation-availability",
      "available",
    );
    await userEvent.click(requirePresent(continueButton()));
    await waitForCondition(() => layerB.dataset.layerState === "active");
    expectExclusiveLayer(layerB, layerA);
  });

  it("keeps learner app transcript controls reachable in a narrow embedded player", async () => {
    const fixture = regionDocument(createEmbeddedNodeId() as SurfaceId);
    const source = { mode: "managed" as const, mediaId: "narration001" };
    const config = portableConfiguration(fixture);
    requirePresent(config.surfaces[0]).narration = {
      source,
      transcript: {
        source,
        language: "en-GB",
        cues: [
          { id: createEmbeddedDataId(), startMs: 0, endMs: 1500, text: "Listen to the opening." },
        ],
      },
    };
    requirePresent(requirePresent(requirePresent(fixture.content.content)[0]).attrs)[
      "presentation"
    ] = config;
    const sourceUrl = URL.createObjectURL(silentWave(3));
    try {
      host = document.createElement("div");
      host.style.width = "320px";
      document.body.append(host);
      root = createRoot(host);
      root.render(
        <ScaffoldLearnerApp
          bootstrap={{
            artifactId: "narrated-region",
            title: "Narrated Region",
            mode: "slideshow",
            publication: { status: "supported", learnerContent: fixture.content },
          }}
          composition={runtimeComposition}
          services={{ media: { resolve: async () => sourceUrl, upload: vi.fn() } }}
          slideshowSizing="embedded"
        />,
      );
      await waitForCondition(() =>
        requirePresent(host).querySelector('[aria-label="Show transcript"]'),
      );
      const toggle = requiredElement<HTMLButtonElement>(host, '[aria-label="Show transcript"]');
      toggle.focus();
      await userEvent.keyboard("{Enter}");
      const panel = requiredElement<HTMLElement>(host, '[aria-label="Narration transcript"]');
      expect(panel.textContent).toContain("Listen to the opening.");
      expect(panel.getAttribute("lang")).toBe("en-GB");
      const chrome = requiredElement<HTMLElement>(host, ".sc-slideshow-player__chrome");
      await Promise.all(
        chrome.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
      const bounds = chrome.getBoundingClientRect();
      for (const control of chrome.querySelectorAll("button")) {
        const rect = control.getBoundingClientRect();
        expect(rect.top).toBeGreaterThanOrEqual(bounds.top - 1);
        expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom + 1);
        expect(rect.left).toBeGreaterThanOrEqual(bounds.left - 1);
        expect(rect.right).toBeLessThanOrEqual(bounds.right + 1);
      }
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(toggle);
      expect(host.querySelector('[aria-label="Narration transcript"]')).toBeNull();
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  });

  it("holds A before the Wait, cuts to B at the same millisecond, switches automatically and reverses", async () => {
    const fixture = await mountRegionTracer();
    const composition = requiredPresentationComposition();
    const layerA = requiredLayer(fixture.layerAId);
    const layerB = requiredLayer(fixture.layerBId);
    const late = requiredTarget(fixture.aLateId);
    const callout = requiredTarget(fixture.aCalloutId);
    const simultaneous = requiredTarget(fixture.aSimultaneousId);
    const exitOnly = requiredTarget(fixture.aExitId);
    const untimed = paragraphByText("Untimed scrollable paragraph");
    const bCallout = requiredTarget(fixture.bCalloutId);
    const scroll = requiredElement<HTMLElement>(
      requirePresent(host),
      '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
    );
    const canvas = requiredElement<HTMLElement>(
      requirePresent(host),
      ".sc-slideshow-player__canvas",
    );
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(
      fixture.editor,
    ).coordinator;

    expectExclusiveLayer(layerA, layerB);
    expect(late).toHaveAttribute("data-presentation-availability", "withheld");
    expect(callout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(simultaneous).toHaveAttribute("data-presentation-availability", "withheld");
    expect(exitOnly).toHaveAttribute("data-presentation-availability", "available");
    expect(untimed).not.toHaveAttribute("data-presentation-availability");
    expect(untimed).not.toHaveAttribute("aria-hidden");
    expect(untimed).not.toHaveAttribute("inert");
    expect(untimed.getBoundingClientRect().height).toBeGreaterThan(0);
    const reservedHeights = [late, callout, simultaneous].map(
      (element) => element.getBoundingClientRect().height,
    );
    expect(reservedHeights.every((height) => height > 0)).toBe(true);
    expect(
      callout.getBoundingClientRect().top - late.getBoundingClientRect().bottom,
    ).toBeGreaterThan(0);
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
    expect(getComputedStyle(layerA).overflowY).not.toBe("auto");
    const reservedPositions = positionsWithinScroll(
      scroll,
      late,
      callout,
      simultaneous,
      exitOnly,
      untimed,
    );
    await expect(coordinator.activate(fixture.aExitId, semanticOptions())).resolves.toEqual({
      kind: "reached",
      requestedId: fixture.aExitId,
    });
    await expect(coordinator.activate(fixture.bCalloutId, semanticOptions())).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.bCalloutId,
      ownerId: fixture.regionId,
      childId: fixture.layerBId,
      nearestReachableOwnerId: fixture.regionId,
      reason: "hidden-layer-ancestor",
    });

    const execute = vi.fn(async () => Result.ok());
    const getBinding = vi.fn(() => ({
      ownerId: fixture.aExitId,
      commandExecutor: { execute },
    }));
    const cueExecutor = createPresentationCueExecutor({
      semanticTargets: coordinator,
      controlBindings: { get: getBinding },
      origin: "configured-presentation",
    });
    await expect(
      cueExecutor.execute({
        command: {
          kind: "target-command",
          ownerId: fixture.aExitId,
          targetId: fixture.aExitId,
          type: "review-probe",
        },
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ kind: "succeeded" });
    expect(getBinding).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledOnce();

    await expectAppliedSeek(composition, 500);
    expect(callout).toHaveAttribute("data-presentation-availability", "available");
    expect(simultaneous).toHaveAttribute("data-presentation-availability", "available");
    expect(late).toHaveAttribute("data-presentation-availability", "withheld");
    expect(
      [late, callout, simultaneous].map((element) => element.getBoundingClientRect().height),
    ).toEqual(reservedHeights);
    expectPositionsWithinScroll(
      scroll,
      reservedPositions,
      late,
      callout,
      simultaneous,
      exitOnly,
      untimed,
    );

    await expectAppliedSeek(composition, 900);
    expect(Number.parseFloat(exitOnly.style.opacity)).toBeGreaterThan(0);
    expect(Number.parseFloat(exitOnly.style.opacity)).toBeLessThan(1);
    expectPositionsWithinScroll(
      scroll,
      reservedPositions,
      late,
      callout,
      simultaneous,
      exitOnly,
      untimed,
    );
    const started = await composition.presentationControls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}.`);
    await waitForCondition(() => {
      const snapshot = composition.presentationControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
    });
    expect(composition.presentationControls.getSnapshot()).toMatchObject({
      phase: "held",
      position: { timeMs: 1_000, side: "before-actions" },
    });
    expectExclusiveLayer(layerA, layerB);
    expect(canvas).toHaveAttribute("data-content-interaction", "enabled");
    expect(canvas).not.toHaveAttribute("inert");
    const link = requiredElement<HTMLAnchorElement>(
      requirePresent(host),
      'a[href="#region-manual-hold"]',
    );
    expect(link.closest("[inert]")).toBeNull();
    scroll.scrollTop = 0;
    link.focus();
    await nextFrame();
    expect(document.activeElement).toBe(link);
    expect(scroll.scrollTop).toBeGreaterThan(0);

    const released = await composition.presentationControls.advance();
    if (released.isErr())
      throw new Error(`Expected Continue to succeed: ${released.error.reason}.`);
    await waitForCondition(() => layerB.dataset["layerState"] === "active");
    expect(composition.presentationControls.getSnapshot().position).toEqual({
      timeMs: 1_000,
      side: "after-actions",
    });
    expectExclusiveLayer(layerB, layerA);
    expect(layerA.getClientRects()).toHaveLength(0);
    expect(exitOnly.closest('[data-layer-state="inactive"]')).toBe(layerA);
    expect(layerA).toHaveAttribute("inert");
    expect(layerA.contains(exitOnly)).toBe(true);
    expect(
      composition.presentationVisualRuntime?.getLatestApplicationReport().unavailableTargets,
    ).toContainEqual({ targetId: fixture.aExitId, reason: "owner-view-inactive" });
    expect(exitOnly.style.opacity).toBe("");
    await expect(coordinator.activate(fixture.bCalloutId, semanticOptions())).resolves.toEqual({
      kind: "reached",
      requestedId: fixture.bCalloutId,
    });
    await expect(coordinator.activate(fixture.aExitId, semanticOptions())).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.aExitId,
      ownerId: fixture.regionId,
      childId: fixture.layerAId,
      nearestReachableOwnerId: fixture.regionId,
      reason: "hidden-layer-ancestor",
    });
    const bText = paragraphByText("Layer B untimed paragraph");
    expect(bText).not.toHaveAttribute("data-presentation-availability");
    expect(bText.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(bCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(bCallout.getBoundingClientRect().height).toBeGreaterThan(0);

    await waitForCondition(
      () => composition.presentationControls.getSnapshot().position.timeMs >= 1_850,
    );
    expectExclusiveLayer(layerA, layerB);
    expect(callout).toHaveAttribute("data-presentation-availability", "available");
    expect(late).toHaveAttribute("data-presentation-availability", "available");
    expect(exitOnly).toHaveAttribute("data-presentation-availability", "withheld");
    expectPositionsWithinScroll(
      scroll,
      reservedPositions,
      late,
      callout,
      simultaneous,
      exitOnly,
      untimed,
    );
    await expect(coordinator.activate(fixture.aExitId, semanticOptions())).resolves.toEqual({
      kind: "reached",
      requestedId: fixture.aExitId,
    });

    composition.presentationControls.pause();
    await expectAppliedSeek(composition, 1_400);
    expectExclusiveLayer(layerB, layerA);
    expect(bCallout).toHaveAttribute("data-presentation-availability", "available");
    await expectAppliedSeek(composition, 850);
    expectExclusiveLayer(layerA, layerB);
    expect(late).toHaveAttribute("data-presentation-availability", "available");
    expect(exitOnly).toHaveAttribute("data-presentation-availability", "withheld");
    expect(Number.parseFloat(exitOnly.style.opacity)).toBeGreaterThan(0);
    expect(Number.parseFloat(exitOnly.style.opacity)).toBeLessThan(1);
    expectPositionsWithinScroll(
      scroll,
      reservedPositions,
      late,
      callout,
      simultaneous,
      exitOnly,
      untimed,
    );

    console.info(
      "REGION_LAYER_PLAYBACK_MEASUREMENTS",
      JSON.stringify({
        reservedHeights: reservedHeights.map(Math.round),
        regionClientHeight: scroll.clientHeight,
        regionScrollHeight: scroll.scrollHeight,
        heldPosition: { timeMs: 1_000, side: "before-actions" },
        releasedPosition: { timeMs: 1_000, side: "after-actions" },
      }),
    );
  });

  it("keeps the Region cut and reverse seek on one native narration clock", async () => {
    const sourceUrl = URL.createObjectURL(silentWave(6));
    const audio = new Audio();
    audio.muted = true;
    compositionProbe.narrationAudio = audio;
    const startButton = document.createElement("button");
    startButton.textContent = "Start narrated Region";
    startButton.style.cssText = "position:fixed;inset:8px auto auto 8px;z-index:2147483647;";
    const releaseButton = document.createElement("button");
    releaseButton.textContent = "Continue narrated Region";
    releaseButton.style.cssText = "position:fixed;inset:8px 8px auto auto;z-index:2147483647;";
    document.body.append(startButton, releaseButton);

    try {
      const fixture = await mountRegionTracer({ narrationSourceUrl: sourceUrl });
      const composition = requiredPresentationComposition();
      const controls = composition.presentationControls;
      const layerA = requiredLayer(fixture.layerAId);
      const layerB = requiredLayer(fixture.layerBId);
      const bCallout = requiredTarget(fixture.bCalloutId);
      const scroll = requiredElement<HTMLElement>(
        requirePresent(host),
        '[data-node="region"] > [data-bounded-scroll-frame] > [data-bounded-scroll]',
      );
      const canvas = requiredElement<HTMLElement>(
        requirePresent(host),
        ".sc-slideshow-player__canvas",
      );
      await waitForCondition(
        () => controls.getNarrationSnapshot()?.status === "paused" && audio.duration >= 5.9,
      );

      let startPromise: ReturnType<typeof controls.play> | undefined;
      startButton.addEventListener("click", () => {
        startPromise = controls.play();
      });
      await userEvent.click(startButton);
      if (!startPromise) throw new Error("Native gesture did not start Region narration.");
      const started = await startPromise;
      if (started.isErr()) {
        throw new Error(`Expected narrated Region playback: ${started.error.reason}.`);
      }

      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return (
          snapshot.phase === "held" &&
          snapshot.position.timeMs === 1_000 &&
          snapshot.position.side === "before-actions" &&
          controls.getNarrationSnapshot()?.status === "paused" &&
          audio.paused &&
          Math.abs(audio.currentTime * 1_000 - snapshot.position.timeMs) <=
            NATIVE_MEDIA_TOLERANCE_MS
        );
      });
      const holdSnapshot = controls.getSnapshot();
      const holdStartMediaMs = audio.currentTime * 1_000;
      expect(holdSnapshot).toMatchObject({
        phase: "held",
        advancement: "suspended",
        position: { timeMs: 1_000, side: "before-actions" },
      });
      expect(controls.getNarrationSnapshot()).toMatchObject({ status: "paused" });
      expectExclusiveLayer(layerA, layerB);
      expect(canvas).toHaveAttribute("data-content-interaction", "enabled");
      expect(canvas).not.toHaveAttribute("inert");
      expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
      const link = requiredElement<HTMLAnchorElement>(
        requirePresent(host),
        'a[href="#region-manual-hold"]',
      );
      scroll.scrollTop = 0;
      link.focus();
      await nextFrame();
      expect(document.activeElement).toBe(link);
      expect(link.closest("[inert]")).toBeNull();
      expect(scroll.scrollTop).toBeGreaterThan(0);

      await waitFrames(12);
      const holdDriftMs = Math.abs(audio.currentTime * 1_000 - holdStartMediaMs);
      expect(audio.paused).toBe(true);
      expect(controls.getSnapshot().position).toEqual({
        timeMs: 1_000,
        side: "before-actions",
      });
      expect(holdDriftMs).toBeLessThanOrEqual(NATIVE_MEDIA_TOLERANCE_MS);

      let releaseBoundary: NarratedRegionBoundaryObservation | null = null;
      const unsubscribeBoundary = controls.subscribe(() => {
        const snapshot = controls.getSnapshot();
        if (
          snapshot.position.timeMs !== 1_000 ||
          snapshot.position.side !== "after-actions" ||
          layerB.dataset["layerState"] !== "active"
        ) {
          return;
        }
        releaseBoundary ??= Object.freeze({
          phase: snapshot.phase,
          advancement: snapshot.advancement,
          position: snapshot.position,
          mediaPaused: audio.paused,
          narrationStatus: controls.getNarrationSnapshot()?.status ?? null,
        });
      });
      let releasePromise: ReturnType<typeof controls.advance> | undefined;
      releaseButton.addEventListener("click", () => {
        releasePromise = controls.advance();
      });
      await userEvent.click(releaseButton);
      if (!releasePromise) throw new Error("Native gesture did not release the Region Wait.");
      await waitForCondition(() => releaseBoundary !== null);
      expect(releaseBoundary).toEqual({
        phase: "playing",
        advancement: "suspended",
        position: { timeMs: 1_000, side: "after-actions" },
        mediaPaused: true,
        narrationStatus: "paused",
      });
      expectExclusiveLayer(layerB, layerA);
      expect(controls.getSnapshot().position.timeMs).toBeGreaterThanOrEqual(1_000);
      expect(controls.getSnapshot().position.side).toBe("after-actions");
      expect(layerA.getClientRects()).toHaveLength(0);
      expect(bCallout).toHaveAttribute("data-presentation-availability", "withheld");
      expect(bCallout.getBoundingClientRect().height).toBeGreaterThan(0);
      unsubscribeBoundary();

      const released = await releasePromise;
      if (released.isErr()) {
        throw new Error(`Expected narrated Region Continue: ${released.error.reason}.`);
      }
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.position.timeMs >= 1_250 && snapshot.advancement === "advancing";
      });
      const continuedOffsetsMs: number[] = [];
      for (let sample = 0; sample < 4; sample += 1) {
        continuedOffsetsMs.push(audio.currentTime * 1_000 - controls.getSnapshot().position.timeMs);
        await waitFrames(6);
      }
      expect(audio.paused).toBe(false);
      expect(
        continuedOffsetsMs.every((offsetMs) => Math.abs(offsetMs) <= NATIVE_MEDIA_TOLERANCE_MS),
      ).toBe(true);
      expect(
        Math.abs(requirePresent(continuedOffsetsMs.at(-1)) - requirePresent(continuedOffsetsMs[0])),
      ).toBeLessThanOrEqual(NATIVE_MEDIA_TOLERANCE_MS);

      await waitForCondition(() => controls.getSnapshot().position.timeMs >= 1_850);
      const automaticSwitchSurfaceMs = controls.getSnapshot().position.timeMs;
      expectExclusiveLayer(layerA, layerB);

      controls.pause();
      await waitForCondition(() => audio.paused);
      const seekToBOffsetMs = await expectAlignedNativeSeek(composition, audio, 1_400);
      expectExclusiveLayer(layerB, layerA);
      const reverseSeekOffsetMs = await expectAlignedNativeSeek(composition, audio, 850);
      expectExclusiveLayer(layerA, layerB);
      expect(requiredTarget(fixture.aExitId)).toHaveAttribute(
        "data-presentation-availability",
        "withheld",
      );

      console.info(
        "NARRATED_REGION_LAYER_MEASUREMENTS",
        JSON.stringify({
          toleranceMs: NATIVE_MEDIA_TOLERANCE_MS,
          holdPosition: holdSnapshot.position,
          holdMediaMs: Math.round(holdStartMediaMs),
          holdDriftMs: Math.round(holdDriftMs),
          releaseBoundary,
          continuedOffsetsMs: continuedOffsetsMs.map(Math.round),
          automaticSwitchSurfaceMs,
          seekToBOffsetMs: Math.round(seekToBOffsetMs),
          reverseSeekOffsetMs: Math.round(reverseSeekOffsetMs),
        }),
      );
    } finally {
      root?.unmount();
      root = null;
      startButton.remove();
      releaseButton.remove();
      compositionProbe.narrationAudio = null;
      URL.revokeObjectURL(sourceUrl);
    }
  });

  it("changes paint but not Layer timing or reserved availability under reduced motion", async () => {
    restoreMatchMedia = installReducedMotionPreference();
    const fixture = await mountRegionTracer();
    const composition = requiredPresentationComposition();
    const layerA = requiredLayer(fixture.layerAId);
    const layerB = requiredLayer(fixture.layerBId);
    const late = requiredTarget(fixture.aLateId);
    const callout = requiredTarget(fixture.aCalloutId);

    await expectAppliedSeek(composition, 300);
    expectExclusiveLayer(layerA, layerB);
    expect(callout).toHaveAttribute("data-presentation-availability", "available");
    expect(callout.style.opacity).toBe("1");
    expect(late).toHaveAttribute("data-presentation-availability", "withheld");
    expect(late.getBoundingClientRect().height).toBeGreaterThan(0);

    await expectAppliedSeek(composition, 900);
    const started = await composition.presentationControls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}.`);
    await waitForCondition(() => {
      const snapshot = composition.presentationControls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
    });
    expect(composition.presentationControls.getSnapshot().position).toEqual({
      timeMs: 1_000,
      side: "before-actions",
    });
    expectExclusiveLayer(layerA, layerB);
    const released = await composition.presentationControls.advance();
    if (released.isErr())
      throw new Error(`Expected Continue to succeed: ${released.error.reason}.`);
    await waitForCondition(() => layerB.dataset["layerState"] === "active");
    expectExclusiveLayer(layerB, layerA);
    expect(composition.presentationControls.getSnapshot().position).toEqual({
      timeMs: 1_000,
      side: "after-actions",
    });
  });

  it("matches Author Preview and mounted Learner output across Region Layer switching with title, prose, image, table, nested layout and quiz", async () => {
    const application = createScaffoldApplication();
    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: application.authoring }),
    );
    const fixture = createAuthorVsLearnerLayerFixture();
    const parsedDocument = ScaffoldDocumentContentSchema.parse(fixture.content);
    const learnerPreparation = prepareLearnerContent(parsedDocument, {
      capabilities: documentCapabilityLookupsFromCapabilities(application.capabilities),
      authoringSchema: authoringEnv.schema,
    });
    if (learnerPreparation.isErr()) {
      throw new Error(
        `Expected learner preparation to succeed: ${learnerPreparation.error.reason}`,
      );
    }

    const mediaSvg =
      "data:image/svg+xml," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#0f766e"/></svg>',
      );
    const mediaServices: ScaffoldLearnerHostServices = {
      media: {
        resolve: async () => mediaSvg,
        upload: vi.fn(),
      },
    };
    const preparedPreview = await prepareAuthorPreview(
      { document: parsedDocument, revision: 1, surfaceId: fixture.surfaceId },
      {
        prepareLearnerContent: (input) =>
          prepareLearnerContent(input, {
            capabilities: documentCapabilityLookupsFromCapabilities(application.capabilities),
            authoringSchema: authoringEnv.schema,
          }),
        buildCompilationSnapshot: (doc, revision) =>
          buildCompilationSnapshot(
            doc,
            revision,
            authoringEnv.schema,
            application.authoring.documentTree,
          ),
        fallbackServices: mediaServices,
        loadRuntimeModule: async () => ({ createSlideshowRuntimeProgramSource }),
      },
      null,
    );
    if (preparedPreview.isErr()) {
      throw new Error(`Expected Author Preview preparation: ${preparedPreview.error.reason}`);
    }

    const previewHost = document.createElement("div");
    previewHost.style.cssText = "width:1024px;height:576px;";
    const learnerHost = document.createElement("div");
    learnerHost.style.cssText = "width:1024px;height:576px;";
    document.body.append(previewHost, learnerHost);
    const previewRoot = createRoot(previewHost);
    const learnerRoot = createRoot(learnerHost);
    const portProbe: { current: PresentationPreviewPlaybackPort | null } = { current: null };
    let learnerComposition: MountedPresentationComposition | null = null;

    try {
      previewRoot.render(
        <ScaffoldAuthorPreviewApp
          bootstrap={{
            artifactId: "riz632-region-preview",
            title: "Region Author Preview",
            mode: "slideshow",
            publication: {
              status: "supported",
              learnerContent: preparedPreview.value.content.learnerContent,
            },
          }}
          composition={application.runtime}
          services={preparedPreview.value.services}
          slideshowSizing="contained"
          authorPreviewRuntimeMount={{
            initialSurfaceId: fixture.surfaceId,
            executionEnabled: true,
            ...(preparedPreview.value.program
              ? { programSource: preparedPreview.value.program }
              : {}),
            onSurfaceChangeRequest: () => undefined,
            onPresentationPlaybackPortChange: (port) => {
              portProbe.current = port;
            },
          }}
        />,
      );

      await waitForCondition(
        () =>
          portProbe.current !== null &&
          previewHost.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
          ) !== null &&
          previewHost.querySelector(`[data-presentation-target-id="${fixture.aTableId}"]`) !== null,
      );

      compositionProbe.current = null;
      learnerRoot.render(
        <ScaffoldLearnerApp
          bootstrap={{
            artifactId: "riz632-region-learner",
            title: "Region Learner Output",
            mode: "slideshow",
            publication: {
              status: "supported",
              learnerContent: learnerPreparation.value.learnerContent,
            },
          }}
          composition={application.runtime}
          services={mediaServices}
          slideshowSizing="contained"
        />,
      );

      await waitForCondition(
        () =>
          compositionProbe.current?.presentationControls !== undefined &&
          compositionProbe.current?.seek !== undefined &&
          learnerHost.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
          ) !== null &&
          learnerHost.querySelector(`[data-presentation-target-id="${fixture.aTableId}"]`) !== null,
      );
      learnerComposition = requiredPresentationComposition();

      const snapshotResolutions = (container: HTMLElement) => {
        const surfaceRoot = requiredElement<HTMLElement>(
          container,
          `[data-node="surface"][data-id="${fixture.surfaceId}"]`,
        );
        const resolver = createVisualTargetResolver(surfaceRoot);
        const check = (id: EmbeddedNodeId) => {
          const resolution = resolver.resolve(id);
          return resolution.kind === "resolved"
            ? {
                kind: "resolved" as const,
                availability: resolution.element.getAttribute("data-presentation-availability"),
              }
            : { kind: "unavailable" as const, reason: resolution.reason };
        };
        return {
          title: check(fixture.slideTitleId),
          aProse: check(fixture.aProseId),
          aImage: check(fixture.aImageId),
          aTable: check(fixture.aTableId),
          bProse: check(fixture.bProseId),
          bImage: check(fixture.bImageId),
          bTable: check(fixture.bTableId),
          tabs: check(fixture.tabsLayoutId),
          tabOne: check(fixture.tabOneSectionId),
          nestedProse: check(fixture.nestedProseId),
          quiz: check(fixture.quizId),
          mcq: check(fixture.mcqId),
        };
      };

      // Initial state (Layer A active, Layer B inactive): Author Preview and Learner Output match identically.
      const initialPreview = snapshotResolutions(previewHost);
      const initialLearner = snapshotResolutions(learnerHost);
      expect(initialPreview).toEqual(initialLearner);
      expect(initialPreview.title).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.aProse).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.aImage).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.aTable).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.tabs).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.tabOne).toEqual({ kind: "resolved", availability: null });
      expect(initialPreview.nestedProse).toEqual({ kind: "resolved", availability: "withheld" });
      expect(initialPreview.bProse).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(initialPreview.bImage).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(initialPreview.bTable).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(initialPreview.quiz).toEqual({ kind: "unavailable", reason: "target-unmounted" });
      expect(initialPreview.mcq).toEqual({ kind: "unavailable", reason: "target-unmounted" });

      // Seek past the 1_000ms Layer A -> Layer B cut in both mounts.
      const previewSeekB = await requirePresent(portProbe.current).seek(1_400);
      if (previewSeekB.isErr()) {
        throw new Error(`Expected Author Preview seek to B: ${previewSeekB.error.reason}`);
      }
      await expectAppliedSeek(learnerComposition, 1_400);
      await waitForCondition(
        () =>
          previewHost.querySelector(
            `[data-layer-id="${fixture.layerBId}"][data-layer-state="active"]`,
          ) !== null &&
          learnerHost.querySelector(
            `[data-layer-id="${fixture.layerBId}"][data-layer-state="active"]`,
          ) !== null,
      );

      const layerBPreview = snapshotResolutions(previewHost);
      const layerBLearner = snapshotResolutions(learnerHost);
      expect(layerBPreview).toEqual(layerBLearner);
      expect(layerBPreview.bProse).toEqual({ kind: "resolved", availability: "available" });
      expect(layerBPreview.bImage).toEqual({ kind: "resolved", availability: "available" });
      expect(layerBPreview.bTable).toEqual({ kind: "resolved", availability: "available" });
      expect(layerBPreview.aProse).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(layerBPreview.aImage).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(layerBPreview.aTable).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
      expect(layerBPreview.quiz).toEqual({ kind: "unavailable", reason: "target-unmounted" });

      // Reverse seek back to Layer A (500ms) in both mounts.
      const previewSeekA = await requirePresent(portProbe.current).seek(500);
      if (previewSeekA.isErr()) {
        throw new Error(`Expected Author Preview reverse seek to A: ${previewSeekA.error.reason}`);
      }
      await expectAppliedSeek(learnerComposition, 500);
      await waitForCondition(
        () =>
          previewHost.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
          ) !== null &&
          learnerHost.querySelector(
            `[data-layer-id="${fixture.layerAId}"][data-layer-state="active"]`,
          ) !== null,
      );

      const reversePreview = snapshotResolutions(previewHost);
      const reverseLearner = snapshotResolutions(learnerHost);
      expect(reversePreview).toEqual(reverseLearner);
      expect(reversePreview.title).toEqual({ kind: "resolved", availability: "available" });
      expect(reversePreview.aProse).toEqual({ kind: "resolved", availability: "available" });
      expect(reversePreview.aImage).toEqual({ kind: "resolved", availability: "available" });
      expect(reversePreview.aTable).toEqual({ kind: "resolved", availability: "available" });
      expect(reversePreview.bTable).toEqual({ kind: "unavailable", reason: "owner-view-inactive" });
    } finally {
      previewRoot.unmount();
      learnerRoot.unmount();
      previewHost.remove();
      learnerHost.remove();
    }
  });
});

interface RegionFixture {
  readonly surfaceId: SurfaceId;
  readonly regionId: EmbeddedNodeId;
  readonly layerAId: EmbeddedNodeId;
  readonly layerBId: EmbeddedNodeId;
  readonly aLateId: EmbeddedNodeId;
  readonly aCalloutId: EmbeddedNodeId;
  readonly aSimultaneousId: EmbeddedNodeId;
  readonly aExitId: EmbeddedNodeId;
  readonly aUntimedId: EmbeddedNodeId;
  readonly bTextId: EmbeddedNodeId;
  readonly bCalloutId: EmbeddedNodeId;
  readonly timelineIds: Readonly<{
    switchToB: EmbeddedDataId;
    switchToA: EmbeddedDataId;
    revealCallout: EmbeddedDataId;
    revealSimultaneous: EmbeddedDataId;
    revealLate: EmbeddedDataId;
    hideExit: EmbeddedDataId;
    wait: EmbeddedDataId;
    revealBCallout: EmbeddedDataId;
  }>;
}

interface MountedRegionFixture extends RegionFixture {
  readonly editor: TiptapEditor;
}

interface NarratedRegionBoundaryObservation {
  readonly phase: string;
  readonly advancement: string;
  readonly position: Readonly<{ timeMs: number; side: string }>;
  readonly mediaPaused: boolean;
  readonly narrationStatus: string | null;
}

async function mountRegionTracer({
  narrationSourceUrl,
}: {
  readonly narrationSourceUrl?: string;
} = {}): Promise<MountedRegionFixture> {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const fixture = regionDocument(surfaceId);
  const structure = projectCourseStructure(fixture.content);
  if (!structure || structure.mode !== "slideshow") {
    throw new Error("Expected a projected Slideshow Region fixture.");
  }
  const readiness = checkRuntimeDocumentReadiness(fixture.content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected a supported Region fixture, received ${readiness.status}.`);
  }

  let editor: TiptapEditor | null = null;
  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  root = createRoot(host);
  root.render(
    <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
      <SlideshowPlayer
        preparedDocument={readiness.preparedDocument}
        structure={structure}
        sizing="contained"
        autoPlayPresentation={false}
        surfaceRuntimeProgramSource={(requestedSurfaceId) =>
          requestedSurfaceId === surfaceId
            ? {
                presentation: {
                  timeline: compiledTimeline(fixture, narrationSourceUrl),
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
      editor &&
      compositionProbe.current?.presentationVisualRuntime &&
      requiredLayerOrNull(fixture.layerAId)?.dataset["layerState"] === "active",
  );
  await nextFrame();
  if (!editor) throw new Error("Expected the production runtime editor.");
  return Object.freeze({ ...fixture, editor });
}

function regionDocument(surfaceId: SurfaceId): RegionFixture & { readonly content: JSONContent } {
  const ids = {
    surfaceId,
    regionId: createEmbeddedNodeId(),
    layerAId: createEmbeddedNodeId(),
    layerBId: createEmbeddedNodeId(),
    aLateId: createEmbeddedNodeId(),
    aCalloutId: createEmbeddedNodeId(),
    aSimultaneousId: createEmbeddedNodeId(),
    aExitId: createEmbeddedNodeId(),
    aUntimedId: createEmbeddedNodeId(),
    bTextId: createEmbeddedNodeId(),
    bCalloutId: createEmbeddedNodeId(),
    timelineIds: Object.freeze({
      switchToB: createEmbeddedDataId(),
      switchToA: createEmbeddedDataId(),
      revealCallout: createEmbeddedDataId(),
      revealSimultaneous: createEmbeddedDataId(),
      revealLate: createEmbeddedDataId(),
      hideExit: createEmbeddedDataId(),
      wait: createEmbeddedDataId(),
      revealBCallout: createEmbeddedDataId(),
    }),
  } satisfies RegionFixture;
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Region Layer playback",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  assignMissingIds(surface);
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.attrs = { ...region.attrs, id: ids.regionId };
  region.content = [
    createLayerWithContent(
      [
        callout(ids.aLateId, "Delayed first block", longText("Delayed first body")),
        callout(ids.aCalloutId, "Simultaneous callout", longText("Callout body")),
        callout(
          ids.aSimultaneousId,
          "Simultaneous supporting block",
          "This enters with the callout above.",
        ),
        callout(
          ids.aExitId,
          "Exit-only block",
          "This begins available and remains in reserved flow after exit.",
        ),
        paragraphWithLink(
          ids.aUntimedId,
          longText("Untimed scrollable paragraph"),
          "#region-manual-hold",
        ),
      ],
      { createId: () => ids.layerAId },
    ),
    createLayerWithContent(
      [
        paragraph(ids.bTextId, longText("Layer B untimed paragraph")),
        callout(ids.bCalloutId, "Layer B callout", longText("Layer B body")),
      ],
      { createId: () => ids.layerBId },
    ),
  ];
  assignMissingIds(surface);
  const configuration = portableConfiguration(ids);
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface];
  return Object.freeze({ ...ids, content });
}

function portableConfiguration(fixture: RegionFixture): PresentationConfigurationV1 {
  return {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: fixture.surfaceId,
        durationMs: 2_300,
        layerTracks: [
          {
            ownerId: fixture.regionId,
            initialLayerId: fixture.layerAId,
            switches: [
              { id: fixture.timelineIds.switchToB, atMs: 1_000, layerId: fixture.layerBId },
              { id: fixture.timelineIds.switchToA, atMs: 1_800, layerId: fixture.layerAId },
            ],
          },
        ],
        actions: portableActions(fixture),
      },
    ],
  };
}

function portableActions(fixture: RegionFixture) {
  return [
    reveal(fixture.timelineIds.revealCallout, fixture.aCalloutId, 200, 200),
    reveal(fixture.timelineIds.revealSimultaneous, fixture.aSimultaneousId, 200, 200),
    reveal(fixture.timelineIds.revealLate, fixture.aLateId, 600, 200),
    hide(fixture.timelineIds.hideExit, fixture.aExitId, 700, 600),
    {
      kind: "manual-wait" as const,
      id: fixture.timelineIds.wait,
      isEnabled: true,
      atMs: 1_000,
      boundary: "before-actions" as const,
    },
    reveal(fixture.timelineIds.revealBCallout, fixture.bCalloutId, 1_200, 200),
  ];
}

function compiledTimeline(
  fixture: RegionFixture,
  narrationSourceUrl?: string,
): CompiledSurfacePresentationTimeline {
  const configuration = requirePresent(portableConfiguration(fixture).surfaces[0]);
  const layerTrack = Object.freeze({
    ownerId: fixture.regionId,
    initialLayerId: fixture.layerAId,
    switches: Object.freeze(requirePresent(configuration.layerTracks[0]).switches),
  });
  const targets = [
    [fixture.aCalloutId, "withheld"],
    [fixture.aSimultaneousId, "withheld"],
    [fixture.aLateId, "withheld"],
    [fixture.aExitId, "visible"],
    [fixture.bCalloutId, "withheld"],
  ] as const;
  return Object.freeze({
    surfaceId: fixture.surfaceId,
    durationMs: configuration.durationMs,
    transition: null,
    ...(narrationSourceUrl
      ? {
          narration: Object.freeze({
            source: Object.freeze({ mode: "external" as const, src: narrationSourceUrl }),
          }),
        }
      : {}),
    layerTracks: Object.freeze([layerTrack]),
    layerTrackByOwnerId: new Map([[fixture.regionId, layerTrack]]),
    cues: Object.freeze([]),
    waits: Object.freeze([
      Object.freeze({
        kind: "manual-wait" as const,
        id: fixture.timelineIds.wait,
        atMs: 1_000,
        boundary: "before-actions" as const,
      }),
    ]),
    visualProgram: Object.freeze({
      surfaceId: fixture.surfaceId,
      durationMs: configuration.durationMs,
      targetById: new Map(
        targets.map(([targetId, initialVisibility]) => [
          targetId,
          Object.freeze({ targetId, initialVisibility }),
        ]),
      ),
      segments: Object.freeze([
        visualSegment(fixture.timelineIds.revealCallout, fixture.aCalloutId, 200, 200, "reveal"),
        visualSegment(
          fixture.timelineIds.revealSimultaneous,
          fixture.aSimultaneousId,
          200,
          200,
          "reveal",
        ),
        visualSegment(fixture.timelineIds.revealLate, fixture.aLateId, 600, 200, "reveal"),
        visualSegment(fixture.timelineIds.hideExit, fixture.aExitId, 700, 600, "hide"),
        visualSegment(fixture.timelineIds.revealBCallout, fixture.bCalloutId, 1_200, 200, "reveal"),
      ]),
    }),
  });
}

function reveal(id: EmbeddedDataId, targetId: EmbeddedNodeId, atMs: number, durationMs: number) {
  return visualAction(id, targetId, atMs, durationMs, "reveal");
}

function hide(id: EmbeddedDataId, targetId: EmbeddedNodeId, atMs: number, durationMs: number) {
  return visualAction(id, targetId, atMs, durationMs, "hide");
}

function visualAction(
  id: EmbeddedDataId,
  targetId: EmbeddedNodeId,
  atMs: number,
  durationMs: number,
  kind: "reveal" | "hide",
) {
  return {
    kind: "animate" as const,
    id,
    targetId,
    isEnabled: true,
    atMs,
    visual: {
      kind,
      transition: {
        kind: "fade" as const,
        durationMs,
        easing: { kind: "preset" as const, preset: "linear" as const },
      },
    },
  };
}

function visualSegment(
  id: EmbeddedDataId,
  targetId: EmbeddedNodeId,
  startMs: number,
  durationMs: number,
  kind: "reveal" | "hide",
) {
  return Object.freeze({
    id,
    targetId,
    startMs,
    endMs: startMs + durationMs,
    visual: Object.freeze({
      kind,
      transition: Object.freeze({
        kind: "fade" as const,
        durationMs,
        easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
      }),
    }),
  });
}

function paragraph(id: EmbeddedNodeId, text: string): JSONContent {
  return { type: "paragraph", attrs: { id }, content: [{ type: "text", text }] };
}

function paragraphWithLink(id: EmbeddedNodeId, text: string, href: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id },
    content: [
      { type: "text", text },
      { type: "hardBreak" },
      {
        type: "text",
        text: "Continue reading this active composition",
        marks: [{ type: "link", attrs: { href } }],
      },
    ],
  };
}

function callout(id: EmbeddedNodeId, title: string, prompt: string): JSONContent {
  return {
    type: "callout",
    attrs: { id, data: emptyCalloutData() },
    content: [
      { type: "callout_title", content: [paragraph(createEmbeddedNodeId(), title)] },
      { type: "callout_prompt", content: [paragraph(createEmbeddedNodeId(), prompt)] },
    ],
  };
}

function longText(prefix: string): string {
  return `${prefix}: ${"responsive reserved content ".repeat(70)}`;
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

type MountedPresentationComposition = SlideshowSurfaceRuntimeComposition &
  Required<Pick<SlideshowSurfaceRuntimeComposition, "presentationControls" | "seek">>;

function requiredPresentationComposition(): MountedPresentationComposition {
  const composition = compositionProbe.current;
  return requirePresentationSeek(composition, "Expected the production Presentation composition.");
}

async function expectAppliedSeek(
  composition: MountedPresentationComposition,
  timeMs: number,
  side: "before-actions" | "after-actions" = "after-actions",
): Promise<void> {
  const result = await composition.seek(timeMs);
  if (result.isErr()) throw new Error(`Expected Seek to succeed: ${result.error.reason}.`);
  expect(result.value).toMatchObject({
    kind: "applied",
    position: { timeMs, side },
  });
  await nextFrame();
}

async function expectAlignedNativeSeek(
  composition: MountedPresentationComposition,
  audio: HTMLAudioElement,
  timeMs: number,
): Promise<number> {
  const result = await composition.seek(timeMs);
  if (result.isErr()) throw new Error(`Expected native Seek to succeed: ${result.error.reason}.`);
  expect(result.value).toMatchObject({
    kind: "applied",
    position: { timeMs, side: "after-actions" },
  });
  await waitForCondition(
    () => audio.paused && Math.abs(audio.currentTime * 1_000 - timeMs) <= NATIVE_MEDIA_TOLERANCE_MS,
  );
  expect(composition.presentationControls.getSnapshot()).toMatchObject({
    phase: "paused",
    position: { timeMs, side: "after-actions" },
  });
  expect(composition.presentationControls.getNarrationSnapshot()).toMatchObject({
    status: "paused",
  });
  return audio.currentTime * 1_000 - timeMs;
}

function semanticOptions() {
  return { origin: "configured-presentation" as const };
}

function positionsWithinScroll(
  scroll: HTMLElement,
  ...elements: readonly HTMLElement[]
): readonly number[] {
  const scrollTop = scroll.scrollTop;
  const ownerTop = scroll.getBoundingClientRect().top;
  const ownerPositions = elements.map(
    (element) => element.getBoundingClientRect().top - ownerTop + scrollTop,
  );
  const firstPosition = ownerPositions[0] ?? 0;
  return Object.freeze(ownerPositions.map((position) => position - firstPosition));
}

function expectPositionsWithinScroll(
  scroll: HTMLElement,
  expected: readonly number[],
  ...elements: readonly HTMLElement[]
): void {
  const actual = positionsWithinScroll(scroll, ...elements);
  expect(actual).toHaveLength(expected.length);
  actual.forEach((position, index) =>
    expect(
      position,
      `reserved position ${index}: ${JSON.stringify({ expected, actual })}`,
    ).toBeCloseTo(requirePresent(expected[index]), 1),
  );
}

function expectExclusiveLayer(active: HTMLElement, inactive: HTMLElement): void {
  expect(active.dataset["layerState"]).toBe("active");
  expect(active.hidden).toBe(false);
  expect(active).not.toHaveAttribute("inert");
  expect(inactive.dataset["layerState"]).toBe("inactive");
  expect(inactive.hidden).toBe(true);
  expect(inactive).toHaveAttribute("inert");
  expect(inactive).toHaveAttribute("aria-hidden", "true");
  expect(host?.querySelectorAll('[data-node="layer"][data-layer-state="active"]')).toHaveLength(1);
}

function requiredLayer(layerId: EmbeddedNodeId): HTMLElement {
  const layer = requiredLayerOrNull(layerId);
  if (!layer) throw new Error(`Expected Layer ${layerId}.`);
  return layer;
}

function requiredLayerOrNull(layerId: EmbeddedNodeId): HTMLElement | null {
  return host?.querySelector<HTMLElement>(`[data-layer-id="${layerId}"]`) ?? null;
}

function requiredTarget(targetId: EmbeddedNodeId): HTMLElement {
  return requiredElement(requirePresent(host), `[data-presentation-target-id="${targetId}"]`);
}

function paragraphByText(prefix: string): HTMLParagraphElement {
  const paragraph = Array.from(host?.querySelectorAll<HTMLParagraphElement>("p") ?? []).find(
    (candidate) => candidate.textContent?.startsWith(prefix),
  );
  if (!paragraph) throw new Error(`Expected paragraph beginning "${prefix}".`);
  return paragraph;
}

function requiredElement<T extends Element>(rootNode: ParentNode, selector: string): T {
  const element = rootNode.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching ${selector}.`);
  return element;
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > 4_000) throw new Error("Timed out waiting for condition.");
    await nextFrame();
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) await nextFrame();
}

function silentWave(durationSeconds: number): Blob {
  const sampleRate = 8_000;
  const sampleCount = sampleRate * durationSeconds;
  const bytes = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(bytes);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, sampleCount * 2, true);
  return new Blob([bytes], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function installReducedMotionPreference(): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
  const original = window.matchMedia.bind(window);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value(query: string): MediaQueryList {
      if (query !== "(prefers-reduced-motion: reduce)") return original(query);
      return {
        matches: true,
        media: query,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => true,
      };
    },
  });
  return () => {
    if (descriptor) Object.defineProperty(window, "matchMedia", descriptor);
  };
}

function createAuthorVsLearnerLayerFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const slideTitleId = createEmbeddedNodeId();
  const primaryRegionId = createEmbeddedNodeId();
  const secondaryRegionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const secondaryLayerId = createEmbeddedNodeId();
  const aProseId = createEmbeddedNodeId();
  const aImageId = createEmbeddedNodeId();
  const aTableId = createEmbeddedNodeId();
  const bProseId = createEmbeddedNodeId();
  const bImageId = createEmbeddedNodeId();
  const bTableId = createEmbeddedNodeId();
  const tabsLayoutId = createEmbeddedNodeId();
  const tabOneSectionId = createEmbeddedNodeId();
  const tabTwoSectionId = createEmbeddedNodeId();
  const nestedProseId = createEmbeddedNodeId();
  const quizId = createEmbeddedNodeId();
  const mcqId = createEmbeddedNodeId();

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Author vs Learner Layer comparison",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");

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
  titleNode.content = [{ type: "text", text: "Shared Preview and Learner Title" }];
  primaryRegion.attrs = { ...primaryRegion.attrs, id: primaryRegionId };
  secondaryRegion.attrs = { ...secondaryRegion.attrs, id: secondaryRegionId };

  const tableA = requirePresent(tableBlockDefinition.insert).content() as JSONContent;
  tableA.attrs = { ...tableA.attrs, id: aTableId };
  const tableB = requirePresent(tableBlockDefinition.insert).content() as JSONContent;
  tableB.attrs = { ...tableB.attrs, id: bTableId };

  primaryRegion.content = [
    createLayerWithContent(
      [
        paragraph(aProseId, "Layer A narrative prose"),
        {
          type: "image_block",
          attrs: {
            id: aImageId,
            data: { mode: "managed", mediaId: "layer-a-img", alt: "Layer A image" },
          },
        },
        tableA,
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent(
      [
        paragraph(bProseId, "Layer B narrative prose"),
        {
          type: "image_block",
          attrs: {
            id: bImageId,
            data: { mode: "managed", mediaId: "layer-b-img", alt: "Layer B image" },
          },
        },
        tableB,
      ],
      { createId: () => layerBId },
    ),
  ];

  const mcqNode = requirePresent(mcqBlockDefinition.insert).content() as JSONContent;
  mcqNode.attrs = { ...mcqNode.attrs, id: mcqId };
  const quizNode = requirePresent(quizBlockDefinition.insert).content() as JSONContent;
  quizNode.attrs = { ...quizNode.attrs, id: quizId };
  quizNode.content = [mcqNode];

  const tabsNode = tabsLayoutDefinition.createContent({});
  tabsNode.attrs = { ...tabsNode.attrs, id: tabsLayoutId };
  const [tabOne, tabTwo] = tabsNode.content ?? [];
  if (!tabOne || !tabTwo) throw new Error("Expected two Tabs sections.");
  tabOne.attrs = { ...tabOne.attrs, id: tabOneSectionId, options: { label: "Notes" } };
  tabOne.content = [createLayerWithContent([paragraph(nestedProseId, "Nested tab prose")])];
  tabTwo.attrs = { ...tabTwo.attrs, id: tabTwoSectionId, options: { label: "Quiz" } };
  tabTwo.content = [createLayerWithContent([quizNode])];

  secondaryRegion.content = [
    createLayerWithContent([tabsNode], { createId: () => secondaryLayerId }),
  ];

  assignMissingIds(surface);
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 2_000,
        layerTracks: [
          {
            ownerId: primaryRegionId,
            initialLayerId: layerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: layerBId }],
          },
        ],
        actions: [
          reveal(createEmbeddedDataId(), slideTitleId, 100, 100),
          reveal(createEmbeddedDataId(), aProseId, 100, 100),
          reveal(createEmbeddedDataId(), aImageId, 100, 100),
          reveal(createEmbeddedDataId(), aTableId, 100, 100),
          reveal(createEmbeddedDataId(), tabsLayoutId, 100, 100),
          reveal(createEmbeddedDataId(), nestedProseId, 100, 100),
          reveal(createEmbeddedDataId(), bProseId, 1_100, 100),
          reveal(createEmbeddedDataId(), bImageId, 1_100, 100),
          reveal(createEmbeddedDataId(), bTableId, 1_100, 100),
        ],
      },
    ],
  };

  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface];

  return {
    content,
    surfaceId,
    slideTitleId,
    layerAId,
    layerBId,
    aProseId,
    aImageId,
    aTableId,
    bProseId,
    bImageId,
    bTableId,
    tabsLayoutId,
    tabOneSectionId,
    nestedProseId,
    quizId,
    mcqId,
  };
}
