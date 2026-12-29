import { requireSurfaceFixtureRecord } from "../testing/surface-fixture-values";
import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vite-plus/test";

import { projectCourseStructure } from "@/document/model/course-structure/course-structure-projection";
import {
  buildDocumentTree,
  type ExposedDocumentChild,
  type DocumentTreeDefinitionLookup,
  type DocumentTreeSurfaceDefinition,
} from "@/document/model/document-tree";
import { createControlCapabilityCatalogue } from "@/document/control-binding";
import { createEmbeddedDataId } from "@/document/model/identity/stable-ids";
import { LayerNode } from "@/document/model/layers/layer-node";
import { CellNode, GridNode } from "@/editor/arrangements/grid/model/grid-nodes";
import { projectPresentationTimeline } from "@/editor/presentation/timeline/presentation-timeline-projection";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { createTestNodeIdentityExtension } from "@/editor/testing/node-identity";
import { surfaceAssessmentQuestionSchemaExtensions } from "@/editor/testing/surface-assessment-schema-extensions";
import { compilePresentation } from "@/presentation/model";

import { builtInSurfaceVariantRegistry } from "./built-in-surface-variant-definitions";
import { createSurfaceDocumentTree } from "./surface-document-tree";
import { RegionNode } from "./nodes/region-node";
import { SurfaceNode } from "./nodes/surface-node";

const TestDocumentNode = Node.create({ name: "doc", topNode: true, content: "courseDocument" });
const TestCourseDocumentNode = Node.create({
  name: "courseDocument",
  content: "(courseSection | surface)+",
  addAttributes: () => ({ id: { default: null }, mode: { default: "page" } }),
});
const TestCourseSectionNode = Node.create({
  name: "courseSection",
  atom: true,
  addAttributes: () => ({ id: { default: null }, title: { default: null } }),
});
const TestSlideTitleNode = Node.create({
  name: "slide_title",
  group: "block",
  content: "inline*",
  addAttributes: () => ({ id: { default: null } }),
});
const TestSlideCoverSubtitleNode = Node.create({
  name: "slide_cover_subtitle",
  group: "block",
  content: "paragraph+",
  addAttributes: () => ({ id: { default: null } }),
});

const schema = getSchema([
  TestDocumentNode,
  createTestNodeIdentityExtension(),
  StarterKit.configure({ document: false, paragraph: false }),
  ExtendedParagraph,
  TestCourseDocumentNode,
  TestCourseSectionNode,
  SurfaceNode,
  ...surfaceAssessmentQuestionSchemaExtensions,
  RegionNode,
  LayerNode,
  GridNode,
  CellNode,
  TestSlideTitleNode,
  TestSlideCoverSubtitleNode,
]);

