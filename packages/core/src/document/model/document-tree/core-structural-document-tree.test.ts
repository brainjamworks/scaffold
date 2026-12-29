import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vite-plus/test";

import { projectCourseStructure } from "../course-structure/course-structure-projection";
import type { DocumentTreeChildrenInput } from "./definition";
import type { DocumentTreeDefinitionLookup } from "./definition-lookup";
import { buildDocumentTree } from "./build-document-tree";
import { DocumentTreeSnapshotBuildError } from "./document-tree-snapshot-builder";
import { hiddenLayoutSectionDocumentTree } from "@/editor/arrangements/layout/shared/model/layout-semantic-publication";

const IDS = {
  course: id("course000001"),
  courseSection: id("csection0001"),
  surface1: id("surface00001"),
  surface2: id("surface00002"),
  region: id("region000001"),
  layout: id("layout000001"),
  layoutSection1: id("lsection0001"),
  layoutSection2: id("lsection0002"),
  grid: id("grid00000001"),
  cell1: id("cell00000001"),
  cell2: id("cell00000002"),
  cellParagraph: id("cellpara0001"),
  emptyCellParagraph: id("emptycell001"),
  block1: id("block0000001"),
  block2: id("block0000002"),
  privateWrapper: id("private00001"),
  privateParagraph: id("privatepara1"),
  outerLayer1: id("layer0000001"),
  outerLayer2: id("layer0000002"),
  innerLayer1: id("layer0000003"),
  innerLayer2: id("layer0000004"),
  cellLayer1: id("layer0000005"),
  cellLayer2: id("layer0000006"),
  accordionLayer1: id("layer0000007"),
  accordionLayer2: id("layer0000008"),
  targetParagraph: id("targetpara01"),
  accordionLayout: id("layout000002"),
  accordionSection: id("lsection0003"),
  accordionTitle: id("acctitle0001"),
  accordionPanel: id("accpanel0001"),
} as const;

const schema = new Schema({
  nodes: {
    doc: { content: "courseDocument" },
    text: { group: "inline" },
    courseDocument: {
      content: "block+",
      attrs: {
        id: { default: null },
        mode: { default: "page" },
        semanticLabel: { default: null },
      },
    },
    courseSection: {
      group: "block",
      atom: true,
      selectable: true,
      attrs: {
        id: { default: null },
        title: { default: null },
        semanticLabel: { default: null },
      },
    },
    surface: {
      group: "block",
      content: "block+",
      selectable: false,
      attrs: {
        id: { default: null },
        variant: { default: null },
        semanticLabel: { default: null },
      },
    },
    region: {
      group: "block",
      content: "block+",
      selectable: false,
      attrs: {
        id: { default: null },
        role: { default: "main" },
        semanticLabel: { default: null },
      },
    },
    layout: {
      group: "block",
      content: "section+",
      attrs: {
        id: { default: null },
        variant: { default: null },
        semanticLabel: { default: null },
      },
    },
    section: {
      content: "block+",
      attrs: {
        id: { default: null },
        label: { default: null },
        role: { default: null },
        semanticLabel: { default: null },
      },
    },
    grid: {
      group: "block",
      content: "cell+",
      selectable: false,
      attrs: { id: { default: null }, semanticLabel: { default: null } },
    },
    cell: {
      content: "block+",
      selectable: false,
      attrs: {
        id: { default: null },
        semanticLabel: { default: null },
      },
    },
    unknown_wrapper: {
      group: "block",
      content: "block+",
      attrs: { id: { default: null }, semanticLabel: { default: null } },
    },
    host_block: {
      group: "block",
      content: "block*",
      attrs: { id: { default: null }, semanticLabel: { default: null } },
    },
    nested_block: {
      group: "block",
      content: "block*",
      attrs: { id: { default: null }, semanticLabel: { default: null } },
    },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { id: { default: null }, semanticLabel: { default: null } },
    },
  },
});

const definitions = createDefinitions();

