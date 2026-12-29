// @vitest-environment happy-dom

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type TimelineActionV1,
} from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor } from "@tiptap/core";
import { startTransition, Suspense, useState } from "react";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";
import { setPresentationSurfaceNarration } from "@/editor/presentation/model";
import { slideCoverSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-cover";
import { Result } from "better-result";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import type {
  EditorNavigationOptions,
  EditorNavigationResult,
} from "@/document/authoring/editor-navigation";
import { EditorBottomPanel } from "@/editor/shell/chrome/EditorBottomPanel";

import {
  PresentationTimeline,
  PresentationTimelineController,
  type PresentationTimelineEditorNavigation,
  type PresentationTimelineProjection,
} from "./index";
import type {
  PresentationPreviewOperationResult,
  PresentationPreviewSeekResult,
  PresentationPreviewSnapshot,
} from "@/presentation/model";
import type { AuthorPreviewTransport } from "@/editor/shell/authoring/author-preview-session-controller";

const SURFACE_ID = nodeId("surface");
const SECOND_SURFACE_ID = nodeId("surface-b");
const TARGET_A_ID = nodeId("target-a");
const TARGET_B_ID = nodeId("target-b");
const ACTION_A_ID = dataId("action-a");
const ACTION_B_ID = dataId("action-b");

describe("PresentationTimeline", () => {
  it("renders a fixed target gutter, ruler, action layer, and only one expanded target", () => {
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);

    const { container } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );

    expect(screen.getByRole("region", { name: "Presentation timeline" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Timeline" })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Presentation timeline" })).getByRole("button", {
        name: "Fit timeline",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Timeline playhead" })).toHaveAttribute(
      "aria-valuemax",
      "10000",
    );
    expect(container.querySelectorAll(".sc-presentation-timeline-time-viewport")).toHaveLength(1);
    expect(container.querySelectorAll(".sc-presentation-timeline-row-scroll")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Select First target" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select Second target" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reveal at 2 seconds on First target/ })).toHaveStyle(
      { left: "100px", width: "50px" },
    );
    expect(container.querySelector(`[data-target-id="${TARGET_A_ID}"]`)).toHaveAttribute(
      "data-expanded",
      "true",
    );
    expect(container.querySelector(`[data-target-id="${TARGET_B_ID}"]`)).toHaveAttribute(
      "data-expanded",
      "false",
    );

    controller.destroy();
  });

  it("portals toolbar controls and transient errors into the panel slots", async () => {
    const user = userEvent.setup();
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const port = new FailingPlayPort();
    render(
      <EditorBottomPanel
        tabs={[
          {
            id: "timeline",
            label: "Timeline",
            content: (
              <PresentationTimeline
                controller={controller}
                preview={{ transport: port, surfaceId: SURFACE_ID }}
                projection={projection()}
              />
            ),
          },
        ]}
        activeTabId="timeline"
        onTabChange={() => undefined}
        onClose={() => undefined}
        tabsLabel="Surface workspace"
      />,
    );

    const actions = document.querySelector(".sc-editor-bottom-panel-header-actions");
    if (!(actions instanceof HTMLElement)) throw new Error("expected panel header actions slot");
    expect(within(actions).getByRole("button", { name: "Play preview" })).toBeInTheDocument();
    expect(within(actions).getByRole("button", { name: "Fit timeline" })).toBeInTheDocument();
    expect(within(actions).getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(document.querySelector(".sc-presentation-timeline-toolbar")).toBeNull();

    await user.click(within(actions).getByRole("button", { name: "Play preview" }));
    const alert = await screen.findByRole("alert");
    const status = document.querySelector(".sc-editor-bottom-panel-status");
    expect(status).toContainElement(alert);
    expect(alert).toHaveTextContent("Preview is still preparing. Try again.");
    const header = document.querySelector(".sc-editor-bottom-panel-header");
    if (!(header instanceof HTMLElement)) throw new Error("expected panel header row");
    expect(within(header).queryByRole("alert")).toBeNull();

    controller.destroy();
  });

  it("selects targets and actions locally without editor navigation", async () => {
    const user = userEvent.setup();
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);
    const { container } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );

    await user.click(screen.getByRole("button", { name: "Select Second target" }));
    await waitFor(() =>
      expect(container.querySelector(`[data-target-id="${TARGET_B_ID}"]`)).toHaveAttribute(
        "data-expanded",
        "true",
      ),
    );
    expect(editorNavigation.showTargetCalls).toEqual([]);

    const action = screen.getByRole("button", {
      name: /Reveal at 2 seconds on First target/,
    });
    await user.click(action);
    await waitFor(() => expect(action).toHaveAttribute("aria-pressed", "true"));
    expect(editorNavigation.showTargetCalls).toEqual([]);
    expect(controller.getSnapshot()).toMatchObject({
      selectedTargetId: TARGET_A_ID,
      selectedActionId: ACTION_A_ID,
    });

    controller.destroy();
  });

  it("expands collapsed ancestors and reveals a target selected locally", async () => {
    const user = userEvent.setup();
    const editorNavigation = new FakeEditorNavigation(SURFACE_ID);
    const controller = createController(editorNavigation);
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    try {
      render(<PresentationTimeline controller={controller} projection={nestedProjection()} />);
      await user.click(screen.getByRole("button", { name: "Collapse First target" }));
      expect(
        screen.queryByRole("button", { name: "Select Second target" }),
      ).not.toBeInTheDocument();

      controller.selectTarget(TARGET_B_ID);

      const selected = await screen.findByRole("button", { name: "Select Second target" });
      expect(selected).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Collapse First target" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" }));
    } finally {
      if (originalScrollIntoView) {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      }
      controller.destroy();
    }
  });

  it("fits, zooms around the viewport centre, and shares horizontal scroll with the action layer", async () => {
    const user = userEvent.setup();
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);
    const { container } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );
    const viewport = requiredElement<HTMLElement>(
      container,
      ".sc-presentation-timeline-time-viewport",
    );
    const lanes = requiredElement<HTMLElement>(container, ".sc-presentation-timeline-lanes");
    setViewportMetrics(viewport, 500);

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(controller.getSnapshot()).toMatchObject({
      zoomMode: "manual",
      pixelsPerSecond: 62.5,
      viewportLeftPx: 62.5,
    });
    await waitFor(() => expect(viewport.scrollLeft).toBe(62.5));

    viewport.scrollLeft = 100;
    fireEvent.scroll(viewport);
    expect(controller.getSnapshot().viewportLeftPx).toBe(100);
    expect(lanes).toHaveStyle({ transform: "translateX(-100px)" });

    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    expect(controller.getSnapshot()).toMatchObject({
      zoomMode: "fit",
      pixelsPerSecond: 50,
      viewportLeftPx: 0,
    });
    await waitFor(() => expect(viewport.scrollLeft).toBe(0));

    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(controller.getSnapshot()).toMatchObject({
      zoomMode: "manual",
      pixelsPerSecond: 40,
      viewportLeftPx: 0,
    });

    controller.destroy();
  });

  it("seeks the draft playhead by ruler pointer and keyboard without selecting content", () => {
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);
    render(<PresentationTimeline controller={controller} projection={projection()} />);
    const playhead = screen.getByRole("slider", {
      name: "Timeline playhead",
    }) as HTMLDivElement;
    setViewportMetrics(playhead, 500);
    playhead.setPointerCapture = vi.fn();
    playhead.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(playhead, { button: 0, clientX: 250, pointerId: 4 });
    expect(playhead).toHaveFocus();
    expect(playhead).toHaveAttribute("aria-valuenow", "5000");
    expect(playhead).toHaveAttribute("aria-valuetext", "5 seconds of 10 seconds");

    fireEvent.pointerCancel(playhead, { pointerId: 5 });
    fireEvent.pointerMove(playhead, { clientX: 400, pointerId: 4 });
    expect(playhead).toHaveAttribute("aria-valuenow", "8000");
    fireEvent(playhead, new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 4 }));
    fireEvent.pointerMove(playhead, { clientX: 300, pointerId: 4 });
    expect(playhead).toHaveAttribute("aria-valuenow", "8000");
    fireEvent.pointerUp(playhead, { pointerId: 4 });

    fireEvent.keyDown(playhead, { key: "Home" });
    fireEvent.keyDown(playhead, { key: "ArrowRight" });
    expect(playhead).toHaveAttribute("aria-valuenow", "100");
    fireEvent.keyDown(playhead, { key: "ArrowRight", shiftKey: true });
    expect(playhead).toHaveAttribute("aria-valuenow", "1100");
    fireEvent.keyDown(playhead, { key: "ArrowDown", shiftKey: true });
    expect(playhead).toHaveAttribute("aria-valuenow", "100");
    fireEvent.keyDown(playhead, { key: "ArrowUp" });
    expect(playhead).toHaveAttribute("aria-valuenow", "200");
    fireEvent.keyDown(playhead, { key: "End" });
    expect(playhead).toHaveAttribute("aria-valuenow", "10000");
    expect(editorNavigation.showTargetCalls).toEqual([]);

    controller.destroy();
  });

  it("ends a captured playhead gesture when Preview changes Surface", () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const transport = new FakePreviewPort();
    const timeline = (surfaceId: EmbeddedNodeId) => (
      <PresentationTimeline
        controller={controller}
        projection={projectionForSurface(surfaceId, 10_000)}
        preview={{ transport, surfaceId }}
      />
    );
    const view = render(timeline(SURFACE_ID));
    const playhead = screen.getByRole("slider", { name: "Timeline playhead" });
    setViewportMetrics(playhead, 500);
    playhead.setPointerCapture = vi.fn();
    playhead.hasPointerCapture = vi.fn(() => true);
    const releaseCapture = vi.fn();
    playhead.releasePointerCapture = releaseCapture;
    fireEvent.pointerDown(playhead, { button: 0, clientX: 100, pointerId: 4 });
    expect(transport.seekCalls).toEqual([2_000]);
    act(() =>
      transport.publish({
        status: "ready",
        surfaceId: SECOND_SURFACE_ID,
        phase: "awaiting-start",
        currentTimeMs: 0,
        durationMs: 10_000,
      }),
    );
    view.rerender(timeline(SECOND_SURFACE_ID));
    expect(releaseCapture).toHaveBeenCalledWith(4);
    fireEvent.pointerMove(playhead, { clientX: 300, pointerId: 4 });
    expect(transport.seekCalls).toEqual([2_000]);
    view.unmount();
    controller.destroy();
  });

  it("clamps the local playhead when the current Surface duration becomes shorter", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    controller.setPlayheadDraft(9_000, 10_000);
    const { rerender } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );

    rerender(<PresentationTimeline controller={controller} projection={projection(2_000)} />);

    const playhead = screen.getByRole("slider", { name: "Timeline playhead" });
    await waitFor(() => expect(controller.getSnapshot().playheadDraftMs).toBe(2_000));
    expect(playhead).toHaveAttribute("aria-valuemax", "2000");
    expect(playhead).toHaveAttribute("aria-valuenow", "2000");
    controller.destroy();
  });

  it("reconciles canonical removal and undo projections without silently restoring selection", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    controller.selectAction(ACTION_A_ID, TARGET_A_ID);
    controller.setEditDraft({ kind: "move-action", actionId: ACTION_A_ID, atMs: 2_500 });
    const { rerender } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );

    rerender(
      <PresentationTimeline
        controller={controller}
        projection={projectionWithoutSelectedAction()}
      />,
    );
    await waitFor(() =>
      expect(controller.getSnapshot()).toMatchObject({
        selectedTargetId: TARGET_A_ID,
        selectedActionId: null,
        editDraft: null,
      }),
    );

    rerender(<PresentationTimeline controller={controller} projection={projection()} />);
    await waitFor(() => expect(controller.getSnapshot().selectedActionId).toBeNull());

    rerender(
      <PresentationTimeline
        controller={controller}
        projection={projectionWithoutSelectedTarget()}
      />,
    );
    await waitFor(() => expect(controller.getSnapshot().selectedTargetId).toBeNull());
    controller.destroy();
  });

  it("resets the local playhead when the current Surface identity changes", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    controller.setPlayheadDraft(9_000, 10_000);
    const { rerender } = render(
      <PresentationTimeline controller={controller} projection={projection()} />,
    );

    rerender(
      <PresentationTimeline
        controller={controller}
        projection={projectionForSurface(SECOND_SURFACE_ID, 10_000)}
      />,
    );

    await waitFor(() => expect(controller.getSnapshot().playheadDraftMs).toBe(0));
    expect(screen.getByRole("slider", { name: "Timeline playhead" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    controller.destroy();
  });

  it("routes Play, Pause, and playhead seeks through the isolated preview controller", async () => {
    const user = userEvent.setup();
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);
    const port = new FakePreviewPort();
    render(
      <PresentationTimeline
        controller={controller}
        preview={{ transport: port, surfaceId: SURFACE_ID }}
        projection={projection()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Play preview" }));
    await waitFor(() => expect(port.playCalls).toBe(1));
    expect(screen.getByRole("button", { name: "Pause preview" })).toBeInTheDocument();

    const playhead = screen.getByRole("slider", { name: "Timeline playhead" });
    fireEvent.keyDown(playhead, { key: "ArrowRight" });
    await waitFor(() => expect(port.seekCalls).toEqual([100]));

    port.publish({
      status: "ready",
      surfaceId: SURFACE_ID,
      phase: "paused",
      currentTimeMs: 650,
      durationMs: 10_000,
    });
    await waitFor(() => expect(playhead).toHaveAttribute("aria-valuenow", "650"));
    await user.click(screen.getByRole("button", { name: "Play preview" }));
    await user.click(screen.getByRole("button", { name: "Pause preview" }));
    expect(port.pauseCalls).toBe(1);

    controller.destroy();
  });

  it.each(["failure", "success", "superseded"] as const)(
    "keeps feedback from the latest seek when an older %s arrives",
    async (olderOutcome) => {
      const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
      const port = new FakePreviewPort();
      const older = deferred<PresentationPreviewSeekResult>();
      const newer = deferred<PresentationPreviewSeekResult>();
      const seek = vi
        .spyOn(port, "seek")
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);
      render(
        <PresentationTimeline
          controller={controller}
          preview={{ transport: port, surfaceId: SURFACE_ID }}
          projection={projection()}
        />,
      );

      seekTimelineByKeyboard();
      seekTimelineByKeyboard();
      expect(seek).toHaveBeenCalledTimes(2);
      await act(() => {
        newer.resolve(
          olderOutcome === "failure"
            ? Result.ok({ kind: "applied", timeMs: 200 })
            : previewSeekRefusal(),
        );
        return newer.promise;
      });
      await act(() => {
        older.resolve(
          olderOutcome === "failure"
            ? previewSeekRefusal()
            : Result.ok({
                kind: olderOutcome === "superseded" ? "superseded" : "applied",
                timeMs: 100,
              }),
        );
        return older.promise;
      });

      if (olderOutcome === "failure") {
        expect(screen.queryByRole("alert")).toBeNull();
      } else {
        expect(screen.getByRole("alert")).toHaveTextContent("Preview is still preparing");
      }
      controller.destroy();
    },
  );

  it.each(["play", "pause"] as const)(
    "keeps newer %s feedback after a pending seek refuses",
    async (operation) => {
      const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
      const port = new FakePreviewPort();
      if (operation === "pause") port.play(SURFACE_ID);
      const pending = deferred<PresentationPreviewSeekResult>();
      vi.spyOn(port, "seek").mockReturnValueOnce(pending.promise);
      render(
        <PresentationTimeline
          controller={controller}
          preview={{ transport: port, surfaceId: SURFACE_ID }}
          projection={projection()}
        />,
      );

      seekTimelineByKeyboard();
      fireEvent.click(
        screen.getByRole("button", {
          name: operation === "play" ? "Play preview" : "Pause preview",
        }),
      );
      await act(() => {
        pending.resolve(previewSeekRefusal());
        return pending.promise;
      });

      expect(screen.queryByRole("alert")).toBeNull();
      expect(operation === "play" ? port.playCalls : port.pauseCalls).toBe(1);
      controller.destroy();
    },
  );

  it.each(["surface", "transport", "inactive", "unmount"] as const)(
    "discards seek settlement after %s changes the Preview scope",
    async (change) => {
      const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
      const port = new FakePreviewPort();
      const pending = deferred<PresentationPreviewSeekResult>();
      vi.spyOn(port, "seek").mockReturnValueOnce(pending.promise);
      const view = render(
        <PresentationTimeline
          controller={controller}
          preview={{ transport: port, surfaceId: SURFACE_ID }}
          projection={projection()}
        />,
      );

      seekTimelineByKeyboard();
      if (change === "unmount") {
        view.unmount();
      } else {
        const surfaceId = change === "surface" ? SECOND_SURFACE_ID : SURFACE_ID;
        view.rerender(
          <PresentationTimeline
            controller={controller}
            preview={{
              transport: change === "transport" ? new FakePreviewPort() : port,
              surfaceId,
              active: change !== "inactive",
            }}
            projection={projectionForSurface(surfaceId, 10_000)}
          />,
        );
      }
      const result = previewSeekRefusal();
      const readResult = vi.spyOn(result, "isErr");
      await act(() => {
        pending.resolve(result);
        return pending.promise;
      });

      expect(readResult).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
      controller.destroy();
    },
  );

  it("leaves existing feedback alone when the current seek is superseded", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const port = new FailingPlayPort();
    const pending = deferred<PresentationPreviewSeekResult>();
    port.seek = () => pending.promise;
    render(
      <PresentationTimeline
        controller={controller}
        preview={{ transport: port, surfaceId: SURFACE_ID }}
        projection={projection()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Play preview" }));
    seekTimelineByKeyboard();
    await act(() => {
      pending.resolve(Result.ok({ kind: "superseded", timeMs: 100 }));
      return pending.promise;
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Preview is still preparing");
    controller.destroy();
  });

  it("keeps unexpected seek rejections observable after unmount", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const port = new FakePreviewPort();
    const pending = deferred<PresentationPreviewSeekResult>();
    port.seek = () => pending.promise;
    const continuation = vi.spyOn(pending.promise, "then");
    const view = render(
      <PresentationTimeline
        controller={controller}
        preview={{ transport: port, surfaceId: SURFACE_ID }}
        projection={projection()}
      />,
    );

    seekTimelineByKeyboard();
    view.unmount();
    const defect = new Error("Seek invariant violated");
    const completion = continuation.mock.results[0];
    if (completion?.type !== "return") throw new Error("Expected the seek continuation.");
    const assertion = expect(completion.value).rejects.toBe(defect);
    pending.reject(defect);
    await assertion;
    controller.destroy();
  });

  it("preserves the local playhead when paused Preview first becomes ready", async () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    controller.setPlayheadDraft(2_500, 10_000);
    const port = new FakePreviewPort();
    render(
      <PresentationTimeline
        controller={controller}
        projection={projection()}
        preview={{ transport: port, surfaceId: SURFACE_ID, active: true }}
      />,
    );

    expect(controller.getSnapshot().playheadDraftMs).toBe(2_500);
    expect(port.playCalls).toBe(0);
    controller.destroy();
  });

  it("refuses stale controls instead of controlling a different Preview Surface", async () => {
    const user = userEvent.setup();
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const port = new FakePreviewPort();
    render(
      <PresentationTimeline
        controller={controller}
        preview={{ transport: port, surfaceId: SURFACE_ID }}
        projection={projection()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Play preview" }));

    port.publish({
      status: "ready",
      surfaceId: TARGET_B_ID,
      phase: "playing",
      currentTimeMs: 300,
      durationMs: 10_000,
    });
    const play = await screen.findByRole("button", { name: "Play preview" });
    await user.click(play);
    expect(await screen.findByRole("alert")).toHaveTextContent("Preview moved to another slide");
    expect(port.pauseCalls).toBe(0);

    port.publish({
      status: "ready",
      surfaceId: TARGET_B_ID,
      phase: "paused",
      currentTimeMs: 500,
      durationMs: 10_000,
    });
    fireEvent.keyDown(screen.getByRole("slider", { name: "Timeline playhead" }), {
      key: "ArrowRight",
    });
    expect(port.seekCalls).toEqual([]);

    controller.destroy();
  });

  it("derives distinct alignment and overlap feedback only while a draft exists", async () => {
    const editorNavigation = new FakeEditorNavigation(TARGET_A_ID);
    const controller = createController(editorNavigation);
    const currentProjection = projectionWithSecondAction();
    const { container } = render(
      <PresentationTimeline controller={controller} projection={currentProjection} />,
    );
    controller.selectAction(ACTION_A_ID, TARGET_A_ID);

    controller.setEditDraft({ kind: "move-action", actionId: ACTION_A_ID, atMs: 2_925 });
    await waitFor(() =>
      expect(container.querySelectorAll(".sc-presentation-timeline-alignment-guide")).toHaveLength(
        1,
      ),
    );
    expect(container.querySelectorAll(".sc-presentation-timeline-overlap-indicator")).toHaveLength(
      0,
    );

    controller.setEditDraft({ kind: "move-action", actionId: ACTION_A_ID, atMs: 3_500 });
    await waitFor(() =>
      expect(
        container.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(1),
    );
    expect(container.querySelectorAll(".sc-presentation-timeline-alignment-guide")).toHaveLength(0);

    controller.clearEditDraft();
    await waitFor(() =>
      expect(
        container.querySelectorAll(".sc-presentation-timeline-overlap-indicator"),
      ).toHaveLength(0),
    );
    expect(container.querySelectorAll(".sc-presentation-timeline-alignment-guide")).toHaveLength(0);
    controller.destroy();
  });

  it("resets unsaved transcript form state across narration changes and restores focus to the current Surface opener on Done", async () => {
    const user = userEvent.setup();
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const sourceA = { mode: "managed" as const, mediaId: "audio-a" };
    const sourceB = { mode: "managed" as const, mediaId: "audio-b" };
    const transcript = {
      source: sourceA,
      language: "en",
      cues: [{ id: dataId("cue-a"), startMs: 0, endMs: 2_000, text: "Authored cue" }],
    };
    const narrationA = { source: sourceA, transcript };
    const narrationB = { source: sourceB, transcript };
    const surfaceIds = [SURFACE_ID, SECOND_SURFACE_ID];
    const editor = new Editor({
      extensions: createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: createCoreScaffoldAuthoringComposition(),
      }),
      content: fixtureCourseDocument({
        mode: "slideshow",
        surfaces: surfaceIds.map((surfaceId) =>
          slideCoverSurfaceDefinition.createSurface({ surfaceId }),
        ),
        attrs: {
          presentation: {
            schemaVersion: 1,
            autoAdvance: false,
            allowPrevious: true,
            surfaces: surfaceIds.map((surfaceId) => ({
              surfaceId,
              durationMs: 10_000,
              layerTracks: [],
              actions: [],
              narration: surfaceId === SURFACE_ID ? narrationA : { source: sourceB },
            })),
          },
        },
      }),
    });
    const readSurfaces = () =>
      PresentationConfigurationV1Schema.parse(
        editor.getJSON().content?.[0]?.attrs?.["presentation"],
      ).surfaces;
    const timeline = (surfaceId: EmbeddedNodeId) => (
      <>
        <button type="button">Surface navigation</button>
        <PresentationTimeline
          controller={controller}
          editor={editor}
          projection={{
            ...projectionForSurface(surfaceId, 10_000),
            narration:
              requirePresent(readSurfaces().find((surface) => surface.surfaceId === surfaceId))
                .narration ?? null,
          }}
        />
      </>
    );
    const view = render(timeline(SURFACE_ID));
    fireEvent.click(screen.getByRole("button", { name: "Edit narration transcript" }));
    const newCue = () => screen.getByRole("textbox", { name: "New cue text" });
    const submitCue = () => fireEvent.submit(requirePresent(newCue().closest("form")));
    fireEvent.change(newCue(), { target: { value: "Unsaved from A" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "New cue end (ms)" }), {
      target: { value: "2000" },
    });
    submitCue();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      setPresentationSurfaceNarration({
        editor,
        surfaceId: SURFACE_ID,
        narration: narrationB,
      }).isOk(),
    ).toBe(true);
    view.rerender(timeline(SURFACE_ID));
    expect(newCue()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Authored cue")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit narration transcript (stale)" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Confirm for current narration" })).toBeVisible();

    fireEvent.change(newCue(), { target: { value: "Unsaved on first Surface" } });
    const surfaceNavigation = screen.getByRole("button", { name: "Surface navigation" });
    surfaceNavigation.focus();
    view.rerender(timeline(SECOND_SURFACE_ID));
    expect(surfaceNavigation).toHaveFocus();
    expect(newCue()).toHaveValue("");
    const missingOpener = screen.getByRole("button", { name: "Add transcript cues for narration" });
    expect(screen.getByText("No transcript cues")).toBeVisible();
    expect(missingOpener).toHaveAttribute("aria-expanded", "true");
    expect(missingOpener).toHaveAttribute(
      "aria-controls",
      screen.getByRole("complementary", { name: "Narration transcript editor" }).id,
    );

    const done = screen.getByRole("button", { name: "Done" });
    for (let tab = 0; tab < 30 && document.activeElement !== done; tab++) await user.tab();
    expect(done).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(missingOpener).toHaveFocus();
    expect(missingOpener).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox", { name: "New cue text" })).toBeNull();

    await user.keyboard("{Enter}");
    expect(screen.getByText(/Add cues manually below/)).toBeVisible();
    fireEvent.change(newCue(), { target: { value: "Second Surface cue" } });
    submitCue();
    expect(readSurfaces()[0]?.narration).toEqual(narrationB);
    expect(readSurfaces()[1]?.narration?.transcript?.cues).toMatchObject([
      { text: "Second Surface cue" },
    ]);
    view.unmount();
    editor.destroy();
    controller.destroy();
  });

  it("labels settled navigation using the committed Timeline during a suspended update", async () => {
    const pending = deferred<EditorNavigationResult>();
    const suspension = deferred<void>();
    const afterSurfaceSwitch = deferred<EditorNavigationResult>();
    const navigation = new RecordingTimelineNavigation([
      pending.promise,
      afterSurfaceSwitch.promise,
    ]);
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const committed = projection();
    const uncommitted = {
      ...committed,
      rows: committed.rows.map((row) =>
        row.targetId === TARGET_A_ID ? { ...row, label: "Uncommitted label" } : row,
      ),
    };
    const reachedSuspension = vi.fn();
    function Suspend({ pending }: { pending: boolean }) {
      if (pending) {
        reachedSuspension();
        throw suspension.promise;
      }
      return null;
    }
    function Harness({ surfaceId = SURFACE_ID }: { surfaceId?: EmbeddedNodeId }) {
      const [pending, setPending] = useState(false);
      return (
        <>
          <button onClick={() => startTransition(() => setPending(true))}>Suspend update</button>
          <button onClick={() => setPending(false)}>Discard update</button>
          <Suspense fallback={<span>Loading</span>}>
            <PresentationTimeline
              controller={controller}
              navigation={navigation}
              projection={
                surfaceId !== SURFACE_ID
                  ? projectionForSurface(surfaceId, 10_000)
                  : pending
                    ? uncommitted
                    : committed
              }
            />
            <Suspend pending={pending} />
          </Suspense>
        </>
      );
    }
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Select First target" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Suspend update" })));
    expect(reachedSuspension).toHaveBeenCalled();
    await act(async () =>
      pending.resolve({
        kind: "reached-owner",
        requestedId: TARGET_B_ID,
        ownerId: TARGET_A_ID,
        reason: "authority-boundary",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Discard update" }));
    expect(screen.getByRole("status")).toHaveTextContent("First target");

    fireEvent.click(screen.getByRole("button", { name: "Select First target" }));
    const request = requirePresent(navigation.calls[1]);
    view.rerender(<Harness surfaceId={SECOND_SURFACE_ID} />);
    expect(request.options.signal?.aborted).toBe(true);
    await act(async () =>
      afterSurfaceSwitch.resolve({
        kind: "reached-owner",
        requestedId: TARGET_B_ID,
        ownerId: TARGET_A_ID,
        reason: "authority-boundary",
      }),
    );
    expect(screen.queryByRole("status")).toBeNull();
    view.unmount();
    controller.destroy();
  });

  it("shows missing cues for a language-only narration transcript", () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const source = { mode: "managed", mediaId: "audio-a" } as const;
    const view = render(
      <PresentationTimeline
        controller={controller}
        projection={{
          ...projection(),
          narration: { source, transcript: { source, language: "en", cues: [] } },
        }}
      />,
    );
    expect(screen.getByText("No transcript cues")).toBeVisible();
    view.unmount();
    controller.destroy();
  });

  it("shows stale transcript status and cue markers on the narration lane", () => {
    const controller = createController(new FakeEditorNavigation(TARGET_A_ID));
    const narrationProjection: PresentationTimelineProjection = {
      ...projection(),
      narration: {
        source: { mode: "managed", mediaId: "audio-v2" },
        transcript: {
          source: { mode: "managed", mediaId: "audio-v1" },
          language: "en",
          cues: [
            { id: dataId("cue-a"), startMs: 0, endMs: 2_000, text: "First stale cue" },
            { id: dataId("cue-b"), startMs: 3_000, endMs: 5_000, text: "Second stale cue" },
          ],
        },
      },
    };

    const { container } = render(
      <PresentationTimeline controller={controller} projection={narrationProjection} />,
    );

    expect(screen.getByText("Surface audio · Stale transcript")).toBeInTheDocument();
    const cueMarkers = container.querySelectorAll('[data-transcript-cue="true"]');
    expect(cueMarkers).toHaveLength(2);
    expect(cueMarkers[0]).toHaveAttribute("data-stale", "true");
    controller.destroy();
  });

  it("navigates via explicit target row, action selection, Add effect to, and keyboard while preserving Timeline focus", async () => {
    const user = userEvent.setup();
    const navigation = new RecordingTimelineNavigation();
    const controller = new PresentationTimelineController({
      initialProjection: projection(),
      initialSelectedTargetId: SURFACE_ID,
      initialViewport: { durationMs: 10_000, viewportWidthPx: 500 },
      zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
    });
    const composition = createCoreScaffoldAuthoringComposition();
    const editor = new Editor({
      extensions: createCourseDocumentAuthoringExtensions({ editable: true, composition }),
      content: fixtureCourseDocument({
        mode: "slideshow",
        surfaces: [slideCoverSurfaceDefinition.createSurface({ surfaceId: SURFACE_ID })],
      }),
    });

    const narrationProjection: PresentationTimelineProjection = {
      ...projection(),
      narration: {
        source: { mode: "managed", mediaId: "audio-v1" },
      },
    };

    render(
      <PresentationTimeline
        controller={controller}
        editor={editor}
        navigation={navigation}
        projection={narrationProjection}
      />,
    );

    // No passive navigation on initial mount or programmatic selection.
    expect(navigation.calls).toEqual([]);
    controller.selectTarget(TARGET_A_ID);
    expect(navigation.calls).toEqual([]);

    // Non-document Narration row button must not trigger document navigation.
    const transcriptOpener = screen.getByRole("button", {
      name: "Add transcript cues for narration",
    });
    for (let tab = 0; tab < 30 && document.activeElement !== transcriptOpener; tab++)
      await user.tab();
    expect(transcriptOpener).toHaveFocus();
    expect(transcriptOpener).toHaveAccessibleDescription("No transcript cues");
    await user.keyboard("{Enter}");
    expect(transcriptOpener).toHaveAttribute("aria-expanded", "true");
    expect(navigation.calls).toEqual([]);

    // 1. Explicit target row click.
    const firstTargetButton = await screen.findByRole("button", { name: "Select First target" });
    await user.click(firstTargetButton);
    expect(navigation.calls).toHaveLength(1);
    expect(navigation.calls[0]).toEqual({
      id: TARGET_A_ID,
      options: {
        origin: "presentation-timeline",
        focusEditor: false,
        signal: expect.any(AbortSignal),
      },
    });
    expect(firstTargetButton).toHaveFocus();

    // 2. Explicit action selection click.
    const actionButton = screen.getByRole("button", {
      name: /Reveal at 2 seconds on First target/,
    });
    await user.click(actionButton);
    expect(navigation.calls).toHaveLength(2);
    expect(requirePresent(navigation.calls[1]).id).toBe(TARGET_A_ID);
    expect(requirePresent(navigation.calls[1]).options.origin).toBe("presentation-timeline");
    expect(requirePresent(navigation.calls[1]).options.focusEditor).toBe(false);
    expect(actionButton).toHaveFocus();

    // 3. Explicit "Add effect to" target selection.
    const addEffectSelect = screen.getByRole("combobox", { name: "Add effect to" });
    await user.selectOptions(addEffectSelect, TARGET_B_ID);
    expect(navigation.calls).toHaveLength(3);
    expect(requirePresent(navigation.calls[2]).id).toBe(TARGET_B_ID);
    expect(requirePresent(navigation.calls[2]).options.origin).toBe("presentation-timeline");
    expect(requirePresent(navigation.calls[2]).options.focusEditor).toBe(false);
    expect(controller.getSnapshot()).toMatchObject({
      selectedTargetId: TARGET_B_ID,
      selectedActionId: null,
    });
    expect(addEffectSelect).toHaveFocus();

    // 4. Keyboard activation (Enter and Space) on target row and action buttons.
    const secondTargetButton = await screen.findByRole("button", { name: "Select Second target" });
    secondTargetButton.focus();
    await user.keyboard("{Enter}");
    expect(navigation.calls).toHaveLength(4);
    expect(requirePresent(navigation.calls[3]).id).toBe(TARGET_B_ID);
    expect(secondTargetButton).toHaveFocus();

    actionButton.focus();
    await user.keyboard(" ");
    expect(navigation.calls).toHaveLength(5);
    expect(requirePresent(navigation.calls[4]).id).toBe(TARGET_A_ID);
    expect(actionButton).toHaveFocus();

    editor.destroy();
    controller.destroy();
  });

  it("does not trigger document navigation for non-document controls, surface switches, or Preview mode", async () => {
    const user = userEvent.setup();
    const navigation = new RecordingTimelineNavigation();
    const controller = new PresentationTimelineController({
      initialProjection: nestedProjection(),
      initialSelectedTargetId: TARGET_A_ID,
      initialViewport: { durationMs: 10_000, viewportWidthPx: 500 },
      zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
    });
    const narrationProjection: PresentationTimelineProjection = {
      ...nestedProjection(),
      narration: {
        source: { mode: "managed", mediaId: "audio-v1" },
      },
    };
    const previewPort = new FakePreviewPort();
    const { rerender } = render(
      <PresentationTimeline
        controller={controller}
        navigation={navigation}
        preview={{ transport: previewPort, surfaceId: SURFACE_ID, active: false }}
        projection={narrationProjection}
      />,
    );

    // Disclosure collapse/expand, fit, zoom, playhead, preview controls must not navigate.
    await user.click(screen.getByRole("button", { name: "Collapse First target" }));
    await user.click(screen.getByRole("button", { name: "Expand First target" }));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: "Play preview" }));
    const playhead = screen.getByRole("slider", { name: "Timeline playhead" });
    fireEvent.keyDown(playhead, { key: "ArrowRight" });
    expect(navigation.calls).toEqual([]);

    // Active preview suppresses authoring canvas navigation while preserving local selection.
    rerender(
      <PresentationTimeline
        controller={controller}
        navigation={navigation}
        preview={{ transport: previewPort, surfaceId: SURFACE_ID, active: true }}
        projection={narrationProjection}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Select Second target" }));
    expect(controller.getSnapshot().selectedTargetId).toBe(TARGET_B_ID);
    expect(navigation.calls).toEqual([]);

    // Surface change cancels without triggering navigation.
    rerender(
      <PresentationTimeline
        controller={controller}
        navigation={navigation}
        preview={{ transport: previewPort, surfaceId: SECOND_SURFACE_ID, active: false }}
        projection={projectionForSurface(SECOND_SURFACE_ID, 10_000)}
      />,
    );
    expect(navigation.calls).toEqual([]);

    controller.destroy();
  });

  it("honors supersession, unmount disposal, typed refusals, and observable defects in PresentationTimeline", async () => {
    const user = userEvent.setup();
    const firstPending = deferred<EditorNavigationResult>();
    const secondPending = deferred<EditorNavigationResult>();
    const navigation = new RecordingTimelineNavigation([
      firstPending.promise,
      secondPending.promise,
      {
        kind: "reached-owner",
        requestedId: TARGET_B_ID,
        ownerId: TARGET_A_ID,
        reason: "authority-boundary",
      },
      { kind: "missing", id: TARGET_A_ID },
      { kind: "interrupted", id: TARGET_B_ID },
      { kind: "reached", id: TARGET_A_ID },
    ]);
    const controller = new PresentationTimelineController({
      initialProjection: projection(),
      initialSelectedTargetId: SURFACE_ID,
      initialViewport: { durationMs: 10_000, viewportWidthPx: 500 },
      zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
    });

    const { unmount } = render(
      <EditorBottomPanel
        tabs={[
          {
            id: "timeline",
            label: "Timeline",
            content: (
              <PresentationTimeline
                controller={controller}
                navigation={navigation}
                projection={projection()}
              />
            ),
          },
        ]}
        activeTabId="timeline"
        onTabChange={() => undefined}
        onClose={() => undefined}
        tabsLabel="Surface workspace"
      />,
    );

    const firstButton = screen.getByRole("button", { name: "Select First target" });
    const secondButton = screen.getByRole("button", { name: "Select Second target" });

    // Supersession: second click aborts first signal; late failure on first is ignored.
    await user.click(firstButton);
    await user.click(secondButton);
    expect(requirePresent(navigation.calls[0]).options.signal?.aborted).toBe(true);
    expect(requirePresent(navigation.calls[1]).options.signal?.aborted).toBe(false);

    firstPending.resolve({ kind: "missing", id: TARGET_A_ID });
    await Promise.resolve();
    expect(screen.queryByRole("status")).toBeNull();

    secondPending.resolve({ kind: "reached", id: TARGET_B_ID });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(controller.getSnapshot().selectedTargetId).toBe(TARGET_B_ID);
    expect(secondButton).toHaveFocus();

    // Typed refusal: reached-owner portals friendly status into panel slot and keeps selection.
    await user.click(secondButton);
    const statusSlot = document.querySelector(".sc-editor-bottom-panel-status");
    const reachedOwnerStatus = await screen.findByRole("status");
    expect(statusSlot).toContainElement(reachedOwnerStatus);
    expect(reachedOwnerStatus).toHaveTextContent(
      "Opened the nearest available item, First target.",
    );
    expect(controller.getSnapshot().selectedTargetId).toBe(TARGET_B_ID);
    expect(secondButton).toHaveFocus();

    // Typed refusal: missing.
    await user.click(firstButton);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("This item is no longer available."),
    );

    // Typed refusal: external interruption.
    await user.click(secondButton);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Navigation was interrupted. Try again.",
      ),
    );

    // Subsequent reached clears the prior status.
    await user.click(firstButton);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());

    // Unmount disposal aborts any in-flight navigation.
    const unmountPending = deferred<EditorNavigationResult>();
    navigation.queue(unmountPending.promise);
    await user.click(secondButton);
    const inFlightSignal = requirePresent(requirePresent(navigation.calls.at(-1)).options.signal);
    expect(inFlightSignal.aborted).toBe(false);
    unmount();
    expect(inFlightSignal.aborted).toBe(true);
    unmountPending.resolve({ kind: "missing", id: TARGET_B_ID });

    controller.destroy();
  });

  it("does not swallow navigation defects into status or alert copy", async () => {
    const user = userEvent.setup();
    const defect = new Error("Timeline navigation invariant broken");
    const unhandled: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);
    const controller = new PresentationTimelineController({
      initialProjection: projection(),
      initialSelectedTargetId: SURFACE_ID,
      initialViewport: { durationMs: 10_000, viewportWidthPx: 500 },
      zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
    });

    try {
      render(
        <PresentationTimeline
          controller={controller}
          navigation={{
            showTarget: async () => {
              throw defect;
            },
          }}
          projection={projection()}
        />,
      );

      await user.click(screen.getByRole("button", { name: "Select First target" }));
      await waitFor(() => expect(unhandled).toContain(defect));
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
      controller.destroy();
    }
  });
});

