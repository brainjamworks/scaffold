import { requirePresent } from "@/document/authoring/testing/require-present";
// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { IconCatalog } from "@/ui/icons/catalog";
import type { MediaPort } from "@/host/ports/media";
import { catalogIconValue, mediaIconValue } from "@/schemas/media/icon";
import {
  AUTHORING_CHROME_ATTR,
  AuthoringChromeKind,
} from "@/editor/interactions/dom/authoring-chrome";

let ScaffoldServicesProvider: typeof import("@/host/providers/ScaffoldServicesProvider").ScaffoldServicesProvider;
let IconPicker: typeof import("./IconPicker").IconPicker;
let iconCatalog: typeof import("@/ui/icons/catalog");

vi.mock("@/ui/icons/lucide-icons.json", () => ({
  default: {
    icons: { "arrow-left": [["path", { d: "m12 19-7-7 7-7" }]] },
    categories: { arrows: { title: "Arrows", icon: "arrow-left", icons: ["arrow-left"] } },
  },
}));

vi.mock("@/ui/icons/emojis.json", () => ({
  default: {
    groups: [
      {
        name: "Smileys & Emotion",
        slug: "smileys-emotion",
        emojis: [{ emoji: "😀", name: "grinning face" }],
      },
    ],
  },
}));

