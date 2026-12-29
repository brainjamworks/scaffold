// @vitest-environment happy-dom

import { expect, it } from "vite-plus/test";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { describeLayoutContract } from "@/editor/testing";

import { builtInLayoutRegistry } from "../model/built-in-layout-definitions";
import { createBuiltInLayoutAuthoringTestRegistry } from "@/editor/arrangements/layout/tests/authoring-fixtures";

describeLayoutContract({
  blockDefinitions: builtInBlockRegistry,
  layoutDefinitions: builtInLayoutRegistry,
  layoutAuthoringViews: createBuiltInLayoutAuthoringTestRegistry(),
  layoutId: "paginated",
  expectedDescendantClasses: ["sc-course-paginated__nav"],
});

it("declares bounded fill with section handoff", () => {
  const definition = builtInLayoutRegistry.getById("paginated");
  expect(definition).toMatchObject({
    boundedPlacement: "fill",
  });
  expect(definition?.boundedSectionBehavior).toBeUndefined();
});
