import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  ScaffoldDocumentContentSchema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
  type TimelineActionV1,
} from "@scaffold/contracts";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { Editor, type JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vite-plus/test";

import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { projectAuthoringCourseStructure } from "@/document/authoring/course-structure/project-authoring-course-structure";
import { setSemanticLabelChecked } from "@/document/model/commands/semantic-label";
import {
  buildDocumentTree,
  type DocumentTreeSnapshot,
  type DocumentTreeItem,
  type DocumentItemLocation,
} from "@/document/model/document-tree";
import { DocumentTreeSnapshotBuildError } from "@/document/model/document-tree/document-tree-snapshot-builder";
import { cloneJsonWithIdentityMap } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { mcqBlockDefinition } from "@/editor/blocks/assessment/mcq/mcq-definition";
import { quizBlockDefinition } from "@/editor/blocks/assessment/quiz/quiz-definition";
import { codeBlockDefinition } from "@/editor/blocks/code/code-block/code-block-definition";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "@/editor/blocks/figure-composition/annotated-figure/content";
import {
  emptyGalleryData,
  emptyGalleryItemData,
  GALLERY_NODE,
  galleryItemNode,
} from "@/editor/blocks/figure-composition/gallery/content";
import { tableBlockDefinition } from "@/editor/blocks/structured-content/table/table-definition";
import { slideQuizSurfaceDefinition } from "@/editor/surfaces/model/templates/assessment/slide-quiz";
import { slideTwoColumnsSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-two-columns";
import { createScaffoldDocumentContent } from "@/format/artifact";

import { projectPresentationTimeline } from "./presentation-timeline-projection";

const IDS = {
  surface: nodeId("surface"),
  otherSurface: nodeId("other-surface"),
  region: nodeId("region"),
  owner: nodeId("owner"),
  member: nodeId("member"),
  passive: nodeId("passive"),
  missing: nodeId("missing"),
} as const;

describe("projectPresentationTimeline", () => {
  it("derives current-Surface rows and joins flat actions without copying portable data", () => {
    const semantics = semanticSnapshot([
      semanticItem(IDS.surface, "surface", {
        actionIds: ["reveal"],
        children: [
          semanticItem(IDS.region, "region", {
            children: [
              semanticItem(IDS.owner, "block", {
                actionIds: ["reveal", "emphasize"],
                reconstructableCommandTypes: ["select-tab"],
                children: [
                  semanticItem(IDS.member, "exposed-child", {
                    actionIds: ["reveal"],
                  }),
                  semanticItem(IDS.passive, "exposed-child"),
                ],
              }),
            ],
          }),
        ],
      }),
      semanticItem(IDS.otherSurface, "surface"),
    ]);
    const wait = manualWait("wait", 100);
    const ownerAction = targetCommand("command", IDS.owner, "select-tab", 200);
    const navigation = navigationTrigger("navigation", IDS.otherSurface, 300);
    const memberAction = animate("member-action", IDS.member, "reveal", 400);
    const surfaceAction = animate("surface-action", IDS.surface, "reveal", 500);
    const configuration = presentation([
      wait,
      ownerAction,
      navigation,
      memberAction,
      surfaceAction,
    ]);

    const projection = projectPresentationTimeline(IDS.surface, semantics, configuration);

    expect(projection).toMatchObject({
      surfaceId: IDS.surface,
      configurationState: "present",
      durationMs: 10_000,
      diagnostics: [],
    });
    expect(projection.narration).toBe(configuration.surfaces[0]?.narration);
    expect(projection.transition).toBe(configuration.surfaces[0]?.transition);
    expect(projection.orderedActionIds).toEqual([
      wait.id,
      ownerAction.id,
      navigation.id,
      memberAction.id,
      surfaceAction.id,
    ]);
    expect(Object.isFrozen(projection.orderedActionIds)).toBe(true);
    expect(
      projection.rows.map(({ targetId, parentTargetId, depth }) => ({
        targetId,
        parentTargetId,
        depth,
      })),
    ).toEqual([
      { targetId: IDS.surface, parentTargetId: null, depth: 0 },
      { targetId: IDS.owner, parentTargetId: IDS.surface, depth: 1 },
      { targetId: IDS.member, parentTargetId: IDS.owner, depth: 2 },
    ]);

    const [surfaceRow, ownerRow, memberRow] = projection.rows;
    expect(surfaceRow?.actions).toEqual([wait, navigation, surfaceAction]);
    expect(ownerRow?.actions).toEqual([ownerAction]);
    expect(memberRow?.actions).toEqual([memberAction]);
    expect(surfaceRow?.actions[0]).toBe(wait);
    expect(ownerRow?.actions[0]).toBe(ownerAction);
    expect(memberRow?.actions[0]).toBe(memberAction);
    expect(ownerRow?.capabilities).toEqual({
      visualActionIds: ["reveal", "emphasize"],
      reconstructableCommandTypes: ["select-tab"],
      disabledReason: null,
    });
    expect(ownerRow?.label).toBe("owner label");
    expect(configuration.surfaces[0]?.actions[1]).not.toHaveProperty("label");
  });

  it("projects eligible targets without actions while Presentation remains absent", () => {
    const semantics = semanticSnapshot([
      semanticItem(IDS.surface, "surface", {
        children: [
          semanticItem(IDS.owner, "block", { actionIds: ["emphasize"] }),
          semanticItem(IDS.member, "exposed-child", {
            reconstructableCommandTypes: ["select-tab"],
          }),
          semanticItem(IDS.passive, "exposed-child"),
        ],
      }),
    ]);

    const projection = projectPresentationTimeline(IDS.surface, semantics, null);

    expect(projection).toMatchObject({
      configurationState: "absent",
      durationMs: null,
      narration: null,
      transition: null,
      diagnostics: [],
    });
    expect(projection.rows.map((row) => row.targetId)).toEqual([
      IDS.surface,
      IDS.owner,
      IDS.member,
    ]);
    expect(projection.rows.every((row) => row.actions.length === 0)).toBe(true);
  });

  it("retains stale actions on the Surface row and reports narrow source diagnostics", () => {
    const currentTarget = semanticItem(IDS.owner, "block", { actionIds: ["emphasize"] });
    const semantics = semanticSnapshot([
      semanticItem(IDS.surface, "surface", { children: [currentTarget] }),
      semanticItem(IDS.otherSurface, "surface", {
        children: [semanticItem(IDS.member, "exposed-child", { actionIds: ["reveal"] })],
      }),
    ]);
    const missingTarget = animate("missing-target", IDS.missing, "reveal", 100);
    const movedTarget = animate("moved-target", IDS.member, "reveal", 200);
    const changedCapability = animate("changed-capability", IDS.owner, "reveal", 300);
    const missingDestination = navigationTrigger("missing-destination", IDS.missing, 400);
    const missingWaitTarget = learnerWait("missing-wait-target", IDS.missing, 500);

    const projection = projectPresentationTimeline(
      IDS.surface,
      semantics,
      presentation([
        missingTarget,
        movedTarget,
        changedCapability,
        missingDestination,
        missingWaitTarget,
      ]),
    );

    expect(projection.rows[0]?.actions).toEqual([
      missingTarget,
      movedTarget,
      missingDestination,
      missingWaitTarget,
    ]);
    expect(projection.rows[1]?.actions).toEqual([changedCapability]);
    expect(projection.diagnostics).toEqual([
      {
        reason: "action-target-not-found",
        surfaceId: IDS.surface,
        actionId: missingTarget.id,
        targetId: IDS.missing,
      },
      {
        reason: "action-target-on-another-surface",
        surfaceId: IDS.surface,
        actionId: movedTarget.id,
        targetId: IDS.member,
        currentSurfaceId: IDS.otherSurface,
      },
      {
        reason: "visual-capability-not-declared",
        surfaceId: IDS.surface,
        actionId: changedCapability.id,
        targetId: IDS.owner,
        capabilityId: "reveal",
      },
      {
        reason: "navigation-surface-not-found",
        surfaceId: IDS.surface,
        actionId: missingDestination.id,
        destinationSurfaceId: IDS.missing,
      },
      {
        reason: "action-target-not-found",
        surfaceId: IDS.surface,
        actionId: missingWaitTarget.id,
        targetId: IDS.missing,
      },
    ]);
  });

  it("represents a missing current Surface or Timeline without inventing either", () => {
    const semantics = semanticSnapshot([semanticItem(IDS.surface, "surface")]);

    expect(projectPresentationTimeline(IDS.missing, semantics, null)).toEqual({
      surfaceId: IDS.missing,
      configurationState: "absent",
      durationMs: null,
      narration: null,
      transition: null,
      orderedActionIds: [],
      rows: [],
      diagnostics: [{ reason: "surface-not-found", surfaceId: IDS.missing }],
    });

    const configuration = presentation([], IDS.otherSurface);
    expect(projectPresentationTimeline(IDS.surface, semantics, configuration)).toMatchObject({
      configurationState: "present",
      rows: [expect.objectContaining({ targetId: IDS.surface, actions: [] })],
      diagnostics: [{ reason: "surface-timeline-not-found", surfaceId: IDS.surface }],
    });
  });

  it("throws malformed portable configuration and semantic identity defects", () => {
    const surface = semanticItem(IDS.surface, "surface");
    const semantics = semanticSnapshot([surface]);
    const malformed: PresentationConfigurationV1 = {
      ...presentation([]),
      surfaces: [{ ...requirePresent(presentation([]).surfaces[0]), durationMs: -1 }],
    };

    expect(() => projectPresentationTimeline(IDS.surface, semantics, malformed)).toThrow();

    const brokenSnapshot: DocumentTreeSnapshot = {
      ...semantics,
      itemById: new Map([[IDS.surface, { ...surface, id: IDS.otherSurface }]]),
    };
    expect(() => projectPresentationTimeline(IDS.surface, brokenSnapshot, null)).toThrow(
      /semantic item identity/i,
    );
  });

  it("emits a stale transcript diagnostic when narration asset differs from transcript source", () => {
    const surface = semanticItem(IDS.surface, "surface");
    const semantics = semanticSnapshot([surface]);
    const narrationSource = { mode: "managed" as const, mediaId: "narration-v2" };
    const transcriptSource = { mode: "managed" as const, mediaId: "narration-v1" };
    const config: PresentationConfigurationV1 = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId: IDS.surface,
          durationMs: 10_000,
          layerTracks: [],
          narration: {
            source: narrationSource,
            transcript: {
              source: transcriptSource,
              language: "en",
              cues: [{ id: dataId("cue00001"), startMs: 0, endMs: 2_000, text: "Stale cue" }],
            },
          },
          actions: [],
        },
      ],
    };

    const projected = projectPresentationTimeline(IDS.surface, semantics, config);
    expect(projected.diagnostics).toEqual([
      {
        reason: "narration-transcript-stale",
        surfaceId: IDS.surface,
        narrationSource,
        transcriptSource,
      },
    ]);
  });

  it("projects real title, prose, image, table, nested layout and quiz targets while excluding unsupported classes", () => {
    const application = createScaffoldApplication();
    const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
      createCourseDocumentAuthoringEnvironment({ composition: application.authoring }),
    );
    const fixture = createRealSlideshowProjectionFixture();
    const compilation = buildCompilationSnapshot(
      ScaffoldDocumentContentSchema.parse(fixture.document),
      1,
      authoringEnv.schema,
      application.authoring.documentTree,
    );

    const staleQuizAction = animate("stale-quiz", fixture.quizId, "reveal", 250);
    const staleCodeBlockAction = animate("stale-code", fixture.codeBlockId, "reveal", 350);
    const titleAction = animate("title-reveal", fixture.slideTitleId, "reveal", 100);
    const projection = projectPresentationTimeline(
      fixture.surfaceId,
      compilation.documentTree,
      presentation([titleAction, staleQuizAction, staleCodeBlockAction], fixture.surfaceId),
    );
    const rowById = new Map(projection.rows.map((row) => [row.targetId, row]));

    for (const supportedId of fixture.supportedVisualTargetIds) {
      const item = compilation.documentTree.itemById.get(supportedId);
      const row = rowById.get(supportedId);
      expect(item, `semantic item for ${supportedId}`).toBeDefined();
      expect(item?.presentation.actionIds).toEqual(["reveal", "hide", "emphasize"]);
      expect(row, `timeline row for ${supportedId}`).toBeDefined();
      expect(row?.capabilities.visualActionIds).toEqual(["reveal", "hide", "emphasize"]);
    }

    expect(rowById.get(fixture.tabOneSectionId)?.capabilities.reconstructableCommandTypes).toEqual([
      "select",
    ]);
    expect(
      rowById.get(fixture.accordionSectionId)?.capabilities.reconstructableCommandTypes,
    ).toEqual(["open", "close"]);

    // Without stale actions, deliberately unsupported classes are never advertised as visual rows.
    const cleanProjection = projectPresentationTimeline(
      fixture.surfaceId,
      compilation.documentTree,
      null,
    );
    const cleanRowIds = new Set(cleanProjection.rows.map((row) => row.targetId));
    for (const unsupportedId of [
      ...fixture.indexedUnsupportedTargetIds,
      ...fixture.unindexedTargetIds,
    ]) {
      expect(cleanRowIds.has(unsupportedId), `clean row should exclude ${unsupportedId}`).toBe(
        false,
      );
    }

    for (const targetId of fixture.indexedUnsupportedTargetIds) {
      const item = compilation.documentTree.itemById.get(targetId);
      expect(item, `Document Tree item for ${targetId}`).toBeDefined();
      expect(
        item?.presentation.actionIds,
        `indexed target ${targetId} has no visual actions`,
      ).toEqual([]);
    }
    for (const targetId of fixture.unindexedTargetIds) {
      expect(compilation.documentTree.itemById.has(targetId), `unindexed target ${targetId}`).toBe(
        false,
      );
    }

    // Stale actions targeting quiz / code_block produce visual-capability-not-declared diagnostics.
    expect(projection.diagnostics).toEqual([
      {
        reason: "visual-capability-not-declared",
        surfaceId: fixture.surfaceId,
        actionId: staleQuizAction.id,
        targetId: fixture.quizId,
        capabilityId: "reveal",
      },
      {
        reason: "visual-capability-not-declared",
        surfaceId: fixture.surfaceId,
        actionId: staleCodeBlockAction.id,
        targetId: fixture.codeBlockId,
        capabilityId: "reveal",
      },
    ]);

    // Assessment surface root advertises zero visual actions.
    const quizSurfaceProjection = projectPresentationTimeline(
      fixture.quizSurfaceId,
      compilation.documentTree,
      null,
    );
    expect(quizSurfaceProjection.rows).toHaveLength(1);
    expect(quizSurfaceProjection.rows[0]?.targetId).toBe(fixture.quizSurfaceId);
    expect(quizSurfaceProjection.rows[0]?.capabilities.visualActionIds).toEqual([]);
  });

  it("preserves exact identity across semantic label editing and cloning, and rejects duplicate IDs", () => {
    const application = createScaffoldApplication();
    const fixture = createRealSlideshowProjectionFixture();
    const editor = new Editor({
      editable: true,
      extensions: createCourseDocumentAuthoringExtensions({
        composition: application.authoring,
        editable: true,
      }),
      content: structuredClone(fixture.document),
    });

    try {
      const labelEdits = [
        { targetId: fixture.slideTitleId, label: "Opening title" },
        { targetId: fixture.proseParagraphId, label: "Core narrative" },
        { targetId: fixture.imageBlockId, label: "Architecture figure" },
        { targetId: fixture.tabsLayoutId, label: "Nested tabs" },
        { targetId: fixture.accordionSectionId, label: "Deep section" },
      ] as const;

      for (const edit of labelEdits) {
        const location = findNodePositionById(editor.state.doc, edit.targetId);
        const result = setSemanticLabelChecked({
          tr: editor.state.tr,
          target: location,
          value: edit.label,
        });
        expect(result.ok).toBe(true);
        if (result.ok) editor.view.dispatch(result.tr);
      }

      const courseStructure = projectAuthoringCourseStructure(editor.state.doc);
      if (!courseStructure) throw new Error("Expected slideshow course structure.");
      const editedSnapshot = buildDocumentTree({
        doc: editor.state.doc,
        courseStructure,
        definitions: application.authoring.documentTree,
        revision: 2,
      });
      const editedProjection = projectPresentationTimeline(
        fixture.surfaceId,
        editedSnapshot,
        presentation(
          [animate("keep-title", fixture.slideTitleId, "reveal", 200)],
          fixture.surfaceId,
        ),
      );
      const editedRowById = new Map(editedProjection.rows.map((row) => [row.targetId, row]));

      for (const edit of labelEdits) {
        expect(editedRowById.get(edit.targetId)?.label).toBe(edit.label);
      }
      expect(editedRowById.get(fixture.slideTitleId)?.actions).toHaveLength(1);
      expect(editedProjection.diagnostics).toEqual([]);

      // Cloning a Layer assigns distinct non-colliding IDs while keeping original identities intact.
      const clonedDocument = structuredClone(fixture.document);
      const courseDoc = clonedDocument.content?.[0];
      const surface = courseDoc?.content?.find(
        (node) => node.type === "surface" && node.attrs?.["id"] === fixture.surfaceId,
      );
      const primaryRegion = surface?.content?.find(
        (node) => node.type === "region" && node.attrs?.["role"] === "primary",
      );
      const originalLayerA = primaryRegion?.content?.[0];
      if (!primaryRegion || !originalLayerA) throw new Error("Expected primary Region Layer A.");
      const cloned = cloneJsonWithIdentityMap(originalLayerA, {
        identityRewrites: application.capabilities.contentIdentity.rewrites,
      });
      primaryRegion.content = [...(primaryRegion.content ?? []), cloned.content];

      const authoringEnv = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: application.authoring }),
      );
      const clonedCompilation = buildCompilationSnapshot(
        ScaffoldDocumentContentSchema.parse(clonedDocument),
        3,
        authoringEnv.schema,
        application.authoring.documentTree,
      );
      const clonedProjection = projectPresentationTimeline(
        fixture.surfaceId,
        clonedCompilation.documentTree,
        null,
      );
      const clonedRowIds = new Set(clonedProjection.rows.map((row) => row.targetId));

      for (const originalId of [fixture.proseParagraphId, fixture.imageBlockId, fixture.tableId]) {
        const clonedId = cloned.nodeIdChanges.get(originalId);
        expect(clonedId).toBeDefined();
        expect(clonedId).not.toBe(originalId);
        expect(clonedRowIds.has(originalId)).toBe(true);
        expect(clonedRowIds.has(requirePresent(clonedId))).toBe(true);
      }

      // Duplicate IDs remain an invariant failure in both buildDocumentTree and timeline projection.
      const expectDuplicateDocumentFails = (
        mutate: (docJson: JSONContent) => void,
        expectedItemId: EmbeddedNodeId,
      ) => {
        const duplicateDocument = structuredClone(fixture.document);
        mutate(duplicateDocument);
        const dupDoc = authoringEnv.schema.nodeFromJSON(duplicateDocument);
        const dupStructure = projectAuthoringCourseStructure(dupDoc);
        if (!dupStructure) throw new Error("Expected duplicate slideshow structure.");
        const build = () =>
          buildDocumentTree({
            doc: dupDoc,
            courseStructure: dupStructure,
            definitions: application.authoring.documentTree,
            revision: 4,
          });
        expect(build).toThrowError(DocumentTreeSnapshotBuildError);
        expect(build).toThrowError(
          expect.objectContaining({ code: "duplicate-item-id", itemId: expectedItemId }),
        );
      };

      const findPrimaryLayers = (docJson: JSONContent) => {
        const dupCourseDoc = docJson.content?.[0];
        const dupSurface = dupCourseDoc?.content?.find(
          (node) => node.type === "surface" && node.attrs?.["id"] === fixture.surfaceId,
        );
        const dupRegion = dupSurface?.content?.find(
          (node) => node.type === "region" && node.attrs?.["role"] === "primary",
        );
        const layerA = dupRegion?.content?.[0];
        const layerB = dupRegion?.content?.[1];
        if (!layerA?.content || !layerB?.content) {
          throw new Error("Expected primary Region Layers A and B.");
        }
        return { layerA, layerB };
      };

      // Structural duplicate inside the same Layer.
      expectDuplicateDocumentFails((docJson) => {
        const { layerA } = findPrimaryLayers(docJson);
        requirePresent(layerA.content).push({
          type: "image_block",
          attrs: { id: fixture.imageBlockId, data: null },
        });
      }, fixture.imageBlockId);

      // Rich-text duplicate paragraphs inside the same Layer.
      expectDuplicateDocumentFails((docJson) => {
        const { layerA } = findPrimaryLayers(docJson);
        requirePresent(layerA.content).push({
          type: "paragraph",
          attrs: { id: fixture.proseParagraphId },
          content: [{ type: "text", text: "Duplicate same-layer paragraph" }],
        });
      }, fixture.proseParagraphId);

      // Rich-text duplicate paragraphs across different Layers.
      expectDuplicateDocumentFails((docJson) => {
        const { layerB } = findPrimaryLayers(docJson);
        requirePresent(layerB.content).push({
          type: "paragraph",
          attrs: { id: fixture.proseParagraphId },
          content: [{ type: "text", text: "Duplicate cross-layer paragraph" }],
        });
      }, fixture.proseParagraphId);

      // Rich-text paragraph colliding with a structural Block.
      expectDuplicateDocumentFails((docJson) => {
        const { layerB } = findPrimaryLayers(docJson);
        requirePresent(layerB.content).push({
          type: "paragraph",
          attrs: { id: fixture.imageBlockId },
          content: [{ type: "text", text: "Collides with structural block" }],
        });
      }, fixture.imageBlockId);

      // Published exposed-child (Gallery item) colliding with a paragraph in another Layer.
      expectDuplicateDocumentFails((docJson) => {
        const { layerB } = findPrimaryLayers(docJson);
        requirePresent(layerB.content).push({
          type: "paragraph",
          attrs: { id: fixture.galleryItemId },
          content: [{ type: "text", text: "Collides with exposed gallery item" }],
        });
      }, fixture.galleryItemId);

      // Published exposed-child (Annotated Figure annotation) colliding with a paragraph in another Layer.
      expectDuplicateDocumentFails((docJson) => {
        const { layerB } = findPrimaryLayers(docJson);
        requirePresent(layerB.content).push({
          type: "paragraph",
          attrs: { id: fixture.annotationId },
          content: [{ type: "text", text: "Collides with exposed annotation" }],
        });
      }, fixture.annotationId);

      // Two distinct published exposed-child Gallery items inside the same Gallery sharing an ID.
      expectDuplicateDocumentFails((docJson) => {
        const dupCourseDoc = docJson.content?.[0];
        const dupSurface = dupCourseDoc?.content?.find(
          (node) => node.type === "surface" && node.attrs?.["id"] === fixture.surfaceId,
        );
        const secondaryRegion = dupSurface?.content?.find(
          (node) => node.type === "region" && node.attrs?.["role"] === "secondary",
        );
        const tabs = secondaryRegion?.content?.[0]?.content?.[0];
        const tabThree = tabs?.content?.[2];
        const gallery = tabThree?.content?.[0]?.content?.[0];
        if (!gallery?.content?.[0]) throw new Error("Expected Gallery item in tab three.");
        gallery.content.push(structuredClone(gallery.content[0]));
      }, fixture.galleryItemId);

      // Surface-owned slide title colliding with a paragraph in a Layer.
      expectDuplicateDocumentFails((docJson) => {
        const { layerB } = findPrimaryLayers(docJson);
        requirePresent(layerB.content).push({
          type: "paragraph",
          attrs: { id: fixture.slideTitleId },
          content: [{ type: "text", text: "Collides with slide title" }],
        });
      }, fixture.slideTitleId);

      const duplicatedItem = requirePresent(editedSnapshot.itemById.get(fixture.slideTitleId));
      const brokenSurfaceItem: DocumentTreeItem = {
        ...requirePresent(editedSnapshot.itemById.get(fixture.surfaceId)),
        children: [duplicatedItem, duplicatedItem],
      };
      const brokenItemById = new Map(editedSnapshot.itemById);
      brokenItemById.set(fixture.surfaceId, brokenSurfaceItem);
      expect(() =>
        projectPresentationTimeline(
          fixture.surfaceId,
          { ...editedSnapshot, itemById: brokenItemById },
          null,
        ),
      ).toThrow(/duplicate identity/i);
    } finally {
      editor.destroy();
    }
  });

  it("classifies disabledReason targets with nonempty actionIds as non-selectable and diagnoses existing animate actions while preserving stored references", () => {
    const disabledTarget = semanticItem(IDS.owner, "block", {
      actionIds: ["reveal", "hide", "emphasize"],
      reconstructableCommandTypes: ["select-tab"],
      disabledReason: "Locked by owner override",
    });
    const eligibleTarget = semanticItem(IDS.member, "exposed-child", {
      actionIds: ["reveal", "emphasize"],
    });
    const disabledSurface = semanticItem(IDS.surface, "surface", {
      actionIds: ["reveal", "hide", "emphasize"],
      disabledReason: "Surface visual animation disabled",
      children: [disabledTarget, eligibleTarget],
    });
    const semantics = semanticSnapshot([disabledSurface]);

    // Without stored actions, the disabled non-surface item is absent and the disabled surface exposes no selectable visual actions.
    const cleanProjection = projectPresentationTimeline(IDS.surface, semantics, null);
    expect(cleanProjection.diagnostics).toEqual([]);
    expect(cleanProjection.rows.map((row) => row.targetId)).toEqual([IDS.surface, IDS.member]);
    expect(cleanProjection.rows[0]?.capabilities).toEqual({
      visualActionIds: [],
      reconstructableCommandTypes: [],
      disabledReason: "Surface visual animation disabled",
    });

    // With existing animate actions on disabled targets, stored references remain inspectable,
    // typed visual-capability-not-declared diagnostics are emitted, and disabled actions are not advertised as selectable.
    const staleSurfaceReveal = animate("stale-surf", IDS.surface, "reveal", 100);
    const staleDisabledReveal = animate("stale-owner", IDS.owner, "reveal", 200);
    const validReveal = animate("valid-member", IDS.member, "reveal", 300);
    const projection = projectPresentationTimeline(
      IDS.surface,
      semantics,
      presentation([staleSurfaceReveal, staleDisabledReveal, validReveal]),
    );

    expect(projection.orderedActionIds).toEqual([
      staleSurfaceReveal.id,
      staleDisabledReveal.id,
      validReveal.id,
    ]);
    expect(projection.diagnostics).toEqual([
      {
        reason: "visual-capability-not-declared",
        surfaceId: IDS.surface,
        actionId: staleSurfaceReveal.id,
        targetId: IDS.surface,
        capabilityId: "reveal",
      },
      {
        reason: "visual-capability-not-declared",
        surfaceId: IDS.surface,
        actionId: staleDisabledReveal.id,
        targetId: IDS.owner,
        capabilityId: "reveal",
      },
    ]);

    const rowById = new Map(projection.rows.map((row) => [row.targetId, row]));
    expect(rowById.get(IDS.surface)?.actions).toEqual([staleSurfaceReveal]);
    expect(rowById.get(IDS.surface)?.capabilities).toEqual({
      visualActionIds: [],
      reconstructableCommandTypes: [],
      disabledReason: "Surface visual animation disabled",
    });
    expect(rowById.get(IDS.owner)?.actions).toEqual([staleDisabledReveal]);
    expect(rowById.get(IDS.owner)?.capabilities).toEqual({
      visualActionIds: [],
      reconstructableCommandTypes: [],
      disabledReason: "Locked by owner override",
    });
    expect(rowById.get(IDS.member)?.actions).toEqual([validReveal]);
    expect(rowById.get(IDS.member)?.capabilities).toEqual({
      visualActionIds: ["reveal", "emphasize"],
      reconstructableCommandTypes: [],
      disabledReason: null,
    });
  });
});