function createController(editorNavigation: FakeEditorNavigation) {
  return new PresentationTimelineController({
    initialProjection: projection(),
    initialSelectedTargetId: editorNavigation.selectedId,
    initialViewport: { durationMs: 10_000, viewportWidthPx: 500 },
    zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
  });
}

function projection(durationMs = 10_000): PresentationTimelineProjection {
  return {
    surfaceId: SURFACE_ID,
    configurationState: "present",
    durationMs,
    narration: null,
    transition: null,
    orderedActionIds: [ACTION_A_ID],
    diagnostics: [],
    rows: [
      {
        targetId: SURFACE_ID,
        parentTargetId: null,
        depth: 0,
        semanticKind: "surface",
        label: "Surface",
        summary: null,
        capabilities: capabilities(),
        actions: [],
      },
      {
        targetId: TARGET_A_ID,
        parentTargetId: SURFACE_ID,
        depth: 1,
        semanticKind: "block",
        label: "First target",
        summary: "Opening statement",
        capabilities: capabilities(["reveal"]),
        actions: [animateAction()],
      },
      {
        targetId: TARGET_B_ID,
        parentTargetId: SURFACE_ID,
        depth: 1,
        semanticKind: "block",
        label: "Second target",
        summary: null,
        capabilities: capabilities(["emphasize"]),
        actions: [],
      },
    ],
  };
}

