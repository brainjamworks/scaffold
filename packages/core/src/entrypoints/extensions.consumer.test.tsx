import { defineMalformedExtensionPack } from "@/composition/application/testing/malformed-extension-pack.mjs";
// @vitest-environment happy-dom

import "@testing-library/jest-dom/vitest";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Node, type JSONContent } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication, defineScaffoldExtensionPack } from "@scaffold/core/extensions";
import { createScaffoldDocumentContent, projectCourseStructure } from "@scaffold/core/format";
import type { ScaffoldLearnerBootstrap } from "@scaffold/core/ports";
import { ScaffoldLearnerApp } from "@scaffold/core/runtime";

import {
  HOST_EXTENSION_PACK_IDS,
  HOST_SECOND_SURFACE_IDS,
  createBrokenCatalogueCollisionHostPack,
  createBrokenReservedNameHostPack,
  createBrokenSurfaceFactoryHostPack,
  createHostBlockCapability,
  createHostLayoutCapability,
  createHostSlideCapability,
  createMultiSurfaceHostExtensionPack,
  createTestHostExtensionPack,
} from "../composition/application/fixtures/host-extension-pack-fixture";
import {
  assertHostExtensionPackCompositionConformance,
  assertHostExtensionPackRejection,
} from "../composition/application/testing/host-extension-pack-conformance";

const hostPackSlideshowIds = {
  coreSlide: EmbeddedNodeIdSchema.parse("hostslid0001"),
  coreRegion: EmbeddedNodeIdSchema.parse("hostregn0001"),
  coreLayer: EmbeddedNodeIdSchema.parse("hostlayr0001"),
  coreParagraph: EmbeddedNodeIdSchema.parse("hostpara0001"),
  block: EmbeddedNodeIdSchema.parse("hostblck0001"),
  layout: EmbeddedNodeIdSchema.parse("hostlyot0001"),
  layoutSection: EmbeddedNodeIdSchema.parse("hostsect0001"),
  layoutLayer: EmbeddedNodeIdSchema.parse("hostlayr0002"),
  layoutParagraph: EmbeddedNodeIdSchema.parse("hostpara0002"),
  slide: EmbeddedNodeIdSchema.parse("hostslid0002"),
  slideRegion: EmbeddedNodeIdSchema.parse("hostregn0002"),
  slideLayer: EmbeddedNodeIdSchema.parse("hostlayr0003"),
  slideParagraph: EmbeddedNodeIdSchema.parse("hostpara0003"),
} as const;

class ResizeObserverStub implements ResizeObserver {
  readonly observe = vi.fn((target: Element) => {
    if (!target.matches(".sc-slideshow-player__viewport, .sc-slideshow-player__stage")) return;
    const size = { inlineSize: 1024, blockSize: 576 };
    this.callback(
      [
        {
          target,
          contentRect: new DOMRectReadOnly(0, 0, 1024, 576),
          borderBoxSize: [size],
          contentBoxSize: [size],
          devicePixelContentBoxSize: [size],
        },
      ],
      this,
    );
  });
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();

