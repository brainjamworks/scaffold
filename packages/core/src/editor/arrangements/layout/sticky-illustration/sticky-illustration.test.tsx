// @vitest-environment happy-dom

import { createClipboardEvent } from "@/document/authoring/testing/clipboard-events";
import { requireArrangementFixture } from "../../testing/require-arrangement-fixture";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { EditorContent } from "@tiptap/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "@/document/authoring/structural-clipboard/structural-fragment-codec";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment/canonicalize-authoring-document";
import { establishAuthoringDocument } from "@/document/model/establishment/establish-authoring-document";
import { checkLearnerProjectionReadiness } from "@/document/model/establishment/learner-projection-readiness";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { ImageBlockNode } from "@/editor/blocks/media/image-block-node";
import { createAlignmentTargetPort } from "@/editor/interactions/alignment/alignment-target";
import { createStructuralInteractionBubbleRendererMap } from "@/editor/interactions/interaction-bubble";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { createInteractionOwnerCommandPorts } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-command-ports";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { resolveStructuralChromeTargetDescriptor } from "@/editor/interactions/targets/prosemirror/projection/structural-chrome-target-projection";
import { resolveStructuralInteractionBubbleModel } from "@/editor/shell/bubbles/interaction/StructuralInteractionBubbleMenu";
import { InteractionSettingsSheetHost } from "@/editor/shell/settings/sheets/InteractionSettingsSheetHost";
import { resolveInteractionSettingsSheetDescriptor } from "@/editor/shell/settings/sheets/interaction-settings-sheet-target";
import { builtInSurfaceAuthoringChromeResolver } from "@/editor/surfaces/authoring/surface-authoring-views";
import { describeLayoutContract } from "@/editor/testing";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import * as Tooltip from "@/ui/components/Tooltip/Tooltip";

import { createBuiltInLayoutAuthoringTestRegistry } from "@/editor/arrangements/layout/tests/authoring-fixtures";
import {
  LayoutMenuBubbleContent,
  layoutStructuralInteractionBubbleRendererBindings,
  resolveLayoutMenuSnapshot,
} from "../authoring/layout-bubble-controls";
import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import {
  appendLayoutSectionAt,
  deleteLayoutSectionAt,
  duplicateLayoutAt,
  duplicateLayoutSectionAt,
  reorderLayoutSectionAt,
  reorderLayoutSectionInTransaction,
} from "../model/layout-commands";
import { createStickyIllustrationContent } from "./sticky-illustration-content";
import { stickyIllustrationLayoutDefinition } from "./sticky-illustration-definition";
import {
  readStickyIllustrationOptions,
  readStickyIllustrationSectionOptions,
} from "./sticky-illustration-options";
import {
  buildStickyIllustrationObservation,
  getStickyIllustrationInstanceState,
  selectActiveStickyExplanation,
  setStickyIllustrationInstanceState,
} from "./sticky-illustration-state";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();
const authoringSchema = getSchema(
  createCourseDocumentAuthoringExtensions({
    editable: true,
    composition: authoringComposition,
  }),
);
const authoringCapabilities = {
  blocks: authoringComposition.capabilities.blocks.registry,
  layouts: authoringComposition.capabilities.layouts.registry,
  surfaces: authoringComposition.capabilities.surfaces.registry,
};
const runtimeCapabilities = {
  blocks: runtimeComposition.capabilities.blocks.registry,
  layouts: runtimeComposition.capabilities.layouts.registry,
  surfaces: runtimeComposition.capabilities.surfaces.registry,
};

const mountedEditors: Editor[] = [];

afterEach(() => {
  cleanup();
  while (mountedEditors.length > 0) {
    requireArrangementFixture(mountedEditors.pop()).destroy();
  }
});

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: builtInLayoutRegistry,
  layoutAuthoringViews: createBuiltInLayoutAuthoringTestRegistry(),
  layoutId: "sticky-illustration",
  expectsLayoutConfiguration: true,
  expectsSectionConfiguration: true,
  editorExtensions: [ImageBlockNode],
  expectedSurfaceClass: "sc-course-sticky-illustration",
  expectedDescendantClasses: [
    "sc-course-sticky-illustration__body",
    "sc-course-sticky-illustration__section",
  ],
});

