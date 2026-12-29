import { Extension } from "@tiptap/core";
import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import type { CourseStructureCommand } from "@/document/model/course-structure";
import { prepareCourseStructureCommand } from "@/document/model/course-structure/transactions";
import { prepareExplicitLayerStructuralAuthorization } from "@/document/model/layers/layer-editing-policy";

export function createCourseStructureCommandsExtension({
  createId = createEmbeddedNodeId,
}: {
  /** @internal Deterministic identity source for command-interface tests. */
  readonly createId?: () => string;
} = {}) {
  return Extension.create({
    name: "courseStructureCommands",

    addCommands() {
      return {
        applyCourseStructureCommand:
          (command: CourseStructureCommand) =>
          ({ editor, tr, dispatch }) => {
            if (!editor.isEditable) {
              if (dispatch !== undefined) tr.setMeta("preventDispatch", true);
              return false;
            }
            const identityRewrites =
              command.type === "course-section.duplicate" || command.type === "surface.duplicate"
                ? getScaffoldCapabilitiesForEditor(editor).contentIdentity.rewrites
                : undefined;
            const prepared = prepareCourseStructureCommand({
              ...(identityRewrites ? { identityRewrites } : {}),
              tr,
              command,
              createId,
            });
            if (!prepared) {
              if (dispatch !== undefined) tr.setMeta("preventDispatch", true);
              return false;
            }

            const fromStep = tr.steps.length;
            const authorize = prepareExplicitLayerStructuralAuthorization(tr, {
              fromStep,
              toStep: fromStep + prepared.steps.length,
              rootIds: structuralRootIds(command, prepared),
              prepared,
            });
            const selection = prepared.selectionSet ? prepared.selection.getBookmark() : undefined;

            for (const step of prepared.steps) tr.step(step);
            if (selection) tr.setSelection(selection.resolve(tr.doc));
            authorize();
            return true;
          },
      };
    },
  });
}

function structuralRootIds(command: CourseStructureCommand, tr: Transaction): EmbeddedNodeId[] {
  const rootIds = new Set<EmbeddedNodeId>();
  switch (command.type) {
    case "course-section.create":
      break;
    case "course-section.rename":
    case "course-section.delete":
    case "course-section.duplicate":
      rootIds.add(structuralId(command.courseSectionId));
      break;
    case "surface.insert": {
      const id = command.surface.attrs["id"];
      if (typeof id !== "string" || id.length === 0) {
        throw new Error("Inserted Surface has no stable identity.");
      }
      rootIds.add(structuralId(id));
      break;
    }
    case "surface.duplicate":
    case "surface.delete":
    case "surface.move":
      rootIds.add(structuralId(command.surfaceId));
      break;
  }
  for (const id of changedDirectCourseChildIds(tr.before, tr.doc)) rootIds.add(id);
  if (!sameCourseDocumentAttrs(tr.before, tr.doc)) {
    const courseDocumentId = tr.doc.firstChild?.attrs["id"] ?? tr.before.firstChild?.attrs["id"];
    if (typeof courseDocumentId !== "string" || courseDocumentId.length === 0) {
      throw new Error("Course Document structural operation requires a stable identity.");
    }
    rootIds.add(structuralId(courseDocumentId));
  }
  return [...rootIds];
}

function structuralId(value: string): EmbeddedNodeId {
  if (value.length === 0) throw new Error("Structural operation identity cannot be empty.");
  return EmbeddedNodeIdSchema.parse(value);
}

function changedDirectCourseChildIds(
  before: ProseMirrorNode,
  after: ProseMirrorNode,
): readonly EmbeddedNodeId[] {
  const beforeChildren = directCourseChildrenById(before);
  const afterChildren = directCourseChildrenById(after);
  const changed = new Set<EmbeddedNodeId>();
  for (const [id, node] of beforeChildren) {
    const next = afterChildren.get(id);
    if (!next || !next.eq(node)) changed.add(id);
  }
  for (const [id, node] of afterChildren) {
    const previous = beforeChildren.get(id);
    if (!previous || !previous.eq(node)) changed.add(id);
  }
  return [...changed];
}

function directCourseChildrenById(doc: ProseMirrorNode): Map<EmbeddedNodeId, ProseMirrorNode> {
  const children = new Map<EmbeddedNodeId, ProseMirrorNode>();
  doc.firstChild?.forEach((node) => {
    const id = node.attrs["id"];
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`Course Structure child "${node.type.name}" has no stable identity.`);
    }
    const stableId = structuralId(id);
    if (children.has(stableId)) {
      throw new Error(`Duplicate Course Structure identity "${id}".`);
    }
    children.set(stableId, node);
  });
  return children;
}

function sameCourseDocumentAttrs(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  return JSON.stringify(before.firstChild?.attrs) === JSON.stringify(after.firstChild?.attrs);
}
