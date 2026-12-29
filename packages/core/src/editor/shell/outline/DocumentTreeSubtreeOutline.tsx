import type { EmbeddedNodeId } from "@scaffold/contracts";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react";
import { useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

import type {
  DocumentTreeStore,
  DocumentTreeViewController,
} from "@/document/authoring/document-tree";
import type {
  EditorNavigationController,
  EditorNavigationResult,
} from "@/document/authoring/editor-navigation";
import type { DocumentTreeSnapshot, DocumentTreeItem } from "@/document/model/document-tree";
import { iconSm } from "@/ui/tokens/icon-sizes";

import { DocumentOutlineRow } from "./DocumentOutlineRow";
import "./document-outline.css";

type DocumentTreeSubtreeStore = Pick<DocumentTreeStore, "getSnapshot" | "subscribe">;
type DocumentTreeSubtreeNavigation = Pick<
  EditorNavigationController,
  "getSelectionSnapshot" | "showTarget" | "subscribeSelection"
>;

import type { DocumentOutlineRowViewport } from "./document-outline-row-viewport";

export { DocumentOutlineRowViewport } from "./document-outline-row-viewport";

export interface DocumentTreeSubtreeOutlineProps {
  readonly ariaLabel?: string;
  readonly authoring?: DocumentOutlineAuthoringPort;
  readonly tree: DocumentTreeSubtreeStore;
  readonly navigation: DocumentTreeSubtreeNavigation;
  readonly selectRoots?: (snapshot: DocumentTreeSnapshot) => readonly DocumentTreeItem[];
  readonly viewController: DocumentTreeViewController;
  readonly viewport: DocumentOutlineRowViewport;
}

export interface DocumentOutlineAuthoringPort {
  read(
    item: Pick<DocumentTreeItem, "id" | "nodeType">,
  ):
    | { readonly ok: true; readonly value: string | null }
    | { readonly ok: false; readonly message: string };
  write(
    item: Pick<DocumentTreeItem, "id" | "nodeType">,
    value: string,
  ): { readonly ok: true } | { readonly ok: false; readonly message: string };
}

interface VisibleOutlineItem {
  readonly item: DocumentTreeItem;
  readonly level: number;
}

export function DocumentTreeSubtreeOutline({
  ariaLabel = "Document outline",
  authoring,
  tree,
  navigation,
  selectRoots = selectAllRoots,
  viewController,
  viewport,
}: DocumentTreeSubtreeOutlineProps) {
  const treeSnapshot = useSyncExternalStore(tree.subscribe, tree.getSnapshot, tree.getSnapshot);
  const viewSnapshot = useSyncExternalStore(
    viewController.subscribe,
    viewController.getSnapshot,
    viewController.getSnapshot,
  );
  const roots = useMemo(() => selectRoots(treeSnapshot), [selectRoots, treeSnapshot]);
  const courseSectionIds = useMemo(
    () => new Set(roots.filter((item) => item.kind === "course-section").map((item) => item.id)),
    [roots],
  );
  const [seenCourseSectionIds, setSeenCourseSectionIds] = useState(courseSectionIds);
  const [autoExpandedIds, setAutoExpandedIds] =
    useState<ReadonlySet<EmbeddedNodeId>>(courseSectionIds);
  if (!setsEqual(seenCourseSectionIds, courseSectionIds)) {
    setSeenCourseSectionIds(courseSectionIds);
    setAutoExpandedIds(
      new Set(
        [...courseSectionIds].filter(
          (id) => !seenCourseSectionIds.has(id) || autoExpandedIds.has(id),
        ),
      ),
    );
  }
  const expandedIds = useMemo(
    () => new Set([...viewSnapshot.expandedIds, ...autoExpandedIds]),
    [viewSnapshot.expandedIds, autoExpandedIds],
  );
  const visibleItems = useMemo(() => flattenVisibleItems(roots, expandedIds), [roots, expandedIds]);
  const visibleIds = useMemo(
    () => new Set(visibleItems.map(({ item }) => item.id)),
    [visibleItems],
  );
  const defaultFocusedId =
    (viewSnapshot.selectedId && visibleIds.has(viewSnapshot.selectedId)
      ? viewSnapshot.selectedId
      : visibleItems[0]?.item.id) ?? null;
  const [focusedId, setFocusedId] = useState<EmbeddedNodeId | null>(defaultFocusedId);
  const [editingId, setEditingId] = useState<EmbeddedNodeId | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const feedbackRequest = useRef(0);
  const [navigationMessage, setNavigationMessage] = useState("");
  const currentFocusedId = focusedId && visibleIds.has(focusedId) ? focusedId : defaultFocusedId;

  const [previousSelection, setPreviousSelection] = useState({
    id: viewSnapshot.selectedId,
    visibleIds,
  });
  if (
    previousSelection.id !== viewSnapshot.selectedId ||
    !setsEqual(previousSelection.visibleIds, visibleIds)
  ) {
    setPreviousSelection({ id: viewSnapshot.selectedId, visibleIds });
    if (viewSnapshot.selectedId && visibleIds.has(viewSnapshot.selectedId)) {
      setFocusedId(viewSnapshot.selectedId);
    }
  }

  function focusRow(id: EmbeddedNodeId): void {
    setFocusedId(id);
    viewport.focus(id);
  }

  async function activate(item: DocumentTreeItem): Promise<void> {
    const request = ++feedbackRequest.current;
    setFocusedId(item.id);
    const result = await navigation.showTarget(item.id, {
      origin: "document-outline",
      focusEditor: false,
    });
    if (feedbackRequest.current !== request) return;
    setNavigationMessage(navigationResultMessage(result, tree.getSnapshot().itemById));
  }

  function startRename(item: DocumentTreeItem): void {
    if (!authoring) return;
    feedbackRequest.current++;
    const result = authoring.read(item);
    if (!result.ok) {
      setNavigationMessage(result.message);
      return;
    }
    setFocusedId(item.id);
    setRenameDraft(result.value ?? item.label);
    setEditingId(item.id);
    setNavigationMessage("");
  }

  function finishRename(item: DocumentTreeItem, commit: boolean): void {
    const result = commit && authoring ? authoring.write(item, renameDraft) : { ok: true as const };
    setEditingId(null);
    setRenameDraft("");
    setNavigationMessage(result.ok ? (commit ? "Outline label updated." : "") : result.message);
    setFocusedId(item.id);
    globalThis.queueMicrotask(() => viewport.focus(item.id));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>, item: DocumentTreeItem): void {
    const index = visibleItems.findIndex(({ item: visible }) => visible.id === item.id);
    if (index < 0) return;

    let nextId: EmbeddedNodeId | null = null;
    if (event.key === "F2" && authoring) startRename(item);
    else if (event.key === "ArrowDown") nextId = visibleItems[index + 1]?.item.id ?? null;
    else if (event.key === "ArrowUp") nextId = visibleItems[index - 1]?.item.id ?? null;
    else if (event.key === "Home") nextId = visibleItems[0]?.item.id ?? null;
    else if (event.key === "End") nextId = visibleItems.at(-1)?.item.id ?? null;
    else if (event.key === "ArrowRight" && item.children.length > 0) {
      if (!expandedIds.has(item.id)) viewController.setExpanded(item.id, true);
      else nextId = item.children[0]?.id ?? null;
    } else if (event.key === "ArrowLeft") {
      if (expandedIds.has(item.id)) {
        setAutoExpandedIds((current) => {
          if (!current.has(item.id)) return current;
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
        viewController.setExpanded(item.id, false);
      } else nextId = treeSnapshot.parentById.get(item.id) ?? null;
    } else if (event.key === "Enter" || event.key === " ") {
      void activate(item);
    } else {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (nextId) focusRow(nextId);
  }

  if (roots.length === 0) {
    return (
      <div className="sc-document-outline-empty">
        <p>This document has no outline items yet.</p>
      </div>
    );
  }

  return (
    <div className="sc-document-outline-content">
      {treeSnapshot.diagnostics.length > 0 ? (
        <div className="sc-document-outline-diagnostic">
          <WarningCircle aria-hidden size={iconSm} />
          <span>
            {treeSnapshot.diagnostics.length} outline{" "}
            {treeSnapshot.diagnostics.length === 1 ? "item" : "items"} could not be included.
          </span>
        </div>
      ) : null}
      <ul aria-label={ariaLabel} className="sc-document-outline-tree" role="tree">
        {renderItems(roots, 1)}
      </ul>
      <p
        className="sc-document-outline-status sc-document-outline-status--visually-hidden"
        role="status"
      >
        {navigationMessage}
      </p>
    </div>
  );

  function renderItems(items: readonly DocumentTreeItem[], level: number): React.ReactNode {
    return items.map((item) => {
      const expanded = expandedIds.has(item.id);
      return (
        <li key={item.id} role="none">
          <DocumentOutlineRow
            draft={item.id === editingId ? renameDraft : ""}
            editing={item.id === editingId}
            expanded={expanded}
            focused={item.id === currentFocusedId}
            item={item}
            level={level}
            renameAvailable={Boolean(authoring)}
            selected={item.id === viewSnapshot.selectedId}
            viewport={viewport}
            onActivate={(selectedItem) => void activate(selectedItem)}
            onCancelRename={(selectedItem) => finishRename(selectedItem, false)}
            onCommitRename={(selectedItem) => finishRename(selectedItem, true)}
            onDraftChange={setRenameDraft}
            onKeyDown={handleKeyDown}
            onRename={startRename}
            onToggle={(selectedItem, nextExpanded) => {
              if (!nextExpanded) {
                setAutoExpandedIds((current) => {
                  if (!current.has(selectedItem.id)) return current;
                  const next = new Set(current);
                  next.delete(selectedItem.id);
                  return next;
                });
              }
              viewController.setExpanded(selectedItem.id, nextExpanded);
            }}
          />
          {expanded && item.children.length > 0 ? (
            <ul role="group">{renderItems(item.children, level + 1)}</ul>
          ) : null}
        </li>
      );
    });
  }
}

function selectAllRoots(snapshot: DocumentTreeSnapshot): readonly DocumentTreeItem[] {
  return snapshot.roots;
}

function setsEqual<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function flattenVisibleItems(
  roots: readonly DocumentTreeItem[],
  expandedIds: ReadonlySet<EmbeddedNodeId>,
): readonly VisibleOutlineItem[] {
  const visible: VisibleOutlineItem[] = [];
  const visit = (items: readonly DocumentTreeItem[], level: number) => {
    for (const item of items) {
      visible.push({ item, level });
      if (expandedIds.has(item.id)) visit(item.children, level + 1);
    }
  };
  visit(roots, 1);
  return visible;
}

function navigationResultMessage(
  result: EditorNavigationResult,
  itemById: ReadonlyMap<EmbeddedNodeId, DocumentTreeItem>,
): string {
  if (result.kind === "missing") return "This item is no longer available.";
  if (result.kind === "interrupted") return "Navigation was interrupted. Try again.";
  if (result.kind === "reached-owner") {
    const ownerLabel = itemById.get(result.ownerId)?.label;
    return ownerLabel
      ? `Opened the nearest available item, ${ownerLabel}.`
      : "Opened the nearest available item.";
  }
  return "";
}
