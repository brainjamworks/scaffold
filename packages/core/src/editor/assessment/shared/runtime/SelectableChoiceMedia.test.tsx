// @vitest-environment happy-dom
import { requirePresent } from "../../testing/require-present.test-helper";

import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSONContent } from "@tiptap/core";
import {
  McqSettingsSchema,
  SingleSelectAssessmentSchema,
  SingleSelectResponseSchema,
  type AssessmentTargetContract,
  type ImageBlockAttrs,
} from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { projectLearnerPublication } from "@/authoring/publication/document-projection";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { AssessmentPort, MediaPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { AssessmentRuntimeProvider } from "@/runtime/assessment/AssessmentRuntimeProvider";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";

import { SelectableChoiceCourseOption } from "./SelectableChoiceCourseOption";
import { SelectableChoiceMedia, useResolvedChoiceMedia } from "./SelectableChoiceMedia";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

const VALID_DATA_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const VALID_DATA_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10' fill='blue'/%3E%3C/svg%3E";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMediaPort(resolve: MediaPort["resolve"]): MediaPort {
  return {
    resolve,
    upload: vi.fn(async () => {
      throw new Error("Upload is not used in runtime tests.");
    }),
  };
}

function createSingleSelectAssessmentPort(targets: AssessmentTargetContract[]): AssessmentPort {
  const byId = new Map(targets.map((target) => [target.targetId, target]));
  return {
    type: "runtime",
    async submit(request) {
      const target = byId.get(request.targetId);
      if (
        !target ||
        target.interaction.kind !== "single-select" ||
        target.assessment.kind !== "single-select"
      ) {
        throw new Error(`Expected single-select target ${request.targetId}`);
      }
      const response = SingleSelectResponseSchema.parse(request.response);
      const assessment = target.assessment;
      const isCorrect = response.optionId === assessment.correctOptionId;
      const items = Object.fromEntries(
        target.interaction.options.map((option) => [
          option.id,
          {
            correct: option.id === response.optionId && isCorrect,
            expected: option.id === assessment.correctOptionId,
            given: option.id === response.optionId,
          },
        ]),
      );
      return {
        problem: {
          response,
          submitted: true,
          attemptNumber: 1,
          hintsShown: 0,
          checkResult: null,
          submissionResult: {
            isCorrect,
            score: { scaled: isCorrect ? 1 : 0, raw: isCorrect ? 1 : 0, min: 0, max: 1 },
            feedback: null,
            items,
          },
        },
      };
    },
    async revealAnswer(request) {
      const target = byId.get(request.targetId);
      if (!target) throw new Error(`Missing target ${request.targetId}`);
      return { answerKey: SingleSelectAssessmentSchema.parse(target.assessment) };
    },
  };
}

interface TestChoiceSpec {
  readonly id: string;
  readonly text?: string;
  readonly media?: ImageBlockAttrs | null;
}

function buildPageMcqDocument(
  choices: readonly TestChoiceSpec[],
  options: { choiceLayout?: "list" | "visual-cards"; blockId?: string } = {},
): JSONContent {
  const blockId = options.blockId ?? "mcq___631001";
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId: "surface63101" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Missing page surface");

  surface.content = [
    {
      type: "mcq",
      attrs: {
        id: blockId,
        settings: McqSettingsSchema.parse({
          choiceLayout: options.choiceLayout ?? "visual-cards",
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          points: 1,
          maxAttempts: 2,
        }),
        assessment: {
          correctOptionId: requirePresent(choices[0]).id,
          feedbackByOptionId: {},
          summaryFeedback: null,
        },
      },
      content: [
        {
          type: "assessment_title",
          attrs: { id: "title_631001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "tpara_631001" },
              content: [{ type: "text", text: "Choice media resilience" }],
            },
          ],
        },
        {
          type: "assessment_instructions",
          attrs: { id: "instr_631001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "ipara_631001" },
              content: [{ type: "text", text: "Select one choice" }],
            },
          ],
        },
        {
          type: "assessment_prompt",
          attrs: { id: "prmpt_631001" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "ppara_631001" },
              content: [{ type: "text", text: "Which diagram matches the prompt?" }],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          attrs: { id: "group_631001" },
          content: choices.map((choice, idx) => ({
            type: "selectable_choice",
            attrs: {
              id: choice.id,
              ...(choice.media !== undefined ? { media: choice.media } : {}),
            },
            content: [
              {
                type: "selectable_choice_body",
                attrs: { id: `cbody_63100${idx + 1}` },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: `cpara_63100${idx + 1}` },
                    ...(choice.text !== undefined
                      ? { content: [{ type: "text", text: choice.text }] }
                      : {}),
                  },
                ],
              },
            ],
          })),
        },
        {
          type: "assessment_actions_group",
          attrs: { id: "actns_631001" },
          content: [
            { type: "assessment_hints_group", attrs: { id: "hints_631001" } },
            { type: "assessment_summary_feedback", attrs: { id: "sfbck_631001" } },
          ],
        },
      ],
    },
  ];

  return doc;
}