function presentation(
  actions: readonly TimelineActionV1[],
  surfaceId: EmbeddedNodeId = IDS.surface,
): PresentationConfigurationV1 {
  return {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 10_000,
        layerTracks: [],
        narration: { source: { mode: "external", src: "https://example.com/narration.mp3" } },
        transition: { kind: "fade", durationMs: 250 },
        actions: [...actions],
      },
    ],
  };
}

function animate(
  value: string,
  targetId: EmbeddedNodeId,
  kind: "reveal",
  atMs: number,
): TimelineActionV1 {
  return {
    kind: "animate",
    id: dataId(value),
    targetId,
    isEnabled: true,
    atMs,
    visual: { kind, transition: { kind: "instant" } },
  };
}

function targetCommand(
  value: string,
  targetId: EmbeddedNodeId,
  type: string,
  atMs: number,
): TimelineActionV1 {
  return {
    kind: "trigger",
    id: dataId(value),
    isEnabled: true,
    atMs,
    command: { kind: "target-command", targetId, type },
  };
}

function navigationTrigger(
  value: string,
  surfaceId: EmbeddedNodeId,
  atMs: number,
): TimelineActionV1 {
  return {
    kind: "trigger",
    id: dataId(value),
    isEnabled: true,
    atMs,
    command: { kind: "navigate-surface", surfaceId },
  };
}

