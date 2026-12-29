import { requirePresent } from "../../require-present.test-helper";
import { useDragDropManager } from "@dnd-kit/react";
import { DragDropManager, Draggable, Feedback, StyleInjector } from "@dnd-kit/dom";
import { fireEvent } from "@testing-library/react";
import { StrictMode, useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { TestInteractionDragEnvironment } from "../testing/TestInteractionDragEnvironment";
import type { DragCancellationReason } from "../model/interaction-drag-event";
import "@/styles/globals.css";

import { InteractionDragSession, useInteractionDragSession } from "./InteractionDragSession";
import { InteractionDragEnvironmentProvider } from "./interaction-drag-environment";
import { useInteractionDragSource } from "./use-interaction-drag-source";
import { useInteractionDropTarget } from "./use-interaction-drop-target";

type EnvironmentMode = "unscoped" | "pending" | "ready";

interface LifecycleHarness {
  readonly cancellations: DragCancellationReason[];
  readonly endings: string[];
  readonly mountHost: HTMLElement;
  readonly overlayHost: HTMLElement;
  readonly rendered: RenderResult;
  dispose(): Promise<void>;
  overlay(): HTMLElement | null;
  removeSource(): void;
  setPayloads(active: unknown, over: unknown): void;
  source(): HTMLButtonElement | null;
  sourceShape(): HTMLElement | null;
  waitForIdle(): Promise<void>;
}

const mounted: LifecycleHarness[] = [];
let restoreReducedMotion: (() => void) | null = null;

it("keeps preloaded drag CSS as the only stylesheet during activation in an iframe", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);

  try {
    const ownerDocument = frame.contentDocument;
    const ownerWindow = frame.contentWindow;
    if (!ownerDocument || !ownerWindow) throw new Error("Expected an attached iframe document.");

    const sourceElement = ownerDocument.createElement("button");
    ownerDocument.body.append(sourceElement);
    const style = ownerDocument.createElement("style");
    style.textContent = "button { touch-action: none; }";
    ownerDocument.head.append(style);
    const rules = "button { color: rgb(12, 34, 56); }";

    for (const external of [false, true]) {
      const manager = new DragDropManager({ plugins: [StyleInjector.configure({ external })] });
      try {
        const injector = manager.registry.plugins.get(StyleInjector);
        if (!injector) throw new Error("Expected the configured drag style injector.");
        injector.register(rules, { retain: true });
        injector.addRoot(ownerDocument);
        injector.addRoot(document);
        const source = new Draggable({ id: "iframe-source", element: sourceElement }, manager);
        source.register();
        const outerStyles = Array.from(document.styleSheets);
        const frameStyles = Array.from(ownerDocument.styleSheets);
        manager.actions.start({ source, coordinates: { x: 0, y: 0 } });
        await animationFrames(2);
        if (external) {
          expect(Array.from(document.styleSheets)).toEqual(outerStyles);
          expect(Array.from(ownerDocument.styleSheets)).toEqual(frameStyles);
          expect(ownerWindow.getComputedStyle(sourceElement).touchAction).toBe("none");
        } else {
          expect(ownerWindow.getComputedStyle(sourceElement).color).toBe("rgb(12, 34, 56)");
        }
      } finally {
        manager.destroy();
      }
    }
  } finally {
    frame.remove();
  }
});

afterEach(async () => {
  while (mounted.length > 0) await requirePresent(mounted.pop()).dispose();
  restoreReducedMotion?.();
  restoreReducedMotion = null;
});

