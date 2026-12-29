// @vitest-environment happy-dom
import { requirePresent } from "@/document/authoring/testing/require-present";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ACTIVITY_CREATION_STARTERS,
  DOCUMENT_CREATION_RECIPES,
  getDocumentCreationRecipe,
  listAvailableDocumentCreationRecipes,
  listDocumentCreationChoices,
  resolveActivityBlockActionIds,
  resolveDocumentCreationRecipe,
} from "./document-creation-recipes";
import { DocumentCreationGate } from "./DocumentCreationGate";

afterEach(cleanup);

describe("DocumentCreationGate", () => {
  it("presents Flow and Slides as an App entry page rather than a modal and retains beta disclosure", () => {
    render(<DocumentCreationGate onCreate={vi.fn()} state="idle" />);

    expect(screen.getByRole("main", { name: "Choose a format" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Flow")).toBeInTheDocument();
    expect(screen.getByText("Slides")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Slides is currently in beta. You can use it now, but features and layouts may change.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel/i })).toBeNull();
  });

  it("emits creation intents decoupled from saved modes without collecting a Course Section title", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<DocumentCreationGate onCreate={onCreate} state="idle" />);

    await user.click(screen.getByRole("button", { name: "Create Flow" }));
    expect(onCreate).toHaveBeenLastCalledWith({ intent: "flow" });

    await user.click(screen.getByRole("button", { name: "Create Slides (beta)" }));
    expect(screen.queryByLabelText("Initial Course Section title")).toBeNull();
    expect(onCreate).toHaveBeenLastCalledWith({ intent: "slides" });
    expect(onCreate).toHaveBeenCalledTimes(2);
  });

  it("preserves existing gate defaults when Activity capability is omitted and renders explicit unavailable choice when unsupported", () => {
    expect(DOCUMENT_CREATION_RECIPES.map((recipe) => recipe.intent)).toEqual([
      "flow",
      "slides",
      "activity",
    ]);
    expect(ACTIVITY_CREATION_STARTERS.map((starter) => starter.id)).toEqual(["flashcards", "mcq"]);
    expect(getDocumentCreationRecipe("activity")).toMatchObject({
      intent: "activity",
      status: "capability-gated",
      requiredCapability: "activityCreation",
      persistence: {
        mode: "page",
        surfaceSize: "fluid",
        overflowMode: "grow",
        surfaceVariant: "page-activity",
      },
    });
    expect(listAvailableDocumentCreationRecipes().map((recipe) => recipe.intent)).toEqual([
      "flow",
      "slides",
    ]);
    expect(
      listAvailableDocumentCreationRecipes({ activityCreation: true }).map(
        (recipe) => recipe.intent,
      ),
    ).toEqual(["flow", "slides", "activity"]);
    expect(listDocumentCreationChoices()).toMatchObject([
      { status: "available", recipe: { intent: "flow" } },
      { status: "available", recipe: { intent: "slides" } },
      {
        status: "unavailable",
        reason: "host-unsupported",
        requiredCapability: "activityCreation",
        recipe: { intent: "activity" },
      },
    ]);
    expect(() => resolveDocumentCreationRecipe("activity")).toThrow(/activityCreation/);

    const onCreate = vi.fn();
    const { container, rerender } = render(
      <DocumentCreationGate onCreate={onCreate} state="idle" />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByText("Activity")).toBeNull();

    rerender(
      <DocumentCreationGate
        capabilities={{ activityCreation: false }}
        onCreate={onCreate}
        state="idle"
      />,
    );
    const unavailableCard = container.querySelector<HTMLElement>(
      '[data-intent="activity"][data-availability="unavailable"]',
    );
    expect(unavailableCard).not.toBeNull();
    expect(unavailableCard).toHaveAttribute("aria-disabled", "true");
    expect(unavailableCard).toHaveAttribute("data-unavailable-reason", "host-unsupported");
    expect(within(requirePresent(unavailableCard)).getByText("Activity")).toBeInTheDocument();
    expect(within(requirePresent(unavailableCard)).getByText("Unavailable")).toBeInTheDocument();
    expect(
      within(requirePresent(unavailableCard)).getByText(
        "Activity creation is not available in this host.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("starts Flashcards or Multiple choice Activity in one click when opted in and marks missing catalogue blocks unavailable", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const { container, rerender } = render(
      <DocumentCreationGate
        capabilities={{ activityCreation: true }}
        catalogSupport={{
          availableActionIds: new Set(["flashcard", "mcq"]),
          supportsActivitySurface: true,
        }}
        onCreate={onCreate}
        state="idle"
      />,
    );

    const flashcardsButton = screen.getByRole("button", { name: "Create Flashcards activity" });
    const mcqButton = screen.getByRole("button", { name: "Create Multiple choice activity" });
    expect(flashcardsButton).toBeEnabled();
    expect(mcqButton).toBeEnabled();

    await user.click(flashcardsButton);
    expect(onCreate).toHaveBeenLastCalledWith({ intent: "activity", presetId: "flashcards" });

    await user.click(mcqButton);
    expect(onCreate).toHaveBeenLastCalledWith({ intent: "activity", presetId: "mcq" });
    expect(onCreate).toHaveBeenCalledTimes(2);

    rerender(
      <DocumentCreationGate
        capabilities={{ activityCreation: true }}
        catalogSupport={{
          availableActionIds: new Set(["flashcard"]),
          supportsActivitySurface: true,
        }}
        onCreate={onCreate}
        state="idle"
      />,
    );
    expect(screen.getByRole("button", { name: "Create Flashcards activity" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Create Multiple choice activity" })).toBeDisabled();

    rerender(
      <DocumentCreationGate
        capabilities={{ activityCreation: true }}
        catalogSupport={{
          availableActionIds: new Set(["flashcard", "mcq"]),
          supportsActivitySurface: false,
        }}
        onCreate={onCreate}
        state="idle"
      />,
    );
    const unavailableSurfaceCard = container.querySelector<HTMLElement>(
      '[data-intent="activity"][data-availability="unavailable"]',
    );
    expect(unavailableSurfaceCard).toHaveAttribute(
      "data-unavailable-reason",
      "activity-surface-unavailable",
    );
  });

  it("validates small ordered Activity block groups", () => {
    expect(resolveActivityBlockActionIds({ presetId: "flashcards" })).toEqual(["flashcard"]);
    expect(resolveActivityBlockActionIds({ presetId: "mcq" })).toEqual(["mcq"]);
    expect(resolveActivityBlockActionIds({ blockActionIds: ["flashcard", "mcq"] })).toEqual([
      "flashcard",
      "mcq",
    ]);
    expect(() => resolveActivityBlockActionIds({ blockActionIds: [] })).toThrow(/between 1 and 4/);
    expect(() =>
      resolveActivityBlockActionIds({ blockActionIds: ["a", "b", "c", "d", "e"] }),
    ).toThrow(/between 1 and 4/);
  });

  it("disables options to prevent double submit while creating and exposes Cancel when provided", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const onCancel = vi.fn();
    render(
      <DocumentCreationGate
        capabilities={{ activityCreation: true }}
        onCancel={onCancel}
        onCreate={onCreate}
        state="creating"
      />,
    );

    const main = screen.getByRole("main", { name: "Choose a format" });
    expect(main.querySelector("[aria-busy]")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Creating document...");

    const flowButton = screen.getByRole("button", { name: "Create Flow" });
    const slidesButton = screen.getByRole("button", { name: "Create Slides (beta)" });
    const flashcardsButton = screen.getByRole("button", { name: "Create Flashcards activity" });
    const mcqButton = screen.getByRole("button", { name: "Create Multiple choice activity" });
    expect(flowButton).toBeDisabled();
    expect(slidesButton).toBeDisabled();
    expect(flashcardsButton).toBeDisabled();
    expect(mcqButton).toBeDisabled();

    await user.click(flowButton);
    await user.click(slidesButton);
    await user.click(flashcardsButton);
    expect(onCreate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("announces retryable creation errors while keeping options enabled", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<DocumentCreationGate onCreate={onCreate} state="error" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Document could not be created. Try again.",
    );
    const flowButton = screen.getByRole("button", { name: "Create Flow" });
    const slidesButton = screen.getByRole("button", { name: "Create Slides (beta)" });
    expect(flowButton).toBeEnabled();
    expect(slidesButton).toBeEnabled();

    await user.click(slidesButton);
    expect(onCreate).toHaveBeenCalledWith({ intent: "slides" });
  });

  it("supports keyboard navigation, accessible descriptions, and hides decorative previews", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const { container } = render(<DocumentCreationGate onCreate={onCreate} state="idle" />);

    const flowButton = screen.getByRole("button", { name: "Create Flow" });
    const slidesButton = screen.getByRole("button", { name: "Create Slides (beta)" });

    expect(flowButton).toHaveAccessibleDescription(
      "Create a scrolling lesson with text, media, and assessments.",
    );
    expect(slidesButton).toHaveAccessibleDescription(
      "Create a presentation with a sequence of slides. Slides is currently in beta. You can use it now, but features and layouts may change.",
    );

    const previews = container.querySelectorAll(".sc-document-creation-gate__format-preview");
    expect(previews).toHaveLength(2);
    for (const preview of previews) {
      expect(preview).toHaveAttribute("aria-hidden", "true");
    }

    await user.tab();
    expect(flowButton).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onCreate).toHaveBeenCalledWith({ intent: "flow" });

    await user.tab();
    expect(slidesButton).toHaveFocus();
    await user.keyboard(" ");
    expect(onCreate).toHaveBeenLastCalledWith({ intent: "slides" });
  });
});
