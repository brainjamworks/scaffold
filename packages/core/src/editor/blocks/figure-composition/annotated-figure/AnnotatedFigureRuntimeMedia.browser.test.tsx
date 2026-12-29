import { requireFigureFixture } from "../testing/figure-fixture";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type AnnotatedFigureSource,
  type EmbeddedNodeId,
} from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { userEvent } from "vite-plus/test/browser/context";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import type { SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { MediaPort } from "@/host/ports/media";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import type {
  CompiledSurfacePresentationVisualProgram,
  CompiledVisualTarget,
} from "@/presentation/model";
import { createPresentationPlaybackSession } from "@/runtime/presentation/presentation-playback-session";
import { createAnimeVisualAnimationDriver } from "@/runtime/presentation/visual/anime-visual-animation-driver";
import { createPresentationVisualRuntime } from "@/runtime/presentation/visual/presentation-visual-runtime";
import { createPresentationVisualStateRenderer } from "@/runtime/presentation/visual/presentation-visual-state-renderer";
import { PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE } from "@/runtime/presentation/visual/presentation-visual-target-attributes";
import { createVisualTargetResolver } from "@/runtime/presentation/visual/visual-target-resolver";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/runtime/players/slideshow/SlideshowPlayer.css";
import "@/styles/globals.css";

import "./AnnotatedFigure.css";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "./content";

const scaffoldApplication = createScaffoldApplication();
const mountedRoots: Root[] = [];
const mountedEditors: TiptapEditor[] = [];

const CORRUPT_IMAGE_DATA_URL = "data:image/png;base64,not-a-valid-png-payload";

afterEach(() => {
  for (const root of mountedRoots.splice(0)) root.unmount();
  for (const editor of mountedEditors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

describe("Annotated Figure runtime media contract", () => {
  it("keeps links interactive only in visible captions and the open pin popover", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("aflink000001") as SurfaceId;
    const figureId = EmbeddedNodeIdSchema.parse("affiglnk0001");
    const id = EmbeddedNodeIdSchema.parse("aflnkpin0001");
    const href = "https://example.com/details";
    const mounted = await mountRuntimeSlideshowSurface({
      documentContent: slideshowAnnotatedFigureDocument({
        surfaceId,
        figures: [
          {
            figureId,
            captionDisplay: "popover",
            source: { mode: "managed", mediaId: "healthy" },
            alt: "Map",
            annotations: [
              { id, title: "Entrance", caption: "Read the details", href, x: 40, y: 50 },
            ],
          },
        ],
      }),
      surfaceId,
      mediaPort: {
        context: "preview",
        resolve: async (mediaId) =>
          mediaId === "healthy" ? twoToOneImageUrl() : CORRUPT_IMAGE_DATA_URL,
        upload: async () => {
          throw new Error("Unexpected upload");
        },
      },
    });
    try {
      const selector = `a[href="${href}"]`;
      const root = mounted.surfaceRoot;
      await waitForCondition(() => root.querySelector("[data-pin]") !== null);
      const hidden = requiredElement<HTMLElement>(root, 'ol[aria-label="Annotations"].sc-sr-only');
      expect(hidden.textContent).toContain("Read the details");
      expect(hidden.querySelector("a")).toBeNull();
      const pin = requiredElement<HTMLButtonElement>(root, "button[data-pin], [data-pin] button");
      pin.focus();
      await userEvent.keyboard("{Enter}");
      await waitForCondition(
        () => (document.querySelector(selector)?.getBoundingClientRect().width ?? 0) > 0,
      );
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(pin);
      updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
        mode: "managed",
        mediaId: "broken",
      });
      await waitForCondition(() => root.querySelector('[role="alert"]') !== null);
      const fallback = requiredElement<HTMLAnchorElement>(
        root,
        `ol[data-visual="true"] ${selector}`,
      );
      fallback.focus();
      expect(document.activeElement).toBe(fallback);
      expect(fallback.getBoundingClientRect().width).toBeGreaterThan(0);
    } finally {
      mounted.dispose();
    }
  });

  it("recovers from broken external <img> error while preserving paused state and ignoring stale events", async () => {
    const brokenExternalA = `${window.location.origin}/__scaffold_missing_af_image_a.png`;
    const brokenExternalB = `${window.location.origin}/__scaffold_missing_af_image_b.png`;

    for (const captionDisplay of ["popover", "list"] as const) {
      const surfaceId = EmbeddedNodeIdSchema.parse("afext0000001") as SurfaceId;
      const figureId = EmbeddedNodeIdSchema.parse("affigext0001");
      const firstId = EmbeddedNodeIdSchema.parse("afextpin0001");
      const secondId = EmbeddedNodeIdSchema.parse("afextpin0002");

      const mediaPort: MediaPort = {
        context: "preview",
        resolve: async () => twoToOneImageUrl(),
        upload: async () => {
          throw new Error("Unexpected upload");
        },
      };

      const mounted = await mountRuntimeSlideshowSurface({
        documentContent: slideshowAnnotatedFigureDocument({
          surfaceId,
          figures: [
            {
              figureId,
              captionDisplay,
              source: { mode: "external", src: brokenExternalA },
              alt: `Broken external figure (${captionDisplay})`,
              annotations: [
                { id: firstId, title: "First", caption: "First external fallback", x: 25, y: 50 },
                {
                  id: secondId,
                  title: "Second",
                  caption: "Second external fallback",
                  x: 75,
                  y: 50,
                },
              ],
            },
          ],
        }),
        surfaceId,
        mediaPort,
      });

      const harness = createVisualHarness({
        surfaceId,
        surfaceRoot: mounted.surfaceRoot,
        visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
        getMotionMode: () => "reduced-motion",
      });

      try {
        // Real Chromium HTTP 404 triggers <img> error -> alert, visible captions, no pins, no expand.
        await waitForCondition(
          () =>
            mounted.surfaceRoot
              .querySelector('[role="alert"]')
              ?.textContent?.includes("Image unavailable") &&
            mounted.surfaceRoot.querySelectorAll("[data-pin]").length === 0,
        );

        expect(
          mounted.surfaceRoot.querySelector('[aria-label="Expand annotated figure"]'),
          captionDisplay,
        ).toBeNull();
        expect(mounted.surfaceRoot.querySelector("img"), captionDisplay).toBeNull();

        const list = requiredElement<HTMLOListElement>(
          mounted.surfaceRoot,
          'ol[aria-label="Annotations"]',
        );
        expect(list.dataset["visual"], captionDisplay).toBe("true");
        expect(list.classList.contains("sc-sr-only"), captionDisplay).toBe(false);

        const resolver = createVisualTargetResolver(mounted.surfaceRoot);
        for (const annotationId of [firstId, secondId]) {
          expect(anchorCount(mounted.surfaceRoot, annotationId), captionDisplay).toBe(1);
          const resolved = resolver.resolve(annotationId);
          expect(resolved, captionDisplay).toMatchObject({
            kind: "resolved",
            targetId: annotationId,
          });
          if (resolved.kind !== "resolved") throw new Error("Expected resolved caption anchor.");
          expect(resolved.element.getAttribute("data-annotation-id")).toBe(annotationId);
          expectVisibleAnchor(resolved.element, `${captionDisplay}: ${annotationId}`);
        }

        const firstCaption = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        // Paused t=0 withheld state is preserved on the visible caption target.
        expect(getComputedStyle(firstCaption).opacity, captionDisplay).toBe("0");
        expect(getComputedStyle(firstCaption).pointerEvents, captionDisplay).toBe("none");

        // Seek to reduced-motion outline emphasis on the visible caption target.
        seek(harness.session, 1_400);
        expect(getComputedStyle(firstCaption).outlineWidth, captionDisplay).toBe("3px");
        expect(getComputedStyle(firstCaption).outlineOffset, captionDisplay).toBe("2px");

        // Recover on a valid managed source while PAUSED at t=1400.
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
          mode: "managed",
          mediaId: "recovered-valid-1",
        });
        await waitForCondition(
          () =>
            mounted.surfaceRoot.querySelector(
              '.sc-course-annotated-figure__canvas[data-media-fit-ready="true"]',
            ) !== null && mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
        );

        expect(mounted.surfaceRoot.querySelector('[role="alert"]'), captionDisplay).toBeNull();
        expect(
          mounted.surfaceRoot.querySelector('[aria-label="Expand annotated figure"]'),
          captionDisplay,
        ).not.toBeNull();
        expect(anchorCount(mounted.surfaceRoot, firstId), captionDisplay).toBe(1);

        const recoveredPin = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-pin="${firstId}"]`,
        );
        expect(getComputedStyle(recoveredPin).outlineWidth, captionDisplay).toBe("3px");
        expect(getComputedStyle(recoveredPin).outlineOffset, captionDisplay).toBe("2px");

        // Swap from recovered valid image to another broken external URL while still paused.
        const recoveredImg = requiredElement<HTMLImageElement>(mounted.surfaceRoot, "img");
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
          mode: "external",
          src: brokenExternalB,
        });
        await waitForCondition(
          () =>
            mounted.surfaceRoot
              .querySelector('[role="alert"]')
              ?.textContent?.includes("Image unavailable") &&
            mounted.surfaceRoot.querySelectorAll("[data-pin]").length === 0,
        );

        // Paused outline emphasis (including outlineOffset 2px!) survives onto visible caption.
        const fallbackCaptionAfterBreak = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        expect(getComputedStyle(fallbackCaptionAfterBreak).outlineWidth, captionDisplay).toBe(
          "3px",
        );
        expect(getComputedStyle(fallbackCaptionAfterBreak).outlineOffset, captionDisplay).toBe(
          "2px",
        );

        // Recover again and prove a stale error dispatched on the old detached <img> is ignored.
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
          mode: "managed",
          mediaId: "recovered-valid-2",
        });
        await waitForCondition(
          () =>
            mounted.surfaceRoot.querySelector(
              '.sc-course-annotated-figure__canvas[data-media-fit-ready="true"]',
            ) !== null,
        );
        recoveredImg.dispatchEvent(new Event("error"));
        await waitForFrames(2);
        expect(mounted.surfaceRoot.querySelector('[role="alert"]'), captionDisplay).toBeNull();
        expect(mounted.surfaceRoot.querySelectorAll("[data-pin]"), captionDisplay).toHaveLength(2);

        // Dispose without intervening seek clears transferred state cleanly.
        harness.dispose();
        await waitForCondition(() => {
          const pin = mounted.surfaceRoot.querySelector<HTMLElement>(`[data-pin="${firstId}"]`);
          return pin !== null && getComputedStyle(pin).outlineStyle === "none";
        });
      } finally {
        harness.dispose();
        mounted.dispose();
      }
    }
  });

  it("handles corrupt managed <img> error and preserves outlineOffset across paused list roundtrip", async () => {
    for (const captionDisplay of ["list", "popover"] as const) {
      const surfaceId = EmbeddedNodeIdSchema.parse("afmgd0000001") as SurfaceId;
      const figureId = EmbeddedNodeIdSchema.parse("affigmgd0001");
      const firstId = EmbeddedNodeIdSchema.parse("afmgdpin0001");
      const secondId = EmbeddedNodeIdSchema.parse("afmgdpin0002");

      const pendingResolvers = new Map<string, (url: string) => void>();
      const mediaPort: MediaPort = {
        context: "preview",
        resolve: (mediaId: string) =>
          new Promise<string>((resolve) => {
            pendingResolvers.set(mediaId, resolve);
          }),
        upload: async () => {
          throw new Error("Unexpected upload");
        },
      };

      const mounted = await mountRuntimeSlideshowSurface({
        documentContent: slideshowAnnotatedFigureDocument({
          surfaceId,
          figures: [
            {
              figureId,
              captionDisplay,
              source: { mode: "managed", mediaId: "corrupt-asset" },
              alt: `Managed corrupt figure (${captionDisplay})`,
              annotations: [
                { id: firstId, title: "First", caption: "First managed fallback", x: 25, y: 50 },
                { id: secondId, title: "Second", caption: "Second managed fallback", x: 75, y: 50 },
              ],
            },
          ],
        }),
        surfaceId,
        mediaPort,
      });

      await waitForCondition(() => pendingResolvers.has("corrupt-asset"));
      const harness = createVisualHarness({
        surfaceId,
        surfaceRoot: mounted.surfaceRoot,
        visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
        getMotionMode: () => "reduced-motion",
      });

      try {
        // Apply reduced-motion outline emphasis directly to the pending caption anchor.
        seek(harness.session, 1_400);
        const initialFirstCaption = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        expect(getComputedStyle(initialFirstCaption).outlineWidth, captionDisplay).toBe("3px");
        expect(getComputedStyle(initialFirstCaption).outlineOffset, captionDisplay).toBe("2px");

        // Resolve managed media to a corrupt data URL while PAUSED:
        // caption -> pin (with sentinel on caption in list mode) -> <img> error -> caption!
        requireFigureFixture(pendingResolvers.get("corrupt-asset"))(CORRUPT_IMAGE_DATA_URL);
        await waitForCondition(
          () =>
            mounted.surfaceRoot
              .querySelector('[role="alert"]')
              ?.textContent?.includes("Image unavailable") &&
            mounted.surfaceRoot.querySelectorAll("[data-pin]").length === 0,
        );

        expect(
          mounted.surfaceRoot.querySelector('[aria-label="Expand annotated figure"]'),
          captionDisplay,
        ).toBeNull();
        expect(anchorCount(mounted.surfaceRoot, firstId), captionDisplay).toBe(1);

        const roundtrippedCaption = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-annotation-id="${firstId}"]`,
        );
        if (captionDisplay === "list") {
          expect(roundtrippedCaption).toBe(initialFirstCaption);
        }
        expectVisibleAnchor(roundtrippedCaption, `${captionDisplay}: corrupt managed fallback`);
        // Critical check: inline 0px dispose sentinel must not override transferred 2px outlineOffset.
        expect(getComputedStyle(roundtrippedCaption).outlineWidth, captionDisplay).toBe("3px");
        expect(getComputedStyle(roundtrippedCaption).outlineOffset, captionDisplay).toBe("2px");

        // Recover by switching to a healthy managed asset while STILL paused.
        updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
          mode: "managed",
          mediaId: "healthy-asset",
        });
        await waitForCondition(() => pendingResolvers.has("healthy-asset"));
        requireFigureFixture(pendingResolvers.get("healthy-asset"))(twoToOneImageUrl());
        await waitForCondition(
          () =>
            mounted.surfaceRoot.querySelector(
              '.sc-course-annotated-figure__canvas[data-media-fit-ready="true"]',
            ) !== null && mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
        );

        expect(mounted.surfaceRoot.querySelector('[role="alert"]'), captionDisplay).toBeNull();
        expect(
          mounted.surfaceRoot.querySelector('[aria-label="Expand annotated figure"]'),
          captionDisplay,
        ).not.toBeNull();
        const recoveredPin = requiredElement<HTMLElement>(
          mounted.surfaceRoot,
          `[data-pin="${firstId}"]`,
        );
        expect(getComputedStyle(recoveredPin).outlineWidth, captionDisplay).toBe("3px");
        expect(getComputedStyle(recoveredPin).outlineOffset, captionDisplay).toBe("2px");

        // Dispose without intervening seek cleans up both pin and list caption sentinel cleanly.
        harness.dispose();
        await waitForCondition(() => getComputedStyle(recoveredPin).outlineStyle === "none");
        if (captionDisplay === "list") {
          expect(initialFirstCaption.style.outlineOffset).toBe("");
        }
      } finally {
        harness.dispose();
        mounted.dispose();
      }
    }
  });

  it("avoids stale resolved/error state on managed A->B->A and port removal/restoration", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("afaba0000001") as SurfaceId;
    const figureId = EmbeddedNodeIdSchema.parse("affigaba0001");
    const firstId = EmbeddedNodeIdSchema.parse("afabapin0001");

    const pendingByMediaId = new Map<
      string,
      Array<{ resolve: (url: string) => void; reject: (error: Error) => void }>
    >();
    const mediaPort: MediaPort = {
      context: "preview",
      resolve: vi.fn(
        (mediaId: string) =>
          new Promise<string>((resolve, reject) => {
            const entries = pendingByMediaId.get(mediaId) ?? [];
            entries.push({ resolve, reject });
            pendingByMediaId.set(mediaId, entries);
          }),
      ),
      upload: async () => {
        throw new Error("Unexpected upload");
      },
    };

    const documentContent = slideshowAnnotatedFigureDocument({
      surfaceId,
      figures: [
        {
          figureId,
          captionDisplay: "popover",
          source: { mode: "managed", mediaId: "media-A" },
          alt: "Managed A-B-A figure",
          annotations: [{ id: firstId, title: "Point", caption: "Point caption", x: 40, y: 50 }],
        },
      ],
    });

    const mounted = await mountRuntimeSlideshowSurface({
      documentContent,
      surfaceId,
      mediaPort,
    });

    try {
      await waitForCondition(() => (pendingByMediaId.get("media-A")?.length ?? 0) === 1);
      requireFigureFixture(requireFigureFixture(pendingByMediaId.get("media-A"))[0]).resolve(
        twoToOneImageUrl(),
      );
      await waitForCondition(
        () => mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
      );

      // A -> B (pending) -> A (pending): must NOT show stale A pins/URL.
      updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
        mode: "managed",
        mediaId: "media-B",
      });
      await waitForCondition(
        () =>
          mounted.surfaceRoot.querySelectorAll("[data-pin]").length === 0 &&
          (pendingByMediaId.get("media-B")?.length ?? 0) === 1,
      );

      updateFigureSourceInRuntimeEditor(mounted.editor, figureId, {
        mode: "managed",
        mediaId: "media-A",
      });
      await waitForCondition(() => (pendingByMediaId.get("media-A")?.length ?? 0) === 2);
      expect(mounted.surfaceRoot.querySelectorAll("[data-pin]")).toHaveLength(0);
      expect(mounted.surfaceRoot.querySelector('[role="status"]')?.textContent).toContain(
        "Loading image...",
      );

      // Resolve fresh A#2, then remove and restore the exact same mediaPort instance.
      requireFigureFixture(requireFigureFixture(pendingByMediaId.get("media-A"))[1]).resolve(
        twoToOneImageUrl(),
      );
      await waitForCondition(
        () => mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
      );

      mounted.rerenderMediaPort(null);
      await waitForCondition(() =>
        mounted.surfaceRoot
          .querySelector('[role="alert"]')
          ?.textContent?.includes("No media port configured."),
      );
      expect(mounted.surfaceRoot.querySelectorAll("[data-pin]")).toHaveLength(0);

      mounted.rerenderMediaPort(mediaPort);
      await waitForCondition(() => (pendingByMediaId.get("media-A")?.length ?? 0) === 3);
      expect(mounted.surfaceRoot.querySelectorAll("[data-pin]")).toHaveLength(0);
      expect(mounted.surfaceRoot.querySelector('[role="status"]')?.textContent).toContain(
        "Loading image...",
      );

      requireFigureFixture(requireFigureFixture(pendingByMediaId.get("media-A"))[2]).resolve(
        twoToOneImageUrl(),
      );
      await waitForCondition(
        () => mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
      );
    } finally {
      mounted.dispose();
    }
  });

  it("keeps anchor registration intact when a figure's runtime key changes before paused handoff", async () => {
    const surfaceId = EmbeddedNodeIdSchema.parse("afkey0000001") as SurfaceId;
    const figureId = EmbeddedNodeIdSchema.parse("affigkey0001");
    const nextFigureId = EmbeddedNodeIdSchema.parse("affigkey0002");
    const firstId = EmbeddedNodeIdSchema.parse("afkeypin0001");
    const secondId = EmbeddedNodeIdSchema.parse("afkeypin0002");

    const resolvers: Array<(url: string) => void> = [];
    const mediaPort: MediaPort = {
      context: "preview",
      resolve: () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
      upload: async () => {
        throw new Error("Unexpected upload");
      },
    };

    const doc = slideshowAnnotatedFigureDocument({
      surfaceId,
      figures: [
        {
          figureId,
          captionDisplay: "list",
          source: { mode: "managed", mediaId: "key-shift-media" },
          alt: "Figure whose runtime key changes",
          annotations: [
            { id: firstId, title: "First", caption: "First caption", x: 30, y: 50 },
            { id: secondId, title: "Second", caption: "Second caption", x: 70, y: 50 },
          ],
        },
      ],
    });

    const mounted = await mountRuntimeSlideshowSurface({
      documentContent: doc,
      surfaceId,
      mediaPort,
    });
    const harness = createVisualHarness({
      surfaceId,
      surfaceRoot: mounted.surfaceRoot,
      visualProgram: annotationVisualProgram(surfaceId, firstId, secondId),
      getMotionMode: () => "normal",
    });

    try {
      await waitForCondition(() => resolvers.length === 1);
      const initialCaption = requiredElement<HTMLElement>(
        mounted.surfaceRoot,
        `[data-annotation-id="${firstId}"]`,
      );
      expect(initialCaption).toHaveAttribute("data-presentation-availability", "withheld");
      expect(getComputedStyle(initialCaption).opacity).toBe("0");

      // Change the figure's id attr so figureKey changes id:affigkey0001 -> id:affigkey0002 while mounted.
      updateFigureIdInRuntimeEditor(mounted.editor, figureId, nextFigureId);
      await waitForCondition(() => resolvers.length === 2);

      // Resolve the new key's request while paused: handoff must still transfer withheld state to the pin.
      requireFigureFixture(resolvers[1])(twoToOneImageUrl());
      await waitForCondition(
        () => mounted.surfaceRoot.querySelector(`[data-pin="${firstId}"]`) !== null,
      );

      const firstPin = requiredElement<HTMLElement>(mounted.surfaceRoot, `[data-pin="${firstId}"]`);
      const firstPinBody = requiredElement<HTMLElement>(
        firstPin,
        ".sc-course-annotated-figure__pin-body",
      );
      expect(getComputedStyle(firstPin).opacity).toBe("0");
      expect(getComputedStyle(firstPin).pointerEvents).toBe("none");
      expect(firstPinBody).toHaveAttribute("aria-hidden", "true");
      expect(firstPinBody).toHaveAttribute("inert");
    } finally {
      harness.dispose();
      mounted.dispose();
    }
  });
});

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Expected an element for ${selector}.`);
  return element;
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for browser state.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function waitForFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function twoToOneImageUrl(): string {
  return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='200'%3E%3Crect width='400' height='200' fill='%2300A689'/%3E%3C/svg%3E";
}

function annotationVisualProgram(
  surfaceId: EmbeddedNodeId,
  firstId: EmbeddedNodeId,
  secondId: EmbeddedNodeId,
): CompiledSurfacePresentationVisualProgram {
  const transition = Object.freeze({
    kind: "fade" as const,
    durationMs: 500,
    easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
  });
  const targets: Array<readonly [EmbeddedNodeId, CompiledVisualTarget]> = [
    [firstId, Object.freeze({ targetId: firstId, initialVisibility: "withheld" as const })],
    [secondId, Object.freeze({ targetId: secondId, initialVisibility: "visible" as const })],
  ];
  return Object.freeze({
    surfaceId,
    durationMs: 2_000,
    targetById: new Map(targets),
    segments: Object.freeze([
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("reveal000001"),
        targetId: firstId,
        startMs: 500,
        endMs: 1_000,
        visual: Object.freeze({ kind: "reveal" as const, transition }),
      }),
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("hide00000001"),
        targetId: secondId,
        startMs: 500,
        endMs: 1_000,
        visual: Object.freeze({ kind: "hide" as const, transition }),
      }),
      Object.freeze({
        id: EmbeddedDataIdSchema.parse("emphasize001"),
        targetId: firstId,
        startMs: 1_100,
        endMs: 1_600,
        visual: Object.freeze({
          kind: "emphasize" as const,
          effect: "pulse" as const,
          durationMs: 500,
          easing: Object.freeze({ kind: "preset" as const, preset: "linear" as const }),
        }),
      }),
    ]),
  });
}

function createVisualHarness({
  surfaceId,
  surfaceRoot,
  visualProgram,
  getMotionMode,
}: {
  readonly surfaceId: EmbeddedNodeId;
  readonly surfaceRoot: HTMLElement;
  readonly visualProgram: CompiledSurfacePresentationVisualProgram;
  readonly getMotionMode: () => "normal" | "reduced-motion";
}) {
  const session = createPresentationPlaybackSession({
    timeline: Object.freeze({
      surfaceId,
      durationMs: visualProgram.durationMs,
      cues: Object.freeze([]),
      waits: Object.freeze([]),
    }),
    monotonicClock: {
      nowMs: () => 0,
      subscribe: () => () => undefined,
    },
    cueExecutor: {
      execute: async () => Object.freeze({ kind: "succeeded" as const }),
    },
    gatePort: {
      waitUntilSatisfied: async () => undefined,
    },
    autoAdvance: false,
  });
  const visualRuntime = createPresentationVisualRuntime({
    visualProgram,
    layerTracks: [],
    session,
    renderer: createPresentationVisualStateRenderer({
      resolver: createVisualTargetResolver(surfaceRoot),
      driver: createAnimeVisualAnimationDriver(),
    }),
    getMotionMode,
  });
  return {
    session,
    dispose() {
      visualRuntime.dispose();
      session.dispose();
    },
  };
}

function seek(session: ReturnType<typeof createPresentationPlaybackSession>, timeMs: number): void {
  const result = session.resolveSeekPosition(timeMs);
  if (result.isErr()) throw new Error(`Expected seek, received ${result.error.reason}.`);
  session.seek(result.value);
}

function anchorCount(rootNode: ParentNode, targetId: EmbeddedNodeId): number {
  return rootNode.querySelectorAll(
    `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${CSS.escape(targetId)}"]`,
  ).length;
}

