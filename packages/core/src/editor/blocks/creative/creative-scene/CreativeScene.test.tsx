// @vitest-environment happy-dom
import { requireElement, requirePresent, requireScene } from "./creative-scene.test-helpers";
import "@testing-library/jest-dom/vitest";

import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  ScaffoldDocumentContentSchema,
  validatePortableScene,
} from "@scaffold/contracts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Editor, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { EditorContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  assertHostExtensionPackCheckedCreationConformance,
  assertHostExtensionPackCompositionConformance,
} from "@/composition/application/testing/host-extension-pack-conformance";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCreativeSceneScaffoldRuntimeComposition } from "@/composition/runtime/creative-scene-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { insertCatalogItemChecked } from "@/document/authoring/layers/insert-catalog-item";
import { requireLayerMutationAccessForState } from "@/document/authoring/layers/layer-editing-boundaries";
import { duplicateNodeChecked } from "@/document/model/commands/checked-transactions";
import { moveSiblingNodeTo } from "@/editor/prosemirror/move-sibling/move-sibling-node";
import { projectCourseStructure } from "@/document/model/course-structure";
import { buildDocumentTree } from "@/document/model/document-tree";
import {
  canonicalizeAuthoringDocument,
  establishAuthoringDocument,
} from "@/document/model/establishment";
import { cloneJsonWithNewStableIds } from "@/document/model/identity/clone-with-new-ids";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { insertSurfaceTemplateAfterSurface } from "@/editor/surfaces/authoring/surface-template-insertion";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { ScaffoldLearnerBootstrap } from "@/host/contracts";
import type { MediaPort } from "@/host/ports/media";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import * as sceneModel from "@/scene/model";
import { collectPortableSceneIds } from "@/scene/model";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  CREATIVE_SCENE_INSERT_ID,
  CREATIVE_SCENE_NODE,
  CREATIVE_SCENE_PACK_ID,
  createStarterCreativeScene,
  createStarterCreativeSceneNodeJson,
  findCreativeSceneStageImage,
  removeCreativeSceneStageImage,
  setCreativeSceneStageImage,
  updateCreativeSceneContentText,
  updateCreativeSceneMetadata,
  updateCreativeSceneObjectLabel,
} from "./content";
import { rewriteCreativeSceneCopiedContent } from "./creative-scene-copy-identity";
import { creativeSceneBlockDefinition } from "./creative-scene-definition";

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  Object.freeze(value);
  for (const entry of Object.values(value)) {
    deepFreeze(entry);
  }
  return value;
}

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

function collectJsonNodes(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent[] {
  if (!root) return [];
  const matches: JSONContent[] = [];
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) matches.push(current);
    const children = current.content ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(requirePresent(children[i]));
    }
  }
  return matches;
}

function findNodePos(
  editor: Editor,
  predicate: (node: { type: { name: string }; attrs: Record<string, unknown> }) => boolean,
): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (predicate(node)) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found === null) throw new Error("Expected matching node in editor document.");
  return found;
}

