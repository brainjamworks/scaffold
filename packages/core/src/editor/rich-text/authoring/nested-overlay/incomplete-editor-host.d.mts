import type { Editor } from "@tiptap/core";
import type { ReactElement } from "react";

export function incompleteEditorHost(editor: Editor, missing: "schema" | "view"): ReactElement;