function expectVisibleAnchor(element: HTMLElement, label: string): void {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  expect(style.display, `${label}: display`).not.toBe("none");
  expect(style.visibility, `${label}: visibility`).toBe("visible");
  expect(rect.width, `${label}: width`).toBeGreaterThan(20);
  expect(rect.height, `${label}: height`).toBeGreaterThan(20);
}

interface AnnotatedFigureFixtureSpec {
  readonly figureId: EmbeddedNodeId;
  readonly captionDisplay: "list" | "popover";
  readonly source: AnnotatedFigureSource;
  readonly alt: string;
  readonly annotations: ReadonlyArray<{
    readonly id: EmbeddedNodeId;
    readonly title: string;
    readonly caption: string;
    readonly href?: string;
    readonly x: number;
    readonly y: number;
  }>;
}

function annotatedFigureNodeJson(figure: AnnotatedFigureFixtureSpec): JSONContent {
  return {
    type: ANNOTATED_FIGURE_NODE,
    attrs: {
      id: figure.figureId,
      data: emptyAnnotatedFigureData({
        source: figure.source,
        alt: figure.alt,
        captionDisplay: figure.captionDisplay,
      }),
    },
    content: [
      { type: ANNOTATED_FIGURE_CANVAS_NODE },
      {
        type: ANNOTATED_FIGURE_LEGEND_NODE,
        content: figure.annotations.map((annotation) => ({
          type: ANNOTATED_FIGURE_ANNOTATION_NODE,
          attrs: {
            id: annotation.id,
            title: annotation.title,
            x: annotation.x,
            y: annotation.y,
          },
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: annotation.caption,
                  ...(annotation.href
                    ? { marks: [{ type: "link", attrs: { href: annotation.href } }] }
                    : {}),
                },
              ],
            },
          ],
        })),
      },
    ],
  };
}

