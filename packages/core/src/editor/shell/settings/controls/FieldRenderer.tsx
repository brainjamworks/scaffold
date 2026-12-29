import { lazy, Suspense } from "react";
import { useFormContext, useWatch, type FieldErrors, type FieldValues } from "react-hook-form";

import type { SettingsSheetFieldDescriptor } from "@/editor/configuration/settings-sheet";

import { BooleanField } from "./fields/BooleanField";
import { ColorField } from "./fields/ColorField";
import { ImageField } from "./fields/ImageField";
import { MultiSelectField } from "./fields/MultiSelectField";
import { NumberField } from "./fields/NumberField";
import { RichTextField } from "./fields/RichTextField";
import { SelectField } from "./fields/SelectField";
import { TextField } from "./fields/TextField";
import { TextareaField } from "./fields/TextareaField";
import { SettingsFieldIdScope, SettingsFieldStatus } from "./fields/shared";
import type { SettingsFieldDocumentTarget } from "./fields/types";
import { isSettingsRecord } from "./is-settings-record";

const LazyDataGridField = lazy(() =>
  import("./fields/DataGridField").then(({ DataGridField }) => ({ default: DataGridField })),
);

export interface FieldRendererProps {
  descriptor: SettingsSheetFieldDescriptor;
  documentRevision?: unknown;
  documentTarget?: SettingsFieldDocumentTarget;
  idPrefix?: string;
}

export function FieldRenderer({
  descriptor,
  documentRevision,
  documentTarget,
  idPrefix,
}: FieldRendererProps) {
  const form = useFormContext<FieldValues>();
  const visibleWhenValue = useWatch({
    control: form.control,
    name: descriptor.visibleWhen?.name ?? descriptor.name,
  });

  if (descriptor.visibleWhen) {
    const { equals, oneOf } = descriptor.visibleWhen;
    const matchesEquals = equals === undefined || visibleWhenValue === equals;
    const matchesOneOf = oneOf === undefined || oneOf.includes(visibleWhenValue);
    if (!matchesEquals || !matchesOneOf) return null;
  }

  const error = getFieldErrorMessage(form.formState.errors, descriptor.name);

  return (
    <SettingsFieldIdScope {...(idPrefix ? { idPrefix } : {})}>
      {descriptor.status && descriptor.kind !== "color" ? (
        <div className="sc-settings-field-with-status">
          <SettingsFieldControl
            descriptor={descriptor}
            documentRevision={documentRevision}
            documentTarget={documentTarget}
            error={error}
          />
          <SettingsFieldStatus name={descriptor.name} status={descriptor.status} />
        </div>
      ) : (
        <SettingsFieldControl
          descriptor={descriptor}
          documentRevision={documentRevision}
          documentTarget={documentTarget}
          error={error}
        />
      )}
    </SettingsFieldIdScope>
  );
}

interface SettingsFieldControlProps {
  descriptor: SettingsSheetFieldDescriptor;
  documentRevision: unknown;
  documentTarget: SettingsFieldDocumentTarget | undefined;
  error: string | undefined;
}

function SettingsFieldControl({
  descriptor,
  documentRevision,
  documentTarget,
  error,
}: SettingsFieldControlProps) {
  switch (descriptor.kind) {
    case "text":
      return <TextField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "textarea":
      return <TextareaField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "number":
      return <NumberField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "boolean":
      return <BooleanField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "select":
      return <SelectField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "multiSelect":
      return <MultiSelectField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "dataGrid":
      return (
        <Suspense fallback={<div role="status">Loading table editor...</div>}>
          <LazyDataGridField descriptor={descriptor} {...(error ? { error } : {})} />
        </Suspense>
      );
    case "color":
      return <ColorField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "image":
      return <ImageField descriptor={descriptor} {...(error ? { error } : {})} />;
    case "richText":
      return documentTarget ? (
        <RichTextField
          descriptor={descriptor}
          documentRevision={documentRevision}
          documentTarget={documentTarget}
          {...(error ? { error } : {})}
        />
      ) : null;
  }
}

function getFieldErrorMessage(errors: FieldErrors<FieldValues>, name: string): string | undefined {
  const segments = name.split(".");
  let current: unknown = errors;

  for (const segment of segments) {
    if (!isSettingsRecord(current) && !Array.isArray(current)) return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      current =
        Number.isSafeInteger(index) && String(index) === segment ? current[index] : undefined;
    } else {
      current = current[segment];
    }
  }

  if (!isSettingsRecord(current)) return undefined;
  const message = current["message"];
  return typeof message === "string" && message.length > 0 ? message : undefined;
}
