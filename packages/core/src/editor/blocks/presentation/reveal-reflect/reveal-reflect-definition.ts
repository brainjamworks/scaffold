import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react";
import {
  RevealReflectDataSchema,
  RevealReflectLearnerActivityDataSchema,
} from "@scaffold/contracts";

import { defineBlock, defineLearnerActivityCapability } from "@/editor/blocks/block-definition";
import { defineConfiguration } from "@/editor/configuration/definition";

import {
  REVEAL_REFLECT_BLOCK_ID,
  REVEAL_REFLECT_NODE,
  REVEAL_REFLECT_PROMPT_NODE,
  REVEAL_REFLECT_REVEAL_NODE,
  createRevealReflectContent,
} from "./content";

export const revealReflectBlockDefinition = defineBlock({
  nodeType: REVEAL_REFLECT_NODE,
  title: "Reveal & Reflect",
  capabilities: {
    learnerActivity: defineLearnerActivityCapability({
      activityKind: "reveal_reflect",
      stateSchema: RevealReflectLearnerActivityDataSchema,
      initialData: () => ({ reflection: "", revealed: false }),
      graded: false,
    }),
  },
  configuration: defineConfiguration({
    attr: "data",
    schema: RevealReflectDataSchema,
    sheet: {
      title: "Reveal & Reflect settings",
      defaultOpenSections: ["behavior"],
      sections: [{ id: "behavior", title: "Behavior" }],
    },
    controls: [
      {
        kind: "boolean",
        name: "requireReflectionBeforeReveal",
        label: "Require reflection before reveal",
        presentation: "switch",
        placement: { sheet: { section: "behavior" } },
      },
      {
        kind: "boolean",
        name: "showReset",
        label: "Show reset",
        presentation: "switch",
        placement: { sheet: { section: "behavior" } },
      },
    ],
  }),
  frame: {
    resizable: true,
    resizeMode: "responsive",
  },
  placeholders: {
    [REVEAL_REFLECT_PROMPT_NODE]: "Write a reflection prompt for learners",
    [REVEAL_REFLECT_REVEAL_NODE]: "Write the model insight revealed to learners",
  },
  insert: {
    id: REVEAL_REFLECT_BLOCK_ID,
    category: "activity",
    title: "Reveal & Reflect",
    description: "A reflection prompt with an ungraded revealable model insight",
    icon: Lightbulb,
    keywords: ["reveal", "reflect", "reflection", "insight", "prompt", "self-check", "activity"],
    content: () => createRevealReflectContent(),
  },
});
