// @vitest-environment happy-dom

import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { AppNotificationsProvider, useAppNotifications } from "./AppNotifications";

interface MockToastOptions {
  customAriaLabel?: string;
  duration?: number;
  id?: string | number;
  toasterId?: string;
}

type MockToastRenderer = (id: string | number) => ReactNode;

const sonner = vi.hoisted(() => ({
  custom: vi.fn<(renderToast: MockToastRenderer, options: MockToastOptions) => string | number>(),
  dismiss: vi.fn<(id: string | number) => void>(),
  getToasts: vi.fn<() => MockToastOptions[]>(),
}));

vi.mock("sonner", () => ({
  Toaster: ({
    customAriaLabel,
    expand,
    id,
    mobileOffset,
    theme,
    visibleToasts,
  }: {
    customAriaLabel?: string;
    expand?: boolean;
    id?: string;
    mobileOffset?: { top?: number };
    theme?: string;
    visibleToasts?: number;
  }) => (
    <div
      data-expand={expand ? "true" : "false"}
      data-testid="sonner-toaster"
      data-theme={theme}
      data-toaster-id={id}
      data-mobile-top={mobileOffset?.top}
      data-visible-toasts={visibleToasts}
      aria-label={customAriaLabel}
    />
  ),
  toast: {
    custom: sonner.custom,
    dismiss: sonner.dismiss,
    getToasts: sonner.getToasts,
  },
}));

function renderNotifications(appearance: "light" | "dark") {
  return renderHook(useAppNotifications, {
    wrapper: ({ children }) => (
      <AppNotificationsProvider appearance={appearance}>{children}</AppNotificationsProvider>
    ),
  }).result;
}

function toastCall(index: number): [MockToastRenderer, MockToastOptions] {
  const call = sonner.custom.mock.calls.at(index);
  if (!call) throw new Error(`Expected Sonner custom toast call at index ${index}`);
  return call;
}

