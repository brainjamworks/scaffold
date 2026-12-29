import type { DialogContentProps } from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, useState, type Ref } from "react";

import { inertOthers } from "../overlays/inert-others";
import { useDialogContentRef } from "./use-dialog-content-ref";

type FocusHandlers = Pick<
  DialogContentProps,
  "onCloseAutoFocus" | "onFocusOutside" | "onOpenAutoFocus"
>;

export function useScopedModalContent(
  forwardedRef: Ref<HTMLDivElement>,
  inertMarker: string,
  handlers: FocusHandlers,
) {
  const openerRef = useRef<HTMLElement | null>(null);
  const [overlayElement, overlayRef] = useState<HTMLDivElement | null>(null);
  const { contentElement, contentRef } = useDialogContentRef(forwardedRef);

  useLayoutEffect(() => {
    if (contentElement === null || overlayElement === null) return;
    const portalHost = contentElement.parentElement;
    if (portalHost === null || overlayElement.parentElement !== portalHost) return;
    const isolationRoot = portalHost.parentElement;
    if (isolationRoot === null) return;

    return inertOthers([overlayElement, contentElement], isolationRoot, inertMarker);
  }, [contentElement, overlayElement, inertMarker]);

  const focusHandlers = {
    onCloseAutoFocus(event) {
      handlers.onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      openerRef.current = null;
    },
    onFocusOutside(event) {
      handlers.onFocusOutside?.(event);
      if (!event.defaultPrevented) event.preventDefault();
    },
    onOpenAutoFocus(event) {
      const ownerDocument = contentElement?.ownerDocument;
      const activeElement = ownerDocument?.activeElement;
      openerRef.current =
        activeElement instanceof HTMLElement && activeElement !== ownerDocument?.body
          ? activeElement
          : null;
      handlers.onOpenAutoFocus?.(event);
    },
  } satisfies FocusHandlers;

  return { contentElement, contentRef, overlayRef, focusHandlers };
}