function manualWait(value: string, atMs: number): TimelineActionV1 {
  return {
    kind: "manual-wait",
    id: dataId(value),
    isEnabled: true,
    atMs,
    boundary: "before-actions",
  };
}

function learnerWait(value: string, targetId: EmbeddedNodeId, atMs: number): TimelineActionV1 {
  return {
    kind: "learner-wait",
    id: dataId(value),
    isEnabled: true,
    atMs,
    boundary: "before-actions",
    requirement: { kind: "event", targetId, type: "complete" },
  };
}

function semanticSnapshot(roots: readonly DocumentTreeItem[]): DocumentTreeSnapshot {
  const itemById = new Map<EmbeddedNodeId, DocumentTreeItem>();
  const parentById = new Map<EmbeddedNodeId, EmbeddedNodeId | null>();
  const locationById = new Map<EmbeddedNodeId, DocumentItemLocation>();

  const visit = (
    item: DocumentTreeItem,
    parentId: EmbeddedNodeId | null,
    surfaceId: EmbeddedNodeId | null,
  ) => {
    itemById.set(item.id, item);
    parentById.set(item.id, parentId);
    const owningSurfaceId = item.kind === "surface" ? item.id : surfaceId;
    locationById.set(item.id, {
      id: item.id,
      nodeType: item.nodeType,
      from: 0,
      to: 1,
      selectionTarget: { kind: "node", pos: 0 },
      surfaceId: owningSurfaceId,
      authoringAnchorId: item.id,
      activationPath: [],
    });
    for (const child of item.children) visit(child, item.id, owningSurfaceId);
  };
  for (const root of roots) visit(root, null, null);

  return {
    revision: 1,
    mode: "slideshow",
    roots,
    itemById,
    parentById,
    locationById,
    diagnostics: [],
  };
}