describe("InteractionDragSession browser lifecycle", () => {
  it("keeps a rotated coordinate-root ancestor from publishing a ready source", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready", {
      ancestorRotate: "15deg",
    });
    mounted.push(harness);

    const source = requiredSource(harness);
    expect(source).toHaveAttribute("aria-disabled", "true");
    await startPointerDrag(source);
    expect(harness.overlay()).toBeNull();
    expect(harness.endings).toEqual([]);
  });

  it("cancels without committing when an active transform chain becomes unsupported", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);

    await startPointerDrag(requiredSource(harness));
    expect(harness.overlay()).not.toBeNull();
    harness.mountHost.style.transform = "rotate(15deg)";
    await harness.waitForIdle();

    expect(harness.cancellations).toEqual(["environment-lost"]);
    expect(harness.endings).toEqual([]);
  });

  it("gates unscoped and pending sources until a ready owner environment exists", async () => {
    await page.viewport(900, 700);
    for (const mode of ["unscoped", "pending"] as const) {
      const harness = await mountLifecycleHarness(mode);
      mounted.push(harness);
      const source = requiredSource(harness);
      expect(source).toHaveAttribute("aria-disabled", "true");

      await startPointerDrag(source);
      expect(harness.overlay()).toBeNull();
      expect(harness.sourceShape()).not.toHaveAttribute("data-interaction-drag-placeholder");
      expect(harness.cancellations).toEqual([]);
      await harness.dispose();
      mounted.pop();
    }

    const ready = await mountLifecycleHarness("ready");
    mounted.push(ready);
    const source = requiredSource(ready);
    expect(source).toHaveAttribute("aria-disabled", "false");
    await startPointerDrag(source);
    expect(ready.overlay()).not.toBeNull();
    expect(ready.sourceShape()).toHaveAttribute("data-interaction-drag-placeholder", "");
    await userEvent.keyboard("{Escape}");
    await ready.waitForIdle();
  });

  it("cancels on Escape with cleanup, focus restoration, and a live announcement", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    const source = requiredSource(harness);
    source.focus({ preventScroll: true });

    await startPointerDrag(source);
    await waitFor(() => announcementText(harness.overlayHost).includes("Picked up Alpha"));
    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();

    expect(harness.cancellations).toContain("escape");
    expect(document.activeElement).toBe(source);
    expect(harness.sourceShape()).not.toHaveAttribute("data-interaction-drag-placeholder");
    await waitFor(() => announcementText(harness.overlayHost).includes("Cancelled moving Alpha"));
  });

  it("cancels on owner-window blur and clears the active presentation", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    const source = requiredSource(harness);
    source.focus({ preventScroll: true });

    await startPointerDrag(source);
    window.dispatchEvent(new Event("blur"));
    await harness.waitForIdle();

    expect(harness.cancellations).toEqual(["owner-window-blur"]);
    expect(harness.sourceShape()).not.toHaveAttribute("data-interaction-drag-placeholder");
    expect(harness.overlay()).toBeNull();
  });

  it("cancels and clears presentation when the source or owner environment disappears", async () => {
    await page.viewport(900, 700);
    const sourceRemoval = await mountLifecycleHarness("ready");
    mounted.push(sourceRemoval);
    await startPointerDrag(requiredSource(sourceRemoval));
    sourceRemoval.removeSource();
    await sourceRemoval.waitForIdle();
    expect(sourceRemoval.source()).toBeNull();
    expect(sourceRemoval.cancellations).toEqual(["source-removed"]);
    expect(sourceRemoval.mountHost.querySelector("[data-interaction-drag-placeholder]")).toBeNull();
    expect(sourceRemoval.overlay()).toBeNull();

    const environmentLoss = await mountLifecycleHarness("ready");
    mounted.push(environmentLoss);
    const liveSource = requiredSource(environmentLoss);
    await startPointerDrag(liveSource);
    environmentLoss.overlayHost.remove();
    await movePointer({ x: 340, y: 230 });
    await environmentLoss.waitForIdle();
    expect(environmentLoss.cancellations).toEqual(["environment-lost"]);
    expect(environmentLoss.sourceShape()).not.toHaveAttribute("data-interaction-drag-placeholder");
  });

  it("cancels once on overlay and session replacement and preserves deliberate focus in StrictMode", async () => {
    await page.viewport(900, 700);
    const managers = new Set<DragDropManager>();
    const harness = await mountLifecycleHarness("ready", {
      replaceOverlay: true,
      captureManager: (manager) => managers.add(manager),
    });
    mounted.push(harness);
    const manager = requirePresent([...managers][0]);
    const destroy = vi.spyOn(manager.registry.draggables, "destroy");
    expect(manager.registry.draggables.has("lifecycle-source")).toBe(true);
    const source = requiredSource(harness);
    source.focus();
    await startPointerDrag(source);
    expect(harness.overlay()).not.toBeNull();

    const external = requiredElement<HTMLButtonElement>(harness.mountHost, "[data-external-focus]");
    external.focus();
    fireEvent.click(harness.rendered.getByText("Replace overlay").element());
    await animationFrames(8);

    expect(harness.cancellations).toEqual(["unmount"]);
    expect(harness.endings).toEqual([]);
    expect(harness.overlay()).toBeNull();
    expect(external).toHaveFocus();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect([...manager.registry.draggables]).toEqual([]);
    expect([...manager.registry.droppables]).toEqual([]);
    expect(managers.size).toBe(2);
    const register = vi.spyOn(manager.registry.draggables, "register");
    const unregister = vi.spyOn(manager.registry.draggables, "unregister");
    await movePointer({ x: 340, y: 230 });
    finishPointerDrag({ x: 340, y: 230 });
    await animationFrames(2);
    expect(register).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(harness.cancellations).toEqual(["unmount"]);
    expect(external).toHaveFocus();
  });

  it("uses source geometry while a distinct handle activates the drag", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);

    await startPointerDrag(requiredSource(harness));
    const overlay = requiredElement<HTMLElement>(
      harness.overlayHost,
      "[data-interaction-drag-overlay]",
    );

    expect(harness.sourceShape()).toHaveAttribute("data-interaction-drag-placeholder", "");
    expect(overlay.style.width).toBe("100px");
    expect(overlay.style.height).toBe("56px");

    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();
  });

  it("scopes the portalled Feedback rules to the session overlay", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    const overlay = requiredElement<HTMLElement>(harness.overlayHost, "[data-dnd-overlay]");
    expect(getComputedStyle(overlay).display).toBe("none");

    // This host contains both the Scaffold portal and unrelated drag markup.
    const unrelated = document.createElement("div");
    unrelated.setAttribute("data-dnd-dragging", "true");
    harness.overlayHost.append(unrelated);
    const styleSheets = Array.from(document.styleSheets);
    const adoptedSheets = Array.from(document.adoptedStyleSheets);

    await startPointerDrag(requiredSource(harness));
    await waitFor(() => overlay.hasAttribute("data-dnd-dragging"));
    expect(getComputedStyle(overlay).position).toBe("fixed");
    expect(getComputedStyle(overlay).pointerEvents).toBe("none");
    expect(getComputedStyle(unrelated).position).toBe("static");
    expect(Array.from(document.styleSheets)).toEqual(styleSheets);
    expect(Array.from(document.adoptedStyleSheets)).toEqual(adoptedSheets);

    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();
    await waitFor(() => !overlay.hasAttribute("data-dnd-dragging"));
    expect(getComputedStyle(overlay).display).toBe("none");
    await harness.dispose();
    expect(overlay.isConnected).toBe(false);
  });

  it("hands overlay translation from drag styles to the vendor drop animation", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    const overlay = requiredElement<HTMLElement>(harness.overlayHost, "[data-dnd-overlay]");

    Object.assign(overlay.style, {
      top: "1px",
      right: "2px",
      bottom: "3px",
      left: "4px",
      pointerEvents: "auto",
      transform: "scale(2)",
      translate: "5px",
    });

    await startPointerDrag(requiredSource(harness));
    await waitFor(() => overlay.hasAttribute("data-dnd-dragging"));
    const style = getComputedStyle(overlay);
    expect(style.top).toBe(overlay.style.getPropertyValue("--dnd-top"));
    expect(style.left).toBe(overlay.style.getPropertyValue("--dnd-left"));
    expect(overlay.computedStyleMap().get("right")?.toString()).toBe("auto");
    expect(overlay.computedStyleMap().get("bottom")?.toString()).toBe("auto");
    expect(style.pointerEvents).toBe("none");
    expect(style.transform).toBe("none");

    const target = requiredElement<HTMLElement>(harness.mountHost, "[data-lifecycle-target]");
    const destination = centerOf(target.getBoundingClientRect());
    await movePointer(destination);
    expect(style.translate).not.toBe("5px");

    finishPointerDrag(destination);
    await waitFor(() => overlay.hasAttribute("data-dnd-dropping"));
    expect(overlay).toHaveAttribute("data-dnd-dragging");
    const animation = requirePresent(
      overlay
        .getAnimations()
        .find(
          ({ effect }) =>
            effect instanceof KeyframeEffect &&
            effect.getKeyframes().some((keyframe) => "translate" in keyframe),
        ),
    );
    animation.pause();
    animation.currentTime = 0;
    const start = style.translate;
    animation.currentTime = 80;
    expect(style.translate).not.toBe(start);
    expect(style.translate).not.toBe("5px");
    animation.finish();

    await harness.waitForIdle();
    await waitFor(() => !overlay.hasAttribute("data-dnd-dragging"));
    expect(overlay).not.toHaveAttribute("data-dnd-dropping");
    expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
  });

  it("scopes keyboard Feedback to the lifted source and its vendor placeholder", async () => {
    await page.viewport(900, 700);
    const managers: DragDropManager[] = [];
    const harness = await mountLifecycleHarness("ready", {
      profile: "pointer-keyboard",
      captureManager: (manager) => managers.push(manager),
    });
    mounted.push(harness);

    // Exercise Feedback's source path when an overlay is unavailable.
    const manager = requirePresent(managers.at(-1));
    const feedback = requirePresent(manager.registry.plugins.get(Feedback));
    feedback.overlay = undefined;
    const source = requiredSource(harness);
    const shape = requirePresent(harness.sourceShape());
    shape.style.margin = "6px";
    shape.style.translate = "2px";
    shape.style.transition = "translate 3s";
    source.style.pointerEvents = "auto";
    source.focus();

    await userEvent.keyboard(" ");
    await waitFor(() => shape.hasAttribute("data-dnd-dragging"));
    const placeholder = requiredElement<HTMLElement>(harness.mountHost, "[data-dnd-placeholder]");
    expect(getComputedStyle(placeholder).visibility).toBe("hidden");
    expect(getComputedStyle(placeholder).transitionDuration).toBe("3s");
    placeholder.style.removeProperty("transition");
    expect(getComputedStyle(placeholder).transitionDuration).toBe("0s");
    expect(getComputedStyle(shape).position).toBe("fixed");
    expect(getComputedStyle(shape).margin).toBe("0px");
    expect(getComputedStyle(shape).transitionDuration).toBe("0s");
    expect(getComputedStyle(source).pointerEvents).toBe("none");
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => getComputedStyle(shape).translate !== "2px");
    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();

    expect(placeholder.isConnected).toBe(false);
    expect(getComputedStyle(shape).position).toBe("absolute");
    expect(getComputedStyle(shape).margin).toBe("6px");
    expect(getComputedStyle(source).pointerEvents).toBe("auto");
    expect(source).toHaveFocus();
    await harness.dispose();
    expect(shape).not.toHaveAttribute("data-scaffold-drag-feedback");
  });

  it("reports unmount cancellation and leaves no session presentation behind", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    await startPointerDrag(requiredSource(harness));
    expect(harness.overlay()).not.toBeNull();

    await harness.rendered.unmount();
    await animationFrames(1);

    expect(harness.cancellations).toEqual(["unmount"]);
    expect(harness.mountHost.querySelector("[data-interaction-drag-placeholder]")).toBeNull();
    expect(harness.overlay()).toBeNull();
  });

  it("removes preview and drop motion while completing a reduced-motion drag", async () => {
    await page.viewport(900, 700);
    restoreReducedMotion = emulateReducedMotionPreference();
    const harness = await mountLifecycleHarness("ready");
    mounted.push(harness);
    await waitFor(
      () =>
        requiredElement<HTMLElement>(harness.mountHost, "[data-reduced-motion]").dataset
          .reducedMotion === "true",
    );

    await startPointerDrag(requiredSource(harness));
    expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    const overlay = requiredElement<HTMLElement>(
      harness.overlayHost,
      "[data-interaction-drag-overlay]",
    );
    const previewBeforeMove = overlay.getBoundingClientRect();
    const overlayStyle = window.getComputedStyle(overlay);
    expect(durationsAreZero(overlayStyle.transitionDuration)).toBe(true);
    expect(durationsAreZero(overlayStyle.animationDuration)).toBe(true);
    expect(harness.overlayHost.getAnimations({ subtree: true })).toHaveLength(0);

    const destination = centerOf(
      requiredElement<HTMLElement>(
        harness.mountHost,
        "[data-lifecycle-target]",
      ).getBoundingClientRect(),
    );
    await movePointer(destination);
    const previewAfterMove = overlay.getBoundingClientRect();
    expect(Math.abs(previewAfterMove.left - previewBeforeMove.left)).toBeGreaterThan(1);
    expect(Math.abs(previewAfterMove.top - previewBeforeMove.top)).toBeGreaterThan(1);
    expect(harness.overlayHost.getAnimations({ subtree: true })).toHaveLength(0);

    finishPointerDrag(destination);
    await animationFrames(1);
    expect(harness.overlayHost.getAnimations({ subtree: true })).toHaveLength(0);
    await harness.waitForIdle();
    expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
    expect(harness.cancellations).toEqual([]);
  });

  it("restores keyboard focus to a handle hidden by placeholder presentation after cancel settles", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready", {
      hideSourceWhilePlaceholder: true,
      profile: "pointer-keyboard",
    });
    mounted.push(harness);
    const source = requiredSource(harness);
    source.focus({ preventScroll: true });
    expect(document.activeElement).toBe(source);

    await userEvent.keyboard(" ");
    await waitFor(() => harness.overlay() !== null);
    expect(getComputedStyle(source).visibility).toBe("hidden");

    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard("{Escape}");
    await harness.waitForIdle();

    expect(harness.cancellations).toContain("escape");
    expect(getComputedStyle(source).visibility).toBe("visible");
    expect(document.activeElement).toBe(source);
  });

  it("restores keyboard focus to a remounted handle with the same source id after drop", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready", {
      collisionPolicy: "closest-center",
      hideSourceWhilePlaceholder: true,
      profile: "pointer-keyboard",
      remountSourceOnEnd: true,
    });
    mounted.push(harness);
    const initialSource = requiredSource(harness);
    initialSource.focus({ preventScroll: true });

    await userEvent.keyboard(" ");
    await waitFor(() => harness.overlay() !== null);
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard(" ");
    await harness.waitForIdle();

    expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
    const replacementSource = requiredSource(harness);
    expect(replacementSource).not.toBe(initialSource);
    expect(replacementSource.getAttribute("data-lifecycle-source-generation")).toBe("1");
    expect(document.activeElement).toBe(replacementSource);
  });

  it("preserves focus when onEnd intentionally focuses another control", async () => {
    await page.viewport(900, 700);
    const harness = await mountLifecycleHarness("ready", {
      collisionPolicy: "closest-center",
      focusExternalControlOnEnd: true,
      hideSourceWhilePlaceholder: true,
      profile: "pointer-keyboard",
    });
    mounted.push(harness);
    const source = requiredSource(harness);
    const externalControl = requiredElement<HTMLButtonElement>(
      harness.mountHost,
      "[data-lifecycle-external-control]",
    );
    source.focus({ preventScroll: true });

    await userEvent.keyboard(" ");
    await waitFor(() => harness.overlay() !== null);
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.keyboard(" ");
    await harness.waitForIdle();
    await animationFrames(8);

    expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
    expect(document.activeElement).toBe(externalControl);
  });
});

