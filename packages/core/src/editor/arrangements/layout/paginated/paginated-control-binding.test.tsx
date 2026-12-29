// @vitest-environment jsdom

import { requireArrangementFixture } from "../../testing/require-arrangement-fixture";
import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { getDocumentTreeForEditor, getEditorNavigationForEditor } from "@/document/authoring";
import { createAuthoringEditorNavigationEnvironment } from "@/document/authoring/editor-navigation/authoring-editor-navigation-environment";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import {
  getControlBindingRegistryForEditor,
  type ControlBinding,
  type ControlEvent,
} from "@/document/control-binding";
import { getSemanticTargetInteractionEnvironmentForEditor } from "@/document/semantic-target-interaction";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";

import type { LayoutDefinition } from "../model/layout-definition";
import { paginatedLayoutDefinition } from "./paginated-definition";

const learningEventReporter = vi.hoisted(() => ({ report: vi.fn() }));

vi.mock("@/runtime/learning-events/LearningEventRuntimeProvider", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/runtime/learning-events/LearningEventRuntimeProvider")>();
  return {
    ...actual,
    useLearningEventReporter: () => learningEventReporter,
  };
});

const application = createScaffoldApplication();
const editors: Editor[] = [];
const LAYOUT_ID = EmbeddedNodeIdSchema.parse("layoutPagCtl");
const FIRST_SECTION_ID = EmbeddedNodeIdSchema.parse("sectionPagC1");
const SECOND_SECTION_ID = EmbeddedNodeIdSchema.parse("sectionPagC2");
const rangeClientRectsDescriptor = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getClientRects",
);
const rangeBoundingRectDescriptor = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);

beforeAll(() => {
  const rect = DOMRect.fromRect({ height: 16, width: 80, x: 0, y: 0 });
  Object.defineProperties(Range.prototype, {
    getBoundingClientRect: { configurable: true, value: () => rect },
    getClientRects: { configurable: true, value: () => [rect] },
  });
});

afterEach(() => {
  cleanup();
  learningEventReporter.report.mockClear();
  for (const editor of editors.splice(0)) editor.destroy();
});

afterAll(() => {
  restoreProperty(Range.prototype, "getClientRects", rangeClientRectsDescriptor);
  restoreProperty(Range.prototype, "getBoundingClientRect", rangeBoundingRectDescriptor);
});

