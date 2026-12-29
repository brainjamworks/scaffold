import {
  CheckCircleIcon as CheckCircle,
  CircleNotchIcon as CircleNotch,
  InfoIcon as Info,
  WarningCircleIcon as WarningCircle,
  XCircleIcon as XCircle,
  XIcon as X,
} from "@phosphor-icons/react";
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Toaster, toast } from "sonner";
import { z } from "zod";

import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import { iconSm } from "@/ui/tokens/icon-sizes";

import "./AppNotifications.css";

export type AppNotificationIntent = "info" | "success" | "warning" | "error" | "progress";

declare const appNotificationIdBrand: unique symbol;
const appNotificationIdSchema = z
  .string()
  .regex(/^sc-app-notification-.+-\d+$/s)
  .brand<typeof appNotificationIdBrand>();
export type AppNotificationId = z.infer<typeof appNotificationIdSchema>;

export interface AppNotificationOptions {
  /** Set false when the calling surface already announces this outcome. */
  readonly announce?: boolean;
  readonly description?: ReactNode;
  readonly durationMs?: number;
}

export interface AppNotifications {
  notify: (
    intent: AppNotificationIntent,
    message: ReactNode,
    options?: AppNotificationOptions,
  ) => AppNotificationId;
  update: (
    id: AppNotificationId,
    intent: AppNotificationIntent,
    message: ReactNode,
    options?: AppNotificationOptions,
  ) => void;
  dismiss: (id: AppNotificationId) => void;
}

export interface AppNotificationsProviderProps {
  readonly appearance: ScaffoldColorMode;
  readonly children: ReactNode;
}

const AppNotificationsContext = createContext<AppNotifications | null>(null);

const notificationDurations: Readonly<Record<AppNotificationIntent, number>> = {
  info: 4_000,
  success: 4_000,
  warning: 6_000,
  error: 8_000,
  progress: Infinity,
};

const disabledSonnerHotkey: string[] = [];
// Sonner's unlayered mobile rules otherwise stretch every fixed list across the viewport.
const viewportStyle: CSSProperties = {
  left: "auto",
  right: "var(--sc-notification-right)",
  width: "var(--sc-notification-width)",
};
const viewportOwners = new WeakMap<Document, Set<HTMLElement>>();

function registerViewports(viewports: HTMLElement) {
  const document = viewports.ownerDocument;
  const owners = viewportOwners.get(document) ?? new Set<HTMLElement>();
  viewportOwners.set(document, owners);

  const placeViewports = () => {
    let index = 0;
    for (const owner of owners) {
      owner.style.setProperty("--sc-notification-owner-index", String(index));
      owner.style.setProperty("--sc-notification-owner-count", String(owners.size));
      index += 1;
    }
  };

  owners.add(viewports);
  placeViewports();
  return () => {
    owners.delete(viewports);
    placeViewports();
  };
}

function setNonLiveToaster(element: HTMLElement | null) {
  // Sonner owns the live region around the entire toast list.
  element?.setAttribute("aria-live", "off");
}

