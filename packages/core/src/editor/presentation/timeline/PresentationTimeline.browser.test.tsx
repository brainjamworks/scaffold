import { tabToControl, usesMacWebKitNavigation } from "@/editor/testing/tab-to-control";
import { page, userEvent } from "vite-plus/test/browser/context";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
  type TimelineActionV1,
} from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { Result } from "better-result";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { EditorBottomPanel } from "@/editor/shell/chrome/EditorBottomPanel";
import { EditorShell } from "@/editor/shell/chrome/EditorShell";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";

import { PresentationTimelineController } from "./presentation-timeline-controller";
import type { PresentationTimelineProjection } from "./presentation-timeline-projection";
import { PresentationTimeline } from "./PresentationTimeline";
import type { PresentationPreviewSnapshot } from "@/presentation/model";
import type { AuthorPreviewTransport } from "@/editor/shell/authoring/author-preview-session-controller";

const SURFACE_ID = nodeId("surface");
const SELECTED_TARGET_ID = nodeId("target000001");
const SECTION_ID = nodeId("section");

describe("PresentationTimeline browser layout", () => {
  it("keeps authoring controls reachable and tracks usable in a bounded panel", async () => {
    const mounted = mountTimeline(965, 10_000, true, false, true, 360);
    try {
      await nextLayout();
      const panel = requiredElement<HTMLElement>(mounted.host, ".sc-editor-bottom-panel");
      requiredElement<HTMLElement>(mounted.host, '[aria-label="Add effect to"]');
      const controls = requiredElement<HTMLElement>(
        mounted.host,
        ".sc-editor-bottom-panel-header-actions",
      );
      const zoom = requiredElement<HTMLElement>(mounted.host, '[aria-label="Zoom in"]');
      const fit = requiredElement<HTMLElement>(
        controls,
        ".sc-presentation-timeline-zoom-controls .sc-button",
      );
      expect(fit.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(zoom.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
      expect(zoom.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(controls.scrollWidth).toBeLessThanOrEqual(controls.clientWidth + 1);
      expect(zoom.getBoundingClientRect().right).toBeLessThanOrEqual(
        panel.getBoundingClientRect().right,
      );
      const rows = requiredElement<HTMLElement>(
        mounted.host,
        ".sc-presentation-timeline-row-scroll",
      );
      expect(rows.clientHeight).toBeGreaterThanOrEqual(64);
      const inspector = requiredElement<HTMLElement>(
        mounted.host,
        ".sc-presentation-action-editor",
      );
      const effect = requiredElement<HTMLElement>(inspector, 'select[name="effect"]');
      const save = requiredElement<HTMLElement>(inspector, 'button[type="submit"]');
      expect(effect.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        panel.getBoundingClientRect().bottom,
      );
      expect(save.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        panel.getBoundingClientRect().bottom,
      );
      expect(inspector.clientHeight).toBeGreaterThanOrEqual(100);
    } finally {
      mounted.destroy();
    }
  });
  it("opens dense and point actions at Fit and minimum zoom with the keyboard and pointer", async () => {
    const actions = denseActions();
    const mounted = mountTimeline(1_200, 20_000, true, false, true, 440, actions);
    try {
      const { host, controller, previewPort } = mounted;
      await nextLayout();
      await userEvent.click(page.getByRole("button", { name: "All targets" }));
      const disclosure = page.getByRole("button", { name: "Collapse Surface" });
      const disclosureBounds = disclosure.element().getBoundingClientRect();
      expect(disclosureBounds.width).toBeGreaterThanOrEqual(24);
      expect(disclosureBounds.height).toBeGreaterThanOrEqual(24);
      const target = page.getByRole("button", { name: "Select Surface", exact: true }).element();
      expect(disclosureBounds.right).toBeLessThanOrEqual(target.getBoundingClientRect().left);
      const chooser = requiredElement<HTMLElement>(
        host,
        ".sc-presentation-timeline-action-chooser summary",
      );
      const viewport = requiredElement<HTMLElement>(
        host,
        ".sc-presentation-timeline-time-viewport",
      );
      for (const zoom of ["Fit", "Minimum"]) {
        if (zoom === "Fit")
          await userEvent.click(page.getByRole("button", { name: "Fit timeline" }));
        else {
          const zoomOut = page.getByRole("button", { name: "Zoom out" });
          for (let index = 0; index < 16; index++) await userEvent.click(zoomOut);
          expect(controller.getSnapshot().pixelsPerSecond).toBe(10);
        }
        const [first, second] = host.querySelectorAll<HTMLElement>(
          '.sc-presentation-timeline-action[data-point="false"]',
        );
        expect(requirePresent(first).getBoundingClientRect().right).toBeGreaterThan(
          requirePresent(second).getBoundingClientRect().left,
        );
        const originalScrollLeft = viewport.scrollLeft;
        chooser.focus();
        await userEvent.keyboard("{Enter}");
        const options = host.querySelectorAll<HTMLButtonElement>(
          ".sc-presentation-timeline-action-chooser button",
        );
        expect(options).toHaveLength(actions.length);
        expect(new Set(Array.from(options, (button) => button.textContent)).size).toBe(
          actions.length,
        );
        for (const option of options) {
          const bounds = option.getBoundingClientRect();
          expect(bounds.width).toBeGreaterThanOrEqual(24);
          expect(bounds.height).toBeGreaterThanOrEqual(24);
        }

        await tabToControl();
        expect(document.activeElement).toBe(options[0]);
        await userEvent.keyboard("{Enter}");
        expect(controller.getSnapshot().selectedActionId).toBe(actions[0]?.id);
        expect(previewPort?.seekCalls.at(-1)).toBe(250);
        expect(viewport.scrollLeft).toBe(originalScrollLeft);
        expect(document.activeElement).toBe(chooser);

        for (const action of actions.slice(1)) {
          await userEvent.click(chooser);
          await userEvent.click(
            page.getByRole("button", { name: new RegExp(`at ${action.atMs} ms on Target 1`) }),
          );
          expect(controller.getSnapshot().selectedActionId).toBe(action.id);
        }
      }

      flushSync(() =>
        controller.zoomAtPointer({
          durationMs: 20_000,
          viewportWidthPx: viewport.clientWidth,
          pointerX: 0,
          requestedPixelsPerSecond: 20,
        }),
      );
      const ruler = page.getByRole("slider", { name: "Timeline playhead" });
      await userEvent.click(ruler, { position: { x: 5, y: 10 } });
      expect(previewPort?.seekCalls.at(-1)).toBe(250);
      expect(ruler.element().getAttribute("aria-valuetext")).toBe("0.25 seconds of 20 seconds");
    } finally {
      mounted.destroy();
    }
  });

  it.each(
    [[], denseActions().filter(({ atMs }) => atMs !== 250)].map((actions) => ({
      actions,
      description: actions.length ? "with other actions" : "with no actions",
    })),
  )("seeks to arbitrary exact times $description", async ({ actions }) => {
    const mounted = mountTimeline(1_200, 20_000, true, false, true, 440, actions);
    const form = document.createElement("form");
    const submissions: Event[] = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submissions.push(event);
    });
    document.body.append(form);
    form.append(mounted.host);
    try {
      const { controller, editor, previewPort } = mounted;
      const originalDoc = requirePresent(editor).state.doc;
      const field = page.getByRole("spinbutton", { name: "Playhead time (ms)" });
      const input = requiredElement<HTMLInputElement>(mounted.host, 'input[name="playheadTimeMs"]');
      const seek = page.getByRole("button", { name: "Seek to time" });
      expect(input.value).toBe("0");
      expect(actions.some(({ atMs }) => atMs === 250 || atMs === 731)).toBe(false);
      await userEvent.fill(field, "");
      await userEvent.keyboard("250");
      expect(document.activeElement).toBe(input);
      expect(previewPort?.seekCalls).toEqual([]);
      await userEvent.keyboard("{Enter}");
      expect(document.activeElement).toBe(input);
      expect(controller.getSnapshot().playheadDraftMs).toBe(250);

      for (const value of ["", "-1", "20001", "250.5", "2e"]) {
        await userEvent.fill(field, "");
        if (value) await userEvent.keyboard(value);
        expect(input.validity.valid, value).toBe(false);
        await userEvent.keyboard("{Enter}");
        expect(document.activeElement).toBe(input);
        expect(controller.getSnapshot().playheadDraftMs).toBe(250);
        expect(previewPort?.seekCalls).toEqual([250]);
      }

      await userEvent.fill(field, "731");
      await tabToControl();
      expect(document.activeElement).toBe(seek.element());
      await userEvent.keyboard("{Space}");
      expect(document.activeElement).toBe(seek.element());
      expect(controller.getSnapshot().playheadDraftMs).toBe(731);
      expect(previewPort?.seekCalls).toEqual([250, 731]);
      expect(requirePresent(editor).state.doc).toBe(originalDoc);
      expect(submissions).toEqual([]);
    } finally {
      mounted.destroy();
      form.remove();
    }
  });

  it("clears an uncommitted time when the Surface changes", async () => {
    const mounted = mountTimeline(1_200, 20_000);
    try {
      const field = page.getByRole("spinbutton", { name: "Playhead time (ms)" });
      await userEvent.fill(field, "731");
      mounted.replaceSurface(nodeId("otherSurface"));
      await expect.element(field).toHaveValue(0);
      expect(mounted.controller.getSnapshot().playheadDraftMs).toBe(0);
    } finally {
      mounted.destroy();
    }
  });

  it.each([
    [16, 240],
    [32, 240],
    [32, 440],
  ])(
    "reflows Timeline controls and retains editing focus at 320px and %ipx root text in a %ipx panel",
    async (fontSize, panelHeight) => {
      const previousFontSize = document.documentElement.style.fontSize;
      document.documentElement.style.fontSize = `${fontSize}px`;
      const { innerWidth, innerHeight } = window;
      await page.viewport(320, 720);
      const actions = denseActions();
      const mounted = mountTimeline(320, 20_000, true, false, true, panelHeight, actions);
      try {
        await nextLayout();
        const { host, controller, editor } = mounted;
        const timeline = requiredElement<HTMLElement>(host, ".sc-presentation-timeline");
        const exactTime = page.getByRole("spinbutton", { name: "Playhead time (ms)" });
        await userEvent.fill(exactTime, "731");
        await userEvent.keyboard("{Enter}");
        expect(controller.getSnapshot().playheadDraftMs).toBe(731);
        expect(document.activeElement).toBe(exactTime.element());
        const chooser = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-timeline-action-chooser summary",
        );
        await userEvent.click(chooser);
        await userEvent.click(page.getByRole("button", { name: /at 5000 ms on Target 1/ }));
        const start = requiredElement<HTMLInputElement>(host, 'input[name="atMs"]');
        await userEvent.fill(start, "4999");
        const save = page.getByRole("button", { name: "Save action" });
        // Clicking a button in macOS WebKit does not give it keyboard focus.
        if (usesMacWebKitNavigation()) {
          await tabToControl();
          expect(document.activeElement).toBe(save.element());
          await userEvent.keyboard("{Enter}");
        } else {
          await userEvent.click(save);
        }
        expect(
          presentationActions(requirePresent(editor)).find(({ id }) => id === actions[1]?.id)?.atMs,
        ).toBe(4999);
        expect(document.activeElement).toBe(save.element());

        const duration = requiredElement<HTMLInputElement>(host, 'input[name="surfaceDurationMs"]');
        await userEvent.fill(duration, "1");
        await userEvent.click(page.getByRole("button", { name: "Set duration" }));
        expect(page.getByRole("alert").element().textContent).toBeTruthy();
        const overflowSelectors = [
          ".sc-presentation-timeline-seek-control",
          ".sc-presentation-timeline-toolbar-controls",
          ".sc-presentation-timeline-track-tools",
          ".sc-presentation-action-editor",
          ".sc-presentation-action-editor-fields",
          '[role="alert"]',
        ];
        for (const selector of overflowSelectors) {
          const element = requiredElement<HTMLElement>(host, selector);
          expect(element.scrollWidth, selector).toBeLessThanOrEqual(element.clientWidth + 1);
        }
        expect(timeline.scrollWidth).toBeLessThanOrEqual(timeline.clientWidth + 1);
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
        const viewport = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-timeline-time-viewport",
        );
        expect(viewport.clientWidth).toBeGreaterThan(0);
        expect(viewport.scrollWidth).toBeGreaterThan(viewport.clientWidth);
        const more = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-action-editor-more summary",
        );
        await userEvent.click(more);
        await userEvent.click(page.getByRole("button", { name: "Delete action" }));
        expect(controller.getSnapshot().selectedActionId).toBeNull();
        expect(document.activeElement).toBe(
          page.getByRole("button", { name: "Select Target 1", exact: true }).element(),
        );
      } finally {
        mounted.destroy();
        document.documentElement.style.fontSize = previousFontSize;
        await page.viewport(innerWidth, innerHeight);
      }
    },
  );

  it.each([
    ["short standard", 1_200, 2_000, false],
    ["long standard", 1_200, 120_000, true],
    ["short narrow", 760, 2_000, false],
    ["long narrow", 760, 120_000, true],
  ] as const)(
    "keeps its gutter, ruler, actions and scroll owners aligned for %s",
    async (_, hostWidth, durationMs, expectHorizontalOverflow) => {
      const mounted = mountTimeline(hostWidth, durationMs);

      try {
        await nextLayout();
        const { host } = mounted;
        const workspace = requiredElement<HTMLElement>(host, ".sc-editor-bottom-panel");
        const workspaceScroll = requiredElement<HTMLElement>(
          host,
          ".sc-editor-bottom-panel-scroll",
        );
        const rowScroll = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-timeline-row-scroll",
        );
        const timeViewport = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-timeline-time-viewport",
        );
        const gutter = requiredElement<HTMLElement>(
          host,
          ".sc-presentation-timeline-gutter-heading",
        );
        const leftDock = requiredElement<HTMLElement>(
          host,
          '.sc-editor-dock-slot[data-side="left"]',
        );
        const rightDock = requiredElement<HTMLElement>(
          host,
          '.sc-editor-dock-slot[data-side="right"]',
        );
        const targetLabel = requiredElement<HTMLElement>(
          host,
          `[data-target-id="${SELECTED_TARGET_ID}"]`,
        );
        const action = requiredElement<HTMLElement>(
          host,
          '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
        );
        const midpointTick = requiredElement<HTMLElement>(
          host,
          `[data-time-ms="${durationMs / 2}"]`,
        );

        expect(workspace.getBoundingClientRect().left).toBeGreaterThanOrEqual(
          leftDock.getBoundingClientRect().right,
        );
        expect(workspace.getBoundingClientRect().right).toBeLessThanOrEqual(
          rightDock.getBoundingClientRect().left,
        );
        expect(gutter.getBoundingClientRect().width).toBeCloseTo(184, 1);
        expect(getComputedStyle(rowScroll).overflowY).toBe("auto");
        expect(rowScroll.scrollHeight).toBeGreaterThan(rowScroll.clientHeight);
        expect(workspaceScroll.scrollHeight).toBeLessThanOrEqual(workspaceScroll.clientHeight);
        expect(getComputedStyle(timeViewport).overflowX).toBe("auto");
        const horizontalOverflowPx = timeViewport.scrollWidth - timeViewport.clientWidth;
        if (expectHorizontalOverflow) expect(horizontalOverflowPx).toBeGreaterThan(1);
        else expect(horizontalOverflowPx).toBeLessThanOrEqual(1);
        expect(action.getBoundingClientRect().left).toBeCloseTo(
          midpointTick.getBoundingClientRect().left,
          1,
        );

        if (expectHorizontalOverflow) {
          const labelLeftBeforeScroll = targetLabel.getBoundingClientRect().left;
          timeViewport.scrollLeft = Math.min(
            100,
            timeViewport.scrollWidth - timeViewport.clientWidth,
          );
          flushSync(() => timeViewport.dispatchEvent(new Event("scroll", { bubbles: true })));

          expect(targetLabel.getBoundingClientRect().left).toBeCloseTo(labelLeftBeforeScroll, 1);
          expect(action.getBoundingClientRect().left).toBeCloseTo(
            midpointTick.getBoundingClientRect().left,
            1,
          );
        }
      } finally {
        mounted.destroy();
      }
    },
  );

  it("keeps the pointed time fixed during modified-wheel zoom", async () => {
    const mounted = mountTimeline(1_200, 120_000);

    try {
      await nextLayout();
      const zoomSurface = requiredElement<HTMLElement>(
        mounted.host,
        ".sc-presentation-timeline-lane-window",
      );
      const initial = mounted.controller.getSnapshot();
      const pointerX = 100;

      flushSync(() => {
        zoomSurface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: zoomSurface.getBoundingClientRect().left + pointerX,
            ctrlKey: true,
            deltaY: -100,
          }),
        );
      });

      const zoomed = mounted.controller.getSnapshot();
      const pointedTimeBefore = (initial.viewportLeftPx + pointerX) / initial.pixelsPerSecond;
      const pointedTimeAfter = (zoomed.viewportLeftPx + pointerX) / zoomed.pixelsPerSecond;
      expect(zoomed.pixelsPerSecond).toBeGreaterThan(initial.pixelsPerSecond);
      expect(pointedTimeAfter).toBeCloseTo(pointedTimeBefore, 5);
    } finally {
      mounted.destroy();
    }
  });

  it("drives the isolated preview transport and keeps its snapshot aligned to the ruler", async () => {
    const mounted = mountTimeline(1_200, 10_000, false, false, true);

    try {
      await nextLayout();
      requiredElement<HTMLButtonElement>(mounted.host, '[aria-label="Play preview"]').click();
      await nextLayout();
      expect(mounted.previewPort?.playCalls).toBe(1);

      const ruler = requiredElement<HTMLElement>(
        mounted.host,
        '[role="slider"][aria-label="Timeline playhead"]',
      );
      ruler.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
      await nextLayout();
      expect(mounted.previewPort?.seekCalls).toEqual([100]);

      mounted.previewPort?.publish({
        status: "ready",
        surfaceId: SURFACE_ID,
        phase: "paused",
        currentTimeMs: 5_000,
        durationMs: 10_000,
      });
      await nextLayout();
      expect(ruler).toHaveAttribute("aria-valuenow", "5000");
      expect(
        requiredElement<HTMLElement>(
          mounted.host,
          ".sc-presentation-timeline-lane-playhead",
        ).getBoundingClientRect().left,
      ).toBeCloseTo(
        requiredElement<HTMLElement>(mounted.host, '[data-time-ms="5000"]').getBoundingClientRect()
          .left,
        1,
      );
    } finally {
      mounted.destroy();
    }
  });

  it("keeps Preview selection local while an explicit Apply remains canonical and undoable", async () => {
    const mounted = mountTimeline(1_200, 120_000, true, false, true);

    try {
      await nextLayout();
      let documentWrites = 0;
      requirePresent(mounted.editor).on("transaction", ({ transaction }) => {
        if (transaction.docChanged) documentWrites += 1;
      });
      const action = requiredElement<HTMLButtonElement>(
        mounted.host,
        '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
      );

      action.click();
      await nextLayout();

      expect(mounted.controller.getSnapshot()).toMatchObject({
        selectedTargetId: SELECTED_TARGET_ID,
        selectedActionId: animateAction(120_000).id,
      });
      expect(documentWrites).toBe(0);
      expect(mounted.previewPort?.playCalls).toBe(0);
      expect(mounted.previewPort?.seekCalls).toEqual([]);
      expect(mounted.previewPort?.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: SURFACE_ID,
        phase: "awaiting-start",
      });

      const effect = requiredElement<HTMLSelectElement>(mounted.host, 'select[name="effect"]');
      effect.value = "pulse";
      effect.dispatchEvent(new Event("change", { bubbles: true }));
      const inspector = requiredElement<HTMLElement>(
        mounted.host,
        ".sc-presentation-action-editor",
      );
      const save = requiredElement<HTMLButtonElement>(inspector, 'button[type="submit"]');
      const form = save.form;
      if (!form) throw new Error("Expected the action Apply control to own a form.");
      form.dispatchEvent(
        new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: save }),
      );
      await nextLayout();

      const applyError = mounted.host.querySelector<HTMLElement>('[role="alert"]');
      if (applyError) throw new Error(`Action Apply failed: ${applyError.textContent}`);
      expect(documentWrites).toBe(1);
      expect(
        emphasizeEffect(requirePresent(presentationActions(requirePresent(mounted.editor))[0])),
      ).toBe("pulse");
      expect(requirePresent(mounted.editor).commands.undo()).toBe(true);
      expect(
        emphasizeEffect(requirePresent(presentationActions(requirePresent(mounted.editor))[0])),
      ).toBe("outline");
      expect(requirePresent(mounted.editor).commands.redo()).toBe(true);
      expect(
        emphasizeEffect(requirePresent(presentationActions(requirePresent(mounted.editor))[0])),
      ).toBe("pulse");
      expect(mounted.previewPort?.playCalls).toBe(0);
    } finally {
      mounted.destroy();
    }
  });

  it("keeps pointer movement transient and commits once on pointer end", async () => {
    const mounted = mountTimeline(1_200, 120_000, true);

    try {
      await nextLayout();
      const action = requiredElement<HTMLButtonElement>(
        mounted.host,
        '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
      );
      action.click();
      await nextLayout();
      expect(mounted.controller.getSnapshot().selectedActionId).not.toBeNull();
      let presentationWrites = 0;
      requirePresent(mounted.editor).on("transaction", ({ transaction }) => {
        const currentActions = presentationActionsFromDoc(transaction.doc.toJSON());
        if (currentActions[0]?.atMs !== 60_000) presentationWrites += 1;
      });
      const bounds = action.getBoundingClientRect();
      const pointerId = 7;
      action.setPointerCapture = () => undefined;
      action.releasePointerCapture = () => undefined;

      action.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          clientX: bounds.left + bounds.width / 2,
          pointerId,
        }),
      );
      action.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: bounds.left + bounds.width / 2 + 100,
          pointerId,
        }),
      );

      expect(mounted.controller.getSnapshot().editDraft).toMatchObject({
        kind: "move-action",
        atMs: 70_000,
      });
      await nextLayout();
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-alignment-guide"),
      ).toHaveLength(0);
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(0);
      expect(presentationActions(requirePresent(mounted.editor))[0]?.atMs).toBe(60_000);

      action.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          clientX: bounds.left + bounds.width / 2 + 100,
          pointerId,
        }),
      );
      expect(mounted.controller.getSnapshot().editDraft).toBeNull();
      expect(presentationActions(requirePresent(mounted.editor))[0]?.atMs).toBe(70_000);
      expect(presentationWrites).toBe(1);
    } finally {
      mounted.destroy();
    }
  });

  it("keeps resize drafts with their captured pointer and clears them on tab exit", async () => {
    const mounted = mountTimeline(1_200, 120_000, true);
    const editor = requirePresent(mounted.editor);
    let writes = 0;
    editor.on("transaction", ({ transaction }) => {
      if (
        transaction.before.firstChild?.attrs["presentation"] !==
        transaction.doc.firstChild?.attrs["presentation"]
      ) {
        writes += 1;
      }
    });

    try {
      await nextLayout();
      const resizeGesture = () => {
        const action = requiredElement<HTMLButtonElement>(
          mounted.host,
          '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
        );
        action.setPointerCapture = () => undefined;
        action.releasePointerCapture = () => undefined;
        const bounds = action.getBoundingClientRect();
        return (type: string, pointerId = 9) => {
          action.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              button: 0,
              clientX: bounds.right + (type === "pointerdown" ? -1 : 10),
              pointerId,
            }),
          );
        };
      };
      requiredElement<HTMLButtonElement>(
        mounted.host,
        '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
      ).click();
      await nextLayout();
      const resize = resizeGesture();
      const draft = () => mounted.controller.getSnapshot().editDraft;

      resize("pointerdown");
      resize("pointermove");
      expect(draft()).toMatchObject({ kind: "resize-action", durationMs: 2_100 });
      resize("pointercancel", 10);
      expect(draft()).not.toBeNull();
      resize("pointerdown", 10);
      resize("lostpointercapture");
      expect(draft()).toBeNull();
      resize("pointerup");
      resize("pointerup", 10);

      resize("pointerdown");
      resize("pointermove");
      resize("pointercancel");
      expect(draft()).toBeNull();
      resize("pointerup");

      resize("pointerdown");
      resize("pointermove");
      mounted.hideTimeline();
      expect(draft()).toBeNull();
      expect(writes).toBe(0);

      mounted.showTimeline();
      await nextLayout();
      expect(draft()).toBeNull();
      const resumed = resizeGesture();
      resumed("pointerup");
      expect(writes).toBe(0);
      resumed("pointerdown");
      resumed("pointermove");
      resumed("pointerup");
      expect(writes).toBe(1);
      expect(actionDuration(requirePresent(presentationActions(editor)[0]))).toBe(2_100);
    } finally {
      mounted.destroy();
    }
  });

  it("offers keyboard start and duration nudges", async () => {
    const mounted = mountTimeline(1_200, 120_000, true);

    try {
      await nextLayout();
      const action = requiredElement<HTMLButtonElement>(
        mounted.host,
        '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
      );
      action.click();
      await nextLayout();

      action.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
      expect(presentationActions(requirePresent(mounted.editor))[0]?.atMs).toBe(60_100);
      action.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight", altKey: true }),
      );
      expect(
        actionDuration(requirePresent(presentationActions(requirePresent(mounted.editor))[0])),
      ).toBe(1_100);
    } finally {
      mounted.destroy();
    }
  });

  it("shows transient alignment and overlap feedback and clears it on cancel and end", async () => {
    const mounted = mountTimeline(1_200, 120_000, true, true);

    try {
      await nextLayout();
      const action = requiredElement<HTMLButtonElement>(
        mounted.host,
        '.sc-presentation-timeline-action[aria-label^="Emphasize"]',
      );
      action.click();
      await nextLayout();
      action.setPointerCapture = () => undefined;
      action.releasePointerCapture = () => undefined;
      const bounds = action.getBoundingClientRect();
      const pointer = (
        type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
        deltaPx: number,
      ) =>
        action.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            ...(type === "pointerdown" ? { button: 0 } : {}),
            clientX: bounds.left + bounds.width / 2 + deltaPx,
            pointerId: 11,
          }),
        );

      pointer("pointerdown", 0);
      pointer("pointermove", 100);
      await nextLayout();
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-alignment-guide"),
      ).toHaveLength(1);
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(0);
      pointer("pointercancel", 100);
      await nextLayout();
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-alignment-guide"),
      ).toHaveLength(0);

      pointer("pointerdown", 0);
      pointer("pointermove", 110);
      await nextLayout();
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(1);
      pointer("pointerup", 110);
      await nextLayout();
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-alignment-guide"),
      ).toHaveLength(0);
      expect(
        mounted.host.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(0);
    } finally {
      mounted.destroy();
    }
  });
});

