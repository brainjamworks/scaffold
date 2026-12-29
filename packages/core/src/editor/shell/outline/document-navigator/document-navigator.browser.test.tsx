import { Result } from "better-result";
import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { useState, type ComponentProps } from "react";
import { render as renderBrowserReact } from "vitest-browser-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { DocumentTreeViewController } from "@/document/authoring/document-tree/document-tree-view-controller";
import type { EditorSelectionSnapshot } from "@/document/authoring/editor-navigation";
import type { EditorNavigationOptions } from "@/document/authoring/editor-navigation/editor-navigation";
import type { DocumentTreeSnapshot, DocumentTreeItem } from "@/document/model/document-tree";
import type { SurfaceDestination } from "@/document/model/course-structure";
import type { CourseOutlineStructureAuthoringPort } from "../course-outline-structure-authoring";
import { DocumentOutlineRowViewport } from "../DocumentTreeSubtreeOutline";
import { DocumentNavigator, type DocumentNavigatorNavigation } from "./DocumentNavigator";

describe("Document Navigator", () => {
  it("filters refused destinations and rechecks stale choices and typed refusals", async () => {
    const source = item("surface", "surface", "Introduction");
    const anchor = item("anchor", "surface", "Summary");
    const section = item("section", "course-section", "Section 1", [source, anchor]);
    const empty = item("empty", "course-section", "Section 2");
    const controller = new FakeDocumentOwners(snapshotFromRoots([section, empty]));
    const viewport = new DocumentOutlineRowViewport();
    const viewController = new DocumentTreeViewController({
      tree: controller,
      navigation: controller,
      origin: "document-outline",
      viewport,
    });
    const moveSurface = vi.fn<CourseOutlineStructureAuthoringPort["moveSurface"]>(() =>
      Result.err({ code: "course_structure_operation_unavailable", operation: "move-surface" }),
    );
    const port: CourseOutlineStructureAuthoringPort = {
      createCourseSection: () => Result.ok(),
      canMoveSurface: (_source, destination: SurfaceDestination) =>
        "intoCourseSectionId" in destination,
      renameCourseSection: () => Result.ok(),
      duplicateCourseSection: () => Result.ok(),
      deleteCourseSection: () => Result.ok(),
      moveSurface,
    };
    const rendered = await renderBrowserReact(
      <DocumentNavigator
        tree={controller}
        navigation={controller}
        viewController={viewController}
        viewport={viewport}
        structureAuthoring={port}
      />,
    );

    try {
      const opener = page.getByRole("button", { name: "More actions for Introduction" });
      await opener.click();
      await page.getByRole("menuitem", { name: "Move Surface" }).click();
      const dialog = page.getByRole("dialog", { name: "Move Surface" });
      const destination = dialog.getByRole("combobox", { name: "Destination" });
      const submit = dialog.getByRole("button", { name: "Move Surface" });
      await expect.element(submit).toBeDisabled();
      await destination.click();
      await expect
        .element(page.getByRole("option", { name: "After Summary (Section 1)" }))
        .not.toBeInTheDocument();
      await page.getByRole("option", { name: "Into Section 2" }).click();

      controller.replaceRoots([section, { ...empty, label: "Renamed section" }]);
      await submit.click();
      await expect
        .element(dialog.getByRole("alert"))
        .toHaveTextContent("The document may have changed.");
      expect(moveSurface).not.toHaveBeenCalled();
      await expect.element(destination).toHaveFocus();
      await expect.element(submit).toBeDisabled();

      await destination.click();
      await page.getByRole("option", { name: "Into Renamed section" }).click();
      await submit.click();
      expect(moveSurface).toHaveBeenCalledExactlyOnceWith({
        surfaceId: source.id,
        destination: { intoCourseSectionId: empty.id, edge: "end" },
      });
      await expect.element(dialog.getByRole("alert")).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect.element(opener).toHaveFocus();
      expect(controller.showTargetCalls).toEqual([]);

      await opener.click();
      await page.getByRole("menuitem", { name: "Move Surface" }).click();
      await destination.click();
      await page.getByRole("option", { name: "Into Renamed section" }).click();
      controller.replaceRoots([
        { ...section, children: [{ ...source, label: "Welcome" }, anchor] },
        { ...empty, label: "Renamed section" },
      ]);
      await submit.click();
      await expect.element(dialog).toHaveTextContent("Choose where to move Welcome.");
      await expect.element(submit).toBeDisabled();
      expect(moveSurface).toHaveBeenCalledTimes(1);
      moveSurface.mockReturnValueOnce(Result.ok());
      await destination.click();
      await page.getByRole("option", { name: "Into Renamed section" }).click();
      await submit.click();
      await expect.element(page.getByText("Moved Welcome.")).toBeInTheDocument();
      expect(moveSurface).toHaveBeenCalledTimes(2);
    } finally {
      await rendered.unmount();
      viewController.destroy();
      viewport.destroy();
    }
  });

  it("moves between the Surface overview and one Surface structure", async () => {
    const heading = item("heading", "rich-text", "Heading");
    const surface = item("surface", "surface", "Introduction", [heading]);
    const section = item("section", "course-section", "Section 1", [surface]);
    const controller = new FakeDocumentOwners(snapshotFromRoots([section]));
    const viewport = new DocumentOutlineRowViewport();
    const viewController = new DocumentTreeViewController({
      tree: controller,
      navigation: controller,
      origin: "document-outline",
      viewport,
    });
    const rendered = await renderBrowserReact(
      <DocumentNavigatorHarness
        tree={controller}
        navigation={controller}
        viewController={viewController}
        viewport={viewport}
      />,
    );

    try {
      await expect.element(page.getByRole("heading", { name: "Section 1" })).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Select Course Section Section 1" }));
      await expect
        .element(page.getByRole("button", { name: "Select Course Section Section 1" }))
        .toHaveAttribute("aria-pressed", "true");
      expect(controller.showTargetCalls).toEqual([]);
      await userEvent.click(page.getByRole("button", { name: "Select Surface Introduction" }));
      expect(controller.showTargetCalls.at(-1)?.id).toBe(surface.id);
      await userEvent.click(page.getByRole("button", { name: "Show structure for Introduction" }));
      await expect
        .element(page.getByRole("tree", { name: "Introduction structure" }))
        .toBeVisible();
      await expect.element(page.getByRole("treeitem", { name: "Heading" })).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Back to Course overview" }));
      await expect
        .poll(() => document.activeElement?.getAttribute("aria-label"))
        .toBe("Select Surface Introduction");
    } finally {
      await rendered.unmount();
      viewController.destroy();
      viewport.destroy();
    }
  });
});

