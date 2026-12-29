// @vitest-environment happy-dom

import { requirePresent } from "../require-present.test-helper";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { LearnerActivityPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  LearnerActivityReadinessGate,
  LearnerActivityRuntimeProvider,
  useScopedLearnerActivityApi,
} from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import type { LearnerActivityStoreApi } from "@/runtime/learner-activity/types";

import { FlashcardDeckReader, type FlashcardDeckController } from "./FlashcardComponents";
import { useFlashcardDeckController } from "./flashcard-runtime-controller";
import type { FlashcardDeckNodeLike } from "./flashcard-shared";

const deckNode: FlashcardDeckNodeLike = {
  childCount: 2,
  child(index) {
    return { attrs: { id: index === 0 ? "flashcard001" : "flashcard002" } };
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function MountedFlashcardDeck({
  blockId = "flash0000001",
  label,
  onController,
  onStore,
}: {
  blockId?: string | undefined;
  label?: string | undefined;
  onController?: ((controller: FlashcardDeckController) => void) | undefined;
  onStore?: ((store: LearnerActivityStoreApi | null) => void) | undefined;
}) {
  const [presentedCardId, setPresentedCardId] = useState<string | null>(null);
  const store = useScopedLearnerActivityApi();
  onStore?.(store);
  const controller = useFlashcardDeckController({
    blockId,
    deckNode,
    presentation: {
      currentCardId: presentedCardId,
      setCurrentCardId: setPresentedCardId,
    },
  });
  onController?.(controller);

  return (
    <div data-testid={label ?? blockId}>
      <FlashcardDeckReader
        controller={controller}
        renderContent={() => (
          <div data-testid={`card-face-${blockId}`}>
            {controller.currentCardId}:{controller.currentFlipped ? "back" : "front"}
          </div>
        )}
      />
    </div>
  );
}

function renderFlashcardCopy({
  artifactId,
  blockId = "flash0000001",
  label,
  learnerActivityPort,
  onController,
  onStore,
}: {
  artifactId: string;
  blockId?: string;
  label?: string;
  learnerActivityPort: LearnerActivityPort | null;
  onController?: ((controller: FlashcardDeckController) => void) | undefined;
  onStore?: ((store: LearnerActivityStoreApi | null) => void) | undefined;
}) {
  return (
    <ScaffoldServicesProvider ports={{ learnerActivity: learnerActivityPort }}>
      <ScaffoldArtifactIdentityProvider artifactId={artifactId}>
        <LearnerActivityRuntimeProvider>
          <LearnerActivityReadinessGate>
            <MountedFlashcardDeck
              blockId={blockId}
              label={label}
              onController={onController}
              onStore={onStore}
            />
          </LearnerActivityReadinessGate>
        </LearnerActivityRuntimeProvider>
      </ScaffoldArtifactIdentityProvider>
    </ScaffoldServicesProvider>
  );
}

describe("flashcard persistence failure feedback", () => {
  it("keeps optimistic progress, alerts without leaking raw errors, retries latest work, and clears on success", async () => {
    const user = userEvent.setup();
    let failSaves = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (failSaves) {
        throw new Error("HTTP 500 Internal SQLite error token=secret-session-123");
      }
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });
    const learnerActivityPort: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save,
    };

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-1",
        learnerActivityPort,
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();

    // Fail the next save when rating Card 1 as "Got it".
    failSaves = true;
    const gotItButton = screen.getByRole("button", { name: "Mark as got it (G)" });
    gotItButton.focus();
    await user.click(gotItButton);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/save/i);
    expect(alert.textContent).not.toMatch(/SQLite|secret-session-123|HTTP 500/i);
    // Must not steal focus to the alert.
    expect(document.activeElement).not.toBe(alert);
    // Local progress stays visible.
    expect(screen.getByText("1 of 2 mastered")).toBeInTheDocument();

    // Learner does additional work (masters Card 2 -> Deck complete) while still failing.
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    await waitFor(() => expect(screen.getByText("Deck complete.")).toBeInTheDocument());
    expect(screen.getByRole("alert").textContent).toMatch(/save/i);

    // Retry save while in-flight prevents duplicate retry, then succeeds and clears alert.
    failSaves = false;
    const pendingResolver: {
      current: ((value: Awaited<ReturnType<LearnerActivityPort["save"]>>) => void) | null;
    } = { current: null };
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          pendingResolver.current = resolve;
        }),
    );

    const retryButton = screen.getByRole("button", { name: "Retry save" });
    await user.click(retryButton);

    await waitFor(() => expect(screen.getByText(/saving progress/i)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
    expect(save).toHaveBeenCalledTimes(4);
    expect(save).toHaveBeenLastCalledWith({
      artifactId: "artifact-flash-1",
      blockId: "flash0000001",
      record: {
        activityKind: "flashcard",
        data: {
          currentCardId: "flashcard002",
          flipped: {},
          mastery: { flashcard001: "gotIt", flashcard002: "gotIt" },
          total: 2,
        },
        completed: true,
      },
    });

    requirePresent(
      pendingResolver.current,
      "pendingResolver",
    )({
      activityKind: "flashcard",
      data: {
        currentCardId: "flashcard002",
        flipped: {},
        mastery: { flashcard001: "gotIt", flashcard002: "gotIt" },
        total: 2,
      },
      completed: true,
      updatedAt: "2026-12-27T12:05:00Z",
    });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByText(/saving progress/i)).toBeNull();
    expect(screen.getByText("Deck complete.")).toBeInTheDocument();
  });

  it("supports keyboard retry activation without triggering flashcard shortcuts", async () => {
    const user = userEvent.setup();
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("Temporary outage");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-kb",
        learnerActivityPort: { load: vi.fn(async () => null), save },
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    shouldFail = true;
    await user.click(screen.getByRole("button", { name: /flip card/i }));
    await screen.findByRole("alert");
    expect(screen.getByTestId("card-face-flash0000001")).toHaveTextContent("flashcard001:back");

    shouldFail = false;
    const retryButton = screen.getByRole("button", { name: "Retry save" });
    retryButton.focus();
    // Space on Retry save must activate Retry save, NOT flip the card back to front.
    await user.keyboard(" ");

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByTestId("card-face-flash0000001")).toHaveTextContent("flashcard001:back");
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("drops stale save failures after a newer save succeeds", async () => {
    const user = userEvent.setup();
    const rejectStaleSave: { current: ((reason?: unknown) => void) | null } = { current: null };
    let callCount = 0;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      callCount += 1;
      if (callCount === 2) {
        return new Promise((_, reject) => {
          rejectStaleSave.current = reject;
        });
      }
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-stale",
        learnerActivityPort: { load: vi.fn(async () => null), save },
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    // Generation 2 starts and hangs.
    await user.click(screen.getByRole("button", { name: /flip card/i }));
    // Generation 3 is queued immediately after and will succeed once generation 2 rejects.
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));

    requirePresent(
      rejectStaleSave.current,
      "rejectStaleSave",
    )(new Error("Stale generation 2 timeout"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("1 of 2 mastered")).toBeInTheDocument();
  });

  it("isolates save failure feedback across two mounted copies and across sibling decks", async () => {
    const user = userEvent.setup();
    let failCopyA = false;
    const portA: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save: vi.fn(async ({ blockId, record }) => {
        if (failCopyA && blockId === "flash0000001") throw new Error("Copy A deck 1 save failed");
        return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
      }),
    };
    const portB: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save: vi.fn(async ({ record }) => ({ ...record, updatedAt: "2026-12-27T12:00:00Z" })),
    };

    render(
      <>
        <ScaffoldServicesProvider ports={{ learnerActivity: portA }}>
          <ScaffoldArtifactIdentityProvider artifactId="artifact-copy-a">
            <LearnerActivityRuntimeProvider>
              <LearnerActivityReadinessGate>
                <MountedFlashcardDeck blockId="flash0000001" label="copy-a-deck-1" />
                <MountedFlashcardDeck blockId="flash0000002" label="copy-a-deck-2" />
              </LearnerActivityReadinessGate>
            </LearnerActivityRuntimeProvider>
          </ScaffoldArtifactIdentityProvider>
        </ScaffoldServicesProvider>
        {renderFlashcardCopy({
          artifactId: "artifact-copy-b",
          blockId: "flash0000001",
          label: "copy-b-deck-1",
          learnerActivityPort: portB,
        })}
      </>,
    );

    await waitFor(() => expect(portA.save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(portB.save).toHaveBeenCalledTimes(1));

    failCopyA = true;
    const copyADeck1 = screen.getByTestId("copy-a-deck-1");
    const copyADeck2 = screen.getByTestId("copy-a-deck-2");
    const copyBDeck1 = screen.getByTestId("copy-b-deck-1");

    await user.click(within(copyADeck1).getByRole("button", { name: "Mark as got it (G)" }));
    await waitFor(() => expect(within(copyADeck1).getByRole("alert")).toBeInTheDocument());
    expect(within(copyADeck2).queryByRole("alert")).toBeNull();
    expect(within(copyBDeck1).queryByRole("alert")).toBeNull();
    expect(within(copyBDeck1).queryByRole("button", { name: "Retry save" })).toBeNull();
  });

  it("preserves no-port offline behavior without showing any save error alerts", async () => {
    const user = userEvent.setup();

    render(
      renderFlashcardCopy({
        artifactId: "artifact-offline",
        learnerActivityPort: null,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    expect(screen.getByText("1 of 2 mastered")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  });

  it("deduplicates two synchronous retrySave invocations in the same tick using live store status", async () => {
    const user = userEvent.setup();
    const latestController: { current: FlashcardDeckController | null } = { current: null };
    let shouldFail = false;
    const resolveRetry: {
      current: ((value: Awaited<ReturnType<LearnerActivityPort["save"]>>) => void) | null;
    } = { current: null };
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("Transient failure");
      if (resolveRetry.current === null && save.mock.calls.length >= 3) {
        return new Promise((resolve) => {
          resolveRetry.current = resolve;
        });
      }
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-sync-retry",
        learnerActivityPort: { load: vi.fn(async () => null), save },
        onController: (controller) => {
          latestController.current = controller;
        },
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    shouldFail = true;
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    await screen.findByRole("alert");
    expect(save).toHaveBeenCalledTimes(2);

    shouldFail = false;
    const retrySave = requirePresent(
      requirePresent(latestController.current, "latestController").retrySave,
      "latest controller retrySave",
    );
    act(() => {
      retrySave();
      retrySave();
    });

    await waitFor(() => expect(screen.getByText(/saving progress/i)).toBeInTheDocument());
    expect(save).toHaveBeenCalledTimes(3);

    act(() => {
      requirePresent(
        resolveRetry.current,
        "resolveRetry",
      )({
        activityKind: "flashcard",
        data: {
          currentCardId: "flashcard002",
          flipped: {},
          mastery: { flashcard001: "gotIt" },
          total: 2,
        },
        completed: false,
        updatedAt: "2026-12-27T12:05:00Z",
      });
    });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("retries with the live latest record per block and ignores stale retrySave closures after newer saves", async () => {
    const user = userEvent.setup();
    const latestController: { current: FlashcardDeckController | null } = { current: null };
    let scopedStore: LearnerActivityStoreApi | null = null;
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("Outage");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-stale-closure",
        learnerActivityPort: { load: vi.fn(async () => null), save },
        onController: (controller) => {
          latestController.current = controller;
        },
        onStore: (store) => {
          scopedStore = store;
        },
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    shouldFail = true;
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    await screen.findByRole("alert");
    expect(save).toHaveBeenCalledTimes(2);

    // Capture a stale retrySave closure from generation 2 (1 of 2 mastered).
    const staleRetryFromGen2 = requirePresent(
      requirePresent(latestController.current, "latestController").retrySave,
      "latest controller retrySave",
    );

    // Learner masters Card 2 (generation 3) and that save also fails.
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(scopedStore?.getState().saves["flash0000001"]?.status).toBe("error"),
    );

    // Calling the stale closure must retry with the live latest record (both cards mastered, completed: true).
    shouldFail = false;
    act(() => {
      staleRetryFromGen2();
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(4));
    expect(save).toHaveBeenLastCalledWith({
      artifactId: "artifact-flash-stale-closure",
      blockId: "flash0000001",
      record: {
        activityKind: "flashcard",
        data: {
          currentCardId: "flashcard002",
          flipped: {},
          mastery: { flashcard001: "gotIt", flashcard002: "gotIt" },
          total: 2,
        },
        completed: true,
      },
    });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    // Calling the stale closure again after recovery (idle) must be a no-op.
    act(() => {
      staleRetryFromGen2();
    });
    expect(save).toHaveBeenCalledTimes(4);
  });

  it("ignores a stale retrySave invoked in the same tick after a newer learner action starts saving", async () => {
    const user = userEvent.setup();
    const latestController: { current: FlashcardDeckController | null } = { current: null };
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("Transient drop");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    render(
      renderFlashcardCopy({
        artifactId: "artifact-flash-same-tick-action",
        learnerActivityPort: { load: vi.fn(async () => null), save },
        onController: (controller) => {
          latestController.current = controller;
        },
      }),
    );

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    shouldFail = true;
    await user.click(screen.getByRole("button", { name: "Mark as got it (G)" }));
    await screen.findByRole("alert");
    expect(save).toHaveBeenCalledTimes(2);

    shouldFail = false;
    const { flipCurrent, retrySave } = requirePresent(latestController.current, "latestController");
    act(() => {
      flipCurrent();
      retrySave?.();
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(save).toHaveBeenCalledTimes(3);
  });
});
