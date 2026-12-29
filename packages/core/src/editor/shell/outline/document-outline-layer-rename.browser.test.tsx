import "@/styles/globals.css";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { createAuthoringEditorNavigationEnvironment } from "@/document/authoring/editor-navigation/authoring-editor-navigation-environment";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree/document-tree-storage";
import { Editor, EditorContent, type JSONContent } from "@tiptap/react";
import { redoDepth, undoDepth } from "@tiptap/pm/history";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { UndoRedo } from "@tiptap/extensions";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { EditorShell } from "@/editor/shell/chrome/EditorShell";
import { createBlankLayer } from "@/document/model/layers/layer-construction";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { DocumentOutlineHost } from "@/editor/shell/outline/DocumentOutlineHost";
import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";

const composition = createCoreScaffoldAuthoringComposition();

it.each([16, 32])("opens and labels a shipped Layer row at 320px and %spx root", async (size) => {
  await page.viewport(320, 560);
  const previousFontSize = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = size + "px";
  const host = document.body.appendChild(document.createElement("div"));
  host.style.cssText = "height: 100dvh";
  const stage = document.createElement("div");
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section",
  });
  const slide = slideContentSurfaceDefinition.createSurface({ surfaceId: createEmbeddedNodeId() });
  function identify(node: JSONContent) {
    node.attrs = { id: createEmbeddedNodeId(), ...node.attrs };
    node.content?.forEach(identify);
  }
  identify(slide);
  const region = slide.content?.find((node) => node.type === "region");
  const section = content.content?.[0];
  if (!region?.content || !section?.content)
    throw new Error("Expected slide region and course section");
  const layerId = createEmbeddedNodeId();
  const layer = createBlankLayer();
  layer.attrs = { ...layer.attrs, id: layerId };
  region.content.push(layer);
  section.content[1] = slide;
  const editor = new Editor({
    element: stage,
    content,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({ composition, editable: true }),
      UndoRedo,
    ],
  });
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <OverlayBoundary container={host} kind="viewport">
          <EditorShell
            style={{ height: "100%" }}
            scrollModel="contained"
            leftNavigatorDock={<DocumentOutlineHost editor={editor} onClose={() => {}} />}
            stage={
              <div
                ref={(node) => {
                  if (node && !node.contains(stage)) node.append(stage);
                }}
              >
                <EditorContent editor={editor} />
              </div>
            }
          />
        </OverlayBoundary>,
      ),
    );
    const tree = getDocumentTreeForEditor(editor);
    const navigation = getEditorNavigationForEditor(editor);
    navigation.setEditor({
      dispatch: (tr) => editor.view.dispatch(tr),
      focus: () => editor.view.focus(),
    });
    navigation.setEnvironment(
      createAuthoringEditorNavigationEnvironment({
        blockDefinitions: composition.capabilities.blocks.registry,
        getDocumentTree: tree.getSnapshot,
        root: host,
        view: editor.view,
      }),
    );
    await page.getByRole("button", { name: /Show structure for/ }).click();
    await page.getByRole("button", { name: "Expand Main" }).click();
    const row = page.getByRole("treeitem", { name: "Layer 2", exact: true }).element();
    const hiddenLayer = editor.view.dom.querySelector<HTMLElement>(
      '[data-layer-id="' + layerId + '"]',
    );
    if (!hiddenLayer) throw new Error("Expected mounted Layer");
    const status = page.getByRole("status");
    const readLayer = () => {
      const resolved = resolveStableNode(editor.state.doc, { id: layerId, nodeType: "layer" });
      if (resolved.status !== "ready") throw new Error("Expected stable Layer");
      return resolved;
    };
    const initial = readLayer();
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(initial.pos, undefined, {
        ...initial.node.attrs,
        semanticLabel: "Unauthorized rename",
      }),
    );
    expect(readLayer().node.eq(initial.node)).toBe(true);
    expect(hiddenLayer.hidden).toBe(true);
    row.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => row.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(row);
    expect(hiddenLayer.hidden).toBe(false);
    expect(hiddenLayer.inert).toBe(false);
    await userEvent.keyboard("{F2}");
    const input = page.getByRole("textbox", { name: "Rename Layer 2" });
    await expect.element(input).toHaveFocus();
    await input.fill("Cancelled label");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.activeElement).toBe(row);
    expect(readLayer().node.eq(initial.node)).toBe(true);

    await page.getByRole("button", { name: "Rename Layer 2" }).click();
    await expect.element(input).toHaveFocus();
    editor.setEditable(false);
    await input.fill("Refused label");
    await userEvent.keyboard("{Enter}");
    await expect.element(status).toHaveTextContent("The authoring editor is read-only.");
    await expect.poll(() => document.activeElement).toBe(row);
    expect(readLayer().node.eq(initial.node)).toBe(true);
    editor.setEditable(true);

    const filterKey = new PluginKey("rejectLayerRename");
    const filter = new Plugin({
      key: filterKey,
      filterTransaction: (tr) => !tr.docChanged,
    });
    editor.registerPlugin(filter);
    const historyBefore = [undoDepth(editor.state), redoDepth(editor.state)];
    await userEvent.keyboard("{F2}");
    await expect.element(input).toHaveFocus();
    await input.fill("Filtered label");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(status)
      .toHaveTextContent("The Layer label could not be saved. Try renaming it again.");
    await expect.element(input).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement).toBe(row);
    expect(readLayer().node.eq(initial.node)).toBe(true);
    expect(tree.getSnapshot().itemById.get(layerId)?.label).toBe("Layer 2");
    expect([undoDepth(editor.state), redoDepth(editor.state)]).toEqual(historyBefore);
    editor.unregisterPlugin(filterKey);

    await userEvent.keyboard("{F2}");
    await expect.element(input).toHaveFocus();
    await input.fill("  Reveal   answer  ");
    await userEvent.keyboard("{Enter}");
    const expectLabel = async (label: string, authored: string | null) => {
      await expect.poll(() => row.getAttribute("aria-label")).toBe(label);
      expect(tree.getSnapshot().itemById.get(layerId)?.label).toBe(label);
      expect(readLayer().node.attrs).toEqual({ ...initial.node.attrs, semanticLabel: authored });
      expect(readLayer().node.content.eq(initial.node.content)).toBe(true);
    };
    await expectLabel("Reveal answer", "Reveal answer");
    await expect.element(status).toHaveTextContent("Outline label updated.");
    await expect.poll(() => document.activeElement).toBe(row);

    await userEvent.keyboard("{F2}");
    const renamedInput = page.getByRole("textbox", { name: "Rename Reveal answer" });
    await expect.element(renamedInput).toHaveValue("Reveal answer");
    await renamedInput.fill("   ");
    await userEvent.keyboard("{Enter}");
    await expectLabel("Layer 2", null);
    await expect.poll(() => document.activeElement).toBe(row);

    expect(editor.commands.undo()).toBe(true);
    await expectLabel("Reveal answer", "Reveal answer");
    expect(editor.commands.undo()).toBe(true);
    await expectLabel("Layer 2", null);
    expect(editor.commands.redo()).toBe(true);
    await expectLabel("Reveal answer", "Reveal answer");
    expect(editor.commands.redo()).toBe(true);
    await expectLabel("Layer 2", null);
  } finally {
    root.unmount();
    editor.destroy();
    host.remove();
    document.documentElement.style.fontSize = previousFontSize;
  }
});
