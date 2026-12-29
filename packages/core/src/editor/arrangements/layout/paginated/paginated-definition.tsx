import { BookOpenTextIcon as BookOpenText } from "@phosphor-icons/react";
import { PRESENTATION_VISUAL_ACTION_IDS } from "@/document/model/document-tree/definition";
import type { LayoutDefinition } from "../model/layout-definition";
import { hiddenLayoutSectionDocumentTree } from "../shared/model/layout-semantic-publication";
import { createPaginatedContent, createPaginatedPage } from "./paginated-content";

export const paginatedLayoutDefinition = {
  id: "paginated",
  title: "Paginated",
  description: "Split content into sequential pages",
  icon: BookOpenText,
  boundedPlacement: "fill",
  keywords: ["pages", "pagination", "book", "sequence"],
  documentTree: hiddenLayoutSectionDocumentTree,
  control: {
    semanticChildren: {
      section: {
        events: [{ type: "selected", label: "Selected" }],
        states: [
          {
            key: "selected",
            label: "Selected",
            valueType: { kind: "boolean" },
          },
        ],
        commands: [{ type: "select", label: "Select" }],
      },
    },
  },
  section: {
    label: "Page",
    addLabel: "Add page",
    documentTree: {
      presentation: {
        actionIds: PRESENTATION_VISUAL_ACTION_IDS,
        // Page selection names the complete target state, so seek can replay it after baseline restore.
        reconstructableCommandTypes: ["select"],
      },
    },
    create: ({ index }) => createPaginatedPage(index),
  },
  createContent: (input) => createPaginatedContent(input?.options),
} satisfies LayoutDefinition;