const validSourcePayload = { dragKind: "test-card", title: "Alpha" };
const validTargetPayload = { dragKind: "test-card", title: "Destination" };

describe("InteractionDragSession payload boundary", () => {
  it.each([
    ["missing", undefined],
    ["malformed", { dragKind: "test-card", title: 42 }],
    ["wrong feature", { dragKind: "other-card", title: "Alpha" }],
  ])("rejects %s payloads and allows a subsequent valid drag", async (_case, invalid) => {
    await page.viewport(900, 700);
    const starts: string[] = [];
    const movesOver: string[] = [];
    const dropChecks: string[] = [];
    const candidates: string[] = [];
    const harness = await mountLifecycleHarness("ready", {
      collisionPolicy: "feature-resolver",
      payloadEvents: { starts, movesOver, dropChecks, candidates },
    });
    mounted.push(harness);
    const source = requiredSource(harness);
    const destination = centerOf(
      requiredElement<HTMLElement>(
        harness.mountHost,
        "[data-lifecycle-target]",
      ).getBoundingClientRect(),
    );

    harness.setPayloads(invalid, validTargetPayload);
    await startPointerDrag(source);
    expect(harness.overlay()).toBeNull();
    finishPointerDrag(destination);
    await harness.waitForIdle();
    expect(starts).toEqual([]);
    expect(harness.endings).toEqual([]);
    expect(dropChecks).toEqual([]);

    harness.setPayloads(validSourcePayload, invalid);
    await startPointerDrag(source);
    expect(harness.overlay()).toHaveTextContent("Alpha");
    await movePointer(destination);
    finishPointerDrag(destination);
    await harness.waitForIdle();
    expect(starts).toEqual(["Alpha"]);
    expect(dropChecks).toEqual([]);
    expect(candidates).toEqual([]);
    expect(movesOver).toEqual([]);
    expect(harness.endings).toEqual([]);
    expect(harness.cancellations).toEqual(["invalid-drop"]);

    harness.setPayloads(validSourcePayload, validTargetPayload);
    await startPointerDrag(source);
    await movePointer(destination);
    await waitFor(() => movesOver.includes("Destination"));
    finishPointerDrag(destination);
    await harness.waitForIdle();
    expect(dropChecks).toContain("Destination");
    expect(candidates).toContain("Destination");
    expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
  });

  it.each([
    ["source", "scroll"],
    ["target", "resize"],
  ])("revalidates a %s registration before replaying movement on %s", async (role, eventType) => {
    await page.viewport(900, 700);
    const movesOver: string[] = [];
    const harness = await mountLifecycleHarness("ready", {
      payloadEvents: { starts: [], movesOver, dropChecks: [], candidates: [] },
    });
    mounted.push(harness);
    const destination = centerOf(
      requiredElement<HTMLElement>(
        harness.mountHost,
        "[data-lifecycle-target]",
      ).getBoundingClientRect(),
    );
    await startPointerDrag(requiredSource(harness));
    await movePointer(destination);
    await waitFor(() => movesOver.includes("Destination"));
    harness.setPayloads(
      role === "source" ? undefined : validSourcePayload,
      role === "target" ? undefined : validTargetPayload,
    );
    movesOver.length = 0;
    const eventTarget = eventType === "scroll" ? document : window;
    eventTarget.dispatchEvent(new Event(eventType));
    await animationFrames(3);
    expect(movesOver).toEqual([]);
    if (role === "target") finishPointerDrag(destination);
    await harness.waitForIdle();
    expect(harness.endings).toEqual([]);
    expect(harness.cancellations).toEqual(["invalid-drop"]);
  });

  it.each(["pointer", "keyboard"])(
    "rejects a different valid source under the same registration id on %s drop",
    async (input) => {
      await page.viewport(900, 700);
      const movesOver: string[] = [];
      const harness = await mountLifecycleHarness("ready", {
        collisionPolicy: "closest-center",
        payloadEvents: { starts: [], movesOver, dropChecks: [], candidates: [] },
        profile: "pointer-keyboard",
      });
      mounted.push(harness);
      const source = requiredSource(harness);
      const destination = centerOf(
        requiredElement<HTMLElement>(
          harness.mountHost,
          "[data-lifecycle-target]",
        ).getBoundingClientRect(),
      );
      const lift = async () => {
        source.focus();
        if (input === "keyboard") {
          await userEvent.keyboard(" ");
          await waitFor(() => harness.overlay() !== null);
          await userEvent.keyboard("{ArrowRight}");
        } else {
          await startPointerDrag(source);
          await movePointer(destination);
        }
        await waitFor(() => movesOver.includes("Destination"));
      };
      const drop = async () => {
        if (input === "keyboard") await userEvent.keyboard(" ");
        else finishPointerDrag(destination);
        await harness.waitForIdle();
      };

      await lift();
      harness.setPayloads({ ...validSourcePayload, title: "Replacement" }, validTargetPayload);
      expect(harness.overlay()?.textContent ?? "").not.toContain("Replacement");
      await drop();
      expect(harness.endings).toEqual([]);
      expect(harness.cancellations).toEqual(["invalid-drop"]);
      expect(document.activeElement).toBe(source);

      harness.setPayloads(validSourcePayload, validTargetPayload);
      movesOver.length = 0;
      await lift();
      harness.setPayloads({ ...validSourcePayload }, { ...validTargetPayload });
      await drop();
      expect(harness.endings).toEqual(["lifecycle-source:lifecycle-target"]);
      expect(harness.cancellations).toEqual(["invalid-drop"]);
    },
  );

  it.each(["source", "target"])(
    "rejects a %s payload invalidated after collision selection",
    async (role) => {
      await page.viewport(900, 700);
      const movesOver: string[] = [];
      const harness = await mountLifecycleHarness("ready", {
        payloadEvents: { starts: [], movesOver, dropChecks: [], candidates: [] },
      });
      mounted.push(harness);
      const destination = centerOf(
        requiredElement<HTMLElement>(
          harness.mountHost,
          "[data-lifecycle-target]",
        ).getBoundingClientRect(),
      );

      await startPointerDrag(requiredSource(harness));
      await movePointer(destination);
      await waitFor(() => movesOver.includes("Destination"));
      harness.setPayloads(
        role === "source" ? undefined : validSourcePayload,
        role === "target" ? undefined : validTargetPayload,
      );
      finishPointerDrag(destination);
      await harness.waitForIdle();
      expect(harness.endings).toEqual([]);
      expect(harness.cancellations).toEqual(["invalid-drop"]);
    },
  );
});

