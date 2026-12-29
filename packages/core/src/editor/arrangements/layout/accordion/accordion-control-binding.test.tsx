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
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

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
import { accordionLayoutDefinition } from "./accordion-definition";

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
const LAYOUT_ID = EmbeddedNodeIdSchema.parse("layoutAccCtl");
const FIRST_SECTION_ID = EmbeddedNodeIdSchema.parse("sectionAccC1");
const SECOND_SECTION_ID = EmbeddedNodeIdSchema.parse("sectionAccC2");

afterEach(() => {
  cleanup();
  learningEventReporter.report.mockClear();
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("Accordion Control Binding", () => {
  it("keeps title links and disclosure independently activatable", async () => {
    const user = userEvent.setup();
    const href = "#accordion-reference";
    const editor = createRuntimeAccordionEditor(
      false,
      accordionDocument(false, [
        { type: "text", text: "Second " },
        {
          type: "text",
          text: "reference",
          marks: [{ type: "link", attrs: { href } }, { type: "bold" }],
        },
      ]),
    );
    const { container } = render(createElement(EditorContent, { editor }));
    const link = await screen.findByRole("link", { name: "reference" });
    const firstTrigger = screen.getByRole("button", { name: "First" });
    const trigger = screen.getByRole("button", { name: "Second reference" });
    const panel = requireArrangementFixture(
      container.querySelector(`[id="${trigger.getAttribute("aria-controls")}"]`),
    );
    const authoredDocument = editor.getJSON();
    const activateLink = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", activateLink);

    expect(link).toHaveAttribute("href", href);
    expect(panel).toHaveAttribute("aria-labelledby", trigger.id);
    expect(panel).toHaveAttribute("hidden");

    firstTrigger.focus();
    await user.tab();
    expect(link).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(activateLink).toHaveBeenCalledTimes(1);
    expect(link).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");

    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");

    fireEvent.click(requireArrangementFixture(link.querySelector("strong")));
    expect(activateLink).toHaveBeenCalledTimes(2);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(panel).not.toHaveAttribute("hidden");

    fireEvent.click(screen.getByText("Second"));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");
    expect(editor.getJSON()).toEqual(authoredDocument);
  });

  it("declares only the approved open and close Section capabilities", () => {
    expect((accordionLayoutDefinition as LayoutDefinition).control).toEqual({
      semanticChildren: {
        section: {
          events: [
            { type: "opened", label: "Opened" },
            { type: "closed", label: "Closed" },
          ],
          states: [
            {
              key: "open",
              label: "Open",
              valueType: { kind: "boolean" },
            },
          ],
          commands: [
            { type: "open", label: "Open" },
            { type: "close", label: "Close" },
          ],
        },
      },
    });
    expect(accordionLayoutDefinition.section.documentTree?.presentation).toEqual({
      actionIds: ["reveal", "hide", "emphasize"],
      reconstructableCommandTypes: ["open", "close"],
    });
  });

  it("serves runtime Sections through authoritative state, silent commands and direct learner events", async () => {
    const user = userEvent.setup();
    const editor = createRuntimeAccordionEditor();
    const rendered = render(createElement(EditorContent, { editor }));
    const binding = await requireAccordionBinding(editor);
    const events: ControlEvent[] = [];
    const stateAtEvent: boolean[] = [];
    const unsubscribe = binding.eventSource?.subscribe((event) => {
      events.push(event);
      stateAtEvent.push(
        binding.stateReader?.read({ targetId: event.targetId, key: "open" }) === true,
      );
    });

    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(true);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(false);
    await waitFor(() => expect(learningEventReporter.report).toHaveBeenCalled());
    learningEventReporter.report.mockClear();

    const semanticEnvironment = getSemanticTargetInteractionEnvironmentForEditor(editor);
    await expect(
      semanticEnvironment.coordinator.activate(SECOND_SECTION_ID, {
        origin: "configured-presentation",
      }),
    ).resolves.toEqual({ kind: "reached", requestedId: SECOND_SECTION_ID });
    await waitFor(() =>
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true),
    );
    expect(events).toEqual([]);
    expect(learningEventReporter.report).not.toHaveBeenCalled();

    const openResult = await binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "open",
      signal: new AbortController().signal,
    });
    expect(openResult?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(false);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true);

    const idempotentOpenResult = await binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "open",
      signal: new AbortController().signal,
    });
    expect(idempotentOpenResult?.isOk()).toBe(true);
    expect(events).toEqual([]);

    const closeResult = await binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "close",
      signal: new AbortController().signal,
    });
    expect(closeResult?.isOk()).toBe(true);
    const idempotentCloseResult = await binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "close",
      signal: new AbortController().signal,
    });
    expect(idempotentCloseResult?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(false);
    await waitFor(() => expect(learningEventReporter.report).not.toHaveBeenCalled());

    const cancelled = new AbortController();
    cancelled.abort();
    const cancelledResult = await binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "close",
      signal: cancelled.signal,
    });
    expect(cancelledResult?.isErr()).toBe(true);
    if (!cancelledResult || cancelledResult.isOk()) {
      throw new Error("Expected the pre-aborted Accordion command to be cancelled.");
    }
    expect(cancelledResult.error).toEqual({ reason: "cancelled" });
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(false);

    const abortAfterCommit = new AbortController();
    const committedResultPromise = binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "open",
      signal: abortAfterCommit.signal,
    });
    abortAfterCommit.abort();
    expect((await committedResultPromise)?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(true);
    expect(events).toEqual([]);
    expect(learningEventReporter.report).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Second" }));
    await waitFor(() => {
      expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(false);
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true);
      expect(events).toEqual([{ targetId: SECOND_SECTION_ID, type: "opened" }]);
    });
    expect(stateAtEvent).toEqual([true]);

    await user.click(screen.getByRole("button", { name: "Second" }));
    await waitFor(() => {
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(false);
      expect(events).toEqual([
        { targetId: SECOND_SECTION_ID, type: "opened" },
        { targetId: SECOND_SECTION_ID, type: "closed" },
      ]);
    });
    expect(stateAtEvent).toEqual([true, false]);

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
        key: "open",
      }),
    ).toThrow(`Control target "foreignSec01" does not belong to owner "${LAYOUT_ID}".`);

    rendered.unmount();
    await waitFor(() =>
      expect(getControlBindingRegistryForEditor(editor).get(LAYOUT_ID)).toBeUndefined(),
    );
    expect(() => binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toThrow(
      `Control Binding for owner "${LAYOUT_ID}" is no longer mounted.`,
    );
    unsubscribe?.();
  });

  it("keeps one authoring binding mounted across direct interaction and node revisions", async () => {
    const user = userEvent.setup();
    const editor = createAuthoringAccordionEditor();
    const rendered = render(
      createAuthoringMovementTestRoot(editor, createElement(EditorContent, { editor })),
    );
    const registry = getControlBindingRegistryForEditor(editor);
    const binding = await requireAccordionBinding(editor);
    const events: ControlEvent[] = [];
    const unsubscribe = binding.eventSource?.subscribe((event) => events.push(event));

    expect(() => registry.register(binding)).toThrow(
      `Duplicate Control Binding for owner "${LAYOUT_ID}".`,
    );

    await user.click(screen.getByRole("button", { name: "Second" }));
    await waitFor(() =>
      expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true),
    );
    expect(events).toEqual([]);

    const secondPosition = requireNodePosition(editor, SECOND_SECTION_ID);
    const secondSection = editor.state.doc.nodeAt(secondPosition);
    if (!secondSection) throw new Error("Expected the second Accordion Section node.");
    const replacementId = EmbeddedNodeIdSchema.parse("sectionAccC3");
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
        binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" }),
      ).toThrow();
      expect(binding.stateReader?.read({ targetId: replacementId, key: "open" })).toBe(false);
    });
    expect(events).toEqual([]);

    rendered.unmount();
    await waitFor(() => expect(registry.get(LAYOUT_ID)).toBeUndefined());
    expect(() => binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toThrow(
      `Control Binding for owner "${LAYOUT_ID}" is no longer mounted.`,
    );
    unsubscribe?.();
  });

  it("preserves other open Sections when commands target an allow-multiple Accordion", async () => {
    const editor = createRuntimeAccordionEditor(true);
    render(createElement(EditorContent, { editor }));
    const binding = await requireAccordionBinding(editor);
    const events: ControlEvent[] = [];
    binding.eventSource?.subscribe((event) => events.push(event));
    await waitFor(() => expect(learningEventReporter.report).toHaveBeenCalled());
    learningEventReporter.report.mockClear();

    const openResult = await binding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "open",
      signal: new AbortController().signal,
    });
    expect(openResult?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(true);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true);

    const closeResult = await binding.commandExecutor?.execute({
      targetId: FIRST_SECTION_ID,
      type: "close",
      signal: new AbortController().signal,
    });
    expect(closeResult?.isOk()).toBe(true);
    expect(binding.stateReader?.read({ targetId: FIRST_SECTION_ID, key: "open" })).toBe(false);
    expect(binding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(true);
    await waitFor(() => expect(learningEventReporter.report).not.toHaveBeenCalled());
    expect(events).toEqual([]);
  });

  it("owns panel Layers under Accordion Section while keeping title disclosure outside and enforcing ancestor guards", async () => {
    const layerAId = EmbeddedNodeIdSchema.parse("accLayerA001");
    const layerBId = EmbeddedNodeIdSchema.parse("accLayerB001");
    const paraAId = EmbeddedNodeIdSchema.parse("paraAccLA001");
    const paraBId = EmbeddedNodeIdSchema.parse("paraAccLB001");
    const document = multiLayerAccordionDocument({ layerAId, layerBId, paraAId, paraBId });

    const runtimeEditor = createRuntimeAccordionEditor(false, document);
    const runtimeRendered = render(createElement(EditorContent, { editor: runtimeEditor }));
    const runtimeBinding = await requireAccordionBinding(runtimeEditor);
    const runtimeSemantics = getSemanticTargetInteractionEnvironmentForEditor(runtimeEditor);

    const secondTrigger = screen.getByRole("button", { name: "Second" });
    expect(secondTrigger.closest('[data-slot="accordion-section-panel"]')).toBeNull();
    expect(secondTrigger.closest(`[data-layer-owner-id="${SECOND_SECTION_ID}"]`)).toBeNull();
    expect(
      runtimeEditor.view.dom
        .querySelector(`[data-layer-id="${layerAId}"]`)
        ?.getAttribute("data-layer-owner-id"),
    ).toBe(SECOND_SECTION_ID);
    expect(
      runtimeEditor.view.dom
        .querySelector(`[data-layer-id="${layerBId}"]`)
        ?.getAttribute("data-layer-owner-id"),
    ).toBe(SECOND_SECTION_ID);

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
    expect(runtimeBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
      false,
    );

    await expect(
      runtimeSemantics.coordinator.activate(SECOND_SECTION_ID, {
        origin: "configured-presentation",
      }),
    ).resolves.toEqual({ kind: "reached", requestedId: SECOND_SECTION_ID });
    await waitFor(() =>
      expect(runtimeBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
        true,
      ),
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

    const authoringEditor = createAuthoringAccordionEditor(structuredClone(document));
    const authoringRendered = render(
      createAuthoringMovementTestRoot(
        authoringEditor,
        createElement(EditorContent, { editor: authoringEditor }),
      ),
    );
    const authoringBinding = await requireAccordionBinding(authoringEditor);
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

    expect(authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
      false,
    );
    expect(authoringLayers.getOpenLayerId(SECOND_SECTION_ID)).toBe(layerAId);
    expect(layerAElement().dataset["layerState"]).toBe("active");
    expect(layerAElement().hidden).toBe(false);
    expect(layerBElement().dataset["layerState"]).toBe("inactive");
    expect(layerBElement().hidden).toBe(true);

    // Explicit authoring Edit from Document Outline opens the closed Accordion section and switches panel Layer DOM + selection.
    await expect(
      authoringNavigation.showTarget(paraBId, { origin: "document-outline" }),
    ).resolves.toEqual({ kind: "reached", id: paraBId });
    await waitFor(() => {
      expect(authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
        true,
      );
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
    expect(
      layerBElement().closest('[data-slot="accordion-section-panel"]')?.hasAttribute("hidden"),
    ).toBe(false);

    // Close Section 2 and exercise explicit authoring Edit from Presentation Timeline into hidden Layer A.
    const closeSecond = await authoringBinding.commandExecutor?.execute({
      targetId: SECOND_SECTION_ID,
      type: "close",
      signal: new AbortController().signal,
    });
    expect(closeSecond?.isOk()).toBe(true);
    await waitFor(() =>
      expect(authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
        false,
      ),
    );
    await expect(
      authoringNavigation.showTarget(paraAId, { origin: "presentation-timeline" }),
    ).resolves.toEqual({ kind: "reached", id: paraAId });
    await waitFor(() => {
      expect(authoringBinding.stateReader?.read({ targetId: SECOND_SECTION_ID, key: "open" })).toBe(
        true,
      );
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
    expect(
      layerAElement().closest('[data-slot="accordion-section-panel"]')?.hasAttribute("hidden"),
    ).toBe(false);
    authoringRendered.unmount();
  });
});

async function requireAccordionBinding(editor: Editor): Promise<ControlBinding> {
  const registry = getControlBindingRegistryForEditor(editor);
  await waitFor(() => expect(registry.get(LAYOUT_ID)).toBeDefined());
  const binding = registry.get(LAYOUT_ID);
  if (!binding) throw new Error("Expected mounted Accordion Control Binding.");
  return binding;
}

function createRuntimeAccordionEditor(
  allowMultiple = false,
  content: JSONContent = accordionDocument(allowMultiple),
): Editor {
  const editor = new Editor({
    editable: false,
    extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
    content,
  });
  editors.push(editor);
  return editor;
}

function createAuthoringAccordionEditor(content: JSONContent = accordionDocument()): Editor {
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

function accordionDocument(allowMultiple = false, secondTitleContent?: JSONContent[]): JSONContent {
  const layout = accordionLayoutDefinition.createContent({
    options: { sections: 2, allowMultiple, labels: ["First", "Second"] },
  });
  if (secondTitleContent) {
    const paragraph = requireArrangementFixture(layout.content?.[1]?.content?.[0]?.content?.[0]);
    paragraph.content = secondTitleContent;
  }
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: "courseAccCtl", mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: "surfaceAccCt", variant: "page-default" },
            content: [
              {
                ...layout,
                attrs: { ...layout.attrs, id: LAYOUT_ID },
                content: (layout.content ?? []).map((section, index) => ({
                  ...section,
                  attrs: {
                    ...section.attrs,
                    id: index === 0 ? FIRST_SECTION_ID : SECOND_SECTION_ID,
                  },
                })),
              },
            ],
          },
        ],
      },
    ],
  };
}