function mountTimeline(
  hostWidth: number,
  durationMs: number,
  authoring = false,
  withFeedbackAction = false,
  withPreview = false,
  panelHeight = 240,
  fixtureActions?: readonly TimelineActionV1[],
) {
  const host = document.createElement("div");
  host.style.width = `${hostWidth}px`;
  host.style.height = "640px";
  document.body.append(host);
  const currentProjection = projection(durationMs, 14, withFeedbackAction);
  function withFixtureActions(
    actions: readonly TimelineActionV1[],
  ): PresentationTimelineProjection {
    return {
      ...currentProjection,
      orderedActionIds: actions.map(({ id }) => id),
      rows: currentProjection.rows.map((row) => ({
        ...row,
        actions: actions.filter(
          (action) => (action.kind === "animate" ? action.targetId : SURFACE_ID) === row.targetId,
        ),
      })),
    };
  }
  const controller = new PresentationTimelineController({
    initialProjection: fixtureActions ? withFixtureActions(fixtureActions) : currentProjection,
    initialSelectedTargetId: SELECTED_TARGET_ID,
    initialViewport: { durationMs, viewportWidthPx: 500 },
    zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
  });
  const editor = authoring
    ? createAuthoringEditor(durationMs, withFeedbackAction, fixtureActions)
    : null;
  const previewPort = withPreview ? new BrowserPreviewPort(durationMs) : null;
  const root = createRoot(host);

  const renderPanel = (activeTabId: string, replacement?: PresentationTimelineProjection) =>
    flushSync(() => {
      root.render(
        <EditorShell
          style={{ height: "100%" }}
          {...(hostWidth > 600
            ? {
                leftNavigatorDock: <aside style={{ width: 160 }}>Document Outline</aside>,
                dock: <aside style={{ width: 160 }}>Agent</aside>,
              }
            : {})}
          stage={<main>Stage</main>}
          bottomWorkspace={
            <EditorBottomPanel
              initialHeightPx={panelHeight}
              tabsLabel="Surface workspace"
              activeTabId={activeTabId}
              onTabChange={() => undefined}
              onClose={() => undefined}
              tabs={[
                { id: "other", label: "Other", content: <div /> },
                {
                  id: "timeline",
                  label: "Timeline",
                  content: (
                    <PresentationTimeline
                      controller={controller}
                      {...(previewPort
                        ? { preview: { transport: previewPort, surfaceId: SURFACE_ID } }
                        : {})}
                      projection={
                        replacement ??
                        (editor && fixtureActions
                          ? withFixtureActions(presentationActions(editor))
                          : currentProjection)
                      }
                      {...(editor ? { editor } : {})}
                    />
                  ),
                },
              ]}
            />
          }
        />,
      );
    });

  renderPanel("timeline");
  let active = true;
  if (fixtureActions) {
    editor?.on("update", () =>
      queueMicrotask(() => {
        if (active) renderPanel("timeline");
      }),
    );
  }
  return {
    hideTimeline: () => renderPanel("other"),
    showTimeline: () => renderPanel("timeline"),
    replaceSurface: (surfaceId: EmbeddedNodeId) =>
      renderPanel("timeline", { ...withFixtureActions([]), surfaceId, rows: [] }),
    host,
    controller,
    editor,
    previewPort,
    destroy() {
      active = false;
      flushSync(() => root.unmount());
      controller.destroy();
      editor?.destroy();
      host.remove();
    },
  };
}

