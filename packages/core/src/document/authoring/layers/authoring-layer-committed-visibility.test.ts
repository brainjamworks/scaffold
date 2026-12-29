// @vitest-environment happy-dom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type {
  DocumentItemActivation,
  DocumentTreeItem,
  DocumentTreeSnapshot,
} from "@/document/model/document-tree";
import { createSemanticActivationRegistry } from "@/document/semantic-target-interaction";

import { AuthoringLayerState } from "./authoring-layer-state";

const IDS = {
  surface: id("surface00001"),
  region: id("region000001"),
  regionLayer1: id("rlayer000001"),
  regionLayer2: id("rlayer000002"),
  regionLayer3: id("rlayer000003"),
} as const;

afterEach(() => {
  document.body.replaceChildren();
});

describe("AuthoringLayerState mounted committed visibility", () => {
  it("waits for target active and sibling inactive DOM commits before resolving revealed", async () => {
    const harness = mountLayerDom();
    const regionBinding = requireBinding(harness.registry, IDS.region);
    let settled = false;
    const activation = regionBinding
      .activate(activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"))
      .then((outcome) => {
        settled = true;
        return outcome;
      });

    await flushMicrotasks();
    expect(harness.state.getOpenLayerId(IDS.region)).toBe(IDS.regionLayer2);
    expect(settled).toBe(false);

    // Partial commit: target activated, but sibling still visible -> must keep waiting.
    setLayerDomState(harness.layer2, true);
    await flushMicrotasks();
    expect(settled).toBe(false);

    // Complete commit: sibling hidden -> resolves revealed.
    setLayerDomState(harness.layer1, false);
    await expect(activation).resolves.toEqual({
      kind: "revealed",
      ownerId: IDS.region,
      childId: IDS.regionLayer2,
    });

    // Subsequent activation when already open and already committed resolves immediately.
    await expect(
      regionBinding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "presentation-timeline"),
      ),
    ).resolves.toEqual({
      kind: "already-visible",
      ownerId: IDS.region,
      childId: IDS.regionLayer2,
    });
    harness.cleanup();
  });

  it("waits for DOM commit even when openAncestorsForTarget opened the Layer beforehand", async () => {
    const harness = mountLayerDom();
    const regionBinding = requireBinding(harness.registry, IDS.region);
    expect(harness.state.openAncestorsForTarget(harness.tree, IDS.regionLayer2)).toEqual({
      kind: "opened",
      targetId: IDS.regionLayer2,
      openedLayerIds: [IDS.regionLayer2],
    });
    expect(harness.state.getOpenLayerId(IDS.region)).toBe(IDS.regionLayer2);

    let settled = false;
    const activation = regionBinding
      .activate(activationRequest(IDS.region, IDS.regionLayer2, "region", "presentation-timeline"))
      .then((outcome) => {
        settled = true;
        return outcome;
      });
    await flushMicrotasks();
    expect(settled).toBe(false);

    setLayerDomState(harness.layer1, false);
    setLayerDomState(harness.layer2, true);
    await expect(activation).resolves.toEqual({
      kind: "already-visible",
      ownerId: IDS.region,
      childId: IDS.regionLayer2,
    });
    harness.cleanup();
  });

  it("handles abort, supersession, open-layer override, target removal, unmount and disposal without hanging", async () => {
    // 1. Signal abort
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const controller = new AbortController();
      const pending = binding.activate({
        ...activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
        signal: controller.signal,
      });
      await flushMicrotasks();
      controller.abort();
      await expect(pending).resolves.toEqual({
        kind: "interrupted",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
      });
      harness.cleanup();
    }

    // 2. Superseding activation on same owner
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const first = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      );
      await flushMicrotasks();
      const second = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer3, "region", "presentation-timeline"),
      );
      await expect(first).resolves.toEqual({
        kind: "interrupted",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
      });
      setLayerDomState(harness.layer1, false);
      setLayerDomState(harness.layer3, true);
      await expect(second).resolves.toEqual({
        kind: "revealed",
        ownerId: IDS.region,
        childId: IDS.regionLayer3,
      });
      harness.cleanup();
    }

    // 3. openAncestorsForTarget switching away while pending
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const pending = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      );
      await flushMicrotasks();
      harness.state.openAncestorsForTarget(harness.tree, IDS.regionLayer1);
      await expect(pending).resolves.toEqual({
        kind: "interrupted",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
      });
      harness.cleanup();
    }

    // 4. reconcile removes target Layer -> unavailable("child-missing")
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const pending = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      );
      await flushMicrotasks();
      harness.state.reconcile(ownerSnapshot([IDS.regionLayer1, IDS.regionLayer3]));
      await expect(pending).resolves.toEqual({
        kind: "unavailable",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
        reason: "child-missing",
      });
      harness.cleanup();
    }

    // 5. Mounted view unmount -> unavailable("owner-unmounted")
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const pending = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      );
      await flushMicrotasks();
      harness.unsubscribeView();
      await expect(pending).resolves.toEqual({
        kind: "unavailable",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
        reason: "owner-unmounted",
      });
      harness.state.dispose();
    }

    // 6. State disposal while pending -> interrupted
    {
      const harness = mountLayerDom();
      const binding = requireBinding(harness.registry, IDS.region);
      const pending = binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      );
      await flushMicrotasks();
      harness.state.dispose();
      await expect(pending).resolves.toEqual({
        kind: "interrupted",
        ownerId: IDS.region,
        childId: IDS.regionLayer2,
      });
    }
  });

  it("keeps reachabilityOnly non-mutating and keeps listener defects observable", async () => {
    const harness = mountLayerDom();
    const binding = requireBinding(harness.registry, IDS.region);

    await expect(
      binding.activate({
        ...activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
        reachabilityOnly: true,
      }),
    ).resolves.toEqual({
      kind: "refused",
      ownerId: IDS.region,
      childId: IDS.regionLayer2,
      reason: "hidden-layer-ancestor",
    });
    expect(harness.state.getOpenLayerId(IDS.region)).toBe(IDS.regionLayer1);

    const unsubscribeBroken = harness.state.subscribe(() => {
      throw new Error("broken layer subscriber");
    });
    await expect(
      binding.activate(
        activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"),
      ),
    ).rejects.toThrow("broken layer subscriber");
    unsubscribeBroken();
    harness.cleanup();
  });

  it("defers pending activation reconciliation until staged flush and still settles pending activations when a listener throws", async () => {
    const harness = mountLayerDom();
    const binding = requireBinding(harness.registry, IDS.region);
    let settled = false;
    const pending = binding
      .activate(activationRequest(IDS.region, IDS.regionLayer2, "region", "document-outline"))
      .then((outcome) => {
        settled = true;
        return outcome;
      });
    await flushMicrotasks();
    expect(settled).toBe(false);

    const brokenUnsub = harness.state.subscribe(() => {
      throw new Error("throwing subscriber on flush");
    });

    // Stage removal of layer2 + opening layer3 -> must NOT settle pending before flush.
    const flush = harness.state.stageUpdate({
      documentTree: ownerSnapshot([IDS.regionLayer1, IDS.regionLayer3]),
      reconcile: true,
      openTargetId: IDS.regionLayer3,
    });
    await flushMicrotasks();
    expect(harness.state.getOpenLayerId(IDS.region)).toBe(IDS.regionLayer3);
    expect(settled).toBe(false);

    // Flush throws the subscriber's error observably AND still settles the pending activation!
    expect(() => flush?.()).toThrow("throwing subscriber on flush");
    await expect(pending).resolves.toEqual({
      kind: "unavailable",
      ownerId: IDS.region,
      childId: IDS.regionLayer2,
      reason: "child-missing",
    });

    brokenUnsub();
    harness.cleanup();
  });
});

