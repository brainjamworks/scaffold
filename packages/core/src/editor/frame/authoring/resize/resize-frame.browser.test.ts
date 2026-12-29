import { expect, it } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser/context";

import "@/styles/globals.css";
import { createResizeHandle } from "./resize-handle";
import "./resize-frame.css";

it("keeps keyboard focus visible on a clipped resize target in forced colours", async () => {
  const session = cdp();
  const wrapper = document.createElement("div");
  wrapper.className = "sc-block-resize-wrapper";
  wrapper.dataset.authoringFrameWrapperActive = "";
  wrapper.dataset.resizeWrapper = "";
  wrapper.dataset.boundedPlacement = "fill";
  wrapper.style.cssText = "width: 180px; height: 100px; overflow: hidden";
  const handle = createResizeHandle("bottom-right");
  wrapper.append(handle);
  document.body.append(wrapper);
  try {
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: "active" }],
    });
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    await userEvent.tab();
    expect(document.activeElement).toBe(handle);
    expect(handle.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(handle);
    expect(style.boxShadow).toBe("none");
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineOffset).toBe("-2px");
    expect(style.outlineColor).not.toBe("rgba(0, 0, 0, 0)");
  } finally {
    await session.send("Emulation.setEmulatedMedia", { features: [] });
    wrapper.remove();
    document.querySelector("[data-authoring-resize-handle-description]")?.remove();
  }
});