interface PayloadEvents {
  readonly starts: string[];
  readonly movesOver: string[];
  readonly dropChecks: string[];
  readonly candidates: string[];
}

interface LifecycleHarnessOptions {
  readonly ancestorRotate?: string;
  readonly captureManager?: (manager: DragDropManager) => void;
  readonly collisionPolicy?: "closest-center" | "pointer" | "feature-resolver";
  readonly payloadEvents?: PayloadEvents;
  readonly focusExternalControlOnEnd?: boolean;
  readonly hideSourceWhilePlaceholder?: boolean;
  readonly profile?: "pointer" | "pointer-keyboard";
  readonly remountSourceOnEnd?: boolean;
  readonly replaceOverlay?: boolean;
}

async function mountLifecycleHarness(
  mode: EnvironmentMode,
  options: LifecycleHarnessOptions = {},
): Promise<LifecycleHarness> {
  const mountHost = document.createElement("div");
  mountHost.style.cssText =
    "position: absolute; left: 80px; top: 64px; width: 620px; height: 420px";
  if (options.ancestorRotate) mountHost.style.rotate = options.ancestorRotate;
  const root = document.createElement("div");
  root.style.cssText =
    "position: relative; width: 520px; height: 320px; border: 1px solid transparent";
  const reactElement = document.createElement("div");
  root.append(reactElement);
  mountHost.append(root);
  const overlayHost = document.createElement("div");
  overlayHost.style.cssText =
    "position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none";
  document.body.append(mountHost, overlayHost);
  const cancellations: DragCancellationReason[] = [];
  const endings: string[] = [];
  let removeSource: () => void = () => {
    throw new Error("Lifecycle source-removal control is not ready.");
  };
  let setPayloads: (active: unknown, over: unknown) => void = () => {
    throw new Error("Lifecycle payload controls are not ready.");
  };
  let disposed = false;

  const fixture = (host: HTMLElement) => (
    <Environment key={String(host === overlayHost)} mode={mode} overlayHost={host} root={root}>
      <LifecycleFixture
        captureManager={options.captureManager}
        cancellations={cancellations}
        collisionPolicy={options.collisionPolicy ?? "pointer"}
        endings={endings}
        focusExternalControlOnEnd={options.focusExternalControlOnEnd ?? false}
        hideSourceWhilePlaceholder={options.hideSourceWhilePlaceholder ?? false}
        payloadEvents={options.payloadEvents}
        profile={options.profile ?? "pointer"}
        registerSetPayloads={(update) => {
          setPayloads = update;
        }}
        registerRemoveSource={(remove) => {
          removeSource = remove;
        }}
        remountSourceOnEnd={options.remountSourceOnEnd ?? false}
      />
    </Environment>
  );
  const replacementHost = options.replaceOverlay ? overlayHost.cloneNode(false) : null;
  if (replacementHost) document.body.append(replacementHost);
  function OverlayReplacement() {
    const [replaced, setReplaced] = useState(false);
    return (
      <>
        <button data-external-focus="" type="button">
          External
        </button>
        <button type="button" onClick={() => setReplaced(true)}>
          Replace overlay
        </button>
        {fixture(
          replaced && replacementHost instanceof HTMLElement ? replacementHost : overlayHost,
        )}
      </>
    );
  }
  const rendered = await renderBrowserReact(
    options.replaceOverlay ? (
      <StrictMode>
        <OverlayReplacement />
      </StrictMode>
    ) : (
      fixture(overlayHost)
    ),
    { baseElement: document.body, container: reactElement },
  );
  await animationFrames(2);

  const harness: LifecycleHarness = {
    cancellations,
    endings,
    mountHost,
    overlayHost,
    rendered,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      await rendered.unmount();
      mountHost.remove();
      overlayHost.remove();
      if (replacementHost instanceof HTMLElement) replacementHost.remove();
    },
    overlay: () => overlayHost.querySelector<HTMLElement>("[data-interaction-drag-overlay]"),
    removeSource: () => flushSync(() => removeSource()),
    setPayloads: (active, over) => flushSync(() => setPayloads(active, over)),
    source: () => mountHost.querySelector<HTMLButtonElement>("[data-lifecycle-source]"),
    sourceShape: () => mountHost.querySelector<HTMLElement>("[data-lifecycle-source-shape]"),
    waitForIdle: () =>
      waitFor(
        () =>
          mountHost.querySelector("[data-interaction-drag-placeholder]") === null &&
          overlayHost.querySelector("[data-interaction-drag-overlay]") === null,
      ),
  };
  return harness;
}