class BrowserPreviewPort implements AuthorPreviewTransport {
  readonly seekCalls: number[] = [];
  playCalls = 0;
  #snapshot: PresentationPreviewSnapshot;
  readonly #listeners = new Set<() => void>();

  constructor(readonly durationMs: number) {
    this.#snapshot = {
      status: "ready",
      surfaceId: SURFACE_ID,
      phase: "awaiting-start",
      currentTimeMs: 0,
      durationMs,
    };
  }

  getSnapshot = () => this.#snapshot;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  play(_surfaceId: EmbeddedNodeId) {
    this.playCalls += 1;
    this.publish({ ...this.requireReady(), phase: "playing" });
    return Result.ok();
  }
  pause(_surfaceId: EmbeddedNodeId) {
    this.publish({ ...this.requireReady(), phase: "paused" });
    return Result.ok();
  }
  async seek(_surfaceId: EmbeddedNodeId, timeMs: number) {
    this.seekCalls.push(timeMs);
    this.publish({ ...this.requireReady(), phase: "paused", currentTimeMs: timeMs });
    return Result.ok({ kind: "applied" as const, timeMs });
  }
  publish(snapshot: PresentationPreviewSnapshot) {
    this.#snapshot = Object.freeze(snapshot);
    for (const listener of this.#listeners) listener();
  }
  private requireReady() {
    if (this.#snapshot.status !== "ready") throw new Error("Expected ready preview.");
    return this.#snapshot;
  }
}

function createAuthoringEditor(
  durationMs: number,
  withFeedbackAction: boolean,
  fixtureActions?: readonly TimelineActionV1[],
): Editor {
  const composition = createCoreScaffoldAuthoringComposition();
  return new Editor({
    editable: true,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({ editable: true, composition }),
      UndoRedo,
    ],
    content: authoringDocument(durationMs, withFeedbackAction, fixtureActions),
  });
}