const layerSchema = new Schema({
  nodes: {
    doc: { content: "courseDocument" },
    text: { group: "inline" },
    courseDocument: {
      content: "block+",
      attrs: { id: { default: null }, mode: { default: "page" } },
    },
    surface: {
      group: "block",
      content: "block+",
      selectable: false,
      attrs: { id: { default: null }, variant: { default: null } },
    },
    region: {
      group: "block",
      content: "layer+",
      selectable: false,
      attrs: { id: { default: null }, role: { default: "main" } },
    },
    layer: {
      content: "(paragraph | block)+",
      selectable: false,
      attrs: { id: { default: null } },
    },
    layout: {
      group: "block",
      content: "section+",
      attrs: { id: { default: null }, variant: { default: null } },
    },
    section: {
      content: "layer+ | (accordion_section_title accordion_section_panel)",
      attrs: { id: { default: null }, label: { default: null } },
    },
    accordion_section_title: {
      content: "paragraph+",
      attrs: { id: { default: null } },
    },
    accordion_section_panel: {
      content: "layer+",
      attrs: { id: { default: null } },
    },
    grid: {
      group: "block",
      content: "cell+",
      selectable: false,
      attrs: { id: { default: null } },
    },
    cell: {
      content: "layer+",
      selectable: false,
      attrs: { id: { default: null } },
    },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { id: { default: null } },
    },
  },
});