function semanticItem(
  itemId: EmbeddedNodeId,
  kind: DocumentTreeItem["kind"],
  input: {
    readonly actionIds?: DocumentTreeItem["presentation"]["actionIds"];
    readonly reconstructableCommandTypes?: readonly string[];
    readonly disabledReason?: string | null;
    readonly children?: readonly DocumentTreeItem[];
  } = {},
): DocumentTreeItem {
  return {
    id: itemId,
    kind,
    nodeType: kind,
    definitionId: kind === "block" ? kind : null,
    label: `${itemId.replaceAll("0", "")} label`,
    summary: null,
    presentation: {
      actionIds: input.actionIds ?? [],
      ...(input.reconstructableCommandTypes
        ? { reconstructableCommandTypes: input.reconstructableCommandTypes }
        : {}),
      disabledReason: input.disabledReason ?? null,
    },
    children: input.children ?? [],
  };
}

function nodeId(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}

function dataId(value: string): EmbeddedDataId {
  return EmbeddedDataIdSchema.parse(value.padEnd(12, "0").slice(0, 12));
}

function findNodePositionById(
  doc: Editor["state"]["doc"],
  targetId: EmbeddedNodeId,
): { readonly status: "ready"; readonly pos: number; readonly node: Editor["state"]["doc"] } {
  let found: {
    readonly status: "ready";
    readonly pos: number;
    readonly node: Editor["state"]["doc"];
  } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs["id"] === targetId) {
      found = { status: "ready", pos, node };
      return false;
    }
    return true;
  });
  if (!found) throw new Error(`Expected document node "${targetId}".`);
  return found;
}

