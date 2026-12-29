import { fireEvent } from "@testing-library/react";
import { Result } from "better-result";
import { render } from "vitest-browser-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { ArtifactSavePayload, LearnerPublicationPayload } from "@/host/ports";
import "@/styles/globals.css";

import { ScaffoldAuthoringApp } from "./ScaffoldAuthoringApp";
import type { ScaffoldLearnerPreviewContent } from "./scaffold-authoring-app-props";

const BEFORE_QUIZ = "Read this introduction.";
const AFTER_QUIZ = "Continue with this lesson.";

describe("Page Quiz Preview integration", () => {
  it.each([
    { quiz: "an empty", populated: false },
    { quiz: "a populated", populated: true },
  ])("previews surrounding Page content with $quiz Quiz", async ({ populated }) => {
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "quiz-preview-revision" }),
    );
    const publish = vi.fn(async (payload: LearnerPublicationPayload) =>
      Result.ok({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-09-06T05:30:00.000Z",
      }),
    );
    const onPreviewContentChange = vi.fn<(content: ScaffoldLearnerPreviewContent | null) => void>();
    const content = createScaffoldDocumentContent({ mode: "page" });
    const surface = content.content?.[0]?.content?.[0];
    const paragraph = surface?.content?.[0];
    if (!surface || !paragraph) throw new Error("Expected the default Page and paragraph.");
    paragraph.content = [{ type: "text", text: BEFORE_QUIZ }];
    surface.content = [
      paragraph,
      {
        type: "paragraph",
        attrs: { id: "afterquiz001" },
        content: [{ type: "text", text: AFTER_QUIZ }],
      },
    ];

    const rendered = await render(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{ id: "quiz-preview-integration", title: "Quiz Preview", mode: "page", content }}
        onPreviewContentChange={onPreviewContentChange}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: {
            getStatus: async () =>
              Result.ok({
                currentArtifactRevision: "quiz-preview-initial-revision",
                publishedArtifactRevision: null,
                publishedAt: null,
              }),
            publish,
          },
          media: null,
        }}
      />,
    );

    try {
      await userEvent.click(page.getByText(BEFORE_QUIZ, { exact: true }));
      await userEvent.keyboard("{End}");
      const blockStrip = page.getByRole("complementary", { name: "Insert block" });
      await userEvent.click(blockStrip.getByRole("button", { name: "Assessment" }));
      // Hold the edit's debounced autosave while exercising the Preview switch.
      const insertQuiz = page.getByRole("button", { name: "Quiz", exact: true });
      await expect.element(insertQuiz).toBeEnabled();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(insertQuiz.element());

      const emptyQuiz = page.getByTestId("quiz-add-question-stage");
      expect(emptyQuiz.element()).toBeVisible();
      if (populated) {
        fireEvent.click(emptyQuiz.getByRole("button", { name: /Multiple choice/ }).element());
        expect(emptyQuiz.query()).toBeNull();
      }

      fireEvent.click(page.getByRole("button", { name: "Switch to preview" }).element());
      const runtime = page.getByTestId("scaffold-runtime-host");
      // Poll on real animation frames without advancing the autosave clock.
      await expect
        .poll(
          async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            return runtime.query() && runtime.getByText(AFTER_QUIZ, { exact: true }).query();
          },
          { interval: 0 },
        )
        .toBeVisible();
      expect(runtime.getByText(BEFORE_QUIZ, { exact: true }).element()).toBeVisible();

      const quizStage = runtime.getByTestId("quiz-stage-viewport");
      const startQuiz = runtime.getByRole("button", { name: "Start quiz" });
      if (populated) {
        expect(startQuiz.element()).toBeVisible();
      } else {
        expect(quizStage.query()).toBeNull();
        expect(startQuiz.query()).toBeNull();
      }
      const preview = onPreviewContentChange.mock.lastCall?.[0];
      const learnerBlocks = preview?.learnerContent.content?.[0]?.content?.[0]?.content;
      expect(learnerBlocks?.map((block) => block.type)).toEqual(
        populated ? ["paragraph", "quiz", "paragraph"] : ["paragraph", "paragraph"],
      );
      expect(saveArtifact).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    } finally {
      try {
        await rendered.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
  });
});