function authoringDocument(
  durationMs: number,
  withFeedbackAction: boolean,
  fixtureActions?: readonly TimelineActionV1[],
): JSONContent {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId: SURFACE_ID });
  const region = surface.content?.[1];
  if (!region) throw new Error("Expected the slide content main Region.");
  region.content = [
    {
      type: "layer",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "paragraph", attrs: { id: SELECTED_TARGET_ID } }],
    },
  ];
  assignMissingNodeIds(surface);
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: {
          id: nodeId("course"),
          mode: "slideshow",
          surfaceSize: "16x9",
          overflowMode: "fit",
          presentation: {
            schemaVersion: 1,
            autoAdvance: false,
            allowPrevious: true,
            surfaces: [
              {
                surfaceId: SURFACE_ID,
                durationMs,
                layerTracks: [],
                actions: fixtureActions
                  ? [...fixtureActions]
                  : [animateAction(durationMs), ...(withFeedbackAction ? [feedbackAction()] : [])],
              },
            ],
          } satisfies PresentationConfigurationV1,
        },
        content: [
          { type: "courseSection", attrs: { id: SECTION_ID, title: "Presentation" } },
          surface,
        ],
      },
    ],
  };
}

function assignMissingNodeIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
    }
    stack.push(...(node.content ?? []));
  }
}