function createRealSlideshowProjectionFixture() {
  const surfaceId = createEmbeddedNodeId();
  const quizSurfaceId = createEmbeddedNodeId();
  const slideTitleId = createEmbeddedNodeId();
  const primaryRegionId = createEmbeddedNodeId();
  const secondaryRegionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();
  const secondaryLayerId = createEmbeddedNodeId();
  const proseHeadingId = createEmbeddedNodeId();
  const proseParagraphId = createEmbeddedNodeId();
  const bulletListId = createEmbeddedNodeId();
  const listItemId = createEmbeddedNodeId();
  const leadingListParagraphId = createEmbeddedNodeId();
  const trailingListParagraphId = createEmbeddedNodeId();
  const horizontalRuleId = createEmbeddedNodeId();
  const imageBlockId = createEmbeddedNodeId();
  const galleryId = createEmbeddedNodeId();
  const galleryItemId = createEmbeddedNodeId();
  const annotatedFigureId = createEmbeddedNodeId();
  const annotationId = createEmbeddedNodeId();
  const annotationCaptionParagraphId = createEmbeddedNodeId();
  const tableId = createEmbeddedNodeId();
  const tableRowId = createEmbeddedNodeId();
  const codeBlockId = createEmbeddedNodeId();
  const inactiveLayerParagraphId = createEmbeddedNodeId();
  const tabsLayoutId = createEmbeddedNodeId();
  const tabOneSectionId = createEmbeddedNodeId();
  const tabTwoSectionId = createEmbeddedNodeId();
  const tabThreeSectionId = createEmbeddedNodeId();
  const tabFourSectionId = createEmbeddedNodeId();
  const tabOneLayerAId = createEmbeddedNodeId();
  const tabOneLayerBId = createEmbeddedNodeId();
  const tabTwoLayerId = createEmbeddedNodeId();
  const tabThreeLayerId = createEmbeddedNodeId();
  const tabFourLayerId = createEmbeddedNodeId();
  const accordionLayoutId = createEmbeddedNodeId();
  const accordionSectionId = createEmbeddedNodeId();
  const accordionLayerId = createEmbeddedNodeId();
  const nestedProseId = createEmbeddedNodeId();
  const nestedImageId = createEmbeddedNodeId();
  const tabOneInactiveProseId = createEmbeddedNodeId();
  const quizId = createEmbeddedNodeId();
  const mcqId = createEmbeddedNodeId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Real presentation projection fixture",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected Course Section.");

  const surface = slideTwoColumnsSurfaceDefinition.createSurface({ surfaceId });
  const titleNode = surface.content?.find((node) => node.type === "slide_title");
  const primaryRegion = surface.content?.find(
    (node) => node.type === "region" && node.attrs?.["role"] === "primary",
  );
  const secondaryRegion = surface.content?.find(
    (node) => node.type === "region" && node.attrs?.["role"] === "secondary",
  );
  if (!titleNode || !primaryRegion || !secondaryRegion) {
    throw new Error("Expected two-column slide slots.");
  }
  titleNode.attrs = { ...titleNode.attrs, id: slideTitleId };
  titleNode.content = [{ type: "text", text: "Fixture Slide Title" }];
  primaryRegion.attrs = { ...primaryRegion.attrs, id: primaryRegionId };
  secondaryRegion.attrs = { ...secondaryRegion.attrs, id: secondaryRegionId };

  const tableNode = requirePresent(tableBlockDefinition.insert).content() as JSONContent;
  tableNode.attrs = { ...tableNode.attrs, id: tableId };
  if (tableNode.content?.[0]) {
    tableNode.content[0].attrs = { ...tableNode.content[0].attrs, id: tableRowId };
  }

  const codeBlockNode = requirePresent(codeBlockDefinition.insert).content() as JSONContent;
  codeBlockNode.attrs = { ...codeBlockNode.attrs, id: codeBlockId };

  primaryRegion.content = [
    createLayerWithContent(
      [
        {
          type: "heading",
          attrs: { id: proseHeadingId, level: 2 },
          content: [{ type: "text", text: "Narrative heading" }],
        },
        {
          type: "paragraph",
          attrs: { id: proseParagraphId },
          content: [{ type: "text", text: "Narrative paragraph" }],
        },
        {
          type: "bulletList",
          attrs: { id: bulletListId },
          content: [
            {
              type: "listItem",
              attrs: { id: listItemId },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: leadingListParagraphId },
                  content: [{ type: "text", text: "Lead list text" }],
                },
                {
                  type: "paragraph",
                  attrs: { id: trailingListParagraphId },
                  content: [{ type: "text", text: "Follow-up list text" }],
                },
              ],
            },
          ],
        },
        { type: "horizontalRule", attrs: { id: horizontalRuleId } },
        {
          type: "image_block",
          attrs: {
            id: imageBlockId,
            data: { mode: "managed", mediaId: "fixture-image-a", alt: "Primary figure" },
          },
        },
        tableNode,
        codeBlockNode,
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: inactiveLayerParagraphId },
          content: [{ type: "text", text: "Inactive layer prose" }],
        },
      ],
      { createId: () => layerBId },
    ),
  ];

  const galleryNode: JSONContent = {
    type: GALLERY_NODE,
    attrs: { id: galleryId, data: emptyGalleryData({ layout: "grid" }) },
    content: [
      {
        ...galleryItemNode(
          emptyGalleryItemData({
            image: { mode: "managed", mediaId: "fixture-gallery-1", alt: "Gallery item 1" },
          }),
        ),
        attrs: {
          id: galleryItemId,
          data: emptyGalleryItemData({
            image: { mode: "managed", mediaId: "fixture-gallery-1", alt: "Gallery item 1" },
          }),
        },
      },
    ],
  };

  const annotatedFigureNode: JSONContent = {
    type: ANNOTATED_FIGURE_NODE,
    attrs: {
      id: annotatedFigureId,
      data: emptyAnnotatedFigureData({
        source: { mode: "managed", mediaId: "fixture-annotated-1" },
        alt: "Annotated figure",
        captionDisplay: "list",
      }),
    },
    content: [
      { type: ANNOTATED_FIGURE_CANVAS_NODE },
      {
        type: ANNOTATED_FIGURE_LEGEND_NODE,
        content: [
          {
            type: ANNOTATED_FIGURE_ANNOTATION_NODE,
            attrs: { id: annotationId, x: 40, y: 50, title: "Pin 1" },
            content: [
              {
                type: "paragraph",
                attrs: { id: annotationCaptionParagraphId },
                content: [{ type: "text", text: "Private caption text" }],
              },
            ],
          },
        ],
      },
    ],
  };

  const accordionNode = accordionLayoutDefinition.createContent({});
  accordionNode.attrs = { ...accordionNode.attrs, id: accordionLayoutId };
  const firstAccordionSection = accordionNode.content?.[0];
  if (!firstAccordionSection) throw new Error("Expected Accordion section.");
  firstAccordionSection.attrs = {
    ...firstAccordionSection.attrs,
    id: accordionSectionId,
    options: { defaultOpen: true },
  };
  const accordionPanel = firstAccordionSection.content?.find(
    (node) => node.type === "accordion_section_panel",
  );
  if (!accordionPanel) throw new Error("Expected Accordion section panel.");
  accordionPanel.content = [
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: nestedProseId },
          content: [{ type: "text", text: "Nested accordion prose" }],
        },
        {
          type: "image_block",
          attrs: {
            id: nestedImageId,
            data: { mode: "managed", mediaId: "fixture-nested-image", alt: "Nested image" },
          },
        },
      ],
      { createId: () => accordionLayerId },
    ),
  ];
  accordionNode.content = [firstAccordionSection];

  const mcqNode = requirePresent(mcqBlockDefinition.insert).content() as JSONContent;
  mcqNode.attrs = { ...mcqNode.attrs, id: mcqId };
  const quizNode = requirePresent(quizBlockDefinition.insert).content() as JSONContent;
  quizNode.attrs = { ...quizNode.attrs, id: quizId };
  quizNode.content = [mcqNode];

  const tabsNode = tabsLayoutDefinition.createContent({});
  tabsNode.attrs = { ...tabsNode.attrs, id: tabsLayoutId };
  const [tabOne, tabTwo] = tabsNode.content ?? [];
  if (!tabOne || !tabTwo) throw new Error("Expected two Tabs sections.");
  tabOne.attrs = { ...tabOne.attrs, id: tabOneSectionId, options: { label: "Explore" } };
  tabOne.content = [
    createLayerWithContent([accordionNode], { createId: () => tabOneLayerAId }),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: tabOneInactiveProseId },
          content: [{ type: "text", text: "Tab 1 inactive layer prose" }],
        },
      ],
      { createId: () => tabOneLayerBId },
    ),
  ];
  tabTwo.attrs = { ...tabTwo.attrs, id: tabTwoSectionId, options: { label: "Check" } };
  tabTwo.content = [createLayerWithContent([quizNode], { createId: () => tabTwoLayerId })];
  const tabThree: JSONContent = {
    type: "section",
    attrs: { id: tabThreeSectionId, options: { label: "Gallery" } },
    content: [createLayerWithContent([galleryNode], { createId: () => tabThreeLayerId })],
  };
  const tabFour: JSONContent = {
    type: "section",
    attrs: { id: tabFourSectionId, options: { label: "Diagram" } },
    content: [createLayerWithContent([annotatedFigureNode], { createId: () => tabFourLayerId })],
  };
  tabsNode.content = [tabOne, tabTwo, tabThree, tabFour];

  secondaryRegion.content = [
    createLayerWithContent([tabsNode], { createId: () => secondaryLayerId }),
  ];

  const quizSurface = slideQuizSurfaceDefinition.createSurface({ surfaceId: quizSurfaceId });
  assignMissingIds(surface);
  assignMissingIds(quizSurface);
  courseDocument.content = [courseSection, surface, quizSurface];

  return {
    document,
    surfaceId,
    quizSurfaceId,
    slideTitleId,
    proseParagraphId,
    imageBlockId,
    tableId,
    galleryItemId,
    annotationId,
    tabsLayoutId,
    tabOneSectionId,
    accordionSectionId,
    quizId,
    codeBlockId,
    supportedVisualTargetIds: [
      surfaceId,
      slideTitleId,
      proseHeadingId,
      proseParagraphId,
      bulletListId,
      listItemId,
      trailingListParagraphId,
      imageBlockId,
      tableId,
      inactiveLayerParagraphId,
      tabsLayoutId,
      tabOneSectionId,
      tabTwoSectionId,
      tabThreeSectionId,
      tabFourSectionId,
      galleryId,
      galleryItemId,
      annotatedFigureId,
      annotationId,
      accordionLayoutId,
      accordionSectionId,
      nestedProseId,
      nestedImageId,
      tabOneInactiveProseId,
    ],
    indexedUnsupportedTargetIds: [
      primaryRegionId,
      secondaryRegionId,
      layerAId,
      layerBId,
      secondaryLayerId,
      tabOneLayerAId,
      tabOneLayerBId,
      tabTwoLayerId,
      tabThreeLayerId,
      tabFourLayerId,
      accordionLayerId,
      tableRowId,
      codeBlockId,
      quizId,
    ],
    unindexedTargetIds: [
      leadingListParagraphId,
      horizontalRuleId,
      annotationCaptionParagraphId,
      mcqId,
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
