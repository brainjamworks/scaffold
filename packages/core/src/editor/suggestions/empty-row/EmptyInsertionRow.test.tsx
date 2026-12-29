// @vitest-environment happy-dom

import { CircleIcon } from "@phosphor-icons/react";
import { Editor, Node, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInLayoutRegistry } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
  type BlockCapability,
} from "@/composition/application/create-scaffold-application";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { isActiveBoundedContainerAtPosition } from "@/editor/bounded-containers/model/bounded-container-placement";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { createInteractionOwnerCommandPorts } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-command-ports";
import { interactionOwnerPluginKey } from "@/editor/interactions/targets/prosemirror/state/interaction-owner-plugin-state";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { isSlashCommandActive } from "@/editor/suggestions/slash/SlashCommand";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { validateLayerContext } from "@/document/model/layers/layer-validation";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

import {
  resolveEmptyInsertionTarget as resolveEmptyInsertionTargetWithLookup,
  setEmptyInsertionRowMovementDragActive,
} from "./EmptyInsertionRowExtension";

const resolveEmptyInsertionTarget = (
  state: Parameters<typeof resolveEmptyInsertionTargetWithLookup>[0],
) =>
  resolveEmptyInsertionTargetWithLookup(
    state,
    builtInBlockRegistry,
    builtInLayoutRegistry,
    builtInSurfaceVariantRegistry,
  );

const ownedEditors = new Map<Editor, HTMLElement | null>();
const coreAuthoringComposition = createCoreScaffoldAuthoringComposition();

function makeEditor(content = createScaffoldDocumentContent({ mode: "page" }), appendView = true) {
  const editor = new Editor({
    extensions: createCourseDocumentAuthoringExtensions({
      composition: coreAuthoringComposition,
      editable: true,
    }),
    content,
  });
  const ownedElement = appendView ? editor.view.dom : null;
  if (ownedElement) document.body.append(ownedElement);
  ownedEditors.set(editor, ownedElement);
  return editor;
}

function makeEditorWithRegisteredBlocks(content = createScaffoldDocumentContent({ mode: "page" })) {
  return makeEditor(content);
}

function renderEditorContent(editor: Editor) {
  return render(createAuthoringMovementTestRoot(editor, <EditorContent editor={editor} />));
}

function makeApplicationEditor(
  application: ReturnType<typeof createScaffoldApplication>,
  content: JSONContent,
) {
  const editor = new Editor({
    extensions: createCourseDocumentAuthoringExtensions({
      editable: true,
      composition: application.authoring,
    }),
    content,
  });
  document.body.append(editor.view.dom);
  ownedEditors.set(editor, editor.view.dom);
  return editor;
}

function setCursorInFirstEmptyParagraph(editor: Editor) {
  let pos: number | null = null;
  editor.state.doc.descendants((node, nodePos) => {
    if (pos !== null) return false;
    if (node.type.name !== "paragraph" || node.content.size > 0) return true;
    pos = nodePos + 1;
    return false;
  });

  if (pos === null) throw new Error("expected an empty paragraph");
  editor.commands.setTextSelection(pos);
}

function nodePos(editor: Editor, type: string): number {
  let found: number | null = null;

  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name !== type) return true;
    found = pos;
    return false;
  });

  if (found === null) throw new Error(`expected ${type} node`);
  return found;
}

function nodeElement(editor: Editor, pos: number): HTMLElement {
  const element = editor.view.nodeDOM(pos);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`expected HTMLElement at ${pos}`);
  }
  return element;
}

function stubRect(
  element: HTMLElement,
  rect: {
    bottom: number;
    left: number;
    right: number;
    top: number;
  },
) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      ...rect,
      height: rect.bottom - rect.top,
      toJSON: () => rect,
      width: rect.right - rect.left,
      x: rect.left,
      y: rect.top,
    }),
  });
}

