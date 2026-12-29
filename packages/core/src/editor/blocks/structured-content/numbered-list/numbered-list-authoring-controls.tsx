import { BlockAddGhost } from "@/editor/suggestions/insert/BlockAddGhost";
import { AuthoringIconAction } from "@/editor/media/authoring/icon-picker/AuthoringIconAction";
import { IconRenderer } from "@/ui/icons/IconRenderer";

import type { NumberedListAddControlProps, NumberedListIconControlProps } from "./NumberedList";

export function renderNumberedListAddControl({
  className,
  label,
  onClick,
}: NumberedListAddControlProps) {
  return (
    <BlockAddGhost
      label={label}
      presentation="item"
      onClick={onClick}
      contentEditable={false}
      className={className}
    >
      <span aria-hidden className="sc-app-numbered-list-add__marker">
        +
      </span>
      <span>Add item</span>
    </BlockAddGhost>
  );
}

export function renderNumberedListIconControl({
  className,
  fallbackValue,
  onValueChange,
  value,
}: NumberedListIconControlProps) {
  return (
    <AuthoringIconAction
      value={value}
      fallbackValue={fallbackValue}
      onValueChange={onValueChange}
      className={className}
      label="Choose numbered list icon"
      renderGlyph={(displayValue) => (
        <span aria-hidden className="sc-course-numbered-list__header-icon">
          <IconRenderer
            value={displayValue}
            fallbackValue={fallbackValue}
            className="sc-course-numbered-list__header-icon-glyph"
          />
        </span>
      )}
    />
  );
}
