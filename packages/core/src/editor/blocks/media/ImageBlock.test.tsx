// @vitest-environment happy-dom

import { Editor } from "@tiptap/core";
import UniqueID from "@tiptap/extension-unique-id";
import StarterKit from "@tiptap/starter-kit";
import { Plugin } from "@tiptap/pm/state";
import { EditorContent } from "@tiptap/react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, useState } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldCapabilitiesStorageExtension } from "@/composition/extensions/scaffold-capabilities-storage";
import { authoringInteractionRootAttributes } from "@/editor/interactions/dom/authoring-root";
import { AuthoringOverlayBoundary } from "@/editor/interactions/floating/AuthoringOverlayBoundary";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { InteractionSettingsSheetHost } from "@/editor/shell/settings/sheets/InteractionSettingsSheetHost";
import { builtInSurfaceAuthoringChromeResolver } from "@/editor/surfaces/authoring/surface-authoring-views";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { createRuntimeBlockFrameAttributesExtension } from "@/editor/frame/model/frame-attributes-extension";
import { createScaffoldInteractionOwnerExtension } from "@/editor/interactions/targets/prosemirror/interaction-owner-extension";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { describeBlockContract } from "@/editor/testing";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";

import { ImageBlockAuthoringExtension } from "./image-block-authoring-extension";
import "./image-block-definition";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  cleanup();
});

describeBlockContract({
  blockDefinitions: builtInBlockRegistry,
  nodeType: "image_block",
  actionId: "image",
  expectsConfiguration: true,
  expectsFrame: true,
  expectsAuthoringFrame: true,
});

describe("ImageBlock file picker focus", () => {
  it.each([
    { data: null, label: "Add image" },
    {
      data: {
        mode: "external" as const,
        src: "https://example.com/image.png",
        alt: "Example image",
      },
      label: "Replace image",
    },
  ])("returns focus to the $label trigger when its picker closes", async ({ data, label }) => {
    const user = userEvent.setup();
    editor = createImageBlockTestEditor();
    editor.commands.setContent({
      type: "doc",
      content: [{ type: "image_block", attrs: { id: "image-1", data } }],
    });

    render(
      <AppThemeProvider appearance="light">
        {createElement(EditorContent, { editor })}
      </AppThemeProvider>,
    );

    const trigger = await screen.findByRole("button", { name: label });
    editor.view.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: label });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: label })).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });
});

const imageSource = { mode: "external", src: "https://example.com/image.png" } as const;
const replacementSource = { mode: "external", src: "https://example.com/new.png" } as const;
const decorativeChoice = "Decorative or already described nearby";
const coreCapabilities = createScaffoldApplication().capabilities;

function mountImageSettings(alt?: string) {
  const current = createImageBlockTestEditor({
    ...imageSource,
    ...(alt === undefined ? {} : { alt }),
  });
  editor = current;
  render(<ImageSettingsHarness editor={current} />);
  return {
    current,
    data: () => current.getJSON().content?.[0]?.attrs?.["data"],
  };
}

function ImageSettingsHarness({ editor }: { editor: Editor }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return (
    <AppThemeProvider appearance="light">
      <InteractionProvider store={getInteractionFacadeStoreForEditor(editor)}>
        <div ref={setRoot} {...authoringInteractionRootAttributes()}>
          <AuthoringOverlayBoundary ownerRoot={root}>
            <EditorContent editor={editor} />
            <InteractionSettingsSheetHost
              blockDefinitions={builtInBlockRegistry}
              editor={editor}
              surfaceAuthoringChrome={builtInSurfaceAuthoringChromeResolver}
            />
          </AuthoringOverlayBoundary>
        </div>
      </InteractionProvider>
    </AppThemeProvider>
  );
}

async function openImageSettings(user: ReturnType<typeof userEvent.setup>, name: string) {
  const trigger = await screen.findByRole("button", { name });
  trigger.focus();
  await user.keyboard("{Enter}");
  const sheet = await screen.findByRole("dialog", { name: "Image settings" });
  await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
  return { trigger, sheet, fields: within(sheet) };
}

