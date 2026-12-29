import type { ComponentProps, ReactNode } from "react";

import { IconPicker, type IconPickerTriggerRenderProps } from "./IconPicker";

type AuthoringIconActionProps = Pick<
  ComponentProps<typeof IconPicker>,
  "value" | "fallbackValue" | "onValueChange"
> & {
  readonly label: string;
  readonly className: string;
  readonly renderGlyph: (value: IconPickerTriggerRenderProps["displayValue"]) => ReactNode;
};

/** The block owns the glyph and geometry; the picker owns the trigger ref and opening behavior. */
export function AuthoringIconAction({
  label,
  className,
  renderGlyph,
  ...pickerProps
}: AuthoringIconActionProps) {
  return (
    <IconPicker
      {...pickerProps}
      align="start"
      side="bottom"
      renderTrigger={({ displayValue }) => (
        <button
          type="button"
          className={className}
          aria-label={label}
          contentEditable={false}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {renderGlyph(displayValue)}
        </button>
      )}
    />
  );
}
