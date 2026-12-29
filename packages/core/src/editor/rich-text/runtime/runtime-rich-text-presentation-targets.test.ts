import { requirePresent } from "@/document/authoring/testing/require-present";
// @vitest-environment happy-dom

import type { EmbeddedNodeId } from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideFullBleedImageSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-full-bleed-image";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { getRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";
import { PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE } from "@/runtime/presentation/visual/presentation-visual-target-attributes";

import {
  createRichTextPresentationTargetDecorations,
  RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME,
} from "./runtime-rich-text-presentation-targets";

const coreAuthoringComposition = createCoreScaffoldAuthoringComposition();
const coreRuntimeComposition = createCoreScaffoldRuntimeComposition();

describe("runtime rich-text presentation target markers", () => {
  it("registers only in runtime composition and never pollutes authoring markup or serialized HTML", () => {
    const authoringExtensions = createCourseDocumentAuthoringExtensions({
      composition: coreAuthoringComposition,
      editable: true,
    });
    const runtimeExtensions = createCourseDocumentRuntimeExtensions({
      composition: coreRuntimeComposition,
    });

    expect(
      authoringExtensions.some(
        (extension) => extension.name === RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME,
      ),
    ).toBe(false);
    expect(
      runtimeExtensions.filter(
        (extension) => extension.name === RUNTIME_RICH_TEXT_PRESENTATION_TARGETS_EXTENSION_NAME,
      ),
    ).toHaveLength(1);

    const fixture = createRichTextDocumentFixture();
    const authoringEditor = new Editor({
      editable: true,
      extensions: authoringExtensions,
      content: structuredClone(fixture.document),
    });
    const runtimeEditor = new Editor({
      editable: false,
      extensions: runtimeExtensions,
      content: structuredClone(fixture.document),
    });

    try {
      expect(
        authoringEditor.view.dom.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
      ).toHaveLength(0);
      expect(authoringEditor.getHTML()).not.toContain(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE);
      expect(runtimeEditor.getHTML()).not.toContain(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE);

      const { semantics } = getRuntimeSemanticDocumentSourceForEditor(runtimeEditor);
      for (const expected of fixture.expectedTargets) {
        expect(semantics.itemById.get(expected.id)).toMatchObject({
          id: expected.id,
          kind: "rich-text",
          nodeType: expected.nodeType,
        });
        const matches = runtimeEditor.view.dom.querySelectorAll<HTMLElement>(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${expected.id}"]`,
        );
        expect(matches, `${expected.nodeType} (${expected.id})`).toHaveLength(1);
        expect(matches[0]?.tagName).toBe(expected.tagName);
      }

      for (const excludedId of fixture.excludedIds) {
        expect(semantics.itemById.has(excludedId)).toBe(false);
        expect(
          runtimeEditor.view.dom.querySelector(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${excludedId}"]`,
          ),
        ).toBeNull();
      }
    } finally {
      authoringEditor.destroy();
      runtimeEditor.destroy();
    }
  });

  it("throws when a rich-text target invariant breaks against the mounted document", () => {
    const fixture = createRichTextDocumentFixture();
    const runtimeEditor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({
        composition: coreRuntimeComposition,
      }),
      content: fixture.document,
    });

    try {
      const { semantics } = getRuntimeSemanticDocumentSourceForEditor(runtimeEditor);
      const paragraphId = requirePresent(
        fixture.expectedTargets.find((target) => target.nodeType === "paragraph"),
      ).id;

      const missingLocationById = new Map(semantics.locationById);
      missingLocationById.delete(paragraphId);
      expect(() =>
        createRichTextPresentationTargetDecorations(runtimeEditor.state.doc, {
          ...semantics,
          locationById: missingLocationById,
        }),
      ).toThrow(/missing its document location/i);

      const mismatchedLocationById = new Map(semantics.locationById);
      const original = requirePresent(semantics.locationById.get(paragraphId));
      mismatchedLocationById.set(paragraphId, { ...original, to: original.to + 1 });
      expect(() =>
        createRichTextPresentationTargetDecorations(runtimeEditor.state.doc, {
          ...semantics,
          locationById: mismatchedLocationById,
        }),
      ).toThrow(/does not match mounted node/i);
    } finally {
      runtimeEditor.destroy();
    }
  });

  it("omits rich-text markers for hidden slide_title and disabledReason, and restores slide_title when toggled visible", () => {
    const fullBleedSurfaceId = createEmbeddedNodeId();
    const fullBleedTitleId = createEmbeddedNodeId();
    const contentSurfaceId = createEmbeddedNodeId();
    const contentTitleId = createEmbeddedNodeId();
    const bodyParagraphId = createEmbeddedNodeId();

    const fullBleedSurface = slideFullBleedImageSurfaceDefinition.createSurface({
      surfaceId: fullBleedSurfaceId,
    });
    const fullBleedTitle = fullBleedSurface.content?.find((node) => node.type === "slide_title");
    if (!fullBleedTitle) throw new Error("Expected slide-full-bleed-image slide_title.");
    fullBleedTitle.attrs = { ...fullBleedTitle.attrs, id: fullBleedTitleId };
    fullBleedTitle.content = [{ type: "text", text: "Default hidden full-bleed title" }];

    const contentSurface = slideContentSurfaceDefinition.createSurface({
      surfaceId: contentSurfaceId,
    });
    contentSurface.attrs = {
      ...contentSurface.attrs,
      settings: {
        ...requireRecord(contentSurface.attrs?.["settings"]),
        slideTitle: { enabled: false },
      },
    };
    const contentTitle = contentSurface.content?.find((node) => node.type === "slide_title");
    const contentRegion = contentSurface.content?.find((node) => node.type === "region");
    if (!contentTitle || !contentRegion) throw new Error("Expected slide-content slots.");
    contentTitle.attrs = { ...contentTitle.attrs, id: contentTitleId };
    contentTitle.content = [{ type: "text", text: "Optional disabled title" }];
    contentRegion.content = [
      createLayerWithContent([
        {
          type: "paragraph",
          attrs: { id: bodyParagraphId },
          content: [{ type: "text", text: "Visible paragraph" }],
        },
      ]),
    ];

    const document = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: fullBleedSurfaceId,
      initialCourseSectionTitle: "Hidden slide titles",
    });
    const courseDocument = document.content?.[0];
    if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
    const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
    if (!courseSection) throw new Error("Expected a Course Section.");
    assignMissingIds(fullBleedSurface);
    assignMissingIds(contentSurface);
    courseDocument.content = [courseSection, fullBleedSurface, contentSurface];

    const runtimeEditor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({
        composition: coreRuntimeComposition,
      }),
      content: document,
    });

    try {
      const initialSemantics = getRuntimeSemanticDocumentSourceForEditor(runtimeEditor).semantics;
      expect(initialSemantics.itemById.get(fullBleedTitleId)?.presentation.actionIds).toEqual([]);
      expect(initialSemantics.itemById.get(contentTitleId)?.presentation.actionIds).toEqual([]);
      expect(
        runtimeEditor.view.dom.querySelector(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${fullBleedTitleId}"]`,
        ),
      ).toBeNull();
      expect(
        runtimeEditor.view.dom.querySelector(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${contentTitleId}"]`,
        ),
      ).toBeNull();
      expect(
        runtimeEditor.view.dom.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${bodyParagraphId}"]`,
        ),
      ).toHaveLength(1);

      // disabledReason also excludes an otherwise action-capable rich-text item.
      const disabledItems = new Map(initialSemantics.itemById);
      const bodyItem = requirePresent(disabledItems.get(bodyParagraphId));
      disabledItems.set(
        bodyParagraphId,
        Object.freeze({
          ...bodyItem,
          presentation: Object.freeze({
            ...bodyItem.presentation,
            disabledReason: "Locked by policy",
          }),
        }),
      );
      const disabledDecorations = createRichTextPresentationTargetDecorations(
        runtimeEditor.state.doc,
        {
          ...initialSemantics,
          itemById: disabledItems,
        },
      );
      expect(disabledDecorations.find()).toEqual([]);

      // Toggle both slide titles back on via live runtime hydration transaction.
      const tr = runtimeEditor.state.tr.setMeta("studentGuard", "allow");
      runtimeEditor.state.doc.descendants((node, pos) => {
        if (
          node.type.name === "surface" &&
          (node.attrs["id"] === fullBleedSurfaceId || node.attrs["id"] === contentSurfaceId)
        ) {
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            settings: {
              ...requireRecord(node.attrs["settings"]),
              slideTitle: { enabled: true },
            },
          });
        }
        return true;
      });
      runtimeEditor.view.dispatch(tr);

      expect(
        runtimeEditor.view.dom.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${fullBleedTitleId}"]`,
        ),
      ).toHaveLength(1);
      expect(
        runtimeEditor.view.dom.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${contentTitleId}"]`,
        ),
      ).toHaveLength(1);
    } finally {
      runtimeEditor.destroy();
    }
  });
});