function mountLearnerMcq(
  choices: readonly TestChoiceSpec[],
  media: MediaPort | null,
  options: { choiceLayout?: "list" | "visual-cards" } = {},
) {
  const authorDoc = buildPageMcqDocument(choices, options);
  const publication = projectLearnerPublication(
    { status: "supported", canonicalDocument: authorDoc },
    builtInBlockRegistry,
    builtInSurfaceVariantRegistry,
  );
  if (publication.status !== "supported") {
    throw new Error("Expected supported learner publication");
  }

  return render(
    <ScaffoldLearnerApp
      composition={runtimeComposition}
      bootstrap={{
        artifactId: "artifact-riz-631",
        title: "RIZ-631 Learner Runtime",
        mode: "page",
        publication: {
          status: "supported",
          learnerContent: publication.learnerContent,
        },
      }}
      services={{
        assessment: createSingleSelectAssessmentPort(publication.assessmentTargets),
        media,
      }}
    />,
  );
}

function MediaHookProbe({ media }: { readonly media: ImageBlockAttrs | null }) {
  const { errorMessage, failureReason, resolvedUrl, reportLoadError } =
    useResolvedChoiceMedia(media);
  return (
    <div
      data-testid="choice-media-probe"
      data-url={resolvedUrl ?? ""}
      data-error={errorMessage ?? ""}
      data-reason={failureReason ?? ""}
    >
      <button type="button" onClick={reportLoadError}>
        Trigger load error
      </button>
    </div>
  );
}

