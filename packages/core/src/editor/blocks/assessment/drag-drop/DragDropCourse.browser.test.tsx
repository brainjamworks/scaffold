// @vitest-environment happy-dom
import { EmbeddedDataIdSchema } from "@scaffold/contracts";
import { requirePresent } from "./require-present.test-helper";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser/context";
import type { AssessmentPort } from "@/host/ports";
import { RuntimeAssessmentControls } from "@/editor/blocks/assessment/shared/chrome/AssessmentControls";
import type { AssessmentRuntimeController } from "@/editor/assessment/shared/runtime/use-assessment-runtime";
import { useAssessmentRuntimeById } from "@/editor/assessment/shared/runtime/use-assessment-runtime";
import { pageAssessmentExperience } from "@/editor/assessment/shared/model/assessment-capability";
import { useAssessmentProblemFacade } from "@/runtime/assessment/runtime-facade";
import { TestInteractionDragEnvironment } from "@/editor/interactions/drag/testing/TestInteractionDragEnvironment";
import {
  assessmentProblemOutcome,
  createAssessmentRuntimeTestRoot,
  hasAssessmentRegistration,
  localAssessmentResponse,
} from "@/runtime/assessment/test-utils";
import type { AssessmentStoreApi } from "@/runtime/assessment/types";

import {
  dragDropResponseCodec,
  readDragDropResponse,
} from "@/editor/assessment/drag-drop/drag-drop-response-codec";
import type { DragDropCourseContent } from "@/editor/assessment/drag-drop/drag-drop-course-content";
import {
  DragDropCourseInteraction,
  DragDropInlineCourseWorkspace,
} from "@/editor/assessment/drag-drop/drag-drop-course-interaction";

