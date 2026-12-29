import { useCallback, useId, useRef } from "react";
import {
  DotsThreeIcon as DotsThree,
  GearIcon as Gear,
  TreeStructureIcon as TreeStructure,
} from "@phosphor-icons/react";

import type { DocumentTreeItem } from "@/document/model/document-tree";
import * as DropdownMenu from "@/ui/components/DropdownMenu/DropdownMenu";
import { iconSm } from "@/ui/tokens/icon-sizes";
import { zIndex } from "@/ui/overlays/z-index";

export function SurfaceActions({
  item,
  onDelete,
  onDuplicate,
  onMove,
  onRename,
  onSettings,
  onShowStructure,
}: {
  readonly item: DocumentTreeItem;
  readonly onDelete?: (item: DocumentTreeItem) => void;
  readonly onMove?: (item: DocumentTreeItem, opener: HTMLButtonElement) => void;
  readonly onDuplicate?: (item: DocumentTreeItem) => void;
  readonly onRename?: (item: DocumentTreeItem) => void;
  readonly onSettings?: (item: DocumentTreeItem) => void;
  readonly onShowStructure: (item: DocumentTreeItem) => void;
}) {
  const duplicateHintId = useId();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const openingMovePicker = useRef(false);
  const registerMenu = useCallback((menu: HTMLDivElement | null) => {
    const wrapper = menu?.parentElement;
    const view = menu?.ownerDocument.defaultView;
    if (!menu || !wrapper || !view || view.getComputedStyle(menu).visibility === "visible") return;

    // Positioned overlays are hidden until Popper sets the wrapper geometry.
    const observer = new view.MutationObserver(() => {
      if (view.getComputedStyle(menu).visibility !== "visible") return;
      observer.disconnect();
      if (menu.ownerDocument.activeElement === menuTrigger.current) {
        menu.focus({ preventScroll: true });
      }
    });
    observer.observe(wrapper, { attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);
  const hasMenuActions = Boolean(onRename || onDuplicate || onDelete || onMove);
  return (
    <div className="sc-document-navigator-surface-actions">
      <button
        aria-label={`Show structure for ${item.label}`}
        className="sc-document-navigator-surface-action"
        type="button"
        onClick={() => onShowStructure(item)}
      >
        <TreeStructure aria-hidden size={iconSm} />
        <span>Structure</span>
      </button>
      {onSettings ? (
        <button
          aria-label={`Open settings for ${item.label}`}
          className="sc-document-navigator-surface-action"
          type="button"
          onClick={() => onSettings(item)}
        >
          <Gear aria-hidden size={iconSm} />
          <span>Settings</span>
        </button>
      ) : null}
      {hasMenuActions ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              ref={menuTrigger}
              aria-label={`More actions for ${item.label}`}
              className="sc-document-navigator-surface-action sc-document-navigator-surface-action--icon"
              type="button"
            >
              <DotsThree aria-hidden size={iconSm} weight="bold" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              className="sc-document-outline-actions-menu"
              ref={registerMenu}
              onCloseAutoFocus={(event) => {
                if (!openingMovePicker.current) return;
                openingMovePicker.current = false;
                event.preventDefault();
              }}
              sideOffset={4}
              style={{ zIndex: zIndex.dropdown }}
            >
              {onRename ? (
                <DropdownMenu.Item
                  className="sc-document-outline-actions-item"
                  onSelect={() => onRename(item)}
                >
                  Rename Surface
                </DropdownMenu.Item>
              ) : null}
              {onDuplicate ? (
                <DropdownMenu.Item
                  className="sc-document-outline-actions-item"
                  aria-label="Duplicate Surface"
                  aria-describedby={duplicateHintId}
                  onSelect={() => onDuplicate(item)}
                >
                  Duplicate Surface
                  <br />
                  <small id={duplicateHintId}>Narration and transcript cues are not copied.</small>
                </DropdownMenu.Item>
              ) : null}
              {onMove ? (
                <DropdownMenu.Item
                  className="sc-document-outline-actions-item"
                  onSelect={() => {
                    const opener = menuTrigger.current;
                    if (!opener) return;
                    openingMovePicker.current = true;
                    onMove(item, opener);
                  }}
                >
                  Move Surface
                </DropdownMenu.Item>
              ) : null}
              {onDelete ? (
                <DropdownMenu.Item
                  className="sc-document-outline-actions-item sc-document-outline-actions-item--danger"
                  onSelect={() => onDelete(item)}
                >
                  Delete Surface
                </DropdownMenu.Item>
              ) : null}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
    </div>
  );
}
