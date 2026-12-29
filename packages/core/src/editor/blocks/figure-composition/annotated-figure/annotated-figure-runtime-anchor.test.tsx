// @vitest-environment jsdom

import { requireFigureFixture } from "../testing/figure-fixture";
import type { AnnotatedFigureData } from "@scaffold/contracts";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { startTransition, Suspense, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PRESENTATION_AVAILABILITY_ATTRIBUTE } from "@/runtime/presentation/visual/presentation-visual-state-renderer";

import type { AnnotatedFigureMediaPort } from "./AnnotatedFigureModel";
import {
  useAnnotatedFigureRuntimeAnchorHandoff,
  useSharedAnnotatedFigureRuntimeSource,
  type SharedAnnotatedFigureRuntimeSource,
} from "./annotated-figure-runtime-anchor";
import { AnnotatedFigureSurface } from "./AnnotatedFigureSurface";
import { emptyAnnotatedFigureData } from "./content";

const fixtureEditors: Editor[] = [];

function createFixtureEditor(): Editor {
  const editor = new Editor({ element: null, extensions: [StarterKit] });
  fixtureEditors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of fixtureEditors.splice(0)) editor.destroy();
});

describe("AnnotatedFigureSurface image error handling", () => {
  it("replaces failed image with accessible alert, hides pins and expand action, ignores stale events, and recovers on new source", () => {
    const onImageError = vi.fn();
    const annotations = [{ id: "pin-1", number: 1, x: 40, y: 60 }];

    const { rerender } = render(
      <AnnotatedFigureSurface
        data={emptyAnnotatedFigureData({
          source: { mode: "external", src: "https://example.test/broken.png" },
          alt: "Broken diagram",
        })}
        annotations={annotations}
        expandAction={<button type="button">Expand figure</button>}
        fileUrl="https://example.test/broken.png"
        onImageError={onImageError}
      />,
    );

    const firstImg = screen.getByRole("img", { name: "Broken diagram" });
    expect(document.querySelectorAll("[data-pin]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Expand figure" })).toBeInTheDocument();

    fireEvent.error(firstImg);

    expect(onImageError).toHaveBeenCalledTimes(1);
    expect(onImageError).toHaveBeenCalledWith("https://example.test/broken.png");
    expect(screen.getByRole("alert")).toHaveTextContent("Image unavailable");
    expect(document.querySelectorAll("[data-pin]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Expand figure" })).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();

    // Recover on a new source URL.
    rerender(
      <AnnotatedFigureSurface
        data={emptyAnnotatedFigureData({
          source: { mode: "external", src: "https://example.test/valid.png" },
          alt: "Recovered diagram",
        })}
        annotations={annotations}
        expandAction={<button type="button">Expand figure</button>}
        fileUrl="https://example.test/valid.png"
        onImageError={onImageError}
      />,
    );

    const secondImg = screen.getByRole("img", { name: "Recovered diagram" });
    expect(secondImg).not.toBe(firstImg);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelectorAll("[data-pin]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Expand figure" })).toBeInTheDocument();

    // A stale error dispatched on the detached previous <img> must be ignored.
    fireEvent.error(firstImg);
    expect(onImageError).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelectorAll("[data-pin]")).toHaveLength(1);
  });

  it("re-registers mounted pin elements when onPinElementChange callback changes", () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();
    const annotations = [{ id: "pin-1", number: 1, x: 50, y: 50 }];
    const data = emptyAnnotatedFigureData({
      source: { mode: "external", src: "https://example.test/ok.png" },
      alt: "Diagram",
    });

    const { rerender } = render(
      <AnnotatedFigureSurface
        data={data}
        annotations={annotations}
        fileUrl="https://example.test/ok.png"
        onPinElementChange={firstCallback}
      />,
    );

    const pin = document.querySelector<HTMLElement>('[data-pin="pin-1"]');
    expect(pin).not.toBeNull();
    expect(firstCallback).toHaveBeenCalledWith("pin-1", pin);

    rerender(
      <AnnotatedFigureSurface
        data={data}
        annotations={annotations}
        fileUrl="https://example.test/ok.png"
        onPinElementChange={secondCallback}
      />,
    );

    expect(firstCallback).toHaveBeenCalledWith("pin-1", null);
    expect(secondCallback).toHaveBeenCalledWith("pin-1", pin);
  });
});