describe("Core structural semantic projection", () => {
  it("publishes inactive Layers under every logical owner with ordered nested activation", () => {
    const paragraph = (paragraphId: EmbeddedNodeId, text: string) =>
      layerSchema.node("paragraph", { id: paragraphId }, [layerSchema.text(text)]);
    const layer = (layerId: EmbeddedNodeId, content: readonly ProseMirrorNode[]) =>
      layerSchema.node("layer", { id: layerId }, content);
    const accordion = layerSchema.node(
      "layout",
      { id: IDS.accordionLayout, variant: "accordion" },
      [
        layerSchema.node("section", { id: IDS.accordionSection }, [
          layerSchema.node("accordion_section_title", { id: IDS.accordionTitle }, [
            paragraph(id("titlepara001"), "Details"),
          ]),
          layerSchema.node("accordion_section_panel", { id: IDS.accordionPanel }, [
            layer(IDS.accordionLayer1, [paragraph(id("accpara00001"), "First")]),
            layer(IDS.accordionLayer2, [paragraph(id("accpara00002"), "Second")]),
          ]),
        ]),
      ],
    );
    const tabs = layerSchema.node("layout", { id: IDS.layout, variant: "tabs" }, [
      layerSchema.node("section", { id: IDS.layoutSection1 }, [
        layer(IDS.innerLayer1, [paragraph(id("innerpara001"), "Inactive tab composition")]),
        layer(IDS.innerLayer2, [
          layerSchema.node("grid", { id: IDS.grid }, [
            layerSchema.node("cell", { id: IDS.cell1 }, [
              layer(IDS.cellLayer1, [paragraph(id("cellpara0001"), "Inactive cell")]),
              layer(IDS.cellLayer2, [paragraph(IDS.targetParagraph, "Nested target")]),
            ]),
          ]),
        ]),
      ]),
      layerSchema.node("section", { id: IDS.layoutSection2 }, [
        layer(id("layer0000009"), [paragraph(id("innerpara002"), "Other tab")]),
      ]),
    ]);
    const doc = layerSchema.node("doc", null, [
      layerSchema.node("courseDocument", { id: IDS.course, mode: "page" }, [
        layerSchema.node("surface", { id: IDS.surface1, variant: "page-default" }, [
          layerSchema.node("region", { id: IDS.region, role: "main" }, [
            layer(IDS.outerLayer1, [accordion]),
            layer(IDS.outerLayer2, [tabs]),
          ]),
        ]),
      ]),
    ]);

    const snapshot = project(doc, 19, createLayerDefinitions());

    expect(snapshot.itemById.get(IDS.region)?.children.map(({ id: childId }) => childId)).toEqual([
      IDS.outerLayer1,
      IDS.outerLayer2,
    ]);
    expect(
      snapshot.itemById.get(IDS.layoutSection1)?.children.map(({ id: childId }) => childId),
    ).toEqual([IDS.innerLayer1, IDS.innerLayer2]);
    expect(snapshot.itemById.get(IDS.cell1)?.children.map(({ id: childId }) => childId)).toEqual([
      IDS.cellLayer1,
      IDS.cellLayer2,
    ]);
    expect(snapshot.parentById.get(IDS.accordionLayer1)).toBe(IDS.accordionSection);
    expect(snapshot.parentById.get(IDS.accordionLayer2)).toBe(IDS.accordionSection);
    expect(snapshot.itemById.has(IDS.accordionTitle)).toBe(false);
    expect(snapshot.itemById.has(IDS.accordionPanel)).toBe(false);

    expect(snapshot.locationById.get(IDS.innerLayer2)?.activationPath).toEqual([
      { ownerId: IDS.region, childId: IDS.outerLayer2, ownerKind: "region" },
      { ownerId: IDS.layout, childId: IDS.layoutSection1, ownerKind: "layout" },
      { ownerId: IDS.layoutSection1, childId: IDS.innerLayer2, ownerKind: "section" },
    ]);
    expect(snapshot.locationById.get(IDS.targetParagraph)?.activationPath).toEqual([
      { ownerId: IDS.region, childId: IDS.outerLayer2, ownerKind: "region" },
      { ownerId: IDS.layout, childId: IDS.layoutSection1, ownerKind: "layout" },
      { ownerId: IDS.layoutSection1, childId: IDS.innerLayer2, ownerKind: "section" },
      { ownerId: IDS.cell1, childId: IDS.cellLayer2, ownerKind: "cell" },
    ]);
    expect(snapshot.locationById.get(IDS.accordionLayer2)?.activationPath).toEqual([
      { ownerId: IDS.region, childId: IDS.outerLayer1, ownerKind: "region" },
      {
        ownerId: IDS.accordionLayout,
        childId: IDS.accordionSection,
        ownerKind: "layout",
      },
      {
        ownerId: IDS.accordionSection,
        childId: IDS.accordionLayer2,
        ownerKind: "section",
      },
    ]);
    expect(snapshot.diagnostics).toEqual([]);
  });

  it("projects a page through transparent wrappers and closes mounted Block roots", () => {
    const doc = documentNode("page", [
      node("surface", IDS.surface1, { variant: "page-default" }, [
        node("region", IDS.region, { role: "main" }, [
          node("unknown_wrapper", IDS.privateWrapper, {}, [
            node("host_block", IDS.block1, {}, [
              node("paragraph", IDS.privateParagraph, {}, [], "Private answer text"),
              node("nested_block", IDS.block2),
            ]),
          ]),
        ]),
      ]),
    ]);

    const snapshot = project(doc, 11);

    expect(tree(snapshot.roots)).toEqual([
      [
        "surface00001:surface:Page",
        [["region000001:region:Main", ["block0000001:block:Host card"]]],
      ],
    ]);
    expectExactDocumentTreeIndexes(snapshot, [
      { id: IDS.surface1, parentId: null, surfaceId: IDS.surface1 },
      { id: IDS.region, parentId: IDS.surface1, surfaceId: IDS.surface1 },
      { id: IDS.block1, parentId: IDS.region, surfaceId: IDS.surface1 },
    ]);
    expectPrivateDocumentTreeIds(snapshot, [IDS.privateWrapper, IDS.privateParagraph, IDS.block2]);
    expect(snapshot.locationById.get(IDS.surface1)).toMatchObject({
      nodeType: "surface",
      selectionTarget: { kind: "near" },
      surfaceId: IDS.surface1,
    });
    expect(snapshot.locationById.get(IDS.block1)?.from).toBeGreaterThan(
      snapshot.locationById.get(IDS.region)?.from ?? 0,
    );
    expect(snapshot.itemById.get(IDS.surface1)?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
    expect(snapshot.itemById.get(IDS.block1)?.presentation.actionIds).toEqual([
      "reveal",
      "hide",
      "emphasize",
    ]);
  });

  it("projects Course Section-owned slideshow roots and nested Layout Sections in document order", () => {
    const doc = documentNode("slideshow", [
      node("courseSection", IDS.courseSection, { title: "Introduction" }),
      node("surface", IDS.surface1, { variant: "slide-content" }, [
        node("layout", IDS.layout, { variant: "tabs" }, [
          node("section", IDS.layoutSection1, { label: "Overview" }, [
            node("host_block", IDS.block1),
          ]),
          node("section", IDS.layoutSection2, {}, [node("nested_block", IDS.block2)]),
        ]),
      ]),
      node("surface", IDS.surface2, { variant: "slide-content" }, [
        node("host_block", id("block0000003")),
      ]),
    ]);

    const snapshot = project(doc, 12);

    expect(snapshot.mode).toBe("slideshow");
    expect(snapshot.roots.map(({ id }) => id)).toEqual([IDS.courseSection]);
    expect(tree(snapshot.roots[0]?.children[0]?.children ?? [])).toEqual([
      [
        "layout000001:layout:Tabs",
        [
          ["lsection0001:layout-section:Overview", ["block0000001:block:Host card"]],
          ["lsection0002:layout-section:Panel", ["block0000002:block:Nested card"]],
        ],
      ],
    ]);
    expect(snapshot.itemById.get(IDS.layout)?.definitionId).toBe("tabs");
    expect(snapshot.itemById.get(IDS.layoutSection2)?.definitionId).toBe("tabs");
    for (const targetId of [
      IDS.surface1,
      IDS.layout,
      IDS.layoutSection1,
      IDS.layoutSection2,
      IDS.block1,
      IDS.block2,
    ]) {
      expect(snapshot.itemById.get(targetId)?.presentation.actionIds).toEqual([
        "reveal",
        "hide",
        "emphasize",
      ]);
    }
  });

  it("preserves reconstructable metadata for owners, Layout Sections and published children", () => {
    const doc = documentNode("slideshow", [
      node("courseSection", IDS.courseSection, { title: "Introduction" }),
      node("surface", IDS.surface1, { variant: "slide-content" }, [
        node("layout", IDS.layout, { variant: "tabs" }, [
          node("section", IDS.layoutSection1, {}, [
            node("host_block", IDS.block1, {}, [node("paragraph", IDS.privateParagraph)]),
          ]),
        ]),
      ]),
    ]);
    const base = createDefinitions();
    const definitionsWithPresentation = Object.freeze({
      blocks: Object.freeze({
        get(nodeType: string) {
          const definition = base.blocks.get(nodeType);
          if (!definition || nodeType !== "host_block") return definition;
          return {
            ...definition,
            documentTree: {
              presentation: {
                actionIds: ["reveal"] as const,
                reconstructableCommandTypes: ["open"],
              },
              projectChildren: () => [
                {
                  relativePos: 0,
                  treeRole: "exposed-child" as const,
                  presentation: {
                    actionIds: ["hide"] as const,
                    reconstructableCommandTypes: ["reveal", "reveal", "emphasize", "reveal"],
                  },
                },
              ],
            },
          };
        },
      }),
      layouts: Object.freeze({
        get(variant: string) {
          const definition = base.layouts.get(variant);
          if (!definition) return undefined;
          return {
            ...definition,
            documentTree: {
              presentation: {
                actionIds: ["hide"] as const,
                reconstructableCommandTypes: ["activate"],
              },
            },
            ...(definition.section
              ? {
                  section: {
                    ...definition.section,
                    documentTree: {
                      presentation: {
                        actionIds: ["emphasize"] as const,
                        reconstructableCommandTypes: ["select"],
                      },
                    },
                  },
                }
              : {}),
          };
        },
      }),
      surfaces: Object.freeze({
        get(variant: string) {
          const definition = base.surfaces.get(variant);
          return definition
            ? {
                ...definition,
                documentTree: {
                  presentation: {
                    actionIds: ["reveal"] as const,
                    reconstructableCommandTypes: ["focus"],
                  },
                },
              }
            : undefined;
        },
      }),
    }) satisfies DocumentTreeDefinitionLookup;

    const snapshot = project(doc, 18, definitionsWithPresentation);

    expect(snapshot.itemById.get(IDS.surface1)?.presentation.reconstructableCommandTypes).toEqual([
      "focus",
    ]);
    expect(snapshot.itemById.get(IDS.layout)?.presentation.reconstructableCommandTypes).toEqual([
      "activate",
    ]);
    expect(
      snapshot.itemById.get(IDS.layoutSection1)?.presentation.reconstructableCommandTypes,
    ).toEqual(["select"]);
    expect(snapshot.itemById.get(IDS.block1)?.presentation.reconstructableCommandTypes).toEqual([
      "open",
    ]);
    expect(
      snapshot.itemById.get(IDS.privateParagraph)?.presentation.reconstructableCommandTypes,
    ).toEqual(["reveal", "emphasize"]);
  });

  it("publishes direct Cell prose while preserving nested structural ownership and opacity", () => {
    const doc = documentNode("slideshow", [
      node("courseSection", IDS.courseSection, { title: "Practice" }),
      node("surface", IDS.surface1, { variant: "slide-content" }, [
        node("grid", IDS.grid, {}, [
          node("cell", IDS.cell1, {}, [
            node("paragraph", IDS.cellParagraph, {}, [], "Direct Cell prose"),
            node("host_block", IDS.block1, {}, [
              node("paragraph", IDS.privateParagraph, {}, [], "Private Block prose"),
            ]),
          ]),
          node("cell", IDS.cell2, {}, [
            node("paragraph", IDS.emptyCellParagraph),
            node("layout", IDS.layout, { variant: "tabs" }, [
              node("section", IDS.layoutSection1, { label: "Nested panel" }, [
                node("nested_block", IDS.block2),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]);

    const snapshot = project(doc, 13);

    expect(tree(snapshot.roots)).toEqual([
      [
        "csection0001:course-section:Practice",
        [
          [
            "surface00001:surface:Slide",
            [
              [
                "grid00000001:grid:Grid",
                [
                  [
                    "cell00000001:cell:Cell 1",
                    ["cellpara0001:rich-text:Direct Cell prose", "block0000001:block:Host card"],
                  ],
                  [
                    "cell00000002:cell:Cell 2",
                    [
                      "emptycell001:rich-text:Paragraph",
                      [
                        "layout000001:layout:Tabs",
                        [
                          [
                            "lsection0001:layout-section:Nested panel",
                            ["block0000002:block:Nested card"],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
      ],
    ]);
    expectExactDocumentTreeIndexes(snapshot, [
      { id: IDS.courseSection, parentId: null, surfaceId: null },
      { id: IDS.surface1, parentId: IDS.courseSection, surfaceId: IDS.surface1 },
      { id: IDS.grid, parentId: IDS.surface1, surfaceId: IDS.surface1 },
      { id: IDS.cell1, parentId: IDS.grid, surfaceId: IDS.surface1 },
      { id: IDS.cellParagraph, parentId: IDS.cell1, surfaceId: IDS.surface1 },
      { id: IDS.block1, parentId: IDS.cell1, surfaceId: IDS.surface1 },
      { id: IDS.cell2, parentId: IDS.grid, surfaceId: IDS.surface1 },
      { id: IDS.emptyCellParagraph, parentId: IDS.cell2, surfaceId: IDS.surface1 },
      { id: IDS.layout, parentId: IDS.cell2, surfaceId: IDS.surface1 },
      { id: IDS.layoutSection1, parentId: IDS.layout, surfaceId: IDS.surface1 },
      { id: IDS.block2, parentId: IDS.layoutSection1, surfaceId: IDS.surface1 },
    ]);
    expect(snapshot.parentById.get(IDS.surface1)).toBe(IDS.courseSection);
    expect(snapshot.parentById.get(IDS.courseSection)).toBeNull();
    expect(snapshot.locationById.get(IDS.courseSection)?.surfaceId).toBeNull();
    expect(snapshot.itemById.get(IDS.grid)?.presentation.actionIds).toEqual([]);
    expect(snapshot.itemById.get(IDS.cell1)?.presentation.actionIds).toEqual([]);
    expect(snapshot.parentById.get(IDS.cellParagraph)).toBe(IDS.cell1);
    expect(snapshot.parentById.get(IDS.emptyCellParagraph)).toBe(IDS.cell2);
    expect(snapshot.parentById.get(IDS.layout)).toBe(IDS.cell2);
    expect(snapshot.parentById.get(IDS.block2)).toBe(IDS.layoutSection1);
    expectPrivateDocumentTreeIds(snapshot, [IDS.privateParagraph]);
  });

  it("applies authored labels before descriptions and derived labels across every projection path", () => {
    const doc = documentNode("slideshow", [
      node("courseSection", IDS.courseSection, {
        semanticLabel: "  Author course  ",
        title: "Learner course title",
      }),
      node(
        "surface",
        IDS.surface1,
        {
          semanticLabel: "Author surface",
          variant: "slide-content",
        },
        [
          node("region", IDS.region, { role: "main", semanticLabel: "Author region" }, [
            node("grid", IDS.grid, { semanticLabel: "Author grid" }, [
              node("cell", IDS.cell1, { semanticLabel: "Author cell" }, [
                node(
                  "paragraph",
                  IDS.cellParagraph,
                  { semanticLabel: "Repeated prose" },
                  [],
                  "Learner first prose",
                ),
                node(
                  "paragraph",
                  IDS.emptyCellParagraph,
                  { semanticLabel: "Repeated prose" },
                  [],
                  "Learner second prose",
                ),
              ]),
            ]),
            node("layout", IDS.layout, { semanticLabel: "Author layout", variant: "tabs" }, [
              node(
                "section",
                IDS.layoutSection1,
                { label: "Learner section", semanticLabel: "Author section" },
                [
                  node("host_block", IDS.block1, { semanticLabel: "Author block" }, [
                    node(
                      "paragraph",
                      IDS.privateParagraph,
                      { semanticLabel: "Author published child" },
                      [],
                      "Learner child content",
                    ),
                  ]),
                ],
              ),
            ]),
          ]),
        ],
      ),
    ]);

    const snapshot = project(doc, 14, describedHostDefinitions());

    expect(snapshot.itemById.get(IDS.courseSection)?.label).toBe("Author course");
    expect(snapshot.itemById.get(IDS.surface1)?.label).toBe("Author surface");
    expect(snapshot.itemById.get(IDS.region)?.label).toBe("Author region");
    expect(snapshot.itemById.get(IDS.grid)?.label).toBe("Author grid");
    expect(snapshot.itemById.get(IDS.cell1)?.label).toBe("Author cell");
    expect(snapshot.itemById.get(IDS.cellParagraph)?.label).toBe("Repeated prose 1");
    expect(snapshot.itemById.get(IDS.emptyCellParagraph)?.label).toBe("Repeated prose 2");
    expect(snapshot.itemById.get(IDS.layout)?.label).toBe("Author layout");
    expect(snapshot.itemById.get(IDS.layoutSection1)?.label).toBe("Author section");
    expect(snapshot.itemById.get(IDS.block1)?.label).toBe("Author block");
    expect(snapshot.itemById.get(IDS.privateParagraph)?.label).toBe("Author published child");
  });

  it("enforces duplicate-item-id for distinct physical published nodes across Layers, rich text and structure", () => {
    const sharedId = id("dupnode00001");
    const paragraph = (paragraphId: EmbeddedNodeId, text: string) =>
      layerSchema.node("paragraph", { id: paragraphId }, [layerSchema.text(text)]);
    const layer = (layerId: EmbeddedNodeId, content: readonly ProseMirrorNode[]) =>
      layerSchema.node("layer", { id: layerId }, content);
    const layerDoc = (layers: readonly ProseMirrorNode[]) =>
      layerSchema.node("doc", null, [
        layerSchema.node("courseDocument", { id: IDS.course, mode: "page" }, [
          layerSchema.node("surface", { id: IDS.surface1, variant: "page-default" }, [
            layerSchema.node("region", { id: IDS.region, role: "main" }, layers),
          ]),
        ]),
      ]);
    const expectDuplicateItemId = (
      doc: ProseMirrorNode,
      semanticDefinitions: DocumentTreeDefinitionLookup,
    ) => {
      expect(() => project(doc, 20, semanticDefinitions)).toThrowError(
        DocumentTreeSnapshotBuildError,
      );
      expect(() => project(doc, 20, semanticDefinitions)).toThrowError(
        expect.objectContaining({ code: "duplicate-item-id", itemId: sharedId }),
      );
    };

    // Two distinct paragraphs in the same Layer sharing an ID.
    expectDuplicateItemId(
      layerDoc([
        layer(IDS.outerLayer1, [
          paragraph(sharedId, "First paragraph"),
          paragraph(sharedId, "Second paragraph"),
        ]),
      ]),
      createLayerDefinitions(),
    );

    // Two distinct paragraphs in different Layers sharing an ID.
    expectDuplicateItemId(
      layerDoc([
        layer(IDS.outerLayer1, [paragraph(sharedId, "Layer 1 paragraph")]),
        layer(IDS.outerLayer2, [paragraph(sharedId, "Layer 2 paragraph")]),
      ]),
      createLayerDefinitions(),
    );

    // Structural Layer node colliding with a rich-text paragraph (structural first, rich-text second).
    expectDuplicateItemId(
      layerDoc([
        layer(sharedId, [paragraph(id("otherpara001"), "Safe")]),
        layer(IDS.outerLayer2, [paragraph(sharedId, "Collides with Layer 1")]),
      ]),
      createLayerDefinitions(),
    );

    // Rich-text paragraph colliding with a structural Block in both document orders.
    expectDuplicateItemId(
      documentNode("page", [
        node("surface", IDS.surface1, { variant: "page-default" }, [
          node("region", IDS.region, { role: "main" }, [
            node("host_block", sharedId),
            node("paragraph", sharedId, {}, [], "Paragraph after block"),
          ]),
        ]),
      ]),
      definitions,
    );
    expectDuplicateItemId(
      documentNode("page", [
        node("surface", IDS.surface1, { variant: "page-default" }, [
          node("region", IDS.region, { role: "main" }, [
            node("paragraph", sharedId, {}, [], "Paragraph before block"),
            node("host_block", sharedId),
          ]),
        ]),
      ]),
      definitions,
    );
  });

  it("diagnoses cross-owner re-emission of the same physical rich-text node without throwing", () => {
    const doc = documentNode("page", [
      node("surface", IDS.surface1, { variant: "page-default" }, [
        node("region", IDS.region, { role: "main" }, [
          node("paragraph", IDS.cellParagraph, {}, [], "Published twice"),
        ]),
      ]),
    ]);
    const base = createDefinitions();
    const overlappingDefinitions: DocumentTreeDefinitionLookup = Object.freeze({
      ...base,
      surfaces: Object.freeze({
        get: (variant: string) => {
          const surface = base.surfaces.get(variant);
          if (!surface || variant !== "page-default") return surface;
          return {
            ...surface,
            documentTree: {
              projectChildren: ({ owner }: DocumentTreeChildrenInput) => {
                let targetRelativePos = -1;
                owner.descendants((descendant, pos) => {
                  if (descendant.attrs["id"] === IDS.cellParagraph) {
                    targetRelativePos = pos;
                    return false;
                  }
                  return targetRelativePos === -1;
                });
                return [
                  {
                    relativePos: targetRelativePos,
                    treeRole: "rich-text" as const,
                    label: "Surface-claimed prose",
                  },
                ];
              },
            },
          };
        },
      }),
    });

    const snapshot = project(doc, 21, overlappingDefinitions);

    expect(snapshot.itemById.get(IDS.cellParagraph)?.label).toBe("Surface-claimed prose");
    expect(snapshot.parentById.get(IDS.cellParagraph)).toBe(IDS.surface1);
    expect(snapshot.diagnostics).toEqual([
      {
        code: "duplicate-published-candidate",
        ownerId: IDS.region,
        candidateId: IDS.cellParagraph,
        ownerNodeType: "region",
        candidateNodeType: "paragraph",
      },
    ]);
  });
});

function project(
  doc: ProseMirrorNode,
  revision: number,
  semanticDefinitions: DocumentTreeDefinitionLookup = definitions,
) {
  const json = doc.toJSON();
  for (const child of json.content?.[0]?.content ?? []) {
    if (child.type !== "courseSection") continue;
    child.attrs = { id: child.attrs?.["id"], title: child.attrs?.["title"] };
  }
  const courseStructure = projectCourseStructure(json);
  if (!courseStructure) throw new Error("Invalid test Course Structure.");
  return buildDocumentTree({
    doc,
    courseStructure,
    definitions: semanticDefinitions,
    revision,
  });
}

function createDefinitions(): DocumentTreeDefinitionLookup {
  const blocks = new Map([
    ["host_block", { nodeType: "host_block", title: "Host card", isAssessment: false }],
    ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
  ]);
  const layouts = new Map([
    [
      "tabs",
      {
        id: "tabs",
        title: "Tabs",
        section: { label: "Panel", compositionSlot: { kind: "direct" as const } },
      },
    ],
  ]);
  const surfaces = new Map([
    ["page-default", { id: "page-default", title: "Page" }],
    ["slide-content", { id: "slide-content", title: "Slide" }],
  ]);
  return Object.freeze({
    blocks: Object.freeze({ get: (nodeType: string) => blocks.get(nodeType) }),
    layouts: Object.freeze({ get: (variant: string) => layouts.get(variant) }),
    surfaces: Object.freeze({ get: (variant: string) => surfaces.get(variant) }),
  });
}

function createLayerDefinitions(): DocumentTreeDefinitionLookup {
  const accordionSectionDocumentTree = {
    projectChildren: ({ owner, helpers }: DocumentTreeChildrenInput) =>
      helpers.projectStructuralChildren(owner),
  };
  return Object.freeze({
    blocks: Object.freeze({ get: () => undefined }),
    layouts: Object.freeze({
      get: (variant: string) => {
        if (variant === "tabs") {
          return {
            id: "tabs",
            title: "Tabs",
            documentTree: hiddenLayoutSectionDocumentTree,
            section: { label: "Tab", compositionSlot: { kind: "direct" as const } },
          };
        }
        if (variant === "accordion") {
          return {
            id: "accordion",
            title: "Accordion",
            documentTree: hiddenLayoutSectionDocumentTree,
            section: {
              label: "Accordion section",
              compositionSlot: {
                kind: "child" as const,
                nodeType: "accordion_section_panel",
              },
              structure: {
                kind: "ordered-children" as const,
                nodeTypes: ["accordion_section_title", "accordion_section_panel"] as const,
              },
              documentTree: accordionSectionDocumentTree,
            },
          };
        }
        return undefined;
      },
    }),
    surfaces: Object.freeze({
      get: (variant: string) =>
        variant === "page-default" ? { id: variant, title: "Page" } : undefined,
    }),
  });
}

function describedHostDefinitions(): DocumentTreeDefinitionLookup {
  const base = createDefinitions();
  return Object.freeze({
    ...base,
    blocks: Object.freeze({
      get(nodeType: string) {
        const definition = base.blocks.get(nodeType);
        if (!definition || nodeType !== "host_block") return definition;
        return {
          ...definition,
          documentTree: {
            describe: () => ({ label: "Described host" }),
            projectChildren: () => [
              {
                label: "Definition child",
                relativePos: 0,
                treeRole: "exposed-child" as const,
              },
            ],
          },
        };
      },
    }),
  });
}

function documentNode(mode: "page" | "slideshow", children: readonly ProseMirrorNode[]) {
  return schema.node("doc", null, [
    schema.node("courseDocument", { id: IDS.course, mode }, children),
  ]);
}

function node(
  type: string,
  nodeId: EmbeddedNodeId,
  attrs: Readonly<Record<string, unknown>> = {},
  content: readonly ProseMirrorNode[] = [],
  text?: string,
): ProseMirrorNode {
  const children = text === undefined ? content : [schema.text(text)];
  return schema.node(type, { id: nodeId, ...attrs }, children);
}

function tree(items: ReturnType<typeof project>["roots"]): unknown[] {
  return items.map((item) => {
    const value = `${item.id}:${item.kind}:${item.label}`;
    const children = tree(item.children);
    return children.length === 0 ? value : [value, children];
  });
}

function expectExactDocumentTreeIndexes(
  snapshot: ReturnType<typeof project>,
  expected: readonly {
    readonly id: EmbeddedNodeId;
    readonly parentId: EmbeddedNodeId | null;
    readonly surfaceId: EmbeddedNodeId | null;
  }[],
): void {
  const expectedIds = expected.map(({ id: itemId }) => itemId);
  expect(semanticTreeIds(snapshot.roots)).toEqual(expectedIds);
  const sortedExpectedIds = [...expectedIds].sort();
  expect([...snapshot.itemById.keys()].sort()).toEqual(sortedExpectedIds);
  expect([...snapshot.parentById.keys()].sort()).toEqual(sortedExpectedIds);
  expect([...snapshot.locationById.keys()].sort()).toEqual(sortedExpectedIds);
  for (const { id: itemId, parentId, surfaceId } of expected) {
    expect(snapshot.itemById.get(itemId)?.id).toBe(itemId);
    expect(snapshot.parentById.get(itemId)).toBe(parentId);
    expect(snapshot.locationById.get(itemId)).toMatchObject({ id: itemId, surfaceId });
  }
}

function expectPrivateDocumentTreeIds(
  snapshot: ReturnType<typeof project>,
  privateIds: readonly EmbeddedNodeId[],
): void {
  const publicIds = semanticTreeIds(snapshot.roots);
  for (const privateId of privateIds) {
    expect(publicIds).not.toContain(privateId);
    expect(snapshot.itemById.has(privateId)).toBe(false);
    expect(snapshot.parentById.has(privateId)).toBe(false);
    expect(snapshot.locationById.has(privateId)).toBe(false);
  }
}

function semanticTreeIds(items: ReturnType<typeof project>["roots"]): EmbeddedNodeId[] {
  return items.flatMap((item) => [item.id, ...semanticTreeIds(item.children)]);
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}