function mountLayerDom() {
  const registry = createSemanticActivationRegistry();
  const tree = ownerSnapshot([IDS.regionLayer1, IDS.regionLayer2, IDS.regionLayer3]);
  const state = new AuthoringLayerState({ documentTree: tree, activationRegistry: registry });
  const root = document.createElement("div");
  document.body.append(root);
  const layer1 = createLayerElement(IDS.region, IDS.regionLayer1, true);
  const layer2 = createLayerElement(IDS.region, IDS.regionLayer2, false);
  const layer3 = createLayerElement(IDS.region, IDS.regionLayer3, false);
  root.append(layer1, layer2, layer3);
  const unsubscribeView = state.subscribeMountedView(root, () => undefined);
  return {
    registry,
    tree,
    state,
    root,
    layer1,
    layer2,
    layer3,
    unsubscribeView,
    cleanup() {
      unsubscribeView();
      state.dispose();
      root.remove();
    },
  };
}

function createLayerElement(
  ownerId: EmbeddedNodeId,
  layerId: EmbeddedNodeId,
  active: boolean,
): HTMLElement {
  const element = document.createElement("div");
  element.dataset["node"] = "layer";
  element.dataset["layerOwnerId"] = ownerId;
  element.dataset["layerId"] = layerId;
  setLayerDomState(element, active);
  return element;
}