function deferredMedia() {
  let resolve: (url: string) => void = () => {
    throw new Error("Media promise was not initialized.");
  };
  let reject: (error: Error) => void = () => {
    throw new Error("Media promise was not initialized.");
  };
  const promise = new Promise<string>((fulfill, fail) => {
    resolve = fulfill;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const assessmentTargetId = "target000001";
const problemId = `artifact:artifact-1/block:${assessmentTargetId}`;
const TEST_IMAGE_SRC =
  "data:image/gif;base64,R0lGODlhAgABAPAAAP///wAAACH5BAAAAAAALAAAAAACAAEAAAICBAoAOw==";

const content: DragDropCourseContent = {
  image: { mode: "managed", mediaId: "map-image", alt: "Map of Europe" },
  imageAspectRatio: 2,
  defaultMarkerVisual: { kind: "preset", preset: "dot" },
  markers: [
    {
      id: EmbeddedDataIdSchema.parse("marker000001"),
      label: "London",
      visual: { kind: "preset", preset: "pin" },
    },
    {
      id: EmbeddedDataIdSchema.parse("marker000002"),
      label: "Paris",
      visual: { kind: "preset", preset: "flag" },
    },
  ],
  accessibleLegend: "Place each city on the map.",
};
function responseCodecFor(courseContent: DragDropCourseContent) {
  const interaction = {
    kind: "spatial-placement" as const,
    markers: courseContent.markers.map(({ id, label }) => ({ id, label })),
  };
  return {
    interaction,
    codec: {
      ...dragDropResponseCodec,
      toContractResponse: (response: unknown) =>
        dragDropResponseCodec.toContractResponse(response, interaction),
      fromContractResponse: (
        response: Parameters<typeof dragDropResponseCodec.fromContractResponse>[0],
      ) => dragDropResponseCodec.fromContractResponse(response, interaction),
      hasResponse: (response: unknown) => dragDropResponseCodec.hasResponse(response, interaction),
    },
  };
}

class ResizeObserverStub implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const dragTestElements: HTMLElement[] = [];

beforeEach(() => vi.stubGlobal("ResizeObserver", ResizeObserverStub));
afterEach(() => {
  cleanup();
  while (dragTestElements.length > 0) dragTestElements.pop()?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function DragDropTargetRegistration({
  courseContent,
  feedbackMode,
  maxAttempts,
}: {
  courseContent: DragDropCourseContent;
  feedbackMode: "immediate" | "on_submit";
  maxAttempts: number | null;
}) {
  const registration = useMemo(() => {
    const { codec, interaction } = responseCodecFor(courseContent);
    return {
      authoredBlockId: assessmentTargetId,
      targetId: assessmentTargetId,
      interactionKind: "spatial-placement" as const,
      response: codec,
      config: {
        experience: pageAssessmentExperience,
        settings: {
          feedbackMode,
          isGraded: true,
          showAnswer: true,
          points: 1,
          maxAttempts,
        },
        hintsTotal: 0,
        learningEventDefinition: {
          interaction,
        },
      },
    };
  }, [courseContent, feedbackMode, maxAttempts]);
  useAssessmentProblemFacade(registration);
  return null;
}

function RemountableInteraction({ courseContent }: { courseContent: DragDropCourseContent }) {
  const [mounted, setMounted] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setMounted((value) => !value)}>
        Toggle interaction
      </button>
      {mounted ? (
        <DragDropCourseInteraction
          assessmentTargetId={assessmentTargetId}
          content={courseContent}
          presentation="inline"
        />
      ) : null}
    </>
  );
}

describe("DragDropCourseInteraction", () => {
  it("places with pointer and writes only on release", async () => {
    const consoleError = vi.spyOn(console, "error");
    let assessmentStore: AssessmentStoreApi | null = null;
    const rendered = renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    const london = screen.getByRole("button", { name: "Select London for placement" });
    const sourceRect = london
      .closest<HTMLElement>(".sc-course-drag-drop-source")
      ?.getBoundingClientRect();
    expect(sourceRect?.width).toBeGreaterThan(0);
    expect(sourceRect?.height).toBeGreaterThan(0);

    await startPointerDrag(london, "mouse");
    await movePointer({ x: 100, y: 150 }, "mouse");
    expect(localAssessmentResponse(assessmentStore, problemId)).toBeNull();
    finishPointerDrag({ x: 100, y: 150 }, "mouse");
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 25, y: 75 } },
      }),
    );
    rendered.unmount();
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain(
      "useInsertionEffect must not schedule updates",
    );
  });

  it("hands a lifted shelf marker to a canvas-owned spatial preview", async () => {
    renderCourse({});
    const surface = await readySurface();
    surface.getBoundingClientRect = () => rect({ left: 100, top: 100, width: 400, height: 200 });
    const london = screen.getByRole("button", { name: "Select London for placement" });
    const source = london.closest<HTMLElement>(".sc-course-drag-drop-source");
    if (!source) throw new Error("Expected London to have a Drag and Drop source wrapper.");
    source.getBoundingClientRect = () => rect({ left: 20, top: 20, width: 120, height: 44 });

    await startPointerDrag(london, "mouse");
    const liftedPreview = document.querySelector<HTMLElement>("[data-drag-drop-pointer-preview]");
    if (!liftedPreview) throw new Error("Expected the shelf marker to lift under the pointer.");
    const liftedRect = liftedPreview.getBoundingClientRect();
    expect(liftedRect.left + liftedRect.width / 2).toBeCloseTo(50, 0);
    expect(liftedRect.top + liftedRect.height / 2).toBeCloseTo(50, 0);
    expect(getComputedStyle(source).opacity).toBe("0");
    expect(document.querySelector("[data-interaction-drag-overlay]")).toBeNull();

    await movePointer({ x: 200, y: 150 }, "mouse");

    const preview = surface.querySelector<HTMLElement>("[data-drag-drop-canvas-preview]");
    if (!preview) throw new Error("Expected an active Drag and Drop canvas preview.");
    expect(preview.style.left).toBe("25%");
    expect(preview.style.top).toBe("25%");
    expect(document.querySelector("[data-drag-drop-pointer-preview]")).toBeNull();

    await movePointer({ x: 240, y: 190 }, "mouse");
    expect(preview.style.left).toBe("35%");
    expect(preview.style.top).toBe("45%");
    expect(preview.querySelector('[data-marker-preset="pin"] svg')).not.toBeNull();
    expect(preview.querySelector(".sc-course-drag-drop-marker__label")).toBeNull();
    const markerButton = preview.querySelector<HTMLButtonElement>(":scope > button");
    if (!markerButton) throw new Error("Expected the drag preview to use placed marker markup.");
    expect(getComputedStyle(markerButton).borderRadius).toBe("50%");

    fireEvent.pointerCancel(document, {
      clientX: 240,
      clientY: 190,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
    });
    await waitFor(() =>
      expect(document.querySelector("[data-drag-drop-active-preview]")).toBeNull(),
    );
  });

  it("places a marker at the scaled image edge with touch", async () => {
    let assessmentStore: AssessmentStoreApi | null = null;
    renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    const london = screen.getByRole("button", { name: "Select London for placement" });

    await startPointerDrag(london, "touch");
    await movePointer({ x: 400, y: 0 }, "touch");
    expect(localAssessmentResponse(assessmentStore, problemId)).toBeNull();
    finishPointerDrag({ x: 400, y: 0 }, "touch");

    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 100, y: 0 } },
      }),
    );
  });

  it("returns a placed marker by dragging it onto the marker bar", async () => {
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    renderCourse({
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    await act(async () => {
      expect(currentRuntime()?.interaction.setPlacement("marker000001", { x: 25, y: 75 })).toEqual({
        status: "updated",
      });
    });
    const placedLondon = await screen.findByRole("button", {
      name: /Placed London, 1 of 1\. Drag to reposition/,
    });
    const markerBar = screen.getByRole("complementary", { name: "Markers" });
    markerBar.getBoundingClientRect = () => rect({ left: 600, top: 100, width: 160, height: 280 });

    await startPointerDrag(placedLondon, "mouse");
    await movePointer({ x: 680, y: 200 }, "mouse");

    expect(markerBar).toHaveAttribute("data-drag-drop-return-state", "active");
    const returnTarget = within(markerBar).getByText("Drop to return");
    expect(returnTarget).toBeVisible();
    expect(surface.querySelector("[data-drag-drop-canvas-preview]")).toBeNull();
    const pointerPreview = document.querySelector<HTMLElement>("[data-drag-drop-pointer-preview]");
    expect(pointerPreview).not.toBeNull();
    expect(pointerPreview?.querySelector(".sc-course-drag-drop-marker__label")).toBeNull();

    await movePointer({ x: 200, y: 100 }, "mouse");
    expect(markerBar).toHaveAttribute("data-drag-drop-return-state", "available");
    finishPointerDrag({ x: 680, y: 200 }, "mouse");
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({ placements: {} }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("London returned to markers");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Select London for placement" })).toHaveFocus(),
    );
  });

  it("returns a placed marker from the keyboard without painting redundant removal controls", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    renderCourse({
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    await readySurface();
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    await act(async () => {
      expect(currentRuntime()?.interaction.setPlacement("marker000001", { x: 25, y: 75 })).toEqual({
        status: "updated",
      });
    });
    const placedLondon = await screen.findByRole("button", {
      name: /Placed London, 1 of 1\. Drag to reposition/,
    });

    await user.click(placedLondon);

    expect(screen.queryByRole("button", { name: /Remove London from the image/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Return London to markers" })).toBeNull();

    await user.keyboard("{Backspace}");
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({ placements: {} }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Select London for placement" })).toHaveFocus(),
    );
  });

  it.each([
    { terminal: "outside" as const, pointerId: 3 },
    { terminal: "escape" as const, pointerId: 4 },
    { terminal: "pointer cancellation" as const, pointerId: 5 },
  ])(
    "retains the prior point when repositioning ends with $terminal",
    async ({ pointerId, terminal }) => {
      let assessmentStore: AssessmentStoreApi | null = null;
      const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
        runtime: null,
      };
      renderCourse({
        onRuntime: (value) => {
          captured.runtime = value;
        },
        onStore: (store) => {
          assessmentStore = store;
        },
      });
      const surface = await readySurface();
      surface.getBoundingClientRect = imageRect;
      await waitFor(() => expect(captured.runtime).not.toBeNull());
      const currentRuntime = () => captured.runtime;
      await act(async () => {
        expect(
          currentRuntime()?.interaction.setPlacement("marker000001", { x: 25, y: 75 }),
        ).toEqual({
          status: "updated",
        });
      });
      const placedLondon = await screen.findByRole("button", {
        name: /Placed London, 1 of 1\. Drag to reposition/,
      });

      await startPointerDrag(placedLondon, "mouse", pointerId);
      const placedSource = placedLondon.closest<HTMLElement>(".sc-course-drag-drop-marker");
      if (!placedSource) throw new Error("Expected the placed marker source wrapper.");
      expect(getComputedStyle(placedSource).opacity).toBe("0");
      if (terminal === "outside") {
        await movePointer({ x: 700, y: 500 }, "mouse", pointerId);
        finishPointerDrag({ x: 700, y: 500 }, "mouse", pointerId);
      } else if (terminal === "escape") {
        fireEvent.keyDown(document, { code: "Escape", key: "Escape" });
      } else {
        fireEvent.pointerCancel(document, {
          clientX: 50,
          clientY: 50,
          isPrimary: true,
          pointerId,
          pointerType: "mouse",
        });
      }

      await waitFor(() =>
        expect(document.querySelector("[data-drag-drop-active-preview]")).toBeNull(),
      );
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 25, y: 75 } },
      });
      expect(placedLondon).toHaveFocus();
    },
  );

  it("cancels an active reposition when submission locks the attempt", async () => {
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const assessment: AssessmentPort = {
      type: "runtime",
      submit: async (request) =>
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: request.response },
        ),
    };
    renderCourse({
      assessment,
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    await act(async () => {
      currentRuntime()?.response.setValue({
        placements: {
          marker000001: { x: 25, y: 75 },
          marker000002: { x: 75, y: 25 },
        },
      });
    });
    const placedLondon = await screen.findByRole("button", {
      name: /Placed London, 1 of 2\. Drag to reposition/,
    });
    await startPointerDrag(placedLondon, "mouse");

    await act(async () => {
      await currentRuntime()?.actions.submit();
    });

    await waitFor(() => expect(currentRuntime()?.problem?.interactionLocked).toBe(true));
    await waitFor(() =>
      expect(document.querySelector("[data-drag-drop-active-preview]")).toBeNull(),
    );
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
      placements: {
        marker000001: { x: 25, y: 75 },
        marker000002: { x: 75, y: 25 },
      },
    });
    expect(placedLondon).toBeEnabled();
  });

  it("cancels keyboard repositioning once when submission locks the attempt", async () => {
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const assessment: AssessmentPort = {
      type: "runtime",
      submit: async (request) =>
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: request.response },
        ),
    };
    renderCourse({
      assessment,
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    await readySurface();
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    await act(async () => {
      currentRuntime()?.response.setValue({
        placements: {
          marker000001: { x: 25, y: 75 },
          marker000002: { x: 75, y: 25 },
        },
      });
    });
    const placedLondon = await screen.findByRole("button", {
      name: /Placed London, 1 of 2\. Drag to reposition/,
    });
    placedLondon.focus();
    fireEvent.keyDown(placedLondon, { code: "Enter", key: "Enter" });
    const cursor = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    fireEvent.keyDown(cursor, { code: "ArrowRight", key: "ArrowRight" });
    const before = localAssessmentResponse(assessmentStore, problemId);

    await act(async () => {
      await currentRuntime()?.actions.submit();
    });

    await waitFor(() => expect(currentRuntime()?.problem?.interactionLocked).toBe(true));
    await waitFor(() =>
      expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull(),
    );
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual(before);
    const inspectLondon = screen.getByRole("button", {
      name: "Placed London, 1 of 2. Review position",
    });
    expect(inspectLondon).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(inspectLondon).toHaveFocus());
  });

  it("keeps twelve dense, duplicate-labelled and overlapping markers reachable in authored order", async () => {
    const denseContent: DragDropCourseContent = {
      ...content,
      markers: Array.from({ length: 12 }, (_, index) => ({
        id: EmbeddedDataIdSchema.parse(`marker${String(index + 1).padStart(6, "0")}`),
        label:
          index < 2
            ? "Station"
            : index === 11
              ? "A very long marker label that must remain inside the image edge"
              : `Marker ${index + 1}`,
        visual: { kind: "preset" as const, preset: "dot" as const },
      })),
    };
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const user = userEvent.setup();
    renderCourse({
      courseContent: denseContent,
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    await act(async () => {
      currentRuntime()?.response.setValue({
        placements: Object.fromEntries(
          denseContent.markers.map((marker, index) => [
            marker.id,
            index < 3
              ? { x: 50, y: 50 }
              : index === 11
                ? { x: 100, y: 100 }
                : { x: index * 8, y: 0 },
          ]),
        ),
      });
    });
    await waitFor(() => expect(currentRuntime()?.response.hasValue).toBe(true));

    // The shelf wraps instead of scrolling behind a hint; Reset stays reachable.
    const reset = screen.getByRole("button", { name: "Reset" });
    expect(reset).toBeVisible();
    expect(reset).toBeEnabled();
    const firstStation = screen.getByRole("button", {
      name: "Placed Station, 1 of 12. Drag to reposition",
    });
    expect(firstStation).toBeVisible();
    expect(firstStation.parentElement).toHaveTextContent("Station");
    expect(
      screen.getByRole("button", {
        name: "Placed Station, 2 of 12. Drag to reposition",
      }),
    ).toBeVisible();

    const overlap = screen.getByRole("button", {
      name: /Placed Station, 1 of 12\. Drag to reposition/,
    });
    await user.click(overlap);
    await user.click(overlap);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Station selected, 2 of 3 overlapping markers",
    );

    const markerThree = screen.getByRole("button", {
      name: "Placed Marker 3, 3 of 12. Drag to reposition",
    });
    await user.click(markerThree);
    expect(markerThree).toHaveAttribute("aria-pressed", "true");
    expect(getComputedStyle(markerThree).minWidth).toBe("44px");
    expect(getComputedStyle(markerThree).outlineStyle).toBe("none");
    const markerThreeVisual = markerThree.querySelector<HTMLElement>(
      '.sc-course-drag-drop-marker__visual[data-marker-preset="dot"]',
    );
    expect(markerThreeVisual).not.toBeNull();
    expect(getComputedStyle(requirePresent(markerThreeVisual)).width).toBe("12px");

    const edgeMarker = screen.getByRole("button", {
      name: /Placed A very long marker label.*12 of 12\. Drag to reposition/,
    }).parentElement;
    expect(edgeMarker).toHaveAttribute("data-edge-x", "right");
    expect(edgeMarker).toHaveAttribute("data-edge-y", "bottom");
    expect(edgeMarker?.getAttribute("style")).toContain("left: 100%");
    expect(edgeMarker?.getAttribute("style")).toContain("top: 100%");
    surface.getBoundingClientRect = () => rect({ left: 10, top: 20, width: 200, height: 100 });
    expect(edgeMarker?.getAttribute("style")).toContain("left: 100%");
    expect(edgeMarker?.getAttribute("style")).toContain("top: 100%");

    expect(screen.queryByRole("button", { name: "Return Marker 3 to markers" })).toBeNull();
    await user.keyboard("{Backspace}");
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)?.placements).not.toHaveProperty(
        "marker000003",
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Select Marker 3 for placement",
        }),
      ).toHaveFocus(),
    );
  });

  it("keeps the image surface visually inert while markers are dragged", async () => {
    renderCourse({});
    const surface = await readySurface();
    const stage = surface.closest<HTMLElement>(".sc-course-drag-drop-stage");
    const image = surface.querySelector<HTMLImageElement>("img");
    expect(stage).not.toBeNull();
    expect(image).not.toBeNull();

    requirePresent(stage).setAttribute("data-drag-active", "");
    expect(getComputedStyle(surface).outlineStyle).toBe("none");
    expect(getComputedStyle(surface).userSelect).toBe("none");
    expect(getComputedStyle(requirePresent(image)).pointerEvents).toBe("none");
  });

  it("keeps tray actions reachable while a dense tray scrolls in inline and expanded layouts", async ({
    onTestFinished,
  }) => {
    const { innerWidth, innerHeight } = window;
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    // The narrow layout caps the inline tray height independently of the image.
    await page.viewport(560, 480);

    const denseContent: DragDropCourseContent = {
      ...content,
      markers: Array.from({ length: 12 }, (_, index) => ({
        id: EmbeddedDataIdSchema.parse(`marker${String(index + 1).padStart(6, "0")}`),
        label: `Marker ${index + 1}`,
        visual: { kind: "preset" as const, preset: "dot" as const },
      })),
    };
    const user = userEvent.setup();
    renderCourse({ courseContent: denseContent });
    const surface = await readySurface();

    const trays = screen.getAllByLabelText("Markers");
    expect(trays).toHaveLength(1);
    const tray = requirePresent(trays[0]);
    // Actions stay in normal flow after the independently scrollable marker
    // list so Reset/Expand remain reachable with a dense rail.
    const actions = tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__actions");
    expect(actions).not.toBeNull();
    expect(getComputedStyle(requirePresent(actions)).position).not.toBe("sticky");
    const endAlignedFlexbox = document.createElement("div");
    endAlignedFlexbox.style.display = "flex";
    endAlignedFlexbox.style.justifyContent = "flex-end";
    tray.append(endAlignedFlexbox);
    try {
      expect(getComputedStyle(requirePresent(actions)).justifyContent).toBe(
        getComputedStyle(endAlignedFlexbox).justifyContent,
      );
    } finally {
      endAlignedFlexbox.remove();
    }
    expect(tray.lastElementChild).toBe(actions);
    expectResetAtTrayEnd(tray, requirePresent(actions));
    const header = tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__header");
    expect(header).not.toBeNull();
    expect(within(requirePresent(header)).getByText("0 / 12")).toBeVisible();

    const inlineLayout = document.querySelector<HTMLElement>(
      '[data-drag-drop-presentation="inline"] .sc-course-drag-drop-interaction__layout',
    );
    expect(inlineLayout).not.toBeNull();
    expect(getComputedStyle(requirePresent(inlineLayout)).display).toBe("grid");
    expect(getComputedStyle(requirePresent(inlineLayout)).gridTemplateAreas).toContain("markers");
    expect(getComputedStyle(requirePresent(inlineLayout)).gridTemplateAreas).toContain("canvas");
    expect(getComputedStyle(requirePresent(inlineLayout)).columnGap).toBe("0px");
    const inlineUnplaced = tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__unplaced");
    expect(inlineUnplaced).not.toBeNull();
    expect(getComputedStyle(requirePresent(inlineUnplaced)).flexDirection).toBe("column");
    expect(getComputedStyle(requirePresent(inlineUnplaced)).overflowY).toBe("auto");

    await user.click(within(tray).getByRole("button", { name: "Select Marker 1 for placement" }));
    const image = surface.getBoundingClientRect();
    fireEvent.click(surface, {
      clientX: image.x + image.width / 2,
      clientY: image.y + image.height / 2,
    });
    await waitFor(() => expect(within(requirePresent(header)).getByText("1 / 12")).toBeVisible());

    const inlineReset = within(requirePresent(actions)).getByRole("button", { name: "Reset" });
    const expand = screen.getByRole("button", { name: "Answer in expanded workspace" });
    await scrollMarkerList(tray, requirePresent(inlineUnplaced), [inlineReset, expand]);
    await page.getByRole("button", { name: "Answer in expanded workspace" }).click();
    const expandedTray = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-drag-drop-presentation="expanded"] .sc-course-drag-drop-tray',
      );
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    const expandedActions = expandedTray.querySelector<HTMLElement>(
      ".sc-course-drag-drop-tray__actions",
    );
    expect(expandedActions).not.toBeNull();
    expect(
      within(requirePresent(expandedActions)).getByRole("button", { name: "Reset" }),
    ).toBeVisible();
    expectResetAtTrayEnd(expandedTray, requirePresent(expandedActions));

    const expanded = requirePresent(
      expandedTray.closest<HTMLElement>('[data-drag-drop-presentation="expanded"]'),
    );
    await readySurface(expanded);
    const expandedList = requirePresent(
      expandedTray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__unplaced"),
    );
    const reset = within(requirePresent(expandedActions)).getByRole("button", { name: "Reset" });
    await waitFor(() => expect(reset).toBeEnabled());
    expect(within(expandedTray).getByText("1 / 12")).toBeVisible();
    expect(within(expanded).getByRole("button", { name: /^Placed Marker 1,/ })).toBeVisible();
    await scrollMarkerList(expandedTray, expandedList, [reset]);
    await page.elementLocator(reset).click();
    await waitFor(() => {
      expect(within(expandedTray).getByText("0 / 12")).toBeVisible();
      expect(
        within(expandedTray).getByRole("button", { name: "Select Marker 1 for placement" }),
      ).toBeEnabled();
      expect(within(expanded).queryByRole("button", { name: /^Placed Marker 1,/ })).toBeNull();
    });
  });

  it("uses shared submission, retry retention, feedback, exhausted and mutually exclusive answer views", async () => {
    const user = userEvent.setup();
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const assessment: AssessmentPort = {
      type: "runtime",
      submit: async (request) =>
        assessmentProblemOutcome(
          {
            isCorrect: false,
            score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
            feedback: null,
            items: {
              marker000001: { correct: true, expected: true, given: true },
              marker000002: { correct: false, expected: true, given: true },
            },
          },
          { attemptNumber: request.expectedAttemptNumber + 1, response: request.response },
        ),
      revealAnswer: async () => ({
        answerKey: {
          kind: "spatial-placement",
          gradingMode: "partial-credit",
          imageAspectRatio: 2,
          correctPlacements: [
            {
              markerId: "marker000001",
              geometry: { kind: "circle", centerX: 10, centerY: 20, radius: 8 },
            },
            {
              markerId: "marker000002",
              geometry: { kind: "circle", centerX: 90, centerY: 80, radius: 8 },
            },
          ],
          feedbackByMarkerId: {},
        },
      }),
    };
    renderCourse({
      assessment,
      maxAttempts: 2,
      onRuntime: (value) => {
        captured.runtime = value;
      },
    });
    await readySurface();
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;
    expect(currentRuntime()?.response.hasValue).toBe(false);
    await act(async () => {
      currentRuntime()?.response.setValue({
        placements: {
          marker000001: { x: 25, y: 30 },
          marker000002: { x: 75, y: 70 },
        },
      });
    });
    await waitFor(() => expect(currentRuntime()?.response.hasValue).toBe(true));

    await act(async () => {
      await currentRuntime()?.actions.submit();
    });
    await waitFor(() => expect(currentRuntime()?.problem?.state.submitted).toBe(true));
    expect(currentRuntime()?.problem?.state.attemptNumber).toBe(1);
    expect(currentRuntime()?.problem?.canRetry).toBe(true);
    expect(document.querySelectorAll('[data-course-state="correct"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-course-state="incorrect"]')).toHaveLength(1);
    const inspectLondon = screen.getByRole("button", {
      name: "Placed London, 1 of 2. Review position",
    });
    expect(inspectLondon).toBeEnabled();
    const submittedResponse = currentRuntime()?.interaction.placements;
    inspectLondon.focus();
    fireEvent.keyDown(inspectLondon, { code: "Enter", key: "Enter" });
    expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull();
    expect(currentRuntime()?.interaction.placements).toEqual(submittedResponse);
    const inspectParis = screen.getByRole("button", {
      name: "Placed Paris, 2 of 2. Review position",
    });
    await user.click(inspectParis);
    expect(inspectParis).toHaveAttribute("aria-pressed", "true");
    expect(currentRuntime()?.interaction.placements).toEqual(submittedResponse);

    await act(async () => {
      currentRuntime()?.problem?.reset();
    });
    await waitFor(() => expect(currentRuntime()?.problem?.state.submitted).toBe(false));
    expect(currentRuntime()?.interaction.placements).toEqual({
      marker000001: { x: 25, y: 30 },
      marker000002: { x: 75, y: 70 },
    });

    await act(async () => {
      await currentRuntime()?.actions.submit();
    });
    await waitFor(() => expect(currentRuntime()?.problem?.exhausted).toBe(true));
    expect(currentRuntime()?.problem?.canRetry).toBe(false);
    await act(async () => {
      await currentRuntime()?.problem?.toggleAnswerView();
    });
    await waitFor(() =>
      expect(document.querySelector("[data-assessment-answer-view='correct']")).not.toBeNull(),
    );
    const correctLondon = screen.getByRole("button", {
      name: /Placed London, 1 of 2\. Review position/,
    }).parentElement;
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Placed London, 1 of 2. Review position" }),
      {
        code: "Space",
        key: " ",
      },
    );
    expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull();
    expect(correctLondon?.getAttribute("style")).toContain("left: 10%");
    expect(correctLondon?.getAttribute("style")).toContain("top: 20%");
    expect(document.querySelectorAll(".sc-course-drag-drop-marker")).toHaveLength(2);
    // Correct-answer mode is exclusive: it replaces the learner's positions
    // with the answer positions instead of overlaying tolerances, origins or
    // connectors from the submitted response.
    expect(document.querySelector(".sc-course-drag-drop-reveal")).toBeNull();
    expect(
      getComputedStyle(requirePresent(requirePresent(correctLondon).querySelector("button")))
        .borderStyle,
    ).not.toBe("double");

    await act(async () => {
      await currentRuntime()?.problem?.toggleAnswerView();
    });
    await waitFor(() =>
      expect(document.querySelector("[data-assessment-answer-view='submitted']")).not.toBeNull(),
    );
    const learnerLondon = screen.getByRole("button", {
      name: /Placed London, 1 of 2\. Review position/,
    }).parentElement;
    expect(learnerLondon?.getAttribute("style")).toContain("left: 25%");
    expect(learnerLondon?.getAttribute("style")).toContain("top: 30%");
    expect(document.querySelectorAll(".sc-course-drag-drop-marker")).toHaveLength(2);
    expect(document.querySelector(".sc-course-drag-drop-reveal")).toBeNull();
  });

  it("checks immediate feedback once the whole marker response is complete", async () => {
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const result = {
      isCorrect: false,
      score: { scaled: 0.5, raw: 1, min: 0, max: 2 },
      feedback: null,
      items: {
        marker000001: { correct: true, expected: true, given: true },
        marker000002: { correct: false, expected: true, given: true },
      },
    } as const;
    const check = vi.fn<NonNullable<AssessmentPort["check"]>>(async (request) =>
      assessmentProblemOutcome(result, {
        attemptNumber: request.expectedAttemptNumber + 1,
        checkResult: result,
        response: request.response,
        submitted: false,
        submissionResult: null,
      }),
    );
    renderCourse({
      assessment: {
        type: "runtime",
        check,
        submit: async (request) => assessmentProblemOutcome(result, { response: request.response }),
      },
      feedbackMode: "immediate",
      onRuntime: (value) => {
        captured.runtime = value;
      },
    });
    await readySurface();
    await waitFor(() => expect(captured.runtime).not.toBeNull());
    const currentRuntime = () => captured.runtime;

    expect(currentRuntime()?.interaction.setPlacement("marker000001", { x: 25, y: 30 })).toEqual({
      status: "updated",
    });
    await waitFor(() =>
      expect(currentRuntime()?.interaction.placements).toEqual({
        marker000001: { x: 25, y: 30 },
      }),
    );
    expect(check).not.toHaveBeenCalled();
    expect(currentRuntime()?.interaction.setPlacement("marker000002", { x: 75, y: 70 })).toEqual({
      status: "updated",
    });

    await waitFor(() => expect(check).toHaveBeenCalledOnce());
    await waitFor(() => expect(currentRuntime()?.problem?.feedbackResult).toEqual(result));
    expect(document.querySelectorAll('[data-course-state="correct"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-course-state="incorrect"]')).toHaveLength(1);
    expect(currentRuntime()?.problem?.state.submitted).toBe(false);
  });

  it("selects, places, replaces and resets markers through one runtime response", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
    });

    await waitFor(() => expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true));
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;

    const london = screen.getByRole("button", { name: "Select London for placement" });
    await user.click(london);
    expect(london).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("London selected");
    const paris = screen.getByRole("button", { name: "Select Paris for placement" });
    await user.click(paris);
    expect(london).toHaveAttribute("aria-pressed", "false");
    expect(paris).toHaveAttribute("aria-pressed", "true");
    await user.click(london);
    fireEvent.click(surface, { clientX: 100, clientY: 150 });
    await waitFor(() => {
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 25, y: 75 } },
      });
    });

    await user.click(
      screen.getByRole("button", { name: "Placed London, 1 of 1. Drag to reposition" }),
    );
    fireEvent.click(surface, { clientX: 200, clientY: 100 });
    await waitFor(() => {
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 50, y: 50 } },
      });
    });

    await user.click(screen.getByRole("button", { name: "Select Paris for placement" }));
    fireEvent.click(surface, { clientX: 300, clientY: 50 });
    await waitFor(() => {
      const response = localAssessmentResponse(assessmentStore, problemId);
      expect(response).toEqual({
        placements: {
          marker000001: { x: 50, y: 50 },
          marker000002: { x: 75, y: 25 },
        },
      });
      expect(Object.keys(readDragDropResponse(response).placements)).toEqual([
        "marker000001",
        "marker000002",
      ]);
    });
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2 markers placed");
    expect(document.querySelector("[data-drag-drop-response-ready='true']")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({ placements: {} });
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Select London for placement" })).toHaveFocus(),
    );
  });

  it("places, repositions and cancels by keyboard without writing during positioning", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    await readySurface();

    const london = screen.getByRole("button", { name: "Select London for placement" });
    london.focus();
    fireEvent.keyDown(london, { code: "Enter", key: "Enter" });
    const cursor = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    expect(cursor).toHaveFocus();
    expect(cursor.style.getPropertyValue("--sc-drag-drop-keyboard-cursor-x")).toBe("50%");
    expect(cursor.style.getPropertyValue("--sc-drag-drop-keyboard-cursor-y")).toBe("50%");
    expect(localAssessmentResponse(assessmentStore, problemId)).toBeNull();

    fireEvent.keyDown(cursor, { code: "ArrowRight", key: "ArrowRight" });
    fireEvent.keyDown(cursor, { code: "ArrowDown", key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(cursor, { altKey: true, code: "ArrowLeft", key: "ArrowLeft" });
    expect(screen.getByRole("status")).toHaveTextContent("keyboard positioning started");
    fireEvent.keyUp(cursor, { altKey: true, code: "ArrowLeft", key: "ArrowLeft" });
    expect(cursor.style.getPropertyValue("--sc-drag-drop-keyboard-cursor-x")).toBe("54%");
    expect(cursor.style.getPropertyValue("--sc-drag-drop-keyboard-cursor-y")).toBe("60%");
    expect(screen.getByRole("status")).toHaveTextContent(
      "London cursor at approximately 54% horizontal, 60% vertical",
    );
    expect(localAssessmentResponse(assessmentStore, problemId)).toBeNull();

    fireEvent.keyDown(cursor, { code: "Space", key: " " });
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 54, y: 60 } },
      }),
    );
    const placedLondon = await screen.findByRole("button", {
      name: /Placed London, 1 of 1\. Drag to reposition/,
    });
    await waitFor(() => expect(placedLondon).toHaveFocus());

    fireEvent.keyDown(placedLondon, { code: "Enter", key: "Enter" });
    const repositionCursor = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    expect(repositionCursor.style.getPropertyValue("--sc-drag-drop-keyboard-cursor-x")).toBe("54%");
    fireEvent.keyDown(repositionCursor, { code: "ArrowUp", key: "ArrowUp", shiftKey: true });
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
      placements: { marker000001: { x: 54, y: 60 } },
    });
    fireEvent.keyDown(repositionCursor, { code: "Escape", key: "Escape" });

    await waitFor(() =>
      expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull(),
    );
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
      placements: { marker000001: { x: 54, y: 60 } },
    });
    expect(screen.getByRole("status")).toHaveTextContent("London positioning cancelled");
    await waitFor(() => expect(placedLondon).toHaveFocus());

    placedLondon.focus();
    fireEvent.keyDown(placedLondon, { code: "Delete", key: "Delete" });
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({ placements: {} }),
    );
    const returnedLondon = screen.getByRole("button", { name: "Select London for placement" });
    await waitFor(() => expect(returnedLondon).toHaveFocus());
    fireEvent.keyDown(returnedLondon, { code: "Space", key: " " });
    const replacementCursor = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    fireEvent.keyDown(replacementCursor, { code: "Enter", key: "Enter" });
    const reset = await screen.findByRole("button", { name: "Reset" });
    reset.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({ placements: {} }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Select London for placement" })).toHaveFocus(),
    );
  });

  it("keeps the keyboard cursor and its focus ring inside the image at a corner", async () => {
    renderCourse({});
    const surface = await readySurface();
    surface.style.width = "400px";
    surface.style.height = "200px";
    const london = screen.getByRole("button", { name: "Select London for placement" });
    london.focus();
    fireEvent.keyDown(london, { code: "Enter", key: "Enter" });
    const cursor = await waitFor(() => {
      const element = document.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    cursor.style.transition = "none";
    for (let index = 0; index < 5; index += 1) {
      fireEvent.keyDown(cursor, { code: "ArrowLeft", key: "ArrowLeft", shiftKey: true });
      fireEvent.keyDown(cursor, { code: "ArrowUp", key: "ArrowUp", shiftKey: true });
    }
    await waitFor(() =>
      expect(cursor).toHaveAccessibleName(
        "Position London at approximately 0% horizontal, 0% vertical",
      ),
    );
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const surfaceRect = surface.getBoundingClientRect();
    const cursorRect = cursor.getBoundingClientRect();
    expect(surfaceRect.width).toBeGreaterThanOrEqual(400);
    expect(cursorRect.width).toBeGreaterThanOrEqual(48);
    expect(cursorRect.left - surfaceRect.left).toBeGreaterThanOrEqual(6);
    expect(cursorRect.top - surfaceRect.top).toBeGreaterThanOrEqual(6);
    expect(surfaceRect.right - cursorRect.right).toBeGreaterThanOrEqual(0);
    expect(surfaceRect.bottom - cursorRect.bottom).toBeGreaterThanOrEqual(0);
  });

  it("completes and submits through the shared assessment control using only the keyboard", async () => {
    const user = userEvent.setup();
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const assessment: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async (request) =>
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: request.response },
        ),
      ),
    };
    renderCourse({
      assessment,
      courseContent: { ...content, markers: [requirePresent(content.markers[0])] },
      onRuntime: (value) => {
        captured.runtime = value;
      },
      submissionControls: true,
    });
    await readySurface();
    await waitFor(() => expect(captured.runtime).not.toBeNull());

    const london = screen.getByRole("button", { name: "Select London for placement" });
    london.focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).not.toBeNull(),
    );
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Placed London, 1 of 1. Drag to reposition" }),
      ).toHaveFocus(),
    );
    const submit = await screen.findByRole("button", { name: "Submit" });
    await waitFor(() => expect(submit).toBeEnabled());
    submit.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(captured.runtime?.problem?.state.submitted).toBe(true));
    expect(assessment.submit).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull();
  });

  it("cancels an armed select-then-place operation with Escape", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
    });
    await readySurface();

    const london = screen.getByRole("button", { name: "Select London for placement" });
    await user.click(london);
    expect(london).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(london, { key: "Escape", code: "Escape" });

    expect(london).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("status")).toHaveTextContent("London selection cancelled");
    expect(localAssessmentResponse(assessmentStore, problemId)).toBeNull();
  });

  it("hydrates after presenter remount, retains locks and exposes no private answer data", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    const captured: { runtime: AssessmentRuntimeController<"spatial-placement"> | null } = {
      runtime: null,
    };
    const assessment: AssessmentPort = {
      type: "runtime",
      submit: async (request) =>
        assessmentProblemOutcome(
          { isCorrect: false, score: { scaled: 0 }, feedback: null, items: {} },
          { response: request.response },
        ),
    };
    renderCourse({
      assessment,
      onRuntime: (value) => {
        captured.runtime = value;
      },
      onStore: (store) => {
        assessmentStore = store;
      },
      remountable: true,
    });
    const currentRuntime = () => captured.runtime;
    await waitFor(() => expect(currentRuntime()).not.toBeNull());
    const surface = await readySurface();
    surface.getBoundingClientRect = imageRect;
    await user.click(screen.getByRole("button", { name: "Select London for placement" }));
    fireEvent.click(surface, { clientX: 100, clientY: 100 });
    await waitFor(() => {
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 25, y: 50 } },
      });
    });

    await user.click(screen.getByRole("button", { name: "Toggle interaction" }));
    expect(screen.queryByLabelText("Drag and Drop response")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Toggle interaction" }));
    await readySurface();
    expect(
      screen.getByRole("button", { name: "Placed London, 1 of 1. Drag to reposition" }),
    ).toBeTruthy();
    expect(currentRuntime()?.interaction.setPlacement("marker000002", { x: 75, y: 25 })).toEqual({
      status: "updated",
    });
    await waitFor(() => expect(currentRuntime()?.response.hasValue).toBe(true));

    await currentRuntime()?.actions.submit();
    await waitFor(() => expect(currentRuntime()?.problem?.interactionLocked).toBe(true));
    const before = localAssessmentResponse(assessmentStore, problemId);
    expect(currentRuntime()?.interaction.setPlacement("marker000001", { x: 80, y: 80 })).toEqual({
      status: "attempt-locked",
    });
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual(before);
    expect(document.body.innerHTML).not.toContain("correctPlacements");
    expect(document.body.innerHTML).not.toContain("centerX");
    expect(document.body.innerHTML).not.toContain("feedbackByMarkerId");
  });

  it("keeps placement controls unavailable when a resolved image cannot load", async () => {
    const user = userEvent.setup();
    const resolveMedia = vi
      .fn<(mediaId: string) => Promise<string>>()
      .mockResolvedValueOnce("data:image/png;base64,broken")
      .mockResolvedValue(TEST_IMAGE_SRC);
    renderCourse({
      resolveMedia,
    });

    await waitFor(() => {
      expect(document.querySelector("[data-spatial-image-surface]")).toHaveAttribute(
        "data-spatial-image-surface-state",
        "unavailable",
      );
    });
    expect(screen.getByRole("alert")).toHaveTextContent("background image is unavailable");
    expect(screen.getByRole("button", { name: "Select London for placement" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Retry image" }));
    await readySurface();
    expect(screen.getByRole("button", { name: "Select London for placement" })).toBeEnabled();
    expect(resolveMedia).toHaveBeenCalledTimes(2);
  });

  it("ignores superseded image and icon resolutions and cancels a drag across a port switch", async () => {
    const oldImage = deferredMedia();
    const oldIcon = deferredMedia();
    const nextImage = deferredMedia();
    const nextIcon = deferredMedia();
    const lastImage = deferredMedia();
    const customContent: DragDropCourseContent = {
      ...content,
      markers: [
        {
          ...requirePresent(content.markers[0]),
          visual: { kind: "custom", source: { mode: "managed", mediaId: "city-icon" } },
        },
        requirePresent(content.markers[1]),
      ],
    };
    const firstPort = vi.fn<(mediaId: string) => Promise<string>>((id) =>
      id === "city-icon" ? oldIcon.promise : oldImage.promise,
    );
    const nextPort = vi.fn<(mediaId: string) => Promise<string>>((id) =>
      id === "city-icon" ? nextIcon.promise : nextImage.promise,
    );
    let store: AssessmentStoreApi | null = null;
    const { rerenderCourse } = renderCourse({
      courseContent: customContent,
      resolveMedia: firstPort,
      onStore: (value) => {
        store = value;
      },
    });
    expect(firstPort).toHaveBeenCalledWith("map-image");
    expect(firstPort).toHaveBeenCalledWith("city-icon");

    rerenderCourse(customContent, nextPort);
    expect(nextPort).toHaveBeenCalledWith("map-image");
    expect(nextPort).toHaveBeenCalledWith("city-icon");
    await act(async () => {
      oldImage.reject(new Error("Superseded image"));
      oldIcon.resolve(TEST_IMAGE_SRC);
    });
    expect(screen.getByText("Loading image…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Select London for placement" })).toBeDisabled();
    expect(document.querySelector("[data-custom-icon-fallback]")).not.toBeNull();

    await act(async () => {
      nextImage.resolve(TEST_IMAGE_SRC);
      nextIcon.resolve(TEST_IMAGE_SRC);
    });
    const firstSurface = await readySurface();
    firstSurface.getBoundingClientRect = imageRect;
    const marker = screen.getByRole("button", { name: "Select London for placement" });
    expect(marker.querySelector("img")).toHaveAttribute("src", TEST_IMAGE_SRC);
    await startPointerDrag(marker, "mouse");
    const before = localAssessmentResponse(store, problemId);

    rerenderCourse(customContent, (id) =>
      id === "city-icon" ? nextIcon.promise : lastImage.promise,
    );
    expect(screen.getByText("Loading image…")).toBeInTheDocument();
    await act(async () => lastImage.resolve(TEST_IMAGE_SRC));
    const lastSurface = await readySurface();
    lastSurface.getBoundingClientRect = imageRect;
    finishPointerDrag({ x: 100, y: 100 }, "mouse");
    expect(localAssessmentResponse(store, problemId)).toEqual(before);

    const paris = screen.getByRole("button", { name: "Select Paris for placement" });
    await startPointerDrag(paris, "mouse");
    await movePointer({ x: 100, y: 100 }, "mouse");
    finishPointerDrag({ x: 100, y: 100 }, "mouse");
    await waitFor(() =>
      expect(localAssessmentResponse(store, problemId)).toEqual({
        placements: { marker000002: { x: 25, y: 50 } },
      }),
    );
  });

  it.each(["media ID", "media port"] as const)(
    "loads a replacement custom icon for the same marker after a %s change",
    async (replacement) => {
      const withIcon = (mediaId: string): DragDropCourseContent => ({
        ...content,
        markers: [
          {
            ...requirePresent(content.markers[0]),
            visual: { kind: "custom", source: { mode: "managed", mediaId } },
          },
          requirePresent(content.markers[1]),
        ],
      });
      const initialContent = withIcon("city-icon");
      const firstIcon = `${TEST_IMAGE_SRC}#original-icon`;
      const firstResolve = async (mediaId: string) =>
        mediaId === "city-icon" ? firstIcon : TEST_IMAGE_SRC;
      const { rerenderCourse, unmount } = renderCourse({
        courseContent: initialContent,
        resolveMedia: firstResolve,
      });
      const marker = () => screen.getByRole("button", { name: "Select London for placement" });
      const fallback = () => marker().querySelector("[data-custom-icon-fallback]");
      await readySurface();
      const originalMarker = marker();
      await waitFor(() =>
        expect(originalMarker.querySelector("img")).toHaveAttribute("src", firstIcon),
      );
      fireEvent.error(requirePresent(originalMarker.querySelector("img")));
      expect(fallback()).not.toBeNull();

      if (replacement === "media ID") {
        rerenderCourse(withIcon("replacement-icon"), firstResolve);
      } else {
        rerenderCourse(initialContent, async () => TEST_IMAGE_SRC);
      }
      await waitFor(() =>
        expect(marker().querySelector("img")).toHaveAttribute("src", TEST_IMAGE_SRC),
      );
      expect(marker()).toBe(originalMarker);
      expect(fallback()).toBeNull();
      fireEvent.error(requirePresent(marker().querySelector("img")));
      expect(fallback()).not.toBeNull();

      unmount();
      renderCourse({ courseContent: initialContent, resolveMedia: firstResolve });
      await waitFor(() => expect(marker().querySelector("img")).toHaveAttribute("src", firstIcon));
    },
  );

  it("falls back per custom icon without blocking its labelled marker", async () => {
    const customContent: DragDropCourseContent = {
      ...content,
      markers: [
        {
          ...requirePresent(content.markers[0]),
          visual: {
            kind: "custom",
            source: { mode: "managed", mediaId: "missing-icon" },
          },
        },
        requirePresent(content.markers[1]),
      ],
    };
    renderCourse({
      courseContent: customContent,
      resolveMedia: async (mediaId) => {
        if (mediaId === "map-image") return TEST_IMAGE_SRC;
        throw new Error("icon unavailable");
      },
    });

    await readySurface();
    expect(screen.getByRole("button", { name: "Select London for placement" })).toBeEnabled();
    expect(document.querySelector("[data-custom-icon-fallback]")).not.toBeNull();
  });

  it("uses one response across inline and expanded presentations and restores trigger focus", async () => {
    const user = userEvent.setup();
    let assessmentStore: AssessmentStoreApi | null = null;
    renderCourse({
      onStore: (store) => {
        assessmentStore = store;
      },
      submissionControls: true,
    });
    const inline = document.querySelector<HTMLElement>("[data-drag-drop-presentation='inline']");
    if (!inline) throw new Error("Expected inline Drag and Drop presentation.");
    const inlineSurface = await readySurface();
    inlineSurface.getBoundingClientRect = imageRect;
    await user.click(within(inline).getByRole("button", { name: "Select London for placement" }));
    fireEvent.click(inlineSurface, { clientX: 100, clientY: 100 });
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: { marker000001: { x: 25, y: 50 } },
      }),
    );

    const inlineParis = within(inline).getByRole("button", { name: "Select Paris for placement" });
    inlineParis.focus();
    fireEvent.keyDown(inlineParis, { code: "Enter", key: "Enter" });
    expect(inline.querySelector("[data-drag-drop-keyboard-cursor]")).not.toBeNull();

    const expand = within(inline).getByRole("button", { name: "Answer in expanded workspace" });
    await user.click(expand);
    const expanded = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        "[data-drag-drop-presentation='expanded']",
      );
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    const workspace = expanded.closest(".sc-course-drag-drop-workspace");
    expect(workspace).not.toBeNull();
    expect(requirePresent(workspace).children).toHaveLength(2);
    expect(requirePresent(workspace).lastElementChild).toBe(expanded);
    expect(within(expanded).queryByRole("button", { name: "Submit" })).toBeNull();
    expect(document.querySelectorAll('[data-assessment-submission-action="submit"]')).toHaveLength(
      1,
    );
    const expandedSurface = expanded.querySelector<HTMLElement>("[data-spatial-image-surface]");
    if (!expandedSurface) throw new Error("Expected expanded spatial image surface.");
    await waitFor(() =>
      expect(expandedSurface).toHaveAttribute("data-spatial-image-surface-state", "ready"),
    );
    expandedSurface.getBoundingClientRect = imageRect;
    const freshExpanded = () => {
      const element = document.querySelector<HTMLElement>(
        "[data-drag-drop-presentation='expanded']",
      );
      if (!element) throw new Error("Expected expanded Drag and Drop presentation.");
      return element;
    };
    await waitFor(() =>
      expect(
        within(freshExpanded()).getByRole("button", {
          name: /^Placed London, 1 of \d+\./,
        }),
      ).toBeTruthy(),
    );
    expect(
      within(freshExpanded()).getByRole("button", { name: "Select Paris for placement" }),
    ).toHaveAttribute("aria-pressed", "true");
    const expandedCursor = await waitFor(() => {
      const element = expanded.querySelector<HTMLElement>("[data-drag-drop-keyboard-cursor]");
      expect(element).not.toBeNull();
      return requirePresent(element);
    });
    await waitFor(() => expect(expandedCursor).toHaveFocus());
    for (let index = 0; index < 5; index += 1) {
      fireEvent.keyDown(expandedCursor, { code: "ArrowRight", key: "ArrowRight" });
      fireEvent.keyDown(expandedCursor, { code: "ArrowUp", key: "ArrowUp" });
    }
    fireEvent.keyDown(expandedCursor, { code: "Enter", key: "Enter" });
    await waitFor(() =>
      expect(localAssessmentResponse(assessmentStore, problemId)).toEqual({
        placements: {
          marker000001: { x: 25, y: 50 },
          marker000002: { x: 75, y: 25 },
        },
      }),
    );
    await waitFor(() =>
      expect(
        within(expanded).getByRole("button", { name: /Placed Paris, 2 of 2\. Drag to reposition/ }),
      ).toHaveFocus(),
    );

    await user.click(
      screen.getByRole("button", { name: "Close expanded Drag and Drop workspace" }),
    );
    await waitFor(() => expect(expand).toHaveFocus());
    expect(
      within(inline).getByRole("button", { name: "Placed Paris, 2 of 2. Drag to reposition" }),
    ).toBeTruthy();

    fireEvent.click(expand);
    const reopened = document.querySelector<HTMLElement>(
      "[data-drag-drop-presentation='expanded']",
    );
    if (!reopened) throw new Error("Expected reopened expanded Drag and Drop presentation.");
    expect(
      within(reopened).getByRole("button", { name: /^Placed London, 1 of \d+\./ }),
    ).toBeDisabled();
    const reopenedImage = reopened.querySelector("img");
    if (!reopenedImage) throw new Error("Expected reopened expanded image.");
    fireEvent.load(reopenedImage);
    await waitFor(() =>
      expect(
        within(reopened).getByRole("button", { name: /^Placed London, 1 of \d+\./ }),
      ).toBeEnabled(),
    );
    const beforeCollapse = localAssessmentResponse(assessmentStore, problemId);
    const reopenedLondon = within(reopened).getByRole("button", {
      name: /Placed London, 1 of 2\. Drag to reposition/,
    });
    reopenedLondon.focus();
    fireEvent.keyDown(reopenedLondon, { code: "Enter", key: "Enter" });
    await waitFor(() =>
      expect(reopened.querySelector("[data-drag-drop-keyboard-cursor]")).not.toBeNull(),
    );
    await user.click(
      screen.getByRole("button", { name: "Close expanded Drag and Drop workspace" }),
    );
    await waitFor(() => expect(expand).toHaveFocus());
    expect(document.querySelector("[data-drag-drop-keyboard-cursor]")).toBeNull();
    expect(localAssessmentResponse(assessmentStore, problemId)).toEqual(beforeCollapse);
  });
});

