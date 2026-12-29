import { parseSelectableChoiceMedia } from "@/schemas/shared";
import { requireAssessmentElement } from "@/editor/blocks/assessment/shared/testing/assessment-fixtures";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor, type JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorContent } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { McqSettingsSchema, type McqChoiceLayout } from "@scaffold/contracts";
import { Result } from "better-result";
import { render as renderBrowserReact, type RenderResult } from "vitest-browser-react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type {
  LearnerPublicationPort,
  MediaListItem,
  MediaPort,
  MediaUploadResult,
} from "@/host/ports";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { authoringInteractionRootAttributes } from "@/editor/interactions/dom/authoring-root";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { ScaffoldAuthoringEntry } from "@/editor/shell/authoring/ScaffoldAuthoringEntry";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";

import "@/styles/globals.css";
import "@/theme/app/AppThemeProvider.css";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";
import "@/editor/movement/view/movement-handles.css";

const SVG_CARD_BLUE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%232563eb'/%3E%3C/svg%3E";
const SVG_CARD_GREEN =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%2310b981'/%3E%3C/svg%3E";

const app = createScaffoldApplication();
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn?.();
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function createVisualMcqBlock(options: {
  choiceLayout?: McqChoiceLayout;
  choices: Array<{
    id: string;
    text?: string;
    media?: { mode: "managed"; mediaId: string; alt?: string } | null;
  }>;
}): JSONContent {
  return {
    type: "mcq",
    attrs: {
      id: "mcq___brwva1",
      settings: McqSettingsSchema.parse({
        choiceLayout: options.choiceLayout ?? "visual-cards",
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        points: 1,
        maxAttempts: null,
      }),
      assessment: {
        correctOptionId: options.choices[0]?.id ?? null,
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: "title_brwva1" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "tpara_brwva1" },
            content: [{ type: "text", text: "Visual MCQ authoring" }],
          },
        ],
      },
      {
        type: "assessment_instructions",
        attrs: { id: "instr_brwva1" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ipara_brwva1" },
            content: [{ type: "text", text: "Choose one" }],
          },
        ],
      },
      {
        type: "assessment_prompt",
        attrs: { id: "prmpt_brwva1" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "ppara_brwva1" },
            content: [{ type: "text", text: "Select the right card." }],
          },
        ],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: "group_brwva1" },
        content: options.choices.map((choice, index) => ({
          type: "selectable_choice",
          attrs: {
            id: choice.id,
            ...(choice.media !== undefined ? { media: choice.media } : {}),
          },
          content: [
            {
              type: "selectable_choice_body",
              attrs: { id: `cbody_brwv0${index + 1}` },
              content: [
                choice.text
                  ? {
                      type: "paragraph",
                      attrs: { id: `cpara_brwv0${index + 1}` },
                      content: [{ type: "text", text: choice.text }],
                    }
                  : { type: "paragraph", attrs: { id: `cpara_brwv0${index + 1}` } },
              ],
            },
          ],
        })),
      },
      {
        type: "assessment_actions_group",
        attrs: { id: "actns_brwva1" },
        content: [
          { type: "assessment_hints_group", attrs: { id: "hints_brwva1" } },
          { type: "assessment_summary_feedback", attrs: { id: "sfbck_brwva1" } },
        ],
      },
    ],
  };
}

function wrapInPageDocument(blocks: JSONContent[]): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId: "surfBrwVa001" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Missing page surface");
  surface.content = blocks;
  return doc;
}

function createLearnerPublicationPort(): LearnerPublicationPort {
  return {
    async getStatus() {
      return Result.ok({
        currentArtifactRevision: "rev-1",
        publishedArtifactRevision: null,
        publishedAt: null,
      });
    },
    async publish() {
      throw new Error("Unexpected publish");
    },
  };
}

