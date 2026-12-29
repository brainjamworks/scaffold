import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Editor, type EditorEvents, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { expect, it } from "vite-plus/test";

import { DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE } from "@/composition/application/testing/document-tree-lifecycle-fixtures";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";

import { getDocumentTreeForEditor } from "../document-tree";
import { getEditorNavigationForEditor } from "../editor-navigation";
import { projectEditorSelection } from "../editor-navigation/editor-selection-projection";
import {
  deleteLayer,
  reorderLayer,
  type LayerDestination,
} from "../layers/layer-authoring-commands";
import { getLastStructuralClipboardDiagnostic } from "../structural-clipboard-policy";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "../structural-clipboard/structural-fragment-codec";

const ids = {
  course: fixtureId(1),
  surface: fixtureId(2),
  anchor: fixtureId(3),
  layout: fixtureId(4),
  section: fixtureId(5),
  panel: fixtureId(6),
  title: fixtureId(7),
  heading: fixtureId(8),
  firstLayer: fixtureId(9),
  secondLayer: fixtureId(10),
  firstText: fixtureId(11),
  secondText: fixtureId(12),
};

type Shape = "direct" | "child";
type SeedCase = { shape: Shape; seed: number };
type Identity = { id: EmbeddedNodeId; type: string; parentId: unknown; label: unknown };

function fixtureId(index: number): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(`gen${String(index).padStart(9, "0")}`);
}

function paragraph(id: EmbeddedNodeId, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id, semanticLabel: text },
    content: [{ type: "text", text }],
  };
}