function multiLayerAccordionDocument({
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
  const surfaceId = EmbeddedNodeIdSchema.parse("surfaceAccML");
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
              { id: EmbeddedDataIdSchema.parse("swAccML00001"), atMs: 1_000, layerId: layerBId },
            ],
          },
        ],
        actions: [],
      },
    ],
  };
  const layout = accordionLayoutDefinition.createContent({
    options: { sections: 2, allowMultiple: false, labels: ["First", "Second"] },
  });
  const sections = (layout.content ?? []).map((section, index) => {
    if (index === 0) {
      return {
        ...section,
        attrs: { ...section.attrs, id: FIRST_SECTION_ID },
      };
    }
    const [title, panel] = section.content ?? [];
    return {
      ...section,
      attrs: { ...section.attrs, id: SECOND_SECTION_ID },
      content: [
        requireArrangementFixture(title),
        {
          ...requireArrangementFixture(panel),
          content: [
            createLayerWithContent(
              [
                {
                  type: "paragraph",
                  attrs: { id: paraAId },
                  content: [{ type: "text", text: "Accordion Panel Layer A" }],
                },
              ],
              { createId: () => layerAId },
            ),
            createLayerWithContent(
              [
                {
                  type: "paragraph",
                  attrs: { id: paraBId },
                  content: [{ type: "text", text: "Accordion Panel Layer B" }],
                },
              ],
              { createId: () => layerBId },
            ),
          ],
        },
      ],
    };
  });

  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Accordion Layers",
  });
  const courseDocument = content.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected slide-content main Region.");
  region.attrs = { ...region.attrs, id: "regionAccML1" };
  region.content = [
    createLayerWithContent([
      {
        ...layout,
        attrs: { ...layout.attrs, id: LAYOUT_ID },
        content: sections,
      },
    ]),
  ];
  courseDocument.attrs = { ...courseDocument.attrs, presentation };
  courseDocument.content = [courseSection, surface];
  return content;
}
