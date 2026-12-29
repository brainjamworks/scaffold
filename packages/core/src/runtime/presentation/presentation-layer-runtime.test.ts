// @vitest-environment happy-dom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  DocumentItemActivation,
  DocumentItemLocation,
  DocumentTreeItem,
  DocumentTreeSnapshot,
} from "@/document/model/document-tree";
import {
  createSemanticActivationRegistry,
  type SemanticActivationRequest,
} from "@/document/semantic-target-interaction";

import {
  createPresentationLayerRuntime,
  PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE,
  type PresentationLayerRuntime,
} from "./presentation-layer-runtime";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const OWNER_ID = EmbeddedNodeIdSchema.parse("region000001");
const OTHER_OWNER_ID = EmbeddedNodeIdSchema.parse("region000002");
const LAYER_A_ID = EmbeddedNodeIdSchema.parse("layer0000001");
const LAYER_B_ID = EmbeddedNodeIdSchema.parse("layer0000002");

afterEach(() => {
  document.body.replaceChildren();
});

describe("PresentationLayerRuntime", () => {
  it("withholds the outgoing composition before exposing the incoming composition", async () => {
    const surface = document.createElement("section");
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    surface.append(layerA, layerB);
    document.body.append(surface);
    const runtime = createTestRuntime();
    const listener = vi.fn();
    runtime.subscribe(listener);
    const mutations: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state") {
          const target = record.target;
          if (!(target instanceof HTMLElement))
            throw new Error("Expected an HTML mutation target.");
          mutations.push(requirePresent(target.dataset["layerId"]));
        }
      }
    });
    observer.observe(surface, { attributes: true, subtree: true });

    runtime.createApplicationPort(surface).applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    await Promise.resolve();

    expect(mutations).toEqual([LAYER_A_ID, LAYER_B_ID]);
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);
    expect(runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBe(LAYER_B_ID);
    expect(listener).toHaveBeenCalledOnce();
    observer.disconnect();
  });

  it("retains a projected choice for an unmounted owner and avoids duplicate publication", () => {
    const surface = document.createElement("section");
    document.body.append(surface);
    const runtime = createTestRuntime();
    const listener = vi.fn();
    runtime.subscribe(listener);
    const application = runtime.createApplicationPort(surface);
    const selected = new Map([[OTHER_OWNER_ID, LAYER_A_ID]]);

    application.applySelection(scene(selected));
    application.applySelection(scene(selected));

    expect(runtime.getSelectedLayerId(SURFACE_ID, OTHER_OWNER_ID)).toBe(LAYER_A_ID);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("keeps an owner mismatch observable without partially changing selection", () => {
    const surface = document.createElement("section");
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    surface.append(layerA);
    document.body.append(surface);
    const runtime = createTestRuntime();

    expect(() =>
      runtime
        .createApplicationPort(surface)
        .applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]]))),
    ).toThrow(/not mounted beneath runtime owner/);
    expect(runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBeUndefined();
    expectLayerState(layerA, true);
  });

  it("keeps duplicate mounted Layer identities and use-after-dispose observable", () => {
    const surface = document.createElement("section");
    surface.append(
      layerElement(OWNER_ID, LAYER_A_ID, true),
      layerElement(OTHER_OWNER_ID, LAYER_A_ID, false),
    );
    document.body.append(surface);
    const runtime = createTestRuntime();
    const application = runtime.createApplicationPort(surface);

    expect(() => application.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])))).toThrow(
      /duplicate mounted Layer/,
    );

    runtime.dispose();
    expect(() => application.applySelection(scene(new Map()))).toThrow(/disposed/);
    expect(() => application.dispose()).not.toThrow();
  });

  it("clears Surface selection on port disposal and restores initial selection without exposing inactive content", async () => {
    const surface = document.createElement("section");
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    surface.append(layerA, layerB);
    document.body.append(surface);
    const harness = semanticHarness(regionSemantics([LAYER_A_ID, LAYER_B_ID]), LAYER_A_ID);
    const listener = vi.fn();
    harness.runtime.subscribe(listener);
    const port = harness.runtime.createApplicationPort(surface);
    const resolution = harness.registry.resolve(OWNER_ID);
    if (resolution.kind !== "resolved") throw new Error("Expected the Region binding.");

    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);
    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBe(LAYER_B_ID);
    expect(listener).toHaveBeenCalledTimes(1);

    const mutations: Array<{ readonly layerId: string; readonly state: string | null }> = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state") {
          const target = record.target;
          if (!(target instanceof HTMLElement))
            throw new Error("Expected an HTML mutation target.");
          mutations.push({
            layerId: requirePresent(target.dataset["layerId"]),
            state: target.getAttribute("data-layer-state"),
          });
        }
      }
    });
    observer.observe(surface, { attributes: true, subtree: true });

    port.dispose();
    port.dispose();
    await Promise.resolve();
    observer.disconnect();

    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(mutations).toEqual([
      { layerId: LAYER_B_ID, state: "inactive" },
      { layerId: LAYER_A_ID, state: "active" },
    ]);
    expectLayerState(layerA, true);
    expectLayerState(layerB, false);
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_A_ID))).resolves.toEqual({
      kind: "already-visible",
      ownerId: OWNER_ID,
      childId: LAYER_A_ID,
    });
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_B_ID))).resolves.toEqual({
      kind: "refused",
      ownerId: OWNER_ID,
      childId: LAYER_B_ID,
      reason: "hidden-layer-ancestor",
    });
    expect(() => port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])))).toThrow(
      /application port has been disposed/,
    );
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("applies selection to a remounted root even when the selection matches prior state", async () => {
    const firstRoot = document.createElement("section");
    firstRoot.append(
      layerElement(OWNER_ID, LAYER_A_ID, true),
      layerElement(OWNER_ID, LAYER_B_ID, false),
    );
    const remountedRoot = document.createElement("section");
    const remountedLayerA = layerElement(OWNER_ID, LAYER_A_ID, false);
    const remountedLayerB = layerElement(OWNER_ID, LAYER_B_ID, true);
    remountedRoot.append(remountedLayerA, remountedLayerB);
    document.body.append(firstRoot, remountedRoot);

    const harness = semanticHarness(regionSemantics([LAYER_A_ID, LAYER_B_ID]), LAYER_A_ID);
    const listener = vi.fn();
    harness.runtime.subscribe(listener);
    const firstPort = harness.runtime.createApplicationPort(firstRoot);
    firstPort.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(listener).toHaveBeenCalledTimes(1);

    const mutations: Array<{ readonly layerId: string; readonly state: string | null }> = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === "data-layer-state") {
          const target = record.target;
          if (!(target instanceof HTMLElement))
            throw new Error("Expected an HTML mutation target.");
          mutations.push({
            layerId: requirePresent(target.dataset["layerId"]),
            state: target.getAttribute("data-layer-state"),
          });
        }
      }
    });
    observer.observe(remountedRoot, { attributes: true, subtree: true });

    const remountedPort = harness.runtime.createApplicationPort(remountedRoot);
    remountedPort.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    await Promise.resolve();
    observer.disconnect();

    expect(mutations).toEqual([
      { layerId: LAYER_B_ID, state: "inactive" },
      { layerId: LAYER_A_ID, state: "active" },
    ]);
    expectLayerState(remountedLayerA, true);
    expectLayerState(remountedLayerB, false);
    expect(listener).toHaveBeenCalledTimes(1);
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("prevents stale port disposal from clearing a newer application on the same Surface", () => {
    const surface = document.createElement("section");
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    surface.append(layerA, layerB);
    document.body.append(surface);

    const harness = semanticHarness(regionSemantics([LAYER_A_ID, LAYER_B_ID]), LAYER_A_ID);
    const listener = vi.fn();
    harness.runtime.subscribe(listener);
    const stalePort = harness.runtime.createApplicationPort(surface);
    stalePort.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);

    const newerPort = harness.runtime.createApplicationPort(surface);
    newerPort.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    const callsBeforeStaleDispose = listener.mock.calls.length;

    stalePort.clear();
    stalePort.dispose();

    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBe(LAYER_B_ID);
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);
    expect(listener).toHaveBeenCalledTimes(callsBeforeStaleDispose);

    newerPort.dispose();
    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBeUndefined();
    expectLayerState(layerA, true);
    expectLayerState(layerB, false);
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("re-applies when Layer DOM elements are replaced inside the same Surface root", () => {
    const surface = document.createElement("section");
    const initialA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const initialB = layerElement(OWNER_ID, LAYER_B_ID, false);
    surface.append(initialA, initialB);
    document.body.append(surface);
    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);

    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expectLayerState(initialA, true);
    expectLayerState(initialB, false);

    const replacedA = layerElement(OWNER_ID, LAYER_A_ID, false);
    const replacedB = layerElement(OWNER_ID, LAYER_B_ID, true);
    surface.replaceChildren(replacedA, replacedB);

    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expectLayerState(replacedA, true);
    expectLayerState(replacedB, false);
    runtime.dispose();
  });

  it("keeps Surface identity changes on one application port observable", () => {
    const surface = document.createElement("section");
    document.body.append(surface);
    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);
    const otherSurfaceId = EmbeddedNodeIdSchema.parse("surface00002");

    port.applySelection(scene(new Map([[OTHER_OWNER_ID, LAYER_A_ID]])));
    expect(() =>
      port.applySelection({
        surfaceId: otherSurfaceId,
        selectedLayerByOwnerId: new Map([[OTHER_OWNER_ID, LAYER_A_ID]]),
      }),
    ).toThrow(/cannot change Surface identity/);
    runtime.dispose();
  });

  it("passes the selected Region relationship and refuses the hidden Layer without changing it", async () => {
    const surface = document.createElement("section");
    surface.append(
      layerElement(OWNER_ID, LAYER_A_ID, true),
      layerElement(OWNER_ID, LAYER_B_ID, false),
    );
    document.body.append(surface);
    const harness = semanticHarness(regionSemantics([LAYER_A_ID, LAYER_B_ID]), LAYER_A_ID);
    const resolution = harness.registry.resolve(OWNER_ID);
    if (resolution.kind !== "resolved") throw new Error("Expected the Region binding.");

    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_A_ID))).resolves.toEqual({
      kind: "already-visible",
      ownerId: OWNER_ID,
      childId: LAYER_A_ID,
    });
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_B_ID))).resolves.toEqual({
      kind: "refused",
      ownerId: OWNER_ID,
      childId: LAYER_B_ID,
      reason: "hidden-layer-ancestor",
    });
    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, OWNER_ID)).toBeUndefined();

    harness.runtime
      .createApplicationPort(surface)
      .applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_B_ID))).resolves.toEqual({
      kind: "already-visible",
      ownerId: OWNER_ID,
      childId: LAYER_B_ID,
    });
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_A_ID))).resolves.toEqual({
      kind: "refused",
      ownerId: OWNER_ID,
      childId: LAYER_A_ID,
      reason: "hidden-layer-ancestor",
    });
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("retains reason-specific semantic failures and observable binding invariants", async () => {
    const harness = semanticHarness(regionSemantics([LAYER_A_ID]), LAYER_A_ID);
    const resolution = harness.registry.resolve(OWNER_ID);
    if (resolution.kind !== "resolved") throw new Error("Expected the Region binding.");

    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_B_ID))).resolves.toEqual({
      kind: "unavailable",
      ownerId: OWNER_ID,
      childId: LAYER_B_ID,
      reason: "child-missing",
    });
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      resolution.binding.activate(request(OWNER_ID, LAYER_A_ID, aborted.signal)),
    ).resolves.toEqual({ kind: "interrupted", ownerId: OWNER_ID, childId: LAYER_A_ID });
    await expect(
      resolution.binding.activate(
        request(OWNER_ID, LAYER_A_ID, undefined, {
          ownerId: OTHER_OWNER_ID,
          childId: LAYER_A_ID,
          ownerKind: "region",
        }),
      ),
    ).rejects.toThrow(
      `Runtime Layer binding for "${OWNER_ID}" received owner "${OTHER_OWNER_ID}".`,
    );
    await expect(
      resolution.binding.activate(
        request(OWNER_ID, LAYER_A_ID, undefined, {
          ownerId: OWNER_ID,
          childId: LAYER_A_ID,
          ownerKind: "cell",
        }),
      ),
    ).rejects.toThrow(/received owner kind "cell"/);

    harness.semantics.current = emptySemantics();
    await expect(resolution.binding.activate(request(OWNER_ID, LAYER_A_ID))).resolves.toEqual({
      kind: "unavailable",
      ownerId: OWNER_ID,
      childId: LAYER_A_ID,
      reason: "owner-unmounted",
    });
    harness.runtime.reconcileSemanticOwners();
    expect(harness.registry.resolve(OWNER_ID)).toEqual({
      kind: "unavailable",
      ownerId: OWNER_ID,
      reason: "owner-unmounted",
    });
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("binds Section Layer owners without forcing hidden Layers open and keeps owner kind invariants observable", async () => {
    const sectionOwnerId = EmbeddedNodeIdSchema.parse("section00001");
    const sectionLayerA = EmbeddedNodeIdSchema.parse("slayer000001");
    const sectionLayerB = EmbeddedNodeIdSchema.parse("slayer000002");
    const surface = document.createElement("section");
    const layerAEl = layerElement(sectionOwnerId, sectionLayerA, true);
    const layerBEl = layerElement(sectionOwnerId, sectionLayerB, false);
    surface.append(layerAEl, layerBEl);
    document.body.append(surface);

    const harness = semanticHarness(
      ownerSemantics(sectionOwnerId, "layout-section", [sectionLayerA, sectionLayerB]),
      sectionLayerA,
    );
    const resolution = harness.registry.resolve(sectionOwnerId);
    if (resolution.kind !== "resolved") throw new Error("Expected the Section Layer binding.");

    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerA, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerA,
          ownerKind: "section",
        }),
      ),
    ).resolves.toEqual({
      kind: "already-visible",
      ownerId: sectionOwnerId,
      childId: sectionLayerA,
    });
    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerB, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerB,
          ownerKind: "section",
        }),
      ),
    ).resolves.toEqual({
      kind: "refused",
      ownerId: sectionOwnerId,
      childId: sectionLayerB,
      reason: "hidden-layer-ancestor",
    });
    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, sectionOwnerId)).toBeUndefined();

    const port = harness.runtime.createApplicationPort(surface);
    port.applySelection(scene(new Map([[sectionOwnerId, sectionLayerB]])));
    expectLayerState(layerAEl, false);
    expectLayerState(layerBEl, true);
    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerB, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerB,
          ownerKind: "section",
        }),
      ),
    ).resolves.toEqual({
      kind: "already-visible",
      ownerId: sectionOwnerId,
      childId: sectionLayerB,
    });
    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerA, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerA,
          ownerKind: "section",
        }),
      ),
    ).resolves.toEqual({
      kind: "refused",
      ownerId: sectionOwnerId,
      childId: sectionLayerA,
      reason: "hidden-layer-ancestor",
    });

    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerA, undefined, {
          ownerId: OTHER_OWNER_ID,
          childId: sectionLayerA,
          ownerKind: "section",
        }),
      ),
    ).rejects.toThrow(
      `Runtime Layer binding for "${sectionOwnerId}" received owner "${OTHER_OWNER_ID}".`,
    );

    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerA, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerA,
          ownerKind: "region",
        }),
      ),
    ).rejects.toThrow(/received owner kind "region"/);

    port.dispose();
    expectLayerState(layerAEl, true);
    expectLayerState(layerBEl, false);

    harness.semantics.current = ownerSemantics(sectionOwnerId, "region", [sectionLayerA]);
    await expect(
      resolution.binding.activate(
        request(sectionOwnerId, sectionLayerA, undefined, {
          ownerId: sectionOwnerId,
          childId: sectionLayerA,
          ownerKind: "section",
        }),
      ),
    ).rejects.toThrow(`Runtime Section Layer owner "${sectionOwnerId}" changed kind to "region".`);
    expect(() => harness.runtime.reconcileSemanticOwners()).toThrow(
      /changed kind from "section" to "region"/,
    );

    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("binds Cell Layer owners without forcing hidden Layers open across origins and keeps owner kind invariants observable", async () => {
    const cellOwnerId = EmbeddedNodeIdSchema.parse("cell00000001");
    const cellLayerA = EmbeddedNodeIdSchema.parse("clayer000001");
    const cellLayerB = EmbeddedNodeIdSchema.parse("clayer000002");
    const surface = document.createElement("section");
    const layerAEl = layerElement(cellOwnerId, cellLayerA, true);
    const layerBEl = layerElement(cellOwnerId, cellLayerB, false);
    surface.append(layerAEl, layerBEl);
    document.body.append(surface);

    const harness = semanticHarness(
      ownerSemantics(cellOwnerId, "cell", [cellLayerA, cellLayerB]),
      cellLayerA,
    );
    const resolution = harness.registry.resolve(cellOwnerId);
    if (resolution.kind !== "resolved") throw new Error("Expected the Cell Layer binding.");

    for (const origin of [
      "configured-presentation",
      "learner-interaction-rule",
      "author-preview",
      "document-outline",
      "presentation-timeline",
    ] as const) {
      await expect(
        resolution.binding.activate({
          ...request(cellOwnerId, cellLayerA, undefined, {
            ownerId: cellOwnerId,
            childId: cellLayerA,
            ownerKind: "cell",
          }),
          origin,
        }),
      ).resolves.toEqual({
        kind: "already-visible",
        ownerId: cellOwnerId,
        childId: cellLayerA,
      });
      await expect(
        resolution.binding.activate({
          ...request(cellOwnerId, cellLayerB, undefined, {
            ownerId: cellOwnerId,
            childId: cellLayerB,
            ownerKind: "cell",
          }),
          origin,
        }),
      ).resolves.toEqual({
        kind: "refused",
        ownerId: cellOwnerId,
        childId: cellLayerB,
        reason: "hidden-layer-ancestor",
      });
    }
    expect(harness.runtime.getSelectedLayerId(SURFACE_ID, cellOwnerId)).toBeUndefined();

    const port = harness.runtime.createApplicationPort(surface);
    port.applySelection(scene(new Map([[cellOwnerId, cellLayerB]])));
    expectLayerState(layerAEl, false);
    expectLayerState(layerBEl, true);
    await expect(
      resolution.binding.activate(
        request(cellOwnerId, cellLayerB, undefined, {
          ownerId: cellOwnerId,
          childId: cellLayerB,
          ownerKind: "cell",
        }),
      ),
    ).resolves.toEqual({
      kind: "already-visible",
      ownerId: cellOwnerId,
      childId: cellLayerB,
    });
    await expect(
      resolution.binding.activate(
        request(cellOwnerId, cellLayerA, undefined, {
          ownerId: cellOwnerId,
          childId: cellLayerA,
          ownerKind: "cell",
        }),
      ),
    ).resolves.toEqual({
      kind: "refused",
      ownerId: cellOwnerId,
      childId: cellLayerA,
      reason: "hidden-layer-ancestor",
    });

    // Declared selectedLayerByOwnerId evaluates Cell Layer without mutating live DOM.
    await expect(
      resolution.binding.activate({
        ...request(cellOwnerId, cellLayerA, undefined, {
          ownerId: cellOwnerId,
          childId: cellLayerA,
          ownerKind: "cell",
        }),
        reachabilityOnly: true,
        selectedLayerByOwnerId: new Map([[cellOwnerId, cellLayerA]]),
      }),
    ).resolves.toEqual({
      kind: "already-visible",
      ownerId: cellOwnerId,
      childId: cellLayerA,
    });
    expectLayerState(layerAEl, false);
    expectLayerState(layerBEl, true);

    await expect(
      resolution.binding.activate(
        request(cellOwnerId, cellLayerA, undefined, {
          ownerId: OTHER_OWNER_ID,
          childId: cellLayerA,
          ownerKind: "cell",
        }),
      ),
    ).rejects.toThrow(
      `Runtime Layer binding for "${cellOwnerId}" received owner "${OTHER_OWNER_ID}".`,
    );

    await expect(
      resolution.binding.activate(
        request(cellOwnerId, cellLayerA, undefined, {
          ownerId: cellOwnerId,
          childId: cellLayerA,
          ownerKind: "section",
        }),
      ),
    ).rejects.toThrow(/Runtime Cell Layer binding .* received owner kind "section"/);

    port.dispose();
    expectLayerState(layerAEl, true);
    expectLayerState(layerBEl, false);

    harness.semantics.current = ownerSemantics(cellOwnerId, "region", [cellLayerA]);
    await expect(
      resolution.binding.activate(
        request(cellOwnerId, cellLayerA, undefined, {
          ownerId: cellOwnerId,
          childId: cellLayerA,
          ownerKind: "cell",
        }),
      ),
    ).rejects.toThrow(`Runtime Cell Layer owner "${cellOwnerId}" changed kind to "region".`);
    expect(() => harness.runtime.reconcileSemanticOwners()).toThrow(
      /changed kind from "cell" to "region"/,
    );

    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("evaluates declared selectedLayerByOwnerId without mutating DOM or listeners and rejects unknown declared Layers", async () => {
    const surface = document.createElement("section");
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    surface.append(layerA, layerB);
    document.body.append(surface);

    const harness = semanticHarness(regionSemantics([LAYER_A_ID, LAYER_B_ID]), LAYER_A_ID);
    const listener = vi.fn();
    harness.runtime.subscribe(listener);
    const port = harness.runtime.createApplicationPort(surface);
    // Live DOM is currently on Layer B.
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    listener.mockClear();

    const resolution = harness.registry.resolve(OWNER_ID);
    if (resolution.kind !== "resolved") throw new Error("Expected the Region binding.");

    // Declared track at an earlier cue says Layer A is active -> Layer A is reachable, Layer B refused, DOM stays on Layer B.
    const declaredAtCue = new Map([[OWNER_ID, LAYER_A_ID]]);
    await expect(
      resolution.binding.activate({
        ...request(OWNER_ID, LAYER_A_ID),
        reachabilityOnly: true,
        selectedLayerByOwnerId: declaredAtCue,
      }),
    ).resolves.toEqual({ kind: "already-visible", ownerId: OWNER_ID, childId: LAYER_A_ID });
    await expect(
      resolution.binding.activate({
        ...request(OWNER_ID, LAYER_B_ID),
        reachabilityOnly: true,
        selectedLayerByOwnerId: declaredAtCue,
      }),
    ).resolves.toEqual({
      kind: "refused",
      ownerId: OWNER_ID,
      childId: LAYER_B_ID,
      reason: "hidden-layer-ancestor",
    });
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);
    expect(listener).not.toHaveBeenCalled();

    // Unknown declared Layer ID for this owner remains an observable programming defect.
    const foreignLayerId = EmbeddedNodeIdSchema.parse("layer9999999");
    await expect(
      resolution.binding.activate({
        ...request(OWNER_ID, LAYER_A_ID),
        reachabilityOnly: true,
        selectedLayerByOwnerId: new Map([[OWNER_ID, foreignLayerId]]),
      }),
    ).rejects.toThrow(`does not own declared Layer "${foreignLayerId}"`);

    port.dispose();
    harness.runtime.dispose();
    harness.registry.dispose();
  });

  it("captures and restores clamped per-Layer reading positions on effective leave/revisit, preserves ticks and siblings, and resets on restart", () => {
    const surface = document.createElement("section");
    const regionA = ownerScrollBox("region", OWNER_ID, { scrollHeight: 800, clientHeight: 200 });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    regionA.scroll.append(layerA, layerB);

    const siblingLayerC = EmbeddedNodeIdSchema.parse("layer0000003");
    const regionB = ownerScrollBox("region", OTHER_OWNER_ID, {
      scrollHeight: 800,
      clientHeight: 200,
    });
    const layerC = layerElement(OTHER_OWNER_ID, siblingLayerC, true);
    regionB.scroll.append(layerC);

    surface.append(regionA.owner, regionB.owner);
    document.body.append(surface);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);

    // Initial entry begins at 0.
    regionA.scroll.scrollTop = 99;
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_A_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    expect(regionA.scroll.scrollTop).toBe(0);
    expect(regionB.scroll.scrollTop).toBe(0);

    // Learner scrolls both owners; repeated ticks do not reset either reading position.
    regionA.scroll.scrollTop = 300;
    regionB.scroll.scrollTop = 180;
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_A_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    expect(regionA.scroll.scrollTop).toBe(300);
    expect(regionB.scroll.scrollTop).toBe(180);

    // Cut OWNER_ID A -> B: captures A (300), begins B at 0, leaves sibling OTHER_OWNER_ID untouched (180).
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_B_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    expect(regionA.scroll.scrollTop).toBe(0);
    expect(regionB.scroll.scrollTop).toBe(180);

    // Shrink scrollHeight before revisiting A: restores clamped position (450 - 200 = 250).
    regionA.scroll.scrollTop = 120;
    regionA.setMetrics({ scrollHeight: 450, clientHeight: 200 });
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_A_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    expect(regionA.scroll.scrollTop).toBe(250);
    expect(regionB.scroll.scrollTop).toBe(180);

    // Restart clears transient reading memory and resets initial Layers to beginning (0).
    const restartToken = port.beginReposition?.("restart");
    port.resetReadingState?.();
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_A_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    if (restartToken) port.endReposition?.(restartToken, { applied: true, mode: "restart" });
    expect(regionA.scroll.scrollTop).toBe(0);
    expect(regionB.scroll.scrollTop).toBe(0);

    // Cutting to B in the restarted run starts B at beginning (0), not prior run's 120.
    port.applySelection(
      scene(
        new Map([
          [OWNER_ID, LAYER_B_ID],
          [OTHER_OWNER_ID, siblingLayerC],
        ]),
      ),
    );
    expect(regionA.scroll.scrollTop).toBe(0);

    port.dispose();
    runtime.dispose();
  });

  it("hands focus to stable owner or presentation fallback only when outgoing content owned focus, preserves unrelated focus, and cleans up programmatic tabindex", () => {
    const player = document.createElement("div");
    player.dataset["runtimePlayer"] = "slideshow";
    const controls = document.createElement("div");
    controls.dataset["testid"] = "slideshow-controls";
    controls.tabIndex = -1;
    const unrelatedButton = document.createElement("button");
    unrelatedButton.textContent = "Outside control";
    controls.append(unrelatedButton);

    const canvas = document.createElement("div");
    const surface = document.createElement("section");
    const region = ownerScrollBox("region", OWNER_ID, { scrollHeight: 800, clientHeight: 200 });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerAButton = document.createElement("button");
    layerAButton.textContent = "Layer A action";
    layerA.append(layerAButton);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    const layerBButton = document.createElement("button");
    layerBButton.textContent = "Layer B action";
    layerB.append(layerBButton);
    region.scroll.append(layerA, layerB);
    surface.append(region.owner);
    canvas.append(surface);
    player.append(canvas, controls);
    document.body.append(player);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface, {
      getPresentationFocusFallback: () => controls,
    });
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));

    // 1. Focus inside outgoing Layer A -> hands off to stable Region owner (without losing focus to body).
    layerAButton.focus();
    expect(document.activeElement).toBe(layerAButton);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expect(document.activeElement).toBe(region.owner);
    expect(region.owner.getAttribute("tabindex")).toBe("-1");
    expectLayerState(layerA, false);
    expectLayerState(layerB, true);

    // 2. Unrelated focus outside outgoing Layer -> preserved untouched!
    unrelatedButton.focus();
    expect(document.activeElement).toBe(unrelatedButton);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(document.activeElement).toBe(unrelatedButton);

    // 3. When canvas is inert during cut while outgoing content owned focus -> falls back to presentation controls!
    layerAButton.focus();
    canvas.setAttribute("inert", "");
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expect(document.activeElement).toBe(controls);

    // 4. Disposal restores programmatic tabindex attribute added to Region owner.
    port.dispose();
    expect(region.owner.hasAttribute("tabindex")).toBe(false);
    runtime.dispose();
  });

  it("hands outgoing Section Layer focus to stable Tabs, Paginated, open Accordion panel, or closed Accordion trigger without scrolling", () => {
    const surface = document.createElement("section");
    const paginatedSectionId = EmbeddedNodeIdSchema.parse("section00010");
    const paginatedLayerA = EmbeddedNodeIdSchema.parse("slayer000010");
    const paginatedLayerB = EmbeddedNodeIdSchema.parse("slayer000011");

    const paginatedSection = document.createElement("div");
    paginatedSection.dataset["node"] = "section";
    paginatedSection.dataset["id"] = paginatedSectionId;
    const paginatedPanel = document.createElement("div");
    paginatedPanel.className = "sc-course-paginated__panel";
    const paginatedScroll = document.createElement("div");
    paginatedScroll.setAttribute("data-bounded-scroll", "");
    const pLayerA = layerElement(paginatedSectionId, paginatedLayerA, true);
    const pBtn = document.createElement("button");
    pBtn.textContent = "Page Layer A button";
    pLayerA.append(pBtn);
    const pLayerB = layerElement(paginatedSectionId, paginatedLayerB, false);
    paginatedScroll.append(pLayerA, pLayerB);
    paginatedPanel.append(paginatedScroll);
    paginatedSection.append(paginatedPanel);

    const accSectionId = EmbeddedNodeIdSchema.parse("section00011");
    const accLayerA = EmbeddedNodeIdSchema.parse("slayer000012");
    const accLayerB = EmbeddedNodeIdSchema.parse("slayer000013");
    const accSection = document.createElement("div");
    accSection.dataset["node"] = "section";
    accSection.dataset["id"] = accSectionId;
    const accTrigger = document.createElement("button");
    accTrigger.setAttribute("data-scaffold-accordion-trigger", "");
    accTrigger.textContent = "Accordion header";
    const accPanel = document.createElement("div");
    accPanel.dataset["slot"] = "accordion-section-panel";
    const accScroll = document.createElement("div");
    accScroll.setAttribute("data-bounded-scroll", "terminal");
    const aLayerA = layerElement(accSectionId, accLayerA, true);
    const aBtn = document.createElement("button");
    aBtn.textContent = "Accordion Layer A button";
    aLayerA.append(aBtn);
    const aLayerB = layerElement(accSectionId, accLayerB, false);
    accScroll.append(aLayerA, aLayerB);
    accPanel.append(accScroll);
    accSection.append(accTrigger, accPanel);

    surface.append(paginatedSection, accSection);
    document.body.append(surface);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);
    port.applySelection(
      scene(
        new Map([
          [paginatedSectionId, paginatedLayerA],
          [accSectionId, accLayerA],
        ]),
      ),
    );

    // Paginated Section outgoing Layer focus -> hands off to .sc-course-paginated__panel.
    pBtn.focus();
    port.applySelection(
      scene(
        new Map([
          [paginatedSectionId, paginatedLayerB],
          [accSectionId, accLayerA],
        ]),
      ),
    );
    expect(document.activeElement).toBe(paginatedPanel);
    expect(paginatedPanel.getAttribute("tabindex")).toBe("-1");

    // Open Accordion Section outgoing Layer focus -> hands off to [data-slot="accordion-section-panel"].
    aBtn.focus();
    port.applySelection(
      scene(
        new Map([
          [paginatedSectionId, paginatedLayerB],
          [accSectionId, accLayerB],
        ]),
      ),
    );
    expect(document.activeElement).toBe(accPanel);
    expect(accPanel.getAttribute("tabindex")).toBe("-1");

    // Closed Accordion panel fallback -> if panel becomes hidden during cut, falls back to visible trigger!
    const aLayerBBtn = document.createElement("button");
    aLayerBBtn.textContent = "Accordion Layer B button";
    aLayerB.append(aLayerBBtn);
    aLayerBBtn.focus();
    accPanel.hidden = true;
    port.applySelection(
      scene(
        new Map([
          [paginatedSectionId, paginatedLayerB],
          [accSectionId, accLayerA],
        ]),
      ),
    );
    expect(document.activeElement).toBe(accTrigger);

    port.dispose();
    expect(paginatedPanel.hasAttribute("tabindex")).toBe(false);
    expect(accPanel.hasAttribute("tabindex")).toBe(false);
    runtime.dispose();
  });

  it("never queries hardcoded slideshow controls without an injected fallback, uses injected fallback when owner and root are unavailable, and never steals unrelated focus", () => {
    const player = document.createElement("div");
    player.dataset["runtimePlayer"] = "slideshow";
    const fakeTestIdControls = document.createElement("div");
    fakeTestIdControls.dataset["testid"] = "slideshow-controls";
    fakeTestIdControls.tabIndex = -1;
    const injectedFallback = document.createElement("div");
    injectedFallback.setAttribute("role", "group");
    injectedFallback.setAttribute("aria-label", "Host presentation controls");
    injectedFallback.tabIndex = -1;
    const unrelatedControl = document.createElement("button");
    unrelatedControl.textContent = "Unrelated host control";

    const canvas = document.createElement("div");
    const surface = document.createElement("section");
    const region = ownerScrollBox("region", OWNER_ID, { scrollHeight: 800, clientHeight: 200 });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerAButton = document.createElement("button");
    layerAButton.textContent = "Layer A button";
    layerA.append(layerAButton);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    const layerBButton = document.createElement("button");
    layerBButton.textContent = "Layer B button";
    layerB.append(layerBButton);
    region.scroll.append(layerA, layerB);
    surface.append(region.owner);
    canvas.append(surface);
    player.append(canvas, fakeTestIdControls, injectedFallback, unrelatedControl);
    document.body.append(player);

    // 1. Without getPresentationFocusFallback, presentation-layer-runtime must NOT query data-testid="slideshow-controls".
    const runtimeWithoutFallback = createTestRuntime();
    const portWithoutFallback = runtimeWithoutFallback.createApplicationPort(surface);
    portWithoutFallback.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    layerAButton.focus();
    canvas.setAttribute("inert", "");
    portWithoutFallback.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expect(document.activeElement).not.toBe(fakeTestIdControls);
    expect(document.activeElement).not.toBe(layerAButton);
    portWithoutFallback.dispose();
    runtimeWithoutFallback.dispose();

    // 2. With injected getPresentationFocusFallback (no data-testid required), unavailable owner/root hands off to injected fallback.
    canvas.removeAttribute("inert");
    const fallbackSpy = vi.fn(() => injectedFallback);
    const runtimeWithFallback = createTestRuntime();
    const portWithFallback = runtimeWithFallback.createApplicationPort(surface, {
      getPresentationFocusFallback: fallbackSpy,
    });
    portWithFallback.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));

    layerAButton.focus();
    expect(document.activeElement).toBe(layerAButton);
    canvas.setAttribute("inert", "");
    portWithFallback.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expect(fallbackSpy).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(injectedFallback);

    // 3. Unrelated focus outside the outgoing Layer is never stolen and does not invoke fallback.
    fallbackSpy.mockClear();
    unrelatedControl.focus();
    expect(document.activeElement).toBe(unrelatedControl);
    portWithFallback.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(unrelatedControl);

    portWithFallback.dispose();
    runtimeWithFallback.dispose();
  });

  it("skips all-layer scans, Zod parsing, and style reads on paint-only animation ticks and unrelated scrolls while preserving genuine visibility changes and dynamic mounts", async () => {
    const surface = document.createElement("section");
    const sectionWrapper = document.createElement("div");
    sectionWrapper.dataset["node"] = "section";
    sectionWrapper.dataset["id"] = OWNER_ID;
    const panel = document.createElement("div");
    panel.className = "sc-course-tabs__panel";
    panel.dataset["state"] = "active";
    const scroll = document.createElement("div");
    scroll.setAttribute("data-bounded-scroll", "");
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 800 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollWidth: { configurable: true, get: () => 400 },
      clientWidth: { configurable: true, get: () => 400 },
    });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const animatedCallout = document.createElement("div");
    animatedCallout.textContent = "Animated target";
    layerA.append(animatedCallout);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    scroll.append(layerA, layerB);
    panel.append(scroll);
    sectionWrapper.append(panel);

    const unrelatedScroll = document.createElement("div");
    unrelatedScroll.setAttribute("data-bounded-scroll", "");
    unrelatedScroll.textContent = "Scrollable block without Layers";
    const nonBoundedScroll = document.createElement("textarea");
    surface.append(sectionWrapper, unrelatedScroll, nonBoundedScroll);
    document.body.append(surface);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    await Promise.resolve();

    const querySpy = vi.spyOn(surface, "querySelectorAll");
    const styleSpy = vi.spyOn(window, "getComputedStyle");
    const parseSpy = vi.spyOn(EmbeddedNodeIdSchema, "parse");

    try {
      // 1. Paint-only animation ticks on both a descendant inside a Layer AND a Layer feature ancestor do zero work.
      for (let frame = 0; frame < 30; frame += 1) {
        animatedCallout.style.opacity = String((frame + 1) / 30);
        animatedCallout.style.transform = `translateY(${30 - frame}px)`;
        animatedCallout.style.clipPath = `inset(0% 0% ${30 - frame}% 0%)`;
        panel.style.opacity = String((frame + 1) / 30);
        panel.style.transform = `scale(${1 + frame * 0.002})`;
        panel.style.outline = "3px solid currentColor";
        panel.style.pointerEvents = frame % 2 === 0 ? "none" : "";
        // Same-selection tick during playback also hits O(1) fast path without querying DOM.
        port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
      }
      await Promise.resolve();

      expect(querySpy).not.toHaveBeenCalled();
      expect(styleSpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();

      // 2. Unrelated scroll events (both bounded-scroll without Layers and non-bounded scroll) do zero scans or style reads.
      for (let step = 1; step <= 20; step += 1) {
        unrelatedScroll.scrollTop = step * 10;
        unrelatedScroll.dispatchEvent(new Event("scroll"));
        nonBoundedScroll.scrollTop = step * 5;
        nonBoundedScroll.dispatchEvent(new Event("scroll"));
      }
      expect(querySpy).not.toHaveBeenCalled();
      expect(styleSpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();

      // 3. Owned scroll events capture reading position using cached ownership with zero scans, style reads, or Zod parses.
      for (let step = 1; step <= 20; step += 1) {
        scroll.scrollTop = step * 12;
        scroll.dispatchEvent(new Event("scroll"));
      }
      expect(querySpy).not.toHaveBeenCalled();
      expect(styleSpy).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();

      // 4. Genuine visibility changes (hidden and inline style.display) still capture and restore reading position.
      panel.hidden = true;
      await Promise.resolve();
      scroll.scrollTop = 0;
      panel.hidden = false;
      await Promise.resolve();
      expect(scroll.scrollTop).toBe(240);

      scroll.scrollTop = 190;
      scroll.dispatchEvent(new Event("scroll"));
      panel.style.display = "none";
      await Promise.resolve();
      scroll.scrollTop = 0;
      panel.style.display = "";
      await Promise.resolve();
      expect(scroll.scrollTop).toBe(190);

      // 5. Dynamic mount of a new Layer owner invalidates cache and tracks its scroll ownership cleanly.
      const dynamicLayerId = EmbeddedNodeIdSchema.parse("layer0000099");
      const dynamicRegion = ownerScrollBox("region", OTHER_OWNER_ID, {
        scrollHeight: 700,
        clientHeight: 200,
      });
      const dynamicLayer = layerElement(OTHER_OWNER_ID, dynamicLayerId, true);
      dynamicRegion.scroll.append(dynamicLayer);
      surface.append(dynamicRegion.owner);
      await Promise.resolve();

      port.applySelection(
        scene(
          new Map([
            [OWNER_ID, LAYER_A_ID],
            [OTHER_OWNER_ID, dynamicLayerId],
          ]),
        ),
      );
      expect(dynamicRegion.scroll.scrollTop).toBe(0);
      dynamicRegion.scroll.scrollTop = 135;
      dynamicRegion.scroll.dispatchEvent(new Event("scroll"));
      dynamicRegion.owner.hidden = true;
      await Promise.resolve();
      dynamicRegion.scroll.scrollTop = 0;
      dynamicRegion.owner.hidden = false;
      await Promise.resolve();
      expect(dynamicRegion.scroll.scrollTop).toBe(135);
    } finally {
      querySpy.mockRestore();
      styleSpy.mockRestore();
      parseSpy.mockRestore();
      port.dispose();
      runtime.dispose();
    }
  });

  it("captures live reading position on first reposition for either mode, preserves memory across superseded restart->seek and seek->seek, cleans up tokens, and clears only applied restart", () => {
    const surface = document.createElement("section");
    const region = ownerScrollBox("region", OWNER_ID, { scrollHeight: 800, clientHeight: 200 });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    region.scroll.append(layerA, layerB);
    surface.append(region.owner);
    document.body.append(surface);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(region.scroll.scrollTop).toBe(0);

    // 1. Superseded restart -> seek BEFORE any scroll event fires:
    //    beginReposition("restart") captures live scrollTop=180; superseded restart does NOT clear reading state;
    //    superseded token endReposition is ignored while the superseding seek token stays active.
    region.scroll.scrollTop = 180;
    if (!port.beginReposition || !port.endReposition || !port.resetReadingState) {
      throw new Error("Expected the Layer reposition hooks.");
    }
    const restartToken = port.beginReposition("restart");
    // Simulate transient DOM scroll reset during async feature baseline reconstruction.
    region.scroll.scrollTop = 0;
    const supersedingSeekToken = port.beginReposition("seek");
    port.endReposition(restartToken, { applied: false, mode: "restart" });
    // Scroll events while superseding seek token is still active must not overwrite captured memory.
    region.scroll.scrollTop = 15;
    region.scroll.dispatchEvent(new Event("scroll"));
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    port.endReposition(supersedingSeekToken, { applied: true, mode: "seek" });
    expect(region.scroll.scrollTop).toBe(0);

    // Seeking back to Layer A restores the live 180 captured before the superseded restart!
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(region.scroll.scrollTop).toBe(180);

    // 2. Superseded seek -> seek BEFORE any scroll event fires:
    region.scroll.scrollTop = 260;
    const firstSeekToken = port.beginReposition("seek");
    region.scroll.scrollTop = 0;
    const secondSeekToken = port.beginReposition("seek");
    port.endReposition(firstSeekToken, { applied: false, mode: "seek" });
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    port.endReposition(secondSeekToken, { applied: true, mode: "seek" });
    expect(region.scroll.scrollTop).toBe(0);

    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(region.scroll.scrollTop).toBe(260);

    // 3. Unapplied/cancelled restart cleans up token without clearing reading state, allowing subsequent scroll capture.
    if (!port.beginReposition || !port.endReposition || !port.resetReadingState) {
      throw new Error("Expected the Layer reposition hooks.");
    }
    const cancelledRestartToken = port.beginReposition("restart");
    port.endReposition(cancelledRestartToken, { applied: false, mode: "restart" });
    region.scroll.scrollTop = 310;
    region.scroll.dispatchEvent(new Event("scroll"));
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    expect(region.scroll.scrollTop).toBe(310);

    // 4. Applied restart clears all reading memory and resets both Layer A and Layer B to 0.
    const appliedRestartToken = port.beginReposition("restart");
    port.resetReadingState();
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    port.endReposition(appliedRestartToken, { applied: true, mode: "restart" });
    expect(region.scroll.scrollTop).toBe(0);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_B_ID]])));
    expect(region.scroll.scrollTop).toBe(0);

    port.dispose();
    runtime.dispose();
  });

  it("detects ancestor style.display hide/show combined with same-batch non-Layer [data-bounded-scroll] mount/removal across observer and synchronous takeRecords paths without overwriting saved reading position", async () => {
    const surface = document.createElement("section");
    const sectionWrapper = document.createElement("div");
    sectionWrapper.dataset["node"] = "section";
    sectionWrapper.dataset["id"] = OWNER_ID;
    const panel = document.createElement("div");
    panel.className = "sc-course-tabs__panel";
    panel.dataset["state"] = "active";
    const scroll = document.createElement("div");
    scroll.setAttribute("data-bounded-scroll", "");
    Object.defineProperties(scroll, {
      scrollHeight: { configurable: true, get: () => 800 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollWidth: { configurable: true, get: () => 400 },
      clientWidth: { configurable: true, get: () => 400 },
    });
    const layerA = layerElement(OWNER_ID, LAYER_A_ID, true);
    const layerB = layerElement(OWNER_ID, LAYER_B_ID, false);
    scroll.append(layerA, layerB);
    panel.append(scroll);
    sectionWrapper.append(panel);
    surface.append(sectionWrapper);
    document.body.append(surface);

    const runtime = createTestRuntime();
    const port = runtime.createApplicationPort(surface);
    port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
    await Promise.resolve();

    try {
      // Save reading position 190 on Layer A.
      scroll.scrollTop = 190;
      scroll.dispatchEvent(new Event("scroll"));

      // 1. Synchronous takeRecords path:
      //    Mount a non-Layer [data-bounded-scroll] element + hide ancestor via style.display="none"
      //    in the SAME batch, then immediately receive a stale hidden scrollTop=0 event BEFORE
      //    MutationObserver microtask runs. Must detect hide and NOT overwrite saved 190 with 0!
      const nonLayerScrollA = document.createElement("div");
      nonLayerScrollA.setAttribute("data-bounded-scroll", "");
      surface.append(nonLayerScrollA);
      panel.style.display = "none";
      scroll.scrollTop = 0;
      scroll.dispatchEvent(new Event("scroll"));
      await Promise.resolve();

      // Show panel again combined with removing the non-Layer [data-bounded-scroll] element in the same batch!
      nonLayerScrollA.remove();
      panel.style.display = "";
      await Promise.resolve();
      expect(scroll.scrollTop).toBe(190);

      // 2. Async MutationObserver batch path:
      //    Hide combined with removal of a non-Layer [data-bounded-scroll] element,
      //    stale scroll=0 while hidden, then show combined with mounting a new non-Layer [data-bounded-scroll].
      const nonLayerScrollB = document.createElement("div");
      nonLayerScrollB.setAttribute("data-bounded-scroll", "");
      surface.append(nonLayerScrollB);
      await Promise.resolve();

      scroll.scrollTop = 245;
      scroll.dispatchEvent(new Event("scroll"));

      nonLayerScrollB.remove();
      panel.style.display = "none";
      await Promise.resolve();

      scroll.scrollTop = 0;
      scroll.dispatchEvent(new Event("scroll"));

      const nonLayerScrollC = document.createElement("div");
      nonLayerScrollC.setAttribute("data-bounded-scroll", "");
      surface.append(nonLayerScrollC);
      panel.style.display = "";
      await Promise.resolve();
      expect(scroll.scrollTop).toBe(245);

      // 3. Paint-only performance remains intact after topology invalidation + display transitions.
      const querySpy = vi.spyOn(surface, "querySelectorAll");
      const styleSpy = vi.spyOn(window, "getComputedStyle");
      const parseSpy = vi.spyOn(EmbeddedNodeIdSchema, "parse");
      try {
        for (let frame = 0; frame < 10; frame += 1) {
          panel.style.opacity = String((frame + 1) / 10);
          panel.style.transform = `translateY(${10 - frame}px)`;
          port.applySelection(scene(new Map([[OWNER_ID, LAYER_A_ID]])));
        }
        await Promise.resolve();
        expect(querySpy).not.toHaveBeenCalled();
        expect(styleSpy).not.toHaveBeenCalled();
        expect(parseSpy).not.toHaveBeenCalled();
      } finally {
        querySpy.mockRestore();
        styleSpy.mockRestore();
        parseSpy.mockRestore();
      }
    } finally {
      port.dispose();
      runtime.dispose();
    }
  });
});