function calloutJSON(): JSONContent {
  return {
    type: "callout",
    attrs: { id: createEmbeddedNodeId() },
    content: [
      {
        type: "callout_title",
        attrs: { id: createEmbeddedNodeId() },
        content: [
          {
            type: "paragraph",
            attrs: { id: createEmbeddedNodeId() },
            content: [{ type: "text", text: "Info title" }],
          },
        ],
      },
      {
        type: "callout_prompt",
        attrs: { id: createEmbeddedNodeId() },
        content: [
          {
            type: "paragraph",
            attrs: { id: createEmbeddedNodeId() },
            content: [{ type: "text", text: "Callout body" }],
          },
        ],
      },
    ],
  };
}

function accordionJSON(
  extraSectionContent: JSONContent[] = [],
  panelText: string | null = "Panel body",
): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        content: [
          {
            type: "surface",
            attrs: { id: "surfaccord01", variant: "page-default" },
            content: [
              {
                type: "layout",
                attrs: { id: "laytaccord01", variant: "accordion" },
                content: [
                  {
                    type: "section",
                    attrs: {
                      id: "accordsect01",
                      options: { defaultOpen: true },
                    },
                    content: [
                      {
                        type: "accordion_section_title",
                        attrs: { id: createEmbeddedNodeId() },
                        content: [
                          {
                            type: "paragraph",
                            attrs: { id: createEmbeddedNodeId() },
                            content: [{ type: "text", text: "Section 1" }],
                          },
                        ],
                      },
                      {
                        type: "accordion_section_panel",
                        attrs: { id: createEmbeddedNodeId() },
                        content: [
                          createLayerWithContent([
                            {
                              type: "paragraph",
                              attrs: { id: createEmbeddedNodeId() },
                              ...(panelText
                                ? { content: [{ type: "text", text: panelText }] }
                                : {}),
                            },
                          ]),
                        ],
                      },
                      ...extraSectionContent,
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function setCursorInEmptyParagraphOwnedBy(editor: Editor, parentType: string) {
  let pos: number | null = null;
  editor.state.doc.descendants((node, nodePos, parent) => {
    if (pos !== null) return false;
    if (parent?.type.name === "layer") {
      const resolved = editor.state.doc.resolve(nodePos + 1);
      let hasExpectedOwner = false;
      for (let depth = resolved.depth; depth >= 0; depth -= 1) {
        if (resolved.node(depth).type.name !== parentType) continue;
        hasExpectedOwner = true;
        break;
      }
      if (!hasExpectedOwner) return true;
    } else if (parent?.type.name !== parentType) {
      return true;
    }
    if (node.type.name !== "paragraph" || node.content.size > 0) return true;
    pos = nodePos + 1;
    return false;
  });

  if (pos === null) {
    throw new Error(`expected an empty paragraph owned by ${parentType}`);
  }
  editor.commands.setTextSelection(pos);
}

function firstCellContentTypes(editor: Editor): string[] {
  let types: string[] | null = null;

  editor.state.doc.descendants((node) => {
    if (types !== null) return false;
    if (node.type.name !== "cell") return true;
    types = [];
    node.forEach((child) => {
      if (child.type.name !== "layer") {
        types?.push(child.type.name);
        return;
      }
      child.forEach((layerChild) => types?.push(layerChild.type.name));
    });
    return false;
  });

  return types ?? [];
}

function surfaceContentTypes(editor: Editor): string[] {
  const json = editor.getJSON() as JSONContent;
  const surfaceContent: JSONContent[] = json.content?.[0]?.content?.[0]?.content ?? [];
  return surfaceContent.map((node) => node.type ?? "");
}

function firstAccordionSectionContentTypes(editor: Editor): string[] {
  let types: string[] | null = null;

  editor.state.doc.descendants((node) => {
    if (types !== null) return false;
    if (node.type.name !== "section") return true;
    if (node.firstChild?.type.name !== "accordion_section_title") return true;

    const sectionTypes: string[] = [];
    node.forEach((child) => {
      sectionTypes.push(child.type.name);
    });
    types = sectionTypes;
    return false;
  });

  if (types === null) throw new Error("expected an accordion section");
  return types;
}

afterEach(() => {
  cleanup();
  for (const [editor, ownedElement] of ownedEditors) {
    if (!editor.isDestroyed) editor.destroy();
    ownedElement?.remove();
  }
  ownedEditors.clear();
});

describe("EmptyInsertionRow", () => {
  it("keeps simultaneous editor placement policies isolated for host Blocks", async () => {
    const nodeType = "isolated_host_placement_block";
    const fillApplication = createScaffoldApplication({
      packs: [
        defineScaffoldExtensionPack({
          id: "fill-host-placement",
          blocks: [hostPlacementBlockCapability(nodeType, "fill")],
        }),
      ],
    });
    const flowApplication = createScaffoldApplication({
      packs: [
        defineScaffoldExtensionPack({
          id: "flow-host-placement",
          blocks: [hostPlacementBlockCapability(nodeType)],
        }),
      ],
    });
    const fillEditor = makeApplicationEditor(
      fillApplication,
      hostPlacementDocument(nodeType, "fill"),
    );
    const flowEditor = makeApplicationEditor(
      flowApplication,
      hostPlacementDocument(nodeType, "flow"),
    );

    expect(
      validateLayerContext({
        document: fillEditor.state.doc,
        blockDefinitions: fillApplication.capabilities.blocks.registry,
        layoutDefinitions: fillApplication.capabilities.layouts.registry,
      }),
    ).toContainEqual(
      expect.objectContaining({
        reason: "layer-content-incompatible",
        contentType: nodeType,
        rule: "fill-occupant-must-be-exclusive",
      }),
    );
    expect(
      validateLayerContext({
        document: flowEditor.state.doc,
        blockDefinitions: flowApplication.capabilities.blocks.registry,
        layoutDefinitions: flowApplication.capabilities.layouts.registry,
      }),
    ).toEqual([]);

    setCursorInEmptyParagraphOwnedBy(fillEditor, "region");
    setCursorInEmptyParagraphOwnedBy(flowEditor, "region");

    await waitFor(() => {
      expect(fillEditor.view.dom.querySelector("[data-empty-insertion-row]")).toBeNull();
      expect(flowEditor.view.dom.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
  });

  it("renders for the active empty paragraph in a structural surface", async () => {
    const editor = makeEditor();

    setCursorInFirstEmptyParagraph(editor);

    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
    expect(document.body.textContent).toContain("Start typing or add a block");
    expect(document.body.querySelectorAll("[data-empty-insertion-action]")).toHaveLength(1);
    expect(
      document.body.querySelector('[data-empty-insertion-action="add-block"] svg'),
    ).not.toBeNull();
    expect(document.body.querySelector("p.is-empty")?.getAttribute("data-placeholder")).toBe("");
  });

  it("does not render for a direct empty paragraph in a surface variant with root insertion disabled", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfcover001", variant: "slide-cover" },
              content: [{ type: "paragraph" }],
            },
          ],
        },
      ],
    });

    setCursorInFirstEmptyParagraph(editor);

    await waitFor(() => {
      expect(editor.state.selection.empty).toBe(true);
    });
    expect(resolveEmptyInsertionTarget(editor.state)).toBeNull();
    expect(document.body.querySelector("[data-empty-insertion-row]")).toBeNull();
  });

  it("still renders inside nested grid cells on a surface variant with root insertion disabled", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfgrid0001", variant: "slide-cover" },
              content: [
                { type: "heading", attrs: { level: 1 } },
                {
                  type: "slide_cover_subtitle",
                  content: [{ type: "paragraph" }],
                },
                {
                  type: "grid",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "cell",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [createLayerWithContent([{ type: "paragraph" }])],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInEmptyParagraphOwnedBy(editor, "cell");

    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({
      parentType: "layer",
    });
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
  });

  it("renders inside surface regions on a surface variant with root insertion disabled", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfcontent1", variant: "slide-content" },
              content: [
                {
                  type: "region",
                  attrs: { id: "regionnode01", role: "main" },
                  content: [createLayerWithContent([{ type: "paragraph" }])],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInEmptyParagraphOwnedBy(editor, "region");

    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({
      parentType: "layer",
    });
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
  });

  it("exposes the empty insertion row and add action with accessible context", async () => {
    const editor = makeEditor();

    setCursorInFirstEmptyParagraph(editor);

    const insertionRow = await waitFor(() =>
      screen.getByRole("group", { name: "Empty insertion line" }),
    );
    const addBlockAction = screen.getByRole("button", { name: "Add a block" });

    expect(insertionRow.hasAttribute("data-empty-insertion-row")).toBe(true);
    expect(addBlockAction.getAttribute("aria-describedby")).toBe("sc-empty-insertion-row-prompt");
    expect(document.getElementById("sc-empty-insertion-row-prompt")?.textContent).toBe(
      "Start typing or add a block",
    );
  });

  it("does not render inside field-owned paragraphs", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surffield001", variant: "page-default" },
              content: [
                {
                  type: "callout",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "callout_title",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [{ type: "paragraph", attrs: { id: createEmbeddedNodeId() } }],
                    },
                    {
                      type: "callout_prompt",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [{ type: "paragraph", attrs: { id: createEmbeddedNodeId() } }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInFirstEmptyParagraph(editor);

    await waitFor(() => {
      expect(editor.state.selection.empty).toBe(true);
    });
    expect(document.body.querySelector("[data-empty-insertion-row]")).toBeNull();
  });

  it("rejects direct empty paragraphs in wrapper sections with child insertion hosts", () => {
    const editor = makeEditor();
    const invalidDocument = editor.schema.nodeFromJSON(
      accordionJSON([
        {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
        },
      ]),
    );

    expect(
      validateLayerContext({
        document: invalidDocument,
        blockDefinitions: builtInBlockRegistry,
        layoutDefinitions: builtInLayoutRegistry,
      }),
    ).toContainEqual({
      reason: "section-structure-invalid",
      ownerId: "accordsect01",
      ownerPath: [0, 0, 0, 0],
      layoutId: "laytaccord01",
      layoutVariant: "accordion",
      expectedChildTypes: ["accordion_section_title", "accordion_section_panel"],
      actualChildTypes: ["accordion_section_title", "accordion_section_panel", "paragraph"],
    });
  });

  it("renders in the Layer owned by an accordion panel", async () => {
    const editor = makeEditor(accordionJSON([], null));

    setCursorInEmptyParagraphOwnedBy(editor, "accordion_section_panel");

    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({
      parentType: "layer",
    });
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
  });

  it("uses the mark button to start slash insertion", async () => {
    const editor = makeEditor();
    setCursorInFirstEmptyParagraph(editor);

    const addBlockAction = await waitFor(() => {
      const button = document.body.querySelector<HTMLButtonElement>(
        '[data-empty-insertion-action="add-block"]',
      );
      if (!button) throw new Error("expected add-block action");
      return button;
    });

    fireEvent.mouseDown(addBlockAction);
    fireEvent.click(addBlockAction);

    expect(editor.getText().trim()).toBe("/");

    editor.destroy();
  });

  it.each(["click", "Enter", " "])(
    "ignores %s when capture removes the insertion row before activation",
    async (activation) => {
      const editor = makeEditor();
      setCursorInFirstEmptyParagraph(editor);
      const button = await waitFor(() => screen.getByRole("button", { name: "Add a block" }));
      const eventType = activation === "click" ? "click" : "keydown";
      const replaceRow = () => {
        editor.commands.insertContent("Moved");
        expect(button.isConnected).toBe(false);
      };
      editor.view.dom.addEventListener(eventType, replaceRow, { capture: true, once: true });
      if (activation === "click") {
        fireEvent.click(button);
      } else {
        fireEvent.keyDown(button, { key: activation });
      }

      expect(editor.getText().trim()).toBe("Moved");
    },
  );

  it("opens slash insertion from the empty row add action", async () => {
    const editor = makeEditorWithRegisteredBlocks();
    setCursorInFirstEmptyParagraph(editor);

    const addBlockAction = await waitFor(() => screen.getByRole("button", { name: "Add a block" }));

    fireEvent.click(addBlockAction);

    expect(editor.getText().trim()).toBe("/");

    expect(isSlashCommandActive(editor.state)).toBe(true);

    fireEvent.keyDown(editor.view.dom, { key: "Escape" });

    await waitFor(() => {
      expect(isSlashCommandActive(editor.state)).toBe(false);
    });

    expect(editor.view.hasFocus()).toBe(true);

    editor.destroy();
  });

  it("activates the add action from native keyboard button semantics", async () => {
    const editor = makeEditor();
    setCursorInFirstEmptyParagraph(editor);

    const addBlockAction = await waitFor(() => screen.getByRole("button", { name: "Add a block" }));

    addBlockAction.focus();
    await userEvent.keyboard("{Enter}");

    expect(editor.getText().trim()).toBe("/");

    editor.destroy();
  });

  it("suppresses stale rows while a grid menu target is active", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfgrid0001", variant: "page-default" },
              content: [
                { type: "paragraph" },
                {
                  type: "grid",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "cell",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [createLayerWithContent([{ type: "paragraph" }])],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInFirstEmptyParagraph(editor);
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    createInteractionOwnerCommandPorts(editor.view, builtInBlockRegistry).openMenu({
      kind: InteractionTargetKind.Grid,
      pos: nodePos(editor, "grid"),
    });

    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).toBeNull();
    });

    editor.destroy();
  });

  it("keeps the row visible while an empty cell is structurally active", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfactive01", variant: "page-default" },
              content: [
                {
                  type: "grid",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "cell",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [createLayerWithContent([{ type: "paragraph" }])],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInEmptyParagraphOwnedBy(editor, "cell");
    createInteractionOwnerCommandPorts(editor.view, builtInBlockRegistry).activateStructuralTarget({
      kind: InteractionTargetKind.Cell,
      pos: nodePos(editor, "cell"),
    });

    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({
      parentType: "layer",
    });
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    editor.destroy();
  });

  it("suppresses stale rows during structure movement", async () => {
    const editor = makeEditor();
    setCursorInFirstEmptyParagraph(editor);
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    setEmptyInsertionRowMovementDragActive(editor, true);

    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).toBeNull();
    });

    setEmptyInsertionRowMovementDragActive(editor, false);

    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    editor.destroy();
  });

  it("clears a grid menu target when clicking field content", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000001" },
            content: [
              {
                type: "surface",
                attrs: { id: "surfgrfield1", variant: "page-default" },
                content: [
                  {
                    type: "grid",
                    attrs: { id: createEmbeddedNodeId() },
                    content: [
                      {
                        type: "cell",
                        attrs: { id: createEmbeddedNodeId() },
                        content: [createLayerWithContent([calloutJSON()])],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    expect(
      createInteractionOwnerCommandPorts(editor.view, builtInBlockRegistry).openMenu({
        kind: InteractionTargetKind.Cell,
        pos: nodePos(editor, "cell"),
      }),
    ).toBe(true);
    expect(interactionOwnerPluginKey.getState(editor.state)?.menuOwner).toMatchObject({
      kind: InteractionTargetKind.Cell,
    });

    const field = await waitFor(() => {
      const element = document.body.querySelector('[data-slot="callout-prompt"]');
      if (!element) throw new Error("expected callout prompt field");
      return element;
    });

    fireEvent.mouseDown(field);

    expect(interactionOwnerPluginKey.getState(editor.state)?.menuOwner).toBeNull();
  });

  it("removes an active empty insertion line before a block on Backspace", async () => {
    const editor = makeEditor({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          content: [
            {
              type: "surface",
              attrs: { id: "surfgrid0001", variant: "page-default" },
              content: [
                {
                  type: "grid",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: "cell",
                      attrs: { id: createEmbeddedNodeId() },
                      content: [createLayerWithContent([{ type: "paragraph" }, calloutJSON()])],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    setCursorInFirstEmptyParagraph(editor);
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    fireEvent.keyDown(editor.view.dom, { key: "Backspace" });

    expect(firstCellContentTypes(editor)).toEqual(["callout"]);
    editor.destroy();
  });

  it("keeps the final empty insertion line in an otherwise empty region", async () => {
    const editor = makeEditor();
    setCursorInFirstEmptyParagraph(editor);

    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });

    fireEvent.keyDown(editor.view.dom, { key: "Backspace" });

    expect(surfaceContentTypes(editor)).toEqual(["paragraph"]);
    expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    editor.destroy();
  });

  it("creates an empty insertion line when blank surface space after a final layout is clicked", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000004" },
            content: [
              {
                type: "surface",
                attrs: { id: "surflayout01", variant: "page-default" },
                content: [
                  {
                    type: "layout",
                    attrs: { id: "layouttabs01", variant: "tabs" },
                    content: [
                      {
                        type: "section",
                        attrs: { id: "tabsection01", role: "tab-panel" },
                        content: [
                          createLayerWithContent([
                            { type: "paragraph", attrs: { id: "paragraph001" } },
                          ]),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    const surfaceElement = await waitFor(() => nodeElement(editor, nodePos(editor, "surface")));
    const layoutElement = nodeElement(editor, nodePos(editor, "layout"));
    stubRect(surfaceElement, { bottom: 500, left: 0, right: 500, top: 0 });
    stubRect(layoutElement, { bottom: 120, left: 24, right: 476, top: 24 });

    fireEvent.mouseDown(surfaceElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(surfaceContentTypes(editor)).toEqual(["layout", "paragraph"]);
    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({
      parentType: "surface",
    });
    await waitFor(() => {
      expect(document.body.querySelector("[data-empty-insertion-row]")).not.toBeNull();
    });
  });

  it("does not create an empty insertion line from blank root space on a surface variant with root insertion disabled", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000002" },
            content: [
              {
                type: "surface",
                attrs: { id: "surfslidelay", variant: "slide-cover" },
                content: [
                  { type: "heading", attrs: { id: "slideheading1", level: 1 } },
                  {
                    type: "slide_cover_subtitle",
                    attrs: { id: "slidesubtitle1" },
                    content: [{ type: "paragraph", attrs: { id: "subtitlepara1" } }],
                  },
                  {
                    type: "layout",
                    attrs: { id: "layoutslide1", variant: "tabs" },
                    content: [
                      {
                        type: "section",
                        attrs: { id: "slidesection", role: "tab-panel" },
                        content: [
                          createLayerWithContent([
                            { type: "paragraph", attrs: { id: "tabpanelpara1" } },
                          ]),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    const surfaceElement = await waitFor(() => nodeElement(editor, nodePos(editor, "surface")));
    const layoutElement = nodeElement(editor, nodePos(editor, "layout"));
    stubRect(surfaceElement, { bottom: 500, left: 0, right: 500, top: 0 });
    stubRect(layoutElement, { bottom: 120, left: 24, right: 476, top: 24 });

    fireEvent.mouseDown(surfaceElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(surfaceContentTypes(editor)).toEqual(["heading", "slide_cover_subtitle", "layout"]);
    expect(resolveEmptyInsertionTarget(editor.state)).toBeNull();
    expect(document.body.querySelector("[data-empty-insertion-row]")).toBeNull();
  });

  it("does not create a direct section paragraph after a nested insertion host", async () => {
    const editor = makeEditor(accordionJSON(), false);
    renderEditorContent(editor);

    const sectionElement = await waitFor(() => nodeElement(editor, nodePos(editor, "section")));
    const panelElement = nodeElement(editor, nodePos(editor, "accordion_section_panel"));
    stubRect(sectionElement, { bottom: 420, left: 0, right: 500, top: 0 });
    stubRect(panelElement, { bottom: 160, left: 24, right: 476, top: 64 });

    fireEvent.mouseDown(sectionElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(firstAccordionSectionContentTypes(editor)).toEqual([
      "accordion_section_title",
      "accordion_section_panel",
    ]);
  });

  it("does not create a second paragraph when blank surface space follows a textblock", () => {
    const editor = makeEditor(undefined, false);
    renderEditorContent(editor);

    const surfaceElement = nodeElement(editor, nodePos(editor, "surface"));
    const paragraphElement = nodeElement(editor, nodePos(editor, "paragraph"));
    stubRect(surfaceElement, { bottom: 500, left: 0, right: 500, top: 0 });
    stubRect(paragraphElement, { bottom: 48, left: 24, right: 476, top: 24 });

    fireEvent.mouseDown(surfaceElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(surfaceContentTypes(editor)).toEqual(["paragraph"]);
  });

  it("does not create a Cell insertion row beside a final Tabs fill Layout", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000005" },
            content: [
              {
                type: "surface",
                attrs: { id: "surfgridlay1", variant: "page-default" },
                content: [
                  {
                    type: "grid",
                    attrs: { id: "gridnode0001" },
                    content: [
                      {
                        type: "cell",
                        attrs: { id: "cellnode0001" },
                        content: [
                          createLayerWithContent([
                            {
                              type: "layout",
                              attrs: { id: "layoutnode01", variant: "tabs" },
                              content: [
                                {
                                  type: "section",
                                  attrs: { id: "sectionnode1", role: "tab-panel" },
                                  content: [
                                    createLayerWithContent([
                                      { type: "paragraph", attrs: { id: "paragraph002" } },
                                    ]),
                                  ],
                                },
                              ],
                            },
                          ]),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    const cellElement = await waitFor(() => nodeElement(editor, nodePos(editor, "cell")));
    const layoutElement = nodeElement(editor, nodePos(editor, "layout"));
    const cellLayerId = editor.state.doc.nodeAt(nodePos(editor, "cell"))?.firstChild?.attrs["id"];
    const nestedLayerId = editor.state.doc.nodeAt(nodePos(editor, "section"))?.firstChild?.attrs[
      "id"
    ];
    if (typeof cellLayerId !== "string" || typeof nestedLayerId !== "string") {
      throw new Error("expected Cell and nested Tab Layer identities");
    }
    stubRect(cellElement, { bottom: 420, left: 0, right: 420, top: 0 });
    stubRect(layoutElement, { bottom: 140, left: 16, right: 404, top: 16 });
    expect(
      validateLayerContext({
        document: editor.state.doc,
        blockDefinitions: builtInBlockRegistry,
        layoutDefinitions: builtInLayoutRegistry,
      }),
    ).toEqual([]);

    fireEvent.mouseDown(cellElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(firstCellContentTypes(editor)).toEqual(["layout"]);
    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({ parentType: "layer" });
    const rowOwnerIds = [...document.body.querySelectorAll("[data-empty-insertion-row]")].map(
      (row) => row.closest<HTMLElement>("[data-layer-id]")?.dataset.layerId,
    );
    expect(rowOwnerIds).toEqual([nestedLayerId]);
    expect(rowOwnerIds).not.toContain(cellLayerId);
  });

  it("enforces fill exclusivity in a Page-flow Cell without bounded geometry", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000003" },
            content: [
              {
                type: "surface",
                attrs: { id: "surfgridtabs", variant: "page-default" },
                content: [
                  {
                    type: "grid",
                    attrs: { id: "gridnode0001" },
                    content: [
                      {
                        type: "cell",
                        attrs: { id: "cellnode0001" },
                        content: [
                          createLayerWithContent([
                            {
                              type: "layout",
                              attrs: { id: "layouttabs01", variant: "tabs" },
                              content: [
                                {
                                  type: "section",
                                  attrs: { id: "sectionnode1", role: "tab-panel" },
                                  content: [
                                    createLayerWithContent([
                                      { type: "paragraph", attrs: { id: "paragraph003" } },
                                    ]),
                                  ],
                                },
                              ],
                            },
                          ]),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    const cellElement = await waitFor(() => nodeElement(editor, nodePos(editor, "cell")));
    const layoutElement = nodeElement(editor, nodePos(editor, "layout"));
    const cellLayerId = editor.state.doc.nodeAt(nodePos(editor, "cell"))?.firstChild?.attrs["id"];
    const nestedLayerId = editor.state.doc.nodeAt(nodePos(editor, "section"))?.firstChild?.attrs[
      "id"
    ];
    if (typeof cellLayerId !== "string" || typeof nestedLayerId !== "string") {
      throw new Error("expected Cell and nested Tab Layer identities");
    }
    stubRect(cellElement, { bottom: 420, left: 0, right: 420, top: 0 });
    stubRect(layoutElement, { bottom: 140, left: 16, right: 404, top: 16 });
    expect(
      isActiveBoundedContainerAtPosition({
        blockDefinitions: builtInBlockRegistry,
        containerType: "cell",
        doc: editor.state.doc,
        layoutDefinitions: builtInLayoutRegistry,
        pos: nodePos(editor, "cell"),
      }),
    ).toBe(false);

    fireEvent.mouseDown(cellElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(firstCellContentTypes(editor)).toEqual(["layout"]);
    expect(resolveEmptyInsertionTarget(editor.state)).toMatchObject({ parentType: "layer" });
    const rowOwnerIds = [...document.body.querySelectorAll("[data-empty-insertion-row]")].map(
      (row) => row.closest<HTMLElement>("[data-layer-id]")?.dataset.layerId,
    );
    expect(rowOwnerIds).toEqual([nestedLayerId]);
    expect(rowOwnerIds).not.toContain(cellLayerId);
  });

  it("does not create an empty insertion line after an active bounded fill layout in a cell", async () => {
    const editor = makeEditor(
      {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: { id: "course000006" },
            content: [
              {
                type: "surface",
                attrs: {
                  id: "surfregtabs1",
                  variant: "page-default",
                },
                content: [
                  {
                    type: "region",
                    attrs: { id: "regionnode01", role: "main" },
                    content: [
                      createLayerWithContent([
                        {
                          type: "grid",
                          attrs: { id: "gridnode0001" },
                          content: [
                            {
                              type: "cell",
                              attrs: { id: "cellnode0001" },
                              content: [
                                createLayerWithContent([
                                  {
                                    type: "layout",
                                    attrs: { id: "layouttabs01", variant: "tabs" },
                                    content: [
                                      {
                                        type: "section",
                                        attrs: {
                                          id: "sectionnode1",
                                          role: "tab-panel",
                                        },
                                        content: [
                                          createLayerWithContent([
                                            {
                                              type: "paragraph",
                                              attrs: { id: "tabpanelpara4" },
                                            },
                                          ]),
                                        ],
                                      },
                                    ],
                                  },
                                ]),
                              ],
                            },
                          ],
                        },
                      ]),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      false,
    );
    renderEditorContent(editor);

    const cellElement = await waitFor(() => nodeElement(editor, nodePos(editor, "cell")));
    const layoutElement = nodeElement(editor, nodePos(editor, "layout"));
    stubRect(cellElement, { bottom: 420, left: 0, right: 420, top: 0 });
    stubRect(layoutElement, { bottom: 140, left: 16, right: 404, top: 16 });

    fireEvent.mouseDown(cellElement, {
      button: 0,
      clientX: 80,
      clientY: 260,
    });

    expect(firstCellContentTypes(editor)).toEqual(["layout"]);
    expect(resolveEmptyInsertionTarget(editor.state)?.parentType).not.toBe("cell");
  });
});

function hostPlacementBlockCapability(
  nodeType: string,
  boundedPlacement?: "fill",
): BlockCapability {
  const createNode = () =>
    Node.create({
      name: nodeType,
      group: "block",
      atom: true,
      addAttributes: () => ({ id: { default: null } }),
      renderHTML: () => ["div", { "data-host-test-block": nodeType }],
    });

  return {
    definition: {
      nodeType,
      title: "Isolated host placement Block",
      ...(boundedPlacement ? { boundedPlacement } : {}),
      insert: {
        id: nodeType.replaceAll("_", "-"),
        title: "Isolated host placement Block",
        description: "Host Block used to prove editor-scoped placement",
        icon: CircleIcon,
        category: "content",
        content: () => ({ type: nodeType }),
      },
    },
    authoringExtension: createNode(),
    runtimeExtension: createNode(),
  };
}

function hostPlacementDocument(nodeType: string, _id: string): JSONContent {
  const courseDocumentAttrs = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Introduction",
  }).content?.[0]?.attrs;
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: courseDocumentAttrs,
        content: [
          {
            type: "courseSection",
            attrs: { id: createEmbeddedNodeId(), title: "Introduction" },
          },
          {
            type: "surface",
            attrs: {
              id: createEmbeddedNodeId(),
              variant: "slide-content",
              settings: { slideTitle: { enabled: false } },
            },
            content: [
              { type: "slide_title" },
              {
                type: "region",
                attrs: { id: createEmbeddedNodeId(), role: "main" },
                content: [
                  createLayerWithContent([
                    { type: nodeType, attrs: { id: createEmbeddedNodeId() } },
                    { type: "paragraph", attrs: { id: createEmbeddedNodeId() } },
                  ]),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}