describe("AppNotifications", () => {
  beforeEach(() => {
    sonner.custom.mockReset();
    sonner.custom.mockImplementation(
      (_renderToast: MockToastRenderer, options: MockToastOptions) =>
        options.id ?? "sonner-generated-id",
    );
    sonner.dismiss.mockReset();
    sonner.getToasts.mockReset();
    sonner.getToasts.mockReturnValue([]);
  });

  it("preserves line terminators in the React root prefix", () => {
    function Trigger() {
      const notifications = useAppNotifications();
      return <button onClick={() => notifications.notify("info", "Ready")}>Notify</button>;
    }
    const host = document.createElement("div");
    const root = createRoot(host, { identifierPrefix: "host\nframe" });
    try {
      act(() =>
        root.render(
          <AppNotificationsProvider appearance="light">
            <Trigger />
          </AppNotificationsProvider>,
        ),
      );
      const button = host.querySelector("button");
      if (!button) throw new Error("Missing notification trigger");
      act(() => button.click());
      expect(toastCall(-1)[1].id).toContain("host\nframe");
    } finally {
      act(() => root.unmount());
    }
  });

  it("targets one dark App notification viewport", () => {
    const notifications = renderNotifications("dark");

    const toaster = screen.getByLabelText("Authoring notifications (Alt+T)");
    expect(toaster).toHaveAttribute("data-theme", "dark");
    expect(toaster).toHaveAttribute("aria-label", "Authoring notifications (Alt+T)");
    expect(toaster).toHaveAttribute("data-expand", "false");
    expect(toaster).toHaveAttribute("data-mobile-top", "80");
    expect(toaster).toHaveAttribute("data-visible-toasts", "3");

    act(() => {
      notifications.current.notify("info", "Document ready");
    });

    const [, options] = toastCall(-1);
    expect(options.toasterId).toBe(toaster.getAttribute("data-toaster-id"));
    expect(options.id).toMatch(/^sc-app-notification-/);
  });

  it.each([
    ["info", "status", "polite", 4_000],
    ["success", "status", "polite", 4_000],
    ["warning", "status", "polite", 6_000],
    ["error", "alert", "assertive", 8_000],
    ["progress", "status", "polite", Infinity],
  ] as const)(
    "renders %s with its App live-region and duration policy",
    (intent, role, live, duration) => {
      const notifications = renderNotifications("light");

      let notificationId = "";
      act(() => {
        notificationId = notifications.current.notify(intent, `${intent} message`);
      });

      const [renderToast, options] = toastCall(-1);
      render(renderToast(notificationId));

      expect(options.duration).toBe(duration);
      expect(screen.getByRole(role)).toHaveAttribute("aria-live", live);
      expect(screen.getByRole(role)).toHaveAttribute("data-intent", intent);
      expect(screen.getByText(`${intent} message`)).toBeVisible();
    },
  );

  it("updates and dismisses one stable notification within its scope", () => {
    const notifications = renderNotifications("light");

    act(() => {
      const notificationId = notifications.current.notify("progress", "Publishing");
      notifications.current.update(notificationId, "success", "Published");
      notifications.current.dismiss(notificationId);

      const [, firstOptions] = toastCall(0);
      const [, secondOptions] = toastCall(1);
      expect(secondOptions.id).toBe(notificationId);
      expect(secondOptions.toasterId).toBe(firstOptions.toasterId);
      expect(secondOptions.duration).toBe(4_000);
      expect(sonner.dismiss).toHaveBeenCalledWith(notificationId);
    });
  });

  it("dismisses only active owned entries and ignores commands retained after teardown", async () => {
    const owner = renderHook(useAppNotifications, {
      wrapper: ({ children }) => (
        <StrictMode>
          <AppNotificationsProvider appearance="light">{children}</AppNotificationsProvider>
        </StrictMode>
      ),
    });
    const sibling = renderNotifications("dark");
    const notifications = owner.result.current;
    await act(async () => {});
    expect(sonner.getToasts).not.toHaveBeenCalled();
    const regular = notifications.notify("progress", "Publishing");
    const publication = notifications.notify("info", "Publication", { announce: false });
    const dismissed = notifications.notify("info", "Dismissed");
    notifications.dismiss(dismissed);
    const siblingId = sibling.current.notify("progress", "Sibling");
    sonner.getToasts.mockReturnValue([toastCall(0)[1], toastCall(1)[1], toastCall(3)[1]]);

    owner.unmount();
    notifications.update(regular, "success", "Immediate completion");
    notifications.dismiss(publication);
    notifications.notify("info", "Immediate notification");
    expect(sonner.custom).toHaveBeenCalledTimes(4);
    expect(sonner.dismiss.mock.calls).toEqual([[dismissed]]);

    await act(async () => {});

    expect(sonner.dismiss.mock.calls).toEqual([[dismissed], [regular], [publication]]);
    notifications.update(regular, "success", "Late completion");
    notifications.dismiss(publication);
    notifications.notify("info", "Late notification");
    expect(sonner.custom).toHaveBeenCalledTimes(4);
    expect(sonner.dismiss.mock.calls).toEqual([[dismissed], [regular], [publication]]);
    expect(sonner.dismiss).not.toHaveBeenCalledWith(siblingId);
  });

  it.each(["{Enter}", " "])("dismisses from the keyboard with %s", async (key) => {
    const user = userEvent.setup();
    const notifications = renderNotifications("light");

    let notificationId = "";
    act(() => {
      notificationId = notifications.current.notify("warning", "Check this document");
    });
    const [renderToast] = toastCall(-1);
    render(renderToast(notificationId));

    const dismiss = screen.getByRole("button", { name: "Dismiss notification" });
    dismiss.focus();
    await user.keyboard(key);

    expect(sonner.dismiss).toHaveBeenCalledWith(notificationId);
  });
});