function ownerScrollBox(
  kind: "region" | "section" | "cell",
  ownerId: string,
  initialMetrics: { scrollHeight: number; clientHeight: number },
) {
  const owner = document.createElement(kind === "region" ? "section" : "div");
  owner.dataset["node"] = kind;
  owner.dataset["id"] = ownerId;
  const frame = document.createElement("div");
  frame.setAttribute("data-bounded-scroll-frame", "");
  const scroll = document.createElement("div");
  scroll.setAttribute("data-bounded-scroll", "");
  let metrics = { ...initialMetrics };
  Object.defineProperties(scroll, {
    scrollHeight: { configurable: true, get: () => metrics.scrollHeight },
    clientHeight: { configurable: true, get: () => metrics.clientHeight },
    scrollWidth: { configurable: true, get: () => 400 },
    clientWidth: { configurable: true, get: () => 400 },
  });
  frame.append(scroll);
  owner.append(frame);
  return {
    owner,
    frame,
    scroll,
    setMetrics(next: { scrollHeight: number; clientHeight: number }) {
      metrics = { ...next };
    },
  };
}

function createTestRuntime(): PresentationLayerRuntime {
  return semanticHarness(emptySemantics(), undefined).runtime;
}

function semanticHarness(
  initialSemantics: DocumentTreeSnapshot,
  initialLayerId: EmbeddedNodeId | undefined,
) {
  const registry = createSemanticActivationRegistry();
  const semantics = { current: initialSemantics };
  const runtime = createPresentationLayerRuntime({
    activationRegistry: registry,
    getSemantics: () => semantics.current,
    getInitialLayerId: () => initialLayerId,
  });
  return { registry, runtime, semantics };
}

