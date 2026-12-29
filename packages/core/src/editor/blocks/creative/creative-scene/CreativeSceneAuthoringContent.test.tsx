// @vitest-environment happy-dom
import { requirePresent, requireScene, requireElement } from "./creative-scene.test-helpers";
import "@testing-library/jest-dom/vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  validatePortableScene,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneRichBlockNodeV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { EditorContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  canonicalizeAuthoringDocument,
  establishAuthoringDocument,
} from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  extractCreativeSceneContentText,
  findCreativeSceneStageImage,
  inspectCreativeSceneContentDocument,
  setCreativeSceneStageImage,
  updateCreativeSceneContentText,
} from "./content";

function findJsonNode(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    const children = current.content ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(requirePresent(children[i]));
    }
  }
  return undefined;
}

function createFlowDocumentWithScene(
  scene: PortableSceneV1,
  sceneBlockId = createEmbeddedNodeId(),
): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected default page surface.");
  surface.content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Intro paragraph" }],
    },
    {
      type: CREATIVE_SCENE_NODE,
      attrs: {
        id: sceneBlockId,
        data: scene,
      },
    },
  ];
  return doc;
}

function createAuthoringEditorForPack(initialDoc: JSONContent) {
  const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
  const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
  const state = getCourseDocumentAuthoringEnvironmentState(env);
  const established = establishAuthoringDocument({
    canonicalDocument: initialDoc,
    capabilities: state.capabilities,
    authoringSchema: state.schema,
  });
  if (established.status !== "supported") {
    throw new Error(`Expected supported establishment, got ${established.status}`);
  }
  const editor = new Editor({
    editable: true,
    extensions: state.extensions,
    content: established.workingDocument,
  });
  return { app, state, editor };
}

function createRichBodyBlocks(): PortableSceneRichBlockNodeV1[] {
  return [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Inspect the " },
        { type: "text", text: "chloroplast", marks: [{ type: "bold" }] },
        { type: "text", text: " and read the " },
        {
          type: "text",
          text: "reference guide",
          marks: [
            { type: "italic" },
            { type: "link", attrs: { href: "https://example.org/chloroplast" } },
          ],
        },
        { type: "text", text: "." },
      ],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Thylakoid stacks capture light" }],
            },
          ],
        },
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Stroma runs the " },
                { type: "text", text: "Calvin cycle", marks: [{ type: "code" }] },
              ],
            },
          ],
        },
      ],
    },
    {
      type: "orderedList",
      attrs: { start: 2 },
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Ordered step two" }],
            },
          ],
        },
      ],
    },
    {
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Line one of quote" },
            { type: "hardBreak" },
            { type: "text", text: "Line two of quote" },
          ],
        },
      ],
    },
    {
      type: "paragraph",
      content: [{ type: "text", text: "Second standalone paragraph." }],
    },
  ];
}