function Environment({
  children,
  mode,
  overlayHost,
  root,
}: {
  children: ReactNode;
  mode: EnvironmentMode;
  overlayHost: HTMLElement;
  root: HTMLElement;
}) {
  if (mode === "unscoped") return children;
  if (mode === "pending") {
    return (
      <InteractionDragEnvironmentProvider coordinateRoot={null} coordinateSpace={null}>
        {children}
      </InteractionDragEnvironmentProvider>
    );
  }
  return (
    <TestInteractionDragEnvironment
      collisionBoundary={root}
      coordinateKind="viewport"
      overlayHost={overlayHost}
      root={root}
    >
      {children}
    </TestInteractionDragEnvironment>
  );
}

function isCardPayload(value: unknown): value is { title: string } {
  return (
    value !== null &&
    typeof value === "object" &&
    "dragKind" in value &&
    value.dragKind === "test-card" &&
    "title" in value &&
    typeof value.title === "string"
  );
}

function LifecycleFixture({
  captureManager,
  cancellations,
  collisionPolicy,
  endings,
  focusExternalControlOnEnd,
  hideSourceWhilePlaceholder,
  payloadEvents,
  profile,
  registerRemoveSource,
  registerSetPayloads,
  remountSourceOnEnd,
}: {
  captureManager: ((manager: DragDropManager) => void) | undefined;
  cancellations: DragCancellationReason[];
  collisionPolicy: "closest-center" | "pointer" | "feature-resolver";
  endings: string[];
  focusExternalControlOnEnd: boolean;
  hideSourceWhilePlaceholder: boolean;
  payloadEvents: PayloadEvents | undefined;
  profile: "pointer" | "pointer-keyboard";
  registerRemoveSource: (remove: () => void) => void;
  registerSetPayloads: (update: (active: unknown, over: unknown) => void) => void;
  remountSourceOnEnd: boolean;
}) {
  const [showSource, setShowSource] = useState(true);
  const [sourceGeneration, setSourceGeneration] = useState(0);
  const [payloads, setPayloads] = useState<{ active: unknown; over: unknown }>({
    active: validSourcePayload,
    over: validTargetPayload,
  });
  registerRemoveSource(() => setShowSource(false));
  registerSetPayloads((active, over) => setPayloads({ active, over }));
  return (
    <InteractionDragSession<{ title: string }, { title: string }>
      accessibilityMode="draggable"
      canDrop={(_active, over) => {
        payloadEvents?.dropChecks.push(over.title);
        return true;
      }}
      collisionPolicy={collisionPolicy}
      labels={{ draggable: "Card", instructions: "Move the card" }}
      onCancel={(reason) => cancellations.push(reason)}
      onEnd={(event) => {
        endings.push(`${event.active.id}:${event.over?.id ?? "none"}`);
        if (remountSourceOnEnd) {
          setSourceGeneration((generation) => generation + 1);
        }
        if (focusExternalControlOnEnd) {
          document.querySelector<HTMLButtonElement>("[data-lifecycle-external-control]")?.focus({
            preventScroll: true,
          });
        }
      }}
      onMove={(event) => {
        if (event.over) payloadEvents?.movesOver.push(event.over.data.title);
      }}
      onStart={(event) => payloadEvents?.starts.push(event.active.data.title)}
      profile={profile}
      resolveCollision={({ candidates }) => {
        payloadEvents?.candidates.push(...candidates.map((candidate) => candidate.data.title));
        // Exercise the session's validation of the resolver's requested target as well.
        return "lifecycle-target";
      }}
      renderPreview={(active) => <span data-lifecycle-preview="">{active.title}</span>}
      sessionId="browser-lifecycle"
      getActiveDataIdentity={(data) => data.title}
      validateActiveData={isCardPayload}
      validateOverData={isCardPayload}
    >
      <MotionProbe captureManager={captureManager} />
      {showSource ? (
        <Source
          key={sourceGeneration}
          data={payloads.active}
          generation={sourceGeneration}
          hideWhilePlaceholder={hideSourceWhilePlaceholder}
        />
      ) : null}
      <Target data={payloads.over} />
      <button data-lifecycle-external-control="" type="button">
        External focus target
      </button>
    </InteractionDragSession>
  );
}

