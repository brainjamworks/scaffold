import { SelectionBackgroundIcon as SelectionBackground } from "@phosphor-icons/react";
import {
  PortableSceneV1Schema,
  formatPortableSceneDiagnostic,
  validatePortableScene,
} from "@scaffold/contracts";

import { updateNodeSettingsChecked } from "@/document/model/commands/settings";
import { defineBlock } from "@/editor/blocks/block-definition";
import { defineConfiguration } from "@/editor/configuration/definition";
import type { SettingsSheetApplyInput } from "@/editor/configuration/settings-sheet";

import {
  CREATIVE_SCENE_INSERT_ID,
  CREATIVE_SCENE_NODE,
  CreativeSceneSettingsDraftSchema,
  createDefaultCreativeSceneSettingsDraft,
  createStarterCreativeSceneNodeJson,
  creativeSceneToSettingsDraft,
  updateCreativeSceneMetadata,
} from "./content";
import { creativeSceneDocumentTree } from "./creative-scene-document-tree";

function applyCreativeSceneSettings({ tr, target, attr, value }: SettingsSheetApplyInput) {
  if (attr !== "data") {
    return {
      ok: false as const,
      issue: {
        code: "invalid_creative_scene_settings_attr",
        message: "Creative scene settings must write to data.",
      },
    };
  }

  const parsedDraft = CreativeSceneSettingsDraftSchema.safeParse(value);
  if (!parsedDraft.success) {
    return {
      ok: false as const,
      issue: {
        code: "invalid_creative_scene_settings_draft",
        message: parsedDraft.error.issues[0]?.message ?? "Invalid creative scene settings.",
      },
    };
  }

  const currentScene = validatePortableScene(target.node.attrs["data"]);
  if (!currentScene.ok) {
    return {
      ok: false as const,
      issue: {
        code: "invalid_creative_scene_data",
        message: currentScene.diagnostics.map(formatPortableSceneDiagnostic).join("; "),
      },
    };
  }

  const updated = updateCreativeSceneMetadata(currentScene.value, {
    accessibleName: parsedDraft.data.accessibleName,
    accessibleDescription: parsedDraft.data.accessibleDescription,
  });
  if (!updated.ok) {
    return {
      ok: false as const,
      issue: {
        code: "invalid_creative_scene_data",
        message: updated.diagnostics.map(formatPortableSceneDiagnostic).join("; "),
      },
    };
  }

  const nodeId = target.node.attrs["id"];
  if (typeof nodeId !== "string") {
    return {
      ok: false as const,
      issue: {
        code: "missing_creative_scene_target_id",
        message: "The creative scene target has no stable id.",
      },
    };
  }

  return updateNodeSettingsChecked({
    tr,
    nodeId,
    nodeType: target.node.type.name,
    attr,
    schema: PortableSceneV1Schema,
    value: updated.value,
  });
}

export const creativeSceneBlockDefinition = defineBlock({
  nodeType: CREATIVE_SCENE_NODE,
  title: "Creative scene",
  documentTree: creativeSceneDocumentTree,
  configuration: defineConfiguration({
    attr: "data",
    schema: PortableSceneV1Schema,
    editSchema: CreativeSceneSettingsDraftSchema,
    createInitialDraft: createDefaultCreativeSceneSettingsDraft,
    toDraft: creativeSceneToSettingsDraft,
    apply: applyCreativeSceneSettings,
    sheet: {
      title: "Creative scene settings",
      defaultOpenSections: ["accessibility"],
      sections: [{ id: "accessibility", title: "Scene metadata" }],
    },
    controls: [
      {
        kind: "text",
        name: "accessibleName",
        label: "Scene title",
        placeholder: "Describe this interactive scene",
        placement: { sheet: { section: "accessibility" } },
      },
      {
        kind: "text",
        name: "accessibleDescription",
        label: "Accessible description",
        placeholder: "Explain what learners inspect in this scene",
        placement: { sheet: { section: "accessibility" } },
      },
    ],
  }),
  frame: {
    resizable: true,
    resizeMode: "responsive",
  },
  boundedPlacement: "fill",
  insert: {
    id: CREATIVE_SCENE_INSERT_ID,
    category: "media",
    title: "Creative scene",
    description: "Interactive visual scene with hotspots, notes, and motion",
    icon: SelectionBackground,
    keywords: ["scene", "creative", "interactive", "diagram", "hotspot", "stage"],
    content: createStarterCreativeSceneNodeJson,
  },
});