export function AppNotificationsProvider({ appearance, children }: AppNotificationsProviderProps) {
  const reactId = useId();
  const scopeId = useMemo(() => reactId.replaceAll(":", ""), [reactId]);
  const toasterId = `sc-app-notifications-${scopeId}`;
  const nonLiveToasterId = `${toasterId}-non-live`;
  const nextNotificationNumber = useRef(0);

  const viewportsRef = useRef<HTMLDivElement>(null);
  const regularRef = useRef<HTMLElement>(null);
  const publicationRef = useRef<HTMLElement>(null);
  const focusOrigin = useRef<HTMLElement | null>(null);
  const disposed = useRef(false);
  const [focusedStack, setFocusedStack] = useState<"regular" | "publication" | null>(null);

  useLayoutEffect(() => {
    const viewports = viewportsRef.current;
    if (!viewports) return;
    disposed.current = false;
    // Keep the themed DOM ancestry while escaping the App theme's stacking context.
    if (viewports.showPopover && !viewports.matches(":popover-open")) viewports.showPopover();
    const unregister = registerViewports(viewports);
    const document = viewports.ownerDocument;
    const dispose = (origin: HTMLElement | null) => {
      // StrictMode reattaches the viewport before this runs.
      if (viewportsRef.current) return;
      focusOrigin.current = null;
      for (const entry of toast.getToasts()) {
        if (
          "toasterId" in entry &&
          (entry.toasterId === toasterId || entry.toasterId === nonLiveToasterId)
        ) {
          toast.dismiss(entry.id);
        }
      }
      if (origin?.isConnected && document.activeElement === document.body) {
        origin.focus({ preventScroll: true });
      }
    };
    return () => {
      // Retained commands must stop before unmount returns, even while focus cleanup waits.
      disposed.current = true;
      const origin = viewports.contains(document.activeElement) ? focusOrigin.current : null;
      unregister();
      // Wait for React to remove the stack and any controls deleted in the same commit.
      queueMicrotask(() => dispose(origin));
    };
  }, [nonLiveToasterId, toasterId]);

  const setPublicationViewport = useCallback((element: HTMLElement | null) => {
    publicationRef.current = element;
    setNonLiveToaster(element);
  }, []);

  const restoreFocus = useCallback(() => {
    const origin = focusOrigin.current;
    focusOrigin.current = null;
    if (origin?.isConnected) {
      origin.focus({ preventScroll: true });
    }
    // Focus can remain in the list when the original control was removed or disabled.
    const viewports = viewportsRef.current;
    const active = viewports?.ownerDocument.activeElement;
    if (active instanceof HTMLElement && viewports?.contains(active)) active.blur();
  }, []);

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    // Own focus across both lists. Sonner restores focus on each individual list blur.
    event.stopPropagation();
    if (!event.currentTarget.contains(event.relatedTarget)) {
      focusOrigin.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
    }
    setFocusedStack(publicationRef.current?.contains(event.target) ? "publication" : "regular");
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (!event.currentTarget.contains(event.relatedTarget)) {
      focusOrigin.current = null;
      setFocusedStack(null);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (
      event.key === "Escape" &&
      viewportsRef.current?.contains(event.target instanceof Node ? event.target : null)
    ) {
      event.preventDefault();
      event.stopPropagation();
      restoreFocus();
      return;
    }

    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const viewport =
      event.code === "KeyT"
        ? regularRef.current
        : event.code === "KeyP"
          ? publicationRef.current
          : null;
    const list = viewport?.querySelector<HTMLElement>("[data-sonner-toaster]");
    if (!list?.querySelector('[data-sonner-toast][data-removed="false"]')) return;

    event.preventDefault();
    event.stopPropagation();
    list.focus({ preventScroll: true });
  }

  const show = useCallback(
    (
      id: AppNotificationId,
      intent: AppNotificationIntent,
      message: ReactNode,
      options?: AppNotificationOptions,
    ) => {
      if (disposed.current) return;
      const restoreOnRemoval = () => {
        const active = viewportsRef.current?.ownerDocument.activeElement;
        if (!active || !viewportsRef.current?.contains(active)) return;
        const toast = active.closest("[data-sonner-toast]");
        const remaining = active.matches("[data-sonner-toaster]")
          ? active.querySelectorAll('[data-sonner-toast][data-removed="false"]')
          : null;
        const focusedToast = toast ?? (remaining?.length === 1 ? remaining[0] : null);
        const card = focusedToast?.querySelector("[data-notification-id]");
        if (card?.getAttribute("data-notification-id") === id) restoreFocus();
      };
      toast.custom(
        () => (
          <AppNotificationCard
            announce={options?.announce ?? true}
            description={options?.description}
            id={id}
            intent={intent}
            message={message}
          />
        ),
        {
          duration: options?.durationMs ?? notificationDurations[intent],
          id,
          onAutoClose: restoreOnRemoval,
          onDismiss: restoreOnRemoval,
          style: { width: "100%" },
          toasterId: options?.announce === false ? nonLiveToasterId : toasterId,
          unstyled: true,
        },
      );
    },
    [nonLiveToasterId, restoreFocus, toasterId],
  );

  const notifications = useMemo<AppNotifications>(
    () => ({
      notify(intent, message, options) {
        nextNotificationNumber.current += 1;
        const id = appNotificationIdSchema.parse(
          `sc-app-notification-${scopeId}-${nextNotificationNumber.current}`,
        );
        show(id, intent, message, options);
        return id;
      },
      update(id, intent, message, options) {
        show(id, intent, message, options);
      },
      dismiss(id) {
        if (!disposed.current) toast.dismiss(id);
      },
    }),
    [scopeId, show],
  );

  return (
    <AppNotificationsContext.Provider value={notifications}>
      <div className="sc-app-notification-owner" onKeyDown={handleKeyDown}>
        {children}
        <div
          className="sc-app-notification-viewports"
          ref={viewportsRef}
          popover="manual"
          onFocusCapture={handleFocus}
          onBlurCapture={handleBlur}
        >
          <Toaster
            ref={regularRef}
            className="sc-app-notification-viewport"
            customAriaLabel="Authoring notifications (Alt+T)"
            expand={focusedStack === "regular"}
            gap={8}
            hotkey={disabledSonnerHotkey}
            id={toasterId}
            mobileOffset={{ right: 12, top: 80 }}
            offset={{ right: 16, top: 72 }}
            position="top-right"
            style={viewportStyle}
            theme={appearance}
            visibleToasts={3}
          />
          <Toaster
            ref={setPublicationViewport}
            className="sc-app-notification-viewport"
            customAriaLabel="Publication notifications (Alt+P)"
            expand={focusedStack === "publication"}
            gap={8}
            hotkey={disabledSonnerHotkey}
            id={nonLiveToasterId}
            mobileOffset={{ right: 12, bottom: 12 }}
            offset={{ right: 16, bottom: 16 }}
            position="bottom-right"
            style={viewportStyle}
            theme={appearance}
            visibleToasts={3}
          />
        </div>
      </div>
    </AppNotificationsContext.Provider>
  );
}

