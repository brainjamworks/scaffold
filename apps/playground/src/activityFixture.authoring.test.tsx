// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ACTIVITY_FIXTURE_ARTIFACT_ID } from "./activityFixture";
import { PlaygroundApp } from "./PlaygroundApp";
import { browserPersistencePort } from "./ports/browserPersistencePort";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens and reopens the seeded activity through the real authoring entry", async () => {
  const save = vi.spyOn(browserPersistencePort, "saveArtifact");
  async function openActivity() {
    const view = render(<PlaygroundApp artifactId={ACTIVITY_FIXTURE_ARTIFACT_ID} />);
    await waitFor(
      () => {
        expect(view.container.querySelector('[data-node="mcq"]')).not.toBeNull();
        expect(view.container.querySelector('[data-node="flashcard"]')).not.toBeNull();
      },
      { timeout: 3000 },
    );
    view.unmount();
  }

  await openActivity();
  expect(await browserPersistencePort.loadArtifact(ACTIVITY_FIXTURE_ARTIFACT_ID)).not.toBeNull();
  save.mockClear();
  await openActivity();
  expect(save).not.toHaveBeenCalled();
});
