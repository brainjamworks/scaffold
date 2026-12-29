import type { ComponentType } from "react";

import type { ConfigurationDefinition } from "@/editor/configuration/definition";
import { deriveQuickMenuDefinition } from "@/editor/configuration/quick-menu-derivation";
import type { QuickMenuDefinition } from "@/editor/configuration/quick-menu";
import { deriveSettingsSheetDefinition } from "@/editor/configuration/settings-sheet-derivation";
import type {
  NodeSettingsSheetDefinition,
  SettingsFormItemDescriptor,
  SettingsSheetFieldDescriptor,
  SettingsSheetVisibleWhen,
} from "@/editor/configuration/settings-sheet";
import type { SurfaceVariantRegistry } from "../model/surface-variant-registry";
import type {
  RegisteredSurfaceAuthoringView,
  SurfaceAuthoringViewProps,
} from "../shared/surface-view-props";

export interface SurfaceAuthoringViewBinding {
  readonly variantId: string;
  readonly component: ComponentType<SurfaceAuthoringViewProps>;
  readonly configuration?: ConfigurationDefinition;
}

export interface SurfaceAuthoringViewMap {
  get(variantId: string): RegisteredSurfaceAuthoringView | undefined;
}

export interface SurfaceAuthoringChrome {
  readonly quickMenu?: QuickMenuDefinition;
  readonly settingsSheet?: NodeSettingsSheetDefinition;
}

export interface SurfaceAuthoringChromeResolver {
  resolve(variantId: string): SurfaceAuthoringChrome | undefined;
}

type SurfaceAuthoringRegistry = Pick<SurfaceVariantRegistry, "definitions" | "get">;

export function createSurfaceAuthoringViewMap({
  registry,
  bindings,
}: {
  registry: SurfaceAuthoringRegistry;
  bindings: readonly SurfaceAuthoringViewBinding[];
}): SurfaceAuthoringViewMap {
  const viewsByVariantId = new Map<string, RegisteredSurfaceAuthoringView>();

  for (const binding of bindings) {
    if (viewsByVariantId.has(binding.variantId)) {
      throw new Error(`Surface variant "${binding.variantId}" is already bound for authoring.`);
    }
    if (!registry.get(binding.variantId)) {
      throw new Error(`Surface authoring variant "${binding.variantId}" is not registered.`);
    }
    viewsByVariantId.set(binding.variantId, normalizeSurfaceAuthoringView(binding));
  }

  for (const definition of registry.definitions) {
    if (!viewsByVariantId.has(definition.id)) {
      throw new Error(`Surface variant "${definition.id}" has no authoring view binding.`);
    }
  }

  return Object.freeze({
    get: (variantId: string) => viewsByVariantId.get(variantId),
  });
}

export function createSurfaceAuthoringChromeResolver(
  views: SurfaceAuthoringViewMap,
): SurfaceAuthoringChromeResolver {
  return Object.freeze({
    resolve: (variantId: string) => {
      const view = views.get(variantId);
      if (!view) return undefined;
      return Object.freeze({
        ...(view.quickMenu ? { quickMenu: view.quickMenu } : {}),
        ...(view.settingsSheet ? { settingsSheet: view.settingsSheet } : {}),
      });
    },
  });
}

export function getSurfaceVariantFromAttrs(attrs: Record<string, unknown>): string | null {
  const variant = attrs["variant"];
  return typeof variant === "string" && variant.length > 0 ? variant : null;
}

function normalizeSurfaceAuthoringView(
  binding: SurfaceAuthoringViewBinding,
): RegisteredSurfaceAuthoringView {
  const quickMenu = deriveQuickMenuDefinition(binding.configuration);
  const settingsSheet = deriveSettingsSheetDefinition(binding.configuration);
  return Object.freeze({
    variantId: binding.variantId,
    component: binding.component,
    nodeType: "surface",
    ...(quickMenu
      ? {
          quickMenu: Object.freeze({
            ...quickMenu,
            controls: Object.freeze(
              quickMenu.controls.map((control) =>
                Object.freeze({
                  ...control,
                  ...(control.visibleWhen
                    ? { visibleWhen: snapshotVisibility(control.visibleWhen) }
                    : {}),
                  ...(control.kind === "select" && control.options
                    ? {
                        options: Object.freeze(
                          control.options.map((option) => Object.freeze({ ...option })),
                        ),
                      }
                    : {}),
                }),
              ),
            ),
          }),
        }
      : {}),
    ...(settingsSheet
      ? {
          settingsSheet: Object.freeze({
            nodeType: "surface" as const,
            ...settingsSheet,
            ...(settingsSheet.defaultOpenSections
              ? { defaultOpenSections: Object.freeze([...settingsSheet.defaultOpenSections]) }
              : {}),
            sections: Object.freeze(
              settingsSheet.sections.map((section) =>
                Object.freeze({
                  ...section,
                  items: Object.freeze(section.items.map(snapshotSettingsItem)),
                }),
              ),
            ),
          }),
        }
      : {}),
  });
}

function snapshotSettingsItem(item: SettingsFormItemDescriptor): SettingsFormItemDescriptor {
  if (item.kind === "directChildCollection") {
    return Object.freeze({
      ...item,
      initialValue: snapshotConfigurationValue(item.initialValue),
      fields: Object.freeze(item.fields.map(snapshotSettingsField)),
    });
  }
  return snapshotSettingsField(item);
}

function snapshotSettingsField(field: SettingsSheetFieldDescriptor): SettingsSheetFieldDescriptor {
  const visibility = field.visibleWhen
    ? { visibleWhen: snapshotVisibility(field.visibleWhen) }
    : {};
  switch (field.kind) {
    case "select":
    case "multiSelect":
      return Object.freeze({
        ...field,
        ...visibility,
        ...(field.options
          ? {
              options: Object.freeze(
                field.options.map((option) =>
                  Object.freeze({
                    ...option,
                    ...(option.swatches ? { swatches: Object.freeze([...option.swatches]) } : {}),
                  }),
                ),
              ),
            }
          : {}),
        ...(field.optionsSource
          ? {
              optionsSource: Object.freeze({
                ...field.optionsSource,
                ...(field.optionsSource.columnTypes
                  ? { columnTypes: Object.freeze([...field.optionsSource.columnTypes]) }
                  : {}),
              }),
            }
          : {}),
      });
    case "color":
      return Object.freeze({
        ...field,
        ...visibility,
        palette: Object.freeze(field.palette.map((option) => Object.freeze({ ...option }))),
      });
    case "boolean":
    case "dataGrid":
    case "image":
    case "number":
    case "richText":
    case "text":
    case "textarea":
      return Object.freeze({ ...field, ...visibility });
  }
}

function snapshotVisibility(visibility: SettingsSheetVisibleWhen): SettingsSheetVisibleWhen {
  return Object.freeze({
    ...visibility,
    ...("equals" in visibility ? { equals: snapshotConfigurationValue(visibility.equals) } : {}),
    ...(visibility.oneOf
      ? { oneOf: Object.freeze(visibility.oneOf.map(snapshotConfigurationValue)) }
      : {}),
  });
}

function snapshotConfigurationValue(value: unknown): unknown {
  if (Array.isArray(value)) return Object.freeze(value.map(snapshotConfigurationValue));
  if (value === null || typeof value !== "object") return value;
  if (Object.getPrototypeOf(value) !== Object.prototype || "$$typeof" in value) return value;
  return Object.freeze(
    Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, snapshotConfigurationValue(nested)]),
    ),
  );
}
