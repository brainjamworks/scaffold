// @vitest-environment happy-dom

import type { EmbeddedNodeId, PresentationConfigurationV1 } from "@scaffold/contracts";
import { Editor, Node, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import {
  getControlBindingRegistryForEditor,
  getControlCapabilityCatalogueForEditor,
} from "@/document/control-binding";
import { COURSE_BLOCK_CONTENT } from "@/document/model/content-model/content-groups";
import type {
  DocumentTreeBlockDefinition,
  DocumentTreeDefinitionLookup,
  DocumentTreeLayoutDefinition,
  DocumentTreeSurfaceDefinition,
} from "@/document/model/document-tree";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { defineLayout } from "@/editor/arrangements/layout/model/layout-definition";
import { createLayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import { tabsLayoutDefinition } from "@/editor/arrangements/layout/tabs/tabs-definition";
import { RichFeedbackRuntimePopover } from "@/editor/assessment/shared/chrome/RichFeedbackRuntimePopover";
import { defineBlock } from "@/editor/blocks/block-definition";
import { createBlockRegistry } from "@/editor/blocks/block-registry";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "@/editor/blocks/figure-composition/annotated-figure/content";
import { annotatedFigureDocumentTree } from "@/editor/blocks/figure-composition/annotated-figure/annotated-figure-document-tree";
import {
  emptyGalleryData,
  emptyGalleryItemData,
  GALLERY_ITEM_NODE,
  GALLERY_NODE,
} from "@/editor/blocks/figure-composition/gallery/content";
import { galleryDocumentTree } from "@/editor/blocks/figure-composition/gallery/gallery-document-tree";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import { tableBlockDefinition } from "@/editor/blocks/structured-content/table/table-definition";
import {
  createTablePresentationTargetDecorations,
  TableRuntimeExtension,
} from "@/editor/blocks/structured-content/table/table-runtime-extension";
import {
  BlockRuntimeFrame,
  blockDefinitionSupportsVisualPresentationTargets,
} from "@/editor/frame/runtime/BlockRuntimeFrame";
import { createBlockRuntimeNodeView } from "@/editor/frame/runtime/create-block-runtime-node-view";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { builtInSurfaceVariantDefinitions } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createSurfaceVariantRegistry } from "@/editor/surfaces/model/surface-variant-registry";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { slideTwoColumnsSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-two-columns";
import { SurfaceRuntimeFrame } from "@/editor/surfaces/runtime/views/SurfaceRuntimeFrame";
import { builtInSurfaceRuntimeViewBindings } from "@/editor/surfaces/runtime/surface-runtime-views";
import { createSurfaceRuntimeViewMap } from "@/editor/surfaces/runtime/surface-runtime-view-registry";
import type { SurfaceRuntimeViewProps } from "@/editor/surfaces/shared/surface-view-props";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createLazyRuntimeBlockNodeView } from "@/runtime/foundation/node-views/lazy-runtime-block-node-view";
import { getRuntimeSemanticDocumentSourceForEditor } from "@/runtime/foundation/runtime-semantic-document";
import { SurfaceSettingsSchema } from "@/schemas/course-document";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE } from "./presentation-visual-target-attributes";
import {
  isRuntimeSurfaceVisualPresentationEligible,
  layoutDefinitionSupportsVisualPresentationTargets,
  layoutSectionDefinitionSupportsVisualPresentationTargets,
  surfaceDefinitionSupportsVisualPresentationTargets,
} from "./runtime-visual-target-eligibility";
import { createVisualTargetResolver } from "./visual-target-resolver";

const baseApplication = createScaffoldApplication();

afterEach(() => {
  cleanup();
});