function presentationActions(editor: Editor): readonly TimelineActionV1[] {
  return presentationActionsFromDoc(editor.getJSON());
}

function presentationActionsFromDoc(document: JSONContent): readonly TimelineActionV1[] {
  const value: unknown = document.content?.[0]?.attrs?.["presentation"];
  const presentation = value == null ? null : PresentationConfigurationV1Schema.parse(value);
  return presentation?.surfaces[0]?.actions ?? [];
}

function actionDuration(action: TimelineActionV1): number {
  if (action.kind !== "animate") return 0;
  if (action.visual.kind === "reveal" || action.visual.kind === "hide") {
    return action.visual.transition.kind === "instant" ? 0 : action.visual.transition.durationMs;
  }
  return action.visual.durationMs;
}

function emphasizeEffect(action: TimelineActionV1): "outline" | "pulse" {
  if (action.kind !== "animate" || action.visual.kind !== "emphasize") {
    throw new Error("Expected an emphasize action.");
  }
  return action.visual.effect;
}

function projection(
  durationMs: number,
  targetCount: number,
  withFeedbackAction = false,
): PresentationTimelineProjection {
  const midpointAction = animateAction(durationMs);
  return {
    surfaceId: SURFACE_ID,
    configurationState: "present",
    durationMs,
    narration: null,
    transition: null,
    orderedActionIds: [midpointAction.id, ...(withFeedbackAction ? [feedbackAction().id] : [])],
    diagnostics: [],
    rows: [
      row(SURFACE_ID, "Surface", 0, []),
      ...Array.from({ length: targetCount }, (_, index) => {
        const id = nodeId(`target${String(index + 1).padStart(6, "0")}`);
        return row(
          id,
          `Target ${index + 1}`,
          1,
          index === 0 ? [midpointAction, ...(withFeedbackAction ? [feedbackAction()] : [])] : [],
        );
      }),
    ],
  };
}

