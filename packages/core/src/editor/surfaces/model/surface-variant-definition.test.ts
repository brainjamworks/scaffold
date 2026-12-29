// @vitest-environment happy-dom

import { requireSurfaceFixtureRecord } from "../testing/surface-fixture-values";

import { Editor, Node, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ARRANGEMENT_CONTENT,
  SECTION_ARRANGEMENT_CONTENT,
} from "@/document/model/content-model/content-groups";
import { ExtendedHeading } from "@/editor/rich-text/model/rich-text-blocks";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { CourseDocumentNode, createCourseSectionNode, DocumentNode } from "@/document/model/nodes";
import { LayerNode } from "@/document/model/layers/layer-node";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  builtInSurfaceVariantDefinitions,
  builtInSurfaceVariantRegistry,
} from "./built-in-surface-variant-definitions";
import {
  compareSurfaceCatalogueDefinitions,
  normalizeSurfaceDefinition,
  type FixedSurfaceChild,
  type RegisteredSurfaceVariantCatalogueDefinition,
  type SurfaceCatalogueSection,
  type SurfaceTemplatePreviewNode,
  type SurfaceVariantDefinition,
} from "./surface-variant-definition";
import {
  createSurfaceVariantRegistry,
  validateSurfaceVariantFactories,
} from "./surface-variant-registry";

const TEST_SURFACE_ID = createEmbeddedNodeId();
import {
  matchFixedSurfaceChildren,
  snapshotSurfaceStructureChildrenFromJSON,
} from "./policies/surface-fixed-structure";
import { pageDefaultSurfaceDefinition } from "./templates/page-default";
import { slideCentredStageSurfaceDefinition } from "./templates/slide-centred-stage";
import { slideContentSurfaceDefinition } from "./templates/slide-content";
import { slideCoverSurfaceDefinition } from "./templates/slide-cover";
import { slideDiptychSurfaceDefinition } from "./templates/slide-diptych";
import { slideEditorialSurfaceDefinition } from "./templates/slide-editorial";
import { slideFullBleedImageSurfaceDefinition } from "./templates/slide-full-bleed-image";
import { slideImageBackdropPanelSurfaceDefinition } from "./templates/slide-image-backdrop-panel";
import { slideImageBandSurfaceDefinition } from "./templates/slide-image-band";
import { slideImageContentSplitSurfaceDefinition } from "./templates/slide-image-content-split";
import { slideImageContentStackedSurfaceDefinition } from "./templates/slide-image-content-stacked";
import { slideImageCoverSurfaceDefinition } from "./templates/slide-image-cover";
import { slideModuleCoverSurfaceDefinition } from "./templates/slide-module-cover";
import { slideSideTitleSurfaceDefinition } from "./templates/slide-side-title";
import { slideThreeColumnsSurfaceDefinition } from "./templates/slide-three-columns";
import { slideTriptychSurfaceDefinition } from "./templates/slide-triptych";
import { slideTwoColumnsSurfaceDefinition } from "./templates/slide-two-columns";
import { slideTwoStackedSurfaceDefinition } from "./templates/slide-two-stacked";
import {
  SurfaceFooterNode,
  SurfaceHeaderFooterSlotNode,
  SurfaceHeaderNode,
} from "@/editor/surfaces/model/nodes/header-footer-slots";
import { RegionNode } from "@/editor/surfaces/model/nodes/region-node";
import { SlideCoverSubtitleNode } from "@/editor/surfaces/model/nodes/slide-cover-subtitle";
import { SlideTitleNode } from "@/editor/surfaces/model/nodes/slide-title";
import { SurfaceNode } from "@/editor/surfaces/model/nodes/surface-node";
import { surfaceAssessmentQuestionSchemaExtensions } from "@/editor/testing/surface-assessment-schema-extensions";

const TestArrangementNode = Node.create({
  name: "testArrangement",
  group: ARRANGEMENT_CONTENT,
  content: "paragraph*",
});

const TestSectionArrangementNode = Node.create({
  name: "testSectionArrangement",
  group: SECTION_ARRANGEMENT_CONTENT,
  content: "paragraph*",
});

function expectValidSurface(surface: JSONContent) {
  const editor = new Editor({
    extensions: [
      DocumentNode,
      StarterKit.configure({
        document: false,
        heading: false,
        paragraph: false,
        undoRedo: false,
      }),
      ExtendedParagraph,
      ExtendedHeading,
      CourseDocumentNode,
      createCourseSectionNode(),
      SurfaceNode,
      ...surfaceAssessmentQuestionSchemaExtensions,
      RegionNode,
      LayerNode,
      SlideTitleNode,
      SurfaceHeaderNode,
      SurfaceHeaderFooterSlotNode,
      SlideCoverSubtitleNode,
      SurfaceFooterNode,
      TestArrangementNode,
      TestSectionArrangementNode,
    ],
  });

  try {
    const node = editor.schema.nodeFromJSON(surface);
    expect(node.type.name).toBe("surface");
    expect(() => node.check()).not.toThrow();
  } finally {
    editor.destroy();
  }
}

function builtInSlideshowCatalogue(): RegisteredSurfaceVariantCatalogueDefinition[] {
  return builtInSurfaceVariantRegistry
    .forMode("slideshow")
    .filter(
      (definition): definition is RegisteredSurfaceVariantCatalogueDefinition =>
        definition.catalogue !== undefined,
    )
    .slice()
    .sort(compareSurfaceCatalogueDefinitions);
}

function expectFixedSurfaceStructure(
  definition: SurfaceVariantDefinition,
  fixedChildren: readonly FixedSurfaceChild[],
) {
  expect(definition.structurePolicy).toEqual({
    fixedChildren,
    allowRootInsertion: false,
  });
  expect(
    matchFixedSurfaceChildren(
      snapshotSurfaceStructureChildrenFromJSON(
        definition.createSurface({ surfaceId: TEST_SURFACE_ID }),
      ),
      fixedChildren,
    ),
  ).toEqual({ exact: true });
}

