import { describe, expect, it } from "vite-plus/test";

import { defineLayout } from "@/editor/arrangements/layout/model/layout-definition";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { fillBlanksBlockDefinition } from "@/editor/blocks/assessment/fill-blanks/fill-blanks-definition";
import { galleryDefinition } from "@/editor/blocks/figure-composition/gallery/gallery-definition";
import { flashcardBlockDefinition } from "@/editor/blocks/presentation/flashcard/flashcard-definition";
import { processFlowBlockDefinition } from "@/editor/blocks/presentation/process-flow/process-flow-definition";
import { roadmapBlockDefinition } from "@/editor/blocks/presentation/roadmap/roadmap-definition";
import { timelineBlockDefinition } from "@/editor/blocks/presentation/timeline/timeline-definition";
import type { QuickMenuDefinition } from "@/editor/configuration/quick-menu";
import type { NodeSettingsSheetDefinition } from "@/editor/configuration/settings-sheet";

interface IconBubbleMenuContract {
  label: string;
  quickMenu: QuickMenuDefinition | undefined;
  settingsSheet: NodeSettingsSheetDefinition | undefined;
}

const layoutDefinitions = [
  defineLayout(accordionLayoutDefinition),
  defineLayout(tabsLayoutDefinition),
];

const blockDefinitions = [
  fillBlanksBlockDefinition,
  galleryDefinition,
  flashcardBlockDefinition,
  processFlowBlockDefinition,
  roadmapBlockDefinition,
  timelineBlockDefinition,
];

const contracts: IconBubbleMenuContract[] = [
  ...blockDefinitions.map((definition) => ({
    label: definition.nodeType,
    quickMenu: definition.quickMenu,
    settingsSheet: definition.settingsSheet,
  })),
  ...layoutDefinitions.map((definition) => ({
    label: definition.id,
    quickMenu: definition.quickMenu,
    settingsSheet: definition.settingsSheet,
  })),
];

describe("block and layout icon bubble menu contracts", () => {
  it("keeps Timeline presentation and alignment segmented and the axis an icon toggle", () => {
    expect(timelineBlockDefinition.quickMenu?.controls).toMatchObject([
      {
        kind: "select",
        name: "presentation",
        presentation: "segmented",
        options: [{ value: "vertical" }, { value: "carousel" }],
      },
      {
        kind: "select",
        name: "alignment",
        presentation: "segmented",
        options: [{ value: "alternate" }, { value: "left" }, { value: "right" }],
      },
      { kind: "boolean", name: "showAxis", presentation: "icon-toggle" },
    ]);
  });

  for (const contract of contracts) {
    it(`${contract.label} uses icons in the bubble and full controls in the sheet`, () => {
      expect(contract.quickMenu).toBeDefined();
      expect(contract.settingsSheet).toBeDefined();

      const sheetFieldNames =
        contract.settingsSheet?.sections.flatMap((section) =>
          section.items.flatMap((item) =>
            item.kind === "directChildCollection" ? [] : [item.name],
          ),
        ) ?? [];

      for (const control of contract.quickMenu?.controls ?? []) {
        expect(sheetFieldNames).toContain(control.name);

        if (control.kind === "boolean") {
          expect(control.presentation).toBe("icon-toggle");
          expect(control.icon).toBeDefined();
        }

        if (control.kind === "select" && control.presentation === "segmented") {
          expect(control.options?.length).toBeGreaterThan(0);
          for (const option of control.options ?? []) {
            expect(option.icon).toBeDefined();
          }
        }
      }
    });
  }
});
