import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BEGINNING_READING_POSITION,
  clampPresentationLayerReadingPosition,
  createPresentationLayerReadingState,
  diffEffectiveActiveLayers,
  resolveEffectiveActiveLayers,
  type PresentationLayerVisibilityDescriptor,
} from "./presentation-layer-reading-state";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const REGION_ID = EmbeddedNodeIdSchema.parse("region000001");
const SECTION_ID = EmbeddedNodeIdSchema.parse("section00001");
const LEFT_CELL_ID = EmbeddedNodeIdSchema.parse("cell00000001");
const RIGHT_CELL_ID = EmbeddedNodeIdSchema.parse("cell00000002");

const REGION_LAYER_A = EmbeddedNodeIdSchema.parse("layer0000001");
const REGION_LAYER_B = EmbeddedNodeIdSchema.parse("layer0000002");
const SECTION_LAYER_A = EmbeddedNodeIdSchema.parse("slayer000001");
const SECTION_LAYER_B = EmbeddedNodeIdSchema.parse("slayer000002");
const LEFT_CELL_LAYER_A = EmbeddedNodeIdSchema.parse("clayer000001");
const LEFT_CELL_LAYER_B = EmbeddedNodeIdSchema.parse("clayer000002");
const RIGHT_CELL_LAYER_C = EmbeddedNodeIdSchema.parse("clayer000003");
const RIGHT_CELL_LAYER_D = EmbeddedNodeIdSchema.parse("clayer000004");