function fixture(shape: Shape): JSONContent {
  const layers = [
    {
      type: "layer",
      attrs: { id: ids.firstLayer, semanticLabel: "First" },
      content: [paragraph(ids.firstText, "First prose")],
    },
    {
      type: "layer",
      attrs: { id: ids.secondLayer, semanticLabel: "Second" },
      content: [paragraph(ids.secondText, "Second prose")],
    },
  ];
  const layout = (
    shape === "direct" ? tabsLayoutDefinition : accordionLayoutDefinition
  ).createContent({});
  return {
    type: "doc",
    content: [
      {
        type: "courseDocument",
        attrs: { id: ids.course, mode: "page" },
        content: [
          {
            type: "surface",
            attrs: { id: ids.surface, variant: "page-default" },
            content: [
              paragraph(ids.anchor, "Surface prose"),
              {
                ...layout,
                attrs: { ...layout.attrs, id: ids.layout, semanticLabel: "Source layout" },
                content: [
                  {
                    type: "section",
                    attrs:
                      shape === "direct"
                        ? { id: ids.section, label: "Tab" }
                        : {
                            id: ids.section,
                            role: "accordion-panel",
                            options: { defaultOpen: true },
                          },
                    content:
                      shape === "direct"
                        ? layers
                        : [
                            {
                              type: "accordion_section_title",
                              attrs: { id: ids.title },
                              content: [paragraph(ids.heading, "Heading")],
                            },
                            {
                              type: "accordion_section_panel",
                              attrs: { id: ids.panel },
                              content: layers,
                            },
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

function locate(doc: ProseMirrorNode, id: EmbeddedNodeId) {
  let match: { node: ProseMirrorNode; pos: number } | undefined;
  doc.descendants((node, pos) => {
    if (node.attrs["id"] === id) match = { node, pos };
  });
  if (!match) throw new Error(`Missing node ${id}`);
  return match;
}

function identities(node: ProseMirrorNode): Identity[] {
  const entries: Identity[] = [];
  node.descendants((child, _pos, parent) => {
    const id: unknown = child.attrs["id"];
    if (child.isText) return;
    entries.push({
      id: EmbeddedNodeIdSchema.parse(id),
      type: child.type.name,
      parentId: parent?.attrs["id"] ?? null,
      label: child.attrs["semanticLabel"] ?? null,
    });
  });
  expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
  return entries;
}

function clipboard() {
  // jsdom does not provide DataTransfer. Both environments dispatch a DOM event to the real paste handler.
  if (typeof DataTransfer !== "undefined") return new DataTransfer();
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    getData: (type: string) => data.get(type) ?? "",
    setData: (type: string, value: string) => {
      data.set(type, value);
    },
    clearData: (type: string) => {
      data.delete(type);
    },
  };
}

function dispatchClipboard(
  editor: Editor,
  eventName: "copy" | "paste",
  data: ReturnType<typeof clipboard>,
) {
  const event =
    typeof DataTransfer !== "undefined" && data instanceof DataTransfer
      ? new ClipboardEvent(eventName, { bubbles: true, cancelable: true, clipboardData: data })
      : Object.assign(new Event(eventName, { bubbles: true, cancelable: true }), {
          clipboardData: data,
        });
  editor.view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

export function generatedAuthoringTransformCases(cases: readonly SeedCase[]): void {
  it.each(cases)("replays $shape Layer edits with seed $seed", ({ shape, seed }) => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = new Editor({
      element,
      editable: true,
      extensions: DOCUMENT_TREE_LIFECYCLE_AUTHORING_STATE.extensions,
      content: fixture(shape),
    });
    const prefix: string[] = [];
    try {
      runSequence(editor, shape, seed, prefix);
    } catch (cause) {
      throw new Error(`shape=${shape} seed=${seed} prefix=${JSON.stringify(prefix)}`, { cause });
    } finally {
      editor.destroy();
      element.remove();
    }
  });
}

function runSequence(editor: Editor, shape: Shape, seed: number, prefix: string[]) {
  let state = seed;
  const pick = (size: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % size;
  };
  const slotId = shape === "direct" ? ids.section : ids.panel;
  const tree = getDocumentTreeForEditor(editor);
  const navigation = getEditorNavigationForEditor(editor);
  const layers = navigation.authoringLayers;
  const layerOrder = () => {
    const order: EmbeddedNodeId[] = [];
    locate(editor.state.doc, slotId).node.forEach((node) =>
      order.push(EmbeddedNodeIdSchema.parse(node.attrs["id"])),
    );
    return order;
  };
  const snapshot = () => ({
    doc: editor.getJSON(),
    selection: editor.state.selection.toJSON(),
  });
  const assertCoherent = () => {
    const { doc, selection } = editor.state;
    doc.check();
    const entries = identities(doc);
    const documentTree = tree.getSnapshot();
    expect(documentTree.diagnostics).toEqual([]);
    const selectedId = navigation.getSelectionSnapshot().selectedId;
    expect(selectedId).toBe(projectEditorSelection(selection, documentTree.itemById));
    expect(selectedId).not.toBeNull();
    for (const [id, item] of documentTree.itemById) {
      expect(entries.find((entry) => entry.id === id)?.type).toBe(item.nodeType);
    }
    for (const [ownerId, layerId] of layers.getSnapshot().openLayerByOwnerId) {
      expect(documentTree.itemById.get(layerId)?.kind).toBe("layer");
      expect(documentTree.parentById.get(layerId)).toBe(ownerId);
    }
    expect(layerOrder()).toContain(layers.getOpenLayerId(ids.section));
    for (let depth = 1; depth <= selection.$from.depth; depth += 1) {
      const ancestor = selection.$from.node(depth);
      if (ancestor.type.name !== "layer") continue;
      const layerId = EmbeddedNodeIdSchema.parse(ancestor.attrs["id"]);
      const ownerId = EmbeddedNodeIdSchema.parse(documentTree.parentById.get(layerId));
      expect(layers.getOpenLayerId(ownerId)).toBe(layerId);
    }
  };

  let treePublications = 0;
  let documentUpdates = 0;
  let layerPublications = 0;
  let selectionPublications = 0;
  const unsubscribeLayers = layers.subscribe(() => {
    layerPublications += 1;
    assertCoherent();
  });
  const unsubscribeSelection = navigation.subscribeSelection(() => {
    selectionPublications += 1;
    assertCoherent();
  });
  const history: { description: string; before: JSONContent; after: JSONContent }[] = [];
  const unsubscribeTree = tree.subscribe(() => {
    treePublications += 1;
    assertCoherent();
  });
  const onUpdate = () => {
    documentUpdates += 1;
    assertCoherent();
  };
  editor.on("update", onUpdate);

  const step = (
    description: string,
    change: () => void,
    publications: 0 | 1 | "projection-only",
  ) => {
    prefix.push(description);
    const before = [treePublications, documentUpdates, tree.getSnapshot().revision];
    const previousLayers = layerPublications;
    const previousSelections = selectionPublications;
    const previousLayerSnapshot = layers.getSnapshot();
    const previousSelectionSnapshot = navigation.getSelectionSnapshot();
    change();
    expect(layerPublications - previousLayers).toBe(
      Number(previousLayerSnapshot !== layers.getSnapshot()),
    );
    expect(selectionPublications - previousSelections).toBe(
      Number(previousSelectionSnapshot !== navigation.getSelectionSnapshot()),
    );
    if (publications === 0) {
      expect(layerPublications).toBe(previousLayers);
      expect(selectionPublications).toBe(previousSelections);
    }
    expect([treePublications, documentUpdates, tree.getSnapshot().revision]).toEqual(
      before.map((count) => count + (publications === 1 ? 1 : 0)),
    );
    assertCoherent();
  };
  const caret = (id: EmbeddedNodeId, offset = 0) => {
    step(
      `set caret ${id} at ${offset}`,
      () => {
        const { pos } = locate(editor.state.doc, id);
        expect(editor.commands.setTextSelection(pos + 1 + offset)).toBe(true);
      },
      "projection-only",
    );
  };
  const commit = (
    description: string,
    change: () => void,
    verify: () => void,
    removed: readonly EmbeddedNodeId[] = [],
  ) => {
    step("history fence", () => editor.view.dispatch(closeHistory(editor.state.tr)), 0);
    const before = snapshot();
    const previousIdentities = identities(editor.state.doc);
    step(
      description,
      () => {
        change();
        const afterIdentities = identities(editor.state.doc);
        for (const previous of previousIdentities) {
          const surviving = afterIdentities.find(({ id }) => id === previous.id);
          expect(surviving).toEqual(removed.includes(previous.id) ? undefined : previous);
        }
        verify();
      },
      1,
    );
    const after = snapshot();
    history.push({ description, before: before.doc, after: after.doc });
    step(
      "undo",
      () => {
        expect(editor.commands.undo()).toBe(true);
        expect(snapshot()).toEqual(before);
      },
      1,
    );
    step(
      "redo",
      () => {
        expect(editor.commands.redo()).toBe(true);
        expect(snapshot()).toEqual(after);
      },
      1,
    );
  };
  const destination = (layerId: EmbeddedNodeId): LayerDestination => ({
    ownerType: "section",
    ownerId: ids.section,
    capturedSlotId: slotId,
    layerId,
  });
  const open = (layerId: EmbeddedNodeId) => {
    step(
      `open ${layerId}`,
      () => {
        expect(layers.openAncestorsForTarget(tree.getSnapshot(), layerId).kind).toBe("opened");
        expect(layers.getOpenLayerId(ids.section)).toBe(layerId);
      },
      "projection-only",
    );
  };

  const splitJoin = (id: EmbeddedNodeId, offset: number) => {
    const original = locate(editor.state.doc, id).node.textContent;
    const newBefore = new Set(identities(editor.state.doc).map((entry) => entry.id));
    caret(id, offset);
    let insertedId: EmbeddedNodeId | undefined;
    commit(
      `split ${id} at ${offset}`,
      () => expect(editor.commands.splitBlock()).toBe(true),
      () => {
        const added = identities(editor.state.doc).filter((entry) => !newBefore.has(entry.id));
        expect(added).toHaveLength(1);
        insertedId = EmbeddedNodeIdSchema.parse(added[0]?.id);
        const old = locate(editor.state.doc, id);
        const inserted = locate(editor.state.doc, insertedId);
        const [left, right] = offset === 0 ? [inserted, old] : [old, inserted];
        expect(right.pos).toBe(left.pos + left.node.nodeSize);
        expect([left.node.textContent, right.node.textContent]).toEqual([
          original.slice(0, offset),
          original.slice(offset),
        ]);
        expect(inserted.node.attrs["semanticLabel"]).toBeNull();
        expect(navigation.getSelectionSnapshot().selectedId).toBe(right.node.attrs["id"]);
      },
    );
    const addedId = EmbeddedNodeIdSchema.parse(insertedId);
    caret(offset === 0 ? id : addedId);
    commit(
      `join split of ${id}`,
      () => expect(editor.commands.joinBackward()).toBe(true),
      () => {
        expect(locate(editor.state.doc, id).node.textContent).toBe(original);
        expect(navigation.getSelectionSnapshot().selectedId).toBe(id);
        expect(identities(editor.state.doc).map((entry) => entry.id)).not.toContain(addedId);
      },
      [addedId],
    );
  };

  try {
    const editableLayer = pick(2) === 0 ? ids.firstLayer : ids.secondLayer;
    const editableText = editableLayer === ids.firstLayer ? ids.firstText : ids.secondText;
    open(editableLayer);
    const middle = 1 + pick(4);
    const startTarget = pick(2) === 0 ? ids.anchor : editableText;
    const splits = [
      { id: editableText, offset: middle },
      { id: startTarget, offset: 0 },
    ];
    if (pick(2) === 0) splits.reverse();
    for (const { id, offset } of splits) splitJoin(id, offset);

    const pasteOffset = 1 + pick(5);
    const textBefore = locate(editor.state.doc, editableText).node.textContent;
    const pasteShapes: readonly string[] = ["inline bold", "open paragraphs", "closed paragraph"];
    const pasteShape = pasteShapes[pick(pasteShapes.length)];
    if (!pasteShape) throw new Error("Missing generated paste shape");
    const ordinary = clipboard();
    if (pasteShape === "inline bold") {
      ordinary.setData("text/html", "<p><strong>Alpha</strong></p>");
      ordinary.setData("text/plain", "Alpha");
    } else if (pasteShape === "open paragraphs") {
      ordinary.setData(
        "text/html",
        `<p data-id="${editableText}">Alpha</p><p data-id="${editableText}">Beta</p>`,
      );
      ordinary.setData("text/plain", "Alpha\nBeta");
    } else {
      ordinary.setData("text/html", '<p data-pm-slice="0 0 []">Alpha</p>');
      ordinary.setData("text/plain", "Alpha");
    }
    caret(editableText, pasteOffset);
    const ordinaryBefore = new Set(identities(editor.state.doc).map(({ id }) => id));
    const pasteDepths: number[][] = [];
    const observePaste = ({ slice }: EditorEvents["paste"]) => {
      pasteDepths.push([slice.openStart, slice.openEnd]);
    };
    commit(
      `ordinary paste ${pasteShape} at ${pasteOffset}`,
      () => {
        editor.on("paste", observePaste);
        try {
          dispatchClipboard(editor, "paste", ordinary);
        } finally {
          editor.off("paste", observePaste);
        }
      },
      () => {
        expect(pasteDepths).toEqual(pasteShape === "closed paragraph" ? [[0, 0]] : [[1, 1]]);
        const original = locate(editor.state.doc, editableText);
        const next = editor.state.doc.nodeAt(original.pos + original.node.nodeSize);
        const fresh = identities(editor.state.doc).filter(({ id }) => !ordinaryBefore.has(id));
        const expectedCount =
          pasteShape === "inline bold" ? 0 : pasteShape === "open paragraphs" ? 1 : 2;
        expect(fresh).toHaveLength(expectedCount);
        let pos = original.pos + original.node.nodeSize;
        for (const entry of fresh) {
          const inserted = editor.state.doc.nodeAt(pos);
          if (!inserted) throw new Error("Missing inserted paragraph");
          expect(inserted.type.name).toBe("paragraph");
          expect(inserted.attrs["id"]).toBe(entry.id);
          pos += inserted.nodeSize;
        }
        const left = textBefore.slice(0, pasteOffset);
        const right = textBefore.slice(pasteOffset);
        if (pasteShape === "inline bold") {
          expect(original.node.textContent).toBe(left + "Alpha" + right);
          expect(original.node.child(1).marks.map(({ type }) => type.name)).toEqual(["bold"]);
        } else if (pasteShape === "open paragraphs") {
          expect(original.node.textContent).toBe(left + "Alpha");
          expect(next?.textContent).toBe("Beta" + right);
          expect(next?.attrs["semanticLabel"]).toBeNull();
        } else {
          expect(original.node.textContent).toBe(left);
          expect(next?.type.name).toBe("paragraph");
          expect(next?.textContent).toBe("Alpha");
          if (!next) throw new Error("Missing pasted paragraph");
          expect(next.attrs["semanticLabel"]).toBeNull();
          expect(
            editor.state.doc.nodeAt(original.pos + original.node.nodeSize + next.nodeSize)
              ?.textContent,
          ).toBe(right);
        }
      },
    );
    splitJoin(editableText, locate(editor.state.doc, editableText).node.content.size);

    const structural = clipboard();
    step(
      "select layout",
      () => {
        expect(editor.commands.setNodeSelection(locate(editor.state.doc, ids.layout).pos)).toBe(
          true,
        );
      },
      "projection-only",
    );
    step("copy layout", () => dispatchClipboard(editor, "copy", structural), 0);
    expect(structural.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toBeTruthy();
    const htmlOnly = pick(2) === 0;
    if (htmlOnly) structural.clearData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME);
    const beforePaste = new Set(identities(editor.state.doc).map(({ id }) => id));
    const source = locate(editor.state.doc, ids.layout).node;
    commit(
      `structural paste ${htmlOnly ? "HTML carrier" : "custom MIME"}`,
      () => dispatchClipboard(editor, "paste", structural),
      () => {
        expect(getLastStructuralClipboardDiagnostic(editor)).toBeNull();
        const original = locate(editor.state.doc, ids.layout);
        const sibling = editor.state.doc.nodeAt(original.pos + original.node.nodeSize);
        expect(sibling?.type.name).toBe("layout");
        if (!sibling) throw new Error("Missing pasted layout");
        expect(sibling.textContent).toBe(source.textContent);
        expect(sibling.attrs["semanticLabel"]).toBe(source.attrs["semanticLabel"]);
        expect(beforePaste.has(EmbeddedNodeIdSchema.parse(sibling.attrs["id"]))).toBe(false);
        const descendants = identities(sibling);
        expect(descendants.map(({ type, label }) => ({ type, label }))).toEqual(
          identities(source).map(({ type, label }) => ({ type, label })),
        );
        for (const { id } of descendants) expect(beforePaste.has(id)).toBe(false);
      },
    );

    step(
      "select Surface paragraph range",
      () => {
        expect(
          editor.commands.setTextSelection({
            from: locate(editor.state.doc, ids.anchor).pos + 1,
            to: locate(editor.state.doc, ids.anchor).pos + 3,
          }),
        ).toBe(true);
      },
      "projection-only",
    );
    const beforeRejectedPaste = editor.state;
    step(
      "reject structural paste over a text range",
      () => {
        dispatchClipboard(editor, "paste", structural);
        expect(getLastStructuralClipboardDiagnostic(editor)).toEqual({
          reason: "dangling-target",
          targetKind: "destination-selection",
          detail: "invalid-selection",
          message: "Current selection is not a valid destination for this paste.",
        });
        expect(editor.state).toBe(beforeRejectedPaste);
      },
      0,
    );

    const moved = pick(2) === 0 ? ids.firstLayer : ids.secondLayer;
    caret(editableText);
    const targetIndex = layerOrder()[0] === moved ? 1 : 0;
    commit(
      `reorder ${moved} to ${targetIndex}`,
      () => {
        expect(
          reorderLayer({
            editor,
            destination: destination(moved),
            target: { kind: "index", index: targetIndex },
          }).isOk(),
        ).toBe(true);
      },
      () => {
        expect(layerOrder()).toEqual([ids.secondLayer, ids.firstLayer]);
        expect(layers.getOpenLayerId(ids.section)).toBe(editableLayer);
        expect(navigation.getSelectionSnapshot().selectedId).toBe(editableText);
      },
    );
    const survivor = editableLayer === ids.firstLayer ? ids.secondLayer : ids.firstLayer;
    const layerCountBeforeDelete = layerPublications;
    const selectionCountBeforeDelete = selectionPublications;
    const deletedLayer = locate(editor.state.doc, editableLayer).node;
    commit(
      `delete active ${editableLayer}`,
      () => {
        expect(deleteLayer({ editor, destination: destination(editableLayer) }).isOk()).toBe(true);
      },
      () => {
        expect(layerPublications - layerCountBeforeDelete).toBe(1);
        expect(selectionPublications - selectionCountBeforeDelete).toBe(1);
        expect(layerOrder()).toEqual([survivor]);
        expect(layers.getOpenLayerId(ids.section)).toBe(survivor);
        expect(navigation.getSelectionSnapshot().selectedId).toBe(
          survivor === ids.firstLayer ? ids.firstText : ids.secondText,
        );
        expect(identities(editor.state.doc).map(({ id }) => id)).not.toContain(editableText);
      },
      [editableLayer, ...identities(deletedLayer).map(({ id }) => id)],
    );
    const beforeRejected = {
      ...snapshot(),
      editorState: editor.state,
      tree: tree.getSnapshot(),
      layers: layers.getSnapshot(),
      navigation: navigation.getSelectionSnapshot(),
    };
    step(
      `reject deleting last Layer ${survivor}`,
      () => {
        const result = deleteLayer({ editor, destination: destination(survivor) });
        expect(result.isErr() && result.error).toEqual({
          reason: "last-layer-cannot-be-deleted",
          ownerId: ids.section,
          layerId: survivor,
        });
        expect(snapshot()).toEqual({
          doc: beforeRejected.doc,
          selection: beforeRejected.selection,
        });
        expect(editor.state).toBe(beforeRejected.editorState);
        expect(tree.getSnapshot()).toBe(beforeRejected.tree);
        expect(layers.getSnapshot()).toBe(beforeRejected.layers);
        expect(navigation.getSelectionSnapshot()).toBe(beforeRejected.navigation);
      },
      0,
    );
    step(
      "undo after rejection",
      () => {
        expect(editor.commands.undo()).toBe(true);
        expect(layerOrder()).toEqual([ids.secondLayer, ids.firstLayer]);
      },
      1,
    );
    step(
      "redo after rejection",
      () => {
        expect(editor.commands.redo()).toBe(true);
        expect(snapshot()).toEqual({
          doc: beforeRejected.doc,
          selection: beforeRejected.selection,
        });
      },
      1,
    );
    for (const edit of [...history].reverse()) {
      step(
        `undo sequence: ${edit.description}`,
        () => {
          expect(editor.commands.undo()).toBe(true);
          expect(editor.getJSON()).toEqual(edit.before);
        },
        1,
      );
    }
    step("undo at start of history", () => expect(editor.commands.undo()).toBe(false), 0);
    for (const edit of history) {
      step(
        `redo sequence: ${edit.description}`,
        () => {
          expect(editor.commands.redo()).toBe(true);
          expect(editor.getJSON()).toEqual(edit.after);
        },
        1,
      );
    }
    step("redo at end of history", () => expect(editor.commands.redo()).toBe(false), 0);
  } finally {
    unsubscribeSelection();
    unsubscribeLayers();
    unsubscribeTree();
    editor.off("update", onUpdate);
  }
}