describe("Image block accessibility settings", () => {
  it("reaches Alt text by keyboard and restores focus after a checked save, undo and redo", async () => {
    const user = userEvent.setup();
    const { current, data } = mountImageSettings();
    const { trigger, fields } = await openImageSettings(user, "Review image alt text");
    const alt = fields.getByRole("textbox", { name: "Alt text" });
    for (let tab = 0; tab < 5 && document.activeElement !== alt; tab++) await user.tab();
    expect(alt).toHaveFocus();
    await user.keyboard("Campus entrance");
    const save = fields.getByRole("button", { name: "Save" });
    for (let tab = 0; tab < 5 && document.activeElement !== save; tab++) await user.tab();
    expect(save).toHaveFocus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAccessibleName("Edit image alt text");
    expect(data()).toEqual({ ...imageSource, alt: "Campus entrance" });
    act(() => {
      current.commands.undo();
    });
    expect(data()).toEqual(imageSource);
    expect(trigger).toHaveAccessibleName("Review image alt text");
    act(() => {
      current.commands.redo();
    });
    expect(data()).toEqual({ ...imageSource, alt: "Campus entrance" });
  });

  it("keeps a filtered settings draft editable and saves it on retry", async () => {
    const user = userEvent.setup();
    const { current, data } = mountImageSettings("Original description");
    let refuseWrite = true;
    current.registerPlugin(
      new Plugin({
        filterTransaction: (tr) => !refuseWrite || !tr.docChanged,
      }),
    );
    const { trigger, sheet, fields } = await openImageSettings(user, "Edit image alt text");
    const alt = fields.getByRole("textbox", { name: "Alt text" });
    await user.clear(alt);
    await user.type(alt, "Updated description");
    const save = fields.getByRole("button", { name: "Save" });
    await user.click(save);

    expect(await fields.findByRole("alert")).toHaveTextContent(
      "The editor rejected this change. Try saving again.",
    );
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(alt).toHaveValue("Updated description");
    expect(data()).toEqual({ ...imageSource, alt: "Original description" });

    refuseWrite = false;
    const frame = {
      align: "center",
      aspectRatio: null,
      heightPx: null,
      widthMode: "percent",
      widthPercent: 75,
    };
    act(() => {
      current.view.dispatch(current.state.tr.setNodeAttribute(0, "frame", frame));
    });
    await user.type(alt, " with context");
    await user.click(save);
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(data()).toEqual({ ...imageSource, alt: "Updated description with context" });
    expect(current.state.doc.firstChild?.attrs).toMatchObject({ id: "image-1", frame });
  });

  it("keeps whitespace unresolved until the author explicitly chooses decorative", async () => {
    const user = userEvent.setup();
    const { data } = mountImageSettings("   ");
    const { trigger, fields } = await openImageSettings(user, "Review image alt text");
    expect(fields.getByRole("textbox", { name: "Alt text" })).toHaveValue("   ");
    const checkbox = fields.getByRole("checkbox", { name: decorativeChoice });
    expect(checkbox).not.toBeChecked();
    await user.click(fields.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(data()).toEqual({ ...imageSource, alt: "   " });

    const reopened = await openImageSettings(user, "Review image alt text");
    reopened.fields.getByRole("checkbox", { name: decorativeChoice }).focus();
    await user.keyboard(" ");
    expect(reopened.fields.getByRole("checkbox", { name: decorativeChoice })).toBeChecked();
    await user.click(reopened.fields.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(data()).toEqual({ ...imageSource, alt: "" });

    const reviewed = await openImageSettings(user, "Edit image alt text");
    expect(reviewed.fields.getByRole("checkbox", { name: decorativeChoice })).toBeChecked();
    await user.click(reviewed.fields.getByRole("checkbox", { name: decorativeChoice }));
    await user.click(reviewed.fields.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(data()).toEqual(imageSource);
  });

  it("keeps the editor focused inside the sheet and preserves the draft after a stale alt write", async () => {
    const user = userEvent.setup();
    const { current, data } = mountImageSettings("Original street map");
    const { trigger, sheet, fields } = await openImageSettings(user, "Edit image alt text");
    const alt = fields.getByRole("textbox", { name: "Alt text" });
    expect(alt).toHaveValue("Original street map");
    await user.clear(alt);
    await user.type(alt, "Revised street map");
    act(() => {
      current.view.dispatch(
        current.state.tr.setNodeAttribute(0, "data", {
          ...imageSource,
          alt: "Existing update",
        }),
      );
    });
    await user.click(fields.getByRole("button", { name: "Save" }));
    expect(await fields.findByRole("alert")).toHaveTextContent("The image or its alt text changed");
    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(alt).toHaveValue("Revised street map");
    expect(data()).toEqual({ ...imageSource, alt: "Existing update" });

    await user.click(fields.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    const reopened = await openImageSettings(user, "Edit image alt text");
    expect(reopened.fields.getByRole("textbox", { name: "Alt text" })).toHaveValue(
      "Existing update",
    );
  });

  it("rejects stale accessibility intent when the source changes while the sheet is open", async () => {
    const user = userEvent.setup();
    const { current, data } = mountImageSettings("");
    const { trigger, fields } = await openImageSettings(user, "Edit image alt text");
    act(() => {
      current.view.dispatch(current.state.tr.setNodeAttribute(0, "data", replacementSource));
    });
    await user.click(fields.getByRole("button", { name: "Save" }));
    expect(await fields.findByRole("alert")).toHaveTextContent("The image or its alt text changed");
    expect(data()).toEqual(replacementSource);
    await user.click(fields.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAccessibleName("Review image alt text");
  });

  it.each([
    { alt: "", src: replacementSource.src, expected: replacementSource },
    { alt: "Original description", src: replacementSource.src, expected: replacementSource },
    { alt: "", src: imageSource.src, expected: { ...imageSource, alt: "" } },
    {
      alt: "Original description",
      src: imageSource.src,
      expected: { ...imageSource, alt: "Original description" },
    },
  ])(
    "keeps alt $alt only when the picker retains the same source ($src)",
    async ({ alt, src, expected }) => {
      const { data } = mountImageSettings(alt);
      fireEvent.click(await screen.findByRole("button", { name: "Replace image" }));
      const picker = within(await screen.findByRole("dialog", { name: "Replace image" }));
      fireEvent.click(picker.getByRole("tab", { name: "URL" }));
      fireEvent.change(picker.getByRole("textbox", { name: "Image URL" }), {
        target: { value: src },
      });
      fireEvent.click(picker.getByRole("button", { name: "Use URL" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Replace image" })).toBeNull(),
      );
      const action = "alt" in expected ? "Edit image alt text" : "Review image alt text";
      expect(screen.getByRole("button", { name: action })).toBeVisible();
      expect(data()).toEqual(expected);
    },
  );
});

function createImageBlockTestEditor(data?: { mode: "external"; src: string; alt?: string }) {
  return new Editor({
    ...(data
      ? {
          content: {
            type: "doc",
            content: [{ type: "image_block", attrs: { id: "image-1", data } }],
          },
        }
      : {}),
    extensions: [
      createScaffoldCapabilitiesStorageExtension(coreCapabilities),
      StarterKit.configure({
        undoRedo: data ? {} : false,
        paragraph: false,
      }),
      ExtendedParagraph,
      UniqueID.configure({ attributeName: "id", types: "all", updateDocument: false }),
      createRuntimeBlockFrameAttributesExtension(["image_block"]),
      createScaffoldInteractionOwnerExtension(builtInBlockRegistry),
      ImageBlockAuthoringExtension,
    ],
  });
}