  constructor(private readonly callback: ResizeObserverCallback) {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("@scaffold/core/extensions consumer contract", () => {
  it("composes one test-only host pack with Block, Layout, and Slide into two isolated apps", () => {
    const hostPack = createTestHostExtensionPack();
    const alternatePack = createTestHostExtensionPack({
      id: "alternate-consumer-pack",
      block: createHostBlockCapability({
        nodeType: "alternate_consumer_badge",
        insertId: "alternate-consumer-badge",
        title: "Alternate Consumer Badge",
      }),
      layout: createHostLayoutCapability({
        id: "alternate-consumer-stack",
        title: "Alternate Consumer Stack",
      }),
      slide: createHostSlideCapability({
        id: "alternate-consumer-slide",
        title: "Alternate Consumer Slide",
        catalogueOrder: 9_902,
      }),
    });

    const alternateApp = createScaffoldApplication({ packs: [alternatePack] });

    const { hostApp } = assertHostExtensionPackCompositionConformance({
      packs: [hostPack],
      expected: {
        blocks: [
          {
            nodeType: HOST_EXTENSION_PACK_IDS.blockNodeType,
            insertId: HOST_EXTENSION_PACK_IDS.blockInsertId,
          },
        ],
        layouts: [{ id: HOST_EXTENSION_PACK_IDS.layoutId }],
        surfaces: [{ variantId: HOST_EXTENSION_PACK_IDS.slideVariantId }],
      },
      isolatedApps: [alternateApp],
    });

    // Alternate app sees its own pack without leaking into hostApp.
    expect(
      alternateApp.capabilities.blocks.registry.getByNodeType("alternate_consumer_badge"),
    ).toBeDefined();
    expect(
      hostApp.capabilities.blocks.registry.getByNodeType("alternate_consumer_badge"),
    ).toBeUndefined();
  });

  it("composes a second host Surface variant with distinct catalogue section and isolated views without changing dispatch", () => {
    const singleSurfaceApp = createScaffoldApplication({
      packs: [createTestHostExtensionPack()],
    });

    const { hostApp } = assertHostExtensionPackCompositionConformance({
      packs: [createMultiSurfaceHostExtensionPack()],
      expected: {
        blocks: [
          {
            nodeType: HOST_EXTENSION_PACK_IDS.blockNodeType,
            insertId: HOST_EXTENSION_PACK_IDS.blockInsertId,
          },
        ],
        layouts: [{ id: HOST_EXTENSION_PACK_IDS.layoutId }],
        surfaces: [
          { variantId: HOST_EXTENSION_PACK_IDS.slideVariantId },
          { variantId: HOST_SECOND_SURFACE_IDS.slideVariantId },
        ],
      },
    });

    // The second Surface variant is absent from an app that installed only the first Surface variant.
    expect(
      singleSurfaceApp.capabilities.surfaces.registry.get(HOST_SECOND_SURFACE_IDS.slideVariantId),
    ).toBeUndefined();
    expect(
      singleSurfaceApp.authoring.surfaces.views.get(HOST_SECOND_SURFACE_IDS.slideVariantId),
    ).toBeUndefined();
    expect(
      singleSurfaceApp.runtime.surfaces.views.get(HOST_SECOND_SURFACE_IDS.slideVariantId),
    ).toBeUndefined();

    const slideshowCatalogue = hostApp.authoring.catalogues.surfaceCreation.forMode("slideshow");
    expect(
      slideshowCatalogue.find((entry) => entry.variantId === HOST_EXTENSION_PACK_IDS.slideVariantId)
        ?.catalogue.section,
    ).toBe("content");
    expect(
      slideshowCatalogue.find((entry) => entry.variantId === HOST_SECOND_SURFACE_IDS.slideVariantId)
        ?.catalogue.section,
    ).toBe("image");
  });

  it("renders host Block, Layout, and Slide with stable IDs in learner runtime and refuses when pack is missing", async () => {
    const user = userEvent.setup();
    const hostPack = createTestHostExtensionPack();
    const hostApp = createScaffoldApplication({ packs: [hostPack] });
    const coreApp = createScaffoldApplication();

    const stableIds = hostPackSlideshowIds;

    const learnerContent = createHostPackSlideshowDocument(stableIds);
    expect(projectCourseStructure(learnerContent)).toMatchObject({
      kind: "slideshow",
      surfaceIds: [stableIds.coreSlide, stableIds.slide],
    });

    const bootstrap: ScaffoldLearnerBootstrap = {
      artifactId: "host-pack-learner-roundtrip",
      title: "Host Pack Learner Roundtrip",
      mode: "slideshow",
      publication: {
        status: "supported",
        learnerContent,
      },
    };

    const hostRender = render(
      <ScaffoldLearnerApp bootstrap={bootstrap} composition={hostApp.runtime} services={{}} />,
    );

    await waitFor(() => {
      const renderedBlock = document.body.querySelector(
        `[data-host-block-runtime="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`,
      );
      const renderedLayout = document.body.querySelector(
        `[data-host-layout-runtime="${HOST_EXTENSION_PACK_IDS.layoutId}"]`,
      );
      expect(renderedBlock).not.toBeNull();
      expect(renderedBlock).toHaveAttribute("data-node-id", stableIds.block);
      expect(renderedLayout).not.toBeNull();
      expect(renderedLayout).toHaveAttribute("data-node-id", stableIds.layout);
    });
    expect(screen.getByText(HOST_EXTENSION_PACK_IDS.blockDefaultLabel)).toBeInTheDocument();
    expect(screen.getByText(HOST_EXTENSION_PACK_IDS.layoutDefaultText)).toBeInTheDocument();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    // Advance to slide 2 (the host Slide) and verify its runtime view + stable ID.
    await waitFor(() => expect(screen.getByRole("button", { name: "Next slide" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => {
      expect(screen.getByText("2 of 2")).toBeInTheDocument();
      const renderedSlide = document.body.querySelector(
        `[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`,
      );
      expect(renderedSlide).not.toBeNull();
      expect(renderedSlide).toHaveAttribute("data-node-id", stableIds.slide);
      expect(renderedSlide).toHaveAttribute("data-host-slide-tone", "calm");
    });
    expect(screen.getByText(HOST_EXTENSION_PACK_IDS.slideDefaultText)).toBeInTheDocument();
    expect(document.body.querySelector("[data-host-block-authoring]")).toBeNull();
    expect(document.body.querySelector("[data-host-layout-authoring]")).toBeNull();
    expect(document.body.querySelector("[data-host-slide-authoring]")).toBeNull();

    hostRender.unmount();

    // Mount the same raw learner content into the isolated Core-only app (missing pack) -> refused.
    const rawMissingPackRender = render(
      <ScaffoldLearnerApp bootstrap={bootstrap} composition={coreApp.runtime} services={{}} />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
    expect(document.body.querySelector("[data-host-block-runtime]")).toBeNull();
    expect(document.body.querySelector("[data-host-layout-runtime]")).toBeNull();
    expect(document.body.querySelector("[data-host-slide-runtime]")).toBeNull();
    rawMissingPackRender.unmount();

    // And a publication refusal envelope for missing-pack content is preserved verbatim.
    render(
      <ScaffoldLearnerApp
        bootstrap={{
          ...bootstrap,
          publication: {
            status: "unavailable-content",
            unavailableContent: [
              {
                kind: "block",
                capabilityId: HOST_EXTENSION_PACK_IDS.blockNodeType,
                stableId: stableIds.block,
                path: ["content", 0, "content", 1],
              },
              {
                kind: "layout",
                capabilityId: HOST_EXTENSION_PACK_IDS.layoutId,
                stableId: stableIds.layout,
                path: ["content", 0, "content", 1],
              },
              {
                kind: "surface",
                capabilityId: HOST_EXTENSION_PACK_IDS.slideVariantId,
                stableId: stableIds.slide,
                path: ["content", 0, "content", 2],
              },
            ],
          },
        }}
        composition={coreApp.runtime}
        services={{}}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "unavailable-content",
    );
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
  });

  it.each(["Block", "Layout", "Surface"] as const)(
    "contains a registered host %s render failure and restores the view on retry",
    async (kind) => {
      const user = userEvent.setup();
      const layout = createHostLayoutCapability();
      const slide = createHostSlideCapability();
      const defect = new Error("Private host render error");
      let broken = true;
      const Layout = requirePresent(layout.runtimeView.component);
      const Slide = slide.runtimeView.component;
      const hostApp = createScaffoldApplication({
        packs: [
          createTestHostExtensionPack({
            block: createHostBlockCapability({
              beforeRuntimeRender: () => {
                if (broken && kind === "Block") throw defect;
              },
            }),
            layout: {
              ...layout,
              runtimeView: {
                ...layout.runtimeView,
                component: (props) => {
                  if (broken && kind === "Layout") throw defect;
                  return <Layout {...props} />;
                },
              },
            },
            slide: {
              ...slide,
              runtimeView: {
                ...slide.runtimeView,
                component: (props) => {
                  if (broken && kind === "Surface") throw defect;
                  return <Slide {...props} />;
                },
              },
            },
          }),
        ],
      });

      const stableIds = hostPackSlideshowIds;

      const learnerContent = createHostPackSlideshowDocument(stableIds);

      const bootstrap: ScaffoldLearnerBootstrap = {
        artifactId: "host-pack-learner-render-failure",
        title: "Host Pack Render Failure",
        mode: "slideshow",
        publication: { status: "supported", learnerContent },
      };
      const caught: unknown[] = [];
      render(
        <ScaffoldLearnerApp bootstrap={bootstrap} composition={hostApp.runtime} services={{}} />,
        {
          onCaughtError: (error) => {
            caught.push(error);
          },
        },
      );

      if (kind === "Surface") {
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Next slide" })).toBeEnabled(),
        );
        await user.click(screen.getByRole("button", { name: "Next slide" }));
      }

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `This ${kind.toLowerCase()} could not be displayed.`,
      );
      expect(caught).toContain(defect);
      const body = {
        Block: HOST_EXTENSION_PACK_IDS.blockDefaultLabel,
        Layout: HOST_EXTENSION_PACK_IDS.layoutDefaultText,
        Surface: HOST_EXTENSION_PACK_IDS.slideDefaultText,
      }[kind];
      if (kind !== "Block") expect(screen.getByText(body)).toBeInTheDocument();
      if (kind !== "Surface") expect(screen.getByText("Core intro paragraph")).toBeInTheDocument();

      broken = false;
      await user.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
      expect(screen.getByText(body)).toBeInTheDocument();
    },
  );

  it("renders a second host Surface variant with two regions in learner runtime and refuses when absent", async () => {
    const user = userEvent.setup();
    const multiSurfaceApp = createScaffoldApplication({
      packs: [createMultiSurfaceHostExtensionPack()],
    });
    const singleSurfaceApp = createScaffoldApplication({
      packs: [createTestHostExtensionPack()],
    });

    const stableIds = {
      coreSlide: EmbeddedNodeIdSchema.parse("multslid0001"),
      coreRegion: EmbeddedNodeIdSchema.parse("multregn0001"),
      coreLayer: EmbeddedNodeIdSchema.parse("multlayr0001"),
      coreParagraph: EmbeddedNodeIdSchema.parse("multpara0001"),
      block: EmbeddedNodeIdSchema.parse("multblck0001"),
      layout: EmbeddedNodeIdSchema.parse("multlyot0001"),
      layoutSection: EmbeddedNodeIdSchema.parse("multsect0001"),
      layoutLayer: EmbeddedNodeIdSchema.parse("multlayr0002"),
      layoutParagraph: EmbeddedNodeIdSchema.parse("multpara0002"),
      slide: EmbeddedNodeIdSchema.parse("multslid0002"),
      slideRegion: EmbeddedNodeIdSchema.parse("multregn0002"),
      slideLayer: EmbeddedNodeIdSchema.parse("multlayr0003"),
      slideParagraph: EmbeddedNodeIdSchema.parse("multpara0003"),
      splitSlide: EmbeddedNodeIdSchema.parse("multslid0003"),
      splitPrimaryRegion: EmbeddedNodeIdSchema.parse("multregn0003"),
      splitPrimaryLayer: EmbeddedNodeIdSchema.parse("multlayr0004"),
      splitPrimaryParagraph: EmbeddedNodeIdSchema.parse("multpara0004"),
      splitAsideRegion: EmbeddedNodeIdSchema.parse("multregn0004"),
      splitAsideLayer: EmbeddedNodeIdSchema.parse("multlayr0005"),
      splitAsideParagraph: EmbeddedNodeIdSchema.parse("multpara0005"),
    } as const;

    const learnerContent = createMultiSurfaceSlideshowDocument(stableIds);
    expect(projectCourseStructure(learnerContent)).toMatchObject({
      kind: "slideshow",
      surfaceIds: [stableIds.coreSlide, stableIds.slide, stableIds.splitSlide],
    });

    const bootstrap: ScaffoldLearnerBootstrap = {
      artifactId: "multi-surface-learner-roundtrip",
      title: "Multi Surface Learner Roundtrip",
      mode: "slideshow",
      publication: {
        status: "supported",
        learnerContent,
      },
    };

    const multiRender = render(
      <ScaffoldLearnerApp
        bootstrap={bootstrap}
        composition={multiSurfaceApp.runtime}
        services={{}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("1 of 3")).toBeInTheDocument();
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Next slide" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => {
      expect(screen.getByText("2 of 3")).toBeInTheDocument();
      const firstSlide = document.body.querySelector(
        `[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`,
      );
      expect(firstSlide).not.toBeNull();
      expect(firstSlide).toHaveAttribute("data-node-id", stableIds.slide);
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Next slide" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => {
      expect(screen.getByText("3 of 3")).toBeInTheDocument();
      const splitSlide = document.body.querySelector(
        `[data-host-split-slide-runtime="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
      );
      expect(splitSlide).not.toBeNull();
      expect(splitSlide).toHaveAttribute("data-node-id", stableIds.splitSlide);
      expect(splitSlide).toHaveAttribute("data-host-split-ratio", "balanced");
    });
    expect(screen.getByText(HOST_SECOND_SURFACE_IDS.primaryDefaultText)).toBeInTheDocument();
    expect(screen.getByText(HOST_SECOND_SURFACE_IDS.asideDefaultText)).toBeInTheDocument();
    expect(document.body.querySelector("[data-host-split-slide-authoring]")).toBeNull();

    multiRender.unmount();

    // An app that installed only the first host Surface variant refuses the second Surface variant.
    render(
      <ScaffoldLearnerApp
        bootstrap={bootstrap}
        composition={singleSurfaceApp.runtime}
        services={{}}
      />,
    );
    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(document.body.querySelector("[data-host-split-slide-runtime]")).toBeNull();
  });

  describe("duplicate IDs and missing binding errors", () => {
    it("rejects duplicate extension pack IDs", () => {
      const first = defineScaffoldExtensionPack({ id: "duplicate-consumer-pack" });
      const second = defineScaffoldExtensionPack({ id: "duplicate-consumer-pack" });

      expect(() => createScaffoldApplication({ packs: [first, second] })).toThrow(
        'Duplicate Scaffold extension pack ID "duplicate-consumer-pack".',
      );
    });

    it("rejects duplicate host Block nodeTypes across packs and against Core built-ins", () => {
      const first = defineScaffoldExtensionPack({
        id: "first-dup-block-pack",
        blocks: [createHostBlockCapability({ nodeType: "dup_host_block", insertId: "dup-b-1" })],
      });
      const second = defineScaffoldExtensionPack({
        id: "second-dup-block-pack",
        blocks: [createHostBlockCapability({ nodeType: "dup_host_block", insertId: "dup-b-2" })],
      });

      expect(() => createScaffoldApplication({ packs: [first, second] })).toThrow(
        'Duplicate block node type "dup_host_block".',
      );

      const coreCollision = defineScaffoldExtensionPack({
        id: "core-block-collision-pack",
        blocks: [createHostBlockCapability({ nodeType: "callout", insertId: "host-callout-id" })],
      });
      expect(() => createScaffoldApplication({ packs: [coreCollision] })).toThrow(
        'Duplicate block node type "callout".',
      );

      const insertActionCollision = defineScaffoldExtensionPack({
        id: "core-action-collision-pack",
        blocks: [
          createHostBlockCapability({
            nodeType: "host_action_collision",
            insertId: "callout",
          }),
        ],
      });
      expect(() => createScaffoldApplication({ packs: [insertActionCollision] })).toThrow(
        'Duplicate insert action id "callout".',
      );
    });

    it("rejects duplicate Layout IDs across packs and against Core built-ins", () => {
      const first = defineScaffoldExtensionPack({
        id: "first-dup-layout-pack",
        layouts: [createHostLayoutCapability({ id: "dup-host-layout" })],
      });
      const second = defineScaffoldExtensionPack({
        id: "second-dup-layout-pack",
        layouts: [createHostLayoutCapability({ id: "dup-host-layout" })],
      });

      expect(() => createScaffoldApplication({ packs: [first, second] })).toThrow(
        'Layout definition ID "dup-host-layout" is duplicated.',
      );

      const coreCollision = defineScaffoldExtensionPack({
        id: "core-layout-collision-pack",
        layouts: [createHostLayoutCapability({ id: "tabs" })],
      });
      expect(() => createScaffoldApplication({ packs: [coreCollision] })).toThrow(
        'Layout definition ID "tabs" is duplicated.',
      );
    });

    it("rejects duplicate Surface variant IDs across packs and against Core built-ins", () => {
      const first = defineScaffoldExtensionPack({
        id: "first-dup-slide-pack",
        surfaces: [createHostSlideCapability({ id: "dup-host-slide", catalogueOrder: 9_910 })],
      });
      const second = defineScaffoldExtensionPack({
        id: "second-dup-slide-pack",
        surfaces: [createHostSlideCapability({ id: "dup-host-slide", catalogueOrder: 9_911 })],
      });

      expect(() => createScaffoldApplication({ packs: [first, second] })).toThrow(
        'Surface definition "dup-host-slide" is already registered.',
      );

      const coreCollision = defineScaffoldExtensionPack({
        id: "core-slide-collision-pack",
        surfaces: [createHostSlideCapability({ id: "slide-content", catalogueOrder: 9_912 })],
      });
      expect(() => createScaffoldApplication({ packs: [coreCollision] })).toThrow(
        'Surface definition "slide-content" is already registered.',
      );
    });

    it("rejects missing or mismatched Block, Layout, and Surface lane bindings", () => {
      const baseBlock = createHostBlockCapability({ nodeType: "broken_host_block" });
      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-block-authoring",
              blocks: [{ ...baseBlock, authoringExtension: undefined }],
            }),
          ],
        }),
      ).toThrow('Block capability "broken_host_block" is missing its authoring extension bundle.');

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-block-runtime",
              blocks: [{ ...baseBlock, runtimeExtension: undefined }],
            }),
          ],
        }),
      ).toThrow('Block capability "broken_host_block" is missing its runtime extension bundle.');

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineScaffoldExtensionPack({
              id: "mismatched-block-runtime",
              blocks: [
                {
                  ...baseBlock,
                  runtimeExtension: Node.create({ name: "wrong_root_name" }),
                },
              ],
            }),
          ],
        }),
      ).toThrow(
        'Block capability "broken_host_block" runtime extension bundle must contain exactly one root Node named "broken_host_block"; found 0.',
      );

      const baseLayout = createHostLayoutCapability({ id: "broken-host-layout" });
      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-layout-authoring",
              layouts: [{ ...baseLayout, authoringView: undefined }],
            }),
          ],
        }),
      ).toThrow(
        'Layout capability "broken-host-layout" is missing its authoring view registration.',
      );

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-layout-runtime",
              layouts: [{ ...baseLayout, runtimeView: undefined }],
            }),
          ],
        }),
      ).toThrow('Layout capability "broken-host-layout" is missing its runtime view registration.');

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineScaffoldExtensionPack({
              id: "mismatched-layout-runtime",
              layouts: [
                {
                  ...baseLayout,
                  runtimeView: { ...baseLayout.runtimeView, id: "other-layout-id" },
                },
              ],
            }),
          ],
        }),
      ).toThrow(
        'Layout capability "broken-host-layout" runtime view ID "other-layout-id" must match its definition ID.',
      );

      const baseSlide = createHostSlideCapability({ id: "broken-host-slide" });
      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-slide-authoring",
              surfaces: [{ ...baseSlide, authoringView: undefined }],
            }),
          ],
        }),
      ).toThrow('Surface capability "broken-host-slide" is missing its authoring view binding.');

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineMalformedExtensionPack(defineScaffoldExtensionPack, {
              id: "missing-slide-runtime",
              surfaces: [{ ...baseSlide, runtimeView: undefined }],
            }),
          ],
        }),
      ).toThrow('Surface capability "broken-host-slide" is missing its runtime view binding.');

      expect(() =>
        createScaffoldApplication({
          packs: [
            defineScaffoldExtensionPack({
              id: "mismatched-slide-authoring",
              surfaces: [
                {
                  ...baseSlide,
                  authoringView: { ...baseSlide.authoringView, variantId: "other-slide-id" },
                },
              ],
            }),
          ],
        }),
      ).toThrow(
        'Surface capability "broken-host-slide" authoring view variant ID "other-slide-id" must match its definition ID.',
      );
    });

    it("rejects broken Surface factories, catalogue collisions, and reserved node names without leaking into healthy apps", () => {
      assertHostExtensionPackRejection({
        createPacks: () => [createBrokenSurfaceFactoryHostPack("invalid-settings")],
        expectedError:
          'Surface definition "broken-surface-invalid-settings" creates invalid default settings.',
        verifyCleanIsolation: {
          absentSurfaceVariantIds: ["broken-surface-invalid-settings"],
        },
      });

      assertHostExtensionPackRejection({
        createPacks: () => [createBrokenSurfaceFactoryHostPack("fixed-children-mismatch")],
        expectedError:
          'Surface definition "broken-surface-fixed-children-mismatch" createSurface result does not match its declared fixedChildren signature.',
        verifyCleanIsolation: {
          absentSurfaceVariantIds: ["broken-surface-fixed-children-mismatch"],
        },
      });

      assertHostExtensionPackRejection({
        createPacks: () => [createBrokenSurfaceFactoryHostPack("wrong-variant")],
        expectedError:
          'Surface definition "broken-surface-wrong-variant" must create its own persisted surface variant.',
        verifyCleanIsolation: {
          absentSurfaceVariantIds: ["broken-surface-wrong-variant"],
        },
      });

      assertHostExtensionPackRejection({
        createPacks: () => [createBrokenCatalogueCollisionHostPack()],
        expectedError:
          'Surface catalogue position "content:9960" is already registered by "host-collision-first".',
        verifyCleanIsolation: {
          absentSurfaceVariantIds: ["host-collision-first", "host-collision-second"],
        },
      });

      assertHostExtensionPackRejection({
        createPacks: () => [createBrokenReservedNameHostPack()],
        expectedError:
          'Scaffold authoring Block extension name "unavailable_block" is reserved for unavailable-content compatibility.',
        verifyCleanIsolation: {
          absentBlockNodeTypes: ["unavailable_block"],
          absentBlockInsertIds: ["host-reserved-unavailable"],
        },
      });
    });
  });
});

function createMultiSurfaceSlideshowDocument(ids: {
  readonly coreSlide: string;
  readonly coreRegion: string;
  readonly coreLayer: string;
  readonly coreParagraph: string;
  readonly block: string;
  readonly layout: string;
  readonly layoutSection: string;
  readonly layoutLayer: string;
  readonly layoutParagraph: string;
  readonly slide: string;
  readonly slideRegion: string;
  readonly slideLayer: string;
  readonly slideParagraph: string;
  readonly splitSlide: string;
  readonly splitPrimaryRegion: string;
  readonly splitPrimaryLayer: string;
  readonly splitPrimaryParagraph: string;
  readonly splitAsideRegion: string;
  readonly splitAsideLayer: string;
  readonly splitAsideParagraph: string;
}): JSONContent {
  const base = createHostPackSlideshowDocument(ids);
  const courseDocument = base.content?.[0];
  if (!courseDocument?.content) {
    throw new Error("Expected slideshow courseDocument content.");
  }

  courseDocument.content = [
    ...courseDocument.content,
    {
      type: "surface",
      attrs: {
        id: ids.splitSlide,
        variant: HOST_SECOND_SURFACE_IDS.slideVariantId,
        settings: { splitRatio: "balanced" },
      },
      content: [
        {
          type: "region",
          attrs: { id: ids.splitPrimaryRegion, role: "primary" },
          content: [
            {
              type: "layer",
              attrs: { id: ids.splitPrimaryLayer },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: ids.splitPrimaryParagraph },
                  content: [{ type: "text", text: HOST_SECOND_SURFACE_IDS.primaryDefaultText }],
                },
              ],
            },
          ],
        },
        {
          type: "region",
          attrs: { id: ids.splitAsideRegion, role: "aside" },
          content: [
            {
              type: "layer",
              attrs: { id: ids.splitAsideLayer },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: ids.splitAsideParagraph },
                  content: [{ type: "text", text: HOST_SECOND_SURFACE_IDS.asideDefaultText }],
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  return base;
}

function createHostPackSlideshowDocument(ids: {
  readonly coreSlide: string;
  readonly coreRegion: string;
  readonly coreLayer: string;
  readonly coreParagraph: string;
  readonly block: string;
  readonly layout: string;
  readonly layoutSection: string;
  readonly layoutLayer: string;
  readonly layoutParagraph: string;
  readonly slide: string;
  readonly slideRegion: string;
  readonly slideLayer: string;
  readonly slideParagraph: string;
}): JSONContent {
  const base = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId: ids.coreSlide,
    initialCourseSectionTitle: "Host Pack Section",
  });
  const courseDocument = base.content?.[0];
  if (!courseDocument?.content) {
    throw new Error("Expected slideshow courseDocument content.");
  }

  const courseSection = requirePresent(courseDocument.content[0]);
  courseDocument.content = [
    courseSection,
    {
      type: "surface",
      attrs: {
        id: ids.coreSlide,
        variant: "slide-content",
        settings: {
          header: { enabled: false },
          footer: { enabled: false },
          slideTitle: { enabled: true },
        },
      },
      content: [
        {
          type: "slide_title",
          attrs: { id: EmbeddedNodeIdSchema.parse("hosttitl0001") },
          content: [{ type: "text", text: "Core slide with host children" }],
        },
        {
          type: "region",
          attrs: { id: ids.coreRegion, role: "main" },
          content: [
            {
              type: "layer",
              attrs: { id: ids.coreLayer },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: ids.coreParagraph },
                  content: [{ type: "text", text: "Core intro paragraph" }],
                },
                {
                  type: HOST_EXTENSION_PACK_IDS.blockNodeType,
                  attrs: {
                    id: ids.block,
                    data: { label: HOST_EXTENSION_PACK_IDS.blockDefaultLabel },
                  },
                },
                {
                  type: "layout",
                  attrs: {
                    id: ids.layout,
                    variant: HOST_EXTENSION_PACK_IDS.layoutId,
                    options: {},
                  },
                  content: [
                    {
                      type: "section",
                      attrs: {
                        id: ids.layoutSection,
                        role: "host-panel",
                        label: "Panel 1",
                        options: {},
                      },
                      content: [
                        {
                          type: "layer",
                          attrs: { id: ids.layoutLayer },
                          content: [
                            {
                              type: "paragraph",
                              attrs: { id: ids.layoutParagraph },
                              content: [
                                { type: "text", text: HOST_EXTENSION_PACK_IDS.layoutDefaultText },
                              ],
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
        },
      ],
    },
    {
      type: "surface",
      attrs: {
        id: ids.slide,
        variant: HOST_EXTENSION_PACK_IDS.slideVariantId,
        settings: { tone: "calm" },
      },
      content: [
        {
          type: "region",
          attrs: { id: ids.slideRegion, role: "main" },
          content: [
            {
              type: "layer",
              attrs: { id: ids.slideLayer },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: ids.slideParagraph },
                  content: [{ type: "text", text: HOST_EXTENSION_PACK_IDS.slideDefaultText }],
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  return base;
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
