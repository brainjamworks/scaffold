// @vitest-environment happy-dom

import { CheckSquareIcon } from "@phosphor-icons/react";
import { Editor } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import {
  builtInLayoutDefinitions,
  builtInLayoutRegistry,
} from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import {
  createLayoutInsertAction,
  type LayoutDefinition,
} from "@/editor/arrangements/layout/model/layout-definition";
import { createLayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import { createLayoutAuthoringViewRegistry } from "@/editor/arrangements/layout/authoring/layout-view-registry";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { AUTHORING_FRAME_ATTR } from "@/editor/interactions/dom/authoring-frame";
import { defineConfiguration } from "@/editor/configuration/definition";
import { describeLayoutContract } from "@/editor/testing";
import { assertLayoutContract } from "@/editor/testing/layout-contract";
import { DefaultLayoutContent } from "@/editor/arrangements/layout/authoring/default-layout-content";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createBlankLayer } from "@/document/model/layers/layer-construction";
const TestLayoutOptionsSchema = z.object({
  label: z.string().default(""),
});

const TestSectionOptionsSchema = z.object({
  label: z.string().default(""),
});

const testContractLayoutDefinition = {
  id: "test-contract-layout",
  title: "Contract layout",
  description: "A layout used by contract harness tests",
  icon: CheckSquareIcon,
  configuration: defineConfiguration({
    attr: "options",
    schema: TestLayoutOptionsSchema,
    controls: [],
  }),
  section: {
    label: "section",
    addLabel: "Add section",
    configuration: defineConfiguration({
      attr: "options",
      schema: TestSectionOptionsSchema,
      controls: [],
    }),
    create: ({ index }) => ({
      type: "section",
      attrs: {
        id: index === 0 ? "AbCdEf123_--" : "BcDeFg234_--",
        label: `Section ${index + 1}`,
        options: { label: `Section ${index + 1}` },
      },
      content: [createBlankLayer()],
    }),
  },
  createContent: () => ({
    type: "layout",
    attrs: {
      id: "LmNoPq123_--",
      variant: "test-contract-layout",
      options: { label: "Contract layout" },
    },
    content: [
      {
        type: "section",
        attrs: {
          id: "AbCdEf123_--",
          label: "Section 1",
          options: { label: "Section 1" },
        },
        content: [createBlankLayer()],
      },
    ],
  }),
} satisfies LayoutDefinition;

const testContractLayoutRegistry = createLayoutRegistry([testContractLayoutDefinition]);
const testContractLayoutAuthoringViewRegistry = createLayoutAuthoringViewRegistry(
  testContractLayoutRegistry,
  [{ id: testContractLayoutDefinition.id, layout: DefaultLayoutContent }],
);

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: testContractLayoutRegistry,
  layoutAuthoringViews: testContractLayoutAuthoringViewRegistry,
  layoutId: "test-contract-layout",
  expectsLayoutConfiguration: true,
  expectsSectionConfiguration: true,
});

describe("layout contract assertions", () => {
  it("keeps custom contract definitions isolated from other registries", () => {
    const secondRegistry = createLayoutRegistry(builtInLayoutDefinitions);

    expect(testContractLayoutRegistry.getById(testContractLayoutDefinition.id)).toBeDefined();
    expect(secondRegistry.getById(testContractLayoutDefinition.id)).toBeUndefined();
    expect(builtInLayoutRegistry.getById(testContractLayoutDefinition.id)).toBeUndefined();
  });

  it("reports layout stable id violations", () => {
    expect(() =>
      assertLayoutContract({
        blockDefinitions: builtInBlockRegistry,
        layoutDefinitions: testContractLayoutRegistry,
        layoutAuthoringViews: testContractLayoutAuthoringViewRegistry,
        layoutId: "test-contract-layout",
        contentOverride: {
          type: "layout",
          attrs: {
            id: "not-an-opaque-stable-id",
            variant: "test-contract-layout",
          },
          content: [
            {
              type: "section",
              attrs: { id: "AbCdEf123_--" },
              content: [createBlankLayer()],
            },
          ],
        },
      }),
    ).toThrow(/stable id/i);
  });

  it("renders explicit authoring frames for every registered layout", async () => {
    const definitions = builtInLayoutRegistry.definitions;

    for (const definition of definitions) {
      const editor = createUniversalLayoutContractEditor();
      try {
        const action = createLayoutInsertAction(definition);
        const node = editor.schema.nodeFromJSON(action.content());
        node.check();

        const layoutId = node.attrs["id"];
        expect(layoutId, definition.id).toEqual(expect.any(String));

        const sectionIds: string[] = [];
        node.forEach((child) => {
          if (child.type.name !== "section") return;
          if (typeof child.attrs["id"] === "string") {
            sectionIds.push(child.attrs["id"]);
          }
        });
        expect(sectionIds.length, definition.id).toBeGreaterThan(0);

        const pageContent = createScaffoldDocumentContent({ mode: "page" });
        const surface = pageContent.content?.[0]?.content?.[0];
        if (surface?.type !== "surface") throw new Error("Expected a blank page Surface.");
        surface.content = [node.toJSON()];
        editor.commands.setContent(pageContent, { errorOnInvalidContent: true });
        render(createAuthoringMovementTestRoot(editor, createElement(EditorContent, { editor })));

        await waitFor(() => {
          const layoutSurface = document.body.querySelector<HTMLElement>(
            `[${AUTHORING_FRAME_ATTR}="layout"][data-id="${layoutId}"]`,
          );

          expect(layoutSurface, definition.id).not.toBeNull();
          expect(layoutSurface?.getAttribute("data-node"), definition.id).toBe("layout");

          for (const sectionId of sectionIds) {
            const sectionSurface = document.body.querySelector<HTMLElement>(
              `[${AUTHORING_FRAME_ATTR}="section"][data-id="${sectionId}"]`,
            );

            expect(sectionSurface, `${definition.id}:${sectionId}`).not.toBeNull();
            expect(sectionSurface?.getAttribute("data-node"), `${definition.id}:${sectionId}`).toBe(
              "section",
            );
          }
        });
      } finally {
        cleanup();
        editor.destroy();
      }
    }
  });
});

function createUniversalLayoutContractEditor(): Editor {
  return new Editor({
    content: createScaffoldDocumentContent({ mode: "page" }),
    extensions: createCourseDocumentAuthoringExtensions({
      editable: true,
      composition: createCoreScaffoldAuthoringComposition(),
    }),
  });
}