function DocumentNavigatorHarness(props: ComponentProps<typeof DocumentNavigator>) {
  const [navigation, setNavigation] = useState<DocumentNavigatorNavigation>({ kind: "overview" });

  return (
    <>
      {navigation.kind === "surface-structure" ? (
        <button
          aria-label="Back to Course overview"
          type="button"
          onClick={navigation.returnToOverview}
        >
          Course overview
        </button>
      ) : null}
      <DocumentNavigator {...props} onNavigationChange={setNavigation} />
    </>
  );
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value.padEnd(12, "0"));
}

function item(
  value: string,
  kind: DocumentTreeItem["kind"],
  label: string,
  children: readonly DocumentTreeItem[] = [],
): DocumentTreeItem {
  return {
    id: id(value),
    kind,
    nodeType: kind,
    definitionId: null,
    label,
    summary: null,
    presentation: { actionIds: [], disabledReason: null },
    children,
  };
}

function snapshotFromRoots(roots: readonly DocumentTreeItem[]): DocumentTreeSnapshot {
  const itemById = new Map<EmbeddedNodeId, DocumentTreeItem>();
  const parentById = new Map<EmbeddedNodeId, EmbeddedNodeId | null>();
  const visit = (entry: DocumentTreeItem, parentId: EmbeddedNodeId | null) => {
    itemById.set(entry.id, entry);
    parentById.set(entry.id, parentId);
    entry.children.forEach((child) => visit(child, entry.id));
  };
  roots.forEach((root) => visit(root, null));
  return {
    revision: 1,
    mode: "slideshow",
    roots,
    itemById,
    parentById,
    locationById: new Map(),
    diagnostics: [],
  };
}

class FakeDocumentOwners {
  readonly showTargetCalls: Array<{ id: EmbeddedNodeId; options: EditorNavigationOptions }> = [];
  readonly #listeners = new Set<() => void>();
  #tree: DocumentTreeSnapshot;
  #selection: EditorSelectionSnapshot;

  constructor(semantics: DocumentTreeSnapshot) {
    this.#tree = semantics;
    this.#selection = { selectedId: null, selectionOrigin: null };
  }

  replaceRoots(roots: readonly DocumentTreeItem[]) {
    this.#tree = snapshotFromRoots(roots);
    for (const listener of this.#listeners) listener();
  }

  getSnapshot = () => this.#tree;
  getSelectionSnapshot = () => this.#selection;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  subscribeSelection = this.subscribe;

  reportComponentSelection(itemId: EmbeddedNodeId) {
    this.#selection = { selectedId: itemId, selectionOrigin: "component" };
    for (const listener of this.#listeners) listener();
  }

  async showTarget(itemId: EmbeddedNodeId, options: EditorNavigationOptions) {
    this.showTargetCalls.push({ id: itemId, options });
    this.#selection = { selectedId: itemId, selectionOrigin: options.origin };
    for (const listener of this.#listeners) listener();
    return { kind: "reached" as const, id: itemId };
  }
}