describe("Paginated Control Binding", () => {
  it("declares only the approved selected Section capabilities", () => {
    expect((paginatedLayoutDefinition as LayoutDefinition).control).toEqual({
      semanticChildren: {
        section: {
          events: [{ type: "selected", label: "Selected" }],
          states: [
            {
              key: "selected",
              label: "Selected",
              valueType: { kind: "boolean" },
            },
          ],
          commands: [{ type: "select", label: "Select" }],
        },
      },
    });
    expect(paginatedLayoutDefinition.section.documentTree?.presentation).toEqual({
      actionIds: ["reveal", "hide", "emphasize"],
      reconstructableCommandTypes: ["select"],
    });
  });

  it("serves runtime Pages through authoritative state, silent commands and direct learner events", async () => {
    const user = userEvent.setup();
    const editor = createRuntimePaginatedEditor();
    const rendered = render(createElement(EditorContent, { editor }));
    const binding = await requirePaginatedBinding(editor);
    const events: ControlEvent[] = [];
    const stateAtEvent: boolean[] = [];
    const unsubscribe = binding.eventSource?.subscribe((event) => {
      events.push(event);
      stateAtEvent.push(
        binding.stateReader?.read({ targetId: event.targetId, key: "selected" }) === true,
      );
    });

    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "selected" })).toBe(true);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(false);
    await waitFor(() => expect(learningEventReporter.report).toHaveBeenCalled());
    learningEventReporter.report.mockClear();

    const semanticEnvironment = getSemanticTargetInteractionEnvironmentForEditor(editor);
    await expect(
      semanticEnvironment.coordinator.activate(SECOND_SECTION_ID, {
        origin: "configured-presentation",
      }),
    ).resolves.toEqual({ kind: "reached", requestedId: SECOND_SECTION_ID });
    await waitFor(() =>
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(
        true,
      ),
    );
    expect(events).toEqual([]);
    expect(learningEventReporter.report).not.toHaveBeenCalled();

    const selectResult = await binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "select",
      signal: new AbortController().signal,
    });
    expect(selectResult?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "selected" })).toBe(true);

    const idempotentResult = await binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "select",
      signal: new AbortController().signal,
    });
    expect(idempotentResult?.isOk()).toBe(true);
    expect(events).toEqual([]);
    await waitFor(() => expect(learningEventReporter.report).not.toHaveBeenCalled());

    const abortAfterCommit = new AbortController();
    const committedResultPromise = binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "select",
      signal: abortAfterCommit.signal,
    });
    abortAfterCommit.abort();
    expect((await committedResultPromise)?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(true);
    expect(events).toEqual([]);
    await waitFor(() => expect(learningEventReporter.report).not.toHaveBeenCalled());

    const cancelled = new AbortController();
    cancelled.abort();
    const cancelledResult = await binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "select",
      signal: cancelled.signal,
    });
    expect(cancelledResult?.isErr()).toBe(true);
    if (!cancelledResult || cancelledResult.isOk()) {
      throw new Error("Expected the pre-aborted Paginated command to be cancelled.");
    }
    expect(cancelledResult.error).toEqual({ reason: "cancelled" });
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(true);

    await user.click(screen.getByRole("button", { name: "Overview" }));
    await waitFor(() => {
      expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "selected" })).toBe(true);
      expect(events).toEqual([{ targetId: FIRST_SECTION_ID, type: "selected" }]);
    });
    expect(stateAtEvent).toEqual([true]);

    expect(() => binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "unknown" })).toThrow(
      `Control state "unknown" is not declared for target "${FIRST_SECTION_ID}".`,
    );
    await expect(
      binding.commandExecutor?.execute({
        targetId: FIRST_SECTION_ID,
        type: "unknown",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(
      `Control command "unknown" is not declared for target "${FIRST_SECTION_ID}".`,
    );
    expect(() =>
      binding.stateReader?.read({
        targetId: EmbeddedNodeIdSchema.parse("foreignSec01"),
        key: "selected",
      }),
    ).toThrow(`Control target "foreignSec01" does not belong to owner "${LAYOUT_ID}".`);

    rendered.unmount();
    await waitFor(() =>
      expect(getControlBindingRegistryForEditor(editor).get(LAYOUT_ID)).toBeUndefined(),
    );
    expect(() =>
      binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "selected" }),
    ).toThrow(`Control Binding for owner "${LAYOUT_ID}" is no longer mounted.`);
    unsubscribe?.();
  });

  it("keeps one silent authoring binding mounted across direct selection and node revisions", async () => {
    const user = userEvent.setup();
    const editor = createAuthoringPaginatedEditor();
    const rendered = render(
      createAuthoringMovementTestRoot(editor, createElement(EditorContent, { editor })),
    );
    const registry = getControlBindingRegistryForEditor(editor);
    const binding = await requirePaginatedBinding(editor);
    const events: ControlEvent[] = [];
    const unsubscribe = binding.eventSource?.subscribe((event) => events.push(event));

    expect(() => registry.register(binding)).toThrow(
      `Duplicate Control Binding for owner "${LAYOUT_ID}".`,
    );

    await user.click(screen.getByRole("button", { name: "Practice" }));
    await waitFor(() =>
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(
        true,
      ),
    );
    expect(events).toEqual([]);

    const secondPosition = requireNodePosition(editor, SECOND_SECTION_ID);
    const secondSection = editor.state.doc.nodeAt(secondPosition);
    if (!secondSection) throw new Error("Expected the second Paginated Section node.");
    const replacementId = EmbeddedNodeIdSchema.parse("sectionPagC3");
    editor.view.dispatch(
      editor.state.tr
        .setNodeMarkup(secondPosition, undefined, {
          ...secondSection.attrs,
          id: replacementId,
        })
        .setMeta("studentGuard", "allow"),
    );

    await waitFor(() => {
      expect(registry.get(LAYOUT_ID)).toBe(binding);
      expect(() =>
        binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
      ).toThrow();
      expect(binding.stateReader?.read({ targetId: replacementId, key: "selected" })).toBe(false);
    });
    expect(events).toEqual([]);

    rendered.unmount();
    await waitFor(() => expect(registry.get(LAYOUT_ID)).toBeUndefined());
    expect(() =>
      binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "selected" }),
    ).toThrow(`Control Binding for owner "${LAYOUT_ID}" is no longer mounted.`);
    unsubscribe?.();
  });

  it("enforces Section Layer ancestor guards in runtime while allowing explicit authoring Edit to open the path", async () => {
    const layerAId = EmbeddedNodeIdSchema.parse("pagLayerA001");
    const layerBId = EmbeddedNodeIdSchema.parse("pagLayerB001");
    const paraAId = EmbeddedNodeIdSchema.parse("paraPagLA001");
    const paraBId = EmbeddedNodeIdSchema.parse("paraPagLB001");
    const document = multiLayerPaginatedDocument({ layerAId, layerBId, paraAId, paraBId });

    const runtimeEditor = createRuntimePaginatedEditor(document);
    const runtimeRendered = render(createElement(EditorContent, { editor: runtimeEditor }));
    const runtimeBinding = await requirePaginatedBinding(runtimeEditor);
    const runtimeSemantics = getSemanticTargetInteractionEnvironmentForEditor(runtimeEditor);

    for (const origin of ["configured-presentation", "learner-interaction-rule"] as const) {
      await expect(
        runtimeSemantics.coordinator.activate(paraAId, { origin }),
      ).resolves.toMatchObject({
        kind: "refused",
        requestedId: paraAId,
        ownerId: LAYOUT_ID,
        childId: SECOND_SECTION_ID,
        nearestReachableOwnerId: LAYOUT_ID,
        reason: "authority-boundary",
      });
    }
    expect(runtimeBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" })).toBe(
      false,
    );

    await expect(
      runtimeSemantics.coordinator.activate(SECOND_SECTION_ID, {
        origin: "configured-presentation",
      }),
    ).resolves.toEqual({ kind: "reached", requestedId: SECOND_SECTION_ID });
    await waitFor(() =>
      expect(
        runtimeBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
      ).toBe(true),
    );

    for (const origin of ["configured-presentation", "learner-interaction-rule"] as const) {
      await expect(runtimeSemantics.coordinator.activate(paraAId, { origin })).resolves.toEqual({
        kind: "reached",
        requestedId: paraAId,
      });
      await expect(
        runtimeSemantics.coordinator.activate(paraBId, { origin }),
      ).resolves.toMatchObject({
        kind: "refused",
        requestedId: paraBId,
        ownerId: SECOND_SECTION_ID,
        childId: layerBId,
        nearestReachableOwnerId: SECOND_SECTION_ID,
        reason: "hidden-layer-ancestor",
      });
    }
    runtimeRendered.unmount();

    const authoringEditor = createAuthoringPaginatedEditor(structuredClone(document));
    const authoringRendered = render(
      createAuthoringMovementTestRoot(
        authoringEditor,
        createElement(EditorContent, { editor: authoringEditor }),
      ),
    );
    const authoringBinding = await requirePaginatedBinding(authoringEditor);
    const authoringNavigation = getEditorNavigationForEditor(authoringEditor);
    authoringNavigation.setEditor({
      dispatch: (transaction) => authoringEditor.view.dispatch(transaction),
      focus: () => authoringEditor.view.focus(),
    });
    const navigationEnvironment = createAuthoringEditorNavigationEnvironment({
      blockDefinitions: application.authoring.capabilities.blocks.registry,
      getDocumentTree: () => getDocumentTreeForEditor(authoringEditor).getSnapshot(),
      root: authoringRendered.container,
      view: authoringEditor.view,
    });
    authoringNavigation.setEnvironment({
      presentSurface: (surfaceId) => navigationEnvironment.presentSurface(surfaceId),
      bringIntoView: async () => undefined,
      createActivationTransaction: (location) =>
        navigationEnvironment.createActivationTransaction(location),
    });
    const authoringLayers = authoringNavigation.authoringLayers;
    const layerAElement = () =>
      requireArrangementFixture(
        authoringEditor.view.dom.querySelector<HTMLElement>(
          `[data-node="layer"][data-layer-id="${layerAId}"]`,
        ),
      );
    const layerBElement = () =>
      requireArrangementFixture(
        authoringEditor.view.dom.querySelector<HTMLElement>(
          `[data-node="layer"][data-layer-id="${layerBId}"]`,
        ),
      );

    expect(
      authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
    ).toBe(false);
    expect(authoringLayers.getOpenLayerId(SECOND_SECTION_ID)).toBe(layerAId);
    expect(layerAElement().dataset["layerState"]).toBe("active");
    expect(layerAElement().hidden).toBe(false);
    expect(layerBElement().dataset["layerState"]).toBe("inactive");
    expect(layerBElement().hidden).toBe(true);

    // Explicit authoring Edit from Document Outline opens the hidden Page and switches Section Layer DOM + selection.
    await expect(
      authoringNavigation.showTarget(paraBId, { origin: "document-outline" }),
    ).resolves.toEqual({ kind: "reached", id: paraBId });
    await waitFor(() => {
      expect(
        authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
      ).toBe(true);
      expect(layerBElement().dataset["layerState"]).toBe("active");
    });
    expect(authoringLayers.getOpenLayerId(SECOND_SECTION_ID)).toBe(layerBId);
    expect(layerBElement().hidden).toBe(false);
    expect(layerBElement()).not.toHaveAttribute("aria-hidden");
    expect(layerAElement().dataset["layerState"]).toBe("inactive");
    expect(layerAElement().hidden).toBe(true);
    expect(layerAElement()).toHaveAttribute("aria-hidden", "true");
    expect(authoringNavigation.getSelectionSnapshot()).toMatchObject({
      selectedId: paraBId,
      selectionOrigin: "document-outline",
    });
    expect(layerBElement().closest('[role="region"]')?.hasAttribute("hidden")).toBe(false);

    // Return to Page 1 and exercise explicit authoring Edit from Presentation Timeline into hidden Layer A.
    const selectFirst = await authoringBinding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "select",
      signal: new AbortController().signal,
    });
    expect(selectFirst?.isOk()).toBe(true);
    await waitFor(() =>
      expect(
        authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
      ).toBe(false),
    );
    await expect(
      authoringNavigation.showTarget(paraAId, { origin: "presentation-timeline" }),
    ).resolves.toEqual({ kind: "reached", id: paraAId });
    await waitFor(() => {
      expect(
        authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "selected" }),
      ).toBe(true);
      expect(layerAElement().dataset["layerState"]).toBe("active");
    });
    expect(authoringLayers.getOpenLayerId(SECOND_SECTION_ID)).toBe(layerAId);
    expect(layerAElement().hidden).toBe(false);
    expect(layerAElement()).not.toHaveAttribute("aria-hidden");
    expect(layerBElement().dataset["layerState"]).toBe("inactive");
    expect(layerBElement().hidden).toBe(true);
    expect(layerBElement()).toHaveAttribute("aria-hidden", "true");
    expect(authoringNavigation.getSelectionSnapshot()).toMatchObject({
      selectedId: paraAId,
      selectionOrigin: "presentation-timeline",
    });
    expect(layerAElement().closest('[role="region"]')?.hasAttribute("hidden")).toBe(false);
    authoringRendered.unmount();
  });
});