function row(
  targetId: EmbeddedNodeId,
  label: string,
  depth: number,
  actions: readonly TimelineActionV1[],
): PresentationTimelineProjection["rows"][number] {
  return {
    targetId,
    parentTargetId: depth === 0 ? null : SURFACE_ID,
    depth,
    semanticKind: depth === 0 ? "surface" : "block",
    label,
    summary: null,
    capabilities: {
      visualActionIds: ["emphasize"],
      reconstructableCommandTypes: [],
      disabledReason: null,
    },
    actions,
  };
}

function animateAction(durationMs: number): TimelineActionV1 {
  return {
    kind: "animate",
    id: dataId("mid-action"),
    targetId: SELECTED_TARGET_ID,
    isEnabled: true,
    atMs: durationMs / 2,
    visual: {
      kind: "emphasize",
      durationMs: Math.max(1, Math.min(1_000, durationMs / 4)),
      easing: { kind: "preset", preset: "ease-out" },
      effect: "outline",
    },
  };
}

function denseActions(): readonly TimelineActionV1[] {
  const emphasize = (id: string, atMs: number): TimelineActionV1 => ({
    kind: "animate",
    id: dataId(id),
    targetId: SELECTED_TARGET_ID,
    isEnabled: true,
    atMs,
    visual: {
      kind: "emphasize",
      durationMs: 25,
      easing: { kind: "preset", preset: "linear" },
      effect: "outline",
    },
  });
  return [
    {
      kind: "manual-wait",
      id: dataId("wait"),
      isEnabled: true,
      atMs: 250,
      boundary: "before-actions",
    },
    emphasize("first", 5000),
    emphasize("second", 5050),
  ];
}

function feedbackAction(): TimelineActionV1 {
  return {
    kind: "animate",
    id: dataId("feedback"),
    targetId: SELECTED_TARGET_ID,
    isEnabled: true,
    atMs: 71_000,
    visual: {
      kind: "emphasize",
      durationMs: 1_000,
      easing: { kind: "preset", preset: "linear" },
      effect: "pulse",
    },
  };
}

async function nextLayout(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected ${selector}.`);
  return element;
}

function nodeId(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}

function dataId(value: string): EmbeddedDataId {
  return EmbeddedDataIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}
