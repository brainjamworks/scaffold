import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { startTransition, Suspense, use, useState } from "react";
import { render } from "vitest-browser-react";
import { expect, it, vi } from "vite-plus/test";

import { LayerNode } from "@/document/model/layers/layer-node";
import { builtInLayoutRegistry } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";

import { createLayerNodeViewComponent, type LayerNodeViewOwnerResolution } from "./layer-node-view";

it("detaches with the last committed owner when an owner change suspends", async () => {
  const initialOwner = EmbeddedNodeIdSchema.parse("firstOwner01");
  const nextOwner = EmbeddedNodeIdSchema.parse("secondOwnr02");
  const layerId = EmbeddedNodeIdSchema.parse("layerProbe01");
  const editor = new Editor({
    element: null,
    extensions: [
      StarterKit,
      LayerNode.extend({
        content: "paragraph+",
        addAttributes: () => ({ id: { default: layerId } }),
      }),
    ],
    content: {
      type: "doc",
      content: [{ type: "layer", attrs: { id: layerId }, content: [{ type: "paragraph" }] }],
    },
  });
  const node = editor.state.doc.child(0);

  let resolution: LayerNodeViewOwnerResolution = { status: "owned", ownerId: initialOwner };
  const unsubscribe = vi.fn();
  const subscribe = vi.fn(() => unsubscribe);
  const attempt = vi.fn();
  const suspension = new Promise<never>(() => {});
  const LayerNodeView = createLayerNodeViewComponent({
    blockDefinitions: builtInBlockRegistry,
    layoutDefinitions: builtInLayoutRegistry,
    projection: {
      ownerId: () => initialOwner,
      resolveOwner: (_editor, _layerId, { previouslyOwned }) => {
        attempt(resolution, previouslyOwned);
        return resolution;
      },
      isActive: () => true,
      subscribe,
    },
  });

  function PendingOwner() {
    use(suspension);
    return null;
  }

  function Harness() {
    const [phase, setPhase] = useState<"current" | "pending" | "removed">("current");

    return (
      <>
        <button
          onClick={() => {
            resolution = { status: "owned", ownerId: nextOwner };
            startTransition(() => setPhase("pending"));
          }}
        >
          Try next owner
        </button>
        <button
          onClick={() => {
            resolution = { status: "removed" };
            setPhase("removed");
          }}
        >
          Remove owner
        </button>
        <Suspense fallback={<div>Pending owner</div>}>
          <LayerNodeView editor={editor} node={node} />
          {phase === "pending" && <PendingOwner />}
        </Suspense>
      </>
    );
  }

  const screen = await render(<Harness />);
  try {
    const wrapper = screen.container.querySelector(`[data-layer-id="${layerId}"]`);
    expect(wrapper).toHaveAttribute("data-layer-owner-id", initialOwner);
    expect(subscribe).toHaveBeenCalledTimes(1);

    await screen.getByRole("button", { name: "Try next owner" }).click();
    await expect
      .poll(() => attempt.mock.calls)
      .toContainEqual([{ status: "owned", ownerId: nextOwner }, true]);
    expect(wrapper).toHaveAttribute("data-layer-owner-id", initialOwner);
    expect(wrapper).not.toHaveAttribute("hidden");

    await screen.getByRole("button", { name: "Remove owner" }).click();
    expect(screen.container.querySelector(`[data-layer-id="${layerId}"]`)).toBe(wrapper);
    expect(wrapper).toHaveAttribute("data-layer-owner-id", initialOwner);
    expect(wrapper).toHaveAttribute("hidden");
    expect(wrapper).toHaveAttribute("inert");
    expect(wrapper).toHaveAttribute("aria-hidden", "true");
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
  } finally {
    await screen.unmount();
    editor.destroy();
  }
});
