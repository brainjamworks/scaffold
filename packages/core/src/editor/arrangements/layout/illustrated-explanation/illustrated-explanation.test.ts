// @vitest-environment happy-dom

import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { EditorContent } from "@tiptap/react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { ImageBlockNode } from "@/editor/blocks/media/image-block-node";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { describeLayoutContract } from "@/editor/testing";

import { createBuiltInLayoutAuthoringTestRegistry } from "@/editor/arrangements/layout/tests/authoring-fixtures";
import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { appendLayoutSectionAt, reorderLayoutSectionAt } from "../model/layout-commands";
import { createIllustratedExplanationContent } from "./illustrated-explanation-content";
import { illustratedExplanationLayoutDefinition } from "./illustrated-explanation-definition";
import { readIllustratedExplanationOptions } from "./illustrated-explanation-options";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

afterEach(() => {
  cleanup();
});

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: builtInLayoutRegistry,
  layoutAuthoringViews: createBuiltInLayoutAuthoringTestRegistry(),
  layoutId: "illustrated-explanation",
  expectsLayoutConfiguration: true,
  editorExtensions: [ImageBlockNode],
  expectedSurfaceClass: "sc-course-illustrated-explanation",
  expectedDescendantClasses: [
    "sc-course-illustrated-explanation__body",
    "sc-course-illustrated-explanation__section",
  ],
});