function createFlowDocumentWithScene(
  scene: unknown,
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Creative Scene extension pack (RIZ-642)", () => {
  describe("pack conformance, isolation, and missing-pack lifecycle", () => {
    it("passes full host extension pack composition, checked creation, and authoring lifecycle conformance", () => {
      expect(creativeSceneExtensionPack.id).toBe(CREATIVE_SCENE_PACK_ID);

      const { hostApp, coreApp } = assertHostExtensionPackCompositionConformance({
        packs: [creativeSceneExtensionPack],
        expected: {
          blocks: [
            {
              nodeType: CREATIVE_SCENE_NODE,
              insertId: CREATIVE_SCENE_INSERT_ID,
              expectsDocumentTree: true,
            },
          ],
        },
      });

      assertHostExtensionPackCheckedCreationConformance({
        hostApp,
        coreApp,
        expected: {
          blocks: [{ nodeType: CREATIVE_SCENE_NODE, insertId: CREATIVE_SCENE_INSERT_ID }],
        },
      });

      // Full authoring -> save -> re-establish -> missing-pack lossless preservation -> restore
      const hostState = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
      );
      const coreState = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: coreApp.authoring }),
      );
      const initialFlowDoc = createScaffoldDocumentContent({ mode: "page" });
      const surface = initialFlowDoc.content?.[0]?.content?.[0];
      if (!surface) throw new Error("Expected default page surface.");
      surface.content = [
        {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
          content: [{ type: "text", text: "Core authored text" }],
        },
      ];
      const hostEstablished = establishAuthoringDocument({
        canonicalDocument: initialFlowDoc,
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
      });
      if (hostEstablished.status !== "supported") {
        throw new Error(`Expected initial Flow doc to establish: ${hostEstablished.status}`);
      }

      const hostEditor = new Editor({
        editable: true,
        extensions: hostState.extensions,
        content: hostEstablished.workingDocument,
      });
      let coreEditor: Editor | null = null;
      try {
        const pPos = findNodePos(hostEditor, (node) => node.type.name === "paragraph");
        hostEditor.commands.setTextSelection(pPos + 1 + "Core authored text".length);
        const action = requirePresent(
          hostApp.authoring.catalogues.inDocument.getById(CREATIVE_SCENE_INSERT_ID),
        );
        expect(
          insertCatalogItemChecked(
            hostEditor,
            action,
            hostApp.capabilities.blocks.registry,
            hostApp.capabilities.layouts.registry,
            hostApp.capabilities.surfaces.registry,
          ),
        ).toBe(true);

        const savedHost = canonicalizeAuthoringDocument({
          workingDocument: hostEditor.getJSON(),
          capabilities: hostState.capabilities,
          authoringSchema: hostState.schema,
        });
        expect(savedHost.status).toBe("ready");
        if (savedHost.status !== "ready") throw new Error("Expected ready host canonicalization.");
        expect(savedHost.unavailableContent).toEqual([]);

        const savedSceneNode = findJsonNode(
          savedHost.canonicalDocument,
          (node) => node.type === CREATIVE_SCENE_NODE,
        );
        expect(savedSceneNode).toBeDefined();
        const savedSceneId = EmbeddedNodeIdSchema.parse(savedSceneNode?.attrs?.["id"]);

        // Open in Core-only app (pack missing): safe unavailable establishment + lossless save after Core edit
        const establishedInCore = establishAuthoringDocument({
          canonicalDocument: savedHost.canonicalDocument,
          capabilities: coreState.capabilities,
          authoringSchema: coreState.schema,
        });
        expect(establishedInCore.status).toBe("unavailable");
        if (establishedInCore.status !== "unavailable") {
          throw new Error(`Expected unavailable establishment in coreApp.`);
        }
        expect(establishedInCore.unavailableContent).toEqual([
          expect.objectContaining({
            kind: "block",
            capabilityId: CREATIVE_SCENE_NODE,
            stableId: savedSceneId,
          }),
        ]);

        coreEditor = new Editor({
          editable: true,
          extensions: coreState.extensions,
          content: establishedInCore.workingDocument,
        });
        const coreParaPos = findNodePos(coreEditor, (node) => node.type.name === "paragraph");
        coreEditor.commands.setTextSelection(coreParaPos + 1 + "Core authored text".length);
        coreEditor.commands.insertContent(" + core edit");

        const coreSaved = canonicalizeAuthoringDocument({
          workingDocument: coreEditor.getJSON(),
          capabilities: coreState.capabilities,
          authoringSchema: coreState.schema,
        });
        expect(coreSaved.status).toBe("ready");
        if (coreSaved.status !== "ready") throw new Error("Expected lossless save in coreApp.");
        expect(
          collectJsonNodes(
            coreSaved.canonicalDocument,
            (node) => node.type?.startsWith("unavailable_") === true,
          ),
        ).toEqual([]);
        expect(
          findJsonNode(coreSaved.canonicalDocument, (node) => node.type === CREATIVE_SCENE_NODE),
        ).toEqual(savedSceneNode);

        // Publication refused in missing-pack app
        const corePrepared = prepareLearnerContent(
          ScaffoldDocumentContentSchema.parse(coreSaved.canonicalDocument),
          { capabilities: coreState.capabilities, authoringSchema: coreState.schema },
        );
        expect(corePrepared.isErr()).toBe(true);
        if (corePrepared.isErr()) {
          expect(corePrepared.error.reason).toBe("unavailable-content");
        }

        // Reopen with pack reinstalled: restored live alongside Core edit
        const restored = establishAuthoringDocument({
          canonicalDocument: coreSaved.canonicalDocument,
          capabilities: hostState.capabilities,
          authoringSchema: hostState.schema,
        });
        expect(restored.status).toBe("supported");
        expect(
          findJsonNode(
            coreSaved.canonicalDocument,
            (node) => node.type === "text" && node.text?.includes("+ core edit") === true,
          ),
        ).toBeDefined();
      } finally {
        coreEditor?.destroy();
        hostEditor.destroy();
      }
    });

    it("refuses incompatible learner destinations and missing-pack learner runtime mounts", () => {
      const hostApp = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
      const coreApp = createScaffoldApplication();
      const hostState = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
      );

      const canonical = ScaffoldDocumentContentSchema.parse(
        createFlowDocumentWithScene(createStarterCreativeScene()),
      );

      // Known Core-only destination lacks creative_scene -> unavailable-content refusal
      const incompatibleResult = prepareLearnerContent(canonical, {
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: {
          status: "known",
          destinationId: "core-only-lms",
          capabilities: {
            blocks: coreApp.capabilities.blocks.registry,
            layouts: coreApp.capabilities.layouts.registry,
            surfaces: coreApp.capabilities.surfaces.registry,
          },
        },
      });
      expect(incompatibleResult.isErr()).toBe(true);
      if (incompatibleResult.isErr()) {
        expect(incompatibleResult.error.reason).toBe("unavailable-content");
        if (incompatibleResult.error.reason === "unavailable-content") {
          expect(incompatibleResult.error.unavailableContent).toEqual([
            expect.objectContaining({
              kind: "block",
              capabilityId: CREATIVE_SCENE_NODE,
            }),
          ]);
        }
      }

      // Unknown destination refuses cleanly
      const unknownResult = prepareLearnerContent(canonical, {
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
        destination: { status: "unknown", destinationId: "mystery-lms" },
      });
      expect(unknownResult.isErr()).toBe(true);
      if (unknownResult.isErr()) {
        expect(unknownResult.error.reason).toBe("unknown-destination");
      }

      // Learner-only Core composition refuses raw creative_scene learner content
      const bootstrap: ScaffoldLearnerBootstrap = {
        artifactId: "scene-refusal",
        title: "Scene Refusal",
        mode: "page",
        publication: { status: "supported", learnerContent: canonical },
      };
      render(
        <ScaffoldLearnerApp
          bootstrap={bootstrap}
          composition={createCoreScaffoldRuntimeComposition()}
          services={{}}
        />,
      );
      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        "invalid-learner-content",
      );
      expect(document.body.querySelector("[data-creative-scene-runtime]")).toBeNull();
    });
  });

  describe("establishment & schema rejection", () => {
    it("rejects malformed, executable, orphan-target, cyclic-group, and missing-alt scenes", () => {
      const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
      const state = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: app.authoring }),
      );

      const baseScene = createStarterCreativeScene();

      const invalidPayloads: Array<{ label: string; data: unknown }> = [
        { label: "null data", data: null },
        { label: "extra top-level key", data: { ...baseScene, privateAnswerKey: "secret" } },
        {
          label: "executable script in accessibleName",
          data: { ...baseScene, accessibleName: "<script>alert(1)</script>" },
        },
        {
          label: "orphan trigger target",
          data: {
            ...baseScene,
            triggers: [
              {
                id: createEmbeddedDataId(),
                when: { kind: "activate", sourceObjectId: createEmbeddedDataId() },
                conditions: [],
                actions: [{ kind: "announce", message: "Nope", politeness: "polite" }],
              },
            ],
          },
        },
        {
          label: "non-decorative image missing alt text",
          data: {
            ...baseScene,
            objects: [
              {
                kind: "media",
                mediaType: "image",
                id: createEmbeddedDataId(),
                source: { mode: "managed", mediaId: "img-1" },
                bounds: { x: 0, y: 0, width: 100, height: 100 },
                fit: "contain",
                decorative: false,
                accessibleName: "Diagram",
                initialVisibility: "visible",
              },
              ...baseScene.objects,
            ],
          },
        },
        {
          label: "cyclic group graph",
          data: (() => {
            const groupA = createEmbeddedDataId();
            const groupB = createEmbeddedDataId();
            return {
              ...baseScene,
              objects: [
                ...baseScene.objects,
                {
                  kind: "group",
                  id: groupA,
                  decorative: true,
                  initialVisibility: "visible",
                  childIds: [groupB],
                },
                {
                  kind: "group",
                  id: groupB,
                  decorative: true,
                  initialVisibility: "visible",
                  childIds: [groupA],
                },
              ],
            };
          })(),
        },
      ];

      for (const testCase of invalidPayloads) {
        const doc = createFlowDocumentWithScene(testCase.data);
        const established = establishAuthoringDocument({
          canonicalDocument: doc,
          capabilities: state.capabilities,
          authoringSchema: state.schema,
        });
        expect(established.status, testCase.label).toBe("invalid");
        if (established.status === "invalid") {
          expect(established.issues[0]?.code, testCase.label).toBe("invalid_capability_attrs");
        }
      }
    });
  });

  describe("checked insertion in Flow and Slides including occupied-region refusal", () => {
    it("allows checked insertion in Flow alongside existing prose and in an eligible empty Slide region, while refusing an occupied Slide region", () => {
      // 1. Flow insertion alongside existing prose
      const flowInitial = createScaffoldDocumentContent({ mode: "page" });
      const flowSurface = flowInitial.content?.[0]?.content?.[0];
      if (!flowSurface) throw new Error("Expected default Flow surface.");
      flowSurface.content = [
        {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
          content: [{ type: "text", text: "Existing Flow paragraph" }],
        },
      ];
      const flow = createAuthoringEditorForPack(flowInitial);
      try {
        const action = requirePresent(
          flow.app.authoring.catalogues.inDocument.getById(CREATIVE_SCENE_INSERT_ID),
        );
        const pPos = findNodePos(flow.editor, (node) => node.type.name === "paragraph");
        flow.editor.commands.setTextSelection(pPos + 1 + "Existing Flow paragraph".length);

        const inserted = insertCatalogItemChecked(
          flow.editor,
          action,
          flow.app.capabilities.blocks.registry,
          flow.app.capabilities.layouts.registry,
          flow.app.capabilities.surfaces.registry,
        );
        expect(inserted).toBe(true);
        expect(
          collectJsonNodes(flow.editor.getJSON(), (node) => node.type === CREATIVE_SCENE_NODE),
        ).toHaveLength(1);
      } finally {
        flow.editor.destroy();
      }

      // 2. Slide insertion: empty region allowed, occupied region refused
      const coverId = EmbeddedNodeIdSchema.parse("scncovr00001");
      const slideInitial = createScaffoldDocumentContent({
        mode: "slideshow",
        surfaceId: coverId,
        initialCourseSectionTitle: "Module 1",
      });
      const slide = createAuthoringEditorForPack(slideInitial);
      try {
        const action = requirePresent(
          slide.app.authoring.catalogues.inDocument.getById(CREATIVE_SCENE_INSERT_ID),
        );

        // Add two slide-content slides: one empty, one occupied with text
        expect(
          insertSurfaceTemplateAfterSurface(
            slide.editor,
            slide.app.capabilities.surfaces.registry,
            {
              afterSurfaceId: coverId,
              variantId: "slide-content",
            },
          ),
        ).toBe(true);
        const firstSlideId = EmbeddedNodeIdSchema.parse(
          findJsonNode(
            slide.editor.getJSON(),
            (node) => node.type === "surface" && node.attrs?.["variant"] === "slide-content",
          )?.attrs?.["id"],
        );
        expect(
          insertSurfaceTemplateAfterSurface(
            slide.editor,
            slide.app.capabilities.surfaces.registry,
            {
              afterSurfaceId: firstSlideId,
              variantId: "slide-content",
            },
          ),
        ).toBe(true);

        // Find empty paragraph inside first slide-content region -> insert should SUCCEED
        const contentSlides = collectJsonNodes(
          slide.editor.getJSON(),
          (node) => node.type === "surface" && node.attrs?.["variant"] === "slide-content",
        );
        expect(contentSlides).toHaveLength(2);
        const emptySlideId = EmbeddedNodeIdSchema.parse(
          requirePresent(requirePresent(contentSlides[0]).attrs)["id"],
        );
        const occupiedSlideId = EmbeddedNodeIdSchema.parse(
          requirePresent(requirePresent(contentSlides[1]).attrs)["id"],
        );

        const findSlideRegionParagraphInside = (targetSurfaceId: string): number => {
          let found: number | null = null;
          slide.editor.state.doc.descendants((node, pos) => {
            if (found !== null) return false;
            if (node.type.name === "surface" && node.attrs["id"] === targetSurfaceId) {
              node.descendants((child, childOffset) => {
                if (found !== null) return false;
                if (child.type.name === "region") {
                  child.descendants((desc, descOffset) => {
                    if (found !== null) return false;
                    if (desc.type.name === "paragraph") {
                      found = pos + 1 + childOffset + 1 + descOffset + 1;
                      return false;
                    }
                    return true;
                  });
                  return false;
                }
                return true;
              });
              return false;
            }
            return true;
          });
          if (found === null) throw new Error(`Missing region paragraph on ${targetSurfaceId}`);
          return found;
        };

        // Insert into eligible empty slide region -> succeeds
        const emptyParaPos = findSlideRegionParagraphInside(emptySlideId);
        slide.editor.commands.setTextSelection(emptyParaPos);
        expect(
          insertCatalogItemChecked(
            slide.editor,
            action,
            slide.app.capabilities.blocks.registry,
            slide.app.capabilities.layouts.registry,
            slide.app.capabilities.surfaces.registry,
          ),
        ).toBe(true);

        // Occupy the second slide's region with non-empty prose -> insertion MUST BE REFUSED
        const occupiedParaPos = findSlideRegionParagraphInside(occupiedSlideId);
        slide.editor.commands.setTextSelection(occupiedParaPos);
        slide.editor.commands.insertContent("Already occupied region content");
        const docBeforeRefusal = slide.editor.getJSON();

        expect(
          insertCatalogItemChecked(
            slide.editor,
            action,
            slide.app.capabilities.blocks.registry,
            slide.app.capabilities.layouts.registry,
            slide.app.capabilities.surfaces.registry,
          ),
        ).toBe(false);
        expect(slide.editor.getJSON()).toEqual(docBeforeRefusal);
      } finally {
        slide.editor.destroy();
      }
    });
  });

  describe("C2 copy identity rewriter, frozen clipboard input, duplicate/move/undo, and independent copies", () => {
    it("invokes C2 rewritePortableSceneIdentity exactly once per copy and handles deeply frozen clipboard inputs without mutation", () => {
      const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
      const identityRewrites = app.capabilities.contentIdentity.rewrites;
      expect(identityRewrites.getByNodeType(CREATIVE_SCENE_NODE)).toBe(
        rewriteCreativeSceneCopiedContent,
      );

      const spy = vi.spyOn(sceneModel, "rewritePortableSceneIdentity");
      const originalNode = deepFreeze(createStarterCreativeSceneNodeJson());
      const originalSnapshot = JSON.stringify(originalNode);
      const originalIds = collectPortableSceneIds(
        requireScene(requirePresent(originalNode.attrs)["data"]),
      );

      const copy = cloneJsonWithNewStableIds(originalNode, { identityRewrites });

      expect(spy).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(originalNode)).toBe(originalSnapshot);
      expect(copy.attrs?.["id"]).not.toBe(originalNode.attrs?.["id"]);

      const copiedScene = requireScene(copy.attrs?.["data"]);
      expect(validatePortableScene(copiedScene).ok).toBe(true);
      const copiedIds = collectPortableSceneIds(copiedScene);
      for (const id of copiedIds.allIds) {
        expect(originalIds.allIds.has(id)).toBe(false);
      }

      // Direct call on deeply frozen input also succeeds purely and throws on broken invariant
      const directRewritten = rewriteCreativeSceneCopiedContent({
        content: originalNode,
        nodeIdChanges: new Map(),
        generators: { createDataId: createEmbeddedDataId },
      });
      expect(spy).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(originalNode)).toBe(originalSnapshot);
      expect(validatePortableScene(directRewritten.attrs?.["data"]).ok).toBe(true);

      expect(() =>
        rewriteCreativeSceneCopiedContent({
          content: { type: CREATIVE_SCENE_NODE, attrs: { id: createEmbeddedNodeId(), data: null } },
          nodeIdChanges: new Map(),
          generators: { createDataId: createEmbeddedDataId },
        }),
      ).toThrow(/Invalid PortableSceneV1 invariant/i);
    });

    it("supports duplicate, move, undo, save/reopen, and independent edits across copies", () => {
      const starter = createStarterCreativeScene();
      const firstBlockId = createEmbeddedNodeId();
      const initialDoc = createFlowDocumentWithScene(starter, firstBlockId);
      const { app, state, editor } = createAuthoringEditorForPack(initialDoc);

      try {
        const rewriteSpy = vi.spyOn(sceneModel, "rewritePortableSceneIdentity");

        // 1. Duplicate via checked Core command -> invokes C2 rewriter exactly once
        const scenePos = findNodePos(editor, (node) => node.type.name === CREATIVE_SCENE_NODE);
        const dupResult = duplicateNodeChecked({
          tr: editor.state.tr,
          pos: scenePos,
          layerAccess: requireLayerMutationAccessForState(editor.state),
          regenerateNodeIds: true,
          identityRewrites: app.capabilities.contentIdentity.rewrites,
        });
        expect(dupResult.ok).toBe(true);
        if (!dupResult.ok) throw new Error(dupResult.issue.message);
        editor.view.dispatch(dupResult.tr);
        expect(rewriteSpy).toHaveBeenCalledTimes(1);

        const scenesAfterDup = collectJsonNodes(
          editor.getJSON(),
          (node) => node.type === CREATIVE_SCENE_NODE,
        );
        expect(scenesAfterDup).toHaveLength(2);
        const copy1 = requirePresent(scenesAfterDup[0]);
        const copy2 = requirePresent(scenesAfterDup[1]);
        expect(copy1.attrs?.["id"]).toBe(firstBlockId);
        expect(copy2.attrs?.["id"]).not.toBe(firstBlockId);

        const ids1 = collectPortableSceneIds(requireScene(requirePresent(copy1.attrs)["data"]));
        const ids2 = collectPortableSceneIds(requireScene(requirePresent(copy2.attrs)["data"]));
        for (const id of ids2.allIds) {
          expect(ids1.allIds.has(id)).toBe(false);
        }

        // 2. Edit copy 2 independently -> copy 1 stays untouched
        const copy2Scene = requireScene(requirePresent(copy2.attrs)["data"]);
        const editedCopy2 = updateCreativeSceneMetadata(copy2Scene, {
          accessibleName: "Second Copy Scene",
        });
        expect(editedCopy2.ok).toBe(true);
        if (!editedCopy2.ok) throw new Error("Expected valid edit on copy 2.");
        const copy2Pos = findNodePos(
          editor,
          (node) =>
            node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === copy2.attrs?.["id"],
        );
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(copy2Pos, undefined, {
            ...requirePresent(editor.state.doc.nodeAt(copy2Pos)).attrs,
            data: editedCopy2.value,
          }),
        );

        const scenesAfterEdit = collectJsonNodes(
          editor.getJSON(),
          (node) => node.type === CREATIVE_SCENE_NODE,
        );
        expect(
          requireScene(requirePresent(requirePresent(scenesAfterEdit[0]).attrs)["data"])
            .accessibleName,
        ).toBe(starter.accessibleName);
        expect(
          requireScene(requirePresent(requirePresent(scenesAfterEdit[1]).attrs)["data"])
            .accessibleName,
        ).toBe("Second Copy Scene");

        // 3. Move copy 2 before the intro paragraph -> preserves IDs and data
        editor.view.dispatch(closeHistory(editor.state.tr));
        const introPos = findNodePos(editor, (node) => node.type.name === "paragraph");
        const movedCopy2Pos = findNodePos(
          editor,
          (node) =>
            node.type.name === CREATIVE_SCENE_NODE && node.attrs["id"] === copy2.attrs?.["id"],
        );
        expect(moveSiblingNodeTo(editor, movedCopy2Pos, introPos, "before")).toBe(true);

        const orderAfterMove = collectJsonNodes(
          editor.getJSON(),
          (node) => node.type === CREATIVE_SCENE_NODE || node.type === "paragraph",
        ).map((node) => node.attrs?.["id"]);
        expect(orderAfterMove[0]).toBe(copy2.attrs?.["id"]);

        // 4. Undo reverses the move cleanly
        expect(editor.commands.undo()).toBe(true);
        const orderAfterUndo = collectJsonNodes(
          editor.getJSON(),
          (node) => node.type === CREATIVE_SCENE_NODE || node.type === "paragraph",
        ).map((node) => node.attrs?.["id"]);
        expect(orderAfterUndo[0]).not.toBe(copy2.attrs?.["id"]);
        expect(orderAfterUndo.at(-1)).toBe(copy2.attrs?.["id"]);

        // 5. Save and reopen preserves both independent copies verbatim
        const saved = canonicalizeAuthoringDocument({
          workingDocument: editor.getJSON(),
          capabilities: state.capabilities,
          authoringSchema: state.schema,
        });
        expect(saved.status).toBe("ready");
        if (saved.status !== "ready") throw new Error("Expected ready canonicalization");

        const reopened = establishAuthoringDocument({
          canonicalDocument: saved.canonicalDocument,
          capabilities: state.capabilities,
          authoringSchema: state.schema,
        });
        expect(reopened.status).toBe("supported");
        if (reopened.status !== "supported") throw new Error("Expected supported reopen");
        const reopenedScenes = collectJsonNodes(
          reopened.workingDocument,
          (node) => node.type === CREATIVE_SCENE_NODE,
        );
        expect(reopenedScenes).toHaveLength(2);
        expect(
          requireScene(requirePresent(requirePresent(reopenedScenes[1]).attrs)["data"])
            .accessibleName,
        ).toBe("Second Copy Scene");
      } finally {
        editor.destroy();
      }
    });
  });

  describe("editable labels, semantic tree, validated managed media, and learner projection", () => {
    it("updates labels and managed media through C1 validation, rejects unsafe edits, and projects semantic tree entries", () => {
      const starter = createStarterCreativeScene();

      // Managed media add, replace, reject unsafe, remove
      const withManaged = setCreativeSceneStageImage(starter, {
        source: { mode: "managed", mediaId: "media-stage-1" },
        alt: "Cell cross-section diagram",
        accessibleName: "Cell cross-section diagram",
      });
      expect(withManaged.ok).toBe(true);
      if (!withManaged.ok) throw new Error("Expected managed image to validate.");
      const stageImage = requirePresent(findCreativeSceneStageImage(withManaged.value));
      expect(stageImage.source).toEqual({ mode: "managed", mediaId: "media-stage-1" });
      expect(withManaged.value.readingOrder[0]).toBe(stageImage.id);

      const unsafeExternal = setCreativeSceneStageImage(withManaged.value, {
        source: { mode: "external", src: "javascript:alert(1)" },
        alt: "Bad image",
      });
      expect(unsafeExternal.ok).toBe(false);

      const blankManaged = setCreativeSceneStageImage(withManaged.value, {
        source: { mode: "managed", mediaId: "   " },
        alt: "Blank media",
      });
      expect(blankManaged.ok).toBe(false);

      // Update hotspot label & content card text
      const hotspot = requirePresent(
        withManaged.value.objects.find((obj) => obj.kind === "hotspot"),
      );
      const renamedHotspot = updateCreativeSceneObjectLabel(withManaged.value, hotspot.id, {
        accessibleName: "Inspect Cell Membrane",
        badgeText: "M",
      });
      expect(renamedHotspot.ok).toBe(true);
      if (!renamedHotspot.ok) throw new Error("Expected valid hotspot edit.");

      const badHotspot = updateCreativeSceneObjectLabel(renamedHotspot.value, hotspot.id, {
        accessibleName: "<img src=x onerror=alert(1)>",
      });
      expect(badHotspot.ok).toBe(false);

      const contentObj = requirePresent(
        renamedHotspot.value.objects.find((obj) => obj.kind === "content"),
      );
      const updatedContent = updateCreativeSceneContentText(
        renamedHotspot.value,
        contentObj.kind === "content" ? contentObj.contentNodeId : createEmbeddedNodeId(),
        { heading: "Membrane", body: "Controls transport across the cell boundary." },
      );
      expect(updatedContent.ok).toBe(true);
      if (!updatedContent.ok) throw new Error("Expected valid content edit.");

      const removedImage = removeCreativeSceneStageImage(updatedContent.value, stageImage.id);
      expect(removedImage.ok).toBe(true);
      if (!removedImage.ok) throw new Error("Expected stage image removal to remain valid.");
      expect(findCreativeSceneStageImage(removedImage.value)).toBeNull();

      // Semantic tree projection
      const sceneBlockId = createEmbeddedNodeId();
      const doc = createFlowDocumentWithScene(updatedContent.value, sceneBlockId);
      const { app, editor } = createAuthoringEditorForPack(doc);
      try {
        const structure = projectCourseStructure(editor.getJSON());
        if (!structure) throw new Error("Expected valid course structure.");
        const tree = buildDocumentTree({
          doc: editor.state.doc,
          courseStructure: structure,
          definitions: app.capabilities.documentTree,
          revision: 1,
        });
        expect(tree.diagnostics).toEqual([]);
        const item = tree.itemById.get(sceneBlockId);
        expect(item).toMatchObject({
          id: sceneBlockId,
          nodeType: CREATIVE_SCENE_NODE,
          label: "Interactive Scene",
          summary: "Explore each interactive point to reveal its note.",
        });

        // Reproject after editing accessibleName -> updates label with same stable ID
        const renamedScene = updateCreativeSceneMetadata(updatedContent.value, {
          accessibleName: "Plant Cell Lab",
          accessibleDescription: "Inspect cell structures.",
        });
        if (!renamedScene.ok) throw new Error("Expected valid metadata edit.");
        const pos = findNodePos(editor, (node) => node.type.name === CREATIVE_SCENE_NODE);
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...requirePresent(editor.state.doc.nodeAt(pos)).attrs,
            data: renamedScene.value,
          }),
        );
        const updatedTree = buildDocumentTree({
          doc: editor.state.doc,
          courseStructure: requirePresent(projectCourseStructure(editor.getJSON())),
          definitions: app.capabilities.documentTree,
          revision: 2,
        });
        expect(updatedTree.itemById.get(sceneBlockId)).toMatchObject({
          id: sceneBlockId,
          label: "Plant Cell Lab",
          summary: "Inspect cell structures.",
        });

        // Explicit semanticLabel override takes precedence
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...requirePresent(editor.state.doc.nodeAt(pos)).attrs,
            semanticLabel: "Custom Outline Name",
          }),
        );
        const overriddenTree = buildDocumentTree({
          doc: editor.state.doc,
          courseStructure: requirePresent(projectCourseStructure(editor.getJSON())),
          definitions: app.capabilities.documentTree,
          revision: 3,
        });
        expect(overriddenTree.itemById.get(sceneBlockId)?.label).toBe("Custom Outline Name");
      } finally {
        editor.destroy();
      }
    });

    it("edits scene labels inline in AuthoringView and rejects executable input with an accessible alert", async () => {
      const starter = createStarterCreativeScene();
      const withManaged = setCreativeSceneStageImage(starter, {
        source: { mode: "managed", mediaId: "managed-authoring-img" },
        alt: "Authored diagram",
      });
      if (!withManaged.ok) throw new Error("Expected valid stage image.");

      const doc = createFlowDocumentWithScene(withManaged.value);
      const { editor } = createAuthoringEditorForPack(doc);
      const mediaPort = createTestMediaPort({ "managed-authoring-img": TEST_IMAGE_DATA_URL });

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
        await waitFor(() => {
          const img = document.body.querySelector<HTMLImageElement>(
            ".sc-app-creative-scene__stage-image",
          );
          expect(img?.getAttribute("src")).toBe(TEST_IMAGE_DATA_URL);
        });

        // Edit scene title inline
        const titleInput = requireElement(screen.getByLabelText("Scene title"), HTMLInputElement);
        fireEvent.change(titleInput, { target: { value: "Circuit Exploration" } });
        fireEvent.blur(titleInput);

        await waitFor(() => {
          const sceneNode = findJsonNode(editor.getJSON(), (n) => n.type === CREATIVE_SCENE_NODE);
          expect(requireScene(sceneNode?.attrs?.["data"]).accessibleName).toBe(
            "Circuit Exploration",
          );
        });

        // Attempt executable input -> rejected, alert rendered, document unchanged
        fireEvent.change(titleInput, { target: { value: "<script>bad()</script>" } });
        fireEvent.blur(titleInput);

        await waitFor(() => {
          expect(
            document.body.querySelector("[data-creative-scene-validation-error]"),
          ).not.toBeNull();
        });
        const sceneNodeAfterBadEdit = findJsonNode(
          editor.getJSON(),
          (n) => n.type === CREATIVE_SCENE_NODE,
        );
        expect(requireScene(sceneNodeAfterBadEdit?.attrs?.["data"]).accessibleName).toBe(
          "Circuit Exploration",
        );
      } finally {
        editor.destroy();
      }
    });

    it("projects learner content with zero private answers, zero executable data, and resolves managed media in learner-only runtime composition", async () => {
      const user = userEvent.setup();
      const starter = createStarterCreativeScene();
      const withManaged = setCreativeSceneStageImage(starter, {
        source: { mode: "managed", mediaId: "scene-diagram-asset" },
        alt: "Managed diagram illustration",
      });
      if (!withManaged.ok) throw new Error("Expected valid managed image scene.");

      const sceneBlockId = createEmbeddedNodeId();
      const canonical = ScaffoldDocumentContentSchema.parse(
        createFlowDocumentWithScene(withManaged.value, sceneBlockId),
      );

      const hostApp = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
      const hostState = getCourseDocumentAuthoringEnvironmentState(
        createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring }),
      );

      const prepared = prepareLearnerContent(canonical, {
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
      });
      expect(prepared.isOk()).toBe(true);
      if (prepared.isErr()) throw new Error(`Unexpected error: ${prepared.error.reason}`);

      // Zero private assessment targets/groups & zero executable content in learner projection
      expect(prepared.value.assessmentTargets).toEqual([]);
      expect(prepared.value.assessmentGroups).toEqual([]);
      const serializedLearner = JSON.stringify(prepared.value.learnerContent);
      expect(serializedLearner).not.toMatch(/<script|javascript:|onerror=|answerKey|isCorrect/i);

      const projectedNode = findJsonNode(
        prepared.value.learnerContent,
        (node) => node.type === CREATIVE_SCENE_NODE,
      );
      expect(projectedNode?.attrs?.["id"]).toBe(sceneBlockId);
      expect(validatePortableScene(projectedNode?.attrs?.["data"]).ok).toBe(true);

      // Mount in learner-only runtime composition (zero authoring imports!) with managed media port
      const mediaPort: MediaPort = {
        resolve: vi.fn(async (id: string) => {
          expect(id).toBe("scene-diagram-asset");
          return TEST_IMAGE_DATA_URL;
        }),
        upload: vi.fn(async () => {
          throw new Error("Upload should not be called in learner runtime.");
        }),
      };

      const bootstrap: ScaffoldLearnerBootstrap = {
        artifactId: "learner-scene-managed",
        title: "Managed Scene",
        mode: "page",
        publication: {
          status: "supported",
          learnerContent: prepared.value.learnerContent,
        },
      };

      render(
        <ScaffoldLearnerApp
          bootstrap={bootstrap}
          composition={createCreativeSceneScaffoldRuntimeComposition()}
          services={{ media: mediaPort }}
        />,
      );

      await waitFor(() => {
        expect(document.body.querySelector('[data-creative-scene-runtime="ready"]')).not.toBeNull();
        expect(document.body.querySelector("[data-scene-renderer]")).not.toBeNull();
      });
      // Never renders authoring chrome in learner runtime
      expect(document.body.querySelector("[data-creative-scene-authoring]")).toBeNull();

      await waitFor(() => {
        expect(mediaPort.resolve).toHaveBeenCalledWith("scene-diagram-asset");
        const img = document.body.querySelector<HTMLImageElement>(
          "img[alt='Managed diagram illustration']",
        );
        expect(img?.getAttribute("src")).toBe(TEST_IMAGE_DATA_URL);
      });

      // Interact with both starter hotspots -> completes scene via C3 PortableSceneRenderer
      await user.click(screen.getByRole("button", { name: "Inspect Point 1" }));
      await user.click(screen.getByRole("button", { name: "Inspect Point 2" }));
      await waitFor(() => {
        expect(document.body.querySelector("[data-scene-renderer]")).toHaveAttribute(
          "data-scene-completed",
          "true",
        );
      });
    });

    it("falls back safely when managed media resolution fails or returns an unsafe URL", async () => {
      const starter = createStarterCreativeScene();
      const withManaged = setCreativeSceneStageImage(starter, {
        source: { mode: "managed", mediaId: "broken-asset" },
        alt: "Unavailable diagram",
      });
      if (!withManaged.ok) throw new Error("Expected valid scene.");

      const canonical = ScaffoldDocumentContentSchema.parse(
        createFlowDocumentWithScene(withManaged.value),
      );
      const unsafeMediaPort = createTestMediaPort({
        "broken-asset": "javascript:alert(1)",
      });

      render(
        <ScaffoldLearnerApp
          bootstrap={{
            artifactId: "unsafe-media-scene",
            title: "Unsafe Media Scene",
            mode: "page",
            publication: { status: "supported", learnerContent: canonical },
          }}
          composition={createCreativeSceneScaffoldRuntimeComposition()}
          services={{ media: unsafeMediaPort }}
        />,
      );

      await waitFor(() => {
        expect(
          document.body.querySelector('[data-scene-media-fallback-reason="unsafe-url"]'),
        ).not.toBeNull();
      });
      expect(document.body.querySelector("img")).toBeNull();
    });

    it("exposes zero creative_scene definition details when attrs.data is malformed in documentTree", () => {
      expect(creativeSceneBlockDefinition.nodeType).toBe(CREATIVE_SCENE_NODE);
      const describeFn = creativeSceneBlockDefinition.documentTree?.describe;
      if (!describeFn) throw new Error("Expected creative_scene documentTree.describe.");
      const ownerId = EmbeddedNodeIdSchema.parse("scnmal000001");
      const composition = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
      const environment = createCourseDocumentAuthoringEnvironment({
        composition: composition.authoring,
      });
      const { schema } = getCourseDocumentAuthoringEnvironmentState(environment);
      const owner = schema.node(CREATIVE_SCENE_NODE, {
        id: ownerId,
        data: { corrupted: true, secret: "do-not-leak" },
      });
      const described = describeFn({
        owner,
        ownerId,
        definitionId: CREATIVE_SCENE_NODE,
        helpers: {
          projectDirectOwnedMembers: () => [],
          projectStandardRichText: () => [],
          projectStructuralChildren: () => [],
        },
      });
      expect(described).toEqual({ label: "Creative scene" });
      expect(JSON.stringify(described)).not.toContain("do-not-leak");
      expect(EmbeddedDataIdSchema.safeParse(createStarterCreativeScene().id).success).toBe(true);
    });
  });
});