describe("useSharedAnnotatedFigureRuntimeSource", () => {
  function SourceHarness({
    editor,
    figureKey,
    data,
    mediaPort,
    onSnapshot,
  }: {
    readonly editor: Editor;
    readonly figureKey: string;
    readonly data: AnnotatedFigureData;
    readonly mediaPort: AnnotatedFigureMediaPort | null;
    readonly onSnapshot: (snapshot: SharedAnnotatedFigureRuntimeSource) => void;
  }) {
    const snapshot = useSharedAnnotatedFigureRuntimeSource({
      editor,
      figureKey,
      data,
      mediaPort,
    });
    onSnapshot(snapshot);
    return (
      <div
        data-error={snapshot.errorMessage ?? ""}
        data-has-pins={String(snapshot.hasMountedPins)}
        data-url={snapshot.resolvedUrl ?? ""}
      />
    );
  }

  it("does not surface stale resolved or error state across managed A->B->A transitions", async () => {
    const editor = createFixtureEditor();
    const resolvers = new Map<
      string,
      Array<{ resolve: (url: string) => void; reject: (error: Error) => void }>
    >();
    const mediaPort: AnnotatedFigureMediaPort = {
      resolve: vi.fn(
        (mediaId: string) =>
          new Promise<string>((resolve, reject) => {
            const list = resolvers.get(mediaId) ?? [];
            list.push({ resolve, reject });
            resolvers.set(mediaId, list);
          }),
      ),
    };

    const snapshots: SharedAnnotatedFigureRuntimeSource[] = [];
    const latest = () => requireFigureFixture(snapshots.at(-1));
    const managed = (mediaId: string) =>
      emptyAnnotatedFigureData({ source: { mode: "managed", mediaId } });

    const { rerender } = render(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-aba"
        data={managed("A")}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );

    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: null,
      hasMountedPins: false,
    });

    // Resolve A#1.
    await act(async () => {
      requireFigureFixture(requireFigureFixture(resolvers.get("A"))[0]).resolve(
        "https://cdn.test/a-v1.png",
      );
    });
    expect(latest()).toMatchObject({
      resolvedUrl: "https://cdn.test/a-v1.png",
      errorMessage: null,
      hasMountedPins: true,
    });

    // Switch A -> B (B remains pending).
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-aba"
        data={managed("B")}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: null,
      hasMountedPins: false,
    });

    // Switch B -> A while B is still pending: must NOT surface stale a-v1.png!
    const snapshotCountBeforeReturnToA = snapshots.length;
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-aba"
        data={managed("A")}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    for (const snap of snapshots.slice(snapshotCountBeforeReturnToA)) {
      expect(snap.resolvedUrl).toBeNull();
      expect(snap.errorMessage).toBeNull();
      expect(snap.hasMountedPins).toBe(false);
    }

    // Late settlement of cancelled B must be ignored.
    await act(async () => {
      requireFigureFixture(requireFigureFixture(resolvers.get("B"))[0]).resolve(
        "https://cdn.test/b-stale.png",
      );
    });
    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: null,
      hasMountedPins: false,
    });

    // Reject fresh A#2, then test A(error) -> B(pending) -> A(pending) does not flash stale error.
    await act(async () => {
      requireFigureFixture(requireFigureFixture(resolvers.get("A"))[1]).reject(
        new Error("A failed transiently"),
      );
    });
    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: "A failed transiently",
      hasMountedPins: false,
    });

    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-aba"
        data={managed("B")}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    const snapshotCountBeforeSecondReturnToA = snapshots.length;
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-aba"
        data={managed("A")}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    for (const snap of snapshots.slice(snapshotCountBeforeSecondReturnToA)) {
      expect(snap.resolvedUrl).toBeNull();
      expect(snap.errorMessage).toBeNull();
      expect(snap.hasMountedPins).toBe(false);
    }

    await act(async () => {
      requireFigureFixture(requireFigureFixture(resolvers.get("A"))[2]).resolve(
        "https://cdn.test/a-v3.png",
      );
    });
    expect(latest()).toMatchObject({
      resolvedUrl: "https://cdn.test/a-v3.png",
      errorMessage: null,
      hasMountedPins: true,
    });
  });

  it("clears stale resolved and error state across mediaPort removal and restoration", async () => {
    const editor = createFixtureEditor();
    const pending: Array<{ resolve: (url: string) => void; reject: (error: Error) => void }> = [];
    const mediaPort: AnnotatedFigureMediaPort = {
      resolve: vi.fn(
        () =>
          new Promise<string>((resolve, reject) => {
            pending.push({ resolve, reject });
          }),
      ),
    };
    const data = emptyAnnotatedFigureData({ source: { mode: "managed", mediaId: "asset-1" } });
    const snapshots: SharedAnnotatedFigureRuntimeSource[] = [];
    const latest = () => requireFigureFixture(snapshots.at(-1));

    const { rerender } = render(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-port"
        data={data}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );

    await act(async () => {
      requireFigureFixture(pending[0]).resolve("https://cdn.test/first.png");
    });
    expect(latest()).toMatchObject({
      resolvedUrl: "https://cdn.test/first.png",
      errorMessage: null,
      hasMountedPins: true,
    });

    // Remove mediaPort -> missing port message.
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-port"
        data={data}
        mediaPort={null}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: "No media port configured.",
      hasMountedPins: false,
    });

    // Restore the exact same mediaPort instance -> must be pending, not stale first.png.
    const countBeforeRestore = snapshots.length;
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-port"
        data={data}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    for (const snap of snapshots.slice(countBeforeRestore)) {
      expect(snap.resolvedUrl).toBeNull();
      expect(snap.errorMessage).toBeNull();
      expect(snap.hasMountedPins).toBe(false);
    }
    expect(mediaPort.resolve).toHaveBeenCalledTimes(2);

    // Reject second attempt, remove port, restore port -> must not flash stale error.
    await act(async () => {
      requireFigureFixture(pending[1]).reject(new Error("Temporary outage"));
    });
    expect(latest().errorMessage).toBe("Temporary outage");

    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-port"
        data={data}
        mediaPort={null}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    const countBeforeSecondRestore = snapshots.length;
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-port"
        data={data}
        mediaPort={mediaPort}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    for (const snap of snapshots.slice(countBeforeSecondRestore)) {
      expect(snap.resolvedUrl).toBeNull();
      expect(snap.errorMessage).toBeNull();
      expect(snap.hasMountedPins).toBe(false);
    }

    await act(async () => {
      requireFigureFixture(pending[2]).resolve("https://cdn.test/restored.png");
    });
    expect(latest()).toMatchObject({
      resolvedUrl: "https://cdn.test/restored.png",
      errorMessage: null,
      hasMountedPins: true,
    });
  });

  it("accepts errors from the visible source during a suspended replacement render", async () => {
    const editor = createFixtureEditor();
    const currentUrl = "https://example.test/visible.png";
    const replacementUrl = "https://example.test/replacement.png";
    const pending = new Promise<never>(() => {});
    const attemptedReplacement = vi.fn();
    const onVisibleSnapshot = vi.fn<(snapshot: SharedAnnotatedFigureRuntimeSource) => void>();

    function PendingSource({ src }: { src: string }) {
      const snapshot = useSharedAnnotatedFigureRuntimeSource({
        editor,
        figureKey: "id:fig-suspended-replacement",
        data: emptyAnnotatedFigureData({ source: { mode: "external", src } }),
        mediaPort: null,
      });
      if (src === replacementUrl) {
        attemptedReplacement();
        throw pending;
      }
      onVisibleSnapshot(snapshot);
      return <output>{snapshot.errorMessage ?? snapshot.resolvedUrl}</output>;
    }

    function Fixture() {
      const [src, setSrc] = useState(currentUrl);
      return (
        <>
          <button type="button" onClick={() => startTransition(() => setSrc(replacementUrl))}>
            Replace image
          </button>
          <Suspense fallback={<p>Preparing replacement</p>}>
            <PendingSource src={src} />
          </Suspense>
        </>
      );
    }

    render(<Fixture />);
    const visible = requireFigureFixture(onVisibleSnapshot.mock.lastCall)[0];
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Replace image" })));
    expect(attemptedReplacement).toHaveBeenCalled();
    expect(screen.getByText(currentUrl)).toBeVisible();
    act(() => visible.onImageError(currentUrl));
    expect(screen.getByText("Image unavailable")).toBeVisible();
  });

  it("records image load errors, ignores stale onImageError callbacks, and recovers on source swap", async () => {
    const editor = createFixtureEditor();
    const snapshots: SharedAnnotatedFigureRuntimeSource[] = [];
    const latest = () => requireFigureFixture(snapshots.at(-1));
    const external = (src: string) =>
      emptyAnnotatedFigureData({ source: { mode: "external", src } });

    const { rerender } = render(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-img-err"
        data={external("https://example.test/bad.png")}
        mediaPort={null}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );

    const staleErrorHandler = latest().onImageError;
    expect(latest()).toMatchObject({
      resolvedUrl: "https://example.test/bad.png",
      errorMessage: null,
      hasMountedPins: true,
    });

    // Wrong URL ignored.
    act(() => {
      staleErrorHandler("https://example.test/other.png");
    });
    expect(latest().errorMessage).toBeNull();

    // Matching URL marks unavailable and unmounts pins.
    act(() => {
      staleErrorHandler("https://example.test/bad.png");
    });
    expect(latest()).toMatchObject({
      resolvedUrl: null,
      errorMessage: "Image unavailable",
      hasMountedPins: false,
    });

    // Swap to valid external URL -> recovers immediately.
    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-img-err"
        data={external("https://example.test/good.png")}
        mediaPort={null}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    expect(latest()).toMatchObject({
      resolvedUrl: "https://example.test/good.png",
      errorMessage: null,
      hasMountedPins: true,
    });

    // Stale callback from first external source must be ignored even if swapped back to same URL.
    act(() => {
      staleErrorHandler("https://example.test/bad.png");
    });
    expect(latest().errorMessage).toBeNull();

    rerender(
      <SourceHarness
        editor={editor}
        figureKey="id:fig-img-err"
        data={external("https://example.test/bad.png")}
        mediaPort={null}
        onSnapshot={(s) => snapshots.push(s)}
      />,
    );
    expect(latest()).toMatchObject({
      resolvedUrl: "https://example.test/bad.png",
      errorMessage: null,
      hasMountedPins: true,
    });
    // Old epoch closure for bad.png must NOT poison the fresh attempt.
    act(() => {
      staleErrorHandler("https://example.test/bad.png");
    });
    expect(latest()).toMatchObject({
      resolvedUrl: "https://example.test/bad.png",
      errorMessage: null,
      hasMountedPins: true,
    });
  });
});

