// @vitest-environment jsdom

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createScaffoldApplication } from "@scaffold/core/extensions";

import {
  HOST_EXTENSION_PACK_IDS,
  HOST_SECOND_SURFACE_IDS,
  collectJsonNodes,
  createBrokenBlockPayloadHostPack,
  createBrokenCatalogueCollisionHostPack,
  createBrokenLayoutVariantHostPack,
  createBrokenReservedNameHostPack,
  createBrokenSurfaceFactoryHostPack,
  createMultiSurfaceHostExtensionPack,
  createTestHostExtensionPack,
  findJsonNode,
} from "./fixtures/host-extension-pack-fixture";
import {
  assertHostExtensionPackAuthoringLifecycleConformance,
  assertHostExtensionPackCheckedCreationConformance,
  assertHostExtensionPackRejection,
} from "./testing/host-extension-pack-conformance";

describe("host extension pack authoring, preservation, and publication lifecycle", () => {
  it("supports checked creation, canonical save, re-establish, missing-pack preservation, and structured publication refusal", () => {
    const result = assertHostExtensionPackAuthoringLifecycleConformance({
      packs: [createTestHostExtensionPack()],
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
    });

    expect(result.savedBlockIds.size).toBe(1);
    expect(result.savedLayoutIds.size).toBe(1);
    expect(result.savedSurfaceIds.size).toBe(1);
  });

  it("proves a second host Surface variant passes the full E1 lifecycle without changing dispatch", () => {
    const result = assertHostExtensionPackAuthoringLifecycleConformance({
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
      coverSurfaceId: "hostcovr0002",
    });

    expect(result.savedSurfaceIds.size).toBe(2);
    const savedSplitSlide = findJsonNode(
      result.savedCanonical,
      (node) =>
        node.type === "surface" &&
        node.attrs?.["variant"] === HOST_SECOND_SURFACE_IDS.slideVariantId,
    );
    expect(savedSplitSlide).toBeDefined();
    expect(savedSplitSlide?.attrs?.["settings"]).toEqual({ splitRatio: "balanced" });

    const splitRegions = collectJsonNodes(savedSplitSlide, (node) => node.type === "region");
    expect(splitRegions.map((region) => region.attrs?.["role"])).toEqual(["primary", "aside"]);
    for (const region of splitRegions) {
      expect(EmbeddedNodeIdSchema.safeParse(region.attrs?.["id"]).success).toBe(true);
    }

    // Both Surface variants live in distinct catalogue sections without changing Surface dispatch.
    const slideshowEntries =
      result.hostApp.authoring.catalogues.surfaceCreation.forMode("slideshow");
    expect(
      slideshowEntries.find((entry) => entry.variantId === HOST_EXTENSION_PACK_IDS.slideVariantId)
        ?.catalogue.section,
    ).toBe("content");
    expect(
      slideshowEntries.find((entry) => entry.variantId === HOST_SECOND_SURFACE_IDS.slideVariantId)
        ?.catalogue.section,
    ).toBe("image");
  });

  describe("broken host extension packs", () => {
    it("rejects broken Surface factories, catalogue collisions, and reserved node names without leaking state", () => {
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

    it("catches broken dormant Block and Layout factories through the reusable E1 conformance check", () => {
      const coreApp = createScaffoldApplication();

      // Block insert.content() is dormant during composition, so composition succeeds
      // and the reusable checked-creation conformance check catches the invalid data payload.
      const brokenBlockApp = createScaffoldApplication({
        packs: [createBrokenBlockPayloadHostPack()],
      });
      expect(() =>
        assertHostExtensionPackCheckedCreationConformance({
          hostApp: brokenBlockApp,
          coreApp,
          expected: {
            blocks: [
              {
                nodeType: "broken_payload_badge",
                insertId: "broken-payload-badge",
              },
            ],
          },
        }),
      ).toThrow();

      // Layout createContent() is dormant during composition, so composition succeeds
      // and the reusable checked-creation conformance check catches the mismatched variant.
      const brokenLayoutApp = createScaffoldApplication({
        packs: [createBrokenLayoutVariantHostPack()],
      });
      expect(() =>
        assertHostExtensionPackCheckedCreationConformance({
          hostApp: brokenLayoutApp,
          coreApp,
          expected: {
            layouts: [{ id: "broken-variant-layout" }],
          },
        }),
      ).toThrow();
    });
  });
});