describe("Visual MCQ authoring in real Chromium", () => {
  it("supports keyboard picker replace preserving alt, keyboard alt edit/clear/undo, and narrow layout with >=44px non-overflowing media actions", async () => {
    await page.viewport(1000, 820);

    const host = document.createElement("div");
    host.className = "sc-app radix-themes light";
    host.style.cssText =
      "box-sizing: border-box; min-height: 600px; padding: 16px; position: relative; width: 760px;";
    const ownerRoot = document.createElement("div");
    for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
      ownerRoot.setAttribute(name, value);
    }
    ownerRoot.className = "sc-app sc-course sc-course-theme-scaffold-flow-v1 radix-themes light";
    ownerRoot.style.cssText =
      "box-sizing: border-box; min-height: 560px; overflow: auto; padding: 16px; position: relative; width: 720px;";
    const reactElement = document.createElement("div");
    ownerRoot.append(reactElement);
    host.append(ownerRoot);
    document.body.append(host);

    const libraryItems: MediaListItem[] = [
      {
        id: "card-green",
        url: SVG_CARD_GREEN,
        mediaType: "image",
        fileName: "green-card.svg",
        mimeType: "image/svg+xml",
        size: 512,
      },
    ];
    const mediaPort: MediaPort = {
      async resolve(mediaId: string) {
        return mediaId === "card-green" ? SVG_CARD_GREEN : SVG_CARD_BLUE;
      },
      async list() {
        return libraryItems;
      },
      async upload() {
        throw new Error("Unexpected upload");
      },
    };

    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: app.authoring }),
    );
    const editor = new Editor({
      editable: true,
      extensions: [...authoringEnv.extensions],
      content: wrapInPageDocument([
        createVisualMcqBlock({
          choices: [
            {
              id: "choice_kb001",
              // Image-only choice to verify alt-based authoring labels.
              media: { mode: "managed", mediaId: "card-blue", alt: "Blue schematic" },
            },
            {
              id: "choice_kb002",
              text: "Second option",
              media: null,
            },
          ],
        }),
      ]),
    });

    const rendered: RenderResult = await renderBrowserReact(
      <OverlayBoundary container={host} kind="viewport">
        <ScaffoldServicesProvider ports={{ media: mediaPort }}>
          {createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />, ownerRoot)}
        </ScaffoldServicesProvider>
      </OverlayBoundary>,
      { baseElement: host, container: reactElement },
    );
    cleanups.push(async () => {
      await rendered.unmount();
      editor.destroy();
      host.remove();
    });

    await waitFor(() =>
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Replace image for Blue schematic"]',
      ),
    );
    await animationFrames(2);

    // 1. Keyboard replace image via FilePickerModal leaving alt blank -> preserves "Blue schematic".
    editor.view.dispatch(closeHistory(editor.state.tr));
    const replaceBtn = requirePresent(
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Replace image for Blue schematic"]',
      ),
    );
    replaceBtn.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Choose image: green-card.svg"]'),
    );
    const libraryItem = requirePresent(
      host.querySelector<HTMLButtonElement>('button[aria-label="Choose image: green-card.svg"]'),
    );
    libraryItem.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => !host.querySelector('[role="dialog"]'));
    await waitFor(() => {
      const media = readChoiceMedia(editor, "choice_kb001");
      return (
        media?.mode === "managed" &&
        media.mediaId === "card-green" &&
        media.alt === "Blue schematic"
      );
    });
    await animationFrames(2);

    // 2. Keyboard edit alt text via accessible popover, then Undo, then clear alt text.
    editor.view.dispatch(closeHistory(editor.state.tr));
    const editAltBtn = requirePresent(
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Edit alt text for Blue schematic"]',
      ),
    );
    editAltBtn.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => document.activeElement instanceof HTMLInputElement);
    expect(requireAssessmentElement(document.activeElement, HTMLInputElement).value).toBe(
      "Blue schematic",
    );
    await userEvent.keyboard("{Backspace}Green schematic{Enter}");

    await waitFor(() => readChoiceMedia(editor, "choice_kb001")?.alt === "Green schematic");
    await waitFor(() =>
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Toggle whether Green schematic is correct"]',
      ),
    );

    // Undo restores "Blue schematic".
    expect(editor.commands.undo()).toBe(true);
    await waitFor(() => readChoiceMedia(editor, "choice_kb001")?.alt === "Blue schematic");

    // Reopen via keyboard and deliberately clear alt text.
    const reopenedEditAltBtn = requirePresent(
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Edit alt text for Blue schematic"]',
      ),
    );
    reopenedEditAltBtn.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
        (btn) => btn.textContent?.trim() === "Clear alt text",
      ),
    );
    const clearBtn = requirePresent(
      Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
        (btn) => btn.textContent?.trim() === "Clear alt text",
      ),
    );
    clearBtn.focus();
    await userEvent.keyboard("{Enter}");

    await waitFor(() => readChoiceMedia(editor, "choice_kb001")?.alt === undefined);
    await waitFor(() =>
      ownerRoot.querySelector<HTMLButtonElement>(
        'button[aria-label="Toggle whether choice 1 is correct"]',
      ),
    );

    // 3. Narrow layout: card with 3 media overlay actions keeps >=44px targets, zero overflow, no clipping.
    ownerRoot.style.width = "260px";
    await animationFrames(2);
    const card = ownerRoot.querySelector<HTMLElement>(
      '.sc-course-assessment-choice--authoring[data-choice-layout="visual-cards"]',
    );
    expect(card).not.toBeNull();
    expect(requirePresent(card).scrollWidth).toBeLessThanOrEqual(
      requirePresent(card).clientWidth + 1,
    );

    const mediaBox = requirePresent(
      requirePresent(card).querySelector<HTMLElement>(".sc-course-assessment-choice__media"),
    );
    const mediaBoxRect = mediaBox.getBoundingClientRect();
    const overlayButtons = Array.from(
      requirePresent(card).querySelectorAll<HTMLButtonElement>(
        ".sc-app-assessment-choice__media-action",
      ),
    );
    expect(overlayButtons).toHaveLength(3);
    for (const button of overlayButtons) {
      const rect = button.getBoundingClientRect();
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.left).toBeGreaterThanOrEqual(mediaBoxRect.left - 1);
      expect(rect.right).toBeLessThanOrEqual(mediaBoxRect.right + 1);
    }
    const allActionButtons = Array.from(
      requirePresent(card).querySelectorAll<HTMLButtonElement>(
        ".sc-app-assessment-choice__authoring-action",
      ),
    );
    expect(allActionButtons.length).toBeGreaterThanOrEqual(5);
    for (const button of allActionButtons) {
      expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
  });

  it("ScaffoldAuthoringEntry: cancels pending upload on visual-cards -> list switch and does not reopen picker on return", async () => {
    await page.viewport(1000, 820);

    const mountedEditors: Editor[] = [];
    const originalMount = Reflect.get(Editor.prototype, "mount") as Editor["mount"];
    vi.spyOn(Editor.prototype, "mount").mockImplementation(function (this: Editor, ...args) {
      mountedEditors.push(this);
      return originalMount.apply(this, args);
    });

    const host = document.createElement("div");
    host.style.cssText = "box-sizing: border-box; min-height: 700px; width: 960px;";
    document.body.append(host);

    const pendingUpload = deferred<MediaUploadResult>();
    let uploadStarted = false;
    const mediaPort: MediaPort = {
      async resolve(mediaId: string) {
        return mediaId === "card-green" ? SVG_CARD_GREEN : SVG_CARD_BLUE;
      },
      async upload() {
        uploadStarted = true;
        return pendingUpload.promise;
      },
    };

    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={app}
        artifact={{
          id: "artifact-brw-layout",
          mode: "page",
          title: "Browser layout switch",
          content: wrapInPageDocument([
            createVisualMcqBlock({
              choiceLayout: "visual-cards",
              choices: [
                { id: "choice_bls01", text: "Alpha card", media: null },
                { id: "choice_bls02", text: "Beta card", media: null },
              ],
            }),
          ]),
        }}
        services={{
          artifactCreation: {
            async createArtifactMetadata() {
              throw new Error("Unexpected create");
            },
          },
          artifactPersistence: {
            async saveArtifact() {
              return Result.ok({ artifactRevision: "rev-1" });
            },
          },
          learnerPublication: createLearnerPublicationPort(),
          media: mediaPort,
        }}
      />,
      { container: host },
    );
    cleanups.push(async () => {
      await rendered.unmount();
      host.remove();
    });

    const addBtn = await waitFor(() =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Add image for Alpha card"]'),
    );
    const liveEditor = mountedEditors.at(-1);
    expect(liveEditor).toBeDefined();

    addBtn.click();

    const fileInput = await waitFor(() =>
      document.querySelector<HTMLInputElement>('input[type="file"][aria-label="Choose image"]'),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File(["png"], "card.png", { type: "image/png" }));
    Object.defineProperty(fileInput, "files", { value: transfer.files, configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    await waitFor(() => uploadStarted);

    const setLayout = (choiceLayout: McqChoiceLayout) => {
      let target: { pos: number; node: ProseMirrorNode } | null = null;
      requirePresent(liveEditor).state.doc.descendants((node, pos) => {
        if (node.type.name === "mcq") {
          target = { pos, node };
          return false;
        }
        return true;
      });
      if (!target) throw new Error("Missing mcq node");
      const { pos: mcqPos, node: mcqNode } = target as { pos: number; node: ProseMirrorNode };
      requirePresent(liveEditor).view.dispatch(
        requirePresent(liveEditor).state.tr.setNodeMarkup(mcqPos, null, {
          ...mcqNode.attrs,
          settings: McqSettingsSchema.parse({
            ...McqSettingsSchema.parse(mcqNode.attrs["settings"] ?? {}),
            choiceLayout,
          }),
        }),
      );
    };

    setLayout("list");
    await waitFor(() => !document.querySelector('[role="dialog"]'));
    await waitFor(() => Boolean(host.querySelector('[data-mcq-choice-layout="list"]')));

    pendingUpload.resolve({
      id: "stale-browser-upload",
      url: SVG_CARD_BLUE,
      mediaType: "image",
      fileName: "card.png",
      mimeType: "image/png",
      size: 3,
    });
    await pendingUpload.promise;
    await animationFrames(2);

    expect(readChoiceMedia(requirePresent(liveEditor), "choice_bls01")).toBeNull();

    setLayout("visual-cards");
    await waitFor(() => Boolean(host.querySelector('[data-mcq-choice-layout="visual-cards"]')));
    await animationFrames(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

function readChoiceMedia(
  editor: Editor,
  choiceId: string,
): ReturnType<typeof parseSelectableChoiceMedia> {
  let result: ReturnType<typeof parseSelectableChoiceMedia> = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "selectable_choice" && node.attrs["id"] === choiceId) {
      result = parseSelectableChoiceMedia(node.attrs["media"]);
      return false;
    }
    return true;
  });
  return result;
}

async function waitFor<T>(
  condition: () => T | null | false | undefined,
  timeoutMs = 6000,
): Promise<T> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const value = condition();
    if (value) return value;
    await new Promise((resolve) => window.setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for browser condition.");
}

async function animationFrames(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  }
}
