import { AuthoringIconAction } from "@/editor/media/authoring/icon-picker/AuthoringIconAction";
import { IconRenderer } from "@/ui/icons/IconRenderer";

import type { CalloutIconControlProps } from "./Callout";

export function renderCalloutAuthoringIconControl({
  className,
  fallbackValue,
  onValueChange,
  value,
}: CalloutIconControlProps) {
  return (
    <AuthoringIconAction
      value={value}
      fallbackValue={fallbackValue}
      onValueChange={onValueChange}
      className={className}
      label="Choose callout icon"
      renderGlyph={(displayValue) => (
        <IconRenderer
          value={displayValue}
          fallbackValue={fallbackValue}
          className="sc-course-callout__icon-glyph"
        />
      )}
    />
  );
}