describe("PresentationLayerReadingState", () => {
  it("starts at beginning on first entry, captures per owner/Layer, restores clamped on revisit, and isolates siblings", () => {
    const state = createPresentationLayerReadingState(SURFACE_ID);
    const bounds = { scrollHeight: 800, clientHeight: 300, scrollWidth: 400, clientWidth: 400 };

    expect(state.surfaceId).toBe(SURFACE_ID);
    expect(state.getRunGeneration()).toBe(1);
    expect(state.has(REGION_ID, REGION_LAYER_A)).toBe(false);
    expect(state.resolveEntry(REGION_ID, REGION_LAYER_A, bounds)).toEqual({
      kind: "first-entry",
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      position: BEGINNING_READING_POSITION,
    });

    // Capture Region Layer A and sibling Cells independently.
    expect(state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: 240, scrollLeft: 0 })).toEqual({
      scrollTop: 240,
      scrollLeft: 0,
    });
    state.capture(LEFT_CELL_ID, LEFT_CELL_LAYER_A, { scrollTop: 320, scrollLeft: 25 });
    state.capture(RIGHT_CELL_ID, RIGHT_CELL_LAYER_C, { scrollTop: 110, scrollLeft: 0 });

    // First entry into sibling Layer B starts at beginning while Layer A stays captured.
    expect(state.resolveEntry(REGION_ID, REGION_LAYER_B, bounds)).toEqual({
      kind: "first-entry",
      ownerId: REGION_ID,
      layerId: REGION_LAYER_B,
      position: BEGINNING_READING_POSITION,
    });

    // Unclamped revisit restores exact saved coordinates.
    expect(state.resolveEntry(REGION_ID, REGION_LAYER_A, bounds)).toEqual({
      kind: "restored",
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      requested: { scrollTop: 240, scrollLeft: 0 },
      applied: { scrollTop: 240, scrollLeft: 0 },
      clamped: false,
    });

    // Clamped revisit when viewport grows or content shrinks clamps both axes safely.
    expect(
      state.resolveEntry(LEFT_CELL_ID, LEFT_CELL_LAYER_A, {
        scrollHeight: 420,
        clientHeight: 300,
        scrollWidth: 410,
        clientWidth: 400,
      }),
    ).toEqual({
      kind: "restored",
      ownerId: LEFT_CELL_ID,
      layerId: LEFT_CELL_LAYER_A,
      requested: { scrollTop: 320, scrollLeft: 25 },
      applied: { scrollTop: 120, scrollLeft: 10 },
      clamped: true,
    });

    // Sibling Right Cell remains untouched.
    expect(state.get(RIGHT_CELL_ID, RIGHT_CELL_LAYER_C)).toEqual({
      scrollTop: 110,
      scrollLeft: 0,
    });

    // Fill-mode (non-overflowing) bounds clamp cleanly to 0 without error.
    expect(
      clampPresentationLayerReadingPosition(
        { scrollTop: 180, scrollLeft: 40 },
        { scrollHeight: 300, clientHeight: 320, scrollWidth: 200, clientWidth: 220 },
      ),
    ).toEqual({
      applied: { scrollTop: 0, scrollLeft: 0 },
      clamped: true,
    });

    state.dispose();
  });

  it("clears all transient reading memory and advances run generation on restart", () => {
    const state = createPresentationLayerReadingState(SURFACE_ID);
    const bounds = { scrollHeight: 800, clientHeight: 300, scrollWidth: 400, clientWidth: 400 };

    state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: 180, scrollLeft: 0 });
    state.capture(SECTION_ID, SECTION_LAYER_B, { scrollTop: 95, scrollLeft: 0 });
    expect(state.getRunGeneration()).toBe(1);

    state.resetRun();

    expect(state.getRunGeneration()).toBe(2);
    expect(state.has(REGION_ID, REGION_LAYER_A)).toBe(false);
    expect(state.has(SECTION_ID, SECTION_LAYER_B)).toBe(false);
    expect(state.resolveEntry(REGION_ID, REGION_LAYER_A, bounds)).toEqual({
      kind: "first-entry",
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      position: BEGINNING_READING_POSITION,
    });
    expect(state.resolveEntry(SECTION_ID, SECTION_LAYER_B, bounds)).toEqual({
      kind: "first-entry",
      ownerId: SECTION_ID,
      layerId: SECTION_LAYER_B,
      position: BEGINNING_READING_POSITION,
    });

    state.dispose();
  });

  it("returns reason-specific expected capture errors without mutating stored positions", () => {
    const state = createPresentationLayerReadingState(SURFACE_ID);
    state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: 150, scrollLeft: 0 });

    const hiddenResult = state.captureVisible({
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      effectivelyVisible: false,
      position: { scrollTop: 0, scrollLeft: 0 },
    });
    expect(hiddenResult.isErr()).toBe(true);
    if (hiddenResult.isErr()) {
      expect(hiddenResult.error).toEqual({
        reason: "layer-not-effectively-visible",
        ownerId: REGION_ID,
        layerId: REGION_LAYER_A,
      });
    }
    expect(state.get(REGION_ID, REGION_LAYER_A)).toEqual({ scrollTop: 150, scrollLeft: 0 });

    const noScrollboxResult = state.captureVisible({
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      effectivelyVisible: true,
      position: null,
    });
    expect(noScrollboxResult.isErr()).toBe(true);
    if (noScrollboxResult.isErr()) {
      expect(noScrollboxResult.error).toEqual({
        reason: "scroll-container-unavailable",
        ownerId: REGION_ID,
        layerId: REGION_LAYER_A,
      });
    }
    expect(state.get(REGION_ID, REGION_LAYER_A)).toEqual({ scrollTop: 150, scrollLeft: 0 });

    const visibleResult = state.captureVisible({
      ownerId: REGION_ID,
      layerId: REGION_LAYER_A,
      effectivelyVisible: true,
      position: { scrollTop: 210, scrollLeft: 12 },
    });
    expect(visibleResult.isOk()).toBe(true);
    if (visibleResult.isOk()) {
      expect(visibleResult.value).toEqual({ scrollTop: 210, scrollLeft: 12 });
    }
    expect(state.get(REGION_ID, REGION_LAYER_A)).toEqual({ scrollTop: 210, scrollLeft: 12 });

    state.dispose();
  });

  it("throws on broken invariants including invalid coordinates, invalid bounds, and use after dispose", () => {
    const state = createPresentationLayerReadingState(SURFACE_ID);

    expect(() =>
      state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: -1, scrollLeft: 0 }),
    ).toThrow(/finite and non-negative/);
    expect(() =>
      state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: Number.NaN, scrollLeft: 0 }),
    ).toThrow(/finite and non-negative/);
    expect(() =>
      state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: 0, scrollLeft: Infinity }),
    ).toThrow(/finite and non-negative/);
    expect(() =>
      state.resolveEntry(REGION_ID, REGION_LAYER_A, {
        scrollHeight: -10,
        clientHeight: 200,
        scrollWidth: 200,
        clientWidth: 200,
      }),
    ).toThrow(/scroll bounds must be finite and non-negative/);

    state.dispose();
    expect(() => state.dispose()).not.toThrow();
    expect(() => state.getRunGeneration()).toThrow(/disposed/);
    expect(() => state.get(REGION_ID, REGION_LAYER_A)).toThrow(/disposed/);
    expect(() => state.has(REGION_ID, REGION_LAYER_A)).toThrow(/disposed/);
    expect(() =>
      state.capture(REGION_ID, REGION_LAYER_A, { scrollTop: 10, scrollLeft: 0 }),
    ).toThrow(/disposed/);
    expect(() => state.resetRun()).toThrow(/disposed/);
  });
});