describe("runtime visual presentation target eligibility", () => {
  it("fails closed for missing definitions, empty actionIds, disabledReason, and assessment types", () => {
    expect(blockDefinitionSupportsVisualPresentationTargets(undefined)).toBe(false);
    expect(surfaceDefinitionSupportsVisualPresentationTargets(undefined)).toBe(false);
    expect(layoutDefinitionSupportsVisualPresentationTargets(undefined)).toBe(false);
    expect(layoutSectionDefinitionSupportsVisualPresentationTargets(undefined)).toBe(false);

    const eligibleBlock = defineBlock({
      nodeType: "test_eligible_block",
      title: "Eligible block",
    });
    const emptyActionBlock = defineBlock({
      nodeType: "test_empty_action_block",
      title: "Empty action block",
      documentTree: { presentation: { actionIds: [] } },
    });
    const disabledBlock = defineBlock({
      nodeType: "test_disabled_block",
      title: "Disabled block",
      documentTree: { presentation: { actionIds: ["reveal"], disabledReason: "Locked" } },
    });
    expect(blockDefinitionSupportsVisualPresentationTargets(eligibleBlock)).toBe(true);
    expect(blockDefinitionSupportsVisualPresentationTargets(emptyActionBlock)).toBe(false);
    expect(blockDefinitionSupportsVisualPresentationTargets(disabledBlock)).toBe(false);

    const disabledLayout = defineLayout({
      id: "test-disabled-layout",
      title: "Disabled layout",
      description: "Test disabled layout",
      icon: tabsLayoutDefinition.icon,
      createContent: () => ({ type: "layout", attrs: { variant: "test-disabled-layout" } }),
      documentTree: { presentation: { actionIds: ["reveal"], disabledReason: "Locked" } },
      section: {
        label: "Disabled section",
        addLabel: "Add section",
        create: () => ({ type: "section" }),
        documentTree: { presentation: { actionIds: [] } },
      },
    });
    expect(layoutDefinitionSupportsVisualPresentationTargets(disabledLayout)).toBe(false);
    expect(layoutSectionDefinitionSupportsVisualPresentationTargets(disabledLayout)).toBe(false);
  });

  it("enforces traversal-closing parents, registry overrides, empty actionIds, disabledReason, and missing definitions across table, layout, section, block, lazy fallback, surface, and rich text", async () => {
    const opaqueContainerType = "test_opaque_container";
    const eagerOverrideType = "test_eager_override";
    const lazyEligibleType = "test_lazy_eligible";
    const lazyDisabledType = "test_lazy_disabled";
    const lazyMissingType = "test_lazy_missing";

    const opaqueContainerDef = defineBlock({
      nodeType: opaqueContainerType,
      title: "Opaque container",
    });
    const eagerOverrideClosedDef = defineBlock({
      nodeType: eagerOverrideType,
      title: "Eager override",
    });
    const lazyEligibleDef = defineBlock({
      nodeType: lazyEligibleType,
      title: "Lazy eligible",
    });
    const lazyDisabledDef = defineBlock({
      nodeType: lazyDisabledType,
      title: "Lazy disabled",
      documentTree: { presentation: { actionIds: ["reveal"], disabledReason: "Locked" } },
    });

    let resolveEligibleLazy!: () => void;
    let resolveDisabledLazy!: () => void;
    let resolveMissingLazy!: () => void;

    const OpaqueContainerNode = Node.create({
      name: opaqueContainerType,
      group: `block ${COURSE_BLOCK_CONTENT}`,
      content: "block+",
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: `div[data-node="${opaqueContainerType}"]` }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": opaqueContainerType },
        0,
      ],
      addNodeView: () =>
        createBlockRuntimeNodeView({
          definition: opaqueContainerDef,
          view: {
            component: () => (
              <div data-testid="opaque-container-body">
                <NodeViewContent />
              </div>
            ),
          },
        }),
    });

    const EagerOverrideNode = Node.create({
      name: eagerOverrideType,
      group: `block ${COURSE_BLOCK_CONTENT}`,
      atom: true,
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: `div[data-node="${eagerOverrideType}"]` }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": eagerOverrideType },
      ],
      addNodeView: () =>
        createBlockRuntimeNodeView({
          definition: eagerOverrideClosedDef,
          view: { component: () => <div>Eager override view</div> },
        }),
    });

    const createControlledLazyNode = (
      nodeType: string,
      definition: ReturnType<typeof defineBlock> | undefined,
      gate: Promise<void>,
    ) =>
      Node.create({
        name: nodeType,
        group: `block ${COURSE_BLOCK_CONTENT}`,
        atom: true,
        addAttributes: () => ({ id: { default: null } }),
        parseHTML: () => [{ tag: `div[data-node="${nodeType}"]` }],
        renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-node": nodeType }],
        addNodeView: () =>
          createLazyRuntimeBlockNodeView({
            ...(definition ? { definition } : {}),
            nodeType,
            fallback: () => <div data-lazy-fallback={nodeType}>Loading {nodeType}</div>,
            loadView: async () => {
              await gate;
              return {
                default: () => <div data-lazy-loaded={nodeType}>Loaded {nodeType}</div>,
              };
            },
          }),
      });

    const LazyEligibleNode = createControlledLazyNode(
      lazyEligibleType,
      lazyEligibleDef,
      new Promise<void>((resolve) => {
        resolveEligibleLazy = resolve;
      }),
    );
    const LazyDisabledNode = createControlledLazyNode(
      lazyDisabledType,
      lazyDisabledDef,
      new Promise<void>((resolve) => {
        resolveDisabledLazy = resolve;
      }),
    );
    const LazyMissingNode = createControlledLazyNode(
      lazyMissingType,
      undefined,
      new Promise<void>((resolve) => {
        resolveMissingLazy = resolve;
      }),
    );

    const customDisabledLayout = defineLayout({
      id: "custom-layout-disabled",
      title: "Custom layout disabled",
      description: "Custom layout with empty visual actions",
      icon: tabsLayoutDefinition.icon,
      documentTree: { presentation: { actionIds: [] } },
      section: {
        label: "Eligible section",
        addLabel: "Add section",
        create: () => ({ type: "section" }),
        compositionSlot: { kind: "direct" },
      },
      createContent: () => ({
        type: "layout",
        attrs: { variant: "custom-layout-disabled" },
      }),
    });
    const customDisabledSectionsLayout = defineLayout({
      id: "custom-sections-disabled",
      title: "Custom sections disabled",
      description: "Custom layout with disabled section visual actions",
      icon: tabsLayoutDefinition.icon,
      section: {
        label: "Disabled section",
        addLabel: "Add section",
        create: () => ({ type: "section" }),
        compositionSlot: { kind: "direct" },
        documentTree: {
          presentation: { actionIds: ["reveal"], disabledReason: "Sections locked" },
        },
      },
      createContent: () => ({
        type: "layout",
        attrs: { variant: "custom-sections-disabled" },
      }),
    });

    const customDisabledSurfaceDef = {
      id: "custom-disabled-surface",
      modes: ["slideshow"] as const,
      title: "Custom disabled surface",
      description: "Surface with disabledReason",
      settingsSchema: SurfaceSettingsSchema,
      documentTree: {
        presentation: { actionIds: ["reveal"] as const, disabledReason: "Surface locked" },
      },
      createSurface: ({ surfaceId }: { surfaceId: EmbeddedNodeId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: "custom-disabled-surface", settings: {} },
        content: [
          {
            type: "region",
            attrs: { role: "main" },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
        ],
      }),
    };
    const customMissingLookupSurfaceDef = {
      id: "custom-missing-lookup-surface",
      modes: ["slideshow"] as const,
      title: "Custom missing lookup surface",
      description: "Surface present in view registry but absent from documentTree lookup",
      settingsSchema: SurfaceSettingsSchema,
      createSurface: ({ surfaceId }: { surfaceId: EmbeddedNodeId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: "custom-missing-lookup-surface", settings: {} },
        content: [
          {
            type: "region",
            attrs: { role: "main" },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
        ],
      }),
    };

    const customBlockDefs = [
      ...baseApplication.capabilities.blocks.registry.definitions,
      opaqueContainerDef,
      eagerOverrideClosedDef,
      lazyEligibleDef,
      lazyDisabledDef,
    ];
    const customLayoutDefs = [
      ...baseApplication.capabilities.layouts.registry.definitions,
      customDisabledLayout,
      customDisabledSectionsLayout,
    ];
    const customSurfaceDefs = [
      ...builtInSurfaceVariantDefinitions,
      customDisabledSurfaceDef,
      customMissingLookupSurfaceDef,
    ];

    const customSurfaceRegistry = createSurfaceVariantRegistry(customSurfaceDefs);
    const CustomSurfaceView = (props: SurfaceRuntimeViewProps) => (
      <SurfaceRuntimeFrame {...props} />
    );
    const customSurfaceViews = createSurfaceRuntimeViewMap({
      registry: customSurfaceRegistry,
      bindings: [
        ...builtInSurfaceRuntimeViewBindings,
        { variantId: "custom-disabled-surface", component: CustomSurfaceView },
        { variantId: "custom-missing-lookup-surface", component: CustomSurfaceView },
      ],
    });

    const baseLookup = baseApplication.runtime.documentTree;
    const overriddenBlockLookup = (nodeType: string): DocumentTreeBlockDefinition | undefined => {
      if (nodeType === opaqueContainerType) {
        return { nodeType, title: opaqueContainerDef.title, isAssessment: false };
      }
      if (nodeType === eagerOverrideType) {
        return {
          nodeType,
          title: eagerOverrideClosedDef.title,
          isAssessment: false,
          documentTree: {
            presentation: { actionIds: ["reveal"], disabledReason: "Registry override disabled" },
          },
        };
      }
      if (nodeType === lazyEligibleType) {
        return { nodeType, title: lazyEligibleDef.title, isAssessment: false };
      }
      if (nodeType === lazyDisabledType) {
        return {
          nodeType,
          title: lazyDisabledDef.title,
          isAssessment: false,
          ...(lazyDisabledDef.documentTree ? { documentTree: lazyDisabledDef.documentTree } : {}),
        };
      }
      if (nodeType === lazyMissingType) return undefined;
      return baseLookup.blocks.get(nodeType);
    };

    const overriddenLayoutLookup = (variant: string): DocumentTreeLayoutDefinition | undefined => {
      if (variant === "tabs") {
        const tabsBase = requirePresent(baseLookup.layouts.get("tabs"));
        return {
          ...tabsBase,
          documentTree: {
            ...tabsBase.documentTree,
            presentation: { actionIds: [] },
          },
        };
      }
      if (variant === "custom-layout-disabled") {
        return {
          id: customDisabledLayout.id,
          title: customDisabledLayout.title,
          ...(customDisabledLayout.documentTree
            ? { documentTree: customDisabledLayout.documentTree }
            : {}),
          section: { label: "Eligible section", compositionSlot: { kind: "direct" } },
        };
      }
      if (variant === "custom-sections-disabled") {
        return {
          id: customDisabledSectionsLayout.id,
          title: customDisabledSectionsLayout.title,
          section: {
            label: "Disabled section",
            compositionSlot: { kind: "direct" },
            ...(customDisabledSectionsLayout.section?.documentTree
              ? { documentTree: customDisabledSectionsLayout.section.documentTree }
              : {}),
          },
        };
      }
      if (variant === "missing-layout-variant") return undefined;
      return baseLookup.layouts.get(variant);
    };

    const overriddenSurfaceLookup = (
      variant: string,
    ): DocumentTreeSurfaceDefinition | undefined => {
      if (variant === "custom-disabled-surface") {
        const registered = requirePresent(customSurfaceRegistry.get(variant));
        return {
          id: registered.id,
          title: registered.title,
          ...(registered.documentTree ? { documentTree: registered.documentTree } : {}),
        };
      }
      if (variant === "custom-missing-lookup-surface") return undefined;
      return baseLookup.surfaces.get(variant);
    };

    const documentTree: DocumentTreeDefinitionLookup = Object.freeze({
      blocks: Object.freeze({ get: overriddenBlockLookup }),
      layouts: Object.freeze({ get: overriddenLayoutLookup }),
      surfaces: Object.freeze({ get: overriddenSurfaceLookup }),
    });

    const composition = {
      ...baseApplication.runtime,
      capabilities: {
        ...baseApplication.capabilities,
        blocks: { registry: createBlockRegistry(customBlockDefs) },
        layouts: { registry: createLayoutRegistry(customLayoutDefs) },
        surfaces: { registry: customSurfaceRegistry },
        documentTree,
      },
      blocks: {
        extensions: [
          ...baseApplication.runtime.blocks.extensions,
          OpaqueContainerNode,
          EagerOverrideNode,
          LazyEligibleNode,
          LazyDisabledNode,
          LazyMissingNode,
        ],
      },
      layouts: baseApplication.runtime.layouts,
      surfaces: { views: customSurfaceViews },
      documentTree,
    };

    const surfaceId = createEmbeddedNodeId();
    const disabledSurfaceId = createEmbeddedNodeId();
    const missingLookupSurfaceId = createEmbeddedNodeId();
    const regionId = createEmbeddedNodeId();
    const activeLayerId = createEmbeddedNodeId();
    const inactiveLayerId = createEmbeddedNodeId();

    const opaqueId = createEmbeddedNodeId();
    const nestedTableId = createEmbeddedNodeId();
    const nestedLayoutId = createEmbeddedNodeId();
    const nestedSectionId = createEmbeddedNodeId();
    const nestedCalloutId = createEmbeddedNodeId();
    const nestedLazyId = createEmbeddedNodeId();
    const nestedParagraphId = createEmbeddedNodeId();

    const topTableId = createEmbeddedNodeId();
    const inactiveTableId = createEmbeddedNodeId();
    const eagerOverriddenId = createEmbeddedNodeId();
    const lazyEligibleId = createEmbeddedNodeId();
    const lazyDisabledId = createEmbeddedNodeId();
    const lazyMissingId = createEmbeddedNodeId();

    const overriddenTabsId = createEmbeddedNodeId();
    const overriddenTabOneId = createEmbeddedNodeId();
    const overriddenTabTwoId = createEmbeddedNodeId();
    const disabledLayoutId = createEmbeddedNodeId();
    const eligibleSectionInDisabledLayoutId = createEmbeddedNodeId();
    const eligibleLayoutId = createEmbeddedNodeId();
    const disabledSectionId = createEmbeddedNodeId();

    const createTableJson = (tableId: EmbeddedNodeId): JSONContent => {
      const node: JSONContent = requirePresent(tableBlockDefinition.insert).content();
      node.attrs = { ...node.attrs, id: tableId };
      return node;
    };

    const mainSurface = slideTwoColumnsSurfaceDefinition.createSurface({ surfaceId });
    const mainRegion = mainSurface.content?.find(
      (node) => node.type === "region" && node.attrs?.["role"] === "primary",
    );
    const secondaryRegion = mainSurface.content?.find(
      (node) => node.type === "region" && node.attrs?.["role"] === "secondary",
    );
    if (!mainRegion || !secondaryRegion) {
      throw new Error("Expected slide-two-columns primary and secondary regions.");
    }
    mainRegion.attrs = { ...mainRegion.attrs, id: regionId };
    mainRegion.content = [
      createLayerWithContent(
        [
          createTableJson(topTableId),
          { type: eagerOverrideType, attrs: { id: eagerOverriddenId } },
          { type: lazyEligibleType, attrs: { id: lazyEligibleId } },
          { type: lazyDisabledType, attrs: { id: lazyDisabledId } },
          { type: lazyMissingType, attrs: { id: lazyMissingId } },
          {
            type: opaqueContainerType,
            attrs: { id: opaqueId },
            content: [
              createTableJson(nestedTableId),
              {
                type: "layout",
                attrs: { id: nestedLayoutId, variant: "custom-sections-disabled" },
                content: [
                  {
                    type: "section",
                    attrs: { id: nestedSectionId },
                    content: [
                      {
                        type: "paragraph",
                        attrs: { id: nestedParagraphId },
                        content: [{ type: "text", text: "Inside opaque container" }],
                      },
                    ],
                  },
                ],
              },
              {
                type: "callout",
                attrs: { id: nestedCalloutId, data: emptyCalloutData() },
                content: [
                  { type: "callout_title", content: [{ type: "paragraph" }] },
                  { type: "callout_prompt", content: [{ type: "paragraph" }] },
                ],
              },
              { type: lazyEligibleType, attrs: { id: nestedLazyId } },
            ],
          },
          {
            type: "layout",
            attrs: { id: disabledLayoutId, variant: "custom-layout-disabled" },
            content: [
              {
                type: "section",
                attrs: { id: eligibleSectionInDisabledLayoutId },
                content: [createLayerWithContent([{ type: "paragraph" }])],
              },
            ],
          },
          {
            type: "layout",
            attrs: { id: eligibleLayoutId, variant: "custom-sections-disabled" },
            content: [
              {
                type: "section",
                attrs: { id: disabledSectionId },
                content: [createLayerWithContent([{ type: "paragraph" }])],
              },
            ],
          },
        ],
        { createId: () => activeLayerId },
      ),
      createLayerWithContent([createTableJson(inactiveTableId)], {
        createId: () => inactiveLayerId,
      }),
    ];
    secondaryRegion.content = [
      createLayerWithContent([
        {
          type: "layout",
          attrs: { id: overriddenTabsId, variant: "tabs", options: { variant: "default" } },
          content: [
            {
              type: "section",
              attrs: { id: overriddenTabOneId, options: { label: "Tab 1" } },
              content: [createLayerWithContent([{ type: "paragraph" }])],
            },
            {
              type: "section",
              attrs: { id: overriddenTabTwoId, options: { label: "Tab 2" } },
              content: [createLayerWithContent([{ type: "paragraph" }])],
            },
          ],
        },
      ]),
    ];

    const disabledSurface = customDisabledSurfaceDef.createSurface({
      surfaceId: disabledSurfaceId,
    });
    const missingLookupSurface = customMissingLookupSurfaceDef.createSurface({
      surfaceId: missingLookupSurfaceId,
    });

    const document = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId,
      initialCourseSectionTitle: "Eligibility matrix",
    });
    const courseDocument = document.content?.[0];
    if (courseDocument?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
    if (!courseSection) throw new Error("Expected Course Section.");
    assignMissingIds(mainSurface);
    assignMissingIds(disabledSurface);
    assignMissingIds(missingLookupSurface);

    const presentation: PresentationConfigurationV1 = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId,
          durationMs: 2_000,
          layerTracks: [{ ownerId: regionId, initialLayerId: activeLayerId, switches: [] }],
          actions: [],
        },
        { surfaceId: disabledSurfaceId, durationMs: 1_000, layerTracks: [], actions: [] },
        { surfaceId: missingLookupSurfaceId, durationMs: 1_000, layerTracks: [], actions: [] },
      ],
    };
    courseDocument.attrs = { ...courseDocument.attrs, presentation };
    courseDocument.content = [courseSection, mainSurface, disabledSurface, missingLookupSurface];

    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition }),
      content: document,
    });

    try {
      const rendered = render(createElement(EditorContent, { editor }));

      // Wait until lazy fallbacks and frames are mounted BEFORE lazy views resolve.
      await waitFor(() => {
        expect(
          rendered.container.querySelector(`[data-lazy-fallback="${lazyEligibleType}"]`),
        ).not.toBeNull();
        expect(
          rendered.container.querySelector(`[data-lazy-fallback="${lazyDisabledType}"]`),
        ).not.toBeNull();
        expect(
          rendered.container.querySelector(`[data-lazy-fallback="${lazyMissingType}"]`),
        ).not.toBeNull();
      });

      const assertEligibilityAnchors = () => {
        const anchorCount = (id: EmbeddedNodeId) =>
          rendered.container.querySelectorAll(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${id}"]`,
          ).length;

        // Eligible targets (built-in & custom, including lazy fallback/loaded & inactive layer table)
        for (const id of [
          surfaceId,
          topTableId,
          inactiveTableId,
          opaqueId,
          lazyEligibleId,
          overriddenTabOneId,
          overriddenTabTwoId,
          eligibleSectionInDisabledLayoutId,
          eligibleLayoutId,
        ]) {
          expect(anchorCount(id), `eligible ${id}`).toBe(1);
        }

        // Ineligible targets: traversal-closing descendants, registry overrides, empty actionIds, disabledReason, missing definitions
        for (const id of [
          nestedTableId,
          nestedLayoutId,
          nestedSectionId,
          nestedCalloutId,
          nestedLazyId,
          nestedParagraphId,
          eagerOverriddenId,
          lazyDisabledId,
          lazyMissingId,
          overriddenTabsId,
          disabledLayoutId,
          disabledSectionId,
          disabledSurfaceId,
          missingLookupSurfaceId,
        ]) {
          expect(anchorCount(id), `ineligible ${id}`).toBe(0);
        }
      };

      // Assert while lazy blocks are still rendering Suspense fallbacks!
      assertEligibilityAnchors();

      // Resolve lazy blocks and assert eligibility matches identically after load.
      resolveEligibleLazy();
      resolveDisabledLazy();
      resolveMissingLazy();
      await waitFor(() => {
        expect(
          rendered.container.querySelector(`[data-lazy-loaded="${lazyEligibleType}"]`),
        ).not.toBeNull();
        expect(
          rendered.container.querySelector(`[data-lazy-loaded="${lazyDisabledType}"]`),
        ).not.toBeNull();
        expect(
          rendered.container.querySelector(`[data-lazy-loaded="${lazyMissingType}"]`),
        ).not.toBeNull();
      });
      assertEligibilityAnchors();

      // Inactive Layer reason is preserved for tables inside inactive Layers.
      const surfaceRoot = requirePresent(
        rendered.container.querySelector<HTMLElement>(
          `[data-node="surface"][data-id="${surfaceId}"]`,
        ),
      );
      const resolver = createVisualTargetResolver(surfaceRoot);
      expect(resolver.resolve(topTableId)).toMatchObject({
        kind: "resolved",
        targetId: topTableId,
      });
      expect(resolver.resolve(inactiveTableId)).toEqual({
        kind: "unavailable",
        targetId: inactiveTableId,
        reason: "owner-view-inactive",
      });

      // Feature control semantics remain intact on Tabs even when visual actions are overridden to [].
      const tabSectionControl =
        getControlCapabilityCatalogueForEditor(editor).resolve(overriddenTabOneId);
      expect(tabSectionControl.isOk()).toBe(true);
      if (tabSectionControl.isOk()) {
        expect(tabSectionControl.value.ownerId).toBe(overriddenTabsId);
        expect(tabSectionControl.value.capabilities.commands?.map(({ type }) => type)).toContain(
          "select",
        );
      }
      expect(getControlBindingRegistryForEditor(editor).get(overriddenTabsId)).toBeDefined();

      // Selection-only transaction reuses cached semantic snapshot without rebuilding.
      const snapshotBefore = getRuntimeSemanticDocumentSourceForEditor(editor).semantics;
      editor.view.dispatch(editor.state.tr.setMeta("noop-selection-check", true));
      const snapshotAfter = getRuntimeSemanticDocumentSourceForEditor(editor).semantics;
      expect(snapshotAfter).toBe(snapshotBefore);
    } finally {
      editor.destroy();
    }
  });

  it("uses semantic eligibility when getPos returns undefined and propagates unexpected errors", () => {
    const surfaceId = createEmbeddedNodeId();
    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: baseApplication.runtime }),
      content: createScaffoldDocumentContent({ mode: "page", surfaceId }),
    });

    try {
      const { semantics } = getRuntimeSemanticDocumentSourceForEditor(editor);
      const { from } = requirePresent(semantics.locationById.get(surfaceId));
      const node = requirePresent(editor.state.doc.nodeAt(from));
      const surface = { editor, node, definition: undefined };
      const unavailablePosition = vi.fn(() => undefined);

      expect(isRuntimeSurfaceVisualPresentationEligible({ ...surface, getPos: () => from })).toBe(
        true,
      );
      expect(
        isRuntimeSurfaceVisualPresentationEligible({ ...surface, getPos: unavailablePosition }),
      ).toBe(true);
      expect(unavailablePosition).toHaveBeenCalledTimes(1);

      const defect = new Error("Unexpected NodeView position failure.");
      expect(() =>
        isRuntimeSurfaceVisualPresentationEligible({
          ...surface,
          getPos: () => {
            throw defect;
          },
        }),
      ).toThrow(defect);
    } finally {
      editor.destroy();
    }
  });

  it("omits visual presentation anchors for missing-definition layouts and their sections", async () => {
    const surfaceId = createEmbeddedNodeId();
    const missingLayoutId = createEmbeddedNodeId();
    const missingSectionId = createEmbeddedNodeId();
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: { id: createEmbeddedNodeId(), mode: "page" },
          content: [
            {
              type: "surface",
              attrs: { id: surfaceId, variant: "page-default", settings: {} },
              content: [
                {
                  type: "layout",
                  attrs: { id: missingLayoutId, variant: "missing-layout-variant" },
                  content: [
                    {
                      type: "section",
                      attrs: { id: missingSectionId },
                      content: [
                        {
                          type: "paragraph",
                          attrs: { id: createEmbeddedNodeId() },
                          content: [{ type: "text", text: "Missing layout content" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: baseApplication.runtime }),
      content: doc,
    });

    try {
      const rendered = render(createElement(EditorContent, { editor }));
      await waitFor(() => {
        expect(rendered.container.querySelector(`[data-id="${missingLayoutId}"]`)).not.toBeNull();
        expect(rendered.container.querySelector(`[data-id="${missingSectionId}"]`)).not.toBeNull();
      });

      const { semantics } = getRuntimeSemanticDocumentSourceForEditor(editor);
      expect(semantics.itemById.get(missingLayoutId)?.presentation.actionIds).toEqual([]);
      expect(semantics.itemById.get(missingSectionId)?.presentation.actionIds).toEqual([]);
      expect(
        rendered.container.querySelector(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${missingLayoutId}"]`,
        ),
      ).toBeNull();
      expect(
        rendered.container.querySelector(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${missingSectionId}"]`,
        ),
      ).toBeNull();
      expect(
        rendered.container.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${surfaceId}"]`,
        ),
      ).toHaveLength(1);
    } finally {
      editor.destroy();
    }
  });

  it("enforces table registry overrides (empty actionIds, disabledReason, missing definition), fails closed without runtime semantics, and throws on broken table invariants", () => {
    const surfaceId = createEmbeddedNodeId();
    const tableId = createEmbeddedNodeId();
    const tableNode: JSONContent = requirePresent(tableBlockDefinition.insert).content();
    tableNode.attrs = { ...tableNode.attrs, id: tableId };

    // 1) Without runtimeSemanticDocument installed: fail closed (0 markers).
    const bareEditor = new Editor({
      editable: false,
      extensions: [
        StarterKit.configure({ undoRedo: false, paragraph: false }),
        ExtendedParagraph,
        TableRuntimeExtension,
      ],
      content: { type: "doc", content: [tableNode] },
    });
    try {
      expect(
        bareEditor.view.dom.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
      ).toHaveLength(0);
    } finally {
      bareEditor.destroy();
    }

    // 2) Registry overrides on table: actionIds: [], disabledReason, missing definition.
    const overrideCases: readonly {
      readonly label: string;
      readonly tableDef: DocumentTreeBlockDefinition | undefined;
    }[] = [
      {
        label: "empty actionIds",
        tableDef: {
          nodeType: "table",
          title: "Table",
          isAssessment: false,
          documentTree: { presentation: { actionIds: [] } },
        },
      },
      {
        label: "disabledReason",
        tableDef: {
          nodeType: "table",
          title: "Table",
          isAssessment: false,
          documentTree: {
            presentation: { actionIds: ["reveal"], disabledReason: "Table locked" },
          },
        },
      },
      {
        label: "missing definition",
        tableDef: undefined,
      },
    ];

    for (const overrideCase of overrideCases) {
      const baseLookup = baseApplication.runtime.documentTree;
      const documentTree: DocumentTreeDefinitionLookup = Object.freeze({
        blocks: Object.freeze({
          get: (nodeType: string) =>
            nodeType === "table" ? overrideCase.tableDef : baseLookup.blocks.get(nodeType),
        }),
        layouts: baseLookup.layouts,
        surfaces: baseLookup.surfaces,
      });
      const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
      const region = surface.content?.find((node) => node.type === "region");
      if (!region) throw new Error("Expected slide-content main region.");
      region.content = [createLayerWithContent([structuredClone(tableNode)])];
      assignMissingIds(surface);
      const doc = createScaffoldDocumentContent({
        mode: "slideshow",
        surfaceId,
        initialCourseSectionTitle: overrideCase.label,
      });
      const courseDoc = doc.content?.[0];
      if (!courseDoc) throw new Error("Expected Course Document.");
      const section = courseDoc.content?.find((node) => node.type === "courseSection");
      if (!section) throw new Error("Expected Course Section.");
      courseDoc.content = [section, surface];

      const editor = new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({
          composition: { ...baseApplication.runtime, documentTree },
        }),
        content: doc,
      });
      try {
        expect(
          editor.view.dom.querySelector(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${tableId}"]`,
          ),
          overrideCase.label,
        ).toBeNull();
      } finally {
        editor.destroy();
      }
    }

    // 3) Broken table location invariants throw loudly.
    const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
    const region = surface.content?.find((node) => node.type === "region");
    if (!region) throw new Error("Expected slide-content main region.");
    region.content = [createLayerWithContent([structuredClone(tableNode)])];
    assignMissingIds(surface);
    const doc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId,
      initialCourseSectionTitle: "Table invariants",
    });
    const courseDoc = doc.content?.[0];
    if (!courseDoc) throw new Error("Expected Course Document.");
    const section = courseDoc.content?.find((node) => node.type === "courseSection");
    if (!section) throw new Error("Expected Course Section.");
    courseDoc.content = [section, surface];

    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: baseApplication.runtime }),
      content: doc,
    });
    try {
      const { semantics } = getRuntimeSemanticDocumentSourceForEditor(editor);
      const missingLocation = new Map(semantics.locationById);
      missingLocation.delete(tableId);
      expect(() =>
        createTablePresentationTargetDecorations(editor.state.doc, {
          ...semantics,
          locationById: missingLocation,
        }),
      ).toThrow(/missing its document location/i);

      const badLocation = new Map(semantics.locationById);
      const original = requirePresent(semantics.locationById.get(tableId));
      badLocation.set(tableId, { ...original, to: original.to + 1 });
      expect(() =>
        createTablePresentationTargetDecorations(editor.state.doc, {
          ...semantics,
          locationById: badLocation,
        }),
      ).toThrow(/does not match mounted node/i);
    } finally {
      editor.destroy();
    }
  });

  it("never leaks stray presentation target markers inside private RichFeedbackRuntimePopover content", async () => {
    const user = userEvent.setup();
    const feedbackHeadingId = createEmbeddedNodeId();
    const feedbackParagraphId = createEmbeddedNodeId();
    const feedbackListId = createEmbeddedNodeId();
    const feedbackItemId = createEmbeddedNodeId();

    const rendered = render(
      <RichFeedbackRuntimePopover
        triggerLabel="Open private feedback"
        feedback={{
          kind: "rich-text",
          document: {
            type: "doc",
            content: [
              {
                type: "heading",
                attrs: { id: feedbackHeadingId, level: 3 },
                content: [{ type: "text", text: "Why this is right" }],
              },
              {
                type: "paragraph",
                attrs: { id: feedbackParagraphId },
                content: [{ type: "text", text: "Private learner feedback explanation." }],
              },
              {
                type: "bulletList",
                attrs: { id: feedbackListId },
                content: [
                  {
                    type: "listItem",
                    attrs: { id: feedbackItemId },
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: "Point one" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        }}
      />,
    );

    await user.click(rendered.getByRole("button", { name: "Open private feedback" }));
    await waitFor(() => {
      expect(document.body.textContent).toContain("Private learner feedback explanation.");
    });

    expect(
      document.body.querySelectorAll(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
    ).toHaveLength(0);
  });

  it("fails closed when BlockRuntimeFrame receives no explicit eligibility flag", () => {
    const blockNode = Node.create({
      name: "test_fail_closed_frame",
      group: "block",
      atom: true,
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: 'div[data-node="test_fail_closed_frame"]' }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": "test_fail_closed_frame" },
      ],
    });
    const editor = new Editor({
      editable: false,
      extensions: [StarterKit.configure({ undoRedo: false }), blockNode],
      content: {
        type: "doc",
        content: [{ type: "test_fail_closed_frame", attrs: { id: createEmbeddedNodeId() } }],
      },
    });
    try {
      const node = requirePresent(editor.state.doc.firstChild);
      const view = render(
        <BlockRuntimeFrame node={node}>
          <div>Frame child</div>
        </BlockRuntimeFrame>,
      );
      expect(
        view.container.querySelector(`[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}]`),
      ).toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("enforces semantic exposed-child eligibility for Gallery items and Annotated Figure pins and fallback captions without duplicate markers", async () => {
    const opaqueType = "test_opaque_figure_host";
    const opaqueDef = defineBlock({
      nodeType: opaqueType,
      title: "Opaque figure host",
    });
    const OpaqueHostNode = Node.create({
      name: opaqueType,
      group: `block ${COURSE_BLOCK_CONTENT}`,
      content: "block+",
      addAttributes: () => ({ id: { default: null } }),
      parseHTML: () => [{ tag: `div[data-node="${opaqueType}"]` }],
      renderHTML: ({ HTMLAttributes }) => [
        "div",
        { ...HTMLAttributes, "data-node": opaqueType },
        0,
      ],
      addNodeView: () =>
        createBlockRuntimeNodeView({
          definition: opaqueDef,
          view: {
            component: () => (
              <div data-testid="opaque-figure-host">
                <NodeViewContent />
              </div>
            ),
          },
        }),
    });

    const opaqueId = createEmbeddedNodeId();
    const opaqueGalleryId = createEmbeddedNodeId();
    const opaqueGalleryItemId = createEmbeddedNodeId();
    const opaqueFigureId = createEmbeddedNodeId();
    const opaquePinId = createEmbeddedNodeId();
    const opaqueFallbackFigureId = createEmbeddedNodeId();
    const opaqueFallbackPinId = createEmbeddedNodeId();

    const mixedGalleryId = createEmbeddedNodeId();
    const eligibleGalleryItemId = createEmbeddedNodeId();
    const disabledGalleryItemId = createEmbeddedNodeId();
    const emptyActionGalleryItemId = createEmbeddedNodeId();
    const omittedGalleryItemId = createEmbeddedNodeId();

    const carouselGalleryId = createEmbeddedNodeId();
    const carouselDisabledActiveItemId = createEmbeddedNodeId();
    const carouselEligibleThumbItemId = createEmbeddedNodeId();

    const mixedPinFigureId = createEmbeddedNodeId();
    const eligiblePinId = createEmbeddedNodeId();
    const disabledPinId = createEmbeddedNodeId();
    const emptyActionPinId = createEmbeddedNodeId();
    const omittedPinId = createEmbeddedNodeId();

    const mixedFallbackFigureId = createEmbeddedNodeId();
    const eligibleFallbackPinId = createEmbeddedNodeId();
    const disabledFallbackPinId = createEmbeddedNodeId();
    const emptyActionFallbackPinId = createEmbeddedNodeId();
    const omittedFallbackPinId = createEmbeddedNodeId();

    const disabledIds = new Set<string>([
      disabledGalleryItemId,
      carouselDisabledActiveItemId,
      disabledPinId,
      disabledFallbackPinId,
    ]);
    const emptyActionIds = new Set<string>([
      emptyActionGalleryItemId,
      emptyActionPinId,
      emptyActionFallbackPinId,
    ]);
    const omittedIds = new Set<string>([omittedGalleryItemId, omittedPinId, omittedFallbackPinId]);

    const baseLookup = baseApplication.runtime.documentTree;
    const overriddenLookup: DocumentTreeDefinitionLookup = Object.freeze({
      blocks: Object.freeze({
        get: (nodeType: string): DocumentTreeBlockDefinition | undefined => {
          if (nodeType === opaqueType) {
            return { nodeType, title: opaqueDef.title, isAssessment: false };
          }
          if (nodeType === GALLERY_NODE) {
            const baseDef = requirePresent(baseLookup.blocks.get(GALLERY_NODE));
            return {
              ...baseDef,
              documentTree: {
                ...baseDef.documentTree,
                // Owner disabled on gallery to prove child eligibility is independent when owner is in semantic tree.
                presentation: {
                  actionIds: ["reveal", "hide", "emphasize"] as const,
                  disabledReason: "Gallery frame locked",
                },
                projectChildren: (input) => {
                  const baseChildren = requirePresent(galleryDocumentTree.projectChildren)(input);
                  return Object.freeze(
                    baseChildren.flatMap((child) => {
                      const childNode = input.owner.nodeAt(child.relativePos);
                      const childId = String(childNode?.attrs["id"] ?? "");
                      if (omittedIds.has(childId)) return [];
                      if (disabledIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({
                              actionIds: ["reveal", "hide", "emphasize"] as const,
                              disabledReason: "Item locked",
                            }),
                          }),
                        ];
                      }
                      if (emptyActionIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({ actionIds: [] as const }),
                          }),
                        ];
                      }
                      return [child];
                    }),
                  );
                },
              },
            };
          }
          if (nodeType === ANNOTATED_FIGURE_NODE) {
            const baseDef = requirePresent(baseLookup.blocks.get(ANNOTATED_FIGURE_NODE));
            return {
              ...baseDef,
              documentTree: {
                ...baseDef.documentTree,
                projectChildren: (input) => {
                  const baseChildren = requirePresent(annotatedFigureDocumentTree.projectChildren)(
                    input,
                  );
                  return Object.freeze(
                    baseChildren.flatMap((child) => {
                      const childNode = input.owner.nodeAt(child.relativePos);
                      const childId = String(childNode?.attrs["id"] ?? "");
                      if (omittedIds.has(childId)) return [];
                      if (disabledIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({
                              actionIds: ["reveal", "hide", "emphasize"] as const,
                              disabledReason: "Annotation locked",
                            }),
                          }),
                        ];
                      }
                      if (emptyActionIds.has(childId)) {
                        return [
                          Object.freeze({
                            ...child,
                            presentation: Object.freeze({ actionIds: [] as const }),
                          }),
                        ];
                      }
                      return [child];
                    }),
                  );
                },
              },
            };
          }
          return baseLookup.blocks.get(nodeType);
        },
      }),
      layouts: baseLookup.layouts,
      surfaces: baseLookup.surfaces,
    });

    const customComposition = {
      ...baseApplication.runtime,
      capabilities: {
        ...baseApplication.runtime.capabilities,
        blocks: {
          registry: createBlockRegistry([
            ...baseApplication.runtime.capabilities.blocks.registry.definitions,
            opaqueDef,
          ]),
        },
        documentTree: overriddenLookup,
      },
      blocks: {
        extensions: [...baseApplication.runtime.blocks.extensions, OpaqueHostNode],
      },
      documentTree: overriddenLookup,
    };

    const makeGalleryItem = (id: EmbeddedNodeId, label: string): JSONContent => ({
      type: GALLERY_ITEM_NODE,
      attrs: {
        id,
        data: emptyGalleryItemData({
          image: {
            mode: "external",
            src: `https://example.com/${id}.jpg`,
            alt: label,
          },
        }),
      },
    });

    const makeFigure = (
      id: EmbeddedNodeId,
      source: { mode: "external"; src: string } | null,
      annotations: readonly { id: EmbeddedNodeId; title: string; x: number; y: number }[],
      captionDisplay: "list" | "popover" = "popover",
    ): JSONContent => ({
      type: ANNOTATED_FIGURE_NODE,
      attrs: {
        id,
        data: emptyAnnotatedFigureData({
          source,
          alt: `Figure ${id}`,
          captionDisplay,
        }),
      },
      content: [
        { type: ANNOTATED_FIGURE_CANVAS_NODE },
        {
          type: ANNOTATED_FIGURE_LEGEND_NODE,
          content: annotations.map((annotation) => ({
            type: ANNOTATED_FIGURE_ANNOTATION_NODE,
            attrs: {
              id: annotation.id,
              title: annotation.title,
              x: annotation.x,
              y: annotation.y,
            },
            content: [{ type: "paragraph", content: [{ type: "text", text: annotation.title }] }],
          })),
        },
      ],
    });

    const makeSlideSurface = (id: EmbeddedNodeId, block: JSONContent): JSONContent => {
      const slide = slideContentSurfaceDefinition.createSurface({ surfaceId: id });
      const slideRegion = slide.content?.find((node) => node.type === "region");
      if (!slideRegion) throw new Error("Expected Slide Content region.");
      slideRegion.content = [createLayerWithContent([block])];
      assignMissingIds(slide);
      return slide;
    };

    const opaqueSurfaceId = createEmbeddedNodeId();
    const galleryGridSurfaceId = createEmbeddedNodeId();
    const galleryCarouselSurfaceId = createEmbeddedNodeId();
    const pinFigureSurfaceId = createEmbeddedNodeId();
    const fallbackFigureSurfaceId = createEmbeddedNodeId();

    const slides: JSONContent[] = [
      makeSlideSurface(opaqueSurfaceId, {
        type: opaqueType,
        attrs: { id: opaqueId },
        content: [
          {
            type: GALLERY_NODE,
            attrs: { id: opaqueGalleryId, data: emptyGalleryData({ layout: "grid" }) },
            content: [makeGalleryItem(opaqueGalleryItemId, "Opaque gallery item")],
          },
          makeFigure(
            opaqueFigureId,
            { mode: "external", src: "https://example.com/opaque.jpg" },
            [{ id: opaquePinId, title: "Opaque pin", x: 30, y: 40 }],
            "list",
          ),
          makeFigure(
            opaqueFallbackFigureId,
            null,
            [{ id: opaqueFallbackPinId, title: "Opaque fallback", x: 50, y: 50 }],
            "list",
          ),
        ],
      }),
      makeSlideSurface(galleryGridSurfaceId, {
        type: GALLERY_NODE,
        attrs: { id: mixedGalleryId, data: emptyGalleryData({ layout: "grid" }) },
        content: [
          makeGalleryItem(eligibleGalleryItemId, "Eligible grid item"),
          makeGalleryItem(disabledGalleryItemId, "Disabled grid item"),
          makeGalleryItem(emptyActionGalleryItemId, "Empty action grid item"),
          makeGalleryItem(omittedGalleryItemId, "Omitted grid item"),
        ],
      }),
      makeSlideSurface(galleryCarouselSurfaceId, {
        type: GALLERY_NODE,
        attrs: { id: carouselGalleryId, data: emptyGalleryData({ layout: "carousel" }) },
        content: [
          makeGalleryItem(carouselDisabledActiveItemId, "Disabled active carousel item"),
          makeGalleryItem(carouselEligibleThumbItemId, "Eligible thumb carousel item"),
        ],
      }),
      makeSlideSurface(
        pinFigureSurfaceId,
        makeFigure(
          mixedPinFigureId,
          { mode: "external", src: "https://example.com/mixed-pins.jpg" },
          [
            { id: eligiblePinId, title: "Eligible pin", x: 20, y: 20 },
            { id: disabledPinId, title: "Disabled pin", x: 40, y: 40 },
            { id: emptyActionPinId, title: "Empty action pin", x: 60, y: 60 },
            { id: omittedPinId, title: "Omitted pin", x: 80, y: 80 },
          ],
        ),
      ),
      makeSlideSurface(
        fallbackFigureSurfaceId,
        makeFigure(mixedFallbackFigureId, null, [
          { id: eligibleFallbackPinId, title: "Eligible fallback", x: 20, y: 20 },
          { id: disabledFallbackPinId, title: "Disabled fallback", x: 40, y: 40 },
          { id: emptyActionFallbackPinId, title: "Empty action fallback", x: 60, y: 60 },
          { id: omittedFallbackPinId, title: "Omitted fallback", x: 80, y: 80 },
        ]),
      ),
    ];

    const doc = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: opaqueSurfaceId,
      initialCourseSectionTitle: "Figure & Gallery eligibility",
    });
    const courseDoc = doc.content?.[0];
    if (courseDoc?.type !== "courseDocument") throw new Error("Expected Course Document.");
    const section = courseDoc.content?.find((node) => node.type === "courseSection");
    if (!section) throw new Error("Expected Course Section.");
    courseDoc.content = [section, ...slides];

    const editor = new Editor({
      editable: false,
      extensions: createCourseDocumentRuntimeExtensions({ composition: customComposition }),
      content: doc,
    });
    try {
      const rendered = render(
        <AppThemeProvider appearance="light">
          <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
            <EditorContent editor={editor} />
          </CourseThemeProvider>
        </AppThemeProvider>,
      );
      await waitFor(() => {
        expect(rendered.container.querySelector(`[data-pin="${eligiblePinId}"]`)).not.toBeNull();
        expect(
          rendered.container.querySelector(`[data-annotation-id="${eligibleFallbackPinId}"]`),
        ).not.toBeNull();
      });

      const surfaceById = (id: EmbeddedNodeId) =>
        requirePresent(
          rendered.container.querySelector<HTMLElement>(`[data-node="surface"][data-id="${id}"]`),
        );

      // Eligible inner markers appear exactly once on their expected runtime anchors.
      for (const [ownerSurfaceId, eligibleId] of [
        [galleryGridSurfaceId, eligibleGalleryItemId],
        [galleryCarouselSurfaceId, carouselEligibleThumbItemId],
        [pinFigureSurfaceId, eligiblePinId],
        [fallbackFigureSurfaceId, eligibleFallbackPinId],
      ] as const) {
        const ownerSurface = surfaceById(ownerSurfaceId);
        expect(
          ownerSurface.querySelectorAll(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${eligibleId}"]`,
          ),
          `eligible ${eligibleId}`,
        ).toHaveLength(1);
        expect(
          createVisualTargetResolver(ownerSurface).resolve(eligibleId),
          `resolve ${eligibleId}`,
        ).toMatchObject({
          kind: "resolved",
          targetId: eligibleId,
        });
      }

      // Excluded inner markers (traversal-closing parent, disabledReason, empty actionIds, omitted child)
      // and disabled owner frames never appear.
      for (const [ownerSurfaceId, excludedId] of [
        [opaqueSurfaceId, opaqueGalleryId],
        [opaqueSurfaceId, opaqueGalleryItemId],
        [opaqueSurfaceId, opaqueFigureId],
        [opaqueSurfaceId, opaquePinId],
        [opaqueSurfaceId, opaqueFallbackFigureId],
        [opaqueSurfaceId, opaqueFallbackPinId],
        [galleryGridSurfaceId, mixedGalleryId],
        [galleryGridSurfaceId, disabledGalleryItemId],
        [galleryGridSurfaceId, emptyActionGalleryItemId],
        [galleryGridSurfaceId, omittedGalleryItemId],
        [galleryCarouselSurfaceId, carouselGalleryId],
        [galleryCarouselSurfaceId, carouselDisabledActiveItemId],
        [pinFigureSurfaceId, disabledPinId],
        [pinFigureSurfaceId, emptyActionPinId],
        [pinFigureSurfaceId, omittedPinId],
        [fallbackFigureSurfaceId, disabledFallbackPinId],
        [fallbackFigureSurfaceId, emptyActionFallbackPinId],
        [fallbackFigureSurfaceId, omittedFallbackPinId],
      ] as const) {
        const ownerSurface = surfaceById(ownerSurfaceId);
        expect(
          ownerSurface.querySelectorAll(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${excludedId}"]`,
          ),
          `excluded ${excludedId}`,
        ).toHaveLength(0);
        expect(
          createVisualTargetResolver(ownerSurface).resolve(excludedId),
          `resolve excluded ${excludedId}`,
        ).toEqual({
          kind: "unavailable",
          targetId: excludedId,
          reason: "target-unmounted",
        });
      }

      // Switching carousel active item moves the single marker for the eligible item from thumb to stage,
      // while the disabled item stays unmarked in both stage and thumb.
      const user = userEvent.setup();
      const carouselSurface = surfaceById(galleryCarouselSurfaceId);
      const eligibleThumbButton = requirePresent(
        carouselSurface.querySelector<HTMLButtonElement>('button[aria-label^="Show image 2:"]'),
      );
      await user.click(eligibleThumbButton);
      await waitFor(() => {
        const stage = carouselSurface.querySelector<HTMLElement>(".sc-course-gallery__stage");
        expect(stage?.getAttribute(PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE)).toBe(
          carouselEligibleThumbItemId,
        );
      });
      expect(
        carouselSurface.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${carouselEligibleThumbItemId}"]`,
        ),
      ).toHaveLength(1);
      expect(
        carouselSurface.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${carouselDisabledActiveItemId}"]`,
        ),
      ).toHaveLength(0);

      // Opening Annotated Figure Lightbox must not duplicate eligible markers or emit excluded markers in document.
      const pinFigureSurface = surfaceById(pinFigureSurfaceId);
      const expandButton = requirePresent(
        pinFigureSurface.querySelector<HTMLButtonElement>(
          'button[aria-label="Expand annotated figure"]',
        ),
      );
      await user.click(expandButton);
      await waitFor(() => {
        expect(
          document.body.querySelector('[role="dialog"][aria-label="Annotated figure viewer"]'),
        ).not.toBeNull();
      });
      expect(
        document.querySelectorAll(
          `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${eligiblePinId}"]`,
        ),
      ).toHaveLength(1);
      for (const excludedPinId of [disabledPinId, emptyActionPinId, omittedPinId]) {
        expect(
          document.querySelectorAll(
            `[${PRESENTATION_VISUAL_TARGET_ID_ATTRIBUTE}="${excludedPinId}"]`,
          ),
        ).toHaveLength(0);
      }
    } finally {
      editor.destroy();
    }
  });
});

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

function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
