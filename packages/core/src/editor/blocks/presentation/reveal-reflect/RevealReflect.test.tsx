// @vitest-environment happy-dom

import { cloneCourseDocumentJSON } from "@/document/model/validation/course-document-json";
import { serializeDocumentNode } from "@/document/model/commands/serialize-document-node";
import { requirePresent } from "../require-present.test-helper";
import {
  EmbeddedNodeIdSchema,
  REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
  SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
  ScaffoldDocumentContentSchema,
  type LearnerActivityRecord,
  type LearnerActivitySnapshot,
} from "@scaffold/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSONContent } from "@tiptap/core";
import { Transform } from "@tiptap/pm/transform";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { createElement, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { copyActivityIntoSlotChecked } from "@/document/model/commands/copy-activity";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { ConfigurationSettingsSheet } from "@/editor/shell/settings/sheets/ConfigurationSettingsSheet";
import { describeBlockContract } from "@/editor/testing";
import { createDisposableEditor } from "@/editor/testing/disposable-editor";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { LearnerActivityPort, LearningEventPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { UiLocaleProvider } from "@/host/providers/UiLocaleProvider";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity";
import { useScopedLearnerActivityApi } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import type { LearnerActivityStoreApi } from "@/runtime/learner-activity/types";
import {
  LearningEventRuntimeProvider,
  useLearningEventSession,
} from "@/runtime/learning-events/LearningEventRuntimeProvider";
import {
  LEARNING_EVENT_EXTENSIONS,
  LEARNING_EVENT_VERBS,
} from "@/runtime/learning-events/catalogue";

import {
  REVEAL_REFLECT_NODE,
  REVEAL_REFLECT_PROMPT_NODE,
  REVEAL_REFLECT_REVEAL_NODE,
  emptyRevealReflectData,
  revealReflectFieldContent,
} from "./content";
import { RevealReflectAuthoringExtension } from "./reveal-reflect-authoring-extension";
import { revealReflectBlockDefinition } from "./reveal-reflect-definition";
import { RevealReflectRuntimeExtension } from "./reveal-reflect-runtime-extension";
import {
  clampUnicodeCodePoints,
  countUnicodeCodePoints,
  readRevealReflectActivityData,
  resolveRevealReflectPersistenceView,
  retryRevealReflectSave,
} from "./runtime-shared";

describeBlockContract({
  blockDefinitions: builtInBlockRegistry,
  nodeType: "reveal_reflect",
  actionId: "reveal-reflect",
  expectsConfiguration: true,
  expectsFrame: true,
  expectsAuthoringFrame: true,
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function revealReflectNodeJson(
  id: string,
  options: {
    readonly prompt?: string;
    readonly insight?: string;
    readonly requireReflectionBeforeReveal?: boolean;
    readonly showReset?: boolean;
  } = {},
): JSONContent {
  return {
    type: REVEAL_REFLECT_NODE,
    attrs: {
      id,
      data: emptyRevealReflectData({
        ...(options.requireReflectionBeforeReveal === undefined
          ? {}
          : { requireReflectionBeforeReveal: options.requireReflectionBeforeReveal }),
        ...(options.showReset === undefined ? {} : { showReset: options.showReset }),
      }),
    },
    content: [
      {
        type: REVEAL_REFLECT_PROMPT_NODE,
        attrs: { id: `${id.slice(0, 6)}pr0001` },
        content: revealReflectFieldContent(options.prompt ?? "Why does retrieval practice work?"),
      },
      {
        type: REVEAL_REFLECT_REVEAL_NODE,
        attrs: { id: `${id.slice(0, 6)}rv0001` },
        content: revealReflectFieldContent(
          options.insight ?? "Recalling information actively strengthens memory traces.",
        ),
      },
    ],
  };
}

function createRuntimePortHarness(artifactId: string) {
  let snapshot: LearnerActivitySnapshot = {
    snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
    artifactId,
    activities: {},
  };
  let counter = 0;

  const save = vi.fn<LearnerActivityPort["save"]>(async ({ blockId, record }) => {
    counter += 1;
    const authoritative = {
      ...record,
      updatedAt: new Date(Date.UTC(2026, 11, 27, 11, 0, 0) + counter * 1000).toISOString(),
    };
    snapshot = {
      ...snapshot,
      activities: {
        ...snapshot.activities,
        [blockId]: authoritative,
      },
    };
    return authoritative;
  });

  const port: LearnerActivityPort = {
    load: async () => structuredClone(snapshot),
    save,
  };

  return {
    port,
    save,
    getSnapshot: () => structuredClone(snapshot),
  };
}

function StartLearningEventSession() {
  const session = useLearningEventSession();
  useEffect(() => {
    session?.start();
  }, [session]);
  return null;
}

function CaptureActivityStore({
  onStore,
}: {
  onStore?: ((store: LearnerActivityStoreApi) => void) | undefined;
}) {
  const store = useScopedLearnerActivityApi();
  useEffect(() => {
    if (store && onStore) onStore(store);
  }, [onStore, store]);
  return null;
}

function renderRuntime(
  content: JSONContent,
  options: {
    readonly artifactId: string;
    readonly uiLocale?: string;
    readonly learnerActivityPort: LearnerActivityPort | null;
    readonly initialSnapshot?: LearnerActivitySnapshot;
    readonly learningEventPort?: LearningEventPort;
    readonly onStore?: (store: LearnerActivityStoreApi) => void;
  },
) {
  const fixture = createDisposableEditor({
    editable: false,
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        paragraph: false,
      }),
      ExtendedParagraph,
      createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
      RevealReflectRuntimeExtension,
    ],
    content,
  });

  const view = render(
    createElement(
      ScaffoldServicesProvider,
      {
        ports: {
          learnerActivity: options.learnerActivityPort,
          ...(options.learningEventPort ? { learningEvents: options.learningEventPort } : {}),
        },
      },
      <ScaffoldArtifactIdentityProvider {...{ artifactId: options.artifactId }}>
        {createElement(LearningEventRuntimeProvider, null, [
          createElement(StartLearningEventSession, { key: "start" }),
          createElement(
            LearnerActivityRuntimeProvider,
            {
              key: "activity",
              ...(options.initialSnapshot !== undefined
                ? { initialSnapshot: options.initialSnapshot }
                : {}),
            },
            [
              createElement(CaptureActivityStore, { key: "capture", onStore: options.onStore }),
              <UiLocaleProvider key="editor" uiLocale={options.uiLocale}>
                <EditorContent editor={fixture.editor} />
              </UiLocaleProvider>,
            ],
          ),
        ])}
      </ScaffoldArtifactIdentityProvider>,
    ),
  );

  return { fixture, view };
}

describe("RevealReflect block", () => {
  it("supports authoring edits and round-trips through save and reopen", async () => {
    const initialContent: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfed000001")],
    };

    const authorEditor = createDisposableEditor({
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
        RevealReflectAuthoringExtension,
        createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      ],
      content: initialContent,
    });
    render(createElement(EditorContent, { editor: authorEditor.editor }));

    expect(await screen.findByText("Why does retrieval practice work?")).toBeInTheDocument();
    expect(
      screen.getByText("Recalling information actively strengthens memory traces."),
    ).toBeInTheDocument();

    // Update prompt and insight content through ProseMirror transactions.
    const blockNode = authorEditor.editor.state.doc.child(0);
    const promptPos = 1;
    const promptSize = blockNode.child(0).nodeSize;
    const revealPos = promptPos + promptSize;
    const revealSize = blockNode.child(1).nodeSize;

    authorEditor.editor
      .chain()
      .insertContentAt(
        { from: revealPos + 1, to: revealPos + revealSize - 1 },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Updated model insight after editing." }],
        },
      )
      .insertContentAt(
        { from: promptPos + 1, to: promptPos + promptSize - 1 },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Updated reflection prompt after editing." }],
        },
      )
      .run();

    const savedJson = requirePresent(
      cloneCourseDocumentJSON(authorEditor.json()),
      "saved editor document",
    );
    authorEditor.destroy();
    cleanup();

    const reopenedEditor = createDisposableEditor({
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        createRuntimeBlockFrameAttributesExtension([REVEAL_REFLECT_NODE]),
        RevealReflectAuthoringExtension,
        createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      ],
      content: savedJson,
    });
    render(createElement(EditorContent, { editor: reopenedEditor.editor }));

    expect(await screen.findByText("Updated reflection prompt after editing.")).toBeInTheDocument();
    expect(screen.getByText("Updated model insight after editing.")).toBeInTheDocument();
    expect(reopenedEditor.json().content?.[0]?.attrs?.["id"]).toBe("rvrfed000001");

    reopenedEditor.destroy();
  });

  it("projects cleanly into learnerContent as an ungraded activity with zero assessment targets", () => {
    const application = createScaffoldApplication();
    const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
    });
    const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
    const doc = createScaffoldDocumentContent({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceId: "rvrfsf000001",
    });
    const surface = doc.content?.[0]?.content?.[0];
    if (!surface) throw new Error("Expected initial surface.");
    surface.content = [
      revealReflectNodeJson("rvrfpr000001", {
        requireReflectionBeforeReveal: true,
        showReset: true,
      }),
    ];

    const editor = createDisposableEditor({
      extensions: [...envState.extensions],
      content: doc,
    });
    const prepared = prepareLearnerContent(ScaffoldDocumentContentSchema.parse(editor.json()), {
      capabilities: {
        blocks: envState.composition.capabilities.blocks.registry,
        layouts: envState.composition.capabilities.layouts.registry,
        surfaces: envState.composition.capabilities.surfaces.registry,
      },
      authoringSchema: editor.editor.schema,
    });

    expect(prepared.isOk()).toBe(true);
    if (prepared.isOk()) {
      expect(prepared.value.assessmentTargets).toEqual([]);
      expect(prepared.value.assessmentGroups).toEqual([]);
      const serialized = JSON.stringify(prepared.value.learnerContent);
      expect(serialized).toContain("rvrfpr000001");
      expect(serialized).toContain("Why does retrieval practice work?");
      expect(serialized).toContain("Recalling information actively strengthens memory traces.");
    }

    editor.destroy();
  });

  it("gates reveal when requireReflectionBeforeReveal is enabled, persists, resumes on remount, and emits privacy-safe telemetry", async () => {
    const user = userEvent.setup();
    const artifactId = "reveal-reflect-artifact";
    const harness = createRuntimePortHarness(artifactId);
    const accept = vi.fn<LearningEventPort["accept"]>(async () => undefined);
    const doc: JSONContent = {
      type: "doc",
      content: [
        revealReflectNodeJson("rvrfrt000001", {
          requireReflectionBeforeReveal: true,
          showReset: true,
        }),
      ],
    };

    const firstMount = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
      learningEventPort: {
        rootActivityId: "https://lms.example.test/courses/reveal-reflect",
        accept,
      },
    });

    const toggleButton = await screen.findByRole("button", { name: /Reveal insight/i });
    const textarea = screen.getByLabelText("Your reflection");
    const panel = firstMount.view.container.querySelector<HTMLElement>(
      ".sc-course-reveal-reflect__insight",
    );

    expect(toggleButton).toHaveAttribute("aria-expanded", "false");
    expect(toggleButton).toHaveAttribute("aria-disabled", "true");
    expect(panel).toHaveAttribute("hidden");

    // Clicking gated button focuses textarea and refuses to reveal.
    await user.click(toggleButton);
    expect(document.activeElement).toBe(textarea);
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("hidden");

    // Typing a reflection unlocks reveal without spamming telemetry per keystroke.
    const reflectionText = "Self-testing forces active recall rather than passive rereading.";
    await user.type(textarea, reflectionText);
    await waitFor(() => expect(toggleButton).not.toHaveAttribute("aria-disabled"));

    // Revealing insight persists completion and emits privacy-safe telemetry (no raw prose).
    await user.click(toggleButton);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Hide insight/i })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(panel).not.toHaveAttribute("hidden");
    });

    await waitFor(() => {
      expect(harness.getSnapshot().activities["rvrfrt000001"]).toMatchObject({
        activityKind: "reveal_reflect",
        data: {
          reflection: reflectionText,
          revealed: true,
        },
        completed: true,
      });
    });

    await waitFor(() => {
      const emitted = accept.mock.calls.map(([event]) => event);
      expect(emitted.some((e) => e.verb.id === LEARNING_EVENT_VERBS.interacted.id)).toBe(true);
      expect(emitted.some((e) => e.verb.id === LEARNING_EVENT_VERBS.completed.id)).toBe(true);
    });
    const emittedEvents = accept.mock.calls.map(([event]) => event);
    const interacted = emittedEvents.find((e) => e.verb.id === LEARNING_EVENT_VERBS.interacted.id);
    const completed = emittedEvents.find((e) => e.verb.id === LEARNING_EVENT_VERBS.completed.id);
    expect(interacted).toMatchObject({
      result: {
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.learnerActivityEvent]: {
            action: "insight-revealed",
            hasReflection: true,
          },
        },
      },
    });
    expect(completed).toBeDefined();
    expect(JSON.stringify(emittedEvents)).not.toContain(reflectionText);

    // Remount resumes reflection, revealed panel, and completed state.
    firstMount.fixture.destroy();
    firstMount.view.unmount();

    const secondMount = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
    });

    expect(await screen.findByDisplayValue(reflectionText)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Hide insight/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Completed")).toBeInTheDocument();

    // Reset clears reflection & hides insight cleanly.
    await user.click(screen.getByRole("button", { name: /Reset reveal and reflect/i }));
    await waitFor(() => {
      expect(screen.getByLabelText("Your reflection")).toHaveValue("");
      expect(screen.getByRole("button", { name: /Reveal insight/i })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    });

    secondMount.fixture.destroy();
    secondMount.view.unmount();
  });

  it("preserves persistence after reordering and keeps copied instances isolated", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
    });
    const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
    const fullCapabilities = {
      blocks: envState.composition.capabilities.blocks.registry,
      layouts: envState.composition.capabilities.layouts.registry,
      surfaces: envState.composition.capabilities.surfaces.registry,
    };

    const activityResult = createActivityDocumentContent({
      authoringEnvironment,
      blockActionIds: ["reveal-reflect"],
    });
    expect(activityResult.isOk()).toBe(true);
    if (activityResult.isErr()) return;

    const flowSurfaceId = EmbeddedNodeIdSchema.parse("rvrfcp000001");
    const destinationJson = createScaffoldDocumentContent({
      mode: "page",
      surfaceId: flowSurfaceId,
    });
    const destinationSurface = destinationJson.content?.[0]?.content?.[0];
    if (!destinationSurface) throw new Error("Expected flow surface.");
    destinationSurface.content = [
      revealReflectNodeJson("rvrfor000001", {
        prompt: "Original prompt",
        insight: "Original insight",
      }),
    ];
    const assignIds = (node: JSONContent): void => {
      if (node.type !== "doc" && node.type !== "text") {
        if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
          node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
        }
      }
      for (const child of node.content ?? []) assignIds(child);
    };
    assignIds(destinationJson);
    const destinationDoc = envState.schema.nodeFromJSON(destinationJson);
    destinationDoc.check();

    // Copy the reveal_reflect activity into the same Flow surface using the canonical command.
    const tr = new Transform(destinationDoc);
    const copyResult = copyActivityIntoSlotChecked({
      tr,
      source: {
        kind: "activity-document",
        document: activityResult.value,
      },
      destination: {
        kind: "flow-surface",
        surfaceId: flowSurfaceId,
      },
      capabilities: fullCapabilities,
      identityRewrites: envState.composition.capabilities.contentIdentity.rewrites,
      layerAccess: {
        kind: "layer-capable-document",
        blockDefinitions: fullCapabilities.blocks,
        layoutDefinitions: fullCapabilities.layouts,
      },
    });
    expect(copyResult.isOk()).toBe(true);
    if (copyResult.isErr()) return;

    const copiedId = String(copyResult.value.insertedNodes[0]?.attrs?.["id"] ?? "");
    expect(copiedId).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(copiedId).not.toBe("rvrfor000001");

    const surfaceAfterCopy = serializeDocumentNode(tr.doc).content?.[0]?.content?.[0];
    const blocksAfterCopy = surfaceAfterCopy?.content ?? [];
    const originalNode = blocksAfterCopy.find((n) => n.attrs?.["id"] === "rvrfor000001");
    const copiedNode = blocksAfterCopy.find((n) => n.attrs?.["id"] === copiedId);
    expect(originalNode).toBeDefined();
    expect(copiedNode).toBeDefined();

    // Runtime mount with original before copy: learner updates ONLY original.
    const artifactId = "reorder-copy-artifact";
    const harness = createRuntimePortHarness(artifactId);
    const initialOrderDoc: JSONContent = {
      type: "doc",
      content: [
        requirePresent(originalNode, "originalNode"),
        requirePresent(copiedNode, "copiedNode"),
      ],
    };

    const mount1 = renderRuntime(initialOrderDoc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
    });

    const textareas = await screen.findAllByLabelText("Your reflection");
    const revealButtons = screen.getAllByRole("button", { name: /Reveal insight/i });
    expect(textareas).toHaveLength(2);
    expect(revealButtons).toHaveLength(2);

    await user.type(requirePresent(textareas[0], "textareas[0]"), "Original block reflection");
    await user.click(requirePresent(revealButtons[0], "revealButtons[0]"));
    await waitFor(() => {
      expect(harness.getSnapshot().activities["rvrfor000001"]?.completed).toBe(true);
    });
    // Copied instance remains untouched and unrevealed.
    expect(textareas[1]).toHaveValue("");
    expect(revealButtons[1]).toHaveAttribute("aria-expanded", "false");

    mount1.fixture.destroy();
    mount1.view.unmount();

    // Reorder: place the copied block FIRST and the original block SECOND, then remount.
    const reorderedDoc: JSONContent = {
      type: "doc",
      content: [
        requirePresent(copiedNode, "copiedNode"),
        requirePresent(originalNode, "originalNode"),
      ],
    };

    const mount2 = renderRuntime(reorderedDoc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
    });

    const reorderedTextareas = await screen.findAllByLabelText("Your reflection");
    expect(reorderedTextareas).toHaveLength(2);
    // Index 0 is now the copy (blank, unrevealed); index 1 is the original (persisted, revealed).
    expect(reorderedTextareas[0]).toHaveValue("");
    expect(reorderedTextareas[1]).toHaveValue("Original block reflection");
    const buttons = screen.getAllByRole("button", { name: /(Reveal|Hide) insight/i });
    expect(buttons[0]).toHaveAttribute("aria-expanded", "false");
    expect(buttons[1]).toHaveAttribute("aria-expanded", "true");

    mount2.fixture.destroy();
    mount2.view.unmount();
  });

  it("surfaces host persistence failures with redacted alert and preserves typed reflection without stealing focus", async () => {
    const user = userEvent.setup();
    const artifactId = "reveal-reflect-save-error";
    const failingPort: LearnerActivityPort = {
      load: async () => ({
        snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
        artifactId,
        activities: {},
      }),
      save: async () => {
        throw new Error("HTTP 500 SQLSTATE[HY000] token=secret-session-123 stale_artifact");
      },
    };
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfer000001")],
    };

    const mounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: failingPort,
      initialSnapshot: {
        snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
        artifactId,
        activities: {},
      },
    });

    const textarea = await screen.findByLabelText("Your reflection");
    textarea.focus();
    await user.type(textarea, "Draft reflection preserved locally");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not save");
    expect(alert.textContent).not.toMatch(/SQLSTATE|secret-session-123|HTTP 500|stale_artifact/i);
    expect(document.activeElement).toBe(textarea);
    expect(textarea).toHaveValue("Draft reflection preserved locally");
    expect(screen.getByRole("button", { name: "Retry save" })).toBeInTheDocument();
    expect(
      mounted.view.container.querySelector(
        '.sc-course-reveal-reflect__status[data-course-state="error"]',
      ),
    ).toHaveTextContent("Could not save");

    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("shows neutral unpersisted status when no learnerActivity port is configured", async () => {
    const user = userEvent.setup();
    let store: LearnerActivityStoreApi | null = null;
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfnp000001")],
    };

    const mounted = renderRuntime(doc, {
      artifactId: "reveal-reflect-no-port",
      learnerActivityPort: null,
      onStore: (s) => {
        store = s;
      },
    });

    const textarea = await screen.findByLabelText("Your reflection");
    const statusBadge = requirePresent(
      mounted.view.container.querySelector<HTMLElement>(".sc-course-reveal-reflect__status"),
      'mounted.view.container.querySelector<HTMLElement>( ".sc-course-reveal-reflect__status", )',
    );

    expect(statusBadge).toHaveTextContent("Ungraded reflection");
    expect(statusBadge).not.toHaveAttribute("data-course-state");

    await user.type(textarea, "Local-only draft without persistence port");

    expect(textarea).toHaveValue("Local-only draft without persistence port");
    expect(statusBadge).toHaveTextContent("Ungraded reflection");
    expect(statusBadge.textContent).not.toMatch(/saved/i);
    expect(statusBadge).not.toHaveAttribute("data-course-state");
    expect(statusBadge).toHaveAttribute("data-persistence-phase", "unpersisted");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
    expect(retryRevealReflectSave(store, "rvrfnp000001")).toBe(false);

    // Local reveal still functions without claiming persistence or error.
    await user.click(screen.getByRole("button", { name: /Reveal insight/i }));
    expect(screen.getByRole("button", { name: /Hide insight/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();

    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("shows pending Saving… while host persistence is in flight and Reflection saved only once confirmed", async () => {
    const artifactId = "reveal-reflect-pending";
    const pendingResolvers: Array<(record: LearnerActivityRecord) => void> = [];
    const save = vi.fn<LearnerActivityPort["save"]>(
      () =>
        new Promise<LearnerActivityRecord>((resolve) => {
          pendingResolvers.push(resolve);
        }),
    );
    const port: LearnerActivityPort = {
      load: async () => null,
      save,
    };
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfpd000001")],
    };

    const mounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: port,
      initialSnapshot: {
        snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
        artifactId,
        activities: {},
      },
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect(screen.queryByText("Reflection saved")).toBeNull();

    // Confirm initial ensureActivity save.
    act(() => {
      requirePresent(
        pendingResolvers.shift(),
        "pendingResolvers.shift()",
      )({
        activityKind: "reveal_reflect",
        data: { reflection: "", revealed: false },
        completed: false,
        updatedAt: "2026-12-27T12:00:00Z",
      });
    });

    await waitFor(() => expect(screen.getByText("Ungraded reflection")).toBeInTheDocument());

    // Edit reflection -> must show Saving…, NOT Reflection saved, until host confirms.
    const textarea = screen.getByLabelText("Your reflection");
    fireEvent.change(textarea, { target: { value: "Pending reflection text" } });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect(screen.queryByText("Reflection saved")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => {
      requirePresent(
        pendingResolvers.shift(),
        "pendingResolvers.shift()",
      )({
        activityKind: "reveal_reflect",
        data: { reflection: "Pending reflection text", revealed: false },
        completed: false,
        updatedAt: "2026-12-27T12:00:01Z",
      });
    });

    await waitFor(() => expect(screen.getByText("Reflection saved")).toBeInTheDocument());
    expect(screen.queryByText("Saving…")).toBeNull();

    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("retries latest live progress after subsequent edits, deduplicates double retry, ignores stale retries, and prevents overwrites", async () => {
    const user = userEvent.setup();
    const artifactId = "reveal-reflect-retry-latest";
    let store: LearnerActivityStoreApi | null = null;
    let shouldFail = false;
    let holdNextSave = false;
    const heldSave: { resolve?: (record: LearnerActivityRecord) => void } = {};
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("DB error secret=xyz");
      if (holdNextSave) {
        holdNextSave = false;
        return new Promise<LearnerActivityRecord>((resolve) => {
          heldSave.resolve = resolve;
        });
      }
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });
    const port: LearnerActivityPort = {
      load: async () => null,
      save,
    };
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfrt000002")],
    };

    const mounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: port,
      initialSnapshot: {
        snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
        artifactId,
        activities: {},
      },
      onStore: (s) => {
        store = s;
      },
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    // Generation 2 fails on first draft.
    shouldFail = true;
    const textarea = screen.getByLabelText("Your reflection");
    fireEvent.change(textarea, { target: { value: "First failed draft" } });
    await screen.findByRole("alert");
    expect(save).toHaveBeenCalledTimes(2);

    // Subsequent edit + reveal (generations 3 and 4) also fail; latest live progress must be retried.
    fireEvent.change(textarea, { target: { value: "Revised latest draft" } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    await user.click(screen.getByRole("button", { name: /Reveal insight/i }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(store?.getState().saves["rvrfrt000002"]?.status).toBe("error"));

    // Synchronous double retry must issue ONLY ONE save carrying the latest live progress.
    shouldFail = false;
    holdNextSave = true;
    let firstRetry = false;
    let secondRetry = false;
    act(() => {
      firstRetry = retryRevealReflectSave(store, "rvrfrt000002");
      secondRetry = retryRevealReflectSave(store, "rvrfrt000002");
    });
    expect(firstRetry).toBe(true);
    expect(secondRetry).toBe(false);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(5));
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
    expect(save).toHaveBeenLastCalledWith({
      artifactId,
      blockId: "rvrfrt000002",
      record: {
        activityKind: "reveal_reflect",
        data: {
          reflection: "Revised latest draft",
          revealed: true,
        },
        completed: true,
      },
    });

    // While retry (gen 5) is in flight, learner edits again (gen 6): gen 5 resolving must NOT overwrite gen 6.
    fireEvent.change(textarea, { target: { value: "Even newer draft during retry" } });
    expect(textarea).toHaveValue("Even newer draft during retry");
    // Stale retry while gen 6 is pending must be a no-op.
    expect(retryRevealReflectSave(store, "rvrfrt000002")).toBe(false);

    act(() => {
      requirePresent(
        heldSave.resolve,
        "held save resolver",
      )({
        activityKind: "reveal_reflect",
        data: { reflection: "Revised latest draft", revealed: true },
        completed: true,
        updatedAt: "2026-12-27T12:00:05Z",
      });
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(6));
    await waitFor(() => expect(screen.getByText("Completed")).toBeInTheDocument());
    expect(textarea).toHaveValue("Even newer draft during retry");
    expect(screen.queryByRole("alert")).toBeNull();

    // Calling retry after recovery (idle) must be a no-op.
    expect(retryRevealReflectSave(store, "rvrfrt000002")).toBe(false);
    expect(save).toHaveBeenCalledTimes(6);

    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("supports keyboard retry with accessible recovery and focus restoration on success and repeat failure", async () => {
    const user = userEvent.setup();
    const artifactId = "reveal-reflect-kb-retry";
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("Temporary network error");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfkb000001")],
    };

    const mounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: { load: async () => null, save },
      initialSnapshot: {
        snapshotVersion: SCAFFOLD_LEARNER_ACTIVITY_SNAPSHOT_VERSION,
        artifactId,
        activities: {},
      },
    });

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    shouldFail = true;
    const textarea = screen.getByLabelText("Your reflection");
    fireEvent.change(textarea, { target: { value: "Keyboard recovery draft" } });

    await screen.findByRole("alert");
    const retryButton = screen.getByRole("button", { name: "Retry save" });
    retryButton.focus();
    expect(document.activeElement).toBe(retryButton);

    // First keyboard retry fails again: alert remains and focus returns to Retry save rather than dropping to body.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    const retryAfterSecondFailure = await screen.findByRole("button", { name: "Retry save" });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(document.activeElement).toBe(retryAfterSecondFailure);

    // Second keyboard retry succeeds via Space: alert clears, recovery announced, focus returns cleanly into block.
    shouldFail = false;
    await user.keyboard(" ");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() => expect(screen.getByText("Reflection saved")).toBeInTheDocument());
    expect(screen.getByText("Changes saved.")).toBeInTheDocument();
    expect(document.activeElement).toBe(textarea);

    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("formats reflection counts without changing mixed-language text or the activity ID", async () => {
    const artifactId = "reflection-localised";
    const harness = createRuntimePortHarness(artifactId);
    const mounted = renderRuntime(
      { type: "doc", content: [revealReflectNodeJson("rvrfuc000001")] },
      {
        artifactId,
        learnerActivityPort: harness.port,
        initialSnapshot: harness.getSnapshot(),
        uiLocale: "de-DE",
      },
    );
    const textarea = await screen.findByLabelText("Your reflection");
    const text = "Aب😀".repeat(400);
    fireEvent.change(textarea, { target: { value: text } });
    expect(await screen.findByText("1.200 / 4.000")).toBeInTheDocument();
    await waitFor(() =>
      expect(harness.getSnapshot().activities["rvrfuc000001"]?.data["reflection"]).toBe(text),
    );
    mounted.fixture.destroy();
    mounted.view.unmount();
  });

  it("counts and clamps reflections by Unicode code points without splitting astral characters", async () => {
    expect(countUnicodeCodePoints("")).toBe(0);
    expect(countUnicodeCodePoints("café")).toBe(4);
    expect(countUnicodeCodePoints("😀🚀🎉")).toBe(3);

    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

    // 3,999 ASCII + 1 astral emoji = 4,000 Unicode code points (4,001 UTF-16 code units).
    const exactBoundaryWithEmoji = `${"a".repeat(3999)}😀`;
    expect(exactBoundaryWithEmoji.length).toBe(4001);
    expect(countUnicodeCodePoints(exactBoundaryWithEmoji)).toBe(
      REVEAL_REFLECT_MAX_REFLECTION_LENGTH,
    );
    expect(clampUnicodeCodePoints(exactBoundaryWithEmoji)).toBe(exactBoundaryWithEmoji);
    expect(loneSurrogate.test(clampUnicodeCodePoints(exactBoundaryWithEmoji))).toBe(false);

    // 3,999 ASCII + 1 astral emoji + extra char = 4,001 code points -> keeps full emoji intact.
    const overflowAfterEmoji = `${"a".repeat(3999)}😀z`;
    const clampedAfterEmoji = clampUnicodeCodePoints(overflowAfterEmoji);
    expect(clampedAfterEmoji).toBe(exactBoundaryWithEmoji);
    expect(countUnicodeCodePoints(clampedAfterEmoji)).toBe(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    expect(loneSurrogate.test(clampedAfterEmoji)).toBe(false);

    // 4,000 ASCII + 1 astral emoji -> drops the whole emoji rather than leaving an orphan high surrogate.
    const emojiAt4001 = `${"a".repeat(4000)}😀`;
    const clampedBeforeEmoji = clampUnicodeCodePoints(emojiAt4001);
    expect(clampedBeforeEmoji).toBe("a".repeat(4000));
    expect(countUnicodeCodePoints(clampedBeforeEmoji)).toBe(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    expect(loneSurrogate.test(clampedBeforeEmoji)).toBe(false);

    // 4,001 emojis -> clamps to 4,000 intact emojis (8,000 UTF-16 code units, zero broken surrogates).
    const overMaxEmojis = "😀".repeat(4001);
    const clampedEmojis = clampUnicodeCodePoints(overMaxEmojis);
    expect(countUnicodeCodePoints(clampedEmojis)).toBe(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    expect(clampedEmojis).toBe("😀".repeat(4000));
    expect(loneSurrogate.test(clampedEmojis)).toBe(false);

    // Fallback parsing in readRevealReflectActivityData also preserves astral characters at 4,000 code points.
    const parsedFallback = readRevealReflectActivityData({
      reflection: overflowAfterEmoji,
      revealed: true,
    });
    expect(parsedFallback.reflection).toBe(exactBoundaryWithEmoji);
    expect(parsedFallback.revealed).toBe(true);
    expect(loneSurrogate.test(parsedFallback.reflection)).toBe(false);

    // Runtime textarea removes UTF-16 maxLength and displays Unicode code point counts for emoji prose.
    const artifactId = "reveal-reflect-unicode";
    const harness = createRuntimePortHarness(artifactId);
    const doc: JSONContent = {
      type: "doc",
      content: [revealReflectNodeJson("rvrfuc000001")],
    };
    const mounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
    });

    const textarea = await screen.findByLabelText("Your reflection");
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error("Expected reflection textarea");
    expect(textarea).not.toHaveAttribute("maxlength");

    // 3,999 ASCII + 1 astral emoji = 4,000 code points (4,001 UTF-16 code units) saves intact with no silent truncation.
    fireEvent.change(textarea, { target: { value: exactBoundaryWithEmoji } });
    await waitFor(() => expect(screen.getByText("4,000 / 4,000")).toBeInTheDocument());
    await waitFor(() =>
      expect(harness.getSnapshot().activities["rvrfuc000001"]?.data["reflection"]).toBe(
        exactBoundaryWithEmoji,
      ),
    );
    expect(textarea).toHaveValue(exactBoundaryWithEmoji);
    expect(loneSurrogate.test(textarea.value)).toBe(false);

    // 4,000 astral emojis = 4,000 code points (8,000 UTF-16 code units) saves intact and hydrates cleanly on remount.
    const fourThousandEmojis = "😀".repeat(REVEAL_REFLECT_MAX_REFLECTION_LENGTH);
    fireEvent.change(textarea, { target: { value: fourThousandEmojis } });
    await waitFor(() => expect(screen.getByText("4,000 / 4,000")).toBeInTheDocument());
    await waitFor(() =>
      expect(harness.getSnapshot().activities["rvrfuc000001"]?.data["reflection"]).toBe(
        fourThousandEmojis,
      ),
    );
    expect(textarea).toHaveValue(fourThousandEmojis);
    expect(loneSurrogate.test(textarea.value)).toBe(false);

    mounted.fixture.destroy();
    mounted.view.unmount();

    // Remount and confirm 4,000 emojis hydrate through the real store without truncation.
    const remounted = renderRuntime(doc, {
      artifactId,
      learnerActivityPort: harness.port,
      initialSnapshot: harness.getSnapshot(),
    });
    const resumedTextarea = await screen.findByLabelText("Your reflection");
    expect(resumedTextarea).toHaveValue(fourThousandEmojis);
    expect(screen.getByText("4,000 / 4,000")).toBeInTheDocument();

    remounted.fixture.destroy();
    remounted.view.unmount();
  });

  it("resolves persistence view states accurately across no-port, hydrated, pending, saved, and error modes", () => {
    // Hydrated with port and updatedAt is confirmed persisted.
    expect(
      resolveRevealReflectPersistenceView({
        hasPort: true,
        hasRecord: true,
        persistence: { status: "unavailable", generation: 0, error: null },
        updatedAt: "2026-12-27T12:00:00Z",
        hasReflection: true,
        completed: false,
      }),
    ).toMatchObject({
      phase: "saved",
      statusLabel: "Reflection saved",
      isConfirmedPersisted: true,
      showErrorAlert: false,
      canRetry: false,
    });

    // Without a port, even a non-empty reflection never claims saved.
    expect(
      resolveRevealReflectPersistenceView({
        hasPort: false,
        hasRecord: true,
        persistence: { status: "unavailable", generation: 1, error: null },
        updatedAt: null,
        hasReflection: true,
        completed: false,
      }),
    ).toMatchObject({
      phase: "unpersisted",
      statusLabel: "Ungraded reflection",
      statusCourseState: undefined,
      isConfirmedPersisted: false,
      showErrorAlert: false,
      canRetry: false,
    });

    // Pending always shows Saving… even when completed.
    expect(
      resolveRevealReflectPersistenceView({
        hasPort: true,
        hasRecord: true,
        persistence: { status: "pending", generation: 2, error: null },
        updatedAt: "2026-12-27T12:00:00Z",
        hasReflection: true,
        completed: true,
      }),
    ).toMatchObject({
      phase: "pending",
      statusLabel: "Saving…",
      isConfirmedPersisted: false,
      showErrorAlert: false,
      canRetry: false,
    });

    // Error shows Could not save with alert and retry enabled.
    expect(
      resolveRevealReflectPersistenceView({
        hasPort: true,
        hasRecord: true,
        persistence: { status: "error", generation: 2, error: "raw secret error" },
        updatedAt: null,
        hasReflection: true,
        completed: true,
      }),
    ).toMatchObject({
      phase: "error",
      statusLabel: "Could not save",
      statusCourseState: "error",
      isConfirmedPersisted: false,
      showErrorAlert: true,
      canRetry: true,
    });
  });

  it("toggles actual Reveal & Reflect settings switches and round-trips through save, reopen, and runtime", async () => {
    const user = userEvent.setup();
    const application = createScaffoldApplication();
    const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
    });
    const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
    const initialDoc = createScaffoldDocumentContent({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceId: "rvrfstsf0001",
    });
    const initialSurface = initialDoc.content?.[0]?.content?.[0];
    if (!initialSurface) throw new Error("Expected initial surface.");
    initialSurface.content = [
      revealReflectNodeJson("rvrfst000001", {
        requireReflectionBeforeReveal: false,
        showReset: true,
      }),
    ];

    const findRevealReflectPos = (doc: {
      descendants: (
        cb: (
          node: { type: { name: string }; attrs: Record<string, unknown> },
          pos: number,
        ) => boolean,
      ) => void;
    }): number => {
      let found = -1;
      doc.descendants((node, pos) => {
        if (node.type.name === REVEAL_REFLECT_NODE && node.attrs["id"] === "rvrfst000001") {
          found = pos;
          return false;
        }
        return true;
      });
      if (found < 0) throw new Error("Expected reveal_reflect node in document.");
      return found;
    };

    const authorEditor = createDisposableEditor({
      extensions: [...envState.extensions],
      content: initialDoc,
    });

    render(
      createElement("div", null, [
        createElement(EditorContent, { key: "editor", editor: authorEditor.editor }),
        createElement(ConfigurationSettingsSheet, {
          key: "sheet",
          editor: authorEditor.editor,
          entry: requirePresent(
            revealReflectBlockDefinition.settingsSheet,
            "revealReflectBlockDefinition.settingsSheet",
          ),
          nodeType: REVEAL_REFLECT_NODE,
          pos: findRevealReflectPos(authorEditor.editor.state.doc),
          targetId: "rvrfst000001",
          open: true,
          onOpenChange: () => undefined,
        }),
      ]),
    );

    const requireSwitch = await screen.findByRole("switch", {
      name: "Require reflection before reveal",
    });
    const showResetSwitch = screen.getByRole("switch", { name: "Show reset" });

    expect(requireSwitch).toHaveAttribute("aria-checked", "false");
    expect(showResetSwitch).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Ungraded reflection")).toBeInTheDocument();

    await user.click(requireSwitch);
    await user.click(showResetSwitch);

    await waitFor(() => {
      expect(requireSwitch).toHaveAttribute("aria-checked", "true");
      expect(showResetSwitch).toHaveAttribute("aria-checked", "false");
    });

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByText("Reflection required before reveal")).toBeInTheDocument();
    });

    const savedJson = requirePresent(
      cloneCourseDocumentJSON(authorEditor.json()),
      "saved editor document",
    );
    const savedBlock = savedJson.content?.[0]?.content?.[0]?.content?.[0];
    expect(savedBlock?.attrs?.["data"]).toEqual({
      type: "reveal_reflect",
      requireReflectionBeforeReveal: true,
      showReset: false,
    });

    authorEditor.destroy();
    cleanup();

    // Reopen saved document in authoring and verify settings sheet reflects persisted toggle values.
    const reopenedEditor = createDisposableEditor({
      extensions: [...envState.extensions],
      content: savedJson,
    });

    render(
      createElement("div", null, [
        createElement(EditorContent, { key: "editor", editor: reopenedEditor.editor }),
        createElement(ConfigurationSettingsSheet, {
          key: "sheet",
          editor: reopenedEditor.editor,
          entry: requirePresent(
            revealReflectBlockDefinition.settingsSheet,
            "revealReflectBlockDefinition.settingsSheet",
          ),
          nodeType: REVEAL_REFLECT_NODE,
          pos: findRevealReflectPos(reopenedEditor.editor.state.doc),
          targetId: "rvrfst000001",
          open: true,
          onOpenChange: () => undefined,
        }),
      ]),
    );

    expect(await screen.findByText("Reflection required before reveal")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Require reflection before reveal" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Show reset" })).toHaveAttribute(
      "aria-checked",
      "false",
    );

    reopenedEditor.destroy();
    cleanup();

    // Mount the saved block in runtime: reveal must be gated and Reset must stay hidden after progress.
    const harness = createRuntimePortHarness("reveal-reflect-settings-runtime");
    const runtime = renderRuntime(
      {
        type: "doc",
        content: [requirePresent(savedBlock, "savedBlock")],
      },
      {
        artifactId: "reveal-reflect-settings-runtime",
        learnerActivityPort: harness.port,
        initialSnapshot: harness.getSnapshot(),
      },
    );

    const toggle = await screen.findByRole("button", { name: /Reveal insight/i });
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    const textarea = screen.getByLabelText("Your reflection");
    await user.type(textarea, "Reflection after toggling settings");
    await waitFor(() => expect(toggle).not.toHaveAttribute("aria-disabled"));
    await user.click(toggle);
    await waitFor(() => expect(screen.getByText("Completed")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Reset reveal and reflect/i })).toBeNull();

    runtime.fixture.destroy();
    runtime.view.unmount();
  });
});
