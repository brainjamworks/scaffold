import "@/styles/globals.css";

import { EmbeddedNodeIdSchema, FillBlanksPrivateAssessmentSchema } from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import type { Plugin } from "@tiptap/pm/state";
import { undoDepth } from "@tiptap/pm/history";
import { render } from "vitest-browser-react";
import { expect, it, vi } from "vite-plus/test";
import type { ReactNode } from "react";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor.test-harness";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { deleteLayer } from "@/document/authoring/layers/layer-authoring-commands";
import { DocumentOutlineHost } from "@/editor/shell/outline/DocumentOutlineHost";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

const ports = {
  media: {
    context: "preview" as const,
    resolve: async () =>
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='200'/%3E",
    upload: async () => {
      throw new Error("Unexpected image upload");
    },
  },
};
const theme = createDefaultPersistedCourseTheme();

const region = EmbeddedNodeIdSchema.parse("mountedreg01");
const fallback = EmbeddedNodeIdSchema.parse("mountedlay01");
const removed = EmbeddedNodeIdSchema.parse("mountedlay02");

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected mounted fixture value.");
  return value;
}

function findJson(root: JSONContent, type: string): JSONContent | undefined {
  if (root.type === type) return root;
  for (const child of root.content ?? []) {
    const match = findJson(child, type);
    if (match) return match;
  }
  return undefined;
}

function assignIds(node: JSONContent): void {
  if (node.type !== "text") {
    node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
  }
  for (const child of node.content ?? []) assignIds(child);
}

function mountedEditor(element: Element): Editor {
  // Tiptap exposes its controller on the ProseMirror root after creating the view.
  const editor: unknown = "editor" in element ? element.editor : undefined;
  if (!(editor instanceof Editor)) throw new Error("Expected a Tiptap editor on the field root.");
  return editor;
}

function expectMountedPluginOrder(editor: Editor): void {
  const plugins = editor.state.plugins;
  const keyed = (name: string) =>
    plugins.findIndex(
      ({ spec: { key } }) =>
        key && "key" in key && typeof key.key === "string" && key.key.split("$")[0] === name,
    );
  // Match unkeyed plugins by their distinctive hook
  // references so unrelated defaults can move without pinning numeric indexes.
  const appendHook = (marker: string) =>
    plugins.findIndex((plugin: Plugin) =>
      plugin.spec.appendTransaction?.toString().includes(marker),
    );
  const unavailableClipboard = plugins.findIndex((plugin) =>
    plugin.spec.props?.handlePaste?.toString().includes("containsUnavailableContent"),
  );
  const clipboard = keyed("scaffoldStructuralClipboardRevision");
  const uniqueId = keyed("uniqueID");
  const history = keyed("history");
  const selection = appendHook("instanceof GapCursor");
  const labels = appendHook("collectSplitLabelAdjustments");
  const guard = keyed("sc-layer-editing-boundary");
  const lifecycle = keyed("documentAuthoringLifecycle");

  expect(unavailableClipboard).toBeGreaterThanOrEqual(0);
  expect(clipboard).toBeGreaterThan(unavailableClipboard);
  expect(uniqueId).toBeGreaterThan(clipboard);
  expect(history).toBeGreaterThan(uniqueId);
  expect(selection).toBeGreaterThan(history);
  expect(labels).toBeGreaterThan(selection);
  expect(guard).toBeGreaterThan(labels);
  expect(lifecycle).toBeGreaterThan(guard);
  expect(plugins[clipboard]?.props.handlePaste).toBeTypeOf("function");
  expect(plugins[guard]?.spec.filterTransaction).toBeTypeOf("function");
  expect(plugins[lifecycle]?.spec.state?.apply).toBeTypeOf("function");
}

function fixture(block: JSONContent): JSONContent {
  const doc = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section",
  });
  const surface = slideContentSurfaceDefinition.createSurface({
    surfaceId: createEmbeddedNodeId(),
  });
  const slot = required(findJson(surface, "region"));
  slot.attrs = { ...slot.attrs, id: region };
  slot.content = [
    {
      type: "layer",
      attrs: { id: fallback },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Fallback" }] }],
    },
    { type: "layer", attrs: { id: removed }, content: [block] },
  ];
  const course = required(doc.content?.[0]);
  course.content = [{ type: "courseSection", attrs: { title: "Section" } }, surface];
  assignIds(doc);
  return doc;
}

