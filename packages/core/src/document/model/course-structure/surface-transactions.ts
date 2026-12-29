import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { cloneJsonWithNewStableIds } from "@/document/model/identity/clone-with-new-ids";
import type { ContentIdentityRewriteLookup } from "@/document/model/identity/clone-with-new-ids";

import {
  childIndexById,
  courseSurfaceIndexById,
  isCourseSurfaceRoot,
  resolveSurfaceDestination,
  type CandidateMutation,
  type CommandBuildContext,
} from "./transaction-helpers";
import type { CourseStructureCommand, SurfaceDestination, SurfaceId } from "./types";

type SurfaceCommand = Extract<CourseStructureCommand, { type: `surface.${string}` }>;
type NonDuplicateSurfaceCommand = Exclude<SurfaceCommand, { type: "surface.duplicate" }>;

export function buildSurfaceCandidate(
  command: NonDuplicateSurfaceCommand,
  context: CommandBuildContext,
): CandidateMutation | null {
  switch (command.type) {
    case "surface.insert":
      return insertSurface(command.surface, command.destination, context.children);
    case "surface.delete":
      return deleteSurface(command.surfaceId, context);
    case "surface.move":
      return moveSurface(command.surfaceId, command.destination, context);
  }
}

export function buildSurfaceDuplicateCandidate(
  command: Extract<SurfaceCommand, { type: "surface.duplicate" }>,
  context: CommandBuildContext,
  identityRewrites: ContentIdentityRewriteLookup,
): CandidateMutation | null {
  return duplicateSurface(command.surfaceId, context, identityRewrites);
}

function insertSurface(
  surface: ProseMirrorNode,
  destination: SurfaceDestination,
  children: readonly ProseMirrorNode[],
): CandidateMutation | null {
  if (surface.type.name !== "surface") return null;
  const destinationIndex = resolveSurfaceDestination(children, destination);
  if (destinationIndex < 0) return null;
  return {
    children: [
      ...children.slice(0, destinationIndex),
      surface,
      ...children.slice(destinationIndex),
    ],
  };
}

function duplicateSurface(
  surfaceId: SurfaceId,
  { children, createId, schema }: CommandBuildContext,
  identityRewrites: ContentIdentityRewriteLookup,
): CandidateMutation | null {
  const sourceIndex = childIndexById(children, "surface", surfaceId);
  if (sourceIndex < 0) return null;
  const source = children[sourceIndex];
  if (!source) throw new Error("The Surface duplication source is missing.");
  const json = cloneJsonWithNewStableIds(source.toJSON(), {
    identityRewrites,
    createId,
  });
  const clone = schema.nodeFromJSON(json);
  return {
    children: [...children.slice(0, sourceIndex + 1), clone, ...children.slice(sourceIndex + 1)],
  };
}

function deleteSurface(
  surfaceId: SurfaceId,
  { children }: CommandBuildContext,
): CandidateMutation | null {
  const sourceIndex = courseSurfaceIndexById(children, surfaceId);
  if (sourceIndex < 0) return null;
  const surfaceIds = children.flatMap((node) => {
    if (!isCourseSurfaceRoot(node)) return [];
    return [EmbeddedNodeIdSchema.parse(node.attrs["id"])];
  });
  const surfaceIndex = surfaceIds.indexOf(surfaceId);
  const selectionSurfaceId = surfaceIds[surfaceIndex + 1] ?? surfaceIds[surfaceIndex - 1];
  const next = [...children];
  next.splice(sourceIndex, 1);
  return { children: next, ...(selectionSurfaceId ? { selectionSurfaceId } : {}) };
}

function moveSurface(
  surfaceId: SurfaceId,
  destination: SurfaceDestination,
  { children }: CommandBuildContext,
): CandidateMutation | null {
  const sourceIndex = courseSurfaceIndexById(children, surfaceId);
  if (sourceIndex < 0) return null;
  const destinationSurfaceId =
    "beforeSurfaceId" in destination
      ? destination.beforeSurfaceId
      : "afterSurfaceId" in destination
        ? destination.afterSurfaceId
        : null;
  if (destinationSurfaceId === surfaceId) return null;

  const next = [...children];
  const source = next[sourceIndex];
  if (!source) return null;
  next.splice(sourceIndex, 1);
  const destinationIndex = resolveSurfaceDestination(next, destination);
  if (destinationIndex < 0) return null;
  next.splice(destinationIndex, 0, source);
  return { children: next };
}
