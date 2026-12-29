// @vitest-environment jsdom

import { requirePresent } from "./testing/require-present";

import {
  PresentationConfigurationV1Schema,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import type { SurfaceId } from "@/document/model/course-structure";
import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import * as presentationLayerTrack from "@/presentation/model/presentation-layer-track";
import { setRuntimeVisibleSurfaceId } from "@/runtime/renderer/runtime-surface-visibility";

import {
  getPresentationLayerRuntimeForEditor,
  runtimeInitialLayerNodeViewProjection,
} from "./runtime-semantic-document";

const coreRuntimeComposition = createCoreScaffoldRuntimeComposition();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runtime-semantic-document initial Layer projection", () => {
  it("caches Presentation configuration parsing and Layer track compilation per document snapshot", () => {
    const fixture = createTwoLayerSlideshowDocument();
    const parseSpy = vi.spyOn(PresentationConfigurationV1Schema, "safeParse");
    const compileSpy = vi.spyOn(presentationLayerTrack, "compilePresentationLayerTracks");
    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: coreRuntimeComposition }),
      content: fixture.document,
    });

    try {
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(true);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(false);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(true);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(false);
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(compileSpy).toHaveBeenCalledTimes(1);

      // Non-document transactions (such as Surface visibility changes) must reuse the cache.
      setRuntimeVisibleSurfaceId(editor, fixture.surfaceId);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(true);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(false);
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(compileSpy).toHaveBeenCalledTimes(1);

      // Updating the document invalidates the cache and reads the new initial Layer.
      const updatedConfiguration: PresentationConfigurationV1 = {
        ...fixture.configuration,
        surfaces: [
          {
            ...requirePresent(fixture.configuration.surfaces[0]),
            layerTracks: [
              {
                ownerId: fixture.regionId,
                initialLayerId: fixture.layerBId,
                switches: [],
              },
            ],
          },
        ],
      };
      editor.view.dispatch(
        editor.state.tr
          .setNodeMarkup(0, undefined, {
            ...requirePresent(editor.state.doc.firstChild).attrs,
            presentation: updatedConfiguration,
          })
          .setMeta("studentGuard", "allow"),
      );

      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(false);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(true);
      expect(parseSpy).toHaveBeenCalledTimes(2);
      expect(compileSpy).toHaveBeenCalledTimes(2);
    } finally {
      editor.destroy();
    }
  });

  it("restores initial Layer projection after per-Surface application disposal", () => {
    const fixture = createTwoLayerSlideshowDocument();
    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: coreRuntimeComposition }),
      content: fixture.document,
    });
    const surfaceRoot = document.createElement("section");
    document.body.append(surfaceRoot);

    try {
      const layerRuntime = getPresentationLayerRuntimeForEditor(editor);
      const port = layerRuntime.createApplicationPort(surfaceRoot);

      port.applySelection({
        surfaceId: fixture.surfaceId,
        selectedLayerByOwnerId: new Map([[fixture.regionId, fixture.layerBId]]),
      });
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(false);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(true);

      port.dispose();
      expect(layerRuntime.getSelectedLayerId(fixture.surfaceId, fixture.regionId)).toBeUndefined();
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerAId)).toBe(true);
      expect(runtimeInitialLayerNodeViewProjection.isActive(editor, fixture.layerBId)).toBe(false);
    } finally {
      surfaceRoot.remove();
      editor.destroy();
    }
  });
});

function createTwoLayerSlideshowDocument(): {
  readonly document: JSONContent;
  readonly surfaceId: SurfaceId;
  readonly regionId: EmbeddedNodeId;
  readonly layerAId: EmbeddedNodeId;
  readonly layerBId: EmbeddedNodeId;
  readonly configuration: PresentationConfigurationV1;
} {
  const surfaceId = createEmbeddedNodeId() as SurfaceId;
  const regionId = createEmbeddedNodeId();
  const layerAId = createEmbeddedNodeId();
  const layerBId = createEmbeddedNodeId();

  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Initial projection caching",
  });
  const courseDocument = document.content?.[0];
  if (courseDocument?.type !== "courseDocument") throw new Error("Expected a Course Document.");
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) throw new Error("Expected a Course Section.");
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.find((node) => node.type === "region");
  if (!region) throw new Error("Expected the slide-content main Region.");
  region.attrs = { ...region.attrs, id: regionId };
  region.content = [
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
          content: [{ type: "text", text: "Layer A" }],
        },
      ],
      { createId: () => layerAId },
    ),
    createLayerWithContent(
      [
        {
          type: "paragraph",
          attrs: { id: createEmbeddedNodeId() },
          content: [{ type: "text", text: "Layer B" }],
        },
      ],
      { createId: () => layerBId },
    ),
  ];
  assignMissingIds(surface);

  const configuration: PresentationConfigurationV1 = {
    schemaVersion: 1,
    autoAdvance: false,
    allowPrevious: true,
    surfaces: [
      {
        surfaceId,
        durationMs: 2_000,
        layerTracks: [
          {
            ownerId: regionId,
            initialLayerId: layerAId,
            switches: [
              {
                id: createEmbeddedDataId(),
                atMs: 1_000,
                layerId: layerBId,
              },
            ],
          },
        ],
        actions: [],
      },
    ],
  };
  courseDocument.attrs = { ...courseDocument.attrs, presentation: configuration };
  courseDocument.content = [courseSection, surface];

  return { document, surfaceId, regionId, layerAId, layerBId, configuration };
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