const fields = [
  {
    name: "Annotated Figure caption",
    block: {
      type: "annotated_figure",
      attrs: {
        data: {
          type: "annotated_figure",
          source: { mode: "managed", mediaId: "mounted-test-image" },
          alt: "Architecture diagram",
          captionDisplay: "list",
        },
      },
      content: [
        { type: "annotated_figure_canvas" },
        {
          type: "annotated_figure_legend",
          content: [
            {
              type: "annotated_figure_annotation",
              attrs: { title: "Annotation detail", x: 50, y: 50 },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Original" }] }],
            },
          ],
        },
      ],
    },
    async open() {
      await page
        .getByRole("button", { name: "Edit annotated figure in expanded workspace" })
        .click();
      return page.getByLabelText("Annotation 1 caption");
    },
    read(editor: Editor) {
      const annotation = findJson(editor.getJSON(), "annotated_figure_annotation");
      return annotation?.content?.[0]?.content?.[0]?.text;
    },
  },
  {
    name: "Fill Blanks feedback",
    block: {
      type: "fill_blanks",
      attrs: {
        settings: {
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: false,
          legend: "Complete the sentence",
          points: 1,
          maxAttempts: null,
        },
        assessment: {
          blanksById: {
            blank_000001: {
              acceptedAnswers: ["Paris"],
              feedback: {
                kind: "rich-text",
                document: {
                  type: "doc",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "Original" }] }],
                },
              },
              caseSensitive: false,
              trimWhitespace: true,
            },
          },
          summaryFeedback: null,
        },
      },
      content: [
        { type: "assessment_title", content: [{ type: "paragraph" }] },
        { type: "assessment_instructions", content: [{ type: "paragraph" }] },
        { type: "assessment_prompt", content: [{ type: "paragraph" }] },
        {
          type: "fill_blanks_body",
          content: [
            {
              type: "paragraph",
              content: [{ type: "fill_blank", attrs: { id: "blank_000001", placeholder: "city" } }],
            },
          ],
        },
        {
          type: "assessment_actions_group",
          content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
        },
      ],
    },
    async open() {
      await page.getByRole("button", { name: /^Edit blank:/i }).click();
      const sheet = page.getByRole("dialog", { name: "Edit blank" });
      await sheet.getByRole("button", { name: "Feedback" }).click();
      return sheet.getByLabelText("Shown after submitting");
    },
    read(editor: Editor) {
      const block = findJson(editor.getJSON(), "fill_blanks");
      if (!block) return undefined;
      const assessment = FillBlanksPrivateAssessmentSchema.parse(block.attrs?.["assessment"]);
      const feedback = assessment.blanksById["blank_000001"]?.feedback;
      if (feedback?.kind === "rich-text") return feedback.document.content?.[0]?.content?.[0]?.text;
      return undefined;
    },
  },
] satisfies Array<{
  name: string;
  block: JSONContent;
  open: () => Promise<ReturnType<typeof page.getByLabelText>>;
  read: (editor: Editor) => string | undefined;
}>;

function renderInAuthoringShell(children: ReactNode) {
  return render(
    <div
      className="sc-editor-shell"
      data-scroll-model="contained"
      style={{ height: 730, overflowY: "auto" }}
    >
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={theme} appearance="light">
          <ScaffoldServicesProvider ports={ports}>{children}</ScaffoldServicesProvider>
        </CourseThemeProvider>
      </AppThemeProvider>
    </div>,
  );
}

