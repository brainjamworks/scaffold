import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";

import type { DocumentTreeSnapshot } from "@/document/model/document-tree";
import { tryGetRuntimeSemanticDocumentSourceForState } from "@/runtime/foundation/runtime-semantic-document";
import { createSemanticPresentationTargetDecorations } from "@/runtime/presentation/visual/runtime-visual-target-eligibility";

import {
  CourseTableCellNode,
  CourseTableHeaderNode,
  CourseTableRowNode,
  createCourseTableNode,
} from "./extensions";

import "./Table.css";

const tableRuntimePresentationTargetsPluginKey = new PluginKey("tableRuntimePresentationTargets");

export function createTablePresentationTargetDecorations(
  doc: ProseMirrorNode,
  semantics: DocumentTreeSnapshot,
  tableNodeName = "table",
): DecorationSet {
  return createSemanticPresentationTargetDecorations({
    doc,
    semantics,
    match: (item) => item.kind === "block" && item.nodeType === tableNodeName,
    targetKindLabel: "table",
  });
}

const CourseTableRuntimeNode = createCourseTableNode({
  proseMirrorPlugins: (tableNodeName) => {
    let cachedDoc: ProseMirrorNode | null = null;
    let cachedSemantics: DocumentTreeSnapshot | null = null;
    let cachedDecorations: DecorationSet = DecorationSet.empty;

    return [
      new Plugin({
        key: tableRuntimePresentationTargetsPluginKey,
        view() {
          return {
            destroy() {
              cachedDoc = null;
              cachedSemantics = null;
              cachedDecorations = DecorationSet.empty;
            },
          };
        },
        props: {
          decorations: (state) => {
            const semanticSource = tryGetRuntimeSemanticDocumentSourceForState(state);
            if (!semanticSource) return DecorationSet.empty;
            const { semantics } = semanticSource;
            if (cachedDoc !== state.doc || cachedSemantics !== semantics) {
              cachedDoc = state.doc;
              cachedSemantics = semantics;
              cachedDecorations = createTablePresentationTargetDecorations(
                state.doc,
                semantics,
                tableNodeName,
              );
            }
            return cachedDecorations;
          },
        },
      }),
    ];
  },
});

export const TableRuntimeExtension = Extension.create({
  name: "table_runtime_bundle",

  addExtensions() {
    return [CourseTableRowNode, CourseTableHeaderNode, CourseTableCellNode, CourseTableRuntimeNode];
  },
});
