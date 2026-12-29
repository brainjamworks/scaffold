import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import * as runtime from "@scaffold/core/runtime";
// @ts-expect-error The runtime entrypoint does not expose authoring composition.
import type { ScaffoldAuthoringComposition } from "@scaffold/core/runtime";
// @ts-expect-error Runtime never exposes authoring compatibility presentation.
import type { UnavailableContentNodeView } from "@scaffold/core/runtime";
// @ts-expect-error Runtime does not expose its internal prepared document token.
import type { PreparedRuntimeDocument } from "@scaffold/core/runtime";
// @ts-expect-error Runtime does not expose its internal prepared renderer.
import { PreparedCourseDocumentRuntimeRenderer } from "@scaffold/core/runtime";
// @ts-expect-error Product-access types were removed in RIZ-675.
import type { ScaffoldProductAccess } from "@scaffold/core/runtime";
import type {
  ContentRuntimeHostProps,
  ScaffoldLearnerAppProps,
  ScaffoldRuntimeComposition,
  ScaffoldRuntimePorts,
  ScaffoldServicesProviderProps,
  LearningEventRuntimeProviderProps,
  SlideshowPlayerSizing,
} from "@scaffold/core/runtime";

type RuntimeTypeSurface = {
  runtimeLaneViolation: ScaffoldAuthoringComposition;
  compatibilityPresentationViolation: UnavailableContentNodeView;
  preparedDocumentViolation: PreparedRuntimeDocument;
  preparedRendererViolation: typeof PreparedCourseDocumentRuntimeRenderer;
  productAccessViolation: ScaffoldProductAccess;
  composition: ScaffoldRuntimeComposition;
  contentRuntimeHostProps: ContentRuntimeHostProps;
  learnerAppProps: ScaffoldLearnerAppProps;
  runtimePorts: ScaffoldRuntimePorts;
  servicesProviderProps: ScaffoldServicesProviderProps;
  slideshowPlayerSizing: SlideshowPlayerSizing;
  learningEventRuntimeProviderProps: LearningEventRuntimeProviderProps;
};

describe("@scaffold/core/runtime", () => {
  it("publishes the exact runtime value surface", () => {
    expect(Object.keys(runtime).sort()).toEqual([
      "ContentRuntimeHost",
      "CourseThemePortalBoundary",
      "CourseThemeProvider",
      "LearningEventRuntimeProvider",
      "ScaffoldLearnerApp",
      "ScaffoldServicesProvider",
      "createCoreScaffoldRuntimeComposition",
      "createCreativeSceneScaffoldRuntimeComposition",
      "useAssessmentPort",
      "useCourseTheme",
      "useLearnerActivityPort",
      "useLearningEventPort",
      "useMediaPort",
    ]);
    expect(Object.values(runtime).every((value) => value !== undefined)).toBe(true);
  });

  it("publishes the runtime host, port, and sizing types", () => {
    expectTypeOf<RuntimeTypeSurface>().toBeObject();
    expectTypeOf<
      {} extends Pick<ScaffoldLearnerAppProps, "composition"> ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      {} extends Pick<ContentRuntimeHostProps, "composition"> ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "productAccess" extends keyof ScaffoldLearnerAppProps ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "productAccess" extends keyof ContentRuntimeHostProps ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "surfaceExitPolicy" extends keyof ScaffoldLearnerAppProps ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "surfaceExitPolicy" extends keyof ContentRuntimeHostProps ? true : false
    >().toEqualTypeOf<false>();
  });

  it("keeps built learner runtime bundle graph free of authoring modules and Creative Scene authoring chrome", () => {
    const distRoot = resolve(import.meta.dirname, "../../dist");
    const visited = new Set<string>();
    const queue = ["runtime.js"];

    while (queue.length > 0) {
      const fileName = requirePresent(queue.pop());
      if (visited.has(fileName)) continue;
      visited.add(fileName);
      const source = readFileSync(resolve(distRoot, fileName), "utf8");
      for (const match of source.matchAll(/from\s*["']\.\/([^"']+\.js)["']/g)) {
        const nextFile = match[1];
        if (nextFile && !visited.has(nextFile)) queue.push(nextFile);
      }
    }

    const combinedRuntimeGraph = [...visited]
      .map((fileName) => `/* ${fileName} */\n${readFileSync(resolve(distRoot, fileName), "utf8")}`)
      .join("\n");
    const runtimeDts = readFileSync(resolve(distRoot, "runtime.d.ts"), "utf8");

    const forbiddenAuthoringTokens = [
      "CreativeSceneAuthoringView",
      "CreativeSceneAuthoringExtension",
      "creative_scene_authoring_bundle",
      "ScaffoldAuthoringEntry",
      "ScaffoldAuthoringApp",
      "createBlockAuthoringNodeView",
      "BlockAuthoringFrame",
      "FilePickerModal",
      "UnavailableContentNodeView",
    ];

    expect(combinedRuntimeGraph).toContain("creative_scene_runtime_bundle");
    for (const token of forbiddenAuthoringTokens) {
      expect(combinedRuntimeGraph, `runtime.js graph must not bundle ${token}`).not.toContain(
        token,
      );
      expect(runtimeDts, `runtime.d.ts must not expose ${token}`).not.toContain(token);
    }
  });
});

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
