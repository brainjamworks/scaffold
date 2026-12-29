// @vitest-environment happy-dom

import { requirePresent } from "../require-present.test-helper";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION } from "@scaffold/contracts";

import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { describeBlockContract } from "@/editor/testing";
import { createDisposableEditor } from "@/editor/testing/disposable-editor";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import type { LearnerActivityPort, LearningEventPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity";
import { LearningEventRuntimeProvider } from "@/runtime/learning-events/LearningEventRuntimeProvider";
import {
  LEARNING_EVENT_EXTENSIONS,
  LEARNING_EVENT_VERBS,
} from "@/runtime/learning-events/catalogue";
import { ChecklistAuthoringExtension } from "./checklist-authoring-extension";
import { ChecklistRuntimeExtension } from "./checklist-runtime-extension";
import {
  CHECKLIST_ITEM_NODE,
  CHECKLIST_NODE,
  checklistItemContent,
  emptyChecklistData,
} from "./content";
import "./checklist-definition";

it("constructs serialized defaults in the Checklist feature", () => {
  expect(emptyChecklistData()).toEqual({
    type: "checklist",
    showProgress: true,
    showReset: true,
  });
  expect(emptyChecklistData({ showProgress: false, showReset: false })).toEqual({
    type: "checklist",
    showProgress: false,
    showReset: false,
  });
});

describeBlockContract({
  blockDefinitions: builtInBlockRegistry,
  nodeType: "checklist",
  actionId: "checklist",
  expectsConfiguration: true,
  expectsFrame: true,
  expectsAuthoringFrame: true,
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function checklistFixture(): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: CHECKLIST_NODE,
        attrs: {
          id: "check0000001",
          data: emptyChecklistData(),
        },
        content: [
          {
            type: CHECKLIST_ITEM_NODE,
            attrs: { id: "item00000001" },
            content: checklistItemContent("First checklist item"),
          },
          {
            type: CHECKLIST_ITEM_NODE,
            attrs: { id: "item00000002" },
            content: checklistItemContent("Second checklist item"),
          },
          {
            type: CHECKLIST_ITEM_NODE,
            attrs: { id: "item00000003" },
            content: checklistItemContent("Third checklist item"),
          },
        ],
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: "Keep after checklist" }],
      },
    ],
  };
}

function renderChecklistEditor(content: JSONContent = checklistFixture()) {
  const fixture = createDisposableEditor({
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        paragraph: false,
      }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([CHECKLIST_NODE]),
      ChecklistAuthoringExtension,
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
    ],
    content,
  });

  render(
    createAuthoringMovementTestRoot(
      fixture.editor,
      createElement(EditorContent, { editor: fixture.editor }),
    ),
  );

  return fixture;
}

it("renders an item-shaped add checklist affordance", async () => {
  const fixture = renderChecklistEditor();
  const add = await screen.findByRole("button", { name: "Add item" });
  const deleteActions = await screen.findAllByRole("button", {
    name: /Delete checklist item \d+/,
  });

  expect(add.classList.contains("sc-app-checklist-add")).toBe(true);
  expect(add.querySelector(".sc-app-checklist-add__checkbox")).not.toBeNull();
  expect(deleteActions).toHaveLength(3);
  for (const deleteAction of deleteActions) {
    expect(deleteAction).toHaveClass("sc-app-checklist-item-delete");
    expect(deleteAction).not.toHaveClass("sc-course-checklist__delete");
  }
  fixture.destroy();
});

it("keeps the final checklist item delete action focusable with its explanation", async () => {
  const user = userEvent.setup();
  const content = checklistFixture();
  const checklist = content.content?.[0];
  if (!checklist?.content) throw new Error("Expected checklist fixture items.");
  checklist.content = checklist.content.slice(0, 1);
  const fixture = renderChecklistEditor(content);

  const deleteAction = await screen.findByRole("button", {
    name: "Delete checklist item 1",
  });
  const explanationId = deleteAction.getAttribute("aria-describedby");

  expect(deleteAction).toHaveAttribute("aria-disabled", "true");
  expect(deleteAction).not.toBeDisabled();
  expect(explanationId).not.toBeNull();
  expect(document.getElementById(requirePresent(explanationId, "explanationId"))).toHaveTextContent(
    "A checklist must contain at least one item.",
  );

  deleteAction.focus();
  expect(deleteAction).toHaveFocus();
  await user.click(deleteAction);
  expect(fixture.editor.state.doc.textContent).toContain("First checklist item");
  expect(fixture.json().content?.[0]?.content).toHaveLength(1);

  fixture.destroy();
});

it("registers checklist rows for activated contained movement", async () => {
  const fixture = renderChecklistEditor();
  const handles = await screen.findAllByRole("button", {
    name: "Move checklist item within its group",
  });

  expect(handles).toHaveLength(3);
  expect(document.body.querySelectorAll("[data-contained-movement-target]")).toHaveLength(3);
  expect(document.body.querySelector("[data-authoring-move-handle]")).toBeNull();
  expect(handles[1]).toHaveAttribute("aria-keyshortcuts", "Space Enter ArrowUp ArrowDown Escape");

  fixture.destroy();
});