export function useAppNotifications(): AppNotifications {
  const notifications = useContext(AppNotificationsContext);
  if (!notifications) {
    throw new Error("useAppNotifications must be used within AppNotificationsProvider");
  }
  return notifications;
}

interface AppNotificationCardProps {
  readonly announce: boolean;
  readonly description?: ReactNode;
  readonly id: AppNotificationId;
  readonly intent: AppNotificationIntent;
  readonly message: ReactNode;
}

function AppNotificationCard({
  announce,
  description,
  id,
  intent,
  message,
}: AppNotificationCardProps) {
  const isError = intent === "error";
  return (
    <section
      aria-atomic={announce || undefined}
      aria-live={announce ? (isError ? "assertive" : "polite") : "off"}
      className="sc-app-notification"
      data-intent={intent}
      data-notification-id={id}
      role={announce ? (isError ? "alert" : "status") : undefined}
    >
      <span aria-hidden className="sc-app-notification__icon">
        <AppNotificationIcon intent={intent} />
      </span>
      <span className="sc-app-notification__copy">
        <span className="sc-app-notification__message">{message}</span>
        {description ? (
          <span className="sc-app-notification__description">{description}</span>
        ) : null}
      </span>
      <button
        aria-label="Dismiss notification"
        className="sc-app-notification__dismiss"
        onClick={() => toast.dismiss(id)}
        type="button"
      >
        <X aria-hidden size={iconSm} weight="bold" />
      </button>
    </section>
  );
}

function AppNotificationIcon({ intent }: { readonly intent: AppNotificationIntent }) {
  switch (intent) {
    case "info":
      return <Info size={20} weight="fill" />;
    case "success":
      return <CheckCircle size={20} weight="fill" />;
    case "warning":
      return <WarningCircle size={20} weight="fill" />;
    case "error":
      return <XCircle size={20} weight="fill" />;
    case "progress":
      return <CircleNotch className="sc-app-notification__spinner" size={20} weight="bold" />;
  }
}
