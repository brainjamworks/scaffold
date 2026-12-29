import type { FocusEvent, KeyboardEvent, ReactNode } from "react";

import { createAriaElementId } from "@/ui/accessibility/aria-element-id";

import { isLayoutOptionsRecord } from "../shared/model/is-layout-options-record";
import { focusLayoutButton } from "../shared/view/focus-layout-button";

export type TabsVariant = "default" | "pills" | "underline";
export type RenderedTabsVariant = TabsVariant;

export interface TabsOptions {
  variant: TabsVariant;
  label: string;
}

export interface TabsSectionSummary {
  id: string;
  label: string;
  defaultOpen: boolean;
}

interface LayoutNodeLike {
  childCount: number;
  child(index: number): {
    attrs: Record<string, unknown>;
  };
}

export function readTabsOptions(value: unknown): TabsOptions {
  const options = readObject(value);
  return {
    variant: parseTabsVariant(options["variant"]),
    label: parseText(options["label"]) ?? "Tabs",
  };
}

export function readTabsSections(
  layoutNode: LayoutNodeLike | null | undefined,
): TabsSectionSummary[] {
  if (!layoutNode) return [];

  return Array.from({ length: layoutNode.childCount }, (_, index) => {
    const section = layoutNode.child(index);
    const options = readObject(section.attrs["options"]);
    const id = readRequiredTabsNodeId(section.attrs["id"], "section");
    const label =
      parseText(options["label"]) ?? parseText(section.attrs["label"]) ?? `Tab ${index + 1}`;

    return {
      id,
      label,
      defaultOpen: section.attrs["defaultOpen"] === true,
    };
  });
}

export function normalizeActiveTabId(
  activeId: string | undefined,
  sections: readonly TabsSectionSummary[],
): string | null {
  if (activeId && sections.some((section) => section.id === activeId)) {
    return activeId;
  }
  return sections[0]?.id ?? null;
}

export function renderTabsVariant(variant: TabsVariant): RenderedTabsVariant {
  return variant;
}

export function tabTriggerId(layoutId: string, sectionId: string): string {
  return createAriaElementId("tabs-trigger", layoutId, sectionId);
}

export function tabPanelId(layoutId: string, sectionId: string): string {
  return createAriaElementId("tabs-panel", layoutId, sectionId);
}

export function readRequiredTabsNodeId(value: unknown, nodeType: "layout" | "section"): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  throw new Error(`${nodeType} node is missing a stable id.`);
}

export function nextTabForKey({
  key,
  sectionId,
  sections,
  source,
}: {
  key: string;
  source?: HTMLButtonElement;
  sectionId: string;
  sections: readonly TabsSectionSummary[];
}): TabsSectionSummary | null {
  const currentIndex = sections.findIndex((section) => section.id === sectionId);
  if (currentIndex < 0) return null;

  const nextIndexForKey = (() => {
    if (key === "ArrowRight" || key === "ArrowLeft") {
      const row = source?.closest("[data-course-tabs-list]");
      const rtl = row && row.ownerDocument.defaultView?.getComputedStyle(row).direction === "rtl";
      const step = key === "ArrowRight" ? 1 : -1;
      return currentIndex + (rtl ? -step : step);
    }
    if (key === "Home") return 0;
    if (key === "End") return sections.length - 1;
    return null;
  })();

  if (nextIndexForKey === null) return null;
  return sections[wrapIndex(nextIndexForKey, sections.length)] ?? null;
}

export function focusTabTrigger(
  source: HTMLButtonElement,
  layoutId: string,
  sectionId: string,
): void {
  focusLayoutButton(source, "[data-course-tabs-list]", tabTriggerId(layoutId, sectionId));
}

export function tabsPanelAttributes({
  layoutId,
  sectionId,
  isActive,
  focusable = false,
}: {
  layoutId: string;
  sectionId: string;
  isActive: boolean;
  focusable?: boolean;
}) {
  return {
    role: "tabpanel",
    id: tabPanelId(layoutId, sectionId),
    "aria-labelledby": tabTriggerId(layoutId, sectionId),
    hidden: !isActive,
    "data-state": isActive ? "active" : "inactive",
    ...(focusable ? { tabIndex: isActive ? 0 : -1 } : {}),
  } as const;
}

function revealFocusedTabControl(event: FocusEvent<HTMLDivElement>) {
  if (event.target.matches("[data-course-tabs-trigger], [data-layout-add-ghost]")) {
    event.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
}

export function TabsList({
  label,
  ownedTabIds,
  variant,
  children,
}: {
  label: string;
  ownedTabIds?: readonly string[];
  variant: RenderedTabsVariant;
  children: ReactNode;
}) {
  if (ownedTabIds) {
    return (
      <>
        {ownedTabIds.length > 0 ? (
          <div
            role="tablist"
            aria-label={label}
            aria-orientation="horizontal"
            aria-owns={ownedTabIds.join(" ")}
            className="sc-sr-only"
          />
        ) : null}
        <div
          contentEditable={false}
          data-course-tabs-list=""
          data-variant={variant}
          className="sc-course-tabs__list"
          onFocus={revealFocusedTabControl}
        >
          {children}
        </div>
      </>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      aria-orientation="horizontal"
      contentEditable={false}
      data-course-tabs-list=""
      data-variant={variant}
      className="sc-course-tabs__list"
      onFocus={revealFocusedTabControl}
    >
      {children}
    </div>
  );
}

export function TabsItem({ isActive, children }: { isActive: boolean; children: ReactNode }) {
  return (
    <div
      data-state={isActive ? "active" : "inactive"}
      data-course-tabs-item=""
      className="sc-course-tabs__item"
    >
      {children}
    </div>
  );
}

export function TabsTrigger({
  layoutId,
  section,
  isActive,
  onActivate,
  onKeyDown,
}: {
  layoutId: string;
  section: TabsSectionSummary;
  isActive: boolean;
  onActivate: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      id={tabTriggerId(layoutId, section.id)}
      role="tab"
      aria-selected={isActive}
      aria-controls={tabPanelId(layoutId, section.id)}
      tabIndex={isActive ? 0 : -1}
      data-state={isActive ? "active" : "inactive"}
      data-course-tabs-trigger=""
      onClick={onActivate}
      onKeyDown={onKeyDown}
      className="sc-course-tabs__trigger"
    >
      <bdi className="sc-course-tabs__trigger-label">{section.label}</bdi>
    </button>
  );
}

function readObject(value: unknown): Record<string, unknown> {
  return isLayoutOptionsRecord(value) ? value : {};
}

function parseText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function parseTabsVariant(value: unknown): TabsVariant {
  return value === "pills" || value === "underline" ? value : "default";
}

function wrapIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}
