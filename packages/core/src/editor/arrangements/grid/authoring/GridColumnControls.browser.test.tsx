import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser/context";

import { GridColumnControls } from "./GridColumnControls";

describe("GridColumnControls in Chromium", () => {
  it("restores the preview on native capture loss and accepts the next drag", async () => {
    const onCommitResize = vi.fn(() => true);
    const { getByRole } = render(
      <div data-authoring-frame="grid" style={{ width: 100 }}>
        <GridColumnControls columnWidths={[1, 1]} editable onCommitResize={onCommitResize} />
      </div>,
    );
    const handle = getByRole("separator");
    const { left, top } = handle.getBoundingClientRect();
    const x = left + 2;
    const y = top + 2;
    const session = cdp();
    let capturedPointer: number | undefined;
    handle.addEventListener("pointerdown", (event) => {
      capturedPointer = event.pointerId;
    });

    const lostCapture = vi.fn((event: PointerEvent) => event.isTrusted);
    handle.addEventListener("lostpointercapture", lostCapture);

    const press = async () => {
      await session.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        button: "none",
        buttons: 0,
      });
      await session.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        buttons: 1,
        clickCount: 1,
      });
    };
    const move = (delta: number) =>
      session.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: x + delta,
        y,
        button: "left",
        buttons: 1,
      });
    const release = () =>
      session.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: x + 10,
        y,
        button: "left",
        clickCount: 1,
      });

    await press();
    try {
      await move(10);
      await expect
        .poll(() => handle.style.getPropertyValue("--sc-grid-column-position"))
        .toContain("60%");
      if (capturedPointer === undefined) throw new Error("Expected native pointer capture");
      expect(handle.hasPointerCapture(capturedPointer)).toBe(true);
      handle.releasePointerCapture(capturedPointer);
      await move(20);
      await expect
        .poll(() => handle.style.getPropertyValue("--sc-grid-column-position"))
        .toContain("50%");
    } finally {
      await release();
    }

    expect(lostCapture).toHaveReturnedWith(true);
    expect(onCommitResize).not.toHaveBeenCalled();
    await press();
    try {
      await move(10);
    } finally {
      await release();
    }
    expect(onCommitResize).toHaveBeenCalledOnce();
  });
});
