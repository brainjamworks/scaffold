import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";

import type { DocumentTreeSnapshot } from "@/document/model/document-tree";
import { tryGetRuntimeSemanticDocumentSourceForState } from "@/runtime/foundation/runtime-semantic-document";
import { createSemanticPresentationTargetDecorations } from "@/runtime/presentation/visual/runtime-visual-target-eligibility";

export const RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME =
  "runtimeRichTextPresentationTargets";

const runtimeRichTextPresentationTargetsPluginKey = new PluginKey(
  RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME,
);

export function createRichTextPresentationTargetDecorations(
  doc: ProseMirrorNode,
  semantics: DocumentTreeSnapshot,
): DecorationSet {
  return createSemanticPresentationTargetDecorations({
    doc,
    semantics,
    match: (item) => item.kind === "rich-text",
    targetKindLabel: "rich-text",
  });
}

export function createRuntimeRichTextPresentationTargetsExtension() {
  return Extension.create({
    name: RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME,

    addProseMirrorPlugins() {
      let cachedDoc: ProseMirrorNode | null = null;
      let cachedSemantics: DocumentTreeSnapshot | null = null;
      let cachedDecorations: DecorationSet = DecorationSet.empty;

      return [
        new Plugin({
          key: runtimeRichTextPresentationTargetsPluginKey,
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
            decorations(state) {
              const semanticSource = tryGetRuntimeSemanticDocumentSourceForState(state);
              if (!semanticSource) {
                throw new Error(
                  "Runtime Semantic Document extension is not installed for this editor",
                );
              }
              const { semantics } = semanticSource;
              if (cachedDoc !== state.doc || cachedSemantics !== semantics) {
                cachedDoc = state.doc;
                cachedSemantics = semantics;
                cachedDecorations = createRichTextPresentationTargetDecorations(
                  state.doc,
                  semantics,
                );
              }
              return cachedDecorations;
            },
          },
        }),
      ];
    },
  });
}