function projectionForSurface(
  surfaceId: EmbeddedNodeId,
  durationMs: number,
): PresentationTimelineProjection {
  const current = projection(durationMs);
  return {
    ...current,
    surfaceId,
    rows: current.rows.map((row) => ({
      ...row,
      targetId: row.targetId === SURFACE_ID ? surfaceId : row.targetId,
      parentTargetId: row.parentTargetId === SURFACE_ID ? surfaceId : row.parentTargetId,
    })),
  };
}

function projectionWithoutSelectedAction(): PresentationTimelineProjection {
  const current = projection();
  return {
    ...current,
    orderedActionIds: [],
    rows: current.rows.map((row) => (row.targetId === TARGET_A_ID ? { ...row, actions: [] } : row)),
  };
}

function projectionWithoutSelectedTarget(): PresentationTimelineProjection {
  const current = projection();
  return {
    ...current,
    orderedActionIds: [],
    rows: current.rows.filter((row) => row.targetId !== TARGET_A_ID),
  };
}

function projectionWithSecondAction(): PresentationTimelineProjection {
  const base = projection();
  return {
    ...base,
    orderedActionIds: [ACTION_A_ID, ACTION_B_ID],
    rows: base.rows.map((row) =>
      row.targetId === TARGET_B_ID
        ? {
            ...row,
            actions: [
              {
                kind: "animate",
                id: ACTION_B_ID,
                targetId: TARGET_B_ID,
                isEnabled: true,
                atMs: 4_000,
                visual: {
                  kind: "emphasize",
                  durationMs: 1_000,
                  easing: { kind: "preset", preset: "linear" },
                  effect: "outline",
                },
              },
            ],
          }
        : row,
    ),
  };
}

