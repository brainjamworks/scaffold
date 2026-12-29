import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { describe, expect, it, vi } from "vite-plus/test";

import type {
  EditorNavigationOptions,
  EditorNavigationResult,
} from "@/document/authoring/editor-navigation";

import {
  PresentationTimelineNavigationSession,
  presentPresentationTimelineNavigationResult,
  type PresentationTimelineEditorNavigation,
} from "./presentation-timeline-navigation";

const TARGET_A = nodeId("target-a");
const TARGET_B = nodeId("target-b");
const OWNER_A = nodeId("owner-a");

describe("PresentationTimelineNavigationSession", () => {
  it("ignores navigation requests when standalone without an editor navigation port", async () => {
    const session = new PresentationTimelineNavigationSession(null);

    await expect(session.navigateToTarget(TARGET_A)).resolves.toEqual({ kind: "ignored" });
    session.dispose();
  });

  it("delegates target navigation with presentation-timeline origin, focusEditor false, and an abort signal", async () => {
    const calls: Array<{ id: EmbeddedNodeId; options: EditorNavigationOptions }> = [];
    const navigation: PresentationTimelineEditorNavigation = {
      showTarget: vi.fn(
        async (
          id: EmbeddedNodeId,
          options: EditorNavigationOptions,
        ): Promise<EditorNavigationResult> => {
          calls.push({ id, options });
          return { kind: "reached", id };
        },
      ),
    };
    const session = new PresentationTimelineNavigationSession(navigation);

    await expect(session.navigateToTarget(TARGET_A)).resolves.toEqual({
      kind: "settled",
      result: { kind: "reached", id: TARGET_A },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      id: TARGET_A,
      options: {
        origin: "presentation-timeline",
        focusEditor: false,
        signal: expect.any(AbortSignal),
      },
    });
    expect(requirePresent(calls[0]).options.signal?.aborted).toBe(false);
    session.dispose();
  });

  it("supersedes an in-flight request by aborting its signal and ignoring its stale settlement", async () => {
    const signals: AbortSignal[] = [];
    const firstDeferred = deferred<EditorNavigationResult>();
    const secondDeferred = deferred<EditorNavigationResult>();
    const navigation: PresentationTimelineEditorNavigation = {
      showTarget: vi.fn((_id, options) => {
        if (options.signal) signals.push(options.signal);
        return signals.length === 1 ? firstDeferred.promise : secondDeferred.promise;
      }),
    };
    const session = new PresentationTimelineNavigationSession(navigation);

    const first = session.navigateToTarget(TARGET_A);
    const second = session.navigateToTarget(TARGET_B);

    expect(signals).toHaveLength(2);
    expect(requirePresent(signals[0]).aborted).toBe(true);
    expect(requirePresent(signals[1]).aborted).toBe(false);

    firstDeferred.resolve({ kind: "interrupted", id: TARGET_A });
    await expect(first).resolves.toEqual({ kind: "ignored" });

    // Cancelling after first's finally must still abort the replacement request.
    expect(requirePresent(signals[1]).aborted).toBe(false);
    secondDeferred.resolve({ kind: "reached", id: TARGET_B });
    await expect(second).resolves.toEqual({
      kind: "settled",
      result: { kind: "reached", id: TARGET_B },
    });

    session.dispose();
  });

  it("aborts in-flight navigation on cancel and dispose and ignores subsequent requests after dispose", async () => {
    const signals: AbortSignal[] = [];
    const pendingA = deferred<EditorNavigationResult>();
    const pendingB = deferred<EditorNavigationResult>();
    const showTarget = vi.fn((_id: EmbeddedNodeId, options: EditorNavigationOptions) => {
      if (options.signal) signals.push(options.signal);
      return signals.length === 1 ? pendingA.promise : pendingB.promise;
    });
    const session = new PresentationTimelineNavigationSession({ showTarget });

    const cancelled = session.navigateToTarget(TARGET_A);
    session.cancel();
    expect(requirePresent(signals[0]).aborted).toBe(true);
    pendingA.resolve({ kind: "reached", id: TARGET_A });
    await expect(cancelled).resolves.toEqual({ kind: "ignored" });

    const disposed = session.navigateToTarget(TARGET_B);
    session.dispose();
    expect(requirePresent(signals[1]).aborted).toBe(true);
    pendingB.resolve({ kind: "reached", id: TARGET_B });
    await expect(disposed).resolves.toEqual({ kind: "ignored" });

    await expect(session.navigateToTarget(TARGET_A)).resolves.toEqual({ kind: "ignored" });
    expect(showTarget).toHaveBeenCalledTimes(2);
  });

  it("preserves typed refusals without converting them into thrown defects", async () => {
    const results: readonly EditorNavigationResult[] = [
      {
        kind: "reached-owner",
        requestedId: TARGET_A,
        ownerId: OWNER_A,
        reason: "authority-boundary",
      },
      { kind: "missing", id: TARGET_A },
      { kind: "interrupted", id: TARGET_A },
    ];
    let index = 0;
    const session = new PresentationTimelineNavigationSession({
      showTarget: async () => requirePresent(results[index++]),
    });

    for (const expected of results) {
      await expect(session.navigateToTarget(TARGET_A)).resolves.toEqual({
        kind: "settled",
        result: expected,
      });
    }
    session.dispose();
  });

  it("keeps synchronous throws and rejected promises observable as programming defects", async () => {
    let attempt = 0;
    const session = new PresentationTimelineNavigationSession({
      showTarget: (id) => {
        attempt += 1;
        if (attempt === 1) throw new Error("sync navigation defect");
        if (attempt === 2) return Promise.reject(new Error("async navigation defect"));
        return Promise.resolve({ kind: "reached", id });
      },
    });

    await expect(session.navigateToTarget(TARGET_A)).rejects.toThrow("sync navigation defect");
    await expect(session.navigateToTarget(TARGET_A)).rejects.toThrow("async navigation defect");
    await expect(session.navigateToTarget(TARGET_B)).resolves.toEqual({
      kind: "settled",
      result: { kind: "reached", id: TARGET_B },
    });
    session.dispose();
  });
});

describe("presentPresentationTimelineNavigationResult", () => {
  it("formats every typed EditorNavigationResult variant", () => {
    const resolveLabel = (id: EmbeddedNodeId) => (id === OWNER_A ? "Outer Layer" : null);

    expect(
      presentPresentationTimelineNavigationResult({ kind: "reached", id: TARGET_A }, resolveLabel),
    ).toBeNull();
    expect(
      presentPresentationTimelineNavigationResult({ kind: "missing", id: TARGET_A }, resolveLabel),
    ).toBe("This item is no longer available.");
    expect(
      presentPresentationTimelineNavigationResult(
        { kind: "interrupted", id: TARGET_A },
        resolveLabel,
      ),
    ).toBe("Navigation was interrupted. Try again.");
    expect(
      presentPresentationTimelineNavigationResult(
        {
          kind: "reached-owner",
          requestedId: TARGET_A,
          ownerId: OWNER_A,
          reason: "owner-unmounted",
        },
        resolveLabel,
      ),
    ).toBe("Opened the nearest available item, Outer Layer.");
    expect(
      presentPresentationTimelineNavigationResult(
        {
          kind: "reached-owner",
          requestedId: TARGET_A,
          ownerId: TARGET_B,
          reason: "authority-boundary",
        },
        resolveLabel,
      ),
    ).toBe("Opened the nearest available item.");
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function nodeId(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}