function regionSemantics(layerIds: readonly EmbeddedNodeId[]): DocumentTreeSnapshot {
  return ownerSemantics(OWNER_ID, "region", layerIds);
}

function ownerSemantics(
  ownerId: EmbeddedNodeId,
  ownerKind: "region" | "layout-section" | "cell",
  layerIds: readonly EmbeddedNodeId[],
): DocumentTreeSnapshot {
  const children = Object.freeze(layerIds.map((id) => treeItem(id, "layer", [])));
  const owner = treeItem(ownerId, ownerKind, children);
  return Object.freeze({
    revision: 0,
    mode: "slideshow",
    roots: Object.freeze([owner]),
    itemById: new Map<EmbeddedNodeId, DocumentTreeItem>([
      [ownerId, owner],
      ...children.map((item) => [item.id, item] as const),
    ]),
    parentById: new Map<EmbeddedNodeId, EmbeddedNodeId | null>([
      [ownerId, null],
      ...children.map((item) => [item.id, ownerId] as const),
    ]),
    locationById: new Map<EmbeddedNodeId, DocumentItemLocation>([
      [
        ownerId,
        {
          id: ownerId,
          nodeType: ownerKind === "layout-section" ? "section" : ownerKind,
          from: 0,
          to: 10,
          selectionTarget: { kind: "node", pos: 0 },
          surfaceId: SURFACE_ID,
          authoringAnchorId: ownerId,
          activationPath: Object.freeze([]),
        },
      ],
    ]),
    diagnostics: Object.freeze([]),
  });
}