describe("useAnnotatedFigureRuntimeAnchorHandoff figureKey changes", () => {
  it("re-registers mounted pin and caption elements when figureKey changes so subsequent handoff transfers state", async () => {
    const editor = createFixtureEditor();
    const annotationIds = ["annot0000001"];

    function HandoffHarness({
      figureKey,
      hasMountedPins,
    }: {
      readonly figureKey: string;
      readonly hasMountedPins: boolean;
    }) {
      const { registerPinElement } = useAnnotatedFigureRuntimeAnchorHandoff({
        editor,
        figureKey,
        hasMountedPins,
        annotationIds,
      });
      const { registerCaptionElement } = useAnnotatedFigureRuntimeAnchorHandoff({
        editor,
        figureKey,
        hasMountedPins,
        annotationIds,
      });
      const [_, setTick] = useState(0);
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            rerender
          </button>
          {hasMountedPins ? (
            <div data-testid="pin" ref={(el) => registerPinElement("annot0000001", el)}>
              <span className="sc-course-annotated-figure__pin-body">1</span>
            </div>
          ) : null}
          <li data-testid="caption" ref={(el) => registerCaptionElement("annot0000001", el)}>
            <div className="sc-course-annotated-figure__annotation-caption">Caption 1</div>
          </li>
        </div>
      );
    }

    const { rerender } = render(<HandoffHarness figureKey="pos:10" hasMountedPins={false} />);
    const caption = screen.getByTestId("caption");

    // Simulate presentation visual renderer marking caption as withheld with outline emphasis.
    caption.setAttribute(PRESENTATION_AVAILABILITY_ATTRIBUTE, "available");
    caption.style.opacity = "1";
    caption.style.outline = "3px solid currentColor";
    caption.style.outlineOffset = "2px";

    // Change figureKey while caption stays mounted (e.g. content inserted before figure without id).
    rerender(<HandoffHarness figureKey="pos:25" hasMountedPins={false} />);

    // Now transition caption -> pin under the new figureKey while paused.
    rerender(<HandoffHarness figureKey="pos:25" hasMountedPins={true} />);
    const pin = screen.getByTestId("pin");

    expect(pin.getAttribute("data-annotated-figure-transferred-availability")).toBe("available");
    expect(pin.style.getPropertyValue("--sc-af-transferred-outline").toLowerCase()).toBe(
      "3px solid currentcolor",
    );
    expect(pin.style.getPropertyValue("--sc-af-transferred-outline-offset")).toBe("2px");
    // Caption outgoing sentinel is active (0px) while pin holds transferred state.
    expect(caption.style.outlineOffset).toBe("0px");

    // Paused list roundtrip pin -> caption must NOT let 0px sentinel override 2px transferred emphasis.
    rerender(<HandoffHarness figureKey="pos:25" hasMountedPins={false} />);
    expect(caption.getAttribute("data-annotated-figure-transferred-availability")).toBe(
      "available",
    );
    expect(caption.style.getPropertyValue("--sc-af-transferred-outline").toLowerCase()).toBe(
      "3px solid currentcolor",
    );
    expect(caption.style.getPropertyValue("--sc-af-transferred-outline-offset")).toBe("2px");
    expect(caption.style.outlineOffset).toBe("2px");

    // Simulate renderer.dispose() restoring caption baseline outlineOffset to "".
    caption.style.outlineOffset = "";
    await waitFor(() => {
      expect(caption.hasAttribute("data-annotated-figure-transferred-availability")).toBe(false);
    });
    expect(caption.style.getPropertyValue("--sc-af-transferred-outline")).toBe("");
  });
});
