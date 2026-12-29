import { DragDropPayloadSchema, type EmbeddedDataId } from "@scaffold/contracts";

import type { ContentIdentityRewrite } from "@/document/model/identity/clone-with-new-ids";

export const rewriteDragDropCopiedContent: ContentIdentityRewrite = ({ content, generators }) => {
  if (content.type !== "drag_drop" && content.type !== "surface_drag_drop_question") {
    throw new Error("Expected a Drag and Drop content identity owner.");
  }
  const attrs = record(content.attrs);
  const children = Array.isArray(content.content) ? content.content : [];
  const canvasIndexes = children.flatMap((child, index) =>
    child.type === "drag_drop_canvas" ? [index] : [],
  );
  const [canvasIndex] = canvasIndexes;
  const canvas = canvasIndex === undefined ? undefined : children[canvasIndex];
  if (!attrs || canvasIndexes.length !== 1 || !canvas) {
    throw new Error("Malformed Drag and Drop private identity graph.");
  }
  const canvasAttrs = record(canvas.attrs);
  if (!canvasAttrs) throw new Error("Malformed Drag and Drop private identity graph.");

  const payload = DragDropPayloadSchema.parse({
    canvas: canvasAttrs["data"],
    assessment: attrs["assessment"],
  });
  const markerIdChanges = new Map<string, EmbeddedDataId>();
  const generatedIds = new Set<EmbeddedDataId>();
  const markers = payload.canvas.markers.map((marker) => {
    const nextId = generators.createDataId();
    if (generatedIds.has(nextId)) {
      throw new Error(`Duplicate generated Drag and Drop marker identity "${nextId}".`);
    }
    generatedIds.add(nextId);
    markerIdChanges.set(marker.id, nextId);
    return { ...marker, id: nextId };
  });
  const mappedId = (oldId: string) => {
    const nextId = markerIdChanges.get(oldId);
    if (!nextId) throw new Error(`Missing copied Drag and Drop marker identity "${oldId}".`);
    return nextId;
  };

  return {
    ...content,
    attrs: {
      ...attrs,
      assessment: {
        ...payload.assessment,
        correctPlacements: payload.assessment.correctPlacements.map((placement) => ({
          ...placement,
          markerId: mappedId(placement.markerId),
        })),
        feedbackByMarkerId: Object.fromEntries(
          Object.entries(payload.assessment.feedbackByMarkerId).map(([markerId, feedback]) => [
            mappedId(markerId),
            feedback,
          ]),
        ),
      },
    },
    content: children.map((child, index) =>
      index === canvasIndex
        ? {
            ...canvas,
            attrs: {
              ...canvasAttrs,
              data: { ...payload.canvas, markers },
            },
          }
        : child,
    ),
  };
};

function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