function emptySemantics(): DocumentTreeSnapshot {
  return Object.freeze({
    revision: 0,
    mode: "slideshow",
    roots: Object.freeze([]),
    itemById: new Map(),
    parentById: new Map(),
    locationById: new Map(),
    diagnostics: Object.freeze([]),
  });
}

function treeItem(
  id: EmbeddedNodeId,
  kind: "region" | "layout-section" | "cell" | "layer",
  children: readonly DocumentTreeItem[],
): DocumentTreeItem {
  return Object.freeze({
    id,
    kind,
    nodeType: kind === "layout-section" ? "section" : kind,
    definitionId: null,
    label: kind,
    summary: null,
    presentation: Object.freeze({ actionIds: Object.freeze([]), disabledReason: null }),
    children,
  });
}

function request(
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
  signal = new AbortController().signal,
  relationship: DocumentItemActivation = { ownerId, childId, ownerKind: "region" },
): SemanticActivationRequest {
  return Object.freeze({
    requestedId: childId,
    relationship,
    origin: "configured-presentation",
    causationId: "presentation-layer-runtime-test",
    signal,
  });
}

function scene(selectedLayerByOwnerId: ReadonlyMap<typeof OWNER_ID, typeof LAYER_A_ID>) {
  return { surfaceId: SURFACE_ID, selectedLayerByOwnerId };
}

function layerElement(ownerId: string, layerId: string, active: boolean): HTMLElement {
  const element = document.createElement("div");
  element.dataset["node"] = "layer";
  element.dataset["layerId"] = layerId;
  element.setAttribute(PRESENTATION_LAYER_OWNER_ID_ATTRIBUTE, ownerId);
  element.dataset["layerState"] = active ? "active" : "inactive";
  element.hidden = !active;
  element.toggleAttribute("inert", !active);
  if (!active) element.setAttribute("aria-hidden", "true");
  return element;
}

function expectLayerState(element: HTMLElement, active: boolean): void {
  expect(element.dataset["layerState"]).toBe(active ? "active" : "inactive");
  expect(element.hidden).toBe(!active);
  expect(element.hasAttribute("inert")).toBe(!active);
  expect(element.getAttribute("aria-hidden")).toBe(active ? null : "true");
}

function requirePresent<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
