import type { EmbeddedNodeId, PresentationConfigurationV1 } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { getControlCapabilityCatalogueForEditor } from "@/document/control-binding";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import {
  getLayoutInteractionStoreState,
  subscribeToLayoutInteractionStore,
} from "@/editor/arrangements/layout/shared/model/layout-interaction-store";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import {
  CHECKLIST_ITEM_NODE,
  CHECKLIST_NODE,
  checklistItemContent,
  emptyChecklistData,
} from "@/editor/blocks/structured-content/checklist/content";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import {
  compilePresentation,
  type CompiledSurfacePresentationTimeline,
} from "@/presentation/model";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import { getRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import {
  createPresentationCueExecutor,
  type PresentationCueReport,
} from "@/runtime/presentation/presentation-cue-executor";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import { SlideshowPlayer } from "./SlideshowPlayer";
import type { SlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";
import { requirePresent, requirePresentationSeek } from "./slideshow-test-fixtures";

const compositionProbe = vi.hoisted(() => ({
  current: null as SlideshowSurfaceRuntimeComposition | null,
}));

vi.mock("./slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./slideshow-surface-runtime-composition")>();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition(
      input: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>[0],
    ) {
      const composition = actual.createSlideshowSurfaceRuntimeComposition(input);
      compositionProbe.current = composition;
      return composition;
    },
  };
});

const runtimeComposition = createCoreScaffoldRuntimeComposition();

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  compositionProbe.current = null;
});