for (const field of fields) {
  it(`removes the active Layer while its shipped ${field.name} owns focus`, async () => {
    await page.viewport(1280, 900);
    const composition = createCoreScaffoldAuthoringComposition();
    const source = {
      mode: "document" as const,
      content: fixture(structuredClone(field.block)),
      onUpdate:
        vi.fn<(portable: JSONContent, unavailable: readonly unknown[], document: object) => void>(),
    };
    const onDocumentError = vi.fn();
    const ready = vi.fn<(editor: Editor) => void>();
    const mounted = await renderInAuthoringShell(
      <CourseDocumentEditor
        composition={composition}
        source={source}
        onReady={ready}
        onDocumentError={onDocumentError}
      />,
    );
    try {
      expect(onDocumentError.mock.calls).toEqual([]);
      await expect.poll(() => ready.mock.calls[0]?.[0]).toBeTruthy();
      const editor = required(ready.mock.calls[0]?.[0]);
      expectMountedPluginOrder(editor);
      const navigation = getEditorNavigationForEditor(editor);
      const tree = getDocumentTreeForEditor(editor);
      await expect(
        navigation.showTarget(removed, { origin: "document-outline", focusEditor: true }),
      ).resolves.toEqual({ kind: "reached", id: removed });
      expect(navigation.getSelectionSnapshot().selectionOrigin).toBe("document-outline");
      const locator = await field.open();
      await expect.element(locator).toBeVisible();
      const inner = locator.element();
      const controller = mountedEditor(inner);
      await locator.click();
      await userEvent.keyboard("{End}X");
      await expect.poll(() => field.read(editor)).toBe("OriginalX");
      expect(inner.textContent).toBe("OriginalX");
      expect(controller.state.doc.textContent).toBe("OriginalX");
      expect(document.activeElement).toBe(inner);
      expect(undoDepth(editor.state)).toBe(1);
      expect(undoDepth(controller.state)).toBe(0);
      await userEvent.keyboard("{Control>}z{/Control}");
      await expect.poll(() => field.read(editor)).toBe("Original");
      await expect.element(locator).toHaveTextContent("Original");
      await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
      await expect.poll(() => field.read(editor)).toBe("OriginalX");
      await expect.element(locator).toHaveTextContent("OriginalX");
      expect(document.activeElement).toBe(inner);

      const before = editor.getJSON();
      source.onUpdate.mockClear();
      const observed = vi.fn(() => ({
        layer: navigation.authoringLayers.getOpenLayerId(region),
        removedFromTree: !tree.getSnapshot().itemById.has(removed),
        selectedExists: tree
          .getSnapshot()
          .itemById.has(required(navigation.getSelectionSnapshot().selectedId)),
        removedFromDocument: field.read(editor) === undefined,
        origin: navigation.getSelectionSnapshot().selectionOrigin,
      }));
      const unsubscribe = navigation.authoringLayers.subscribe(observed);
      try {
        expect(
          deleteLayer({
            editor,
            destination: { ownerId: region, capturedSlotId: region, layerId: removed },
          }).isOk(),
        ).toBe(true);
      } finally {
        unsubscribe();
      }
      expect(observed.mock.results.map(({ value }) => value)).toEqual([
        {
          layer: fallback,
          removedFromTree: true,
          selectedExists: true,
          removedFromDocument: true,
          origin: "editor",
        },
      ]);
      expect(source.onUpdate).toHaveBeenCalledTimes(1);
      expect(source.onUpdate.mock.calls[0]?.[2]).toBe(editor.state.doc);
      expect(
        findJson(required(source.onUpdate.mock.calls[0]?.[0]), field.block.type ?? ""),
      ).toBeUndefined();
      const caretAtInput = vi.fn(() => {
        const anchor = document.getSelection()?.anchorNode;
        const element = anchor instanceof Element ? anchor : anchor?.parentElement;
        return {
          layer: element?.closest("[data-layer-id]")?.getAttribute("data-layer-id"),
          offset: document.getSelection()?.anchorOffset,
          focused: document.activeElement,
        };
      });
      editor.view.dom.addEventListener("beforeinput", caretAtInput, { once: true });
      await userEvent.keyboard("Y");
      expect(caretAtInput.mock.results.map(({ value }) => value)).toEqual([
        { layer: fallback, offset: 0, focused: editor.view.dom },
      ]);
      expect(editor.state.doc.textContent).toBe("YFallback");
      expect(document.activeElement).toBe(editor.view.dom);
      await expect.poll(() => inner.isConnected).toBe(false);
      expect(document.activeElement).not.toBe(inner);
      await expect.poll(() => controller.isDestroyed).toBe(true);

      expect(editor.state.selection.$from.parent.textContent).toBe("YFallback");
      expect(editor.state.selection.empty).toBe(true);
      expect(undoDepth(editor.state)).toBe(3);
      expect(editor.commands.undo()).toBe(true);
      expect(editor.state.doc.textContent).toBe("Fallback");
      expect(editor.commands.undo()).toBe(true);
      expect(editor.getJSON()).toEqual(before);
      expect(editor.commands.redo()).toBe(true);
      expect(field.read(editor)).toBeUndefined();
      expect(editor.commands.redo()).toBe(true);
      expect(editor.state.doc.textContent).toBe("YFallback");
      expect(editor.commands.undo()).toBe(true);
      expect(editor.commands.undo()).toBe(true);

      await expect(
        navigation.showTarget(removed, { origin: "document-outline", focusEditor: true }),
      ).resolves.toEqual({ kind: "reached", id: removed });
      expect(navigation.getSelectionSnapshot().selectionOrigin).toBe("document-outline");
      const reopened = await field.open();
      await expect.element(reopened).toHaveTextContent("OriginalX");
      const reopenedController = mountedEditor(reopened.element());
      expect(reopenedController).not.toBe(controller);
      await reopened.click();
      await userEvent.keyboard("{End}Z");
      await expect.poll(() => field.read(editor)).toBe("OriginalXZ");
      await expect.element(reopened).toHaveTextContent("OriginalXZ");
      expect(reopenedController.state.doc.textContent).toBe("OriginalXZ");
      expect(inner.textContent).toBe("OriginalX");
      expect(onDocumentError).not.toHaveBeenCalled();
    } finally {
      await mounted.unmount();
    }
  });
}