function slideshowAnnotatedFigureDocument({
  surfaceId,
  figures,
}: {
  readonly surfaceId: SurfaceId;
  readonly figures: ReadonlyArray<AnnotatedFigureFixtureSpec>;
}): JSONContent {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((child) => child.type === "region");
  if (!region) throw new Error("Slide content fixture is missing its Region.");
  region.content = [createLayerWithContent(figures.map(annotatedFigureNodeJson))];
  assignFixtureIds(surface);

  const documentContent = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Annotated Figure Runtime Media",
  });
  const courseDocument = documentContent.content?.[0];
  if (!courseDocument) throw new Error("Expected courseDocument.");
  const courseSection = courseDocument.content?.find((child) => child.type === "courseSection");
  if (!courseSection) throw new Error("Expected courseSection.");
  courseDocument.content = [courseSection, surface];
  return documentContent;
}

function assignFixtureIds(node: JSONContent): void {
  if (node.type !== "text") {
    node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
  }
  for (const child of node.content ?? []) assignFixtureIds(child);
}

async function mountRuntimeSlideshowSurface({
  documentContent,
  surfaceId,
  mediaPort,
}: {
  readonly documentContent: JSONContent;
  readonly surfaceId: SurfaceId;
  readonly mediaPort: MediaPort | null;
}) {
  const host = document.createElement("div");
  host.style.cssText = "width:1024px;height:576px;";
  document.body.append(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  const editorRef: { current: TiptapEditor | null } = { current: null };
  const initialContent = structuredClone(documentContent);

  const renderWithPort = (currentPort: MediaPort | null) => {
    root.render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <div
          className="sc-slideshow-player__viewport"
          style={{ width: 1024, height: 576, padding: 0 }}
        >
          <div className="sc-slideshow-player__canvas" style={{ width: 1024, height: 576 }}>
            <ScaffoldServicesProvider ports={{ media: currentPort }}>
              <CourseDocumentRuntimeRenderer
                composition={scaffoldApplication.runtime}
                initialContent={initialContent}
                visibleSurfaceId={surfaceId}
                onReady={(readyEditor) => {
                  editorRef.current = readyEditor;
                  mountedEditors.push(readyEditor);
                }}
              />
            </ScaffoldServicesProvider>
          </div>
        </div>
      </CourseThemeProvider>,
    );
  };

  renderWithPort(mediaPort);

  await waitForCondition(
    () =>
      editorRef.current !== null &&
      host.querySelector(`[data-node="surface"][data-id="${surfaceId}"]`) !== null &&
      host.querySelector(".sc-course-annotated-figure") !== null,
  );
  const surfaceRoot = requiredElement<HTMLElement>(
    host,
    `[data-node="surface"][data-id="${surfaceId}"]`,
  );
  let disposed = false;
  return {
    editor: requireFigureFixture(editorRef.current),
    host,
    surfaceRoot,
    rerenderMediaPort(nextPort: MediaPort | null) {
      renderWithPort(nextPort);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.unmount();
      editorRef.current?.destroy();
      host.remove();
    },
  };
}