function RuntimeCapture({
  onRuntime,
}: {
  onRuntime?: (runtime: AssessmentRuntimeController<"spatial-placement"> | null) => void;
}) {
  const runtime = useAssessmentRuntimeById(assessmentTargetId, "spatial-placement");
  onRuntime?.(runtime);
  return null;
}

function SubmissionControls() {
  const runtime = useAssessmentRuntimeById(assessmentTargetId, "spatial-placement");
  return (
    <RuntimeAssessmentControls
      problem={runtime?.problem ?? null}
      maxAttempts={runtime?.problem?.state.maxAttempts ?? null}
    />
  );
}

function renderCourse({
  assessment = null,
  courseContent = content,
  feedbackMode = "on_submit",
  maxAttempts = null,
  onRuntime,
  onStore,
  remountable = false,
  resolveMedia = async () => TEST_IMAGE_SRC,
  submissionControls = false,
}: {
  assessment?: AssessmentPort | null;
  courseContent?: DragDropCourseContent;
  feedbackMode?: "immediate" | "on_submit";
  maxAttempts?: number | null;
  onRuntime?: (runtime: AssessmentRuntimeController<"spatial-placement"> | null) => void;
  onStore?: (store: AssessmentStoreApi | null) => void;
  remountable?: boolean;
  resolveMedia?: (mediaId: string) => Promise<string>;
  submissionControls?: boolean;
}) {
  const dragRoot = elementWithRect({ left: 0, top: 0, width: 800, height: 600 });
  const overlayHost = elementWithRect({ left: 0, top: 0, width: 800, height: 600 });
  const tree = (currentContent: DragDropCourseContent, currentResolve: typeof resolveMedia) => (
    <TestInteractionDragEnvironment
      collisionBoundary={dragRoot}
      coordinateKind="viewport"
      overlayHost={overlayHost}
      root={dragRoot}
    >
      {createAssessmentRuntimeTestRoot({
        assessment,
        media: {
          resolve: currentResolve,
          upload: async () => {
            throw new Error("Upload is not used in Course.");
          },
        },
        ...(onStore ? { onStore } : {}),
        children: (
          <>
            <DragDropTargetRegistration
              courseContent={currentContent}
              feedbackMode={feedbackMode}
              maxAttempts={maxAttempts}
            />
            <RuntimeCapture {...(onRuntime ? { onRuntime } : {})} />
            {submissionControls ? <SubmissionControls /> : null}
            {remountable ? (
              <RemountableInteraction courseContent={currentContent} />
            ) : (
              <DragDropInlineCourseWorkspace
                assessmentTargetId={assessmentTargetId}
                content={currentContent}
              />
            )}
          </>
        ),
      })}
    </TestInteractionDragEnvironment>
  );
  const result = render(tree(courseContent, resolveMedia), { container: dragRoot });
  return {
    ...result,
    rerenderCourse: (nextContent: DragDropCourseContent, nextResolve = resolveMedia) =>
      result.rerender(tree(nextContent, nextResolve)),
  };
}

