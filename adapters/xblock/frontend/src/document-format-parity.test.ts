// @vitest-environment node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  CourseDocumentAttrsSchema,
  PresentationConfigurationV1Schema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
} from "@scaffold/contracts";
import {
  createScaffoldDocumentContent,
  readCourseDocumentAttrs,
  readCourseDocumentFormatVersion,
  ScaffoldDocumentContentSchema,
} from "@scaffold/core/format";

describe("XBlock v5 document format parity", () => {
  it("matches Contracts SCAFFOLD_DOCUMENT_FORMAT_VERSION with strict alpha rejection", async () => {
    const courseRequirement = await readFile(
      resolve(process.cwd(), "scaffold_xblock/validation/course_requirement.py"),
      "utf8",
    );
    const scaffoldPy = await readFile(
      resolve(process.cwd(), "scaffold_xblock/scaffold.py"),
      "utf8",
    );

    const versionMatch = courseRequirement.match(/^SCAFFOLD_DOCUMENT_FORMAT_VERSION = (\d+)$/m);
    expect(versionMatch?.[1]).toBe(String(SCAFFOLD_DOCUMENT_FORMAT_VERSION));
    expect(courseRequirement).toContain("if version != SCAFFOLD_DOCUMENT_FORMAT_VERSION:");
    expect(courseRequirement).not.toMatch(
      /if version < SCAFFOLD_DOCUMENT_FORMAT_VERSION:\s*return \{"status": "supported"/,
    );
    expect(scaffoldPy).toContain('"schemaVersion": SCAFFOLD_DOCUMENT_FORMAT_VERSION');
    expect(scaffoldPy).not.toMatch(/"schemaVersion":\s*4\b/);
  });

  it("constructs a valid Contracts v5 Layer-bearing slideshow document with presentation tracks", () => {
    const base = createScaffoldDocumentContent({
      mode: "slideshow",
      initialCourseSectionTitle: "Layers section",
      surfaceId: "v5surface001",
    });
    const baseAttrs = base.content?.[0]?.attrs;
    expect(baseAttrs).toBeDefined();

    const presentation = PresentationConfigurationV1Schema.parse({
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId: "v5surface001",
          durationMs: 6000,
          narration: {
            source: { mode: "managed", mediaId: "v5-narration-audio.mp3" },
          },
          layerTracks: [
            {
              ownerId: "v5regionpr01",
              initialLayerId: "v5layeract01",
              switches: [{ id: "v5switch0001", atMs: 3000, layerId: "v5layerhid01" }],
            },
          ],
          actions: [],
        },
      ],
    });

    const parsedAttrs = CourseDocumentAttrsSchema.parse({
      ...baseAttrs,
      schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
      presentation,
    });
    const doc = ScaffoldDocumentContentSchema.parse({
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: { id: "v5course0001", ...parsedAttrs },
          content: base.content?.[0]?.content ?? [],
        },
      ],
    });

    expect(readCourseDocumentFormatVersion(doc)).toBe(SCAFFOLD_DOCUMENT_FORMAT_VERSION);
    expect(readCourseDocumentAttrs(doc)?.presentation?.surfaces[0]?.layerTracks).toHaveLength(1);
  });
});