function updateFigureSourceInRuntimeEditor(
  editor: TiptapEditor,
  figureId: EmbeddedNodeId,
  nextSource: AnnotatedFigureSource,
): void {
  let figurePos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === ANNOTATED_FIGURE_NODE && node.attrs["id"] === figureId) {
      figurePos = pos;
      return false;
    }
    return true;
  });
  if (figurePos < 0) throw new Error(`Expected annotated figure "${figureId}".`);
  const node = editor.state.doc.nodeAt(figurePos);
  if (!node) throw new Error(`Missing annotated figure node at ${figurePos}.`);
  editor.view.dispatch(
    editor.state.tr
      .setNodeMarkup(figurePos, undefined, {
        ...node.attrs,
        data: { ...node.attrs["data"], source: nextSource },
      })
      .setMeta("studentGuard", "allow"),
  );
}

function updateFigureIdInRuntimeEditor(
  editor: TiptapEditor,
  figureId: EmbeddedNodeId,
  nextFigureId: EmbeddedNodeId,
): void {
  let figurePos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === ANNOTATED_FIGURE_NODE && node.attrs["id"] === figureId) {
      figurePos = pos;
      return false;
    }
    return true;
  });
  if (figurePos < 0) throw new Error(`Expected annotated figure "${figureId}".`);
  const node = editor.state.doc.nodeAt(figurePos);
  if (!node) throw new Error(`Missing annotated figure node at ${figurePos}.`);
  editor.view.dispatch(
    editor.state.tr
      .setNodeMarkup(figurePos, undefined, {
        ...node.attrs,
        id: nextFigureId,
      })
      .setMeta("studentGuard", "allow"),
  );
}