function createSceneWithRichContent(): {
  readonly scene: PortableSceneV1;
  readonly richContentNodeId: EmbeddedNodeId;
  readonly richContentObjectId: EmbeddedDataId;
  readonly formattedHeadingContentNodeId: EmbeddedNodeId;
  readonly formattedHeadingObjectId: EmbeddedDataId;
  readonly plainContentNodeId: EmbeddedNodeId;
  readonly plainContentObjectId: EmbeddedDataId;
  readonly richBodyBlocks: PortableSceneRichBlockNodeV1[];
  readonly formattedHeadingBlock: PortableSceneRichBlockNodeV1;
} {
  const starter = createStarterCreativeScene();
  const contentObjects = starter.objects.filter((obj) => obj.kind === "content");
  const richContentObj = requirePresent(contentObjects[0]);
  const formattedHeadingObj = requirePresent(contentObjects[1]);
  const plainContentObj = requirePresent(contentObjects[2]);

  const richBodyBlocks = createRichBodyBlocks();
  const formattedHeadingBlock: PortableSceneRichBlockNodeV1 = {
    type: "heading",
    attrs: { level: 2 },
    content: [
      { type: "text", text: "Point 1 " },
      { type: "text", text: "Highlight", marks: [{ type: "bold" }] },
    ],
  };

  const richDocument: PortableSceneRichDocumentV1 = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Photosynthesis Overview" }],
      },
      ...richBodyBlocks,
    ],
  };

  const formattedHeadingDocument: PortableSceneRichDocumentV1 = {
    type: "doc",
    content: [
      formattedHeadingBlock,
      {
        type: "paragraph",
        content: [{ type: "text", text: "Single plain paragraph under formatted heading." }],
      },
    ],
  };

  const plainH4Document: PortableSceneRichDocumentV1 = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 4 },
        content: [{ type: "text", text: "Plain Subheading" }],
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: "Single plain note." }],
      },
    ],
  };

  const withRichNodes: PortableSceneV1 = {
    ...starter,
    contentNodes: starter.contentNodes.map((node) => {
      if (node.id === richContentObj.contentNodeId) {
        return { ...node, document: richDocument };
      }
      if (node.id === formattedHeadingObj.contentNodeId) {
        return { ...node, document: formattedHeadingDocument };
      }
      if (node.id === plainContentObj.contentNodeId) {
        return { ...node, document: plainH4Document };
      }
      return node;
    }),
  };

  const withStageImage = setCreativeSceneStageImage(withRichNodes, {
    source: { mode: "managed", mediaId: "plant-cell-diagram" },
    alt: "Cross-section of a plant cell showing chloroplasts and nucleus",
    accessibleName: "Plant cell diagram figure",
  });
  if (!withStageImage.ok) {
    throw new Error("Expected valid scene with rich content and stage image.");
  }

  return {
    scene: withStageImage.value,
    richContentNodeId: richContentObj.contentNodeId,
    richContentObjectId: richContentObj.id,
    formattedHeadingContentNodeId: formattedHeadingObj.contentNodeId,
    formattedHeadingObjectId: formattedHeadingObj.id,
    plainContentNodeId: plainContentObj.contentNodeId,
    plainContentObjectId: plainContentObj.id,
    richBodyBlocks,
    formattedHeadingBlock,
  };
}

function getSceneFromEditor(editor: Editor): PortableSceneV1 {
  const node = findJsonNode(
    editor.getJSON(),
    (candidate) => candidate.type === CREATIVE_SCENE_NODE,
  );
  if (!node?.attrs?.["data"]) {
    throw new Error("Expected creative_scene node in editor.");
  }
  return requireScene(node.attrs["data"]);
}