describe("built-in Surface document semantics", () => {
  it("publishes direct page prose and delegates Region prose to its structural owner", () => {
    const directParagraphId = id("directpara01");
    const regionId = id("region000001");
    const regionParagraphId = id("regionpara01");
    const surface = schema.node("surface", { id: id("surface00001"), variant: "page-default" }, [
      textblock("paragraph", directParagraphId, "Direct page prose"),
      schema.node("region", { id: regionId, role: "main" }, [
        schema.node("layer", { id: id("layer0000001") }, [
          textblock("paragraph", regionParagraphId, "Region prose"),
        ]),
      ]),
    ]);

    const snapshot = project(documentNode("page", surface));

    expect(snapshot.itemById.get(surface.attrs["id"])?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
    expect(snapshot.itemById.get(directParagraphId)?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
    expect(snapshot.itemById.get(directParagraphId)?.label).toBe("Direct page prose");
    expect(snapshot.parentById.get(directParagraphId)).toBe(surface.attrs["id"]);
    expect(snapshot.itemById.get(regionParagraphId)?.label).toBe("Region prose");
    expect(snapshot.parentById.get(regionParagraphId)).toBe(id("layer0000001"));
  });

  it("consumes direct page prose candidates without repeatedly rescanning them", () => {
    const paragraphs = Array.from({ length: 64 }, (_, index) =>
      textblock(
        "paragraph",
        id(`direct${index.toString().padStart(6, "0")}`),
        `Paragraph ${index + 1}`,
      ),
    );
    const surfaceId = id("surface00003");
    const surface = schema.node("surface", { id: surfaceId, variant: "page-default" }, paragraphs);
    const candidates: ExposedDocumentChild[] = [];
    let offset = 0;
    surface.forEach((node) => {
      candidates.push(
        Object.freeze({
          relativePos: offset,
          treeRole: "rich-text" as const,
          label: node.textContent,
        }),
      );
      offset += node.nodeSize;
    });

    let candidateReads = 0;
    const orderedCandidates = new Proxy(candidates, {
      get: (target, property, receiver) => {
        if (typeof property === "string" && /^\d+$/.test(property)) candidateReads += 1;
        return Reflect.get(target, property, receiver);
      },
    });
    const projectChildren = createSurfaceDocumentTree({
      directRichText: true,
    }).projectChildren;
    if (!projectChildren) throw new Error("Expected Surface semantic child projection.");

    const published = projectChildren({
      owner: surface,
      ownerId: surfaceId,
      definitionId: "page-default",
      helpers: {
        projectDirectOwnedMembers: () => Object.freeze([]),
        projectStandardRichText: () => orderedCandidates,
        projectStructuralChildren: () => Object.freeze([]),
      },
    });

    expect(published).toHaveLength(paragraphs.length);
    expect(candidateReads).toBeLessThanOrEqual(paragraphs.length);
  });

  it("publishes only approved slide title and subtitle content roots", () => {
    const titleId = id("slidetitle01");
    const subtitleWrapperId = id("subtitle0001");
    const subtitleId = id("subtitle0002");
    const privateRegionParagraphId = id("privatepara1");
    const surface = schema.node(
      "surface",
      {
        id: id("surface00002"),
        variant: "slide-cover",
      },
      [
        textblock("heading", titleId, "Authored title"),
        schema.node("slide_cover_subtitle", { id: subtitleWrapperId }, [
          textblock("paragraph", subtitleId, "Authored subtitle"),
        ]),
        schema.node("region", { id: id("region000002"), role: "private" }, [
          schema.node("layer", { id: id("layer0000002") }, [
            textblock("paragraph", privateRegionParagraphId, "Region-owned prose"),
          ]),
        ]),
      ],
    );

    const snapshot = project(documentNode("slideshow", surface));

    expect(snapshot.itemById.get(titleId)?.label).toBe("Authored title");
    expect(snapshot.itemById.get(subtitleId)?.label).toBe("Authored subtitle");
    expect(snapshot.parentById.get(titleId)).toBe(surface.attrs["id"]);
    expect(snapshot.parentById.get(subtitleId)).toBe(surface.attrs["id"]);
    expect(snapshot.itemById.has(subtitleWrapperId)).toBe(false);
    expect(snapshot.parentById.has(subtitleWrapperId)).toBe(false);
    expect(snapshot.locationById.has(subtitleWrapperId)).toBe(false);
    expect(snapshot.parentById.get(privateRegionParagraphId)).toBe(id("layer0000002"));
  });

  it.each([
    "slide-image-cover",
    "slide-image-band",
    "slide-image-content-split",
    "slide-image-content-stacked",
    "slide-full-bleed-image",
    "slide-image-backdrop-panel",
    "slide-diptych",
    "slide-triptych",
  ])("keeps schema-valid private media settings out of %s semantics", (variant) => {
    const definition = builtInSurfaceVariantRegistry.get(variant);
    if (!definition) throw new Error(`Missing built-in Surface definition: ${variant}`);
    const created = definition.createSurface({ surfaceId: id("surface00004") });
    const baselineSettings = definition.settingsSchema.parse(created.attrs?.["settings"] ?? {});
    const privateSettings = definition.settingsSchema.parse(
      addPrivateMediaSettings(variant, baselineSettings),
    );
    const baselineSurface = surfaceFromDefinition(created, baselineSettings);
    const privateSurface = surfaceFromDefinition(created, privateSettings);

    const baseline = project(documentNode("slideshow", baselineSurface));
    const withPrivateMedia = project(documentNode("slideshow", privateSurface));

    expect(publicSemanticShape(withPrivateMedia)).toEqual(publicSemanticShape(baseline));
    expect(JSON.stringify(publicSemanticShape(withPrivateMedia))).not.toContain(PRIVATE_MEDIA_TEXT);
    expect(JSON.stringify(withPrivateMedia.diagnostics)).not.toContain(PRIVATE_MEDIA_TEXT);
  });

  it("preserves semantic identity and diagnostics while excluding hidden slide_title on slide-full-bleed-image default and restoring it when toggled on", () => {
    const definition = builtInSurfaceVariantRegistry.get("slide-full-bleed-image");
    if (!definition) throw new Error("Missing built-in slide-full-bleed-image definition.");
    const surfaceId = id("surface00005");
    const titleId = id("fullbleed001");
    const created = definition.createSurface({ surfaceId });
    const hiddenSurface = schema.node(
      "surface",
      { id: surfaceId, variant: "slide-full-bleed-image", settings: created.attrs?.["settings"] },
      [textblock("slide_title", titleId, "Full-bleed title")],
    );
    const omittedSettingsSurface = schema.node(
      "surface",
      { id: surfaceId, variant: "slide-full-bleed-image" },
      [textblock("slide_title", titleId, "Full-bleed title")],
    );
    const visibleSurface = schema.node(
      "surface",
      {
        id: surfaceId,
        variant: "slide-full-bleed-image",
        settings: definition.settingsSchema.parse({
          ...requireSurfaceFixtureRecord(created.attrs?.["settings"]),
          slideTitle: { enabled: true },
        }),
      },
      [textblock("slide_title", titleId, "Full-bleed title")],
    );

    const hiddenSnapshot = project(documentNode("slideshow", hiddenSurface));
    const omittedSnapshot = project(documentNode("slideshow", omittedSettingsSurface));
    const visibleSnapshot = project(documentNode("slideshow", visibleSurface));

    for (const snapshot of [hiddenSnapshot, omittedSnapshot]) {
      expect(snapshot.diagnostics).toEqual([]);
      expect(snapshot.itemById.get(titleId)).toMatchObject({
        id: titleId,
        kind: "rich-text",
        nodeType: "slide_title",
        label: "Full-bleed title",
        presentation: { actionIds: [], disabledReason: null },
      });
      expect(snapshot.parentById.get(titleId)).toBe(surfaceId);
      expect(snapshot.locationById.has(titleId)).toBe(true);

      const unaddressedTimeline = projectPresentationTimeline(surfaceId, snapshot, null);
      expect(unaddressedTimeline.rows.map((row) => row.targetId)).toEqual([surfaceId]);

      const actionId = createEmbeddedDataId();
      const configuration = {
        schemaVersion: 1 as const,
        autoAdvance: false,
        allowPrevious: true,
        surfaces: [
          {
            surfaceId,
            durationMs: 2_000,
            layerTracks: [],
            actions: [
              {
                kind: "animate" as const,
                id: actionId,
                isEnabled: true,
                atMs: 100,
                targetId: titleId,
                visual: {
                  kind: "reveal" as const,
                  transition: { kind: "instant" as const },
                },
              },
            ],
          },
        ],
      };
      const addressedTimeline = projectPresentationTimeline(surfaceId, snapshot, configuration);
      expect(addressedTimeline.diagnostics).toEqual([
        {
          reason: "visual-capability-not-declared",
          surfaceId,
          actionId,
          targetId: titleId,
          capabilityId: "reveal",
        },
      ]);

      const courseStructure = projectCourseStructure(
        documentNode("slideshow", hiddenSurface).toJSON(),
      );
      if (courseStructure?.kind !== "slideshow") throw new Error("Expected slideshow structure.");
      const compiled = compilePresentation({
        configuration,
        courseStructure,
        semanticSnapshot: snapshot,
        controlCapabilities: createControlCapabilityCatalogue({
          snapshot,
          definitions: surfaceOnlyLookup(),
        }),
      });
      expect(compiled.isOk()).toBe(true);
      if (compiled.isOk()) {
        expect(compiled.value.diagnostics).toEqual([
          {
            reason: "visual-capability-unavailable",
            surfaceId,
            actionId,
            targetId: titleId,
            capability: "reveal",
          },
        ]);
      }
    }

    expect(visibleSnapshot.diagnostics).toEqual([]);
    expect(visibleSnapshot.itemById.get(titleId)?.presentation).toEqual({
      actionIds: ["reveal", "hide", "emphasize"],
      disabledReason: null,
    });
    const visibleTimeline = projectPresentationTimeline(surfaceId, visibleSnapshot, null);
    expect(visibleTimeline.rows.map((row) => row.targetId)).toEqual([surfaceId, titleId]);
  });

  it("excludes optional slideTitle.enabled=false from visual actions while keeping required titles eligible", () => {
    const contentDefinition = builtInSurfaceVariantRegistry.get("slide-content");
    const sideTitleDefinition = builtInSurfaceVariantRegistry.get("slide-side-title");
    if (!contentDefinition || !sideTitleDefinition) {
      throw new Error("Missing built-in slide-content or slide-side-title definition.");
    }

    const contentSurfaceId = id("surface00006");
    const contentTitleId = id("contenttitl1");
    const contentCreated = contentDefinition.createSurface({ surfaceId: contentSurfaceId });
    const hiddenContentSurface = schema.node(
      "surface",
      {
        id: contentSurfaceId,
        variant: "slide-content",
        settings: contentDefinition.settingsSchema.parse({
          ...requireSurfaceFixtureRecord(contentCreated.attrs?.["settings"]),
          slideTitle: { enabled: false },
        }),
      },
      [
        textblock("slide_title", contentTitleId, "Optional hidden title"),
        schema.node("region", { id: id("region000006"), role: "main" }, [
          schema.node("layer", { id: id("layer0000006") }, [
            textblock("paragraph", id("contentpara1"), "Visible body"),
          ]),
        ]),
      ],
    );
    const restoredContentSurface = schema.node(
      "surface",
      {
        id: contentSurfaceId,
        variant: "slide-content",
        settings: contentCreated.attrs?.["settings"],
      },
      hiddenContentSurface.content,
    );

    const hiddenContentSnapshot = project(documentNode("slideshow", hiddenContentSurface));
    expect(hiddenContentSnapshot.diagnostics).toEqual([]);
    expect(hiddenContentSnapshot.itemById.get(contentTitleId)).toMatchObject({
      id: contentTitleId,
      kind: "rich-text",
      nodeType: "slide_title",
      label: "Optional hidden title",
      presentation: { actionIds: [], disabledReason: null },
    });
    expect(
      projectPresentationTimeline(contentSurfaceId, hiddenContentSnapshot, null).rows.map(
        (row) => row.targetId,
      ),
    ).toEqual([contentSurfaceId, id("contentpara1")]);

    const restoredContentSnapshot = project(documentNode("slideshow", restoredContentSurface));
    expect(restoredContentSnapshot.itemById.get(contentTitleId)?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
    expect(
      projectPresentationTimeline(contentSurfaceId, restoredContentSnapshot, null).rows.map(
        (row) => row.targetId,
      ),
    ).toEqual([contentSurfaceId, contentTitleId, id("contentpara1")]);

    const sideTitleSurfaceId = id("surface00007");
    const sideTitleId = id("sidetitle001");
    const sideCreated = sideTitleDefinition.createSurface({ surfaceId: sideTitleSurfaceId });
    const sideTitleSurface = schema.node(
      "surface",
      {
        id: sideTitleSurfaceId,
        variant: "slide-side-title",
        settings: sideCreated.attrs?.["settings"],
      },
      [
        textblock("slide_title", sideTitleId, "Required side title"),
        schema.node("region", { id: id("region000007"), role: "main" }, [
          schema.node("layer", { id: id("layer0000007") }, [
            textblock("paragraph", id("sidepara0001"), "Side body"),
          ]),
        ]),
      ],
    );
    const sideSnapshot = project(documentNode("slideshow", sideTitleSurface));
    expect(sideSnapshot.itemById.get(sideTitleId)?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
  });
});

const PRIVATE_MEDIA_TEXT = "Private Surface media must not enter semantic publication";

function addPrivateMediaSettings(variant: string, settings: unknown): unknown {
  if (typeof settings !== "object" || settings === null) {
    throw new Error(`Invalid settings fixture for ${variant}`);
  }
  const base = requireSurfaceFixtureRecord(settings);
  const image = {
    imageUrl: "https://private.example.test/surface-media.png",
    imageAlt: PRIVATE_MEDIA_TEXT,
  };

  if (variant === "slide-image-cover" || variant === "slide-image-band") {
    return { ...base, image };
  }
  if (variant === "slide-full-bleed-image" || variant === "slide-image-backdrop-panel") {
    return { ...base, background: image };
  }

  const roles =
    variant === "slide-diptych"
      ? ["primary", "secondary"]
      : variant === "slide-triptych"
        ? ["primary", "secondary", "tertiary"]
        : ["primary"];
  return { ...base, images: Object.fromEntries(roles.map((role) => [role, image])) };
}

function surfaceFromDefinition(
  created: ReturnType<
    NonNullable<ReturnType<typeof builtInSurfaceVariantRegistry.get>>["createSurface"]
  >,
  settings: unknown,
): ProseMirrorNode {
  let nextId = 0;
  const withIds = (content: typeof created): typeof created => ({
    ...content,
    attrs: {
      ...content.attrs,
      id:
        content.type === "surface"
          ? id("surface00004")
          : id(`slot${String(nextId++).padStart(8, "0")}`),
      ...(content.type === "surface" ? { settings } : {}),
    },
    ...(content.content ? { content: content.content.map(withIds) } : {}),
  });
  return schema.nodeFromJSON(withIds(created));
}

function publicSemanticShape(snapshot: ReturnType<typeof project>) {
  return {
    roots: snapshot.roots,
    parents: [...snapshot.parentById],
    locations: [...snapshot.locationById],
    diagnostics: snapshot.diagnostics,
  };
}

function surfaceOnlyLookup(): DocumentTreeDefinitionLookup {
  return Object.freeze({
    blocks: Object.freeze({ get: () => undefined }),
    layouts: Object.freeze({ get: () => undefined }),
    surfaces: Object.freeze({
      get: (variant: string): DocumentTreeSurfaceDefinition | undefined => {
        const definition = builtInSurfaceVariantRegistry.get(variant);
        return definition
          ? {
              id: definition.id,
              title: definition.title,
              ...(definition.documentTree ? { documentTree: definition.documentTree } : {}),
            }
          : undefined;
      },
    }),
  });
}

function project(doc: ProseMirrorNode) {
  const courseStructure = projectCourseStructure(doc.toJSON());
  if (!courseStructure) throw new Error("Invalid Surface semantics fixture.");
  return buildDocumentTree({ doc, courseStructure, definitions: surfaceOnlyLookup(), revision: 1 });
}

function documentNode(mode: "page" | "slideshow", surface: ProseMirrorNode): ProseMirrorNode {
  return schema.node("doc", null, [
    schema.node("courseDocument", { id: id("course000001"), mode }, [
      ...(mode === "slideshow"
        ? [schema.node("courseSection", { id: id("section00001"), title: "Slides" })]
        : []),
      surface,
    ]),
  ]);
}

function textblock(type: string, nodeId: EmbeddedNodeId, text: string): ProseMirrorNode {
  return schema.node(type, { id: nodeId }, [schema.text(text)]);
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}
