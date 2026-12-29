import type { ImageBlockAttrs } from "@scaffold/contracts";
import { selectableChoiceBodyContent } from "@/editor/assessment/shared/model/selectable-choice-body";
import type { DOMSerializer, Node as PMNode } from "@tiptap/pm/model";

import { parseSelectableChoiceMedia } from "@/schemas/shared";
import { serializeStaticRichTextHtml } from "@/editor/rich-text/static/render-rich-text";

export interface SelectableChoiceCourseChoice {
  readonly id: string;
  readonly html: string;
  readonly label: string;
  readonly media?: ImageBlockAttrs | null;
}

export interface SelectableChoiceCourseContent {
  readonly choices: readonly SelectableChoiceCourseChoice[];
}

export function selectableChoiceCourseContentFromProseMirror(
  group: PMNode,
  serializer: DOMSerializer,
): SelectableChoiceCourseContent {
  const choices: SelectableChoiceCourseChoice[] = [];
  group.forEach((choice) => {
    if (choice.type.name !== "selectable_choice") return;
    const id = choice.attrs["id"];
    if (typeof id !== "string" || !id.trim()) return;
    const body = selectableChoiceBodyContent(choice);
    const media = parseSelectableChoiceMedia(choice.attrs["media"]);
    choices.push({
      id,
      html: serializeStaticRichTextHtml(serializer, body),
      label: body.textBetween(0, body.size, " ").trim(),
      ...(media ? { media } : {}),
    });
  });
  return { choices };
}