function MotionProbe({
  captureManager,
}: {
  captureManager: ((manager: DragDropManager) => void) | undefined;
}) {
  const manager = useDragDropManager();
  useLayoutEffect(() => {
    if (manager) captureManager?.(manager);
  }, [captureManager, manager]);
  const session = useInteractionDragSession();
  return <output data-reduced-motion={String(session.reducedMotion)} />;
}

function Source({
  data,
  generation,
  hideWhilePlaceholder,
}: {
  data: unknown;
  generation: number;
  hideWhilePlaceholder: boolean;
}) {
  const drag = useInteractionDragSource({
    data,
    id: "lifecycle-source",
    label: "Alpha",
  });
  return (
    <div
      ref={drag.sourceRef}
      data-interaction-drag-placeholder={drag.isPlaceholder ? "" : undefined}
      data-lifecycle-source-shape=""
      style={{ position: "absolute", left: 40, top: 40, width: 100, height: 56 }}
    >
      <button
        ref={drag.handleRef}
        data-lifecycle-source=""
        data-lifecycle-source-generation={String(generation)}
        style={{
          height: 44,
          visibility: hideWhilePlaceholder && drag.isPlaceholder ? "hidden" : "visible",
          width: 44,
        }}
        type="button"
      >
        Alpha
      </button>
    </div>
  );
}

