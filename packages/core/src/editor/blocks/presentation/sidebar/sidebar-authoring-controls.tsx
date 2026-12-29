import { AuthoringIconAction } from "@/editor/media/authoring/icon-picker/AuthoringIconAction";
import { IconRenderer } from "@/ui/icons/IconRenderer";

import type { SidebarIconControlProps } from "./Sidebar";

export function renderSidebarAuthoringIconControl({
  fallbackValue,
  onValueChange,
  value,
}: SidebarIconControlProps) {
  return (
    <AuthoringIconAction
      value={value}
      fallbackValue={fallbackValue}
      onValueChange={onValueChange}
      className="sc-app-sidebar-icon-trigger"
      label="Choose sidebar icon"
      renderGlyph={(displayValue) => (
        <IconRenderer
          value={displayValue}
          fallbackValue={fallbackValue}
          className="sc-app-sidebar-icon-trigger__glyph"
        />
      )}
    />
  );
}