async function startPointerDrag(
  source: HTMLElement,
  pointerType: "mouse" | "touch",
  pointerId = 1,
) {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  source.focus();
  fireEvent.pointerDown(source, {
    button: 0,
    buttons: 1,
    clientX: 40,
    clientY: 40,
    isPrimary: true,
    pointerId,
    pointerType,
  });
  await movePointer({ x: 50, y: 50 }, pointerType, pointerId);
  await waitFor(() =>
    expect(document.querySelector("[data-drag-drop-active-preview]")).not.toBeNull(),
  );
}

async function movePointer(
  point: Readonly<{ x: number; y: number }>,
  pointerType: "mouse" | "touch",
  pointerId = 1,
) {
  fireEvent.pointerMove(document, {
    button: 0,
    buttons: 1,
    clientX: point.x,
    clientY: point.y,
    isPrimary: true,
    pointerId,
    pointerType,
  });
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function finishPointerDrag(
  point: Readonly<{ x: number; y: number }>,
  pointerType: "mouse" | "touch",
  pointerId = 1,
) {
  fireEvent.pointerUp(document, {
    buttons: 0,
    clientX: point.x,
    clientY: point.y,
    isPrimary: true,
    pointerId,
    pointerType,
  });
}

function elementWithRect(input: { left: number; top: number; width: number; height: number }) {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => rect(input);
  document.body.append(element);
  dragTestElements.push(element);
  return element;
}

function rect(input: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    bottom: input.top + input.height,
    height: input.height,
    left: input.left,
    right: input.left + input.width,
    top: input.top,
    width: input.width,
    x: input.left,
    y: input.top,
    toJSON: () => ({}),
  } as DOMRect;
}