function Target({ data }: { data: unknown }) {
  const drop = useInteractionDropTarget({
    data,
    id: "lifecycle-target",
  });
  return (
    <div
      ref={drop.targetRef}
      data-lifecycle-target=""
      style={{ position: "absolute", left: 280, top: 150, width: 140, height: 84 }}
    >
      Destination
    </div>
  );
}

async function startPointerDrag(source: HTMLElement) {
  const start = centerOf(source.getBoundingClientRect());
  fireEvent.pointerDown(source, {
    button: 0,
    buttons: 1,
    clientX: start.x,
    clientY: start.y,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
  });
  await movePointer({ x: start.x + 8, y: start.y + 8 });
  await animationFrames(2);
}

async function movePointer(point: Readonly<{ x: number; y: number }>) {
  fireEvent.pointerMove(document, {
    button: 0,
    buttons: 1,
    clientX: point.x,
    clientY: point.y,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
  });
  await animationFrames(1);
}

function finishPointerDrag(point: Readonly<{ x: number; y: number }>) {
  fireEvent.pointerUp(document, {
    buttons: 0,
    clientX: point.x,
    clientY: point.y,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
  });
}

function durationsAreZero(value: string): boolean {
  return value.split(",").every((duration) => Number.parseFloat(duration) === 0);
}

function announcementText(host: HTMLElement): string {
  return Array.from(host.querySelectorAll<HTMLElement>('[role="status"]'))
    .map((element) => element.textContent?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
}

function requiredSource(harness: LifecycleHarness): HTMLButtonElement {
  const source = harness.source();
  if (!source) throw new Error("Expected lifecycle drag source.");
  return source;
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Expected ${selector}.`);
  return element;
}

function centerOf(rect: DOMRect): Readonly<{ x: number; y: number }> {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

async function animationFrames(count: number) {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline)
      throw new Error("Timed out waiting for drag lifecycle state.");
    await animationFrames(1);
  }
}

function emulateReducedMotionPreference(): () => void {
  const original = window.matchMedia.bind(window);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string): MediaQueryList => {
      const native = original(query);
      if (query !== "(prefers-reduced-motion: reduce)") return native;
      return new Proxy(native, {
        get(target, property) {
          if (property === "matches") return true;
          if (property === "media") return query;
          const value = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  });
  return () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: original,
    });
  };
}