describe("illustrated-explanation layout", () => {
  it("creates editable narrative and nested image_block content with fresh stable ids", () => {
    const first = createIllustratedExplanationContent(undefined);
    const second = createIllustratedExplanationContent({
      mediaPosition: "start",
      proportion: "text-wide",
      surface: "tinted",
      appearance: "fade",
    });

    expect(first.attrs?.["variant"]).toBe("illustrated-explanation");
    expect(first.attrs?.["options"]).toEqual({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "none",
    });
    expect(second.attrs?.["options"]).toEqual({
      mediaPosition: "start",
      proportion: "text-wide",
      surface: "tinted",
      appearance: "fade",
    });

    const explanationSection = first.content?.[0];
    const mediaSection = first.content?.[1];
    expect(explanationSection?.attrs?.["role"]).toBe("explanation");
    expect(mediaSection?.attrs?.["role"]).toBe("media");
    expect(explanationSection?.content?.[0]?.content?.map((child) => child.type)).toEqual([
      "heading",
      "paragraph",
    ]);
    expect(mediaSection?.content?.[0]?.content?.map((child) => child.type)).toEqual([
      "image_block",
      "paragraph",
    ]);

    const firstIds = collectIds(first);
    const secondIds = collectIds(second);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
    expect(
      readIllustratedExplanationOptions({
        mediaPosition: "top",
        proportion: "giant",
        surface: 123,
        appearance: "zoom-in",
      }),
    ).toEqual({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "none",
    });
    expect(
      readIllustratedExplanationOptions({
        mediaPosition: "start",
        proportion: "balanced",
        surface: "tinted",
      }),
    ).toEqual({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "tinted",
      appearance: "none",
    });
  });

  it("is projected into the authoring insert catalog without a separate action list", () => {
    const action = authoringComposition.catalogues.inDocument.getById("illustrated-explanation");
    expect(action).toBeDefined();
    expect(action?.nodeType).toBe("layout");
    expect(action?.category).toBe("layout");
    expect(action?.boundedPlacement).toBeUndefined();
    expect(action?.content()).toMatchObject({
      type: "layout",
      attrs: { variant: "illustrated-explanation" },
    });
  });

  it("supports typing, appending sections, reordering, and undo/redo in a Flow Page", () => {
    const content = pageDocumentWithLayout(createIllustratedExplanationContent(undefined));
    const editor = new Editor({
      extensions: [
        ...createCourseDocumentAuthoringExtensions({
          editable: true,
          composition: authoringComposition,
        }),
        UndoRedo,
      ],
      content,
    });

    try {
      const layoutPos = findFirstPos(editor, "layout");
      const headingPos = findFirstPos(editor, "heading");
      const initialSectionIds = sectionIds(editor);

      editor.commands.insertContentAt(headingPos + 1, "How osmosis balances solute concentration");
      expect(editor.state.doc.textContent).toContain("How osmosis balances solute concentration");

      expect(appendLayoutSectionAt(editor, layoutPos, builtInLayoutRegistry)).toBe(true);
      expect(sectionIds(editor)).toHaveLength(3);

      const firstSectionPos = findFirstPos(editor, "section");
      expect(reorderLayoutSectionAt(editor, firstSectionPos, layoutPos, 1)).toBe(true);
      const afterReorder = sectionIds(editor);
      expect(afterReorder[0]).toBe(initialSectionIds[1]);
      expect(afterReorder[1]).toBe(initialSectionIds[0]);

      expect(editor.commands.undo()).toBe(true);
      expect(sectionIds(editor).slice(0, 2)).toEqual(initialSectionIds);

      expect(editor.commands.redo()).toBe(true);
      expect(sectionIds(editor)).toEqual(afterReorder);
    } finally {
      editor.destroy();
    }
  });

  it("renders the learner runtime view with missing-image resilience and zero authoring chrome", async () => {
    const layout = createIllustratedExplanationContent({
      mediaPosition: "start",
      proportion: "media-wide",
      surface: "tinted",
    });
    const heading = layout.content?.[0]?.content?.[0]?.content?.[0];
    if (heading) {
      heading.content = [{ type: "text", text: "Illustrated explanation runtime heading" }];
    }
    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({
        composition: runtimeComposition,
      }),
      content: pageDocumentWithLayout(layout),
    });

    try {
      render(createElement(EditorContent, { editor }));

      await waitFor(() => {
        expect(
          document.body.querySelector(
            '[data-node="layout"][data-definition="illustrated-explanation"]',
          ),
        ).not.toBeNull();
        expect(document.body.querySelector('[data-image-state="missing"]')).not.toBeNull();
      });

      const root = document.body.querySelector(".sc-course-illustrated-explanation");
      expect(root?.getAttribute("data-media-position")).toBe("start");
      expect(root?.getAttribute("data-proportion")).toBe("media-wide");
      expect(root?.getAttribute("data-surface-style")).toBe("tinted");
      expect(root?.getAttribute("data-flow-appearance")).toBe("none");
      expect(root?.hasAttribute("data-flow-reveal-target")).toBe(false);
      expect(root?.hasAttribute("data-flow-reveal-state")).toBe(false);
      expect(document.body.textContent).toContain("Illustrated explanation runtime heading");
      expect(document.body.querySelector('[data-image-state="missing"]')).not.toBeNull();
      expect(document.body.querySelector("[data-authoring-frame]")).toBeNull();
      expect(document.body.querySelector("[data-layout-add-ghost]")).toBeNull();
      expect(document.body.querySelector("[data-layout-section-menu-trigger]")).toBeNull();
      expect(document.body.querySelector("[data-authoring-move-handle]")).toBeNull();
      expect(document.body.querySelector("[data-flow-appearance-preview-trigger]")).toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("marks reveal targets in runtime for stagger appearance without pre-hiding before observer startup", async () => {
    const layout = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "stagger",
    });
    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({
        composition: runtimeComposition,
      }),
      content: pageDocumentWithLayout(layout),
    });

    try {
      render(createElement(EditorContent, { editor }));

      await waitFor(() => {
        expect(document.body.querySelector(".sc-course-illustrated-explanation")).not.toBeNull();
      });

      const root = document.body.querySelector(".sc-course-illustrated-explanation");
      expect(root?.getAttribute("data-flow-appearance")).toBe("stagger");
      expect(root?.hasAttribute("data-flow-reveal-target")).toBe(true);
      expect(root?.hasAttribute("data-flow-reveal-state")).toBe(false);
      expect(root?.querySelectorAll("[data-flow-reveal-item]")).toHaveLength(2);
    } finally {
      editor.destroy();
    }
  });

  it("orders media placement Left then Right with consistent labels and distinct left/right icons", () => {
    const placement = illustratedExplanationLayoutDefinition.configuration.controls.find(
      (control) => control.name === "mediaPosition",
    );
    expect(placement?.kind).toBe("select");
    if (placement?.kind !== "select") return;
    expect(
      placement.options?.map((option) => ({ value: option.value, label: option.label })),
    ).toEqual([
      { value: "start", label: "Left" },
      { value: "end", label: "Right" },
    ]);
    expect(placement.options?.[0]?.icon).toBeDefined();
    expect(placement.options?.[1]?.icon).toBeDefined();
    expect(placement.options?.[0]?.icon).not.toBe(placement.options?.[1]?.icon);
  });
});

function pageDocumentWithLayout(layout: JSONContent): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected page surface.");
  surface.content = [layout];
  return document;
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing node "${nodeType}".`);
  return found;
}

function sectionIds(editor: Editor): string[] {
  const ids: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "section" && typeof node.attrs["id"] === "string") {
      ids.push(node.attrs["id"]);
    }
    return true;
  });
  return ids;
}

function collectIds(node: JSONContent): string[] {
  const id = typeof node.attrs?.["id"] === "string" ? [node.attrs["id"]] : [];
  return [...id, ...(node.content?.flatMap(collectIds) ?? [])];
}
