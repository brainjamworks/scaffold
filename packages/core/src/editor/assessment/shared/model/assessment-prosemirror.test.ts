import { Editor, Node, type JSONContent } from "@tiptap/core";
import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { countAssessmentHints, findAncestorAssessmentBlockId } from "./assessment-prosemirror";

const documentNode = Node.create({
  name: "doc",
  topNode: true,
  content: "block+",
});

const textNode = Node.create({
  name: "text",
  group: "inline",
});

const ownerNode = Node.create({
  name: "assessment_owner",
  group: "block",
  content: "block+",
  addAttributes: () => ({ id: { default: null } }),
});

const childNode = Node.create({
  name: "assessment_child",
  group: "block",
  atom: true,
});

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function createEditor(content?: JSONContent): Editor {
  const editor = new Editor({
    extensions: [documentNode, textNode, ownerNode, childNode],
    content: content ?? {
      type: "doc",
      content: [
        {
          type: "assessment_owner",
          attrs: { id: "problem-one" },
          content: [{ type: "assessment_child" }],
        },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function positionOf(editor: Editor, nodeType: string): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found === null && node.type.name === nodeType) found = pos;
  });
  if (found === null) throw new Error(`expected ${nodeType} in test document`);
  return found;
}

describe("findAncestorAssessmentBlockId", () => {
  it("returns the nearest matching assessment ancestor id", () => {
    const editor = createEditor();

    expect(findAncestorAssessmentBlockId(editor, 1, ["assessment_owner"])).toBe("problem-one");
  });

  it("supports a node matcher and prefers the nearest matching ancestor", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "assessment_owner",
          attrs: { id: "outer-problem" },
          content: [
            {
              type: "assessment_owner",
              attrs: { id: "inner-problem" },
              content: [{ type: "assessment_child" }],
            },
          ],
        },
      ],
    });

    expect(
      findAncestorAssessmentBlockId(
        editor,
        positionOf(editor, "assessment_child"),
        (node) => node.type.name === "assessment_owner",
      ),
    ).toBe("inner-problem");
  });

  it.each([undefined, -1, Number.NaN, 99])("returns null for invalid position %s", (position) => {
    const editor = createEditor();

    expect(findAncestorAssessmentBlockId(editor, position, ["assessment_owner"])).toBeNull();
  });

  it("returns null when no ancestor matches", () => {
    const editor = createEditor();

    expect(findAncestorAssessmentBlockId(editor, 1, ["other_owner"])).toBeNull();
  });

  it.each([null, " "])("returns null for a %s ancestor id", (id) => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "assessment_owner",
          attrs: { id },
          content: [{ type: "assessment_child" }],
        },
      ],
    });

    expect(findAncestorAssessmentBlockId(editor, 1, ["assessment_owner"])).toBeNull();
  });
});

describe("countAssessmentHints", () => {
  it("counts hints nested under the structural action group", () => {
    const block = fixtureNode("mcq", [
      fixtureNode("assessment_prompt"),
      fixtureNode("assessment_choices_group"),
      fixtureNode("assessment_actions_group", [
        fixtureNode("assessment_hints_group", [
          fixtureNode("assessment_hint"),
          fixtureNode("assessment_hint"),
        ]),
        fixtureNode("assessment_summary_feedback"),
      ]),
    ]);

    expect(countAssessmentHints(block)).toBe(2);
  });
});

const hintCountSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: {},
    mcq: { group: "block", content: "block*" },
    assessment_prompt: { group: "block" },
    assessment_choices_group: { group: "block" },
    assessment_actions_group: { group: "block", content: "block*" },
    assessment_hints_group: { group: "block", content: "block*" },
    assessment_hint: { group: "block" },
    assessment_summary_feedback: { group: "block" },
  },
});

function fixtureNode(typeName: string, children: ProseMirrorNode[] = []): ProseMirrorNode {
  return hintCountSchema.node(typeName, null, children);
}