function renderChecklistRuntimeEditor({
  learnerActivityPort,
  learningEventPort,
}: {
  learnerActivityPort: LearnerActivityPort;
  learningEventPort: LearningEventPort;
}) {
  const fixture = createDisposableEditor({
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        paragraph: false,
      }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([CHECKLIST_NODE]),
      ChecklistRuntimeExtension,
    ],
    content: checklistFixture(),
  });

  render(
    <ScaffoldServicesProvider
      ports={{ learnerActivity: learnerActivityPort, learningEvents: learningEventPort }}
    >
      <ScaffoldArtifactIdentityProvider artifactId="checklist-artifact">
        <LearningEventRuntimeProvider>
          <LearnerActivityRuntimeProvider
            initialSnapshot={{
              snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
              artifactId: "checklist-artifact",
              activities: {
                check0000001: {
                  activityKind: "checklist",
                  data: { checked: {} },
                  completed: false,
                  updatedAt: "2026-07-27T10:00:00Z",
                },
              },
            }}
          >
            <EditorContent editor={fixture.editor} />
          </LearnerActivityRuntimeProvider>
        </LearningEventRuntimeProvider>
      </ScaffoldArtifactIdentityProvider>
    </ScaffoldServicesProvider>,
  );

  return fixture;
}

it("deletes the requested checklist item from a disposable editor fixture", async () => {
  const user = userEvent.setup();
  const fixture = renderChecklistEditor();

  await user.click(
    await screen.findByRole("button", {
      name: "Delete checklist item 2",
    }),
  );

  await waitFor(() => {
    expect(screen.queryByText("Second checklist item")).toBeNull();
  });

  const checklist = fixture.json().content?.[0];
  const itemIds = checklist?.content?.map((child) => child.attrs?.["id"]);

  expect(fixture.topLevelNodeTypes()).toEqual(["checklist", "paragraph"]);
  expect(fixture.editor.state.doc.textContent).toContain("Keep after checklist");
  expect(fixture.editor.state.doc.textContent).toContain("First checklist item");
  expect(fixture.editor.state.doc.textContent).toContain("Third checklist item");
  expect(itemIds).toEqual(["item00000001", "item00000003"]);

  fixture.destroy();
});

it("emits accepted checklist item details through one learner-activity save", async () => {
  const user = userEvent.setup();
  const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => ({
    ...record,
    updatedAt: "2026-07-27T10:01:00Z",
  }));
  const accept = vi.fn<LearningEventPort["accept"]>(async () => undefined);
  const fixture = renderChecklistRuntimeEditor({
    learnerActivityPort: {
      load: async () => null,
      save,
    },
    learningEventPort: {
      rootActivityId: "https://lms.example.test/courses/checklist-course",
      accept,
    },
  });

  const checkbox = await screen.findByRole("checkbox", {
    name: "First checklist item",
    checked: false,
  });
  await user.click(checkbox);
  expect(checkbox).toHaveAccessibleName("First checklist item");

  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  await waitFor(() => expect(accept).toHaveBeenCalledTimes(2));

  expect(save.mock.calls[0]?.[0].record).toMatchObject({
    data: { checked: { item00000001: true } },
    completed: false,
  });
  expect(accept.mock.calls[1]?.[0]).toMatchObject({
    verb: LEARNING_EVENT_VERBS.interacted,
    result: {
      extensions: {
        [LEARNING_EVENT_EXTENSIONS.learnerActivityEvent]: {
          action: "item-toggled",
          itemId: "item00000001",
          checked: true,
          completedCount: 1,
          total: 3,
        },
      },
    },
  });

  fixture.destroy();
});

it("does not report a checklist interaction when the authoritative save is a no-op", async () => {
  const user = userEvent.setup();
  type SavedRecord = Awaited<ReturnType<LearnerActivityPort["save"]>>;
  let resolveAuthoritativeSave: ((record: SavedRecord) => void) | undefined;
  const save = vi
    .fn<LearnerActivityPort["save"]>(async ({ record }) => ({
      ...record,
      updatedAt: "2026-07-27T10:02:00Z",
    }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAuthoritativeSave = resolve;
        }),
    );
  const accept = vi.fn<LearningEventPort["accept"]>(async () => undefined);
  const fixture = renderChecklistRuntimeEditor({
    learnerActivityPort: {
      load: async () => null,
      save,
    },
    learningEventPort: {
      rootActivityId: "https://lms.example.test/courses/checklist-course",
      accept,
    },
  });

  const checkbox = await screen.findByRole("checkbox", {
    name: "First checklist item",
    checked: false,
  });
  await user.click(checkbox);

  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(checkbox).toBeChecked();

  requirePresent(
    resolveAuthoritativeSave,
    "pending authoritative save",
  )({
    ...requirePresent(save.mock.calls[0], "first save")[0].record,
    data: { checked: {} },
    completed: false,
    updatedAt: "2026-07-27T10:01:00Z",
  });
  await waitFor(() => expect(checkbox).not.toBeChecked());
  expect(accept).not.toHaveBeenCalled();

  await user.click(checkbox);
  await waitFor(() => expect(accept).toHaveBeenCalledTimes(2));
  expect(save).toHaveBeenCalledTimes(2);
  expect(checkbox).toBeChecked();

  fixture.destroy();
});
