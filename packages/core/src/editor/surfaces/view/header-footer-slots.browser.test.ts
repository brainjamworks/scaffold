import { getSchema } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";

import {
  createEmptySurfaceHeaderFooterNode,
  SurfaceFooterNode,
  SurfaceHeaderFooterSlotNode,
  SurfaceHeaderNode,
  SURFACE_HEADER_FOOTER_NODE_TYPES,
} from "../model/nodes/header-footer-slots";

import "./header-footer-slots.css";

const schema = getSchema([
  StarterKit.configure({ paragraph: false }),
  ExtendedParagraph,
  SurfaceHeaderNode,
  SurfaceFooterNode,
  SurfaceHeaderFooterSlotNode,
]);
const serializer = DOMSerializer.fromSchema(schema);

const mountedStyles: HTMLStyleElement[] = [];

afterEach(() => {
  for (const style of mountedStyles.splice(0)) style.remove();
  document.body.replaceChildren();
});

describe("Surface header and footer slot geometry", () => {
  it.each(SURFACE_HEADER_FOOTER_NODE_TYPES)(
    "allows adapter-layer overrides without losing the three positions of %s",
    (nodeType) => {
      const slotName = nodeType === "surface_header" ? "surface-header" : "surface-footer";
      const adapterStyles = document.createElement("style");
      adapterStyles.textContent = `
      @layer sc-adapters {
        [data-slot="${slotName}"] {
          column-gap: 1px;
        }
      }
    `;
      document.head.append(adapterStyles);
      mountedStyles.push(adapterStyles);

      const node = createEmptySurfaceHeaderFooterNode(schema, nodeType);
      if (!node) throw new Error(`Unable to create ${nodeType}`);
      const wrapper = serializer.serializeNode(node);
      if (!(wrapper instanceof HTMLElement)) throw new Error(`Unable to render ${nodeType}`);
      document.body.append(wrapper);

      const style = getComputedStyle(wrapper);
      expect(style.display).toBe("grid");
      expect(style.gridTemplateColumns.split(" ")).toHaveLength(3);
      expect(
        Array.from(wrapper.children, (slot) => getComputedStyle(slot).gridColumnStart),
      ).toEqual(["1", "2", "3"]);
      expect(style.columnGap).toBe("1px");
    },
  );
});