describe("resolveEffectiveActiveLayers & diffEffectiveActiveLayers", () => {
  it("masks descendants under inactive ancestor Layers or hidden feature containers and computes outermost-first transitions", () => {
    const descriptors: readonly PresentationLayerVisibilityDescriptor[] = [
      descriptor(REGION_ID, REGION_LAYER_A, [], false, true),
      descriptor(REGION_ID, REGION_LAYER_B, [], false, false),
      descriptor(LEFT_CELL_ID, LEFT_CELL_LAYER_A, [REGION_LAYER_B], false, true),
      descriptor(LEFT_CELL_ID, LEFT_CELL_LAYER_B, [REGION_LAYER_B], false, false),
      descriptor(RIGHT_CELL_ID, RIGHT_CELL_LAYER_C, [REGION_LAYER_B], false, true),
      descriptor(RIGHT_CELL_ID, RIGHT_CELL_LAYER_D, [REGION_LAYER_B], false, false),
      descriptor(SECTION_ID, SECTION_LAYER_A, [REGION_LAYER_B], true, true),
      descriptor(SECTION_ID, SECTION_LAYER_B, [REGION_LAYER_B], true, false),
    ];

    // While Region is on Layer A, nested Cells under Region Layer B are NOT effectively active.
    const atRegionA = resolveEffectiveActiveLayers(
      descriptors,
      new Map<EmbeddedNodeId, EmbeddedNodeId>([
        [REGION_ID, REGION_LAYER_A],
        [LEFT_CELL_ID, LEFT_CELL_LAYER_A],
        [RIGHT_CELL_ID, RIGHT_CELL_LAYER_C],
        [SECTION_ID, SECTION_LAYER_A],
      ]),
    );
    expect([...atRegionA.entries()]).toEqual([[REGION_ID, REGION_LAYER_A]]);

    // Cutting Region A -> B exposes Region B and both Cells (not feature-hidden Section).
    const atRegionB = resolveEffectiveActiveLayers(
      descriptors,
      new Map<EmbeddedNodeId, EmbeddedNodeId>([
        [REGION_ID, REGION_LAYER_B],
        [LEFT_CELL_ID, LEFT_CELL_LAYER_A],
        [RIGHT_CELL_ID, RIGHT_CELL_LAYER_C],
        [SECTION_ID, SECTION_LAYER_A],
      ]),
    );
    expect([...atRegionB.entries()]).toEqual([
      [REGION_ID, REGION_LAYER_B],
      [LEFT_CELL_ID, LEFT_CELL_LAYER_A],
      [RIGHT_CELL_ID, RIGHT_CELL_LAYER_C],
    ]);

    // Cutting Left Cell A -> B leaves Region B and sibling Right Cell C untouched!
    const afterLeftCut = resolveEffectiveActiveLayers(
      descriptors,
      new Map<EmbeddedNodeId, EmbeddedNodeId>([
        [REGION_ID, REGION_LAYER_B],
        [LEFT_CELL_ID, LEFT_CELL_LAYER_B],
        [RIGHT_CELL_ID, RIGHT_CELL_LAYER_C],
        [SECTION_ID, SECTION_LAYER_A],
      ]),
    );
    const leftCutDiff = diffEffectiveActiveLayers(atRegionB, afterLeftCut);
    expect(leftCutDiff.leaving).toEqual([{ ownerId: LEFT_CELL_ID, layerId: LEFT_CELL_LAYER_A }]);
    expect(leftCutDiff.entering).toEqual([{ ownerId: LEFT_CELL_ID, layerId: LEFT_CELL_LAYER_B }]);
    expect(leftCutDiff.unchanged).toEqual([
      { ownerId: REGION_ID, layerId: REGION_LAYER_B },
      { ownerId: RIGHT_CELL_ID, layerId: RIGHT_CELL_LAYER_C },
    ]);

    // Simultaneous parent Region B -> A and child Left Cell B -> A marks outgoing B, Left B, Right C leaving
    // and ONLY Region A entering (child Left A is masked by inactive Region B).
    const simultaneousParentChildCut = resolveEffectiveActiveLayers(
      descriptors,
      new Map<EmbeddedNodeId, EmbeddedNodeId>([
        [REGION_ID, REGION_LAYER_A],
        [LEFT_CELL_ID, LEFT_CELL_LAYER_A],
        [RIGHT_CELL_ID, RIGHT_CELL_LAYER_D],
        [SECTION_ID, SECTION_LAYER_B],
      ]),
    );
    const parentCutDiff = diffEffectiveActiveLayers(afterLeftCut, simultaneousParentChildCut);
    expect(parentCutDiff.leaving).toEqual([
      { ownerId: REGION_ID, layerId: REGION_LAYER_B },
      { ownerId: LEFT_CELL_ID, layerId: LEFT_CELL_LAYER_B },
      { ownerId: RIGHT_CELL_ID, layerId: RIGHT_CELL_LAYER_C },
    ]);
    expect(parentCutDiff.entering).toEqual([{ ownerId: REGION_ID, layerId: REGION_LAYER_A }]);
    expect(parentCutDiff.unchanged).toEqual([]);
  });

  it("keeps duplicate Layer IDs, missing/cyclic ancestors, and broken owner exclusivity observable", () => {
    expect(() =>
      resolveEffectiveActiveLayers([
        descriptor(REGION_ID, REGION_LAYER_A, [], false, true),
        descriptor(REGION_ID, REGION_LAYER_A, [], false, false),
      ]),
    ).toThrow(/duplicate Layer/);

    expect(() =>
      resolveEffectiveActiveLayers([
        descriptor(LEFT_CELL_ID, LEFT_CELL_LAYER_A, [REGION_LAYER_B], false, true),
      ]),
    ).toThrow(/missing ancestor Layer/);

    expect(() =>
      resolveEffectiveActiveLayers([
        descriptor(REGION_ID, REGION_LAYER_A, [REGION_LAYER_A], false, true),
      ]),
    ).toThrow(/cyclic or duplicate ancestor/);

    expect(() =>
      resolveEffectiveActiveLayers([
        descriptor(REGION_ID, REGION_LAYER_A, [], false, true),
        descriptor(REGION_ID, REGION_LAYER_B, [], false, true),
      ]),
    ).toThrow(/multiple effectively active Layers/);
  });
});

function descriptor(
  ownerId: EmbeddedNodeId,
  layerId: EmbeddedNodeId,
  ancestorLayerIds: readonly EmbeddedNodeId[],
  ancestorFeatureHidden: boolean,
  domActive: boolean,
): PresentationLayerVisibilityDescriptor {
  return Object.freeze({
    ownerId,
    layerId,
    ancestorLayerIds: Object.freeze(ancestorLayerIds),
    ancestorFeatureHidden,
    domActive,
  });
}
