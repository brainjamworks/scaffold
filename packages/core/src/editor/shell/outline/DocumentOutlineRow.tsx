import {
  CaretRightIcon as CaretRight,
  PencilSimpleIcon as PencilSimple,
} from "@phosphor-icons/react";
import type { CSSProperties, KeyboardEvent } from "react";
import { useEffect, useRef } from "react";

import type { DocumentTreeItem } from "@/document/model/document-tree";
import { MAX_SEMANTIC_LABEL_LENGTH } from "@/document/model/document-tree/semantic-labels";
import { Input } from "@/ui/components/Input/Input";
import { iconXs } from "@/ui/tokens/icon-sizes";

import type { DocumentOutlineRowViewport } from "./document-outline-row-viewport";

export interface DocumentOutlineRowProps {
  readonly draft: string;
  readonly editing: boolean;
  readonly expanded: boolean;
  readonly focused: boolean;
  readonly item: DocumentTreeItem;
  readonly level: number;
  readonly renameAvailable: boolean;
  readonly selected: boolean;
  readonly viewport: DocumentOutlineRowViewport;
  readonly onActivate: (item: DocumentTreeItem) => void;
  readonly onCancelRename: (item: DocumentTreeItem) => void;
  readonly onCommitRename: (item: DocumentTreeItem) => void;
  readonly onDraftChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>, item: DocumentTreeItem) => void;
  readonly onRename: (item: DocumentTreeItem) => void;
  readonly onToggle: (item: DocumentTreeItem, expanded: boolean) => void;
}

export function DocumentOutlineRow({
  draft,
  editing,
  expanded,
  focused,
  item,
  level,
  renameAvailable,
  selected,
  viewport,
  onActivate,
  onCancelRename,
  onCommitRename,
  onDraftChange,
  onKeyDown,
  onRename,
  onToggle,
}: DocumentOutlineRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hasChildren = item.children.length > 0;
  const expandable = hasChildren || item.kind === "course-section";

  useEffect(() => {
    const row = rowRef.current;
    return row ? viewport.register(item.id, row) : undefined;
  }, [item.id, viewport]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const style: CSSProperties & { "--sc-document-outline-level": number } = {
    "--sc-document-outline-level": level,
  };
  return (
    <div
      ref={rowRef}
      aria-expanded={expandable ? expanded : undefined}
      aria-label={item.summary ? `${item.label}, ${item.summary}` : item.label}
      aria-level={level}
      aria-selected={selected}
      className="sc-document-outline-row"
      data-kind={item.kind}
      role="treeitem"
      style={style}
      tabIndex={!editing && focused ? 0 : -1}
      onClick={() => {
        if (!editing) onActivate(item);
      }}
      onKeyDown={(event) => onKeyDown(event, item)}
    >
      {expandable ? (
        <button
          aria-label={`${expanded ? "Collapse" : "Expand"} ${item.label}`}
          className="sc-document-outline-disclosure"
          tabIndex={-1}
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggle(item, !expanded);
          }}
        >
          <CaretRight aria-hidden size={iconXs} weight="bold" />
        </button>
      ) : null}
      {!editing && !item.summary ? (
        <span className="sc-document-outline-row-copy sc-document-outline-row-label">
          {item.label}
        </span>
      ) : (
        <span className="sc-document-outline-row-copy">
          {editing ? (
            <Input
              ref={inputRef}
              aria-label={`Rename ${item.label}`}
              className="sc-document-outline-rename-input"
              maxLength={MAX_SEMANTIC_LABEL_LENGTH}
              value={draft}
              onBlur={() => onCommitRename(item)}
              onChange={(event) => onDraftChange(event.currentTarget.value)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  event.preventDefault();
                  onCommitRename(item);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onCancelRename(item);
                }
              }}
              onPointerDown={(event) => event.stopPropagation()}
            />
          ) : (
            <>
              <span className="sc-document-outline-row-label">{item.label}</span>
              <span className="sc-document-outline-row-summary">{item.summary}</span>
            </>
          )}
        </span>
      )}
      {renameAvailable && !editing ? (
        <button
          aria-label={`Rename ${item.label}`}
          className="sc-document-outline-rename"
          tabIndex={-1}
          title="Rename outline item (F2)"
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRename(item);
          }}
        >
          <PencilSimple aria-hidden size={iconXs} />
        </button>
      ) : null}
    </div>
  );
}
