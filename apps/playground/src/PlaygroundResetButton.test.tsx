// @vitest-environment happy-dom

import "fake-indexeddb/auto";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PlaygroundResetButton } from "./PlaygroundResetButton";

import { browserMediaPort } from "./ports/browserMediaPort";
import { PUBLICATION_STORE, resetBrowserStorage } from "./ports/browserStorageDb";

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await resetBrowserStorage();
});

describe("PlaygroundResetButton", () => {
  it("uses the accessible authoring header icon action", async () => {
    const user = userEvent.setup();
    render(<PlaygroundResetButton artifactId="test-document" />);

    const reset = screen.getByRole("button", { name: "Reset playground" });
    expect(reset).toHaveClass("sc-icon-button");
    expect(reset).toHaveTextContent("");

    await user.hover(reset);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Reset playground");
  });

  it("handles immediate double activation, announces a rejected delete, and retries", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    const releaseUrls = vi.spyOn(browserMediaPort, "releaseUrls");
    const deleteRecord = Reflect.get(
      IDBObjectStore.prototype,
      "delete",
    ) as IDBObjectStore["delete"];
    const deletes = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      const request = deleteRecord.call(this, key);
      if (this.name === PUBLICATION_STORE) this.transaction.abort();
      return request;
    });
    render(<PlaygroundResetButton artifactId="test-document" />);
    const reset = screen.getByRole("button", { name: "Reset playground" });

    act(() => {
      fireEvent.click(reset);
      fireEvent.click(reset);
    });
    expect(reset).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveBeenCalledTimes(1);

    expect(await screen.findByRole("alert")).toHaveTextContent("Try Reset playground again");
    expect(reset).toHaveAttribute("aria-disabled", "false");
    expect(deletes).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    expect(releaseUrls).not.toHaveBeenCalled();

    deletes.mockRestore();
    await userEvent.setup().click(reset);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(releaseUrls).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