function nestedProjection(): PresentationTimelineProjection {
  const current = projection();
  return {
    ...current,
    rows: current.rows.map((row) =>
      row.targetId === TARGET_B_ID ? { ...row, parentTargetId: TARGET_A_ID, depth: 2 } : row,
    ),
  };
}

function animateAction(): TimelineActionV1 {
  return {
    kind: "animate",
    id: ACTION_A_ID,
    targetId: TARGET_A_ID,
    isEnabled: true,
    atMs: 2_000,
    visual: {
      kind: "reveal",
      transition: {
        kind: "fade",
        durationMs: 1_000,
        easing: { kind: "preset", preset: "ease-out" },
      },
    },
  };
}

function capabilities(visualActionIds: readonly ("reveal" | "emphasize")[] = []) {
  return {
    visualActionIds,
    reconstructableCommandTypes: [],
    disabledReason: null,
  };
}

class FakeEditorNavigation {
  readonly showTargetCalls: readonly never[] = [];
  readonly selectedId: EmbeddedNodeId | null;

  constructor(selectedId: EmbeddedNodeId | null) {
    this.selectedId = selectedId;
  }
}

class RecordingTimelineNavigation implements PresentationTimelineEditorNavigation {
  readonly calls: Array<{
    readonly id: EmbeddedNodeId;
    readonly options: EditorNavigationOptions;
  }> = [];
  readonly #queued: Array<EditorNavigationResult | Promise<EditorNavigationResult>>;