function setLayerDomState(element: HTMLElement, active: boolean): void {
  element.dataset["layerState"] = active ? "active" : "inactive";
  if (active) {
    element.setAttribute("data-layer-active", "");
    element.hidden = false;
    element.removeAttribute("hidden");
    element.removeAttribute("aria-hidden");
    element.removeAttribute("inert");
  } else {
    element.removeAttribute("data-layer-active");
    element.hidden = true;
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("inert", "");
  }
}

function ownerSnapshot(regionLayers: readonly EmbeddedNodeId[]): DocumentTreeSnapshot {
  const region = treeItem(
    "region",
    IDS.region,
    regionLayers.map((layerId) => treeItem("layer", layerId)),
  );
  const surface = treeItem("surface", IDS.surface, [region]);
  const itemById = new Map<EmbeddedNodeId, DocumentTreeItem>();
  const parentById = new Map<EmbeddedNodeId, EmbeddedNodeId | null>();
  const locationById = new Map();
  const visit = (item: DocumentTreeItem, parentId: EmbeddedNodeId | null): void => {
    itemById.set(item.id, item);
    parentById.set(item.id, parentId);
    locationById.set(item.id, {
      id: item.id,
      nodeType: item.nodeType,
      from: 0,
      to: 1,
      selectionTarget: { kind: "near", pos: 0 },
      surfaceId: IDS.surface,
      authoringAnchorId: null,
      activationPath: [],
    });
    for (const child of item.children) visit(child, item.id);
  };
  visit(surface, null);
  return Object.freeze({
    revision: 0,
    mode: "page",
    roots: Object.freeze([surface]),
    itemById,
    parentById,
    locationById,
    diagnostics: Object.freeze([]),
  });
}

function treeItem(
  kind: DocumentTreeItem["kind"],
  itemId: EmbeddedNodeId,
  children: readonly DocumentTreeItem[] = [],
): DocumentTreeItem {
  return Object.freeze({
    id: itemId,
    kind,
    nodeType: kind,
    definitionId: null,
    label: kind,
    summary: null,
    presentation: Object.freeze({ actionIds: [], disabledReason: null }),
    children: Object.freeze([...children]),
  });
}

function activationRequest(
  ownerId: EmbeddedNodeId,
  childId: EmbeddedNodeId,
  ownerKind: DocumentItemActivation["ownerKind"],
  origin: Parameters<ReturnType<typeof requireBinding>["activate"]>[0]["origin"],
) {
  return {
    requestedId: childId,
    relationship: { ownerId, childId, ownerKind },
    origin,
    causationId: "test",
    signal: new AbortController().signal,
  };
}

function requireBinding(
  registry: ReturnType<typeof createSemanticActivationRegistry>,
  ownerId: EmbeddedNodeId,
) {
  const resolution = registry.resolve(ownerId);
  if (resolution.kind !== "resolved") throw new Error(`Expected binding for "${ownerId}".`);
  return resolution.binding;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}