it("keeps focus in a separate field, another editor, or the Outline during active Layer deletion", async () => {
  await page.viewport(1280, 900);
  const composition = createCoreScaffoldAuthoringComposition();
  const ready = vi.fn<(editor: Editor) => void>();
  const otherReady = vi.fn<(editor: Editor) => void>();
  const main = await renderInAuthoringShell(
    <CourseDocumentEditor
      composition={composition}
      source={{ mode: "document", content: fixture(structuredClone(required(fields[0]).block)) }}
      onReady={ready}
    />,
  );
  try {
    await expect.poll(() => ready.mock.calls[0]?.[0]).toBeTruthy();
    const editor = required(ready.mock.calls[0]?.[0]);
    const outside = await renderInAuthoringShell(
      <>
        <input aria-label="Unrelated field" />
        <DocumentOutlineHost editor={editor} onClose={() => undefined} />
        <CourseDocumentEditor
          composition={composition}
          source={{
            mode: "document",
            content: fixture(structuredClone(required(fields[1]).block)),
          }}
          onReady={otherReady}
        />
      </>,
    );
    try {
      await expect.poll(() => otherReady.mock.calls[0]?.[0]).toBeTruthy();
      const otherEditor = required(otherReady.mock.calls[0]?.[0]);
      const navigation = getEditorNavigationForEditor(editor);
      const openRemovedLayer = () =>
        expect(
          navigation.showTarget(removed, { origin: "document-outline", focusEditor: true }),
        ).resolves.toEqual({ kind: "reached", id: removed });
      const removeLayer = () => {
        expect(
          deleteLayer({
            editor,
            destination: { ownerId: region, capturedSlotId: region, layerId: removed },
          }).isOk(),
        ).toBe(true);
        expect(navigation.authoringLayers.getOpenLayerId(region)).toBe(fallback);
      };
      for (const focusTarget of [
        page.getByRole("textbox", { name: "Unrelated field" }).element(),
        page.getByRole("button", { name: "Close Document Outline" }).element(),
      ]) {
        await openRemovedLayer();
        if (!(focusTarget instanceof HTMLElement)) throw new Error("Expected focusable control.");
        focusTarget.focus();
        expect(document.activeElement).toBe(focusTarget);

        removeLayer();
        await Promise.resolve();
        expect(document.activeElement).toBe(focusTarget);
        expect(editor.commands.undo()).toBe(true);
      }

      await openRemovedLayer();
      await expect(
        getEditorNavigationForEditor(otherEditor).showTarget(removed, {
          origin: "document-outline",
          focusEditor: true,
        }),
      ).resolves.toEqual({ kind: "reached", id: removed });
      const feedback = required(fields[1]);
      const field = await feedback.open();
      await field.click();
      const focused = field.element();
      expect(document.activeElement).toBe(focused);
      removeLayer();
      await userEvent.keyboard("{End}Z");
      expect(document.activeElement).toBe(focused);
      expect(feedback.read(otherEditor)).toBe("OriginalZ");
      expect(editor.state.doc.textContent).toBe("Fallback");
    } finally {
      await outside.unmount();
    }
  } finally {
    await main.unmount();
  }
});