function expectResetAtTrayEnd(tray: HTMLElement, actions: HTMLElement) {
  const reset = within(actions).getByRole("button", { name: "Reset" });
  const trayStyle = getComputedStyle(tray);
  const contentEnd =
    tray.getBoundingClientRect().right -
    Number.parseFloat(trayStyle.borderRightWidth) -
    Number.parseFloat(trayStyle.paddingRight);
  const button = reset.getBoundingClientRect();
  expect(button.width).toBeGreaterThan(0);
  expect(Math.abs(button.right - contentEnd)).toBeLessThanOrEqual(1);
}

async function scrollMarkerList(tray: HTMLElement, list: HTMLElement, buttons: HTMLElement[]) {
  const diagnostics = () =>
    JSON.stringify({
      browser: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      tray: tray.getBoundingClientRect().toJSON(),
      list: {
        rect: list.getBoundingClientRect().toJSON(),
        clientHeight: list.clientHeight,
        scrollHeight: list.scrollHeight,
        scrollTop: list.scrollTop,
      },
      buttons: buttons.map((button) => ({
        label: button.getAttribute("aria-label") ?? button.textContent,
        rect: button.getBoundingClientRect().toJSON(),
      })),
    });
  expect(list.clientHeight, diagnostics()).toBeGreaterThan(0);
  expect(list.scrollHeight, diagnostics()).toBeGreaterThan(list.clientHeight);
  const initialScrollTop = list.scrollTop;
  list.scrollTop = list.scrollHeight;
  await waitFor(() => expect(list.scrollTop, diagnostics()).toBeGreaterThan(initialScrollTop));

  for (const button of buttons) {
    const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
    const details = diagnostics();
    if (tray.contains(button)) {
      const trayRect = tray.getBoundingClientRect();
      expect(top, details).toBeGreaterThanOrEqual(trayRect.top);
      expect(bottom, details).toBeLessThanOrEqual(trayRect.bottom);
      expect(top, details).toBeGreaterThanOrEqual(list.getBoundingClientRect().bottom);
    }
    expect(width, details).toBeGreaterThan(0);
    expect(height, details).toBeGreaterThan(0);
    expect(left, details).toBeGreaterThanOrEqual(0);
    expect(right, details).toBeLessThanOrEqual(window.innerWidth);
    expect(top, details).toBeGreaterThanOrEqual(0);
    expect(bottom, details).toBeLessThanOrEqual(window.innerHeight);
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    expect(button.contains(hit), details).toBe(true);
  }
}

async function readySurface(scope: ParentNode = document) {
  await waitFor(() => {
    expect(scope.querySelector("[data-spatial-image-surface]")).toHaveAttribute(
      "data-spatial-image-surface-state",
      "ready",
    );
  });
  const surface = scope.querySelector<HTMLElement>("[data-spatial-image-surface]");
  if (!surface) throw new Error("Expected a ready spatial image surface.");
  return surface;
}

function imageRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    top: 0,
    right: 400,
    bottom: 200,
    left: 0,
    toJSON: () => ({}),
  };
}