describe("IconPicker", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ ScaffoldServicesProvider } = await import("@/host/providers/ScaffoldServicesProvider"));
    iconCatalog = await import("@/ui/icons/catalog");
    ({ IconPicker } = await import("./IconPicker"));

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() =>
      DOMRect.fromRect({
        height: 32,
        width: 96,
        x: 48,
        y: 48,
      }),
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function mockClientRects(
      this: Element,
    ) {
      const rect = this.getBoundingClientRect();
      return Object.assign([rect], {
        item: (index: number) => (index === 0 ? rect : null),
      });
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function clientWidth(
      this: HTMLElement,
    ) {
      return this === document.documentElement || this === document.body ? 1024 : 96;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function clientHeight(
      this: HTMLElement,
    ) {
      return this === document.documentElement || this === document.body ? 768 : 32;
    });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function scrollWidth(
      this: HTMLElement,
    ) {
      return this.clientWidth;
    });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function scrollHeight(
      this: HTMLElement,
    ) {
      return this.clientHeight;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("loads the lazy icon and emoji catalog when opened", async () => {
    const onValueChange = vi.fn();
    render(
      <IconPicker
        value={null}
        fallbackValue={catalogIconValue("info")}
        onValueChange={onValueChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: /search icons/i }));
    });

    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /select .+ icon/i }).length).toBeGreaterThan(0);
    });

    const firstIconButton = requirePresent(
      screen.getAllByRole("button", {
        name: /select .+ icon/i,
      })[0],
    );
    const iconName = firstIconButton.getAttribute("title");
    expect(iconName).not.toBeNull();
    await userEvent.click(firstIconButton);
    expect(onValueChange).toHaveBeenCalledWith(catalogIconValue(requirePresent(iconName)));

    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));

    await userEvent.click(screen.getByRole("tab", { name: /emoji/i }));
    expect(
      await screen.findAllByRole("button", { name: /select grinning face/i }),
    ).not.toHaveLength(0);
  });

  it("keeps delayed autofocus from the closed popover out of a reopened picker", async () => {
    render(
      <IconPicker value={null} fallbackValue={catalogIconValue("info")} onValueChange={vi.fn()} />,
    );
    const trigger = screen.getByRole("button", { name: /default icon/i });
    const deferredCallbacks: Array<() => void> = [];
    const schedule = globalThis.setTimeout.bind(globalThis);
    const timerSpy = vi.spyOn(window, "setTimeout").mockImplementation((callback, delay) => {
      if (delay === 0) {
        deferredCallbacks.push(() => callback());
        return schedule(() => {}, 0);
      }
      return schedule(callback, delay);
    });
    try {
      fireEvent.click(trigger);
    } finally {
      timerSpy.mockRestore();
    }
    const firstSearch = screen.getByRole("searchbox");
    expect(deferredCallbacks.length).toBeGreaterThan(0);

    fireEvent.click(trigger);
    await waitFor(() => expect(firstSearch).not.toBeInTheDocument());
    fireEvent.click(trigger);
    const replacement = await screen.findByRole("searchbox");
    await waitFor(() => expect(replacement).toHaveFocus());
    const emojiTab = screen.getByRole("tab", { name: "Emoji" });
    emojiTab.focus();

    for (const callback of deferredCallbacks) callback();
    expect(emojiTab).toHaveFocus();
  });

  it("reads current shared catalog state when the initiating picker has unmounted", async () => {
    let rejectPending: (error: Error) => void = () => {
      throw new Error("Catalog request did not start");
    };
    const pending = new Promise<IconCatalog>((_resolve, reject) => {
      rejectPending = reject;
    });
    const cause = new Error("Catalog import failed");
    const reportFailure = vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.spyOn(iconCatalog, "loadIconCatalog").mockReturnValueOnce(pending);
    const picker = () => (
      <IconPicker value={null} fallbackValue={catalogIconValue("info")} onValueChange={vi.fn()} />
    );
    const original = render(picker());
    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));
    expect(load).toHaveBeenCalledOnce();
    original.unmount();

    const replacement = render(picker());
    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: /select .+ icon/i }).length).toBeGreaterThan(0);
    });
    await act(async () => rejectPending(cause));

    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("Failed to load the icon catalog", cause);
    expect(screen.queryByText("Catalog unavailable")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /select .+ icon/i }).length).toBeGreaterThan(0);
    replacement.unmount();
  });

  it("observes a shared catalog load failure and refreshes the picker after retry", async () => {
    let failLoad: (error: Error) => void = () => {
      throw new Error("Expected the shared catalog request to start.");
    };
    const pendingLoad = new Promise<IconCatalog>((_resolve, reject) => {
      failLoad = reject;
    });
    const readCatalogState = iconCatalog.getIconCatalogState;
    const loadCatalog = iconCatalog.loadIconCatalog;
    let failed = false;
    const cause = new Error("Catalog import failed");
    const reportFailure = vi.spyOn(console, "error").mockImplementation(() => {});
    const state = vi.spyOn(iconCatalog, "getIconCatalogState").mockImplementation(() => ({
      loaded: false,
      loading: !failed,
      error: failed ? cause.message : null,
    }));
    vi.spyOn(iconCatalog, "loadIconCatalog")
      .mockReturnValueOnce(pendingLoad)
      .mockImplementationOnce(() => {
        state.mockImplementation(readCatalogState);
        return loadCatalog();
      });

    render(
      <IconPicker value={null} fallbackValue={catalogIconValue("info")} onValueChange={vi.fn()} />,
    );

    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));
    expect(await screen.findByText("Loading catalog")).toBeInTheDocument();
    failed = true;
    failLoad(cause);
    expect(await screen.findByText("Catalog unavailable")).toBeInTheDocument();
    expect(reportFailure).toHaveBeenCalledWith("Failed to load the icon catalog", cause);

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      (await screen.findAllByRole("button", { name: /select .+ icon/i })).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Catalog unavailable")).toBeNull();
  });

  it("marks the picker content as editor floating authoring chrome", async () => {
    render(
      <IconPicker value={null} fallbackValue={catalogIconValue("info")} onValueChange={vi.fn()} />,
    );

    await userEvent.click(screen.getByRole("button", { name: /default icon/i }));

    const searchInput = await screen.findByRole("searchbox", { name: /search icons/i });
    const popoverContent = searchInput.closest(`[${AUTHORING_CHROME_ATTR}]`);

    expect(popoverContent?.getAttribute(AUTHORING_CHROME_ATTR)).toBe(AuthoringChromeKind.Popover);
    expect(popoverContent?.classList.contains("sc-icon-emoji-picker-content")).toBe(true);
  });

  it("selects image icons from managed media", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const media: MediaPort = {
      resolve: async () => "https://example.com/logo.png",
      upload: async () => {
        throw new Error("not used");
      },
      list: async () => [
        {
          id: "logo-media-id",
          url: "https://example.com/logo.png",
          mediaType: "image",
          fileName: "logo.png",
          mimeType: "image/png",
          size: 1234,
        },
      ],
    };

    render(
      <ScaffoldServicesProvider ports={{ media }}>
        <IconPicker
          value={null}
          fallbackValue={catalogIconValue("info")}
          onValueChange={onValueChange}
        />
      </ScaffoldServicesProvider>,
    );

    await user.click(screen.getByRole("button", { name: /default icon/i }));
    await user.click(screen.getByRole("button", { name: "Image" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Choose image icon",
    });
    expect(within(dialog).queryByText("Audio")).toBeNull();
    expect(within(dialog).queryByText("Video")).toBeNull();

    await user.click(
      await within(dialog).findByRole("button", {
        name: "Choose image: logo.png",
      }),
    );

    expect(onValueChange).toHaveBeenCalledWith(mediaIconValue("logo-media-id"));
  });

  it("returns focus to the icon trigger when the managed-image dialog closes", async () => {
    const user = userEvent.setup();
    const media: MediaPort = {
      resolve: async () => "https://example.com/logo.png",
      upload: async () => {
        throw new Error("not used");
      },
      list: async () => [],
    };

    render(
      <ScaffoldServicesProvider ports={{ media }}>
        <IconPicker value={null} fallbackValue={catalogIconValue("info")} onValueChange={vi.fn()} />
      </ScaffoldServicesProvider>,
    );

    const trigger = screen.getByRole("button", { name: /default icon/i });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Image" }));
    await screen.findByRole("dialog", { name: "Choose image icon" });
    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Choose image icon" })).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });
});