  constructor(queued: readonly (EditorNavigationResult | Promise<EditorNavigationResult>)[] = []) {
    this.#queued = [...queued];
  }

  queue(result: EditorNavigationResult | Promise<EditorNavigationResult>): void {
    this.#queued.push(result);
  }

  readonly showTarget = async (
    id: EmbeddedNodeId,
    options: EditorNavigationOptions,
  ): Promise<EditorNavigationResult> => {
    this.calls.push({ id, options });
    const next = this.#queued.shift();
    if (next) return await next;
    return { kind: "reached", id };
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function seekTimelineByKeyboard() {
  fireEvent.keyDown(screen.getByRole("slider", { name: "Timeline playhead" }), {
    key: "ArrowRight",
  });
}

function previewSeekRefusal(): PresentationPreviewSeekResult {
  return Result.err({ reason: "preview-not-ready", operation: "seek", status: "idle" });
}

class FakePreviewPort implements AuthorPreviewTransport {
  readonly seekCalls: number[] = [];
  playCalls = 0;
  pauseCalls = 0;
  #snapshot: PresentationPreviewSnapshot = {
    status: "ready",
    surfaceId: SURFACE_ID,
    phase: "awaiting-start",
    currentTimeMs: 0,
    durationMs: 10_000,
  };
  readonly #listeners = new Set<() => void>();

  getSnapshot = () => this.#snapshot;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  play(surfaceId: EmbeddedNodeId): PresentationPreviewOperationResult {
    const mismatch = this.surfaceMismatch("play", surfaceId);
    if (mismatch) return mismatch;
    this.playCalls += 1;
    const snapshot = this.requireReady();
    this.publish({ ...snapshot, phase: "playing" });
    return Result.ok();
  }
  pause(surfaceId: EmbeddedNodeId) {
    const mismatch = this.surfaceMismatch("pause", surfaceId);
    if (mismatch) return mismatch;
    this.pauseCalls += 1;
    const snapshot = this.requireReady();
    this.publish({ ...snapshot, phase: "paused" });
    return Result.ok();
  }
  async seek(surfaceId: EmbeddedNodeId, timeMs: number): Promise<PresentationPreviewSeekResult> {
    const mismatch = this.surfaceMismatch("seek", surfaceId);
    if (mismatch) return mismatch;
    this.seekCalls.push(timeMs);
    const snapshot = this.requireReady();
    this.publish({ ...snapshot, currentTimeMs: timeMs, phase: "paused" });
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
  private surfaceMismatch(operation: "play" | "pause" | "seek", surfaceId: EmbeddedNodeId) {
    const snapshot = this.requireReady();
    return snapshot.surfaceId === surfaceId
      ? null
      : Result.err({
          reason: "preview-surface-mismatch" as const,
          operation,
          requestedSurfaceId: surfaceId,
          liveSurfaceId: snapshot.surfaceId,
        });
  }
}

class FailingPlayPort extends FakePreviewPort {
  override play(_surfaceId: EmbeddedNodeId): PresentationPreviewOperationResult {
    this.playCalls += 1;
    return Result.err({
      reason: "preview-not-ready" as const,
      operation: "play" as const,
      status: "idle" as const,
    });
  }
}

function nodeId(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}

function dataId(value: string): EmbeddedDataId {
  return EmbeddedDataIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}

function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected ${selector}.`);
  return element;
}

function setViewportMetrics(viewport: HTMLElement, width: number): void {
  Object.defineProperty(viewport, "clientWidth", { configurable: true, value: width });
  viewport.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      right: width,
      bottom: 36,
      left: 0,
      width,
      height: 36,
      toJSON: () => undefined,
    }) as DOMRect;
}