describe("RIZ-631 selectable choice learner media and accessible naming", () => {
  it("preserves authored alt on image-only radio across loading, rejection, and image onError with friendly redacted fallback", async () => {
    const deferredLoading = createDeferred<string>();
    const deferredReject = createDeferred<string>();
    const rawHostError = "ECONNREFUSED https://internal-storage.corp/bucket/key?token=secret123";

    const resolve = vi.fn((mediaId: string) => {
      if (mediaId === "img-loading") return deferredLoading.promise;
      if (mediaId === "img-reject") return deferredReject.promise;
      if (mediaId === "img-404") return Promise.resolve("https://cdn.example.test/missing-404.png");
      throw new Error(`Unexpected mediaId ${mediaId}`);
    });

    mountLearnerMcq(
      [
        {
          id: "choice_63101",
          media: { mode: "managed", mediaId: "img-loading", alt: "Open switch diagram" },
        },
        {
          id: "choice_63102",
          media: { mode: "managed", mediaId: "img-reject", alt: "Closed switch diagram" },
        },
        {
          id: "choice_63103",
          media: { mode: "managed", mediaId: "img-404", alt: "Parallel lamp diagram" },
        },
      ],
      createMediaPort(resolve),
    );

    // 1. While loading: image-only radio keeps authored alt as accessible name + visible useful fallback.
    const loadingRadio = await screen.findByRole("radio", { name: "Open switch diagram" });
    const loadingOption = requireChoiceOption(loadingRadio);
    expect(loadingOption.querySelector('[data-choice-media-state="loading"]')).not.toBeNull();
    expect(within(loadingOption).getByRole("status")).toHaveTextContent(
      "Open switch diagram — Loading image...",
    );

    // Rejecting choice while loading still keeps authored alt.
    const rejectingRadio = screen.getByRole("radio", { name: "Closed switch diagram" });
    const rejectingOption = requireChoiceOption(rejectingRadio);
    expect(rejectingOption.querySelector('[data-choice-media-state="loading"]')).not.toBeNull();

    // 2. Host rejection: raw host error must NEVER appear as label or visible text; authored alt stays intact.
    await act(async () => {
      deferredReject.reject(new Error(rawHostError));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(rejectingOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    });
    expect(screen.getByRole("radio", { name: "Closed switch diagram" })).toBe(rejectingRadio);
    expect(within(rejectingOption).getByRole("alert")).toHaveTextContent(
      "Closed switch diagram — Image unavailable",
    );
    expect(document.body.textContent).not.toContain("ECONNREFUSED");
    expect(document.body.textContent).not.toContain("secret123");
    expect(document.body.textContent).not.toContain("internal-storage.corp");

    // 3. Ready -> image onError (404): transitions to friendly error fallback while keeping authored alt name.
    const error404Radio = screen.getByRole("radio", { name: "Parallel lamp diagram" });
    const error404Option = requireChoiceOption(error404Radio);
    const loadedImg = await waitFor(() => {
      const img = error404Option.querySelector<HTMLImageElement>("img");
      expect(img).not.toBeNull();
      return requirePresent(img);
    });
    expect(loadedImg).toHaveAttribute("src", "https://cdn.example.test/missing-404.png");
    expect(loadedImg).toHaveAttribute("alt", "Parallel lamp diagram");

    fireEvent.error(loadedImg);

    await waitFor(() => {
      expect(error404Option.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
      expect(error404Option.querySelector("img")).toBeNull();
    });
    expect(screen.getByRole("radio", { name: "Parallel lamp diagram" })).toBe(error404Radio);
    expect(within(error404Option).getByRole("alert")).toHaveTextContent(
      "Parallel lamp diagram — Image unavailable",
    );

    // 4. Resolving the first choice transitions cleanly to ready and keeps exact same accessible name.
    await act(async () => {
      deferredLoading.resolve("https://cdn.example.test/open-switch.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(loadingOption.querySelector('[data-choice-media-state="ready"]')).not.toBeNull();
    });
    expect(screen.getByRole("radio", { name: "Open switch diagram" })).toBe(loadingRadio);
  });

  it("never hangs on blank or whitespace managed mediaId, blank resolved URL, or missing mediaPort", async () => {
    const resolve = vi.fn(async (mediaId: string) => {
      if (mediaId === "returns-empty") return "";
      if (mediaId === "returns-whitespace") return "   \t\n  ";
      throw new Error(`Unexpected resolve for ${mediaId}`);
    });

    mountLearnerMcq(
      [
        {
          id: "choice_63111",
          media: { mode: "managed", mediaId: "", alt: "Blank id diagram" },
        },
        {
          id: "choice_63112",
          media: { mode: "managed", mediaId: "   ", alt: "   " },
        },
        {
          id: "choice_63113",
          media: { mode: "managed", mediaId: "returns-empty", alt: "Empty URL diagram" },
        },
        {
          id: "choice_63114",
          media: { mode: "managed", mediaId: "returns-whitespace" },
        },
      ],
      createMediaPort(resolve),
    );

    // Blank and whitespace mediaIds enter error state immediately without calling mediaPort.resolve.
    const blankIdRadio = await screen.findByRole("radio", { name: "Blank id diagram" });
    const blankIdOption = requireChoiceOption(blankIdRadio);
    expect(blankIdOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    expect(within(blankIdOption).getByRole("alert")).toHaveTextContent(
      "Blank id diagram — Image unavailable",
    );

    // Whitespace-only alt falls back to Choice 2 in both accessible name and visible fallback.
    const wsIdRadio = screen.getByRole("radio", { name: "Choice 2" });
    const wsIdOption = requireChoiceOption(wsIdRadio);
    expect(wsIdOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    expect(within(wsIdOption).getByRole("alert")).toHaveTextContent("Choice 2 — Image unavailable");

    // Empty / whitespace resolved URLs transition out of loading into error state.
    const emptyUrlRadio = screen.getByRole("radio", { name: "Empty URL diagram" });
    const emptyUrlOption = requireChoiceOption(emptyUrlRadio);
    const wsUrlRadio = screen.getByRole("radio", { name: "Choice 4" });
    const wsUrlOption = requireChoiceOption(wsUrlRadio);

    await waitFor(() => {
      expect(emptyUrlOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
      expect(wsUrlOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    });
    expect(within(emptyUrlOption).getByRole("alert")).toHaveTextContent(
      "Empty URL diagram — Image unavailable",
    );
    expect(within(wsUrlOption).getByRole("alert")).toHaveTextContent(
      "Choice 4 — Image unavailable",
    );

    // Never invoked resolve for blank or whitespace mediaIds.
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledWith("returns-empty");
    expect(resolve).toHaveBeenCalledWith("returns-whitespace");

    // Missing mediaPort also fails cleanly without leaking "No media port configured."
    cleanup();
    mountLearnerMcq(
      [
        {
          id: "choice_63115",
          media: { mode: "managed", mediaId: "valid-id", alt: "No port diagram" },
        },
      ],
      null,
    );
    const noPortRadio = await screen.findByRole("radio", { name: "No port diagram" });
    const noPortOption = requireChoiceOption(noPortRadio);
    expect(noPortOption.querySelector('[data-choice-media-state="error"]')).not.toBeNull();
    expect(within(noPortOption).getByRole("alert")).toHaveTextContent(
      "No port diagram — Image unavailable",
    );
    expect(document.body.textContent).not.toContain("No media port");
  });

  it("enforces existing URL safety policies for external and resolved managed media and trims valid whitespace", async () => {
    const unsafeExternalCases: Array<[string, string]> = [
      ["javascript scheme", "javascript:alert(1)"],
      ["html data URL", "data:text/html,<script>alert(1)</script>"],
      ["svg data URL as external", VALID_DATA_SVG],
      ["blob URL as external", "blob:https://example.test/123"],
      ["protocol-relative URL", "//evil.example/a.png"],
      ["relative path as external", "/media/local.png"],
      ["blank external src", "   "],
    ];

    for (const [label, badSrc] of unsafeExternalCases) {
      const { unmount } = render(
        <ScaffoldServicesProvider ports={{ media: null }}>
          <SelectableChoiceMedia
            media={{ mode: "external", src: badSrc, alt: `Alt for ${label}` }}
            variant="runtime"
          />
        </ScaffoldServicesProvider>,
      );

      expect(
        document.querySelector('[data-choice-media-state="error"]'),
        `expected error state for external ${label}`,
      ).not.toBeNull();
      expect(document.querySelector("img")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(`Alt for ${label} — Image unavailable`);
      unmount();
    }

    // Valid external URL with surrounding whitespace is trimmed and allowed.
    const validExternal = render(
      <ScaffoldServicesProvider ports={{ media: null }}>
        <SelectableChoiceMedia
          media={{
            mode: "external",
            src: "  https://images.example.test/valid.png  ",
            alt: "  Valid external diagram  ",
          }}
          variant="runtime"
        />
      </ScaffoldServicesProvider>,
    );
    const externalImg = screen.getByRole("img", { name: "Valid external diagram" });
    expect(externalImg).toHaveAttribute("src", "https://images.example.test/valid.png");
    validExternal.unmount();

    // Unsafe resolved managed URLs are blocked; safe managed URLs (http/https, root-relative, blob, data:image/*) pass.
    const managedCases: Array<{
      id: string;
      resolved: string;
      expectedState: "ready" | "error";
      expectedSrc?: string;
    }> = [
      { id: "bad-js", resolved: "javascript:alert(1)", expectedState: "error" },
      { id: "bad-html", resolved: "data:text/html,<b>x</b>", expectedState: "error" },
      { id: "bad-proto-rel", resolved: "//evil.example/x.png", expectedState: "error" },
      { id: "bad-ftp", resolved: "ftp://example.test/x.png", expectedState: "error" },
      { id: "bad-blank", resolved: "   ", expectedState: "error" },
      {
        id: "ok-https",
        resolved: "  https://cdn.example.test/ok.png  ",
        expectedState: "ready",
        expectedSrc: "https://cdn.example.test/ok.png",
      },
      {
        id: "ok-rel",
        resolved: " /media/diagram.png ",
        expectedState: "ready",
        expectedSrc: "/media/diagram.png",
      },
      {
        id: "ok-blob",
        resolved: "blob:https://example.test/abc-123",
        expectedState: "ready",
        expectedSrc: "blob:https://example.test/abc-123",
      },
      {
        id: "ok-data-png",
        resolved: VALID_DATA_PNG,
        expectedState: "ready",
        expectedSrc: VALID_DATA_PNG,
      },
      {
        id: "ok-data-svg",
        resolved: VALID_DATA_SVG,
        expectedState: "ready",
        expectedSrc: VALID_DATA_SVG,
      },
    ];

    for (const testCase of managedCases) {
      const port = createMediaPort(vi.fn(async () => testCase.resolved));
      const view = render(
        <ScaffoldServicesProvider ports={{ media: port }}>
          <SelectableChoiceMedia
            media={{ mode: "managed", mediaId: `  ${testCase.id}  `, alt: testCase.id }}
            variant="runtime"
          />
        </ScaffoldServicesProvider>,
      );

      await waitFor(() => {
        expect(
          document.querySelector(`[data-choice-media-state="${testCase.expectedState}"]`),
        ).not.toBeNull();
      });
      expect(port.resolve).toHaveBeenCalledWith(testCase.id);
      if (testCase.expectedState === "ready") {
        expect(screen.getByRole("img", { name: testCase.id })).toHaveAttribute(
          "src",
          testCase.expectedSrc,
        );
      } else {
        expect(document.querySelector("img")).toBeNull();
      }
      view.unmount();
    }
  });

  it("guards against stale resolves/rejections after swaps, mediaPort swaps, round-trips, and unmount", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    // 1. Unmount while pending (both resolve and reject settle after unmount).
    const deferredUnmountOk = createDeferred<string>();
    const unmountOkPort = createMediaPort(vi.fn(() => deferredUnmountOk.promise));
    const firstView = render(
      <ScaffoldServicesProvider ports={{ media: unmountOkPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "unmount-ok" }} />
      </ScaffoldServicesProvider>,
    );
    firstView.unmount();
    await act(async () => {
      deferredUnmountOk.resolve("https://cdn.example.test/late-ok.png");
      await Promise.resolve();
      await Promise.resolve();
    });

    const deferredUnmountErr = createDeferred<string>();
    const unmountErrPort = createMediaPort(vi.fn(() => deferredUnmountErr.promise));
    const secondView = render(
      <ScaffoldServicesProvider ports={{ media: unmountErrPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "unmount-err" }} />
      </ScaffoldServicesProvider>,
    );
    secondView.unmount();
    await act(async () => {
      deferredUnmountErr.reject(new Error("late failure after unmount"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();

    // 2. Swap A -> B while A is pending: late A resolve and late A reject must not overwrite B.
    const deferredA = createDeferred<string>();
    const deferredB = createDeferred<string>();
    const deferredC = createDeferred<string>();
    const swapPort = createMediaPort(
      vi.fn((mediaId: string) => {
        if (mediaId === "asset-a") return deferredA.promise;
        if (mediaId === "asset-b") return deferredB.promise;
        if (mediaId === "asset-c") return deferredC.promise;
        throw new Error(`Unexpected ${mediaId}`);
      }),
    );

    const view = render(
      <ScaffoldServicesProvider ports={{ media: swapPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "asset-a" }} />
      </ScaffoldServicesProvider>,
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-url", "");

    view.rerender(
      <ScaffoldServicesProvider ports={{ media: swapPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "asset-b" }} />
      </ScaffoldServicesProvider>,
    );

    // Late A resolve must not overwrite B's loading state.
    await act(async () => {
      deferredA.resolve("https://cdn.example.test/stale-a.png");
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-url", "");
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-error", "");

    // B resolves cleanly.
    await act(async () => {
      deferredB.resolve("https://cdn.example.test/fresh-b.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/fresh-b.png",
      );
    });

    // Swap B -> C (pending) -> external; late C rejection must not overwrite external.
    view.rerender(
      <ScaffoldServicesProvider ports={{ media: swapPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "asset-c" }} />
      </ScaffoldServicesProvider>,
    );
    view.rerender(
      <ScaffoldServicesProvider ports={{ media: swapPort }}>
        <MediaHookProbe
          media={{ mode: "external", src: "https://cdn.example.test/external-d.png" }}
        />
      </ScaffoldServicesProvider>,
    );
    await act(async () => {
      deferredC.reject(new Error("Stale C host failure"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
      "data-url",
      "https://cdn.example.test/external-d.png",
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-error", "");

    // 3. mediaPort swap for the SAME mediaId drops stale URL and stale load error immediately.
    const port1Deferred = createDeferred<string>();
    const port2Deferred = createDeferred<string>();
    const port1 = createMediaPort(vi.fn(() => port1Deferred.promise));
    const port2 = createMediaPort(vi.fn(() => port2Deferred.promise));
    const sameMedia: ImageBlockAttrs = { mode: "managed", mediaId: "shared-asset" };

    view.rerender(
      <ScaffoldServicesProvider ports={{ media: port1 }}>
        <MediaHookProbe media={sameMedia} />
      </ScaffoldServicesProvider>,
    );
    await act(async () => {
      port1Deferred.resolve("https://cdn.example.test/port1.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/port1.png",
      );
    });

    // Trigger load error on port1 URL.
    fireEvent.click(screen.getByRole("button", { name: "Trigger load error" }));
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
      "data-error",
      "Image unavailable",
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-reason", "load-failed");

    // Swap to port2 -> clears stale URL and stale load-failed state immediately.
    view.rerender(
      <ScaffoldServicesProvider ports={{ media: port2 }}>
        <MediaHookProbe media={sameMedia} />
      </ScaffoldServicesProvider>,
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-url", "");
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-error", "");

    await act(async () => {
      port2Deferred.resolve("https://cdn.example.test/port2.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/port2.png",
      );
    });

    // 4. Round-trip A (resolved) -> B (pending) -> A (new pending) must not flash stale A v1 URL.
    const rtB = createDeferred<string>();
    const rtA2 = createDeferred<string>();
    let aCalls = 0;
    const rtPort = createMediaPort(
      vi.fn((mediaId: string) => {
        if (mediaId === "rt-a") {
          aCalls += 1;
          return aCalls === 1
            ? Promise.resolve("https://cdn.example.test/rt-a-v1.png")
            : rtA2.promise;
        }
        return rtB.promise;
      }),
    );

    view.rerender(
      <ScaffoldServicesProvider ports={{ media: rtPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "rt-a" }} />
      </ScaffoldServicesProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/rt-a-v1.png",
      );
    });

    view.rerender(
      <ScaffoldServicesProvider ports={{ media: rtPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "rt-b" }} />
      </ScaffoldServicesProvider>,
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-url", "");

    view.rerender(
      <ScaffoldServicesProvider ports={{ media: rtPort }}>
        <MediaHookProbe media={{ mode: "managed", mediaId: "rt-a" }} />
      </ScaffoldServicesProvider>,
    );
    expect(screen.getByTestId("choice-media-probe")).toHaveAttribute("data-url", "");

    await act(async () => {
      rtB.reject(new Error("cancelled B"));
      rtA2.resolve("https://cdn.example.test/rt-a-v2.png");
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("choice-media-probe")).toHaveAttribute(
        "data-url",
        "https://cdn.example.test/rt-a-v2.png",
      );
    });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("preserves ordinary text choice compatibility, whitespace-only choiceText fallback, and text+image stable names", async () => {
    const user = userEvent.setup();
    const deferredTextMedia = createDeferred<string>();

    // 1. Ordinary text-only MCQ: radios use native <label> naming (no aria-label override) and keyboard/click selection works.
    mountLearnerMcq(
      [
        { id: "choice_txt01", text: "Alpha option" },
        { id: "choice_txt02", text: "Beta option" },
      ],
      null,
      { choiceLayout: "list" },
    );

    const alphaRadio = await screen.findByRole("radio", { name: "Alpha option" });
    const betaRadio = screen.getByRole("radio", { name: "Beta option" });
    expect(alphaRadio).not.toHaveAttribute("aria-label");
    expect(betaRadio).not.toHaveAttribute("aria-label");

    await user.click(betaRadio);
    expect(betaRadio).toBeChecked();

    cleanup();

    // 2. Text + image choice keeps choiceText as stable accessible name across loading and rejection.
    mountLearnerMcq(
      [
        {
          id: "choice_mix01",
          text: "Parallel circuit",
          media: { mode: "managed", mediaId: "mix-img", alt: "Parallel circuit diagram" },
        },
        {
          id: "choice_mix02",
          text: "   ",
          media: { mode: "managed", mediaId: "mix-img", alt: "  Trimmed alt diagram  " },
        },
      ],
      createMediaPort(vi.fn(() => deferredTextMedia.promise)),
    );

    const mixRadio = await screen.findByRole("radio", { name: "Parallel circuit" });
    const wsTextRadio = screen.getByRole("radio", { name: "Trimmed alt diagram" });
    expect(mixRadio).toHaveAccessibleName("Parallel circuit");
    expect(wsTextRadio).toHaveAccessibleName("Trimmed alt diagram");

    await act(async () => {
      deferredTextMedia.reject(new Error("502 Bad Gateway from internal-cdn"));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(document.querySelectorAll('[data-choice-media-state="error"]')).toHaveLength(2);
    });
    expect(mixRadio).toHaveAccessibleName("Parallel circuit");
    expect(wsTextRadio).toHaveAccessibleName("Trimmed alt diagram");
    expect(document.body.textContent).not.toContain("502 Bad Gateway");

    // Direct SelectableChoiceCourseOption whitespace-only choiceText without media uses trimmed fallback label.
    cleanup();
    render(
      <ScaffoldArtifactIdentityProvider artifactId="artifact-riz-631-direct">
        <AssessmentRuntimeProvider>
          <SelectableChoiceCourseOption
            assessmentTargetId={null}
            choiceId="ws-only-choice"
            choiceText="   "
            fallbackChoiceLabel="  Choice 5  "
          >
            <div> </div>
          </SelectableChoiceCourseOption>
          <SelectableChoiceCourseOption
            assessmentTargetId={null}
            choiceId="all-blank-choice"
            choiceText="   "
            mediaAlt="   "
            fallbackChoiceLabel="   "
          >
            <div> </div>
          </SelectableChoiceCourseOption>
        </AssessmentRuntimeProvider>
      </ScaffoldArtifactIdentityProvider>,
    );
    expect(screen.getByRole("radio", { name: "Choice 5" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Choice" })).toBeInTheDocument();
  });
});

function requireChoiceOption(element: HTMLElement): HTMLElement {
  const option = element.closest("[data-selectable-choice-option]");
  if (!(option instanceof HTMLElement)) throw new Error("Expected selectable choice option.");
  return option;
}
