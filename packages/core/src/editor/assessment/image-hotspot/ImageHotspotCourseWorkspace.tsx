import * as Dialog from "@/ui/components/Dialog/Dialog";
import { FocusScope } from "@/ui/components/FocusScope/FocusScope";
import { XIcon as X } from "@phosphor-icons/react";
import { RemoveScroll } from "react-remove-scroll";
import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type ReactNode,
  type Ref,
} from "react";

import { inertOthers } from "@/ui/overlays/inert-others";
import { CourseThemePortalBoundary } from "@/theme/course/CourseThemeProvider";
import { cn } from "@/lib/cn";
import { zIndex } from "@/ui/overlays/z-index";
import { iconMd } from "@/ui/tokens/icon-sizes";

type ImageHotspotCourseWorkspaceRootProps = Omit<
  ComponentPropsWithoutRef<typeof Dialog.Root>,
  "modal"
>;

export function ImageHotspotCourseWorkspaceRoot(props: ImageHotspotCourseWorkspaceRootProps) {
  return <Dialog.Root {...props} modal={false} />;
}
export const ImageHotspotCourseWorkspaceTrigger = Dialog.Trigger;

export interface ImageHotspotCourseWorkspaceContentProps extends Omit<
  ComponentPropsWithoutRef<typeof Dialog.Content>,
  "aria-describedby" | "children" | "title"
> {
  children: ReactNode;
  description: ReactNode;
  open: boolean;
  title: ReactNode;
  toolbar?: ReactNode;
}

/** Course-owned expanded surface for the spatial learner experience. */
export const ImageHotspotCourseWorkspaceContent = forwardRef<
  ElementRef<typeof Dialog.Content>,
  ImageHotspotCourseWorkspaceContentProps
>(function ImageHotspotCourseWorkspaceContent(
  { children, className, description, onOpenAutoFocus, open, title, toolbar, ...contentProps },
  forwardedRef: Ref<ElementRef<typeof Dialog.Content>>,
) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<ElementRef<typeof Dialog.Content>>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [opened, setOpened] = useState(false);
  if (!open && opened) setOpened(false);
  const present = open && opened;
  const setContentRef = useCallback(
    (value: ElementRef<typeof Dialog.Content> | null) => {
      contentRef.current = value;
      if (typeof forwardedRef === "function") {
        const cleanup = forwardedRef(value);
        if (typeof cleanup === "function") {
          return () => {
            contentRef.current = null;
            cleanup();
          };
        }
      } else if (forwardedRef) {
        forwardedRef.current = value;
      }
      return undefined;
    },
    [forwardedRef],
  );

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setOpened(true), 0);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!present || !contentRef.current || !overlayRef.current) return undefined;
    const portalHost = contentRef.current.parentElement;
    const isolationRoot = portalHost?.parentElement;
    if (!portalHost || !isolationRoot || overlayRef.current.parentElement !== portalHost) {
      return undefined;
    }
    return inertOthers(
      [overlayRef.current, contentRef.current],
      isolationRoot,
      "data-sc-course-image-hotspot-workspace-inert",
    );
  }, [present]);

  return (
    <Dialog.Portal forceMount>
      <CourseThemePortalBoundary>
        <div className="sc-course-image-hotspot-workspace__portal" style={{ zIndex: zIndex.modal }}>
          {present ? (
            <div
              ref={overlayRef}
              aria-hidden="true"
              className="sc-course-image-hotspot-workspace__overlay"
              data-state="open"
            />
          ) : null}
          {present ? (
            <RemoveScroll allowPinchZoom forwardProps>
              <FocusScope asChild loop trapped>
                <Dialog.Content
                  {...contentProps}
                  asChild
                  className={cn("sc-course-image-hotspot-workspace", className)}
                  contentEditable={false}
                  onCloseAutoFocus={(event) => {
                    contentProps.onCloseAutoFocus?.(event);
                    if (event.defaultPrevented) return;
                    event.preventDefault();
                    const opener = openerRef.current;
                    if (opener?.isConnected) opener.focus({ preventScroll: true });
                    openerRef.current = null;
                  }}
                  onFocusOutside={(event) => {
                    contentProps.onFocusOutside?.(event);
                    if (!event.defaultPrevented) event.preventDefault();
                  }}
                  onOpenAutoFocus={(event) => {
                    const activeElement = document.activeElement;
                    openerRef.current = activeElement instanceof HTMLElement ? activeElement : null;
                    onOpenAutoFocus?.(event);
                    if (event.defaultPrevented) return;
                    event.preventDefault();
                    titleRef.current?.focus();
                  }}
                >
                  {/* Attach to the host so Presence cannot mask changes to the forwarded ref. */}
                  <div ref={setContentRef}>
                    <header className="sc-course-image-hotspot-workspace__header">
                      <div className="sc-course-image-hotspot-workspace__heading">
                        <Dialog.Title
                          ref={titleRef}
                          tabIndex={-1}
                          className="sc-course-image-hotspot-workspace__title"
                        >
                          {title}
                        </Dialog.Title>
                        <Dialog.Description className="sc-course-image-hotspot-workspace__description">
                          {description}
                        </Dialog.Description>
                      </div>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          aria-label="Close expanded hotspot workspace"
                          className="sc-course-image-hotspot__icon-action"
                          data-intent="close"
                        >
                          <X size={iconMd} aria-hidden />
                        </button>
                      </Dialog.Close>
                    </header>
                    {toolbar}
                    {children}
                  </div>
                </Dialog.Content>
              </FocusScope>
            </RemoveScroll>
          ) : null}
        </div>
      </CourseThemePortalBoundary>
    </Dialog.Portal>
  );
});

export const ImageHotspotCourseAction = forwardRef<
  HTMLButtonElement,
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    children: ReactNode;
    label: string;
    intent?: "edit";
  }
>(function ImageHotspotCourseAction(
  {
    children,
    className,
    intent = "edit",
    label,
    onClick,
    onMouseDown,
    onPointerDown,
    type = "button",
    ...props
  },
  ref,
) {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn("sc-course-image-hotspot__icon-action", className)}
      data-intent={intent}
      contentEditable={false}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
        onMouseDown?.(event);
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        onPointerDown?.(event);
      }}
    >
      {children}
    </button>
  );
});

export const ImageHotspotCourseWorkspace = {
  Action: ImageHotspotCourseAction,
  Content: ImageHotspotCourseWorkspaceContent,
  Root: ImageHotspotCourseWorkspaceRoot,
  Trigger: ImageHotspotCourseWorkspaceTrigger,
} as const;
