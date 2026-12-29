// @vitest-environment happy-dom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  createInteractionChromeSlot,
  createInteractionOwnerSnapshot,
  InteractionChromeSlotReason,
  InteractionTargetKind,
  type InteractionTargetRef,
} from "@/editor/interactions/targets/model/interaction-owner-state";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import {
  createInteractionStore,
  type InteractionStore,
} from "@/editor/interactions/targets/facade/interaction-store";
import { createTestNodeIdentityExtension } from "@/editor/testing/node-identity";
import { defineConfiguration } from "@/editor/configuration/definition";
import { audioBlockDefinition } from "@/editor/blocks/media/audio-block-definition";
import { AudioBlockNode } from "@/editor/blocks/media/audio-block-node";
import { defineBlock } from "@/editor/blocks/block-definition";
import { createBlockRegistry } from "@/editor/blocks/block-registry";
import { builtInSurfaceAuthoringChromeResolver } from "@/editor/surfaces/authoring/surface-authoring-views";

import { InteractionSettingsSheetHost } from "./InteractionSettingsSheetHost";

const HOST_BLOCK = "v2_settings_host_block";

const TestHostBlockNode = Node.create({
  name: HOST_BLOCK,
  group: "block",
  atom: true,

  addAttributes() {
    return {
      id: { default: null },
      settings: { default: {} },
    };
  },

  parseHTML() {
    return [{ tag: `div[data-${HOST_BLOCK.replaceAll("_", "-")}]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, [`data-${HOST_BLOCK.replaceAll("_", "-")}`]: "" }];
  },
});

const TestLayoutNode = Node.create({
  name: "layout",
  group: "block",
  content: "section+",
  addAttributes() {
    return {
      id: { default: null },
      variant: { default: null },
      options: { default: {} },
    };
  },
  parseHTML() {
    return [{ tag: "section[data-test-layout]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["section", { ...HTMLAttributes, "data-test-layout": "" }, 0];
  },
});

const TestSectionNode = Node.create({
  name: "section",
  content: "block+",
  addAttributes() {
    return { id: { default: null } };
  },
  parseHTML() {
    return [{ tag: "section[data-test-section]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["section", { ...HTMLAttributes, "data-test-section": "" }, 0];
  },
});

const hostBlockDefinition = defineBlock({
  nodeType: HOST_BLOCK,
  title: "Settings sheet host block",
  configuration: defineConfiguration({
    attr: "settings",
    schema: z.object({ label: z.string().default("") }),
    sheet: {
      title: "Host block settings",
      sections: [{ id: "general", title: "General" }],
    },
    controls: [
      {
        kind: "text",
        name: "label",
        label: "Label",
        placement: { sheet: { section: "general" } },
      },
    ],
  }),
});

const testBlockRegistry = createBlockRegistry([hostBlockDefinition, audioBlockDefinition]);
const coreCapabilities = createScaffoldApplication().capabilities;

const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  while (editors.length > 0) editors.pop()?.destroy();
});

function makeEditor() {
  const editor = new Editor({
    extensions: [
      createScaffoldCapabilitiesStorageExtension(coreCapabilities),
      StarterKit.configure({ undoRedo: false }),
      TestHostBlockNode,
    ],
    content: {
      type: "doc",
      content: [
        { type: HOST_BLOCK, attrs: { id: "block-a", settings: { label: "Alpha" } } },
        { type: "paragraph" },
        { type: HOST_BLOCK, attrs: { id: "block-b", settings: { label: "Beta" } } },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function makeLayoutEditor() {
  const editor = new Editor({
    extensions: [
      createScaffoldCapabilitiesStorageExtension(coreCapabilities),
      StarterKit.configure({ undoRedo: false }),
      TestLayoutNode,
      TestSectionNode,
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "layout",
          attrs: {
            id: "layout-tabs",
            variant: "tabs",
            options: {
              variant: "default",
              label: "Tabs",
            },
          },
          content: [
            {
              type: "section",
              attrs: { id: "section-step" },
              content: [{ type: "paragraph" }],
            },
          ],
        },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function findBlockRef(editor: Editor, id = "block-a"): InteractionTargetRef {
  let pos = -1;
  editor.state.doc.descendants((node, nodePos) => {
    if (pos >= 0) return false;
    if (node.type.name === HOST_BLOCK && node.attrs["id"] === id) {
      pos = nodePos;
      return false;
    }
    return true;
  });
  if (pos < 0) throw new Error(`fixture block ${id} not found`);
  return { id, kind: InteractionTargetKind.Block, pos };
}

function settingsSnapshot(target: InteractionTargetRef, visible = true) {
  return createInteractionOwnerSnapshot({
    settingsOwner: target,
    chromeSlots: {
      settingsSheet: createInteractionChromeSlot({
        reason: visible
          ? InteractionChromeSlotReason.Allowed
          : InteractionChromeSlotReason.MissingTarget,
        target: visible ? target : null,
        visible,
      }),
    },
  });
}

function renderHost(editor: Editor, store: InteractionStore) {
  return render(
    <InteractionProvider store={store}>
      <InteractionSettingsSheetHost
        blockDefinitions={testBlockRegistry}
        editor={editor}
        surfaceAuthoringChrome={builtInSurfaceAuthoringChromeResolver}
      />
    </InteractionProvider>,
  );
}

describe("InteractionSettingsSheetHost", () => {
  it("opens the sheet for a block settings owner", async () => {
    const editor = makeEditor();
    const store = createInteractionStore({
      snapshot: settingsSnapshot(findBlockRef(editor)),
    });

    renderHost(editor, store);

    expect(await screen.findByText("Host block settings")).toBeInTheDocument();
  });

  it("describes how to provide adjacent text in standalone Audio settings", async () => {
    const id = "standalone-audio";
    const editor = new Editor({
      extensions: [
        createScaffoldCapabilitiesStorageExtension(coreCapabilities),
        StarterKit.configure({ undoRedo: false }),
        AudioBlockNode,
        createTestNodeIdentityExtension(),
      ],
      content: {
        type: "doc",
        content: [
          {
            type: "audio_block",
            attrs: { id, data: { mode: "external", src: "https://example.com/audio.mp3" } },
          },
        ],
      },
    });
    editors.push(editor);
    const store = createInteractionStore({
      snapshot: settingsSnapshot({ id, kind: InteractionTargetKind.Block, pos: 0 }),
    });
    renderHost(editor, store);

    expect(await screen.findByText("Audio settings")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Accessibility" })).toHaveAccessibleDescription(
      /add a labelled transcript or equivalent text next to the Audio block in reading order/i,
    );
  });

  it("renders and saves built-in layout settings through the interaction owner", async () => {
    const editor = makeLayoutEditor();
    const layoutTarget: InteractionTargetRef = {
      id: "layout-tabs",
      kind: InteractionTargetKind.Layout,
      pos: 0,
    };
    const store = createInteractionStore({
      snapshot: settingsSnapshot(layoutTarget),
    });

    renderHost(editor, store);

    expect(await screen.findByText("Tabs settings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByRole("combobox", { name: "Style" }));
    await userEvent.click(screen.getByRole("option", { name: "Pills" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(editor.state.doc.nodeAt(0)?.attrs["options"]).toEqual({
      variant: "pills",
      label: "Tabs",
    });
  });

  it("renders nothing when the settings sheet slot is hidden", () => {
    const editor = makeEditor();
    const dismissInteraction = vi.fn(() => true);
    const store = createInteractionStore({
      commandPorts: { dismissInteraction },
      snapshot: settingsSnapshot(findBlockRef(editor), false),
    });

    renderHost(editor, store);

    expect(screen.queryByText("Host block settings")).toBeNull();
    expect(dismissInteraction).not.toHaveBeenCalled();
  });

  it("renders nothing and dismisses when the settings target is stale", async () => {
    const editor = makeEditor();
    const dismissInteraction = vi.fn(() => true);
    const staleTarget: InteractionTargetRef = {
      id: "deleted-block",
      kind: InteractionTargetKind.Block,
    };
    const store = createInteractionStore({
      commandPorts: { dismissInteraction },
      snapshot: settingsSnapshot(staleTarget),
    });

    renderHost(editor, store);

    expect(screen.queryByText("Host block settings")).toBeNull();
    await waitFor(() => expect(dismissInteraction).toHaveBeenCalled());
  });

  it("renders nothing and dismisses for an unsupported structural target", async () => {
    const editor = makeEditor();
    const dismissInteraction = vi.fn(() => true);
    const gridTarget: InteractionTargetRef = {
      id: "grid-a",
      kind: InteractionTargetKind.Grid,
    };
    const store = createInteractionStore({
      commandPorts: { dismissInteraction },
      snapshot: settingsSnapshot(gridTarget),
    });

    renderHost(editor, store);

    expect(screen.queryByText("Host block settings")).toBeNull();
    await waitFor(() => expect(dismissInteraction).toHaveBeenCalled());
  });

  it("dismisses the interaction when the sheet is closed", async () => {
    const editor = makeEditor();
    const dismissInteraction = vi.fn(() => true);
    const store = createInteractionStore({
      commandPorts: { dismissInteraction },
      snapshot: settingsSnapshot(findBlockRef(editor)),
    });

    renderHost(editor, store);
    await screen.findByText("Host block settings");

    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));

    expect(dismissInteraction).toHaveBeenCalled();
  });

  it("reopens against the live snapshot when the owner changes", async () => {
    const editor = makeEditor();
    const store = createInteractionStore({
      snapshot: settingsSnapshot(findBlockRef(editor)),
    });

    renderHost(editor, store);
    await screen.findByText("Host block settings");

    store.getState().publishSnapshot(createInteractionOwnerSnapshot());

    await waitFor(() => expect(screen.queryByText("Host block settings")).toBeNull());
  });

  it("does not let the previous sheet dismiss a replacement settings owner", async () => {
    const editor = makeEditor();
    const dismissInteraction = vi.fn(() => true);
    const store = createInteractionStore({
      commandPorts: { dismissInteraction },
      snapshot: settingsSnapshot(findBlockRef(editor, "block-a")),
    });

    renderHost(editor, store);
    expect(((await screen.findByLabelText("Label")) as HTMLInputElement).value).toBe("Alpha");

    const previousSheet = screen.getByRole("dialog", { name: "Host block settings" });
    const onUnmountAutoFocus = vi.fn();
    previousSheet.addEventListener("focusScope.autoFocusOnUnmount", onUnmountAutoFocus);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => {
        store.getState().publishSnapshot(settingsSnapshot(findBlockRef(editor, "block-b")));
      });
      // Radix defers focus-scope teardown, which can queue the previous sheet's dismiss.
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
    } finally {
      vi.useRealTimers();
    }

    expect((screen.getByLabelText("Label") as HTMLInputElement).value).toBe("Beta");
    expect(previousSheet).not.toBeInTheDocument();
    expect(onUnmountAutoFocus).toHaveBeenCalled();

    expect(dismissInteraction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Host block settings" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(dismissInteraction).toHaveBeenCalled());
  });
});
