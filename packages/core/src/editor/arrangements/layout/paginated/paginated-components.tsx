import { useEffect, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { createAriaElementId } from "@/ui/accessibility/aria-element-id";

import { isLayoutOptionsRecord } from "../shared/model/is-layout-options-record";
import { focusLayoutButton } from "../shared/view/focus-layout-button";

interface LayoutNodeLike {
  childCount: number;
  child(index: number): {
    attrs: Record<string, unknown>;
  };
}

export interface PaginatedPageSummary {
  id: string;
  label: string;
  index: number;
}

export function readPaginatedPages(
  layoutNode: LayoutNodeLike | null | undefined,
): PaginatedPageSummary[] {
  if (!layoutNode) return [];

  return Array.from({ length: layoutNode.childCount }, (_, index) => {
    const section = layoutNode.child(index);
    const options = readObject(section.attrs["options"]);
    const id = readRequiredPaginatedNodeId(section.attrs["id"], "section");
    const label =
      parseText(options["label"]) ?? parseText(section.attrs["label"]) ?? `Page ${index + 1}`;

    return { id, index, label };
  });
}

export function normalizeActivePageId(
  activeId: string | undefined,
  pages: readonly PaginatedPageSummary[],
): string | null {
  if (activeId && pages.some((page) => page.id === activeId)) return activeId;
  return pages[0]?.id ?? null;
}

export function activePageIndex(
  activeId: string | null,
  pages: readonly PaginatedPageSummary[],
): number {
  const index = pages.findIndex((page) => page.id === activeId);
  return index < 0 ? 0 : index;
}

export function pageForOffset(
  activeId: string | null,
  pages: readonly PaginatedPageSummary[],
  offset: number,
): PaginatedPageSummary | null {
  if (pages.length === 0) return null;
  const current = activePageIndex(activeId, pages);
  const nextIndex = current + offset;
  if (nextIndex < 0 || nextIndex >= pages.length) return null;
  return pages[nextIndex] ?? null;
}

export function nextPageForKey({
  key,
  source,
  pageId,
  pages,
}: {
  key: string;
  source?: HTMLButtonElement;
  pageId: string;
  pages: readonly PaginatedPageSummary[];
}): PaginatedPageSummary | null {
  const currentIndex = pages.findIndex((page) => page.id === pageId);
  if (currentIndex < 0) return null;

  if (key === "ArrowRight" || key === "ArrowLeft") {
    const row = source?.closest("ol");
    const rtl = row && row.ownerDocument.defaultView?.getComputedStyle(row).direction === "rtl";
    const step = key === "ArrowRight" ? 1 : -1;
    return pages[currentIndex + (rtl ? -step : step)] ?? null;
  }
  if (key === "Home") return pages[0] ?? null;
  if (key === "End") return pages[pages.length - 1] ?? null;
  return null;
}

export function readRequiredPaginatedNodeId(
  value: unknown,
  nodeType: "layout" | "section",
): string {
  if (typeof value === "string" && value.trim().length > 0) return value;
  throw new Error(`${nodeType} node is missing a stable id.`);
}

export function paginatedPageButtonId(layoutId: string, pageId: string): string {
  return createAriaElementId("paginated-page-button", layoutId, pageId);
}

export function paginatedPagePanelId(layoutId: string, pageId: string): string {
  return createAriaElementId("paginated-page-panel", layoutId, pageId);
}

export function paginatedPanelAttributes({
  layoutId,
  pageId,
  isActive,
}: {
  layoutId: string;
  pageId: string;
  isActive: boolean;
}) {
  return {
    role: "region",
    id: paginatedPagePanelId(layoutId, pageId),
    "aria-labelledby": paginatedPageButtonId(layoutId, pageId),
    hidden: !isActive,
    "data-state": isActive ? "active" : "inactive",
  } as const;
}

function focusPaginatedPageButton(
  source: HTMLButtonElement,
  layoutId: string,
  pageId: string,
): void {
  focusLayoutButton(
    source,
    "[data-course-paginated-lane]",
    paginatedPageButtonId(layoutId, pageId),
  );
}

export function PaginatedLayoutShell({
  activeId,
  children,
  footer,
  layoutId,
  onActivate,
  pages,
  runtime = false,
}: {
  activeId: string | null;
  children: ReactNode;
  footer?: ReactNode;
  layoutId: string;
  onActivate: (pageId: string) => void;
  pages: readonly PaginatedPageSummary[];
  runtime?: boolean;
}) {
  const currentIndex = activePageIndex(activeId, pages);
  const previousPage = pageForOffset(activeId, pages, -1);
  const nextPage = pageForOffset(activeId, pages, 1);
  const pageAnnouncement = `Page ${pages.length > 0 ? currentIndex + 1 : 0} of ${pages.length}`;

  const activateStep = (
    event: MouseEvent<HTMLButtonElement>,
    page: PaginatedPageSummary | null,
    endpoint: number,
  ) => {
    if (!page) return;
    const button = event.currentTarget;
    if (runtime && page.index === endpoint && button.ownerDocument.activeElement === button) {
      // Move focus before the step button becomes disabled.
      const id = paginatedPageButtonId(layoutId, page.id);
      button
        .closest("[data-course-paginated-nav]")
        ?.querySelector<HTMLButtonElement>(`button#${CSS.escape(id)}`)
        ?.focus({ preventScroll: true });
    }
    onActivate(page.id);
  };

  useEffect(() => {
    if (!activeId) return;
    const activeButton = document.getElementById(paginatedPageButtonId(layoutId, activeId));
    const lane = activeButton?.closest<HTMLElement>("[data-course-paginated-lane]");
    if (!(activeButton instanceof HTMLButtonElement) || !lane) return;

    const laneRect = lane.getBoundingClientRect();
    const buttonRect = activeButton.getBoundingClientRect();
    const left =
      buttonRect.left < laneRect.left
        ? buttonRect.left - laneRect.left
        : buttonRect.right > laneRect.right
          ? buttonRect.right - laneRect.right
          : 0;
    if (left !== 0) lane.scrollBy({ behavior: "auto", left });
  }, [activeId, layoutId]);

  return (
    <>
      <div className="sc-course-paginated__viewport">{children}</div>
      <nav
        aria-label="Pages"
        contentEditable={false}
        data-course-paginated-nav=""
        className="sc-course-paginated__nav"
      >
        <button
          type="button"
          aria-label="Previous page"
          disabled={!previousPage}
          onClick={(event) => activateStep(event, previousPage, 0)}
          className="sc-course-paginated__step sc-course-paginated__step--previous"
        >
          {/* Paired punctuation mirrors with the computed writing direction. */}
          <span className="sc-course-paginated__chevron" aria-hidden>
            ‹
          </span>
        </button>
        <div data-course-paginated-lane="" className="sc-course-paginated__lane">
          <ol className="sc-course-paginated__pages">
            {pages.map((page) => (
              <li key={page.id} className="sc-course-paginated__page-item">
                <PaginatedPageButton
                  isActive={page.id === activeId}
                  layoutId={layoutId}
                  onActivate={() => onActivate(page.id)}
                  onKeyDown={(event) => {
                    const next = nextPageForKey({
                      key: event.key,
                      source: event.currentTarget,
                      pageId: page.id,
                      pages,
                    });
                    if (!next) return;
                    event.preventDefault();
                    focusPaginatedPageButton(event.currentTarget, layoutId, next.id);
                    onActivate(next.id);
                  }}
                  page={page}
                />
              </li>
            ))}
          </ol>
          {footer}
        </div>
        <button
          type="button"
          aria-label="Next page"
          disabled={!nextPage}
          onClick={(event) => activateStep(event, nextPage, pages.length - 1)}
          className="sc-course-paginated__step sc-course-paginated__step--next"
        >
          <span className="sc-course-paginated__chevron" aria-hidden>
            ›
          </span>
        </button>
        <span aria-hidden className="sc-course-paginated__count">
          {pages.length > 0 ? currentIndex + 1 : 0}/{pages.length}
        </span>
        <span role="status" aria-live="polite" aria-atomic="true" className="sc-sr-only">
          {pageAnnouncement}
        </span>
      </nav>
    </>
  );
}

export function PaginatedPageButton({
  isActive,
  layoutId,
  onActivate,
  onKeyDown,
  page,
}: {
  isActive: boolean;
  layoutId: string;
  onActivate: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  page: PaginatedPageSummary;
}) {
  return (
    <button
      type="button"
      id={paginatedPageButtonId(layoutId, page.id)}
      aria-label={page.label}
      aria-current={isActive ? "page" : undefined}
      aria-controls={paginatedPagePanelId(layoutId, page.id)}
      data-state={isActive ? "active" : "inactive"}
      onClick={onActivate}
      onKeyDown={onKeyDown}
      data-course-paginated-page=""
      className="sc-course-paginated__page"
    >
      <span aria-hidden className="sc-course-paginated__page-label">
        {page.index + 1}
      </span>
    </button>
  );
}

function readObject(value: unknown): Record<string, unknown> {
  return isLayoutOptionsRecord(value) ? value : {};
}

function parseText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
