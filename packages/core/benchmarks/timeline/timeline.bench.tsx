import { expect, it } from "vite-plus/test";
import { commands } from "vite-plus/test/browser/context";

import { dragTarget, firstTarget, layerIds, mountFixture, renderedWhen, required } from "./fixture";

function requireTimingCommands(value: object): asserts value is {
  dragTiming(selector: string, dx: number): Promise<void>;
  reportTiming(json: string): Promise<void>;
} {
  if (
    !("dragTiming" in value) ||
    typeof value.dragTiming !== "function" ||
    !("reportTiming" in value) ||
    typeof value.reportTiming !== "function"
  ) {
    throw new Error("Use the Timeline benchmark config to register its browser commands.");
  }
}

const warmups = 3;
const repetitions = 12;
const actionSelector = ".sc-presentation-timeline-action";
const selectedActionSelector = `${actionSelector}[aria-pressed="true"]`;
const sliderSelector = '[role="slider"][aria-label="Timeline playhead"]';

function nearestRank(values: readonly number[], percentile: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(percentile * sorted.length) - 1];
}

it.each([12, 120, 480])(
  "measures mounted Timeline operations with %i authored targets",
  async (targets) => {
    const browser = commands;
    requireTimingCommands(browser);
    const fixture = await mountFixture(targets);
    const { host, editor, navigation, counts } = fixture;
    const ruler = required<HTMLElement>(host, sliderSelector);
    const row = (id: string) =>
      required<HTMLButtonElement>(
        host,
        `[data-target-id="${id}"] button.sc-presentation-timeline-target`,
      );
    const layer = (id: string) =>
      required<HTMLElement>(editor.view.dom, `[data-node="layer"][data-layer-id="${id}"]`);
    const action = () => required<HTMLButtonElement>(host, selectedActionSelector);

    function domCounts() {
      return {
        mountedElements: host.querySelectorAll("*").length,
        editorElements: editor.view.dom.querySelectorAll("*").length,
        timelineRows: host.querySelectorAll("[data-target-id]").length,
        timelineLanes: host.querySelectorAll(".sc-presentation-timeline-action-lane").length,
        actionButtons: host.querySelectorAll(actionSelector).length,
      };
    }

    const operations = {
      async seek(index: number) {
        const previous = Number(ruler.getAttribute("aria-valuenow"));
        const direction = index % 2 === 0 ? 1 : -1;
        const expected = previous + 100 * direction;
        const event = new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: direction === 1 ? "ArrowRight" : "ArrowLeft",
        });
        const start = performance.now();
        ruler.dispatchEvent(event);
        const end = await renderedWhen(
          () => ruler.getAttribute("aria-valuenow") === String(expected),
        );
        return { elapsedMs: end - start, result: { playheadMs: expected } };
      },
      async layerSwitch(index: number) {
        const to = index % 2 === 0 ? 1 : 0;
        const from = to === 0 ? 1 : 0;
        const target = firstTarget(to, targets);
        const button = row(target);
        const active = layer(layerIds[to]);
        const inactive = layer(layerIds[from]);
        expect(active.hidden).toBe(true);
        expect(inactive.hidden).toBe(false);
        const start = performance.now();
        button.click();
        const end = await renderedWhen(
          () =>
            !active.hidden &&
            inactive.hidden &&
            active.dataset["layerState"] === "active" &&
            inactive.dataset["layerState"] === "inactive" &&
            button.getAttribute("aria-pressed") === "true" &&
            navigation.getSelectionSnapshot().selectedId === target,
        );
        const { selection } = editor.state;
        expect(selection.$from.parent.attrs["id"]).toBe(target);
        expect(navigation.getSelectionSnapshot().selectionOrigin).toBe("presentation-timeline");
        return { elapsedMs: end - start, result: { target, activeLayer: layerIds[to] } };
      },
      async timingDrag(index: number) {
        const previous = fixture.actions();
        const original = previous[0];
        if (!original) throw new Error("Missing timing action.");
        const button = action();
        const pixelsPerSecond = Number.parseFloat(button.style.width) / 0.6;
        const dx = index % 2 === 0 ? 30 : -30;
        const atMs = original.atMs + Math.round((dx / pixelsPerSecond) * 1_000);
        const beforeWrites = counts.documentWrites;
        let pressTime = NaN;
        let releaseTime = NaN;
        let end: Promise<number> | undefined;
        let writesBeforeRelease = NaN;
        let trustedMoves = 0;
        let capturedOnRelease = false;
        let showedDraft = false;
        const listeners = new AbortController();
        const options = { capture: true, signal: listeners.signal };
        button.addEventListener(
          "pointerdown",
          (event) => {
            if (event.isTrusted) pressTime = performance.now();
          },
          options,
        );
        button.addEventListener(
          "pointermove",
          (event) => {
            if (event.isTrusted && event.buttons === 1) trustedMoves++;
          },
          options,
        );
        button.addEventListener(
          "pointerup",
          (event) => {
            if (!event.isTrusted) return;
            releaseTime = performance.now();
            writesBeforeRelease = counts.documentWrites - beforeWrites;
            capturedOnRelease = button.hasPointerCapture(event.pointerId);
            showedDraft = button.dataset["draft"] === "true";
            end = renderedWhen(
              () =>
                fixture.firstActionTime() === atMs &&
                action().dataset["draft"] === "false" &&
                Math.abs(
                  Number.parseFloat(action().style.left) - (atMs * pixelsPerSecond) / 1_000,
                ) < 0.01,
            );
          },
          options,
        );
        try {
          await browser.dragTiming(selectedActionSelector, dx);
          if (!end) throw new Error("The selected action did not receive trusted pointerup.");
          const settled = await end;
          expect(Number.isFinite(pressTime)).toBe(true);
          expect(capturedOnRelease).toBe(true);
          expect(showedDraft).toBe(true);
          expect(trustedMoves).toBe(4);
          expect(writesBeforeRelease).toBe(0);
          expect(fixture.actions()).toEqual([{ ...original, atMs }, ...previous.slice(1)]);
          const selectedChoices = host.querySelectorAll(
            'ol[aria-label="Timeline actions"] button[aria-pressed="true"]',
          );
          expect(selectedChoices).toHaveLength(1);
          expect(selectedChoices.item(0).textContent).toContain(` at ${atMs} ms on `);
          return {
            elapsedMs: settled - pressTime,
            releaseMs: settled - releaseTime,
            result: { atMs, trustedMoves, writesBeforeRelease, capturedOnRelease, showedDraft },
          };
        } finally {
          listeners.abort();
        }
      },
    };

    try {
      expect(fixture.actions()).toHaveLength(targets / 3);
      expect(editor.view.dom.querySelectorAll('[data-node="layer"]')).toHaveLength(layerIds.length);
      expect(domCounts()).toMatchObject({
        timelineRows: targets + layerIds.length,
        timelineLanes: targets + layerIds.length,
        actionButtons: targets / 3,
      });
      for (const [name, run] of Object.entries(operations)) {
        if (name === "timingDrag") {
          row(dragTarget).click();
          await renderedWhen(() => navigation.getSelectionSnapshot().selectedId === dragTarget);
          required<HTMLButtonElement>(host, actionSelector).click();
          await renderedWhen(() => host.querySelector(selectedActionSelector) !== null);
          action().scrollIntoView({ block: "nearest", inline: "nearest" });
        }
        const samples = [];
        const initialDom = domCounts();
        for (let index = 0; index < warmups + repetitions; index++) {
          await renderedWhen(() => true);
          const before = { ...counts };
          const sample = await run(index);
          // Include immediate follow-up commits and writes in the counter guardrails.
          await renderedWhen(() => true);
          const delta = {
            editorCommits: counts.editorCommits - before.editorCommits,
            workspaceCommits: counts.workspaceCommits - before.workspaceCommits,
            documentWrites: counts.documentWrites - before.documentWrites,
            timingWrites: counts.timingWrites - before.timingWrites,
          };
          const expectedWrites = name === "timingDrag" ? 1 : 0;
          expect(delta.documentWrites, name).toBe(expectedWrites);
          expect(delta.timingWrites, name).toBe(expectedWrites);
          expect(delta.workspaceCommits, name).toBeGreaterThan(0);
          if (name === "seek") {
            // The local playhead lives in the workspace. Moving it should not update the editor.
            expect(delta.editorCommits).toBe(0);
            expect(delta.workspaceCommits).toBe(1);
          }
          samples.push({ warmup: index < warmups, ...sample, ...delta });
        }
        const measured = samples.slice(warmups);
        const samplesMs = measured.map((sample) => sample.elapsedMs);
        const releaseMs = measured.flatMap((sample) =>
          "releaseMs" in sample ? [sample.releaseMs] : [],
        );
        await browser.reportTiming(
          JSON.stringify({
            targets,
            actions: fixture.actions().length,
            layers: layerIds.length,
            browser: navigator.userAgent,
            viewport: [innerWidth, innerHeight],
            operation: name,
            warmups,
            repetitions,
            initialDom,
            finalDom: domCounts(),
            p50: nearestRank(samplesMs, 0.5),
            p95: nearestRank(samplesMs, 0.95),
            ...(releaseMs.length
              ? {
                  releaseP50: nearestRank(releaseMs, 0.5),
                  releaseP95: nearestRank(releaseMs, 0.95),
                }
              : {}),
            samples,
          }),
        );
      }
    } finally {
      fixture.destroy();
    }
  },
);