describe("Slideshow Section Layer playback", () => {
  it("compiles and plays a published Section Layer slideshow end-to-end through ScaffoldLearnerApp", async () => {
    const fixture = createTabsFixture();
    host = document.createElement("div");
    host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
    document.body.append(host);
    root = createRoot(host);

    root.render(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: "published-section-layers",
          title: "Published Section Layers",
          mode: "slideshow",
          publication: { status: "supported", learnerContent: fixture.content },
        }}
        composition={runtimeComposition}
        services={{}}
        slideshowSizing="contained"
      />,
    );

    const playButton = () =>
      requirePresent(host).querySelector<HTMLButtonElement>(
        'button[aria-label="Play presentation"]',
      );
    const continueButton = () =>
      Array.from(requirePresent(host).querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent?.includes("Continue presentation"),
      );

    await waitForCondition(() => playButton()?.disabled === false);

    const layoutTarget = requiredTarget(fixture.layoutId);
    const s1LayerA = requiredLayer(fixture.section1LayerAId);
    const s1LayerB = requiredLayer(fixture.section1LayerBId);
    const s2LayerC = requiredLayer(fixture.section2LayerCId);
    const s2LayerD = requiredLayer(fixture.section2LayerDId);
    const aCallout = requiredTarget(fixture.aCalloutId);
    const bCallout = requiredTarget(fixture.bCalloutId);

    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");

    // Start via the real learner Play button and hold at the 1_000ms before-actions cut.
    requirePresent(playButton()).focus();
    await userEvent.keyboard("{Enter}");
    await waitForCondition(() => continueButton());

    const composition = requiredPresentationComposition();
    expect(composition.presentationControls.getSnapshot()).toMatchObject({
      phase: "held",
      position: { timeMs: 1_000, side: "before-actions" },
    });
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
    expect(layoutTarget.style.opacity).toBe("1");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(aCallout.style.opacity).toBe("1");

    // Release Continue -> cuts Section 1 A->B at 1_000ms, selects Practice at 1_450ms,
    // cuts Section 2 C->D at 1_600ms, and holds at 1_600ms after-actions.
    await userEvent.click(requirePresent(continueButton()));
    await waitForCondition(() => {
      const snapshot = composition.presentationControls.getSnapshot();
      return (
        snapshot.phase === "held" && snapshot.position.timeMs === 1_600 && Boolean(continueButton())
      );
    });
    expect(composition.presentationControls.getSnapshot().position).toEqual({
      timeMs: 1_600,
      side: "after-actions",
    });
    expect(requiredTab("Practice")).toHaveAttribute("aria-selected", "true");
    expectExclusiveLayer(s2LayerD, s2LayerC);

    // Late re-entry into Overview via real Tab click immediately reflects shared time (Layer B + bCallout).
    await userEvent.click(requiredTab("Overview"));
    await waitForCondition(() => requiredTab("Overview").getAttribute("aria-selected") === "true");
    expectExclusiveLayer(s1LayerB, s1LayerA);
    expect(bCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(bCallout.style.opacity).toBe("1");

    // Final Continue releases the 1_600ms after-actions hold cleanly to completion.
    await userEvent.click(requirePresent(continueButton()));
    await waitForCondition(
      () => composition.presentationControls.getSnapshot().phase === "completed",
    );
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
  });

  it("runs Tabs A/B Layers on the shared Surface clock with container+callout animation, before/after cut holds, ancestor guards, feature reconstruction, reverse seek and preserved answers", async () => {
    const fixture = createTabsFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;

    const layoutTarget = requiredTarget(fixture.layoutId);
    const s1LayerA = requiredLayer(fixture.section1LayerAId);
    const s1LayerB = requiredLayer(fixture.section1LayerBId);
    const s2LayerC = requiredLayer(fixture.section2LayerCId);
    const s2LayerD = requiredLayer(fixture.section2LayerDId);
    const aCallout = requiredTarget(fixture.aCalloutId);
    const bCallout = requiredTarget(fixture.bCalloutId);
    const cCallout = requiredTarget(fixture.cCalloutId);
    const dCallout = requiredTarget(fixture.dCalloutId);

    expect(s1LayerA.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expect(s1LayerB.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expect(s2LayerC.getAttribute("data-layer-owner-id")).toBe(fixture.section2Id);
    expect(s2LayerD.getAttribute("data-layer-owner-id")).toBe(fixture.section2Id);

    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(requiredTab("Overview")).toHaveAttribute("aria-selected", "true");
    expect(requiredTab("Practice")).toHaveAttribute("aria-selected", "false");
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
    expect(layoutTarget).toHaveAttribute("aria-hidden", "true");
    expect(layoutTarget.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(
      composition.presentationVisualRuntime?.getLatestApplicationReport().unavailableTargets,
    ).toContainEqual({ targetId: fixture.bCalloutId, reason: "owner-view-inactive" });

    // Even while the Layout container has Presentation visual withholding (aria-hidden="true"),
    // active Section 1 Layer A remains committed visible to semantic activation.
    await expect(
      coordinator.activate(fixture.aCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({
      kind: "reached",
      requestedId: fixture.aCalloutId,
    });

    // Ancestor guards at t=0: hidden Tab refuses with authority-boundary; hidden Section Layer refuses with hidden-layer-ancestor.
    await expect(
      coordinator.activate(fixture.cCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.cCalloutId,
      ownerId: fixture.layoutId,
      childId: fixture.section2Id,
      nearestReachableOwnerId: fixture.layoutId,
      reason: "authority-boundary",
    });
    expect(requiredTab("Practice")).toHaveAttribute("aria-selected", "false");

    await expect(
      coordinator.activate(fixture.bCalloutId, { origin: "learner-interaction-rule" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.bCalloutId,
      ownerId: fixture.section1Id,
      childId: fixture.section1LayerBId,
      nearestReachableOwnerId: fixture.section1Id,
      reason: "hidden-layer-ancestor",
    });
    expectExclusiveLayer(s1LayerA, s1LayerB);

    // Verify cueExecutor blocks both authority-boundary and hidden-layer-ancestor without executing commands.
    await expectCueExecutorAncestorRefusals(coordinator, {
      layoutId: fixture.layoutId,
      hiddenSectionId: fixture.section2Id,
      hiddenSectionChildId: fixture.cCalloutId,
      activeSectionId: fixture.section1Id,
      hiddenLayerId: fixture.section1LayerBId,
      hiddenLayerChildId: fixture.bCalloutId,
    });

    let simultaneousActiveObserved = false;
    const exclusivityObserver = new MutationObserver(() => {
      if (isDomActive(s1LayerA) && isDomActive(s1LayerB)) simultaneousActiveObserved = true;
      if (isDomActive(s2LayerC) && isDomActive(s2LayerD)) simultaneousActiveObserved = true;
    });
    exclusivityObserver.observe(requirePresent(host), { attributes: true, subtree: true });

    try {
      // Play until the 1_000ms before-actions manual Wait at Section 1's cut: holds outgoing Layer A before cut.
      const started = await controls.play();
      if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
      });
      expect(controls.getSnapshot().position).toEqual({
        timeMs: 1_000,
        side: "before-actions",
      });
      expectExclusiveLayer(s1LayerA, s1LayerB);
      expectExclusiveLayer(s2LayerC, s2LayerD);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
      expect(layoutTarget).not.toHaveAttribute("aria-hidden");
      expect(layoutTarget.style.opacity).toBe("1");
      expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(aCallout.style.opacity).toBe("1");

      // Record a real learner interaction answer (checking the Checklist item in Tab 1 Layer A).
      const checkbox = () => requiredElement<HTMLElement>(s1LayerA, '[role="checkbox"]');
      expect(checkbox()).toHaveAttribute("aria-checked", "false");
      await userEvent.click(checkbox());
      expect(checkbox()).toHaveAttribute("aria-checked", "true");

      // Leave Tab 1 via real Tabs control while Layer A is active.
      await userEvent.click(requiredTab("Practice"));
      await waitForCondition(
        () => requiredTab("Practice").getAttribute("aria-selected") === "true",
      );
      expectExclusiveLayer(s2LayerC, s2LayerD);
      expect(cCallout).toHaveAttribute("data-presentation-availability", "available");

      // Release the 1_000ms before-actions Wait: cuts Section 1 A->B at 1_000ms, reveals bCallout,
      // runs tabs.select(Practice) at 1_450ms, cuts Section 2 C->D at 1_600ms, and holds at 1_600ms after-actions.
      const releasedFirst = await controls.advance();
      if (releasedFirst.isErr()) {
        throw new Error(`Expected Continue to succeed: ${releasedFirst.error.reason}`);
      }
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_600;
      });
      // Exact after-actions wait precisely at Section 2's 1_600ms Layer cut: incoming Layer D is active BEFORE Continue.
      expect(controls.getSnapshot()).toMatchObject({
        phase: "held",
        position: { timeMs: 1_600, side: "after-actions" },
      });
      expect(requiredTab("Practice")).toHaveAttribute("aria-selected", "true");
      expectExclusiveLayer(s2LayerD, s2LayerC);
      expect(s2LayerC.getClientRects()).toHaveLength(0);
      expect(dCallout).toHaveAttribute("data-presentation-availability", "withheld");

      // Re-enter Overview via real Tab trigger while held at 1_600ms: immediately shows Layer B + bCallout + Layout container.
      await userEvent.click(requiredTab("Overview"));
      await waitForCondition(
        () => requiredTab("Overview").getAttribute("aria-selected") === "true",
      );
      expectExclusiveLayer(s1LayerB, s1LayerA);
      expect(s1LayerA.getClientRects()).toHaveLength(0);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
      expect(layoutTarget.style.opacity).toBe("1");
      expect(bCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(bCallout.style.opacity).toBe("1");
      expect(bCallout.getBoundingClientRect().height).toBeGreaterThan(0);

      await expect(
        coordinator.activate(fixture.bCalloutId, { origin: "configured-presentation" }),
      ).resolves.toEqual({ kind: "reached", requestedId: fixture.bCalloutId });
      await expect(
        coordinator.activate(fixture.aCalloutId, { origin: "configured-presentation" }),
      ).resolves.toEqual({
        kind: "refused",
        requestedId: fixture.aCalloutId,
        ownerId: fixture.section1Id,
        childId: fixture.section1LayerAId,
        nearestReachableOwnerId: fixture.section1Id,
        reason: "hidden-layer-ancestor",
      });

      // Release the 1_600ms after-actions Wait and let dCallout reveal on the shared Surface clock.
      const releasedSecond = await controls.advance();
      if (releasedSecond.isErr()) {
        throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
      }
      await waitForCondition(() => controls.getSnapshot().phase === "completed");
      expectExclusiveLayer(s2LayerD, s2LayerC);
      expect(dCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(dCallout.style.opacity).toBe("1");

      // Reverse seek back to 600ms: restores Overview Tab + Layer A/C, keeps Layout + aCallout available, preserves Checklist answer.
      controls.pause();
      await expectAppliedSeek(composition, 600);
      await waitForCondition(
        () => requiredTab("Overview").getAttribute("aria-selected") === "true",
      );
      expectExclusiveLayer(s1LayerA, s1LayerB);
      expectExclusiveLayer(s2LayerC, s2LayerD);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
      expect(layoutTarget.style.opacity).toBe("1");
      expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(checkbox()).toHaveAttribute("aria-checked", "true");

      // Reverse seek to 100ms (before Layout reveal at 150..300ms): Layout container and aCallout return to withheld.
      await expectAppliedSeek(composition, 100);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
      expect(layoutTarget).toHaveAttribute("aria-hidden", "true");
      expect(layoutTarget.style.opacity).toBe("0");
      expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
      expect(checkbox()).toHaveAttribute("aria-checked", "true");

      // Forward seek to 1_900ms: replays tabs.select(Practice), reveals Layout + dCallout, and cuts to Layer B/D.
      await expectAppliedSeek(composition, 1_900);
      await waitForCondition(
        () => requiredTab("Practice").getAttribute("aria-selected") === "true",
      );
      expectExclusiveLayer(s2LayerD, s2LayerC);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
      expect(layoutTarget.style.opacity).toBe("1");
      expect(dCallout).toHaveAttribute("data-presentation-availability", "available");
      expect(dCallout.style.opacity).toBe("1");

      // Restart to t=0: restores Overview Tab + initial Layer A + withheld Layout/aCallout while preserving learner answer.
      const restarted = await controls.restart();
      if (restarted.isErr())
        throw new Error(`Expected Restart to succeed: ${restarted.error.reason}`);
      await waitForCondition(
        () => requiredTab("Overview").getAttribute("aria-selected") === "true",
      );
      expectExclusiveLayer(s1LayerA, s1LayerB);
      expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
      expect(layoutTarget.style.opacity).toBe("0");
      expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
      expect(checkbox()).toHaveAttribute("aria-checked", "true");
      expect(simultaneousActiveObserved).toBe(false);
    } finally {
      exclusivityObserver.disconnect();
    }
  });

  it("runs Paginated A/B Layers on the shared Surface clock with Section container+callout animation, before/after cut holds, timed select reconstruction, reverse seek, restart and preserved answers", async () => {
    const fixture = createPaginatedFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;

    const section1Target = requiredTarget(fixture.section1Id);
    const section2Target = requiredTarget(fixture.section2Id);
    const s1LayerA = requiredLayer(fixture.section1LayerAId);
    const s1LayerB = requiredLayer(fixture.section1LayerBId);
    const s2LayerC = requiredLayer(fixture.section2LayerCId);
    const s2LayerD = requiredLayer(fixture.section2LayerDId);
    const aCallout = requiredTarget(fixture.aCalloutId);
    const bCallout = requiredTarget(fixture.bCalloutId);
    const dCallout = requiredTarget(fixture.dCalloutId);

    expect(s1LayerA.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expect(s1LayerB.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "withheld");
    expect(section1Target).toHaveAttribute("aria-hidden", "true");
    expect(section1Target.style.opacity).toBe("0");
    expect(section2Target).toHaveAttribute("data-presentation-availability", "withheld");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");

    // Visual withholding on Section 1 (aria-hidden="true") still permits semantic activation of active Layer A.
    await expect(
      coordinator.activate(fixture.aCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({ kind: "reached", requestedId: fixture.aCalloutId });

    // Ancestor guards: hidden Page 2 refuses with authority-boundary; hidden Layer B refuses with hidden-layer-ancestor.
    await expect(
      coordinator.activate(fixture.cCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.cCalloutId,
      ownerId: fixture.layoutId,
      childId: fixture.section2Id,
      nearestReachableOwnerId: fixture.layoutId,
      reason: "authority-boundary",
    });
    await expect(
      coordinator.activate(fixture.bCalloutId, { origin: "learner-interaction-rule" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.bCalloutId,
      ownerId: fixture.section1Id,
      childId: fixture.section1LayerBId,
      nearestReachableOwnerId: fixture.section1Id,
      reason: "hidden-layer-ancestor",
    });
    await expectCueExecutorAncestorRefusals(coordinator, {
      layoutId: fixture.layoutId,
      hiddenSectionId: fixture.section2Id,
      hiddenSectionChildId: fixture.cCalloutId,
      activeSectionId: fixture.section1Id,
      hiddenLayerId: fixture.section1LayerBId,
      hiddenLayerChildId: fixture.bCalloutId,
    });

    // Play to 1_000ms before-actions wait precisely at Section 1's Layer cut.
    const started = await controls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
    });
    expect(controls.getSnapshot().position).toEqual({
      timeMs: 1_000,
      side: "before-actions",
    });
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "available");
    expect(section1Target.style.opacity).toBe("1");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(aCallout.style.opacity).toBe("1");

    // Record learner answer in Page 1 Layer A.
    const checkbox = () => requiredElement<HTMLElement>(s1LayerA, '[role="checkbox"]');
    expect(checkbox()).toHaveAttribute("aria-checked", "false");
    await userEvent.click(checkbox());
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Navigate to Page 2 using the real Paginated control while Page 1 is on Layer A.
    await userEvent.click(requiredButtonByLabel("Practice"));
    await waitForCondition(
      () => requiredButtonByLabel("Practice").getAttribute("aria-current") === "page",
    );
    expectExclusiveLayer(s2LayerC, s2LayerD);

    // Advance past Section 1's 1_000ms cut to Section 2's 1_500ms after-actions cut hold.
    const releasedFirst = await controls.advance();
    if (releasedFirst.isErr()) {
      throw new Error(`Expected Continue to succeed: ${releasedFirst.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_500;
    });
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      position: { timeMs: 1_500, side: "after-actions" },
    });
    expectExclusiveLayer(s2LayerD, s2LayerC);
    expect(section2Target).toHaveAttribute("data-presentation-availability", "withheld");

    // Re-enter Page 1 using the real Paginated control: immediately shows Layer B + bCallout + Section 1 revealed.
    await userEvent.click(requiredButtonByLabel("Overview"));
    await waitForCondition(
      () => requiredButtonByLabel("Overview").getAttribute("aria-current") === "page",
    );
    expectExclusiveLayer(s1LayerB, s1LayerA);
    expect(s1LayerA.getClientRects()).toHaveLength(0);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "available");
    expect(section1Target.style.opacity).toBe("1");
    expect(bCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(bCallout.style.opacity).toBe("1");

    // Release the 1_500ms after-actions hold: timed paginated.select(Practice) runs at 1_550ms
    // WHILE Section 2 is still visually withheld (reveals at 1_650..1_800ms), then Section 2 + dCallout reveal.
    const cueReports: PresentationCueReport[] = [];
    const unsubscribeCues = controls.subscribeCueReports((report) => cueReports.push(report));
    try {
      const releasedSecond = await controls.advance();
      if (releasedSecond.isErr()) {
        throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
      }
      await waitForCondition(() => controls.getSnapshot().phase === "completed");
    } finally {
      unsubscribeCues();
    }
    expect(cueReports).toContainEqual(
      expect.objectContaining({
        scheduledAtMs: 1_550,
        outcome: { kind: "succeeded" },
      }),
    );
    expect(requiredButtonByLabel("Practice")).toHaveAttribute("aria-current", "page");
    expectExclusiveLayer(s2LayerD, s2LayerC);
    expect(section2Target).toHaveAttribute("data-presentation-availability", "available");
    expect(section2Target.style.opacity).toBe("1");
    expect(dCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(dCallout.style.opacity).toBe("1");

    // Reverse seek to 600ms: deterministically restores baseline Page 1 (Overview), Layer A/C,
    // Section 1 + aCallout available, and preserves the learner Checklist answer.
    controls.pause();
    await expectAppliedSeek(composition, 600);
    await waitForCondition(
      () => requiredButtonByLabel("Overview").getAttribute("aria-current") === "page",
    );
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "available");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Reverse seek to 100ms (before Section 1 reveal): Section 1 and aCallout return to withheld.
    await expectAppliedSeek(composition, 100);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "withheld");
    expect(section1Target).toHaveAttribute("aria-hidden", "true");
    expect(section1Target.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Forward seek to 1_950ms: reconstructs Practice Page via paginated.select, reveals Section 2 + dCallout.
    await expectAppliedSeek(composition, 1_950);
    await waitForCondition(
      () => requiredButtonByLabel("Practice").getAttribute("aria-current") === "page",
    );
    expectExclusiveLayer(s2LayerD, s2LayerC);
    expect(section2Target).toHaveAttribute("data-presentation-availability", "available");
    expect(section2Target.style.opacity).toBe("1");
    expect(dCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(dCallout.style.opacity).toBe("1");

    // Restart to t=0: restores Overview Page + Layer A + withheld Section 1/aCallout while preserving learner answer.
    const restarted = await controls.restart();
    if (restarted.isErr()) {
      throw new Error(`Expected Restart to succeed: ${restarted.error.reason}`);
    }
    await waitForCondition(
      () => requiredButtonByLabel("Overview").getAttribute("aria-current") === "page",
    );
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expect(section1Target).toHaveAttribute("data-presentation-availability", "withheld");
    expect(section1Target.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");
  });

  it("runs Accordion panel-only A/B Layers while keeping title disclosure outside, with container+callout animation, before/after cut holds, open/close reconstruction, reverse seek, restart and preserved answers", async () => {
    const fixture = createAccordionFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;

    const layoutTarget = requiredTarget(fixture.layoutId);
    const s1LayerA = requiredLayer(fixture.section1LayerAId);
    const s1LayerB = requiredLayer(fixture.section1LayerBId);
    const s2LayerC = requiredLayer(fixture.section2LayerCId);
    const s2LayerD = requiredLayer(fixture.section2LayerDId);
    const aCallout = requiredTarget(fixture.aCalloutId);
    const bCallout = requiredTarget(fixture.bCalloutId);
    const dCallout = requiredTarget(fixture.dCalloutId);
    const firstTrigger = requiredAccordionTrigger("First");
    const secondTrigger = requiredAccordionTrigger("Second");

    // Accordion Section owns panel Layers only; title/disclosure stays outside panel & Section Layers.
    expect(firstTrigger.closest('[data-slot="accordion-section-panel"]')).toBeNull();
    expect(firstTrigger.closest(`[data-layer-owner-id="${fixture.section1Id}"]`)).toBeNull();
    expect(secondTrigger.closest('[data-slot="accordion-section-panel"]')).toBeNull();
    expect(secondTrigger.closest(`[data-layer-owner-id="${fixture.section2Id}"]`)).toBeNull();
    expect(s1LayerA.closest('[data-slot="accordion-section-panel"]')).not.toBeNull();
    expect(s1LayerA.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);
    expect(s1LayerB.getAttribute("data-layer-owner-id")).toBe(fixture.section1Id);

    expect(firstTrigger).toHaveAttribute("aria-expanded", "true");
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
    expect(layoutTarget).toHaveAttribute("aria-hidden", "true");
    expect(layoutTarget.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");

    // Visual withholding on Accordion Layout still permits semantic activation of open Section 1 Layer A.
    await expect(
      coordinator.activate(fixture.aCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({ kind: "reached", requestedId: fixture.aCalloutId });

    // Ancestor guards: closed Section 2 refuses with authority-boundary; open Section 1 hidden Layer B refuses with hidden-layer-ancestor.
    await expect(
      coordinator.activate(fixture.cCalloutId, { origin: "configured-presentation" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.cCalloutId,
      ownerId: fixture.layoutId,
      childId: fixture.section2Id,
      nearestReachableOwnerId: fixture.layoutId,
      reason: "authority-boundary",
    });
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");

    await expect(
      coordinator.activate(fixture.bCalloutId, { origin: "learner-interaction-rule" }),
    ).resolves.toEqual({
      kind: "refused",
      requestedId: fixture.bCalloutId,
      ownerId: fixture.section1Id,
      childId: fixture.section1LayerBId,
      nearestReachableOwnerId: fixture.section1Id,
      reason: "hidden-layer-ancestor",
    });
    expectExclusiveLayer(s1LayerA, s1LayerB);

    await expectCueExecutorAncestorRefusals(coordinator, {
      layoutId: fixture.layoutId,
      hiddenSectionId: fixture.section2Id,
      hiddenSectionChildId: fixture.cCalloutId,
      activeSectionId: fixture.section1Id,
      hiddenLayerId: fixture.section1LayerBId,
      hiddenLayerChildId: fixture.bCalloutId,
    });

    // Play to 1_000ms before-actions wait precisely at Section 1's Layer cut.
    const started = await controls.play();
    if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
    });
    expect(controls.getSnapshot().position).toEqual({
      timeMs: 1_000,
      side: "before-actions",
    });
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
    expect(layoutTarget.style.opacity).toBe("1");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(aCallout.style.opacity).toBe("1");

    // Record learner answer in Section 1 Layer A.
    const checkbox = () => requiredElement<HTMLElement>(s1LayerA, '[role="checkbox"]');
    expect(checkbox()).toHaveAttribute("aria-checked", "false");
    await userEvent.click(checkbox());
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Collapse Section 1 and open Section 2 via real Accordion disclosure control while Section 1 is on Layer A.
    await userEvent.click(secondTrigger);
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "false" &&
        secondTrigger.getAttribute("aria-expanded") === "true",
    );
    expect(firstTrigger.getBoundingClientRect().height).toBeGreaterThan(0);

    // Release 1_000ms before-actions hold -> cuts Section 1 A->B while collapsed, cuts Section 2 C->D at 1_500ms,
    // and holds at 1_500ms after-actions BEFORE Continue.
    const releasedFirst = await controls.advance();
    if (releasedFirst.isErr()) {
      throw new Error(`Expected Continue to succeed: ${releasedFirst.error.reason}`);
    }
    await waitForCondition(() => {
      const snapshot = controls.getSnapshot();
      return snapshot.phase === "held" && snapshot.position.timeMs === 1_500;
    });
    expect(controls.getSnapshot()).toMatchObject({
      phase: "held",
      position: { timeMs: 1_500, side: "after-actions" },
    });
    expectExclusiveLayer(s2LayerD, s2LayerC);
    expect(firstTrigger.closest("[inert]")).toBeNull();
    expect(firstTrigger.getBoundingClientRect().height).toBeGreaterThan(0);

    // Re-expand Section 1 via real Accordion disclosure trigger: immediately shows Layer B + bCallout at shared time 1_500ms.
    await userEvent.click(firstTrigger);
    await waitForCondition(() => firstTrigger.getAttribute("aria-expanded") === "true");
    expectExclusiveLayer(s1LayerB, s1LayerA);
    expect(s1LayerA.getClientRects()).toHaveLength(0);
    expect(bCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(bCallout.style.opacity).toBe("1");
    expect(bCallout.getBoundingClientRect().height).toBeGreaterThan(0);

    // Release 1_500ms after-actions hold: executes timed open(Second) at 1_600ms and close(Second) at 1_900ms.
    const cueReports: PresentationCueReport[] = [];
    const unsubscribeCues = controls.subscribeCueReports((report) => cueReports.push(report));
    try {
      const releasedSecond = await controls.advance();
      if (releasedSecond.isErr()) {
        throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
      }
      await waitForCondition(() => controls.getSnapshot().phase === "completed");
    } finally {
      unsubscribeCues();
    }
    expect(cueReports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ scheduledAtMs: 1_600, outcome: { kind: "succeeded" } }),
        expect.objectContaining({ scheduledAtMs: 1_900, outcome: { kind: "succeeded" } }),
      ]),
    );
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "false" &&
        secondTrigger.getAttribute("aria-expanded") === "false",
    );

    // Reverse seek to 1_750ms (after open(Second), before close(Second)): reconstructs Second open + Layer D + dCallout.
    controls.pause();
    await expectAppliedSeek(composition, 1_750);
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "false" &&
        secondTrigger.getAttribute("aria-expanded") === "true",
    );
    expectExclusiveLayer(s2LayerD, s2LayerC);
    expect(dCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(dCallout.style.opacity).toBe("1");

    // Forward seek to 2_000ms (after close(Second)): reconstructs both sections closed.
    await expectAppliedSeek(composition, 2_000);
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "false" &&
        secondTrigger.getAttribute("aria-expanded") === "false",
    );

    // Reverse seek to 600ms: restores baseline First open / Second closed, Layer A/C, Layout + aCallout available, preserves Checklist answer.
    await expectAppliedSeek(composition, 600);
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "true" &&
        secondTrigger.getAttribute("aria-expanded") === "false",
    );
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expectExclusiveLayer(s2LayerC, s2LayerD);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "available");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "available");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Reverse seek to 100ms (before Layout reveal): Layout container and aCallout return to withheld.
    await expectAppliedSeek(composition, 100);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
    expect(layoutTarget).toHaveAttribute("aria-hidden", "true");
    expect(layoutTarget.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Restart to t=0: restores baseline First open + Layer A + withheld Layout/aCallout, keeps disclosure triggers outside Layers, preserves learner answer.
    const restarted = await controls.restart();
    if (restarted.isErr()) {
      throw new Error(`Expected Restart to succeed: ${restarted.error.reason}`);
    }
    await waitForCondition(
      () =>
        firstTrigger.getAttribute("aria-expanded") === "true" &&
        secondTrigger.getAttribute("aria-expanded") === "false",
    );
    expectExclusiveLayer(s1LayerA, s1LayerB);
    expect(layoutTarget).toHaveAttribute("data-presentation-availability", "withheld");
    expect(layoutTarget.style.opacity).toBe("0");
    expect(aCallout).toHaveAttribute("data-presentation-availability", "withheld");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");
    expect(firstTrigger.closest('[data-slot="accordion-section-panel"]')).toBeNull();
    expect(firstTrigger.getBoundingClientRect().height).toBeGreaterThan(0);
  });

  it("executes accordion.close on a closed Section without opening it or closing the open sibling, and never mutates on aborted commands", async () => {
    const fixture = createSingleOpenCloseAccordionFixture();
    const { editor } = await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.section1LayerAId,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;
    const coordinator = getSemanticTargetInteractionEnvironmentForEditor(editor).coordinator;
    const firstTrigger = requiredAccordionTrigger("First");
    const secondTrigger = requiredAccordionTrigger("Second");

    expect(firstTrigger).toHaveAttribute("aria-expanded", "true");
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");

    const observedOpenStates: Array<readonly string[]> = [];
    const observedChangeOrigins: string[] = [];
    const unsubscribeStore = subscribeToLayoutInteractionStore(editor, (state, previousState) => {
      const nextOpen = state.openAccordionSectionsByLayoutId[fixture.layoutId];
      if (nextOpen !== previousState.openAccordionSectionsByLayoutId[fixture.layoutId]) {
        observedOpenStates.push([...(nextOpen ?? [])]);
      }
      const nextChange = state.lastSectionChangeByLayoutId[fixture.layoutId];
      if (
        nextChange &&
        nextChange !== previousState.lastSectionChangeByLayoutId[fixture.layoutId]
      ) {
        observedChangeOrigins.push(`${nextChange.origin}:${nextChange.sectionId}`);
      }
    });
    let secondExpandedObserved = false;
    const domObserver = new MutationObserver(() => {
      if (secondTrigger.getAttribute("aria-expanded") === "true") {
        secondExpandedObserved = true;
      }
    });
    domObserver.observe(requirePresent(host), { attributes: true, subtree: true });

    const cueReports: PresentationCueReport[] = [];
    const unsubscribeCues = controls.subscribeCueReports((report) => cueReports.push(report));
    try {
      const started = await controls.play();
      if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
      await waitForCondition(() => controls.getSnapshot().phase === "completed");
    } finally {
      unsubscribeCues();
      unsubscribeStore();
      domObserver.disconnect();
    }

    expect(cueReports).toContainEqual(
      expect.objectContaining({
        scheduledAtMs: 200,
        outcome: { kind: "succeeded" },
      }),
    );
    expect(firstTrigger).toHaveAttribute("aria-expanded", "true");
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");
    expect(secondExpandedObserved).toBe(false);
    expect(observedOpenStates.some((openIds) => openIds.includes(fixture.section2Id))).toBe(false);
    expect(observedOpenStates.some((openIds) => !openIds.includes(fixture.section1Id))).toBe(false);
    expect(observedChangeOrigins.some((entry) => entry.startsWith("semantic-activation:"))).toBe(
      false,
    );

    // Seek parity: seeking past close(Second) produces the identical state and succeeded outcome.
    const seekResult = await composition.seek(400);
    if (seekResult.isErr()) {
      throw new Error(`Expected seek(400) to succeed: ${seekResult.error.reason}`);
    }
    expect(seekResult.value.kind).toBe("applied");
    expect(seekResult.value.cueReports).toEqual([
      expect.objectContaining({ scheduledAtMs: 200, outcome: { kind: "succeeded" } }),
    ]);
    await nextFrame();
    expect(firstTrigger).toHaveAttribute("aria-expanded", "true");
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");

    // Cancellation / aborted command must never prematurely mutate own selection.
    const aborted = new AbortController();
    aborted.abort();
    const controlBindings = {
      get: () => ({
        ownerId: fixture.layoutId,
        commandExecutor: {
          execute: vi.fn(async () => Result.err({ reason: "cancelled" as const })),
        },
      }),
    };
    const cueExecutor = createPresentationCueExecutor({
      semanticTargets: coordinator,
      controlBindings,
      origin: "configured-presentation",
    });
    const abortedOutcome = await cueExecutor.execute({
      command: {
        kind: "target-command",
        ownerId: fixture.layoutId,
        targetId: fixture.section2Id,
        type: "open",
      },
      signal: aborted.signal,
    });
    expect(abortedOutcome).toEqual({
      kind: "target-not-reached",
      result: { kind: "interrupted", requestedId: fixture.section2Id },
    });
    expect(
      getLayoutInteractionStoreState(editor).openAccordionSectionsByLayoutId[fixture.layoutId],
    ).toEqual([fixture.section1Id]);
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");

    // Even when a command executor cancels after strict ancestor check, no premature mutation occurs.
    const cancelledOutcome = await cueExecutor.execute({
      command: {
        kind: "target-command",
        ownerId: fixture.layoutId,
        targetId: fixture.section2Id,
        type: "open",
      },
      signal: new AbortController().signal,
    });
    expect(cancelledOutcome).toEqual({
      kind: "control-command-error",
      error: { reason: "cancelled" },
    });
    expect(
      getLayoutInteractionStoreState(editor).openAccordionSectionsByLayoutId[fixture.layoutId],
    ).toEqual([fixture.section1Id]);
    expect(secondTrigger).toHaveAttribute("aria-expanded", "false");
  });

  it("reconstructs nested Layouts against scheduled layerTracks and outer feature state without transient Layer flips", async () => {
    const fixture = createNestedReconstructionFixture();
    await mountSlideshow(
      fixture.content,
      fixture.surfaceId,
      fixture.configuration,
      fixture.regionLayer1Id,
    );
    const composition = requiredPresentationComposition();
    const controls = composition.presentationControls;

    const regionLayer1 = requiredLayer(fixture.regionLayer1Id);
    const regionLayer2 = requiredLayer(fixture.regionLayer2Id);
    const detailsLayerC = requiredLayer(fixture.detailsLayerCId);
    const detailsLayerD = requiredLayer(fixture.detailsLayerDId);
    const checkbox = () => requiredElement<HTMLElement>(detailsLayerC, '[role="checkbox"]');

    // Live playback through exact before-actions (1_000ms) and after-actions (1_500ms) holds.
    const liveReports: PresentationCueReport[] = [];
    const unsubscribeLive = controls.subscribeCueReports((report) => liveReports.push(report));
    try {
      const started = await controls.play();
      if (started.isErr()) throw new Error(`Expected playback to start: ${started.error.reason}`);
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_000;
      });
      expect(controls.getSnapshot().position).toEqual({ timeMs: 1_000, side: "before-actions" });
      expectExclusiveLayer(regionLayer1, regionLayer2);
      expectExclusiveLayer(detailsLayerC, detailsLayerD);
      expect(requiredTab("Details")).toHaveAttribute("aria-selected", "true");
      expect(requiredTab("Beta")).toHaveAttribute("aria-selected", "true");
      expect(requiredAccordionTrigger("Inner B")).toHaveAttribute("aria-expanded", "true");

      // Record a real learner answer while held at 1_000ms; must survive all seeks and reverse seeks.
      expect(checkbox()).toHaveAttribute("aria-checked", "false");
      await userEvent.click(checkbox());
      expect(checkbox()).toHaveAttribute("aria-checked", "true");

      const releasedFirst = await controls.advance();
      if (releasedFirst.isErr()) {
        throw new Error(`Expected Continue to succeed: ${releasedFirst.error.reason}`);
      }
      await waitForCondition(() => {
        const snapshot = controls.getSnapshot();
        return snapshot.phase === "held" && snapshot.position.timeMs === 1_500;
      });
      expect(controls.getSnapshot().position).toEqual({ timeMs: 1_500, side: "after-actions" });
      expectExclusiveLayer(regionLayer2, regionLayer1);
      expectExclusiveLayer(detailsLayerD, detailsLayerC);
      expect(requiredTab("L2 Second")).toHaveAttribute("aria-selected", "true");

      const releasedSecond = await controls.advance();
      if (releasedSecond.isErr()) {
        throw new Error(`Expected second Continue to succeed: ${releasedSecond.error.reason}`);
      }
      await waitForCondition(() => controls.getSnapshot().phase === "completed");
    } finally {
      unsubscribeLive();
    }

    expectExclusiveLayer(regionLayer1, regionLayer2);
    expectExclusiveLayer(detailsLayerD, detailsLayerC);
    expect(requiredTab("Details")).toHaveAttribute("aria-selected", "true");
    expect(requiredTab("Beta")).toHaveAttribute("aria-selected", "true");
    expect(requiredTab("L2 Second")).toHaveAttribute("aria-selected", "true");
    expect(requiredButtonByLabel("Inner Page 2")).toHaveAttribute("aria-current", "page");

    const liveOutcomesByTime = new Map(liveReports.map((r) => [r.scheduledAtMs, r.outcome]));
    expect(liveOutcomesByTime.get(300)).toMatchObject({
      kind: "target-not-reached",
      result: { kind: "refused", reason: "authority-boundary", ownerId: fixture.outerTabsId },
    });
    expect(liveOutcomesByTime.get(400)).toMatchObject({
      kind: "target-not-reached",
      result: { kind: "refused", reason: "hidden-layer-ancestor", ownerId: fixture.regionId },
    });
    expect(liveOutcomesByTime.get(500)).toEqual({ kind: "succeeded" });
    expect(liveOutcomesByTime.get(600)).toEqual({ kind: "succeeded" });
    expect(liveOutcomesByTime.get(700)).toMatchObject({
      kind: "target-not-reached",
      result: {
        kind: "refused",
        reason: "hidden-layer-ancestor",
        ownerId: fixture.outerDetailsSectionId,
      },
    });
    expect(liveOutcomesByTime.get(800)).toEqual({ kind: "succeeded" });
    expect(liveOutcomesByTime.get(1_200)).toEqual({ kind: "succeeded" });
    expect(liveOutcomesByTime.get(1_900)).toEqual({ kind: "succeeded" });

    // Seek to 1_400ms (Region Layer 2 active, Region Layer 1 hidden), then reverse seek to 1_250ms
    // (BOTH pre-seek and destination have Region Layer 2 active and Region Layer 1 hidden!).
    // Must reconstruct cues at 300..1_200ms against layerTracks at each cue's scheduled position
    // with ZERO transient publication of Region Layer 1!
    controls.pause();
    const seek1400 = await composition.seek(1_400);
    if (seek1400.isErr()) throw new Error(`Expected seek(1400): ${seek1400.error.reason}`);
    await nextFrame();
    expectExclusiveLayer(regionLayer2, regionLayer1);

    const transientLayer1Activations: string[] = [];
    const layerMutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state" && record.target instanceof Element) {
          const el = record.target;
          transientLayer1Activations.push(
            `${el.getAttribute("data-layer-id")}:${el.getAttribute("data-layer-state")}`,
          );
        }
      }
    });
    layerMutationObserver.observe(requirePresent(host), { attributes: true, subtree: true });

    let seek1250: Awaited<ReturnType<typeof composition.seek>>;
    try {
      seek1250 = await composition.seek(1_250);
    } finally {
      layerMutationObserver.disconnect();
    }
    if (seek1250.isErr()) throw new Error(`Expected seek(1250): ${seek1250.error.reason}`);
    expect(seek1250.value.kind).toBe("applied");
    await nextFrame();

    // ZERO transient Layer flips (Region Layer 2 was already active at 1_400ms and stays active at 1_250ms)!
    expect(transientLayer1Activations).toEqual([]);
    expectExclusiveLayer(regionLayer2, regionLayer1);
    expectExclusiveLayer(detailsLayerC, detailsLayerD);

    // Exact outcome parity with live playback for all due cues through 1_250ms!
    const seek1250ByTime = new Map(
      seek1250.value.cueReports.map((r) => [r.scheduledAtMs, r.outcome]),
    );
    for (const atMs of [300, 400, 500, 600, 700, 800, 1_200]) {
      expect(seek1250ByTime.get(atMs)).toEqual(liveOutcomesByTime.get(atMs));
    }
    // Inverse case: innerTabsInLayer1 (in Region Layer 1, hidden at 1_250ms!) succeeded at 500ms -> Beta!
    expect(requiredTab("Beta")).toHaveAttribute("aria-selected", "true");
    // Outer Tabs succeeded at 600ms -> Details; Inner Accordion succeeded at 800ms -> Inner B!
    expect(requiredTab("Details")).toHaveAttribute("aria-selected", "true");
    expect(requiredAccordionTrigger("Inner B")).toHaveAttribute("aria-expanded", "true");
    // Inner Paginated (in Details Layer D, hidden at 700ms!) was REFUSED -> stayed on Inner Page 1!
    expect(requiredButtonByLabel("Inner Page 1")).toHaveAttribute("aria-current", "page");
    // Layer 2 Tabs succeeded at 1_200ms -> L2 Second!
    expect(requiredTab("L2 Second")).toHaveAttribute("aria-selected", "true");

    // Reverse seek to 750ms (before 800ms innerAccordion.open, after 600ms outerTabs.select):
    // 300ms was refused (authority-boundary), 400ms was refused (hidden-layer-ancestor),
    // 500ms succeeded (Beta), 600ms succeeded (Details), 700ms was refused (hidden-layer-ancestor).
    const seek750 = await composition.seek(750);
    if (seek750.isErr()) throw new Error(`Expected seek(750): ${seek750.error.reason}`);
    await nextFrame();
    expectExclusiveLayer(regionLayer1, regionLayer2);
    expectExclusiveLayer(detailsLayerC, detailsLayerD);
    expect(requiredTab("Details")).toHaveAttribute("aria-selected", "true");
    expect(requiredTab("Beta")).toHaveAttribute("aria-selected", "true");
    expect(requiredAccordionTrigger("Inner A")).toHaveAttribute("aria-expanded", "true");
    expect(requiredAccordionTrigger("Inner B")).toHaveAttribute("aria-expanded", "false");
    expect(requiredButtonByLabel("Inner Page 1")).toHaveAttribute("aria-current", "page");
    expect(requiredTab("L2 First")).toHaveAttribute("aria-selected", "true");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Seek to exact 1_000ms (before-actions wait) and 1_500ms (after-actions wait) and 2_000ms.
    const seek1000 = await composition.seek(1_000);
    if (seek1000.isErr()) throw new Error(`Expected seek(1000): ${seek1000.error.reason}`);
    expect(seek1000.value.position).toEqual({ timeMs: 1_000, side: "before-actions" });
    await nextFrame();
    expectExclusiveLayer(regionLayer1, regionLayer2);
    expect(requiredAccordionTrigger("Inner B")).toHaveAttribute("aria-expanded", "true");
    expect(requiredTab("L2 First")).toHaveAttribute("aria-selected", "true");

    const seek2000 = await composition.seek(2_000);
    if (seek2000.isErr()) throw new Error(`Expected seek(2000): ${seek2000.error.reason}`);
    await nextFrame();
    expectExclusiveLayer(regionLayer1, regionLayer2);
    expectExclusiveLayer(detailsLayerD, detailsLayerC);
    expect(requiredButtonByLabel("Inner Page 2")).toHaveAttribute("aria-current", "page");
    expect(requiredTab("Beta")).toHaveAttribute("aria-selected", "true");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");

    // Latest-only seek cancellation: superseding an in-flight seek never publishes stale destination Layers.
    const cancellationMutations: string[] = [];
    const cancelObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state" && record.target instanceof Element) {
          const el = record.target;
          cancellationMutations.push(
            `${el.getAttribute("data-layer-id")}:${el.getAttribute("data-layer-state")}`,
          );
        }
      }
    });
    cancelObserver.observe(requirePresent(host), { attributes: true, subtree: true });
    let supersededSeek: Awaited<ReturnType<typeof composition.seek>>;
    let latestSeek: Awaited<ReturnType<typeof composition.seek>>;
    try {
      const firstPromise = composition.seek(1_250);
      const secondPromise = composition.seek(750);
      [supersededSeek, latestSeek] = await Promise.all([firstPromise, secondPromise]);
    } finally {
      cancelObserver.disconnect();
    }
    if (supersededSeek.isErr() || latestSeek.isErr()) {
      throw new Error("Expected superseded and latest seeks to resolve.");
    }
    expect(supersededSeek.value.kind).toBe("superseded");
    expect(latestSeek.value.kind).toBe("applied");
    await nextFrame();
    // Region Layer 2 (1_250ms) must NEVER have been transiently activated!
    expect(
      cancellationMutations.some((entry) => entry === `${fixture.regionLayer2Id}:active`),
    ).toBe(false);
    expectExclusiveLayer(regionLayer1, regionLayer2);
    expectExclusiveLayer(detailsLayerC, detailsLayerD);
    expect(requiredAccordionTrigger("Inner A")).toHaveAttribute("aria-expanded", "true");
    expect(requiredAccordionTrigger("Inner B")).toHaveAttribute("aria-expanded", "false");
    expect(checkbox()).toHaveAttribute("aria-checked", "true");
  });
});

interface SectionLayerFixture {
  readonly content: JSONContent;
  readonly configuration: PresentationConfigurationV1;
  readonly surfaceId: SurfaceId;
  readonly layoutId: EmbeddedNodeId;
  readonly section1Id: EmbeddedNodeId;
  readonly section2Id: EmbeddedNodeId;
  readonly section1LayerAId: EmbeddedNodeId;
  readonly section1LayerBId: EmbeddedNodeId;
  readonly section2LayerCId: EmbeddedNodeId;
  readonly section2LayerDId: EmbeddedNodeId;
  readonly aCalloutId: EmbeddedNodeId;
  readonly bCalloutId: EmbeddedNodeId;
  readonly cCalloutId: EmbeddedNodeId;
  readonly dCalloutId: EmbeddedNodeId;
}

function createTabsFixture(): SectionLayerFixture {
  const ids = createCommonIds();
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: ids.surfaceId,
        durationMs: 2_100,
        layerTracks: [
          {
            ownerId: ids.section1Id,
            initialLayerId: ids.section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: ids.section1LayerBId }],
          },
          {
            ownerId: ids.section2Id,
            initialLayerId: ids.section2LayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_600, layerId: ids.section2LayerDId }],
          },
        ],
        actions: [
          revealAction(ids.layoutId, 150, 150),
          revealAction(ids.aCalloutId, 400, 150),
          revealAction(ids.cCalloutId, 400, 150),
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_000,
            boundary: "before-actions",
          },
          revealAction(ids.bCalloutId, 1_150, 150),
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_450,
            command: {
              kind: "target-command",
              targetId: ids.section2Id,
              type: "select",
            },
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_600,
            boundary: "after-actions",
          },
          revealAction(ids.dCalloutId, 1_700, 150),
        ],
      },
    ],
  };

  const layout: JSONContent = {
    type: "layout",
    attrs: {
      id: ids.layoutId,
      variant: "tabs",
      options: { variant: "default", label: "Lesson tabs" },
    },
    content: [
      {
        type: "section",
        attrs: { id: ids.section1Id, role: "tab-panel", options: { label: "Overview" } },
        content: [
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Overview Layer A intro"),
              callout(ids.aCalloutId, "Overview Layer A callout", "Timed Layer A content"),
              checklist("Remember learner answer"),
            ],
            { createId: () => ids.section1LayerAId },
          ),
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Overview Layer B intro"),
              callout(ids.bCalloutId, "Overview Layer B callout", "Timed Layer B content"),
            ],
            { createId: () => ids.section1LayerBId },
          ),
        ],
      },
      {
        type: "section",
        attrs: { id: ids.section2Id, role: "tab-panel", options: { label: "Practice" } },
        content: [
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Practice Layer C intro"),
              callout(ids.cCalloutId, "Practice Layer C callout", "Timed Layer C content"),
            ],
            { createId: () => ids.section2LayerCId },
          ),
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Practice Layer D intro"),
              callout(ids.dCalloutId, "Practice Layer D callout", "Timed Layer D content"),
            ],
            { createId: () => ids.section2LayerDId },
          ),
        ],
      },
    ],
  };

  return {
    ...ids,
    configuration,
    content: buildSlideshowDocument(ids.surfaceId, layout, configuration),
  };
}

function createPaginatedFixture(): SectionLayerFixture {
  const ids = createCommonIds();
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: ids.surfaceId,
        durationMs: 2_100,
        layerTracks: [
          {
            ownerId: ids.section1Id,
            initialLayerId: ids.section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: ids.section1LayerBId }],
          },
          {
            ownerId: ids.section2Id,
            initialLayerId: ids.section2LayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_500, layerId: ids.section2LayerDId }],
          },
        ],
        actions: [
          revealAction(ids.section1Id, 150, 150),
          revealAction(ids.aCalloutId, 400, 150),
          revealAction(ids.cCalloutId, 400, 150),
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_000,
            boundary: "before-actions",
          },
          revealAction(ids.bCalloutId, 1_150, 150),
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_500,
            boundary: "after-actions",
          },
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_550,
            command: {
              kind: "target-command",
              targetId: ids.section2Id,
              type: "select",
            },
          },
          revealAction(ids.section2Id, 1_650, 150),
          revealAction(ids.dCalloutId, 1_700, 150),
        ],
      },
    ],
  };

  const layout: JSONContent = {
    type: "layout",
    attrs: { id: ids.layoutId, variant: "paginated" },
    content: [
      {
        type: "section",
        attrs: { id: ids.section1Id, role: "page", options: { label: "Overview" } },
        content: [
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Page 1 Layer A intro"),
              callout(ids.aCalloutId, "Page 1 Layer A callout", "Timed Page 1 A content"),
              checklist("Remember Paginated answer"),
            ],
            { createId: () => ids.section1LayerAId },
          ),
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Page 1 Layer B intro"),
              callout(ids.bCalloutId, "Page 1 Layer B callout", "Timed Page 1 B content"),
            ],
            { createId: () => ids.section1LayerBId },
          ),
        ],
      },
      {
        type: "section",
        attrs: { id: ids.section2Id, role: "page", options: { label: "Practice" } },
        content: [
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Page 2 Layer C intro"),
              callout(ids.cCalloutId, "Page 2 Layer C callout", "Timed Page 2 C content"),
            ],
            { createId: () => ids.section2LayerCId },
          ),
          createLayerWithContent(
            [
              paragraph(createEmbeddedNodeId(), "Page 2 Layer D intro"),
              callout(ids.dCalloutId, "Page 2 Layer D callout", "Timed Page 2 D content"),
            ],
            { createId: () => ids.section2LayerDId },
          ),
        ],
      },
    ],
  };

  return {
    ...ids,
    configuration,
    content: buildSlideshowDocument(ids.surfaceId, layout, configuration),
  };
}

function createAccordionFixture(): SectionLayerFixture {
  const ids = createCommonIds();
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: ids.surfaceId,
        durationMs: 2_200,
        layerTracks: [
          {
            ownerId: ids.section1Id,
            initialLayerId: ids.section1LayerAId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_000, layerId: ids.section1LayerBId }],
          },
          {
            ownerId: ids.section2Id,
            initialLayerId: ids.section2LayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_500, layerId: ids.section2LayerDId }],
          },
        ],
        actions: [
          revealAction(ids.layoutId, 150, 150),
          revealAction(ids.aCalloutId, 400, 150),
          revealAction(ids.cCalloutId, 400, 150),
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_000,
            boundary: "before-actions",
          },
          revealAction(ids.bCalloutId, 1_150, 150),
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_500,
            boundary: "after-actions",
          },
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_600,
            command: {
              kind: "target-command",
              targetId: ids.section2Id,
              type: "open",
            },
          },
          revealAction(ids.dCalloutId, 1_600, 100),
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_900,
            command: {
              kind: "target-command",
              targetId: ids.section2Id,
              type: "close",
            },
          },
        ],
      },
    ],
  };

  const base = accordionLayoutDefinition.createContent({
    options: { sections: 2, allowMultiple: false, labels: ["First", "Second"] },
  });
  const [firstSection, secondSection] = base.content ?? [];
  if (!firstSection || !secondSection) throw new Error("Expected two Accordion sections.");
  const [firstTitle, firstPanel] = firstSection.content ?? [];
  const [secondTitle, secondPanel] = secondSection.content ?? [];
  if (!firstTitle || !firstPanel || !secondTitle || !secondPanel) {
    throw new Error("Expected Accordion title and panel slots.");
  }

  const layout: JSONContent = {
    ...base,
    attrs: { ...base.attrs, id: ids.layoutId },
    content: [
      {
        ...firstSection,
        attrs: { ...firstSection.attrs, id: ids.section1Id },
        content: [
          firstTitle,
          {
            ...firstPanel,
            content: [
              createLayerWithContent(
                [
                  paragraph(createEmbeddedNodeId(), "Accordion 1 Layer A intro"),
                  callout(ids.aCalloutId, "Accordion 1 Layer A", "Timed Accordion 1 A"),
                  checklist("Remember Accordion answer"),
                ],
                { createId: () => ids.section1LayerAId },
              ),
              createLayerWithContent(
                [
                  paragraph(createEmbeddedNodeId(), "Accordion 1 Layer B intro"),
                  callout(ids.bCalloutId, "Accordion 1 Layer B", "Timed Accordion 1 B"),
                ],
                { createId: () => ids.section1LayerBId },
              ),
            ],
          },
        ],
      },
      {
        ...secondSection,
        attrs: { ...secondSection.attrs, id: ids.section2Id },
        content: [
          secondTitle,
          {
            ...secondPanel,
            content: [
              createLayerWithContent(
                [
                  paragraph(createEmbeddedNodeId(), "Accordion 2 Layer C intro"),
                  callout(ids.cCalloutId, "Accordion 2 Layer C", "Timed Accordion 2 C"),
                ],
                { createId: () => ids.section2LayerCId },
              ),
              createLayerWithContent(
                [
                  paragraph(createEmbeddedNodeId(), "Accordion 2 Layer D intro"),
                  callout(ids.dCalloutId, "Accordion 2 Layer D", "Timed Accordion 2 D"),
                ],
                { createId: () => ids.section2LayerDId },
              ),
            ],
          },
        ],
      },
    ],
  };

  return {
    ...ids,
    configuration,
    content: buildSlideshowDocument(ids.surfaceId, layout, configuration),
  };
}

function createSingleOpenCloseAccordionFixture(): SectionLayerFixture {
  const base = createAccordionFixture();
  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId: base.surfaceId,
        durationMs: 500,
        layerTracks: [
          {
            ownerId: base.section1Id,
            initialLayerId: base.section1LayerAId,
            switches: [],
          },
          {
            ownerId: base.section2Id,
            initialLayerId: base.section2LayerCId,
            switches: [],
          },
        ],
        actions: [
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 200,
            command: {
              kind: "target-command",
              targetId: base.section2Id,
              type: "close",
            },
          },
        ],
      },
    ],
  };
  const content = structuredClone(base.content);
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  return { ...base, configuration, content };
}

function createNestedReconstructionFixture() {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const regionLayer1Id = createEmbeddedNodeId();
  const regionLayer2Id = createEmbeddedNodeId();
  const outerTabsId = createEmbeddedNodeId();
  const outerOverviewSectionId = createEmbeddedNodeId();
  const outerDetailsSectionId = createEmbeddedNodeId();
  const overviewLayerId = createEmbeddedNodeId();
  const detailsLayerCId = createEmbeddedNodeId();
  const detailsLayerDId = createEmbeddedNodeId();
  const innerAccordionId = createEmbeddedNodeId();
  const innerAccSectionAId = createEmbeddedNodeId();
  const innerAccSectionBId = createEmbeddedNodeId();
  const innerPaginatedId = createEmbeddedNodeId();
  const innerPage1Id = createEmbeddedNodeId();
  const innerPage2Id = createEmbeddedNodeId();
  const innerTabsInLayer1Id = createEmbeddedNodeId();
  const innerTabAlphaId = createEmbeddedNodeId();
  const innerTabBetaId = createEmbeddedNodeId();
  const layer2TabsId = createEmbeddedNodeId();
  const layer2TabFirstId = createEmbeddedNodeId();
  const layer2TabSecondId = createEmbeddedNodeId();

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 2_100,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: regionLayer1Id,
            switches: [
              { id: createEmbeddedDataId(), atMs: 1_000, layerId: regionLayer2Id },
              { id: createEmbeddedDataId(), atMs: 1_800, layerId: regionLayer1Id },
            ],
          },
          {
            ownerId: outerDetailsSectionId,
            initialLayerId: detailsLayerCId,
            switches: [{ id: createEmbeddedDataId(), atMs: 1_500, layerId: detailsLayerDId }],
          },
        ],
        actions: [
          // 300ms: innerAccordion inside closed outer Details tab -> authority-boundary
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 300,
            command: { kind: "target-command", targetId: innerAccSectionBId, type: "open" },
          },
          // 400ms: layer2Tabs inside inactive Region Layer 2 -> hidden-layer-ancestor
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 400,
            command: { kind: "target-command", targetId: layer2TabSecondId, type: "select" },
          },
          // 500ms: innerTabsInLayer1 inside active Region Layer 1 -> succeeds (inverse case at 1_250ms)
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 500,
            command: { kind: "target-command", targetId: innerTabBetaId, type: "select" },
          },
          // 600ms: outerTabs selects Details -> succeeds
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 600,
            command: { kind: "target-command", targetId: outerDetailsSectionId, type: "select" },
          },
          // 700ms: innerPaginated inside Details Layer D (inactive at 700ms!) -> hidden-layer-ancestor
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 700,
            command: { kind: "target-command", targetId: innerPage2Id, type: "select" },
          },
          // 800ms: innerAccordion inside active Details + Details Layer C -> succeeds
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 800,
            command: { kind: "target-command", targetId: innerAccSectionBId, type: "open" },
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_000,
            boundary: "before-actions",
          },
          // 1_200ms: layer2Tabs inside active Region Layer 2 -> succeeds
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_200,
            command: { kind: "target-command", targetId: layer2TabSecondId, type: "select" },
          },
          {
            kind: "manual-wait",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_500,
            boundary: "after-actions",
          },
          // 1_900ms: innerPaginated inside active Region Layer 1 + Details + Details Layer D -> succeeds
          {
            kind: "trigger",
            id: createEmbeddedDataId(),
            isEnabled: true,
            atMs: 1_900,
            command: { kind: "target-command", targetId: innerPage2Id, type: "select" },
          },
        ],
      },
    ],
  };

  const baseAccordion = accordionLayoutDefinition.createContent({
    options: { sections: 2, allowMultiple: false, labels: ["Inner A", "Inner B"] },
  });
  const [accFirst, accSecond] = baseAccordion.content ?? [];
  if (!accFirst || !accSecond) throw new Error("Expected nested Accordion sections.");
  const [accSecondTitle, accSecondPanel] = accSecond.content ?? [];
  if (!accSecondTitle || !accSecondPanel) {
    throw new Error("Expected nested Accordion title and panel slots.");
  }
  const innerAccordion: JSONContent = {
    ...baseAccordion,
    attrs: { ...baseAccordion.attrs, id: innerAccordionId },
    content: [
      { ...accFirst, attrs: { ...accFirst.attrs, id: innerAccSectionAId } },
      {
        ...accSecond,
        attrs: { ...accSecond.attrs, id: innerAccSectionBId },
        content: [
          accSecondTitle,
          {
            ...accSecondPanel,
            content: [
              createLayerWithContent([
                paragraph(createEmbeddedNodeId(), "Inner B body"),
                checklist("Remember nested learner answer"),
              ]),
            ],
          },
        ],
      },
    ],
  };

  const innerPaginated: JSONContent = {
    type: "layout",
    attrs: { id: innerPaginatedId, variant: "paginated" },
    content: [
      {
        type: "section",
        attrs: { id: innerPage1Id, role: "page", options: { label: "Inner Page 1" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "Inner page 1")])],
      },
      {
        type: "section",
        attrs: { id: innerPage2Id, role: "page", options: { label: "Inner Page 2" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "Inner page 2")])],
      },
    ],
  };

  const innerTabsInLayer1: JSONContent = {
    type: "layout",
    attrs: {
      id: innerTabsInLayer1Id,
      variant: "tabs",
      options: { variant: "default", label: "Layer 1 tabs" },
    },
    content: [
      {
        type: "section",
        attrs: { id: innerTabAlphaId, role: "tab-panel", options: { label: "Alpha" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "Alpha body")])],
      },
      {
        type: "section",
        attrs: { id: innerTabBetaId, role: "tab-panel", options: { label: "Beta" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "Beta body")])],
      },
    ],
  };

  const outerTabs: JSONContent = {
    type: "layout",
    attrs: {
      id: outerTabsId,
      variant: "tabs",
      options: { variant: "default", label: "Outer tabs" },
    },
    content: [
      {
        type: "section",
        attrs: { id: outerOverviewSectionId, role: "tab-panel", options: { label: "Overview" } },
        content: [createLayerWithContent([innerTabsInLayer1], { createId: () => overviewLayerId })],
      },
      {
        type: "section",
        attrs: { id: outerDetailsSectionId, role: "tab-panel", options: { label: "Details" } },
        content: [
          createLayerWithContent([innerAccordion], { createId: () => detailsLayerCId }),
          createLayerWithContent([innerPaginated], { createId: () => detailsLayerDId }),
        ],
      },
    ],
  };

  const layer2Tabs: JSONContent = {
    type: "layout",
    attrs: {
      id: layer2TabsId,
      variant: "tabs",
      options: { variant: "default", label: "Layer 2 tabs" },
    },
    content: [
      {
        type: "section",
        attrs: { id: layer2TabFirstId, role: "tab-panel", options: { label: "L2 First" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "L2 first body")])],
      },
      {
        type: "section",
        attrs: { id: layer2TabSecondId, role: "tab-panel", options: { label: "L2 Second" } },
        content: [createLayerWithContent([paragraph(createEmbeddedNodeId(), "L2 second body")])],
      },
    ],
  };

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Nested reconstruction",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected slide-content main Region.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent([outerTabs], { createId: () => regionLayer1Id }),
    createLayerWithContent([layer2Tabs], { createId: () => regionLayer2Id }),
  ];
  assignMissingIds(surface);
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface];

  return {
    surfaceId,
    regionId,
    regionLayer1Id,
    regionLayer2Id,
    outerTabsId,
    outerDetailsSectionId,
    detailsLayerCId,
    detailsLayerDId,
    configuration,
    content,
  };
}

function createCommonIds() {
  return {
    surfaceId: createEmbeddedNodeId() as SurfaceId,
    layoutId: createEmbeddedNodeId(),
    section1Id: createEmbeddedNodeId(),
    section2Id: createEmbeddedNodeId(),
    section1LayerAId: createEmbeddedNodeId(),
    section1LayerBId: createEmbeddedNodeId(),
    section2LayerCId: createEmbeddedNodeId(),
    section2LayerDId: createEmbeddedNodeId(),
    aCalloutId: createEmbeddedNodeId(),
    bCalloutId: createEmbeddedNodeId(),
    cCalloutId: createEmbeddedNodeId(),
    dCalloutId: createEmbeddedNodeId(),
  };
}

function checklist(label: string): JSONContent {
  return {
    type: CHECKLIST_NODE,
    attrs: { id: createEmbeddedNodeId(), data: emptyChecklistData() },
    content: [
      {
        type: CHECKLIST_ITEM_NODE,
        attrs: { id: createEmbeddedNodeId() },
        content: checklistItemContent(label),
      },
    ],
  };
}

function buildSlideshowDocument(
  surfaceId: SurfaceId,
  layout: JSONContent,
  configuration: PresentationConfigurationV1,
): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Section Layer playback",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected slide-content main Region.");
  region.content = [createLayerWithContent([layout])];
  assignMissingIds(surface);
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface];
  return content;
}

async function mountSlideshow(
  content: JSONContent,
  surfaceId: SurfaceId,
  configuration: PresentationConfigurationV1,
  initialActiveLayerId: EmbeddedNodeId,
): Promise<{ readonly editor: TiptapEditor }> {
  const structure = projectCourseStructure(content);
  if (!structure || structure.mode !== "slideshow") {
    throw new Error("Expected a projected Slideshow structure.");
  }
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected supported document, received ${readiness.status}.`);
  }

  let editor: TiptapEditor | null = null;
  let compiledTimeline: CompiledSurfacePresentationTimeline | undefined;
  host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0 auto auto 0;width:1024px;height:576px;";
  document.body.append(host);
  root = createRoot(host);

  const renderPlayer = () => {
    requirePresent(root).render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <ScaffoldArtifactIdentityProvider artifactId="slideshow-layer-sections-test">
          <LearnerActivityRuntimeProvider>
            <SlideshowPlayer
              artifactId="slideshow-layer-sections-test"
              preparedDocument={readiness.preparedDocument}
              structure={structure}
              sizing="contained"
              autoPlayPresentation={false}
              programPending={!compiledTimeline}
              surfaceRuntimeProgramSource={(requestedSurfaceId) =>
                compiledTimeline && requestedSurfaceId === surfaceId
                  ? { presentation: { timeline: compiledTimeline, autoAdvance: false } }
                  : undefined
              }
              onRendererReady={(readyEditor) => {
                editor = readyEditor;
                const semanticSource = getRuntimeSemanticDocumentSourceForEditor(readyEditor);
                if (semanticSource.courseStructure.mode !== "slideshow") {
                  throw new Error("Expected slideshow Course Structure.");
                }
                const compilation = compilePresentation({
                  configuration,
                  courseStructure: semanticSource.courseStructure,
                  semanticSnapshot: semanticSource.semantics,
                  controlCapabilities: getControlCapabilityCatalogueForEditor(readyEditor),
                });
                if (compilation.isErr()) {
                  throw new Error(`Presentation compilation failed: ${compilation.error.reason}`);
                }
                const outcome = compilation.value.surfaces.find((s) => s.surfaceId === surfaceId);
                if (outcome?.status !== "playable") {
                  throw new Error(
                    `Surface compilation blocked: ${JSON.stringify(outcome?.diagnostics ?? [])}`,
                  );
                }
                compiledTimeline = outcome.program;
                renderPlayer();
              }}
            />
          </LearnerActivityRuntimeProvider>
        </ScaffoldArtifactIdentityProvider>
      </CourseThemeProvider>,
    );
  };

  renderPlayer();
  await waitForCondition(
    () =>
      editor !== null &&
      compositionProbe.current?.presentationVisualRuntime !== undefined &&
      requiredLayerOrNull(initialActiveLayerId)?.dataset["layerState"] === "active",
  );
  await nextFrame();
  if (!editor) throw new Error("Expected the production runtime editor.");
  return { editor };
}

async function expectCueExecutorAncestorRefusals(
  coordinator: ReturnType<typeof getSemanticTargetInteractionEnvironmentForEditor>["coordinator"],
  ids: {
    readonly layoutId: EmbeddedNodeId;
    readonly hiddenSectionId: EmbeddedNodeId;
    readonly hiddenSectionChildId: EmbeddedNodeId;
    readonly activeSectionId: EmbeddedNodeId;
    readonly hiddenLayerId: EmbeddedNodeId;
    readonly hiddenLayerChildId: EmbeddedNodeId;
  },
): Promise<void> {
  const probeExecute = vi.fn(async () => Result.ok());
  const cueExecutor = createPresentationCueExecutor({
    semanticTargets: coordinator,
    controlBindings: {
      get: (ownerId) => ({ ownerId, commandExecutor: { execute: probeExecute } }),
    },
    origin: "configured-presentation",
  });

  await expect(
    cueExecutor.execute({
      command: {
        kind: "target-command",
        ownerId: ids.layoutId,
        targetId: ids.hiddenSectionChildId,
        type: "probe",
      },
      signal: new AbortController().signal,
    }),
  ).resolves.toMatchObject({
    kind: "target-not-reached",
    result: {
      kind: "refused",
      requestedId: ids.hiddenSectionChildId,
      ownerId: ids.layoutId,
      childId: ids.hiddenSectionId,
      nearestReachableOwnerId: ids.layoutId,
      reason: "authority-boundary",
    },
  });

  await expect(
    cueExecutor.execute({
      command: {
        kind: "target-command",
        ownerId: ids.activeSectionId,
        targetId: ids.hiddenLayerChildId,
        type: "probe",
      },
      signal: new AbortController().signal,
    }),
  ).resolves.toMatchObject({
    kind: "target-not-reached",
    result: {
      kind: "refused",
      requestedId: ids.hiddenLayerChildId,
      ownerId: ids.activeSectionId,
      childId: ids.hiddenLayerId,
      nearestReachableOwnerId: ids.activeSectionId,
      reason: "hidden-layer-ancestor",
    },
  });

  expect(probeExecute).not.toHaveBeenCalled();
}

function revealAction(targetId: EmbeddedNodeId, atMs: number, durationMs: number) {
  return {
    kind: "animate" as const,
    id: createEmbeddedDataId(),
    isEnabled: true,
    atMs,
    targetId,
    visual: {
      kind: "reveal" as const,
      transition: {
        kind: "fade" as const,
        durationMs,
        easing: { kind: "preset" as const, preset: "linear" as const },
      },
    },
  };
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

function paragraph(id: EmbeddedNodeId, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id },
    content: [{ type: "text", text }],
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

function requiredPresentationComposition() {
  const composition = compositionProbe.current;
  return requirePresentationSeek(
    composition,
    "Expected mounted Slideshow Presentation composition.",
  );
}

async function expectAppliedSeek(
  composition: ReturnType<typeof requiredPresentationComposition>,
  timeMs: number,
): Promise<void> {
  const result = await composition.seek(timeMs);
  if (result.isErr()) {
    throw new Error(`Expected seek(${timeMs}) to succeed: ${result.error.reason}`);
  }
  if (result.value.cueReports.some(({ outcome }) => outcome.kind !== "succeeded")) {
    throw new Error(`Seek reconstruction failed: ${JSON.stringify(result.value.cueReports)}`);
  }
  expect(result.value.kind).toBe("applied");
  await nextFrame();
}

function requiredLayerOrNull(layerId: EmbeddedNodeId): HTMLElement | null {
  return (
    host?.querySelector<HTMLElement>(
      `[data-node="layer"][data-layer-id="${CSS.escape(layerId)}"]`,
    ) ?? null
  );
}

function requiredLayer(layerId: EmbeddedNodeId): HTMLElement {
  const element = requiredLayerOrNull(layerId);
  if (!element) throw new Error(`Expected Layer "${layerId}".`);
  return element;
}

function requiredTarget(targetId: EmbeddedNodeId): HTMLElement {
  const element = host?.querySelector<HTMLElement>(
    `[data-presentation-target-id="${CSS.escape(targetId)}"]`,
  );
  if (!element) throw new Error(`Expected target "${targetId}".`);
  return element;
}

function requiredElement<T extends HTMLElement>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching "${selector}".`);
  return element;
}

function requiredTab(label: string): HTMLButtonElement {
  const match = Array.from(
    requirePresent(host).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ).find((tab) => tab.textContent?.trim() === label);
  if (!match) throw new Error(`Expected tab "${label}".`);
  return match;
}

function requiredButtonByLabel(label: string): HTMLButtonElement {
  const match = Array.from(requirePresent(host).querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.getAttribute("aria-label") === label || button.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Expected button "${label}".`);
  return match;
}

function requiredAccordionTrigger(label: string): HTMLButtonElement {
  const match = Array.from(
    requirePresent(host).querySelectorAll<HTMLButtonElement>(
      "button[data-scaffold-accordion-trigger]",
    ),
  ).find((button) => button.getAttribute("aria-label") === label);
  if (!match) throw new Error(`Expected Accordion trigger "${label}".`);
  return match;
}

function isDomActive(element: HTMLElement): boolean {
  return element.getAttribute("data-layer-state") === "active" && !element.hidden;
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
    if (performance.now() - startedAt > 5_000) {
      throw new Error("Timed out waiting for Section Layer playback condition.");
    }
    await nextFrame();
  }
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
