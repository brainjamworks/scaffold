// @vitest-environment happy-dom

import { hideOthers } from "aria-hidden";
import { describe, expect, it } from "vite-plus/test";

import { inertOthers } from "./inert-others";

describe("inertOthers", () => {
  it.each([true, false])(
    "releases inert and ARIA isolation independently (inert first: %s)",
    (inertFirst) => {
      const root = document.createElement("div");
      const background = document.createElement("div");
      const kept = document.createElement("div");
      const alreadyHidden = document.createElement("div");
      alreadyHidden.setAttribute("aria-hidden", "true");
      alreadyHidden.setAttribute("inert", "");
      root.append(background, kept, alreadyHidden);
      const releaseInert = inertOthers([kept], root, "data-modal-inert");
      const releaseHidden = hideOthers(kept, root);

      expect(background.hasAttribute("inert")).toBe(true);
      expect(background.getAttribute("aria-hidden")).toBe("true");
      if (inertFirst) {
        releaseInert();
        expect(background.hasAttribute("inert")).toBe(false);
        expect(background.getAttribute("aria-hidden")).toBe("true");
        releaseHidden();
      } else {
        releaseHidden();
        expect(background.hasAttribute("aria-hidden")).toBe(false);
        expect(background.hasAttribute("inert")).toBe(true);
        releaseInert();
      }

      expect(background.hasAttribute("inert")).toBe(false);
      expect(background.hasAttribute("aria-hidden")).toBe(false);
      expect(alreadyHidden.getAttribute("inert")).toBe("");
      expect(alreadyHidden.getAttribute("aria-hidden")).toBe("true");
    },
  );

  it("keeps sibling and marker claims until their last release across overlapping roots", () => {
    const root = document.createElement("div");
    const branch = document.createElement("div");
    const background = document.createElement("div");
    const sibling = document.createElement("div");
    const content = document.createElement("div");
    const overlay = document.createElement("div");
    const control = document.createElement("button");
    content.append(control);
    branch.append(background, content, overlay);
    root.append(sibling, branch);
    background.setAttribute("data-parent-inert", "previous");

    const releaseParent = inertOthers([content, overlay], root, "data-parent-inert");
    const releaseChild = inertOthers([content], branch, "data-child-inert");
    const releaseDuplicate = inertOthers([content], branch, "data-child-inert");

    expect(sibling.hasAttribute("inert")).toBe(true);
    expect(branch.hasAttribute("inert")).toBe(false);
    expect(control.hasAttribute("inert")).toBe(false);
    expect(overlay.hasAttribute("inert")).toBe(true);
    releaseParent();
    expect(sibling.hasAttribute("inert")).toBe(false);
    expect(background.hasAttribute("inert")).toBe(true);
    expect(background.getAttribute("data-parent-inert")).toBe("previous");
    releaseChild();
    expect(background.getAttribute("data-child-inert")).toBe("true");
    expect(overlay.hasAttribute("inert")).toBe(true);
    releaseDuplicate();
    expect(background.hasAttribute("data-child-inert")).toBe(false);
    expect(background.hasAttribute("inert")).toBe(false);
    expect(overlay.hasAttribute("inert")).toBe(false);
  });
});
