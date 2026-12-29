import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import {
  createEmbeddedNodeId,
  createScaffoldApplication,
  type ScaffoldApplication,
} from "@scaffold/core/extensions";
import { createScaffoldDocumentContent } from "@scaffold/core/format";
import type { JSONContent } from "@tiptap/core";

/**
 * RIZ-625 A1 playground fixture: one fluid `page-activity` Surface holding an
 * ordered two-block group (Flashcards followed by Multiple choice) created from
 * the mounted in-document catalogue. Seeded under ACTIVITY_FIXTURE_ARTIFACT_ID
 * for `?fixture=activity`.
 */
export const ACTIVITY_FIXTURE_ARTIFACT_ID = "scaffold-activity-fixture";
export const ACTIVITY_FIXTURE_SURFACE_VARIANT = "page-activity";
export const ACTIVITY_FIXTURE_BLOCK_ACTION_IDS = Object.freeze(["flashcard", "mcq"] as const);

export const ACTIVITY_FIXTURE_IDS = Object.freeze({
  surface: EmbeddedNodeIdSchema.parse("actvsurf0001"),
  flashcard: EmbeddedNodeIdSchema.parse("actvflsh0001"),
  mcq: EmbeddedNodeIdSchema.parse("actvmcqb0001"),
});

export interface ActivityFixtureArtifact {
  readonly id: string;
  readonly title: string;
  readonly mode: "page";
  readonly content: JSONContent;
}

export function createActivityFixtureContent(
  application: ScaffoldApplication = createScaffoldApplication(),
): JSONContent {
  const catalog = application.authoring.catalogues.inDocument;
  const blocks = ACTIVITY_FIXTURE_BLOCK_ACTION_IDS.map((actionId, index) => {
    const action = catalog.getById(actionId);
    if (!action) {
      throw new Error(`Activity fixture requires mounted catalogue action "${actionId}".`);
    }
    const content = action.content();
    if (!isNodeJson(content) || content.type !== action.nodeType) {
      throw new Error(`Activity fixture action "${actionId}" must produce a single JSON node.`);
    }
    const block = structuredClone(content);
    const stableId = index === 0 ? ACTIVITY_FIXTURE_IDS.flashcard : ACTIVITY_FIXTURE_IDS.mcq;
    block.attrs = { ...block.attrs, id: stableId };
    return block;
  });

  const document = createScaffoldDocumentContent({
    mode: "page",
    surfaceSize: "fluid",
    overflowMode: "grow",
    surfaceId: ACTIVITY_FIXTURE_IDS.surface,
  });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface || surface.type !== "surface") {
    throw new Error("Expected a page Surface in the Activity fixture.");
  }

  surface.attrs = {
    ...surface.attrs,
    id: ACTIVITY_FIXTURE_IDS.surface,
    variant: ACTIVITY_FIXTURE_SURFACE_VARIANT,
  };
  surface.content = blocks;
  assignMissingNodeIds(document);

  ScaffoldDocumentContentSchema.parse(document);
  return document;
}

export function createActivityFixtureArtifact(
  application: ScaffoldApplication = createScaffoldApplication(),
): ActivityFixtureArtifact {
  return {
    id: ACTIVITY_FIXTURE_ARTIFACT_ID,
    title: "Activity fixture",
    mode: "page",
    content: createActivityFixtureContent(application),
  };
}

function assignMissingNodeIds(root: JSONContent): void {
  const stack = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.type !== "doc" && node.type !== "text") {
      const existingId = node.attrs?.["id"];
      if (!EmbeddedNodeIdSchema.safeParse(existingId).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeJson(value: unknown): value is JSONContent {
  if (!isRecord(value) || typeof value["type"] !== "string") return false;
  const { attrs, content, marks, text } = value;
  return (
    (attrs === undefined || isRecord(attrs)) &&
    (text === undefined || typeof text === "string") &&
    (content === undefined || (Array.isArray(content) && content.every(isNodeJson))) &&
    (marks === undefined ||
      (Array.isArray(marks) &&
        marks.every(
          (mark: unknown) =>
            isRecord(mark) &&
            typeof mark["type"] === "string" &&
            (mark["attrs"] === undefined || isRecord(mark["attrs"])),
        )))
  );
}