interface ExpectedRichTextTarget {
  readonly id: EmbeddedNodeId;
  readonly nodeType: string;
  readonly tagName: string;
}

function createRichTextDocumentFixture(): {
  readonly document: JSONContent;
  readonly expectedTargets: readonly ExpectedRichTextTarget[];
  readonly excludedIds: readonly EmbeddedNodeId[];
} {
  const surfaceId = createEmbeddedNodeId();
  const headingId = createEmbeddedNodeId();
  const paragraphId = createEmbeddedNodeId();
  const bulletListId = createEmbeddedNodeId();
  const bulletItemId = createEmbeddedNodeId();
  const leadingBulletParagraphId = createEmbeddedNodeId();
  const trailingBulletParagraphId = createEmbeddedNodeId();
  const orderedListId = createEmbeddedNodeId();
  const orderedItemId = createEmbeddedNodeId();
  const leadingOrderedParagraphId = createEmbeddedNodeId();
  const blockquoteId = createEmbeddedNodeId();
  const blockquoteParagraphId = createEmbeddedNodeId();
  const codeBlockId = createEmbeddedNodeId();
  const horizontalRuleId = createEmbeddedNodeId();
  const calloutId = createEmbeddedNodeId();
  const calloutTitleParagraphId = createEmbeddedNodeId();
  const calloutPromptParagraphId = createEmbeddedNodeId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Rich text markers",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");

  region.content = [
    createLayerWithContent([
      {
        type: "heading",
        attrs: { id: headingId, level: 2 },
        content: [{ type: "text", text: "Section heading" }],
      },
      {
        type: "paragraph",
        attrs: { id: paragraphId },
        content: [{ type: "text", text: "Body paragraph" }],
      },
      {
        type: "bulletList",
        attrs: { id: bulletListId },
        content: [
          {
            type: "listItem",
            attrs: { id: bulletItemId },
            content: [
              {
                type: "paragraph",
                attrs: { id: leadingBulletParagraphId },
                content: [{ type: "text", text: "Bullet item lead" }],
              },
              {
                type: "paragraph",
                attrs: { id: trailingBulletParagraphId },
                content: [{ type: "text", text: "Bullet item detail" }],
              },
            ],
          },
        ],
      },
      {
        type: "orderedList",
        attrs: { id: orderedListId },
        content: [
          {
            type: "listItem",
            attrs: { id: orderedItemId },
            content: [
              {
                type: "paragraph",
                attrs: { id: leadingOrderedParagraphId },
                content: [{ type: "text", text: "Ordered step" }],
              },
            ],
          },
        ],
      },
      {
        type: "blockquote",
        attrs: { id: blockquoteId },
        content: [
          {
            type: "paragraph",
            attrs: { id: blockquoteParagraphId },
            content: [{ type: "text", text: "Quoted line" }],
          },
        ],
      },
      {
        type: "codeBlock",
        attrs: { id: codeBlockId },
        content: [{ type: "text", text: "const target = true;" }],
      },
      {
        type: "horizontalRule",
        attrs: { id: horizontalRuleId },
      },
      {
        type: "callout",
        attrs: { id: calloutId, data: emptyCalloutData() },
        content: [
          {
            type: "callout_title",
            content: [
              {
                type: "paragraph",
                attrs: { id: calloutTitleParagraphId },
                content: [{ type: "text", text: "Callout heading" }],
              },
            ],
          },
          {
            type: "callout_prompt",
            content: [
              {
                type: "paragraph",
                attrs: { id: calloutPromptParagraphId },
                content: [{ type: "text", text: "Callout body" }],
              },
            ],
          },
        ],
      },
    ]),
  ];
  assignMissingIds(surface);
  courseDocument.content = [courseSection, surface];

  return {
    document,
    expectedTargets: [
      { id: headingId, nodeType: "heading", tagName: "H2" },
      { id: paragraphId, nodeType: "paragraph", tagName: "P" },
      { id: bulletListId, nodeType: "bulletList", tagName: "UL" },
      { id: bulletItemId, nodeType: "listItem", tagName: "LI" },
      { id: trailingBulletParagraphId, nodeType: "paragraph", tagName: "P" },
      { id: orderedListId, nodeType: "orderedList", tagName: "OL" },
      { id: orderedItemId, nodeType: "listItem", tagName: "LI" },
      { id: blockquoteId, nodeType: "blockquote", tagName: "BLOCKQUOTE" },
      { id: blockquoteParagraphId, nodeType: "paragraph", tagName: "P" },
      { id: codeBlockId, nodeType: "codeBlock", tagName: "PRE" },
    ],
    excludedIds: [
      leadingBulletParagraphId,
      leadingOrderedParagraphId,
      horizontalRuleId,
      calloutTitleParagraphId,
      calloutPromptParagraphId,
    ],
  };
}

function assignMissingIds(rootNode: JSONContent): void {
  const stack = [rootNode];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
    }
    stack.push(...(node.content ?? []));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Expected surface settings.");
  return value;
}
