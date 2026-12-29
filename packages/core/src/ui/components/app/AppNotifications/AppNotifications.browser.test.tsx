import { StrictMode, useState } from "react";
import { toast } from "sonner";
import { render as renderBrowserReact } from "vitest-browser-react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { requirePresent } from "@/ui/testing/require-present";

import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import "@/styles/globals.css";

import { AppNotificationsProvider, useAppNotifications } from "./AppNotifications";

const mountedRoots: Array<{ unmount: () => Promise<void> }> = [];

afterEach(async () => {
  for (const root of mountedRoots.splice(0)) await root.unmount();
  document.body.replaceChildren();
});

describe("App notifications in a browser", () => {
  it.each([1280, 320])("keeps both mounted App roots reachable at %ipx", async (width) => {
    await page.viewport(width, 720);
    const rendered = await renderBrowserReact(
      <div>
        <NotificationRoot appearance="light" label="First" />
        <NotificationRoot appearance="dark" label="Second" />
      </div>,
    );
    mountedRoots.push(rendered);

    await userEvent.click(
      requirePresent(document.querySelector<HTMLButtonElement>('[data-trigger="First"]')),
    );
    await userEvent.click(
      requirePresent(document.querySelector<HTMLButtonElement>('[data-trigger="Second"]')),
    );

    await rendered.getByRole("button", { name: "Notify First publication" }).click();
    await rendered.getByRole("button", { name: "Notify Second publication" }).click();

    const firstRoot = requirePresent(
      document.querySelector<HTMLElement>('[data-notification-root="First"]'),
    );
    const secondRoot = requirePresent(
      document.querySelector<HTMLElement>('[data-notification-root="Second"]'),
    );
    await waitForText(firstRoot, "First notification");
    await waitForText(secondRoot, "Second notification");
    await waitForText(firstRoot, "First publication notification");
    await waitForText(secondRoot, "Second publication notification");

    expect(firstRoot).toHaveTextContent("First notification");
    expect(firstRoot).not.toHaveTextContent("Second notification");
    expect(secondRoot).toHaveTextContent("Second notification");
    expect(secondRoot).not.toHaveTextContent("First notification");

    for (const root of [firstRoot, secondRoot]) {
      const dismissButtons = root.querySelectorAll<HTMLButtonElement>(
        ".sc-app-notification__dismiss",
      );
      expect(dismissButtons).toHaveLength(2);
      for (const dismiss of dismissButtons) {
        await expect.poll(() => hitAtCenter(dismiss)).toBe(true);
        const card = requirePresent(dismiss.closest(".sc-app-notification"));
        const bounds = card.getBoundingClientRect();
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(width);
        await userEvent.click(dismiss);
        await expect.poll(() => card.isConnected).toBe(false);
      }
    }

    const firstNotificationId = requirePresent(firstRoot.querySelector("output")).textContent;
    const secondNotificationId = requirePresent(secondRoot.querySelector("output")).textContent;
    expect(firstNotificationId).toMatch(/^sc-app-notification-/);
    expect(secondNotificationId).toMatch(/^sc-app-notification-/);
    expect(firstNotificationId).not.toBe(secondNotificationId);
  });

  it("routes shortcuts to the focused root and leaves text input alone", async () => {
    const rendered = await renderBrowserReact(
      <>
        <NotificationRoot appearance="light" label="First" />
        <NotificationRoot appearance="dark" label="Second" />
      </>,
    );
    mountedRoots.push(rendered);
    await rendered.getByRole("button", { name: "Notify First", exact: true }).click();
    await rendered.getByRole("button", { name: "Notify Second", exact: true }).click();
    await rendered.getByRole("button", { name: "Notify First publication" }).click();
    await rendered.getByRole("button", { name: "Notify Second publication" }).click();
    for (const label of ["Second", "First"]) {
      const root = requirePresent(document.querySelector(`[data-notification-root="${label}"]`));
      const input = requirePresent(root.querySelector("input"));
      const regular = requirePresent(root.querySelector('[data-y-position="top"]'));
      const publication = requirePresent(root.querySelector('[data-y-position="bottom"]'));
      await userEvent.click(input);
      await userEvent.keyboard("pt other");
      expect(input).toHaveValue("pt other");
      await userEvent.keyboard("{Alt>}t{/Alt}");
      expect(regular).toHaveFocus();
      await userEvent.keyboard("{Alt>}p{/Alt}");
      expect(publication).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(input).toHaveFocus();
    }
  });

  it("reclaims viewport space when an independent root unmounts with toast focus", async () => {
    const firstHost = document.body.appendChild(document.createElement("div"));
    const secondHost = document.body.appendChild(document.createElement("div"));
    const first = await renderBrowserReact(<NotificationRoot appearance="light" label="First" />, {
      container: firstHost,
    });
    const second = await renderBrowserReact(<NotificationRoot appearance="dark" label="Second" />, {
      container: secondHost,
    });
    mountedRoots.push(first, second);
    await first.getByRole("button", { name: "Notify First", exact: true }).click();
    await second.getByRole("button", { name: "Notify Second", exact: true }).click();
    const secondCard = requirePresent(
      document.querySelector('[data-notification-root="Second"] .sc-app-notification'),
    );
    const before = secondCard.getBoundingClientRect().right;
    await first.getByRole("textbox", { name: "First draft" }).click();
    await userEvent.keyboard("{Alt>}t{/Alt}");
    expect(
      document.querySelector('[data-notification-root="First"] [data-sonner-toaster]'),
    ).toHaveFocus();
    await first.unmount();
    mountedRoots.splice(mountedRoots.indexOf(first), 1);
    expect(document.body).toHaveFocus();
    expect(secondCard.getBoundingClientRect().right).toBeGreaterThan(before);
    const draft = second.getByRole("textbox", { name: "Second draft" });
    await draft.click();
    await userEvent.keyboard("{Alt>}t{/Alt}");
    expect(secondCard.closest("[data-sonner-toaster]")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(draft).toHaveFocus();
  });

  it.each([
    ["t", "top", false],
    ["p", "bottom", false],
    ["p", "bottom", true],
  ] as const)(
    "cleans up after Alt+%s focuses the %s stack (focus moved=%s)",
    async (key, position, moved) => {
      const origin = document.body.appendChild(document.createElement("button"));
      const other = document.body.appendChild(document.createElement("button"));
      const sibling = await renderBrowserReact(
        <NotificationRoot appearance="light" label="Sibling" />,
      );
      const leaving = await renderBrowserReact(
        <StrictMode>
          <NotificationRoot appearance="dark" label="Leaving" progress />
        </StrictMode>,
        { container: document.body.appendChild(document.createElement("div")) },
      );
      mountedRoots.push(sibling, leaving);
      await sibling.getByRole("button", { name: "Notify Sibling", exact: true }).click();
      await leaving.getByRole("button", { name: "Notify Leaving", exact: true }).click();
      await leaving.getByRole("button", { name: "Notify Leaving publication" }).click();
      const leavingRoot = requirePresent(
        document.querySelector('[data-notification-root="Leaving"]'),
      );
      const list = requirePresent(
        leavingRoot.querySelector<HTMLElement>(`[data-y-position="${position}"]`),
      );
      const ids = Array.from(
        leavingRoot.querySelectorAll("output"),
        (output) => output.textContent,
      );
      const siblingId = document.querySelector(
        '[data-notification-root="Sibling"] output',
      )?.textContent;
      expect(toast.getToasts().map(({ id }) => id)).toEqual(
        expect.arrayContaining([...ids, siblingId]),
      );

      await leaving.getByRole("textbox", { name: "Leaving draft" }).click();
      await userEvent.keyboard(`{Alt>}${key}{/Alt}`);
      expect(list).toHaveFocus();
      // The external control survives when the independent root unmounts.
      origin.focus();
      list.focus();
      if (moved) other.focus();
      await leaving.unmount();
      mountedRoots.splice(mountedRoots.indexOf(leaving), 1);

      expect.soft(moved ? other : origin).toHaveFocus();
      const activeIds = toast.getToasts().map(({ id }) => id);
      for (const id of ids) expect.soft(activeIds).not.toContain(id);
      expect(activeIds).toContain(siblingId);
    },
  );

  it.each(["Publication", "Regular"])(
    "transfers from %s to the other stack and preserves keyboard dismissal",
    async (start) => {
      const rendered = await renderBrowserReact(
        <AppThemeProvider appearance="dark">
          <AppNotificationsProvider appearance="dark">
            <NotificationTrigger label="Regular" />
            <NotificationTrigger label="Publication" announce={false} />
            <input aria-label="Draft" />
          </AppNotificationsProvider>
        </AppThemeProvider>,
      );
      mountedRoots.push(rendered);
      await rendered.getByRole("button", { name: "Notify Regular" }).click();
      await rendered.getByRole("button", { name: "Notify Publication" }).click();
      const draft = rendered.getByRole("textbox", { name: "Draft" });
      await draft.click();
      await waitForText(document.body, "Publication notification");
      const cards = Array.from(document.querySelectorAll(".sc-app-notification"));
      const publication = requirePresent(
        cards.find((card) => card.textContent?.includes("Publication notification")),
      );
      const regular = requirePresent(
        cards.find((card) => card.textContent?.includes("Regular notification")),
      );

      expect(publication.closest('[aria-live="polite"], [aria-live="assertive"]')).toBeNull();
      expect(regular.closest("[data-sonner-toaster]")?.parentElement).toHaveAttribute(
        "aria-live",
        "polite",
      );
      const publicationList = requirePresent(publication.closest("[data-sonner-toaster]"));
      expect(publicationList).toHaveAttribute("data-sonner-theme", "dark");
      const regularList = requirePresent(regular.closest("[data-sonner-toaster]"));
      if (start === "Publication") {
        await userEvent.keyboard("{Alt>}p{/Alt}");
        expect(publicationList).toHaveFocus();
        await userEvent.keyboard("{Alt>}t{/Alt}");
        expect(regularList).toHaveFocus();
      } else {
        await userEvent.keyboard("{Alt>}t{/Alt}");
        expect(regularList).toHaveFocus();
      }
      await userEvent.keyboard("{Alt>}p{/Alt}");
      expect(publicationList).toHaveFocus();
      await userEvent.tab();
      expect(publication.closest("[data-sonner-toast]")).toHaveFocus();
      await userEvent.tab();
      expect(publication.querySelector("button")).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => publication.isConnected).toBe(false);
      await expect.element(draft).toHaveFocus();
      expect(regular).toBeVisible();
      await userEvent.keyboard("{Alt>}t{/Alt}");
      expect(regularList).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      await expect.element(draft).toHaveFocus();
    },
  );

  it("keeps the App viewport above overlays with App-owned light and dark presentation", async () => {
    await page.viewport(1280, 720);
    const rendered = await renderBrowserReact(
      <div>
        <NotificationRoot appearance="light" label="Light" />
        <NotificationRoot appearance="dark" label="Dark" />
      </div>,
    );
    mountedRoots.push(rendered);

    await userEvent.click(
      requirePresent(document.querySelector<HTMLButtonElement>('[data-trigger="Light"]')),
    );
    await userEvent.click(
      requirePresent(document.querySelector<HTMLButtonElement>('[data-trigger="Dark"]')),
    );

    const lightRoot = requirePresent(
      document.querySelector<HTMLElement>('[data-notification-root="Light"]'),
    );
    const darkRoot = requirePresent(
      document.querySelector<HTMLElement>('[data-notification-root="Dark"]'),
    );
    await waitForText(lightRoot, "Light notification");
    await waitForText(darkRoot, "Dark notification");

    const lightToaster = requirePresent(
      lightRoot.querySelector<HTMLElement>("[data-sonner-toaster]"),
    );
    const overlay = requirePresent(lightRoot.querySelector<HTMLElement>("[data-test-overlay]"));
    const lightCard = requirePresent(lightRoot.querySelector<HTMLElement>(".sc-app-notification"));
    const darkCard = requirePresent(darkRoot.querySelector<HTMLElement>(".sc-app-notification"));
    const lightToast = requirePresent(lightCard.closest<HTMLElement>("[data-sonner-toast]"));
    const lightApp = requirePresent(lightCard.closest<HTMLElement>(".sc-app"));
    const dismiss = requirePresent(
      lightCard.querySelector<HTMLElement>(".sc-app-notification__dismiss"),
    );
    const icon = requirePresent(lightCard.querySelector<HTMLElement>(".sc-app-notification__icon"));
    const copy = requirePresent(lightCard.querySelector<HTMLElement>(".sc-app-notification__copy"));

    expect(Number.parseInt(getComputedStyle(lightToaster).zIndex, 10)).toBeGreaterThan(
      Number.parseInt(getComputedStyle(overlay).zIndex, 10),
    );
    expect(getComputedStyle(lightCard).backgroundColor).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(darkCard).backgroundColor).toBe("rgb(24, 24, 27)");
    expect(lightCard.closest(".sc-course")).toBeNull();

    lightApp.style.setProperty("--sc-app-shadow-notification", "rgb(255, 0, 0) 0px 1px 2px 0px");
    expect(getComputedStyle(lightCard).boxShadow).toContain("rgb(255, 0, 0)");
    // Measure the hit target after Sonner's entrance transform has settled.
    await Promise.all(lightToast.getAnimations().map((animation) => animation.finished));
    expect(lightToast.getBoundingClientRect().width).toBeLessThanOrEqual(352);
    expect(dismiss.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    expect(dismiss.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(maxTransitionDurationMs(lightToast)).toBeLessThanOrEqual(220);
    expect(Math.abs(verticalCenter(icon) - verticalCenter(copy))).toBeLessThanOrEqual(1);
    expect(Math.abs(verticalCenter(dismiss) - verticalCenter(lightCard))).toBeLessThanOrEqual(1);
  });
});

function NotificationRoot({
  appearance,
  label,
  progress = false,
}: {
  readonly appearance: "light" | "dark";
  readonly label: string;
  readonly progress?: boolean;
}) {
  return (
    <AppThemeProvider appearance={appearance}>
      <div data-notification-root={label}>
        <AppNotificationsProvider appearance={appearance}>
          <NotificationTrigger label={label} progress={progress} />
          <NotificationTrigger label={`${label} publication`} announce={false} />
          <input aria-label={`${label} draft`} />
          <div data-test-overlay style={{ position: "fixed", zIndex: "var(--z-modal)" }} />
        </AppNotificationsProvider>
      </div>
    </AppThemeProvider>
  );
}

function NotificationTrigger({
  label,
  announce = true,
  progress = false,
}: {
  readonly label: string;
  readonly announce?: boolean;
  readonly progress?: boolean;
}) {
  const notifications = useAppNotifications();
  const [notificationId, setNotificationId] = useState<string | null>(null);
  return (
    <>
      <button
        data-trigger={label}
        onClick={() =>
          setNotificationId(
            notifications.notify(progress ? "progress" : "success", `${label} notification`, {
              announce,
              ...(!progress && { durationMs: Infinity }),
              description: "This version is now live for learners.",
            }),
          )
        }
        type="button"
      >
        Notify {label}
      </button>
      <output>{notificationId}</output>
    </>
  );
}

async function waitForText(root: HTMLElement, text: string): Promise<void> {
  const deadline = performance.now() + 2_000;
  while (!root.textContent?.includes(text)) {
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${text}`);
    await new Promise((resolve) => window.setTimeout(resolve, 16));
  }
}

function maxTransitionDurationMs(element: HTMLElement): number {
  return Math.max(
    ...getComputedStyle(element)
      .transitionDuration.split(",")
      .map(
        (duration) => Number.parseFloat(duration) * (duration.trim().endsWith("ms") ? 1 : 1_000),
      ),
  );
}

function verticalCenter(element: HTMLElement): number {
  const rect = element.getBoundingClientRect();
  return rect.top + rect.height / 2;
}

function hitAtCenter(element: Element): boolean {
  const { x, y, width, height } = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
}