describe("sticky-illustration layout", () => {
  it("contributes a sticky illustration section and three editable explanation regions with fresh stable ids", () => {
    const first = createStickyIllustrationContent(undefined);
    const second = createStickyIllustrationContent({
      mediaPosition: "end",
      proportion: "media-wide",
      surface: "tinted",
      appearance: "fade",
    });

    expect(first.attrs?.["variant"]).toBe("sticky-illustration");
    expect(first.attrs?.["options"]).toEqual({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "plain",
      appearance: "none",
    });
    expect(second.attrs?.["options"]).toEqual({
      mediaPosition: "end",
      proportion: "media-wide",
      surface: "tinted",
      appearance: "fade",
    });

    expect(first.content).toHaveLength(4);
    const [mediaSection, step1, step2, step3] = requireArrangementFixture(first.content);
    expect(mediaSection?.attrs?.["role"]).toBe("media");
    expect(mediaSection?.content?.[0]?.content?.map((child) => child.type)).toEqual([
      "image_block",
      "paragraph",
    ]);

    expect([step1, step2, step3].map((section) => section?.attrs?.["role"])).toEqual([
      "explanation",
      "explanation",
      "explanation",
    ]);
    expect([step1, step2, step3].map((section) => section?.attrs?.["options"])).toEqual([
      { highlight: "top", highlightLabel: "" },
      { highlight: "center", highlightLabel: "" },
      { highlight: "bottom", highlightLabel: "" },
    ]);
    for (const step of [step1, step2, step3]) {
      expect(step?.content?.[0]?.content?.map((child) => child.type)).toEqual([
        "heading",
        "paragraph",
      ]);
    }

    const firstIds = collectIds(first);
    const secondIds = collectIds(second);
    expect(new Set(firstIds).size).toBe(firstIds.length);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);

    expect(
      readStickyIllustrationOptions({
        mediaPosition: "floating",
        proportion: "giant",
        surface: 123,
        appearance: "bounce",
      }),
    ).toEqual({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "plain",
      appearance: "none",
    });
    expect(
      readStickyIllustrationSectionOptions({ highlight: "invalid", highlightLabel: 99 }),
    ).toEqual({
      highlight: "full",
      highlightLabel: "",
    });
  });

  it("is projected into the authoring insert catalog without a separate action list", () => {
    const action = authoringComposition.catalogues.inDocument.getById("sticky-illustration");
    expect(action).toBeDefined();
    expect(action?.nodeType).toBe("layout");
    expect(action?.category).toBe("layout");
    expect(action?.boundedPlacement).toBeUndefined();
    expect(action?.content()).toMatchObject({
      type: "layout",
      attrs: { variant: "sticky-illustration" },
    });
  });

  it("preserves highlight and media references across reorder, section duplication, layout duplication, clipboard paste, and undo", () => {
    const initial = createStickyIllustrationContent({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "tinted",
    });
    requireArrangementFixture(
      requireArrangementFixture(
        requireArrangementFixture(
          requireArrangementFixture(requireArrangementFixture(initial.content)[0]).content,
        )[0],
      ).content,
    )[0] = {
      type: "image_block",
      attrs: {
        id: createEmbeddedNodeId(),
        data: {
          mode: "managed",
          mediaId: "cell-cross-section",
          alt: "Cross section of an animal cell",
        },
      },
    };
    requireArrangementFixture(
      requireArrangementFixture(requireArrangementFixture(initial.content)[1]).attrs,
    )["options"] = { highlight: "top-left", highlightLabel: "Membrane" };
    requireArrangementFixture(
      requireArrangementFixture(requireArrangementFixture(initial.content)[2]).attrs,
    )["options"] = { highlight: "center", highlightLabel: "Nucleus" };
    requireArrangementFixture(
      requireArrangementFixture(requireArrangementFixture(initial.content)[3]).attrs,
    )["options"] = {
      highlight: "bottom-right",
      highlightLabel: "Mitochondria",
    };

    const trailingParagraphId = createEmbeddedNodeId();
    const editor = createAuthoringEditor(
      pageDocument([
        initial,
        {
          type: "paragraph",
          attrs: { id: trailingParagraphId },
        },
      ]),
    );

    const layoutPos = findFirstPos(editor, "layout");
    const beforeSteps = explanationSectionRecords(editor, layoutPos);
    expect(beforeSteps.map((step) => step.options)).toEqual([
      { highlight: "top-left", highlightLabel: "Membrane" },
      { highlight: "center", highlightLabel: "Nucleus" },
      { highlight: "bottom-right", highlightLabel: "Mitochondria" },
    ]);

    // 1. Reorder explanation 3 (index 3) ahead of explanation 1 (index 1) and verify highlight follows the moved section.
    const step3Pos = findSectionPosAt(editor, layoutPos, 3);
    expect(reorderLayoutSectionAt(editor, step3Pos, layoutPos, 1)).toBe(true);
    const afterReorder = explanationSectionRecords(editor, layoutPos);
    expect(afterReorder.map((step) => step.id)).toEqual([
      requireArrangementFixture(beforeSteps[2]).id,
      requireArrangementFixture(beforeSteps[0]).id,
      requireArrangementFixture(beforeSteps[1]).id,
    ]);
    expect(afterReorder.map((step) => step.options)).toEqual([
      { highlight: "bottom-right", highlightLabel: "Mitochondria" },
      { highlight: "top-left", highlightLabel: "Membrane" },
      { highlight: "center", highlightLabel: "Nucleus" },
    ]);

    // 2. Append a new explanation section.
    expect(appendLayoutSectionAt(editor, layoutPos, builtInLayoutRegistry)).toBe(true);
    expect(explanationSectionRecords(editor, layoutPos)).toHaveLength(4);

    // 3. Duplicate a single explanation section and verify fresh id + preserved highlight reference.
    const movedStep3Pos = findSectionPosAt(editor, layoutPos, 1);
    const identityRewrites = authoringComposition.capabilities.contentIdentity.rewrites;
    expect(duplicateLayoutSectionAt(editor, movedStep3Pos, identityRewrites)).toBe(true);
    const afterSectionDuplicate = explanationSectionRecords(editor, layoutPos);
    expect(afterSectionDuplicate).toHaveLength(5);
    expect(requireArrangementFixture(afterSectionDuplicate[1]).id).not.toBe(
      requireArrangementFixture(afterSectionDuplicate[0]).id,
    );
    expect(requireArrangementFixture(afterSectionDuplicate[1]).options).toEqual({
      highlight: "bottom-right",
      highlightLabel: "Mitochondria",
    });

    // 4. Duplicate the whole layout and verify fresh ids + preserved media & highlight references.
    expect(duplicateLayoutAt(editor, layoutPos, identityRewrites)).toBe(true);
    const allLayouts = findAllLayouts(editor);
    expect(allLayouts).toHaveLength(2);
    const originalLayout = requireArrangementFixture(allLayouts[0]);
    const duplicatedLayout = requireArrangementFixture(allLayouts[1]);
    const originalIds = collectIds(originalLayout.node.toJSON());
    const duplicatedIds = collectIds(duplicatedLayout.node.toJSON());
    expect(new Set(duplicatedIds).size).toBe(duplicatedIds.length);
    expect(duplicatedIds.some((id) => originalIds.includes(id))).toBe(false);
    expect(duplicatedLayout.node.child(0).child(0).child(0).attrs["data"]).toEqual({
      mode: "managed",
      mediaId: "cell-cross-section",
      alt: "Cross section of an animal cell",
    });
    expect(explanationSectionRecords(editor, duplicatedLayout.pos).map((s) => s.options)).toEqual(
      explanationSectionRecords(editor, originalLayout.pos).map((s) => s.options),
    );

    // 5. Structural clipboard copy/paste preserves references and assigns fresh stable ids.
    const clipboardEditor = createAuthoringEditor(
      pageDocument([
        originalLayout.node.toJSON(),
        {
          type: "paragraph",
          attrs: { id: trailingParagraphId },
        },
      ]),
    );
    const clipLayoutPos = findFirstPos(clipboardEditor, "layout");
    const clipOriginalIds = collectIds(
      requireArrangementFixture(clipboardEditor.state.doc.nodeAt(clipLayoutPos)).toJSON(),
    );
    const clipOriginalOptions = explanationSectionRecords(clipboardEditor, clipLayoutPos).map(
      (s) => s.options,
    );

    clipboardEditor.view.dispatch(
      clipboardEditor.state.tr.setSelection(
        NodeSelection.create(clipboardEditor.state.doc, clipLayoutPos),
      ),
    );
    const clipboardData = new DataTransfer();
    const copyEvent = createClipboardEvent("copy", clipboardData);
    clipboardEditor.view.dom.dispatchEvent(copyEvent);
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(clipboardData.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toContain(
      '"variant":"sticky-illustration"',
    );

    const trailingPos = findNodePosById(clipboardEditor, trailingParagraphId);
    clipboardEditor.view.dispatch(
      clipboardEditor.state.tr.setSelection(
        TextSelection.create(clipboardEditor.state.doc, trailingPos + 1),
      ),
    );
    const pasteEvent = createClipboardEvent("paste", clipboardData);
    clipboardEditor.view.dom.dispatchEvent(pasteEvent);
    expect(pasteEvent.defaultPrevented).toBe(true);

    const afterPasteLayouts = findAllLayouts(clipboardEditor);
    expect(afterPasteLayouts).toHaveLength(2);
    const pastedIds = collectIds(requireArrangementFixture(afterPasteLayouts[1]).node.toJSON());
    expect(new Set(pastedIds).size).toBe(pastedIds.length);
    expect(pastedIds.some((id) => clipOriginalIds.includes(id))).toBe(false);
    expect(
      explanationSectionRecords(
        clipboardEditor,
        requireArrangementFixture(afterPasteLayouts[1]).pos,
      ).map((s) => s.options),
    ).toEqual(clipOriginalOptions);

    // 6. Undo removes the pasted layout cleanly.
    expect(clipboardEditor.commands.undo()).toBe(true);
    expect(findAllLayouts(clipboardEditor)).toHaveLength(1);
  });

  it("establishes, canonicalizes, reopens, and validates runtime readiness while rejecting malformed options", () => {
    const layout = createStickyIllustrationContent({
      mediaPosition: "end",
      proportion: "text-wide",
      surface: "tinted",
      appearance: "stagger",
    });
    const doc = pageDocument([layout]);

    const established = establishAuthoringDocument({
      canonicalDocument: doc,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(established.status).toBe("supported");
    if (established.status !== "supported") return;

    const saved = canonicalizeAuthoringDocument({
      workingDocument: established.workingDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;

    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") return;
    expect(reopened.workingDocument).toEqual(established.workingDocument);

    const learnerReady = checkLearnerProjectionReadiness({
      workingDocument: reopened.workingDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
      destination: { status: "known", capabilities: runtimeCapabilities },
    });
    expect(learnerReady.status).toBe("supported");

    const runtimeReady = checkRuntimeDocumentReadiness(saved.canonicalDocument, runtimeComposition);
    expect(runtimeReady.status).toBe("supported");

    // Malformed layout options fail establishment with typed capability diagnostics.
    const badLayout = createStickyIllustrationContent(undefined);
    badLayout.attrs = {
      ...badLayout.attrs,
      options: { mediaPosition: "floating", proportion: "balanced", surface: "plain" },
    };
    const badResult = establishAuthoringDocument({
      canonicalDocument: pageDocument([badLayout]),
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(badResult.status).toBe("invalid");
    if (badResult.status === "invalid") {
      expect(badResult.issues[0]?.code).toBe("invalid_capability_attrs");
    }
  });

  it("renders learner runtime with zero authoring chrome, missing-image resilience, scoped state, and no global scroll listeners", async () => {
    const windowScrollSpy = vi.spyOn(window, "addEventListener");
    const documentScrollSpy = vi.spyOn(document, "addEventListener");

    try {
      const first = createStickyIllustrationContent({
        mediaPosition: "start",
        proportion: "balanced",
        surface: "plain",
      });
      const second = createStickyIllustrationContent({
        mediaPosition: "end",
        proportion: "media-wide",
        surface: "tinted",
      });
      const firstId = requireFixtureId(requireArrangementFixture(first.attrs)["id"]);
      const secondId = requireFixtureId(requireArrangementFixture(second.attrs)["id"]);
      const firstStep2Id = requireFixtureId(
        requireArrangementFixture(
          requireArrangementFixture(requireArrangementFixture(first.content)[2]).attrs,
        )["id"],
      );
      const secondStep3Id = requireFixtureId(
        requireArrangementFixture(
          requireArrangementFixture(requireArrangementFixture(second.content)[3]).attrs,
        )["id"],
      );

      const editor = new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({
          composition: runtimeComposition,
        }),
        content: pageDocument([first, second]),
      });
      mountedEditors.push(editor);

      render(createElement(EditorContent, { editor }));

      await waitFor(() => {
        expect(
          document.body.querySelectorAll(
            '[data-node="layout"][data-definition="sticky-illustration"]',
          ),
        ).toHaveLength(2);
        expect(document.body.querySelectorAll('[data-image-state="missing"]')).toHaveLength(2);
      });

      // Zero global scroll listeners registered anywhere.
      expect(windowScrollSpy.mock.calls.filter(([event]) => event === "scroll")).toHaveLength(0);
      expect(documentScrollSpy.mock.calls.filter(([event]) => event === "scroll")).toHaveLength(0);

      // Zero authoring chrome.
      expect(document.body.querySelector("[data-authoring-frame]")).toBeNull();
      expect(document.body.querySelector("[data-layout-add-ghost]")).toBeNull();
      expect(document.body.querySelector("[data-layout-section-menu-trigger]")).toBeNull();
      expect(document.body.querySelector("[data-authoring-move-handle]")).toBeNull();
      expect(document.body.querySelectorAll('[data-image-state="missing"]')).toHaveLength(2);

      // Scoped state isolation between instances on the same editor.
      setStickyIllustrationInstanceState(editor, firstId, {
        mode: "active",
        activeSectionId: firstStep2Id,
      });
      setStickyIllustrationInstanceState(editor, secondId, {
        mode: "active",
        activeSectionId: secondStep3Id,
      });

      expect(getStickyIllustrationInstanceState(editor, firstId)).toEqual({
        mode: "active",
        activeSectionId: firstStep2Id,
      });
      expect(getStickyIllustrationInstanceState(editor, secondId)).toEqual({
        mode: "active",
        activeSectionId: secondStep3Id,
      });

      await waitFor(() => {
        const roots = document.body.querySelectorAll(".sc-course-sticky-illustration");
        expect(roots[0]?.getAttribute("data-active-explanation-id")).toBe(firstStep2Id);
        expect(roots[0]?.getAttribute("data-active-highlight")).toBe("center");
        expect(roots[1]?.getAttribute("data-active-explanation-id")).toBe(secondStep3Id);
        expect(roots[1]?.getAttribute("data-active-highlight")).toBe("bottom");
      });
    } finally {
      windowScrollSpy.mockRestore();
      documentScrollSpy.mockRestore();
    }
  });

  it("guards highlight/caption configuration against media sections and exposes consistent Left/Right placement controls", () => {
    const placement = stickyIllustrationLayoutDefinition.configuration.controls.find(
      (control) => control.name === "mediaPosition",
    );
    expect(placement?.kind).toBe("select");
    if (placement?.kind === "select") {
      expect(
        placement.options?.map((option) => ({ value: option.value, label: option.label })),
      ).toEqual([
        { value: "start", label: "Left" },
        { value: "end", label: "Right" },
      ]);
      expect(placement.options?.[0]?.icon).toBeDefined();
      expect(placement.options?.[1]?.icon).toBeDefined();
      expect(placement.options?.[0]?.icon).not.toBe(placement.options?.[1]?.icon);
    }

    const sectionConfig = stickyIllustrationLayoutDefinition.section.configuration;
    expect(sectionConfig.controls.every((c) => c.visibleWhen?.name === "sectionRole")).toBe(true);
    expect(sectionConfig.controls.every((c) => c.visibleWhen?.equals === "explanation")).toBe(true);

    const editor = createAuthoringEditor(
      pageDocument([createStickyIllustrationContent(undefined)]),
    );
    const layoutPos = findFirstPos(editor, "layout");
    const mediaPos = findSectionPosAt(editor, layoutPos, 0);
    const explanationPos = findSectionPosAt(editor, layoutPos, 1);
    const mediaNode = requireArrangementFixture(editor.state.doc.nodeAt(mediaPos));
    const explanationNode = requireArrangementFixture(editor.state.doc.nodeAt(explanationPos));

    const editSchema = sectionConfig.editSchema;
    expect(editSchema).toBeDefined();
    if (!editSchema) return;

    const mediaDraft = requireArrangementFixture(sectionConfig.read)({
      target: { status: "ready", pos: mediaPos, node: mediaNode },
      attr: "options",
      schema: sectionConfig.schema,
      editSchema,
    });
    expect(mediaDraft).toMatchObject({ sectionRole: "media" });

    const explanationDraft = requireArrangementFixture(sectionConfig.read)({
      target: { status: "ready", pos: explanationPos, node: explanationNode },
      attr: "options",
      schema: sectionConfig.schema,
      editSchema,
    });
    expect(explanationDraft).toMatchObject({ sectionRole: "explanation" });

    // Attempting to apply highlight options onto the media section must return a typed refusal.
    const mediaApply = requireArrangementFixture(sectionConfig.apply)({
      tr: editor.state.tr,
      target: { status: "ready", pos: mediaPos, node: mediaNode },
      attr: "options",
      schema: sectionConfig.schema,
      editSchema,
      value: {
        highlight: "bottom-right",
        highlightLabel: "Should not apply",
        sectionRole: "media",
      },
    });
    expect(mediaApply.ok).toBe(false);
    if (!mediaApply.ok) {
      expect(mediaApply.issue.code).toBe("unsupported_section_settings_target");
      expect(mediaApply.issue.message).toContain("Illustration");
    }
    expect(editor.state.doc.nodeAt(mediaPos)?.attrs["options"]).toEqual({});

    // Blocker 2: Shared command boundary must refuse moving explanation to index 0, moving media,
    // duplicating media, and deleting media.
    const beforeDoc = editor.state.doc;
    expect(reorderLayoutSectionAt(editor, explanationPos, layoutPos, 0)).toBe(false);
    expect(reorderLayoutSectionAt(editor, mediaPos, layoutPos, 2)).toBe(false);
    expect(
      reorderLayoutSectionInTransaction(
        editor.state.tr,
        explanationPos,
        layoutPos,
        0,
        builtInLayoutRegistry,
      ),
    ).toBeNull();
    expect(
      reorderLayoutSectionInTransaction(
        editor.state.tr,
        mediaPos,
        layoutPos,
        2,
        builtInLayoutRegistry,
      ),
    ).toBeNull();
    expect(
      duplicateLayoutSectionAt(
        editor,
        mediaPos,
        authoringComposition.capabilities.contentIdentity.rewrites,
      ),
    ).toBe(false);
    expect(deleteLayoutSectionAt(editor, mediaPos)).toBe(false);
    expect(editor.state.doc.eq(beforeDoc)).toBe(true);

    // Applying highlight options onto an explanation section updates its options cleanly.
    const explanationApply = requireArrangementFixture(sectionConfig.apply)({
      tr: editor.state.tr,
      target: { status: "ready", pos: explanationPos, node: explanationNode },
      attr: "options",
      schema: sectionConfig.schema,
      editSchema,
      value: {
        highlight: "bottom-right",
        highlightLabel: "Updated label",
        sectionRole: "explanation",
      },
    });
    expect(explanationApply.ok).toBe(true);
    if (explanationApply.ok) {
      expect(explanationApply.tr.docChanged).toBe(true);
      expect(explanationApply.tr.doc.nodeAt(explanationPos)?.attrs["options"]).toEqual({
        highlight: "bottom-right",
        highlightLabel: "Updated label",
      });
    }
  });

  it("handles historical [explanation, media, explanation] safely without silent reordering or deletion and allows usable correction", () => {
    const base = createStickyIllustrationContent(undefined);
    const sections = requireArrangementFixture(base.content);
    const mediaSection = requireArrangementFixture(sections[0]);
    const step1 = requireArrangementFixture(sections[1]);
    const step2 = requireArrangementFixture(sections[2]);
    requireArrangementFixture(step1.attrs)["options"] = {
      highlight: "top",
      highlightLabel: "Historical first",
    };
    requireArrangementFixture(step2.attrs)["options"] = {
      highlight: "bottom",
      highlightLabel: "Historical second",
    };
    const historicalLayout: JSONContent = {
      ...base,
      content: [step1, mediaSection, step2],
    };
    const historicalDoc = pageDocument([historicalLayout]);

    // Establishment, canonicalization, and runtime readiness preserve authored order without silent mutation.
    const established = establishAuthoringDocument({
      canonicalDocument: historicalDoc,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(established.status).toBe("supported");
    if (established.status !== "supported") return;
    const saved = canonicalizeAuthoringDocument({
      workingDocument: established.workingDocument,
      capabilities: authoringCapabilities,
      authoringSchema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;
    const savedLayout = saved.canonicalDocument.content?.[0]?.content?.[0]?.content?.[0];
    expect(savedLayout?.content?.map((child) => child.attrs?.["role"])).toEqual([
      "explanation",
      "media",
      "explanation",
    ]);
    expect(checkRuntimeDocumentReadiness(saved.canonicalDocument, runtimeComposition).status).toBe(
      "supported",
    );

    const editor = createAuthoringEditor(established.workingDocument);
    const layoutPos = findFirstPos(editor, "layout");
    const expAPos = findSectionPosAt(editor, layoutPos, 0);
    const mediaPos = findSectionPosAt(editor, layoutPos, 1);
    const expBPos = findSectionPosAt(editor, layoutPos, 2);
    const identityRewrites = authoringComposition.capabilities.contentIdentity.rewrites;

    // Media remains non-duplicable, non-deletable, and non-movable; trailing explanation cannot move ahead of media.
    expect(duplicateLayoutSectionAt(editor, mediaPos, identityRewrites)).toBe(false);
    expect(deleteLayoutSectionAt(editor, mediaPos)).toBe(false);
    expect(reorderLayoutSectionAt(editor, mediaPos, layoutPos, 0)).toBe(false);
    expect(reorderLayoutSectionAt(editor, expBPos, layoutPos, 0)).toBe(false);
    expect(reorderLayoutSectionAt(editor, expBPos, layoutPos, 1)).toBe(false);
    expect(
      reorderLayoutSectionInTransaction(
        editor.state.tr,
        expBPos,
        layoutPos,
        0,
        builtInLayoutRegistry,
      ),
    ).toBeNull();

    // Usable correction: author can move the misplaced leading explanation after media to restore canonical order.
    expect(reorderLayoutSectionAt(editor, expAPos, layoutPos, 1)).toBe(true);
    const correctedLayout = requireArrangementFixture(editor.state.doc.nodeAt(layoutPos));
    expect(
      Array.from(
        { length: correctedLayout.childCount },
        (_, idx) => correctedLayout.child(idx).attrs["role"],
      ),
    ).toEqual(["media", "explanation", "explanation"]);
    expect(explanationSectionRecords(editor, layoutPos).map((step) => step.options)).toEqual([
      { highlight: "top", highlightLabel: "Historical first" },
      { highlight: "bottom", highlightLabel: "Historical second" },
    ]);

    // After correction, moving explanations back before media is refused.
    const correctedExp1Pos = findSectionPosAt(editor, layoutPos, 1);
    expect(reorderLayoutSectionAt(editor, correctedExp1Pos, layoutPos, 0)).toBe(false);

    // Duplicating and appending explanations still work cleanly.
    expect(duplicateLayoutSectionAt(editor, correctedExp1Pos, identityRewrites)).toBe(true);
    expect(appendLayoutSectionAt(editor, layoutPos, builtInLayoutRegistry)).toBe(true);
    expect(explanationSectionRecords(editor, layoutPos)).toHaveLength(4);
  });

  it("excludes media menu/settings across programmatic toggleMenu/openSettings and mounted bubble/sheet paths", async () => {
    const editor = createAuthoringEditor(
      pageDocument([createStickyIllustrationContent(undefined)]),
    );
    const layoutPos = findFirstPos(editor, "layout");
    const mediaPos = findSectionPosAt(editor, layoutPos, 0);
    const explanationPos = findSectionPosAt(editor, layoutPos, 1);
    const mediaId = requireFixtureId(
      requireArrangementFixture(editor.state.doc.nodeAt(mediaPos)).attrs["id"],
    );
    const explanationId = requireFixtureId(
      requireArrangementFixture(editor.state.doc.nodeAt(explanationPos)).attrs["id"],
    );
    const mediaTarget = { kind: InteractionTargetKind.Section, pos: mediaPos, id: mediaId };
    const explanationTarget = {
      kind: InteractionTargetKind.Section,
      pos: explanationPos,
      id: explanationId,
    };

    const store = getInteractionFacadeStoreForEditor(editor);
    const commands = createInteractionOwnerCommandPorts(editor.view, builtInBlockRegistry);
    const alignmentTargetPort = createAlignmentTargetPort({
      blockDefinitions: builtInBlockRegistry,
      layoutDefinitions: builtInLayoutRegistry,
      surfaceVariants: authoringCapabilities.surfaces,
    });
    const renderers = createStructuralInteractionBubbleRendererMap(
      layoutStructuralInteractionBubbleRendererBindings,
    );

    // Mount real InteractionSettingsSheetHost with InteractionProvider.
    const mounted = render(
      <AppThemeProvider appearance="light">
        <InteractionProvider store={store}>
          <InteractionSettingsSheetHost
            blockDefinitions={builtInBlockRegistry}
            editor={editor}
            surfaceAuthoringChrome={builtInSurfaceAuthoringChromeResolver}
          />
        </InteractionProvider>
      </AppThemeProvider>,
    );

    // 1. Programmatic toggleMenu on media section must NOT allow arrangement menu or expose any media controls.
    expect(commands.toggleMenu(mediaTarget)).toBe(true);
    const mediaMenuSnapshot = store.getState().snapshot;
    expect(mediaMenuSnapshot.chromeSlots.arrangementMenu.visible).toBe(false);
    expect(
      resolveStructuralInteractionBubbleModel(
        editor,
        mediaMenuSnapshot,
        alignmentTargetPort,
        renderers,
      ),
    ).toBeNull();

    // Direct LayoutMenuBubbleContent mount for media descriptor must also render nothing.
    const mediaDescriptor = resolveStructuralChromeTargetDescriptor(editor.state, mediaTarget);
    expect(mediaDescriptor?.kind).toBe(InteractionTargetKind.Section);
    if (mediaDescriptor?.kind === InteractionTargetKind.Section) {
      const directBubble = render(
        <AppThemeProvider appearance="light">
          <InteractionProvider store={store}>
            <LayoutMenuBubbleContent
              descriptor={mediaDescriptor}
              editor={editor}
              snapshot={resolveLayoutMenuSnapshot(mediaDescriptor)}
            />
          </InteractionProvider>
        </AppThemeProvider>,
      );
      expect(directBubble.queryByRole("button", { name: "Duplicate section" })).toBeNull();
      expect(directBubble.queryByRole("button", { name: "Delete section" })).toBeNull();
      expect(directBubble.queryByRole("button", { name: "Open section settings" })).toBeNull();
      expect(directBubble.queryByRole("combobox", { name: /Illustration highlight/ })).toBeNull();
      directBubble.unmount();
    }

    // 2. Programmatic openSettings on media section must NOT open an empty settings sheet.
    expect(commands.openSettings(mediaTarget)).toBe(true);
    expect(store.getState().snapshot.chromeSlots.settingsSheet.visible).toBe(false);
    expect(
      resolveInteractionSettingsSheetDescriptor(
        editor,
        mediaTarget,
        builtInBlockRegistry,
        builtInSurfaceAuthoringChromeResolver,
      ),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    // 3. Programmatic toggleMenu on explanation section opens the menu with valid controls.
    expect(commands.dismissInteraction()).toBe(true);
    expect(commands.toggleMenu(explanationTarget)).toBe(true);
    const expMenuSnapshot = store.getState().snapshot;
    expect(expMenuSnapshot.chromeSlots.arrangementMenu.visible).toBe(true);
    const expBubbleModel = resolveStructuralInteractionBubbleModel(
      editor,
      expMenuSnapshot,
      alignmentTargetPort,
      renderers,
    );
    expect(expBubbleModel).not.toBeNull();
    const expBubbleRender = render(
      <AppThemeProvider appearance="light">
        <Tooltip.Provider>
          <InteractionProvider store={store}>
            {requireArrangementFixture(expBubbleModel).content}
          </InteractionProvider>
        </Tooltip.Provider>
      </AppThemeProvider>,
    );
    expect(expBubbleRender.getByRole("button", { name: "Duplicate section" })).toBeInTheDocument();
    expect(expBubbleRender.getByRole("button", { name: "Delete section" })).toBeInTheDocument();
    expect(
      expBubbleRender.getByRole("button", { name: "Open section settings" }),
    ).toBeInTheDocument();
    expect(
      expBubbleRender.getByRole("combobox", { name: /Illustration highlight/ }),
    ).toBeInTheDocument();
    expBubbleRender.unmount();

    // 4. Programmatic openSettings on explanation section mounts the highlight settings sheet.
    expect(commands.openSettings(explanationTarget)).toBe(true);
    expect(store.getState().snapshot.chromeSlots.settingsSheet.visible).toBe(true);
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByText("Explanation highlight")).toBeInTheDocument();
      expect(screen.getByLabelText("Highlight caption")).toBeInTheDocument();
    });
    mounted.unmount();
  });
});

describe("selectActiveStickyExplanation deterministic tie-break", () => {
  it("prefers the explanation covering the reading anchor over a peeking sibling", () => {
    const observations = [
      buildStickyIllustrationObservation({
        sectionId: "step-1",
        orderIndex: 0,
        elementRect: { top: -200, bottom: 700, height: 900 },
        rootTop: 0,
        rootBottom: 900,
      }),
      buildStickyIllustrationObservation({
        sectionId: "step-2",
        orderIndex: 1,
        elementRect: { top: 740, bottom: 880, height: 140 },
        rootTop: 0,
        rootBottom: 900,
      }),
    ];

    expect(selectActiveStickyExplanation(observations, { rootHeight: 900 })).toBe("step-1");
  });

  it("prefers higher effective visibility when neither covers the reading anchor", () => {
    // Anchor at 35% of 900 = 315px (falls in the gap between 280 and 350).
    const observations = [
      buildStickyIllustrationObservation({
        sectionId: "step-1",
        orderIndex: 0,
        elementRect: { top: -120, bottom: 280, height: 400 },
        rootTop: 0,
        rootBottom: 900,
      }),
      buildStickyIllustrationObservation({
        sectionId: "step-2",
        orderIndex: 1,
        elementRect: { top: 350, bottom: 650, height: 300 },
        rootTop: 0,
        rootBottom: 900,
      }),
    ];

    expect(selectActiveStickyExplanation(observations, { rootHeight: 900 })).toBe("step-2");
  });

  it("breaks equal visibility and equal anchor distance deterministically by semantic order regardless of input permutation", () => {
    // Anchor at 35% of 1000 = 350px; step-1 is [100..300] (50px above anchor), step-2 is [400..600] (50px below anchor).
    const step1 = buildStickyIllustrationObservation({
      sectionId: "step-1",
      orderIndex: 0,
      elementRect: { top: 100, bottom: 300, height: 200 },
      rootTop: 0,
      rootBottom: 1000,
    });
    const step2 = buildStickyIllustrationObservation({
      sectionId: "step-2",
      orderIndex: 1,
      elementRect: { top: 400, bottom: 600, height: 200 },
      rootTop: 0,
      rootBottom: 1000,
    });

    expect(selectActiveStickyExplanation([step1, step2], { rootHeight: 1000 })).toBe("step-1");
    expect(selectActiveStickyExplanation([step2, step1], { rootHeight: 1000 })).toBe("step-1");
  });

  it("keeps the last explanation active when scrolled below and the first when scrolled above", () => {
    const allAbove = [
      buildStickyIllustrationObservation({
        sectionId: "step-1",
        orderIndex: 0,
        elementRect: { top: -700, bottom: -500, height: 200 },
        rootTop: 0,
        rootBottom: 800,
      }),
      buildStickyIllustrationObservation({
        sectionId: "step-2",
        orderIndex: 1,
        elementRect: { top: -450, bottom: -250, height: 200 },
        rootTop: 0,
        rootBottom: 800,
      }),
      buildStickyIllustrationObservation({
        sectionId: "step-3",
        orderIndex: 2,
        elementRect: { top: -200, bottom: -20, height: 180 },
        rootTop: 0,
        rootBottom: 800,
      }),
    ];
    expect(selectActiveStickyExplanation(allAbove, { rootHeight: 800 })).toBe("step-3");

    const allBelow = [
      buildStickyIllustrationObservation({
        sectionId: "step-1",
        orderIndex: 0,
        elementRect: { top: 900, bottom: 1100, height: 200 },
        rootTop: 0,
        rootBottom: 800,
      }),
      buildStickyIllustrationObservation({
        sectionId: "step-2",
        orderIndex: 1,
        elementRect: { top: 1150, bottom: 1350, height: 200 },
        rootTop: 0,
        rootBottom: 800,
      }),
    ];
    expect(selectActiveStickyExplanation(allBelow, { rootHeight: 800 })).toBe("step-1");
  });
});

function createAuthoringEditor(content: JSONContent): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: authoringComposition,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);
  return editor;
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "stickytest01" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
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

function findNodePosById(editor: Editor, id: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.attrs["id"] === id) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing node "${id}".`);
  return found;
}

function findAllLayouts(editor: Editor) {
  const found: Array<{
    pos: number;
    node: NonNullable<ReturnType<typeof editor.state.doc.nodeAt>>;
  }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "layout") {
      found.push({ pos, node });
    }
    return true;
  });
  return found;
}

function findSectionPosAt(editor: Editor, layoutPos: number, childIndex: number): number {
  const layout = editor.state.doc.nodeAt(layoutPos);
  if (!layout || layout.type.name !== "layout") throw new Error("Expected layout.");
  let pos = layoutPos + 1;
  for (let index = 0; index < childIndex; index += 1) {
    pos += layout.child(index).nodeSize;
  }
  return pos;
}

function explanationSectionRecords(editor: Editor, layoutPos: number) {
  const layout = editor.state.doc.nodeAt(layoutPos);
  if (!layout || layout.type.name !== "layout") throw new Error("Expected layout.");
  const results: Array<{ id: string; options: unknown }> = [];
  layout.forEach((child) => {
    if (child.type.name === "section" && child.attrs["role"] !== "media") {
      results.push({
        id: requireFixtureId(child.attrs["id"]),
        options: child.attrs["options"],
      });
    }
  });
  return results;
}

function collectIds(node: JSONContent): string[] {
  const id = typeof node.attrs?.["id"] === "string" ? [node.attrs["id"]] : [];
  return [...id, ...(node.content?.flatMap(collectIds) ?? [])];
}

function requireFixtureId(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected an arrangement fixture ID.");
  return value;
}
