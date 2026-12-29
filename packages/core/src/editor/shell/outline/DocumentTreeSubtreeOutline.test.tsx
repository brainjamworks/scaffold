// @vitest-environment jsdom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { DocumentTreeViewController } from "@/document/authoring/document-tree/document-tree-view-controller";
import type {
  EditorNavigationResult,
  EditorSelectionSnapshot,
} from "@/document/authoring/editor-navigation";
import type { DocumentTreeSnapshot, DocumentTreeItem } from "@/document/model/document-tree";

import {
  DocumentOutlineRowViewport,
  DocumentTreeSubtreeOutline,
} from "./DocumentTreeSubtreeOutline";

describe("DocumentTreeSubtreeOutline", () => {
  it("renders only roots selected from the shared semantic snapshot", () => {
    const component = item("component", "rich-text", "Heading");
    const selectedSurface = item("surface-1", "surface", "Introduction", [component]);
    const otherSurface = item("surface-2", "surface", "Summary");
    const controller = new FakeDocumentOwners(snapshotFromRoots([selectedSurface, otherSurface]));
    const viewport = new DocumentOutlineRowViewport();
    const viewController = new DocumentTreeViewController({
      tree: controller,
      navigation: controller,
      origin: "document-outline",
      viewport,
    });

    render(
      <DocumentTreeSubtreeOutline
        ariaLabel="Introduction structure"
        tree={controller}
        navigation={controller}
        selectRoots={(snapshot) => snapshot.itemById.get(selectedSurface.id)?.children ?? []}
        viewController={viewController}
        viewport={viewport}
      />,
    );

    expect(screen.getByRole("tree", { name: "Introduction structure" })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "Heading" })).toBeInTheDocument();
    expect(screen.queryByRole("treeitem", { name: "Introduction" })).toBeNull();
    expect(screen.queryByRole("treeitem", { name: "Summary" })).toBeNull();
  });

  it("ignores an interrupted navigation after a newer target was reached", async () => {
    const first = item("first", "rich-text", "First");
    const second = item("second", "rich-text", "Second");
    const controller = new FakeDocumentOwners(snapshotFromRoots([first, second]));
    const viewport = new DocumentOutlineRowViewport();
    const viewController = new DocumentTreeViewController({
      tree: controller,
      navigation: controller,
      origin: "document-outline",
      viewport,
    });
    let interrupt!: () => void;
    const pending = new Promise<EditorNavigationResult>((resolve) => {
      interrupt = () => resolve({ kind: "interrupted", id: first.id });
    });
    const requests: EmbeddedNodeId[] = [];
    const navigation = {
      getSelectionSnapshot: controller.getSelectionSnapshot,
      subscribeSelection: controller.subscribeSelection,
      showTarget: (target: EmbeddedNodeId) => {
        requests.push(target);
        return target === first.id ? pending : controller.showTarget(target);
      },
    };
    render(
      <DocumentTreeSubtreeOutline
        tree={controller}
        navigation={navigation}
        viewController={viewController}
        viewport={viewport}
      />,
    );
    fireEvent.keyDown(screen.getByRole("treeitem", { name: "First" }), { key: "Enter" });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("treeitem", { name: "Second" }), { key: "Enter" });
    });
    expect(requests).toEqual([first.id, second.id]);
    await act(async () => {
      interrupt();
      await pending;
    });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await act(async () => {
      fireEvent.keyDown(screen.getByRole("treeitem", { name: "First" }), { key: "Enter" });
    });
    expect(screen.getByRole("status")).toHaveTextContent("Navigation was interrupted. Try again.");
  });

  it("keeps every row and its rename button available in a large structure", () => {
    const paragraphs = Array.from({ length: 481 }, (_, index) =>
      item(`paragraph${index.toString().padStart(3, "0")}`, "rich-text", `Paragraph ${index + 1}`),
    );
    const controller = new FakeDocumentOwners(snapshotFromRoots(paragraphs));
    const viewport = new DocumentOutlineRowViewport();
    const viewController = new DocumentTreeViewController({
      tree: controller,
      navigation: controller,
      origin: "document-outline",
      viewport,
    });

    render(
      <DocumentTreeSubtreeOutline
        authoring={{
          read: () => ({ ok: true, value: null }),
          write: () => ({ ok: true }),
        }}
        tree={controller}
        navigation={controller}
        viewController={viewController}
        viewport={viewport}
      />,
    );

    const tree = screen.getByRole("tree");
    const rows = tree.querySelectorAll<HTMLElement>('[role="treeitem"]');
    expect(rows).toHaveLength(481);
    expect(tree.querySelectorAll("button")).toHaveLength(481);
    // Keep the inline glyph visible even when host policies block image URLs.
    expect(tree.querySelectorAll("button > svg[aria-hidden=true] path")).toHaveLength(481);
    // Each plain leaf needs at most a list item, tree item, label, button, SVG and path.
    expect(tree.querySelectorAll("*").length).toBeLessThanOrEqual(481 * 6);

    const first = rows.item(0);
    const last = rows.item(480);
    expect(last).toHaveTextContent("Paragraph 481");
    first.focus();
    fireEvent.keyDown(first, { key: "End" });
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(last, { key: "F2" });
    expect(screen.getByRole("textbox", { name: "Rename Paragraph 481" })).toHaveFocus();
  });
});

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
    mode: "page",
    roots,
    itemById,
    parentById,
    locationById: new Map(),
    diagnostics: [],
  };
}

class FakeDocumentOwners {
  readonly #listeners = new Set<() => void>();
  readonly #tree: DocumentTreeSnapshot;
  readonly #selection: EditorSelectionSnapshot = { selectedId: null, selectionOrigin: null };

  constructor(semantics: DocumentTreeSnapshot) {
    this.#tree = semantics;
  }

  getSnapshot = () => this.#tree;
  getSelectionSnapshot = () => this.#selection;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  subscribeSelection = this.subscribe;

  async showTarget(itemId: EmbeddedNodeId) {
    return { kind: "reached" as const, id: itemId };
  }
}