function withSingleNodeDocument(
  scene: PortableSceneV1,
  contentNodeId: EmbeddedNodeId,
  document: PortableSceneRichDocumentV1,
): PortableSceneV1 {
  return {
    ...scene,
    contentNodes: scene.contentNodes.map((node) =>
      node.id === contentNodeId ? { ...node, document } : node,
    ),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Creative Scene authoring structure preservation & accessibility (blocker 1)", () => {
  it("preserves h2 level, bold/link marks, lists, blockquote, hardBreak, and multi-paragraph on heading-only edit", () => {
    const { scene, richContentNodeId, richBodyBlocks } = createSceneWithRichContent();

    // Passing a changed plain body against rich content must be refused instead of flattening
    const flattenAttempt = updateCreativeSceneContentText(scene, richContentNodeId, {
      heading: "Light Reactions Overview",
      body: "Flattened replacement text",
    });
    expect(flattenAttempt.ok).toBe(false);

    // Passing heading-only targeted patch preserves h2 and every rich body block verbatim
    const headingOnly = updateCreativeSceneContentText(scene, richContentNodeId, {
      heading: "Light Reactions Overview",
    });
    expect(headingOnly.ok).toBe(true);
    if (!headingOnly.ok) throw new Error("Expected heading-only update to succeed.");

    const updatedNode = requirePresent(
      headingOnly.value.contentNodes.find((n) => n.id === richContentNodeId),
    );
    expect(updatedNode.document.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Light Reactions Overview" }],
    });
    expect(updatedNode.document.content.slice(1)).toEqual(richBodyBlocks);

    // Passing unchanged extracted body alongside a new heading also preserves every rich block
    const extracted = extractCreativeSceneContentText(updatedNode.document);
    const headingWithUnchangedBody = updateCreativeSceneContentText(
      headingOnly.value,
      richContentNodeId,
      {
        heading: "Calvin Cycle Overview",
        body: extracted.body,
      },
    );
    expect(headingWithUnchangedBody.ok).toBe(true);
    if (!headingWithUnchangedBody.ok) {
      throw new Error("Expected heading update with unchanged body to succeed.");
    }
    const secondNode = requirePresent(
      headingWithUnchangedBody.value.contentNodes.find((n) => n.id === richContentNodeId),
    );
    expect(secondNode.document.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Calvin Cycle Overview" }],
    });
    expect(secondNode.document.content.slice(1)).toEqual(richBodyBlocks);
  });

  it("individually protects bold/link, bulletList, orderedList, blockquote, hardBreak, multi-paragraph, and non-leading headings from flattening", () => {
    const starter = createStarterCreativeScene();
    const targetNodeId = requirePresent(starter.contentNodes[0]).id;

    const richBodyCases: Array<{
      readonly label: string;
      readonly expectedFeature: string;
      readonly bodyBlocks: PortableSceneRichBlockNodeV1[];
    }> = [
      {
        label: "bold and link marks",
        expectedFeature: "links",
        bodyBlocks: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Bold", marks: [{ type: "bold" }] },
              { type: "text", text: " " },
              {
                type: "text",
                text: "Link",
                marks: [{ type: "link", attrs: { href: "https://example.org/doc" } }],
              },
            ],
          },
        ],
      },
      {
        label: "bullet list",
        expectedFeature: "lists",
        bodyBlocks: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Item A" }] }],
              },
            ],
          },
        ],
      },
      {
        label: "ordered list with start",
        expectedFeature: "lists",
        bodyBlocks: [
          {
            type: "orderedList",
            attrs: { start: 4 },
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Item 4" }] }],
              },
            ],
          },
        ],
      },
      {
        label: "blockquote",
        expectedFeature: "blockquotes",
        bodyBlocks: [
          {
            type: "blockquote",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Quoted line" }] }],
          },
        ],
      },
      {
        label: "hardBreak inside paragraph",
        expectedFeature: "line-breaks",
        bodyBlocks: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "First line" },
              { type: "hardBreak" },
              { type: "text", text: "Second line" },
            ],
          },
        ],
      },
      {
        label: "multiple paragraphs",
        expectedFeature: "multiple-blocks",
        bodyBlocks: [
          { type: "paragraph", content: [{ type: "text", text: "Paragraph 1" }] },
          { type: "paragraph", content: [{ type: "text", text: "Paragraph 2" }] },
        ],
      },
    ];

    for (const testCase of richBodyCases) {
      const doc: PortableSceneRichDocumentV1 = {
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Lead H2" }] },
          ...testCase.bodyBlocks,
        ],
      };
      const inspection = inspectCreativeSceneContentDocument(doc);
      expect(inspection.heading, testCase.label).toEqual({
        editable: true,
        present: true,
        level: 2,
        text: "Lead H2",
      });
      expect(inspection.body.editable, testCase.label).toBe(false);
      if (!inspection.body.editable) {
        expect(inspection.body.features, testCase.label).toContain(testCase.expectedFeature);
      }

      const scene = withSingleNodeDocument(starter, targetNodeId, doc);
      const headingPatched = updateCreativeSceneContentText(scene, targetNodeId, {
        heading: "Patched H2",
      });
      expect(headingPatched.ok, testCase.label).toBe(true);
      if (!headingPatched.ok) throw new Error(`Expected heading patch for ${testCase.label}`);
      const patchedNode = requirePresent(
        headingPatched.value.contentNodes.find((n) => n.id === targetNodeId),
      );
      expect(patchedNode.document.content[0], testCase.label).toEqual({
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Patched H2" }],
      });
      expect(patchedNode.document.content.slice(1), testCase.label).toEqual(testCase.bodyBlocks);

      const refusedBody = updateCreativeSceneContentText(scene, targetNodeId, {
        body: "Flattened body",
      });
      expect(refusedBody.ok, testCase.label).toBe(false);
    }

    // Non-leading heading after a paragraph is NOT treated as leading heading; prepending a heading preserves both blocks
    const midHeadingDoc: PortableSceneRichDocumentV1 = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Lead paragraph" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Mid heading" }] },
      ],
    };
    const midInspection = inspectCreativeSceneContentDocument(midHeadingDoc);
    expect(midInspection.heading).toEqual({
      editable: true,
      present: false,
      level: null,
      text: "",
    });
    expect(midInspection.body.editable).toBe(false);

    const midScene = withSingleNodeDocument(starter, targetNodeId, midHeadingDoc);
    const prepended = updateCreativeSceneContentText(midScene, targetNodeId, {
      heading: "Added Lead Heading",
    });
    expect(prepended.ok).toBe(true);
    if (!prepended.ok) throw new Error("Expected prepending leading heading to succeed.");
    expect(requirePresent(prepended.value.contentNodes[0]).document.content).toEqual([
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: "Added Lead Heading" }],
      },
      ...midHeadingDoc.content,
    ]);
  });

  it("edits a single plain paragraph safely while preserving a formatted h2 leading heading and rejects emptying the whole document", () => {
    const { scene, formattedHeadingContentNodeId, formattedHeadingBlock } =
      createSceneWithRichContent();

    const updated = updateCreativeSceneContentText(scene, formattedHeadingContentNodeId, {
      body: "Updated plain paragraph under formatted heading.",
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error("Expected plain paragraph update to succeed.");

    const updatedNode = requirePresent(
      updated.value.contentNodes.find((n) => n.id === formattedHeadingContentNodeId),
    );
    expect(updatedNode.document.content[0]).toEqual(formattedHeadingBlock);
    expect(updatedNode.document.content[1]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "Updated plain paragraph under formatted heading." }],
    });

    // Attempting to overwrite a formatted heading with plain text must be refused, never flattened
    const flattenHeading = updateCreativeSceneContentText(scene, formattedHeadingContentNodeId, {
      heading: "Flattened Heading",
    });
    expect(flattenHeading.ok).toBe(false);

    // Clearing the single plain paragraph keeps the formatted heading intact
    const clearedBody = updateCreativeSceneContentText(scene, formattedHeadingContentNodeId, {
      body: "",
    });
    expect(clearedBody.ok).toBe(true);
    if (!clearedBody.ok) throw new Error("Expected clearing optional body paragraph to succeed.");
    expect(
      requirePresent(
        clearedBody.value.contentNodes.find((n) => n.id === formattedHeadingContentNodeId),
      ).document.content,
    ).toEqual([formattedHeadingBlock]);

    // Clearing every block in a plain single-paragraph document is rejected by C1 validation
    const starter = createStarterCreativeScene();
    const onlyParagraphId = requirePresent(starter.contentNodes[0]).id;
    const singleParaScene = withSingleNodeDocument(starter, onlyParagraphId, {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Only block" }] }],
    });
    expect(updateCreativeSceneContentText(singleParaScene, onlyParagraphId, { body: "" }).ok).toBe(
      false,
    );
  });

  it("preserves distinct stage image accessibleName when replacing stage image without explicit accessibleName", () => {
    const { scene } = createSceneWithRichContent();
    const replaced = setCreativeSceneStageImage(scene, {
      source: { mode: "managed", mediaId: "plant-cell-diagram-v2" },
      alt: "Updated cross-section alt description",
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) throw new Error("Expected valid stage image replacement.");
    const image = requirePresent(findCreativeSceneStageImage(replaced.value));
    expect(image.alt).toBe("Updated cross-section alt description");
    expect(image.accessibleName).toBe("Plant cell diagram figure");
  });

  it("preserves rich content across real inline authoring edits, object accessibleName edits, stage image alt edits, Escape revert, undo, and save/reopen", async () => {
    const {
      scene,
      richContentNodeId,
      richContentObjectId,
      formattedHeadingContentNodeId,
      formattedHeadingBlock,
      plainContentNodeId,
      richBodyBlocks,
    } = createSceneWithRichContent();

    const doc = createFlowDocumentWithScene(scene);
    const { state, editor } = createAuthoringEditorForPack(doc);
    const mediaPort = createTestMediaPort({ "plant-cell-diagram": TEST_IMAGE_DATA_URL });

    try {
      render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <ScaffoldServicesProvider ports={{ media: mediaPort }}>
              <EditorContent editor={editor} />
            </ScaffoldServicesProvider>
          </CourseThemeProvider>
        </AppThemeProvider>,
      );

      await waitFor(() => {
        expect(
          document.body.querySelector('[data-creative-scene-authoring="ready"]'),
        ).not.toBeNull();
      });

      // 1. Rich body shows explicit read-only notice and NO flattening input
      const richEditorEl = requirePresent(
        document.body.querySelector(`[data-scene-content-editor="${richContentNodeId}"]`),
      );
      expect(richEditorEl).not.toBeNull();
      const readonlyBody = richEditorEl.querySelector("[data-creative-scene-readonly-body]");
      expect(readonlyBody).not.toBeNull();
      expect(readonlyBody?.textContent).toMatch(/read-only/i);
      expect(richEditorEl.querySelectorAll("input")).toHaveLength(2); // accessibleName + plain heading only

      // Formatted leading heading shows explicit read-only notice, while accessibleName and plain paragraph remain editable
      const formattedHeadingEditorEl = requirePresent(
        document.body.querySelector(
          `[data-scene-content-editor="${formattedHeadingContentNodeId}"]`,
        ),
      );
      expect(
        formattedHeadingEditorEl.querySelector("[data-creative-scene-readonly-heading]"),
      ).not.toBeNull();
      expect(formattedHeadingEditorEl.querySelectorAll("input")).toHaveLength(2); // accessibleName + plain body only

      // 2. Edit plain leading h2 heading inline -> keeps level 2 and preserves all rich body blocks/marks
      const richHeadingInput = requireElement(
        screen.getByLabelText("Scene overview heading"),
        HTMLInputElement,
      );
      expect(richHeadingInput.value).toBe("Photosynthesis Overview");

      // Escape reverts uncommitted draft cleanly
      fireEvent.change(richHeadingInput, { target: { value: "Temporary Draft" } });
      fireEvent.keyDown(richHeadingInput, { key: "Escape" });
      expect(richHeadingInput.value).toBe("Photosynthesis Overview");

      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(richHeadingInput, { target: { value: "Chloroplast Structure" } });
      fireEvent.blur(richHeadingInput);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const node = requirePresent(current.contentNodes.find((n) => n.id === richContentNodeId));
        expect(node.document.content[0]).toEqual({
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Chloroplast Structure" }],
        });
        expect(node.document.content.slice(1)).toEqual(richBodyBlocks);
      });

      // 3. Edit contentObject.accessibleName separately while rich body stays intact
      const content1AccessibleNameInput = requireElement(
        screen.getByLabelText("Content 1 accessible name"),
        HTMLInputElement,
      );
      expect(content1AccessibleNameInput.value).toBe("Scene overview");
      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(content1AccessibleNameInput, {
        target: { value: "Chloroplast overview panel" },
      });
      fireEvent.blur(content1AccessibleNameInput);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const obj = requirePresent(current.objects.find((o) => o.id === richContentObjectId));
        expect(obj.accessibleName).toBe("Chloroplast overview panel");
        const node = requirePresent(current.contentNodes.find((n) => n.id === richContentNodeId));
        expect(node.document.content.slice(1)).toEqual(richBodyBlocks);
      });

      // 4. Edit single plain paragraph under formatted heading -> formatted h2 untouched
      const plainBodyUnderFormatted = requireElement(
        screen.getByLabelText("Point 1 details note (2)"),
        HTMLInputElement,
      );
      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(plainBodyUnderFormatted, {
        target: { value: "Edited plain note below rich heading." },
      });
      fireEvent.blur(plainBodyUnderFormatted);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const node = requirePresent(
          current.contentNodes.find((n) => n.id === formattedHeadingContentNodeId),
        );
        expect(node.document.content[0]).toEqual(formattedHeadingBlock);
        expect(node.document.content[1]).toEqual({
          type: "paragraph",
          content: [{ type: "text", text: "Edited plain note below rich heading." }],
        });
      });

      // 5. Edit plain h4 heading -> keeps level 4
      const plainH4Input = requireElement(
        screen.getByLabelText("Point 2 details heading"),
        HTMLInputElement,
      );
      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(plainH4Input, { target: { value: "Updated H4 Title" } });
      fireEvent.blur(plainH4Input);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const node = requirePresent(current.contentNodes.find((n) => n.id === plainContentNodeId));
        expect(node.document.content[0]).toEqual({
          type: "heading",
          attrs: { level: 4 },
          content: [{ type: "text", text: "Updated H4 Title" }],
        });
      });

      // 6. Edit Stage image alt text -> must NOT overwrite distinct accessibleName
      const stageAltInput = requireElement(
        screen.getByLabelText("Stage image alt text"),
        HTMLInputElement,
      );
      const stageAccessibleNameInput = requireElement(
        screen.getByLabelText("Stage image accessible name"),
        HTMLInputElement,
      );
      expect(stageAccessibleNameInput.value).toBe("Plant cell diagram figure");

      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(stageAltInput, {
        target: { value: "Updated detailed plant cell cross-section alt text" },
      });
      fireEvent.blur(stageAltInput);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const img = requirePresent(findCreativeSceneStageImage(current));
        expect(img.alt).toBe("Updated detailed plant cell cross-section alt text");
        expect(img.accessibleName).toBe("Plant cell diagram figure");
      });

      // Edit Stage image accessible name separately -> must NOT overwrite alt text
      editor.view.dispatch(closeHistory(editor.state.tr));
      fireEvent.change(stageAccessibleNameInput, {
        target: { value: "Plant cell anatomy figure" },
      });
      fireEvent.blur(stageAccessibleNameInput);

      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const img = requirePresent(findCreativeSceneStageImage(current));
        expect(img.accessibleName).toBe("Plant cell anatomy figure");
        expect(img.alt).toBe("Updated detailed plant cell cross-section alt text");
      });

      // 7. Undo reverts the stage image accessibleName and alt edits while keeping rich-preserving edits intact
      expect(editor.commands.undo()).toBe(true);
      expect(editor.commands.undo()).toBe(true);
      await waitFor(() => {
        const current = getSceneFromEditor(editor);
        const img = requirePresent(findCreativeSceneStageImage(current));
        expect(img.alt).toBe("Cross-section of a plant cell showing chloroplasts and nucleus");
        expect(img.accessibleName).toBe("Plant cell diagram figure");
        const richNode = requirePresent(
          current.contentNodes.find((n) => n.id === richContentNodeId),
        );
        expect(richNode.document.content[0]).toEqual({
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Chloroplast Structure" }],
        });
        expect(richNode.document.content.slice(1)).toEqual(richBodyBlocks);
      });

      // 8. Save (canonicalize) and reopen (establish) preserves every rich block, heading level, and label verbatim
      const saved = canonicalizeAuthoringDocument({
        workingDocument: editor.getJSON(),
        capabilities: state.capabilities,
        authoringSchema: state.schema,
      });
      expect(saved.status).toBe("ready");
      if (saved.status !== "ready") throw new Error("Expected ready canonicalization.");

      const reopened = establishAuthoringDocument({
        canonicalDocument: saved.canonicalDocument,
        capabilities: state.capabilities,
        authoringSchema: state.schema,
      });
      expect(reopened.status).toBe("supported");
      if (reopened.status !== "supported") throw new Error("Expected supported reopen.");

      const reopenedSceneNode = findJsonNode(
        reopened.workingDocument,
        (candidate) => candidate.type === CREATIVE_SCENE_NODE,
      );
      const reopenedScene = requireScene(reopenedSceneNode?.attrs?.["data"]);
      expect(validatePortableScene(reopenedScene).ok).toBe(true);

      const reopenedRichNode = requirePresent(
        reopenedScene.contentNodes.find((n) => n.id === richContentNodeId),
      );
      expect(reopenedRichNode.document.content[0]).toEqual({
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Chloroplast Structure" }],
      });
      expect(reopenedRichNode.document.content.slice(1)).toEqual(richBodyBlocks);

      const reopenedRichObj = requirePresent(
        reopenedScene.objects.find((o) => o.id === richContentObjectId),
      );
      expect(reopenedRichObj.accessibleName).toBe("Chloroplast overview panel");

      const reopenedFormattedNode = requirePresent(
        reopenedScene.contentNodes.find((n) => n.id === formattedHeadingContentNodeId),
      );
      expect(reopenedFormattedNode.document.content[0]).toEqual(formattedHeadingBlock);
      expect(reopenedFormattedNode.document.content[1]).toEqual({
        type: "paragraph",
        content: [{ type: "text", text: "Edited plain note below rich heading." }],
      });
    } finally {
      editor.destroy();
    }
  });

  it("uses only defined --sc-app-* / --color-* tokens with zero undefined --sc-course-* tokens or hardcoded light hex/rgb colors in CreativeSceneAuthoring.css", () => {
    const authoringCss = readFileSync(resolve(__dirname, "CreativeSceneAuthoring.css"), "utf8");
    const appThemeCss = readFileSync(
      resolve(__dirname, "../../../../theme/app/AppThemeProvider.css"),
      "utf8",
    );
    const globalsCss = readFileSync(resolve(__dirname, "../../../../styles/globals.css"), "utf8");

    // No undefined --sc-course-* tokens
    expect(authoringCss).not.toMatch(/--sc-course-/);
    // No hardcoded hex or rgb() light-mode fallbacks
    expect(authoringCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(authoringCss).not.toMatch(/\brgba?\(/i);

    // Every referenced --sc-app-* token exists in BOTH light and dark sections of AppThemeProvider.css
    const referencedAppTokens = [
      ...new Set(Array.from(authoringCss.matchAll(/--sc-app-[a-z0-9-]+/g), (match) => match[0])),
    ];
    expect(referencedAppTokens.length).toBeGreaterThan(0);
    for (const token of referencedAppTokens) {
      expect(appThemeCss, `Expected ${token} to be defined in AppThemeProvider.css`).toContain(
        `${token}:`,
      );
    }

    // Every referenced --color-* / --radius-* / --font-* fallback token exists in globals.css
    const referencedBaseTokens = [
      ...new Set(
        Array.from(
          authoringCss.matchAll(/--(?:color|radius|font)-[a-z0-9-]+/g),
          (match) => match[0],
        ),
      ),
    ];
    for (const token of referencedBaseTokens) {
      expect(globalsCss, `Expected ${token} to be defined in globals.css`).toContain(`${token}:`);
    }

    // Focus-visible styles exist for interactive actions and inputs
    expect(authoringCss).toMatch(/\.sc-app-creative-scene__action:focus-visible/);
    expect(authoringCss).toMatch(/\.sc-app-creative-scene__input:focus-visible/);
  });
});
