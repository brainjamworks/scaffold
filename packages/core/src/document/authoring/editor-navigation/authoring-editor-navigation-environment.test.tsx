// @vitest-environment happy-dom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { createDocumentAuthoringLifecycle } from "@/document/authoring/document-authoring-lifecycle";
import { documentAuthoringPluginKey } from "@/document/authoring/document-authoring-storage";
import { accordionLayoutDefinition } from "@/editor/arrangements/layout/accordion/accordion-definition";
import type { LayoutDefinition } from "@/editor/arrangements/layout/model/layout-definition";
import { createLayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { BlockDefinitionLookup } from "@/editor/blocks/block-registry";
import { surfaceAuthoringFrameAttributes } from "@/editor/interactions/dom/authoring-frame";
import type {
  DocumentTreeDefinitionLookup,
  DocumentTreeSnapshot,
  DocumentItemLocation,
} from "@/document/model/document-tree";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAuthoringEditorNavigationEnvironment } from "./authoring-editor-navigation-environment";

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const TARGET_ID = EmbeddedNodeIdSchema.parse("target000001");
const PREFIX_ID = EmbeddedNodeIdSchema.parse("prefix000001");
const blockDefinitions: BlockDefinitionLookup = { getByNodeType: () => undefined };

const schema = new Schema({
  nodes: {
    doc: { content: "(surface | unavailable_surface)+" },
    text: { group: "inline" },
    paragraph: { attrs: { id: { default: null } }, content: "text*" },
    surface: { attrs: { id: { default: null } }, content: "paragraph*" },
    unavailable_surface: { attrs: { id: { default: null } }, atom: true },
  },
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("authoring editor navigation environment", () => {
  it("resolves a Surface authoring frame through the latest snapshot without nodeDOM", async () => {
    const harness = createHarness();
    harness.replace(
      schema.node("doc", null, [schema.node("surface", { id: PREFIX_ID }), surfaceNode()]),
    );

    await expect(harness.environment.presentSurface(SURFACE_ID)).resolves.toBeUndefined();
  });

  it("preserves unavailable Surface navigation through its compatibility frame", async () => {
    const harness = createHarness({ unavailable: true });

    await expect(harness.environment.presentSurface(SURFACE_ID)).resolves.toBeUndefined();
    expect(
      harness.environment
        .createActivationTransaction(requirePresent(harness.snapshot.locationById.get(SURFACE_ID)))
        ?.selection.toJSON(),
    ).toEqual({ type: "node", anchor: 0 });
  });

  it("centres a below-fold owner frame in its page window without moving focus", async () => {
    const harness = createHarness();
    harness.frame.getBoundingClientRect = () => rect({ top: 900, bottom: 960 });
    Object.defineProperty(harness.window, "innerHeight", { configurable: true, value: 600 });
    const scrollBy = vi.fn();
    Object.defineProperty(harness.window, "scrollBy", { configurable: true, value: scrollBy });
    const initiatingControl = document.createElement("button");
    document.body.prepend(initiatingControl);
    initiatingControl.focus();

    await harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "smooth",
    );

    expect(scrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 630 });
    expect(document.activeElement).toBe(initiatingControl);
  });

  it("centres in the contained editor shell instead of the page window", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    harness.frame.getBoundingClientRect = () => rect({ top: 500, bottom: 560 });
    shell.getBoundingClientRect = () => rect({ top: 100, bottom: 400 });
    const containedScrollBy = vi.fn();
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: containedScrollBy });
    const pageScrollBy = vi.fn();
    Object.defineProperty(harness.window, "scrollBy", {
      configurable: true,
      value: pageScrollBy,
    });

    await harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "instant",
    );

    expect(containedScrollBy).toHaveBeenCalledWith({ behavior: "auto", left: 0, top: 280 });
    expect(pageScrollBy).not.toHaveBeenCalled();
  });

  it("centres through the nearest bounded viewport and its containing page owner", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    const boundedViewport = document.createElement("div");
    boundedViewport.dataset["boundedScroll"] = "";
    boundedViewport.append(harness.frame);
    harness.root.append(boundedViewport);
    boundedViewport.getBoundingClientRect = () => rect({ top: 100, bottom: 250 });
    harness.frame.getBoundingClientRect = () => rect({ top: 300, bottom: 350 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 500 });
    const boundedScrollBy = vi.fn();
    Object.defineProperty(boundedViewport, "scrollBy", {
      configurable: true,
      value: boundedScrollBy,
    });
    const shellScrollBy = vi.fn();
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: shellScrollBy });

    await harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "smooth",
    );

    expect(boundedScrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 150 });
    expect(shellScrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 75 });
  });

  it("centres through every bounded viewport from inner to outer using live geometry", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    const outerViewport = document.createElement("div");
    const innerViewport = document.createElement("div");
    outerViewport.dataset["boundedScroll"] = "";
    innerViewport.dataset["boundedScroll"] = "";
    outerViewport.append(innerViewport);
    innerViewport.append(harness.frame);
    harness.root.append(outerViewport);

    let frameTop = 700;
    const order: string[] = [];
    harness.frame.getBoundingClientRect = () => rect({ top: frameTop, bottom: frameTop + 60 });
    innerViewport.getBoundingClientRect = () => rect({ top: 500, bottom: 700 });
    outerViewport.getBoundingClientRect = () => rect({ top: 100, bottom: 500 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    setScrollableMetrics(innerViewport, { clientHeight: 200, scrollHeight: 300, scrollTop: 20 });
    setScrollableMetrics(outerViewport, { clientHeight: 400, scrollHeight: 700, scrollTop: 0 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1_000, scrollTop: 0 });
    const innerScrollBy = installScrollBy(innerViewport, "inner", order, (actualTop) => {
      frameTop -= actualTop;
    });
    const outerScrollBy = installScrollBy(outerViewport, "outer", order, (actualTop) => {
      frameTop -= actualTop;
    });
    const shellScrollBy = installScrollBy(shell, "shell", order, (actualTop) => {
      frameTop -= actualTop;
    });
    const initiatingControl = document.createElement("button");
    document.body.prepend(initiatingControl);
    initiatingControl.focus();

    await harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "smooth",
    );

    expect(order).toEqual(["inner", "outer", "shell"]);
    expect(innerScrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 130 });
    expect(outerScrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 350 });
    expect(shellScrollBy).toHaveBeenCalledWith({ behavior: "smooth", left: 0, top: 150 });
    expect(document.activeElement).toBe(initiatingControl);
  });

  it("centres an authoring frame larger than its bounded viewport by its midpoint", async () => {
    const harness = createHarness();
    const boundedViewport = document.createElement("div");
    boundedViewport.dataset["boundedScroll"] = "";
    boundedViewport.append(harness.frame);
    harness.root.append(boundedViewport);
    boundedViewport.getBoundingClientRect = () => rect({ top: 100, bottom: 300 });
    harness.frame.getBoundingClientRect = () => rect({ top: 50, bottom: 550 });
    setScrollableMetrics(boundedViewport, {
      clientHeight: 200,
      scrollHeight: 1_000,
      scrollTop: 100,
    });
    const boundedScrollBy = vi.fn(({ top = 0 }: ScrollToOptions) => {
      boundedViewport.scrollTop += top;
    });
    Object.defineProperty(boundedViewport, "scrollBy", {
      configurable: true,
      value: boundedScrollBy,
    });
    const pageScrollBy = vi.fn();
    Object.defineProperty(harness.window, "scrollBy", {
      configurable: true,
      value: pageScrollBy,
    });

    await harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "instant",
    );

    expect(boundedScrollBy).toHaveBeenCalledWith({ behavior: "auto", left: 0, top: 100 });
  });

  it("reports a target whose canonical authoring frame is unavailable", async () => {
    const harness = createHarness();
    harness.frame.remove();

    await expect(
      harness.environment.bringIntoView(
        requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
        "smooth",
      ),
    ).resolves.toEqual({ kind: "frame-missing", id: TARGET_ID });
  });

  it("reports a target still hidden inside an inactive Layer without scrolling", async () => {
    const harness = createHarness();
    const layer = document.createElement("div");
    layer.dataset["node"] = "layer";
    layer.dataset["layerState"] = "inactive";
    layer.hidden = true;
    layer.append(harness.frame);
    harness.root.append(layer);
    const scrollBy = vi.fn();
    Object.defineProperty(harness.window, "scrollBy", { configurable: true, value: scrollBy });

    await expect(
      harness.environment.bringIntoView(
        requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
        "smooth",
      ),
    ).resolves.toEqual({ kind: "layer-hidden", id: TARGET_ID });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("removes both smooth scroll listeners when the owner throws during startup", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    harness.frame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1000, scrollTop: 0 });
    const failure = new Error("Scroll startup failed");
    shell.scrollBy = () => {
      throw failure;
    };
    const added = vi.spyOn(shell, "addEventListener");
    const removed = vi.spyOn(shell, "removeEventListener");

    await expect(
      harness.environment.bringIntoView(
        requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
        "smooth",
      ),
    ).rejects.toBe(failure);

    for (const type of ["scroll", "scrollend"]) {
      const listener = added.mock.calls.find(([name]) => name === type)?.[1];
      expect(listener).toBeTypeOf("function");
      expect(removed).toHaveBeenCalledWith(type, listener);
    }
  });

  it("cancels an in-flight multi-viewport smooth scroll without stale outer scrolling", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    const innerViewport = document.createElement("div");
    innerViewport.dataset["boundedScroll"] = "";
    innerViewport.append(harness.frame);
    harness.root.append(innerViewport);

    harness.frame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
    innerViewport.getBoundingClientRect = () => rect({ top: 500, bottom: 700 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    setScrollableMetrics(innerViewport, { clientHeight: 200, scrollHeight: 500, scrollTop: 0 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1_000, scrollTop: 0 });

    const innerScrollBy = vi.fn();
    Object.defineProperty(innerViewport, "scrollBy", { configurable: true, value: innerScrollBy });
    const shellScrollBy = vi.fn();
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: shellScrollBy });

    const pendingScroll = harness.environment.bringIntoView(
      requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
      "smooth",
    );
    expect(innerScrollBy).toHaveBeenCalledOnce();
    harness.environment.cancelPendingScroll?.();
    await pendingScroll;

    expect(shellScrollBy).not.toHaveBeenCalled();
  });

  it("stops scrolling outer viewports when a target becomes hidden mid-scroll", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    const layer = document.createElement("div");
    layer.dataset["node"] = "layer";
    layer.dataset["layerState"] = "active";
    const innerViewport = document.createElement("div");
    innerViewport.dataset["boundedScroll"] = "";
    innerViewport.append(harness.frame);
    layer.append(innerViewport);
    harness.root.append(layer);

    harness.frame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
    innerViewport.getBoundingClientRect = () => rect({ top: 500, bottom: 700 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    setScrollableMetrics(innerViewport, { clientHeight: 200, scrollHeight: 500, scrollTop: 0 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1_000, scrollTop: 0 });

    const innerScrollBy = vi.fn(() => {
      queueMicrotask(() => {
        layer.dataset["layerState"] = "inactive";
        layer.hidden = true;
        innerViewport.dispatchEvent(new Event("scrollend"));
      });
    });
    Object.defineProperty(innerViewport, "scrollBy", { configurable: true, value: innerScrollBy });
    const shellScrollBy = vi.fn();
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: shellScrollBy });

    await expect(
      harness.environment.bringIntoView(
        requirePresent(harness.snapshot.locationById.get(TARGET_ID)),
        "smooth",
      ),
    ).resolves.toEqual({ kind: "layer-hidden", id: TARGET_ID });
    expect(innerScrollBy).toHaveBeenCalledOnce();
    expect(shellScrollBy).not.toHaveBeenCalled();
  });

  it("preserves replacement cancel handle on same-tick bringIntoView supersession", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    shell.style.overflowY = "auto";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    harness.frame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1_200, scrollTop: 0 });
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: vi.fn() });
    Object.defineProperty(harness.window, "onscrollend", { configurable: true, value: null });
    vi.spyOn(harness.window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(harness.window, "cancelAnimationFrame").mockImplementation(() => undefined);

    const targetLocation = requirePresent(harness.snapshot.locationById.get(TARGET_ID));
    const first = harness.environment.bringIntoView(targetLocation, "smooth");
    const second = harness.environment.bringIntoView(targetLocation, "smooth");
    await first;

    let secondSettled = false;
    const trackedSecond = second.then(() => {
      secondSettled = true;
    });
    harness.environment.cancelPendingScroll?.();
    await trackedSecond;
    expect(secondSettled).toBe(true);
  });

  it("settles smooth scroll without hanging when native scrollend is supported and no motion occurs", async () => {
    const shell = document.createElement("div");
    shell.className = "sc-editor-shell";
    shell.dataset["scrollModel"] = "contained";
    shell.style.overflowY = "auto";
    document.body.append(shell);
    const harness = createHarness({ parent: shell });
    harness.frame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
    shell.getBoundingClientRect = () => rect({ top: 0, bottom: 400 });
    setScrollableMetrics(shell, { clientHeight: 400, scrollHeight: 1_200, scrollTop: 0 });
    Object.defineProperty(shell, "scrollBy", { configurable: true, value: vi.fn() });
    Object.defineProperty(harness.window, "onscrollend", { configurable: true, value: null });

    const frames: FrameRequestCallback[] = [];
    vi.spyOn(harness.window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(harness.window, "cancelAnimationFrame").mockImplementation(() => undefined);

    let settled = false;
    const pending = harness.environment
      .bringIntoView(requirePresent(harness.snapshot.locationById.get(TARGET_ID)), "smooth")
      .then(() => {
        settled = true;
      });

    for (let step = 0; step < 10 && !settled; step += 1) {
      const next = frames.shift();
      if (!next) break;
      next(step * 16);
      await Promise.resolve();
    }
    await pending;
    expect(settled).toBe(true);
  });

  it("reports stale outer-frame geometry when a target sits inside an inactive nested Layer", async () => {
    const layered = createLayeredHarness();
    const scrollBy = vi.fn();
    Object.defineProperty(layered.window, "scrollBy", { configurable: true, value: scrollBy });

    layered.outerLayer.dataset["layerState"] = "active";
    layered.outerLayer.hidden = false;
    layered.innerHiddenLayer.dataset["layerState"] = "inactive";
    layered.innerHiddenLayer.hidden = true;

    await expect(
      layered.environment.bringIntoView(layered.targetLocation, "smooth"),
    ).resolves.toEqual({ kind: "layer-hidden", id: layered.targetLocation.id });
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("places structural activation selection inside the target Layer rather than an earlier sibling Layer", () => {
    const layered = createLayeredHarness();
    const transaction = layered.environment.createActivationTransaction(layered.targetLocation);
    expect(transaction).not.toBeNull();
    const $from = requirePresent(transaction).selection.$from;
    let ancestorLayerId: string | null = null;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth);
      if (node.type.name === "layer") {
        ancestorLayerId = String(node.attrs["id"] ?? "");
        break;
      }
    }
    expect(ancestorLayerId).toBe(layered.innerHiddenLayerId);
  });

  it("places structural activation selection inside the open Layer of a child-slot Section keyed by logical Section ID", () => {
    const childSlotSchema = new Schema({
      nodes: {
        doc: { content: "courseDocument" },
        text: { group: "inline" },
        courseDocument: {
          content: "surface+",
          attrs: { id: { default: null }, mode: { default: "page" } },
        },
        surface: {
          content: "region+",
          attrs: { id: { default: null }, variant: { default: "page-default" } },
        },
        region: { content: "layer+", attrs: { id: { default: null }, role: { default: "main" } } },
        layer: { content: "(paragraph | layout)+", attrs: { id: { default: null } } },
        layout: {
          content: "section+",
          attrs: { id: { default: null }, variant: { default: "child-slot-nav" } },
        },
        section: { content: "child_slot_panel", attrs: { id: { default: null } } },
        child_slot_panel: { content: "layer+", attrs: { id: { default: null } } },
        paragraph: { content: "text*", attrs: { id: { default: null } } },
      },
    });
    const childSlotLayoutDef = {
      id: "child-slot-nav",
      title: "Child Slot Nav",
      description: "Test child-slot layout",
      icon: accordionLayoutDefinition.icon,
      section: {
        label: "Panel Section",
        addLabel: "Add Panel Section",
        compositionSlot: { kind: "child", nodeType: "child_slot_panel" },
        structure: { kind: "ordered-children", nodeTypes: ["child_slot_panel"] },
        create: () => ({ type: "section" }),
      },
      createContent: () => ({ type: "layout", attrs: { variant: "child-slot-nav" } }),
    } satisfies LayoutDefinition;
    const layoutRegistry = createLayoutRegistry([childSlotLayoutDef]);

    const ids = {
      course: EmbeddedNodeIdSchema.parse("csnavc000001"),
      surface: EmbeddedNodeIdSchema.parse("csnavs000001"),
      region: EmbeddedNodeIdSchema.parse("csnavr000001"),
      outerLayer: EmbeddedNodeIdSchema.parse("csnavol00001"),
      layout: EmbeddedNodeIdSchema.parse("csnavl000001"),
      section: EmbeddedNodeIdSchema.parse("csnavsc00001"),
      panel: EmbeddedNodeIdSchema.parse("csnavpn00001"),
      layer1: EmbeddedNodeIdSchema.parse("csnavl100001"),
      layer2: EmbeddedNodeIdSchema.parse("csnavl200002"),
      para1: EmbeddedNodeIdSchema.parse("csnavp100001"),
      para2: EmbeddedNodeIdSchema.parse("csnavp200002"),
    };

    const doc = childSlotSchema.node("doc", null, [
      childSlotSchema.node("courseDocument", { id: ids.course, mode: "page" }, [
        childSlotSchema.node("surface", { id: ids.surface, variant: "page-default" }, [
          childSlotSchema.node("region", { id: ids.region, role: "main" }, [
            childSlotSchema.node("layer", { id: ids.outerLayer }, [
              childSlotSchema.node("layout", { id: ids.layout, variant: "child-slot-nav" }, [
                childSlotSchema.node("section", { id: ids.section }, [
                  childSlotSchema.node("child_slot_panel", { id: ids.panel }, [
                    childSlotSchema.node("layer", { id: ids.layer1 }, [
                      childSlotSchema.node("paragraph", { id: ids.para1 }, [
                        childSlotSchema.text("Hidden layer 1"),
                      ]),
                    ]),
                    childSlotSchema.node("layer", { id: ids.layer2 }, [
                      childSlotSchema.node("paragraph", { id: ids.para2 }, [
                        childSlotSchema.text("Open layer 2"),
                      ]),
                    ]),
                  ]),
                ]),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]);

    const definitions: DocumentTreeDefinitionLookup = Object.freeze({
      blocks: Object.freeze({ get: () => undefined }),
      layouts: Object.freeze({
        get: (id: string) =>
          id === "child-slot-nav"
            ? {
                id,
                title: "Child Slot Nav",
                section: {
                  label: "Panel Section",
                  compositionSlot: { kind: "child" as const, nodeType: "child_slot_panel" },
                },
              }
            : undefined,
      }),
      surfaces: Object.freeze({
        get: (variant: string) =>
          variant === "page-default" ? { id: variant, title: "Page" } : undefined,
      }),
    });

    const initialState = EditorState.create({ doc });
    const lifecycle = createDocumentAuthoringLifecycle(initialState, definitions);
    lifecycle.editorNavigation.authoringLayers.openAncestorsForTarget(
      lifecycle.documentTree.getSnapshot(),
      ids.layer2,
    );
    expect(lifecycle.editorNavigation.authoringLayers.getOpenLayerId(ids.section)).toBe(ids.layer2);

    const state = EditorState.create({
      doc,
      plugins: [
        new Plugin({
          key: documentAuthoringPluginKey,
          state: {
            init: () => lifecycle,
            apply: (_tr, value) => value,
          },
        }),
      ],
    });

    const root = document.createElement("div");
    root.className = "sc-course-document-editor";
    document.body.append(root);
    const environment = createAuthoringEditorNavigationEnvironment({
      blockDefinitions,
      layoutDefinitions: layoutRegistry,
      getDocumentTree: lifecycle.documentTree.getSnapshot,
      root,
      view: { dom: root, state },
    });

    const readEnclosingLayerId = (locationId: EmbeddedNodeId): string | null => {
      const targetLocation = lifecycle.documentTree.getSnapshot().locationById.get(locationId);
      expect(targetLocation).toBeDefined();
      const tr = environment.createActivationTransaction(requirePresent(targetLocation));
      expect(tr).not.toBeNull();
      const $from = requirePresent(tr).selection.$from;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const node = $from.node(depth);
        if (node.type.name === "layer") return String(node.attrs["id"] ?? "");
      }
      return null;
    };

    // Activating the outer Region or logical Section lands in open layer2, not hidden layer1.
    expect(readEnclosingLayerId(ids.region)).toBe(ids.layer2);
    expect(readEnclosingLayerId(ids.section)).toBe(ids.layer2);

    lifecycle.dispose();
  });
});

function createLayeredHarness() {
  const layeredSchema = new Schema({
    nodes: {
      doc: { content: "surface+" },
      text: { group: "inline" },
      paragraph: { attrs: { id: { default: null } }, content: "text*" },
      layer: { attrs: { id: { default: null } }, content: "(paragraph | grid)+" },
      cell: { attrs: { id: { default: null } }, content: "layer+" },
      grid: { attrs: { id: { default: null } }, content: "cell+" },
      region: { attrs: { id: { default: null } }, content: "layer+" },
      surface: { attrs: { id: { default: null } }, content: "region+" },
    },
  });
  const ids = {
    surface: EmbeddedNodeIdSchema.parse("laysurf00001"),
    region: EmbeddedNodeIdSchema.parse("layreg000001"),
    outerVisible: EmbeddedNodeIdSchema.parse("layoutv00001"),
    outerHidden: EmbeddedNodeIdSchema.parse("layouth00002"),
    grid: EmbeddedNodeIdSchema.parse("laygrid00001"),
    cell: EmbeddedNodeIdSchema.parse("laycell00001"),
    innerVisible: EmbeddedNodeIdSchema.parse("layinv000001"),
    innerHidden: EmbeddedNodeIdSchema.parse("layinh000002"),
    target: EmbeddedNodeIdSchema.parse("laytarg00001"),
  };
  const doc = layeredSchema.node("doc", null, [
    layeredSchema.node("surface", { id: ids.surface }, [
      layeredSchema.node("region", { id: ids.region }, [
        layeredSchema.node("layer", { id: ids.outerVisible }, [
          layeredSchema.node("paragraph", { id: "layp00000001" }, layeredSchema.text("Visible")),
        ]),
        layeredSchema.node("layer", { id: ids.outerHidden }, [
          layeredSchema.node("grid", { id: ids.grid }, [
            layeredSchema.node("cell", { id: ids.cell }, [
              layeredSchema.node("layer", { id: ids.innerVisible }, [
                layeredSchema.node(
                  "paragraph",
                  { id: "layp00000002" },
                  layeredSchema.text("Inner visible"),
                ),
              ]),
              layeredSchema.node("layer", { id: ids.innerHidden }, [
                layeredSchema.node(
                  "paragraph",
                  { id: ids.target },
                  layeredSchema.text("Inner hidden target"),
                ),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]),
  ]);

  const root = document.createElement("div");
  root.className = "sc-course-document-editor";
  document.body.append(root);
  const outerLayer = document.createElement("div");
  outerLayer.dataset["node"] = "layer";
  outerLayer.dataset["layerId"] = ids.outerHidden;
  outerLayer.dataset["layerState"] = "active";
  const gridFrame = document.createElement("div");
  gridFrame.dataset["authoringFrame"] = "grid";
  gridFrame.dataset["id"] = ids.grid;
  gridFrame.getBoundingClientRect = () => rect({ top: 700, bottom: 760 });
  const innerHiddenLayer = document.createElement("div");
  innerHiddenLayer.dataset["node"] = "layer";
  innerHiddenLayer.dataset["layerId"] = ids.innerHidden;
  innerHiddenLayer.dataset["layerState"] = "active";
  gridFrame.append(innerHiddenLayer);
  outerLayer.append(gridFrame);
  root.append(outerLayer);

  const state = EditorState.create({ doc });
  const snapshot = semanticSnapshot(doc);
  const environment = createAuthoringEditorNavigationEnvironment({
    blockDefinitions,
    getDocumentTree: () => snapshot,
    root,
    view: { dom: root, state },
  });
  return {
    environment,
    innerHiddenLayer,
    innerHiddenLayerId: ids.innerHidden,
    outerLayer,
    targetLocation: requirePresent(snapshot.locationById.get(ids.target)),
    window: requirePresent(root.ownerDocument.defaultView),
  };
}

function createHarness(options: { parent?: HTMLElement; unavailable?: boolean } = {}) {
  const root = document.createElement("div");
  root.className = "sc-course-document-editor";
  (options.parent ?? document.body).append(root);
  const frame = document.createElement("section");
  setAttributes(frame, surfaceAuthoringFrameAttributes({ surfaceId: SURFACE_ID }));
  root.append(frame);
  let state = EditorState.create({
    doc: options.unavailable
      ? schema.node("doc", null, [schema.node("unavailable_surface", { id: SURFACE_ID })])
      : schema.node("doc", null, [surfaceNode()]),
  });
  let snapshot = semanticSnapshot(state.doc);
  const view = {
    dom: root,
    get state() {
      return state;
    },
  };
  const environment = createAuthoringEditorNavigationEnvironment({
    blockDefinitions,
    getDocumentTree: () => snapshot,
    root,
    view,
  });

  return {
    environment,
    frame,
    replace(doc: ProseMirrorNode) {
      state = EditorState.create({ doc });
      snapshot = semanticSnapshot(doc);
    },
    root,
    get snapshot() {
      return snapshot;
    },
    window: requirePresent(root.ownerDocument.defaultView),
  };
}

function surfaceNode(): ProseMirrorNode {
  return schema.node("surface", { id: SURFACE_ID }, [
    schema.node("paragraph", { id: TARGET_ID }, schema.text("Target")),
  ]);
}

function semanticSnapshot(doc: ProseMirrorNode): DocumentTreeSnapshot {
  const locations: DocumentItemLocation[] = [];
  doc.descendants((node, pos) => {
    const parsed = EmbeddedNodeIdSchema.safeParse(node.attrs["id"]);
    if (!parsed.success) return true;
    locations.push(location(parsed.data, node.type.name, pos));
    return true;
  });
  return {
    diagnostics: [],
    itemById: new Map(),
    locationById: new Map(locations.map((current) => [current.id, current])),
    mode: "page",
    parentById: new Map(),
    revision: 0,
    roots: [],
  };
}

function location(id: EmbeddedNodeId, nodeType: string, from: number): DocumentItemLocation {
  return {
    activationPath: [],
    authoringAnchorId: null,
    from,
    id,
    nodeType,
    selectionTarget: { kind: "node", pos: from },
    surfaceId: nodeType === "surface" || nodeType === "unavailable_surface" ? id : SURFACE_ID,
    to: from + 2,
  };
}

function setAttributes(element: HTMLElement, attributes: Record<string, string>): void {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
}

function rect({ top, bottom }: { top: number; bottom: number }): DOMRect {
  return {
    bottom,
    height: bottom - top,
    left: 0,
    right: 100,
    top,
    width: 100,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function setScrollableMetrics(
  element: HTMLElement,
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number },
): void {
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: metrics.clientHeight },
    scrollHeight: { configurable: true, value: metrics.scrollHeight },
    scrollTop: { configurable: true, value: metrics.scrollTop, writable: true },
  });
}

function installScrollBy(
  element: HTMLElement,
  label: string,
  order: string[],
  onScroll: (actualTop: number) => void,
) {
  const scrollBy = vi.fn(({ top = 0 }: ScrollToOptions) => {
    order.push(label);
    queueMicrotask(() => {
      const nextTop = Math.max(
        0,
        Math.min(element.scrollTop + top, element.scrollHeight - element.clientHeight),
      );
      const actualTop = nextTop - element.scrollTop;
      element.scrollTop = nextTop;
      onScroll(actualTop);
      element.dispatchEvent(new Event("scrollend"));
    });
  });
  Object.defineProperty(element, "scrollBy", { configurable: true, value: scrollBy });
  return scrollBy;
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("Expected a fixture value.");
  return value;
}
