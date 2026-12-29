import { Result } from "better-result";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";

import type { EmbeddedNodeId } from "@scaffold/contracts";
import type { DocumentTreeItem } from "@/document/model/document-tree";
import { Button } from "@/ui/components/Button/Button";
import { Field, FieldError, Label } from "@/ui/components/Input/Input";
import { Select } from "@/ui/components/Select/Select";
import { AppDialog } from "@/ui/components/app/AppDialog/AppDialog";

import { deriveCourseOutlineSurfaceDropTargets } from "../course-outline-surface-drop-targets";
import { courseOutlineStructureIssueMessage } from "../course-outline-structure-messages";
import type {
  CourseOutlineStructureAuthoringPort,
  CourseOutlineStructureResult,
} from "../course-outline-structure-authoring";

function readDestinations(
  roots: readonly DocumentTreeItem[],
  source: DocumentTreeItem,
  port: CourseOutlineStructureAuthoringPort,
) {
  const sections = new Map(roots.map((root) => [root.id, root]));
  const surfaces = new Map(
    roots.flatMap((root) =>
      (root.kind === "course-section" ? root.children : [root])
        .filter((item) => item.kind === "surface")
        .map(
          (item) =>
            [item.id, { item, section: root.kind === "course-section" ? root : null }] as const,
        ),
    ),
  );
  const options = deriveCourseOutlineSurfaceDropTargets(roots, source.id).flatMap(
    ({ destination, targetSurfaceId, targetSectionId }) => {
      if (!port.canMoveSurface(source.id, destination)) return [];
      const target = targetSurfaceId ? surfaces.get(targetSurfaceId) : undefined;
      const section = targetSectionId ? sections.get(targetSectionId) : target?.section;
      const label = target
        ? `${"beforeSurfaceId" in destination ? "Before" : "After"} ${target.item.label} (${section?.label ?? "Unsectioned"})`
        : `Into ${section?.label ?? ""}`;
      return [{ value: JSON.stringify(destination), label, destination, sectionId: section?.id }];
    },
  );
  const scope = JSON.stringify(
    roots.map((root) => [
      root.id,
      root.label,
      root.kind === "course-section"
        ? root.children
            .filter((item) => item.kind === "surface")
            .map((item) => [item.id, item.label])
        : [],
    ]),
  );
  const labelCounts = new Map<string, number>();
  for (const { label } of options) {
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  const labelOccurrences = new Map<string, number>();
  return {
    options: options.map((option) => {
      if (labelCounts.get(option.label) === 1) return option;
      const occurrence = (labelOccurrences.get(option.label) ?? 0) + 1;
      labelOccurrences.set(option.label, occurrence);
      return { ...option, label: `${option.label} (${occurrence})` };
    }),
    scope,
  };
}

export function MoveSurfaceDialog({
  source,
  getRoots,
  port,
  onCancel,
  onReturnFocus,
  onResult,
}: {
  readonly source: DocumentTreeItem;
  readonly getRoots: () => readonly DocumentTreeItem[];
  readonly port: CourseOutlineStructureAuthoringPort;
  readonly onCancel: () => void;
  readonly onReturnFocus: () => void;
  readonly onResult: (result: CourseOutlineStructureResult, sectionId?: EmbeddedNodeId) => void;
}) {
  const [picker, setPicker] = useState(() => readDestinations(getRoots(), source, port));
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const destinationId = useId();
  const errorId = useId();
  const destinationControl = useRef<HTMLButtonElement>(null);
  const cancelControl = useRef<HTMLButtonElement>(null);
  const selected = picker.options.find((option) => option.value === value);

  useLayoutEffect(() => {
    if (!error) return;
    const control = picker.options.length ? destinationControl.current : cancelControl.current;
    control?.focus();
  }, [error, picker.options.length]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    const current = readDestinations(getRoots(), source, port);
    const result: CourseOutlineStructureResult =
      picker.scope === current.scope && current.options.some((option) => option.value === value)
        ? port.moveSurface({ surfaceId: source.id, destination: selected.destination })
        : Result.err({ code: "course_structure_operation_unavailable", operation: "move-surface" });
    if (result.isOk()) {
      onResult(result, selected.sectionId);
      return;
    }
    setError(courseOutlineStructureIssueMessage(result.error));
    setValue("");
    setPicker(readDestinations(getRoots(), source, port));
    onResult(result);
  };

  return (
    <AppDialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <AppDialog.Content
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus();
        }}
      >
        <AppDialog.Header>
          <AppDialog.Title>Move Surface</AppDialog.Title>
          <AppDialog.Description>Choose where to move {source.label}.</AppDialog.Description>
        </AppDialog.Header>
        <form className="sc-document-outline-dialog-form" onSubmit={submit}>
          <AppDialog.Body>
            <Field>
              <Label htmlFor={destinationId}>Destination</Label>
              <Select
                id={destinationId}
                triggerProps={{ ref: destinationControl }}
                value={value}
                onChange={(next) => {
                  setValue(next);
                  setError("");
                }}
                options={picker.options}
                placeholder={
                  picker.options.length ? "Choose a destination" : "No destinations available"
                }
                disabled={picker.options.length === 0}
                invalid={Boolean(error)}
                {...(error ? { "aria-describedby": errorId } : {})}
              />
              {error ? <FieldError id={errorId}>{error}</FieldError> : null}
            </Field>
          </AppDialog.Body>
          <AppDialog.Actions>
            <Button
              ref={cancelControl}
              type="button"
              size="lg"
              variant="secondary"
              onClick={onCancel}
            >
              Cancel
            </Button>
            <Button type="submit" size="lg" disabled={!selected}>
              Move Surface
            </Button>
          </AppDialog.Actions>
        </form>
      </AppDialog.Content>
    </AppDialog.Root>
  );
}
