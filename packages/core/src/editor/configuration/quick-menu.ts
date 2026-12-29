import type { Icon } from "@phosphor-icons/react";
import type { FieldPath, FieldValues } from "react-hook-form";
import type { ZodTypeAny } from "zod";

import type { ConfigurationRead } from "./configuration-access";
import type { SettingsSheetApply, SettingsSheetVisibleWhen } from "./settings-sheet";

export type QuickMenuAttrSurface = "data" | "settings" | "options";

export interface QuickMenuSelectOption {
  value: string;
  label: string;
  icon?: Icon;
}

/** Registry-time quick-menu control after placement and sheet-only fields are consumed. */
export type QuickControlDescriptor =
  | {
      kind: "boolean";
      name: FieldPath<FieldValues>;
      label: string;
      icon?: Icon;
      presentation?: "icon-toggle";
      visibleWhen?: SettingsSheetVisibleWhen;
    }
  | {
      kind: "select";
      name: FieldPath<FieldValues>;
      label: string;
      options?: readonly QuickMenuSelectOption[];
      presentation?: "menu" | "segmented";
      visibleWhen?: SettingsSheetVisibleWhen;
    }
  | {
      kind: "number";
      name: FieldPath<FieldValues>;
      label: string;
      min?: number;
      max?: number;
      step?: number;
      visibleWhen?: SettingsSheetVisibleWhen;
    }
  | {
      kind: "color";
      name: FieldPath<FieldValues>;
      label: string;
      pickerLabel?: string;
      labelSuffix?: string;
      resetLabel?: string;
      resetAriaLabel?: string;
      customHint?: string;
      visibleWhen?: SettingsSheetVisibleWhen;
    };

export interface QuickMenuDefinition {
  attr: QuickMenuAttrSurface;
  schema: ZodTypeAny;
  editSchema?: ZodTypeAny;
  read?: ConfigurationRead;
  apply?: SettingsSheetApply;
  controls: readonly QuickControlDescriptor[];
}

export function getQuickControlDescriptorId(control: QuickControlDescriptor): string {
  return `name:${control.name}`;
}