async function requirePaginatedBinding(editor: Editor): Promise<ControlBinding> {
  const registry = getControlBindingRegistryForEditor(editor);
  await waitFor(() => expect(registry.get(LAYOUT_ID)).toBeDefined());
  const binding = registry.get(LAYOUT_ID);
  if (!binding) throw new Error("Expected mounted Paginated Control Binding.");
  return binding;
}

function createRuntimePaginatedEditor(content: JSONContent = paginatedDocument()): Editor {
  const editor = new Editor({
    editable: false,
    extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
    content,
  });
  editors.push(editor);
  return editor;
}

function createAuthoringPaginatedEditor(content: JSONContent = paginatedDocument()): Editor {
  const environment = createCourseDocumentAuthoringEnvironment({
    composition: application.authoring,
    editable: true,
  });
  const editor = new Editor({
    editable: true,
    extensions: getCourseDocumentAuthoringEnvironmentState(environment).extensions,
    content,
  });
  editors.push(editor);
  return editor;
}

function requireNodePosition(editor: Editor, id: EmbeddedNodeId): number {
  let position: number | undefined;
  editor.state.doc.descendants((node, nodePosition) => {
    if (node.attrs["id"] !== id) return true;
    position = nodePosition;
    return false;
  });
  if (position === undefined) throw new Error(`Expected document node "${id}".`);
  return position;
}

