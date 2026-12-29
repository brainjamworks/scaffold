import { validatePortableScene } from "@scaffold/contracts";

import type {
  DocumentTreeDefinition,
  DocumentTreeItemDescriber,
} from "@/document/model/document-tree";
import { normalizeSemanticLabel } from "@/document/model/document-tree/semantic-labels";

const CREATIVE_SCENE_FALLBACK_LABEL = "Creative scene";

const describeCreativeScene: DocumentTreeItemDescriber = ({ owner }) => {
  const validated = validatePortableScene(owner.attrs["data"]);
  if (!validated.ok) {
    return Object.freeze({
      label: CREATIVE_SCENE_FALLBACK_LABEL,
    });
  }

  const label = normalizeSemanticLabel(
    validated.value.accessibleName,
    CREATIVE_SCENE_FALLBACK_LABEL,
  );
  const summary = normalizeSemanticLabel(validated.value.accessibleDescription, "");

  return Object.freeze({
    label,
    ...(summary.length > 0 ? { summary } : {}),
  });
};

export const creativeSceneDocumentTree: DocumentTreeDefinition = Object.freeze({
  describe: describeCreativeScene,
});
