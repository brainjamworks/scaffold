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
import { createScaffoldDocumentContent } from "@/format/artifact";
import { describeLayoutContract } from "@/editor/testing";

import { createBuiltInLayoutAuthoringTestRegistry } from "@/editor/arrangements/layout/tests/authoring-fixtures";
import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { appendLayoutSectionAt, reorderLayoutSectionAt } from "../model/layout-commands";
import { createEditorialLeadContent } from "./editorial-lead-content";
import { readEditorialLeadOptions } from "./editorial-lead-options";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

afterEach(() => {
  cleanup();
});

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: builtInLayoutRegistry,
  layoutAuthoringViews: createBuiltInLayoutAuthoringTestRegistry(),
  layoutId: "editorial-lead",
  expectsLayoutConfiguration: true,
  expectedSurfaceClass: "sc-course-editorial-lead",
  expectedDescendantClasses: [
    "sc-course-editorial-lead__rule",
    "sc-course-editorial-lead__body",
    "sc-course-editorial-lead__section",
  ],
});

describe("editorial-lead layout", () => {
  it("creates editable nested heading and deck content with fresh stable ids and no fixed text settings", () => {
    const first = createEditorialLeadContent(undefined);
    const second = createEditorialLeadContent({
      tone: "accent",
      alignment: "center",
      appearance: "stagger",
    });

    expect(first.attrs?.["variant"]).toBe("editorial-lead");
    expect(first.attrs?.["options"]).toEqual({
      tone: "default",
      alignment: "start",
      appearance: "none",
    });
    expect(second.attrs?.["options"]).toEqual({
      tone: "accent",
      alignment: "center",
      appearance: "stagger",
    });

    const leadSection = first.content?.[0];
    const supportingSection = first.content?.[1];
    expect(leadSection?.attrs?.["role"]).toBe("lead");
    expect(supportingSection?.attrs?.["role"]).toBe("supporting");
    expect(leadSection?.content?.[0]?.type).toBe("layer");
    expect(leadSection?.content?.[0]?.content?.map((child) => child.type)).toEqual([
      "heading",
      "paragraph",
    ]);
    expect(supportingSection?.content?.[0]?.content?.map((child) => child.type)).toEqual([
      "paragraph",
    ]);

    const firstIds = collectIds(first);
    const secondIds = collectIds(second);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
    expect(
      readEditorialLeadOptions({ tone: "invalid", alignment: 42, appearance: "bounce" }),
    ).toEqual({
      tone: "default",
      alignment: "start",
      appearance: "none",
    });
    expect(readEditorialLeadOptions({ tone: "subtle", alignment: "center" })).toEqual({
      tone: "subtle",
      alignment: "center",
      appearance: "none",
    });
    expect(
      readEditorialLeadOptions({ tone: "default", alignment: "start", appearance: "fade" }),
    ).toEqual({
      tone: "default",
      alignment: "start",
      appearance: "fade",
    });
  });

  it("is projected into the authoring insert catalog without a separate action list", () => {
    const action = authoringComposition.catalogues.inDocument.getById("editorial-lead");
    expect(action).toBeDefined();
    expect(action?.nodeType).toBe("layout");
    expect(action?.category).toBe("layout");
    expect(action?.boundedPlacement).toBeUndefined();
    expect(action?.content()).toMatchObject({
      type: "layout",
      attrs: { variant: "editorial-lead" },
    });
  });

  it("supports typing, appending sections, reordering, and undo/redo in a Flow Page", () => {
    const content = pageDocumentWithLayout(createEditorialLeadContent(undefined));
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

      editor.commands.insertContentAt(headingPos + 1, "Designing clear Flow lessons");
      expect(editor.state.doc.textContent).toContain("Designing clear Flow lessons");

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

  it("renders the learner runtime view without authoring chrome", async () => {
    const layout = createEditorialLeadContent({ tone: "accent", alignment: "start" });
    const heading = layout.content?.[0]?.content?.[0]?.content?.[0];
    if (heading) {
      heading.content = [{ type: "text", text: "Editorial runtime headline" }];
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
          document.body.querySelector('[data-node="layout"][data-definition="editorial-lead"]'),
        ).not.toBeNull();
      });

      const root = document.body.querySelector(".sc-course-editorial-lead");
      expect(root?.getAttribute("data-tone")).toBe("accent");
      expect(root?.getAttribute("data-alignment")).toBe("start");
      expect(root?.getAttribute("data-flow-appearance")).toBe("none");
      expect(root?.hasAttribute("data-flow-reveal-target")).toBe(false);
      expect(root?.hasAttribute("data-flow-reveal-state")).toBe(false);
      expect(document.body.textContent).toContain("Editorial runtime headline");
      expect(document.body.querySelector("[data-authoring-frame]")).toBeNull();
      expect(document.body.querySelector("[data-layout-add-ghost]")).toBeNull();
      expect(document.body.querySelector("[data-layout-section-menu-trigger]")).toBeNull();
      expect(document.body.querySelector("[data-authoring-move-handle]")).toBeNull();
      expect(document.body.querySelector("[data-flow-appearance-preview-trigger]")).toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("exposes reveal target attrs in runtime without pre-hiding content before observer startup", async () => {
    const layout = createEditorialLeadContent({
      tone: "subtle",
      alignment: "start",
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
        expect(document.body.querySelector(".sc-course-editorial-lead")).not.toBeNull();
      });

      const root = document.body.querySelector(".sc-course-editorial-lead");
      expect(root?.getAttribute("data-flow-appearance")).toBe("stagger");
      expect(root?.hasAttribute("data-flow-reveal-target")).toBe(true);
      expect(root?.hasAttribute("data-flow-reveal-state")).toBe(false);
      expect(root?.querySelectorAll("[data-flow-reveal-item]")).toHaveLength(2);
    } finally {
      editor.destroy();
    }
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
