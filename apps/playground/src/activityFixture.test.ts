import { describe, expect, it } from "vite-plus/test";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { projectCourseStructure } from "@scaffold/core/format";

import {
  ACTIVITY_FIXTURE_ARTIFACT_ID,
  ACTIVITY_FIXTURE_IDS,
  ACTIVITY_FIXTURE_SURFACE_VARIANT,
  createActivityFixtureArtifact,
  createActivityFixtureContent,
} from "./activityFixture";

describe("two-block activity playground fixture", () => {
  it("builds one fluid page-activity Surface with ordered Flashcards and MCQ blocks", () => {
    const content = createActivityFixtureContent();
    const courseDocument = content.content?.[0];
    const surface = courseDocument?.content?.[0];

    expect(EmbeddedNodeIdSchema.safeParse(courseDocument?.attrs?.["id"]).success).toBe(true);
    expect(courseDocument?.attrs).toMatchObject({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
    });
    expect(surface?.attrs).toMatchObject({
      id: ACTIVITY_FIXTURE_IDS.surface,
      variant: ACTIVITY_FIXTURE_SURFACE_VARIANT,
    });
    expect(surface?.content?.map((block) => block.type)).toEqual(["flashcard", "mcq"]);
    expect(surface?.content?.map((block) => block.attrs?.["id"])).toEqual([
      ACTIVITY_FIXTURE_IDS.flashcard,
      ACTIVITY_FIXTURE_IDS.mcq,
    ]);

    const structure = projectCourseStructure(content);
    expect(structure).toMatchObject({
      kind: "page",
      mode: "page",
      surfaceIds: [ACTIVITY_FIXTURE_IDS.surface],
    });
  });

  it("produces an artifact with valid unique EmbeddedNodeIds across all nested nodes", () => {
    const artifact = createActivityFixtureArtifact();
    expect(artifact).toMatchObject({
      id: ACTIVITY_FIXTURE_ARTIFACT_ID,
      title: "Activity fixture",
      mode: "page",
    });

    const ids: string[] = [];
    const stack = [artifact.content];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (node.type !== "doc" && node.type !== "text") {
        const id = EmbeddedNodeIdSchema.parse(node.attrs?.["id"]);
        ids.push(id);
      }
      for (const child of node.content ?? []) stack.push(child);
    }

    expect(ids.length).toBeGreaterThan(10);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