const TEST_CATALOGUE_PREVIEW: SurfaceTemplatePreviewNode = {
  kind: "column",
  gap: "small",
  children: [
    { kind: "slot", role: "title", emphasis: "strong" },
    {
      kind: "row",
      gap: "medium",
      proportions: [2, 1],
      children: [
        { kind: "slot", role: "content" },
        {
          kind: "overlay",
          base: { kind: "slot", role: "image" },
          overlay: { kind: "slot", role: "panel", emphasis: "quiet" },
          placement: "end",
        },
      ],
    },
  ],
};

function createCatalogueTestSurface({
  id,
  section,
  order,
  preview = TEST_CATALOGUE_PREVIEW,
}: {
  id: string;
  section: SurfaceCatalogueSection;
  order: number;
  preview?: SurfaceTemplatePreviewNode;
}) {
  return {
    id,
    modes: ["branching"],
    title: id,
    description: `Catalogue test surface ${id}.`,
    catalogue: { section, order, preview },
    createSurface: ({ surfaceId }) => ({
      type: "surface",
      attrs: { id: surfaceId, variant: id },
      content: [{ type: "paragraph" }],
    }),
  } satisfies SurfaceVariantDefinition;
}

describe("surface definitions", () => {
  it("normalizes declaration metadata without executing the content factory", () => {
    const definitionId = "surface-definition-inert-normalization-test";
    let factoryCalls = 0;

    const normalized = normalizeSurfaceDefinition({
      id: definitionId,
      modes: ["page"],
      title: "Import-inert surface",
      description: "Test definition whose content factory must remain dormant.",
      structurePolicy: {
        fixedChildren: [{ type: "paragraph" }],
      },
      createSurface: ({ surfaceId }) => {
        factoryCalls += 1;
        return {
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
          content: [{ type: "paragraph" }],
        };
      },
    });

    expect(normalized.nodeType).toBe("surface");
    expect(Object.hasOwn(normalized, "control")).toBe(false);
    expect(factoryCalls).toBe(0);
  });

  it("preserves semantic callback identity without executing callbacks during normalization", () => {
    const describe = vi.fn(() => ({ label: "Surface" }));
    const projectChildren = vi.fn(() => []);
    const documentTree = { describe, projectChildren };

    const normalized = normalizeSurfaceDefinition({
      id: "surface-definition-semantics-test",
      modes: ["page"],
      title: "Semantic surface",
      description: "Surface semantics fixture",
      documentTree,
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: "surface-definition-semantics-test" },
      }),
    });

    expect(normalized.documentTree).toBe(documentTree);
    expect(normalized.documentTree?.describe).toBe(describe);
    expect(normalized.documentTree?.projectChildren).toBe(projectChildren);
    expect(describe).not.toHaveBeenCalled();
    expect(projectChildren).not.toHaveBeenCalled();
  });

  it("normalizes a mixed owner and semantic-child Control Definition", () => {
    const projectChildren = vi.fn(() => []);
    const control = {
      owner: {
        states: [{ key: "enabled", label: "Enabled", valueType: { kind: "boolean" } }],
      },
      semanticChildren: {
        region: {
          events: [{ type: "activated", label: "Activated" }],
          commands: [
            {
              type: "set-weight",
              label: "Set weight",
              input: { kind: "number", min: 0, max: 10, unitLabel: "weight", step: 0.5 },
            },
          ],
        },
      },
    } as const;

    const normalized = normalizeSurfaceDefinition({
      id: "surface-definition-control-test",
      modes: ["page"],
      title: "Controlled surface",
      description: "Surface control fixture",
      documentTree: { projectChildren },
      control,
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: "surface-definition-control-test" },
      }),
    });

    expect(normalized.control).toEqual(control);
    expect(normalized.control).not.toBe(control);
    expect(Object.isFrozen(normalized.control)).toBe(true);
    expect(Object.isFrozen(normalized.control?.owner?.states?.[0]?.valueType)).toBe(true);
    expect(Object.isFrozen(normalized.control?.semanticChildren?.["region"]?.commands)).toBe(true);
    expect(
      Object.isFrozen(normalized.control?.semanticChildren?.["region"]?.commands?.[0]?.input),
    ).toBe(true);
    expect(projectChildren).not.toHaveBeenCalled();
  });

  it("rejects incompatible numeric Control Definition steps", () => {
    const definitionId = "surface-definition-invalid-control-test";

    expect(() =>
      normalizeSurfaceDefinition({
        id: definitionId,
        modes: ["page"],
        title: "Invalid controlled surface",
        description: "Invalid surface control fixture",
        control: {
          owner: {
            states: [
              {
                key: "progress",
                label: "Progress",
                valueType: { kind: "number", min: 0, max: 1, unitLabel: "%", step: 0.3 },
              },
            ],
          },
        },
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
        }),
      }),
    ).toThrow("number step must divide the declared range");
  });

  it("preserves an immutable assessment target capability without executing its callbacks", () => {
    const projectTargets = vi.fn(() => []);
    const projectLearnerSurface = vi.fn((surface: JSONContent) => surface);
    const assessmentTargets = { projectTargets, projectLearnerSurface };

    const registry = createSurfaceVariantRegistry([
      {
        id: "surface-definition-assessment-capability-test",
        modes: ["page"],
        defaultForModes: ["page"],
        title: "Assessment surface",
        description: "Surface assessment capability fixture",
        assessmentTargets,
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: "surface-definition-assessment-capability-test" },
        }),
      },
    ]);
    const registered = registry.get("surface-definition-assessment-capability-test");

    expect(registered?.assessmentTargets).not.toBe(assessmentTargets);
    expect(registered?.assessmentTargets?.projectTargets).toBe(projectTargets);
    expect(registered?.assessmentTargets?.projectLearnerSurface).toBe(projectLearnerSurface);
    expect(Object.isFrozen(registered?.assessmentTargets)).toBe(true);
    expect(projectTargets).not.toHaveBeenCalled();
    expect(projectLearnerSurface).not.toHaveBeenCalled();
  });

  it("rejects malformed assessment target capabilities as broken definition invariants", () => {
    const definitionId = "surface-definition-invalid-assessment-capability-test";

    expect(() =>
      normalizeSurfaceDefinition({
        id: definitionId,
        modes: ["page"],
        title: "Invalid assessment surface",
        description: "Surface with an invalid assessment target capability.",
        // @ts-expect-error Runtime normalization must reject untyped inputs too.
        assessmentTargets: { projectTargets: "not-a-function" },
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
        }),
      }),
    ).toThrow(`Surface definition "${definitionId}" has an invalid assessment target capability.`);
  });

  it("uses fixed signatures as the only constrained slideshow structure policy", () => {
    for (const definition of builtInSurfaceVariantRegistry.forMode("slideshow")) {
      expect(definition.structurePolicy?.fixedChildren).toBeDefined();
      expect(Object.keys(definition.structurePolicy ?? {}).sort()).toEqual([
        "allowRootInsertion",
        "fixedChildren",
      ]);
    }
  });

  it("declares middle-default finite stacks on exactly the capable surface variants", () => {
    expect(
      builtInSurfaceVariantRegistry.definitions
        .filter((definition) => definition.alignment?.verticalContentPosition !== undefined)
        .map((definition) => [definition.id, definition.alignment?.verticalContentPosition]),
    ).toEqual([
      ["slide-cover", { behavior: "finite-direct-stack", default: "middle" }],
      ["slide-image-cover", { behavior: "finite-direct-stack", default: "middle" }],
      ["slide-image-band", { behavior: "finite-direct-stack", default: "middle" }],
    ]);
  });

  it("creates valid page-default surface content", () => {
    const surface = pageDefaultSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: { id: TEST_SURFACE_ID, variant: "page-default" },
      content: [{ type: "paragraph" }],
    });
    expect(pageDefaultSurfaceDefinition.modes).toEqual(["page"]);
    expect(Object.hasOwn(pageDefaultSurfaceDefinition, "structurePolicy")).toBe(false);
    expect(Object.hasOwn(pageDefaultSurfaceDefinition, "catalogue")).toBe(false);
    expect(Object.hasOwn(pageDefaultSurfaceDefinition, "templatePreview")).toBe(false);
    expectValidSurface(surface);
  });

  it("creates valid slide-cover surface content", () => {
    const surface = slideCoverSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: {
        id: TEST_SURFACE_ID,
        variant: "slide-cover",
        settings: {
          header: { enabled: false },
          footer: { enabled: false },
        },
      },
      content: [
        { type: "heading", attrs: { level: 1, textAlign: "left" } },
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
      ],
    });
    expect(slideCoverSurfaceDefinition.modes).toEqual(["slideshow"]);
    expectFixedSurfaceStructure(slideCoverSurfaceDefinition, [
      { type: "heading", attrs: { level: 1 } },
      { type: "slide_cover_subtitle" },
    ]);
    expectValidSurface(surface);
  });

  it("creates valid slide-content surface content", () => {
    const surface = slideContentSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: {
        id: TEST_SURFACE_ID,
        variant: "slide-content",
        settings: {
          header: { enabled: false },
          footer: { enabled: false },
          slideTitle: { enabled: true },
        },
      },
      content: [
        { type: "slide_title" },
        {
          type: "region",
          attrs: { role: "main" },
          content: [
            {
              type: "layer",
              attrs: { id: expect.any(String) },
              content: [{ type: "paragraph", attrs: { id: expect.any(String) } }],
            },
          ],
        },
      ],
    });
    expect(slideContentSurfaceDefinition.modes).toEqual(["slideshow"]);
    expect(slideContentSurfaceDefinition.slideComposition).toEqual({
      id: "content",
      title: "optional-default-on",
      regions: ["main"],
      imageSlots: [],
    });
    expect(slideContentSurfaceDefinition.structurePolicy).toEqual({
      fixedChildren: [{ type: "slide_title" }, { type: "region", attrs: { role: "main" } }],
      allowRootInsertion: false,
    });
    expectValidSurface(surface);
  });

  it("allows broad arrangements inside regions without making regions arrangements", () => {
    const editor = new Editor({
      extensions: [
        DocumentNode,
        StarterKit.configure({
          document: false,
          paragraph: false,
          undoRedo: false,
        }),
        ExtendedParagraph,
        CourseDocumentNode,
        createCourseSectionNode(),
        SurfaceNode,
        ...surfaceAssessmentQuestionSchemaExtensions,
        RegionNode,
        LayerNode,
        TestArrangementNode,
        TestSectionArrangementNode,
      ],
    });

    try {
      expect(editor.schema.nodes.region?.spec.group).toBeUndefined();
      expect(editor.schema.nodes.region?.spec.content).toBe("layer+");
      const arrangement = editor.schema.nodes.testArrangement?.create();
      const sectionArrangement = editor.schema.nodes.testSectionArrangement?.create();
      expect(arrangement).toBeDefined();
      expect(sectionArrangement).toBeDefined();
      if (!arrangement || !sectionArrangement) throw new Error("Expected test arrangements.");
      const layer = editor.schema.nodes.layer?.createChecked({ id: createEmbeddedNodeId() }, [
        arrangement,
      ]);
      if (!layer) throw new Error("Expected Layer node.");
      expect(() => editor.schema.nodes.region?.createChecked(null, [layer])).not.toThrow();
      expect(() =>
        editor.schema.nodes.layer?.createChecked({ id: createEmbeddedNodeId() }, [
          sectionArrangement,
        ]),
      ).toThrow();
    } finally {
      editor.destroy();
    }
  });

  it.each([
    [
      slideTwoColumnsSurfaceDefinition,
      "slide-two-columns",
      20,
      "two-columns",
      ["primary", "secondary"],
      true,
      "equal",
    ],
    [
      slideTwoStackedSurfaceDefinition,
      "slide-two-stacked",
      40,
      "two-stacked",
      ["primary", "secondary"],
      true,
      "equal",
    ],
    [
      slideSideTitleSurfaceDefinition,
      "slide-side-title",
      50,
      "side-title",
      ["main"],
      false,
      undefined,
    ],
  ] as const)(
    "declares %s with its exact reversible two-region contract",
    (definition, id, order, composition, roles, optionalTitle, proportion) => {
      const surface = definition.createSurface({ surfaceId: TEST_SURFACE_ID });
      const settings = requireSurfaceFixtureRecord(surface.attrs?.["settings"]);

      expect(definition.id).toBe(id);
      expect(definition.catalogue).toMatchObject({ section: "content", order });
      expect(definition.slideComposition).toMatchObject({ id: composition, regions: roles });
      expect(definition.structurePolicy.fixedChildren).toEqual([
        { type: "slide_title" },
        ...roles.map((role) => ({ type: "region", attrs: { role } })),
      ]);
      expect(settings).toMatchObject({ orientation: "default" });
      expect(settings["proportion"]).toBe(proportion);
      expect(Object.hasOwn(settings, "slideTitle")).toBe(optionalTitle);
      expect(
        definition.settingsSchema.safeParse({ ...settings, orientation: "sideways" }).success,
      ).toBe(false);
      if (proportion) {
        expect(
          definition.settingsSchema.safeParse({ ...settings, proportion: "quarter" }).success,
        ).toBe(false);
      } else {
        const legacySettings = definition.settingsSchema.parse({
          ...settings,
          proportion: "one-third-two-thirds",
        });
        expect(Object.hasOwn(legacySettings, "proportion")).toBe(false);
      }
    },
  );

  it("declares the background-owned full-bleed image overlay", () => {
    const surface = slideFullBleedImageSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });
    expect(slideFullBleedImageSurfaceDefinition.catalogue).toMatchObject({
      section: "image",
      order: 30,
      preview: { kind: "overlay", placement: "start" },
    });
    expect(slideFullBleedImageSurfaceDefinition.slideComposition).toEqual({
      id: "full-bleed-image",
      title: "optional-default-off",
      regions: [],
      imageSlots: [],
    });
    expect(slideFullBleedImageSurfaceDefinition.structurePolicy.fixedChildren).toEqual([
      { type: "slide_title" },
    ]);
    expect(surface.attrs?.["settings"]).toMatchObject({
      slideTitle: { enabled: false },
    });
    expect(surface.attrs?.["settings"]).not.toHaveProperty("images");
    expectValidSurface(surface);
  });

  it("declares the reversible backdrop panel overlay", () => {
    const surface = slideImageBackdropPanelSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });
    expect(slideImageBackdropPanelSurfaceDefinition.catalogue).toMatchObject({
      section: "image",
      order: 40,
      preview: { kind: "overlay", placement: "end" },
    });
    expect(slideImageBackdropPanelSurfaceDefinition.slideComposition).toMatchObject({
      id: "image-backdrop-panel",
      title: "optional-default-on",
      regions: ["main"],
      imageSlots: [],
    });
    expect(slideImageBackdropPanelSurfaceDefinition.structurePolicy.fixedChildren).toEqual([
      { type: "slide_title" },
      { type: "region", attrs: { role: "main" } },
    ]);
    expect(surface.attrs?.["settings"]).toMatchObject({
      slideTitle: { enabled: true },
      orientation: "default",
      proportion: "one-third-two-thirds",
    });
    expect(surface.attrs?.["settings"]).not.toHaveProperty("images");
    expectValidSurface(surface);
  });

  it.each([
    [slideDiptychSurfaceDefinition, "slide-diptych", 50, ["primary", "secondary"]],
    [slideTriptychSurfaceDefinition, "slide-triptych", 60, ["primary", "secondary", "tertiary"]],
  ] as const)(
    "declares %s with an exact fixed gallery role map",
    (definition, id, order, roles) => {
      const surface = definition.createSurface({ surfaceId: TEST_SURFACE_ID });
      const settings = requireSurfaceFixtureRecord(surface.attrs?.["settings"]);
      expect(definition.catalogue).toMatchObject({ section: "image", order });
      expect(definition.slideComposition).toEqual({
        id: id === "slide-diptych" ? "diptych" : "triptych",
        title: "optional-default-on",
        regions: [],
        imageSlots: roles,
      });
      expect(definition.structurePolicy.fixedChildren).toEqual([{ type: "slide_title" }]);
      expect(settings).toMatchObject({
        slideTitle: { enabled: true },
        images: Object.fromEntries(roles.map((role) => [role, {}])),
      });
      expect(
        definition.settingsSchema.safeParse({
          ...settings,
          images: { ...requireSurfaceFixtureRecord(settings["images"]), extra: {} },
        }).success,
      ).toBe(false);
      expectValidSurface(surface);
    },
  );

  it.each([
    [
      slideThreeColumnsSurfaceDefinition,
      "slide-three-columns",
      30,
      "three-columns",
      ["primary", "secondary", "tertiary"],
      false,
    ],
    [
      slideCentredStageSurfaceDefinition,
      "slide-centred-stage",
      60,
      "centred-stage",
      ["main"],
      false,
    ],
    [
      slideEditorialSurfaceDefinition,
      "slide-editorial",
      70,
      "editorial",
      ["primary", "secondary", "tertiary"],
      true,
    ],
  ] as const)(
    "declares %s with its exact distinctive Content contract",
    (definition, id, order, composition, roles, orientation) => {
      const surface = definition.createSurface({ surfaceId: TEST_SURFACE_ID });
      const settings = requireSurfaceFixtureRecord(surface.attrs?.["settings"]);

      expect(definition.id).toBe(id);
      expect(definition.catalogue).toMatchObject({ section: "content", order });
      expect(definition.slideComposition).toMatchObject({ id: composition, regions: roles });
      expect(definition.structurePolicy.fixedChildren).toEqual([
        { type: "slide_title" },
        ...roles.map((role) => ({ type: "region", attrs: { role } })),
      ]);
      expect(Object.hasOwn(settings, "orientation")).toBe(orientation);
      expect(Object.hasOwn(settings, "proportion")).toBe(false);
    },
  );

  it("declares exactly the seven approved Content compositions without a 2x2 variant", () => {
    const content = builtInSlideshowCatalogue().filter(
      (definition) => definition.catalogue.section === "content",
    );

    expect(content.map((definition) => definition.id)).toEqual([
      "slide-content",
      "slide-two-columns",
      "slide-three-columns",
      "slide-two-stacked",
      "slide-side-title",
      "slide-centred-stage",
      "slide-editorial",
    ]);
    expect(new Set(content.map((definition) => definition.id)).size).toBe(7);
    expect(content.some((definition) => definition.id.includes("2x2"))).toBe(false);
  });

  it.each([
    [
      slideImageContentSplitSurfaceDefinition,
      "slide-image-content-split",
      10,
      "image-content-split",
      "row",
    ],
    [
      slideImageContentStackedSurfaceDefinition,
      "slide-image-content-stacked",
      20,
      "image-content-stacked",
      "column",
    ],
  ] as const)(
    "declares %s with one strict primary image and stable main content",
    (definition, id, order, composition, previewKind) => {
      const surface = definition.createSurface({ surfaceId: TEST_SURFACE_ID });
      const settings = requireSurfaceFixtureRecord(surface.attrs?.["settings"]);

      expect(definition.id).toBe(id);
      expect(definition.catalogue).toMatchObject({
        section: "image",
        order,
        preview: { kind: previewKind },
      });
      expect(definition.slideComposition).toEqual({
        id: composition,
        title: "optional-default-on",
        regions: ["main"],
        imageSlots: ["primary"],
        orientation: { default: "default", options: ["default", "reversed"] },
        proportion: {
          default: "equal",
          options: ["equal", "one-third-two-thirds", "two-thirds-one-third"],
        },
      });
      expect(definition.structurePolicy.fixedChildren).toEqual([
        { type: "slide_title" },
        { type: "region", attrs: { role: "main" } },
      ]);
      expect(settings).toMatchObject({
        slideTitle: { enabled: true },
        orientation: "default",
        proportion: "equal",
        images: { primary: {} },
      });
      expect(
        definition.settingsSchema.safeParse({ ...settings, images: { primary: {}, extra: {} } })
          .success,
      ).toBe(false);
      expectValidSurface(surface);
    },
  );

  it("creates valid slide-image-cover surface content", () => {
    const surface = slideImageCoverSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: {
        id: TEST_SURFACE_ID,
        variant: "slide-image-cover",
        settings: {
          header: { enabled: false },
          footer: { enabled: false },
          image: {},
          imageSide: "right",
        },
      },
      content: [
        { type: "heading", attrs: { level: 1, textAlign: "left" } },
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
      ],
    });
    expect(slideImageCoverSurfaceDefinition.modes).toEqual(["slideshow"]);
    expectFixedSurfaceStructure(slideImageCoverSurfaceDefinition, [
      { type: "heading", attrs: { level: 1 } },
      { type: "slide_cover_subtitle" },
    ]);
    expectValidSurface(surface);
  });

  it("creates valid slide-image-band surface content", () => {
    const surface = slideImageBandSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: {
        id: TEST_SURFACE_ID,
        variant: "slide-image-band",
        settings: {
          header: { enabled: false },
          footer: { enabled: false },
          image: {},
        },
      },
      content: [
        { type: "heading", attrs: { level: 1, textAlign: "left" } },
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
      ],
    });
    expect(slideImageBandSurfaceDefinition.modes).toEqual(["slideshow"]);
    expectFixedSurfaceStructure(slideImageBandSurfaceDefinition, [
      { type: "heading", attrs: { level: 1 } },
      { type: "slide_cover_subtitle" },
    ]);
    expectValidSurface(surface);
  });

  it("creates valid slide-module-cover surface content", () => {
    const surface = slideModuleCoverSurfaceDefinition.createSurface({
      surfaceId: TEST_SURFACE_ID,
    });

    expect(surface).toEqual({
      type: "surface",
      attrs: {
        id: TEST_SURFACE_ID,
        variant: "slide-module-cover",
      },
      content: [
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
        { type: "heading", attrs: { level: 1, textAlign: "left" } },
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
        {
          type: "slide_cover_subtitle",
          content: [{ type: "paragraph", attrs: { textAlign: "left" } }],
        },
      ],
    });
    expect(slideModuleCoverSurfaceDefinition.modes).toEqual(["slideshow"]);
    expectFixedSurfaceStructure(slideModuleCoverSurfaceDefinition, [
      { type: "slide_cover_subtitle" },
      { type: "heading", attrs: { level: 1 } },
      { type: "slide_cover_subtitle" },
      { type: "slide_cover_subtitle" },
    ]);
    expectValidSurface(surface);
  });

  it("rejects a mismatched fixed structure during explicit factory validation", () => {
    const definitionId = "surface-definition-fixed-mismatch-test";

    const registry = createSurfaceVariantRegistry([
      {
        id: definitionId,
        modes: ["page"],
        defaultForModes: ["page"],
        title: "Mismatched fixed surface",
        description: "Test definition whose factory disagrees with its signature.",
        structurePolicy: {
          fixedChildren: [{ type: "heading", attrs: { level: 1 } }],
        },
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
          content: [{ type: "paragraph" }],
        }),
      },
    ]);

    expect(() => validateSurfaceVariantFactories(registry)).toThrow(
      `Surface definition "${definitionId}" createSurface result does not match its declared fixedChildren signature.`,
    );
  });

  const assessmentSlideIds = [
    "slide-categorise-question",
    "slide-sequencing-question",
    "slide-matching-question",
    "slide-image-hotspot-question",
    "slide-multiple-choice-question",
    "slide-multiselect-question",
    "slide-dropdown-question",
    "slide-drag-drop-question",
    "slide-fill-blanks-question",
    "slide-quiz",
  ];

  it("resolves definitions by id", () => {
    for (const definition of builtInSurfaceVariantDefinitions) {
      const registered = builtInSurfaceVariantRegistry.get(definition.id);
      if (assessmentSlideIds.includes(definition.id)) {
        expect(definition.assessmentTargets).toBeDefined();
        expect(definition.documentTree).toBeDefined();
        expect(registered).toMatchObject({
          ...definition,
          documentTree: {
            ...definition.documentTree,
            presentation: { actionIds: [] },
          },
        });
      } else {
        expect(registered).toMatchObject(definition);
      }
    }
    expect(builtInSurfaceVariantRegistry.get("missing")).toBeUndefined();
  });

  it("resolves surface definitions by course mode", () => {
    expect(
      builtInSurfaceVariantRegistry.forMode("page").map((definition) => definition.id),
    ).toEqual(["page-default", "page-activity"]);
    expect(
      builtInSurfaceVariantRegistry.forMode("slideshow").map((definition) => definition.id),
    ).toEqual([
      "slide-cover",
      "slide-content",
      "slide-two-columns",
      "slide-two-stacked",
      "slide-side-title",
      "slide-three-columns",
      "slide-centred-stage",
      "slide-editorial",
      "slide-image-content-split",
      "slide-image-content-stacked",
      "slide-full-bleed-image",
      "slide-image-backdrop-panel",
      "slide-diptych",
      "slide-triptych",
      "slide-image-cover",
      "slide-image-band",
      "slide-module-cover",
      ...assessmentSlideIds,
    ]);
  });

  it("catalogues the existing slideshow definitions in canonical groups and order", () => {
    const catalogue = builtInSlideshowCatalogue();

    expect(
      catalogue.map((definition) => ({
        id: definition.id,
        title: definition.title,
        section: definition.catalogue.section,
        order: definition.catalogue.order,
      })),
    ).toEqual([
      { id: "slide-cover", title: "Cover", section: "title", order: 10 },
      { id: "slide-module-cover", title: "Module cover", section: "title", order: 20 },
      { id: "slide-image-cover", title: "Image cover", section: "title", order: 30 },
      { id: "slide-image-band", title: "Image band", section: "title", order: 40 },
      { id: "slide-content", title: "Content", section: "content", order: 10 },
      { id: "slide-two-columns", title: "Two columns", section: "content", order: 20 },
      { id: "slide-three-columns", title: "Three columns", section: "content", order: 30 },
      { id: "slide-two-stacked", title: "Two stacked", section: "content", order: 40 },
      { id: "slide-side-title", title: "Side title", section: "content", order: 50 },
      { id: "slide-centred-stage", title: "Centred stage", section: "content", order: 60 },
      { id: "slide-editorial", title: "Editorial", section: "content", order: 70 },
      {
        id: "slide-image-content-split",
        title: "Image + content split",
        section: "image",
        order: 10,
      },
      {
        id: "slide-image-content-stacked",
        title: "Image + content stacked",
        section: "image",
        order: 20,
      },
      { id: "slide-full-bleed-image", title: "Full-bleed image", section: "image", order: 30 },
      {
        id: "slide-image-backdrop-panel",
        title: "Image backdrop + inset panel",
        section: "image",
        order: 40,
      },
      { id: "slide-diptych", title: "Diptych", section: "image", order: 50 },
      { id: "slide-triptych", title: "Triptych", section: "image", order: 60 },
      {
        id: "slide-categorise-question",
        title: "Categorise Question",
        section: "assessment",
        order: 10,
      },
      {
        id: "slide-sequencing-question",
        title: "Sequencing Question",
        section: "assessment",
        order: 20,
      },
      {
        id: "slide-matching-question",
        title: "Matching Question",
        section: "assessment",
        order: 30,
      },
      {
        id: "slide-image-hotspot-question",
        title: "Image Hotspot Question",
        section: "assessment",
        order: 40,
      },
      {
        id: "slide-multiple-choice-question",
        title: "Multiple Choice Question",
        section: "assessment",
        order: 50,
      },
      {
        id: "slide-multiselect-question",
        title: "Multi-select Question",
        section: "assessment",
        order: 60,
      },
      {
        id: "slide-dropdown-question",
        title: "Dropdown Question",
        section: "assessment",
        order: 70,
      },
      {
        id: "slide-drag-drop-question",
        title: "Drag and Drop Question",
        section: "assessment",
        order: 75,
      },
      {
        id: "slide-fill-blanks-question",
        title: "Fill in the Blanks",
        section: "assessment",
        order: 80,
      },
      { id: "slide-quiz", title: "Quiz", section: "assessment", order: 90 },
    ]);
    expect(
      catalogue
        .filter(({ catalogue: entry }) => entry.section === "image")
        .map((definition) => definition.id),
    ).toEqual([
      "slide-image-content-split",
      "slide-image-content-stacked",
      "slide-full-bleed-image",
      "slide-image-backdrop-panel",
      "slide-diptych",
      "slide-triptych",
    ]);
  });

  it("describes the canonical existing compositions with abstract previews", () => {
    expect(
      builtInSlideshowCatalogue().map((definition) => ({
        id: definition.id,
        preview: definition.catalogue.preview,
      })),
    ).toEqual([
      {
        id: "slide-cover",
        preview: {
          kind: "column",
          gap: "small",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "label", emphasis: "quiet" },
          ],
        },
      },
      {
        id: "slide-module-cover",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "label", emphasis: "quiet" },
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "label" },
                { kind: "slot", role: "label", emphasis: "quiet" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-image-cover",
        preview: {
          kind: "row",
          gap: "medium",
          proportions: [2, 1],
          children: [
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "label", emphasis: "quiet" },
              ],
            },
            { kind: "slot", role: "image" },
          ],
        },
      },
      {
        id: "slide-image-band",
        preview: {
          kind: "column",
          gap: "medium",
          proportions: [1, 1],
          children: [
            { kind: "slot", role: "image" },
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "label", emphasis: "quiet" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-content",
        preview: {
          kind: "column",
          gap: "medium",
          proportions: [1, 3],
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "content" },
          ],
        },
      },
      {
        id: "slide-two-columns",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "medium",
              proportions: [1, 1],
              children: [
                { kind: "slot", role: "content" },
                { kind: "slot", role: "content" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-three-columns",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "medium",
              proportions: [1, 1, 1],
              children: [
                { kind: "slot", role: "content" },
                { kind: "slot", role: "content" },
                { kind: "slot", role: "content" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-two-stacked",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "content" },
            { kind: "slot", role: "content" },
          ],
        },
      },
      {
        id: "slide-side-title",
        preview: {
          kind: "row",
          gap: "medium",
          proportions: [1, 4],
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "content" },
          ],
        },
      },
      {
        id: "slide-centred-stage",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "content", emphasis: "quiet" },
          ],
        },
      },
      {
        id: "slide-editorial",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "medium",
              proportions: [2, 1],
              children: [
                { kind: "slot", role: "content" },
                {
                  kind: "column",
                  gap: "medium",
                  children: [
                    { kind: "slot", role: "content" },
                    { kind: "slot", role: "content" },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        id: "slide-image-content-split",
        preview: {
          kind: "row",
          gap: "medium",
          proportions: [1, 1],
          children: [
            { kind: "slot", role: "image" },
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "content" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-image-content-stacked",
        preview: {
          kind: "column",
          gap: "medium",
          proportions: [1, 1],
          children: [
            { kind: "slot", role: "image" },
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "content" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-full-bleed-image",
        preview: {
          kind: "overlay",
          base: { kind: "slot", role: "image" },
          overlay: { kind: "slot", role: "title", emphasis: "strong" },
          placement: "start",
        },
      },
      {
        id: "slide-image-backdrop-panel",
        preview: {
          kind: "overlay",
          base: { kind: "slot", role: "image" },
          overlay: {
            kind: "column",
            gap: "small",
            children: [
              { kind: "slot", role: "title", emphasis: "strong" },
              { kind: "slot", role: "panel" },
            ],
          },
          placement: "end",
        },
      },
      {
        id: "slide-diptych",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "medium",
              proportions: [1, 1],
              children: [
                { kind: "slot", role: "image" },
                { kind: "slot", role: "image" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-triptych",
        preview: {
          kind: "column",
          gap: "medium",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "medium",
              proportions: [1, 1, 1],
              children: [
                { kind: "slot", role: "image" },
                { kind: "slot", role: "image" },
                { kind: "slot", role: "image" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-categorise-question",
        preview: {
          kind: "column",
          gap: "small",
          proportions: [1, 2],
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            {
              kind: "row",
              gap: "small",
              children: [
                { kind: "slot", role: "panel" },
                { kind: "slot", role: "panel" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-sequencing-question",
        preview: {
          kind: "column",
          gap: "small",
          children: [
            { kind: "slot", role: "title", emphasis: "strong" },
            { kind: "slot", role: "panel" },
            { kind: "slot", role: "panel" },
            { kind: "slot", role: "panel" },
          ],
        },
      },
      {
        id: "slide-matching-question",
        preview: {
          kind: "row",
          gap: "small",
          children: [
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "title", emphasis: "strong" },
                { kind: "slot", role: "panel" },
                { kind: "slot", role: "panel" },
              ],
            },
            {
              kind: "column",
              gap: "small",
              children: [
                { kind: "slot", role: "panel" },
                { kind: "slot", role: "panel" },
              ],
            },
          ],
        },
      },
      {
        id: "slide-image-hotspot-question",
        preview: {
          kind: "overlay",
          placement: "centre",
          base: { kind: "slot", role: "image" },
          overlay: { kind: "slot", role: "panel" },
        },
      },
      {
        id: "slide-multiple-choice-question",
        preview: {
          kind: "column",
          children: [
            { kind: "slot", role: "title" },
            { kind: "slot", role: "content" },
          ],
          proportions: [1, 3],
        },
      },
      {
        id: "slide-multiselect-question",
        preview: {
          kind: "column",
          children: [
            { kind: "slot", role: "title" },
            { kind: "slot", role: "content" },
          ],
          proportions: [1, 3],
        },
      },
      {
        id: "slide-dropdown-question",
        preview: {
          kind: "column",
          children: [
            { kind: "slot", role: "title" },
            { kind: "slot", role: "content" },
          ],
          proportions: [1, 3],
        },
      },
      {
        id: "slide-drag-drop-question",
        preview: {
          kind: "row",
          proportions: [2, 1],
          gap: "small",
          children: [
            { kind: "slot", role: "image" },
            { kind: "slot", role: "panel" },
          ],
        },
      },
      {
        id: "slide-fill-blanks-question",
        preview: {
          kind: "column",
          children: [
            { kind: "slot", role: "title" },
            { kind: "slot", role: "content" },
          ],
          proportions: [1, 3],
        },
      },
      {
        id: "slide-quiz",
        preview: {
          kind: "column",
          children: [
            { kind: "slot", role: "title" },
            { kind: "slot", role: "content" },
            { kind: "slot", role: "content" },
          ],
          proportions: [1, 3, 1],
        },
      },
    ]);
  });

  it("sorts catalogue definitions by fixed section order and explicit entry order", () => {
    const definitions = [
      createCatalogueTestSurface({
        id: "surface-catalogue-image-30-test",
        section: "image",
        order: 1030,
      }),
      createCatalogueTestSurface({
        id: "surface-catalogue-assessment-10-test",
        section: "assessment",
        order: 1010,
      }),
      createCatalogueTestSurface({
        id: "surface-catalogue-content-20-test",
        section: "content",
        order: 1020,
      }),
      {
        ...createCatalogueTestSurface({
          id: "surface-catalogue-title-10-test",
          section: "title",
          order: 1010,
        }),
        defaultForModes: ["branching"] as const,
      },
      createCatalogueTestSurface({
        id: "surface-catalogue-content-10-test",
        section: "content",
        order: 1010,
      }),
    ];
    const registry = createSurfaceVariantRegistry(definitions);

    expect(
      registry
        .forMode("branching")
        .filter(
          (definition): definition is RegisteredSurfaceVariantCatalogueDefinition =>
            definition.catalogue !== undefined,
        )
        .slice()
        .sort(compareSurfaceCatalogueDefinitions)
        .map((definition) => definition.id),
    ).toEqual([
      "surface-catalogue-title-10-test",
      "surface-catalogue-content-10-test",
      "surface-catalogue-content-20-test",
      "surface-catalogue-image-30-test",
      "surface-catalogue-assessment-10-test",
    ]);
  });

  it("omits definitions without catalogue metadata", () => {
    expect(
      builtInSurfaceVariantRegistry
        .forMode("page")
        .filter((definition) => definition.catalogue !== undefined),
    ).toEqual([]);
  });

  it("rejects duplicate catalogue section and order positions", () => {
    const first = {
      ...createCatalogueTestSurface({
        id: "surface-catalogue-duplicate-first-test",
        section: "content",
        order: 910,
      }),
      defaultForModes: ["branching"] as const,
    };
    const second = createCatalogueTestSurface({
      id: "surface-catalogue-duplicate-second-test",
      section: "content",
      order: 910,
    });

    expect(() => createSurfaceVariantRegistry([first, second])).toThrow(
      'Surface catalogue position "content:910" is already registered by "surface-catalogue-duplicate-first-test".',
    );
  });

  it("rejects catalogue metadata without a preview", () => {
    const definitionId = "surface-catalogue-missing-preview-test";

    expect(() =>
      normalizeSurfaceDefinition({
        id: definitionId,
        modes: ["branching"],
        title: "Missing preview",
        description: "Catalogue test surface without a preview.",
        // @ts-expect-error Runtime normalization must reject untyped inputs too.
        catalogue: { section: "content", order: 920 },
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
          content: [{ type: "paragraph" }],
        }),
      }),
    ).toThrow(`Surface definition "${definitionId}" has an invalid catalogue preview.`);
  });

  it.each([
    {
      name: "unknown slot role",
      order: 930,
      preview: { kind: "slot", role: "video" },
    },
    {
      name: "unknown container kind",
      order: 931,
      preview: { kind: "stack", children: [] },
    },
    {
      name: "extra container property",
      order: 932,
      preview: { kind: "row", children: [], align: "centre" },
    },
    {
      name: "empty row",
      order: 933,
      preview: { kind: "row", children: [] },
    },
    {
      name: "mismatched proportions",
      order: 934,
      preview: {
        kind: "column",
        children: [{ kind: "slot", role: "content" }],
        proportions: [],
      },
    },
    {
      name: "zero proportion",
      order: 935,
      preview: {
        kind: "row",
        children: [{ kind: "slot", role: "content" }],
        proportions: [0],
      },
    },
    {
      name: "negative proportion",
      order: 936,
      preview: {
        kind: "row",
        children: [{ kind: "slot", role: "content" }],
        proportions: [-1],
      },
    },
  ])("rejects invalid catalogue preview node: $name", ({ order, preview }) => {
    const definitionId = `surface-catalogue-invalid-preview-${order}-test`;

    expect(() =>
      normalizeSurfaceDefinition({
        id: definitionId,
        modes: ["branching"],
        title: "Invalid preview",
        description: "Catalogue test surface with an invalid preview node.",
        // @ts-expect-error Runtime normalization must reject untyped inputs too.
        catalogue: { section: "image", order, preview },
        createSurface: ({ surfaceId }) => ({
          type: "surface",
          attrs: { id: surfaceId, variant: definitionId },
          content: [{ type: "paragraph" }],
        }),
      }),
    ).toThrow(`Surface definition "${definitionId}" has an invalid catalogue preview.`);
  });

  it("creates default surfaces for page and slideshow modes", () => {
    expect(
      builtInSurfaceVariantRegistry.createDefault({ mode: "page", surfaceId: TEST_SURFACE_ID }),
    ).toEqual(pageDefaultSurfaceDefinition.createSurface({ surfaceId: TEST_SURFACE_ID }));
    expect(
      builtInSurfaceVariantRegistry.createDefault({
        mode: "slideshow",
        surfaceId: TEST_SURFACE_ID,
      }),
    ).toEqual(slideCoverSurfaceDefinition.createSurface({ surfaceId: TEST_SURFACE_ID }));
  });

  it("rejects modes without a built-in default surface", () => {
    expect(() =>
      builtInSurfaceVariantRegistry.createDefault({
        mode: "branching",
        surfaceId: TEST_SURFACE_ID,
      }),
    ).toThrow('No default surface definition registered for course mode "branching".');
  });
});
