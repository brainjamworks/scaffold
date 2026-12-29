// @vitest-environment happy-dom
import { requirePresent } from "../drag-drop/require-present.test-helper";

import { Editor, Node as TiptapNode, type JSONContent } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  assessmentProblemOutcome,
  createAssessmentRuntimeTestRoot,
  hasAssessmentRegistration,
  localAssessmentResponse,
  setAssessmentResponseField,
} from "@/runtime/assessment/test-utils";
import type { AssessmentStoreApi } from "@/runtime/assessment/types";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createViewportCoordinateSpace } from "@/editor/interactions/drag/dom/dom-coordinate-space";
import { InteractionDragEnvironmentProvider } from "@/editor/interactions/drag/react/interaction-drag-environment";
import { AuthoringOverlayBoundary } from "@/editor/interactions/floating/AuthoringOverlayBoundary";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { EditorMovementLayer } from "@/editor/movement/view/EditorMovementLayer";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createDisposableEditor } from "@/editor/testing/disposable-editor";
import type { AssessmentPort } from "@/host/ports";
import { moveSiblingNode } from "@/editor/prosemirror/move-sibling/move-sibling-node";
import { AUTHORING_FRAME_ATTR } from "@/editor/interactions/dom/authoring-frame";
import { AssessmentActionsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group";
import { AssessmentActionsGroupRuntimeNode } from "@/editor/blocks/assessment/shared/nodes/assessment-actions-group-runtime";
import { AssessmentHintNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hint";
import { AssessmentHintsGroupNode } from "@/editor/blocks/assessment/shared/nodes/assessment-hints-group";
import { AssessmentInstructionsNode } from "@/editor/blocks/assessment/shared/nodes/assessment-instructions";
import { AssessmentPromptNode } from "@/editor/blocks/assessment/shared/nodes/assessment-prompt";
import { AssessmentSummaryFeedbackNode } from "@/editor/blocks/assessment/shared/nodes/assessment-summary-feedback";
import { AssessmentTitleNode } from "@/editor/blocks/assessment/shared/nodes/assessment-title";
import { findAncestorAssessmentBlockId } from "@/editor/assessment/shared/model/assessment-prosemirror";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";

import { matchingBlockDefinition } from "./matching-definition";
import {
  answerMatchesFromReveal,
  describeMatchingItemAccessibilityState,
  describeMatchingTargetAccessibilityState,
} from "./matching-fields";
import { MatchingAuthoringExtension } from "./matching-authoring-extension";
import { MatchingRuntimeExtension } from "./matching-runtime-extension";

const canonicalAssessmentResult = { feedback: null, items: {} };
const testCapabilities = createScaffoldApplication().capabilities;

const BoundedRegionTestNode = TiptapNode.create({
  name: "region",
  group: "block",
  content: "block+",
  selectable: false,

  addAttributes() {
    return {
      id: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'section[data-node="region"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["section", { ...HTMLAttributes, "data-node": "region" }, 0];
  },
});

function makeEditor(editable = true) {
  return new Editor({
    editable,
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      createScaffoldCapabilitiesStorageExtension(testCapabilities),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([matchingBlockDefinition.nodeType]),
      BoundedRegionTestNode,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      editable ? AssessmentActionsGroupNode : AssessmentActionsGroupRuntimeNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      editable ? MatchingAuthoringExtension : MatchingRuntimeExtension,
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
    ],
  });
}

function createDisposableMatchingEditor(content: JSONContent) {
  return createDisposableEditor({
    extensions: [
      StarterKit.configure({ undoRedo: false, paragraph: false }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([matchingBlockDefinition.nodeType]),
      BoundedRegionTestNode,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      AssessmentTitleNode,
      AssessmentInstructionsNode,
      AssessmentPromptNode,
      AssessmentHintNode,
      AssessmentActionsGroupNode,
      AssessmentHintsGroupNode,
      AssessmentSummaryFeedbackNode,
      MatchingAuthoringExtension,
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
    ],
    content,
  });
}

function renderRuntimeEditor(editor: Editor, assessmentPort: AssessmentPort) {
  render(
    createAssessmentRuntimeTestRoot({
      assessment: assessmentPort,
      children: createElement(EditorContent, { editor }),
      onStore: captureAssessmentStore,
    }),
  );
}

let assessmentStore: AssessmentStoreApi | null = null;
function captureAssessmentStore(store: AssessmentStoreApi | null) {
  assessmentStore = store;
}
function renderAssessmentEditor(editor: Editor) {
  const editorContent = createElement(EditorContent, { editor });
  return render(
    createAssessmentRuntimeTestRoot({
      children: editor.isEditable ? authoringMovementFixture(editor, editorContent) : editorContent,
      onStore: captureAssessmentStore,
    }),
  );
}

function authoringMovementFixture(editor: Editor, children: ReturnType<typeof createElement>) {
  const coordinateRoot = document.body;
  const coordinateSpace = createViewportCoordinateSpace({
    getRoot: () => coordinateRoot,
    ownerDocument: coordinateRoot.ownerDocument,
  });
  const movementLayer = createElement(
    EditorMovementLayer,
    {
      blockDefinitions: builtInBlockRegistry,
      editor,
      surfaceVariants: builtInSurfaceVariantRegistry,
    },
    children,
  );
  const dragEnvironmentProps = { coordinateRoot, coordinateSpace, children: movementLayer };
  const dragEnvironment = createElement(InteractionDragEnvironmentProvider, dragEnvironmentProps);
  const overlayProps = { children: dragEnvironment, ownerRoot: coordinateRoot };
  const overlayBoundary = createElement(AuthoringOverlayBoundary, overlayProps);
  return createElement(
    InteractionProvider,
    { store: getInteractionFacadeStoreForEditor(editor) },
    overlayBoundary,
  );
}

beforeEach(() => {
  assessmentStore = null;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function fieldContent(text = ""): JSONContent[] {
  return [
    {
      type: "paragraph",
      ...(text ? { content: [{ type: "text", text }] } : {}),
    },
  ];
}

const richFeedback = (text: string) => ({
  kind: "rich-text" as const,
  document: {
    type: "doc" as const,
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  },
});

function assessmentActions(): JSONContent {
  return {
    type: "assessment_actions_group",
    content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
  };
}

function matchingDoc(attrs: Record<string, unknown> = {}) {
  return {
    type: "doc",
    content: [
      {
        type: "matching",
        attrs: {
          id: "matching-1",
          assessment: {
            feedbackByItemId: { item__000001: richFeedback("Good term match") },
            summaryFeedback: null,
          },
          settings: {
            feedbackMode: "on_submit",
            isGraded: true,
            showAnswer: false,
            legend: "Match terms",
            points: 4,
            maxAttempts: 2,
          },
          ...attrs,
        },
        content: [
          { type: "assessment_title", content: [{ type: "paragraph" }] },
          { type: "assessment_instructions", content: [{ type: "paragraph" }] },
          { type: "assessment_prompt", content: [{ type: "paragraph" }] },
          {
            type: "matching_pairs_group",
            content: [
              {
                type: "matching_pair",
                attrs: { id: "pair__000001" },
                content: [
                  {
                    type: "matching_item",
                    attrs: { id: "item__000001" },
                    content: fieldContent("Term 1"),
                  },
                  {
                    type: "matching_target",
                    attrs: { id: "target_00001" },
                    content: fieldContent("Target 1"),
                  },
                ],
              },
              {
                type: "matching_pair",
                attrs: { id: "pair__000002" },
                content: [
                  {
                    type: "matching_item",
                    attrs: { id: "item__000002" },
                    content: fieldContent("Term 2"),
                  },
                  {
                    type: "matching_target",
                    attrs: { id: "target_00002" },
                    content: fieldContent("Target 2"),
                  },
                ],
              },
            ],
          },
          assessmentActions(),
        ],
      },
    ],
  };
}

function matchingBlock(attrs: Record<string, unknown> = {}): JSONContent {
  const block = matchingDoc(attrs).content?.[0];
  if (!block) throw new Error("Expected matching block fixture");
  return block;
}

function makeSurfaceAuthoringEditor(content: JSONContent) {
  return new Editor({
    extensions: createCourseDocumentAuthoringExtensions({
      editable: true,
      composition: createCoreScaffoldAuthoringComposition(),
    }),
    content,
  });
}

function surfaceMatchingDoc(): JSONContent {
  const matching = matchingBlock({ id: "target000001" });
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { mode: "slideshow" },
        content: [
          {
            type: "courseSection",
            attrs: { id: "section00001", title: "Introduction" },
          },
          {
            type: "surface",
            attrs: { id: "surface00001", variant: "slide-matching-question" },
            content: [{ ...matching, type: "surface_matching_question" }],
          },
        ],
      },
    ],
  };
}

function matchingRuntimeDoc(attrs: Record<string, unknown> = {}): JSONContent {
  const baseContent = matchingDoc().content?.[0]?.content ?? [];
  return {
    type: "doc",
    content: [
      {
        type: "matching",
        attrs: {
          id: "matching-1",
          assessment: {
            feedbackByItemId: { item__000001: richFeedback("Good term match") },
            summaryFeedback: null,
          },
          settings: {
            feedbackMode: "on_submit",
            isGraded: true,
            showAnswer: true,
            legend: "Match terms",
            points: 1,
            maxAttempts: null,
          },
          ...attrs,
        },
        content: baseContent,
      },
    ],
  };
}

function describedText(selector: string): string | null {
  const element = document.body.querySelector(selector);
  const describedBy = element?.getAttribute("aria-describedby");
  return describedBy ? (document.getElementById(describedBy)?.textContent ?? null) : null;
}

describe("composite matching node", () => {
  it("reads item feedback through a Matching assessment Surface", async () => {
    const editor = makeSurfaceAuthoringEditor(surfaceMatchingDoc());
    const user = userEvent.setup();
    try {
      editor.state.doc.check();

      let surfaceQuestionCount = 0;
      let standaloneMatchingCount = 0;
      editor.state.doc.descendants((node) => {
        if (node.type.name === "surface_matching_question") surfaceQuestionCount += 1;
        if (node.type.name === "matching") standaloneMatchingCount += 1;
      });
      expect(surfaceQuestionCount).toBe(1);
      expect(standaloneMatchingCount).toBe(0);

      renderAssessmentEditor(editor);

      const firstPair = await waitFor(() => {
        expect(document.body.querySelector("[data-course-document][data-id]")).toBeInstanceOf(
          HTMLElement,
        );
        const element = document.body.querySelector<HTMLElement>(
          '[data-node="matching-pair"][data-item-id="item__000001"]',
        );
        expect(element).toBeInstanceOf(HTMLElement);
        return requirePresent(element);
      });
      await user.click(
        within(firstPair).getByRole("button", { name: "Edit feedback for item ‘Term 1’" }),
      );
      expect(await screen.findByLabelText("Feedback editor")).toHaveTextContent("Good term match");
    } finally {
      editor.destroy();
    }
  });

  it("declares bounded fill placement", () => {
    expect(matchingBlockDefinition.boundedPlacement).toBe("fill");
  });

  it("creates Matching relationships from pair-child adjacency", () => {
    const insertion = matchingBlockDefinition.insert;
    if (!insertion) throw new Error("Matching insertion is unavailable");
    const block = insertion.content() as JSONContent;
    const group = block.content?.find((child) => child.type === "matching_pairs_group");
    const pairs = group?.content ?? [];

    expect(block.attrs?.["assessment"]).not.toHaveProperty("correctPairs");
    expect(pairs).toHaveLength(3);
    for (const pair of pairs) {
      expect(EmbeddedNodeIdSchema.safeParse(pair.attrs?.["id"]).success).toBe(true);
      expect(pair.attrs).not.toHaveProperty("itemId");
      expect(pair.attrs).not.toHaveProperty("targetId");
      expect(EmbeddedNodeIdSchema.safeParse(pair.content?.[0]?.attrs?.["id"]).success).toBe(true);
      expect(EmbeddedNodeIdSchema.safeParse(pair.content?.[1]?.attrs?.["id"]).success).toBe(true);
    }
  });

  it("describes matching runtime accessibility states", () => {
    expect(
      describeMatchingItemAccessibilityState({
        interactionLocked: false,
        matched: false,
        selected: true,
      }),
    ).toBe("Selected item");

    expect(
      describeMatchingTargetAccessibilityState({
        activeDrop: false,
        answerView: "submitted",
        correct: false,
        hasFeedback: false,
        matchedItemLabel: "France",
        submitted: true,
      }),
    ).toBe("Matched with ‘France’. Submitted match, incorrect");

    expect(
      describeMatchingTargetAccessibilityState({
        activeDrop: false,
        answerView: "correct",
        correct: null,
        hasFeedback: false,
        matchedItemLabel: "France",
        submitted: true,
      }),
    ).toBe("Matched with ‘France’. Correct match");
  });

  it("persists author feedback for the selected matching item", async () => {
    const editor = makeEditor();
    const user = userEvent.setup();
    editor.commands.setContent(matchingDoc());

    renderAssessmentEditor(editor);

    const pair = await waitFor(() => {
      const element = document.body.querySelector<HTMLElement>(
        '[data-node="matching-pair"][data-item-id="item__000002"]',
      );
      expect(element).toBeInstanceOf(HTMLElement);
      return requirePresent(element);
    });
    await user.click(within(pair).getByRole("button", { name: "Add feedback for item ‘Term 2’" }));
    const feedbackEditor = await screen.findByLabelText("Feedback editor");
    expect(feedbackEditor.getAttribute("data-attr-rich-text-field")).toBe(
      "matching:item__000002:feedback",
    );

    fireEvent.paste(feedbackEditor, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "Review the second match." : ""),
      },
    });

    await waitFor(() => {
      expect(editor.getJSON().content?.[0]?.attrs?.["assessment"]).toMatchObject({
        feedbackByItemId: { item__000002: richFeedback("Review the second match.") },
      });
    });

    editor.destroy();
  });

  it("reorders authored pairs through a ProseMirror transaction", () => {
    const editor = makeEditor();
    editor.commands.setContent(matchingDoc());

    let secondPairPos: number | undefined;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "matching_pair" && node.firstChild?.attrs["id"] === "item__000002") {
        secondPairPos = pos;
      }
    });

    expect(moveSiblingNode(editor, requirePresent(secondPairPos), "up")).toBe(true);
    const blockJson = editor.getJSON().content?.[0] as JSONContent | undefined;
    const group = blockJson?.content?.[3] as JSONContent | undefined;
    expect(group?.content?.map((pair) => pair.content?.[0]?.attrs?.["id"])).toEqual([
      "item__000002",
      "item__000001",
    ]);

    editor.destroy();
  });

  it("deletes the requested matching pair from a disposable editor fixture", async () => {
    const fixture = createDisposableMatchingEditor({
      type: "doc",
      content: [
        requirePresent(matchingDoc().content?.[0]),
        {
          type: "paragraph",
          content: [{ type: "text", text: "Keep after matching" }],
        },
      ],
    });

    renderAssessmentEditor(fixture.editor);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Delete matching pair 2",
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText("Term 2")).toBeNull();
    });

    const matching = fixture.json().content?.[0] as JSONContent | undefined;
    const group = matching?.content?.[3] as JSONContent | undefined;
    const pairIds = group?.content?.map((pair) => [
      pair.content?.[0]?.attrs?.["id"],
      pair.content?.[1]?.attrs?.["id"],
    ]);

    expect(fixture.topLevelNodeTypes()).toEqual(["matching", "paragraph"]);
    expect(fixture.editor.state.doc.textContent).toContain("Keep after matching");
    expect(fixture.editor.state.doc.textContent).toContain("Term 1");
    expect(fixture.editor.state.doc.textContent).toContain("Target 1");
    expect(pairIds).toEqual([["item__000001", "target_00001"]]);

    fixture.destroy();
  });

  it("uses App-owned controls throughout matching authoring", async () => {
    const editor = makeEditor();
    editor.commands.setContent(matchingDoc());
    renderAssessmentEditor(editor);

    const feedback = await waitFor(() => {
      const element = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label^="Add feedback for item"]',
      );
      expect(element).toBeInstanceOf(HTMLButtonElement);
      if (!(element instanceof HTMLButtonElement)) throw new Error("Expected a button.");
      return element;
    });
    const deleteAction = screen.getByRole("button", { name: "Delete matching pair 1" });
    const moveAction = screen.getByRole("button", {
      name: "Move matching pair 1, Term 1 within its group",
    });
    const addAction = screen.getByRole("button", { name: "Add pair" });

    expect(feedback).toHaveClass("sc-app-assessment-choice__authoring-action");
    expect(feedback).not.toHaveClass("sc-course-assessment-choice__authoring-action");
    expect(deleteAction).toHaveClass("sc-app-assessment-choice__authoring-action");
    expect(deleteAction).not.toHaveClass("sc-course-assessment-choice__authoring-action");
    expect(moveAction).toHaveClass("sc-app-matching__move-action");
    expect(moveAction).not.toHaveClass("sc-course-matching__move-action");
    expect(addAction).toHaveClass("sc-app-matching__add");
    expect(addAction).not.toHaveClass("sc-course-matching__add");

    editor.destroy();
  });

  it("keeps the required final-pair delete explanation keyboard discoverable", async () => {
    const editor = makeEditor();
    const doc = matchingDoc();
    const pairs = doc.content[0]?.content[3];
    if (!pairs) throw new Error("Expected matching pair group fixture");
    pairs.content = (pairs.content ?? []).slice(0, 1);
    editor.commands.setContent(doc);
    renderAssessmentEditor(editor);

    const deleteAction = await screen.findByRole("button", { name: "Delete matching pair 1" });

    expect(deleteAction).not.toBeDisabled();
    expect(deleteAction).toHaveAttribute("aria-disabled", "true");
    expect(deleteAction).toHaveAccessibleDescription("Matching requires at least one pair.");

    editor.destroy();
  });

  it("exposes contained movement anchors and handles in editable mode only", async () => {
    const editableEditor = makeEditor(true);
    editableEditor.commands.setContent(matchingDoc());
    const editableView = renderAssessmentEditor(editableEditor);

    await waitFor(() => {
      expect(document.body.querySelector("[data-contained-movement-target]")).toBeInstanceOf(
        HTMLElement,
      );
      expect(document.body.querySelector("[data-contained-movement-handle]")).toBeInstanceOf(
        HTMLElement,
      );
    });
    expect(document.body.querySelector('button[aria-label="Move matching pair up"]')).toBeNull();
    expect(document.body.querySelector('button[aria-label="Move matching pair down"]')).toBeNull();
    const doc = editableEditor.getJSON();
    editableView.unmount();
    editableEditor.destroy();
    cleanup();

    const runtimeEditor = makeEditor(false);
    runtimeEditor.commands.setContent(doc);
    const runtimeView = renderAssessmentEditor(runtimeEditor);

    expect(document.body.querySelector("[data-contained-movement-target]")).toBeNull();
    expect(document.body.querySelector("[data-contained-movement-handle]")).toBeNull();
    runtimeView.unmount();
    runtimeEditor.destroy();
  });

  it("marks authoring matching pairs as slide interaction content and the internal scroll lane", async () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "region",
          attrs: { id: "bounded-region-authoring" },
          content: [matchingBlock({ id: "block-matching-bounded-authoring" })],
        },
      ],
    });

    renderAssessmentEditor(editor);

    const frame = await waitFor(() => {
      const element = document.body.querySelector<HTMLElement>(
        `[${AUTHORING_FRAME_ATTR}="block"][data-id="block-matching-bounded-authoring"]`,
      );
      expect(element).toBeInstanceOf(HTMLElement);
      expect(element?.getAttribute("data-bounded-placement")).toBe("fill");
      return element;
    });
    const shell = frame?.querySelector<HTMLElement>("[data-assessment-shell]");
    const pairs = frame?.querySelector<HTMLElement>('[data-slot="matching-pairs-group"]');
    const scrollLane = pairs?.querySelector<HTMLElement>("[data-bounded-scroll]");
    const hint = pairs?.querySelector<HTMLElement>("[data-bounded-scroll-hint]");

    expect(shell).toBeInstanceOf(HTMLElement);
    expect(pairs).toBeInstanceOf(HTMLElement);
    expect(pairs?.getAttribute("data-assessment-interaction-content")).toBe("");
    expect(pairs?.getAttribute("data-bounded-scroll-frame")).toBe("");
    expect(pairs?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(scrollLane?.getAttribute("data-bounded-scroll")).toBe("");
    expect(hint?.textContent).toBe("Scroll for more ↓");
    expect(scrollLane?.textContent).toContain("Term 1");
    expect(scrollLane?.textContent).toContain("Target 1");
    expect(scrollLane?.textContent).toContain("Add pair");
    expect(shell?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(frame?.hasAttribute("data-bounded-scroll")).toBe(false);

    editor.destroy();
  });

  it("marks bounded runtime matching pairs as one scroll lane while preserving matching controls", async () => {
    const editor = makeEditor(false);
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: async (args) =>
        assessmentProblemOutcome(
          {
            ...canonicalAssessmentResult,
            isCorrect: false,
            score: { scaled: 0 },
            items: {},
          },
          { response: args.response },
        ),
    };

    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "region",
          attrs: { id: "bounded-region-runtime" },
          content: [matchingBlock({ id: "block-matching-bounded-runtime" })],
        },
      ],
    });

    renderRuntimeEditor(editor, assessmentPort);

    const frame = await waitFor(() => {
      const element = document.body.querySelector<HTMLElement>(
        '[data-runtime-frame="block"][data-id="block-matching-bounded-runtime"]',
      );
      expect(element).toBeInstanceOf(HTMLElement);
      expect(element?.getAttribute("data-bounded-placement")).toBe("fill");
      return element;
    });
    const shell = frame?.querySelector<HTMLElement>("[data-assessment-shell]");
    const pairs = frame?.querySelector<HTMLElement>('[data-slot="matching-pairs-group"]');
    const scrollLane = pairs?.querySelector<HTMLElement>("[data-bounded-scroll]");
    const hint = pairs?.querySelector<HTMLElement>("[data-bounded-scroll-hint]");

    expect(shell).toBeInstanceOf(HTMLElement);
    expect(pairs).toBeInstanceOf(HTMLElement);
    expect(pairs?.getAttribute("data-bounded-scroll-frame")).toBe("");
    expect(pairs?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(scrollLane?.getAttribute("data-bounded-scroll")).toBe("");
    expect(hint?.textContent).toBe("Scroll for more ↓");
    expect(scrollLane?.querySelectorAll("[data-matching-draggable-item]")).toHaveLength(2);
    expect(scrollLane?.querySelectorAll("[data-matching-drop-target]")).toHaveLength(2);
    expect(shell?.hasAttribute("data-bounded-scroll")).toBe(false);
    expect(frame?.hasAttribute("data-bounded-scroll")).toBe(false);

    editor.destroy();
  });

  it("uses one shared pointer activation area without draggable keyboard semantics", async () => {
    const editor = makeEditor(false);
    editor.commands.setContent(matchingDoc());
    const view = renderAssessmentEditor(editor);

    await waitFor(() => {
      expect(document.body.querySelectorAll("[data-matching-draggable-item]")).toHaveLength(2);
      expect(document.body.querySelectorAll("[data-matching-drop-target]")).toHaveLength(2);
    });

    const item = document.body.querySelector<HTMLElement>("[data-matching-draggable-item]");
    expect(item).toBeInstanceOf(HTMLButtonElement);
    expect(item?.hasAttribute("draggable")).toBe(false);
    expect(item).not.toHaveAttribute("role");
    expect(item).not.toHaveAttribute("aria-roledescription");
    expect(item).not.toHaveAttribute("aria-description");
    expect(item).toHaveAttribute("data-interaction-drag-activation-area", "");
    expect(item?.querySelectorAll("[data-runtime-matching-handle]")).toHaveLength(1);
    expect(document.body.querySelectorAll("[data-interaction-drag-activation-area]")).toHaveLength(
      2,
    );
    expect(document.body.querySelector("[data-contained-movement-target]")).toBeNull();
    expect(document.body.querySelector("[data-contained-movement-handle]")).toBeNull();
    expect(document.body.querySelector('button[aria-label="Move matching pair up"]')).toBeNull();

    view.unmount();
    editor.destroy();
  });

  it("names runtime matching controls from their learner-visible content", async () => {
    const editor = makeEditor(false);
    editor.commands.setContent(matchingRuntimeDoc());
    renderAssessmentEditor(editor);

    await waitFor(() => {
      expect(document.body.querySelectorAll("[data-matching-draggable-item]")).toHaveLength(2);
    });

    expect(screen.getByRole("button", { name: "Select ‘Term 1’ (item 1 of 2)" })).toBeInstanceOf(
      HTMLButtonElement,
    );
    expect(
      screen.getByRole("button", { name: /Match ‘Target 1’ \(target [12] of 2\)/ }),
    ).toBeInstanceOf(HTMLButtonElement);

    editor.destroy();
  });

  it("uses a sibling placement action with discoverable unavailable state", async () => {
    const editor = makeEditor(false);
    editor.commands.setContent(matchingRuntimeDoc());
    renderAssessmentEditor(editor);

    await waitFor(() => {
      expect(document.body.querySelectorAll("[data-matching-drop-target]")).toHaveLength(2);
    });

    const target = document.body.querySelector<HTMLElement>(
      '[data-target-id="target_00002"][data-matching-drop-target]',
    );
    expect(target).toBeInstanceOf(HTMLElement);
    expect(target).not.toHaveAttribute("role");
    const placement = within(requirePresent(target)).getByRole("button");
    expect(placement).toHaveClass("sc-course-matching__place-action");
    expect(placement).toHaveAttribute("aria-disabled", "true");
    expect(placement).toHaveAttribute("tabindex", "0");

    fireEvent.click(screen.getByRole("button", { name: "Select ‘Term 1’ (item 1 of 2)" }));
    await waitFor(() => {
      expect(placement).not.toHaveAttribute("aria-disabled");
    });
    fireEvent.click(placement);

    await waitFor(() => {
      expect(
        requirePresent(target).querySelector(".sc-course-matching__remove-action"),
      ).toBeInstanceOf(HTMLButtonElement);
    });
    const remove = requirePresent(
      requirePresent(target).querySelector<HTMLButtonElement>(".sc-course-matching__remove-action"),
    );
    expect(placement).toHaveAttribute("aria-disabled", "true");
    expect(placement.contains(remove)).toBe(false);

    editor.destroy();
  });

  it("pairs once through the Enter then Space selection contract", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    renderAssessmentEditor(editor);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });

    const item = screen.getByRole("button", { name: "Select ‘Term 1’ (item 1 of 2)" });
    const target = document.body.querySelector<HTMLElement>(
      '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
    );
    expect(target).toBeInstanceOf(HTMLElement);
    fireEvent.keyDown(item, { key: "Enter" });
    fireEvent.keyDown(requirePresent(target), { key: " " });

    await waitFor(() => {
      expect(localAssessmentResponse(assessmentStore, problemId)).toMatchObject({
        matches: { item__000001: "target_00002" },
      });
    });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(requirePresent(target), { key: " " });
    expect(localAssessmentResponse(assessmentStore, problemId)).toMatchObject({
      matches: { item__000001: "target_00002" },
    });

    editor.destroy();
  });

  it("does not commit a stale selection after the item is matched externally", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    renderAssessmentEditor(editor);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });
    const source = screen.getByRole("button", { name: "Select ‘Term 1’ (item 1 of 2)" });
    fireEvent.click(source);
    expect(source).toHaveAttribute("aria-pressed", "true");

    setAssessmentResponseField(assessmentStore, problemId, "matches", {
      item__000001: "target_00001",
    });
    await waitFor(() => {
      expect(source).toHaveAttribute("aria-pressed", "false");
    });

    fireEvent.click(
      requirePresent(
        document.body.querySelector(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ),
    );
    expect(localAssessmentResponse(assessmentStore, problemId)).toMatchObject({
      matches: { item__000001: "target_00001" },
    });

    editor.destroy();
  });

  it("round-trips a full composite tree across attrs and pair field nodes", () => {
    const editor = makeEditor();
    editor.commands.setContent(matchingDoc());

    const json = editor.getJSON();
    const matching = json.content?.[0] as JSONContent | undefined;
    expect(matching?.attrs?.["quick"]).toBeUndefined();
    expect(matching?.attrs).not.toHaveProperty("data");
    expect(matching?.attrs?.["settings"]).toMatchObject({
      feedbackMode: "on_submit",
      isGraded: true,
      showAnswer: false,
      legend: "Match terms",
      points: 4,
      maxAttempts: 2,
    });
    expect(matching?.attrs?.["assessment"]).toMatchObject({
      feedbackByItemId: { item__000001: richFeedback("Good term match") },
    });
    expect(matching?.attrs?.["assessment"]).not.toHaveProperty("correctPairs");
    expect(matching?.content?.length).toBe(5);
    const children = matching?.content as JSONContent[] | undefined;
    const group = children?.[3];
    expect(group?.type).toBe("matching_pairs_group");
    expect(children?.[4]?.type).toBe("assessment_actions_group");
    const pairs = group?.content as JSONContent[] | undefined;
    expect(
      pairs?.map((pair) => [
        pair.attrs?.["id"],
        pair.content?.[0]?.attrs?.["id"],
        pair.content?.[1]?.attrs?.["id"],
      ]),
    ).toEqual([
      ["pair__000001", "item__000001", "target_00001"],
      ["pair__000002", "item__000002", "target_00002"],
    ]);
    expect(pairs?.[0]?.content?.[0]?.type).toBe("matching_item");
    expect(pairs?.[0]?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe("Term 1");
    expect(pairs?.[0]?.content?.[1]?.type).toBe("matching_target");
    expect(pairs?.[0]?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe("Target 1");
    editor.destroy();
  });

  it("parses defaults when attrs are absent", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "matching",
          content: [
            { type: "assessment_title", content: [{ type: "paragraph" }] },
            {
              type: "assessment_instructions",
              content: [{ type: "paragraph" }],
            },
            { type: "assessment_prompt", content: [{ type: "paragraph" }] },
            {
              type: "matching_pairs_group",
              content: [
                {
                  type: "matching_pair",
                  attrs: { id: "pair__000001" },
                  content: [
                    {
                      type: "matching_item",
                      attrs: { id: "item__000001" },
                      content: fieldContent(),
                    },
                    {
                      type: "matching_target",
                      attrs: { id: "target_00001" },
                      content: fieldContent(),
                    },
                  ],
                },
              ],
            },
            assessmentActions(),
          ],
        },
      ],
    });
    const matching = editor.getJSON().content?.[0] as JSONContent | undefined;
    expect(matching?.attrs?.["quick"]).toBeUndefined();
    expect(matching?.attrs?.["settings"]).toMatchObject({
      feedbackMode: "on_submit",
      isGraded: true,
      showAnswer: true,
      points: 1,
      maxAttempts: null,
    });
    editor.destroy();
  });

  it("lets shared assessment children resolve their matching ancestor", () => {
    const editor = makeEditor();
    editor.commands.setContent(matchingDoc());

    let itemPos: number | undefined;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "matching_item") itemPos = pos;
    });

    expect(findAncestorAssessmentBlockId(editor, itemPos, ["matching"])).toBe("matching-1");
    editor.destroy();
  });

  it("describes selected and matched runtime item state", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: async (args) =>
        assessmentProblemOutcome(
          {
            ...canonicalAssessmentResult,
            isCorrect: false,
            score: { scaled: 0 },
            items: {},
          },
          { response: args.response },
        ),
    };

    renderRuntimeEditor(editor, assessmentPort);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "Select ‘Term 1’ (item 1 of 2)" }));

    await waitFor(() => {
      expect(describedText('[data-item-id="item__000001"][data-matching-draggable-item]')).toBe(
        "Selected item",
      );
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Ready to match selected item");
    });

    fireEvent.click(
      requirePresent(
        document.body.querySelector(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ),
    );

    await waitFor(() => {
      expect(describedText('[data-item-id="item__000001"][data-matching-draggable-item]')).toBe(
        "Matched item",
      );
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’");
    });
    const matchedSource = document.body.querySelector(
      '[data-item-id="item__000001"][data-matching-draggable-item]',
    );
    expect(matchedSource?.getAttribute("aria-disabled")).toBe("true");
    expect(matchedSource?.getAttribute("tabindex")).toBe("-1");

    editor.destroy();
  });

  it("requires every matching item to have a target before enabling submit", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: async (args) =>
        assessmentProblemOutcome(
          {
            ...canonicalAssessmentResult,
            isCorrect: false,
            score: { scaled: 0 },
            items: {},
          },
          { response: args.response },
        ),
    };

    renderRuntimeEditor(editor, assessmentPort);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });

    setAssessmentResponseField(assessmentStore, problemId, "matches", {
      item__000001: "target_00001",
    });

    await waitFor(() => {
      expect(
        describedText(
          '[data-target-id="target_00001"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’");
      expect(
        screen.getByRole("button", {
          name: "Submit",
          description: "Complete the response before submitting.",
        }),
      ).toBeDisabled();
    });

    setAssessmentResponseField(assessmentStore, problemId, "matches", {
      item__000001: "target_00002",
      item__000002: "target_00001",
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
    });

    editor.destroy();
  });

  it("describes submitted matching correctness", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: async (args) =>
        assessmentProblemOutcome(
          {
            ...canonicalAssessmentResult,
            isCorrect: false,
            score: { scaled: 0 },
            items: {
              item__000001: { correct: false, expected: "target_00001", given: "target_00002" },
            },
          },
          { response: args.response },
        ),
      revealAnswer: async () => ({
        answerKey: {
          kind: "match",
          correctPairs: [
            { itemId: "item__000001", targetId: "target_00001" },
            { itemId: "item__000002", targetId: "target_00002" },
          ],
          feedbackByItemId: {},
        },
      }),
    };

    renderRuntimeEditor(editor, assessmentPort);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });

    setAssessmentResponseField(assessmentStore, problemId, "matches", {
      item__000001: "target_00002",
      item__000002: "target_00001",
    });

    await waitFor(() => {
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’");
    });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => {
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’. Submitted match, incorrect");
      for (const target of document.body.querySelectorAll(
        "[data-matching-drop-target] .sc-course-matching__place-action",
      )) {
        expect(target).toHaveAttribute("aria-disabled", "true");
        expect(target).toHaveAttribute("tabindex", "-1");
      }
    });

    editor.destroy();
  });

  it("toggles between submitted and correct matching arrangements", async () => {
    const editor = makeEditor(false);
    const problemId = "artifact:artifact-1/block:matching-1";
    editor.commands.setContent(matchingRuntimeDoc());
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: async (args) =>
        assessmentProblemOutcome(
          {
            ...canonicalAssessmentResult,
            isCorrect: false,
            score: { scaled: 0 },
            items: {
              item__000001: { correct: false, expected: "target_00001", given: "target_00002" },
            },
          },
          { response: args.response },
        ),
      revealAnswer: async () => ({
        answerKey: {
          kind: "match",
          correctPairs: [
            { itemId: "item__000001", targetId: "target_00001" },
            { itemId: "item__000002", targetId: "target_00002" },
          ],
          feedbackByItemId: {
            item__000001: richFeedback("Good term match"),
          },
        },
      }),
    };

    renderRuntimeEditor(editor, assessmentPort);

    await waitFor(() => {
      expect(hasAssessmentRegistration(assessmentStore, problemId)).toBe(true);
    });

    setAssessmentResponseField(assessmentStore, problemId, "matches", {
      item__000001: "target_00002",
      item__000002: "target_00001",
    });

    await waitFor(() => {
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’");
    });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Show answer" })).toBeInstanceOf(HTMLButtonElement);
    });
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Show answer" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(
        document.body.querySelector<HTMLElement>('[data-target-id="target_00001"]')?.textContent,
      ).toContain("Term 1");
      expect(
        describedText(
          '[data-target-id="target_00001"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’. Correct match");
    });

    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await waitFor(() => {
      expect(
        document.body.querySelector<HTMLElement>('[data-target-id="target_00002"]')?.textContent,
      ).toContain("Term 1");
      expect(
        describedText(
          '[data-target-id="target_00002"][data-matching-drop-target] .sc-course-matching__place-action',
        ),
      ).toBe("Matched with ‘Term 1’. Submitted match, incorrect. Feedback available");
    });

    editor.destroy();
  });
});

describe("matching reveal parsing", () => {
  it("reads revealed matches from the canonical match assessment schema", () => {
    expect(
      answerMatchesFromReveal({
        kind: "match",
        correctPairs: [
          { itemId: "item__000001", targetId: "target_00001" },
          { itemId: "item__000002", targetId: "target_00002" },
        ],
        feedbackByItemId: { item__000002: richFeedback("Good") },
      }),
    ).toEqual({ item__000001: "target_00001", item__000002: "target_00002" });
  });

  it("does not accept legacy reveal match shapes", () => {
    expect(
      answerMatchesFromReveal({
        item__000001: { correctMatch: "target_00001" },
      }),
    ).toEqual({});
  });
});