function paginatedDocument(): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: "coursePagCtl", mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: "surfacePagCt", variant: "page-default" },
            content: [
              {
                type: "layout",
                attrs: { id: LAYOUT_ID, variant: "paginated" },
                content: [
                  paginatedSection(FIRST_SECTION_ID, "Overview", "paraPagCtl01"),
                  paginatedSection(SECOND_SECTION_ID, "Practice", "paraPagCtl02"),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function paginatedSection(id: EmbeddedNodeId, label: string, paragraphId: string): JSONContent {
  return {
    type: "section",
    attrs: { id, role: "page", options: { label } },
    content: [
      createLayerWithContent([
        {
          type: "paragraph",
          attrs: { id: paragraphId },
          content: [{ type: "text", text: label }],
        },
      ]),
    ],
  };
}

function multiLayerPaginatedDocument({
  layerAId,
  layerBId,
  paraAId,
  paraBId,
}: {
  readonly layerAId: EmbeddedNodeId;
  readonly layerBId: EmbeddedNodeId;
  readonly paraAId: EmbeddedNodeId;
  readonly paraBId: EmbeddedNodeId;
}): JSONContent {
  const surfaceId = EmbeddedNodeIdSchema.parse("surfacePagML");
  const presentation: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 2_000,
        layerTracks: [
          {
            ownerId: SECOND_SECTION_ID,
            initialLayerId: layerAId,
            switches: [
              { id: EmbeddedDataIdSchema.parse("swPagML00001"), atMs: 1_000, layerId: layerBId },
            ],
          },
        ],
        actions: [],
      },
    ],
  };
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Paginated Layers",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected slide-content main Region.");
  region.attrs = { ...region.attrs, id: "regionPagML1" };
  region.content = [
    createLayerWithContent([
      {
        type: "layout",
        attrs: { id: LAYOUT_ID, variant: "paginated" },
        content: [
          paginatedSection(FIRST_SECTION_ID, "Overview", "paraPagCtl01"),
          {
            type: "section",
            attrs: {
              id: SECOND_SECTION_ID,
              role: "page",
              options: { label: "Practice" },
            },
            content: [
              createLayerWithContent(
                [
                  {
                    type: "paragraph",
                    attrs: { id: paraAId },
                    content: [{ type: "text", text: "Page Layer A" }],
                  },
                ],
                { createId: () => layerAId },
              ),
              createLayerWithContent(
                [
                  {
                    type: "paragraph",
                    attrs: { id: paraBId },
                    content: [{ type: "text", text: "Page Layer B" }],
                  },
                ],
                { createId: () => layerBId },
              ),
            ],
          },
        ],
      },
    ]),
  ];
  courseDocument.attrs = { ...courseDocument.attrs, presentation };
  courseDocument.content = [courseSection, surface];
  return content;
}

function restoreProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
    return;
  }
  Reflect.deleteProperty(target, key);
}
