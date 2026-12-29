// @vitest-environment happy-dom

import { createClipboardEvent } from "./testing/clipboard-events";
import { requirePresent } from "./testing/require-present";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createEditorialLeadContent } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-content";
import { createIllustratedExplanationContent } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-content";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "./structural-clipboard/structural-fragment-codec";

const composition = createCoreScaffoldAuthoringComposition();
const mountedEditors: Editor[] = [];

afterEach(() => {
  while (mountedEditors.length > 0) {
    requirePresent(mountedEditors.pop()).destroy();
  }
});

describe("Flow layouts structural clipboard copy, paste, and undo", () => {
  it.each([
    {
      name: "editorial-lead",
      createLayout: () => {
        const layout = createEditorialLeadContent({
          tone: "subtle",
          alignment: "start",
          appearance: "fade",
        });
        setFirstText(layout, "heading", "Copied editorial headline");
        return layout;
      },
      expectedText: "Copied editorial headline",
      expectedOptions: { tone: "subtle", alignment: "start", appearance: "fade" },
    },
    {
      name: "illustrated-explanation",
      createLayout: () => {
        const layout = createIllustratedExplanationContent({
          mediaPosition: "start",
          proportion: "media-wide",
          surface: "tinted",
          appearance: "stagger",
        });
        setFirstText(layout, "heading", "Copied illustrated heading");
        return layout;
      },
      expectedText: "Copied illustrated heading",
      expectedOptions: {
        mediaPosition: "start",
        proportion: "media-wide",
        surface: "tinted",
        appearance: "stagger",
      },
    },
  ])(
    "copies and pastes $name with fresh stable ids, preserved nested content, and clean undo",
    ({ createLayout, expectedOptions, expectedText, name }) => {
      const initialLayout = createLayout();
      const trailingParagraphId = createEmbeddedNodeId();
      const doc = pageDocument([
        initialLayout,
        {
          type: "paragraph",
          attrs: { id: trailingParagraphId },
        },
      ]);
      const editor = createEditor(doc);
      const layoutPos = findFirstPos(editor, "layout");

      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, layoutPos)),
      );

      const clipboardData = new DataTransfer();
      const copyEvent = createClipboardEvent("copy", clipboardData);
      editor.view.dom.dispatchEvent(copyEvent);

      expect(copyEvent.defaultPrevented).toBe(true);
      expect(clipboardData.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(
        `"variant":"${name}"`,
      );

      const trailingPos = findNodePosById(editor, trailingParagraphId);
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, trailingPos + 1)),
      );

      const pasteEvent = createClipboardEvent("paste", clipboardData);
      editor.view.dom.dispatchEvent(pasteEvent);

      expect(pasteEvent.defaultPrevented).toBe(true);

      const layouts = findAllLayoutNodes(editor);
      expect(layouts).toHaveLength(2);
      expect(layouts[1]?.attrs["variant"]).toBe(name);
      expect(layouts[1]?.attrs["options"]).toEqual(expectedOptions);
      expect(layouts[1]?.textContent).toContain(expectedText);

      const firstIds = collectJsonIds(requirePresent(layouts[0]).toJSON());
      const pastedIds = collectJsonIds(requirePresent(layouts[1]).toJSON());
      expect(new Set(pastedIds).size).toBe(pastedIds.length);
      expect(pastedIds.some((id) => firstIds.includes(id))).toBe(false);

      expect(editor.commands.undo()).toBe(true);
      expect(findAllLayoutNodes(editor)).toHaveLength(1);
    },
  );
});

function createEditor(content: JSONContent): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);
  return editor;
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "flowclip0001" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing "${nodeType}" node.`);
  return found;
}

function findNodePosById(editor: Editor, id: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.attrs["id"] === id) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing node "${id}".`);
  return found;
}

function findAllLayoutNodes(editor: Editor) {
  const found: Array<ReturnType<typeof editor.state.doc.nodeAt>> = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "layout") found.push(node);
    return true;
  });
  return found.filter((node): node is NonNullable<typeof node> => node !== null);
}

function collectJsonIds(node: JSONContent): string[] {
  const id = typeof node.attrs?.["id"] === "string" ? [node.attrs["id"]] : [];
  return [...id, ...(node.content?.flatMap(collectJsonIds) ?? [])];
}

function setFirstText(root: JSONContent, type: string, text: string): void {
  const visit = (node: JSONContent): boolean => {
    if (node.type === type) {
      node.content = [{ type: "text", text }];
      return true;
    }
    for (const child of node.content ?? []) {
      if (visit(child)) return true;
    }
    return false;
  };
  if (!visit(root)) throw new Error(`Missing "${type}" node.`);
}
